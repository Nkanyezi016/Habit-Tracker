// Companion personalities, contextual messages, reactions to interactions and name rules.
// Messages are chosen with a stable seed (the companion, the day, and the day's progress), so a companion
// says the same thing for a whole render but varies from day to day and as progress changes.
import { PETS } from './catalog.js';

export const MAX_NAME = 20;
export const INTERACTIONS = ['tap', 'pet', 'play'];

// Animations are CSS-only and reuse the existing illustrations. The client maps these names to classes.
export const ANIMATIONS = ['breathe', 'bounce', 'wave', 'sleep', 'celebrate'];

// Situations, in the order they are checked. The first one that applies is used.
const SITUATIONS = ['returning', 'rest', 'complete', 'gentle', 'progress', 'morning', 'evening', 'start'];

const SITUATION_MOOD = {
  returning: { mood: 'welcome', animation: 'wave' },
  rest: { mood: 'rested', animation: 'sleep' },
  complete: { mood: 'celebrate', animation: 'celebrate' },
  gentle: { mood: 'calm', animation: 'breathe' },
  progress: { mood: 'cheer', animation: 'bounce' },
  morning: { mood: 'bright', animation: 'wave' },
  evening: { mood: 'calm', animation: 'breathe' },
  start: { mood: 'calm', animation: 'breathe' }
};

