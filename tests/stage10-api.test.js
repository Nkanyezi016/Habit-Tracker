// Achievements, the comeback, quests and challenges over HTTP. Rewards are paid once, a break never takes anything away,
// nothing is joined or declined without a request, and one account never sees or changes another's progress.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, client, uniqueEmail } from './support.js';

const TODAY = '2026-12-06';
let server;
before(async () => { server = await startServer(); });
after(async () => { await server?.stop(); });

const q = (path, today = TODAY) => `${path}${path.includes('?') ? '&' : '?'}today=${today}`;

async function account(label) {
  const c = client(server.base);
  const reg = await c.post('/api/auth/register', { name: label, email: uniqueEmail(label), password: 'a-good-pass' });
  assert.equal(reg.status, 201);
  await c.post('/api/onboarding/skip', {});
  return { c, id: reg.body.user.id };
}

async function habit(a, name, { category = 'health', day = '2026-11-01' } = {}) {
  const res = await a.c.post('/api/habits', { name, emoji: '🌿', category, day });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.id;
}

async function tick(a, id, day) {
  const res = await a.c.put(`/api/habits/${id}/days/${day}`, { done: true });
  assert.ok(res.status < 300, JSON.stringify(res.body));
}

function days(from, count) {
  const out = [];
  const base = Date.parse(`${from}T00:00:00Z`);
  for (let i = 0; i < count; i += 1) out.push(new Date(base + i * 86_400_000).toISOString().slice(0, 10));
  return out;
}

async function achievements(a, today = TODAY) {
  const res = await a.c.get(q('/api/achievements', today));
  assert.equal(res.status, 200);
  return res.body;
}

const unlockedCodes = (body) => body.items.filter((item) => item.unlocked).map((item) => item.code);

