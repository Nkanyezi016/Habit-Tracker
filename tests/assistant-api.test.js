// The Flourish helper and the progress line over HTTP: the checklist, adding only what the person ticks, duplicate
// starters, the fourteen-day series from a first day, and that one person never sees another's data.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, client, uniqueEmail } from './support.js';

const DAY = '2026-12-03';
let server;
before(async () => { server = await startServer(); });
after(async () => { await server?.stop(); });

async function account(label) {
  const c = client(server.base);
  const reg = await c.post('/api/auth/register', { name: label, email: uniqueEmail(label.replace(/[^a-z]/gi, '') || 'user'), password: 'a-good-pass' });
  assert.equal(reg.status, 201);
  await c.post('/api/onboarding/skip', {});
  return { c };
}

describe('the helper', () => {
  test('a request returns a checklist and adds nothing by itself', async () => {
    const { c } = await account('Helper Reads');
    const before = await c.get(`/api/today?day=${DAY}&today=${DAY}&hour=10`);
    const res = await c.post('/api/assistant', { message: 'I cannot sleep and I scroll on my phone at night' });
    assert.equal(res.status, 200);
    assert.ok(res.body.suggestions.length > 0);
    const after = await c.get(`/api/today?day=${DAY}&today=${DAY}&hour=10`);
    assert.equal(after.body.progress.total, before.body.progress.total, 'nothing added until the person confirms');
  });

  test('ticking a suggestion adds it, and it is not offered again', async () => {
    const { c } = await account('Helper Adds');
    const first = await c.post('/api/assistant', { message: 'I feel anxious and stressed' });
    const pick = first.body.suggestions.find((item) => item.starterKey) ?? first.body.suggestions[0];
    const body = { name: pick.name, emoji: pick.emoji, kind: pick.kind, timeOfDay: pick.timeOfDay, category: pick.category, reason: pick.reason };
    if (pick.starterKey) body.starterKey = pick.starterKey;
    const added = await c.post('/api/habits', body);
    assert.ok([200, 201].includes(added.status), `added with ${added.status}`);
    const again = await c.post('/api/assistant', { message: 'I feel anxious and stressed' });
    if (pick.starterKey) {
      assert.ok(!again.body.suggestions.some((item) => item.starterKey === pick.starterKey));
    }
    assert.ok(!again.body.suggestions.some((item) => item.name === pick.name));
  });

  test('an activity can be added the same way, as an activity', async () => {
    const { c } = await account('Helper Activity');
    const res = await c.post('/api/assistant', { message: 'I need to get moving and walk more' });
    const activity = res.body.suggestions.find((item) => item.kind === 'activity');
    assert.ok(activity, 'an activity is suggested for movement');
    const added = await c.post(`/api/habits?today=${DAY}`, { name: activity.name, emoji: activity.emoji, kind: 'activity', timeOfDay: activity.timeOfDay, category: activity.category, reason: activity.reason });
    assert.equal(added.status, 201);
    const today = await c.get(`/api/today?day=${DAY}&today=${DAY}&hour=10`);
    assert.ok(today.body.activities.some((item) => item.name === activity.name) || today.body.habits.some((item) => item.name === activity.name));
  });

  test('an empty or missing request is refused gently, not with an error', async () => {
    const { c } = await account('Helper Empty');
    const res = await c.post('/api/assistant', {});
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.suggestions, []);
  });

  test('a safety request gets no tasks over HTTP either', async () => {
    const { c } = await account('Helper Safety');
    const res = await c.post('/api/assistant', { message: 'I want to end my life' });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.suggestions, []);
    assert.match(res.body.reply, /emergency|trust|crisis/);
  });

  test('the helper needs a signed-in account', async () => {
    const res = await client(server.base).post('/api/assistant', { message: 'sleep' });
    assert.equal(res.status, 401);
  });
});

describe('the progress line', () => {
  test('returns fourteen days ending today, even with nothing done', async () => {
    const { c } = await account('Line Empty');
    const res = await c.get(`/api/progress/recent?today=${DAY}&hour=10`);
    assert.equal(res.status, 200);
    assert.equal(res.body.days.length, 14);
    assert.equal(res.body.days.at(-1).day, DAY);
    assert.equal(res.body.days[0].day, '2026-11-20');
  });

  test('a single finished habit shows on its day, from the very first day', async () => {
    const { c } = await account('Line One');
    const made = await c.post(`/api/habits?today=${DAY}`, { name: 'Drink water', emoji: '💧', kind: 'habit' });
    assert.equal(made.status, 201);
    const tick = await c.put(`/api/habits/${made.body.id}/days/${DAY}`, { mode: 'standard' });
    assert.ok([200, 201].includes(tick.status));
    const res = await c.get(`/api/progress/recent?today=${DAY}&hour=10`);
    const today = res.body.days.at(-1);
    assert.equal(today.total, 1);
    assert.equal(today.done, 1);
  });

  test('another person sees only their own days', async () => {
    const one = await account('Line Owner');
    const made = await one.c.post(`/api/habits?today=${DAY}`, { name: 'Stretch', emoji: '🏋️', kind: 'habit' });
    await one.c.put(`/api/habits/${made.body.id}/days/${DAY}`, { mode: 'standard' });
    const other = await account('Line Other');
    const res = await other.c.get(`/api/progress/recent?today=${DAY}&hour=10`);
    assert.equal(res.body.days.at(-1).done, 0);
    assert.equal(res.body.days.at(-1).total, 0);
  });
});
