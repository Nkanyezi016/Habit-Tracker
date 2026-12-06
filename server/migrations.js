// Versioned, backward-compatible database migrations.
// Each migration runs once, inside a transaction, and PRAGMA user_version records the level reached.
// Before any new migration runs on an existing database, a backup copy is written next to it.
import fs from 'node:fs';

function hasColumn(db, table, column) {
  return db.prepare(`PRAGMA table_info(${table})`).all().some((item) => item.name === column);
}

// ALTER TABLE ... ADD COLUMN is additive, so existing rows and data are untouched.
function addColumn(db, table, column, definition) {
  if (!hasColumn(db, table, column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

const MIGRATIONS = [
  {
    version: 1,
    name: 'baseline',
    up(db) {
      // schema.sql creates these tables; older databases may be missing these two columns.
      addColumn(db, 'habits', 'remind_at', 'TEXT');
      addColumn(db, 'push_subscriptions', 'timezone', "TEXT NOT NULL DEFAULT 'UTC'");
    }
  },
  {
    version: 2,
    name: 'Flourish: schedules, gentle mode, companion XP, achievements, coaching',
    up(db) {
      addColumn(db, 'habits', 'category', "TEXT NOT NULL DEFAULT 'general'");
      addColumn(db, 'habits', 'gentle_label', 'TEXT');
      addColumn(db, 'habits', 'schedule_mode', "TEXT NOT NULL DEFAULT 'weekdays' CHECK (schedule_mode IN ('weekdays', 'weekly'))");
      addColumn(db, 'habits', 'schedule_mask', 'INTEGER NOT NULL DEFAULT 127 CHECK (schedule_mask BETWEEN 1 AND 127)');
      addColumn(db, 'habits', 'is_focus', 'INTEGER NOT NULL DEFAULT 0 CHECK (is_focus IN (0, 1))');
      addColumn(db, 'habits', 'paused', 'INTEGER NOT NULL DEFAULT 0 CHECK (paused IN (0, 1))');
      // Habits with a weekly goal below 7 were always "N days a week" habits, so they become flexible weekly targets.
      db.exec("UPDATE habits SET schedule_mode = 'weekly' WHERE kind = 'habit' AND weekly_goal < 7 AND schedule_mode = 'weekdays'");

      addColumn(db, 'completions', 'mode', "TEXT NOT NULL DEFAULT 'standard' CHECK (mode IN ('standard', 'gentle'))");

      addColumn(db, 'pets', 'is_active', 'INTEGER NOT NULL DEFAULT 0 CHECK (is_active IN (0, 1))');
      db.exec('UPDATE pets SET is_active = 1 WHERE id IN (SELECT MIN(id) FROM pets GROUP BY user_id)');

      addColumn(db, 'users', 'is_demo', 'INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0, 1))');
      addColumn(db, 'users', 'gentle_mode', 'INTEGER NOT NULL DEFAULT 0 CHECK (gentle_mode IN (0, 1))');

      db.exec(`
        CREATE TABLE IF NOT EXISTS rest_days (
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          day     TEXT    NOT NULL CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
          PRIMARY KEY (user_id, day)
        );

        -- Every XP change is recorded here. A reward is identified by ref_key, and the net of its rows is what counts.
        CREATE TABLE IF NOT EXISTS xp_ledger (
          id         INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          pet_id     INTEGER REFERENCES pets(id) ON DELETE SET NULL,
          ref_key    TEXT    NOT NULL,
          delta      INTEGER NOT NULL,
          reason     TEXT    NOT NULL,
          created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        );
        CREATE INDEX IF NOT EXISTS idx_xp_user_ref ON xp_ledger(user_id, ref_key);
        CREATE INDEX IF NOT EXISTS idx_xp_user_pet ON xp_ledger(user_id, pet_id);

        CREATE TABLE IF NOT EXISTS user_achievements (
          user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          code        TEXT    NOT NULL,
          unlocked_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
          PRIMARY KEY (user_id, code)
        );

        CREATE TABLE IF NOT EXISTS recommendation_states (
          user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          rec_key    TEXT    NOT NULL,
          status     TEXT    NOT NULL CHECK (status IN ('dismissed', 'snoozed', 'accepted')),
          until      TEXT,
          updated_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
          PRIMARY KEY (user_id, rec_key)
        );
      `);
    }
  },
  {
    // Append-only: migrations 1 and 2 are never edited once released.
    version: 3,
    name: 'archiving, indexes and XP backfill',
    up(db) {
      // Archiving: a habit with archived_on set is hidden from Today and from new days,
      // but its completions stay, so past analysis keeps its history.
      addColumn(db, 'habits', 'archived_on', "TEXT CHECK (archived_on IS NULL OR archived_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]')");
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_habits_user_archived ON habits(user_id, archived_on);
        CREATE INDEX IF NOT EXISTS idx_pets_user ON pets(user_id);
        CREATE INDEX IF NOT EXISTS idx_push_user ON push_subscriptions(user_id);
        CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
        CREATE INDEX IF NOT EXISTS idx_xp_pet_ref ON xp_ledger(pet_id, ref_key);
      `);
      // Completions recorded before the XP ledger existed earn their XP once, now.
      db.exec(`
        INSERT INTO xp_ledger (user_id, pet_id, ref_key, delta, reason)
        SELECT c.user_id, p.id, 'done:' || c.habit_id || ':' || c.day,
               CASE WHEN h.kind = 'activity' THEN 5 ELSE 10 END, 'Backfilled from history'
        FROM completions c
        JOIN habits h ON h.id = c.habit_id
        JOIN pets p ON p.user_id = c.user_id
        WHERE NOT EXISTS (
          SELECT 1 FROM xp_ledger x WHERE x.pet_id = p.id AND x.ref_key = 'done:' || c.habit_id || ':' || c.day
        );
      `);
    }
  },
  {
    // Append-only: when in the day a habit usually happens. Existing habits become 'anytime'.
    version: 4,
    name: 'time of day for habits',
    up(db) {
      addColumn(db, 'habits', 'time_of_day', "TEXT NOT NULL DEFAULT 'anytime' CHECK (time_of_day IN ('morning', 'afternoon', 'evening', 'anytime'))");
    }
  },
  {
    // Append-only: habit types, targets, flexible schedules, pauses and individual progress records.
    // habit_versions is the source of truth for how a habit is scheduled and measured. A new version starts on the
    // day a change is made, so earlier days keep the rules that applied then. The habits table keeps mirror columns
    // for older readers; habits with no versions fall back to those columns.
    version: 5,
    name: 'habit types, versioned schedules and targets, pauses, progress records',
    up(db) {
      addColumn(db, 'habits', 'reason', 'TEXT CHECK (reason IS NULL OR length(reason) <= 200)');
      addColumn(db, 'habits', 'difficulty', "TEXT NOT NULL DEFAULT 'medium' CHECK (difficulty IN ('easy', 'medium', 'hard'))");

      db.exec(`
        CREATE TABLE IF NOT EXISTS habit_versions (
          id             INTEGER PRIMARY KEY AUTOINCREMENT,
          habit_id       INTEGER NOT NULL REFERENCES habits(id) ON DELETE CASCADE,
          user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          effective_from TEXT    NOT NULL CHECK (effective_from GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
          schedule_mode  TEXT    NOT NULL CHECK (schedule_mode IN ('weekdays', 'weekly', 'monthly', 'interval')),
          schedule_mask  INTEGER NOT NULL DEFAULT 127 CHECK (schedule_mask BETWEEN 0 AND 127),
          weekly_goal    INTEGER NOT NULL DEFAULT 7 CHECK (weekly_goal BETWEEN 1 AND 7),
          monthly_goal   INTEGER CHECK (monthly_goal IS NULL OR monthly_goal BETWEEN 1 AND 31),
          interval_days  INTEGER CHECK (interval_days IS NULL OR interval_days BETWEEN 2 AND 30),
          habit_type     TEXT    NOT NULL DEFAULT 'boolean' CHECK (habit_type IN ('boolean', 'quantitative', 'duration', 'reduction')),
          unit           TEXT    CHECK (unit IS NULL OR length(unit) BETWEEN 1 AND 20),
          target_value   REAL    CHECK (target_value IS NULL OR (target_value >= 0 AND target_value <= 100000)),
          stretch_value  REAL    CHECK (stretch_value IS NULL OR (stretch_value >= 0 AND stretch_value <= 100000)),
          created_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
          UNIQUE (habit_id, effective_from)
        );
        CREATE INDEX IF NOT EXISTS idx_habit_versions_habit ON habit_versions(habit_id, effective_from);

        -- A pause covers start_day up to end_day (not included). An open pause has no end_day.
        CREATE TABLE IF NOT EXISTS habit_pauses (
          id        INTEGER PRIMARY KEY AUTOINCREMENT,
          habit_id  INTEGER NOT NULL REFERENCES habits(id) ON DELETE CASCADE,
          user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          start_day TEXT    NOT NULL CHECK (start_day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
          end_day   TEXT    CHECK (end_day IS NULL OR end_day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
          CHECK (end_day IS NULL OR end_day > start_day)
        );
        CREATE INDEX IF NOT EXISTS idx_habit_pauses_habit ON habit_pauses(habit_id);

        -- Individual progress records for quantitative, duration and reduction habits. A day's total is the sum
        -- of its records. Negative records are corrections. client_key makes a repeated request a no-op.
        CREATE TABLE IF NOT EXISTS habit_progress (
          id         INTEGER PRIMARY KEY AUTOINCREMENT,
          habit_id   INTEGER NOT NULL REFERENCES habits(id) ON DELETE CASCADE,
          user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          day        TEXT    NOT NULL CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
          amount     REAL    NOT NULL CHECK (amount <> 0 AND amount BETWEEN -100000 AND 100000),
          source     TEXT    NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'timer')),
          client_key TEXT    NOT NULL CHECK (length(client_key) BETWEEN 8 AND 64),
          created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
          UNIQUE (user_id, client_key)
        );
        CREATE INDEX IF NOT EXISTS idx_habit_progress_habit_day ON habit_progress(habit_id, day);
      `);

      // Every existing habit gets its first version, from the day it was planted, using its current settings.
      db.exec(`
        INSERT INTO habit_versions (habit_id, user_id, effective_from, schedule_mode, schedule_mask, weekly_goal, habit_type)
        SELECT h.id, h.user_id, h.created_on,
               CASE WHEN h.schedule_mode = 'weekly' THEN 'weekly' ELSE 'weekdays' END,
               h.schedule_mask, h.weekly_goal, 'boolean'
        FROM habits h
        WHERE NOT EXISTS (SELECT 1 FROM habit_versions v WHERE v.habit_id = h.id);
      `);
    }
  },
  {
    // Gentle Mode: each habit version can carry a minimum (gentle) goal and a custom gentle wording. Completions record
    // whether a tick was made in standard or gentle form (completions.mode, added in v2, is now used). Daily gentle
    // choices (up to two priority habits per day) are kept in gentle_days. Nothing here changes a standard target.
    version: 6,
    name: 'gentle goals, completion levels and daily gentle choices',
    up(db) {
      addColumn(db, 'habit_versions', 'gentle_value', 'REAL CHECK (gentle_value IS NULL OR (gentle_value > 0 AND gentle_value <= 100000))');
      addColumn(db, 'habit_versions', 'gentle_label', 'TEXT CHECK (gentle_label IS NULL OR length(gentle_label) <= 80)');

      db.exec(`
        CREATE TABLE IF NOT EXISTS gentle_days (
          user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          day         TEXT    NOT NULL CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
          priority_ids TEXT   NOT NULL DEFAULT '[]' CHECK (json_valid(priority_ids)),
          updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
          PRIMARY KEY (user_id, day)
        );
      `);
    }
  },
  {
    version: 7,
    name: 'companions: one per kind, habit assignment, interactions',
    up(db) {
      // Each account owns at most one companion of each kind (the table already enforces it; the index keeps
      // older databases that lack the constraint in line).
      db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_pets_user_kind ON pets(user_id, kind)');

      // Every account with companions has exactly one active one.
      db.exec(`
        UPDATE pets SET is_active = 1
        WHERE id IN (
          SELECT MIN(p.id) FROM pets p
          WHERE NOT EXISTS (SELECT 1 FROM pets a WHERE a.user_id = p.user_id AND a.is_active = 1)
          GROUP BY p.user_id
        )
      `);

      // A habit can be assigned to one of the account's companions. NULL means "the companion for its category".
      addColumn(db, 'habits', 'pet_id', 'INTEGER REFERENCES pets(id) ON DELETE SET NULL');

      db.exec(`
        CREATE TABLE IF NOT EXISTS pet_interactions (
          id         INTEGER PRIMARY KEY,
          user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          pet_id     INTEGER NOT NULL REFERENCES pets(id) ON DELETE CASCADE,
          kind       TEXT    NOT NULL CHECK (kind IN ('tap', 'pet', 'play')),
          created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        );
        CREATE INDEX IF NOT EXISTS idx_pet_interactions_pet ON pet_interactions(user_id, pet_id, created_at);
      `);
    }
  },
  {
    version: 8,
    name: 'companion rewards: one live reward per key, ledger links, legacy backfill',
    up(db) {
      // A reward is granted once and reversed at most once. Its key is unique while it is live, so undoing a
      // completion and completing it again creates a fresh reward rather than a second copy of the old one.
      db.exec(`
        CREATE TABLE IF NOT EXISTS companion_rewards (
          id          INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          pet_id      INTEGER NOT NULL REFERENCES pets(id) ON DELETE CASCADE,
          habit_id    INTEGER REFERENCES habits(id) ON DELETE SET NULL,
          reward_key  TEXT    NOT NULL,
          rule        TEXT    NOT NULL CHECK (rule IN ('standard', 'gentle', 'activity', 'comeback', 'weekly', 'milestone')),
          amount      INTEGER NOT NULL CHECK (amount > 0),
          day         TEXT    NOT NULL,
          created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
          reversed_at TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_rewards_habit ON companion_rewards(user_id, habit_id);
      `);
      db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_rewards_live_key ON companion_rewards(reward_key) WHERE reversed_at IS NULL');
      addColumn(db, 'xp_ledger', 'reward_id', 'INTEGER REFERENCES companion_rewards(id) ON DELETE SET NULL');

      // Completions already paid under the old model become live rewards, so they are never granted a second time.
      // Their ledger rows stay as they are: the account's XP total does not change.
      const legacy = db.prepare(`
        SELECT pet_id, ref_key, SUM(delta) AS net FROM xp_ledger
        WHERE ref_key LIKE 'done:%' AND pet_id IS NOT NULL
        GROUP BY pet_id, ref_key HAVING SUM(delta) > 0
      `).all();
      const habitOf = db.prepare('SELECT id, user_id, kind FROM habits WHERE id = ?');
      const liveKey = db.prepare('SELECT 1 FROM companion_rewards WHERE reward_key = ? AND reversed_at IS NULL');
      const insert = db.prepare(`
        INSERT INTO companion_rewards (user_id, pet_id, habit_id, reward_key, rule, amount, day)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      for (const row of legacy) {
        const [, habitId, day] = row.ref_key.split(':');
        const habit = habitOf.get(Number(habitId));
        if (!habit) continue;
        const key = `completion:${habit.id}:${day}`;
        if (liveKey.get(key)) continue;
        insert.run(habit.user_id, row.pet_id, habit.id, key, habit.kind === 'activity' ? 'activity' : 'standard', Number(row.net), day);
      }
    }
  },
  {
    version: 9,
    name: 'personalisation: preferences, onboarding state, avatars and starter habits',
    up(db) {
      addColumn(db, 'users', 'avatar', 'TEXT');
      addColumn(db, 'users', 'onboarded_at', 'TEXT');
      addColumn(db, 'users', 'onboarding_skipped', 'INTEGER NOT NULL DEFAULT 0');
      db.exec(`
        CREATE TABLE IF NOT EXISTS user_preferences (
          user_id           INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          goals             TEXT    NOT NULL DEFAULT '[]',
          available_minutes INTEGER,
          obstacles         TEXT    NOT NULL DEFAULT '[]',
          preferred_times   TEXT    NOT NULL DEFAULT '[]',
          motivation        TEXT    NOT NULL DEFAULT '[]',
          support_style     TEXT    CHECK (support_style IN ('gentle', 'structured')),
          timezone          TEXT,
          quiet_start       TEXT,
          quiet_end         TEXT,
          reminders_on      INTEGER NOT NULL DEFAULT 1,
          sound_on          INTEGER NOT NULL DEFAULT 0,
          motion            TEXT    NOT NULL DEFAULT 'system' CHECK (motion IN ('system', 'reduced')),
          text_size         TEXT    NOT NULL DEFAULT 'normal' CHECK (text_size IN ('normal', 'large')),
          theme             TEXT    NOT NULL DEFAULT 'light' CHECK (theme IN ('light', 'dark', 'contrast')),
          onboarding_step   INTEGER NOT NULL DEFAULT 1,
          updated_at        TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        );
      `);
      // A starter habit is recorded by its key, so adding the same starter twice is refused.
      addColumn(db, 'habits', 'starter_key', 'TEXT');
      db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_habits_starter ON habits(user_id, starter_key) WHERE starter_key IS NOT NULL');
      // Accounts that already have habits, companions or demo data have used the app, so they are not sent through
      // onboarding. They can still open it from Settings.
      db.exec(`
        UPDATE users SET onboarded_at = created_at
        WHERE onboarded_at IS NULL
          AND (is_demo = 1
               OR id IN (SELECT user_id FROM habits)
               OR id IN (SELECT user_id FROM pets))
      `);
    }
  }
];

export const LATEST_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;

export function migrate(db, dbPath) {
  const { user_version: current } = db.prepare('PRAGMA user_version').get();
  if (current > LATEST_VERSION) {
    throw new Error(`This database was made by a newer version (schema ${current}). This app understands up to ${LATEST_VERSION}.`);
  }
  if (current >= LATEST_VERSION) return { from: current, to: current };

  // Keep a consistent copy of existing data before changing the schema.
  const hasData = db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'users'").get().n > 0
    && db.prepare('SELECT COUNT(*) AS n FROM users').get().n > 0;
  if (hasData && dbPath && dbPath !== ':memory:') {
    const backupPath = `${dbPath}.backup-v${current}`;
    if (!fs.existsSync(backupPath)) {
      db.exec(`VACUUM INTO '${backupPath.replace(/'/g, "''")}'`);
    }
  }

  for (const migration of MIGRATIONS) {
    if (migration.version <= current) continue;
    db.exec('BEGIN IMMEDIATE');
    try {
      migration.up(db);
      db.exec(`PRAGMA user_version = ${migration.version}`);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  return { from: current, to: LATEST_VERSION };
}
