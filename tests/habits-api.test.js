// The habit types, progress records, versioned edits and pauses through the real API.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, client, uniqueEmail, TODAY } from './support.js';

let server;
const q = `today=${TODAY}`;

before(async () => { server = await startServer(); });
after(async () => { await server?.stop(); });

async function user(label) {
  const c = client(server.base);
  const reg = await c.post('/api/auth/register', { name: label, email: uniqueEmail(label), password: 'a-good-pass' });
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  return c;
}

async function makeHabit(c, body, extra = '') {
  const res = await c.post(`/api/habits?${q}${extra}`, body);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.id;
}

const todayRow = async (c, id, day = TODAY) => {
  const res = await c.get(`/api/today?${q}&day=${day}`);
  return res.body.habits.find((row) => row.id === id);
};

const log = (c, id, body) => c.post(`/api/habits/${id}/progress?${q}`, body);

describe('habit types', () => {
  test('a count habit takes progress, and a day is met when the total reaches the target', async () => {
    const c = await user('counter');
    const id = await makeHabit(c, { name: 'Water', habitType: 'quantitative', targetValue: 8, unit: 'glasses' });
    const first = await log(c, id, { amount: 3, clientKey: 'water-0001' });
    assert.equal(first.status, 201);
    assert.equal(first.body.total, 3);
    assert.equal(first.body.met, false);
    const second = await log(c, id, { amount: 5, clientKey: 'water-0002' });
    assert.equal(second.body.total, 8);
    assert.equal(second.body.met, true);
    const row = await todayRow(c, id);
    assert.equal(row.habitType, 'quantitative');
    assert.equal(row.progress.total, 8);
    assert.equal(row.done, true);
  });

  test('a correction can go down, but a day can never go below zero', async () => {
    const c = await user('corrector');
    const id = await makeHabit(c, { name: 'Pages', habitType: 'quantitative', targetValue: 20, unit: 'pages' });
    await log(c, id, { amount: 10, clientKey: 'pages-0001' });
    const down = await log(c, id, { amount: -4, clientKey: 'pages-0002' });
    assert.equal(down.body.total, 6);
    const below = await log(c, id, { amount: -10, clientKey: 'pages-0003' });
    assert.equal(below.status, 400);
    assert.match(below.body.error, /below zero/);
  });

  test('a duration habit records minutes against its target', async () => {
    const c = await user('timer');
    const id = await makeHabit(c, { name: 'Study', habitType: 'duration', targetValue: 30 });
    const res = await log(c, id, { amount: 20, clientKey: 'study-0001' });
    assert.equal(res.body.met, false);
    const row = await todayRow(c, id);
    assert.equal(row.unit, 'min');
    assert.equal(row.target, 30);
  });

  test('a reduction habit is met while it stays at or under the limit', async () => {
    const c = await user('limiter');
    const id = await makeHabit(c, { name: 'Sugary drinks', habitType: 'reduction', targetValue: 2, stretchValue: 1, unit: 'drinks' });
    const over = await log(c, id, { amount: 3, clientKey: 'drinks-0001' });
    assert.equal(over.body.met, false);
    const back = await log(c, id, { amount: -2, clientKey: 'drinks-0002' });
    assert.equal(back.body.total, 1);
    assert.equal(back.body.met, true);
    assert.equal(back.body.stretchMet, true, 'one drink meets the stretch limit');
  });

  test('a boolean habit does not take progress, and a measured one does not take ticks', async () => {
    const c = await user('mixed');
    const tick = await makeHabit(c, { name: 'Make the bed' });
    const count = await makeHabit(c, { name: 'Read', habitType: 'quantitative', targetValue: 5, unit: 'pages' });
    assert.equal((await log(c, tick, { amount: 1, clientKey: 'bed-000001' })).status, 400);
    assert.equal((await c.put(`/api/habits/${count}/days/${TODAY}`)).status, 400);
    assert.equal((await c.put(`/api/habits/${tick}/days/${TODAY}`)).status, 200);
  });
});

