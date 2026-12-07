// Flourish: HTTP server, JSON API and static pages.
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, transaction } from './db.js';
import { SESSION_DAYS, hashPassword, verifyPassword, newSessionToken, hashToken } from './auth.js';
import { PETS, EMOJIS, EMOJI_SET, buddyKindFor } from './catalog.js';
import { companionMessage, reactionFor, checkName, INTERACTIONS } from './companions.js';
import { diffDays } from './dates.js';
import {
  isDayKey,
  localDayKey,
  addDays,
  computeToday,
  computeAnalysis,
  buildLog,
  configOn,
  doneOn,
  metFromTotal,
  levelFromTotal,
  levelOn,
  isActiveOn
} from './stats.js';
import {
  loadHabitGraph,
  loadHabit,
  loadCompletions,
  loadProgress,
  loadRest,
  readConfig,
  readDescriptive,
  writeVersion,
  hasVersionedChange,
  pauseHabit,
  resumeHabit,
  HabitError
} from './habits.js';
import { petLine } from './progress.js';
import { achievementsView, acknowledgeAchievement } from './achievements.js';
import { comebackView, startPlan, dismissPlan } from './comeback.js';
import { questsView, declineQuest } from './quests.js';
import { challengesView, joinChallenge, leaveChallenge, communityView, setSharing, sendCheer } from './challenges.js';
import { startFocus, pauseFocus, resumeFocus, stopFocus, activeFocus, focusHistory, COMPANION_ACTIVITIES, FOCUS_MINUTES, BREAK_MINUTES } from './focus.js';
import { listStacks, createStack, updateStack, deleteStack, logObstacle, deleteObstacle } from './habitStacks.js';
import { GameError } from './bloom.js';
import { afterChange } from './progression.js';
import { settleHabit, rewardNotice, levelInfo, companionXp } from './rewards.js';
import { createDemoAccount } from './demo.js';
import { readPrefs, writePrefs, cleanPrefs, appearanceOf, PrefError } from './prefs.js';
import { suggest } from './assistant.js';
import { STARTER_KEYS, recommendStarters, AVAILABLE_MINUTES, GOAL_AREAS, OBSTACLES, PREFERRED_TIMES, MOTIVATIONS } from './starters.js';
import { buildExport, EXPORT_FORMAT } from './account.js';
import { coachView, coachHeadline, decide, keepExperiment, revertExperiment, CoachError } from './coachService.js';
import { growthView, reportView } from './growthService.js';
import { maskOfDays, daysOfMask, SNOOZE_MINUTES } from './schedule.js';
import { snoozeHabit } from './push.js';
import { todayPanel, saveCheckin, deleteCheckin, listCheckins, saveReflection, deleteReflection, listReflections } from './wellbeing.js';
import {
  setupVapid,
  publicVapidKey,
  saveSubscription,
  removeSubscription,
  startReminderSchedule,
  sendTestReminder
} from './push.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(here, '..', 'public');
const COOKIE = 'lbl_session';
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' https://fonts.googleapis.com 'unsafe-inline'",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data:",
  "connect-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'"
].join('; ');

// Failed sign-ins are limited per email and per address, so passwords cannot be guessed quickly.
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_LIMIT = 10;
const failedLogins = new Map();

function loginKey(req, email) {
  return `${req.ip}|${email}`;
}

function recentFailures(key) {
  const now = Date.now();
  const entries = (failedLogins.get(key) || []).filter((time) => now - time < LOGIN_WINDOW_MS);
  failedLogins.set(key, entries);
  return entries.length;
}

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);
  next();
});
app.use(express.json({ limit: '32kb', strict: true }));
// The front door is the sign-in page. The Today page is at /index.html.
app.get('/', (req, res) => {
  res.sendFile(path.join(publicDir, 'login.html'));
});

// A buddy comes with the first habit in its category. Nobody picks one.
function ensureBuddy(userId, category) {
  const kind = buddyKindFor(category);
  if (db.prepare('SELECT id FROM pets WHERE user_id = ? AND kind = ?').get(userId, kind)) return;
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM pets WHERE user_id = ?').get(userId);
  const label = PETS.find((pet) => pet.kind === kind)?.label ?? 'Buddy';
  db.prepare('INSERT INTO pets (user_id, kind, name, is_active) VALUES (?, ?, ?, ?)').run(userId, kind, label, n === 0 ? 1 : 0);
}

app.use(express.static(publicDir, { extensions: ['html'] }));

// Every API body must be a JSON object (or absent), never an array or a bare value.
app.use('/api', (req, res, next) => {
  const body = req.body;
  if (body !== undefined && (body === null || typeof body !== 'object' || Array.isArray(body))) {
    return next(new ApiError(400, 'Send a JSON object.'));
  }
  next();
});

// ---------- helpers ----------

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const fail = (status, message) => {
  throw new ApiError(status, message);
};

function cleanText(value, max) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').slice(0, max);
}

function readCookie(req, name) {
  for (const part of (req.headers.cookie || '').split(';')) {
    const index = part.indexOf('=');
    if (index > -1 && part.slice(0, index).trim() === name) {
      return decodeURIComponent(part.slice(index + 1).trim());
    }
  }
  return null;
}

