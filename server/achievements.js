// Achievements: a catalogue of collectible milestones, worked out from the account's real, server-held history.
// The metrics are a pure function of that history (so every boundary can be tested), and the unlock step records
// each achievement once, in the same transaction that grants its reward. Nothing here is ever taken back: an
// achievement stays unlocked when the streak breaks or the habit is archived.
import { db, transaction } from './db.js';
import { loadHabitGraph, loadCompletions, loadProgress, loadRest } from './habits.js';
import { buildLog, completionEvents, configOn, isEligible, isScheduled, doneOn, mondayOf } from './stats.js';
import { addDays, diffDays } from './dates.js';
import { companionXp, levelStart } from './rewards.js';
import { grantCoins, grantXp, coinBalance, GameError } from './bloom.js';
import { focusTotals } from './focus.js';

// A habit's plant blooms after this many completions. The garden is the set of active habits.
export const BLOOM_AT = 10;
// Blooming Beautifully needs this many blooming plants.
export const BLOOMS_FOR_GARDEN = 3;
// A gap of this many days between completions counts as a meaningful break.
export const BREAK_DAYS = 7;

// The catalogue. `metric` names a value from achievementMetrics; the achievement unlocks when it reaches `target`.
// Codes of the first six are kept from earlier versions, so anyone who already earned them keeps them.
export const ACHIEVEMENTS = Object.freeze([
  { code: 'first_step', emoji: '🌱', group: 'Beginnings', title: 'First Steps', description: 'Every garden starts with one seed.', condition: 'Complete your first habit.', metric: 'habitCompletions', target: 1, unit: 'habits', reward: { coins: 10, xp: 0 }, cheer: 'Your very first tick. I remember it.' },
  { code: 'first_activity', emoji: '✍️', group: 'Beginnings', title: 'Logged It', description: 'Writing things down counts.', condition: 'Log your first activity.', metric: 'activityCompletions', target: 1, unit: 'activities', reward: { coins: 5, xp: 0 }, cheer: 'You wrote it down. That is how memories start.' },
  { code: 'three_habits', emoji: '🪴', group: 'Beginnings', title: 'Small Garden', description: 'Three little plants, all yours.', condition: 'Have three active habits.', metric: 'activeHabits', target: 3, unit: 'habits', reward: { coins: 10, xp: 0 }, cheer: 'Three plants now. The garden is growing.' },
  { code: 'three_in_a_row', emoji: '🔥', group: 'Rhythm', title: 'Three in a Row', description: 'Consistency, one scheduled day at a time.', condition: 'Complete one habit on three scheduled days in a row.', metric: 'bestHabitRun', target: 3, unit: 'days', reward: { coins: 15, xp: 0 }, cheer: 'Three days running. I noticed.' },
  { code: 'week_streak', emoji: '🌻', group: 'Rhythm', title: 'On a Roll', description: 'A whole week where everything that was due got done.', condition: 'Finish every scheduled habit for seven days in a row. Days with nothing due never break it.', metric: 'applicableRun', target: 7, unit: 'days', reward: { coins: 25, xp: 0 }, cheer: 'A full week. You should be proud of that.' },
  { code: 'fresh_start', emoji: '🌅', group: 'Rhythm', title: 'Fresh Start', description: 'Coming back is a skill too.', condition: 'Return after a break of seven days or more.', metric: 'returns', target: 1, unit: 'returns', reward: { coins: 20, xp: 0 }, cheer: 'Welcome back. Everything you built is still here.' },
  { code: 'showing_up', emoji: '📅', group: 'Rhythm', title: 'Showing Up', description: 'A goal reached is a goal kept.', condition: 'Reach the weekly goal of a flexible habit.', metric: 'weeklyGoalsReached', target: 1, unit: 'weeks', reward: { coins: 20, xp: 0 }, cheer: 'You hit a weekly goal. That is real effort.' },
  { code: 'pet_level_3', emoji: '⭐', group: 'Companions', title: 'Best Buddies', description: 'Your companion is getting to know you.', condition: 'Help a companion reach level 3.', metric: 'topXp', target: levelStart(3), unit: 'XP', reward: { coins: 10, xp: 0 }, cheer: 'Level three! We are getting to know each other.' },
  { code: 'best_friends', emoji: '💛', group: 'Companions', title: 'Best Friends', description: 'Growing together, one day at a time.', condition: 'Help a companion reach level 5.', metric: 'topXp', target: levelStart(5), unit: 'XP', reward: { coins: 30, xp: 0 }, cheer: 'Level five. I could not have done it without you.' },
  { code: 'little_champion', emoji: '🏆', group: 'Milestones', title: 'Little Champion', description: 'A hundred small victories.', condition: 'Complete 100 habits, at any level.', metric: 'habitCompletions', target: 100, unit: 'habits', reward: { coins: 50, xp: 100 }, cheer: 'One hundred! I keep count, you know.' },
  { code: 'gentle_warrior', emoji: '🕊️', group: 'Kindness', title: 'Gentle Warrior', description: 'Strength that knows when to go easy.', condition: 'Complete 25 habits in gentle mode.', metric: 'gentleCompletions', target: 25, unit: 'gentle completions', reward: { coins: 30, xp: 0 }, cheer: 'Gentle days count just as much. Thank you for showing up on them.' },
  { code: 'balanced_life', emoji: '⚖️', group: 'Balance', title: 'Balanced Life', description: 'A little bit of everything.', condition: 'Complete habits in three different categories.', metric: 'categories', target: 3, unit: 'categories', reward: { coins: 25, xp: 0 }, cheer: 'Body, mind and more. What a balanced garden.' },
  { code: 'blooming', emoji: '🌸', group: 'Garden', title: 'Blooming Beautifully', description: 'The garden is in full flower.', condition: `Bring ${BLOOMS_FOR_GARDEN} plants into bloom (${BLOOM_AT} completions each).`, metric: 'blooms', target: BLOOMS_FOR_GARDEN, unit: 'plants', reward: { coins: 40, xp: 50 }, cheer: 'Look at all those flowers. They are yours.' },
  { code: 'first_focus', emoji: '🎯', group: 'Focus', title: 'First Focus', description: 'One uninterrupted stretch of attention.', condition: 'Finish a focus session.', metric: 'focusSessions', target: 1, unit: 'sessions', reward: { coins: 10, xp: 0 }, cheer: 'You stayed with it. That is focus, and I was right there beside you.' },
  { code: 'deep_focus', emoji: '🧘', group: 'Focus', title: 'Deep Focus', description: 'Ten hours of attention, kept.', condition: 'Accumulate 10 hours of focus time across sessions.', metric: 'focusMinutes', target: 600, unit: 'minutes', reward: { coins: 30, xp: 40 }, cheer: 'Ten hours of focus. Your concentration is growing like a root system.' }
]);