describe('progress records', () => {
  test('a repeated request with the same key changes nothing', async () => {
    const c = await user('repeat');
    const id = await makeHabit(c, { name: 'Walk', habitType: 'quantitative', targetValue: 5000, unit: 'steps' });
    const first = await log(c, id, { amount: 1200, clientKey: 'walk-repeat-1' });
    const again = await log(c, id, { amount: 1200, clientKey: 'walk-repeat-1' });
    assert.equal(first.status, 201);
    assert.equal(again.status, 200);
    assert.equal(again.body.duplicate, true);
    assert.equal(again.body.record.id, first.body.record.id);
    const records = await c.get(`/api/habits/${id}/progress?${q}`);
    assert.equal(records.body.total, 1200);
    assert.equal(records.body.records.length, 1);
  });

  test('simultaneous identical requests create one record', async () => {
    const c = await user('race');
    const id = await makeHabit(c, { name: 'Steps', habitType: 'quantitative', targetValue: 100, unit: 'steps' });
    await Promise.all(Array.from({ length: 5 }, () => log(c, id, { amount: 10, clientKey: 'steps-race-01' })));
    const records = await c.get(`/api/habits/${id}/progress?${q}`);
    assert.equal(records.body.records.length, 1);
    assert.equal(records.body.total, 10);
  });

  test('invalid amounts, keys and days are refused', async () => {
    const c = await user('invalid');
    const id = await makeHabit(c, { name: 'Save', habitType: 'quantitative', targetValue: 50, unit: 'R' });
    const bad = [
      { amount: 0, clientKey: 'save-key-001' },
      { amount: 'lots', clientKey: 'save-key-001' },
      { amount: 1.234, clientKey: 'save-key-001' },
      { amount: 100001, clientKey: 'save-key-001' },
      { amount: 5 },
      { amount: 5, clientKey: 'short' },
      { amount: 5, clientKey: 'has spaces here' }
    ];
    for (const body of bad) {
      const res = await log(c, id, body);
      assert.equal(res.status, 400, JSON.stringify(body));
    }
    const future = await log(c, id, { amount: 5, clientKey: 'save-future-1', day: '2026-12-04' });
    assert.equal(future.status, 400);
    const rawText = await c.rawPost(`/api/habits/${id}/progress?${q}`, '{"amount": 5');
    assert.equal(rawText.status, 400);
  });

  test('a record can be removed, and the day total follows', async () => {
    const c = await user('undo');
    const id = await makeHabit(c, { name: 'Pages', habitType: 'quantitative', targetValue: 10, unit: 'pages' });
    const made = await log(c, id, { amount: 10, clientKey: 'undo-key-001' });
    assert.equal(made.body.met, true);
    const removed = await c.del(`/api/habits/${id}/progress/${made.body.record.id}?${q}`);
    assert.equal(removed.body.total, 0);
    assert.equal(removed.body.met, false);
  });

  test('other people cannot log progress against a habit', async () => {
    const owner = await user('owner');
    const other = await user('intruder');
    const id = await makeHabit(owner, { name: 'Private', habitType: 'quantitative', targetValue: 3, unit: 'x' });
    const res = await log(other, id, { amount: 1, clientKey: 'intrude-001' });
    assert.equal(res.status, 404);
  });

  test('progress is refused once a habit is archived', async () => {
    const c = await user('archive-progress');
    const id = await makeHabit(c, { name: 'Old', habitType: 'quantitative', targetValue: 3, unit: 'x' });
    await c.del(`/api/habits/${id}?${q}`);
    const res = await log(c, id, { amount: 1, clientKey: 'old-key-0001' });
    assert.equal(res.status, 409);
  });
});

describe('validating habit settings', () => {
  test('bad types, targets, goals and descriptive fields are refused', async () => {
    const c = await user('settings');
    const cases = [
      [{ name: 'A', habitType: 'weird' }, /habit type/],
      [{ name: 'A', habitType: 'quantitative' }, /target/],
      [{ name: 'A', habitType: 'quantitative', targetValue: 0 }, /above zero/],
      [{ name: 'A', habitType: 'quantitative', targetValue: 5, stretchValue: 4 }, /higher than the target/],
      [{ name: 'A', habitType: 'reduction', targetValue: 2, stretchValue: 3 }, /lower than the limit/],
      [{ name: 'A', scheduleMode: 'monthly', monthlyGoal: 40 }, /1 and 31/],
      [{ name: 'A', scheduleMode: 'interval', intervalDays: 1 }, /2 to 30/],
      [{ name: 'A', scheduleMode: 'weekly', weeklyGoal: 9 }, /1 and 7/],
      [{ name: 'A', category: 'nonsense' }, /category/],
      [{ name: 'A', difficulty: 'huge' }, /easy, medium or hard/],
      [{ name: 'A', reason: 'x'.repeat(201) }, /200 characters/],
      [{ name: 'A', habitType: 'quantitative', targetValue: 1.234, unit: 'x' }, /two decimal/]
    ];
    for (const [body, pattern] of cases) {
      const res = await c.post(`/api/habits?${q}`, body);
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.match(res.body.error, pattern);
    }
  });

  test('descriptive details are stored and shown on the habit', async () => {
    const c = await user('details');
    const id = await makeHabit(c, {
      name: 'Journal',
      category: 'mind',
      difficulty: 'easy',
      reason: 'To notice my week',
      timeOfDay: 'evening'
    });
    const row = await todayRow(c, id);
    assert.equal(row.reason, 'To notice my week');
    assert.equal(row.difficulty, 'easy');
    assert.equal(row.category, 'mind');
    assert.equal(row.timeOfDay, 'evening');
  });
});

