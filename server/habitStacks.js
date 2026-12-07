// Habit stacks: "After I [existing routine], I will [new habit]." Each stack belongs to one habit, and a habit has at most
// one live stack. Obstacles are short notes about what got in the way, kept against a habit and a day, and can be
// removed by the person at any time. Small steps are an optional, smaller version of the habit to fall back on.
import { db, transaction } from './db.js';
import { loadHabitGraph } from './habits.js';
import { GameError } from './bloom.js';

const OBSTACLES_SHOWN = 5;

function cleanText(value, { min = 0, max, label, optional = false }) {
  if (value === undefined || value === null || value === '') {
    if (optional) return null;
    throw new GameError(400, `${label} is needed.`);
  }
  if (typeof value !== 'string') throw new GameError(400, `${label} must be text.`);
  const text = value.trim().replace(/\s+/g, ' ');
  if (text.length < min && !(optional && text.length === 0)) throw new GameError(400, `${label} is too short.`);
  if (text.length > max) throw new GameError(400, `${label} can be at most ${max} characters.`);
  return text.length ? text : null;
}

function activeHabit(userId, habitId) {
  const id = Number(habitId);
  const habit = Number.isInteger(id) ? loadHabitGraph(userId, id)[0] : null;
  if (!habit || habit.kind !== 'habit' || habit.archived_on) throw new GameError(400, 'Choose an active habit.');
  return habit;
}

function obstaclesFor(userId, habitId) {
  return db.prepare(`
    SELECT id, day, note FROM habit_obstacles
    WHERE user_id = ? AND habit_id = ? ORDER BY day DESC, id DESC LIMIT ?
  `).all(userId, habitId, OBSTACLES_SHOWN);
}

function stackView(userId, row) {
  const habit = db.prepare('SELECT name, emoji FROM habits WHERE id = ?').get(row.habit_id);
  return {
    id: row.id,
    habitId: row.habit_id,
    habitName: habit ? habit.name : null,
    habitEmoji: habit ? habit.emoji : null,
    anchor: row.anchor,
    action: row.action,
    smallStep: row.small_step ?? null,
    obstacles: obstaclesFor(userId, row.habit_id)
  };
}

// Every live stack for the person, in the order they were made.
export function listStacks(userId) {
  const rows = db.prepare('SELECT * FROM habit_stacks WHERE user_id = ? AND archived_on IS NULL ORDER BY id').all(userId);
  return rows.map((row) => stackView(userId, row));
}

// The live stacks keyed by habit, for the Today view.
export function stacksByHabit(userId) {
  const map = new Map();
  for (const stack of listStacks(userId)) map.set(stack.habitId, stack);
  return map;
}

function readStackFields(body, { partial = false } = {}) {
  const out = {};
  if (!partial || body.anchor !== undefined) out.anchor = cleanText(body.anchor, { min: 2, max: 120, label: 'The routine you already do' });
  if (!partial || body.action !== undefined) out.action = cleanText(body.action, { min: 2, max: 120, label: 'The new habit' });
  if (body.smallStep !== undefined) out.small_step = cleanText(body.smallStep, { max: 160, label: 'The small step', optional: true });
  return out;
}

// Creates a stack. The routine and the new habit are both required; the small step is optional.
export function createStack(userId, body) {
  const habit = activeHabit(userId, body.habitId);
  const fields = readStackFields(body);
  return transaction(() => {
    const live = db.prepare('SELECT id FROM habit_stacks WHERE user_id = ? AND habit_id = ? AND archived_on IS NULL').get(userId, habit.id);
    if (live) throw new GameError(409, 'This habit already has a habit stack. Edit it instead.');
    const info = db.prepare(`
      INSERT INTO habit_stacks (user_id, habit_id, anchor, action, small_step) VALUES (?, ?, ?, ?, ?)
    `).run(userId, habit.id, fields.anchor, fields.action, fields.small_step ?? null);
    return stackView(userId, db.prepare('SELECT * FROM habit_stacks WHERE id = ?').get(Number(info.lastInsertRowid)));
  });
}

// Edits a stack's wording or small step, or archives it when `archived` is true.
export function updateStack(userId, id, body, today) {
  const row = db.prepare('SELECT * FROM habit_stacks WHERE id = ? AND user_id = ?').get(id, userId);
  if (!row) throw new GameError(404, 'That habit stack was not found.');
  const fields = readStackFields(body, { partial: true });
  if (body.archived !== undefined) fields.archived_on = body.archived ? today : null;
  const keys = Object.keys(fields);
  if (keys.length === 0) return stackView(userId, row);
  const assignments = keys.map((key) => `${key} = ?`).join(', ');
  db.prepare(`UPDATE habit_stacks SET ${assignments} WHERE id = ? AND user_id = ?`).run(...keys.map((key) => fields[key]), id, userId);
  return stackView(userId, db.prepare('SELECT * FROM habit_stacks WHERE id = ?').get(id));
}

export function deleteStack(userId, id) {
  const info = db.prepare('DELETE FROM habit_stacks WHERE id = ? AND user_id = ?').run(id, userId);
  if (info.changes === 0) throw new GameError(404, 'That habit stack was not found.');
  return { ok: true };
}

// Records an obstacle for a habit on a day. Only the person who owns the habit can see or remove it.
export function logObstacle(userId, habitId, body, today) {
  const habit = activeHabit(userId, habitId);
  const note = cleanText(body.note, { min: 1, max: 200, label: 'The obstacle' });
  const day = typeof body.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.day) ? body.day : today;
  const info = db.prepare('INSERT INTO habit_obstacles (user_id, habit_id, day, note) VALUES (?, ?, ?, ?)')
    .run(userId, habit.id, day, note);
  return { id: Number(info.lastInsertRowid), day, note };
}

export function deleteObstacle(userId, id) {
  const info = db.prepare('DELETE FROM habit_obstacles WHERE id = ? AND user_id = ?').run(id, userId);
  if (info.changes === 0) throw new GameError(404, 'That note was not found.');
  return { ok: true };
}

// The sentence a stack reads as, for display and for companion messages.
export function stackSentence(stack) {
  return `After I ${stack.anchor.replace(/^after\s+/i, '')}, I will ${stack.action.replace(/^i will\s+/i, '')}.`;
}