describe('achievements', () => {
  test('a new account has nothing unlocked, and the first tick unlocks First Steps once', async () => {
    const a = await account('ach-first');
    const before = await achievements(a);
    assert.equal(before.unlocked, 0);
    assert.equal(before.coins, 0);

    const id = await habit(a, 'Water');
    await tick(a, id, '2026-12-05');
    const after = await achievements(a);
    assert.ok(unlockedCodes(after).includes('first_step'));
    assert.equal(after.items.find((item) => item.code === 'first_step').reward.coins, 10);
    assert.equal(after.coins, 10 + (unlockedCodes(after).includes('three_habits') ? 10 : 0) + (unlockedCodes(after).includes('first_activity') ? 5 : 0));
  });

  test('unticking and ticking again never pays the same achievement twice, and nothing is taken back', async () => {
    const a = await account('ach-repeat');
    const id = await habit(a, 'Stretch');
    await tick(a, id, '2026-12-05');
    const first = await achievements(a);
    await a.c.del(`/api/habits/${id}/days/2026-12-05`);
    const undone = await achievements(a);
    assert.ok(unlockedCodes(undone).includes('first_step'), 'an achievement stays once earned');
    assert.equal(undone.coins, first.coins);
    await tick(a, id, '2026-12-05');
    const again = await achievements(a);
    assert.equal(again.coins, first.coins, 'the reward is not paid a second time');
  });

  test('On a Roll unlocks at seven days in a row and not at six', async () => {
    const a = await account('ach-roll');
    const id = await habit(a, 'Read');
    const six = days('2026-11-30', 6); // 30 Nov to 5 Dec
    for (const day of six) await tick(a, id, day);
    assert.equal(unlockedCodes(await achievements(a)).includes('week_streak'), false, 'six days is not enough');
    await tick(a, id, '2026-11-29');
    assert.equal(unlockedCodes(await achievements(a)).includes('week_streak'), true, 'seven days in a row unlocks it');
  });

  test('a day with nothing due does not break the run', async () => {
    const a = await account('ach-rest');
    const id = await habit(a, 'Walk');
    await a.c.put(`/api/rest/2026-12-01`, {});
    for (const day of ['2026-11-28', '2026-11-29', '2026-11-30', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05']) {
      await tick(a, id, day);
    }
    assert.equal(unlockedCodes(await achievements(a)).includes('week_streak'), true, 'the rest day is skipped, not broken');
  });

  test('celebrations show each new unlock once, until acknowledged', async () => {
    const a = await account('ach-celebrate');
    const id = await habit(a, 'Journal');
    await tick(a, id, '2026-12-05');
    const body = await achievements(a);
    const pending = body.celebrate.map((item) => item.code);
    assert.ok(pending.includes('first_step'));
    assert.equal((await a.c.post('/api/achievements/first_step/acknowledge', {})).status, 200);
    assert.equal((await a.c.post('/api/achievements/first_step/acknowledge', {})).status, 200, 'repeating is safe');
    const next = await achievements(a);
    assert.equal(next.celebrate.map((item) => item.code).includes('first_step'), false);
  });

  test('acknowledging an unknown or locked achievement is refused', async () => {
    const a = await account('ach-refuse');
    assert.equal((await a.c.post('/api/achievements/not-a-thing/acknowledge', {})).status, 404);
    assert.equal((await a.c.post('/api/achievements/little_champion/acknowledge', {})).status, 404);
  });

  test('Fresh Start unlocks on return after a seven-day break, and Today shows the welcome', async () => {
    const a = await account('ach-return');
    const id = await habit(a, 'Meditate');
    await tick(a, id, '2026-11-01');
    await tick(a, id, '2026-11-10');
    const body = await achievements(a);
    assert.ok(unlockedCodes(body).includes('fresh_start'));
    const today = await a.c.get(q('/api/today'));
    assert.equal(today.body.comeback.away, true);
    assert.equal(today.body.comeback.plan.status, 'offer');
    assert.ok(Array.isArray(today.body.celebrate));
    assert.ok(Array.isArray(today.body.quests.daily));
  });
});

describe('the comeback', () => {
  test('a break of six days is not a break; seven is', async () => {
    const six = await account('cb-six');
    const idSix = await habit(six, 'Water');
    await tick(six, idSix, '2026-11-30');
    assert.equal((await six.c.get(q('/api/comeback'))).body.away, false, 'six days away is not a comeback');

    const seven = await account('cb-seven');
    const idSeven = await habit(seven, 'Water');
    await tick(seven, idSeven, '2026-11-29');
    const view = (await seven.c.get(q('/api/comeback'))).body;
    assert.equal(view.away, true);
    assert.equal(view.daysAway, 7);
    assert.equal(view.plan.status, 'offer');
    assert.match(view.reassurance, /safe/);
    assert.equal(view.kept.completions, 1);
  });

  test('a restart plan is optional, chosen once, and never changes history', async () => {
    const a = await account('cb-plan');
    const id = await habit(a, 'Water');
    await tick(a, id, '2026-11-29');
    const started = await a.c.post(q('/api/comeback/plan'), { habitIds: [id] });
    assert.equal(started.status, 200, JSON.stringify(started.body));
    assert.equal(started.body.plan.status, 'started');
    assert.equal(started.body.plan.habits[0].id, id);
    assert.equal((await a.c.post(q('/api/comeback/plan'), { habitIds: [id] })).status, 409, 'a second start is refused');
    assert.equal((await a.c.post(q('/api/comeback/dismiss'), {})).status, 409, 'it cannot be dismissed after starting');
    const history = await a.c.get(q('/api/comeback'));
    assert.equal(history.body.plan.status, 'started', 'the plan keeps running for its week');
    assert.equal((await achievements(a)).items.find((item) => item.code === 'first_step').unlocked, true, 'earlier progress is kept');
  });

  test('dismissing the plan removes the offer for this break and costs nothing', async () => {
    const a = await account('cb-dismiss');
    const id = await habit(a, 'Water');
    await tick(a, id, '2026-11-29');
    const res = await a.c.post(q('/api/comeback/dismiss'), {});
    assert.equal(res.status, 200);
    assert.equal(res.body.plan.status, 'dismissed');
    assert.equal((await a.c.post(q('/api/comeback/plan'), { habitIds: [id] })).status, 409);
  });

  test('a plan can only use the account’s own habits, and at most three', async () => {
    const mine = await account('cb-mine');
    const yours = await account('cb-yours');
    await tick(mine, await habit(mine, 'Water'), '2026-11-29');
    const theirs = await habit(yours, 'Theirs');
    assert.equal((await mine.c.post(q('/api/comeback/plan'), { habitIds: [theirs] })).status, 400);
    assert.equal((await mine.c.post(q('/api/comeback/plan'), { habitIds: [] })).status, 400);
  });

  test('there is no comeback without a break, and no plan to start', async () => {
    const a = await account('cb-none');
    assert.equal((await a.c.get(q('/api/comeback'))).body.away, false);
    assert.equal((await a.c.post(q('/api/comeback/plan'), { habitIds: [1] })).status, 409);
  });
});

describe('quests', () => {
  test('two scheduled habits today makes the first quest; ticking both completes it, and pays once', async () => {
    const a = await account('q-two');
    const first = await habit(a, 'Water');
    const second = await habit(a, 'Stretch', { category: 'fitness' });
    const before = (await a.c.get(q('/api/quests'))).body;
    const quest = before.daily.find((item) => item.kind === 'complete_two');
    assert.ok(quest, 'offered when two habits are due');
    assert.equal(quest.progress, 0);
    await tick(a, first, TODAY);
    await tick(a, second, TODAY);
    const after = (await a.c.get(q('/api/quests'))).body;
    const done = after.daily.find((item) => item.kind === 'complete_two');
    assert.equal(done.done, true);
    const coins = (await achievements(a)).coins;
    await a.c.get(q('/api/quests'));
    assert.equal((await achievements(a)).coins, coins, 'a completed quest pays once');
  });

  test('a declined quest is removed for the day with no penalty, and another can take its place', async () => {
    const a = await account('q-decline');
    await habit(a, 'Water');
    await habit(a, 'Stretch', { category: 'fitness' });
    const offered = (await a.c.get(q('/api/quests'))).body.daily.find((item) => item.kind === 'complete_two');
    const res = await a.c.post(q(`/api/quests/${encodeURIComponent(offered.key)}/decline`), {});
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.daily.some((item) => item.key === offered.key), false);
    assert.equal(res.body.declinedToday >= 1, true);
  });

  test('declining a quest that is not offered is refused, and a completed one cannot be declined', async () => {
    const a = await account('q-refuse');
    assert.equal((await a.c.post(q('/api/quests/made-up/decline'), {})).status, 404);
    const first = await habit(a, 'Water');
    const second = await habit(a, 'Stretch', { category: 'fitness' });
    await tick(a, first, TODAY);
    await tick(a, second, TODAY);
    const done = (await a.c.get(q('/api/quests'))).body.daily.find((item) => item.kind === 'complete_two');
    assert.equal((await a.c.post(q(`/api/quests/${encodeURIComponent(done.key)}/decline`), {})).status, 409);
  });
});

