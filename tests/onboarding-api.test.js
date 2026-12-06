// Personalisation through the API: onboarding, starter habits (no duplicates), preferences, profile and isolation.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, client, uniqueEmail, TODAY } from './support.js';

let server;
before(async () => { server = await startServer(); });
after(async () => { await server?.stop(); });

async function account(label) {
  const c = client(server.base);
  const reg = await c.post('/api/auth/register', { name: label, email: uniqueEmail(label), password: 'a-good-pass' });
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  return c;
}

describe('onboarding state', () => {
  test('a new account is not onboarded, and sees the defaults', async () => {
    const c = await account('new');
    const session = (await c.get('/api/session')).body;
    assert.equal(session.user.onboarded, false);
    assert.equal(session.user.onboardingSkipped, false);
    assert.deepEqual(session.user.appearance, { theme: 'light', motion: 'system', textSize: 'normal', soundOn: false });
    assert.equal(session.user.avatar, null);
    assert.equal(session.user.passwordHash, undefined);
    const prefs = (await c.get('/api/preferences')).body.preferences;
    assert.deepEqual(prefs.goals, []);
    assert.equal(prefs.theme, 'light');
  });

  test('completing onboarding records it once, and a second completion changes nothing', async () => {
    const c = await account('complete');
    const first = await c.post('/api/onboarding/complete', {});
    assert.equal(first.status, 200);
    const stamp = (await c.get('/api/session')).body.user;
    assert.equal(stamp.onboarded, true);
    await c.post('/api/onboarding/complete', {});
    assert.equal((await c.get('/api/session')).body.user.onboarded, true);
  });

  test('skipping counts as onboarded, and records that it was skipped', async () => {
    const c = await account('skip');
    assert.equal((await c.post('/api/onboarding/skip', {})).status, 200);
    const user = (await c.get('/api/session')).body.user;
    assert.equal(user.onboarded, true);
    assert.equal(user.onboardingSkipped, true);
  });

  test('the chosen companion becomes active when onboarding completes', async () => {
    const c = await account('chosen');
    await c.post('/api/companions', { kind: 'bunny' });
    await c.post('/api/companions', { kind: 'penguin', name: 'Pip' });
    assert.equal((await c.post('/api/onboarding/complete', { companionKind: 'penguin' })).status, 200);
    const roster = (await c.get('/api/companions')).body;
    assert.equal(roster.roster.find((pet) => pet.kind === 'penguin').active, true);
    assert.equal(roster.roster.filter((pet) => pet.active).length, 1);
  });

  test('a companion that is not owned cannot be chosen', async () => {
    const c = await account('notowned');
    assert.equal((await c.post('/api/onboarding/complete', { companionKind: 'shiba' })).status, 400);
    assert.equal((await c.get('/api/session')).body.user.onboarded, false);
  });
});

describe('preferences and their persistence', () => {
  test('answers saved in one request are still there on the next', async () => {
    const c = await account('prefs');
    await c.put('/api/preferences', { goals: ['sleep', 'education'], obstacles: ['low-energy'], availableMinutes: 10 });
    await c.put('/api/preferences', { preferredTimes: ['evening'], supportStyle: 'gentle', onboardingStep: 3 });
    const prefs = (await c.get('/api/preferences')).body.preferences;
    assert.deepEqual(prefs.goals, ['sleep', 'education']);
    assert.deepEqual(prefs.obstacles, ['low-energy']);
    assert.equal(prefs.availableMinutes, 10);
    assert.deepEqual(prefs.preferredTimes, ['evening']);
    assert.equal(prefs.supportStyle, 'gentle');
    assert.equal(prefs.onboardingStep, 3);
  });

  test('invalid preferences are refused with a clear message and change nothing', async () => {
    const c = await account('badprefs');
    await c.put('/api/preferences', { goals: ['sleep'] });
    const res = await c.put('/api/preferences', { goals: ['sleep', 'nonsense'] });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /not one we offer/);
    assert.deepEqual((await c.get('/api/preferences')).body.preferences.goals, ['sleep']);
  });

  test('preferences and the quiet-hours window are saved together', async () => {
    const c = await account('quiet');
    const res = await c.put('/api/preferences', { quietStart: '22:00', quietEnd: '07:00', timezone: 'Africa/Johannesburg' });
    assert.equal(res.status, 200);
    const prefs = res.body.preferences;
    assert.equal(prefs.quietStart, '22:00');
    assert.equal(prefs.timezone, 'Africa/Johannesburg');
    assert.equal((await c.put('/api/preferences', { quietStart: null, quietEnd: null })).body.preferences.quietStart, null);
  });

  test('preferences are private to the account that set them', async () => {
    const alice = await account('alice-prefs');
    const bob = await account('bob-prefs');
    await alice.put('/api/preferences', { goals: ['creativity'], theme: 'dark' });
    const other = (await bob.get('/api/preferences')).body.preferences;
    assert.deepEqual(other.goals, []);
    assert.equal(other.theme, 'light');
    assert.equal((await alice.get('/api/preferences')).body.preferences.theme, 'dark');
  });
});

