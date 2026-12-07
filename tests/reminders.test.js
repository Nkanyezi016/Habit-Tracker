// Which habit reminders are due, at fixed moments, for each device's own clock. Checks the suppression rules:
// archived, paused, already done, snoozed, unticked weekdays, quiet hours, reminders switched off, and time zones.
// Habits are made over HTTP; the scheduler is then asked directly (nothing is sent to a push service).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, client, uniqueEmail } from './support.js';

let server;
let push;
let db;

before(async () => {
  server = await startServer();
  // The server keeps its own connection; this one reads and writes the same database file.
  process.env.DB_PATH = server.dbPath;
  push = await import('../server/push.js');
  db = (await import('../server/db.js')).db;
});
after(async () => { await server?.stop(); });

async function account(label) {
  const c = client(server.base);
  const reg = await c.post('/api/auth/register', { name: label, email: uniqueEmail(label.replace(/[^a-z]/gi, '') || 'user'), password: 'a-good-pass' });
  assert.equal(reg.status, 201);
  await c.post('/api/onboarding/skip', {});
  return { c, id: reg.body.user.id };
}

async function makeHabit(a, body) {
  const res = await a.c.post('/api/habits?today=2026-12-07', { emoji: '🌿', category: 'health', day: '2026-11-01', ...body });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.id;
}

let deviceCount = 0;
function device(userId, timezone = 'UTC') {
  deviceCount += 1;
  const endpoint = `https://push.example.test/device/${userId}/${deviceCount}`;
  db.prepare('INSERT INTO push_subscriptions (endpoint, user_id, p256dh, auth, timezone) VALUES (?, ?, ?, ?, ?)')
    .run(endpoint, userId, 'p256dh-test', 'auth-test', timezone);
  return db.prepare('SELECT endpoint, user_id, p256dh, auth, timezone FROM push_subscriptions WHERE endpoint = ?').get(endpoint);
}

const MONDAY_0830_UTC = new Date('2026-12-07T08:30:00Z');
const dueIds = (dev, now = MONDAY_0830_UTC) => push.dueHabitReminders(dev, now).map((item) => item.habit.id);

describe('when a habit reminder is due', () => {
  test('a habit with a reminder time is due at that minute, on its days', async () => {
    const a = await account('Due');
    const id = await makeHabit(a, { name: 'Read', remindAt: '08:30' });
    const dev = device(a.id);
    assert.deepEqual(dueIds(dev), [id]);
    assert.deepEqual(dueIds(dev, new Date('2026-12-07T08:31:00Z')), [], 'not at another minute');
  });

  test('a habit with no reminder time is never due', async () => {
    const a = await account('No time');
    await makeHabit(a, { name: 'Think' });
    assert.deepEqual(dueIds(device(a.id)), []);
  });

  test('a habit set for other weekdays does not remind on this one', async () => {
    const a = await account('Weekdays');
    const id = await makeHabit(a, { name: 'Market', remindAt: '08:30', remindDays: [1] });
    const dev = device(a.id);
    assert.deepEqual(dueIds(dev), [], 'Monday is not ticked');
    assert.deepEqual(dueIds(dev, new Date('2026-12-08T08:30:00Z')), [id], 'Tuesday is');
  });
});

