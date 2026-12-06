// Companion XP. Every reward is one row in companion_rewards with a unique key while it is live, and every change
// to the XP total is a signed row in xp_ledger. A habit's rewards are reconciled against its history: whatever
// the rules now grant is awarded once, and whatever they no longer grant is reversed. Repeating a request, or
// sending several at once, therefore cannot grant XP twice, and undo then re-completion always comes out even.
//
// Who receives a reward: exactly one companion. It is the habit's assigned companion if it has one, otherwise
// the account's companion for the habit's category. Changing the active companion never moves or copies XP.
// A reversal goes back to the companion that received the original reward, even if the habit has since moved.
import { db, transaction } from './db.js';
import { buddyKindFor } from './catalog.js';
import { loadHabitGraph, loadCompletions, loadProgress } from './habits.js';
import { buildLog, completionEvents, configOn, mondayOf } from './stats.js';
import { diffDays } from './dates.js';

// The rules. Change an amount here and it applies to rewards granted from then on; existing rewards keep their amount.
export const RULES = Object.freeze({
  standard: 10,       // a habit completed at its standard goal
  gentle: 5,          // a habit completed in gentle mode
  activity: 5,        // an activity ticked off (activities are not habits)
  weeklyTarget: 50,   // a flexible weekly habit reaches its weekly goal within a Monday-to-Sunday week
  comeback: 15,       // a habit completed again after at least `comebackGapDays` days without a completion
  milestone: 100,     // a habit's 10th, 50th and 100th standard completion
  comebackGapDays: 7,
  milestones: Object.freeze([10, 50, 100])
});

// Levels. Level n starts at base * (n - 1) * n / 2 XP, so each level takes `base` XP more than the one before.
export const LEVELS = Object.freeze({ base: 40, max: 30 });

// Growth stages from a level onwards. Visual only: each stage is a CSS treatment on the existing illustration.
export const GROWTH_STAGES = Object.freeze([
  { from: 1, name: 'Little Sprout' },
  { from: 5, name: 'Explorer' },
  { from: 10, name: 'Blossom' },
  { from: 20, name: 'Flourishing Friend' },
  { from: 30, name: 'Champion Companion' }
]);

export function levelStart(level) {
  return LEVELS.base * ((level - 1) * level) / 2;
}

export function stageFor(level) {
  const index = GROWTH_STAGES.findLastIndex((stage) => level >= stage.from);
  return { index: Math.max(0, index), name: GROWTH_STAGES[Math.max(0, index)].name };
}

// Everything the card needs to show a companion's growth. Pure: it takes a total and returns the picture.
export function levelInfo(xp) {
  const total = Math.max(0, Math.floor(Number(xp) || 0));
  let level = 1;
  while (level < LEVELS.max && total >= levelStart(level + 1)) level += 1;
  const start = levelStart(level);
  const next = level < LEVELS.max ? levelStart(level + 1) : null;
  const span = next === null ? 0 : next - start;
  return {
    xp: total,
    level,
    intoLevel: total - start,
    toNext: span,
    nextLevelXp: next,
    percent: next === null ? 100 : Math.floor(((total - start) / span) * 100),
    stage: stageFor(level),
    maxLevel: LEVELS.max
  };
}

const REASONS = {
  standard: 'Completed',
  gentle: 'Completed in gentle mode',
  activity: 'Activity done',
  comeback: 'Came back after a break',
  weekly: 'Weekly target reached',
  milestone: 'Milestone reached'
};

export function companionXp(petId) {
  return Number(db.prepare('SELECT COALESCE(SUM(delta), 0) AS xp FROM xp_ledger WHERE pet_id = ?').get(petId).xp);
}

// The companion that receives rewards for a habit right now.
function companionFor(habit, pets) {
  if (habit.pet_id != null) {
    const assigned = pets.find((pet) => pet.id === habit.pet_id);
    if (assigned) return assigned;
  }
  return pets.find((pet) => pet.kind === buddyKindFor(habit.category)) ?? null;
}

function ownedPets(userId) {
  return db.prepare('SELECT id, kind, name FROM pets WHERE user_id = ? ORDER BY id').all(userId);
}

