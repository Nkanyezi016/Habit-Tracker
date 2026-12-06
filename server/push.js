// Web Push: the 2-hourly log reminder, and a reminder for each habit at the time the user chose.
// Reminders are skipped on rest days and on days a habit is not scheduled.
import * as webpush from 'web-push';
import { db } from './db.js';
import { isScheduled, isEligible, isPeriodHabit } from './stats.js';
import { loadHabitGraph } from './habits.js';
import { cleanTimeZone, localClock } from './dates.js';
import { readPrefs } from './prefs.js';
import { reminderAllowed } from './quiet.js';

const REMINDER_MINUTES = Number(process.env.REMINDER_INTERVAL_MINUTES) || 120;
const HABIT_CHECK_SECONDS = 60;

const getSetting = db.prepare('SELECT value FROM settings WHERE key = ?');
const putSetting = db.prepare(
  'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
);

// Uses VAPID keys from the environment when given, otherwise creates them once and stores them.
export function setupVapid() {
  let publicKey = process.env.VAPID_PUBLIC_KEY;
  let privateKey = process.env.VAPID_PRIVATE_KEY;

  if (!publicKey || !privateKey) {
    publicKey = getSetting.get('vapid_public')?.value;
    privateKey = getSetting.get('vapid_private')?.value;
    if (!publicKey || !privateKey) {
      const keys = webpush.generateVAPIDKeys();
      publicKey = keys.publicKey;
      privateKey = keys.privateKey;
      putSetting.run('vapid_public', publicKey);
      putSetting.run('vapid_private', privateKey);
    }
  }

  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:reminders@example.com', publicKey, privateKey);
  return publicKey;
}

export function saveSubscription(userId, subscription, timezone) {
  db.prepare(`
    INSERT INTO push_subscriptions (endpoint, user_id, p256dh, auth, timezone)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET
      user_id = excluded.user_id,
      p256dh = excluded.p256dh,
      auth = excluded.auth,
      timezone = excluded.timezone
  `).run(subscription.endpoint, userId, subscription.keys.p256dh, subscription.keys.auth, cleanTimeZone(timezone));
}

export function removeSubscription(userId, endpoint) {
  db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?').run(endpoint, userId);
}

function reminderFor(userId, { test = false } = {}) {
  const pet = db.prepare('SELECT name FROM pets WHERE user_id = ? ORDER BY id LIMIT 1').get(userId);
  const buddy = pet?.name || 'Your buddy';
  return JSON.stringify({
    title: test ? 'Test reminder' : 'Flourish',
    body: `${buddy} is waiting! Tick off a habit, or add something you did today.`,
    url: '/',
    tag: 'log-reminder'
  });
}

async function deliver(row, payload) {
  try {
    await webpush.sendNotification(
      { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
      payload,
      { TTL: 60 * 60 }
    );
    return true;
  } catch (error) {
    // 404 or 410 means the browser has unsubscribed, so forget that device.
    if (error.statusCode === 404 || error.statusCode === 410) {
      db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(row.endpoint);
    } else {
      console.warn('Reminder could not be delivered:', error.statusCode || error.message);
    }
    return false;
  }
}

export async function sendReminders(now = new Date()) {
  const rows = db.prepare('SELECT endpoint, user_id, p256dh, auth, timezone FROM push_subscriptions').all();
  let sent = 0;
  for (const row of rows) {
    // Switched-off reminders and quiet hours both hold this back. Times follow the person's own timezone.
    const prefs = readPrefs(row.user_id);
    const { time } = localClock(prefs.timezone || row.timezone, now);
    if (!reminderAllowed(prefs, time)) continue;
    if (await deliver(row, reminderFor(row.user_id))) sent += 1;
  }
  return sent;
}

export async function sendTestReminder(userId) {
  const rows = db.prepare('SELECT endpoint, user_id, p256dh, auth FROM push_subscriptions WHERE user_id = ?').all(userId);
  let sent = 0;
  for (const row of rows) {
    if (await deliver(row, reminderFor(userId, { test: true }))) sent += 1;
  }
  return sent;
}

// Habits due at this minute on each device's clock, and not yet ticked for that day.
const dueHabits = db.prepare(`
  SELECT h.id, h.name, h.schedule_mode, h.schedule_mask, h.weekly_goal, h.created_on, h.archived_on FROM habits h
  WHERE h.user_id = ?
    AND h.kind = 'habit'
    AND h.remind_at = ?
    AND h.created_on <= ?
    AND h.archived_on IS NULL
    AND NOT EXISTS (SELECT 1 FROM completions c WHERE c.habit_id = h.id AND c.day = ?)
    AND NOT EXISTS (SELECT 1 FROM rest_days r WHERE r.user_id = h.user_id AND r.day = ?)
`);

// Keys of reminders already sent, so a habit is only nudged once per device per minute.
const sentHabitReminders = new Set();

export async function sendHabitReminders(now = new Date()) {
  const subscriptions = db.prepare('SELECT endpoint, user_id, p256dh, auth, timezone FROM push_subscriptions').all();
  let sent = 0;

  for (const subscription of subscriptions) {
    // Quiet hours and the reminders switch come from the account; the time is read in the account's timezone.
    const prefs = readPrefs(subscription.user_id);
    const { day, time } = localClock(prefs.timezone || subscription.timezone, now);
    if (!reminderAllowed(prefs, time)) continue;
    // Reminders follow each habit's schedule as it stood that day. Paused habits stay quiet, and weekly or
    // monthly goals remind every day.
    const graph = new Map(loadHabitGraph(subscription.user_id).map((item) => [item.id, item]));
    for (const row of dueHabits.all(subscription.user_id, time, day, day, day)) {
      const habit = graph.get(row.id);
      if (!habit || !isEligible(habit, day) || !(isScheduled(habit, day) || isPeriodHabit(habit, day))) continue;
      const key = `${day} ${time} ${habit.id} ${subscription.endpoint}`;
      if (sentHabitReminders.has(key)) continue;
      sentHabitReminders.add(key);

      const payload = JSON.stringify({
        title: `Time for ${habit.name}`,
        body: 'Tick it off when you have done it.',
        url: '/',
        tag: `habit-${habit.id}`
      });
      if (await deliver(subscription, payload)) sent += 1;
    }
  }

  // Forget keys from days well in the past so the set stays small.
  const cutoff = new Date(now.getTime() - 2 * 86_400_000).toISOString().slice(0, 10);
  for (const key of sentHabitReminders) {
    if (key.slice(0, 10) < cutoff) sentHabitReminders.delete(key);
  }

  return sent;
}

export function startReminderSchedule() {
  const interval = setInterval(() => {
    sendReminders()
      .then((sent) => sent && console.log(`Sent ${sent} reminder(s).`))
      .catch((error) => console.warn('Reminder run failed:', error.message));
  }, REMINDER_MINUTES * 60 * 1000);
  interval.unref();

  const habitCheck = setInterval(() => {
    sendHabitReminders()
      .then((sent) => sent && console.log(`Sent ${sent} habit reminder(s).`))
      .catch((error) => console.warn('Habit reminder run failed:', error.message));
  }, HABIT_CHECK_SECONDS * 1000);
  habitCheck.unref();

  return REMINDER_MINUTES;
}

export function publicVapidKey() {
  return process.env.VAPID_PUBLIC_KEY || getSetting.get('vapid_public')?.value || null;
}
