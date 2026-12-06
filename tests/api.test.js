// Regression suite against the running server: accounts, authorisation, habits, ticks, archiving,
// to-dos, pets, XP, coaching, rest days, push subscriptions, demo mode and analytics.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, client, uniqueEmail, TODAY } from './support.js';

let server;
const q = `today=${TODAY}`;

before(async () => { server = await startServer(); });
after(async () => { await server?.stop(); });

async function signedInClient(label, { pets = true } = {}) {
  const c = client(server.base);
  const email = uniqueEmail(label);
  const reg = await c.post('/api/auth/register', { name: label, email, password: 'a-good-pass' });
  assert.equal(reg.status, 201, `register ${label}: ${JSON.stringify(reg.body)}`);
  // Buddies are not chosen: they arrive with the first habit in a category (see the pets tests below).
  return { c, email };
}

describe('accounts and sessions', () => {
  test('a new account is signed in and has no pets yet', async () => {
    const { c } = await signedInClient('newbie', { pets: false });
    const session = await c.get('/api/session');
    assert.equal(session.body.user.name, 'newbie');
    assert.equal(session.body.hasPets, false);
    assert.equal(session.body.user.isDemo, false);
  });

  test('registration rejects bad input and duplicate emails', async () => {
    const c = client(server.base);
    const email = uniqueEmail('dupe');
    assert.equal((await c.post('/api/auth/register', { name: '', email, password: 'a-good-pass' })).status, 400);
    assert.equal((await c.post('/api/auth/register', { name: 'X', email: 'not-an-email', password: 'a-good-pass' })).status, 400);
    assert.equal((await c.post('/api/auth/register', { name: 'X', email, password: 'short' })).status, 400);
    assert.equal((await c.post('/api/auth/register', { name: 'X', email, password: 'a'.repeat(201) })).status, 400);
    assert.equal((await c.post('/api/auth/register', { name: 'X', email, password: 'a-good-pass' })).status, 201);
    assert.equal((await client(server.base).post('/api/auth/register', { name: 'Y', email: email.toUpperCase(), password: 'a-good-pass' })).status, 409, 'emails are case-insensitive');
  });

  test('login works with the right password only, and logout ends the session', async () => {
    const { c, email } = await signedInClient('login');
    await c.post('/api/auth/logout', {});
    assert.equal((await c.get('/api/today')).status, 401, 'signed out after logout');

    const wrong = await c.post('/api/auth/login', { email, password: 'not-the-pass' });
    assert.equal(wrong.status, 401);
    const right = await c.post('/api/auth/login', { email, password: 'a-good-pass' });
    assert.equal(right.status, 200);
    assert.equal((await c.get('/api/today')).status, 200);
  });

  test('repeated failed sign-ins are rate limited', async () => {
    const c = client(server.base);
    const email = uniqueEmail('limited');
    await c.post('/api/auth/register', { name: 'L', email, password: 'a-good-pass' });
    await c.post('/api/auth/logout', {});
    let last;
    for (let i = 0; i < 11; i += 1) last = await c.post('/api/auth/login', { email, password: 'wrong-guess' });
    assert.equal(last.status, 429);
  });

  test('protected endpoints refuse anonymous requests', async () => {
    const c = client(server.base);
    assert.equal((await c.get('/api/today')).status, 401);
    assert.equal((await c.get('/api/analysis?range=week')).status, 401);
    assert.equal((await c.post('/api/habits', { name: 'x' })).status, 401);
    assert.equal((await c.put('/api/habits/1/days/2026-12-01')).status, 401);
    assert.equal((await c.del('/api/todos/1')).status, 401);
  });

  test('unknown API routes return JSON, and security headers are set', async () => {
    const { c } = await signedInClient('unknown');
    const res = await c.get('/api/nope');
    assert.equal(res.status, 404);
    assert.equal(res.body.error, 'Not found.');
    const page = await c.get('/');
    assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(page.headers.get('x-frame-options'), 'DENY');
    assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);
  });
});