const BY_CODE = new Map(ACHIEVEMENTS.map((item) => [item.code, item]));

// The longest run of scheduled days on which one habit was done. Days it was not due are skipped, and an unfinished
// today never breaks a run.
export function longestRunFor(habit, log, rest, today) {
  let run = 0;
  let best = 0;
  for (let day = habit.created_on; day <= today; day = addDays(day, 1)) {
    if (!isEligible(habit, day, rest) || !isScheduled(habit, day)) continue;
    if (doneOn(habit, log.get(habit.id), day, today)) {
      run += 1;
      best = Math.max(best, run);
    } else if (day < today) {
      run = 0;
    }
  }
  return best;
}

// The longest run of days on which every scheduled habit was done. A day with nothing due is skipped.
export function applicableRun(habits, log, rest, today) {
  const daily = habits.filter((habit) => habit.kind === 'habit');
  if (daily.length === 0) return 0;
  const start = daily.reduce((min, habit) => (habit.created_on < min ? habit.created_on : min), today);
  let run = 0;
  let best = 0;
  for (let day = start; day <= today; day = addDays(day, 1)) {
    const due = daily.filter((habit) => isEligible(habit, day, rest) && isScheduled(habit, day));
    if (due.length === 0) continue;
    if (due.every((habit) => doneOn(habit, log.get(habit.id), day, today))) {
      run += 1;
      best = Math.max(best, run);
    } else if (day < today) {
      run = 0;
    }
  }
  return best;
}

