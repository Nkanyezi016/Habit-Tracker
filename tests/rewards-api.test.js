// Companion XP through the API: reward rules, duplicate and simultaneous requests, undo and re-completion,
// switching and reassigning companions, level-ups, and account isolation.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, client, uniqueEmail, TODAY } from './support.js';

let server;
const q = `today=${TODAY}`;
const CREATED = '2026-11-01';
before(async () => { server = await startServer(); });
after(async () => { await server?.stop(); });

async function account(label) {
  const c = client(server.base);
  const reg = await c.post('/api/auth/register', { name: label, email: uniqueEmail(label), password: 'a-good-pass' });
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  return c;
}

async function habit(c, body) {
  const res = await c.post(`/api/habits?${q}`, { day: CREATED, ...body });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.id;
}

const tick = (c, id, day = TODAY, body = {}) => c.put(`/api/habits/${id}/days/${day}?${q}`, body);
const untick = (c, id, day = TODAY) => c.del(`/api/habits/${id}/days/${day}?${q}`);
const today = async (c) => (await c.get(`/api/today?${q}`)).body;
const xpOf = async (c, kind) => (await today(c)).pets.find((pet) => pet.kind === kind)?.xp ?? 0;
const dayOffset = (n) => {
  const d = new Date(`${TODAY}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

describe('reward rules', () => {
  test('a standard completion pays 10 XP to the companion for its category', async () => {
    const c = await account('std');
    const id = await habit(c, { name: 'Water', emoji: '💧', category: 'health' });
    assert.equal(await xpOf(c, 'dog'), 0);
    const res = await tick(c, id);
    assert.equal(res.status, 200);
    assert.equal(await xpOf(c, 'dog'), 10, 'the health habit pays the puppy');
    assert.equal(res.body.rewards.awarded.length, 1);
    assert.equal(res.body.rewards.awarded[0].amount, 10);
  });

  test('a gentle completion pays 5 XP', async () => {
    const c = await account('gentle');
    const id = await habit(c, { name: 'Stretch', emoji: '🧘', category: 'fitness', gentleLabel: 'Two stretches' });
    await tick(c, id, TODAY, { mode: 'gentle' });
    assert.equal(await xpOf(c, 'bunny'), 5);
  });

  test('an activity pays 5 XP when it is logged', async () => {
    const c = await account('activity');
    await c.post(`/api/habits?${q}`, { name: 'Yoga class', kind: 'activity', day: TODAY });
    assert.equal(await xpOf(c, 'cat'), 5);
  });

  test('a repeated tick does not pay again', async () => {
    const c = await account('repeat');
    const id = await habit(c, { name: 'Read', emoji: '📖', category: 'learning' });
    for (let i = 0; i < 3; i += 1) await tick(c, id);
    assert.equal(await xpOf(c, 'shiba'), 10);
  });

  test('simultaneous requests for the same tick pay exactly once', async () => {
    const c = await account('race');
    const id = await habit(c, { name: 'Walk', emoji: '🚶', category: 'fitness' });
    const results = await Promise.all(Array.from({ length: 8 }, () => tick(c, id)));
    assert.ok(results.every((res) => res.status === 200));
    assert.equal(await xpOf(c, 'bunny'), 10, 'eight requests, one reward');
    const awards = results.flatMap((res) => res.body.rewards.awarded);
    assert.equal(awards.length, 1, 'only one of the requests granted the reward');
  });

  test('a habit that has no companion yet pays nothing until one exists', async () => {
    const c = await account('nopet');
    const id = await habit(c, { name: 'Journal', emoji: '📝', category: 'mind' });
    await tick(c, id);
    assert.equal(await xpOf(c, 'panda'), 10, 'the mind habit creates the panda and pays it');
  });
});

describe('undo and re-completion', () => {
  test('undoing a completion takes its XP back, and completing it again pays once more', async () => {
    const c = await account('undo');
    const id = await habit(c, { name: 'Water', emoji: '💧', category: 'health' });
    await tick(c, id);
    assert.equal(await xpOf(c, 'dog'), 10);
    const undone = await untick(c, id);
    assert.equal(undone.status, 200);
    assert.equal(undone.body.rewards.reversed.length, 1);
    assert.equal(await xpOf(c, 'dog'), 0);
    await tick(c, id);
    assert.equal(await xpOf(c, 'dog'), 10, 're-completion pays one reward, not two');
    await tick(c, id);
    assert.equal(await xpOf(c, 'dog'), 10);
  });

  test('upgrading a gentle completion pays only the difference, and downgrading takes it back', async () => {
    const c = await account('upgrade');
    const id = await habit(c, { name: 'Stretch', emoji: '🧘', category: 'fitness', gentleLabel: 'Two stretches' });
    await tick(c, id, TODAY, { mode: 'gentle' });
    await tick(c, id, TODAY, {});
    assert.equal(await xpOf(c, 'bunny'), 10);
    await tick(c, id, TODAY, { mode: 'gentle' });
    assert.equal(await xpOf(c, 'bunny'), 5);
  });

  test('undoing an earlier day in a run takes back only the rewards that depended on it', async () => {
    const c = await account('run');
    const id = await habit(c, { name: 'Water', emoji: '💧', category: 'health' });
    await tick(c, id, dayOffset(-1));
    await tick(c, id, TODAY);
    assert.equal(await xpOf(c, 'dog'), 20);
    await untick(c, id, dayOffset(-1));
    assert.equal(await xpOf(c, 'dog'), 10);
  });
});

describe('milestones, comebacks and weekly targets', () => {
  test('the tenth standard completion earns the milestone', async () => {
    const c = await account('milestone');
    const id = await habit(c, { name: 'Water', emoji: '💧', category: 'health' });
    let last = null;
    for (let back = 9; back >= 0; back -= 1) last = await tick(c, id, dayOffset(-back));
    assert.equal(await xpOf(c, 'dog'), 10 * 10 + 100, 'ten completions and the milestone');
    assert.ok(last.body.rewards.awarded.some((award) => award.rule === 'milestone'));
  });

  test('coming back after a week away earns the comeback reward on the return day', async () => {
    const c = await account('comeback');
    const id = await habit(c, { name: 'Read', emoji: '📖', category: 'learning' });
    await tick(c, id, dayOffset(-9));
    const back = await tick(c, id, dayOffset(-1));
    assert.ok(back.body.rewards.awarded.some((award) => award.rule === 'comeback' && award.amount === 15));
    assert.equal(await xpOf(c, 'shiba'), 10 + 10 + 15);
  });

  test('a flexible weekly habit that reaches its goal earns the weekly target, and losing the goal takes it back', async () => {
    const c = await account('weekly');
    // 2026-11-30 is a Monday and 2026-12-02 a Wednesday: the same Monday-to-Sunday week.
    const id = await habit(c, { name: 'Pilates', emoji: '🧘', category: 'fitness', scheduleMode: 'weekly', weeklyGoal: 2 });
    await tick(c, id, '2026-11-30');
    assert.equal(await xpOf(c, 'bunny'), 10);
    const reached = await tick(c, id, '2026-12-02');
    assert.ok(reached.body.rewards.awarded.some((award) => award.rule === 'weekly' && award.amount === 50));
    assert.equal(await xpOf(c, 'bunny'), 10 + 10 + 50);
    await untick(c, id, '2026-12-02');
    assert.equal(await xpOf(c, 'bunny'), 10, 'below the goal the weekly target is taken back');
  });
});

describe('switching and reassigning companions', () => {
  test('switching the active companion neither moves nor copies XP', async () => {
    const c = await account('switch');
    const dog = await c.post('/api/companions', { kind: 'dog' });
    const cat = await c.post('/api/companions', { kind: 'cat' });
    const id = await habit(c, { name: 'Water', emoji: '💧', category: 'health' });
    await tick(c, id);
    await c.post(`/api/companions/${cat.body.companion.id}/activate`);
    assert.equal(await xpOf(c, 'dog'), 10);
    assert.equal(await xpOf(c, 'cat'), 0, 'the active companion does not receive the reward');
    await c.post(`/api/companions/${dog.body.companion.id}/activate`);
    assert.equal(await xpOf(c, 'dog'), 10, 'switching back does not change the total');
  });

  test('an assigned companion receives the habit\'s rewards instead of the category companion', async () => {
    const c = await account('assign');
    const cat = await c.post('/api/companions', { kind: 'cat' });
    const id = await habit(c, { name: 'Water', emoji: '💧', category: 'health' });
    await c.patch(`/api/habits/${id}`, { companionId: cat.body.companion.id });
    await tick(c, id);
    assert.equal(await xpOf(c, 'cat'), 10, 'the assigned companion gets it');
    assert.equal(await xpOf(c, 'dog'), 0, 'the category companion does not get a copy');
  });

  test('reassigning a habit does not move past rewards: undoing them returns the XP to the original companion', async () => {
    const c = await account('reassign');
    const bunny = await c.post('/api/companions', { kind: 'bunny' });
    const cat = await c.post('/api/companions', { kind: 'cat' });
    const id = await habit(c, { name: 'Water', emoji: '💧', category: 'health' });
    await c.patch(`/api/habits/${id}`, { companionId: bunny.body.companion.id });
    await tick(c, id);
    await c.patch(`/api/habits/${id}`, { companionId: cat.body.companion.id });
    assert.equal(await xpOf(c, 'bunny'), 10);
    assert.equal(await xpOf(c, 'cat'), 0);
    await untick(c, id);
    assert.equal(await xpOf(c, 'bunny'), 0, 'the reversal goes to the companion that was paid');
    assert.equal(await xpOf(c, 'cat'), 0);
  });
});

describe('levels and growth on Today', () => {
  test('four completions reach level 2, and the Today companion shows the new level and stage', async () => {
    const c = await account('levelup');
    const ids = [];
    for (let i = 0; i < 4; i += 1) ids.push(await habit(c, { name: `Water ${i}`, emoji: '💧', category: 'general' }));
    let last = null;
    for (const id of ids) last = await tick(c, id);
    const levels = last.body.rewards.levels;
    assert.equal(levels.length, 1);
    assert.equal(levels[0].from, 1);
    assert.equal(levels[0].to, 2);
    const cat = (await today(c)).pets.find((pet) => pet.kind === 'cat');
    assert.equal(cat.xp, 40);
    assert.equal(cat.level, 2);
    assert.equal(cat.intoLevel, 0);
    assert.equal(cat.toNext, 80);
    assert.equal(cat.stage, 'Little Sprout');
    assert.equal((await today(c)).companion.growth.level, 2);
  });

  test('the roster shows each owned companion\'s level and stage', async () => {
    const c = await account('roster-growth');
    const id = await habit(c, { name: 'Water', emoji: '💧', category: 'health' });
    await tick(c, id);
    const roster = (await c.get('/api/companions')).body.roster;
    const dog = roster.find((pet) => pet.kind === 'dog');
    assert.equal(dog.xp, 10);
    assert.equal(dog.stage, 'Little Sprout');
    assert.equal(roster.find((pet) => pet.kind === 'bunny').owned, false);
  });
});

describe('account isolation and invalid requests', () => {
  test('one account\'s rewards are never visible or changed by another', async () => {
    const alice = await account('alice-xp');
    const bob = await account('bob-xp');
    const id = await habit(alice, { name: 'Water', emoji: '💧', category: 'health' });
    await tick(alice, id);
    assert.equal(await xpOf(alice, 'dog'), 10);
    assert.equal(await xpOf(bob, 'dog'), 0);
    assert.equal((await tick(bob, id)).status, 404, 'bob cannot tick alice\'s habit');
    assert.equal(await xpOf(alice, 'dog'), 10);
  });

  test('an invalid habit or companion in a request is refused without changing XP', async () => {
    const c = await account('invalid');
    const id = await habit(c, { name: 'Water', emoji: '💧', category: 'health' });
    assert.equal((await tick(c, 999999)).status, 404);
    assert.equal((await c.patch(`/api/habits/${id}`, { companionId: 424242 })).status, 404);
    assert.equal((await c.patch(`/api/habits/${id}`, { companionId: 'dog' })).status, 400);
    assert.equal(await xpOf(c, 'dog'), 0);
  });
});