function cookieHeader(value, maxAgeSeconds) {
  const secure = process.env.COOKIE_SECURE === '1' ? '; Secure' : '';
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`;
}

function currentUser(req) {
  const token = readCookie(req, COOKIE);
  if (!token) return null;

  const tokenHash = hashToken(token);
  const row = db.prepare(`
    SELECT u.id, u.name, u.email, u.gentle_mode, u.is_demo, u.avatar, u.onboarded_at, u.onboarding_skipped, s.expires_at
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?
  `).get(tokenHash);

  if (!row) return null;
  if (Date.parse(row.expires_at) < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    return null;
  }
  return userView(row);
}

// The account as the page sees it. Never includes the password hash or the session.
function userView(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    gentleMode: Boolean(row.gentle_mode),
    isDemo: Boolean(row.is_demo),
    avatar: row.avatar ?? null,
    onboarded: Boolean(row.onboarded_at),
    onboardingSkipped: Boolean(row.onboarding_skipped),
    appearance: row.id ? appearanceOf(row.id) : null
  };
}

function requireUser(req, res, next) {
  const user = currentUser(req);
  if (!user) return next(new ApiError(401, 'Please sign in first.'));
  req.user = user;
  next();
}

function startSession(res, userId) {
  const token = newSessionToken();
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000).toISOString();
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .run(hashToken(token), userId, expiresAt);
  res.setHeader('Set-Cookie', cookieHeader(token, SESSION_DAYS * 86400));
}

function dayParam(value, fallback) {
  if (value === undefined || value === '') return fallback;
  if (!isDayKey(value)) fail(400, 'Dates must look like 2026-12-01.');
  return value;
}

function todayFrom(req) {
  return dayParam(req.query.today, localDayKey());
}

function habitIdParam(req) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) fail(400, 'That habit does not exist.');
  return id;
}

function ownedHabit(userId, habitId) {
  const habit = db.prepare('SELECT * FROM habits WHERE id = ? AND user_id = ?').get(habitId, userId);
  if (!habit) fail(404, 'That habit was not found.');
  return habit;
}

const TIMES_OF_DAY = new Set(['morning', 'afternoon', 'evening', 'anytime']);

function listPets(userId) {
  return db.prepare('SELECT id, kind, name, is_active FROM pets WHERE user_id = ? ORDER BY id').all(userId)
    .map((pet) => ({
      id: pet.id,
      kind: pet.kind,
      name: pet.name,
      label: PETS.find((item) => item.kind === pet.kind)?.label,
      src: `/assets/pets/${pet.kind}.png`,
      personality: PETS.find((item) => item.kind === pet.kind)?.personality,
      focus: PETS.find((item) => item.kind === pet.kind)?.focus,
      voice: PETS.find((item) => item.kind === pet.kind)?.voice,
      active: pet.is_active === 1
    }));
}

// The companion's message for Today. Built from plain values, so the rules live in companions.js.
function companionView(user, pet, habits, completions, rest, day, today, progress, hour) {
  const related = habits.filter((habit) => habit.kind === 'habit' && !habit.archived_on
    && (habit.pet_id === pet.id || (habit.pet_id == null && buddyKindFor(habit.category) === pet.kind)));
  const counts = new Map();
  for (const habit of related) counts.set(habit.category, (counts.get(habit.category) ?? 0) + 1);
  const category = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const last = completions.reduce((latest, row) => (row.day <= today && row.day > latest ? row.day : latest), '');
  const daysAway = last ? diffDays(last, today) : null;
  const restSoon = [1, 2].some((offset) => rest.has(addDays(day, offset)));
  const message = companionMessage({
    kind: pet.kind, name: pet.name, day, hour, done: progress.done, total: progress.total,
    gentle: Boolean(user.gentleMode), category, daysAway, restToday: rest.has(day), restSoon, seed: pet.id
  });
  return {
    id: pet.id, kind: pet.kind, name: pet.name, label: pet.label, src: pet.src, personality: pet.personality, focus: pet.focus,
    growth: { level: pet.level, xp: pet.xp, intoLevel: pet.intoLevel, toNext: pet.toNext, percent: pet.percent, nextLevelXp: pet.nextLevelXp, stage: pet.stage, stageIndex: pet.stageIndex, maxLevel: pet.maxLevel },
    message
  };
}

// The growth numbers the client shows: level, total XP, progress into the level, and the growth stage.
function growthFields(info) {
  return {
    level: info.level,
    xp: info.xp,
    intoLevel: info.intoLevel,
    toNext: info.toNext,
    percent: info.percent,
    nextLevelXp: info.nextLevelXp,
    stage: info.stage.name,
    stageIndex: info.stage.index,
    maxLevel: info.maxLevel
  };
}

function hourParam(value) {
  const hour = Number(value);
  return Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : new Date().getHours();
}

function listTodos(userId, day) {
  return db.prepare('SELECT id, text, done FROM todos WHERE user_id = ? AND day = ? ORDER BY id')
    .all(userId, day)
    .map((todo) => ({ id: todo.id, text: todo.text, done: Boolean(todo.done) }));
}

function todoIdParam(req) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) fail(400, 'That to-do does not exist.');
  const todo = db.prepare('SELECT id FROM todos WHERE id = ? AND user_id = ?').get(id, req.user.id);
  if (!todo) fail(404, 'That to-do was not found.');
  return id;
}

function validateHabitFields(body, { requireName }) {
  const out = {};
  if (body.name !== undefined || requireName) {
    const name = cleanText(body.name, 50);
    if (!name) fail(400, 'Give your habit a name first.');
    out.name = name;
  }
  if (body.emoji !== undefined) {
    if (body.emoji === null || body.emoji === '') {
      out.emoji = null;
    } else if (EMOJI_SET.has(body.emoji)) {
      out.emoji = body.emoji;
    } else {
      fail(400, 'Pick one of the icons, or choose no icon.');
    }
  }
  if (body.kind !== undefined) {
    if (!['habit', 'activity'].includes(body.kind)) fail(400, 'A habit must be a habit or an activity.');
    out.kind = body.kind;
  }
  if (body.timeOfDay !== undefined) {
    if (!TIMES_OF_DAY.has(body.timeOfDay)) fail(400, 'Choose morning, afternoon, evening or anytime.');
    out.time_of_day = body.timeOfDay;
  }
  if (body.remindAt !== undefined) {
    if (body.remindAt === null || body.remindAt === '') {
      out.remind_at = null;
    } else if (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(body.remindAt))) {
      out.remind_at = String(body.remindAt);
    } else {
      fail(400, 'Reminder times look like 08:30.');
    }
  }
  if (body.remindDays !== undefined) {
    const mask = maskOfDays(body.remindDays);
    if (mask === null) fail(400, 'Choose the days for the reminder, from Monday to Sunday.');
    out.remind_days = mask;
  }
  return out;
}

// The habits a person chose to focus on for a day (Gentle Mode). Stored as a short list of habit ids.
function loadPriorities(userId, day) {
  const row = db.prepare('SELECT priority_ids FROM gentle_days WHERE user_id = ? AND day = ?').get(userId, day);
  if (!row) return [];
  try {
    const ids = JSON.parse(row.priority_ids);
    return Array.isArray(ids) ? ids.filter((id) => Number.isInteger(id)) : [];
  } catch {
    return [];
  }
}

// Everything the Today page needs for one day.
function todayPayload(user, day, today, hour = new Date().getHours(), allHabits = false) {
  const habits = loadHabitGraph(user.id);
  const completions = loadCompletions(user.id);
  const progress = loadProgress(user.id);
  const rest = loadRest(user.id);
  const log = buildLog(completions, progress);
  const priorities = loadPriorities(user.id, day)
    .filter((id) => habits.some((habit) => habit.id === id && habit.kind === 'habit' && isActiveOn(habit, day)));
  const data = computeToday({ habits, completions, progress, today, day, rest, gentle: user.gentleMode, priorities, allHabits });

  const dueLeft = data.progress.total - data.progress.done;
  const pets = listPets(user.id).map((pet) => {
    const xp = companionXp(pet.id);
    const info = levelInfo(xp);
    return {
      ...pet,
      ...growthFields(info),
      mood: data.mood.mood,
      line: petLine({
        name: pet.name,
        mood: data.mood.mood,
        gentle: user.gentleMode,
        streak: data.streak.current,
        streakUnit: 'days',
        dueLeft
      })
    };
  });

  const activePet = pets.find((pet) => pet.active) ?? pets[0] ?? null;
  const companion = activePet ? companionView(user, activePet, habits, completions, rest, day, today, data.progress, hour) : null;

  const achievementState = achievementsView(user.id, today);

  // The latest things ticked on or before the day, for the "recently" list.
  const recent = db.prepare(`
    SELECT h.name, h.emoji, h.kind, c.day
    FROM completions c JOIN habits h ON h.id = c.habit_id
    WHERE c.user_id = ? AND c.day <= ? AND h.archived_on IS NULL
    ORDER BY c.day DESC, c.id DESC
    LIMIT 6
  `).all(user.id, day);

  return {
    ...data,
    recent,
    isRest: rest.has(day),
    gentle: user.gentleMode,
    pets,
    companion,
    todos: listTodos(user.id, day),
    achievements: achievementState.items,
    celebrate: achievementState.celebrate,
    coins: achievementState.coins,
    comeback: comebackView(user.id, today),
    quests: questsView(user.id, today),
    coach: coachHeadline(user.id, today)
  };
}

// ---------- public ----------

app.get('/api/catalog', (req, res) => {
  res.json({
    pets: PETS.map((pet) => ({ kind: pet.kind, label: pet.label, src: pet.src, personality: pet.personality, focus: pet.focus, voice: pet.voice })),
    emojis: EMOJIS
  });
});

app.get('/api/session', (req, res) => {
  const user = currentUser(req);
  if (!user) return res.json({ user: null, hasPets: false });
  const { count } = db.prepare('SELECT COUNT(*) AS count FROM pets WHERE user_id = ?').get(user.id);
  res.json({ user: userView(db.prepare('SELECT id, name, email, gentle_mode, is_demo, avatar, onboarded_at, onboarding_skipped FROM users WHERE id = ?').get(user.id)), hasPets: count > 0 });
});

app.post('/api/auth/register', (req, res) => {
  const name = cleanText(req.body?.name, 40);
  const email = cleanText(req.body?.email, 120).toLowerCase();
  const password = String(req.body?.password ?? '');

  if (!name) fail(400, 'Tell us your name.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'That email does not look quite right.');
  if (password.length < 8) fail(400, 'Use at least 8 characters for your password.');
  if (password.length > 200) fail(400, 'That password is a little too long.');

  if (db.prepare('SELECT id FROM users WHERE email = ?').get(email)) {
    fail(409, 'That email already has an account. Try signing in instead.');
  }

  const result = db.prepare('INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)')
    .run(name, email, hashPassword(password));
  const userId = Number(result.lastInsertRowid);
  startSession(res, userId);
  res.status(201).json({ user: userView(db.prepare('SELECT id, name, email, gentle_mode, is_demo, avatar, onboarded_at, onboarding_skipped FROM users WHERE id = ?').get(userId)), hasPets: false });
});

app.post('/api/auth/login', (req, res) => {
  const email = cleanText(req.body?.email, 120).toLowerCase();
  const password = String(req.body?.password ?? '');
  const key = loginKey(req, email);
  if (recentFailures(key) >= LOGIN_LIMIT) {
    fail(429, 'Too many sign-in attempts. Wait 15 minutes and try again.');
  }

  const row = db.prepare('SELECT id, name, email, password_hash, gentle_mode, is_demo FROM users WHERE email = ?').get(email);
  if (!row || !verifyPassword(password, row.password_hash)) {
    const attempts = failedLogins.get(key) || [];
    attempts.push(Date.now());
    failedLogins.set(key, attempts);
    fail(401, 'That email and password do not match.');
  }
  failedLogins.delete(key);

  startSession(res, row.id);
  const { count } = db.prepare('SELECT COUNT(*) AS count FROM pets WHERE user_id = ?').get(row.id);
  res.json({
    user: userView(db.prepare('SELECT id, name, email, gentle_mode, is_demo, avatar, onboarded_at, onboarding_skipped FROM users WHERE id = ?').get(row.id)),
    hasPets: count > 0
  });
});

app.post('/api/auth/logout', (req, res) => {
  const token = readCookie(req, COOKIE);
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
  res.setHeader('Set-Cookie', cookieHeader('', 0));
  res.json({ ok: true });
});

// Demo mode: a fresh sample account, signed in straight away.
app.post('/api/demo', (req, res) => {
  let userId;
  try {
    userId = createDemoAccount(todayFrom(req), { maxAccounts: 500 });
  } catch (error) {
    fail(503, error.message);
  }
  startSession(res, userId);
  const { count } = db.prepare('SELECT COUNT(*) AS count FROM pets WHERE user_id = ?').get(userId);
  res.status(201).json({
    user: { id: userId, name: 'Demo', email: null, gentleMode: false, isDemo: true },
    hasPets: count > 0
  });
});

// ---------- signed in ----------

app.use('/api', (req, res, next) => {
  if (req.path.startsWith('/auth/') || req.path === '/session' || req.path === '/catalog' || req.path === '/demo') return next();
  return requireUser(req, res, next);
});

app.get('/api/pets', (req, res) => {
  res.json({ pets: listPets(req.user.id) });
});

// ---------- companions: explore, adopt, name, activate, assign and interact ----------

function companionIdParam(req) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) fail(404, 'That companion was not found.');
  return id;
}

// Only the account's own companions can be used. Anything else is reported as not found.
function ownedPet(userId, id) {
  const pet = db.prepare('SELECT id, kind, name, is_active FROM pets WHERE id = ? AND user_id = ?').get(id, userId);
  if (!pet) fail(404, 'That companion is not in your account.');
  return pet;
}

function companionIdFrom(userId, value) {
  if (value === null) return null;
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) fail(400, 'Pick one of your companions.');
  return ownedPet(userId, id).id;
}

function companionById(userId, id) {
  return listPets(userId).find((pet) => pet.id === id);
}

app.get('/api/companions', (req, res) => {
  const owned = new Map(listPets(req.user.id).map((pet) => [pet.kind, pet]));
  res.json({
    roster: PETS.map((pet) => {
      const mine = owned.get(pet.kind);
      return {
        kind: pet.kind, label: pet.label, src: pet.src, personality: pet.personality, focus: pet.focus, voice: pet.voice,
        owned: Boolean(mine), id: mine?.id ?? null, name: mine?.name ?? null, active: Boolean(mine?.active),
        ...(mine ? growthFields(levelInfo(companionXp(mine.id))) : {})
      };
    }),
    activeId: [...owned.values()].find((pet) => pet.active)?.id ?? null
  });
});

// Adopting is idempotent: a companion already owned is returned unchanged, never renamed or duplicated.
app.post('/api/companions', (req, res) => {
  const pet = PETS.find((item) => item.kind === req.body?.kind);
  if (!pet) fail(400, 'That companion does not exist.');
  const existing = db.prepare('SELECT id FROM pets WHERE user_id = ? AND kind = ?').get(req.user.id, pet.kind);
  if (existing) return res.json({ companion: companionById(req.user.id, existing.id), created: false });

  let name = pet.label;
  if (req.body.name !== undefined && req.body.name !== '') {
    const checked = checkName(req.body.name);
    if (!checked.ok) fail(400, checked.error);
    name = checked.name;
  }
  let id = 0;
  transaction(() => {
    const { n } = db.prepare('SELECT COUNT(*) AS n FROM pets WHERE user_id = ? AND is_active = 1').get(req.user.id);
    id = Number(db.prepare('INSERT INTO pets (user_id, kind, name, is_active) VALUES (?, ?, ?, ?)')
      .run(req.user.id, pet.kind, name, n === 0 ? 1 : 0).lastInsertRowid);
  });
  res.status(201).json({ companion: companionById(req.user.id, id), created: true });
});

app.patch('/api/companions/:id', (req, res) => {
  const pet = ownedPet(req.user.id, companionIdParam(req));
  const checked = checkName(req.body?.name);
  if (!checked.ok) fail(400, checked.error);
  db.prepare('UPDATE pets SET name = ? WHERE id = ? AND user_id = ?').run(checked.name, pet.id, req.user.id);
  res.json({ companion: companionById(req.user.id, pet.id) });
});

app.post('/api/companions/:id/activate', (req, res) => {
  const pet = ownedPet(req.user.id, companionIdParam(req));
  transaction(() => {
    db.prepare('UPDATE pets SET is_active = 0 WHERE user_id = ?').run(req.user.id);
    db.prepare('UPDATE pets SET is_active = 1 WHERE id = ? AND user_id = ?').run(pet.id, req.user.id);
  });
  res.json({ activeId: pet.id });
});

// Taps, petting and play are feelings only: they are recorded, they change no XP and they never cost anything.
app.post('/api/companions/:id/interact', (req, res) => {
  const pet = ownedPet(req.user.id, companionIdParam(req));
  const interaction = req.body?.kind;
  if (!INTERACTIONS.includes(interaction)) fail(400, 'Tap, pet or play.');
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM pet_interactions WHERE user_id = ? AND pet_id = ? AND kind = ?')
    .get(req.user.id, pet.id, interaction);
  db.prepare('INSERT INTO pet_interactions (user_id, pet_id, kind) VALUES (?, ?, ?)').run(req.user.id, pet.id, interaction);
  const reaction = reactionFor({ kind: pet.kind, name: pet.name, interaction, count: Number(n) });
  res.json({ interaction, reaction, count: Number(n) + 1 });
});


// ---------- personalisation: profile, preferences, onboarding, export and deletion ----------

const AVATARS = new Set([...PETS.map((pet) => pet.kind), 'butterfly']);

app.patch('/api/profile', (req, res) => {
  const body = req.body ?? {};
  const updates = {};
  if ('name' in body) {
    const name = cleanText(body.name, 40);
    if (!name) fail(400, 'Tell us what to call you.');
    updates.name = name;
  }
  if ('avatar' in body) {
    if (body.avatar !== null && !AVATARS.has(body.avatar)) fail(400, 'Choose one of the avatars.');
    updates.avatar = body.avatar;
  }
  if (!Object.keys(updates).length) fail(400, 'Nothing to change.');
  transaction(() => {
    for (const [column, value] of Object.entries(updates)) {
      db.prepare(`UPDATE users SET ${column} = ? WHERE id = ?`).run(value, req.user.id);
    }
  });
  res.json({ user: userView(db.prepare('SELECT id, name, email, gentle_mode, is_demo, avatar, onboarded_at, onboarding_skipped FROM users WHERE id = ?').get(req.user.id)) });
});

app.get('/api/preferences', (req, res) => {
  res.json({ preferences: readPrefs(req.user.id), goalAreas: GOAL_AREAS, obstacles: OBSTACLES, preferredTimes: PREFERRED_TIMES, motivations: MOTIVATIONS, availableMinutes: AVAILABLE_MINUTES });
});

app.put('/api/preferences', (req, res) => {
  let partial;
  try {
    partial = cleanPrefs(req.body);
  } catch (error) {
    if (error instanceof PrefError) fail(400, error.message);
    throw error;
  }
  res.json({ preferences: writePrefs(req.user.id, partial) });
});

// The starters that fit the user's answers. Starters already added are marked, so the page never offers them twice.
app.get('/api/onboarding/recommendations', (req, res) => {
  const prefs = readPrefs(req.user.id);
  const exclude = String(req.query.exclude ?? '').split(',').filter((key) => STARTER_KEYS.has(key));
  const limit = Number(req.query.limit) > 0 ? Math.min(Number(req.query.limit), 12) : null;
  const added = new Set(db.prepare('SELECT starter_key FROM habits WHERE user_id = ? AND starter_key IS NOT NULL').all(req.user.id).map((row) => row.starter_key));
  const recommendations = recommendStarters({
    goals: prefs.goals, obstacles: prefs.obstacles, preferredTimes: prefs.preferredTimes, availableMinutes: prefs.availableMinutes,
    exclude, limit
  }).map((item) => ({ ...item, added: added.has(item.key) }));
  res.json({ recommendations });
});

// Finishing onboarding is idempotent. It records the time once and can make the chosen companion the active one.
app.post('/api/onboarding/complete', (req, res) => {
  const kind = req.body?.companionKind ?? null;
  transaction(() => {
    if (kind !== null) {
      const pet = db.prepare('SELECT id FROM pets WHERE user_id = ? AND kind = ?').get(req.user.id, kind);
      if (!pet) fail(400, 'Adopt that companion before choosing it.');
      db.prepare('UPDATE pets SET is_active = 0 WHERE user_id = ?').run(req.user.id);
      db.prepare('UPDATE pets SET is_active = 1 WHERE id = ? AND user_id = ?').run(pet.id, req.user.id);
    }
    db.prepare("UPDATE users SET onboarded_at = COALESCE(onboarded_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), onboarding_skipped = 0 WHERE id = ?").run(req.user.id);
    writePrefs(req.user.id, { onboardingStep: 6 });
  });
  res.json({ onboarded: true });
});

// Skipping counts as finishing, so the page is not shown again. Everything can still be set later in Settings.
app.post('/api/onboarding/skip', (req, res) => {
  db.prepare("UPDATE users SET onboarded_at = COALESCE(onboarded_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), onboarding_skipped = CASE WHEN onboarded_at IS NULL THEN 1 ELSE onboarding_skipped END WHERE id = ?").run(req.user.id);
  res.json({ onboarded: true });
});

app.get('/api/account/export', (req, res) => {
  const date = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Disposition', `attachment; filename="flourish-export-${date}.json"`);
  res.json(buildExport(req.user.id));
});

// Deleting the account needs the password and a typed word, and removes every row the account owns.
app.delete('/api/account', (req, res) => {
  const password = String(req.body?.password ?? '');
  if (req.body?.confirm !== 'DELETE') fail(400, 'Type DELETE to confirm.');
  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id);
  if (!row || !verifyPassword(password, row.password_hash)) fail(403, 'That password does not match this account.');
  transaction(() => {
    db.prepare('DELETE FROM users WHERE id = ?').run(req.user.id);
  });
  res.setHeader('Set-Cookie', cookieHeader('', 0));
  res.json({ deleted: true });
});

// The last fourteen days of completions for the progress chart. Each day uses the same rules as Today, so the
// numbers agree. A day with nothing scheduled has no total and is shown as empty.
app.get('/api/progress/recent', (req, res) => {
  const today = todayFrom(req);
  const hour = hourParam(req.query.hour);
  const days = [];
  for (let offset = 13; offset >= 0; offset -= 1) {
    const day = addDays(today, -offset);
    const { progress } = todayPayload(req.user, day, today, hour);
    days.push({ day, done: progress.done, total: progress.total });
  }
  res.json({ days });
});

// The helper. It reads a request and returns a checklist. It never adds a habit; the person confirms each one.
app.post('/api/assistant', (req, res) => {
  const message = typeof req.body?.message === 'string' ? req.body.message : '';
  const prefs = readPrefs(req.user.id);
  const addedStarterKeys = db.prepare('SELECT starter_key FROM habits WHERE user_id = ? AND starter_key IS NOT NULL').all(req.user.id).map((row) => row.starter_key);
  const activeNames = db.prepare('SELECT name FROM habits WHERE user_id = ? AND archived_on IS NULL').all(req.user.id).map((row) => row.name);
  res.json(suggest({ message, prefs, addedStarterKeys, activeNames }));
});

app.get('/api/today', (req, res) => {
  const today = todayFrom(req);
  const day = dayParam(req.query.day, today);
  res.json(todayPayload(req.user, day, today, hourParam(req.query.hour), req.query.allHabits === "1"));
});

app.post('/api/settings', (req, res) => {
  if (req.body?.gentleMode !== undefined) {
    if (typeof req.body.gentleMode !== 'boolean') fail(400, 'Gentle mode is on or off.');
    db.prepare('UPDATE users SET gentle_mode = ? WHERE id = ?').run(req.body.gentleMode ? 1 : 0, req.user.id);
  }
  res.json({ ok: true, gentleMode: Boolean(db.prepare('SELECT gentle_mode FROM users WHERE id = ?').get(req.user.id).gentle_mode) });
});

// Rest days: a day off that does not break streaks and is left out of the stats.
app.put('/api/rest/:day', (req, res) => {
  if (!isDayKey(req.params.day)) fail(400, 'Dates must look like 2026-12-01.');
  db.prepare('INSERT INTO rest_days (user_id, day) VALUES (?, ?) ON CONFLICT(user_id, day) DO NOTHING')
    .run(req.user.id, req.params.day);
  res.json({ ok: true });
});

app.delete('/api/rest/:day', (req, res) => {
  if (!isDayKey(req.params.day)) fail(400, 'Dates must look like 2026-12-01.');
  db.prepare('DELETE FROM rest_days WHERE user_id = ? AND day = ?').run(req.user.id, req.params.day);
  res.json({ ok: true });
});


app.post('/api/habits', (req, res) => {
  const body = req.body ?? {};
  const starterKey = body.starterKey === undefined ? null : body.starterKey;
  if (starterKey !== null) {
    if (!STARTER_KEYS.has(starterKey)) fail(400, 'That starter habit does not exist.');
    const existing = db.prepare('SELECT id FROM habits WHERE user_id = ? AND starter_key = ?').get(req.user.id, starterKey);
    // A starter habit is added once. Adding it again returns the one already there.
    if (existing) return res.status(200).json({ id: existing.id, duplicate: true });
  }
  const fields = validateHabitFields(body, { requireName: true });
  const descriptive = readDescriptive(body);
  const kind = fields.kind ?? 'habit';
  const today = todayFrom(req);
  const day = dayParam(body.day, today);
  if (day > today) fail(400, 'You can only add habits for days that have started.');
  const config = readConfig(body, { habit_type: 'boolean', schedule_mode: 'weekdays', schedule_mask: 127, weekly_goal: 7 });

  const habitId = transaction(() => {
    const result = db.prepare(`
      INSERT INTO habits (user_id, name, emoji, kind, weekly_goal, remind_at, remind_days, created_on, schedule_mode, schedule_mask,
        time_of_day, category, reason, difficulty, starter_key)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      req.user.id,
      fields.name,
      fields.emoji ?? null,
      kind,
      config.weekly_goal,
      kind === 'habit' ? fields.remind_at ?? null : null,
      kind === 'habit' ? fields.remind_days ?? 127 : 127,
      day,
      config.schedule_mode === 'weekly' ? 'weekly' : 'weekdays',
      config.schedule_mask,
      fields.time_of_day ?? 'anytime',
      descriptive.category ?? 'general',
      descriptive.reason ?? null,
      descriptive.difficulty ?? 'medium',
      starterKey
    );
    const id = Number(result.lastInsertRowid);
    ensureBuddy(req.user.id, descriptive.category ?? 'general');
    if (kind === 'habit') {
      writeVersion({ id, user_id: req.user.id, created_on: day, versions: [] }, day, config);
    } else {
      // Logging an activity marks it done on the day it happened.
      db.prepare('INSERT INTO completions (habit_id, user_id, day) VALUES (?, ?, ?)').run(id, req.user.id, day);
      settleHabit(req.user.id, id, todayFrom(req));
    }
    return id;
  });

  res.status(201).json({ id: habitId });
});

