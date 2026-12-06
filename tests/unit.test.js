// Unit tests for the calendar, streak, mood and analysis rules. No server needed.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { isDayKey, addDays, diffDays, weekdayIndex, mondayOf, monthEnd, cleanTimeZone, localClock } from '../server/dates.js';
import { habitStreak, computeMood, computeAnalysis, computeToday, isActiveOn, isScheduled } from '../server/stats.js';

const weekdays = (days, extra = {}) => ({
  id: 1, kind: 'habit', name: 'H', emoji: null, schedule_mode: 'weekdays',
  schedule_mask: days.reduce((mask, d) => mask | (1 << d), 0), weekly_goal: days.length,
  created_on: '2026-11-01', archived_on: null, remind_at: null, ...extra
});
const weekly = (goal, extra = {}) => ({
  id: 2, kind: 'habit', name: 'W', emoji: null, schedule_mode: 'weekly',
  schedule_mask: 127, weekly_goal: goal, created_on: '2026-11-01', archived_on: null, remind_at: null, ...extra
});
const set = (...days) => new Set(days);

describe('dates', () => {
  test('day keys are validated strictly', () => {
    assert.equal(isDayKey('2026-12-03'), true);
    assert.equal(isDayKey('2026-02-30'), false, 'no such day');
    assert.equal(isDayKey('2026-1-03'), false);
    assert.equal(isDayKey(''), false);
    assert.equal(isDayKey(null), false);
  });

  test('date arithmetic crosses months, years and leap days', () => {
    assert.equal(addDays('2028-02-28', 1), '2028-02-29');
    assert.equal(addDays('2026-12-31', 1), '2027-01-01');
    assert.equal(diffDays('2026-12-01', '2026-12-03'), 2);
    assert.equal(diffDays('2026-12-03', '2026-12-01'), -2);
  });

  test('weeks run Monday to Sunday', () => {
    assert.equal(weekdayIndex('2026-12-03'), 3, '3 December 2026 is a Thursday');
    assert.equal(mondayOf('2026-12-03'), '2026-11-30');
    assert.equal(mondayOf('2026-11-30'), '2026-11-30');
    assert.equal(monthEnd('2028-02-10'), '2028-02-29');
  });

  test('time zones fall back to the server zone when unknown', () => {
    assert.equal(cleanTimeZone('Africa/Johannesburg'), 'Africa/Johannesburg');
    assert.notEqual(cleanTimeZone('Not/AZone'), 'Not/AZone');
  });

  test('localClock reads the day and time in a zone', () => {
    const instant = new Date('2026-12-03T16:15:00Z');
    assert.deepEqual(localClock('Africa/Johannesburg', instant), { day: '2026-12-03', time: '18:15' });
    assert.deepEqual(localClock('UTC', instant), { day: '2026-12-03', time: '16:15' });
  });
});

describe('weekday streaks', () => {
  // Mon, Wed and Fri habit. Friday 27 November 2026 is today.
  const habit = weekdays([0, 2, 4]);
  const today = '2026-11-27';

  test('counts due days and skips days that are not due', () => {
    const done = set('2026-11-23', '2026-11-25', '2026-11-27'); // Mon, Wed, Fri
    assert.equal(habitStreak(habit, done, { asOf: today, today }).count, 3);
  });

  test('a missed due day breaks the streak', () => {
    const done = set('2026-11-23', '2026-11-27'); // Wed missed
    assert.equal(habitStreak(habit, done, { asOf: today, today }).count, 1);
  });

  test('today not yet ticked is not a break', () => {
    const done = set('2026-11-23', '2026-11-25');
    assert.equal(habitStreak(habit, done, { asOf: today, today }).count, 2);
  });

  test('a rest day is skipped, not broken', () => {
    const done = set('2026-11-23', '2026-11-27');
    const rest = set('2026-11-25');
    assert.equal(habitStreak(habit, done, { asOf: today, today, rest }).count, 2);
  });

  test('gentle mode forgives one missed due day', () => {
    const done = set('2026-11-23', '2026-11-27');
    assert.equal(habitStreak(habit, done, { asOf: today, today, gentle: true }).count, 2);
  });

  test('a habit cannot count days before it was planted', () => {
    const late = weekdays([0, 2, 4], { created_on: '2026-11-25' });
    const done = set('2026-11-23', '2026-11-25', '2026-11-27');
    assert.equal(habitStreak(late, done, { asOf: today, today }).count, 2);
  });
});

describe('weekly streaks', () => {
  test('counts consecutive weeks that met the goal; the current week never breaks it', () => {
    const habit = weekly(3);
    const done = set(
      '2026-11-16', '2026-11-17', '2026-11-18', // week of 16 Nov: met
      '2026-11-23', '2026-11-24', '2026-11-25', // week of 23 Nov: met
      '2026-11-09',                             // week of 9 Nov: not met
      '2026-11-30'                              // current week so far
    );
    assert.deepEqual(habitStreak(habit, done, { asOf: '2026-12-03', today: '2026-12-03' }), { count: 2, unit: 'weeks' });
  });
});

