// Wellness check-ins and reflections. These are private records: every function here takes the owner's id, and nothing
// is shared, reported or summarised for anyone else. The only numbers that leave this module are descriptive trends in
// the owner's own My Growth page.
//
// Rules this module keeps:
// - Mood and energy are what the person said they felt. They are never read as a mental health condition.
// - Patterns between mood and habits are described as patterns in the person's own records, never as causes.
// - Gentle Mode is suggested after a run of low-energy days, but it only changes when the person turns it on.
import { db } from './db.js';
import { loadHabitGraph, loadCompletions, loadProgress, loadRest } from './habits.js';
import { buildLog, doneOn, isEligible, isScheduled } from './stats.js';
import { addDays, isDayKey } from './dates.js';
import { GameError } from './bloom.js';

export const MOODS = Object.freeze([
  { key: 'great', label: 'Great', emoji: '😄', score: 5 },
  { key: 'good', label: 'Good', emoji: '🙂', score: 4 },
  { key: 'okay', label: 'Okay', emoji: '😐', score: 3 },
  { key: 'low', label: 'Low', emoji: '😔', score: 2 },
  { key: 'rough', label: 'Rough', emoji: '😣', score: 1 }
]);
export const REASONS = Object.freeze([
  { key: 'sleep', label: 'Sleep' },
  { key: 'stress', label: 'Stress' },
  { key: 'busy', label: 'Busy day' },
  { key: 'health', label: 'Health' },
  { key: 'social', label: 'People' },
  { key: 'weather', label: 'Weather' },
  { key: 'other', label: 'Something else' }
]);
export const ENERGY_LABELS = Object.freeze(['Very low', 'Low', 'Steady', 'Good', 'High']);
export const MAX_NOTE = 280;
export const MAX_REFLECTION = 500;
// Trends appear once there are this many check-ins in the period, and a pattern needs this many days in each group.
export const TRENDS_MIN_CHECKINS = 7;
export const PATTERN_MIN_DAYS = 5;
// Gentle Mode is suggested after this many low-energy days in a row.
export const GENTLE_SUGGESTION_DAYS = 3;

const MOOD_KEYS = new Set(MOODS.map((mood) => mood.key));
const REASON_KEYS = new Set(REASONS.map((reason) => reason.key));
const moodScore = new Map(MOODS.map((mood) => [mood.key, mood.score]));

function cleanText(value, max, label) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') throw new GameError(400, `${label} must be text.`);
  const text = value.trim();
  if (text.length > max) throw new GameError(400, `${label} can be at most ${max} characters.`);
  return text.length ? text : null;
}

function checkDay(day, today) {
  if (!isDayKey(day)) throw new GameError(400, 'Dates must look like 2026-12-01.');
  if (day > today) throw new GameError(400, 'Check-ins can be recorded for today or earlier days.');
}

// Reads a check-in. Mood and energy are required; reasons and the note are optional.
export function readCheckin(body) {
  if (!body || typeof body !== 'object') throw new GameError(400, 'Send your check-in as an object.');
  if (!MOOD_KEYS.has(body.mood)) throw new GameError(400, 'Choose how you feel today.');
  const energy = Number(body.energy);
  if (!Number.isInteger(energy) || energy < 1 || energy > 5) throw new GameError(400, 'Choose an energy level from 1 to 5.');
  const reasons = body.reasons === undefined || body.reasons === null ? [] : body.reasons;
  if (!Array.isArray(reasons) || reasons.some((reason) => !REASON_KEYS.has(reason))) {
    throw new GameError(400, 'Choose from the reasons we offer.');
  }
  const unique = [...new Set(reasons)];
  return {
    mood: body.mood,
    energy,
    reasons: unique,
    note: cleanText(body.note, MAX_NOTE, 'The note')
  };
}

// Reads a reflection. A reflection can be skipped, which keeps the day's record empty without any penalty.
export function readReflection(body) {
  if (!body || typeof body !== 'object') throw new GameError(400, 'Send your reflection as an object.');
  if (body.skip === true) return { skipped: 1, wentWell: null, challenging: null, improve: null };
  const wentWell = cleanText(body.wentWell, MAX_REFLECTION, 'What went well');
  const challenging = cleanText(body.challenging, MAX_REFLECTION, 'What was challenging');
  const improve = cleanText(body.improve, MAX_REFLECTION, 'What to try tomorrow');
  if (!wentWell && !challenging && !improve) {
    throw new GameError(400, 'Write something for at least one prompt, or skip today.');
  }
  return { skipped: 0, wentWell, challenging, improve };
}

