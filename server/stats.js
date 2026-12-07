// The calculation engine: streaks, goal progress, pet moods, the daily view and the week/month analysis.
// Days are "YYYY-MM-DD" calendar days (see dates.js). Nothing here touches the database.
//
// Each habit has versions (habit.versions, sorted by effective_from). The version in force on a day decides how
// that day is scheduled and measured, so changing a habit never rewrites its past. Without versions, the
// habit's own columns are used (older data and tests).
//
// Schedules:
//   weekdays  due on the weekdays in schedule_mask (Mon = bit 0). Each due day is an expectation.
//   interval  due every interval_days, counting from the version's effective_from.
//   weekly    weekly_goal flexible days in each Monday-to-Sunday week. Counted per week, never per day.
//   monthly   monthly_goal days in each calendar month. Counted per month.
//
// Habit types decide when a day is done:
//   boolean       ticked.
//   quantitative  the day's total reaches target_value.
//   duration      the day's total (in minutes) reaches target_value.
//   reduction     the day's total stays at or under target_value. A day with nothing logged counts as within the
//                 limit once the day is over; today stays open until it ends.
//
// Expectations exclude days a habit is not active (before it was planted or after it was archived), rest days,
// and paused days. A day that is not due never breaks a streak. An unfinished current day or period never breaks one.
import { daysOfMask } from './schedule.js';
import {
  isDayKey,
  localDayKey,
  addDays,
  diffDays,
  mondayOf,
  monthStart,
  monthEnd,
  weekdayIndex,
  maxDay,
  minDay
} from './dates.js';

export { isDayKey, localDayKey, addDays, diffDays, mondayOf, monthStart, monthEnd };

const EMPTY_LOG = Object.freeze({ ticks: new Set(), gentleTicks: new Set(), totals: new Map() });
const DAILY_MODES = new Set(['weekdays', 'interval']);
const PERIOD_MODES = new Set(['weekly', 'monthly']);
export const HABIT_TYPES = ['boolean', 'quantitative', 'duration', 'reduction'];

const round2 = (value) => Math.round(value * 100) / 100;

export function isActiveOn(habit, day) {
  return habit.created_on <= day && (!habit.archived_on || day < habit.archived_on);
}

// The last day a habit can count, given the archive date.
export function lastActiveDay(habit, limit) {
  return habit.archived_on ? minDay(limit, addDays(habit.archived_on, -1)) : limit;
}

// The configuration in force on `day`.
export function configOn(habit, day) {
  const versions = habit.versions;
  if (!versions || versions.length === 0) {
    return {
      effective_from: habit.created_on,
      schedule_mode: habit.schedule_mode === 'weekly' ? 'weekly' : 'weekdays',
      schedule_mask: habit.schedule_mask ?? 127,
      weekly_goal: habit.weekly_goal ?? 7,
      monthly_goal: null,
      interval_days: null,
      habit_type: 'boolean',
      unit: null,
      target_value: null,
      stretch_value: null
    };
  }
  let chosen = versions[0];
  for (const version of versions) {
    if (version.effective_from <= day) chosen = version;
    else break;
  }
  return chosen;
}

export function isPaused(habit, day) {
  return (habit.pauses || []).some((pause) => pause.start_day <= day && (!pause.end_day || day < pause.end_day));
}

// Can this habit be expected on this day at all? Not before it started, not after it was archived,
// and not on a rest day or during a pause.
export function isEligible(habit, day, rest = new Set()) {
  return isActiveOn(habit, day) && !isPaused(habit, day) && !rest.has(day);
}

// Is the habit due on this day? Only daily-type schedules have due days. Weekly and monthly goals are open every day.
export function isScheduled(habit, day) {
  const cfg = configOn(habit, day);
  if (cfg.schedule_mode === 'weekdays') return Boolean(cfg.schedule_mask & (1 << weekdayIndex(day)));
  if (cfg.schedule_mode === 'interval') {
    const offset = diffDays(cfg.effective_from, day);
    return offset >= 0 && offset % cfg.interval_days === 0;
  }
  return false;
}

export function isPeriodHabit(habit, day) {
  return PERIOD_MODES.has(configOn(habit, day).schedule_mode);
}

// How many daily expectations the habit has on a day (0 or 1). Period goals are counted per period instead.
export function plannedOn(habit, day) {
  return isScheduled(habit, day) ? 1 : 0;
}

