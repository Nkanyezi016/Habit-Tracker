// The Flourish helper: reads a request or problem in plain words and proposes a checklist of small habits and
// activities. It is rule-based and runs on the server with no outside service, so nothing a person writes leaves
// the app. It only suggests. Items are added to the list only when the person ticks them and confirms.
import { recommendStarters } from './starters.js';

export const ACTIVITIES = Object.freeze([
  { key: 'act-walk-outside', name: 'Walk outside for ten minutes', emoji: '🚶', category: 'fitness', timeOfDay: 'afternoon', minutes: 10, tags: ['energy', 'mood', 'move'] },
  { key: 'act-call-friend', name: 'Call or text a friend', emoji: '❤️', category: 'social', timeOfDay: 'evening', minutes: 10, tags: ['lonely', 'mood'] },
  { key: 'act-tidy-one', name: 'Tidy one surface', emoji: '🧹', category: 'general', timeOfDay: 'anytime', minutes: 5, tags: ['clutter', 'overwhelm'] },
  { key: 'act-cook-simple', name: 'Cook one simple meal', emoji: '🥗', category: 'health', timeOfDay: 'evening', minutes: 20, tags: ['food'] },
  { key: 'act-phone-away', name: 'Put the phone in another room for 20 minutes', emoji: '🧠', category: 'digital', timeOfDay: 'anytime', minutes: 20, tags: ['focus', 'distraction'] },
  { key: 'act-study-block', name: 'Study in a single 25-minute block', emoji: '📚', category: 'learning', timeOfDay: 'morning', minutes: 25, tags: ['study'] },
  { key: 'act-music', name: 'Listen to one song you love', emoji: '🎧', category: 'mind', timeOfDay: 'anytime', minutes: 4, tags: ['stress', 'mood'] },
  { key: 'act-bed-routine', name: 'Start a wind-down routine 30 minutes before bed', emoji: '🛏️', category: 'health', timeOfDay: 'evening', minutes: 30, tags: ['sleep'] },
  { key: 'act-budget-check', name: 'Check your bank balance once', emoji: '🧺', category: 'money', timeOfDay: 'morning', minutes: 3, tags: ['money'] },
  { key: 'act-stretch-break', name: 'Stand up and stretch every hour at work', emoji: '💪', category: 'fitness', timeOfDay: 'afternoon', minutes: 2, tags: ['sitting', 'energy'] }
]);

// Each rule matches words in the request and says which starter goals and activity tags it points to.
const RULES = Object.freeze([
  { words: /sleep|insomnia|tired|exhaust|can'?t rest|bed/, goals: ['sleep'], tags: ['sleep', 'energy'], label: 'sleep and energy' },
  { words: /stress|anxious|anxiety|worry|overwhelm|panic|nervous/, goals: ['mental-wellness'], tags: ['stress', 'overwhelm'], label: 'stress' },
  { words: /focus|procrastinat|distract|concentrat|phone|scroll|productiv/, goals: ['productivity'], tags: ['focus', 'distraction'], label: 'focus' },
  { words: /study|exam|learn|course|school|uni|revision/, goals: ['education'], tags: ['study'], label: 'learning' },
  { words: /money|spend|budget|debt|saving|broke/, goals: ['financial-wellness'], tags: ['money'], label: 'money' },
  { words: /exercise|fit|move|gym|workout|walk|weight|active|steps/, goals: ['physical-health'], tags: ['move', 'energy'], label: 'movement' },
  { words: /lonely|alone|friend|family|relationship|connect/, goals: ['relationships'], tags: ['lonely'], label: 'connection' },
  { words: /sad|low|down|mood|unmotivated|motivat|flat/, goals: ['self-care', 'mental-wellness'], tags: ['mood'], label: 'mood' },
  { words: /clutter|messy|mess|untidy|clean/, goals: ['productivity'], tags: ['clutter'], label: 'tidying' },
  { words: /creative|draw|write|art|music|hobby/, goals: ['creativity'], tags: ['stress'], label: 'creativity' },
  { words: /eat|food|meal|cook|hungry|diet/, goals: ['physical-health'], tags: ['food'], label: 'eating' }
]);

// Words that point to a risk to safety. The helper gives no tasks for these, only a way to reach people.
const SAFETY = /suicid|kill myself|end my life|self[- ]harm|hurt myself|want to die|can'?t go on/;

const SAFETY_REPLY = 'I am sorry you are feeling this much. You do not have to handle it alone. If you might act on these thoughts or are in danger right now, please contact your local emergency number now. You can also reach a person you trust, or a local crisis line, and tell them what you have told me.';

export function suggest({ message = '', prefs = {}, addedStarterKeys = [], activeNames = [] } = {}) {
  const text = String(message).trim().toLowerCase().slice(0, 500);
  if (!text) {
    return { reply: 'Tell me what is getting in the way, or what you would like more of, in a sentence or two. I will suggest a few small steps you can choose from.', suggestions: [] };
  }
  if (SAFETY.test(text)) return { reply: SAFETY_REPLY, suggestions: [] };

  const matched = RULES.filter((rule) => rule.words.test(text));
  const goals = [...new Set([...matched.flatMap((rule) => rule.goals), ...(prefs.goals ?? [])])];
  const tags = new Set(matched.flatMap((rule) => rule.tags));
  const labels = matched.map((rule) => rule.label);

  const starterPicks = recommendStarters({
    goals,
    obstacles: prefs.obstacles ?? [],
    preferredTimes: prefs.preferredTimes ?? [],
    availableMinutes: prefs.availableMinutes ?? null,
    exclude: addedStarterKeys,
    limit: 4
  }).map((item) => ({ key: `starter:${item.key}`, starterKey: item.key, name: item.name, emoji: item.emoji, kind: 'habit', category: item.category, timeOfDay: item.timeOfDay, minutes: item.minutes, reason: item.reason }));

  const names = new Set(activeNames.map((name) => name.toLowerCase()));
  const activityPicks = ACTIVITIES
    .filter((item) => item.tags.some((tag) => tags.has(tag)) && !names.has(item.name.toLowerCase()))
    .slice(0, 3)
    .map((item) => ({ key: item.key, starterKey: null, name: item.name, emoji: item.emoji, kind: 'activity', category: item.category, timeOfDay: item.timeOfDay, minutes: item.minutes, reason: labels.length ? `Helps with ${labels[0]}` : 'A small step' }));

  const suggestions = [...starterPicks, ...activityPicks];
  if (!suggestions.length) {
    return { reply: 'I do not have a good match for that yet. Could you say a little more about what you would like to change, such as sleep, focus, movement or stress?', suggestions: [] };
  }
  const shown = labels.slice(0, 2);
  const about = shown.length ? `for ${shown.join(' and ')}` : 'that suit most days';
  const lead = shown.length ? '' : 'I did not catch a specific area, so ';
  return {
    reply: `${lead}here are some small steps ${about}. Tick the ones you would like and I will add them to your list. Nothing is added until you confirm.`,
    suggestions
  };
}

