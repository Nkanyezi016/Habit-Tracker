// Demo mode: a throwaway account with two pets, a few habits, three weeks of history and a to-do list.
// Each visit to "Try the demo" creates a fresh account. Demo accounts older than two days are removed.
import crypto from 'node:crypto';
import { db, transaction } from './db.js';
import { hashPassword } from './auth.js';
import { addDays, localDayKey } from './stats.js';
import { settleAll } from './rewards.js';

const DEMO_RETENTION_DAYS = 2;

export function cleanupDemoAccounts(now = new Date()) {
  const cutoff = new Date(now.getTime() - DEMO_RETENTION_DAYS * 86_400_000).toISOString();
  db.prepare('DELETE FROM users WHERE is_demo = 1 AND created_at < ?').run(cutoff);
}

export function createDemoAccount(today = localDayKey(), { maxAccounts = 500 } = {}) {
  cleanupDemoAccounts();
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM users WHERE is_demo = 1').get();
  if (n >= maxAccounts) throw new Error('Demo mode is busy right now. Please try again in a few minutes.');
  const token = crypto.randomBytes(6).toString('hex');
  return transaction(() => {
    const result = db.prepare(`
      INSERT INTO users (name, email, password_hash, is_demo, onboarded_at) VALUES (?, ?, ?, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    `).run('Demo', `demo-${token}@example.com`, hashPassword(crypto.randomBytes(16).toString('hex')));
    const userId = Number(result.lastInsertRowid);

    // Buddies come from habit categories: health brings the puppy, learning the shiba.
    db.prepare('INSERT INTO pets (user_id, kind, name, is_active) VALUES (?, ?, ?, 1)').run(userId, 'dog', 'Biscuit');
    db.prepare('INSERT INTO pets (user_id, kind, name, is_active) VALUES (?, ?, ?, 0)').run(userId, 'shiba', 'Miso');

    const createdOn = addDays(today, -21);
    const insertHabit = db.prepare(`
      INSERT INTO habits (user_id, name, emoji, kind, weekly_goal, remind_at, created_on, schedule_mode, schedule_mask)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const water = Number(insertHabit.run(userId, 'Drink water', '💧', 'habit', 7, '09:00', createdOn, 'weekdays', 127).lastInsertRowid);
    const read = Number(insertHabit.run(userId, 'Read a few pages', '📖', 'habit', 5, null, createdOn, 'weekly', 127).lastInsertRowid);
    const stretch = Number(insertHabit.run(userId, 'Stretch', '🧘', 'habit', 3, null, createdOn, 'weekdays', 1 | 4 | 16).lastInsertRowid);
    const walk = Number(insertHabit.run(userId, 'Walked the dog', '🐾', 'activity', 7, null, addDays(today, -3), 'weekdays', 127).lastInsertRowid);
    const setCategory = db.prepare('UPDATE habits SET category = ? WHERE id = ?');
    setCategory.run('health', water);
    setCategory.run('learning', read);
    setCategory.run('health', stretch);
    setCategory.run('health', walk);

    const complete = db.prepare('INSERT OR IGNORE INTO completions (habit_id, user_id, day) VALUES (?, ?, ?)');
    const tick = (habitId, kind, day, category) => {
      complete.run(habitId, userId, day);
    };
    for (let back = 21; back >= 1; back -= 1) {
      const day = addDays(today, -back);
      const weekday = (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
      if (back % 9 !== 0) tick(water, 'habit', day, 'health');
      if (back % 7 !== 0) tick(read, 'habit', day, 'learning'); // six days a week, so the 5-a-week goal is met
      if (back % 5 !== 0 && [0, 2, 4].includes(weekday)) tick(stretch, 'habit', day, 'health');
    }
    tick(water, 'habit', today, 'health');
    tick(walk, 'activity', addDays(today, -3), 'health');

    settleAll(userId, today);
    const insertTodo = db.prepare('INSERT INTO todos (user_id, day, text, done) VALUES (?, ?, ?, ?)');
    insertTodo.run(userId, today, 'Reply to Sam about Saturday', 0);
    insertTodo.run(userId, today, 'Buy oats', 1);
    insertTodo.run(userId, today, 'Water the plants', 0);

    return userId;
  });
}
