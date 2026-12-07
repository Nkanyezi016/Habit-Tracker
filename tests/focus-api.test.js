// Focus sessions over HTTP: pause and resume, recovery after a refresh, sessions that finish while nobody is watching,
// duplicate requests, progress for linked duration habits, no reward for abandoned sessions, and habit stacks.
// Session clocks are moved back in the database, so completion is tested without waiting in real time.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { startServer, client, uniqueEmail } from './support.js';

const DAY = '2026-12-03';
let server;
let peek;
before(async () => {
  server = await startServer();
  peek = new DatabaseSync(server.dbPath);
});
after(async () => {
  peek?.close();
  await server?.stop();
});

const q = (path) => `${path}${path.includes('?') ? '&' : '?'}today=${DAY}`;
const key = (label) => `${label}-${Math.random().toString(36).slice(2, 12)}`;

async function account(label) {
  const c = client(server.base);
  const reg = await c.post('/api/auth/register', { name: label, email: uniqueEmail(label.replace(/[^a-z]/gi, '') || 'user'), password: 'a-good-pass' });
  assert.equal(reg.status, 201);
  await c.post('/api/onboarding/skip', {});
  return { c, id: reg.body.user.id };
}

async function habit(a, name, extra = {}) {
  const res = await a.c.post('/api/habits', { name, emoji: '📚', category: 'learning', day: '2026-11-01', ...extra });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.id;
}

const durationHabit = (a, name, target = 25) => habit(a, name, { habitType: 'duration', targetValue: target, unit: 'min' });

async function startSession(a, body = {}) {
  const res = await a.c.post(q('/api/focus'), { clientKey: key('start'), focusMinutes: 25, ...body });
  assert.ok(res.status === 201 || res.status === 200, JSON.stringify(res.body));
  return res.body.session;
}

// Moves a running session's segment start back, as if the tab had been asleep for this many minutes.
function ranFor(sessionId, minutes) {
  const at = new Date(Date.now() - minutes * 60_000).toISOString();
  peek.prepare(`UPDATE focus_sessions SET segment_started_at = ?, started_at = ? WHERE id = ? AND status = 'running'`)
    .run(at, at, sessionId);
}

async function progressOf(a, habitId) {
  const res = await a.c.get(q(`/api/habits/${habitId}/progress`));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body;
}

async function achievement(a, code) {
  const res = await a.c.get(q('/api/achievements'));
  return res.body.items.find((item) => item.code === code);
}

describe('starting and recovering', () => {
  test('a session starts, and the active session is recovered after a refresh', async () => {
    const a = await account('Refresh');
    const session = await startSession(a);
    assert.equal(session.status, 'running');
    assert.equal(session.focusMinutes, 25);
    const active = await a.c.get(q('/api/focus/active'));
    assert.equal(active.body.session.id, session.id);
    assert.equal(active.body.session.timer.phase, 'focus');
    assert.ok(typeof active.body.serverNow === 'number');
  });

  test('a repeated start with the same key returns the same session and never a second one', async () => {
    const a = await account('Repeat');
    const body = { clientKey: key('same'), focusMinutes: 20 };
    const first = await a.c.post(q('/api/focus'), body);
    const again = await a.c.post(q('/api/focus'), body);
    assert.equal(first.status, 201);
    assert.equal(again.status, 200);
    assert.equal(again.body.duplicate, true);
    assert.equal(again.body.session.id, first.body.session.id);
    const rows = peek.prepare('SELECT COUNT(*) AS n FROM focus_sessions WHERE user_id = ?').get(a.id);
    assert.equal(rows.n, 1);
  });

  test('a second session while one is live is refused with a clear message', async () => {
    const a = await account('Second');
    await startSession(a);
    const res = await a.c.post(q('/api/focus'), { clientKey: key('other'), focusMinutes: 25 });
    assert.equal(res.status, 409);
    assert.match(res.body.error, /already running/);
  });

  test('settings outside the allowed range are refused', async () => {
    const a = await account('Limits');
    for (const body of [{ focusMinutes: 0 }, { focusMinutes: 241 }, { focusMinutes: 25, breakMinutes: 61 }, { focusMinutes: 25, companionActivity: 'dance' }]) {
      const res = await a.c.post(q('/api/focus'), { clientKey: key('bad'), ...body });
      assert.equal(res.status, 400, JSON.stringify(body));
    }
  });

  test('a habit that is not an active habit cannot be linked', async () => {
    const a = await account('Link');
    const res = await a.c.post(q('/api/focus'), { clientKey: key('link'), focusMinutes: 25, habitId: 999999 });
    assert.equal(res.status, 400);
  });
});

