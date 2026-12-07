// Optional challenges: a fixed window (7, 14 or 30 days), a set of daily habits linked to it, and a target number of
// days. Progress counts only days a linked habit was actually due and done, so a rest day or a pause never counts
// against anyone. The target is capped at the number of scheduled days the window really has, so a habit that is due
// only twice a week can still finish. Leaving has no penalty; an unfinished window simply ends.
import { db, transaction } from './db.js';
import { buildLog, completionEvents, doneOn, isEligible, isScheduled } from './stats.js';
import { addDays, diffDays } from './dates.js';
import { accountData } from './achievements.js';
import { grantCoins, grantXp, GameError } from './bloom.js';

export const CHALLENGES = Object.freeze([
  { key: 'hydration-7', emoji: '💧', title: 'Seven-day hydration', days: 7, target: 5, categories: ['health'], minCategories: 1,
    description: 'Look after your water intake on five of seven days.', requirement: 'A daily habit in Health, such as a water habit.', reward: { coins: 40, xp: 30 } },
  { key: 'reading-14', emoji: '📚', title: 'Fourteen-day reading', days: 14, target: 10, categories: ['learning'], minCategories: 1,
    description: 'Read on ten of fourteen days.', requirement: 'A daily habit in Learning.', reward: { coins: 60, xp: 40 } },
  { key: 'mindfulness-7', emoji: '🧘', title: 'Seven-day mindfulness', days: 7, target: 5, categories: ['mind'], minCategories: 1,
    description: 'Take a mindful moment on five of seven days.', requirement: 'A daily habit in Mind.', reward: { coins: 40, xp: 30 } },
  { key: 'self-care-7', emoji: '🌷', title: 'Self-care week', days: 7, target: 5, categories: ['mind', 'health'], minCategories: 1,
    description: 'Look after yourself on five of seven days.', requirement: 'A daily habit in Mind or Health.', reward: { coins: 40, xp: 30 } },
  { key: 'digital-detox-7', emoji: '📵', title: 'Digital detox', days: 7, target: 5, categories: ['digital'], minCategories: 1,
    description: 'Keep screens in check on five of seven days.', requirement: 'A daily habit in Digital.', reward: { coins: 40, xp: 30 } },
  { key: 'growth-30', emoji: '🌳', title: 'Thirty-day personal growth journey', days: 30, target: 20, categories: null, minCategories: 2,
    description: 'Keep growing on twenty of thirty days.', requirement: 'Daily habits in at least two different categories.', reward: { coins: 150, xp: 100 } }
]);

const BY_KEY = new Map(CHALLENGES.map((item) => [item.key, item]));

// The active daily habits that may be linked to a challenge.
export function fittingHabits(challenge, habits) {
  return habits.filter((habit) => habit.kind === 'habit' && !habit.archived_on
    && (challenge.categories === null || challenge.categories.includes(habit.category)));
}

// Days in the window on which at least one linked habit is due. Rest days and pauses are not due.
export function scheduledDays(linked, joinedOn, endsOn, rest) {
  let count = 0;
  for (let day = joinedOn; day <= endsOn; day = addDays(day, 1)) {
    if (linked.some((habit) => isEligible(habit, day, rest) && isScheduled(habit, day))) count += 1;
  }
  return count;
}

// Can this challenge be joined with these habits? Returns { eligible, reason }.
export function eligibility(challenge, habits, rest, today) {
  const fitting = fittingHabits(challenge, habits);
  const categories = new Set(fitting.map((habit) => habit.category));
  if (fitting.length === 0 || categories.size < challenge.minCategories) {
    return { eligible: false, reason: `You need ${challenge.minCategories > 1 ? 'daily habits in at least two categories' : challenge.requirement.charAt(0).toLowerCase() + challenge.requirement.slice(1)}` };
  }
  const endsOn = addDays(today, challenge.days - 1);
  if (scheduledDays(fitting, today, endsOn, rest) < challenge.target) {
    return { eligible: false, reason: 'Your schedule has too few scheduled days in the next window for this challenge.' };
  }
  return { eligible: true, reason: null };
}

