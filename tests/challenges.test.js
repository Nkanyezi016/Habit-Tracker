// Challenges: eligibility, real progress and reward targets, checked against controlled windows. Rest days and
// pauses are not counted against anyone, and the target is capped at the scheduled days the window really has.
// Window used throughout: Tuesday 1 December to Monday 7 December 2026 (seven days).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { CHALLENGES, eligibility, challengeProgress, scheduledDays } from '../server/challenges.js';
import { buildLog } from '../server/stats.js';
import { addDays } from '../server/dates.js';

const JOINED = '2026-12-01';
const ENDS = '2026-12-07';
const challenge = (key) => CHALLENGES.find((item) => item.key === key);
const habit = (id, extra = {}) => ({ id, kind: 'habit', name: `Habit ${id}`, category: 'health', created_on: '2026-10-01', archived_on: null, pauses: [], versions: [], emoji: '🌿', ...extra });
const doneDays = (habitId, list) => list.map((day) => ({ habit_id: habitId, day, mode: 'standard' }));
const days = (from, count) => Array.from({ length: count }, (_, i) => addDays(from, i));
const progress = (key, linked, completions, today, rest = new Set()) => challengeProgress({
  challenge: challenge(key), joinedOn: JOINED, endsOn: ENDS, linked, log: buildLog(completions, []), rest, today
});

describe('catalogue', () => {
  test('the six challenges and their windows are as specified', () => {
    const shape = Object.fromEntries(CHALLENGES.map((item) => [item.key, [item.days, item.target]]));
    assert.deepEqual(shape, {
      'hydration-7': [7, 5], 'reading-14': [14, 10], 'mindfulness-7': [7, 5], 'self-care-7': [7, 5], 'digital-detox-7': [7, 5], 'growth-30': [30, 20]
    });
  });
});

describe('eligibility', () => {
  test('hydration needs a daily habit in health', () => {
    assert.equal(eligibility(challenge('hydration-7'), [habit(1, { category: 'learning' })], new Set(), TODAY_NEXT()).eligible, false);
    assert.equal(eligibility(challenge('hydration-7'), [habit(1, { category: 'health' })], new Set(), TODAY_NEXT()).eligible, true);
  });

  test('the thirty-day journey needs two categories, not one', () => {
    const g = challenge('growth-30');
    assert.equal(eligibility(g, [habit(1), habit(2)], new Set(), TODAY_NEXT()).eligible, false);
    assert.equal(eligibility(g, [habit(1), habit(2, { category: 'learning' })], new Set(), TODAY_NEXT()).eligible, true);
  });

  test('a habit due only once in the next window is too few days for a five-day target', () => {
    const sundayOnly = habit(1, { schedule_mask: 1 << 6 });
    const result = eligibility(challenge('hydration-7'), [sundayOnly], new Set(), '2026-12-06');
    assert.equal(result.eligible, false);
    assert.match(result.reason, /too few scheduled days/);
  });

  test('archived and activity items do not fit', () => {
    assert.equal(eligibility(challenge('hydration-7'), [habit(1, { archived_on: '2026-11-01' })], new Set(), TODAY_NEXT()).eligible, false);
    assert.equal(eligibility(challenge('hydration-7'), [habit(1, { kind: 'activity' })], new Set(), TODAY_NEXT()).eligible, false);
  });
});

function TODAY_NEXT() { return '2026-12-06'; }

describe('progress and the target', () => {
  test('five done days of seven completes the seven-day challenge; four does not', () => {
    const h = habit(1);
    const five = progress('hydration-7', [h], doneDays(1, days(JOINED, 5)), ENDS);
    const four = progress('hydration-7', [h], doneDays(1, days(JOINED, 4)), ENDS);
    assert.equal(five.done, 5);
    assert.equal(five.target, 5);
    assert.equal(five.completed, true);
    assert.equal(four.completed, false);
  });

  test('a rest day in the window is not a missed day: target stays five and the rest day is not counted', () => {
    const h = habit(1);
    const rest = new Set(['2026-12-03']);
    const p = progress('hydration-7', [h], doneDays(1, ['2026-12-01', '2026-12-02', '2026-12-04', '2026-12-05', '2026-12-06']), ENDS, rest);
    assert.equal(p.opportunities, 6);
    assert.equal(p.target, 5);
    assert.equal(p.completed, true);
  });

  test('a pause in the window is not due, so it is not an opportunity', () => {
    const h = habit(1, { pauses: [{ start_day: '2026-12-03', end_day: '2026-12-05' }] });
    const p = progress('hydration-7', [h], doneDays(1, ['2026-12-01', '2026-12-02', '2026-12-05', '2026-12-06', '2026-12-07']), ENDS);
    assert.equal(p.opportunities, 5);
    assert.equal(p.completed, true);
  });

  test('the target is capped at the scheduled days the window has, so a sparse habit can still finish', () => {
    const threeDays = habit(1, { schedule_mask: (1 << 0) | (1 << 2) | (1 << 4) }); // Mon, Wed, Fri
    const p = progress('hydration-7', [threeDays], doneDays(1, ['2026-12-02', '2026-12-04', '2026-12-07']), ENDS);
    assert.equal(p.opportunities, 3, 'Wed 2 Dec, Fri 4 Dec and Mon 7 Dec');
    assert.equal(p.target, 3);
    assert.equal(p.completed, true);
  });

  test('completions after today are not counted yet', () => {
    const h = habit(1);
    const p = progress('hydration-7', [h], doneDays(1, days(JOINED, 5)), '2026-12-03');
    assert.equal(p.done, 3);
    assert.equal(p.completed, false);
  });

  test('a completion on any linked habit counts for the day', () => {
    const a = habit(1);
    const b = habit(2, { category: 'health' });
    const p = progress('hydration-7', [a, b], [...doneDays(1, ['2026-12-01']), ...doneDays(2, ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05'])], ENDS);
    assert.equal(p.done, 5);
    assert.equal(p.completed, true);
  });

  test('the thirty-day target is twenty days, capped by the window', () => {
    const h = habit(1);
    const window30 = { challenge: challenge('growth-30'), joinedOn: '2026-12-01', endsOn: '2026-12-30', linked: [h], log: buildLog(doneDays(1, days('2026-12-01', 19)), []), rest: new Set(), today: '2026-12-20' };
    const p = challengeProgress(window30);
    assert.equal(p.target, 20);
    assert.equal(p.completed, false);
    assert.equal(challengeProgress({ ...window30, log: buildLog(doneDays(1, days('2026-12-01', 20)), []) }).completed, true);
  });
});

describe('scheduled days', () => {
  test('counts days in the window on which a linked habit is due', () => {
    assert.equal(scheduledDays([habit(1)], JOINED, ENDS, new Set()), 7);
    assert.equal(scheduledDays([habit(1)], JOINED, ENDS, new Set(['2026-12-01'])), 6);
  });
});