// Changing a habit: descriptive fields change the habit; schedule, type, target and unit start a new version
// from today, so earlier days keep the rules they were judged by.
app.patch('/api/habits/:id', (req, res) => {
  const habit = loadHabit(req.user.id, habitIdParam(req));
  if (habit.archived_on) fail(409, 'Restore this habit before changing it.');
  const body = req.body ?? {};
  const fields = { ...validateHabitFields(body, { requireName: false }), ...readDescriptive(body) };
  if ('companionId' in body) fields.pet_id = companionIdFrom(req.user.id, body.companionId);
  const versioned = hasVersionedChange(body);
  if (Object.keys(fields).length === 0 && !versioned) fail(400, 'Nothing to change.');
  const today = todayFrom(req);

  transaction(() => {
    if (versioned) {
      if (habit.kind !== 'habit') fail(400, 'An activity has no schedule or target.');
      writeVersion(habit, today, readConfig(body, configOn(habit, today)));
    }
    const keys = Object.keys(fields);
    if (keys.length > 0) {
      const assignments = keys.map((key) => `${key} = ?`).join(', ');
      db.prepare(`UPDATE habits SET ${assignments} WHERE id = ? AND user_id = ?`)
        .run(...keys.map((key) => fields[key]), habit.id, req.user.id);
      if (fields.category) ensureBuddy(req.user.id, fields.category);
    }
  });
  res.json({ ok: true });
});

