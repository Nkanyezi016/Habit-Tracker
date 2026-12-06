// Quiet hours: reminders are not sent between the start and end times in the person's own timezone.
// A window may cross midnight (22:00 to 07:00). Equal start and end means no quiet hours.

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function minutesOf(time) {
  const match = typeof time === 'string' ? TIME.exec(time) : null;
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function inQuietHours(time, start, end) {
  const now = minutesOf(time);
  const from = minutesOf(start);
  const to = minutesOf(end);
  if (now === null || from === null || to === null || from === to) return false;
  if (from < to) return now >= from && now < to;
  return now >= from || now < to;
}

// True when a reminder may be sent at this local time for these preferences.
export function reminderAllowed(prefs, time) {
  if (prefs.remindersOn === false) return false;
  return !inQuietHours(time, prefs.quietStart, prefs.quietEnd);
}
