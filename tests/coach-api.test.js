// The coach and My Growth over HTTP. Suggestions change nothing until the person accepts them; every decision is
// kept; experiments can be undone; and one account cannot decide on another's suggestions.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { startServer, client, uniqueEmail } from './support.js';

const TODAY = '2026-12-06';
let server;
before(async () => { server = await startServer(); });
after(async () => { await server?.stop(); });

const q = (path) => `${path}${path.includes('?') ? '&' : '?'}today=${TODAY}`;

async function account(label) {
  const c = client(server.base);
  const reg = await c.post('/api/auth/register', { name: label, email: uniqueEmail(label), password: 'a-good-pass' });
  assert.equal(reg.status, 201);
  await c.post('/api/onboarding/skip', {});
  return { c, id: reg.body.user.id };
}

// A daily habit created on 1 Nov, ticked on three days inside the coach's window (8 Nov to 5 Dec).
async function lowHabit(a, name, ticks = ['2026-11-08', '2026-11-09', '2026-11-10']) {
  const created = await a.c.post('/api/habits', { name, emoji: '📖', category: 'learning', day: '2026-11-01' });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  for (const day of ticks) await a.c.put(`/api/habits/${created.body.id}/days/${day}`, { done: true });
  return created.body.id;
}

function db() { return new DatabaseSync(server.dbPath, { readOnly: true }); }
function versionCount(userId) {
  const conn = db();
  const { n } = conn.prepare('SELECT COUNT(*) AS n FROM habit_versions WHERE user_id = ?').get(userId);
  conn.close();
  return n;
}
function latestVersion(habitId) {
  const conn = db();
  const row = conn.prepare('SELECT schedule_mode, weekly_goal, target_value FROM habit_versions WHERE habit_id = ? ORDER BY effective_from DESC LIMIT 1').get(habitId);
  conn.close();
  return row;
}

describe('the coach before there is enough history', () => {
  test('a new account gets general suggestions and is told how many days are needed', async () => {
    const a = await account('fresh');
    const res = await a.c.get(q('/api/coach'));
    assert.equal(res.status, 200);
    assert.equal(res.body.mode, 'general');
    assert.equal(res.body.minimum, 14);
    assert.match(res.body.message, /needs 14 scheduled days/);
    assert.ok(res.body.insights.every((item) => item.key.startsWith('general:')));
  });
});

