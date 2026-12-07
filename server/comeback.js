// The comeback experience. After a break of BREAK_DAYS or more, the account is welcomed back: history is shown as
// still there, and an optional small restart plan can be started (or left alone). A plan only highlights up to three
// habits for a week. It never changes a schedule or a goal, and it never counts a missed day against anyone.
import { db } from './db.js';
import { buildLog, completionEvents, isEligible, isScheduled } from './stats.js';
import { addDays, diffDays } from './dates.js';
import { BREAK_DAYS, accountData } from './achievements.js';
import { GameError, coinBalance } from './bloom.js';

export const PLAN_DAYS = 7;
export const PLAN_MAX_HABITS = 3;

const WELCOMES = [
  'Welcome back. Everything you built is still here.',
  'Hello again. Nothing you did was lost while you were away.',
  'Good to see you. Pick up wherever feels right today.',
  'Welcome back. A fresh start is still a start.'
];

function eventsOf(data) {
  return completionEvents(data.habits, buildLog(data.completions, data.progress), data.today);
}

function lastDayBefore(events, today) {
  return events.filter((event) => event.day <= today).reduce((max, event) => (max === null || event.day > max ? event.day : max), null);
}

// The habits offered for a restart: active daily habits due today first, then the rest, at most PLAN_MAX_HABITS.
function candidatesFor(data) {
  const active = data.habits.filter((habit) => habit.kind === 'habit' && !habit.archived_on);
  const due = active.filter((habit) => isEligible(habit, data.today, data.rest) && isScheduled(habit, data.today));
  const rest = active.filter((habit) => !due.includes(habit));
  return [...due, ...rest].slice(0, PLAN_MAX_HABITS).map((habit) => ({ id: habit.id, name: habit.name, emoji: habit.emoji ?? '🌿' }));
}

function planProgress(plan, events, today) {
  const end = addDays(plan.started_on, PLAN_DAYS - 1);
  const habitIds = JSON.parse(plan.habit_ids);
  const doneDays = new Set();
  for (const event of events) {
    if (habitIds.includes(event.habitId) && event.day >= plan.started_on && event.day <= today && event.day <= end) {
      doneDays.add(`${event.habitId}:${event.day}`);
    }
  }
  return { habitIds, done: doneDays.size, possible: habitIds.length * Math.min(PLAN_DAYS, diffDays(plan.started_on, today) + 1), endsOn: end, finished: today > end };
}

export function comebackView(userId, today) {
  const data = accountData(userId, today);
  const events = eventsOf(data);
  const last = lastDayBefore(events, today);
  if (last === null) return { away: false, welcome: false };
  const daysAway = diffDays(last, today);

  // A started plan runs for its whole week, even after the person has come back and the break is over.
  const running = db.prepare(`SELECT break_day, habit_ids, started_on FROM comeback_plans
    WHERE user_id = ? AND status = 'started' ORDER BY started_on DESC LIMIT 1`).get(userId);
  if (running && today <= addDays(running.started_on, PLAN_DAYS - 1)) {
    const progress = planProgress(running, events, today);
    const names = data.habits.filter((habit) => progress.habitIds.includes(habit.id)).map((habit) => ({ id: habit.id, name: habit.name, emoji: habit.emoji ?? '🌿' }));
    return {
      away: true, welcome: false, breakDay: running.break_day, daysAway,
      plan: { status: 'started', habits: names, startedOn: running.started_on, endsOn: progress.endsOn, done: progress.done, possible: progress.possible, finished: progress.finished }
    };
  }

  if (daysAway < BREAK_DAYS) return { away: false, welcome: false };

  const record = db.prepare('SELECT status, habit_ids, started_on FROM comeback_plans WHERE user_id = ? AND break_day = ?').get(userId, last);
  const companion = db.prepare('SELECT name FROM pets WHERE user_id = ? ORDER BY is_active DESC, id LIMIT 1').get(userId);
  const achievements = db.prepare('SELECT COUNT(*) AS n FROM user_achievements WHERE user_id = ?').get(userId).n;
  const habitEvents = events.filter((event) => event.kind === 'habit').length;

  let plan = { status: 'offer', habits: candidatesFor(data) };
  if (record && record.status === 'dismissed') plan = { status: 'dismissed' };
  if (record && record.status === 'started') {
    const progress = planProgress(record, events, today);
    const names = data.habits.filter((habit) => progress.habitIds.includes(habit.id)).map((habit) => ({ id: habit.id, name: habit.name, emoji: habit.emoji ?? '🌿' }));
    plan = { status: 'started', habits: names, startedOn: record.started_on, endsOn: progress.endsOn, done: progress.done, possible: progress.possible, finished: progress.finished };
  }

  return {
    away: true,
    welcome: true,
    breakDay: last,
    daysAway,
    message: WELCOMES[daysAway % WELCOMES.length],
    reassurance: 'Your progress is safe. Nothing was taken away while you were away.',
    companion: companion ? companion.name : null,
    kept: { completions: habitEvents, achievements, coins: coinBalance(userId) },
    plan
  };
}

// Starts the restart plan for the current break. One decision per break: starting or dismissing it settles it.
export function startPlan(userId, habitIds, today) {
  const view = comebackView(userId, today);
  if (!view.away) throw new GameError(409, 'There is no break to restart from.');
  if (view.plan.status !== 'offer') throw new GameError(409, 'This restart has already been decided.');
  if (!Array.isArray(habitIds) || habitIds.length < 1 || habitIds.length > PLAN_MAX_HABITS) {
    throw new GameError(400, `Choose between one and ${PLAN_MAX_HABITS} habits for the restart.`);
  }
  const ids = [...new Set(habitIds.map((id) => Number(id)))];
  if (ids.some((id) => !Number.isInteger(id))) throw new GameError(400, 'Choose habits from your list.');
  const owned = new Set(db.prepare('SELECT id FROM habits WHERE user_id = ? AND kind = ? AND archived_on IS NULL').all(userId, 'habit').map((row) => row.id));
  if (ids.some((id) => !owned.has(id))) throw new GameError(400, 'Choose habits from your list.');
  db.prepare(`INSERT INTO comeback_plans (user_id, break_day, status, habit_ids, started_on) VALUES (?, ?, 'started', ?, ?)`)
    .run(userId, view.breakDay, JSON.stringify(ids), today);
  return comebackView(userId, today);
}

export function dismissPlan(userId, today) {
  const view = comebackView(userId, today);
  if (!view.away) throw new GameError(409, 'There is no break to restart from.');
  if (view.plan.status !== 'offer') throw new GameError(409, 'This restart has already been decided.');
  db.prepare(`INSERT INTO comeback_plans (user_id, break_day, status) VALUES (?, ?, 'dismissed')`).run(userId, view.breakDay);
  return comebackView(userId, today);
}
