// Calendar-day helpers. Days are "YYYY-MM-DD" strings. Date maths runs in UTC on those strings,
// so daylight-saving changes never move a day.

const SERVER_TIMEZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function isDayKey(value) {
  if (typeof value !== 'string' || !DAY_PATTERN.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function localDayKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function addDays(key, amount) {
  const date = new Date(`${key}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

// Whole days from `from` to `to` (negative when `to` is earlier).
export function diffDays(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

// Monday = 0 ... Sunday = 6.
export function weekdayIndex(key) {
  return (new Date(`${key}T00:00:00Z`).getUTCDay() + 6) % 7;
}

export function mondayOf(key) {
  return addDays(key, -weekdayIndex(key));
}

export function monthStart(key) {
  return `${key.slice(0, 7)}-01`;
}

export function monthEnd(key) {
  const [year, month] = key.split('-').map(Number);
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

export function maxDay(a, b) {
  return a > b ? a : b;
}

export function minDay(a, b) {
  return a < b ? a : b;
}

// Keeps only time zones the runtime understands. Anything else falls back to the server's zone.
export function cleanTimeZone(value) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return value;
  } catch (error) {
    return SERVER_TIMEZONE;
  }
}

// The calendar day and HH:MM on a clock in `timeZone`, at `date`.
export function localClock(timeZone, date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date);
  const pick = (type) => parts.find((part) => part.type === type)?.value;
  return {
    day: `${pick('year')}-${pick('month')}-${pick('day')}`,
    time: `${pick('hour')}:${pick('minute')}`
  };
}
