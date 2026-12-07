// The coach's rules, each checked against a controlled history. Today is 2026-12-06, so the 28-day window is
// 8 Nov to 5 Dec. Expected numbers are worked out in the comments.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { suggestions, visibleInsights, experimentResult, MIN_TOTAL } from '../server/coach.js';
import { addDays } from '../server/dates.js';
import { isScheduled, isEligible } from '../server/stats.js';

const TODAY = '2026-12-06';
const WINDOW_FROM = '2026-11-08';
const WINDOW_TO = '2026-12-05';

function habit(id, extra = {}) {
  return { id, kind: 'habit', name: `Habit ${id}`, category: 'health', time_of_day: 'anytime', created_on: '2026-10-01', archived_on: null, pauses: [], versions: [], difficulty: 'medium', ...extra };
}
const days = (from, count) => Array.from({ length: count }, (_, i) => addDays(from, i));
const done = (habitId, list, mode = 'standard') => list.map((day) => ({ habit_id: habitId, day, mode }));
const windowDays = () => days(WINDOW_FROM, 28);
const rules = (result) => result.items.map((item) => item.rule);
const find = (result, rule) => result.items.find((item) => item.rule === rule);

describe('minimum data before any personal claim', () => {
  test('with fewer than 14 scheduled days in the window, the coach makes no claims', () => {
    const h = habit(1, { created_on: '2026-12-01' });
    const result = suggestions({ habits: [h], completions: [], today: TODAY });
    assert.ok(result.windowOpps < MIN_TOTAL);
    assert.deepEqual(result.items, []);
  });

  test('a habit is only judged once it has seven scheduled days in the window', () => {
    // Created 2 Dec: only 2 to 5 Dec are due, so the low rule cannot fire even though nothing was done.
    const h = habit(2, { created_on: '2026-12-02' });
    const result = suggestions({ habits: [h], completions: [], today: TODAY });
    assert.ok(!rules(result).includes('low'));
  });
});

describe('low completion: a daily habit done on under 40% of its days', () => {
  test('6 of 28 days is 21%, so it suggests a weekly goal of 2', () => {
    const h = habit(3, { created_on: '2026-10-01' });
    const completions = done(3, days('2026-11-08', 6));
    const result = suggestions({ habits: [h], completions, today: TODAY });
    const item = find(result, 'low');
    assert.ok(item, 'low rule fires');
    assert.equal(item.key, 'low:3');
    assert.equal(item.data.done, 6);
    assert.equal(item.data.opps, 28);
    assert.equal(item.data.rate, 21);
    assert.match(item.pattern, /6 of your last 28/);
    assert.deepEqual(item.action.proposal, { scheduleMode: 'weekly', weeklyGoal: 2 });
  });

  test('schedule-aware: only weekdays count, so the opportunities are the weekdays in the window', () => {
    const h = habit(4, { created_on: '2026-10-01', versions: [{ effective_from: '2026-10-01', schedule_mode: 'weekdays', schedule_mask: 31, weekly_goal: 7, habit_type: 'boolean', target_value: null, stretch_value: null, unit: null }] });
    const weekdaysDue = windowDays().filter((day) => isScheduled(h, day) && isEligible(h, day, new Set()));
    const completions = done(4, weekdaysDue.slice(0, 3));
    const result = suggestions({ habits: [h], completions, today: TODAY });
    const item = find(result, 'low');
    assert.equal(item.data.opps, weekdaysDue.length);
    assert.equal(item.data.opps, 20, 'four weeks of Monday to Friday');
    assert.equal(item.data.done, 3);
    assert.equal(item.data.rate, 15);
  });

  test('rest days and pauses are not counted against a habit', () => {
    // Two rest days and a three-day pause inside the window. Only the other days count.
    const h = habit(5, { created_on: '2026-10-01', pauses: [{ start_day: '2026-11-20', end_day: '2026-11-23' }] });
    const rest = new Set(['2026-11-10', '2026-11-11']);
    const due = windowDays().filter((day) => isEligible(h, day, rest));
    const result = suggestions({ habits: [h], completions: done(5, due.slice(0, 2)), today: TODAY, rest });
    const item = find(result, 'low');
    assert.equal(item.data.opps, due.length);
    assert.equal(item.data.opps, 28 - 2 - 3);
  });
});

