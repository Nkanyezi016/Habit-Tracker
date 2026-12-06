// The calculation engine on its own: schedules, streaks, goals, habit types, pauses, archived habits,
// timezone boundaries and empty data. These run without a database.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, weekdayIndex } from '../server/dates.js';
import {
  habitStreak, computeToday, computeAnalysis, buildLog, doneOn, isScheduled, isEligible,
  configOn, stretchFromTotal, metFromTotal, periodSummary, monthProgress, weekProgress
} from '../server/stats.js';

const MON = '2026-11-30'; // a Monday
const d = (n) => addDays(MON, n);

// A habit as the database loader returns it: a row plus its versions and pauses.
function habit(over = {}) {
  return {
    id: 1,
    user_id: 1,
    name: 'Habit',
    kind: 'habit',
    emoji: null,
    created_on: MON,
    archived_on: null,
    remind_at: null,
    category: 'general',
    time_of_day: 'anytime',
    difficulty: 'medium',
    reason: null,
    schedule_mode: 'weekdays',
    schedule_mask: 127,
    weekly_goal: 7,
    versions: [],
    pauses: [],
    ...over
  };
}

const version = (over = {}) => ({
  effective_from: MON,
  schedule_mode: 'weekdays',
  schedule_mask: 127,
  weekly_goal: 7,
  monthly_goal: null,
  interval_days: null,
  habit_type: 'boolean',
  unit: null,
  target_value: null,
  stretch_value: null,
  ...over
});

const ticks = (...days) => new Set(days);
const amounts = (habitId, rows) => rows.map(([day, amount]) => ({ habit_id: habitId, day, amount }));

describe('schedules and streaks', () => {
  test('a Monday, Wednesday and Friday habit keeps its streak across the days it is not due', () => {
    const h = habit({ schedule_mask: 1 | 4 | 16 });
    const done = ticks(d(0), d(2), d(4), d(7), d(9));
    const streak = habitStreak(h, done, { asOf: d(10), today: d(10) });
    assert.deepEqual(streak, { count: 5, unit: 'days' });
  });

  test('a missed due day breaks the streak, but an unfinished today does not', () => {
    const h = habit();
    const done = ticks(d(0), d(1), d(2));
    assert.equal(habitStreak(h, done, { asOf: d(3), today: d(3) }).count, 3, 'today is still open');
    assert.equal(habitStreak(h, done, { asOf: d(3), today: d(4) }).count, 0, 'yesterday was missed');
  });

  test('a rest day neither breaks nor adds to the streak', () => {
    const h = habit();
    const done = ticks(d(0), d(1), d(3));
    const streak = habitStreak(h, done, { asOf: d(3), today: d(4), rest: new Set([d(2)]) });
    assert.equal(streak.count, 3);
  });

  test('a paused habit is not expected, and its streak carries across the pause', () => {
    const h = habit({ pauses: [{ start_day: d(2), end_day: d(5) }] });
    const done = ticks(d(0), d(1), d(5));
    assert.equal(isEligible(h, d(3)), false);
    assert.equal(habitStreak(h, done, { asOf: d(5), today: d(5) }).count, 3);
  });

  test('an interval habit is due every few days from the day its version starts', () => {
    const h = habit({ versions: [version({ schedule_mode: 'interval', interval_days: 3 })] });
    assert.equal(isScheduled(h, d(0)), true);
    assert.equal(isScheduled(h, d(1)), false);
    assert.equal(isScheduled(h, d(3)), true);
    const done = ticks(d(0), d(3));
    assert.equal(habitStreak(h, done, { asOf: d(6), today: d(6) }).count, 2);
    assert.equal(habitStreak(h, done, { asOf: d(6), today: d(7) }).count, 0, 'day 6 was due and missed');
  });

  test('a weekly goal counts whole weeks, and the open week does not break it', () => {
    const h = habit({ versions: [version({ schedule_mode: 'weekly', weekly_goal: 3 })], schedule_mode: 'weekly', weekly_goal: 3 });
    const done = ticks(d(0), d(2), d(3), d(7));
    const streak = habitStreak(h, done, { asOf: d(10), today: d(10) });
    assert.deepEqual(streak, { count: 1, unit: 'weeks' });
  });

  test('rest days lower a weekly goal, because they are not opportunities', () => {
    const h = habit({ versions: [version({ schedule_mode: 'weekly', weekly_goal: 6 })], schedule_mode: 'weekly', weekly_goal: 6 });
    const rest = new Set([d(5), d(6)]);
    const done = ticks(d(0), d(1), d(2), d(3), d(4));
    assert.deepEqual(habitStreak(h, done, { asOf: d(6), today: d(7), rest }), { count: 1, unit: 'weeks' });
  });

  test('a monthly goal is measured per calendar month, and the open month does not break it', () => {
    const start = '2026-10-01';
    const h = habit({
      created_on: start,
      versions: [version({ effective_from: start, schedule_mode: 'monthly', monthly_goal: 3, weekly_goal: 7 })],
      schedule_mode: 'monthly'
    });
    const done = ticks('2026-10-02', '2026-10-05', '2026-10-09', '2026-11-01');
    assert.deepEqual(habitStreak(h, done, { asOf: '2026-11-15', today: '2026-11-15' }), { count: 1, unit: 'months' });
    assert.deepEqual(habitStreak(h, done, { asOf: '2026-11-30', today: '2026-12-01' }), { count: 0, unit: 'months' });
  });

  test('the same day gives the same answer after the schedule changes, because past days keep their version', () => {
    const h = habit({
      versions: [
        version({ effective_from: MON, schedule_mask: 31 }),
        version({ effective_from: d(3), schedule_mask: 1 << 5 })
      ]
    });
    assert.equal(isScheduled(h, d(2)), true, 'Wednesday was a weekday before the change');
    assert.equal(isScheduled(h, d(5)), true, 'Saturday is due after the change');
    assert.equal(isScheduled(h, d(4)), false, 'Friday is not due after the change');
    assert.equal(configOn(h, d(1)).effective_from, MON);
    assert.equal(configOn(h, d(4)).effective_from, d(3));
  });

  test('a day after midnight makes an unfinished yesterday a real miss', () => {
    const h = habit();
    const done = ticks(d(0), d(1));
    assert.equal(habitStreak(h, done, { asOf: d(2), today: d(2) }).count, 2, 'Tuesday is still open at 23:00');
    assert.equal(habitStreak(h, done, { asOf: d(2), today: d(3) }).count, 0, 'Tuesday is over at 00:05');
  });
});

