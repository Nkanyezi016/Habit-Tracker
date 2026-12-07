// Focus sessions: a timed block of focus, optionally followed by a break, with the companion keeping you company.
// Time is always worked out from timestamps. Timers in background tabs are throttled, so counting ticks would drift.
// A session that runs out while nobody is watching is settled the next time anyone asks for it.
//
// Credit rules:
// - Focus time counts only while the session is running. A break never counts.
// - A session stopped early still records the focus time it had, so the history is honest.
// - Focus time is written to a linked duration habit as progress (source 'timer'). Rewards follow the habit's goal,
//   so an abandoned session earns nothing unless the recorded progress meets the goal.
// - Each session writes its progress at most once, under the key focus-session-<sessionId>.
import { db, transaction } from './db.js';
import { loadHabitGraph } from './habits.js';
import { configOn } from './stats.js';
import { settleHabit } from './rewards.js';
import { afterChange } from './progression.js';
import { GameError } from './bloom.js';

export const COMPANION_ACTIVITIES = Object.freeze(['study', 'sleep', 'read', 'relax']);
export const FOCUS_MINUTES = Object.freeze({ min: 1, max: 240 });
export const BREAK_MINUTES = Object.freeze({ min: 0, max: 60 });
export const CLIENT_KEY = /^[A-Za-z0-9_-]{8,64}$/;
const LIVE = ['running', 'paused'];

// The state of a session at one moment. Pure: give it a session row and a time in milliseconds.
export function timerAt(session, nowMs) {
  const focusMs = Number(session.focus_seconds) * 1000;
  const totalMs = focusMs + Number(session.break_seconds) * 1000;
  const banked = Number(session.accumulated_ms);
  const running = session.status === 'running';
  const segmentStart = running && session.segment_started_at ? Date.parse(session.segment_started_at) : null;
  const live = segmentStart === null ? 0 : Math.max(0, nowMs - segmentStart);
  const elapsedMs = Math.min(totalMs, banked + live);
  const phase = elapsedMs >= totalMs ? 'done' : elapsedMs < focusMs ? 'focus' : 'break';
  return {
    status: session.status,
    phase,
    elapsedMs,
    focusedMs: Math.min(elapsedMs, focusMs),
    focusRemainingMs: Math.max(0, focusMs - elapsedMs),
    remainingMs: Math.max(0, totalMs - elapsedMs),
    focusMs,
    totalMs,
    // The instant the timer reaches zero, when it is running. Used so completion is dated to when it happened.
    endsAtMs: segmentStart === null ? null : segmentStart + (totalMs - banked)
  };
}

// Whole seconds of focus credited so far.
export function creditedSecondsAt(session, nowMs) {
  return Math.floor(timerAt(session, nowMs).focusedMs / 1000);
}

function isLive(row) {
  return LIVE.includes(row.status);
}

function habitNameOf(habitId) {
  if (!habitId) return null;
  const row = db.prepare('SELECT name FROM habits WHERE id = ?').get(habitId);
  return row ? row.name : null;
}

// What the client needs to draw a session. The timer is included while the session is live.
export function sessionView(row, nowMs) {
  const live = isLive(row);
  const timer = live ? timerAt(row, nowMs) : null;
  return {
    id: row.id,
    day: row.day,
    habitId: row.habit_id ?? null,
    habitName: habitNameOf(row.habit_id),
    focusMinutes: row.focus_seconds / 60,
    breakMinutes: row.break_seconds / 60,
    companionActivity: row.companion_activity,
    status: row.status,
    startedAt: row.started_at,
    endedAt: row.ended_at ?? null,
    creditedMinutes: Math.round((row.credited_seconds / 60) * 100) / 100,
    timer: timer && {
      phase: timer.phase,
      elapsedMs: timer.elapsedMs,
      focusedMs: timer.focusedMs,
      focusRemainingMs: timer.focusRemainingMs,
      remainingMs: timer.remainingMs,
      focusMs: timer.focusMs,
      totalMs: timer.totalMs
    }
  };
}

// Writes the focus time to the linked habit, once per session. Returns true when a record was written.
function creditProgress(userId, row, credited, today) {
  if (!row.habit_id || credited <= 0) return false;
  const habit = loadHabitGraph(userId, row.habit_id)[0];
  if (!habit || habit.kind !== 'habit' || habit.archived_on) return false;
  if (configOn(habit, row.day).habit_type !== 'duration') return false;
  const amount = Math.round((credited / 60) * 100) / 100;
  const result = db.prepare(`
    INSERT INTO habit_progress (habit_id, user_id, day, amount, source, client_key)
    VALUES (?, ?, ?, ?, 'timer', ?)
    ON CONFLICT(user_id, client_key) DO NOTHING
  `).run(habit.id, userId, row.day, amount, `focus-session-${row.id}`);
  if (result.changes === 0) return false;
  settleHabit(userId, habit.id, today);
  afterChange(userId, today);
  return true;
}

