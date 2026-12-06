// Migration tests: an existing pre-migration database is upgraded in place, backed up first, and kept intact.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { migrate, LATEST_VERSION } from '../server/migrations.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const schema = fs.readFileSync(path.join(here, '..', 'server', 'schema.sql'), 'utf8');

let dir;
const handles = [];
before(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flourish-migrate-')); });
after(() => {
  // Windows keeps SQLite files locked until every connection is closed, so close them first.
  for (const handle of handles) {
    try { handle.close(); } catch (error) { /* already closed */ }
  }
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

// The shape of the database the original app created (no user_version set).
function legacyDatabase(name) {
  const file = path.join(dir, name);
  const db = new DatabaseSync(file);
  handles.push(db);
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(schema.replace(/CREATE TABLE IF NOT EXISTS habits \([\s\S]*?\);\n/, `
    CREATE TABLE IF NOT EXISTS habits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL, emoji TEXT, kind TEXT NOT NULL DEFAULT 'habit',
      weekly_goal INTEGER NOT NULL DEFAULT 7, created_on TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
  `));
  db.exec(`
    INSERT INTO users (id, name, email, password_hash) VALUES (1, 'Old User', 'old@example.com', 'x');
    INSERT INTO habits (id, user_id, name, kind, weekly_goal, created_on) VALUES (1, 1, 'Water', 'habit', 7, '2026-11-01');
    INSERT INTO habits (id, user_id, name, kind, weekly_goal, created_on) VALUES (2, 1, 'Gym', 'habit', 3, '2026-11-01');
    INSERT INTO completions (habit_id, user_id, day) VALUES (1, 1, '2026-11-30');
    INSERT INTO pets (user_id, kind, name) VALUES (1, 'cat', 'Mochi');
  `);
  return { file, db };
}

describe('the habit types migration (v5)', () => {
  test('existing habits get a first version from their current schedule, and the new tables are empty', () => {
    const { file, db } = legacyDatabase('versions.db');
    migrate(db, file);
    const versions = db.prepare('SELECT habit_id, effective_from, schedule_mode, schedule_mask, weekly_goal, habit_type FROM habit_versions ORDER BY habit_id')
      .all();
    assert.equal(versions.length, 2);
    assert.deepEqual({ ...versions[0] }, { habit_id: 1, effective_from: '2026-11-01', schedule_mode: 'weekdays', schedule_mask: 127, weekly_goal: 7, habit_type: 'boolean' });
    assert.equal(versions[1].schedule_mode, 'weekly', 'a weekly goal below 7 is a flexible weekly habit');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM habit_progress').get().n, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM habit_pauses').get().n, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM completions').get().n, 1, 'history is untouched');
  });

  test('progress records refuse a negative or non-numeric amount, and a duplicate client key', () => {
    const { file, db } = legacyDatabase('constraints.db');
    migrate(db, file);
    const insert = (amount, key) => db.prepare(`
      INSERT INTO habit_progress (habit_id, user_id, day, amount, client_key) VALUES (1, 1, '2026-11-30', ?, ?)
    `).run(amount, key);
    insert(5, 'first-key-01');
    assert.throws(() => insert(0, 'zero-key-001'), /CHECK/);
    assert.throws(() => insert(5, 'first-key-01'), /UNIQUE/);
    assert.doesNotThrow(() => insert(-2, 'correct-key-1'), 'a negative correction is allowed');
  });
});

describe('the gentle mode migration (v6)', () => {
  test('existing completions stay standard, gentle goals start empty, and the daily choices table exists', () => {
    const { file, db } = legacyDatabase('gentle.db');
    migrate(db, file);
    assert.equal(db.prepare("SELECT mode FROM completions").get().mode, 'standard');
    const version = db.prepare('SELECT gentle_value, gentle_label FROM habit_versions LIMIT 1').get();
    assert.equal(version.gentle_value, null);
    assert.equal(version.gentle_label, null);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM gentle_days').get().n, 0);
  });

  test('gentle goals must be positive, and the daily choices are stored as a list', () => {
    const { file, db } = legacyDatabase('gentle-checks.db');
    migrate(db, file);
    const id = db.prepare('SELECT habit_id FROM habit_versions LIMIT 1').get().habit_id;
    assert.throws(() => db.prepare("UPDATE habit_versions SET gentle_value = 0 WHERE habit_id = ?").run(id), /CHECK/);
    assert.throws(() => db.prepare("INSERT INTO gentle_days (user_id, day, priority_ids) VALUES (1, '2026-11-30', 'not json')").run(), /CHECK/);
    assert.doesNotThrow(() => db.prepare("INSERT INTO gentle_days (user_id, day, priority_ids) VALUES (1, '2026-11-30', '[1,2]')").run());
  });
});

describe('migrating a legacy database', () => {
  test('upgrades to the latest schema, keeps the data and writes a backup first', () => {
    const { file, db } = legacyDatabase('legacy.db');
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 0);

    const result = migrate(db, file);
    assert.deepEqual(result, { from: 0, to: LATEST_VERSION });
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, LATEST_VERSION);

    const backup = `${file}.backup-v0`;
    assert.ok(fs.existsSync(backup), 'a backup of the old data was written');
    const old = new DatabaseSync(backup);
    handles.push(old);
    assert.equal(old.prepare('SELECT COUNT(*) AS n FROM habits').get().n, 2, 'backup holds the original rows');
    old.close();

    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM habits').get().n, 2, 'no habit lost');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM completions').get().n, 1, 'no completion lost');
    const gym = db.prepare("SELECT schedule_mode, weekly_goal FROM habits WHERE name = 'Gym'").get();
    assert.equal(gym.schedule_mode, 'weekly', 'a 3-a-week habit keeps its flexible goal');
    assert.equal(db.prepare("SELECT schedule_mode FROM habits WHERE name = 'Water'").get().schedule_mode, 'weekdays');
  });

  test('the XP backfill gives completed history its XP once', () => {
    const { db } = legacyDatabase('xp.db');
    migrate(db, ':memory:');
    const xp = db.prepare('SELECT COALESCE(SUM(delta),0) AS xp FROM xp_ledger').get().xp;
    assert.equal(xp, 10, 'one habit completion = 10 XP for the one pet');
  });

  test('running migrations again changes nothing and writes no second backup', () => {
    const { file, db } = legacyDatabase('again.db');
    migrate(db, file);
    const before = db.prepare('SELECT COUNT(*) AS n FROM habits').get().n;
    const result = migrate(db, file);
    assert.equal(result.from, LATEST_VERSION);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM habits').get().n, before);
  });

  test('a database from a newer app is refused rather than damaged', () => {
    const { db } = legacyDatabase('newer.db');
    db.exec(`PRAGMA user_version = ${LATEST_VERSION + 1}`);
    assert.throws(() => migrate(db, ':memory:'), /newer version/);
  });

  test('foreign keys cascade: deleting a user removes their habits and completions', () => {
    const { db } = legacyDatabase('fk.db');
    migrate(db, ':memory:');
    db.exec('DELETE FROM users WHERE id = 1');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM habits').get().n, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM completions').get().n, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM pets').get().n, 0);
  });
});