describe('habit types', () => {
  test('a quantitative habit is done when the day total reaches the target', () => {
    const h = habit({ versions: [version({ habit_type: 'quantitative', target_value: 8, unit: 'glasses' })] });
    const log = buildLog([], amounts(1, [[d(0), 5], [d(0), 3], [d(1), 5]]));
    assert.equal(doneOn(h, log.get(1), d(0), d(9)), true, '5 + 3 = 8');
    assert.equal(doneOn(h, log.get(1), d(1), d(9)), false, '5 is short of 8');
  });

  test('a stretch target is a separate, optional mark', () => {
    const cfg = version({ habit_type: 'quantitative', target_value: 8, stretch_value: 12 });
    assert.equal(stretchFromTotal(cfg, 11), false);
    assert.equal(stretchFromTotal(cfg, 12), true);
    assert.equal(stretchFromTotal(version({ habit_type: 'quantitative', target_value: 8 }), 99), false);
  });

  test('a duration habit counts minutes', () => {
    const cfg = version({ habit_type: 'duration', target_value: 30, unit: 'min' });
    assert.equal(metFromTotal(cfg, 20), false);
    assert.equal(metFromTotal(cfg, 35), true);
  });

  test('a reduction habit stays within its limit; a day with nothing logged counts once it is over', () => {
    const h = habit({ versions: [version({ habit_type: 'reduction', target_value: 2, unit: 'drinks' })] });
    const log = buildLog([], amounts(1, [[d(0), 3], [d(1), 2]]));
    assert.equal(doneOn(h, log.get(1), d(0), d(5)), false, 'three is over the limit');
    assert.equal(doneOn(h, log.get(1), d(1), d(5)), true, 'two is at the limit');
    assert.equal(doneOn(h, log.get(1), d(2), d(5)), true, 'nothing logged, and the day is over');
    assert.equal(doneOn(h, log.get(1), d(5), d(5)), false, 'today is still open');
  });

  test('a reduction streak runs across unlogged days', () => {
    const h = habit({ versions: [version({ habit_type: 'reduction', target_value: 0 })] });
    assert.equal(habitStreak(h, buildLog([], []).get(1), { asOf: d(2), today: d(3) }).count, 3);
  });

  test('ticks do not mark a measured habit, and totals do not tick a boolean one', () => {
    const measured = habit({ versions: [version({ habit_type: 'quantitative', target_value: 1 })] });
    const boolean = habit();
    const log = buildLog(
      [{ habit_id: 1, day: d(0) }],
      amounts(1, [[d(1), 4]])
    );
    assert.equal(doneOn(measured, log.get(1), d(0), d(9)), false);
    assert.equal(doneOn(boolean, log.get(1), d(1), d(9)), false);
    assert.equal(doneOn(boolean, log.get(1), d(0), d(9)), true);
  });

  test('a corrected day that drops back under target stops counting', () => {
    const h = habit({ versions: [version({ habit_type: 'quantitative', target_value: 10 })] });
    const log = buildLog([], amounts(1, [[d(0), 12], [d(0), -4]]));
    assert.equal(doneOn(h, log.get(1), d(0), d(9)), false);
  });
});