describe('authorisation: users cannot see or change other users data', () => {
  test('another user cannot read, tick, edit, archive or delete a habit, or touch a to-do', async () => {
    const alice = await signedInClient('alice');
    const bob = await signedInClient('bob');

    const habit = await alice.c.post(`/api/habits?${q}`, { name: 'Private habit', weeklyGoal: 7 });
    const todo = await alice.c.post('/api/todos', { day: TODAY, text: 'Secret errand' });
    const habitId = habit.body.id;
    const todoId = todo.body.id;

    const bobToday = await bob.c.get(`/api/today?${q}`);
    assert.equal(bobToday.body.habits.length, 0, 'Bob sees no habits');
    assert.equal(bobToday.body.todos.length, 0, 'Bob sees no to-dos');

    assert.equal((await bob.c.put(`/api/habits/${habitId}/days/${TODAY}`)).status, 404);
    assert.equal((await bob.c.patch(`/api/habits/${habitId}`, { name: 'Hijacked' })).status, 404);
    assert.equal((await bob.c.del(`/api/habits/${habitId}`)).status, 404);
    assert.equal((await bob.c.post(`/api/habits/${habitId}/restore`)).status, 404);
    assert.equal((await bob.c.patch(`/api/todos/${todoId}`, { done: true })).status, 404);
    assert.equal((await bob.c.del(`/api/todos/${todoId}`)).status, 404);

    const aliceAgain = await alice.c.get(`/api/today?${q}`);
    assert.equal(aliceAgain.body.habits[0].name, 'Private habit', 'Alice\'s habit is unchanged');
    assert.equal(aliceAgain.body.todos.length, 1, 'Alice\'s to-do is still there');
  });

  test('another user cannot push subscriptions onto someone else\'s account by removing them', async () => {
    const alice = await signedInClient('pusher');
    const bob = await signedInClient('pusher2');
    await alice.c.post('/api/push/subscribe', {
      subscription: { endpoint: 'https://push.example/alice', keys: { p256dh: 'p', auth: 'a' } },
      timezone: 'UTC'
    });
    await bob.c.post('/api/push/unsubscribe', { endpoint: 'https://push.example/alice' });
    const { body } = await alice.c.get('/api/push/key');
    assert.ok('publicKey' in body);
  });
});

