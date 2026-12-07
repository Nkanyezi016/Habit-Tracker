# Flourish

A gentle daily habit tracker. Sign in, add the habits you want to keep, tick them off each day, and watch your streaks and
progress. Each area of your life brings a companion that cheers you on and grows as you keep your habits.

Flourish began as *Little by Little*. The look and feel are unchanged; the app has been renamed and extended.

## Welcome page and branding

- The home page at `/` is the sign-in page. Signed-in visitors go straight to the board.
- The Today page is at `/index.html`: wellbeing, companion, daily progress, completed habits, activities and to-dos.
- The Habits page is at `/habits.html`: the Flourish helper, all active recurring habits, progress controls, creation, editing, archiving and reminders. Both pages require sign-in.
- All signed-in pages share the same eight desktop and mobile navigation destinations.
- The butterfly logo is `public/assets/brand/flourish-butterfly.png`, used exactly as supplied (its proportions are not changed). The favicon, the app icons and the Home Screen icon are made from it, centred on the cream background.
- The brand colours are tokens in `public/css/brand.css`: butterfly blue, deep slate, sage, blush, lavender, butter and warm cream. They sit alongside the original violet and mint palette, which is unchanged.

## Features

- **Accounts.** Create an account and sign in. Passwords are hashed with scrypt. Sessions use an HTTP-only cookie that lasts 30 days.
- **Companions.** Six companions (bunny, kitty, puppy, panda, penguin, shiba), each with its own personality. The first habit in a category brings its companion. Adopt others, name them, and switch the active one. Tap, pet or play with it. Companions grow with your completed habits (XP, levels and growth stages) and never lose growth when you miss a day.
- **Habits and activities.** Plant a *habit* (it repeats and has a streak) or log an *activity* (something you did once). Any activity can become a habit with one click.
- **Schedules.** A habit can be due on chosen weekdays (for example Monday, Wednesday and Friday), or have a weekly goal (for example 3 days a week with no fixed days).
- **Icons.** Pick an emoji for a habit, or choose *No icon*.
- **Streaks.** Each habit shows its streak with a 🔥. Days a habit is not due, and days you mark as a rest day, do not break it.
- **Archiving.** Removing a habit archives it. It leaves the active habit list and reminders, but its history stays in your analysis. You can restore it, or delete it for good.
- **Analysis.** A week view (Monday to Sunday) and a month view: things done, habits completed, completion rate, active and perfect days, the best day, a daily chart, a per-habit breakdown and a list of what you logged.
- **Reminders.** Turn on reminders and the server sends a log reminder at the frequency you choose (every 1 to 8 hours, counted from midnight). You can also set a time and weekdays on any habit (for example 07:45 on Monday to Friday). Habit reminders are sent by the server in your own time zone and stop once you tick the habit off, pause, archive it or are on a rest day. You can snooze a habit reminder for 10 minutes, 1 hour or a day, from the notification or the API. Quiet hours apply to all reminders. Optional extras: a Monday 09:00 weekly summary, companion messages, achievement alerts and a gentle comeback reminder after a week away. Each can be turned off in Settings.
- **To-do list for each day.** Every day has its own list of tasks you can add, tick off, rename and remove.
- **Progress line.** My Growth shows the last fourteen days as bars, the share of each day's habits you finished. It shows from your first day, so even one finished habit appears.
- **Ask Flourish.** On Habits, describe a problem or a goal in a sentence. The helper suggests a checklist of small habits and activities. You tick the ones you want and confirm, and only then are they added. It is rule-based and runs on your server, so nothing you write is sent to an outside AI service.
- **Gentle Mode.** A switch in Settings. Habits shows a small line when it is on. Buddies use kinder words, and one missed day in a streak is forgiven.

## Run it

Requires **Node.js 22.13 or newer**. The app uses the built-in `node:sqlite`, so there is no native build step.

```bash
npm install
npm start
```

Then open <http://localhost:3000>.

### Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `DB_PATH` | `data/little-by-little.db` | SQLite database file. Created on first run. The default name is kept so existing data is found |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | generated once, stored in the database | Web Push keys. Set both to keep the same keys across machines |
| `VAPID_SUBJECT` | `mailto:reminders@example.com` | Contact used by push services. Use your own address |
| `COOKIE_SECURE` | unset | Set to `1` when serving over HTTPS. Sends the session cookie only over HTTPS |

### About reminders

Web Push needs three things:

1. **HTTPS** in production. `localhost` also works for trying things out.
2. **Notification permission.** The user clicks *Turn on reminders* and allows notifications.
3. **The server running.** Reminders are sent from the server, so they arrive even when the tab is closed, as long as the browser can receive push messages.