export function bitsToDays(mask) {
  const names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  return names.filter((_, index) => mask & (1 << index));
}

// Builds habitId -> { ticks: Set of days, totals: Map of day -> summed progress }.
export function buildLog(completions = [], progress = []) {
  const log = new Map();
  const entry = (habitId) => {
    if (!log.has(habitId)) log.set(habitId, { ticks: new Set(), gentleTicks: new Set(), totals: new Map() });
    return log.get(habitId);
  };
  for (const row of completions) {
    const item = entry(row.habit_id);
    item.ticks.add(row.day);
    if (row.mode === 'gentle') item.gentleTicks.add(row.day);
  }
  for (const row of progress) {
    const item = entry(row.habit_id);
    item.totals.set(row.day, round2((item.totals.get(row.day) || 0) + Number(row.amount)));
  }
  return log;
}

// Accepts a log entry, a plain Set of ticked days (older callers), or nothing.
function asEntry(value) {
  if (!value) return EMPTY_LOG;
  if (value instanceof Set) return { ticks: value, gentleTicks: new Set(), totals: new Map() };
  return value;
}

// Does a day total meet the target? (Boolean habits have no totals.)
// The level a day's total reaches: 'standard' for the full target, 'gentle' for the minimum, otherwise null.
// A reduction limit is the other way round: at or under the limit is standard, at or under the gentle limit is gentle.
export function levelFromTotal(cfg, total) {
  if (cfg.habit_type === 'reduction') {
    if (cfg.target_value != null && total <= cfg.target_value) return 'standard';
    if (cfg.gentle_value != null && total <= cfg.gentle_value) return 'gentle';
    return null;
  }
  if (cfg.habit_type === 'quantitative' || cfg.habit_type === 'duration') {
    if (cfg.target_value != null && total >= cfg.target_value) return 'standard';
    if (cfg.gentle_value != null && total >= cfg.gentle_value) return 'gentle';
  }
  return null;
}

// Does a day total meet the full target? (Boolean habits have no totals.) A gentle total never does.
export function metFromTotal(cfg, total) {
  return levelFromTotal(cfg, total) === 'standard';
}

// Does a day total reach the stretch target? Only meaningful when one is set.
export function stretchFromTotal(cfg, total) {
  if (cfg.stretch_value == null) return false;
  if (cfg.habit_type === 'reduction') return total <= cfg.stretch_value;
  return total >= cfg.stretch_value;
}

// Is the day done for this habit? The one rule every indicator uses.
// The level a day was completed at, or null: 'standard' (the full goal), 'gentle' (the minimum goal) or null.
// Boolean habits: a tick is standard unless it was recorded in gentle form. Measured habits: from the day's total.
// Reduction habits: a past day with nothing logged is within the limit, so it is standard; today stays open.
export function levelOn(habit, value, day, today) {
  const cfg = configOn(habit, day);
  const entry = asEntry(value);
  if (!cfg.habit_type || cfg.habit_type === 'boolean') {
    if (!entry.ticks.has(day)) return null;
    return entry.gentleTicks?.has(day) ? 'gentle' : 'standard';
  }
  if (entry.totals.has(day)) return levelFromTotal(cfg, entry.totals.get(day));
  if (cfg.habit_type === 'reduction' && day < today) return 'standard';
  return null;
}

// Is the day done for this habit? Any completion counts (standard or gentle) unless `full` is set,
// which counts only completions at the full standard goal. This is the one rule every indicator uses.
export function doneOn(habit, value, day, today, { full = false } = {}) {
  const level = levelOn(habit, value, day, today);
  if (!level) return false;
  return full ? level === 'standard' : true;
}

// Longest run of consecutive days in a set.
export function bestRun(days) {
  const sorted = [...days].sort();
  let best = 0;
  let run = 0;
  let previous = null;
  for (const day of sorted) {
    run = previous && diffDays(previous, day) === 1 ? run + 1 : 1;
    best = Math.max(best, run);
    previous = day;
  }
  return best;
}