// Removing a habit archives it: it leaves Today and reminders, but its history stays in the analysis.
// Pass ?purge=1 to delete it and its history for good.
app.delete('/api/habits/:id', (req, res) => {
  const habitId = habitIdParam(req);
  ownedHabit(req.user.id, habitId);
  if (req.query.purge === '1') {
    db.prepare('DELETE FROM habits WHERE id = ? AND user_id = ?').run(habitId, req.user.id);
    return res.json({ ok: true, purged: true });
  }
  db.prepare('UPDATE habits SET archived_on = COALESCE(archived_on, ?) WHERE id = ? AND user_id = ?')
    .run(todayFrom(req), habitId, req.user.id);
  res.json({ ok: true, archived: true });
});

app.post('/api/habits/:id/restore', (req, res) => {
  const habitId = habitIdParam(req);
  ownedHabit(req.user.id, habitId);
  db.prepare('UPDATE habits SET archived_on = NULL WHERE id = ? AND user_id = ?').run(habitId, req.user.id);
  res.json({ ok: true });
});

app.get('/api/habits/archived', (req, res) => {
  const rows = db.prepare(`
    SELECT id, name, emoji, kind, archived_on FROM habits
    WHERE user_id = ? AND archived_on IS NOT NULL ORDER BY archived_on DESC, id DESC
  `).all(req.user.id);
  res.json({ habits: rows });
});

