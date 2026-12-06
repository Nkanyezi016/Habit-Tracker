// Gentle Mode on its own: the smaller (gentle) goal, how it is recorded, what it can and cannot count toward,
// switching back and forth, undoing, history of gentle goals, and the analysis split. No database needed.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { addDays } from '../server/dates.js';
import {
  buildLog, computeToday, computeAnalysis, levelOn, levelFromTotal, metFromTotal, doneOn,
  habitStreak, overallStreak, periodSummary, completionEvents, configOn
} from '../server/stats.js';

const MON = '2026-11-30'; // a Monday
const d = (n) => addDays(MON, n);
const TODAY = d(6);

function habit(over = {}) {
  return {
    id: 1, user_id: 1, name: 'Habit', kind: 'habit', emoji: null, created_on: MON, archived_on: null,
    remind_at: null, category: 'general', time_of_day: 'anytime', difficulty: 'medium', reason: null,
    schedule_mode: 'weekdays', schedule_mask: 127, weekly_goal: 7, versions: [], pauses: [], ...over
  };
}

const version = (over = {}) => ({
  effective_from: MON, schedule_mode: 'weekdays', schedule_mask: 127, weekly_goal: 7, monthly_goal: null,
  interval_days: null, habit_type: 'boolean', unit: null, target_value: null, stretch_value: null,
  gentle_value: null, gentle_label: null, ...over
});

const measured = (over = {}) => version({ habit_type: 'duration', unit: 'min', target_value: 30, gentle_value: 2, ...over });

describe('the gentle level of a day', () => {
  test('a measured total reaches standard at the target and gentle at the minimum, and nothing in between counts', () => {
    const cfg = configOn(habit({ versions: [measured()] }), MON);
    assert.equal(levelFromTotal(cfg, 1.99), null);
    assert.equal(levelFromTotal(cfg, 2), 'gentle');
    assert.equal(levelFromTotal(cfg, 29.99), 'gentle');
    assert.equal(levelFromTotal(cfg, 30), 'standard');
  });

  test('a gentle total never counts as meeting the full target', () => {
    const cfg = configOn(habit({ versions: [measured()] }), MON);
    assert.equal(metFromTotal(cfg, 10), false);
    assert.equal(metFromTotal(cfg, 30), true);
  });

  test('a reduction has a gentle limit above its own limit: at or under the limit is standard, under the gentle limit is gentle', () => {
    const reduction = habit({ versions: [version({ habit_type: 'reduction', unit: 'drinks', target_value: 2, gentle_value: 4 })] });
    const cfg = configOn(reduction, MON);
    assert.equal(levelFromTotal(cfg, 2), 'standard');
    assert.equal(levelFromTotal(cfg, 3), 'gentle');
    assert.equal(levelFromTotal(cfg, 5), null);
    const log = buildLog([], [{ habit_id: 1, day: d(0), amount: 3 }]);
    assert.equal(levelOn(reduction, log.get(1), d(0), TODAY), 'gentle');
    assert.equal(levelOn(reduction, log.get(1), d(1), TODAY), 'standard', 'an unlogged past day is within the limit');
    assert.equal(levelOn(reduction, log.get(1), TODAY, TODAY), null, 'today stays open');
  });

  test('a boolean habit records gentle ticks separately from standard ticks', () => {
    const h = habit({ versions: [version()] });
    const log = buildLog([{ habit_id: 1, day: d(0), mode: 'gentle' }, { habit_id: 1, day: d(1), mode: 'standard' }], []);
    assert.equal(levelOn(h, log.get(1), d(0), TODAY), 'gentle');
    assert.equal(levelOn(h, log.get(1), d(1), TODAY), 'standard');
    assert.equal(doneOn(h, log.get(1), d(0), TODAY), true, 'a gentle tick is done');
    assert.equal(doneOn(h, log.get(1), d(0), TODAY, { full: true }), false, 'but not at the full goal');
  });
});

