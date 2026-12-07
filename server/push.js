// Web Push: the reminders people chose. Each device is checked once a minute, on the clock of the person's own timezone.
//
// What is sent, and when:
// - The log reminder, every N hours from local midnight (the person chooses N: 1, 2, 3, 4, 6 or 8).
// - A habit reminder at the habit's time, on the weekdays the habit has chosen, unless it is snoozed, paused,
//   archived, already done that day, or on a rest day.
// - An optional weekly summary on Monday morning.
// - Achievement notices, when they are unlocked, and a gentle comeback reminder once per break.
//
// Every reminder is claimed in reminder_sent before it is sent, so a restart or an overlapping check cannot send it twice.
// Quiet hours and the reminders switch apply to every kind except the explicit test reminder.
import * as webpush from 'web-push';
import { db } from './db.js';
import { isScheduled, isEligible, isPeriodHabit } from './stats.js';
import { loadHabitGraph, loadRest } from './habits.js';
import { addDays, cleanTimeZone, localClock, diffDays } from './dates.js';
import { readPrefs } from './prefs.js';
import { reminderAllowed } from './quiet.js';
import {
  habitReminderDue, logReminderDue, weeklySummaryDue, comebackReminderDue, isSnoozed, snoozeJustEnded, remindsOn, SNOOZE_MINUTES,
  habitReminderText, logReminderText, weeklySummaryText, comebackText, achievementText
} from './schedule.js';
import { GameError } from './bloom.js';

const TICK_SECONDS = 60;
const KEEP_SENT_DAYS = 30;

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

function buddyNameOf(userId) {
  const pet = db.prepare('SELECT name FROM pets WHERE user_id = ? ORDER BY id LIMIT 1').get(userId);
  return pet?.name || 'Your buddy';
}

function devicesOf(userId) {
  return db.prepare('SELECT endpoint, user_id, p256dh, auth, timezone FROM push_subscriptions WHERE user_id = ?').all(userId);
}

