// Reminder timing and wording as pure rules: weekdays, snoozes, the log frequency counted from midnight, the weekly
// summary, comeback reminders, and wording that never reads as guilt. Times are local times, already worked out.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  maskOfDays, daysOfMask, remindsOn, isSnoozed, snoozeJustEnded, SNOOZE_RETURN_MS, habitReminderDue, logReminderDue, weeklySummaryDue,
  comebackReminderDue, habitReminderText, logReminderText, weeklySummaryText, comebackText, achievementText, ALL_DAYS
} from '../server/schedule.js';
import { readCheckin, readReflection, encouragement, MOODS, REASONS } from '../server/wellbeing.js';

// 2026-12-07 is a Monday (weekday index 0). 2026-12-12 is a Saturday.
const MONDAY = '2026-12-07';
const SATURDAY = '2026-12-12';

describe('weekday choices', () => {
  test('a list of weekdays becomes a mask, and back again', () => {
    assert.equal(maskOfDays([0, 1, 2, 3, 4, 5, 6]), ALL_DAYS);
    assert.equal(maskOfDays([0, 2, 4]), 1 + 4 + 16);
    assert.deepEqual(daysOfMask(maskOfDays([5, 6])), [5, 6]);
  });

  test('an empty, repeated-out-of-range or non-numeric list is refused', () => {
    assert.equal(maskOfDays([]), null);
    assert.equal(maskOfDays([7]), null);
    assert.equal(maskOfDays([-1]), null);
    assert.equal(maskOfDays(['1']), null);
    assert.equal(maskOfDays('0,1'), null);
    assert.equal(maskOfDays([0, 1, 2, 3, 4, 5, 6, 0]), null, 'more entries than days');
  });

  test('a habit reminds only on its ticked days, counted from Monday', () => {
    const weekdaysOnly = maskOfDays([0, 1, 2, 3, 4]);
    assert.equal(remindsOn(weekdaysOnly, MONDAY), true);
    assert.equal(remindsOn(weekdaysOnly, SATURDAY), false);
    assert.equal(remindsOn(null, SATURDAY), true, 'no mask means every day');
  });
});

describe('habit reminders', () => {
  const base = { remindAt: '08:30', remindDays: ALL_DAYS, day: MONDAY, time: '08:30', nowMs: Date.parse('2026-12-07T08:30:00Z') };

  test('a habit is due at its time, on its day', () => {
    assert.equal(habitReminderDue(base), true);
  });

  test('not due at another minute, or on a day it is not set for', () => {
    assert.equal(habitReminderDue({ ...base, time: '08:31' }), false);
    assert.equal(habitReminderDue({ ...base, remindDays: maskOfDays([1, 2]) }), false);
    assert.equal(habitReminderDue({ ...base, remindAt: null }), false, 'a habit with no reminder time never fires');
  });

  test('a snoozed reminder waits until the snooze ends, then comes back', () => {
    const until = '2026-12-07T09:30:00.000Z';
    assert.equal(habitReminderDue({ ...base, snoozedUntil: until, nowMs: Date.parse('2026-12-07T08:45:00Z') }), false);
    assert.equal(isSnoozed(until, Date.parse('2026-12-07T09:30:00Z')), false, 'the snooze ends exactly at its time');
    assert.equal(habitReminderDue({ ...base, snoozedUntil: until, nowMs: Date.parse('2026-12-07T09:31:00Z') }), true);
  });

  test('a snooze that has just ended brings its reminder back, only for a short window', () => {
    const until = '2026-12-07T09:00:00.000Z';
    assert.equal(snoozeJustEnded(until, Date.parse('2026-12-07T08:59:59Z')), false, 'not before the end');
    assert.equal(snoozeJustEnded(until, Date.parse('2026-12-07T09:00:00Z')), true);
    assert.equal(snoozeJustEnded(until, Date.parse('2026-12-07T09:14:59Z')), true);
    assert.equal(snoozeJustEnded(until, Date.parse('2026-12-07T09:15:00Z')), false, 'an old snooze never fires late');
    assert.equal(SNOOZE_RETURN_MS, 15 * 60_000);
    assert.equal(snoozeJustEnded(null, Date.parse(until)), false);
  });
});

describe('general reminders', () => {
  test('the log reminder follows the chosen frequency, counted from local midnight', () => {
    assert.equal(logReminderDue({ hours: 2, time: '00:00' }), true);
    assert.equal(logReminderDue({ hours: 2, time: '02:00' }), true);
    assert.equal(logReminderDue({ hours: 2, time: '01:00' }), false);
    assert.equal(logReminderDue({ hours: 3, time: '06:00' }), true);
    assert.equal(logReminderDue({ hours: 3, time: '04:00' }), false);
    assert.equal(logReminderDue({ hours: 8, time: '16:00' }), true);
    assert.equal(logReminderDue({ hours: 1, time: '23:59' }), false);
    assert.equal(logReminderDue({ hours: 0, time: '00:00' }), false, 'a frequency of zero is never due');
  });

  test('the weekly summary goes out on Monday at nine, local time', () => {
    assert.equal(weeklySummaryDue({ day: MONDAY, time: '09:00' }), true);
    assert.equal(weeklySummaryDue({ day: MONDAY, time: '09:01' }), false);
    assert.equal(weeklySummaryDue({ day: SATURDAY, time: '09:00' }), false);
  });

  test('a comeback reminder is only due at ten, and only after a week away', () => {
    assert.equal(comebackReminderDue({ time: '10:00', daysAway: 7 }), true);
    assert.equal(comebackReminderDue({ time: '10:00', daysAway: 6 }), false);
    assert.equal(comebackReminderDue({ time: '09:00', daysAway: 30 }), false);
  });
});

