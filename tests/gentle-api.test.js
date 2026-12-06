// Gentle Mode through the real API: gentle goals and their history, gentle ticks and progress, undo, the rule that
// gentle completions earn their own smaller reward, daily priorities, switching the mode, and the analysis split.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, client, uniqueEmail, TODAY } from './support.js';

let server;
const q = `today=${TODAY}`;
const YESTERDAY = '2026-12-02';
const TWO_DAYS_AGO = '2026-12-01';

before(async () => { server = await startServer(); });
after(async () => { await server?.stop(); });

async function user(label) {
  const c = client(server.base);
  const reg = await c.post('/api/auth/register', { name: label, email: uniqueEmail(label), password: 'a-good-pass' });
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  return c;
}

async function makeHabit(c, body, day = TODAY) {
  const res = await c.post(`/api/habits?${q}`, { ...body, day });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.id;
}

const today = async (c, day = TODAY) => (await c.get(`/api/today?${q}&day=${day}`)).body;
const rowOf = async (c, id, day = TODAY) => (await today(c, day)).habits.find((row) => row.id === id);
const log = (c, id, body) => c.post(`/api/habits/${id}/progress?${q}`, body);

describe('gentle goals are validated', () => {
  test('a gentle goal must be below a target, and a gentle limit above a limit', async () => {
    const c = await user('validate');
    const same = await c.post(`/api/habits?${q}`, { name: 'Same', habitType: 'quantitative', targetValue: 30, unit: 'min', gentleValue: 30 });
    assert.equal(same.status, 400);
    assert.match(same.body.error, /lower than the target/);
    const zero = await c.post(`/api/habits?${q}`, { name: 'Zero', habitType: 'quantitative', targetValue: 30, unit: 'min', gentleValue: 0 });
    assert.equal(zero.status, 400);
    const limit = await c.post(`/api/habits?${q}`, { name: 'Limit', habitType: 'reduction', targetValue: 2, unit: 'drinks', gentleValue: 2 });
    assert.equal(limit.status, 400);
    assert.match(limit.body.error, /higher than the limit/);
    const longWording = await c.post(`/api/habits?${q}`, { name: 'Long', gentleLabel: 'x'.repeat(81) });
    assert.equal(longWording.status, 400);
  });

  test('a good gentle goal is stored and shown with its wording', async () => {
    const c = await user('stored');
    const id = await makeHabit(c, { name: 'Study', habitType: 'duration', targetValue: 60, gentleValue: 5, gentleLabel: 'Review notes for five minutes' });
    const row = await rowOf(c, id);
    assert.deepEqual(row.gentleGoal, { available: true, value: 5, label: 'Review notes for five minutes', unit: 'min' });
    assert.equal(row.target, 60, 'the standard target is unchanged');
  });

  test('a measured habit with no gentle goal offers none', async () => {
    const c = await user('nogentle');
    const id = await makeHabit(c, { name: 'Read', habitType: 'quantitative', targetValue: 20, unit: 'pages' });
    assert.equal((await rowOf(c, id)).gentleGoal.available, false);
  });
});

describe('gentle goals keep their history', () => {
  test('changing a gentle goal starts today, and an earlier day keeps the goal it was judged by', async () => {
    const c = await user('history');
    const id = await makeHabit(c, { name: 'Read', habitType: 'quantitative', targetValue: 20, unit: 'pages', gentleValue: 2 }, TWO_DAYS_AGO);
    const made = await c.post(`/api/habits/${id}/progress?today=${TODAY}`, { day: TWO_DAYS_AGO, amount: 3, clientKey: 'history-01' });
    assert.equal(made.body.level, 'gentle');

    const changed = await c.patch(`/api/habits/${id}?${q}`, { gentleValue: 5 });
    assert.equal(changed.status, 200, JSON.stringify(changed.body));

    const past = await rowOf(c, id, TWO_DAYS_AGO);
    assert.equal(past.level, 'gentle', 'that day was judged against the minimum of 2');
    assert.equal(past.gentleGoal.value, 2);
    const now = await rowOf(c, id);
    assert.equal(now.gentleGoal.value, 5);
    assert.equal(now.level ?? null, null, 'today has no progress yet');
  });

  test('a gentle goal cannot be raised to the standard target by an edit', async () => {
    const c = await user('raise');
    const id = await makeHabit(c, { name: 'Read', habitType: 'quantitative', targetValue: 20, unit: 'pages', gentleValue: 2 });
    const res = await c.patch(`/api/habits/${id}?${q}`, { gentleValue: 20 });
    assert.equal(res.status, 400);
  });
});