describe('high consistency and improving', () => {
  test('done on every one of 28 days is a celebration with nothing to change', () => {
    const h = habit(6, { created_on: '2026-10-01' });
    const result = suggestions({ habits: [h], completions: done(6, windowDays()), today: TODAY });
    const item = find(result, 'high');
    assert.ok(item);
    assert.equal(item.action.type, 'none');
    assert.equal(item.data.rate, 100);
  });

  test('a recent turn upwards is noticed', () => {
    // Last 14 days (22 Nov to 5 Dec) all done; the 14 before (8 to 21 Nov) none. That is +100 points.
    const h = habit(7, { created_on: '2026-10-01' });
    const result = suggestions({ habits: [h], completions: done(7, days('2026-11-22', 14)), today: TODAY });
    const item = find(result, 'improving');
    assert.ok(item);
    assert.equal(item.action.type, 'none');
  });
});

describe('declining', () => {
  test('a fall of 15 points or more between two fortnights is noticed, and offers a lighter goal', () => {
    // 8 to 21 Nov all done (14 of 14, 100%); 22 Nov to 5 Dec none (0%). That is -100 points.
    const h = habit(8, { created_on: '2026-10-01' });
    const result = suggestions({ habits: [h], completions: done(8, days('2026-11-08', 14)), today: TODAY });
    const item = find(result, 'declining');
    assert.ok(item);
    assert.equal(item.key, 'declining:8');
    assert.equal(item.action.type, 'schedule');
    assert.equal(item.data.last14, 0);
    assert.equal(item.data.previous14, 100);
  });
});

describe('time of day', () => {
  test('a clear gap between the best and weakest time of day names the stronger one and offers a trial', () => {
    // Morning habit done every day (28 of 28). Evening habit done on 2 of 28 days. Gap 93 points.
    const morning = habit(9, { time_of_day: 'morning', created_on: '2026-10-01' });
    const evening = habit(10, { time_of_day: 'evening', created_on: '2026-10-01' });
    const completions = [...done(9, windowDays()), ...done(10, days('2026-11-08', 2))];
    const result = suggestions({ habits: [morning, evening], completions, today: TODAY });
    const item = find(result, 'time');
    assert.ok(item);
    assert.equal(item.key, 'time:10', 'the weakest evening habit is the candidate');
    assert.equal(item.action.type, 'experiment');
    assert.deepEqual(item.action.proposal, { timeOfDay: 'morning' });
    assert.match(item.pattern, /morning habits more consistently than your evening habits/);
    assert.match(item.explanation, /not a proof/);
  });

  test('no time rule when the groups are close', () => {
    const morning = habit(11, { time_of_day: 'morning', created_on: '2026-10-01' });
    const evening = habit(12, { time_of_day: 'evening', created_on: '2026-10-01' });
    const completions = [...done(11, windowDays()), ...done(12, windowDays().slice(0, 25))];
    const result = suggestions({ habits: [morning, evening], completions, today: TODAY });
    assert.ok(!rules(result).includes('time'));
  });
});

describe('targets', () => {
  test('a measured habit that usually reaches under half its target gets a smaller target', () => {
    // Target 10, typical total 4 a day. Progress 40%. Suggested target is 75% of the typical total: 3.
    const h = habit(13, {
      created_on: '2026-10-01',
      versions: [{ effective_from: '2026-10-01', schedule_mode: 'weekdays', schedule_mask: 127, weekly_goal: 7, habit_type: 'quantitative', unit: 'pages', target_value: 10, stretch_value: null }]
    });
    const progress = windowDays().map((day) => ({ habit_id: 13, day, amount: 4 }));
    const result = suggestions({ habits: [h], completions: [], progress, today: TODAY });
    const item = find(result, 'target');
    assert.ok(item);
    assert.equal(item.action.type, 'target');
    assert.deepEqual(item.action.proposal, { targetValue: 3 });
    assert.equal(item.data.targetProgress, 40);
  });
});