function checkinView(row) {
  const mood = MOODS.find((item) => item.key === row.mood);
  return {
    day: row.day,
    mood: row.mood,
    moodLabel: mood ? mood.label : row.mood,
    moodEmoji: mood ? mood.emoji : '',
    energy: row.energy,
    energyLabel: ENERGY_LABELS[row.energy - 1],
    reasons: JSON.parse(row.reasons || '[]'),
    note: row.note ?? null,
    updatedAt: row.updated_at
  };
}

function reflectionView(row) {
  return {
    day: row.day,
    skipped: Boolean(row.skipped),
    wentWell: row.went_well ?? null,
    challenging: row.challenging ?? null,
    improve: row.improve ?? null,
    updatedAt: row.updated_at
  };
}

export function saveCheckin(userId, day, body, today) {
  checkDay(day, today);
  const fields = readCheckin(body);
  db.prepare(`
    INSERT INTO mood_checkins (user_id, day, mood, energy, reasons, note)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, day) DO UPDATE SET
      mood = excluded.mood, energy = excluded.energy, reasons = excluded.reasons,
      note = excluded.note, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  `).run(userId, day, fields.mood, fields.energy, JSON.stringify(fields.reasons), fields.note);
  return checkinView(db.prepare('SELECT * FROM mood_checkins WHERE user_id = ? AND day = ?').get(userId, day));
}

export function deleteCheckin(userId, day) {
  const info = db.prepare('DELETE FROM mood_checkins WHERE user_id = ? AND day = ?').run(userId, day);
  if (info.changes === 0) throw new GameError(404, 'There is no check-in for that day.');
  return { ok: true };
}

export function listCheckins(userId, from, to) {
  return db.prepare('SELECT * FROM mood_checkins WHERE user_id = ? AND day >= ? AND day <= ? ORDER BY day')
    .all(userId, from, to).map(checkinView);
}

export function saveReflection(userId, day, body, today) {
  checkDay(day, today);
  const fields = readReflection(body);
  db.prepare(`
    INSERT INTO reflections (user_id, day, skipped, went_well, challenging, improve)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, day) DO UPDATE SET
      skipped = excluded.skipped, went_well = excluded.went_well, challenging = excluded.challenging,
      improve = excluded.improve, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  `).run(userId, day, fields.skipped, fields.wentWell, fields.challenging, fields.improve);
  return reflectionView(db.prepare('SELECT * FROM reflections WHERE user_id = ? AND day = ?').get(userId, day));
}

export function deleteReflection(userId, day) {
  const info = db.prepare('DELETE FROM reflections WHERE user_id = ? AND day = ?').run(userId, day);
  if (info.changes === 0) throw new GameError(404, 'There is no reflection for that day.');
  return { ok: true };
}

export function listReflections(userId, from, to) {
  return db.prepare('SELECT * FROM reflections WHERE user_id = ? AND day >= ? AND day <= ? ORDER BY day')
    .all(userId, from, to).map(reflectionView);
}

// Whether the last few check-ins all describe low energy or a low mood.
function lowRun(userId, today) {
  const from = addDays(today, -(GENTLE_SUGGESTION_DAYS - 1));
  const rows = db.prepare('SELECT day, mood, energy FROM mood_checkins WHERE user_id = ? AND day >= ? AND day <= ?')
    .all(userId, from, today);
  if (rows.length < GENTLE_SUGGESTION_DAYS) return false;
  return rows.every((row) => row.energy <= 2 || row.mood === 'low' || row.mood === 'rough');
}

// The encouragement under today's check-in. It answers what the person said, in plain words, and asks nothing more.
export function encouragement(checkin, companionName, companionOn) {
  if (!checkin) return null;
  const buddy = companionOn && companionName ? `${companionName} says: ` : '';
  if (checkin.energy <= 2) return `${buddy}Low energy is fine. Pick the smallest version of one habit today.`;
  if (checkin.mood === 'low' || checkin.mood === 'rough') return `${buddy}Be kind to yourself today. One small step is a full day here.`;
  if (checkin.energy >= 4 && (checkin.mood === 'great' || checkin.mood === 'good')) {
    return `${buddy}You sound ready. Pick the habit you care about most.`;
  }
  return `${buddy}Thank you for checking in. Let's keep things steady.`;
}