// Placeholders: {name} the companion, {cat} the habit area in words, {left} habits still open.
const LINES = {
  wellness: {
    returning: ['Welcome back. {name} is glad to see you. A small healthy step is plenty.', 'Good to see you again. Let us start the routine gently today.', 'Back on track starts with one easy habit. {name} is ready when you are.'],
    rest: ['Rest counts as part of a healthy routine. {name} is taking it easy too.', 'A rest day is good for you. Nothing to chase today.'],
    complete: ['Your routine is complete. {name} is so proud of your healthy day!', 'Every healthy habit done. {name} is doing a happy little dance.', 'That is a full, healthy day. Well done, you looked after yourself.'],
    gentle: ['Gentle mode is a healthy choice too. Pick the small step that feels right.', 'Keep it light today. {name} is glad you are looking after yourself.', 'Doing less can still be looking after yourself. {name} thinks that is wise.'],
    progress: ['{cat} are coming along nicely. {left} still to go, one step at a time.', 'Lovely routine so far. {name} is glowing a little.', 'You are building something healthy. Keep the rhythm going.'],
    morning: ['Good morning! A healthy start sets up the whole day. {name} is ready.', 'Morning routine time. {name} has some water ready for you.', 'A fresh day for your routine. Let us begin with {cat}.'],
    evening: ['Winding down? A healthy evening habit finishes the day well.', 'Evening check-in. {name} is cheering you on as the day ends.', 'Before bed, one more healthy habit if you can. {name} will wait.'],
    start: ['Ready for a healthy day? {name} is ready when you are.', 'Your routine is waiting. Tap one habit to start.', 'A healthy day begins with one small habit. {name} believes in you.']
  },
  mindfulness: {
    returning: ['It is good to see you. No need to catch up, just notice where you are.', 'Welcome back. {name} will sit quietly with you while you settle in.', 'Time away is fine. Let us come back to yourself, slowly.'],
    rest: ['A still day is part of the practice. {name} is resting beside you.', 'Rest is care too. Nothing needs doing right now.'],
    complete: ['You took care of yourself today. {name} is content and calm.', 'Everything done with attention. {name} feels peaceful.', 'A full day with some kindness in it. Breathe that in.'],
    gentle: ['Take a slow breath. A little self-care counts.', 'Gentle is a kind way to be. {name} is staying close.', 'Choose one small thing that feels kind. That is enough.'],
    progress: ['Notice how that felt. {left} more when you are ready.', 'You are looking after yourself one step at a time. {name} is at ease.', 'A quiet bit of progress. Keep it soft and steady.'],
    morning: ['Good morning. Begin slowly, with one thing that cares for you.', 'A calm start. {name} is breathing with you.', 'Let the morning arrive gently. Then pick your first habit.'],
    evening: ['The day is settling. A kind habit now will close it well.', 'Evening stillness. {name} is curled up, waiting for you to rest.', 'Let the day soften. Notice what you did for yourself.'],
    start: ['Take a breath before you begin. {name} is here.', 'Your day can start with one gentle habit. No rush.', 'A quiet morning is a good place to start. {name} is ready.']
  },
  movement: {
    returning: ['You are back! {name} has been waiting by the door. Let us move again!', 'Welcome back, champion! One habit gets the wagging started.', 'Hooray, you are here! Start small and build your energy.'],
    rest: ['A rest day means {name} can flop over and nap. Great job resting!', 'Rest is part of the game. Recharge, champion.'],
    complete: ['You did it all! {name} is bouncing with joy!', 'Every habit done! Let us celebrate with a big happy wiggle.', 'Amazing day! {name} is doing zoomies of pride.'],
    gentle: ['Even a short walk counts. {name} is cheering for small wins.', 'A slower pace is still a pace. Keep moving at your speed.', 'Easy does it today. {name} will go for a gentle stroll with you.'],
    progress: ['Look at you go! {left} to go, let us get moving.', 'Nice energy! {cat} are getting the wag going.', 'Keep it up! {name} is bouncing with every tick.'],
    morning: ['Morning! Ready to move? {name} is already wagging.', 'Rise and shine! Let us start with {cat}.', 'The day is young and so is your energy. Let us go!'],
    evening: ['A last tick before the day ends? {name} is still bouncing for you.', 'Evening stretch time. {name} will cheer one more habit.', 'You are almost there, champion. One more gets you the win.'],
    start: ['Ready to go? {name} is waiting at the start line!', 'Let us get started! Tap a habit and see the wag begin.', 'Your day is a race you can win one step at a time. {name} is ready.']
  },
  encouragement: {
    returning: ['Welcome back. There is no wrong time to return, and {name} is glad you did.', 'Coming back is the hard part, and you did it. {name} sends a warm hello.', 'Good to see you. Nothing to make up for, just a fresh start.'],
    rest: ['A quiet day to rest is a good choice. {name} is cheering you on from here.', 'Rest days help growth. {name} thinks you earned this.'],
    complete: ['You finished your day steadily. {name} is quietly proud of you.', 'All done. Be kind to yourself and enjoy it.', 'Every habit ticked. That was calm, steady work.'],
    gentle: ['Some days are gentler, and that is alright. {name} is here.', 'One small thing still counts. {name} believes you can manage it.', 'You are doing enough. {name} is calm about it.'],
    progress: ['Steady progress. {left} more when you are ready.', 'You are doing well. {name} is quietly cheering.', 'Keep going at your own pace. Each tick matters.'],
    morning: ['Good morning. Take it one habit at a time. {name} is here.', 'A gentle start is a good start. Shall we begin with {cat}?', 'Morning. {name} is glad to see you.'],
    evening: ['Evening. You can finish with one small habit or none at all. {name} is fine either way.', 'The day is winding down. Be proud of what you managed.', 'A calm close. {name} is glad you showed up today.'],
    start: ['Hello, friend. {name} is happy you are here.', 'Take your time. One habit is enough to begin.', 'Whenever you are ready, {name} will be right here.']
  },
  focus: {
    returning: ['Welcome back. Let us pick up the thread. {name} has the notes ready.', 'A fresh start is a good place to learn. What is first?', 'Good to see you again. We can rebuild the routine one piece at a time.'],
    rest: ['Rest supports learning, too. {name} has put the notebook away.', 'A planned rest day. Your mind gets to recharge.'],
    complete: ['A complete set. {name} has written the day down neatly.', 'Everything is ticked. The results are in and they look good.', 'Good work. {name} is filing this one under progress.'],
    gentle: ['One clear step is enough. {name} is quietly taking notes.', 'Simplify for today. A small step still moves things forward.', 'Keep the focus small. {name} is calm about it.'],
    progress: ['Good progress. {left} left on the list, {name} is keeping count.', 'You are steadily learning the routine. Keep it going.', 'Nice. {cat} are moving along the way they should.'],
    morning: ['Morning. Let us start with the first item on your list.', 'A clear mind starts the day. {name} has the plan ready.', 'A new day to practise. Begin with {cat}.'],
    evening: ['Before you finish, tick off whatever you can. {name} is keeping the record.', 'End of day. A quick review helps tomorrow go well.', 'The notes are almost complete. One more item?'],
    start: ['Ready to learn something new today? {name} has the plan.', 'Start with one habit and build from there.', 'Your list is open. {name} is curious what you will do first.']
  },
  accountability: {
    returning: ['Welcome back. Let us make a simple plan for today and check in on it.', 'You are back. Pick one habit for today and we will track it together.', 'Good to see you. Start with the first item and {name} will keep the list.'],
    rest: ['A planned rest day is part of the plan. {name} has it on the schedule.', 'Rest is scheduled and counted. Nothing to chase.'],
    complete: ['Plan complete. Every habit checked off for today.', 'All items done. {name} has logged a full day.', 'Target met. Well executed.'],
    gentle: ['Gentle mode is still part of the plan. Pick one item and make it count.', 'Reduced scope for today. {name} has noted it on the list.', 'A smaller plan still counts. Let us keep to it.'],
    progress: ['{left} left on the list. Keep going, {name} is checking in.', 'Good pace. {cat} are on schedule.', 'Steady progress against the plan. Keep the rhythm.'],
    morning: ['Morning check-in. Let us review today\'s plan and start with the first item.', 'Plan for today: pick your first habit and begin.', 'New day, same plan. {name} is ready to track it.'],
    evening: ['Evening check-in. Review what is left and close out the day.', 'The day is nearly over. {name} is ready to log the final items.', 'Last check of the day. What is still open?'],
    start: ['Ready to start? Pick the first item on your plan.', 'Your plan is ready. {name} will keep the record.', 'Begin with one habit and check it off.']
  }
};

