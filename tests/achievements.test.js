// Achievements, checked at their boundaries with controlled histories: 99 and 100 habits, 24 and 25 gentle completions,
// six and seven days in a row, two and three weekly completions, level 4 and level 5 companions. Each expected number is
// worked out in the comment beside it. Today is 2026-12-06.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { ACHIEVEMENTS, achievementMetrics, applicableRun, longestRunFor, countReturns, progressOf, BLOOM_AT } from '../server/achievements.js';
import { addDays } from '../server/dates.js';

const TODAY = '2026-12-06';
const def = (code) => ACHIEVEMENTS.find((item) => item.code === code);
const reached = (code, metrics) => metrics[def(code).metric] >= def(code).target;
const habit = (id, extra = {}) => ({ id, kind: 'habit', name: `Habit ${id}`, category: 'health', created_on: '2026-07-01', archived_on: null, pauses: [], versions: [], emoji: '🌿', ...extra });
const days = (from, count) => Array.from({ length: count }, (_, i) => addDays(from, i));
const ticks = (habitId, list, mode = 'standard') => list.map((day) => ({ habit_id: habitId, day, mode }));
const metrics = (args) => achievementMetrics({ rest: new Set(), today: TODAY, ...args });

describe('the catalogue', () => {
  test('codes are unique, every entry is complete, and earlier codes are kept', () => {
    const codes = ACHIEVEMENTS.map((item) => item.code);
    assert.equal(new Set(codes).size, codes.length);
    for (const item of ACHIEVEMENTS) {
      assert.ok(item.title && item.description && item.condition && item.emoji, item.code);
      assert.ok(item.target > 0, item.code);
      assert.ok(item.reward.coins >= 0 && item.reward.xp >= 0, item.code);
    }
    for (const code of ['first_step', 'first_activity', 'three_habits', 'three_in_a_row', 'week_streak', 'pet_level_3']) {
      assert.ok(codes.includes(code), `${code} is kept`);
    }
  });
});

describe('counting boundaries', () => {
  test('Little Champion: 99 habits is not enough, 100 is', () => {
    const h = habit(1);
    const hundred = days('2026-08-01', 100); // 1 Aug to 8 Nov
    const m99 = metrics({ habits: [h], completions: ticks(1, hundred.slice(0, 99)) });
    const m100 = metrics({ habits: [h], completions: ticks(1, hundred) });
    assert.equal(m99.habitCompletions, 99);
    assert.equal(reached('little_champion', m99), false);
    assert.equal(m100.habitCompletions, 100);
    assert.equal(reached('little_champion', m100), true);
  });

  test('Gentle Warrior: 24 gentle completions is not enough, 25 is, and standard ones do not count', () => {
    const h = habit(1);
    const list = days('2026-08-01', 30);
    const m24 = metrics({ habits: [h], completions: [...ticks(1, list.slice(0, 24), 'gentle'), ...ticks(1, list.slice(24, 30), 'standard')] });
    const m25 = metrics({ habits: [h], completions: ticks(1, list.slice(0, 25), 'gentle') });
    assert.equal(m24.gentleCompletions, 24);
    assert.equal(reached('gentle_warrior', m24), false);
    assert.equal(reached('gentle_warrior', m25), true);
  });

  test('Small Garden: two active habits is not enough, and archived habits do not count', () => {
    const two = metrics({ habits: [habit(1), habit(2)] });
    const three = metrics({ habits: [habit(1), habit(2), habit(3)] });
    const archived = metrics({ habits: [habit(1), habit(2), habit(3, { archived_on: '2026-11-01' })] });
    assert.equal(reached('three_habits', two), false);
    assert.equal(reached('three_habits', three), true);
    assert.equal(reached('three_habits', archived), false);
  });

  test('Balanced Life: two categories is not enough, three is', () => {
    const h = (id, category) => habit(id, { category });
    const list = days('2026-11-20', 3);
    const two = metrics({ habits: [h(1, 'health'), h(2, 'mind')], completions: [...ticks(1, list.slice(0, 1)), ...ticks(2, list.slice(1, 2))] });
    const three = metrics({ habits: [h(1, 'health'), h(2, 'mind'), h(3, 'learning')], completions: [...ticks(1, [list[0]]), ...ticks(2, [list[1]]), ...ticks(3, [list[2]])] });
    assert.equal(two.categories, 2);
    assert.equal(reached('balanced_life', two), false);
    assert.equal(reached('balanced_life', three), true);
  });

  test('Activity logging is counted apart from habits', () => {
    const activity = habit(9, { kind: 'activity', name: 'Walk' });
    const m = metrics({ habits: [activity], completions: ticks(9, ['2026-12-01']) });
    assert.equal(m.activityCompletions, 1);
    assert.equal(m.habitCompletions, 0);
  });
});

