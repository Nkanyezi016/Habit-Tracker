// My Growth analytics against controlled datasets with known answers. Every expected number is worked out by hand
// in the comment beside it. Dates: 2026-12-06 is a Sunday; 2026-11-30 is a Monday.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { computeGrowth, comebacks, targetProgress } from '../server/growth.js';
import { addDays } from '../server/dates.js';

const TODAY = '2026-12-06';

function habit(id, extra = {}) {
  return {
    id, kind: 'habit', name: `Habit ${id}`, category: 'health', time_of_day: 'anytime',
    created_on: '2026-11-01', archived_on: null, pauses: [], versions: [],
    ...extra
  };
}

// Completions for a habit on the given days (standard unless mode says otherwise).
const done = (habitId, days, mode = 'standard') => days.map((day) => ({ habit_id: habitId, day, mode }));

function range(from, count) {
  const out = [];
  for (let i = 0; i < count; i += 1) out.push(addDays(from, i));
  return out;
}

const weekdays = (mask = 31) => ({ effective_from: '2026-11-01', schedule_mode: 'weekdays', schedule_mask: mask, weekly_goal: 7, habit_type: 'boolean', target_value: null, stretch_value: null, unit: null });

describe('rates count only the days a habit was due', () => {
  test('a daily habit: 10 completed out of 35 opportunities from 1 Nov to 5 Dec', () => {
    // 1 Nov to 5 Dec is 35 days; today (6 Dec) is not counted yet.
    const g = computeGrowth({
      habits: [habit(1)], completions: done(1, range('2026-11-01', 10).filter((_, i) => i !== 9)), today: TODAY
    });
    assert.equal(g.overview.opportunities, 35);
    assert.equal(g.overview.completed, 9);
    assert.equal(g.overview.rate, 9 / 35);
  });

  test('a weekday habit only counts Monday to Friday: 5 opportunities from Mon 30 Nov to Sat 5 Dec', () => {
    // Mon 30, Tue 1, Wed 2, Thu 3, Fri 4 are due; Sat 5 is not.
    const h = habit(2, { versions: [weekdays(31)], created_on: '2026-11-01' });
    const g = computeGrowth({
      habits: [h], completions: done(2, ['2026-11-30', '2026-12-02']), today: TODAY, from: '2026-11-30', to: '2026-12-05'
    });
    assert.equal(g.overview.opportunities, 5);
    assert.equal(g.overview.completed, 2);
    assert.equal(g.overview.rate, 0.4);
  });

  test('rest days and pauses are not opportunities', () => {
    // Mon 30 and Tue 1 due. Wed 2 is a rest day. Thu 3 to Fri 4 is paused (the pause ends before Sat 5).
    const h = habit(3, {
      versions: [weekdays(31)], pauses: [{ start_day: '2026-12-03', end_day: '2026-12-05' }]
    });
    const g = computeGrowth({
      habits: [h], completions: done(3, ['2026-11-30']), rest: new Set(['2026-12-02']), today: TODAY, from: '2026-11-30', to: '2026-12-05'
    });
    assert.equal(g.overview.opportunities, 2);
    assert.equal(g.overview.rate, 0.5);
  });

  test('today is not counted until it is over, so an unfinished day is not a miss', () => {
    const g = computeGrowth({ habits: [habit(4, { created_on: '2026-12-05' })], completions: [], today: '2026-12-06' });
    assert.equal(g.overview.opportunities, 1, 'only 5 Dec, which is over');
    assert.equal(g.overview.rate, 0);
    const morning = computeGrowth({ habits: [habit(4, { created_on: '2026-12-06' })], completions: [], today: '2026-12-06' });
    assert.equal(morning.overview.opportunities, 0);
    assert.equal(morning.overview.rate, null, 'no opportunities gives no rate, never a division by zero');
  });

  test('a habit with no history gives null rates and says there is not enough data', () => {
    const g = computeGrowth({ habits: [], completions: [], today: TODAY });
    assert.equal(g.overview.rate, null);
    assert.equal(g.sufficient.enough, false);
    assert.equal(g.sufficient.minimum, 10);
  });

  test('enough data is reported once there are ten opportunities', () => {
    const short = computeGrowth({ habits: [habit(5, { created_on: '2026-12-01' })], completions: [], today: TODAY });
    assert.equal(short.sufficient.opportunities, 5);
    assert.equal(short.sufficient.enough, false);
    const enough = computeGrowth({ habits: [habit(5, { created_on: '2026-11-25' })], completions: [], today: TODAY });
    assert.equal(enough.sufficient.opportunities, 11);
    assert.equal(enough.sufficient.enough, true);
  });
});

