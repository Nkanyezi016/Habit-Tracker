// The account's data export: everything Flourish holds about one user, and nothing that belongs to anyone else.
// Secrets and device identifiers are left out: the password hash, sign-in sessions, and push subscription endpoints.
import { db } from './db.js';

export const EXPORT_FORMAT = 'flourish-export';
export const EXPORT_VERSION = 1;

// Reminder bookkeeping (what was sent, and when) is not part of anyone's data, so it is left out.
const EXCLUDED_TABLES = new Set(['sessions', 'push_subscriptions', 'settings', 'users', 'schema_meta', 'reminder_sent']);

function tablesWithOwnership() {
  return db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()
    .map((row) => row.name)
    .filter((name) => !EXCLUDED_TABLES.has(name));
}

function columnsOf(table) {
  return db.prepare(`PRAGMA table_info(${table})`).all().map((column) => column.name);
}

// Rows for one table, found through the user (user_id) or through one of their habits (habit_id).
function rowsFor(table, userId) {
  const columns = columnsOf(table);
  if (columns.includes('user_id')) {
    return db.prepare(`SELECT * FROM ${table} WHERE user_id = ? ORDER BY rowid`).all(userId);
  }
  if (columns.includes('habit_id')) {
    return db.prepare(`SELECT * FROM ${table} WHERE habit_id IN (SELECT id FROM habits WHERE user_id = ?) ORDER BY rowid`).all(userId);
  }
  return null;
}

export function buildExport(userId, now = new Date()) {
  const account = db.prepare(`
    SELECT id, name, email, avatar, gentle_mode, is_demo, created_at, onboarded_at, onboarding_skipped
    FROM users WHERE id = ?
  `).get(userId);
  const data = {};
  for (const table of tablesWithOwnership()) {
    const rows = rowsFor(table, userId);
    if (rows !== null) data[table] = rows;
  }
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: now.toISOString(),
    note: 'Everything Flourish holds for this account. Passwords, sign-in sessions and reminder device endpoints are not included.',
    account,
    data
  };
}