// Progress for one participation. Pure: the same history always gives the same answer.
export function challengeProgress({ challenge, joinedOn, endsOn, linked, log, rest, today }) {
  let opportunities = 0;
  let done = 0;
  for (let day = joinedOn; day <= endsOn; day = addDays(day, 1)) {
    const due = linked.filter((habit) => isEligible(habit, day, rest) && isScheduled(habit, day));
    if (due.length === 0) continue;
    opportunities += 1;
    if (day <= today && due.some((habit) => doneOn(habit, log.get(habit.id), day, today))) done += 1;
  }
  const target = Math.min(challenge.target, opportunities);
  return { done, target, opportunities, completed: target > 0 && done >= target };
}

function participationsFor(userId) {
  return db.prepare('SELECT * FROM challenge_participations WHERE user_id = ? ORDER BY id DESC').all(userId);
}

// Pays out completed challenges and closes finished windows. Each completion pays once, guarded by the status change.
function settle(userId, today) {
  const data = accountData(userId, today);
  const log = buildLog(data.completions, data.progress);
  for (const row of participationsFor(userId).filter((item) => item.status === 'joined')) {
    const challenge = BY_KEY.get(row.challenge_key);
    if (!challenge) continue;
    const linked = data.habits.filter((habit) => JSON.parse(row.habit_ids).includes(habit.id));
    const progress = challengeProgress({ challenge, joinedOn: row.joined_on, endsOn: row.ends_on, linked, log, rest: data.rest, today });
    if (progress.completed) {
      const info = db.prepare(`UPDATE challenge_participations SET status = 'completed', completed_on = ? WHERE id = ? AND status = 'joined'`)
        .run(today, row.id);
      if (info.changes === 1) {
        grantCoins(userId, challenge.reward.coins, `Challenge: ${challenge.title}`, `challenge:${row.id}`);
        grantXp(userId, challenge.reward.xp, `Challenge: ${challenge.title}`, `challenge:${row.id}`);
      }
    } else if (today > row.ends_on) {
      // The window has passed without enough days. It closes quietly; nothing is taken away.
      db.prepare(`UPDATE challenge_participations SET status = 'left', left_on = ? WHERE id = ? AND status = 'joined'`).run(row.ends_on, row.id);
    }
  }
}

export function challengesView(userId, today) {
  return transaction(() => {
    settle(userId, today);
    const data = accountData(userId, today);
    const log = buildLog(data.completions, data.progress);
    const rows = participationsFor(userId);
    const habitNames = new Map(data.habits.map((habit) => [habit.id, habit.name]));
    const items = CHALLENGES.map((challenge) => {
      const current = rows.find((row) => row.challenge_key === challenge.key && row.status === 'joined');
      const finished = rows.find((row) => row.challenge_key === challenge.key && row.status === 'completed');
      const latest = rows.find((row) => row.challenge_key === challenge.key) ?? null;
      const shown = current ?? finished ?? latest;
      let participation = null;
      if (shown) {
        const ids = JSON.parse(shown.habit_ids);
        const linked = data.habits.filter((habit) => ids.includes(habit.id));
        const progress = challengeProgress({ challenge, joinedOn: shown.joined_on, endsOn: shown.ends_on, linked, log, rest: data.rest, today });
        participation = {
          id: shown.id,
          status: shown.status,
          joinedOn: shown.joined_on,
          endsOn: shown.ends_on,
          completedOn: shown.completed_on,
          leftOn: shown.left_on,
          daysLeft: shown.status === 'joined' ? Math.max(0, diffDays(today, shown.ends_on) + 1) : 0,
          habits: ids.map((id) => ({ id, name: habitNames.get(id) ?? 'A habit' })),
          progress: { done: progress.done, target: progress.target, opportunities: progress.opportunities }
        };
      }
      const check = eligibility(challenge, data.habits, data.rest, today);
      return {
        key: challenge.key, emoji: challenge.emoji, title: challenge.title, days: challenge.days, target: challenge.target,
        description: challenge.description, requirement: challenge.requirement, reward: challenge.reward,
        eligible: Boolean(current) || check.eligible, reason: current ? null : check.reason,
        participation
      };
    });
    return { challenges: items, joined: items.filter((item) => item.participation?.status === 'joined').length };
  });
}