describe('pausing and resuming', () => {
  test('pause freezes the timer and resume carries on from the same point', async () => {
    const a = await account('Pause');
    const session = await startSession(a);
    ranFor(session.id, 10);
    const paused = await a.c.post(q(`/api/focus/${session.id}/pause`), {});
    assert.equal(paused.body.session.status, 'paused');
    const frozen = paused.body.session.timer.elapsedMs;
    assert.ok(Math.abs(frozen - 10 * 60_000) < 5_000, `about ten minutes banked, got ${frozen}`);

    const later = await a.c.get(q('/api/focus/active'));
    assert.equal(later.body.session.status, 'paused');
    assert.ok(Math.abs(later.body.session.timer.elapsedMs - frozen) < 1_000, 'paused time does not grow');

    const resumed = await a.c.post(q(`/api/focus/${session.id}/resume`), {});
    assert.equal(resumed.body.session.status, 'running');
    assert.ok(resumed.body.session.timer.elapsedMs >= frozen);
  });

  test('pausing twice, or resuming a running session, changes nothing', async () => {
    const a = await account('Twice');
    const session = await startSession(a);
    const first = await a.c.post(q(`/api/focus/${session.id}/resume`), {});
    assert.equal(first.status, 200);
    assert.equal(first.body.session.status, 'running');
    await a.c.post(q(`/api/focus/${session.id}/pause`), {});
    const again = await a.c.post(q(`/api/focus/${session.id}/pause`), {});
    assert.equal(again.status, 200);
    assert.equal(again.body.session.status, 'paused');
  });

  test('time spent while paused is not credited', async () => {
    const a = await account('Credit');
    const session = await startSession(a);
    ranFor(session.id, 4);
    await a.c.post(q(`/api/focus/${session.id}/pause`), {});
    const stopped = await a.c.post(q(`/api/focus/${session.id}/stop`), {});
    assert.equal(stopped.body.session.status, 'stopped');
    assert.ok(Math.abs(stopped.body.session.creditedMinutes - 4) < 0.1, `about four minutes, got ${stopped.body.session.creditedMinutes}`);
  });
});

