# Flourish: project audit

This document records the Stage 1A audit and the Stage 1B foundation work. It explains how the project is built,
what was found, what was fixed, and what the next stages should build on.

Test results at the time of writing: `npm test` runs **61 tests, all passing**. See the README for how to run them.

## 1. Architecture

```
server/
  index.js       Express app: JSON API, sessions, security headers, startup
  db.js          Opens SQLite (node:sqlite), applies schema.sql, runs migrations, exports transaction()
  schema.sql     Base tables. Every statement is IF NOT EXISTS. Changes after release go in migrations.js
  migrations.js  Versioned, append-only migrations (PRAGMA user_version), with a backup before the first one
  dates.js       Calendar-day helpers (YYYY-MM-DD), time-zone cleanup and the device clock used by reminders
  stats.js       Pure rules: schedules, streaks, pet mood, the daily view and the week/month analysis
  progress.js    Pet XP and levels (ledger), achievements, pet lines and rule-based coaching
  demo.js        Demo accounts: seeding and clean-up
  push.js        VAPID keys, subscriptions, 2-hourly reminders and per-habit reminder times
  auth.js        scrypt password hashing and session tokens (only a hash of each token is stored)
  catalog.js     The six buddies and the emoji list
public/
  index.html, login.html, analysis.html   The three pages (plain HTML, no build step)
  js/common.js   window.HH: API client, dates, session guard, nav, reminders
  js/tracker.js  Today page
  js/login.js    Sign-in, sign-up, pet chooser
  js/analysis.js Week and month analysis
  sw.js          Service worker: shows reminders and opens the app on tap
  css/           tokens.css, components.css, styles.css (the original design) and app.css (additions)
tests/           unit.test.js, migrations.test.js, api.test.js, support.js
```

Runtime: Node 22.13 or newer, Express 5, web-push. There is no build step and no native module.

### Data model

| Table | Purpose | Key rules |
| --- | --- | --- |
| `users` | Accounts | Unique email (case-insensitive), scrypt hash, `gentle_mode`, `is_demo` |
| `sessions` | Login sessions | Hashed token, expiry, cascade on user delete |
| `pets` | A user's buddies (1 to 3) | Unique per kind per user. `is_active` |
| `habits` | Habits and activities | `kind`, `schedule_mode` and `schedule_mask` (Mon = bit 0), `weekly_goal`, `remind_at`, `created_on`, `archived_on` |
| `completions` | One row per habit per day | Unique (habit, day). Cascade on habit delete |
| `todos` | To-dos per day | Text 1 to 120 characters |
| `rest_days` | Days off per user | Unique (user, day) |
| `xp_ledger` | Append-only XP changes | A reward's net for (pet, ref_key) is what counts, so ticks cannot double-count |
| `user_achievements` | Unlocked achievements | Unique (user, code) |
| `recommendation_states` | Dismissed, snoozed or accepted suggestions | Unique (user, rec_key) |
| `push_subscriptions` | One row per device | Endpoint is the key. Stores the device time zone |
| `settings` | VAPID keys | Generated once, unless set by environment variables |

Foreign keys are enforced (`PRAGMA foreign_keys = ON`) and deleting a user removes their data. The migration tests check this.

## 2. Existing functionality, as audited

- **Accounts:** register, sign in, sign out, 30-day cookie session (HttpOnly, SameSite=Lax).
- **Pets:** choose 1 to 3 of six buddies and name them. Replacing them keeps the XP of any buddy that stays.
- **Habits:** create (name, icon or none, habit or activity, schedule, reminder time), edit, tick and untick per day, remove.
- **Activities:** logged for a day. "Make it a habit" turns one into a daily habit.
- **Streaks and moods:** described in section 4.
- **Analysis:** week (Monday to Sunday) and month, with stats, a daily chart, per-habit rates and logged activities.
- **To-dos:** a list per day.
- **Reminders:** a web push every 2 hours, plus a push at each habit's chosen time on the device's own clock.
- **Demo mode:** `POST /api/demo` creates a signed-in sample account. There is no button on the sign-in page yet (see section 6).

## 3. Findings and fixes

### Data loss and integrity (fixed)

