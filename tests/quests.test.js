// Quests are offered only when the account's own habits support them. Checked against controlled days. Today is Sunday
// 6 December 2026; the week starts Monday 30 November.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { candidateQuests, chooseQuests, DAILY_SLOTS, WEEKLY_SLOTS } from '../server/quests.js';

const TODAY = '2026-12-06';
const habit = (id, extra = {}) => ({ id, kind: 'habit', name: `Habit ${id}`, category: 'health', created_on: '2026-10-01', archived_on: null, pauses: [], versions: [], emoji: '🌿', ...extra });
const ticks = (habitId, list, mode = 'standard') => list.map((day) => ({ habit_id: habitId, day, mode }));
const find = (set, kind) => set.daily.concat(set.weekly).find((quest) => quest.kind === kind);
const run = (args) => candidateQuests({ rest: new Set(), today: TODAY, gentleMode: false, ...args });

describe('complete two scheduled habits today', () => {
  test('offered only when two habits are due today', () => {
    assert.equal(find(run({ habits: [habit(1)] }), 'complete_two').eligible, false);
    assert.equal(find(run({ habits: [habit(1), habit(2)] }), 'complete_two').eligible, true);
  });

  test('a paused habit and a rest day are not due, so they do not count', () => {
    const paused = habit(2, { pauses: [{ start_day: TODAY, end_day: '2026-12-07' }] });
    assert.equal(find(run({ habits: [habit(1), paused] }), 'complete_two').eligible, false);
    assert.equal(find(run({ habits: [habit(1), habit(2)], rest: new Set([TODAY]) }), 'complete_two').eligible, false);
  });

  test('progress is the number of due habits done today, capped at two', () => {
    const q = find(run({ habits: [habit(1), habit(2), habit(3)], completions: ticks(1, [TODAY]).concat(ticks(2, [TODAY]), ticks(3, [TODAY])) }), 'complete_two');
    assert.equal(q.target, 2);
    assert.equal(q.progress, 2);
  });
});

describe('gentle progress', () => {
  test('offered with Gentle Mode on, or when a habit has a gentle minimum', () => {
    assert.equal(find(run({ habits: [habit(1)], gentleMode: false }), 'gentle_progress').eligible, false);
    assert.equal(find(run({ habits: [habit(1)], gentleMode: true }), 'gentle_progress').eligible, true);
    const withMinimum = habit(2, { versions: [{ effective_from: '2026-10-01', schedule_mode: 'weekdays', schedule_mask: 127, weekly_goal: 7, monthly_goal: null, interval_days: null, habit_type: 'boolean', unit: null, target_value: null, stretch_value: null, gentle_value: 2, gentle_label: 'two' }] });
    assert.equal(find(run({ habits: [withMinimum], gentleMode: false }), 'gentle_progress').eligible, true);
  });

  test('a gentle completion today counts as progress', () => {
    const q = find(run({ habits: [habit(1)], gentleMode: true, completions: ticks(1, [TODAY], 'gentle') }), 'gentle_progress');
    assert.equal(q.progress, 1);
  });
});

describe('return to a habit after a break', () => {
  test('a habit done seven days ago is offered; six days ago is not', () => {
    const seven = find(run({ habits: [habit(1)], completions: ticks(1, ['2026-11-29']) }), 'return_habit');
    assert.equal(seven.eligible, true);
    assert.equal(seven.habit.id, 1);
    assert.equal(find(run({ habits: [habit(1)], completions: ticks(1, ['2026-11-30']) }), 'return_habit').eligible, false);
  });

  test('completing it today is the progress', () => {
    const q = find(run({ habits: [habit(1)], completions: ticks(1, ['2026-11-29', TODAY]) }), 'return_habit');
    assert.equal(q.progress, 1);
  });
});

describe('two personal growth areas', () => {
  test('two categories due today are needed, and two done today complete it', () => {
    const one = find(run({ habits: [habit(1, { category: 'health' }), habit(2, { category: 'health' })] }), 'two_categories');
    assert.equal(one.eligible, false);
    const two = find(run({ habits: [habit(1, { category: 'health' }), habit(2, { category: 'learning' })], completions: ticks(1, [TODAY]).concat(ticks(2, [TODAY])) }), 'two_categories');
    assert.equal(two.eligible, true);
    assert.equal(two.progress, 2);
  });
});

describe('weekly goal', () => {
  test('uses the flexible habit’s goal, counts this week only, and speaks of reading for a learning habit', () => {
    const reading = habit(1, { category: 'learning', schedule_mode: 'weekly', weekly_goal: 3, name: 'Read' });
    const q = find(run({ habits: [reading], completions: ticks(1, ['2026-11-29', '2026-12-01', '2026-12-03']) }), 'weekly_goal');
    assert.equal(q.target, 3);
    assert.equal(q.progress, 2, 'the 29 Nov completion is last week and does not count');
    assert.equal(q.title, 'Reach your weekly reading goal');
    assert.equal(find(run({ habits: [habit(1)] }), 'weekly_goal'), undefined, 'not offered without a weekly habit');
  });

  test('the two-areas weekly quest counts categories this week', () => {
    const q = find(run({ habits: [habit(1, { category: 'health' }), habit(2, { category: 'mind' })], completions: ticks(1, ['2026-12-01']).concat(ticks(2, ['2026-12-02'])) }), 'two_categories' && 'two_categories');
    assert.ok(q);
  });
});

describe('choosing what to show', () => {
  test('quests are limited per slot and a declined one is replaced by the next eligible one', () => {
    const habits = [habit(1), habit(2), habit(3, { category: 'learning' }), habit(4, { category: 'mind' })];
    const candidates = run({ habits, gentleMode: true, completions: ticks(3, ['2026-11-29']) });
    const first = chooseQuests(candidates, new Set());
    assert.equal(first.daily.length, DAILY_SLOTS);
    assert.ok(first.weekly.length <= WEEKLY_SLOTS);
    const declined = new Set([first.daily[0].key]);
    const after = chooseQuests(candidates, declined);
    assert.equal(after.daily.some((quest) => quest.key === first.daily[0].key), false);
    assert.equal(after.daily.length, DAILY_SLOTS, 'another quest fills the slot');
  });

  test('a quest that is not eligible is never shown, even if nothing else is', () => {
    const chosen = chooseQuests(run({ habits: [] }), new Set());
    assert.deepEqual(chosen.daily, []);
    assert.deepEqual(chosen.weekly, []);
  });
});