describe('gentle ticks and progress', () => {
  test('a gentle tick is recorded as gentle, counts as done, and is not the full goal', async () => {
    const c = await user('gentletick');
    const id = await makeHabit(c, { name: 'Journal', gentleLabel: 'Write one sentence' });
    const res = await c.put(`/api/habits/${id}/days/${TODAY}?${q}`, { mode: 'gentle' });
    assert.equal(res.status, 200);
    assert.equal(res.body.level, 'gentle');
    const row = await rowOf(c, id);
    assert.equal(row.level, 'gentle');
    assert.equal(row.done, true);
    assert.equal(row.doneFull, false);
    assert.equal(row.streak, 1, 'the consistency streak counts the gentle day');
    assert.equal(row.fullStreak, 0, 'the full-goal streak does not');
  });

  test('a repeated gentle tick changes nothing, and the standard form replaces it', async () => {
    const c = await user('repeat');
    const id = await makeHabit(c, { name: 'Journal', gentleLabel: 'Write one sentence' });
    await c.put(`/api/habits/${id}/days/${TODAY}?${q}`, { mode: 'gentle' });
    const again = await c.put(`/api/habits/${id}/days/${TODAY}?${q}`, { mode: 'gentle' });
    assert.equal(again.status, 200);
    assert.equal((await rowOf(c, id)).level, 'gentle');

    const full = await c.put(`/api/habits/${id}/days/${TODAY}?${q}`, {});
    assert.equal(full.body.level, 'standard');
    const row = await rowOf(c, id);
    assert.equal(row.level, 'standard');
    assert.equal(row.doneFull, true);
    assert.equal(row.fullStreak, 1);
  });

  test('an unknown completion form is refused, and a measured habit does not take gentle ticks', async () => {
    const c = await user('badmode');
    const id = await makeHabit(c, { name: 'Journal' });
    const bad = await c.put(`/api/habits/${id}/days/${TODAY}?${q}`, { mode: 'sometimes' });
    assert.equal(bad.status, 400);
    const counted = await makeHabit(c, { name: 'Pages', habitType: 'quantitative', targetValue: 10, unit: 'pages', gentleValue: 2 });
    const tick = await c.put(`/api/habits/${counted}/days/${TODAY}?${q}`, { mode: 'gentle' });
    assert.equal(tick.status, 400);
  });

  test('undoing a gentle tick removes it, and the streak follows', async () => {
    const c = await user('undotick');
    const id = await makeHabit(c, { name: 'Journal', gentleLabel: 'Write one sentence' });
    await c.put(`/api/habits/${id}/days/${TODAY}?${q}`, { mode: 'gentle' });
    const undone = await c.del(`/api/habits/${id}/days/${TODAY}?${q}`);
    assert.equal(undone.status, 200);
    const row = await rowOf(c, id);
    assert.equal(row.done, false);
    assert.equal(row.level ?? null, null);
    assert.equal(row.streak, 0);
  });

  test('a count habit moves from gentle to standard as progress is added, and back when it is removed', async () => {
    const c = await user('transition');
    const id = await makeHabit(c, { name: 'Pages', habitType: 'quantitative', targetValue: 20, unit: 'pages', gentleValue: 2, gentleLabel: 'Read one page' });
    const first = await log(c, id, { amount: 2, clientKey: 'transit-0001' });
    assert.equal(first.body.level, 'gentle');
    assert.equal(first.body.met, false);

    const second = await log(c, id, { amount: 18, clientKey: 'transit-0002' });
    assert.equal(second.body.level, 'standard');
    assert.equal(second.body.met, true);
    assert.equal((await rowOf(c, id)).doneFull, true);

    const removed = await c.del(`/api/habits/${id}/progress/${second.body.record.id}?${q}`);
    assert.equal(removed.body.total, 2);
    const row = await rowOf(c, id);
    assert.equal(row.level, 'gentle');
    assert.equal(row.doneFull, false);
  });

  test('a repeated progress request with the same key keeps its level and records nothing new', async () => {
    const c = await user('dupe');
    const id = await makeHabit(c, { name: 'Pages', habitType: 'quantitative', targetValue: 20, unit: 'pages', gentleValue: 2 });
    const first = await log(c, id, { amount: 3, clientKey: 'dupe-key-01' });
    const again = await log(c, id, { amount: 3, clientKey: 'dupe-key-01' });
    assert.equal(again.status, 200);
    assert.equal(again.body.level, 'gentle');
    assert.equal(again.body.total, 3);
    const progress = await c.get(`/api/habits/${id}/progress?${q}`);
    assert.equal(progress.body.records.length, 1);
    assert.equal(progress.body.level, 'gentle');
    assert.equal(first.body.total, 3);
  });
});

describe('gentle completions earn a smaller reward', () => {
  test('a gentle tick earns 5 XP, a standard tick earns 10, and upgrading a gentle tick pays only the difference', async () => {
    const c = await user('xp');
    const gentle = await makeHabit(c, { name: 'Walk', gentleLabel: 'Walk to the corner' });
    const full = await makeHabit(c, { name: 'Run' });
    const xp = async () => (await today(c)).pets[0].xp;
    const base = await xp();

    await c.put(`/api/habits/${gentle}/days/${TODAY}?${q}`, { mode: 'gentle' });
    assert.equal(await xp(), base + 5, 'a gentle tick adds 5 XP');

    await c.put(`/api/habits/${full}/days/${TODAY}?${q}`, {});
    const afterStandard = await xp();
    assert.equal(afterStandard, base + 5 + 10, 'a standard tick adds 10 XP');

    await c.put(`/api/habits/${gentle}/days/${TODAY}?${q}`, {});
    assert.equal(await xp(), afterStandard + 5, 'upgrading to standard adds the difference, not a second reward');
  });
});