describe('mood', () => {
  test('everything done for a week is happy', () => {
    const habit = weekdays([0, 1, 2, 3, 4, 5, 6], { created_on: '2026-11-27' });
    const byHabit = new Map([[habit.id, set(...['2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03'])]]);
    assert.equal(computeMood([habit], byHabit, '2026-12-03').mood, 'happy');
  });

  test('nothing done is sad', () => {
    const habit = weekdays([0, 1, 2, 3, 4, 5, 6]);
    assert.equal(computeMood([habit], new Map(), '2026-12-03').mood, 'sad');
  });

  test('ticks on days a habit is not due do not inflate the score', () => {
    const habit = weekdays([0]); // Monday only
    const byHabit = new Map([[habit.id, set('2026-11-30', '2026-12-01', '2026-12-02')]]); // Mon plus extras
    const mood = computeMood([habit], byHabit, '2026-12-03');
    assert.ok(mood.weekRate <= 100);
    assert.equal(mood.weekRate, 100);
  });

  test('weekly habits do not pull down today\'s rate', () => {
    const daily = weekdays([0, 1, 2, 3, 4, 5, 6]);
    const flexible = weekly(3);
    const byHabit = new Map([[daily.id, set('2026-12-03')]]);
    assert.equal(computeMood([daily, flexible], byHabit, '2026-12-03').todayRate, 100);
  });
});

describe('daily view', () => {
  test('weekly habits are shown every day but count nowhere in daily progress', () => {
    const habits = [weekdays([0, 1, 2, 3, 4, 5, 6], { id: 1, created_on: '2026-11-01' }), weekly(3, { id: 2 })];
    const view = computeToday({ habits, completions: [], today: '2026-12-03', day: '2026-12-03' });
    assert.equal(view.habits.length, 2);
    assert.equal(view.progress.total, 1);
  });

  test('archived habits disappear from later days but keep their history', () => {
    const habit = weekdays([0, 1, 2, 3, 4, 5, 6], { id: 3, archived_on: '2026-12-01' });
    assert.equal(isActiveOn(habit, '2026-11-30'), true);
    assert.equal(isActiveOn(habit, '2026-12-01'), false);
    const view = computeToday({ habits: [habit], completions: [{ habit_id: 3, day: '2026-11-30' }], today: '2026-12-03', day: '2026-12-03' });
    assert.equal(view.habits.length, 0);
    const past = computeToday({ habits: [habit], completions: [{ habit_id: 3, day: '2026-11-30' }], today: '2026-12-03', day: '2026-11-30' });
    assert.equal(past.habits.length, 1);
    assert.equal(past.habits[0].done, true);
  });
});

describe('analysis', () => {
  test('rate uses planned days only, so extra ticks cannot exceed it', () => {
    const habit = weekdays([0, 2, 4], { id: 5 }); // Mon, Wed, Fri
    const completions = [
      { habit_id: 5, day: '2026-11-30' }, // Mon
      { habit_id: 5, day: '2026-12-01' }, // Tue (not due)
      { habit_id: 5, day: '2026-12-02' }  // Wed
    ];
    const result = computeAnalysis({ habits: [habit], completions, today: '2026-12-06', range: 'week', anchor: '2026-12-03' });
    assert.equal(result.totals.planned, 3);
    assert.equal(result.totals.habitsDone, 3, 'every tick is still counted');
    assert.ok(Math.abs(result.totals.rate - 2 / 3) < 1e-9, 'but the rate only uses planned days');
  });

  test('an archived habit stops being planned after its archive day', () => {
    const habit = weekdays([0, 1, 2, 3, 4, 5, 6], { id: 6, archived_on: '2026-12-02' });
    const result = computeAnalysis({ habits: [habit], completions: [], today: '2026-12-06', range: 'week', anchor: '2026-11-30' });
    assert.equal(result.totals.planned, 2, 'Mon and Tue only');
    assert.equal(result.habits[0].archived, true);
  });

  test('rest days are left out of planned work', () => {
    const habit = weekdays([0, 1, 2, 3, 4, 5, 6], { id: 7 });
    const result = computeAnalysis({ habits: [habit], completions: [], today: '2026-12-06', range: 'week', anchor: '2026-11-30', rest: set('2026-11-30') });
    assert.equal(result.totals.planned, 6);
    assert.equal(result.totals.restDays, 1);
  });
});

describe('scheduling helpers', () => {
  test('a weekdays habit is due only on its days', () => {
    const habit = weekdays([1, 3]); // Tue, Thu
    assert.equal(isScheduled(habit, '2026-12-01'), true); // Tuesday
    assert.equal(isScheduled(habit, '2026-12-02'), false); // Wednesday
  });
});