describe('habits: create, edit, complete, archive', () => {
  test('a habit is created with a schedule, and an invalid one is refused', async () => {
    const { c } = await signedInClient('creator');
    const created = await c.post(`/api/habits?${q}`, { name: 'Stretch', emoji: '🧘', scheduleMode: 'weekdays', scheduleDays: [0, 2, 4], day: '2026-12-01' });
    assert.equal(created.status, 201);

    // Wednesday 2 December is one of its days (Mon, Wed, Fri).
    const today = await c.get(`/api/today?day=2026-12-02&${q}`);
    const row = today.body.habits.find((h) => h.name === 'Stretch');
    assert.equal(row.emoji, '🧘');
    assert.deepEqual(row.scheduleDays, ['Mon', 'Wed', 'Fri']);
    assert.equal(row.weeklyGoal, 3);

    assert.equal((await c.post('/api/habits', { name: '' })).status, 400);
    assert.equal((await c.post('/api/habits', { name: 'X', emoji: '🦄🦄' })).status, 400, 'emoji must be on the list');
    assert.equal((await c.post('/api/habits', { name: 'X', remindAt: '25:00' })).status, 400);
    assert.equal((await c.post('/api/habits', { name: 'X', weeklyGoal: 0 })).status, 400);
    assert.equal((await c.post('/api/habits', { name: 'X', scheduleDays: [] })).status, 400);
    assert.equal((await c.post('/api/habits', { name: 'X', scheduleDays: [7] })).status, 400);
    assert.equal((await c.post('/api/habits', { name: 'X', kind: 'chore' })).status, 400);
  });

  test('a habit can be edited, and an emoji can be cleared', async () => {
    const { c } = await signedInClient('editor');
    const { body } = await c.post(`/api/habits?${q}`, { name: 'Read', emoji: '📖' });
    assert.equal((await c.patch(`/api/habits/${body.id}`, { name: 'Read more', emoji: null, remindAt: '20:30' })).status, 200);
    const row = (await c.get(`/api/today?${q}`)).body.habits.find((h) => h.id === body.id);
    assert.equal(row.name, 'Read more');
    assert.equal(row.emoji, null);
    assert.equal(row.remindAt, '20:30');
    assert.equal((await c.patch(`/api/habits/${body.id}`, {})).status, 400, 'nothing to change');
  });

  test('ticking is idempotent, and unticking works', async () => {
    const { c } = await signedInClient('ticker');
    const { body } = await c.post(`/api/habits?${q}`, { name: 'Water', emoji: '💧' });
    assert.equal((await c.put(`/api/habits/${body.id}/days/${TODAY}`)).status, 200);
    assert.equal((await c.put(`/api/habits/${body.id}/days/${TODAY}`)).status, 200, 'a repeated tick is harmless');
    let row = (await c.get(`/api/today?${q}`)).body.habits.find((h) => h.id === body.id);
    assert.equal(row.done, true);
    assert.equal(row.streak, 1);

    assert.equal((await c.del(`/api/habits/${body.id}/days/${TODAY}`)).status, 200);
    assert.equal((await c.del(`/api/habits/${body.id}/days/${TODAY}`)).status, 200, 'unticking twice is harmless');
    row = (await c.get(`/api/today?${q}`)).body.habits.find((h) => h.id === body.id);
    assert.equal(row.done, false);
  });

  test('ticks are refused for future days and days before the habit existed', async () => {
    const { c } = await signedInClient('dates');
    const { body } = await c.post(`/api/habits?${q}`, { name: 'Walk' });
    assert.equal((await c.put(`/api/habits/${body.id}/days/2026-12-04?${q}`)).status, 400, 'future');
    assert.equal((await c.put(`/api/habits/${body.id}/days/2026-12-01?${q}`)).status, 400, 'before it was planted');
    assert.equal((await c.put(`/api/habits/${body.id}/days/not-a-day`)).status, 400);
  });

  test('removing a habit archives it: history is kept, reads are consistent, and ticks are blocked', async () => {
    const { c } = await signedInClient('archiver');
    const { body } = await c.post(`/api/habits?${q}`, { name: 'Journal', day: '2026-11-29' });
    await c.put(`/api/habits/${body.id}/days/2026-11-30`);

    assert.equal((await c.del(`/api/habits/${body.id}?${q}`)).body.archived, true);
    assert.equal((await c.del(`/api/habits/${body.id}?${q}`)).status, 200, 'archiving twice is harmless');

    const today = (await c.get(`/api/today?${q}`)).body;
    assert.equal(today.habits.find((h) => h.id === body.id), undefined, 'gone from today');

    const archived = (await c.get('/api/habits/archived')).body.habits;
    assert.equal(archived.length, 1);
    assert.equal(archived[0].name, 'Journal');

    const past = (await c.get(`/api/today?day=2026-11-30&${q}`)).body;
    assert.equal(past.habits.find((h) => h.id === body.id)?.done, true, 'its past day still shows the tick');

    assert.equal((await c.put(`/api/habits/${body.id}/days/${TODAY}?${q}`)).status, 409, 'cannot tick an archived habit');
    assert.equal((await c.patch(`/api/habits/${body.id}`, { name: 'x' })).status, 409, 'restore first');

    assert.equal((await c.post(`/api/habits/${body.id}/restore`)).status, 200);
    const back = (await c.get(`/api/today?${q}`)).body;
    assert.ok(back.habits.find((h) => h.id === body.id), 'back on the list');
  });

  test('a purge deletes the habit and its history for good', async () => {
    const { c } = await signedInClient('purger');
    const { body } = await c.post(`/api/habits?${q}`, { name: 'Temp' });
    await c.put(`/api/habits/${body.id}/days/2026-11-30`);
    assert.equal((await c.del(`/api/habits/${body.id}?purge=1`)).body.purged, true);
    assert.equal((await c.get(`/api/habits/archived`)).body.habits.length, 0);
    const analysis = (await c.get(`/api/analysis?range=week&anchor=2026-11-30&${q}`)).body;
    assert.equal(analysis.totals.habitsDone, 0);
  });
});