export function joinChallenge(userId, key, habitIds, today, sharing = {}) {
  return transaction(() => {
    const challenge = BY_KEY.get(key);
    if (!challenge) throw new GameError(404, 'There is no challenge with that name.');
    const rows = participationsFor(userId);
    if (rows.some((row) => row.challenge_key === key && row.status === 'joined')) throw new GameError(409, 'You have already joined this challenge.');
    if (rows.some((row) => row.challenge_key === key && row.status === 'completed')) throw new GameError(409, 'You have already completed this challenge.');

    const data = accountData(userId, today);
    const fitting = fittingHabits(challenge, data.habits);
    let chosen = fitting;
    if (habitIds !== undefined && habitIds !== null) {
      if (!Array.isArray(habitIds)) throw new GameError(400, 'Choose habits from your list.');
      const ids = [...new Set(habitIds.map((id) => Number(id)))];
      const allowed = new Set(fitting.map((habit) => habit.id));
      if (ids.some((id) => !allowed.has(id))) throw new GameError(400, 'One of those habits does not fit this challenge.');
      chosen = fitting.filter((habit) => ids.includes(habit.id));
    }
    const check = chosen.length ? eligibility(challenge, chosen, data.rest, today) : { eligible: false, reason: 'Choose at least one habit for this challenge.' };
    if (!check.eligible) throw new GameError(409, check.reason);

    const endsOn = addDays(today, challenge.days - 1);
    const { shareProfile, displayName } = readSharing(sharing);
    db.prepare(`INSERT INTO challenge_participations (user_id, challenge_key, status, joined_on, ends_on, habit_ids, share_profile, display_name)
      VALUES (?, ?, 'joined', ?, ?, ?, ?, ?)`).run(userId, key, today, endsOn, JSON.stringify(chosen.map((habit) => habit.id)), shareProfile ? 1 : 0, displayName);
    return challengesView(userId, today);
  });
}

export function leaveChallenge(userId, key, today) {
  return transaction(() => {
    if (!BY_KEY.has(key)) throw new GameError(404, 'There is no challenge with that name.');
    const current = participationsFor(userId).find((row) => row.challenge_key === key && row.status === 'joined');
    if (!current) throw new GameError(409, 'You are not taking part in this challenge.');
    db.prepare(`UPDATE challenge_participations SET status = 'left', left_on = ? WHERE id = ? AND user_id = ? AND status = 'joined'`)
      .run(today, current.id, userId);
    return challengesView(userId, today);
  });
}


// ---------- Connecting with others on the same challenge (optional) ----------
// Sharing is per challenge and off unless the person turns it on. Others see only the name the person chose, and
// progress as a count of days. Encouragement is a short preset list, never free text, sent at most once a day to each person.

export const CHEERS = Object.freeze({
  'keep-going': 'Keep going, you are doing great.',
  proud: 'I am proud of your steady effort.',
  'rest-ok': 'Rest days count too. Look after yourself.',
  'with-you': 'Cheering you on from here.'
});

// A first name or nickname only. No contact details, links or symbols that look like them.
export function cleanDisplayName(value) {
  const name = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  if (name.length < 1 || name.length > 20) throw new GameError(400, 'Choose a name of 1 to 20 characters to show others.');
  if (/[@<>/\\]|https?:|www\./i.test(name)) throw new GameError(400, 'Use a first name or nickname. Leave out contact details, links and symbols such as @.');
  return name;
}

function readSharing(sharing) {
  if (sharing.shareProfile === undefined || sharing.shareProfile === null || sharing.shareProfile === false) {
    return { shareProfile: false, displayName: null };
  }
  if (sharing.shareProfile !== true) throw new GameError(400, 'Sharing is either on or off.');
  return { shareProfile: true, displayName: cleanDisplayName(sharing.displayName) };
}

function currentJoined(userId, key) {
  return db.prepare(`SELECT * FROM challenge_participations WHERE user_id = ? AND challenge_key = ? AND status = 'joined'`).get(userId, key) ?? null;
}

