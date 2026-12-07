// Loading and changing habits: the habit with its versions and pauses, validated configuration, and
// the writes that keep history intact. Settings that can change (schedule, type, target, unit) are stored as
// versions that start on the day of the change. Descriptive settings (name, icon, category, reason, time of day,
// reminder) are stored on the habit itself.
import { db } from './db.js';
import { addDays, isDayKey } from './stats.js';

export const HABIT_TYPES = ['boolean', 'quantitative', 'duration', 'reduction'];
export const SCHEDULE_MODES = ['weekdays', 'weekly', 'monthly', 'interval'];
export const CATEGORIES = ['general', 'health', 'fitness', 'mind', 'learning', 'home', 'money', 'social', 'digital'];
export const DIFFICULTIES = ['easy', 'medium', 'hard'];
const VERSION_COLUMNS = 'effective_from, schedule_mode, schedule_mask, weekly_goal, monthly_goal, interval_days, habit_type, unit, target_value, stretch_value, gentle_value, gentle_label';

export const HABIT_COLUMNS = `id, user_id, name, emoji, kind, weekly_goal, remind_at, remind_days, created_on,
  schedule_mode, schedule_mask, is_focus, category, archived_on, time_of_day, reason, difficulty, pet_id`;

export class HabitError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function fail(status, message) {
  throw new HabitError(status, message);
}

// Every habit with its versions (oldest first) and its pauses.
export function loadHabitGraph(userId, habitId = null) {
  const habits = habitId
    ? db.prepare(`SELECT ${HABIT_COLUMNS} FROM habits WHERE user_id = ? AND id = ?`).all(userId, habitId)
    : db.prepare(`SELECT ${HABIT_COLUMNS} FROM habits WHERE user_id = ? ORDER BY id`).all(userId);
  const versions = db.prepare(`SELECT habit_id, ${VERSION_COLUMNS} FROM habit_versions WHERE user_id = ? ORDER BY habit_id, effective_from`)
    .all(userId);
  const pauses = db.prepare('SELECT habit_id, start_day, end_day FROM habit_pauses WHERE user_id = ? ORDER BY start_day')
    .all(userId);
  const byId = new Map(habits.map((habit) => [habit.id, { ...habit, versions: [], pauses: [] }]));
  for (const version of versions) byId.get(version.habit_id)?.versions.push(version);
  for (const pause of pauses) byId.get(pause.habit_id)?.pauses.push(pause);
  return [...byId.values()];
}

export function loadHabit(userId, habitId) {
  const habit = loadHabitGraph(userId, habitId)[0];
  if (!habit) fail(404, 'That habit was not found.');
  return habit;
}

export function loadCompletions(userId) {
  return db.prepare('SELECT habit_id, day, mode FROM completions WHERE user_id = ?').all(userId);
}

export function loadProgress(userId) {
  return db.prepare('SELECT habit_id, day, amount FROM habit_progress WHERE user_id = ?').all(userId);
}

export function loadRest(userId) {
  return new Set(db.prepare('SELECT day FROM rest_days WHERE user_id = ?').all(userId).map((row) => row.day));
}

// Older habits (and demo data) have no versions yet. Their current settings become the first version,
// dated from the day they were planted, so past days keep the rules they had.
export function ensureVersions(habit) {
  if (habit.versions && habit.versions.length > 0) return;
  db.prepare(`
    INSERT INTO habit_versions (habit_id, user_id, effective_from, schedule_mode, schedule_mask, weekly_goal, habit_type)
    VALUES (?, ?, ?, ?, ?, ?, 'boolean')
    ON CONFLICT(habit_id, effective_from) DO NOTHING
  `).run(
    habit.id,
    habit.user_id,
    habit.created_on,
    habit.schedule_mode === 'weekly' ? 'weekly' : 'weekdays',
    habit.schedule_mask ?? 127,
    habit.weekly_goal ?? 7
  );
  habit.versions = db.prepare(`SELECT ${VERSION_COLUMNS} FROM habit_versions WHERE habit_id = ? ORDER BY effective_from`)
    .all(habit.id);
}

// Keeps the habits row in step with the latest version, for code that still reads those columns.
function mirrorLatest(habitId) {
  const latest = db.prepare(`SELECT * FROM habit_versions WHERE habit_id = ? ORDER BY effective_from DESC LIMIT 1`).get(habitId);
  if (!latest) return;
  db.prepare('UPDATE habits SET schedule_mode = ?, schedule_mask = ?, weekly_goal = ? WHERE id = ?').run(
    latest.schedule_mode === 'weekly' ? 'weekly' : 'weekdays',
    latest.schedule_mask,
    latest.weekly_goal,
    habitId
  );
}