describe('streaks: consistency counts gentle days, the full streak does not', () => {
  test('a gentle day keeps the consistency streak going but breaks the full-goal streak', () => {
    const h = habit({ versions: [version()] });
    const log = buildLog([{ habit_id: 1, day: d(0), mode: 'gentle' }, { habit_id: 1, day: d(1), mode: 'standard' }], []);
    const any = habitStreak(h, log.get(1), { asOf: d(1), today: TODAY });
    const full = habitStreak(h, log.get(1), { asOf: d(1), today: TODAY, full: true });
    assert.equal(any.count, 2);
    assert.equal(full.count, 1);
  });

  test('gentle forgiveness applies to the consistency streak only', () => {
    const h = habit({ versions: [version()] });
    const log = buildLog([{ habit_id: 1, day: d(0), mode: 'standard' }, { habit_id: 1, day: d(2), mode: 'standard' }], []);
    // Day 1 was missed. Gentle mode forgives one missed day for consistency, but the full streak is strict.
    assert.equal(habitStreak(h, log.get(1), { asOf: d(2), today: TODAY, gentle: true }).count, 2);
    assert.equal(habitStreak(h, log.get(1), { asOf: d(2), today: TODAY, gentle: true, full: true }).count, 1);
  });

  test('undoing a gentle completion takes it out of the streak', () => {
    const h = habit({ versions: [version()] });
    const before = buildLog([{ habit_id: 1, day: d(0), mode: 'gentle' }, { habit_id: 1, day: d(1), mode: 'gentle' }], []);
    const after = buildLog([{ habit_id: 1, day: d(0), mode: 'gentle' }], []);
    assert.equal(habitStreak(h, before.get(1), { asOf: d(1), today: TODAY }).count, 2);
    // Yesterday's tick is gone, so yesterday is a missed day and the streak ends there.
    assert.equal(habitStreak(h, after.get(1), { asOf: d(1), today: TODAY }).count, 0);
    assert.equal(habitStreak(h, after.get(1), { asOf: d(0), today: TODAY }).count, 1);
  });

  test('the overall streak has the same split', () => {
    const h = habit({ versions: [version()] });
    const log = buildLog([{ habit_id: 1, day: d(0), mode: 'gentle' }], []);
    assert.equal(overallStreak([h], log, { asOf: d(0), today: TODAY }), 1);
    assert.equal(overallStreak([h], log, { asOf: d(0), today: TODAY, full: true }), 0);
  });
});

describe('gentle goals in weekly and monthly goals', () => {
  test('gentle days count toward a weekly goal, but not toward its full-goal figure', () => {
    const h = habit({ versions: [version({ schedule_mode: 'weekly', weekly_goal: 2 })], schedule_mode: 'weekly', weekly_goal: 2 });
    const log = buildLog([{ habit_id: 1, day: d(0), mode: 'gentle' }, { habit_id: 1, day: d(1), mode: 'gentle' }], []);
    const summary = periodSummary(h, log.get(1), 'week', d(3), TODAY);
    assert.equal(summary.goal, 2);
    assert.equal(summary.done, 2);
    assert.equal(summary.met, true);
    assert.equal(summary.standardDone, 0);
    assert.equal(summary.standardMet, false);
  });
});

describe('changing a gentle goal keeps its history', () => {
  test('a new gentle minimum starts on its day, and past days keep the minimum they were judged by', () => {
    const h = habit({
      versions: [
        measured({ effective_from: MON, gentle_value: 2 }),
        measured({ effective_from: d(3), gentle_value: 5 })
      ]
    });
    const log = buildLog([], [{ habit_id: 1, day: d(1), amount: 3 }, { habit_id: 1, day: d(4), amount: 3 }]);
    assert.equal(levelOn(h, log.get(1), d(1), TODAY), 'gentle', 'before the change, 3 meets the minimum of 2');
    assert.equal(levelOn(h, log.get(1), d(4), TODAY), null, 'after the change, 3 is below the minimum of 5');
  });

  test('a standard target change does not change a gentle completion that was already recorded', () => {
    const h = habit({
      versions: [
        measured({ effective_from: MON, target_value: 30, gentle_value: 2 }),
        measured({ effective_from: d(3), target_value: 60, gentle_value: 2 })
      ]
    });
    const log = buildLog([], [{ habit_id: 1, day: d(1), amount: 30 }]);
    assert.equal(levelOn(h, log.get(1), d(1), TODAY), 'standard', 'the day was standard under the old target');
  });
});

describe('analysis separates standard from gentle', () => {
  test('totals and rows report standard and gentle completions apart, and the full-goal rate is lower', () => {
    const boolean = habit({ id: 1, versions: [version()] });
    const count = habit({ id: 2, name: 'Pages', versions: [version({ habit_type: 'quantitative', unit: 'pages', target_value: 20, gentle_value: 1 })] });
    const data = computeAnalysis({
      habits: [boolean, count],
      completions: [{ habit_id: 1, day: d(0), mode: 'gentle' }, { habit_id: 1, day: d(1), mode: 'standard' }],
      progress: [{ habit_id: 2, day: d(0), amount: 1 }, { habit_id: 2, day: d(1), amount: 20 }],
      today: TODAY,
      range: 'week',
      anchor: MON,
      rest: new Set()
    });
    assert.equal(data.totals.habitsDone, 4);
    assert.equal(data.totals.standardHabitsDone, 2);
    assert.equal(data.totals.gentleHabitsDone, 2);
    assert.equal(data.totals.standardRate, 2 / 14);
    assert.ok(data.totals.rate > data.totals.standardRate);
    const row = data.habits.find((item) => item.id === 1);
    assert.equal(row.standardDone, 1);
    assert.equal(row.gentleDone, 1);
    // As of today, the open streak is broken by the missed days before it.
    assert.equal(row.streak, 0);
    assert.equal(row.fullStreak, 0);
    // Over the whole history, the longest runs are two (any level) and one (full goal).
    assert.equal(row.bestStreak, 2);
    assert.equal(row.bestFullStreak, 1);
    assert.equal(data.totals.gentleDays, 1, 'only the first day had a gentle completion and no standard one');
    assert.equal(data.streak.full.current, 0, 'the full streak as of today is broken by the empty days this week');
  });

  test('an empty account reports zero gentle and standard figures', () => {
    const data = computeAnalysis({ habits: [], completions: [], progress: [], today: TODAY, range: 'week', anchor: MON, rest: new Set() });
    assert.equal(data.totals.standardHabitsDone, 0);
    assert.equal(data.totals.gentleHabitsDone, 0);
    assert.equal(data.streak.full.current, 0);
  });
});