// The days of a period (a week or a month) that a habit can be expected on, and the goal for it.
// The goal is the configured target, capped at the number of eligible days, so rest days and pauses lower it.
export function periodGoal(habit, kind, anyDay, rest = new Set()) {
  const cfg = configOn(habit, anyDay);
  const start = kind === 'week' ? mondayOf(anyDay) : monthStart(anyDay);
  const end = kind === 'week' ? addDays(start, 6) : monthEnd(anyDay);
  const from = maxDay(start, habit.created_on);
  const to = lastActiveDay(habit, end);
  let eligible = 0;
  for (let day = from; day <= to; day = addDays(day, 1)) {
    if (isEligible(habit, day, rest)) eligible += 1;
  }
  const configured = kind === 'week' ? cfg.weekly_goal : cfg.monthly_goal;
  return { start, end, eligible, goal: eligible > 0 ? Math.min(configured ?? 0, eligible) : 0 };
}

// How many days in a period, up to `upTo`, were done.
function periodDone(habit, entry, start, end, upTo, today, rest, full = false) {
  let done = 0;
  for (let day = start; day <= minDay(end, upTo); day = addDays(day, 1)) {
    if (isEligible(habit, day, rest) && doneOn(habit, entry, day, today, { full })) done += 1;
  }
  return done;
}

// Summary of the week or month containing `day`, counted up to `day`.
export function periodSummary(habit, value, kind, day, today, rest = new Set()) {
  const entry = asEntry(value);
  const { start, end, goal } = periodGoal(habit, kind, day, rest);
  const done = periodDone(habit, entry, start, end, day, today, rest);
  const standardDone = periodDone(habit, entry, start, end, day, today, rest, true);
  return {
    kind,
    start,
    end,
    goal,
    done: Math.min(done, goal),
    standardDone: Math.min(standardDone, goal),
    met: goal > 0 && done >= goal,
    standardMet: goal > 0 && standardDone >= goal,
    over: end < today,
    percent: goal > 0 ? Math.min(100, Math.round((done / goal) * 100)) : 0,
    standardPercent: goal > 0 ? Math.min(100, Math.round((standardDone / goal) * 100)) : 0
  };
}

// Streak for one habit, as of `asOf`. Returns the count and its unit.
//   Daily schedules: consecutive due days that were done. Not-due, rest and paused days are skipped.
//     Today is not a break until it is over. Gentle mode forgives one missed due day.
//   Weekly and monthly goals: consecutive periods that met the goal. The period still open never breaks it.
export function habitStreak(habit, value, { asOf, today, rest = new Set(), gentle = false, full = false }) {
  const entry = asEntry(value);
  const cfg = configOn(habit, asOf);

  if (PERIOD_MODES.has(cfg.schedule_mode)) {
    const kind = cfg.schedule_mode === 'weekly' ? 'week' : 'month';
    let anchor = asOf;
    let count = 0;
    while (anchor >= habit.created_on) {
      const summary = periodSummary(habit, entry, kind, anchor, today, rest);
      const { goal, start } = periodGoal(habit, kind, anchor, rest);
      const done = periodDone(habit, entry, start, summary.end, summary.end, today, rest, full);
      if (goal > 0) {
        if (Math.min(done, goal) >= goal) count += 1;
        else if (summary.over) break;
      }
      anchor = addDays(start, -1);
    }
    return { count, unit: kind === 'week' ? 'weeks' : 'months' };
  }

  let cursor = asOf;
  let count = 0;
  // The full-goal streak is strict: gentle forgiveness only applies to the consistency streak.
  let grace = gentle && !full ? 1 : 0;
  while (cursor >= habit.created_on) {
    if (isEligible(habit, cursor, rest) && isScheduled(habit, cursor)) {
      if (doneOn(habit, entry, cursor, today, { full })) {
        count += 1;
      } else if (cursor < today) {
        if (grace > 0) grace -= 1;
        else break;
      }
    }
    cursor = addDays(cursor, -1);
  }
  return { count, unit: 'days' };
}

// Overall streak: consecutive days on which every due daily habit was done.
// A day with nothing due counts if a weekly or monthly habit was ticked that day, and is skipped otherwise.
// Rest days are skipped. Today is not a break until the day is over.
export function overallStreak(habits, log, { asOf, today, rest = new Set(), gentle = false, full = false }) {
  const candidates = habits.filter((habit) => habit.kind === 'habit');
  if (candidates.length === 0) return 0;
  const earliest = candidates.reduce((min, habit) => (habit.created_on < min ? habit.created_on : min), asOf);

  let cursor = asOf;
  let count = 0;
  let grace = gentle && !full ? 1 : 0;
  while (cursor >= earliest) {
    if (!rest.has(cursor)) {
      const outcome = dayOutcome(candidates, log, cursor, today, rest, full);
      if (outcome === 'met') count += 1;
      else if (outcome === 'open') {
        // Today is still open.
      } else if (outcome === 'missed') {
        if (grace > 0) grace -= 1;
        else break;
      }
    }
    cursor = addDays(cursor, -1);
  }
  return count;
}

