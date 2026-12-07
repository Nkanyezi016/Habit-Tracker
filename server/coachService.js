// The coach with the database: reads the history, applies a change only when the person has accepted it, records
// every decision, and runs habit experiments that can be kept or undone.
import { db, transaction } from './db.js';
import { loadHabitGraph, loadCompletions, loadProgress, loadRest, writeVersion, readConfig } from './habits.js';
import { readPrefs } from './prefs.js';
import { configOn } from './stats.js';
import { addDays } from './dates.js';
import { suggestions, visibleInsights, GENERAL_SUGGESTIONS, experimentResult, SNOOZE_DAYS, MAX_VISIBLE, MIN_TOTAL, WINDOW_DAYS } from './coach.js';

export const TIME_OF_DAY = ['morning', 'afternoon', 'evening', 'anytime'];
export const DECISIONS = ['accept', 'customise', 'experiment', 'dismiss', 'snooze'];
export const EXPERIMENT_DAYS = 14;

export class CoachError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function inputsFor(userId, today) {
  return {
    habits: loadHabitGraph(userId),
    completions: loadCompletions(userId),
    progress: loadProgress(userId),
    rest: loadRest(userId),
    today,
    prefs: readPrefs(userId)
  };
}

function decisionsFor(userId) {
  return new Map(db.prepare('SELECT rec_key, status, until FROM coach_decisions WHERE user_id = ?').all(userId)
    .map((row) => [row.rec_key, { status: row.status, until: row.until }]));
}

// A running experiment whose two weeks are over waits for the person to keep or undo it.
function endFinishedExperiments(userId, today) {
  db.prepare("UPDATE habit_experiments SET status = 'ended' WHERE user_id = ? AND status = 'running' AND ends_on < ?")
    .run(userId, today);
}

function publicInsight(item) {
  return {
    key: item.key, rule: item.rule, habitId: item.habitId,
    pattern: item.pattern, data: item.data, explanation: item.explanation, action: item.action
  };
}

function experimentsFor(userId, inputs) {
  const rows = db.prepare('SELECT * FROM habit_experiments WHERE user_id = ? ORDER BY id DESC LIMIT 12').all(userId);
  return rows.map((row) => {
    const habit = inputs.habits.find((item) => item.id === row.habit_id);
    const result = habit
      ? experimentResult({
        habits: inputs.habits, completions: inputs.completions, progress: inputs.progress, rest: inputs.rest,
        today: inputs.today, habitId: row.habit_id, startedOn: row.started_on, endsOn: row.ends_on
      })
      : null;
    return {
      id: row.id, habitId: row.habit_id, habitName: habit?.name ?? 'A habit', kind: row.kind,
      before: JSON.parse(row.before), after: JSON.parse(row.after),
      startedOn: row.started_on, endsOn: row.ends_on, status: row.status, result
    };
  });
}

export function coachView(userId, today) {
  endFinishedExperiments(userId, today);
  const inputs = inputsFor(userId, today);
  const { items, windowOpps } = suggestions(inputs);
  const enough = windowOpps >= MIN_TOTAL;
  const visible = enough ? visibleInsights(items, decisionsFor(userId), today) : [];
  return {
    mode: enough ? 'personal' : 'general',
    windowDays: WINDOW_DAYS,
    opportunities: windowOpps,
    minimum: MIN_TOTAL,
    message: enough
      ? null
      : `Recommendations become more personal as you keep ticking. The coach needs ${MIN_TOTAL} scheduled days in the last ${WINDOW_DAYS} before it makes claims about your habits. You have ${windowOpps} so far.`,
    insights: enough ? visible.slice(0, MAX_VISIBLE).map(publicInsight) : GENERAL_SUGGESTIONS,
    experiments: experimentsFor(userId, inputs)
  };
}

// The values the person may set when customising. Each one is checked here, whatever the page sent.
function checkedValues(item, values, decision) {
  const proposal = { ...item.action.proposal };
  if (decision !== 'customise') return proposal;
  const editable = item.action.editable || {};
  for (const key of Object.keys(editable)) {
    if (values[key] === undefined) continue;
    const raw = Number(values[key]);
    const { min, max } = editable[key];
    if (!Number.isFinite(raw) || raw < min || raw > max) throw new CoachError(400, `Choose a value between ${min} and ${max}.`);
    proposal[key] = key === 'weeklyGoal' ? Math.round(raw) : Math.round(raw * 100) / 100;
  }
  if (values.timeOfDay !== undefined) {
    if (!TIME_OF_DAY.includes(values.timeOfDay)) throw new CoachError(400, 'Choose morning, afternoon, evening or any time.');
    proposal.timeOfDay = values.timeOfDay;
  }
  return proposal;
}

function ownedHabit(userId, habitId) {
  const habit = loadHabitGraph(userId, habitId)[0];
  if (!habit) throw new CoachError(404, 'That habit was not found.');
  if (habit.archived_on) throw new CoachError(409, 'Restore this habit before changing it.');
  return habit;
}

// Snapshot of what a change replaces, so an experiment can be undone exactly.
function snapshotFor(item, habit, today) {
  if (item.action.kind === 'time' || item.action.proposal.timeOfDay) return { timeOfDay: habit.time_of_day || 'anytime' };
  const cfg = configOn(habit, today);
  return { config: cfg };
}