// Pauses: the habit is not expected while paused, and its streak carries across the pause.
app.post('/api/habits/:id/pause', (req, res) => {
  const habit = loadHabit(req.user.id, habitIdParam(req));
  const today = todayFrom(req);
  const day = dayParam(req.body?.day, today);
  if (day > today) fail(400, 'You can pause from today or an earlier day.');
  const changed = transaction(() => pauseHabit(habit, day));
  res.json({ ok: true, paused: true, changed });
});

app.post('/api/habits/:id/resume', (req, res) => {
  const habit = loadHabit(req.user.id, habitIdParam(req));
  const today = todayFrom(req);
  const day = dayParam(req.body?.day, today);
  if (day > today) fail(400, 'You can resume from today or an earlier day.');
  const changed = transaction(() => resumeHabit(habit, day));
  res.json({ ok: true, paused: false, changed });
});

// Ticks are checked against the habit's lifetime: not before it was planted, not after it was archived,
// and not in the future.
function checkTickDay(habit, day, today) {
  if (!isDayKey(day)) fail(400, 'Dates must look like 2026-12-01.');
  if (day > today) fail(400, 'You can only tick days that have started.');
  if (day < habit.created_on) fail(400, 'That habit was not planted until later.');
  if (habit.archived_on && day >= habit.archived_on) fail(409, 'That habit is archived. Restore it to tick it again.');
}

// Measured habits (count, time and limit) take progress records, not ticks.
function measuredOn(habit, day) {
  const cfg = configOn(habit, day);
  return habit.kind === 'habit' && cfg.habit_type !== 'boolean';
}

// Ticking a day records it as standard (the full goal) or gentle (the smaller version). Ticking the other form
// later changes the record, so a day is never both. Only the standard form counts toward full-goal progress.
const COMPLETION_MODES = new Set(['standard', 'gentle']);

