// Settings through the API: appearance and preferences persist, accounts stay separate, export holds only the
// owner's data without secrets, and deletion needs the password and a typed word and removes every row.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { startServer, client, uniqueEmail, TODAY } from './support.js';

let server;
before(async () => { server = await startServer(); });
after(async () => { await server?.stop(); });

const PASSWORD = 'a-good-pass';

async function account(label, { withData = true } = {}) {
  const c = client(server.base);
  const email = uniqueEmail(label);
  const reg = await c.post('/api/auth/register', { name: label, email, password: PASSWORD });
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  const userId = reg.body.user.id;
  if (withData) {
    const habit = await c.post('/api/habits', { name: `${label} water`, emoji: '💧', category: 'health', day: TODAY });
    assert.equal(habit.status, 201, JSON.stringify(habit.body));
    await c.put(`/api/habits/${habit.body.id}/days/${TODAY}`, { done: true });
    await c.put('/api/preferences', { goals: ['sleep'], theme: 'dark', quietStart: '22:00', quietEnd: '07:00', timezone: 'Africa/Johannesburg' });
    await c.post('/api/push/subscribe', {
      subscription: { endpoint: `https://push.example/${label}`, keys: { p256dh: 'p256dh-secret', auth: 'auth-secret' } },
      timezone: 'Africa/Johannesburg'
    });
    await c.put(`/api/rest/${TODAY}`, {});
  }
  return { c, email, userId, password: PASSWORD };
}

function db() {
  return new DatabaseSync(server.dbPath, { readOnly: true });
}

describe('appearance and preferences persist', () => {
  test('the theme chosen in Settings is what the account sees next time it signs in', async () => {
    const a = await account('themed', { withData: false });
    assert.equal((await a.c.get('/api/session')).body.user.appearance.theme, 'light');
    const put = await a.c.put('/api/preferences', { theme: 'contrast', motion: 'reduced', textSize: 'large' });
    assert.equal(put.status, 200);

    const again = client(server.base);
    const login = await again.post('/api/auth/login', { email: a.email, password: a.password });
    assert.equal(login.status, 200);
    assert.deepEqual(login.body.user.appearance, { theme: 'contrast', motion: 'reduced', textSize: 'large', soundOn: false });
  });

  test('settings such as reminders, quiet hours and timezone survive a fresh session', async () => {
    const a = await account('settings', { withData: false });
    await a.c.put('/api/preferences', { remindersOn: false, quietStart: '21:30', quietEnd: '06:45', timezone: 'Europe/London', soundOn: true });
    const fresh = client(server.base);
    await fresh.post('/api/auth/login', { email: a.email, password: a.password });
    const prefs = (await fresh.get('/api/preferences')).body.preferences;
    assert.equal(prefs.remindersOn, false);
    assert.equal(prefs.quietStart, '21:30');
    assert.equal(prefs.quietEnd, '06:45');
    assert.equal(prefs.timezone, 'Europe/London');
    assert.equal(prefs.soundOn, true);
  });

  test('invalid appearance values are refused and nothing changes', async () => {
    const a = await account('invalid', { withData: false });
    const bad = await a.c.put('/api/preferences', { theme: 'neon' });
    assert.equal(bad.status, 400);
    assert.equal((await a.c.get('/api/session')).body.user.appearance.theme, 'light');
  });

  test('a half-set quiet window is refused', async () => {
    const a = await account('half', { withData: false });
    const bad = await a.c.put('/api/preferences', { quietStart: '22:00' });
    assert.equal(bad.status, 400);
  });
});

describe('account isolation', () => {
  test("one account's preferences, profile and companion are invisible to another", async () => {
    const a = await account('owner');
    const b = await account('stranger', { withData: false });
    await a.c.put('/api/preferences', { goals: ['sleep'], quietStart: '22:00', quietEnd: '07:00' });
    await a.c.patch('/api/profile', { name: 'Owner Person', avatar: 'cat' });

    const seen = (await b.c.get('/api/preferences')).body.preferences;
    assert.deepEqual(seen.goals, []);
    assert.equal(seen.quietStart, null);
    const session = (await b.c.get('/api/session')).body.user;
    assert.equal(session.name, 'stranger');
    assert.equal(session.avatar, null);
  });

  test("changing one account's theme does not change another's", async () => {
    const a = await account('themeA', { withData: false });
    const b = await account('themeB', { withData: false });
    await a.c.put('/api/preferences', { theme: 'dark' });
    assert.equal((await b.c.get('/api/session')).body.user.appearance.theme, 'light');
  });
});