describe('starter habits', () => {
  test('recommendations follow the goals and mark the starters already added', async () => {
    const c = await account('recs');
    await c.put('/api/preferences', { goals: ['sleep'], preferredTimes: ['evening'] });
    const { recommendations } = (await c.get('/api/onboarding/recommendations')).body;
    assert.ok(recommendations.length > 0);
    assert.ok(recommendations.some((item) => item.goals.includes('sleep')));
    assert.ok(recommendations.every((item) => item.added === false));
    const pick = recommendations[0];
    const created = await c.post(`/api/habits?today=${TODAY}`, { name: pick.name, emoji: pick.emoji, category: pick.category, timeOfDay: pick.timeOfDay, starterKey: pick.key, day: TODAY });
    assert.equal(created.status, 201, JSON.stringify(created.body) + JSON.stringify(pick));
    const after = (await c.get('/api/onboarding/recommendations')).body.recommendations;
    assert.equal(after.find((item) => item.key === pick.key).added, true);
  });

  test('a starter is never added twice, even after it is archived', async () => {
    const c = await account('dupes');
    const first = await c.post(`/api/habits?today=${TODAY}`, { name: 'Drink a glass of water', emoji: '💧', category: 'health', starterKey: 'water', day: '2026-11-01' });
    assert.equal(first.status, 201);
    const again = await c.post(`/api/habits?today=${TODAY}`, { name: 'Drink a glass of water', emoji: '💧', category: 'health', starterKey: 'water', day: '2026-11-01' });
    assert.equal(again.status, 200);
    assert.equal(again.body.duplicate, true);
    assert.equal(again.body.id, first.body.id);
    await c.del(`/api/habits/${first.body.id}?today=${TODAY}`);
    const afterArchive = await c.post(`/api/habits?today=${TODAY}`, { name: 'Drink a glass of water', emoji: '💧', category: 'health', starterKey: 'water', day: '2026-11-01' });
    assert.equal(afterArchive.body.duplicate, true, 'an archived starter still counts as added');
  });

  test('an unknown starter key is refused', async () => {
    const c = await account('badstarter');
    const res = await c.post(`/api/habits?today=${TODAY}`, { name: 'Anything', starterKey: 'not-a-starter', day: '2026-11-01' });
    assert.equal(res.status, 400);
  });

  test('a user cannot see another user\'s starters as added', async () => {
    const alice = await account('alice-starter');
    const bob = await account('bob-starter');
    await alice.post(`/api/habits?today=${TODAY}`, { name: 'Read one page', category: 'learning', starterKey: 'read-page', day: '2026-11-01' });
    await alice.put('/api/preferences', { goals: ['education'] });
    await bob.put('/api/preferences', { goals: ['education'] });
    const bobRecs = (await bob.get('/api/onboarding/recommendations')).body.recommendations;
    assert.equal(bobRecs.find((item) => item.key === 'read-page').added, false);
  });
});

describe('profile', () => {
  test('the display name and avatar can be changed', async () => {
    const c = await account('profile');
    const res = await c.patch('/api/profile', { name: '  Mo  ', avatar: 'panda' });
    assert.equal(res.status, 200);
    assert.equal(res.body.user.name, 'Mo');
    assert.equal(res.body.user.avatar, 'panda');
    assert.equal((await c.patch('/api/profile', { avatar: null })).body.user.avatar, null);
  });

  test('a blank name, an unknown avatar and an empty change are refused', async () => {
    const c = await account('badprofile');
    assert.equal((await c.patch('/api/profile', { name: '   ' })).status, 400);
    assert.equal((await c.patch('/api/profile', { avatar: 'dragon' })).status, 400);
    assert.equal((await c.patch('/api/profile', {})).status, 400);
  });
});
