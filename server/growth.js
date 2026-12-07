// My Growth: statistics over a person's real history. Pure functions over loaded data, so every number can be
// checked against a controlled dataset. Nothing here touches the database or infers causes.
//
// Definitions (also shown to the person on the page):
//   Opportunity   a day a daily habit was due: active, not paused, not a rest day, and on its schedule.
//                 Weekly and monthly goals are counted per period (see weeklyGoals), not per day.
//   Completed     an opportunity with a completion at the level being counted (any, standard or gentle).
//   Rate          completed / opportunities. Null when there are no opportunities (never a division by zero).
//   Today         not counted as an opportunity until the day is over, so a morning does not look like a miss.
//   Percent change     (this - before) / before, shown only when `before` is above zero.
//   Percentage points  this - before, for rates. Always labelled as points, never as percent.
//   Momentum      the completion rate over the last 7 days minus the rate over the 7 days before them, in
//                 percentage points. It is one transparent difference, not a score.
import { buildLog, configOn, isEligible, isScheduled, isPeriodHabit, levelOn } from './stats.js';
import { addDays, diffDays, mondayOf, maxDay, minDay, weekdayIndex } from './dates.js';

export const MIN_OPPORTUNITIES = 10;      // below this, the page says there is not enough history yet
export const IMPROVING_POINTS = 15;       // a habit moves by this many points to count as improving or declining
export const MIN_WINDOW_OPPORTUNITIES = 4; // per 14-day window, for the per-habit trend
export const MIN_BUCKET = 4;              // weekdays and time buckets need this many opportunities to be ranked

const pct = (value) => (value === null || value === undefined ? null : Math.round(value * 1000) / 10);
const rateOf = (done, opps) => (opps > 0 ? done / opps : null);

export const TIME_BUCKETS = ['morning', 'afternoon', 'evening', 'anytime'];
export const WEEKDAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

// Each opportunity: { habit, day, done, level }. `type` decides what counts as done: 'all', 'standard' or 'gentle'.
export function opportunitiesFor(habit, log, rest, today, from, to) {
  const out = [];
  const entry = log.get(habit.id);
  const end = minDay(to, addDays(today, -1));
  const start = maxDay(from, habit.created_on);
  if (habit.kind !== 'habit') return out;
  for (let day = start; day <= end; day = addDays(day, 1)) {
    if (!isEligible(habit, day, rest) || !isScheduled(habit, day)) continue;
    const level = levelOn(habit, entry, day, today);
    out.push({ habit, day, level, done: Boolean(level), cfg: configOn(habit, day) });
  }
  return out;
}

function doneUnder(item, type) {
  if (type === 'standard') return item.level === 'standard';
  if (type === 'gentle') return item.level === 'gentle';
  return item.done;
}

// Filters: habit id, category, date range and completion type.
export function selectHabits(habits, filters = {}) {
  return habits.filter((habit) => habit.kind === 'habit'
    && (!filters.habitId || habit.id === filters.habitId)
    && (!filters.category || habit.category === filters.category));
}

export function summarise(items, type = 'all') {
  const opps = items.length;
  const done = items.filter((item) => doneUnder(item, type)).length;
  return { done, opps, rate: rateOf(done, opps) };
}

// The longest run of consecutive completed opportunities, in order.
export function longestRun(items, type = 'all') {
  let best = 0;
  let run = 0;
  for (const item of items) {
    if (doneUnder(item, type)) { run += 1; best = Math.max(best, run); } else run = 0;
  }
  return best;
}

// The current run: completed opportunities counting back from the newest one.
export function currentRun(items, type = 'all') {
  let run = 0;
  for (let index = items.length - 1; index >= 0; index -= 1) {
    if (doneUnder(items[index], type)) run += 1; else break;
  }
  return run;
}

function groupBy(items, keyOf) {
  const map = new Map();
  for (const item of items) {
    const key = keyOf(item);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(item);
  }
  return map;
}

