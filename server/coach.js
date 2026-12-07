// The Growth Coach: rule-based, explainable, and run on the person's own history. No language model is used.
// Every suggestion says what it noticed (the pattern), the numbers behind it (the supporting data), why it matters
// (the explanation) and one change it could make (the suggested action). Nothing is changed unless the person accepts.
import { buildLog } from './stats.js';
import { addDays } from './dates.js';
import { computeGrowth } from './growth.js';

export const WINDOW_DAYS = 28;      // how far back the coach looks
export const MIN_TOTAL = 14;        // opportunities needed across the whole window before any personal claim
export const MIN_HABIT = 7;         // opportunities a single habit needs before a rule can judge it
export const SNOOZE_DAYS = 7;
export const MAX_VISIBLE = 4;
export const TIME_GAP = 0.2;        // a 20-point gap between time-of-day groups is worth mentioning

const RULE_ORDER = ['obstacles', 'low', 'declining', 'time', 'target', 'gentle', 'comeback', 'high', 'improving'];

const pct = (rate) => Math.round(rate * 100);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function median(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

// Totals recorded for a habit inside the window, for the target rules.
function totalsIn(log, habitId, from, to) {
  const entry = log.get(habitId);
  if (!entry) return [];
  return [...entry.totals.entries()].filter(([day]) => day >= from && day <= to).map(([, total]) => total);
}

const TIME_LABEL = { morning: 'morning', afternoon: 'afternoon', evening: 'evening', anytime: 'any-time' };

// Builds every rule's suggestion for the window. Returns them before decisions are applied.
export function suggestions({ habits, completions = [], progress = [], rest = new Set(), today, prefs = {} }) {
  const from = addDays(today, -WINDOW_DAYS);
  const to = addDays(today, -1);
  const log = buildLog(completions, progress);
  const growth = computeGrowth({ habits, completions, progress, rest, today, from, to });
  const windowOpps = growth.overview.opportunities;
  const out = [];
  if (windowOpps < MIN_TOTAL) return { growth, items: [], windowOpps };
  const byId = new Map(habits.map((habit) => [habit.id, habit]));
  const windowLabel = `${WINDOW_DAYS} days`;

  for (const entry of growth.perHabit) {
    const habit = byId.get(entry.habitId);
    if (!habit) continue;
    const measured = entry.targetProgress !== null;
    const enough = entry.opps >= MIN_HABIT && entry.rate !== null;
    const data = { done: entry.done, opps: entry.opps, rate: entry.rate === null ? null : pct(entry.rate), window: windowLabel };
    const current = habit.versions.length ? habit.versions[habit.versions.length - 1] : null;
    const dailyNow = !current || current.schedule_mode === 'weekdays' || current.schedule_mode === 'interval';

    // Low completion: a daily habit done on fewer than 40% of its days. Suggest a lighter weekly goal.
    if (enough && entry.rate < 0.4 && dailyNow && !measured) {
      const weekly = clamp(Math.round(entry.rate * 7), 2, 5);
      out.push({
        key: `low:${habit.id}`, rule: 'low', habitId: habit.id,
        pattern: `You completed ${habit.name} on ${entry.done} of your last ${entry.opps} scheduled days.`,
        data,
        explanation: 'When a habit is hard to keep daily, a smaller weekly goal you can meet often usually does more for the streak than a daily one you keep missing.',
        action: { type: 'schedule', label: `Try ${weekly} days a week`, proposal: { scheduleMode: 'weekly', weeklyGoal: weekly },
          editable: { weeklyGoal: { min: 1, max: 7, value: weekly } } }
      });
    }

    // Declining: the last 14 days are at least 15 points below the 14 before them.
    if (enough && entry.trend === 'declining' && !out.some((item) => item.habitId === habit.id)) {
      out.push({
        key: `declining:${habit.id}`, rule: 'declining', habitId: habit.id,
        pattern: `${habit.name} has slipped: ${pct(entry.last14 ?? 0)}% in the last 14 days, against ${pct(entry.previous14 ?? 0)}% in the 14 before.`,
        data: { ...data, last14: pct(entry.last14 ?? 0), previous14: pct(entry.previous14 ?? 0) },
        explanation: 'A dip after a good run is common and usually means the habit has become too big for the current week. A lighter goal lets the habit recover without starting over.',
        action: { type: 'schedule', label: 'Make it lighter for a while', proposal: { scheduleMode: 'weekly', weeklyGoal: clamp(Math.round((entry.last14 ?? 0.3) * 7), 2, 5) },
          editable: { weeklyGoal: { min: 1, max: 7, value: clamp(Math.round((entry.last14 ?? 0.3) * 7), 2, 5) } } }
      });
    }

    // Repeated difficulty with a number: the average progress towards the target is below half.
    if (measured && entry.opps >= MIN_HABIT && entry.targetProgress < 0.5 && current?.target_value != null) {
      const totals = totalsIn(log, habit.id, from, to);
      const typical = median(totals) ?? current.target_value / 2;
      const suggested = Math.max(1, Math.round(typical * 0.75));
      out.push({
        key: `target:${habit.id}`, rule: 'target', habitId: habit.id,
        pattern: `${habit.name} usually reaches about ${pct(entry.targetProgress)}% of its target of ${current.target_value}${current.unit ? ` ${current.unit}` : ''}.`,
        data: { ...data, targetProgress: pct(entry.targetProgress), target: current.target_value, typical: Math.round(typical * 10) / 10 },
        explanation: 'When a number is out of reach most days, the target stops being motivating. A target closer to what you already do gives you a win to build on.',
        action: { type: 'target', label: `Aim for ${suggested}${current.unit ? ` ${current.unit}` : ''}`, proposal: { targetValue: suggested },
          editable: { targetValue: { min: 1, max: 100000, value: suggested } } }
      });
    }

    // High consistency: done on 90% or more of at least 14 days. Offer a slightly bigger goal for measured habits.
    if (enough && entry.opps >= 14 && entry.rate >= 0.9) {
      const action = measured && current?.target_value != null
        ? { type: 'target', label: `Try ${Math.round(current.target_value * 1.25 * 10) / 10}${current.unit ? ` ${current.unit}` : ''}`,
          proposal: { targetValue: Math.round(current.target_value * 1.25 * 10) / 10 },
          editable: { targetValue: { min: 1, max: 100000, value: Math.round(current.target_value * 1.25 * 10) / 10 } } }
        : { type: 'none', label: 'Keep going' };
      out.push({
        key: `high:${habit.id}`, rule: 'high', habitId: habit.id,
        pattern: `You completed ${habit.name} on ${entry.done} of your last ${entry.opps} scheduled days.`,
        data,
        explanation: 'Consistency this high means the habit is settled. Only a small step up is worth trying, and only if you want it.',
        action
      });
    }

    // Improving: worth noticing, nothing to change.
    if (enough && entry.trend === 'improving') {
      out.push({
        key: `improving:${habit.id}`, rule: 'improving', habitId: habit.id,
        pattern: `${habit.name} is improving: ${pct(entry.last14 ?? 0)}% in the last 14 days, up from ${pct(entry.previous14 ?? 0)}%.`,
        data: { ...data, last14: pct(entry.last14 ?? 0), previous14: pct(entry.previous14 ?? 0) },
        explanation: 'Your recent days are stronger than the ones before. Noticing a turn like this helps it last.',
        action: { type: 'none', label: 'Thanks' }
      });
    }

    // A recent return after a long gap.
    const recent = entry.comebacks.filter((back) => back.day > addDays(today, -14));
    if (recent.length) {
      out.push({
        key: `comeback:${habit.id}`, rule: 'comeback', habitId: habit.id,
        pattern: `You came back to ${habit.name} after ${recent[recent.length - 1].gapDays} days away.`,
        data: { gapDays: recent[recent.length - 1].gapDays, back: recent[recent.length - 1].day },
        explanation: 'Returning after a break is one of the hardest things to do. Starting small again is the most reliable way to keep going.',
        action: { type: 'none', label: 'Welcome back' }
      });
    }
  }

  // Time of day: a clear gap between the best and the weakest time-of-day group.
  const buckets = growth.timeOfDay.filter((entry) => ['morning', 'afternoon', 'evening'].includes(entry.bucket) && entry.opps >= 14);
  if (buckets.length >= 2) {
    const sorted = [...buckets].sort((a, b) => b.rate - a.rate);
    const strong = sorted[0];
    const weak = sorted[sorted.length - 1];
    if (strong.rate - weak.rate >= TIME_GAP) {
      const candidate = growth.perHabit
        .filter((entry) => (byId.get(entry.habitId)?.time_of_day || 'anytime') === weak.bucket && entry.opps >= MIN_HABIT && entry.rate !== null)
        .sort((a, b) => a.rate - b.rate)[0];
      out.push({
        key: `time:${candidate?.habitId ?? weak.bucket}`, rule: 'time', habitId: candidate?.habitId ?? null,
        pattern: `You completed your ${TIME_LABEL[strong.bucket]} habits more consistently than your ${TIME_LABEL[weak.bucket]} habits: ${pct(strong.rate)}% against ${pct(weak.rate)}%.`,
        data: { strongBucket: strong.bucket, strongRate: pct(strong.rate), weakBucket: weak.bucket, weakRate: pct(weak.rate), opps: weak.opps },
        explanation: 'Habits tend to stick better when they sit next to something that already happens every day. This is a comparison of your own days, not a proof that the time causes the difference.',
        action: candidate
          ? { type: 'experiment', kind: 'time', label: `Try ${candidate.name} in the ${TIME_LABEL[strong.bucket]}`, proposal: { timeOfDay: strong.bucket }, habitName: candidate.name }
          : { type: 'none', label: 'Noted' }
      });
    }
  }

  // Gentle Mode: most completions are gentle.
  const gentleTotal = growth.levels.standard + growth.levels.gentle;
  if (gentleTotal >= 7 && growth.levels.gentle / gentleTotal >= 0.5) {
    out.push({
      key: 'gentle:all', rule: 'gentle', habitId: null,
      pattern: `${pct(growth.levels.gentle / gentleTotal)}% of your completions in the last ${WINDOW_DAYS} days were gentle.`,
      data: { gentle: growth.levels.gentle, standard: growth.levels.standard },
      explanation: 'Gentle completions count, and they are a good way to keep a habit alive on hard days. If most of them are gentle now, the standard goal may be too big for this season.',
      action: { type: 'review', label: 'Review my goals', href: 'settings.html#sec-habits' }
    });
  }

  // Obstacles: habits the person marked as hard, and that they struggle with.
  const hard = growth.perHabit.filter((entry) => byId.get(entry.habitId)?.difficulty === 'hard' && entry.opps >= MIN_HABIT && entry.rate !== null && entry.rate < 0.5);
  if (hard.length >= 2) {
    out.push({
      key: 'obstacles:all', rule: 'obstacles', habitId: null,
      pattern: `You marked ${hard.length} habits as hard, and you completed them on under half of their days.`,
      data: { habits: hard.map((entry) => entry.name), obstacles: prefs.obstacles || [] },
      explanation: 'Habits marked hard that also go undone are a sign the plan is ahead of the day. Reviewing the time and obstacles you named in setup can help choose the next step.',
      action: { type: 'review', label: 'Review my habit preferences', href: 'settings.html#sec-habits' }
    });
  }

  out.sort((a, b) => RULE_ORDER.indexOf(a.rule) - RULE_ORDER.indexOf(b.rule));
  return { growth, items: out, windowOpps };
}

// Shows what is left after decisions: accepted, customised and dismissed items stay hidden, snoozed ones wait.
export function visibleInsights(items, decided, today) {
  return items.filter((item) => {
    const state = decided.get(item.key);
    if (!state) return true;
    if (state.status === 'snoozed') return state.until !== null && state.until <= today;
    return false;
  });
}

export const GENERAL_SUGGESTIONS = [
  { key: 'general:smallest', pattern: 'Start with the smallest version of one habit.', explanation: 'A two-minute version that you can do on a bad day keeps the streak alive.', action: { type: 'none', label: 'Got it' } },
  { key: 'general:same-time', pattern: 'Tie a habit to something you already do.', explanation: 'Doing a habit straight after a routine you already have is easier to remember than a fixed clock time.', action: { type: 'none', label: 'Got it' } },
  { key: 'general:review', pattern: 'Look at your week, not your day.', explanation: 'One missed day rarely matters. Patterns across a week are what the coach learns from, so keep ticking and check back.', action: { type: 'none', label: 'Got it' } }
];

// Experiment results: the 14 days before a start against the days since. A comparison, never a cause.
export function experimentResult({ habits, completions = [], progress = [], rest = new Set(), today, habitId, startedOn, endsOn }) {
  const beforeFrom = addDays(startedOn, -14);
  const beforeTo = addDays(startedOn, -1);
  const trialTo = endsOn < addDays(today, -1) ? endsOn : addDays(today, -1);
  const before = computeGrowth({ habits: habits.filter((habit) => habit.id === habitId), completions, progress, rest, today, from: beforeFrom, to: beforeTo }).overview;
  const trial = computeGrowth({ habits: habits.filter((habit) => habit.id === habitId), completions, progress, rest, today, from: startedOn, to: trialTo < startedOn ? startedOn : trialTo }).overview;
  const enough = trial.opportunities >= 5 && before.opportunities >= 5;
  return {
    before: { done: before.completed, opps: before.opportunities, rate: before.rate === null ? null : pct(before.rate) },
    trial: { done: trial.completed, opps: trial.opportunities, rate: trial.rate === null ? null : pct(trial.rate) },
    pointChange: enough && before.rate !== null && trial.rate !== null ? Math.round((trial.rate - before.rate) * 1000) / 10 : null,
    enough,
    note: enough
      ? 'This compares two periods of your own history. Other things may have changed as well, so it does not show that the change caused the difference.'
      : 'Not enough days yet. Keep going for at least five scheduled days in each period.'
  };
}