app.put('/api/habits/:id/days/:day', (req, res) => {
  const habitId = habitIdParam(req);
  const habit = loadHabit(req.user.id, habitId);
  checkTickDay(habit, req.params.day, todayFrom(req));
  if (measuredOn(habit, req.params.day)) fail(400, 'Log progress for this habit instead.');
  const mode = req.body?.mode === undefined ? 'standard' : req.body.mode;
  if (!COMPLETION_MODES.has(mode)) fail(400, 'A completion is standard or gentle.');
  let rewards = null;
  transaction(() => {
    db.prepare(`
      INSERT INTO completions (habit_id, user_id, day, mode) VALUES (?, ?, ?, ?)
      ON CONFLICT(habit_id, day) DO UPDATE SET mode = excluded.mode
    `).run(habitId, req.user.id, req.params.day, mode);
    rewards = settleHabit(req.user.id, habitId, todayFrom(req));
  });
  afterChange(req.user.id, todayFrom(req));
  res.json({ ok: true, level: mode, rewards: rewardNotice(rewards) });
});

// Gentle Mode choices for today: up to two habits to focus on. Replaces the list; an empty list clears it.
app.put('/api/gentle/:day', (req, res) => {
  const today = todayFrom(req);
  const day = req.params.day;
  if (!isDayKey(day)) fail(400, 'Dates must look like 2026-12-01.');
  if (day !== today) fail(400, 'Priorities are set for today.');
  const list = req.body?.priorities;
  if (!Array.isArray(list) || list.length > 2) fail(400, 'Choose up to two habits to focus on.');
  const ids = list.map((value) => Number(value));
  if (ids.some((id) => !Number.isInteger(id) || id < 1) || new Set(ids).size !== ids.length) {
    fail(400, 'Choose each habit once.');
  }
  const active = loadHabitGraph(req.user.id)
    .filter((habit) => habit.kind === 'habit' && isActiveOn(habit, day))
    .map((habit) => habit.id);
  if (ids.some((id) => !active.includes(id))) fail(400, 'Only active habits can be prioritised.');

  if (ids.length === 0) {
    db.prepare('DELETE FROM gentle_days WHERE user_id = ? AND day = ?').run(req.user.id, day);
  } else {
    db.prepare(`
      INSERT INTO gentle_days (user_id, day, priority_ids, updated_at) VALUES (?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      ON CONFLICT(user_id, day) DO UPDATE SET priority_ids = excluded.priority_ids, updated_at = excluded.updated_at
    `).run(req.user.id, day, JSON.stringify(ids));
  }
  res.json({ ok: true, priorities: ids });
});

app.delete('/api/habits/:id/days/:day', (req, res) => {
  const habitId = habitIdParam(req);
  const habit = loadHabit(req.user.id, habitId);
  if (!isDayKey(req.params.day)) fail(400, 'Dates must look like 2026-12-01.');
  if (habit.archived_on && req.params.day >= habit.archived_on) fail(409, 'That habit is archived. Restore it to change it.');
  if (measuredOn(habit, req.params.day)) fail(400, 'Remove progress records for this habit instead.');
  let rewards = null;
  transaction(() => {
    db.prepare('DELETE FROM completions WHERE habit_id = ? AND user_id = ? AND day = ?')
      .run(habitId, req.user.id, req.params.day);
    rewards = settleHabit(req.user.id, habitId, todayFrom(req));
  });
  afterChange(req.user.id, todayFrom(req));
  res.json({ ok: true, rewards: rewardNotice(rewards) });
});

// ---------- progress records (count, time and limit habits) ----------

const MAX_PROGRESS = 100000;
const PROGRESS_KEY = /^[A-Za-z0-9_-]{8,64}$/;

function dayTotal(userId, habitId, day) {
  const row = db.prepare('SELECT COALESCE(SUM(amount), 0) AS total, COUNT(*) AS n FROM habit_progress WHERE user_id = ? AND habit_id = ? AND day = ?')
    .get(userId, habitId, day);
  return { total: Math.round(Number(row.total) * 100) / 100, records: Number(row.n) };
}

// Brings the day's reward in line with its progress, so XP is never double counted.
function syncProgressReward(userId, habit, day, today) {
  const { total, records } = dayTotal(userId, habit.id, day);
  const cfg = configOn(habit, day);
  // Only a completion at the full standard goal is rewarded. Gentle completions are recorded but not rewarded yet.
  const met = records > 0 ? metFromTotal(cfg, total) : doneOn(habit, undefined, day, today, { full: true });
  const rewards = settleHabit(userId, habit.id, today);
  afterChange(userId, today);
  return { total, met, rewards: rewardNotice(rewards) };
}

app.get('/api/habits/:id/progress', (req, res) => {
  const habit = loadHabit(req.user.id, habitIdParam(req));
  const today = todayFrom(req);
  const day = dayParam(req.query.day, today);
  const cfg = configOn(habit, day);
  const records = db.prepare(`
    SELECT id, amount, source, created_at AS createdAt FROM habit_progress
    WHERE user_id = ? AND habit_id = ? AND day = ? ORDER BY id
  `).all(req.user.id, habit.id, day);
  const { total, records: count } = dayTotal(req.user.id, habit.id, day);
  res.json({
    day,
    habitType: cfg.habit_type,
    unit: cfg.unit,
    target: cfg.target_value,
    stretch: cfg.stretch_value,
    total,
    level: count > 0 ? levelFromTotal(cfg, total) : levelOn(habit, undefined, day, today),
    met: count > 0 ? metFromTotal(cfg, total) : doneOn(habit, undefined, day, today, { full: true }),
    records
  });
});

// Logs progress. A repeated request with the same clientKey changes nothing and returns the same record.
// Amounts can be negative to correct a log, but a day's total can never go below zero.
app.post('/api/habits/:id/progress', (req, res) => {
  const habit = loadHabit(req.user.id, habitIdParam(req));
  const body = req.body ?? {};
  const today = todayFrom(req);
  const day = dayParam(body.day, today);
  checkTickDay(habit, day, today);
  if (!measuredOn(habit, day)) fail(400, 'Tick this habit instead.');
  const cfg = configOn(habit, day);

  const amount = typeof body.amount === 'number' ? body.amount : Number(body.amount);
  if (!Number.isFinite(amount) || amount === 0 || Math.abs(amount) > MAX_PROGRESS) {
    fail(400, `Enter a number other than zero, up to ${MAX_PROGRESS}.`);
  }
  if (Math.round(amount * 100) / 100 !== amount) fail(400, 'Use at most two decimal places.');

  const clientKey = typeof body.clientKey === 'string' ? body.clientKey : '';
  if (!PROGRESS_KEY.test(clientKey)) fail(400, 'Each progress entry needs a client key of 8 to 64 letters, numbers, dashes or underscores.');
  const source = body.source === 'timer' ? 'timer' : 'manual';

  const outcome = transaction(() => {
    const existing = db.prepare('SELECT id, day, amount FROM habit_progress WHERE user_id = ? AND client_key = ?')
      .get(req.user.id, clientKey);
    if (existing) return { duplicate: true, id: existing.id };

    const { total: before } = dayTotal(req.user.id, habit.id, day);
    const after = Math.round((before + amount) * 100) / 100;
    if (after < 0) fail(400, 'That would take the day below zero.');
    if (after > MAX_PROGRESS) fail(400, `A day can total at most ${MAX_PROGRESS}.`);

    const result = db.prepare(`
      INSERT INTO habit_progress (habit_id, user_id, day, amount, source, client_key)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, client_key) DO NOTHING
    `).run(habit.id, req.user.id, day, amount, source, clientKey);
    if (result.changes === 0) {
      const raced = db.prepare('SELECT id FROM habit_progress WHERE user_id = ? AND client_key = ?').get(req.user.id, clientKey);
      return { duplicate: true, id: raced.id };
    }
    const reward = syncProgressReward(req.user.id, habit, day, today);
    return { duplicate: false, id: Number(result.lastInsertRowid), total: reward.total, met: reward.met, rewards: reward.rewards };
  });

  if (outcome.duplicate) {
    const record = db.prepare('SELECT id, day, amount, source FROM habit_progress WHERE id = ?').get(outcome.id);
    const { total } = dayTotal(req.user.id, habit.id, record.day);
    return res.status(200).json({ ok: true, duplicate: true, record, total, level: levelFromTotal(cfg, total), met: metFromTotal(cfg, total) });
  }
  res.status(201).json({
    ok: true,
    duplicate: false,
    record: { id: outcome.id, day, amount, source },
    total: outcome.total,
    level: levelFromTotal(cfg, outcome.total),
    met: outcome.met,
    stretchMet: cfg.stretch_value != null && (cfg.habit_type === 'reduction'
      ? outcome.total <= cfg.stretch_value
      : outcome.total >= cfg.stretch_value)
  });
});