describe('data export', () => {
  test('the export holds the owner’s own data and attaches as a file', async () => {
    const a = await account('exporter');
    const res = await a.c.get('/api/account/export');
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-disposition'), /^attachment; filename="flourish-export-\d{4}-\d{2}-\d{2}\.json"$/);
    const body = res.body;
    assert.equal(body.format, 'flourish-export');
    assert.equal(body.account.id, a.userId);
    assert.equal(body.account.email, a.email);
    assert.ok(body.data.habits.some((row) => row.user_id === a.userId), 'the habit is in the export');
    assert.ok(body.data.completions.length >= 1, 'the completion is in the export');
    assert.equal(body.data.user_preferences[0].theme, 'dark');
  });

  test('the export leaves out passwords, sessions and reminder device details', async () => {
    const a = await account('secretive');
    const text = JSON.stringify((await a.c.get('/api/account/export')).body);
    assert.equal(text.includes('password_hash'), false);
    assert.equal(text.includes('p256dh-secret'), false);
    assert.equal(text.includes('auth-secret'), false);
    assert.equal(text.includes('push.example'), false);
    assert.equal(text.includes('token_hash'), false);
    assert.equal(text.includes('"sessions"'), false);
    assert.equal(text.includes(a.password), false);
  });

  test("another account's data never appears in an export", async () => {
    const a = await account('alpha');
    const b = await account('bravo');
    assert.ok(JSON.stringify((await b.c.get(`/api/today?today=${TODAY}`)).body).includes('bravo water'), 'bravo really has a habit');
    const text = JSON.stringify((await a.c.get('/api/account/export')).body);
    assert.equal(text.includes(b.email), false);
    assert.equal(text.includes('bravo water'), false);
  });
});

describe('account deletion', () => {
  test('a wrong password is refused and the account is kept', async () => {
    const a = await account('wrongpass');
    const res = await a.c.request('DELETE', '/api/account', { password: 'not-the-password', confirm: 'DELETE' });
    assert.equal(res.status, 403);
    assert.equal((await a.c.get('/api/session')).body.user.name, 'wrongpass');
  });

  test('the typed word must be DELETE', async () => {
    const a = await account('wrongword');
    const res = await a.c.request('DELETE', '/api/account', { password: PASSWORD, confirm: 'delete' });
    assert.equal(res.status, 400);
    assert.equal(res.body.error, 'Type DELETE to confirm.');
    assert.equal((await a.c.get('/api/session')).body.user.name, 'wrongword');
  });

  test('deleting with the password and the word removes every row the account owned, and clears its sign-in', async () => {
    const a = await account('gone');
    const other = await account('stays');
    const before = db();
    const habitIds = before.prepare('SELECT id FROM habits WHERE user_id = ?').all(a.userId).map((row) => row.id);
    before.close();
    assert.ok(habitIds.length >= 1);

    const res = await a.c.request('DELETE', '/api/account', { password: PASSWORD, confirm: 'DELETE' });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('set-cookie') || '', /Max-Age=0/);
    assert.equal((await a.c.get('/api/session')).body.user, null);

    const conn = db();
    const tables = conn.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((row) => row.name);
    const leftovers = [];
    for (const table of tables) {
      if (table === 'users' || table === 'schema_meta' || table === 'settings') continue;
      const cols = conn.prepare(`PRAGMA table_info(${table})`).all().map((col) => col.name);
      if (cols.includes('user_id')) {
        const { n } = conn.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ?`).get(a.userId);
        if (n) leftovers.push(`${table}: ${n} rows`);
      }
      if (cols.includes('habit_id') && habitIds.length) {
        const marks = habitIds.map(() => '?').join(',');
        const { n } = conn.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE habit_id IN (${marks})`).get(...habitIds);
        if (n) leftovers.push(`${table} (by habit): ${n} rows`);
      }
    }
    const user = conn.prepare('SELECT COUNT(*) AS n FROM users WHERE id = ?').get(a.userId);
    conn.close();
    assert.deepEqual(leftovers, []);
    assert.equal(user.n, 0);

    // The other account is untouched.
    assert.equal((await other.c.get('/api/session')).body.user.name, 'stays');
    assert.ok(JSON.stringify((await other.c.get(`/api/today?today=${TODAY}`)).body).includes('stays water'));
  });
});