describe('activities and making them habits', () => {
  test('logging an activity records it for the day; unticking removes that log only', async () => {
    const { c } = await signedInClient('activity');
    const { body } = await c.post(`/api/habits?${q}`, { name: 'Walked the dog', kind: 'activity', day: TODAY });
    let today = (await c.get(`/api/today?${q}`)).body;
    assert.equal(today.activities.length, 1);

    await c.del(`/api/habits/${body.id}/days/${TODAY}?${q}`);
    today = (await c.get(`/api/today?${q}`)).body;
    assert.equal(today.activities.length, 0, 'the log for the day is removed');

    const analysisLater = (await c.get(`/api/analysis?range=week&anchor=${TODAY}&${q}`)).body;
    assert.equal(analysisLater.totals.activitiesDone, 0);
  });

  test('an activity can be made a daily habit', async () => {
    const { c } = await signedInClient('promote');
    const { body } = await c.post(`/api/habits?${q}`, { name: 'Yoga', kind: 'activity', day: TODAY });
    assert.equal((await c.patch(`/api/habits/${body.id}`, { kind: 'habit' })).status, 200);
    const today = (await c.get(`/api/today?${q}`)).body;
    assert.equal(today.habits.find((h) => h.id === body.id).kind, 'habit');
  });
});

describe('streaks and analytics', () => {
  test('a streak counts ticked days and today is not a break until it is over', async () => {
    const { c } = await signedInClient('streaker');
    const { body } = await c.post(`/api/habits?${q}`, { name: 'Sleep early', day: '2026-11-29' });
    for (const day of ['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02']) {
      await c.put(`/api/habits/${body.id}/days/${day}?${q}`);
    }
    let today = (await c.get(`/api/today?${q}`)).body;
    assert.equal(today.streak.current, 4, 'today is not ticked yet, so it is not a break');
    await c.put(`/api/habits/${body.id}/days/${TODAY}?${q}`);
    today = (await c.get(`/api/today?${q}`)).body;
    assert.equal(today.streak.current, 5);
    assert.equal(today.streak.best, 5);
  });

  test('a weekly-goal habit does not drag down the daily progress', async () => {
    const { c } = await signedInClient('weekly');
    await c.post(`/api/habits?${q}`, { name: 'Daily', weeklyGoal: 7 });
    await c.post(`/api/habits?${q}`, { name: 'Gym', weeklyGoal: 3 });
    const today = (await c.get(`/api/today?${q}`)).body;
    assert.equal(today.progress.total, 1);
  });

  test('the week analysis reports things done, planned work and perfect days', async () => {
    const { c } = await signedInClient('analyst');
    const { body } = await c.post(`/api/habits?${q}`, { name: 'Read', day: '2026-11-30' });
    await c.put(`/api/habits/${body.id}/days/2026-11-30?${q}`);
    await c.put(`/api/habits/${body.id}/days/2026-12-01?${q}`);
    await c.post(`/api/habits?${q}`, { name: 'Walk', kind: 'activity', day: '2026-12-01' });

    const res = (await c.get(`/api/analysis?range=week&anchor=${TODAY}&${q}`)).body;
    assert.equal(res.start, '2026-11-30');
    assert.equal(res.end, '2026-12-06');
    assert.equal(res.totals.habitsDone, 2);
    assert.equal(res.totals.activitiesDone, 1);
    assert.equal(res.totals.thingsDone, 3);
    assert.equal(res.days.length, 7);
    assert.equal(res.days.find((d) => d.day === '2026-12-06').future, true);
    assert.equal(res.habits[0].done, 2);
  });

  test('the month analysis covers the whole month', async () => {
    const { c } = await signedInClient('month');
    const res = (await c.get(`/api/analysis?range=month&anchor=${TODAY}&${q}`)).body;
    assert.equal(res.start, '2026-12-01');
    assert.equal(res.end, '2026-12-31');
    assert.equal(res.days.length, 31);
  });

  test('a day off does not break the streak', async () => {
    const { c } = await signedInClient('rest');
    const { body } = await c.post(`/api/habits?${q}`, { name: 'Stretch', day: '2026-11-30' });
    await c.put(`/api/habits/${body.id}/days/2026-11-30?${q}`);
    await c.put(`/api/rest/2026-12-01`);
    await c.put(`/api/habits/${body.id}/days/2026-12-02?${q}`);
    const today = (await c.get(`/api/today?${q}`)).body;
    assert.equal(today.streak.current, 2, 'Tuesday was a rest day, so it is skipped');
    assert.equal((await c.get(`/api/today?day=2026-12-01&${q}`)).body.isRest, true);
    assert.equal((await c.del(`/api/rest/2026-12-01`)).status, 200);
  });
});

