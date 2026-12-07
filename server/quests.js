// Companion quests: a few small, personal goals a day and a week. They are built from the account's own habits,
// schedules and abilities, so a quest is only offered when it fits (for example, "two scheduled habits" needs two
// habits due today). Progress is worked out on the server from real completions. Declining a quest removes it for
// that day or week, with no penalty and no count of declines. A completed quest pays its coins once.
import { db, transaction } from './db.js';
import { buildLog, completionEvents, configOn, doneOn, isEligible, isScheduled, levelOn, mondayOf } from './stats.js';
import { addDays, diffDays } from './dates.js';
import { accountData, BREAK_DAYS } from './achievements.js';
import { grantCoins, GameError } from './bloom.js';
import { completedFocusOn } from './focus.js';

export const DAILY_SLOTS = 2;
export const WEEKLY_SLOTS = 2;
export const DAILY_REWARD = 5;
export const WEEKLY_REWARD = 20;

function activeHabits(habits) {
  return habits.filter((habit) => habit.kind === 'habit' && !habit.archived_on);
}

// Every quest that could be offered today and this week, in priority order, each with its real progress.
// `eligible` is true only when the account's own data supports the quest.
export function candidateQuests({ habits, completions = [], progress = [], rest = new Set(), today, gentleMode = false, focusToday = 0 }) {
  const log = buildLog(completions, progress);
  const events = completionEvents(habits, log, today);
  const active = activeHabits(habits);
  const week = mondayOf(today);
  const dueToday = active.filter((habit) => isEligible(habit, today, rest) && isScheduled(habit, today));
  const doneToday = (habit) => doneOn(habit, log.get(habit.id), today, today);
  const dayKey = (name) => `daily:${today}:${name}`;
  const weekKey = (name) => `weekly:${week}:${name}`;
  const daily = [];
  const weekly = [];

  // Daily
  const doneDue = dueToday.filter(doneToday).length;
  daily.push({
    key: dayKey('complete_two'), type: 'daily', kind: 'complete_two', title: 'Complete two scheduled habits today',
    text: 'Two of today’s habits, done at whatever level feels right.', target: 2,
    progress: Math.min(doneDue, 2), eligible: dueToday.length >= 2, reward: DAILY_REWARD
  });

  const gentleHabit = active.find((habit) => configOn(habit, today).gentle_value != null);
  const gentleDone = active.filter((habit) => levelOn(habit, log.get(habit.id), today, today) === 'gentle').length;
  daily.push({
    key: dayKey('gentle_progress'), type: 'daily', kind: 'gentle_progress', title: 'Make progress using Gentle Mode',
    text: 'A gentle version of one habit counts, and it is a real win.', target: 1,
    progress: Math.min(gentleDone, 1), eligible: gentleMode || Boolean(gentleHabit), reward: DAILY_REWARD
  });

  const returnHabit = dueToday.find((habit) => {
    const before = events.filter((event) => event.habitId === habit.id && event.day < today);
    const last = before.reduce((max, event) => (max === null || event.day > max ? event.day : max), null);
    return last !== null && diffDays(last, today) >= BREAK_DAYS;
  });
  daily.push({
    key: returnHabit ? dayKey(`return_habit:${returnHabit.id}`) : dayKey('return_habit'), type: 'daily', kind: 'return_habit',
    title: 'Return to a habit after a break', text: returnHabit ? `Pick up “${returnHabit.name}” again today.` : 'Pick up a habit you have been away from.',
    target: 1, progress: returnHabit && doneToday(returnHabit) ? 1 : 0, eligible: Boolean(returnHabit), reward: DAILY_REWARD,
    habit: returnHabit ? { id: returnHabit.id, name: returnHabit.name } : null
  });

  const dueCategories = new Set(dueToday.map((habit) => habit.category));
  const doneCategories = new Set(dueToday.filter(doneToday).map((habit) => habit.category));
  daily.push({
    key: dayKey('two_categories'), type: 'daily', kind: 'two_categories', title: 'Make progress in two personal growth areas',
    text: 'Two different kinds of habit today.', target: 2, progress: Math.min(doneCategories.size, 2),
    eligible: dueCategories.size >= 2, reward: DAILY_REWARD
  });

  // Offered when a timed habit is due today (or a session is already done). Last in the list, so it only takes a free slot.
  const timedHabit = dueToday.find((habit) => configOn(habit, today).habit_type === 'duration');
  daily.push({
    key: dayKey('focus_session'), type: 'daily', kind: 'focus_session', title: 'Finish a focus session today',
    text: timedHabit ? `One focus block on “${timedHabit.name}”, at whatever length suits you.` : 'One focused block of time, at whatever length suits you.',
    target: 1, progress: Math.min(focusToday, 1), eligible: Boolean(timedHabit) || focusToday > 0, reward: DAILY_REWARD,
    habit: timedHabit ? { id: timedHabit.id, name: timedHabit.name } : null
  });

  // Weekly
  const weeklyHabit = active.find((habit) => configOn(habit, today).schedule_mode === 'weekly' && configOn(habit, today).weekly_goal > 0);
  if (weeklyHabit) {
    const goal = configOn(weeklyHabit, today).weekly_goal;
    const doneDays = new Set(events.filter((event) => event.habitId === weeklyHabit.id && event.day >= week && event.day <= today).map((event) => event.day));
    const learning = weeklyHabit.category === 'learning';
    weekly.push({
      key: weekKey(`weekly_goal:${weeklyHabit.id}`), type: 'weekly', kind: 'weekly_goal',
      title: learning ? 'Reach your weekly reading goal' : 'Reach a weekly goal',
      text: `${weeklyHabit.name}: ${goal} times this week.`, target: goal, progress: Math.min(doneDays.size, goal),
      eligible: true, reward: WEEKLY_REWARD, habit: { id: weeklyHabit.id, name: weeklyHabit.name }
    });
  }
  const weekCategories = new Set(active.map((habit) => habit.category));
  const weekDone = new Set(events.filter((event) => event.day >= week && event.day <= today).map((event) => {
    const habit = active.find((item) => item.id === event.habitId);
    return habit ? habit.category : null;
  }).filter(Boolean));
  weekly.push({
    key: weekKey('two_categories'), type: 'weekly', kind: 'two_categories', title: 'Make progress in two personal growth areas this week',
    text: 'Two kinds of habit, at any point this week.', target: 2, progress: Math.min(weekDone.size, 2),
    eligible: weekCategories.size >= 2, reward: WEEKLY_REWARD
  });

  return { daily, weekly, week, weekEnd: addDays(week, 6) };
}