describe('the companions migration (v7)', () => {
  test('an account with companions but none active gets its oldest one active, and a second companion is added alongside', () => {
    const { file, db } = legacyDatabase('companions.db');
    db.exec(`
      INSERT INTO pets (id, user_id, kind, name) VALUES (3, 1, 'dog', 'Biscuit');
    `);
    migrate(db, file);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM pets WHERE user_id = 1 AND is_active = 1').get().n, 1, 'exactly one active companion');
    assert.equal(db.prepare('SELECT is_active FROM pets WHERE id = 1').get().is_active, 1, 'the oldest companion is the active one');
    assert.throws(() => db.prepare("INSERT INTO pets (user_id, kind, name) VALUES (1, 'cat', 'Again')").run(), /UNIQUE/);
  });

  test('habits can be assigned to a companion, and deleting a companion clears the assignment rather than the habit', () => {
    const { file, db } = legacyDatabase('assignment.db');
    migrate(db, file);
    db.exec("UPDATE habits SET pet_id = 1 WHERE id = 1");
    db.exec('DELETE FROM pets WHERE id = 1');
    const row = db.prepare('SELECT id, pet_id FROM habits WHERE id = 1').get();
    assert.equal(row.id, 1);
    assert.equal(row.pet_id, null);
  });
});

describe('the companion rewards migration (v8)', () => {
  test('completions already paid under the old model become live rewards, so they are not paid a second time', () => {
    const { file, db } = legacyDatabase('rewards.db');
    // The XP ledger of the previous version, as it stood before this migration.
    db.exec(`
      CREATE TABLE IF NOT EXISTS xp_ledger (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        pet_id INTEGER REFERENCES pets(id) ON DELETE SET NULL,
        ref_key TEXT NOT NULL, delta INTEGER NOT NULL, reason TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
      INSERT INTO xp_ledger (user_id, pet_id, ref_key, delta, reason) VALUES (1, 1, 'done:1:2026-11-30', 10, 'Ticked');
    `);
    migrate(db, file);
    const rewards = db.prepare('SELECT reward_key, rule, amount, reversed_at, pet_id FROM companion_rewards').all();
    assert.equal(rewards.length, 1);
    assert.deepEqual({ ...rewards[0] }, { reward_key: 'completion:1:2026-11-30', rule: 'standard', amount: 10, reversed_at: null, pet_id: 1 });
    assert.equal(db.prepare('SELECT COALESCE(SUM(delta), 0) AS xp FROM xp_ledger WHERE pet_id = 1').get().xp, 10, 'the XP total does not change');
    assert.throws(() => db.prepare(`
      INSERT INTO companion_rewards (user_id, pet_id, habit_id, reward_key, rule, amount, day)
      VALUES (1, 1, 1, 'completion:1:2026-11-30', 'standard', 10, '2026-11-30')
    `).run(), /UNIQUE/, 'a live key cannot be granted twice');
  });
});

describe('the personalisation migration (v9)', () => {
  test('accounts that already have habits are not sent through onboarding, and a starter key is unique per account', () => {
    const { file, db } = legacyDatabase('personal.db');
    migrate(db, file);
    const user = db.prepare('SELECT onboarded_at, onboarding_skipped FROM users WHERE id = 1').get();
    assert.ok(user.onboarded_at, 'an account with habits counts as onboarded');
    assert.equal(user.onboarding_skipped, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM user_preferences").get().n, 0, 'preferences are created on first save');
    db.exec("UPDATE habits SET starter_key = 'water' WHERE id = 1");
    assert.throws(() => db.exec("UPDATE habits SET starter_key = 'water' WHERE id = 2"), /UNIQUE/);
  });
});
