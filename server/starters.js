// Starter habits for onboarding, and the rule that recommends them from a user's goals and preferences.
// Each starter has a stable key, which is what keeps it from being added twice.
export const GOAL_AREAS = Object.freeze([
  { key: 'physical-health', label: 'Physical health' },
  { key: 'mental-wellness', label: 'Mental wellness' },
  { key: 'productivity', label: 'Productivity' },
  { key: 'education', label: 'Education' },
  { key: 'financial-wellness', label: 'Financial wellness' },
  { key: 'sleep', label: 'Sleep' },
  { key: 'relationships', label: 'Relationships' },
  { key: 'personal-development', label: 'Personal development' },
  { key: 'creativity', label: 'Creativity' },
  { key: 'self-care', label: 'Self-care' }
]);

export const OBSTACLES = Object.freeze([
  { key: 'not-enough-time', label: 'Not enough time' },
  { key: 'forgetting', label: 'Forgetting' },
  { key: 'low-energy', label: 'Low energy' },
  { key: 'getting-started', label: 'Getting started' },
  { key: 'staying-consistent', label: 'Staying consistent' },
  { key: 'too-many-goals', label: 'Trying to do too much' }
]);

export const PREFERRED_TIMES = Object.freeze([
  { key: 'morning', label: 'Morning' },
  { key: 'afternoon', label: 'Afternoon' },
  { key: 'evening', label: 'Evening' },
  { key: 'anytime', label: 'Anytime' }
]);

export const MOTIVATIONS = Object.freeze([
  { key: 'seeing-progress', label: 'Seeing progress' },
  { key: 'feeling-calm', label: 'Feeling calm' },
  { key: 'check-ins', label: 'Someone to check in with' },
  { key: 'rewards', label: 'Earning rewards for companions' },
  { key: 'feeling-healthier', label: 'Feeling healthier' }
]);

export const AVAILABLE_MINUTES = Object.freeze([5, 10, 20, 30, 60]);

// category must be one of the habit categories; the companion for it is the one that receives rewards.
export const STARTERS = Object.freeze([
  { key: 'read-page', name: 'Read one page', emoji: '📖', category: 'learning', goals: ['education', 'personal-development'], timeOfDay: 'evening', minutes: 2 },
  { key: 'water', name: 'Drink a glass of water', emoji: '💧', category: 'health', goals: ['physical-health', 'self-care'], timeOfDay: 'morning', minutes: 1 },
  { key: 'walk-five', name: 'Walk for five minutes', emoji: '🚶', category: 'fitness', goals: ['physical-health'], timeOfDay: 'afternoon', minutes: 5 },
  { key: 'journal-sentence', name: 'Write one journal sentence', emoji: '✍️', category: 'mind', goals: ['mental-wellness', 'creativity', 'self-care'], timeOfDay: 'evening', minutes: 1 },
  { key: 'review-spending', name: 'Review daily spending', emoji: '🧺', category: 'money', goals: ['financial-wellness'], timeOfDay: 'evening', minutes: 2 },
  { key: 'plan-priorities', name: 'Plan three priorities', emoji: '📝', category: 'general', goals: ['productivity'], timeOfDay: 'morning', minutes: 3 },
  { key: 'breathe', name: 'Take three slow breaths', emoji: '🌿', category: 'mind', goals: ['mental-wellness', 'self-care', 'sleep'], timeOfDay: 'anytime', minutes: 1 },
  { key: 'stretch', name: 'Stretch for one minute', emoji: '🏋️', category: 'fitness', goals: ['physical-health'], timeOfDay: 'morning', minutes: 1 },
  { key: 'lights-out', name: 'Lights out at your usual time', emoji: '🛏️', category: 'health', goals: ['sleep'], timeOfDay: 'evening', minutes: 1 },
  { key: 'screens-down', name: 'Screens down before bed', emoji: '🧘', category: 'digital', goals: ['sleep'], timeOfDay: 'evening', minutes: 1 },
  { key: 'kind-message', name: 'Send one kind message', emoji: '❤️', category: 'social', goals: ['relationships'], timeOfDay: 'anytime', minutes: 2 },
  { key: 'doodle', name: 'Doodle for two minutes', emoji: '🎨', category: 'general', goals: ['creativity'], timeOfDay: 'anytime', minutes: 2 },
  { key: 'something-for-you', name: 'Do one small thing just for you', emoji: '🌱', category: 'general', goals: ['self-care', 'personal-development'], timeOfDay: 'anytime', minutes: 2 },
  { key: 'learn-word', name: 'Learn one new word', emoji: '📚', category: 'learning', goals: ['education'], timeOfDay: 'morning', minutes: 1 },
  { key: 'good-thing', name: 'Note one good thing from today', emoji: '☀️', category: 'mind', goals: ['mental-wellness'], timeOfDay: 'evening', minutes: 1 }
]);

export const STARTER_KEYS = new Set(STARTERS.map((starter) => starter.key));
const GOAL_LABEL = new Map(GOAL_AREAS.map((area) => [area.key, area.label]));

// Scores every starter against the user's answers, then picks up to `limit`, taking the goals in turn so that
// each chosen goal is represented before any goal gets a second suggestion.
export function recommendStarters({
  goals = [], obstacles = [], preferredTimes = [], availableMinutes = null, limit = null, exclude = []
} = {}) {
  const wanted = new Set(goals);
  const skipped = new Set(exclude);
  const maxCount = limit ?? (obstacles.includes('too-many-goals') ? 3 : 6);

  const scored = STARTERS.filter((starter) => !skipped.has(starter.key)).map((starter) => {
    let score = 0;
    const matched = starter.goals.filter((goal) => wanted.has(goal));
    score += matched.length * 3;
    if (preferredTimes.includes(starter.timeOfDay)) score += 2;
    if (starter.timeOfDay === 'anytime') score += 1;
    if (availableMinutes !== null && starter.minutes > availableMinutes) score -= 2;
    if (obstacles.includes('not-enough-time') && starter.minutes > 2) score -= 10;
    if (obstacles.includes('low-energy') && starter.minutes > 2) score -= 1;
    return { starter, score, matched };
  });
  scored.sort((a, b) => b.score - a.score || a.starter.key.localeCompare(b.starter.key));

  const chosen = [];
  const used = new Set();
  const take = (entry, goal) => {
    used.add(entry.starter.key);
    chosen.push({
      key: entry.starter.key,
      name: entry.starter.name,
      emoji: entry.starter.emoji,
      category: entry.starter.category,
      timeOfDay: entry.starter.timeOfDay,
      minutes: entry.starter.minutes,
      goals: entry.starter.goals,
      reason: goal ? `Fits ${GOAL_LABEL.get(goal)}` : 'A small step for any day'
    });
  };

  // Round-robin over the chosen goals, best starter first for each.
  const goalOrder = [...goals];
  let progressed = true;
  while (chosen.length < maxCount && progressed && goalOrder.length) {
    progressed = false;
    for (const goal of goalOrder) {
      if (chosen.length >= maxCount) break;
      const entry = scored.find((item) => !used.has(item.starter.key) && item.score >= 0 && item.matched.includes(goal));
      if (entry) {
        take(entry, goal);
        progressed = true;
      }
    }
  }
  // Fill the rest with the best remaining starters. Starters that match no goal are used only when nothing else fits.
  for (const entry of scored) {
    if (chosen.length >= maxCount) break;
    if (used.has(entry.starter.key)) continue;
    if (entry.score < 0) continue;
    if (wanted.size && entry.matched.length === 0 && entry.score <= 0) continue;
    take(entry, entry.matched[0] ?? null);
  }
  return chosen;
}