describe('today view', () => {
  test('rows show the level of the day, whether the standard goal was met, and the gentle goal', () => {
    const count = habit({ id: 2, name: 'Pages', versions: [version({ habit_type: 'quantitative', unit: 'pages', target_value: 20, gentle_value: 1, gentle_label: 'Read one page' })] });
    const data = computeToday({
      habits: [count],
      completions: [],
      progress: [{ habit_id: 2, day: TODAY, amount: 1 }],
      today: TODAY,
      day: TODAY,
      rest: new Set()
    });
    const row = data.habits[0];
    assert.equal(row.level, 'gentle');
    assert.equal(row.done, true);
    assert.equal(row.doneFull, false);
    assert.equal(row.progress.met, false);
    assert.deepEqual(row.gentleGoal, { available: true, value: 1, label: 'Read one page', unit: 'pages' });
    assert.equal(data.progress.gentle, 1);
    assert.equal(data.progress.standard, 0);
  });

  test('a boolean habit always offers a gentle version, even without wording', () => {
    const row = computeToday({ habits: [habit({ versions: [version()] })], completions: [], progress: [], today: TODAY, day: TODAY, rest: new Set() }).habits[0];
    assert.equal(row.gentleGoal.available, true);
    assert.equal(row.gentleGoal.label, null);
  });

  test('a measured habit with no gentle minimum does not offer one', () => {
    const row = computeToday({
      habits: [habit({ versions: [measured({ gentle_value: null })] })], completions: [], progress: [], today: TODAY, day: TODAY, rest: new Set()
    }).habits[0];
    assert.equal(row.gentleGoal.available, false);
  });

  test('chosen priorities are marked on their rows, and only the ones given', () => {
    const habits = [habit({ id: 1, versions: [version()] }), habit({ id: 2, name: 'Second', versions: [version()] })];
    const data = computeToday({ habits, completions: [], progress: [], today: TODAY, day: TODAY, rest: new Set(), priorities: [2] });
    assert.equal(data.habits.find((row) => row.id === 1).priority, false);
    assert.equal(data.habits.find((row) => row.id === 2).priority, true);
    assert.deepEqual(data.priorities, [2]);
  });

  test('an empty dataset gives an empty but valid gentle summary', () => {
    const data = computeToday({ habits: [], completions: [], progress: [], today: TODAY, day: TODAY, rest: new Set() });
    assert.deepEqual(data.progress, { done: 0, total: 0, standard: 0, gentle: 0 });
    assert.deepEqual(data.streak.full, { current: 0, best: 0 });
  });
});

describe('completion events', () => {
  test('each completion is an event with a stable key and its level, and future days are left out', () => {
    const boolean = habit({ id: 1, versions: [version()] });
    const count = habit({ id: 2, name: 'Pages', versions: [version({ habit_type: 'quantitative', unit: 'pages', target_value: 20, gentle_value: 1 })] });
    const log = buildLog(
      [{ habit_id: 1, day: d(0), mode: 'gentle' }, { habit_id: 1, day: d(1), mode: 'standard' }, { habit_id: 1, day: d(8), mode: 'standard' }],
      [{ habit_id: 2, day: d(0), amount: 1 }, { habit_id: 2, day: d(1), amount: 20 }]
    );
    const events = completionEvents([boolean, count], log, TODAY);
    assert.equal(events.length, 4);
    assert.equal(new Set(events.map((event) => event.key)).size, 4, 'keys are unique');
    assert.deepEqual(events.map((event) => event.level), ['gentle', 'gentle', 'standard', 'standard']);
    assert.ok(events.every((event) => ['standard', 'gentle'].includes(event.level)));
    assert.equal(events[0].key, `habit:${events[0].habitId}:${events[0].day}`);
  });
});