describe('gentle mode and obstacles', () => {
  test('when most completions are gentle, the coach says so and points to goals, without changing them', () => {
    const h = habit(14, { created_on: '2026-10-01' });
    const completions = done(14, days('2026-11-08', 10), 'gentle');
    const result = suggestions({ habits: [h], completions, today: TODAY });
    const item = find(result, 'gentle');
    assert.ok(item);
    assert.equal(item.action.type, 'review');
    assert.equal(item.data.gentle, 10);
  });

  test('two hard habits done on under half their days are reported as obstacles', () => {
    const a = habit(15, { created_on: '2026-10-01', difficulty: 'hard' });
    const b = habit(16, { created_on: '2026-10-01', difficulty: 'hard' });
    const result = suggestions({ habits: [a, b], completions: [], today: TODAY, prefs: { obstacles: ['not_enough_time'] } });
    const item = find(result, 'obstacles');
    assert.ok(item);
    assert.deepEqual(item.data.habits, ['Habit 15', 'Habit 16']);
    assert.deepEqual(item.data.obstacles, ['not_enough_time']);
  });
});

describe('decisions decide what is shown', () => {
  test('dismissed suggestions stay hidden, and snoozed ones return on their date', () => {
    const h = habit(17, { created_on: '2026-10-01' });
    const result = suggestions({ habits: [h], completions: done(17, days('2026-11-08', 6)), today: TODAY });
    const low = find(result, 'low');
    const dismissed = new Map([[low.key, { status: 'dismissed', until: null }]]);
    assert.ok(!visibleInsights(result.items, dismissed, TODAY).some((item) => item.key === low.key));
    const snoozed = new Map([[low.key, { status: 'snoozed', until: '2026-12-09' }]]);
    assert.ok(!visibleInsights(result.items, snoozed, TODAY).some((item) => item.key === low.key));
    assert.ok(visibleInsights(result.items, snoozed, '2026-12-09').some((item) => item.key === low.key));
  });
});

describe('experiments compare two periods and never claim a cause', () => {
  test('the 14 days before a start against the days since, with a note that it is only a comparison', () => {
    // Started 5 Dec. Before: 21 Nov to 4 Dec (14 days), with 4 done on 21 to 24 Nov: 4 of 14, 29%.
    // Trial: 5 Dec only, since today (6 Dec) is not over yet. One day is not enough to compare.
    const h = habit(18, { created_on: '2026-10-01' });
    const completions = done(18, days('2026-11-21', 4));
    const result = experimentResult({ habits: [h], completions, today: TODAY, habitId: 18, startedOn: '2026-12-05', endsOn: '2026-12-18' });
    assert.equal(result.before.done, 4);
    assert.equal(result.before.opps, 14);
    assert.equal(result.before.rate, 29);
    assert.equal(result.enough, false, 'the trial has fewer than five days so far');
    assert.match(result.note, /Not enough days/);
  });

  test('once both periods have enough days, the change is reported with the note', () => {
    const h = habit(19, { created_on: '2026-10-01' });
    const completions = [...done(19, days('2026-11-10', 3)), ...done(19, days('2026-11-24', 10))];
    const result = experimentResult({ habits: [h], completions, today: TODAY, habitId: 19, startedOn: '2026-11-24', endsOn: '2026-12-07' });
    assert.equal(result.enough, true);
    assert.equal(result.trial.done, 10);
    assert.equal(result.trial.opps, 12);
    assert.equal(result.before.rate, 21);
    assert.equal(result.pointChange, Math.round((10 / 12 - 3 / 14) * 1000) / 10);
    assert.match(result.note, /does not show that the change caused/);
  });
});
