// Personal preferences: validation, storage and the shape the client receives. Only the owner can read them.
import { db, transaction } from './db.js';
import { GOAL_AREAS, OBSTACLES, PREFERRED_TIMES, MOTIVATIONS, AVAILABLE_MINUTES } from './starters.js';

export const THEMES = Object.freeze(['light', 'dark', 'contrast']);
export const MOTION = Object.freeze(['system', 'reduced']);
export const TEXT_SIZES = Object.freeze(['normal', 'large']);
// How often the general log reminder comes, in hours. Reminders start at local midnight, so 2 means 00:00, 02:00 and so on.
export const LOG_REMINDER_HOURS = Object.freeze([1, 2, 3, 4, 6, 8]);
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

const DEFAULTS = Object.freeze({
  goals: [],
  availableMinutes: null,
  obstacles: [],
  preferredTimes: [],
  motivation: [],
  supportStyle: null,
  timezone: null,
  quietStart: null,
  quietEnd: null,
  remindersOn: true,
  logReminderHours: 2,
  weeklySummaryOn: false,
  companionMessagesOn: true,
  achievementAlertsOn: true,
  comebackRemindersOn: true,
  soundOn: false,
  motion: 'system',
  textSize: 'normal',
  theme: 'light',
  onboardingStep: 1
});

const COLUMN = {
  goals: 'goals', availableMinutes: 'available_minutes', obstacles: 'obstacles', preferredTimes: 'preferred_times',
  motivation: 'motivation', supportStyle: 'support_style', timezone: 'timezone', quietStart: 'quiet_start',
  quietEnd: 'quiet_end', remindersOn: 'reminders_on', logReminderHours: 'log_reminder_hours',
  weeklySummaryOn: 'weekly_summary_on', companionMessagesOn: 'companion_messages_on',
  achievementAlertsOn: 'achievement_alerts_on', comebackRemindersOn: 'comeback_reminders_on',
  soundOn: 'sound_on', motion: 'motion', textSize: 'text_size',
  theme: 'theme', onboardingStep: 'onboarding_step'
};