// Everything the Today panel needs. Gentle Mode is only suggested here; it is never switched on by this code.
export function todayPanel(userId, day, today, { gentleMode = false, companionName = null, companionOn = true } = {}) {
  checkDay(day, today);
  const checkinRow = db.prepare('SELECT * FROM mood_checkins WHERE user_id = ? AND day = ?').get(userId, day);
  const reflectionRow = db.prepare('SELECT * FROM reflections WHERE user_id = ? AND day = ?').get(userId, day);
  const checkin = checkinRow ? checkinView(checkinRow) : null;
  return {
    day,
    checkin,
    reflection: reflectionRow ? reflectionView(reflectionRow) : null,
    message: encouragement(checkin, companionName, companionOn),
    suggestGentle: !gentleMode && day === today && lowRun(userId, today),
    moods: MOODS.map(({ key, label, emoji }) => ({ key, label, emoji })),
    reasons: REASONS,
    energyLabels: ENERGY_LABELS
  };
}

// Descriptive trends for My Growth. `data` holds the owner's habits and completions, loaded by the growth service.
// Returns nothing that identifies a person beyond their own page, and nothing before there is enough data.
export function wellbeingTrends(userId, today, from, to) {
  const checkins = listCheckins(userId, from, to);
  const base = { from, to, checkins: checkins.length, sufficient: checkins.length >= TRENDS_MIN_CHECKINS };
  if (!base.sufficient) {
    return { ...base, weekly: [], pattern: null, text: `Mood and energy trends appear after ${TRENDS_MIN_CHECKINS} check-ins in a period.` };
  }

  const byWeek = new Map();
  for (const entry of checkins) {
    const week = weekStart(entry.day);
    const bucket = byWeek.get(week) ?? { week, moods: [], energies: [] };
    bucket.moods.push(moodScore.get(entry.mood));
    bucket.energies.push(entry.energy);
    byWeek.set(week, bucket);
  }
  const weekly = [...byWeek.values()].sort((a, b) => (a.week < b.week ? -1 : 1)).map((bucket) => ({
    week: bucket.week,
    mood: round(average(bucket.moods)),
    energy: round(average(bucket.energies)),
    days: bucket.moods.length
  }));

  const pattern = habitPattern(userId, today, checkins);
  const text = pattern
    ? `On the days you rated your energy low, you completed ${pattern.lowPercent}% of your due habits. On other days it was ${pattern.otherPercent}%. This is a pattern in your own records. It does not show what caused it.`
    : 'There are not yet enough days in each group to describe a pattern with habits.';
  return { ...base, weekly, pattern, text };
}

function habitPattern(userId, today, checkins) {
  const habits = loadHabitGraph(userId).filter((habit) => habit.kind === 'habit' && !habit.archived_on);
  const rest = loadRest(userId);
  const log = buildLog(loadCompletions(userId), loadProgress(userId));
  const groups = { low: { due: 0, done: 0, days: 0 }, other: { due: 0, done: 0, days: 0 } };
  for (const entry of checkins) {
    const due = habits.filter((habit) => isEligible(habit, entry.day, rest) && isScheduled(habit, entry.day));
    if (due.length === 0) continue;
    const group = entry.energy <= 2 ? groups.low : groups.other;
    group.days += 1;
    group.due += due.length;
    group.done += due.filter((habit) => doneOn(habit, log.get(habit.id), entry.day, today)).length;
  }
  if (groups.low.days < PATTERN_MIN_DAYS || groups.other.days < PATTERN_MIN_DAYS) return null;
  return {
    lowDays: groups.low.days,
    otherDays: groups.other.days,
    lowPercent: Math.round((groups.low.done / Math.max(1, groups.low.due)) * 100),
    otherPercent: Math.round((groups.other.done / Math.max(1, groups.other.due)) * 100)
  };
}

function weekStart(day) {
  const date = new Date(`${day}T00:00:00Z`);
  const offset = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - offset);
  return date.toISOString().slice(0, 10);
}

function average(values) {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function round(value) {
  return Math.round(value * 10) / 10;
}

