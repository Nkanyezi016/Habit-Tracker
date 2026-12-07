// My Growth with the database: loads the history and the companions, and builds the page and the printable reports.
import { db } from './db.js';
import { loadHabitGraph, loadCompletions, loadProgress, loadRest } from './habits.js';
import { computeGrowth, WEEKDAY_NAMES } from './growth.js';
import { companionXp, levelInfo } from './rewards.js';
import { ACHIEVEMENTS } from './achievements.js';
import { coachView } from './coachService.js';
import { focusSummary } from './focus.js';
import { wellbeingTrends } from './wellbeing.js';
import { addDays, mondayOf, monthStart, monthEnd, isDayKey } from './dates.js';

const ACHIEVEMENT_TITLES = new Map(ACHIEVEMENTS.map((item) => [item.code, item]));

function companionsFor(userId) {
  return db.prepare('SELECT id, kind, name FROM pets WHERE user_id = ? ORDER BY id').all(userId).map((pet) => {
    const info = levelInfo(companionXp(pet.id));
    return { id: pet.id, kind: pet.kind, name: pet.name, level: info.level, stage: info.stage, xp: info.xp, percent: info.percent, nextLevelXp: info.nextLevelXp, maxLevel: info.maxLevel };
  });
}

function achievementEvents(userId) {
  return db.prepare('SELECT code, unlocked_at FROM user_achievements WHERE user_id = ?').all(userId).map((row) => {
    const item = ACHIEVEMENT_TITLES.get(row.code);
    return { kind: 'achievement', day: row.unlocked_at.slice(0, 10), text: `Earned “${item?.title ?? row.code}”` };
  });
}

function load(userId, today) {
  return {
    habits: loadHabitGraph(userId),
    completions: loadCompletions(userId),
    progress: loadProgress(userId),
    rest: loadRest(userId)
  };
}

export function growthView(userId, today, query = {}) {
  const from = isDayKey(query.from) ? query.from : addDays(today, -89);
  const to = isDayKey(query.to) ? query.to : today;
  const filters = {
    habitId: query.habit ? Number(query.habit) : null,
    category: query.category || null,
    type: ['standard', 'gentle'].includes(query.type) ? query.type : 'all'
  };
  const data = load(userId, today);
  const events = achievementEvents(userId);
  const growth = computeGrowth({ ...data, today, from, to, filters, events });
  const coach = coachView(userId, today);
  const categories = [...new Set(data.habits.filter((habit) => habit.kind === 'habit').map((habit) => habit.category))].sort();
  return {
    ...growth,
    options: {
      habits: data.habits.filter((habit) => habit.kind === 'habit').map((habit) => ({ id: habit.id, name: habit.name, category: habit.category, archived: Boolean(habit.archived_on) })),
      categories,
      weekdays: WEEKDAY_NAMES
    },
    companions: companionsFor(userId),
    focus: focusSummary(userId, from, to),
    wellbeing: wellbeingTrends(userId, today, from, to),
    coach: coach.insights.slice(0, 3),
    coachMode: coach.mode,
    coachMessage: coach.message
  };
}

// A printable report for a week or a month. Built from the same numbers as the page, with plain words.
export function reportView(userId, today, period, anchor) {
  const start = period === 'month' ? monthStart(anchor) : mondayOf(anchor);
  const end = period === 'month' ? monthEnd(anchor) : addDays(start, 6);
  const data = load(userId, today);
  const growth = computeGrowth({ ...data, today, from: start, to: end, events: achievementEvents(userId) });
  const o = growth.overview;
  const pct = (rate) => (rate === null ? null : Math.round(rate * 100));
  const accomplishments = [];
  if (o.opportunities > 0) accomplishments.push(`You completed ${o.completed} of ${o.opportunities} scheduled days (${pct(o.rate)}%).`);
  if (o.standard + o.gentle > 0) accomplishments.push(`${o.standard} at full goal and ${o.gentle} gentle completions.`);
  const bestDay = growth.trends.daily.reduce((best, entry) => (!best || entry.done > best.done ? entry : best), null);
  if (bestDay && bestDay.done > 0) accomplishments.push(`Your best day was ${bestDay.day}, with ${bestDay.done} done.`);
  for (const habit of o.mostConsistent.slice(0, 2)) accomplishments.push(`${habit.name} was steady: ${pct(habit.rate)}% of its days.`);

  const challenges = [];
  for (const habit of o.attention.slice(0, 3)) challenges.push(`${habit.name} was done on ${pct(habit.rate)}% of its days.`);
  for (const habit of growth.perHabit.filter((entry) => entry.trend === 'declining').slice(0, 2)) challenges.push(`${habit.name} slipped compared with the two weeks before.`);
  if (growth.weekOnWeek.pointChange !== null && growth.weekOnWeek.pointChange < 0) {
    challenges.push(`Week on week, the rate moved down by ${Math.abs(growth.weekOnWeek.pointChange)} percentage points.`);
  }

  const milestones = growth.timeline.filter((event) => event.kind === 'comeback' || event.kind === 'achievement')
    .map((event) => `${event.day}: ${event.text}`);
  for (const best of o.personalBests) {
    if (best.kind === 'run') milestones.push(`Longest run: ${best.value} in a row for ${best.name}.`);
    if (best.kind === 'week') milestones.push(`Most completed in one week: ${best.value}.`);
  }

  const nextSteps = coachView(userId, today).insights.slice(0, 3).map((insight) => insight.action?.label
    ? `${insight.pattern} ${insight.action.label}.`
    : insight.pattern);
  if (nextSteps.length === 0) nextSteps.push('Keep ticking. Personal suggestions appear once there is enough history.');

  return {
    period, from: start, to: end, generatedOn: today,
    sufficient: growth.sufficient,
    accomplishments, challenges, milestones, nextSteps,
    weekdayNames: WEEKDAY_NAMES,
    weekdays: growth.weekdays.map((entry) => ({ name: entry.name, rate: entry.rate === null ? null : pct(entry.rate), opps: entry.opps })),
    perHabit: growth.perHabit.map((entry) => ({ name: entry.name, done: entry.done, opps: entry.opps, rate: pct(entry.rate) }))
  };
}