// Chooses what to show: the first eligible quests in priority order that have not been declined for this period.
export function chooseQuests(candidates, declined) {
  const pick = (list, slots) => list.filter((quest) => quest.eligible && !declined.has(quest.key)).slice(0, slots);
  return { daily: pick(candidates.daily, DAILY_SLOTS), weekly: pick(candidates.weekly, WEEKLY_SLOTS) };
}

function gentleModeOf(userId) {
  return Boolean(db.prepare('SELECT gentle_mode FROM users WHERE id = ?').get(userId)?.gentle_mode);
}

function stateRows(userId) {
  return db.prepare('SELECT quest_key, status FROM quest_states WHERE user_id = ?').all(userId);
}

// Pays out quests that are complete now. Each pays once, guarded by the state row and the coin ledger.
function settleCompletions(userId, quests, today) {
  for (const quest of quests) {
    if (quest.progress < quest.target) continue;
    const info = db.prepare(`INSERT OR IGNORE INTO quest_states (user_id, quest_key, status, completed_on) VALUES (?, ?, 'completed', ?)`)
      .run(userId, quest.key, today);
    if (info.changes === 1) grantCoins(userId, quest.reward, `Quest: ${quest.title}`, `quest:${quest.key}`);
  }
}

export function questsView(userId, today) {
  return transaction(() => {
    const data = accountData(userId, today);
    const candidates = candidateQuests({ ...data, gentleMode: gentleModeOf(userId), focusToday: completedFocusOn(userId, today) });
    const states = stateRows(userId);
    const declined = new Set(states.filter((row) => row.status === 'declined').map((row) => row.quest_key));
    const chosen = chooseQuests(candidates, declined);
    settleCompletions(userId, [...chosen.daily, ...chosen.weekly], today);
    const finished = new Set(stateRows(userId).filter((row) => row.status === 'completed').map((row) => row.quest_key));
    const shape = (quest) => ({
      key: quest.key, type: quest.type, kind: quest.kind, title: quest.title, text: quest.text, target: quest.target,
      progress: quest.progress, done: finished.has(quest.key) || quest.progress >= quest.target, reward: quest.reward, habit: quest.habit ?? null
    });
    return {
      daily: chosen.daily.map(shape),
      weekly: chosen.weekly.map(shape),
      date: today,
      week: { start: candidates.week, end: candidates.weekEnd },
      declinedToday: candidates.daily.filter((quest) => declined.has(quest.key)).length + candidates.weekly.filter((quest) => declined.has(quest.key)).length
    };
  });
}

// Declines a quest for this day or week. A quest that is already complete cannot be declined.
export function declineQuest(userId, key, today) {
  return transaction(() => {
    const data = accountData(userId, today);
    const candidates = candidateQuests({ ...data, gentleMode: gentleModeOf(userId) });
    const all = [...candidates.daily, ...candidates.weekly];
    const quest = all.find((item) => item.key === key);
    if (!quest) throw new GameError(404, 'That quest is not offered right now.');
    const state = db.prepare('SELECT status FROM quest_states WHERE user_id = ? AND quest_key = ?').get(userId, key);
    if (state && state.status === 'completed') throw new GameError(409, 'That quest is already complete.');
    db.prepare(`INSERT OR IGNORE INTO quest_states (user_id, quest_key, status) VALUES (?, ?, 'declined')`).run(userId, key);
    return questsView(userId, today);
  });
}