// 'met' or 'missed' for the due daily habits on a day; 'open' while today is unfinished;
// 'extra' when nothing was due but a weekly or monthly habit was ticked; 'none' otherwise.
function dayOutcome(candidates, log, day, today, rest, full = false) {
  const active = candidates.filter((habit) => isEligible(habit, day, rest));
  const due = active.filter((habit) => isScheduled(habit, day));
  if (due.length > 0) {
    const allDone = due.every((habit) => doneOn(habit, log.get(habit.id), day, today, { full }));
    if (allDone) return 'met';
    return day >= today ? 'open' : 'missed';
  }
  const periodTick = active.some((habit) => {
    if (!isPeriodHabit(habit, day)) return false;
    const entry = asEntry(log.get(habit.id));
    const ticked = !full && entry.ticks.has(day);
    return ticked || doneOn(habit, entry, day, today, { full });
  });
  return periodTick ? 'met' : 'none';
}

// Longest overall run, using the same rules as overallStreak.
function overallBest(habits, log, today, rest, full = false) {
  const candidates = habits.filter((habit) => habit.kind === 'habit');
  if (candidates.length === 0) return 0;
  const earliest = candidates.reduce((min, habit) => (habit.created_on < min ? habit.created_on : min), today);
  let best = 0;
  let run = 0;
  for (let day = earliest; day <= today; day = addDays(day, 1)) {
    if (rest.has(day)) continue;
    const outcome = dayOutcome(candidates, log, day, today, rest, full);
    if (outcome === 'met') {
      run += 1;
      best = Math.max(best, run);
    } else if (outcome === 'missed') {
      run = 0;
    }
  }
  return best;
}

// Longest streak for one habit, using the same rules as habitStreak.
function habitBest(habit, value, today, rest, full = false) {
  const entry = asEntry(value);
  const cfg = configOn(habit, today);
  if (PERIOD_MODES.has(cfg.schedule_mode)) {
    const kind = cfg.schedule_mode === 'weekly' ? 'week' : 'month';
    let best = 0;
    let run = 0;
    let anchor = habit.created_on;
    while (anchor <= today) {
      const { start, end, goal } = periodGoal(habit, kind, anchor, rest);
      if (goal > 0) {
        const done = periodDone(habit, entry, start, end, end, today, rest, full);
        if (done >= goal) {
          run += 1;
          best = Math.max(best, run);
        } else if (end < today) {
          run = 0;
        }
      }
      anchor = addDays(end, 1);
    }
    return best;
  }
  let best = 0;
  let run = 0;
  const last = lastActiveDay(habit, today);
  for (let day = habit.created_on; day <= last; day = addDays(day, 1)) {
    if (!isEligible(habit, day, rest) || !isScheduled(habit, day)) continue;
    if (doneOn(habit, entry, day, today, { full })) {
      run += 1;
      best = Math.max(best, run);
    } else if (day < today) {
      run = 0;
    }
  }
  return best;
}

// Weekly goal progress for the Monday-to-Sunday week containing `day`, counted up to `day`.
// Daily habits: each due, eligible day is planned; done counts the days that were done.
// Weekly-goal habits: their goal for the week is planned; done is capped at the goal.
export function weekProgress(habits, log, day, rest = new Set(), today = day) {
  let planned = 0;
  let done = 0;
  let standardDone = 0;
  const start = mondayOf(day);
  for (const habit of habits.filter((item) => item.kind === 'habit')) {
    const entry = asEntry(log.get(habit.id));
    if (configOn(habit, day).schedule_mode === 'weekly') {
      const summary = periodSummary(habit, entry, 'week', day, today, rest);
      planned += summary.goal;
      done += summary.done;
      standardDone += summary.standardDone;
      continue;
    }
    for (let d = maxDay(start, habit.created_on); d <= day; d = addDays(d, 1)) {
      if (!isEligible(habit, d, rest) || !isScheduled(habit, d)) continue;
      planned += 1;
      if (doneOn(habit, entry, d, today)) done += 1;
      if (doneOn(habit, entry, d, today, { full: true })) standardDone += 1;
    }
  }
  return {
    planned: round2(planned),
    done,
    standardDone,
    percent: planned > 0 ? Math.min(100, Math.round((done / planned) * 100)) : 0,
    standardPercent: planned > 0 ? Math.min(100, Math.round((standardDone / planned) * 100)) : 0
  };
}