describe('goals and progress', () => {
  test('weekly progress reports planned, done and a percentage for the week', () => {
    const h = habit({ versions: [version({ schedule_mode: 'weekly', weekly_goal: 3 })], schedule_mode: 'weekly', weekly_goal: 3 });
    const log = buildLog([{ habit_id: 1, day: d(0) }, { habit_id: 1, day: d(1) }], []);
    const progress = weekProgress([h], log, d(3), new Set(), d(3));
    assert.deepEqual(progress, { planned: 3, done: 2, standardDone: 2, percent: 67, standardPercent: 67 });
  });

  test('monthly progress is shown for monthly goals', () => {
    const start = '2026-10-01';
    const h = habit({
      created_on: start,
      versions: [version({ effective_from: start, schedule_mode: 'monthly', monthly_goal: 4 })],
      schedule_mode: 'monthly'
    });
    const log = buildLog([{ habit_id: 1, day: '2026-10-02' }, { habit_id: 1, day: '2026-10-07' }], []);
    const month = monthProgress([h], log, '2026-10-20', new Set(), '2026-10-20');
    assert.equal(month.planned, 4);
    assert.equal(month.done, 2);
    assert.equal(month.percent, 50);
  });

  test('a period goal is capped at the days the habit can actually be expected', () => {
    const h = habit({ versions: [version({ schedule_mode: 'weekly', weekly_goal: 7 })], schedule_mode: 'weekly', weekly_goal: 7 });
    const rest = new Set([d(4), d(5), d(6)]);
    const summary = periodSummary(h, new Set(), 'week', d(2), d(2), rest);
    assert.equal(summary.goal, 4);
  });
});

describe('today and analysis', () => {
  test('the daily view reports measured habits with progress, and weekly goals with a period summary', () => {
    const measured = habit({ id: 1, name: 'Water', versions: [version({ habit_type: 'quantitative', target_value: 8, unit: 'glasses' })] });
    const weekly = habit({ id: 2, name: 'Gym', versions: [version({ schedule_mode: 'weekly', weekly_goal: 3 })], schedule_mode: 'weekly', weekly_goal: 3 });
    const data = computeToday({
      habits: [measured, weekly],
      completions: [],
      progress: amounts(1, [[d(3), 5]]),
      today: d(3),
      day: d(3)
    });
    const water = data.habits.find((row) => row.name === 'Water');
    assert.equal(water.progress.total, 5);
    assert.equal(water.progress.target, 8);
    assert.equal(water.progress.percent, 63);
    assert.equal(water.done, false);
    const gym = data.habits.find((row) => row.name === 'Gym');
    assert.equal(gym.period.kind, 'week');
    assert.equal(gym.countsDaily, false, 'weekly goals are not counted in the daily total');
    assert.equal(data.progress.total, 1, 'only the water habit is due every day');
  });

  test('a paused habit is listed as paused and is not counted as due', () => {
    const h = habit({ pauses: [{ start_day: d(3), end_day: null }] });
    const data = computeToday({ habits: [h], completions: [], today: d(3), day: d(3) });
    const row = data.habits[0];
    assert.equal(row.paused, true);
    assert.equal(row.due, false);
    assert.equal(data.progress.total, 0);
  });

  test('an archived habit stays in the analysis with its history', () => {
    const h = habit({ archived_on: d(4) });
    const analysis = computeAnalysis({
      habits: [h],
      completions: [{ habit_id: 1, day: d(0) }, { habit_id: 1, day: d(1) }, { habit_id: 1, day: d(2) }],
      progress: [],
      today: d(6),
      range: 'week',
      anchor: d(0)
    });
    const row = analysis.habits.find((item) => item.id === 1);
    assert.ok(row, 'the archived habit is still listed');
    assert.equal(row.archived, true);
    assert.equal(row.done, 3);
  });

  test('empty data gives zeros, not errors', () => {
    const data = computeToday({ habits: [], completions: [], progress: [], today: d(3), day: d(3) });
    assert.equal(data.progress.total, 0);
    assert.equal(data.streak.current, 0);
    assert.equal(data.week.percent, 0);
    assert.equal(data.month.percent, 0);
    assert.ok(['happy', 'okay', 'sad'].includes(data.mood.mood));
    const analysis = computeAnalysis({ habits: [], completions: [], progress: [], today: d(3), range: 'month', anchor: d(3) });
    assert.equal(analysis.totals.thingsDone, 0);
    assert.equal(analysis.totals.rate, 0);
  });

  test('weekday arithmetic is what the schedule tests rely on', () => {
    assert.equal(weekdayIndex(MON), 0);
    assert.equal(weekdayIndex(d(4)), 4);
  });
});