describe('week on week: percent change and percentage points are kept apart', () => {
  test('3 of 7 days to 7 of 7 days is +57.1 points and +133.3 percent', () => {
    // Weeks run Monday to Sunday. Today is Sunday 6 Dec, so the last complete week is 23 to 29 Nov and the one
    // before is 16 to 22 Nov. Prior week: 3 of 7 (42.9%). Last week: 7 of 7 (100%).
    const h = habit(6, { created_on: '2026-11-16' });
    const completions = done(6, [...range('2026-11-23', 7), '2026-11-16', '2026-11-17', '2026-11-18']);
    const g = computeGrowth({ habits: [h], completions, today: TODAY });
    assert.equal(g.weekOnWeek.current, 1);
    assert.equal(g.weekOnWeek.previous, 3 / 7);
    assert.equal(g.weekOnWeek.pointChange, 57.1);
    assert.equal(g.weekOnWeek.percentChange, 133.3);
  });

  test('no percent change is shown when the earlier week had nothing completed', () => {
    const h = habit(7, { created_on: '2026-11-16' });
    const g = computeGrowth({ habits: [h], completions: done(7, range('2026-11-23', 7)), today: TODAY });
    assert.equal(g.weekOnWeek.previous, 0);
    assert.equal(g.weekOnWeek.percentChange, null, 'no baseline, so no percentage');
    assert.equal(g.weekOnWeek.pointChange, 100);
  });
});

describe('rolling seven days and momentum', () => {
  test('momentum is the last 7 days against the 7 before, in points', () => {
    // Last 7 days: 29 Nov to 5 Dec, all done (100%). Before: 22 to 28 Nov, 3 of 7 done (42.9%).
    const h = habit(8, { created_on: '2026-11-22' });
    const completions = done(8, [...range('2026-11-29', 7), '2026-11-22', '2026-11-23', '2026-11-24']);
    const g = computeGrowth({ habits: [h], completions, today: TODAY });
    assert.equal(g.momentum.rate, 1);
    assert.equal(g.momentum.previousRate, 3 / 7);
    assert.equal(g.momentum.pointChange, 57.1);
    assert.match(g.momentum.formula, /percentage points/);
  });

  test('the rolling seven-day rate at a day covers that day and the six before it', () => {
    const h = habit(9, { created_on: '2026-11-20' });
    const completions = done(9, ['2026-11-26', '2026-11-27']);
    const g = computeGrowth({ habits: [h], completions, today: TODAY, from: '2026-11-20', to: '2026-12-05' });
    const at27 = g.trends.rolling.find((entry) => entry.day === '2026-11-27');
    assert.equal(at27.opps, 7);
    assert.equal(at27.done, 2);
    assert.equal(at27.rate, 2 / 7);
  });
});