// Monthly goal progress for habits with a monthly goal, for the calendar month containing `day`.
export function monthProgress(habits, log, day, rest = new Set(), today = day) {
  let planned = 0;
  let done = 0;
  let standardDone = 0;
  const parts = [];
  for (const habit of habits.filter((item) => item.kind === 'habit')) {
    if (configOn(habit, day).schedule_mode !== 'monthly') continue;
    const summary = periodSummary(habit, log.get(habit.id), 'month', day, today, rest);
    planned += summary.goal;
    done += summary.done;
    standardDone += summary.standardDone;
    parts.push({ id: habit.id, name: habit.name, ...summary });
  }
  return {
    planned,
    done,
    standardDone,
    percent: planned > 0 ? Math.min(100, Math.round((done / planned) * 100)) : 0,
    standardPercent: planned > 0 ? Math.min(100, Math.round((standardDone / planned) * 100)) : 0,
    habits: parts
  };
}

// Mood for the pets, from the habit stats.
// 60%: today's share of the daily habits that are due today.
// 40%: this week's goal progress (see weekProgress).
// Rest days are left out. happy >= 75%, okay >= 40%, otherwise sad.
export function computeMood(habits, log, today, rest = new Set()) {
  const active = habits.filter((habit) => habit.kind === 'habit' && isActiveOn(habit, today));
  const dueToday = active.filter((habit) => isEligible(habit, today, rest) && isScheduled(habit, today));
  const todayDone = dueToday.filter((habit) => doneOn(habit, log.get(habit.id), today, today)).length;
  const todayRate = dueToday.length > 0 ? todayDone / dueToday.length : 1;

  const week = weekProgress(habits, log, today, rest, today);
  const weekRate = week.planned > 0 ? week.done / week.planned : 1;

  const score = 0.6 * todayRate + 0.4 * Math.min(1, weekRate);
  const mood = score >= 0.75 ? 'happy' : score >= 0.4 ? 'okay' : 'sad';
  return {
    mood,
    score: Math.round(score * 100),
    todayRate: Math.round(todayRate * 100),
    weekRate: Math.round(weekRate * 100)
  };
}

// The per-habit numbers for a number-based habit on a day.
// The per-habit numbers for a number-based habit on a day. `level` is the level the day's total reached.
function progressFor(cfg, total, level, day, today) {
  if (!cfg.habit_type || cfg.habit_type === 'boolean') return null;
  const value = round2(total);
  const target = cfg.target_value;
  let percent = 0;
  if (target) percent = Math.min(100, Math.round((value / target) * 100));
  return {
    type: cfg.habit_type,
    total: value,
    target,
    stretch: cfg.stretch_value,
    unit: cfg.unit,
    gentle: cfg.gentle_value ?? null,
    level,
    met: level === 'standard',
    stretchMet: stretchFromTotal(cfg, value),
    percent,
    over: cfg.habit_type === 'reduction' ? value > (target ?? 0) : false,
    open: cfg.habit_type === 'reduction' && day >= today
  };
}

// What the gentle version of a habit is on a given day. Boolean habits always have one (the wording may be blank).
function gentleGoalFor(cfg) {
  const boolean = !cfg.habit_type || cfg.habit_type === 'boolean';
  return {
    available: boolean || cfg.gentle_value != null,
    value: boolean ? null : (cfg.gentle_value ?? null),
    label: cfg.gentle_label ?? null,
    unit: cfg.unit ?? null
  };
}

