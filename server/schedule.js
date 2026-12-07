// Reminder timing and wording, as pure functions. Each one takes the person's local day and time (already worked out
// from their timezone) and says whether a reminder is due. Delivery lives in push.js, so these rules are testable
// without a clock, a database or a push service.
//
// The wording is encouraging and never guilt-based: a reminder says what is available, never what was missed.
import { weekdayIndex } from './dates.js';
import { minutesOf } from './quiet.js';

export const ALL_DAYS = 127;
export const SNOOZE_MINUTES = Object.freeze([10, 60, 1440]);
export const DAY_NAMES = Object.freeze(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
export const WEEKLY_SUMMARY_TIME = '09:00';
export const COMEBACK_TIME = '10:00';

// A list of weekday numbers (0 = Monday) becomes a bit mask. Returns null when the list is not valid.
export function maskOfDays(days) {
  if (!Array.isArray(days) || days.length === 0 || days.length > 7) return null;
  let mask = 0;
  for (const day of days) {
    if (!Number.isInteger(day) || day < 0 || day > 6) return null;
    mask |= 1 << day;
  }
  return mask;
}

export function daysOfMask(mask) {
  const value = Number.isInteger(mask) ? mask : ALL_DAYS;
  return DAY_NAMES.map((_, index) => index).filter((index) => ((value >> index) & 1) === 1);
}

// Whether a habit's reminder may fire on this calendar day.
export function remindsOn(mask, day) {
  const value = Number.isInteger(mask) ? mask : ALL_DAYS;
  return ((value >> weekdayIndex(day)) & 1) === 1;
}

// True while a snooze is still running at this moment.
export function isSnoozed(until, nowMs) {
  if (!until) return false;
  const end = Date.parse(until);
  return Number.isFinite(end) && end > nowMs;
}

// A snooze that has just ended brings its reminder back once. It counts as just ended for the first 15 minutes,
// so an old snooze never fires long after the person asked for it to wait.
export const SNOOZE_RETURN_MS = 15 * 60_000;
export function snoozeJustEnded(until, nowMs) {
  if (!until) return false;
  const end = Date.parse(until);
  return Number.isFinite(end) && nowMs >= end && nowMs - end < SNOOZE_RETURN_MS;
}

// A habit reminder is due at its chosen time, on its chosen weekdays, unless it has been snoozed.
export function habitReminderDue({ remindAt, remindDays, day, time, snoozedUntil = null, nowMs }) {
  if (!remindAt || remindAt !== time) return false;
  if (!remindsOn(remindDays, day)) return false;
  return !isSnoozed(snoozedUntil, nowMs);
}

// The general log reminder comes every `hours` hours, counted from local midnight.
export function logReminderDue({ hours, time }) {
  const minute = minutesOf(time);
  if (minute === null || !Number.isInteger(hours) || hours < 1) return false;
  return minute % (hours * 60) === 0;
}

// The weekly summary goes out on Monday morning, local time.
export function weeklySummaryDue({ day, time }) {
  return weekdayIndex(day) === 0 && time === WEEKLY_SUMMARY_TIME;
}

// Gentle comeback reminders go out once a day, and only while the person is away.
export function comebackReminderDue({ time, daysAway }) {
  return time === COMEBACK_TIME && daysAway >= 7;
}

// Wording. Companion lines appear only when the person keeps companion messages on.
export function habitReminderText(name) {
  return {
    title: `Time for ${name}`,
    body: 'Whenever you are ready. A small version counts too.',
    tag: `habit-${name}`
  };
}

export function logReminderText(buddy, companionOn) {
  return {
    title: 'Flourish',
    body: companionOn
      ? `${buddy} is here whenever you are ready. No pressure, just log what you did.`
      : 'Whenever you are ready, log what you did today.',
    tag: 'log-reminder'
  };
}

export function weeklySummaryText({ doneCount, activeDays, buddy, companionOn }) {
  if (doneCount === 0) {
    return {
      title: 'A fresh week in Flourish',
      body: `Whenever you are ready, start with one small step.${companionOn ? ` ${buddy} is here.` : ''}`,
      tag: 'weekly-summary'
    };
  }
  const counted = `${doneCount} ${doneCount === 1 ? 'habit' : 'habits'} done over ${activeDays} ${activeDays === 1 ? 'day' : 'days'}`;
  return {
    title: 'Your week in Flourish',
    body: `${counted}. ${companionOn ? `${buddy} enjoyed seeing it. ` : ''}Look at what you did, and let the rest go.`,
    tag: 'weekly-summary'
  };
}

export function comebackText(buddy, companionOn) {
  return {
    title: 'Welcome back, whenever you are ready',
    body: companionOn
      ? `${buddy} kept your garden safe. Start with one small step.`
      : 'Your garden is still here. Start with one small step.',
    tag: 'comeback'
  };
}

export function achievementText(achievement, buddy, companionOn) {
  return {
    title: `${achievement.emoji} ${achievement.title}`,
    body: companionOn ? `${buddy} is proud of you.` : 'You earned this one. It is kept for good.',
    tag: `achievement-${achievement.code}`
  };
}