// Average progress towards a measurable target over the opportunities that have one. Null if none do.
export function targetProgress(items) {
  const measured = items.filter((item) => item.cfg.target_value != null && item.cfg.habit_type && item.cfg.habit_type !== 'boolean');
  if (measured.length === 0) return null;
  const values = measured.map((item) => {
    const target = item.cfg.target_value;
    const amount = item.total ?? 0;
    if (item.cfg.habit_type === 'reduction') {
      if (amount <= target) return 1;
      return amount > 0 ? target / amount : 1;
    }
    return target > 0 ? Math.min(amount / target, 1) : 1;
  });
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

// Attach each opportunity's measured total for a day, for the target progress.
function withTotals(items, log) {
  return items.map((item) => {
    const entry = log.get(item.habit.id);
    const total = entry?.totals?.get(item.day);
    return total === undefined ? item : { ...item, total };
  });
}

// Completed days in order, with the gap since the last one, for comeback milestones.
export function comebacks(items) {
  const found = [];
  let previous = null;
  for (const item of items) {
    if (!item.done) continue;
    if (previous && diffDays(previous, item.day) >= 7) found.push({ day: item.day, gapDays: diffDays(previous, item.day) });
    previous = item.day;
  }
  return found;
}

function windowRate(items, from, to, type = 'all') {
  const inside = items.filter((item) => item.day >= from && item.day <= to);
  return { ...summarise(inside, type), enough: inside.length >= MIN_WINDOW_OPPORTUNITIES };
}

export function computeGrowth({ habits, completions = [], progress = [], rest = new Set(), today, from, to, filters = {}, events = [] }) {
  const log = buildLog(completions, progress);
  const type = filters.type || 'all';
  const rangeFrom = from || addDays(today, -89);
  const rangeTo = to || today;

  const selected = selectHabits(habits, filters);
  let all = [];
  for (const habit of selected) {
    const items = withTotals(opportunitiesFor(habit, log, rest, today, rangeFrom, rangeTo), log);
    all = all.concat(items);
  }
  const rangeItems = all;
  const overall = summarise(rangeItems, type);

  // Per-day trend and the calendar behind the heatmap.
  const byDay = groupBy(rangeItems, (item) => item.day);
  const daily = [...byDay.keys()].sort().map((day) => ({ day, ...summarise(byDay.get(day), type) }));

  // Weekly and monthly consistency.
  const byWeek = groupBy(rangeItems, (item) => mondayOf(item.day));
  const weekly = [...byWeek.keys()].sort().map((start) => ({ start, ...summarise(byWeek.get(start), type) }));
  const byMonth = groupBy(rangeItems, (item) => item.day.slice(0, 7));
  const monthly = [...byMonth.keys()].sort().map((month) => ({ month, ...summarise(byMonth.get(month), type) }));

  // Rolling seven-day consistency, ending on each day that has opportunities.
  const rolling = daily.map((entry) => {
    const window = rangeItems.filter((item) => item.day <= entry.day && item.day > addDays(entry.day, -7));
    return { day: entry.day, ...summarise(window, type) };
  });

  // Per habit.
  const perHabit = selected.map((habit) => {
    const items = withTotals(opportunitiesFor(habit, log, rest, today, rangeFrom, rangeTo), log);
    const counted = summarise(items, type);
    const standard = items.filter((item) => item.level === 'standard').length;
    const gentle = items.filter((item) => item.level === 'gentle').length;
    const last14 = windowRate(items, addDays(today, -14), addDays(today, -1), type);
    const prev14 = windowRate(items, addDays(today, -28), addDays(today, -15), type);
    let trend = null;
    if (last14.enough && prev14.enough) {
      const change = Math.round((last14.rate - prev14.rate) * 1000) / 10;
      trend = change >= IMPROVING_POINTS ? 'improving' : change <= -IMPROVING_POINTS ? 'declining' : 'steady';
      return {
        habitId: habit.id, name: habit.name, category: habit.category, timeOfDay: habit.time_of_day,
        done: counted.done, opps: counted.opps, rate: counted.rate, standard, gentle,
        longestRun: longestRun(items, type), currentRun: currentRun(items, type),
        targetProgress: targetProgress(items), trend, trendChangePoints: change,
        last14: last14.rate, previous14: prev14.rate, comebacks: comebacks(items)
      };
    }
    return {
      habitId: habit.id, name: habit.name, category: habit.category, timeOfDay: habit.time_of_day,
      done: counted.done, opps: counted.opps, rate: counted.rate, standard, gentle,
      longestRun: longestRun(items, type), currentRun: currentRun(items, type),
      targetProgress: targetProgress(items), trend: null, trendChangePoints: null,
      last14: last14.rate, previous14: prev14.rate, comebacks: comebacks(items)
    };
  });

  // Categories and time of day.
  const categories = [...groupBy(rangeItems, (item) => item.habit.category).entries()]
    .map(([category, items]) => ({ category, ...summarise(items, type) }))
    .sort((a, b) => a.category.localeCompare(b.category));
  const timeOfDay = TIME_BUCKETS.map((bucket) => {
    const items = rangeItems.filter((item) => (item.habit.time_of_day || 'anytime') === bucket);
    return { bucket, ...summarise(items, type) };
  });

  // Weekday consistency and the weekdays that stand out.
  const weekdays = WEEKDAY_NAMES.map((name, index) => {
    const items = rangeItems.filter((item) => weekdayIndex(item.day) === index);
    return { name, index, ...summarise(items, type), ranked: items.length >= MIN_BUCKET };
  });

  // Standard and gentle completions, from every completion in range (not filtered by type).
  const levelTotals = { standard: 0, gentle: 0 };
  for (const item of rangeItems) {
    if (item.level === 'standard') levelTotals.standard += 1;
    else if (item.level === 'gentle') levelTotals.gentle += 1;
  }

  // Weekly and monthly goals: how many days each period reached its goal.
  const weeklyGoals = [];
  for (const habit of selected.filter((habit) => isPeriodHabit(habit, today))) {
    const entry = log.get(habit.id);
    const cfg = configOn(habit, today);
    const goal = cfg.schedule_mode === 'monthly' ? cfg.monthly_goal : cfg.weekly_goal;
    const weeks = new Map();
    for (const day of (entry?.ticks ?? new Set())) {
      if (day < rangeFrom || day > rangeTo || day > today) continue;
      const key = cfg.schedule_mode === 'monthly' ? day.slice(0, 7) : mondayOf(day);
      weeks.set(key, (weeks.get(key) || 0) + 1);
    }
    const keys = [...weeks.keys()].sort();
    weeklyGoals.push({
      habitId: habit.id, name: habit.name, mode: cfg.schedule_mode, goal,
      periods: keys.map((key) => ({ key, done: weeks.get(key), goal, met: goal ? weeks.get(key) >= goal : null }))
    });
  }

  // Week on week. The two complete weeks before this one are compared.
  const thisWeekStart = mondayOf(today);
  const lastWeekStart = addDays(thisWeekStart, -7);
  const priorWeekStart = addDays(thisWeekStart, -14);
  const lastWeek = windowRate(rangeItemsAll(habits, log, rest, today, priorWeekStart), lastWeekStart, addDays(lastWeekStart, 6), type);
  const priorWeek = windowRate(rangeItemsAll(habits, log, rest, today, priorWeekStart), priorWeekStart, addDays(priorWeekStart, 6), type);
  const weekOnWeek = {
    current: lastWeek.rate, previous: priorWeek.rate, opps: lastWeek.opps, previousOpps: priorWeek.opps,
    pointChange: lastWeek.rate !== null && priorWeek.rate !== null ? Math.round((lastWeek.rate - priorWeek.rate) * 1000) / 10 : null,
    percentChange: lastWeek.rate !== null && priorWeek.rate !== null && priorWeek.rate > 0
      ? Math.round(((lastWeek.rate - priorWeek.rate) / priorWeek.rate) * 1000) / 10 : null
  };

  // Momentum: last 7 days against the 7 before them, in percentage points.
  const momentumItems = rangeItemsAll(habits, log, rest, today, addDays(today, -14));
  const last7 = windowRate(momentumItems, addDays(today, -7), addDays(today, -1), type);
  const prior7 = windowRate(momentumItems, addDays(today, -14), addDays(today, -8), type);
  const momentum = {
    rate: last7.rate, previousRate: prior7.rate, opps: last7.opps, previousOpps: prior7.opps,
    pointChange: last7.rate !== null && prior7.rate !== null ? Math.round((last7.rate - prior7.rate) * 1000) / 10 : null,
    formula: 'Rate over the last 7 days minus the rate over the 7 days before, in percentage points.'
  };

  // Personal bests.
  const bestWeek = weekly.reduce((best, entry) => (!best || entry.done > best.done ? entry : best), null);
  const bestDay = daily.reduce((best, entry) => (!best || entry.done > best.done ? entry : best), null);
  const longestPerHabit = perHabit.reduce((best, entry) => (!best || entry.longestRun > best.longestRun ? entry : best), null);
  const personalBests = [];
  if (longestPerHabit && longestPerHabit.longestRun > 0) personalBests.push({ kind: 'run', habitId: longestPerHabit.habitId, name: longestPerHabit.name, value: longestPerHabit.longestRun });
  if (bestWeek && bestWeek.done > 0) personalBests.push({ kind: 'week', start: bestWeek.start, value: bestWeek.done });
  if (bestDay && bestDay.done > 0) personalBests.push({ kind: 'day', day: bestDay.day, value: bestDay.done });

  // Most consistent and needing attention, ranked only where there is enough history.
  const ranked = perHabit.filter((entry) => entry.opps >= MIN_BUCKET && entry.rate !== null);
  const mostConsistent = [...ranked].sort((a, b) => b.rate - a.rate || b.opps - a.opps).slice(0, 3);
  const attention = [...ranked].filter((entry) => entry.rate < 0.5).sort((a, b) => a.rate - b.rate).slice(0, 3);
  const improving = perHabit.filter((entry) => entry.trend === 'improving');
  const declining = perHabit.filter((entry) => entry.trend === 'declining');

  const targetValues = perHabit.map((entry) => entry.targetProgress).filter((value) => value !== null);
  const averageTargetProgress = targetValues.length ? targetValues.reduce((sum, value) => sum + value, 0) / targetValues.length : null;

  // Timeline: each day with completions, plus comebacks, personal bests and achievements from the event list.
  const timeline = [];
  for (const entry of daily) {
    if (entry.done === 0) continue;
    timeline.push({ kind: 'day', day: entry.day, text: `${entry.done} of ${entry.opps} done`, done: entry.done, opps: entry.opps });
  }
  for (const habit of perHabit) {
    for (const back of habit.comebacks) {
      if (back.day >= rangeFrom && back.day <= rangeTo) {
        timeline.push({ kind: 'comeback', day: back.day, habitId: habit.habitId, text: `Back to ${habit.name} after ${back.gapDays} days` });
      }
    }
  }
  for (const event of events) {
    if (event.day >= rangeFrom && event.day <= rangeTo) timeline.push(event);
  }
  timeline.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));

  return {
    range: { from: rangeFrom, to: rangeTo, today },
    filters: { habitId: filters.habitId ?? null, category: filters.category ?? null, type },
    sufficient: { enough: overall.opps >= MIN_OPPORTUNITIES, opportunities: overall.opps, minimum: MIN_OPPORTUNITIES },
    overview: {
      completed: overall.done, opportunities: overall.opps, rate: overall.rate,
      standard: levelTotals.standard, gentle: levelTotals.gentle,
      longestRun: perHabit.reduce((best, entry) => Math.max(best, entry.longestRun), 0),
      currentRun: perHabit.reduce((best, entry) => Math.max(best, entry.currentRun), 0),
      mostConsistent, attention, personalBests, averageTargetProgress, improving, declining
    },
    trends: { daily, weekly, monthly, rolling },
    perHabit, categories, timeOfDay, weekdays, levels: levelTotals,
    weeklyGoals, weekOnWeek, momentum,
    timeline
  };
}

// Items across all habits (ignoring the range filters) for windows that must not depend on the chosen range.
export function rangeItemsAll(habits, log, rest, today, from) {
  let items = [];
  for (const habit of habits.filter((habit) => habit.kind === 'habit')) {
    items = items.concat(opportunitiesFor(habit, log, rest, today, from, today));
  }
  return items;
}

