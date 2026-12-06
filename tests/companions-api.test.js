// Companion API: roster, adoption, naming, switching, habit assignment, interactions and account isolation.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, client, uniqueEmail, TODAY } from './support.js';

let server;
const q = `today=${TODAY}`;
// Habits are created today, so a Today check for them uses the real local date.
const now = new Date();
const NOW = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
const qNow = `today=${NOW}`;
before(async () => { server = await startServer(); });
after(async () => { await server?.stop(); });

async function account(label) {
  const c = client(server.base);
  const reg = await c.post('/api/auth/register', { name: label, email: uniqueEmail(label), password: 'a-good-pass' });
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  return c;
}

const habitIdOf = (res) => res.body.habit?.id ?? res.body.id;

describe('roster and adoption', () => {
  test('the roster lists all six companions with personalities, none owned at first', async () => {
    const c = await account('roster');
    const res = await c.get('/api/companions');
    assert.equal(res.status, 200);
    assert.equal(res.body.roster.length, 6);
    assert.ok(res.body.roster.every((pet) => pet.owned === false && pet.personality));
    assert.equal(res.body.activeId, null);
  });

  test('adopting a companion gives it the default name and makes it active when it is the first', async () => {
    const c = await account('adopt');
    const res = await c.post('/api/companions', { kind: 'bunny' });
    assert.equal(res.status, 201);
    assert.equal(res.body.created, true);
    assert.equal(res.body.companion.name, 'Bunny');
    assert.equal(res.body.companion.active, true);
  });

  test('adopting again is idempotent: no duplicate, and the name is not overwritten', async () => {
    const c = await account('twice');
    const first = await c.post('/api/companions', { kind: 'cat', name: 'Miso' });
    const again = await c.post('/api/companions', { kind: 'cat', name: 'Other' });
    assert.equal(again.status, 200);
    assert.equal(again.body.created, false);
    assert.equal(again.body.companion.id, first.body.companion.id);
    assert.equal(again.body.companion.name, 'Miso');
    const roster = await c.get('/api/companions');
    assert.equal(roster.body.roster.filter((pet) => pet.owned).length, 1);
  });

  test('a second companion is not active until the user switches to it', async () => {
    const c = await account('second');
    const bunny = await c.post('/api/companions', { kind: 'bunny' });
    const dog = await c.post('/api/companions', { kind: 'dog' });
    assert.equal(dog.body.companion.active, false);
    assert.equal((await c.get('/api/companions')).body.activeId, bunny.body.companion.id);
  });

  test('unknown kinds are refused', async () => {
    const c = await account('badkind');
    assert.equal((await c.post('/api/companions', { kind: 'dragon' })).status, 400);
    assert.equal((await c.post('/api/companions', {})).status, 400);
  });
});

describe('naming and switching', () => {
  test('a companion can be named on adoption and renamed later', async () => {
    const c = await account('naming');
    const adopted = await c.post('/api/companions', { kind: 'panda', name: '  Po  ' });
    assert.equal(adopted.body.companion.name, 'Po');
    const renamed = await c.patch(`/api/companions/${adopted.body.companion.id}`, { name: 'Dumpling' });
    assert.equal(renamed.status, 200);
    assert.equal(renamed.body.companion.name, 'Dumpling');
    const today = await c.get(`/api/today?${q}`);
    assert.equal(today.body.companion.name, 'Dumpling', 'the new name shows on Today');
  });

  test('names are validated', async () => {
    const c = await account('badnames');
    const pet = await c.post('/api/companions', { kind: 'shiba' });
    const id = pet.body.companion.id;
    assert.equal((await c.patch(`/api/companions/${id}`, { name: '   ' })).status, 400);
    assert.equal((await c.patch(`/api/companions/${id}`, { name: 'x'.repeat(21) })).status, 400);
    assert.equal((await c.patch(`/api/companions/${id}`, { name: '<b>hi</b>' })).status, 400);
    assert.equal((await c.patch(`/api/companions/${id}`, {})).status, 400);
    assert.equal((await c.get('/api/companions')).body.roster.find((p) => p.kind === 'shiba').name, 'Shiba');
  });

  test('switching the active companion keeps exactly one active', async () => {
    const c = await account('switch');
    const bunny = await c.post('/api/companions', { kind: 'bunny' });
    const penguin = await c.post('/api/companions', { kind: 'penguin' });
    const res = await c.post(`/api/companions/${penguin.body.companion.id}/activate`);
    assert.equal(res.status, 200);
    const roster = (await c.get('/api/companions')).body;
    assert.equal(roster.activeId, penguin.body.companion.id);
    assert.equal(roster.roster.filter((pet) => pet.active).length, 1);
    const today = await c.get(`/api/today?${q}`);
    assert.equal(today.body.companion.kind, 'penguin');
    assert.equal((await c.post(`/api/companions/${bunny.body.companion.id}/activate`)).status, 200);
  });
});