export function validTimeZone(value) {
  if (typeof value !== 'string' || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch (error) {
    return false;
  }
}

function subsetOf(list, allowed, max, label) {
  if (!Array.isArray(list)) throw new PrefError(`${label} must be a list.`);
  if (list.length > max) throw new PrefError(`Pick up to ${max} for ${label.toLowerCase()}.`);
  const keys = new Set(allowed.map((item) => item.key));
  const seen = [];
  for (const item of list) {
    if (typeof item !== 'string' || !keys.has(item)) throw new PrefError(`That ${label.toLowerCase()} choice is not one we offer.`);
    if (!seen.includes(item)) seen.push(item);
  }
  return seen;
}

export class PrefError extends Error {}

// Validates a partial update. Unknown fields are refused rather than silently ignored.
export function cleanPrefs(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new PrefError('Send the settings as an object.');
  const out = {};
  for (const [key, value] of Object.entries(input)) {
    switch (key) {
      case 'goals': out.goals = subsetOf(value, GOAL_AREAS, GOAL_AREAS.length, 'Goals'); break;
      case 'obstacles': out.obstacles = subsetOf(value, OBSTACLES, OBSTACLES.length, 'Obstacles'); break;
      case 'preferredTimes': out.preferredTimes = subsetOf(value, PREFERRED_TIMES, PREFERRED_TIMES.length, 'Preferred times'); break;
      case 'motivation': out.motivation = subsetOf(value, MOTIVATIONS, MOTIVATIONS.length, 'Motivation'); break;
      case 'availableMinutes':
        if (value !== null && !AVAILABLE_MINUTES.includes(value)) throw new PrefError('Choose one of the time options.');
        out.availableMinutes = value;
        break;
      case 'supportStyle':
        if (value !== null && value !== 'gentle' && value !== 'structured') throw new PrefError('Choose gentle or structured support.');
        out.supportStyle = value;
        break;
      case 'timezone':
        if (value !== null && !validTimeZone(value)) throw new PrefError('That time zone is not recognised.');
        out.timezone = value;
        break;
      case 'quietStart':
      case 'quietEnd':
        if (value !== null && (typeof value !== 'string' || !TIME_PATTERN.test(value))) throw new PrefError('Quiet hours use times like 22:00.');
        out[key] = value;
        break;
      case 'remindersOn':
      case 'soundOn':
      case 'weeklySummaryOn':
      case 'companionMessagesOn':
      case 'achievementAlertsOn':
      case 'comebackRemindersOn':
        if (typeof value !== 'boolean') throw new PrefError('That switch needs to be on or off.');
        out[key] = value;
        break;
      case 'logReminderHours':
        if (!LOG_REMINDER_HOURS.includes(value)) throw new PrefError('Choose how often to be reminded: every 1, 2, 3, 4, 6 or 8 hours.');
        out.logReminderHours = value;
        break;
      case 'motion':
        if (!MOTION.includes(value)) throw new PrefError('Choose how motion should behave.');
        out.motion = value;
        break;
      case 'textSize':
        if (!TEXT_SIZES.includes(value)) throw new PrefError('Choose a text size.');
        out.textSize = value;
        break;
      case 'theme':
        if (!THEMES.includes(value)) throw new PrefError('Choose a theme.');
        out.theme = value;
        break;
      case 'onboardingStep':
        if (!Number.isInteger(value) || value < 1 || value > 6) throw new PrefError('That onboarding step does not exist.');
        out.onboardingStep = value;
        break;
      default:
        throw new PrefError(`Unknown setting: ${key}.`);
    }
  }
  if (('quietStart' in out) !== ('quietEnd' in out)) {
    throw new PrefError('Set both ends of quiet hours, or clear both.');
  }
  return out;
}

function parseList(text) {
  try {
    const value = JSON.parse(text || '[]');
    return Array.isArray(value) ? value : [];
  } catch (error) {
    return [];
  }
}

export function readPrefs(userId) {
  const row = db.prepare('SELECT * FROM user_preferences WHERE user_id = ?').get(userId);
  if (!row) return { ...DEFAULTS };
  return {
    goals: parseList(row.goals),
    availableMinutes: row.available_minutes ?? null,
    obstacles: parseList(row.obstacles),
    preferredTimes: parseList(row.preferred_times),
    motivation: parseList(row.motivation),
    supportStyle: row.support_style ?? null,
    timezone: row.timezone ?? null,
    quietStart: row.quiet_start ?? null,
    quietEnd: row.quiet_end ?? null,
    remindersOn: Boolean(row.reminders_on),
    logReminderHours: row.log_reminder_hours ?? 2,
    weeklySummaryOn: Boolean(row.weekly_summary_on),
    companionMessagesOn: row.companion_messages_on === undefined || row.companion_messages_on === null ? true : Boolean(row.companion_messages_on),
    achievementAlertsOn: row.achievement_alerts_on === undefined || row.achievement_alerts_on === null ? true : Boolean(row.achievement_alerts_on),
    comebackRemindersOn: row.comeback_reminders_on === undefined || row.comeback_reminders_on === null ? true : Boolean(row.comeback_reminders_on),
    soundOn: Boolean(row.sound_on),
    motion: row.motion,
    textSize: row.text_size,
    theme: row.theme,
    onboardingStep: row.onboarding_step
  };
}

// Only the fields the page needs before it can draw: the look of the page and whether sound may play.
export function appearanceOf(userId) {
  const prefs = readPrefs(userId);
  return { theme: prefs.theme, motion: prefs.motion, textSize: prefs.textSize, soundOn: prefs.soundOn };
}

export function writePrefs(userId, partial) {
  const entries = Object.entries(partial);
  return transaction(() => {
    db.prepare('INSERT INTO user_preferences (user_id) VALUES (?) ON CONFLICT(user_id) DO NOTHING').run(userId);
    if (entries.length) {
      const assignments = [];
      const values = [];
      for (const [key, value] of entries) {
        assignments.push(`${COLUMN[key]} = ?`);
        if (Array.isArray(value)) values.push(JSON.stringify(value));
        else if (typeof value === 'boolean') values.push(value ? 1 : 0);
        else values.push(value);
      }
      assignments.push("updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')");
      db.prepare(`UPDATE user_preferences SET ${assignments.join(', ')} WHERE user_id = ?`).run(...values, userId);
    }
    return readPrefs(userId);
  });
}

export { DEFAULTS as PREF_DEFAULTS };