// How many returns after a break of BREAK_DAYS or more the history contains. `days` are distinct completion days.
export function countReturns(days) {
  const sorted = [...new Set(days)].sort();
  let count = 0;
  for (let i = 1; i < sorted.length; i += 1) {
    if (diffDays(sorted[i - 1], sorted[i]) >= BREAK_DAYS) count += 1;
  }
  return count;
}

// Weeks (Monday to Sunday) in which a flexible weekly habit reached its goal with standard completions.
export function weeklyGoalsReached(habits, events) {
  let weeks = 0;
  for (const habit of habits.filter((item) => item.kind === 'habit')) {
    const byWeek = new Map();
    for (const event of events) {
      if (event.habitId !== habit.id || event.level !== 'standard') continue;
      const week = mondayOf(event.day);
      byWeek.set(week, [...(byWeek.get(week) ?? []), event.day]);
    }
    for (const days of byWeek.values()) {
      const cfg = configOn(habit, days[0]);
      if (cfg.schedule_mode === 'weekly' && cfg.weekly_goal > 0 && days.length >= cfg.weekly_goal) weeks += 1;
    }
  }
  return weeks;
}

// Every number an achievement can depend on. Pure: give it the history and it returns the same numbers every time.
export function achievementMetrics({ habits, completions = [], progress = [], rest = new Set(), today, companionXps = [], focus = { completed: 0, minutes: 0 } }) {
  const log = buildLog(completions, progress);
  const events = completionEvents(habits, log, today);
  const byId = new Map(habits.map((habit) => [habit.id, habit]));
  const habitEvents = events.filter((event) => event.kind === 'habit');
  const activityEvents = events.filter((event) => event.kind === 'activity');
  const countById = new Map();
  for (const event of habitEvents) countById.set(event.habitId, (countById.get(event.habitId) ?? 0) + 1);
  const categories = new Set(habitEvents.map((event) => byId.get(event.habitId)?.category).filter(Boolean));
  const active = habits.filter((habit) => habit.kind === 'habit' && !habit.archived_on);
  const bestHabitRun = habits.reduce((max, habit) => Math.max(max, longestRunFor(habit, log, rest, today)), 0);
  const blooms = active.filter((habit) => (countById.get(habit.id) ?? 0) >= BLOOM_AT).length;
  return {
    habitCompletions: habitEvents.length,
    activityCompletions: activityEvents.length,
    gentleCompletions: habitEvents.filter((event) => event.level === 'gentle').length,
    activeHabits: active.length,
    categories: categories.size,
    bestHabitRun,
    applicableRun: applicableRun(habits, log, rest, today),
    returns: countReturns(events.map((event) => event.day)),
    weeklyGoalsReached: weeklyGoalsReached(habits, events),
    topXp: Math.max(0, ...companionXps),
    blooms,
    focusSessions: focus.completed,
    focusMinutes: focus.minutes
  };
}

export function progressOf(def, metrics, unlocked = false) {
  const value = Number(metrics[def.metric] ?? 0);
  const current = unlocked ? def.target : Math.min(value, def.target);
  return { current, target: def.target, percent: Math.round((current / def.target) * 100) };
}

function accountData(userId, today) {
  const pets = db.prepare('SELECT id FROM pets WHERE user_id = ?').all(userId);
  return {
    habits: loadHabitGraph(userId),
    completions: loadCompletions(userId),
    progress: loadProgress(userId),
    rest: loadRest(userId),
    today,
    companionXps: pets.map((pet) => companionXp(pet.id)),
    focus: focusTotals(userId)
  };
}