// What the rules grant for one habit, as a map from reward key to what it is worth.
export function desiredRewards(habit, events, today) {
  const wanted = new Map();
  const standardDays = [];
  let previous = null;
  for (const event of events) {
    const rule = habit.kind === 'activity' ? 'activity' : (event.level === 'gentle' ? 'gentle' : 'standard');
    wanted.set(`completion:${habit.id}:${event.day}`, { rule, amount: rule === 'standard' ? RULES.standard : RULES[rule], day: event.day });
    if (event.level === 'standard') standardDays.push(event.day);
    if (habit.kind === 'habit' && previous !== null && diffDays(previous, event.day) >= RULES.comebackGapDays) {
      wanted.set(`comeback:${habit.id}:${event.day}`, { rule: 'comeback', amount: RULES.comeback, day: event.day });
    }
    previous = event.day;
  }

  if (habit.kind === 'habit') {
    RULES.milestones.forEach((count) => {
      if (standardDays.length >= count) {
        wanted.set(`milestone:${habit.id}:${count}`, { rule: 'milestone', amount: RULES.milestone, day: standardDays[count - 1] });
      }
    });

    // Flexible weekly habits: the day the weekly goal is reached (in each Monday-to-Sunday week) earns the target.
    const byWeek = new Map();
    for (const day of standardDays) {
      const week = mondayOf(day);
      byWeek.set(week, [...(byWeek.get(week) ?? []), day]);
    }
    for (const [week, days] of byWeek) {
      const cfg = configOn(habit, days[0]);
      if (cfg.schedule_mode !== 'weekly' || !(cfg.weekly_goal > 0)) continue;
      if (days.length >= cfg.weekly_goal) {
        wanted.set(`weekly:${habit.id}:${week}`, { rule: 'weekly', amount: RULES.weeklyTarget, day: days[cfg.weekly_goal - 1] });
      }
    }
  }
  return wanted;
}

// Brings one habit's rewards in line with its history. Call it inside a transaction, or let it open one.
export function settleHabit(userId, habitId, today) {
  return transaction(() => {
    const habit = loadHabitGraph(userId, habitId)[0];
    if (!habit) return { awarded: [], reversed: [], levels: [] };
    const log = buildLog(loadCompletions(userId).filter((row) => row.habit_id === habitId), loadProgress(userId).filter((row) => row.habit_id === habitId));
    const events = completionEvents([habit], log, today);
    const wanted = desiredRewards(habit, events, today);
    const pets = ownedPets(userId);
    const companion = companionFor(habit, pets);

    const live = db.prepare('SELECT id, reward_key, pet_id, amount, rule FROM companion_rewards WHERE user_id = ? AND habit_id = ? AND reversed_at IS NULL')
      .all(userId, habitId);
    const touched = new Set(live.map((row) => row.pet_id));
    if (companion) touched.add(companion.id);
    const before = new Map([...touched].map((petId) => [petId, companionXp(petId)]));

    const awarded = [];
    const reversed = [];
    const now = new Date().toISOString();

    // A live reward stays only while the rules still grant the same thing. One whose rule or amount has changed
    // (for example, a gentle tick upgraded to standard) is reversed, and the new reward is awarded below.
    const kept = new Set();
    for (const row of live) {
      const want = wanted.get(row.reward_key);
      if (want && want.rule === row.rule && want.amount === row.amount) {
        kept.add(row.reward_key);
        continue;
      }
      db.prepare('UPDATE companion_rewards SET reversed_at = ? WHERE id = ?').run(now, row.id);
      db.prepare('INSERT INTO xp_ledger (user_id, pet_id, ref_key, delta, reason, reward_id) VALUES (?, ?, ?, ?, ?, ?)')
        .run(userId, row.pet_id, row.reward_key, -row.amount, `Undone: ${REASONS[row.rule] ?? row.rule}`, row.id);
      reversed.push({ petId: row.pet_id, amount: row.amount, rule: row.rule });
    }

    if (companion) {
      for (const [key, reward] of wanted) {
        if (kept.has(key)) continue;
        const info = db.prepare(`
          INSERT INTO companion_rewards (user_id, pet_id, habit_id, reward_key, rule, amount, day)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(userId, companion.id, habitId, key, reward.rule, reward.amount, reward.day);
        db.prepare('INSERT INTO xp_ledger (user_id, pet_id, ref_key, delta, reason, reward_id) VALUES (?, ?, ?, ?, ?, ?)')
          .run(userId, companion.id, key, reward.amount, `${REASONS[reward.rule]} ${reward.day}`, Number(info.lastInsertRowid));
        awarded.push({ petId: companion.id, amount: reward.amount, rule: reward.rule, day: reward.day });
      }
    }

    const levels = [];
    for (const [petId, from] of before) {
      const fromLevel = levelInfo(from);
      const toLevel = levelInfo(companionXp(petId));
      if (toLevel.level !== fromLevel.level) {
        levels.push({ petId, from: fromLevel.level, to: toLevel.level, stage: toLevel.stage.name, stageChanged: toLevel.stage.index !== fromLevel.stage.index });
      }
    }
    return { awarded, reversed, levels };
  });
}

// Settles every habit of an account. Used when the rules or history change in bulk (for example, the demo).
export function settleAll(userId, today) {
  return transaction(() => {
    const ids = loadHabitGraph(userId).map((habit) => habit.id);
    for (const id of ids) settleHabit(userId, id, today);
    return ids.length;
  });
}

// Everything the client needs to show after a change: awards, reversals and level-ups. Empty when nothing changed.
export function rewardNotice(result) {
  return {
    awarded: result.awarded.map(({ petId, amount, rule }) => ({ petId, amount, rule })),
    reversed: result.reversed.map(({ petId, amount, rule }) => ({ petId, amount, rule })),
    levels: result.levels
  };
}