describe('completion and progress', () => {
  test('a linked duration habit gets its focus minutes once, and the goal is met when they add up', async () => {
    const a = await account('Complete');
    const id = await durationHabit(a, 'Reading', 25);
    const session = await startSession(a, { habitId: id, focusMinutes: 25, companionActivity: 'read' });
    ranFor(session.id, 26);
    const active = await a.c.get(q('/api/focus/active'));
    assert.equal(active.body.session, null, 'a finished session is no longer active');

    const history = await a.c.get(q('/api/focus/history'));
    const done = history.body.sessions.find((item) => item.id === session.id);
    assert.equal(done.status, 'completed');
    assert.equal(done.creditedMinutes, 25);

    const progress = await progressOf(a, id);
    assert.equal(progress.total, 25);
    assert.equal(progress.met, true);
    assert.equal(progress.records.length, 1);
    assert.equal(progress.records[0].source, 'timer');
  });

  test('a session that finished while nobody was watching is recorded when anyone next asks', async () => {
    const a = await account('Away');
    const id = await durationHabit(a, 'Study', 30);
    const session = await startSession(a, { habitId: id, focusMinutes: 20 });
    ranFor(session.id, 45);
    await a.c.get(q('/api/focus/active'));
    const row = peek.prepare('SELECT status, credited_seconds, ended_at FROM focus_sessions WHERE id = ?').get(session.id);
    assert.equal(row.status, 'completed');
    assert.equal(row.credited_seconds, 20 * 60);
    const startedAt = Date.parse(peek.prepare('SELECT started_at FROM focus_sessions WHERE id = ?').get(session.id).started_at);
    assert.ok(Math.abs(Date.parse(row.ended_at) - (startedAt + 20 * 60_000)) < 1_000, 'dated to when the timer ran out');
  });

  test('a break is not counted toward focus time', async () => {
    const a = await account('Break');
    const id = await durationHabit(a, 'Break test', 10);
    const session = await startSession(a, { habitId: id, focusMinutes: 1, breakMinutes: 5 });
    ranFor(session.id, 3);
    const active = await a.c.get(q('/api/focus/active'));
    assert.equal(active.body.session.timer.phase, 'break');
    const stopped = await a.c.post(q(`/api/focus/${session.id}/stop`), {});
    assert.equal(stopped.body.session.creditedMinutes, 1);
    assert.equal((await progressOf(a, id)).total, 1);
  });

  test('an abandoned session keeps its time, but the goal is not met and no focus achievement is earned', async () => {
    const a = await account('Abandon');
    const id = await durationHabit(a, 'Piano', 30);
    const session = await startSession(a, { habitId: id, focusMinutes: 25 });
    ranFor(session.id, 5);
    const stopped = await a.c.post(q(`/api/focus/${session.id}/stop`), {});
    assert.equal(stopped.body.session.status, 'stopped');
    assert.equal(stopped.body.session.creditedMinutes, 5);
    const progress = await progressOf(a, id);
    assert.equal(progress.total, 5);
    assert.equal(progress.met, false, 'progress is kept, and the goal is still open');
    assert.equal((await achievement(a, 'first_focus')).unlocked, false);
  });

  test('stopping a session that is already finished changes nothing', async () => {
    const a = await account('Finished');
    const id = await durationHabit(a, 'Repeat stop', 10);
    const session = await startSession(a, { habitId: id, focusMinutes: 10 });
    ranFor(session.id, 11);
    await a.c.get(q('/api/focus/active'));
    const again = await a.c.post(q(`/api/focus/${session.id}/stop`), {});
    assert.equal(again.status, 200);
    assert.equal(again.body.session.status, 'completed');
    assert.equal((await progressOf(a, id)).records.length, 1, 'one record only');
  });

  test('settling twice never writes the progress twice', async () => {
    const a = await account('Twice settle');
    const id = await durationHabit(a, 'Settle twice', 10);
    const session = await startSession(a, { habitId: id, focusMinutes: 10 });
    ranFor(session.id, 12);
    await a.c.get(q('/api/focus/active'));
    await a.c.get(q('/api/focus/active'));
    await a.c.post(q(`/api/focus/${session.id}/stop`), {});
    const progress = await progressOf(a, id);
    assert.equal(progress.records.length, 1);
    assert.equal(progress.total, 10);
  });

  test('a boolean habit can be linked for history, but focus time does not tick it', async () => {
    const a = await account('Boolean');
    const id = await habit(a, 'Read a book');
    const session = await startSession(a, { habitId: id, focusMinutes: 2 });
    ranFor(session.id, 3);
    await a.c.get(q('/api/focus/active'));
    assert.equal((await progressOf(a, id)).records.length, 0);
    const history = await a.c.get(q('/api/focus/history'));
    assert.equal(history.body.sessions[0].habitId, id);
  });

  test('completing a focus session unlocks First Focus and adds the focus time to My Growth', async () => {
    const a = await account('Growth');
    const id = await durationHabit(a, 'Growth focus', 25);
    const session = await startSession(a, { habitId: id, focusMinutes: 25 });
    ranFor(session.id, 26);
    await a.c.get(q('/api/focus/active'));
    const unlocked = await achievement(a, 'first_focus');
    assert.equal(unlocked.unlocked, true);
    const growth = await a.c.get(q('/api/growth?from=2026-11-01&to=2026-12-03'));
    assert.equal(growth.body.focus.minutes, 25);
    assert.equal(growth.body.focus.completed, 1);
    assert.equal(growth.body.focus.days.length, 1);
  });
});

describe('ownership', () => {
  test('one account cannot see, pause or stop another account\'s session', async () => {
    const owner = await account('Owner');
    const other = await account('Stranger');
    const session = await startSession(owner);
    assert.equal((await other.c.get(q('/api/focus/active'))).body.session, null);
    assert.equal((await other.c.post(q(`/api/focus/${session.id}/pause`), {})).status, 404);
    assert.equal((await other.c.post(q(`/api/focus/${session.id}/stop`), {})).status, 404);
    const stillRunning = await owner.c.get(q('/api/focus/active'));
    assert.equal(stillRunning.body.session.status, 'running');
  });
});