Reminder rules, in short: the server checks every minute and claims each reminder before sending it, so one is never sent twice. Nothing is sent for archived, paused or completed habits, on rest days that were marked, or during quiet hours. A snoozed habit comes back once, within 15 minutes of the snooze ending. If permission was declined, the app does not ask again. Wording never says a day was missed.

On iPhone and iPad, add the site to the Home Screen first (iOS 16.4 or newer).

## Upgrading and migrations

Flourish keeps the database schema in versioned migrations. The version is stored in SQLite's `user_version`.

- **On every start**, the app creates any missing tables and then runs any migrations the database has not had yet. Nothing needs to be run by hand.
- **Before the first new migration on an existing database**, the app writes a complete copy of the data next to it, named `data/little-by-little.db.backup-v<N>`, where `<N>` is the version it was at. It does this once for each version, and never overwrites a backup.
- **Migrations only add.** Columns and tables are added and existing rows are kept. Migrations are never edited once released.
- **A newer database is refused.** If a database was made by a newer version of the app, the app stops with a message instead of changing it.

To upgrade:

1. Stop the app.
2. Copy `data/little-by-little.db` somewhere safe (optional: the app's own backup is written on start as well).
3. Run `npm install`, then `npm start`.

To roll back, stop the app and copy the backup file back over `data/little-by-little.db`.

| Version | What it adds |
| --- | --- |
| 1 | Reminder times on habits and the time zone on each device |
| 2 | Schedules, gentle mode, rest days, pet XP ledger, achievements and coaching |
| 3 | Archiving, more indexes, and XP for history recorded before the ledger existed |
| 4 | Time of day for habits (morning, afternoon, evening or anytime), used to group the Today board |
| 5 | Habit types (tick, count, duration, reduction) with units and targets, versioned schedules and targets (history kept on edits), pauses, personal reasons and difficulty, and the progress record table with idempotent keys |
| 6 | Gentle Mode: a versioned gentle minimum and wording per habit, completion levels (standard or gentle), and daily priorities (up to two habits per day) |
| 7 | Companions: one per kind, habits assigned to a companion, and a log of taps, petting and play |
| 8 | Companion rewards: each reward granted once and reversed at most once, a ledger that links XP to rewards, and the existing XP moved onto that model |
| 9 | Personalised onboarding and settings: a `user_preferences` table (goals, time, obstacles, motivation, quiet hours, timezone, reminders, sound, motion, text size and theme), onboarding state on users (`onboarded_at`, `onboarding_skipped`), an avatar, and a `starter_key` on habits with a unique index so each starter is added once per account |
| 10 | Growth coach and My Growth: `coach_decisions` (one row per suggestion, with its status, snooze date and detail; copied from `recommendation_states`), and `habit_experiments` (a two-week trial with the settings before it, kept for undo) |
| 12 | Focus sessions and habit stacks: `focus_sessions` (timestamps and banked time, one live session per person, a client key for duplicate requests), `habit_stacks` (one live stack per habit) and `habit_obstacles` (notes against a habit and day) |
| 13 | Wellness check-ins and reflections: `mood_checkins` (one per day), `reflections` (one per day, skippable), `reminder_snoozes`, `reminder_sent` (reminders already sent, so none is repeated), and new reminder settings: habit reminder weekdays (`habits.remind_days`), the log reminder frequency, weekly summary, companion messages, achievement alerts and comeback reminders |
| 11 | Achievements, Bloom Coins, companion quests, challenges and comeback plans: `bloom_coins_ledger` (one row per change, unique per reward), `quest_states` (declined and completed quests), `challenge_participations` (joins, leaves and completions), `comeback_plans` (one decision per break), and `user_achievements.acknowledged_at` (earlier achievements are marked as seen, so an upgrade does not replay celebrations) |

## Testing

```bash
npm test
```

Browser tests (welcome page, sign-in, registration, navigation, password visibility, loading states, the Today dashboard, and layout at phone, tablet and desktop widths) need a Chromium for Playwright. Install it once, then run:

```bash
npx playwright install chromium
npm run test:e2e
```

If you already have a Chromium, point the tests at it with `CHROMIUM_PATH`.

This runs the Node test runner over `tests/`. Nothing else needs to be running, because the API tests start their own server on a temporary database.

| File | What it covers |
| --- | --- |
| `tests/unit.test.js` | Dates and time zones, weekday and weekly streaks, gentle mode, rest days, moods, the daily view, archiving and the analysis rates |
| `tests/habits.test.js` | The streak and goal engine: flexible schedules (weekdays, every N days, weekly and monthly goals), rest days, pauses, archiving, unfinished days, midnight rollover, each habit type, corrections, and empty data |
| `tests/habits-api.test.js` | Progress records (idempotency, validation, ownership, removal), habit type rules, schedule and target history, pauses, settings validation and analysis |
| `tests/migrations.test.js` | Upgrading a pre-migration database in place, the backup, keeping the data, repeat runs, refusing a newer database, foreign-key cascades, and the companion migrations (v7 and v8) |
| `tests/starters.test.js` | Starter habit recommendations: goals, preferred times, the short-time rule, the limit of three when many goals are chosen, no duplicates, and preference validation |
| `tests/onboarding-api.test.js` | Onboarding state (complete once, skip, not repeated), the companion chosen in onboarding, preferences persistence and privacy, duplicate starters refused, profile name and avatar |
| `tests/quiet.test.js` | Quiet hours: windows inside a day and across midnight, equal start and end, and the reminders switch |
| `tests/account-api.test.js` | Appearance and settings persistence, account isolation, the export (own data only, no secrets) and deletion (password and typed word, every row removed, other accounts untouched) |
| `tests/e2e/onboarding.test.js` | Browser: registration to the personalised board through all six steps, Back keeping answers, Skip, edit mode |
| `tests/growth.test.js` | My Growth analytics on controlled datasets with known answers: schedule-aware rates, rest days, pauses, today excluded, zero denominators, insufficient data, percent versus point change, rolling seven days, momentum, targets, comebacks, personal bests, filters |
| `tests/coach.test.js` | Coach rules on controlled histories: low, high, declining, improving, target, time of day, comeback, Gentle Mode and obstacle insights, the minimum history, the general fallback, and the before-and-after experiment result |
| `tests/coach-api.test.js` | Coach consent over HTTP: reading changes nothing, accept, customise with validation, dismiss, snooze, experiments with revert, keep, unknown keys, other accounts, and growth filters |
| `tests/e2e/growth.test.js` | Browser: My Growth renders charts and summaries, filters, the date check, no sideways scroll at 360 and 390 px, and the weekly and monthly report |
| `tests/achievements.test.js` | Achievement boundaries on controlled histories: 99 and 100 habits, 24 and 25 gentle completions, six and seven days in a row, two and three weekly completions, companion XP of 399 and 400, nine and ten completions for a plant, and progress capped at the target |
| `tests/quests.test.js` | Quest eligibility and progress from the account’s own habits: due counts, pauses, rest days, gentle minimums, return after a break, categories, weekly goals and declines |
| `tests/challenge-community-api.test.js` | Connecting on a challenge: sharing is optional and per challenge, a name is required and cannot look like contact details, only the name and day counts are visible, preset encouragement only, once a day, and leaving or stopping hides a person |
| `tests/challenges.test.js` | Challenge eligibility, schedule-aware progress, rest days and pauses not counted against anyone, the target capped at the window’s scheduled days, and completion |
| `tests/stage10-api.test.js` | Achievements, rewards paid once, the comeback and its plan, quests and declines, and challenges joined, left, completed and closed over HTTP, with account isolation |
| `tests/e2e/stage10.test.js` | Browser: a celebration shown once, the share card download, the collection, quests, challenges, the comeback welcome, and phone width |
| `tests/focus.test.js` | Focus timing from timestamps: pause and resume, refresh recovery, completion dated to when the timer ran out, breaks never counted, abandoned sessions earning nothing, and the settings limits |
| `tests/focus-api.test.js` | Focus sessions over HTTP: duplicate requests, one live session per person, progress written to a linked habit once, ownership, the focus quest and focus achievements |
| `tests/schedule.test.js` | Reminder rules: weekdays, snoozes and the 15-minute return, quiet hours across midnight, time zones, the weekly summary, comeback timing and non-guilt wording |
| `tests/wellbeing-api.test.js` | Check-ins and reflections: editing, deleting, private access, the Gentle Mode suggestion only after three low days, trends only with enough data, and no causal wording |
| `tests/reminders.test.js` | The reminder scheduler: preference handling, suppression for archived, paused, done and rest-day habits, and no duplicate sends |
| `tests/e2e/stage11.test.js` | Browser: the focus page and its controls, habit stacks, the wellness panel, weekday chips, the reminder settings, and the analysis layout at phone width |
| `tests/e2e/stage12.test.js` | Browser: *Show other ideas* redraws the list, the helper's checklist adding only ticked items, and no garden on the achievements page |
| `tests/e2e/stage13.test.js` | Browser: Today has no graph, Gentle Mode bar or achievement pop-up; My Growth shows the 14-day line; Gentle Mode is switched on in Settings; joining a challenge with sharing on shows your place in the community |
| `tests/assistant.test.js` | The helper's rules: reading a request, matching habits and activities, never repeating what is on the list, safety wording, and icons the app accepts |
| `tests/assistant-api.test.js` | The helper and progress line over HTTP: nothing added until confirmed, duplicates, activities, the 14-day series and per-person privacy |
| `tests/e2e/settings.test.js` | Browser: themes, text size and motion persisting, profile and preferences, the data download, and the account deletion dialog |
| `tests/companions.test.js` | Personalities, which message applies, varied wording that never blames, reactions to tap, pet and play, and name rules |
| `tests/companions-api.test.js` | Adopting (idempotent), naming, switching the active companion, assigning companions to habits, interactions, and account isolation |
| `tests/rewards.test.js` | Level thresholds, growth stages and the reward amounts |
| `tests/rewards-api.test.js` | Reward rules, repeated and simultaneous requests, undo and re-completion, milestones, comebacks, weekly targets, switching and reassigning companions, level-ups, and isolation |
| `tests/api.test.js` | Registration, sign-in, sign-out and rate limiting. Ownership (users cannot read or change each other's data). Creating, editing, ticking, archiving, restoring and purging habits. Activities. Streaks, analysis and empty accounts. To-dos. Buddies by category, XP and levels. Coaching, achievements and settings. Push subscriptions. Demo mode. Invalid and oversized requests |

Expected result for `npm test`: `# tests 485`, `# pass 485`, `# fail 0`.
Expected result for `npm run test:e2e`: `# tests 89`, `# pass 89`, `# fail 0` (the browser suites run one file at a time, so `--test-concurrency=1` is the reliable form when the machine is busy). The habit-type tests cover the progressive form, count habits with steps, reduction over the limit, and pause and resume. The Gentle Mode tests cover the switch and its persistence, small steps and undo, the focus limit, gentle minimums, editing, reduced motion and a phone width.
The dashboard tests cover completing a habit, time-of-day grouping, editing, archiving with confirmation, restoring, search and filters, focus return after Escape, and sideways scrolling at 360, 768, 1024 and 1440 pixels.

To check the app in a browser, sign in, add a habit, tick it, untick it, add a to-do, and open the analysis page. Repeat at phone width.

## Project layout

```
server/
  index.js       Express app: JSON API, sessions, security headers, welcome route, startup
  db.js          Opens the database, applies the schema and migrations
  schema.sql     Base tables (every statement is IF NOT EXISTS)
  migrations.js  Versioned migrations, with a backup before the first one
  dates.js       Calendar-day helpers and time-zone helpers
  stats.js       Schedules, streaks, moods, the daily view and the analysis
  progress.js    Achievements, companion lines and coaching
  companions.js  Companion personalities, contextual messages, reactions and name rules
  rewards.js     Companion XP: the reward rules, levels, growth stages and the reward ledger
  demo.js        Demo accounts
  push.js        VAPID setup, subscriptions and reminder schedules
  auth.js        scrypt password hashing and session tokens
  catalog.js     The buddies and the emoji list
  starters.js    Growth goals, obstacles, times, motivations and the starter habit recommendations
  prefs.js       Account preferences: validation, reading and saving, and the appearance for the page
  quiet.js       Quiet hours and the reminders switch
  growth.js      My Growth analytics as pure functions: rates, streaks, trends, targets, comparisons and momentum
  coach.js       The coach rules as pure functions, with an explanation and a suggested action for each
  coachService.js Coach decisions and experiments, with the database and consent
  growthService.js Loads the data for My Growth and the reports
  achievements.js The achievement catalogue, the metrics behind each one, and unlocking once with the reward
  bloom.js       Bloom Coins, companion XP grants and the shared reward errors
  comeback.js    The welcome after a break and the optional restart plan
  quests.js      Daily and weekly quests from real habits, with progress and declines
  challenges.js  Challenges: eligibility, progress against the window, joining, leaving and completion
  progression.js Runs the unlocks, quest and challenge completions after every change
  account.js     The data export (own rows only, secrets left out)
public/
  landing.html   Welcome page
  index.html, login.html, analysis.html
  sw.js          Service worker: shows reminders and opens the app on tap
  css/           tokens.css, components.css and styles.css (the original design), plus app.css,
                 brand.css (brand tokens and shared brand pieces) and landing.css
  js/            common.js, landing.js, tracker.js, login.js, analysis.js
  assets/pets/   Companion artwork (the six original illustrations)
  assets/brand/  The butterfly logo, favicon and Apple touch icon
  assets/icons/  Home Screen and app icons
tests/           Automated tests (tests/e2e holds the browser tests)
PROJECT_AUDIT.md Architecture, audit findings, fixes and the approach for future stages
```

## Persistence schema

The schema is in `server/schema.sql`, with later changes in `server/migrations.js`.

- **users**: name, unique email, scrypt hash, gentle mode, and whether the account is a demo.
- **sessions**: hashed session tokens with expiry.
- **pets**: a user's companions (`kind` from the six, a `name`, and whether it is the active one). One of each kind per account. A companion is created with the first habit in its category (see `CATEGORY_BUDDY` in `server/catalog.js`) or when the user adopts it. Personalities are in `server/catalog.js`.
- **pet_interactions**: each tap, pet or play, with its time. They change nothing else.
- **habits**: `name`, optional `emoji` (NULL means no icon), `kind` (`habit` or `activity`), `schedule_mode` and `schedule_mask` (or `weekly_goal`), optional `remind_at`, `created_on` and `archived_on`.
- **completions**: one row per habit per day (unique on habit and day).
- **todos**: the to-do list for each day.
- **rest_days**: days off for each user.
- **companion_rewards**: one row per reward (a completion, comeback, weekly target or milestone). `reward_key` is unique while the reward is live, and `reversed_at` is set when it is undone.
- **xp_ledger**: every XP change as a signed row. Rewards link to their rows through `reward_id`. Rows from before rewards existed have no `reward_id`, and their totals still count.
- **user_achievements**: achievements.
- **coach_decisions**: what was done with each suggestion (accepted, customised, dismissed, snoozed) and when, so a suggestion is not repeated.
- **habit_experiments**: each two-week trial, with the settings from before it (for undo) and the result when it ends.
- **bloom_coins_ledger**: signed coin changes. A reference key is unique per account, so a reward is granted once.
- **quest_states**: a quest the person declined, or completed, keyed by the day or week it belongs to.
- **challenge_participations**: each join, with its window, linked habits and outcome. One active join per challenge.
- **comeback_plans**: the decision made for each break (started or dismissed), keyed by the last day done before it.
- **habits.pet_id**: the companion a habit is assigned to. Empty means the companion for its category.
- **push_subscriptions**: one row per device, with its `timezone`.
- **settings**: server settings such as the generated VAPID keys.

Deleting a user deletes everything they own.

## API

All endpoints are JSON. Bodies must be JSON objects. Everything except the first group needs a session cookie. Dates are `YYYY-MM-DD` in the user's local calendar. The browser sends its own `today` so streaks match the user's day.

Errors look like `{ "error": "message" }`, with 400 for bad input, 401 when not signed in, 404 when the record is not yours or does not exist, 409 for conflicts (such as ticking an archived habit), 413 for oversized bodies, 429 for too many sign-in attempts, and 500 for anything unexpected.

| Method and path | Purpose |
| --- | --- |
| `GET /api/catalog` | Buddies and emoji choices |
| `GET /api/session` | Current user (including `gentleMode` and `isDemo`) and whether they have pets |
| `POST /api/auth/register` | `{ name, email, password }` |
| `POST /api/auth/login` | `{ email, password }`. Limited to 10 failed attempts per 15 minutes |
| `POST /api/auth/logout` | End the session |
| `POST /api/demo` | Create and sign in to a sample account |
| `GET /api/pets` | The companions the account owns |
| `GET /api/companions` | The roster of all six, with each personality, which ones are owned, their names and growth, and the active one |
| `POST /api/companions` | Adopt a companion: `{ kind, name? }`. Adopting one you already have returns it unchanged |
| `PATCH /api/companions/:id` | Rename: `{ name }` (1 to 20 characters) |
| `POST /api/companions/:id/activate` | Make it the active companion |
| `POST /api/companions/:id/interact` | `{ kind: "tap" \| "pet" \| "play" }`. Returns a reaction. Changes no XP |
| `GET /api/onboarding/recommendations?exclude=&limit=` | Starter habits that fit the saved goals and answers, with `added` for any already on the account |
| `POST /api/onboarding/complete` | Finish onboarding once: `{ companionKind? }` makes that companion active. Repeats change nothing |
| `POST /api/onboarding/skip` | Skip onboarding. Marks the account onboarded and records that it was skipped |
| `GET /api/preferences` · `PUT /api/preferences` | Read and change personal preferences: `goals`, `availableMinutes`, `obstacles`, `preferredTimes`, `motivation`, `supportStyle`, `timezone`, `quietStart` and `quietEnd` (both or neither), `remindersOn`, `soundOn`, `motion`, `textSize`, `theme`, `onboardingStep`. Unknown keys are refused |
| `PATCH /api/profile` | `{ name? , avatar? }`. The avatar is `null`, `butterfly` or one of the companions |
| `GET /api/account/export` | Download everything the account holds as JSON. Passwords, sign-in sessions and device reminder details are left out |
| `DELETE /api/account` | `{ password, confirm: "DELETE" }`. Removes the account and everything it owns, and signs out |
| `GET /api/today?day=&today=&hour=` | Habits due, activities, progress, streaks, moods, companions (with XP, level, growth stage and a line), the active companion with its message, to-dos, achievements and coaching for a day |
| `POST /api/habits` | `{ name, emoji, kind, habitType, targetValue, stretchValue, unit, scheduleMode, scheduleDays, weeklyGoal, monthlyGoal, intervalDays, remindAt, category, difficulty, reason, timeOfDay, day }` |
| `PATCH /api/habits/:id` | Change `name`, `emoji`, `kind`, `remindAt`, `companionId` (an owned companion, or `null` for automatic), or the schedule or type. Schedule and type changes start a new version on today, so past days keep their old rules. Restore an archived habit first |
| `POST /api/habits/:id/pause` · `POST /api/habits/:id/resume` | Pause a habit from today (no streak loss, no reminders), or resume it |
| `GET /api/habits/:id/progress` · `POST /api/habits/:id/progress` | Progress records for count, duration and reduction habits. POST takes `{ day, amount, clientKey, source }` (`amount` may be negative to correct). Returns 201 when new and 200 for a repeat of the same `clientKey` |
| `DELETE /api/habits/:id/progress/:recordId` | Remove one progress record |
| `DELETE /api/habits/:id` | Archive the habit (history kept). `?purge=1` deletes it and its history |
| `POST /api/habits/:id/restore` | Bring an archived habit back |
| `GET /api/habits/archived` | Archived habits |
| `PUT /api/habits/:id/days/:day` | Tick a day (boolean habits only). Body `{ mode: "standard" \| "gentle" }`, default standard. Refused for future days, days before the habit existed, and archived days. The response includes `rewards` (what was awarded and any level-ups) |
| `PUT /api/gentle/:day` | Today's focus habits: `{ priorities: [id, id] }`, up to two. Only today can change. An empty list clears it |
| `DELETE /api/habits/:id/days/:day` | Untick a day (for an activity, this removes that day's log) |
| `PUT /api/rest/:day` · `DELETE /api/rest/:day` | Mark or unmark a rest day |
| `POST /api/settings` | `{ gentleMode: true \| false }` |
| `GET /api/coach` | The coach: `mode` (personal or general), the message, up to four insights with their pattern, data, explanation and action, and recent experiments |
| `POST /api/coach/:key/decision` | `{ decision: "accept" \| "customise" \| "experiment" \| "snooze" \| "dismiss", values? }`. Changes a schedule or target only on accept, customise or experiment. Returns 409 until there is enough history |
| `POST /api/coach/experiments/:id/keep` · `POST /api/coach/experiments/:id/revert` | Keep a two-week trial, or undo it and restore the settings from before |
| `GET /api/achievements` · `POST /api/achievements/:code/acknowledge` | The collection with progress, unlock dates, rewards, Bloom Coins and the garden. Acknowledging stops a celebration from showing again |
| `GET /api/comeback` · `POST /api/comeback/plan` · `POST /api/comeback/dismiss` | The welcome after a break of seven days, and its optional restart plan of up to three habits for a week |
| `GET /api/quests` · `POST /api/quests/:key/decline` | Today’s and this week’s quests, built from the account’s own habits; a decline removes that quest for the period |
| `GET /api/challenges/:key/community` · `PATCH /api/challenges/:key/sharing` · `POST /api/challenges/:key/cheer` | Connecting on a challenge you have joined. The community lists only people sharing in it, by the name they chose, with day counts. Sharing is `{ shareProfile, displayName }`. A cheer is `{ participationId, cheerKey }` with one of four preset keys, once a day to each person |
| `GET /api/challenges` · `POST /api/challenges/:key/join` · `POST /api/challenges/:key/leave` | The challenges with eligibility and reasons, joining (optionally choosing habits), progress, and leaving |
| `GET /api/growth?from=&to=&habit=&category=&type=` | My Growth numbers for a date range and filters (`type`: all, standard or gentle) |
| `GET /api/growth/report?period=week\|month&anchor=` | The data for a printable weekly or monthly report |
| `POST /api/todos` · `PATCH /api/todos/:id` · `DELETE /api/todos/:id` | Add, tick or rename (`{ done }` or `{ text }`), or remove a to-do |
| `GET /api/analysis?range=week\|month&anchor=&today=` | Analysis for a period |
| `GET /api/push/key` · `POST /api/push/subscribe` · `POST /api/push/unsubscribe` · `POST /api/push/test` | Reminder subscriptions |
| `POST /api/assistant` | `{ message }`. Returns a `reply` and a `suggestions` checklist of habits and activities (each with `name`, `emoji`, `kind`, `timeOfDay`, `minutes`, `reason`, and `starterKey` for catalogue habits). Adds nothing by itself |
| `GET /api/progress/recent?today=&hour=` | The last fourteen days, each with `done` and `total`, for the Today progress line |
| `POST /api/reminders/snooze` | `{ habitId, minutes }` with `minutes` 10, 60 or 1440. Pauses that habit's reminder for the time given |
| `GET /api/focus/options` · `GET /api/focus/active` · `GET /api/focus/history` | Focus settings and activities, the live session with its remaining time, and past sessions with totals. Habit stacks and obstacle notes are covered in `tests/focus-api.test.js` |
| `POST /api/focus` | Start a session: `{ activity, focusMinutes, breakMinutes?, habitId?, clientKey }`. 201 when created, 200 for a repeated request |
| `POST /api/focus/:id/pause` · `POST /api/focus/:id/resume` · `POST /api/focus/:id/stop` | Pause, resume or stop a session. Focus time already run counts as progress on a linked habit. A session stopped before its goal earns no reward unless that progress meets the habit's goal |
| `GET /api/habit-stacks` · `POST /api/habit-stacks` · `PUT /api/habit-stacks/:id` · `DELETE /api/habit-stacks/:id` | Habit stacks: "After I [anchor], I will [action]". Body `{ habitId, anchor, action, smallStep? }`; `archived` on update. One live stack per habit (409 if one exists) |
| `POST /api/habits/:id/obstacles` · `DELETE /api/obstacles/:id` | Log an obstacle against a habit: `{ note, day? }` (1 to 200 characters) |
| `GET /api/wellbeing` | Today's check-in, the companion line, and trends (only with at least seven check-ins) |
| `GET /api/checkins/:day` · `PUT /api/checkins/:day` · `DELETE /api/checkins/:day` | Mood and energy for a day: `{ mood, energy, reasons?, note? }`. Editable and deletable |
| `GET /api/reflections/:day` · `PUT /api/reflections/:day` · `DELETE /api/reflections/:day` | An optional reflection for a day. Skipping it is allowed |

### How things are worked out

- **Schedules.** A `weekdays` habit is due on its chosen days. An `interval` habit is due every N days. A `weekly` habit has a goal of N days in each Monday-to-Sunday week. A `monthly` habit has a goal of N days in each calendar month, and the goal is capped at the number of eligible days in the month.
- **Done rules.** Boolean habits are done when ticked. Count and duration habits are done when the day's total reaches the target. Reduction habits are done when the day's total stays at or under the limit; unlogged past days count as within the limit, and today stays open until it is over. A stretch target is optional and reported separately.
- **Pauses and rest.** Paused and rest days are not expected, so they neither break nor count toward a streak. A pause runs from a start day up to, but not including, its end day (open while paused).
- **Streaks.** A weekdays habit's streak counts consecutive due days done. Days it is not due, rest days, paused days, and today until it is over, do not break it. Gentle mode forgives one missed due day. Weekly and monthly streaks count consecutive periods that met the goal, and the open period never breaks a streak. Current and longest streaks are labelled separately on the dashboard.
- **Overall streak.** Consecutive days on which every due weekdays habit was ticked.
- **Mood.** 60% today's share of due daily habits ticked, 40% this week's share of planned completions. 75% or more is **happy**, 40% to 74% is **okay**, and below 40% is **sad**. Rest days are left out.
- **Gentle Mode.** Each habit can have a gentle minimum (below a count or duration target; above a reduction limit) and wording in your own words. A day's level is standard when the full goal is reached, gentle when only the minimum is, and none otherwise. Boolean ticks record their level directly. A gentle completion counts toward consistency (streaks, weekly and monthly goals, mood) but never toward the full-goal figures, which are reported separately. Gentle Mode is a switch you control; nothing turns it on for you, and changing it never changes a completion.
- **Growth coach.** Every suggestion comes from a rule in `server/coach.js` and shows the pattern it noticed, the numbers behind it, why it matters and one suggested change. Nothing is generated by a language model. Personal suggestions need at least 14 scheduled days in the last 28, and each habit needs 7; before that the coach gives general tips and says that personal suggestions grow over time. Goals and schedules change only when the person accepts, customises or tries an experiment. Experiments compare two periods of your own history. They do not show that the change caused the difference.
- **My Growth.** Scheduled completion rate counts only days a habit was due, excluding today, rest days and pauses. Percentage change (relative to the earlier value) and percentage-point change (the difference between two rates) are labelled separately and never mixed. Momentum is the difference between the last seven days and the seven before them, and its formula is shown on the page. Rates with no scheduled days show as a dash, not zero.
- **Achievements.** Thirteen collectible milestones (see `server/achievements.js`). Each is computed from the account’s stored history on the server, unlocked once, and never taken back. A streak that breaks, or an archived habit, leaves it unlocked. Rewards are Bloom Coins and, for some, companion XP, paid in the same transaction as the unlock. Little Champion counts every habit completion at any level. On a Roll counts days on which every due habit was done, skipping days with nothing due and never breaking on an unfinished today. Blooming Beautifully counts active plants with ten or more completions, and the garden is the set of active habits.
- **Comeback.** A break is seven or more days since the last completion. The welcome shows what was kept and never implies a missed day erased anything. The optional restart plan highlights up to three habits for a week and never changes a schedule or a goal; each break is decided once.
- **Quests and challenges.** Quests are offered only when the account’s habits support them (for example, two habits due today). Declining removes a quest for that day or week, with no penalty.
- **Connecting on a challenge (optional).** When you join, you can choose to connect with others doing the same challenge. Off by default, and set per challenge. Others see only the name you chose and how many days you have finished, never your habits or contact details. You can send one of four preset encouragements to each person a day, and stop sharing at any time. There is no free-text chat. A challenge counts days on which a linked habit was due and done. Rest days and pauses are not due, so they are never counted against anyone, and the target is capped at the scheduled days in the window. A window that passes without the target closes quietly. Rewards are paid once per quest or challenge.
- **Companions.** Each companion has a personality: Bunny (wellness and healthy routines), Kitty (mindfulness and self-care), Puppy (movement and celebration), Panda (calm encouragement), Penguin (focus and learning) and Shiba (structured accountability). Its message for Today depends on the time of day, how much of today is done, whether today is a gentle or rest day, whether the user has come back after three or more days away, and the habit area it works with. The wording is chosen from several lines per situation, so it changes from day to day and as progress changes, but not on every render. Companions never die, starve, become ill or blame anyone.
- **Companion XP.** Each reward goes to one companion. For a habit it is the companion the habit is assigned to, or else the companion for its category. Changing the active companion never moves or copies XP. Rules: a standard completion 10 XP, a gentle completion 5 XP, an activity 5 XP, a comeback (a completion after 7 or more days without one) 15 XP, a flexible weekly habit reaching its goal in a Monday-to-Sunday week 50 XP, and a habit's 10th, 50th and 100th standard completion 100 XP. These amounts and the milestones are in `RULES` in `server/rewards.js`. A change to them applies to rewards granted from then on.
- **Reversing and re-completing.** Undoing a completion reverses the rewards that depended on it, back to the companion that was paid, even if the habit has since moved. Completing it again grants a fresh reward. Each reward is settled from the habit's history in a single transaction, so repeated or simultaneous requests cannot pay twice.
- **Levels and growth.** Level n starts at 40 × (n − 1) × n ÷ 2 XP (so 40 XP for level 2, 400 for level 5, 1800 for level 10), up to level 30. The growth stage changes at levels 1 (Little Sprout), 5 (Explorer), 10 (Blossom), 20 (Flourishing Friend) and 30 (Champion Companion). The stages are a size, a ground ring and a glow on the same illustration. Missing habits never takes away a level.

## Looking at the data (for developers)

The data lives in one SQLite file, `data/little-by-little.db` inside the project folder. It is created the first time you run `npm start`.

- **Easiest:** install [DB Browser for SQLite](https://sqlitebrowser.org) (free, Windows and Mac) and open that file. Browse the tables, or run SQL in the *Execute SQL* tab, for example `SELECT name, kind, remind_at, archived_on FROM habits;`.
- **Or:** the VS Code extension *SQLite Viewer* opens `.db` files directly.
- **Or:** through the API. Sign in at `http://localhost:3000`, then open `http://localhost:3000/api/today` in the same browser to see your day as JSON.

Passwords are stored as scrypt hashes, and sessions as hashes, so the file does not contain readable passwords. It does contain emails and push endpoints, so do not share it.

## Notes

- Habits from the very first version (kept in the browser) are not imported. Habits in the database follow the account across devices.
- Removing a habit archives it. Use `?purge=1` through the API to delete it and its history for good.
- The audit, its findings and the known limitations are in `PROJECT_AUDIT.md`.