describe('editing keeps history', () => {
  test('a schedule change starts today, and a past day keeps the schedule it was judged by', async () => {
    const c = await user('history');
    const id = await makeHabit(c, { name: 'Stretch', day: '2026-11-20' });
    assert.equal((await c.put(`/api/habits/${id}/days/2026-11-21`)).status, 200);
    const before = await todayRow(c, id, '2026-11-21');
    assert.equal(before.scheduleMode, 'weekdays');
    assert.equal(before.done, true);

    assert.equal((await c.patch(`/api/habits/${id}?${q}`, { scheduleMode: 'weekly', weeklyGoal: 2 })).status, 200);
    const today = await todayRow(c, id);
    assert.equal(today.scheduleMode, 'weekly');
    assert.equal(today.weeklyGoal, 2);

    const after = await todayRow(c, id, '2026-11-21');
    assert.equal(after.scheduleMode, 'weekdays', 'the past day is unchanged');
    assert.equal(after.done, true, 'the past tick is unchanged');
  });

  test('changing a target keeps the old target on past days', async () => {
    const c = await user('target-history');
    const id = await makeHabit(c, { name: 'Read', day: '2026-11-20', habitType: 'quantitative', targetValue: 10, unit: 'pages' });
    await c.post(`/api/habits/${id}/progress?${q}`, { amount: 10, day: '2026-11-21', clientKey: 'read-past-01' });
    assert.equal((await todayRow(c, id, '2026-11-21')).done, true);
    await c.patch(`/api/habits/${id}?${q}`, { targetValue: 20 });
    assert.equal((await todayRow(c, id, '2026-11-21')).progress.target, 10, 'past target kept');
    assert.equal((await todayRow(c, id, '2026-11-21')).done, true, 'past day still met');
    assert.equal((await todayRow(c, id)).progress.target, 20);
  });

  test('a change that is not about the schedule does not start a new version', async () => {
    const c = await user('rename');
    const id = await makeHabit(c, { name: 'Walk' });
    const res = await c.patch(`/api/habits/${id}?${q}`, { name: 'Morning walk', timeOfDay: 'morning' });
    assert.equal(res.status, 200);
    const row = await todayRow(c, id);
    assert.equal(row.name, 'Morning walk');
    assert.equal(row.timeOfDay, 'morning');
  });
});

describe('pauses', () => {
  test('a paused habit is listed as paused and is not due until it resumes', async () => {
    const c = await user('pause');
    const id = await makeHabit(c, { name: 'Gym' });
    assert.equal((await c.post(`/api/habits/${id}/pause?${q}`, {})).status, 200);
    let row = await todayRow(c, id);
    assert.equal(row.paused, true);
    assert.equal(row.due, false);
    assert.equal((await c.post(`/api/habits/${id}/resume?${q}`, {})).status, 200);
    row = await todayRow(c, id);
    assert.equal(row.paused, false);
    assert.equal(row.due, true);
  });

  test('pausing twice is harmless, and an archived habit cannot be paused', async () => {
    const c = await user('pause-twice');
    const id = await makeHabit(c, { name: 'Gym' });
    await c.post(`/api/habits/${id}/pause?${q}`, {});
    const again = await c.post(`/api/habits/${id}/pause?${q}`, {});
    assert.equal(again.body.changed, false);
    await c.del(`/api/habits/${id}?${q}`);
    assert.equal((await c.post(`/api/habits/${id}/pause?${q}`, {})).status, 409);
  });
});

describe('analysis and empty accounts', () => {
  test('the analysis counts a measured habit that met its target', async () => {
    const c = await user('analysis');
    const id = await makeHabit(c, { name: 'Water', habitType: 'quantitative', targetValue: 4, unit: 'glasses' });
    await log(c, id, { amount: 4, clientKey: 'analysis-0001' });
    const res = await c.get(`/api/analysis?${q}&range=week`);
    const row = res.body.habits.find((item) => item.id === id);
    assert.equal(row.done, 1);
    assert.equal(res.body.totals.habitsDone, 1);
  });

  test('a brand new account gets an empty but valid Today page', async () => {
    const c = await user('blank');
    const res = await c.get(`/api/today?${q}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.progress.total, 0);
    assert.equal(res.body.streak.current, 0);
    assert.equal(res.body.month.percent, 0);
  });
});

test('the Habits page can request off-day habits without changing daily statistics', async () => {
  const c = await user('all-habits');
  const id = await makeHabit(c, { name: 'Monday walk', scheduleMode: 'weekdays', scheduleDays: [0] });
  const standard = await c.get(`/api/today?${q}&day=${TODAY}`);
  const expanded = await c.get(`/api/today?${q}&day=${TODAY}&allHabits=1`);
  assert.equal(standard.status, 200);
  assert.equal(expanded.status, 200);
  assert.equal(standard.body.habits.some(row => row.id === id), false);
  assert.equal(expanded.body.habits.find(row => row.id === id).due, false);
  assert.deepEqual(expanded.body.progress, standard.body.progress);
});