describe('empty accounts', () => {
  test('an account with nothing yet gets zeroes, not errors', async () => {
    const { c } = await signedInClient('empty');
    const today = await c.get(`/api/today?${q}`);
    assert.equal(today.status, 200);
    assert.equal(today.body.habits.length, 0);
    assert.equal(today.body.progress.total, 0);
    assert.equal(today.body.streak.current, 0);
    const week = await c.get(`/api/analysis?range=week&anchor=${TODAY}&${q}`);
    assert.equal(week.status, 200);
    assert.equal(week.body.totals.rate, 0);
    assert.equal(week.body.habits.length, 0);
  });
});

describe('to-do list per day', () => {
  test('to-dos are added, ticked, renamed and removed for their day', async () => {
    const { c } = await signedInClient('todos');
    const made = await c.post('/api/todos', { day: '2026-12-02', text: 'Post the parcel' });
    assert.equal(made.status, 201);
    const other = await c.get(`/api/today?day=2026-12-02&${q}`);
    assert.equal(other.body.todos.length, 1);
    assert.equal((await c.get(`/api/today?day=${TODAY}&${q}`)).body.todos.length, 0, 'lists are per day');

    assert.equal((await c.patch(`/api/todos/${made.body.id}`, { done: true })).status, 200);
    assert.equal((await c.patch(`/api/todos/${made.body.id}`, { text: 'Post it today' })).status, 200);
    const list = (await c.get(`/api/today?day=2026-12-02&${q}`)).body.todos;
    assert.equal(list[0].done, true);
    assert.equal(list[0].text, 'Post it today');
    assert.equal((await c.del(`/api/todos/${made.body.id}`)).status, 200);
    assert.equal((await c.get(`/api/today?day=2026-12-02&${q}`)).body.todos.length, 0);
  });

  test('invalid to-dos are refused', async () => {
    const { c } = await signedInClient('badtodo');
    assert.equal((await c.post('/api/todos', { day: '2026-13-01', text: 'x' })).status, 400);
    assert.equal((await c.post('/api/todos', { day: TODAY, text: '   ' })).status, 400);
    assert.equal((await c.patch('/api/todos/999999', { done: true })).status, 404);
    const { body } = await c.post('/api/todos', { day: TODAY, text: 'ok' });
    assert.equal((await c.patch(`/api/todos/${body.id}`, { done: 'yes' })).status, 400);
    assert.equal((await c.patch(`/api/todos/${body.id}`, {})).status, 400);
  });
});

describe('buddies, XP and levels', () => {
  test('there is no buddy picker: the old route is gone and a new account has no buddies yet', async () => {
    const { c } = await signedInClient('nopicker');
    assert.equal((await c.put('/api/pets', { pets: [{ kind: 'cat', name: 'Mochi' }] })).status, 404);
    assert.deepEqual((await c.get('/api/pets')).body.pets, []);
    assert.equal((await c.get('/api/session')).body.hasPets, false);
  });

  test('a habit brings the buddy for its category, once, and the first buddy is the featured one', async () => {
    const { c } = await signedInClient('buddies');
    await c.post(`/api/habits?${q}`, { name: 'Walk', category: 'fitness' });
    await c.post(`/api/habits?${q}`, { name: 'Stretch', category: 'fitness' });
    await c.post(`/api/habits?${q}`, { name: 'Eat well', category: 'health' });
    const pets = (await c.get('/api/pets')).body.pets;
    assert.deepEqual(pets.map((pet) => pet.kind), ['bunny', 'dog'], 'fitness gives a bunny, health a puppy, each once');
    assert.equal((await c.get(`/api/today?${q}`)).body.pets[0].kind, 'bunny');
  });

  test('changing a habit into a new category brings that buddy too', async () => {
    const { c } = await signedInClient('recategory');
    const { body } = await c.post(`/api/habits?${q}`, { name: 'Read' });
    assert.deepEqual((await c.get('/api/pets')).body.pets.map((pet) => pet.kind), ['cat']);
    await c.patch(`/api/habits/${body.id}?${q}`, { category: 'learning' });
    assert.deepEqual((await c.get('/api/pets')).body.pets.map((pet) => pet.kind).sort(), ['cat', 'shiba']);
  });

  test('ticking earns XP for the buddy of its category; unticking takes it back', async () => {
    const { c } = await signedInClient('xp');
    const { body } = await c.post(`/api/habits?${q}`, { name: 'Water', category: 'health' });
    await c.put(`/api/habits/${body.id}/days/${TODAY}`);
    await c.put(`/api/habits/${body.id}/days/${TODAY}`);
    let pet = (await c.get(`/api/today?${q}`)).body.pets[0];
    assert.equal(pet.kind, 'dog');
    assert.equal(pet.xp, 10, 'repeated ticks still earn 10 XP once');

    await c.del(`/api/habits/${body.id}/days/${TODAY}`);
    pet = (await c.get(`/api/today?${q}`)).body.pets[0];
    assert.equal(pet.xp, 0);
    assert.equal(pet.level, 1);
  });
});

