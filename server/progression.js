// Runs after every change to completions, so unlocks and completed quests and challenges are recorded straight away.
// Each of these is idempotent, so calling this more often than needed is harmless.
import { refreshAchievements } from './achievements.js';
import { questsView } from './quests.js';
import { challengesView } from './challenges.js';
import { notifyAchievements } from './push.js';

export function afterChange(userId, today) {
  const unlocked = refreshAchievements(userId, today);
  questsView(userId, today);
  challengesView(userId, today);
  const news = unlocked.map(({ code, title, emoji, coins, xp }) => ({ code, title, emoji, coins, xp }));
  // Notices are sent in the background. A failed notice never affects the unlock, which is already saved.
  if (news.length) notifyAchievements(userId, news).catch(() => {});
  return news;
}