describe('assigning companions to habits', () => {
  test('a habit can be assigned to an owned companion and cleared again', async () => {
    const c = await account('assign');
    const dog = await c.post('/api/companions', { kind: 'dog' });
    const habit = await c.post('/api/habits', { name: 'Walk', emoji: '🚶', category: 'fitness' });
    const id = habitIdOf(habit);
    assert.equal((await c.patch(`/api/habits/${id}`, { companionId: dog.body.companion.id })).status, 200);
    const today = await c.get(`/api/today?${qNow}`);
    const row = today.body.habits.find((h) => h.id === id);
    assert.equal(row.companionId, dog.body.companion.id);
    assert.equal((await c.patch(`/api/habits/${id}`, { companionId: null })).status, 200);
    assert.equal((await c.get(`/api/today?${qNow}`)).body.habits.find((h) => h.id === id).companionId, null);
  });

  test('a habit cannot be assigned to someone else\'s companion or to a made-up id', async () => {
    const owner = await account('owner');
    const other = await account('other');
    const theirs = await owner.post('/api/companions', { kind: 'cat' });
    const habit = await other.post('/api/habits', { name: 'Read', emoji: '📖', category: 'learning' });
    const id = habitIdOf(habit);
    assert.equal((await other.patch(`/api/habits/${id}`, { companionId: theirs.body.companion.id })).status, 404);
    assert.equal((await other.patch(`/api/habits/${id}`, { companionId: 999999 })).status, 404);
    assert.equal((await other.patch(`/api/habits/${id}`, { companionId: 'nope' })).status, 400);
  });

  test('the companion for a habit\'s category is the companion the habit works with', async () => {
    const c = await account('category');
    await c.post('/api/habits', { name: 'Stretch', emoji: '🧘', category: 'health' });
    const today = await c.get(`/api/today?${qNow}`);
    assert.equal(today.body.companion.kind, 'dog', 'a health habit brings the puppy');
  });
});

describe('interactions', () => {
  test('tap, pet and play are recorded and answered in the companion voice', async () => {
    const c = await account('touch');
    const pet = await c.post('/api/companions', { kind: 'bunny', name: 'Hop' });
    const id = pet.body.companion.id;
    for (const kind of ['tap', 'pet', 'play']) {
      const res = await c.post(`/api/companions/${id}/interact`, { kind });
      assert.equal(res.status, 200, kind);
      assert.equal(res.body.interaction, kind);
      assert.ok(res.body.reaction.text.length > 0);
      assert.ok(['bounce', 'celebrate'].includes(res.body.reaction.animation));
    }
    const second = await c.post(`/api/companions/${id}/interact`, { kind: 'tap' });
    assert.equal(second.body.count, 2, 'the count of taps is kept');
  });

  test('interactions never change XP, levels or habits', async () => {
    const c = await account('noxp');
    const pet = await c.post('/api/companions', { kind: 'dog' });
    const before = (await c.get(`/api/today?${q}`)).body;
    for (let i = 0; i < 5; i += 1) await c.post(`/api/companions/${pet.body.companion.id}/interact`, { kind: 'pet' });
    const after = (await c.get(`/api/today?${q}`)).body;
    assert.equal(after.pets[0].xp, before.pets[0].xp);
    assert.equal(after.pets[0].level, before.pets[0].level);
  });

  test('an unknown interaction or companion is refused', async () => {
    const c = await account('badtouch');
    const pet = await c.post('/api/companions', { kind: 'cat' });
    assert.equal((await c.post(`/api/companions/${pet.body.companion.id}/interact`, { kind: 'feed' })).status, 400);
    assert.equal((await c.post('/api/companions/abc/interact', { kind: 'tap' })).status, 404);
    assert.equal((await c.post('/api/companions/424242/interact', { kind: 'tap' })).status, 404);
  });
});

describe('account isolation and signed-out access', () => {
  test('one account cannot see, rename, switch or touch another account\'s companion', async () => {
    const alice = await account('alice');
    const bob = await account('bob');
    const pet = await alice.post('/api/companions', { kind: 'panda', name: 'Mine' });
    const id = pet.body.companion.id;
    assert.equal((await bob.patch(`/api/companions/${id}`, { name: 'Stolen' })).status, 404);
    assert.equal((await bob.post(`/api/companions/${id}/activate`)).status, 404);
    assert.equal((await bob.post(`/api/companions/${id}/interact`, { kind: 'tap' })).status, 404);
    assert.equal((await alice.get('/api/companions')).body.roster.find((p) => p.kind === 'panda').name, 'Mine');
    assert.equal((await bob.get('/api/companions')).body.roster.filter((p) => p.owned).length, 0);
  });

  test('companion routes need a signed-in account', async () => {
    const anon = client(server.base);
    assert.equal((await anon.get('/api/companions')).status, 401);
    assert.equal((await anon.post('/api/companions', { kind: 'bunny' })).status, 401);
  });
});
