// Achievements, companion lines and rule-based coaching. Companion XP lives in rewards.js.
import { db } from './db.js';
import { addDays, diffDays, isScheduled, isEligible, doneOn, configOn } from './stats.js';

export const ACHIEVEMENTS = [
  { code: 'first_step', emoji: '🌱', title: 'First step', text: 'Ticked off your first habit.' },
  { code: 'first_activity', emoji: '✍️', title: 'Logged it', text: 'Logged your first activity.' },
  { code: 'three_habits', emoji: '🪴', title: 'Small garden', text: 'Planted three habits.' },
  { code: 'three_in_a_row', emoji: '🔥', title: 'Three in a row', text: 'Kept a habit going three times in a row.' },
  { code: 'week_streak', emoji: '🌻', title: 'Full week', text: 'Reached a seven-day streak across your habits.' },
  { code: 'pet_level_3', emoji: '⭐', title: 'Best buddies', text: 'Helped a pet reach level 3.' }
];

// Works out the facts behind the achievements from the same data the Today page uses.
export function evaluateAchievements(userId, facts) {
  const earned = new Set([
    ...db.prepare('SELECT code FROM user_achievements WHERE user_id = ?').all(userId).map((row) => row.code)
  ]);
  const insert = db.prepare('INSERT OR IGNORE INTO user_achievements (user_id, code) VALUES (?, ?)');
  const wanted = {
    first_step: facts.completions > 0,
    first_activity: facts.activities > 0,
    three_habits: facts.habits >= 3,
    three_in_a_row: facts.bestStreak >= 3,
    week_streak: facts.overallStreak >= 7,
    pet_level_3: facts.topPetLevel >= 3
  };
  for (const [code, ok] of Object.entries(wanted)) {
    if (ok && !earned.has(code)) insert.run(userId, code);
  }
  const unlocked = new Map(
    db.prepare('SELECT code, unlocked_at FROM user_achievements WHERE user_id = ?').all(userId).map((row) => [row.code, row.unlocked_at])
  );
  return ACHIEVEMENTS.map((item) => ({ ...item, unlocked: unlocked.has(item.code), unlockedAt: unlocked.get(item.code) ?? null }));
}

// A short, contextual line for a pet. Gentle mode never shows the sad, guilt-tinged wording.
export function petLine({ name, mood, gentle, streak, streakUnit, dueLeft }) {
  if (mood === 'happy') {
    return streak > 0 ? `${name} is glowing. ${streak} ${streakUnit} and counting!` : `${name} is glowing. Lovely day.`;
  }
  if (mood === 'okay') {
    return dueLeft > 0 ? `Nice start. ${dueLeft} more to go, ${name} believes in you.` : `Nice start. ${name} is proud of you.`;
  }
  if (gentle) {
    // Supportive lines that rotate with the company's name and the day's open habits, never guilt-tinged.
    const lines = [
      'No pressure. Even one small thing counts.',
      'Something small is better than nothing.',
      'Showing up for yourself still counts.',
      'Today can be a little gentler.'
    ];
    return `${lines[(name.length + dueLeft) % lines.length]} ${name} is happy you're here.`;
  }
  return `${name} misses you a little. One tick brings the smile back.`;
}

// Rule-based recommendations. Each has a stable key so it can be dismissed or snoozed.
export function recommendations({ habits, log, today, rest, gentle, userId }) {
  const states = new Map(
    db.prepare('SELECT rec_key, status, until FROM recommendation_states WHERE user_id = ?').all(userId)
      .map((row) => [row.rec_key, row])
  );
  const out = [];
  const push = (key, text, action = null) => {
    const state = states.get(key);
    if (state?.status === 'dismissed' || state?.status === 'accepted') return;
    if (state?.status === 'snoozed' && state.until && state.until > today) return;
    out.push({ key, text, action });
  };

  const daily = habits.filter((habit) => habit.kind === 'habit');
  if (daily.length === 0) {
    push('start:first', 'Plant one tiny habit today. Two minutes counts.', { type: 'focus' });
    return out.slice(0, 3);
  }

  for (const habit of daily) {
    const mode = configOn(habit, today).schedule_mode;
    if (mode === 'weekly' || mode === 'monthly' || habit.created_on > addDays(today, -7)) continue;
    let due = 0;
    let ticked = 0;
    for (let day = addDays(today, -13); day <= today; day = addDays(day, 1)) {
      if (!isEligible(habit, day, rest) || !isScheduled(habit, day)) continue;
      due += 1;
      if (doneOn(habit, log.get(habit.id), day, today)) ticked += 1;
    }
    if (due >= 6 && ticked / due < 0.4) {
      push(`lighter:${habit.id}`, `${habit.name} has been hard to keep up. Try a lighter version?`,
        { type: 'lighter', habitId: habit.id, scheduleMode: 'weekly', weeklyGoal: 3 });
    }
  }

  for (const habit of daily) {
    if (habit.remind_at) continue;
    const recent = [];
    for (let day = today; recent.length < 3 && day >= habit.created_on && diffDays(day, today) < 14; day = addDays(day, -1)) {
      if (isEligible(habit, day, rest) && isScheduled(habit, day)) {
        recent.push(doneOn(habit, log.get(habit.id), day, today));
      }
    }
    if (recent.length === 3 && recent.every((done) => !done)) {
      push(`remind:${habit.id}`, `Give ${habit.name} a reminder time. It is easy to forget when it is not on your list.`,
        { type: 'remind', habitId: habit.id });
    }
  }

  return out.slice(0, 3);
}

export function setRecommendationState(userId, key, status, until = null) {
  db.prepare(`
    INSERT INTO recommendation_states (user_id, rec_key, status, until) VALUES (?, ?, ?, ?)
    ON CONFLICT(user_id, rec_key) DO UPDATE SET status = excluded.status, until = excluded.until,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  `).run(userId, key, status, until);
}

