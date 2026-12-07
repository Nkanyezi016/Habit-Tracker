// Wellness check-ins, reflections, the Today panel, Gentle Mode consent, trends, reminder settings and snoozes over HTTP.
// Every record is private: another account never sees, changes or deletes it. Gentle Mode changes only when asked.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, client, uniqueEmail } from './support.js';

const TODAY = '2026-12-03';
let server;
before(async () => { server = await startServer(); });
after(async () => { await server?.stop(); });

const q = (path, today = TODAY) => `${path}${path.includes('?') ? '&' : '?'}today=${today}`;

async function account(label) {
  const c = client(server.base);
  const reg = await c.post('/api/auth/register', { name: label, email: uniqueEmail(label.replace(/[^a-z]/gi, '') || 'user'), password: 'a-good-pass' });
  assert.equal(reg.status, 201);
  await c.post('/api/onboarding/skip', {});
  return { c, id: reg.body.user.id };
}

async function makeHabit(a, body) {
  const res = await a.c.post(q('/api/habits'), { emoji: '🌿', category: 'health', day: '2026-11-01', ...body });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res;
}

async function checkin(a, day, body = {}) {
  return a.c.put(q(`/api/checkins/${day}`), { mood: 'okay', energy: 3, reasons: [], ...body });
}

const lowDays = ['2026-12-01', '2026-12-02', '2026-12-03'];

describe('check-ins', () => {
  test('a check-in is saved, shown, changed in place, and deleted', async () => {
    const a = await account('Check in');
    const made = await checkin(a, TODAY, { mood: 'good', energy: 4, reasons: ['sleep'], note: 'Slept well' });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    assert.equal(made.body.checkin.moodLabel, 'Good');
    assert.equal(made.body.checkin.energyLabel, 'Good');
    assert.deepEqual(made.body.checkin.reasons, ['sleep']);

    const changed = await checkin(a, TODAY, { mood: 'low', energy: 2 });
    assert.equal(changed.status, 200);
    const list = await a.c.get(q(`/api/checkins?from=${TODAY}&to=${TODAY}`));
    assert.equal(list.body.checkins.length, 1, 'one record per day');
    assert.equal(list.body.checkins[0].mood, 'low');
    assert.equal(list.body.checkins[0].note, null, 'a note not sent again is cleared with the rest of the check-in');

    assert.equal((await a.c.del(q(`/api/checkins/${TODAY}`))).status, 200);
    assert.equal((await a.c.del(q(`/api/checkins/${TODAY}`))).status, 404);
  });

  test('a check-in cannot be recorded for a day that has not come yet', async () => {
    const a = await account('Future');
    const res = await checkin(a, '2026-12-04');
    assert.equal(res.status, 400);
    assert.match(res.body.error, /today or earlier/);
  });

  test('bad mood, energy and reason values are refused', async () => {
    const a = await account('Bad values');
    assert.equal((await checkin(a, TODAY, { mood: 'ecstatic' })).status, 400);
    assert.equal((await checkin(a, TODAY, { energy: 0 })).status, 400);
    assert.equal((await checkin(a, TODAY, { reasons: ['horoscope'] })).status, 400);
    assert.equal((await checkin(a, TODAY, { note: 'x'.repeat(281) })).status, 400);
  });

  test('the Today panel carries the day\'s check-in and a kind line, and asks nothing more', async () => {
    const a = await account('Panel');
    await checkin(a, TODAY, { mood: 'rough', energy: 1 });
    const panel = await a.c.get(q('/api/wellbeing'));
    assert.equal(panel.body.checkin.mood, 'rough');
    assert.match(panel.body.message, /smallest version|Be kind/);
    assert.equal(panel.body.suggestGentle, false, 'one low day is not a run of them');
  });
});

