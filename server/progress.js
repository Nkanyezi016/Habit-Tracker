// Companion lines. Achievements live in achievements.js, and companion XP in rewards.js.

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