describe('daily priorities', () => {
  test('up to two active habits can be chosen for the day, and they are marked on the Today rows', async () => {
    const c = await user('priorities');
    const a = await makeHabit(c, { name: 'A' });
    const b = await makeHabit(c, { name: 'B' });
    const other = await makeHabit(c, { name: 'C' });
    const saved = await c.put(`/api/gentle/${TODAY}?${q}`, { priorities: [a, b] });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    const data = await today(c);
    assert.deepEqual(data.priorities, [a, b]);
    assert.equal(data.habits.find((row) => row.id === a).priority, true);
    assert.equal(data.habits.find((row) => row.id === other).priority, false);
  });

  test('a third habit, a repeated habit, or an unknown one is refused', async () => {
    const c = await user('badpriorities');
    const a = await makeHabit(c, { name: 'A' });
    const b = await makeHabit(c, { name: 'B' });
    const d = await makeHabit(c, { name: 'D' });
    assert.equal((await c.put(`/api/gentle/${TODAY}?${q}`, { priorities: [a, b, d] })).status, 400);
    assert.equal((await c.put(`/api/gentle/${TODAY}?${q}`, { priorities: [a, a] })).status, 400);
    assert.equal((await c.put(`/api/gentle/${TODAY}?${q}`, { priorities: [999999] })).status, 400);
    assert.equal((await c.put(`/api/gentle/${TODAY}?${q}`, { priorities: ['x'] })).status, 400);
  });

  test('other people’s habits and archived habits cannot be prioritised', async () => {
    const owner = await user('owner-p');
    const mine = await user('mine-p');
    const theirs = await makeHabit(owner, { name: 'Theirs' });
    assert.equal((await mine.put(`/api/gentle/${TODAY}?${q}`, { priorities: [theirs] })).status, 400);

    const archived = await makeHabit(mine, { name: 'Gone' });
    await mine.del(`/api/habits/${archived}?${q}`);
    assert.equal((await mine.put(`/api/gentle/${TODAY}?${q}`, { priorities: [archived] })).status, 400);
  });

  test('priorities are for today only, and an empty list clears them', async () => {
    const c = await user('clearp');
    const a = await makeHabit(c, { name: 'A' });
    assert.equal((await c.put(`/api/gentle/${YESTERDAY}?${q}`, { priorities: [a] })).status, 400);
    await c.put(`/api/gentle/${TODAY}?${q}`, { priorities: [a] });
    assert.deepEqual((await today(c)).priorities, [a]);
    const cleared = await c.put(`/api/gentle/${TODAY}?${q}`, { priorities: [] });
    assert.equal(cleared.status, 200);
    assert.deepEqual((await today(c)).priorities, []);
  });
});

describe('the mode is kept and can be switched back at any time', () => {
  test('turning Gentle Mode on and off is saved, and it does not change recorded completions', async () => {
    const c = await user('mode');
    const id = await makeHabit(c, { name: 'Journal', gentleLabel: 'Write one sentence' });
    await c.put(`/api/habits/${id}/days/${TODAY}?${q}`, { mode: 'gentle' });

    assert.equal((await c.post('/api/settings', { gentleMode: true })).body.gentleMode, true);
    assert.equal((await c.get('/api/session')).body.user.gentleMode, true);
    assert.equal((await rowOf(c, id)).level, 'gentle');

    assert.equal((await c.post('/api/settings', { gentleMode: false })).body.gentleMode, false);
    assert.equal((await c.get('/api/session')).body.user.gentleMode, false);
    assert.equal((await rowOf(c, id)).level, 'gentle', 'switching back keeps the gentle record');
  });

  test('Gentle Mode is never switched on by the system', async () => {
    const c = await user('nodefault');
    await makeHabit(c, { name: 'Anything' });
    assert.equal((await c.get('/api/session')).body.user.gentleMode, false);
  });
});

describe('analysis separates standard from gentle', () => {
  test('the week shows gentle and standard completions apart', async () => {
    const c = await user('analysis');
    const gentle = await makeHabit(c, { name: 'Walk', gentleLabel: 'A short walk' });
    const full = await makeHabit(c, { name: 'Run' });
    await c.put(`/api/habits/${gentle}/days/${TODAY}?${q}`, { mode: 'gentle' });
    await c.put(`/api/habits/${full}/days/${TODAY}?${q}`, {});
    const res = await c.get(`/api/analysis?range=week&anchor=${TODAY}&${q}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.totals.habitsDone, 2);
    assert.equal(res.body.totals.standardHabitsDone, 1);
    assert.equal(res.body.totals.gentleHabitsDone, 1);
    assert.ok(res.body.totals.standardRate < res.body.totals.rate);
    const walk = res.body.habits.find((row) => row.id === gentle);
    assert.equal(walk.gentleDone, 1);
    assert.equal(walk.standardDone, 0);
  });
});