// The daily view: habits for `day`, activities logged that day, progress and streaks.
// The daily view: habits for `day`, activities logged that day, progress and streaks.
// `priorities` is the list of habit ids the person chose to focus on for the day (up to two).
export function computeToday({ habits, completions = [], progress = [], today, day, rest = new Set(), gentle = false, priorities = [], allHabits = false }) {
  const log = buildLog(completions, progress);
  const chosen = new Set(priorities);

  const habitRows = habits
    .filter((habit) => habit.kind === 'habit' && isActiveOn(habit, day))
    .map((habit) => {
      const cfg = configOn(habit, day);
      const entry = asEntry(log.get(habit.id));
      const paused = isPaused(habit, day);
      const eligible = isEligible(habit, day, rest);
      const period = cfg.schedule_mode === 'weekly' || cfg.schedule_mode === 'monthly'
        ? periodSummary(habit, entry, cfg.schedule_mode === 'weekly' ? 'week' : 'month', day, today, rest)
        : null;
      const due = eligible && (period ? true : isScheduled(habit, day));
      const level = levelOn(habit, entry, day, today);
      const total = entry.totals.get(day) ?? 0;
      const lastDay = lastActiveDay(habit, today);
      const streak = habitStreak(habit, entry, { asOf: lastActiveDay(habit, day), today, rest, gentle });
      const fullStreak = habitStreak(habit, entry, { asOf: lastActiveDay(habit, day), today, rest, full: true });
      const best = habitBest(habit, entry, lastDay, rest);
      const bestFull = habitBest(habit, entry, lastDay, rest, true);
      return {
        id: habit.id,
        name: habit.name,
        emoji: habit.emoji,
        companionId: habit.pet_id ?? null,
        kind: 'habit',
        habitType: cfg.habit_type || 'boolean',
        scheduleMode: cfg.schedule_mode,
        scheduleDays: cfg.schedule_mode === 'weekdays' ? bitsToDays(cfg.schedule_mask) : null,
        intervalDays: cfg.interval_days ?? null,
        weeklyGoal: cfg.weekly_goal,
        monthlyGoal: cfg.monthly_goal ?? null,
        unit: cfg.unit ?? null,
        target: cfg.target_value ?? null,
        stretch: cfg.stretch_value ?? null,
        gentleGoal: gentleGoalFor(cfg),
        reason: habit.reason ?? null,
        difficulty: habit.difficulty || 'medium',
        remindAt: habit.remind_at ?? null,
        remindDays: daysOfMask(habit.remind_days),
        category: habit.category,
        timeOfDay: habit.time_of_day || 'anytime',
        priority: chosen.has(habit.id),
        due,
        paused,
        countsDaily: due && !period,
        done: level !== null,
        level,
        doneFull: level === 'standard',
        progress: progressFor(cfg, total, level, day, today),
        period,
        streak: streak.count,
        streakUnit: streak.unit,
        bestStreak: Math.max(best, streak.count),
        fullStreak: fullStreak.count,
        bestFullStreak: Math.max(bestFull, fullStreak.count)
      };
    })
    .filter((row) => allHabits || row.due || row.done || row.paused);

  const activityRows = habits
    .filter((habit) => habit.kind === 'activity' && isActiveOn(habit, day) && asEntry(log.get(habit.id)).ticks.has(day))
    .map((habit) => ({
      id: habit.id,
      name: habit.name,
      emoji: habit.emoji,
      kind: 'activity',
      done: true,
      level: 'standard',
      streak: 0,
      streakUnit: 'days',
      bestStreak: 0
    }));

  const daily = habitRows.filter((row) => row.countsDaily);
  const bestOverall = overallBest(habits, log, today, rest);
  const currentOverall = overallStreak(habits, log, { asOf: day, today, rest, gentle });
  const bestFull = overallBest(habits, log, today, rest, true);
  const currentFull = overallStreak(habits, log, { asOf: day, today, rest, full: true });
  return {
    day,
    today,
    isRest: rest.has(day),
    habits: habitRows,
    activities: activityRows,
    progress: {
      done: daily.filter((row) => row.done).length,
      total: daily.length,
      standard: daily.filter((row) => row.level === 'standard').length,
      gentle: daily.filter((row) => row.level === 'gentle').length
    },
    streak: {
      current: currentOverall,
      best: Math.max(bestOverall, currentOverall),
      full: { current: currentFull, best: Math.max(bestFull, currentFull) }
    },
    week: weekProgress(habits, log, day, rest, today),
    month: monthProgress(habits, log, day, rest, today),
    mood: computeMood(habits, log, today, rest),
    priorities: [...chosen]
  };
}