describe('measurable targets', () => {
  test('a quantitative target averages progress, capped at 100 percent', () => {
    // Target 10. Totals of 5, 10 and 20 on three days: 50%, 100% and 100% (capped). Average 83.3%.
    const h = habit(10, {
      created_on: '2026-12-01',
      versions: [{ effective_from: '2026-12-01', schedule_mode: 'weekdays', schedule_mask: 127, weekly_goal: 7, habit_type: 'quantitative', unit: 'pages', target_value: 10, stretch_value: null }]
    });
    const progress = [
      { habit_id: 10, day: '2026-12-01', amount: 5 },
      { habit_id: 10, day: '2026-12-02', amount: 10 },
      { habit_id: 10, day: '2026-12-03', amount: 20 }
    ];
    const g = computeGrowth({ habits: [h], progress, today: TODAY, from: '2026-12-01', to: '2026-12-03' });
    assert.equal(g.perHabit[0].targetProgress, (0.5 + 1 + 1) / 3);
    assert.equal(g.overview.averageTargetProgress, (0.5 + 1 + 1) / 3);
  });

  test('a reduction target rewards staying under the limit and shrinks above it', () => {
    // Limit 10. Totals of 5 (full credit) and 20 (10/20 = 50%). Average 75%.
    const days = ['2026-12-01', '2026-12-02'];
    const cfg = { effective_from: '2026-12-01', schedule_mode: 'weekdays', schedule_mask: 127, weekly_goal: 7, habit_type: 'reduction', unit: 'cigarettes', target_value: 10, stretch_value: null };
    const h = habit(11, { created_on: '2026-12-01', versions: [cfg] });
    const progress = [{ habit_id: 11, day: days[0], amount: 5 }, { habit_id: 11, day: days[1], amount: 20 }];
    const g = computeGrowth({ habits: [h], progress, today: TODAY, from: '2026-12-01', to: '2026-12-02' });
    assert.equal(g.perHabit[0].targetProgress, 0.75);
  });

  test('targetProgress is null for habits without a measurable target', () => {
    assert.equal(targetProgress([{ cfg: { habit_type: 'boolean', target_value: null }, total: undefined }]), null);
  });
});

describe('standard and gentle completions', () => {
  test('gentle ticks count as completed by default and are kept separate when asked for standard only', () => {
    // Four completions: two standard, two gentle. Over 4 Dec to 5 Dec there are two opportunities for each day.
    const h = habit(12, { created_on: '2026-12-01' });
    const completions = [
      { habit_id: 12, day: '2026-12-01', mode: 'standard' },
      { habit_id: 12, day: '2026-12-02', mode: 'gentle' },
      { habit_id: 12, day: '2026-12-03', mode: 'standard' },
      { habit_id: 12, day: '2026-12-04', mode: 'gentle' }
    ];
    const all = computeGrowth({ habits: [h], completions, today: TODAY, from: '2026-12-01', to: '2026-12-05' });
    assert.equal(all.overview.completed, 4);
    assert.equal(all.overview.standard, 2);
    assert.equal(all.overview.gentle, 2);
    const standard = computeGrowth({ habits: [h], completions, today: TODAY, from: '2026-12-01', to: '2026-12-05', filters: { type: 'standard' } });
    assert.equal(standard.overview.completed, 2);
    assert.equal(standard.overview.rate, 2 / 5);
    const gentle = computeGrowth({ habits: [h], completions, today: TODAY, from: '2026-12-01', to: '2026-12-05', filters: { type: 'gentle' } });
    assert.equal(gentle.overview.completed, 2);
  });
});