// Ends a live session with the given status, dated at endMs, and writes its credit exactly once.
function finish(userId, row, status, endMs, today) {
  const timer = timerAt(row, endMs);
  const credited = Math.floor(timer.focusedMs / 1000);
  const result = db.prepare(`
    UPDATE focus_sessions
    SET status = ?, accumulated_ms = ?, segment_started_at = NULL, ended_at = ?, credited_seconds = ?
    WHERE id = ? AND user_id = ? AND status IN ('running', 'paused')
  `).run(status, Math.round(timer.elapsedMs), new Date(endMs).toISOString(), credited, row.id, userId);
  if (result.changes === 0) return null; // already settled by a concurrent request
  creditProgress(userId, { ...row, status }, credited, today);
  return credited;
}

// Settles a live session whose timer has run out. Safe to call at any time.
export function settleSession(userId, row, nowMs, today) {
  if (!row || row.status !== 'running') return row;
  const timer = timerAt(row, nowMs);
  if (timer.elapsedMs < timer.totalMs) return row;
  transaction(() => finish(userId, row, 'completed', timer.endsAtMs, today));
  return db.prepare('SELECT * FROM focus_sessions WHERE id = ?').get(row.id);
}

function loadOwned(userId, id) {
  const row = db.prepare('SELECT * FROM focus_sessions WHERE id = ? AND user_id = ?').get(id, userId);
  if (!row) throw new GameError(404, 'That focus session was not found.');
  return row;
}

function liveRow(userId) {
  return db.prepare(`SELECT * FROM focus_sessions WHERE user_id = ? AND status IN ('running', 'paused')`).get(userId) ?? null;
}

// Reads the requested settings and checks them. Minutes are whole numbers; the companion activity is from a fixed list.
export function readFocusSettings(body) {
  const focusMinutes = Number(body.focusMinutes ?? 25);
  const breakMinutes = Number(body.breakMinutes ?? 0);
  if (!Number.isInteger(focusMinutes) || focusMinutes < FOCUS_MINUTES.min || focusMinutes > FOCUS_MINUTES.max) {
    throw new GameError(400, `Focus time must be a whole number of minutes from ${FOCUS_MINUTES.min} to ${FOCUS_MINUTES.max}.`);
  }
  if (!Number.isInteger(breakMinutes) || breakMinutes < BREAK_MINUTES.min || breakMinutes > BREAK_MINUTES.max) {
    throw new GameError(400, `The break must be a whole number of minutes from 0 to ${BREAK_MINUTES.max}.`);
  }
  const activity = body.companionActivity ?? 'study';
  if (!COMPANION_ACTIVITIES.includes(activity)) {
    throw new GameError(400, 'Choose study, sleep, read or relax for your companion.');
  }
  return { focusSeconds: focusMinutes * 60, breakSeconds: breakMinutes * 60, activity };
}

// Starts a session. A repeated request with the same clientKey returns the session it made, and never a second one.
export function startFocus(userId, body, today, nowMs = Date.now()) {
  const clientKey = typeof body.clientKey === 'string' ? body.clientKey : '';
  if (!CLIENT_KEY.test(clientKey)) throw new GameError(400, 'Each focus start needs a client key of 8 to 64 letters, numbers, dashes or underscores.');
  const settings = readFocusSettings(body);
  let habitId = null;
  if (body.habitId !== undefined && body.habitId !== null && body.habitId !== '') {
    const id = Number(body.habitId);
    const habit = Number.isInteger(id) ? loadHabitGraph(userId, id)[0] : null;
    if (!habit || habit.kind !== 'habit' || habit.archived_on) throw new GameError(400, 'Link the session to an active habit.');
    habitId = habit.id;
  }

  return transaction(() => {
    const repeat = db.prepare('SELECT * FROM focus_sessions WHERE user_id = ? AND client_key = ?').get(userId, clientKey);
    if (repeat) return { session: sessionView(settleSession(userId, repeat, nowMs, today), nowMs), duplicate: true };

    const live = liveRow(userId);
    if (live) {
      const settled = settleSession(userId, live, nowMs, today);
      if (isLive(settled)) throw new GameError(409, 'A focus session is already running. Finish or stop it first.');
    }
    const startedAt = new Date(nowMs).toISOString();
    const info = db.prepare(`
      INSERT INTO focus_sessions (user_id, habit_id, day, client_key, focus_seconds, break_seconds, companion_activity,
        status, started_at, segment_started_at, accumulated_ms)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'running', ?, ?, 0)
    `).run(userId, habitId, today, clientKey, settings.focusSeconds, settings.breakSeconds, settings.activity, startedAt, startedAt);
    const row = db.prepare('SELECT * FROM focus_sessions WHERE id = ?').get(Number(info.lastInsertRowid));
    return { session: sessionView(row, nowMs), duplicate: false };
  });
}