// Unlocks every achievement the history now supports, once each. Returns what was unlocked by this call.
export function refreshAchievements(userId, today) {
  return transaction(() => {
    const metrics = achievementMetrics(accountData(userId, today));
    const unlockedNow = [];
    for (const def of ACHIEVEMENTS) {
      if (metrics[def.metric] < def.target) continue;
      const info = db.prepare('INSERT OR IGNORE INTO user_achievements (user_id, code) VALUES (?, ?)').run(userId, def.code);
      if (info.changes !== 1) continue; // already unlocked: the reward was granted then
      const reason = `Achievement: ${def.title}`;
      grantCoins(userId, def.reward.coins, reason, `achievement:${def.code}`);
      const gotXp = def.reward.xp > 0 && grantXp(userId, def.reward.xp, reason, `achievement:${def.code}`);
      unlockedNow.push({ code: def.code, title: def.title, emoji: def.emoji, coins: def.reward.coins, xp: gotXp ? def.reward.xp : 0 });
    }
    return unlockedNow;
  });
}

function gardenView(data) {
  const log = buildLog(data.completions, data.progress);
  const plants = data.habits
    .filter((habit) => habit.kind === 'habit' && !habit.archived_on)
    .map((habit) => {
      const completions = completionEvents([habit], log, data.today).filter((event) => event.kind === 'habit').length;
      return { id: habit.id, name: habit.name, emoji: habit.emoji ?? '🌿', completions, blooming: completions >= BLOOM_AT };
    });
  return { bloomAt: BLOOM_AT, needed: BLOOMS_FOR_GARDEN, blooms: plants.filter((plant) => plant.blooming).length, plants };
}

// Everything the collection page and the celebrations need. Refreshes the unlocks first.
export function achievementsView(userId, today) {
  const newlyUnlocked = refreshAchievements(userId, today);
  const data = accountData(userId, today);
  const metrics = achievementMetrics(data);
  const rows = new Map(db.prepare('SELECT code, unlocked_at, acknowledged_at FROM user_achievements WHERE user_id = ?').all(userId)
    .map((row) => [row.code, row]));
  const companion = db.prepare('SELECT name FROM pets WHERE user_id = ? ORDER BY is_active DESC, id LIMIT 1').get(userId);
  const companionName = companion ? companion.name : null;

  const items = ACHIEVEMENTS.map((def) => {
    const row = rows.get(def.code);
    const progress = progressOf(def, metrics, Boolean(row));
    return {
      code: def.code,
      title: def.title,
      emoji: def.emoji,
      group: def.group,
      description: def.description,
      condition: def.condition,
      unit: def.unit,
      reward: def.reward,
      cheer: def.cheer,
      current: progress.current,
      target: progress.target,
      percent: progress.percent,
      unlocked: Boolean(row),
      unlockedAt: row ? row.unlocked_at : null,
      acknowledged: Boolean(row && row.acknowledged_at)
    };
  });
  const celebrate = items.filter((item) => item.unlocked && !item.acknowledged)
    .map(({ code, title, emoji, cheer, reward }) => ({ code, title, emoji, cheer, reward, companion: companionName }));

  return {
    items,
    unlocked: items.filter((item) => item.unlocked).length,
    total: items.length,
    coins: coinBalance(userId),
    companion: companionName,
    celebrate,
    newlyUnlocked,
    garden: gardenView(data)
  };
}

// Marks an unlocked achievement as celebrated, so it is not shown again. Safe to repeat.
export function acknowledgeAchievement(userId, code) {
  if (!BY_CODE.has(code)) throw new GameError(404, 'There is no achievement with that name.');
  const row = db.prepare('SELECT code FROM user_achievements WHERE user_id = ? AND code = ?').get(userId, code);
  if (!row) throw new GameError(404, 'That achievement is not unlocked yet.');
  db.prepare('UPDATE user_achievements SET acknowledged_at = ? WHERE user_id = ? AND code = ? AND acknowledged_at IS NULL')
    .run(new Date().toISOString(), userId, code);
  return { ok: true };
}

export { accountData };