// Reactions to taps, petting and play. Each personality has its own voice.
const REACTIONS = {
  wellness: {
    tap: ['Stretch time! Thanks for checking in.', 'Little hop for a healthy day!'],
    pet: ['Mmm, that feels nice. Healthy and happy.', 'Gentle pets make a good routine.'],
    play: ['Let us move a little! Good for you.', 'A quick game, then back to healthy habits.']
  },
  mindfulness: {
    tap: ['Hello. Take a breath with me.', 'I am here. Just noticing you.'],
    pet: ['That is calming. Thank you.', 'Slow, soft and easy. I like this.'],
    play: ['A quiet little game. Lovely.', 'Playing slowly is still playing.']
  },
  movement: {
    tap: ['Woof! Hello, hello!', 'Yes! You found me!'],
    pet: ['Tail wagging, happy wiggles!', 'Best pets ever! Again?'],
    play: ['Fetch! Let us go, champion!', 'Zoomies! That was fun!']
  },
  encouragement: {
    tap: ['Hello, friend. You are doing fine.', 'Glad you stopped by.'],
    pet: ['That is kind. Thank you for the company.', 'Warm and calm. Nice.'],
    play: ['A little game is a good break.', 'Play is good for the spirit, too.']
  },
  focus: {
    tap: ['Hello! Did you see the new item?', 'Noted. Good to see you.'],
    pet: ['Cozy and focused. Back to the notes soon.', 'Thank you. That helped me think.'],
    play: ['A quick puzzle. Solved it!', 'Learning can be fun. Let us try again.']
  },
  accountability: {
    tap: ['Checking in. What is next on the list?', 'Present and accounted for.'],
    pet: ['Thanks. Now let us look at the plan.', 'Good. Back to the list.'],
    play: ['A short game, then the plan continues.', 'Quick break logged. Back to work.']
  }
};

// Stable hash of a string, so the same inputs always choose the same line.
function hash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function pick(list, seed) {
  return list[hash(seed) % list.length];
}

function fill(template, values) {
  return template.replace(/\{(\w+)\}/g, (match, key) => (key in values ? String(values[key]) : match));
}

const CATEGORY_PHRASE = {
  general: 'your habits', health: 'your health habits', fitness: 'your movement habits', mind: 'your mind habits',
  learning: 'your learning habits', home: 'your home routine', money: 'your money habits', social: 'your social habits',
  digital: 'your digital habits'
};

export function personalityOf(kind) {
  return PETS.find((pet) => pet.kind === kind) ?? null;
}

// Works out which situation applies. Exported so the rules can be tested directly.
export function situationFor({ daysAway = null, restToday = false, done = 0, total = 0, gentle = false, hour = 12 }) {
  if (daysAway !== null && daysAway >= 3) return 'returning';
  if (restToday) return 'rest';
  if (total > 0 && done >= total) return 'complete';
  if (gentle) return 'gentle';
  if (done > 0) return 'progress';
  if (hour < 12) return 'morning';
  if (hour >= 18) return 'evening';
  return 'start';
}

// The message a companion shows. All inputs are plain values, so the function is pure and easy to test.
export function companionMessage({
  kind, name, day = '', hour = 12, done = 0, total = 0, gentle = false, category = null,
  daysAway = null, restToday = false, restSoon = false, seed = 0
}) {
  const personality = personalityOf(kind)?.personality ?? 'wellness';
  const situation = situationFor({ daysAway, restToday: restToday || (restSoon && done === 0), done, total, gentle, hour });
  const lines = LINES[personality][situation];
  const left = Math.max(0, total - done);
  const cat = CATEGORY_PHRASE[category] ?? 'your habits';
  const template = pick(lines, `${kind}|${day}|${situation}|${done}|${total}|${seed}`);
  return {
    text: fill(template, { name, cat, left: left === 1 ? '1 habit' : `${left} habits` }),
    situation,
    ...SITUATION_MOOD[situation]
  };
}

// The reaction to a tap, pet or play. The line changes with the number of times the companion has been touched.
export function reactionFor({ kind, name, interaction, count = 0 }) {
  const personality = personalityOf(kind)?.personality ?? 'wellness';
  const list = REACTIONS[personality][interaction];
  const animation = { tap: 'bounce', pet: 'celebrate', play: 'bounce' }[interaction];
  return { text: fill(list[count % list.length], { name }), animation };
}

// Names: 1 to 20 characters of letters, numbers, emoji, spaces and a little punctuation. No markup.
const NAME_PATTERN = /^[\p{L}\p{N}\p{Extended_Pictographic}\p{M}][\p{L}\p{N}\p{Extended_Pictographic}\p{M} '.\-]*$/u;

export function checkName(raw) {
  if (typeof raw !== 'string') return { ok: false, error: 'Give your companion a name.' };
  const name = raw.replace(/\s+/g, ' ').trim();
  if (name.length === 0) return { ok: false, error: 'Give your companion a name.' };
  if ([...name].length > MAX_NAME) return { ok: false, error: `Keep the name to ${MAX_NAME} characters or fewer.` };
  if (!NAME_PATTERN.test(name)) return { ok: false, error: 'Names can use letters, numbers, emoji, spaces and simple punctuation.' };
  return { ok: true, name };
}
