// Opens the SQLite database, applies the base schema, then runs versioned migrations.
// The default file keeps its original name so existing data is kept when upgrading.
// Uses Node's built-in node:sqlite (Node 22.13+), so there is no native build step.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrate } from './migrations.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(here, '..');
export const dbPath = process.env.DB_PATH || path.join(projectRoot, 'data', 'little-by-little.db');

if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });

export const db = new DatabaseSync(dbPath);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');
db.exec(fs.readFileSync(path.join(here, 'schema.sql'), 'utf8'));
migrate(db, dbPath);

// Runs `work` atomically. Writes that must not interleave (rewards, purchases) go through here.
// Nested calls join the outer transaction, so a helper can be safely called from inside another write.
let depth = 0;
export function transaction(work) {
  if (depth > 0) return work();
  depth += 1;
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  } finally {
    depth -= 1;
  }
}