describe('habit stacks and obstacles', () => {
  test('a stack reads as a plan on one habit, can be edited, and is archived rather than lost', async () => {
    const a = await account('Stacks');
    const id = await habit(a, 'Drink a glass of water');
    const made = await a.c.post('/api/habit-stacks', {
      habitId: id, anchor: 'brushing my teeth', action: 'drink a glass of water', smallStep: 'Fill the glass first'
    });
    assert.equal(made.status, 200);
    assert.equal(made.body.stack.anchor, 'brushing my teeth');

    const twice = await a.c.post('/api/habit-stacks', { habitId: id, anchor: 'breakfast', action: 'review my priorities' });
    assert.equal(twice.status, 409);

    const edited = await a.c.put(`/api/habit-stacks/${made.body.stack.id}`, { anchor: 'breakfast' });
    assert.equal(edited.body.stack.anchor, 'breakfast');
    assert.equal(edited.body.stack.smallStep, 'Fill the glass first');

    const archived = await a.c.put(`/api/habit-stacks/${made.body.stack.id}`, { archived: true });
    assert.equal(archived.status, 200);
    assert.equal((await a.c.get('/api/habit-stacks')).body.stacks.length, 0);
  });

  test('a stack needs a routine and a new habit', async () => {
    const a = await account('Stack check');
    const id = await habit(a, 'Walk');
    const res = await a.c.post('/api/habit-stacks', { habitId: id, anchor: '', action: 'walk' });
    assert.equal(res.status, 400);
  });

  test('obstacles are kept against a habit and can be removed', async () => {
    const a = await account('Obstacles');
    const id = await habit(a, 'Stretch');
    const logged = await a.c.post(`/api/habits/${id}/obstacles`, { note: 'Too tired after work' });
    assert.equal(logged.status, 200);
    const stacks = await a.c.post('/api/habit-stacks', { habitId: id, anchor: 'getting into bed', action: 'stretch for two minutes' });
    assert.equal(stacks.status, 200);
    const list = await a.c.get('/api/habit-stacks');
    assert.equal(list.body.stacks[0].obstacles[0].note, 'Too tired after work');
    const removed = await a.c.del(`/api/obstacles/${logged.body.obstacle.id}`);
    assert.equal(removed.status, 200);
    assert.equal((await a.c.get('/api/habit-stacks')).body.stacks[0].obstacles.length, 0);
  });

  test('another account cannot change or remove someone else\'s stack or note', async () => {
    const owner = await account('Stack owner');
    const other = await account('Stack other');
    const id = await habit(owner, 'Journal');
    const made = await owner.c.post('/api/habit-stacks', { habitId: id, anchor: 'my morning coffee', action: 'write one line' });
    const logged = await owner.c.post(`/api/habits/${id}/obstacles`, { note: 'Forgot the notebook' });
    assert.equal((await other.c.put(`/api/habit-stacks/${made.body.stack.id}`, { anchor: 'nothing' })).status, 404);
    assert.equal((await other.c.del(`/api/habit-stacks/${made.body.stack.id}`)).status, 404);
    assert.equal((await other.c.del(`/api/obstacles/${logged.body.obstacle.id}`)).status, 404);
    assert.equal((await owner.c.get('/api/habit-stacks')).body.stacks.length, 1);
  });
});

describe('the focus quest', () => {
  test('it is offered when a timed habit is due, and is completed by a finished session', async () => {
    const a = await account('Quest focus');
    const id = await durationHabit(a, 'Quest reading', 25);
    const before = await a.c.get(q('/api/quests'));
    const offered = before.body.daily.find((quest) => quest.kind === 'focus_session');
    assert.ok(offered, 'the focus quest is offered for a due timed habit');
    assert.equal(offered.done, false);

    const session = await startSession(a, { habitId: id, focusMinutes: 25 });
    ranFor(session.id, 26);
    await a.c.get(q('/api/focus/active'));
    const after = await a.c.get(q('/api/quests'));
    const done = after.body.daily.find((quest) => quest.kind === 'focus_session');
    assert.ok(done && done.done === true, 'the quest is done after the session');
  });

  test('it is not offered to someone with no timed habit and no session today', async () => {
    const a = await account('Quest none');
    await habit(a, 'Plain tick');
    const quests = await a.c.get(q('/api/quests'));
    assert.equal(quests.body.daily.find((quest) => quest.kind === 'focus_session'), undefined);
  });
});