// Pauses a running session. Pausing a session that is already paused, or has ended, changes nothing.
export function pauseFocus(userId, id, today, nowMs = Date.now()) {
  return transaction(() => {
    const row = settleSession(userId, loadOwned(userId, id), nowMs, today);
    if (row.status !== 'running') return sessionView(row, nowMs);
    const timer = timerAt(row, nowMs);
    db.prepare(`
      UPDATE focus_sessions SET status = 'paused', accumulated_ms = ?, segment_started_at = NULL
      WHERE id = ? AND user_id = ? AND status = 'running'
    `).run(Math.round(timer.elapsedMs), id, userId);
    return sessionView(db.prepare('SELECT * FROM focus_sessions WHERE id = ?').get(id), nowMs);
  });
}

// Resumes a paused session. Resuming a running session changes nothing.
export function resumeFocus(userId, id, today, nowMs = Date.now()) {
  return transaction(() => {
    const row = loadOwned(userId, id);
    if (row.status !== 'paused') return sessionView(settleSession(userId, row, nowMs, today), nowMs);
    const other = liveRow(userId);
    if (other && other.id !== id) throw new GameError(409, 'Another focus session is already running. Finish or stop it first.');
    db.prepare(`
      UPDATE focus_sessions SET status = 'running', segment_started_at = ?
      WHERE id = ? AND user_id = ? AND status = 'paused'
    `).run(new Date(nowMs).toISOString(), id, userId);
    return sessionView(db.prepare('SELECT * FROM focus_sessions WHERE id = ?').get(id), nowMs);
  });
}

// Stops a session early. The focus time so far is recorded; a break is never counted.
export function stopFocus(userId, id, today, nowMs = Date.now()) {
  return transaction(() => {
    const row = settleSession(userId, loadOwned(userId, id), nowMs, today);
    if (!isLive(row)) return sessionView(row, nowMs);
    finish(userId, row, 'stopped', nowMs, today);
    return sessionView(db.prepare('SELECT * FROM focus_sessions WHERE id = ?').get(id), nowMs);
  });
}

// The live session, settled first, so a session that finished while nobody was looking is recorded.
export function activeFocus(userId, today, nowMs = Date.now()) {
  return transaction(() => {
    const live = liveRow(userId);
    if (!live) return null;
    const row = settleSession(userId, live, nowMs, today);
    return isLive(row) ? sessionView(row, nowMs) : null;
  });
}

// Finished sessions, newest first, with totals.
export function focusHistory(userId, nowMs = Date.now(), limit = 50) {
  const rows = db.prepare(`
    SELECT * FROM focus_sessions WHERE user_id = ? AND status IN ('completed', 'stopped')
    ORDER BY id DESC LIMIT ?
  `).all(userId, limit);
  return rows.map((row) => sessionView(row, nowMs));
}

// Focus totals used by achievements and My Growth. Only finished sessions count.
export function focusTotals(userId, sinceDay = null) {
  const params = [userId];
  let where = `user_id = ? AND status IN ('completed', 'stopped')`;
  if (sinceDay) {
    where += ' AND day >= ?';
    params.push(sinceDay);
  }
  const row = db.prepare(`
    SELECT COUNT(*) AS sessions,
           SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed,
           COALESCE(SUM(credited_seconds), 0) AS seconds
    FROM focus_sessions WHERE ${where}
  `).get(...params);
  return {
    sessions: Number(row.sessions),
    completed: Number(row.completed ?? 0),
    minutes: Math.round((Number(row.seconds) / 60) * 100) / 100
  };
}

// Completed focus sessions on one day. Used by the daily focus quest.
export function completedFocusOn(userId, day) {
  return Number(db.prepare(`SELECT COUNT(*) AS n FROM focus_sessions WHERE user_id = ? AND day = ? AND status = 'completed'`)
    .get(userId, day).n);
}

// Focus time for My Growth, for the days between from and to. Descriptive only: totals and days, no judgement.
export function focusSummary(userId, from, to) {
  const rows = db.prepare(`
    SELECT day, status, credited_seconds FROM focus_sessions
    WHERE user_id = ? AND status IN ('completed', 'stopped') AND day >= ? AND day <= ?
    ORDER BY day
  `).all(userId, from, to);
  const byDay = new Map();
  let seconds = 0;
  let completed = 0;
  let stopped = 0;
  for (const row of rows) {
    const entry = byDay.get(row.day) ?? { day: row.day, minutes: 0, sessions: 0 };
    entry.minutes += Number(row.credited_seconds) / 60;
    entry.sessions += 1;
    byDay.set(row.day, entry);
    seconds += Number(row.credited_seconds);
    if (row.status === 'completed') completed += 1;
    else stopped += 1;
  }
  const days = [...byDay.values()].map((entry) => ({ ...entry, minutes: Math.round(entry.minutes * 100) / 100 }));
  const minutes = Math.round((seconds / 60) * 100) / 100;
  return {
    from,
    to,
    minutes,
    completed,
    stopped,
    activeDays: days.length,
    days,
    summary: rows.length === 0
      ? 'No focus sessions in this period yet.'
      : `You focused for ${minutes} minutes across ${days.length} ${days.length === 1 ? 'day' : 'days'}, finishing ${completed} ${completed === 1 ? 'session' : 'sessions'}.`
  };
}