describe('the coach with history', () => {
  test('looking at suggestions changes nothing, and accepting one makes exactly one versioned change', async () => {
    const a = await account('consent');
    const habitId = await lowHabit(a, 'Read one page');
    const before = versionCount(a.id);

    const view = await a.c.get(q('/api/coach'));
    assert.equal(view.body.mode, 'personal');
    const item = view.body.insights.find((candidate) => candidate.key === `low:${habitId}`);
    assert.ok(item, 'the low rule offers a suggestion');
    assert.equal(item.data.rate, 11, 'three of 28 days is 11%');
    assert.equal(versionCount(a.id), before, 'reading the coach changed nothing');

    const accepted = await a.c.post(`/api/coach/${encodeURIComponent(item.key)}/decision?today=${TODAY}`, { decision: 'accept' });
    assert.equal(accepted.status, 200);
    assert.equal(versionCount(a.id), before + 1, 'accepting made one versioned change');
    const version = latestVersion(habitId);
    assert.equal(version.schedule_mode, 'weekly');
    assert.equal(version.weekly_goal, 2);
    assert.ok(!accepted.body.insights.some((candidate) => candidate.key === item.key), 'an accepted suggestion is not repeated');
  });

  test('customising checks the value and applies the person’s own number', async () => {
    const a = await account('custom');
    const habitId = await lowHabit(a, 'Stretch');
    const key = `low:${habitId}`;
    const refused = await a.c.post(`/api/coach/${encodeURIComponent(key)}/decision?today=${TODAY}`, { decision: 'customise', values: { weeklyGoal: 9 } });
    assert.equal(refused.status, 400);
    assert.match(refused.body.error, /between 1 and 7/);
    assert.equal(latestVersion(habitId).weekly_goal, 7, 'a refused value changes nothing');

    const ok = await a.c.post(`/api/coach/${encodeURIComponent(key)}/decision?today=${TODAY}`, { decision: 'customise', values: { weeklyGoal: 4 } });
    assert.equal(ok.status, 200);
    assert.equal(latestVersion(habitId).weekly_goal, 4);
  });

  test('dismissed and snoozed suggestions stay out of the way', async () => {
    const a = await account('quiet');
    const habitId = await lowHabit(a, 'Walk');
    const key = `low:${habitId}`;
    const baseline = versionCount(a.id);
    const dismissed = await a.c.post(`/api/coach/${encodeURIComponent(key)}/decision?today=${TODAY}`, { decision: 'dismiss' });
    assert.ok(!dismissed.body.insights.some((item) => item.key === key));
    const again = await a.c.get(q('/api/coach'));
    assert.ok(!again.body.insights.some((item) => item.key === key), 'a dismissed suggestion does not come back');
    assert.equal(versionCount(a.id), baseline, 'dismissing changed nothing');
  });

  test('snoozing hides a suggestion until its date', async () => {
    const a = await account('later');
    const habitId = await lowHabit(a, 'Journal');
    const key = `low:${habitId}`;
    const res = await a.c.post(`/api/coach/${encodeURIComponent(key)}/decision?today=${TODAY}`, { decision: 'snooze' });
    assert.equal(res.status, 200);
    assert.ok(!res.body.insights.some((item) => item.key === key));
  });

  test('an experiment applies the change for two weeks, and can be undone', async () => {
    const a = await account('trial');
    const habitId = await lowHabit(a, 'Stretch the legs');
    const key = `low:${habitId}`;
    const started = await a.c.post(`/api/coach/${encodeURIComponent(key)}/decision?today=${TODAY}`, { decision: 'experiment' });
    assert.equal(started.status, 200);
    assert.equal(started.body.experiments.length, 1);
    const experiment = started.body.experiments[0];
    assert.equal(experiment.status, 'running');
    assert.equal(experiment.kind, 'schedule');
    assert.equal(latestVersion(habitId).weekly_goal, 2);

    // Once accepted as an experiment the suggestion is decided, so it is no longer offered and cannot start twice.
    const again = await a.c.post(`/api/coach/${encodeURIComponent(key)}/decision?today=${TODAY}`, { decision: 'experiment' });
    assert.equal(again.status, 404, 'a decided suggestion is no longer offered');

    const undone = await a.c.post(`/api/coach/experiments/${experiment.id}/revert?today=${TODAY}`, {});
    assert.equal(undone.status, 200);
    assert.equal(undone.body.experiments[0].status, 'reverted');
    assert.equal(latestVersion(habitId).schedule_mode, 'weekdays', 'the old schedule came back');
    const twice = await a.c.post(`/api/coach/experiments/${experiment.id}/revert?today=${TODAY}`, {});
    assert.equal(twice.status, 409);
  });

  test('keeping an experiment keeps the change and records it', async () => {
    const a = await account('keeper');
    const habitId = await lowHabit(a, 'Keep it');
    const started = await a.c.post(`/api/coach/${encodeURIComponent(`low:${habitId}`)}/decision?today=${TODAY}`, { decision: 'experiment' });
    const kept = await a.c.post(`/api/coach/experiments/${started.body.experiments[0].id}/keep?today=${TODAY}`, {});
    assert.equal(kept.body.experiments[0].status, 'kept');
    assert.equal(latestVersion(habitId).weekly_goal, 2);
  });

  test('an unknown suggestion, an unknown decision and another account’s suggestion are all refused', async () => {
    const a = await account('owner2');
    const b = await account('other2');
    const habitId = await lowHabit(a, 'Private');
    const key = `low:${habitId}`;
    const baseline = versionCount(a.id);
    const unknown = await a.c.post(`/api/coach/${encodeURIComponent('low:999999')}/decision?today=${TODAY}`, { decision: 'accept' });
    assert.equal(unknown.status, 404);
    const badDecision = await a.c.post(`/api/coach/${encodeURIComponent(key)}/decision?today=${TODAY}`, { decision: 'delete-everything' });
    assert.equal(badDecision.status, 400);
    const theirs = await b.c.post(`/api/coach/${encodeURIComponent(key)}/decision?today=${TODAY}`, { decision: 'accept' });
    assert.equal(theirs.status, 409, 'b has no history, so there is nothing to decide');
    assert.equal(versionCount(a.id), baseline);
  });
});

describe('My Growth over HTTP', () => {
  test('the growth page data follows the filters', async () => {
    const a = await account('grower');
    const habitId = await lowHabit(a, 'Filter me');
    const all = await a.c.get(q('/api/growth?from=2026-11-08&to=2026-12-05'));
    assert.equal(all.status, 200);
    assert.equal(all.body.overview.opportunities, 28);
    assert.equal(all.body.overview.completed, 3);
    const filtered = await a.c.get(q(`/api/growth?from=2026-11-08&to=2026-12-05&habit=${habitId}&type=standard`));
    assert.equal(filtered.body.overview.completed, 3);
    const other = await a.c.get(q('/api/growth?from=2026-11-08&to=2026-12-05&category=mind'));
    assert.equal(other.body.overview.opportunities, 0, 'no mind habits, so nothing to count');
    assert.equal(other.body.overview.rate, null);
  });

  test('a printable weekly report holds the four sections', async () => {
    const a = await account('reporter');
    await lowHabit(a, 'Report me');
    const res = await a.c.get(q('/api/growth/report?period=week&anchor=2026-12-01'));
    assert.equal(res.status, 200);
    assert.equal(res.body.from, '2026-11-30');
    assert.equal(res.body.to, '2026-12-06');
    for (const section of ['accomplishments', 'challenges', 'milestones', 'nextSteps']) {
      assert.ok(Array.isArray(res.body[section]), `${section} is a list`);
    }
    assert.ok(res.body.nextSteps.length >= 1);
  });

  test("another account's history never shows in growth", async () => {
    const a = await account('alpha2');
    const b = await account('bravo2');
    await lowHabit(a, 'Only alpha');
    const res = await b.c.get(q('/api/growth?from=2026-11-08&to=2026-12-05'));
    assert.equal(res.body.overview.opportunities, 0);
    assert.equal(res.body.perHabit.length, 0);
  });
});