app.delete('/api/habits/:id/progress/:recordId', (req, res) => {
  const habit = loadHabit(req.user.id, habitIdParam(req));
  const recordId = Number(req.params.recordId);
  if (!Number.isInteger(recordId) || recordId < 1) fail(400, 'That record does not exist.');
  const record = db.prepare('SELECT id, day FROM habit_progress WHERE id = ? AND habit_id = ? AND user_id = ?')
    .get(recordId, habit.id, req.user.id);
  if (!record) fail(404, 'That record was not found.');
  if (habit.archived_on && record.day >= habit.archived_on) fail(409, 'That habit is archived. Restore it to change it.');
  const result = transaction(() => {
    db.prepare('DELETE FROM habit_progress WHERE id = ?').run(recordId);
    return syncProgressReward(req.user.id, habit, record.day, todayFrom(req));
  });
  res.json({ ok: true, day: record.day, total: result.total, met: result.met, rewards: result.rewards });
});

// The Growth Coach. Suggestions are only made from real history and are changed only when the person accepts them.
function coachRoute(work) {
  return (req, res) => {
    try {
      res.json(work(req));
    } catch (error) {
      if (error instanceof CoachError) return res.status(error.status).json({ error: error.message });
      throw error;
    }
  };
}

app.get('/api/coach', coachRoute((req) => coachView(req.user.id, todayFrom(req))));
app.post('/api/coach/:key/decision', coachRoute((req) => decide(req.user.id, String(req.params.key || '').slice(0, 80), req.body ?? {}, todayFrom(req))));
app.post('/api/coach/experiments/:id/keep', coachRoute((req) => keepExperiment(req.user.id, Number(req.params.id), todayFrom(req))));
app.post('/api/coach/experiments/:id/revert', coachRoute((req) => revertExperiment(req.user.id, Number(req.params.id), todayFrom(req))));

// Stage 10: achievements, the comeback, quests and challenges. Errors that carry a status come back as JSON.
const gameRoute = (work) => (req, res, next) => {
  let result;
  try {
    result = work(req);
  } catch (error) {
    if (error instanceof GameError) return res.status(error.status).json({ error: error.message });
    return next(error);
  }
  return res.json(result);
};
app.get('/api/achievements', gameRoute((req) => achievementsView(req.user.id, todayFrom(req))));
app.post('/api/achievements/:code/acknowledge', gameRoute((req) => {
  acknowledgeAchievement(req.user.id, String(req.params.code).slice(0, 40));
  return achievementsView(req.user.id, todayFrom(req));
}));
app.get('/api/comeback', gameRoute((req) => comebackView(req.user.id, todayFrom(req))));
app.post('/api/comeback/plan', gameRoute((req) => startPlan(req.user.id, req.body?.habitIds, todayFrom(req))));
app.post('/api/comeback/dismiss', gameRoute((req) => dismissPlan(req.user.id, todayFrom(req))));
app.get('/api/quests', gameRoute((req) => questsView(req.user.id, todayFrom(req))));
app.post('/api/quests/:key/decline', gameRoute((req) => declineQuest(req.user.id, String(req.params.key).slice(0, 120), todayFrom(req))));
app.get('/api/challenges', gameRoute((req) => challengesView(req.user.id, todayFrom(req))));
app.post('/api/challenges/:key/join', gameRoute((req) => joinChallenge(req.user.id, String(req.params.key).slice(0, 60), req.body?.habitIds, todayFrom(req), { shareProfile: req.body?.shareProfile, displayName: req.body?.displayName })));
app.get('/api/challenges/:key/community', gameRoute((req) => communityView(req.user.id, String(req.params.key).slice(0, 60), todayFrom(req))));
app.patch('/api/challenges/:key/sharing', gameRoute((req) => setSharing(req.user.id, String(req.params.key).slice(0, 60), req.body ?? {}, todayFrom(req))));
app.post('/api/challenges/:key/cheer', gameRoute((req) => sendCheer(req.user.id, String(req.params.key).slice(0, 60), req.body?.participationId, req.body?.cheerKey, todayFrom(req))));
app.post('/api/challenges/:key/leave', gameRoute((req) => leaveChallenge(req.user.id, String(req.params.key).slice(0, 60), todayFrom(req))));

// Stage 11A: focus sessions. Time is worked out from timestamps on the server, and the client keeps its clock in step.
const focusId = (req) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) fail(400, 'That focus session was not found.');
  return id;
};
app.get('/api/focus/options', (req, res) => res.json({
  activities: COMPANION_ACTIVITIES,
  focusMinutes: FOCUS_MINUTES,
  breakMinutes: BREAK_MINUTES
}));
app.get('/api/focus/active', gameRoute((req) => ({ session: activeFocus(req.user.id, todayFrom(req)), serverNow: Date.now() })));
app.get('/api/focus/history', gameRoute((req) => ({ sessions: focusHistory(req.user.id) })));
app.post('/api/focus', (req, res, next) => {
  try {
    const { session, duplicate } = startFocus(req.user.id, req.body ?? {}, todayFrom(req));
    res.status(duplicate ? 200 : 201).json({ ok: true, duplicate, session, serverNow: Date.now() });
  } catch (error) {
    if (error instanceof GameError) return res.status(error.status).json({ error: error.message });
    return next(error);
  }
});
app.post('/api/focus/:id/pause', gameRoute((req) => ({ session: pauseFocus(req.user.id, focusId(req), todayFrom(req)), serverNow: Date.now() })));
app.post('/api/focus/:id/resume', gameRoute((req) => ({ session: resumeFocus(req.user.id, focusId(req), todayFrom(req)), serverNow: Date.now() })));
app.post('/api/focus/:id/stop', gameRoute((req) => ({ session: stopFocus(req.user.id, focusId(req), todayFrom(req)), serverNow: Date.now() })));

