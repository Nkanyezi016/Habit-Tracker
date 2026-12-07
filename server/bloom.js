// Bloom Coins and the small shared helpers for rewards. Every reward is granted through grantCoins or grantXp with a
// reference key. The ledger refuses a second row with the same key for the same account, so a reward cannot be paid twice,
// even if a request is repeated or two requests race.
import { db } from './db.js';

// An error with an HTTP status. The routes turn it into a JSON response with that status.
export class GameError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Adds coins once. Returns true only when this call granted them.
export function grantCoins(userId, amount, reason, refKey) {
  if (!(amount > 0)) return false;
  const info = db.prepare('INSERT OR IGNORE INTO bloom_coins_ledger (user_id, delta, reason, ref_key) VALUES (?, ?, ?, ?)')
    .run(userId, amount, reason, refKey);
  return info.changes === 1;
}

export function coinBalance(userId) {
  return Number(db.prepare('SELECT COALESCE(SUM(delta), 0) AS n FROM bloom_coins_ledger WHERE user_id = ?').get(userId).n);
}

// The companion that receives account-level XP: the active one, or the first if none is marked active.
export function activePetId(userId) {
  const row = db.prepare('SELECT id FROM pets WHERE user_id = ? ORDER BY is_active DESC, id LIMIT 1').get(userId);
  return row ? row.id : null;
}

// Adds companion XP. Callers grant it only once per reference key, inside the same transaction as the unlock or completion.
export function grantXp(userId, amount, reason, refKey) {
  const petId = activePetId(userId);
  if (!petId || !(amount > 0)) return false;
  db.prepare('INSERT INTO xp_ledger (user_id, pet_id, ref_key, delta, reason) VALUES (?, ?, ?, ?, ?)')
    .run(userId, petId, refKey, amount, reason);
  return true;
}