describe('comebacks, personal bests and attention', () => {
  test('a return after seven or more empty days is a comeback milestone', () => {
    // Done on 1 Nov, then nothing until 10 Nov: a gap of 9 days, so 10 Nov is a comeback.
    const h = habit(13, { created_on: '2026-11-01' });
    const g = computeGrowth({ habits: [h], completions: done(13, ['2026-11-01', '2026-11-10']), today: TODAY });
    assert.deepEqual(g.perHabit[0].comebacks, [{ day: '2026-11-10', gapDays: 9 }]);
    assert.ok(g.timeline.some((event) => event.kind === 'comeback' && event.day === '2026-11-10'));
  });

  test('a gap of six days is not a comeback', () => {
    assert.deepEqual(comebacks([{ day: '2026-11-01', done: true }, { day: '2026-11-07', done: true }]), []);
  });

  test('the longest run is the most completed opportunities in a row, skipping days that were not due', () => {
    // Weekdays only. Mon 16 to Fri 20 Nov all done (5 in a row), then Mon 23 missed, then Tue 24 to Thu 26 done (3).
    const h = habit(14, { created_on: '2026-11-16', versions: [weekdays(31)] });
    const completions = done(14, [...range('2026-11-16', 5), '2026-11-24', '2026-11-25', '2026-11-26']);
    const g = computeGrowth({ habits: [h], completions, today: TODAY, from: '2026-11-16', to: '2026-11-29' });
    assert.equal(g.perHabit[0].longestRun, 5);
    assert.equal(g.overview.personalBests.find((entry) => entry.kind === 'run').value, 5);
  });

  test('attention lists habits under half, and nothing is ranked below the minimum opportunities', () => {
    const low = habit(15, { created_on: '2026-11-01' });
    const high = habit(16, { created_on: '2026-11-01' });
    const tiny = habit(17, { created_on: '2026-12-03' });
    const completions = [...done(16, range('2026-11-01', 34))];
    const g = computeGrowth({ habits: [low, high, tiny], completions, today: TODAY });
    assert.equal(g.overview.attention[0].habitId, 15);
    assert.ok(!g.overview.attention.some((entry) => entry.habitId === 17), 'two opportunities are too few to rank');
    assert.equal(g.overview.mostConsistent[0].habitId, 16);
  });
});

describe('categories, time of day and weekdays', () => {
  test('time of day and categories split the same opportunities', () => {
    const morning = habit(18, { time_of_day: 'morning', category: 'fitness', created_on: '2026-11-25' });
    const evening = habit(19, { time_of_day: 'evening', category: 'mind', created_on: '2026-11-25' });
    const completions = [...done(18, range('2026-11-25', 10)), ...done(19, range('2026-11-25', 2))];
    const g = computeGrowth({ habits: [morning, evening], completions, today: TODAY });
    const bucketMorning = g.timeOfDay.find((entry) => entry.bucket === 'morning');
    const bucketEvening = g.timeOfDay.find((entry) => entry.bucket === 'evening');
    assert.equal(bucketMorning.opps, 11);
    assert.equal(bucketMorning.done, 10);
    assert.equal(bucketEvening.done, 2);
    assert.equal(g.categories.find((entry) => entry.category === 'mind').done, 2);
  });

  test('a weekday is ranked only with at least four opportunities', () => {
    const h = habit(20, { created_on: '2026-11-30' });
    const g = computeGrowth({ habits: [h], completions: [], today: TODAY, from: '2026-11-30', to: '2026-12-05' });
    const monday = g.weekdays.find((entry) => entry.name === 'Monday');
    assert.equal(monday.opps, 1);
    assert.equal(monday.ranked, false);
  });
});

describe('filters', () => {
  test('a habit filter restricts every number to that habit', () => {
    const a = habit(21, { created_on: '2026-12-01' });
    const b = habit(22, { created_on: '2026-12-01' });
    const completions = [...done(21, ['2026-12-01', '2026-12-02']), ...done(22, ['2026-12-01'])];
    const g = computeGrowth({ habits: [a, b], completions, today: TODAY, from: '2026-12-01', to: '2026-12-05', filters: { habitId: 22 } });
    assert.equal(g.overview.opportunities, 5);
    assert.equal(g.overview.completed, 1);
    assert.equal(g.perHabit.length, 1);
  });

  test('improving and declining are judged on the last 14 days against the 14 before', () => {
    // Last 14 days (22 Nov to 5 Dec): all done. Before (8 to 21 Nov): none done. That is +100 points, improving.
    const h = habit(23, { created_on: '2026-11-08' });
    const completions = done(23, range('2026-11-22', 14));
    const g = computeGrowth({ habits: [h], completions, today: TODAY });
    assert.equal(g.perHabit[0].trend, 'improving');
    assert.equal(g.perHabit[0].trendChangePoints, 100);
    assert.deepEqual(g.overview.improving.map((entry) => entry.habitId), [23]);
  });
});