// Stage 11A: habit stacks and obstacle notes.
app.get('/api/habit-stacks', gameRoute((req) => ({ stacks: listStacks(req.user.id) })));
app.post('/api/habit-stacks', gameRoute((req) => ({ stack: createStack(req.user.id, req.body ?? {}) })));
app.put('/api/habit-stacks/:id', gameRoute((req) => ({ stack: updateStack(req.user.id, focusId(req), req.body ?? {}, todayFrom(req)) })));
app.delete('/api/habit-stacks/:id', gameRoute((req) => deleteStack(req.user.id, focusId(req))));
app.post('/api/habits/:id/obstacles', gameRoute((req) => ({ obstacle: logObstacle(req.user.id, habitIdParam(req), req.body ?? {}, todayFrom(req)) })));
app.delete('/api/obstacles/:id', gameRoute((req) => deleteObstacle(req.user.id, focusId(req))));

// Stage 11B: wellness check-ins and reflections. Private to the signed-in person: every route reads only their own records.
const WELLBEING_RANGE_DAYS = 366;
function wellbeingRange(req, today) {
  const to = dayParam(req.query.to, today);
  const from = dayParam(req.query.from, addDays(to, -29));
  if (from > to) fail(400, 'The start date comes before the end date.');
  if (diffDays(from, to) > WELLBEING_RANGE_DAYS) fail(400, 'Choose a period of up to a year.');
  return { from, to };
}
app.get('/api/wellbeing', gameRoute((req) => {
  const today = todayFrom(req);
  const day = dayParam(req.query.day, today);
  const user = db.prepare('SELECT gentle_mode FROM users WHERE id = ?').get(req.user.id);
  const pet = db.prepare('SELECT name FROM pets WHERE user_id = ? ORDER BY is_active DESC, id LIMIT 1').get(req.user.id);
  return todayPanel(req.user.id, day, today, {
    gentleMode: Boolean(user?.gentle_mode),
    companionName: pet ? pet.name : null,
    companionOn: readPrefs(req.user.id).companionMessagesOn
  });
}));
app.get('/api/checkins', gameRoute((req) => {
  const { from, to } = wellbeingRange(req, todayFrom(req));
  return { checkins: listCheckins(req.user.id, from, to) };
}));
app.put('/api/checkins/:day', gameRoute((req) => ({ checkin: saveCheckin(req.user.id, String(req.params.day), req.body ?? {}, todayFrom(req)) })));
app.delete('/api/checkins/:day', gameRoute((req) => deleteCheckin(req.user.id, String(req.params.day))));
app.get('/api/reflections', gameRoute((req) => {
  const { from, to } = wellbeingRange(req, todayFrom(req));
  return { reflections: listReflections(req.user.id, from, to) };
}));
app.put('/api/reflections/:day', gameRoute((req) => ({ reflection: saveReflection(req.user.id, String(req.params.day), req.body ?? {}, todayFrom(req)) })));
app.delete('/api/reflections/:day', gameRoute((req) => deleteReflection(req.user.id, String(req.params.day))));

// Stage 11B: snoozing a habit reminder. Offered on the notification as well as here.
app.post('/api/reminders/snooze', gameRoute((req) => {
  const minutes = Number(req.body?.minutes);
  if (!SNOOZE_MINUTES.includes(minutes)) fail(400, 'Snooze for 10 minutes, an hour or a day.');
  return snoozeHabit(req.user.id, Number(req.body?.habitId), minutes, Date.now());
}));

// My Growth: the same numbers the coach uses, filtered by date, habit, category and completion type.
app.get('/api/growth', (req, res) => res.json(growthView(req.user.id, todayFrom(req), req.query)));
app.get('/api/growth/report', (req, res) => {
  const today = todayFrom(req);
  const period = req.query.period === 'month' ? 'month' : 'week';
  const anchor = dayParam(req.query.anchor, today);
  res.json(reportView(req.user.id, today, period, anchor));
});

app.get('/api/analysis', (req, res) => {
  const range = req.query.range === 'month' ? 'month' : 'week';
  const today = todayFrom(req);
  const anchor = dayParam(req.query.anchor, today);
  const data = computeAnalysis({
    habits: loadHabitGraph(req.user.id),
    completions: loadCompletions(req.user.id),
    progress: loadProgress(req.user.id),
    rest: loadRest(req.user.id),
    gentle: req.user.gentleMode,
    today,
    range,
    anchor
  });
  res.json(data);
});

app.get('/api/push/key', (req, res) => {
  res.json({ publicKey: publicVapidKey() });
});

app.post('/api/push/subscribe', (req, res) => {
  const subscription = req.body?.subscription;
  if (!subscription?.endpoint || !subscription?.keys?.p256dh || !subscription?.keys?.auth) {
    fail(400, 'That notification subscription looks incomplete.');
  }
  saveSubscription(req.user.id, subscription, req.body?.timezone);
  res.json({ ok: true });
});

app.post('/api/push/unsubscribe', (req, res) => {
  removeSubscription(req.user.id, String(req.body?.endpoint ?? ''));
  res.json({ ok: true });
});

app.post('/api/push/test', async (req, res) => {
  const sent = await sendTestReminder(req.user.id);
  res.json({ sent });
});

app.post('/api/todos', (req, res) => {
  const day = req.body?.day;
  if (!isDayKey(day)) fail(400, 'Dates must look like 2026-12-01.');
  const text = cleanText(req.body?.text, 120);
  if (!text) fail(400, 'Write what you need to do.');

  const result = db.prepare('INSERT INTO todos (user_id, day, text) VALUES (?, ?, ?)').run(req.user.id, day, text);
  res.status(201).json({ id: Number(result.lastInsertRowid) });
});

app.patch('/api/todos/:id', (req, res) => {
  const todoId = todoIdParam(req);
  const body = req.body ?? {};
  const changes = {};
  if (body.done !== undefined) {
    if (typeof body.done !== 'boolean') fail(400, 'Done must be true or false.');
    changes.done = body.done ? 1 : 0;
  }
  if (body.text !== undefined) {
    const text = cleanText(body.text, 120);
    if (!text) fail(400, 'Write what you need to do.');
    changes.text = text;
  }
  const keys = Object.keys(changes);
  if (keys.length === 0) fail(400, 'Nothing to change.');

  db.prepare(`UPDATE todos SET ${keys.map((key) => `${key} = ?`).join(', ')} WHERE id = ? AND user_id = ?`)
    .run(...keys.map((key) => changes[key]), todoId, req.user.id);
  res.json({ ok: true });
});

app.delete('/api/todos/:id', (req, res) => {
  const todoId = todoIdParam(req);
  db.prepare('DELETE FROM todos WHERE id = ? AND user_id = ?').run(todoId, req.user.id);
  res.json({ ok: true });
});

// ---------- errors ----------

app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Not found.' });
});

app.use((error, req, res, next) => {
  if (error instanceof ApiError || error instanceof HabitError) return res.status(error.status).json({ error: error.message });
  if (error?.type === 'entity.parse.failed') return res.status(400).json({ error: 'The request was not valid JSON.' });
  if (error?.type === 'entity.too.large') return res.status(413).json({ error: 'That request is too large.' });
  if (error?.type === 'charset.unsupported' || error?.type === 'encoding.unsupported') {
    return res.status(415).json({ error: 'Send JSON as UTF-8.' });
  }
  console.error(error);
  res.status(500).json({ error: 'Something went wrong on our side. Please try again.' });
});

// ---------- start ----------

const port = Number(process.env.PORT) || 3000;
db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(new Date().toISOString());
setupVapid();
startReminderSchedule();

app.listen(port, () => {
  console.log(`Flourish is running at http://localhost:${port}`);
  console.log('Reminders are checked every minute and sent to subscribed devices when due.');
});