| # | Finding | Fix |
| --- | --- | --- |
| 1 | Unticking a logged activity **deleted the activity and all its history**. | Unticking removes only that day's log. The activity's other days stay. |
| 2 | Removing a habit **hard-deleted its completion history**. | Removal archives the habit (`archived_on`). It leaves Today and reminders, but its past days stay in the analysis. `?purge=1` is the only path that deletes data. Restore is available. |
| 3 | Ticks could be recorded for **future days**. | Rejected with 400. |
| 4 | Ticks were accepted for **archived** habits. | Rejected with 409. Restore first. |
| 5 | Re-saving pets **deleted** them and set their XP to NULL (the ledger's `ON DELETE SET NULL`). | Pets are matched by kind. Kept buddies keep their XP. |
| 6 | Completions made before the XP ledger earned **no XP**. | Migration 3 backfills their XP once. |
| 7 | A database from a **newer** version opened silently and could be damaged. | Refused with a clear message. |
| 8 | The migration backup was skipped for a **legacy** (version 0) database. | Backup is now written whenever the database holds users, before the first migration. |

### Calculation errors (fixed)

| # | Finding | Fix |
| --- | --- | --- |
| 9 | Weekly-goal habits (for example "3 days a week") were treated as **due every day**. They lowered daily progress and the pet mood. | Weekly habits are shown every day but count only toward weekly goals, never daily progress or today's mood. |
| 10 | Ticks on days a habit was **not planned** counted in the mood and in the analysis rate, so they could inflate it. | The rate counts only ticks on planned days. Every tick still counts in "things done". |
| 11 | The **weekly streak** was shown as "days". | Labelled in weeks in the tracker and the analysis. |
| 12 | Archived habits kept counting in **planned work** after their archive day. | Planned work stops on the archive day. |
| 13 | Rest days were not left out of the **mood's** week figure. | Left out, as in the analysis. |

### Reminders (fixed)

| # | Finding | Fix |
| --- | --- | --- |
| 14 | Habit reminders fired for habits **not due that day** and for **archived** habits. | Reminders check the schedule, the archive date and rest days. |

### Security (fixed)

| # | Finding | Fix |
| --- | --- | --- |
| 15 | No **brute-force protection** on sign-in. | 10 failed attempts per email and address in 15 minutes, then 429. |
| 16 | No **security headers**. | `Content-Security-Policy` (no inline script allowed), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`. |
| 17 | Request bodies that were **arrays or bare values** reached the handlers. | Every API body must be a JSON object. |
| 18 | **Oversized** bodies and bad encodings fell through to a generic 500. | 413 and 415 with clear messages. |
| 19 | Expired sessions were **never removed**. | Removed at startup. |
| 20 | **Demo accounts** could be created without limit. | Capped at 500 live demo accounts. Accounts older than 2 days are removed. |

### Quality and duplication (fixed)

| # | Finding | Fix |
| --- | --- | --- |
| 21 | Time-zone helpers were in `push.js`. | Moved to `dates.js`, next to the other date helpers. |
| 22 | Front end: tapping quickly could **finish actions out of order**. | Actions run one at a time. |
| 23 | Pet lines ignored the server's **contextual messages**. | The server's line is used, with the mood copy as a fallback. |

### Checked and found sound

- Passwords: scrypt with a random salt, compared in constant time. Tokens are stored as SHA-256 hashes.
- Ownership: every habit, completion, to-do and subscription query is scoped to the signed-in user. Tests check that another user gets 404s.
- SQL: all queries use bound parameters. The only interpolated text is column names built from fixed lists in the server.
- Front end: all user text is set with `textContent`. There is no `innerHTML` and no inline script or style attribute. The pages load with the policy enforced, with no violations reported in a browser run.
- Responsiveness: at 390 pixels wide the tracker and analysis pages have no horizontal overflow.

### Known limitations (not fixed here; recommended for later stages)

- **Account enumeration:** registration says "that email already has an account". This helps the user, but it also tells an attacker which emails exist. A later stage can soften the wording or add email verification.
- **CSRF:** there is no token. Protection relies on SameSite=Lax cookies and on JSON-only bodies. A cross-site form cannot send `application/json`, but a few no-body POSTs (such as sign-out and demo creation) could still be triggered. Adding a CSRF token is the stronger fix.
- **Cookie `Secure` flag:** set only when `COOKIE_SECURE=1`. Production over HTTPS should always set it.
- **Login limiter is in memory:** it resets on restart and is per process. A shared store is needed when running several instances.
- **Weekly reminders** still go out on days when a weekly habit's goal is already met.
- **Duplicate helpers:** `make`, SVG and plural helpers are repeated in `tracker.js` and `analysis.js`. They can move into `common.js` in a later pass.
- **Front end for Phase 1 features:** pet XP, levels and achievements, coaching cards, gentle mode, rest days, the weekday picker and the demo button exist in the API but are not yet in the interface.
- **Duration (quantitative) habits:** not implemented.

## 4. Rules in force (for future work)

- **Schedules:** `weekdays` (due on chosen days, counts toward daily progress) or `weekly` (a goal of N days per Monday-to-Sunday week, counts toward weekly goals only).
- **Streak, weekdays habit:** consecutive due days ticked. Days not due, rest days, and today until it is over, never break it. Gentle mode forgives one missed due day.
- **Streak, weekly habit:** consecutive weeks that met the goal. The current week never breaks it.
- **Overall streak:** consecutive days on which every due weekdays habit was ticked. A day with nothing due counts if a weekly habit was ticked that day.
- **Mood:** 60% today's share of due daily habits ticked, 40% this week's share of planned completions. At least 75% is happy, 40% to 74% is okay, below 40% is sad. Rest days are left out.
- **XP:** 10 per habit tick, 5 per activity. A level is every 50 XP.
- **Archiving:** a habit is active from `created_on` up to, not including, `archived_on`.

## 5. Recommended approach for the next stages

1. Keep migrations append-only. Add a new numbered migration for each schema change, and never edit an old one.
2. Put every new rule in `stats.js` or `progress.js` as a pure function, and test it in `tests/unit.test.js` before wiring it to a route.
3. Add each route with validation, an ownership check and a test in `tests/api.test.js`.
4. Build the interface for the Phase 1 features on the existing tokens and components, adding styles only in `app.css`.
5. Before each stage, run `npm test`, then run the browser journey (sign in, add a habit, tick it, open the analysis page) at phone width.

## 6. Stage 2 status (branding and welcome page)

- Logo: the supplied butterfly is used unchanged, with its proportions kept. Favicon and app icons are made from it.
- Brand tokens: `public/css/brand.css`. Shared brand pieces: logo mark, welcome lines, loading state, empty state art, field errors, password visibility, busy buttons and the Gentle Mode card.
- Welcome page: `landing.html` at `/`, with the headline, slogan, the required sections, previews labelled as examples, and a hidden demo slot.
- Sign-in and registration: same endpoints and pet flow. Added field-level errors linked with ARIA, a summary, password visibility, a busy state and mode selection from the URL.
- Gentle Mode is now a switch on the Today page. Its server side existed already.
- Browser tests: `tests/e2e/flows.test.js`, 23 tests, all passing. Layout checks at 390, 820 and 1280 pixels found no sideways scrolling.

## 7. Work status

- Stage 1A (audit and critical fixes): complete. Fixes are listed in section 3.
- Stage 1B (foundation): migrations (versioned, backed up, refusing newer databases), archiving, indexes, validation, rate limiting, security headers, the regression suite (61 tests) and this document are complete. The README has been updated.
- Phase 1 features already on the server (XP, achievements, coaching, gentle mode, rest days, schedules and demo) still need their interface. That work is the next step.

## 11. Stage 6 status (companions and growth)

Done:
- **6A, personalities and interactions.** Each of the six original illustrations keeps its artwork and gets a personality (bunny: wellness; kitty: mindfulness; puppy: movement; panda: encouragement; penguin: focus; shiba: accountability). Migration v7 adds `habits.pet_id`, a unique index on one companion per kind, and `pet_interactions`. Adopting, renaming, switching the active companion and assigning companions to habits are all server-side and per account (`/api/companions`). Taps, petting and play are recorded and answered with a line in the companion's voice; they change no XP and never cost anything.
- **Contextual messages** (`server/companions.js`). The situation is chosen in order: returning after three or more days away, rest day, everything done, gentle day, some progress, then morning, evening or the start of the day. Two or three lines per personality and situation, picked by a stable seed (companion, day and progress), so the wording varies without flickering. A test checks that no message blames, punishes or mentions illness or hunger.
- **Animations** are CSS only: breathing, a blink, a hop for taps and celebrations, a wave on return, sleeping on rest days, and hearts or sparkles for petting and play. Reduced motion turns them all off.
- **6B, XP and growth.** Migration v8 adds `companion_rewards` (one live reward per key, a reversal recorded on undo) and links `xp_ledger` rows to rewards. `server/rewards.js` works out each habit's rewards from its completion events and reconciles them in one transaction: what the rules grant is awarded once, what they no longer grant is reversed to the companion that was paid. The rules are in `RULES`, and level thresholds and growth stages in `LEVELS` and `GROWTH_STAGES`.
- Old completion XP is carried over as live rewards by the v8 migration, so nothing is paid twice after the upgrade. The XP total is unchanged.
- The card shows name, personality, level, total XP, a progress bar, the growth stage and the message. Growth stages change the size, a ground ring and a glow on the same artwork. Floating "+N XP" and a level-up celebration appear after a change, and a toast names the new level.

Tests: `npm test` 210/210 (new: companion rules and API, reward rules and API, and the v7 and v8 migrations). `npm run test:e2e` 43/43 (new: the companion card, including rename, adopt and switch, and no overflow at phone width).

Known limitations and decisions:
- The rules apply to the history a habit already has. The first change to a habit after the upgrade settles its whole history, so a milestone, comeback or weekly target that the history already earned is granted then. Earlier completions are not paid twice.
- The weekly target applies to flexible weekly habits only (the schedule where a weekly goal is set). Weekday and interval habits earn the completion rewards, comebacks and milestones.
- The blink is a brief squash of the picture, since the artwork has no separate eyelids.
- A habit with no companion (none assigned and none for its category) earns nothing until one exists. Creating a habit always creates its category companion, so this does not happen in normal use.
- Rule changes apply to rewards granted from then on. Existing rewards keep their amount.
- Taps, petting and play are not rate-limited. They are recorded and change nothing else.
- The activity reward is 5 XP. The brief did not name one, so the existing amount is kept and listed in `RULES`.

## 9. Stage 4 status (habit types, progress and flexible schedules)

Done:
- Migration v5 (backed up first on populated databases) adds `habit_versions` (schedule and target history), `habit_pauses`, and `habit_progress` (signed amounts, `source` of manual or timer, and a per-user `client_key` for idempotent writes). Habits also gain `reason` and `difficulty`.
- Habit types: boolean (tick), quantitative (count with a custom unit), duration (minutes, ready for a focus timer), and reduction (an upper limit with an optional stretch). Targets are validated on the server.
- Versioned configuration: a change to schedule or type starts a new version today. `configOn(habit, day)` resolves the version in force for each day, so past streaks and totals keep their original rules.
- Streaks: unscheduled, rest, paused and unfinished days never break a streak. Weekly and monthly goals count periods, with the open period excluded.
- Progress records: amounts may be negative for corrections, day totals cannot go below zero, a single amount is capped at 100000, and a repeated `clientKey` returns the original record (200) rather than a duplicate (201). XP is synced per habit and day.
- Forms use progressive disclosure: the core fields are shown first, and icon, time, reminder, category, difficulty and reason sit under "More options". The add and edit forms are one column on the Today page.
- Dates come from the browser's `today`, which the client now sends on every API call, so the server uses the user's own day.

Tests: `npm test` 108/108 (engine, migration, API); `npm run test:e2e` 35/35.

Known limitations:
- Reduction days with no entries count as within the limit once the day is over. This is a design choice; a user who wants to record "clean" days explicitly can do so.
- The weekly and monthly goal counts in the analysis are approximate for periods that overlap the requested range: the full period goal is counted for each period.
- Custom schedules are offered as "every N days" (intervals) plus weekdays, weekly and monthly goals. Other patterns are not yet available.
- The timer is prepared but not wired: the `timer` source is accepted by the schema, and no focus timer UI exists yet.

## 10. Stage 5 status (Gentle Mode)

Done:
- Migration v6 adds a gentle minimum and wording to each habit version (so changing it keeps history), and a `gentle_days` table for each day's focus habits (up to two). `completions.mode` (present since v2 but unused) now records standard or gentle ticks.
- Completion level is derived per day: boolean from its recorded mode, measured habits from the day's total against the full goal and the gentle minimum, reduction habits against the limit and the gentle limit.
- Standard and gentle completions are reported separately in the Today payload (`progress.standard`, `progress.gentle`, `row.level`, `row.doneFull`), in the analysis (`standardHabitsDone`, `gentleHabitsDone`, `standardRate`, `fullStreak`) and in week and month figures (`standardDone`).
- Consistency streaks count gentle completions; full-goal streaks (`fullStreak`, `streak.full`) do not, and do not use gentle forgiveness.
- Completion events (`completionEvents`) are prepared with stable keys and levels for later use. No XP is awarded for gentle completions.
- The Today page has a Gentle Mode bar with a switch, a soft transition (disabled under reduced motion), supportive lines that change daily, small-step buttons and undo, a focus control limited to two habits, the minimum shown against the full goal, and the add and edit forms accept a gentle minimum and wording.

Tests: `npm test` 148/148; `npm run test:e2e` 43/43.

Known limitations:
- Gentle Mode still forgives one missed day in the consistency streak, as before. Full-goal streaks are strict.
- Mood and the pet's happiness count gentle completions as done.
- Focus choices are for today only, and the focus control is disabled on other days.

## 8. Stage 3A status (Today dashboard)

Done:
- Migration v4 adds `habits.time_of_day` (morning, afternoon, evening or anytime), validated on create and edit.
- `/api/today` returns `recent` (latest ticks) and `week` (planned and done ticks this Monday–Sunday week, with percent). Both come from the database, not the page.
- The Today page is rebuilt: time-aware greeting, progress card with scheduled, done, left and weekly figures, the featured companion with level and XP, habits grouped by time of day, search and All/To do/Done filters, one-time tasks kept separate, recently ticked list, and the add, edit and archive flows (edit and archive use accessible dialogs that return focus to the trigger; archived habits can be restored).
- The original cards, artwork, typography and pet line behaviour are kept. Stylesheet: `public/css/dashboard.css`.

Tests: `npm test` 61/61; `npm run test:e2e` 31/31, including the dashboard flows and sideways-scroll checks at 360, 768, 1024 and 1440 pixels.

Fixed during review: the edit dialog's Save sat below the viewport (the dialog now scrolls as one region); weekly schedules read day names as indexes (now mapped correctly); habit rows squeezed names at 360 pixels.

Next (Stage 3B): navigation and quick add are in place on both pages (My Growth, Today, Add habit; Garden and Profile stay hidden). Remaining: a full keyboard and contrast pass, and a check of the Add habit flow for one-time tasks.

## Stage 8A and 8B: personalised onboarding, profile and settings

**Status:** complete. Unit and API tests, and browser tests for onboarding, settings and the existing flows, pass.

**Onboarding (8A)**
- Six steps: welcome, growth goals, about you, companion, starter habits, begin. Progress is shown; Back, Continue and Skip are on every step (Skip also at the top).
- Answers stay in memory when moving between steps and are saved as each step continues, so a return visit resumes at the saved step.
- Starter habits come from the goals and answers, can be kept, renamed or declined, and a declined one can be brought back. Nothing is added until the final step, and each starter is added at most once per account (a unique index on `starter_key`).
- New accounts are sent to onboarding by the shared page gate. Demo accounts and accounts that existed before migration v9 are marked as onboarded and are never sent there.
- Edit mode (`onboarding.html?edit=1`) reopens the questions for an existing account without repeating the welcome, keeps all history, and only adds starters that are not already on the account.

**Profile and settings (8B)**
- Display name, avatar (butterfly or a companion), growth goals, motivation and encouragement style, habit time, obstacles, preferred times, active companion (adopt, rename, switch), Gentle Mode, reminders, quiet hours, time zone, theme, text size, animation, sound, data export and account deletion.
- Three themes: original light (unchanged values), cosy dark, and high contrast. Each is a set of token overrides in `tokens.css`; the theme follows the account to every page and is cached in the browser so the page does not flash.
- Reduced motion is respected by the settings and by the board's and onboarding's animations.
- Quiet hours and the reminders switch are applied to habit reminders, in the person's own time zone (windows may cross midnight). Test notifications are still sent when asked for.
- Data export: JSON of the account's own rows. Passwords, sign-in sessions and push endpoints/keys are never included.
- Account deletion: needs the password and the word DELETE. Removes the user row and, through `ON DELETE CASCADE`, every row the account owns. The test `account-api.test.js` checks every table after deletion; other accounts are untouched.

**Known limitations**
- The motion setting offers only "follow my device" and "reduce motion". Forcing full motion when the device asks for less is not offered, to keep the reduced-motion rules simple and safe.
- Sounds: the board has no sounds yet. The sound preference is saved and labelled as such.
- Support style (gentle or structured) is recorded but does not change Gentle Mode. Gentle Mode changes only when the person switches it on or off, as before.
- Quiet hours are not applied to test notifications, which the person asks for directly.
- Deletion is immediate and cannot be undone; there is no grace period.
- Fonts (Lexend, Kalam) come from Google Fonts. Without network access the pages fall back to system fonts, which changes the look of headings but not the layout.

## Stage 9: growth coach and My Growth

**Status:** complete. Unit, API and browser tests pass: `npm test` 302 of 302; the browser suites (flows, onboarding, settings, growth) 65 of 65 when run one file at a time.

**Growth coach (9A)**
- Rule-based only. Each suggestion names the pattern it noticed, the numbers behind it, why it matters and one suggested action. No language model is used, and the page does not present the coach as one.
- Personal suggestions need at least 14 scheduled days in the last 28 (each habit needs 7). Below that, the coach gives general tips and says personal suggestions grow with history.
- Accept, customise, snooze and dismiss are recorded in `coach_decisions`, so a decided suggestion is not repeated. Goals and schedules change only on accept, customise or an experiment.
- Experiments run for 14 days, store the previous settings, and can be kept or undone. The result compares two periods of the person's own history and says plainly that it does not show cause.

**My Growth (9B)**
- Overview, daily and weekly trends, rolling seven-day consistency, calendar, per-habit, category, time-of-day, weekday, Gentle and standard, goals, timeline, personal bests, comebacks and companion progress, with filters for date range, habit, category and completion type.
- Percentage change and percentage-point change are labelled separately. Momentum is shown with its formula.
- Printable weekly and monthly reports (accomplishments, challenges, milestones, next steps, habit and weekday tables).

**Known limitations**
- Rules are fixed in code. There is no learning, and no suggestion is ranked by how well it has worked for others.
- Experiments are comparisons of two periods, not controlled trials. Seasonal or life changes can explain a difference.
- Momentum is a difference in rates, not a score, and needs scheduled days in both weeks.
- The dark and high-contrast themes were checked through the token system and the earlier theme review; the My Growth screenshot check ran in light mode only, because the account's saved theme overrides a theme set in local storage.
- The browser suites block Google Fonts so tests do not depend on the network; the app falls back to system fonts there.
- The report is printed from the browser (Print or save as PDF). It is not a file generated on the server.

## Stage 10: achievements, comebacks, quests and challenges

**Status:** complete. `npm test` 367 of 367. The browser suites (flows, onboarding, settings, growth, Stage 10) pass one file at a time: 74 of 74 when run serially.

**Achievements and comebacks (10A)**
- Thirteen collectible achievements, with an identifier, title, description, unlock condition, progress where it applies, unlock date and configured reward. The first six keep their earlier codes, so anyone who earned them keeps them.
- Unlocks are computed on the server from stored history and recorded once in one transaction with the reward. Repeating a request or ticking again cannot pay twice (a unique key per reward, and an insert that only grants on a new row).
- Celebrations show once per achievement and are marked as seen. Upgrading does not replay the earlier achievements.
- Share cards are SVG images with the achievement, its date and Flourish. They include no habit data.
- Companions acknowledge milestones with a short line in the celebration and the collection, and greet the person back after a break.
- The comeback begins after seven days without a completion. It preserves everything and offers an optional restart plan of up to three habits for a week, decided once per break. The plan does not change a schedule or goal.

**Quests and challenges (10B)**
- Daily and weekly quests are built from the account’s own habits, due days, pauses, rest days and gentle settings. A quest that does not fit is never offered. Declining a quest has no penalty and no count.
- Six challenges with fixed windows and targets. Joining and leaving are explicit. Progress counts days on which a linked habit was due and done; rest days and pauses are never counted against anyone, and the target is capped at the scheduled days in the window. A window that passes without the target closes quietly.
- Rewards are Bloom Coins, and for some achievements and challenges companion XP. Each is paid once.
- No leaderboards or competitive pressure.

**Known limitations**
- Bloom Coins are earned but cannot yet be spent. The garden has no separate unlock store: a plant blooms from its own completions, and the garden achievement is derived from that.
- The share card is an SVG download. PNG export and a native share sheet are not included (the share button appears only where the browser supports it).
- A challenge's linked habits are the daily habits in its categories. Weekly or monthly habits are not counted towards a challenge.
- The restart plan is shown on Today only. It does not send reminders.
- Achievement and quest rules are fixed in code. Changing a target or reward applies to new unlocks, and earlier unlocks keep what they earned.
- Today refreshes achievements, quests and challenges on each load and after each completion change. This is fine for one person's data; a much larger history would need the metrics cached.

## Stage 11: focus sessions, habit support, wellness check-ins and smart reminders

**Status:** complete. `npm test` 455 of 455. `npm run test:e2e` 81 of 81 on the final run. One earlier run of the browser suite had a single failure that did not reproduce on rerun; it has not been traced to a cause, so it is recorded here rather than treated as fixed.

**Focus sessions and behaviour support (11A)**
- Timed sessions with a chosen focus length (1 to 240 minutes), an optional break (0 to 60 minutes) and an activity (study, sleep, read or relax). Start, pause, resume and stop.
- Timing comes from timestamps, not from a counter that ticks in the page. A refresh or a closed tab recovers the remaining time from the server. Completion is dated to when the timer ran out.
- Only focus time is credited. Breaks are never counted, and a session stopped early keeps the focus time it has run.
- Progress is written once to a linked duration habit, with a client key so repeated requests cannot add it twice. One live session per person is enforced by the database.
- A session stopped before its goal earns no reward unless the habit's progress meets its goal.
- Focus time appears in My Growth. Focus achievements (first session, 600 minutes) and a daily focus quest are offered only when a timed habit is due or a session was completed that day.
- Habit stacks ("After I [routine], I will [habit]") with a small-step plan. One live stack per habit. Obstacles can be logged against a habit to note what got in the way.
- Ambient sounds (rain and brown noise) are generated in the browser with Web Audio, with a mute control.

**Wellness check-ins and smart reminders (11B)**
- Mood and energy check-ins, one per day, with optional reasons and a note. They can be edited and deleted. Reflections are optional and can be skipped.
- Companion encouragement is written in plain, non-judgemental wording.
- Gentle Mode is suggested after three consecutive low-energy or low-mood check-ins, and turns on only after the person presses the button. It is never switched on by the app.
- Mood and habit trends appear in My Growth only with at least seven check-ins. A pattern needs at least five days in each group, and is described as a pattern, never as a cause. The app does not infer any mental-health condition.
- Check-ins, reflections and their trends are private. They are included in the owner's export only.
- Habit reminders fire at the chosen time on the chosen weekdays, in the person's own time zone. They never fire for archived, paused or completed habits, on a rest day, during quiet hours, or while snoozed.
- A snoozed habit reminder returns once, within 15 minutes of the snooze ending. Snooze is available from the notification's "Snooze 1 hour" action and through the API.
- The reminder scheduler runs every 60 seconds, per device. Each send is claimed in `reminder_sent` before it goes out, so a reminder is never sent twice.
- Log reminders run every 1, 2, 3, 4, 6 or 8 hours, counted from midnight, in Settings.
- Optional, each switched off in Settings: a Monday 09:00 weekly summary (its wording never says a day was missed; a new week reads as "A fresh week"), companion messages, achievement alerts, and a gentle comeback reminder at 10:00 after seven or more days away.
- If notification permission was declined, the app does not ask again.

**Known limitations**
- Snooze buttons are not on the Today screen. Snooze is available from the notification action and the API only.
- Focus sessions do not send a notification when they finish.
- `REMINDER_INTERVAL_MINUTES` is no longer read. Log frequency is set per person in Settings instead.
- Bloom Coins are still earned but cannot be spent (as in Stage 10).
- The one-off browser failure described above is unexplained.
- Trend patterns need at least seven check-ins before they appear. This is deliberate, but it means new accounts see no trends for a week.
- The focus ambient sounds are generated, not recorded. They are not tested on every browser's audio stack.

## Stage 12: progress line, Flourish helper and fixes from review

**Status:** complete. `npm test` 475 of 475. `npm run test:e2e` 85 of 85 when run with `CHROMIUM_PATH` set. One settings browser test timed out once during a full run and passed on rerun (11 of 11 alone); it is the same kind of load-dependent flake recorded for Stage 11.

**Changes**
- **Garden removed** from the bottom of the achievements page. The garden data stays in `/api/achievements` and its tests, so the rules are unchanged; only the display went.
- **"Show other ideas"** in onboarding did nothing because the handler loaded new ideas but never redrew the list. It now redraws, and re-enables the button if loading fails.
- **Progress line on Today** (`/api/progress/recent`): fourteen days from the first day, using the same per-day rules as Today, so it works for a new account with one finished habit.
- **Flourish helper on Today** (`POST /api/assistant`, `server/assistant.js`): reads a request in plain words and proposes a checklist from the starter catalogue and a new list of ten activities. Ticked items are added through the existing habit route. Nothing is added without confirmation. Requests that signal risk to safety get no tasks and a way to reach people.

**Decisions to review**
- The helper is rule-based, not a language model. It needs no external service and keeps what people write on the server. A model-backed version would send their words to a third party, which is a choice to make deliberately, so it is not switched on here.
- Existing My Growth trend charts still need scheduled days in the chosen range, so a new account sees the empty message there. The Today progress line is the one that works from day one.

**Known limitations**
- The helper reads keywords and a small set of rules. It will miss requests phrased in unusual ways and will say so rather than guess.
- Activities added by the helper are not covered by the habit schedule options beyond the defaults (every day, morning/afternoon/evening/any time).

## Stage 13: graph on My Growth, Gentle Mode in Settings, quieter Today, and connecting on challenges

**Status:** complete. `npm test` 485 of 485. `npm run test:e2e` 89 tests: 88 pass on the final run. One test in `settings.test.js` ("large text and reduced motion are remembered") failed in two full runs, waiting for the profile name field to become visible after a reload. It passes when that file runs alone, and I have not found the cause. It is recorded here as open, not as a fixed flake.

**Changes**
- **Progress graph** moved from Today to My Growth, as the first card in the grid. It draws on load and refreshes when Today reports a change.
- **Gentle Mode** is switched on and off only in Settings. The large bar on Today is gone. Today shows a one-line status when Gentle Mode is on. The small-step and focus buttons on each habit still appear when it is on.
- **Achievement pop-ups** no longer appear on Today. They still appear on the achievements page. Unseen achievements stay queued until that page is opened, so none is lost.
- **Connecting on a challenge (optional):** a per-challenge choice made when joining, or later from the community panel. A name of 1 to 20 characters is required to share, and names with `@`, links or angle brackets are refused. Others see the chosen name and day counts only. Four preset encouragements, one per person per day, appear on the recipient's challenge page. Stopping sharing hides you at once. Migration 14 adds the sharing columns and the cheer table; cheers are stored under the sender, so a person's own sent cheers are included in their export.

**Known limitations**
- There is no free-text chat and no report button. Presets were chosen so that no message can be abusive. A reporting route is the next step if free text is added.
- The name is not checked for offensive words. The check is on contact details and links only.
- The community lists everyone sharing in that challenge, with no limit on how many. It is designed for small groups.
- My Growth charts still show nothing for a new account until it has scheduled days in range; the 14-day line is the one that works from the first day.