// Applies a proposal to a habit from today. Schedule and target changes are versioned, so past days keep their rules.
function applyProposal(habit, proposal, today) {
  if (proposal.timeOfDay !== undefined) {
    db.prepare('UPDATE habits SET time_of_day = ? WHERE id = ? AND user_id = ?').run(proposal.timeOfDay, habit.id, habit.user_id);
    return;
  }
  const body = {};
  if (proposal.scheduleMode !== undefined) body.scheduleMode = proposal.scheduleMode;
  if (proposal.weeklyGoal !== undefined) body.weeklyGoal = proposal.weeklyGoal;
  if (proposal.targetValue !== undefined) body.targetValue = proposal.targetValue;
  writeVersion(habit, today, readConfig(body, configOn(habit, today)));
}

function recordDecision(userId, key, status, until, detail, today) {
  db.prepare(`
    INSERT INTO coach_decisions (user_id, rec_key, status, until, detail, decided_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, rec_key) DO UPDATE SET status = excluded.status, until = excluded.until,
      detail = excluded.detail, decided_at = excluded.decided_at
  `).run(userId, key, status, until, JSON.stringify(detail), `${today}T00:00:00.000Z`);
}

export function decide(userId, key, body, today) {
  const decision = String(body.decision ?? '');
  if (!DECISIONS.includes(decision)) throw new CoachError(400, 'Choose accept, customise, experiment, snooze or dismiss.');
  const values = body.values && typeof body.values === 'object' ? body.values : {};
  const inputs = inputsFor(userId, today);
  const { items, windowOpps } = suggestions(inputs);
  if (windowOpps < MIN_TOTAL) throw new CoachError(409, 'Recommendations are not personal yet, so there is nothing to decide.');
  const item = items.find((candidate) => candidate.key === key);
  if (!item) throw new CoachError(404, 'That suggestion is no longer here.');

  if (decision === 'dismiss') {
    recordDecision(userId, key, 'dismissed', null, {}, today);
    return coachView(userId, today);
  }
  if (decision === 'snooze') {
    recordDecision(userId, key, 'snoozed', addDays(today, SNOOZE_DAYS), {}, today);
    return coachView(userId, today);
  }

  // Everything else changes something, or records that the person has seen it.
  const noChange = item.action.type === 'none' || item.action.type === 'review';
  if (noChange) {
    recordDecision(userId, key, 'accepted', null, {}, today);
    return coachView(userId, today);
  }

  const proposal = checkedValues(item, values, decision === 'experiment' ? 'accept' : decision);
  const habit = ownedHabit(userId, item.habitId ?? item.action.habitId);

  if (decision === 'experiment') {
    const running = db.prepare("SELECT id FROM habit_experiments WHERE user_id = ? AND rec_key = ? AND status = 'running'").get(userId, key);
    if (running) throw new CoachError(409, 'This experiment is already running.');
    transaction(() => {
      const before = snapshotFor(item, habit, today);
      applyProposal(habit, proposal, today);
      const kind = proposal.timeOfDay !== undefined ? 'time' : proposal.targetValue !== undefined ? 'target' : 'schedule';
      const info = db.prepare(`
        INSERT INTO habit_experiments (user_id, habit_id, rec_key, kind, before, after, started_on, ends_on)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(userId, habit.id, key, kind, JSON.stringify(before), JSON.stringify(proposal), today, addDays(today, EXPERIMENT_DAYS - 1));
      recordDecision(userId, key, 'accepted', null, { experimentId: Number(info.lastInsertRowid) }, today);
    });
    return coachView(userId, today);
  }

  transaction(() => {
    const before = snapshotFor(item, habit, today);
    applyProposal(habit, proposal, today);
    recordDecision(userId, key, decision === 'customise' ? 'customised' : 'accepted', null,
      { applied: proposal, before }, today);
  });
  return coachView(userId, today);
}

// Keep a finished or running experiment as it is.
export function keepExperiment(userId, id, today) {
  const row = db.prepare('SELECT * FROM habit_experiments WHERE id = ? AND user_id = ?').get(id, userId);
  if (!row) throw new CoachError(404, 'That experiment was not found.');
  if (row.status === 'reverted') throw new CoachError(409, 'This experiment was already undone.');
  db.prepare("UPDATE habit_experiments SET status = 'kept' WHERE id = ?").run(id);
  return coachView(userId, today);
}

// Undo an experiment: the settings it replaced come back, from today.
export function revertExperiment(userId, id, today) {
  const row = db.prepare('SELECT * FROM habit_experiments WHERE id = ? AND user_id = ?').get(id, userId);
  if (!row) throw new CoachError(404, 'That experiment was not found.');
  if (row.status === 'reverted') throw new CoachError(409, 'This experiment was already undone.');
  transaction(() => {
    const habit = ownedHabit(userId, row.habit_id);
    const before = JSON.parse(row.before);
    if (before.timeOfDay !== undefined) {
      db.prepare('UPDATE habits SET time_of_day = ? WHERE id = ? AND user_id = ?').run(before.timeOfDay, habit.id, userId);
    } else if (before.config) {
      writeVersion(habit, today, before.config);
    }
    db.prepare("UPDATE habit_experiments SET status = 'reverted' WHERE id = ?").run(id);
  });
  return coachView(userId, today);
}

// The first suggestion for the board's summary.
export function coachHeadline(userId, today) {
  const view = coachView(userId, today);
  return { mode: view.mode, message: view.message, insight: view.insights[0] ?? null };
}