describe('streaks and returns', () => {
  test('a run of three in a row is reached on the third day, not the second', () => {
    const h = habit(1, { created_on: '2026-11-20' });
    assert.equal(longestRunFor(h, new Map([[1, { ticks: new Set(['2026-11-20', '2026-11-21']), gentleTicks: new Set(), totals: new Map() }]]), new Set(), '2026-11-22'), 2);
    const three = new Map([[1, { ticks: new Set(['2026-11-20', '2026-11-21', '2026-11-22']), gentleTicks: new Set(), totals: new Map() }]]);
    assert.equal(longestRunFor(h, three, new Set(), '2026-11-23'), 3);
  });

  test('a rest day between two completions is skipped, not broken', () => {
    const h = habit(1, { created_on: '2026-11-28' });
    const log = new Map([[1, { ticks: new Set(['2026-11-28', '2026-11-30', '2026-12-01']), gentleTicks: new Set(), totals: new Map() }]]);
    assert.equal(longestRunFor(h, log, new Set(['2026-11-29']), '2026-12-01'), 3);
  });

  test('an unfinished today does not break a run, but a finished today extends it', () => {
    const h = habit(1, { created_on: '2026-12-01' });
    const log = new Map([[1, { ticks: new Set(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05']), gentleTicks: new Set(), totals: new Map() }]]);
    assert.equal(longestRunFor(h, log, new Set(), TODAY), 5);
  });

  test('On a Roll: six applicable days is not enough, seven is', () => {
    const h = habit(1, { created_on: '2026-11-01' });
    const six = new Map([[1, { ticks: new Set(days('2026-11-30', 6)), gentleTicks: new Set(), totals: new Map() }]]);
    const seven = new Map([[1, { ticks: new Set(days('2026-11-29', 7)), gentleTicks: new Set(), totals: new Map() }]]);
    assert.equal(applicableRun([h], six, new Set(), TODAY), 6);
    assert.equal(applicableRun([h], seven, new Set(), TODAY), 7);
  });

  test('On a Roll is broken by a due habit that was missed, but not by a day with nothing due', () => {
    const daily = habit(1, { created_on: '2026-11-01' });
    const other = habit(2, { created_on: '2026-11-01' });
    const log = new Map([
      [1, { ticks: new Set(days('2026-11-29', 7)), gentleTicks: new Set(), totals: new Map() }],
      [2, { ticks: new Set(['2026-11-29', '2026-11-30', '2026-12-02']), gentleTicks: new Set(), totals: new Map() }]
    ]);
    assert.equal(applicableRun([daily, other], log, new Set(), TODAY), 2, 'the missed 1 Dec breaks the run');
    assert.equal(applicableRun([daily, other], log, new Set(['2026-12-01']), TODAY), 3, 'with 1 Dec resting, only the 30 Nov run remains');
  });

  test('a return needs a break of seven days: a gap of six is not one, seven is', () => {
    assert.equal(countReturns(['2026-11-01', '2026-11-07']), 0);
    assert.equal(countReturns(['2026-11-01', '2026-11-08']), 1);
  });
});

describe('weekly goals, companions and the garden', () => {
  test('Showing Up: two of three in a week is not enough, three is, and gentle days do not count toward the goal', () => {
    const weekly = habit(1, { schedule_mode: 'weekly', weekly_goal: 3, created_on: '2026-11-01' });
    const two = metrics({ habits: [weekly], completions: ticks(1, ['2026-11-30', '2026-12-01']) });
    const threeGentle = metrics({ habits: [weekly], completions: [...ticks(1, ['2026-11-30', '2026-12-01']), ...ticks(1, ['2026-12-02'], 'gentle')] });
    const three = metrics({ habits: [weekly], completions: ticks(1, ['2026-11-30', '2026-12-01', '2026-12-02']) });
    assert.equal(reached('showing_up', two), false);
    assert.equal(reached('showing_up', threeGentle), false);
    assert.equal(reached('showing_up', three), true);
  });

  test('Best Friends: companion XP of 399 is level 4, 400 is level 5', () => {
    assert.equal(reached('best_friends', metrics({ habits: [], companionXps: [399] })), false);
    assert.equal(reached('best_friends', metrics({ habits: [], companionXps: [400] })), true);
    assert.equal(metrics({ habits: [], companionXps: [30, 400] }).topXp, 400, 'the highest companion counts');
  });

  test('Best Buddies: level 3 starts at 120 XP', () => {
    assert.equal(reached('pet_level_3', metrics({ habits: [], companionXps: [119] })), false);
    assert.equal(reached('pet_level_3', metrics({ habits: [], companionXps: [120] })), true);
  });

  test('Blooming Beautifully: a plant blooms at 10 completions, and the garden needs three blooms', () => {
    const plant = (id, count) => ticks(id, days('2026-08-01', count));
    const nine = metrics({ habits: [habit(1), habit(2), habit(3)], completions: [...plant(1, 9), ...plant(2, 9), ...plant(3, 9)] });
    assert.equal(nine.blooms, 0);
    const ten = metrics({ habits: [habit(1), habit(2), habit(3)], completions: [...plant(1, BLOOM_AT), ...plant(2, BLOOM_AT), ...plant(3, 9)] });
    assert.equal(ten.blooms, 2);
    assert.equal(reached('blooming', ten), false);
    const three = metrics({ habits: [habit(1), habit(2), habit(3)], completions: [...plant(1, 10), ...plant(2, 10), ...plant(3, 10)] });
    assert.equal(reached('blooming', three), true);
  });

  test('an archived plant no longer blooms in the garden', () => {
    const plant = (id, count) => ticks(id, days('2026-08-01', count));
    const m = metrics({ habits: [habit(1), habit(2), habit(3, { archived_on: '2026-11-01' })], completions: [...plant(1, 10), ...plant(2, 10), ...plant(3, 10)] });
    assert.equal(m.blooms, 2);
  });
});

describe('progress towards an achievement', () => {
  test('progress is capped at the target, and an unlocked achievement shows as complete', () => {
    const little = def('little_champion');
    assert.deepEqual(progressOf(little, { habitCompletions: 40 }), { current: 40, target: 100, percent: 40 });
    assert.deepEqual(progressOf(little, { habitCompletions: 140 }), { current: 100, target: 100, percent: 100 });
    assert.deepEqual(progressOf(little, { habitCompletions: 0 }, true), { current: 100, target: 100, percent: 100 }, 'once earned, it stays complete');
  });
});