describe('Gentle Mode consent', () => {
  test('three low days in a row suggest Gentle Mode, but nothing turns it on', async () => {
    const a = await account('Gentle');
    for (const day of lowDays) await checkin(a, day, { mood: 'low', energy: 2 });
    const panel = await a.c.get(q('/api/wellbeing'));
    assert.equal(panel.body.suggestGentle, true);

    const session = await a.c.get('/api/session');
    assert.equal(session.body.user.gentleMode, false, 'the suggestion alone changes nothing');
    const again = await a.c.get(q('/api/wellbeing'));
    assert.equal(again.body.suggestGentle, true, 'still only a suggestion on the next visit');
  });

  test('turning Gentle Mode on is the person\'s choice, and the suggestion then goes away', async () => {
    const a = await account('Gentle consent');
    for (const day of lowDays) await checkin(a, day, { mood: 'rough', energy: 1 });
    const on = await a.c.post('/api/settings', { gentleMode: true });
    assert.equal(on.status, 200);
    assert.equal(on.body.gentleMode, true);
    assert.equal((await a.c.get(q('/api/wellbeing'))).body.suggestGentle, false);
  });

  test('a run broken by a better day does not suggest Gentle Mode', async () => {
    const a = await account('Better day');
    await checkin(a, '2026-12-01', { mood: 'low', energy: 2 });
    await checkin(a, '2026-12-02', { mood: 'good', energy: 4 });
    await checkin(a, '2026-12-03', { mood: 'low', energy: 2 });
    assert.equal((await a.c.get(q('/api/wellbeing'))).body.suggestGentle, false);
  });
});

describe('reflections', () => {
  test('a reflection is written, and can be skipped without penalty', async () => {
    const a = await account('Reflect');
    const written = await a.c.put(q(`/api/reflections/${TODAY}`), { wentWell: 'A walk', challenging: 'Too many meetings', improve: 'Start earlier' });
    assert.equal(written.status, 200);
    assert.equal(written.body.reflection.wentWell, 'A walk');

    const skipped = await a.c.put(q(`/api/reflections/${TODAY}`), { skip: true });
    assert.equal(skipped.body.reflection.skipped, true);
    assert.equal(skipped.body.reflection.wentWell, null, 'skipping clears what was written');
    const list = await a.c.get(q(`/api/reflections?from=${TODAY}&to=${TODAY}`));
    assert.equal(list.body.reflections.length, 1);
  });

  test('an empty reflection is refused, and a future day is refused', async () => {
    const a = await account('Empty reflection');
    assert.equal((await a.c.put(q(`/api/reflections/${TODAY}`), { wentWell: '  ' })).status, 400);
    assert.equal((await a.c.put(q('/api/reflections/2026-12-05'), { skip: true })).status, 400);
  });
});

describe('private records', () => {
  test('another account cannot read, change or delete check-ins or reflections', async () => {
    const owner = await account('Owner private');
    const other = await account('Stranger private');
    await checkin(owner, TODAY, { mood: 'low', energy: 2, note: 'Private thought' });
    await owner.c.put(q(`/api/reflections/${TODAY}`), { challenging: 'Something hard' });

    const seen = await other.c.get(q(`/api/checkins?from=${TODAY}&to=${TODAY}`));
    assert.deepEqual(seen.body.checkins, []);
    assert.deepEqual((await other.c.get(q(`/api/reflections?from=${TODAY}&to=${TODAY}`))).body.reflections, []);
    assert.equal((await other.c.del(q(`/api/checkins/${TODAY}`))).status, 404);
    assert.equal((await other.c.del(q(`/api/reflections/${TODAY}`))).status, 404);
    assert.equal((await other.c.get(q('/api/wellbeing'))).body.checkin, null);

    const stillThere = await owner.c.get(q(`/api/checkins?from=${TODAY}&to=${TODAY}`));
    assert.equal(stillThere.body.checkins[0].note, 'Private thought');
  });

  test('the owner\'s export includes their records, and nobody else\'s', async () => {
    const owner = await account('Export owner');
    const other = await account('Export other');
    await checkin(owner, TODAY, { mood: 'okay', energy: 3, note: 'Exported note' });
    const mine = await owner.c.get('/api/account/export');
    assert.equal(mine.status, 200);
    assert.ok(mine.body.data.mood_checkins.some((row) => row.note === 'Exported note'));
    const theirs = await other.c.get('/api/account/export');
    assert.equal((theirs.body.data.mood_checkins || []).length, 0);
    assert.equal(theirs.body.data.reminder_sent, undefined, 'reminder bookkeeping is not exported');
  });
});