// Records the configuration from `day` onward. A second change on the same day replaces the first.
export function writeVersion(habit, day, config) {
  ensureVersions(habit);
  const values = [
    config.schedule_mode,
    config.schedule_mask,
    config.weekly_goal,
    config.monthly_goal,
    config.interval_days,
    config.habit_type,
    config.unit,
    config.target_value,
    config.stretch_value,
    config.gentle_value,
    config.gentle_label
  ];
  const existing = db.prepare('SELECT id FROM habit_versions WHERE habit_id = ? AND effective_from = ?').get(habit.id, day);
  if (existing) {
    db.prepare(`
      UPDATE habit_versions SET schedule_mode = ?, schedule_mask = ?, weekly_goal = ?, monthly_goal = ?, interval_days = ?,
        habit_type = ?, unit = ?, target_value = ?, stretch_value = ?, gentle_value = ?, gentle_label = ?
      WHERE id = ?
    `).run(...values, existing.id);
  } else {
    db.prepare(`
      INSERT INTO habit_versions (habit_id, user_id, effective_from, schedule_mode, schedule_mask, weekly_goal, monthly_goal,
        interval_days, habit_type, unit, target_value, stretch_value, gentle_value, gentle_label)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(habit.id, habit.user_id, day, ...values);
  }
  mirrorLatest(habit.id);
}

function popcount(mask) {
  let count = 0;
  for (let bits = mask; bits; bits &= bits - 1) count += 1;
  return count;
}

function number(value, label, min, max) {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) fail(400, `${label} must be between ${min} and ${max}.`);
  return parsed;
}

function twoDecimals(value, label) {
  const parsed = number(value, label, 0, 100000);
  if (Math.round(parsed * 100) / 100 !== parsed) fail(400, `${label} can have at most two decimal places.`);
  return parsed;
}

// Reads the measured-habit settings and the schedule. `base` is the configuration in force now, so a request that
// only changes one thing keeps the rest. Returns the full configuration to store as a version.
export function readConfig(body, base) {
  const touched = (key) => body[key] !== undefined;
  const type = touched('habitType') ? String(body.habitType) : base.habit_type || 'boolean';
  if (!HABIT_TYPES.includes(type)) fail(400, 'Choose a habit type: tick, count, time or limit.');

  let target = base.target_value ?? null;
  let stretch = base.stretch_value ?? null;
  let unit = base.unit ?? null;
  let gentle = base.gentle_value ?? null;
  const gentleLabel = touched('gentleLabel') ? cleanLabel(body.gentleLabel, 80) : (base.gentle_label ?? null);

  if (type === 'boolean') {
    target = null;
    stretch = null;
    unit = null;
    gentle = null;
  } else {
    if (touched('targetValue')) {
      target = body.targetValue === null || body.targetValue === '' ? null : twoDecimals(body.targetValue, 'The target');
    }
    if (type === 'duration') {
      unit = 'min';
    } else if (touched('unit')) {
      const cleaned = String(body.unit ?? '').trim().slice(0, 20);
      unit = cleaned || null;
    }
    if (target === null) fail(400, type === 'reduction' ? 'Set a limit for this habit.' : 'Set a target for this habit.');
    if (type !== 'reduction' && target <= 0) fail(400, 'Set a target above zero.');
    if (touched('stretchValue')) {
      stretch = body.stretchValue === null || body.stretchValue === '' ? null : twoDecimals(body.stretchValue, 'The stretch target');
    }
    if (stretch !== null) {
      if (type === 'reduction' && !(stretch < target)) fail(400, 'A stretch limit must be lower than the limit.');
      if (type !== 'reduction' && !(stretch > target)) fail(400, 'A stretch target must be higher than the target.');
    }
    if (touched('gentleValue')) {
      gentle = body.gentleValue === null || body.gentleValue === '' ? null : twoDecimals(body.gentleValue, 'The gentle goal');
    }
    if (gentle !== null) {
      // A gentle goal is the smallest version of the habit: below the target, or for a limit, looser than it.
      if (type === 'reduction' && !(gentle > target)) fail(400, 'A gentle limit must be higher than the limit.');
      if (type !== 'reduction' && !(gentle < target)) fail(400, 'A gentle goal must be lower than the target.');
      if (gentle <= 0) fail(400, 'Set a gentle goal above zero.');
    }
  }

  let mode = touched('scheduleMode') ? String(body.scheduleMode) : null;
  if (mode === null && (touched('scheduleDays') || touched('weeklyGoal') || touched('monthlyGoal') || touched('intervalDays'))) {
    if (touched('scheduleDays')) mode = 'weekdays';
    else if (touched('monthlyGoal')) mode = 'monthly';
    else if (touched('intervalDays')) mode = 'interval';
    else mode = Number(body.weeklyGoal) === 7 ? 'weekdays' : 'weekly';
  }
  mode = mode ?? base.schedule_mode ?? 'weekdays';
  if (!SCHEDULE_MODES.includes(mode)) fail(400, 'A schedule is set days, a weekly goal, a monthly goal or every few days.');

  const out = {
    habit_type: type,
    unit,
    target_value: target,
    stretch_value: stretch,
    gentle_value: gentle,
    gentle_label: gentleLabel,
    schedule_mode: mode,
    schedule_mask: base.schedule_mask ?? 127,
    weekly_goal: base.weekly_goal ?? 7,
    monthly_goal: base.monthly_goal ?? null,
    interval_days: base.interval_days ?? null
  };

  if (mode === 'weekdays') {
    if (touched('scheduleDays') || touched('scheduleMode')) {
      const days = touched('scheduleDays') ? body.scheduleDays : [0, 1, 2, 3, 4, 5, 6];
      if (!Array.isArray(days) || days.length === 0) fail(400, 'Pick at least one day.');
      let mask = 0;
      for (const value of days) {
        const day = Number(value);
        if (!Number.isInteger(day) || day < 0 || day > 6) fail(400, 'Days run from Monday (0) to Sunday (6).');
        mask |= 1 << day;
      }
      out.schedule_mask = mask;
    }
    out.weekly_goal = popcount(out.schedule_mask);
    out.monthly_goal = null;
    out.interval_days = null;
  } else if (mode === 'weekly') {
    const goal = touched('weeklyGoal') ? Number(body.weeklyGoal) : (base.weekly_goal ?? 3);
    if (!Number.isInteger(goal) || goal < 1 || goal > 7) fail(400, 'Choose between 1 and 7 days a week.');
    out.weekly_goal = goal;
    out.schedule_mask = 127;
    out.monthly_goal = null;
    out.interval_days = null;
  } else if (mode === 'monthly') {
    const goal = touched('monthlyGoal') ? Number(body.monthlyGoal) : (base.monthly_goal ?? 12);
    if (!Number.isInteger(goal) || goal < 1 || goal > 31) fail(400, 'Choose between 1 and 31 days a month.');
    out.monthly_goal = goal;
    out.schedule_mask = 127;
    out.weekly_goal = 7;
    out.interval_days = null;
  } else if (mode === 'interval') {
    const every = touched('intervalDays') ? Number(body.intervalDays) : (base.interval_days ?? 2);
    if (!Number.isInteger(every) || every < 2 || every > 30) fail(400, 'Choose every 2 to 30 days.');
    out.interval_days = every;
    out.schedule_mask = 127;
    out.weekly_goal = 7;
    out.monthly_goal = null;
  }

  return out;
}

// Changes that can start a new version.
export const VERSIONED_FIELDS = ['habitType', 'targetValue', 'stretchValue', 'gentleValue', 'gentleLabel', 'unit',
  'scheduleMode', 'scheduleDays', 'weeklyGoal', 'monthlyGoal', 'intervalDays'];

// Short wording, such as "Review notes for five minutes". Blank means none.
function cleanLabel(value, max) {
  if (value === null || value === undefined) return null;
  const text = String(value).replace(/\s+/g, ' ').trim();
  if (text.length > max) fail(400, `Keep the gentle wording under ${max} characters.`);
  return text || null;
}

export function hasVersionedChange(body) {
  return VERSIONED_FIELDS.some((key) => body[key] !== undefined);
}

// Descriptive fields read from a request, validated here so every route uses the same rules.
export function readDescriptive(body) {
  const out = {};
  if (body.category !== undefined) {
    if (!CATEGORIES.includes(body.category)) fail(400, 'Choose a category from the list.');
    out.category = body.category;
  }
  if (body.difficulty !== undefined) {
    if (!DIFFICULTIES.includes(body.difficulty)) fail(400, 'Difficulty is easy, medium or hard.');
    out.difficulty = body.difficulty;
  }
  if (body.reason !== undefined) {
    const reason = String(body.reason ?? '').trim();
    if (reason.length > 200) fail(400, 'Keep your reason under 200 characters.');
    out.reason = reason || null;
  }
  return out;
}

// Pauses: a pause covers from `start_day` up to, not including, `end_day`.
export function pauseHabit(habit, day) {
  if (habit.archived_on) fail(409, 'Restore this habit before pausing it.');
  if (day < habit.created_on) fail(400, 'That habit was not planted until later.');
  const open = habit.pauses.find((pause) => !pause.end_day);
  if (open) return false;
  db.prepare('INSERT INTO habit_pauses (habit_id, user_id, start_day) VALUES (?, ?, ?)').run(habit.id, habit.user_id, day);
  return true;
}

export function resumeHabit(habit, day) {
  const open = habit.pauses.filter((pause) => !pause.end_day);
  for (const pause of open) {
    if (pause.start_day >= day) {
      db.prepare('DELETE FROM habit_pauses WHERE habit_id = ? AND start_day = ? AND end_day IS NULL').run(habit.id, pause.start_day);
    } else {
      db.prepare('UPDATE habit_pauses SET end_day = ? WHERE habit_id = ? AND start_day = ? AND end_day IS NULL')
        .run(day, habit.id, pause.start_day);
    }
  }
  return open.length > 0;
}

export { addDays, isDayKey };