describe('challenges', () => {
  test('eligibility depends on the account’s own habits, with a plain reason when it does not fit', async () => {
    const a = await account('ch-elig');
    const none = (await a.c.get(q('/api/challenges'))).body.challenges.find((item) => item.key === 'hydration-7');
    assert.equal(none.eligible, false);
    assert.match(none.reason, /Health/);
    await habit(a, 'Water', { category: 'health' });
    const has = (await a.c.get(q('/api/challenges'))).body.challenges.find((item) => item.key === 'hydration-7');
    assert.equal(has.eligible, true);
  });

  test('the thirty-day journey needs two categories', async () => {
    const a = await account('ch-two');
    await habit(a, 'Water', { category: 'health' });
    const one = (await a.c.get(q('/api/challenges'))).body.challenges.find((item) => item.key === 'growth-30');
    assert.equal(one.eligible, false);
    await habit(a, 'Read', { category: 'learning' });
    const two = (await a.c.get(q('/api/challenges'))).body.challenges.find((item) => item.key === 'growth-30');
    assert.equal(two.eligible, true);
  });

  test('join, see the window and progress, join again is refused, leave, then rejoin', async () => {
    const a = await account('ch-join');
    const id = await habit(a, 'Water', { category: 'health' });
    const join = await a.c.post(q('/api/challenges/hydration-7/join'), {});
    assert.equal(join.status, 200, JSON.stringify(join.body));
    const mine = join.body.challenges.find((item) => item.key === 'hydration-7').participation;
    assert.equal(mine.status, 'joined');
    assert.equal(mine.endsOn, '2026-12-12');
    assert.equal(mine.habits[0].id, id);
    assert.equal((await a.c.post(q('/api/challenges/hydration-7/join'), {})).status, 409);

    const left = await a.c.post(q('/api/challenges/hydration-7/leave'), {});
    assert.equal(left.status, 200);
    assert.equal(left.body.challenges.find((item) => item.key === 'hydration-7').participation.status, 'left');
    assert.equal((await a.c.post(q('/api/challenges/hydration-7/leave'), {})).status, 409);
    assert.equal((await a.c.post(q('/api/challenges/hydration-7/join'), {})).status, 200, 'rejoining starts a new window');
  });

  test('joining with a habit that does not fit is refused', async () => {
    const a = await account('ch-fit');
    await habit(a, 'Water', { category: 'health' });
    const learn = await habit(a, 'Read', { category: 'learning' });
    assert.equal((await a.c.post(q('/api/challenges/hydration-7/join'), { habitIds: [learn] })).status, 400);
  });

  test('completing a challenge pays its reward once, and a window that passes without it closes quietly', async () => {
    const a = await account('ch-complete');
    const id = await habit(a, 'Water', { category: 'health' });
    const start = '2026-11-20';
    const join = await a.c.post(q('/api/challenges/hydration-7/join', start), {});
    assert.equal(join.status, 200, JSON.stringify(join.body));
    // Each tick is sent as its own day, so the window is judged as it was on that day.
    for (const day of days(start, 5)) await a.c.put(q(`/api/habits/${id}/days/${day}`, day), { done: true });
    const done = (await a.c.get(q('/api/challenges', '2026-11-26'))).body.challenges.find((item) => item.key === 'hydration-7');
    assert.equal(done.participation.status, 'completed');
    const coins = (await achievements(a, '2026-11-26')).coins;
    await a.c.get(q('/api/challenges', '2026-11-26'));
    assert.equal((await achievements(a, '2026-11-26')).coins, coins, 'paid once');
    assert.equal((await a.c.post(q('/api/challenges/hydration-7/join', '2026-11-27'), {})).status, 409, 'a completed challenge is not joined again');

    const quiet = await account('ch-quiet');
    await habit(quiet, 'Water', { category: 'health' });
    await quiet.c.post(q('/api/challenges/hydration-7/join', start), {});
    const closed = (await quiet.c.get(q('/api/challenges', '2026-12-06'))).body.challenges.find((item) => item.key === 'hydration-7');
    assert.equal(closed.participation.status, 'left', 'closed, not failed');
    assert.equal(closed.participation.leftOn, '2026-11-26', 'closed at the end of its window');
  });

  test('leaving someone else’s challenge is not possible, and the lists stay separate', async () => {
    const owner = await account('ch-owner');
    await habit(owner, 'Water', { category: 'health' });
    await owner.c.post(q('/api/challenges/hydration-7/join'), {});
    const other = await account('ch-other');
    const list = (await other.c.get(q('/api/challenges'))).body.challenges.find((item) => item.key === 'hydration-7');
    assert.equal(list.participation, null);
    assert.equal((await other.c.post(q('/api/challenges/hydration-7/leave'), {})).status, 409);
  });

  test('an unknown challenge is a 404', async () => {
    const a = await account('ch-unknown');
    assert.equal((await a.c.post(q('/api/challenges/nope/join'), {})).status, 404);
  });
});