describe('wording', () => {
  // Words that would make a reminder read as a judgement on what was missed.
  const GUILT = /\b(missed|failed|failure|lost|broken|break your|don'?t forget|you should have|behind|fell off|lazy|streak at risk)\b/i;

  test('no reminder wording reads as guilt', () => {
    const texts = [
      habitReminderText('Reading'),
      logReminderText('Milo', true),
      logReminderText('Milo', false),
      weeklySummaryText({ doneCount: 0, activeDays: 0, buddy: 'Milo', companionOn: true }),
      comebackText('Milo', true),
      achievementText({ code: 'x', emoji: '🌱', title: 'First Steps' }, 'Milo', true)
    ];
    for (const text of texts) {
      assert.doesNotMatch(`${text.title} ${text.body}`, GUILT, text.title);
    }
  });

  test('companion lines appear only when the person keeps companion messages on', () => {
    assert.match(logReminderText('Milo', true).body, /Milo/);
    assert.doesNotMatch(logReminderText('Milo', false).body, /Milo/);
    assert.doesNotMatch(comebackText('Milo', false).body, /Milo/);
    assert.doesNotMatch(achievementText({ code: 'x', emoji: '🌱', title: 'T' }, 'Milo', false).body, /Milo/);
  });

  test('the weekly summary counts the week without judging it', () => {
    const text = weeklySummaryText({ doneCount: 1, activeDays: 1, buddy: 'Milo', companionOn: false });
    assert.match(text.body, /1 habit done over 1 day/);
    assert.match(text.body, /Look at what you did/);
  });

  test('a week with nothing done yet gets a fresh start, not a count of zero', () => {
    const text = weeklySummaryText({ doneCount: 0, activeDays: 0, buddy: 'Milo', companionOn: false });
    assert.doesNotMatch(text.body, /0 habits/);
    assert.match(text.title, /fresh week/);
  });
});

describe('check-in and reflection input', () => {
  test('a check-in needs a mood and an energy level from 1 to 5', () => {
    assert.throws(() => readCheckin({ energy: 3 }), /Choose how you feel/);
    assert.throws(() => readCheckin({ mood: 'good' }), /energy level from 1 to 5/);
    assert.throws(() => readCheckin({ mood: 'good', energy: 6 }), /from 1 to 5/);
    assert.throws(() => readCheckin({ mood: 'good', energy: 2.5 }), /from 1 to 5/);
    assert.throws(() => readCheckin({ mood: 'ecstatic', energy: 3 }), /Choose how you feel/);
  });

  test('reasons must come from the list we offer, and are kept once each', () => {
    assert.throws(() => readCheckin({ mood: 'okay', energy: 3, reasons: ['horoscope'] }), /reasons we offer/);
    const fields = readCheckin({ mood: 'okay', energy: 3, reasons: [REASONS[0].key, REASONS[0].key] });
    assert.deepEqual(fields.reasons, [REASONS[0].key]);
  });

  test('a note is optional and capped at 280 characters', () => {
    assert.equal(readCheckin({ mood: 'okay', energy: 3 }).note, null);
    assert.equal(readCheckin({ mood: 'okay', energy: 3, note: '  steady  ' }).note, 'steady');
    assert.throws(() => readCheckin({ mood: 'okay', energy: 3, note: 'x'.repeat(281) }), /280/);
  });

  test('a reflection can be skipped, or needs at least one answer', () => {
    assert.deepEqual(readReflection({ skip: true }), { skipped: 1, wentWell: null, challenging: null, improve: null });
    assert.throws(() => readReflection({ wentWell: '   ' }), /at least one prompt/);
    assert.equal(readReflection({ improve: 'a walk' }).improve, 'a walk');
  });

  test('the mood vocabulary is fixed and has five steps', () => {
    assert.deepEqual(MOODS.map((mood) => mood.score), [5, 4, 3, 2, 1]);
  });
});

describe('encouragement', () => {
  test('nothing is said when there is no check-in', () => {
    assert.equal(encouragement(null, 'Milo', true), null);
  });

  test('low energy gets the smallest-step message, and low mood gets kindness', () => {
    assert.match(encouragement({ energy: 1, mood: 'okay' }, 'Milo', false), /smallest version/);
    assert.match(encouragement({ energy: 4, mood: 'rough' }, 'Milo', false), /Be kind to yourself/);
  });

  test('a good day gets a plain, ready message, with the companion when it is on', () => {
    assert.equal(encouragement({ energy: 5, mood: 'great' }, 'Milo', true), 'Milo says: You sound ready. Pick the habit you care about most.');
    assert.equal(encouragement({ energy: 5, mood: 'great' }, 'Milo', false), 'You sound ready. Pick the habit you care about most.');
  });
});