export function communityView(userId, key, today) {
  if (!BY_KEY.has(key)) throw new GameError(404, 'There is no challenge with that name.');
  return transaction(() => {
    settle(userId, today);
    const mine = currentJoined(userId, key);
    const options = Object.entries(CHEERS).map(([cheerKey, text]) => ({ key: cheerKey, text }));
    if (!mine) return { joined: false, sharing: false, displayName: null, participants: [], cheers: [], sentToday: [], options };
    if (!mine.share_profile) return { joined: true, sharing: false, displayName: null, participants: [], cheers: [], sentToday: [], options };

    const challenge = BY_KEY.get(key);
    const rows = db.prepare(`SELECT * FROM challenge_participations WHERE challenge_key = ? AND status = 'joined' AND share_profile = 1 ORDER BY joined_on, id`).all(key);
    const participants = rows.map((row) => {
      const data = accountData(row.user_id, today);
      const log = buildLog(data.completions, data.progress);
      const ids = JSON.parse(row.habit_ids);
      const linked = data.habits.filter((habit) => ids.includes(habit.id));
      const progress = challengeProgress({ challenge, joinedOn: row.joined_on, endsOn: row.ends_on, linked, log, rest: data.rest, today });
      return {
        id: row.id, name: row.display_name, you: row.user_id === userId,
        done: progress.done, target: progress.target, daysLeft: Math.max(0, diffDays(today, row.ends_on) + 1)
      };
    });
    const cheers = db.prepare(`SELECT cheer_key, from_name, sent_on FROM challenge_cheers
      WHERE to_participation_id = ? AND sent_on >= ? ORDER BY id DESC LIMIT 10`).all(mine.id, addDays(today, -13))
      .map((row) => ({ key: row.cheer_key, text: CHEERS[row.cheer_key], fromName: row.from_name, sentOn: row.sent_on }));
    const sentToday = db.prepare(`SELECT to_participation_id FROM challenge_cheers WHERE user_id = ? AND challenge_key = ? AND sent_on = ?`)
      .all(userId, key, today).map((row) => row.to_participation_id);
    return { joined: true, sharing: true, displayName: mine.display_name, participants, cheers, sentToday, options };
  });
}

export function setSharing(userId, key, body, today) {
  return transaction(() => {
    const mine = currentJoined(userId, key);
    if (!mine) throw new GameError(409, 'You are not taking part in this challenge.');
    const { shareProfile, displayName } = readSharing(body ?? {});
    db.prepare('UPDATE challenge_participations SET share_profile = ?, display_name = COALESCE(?, display_name) WHERE id = ? AND user_id = ?')
      .run(shareProfile ? 1 : 0, displayName, mine.id, userId);
    return communityView(userId, key, today);
  });
}

export function sendCheer(userId, key, participationId, cheerKey, today) {
  return transaction(() => {
    if (!BY_KEY.has(key)) throw new GameError(404, 'There is no challenge with that name.');
    if (!Object.prototype.hasOwnProperty.call(CHEERS, cheerKey)) throw new GameError(400, 'Choose one of the encouragements on the list.');
    const mine = currentJoined(userId, key);
    if (!mine || !mine.share_profile) throw new GameError(409, 'Turn on sharing for this challenge to send encouragement.');
    const target = db.prepare(`SELECT * FROM challenge_participations WHERE id = ? AND challenge_key = ? AND status = 'joined' AND share_profile = 1`)
      .get(Number(participationId), key);
    if (!target) throw new GameError(404, 'That person is not sharing their progress in this challenge.');
    if (target.user_id === userId) throw new GameError(400, 'You cannot send encouragement to yourself.');
    try {
      db.prepare(`INSERT INTO challenge_cheers (user_id, challenge_key, to_participation_id, cheer_key, sent_on, from_name)
        VALUES (?, ?, ?, ?, ?, ?)`).run(userId, key, target.id, cheerKey, today, mine.display_name);
    } catch (error) {
      if (String(error.message).includes('UNIQUE')) throw new GameError(409, 'You have already sent them encouragement today.');
      throw error;
    }
    return communityView(userId, key, today);
  });
}