// The analysis page: a calendar week (Mon to Sun) or a calendar month around `anchor`.
// Expected = due daily habit days, plus each weekly or monthly goal for the periods in range (up to today).
// Only done days on expected days count toward the rate, so an extra tick cannot inflate it.
// The analysis page: a calendar week (Mon to Sun) or a calendar month around `anchor`.
// Expected = due daily habit days, plus each weekly or monthly goal for the periods in range (up to today).
// Completions are reported two ways: any level (minimum-goal consistency) and standard only (the full goal).
// A gentle completion never counts toward the standard figures.
export function computeAnalysis({ habits, completions = [], progress = [], today, range, anchor, rest = new Set(), gentle = false }) {
  const log = buildLog(completions, progress);
  const habitList = habits.filter((habit) => habit.kind === 'habit');
  const activityList = habits.filter((habit) => habit.kind === 'activity');

  const start = range === 'month' ? monthStart(anchor) : mondayOf(anchor);
  const end = range === 'month' ? monthEnd(anchor) : addDays(start, 6);

  const days = [];
  let activeDays = 0;
  let perfectDays = 0;
  let gentleDays = 0;
  let restDays = 0;
  let bestDay = null;
  let activitiesDone = 0;

  for (let day = start; day <= end; day = addDays(day, 1)) {
    const future = day > today;
    const isRest = rest.has(day);
    let habitCount = 0;
    let standardCount = 0;
    let expectedCount = 0;
    let expectedStandard = 0;
    let activityCount = 0;

    if (!future) {
      for (const habit of habitList) {
        if (!isActiveOn(habit, day)) continue;
        const entry = asEntry(log.get(habit.id));
        if (isPeriodHabit(habit, day)) {
          if (doneOn(habit, entry, day, today)) habitCount += 1;
          if (doneOn(habit, entry, day, today, { full: true })) standardCount += 1;
          continue;
        }
        if (!isEligible(habit, day, rest) || !isScheduled(habit, day)) continue;
        expectedCount += 1;
        if (doneOn(habit, entry, day, today)) habitCount += 1;
        if (doneOn(habit, entry, day, today, { full: true })) {
          standardCount += 1;
          expectedStandard += 1;
        }
      }
      for (const activity of activityList) {
        if (asEntry(log.get(activity.id)).ticks.has(day)) activityCount += 1;
      }
    }

    days.push({
      day,
      future,
      rest: isRest,
      expected: expectedCount,
      habitsDone: habitCount,
      standardDone: standardCount,
      gentleDone: habitCount - standardCount,
      activitiesDone: activityCount
    });
    if (future) continue;
    if (isRest) restDays += 1;

    activitiesDone += activityCount;
    const total = habitCount + activityCount;
    if (total > 0) activeDays += 1;
    if (habitCount > standardCount) gentleDays += 1;
    if (expectedCount > 0 && expectedStandard >= expectedCount) perfectDays += 1;
    if (total > 0 && (!bestDay || total > bestDay.total)) bestDay = { day, total };
  }

  let plannedTotal = 0;
  let plannedDone = 0;
  let plannedStandard = 0;
  let habitsDone = 0;
  let standardHabitsDone = 0;
  const habitRows = habitList
    .filter((habit) => habit.created_on <= end && (!habit.archived_on || habit.archived_on > start))
    .map((habit) => {
      const entry = asEntry(log.get(habit.id));
      const from = maxDay(start, habit.created_on);
      const to = lastActiveDay(habit, minDay(end, today));
      const cfg = configOn(habit, end);
      const periodic = PERIOD_MODES.has(cfg.schedule_mode);
      let done = 0;
      let standardDone = 0;
      let planned = 0;
      let doneOnPlanned = 0;
      let standardOnPlanned = 0;

      if (periodic) {
        const kind = cfg.schedule_mode === 'weekly' ? 'week' : 'month';
        for (let anchorDay = from; anchorDay <= to; anchorDay = addDays(periodGoal(habit, kind, anchorDay, rest).end, 1)) {
          planned += periodGoal(habit, kind, anchorDay, rest).goal;
        }
        for (let day = from; day <= to; day = addDays(day, 1)) {
          if (!isEligible(habit, day, rest)) continue;
          if (doneOn(habit, entry, day, today)) done += 1;
          if (doneOn(habit, entry, day, today, { full: true })) standardDone += 1;
        }
        doneOnPlanned = Math.min(done, planned);
        standardOnPlanned = Math.min(standardDone, planned);
      } else {
        for (let day = from; day <= to; day = addDays(day, 1)) {
          if (!isEligible(habit, day, rest)) continue;
          const any = doneOn(habit, entry, day, today);
          const full = doneOn(habit, entry, day, today, { full: true });
          if (isScheduled(habit, day)) {
            planned += 1;
            if (any) {
              done += 1;
              doneOnPlanned += 1;
            }
            if (full) {
              standardDone += 1;
              standardOnPlanned += 1;
            }
          } else {
            if (any) done += 1;
            if (full) standardDone += 1;
          }
        }
      }

      plannedTotal += planned;
      plannedDone += doneOnPlanned;
      plannedStandard += standardOnPlanned;
      habitsDone += done;
      standardHabitsDone += standardDone;
      const lastDay = lastActiveDay(habit, today);
      const streak = habitStreak(habit, entry, { asOf: lastDay, today, rest, gentle });
      const fullStreak = habitStreak(habit, entry, { asOf: lastDay, today, rest, full: true });
      return {
        id: habit.id,
        name: habit.name,
        emoji: habit.emoji,
        archived: Boolean(habit.archived_on),
        habitType: cfg.habit_type || 'boolean',
        unit: cfg.unit ?? null,
        scheduleMode: cfg.schedule_mode,
        scheduleDays: cfg.schedule_mode === 'weekdays' ? bitsToDays(cfg.schedule_mask) : null,
        weeklyGoal: cfg.weekly_goal,
        monthlyGoal: cfg.monthly_goal ?? null,
        done,
        standardDone,
        gentleDone: done - standardDone,
        planned: round2(planned),
        rate: planned > 0 ? Math.min(1, doneOnPlanned / planned) : 0,
        standardRate: planned > 0 ? Math.min(1, standardOnPlanned / planned) : 0,
        streak: streak.count,
        streakUnit: streak.unit,
        fullStreak: fullStreak.count,
        bestStreak: Math.max(habitBest(habit, entry, lastDay, rest), streak.count),
        bestFullStreak: Math.max(habitBest(habit, entry, lastDay, rest, true), fullStreak.count)
      };
    });

  // Activities are history: archived ones stay in the analysis.
  const activities = [];
  for (const activity of activityList) {
    for (const day of asEntry(log.get(activity.id)).ticks) {
      if (day >= start && day <= end) {
        activities.push({ id: activity.id, name: activity.name, emoji: activity.emoji, day });
      }
    }
  }
  activities.sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));

  const bestOverall = overallBest(habits, log, today, rest);
  const currentOverall = overallStreak(habits, log, { asOf: today, today, rest, gentle });
  const bestFull = overallBest(habits, log, today, rest, true);
  const currentFull = overallStreak(habits, log, { asOf: today, today, rest, full: true });
  return {
    range,
    anchor,
    start,
    end,
    today,
    days,
    totals: {
      thingsDone: habitsDone + activitiesDone,
      habitsDone,
      standardHabitsDone,
      gentleHabitsDone: habitsDone - standardHabitsDone,
      activitiesDone,
      planned: round2(plannedTotal),
      rate: plannedTotal > 0 ? Math.min(1, plannedDone / plannedTotal) : 0,
      standardRate: plannedTotal > 0 ? Math.min(1, plannedStandard / plannedTotal) : 0,
      activeDays,
      restDays,
      gentleDays,
      perfectDays,
      bestDay
    },
    habits: habitRows,
    activities,
    streak: {
      current: currentOverall,
      best: Math.max(bestOverall, currentOverall),
      full: { current: currentFull, best: Math.max(bestFull, currentFull) }
    }
  };
}

// Completion events for later systems (such as the companion's XP). Each event is keyed by habit and day, so it can be
// recorded once, and it says whether the completion was standard or gentle. Nothing is awarded here.
export function completionEvents(habits, log, today) {
  const events = [];
  for (const habit of habits) {
    const entry = asEntry(log.get(habit.id));
    const days = new Set([...entry.ticks, ...entry.totals.keys()]);
    for (const day of days) {
      if (day > today) continue;
      const level = levelOn(habit, entry, day, today);
      if (!level) continue;
      events.push({ type: 'habit.completed', key: `habit:${habit.id}:${day}`, habitId: habit.id, kind: habit.kind, day, level });
    }
  }
  return events.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.habitId - b.habitId));
}