describe('when a reminder is held back', () => {
  test('a snoozed habit waits until the snooze ends', async () => {
    const a = await account('Snooze');
    const id = await makeHabit(a, { name: 'Journal', remindAt: '08:30' });
    push.snoozeHabit(a.id, id, 60, Date.parse('2026-12-07T08:00:00Z'));
    const dev = device(a.id);
    assert.deepEqual(dueIds(dev), [], 'still snoozed at 08:30');
    assert.deepEqual(dueIds(dev, new Date('2026-12-07T09:01:00Z')), [id], 'due again after the hour');
  });

  test('an archived habit is never reminded', async () => {
    const a = await account('Archived');
    const id = await makeHabit(a, { name: 'Old', remindAt: '08:30' });
    assert.equal((await a.c.del(`/api/habits/${id}?today=2026-12-07`)).status, 200);
    assert.deepEqual(dueIds(device(a.id)), []);
  });

  test('a paused habit stays quiet until it is resumed', async () => {
    const a = await account('Paused');
    const id = await makeHabit(a, { name: 'Pause me', remindAt: '08:30' });
    assert.equal((await a.c.post(`/api/habits/${id}/pause?today=2026-12-07`, {})).status, 200);
    assert.deepEqual(dueIds(device(a.id)), []);
  });

  test('a habit already done today is not nudged', async () => {
    const a = await account('Done');
    const id = await makeHabit(a, { name: 'Walk', remindAt: '08:30' });
    assert.ok((await a.c.put(`/api/habits/${id}/days/2026-12-07?today=2026-12-07`, { done: true })).status < 300);
    assert.deepEqual(dueIds(device(a.id)), []);
  });

  test('nothing is sent during quiet hours', async () => {
    const a = await account('Quiet');
    await makeHabit(a, { name: 'Late', remindAt: '08:30' });
    assert.equal((await a.c.put('/api/preferences', { quietStart: '08:00', quietEnd: '09:00' })).status, 200);
    assert.deepEqual(dueIds(device(a.id)), []);
    assert.deepEqual(dueIds(device(a.id), new Date('2026-12-07T09:30:00Z')), [], 'quiet hours end, but it is past the reminder time');
  });

  test('switching reminders off stops every habit reminder', async () => {
    const a = await account('Off');
    await makeHabit(a, { name: 'Off', remindAt: '08:30' });
    assert.equal((await a.c.put('/api/preferences', { remindersOn: false })).status, 200);
    assert.deepEqual(dueIds(device(a.id)), []);
  });

  test('achievement notices respect the switch and send nothing when it is off', async () => {
    const a = await account('Achievement off');
    assert.equal((await a.c.put('/api/preferences', { achievementAlertsOn: false })).status, 200);
    const sent = await push.notifyAchievements(a.id, [{ code: 'first_step', title: 'First Steps', emoji: '🌱' }]);
    assert.equal(sent, 0);
  });
});

describe('time zones', () => {
  test('a device\'s own timezone decides when the reminder is due', async () => {
    const a = await account('Auckland');
    await makeHabit(a, { name: 'Morning', remindAt: '08:30' });
    // 08:30 on Monday in Auckland (UTC+13 in December) is 19:30 on Sunday in UTC.
    const auckland = device(a.id, 'Pacific/Auckland');
    const utc = device(a.id, 'UTC');
    assert.equal(dueIds(auckland, new Date('2026-12-06T19:30:00Z')).length, 1);
    assert.equal(dueIds(utc, new Date('2026-12-06T19:30:00Z')).length, 0, 'the same instant is not 08:30 in UTC');
  });

  test('a preferred timezone on the account overrides the device', async () => {
    const a = await account('Account zone');
    await makeHabit(a, { name: 'Zoned', remindAt: '08:30' });
    assert.equal((await a.c.put('/api/preferences', { timezone: 'Pacific/Auckland' })).status, 200);
    const dev = device(a.id, 'UTC');
    assert.equal(dueIds(dev, new Date('2026-12-06T19:30:00Z')).length, 1);
  });
});

describe('snoozing needs an owner and a reminder', () => {
  test('a snooze cannot be set for a habit without a reminder time', async () => {
    const a = await account('No reminder snooze');
    const id = await makeHabit(a, { name: 'Plain' });
    assert.throws(() => push.snoozeHabit(a.id, id, 60, Date.parse('2026-12-07T08:00:00Z')), /no reminder/);
  });

  test('only the three offered snooze lengths are accepted', async () => {
    const a = await account('Snooze lengths');
    const id = await makeHabit(a, { name: 'Lengths', remindAt: '08:30' });
    assert.throws(() => push.snoozeHabit(a.id, id, 5, Date.now()), /10 minutes, an hour or a day/);
    assert.equal(push.snoozeHabit(a.id, id, 1440, Date.parse('2026-12-07T08:00:00Z')).snoozed !== undefined, true);
  });
});
