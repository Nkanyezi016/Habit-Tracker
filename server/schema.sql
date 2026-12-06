-- Flourish: persistence schema (SQLite).
-- Safe to run on every start: every statement is IF NOT EXISTS.

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT    NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  email         TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT    NOT NULL,                       -- scrypt$N$r$p$salt$hash
  created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT    PRIMARY KEY,                       -- sha256 of the cookie token
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT    NOT NULL,
  created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

-- Companions a user owns: one of each kind. Adoption adds them; nobody picks one at sign-in.
CREATE TABLE IF NOT EXISTS pets (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT    NOT NULL CHECK (kind IN ('bunny', 'cat', 'dog', 'panda', 'penguin', 'shiba')),
  name       TEXT    NOT NULL CHECK (length(name) BETWEEN 1 AND 20),
  created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (user_id, kind)
);

-- The habits a user wants to have.
--   kind         'habit'    = recurring, tracked with streaks and mood
--                'activity' = a one-off thing that was done (can be promoted to a habit)
--   weekly_goal  how many days a week the user plans to do it (1 to 7)
--   emoji        optional icon; NULL means no icon
--   created_on   local calendar day (YYYY-MM-DD) the habit was planted
CREATE TABLE IF NOT EXISTS habits (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        TEXT    NOT NULL CHECK (length(name) BETWEEN 1 AND 50),
  emoji       TEXT    CHECK (emoji IS NULL OR length(emoji) BETWEEN 1 AND 16),
  kind        TEXT    NOT NULL DEFAULT 'habit' CHECK (kind IN ('habit', 'activity')),
  weekly_goal INTEGER NOT NULL DEFAULT 7 CHECK (weekly_goal BETWEEN 1 AND 7),
  remind_at   TEXT    CHECK (remind_at IS NULL OR remind_at GLOB '[0-2][0-9]:[0-5][0-9]'),  -- HH:MM, device local time
  created_on  TEXT    NOT NULL CHECK (created_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_habits_user ON habits(user_id);

-- One row per day a habit (or activity) was done.
CREATE TABLE IF NOT EXISTS completions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  habit_id   INTEGER NOT NULL REFERENCES habits(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day        TEXT    NOT NULL CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (habit_id, day)
);
CREATE INDEX IF NOT EXISTS idx_completions_user_day ON completions(user_id, day);

-- Web Push subscriptions for the 2-hourly reminders (one per browser/device).
CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint   TEXT    PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  p256dh     TEXT    NOT NULL,
  auth       TEXT    NOT NULL,
  timezone   TEXT    NOT NULL DEFAULT 'UTC',           -- the device's IANA time zone
  created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- A to-do list for each day.
CREATE TABLE IF NOT EXISTS todos (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day        TEXT    NOT NULL CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  text       TEXT    NOT NULL CHECK (length(text) BETWEEN 1 AND 120),
  done       INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1)),
  created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_todos_user_day ON todos(user_id, day);

-- Server-side settings, such as the generated VAPID keys.
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