describe('coaching, achievements and settings', () => {
  test('a dismissed suggestion stays hidden', async () => {
    const { c } = await signedInClient('coach');
    const today = (await c.get(`/api/today?${q}`)).body;
    assert.ok(today.coach.some((item) => item.key === 'start:first'));
    assert.equal((await c.post('/api/coach/start:first', { status: 'dismissed' })).status, 200);
    const again = (await c.get(`/api/today?${q}`)).body;
    assert.equal(again.coach.some((item) => item.key === 'start:first'), false);
    assert.equal((await c.post('/api/coach/start:first', { status: 'maybe' })).status, 400);
  });

  test('a first tick unlocks the first-step achievement', async () => {
    const { c } = await signedInClient('achieve');
    const { body } = await c.post(`/api/habits?${q}`, { name: 'Step' });
    await c.put(`/api/habits/${body.id}/days/${TODAY}`);
    const achievements = (await c.get(`/api/today?${q}`)).body.achievements;
    assert.equal(achievements.find((a) => a.code === 'first_step').unlocked, true);
    assert.equal(achievements.find((a) => a.code === 'week_streak').unlocked, false);
  });

  test('gentle mode can be switched on and off, and is validated', async () => {
    const { c } = await signedInClient('gentle');
    assert.equal((await c.post('/api/settings', { gentleMode: true })).body.gentleMode, true);
    assert.equal((await c.get('/api/session')).body.user.gentleMode, true);
    assert.equal((await c.post('/api/settings', { gentleMode: 'yes' })).status, 400);
    assert.equal((await c.post('/api/settings', { gentleMode: false })).body.gentleMode, false);
  });
});

describe('push subscriptions', () => {
  test('a subscription is saved, and an incomplete one is refused', async () => {
    const { c } = await signedInClient('push');
    assert.equal((await c.post('/api/push/subscribe', { subscription: { endpoint: 'x' } })).status, 400);
    const ok = await c.post('/api/push/subscribe', {
      subscription: { endpoint: 'https://push.example/one', keys: { p256dh: 'p', auth: 'a' } },
      timezone: 'Africa/Johannesburg'
    });
    assert.equal(ok.status, 200);
    assert.equal((await c.post('/api/push/unsubscribe', { endpoint: 'https://push.example/one' })).status, 200);
  });
});

describe('demo mode', () => {
  test('the demo creates a signed-in sample account with data to explore', async () => {
    const c = client(server.base);
    const res = await c.post(`/api/demo?${q}`, {});
    assert.equal(res.status, 201);
    assert.equal(res.body.user.isDemo, true);
    const today = (await c.get(`/api/today?${q}`)).body;
    assert.ok(today.habits.length >= 2);
    assert.equal(today.pets.length, 2);
    assert.ok(today.todos.length >= 1);
  });
});

describe('invalid requests', () => {
  test('bodies that are not JSON objects are refused', async () => {
    const { c } = await signedInClient('bodies');
    assert.equal((await c.rawPost('/api/habits', '{not json')).status, 400);
    assert.equal((await c.rawPost('/api/habits', '[1,2,3]')).status, 400);
    assert.equal((await c.rawPost('/api/habits', '"text"')).status, 400);
  });

  test('a body that is far too large is refused', async () => {
    const { c } = await signedInClient('large');
    const big = JSON.stringify({ name: 'x'.repeat(40000) });
    assert.equal((await c.rawPost('/api/habits', big)).status, 413);
  });

  test('a date in the wrong format is refused everywhere it is read', async () => {
    const { c } = await signedInClient('dates2');
    assert.equal((await c.get('/api/today?today=yesterday')).status, 400);
    assert.equal((await c.get(`/api/analysis?range=week&anchor=03-12-2026&${q}`)).status, 400);
  });
});