describe('trends', () => {
  test('mood and energy trends wait for enough check-ins, then describe the weeks', async () => {
    const a = await account('Trends');
    const few = await a.c.get(`/api/growth?today=${TODAY}&from=2026-11-01&to=${TODAY}`);
    assert.equal(few.body.wellbeing.sufficient, false);
    assert.equal(few.body.wellbeing.pattern, null);

    for (let i = 0; i < 7; i += 1) {
      const day = `2026-11-${String(20 + i).padStart(2, '0')}`;
      await checkin(a, day, { mood: i % 2 ? 'good' : 'okay', energy: 3 + (i % 2) });
    }
    const enough = await a.c.get(`/api/growth?today=${TODAY}&from=2026-11-01&to=${TODAY}`);
    assert.equal(enough.body.wellbeing.sufficient, true);
    assert.equal(enough.body.wellbeing.checkins, 7);
    assert.ok(enough.body.wellbeing.weekly.length >= 1);
    assert.doesNotMatch(enough.body.wellbeing.text, /caus(ed|es) (you|your)|because of/i);
  });
});

describe('reminder settings', () => {
  test('reminder frequency, weekly summary, companion, achievement and comeback settings are saved', async () => {
    const a = await account('Settings');
    const saved = await a.c.put('/api/preferences', {
      logReminderHours: 3, weeklySummaryOn: true, companionMessagesOn: false, achievementAlertsOn: false, comebackRemindersOn: false
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    const prefs = (await a.c.get('/api/preferences')).body.preferences;
    assert.equal(prefs.logReminderHours, 3);
    assert.equal(prefs.weeklySummaryOn, true);
    assert.equal(prefs.companionMessagesOn, false);
    assert.equal(prefs.achievementAlertsOn, false);
    assert.equal(prefs.comebackRemindersOn, false);
  });

  test('a reminder frequency that is not offered is refused', async () => {
    const a = await account('Bad frequency');
    assert.equal((await a.c.put('/api/preferences', { logReminderHours: 5 })).status, 400);
    assert.equal((await a.c.put('/api/preferences', { weeklySummaryOn: 'yes' })).status, 400);
  });

  test('a habit\'s reminder days are chosen, shown on Today, and refused when empty', async () => {
    const a = await account('Remind days');
    const made = await makeHabit(a, { name: 'Stretch', category: 'fitness', remindAt: '07:15', remindDays: [0, 2, 4] });
    const today = await a.c.get(q('/api/today'));
    const row = today.body.habits.find((habit) => habit.id === made.body.id);
    assert.deepEqual(row.remindDays, [0, 2, 4]);

    const empty = await a.c.patch(`/api/habits/${made.body.id}?today=${TODAY}`, { remindDays: [] });
    assert.equal(empty.status, 400);
    const changed = await a.c.patch(`/api/habits/${made.body.id}?today=${TODAY}`, { remindDays: [5, 6] });
    assert.equal(changed.status, 200);
    const again = await a.c.get(q('/api/today'));
    assert.deepEqual(again.body.habits.find((habit) => habit.id === made.body.id).remindDays, [5, 6]);
  });

  test('a snooze is for 10 minutes, an hour or a day, and only for a habit with a reminder', async () => {
    const a = await account('Snooze');
    const withTime = await makeHabit(a, { name: 'Journal', category: 'mind', remindAt: '21:00' });
    const without = await makeHabit(a, { name: 'Water' });
    const snoozed = await a.c.post('/api/reminders/snooze', { habitId: withTime.body.id, minutes: 60 });
    assert.equal(snoozed.status, 200, JSON.stringify(snoozed.body));
    assert.equal(snoozed.body.snoozed, true);
    assert.equal((await a.c.post('/api/reminders/snooze', { habitId: withTime.body.id, minutes: 5 })).status, 400);
    assert.equal((await a.c.post('/api/reminders/snooze', { habitId: without.body.id, minutes: 60 })).status, 404);
  });

  test('another account cannot snooze a habit it does not own', async () => {
    const owner = await account('Snooze owner');
    const other = await account('Snooze other');
    const habit = await makeHabit(owner, { name: 'Walk', category: 'fitness', remindAt: '18:00' });
    assert.equal((await other.c.post('/api/reminders/snooze', { habitId: habit.body.id, minutes: 60 })).status, 404);
  });
});