async function deliver(row, payload) {
  try {
    await webpush.sendNotification(
      { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
      JSON.stringify({ url: '/', ...payload }),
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

// Claims a reminder for this user and key. Returns false when it was already sent.
function claim(userId, refKey, day) {
  const info = db.prepare('INSERT OR IGNORE INTO reminder_sent (user_id, ref_key, sent_on) VALUES (?, ?, ?)')
    .run(userId, refKey, day);
  return info.changes === 1;
}

export async function sendTestReminder(userId) {
  let sent = 0;
  for (const row of devicesOf(userId)) {
    if (await deliver(row, { title: 'Test reminder', body: `${buddyNameOf(userId)} says hello. Reminders are working.`, tag: 'test' })) sent += 1;
  }
  return sent;
}

function completionsBetween(userId, from, to) {
  return db.prepare(`
    SELECT COUNT(*) AS n, COUNT(DISTINCT c.day) AS days FROM completions c
    JOIN habits h ON h.id = c.habit_id
    WHERE h.user_id = ? AND c.day >= ? AND c.day < ?
  `).get(userId, from, to);
}

function lastCompletionDay(userId) {
  const row = db.prepare(`
    SELECT MAX(c.day) AS day FROM completions c JOIN habits h ON h.id = c.habit_id WHERE h.user_id = ?
  `).get(userId);
  return row?.day ?? null;
}

// The general reminders for one device at one moment: log, weekly summary and comeback. Returns the number sent.
async function generalFor(userId, device, prefs, now, buddy) {
  const { day, time } = localClock(prefs.timezone || device.timezone, now);
  if (!reminderAllowed(prefs, time)) return 0;
  let sent = 0;
  const send = async (refKey, payload) => {
    if (!claim(userId, `${refKey}:${device.endpoint}`, day)) return;
    if (await deliver(device, payload)) sent += 1;
  };

  if (logReminderDue({ hours: prefs.logReminderHours, time })) {
    await send(`log:${day}:${time}`, logReminderText(buddy, prefs.companionMessagesOn));
  }

  if (prefs.weeklySummaryOn && weeklySummaryDue({ day, time })) {
    const from = addDays(day, -7);
    const totals = completionsBetween(userId, from, day);
    await send(`weekly:${day}`, weeklySummaryText({
      doneCount: Number(totals.n), activeDays: Number(totals.days), buddy, companionOn: prefs.companionMessagesOn
    }));
  }

  const last = lastCompletionDay(userId);
  if (last && prefs.comebackRemindersOn) {
    const away = diffDays(last, day);
    if (comebackReminderDue({ time, daysAway: away })) {
      // Once per break: the key is the last day that was done before the break.
      await send(`comeback:${last}`, comebackText(buddy, prefs.companionMessagesOn));
    }
  }
  return sent;
}

// Habit reminders due for one device at this moment. Does not send: the caller claims and delivers them.
export function dueHabitReminders(device, now = new Date()) {
  const prefs = readPrefs(device.user_id);
  const { day, time } = localClock(prefs.timezone || device.timezone, now);
  if (!reminderAllowed(prefs, time)) return [];
  const rest = loadRest(device.user_id);
  const snoozes = new Map(db.prepare('SELECT habit_id, until FROM reminder_snoozes WHERE user_id = ?').all(device.user_id)
    .map((row) => [row.habit_id, row.until]));
  const completedToday = new Set(db.prepare('SELECT habit_id FROM completions WHERE user_id = ? AND day = ?').all(device.user_id, day)
    .map((row) => row.habit_id));
  const due = [];
  for (const habit of loadHabitGraph(device.user_id)) {
    if (habit.kind !== 'habit' || habit.archived_on || !habit.remind_at) continue;
    if (completedToday.has(habit.id)) continue;
    if (!isEligible(habit, day, rest) || !(isScheduled(habit, day) || isPeriodHabit(habit, day))) continue;
    const snoozedUntil = snoozes.get(habit.id) ?? null;
    const nowMs = now.getTime();
    if (habitReminderDue({ remindAt: habit.remind_at, remindDays: habit.remind_days, day, time, snoozedUntil, nowMs })) {
      due.push({ habit, day, time, key: `habit:${habit.id}:${day}:${time}:${device.endpoint}` });
    } else if (snoozeJustEnded(snoozedUntil, nowMs) && remindsOn(habit.remind_days, day)) {
      // The snoozed reminder comes back once, when its snooze ends.
      due.push({ habit, day, time, key: `habit-snooze:${habit.id}:${snoozedUntil}:${device.endpoint}` });
    }
  }
  return due;
}

export async function sendReminders(now = new Date()) {
  const userIds = db.prepare('SELECT DISTINCT user_id FROM push_subscriptions').all().map((row) => row.user_id);
  let sent = 0;
  for (const userId of userIds) {
    const prefs = readPrefs(userId);
    const buddy = buddyNameOf(userId);
    for (const device of devicesOf(userId)) {
      sent += await generalFor(userId, device, prefs, now, buddy);
    }
  }
  pruneSent(now);
  return sent;
}

export async function sendHabitReminders(now = new Date()) {
  const devices = db.prepare('SELECT endpoint, user_id, p256dh, auth, timezone FROM push_subscriptions').all();
  let sent = 0;
  for (const device of devices) {
    for (const item of dueHabitReminders(device, now)) {
      if (!claim(device.user_id, item.key, item.day)) continue;
      if (await deliver(device, { ...habitReminderText(item.habit.name), habitId: item.habit.id })) sent += 1;
    }
  }
  pruneSent(now);
  return sent;
}

// Achievement notices go to every device of the owner, once per unlock, when the owner keeps them on.
export async function notifyAchievements(userId, unlocked, now = new Date()) {
  if (!unlocked || unlocked.length === 0) return 0;
  const prefs = readPrefs(userId);
  if (!prefs.remindersOn || !prefs.achievementAlertsOn) return 0;
  const buddy = buddyNameOf(userId);
  let sent = 0;
  for (const device of devicesOf(userId)) {
    const { day, time } = localClock(prefs.timezone || device.timezone, now);
    if (!reminderAllowed(prefs, time)) continue;
    for (const achievement of unlocked) {
      if (!claim(userId, `achievement:${achievement.code}:${device.endpoint}`, day)) continue;
      if (await deliver(device, achievementText(achievement, buddy, prefs.companionMessagesOn))) sent += 1;
    }
  }
  return sent;
}

// Puts a habit's reminder off for a while. Only the owner can do this, and only for a habit that has a reminder time.
export function snoozeHabit(userId, habitId, minutes, nowMs = Date.now()) {
  if (!SNOOZE_MINUTES.includes(minutes)) throw new GameError(400, 'Snooze for 10 minutes, an hour or a day.');
  const habit = db.prepare('SELECT id, remind_at, archived_on FROM habits WHERE id = ? AND user_id = ? AND kind = ?')
    .get(habitId, userId, 'habit');
  if (!habit || habit.archived_on || !habit.remind_at) throw new GameError(404, 'That habit has no reminder to snooze.');
  const until = new Date(nowMs + minutes * 60_000).toISOString();
  db.prepare(`
    INSERT INTO reminder_snoozes (user_id, habit_id, until) VALUES (?, ?, ?)
    ON CONFLICT(user_id, habit_id) DO UPDATE SET until = excluded.until
  `).run(userId, habit.id, until);
  return { until, snoozed: isSnoozed(until, nowMs) };
}

// Forgets reminder records from long ago, so the table stays small.
function pruneSent(now) {
  const cutoff = new Date(now.getTime() - KEEP_SENT_DAYS * 86_400_000).toISOString().slice(0, 10);
  db.prepare('DELETE FROM reminder_sent WHERE sent_on < ?').run(cutoff);
  db.prepare('DELETE FROM reminder_snoozes WHERE until < ?').run(new Date(now.getTime() - 86_400_000).toISOString());
}

export function startReminderSchedule() {
  const tick = setInterval(() => {
    sendReminders()
      .then((sent) => sent && console.log(`Sent ${sent} reminder(s).`))
      .catch((error) => console.warn('Reminder run failed:', error.message));
    sendHabitReminders()
      .then((sent) => sent && console.log(`Sent ${sent} habit reminder(s).`))
      .catch((error) => console.warn('Habit reminder run failed:', error.message));
  }, TICK_SECONDS * 1000);
  tick.unref();
  return TICK_SECONDS;
}

export function publicVapidKey() {
  return process.env.VAPID_PUBLIC_KEY || getSetting.get('vapid_public')?.value || null;
}
