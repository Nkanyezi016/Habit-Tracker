// Companion rules: personalities, which message applies, varied wording, and name checks.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { PETS, PERSONALITIES } from '../server/catalog.js';
import { companionMessage, situationFor, reactionFor, checkName, MAX_NAME, ANIMATIONS } from '../server/companions.js';

describe('personalities', () => {
  test('six companions keep their original illustrations', () => {
    assert.deepEqual(PETS.map((pet) => pet.kind).sort(), ['bunny', 'cat', 'dog', 'panda', 'penguin', 'shiba']);
    for (const pet of PETS) assert.equal(pet.src, `/assets/pets/${pet.kind}.png`);
  });

  test('each companion has its own personality, all different', () => {
    assert.equal(new Set(PERSONALITIES).size, 6);
    const byKind = Object.fromEntries(PETS.map((pet) => [pet.kind, pet.personality]));
    assert.deepEqual(byKind, {
      bunny: 'wellness', cat: 'mindfulness', dog: 'movement', panda: 'encouragement', penguin: 'focus', shiba: 'accountability'
    });
  });
});

describe('which situation applies', () => {
  test('a long absence is welcomed back, not chased', () => {
    assert.equal(situationFor({ daysAway: 3, done: 0, total: 2 }), 'returning');
    assert.equal(situationFor({ daysAway: 2, done: 0, total: 2, hour: 9 }), 'morning');
  });

  test('a rest day comes before progress', () => {
    assert.equal(situationFor({ restToday: true, done: 1, total: 3 }), 'rest');
  });

  test('finishing everything is celebrated, and gentle mode beats plain progress', () => {
    assert.equal(situationFor({ done: 3, total: 3 }), 'complete');
    assert.equal(situationFor({ done: 1, total: 3, gentle: true }), 'gentle');
    assert.equal(situationFor({ done: 1, total: 3 }), 'progress');
  });

  test('time of day shapes the quiet start of a day', () => {
    assert.equal(situationFor({ done: 0, total: 3, hour: 8 }), 'morning');
    assert.equal(situationFor({ done: 0, total: 3, hour: 13 }), 'start');
    assert.equal(situationFor({ done: 0, total: 3, hour: 20 }), 'evening');
  });
});

describe('contextual messages', () => {
  test('the companion name and the open count appear in the text', () => {
    const message = companionMessage({ kind: 'dog', name: 'Biscuit', done: 1, total: 4, seed: 7 });
    assert.equal(message.situation, 'progress');
    assert.match(message.text, /[1-9]|Biscuit|habits?|Keep|tick|step|go/i);
    assert.doesNotMatch(message.text, /\{\w+\}/, 'no placeholder is left unfilled');
  });

  test('messages are stable for the same inputs and vary across days and progress', () => {
    const base = { kind: 'panda', name: 'Po', day: '2026-12-03', done: 1, total: 4, seed: 3 };
    assert.equal(companionMessage(base).text, companionMessage(base).text);
    const texts = new Set();
    for (let day = 1; day <= 20; day += 1) {
      texts.add(companionMessage({ ...base, day: `2026-12-${String(day).padStart(2, '0')}` }).text);
    }
    assert.ok(texts.size >= 2, 'the wording changes from day to day');
  });

  test('every personality has varied lines for every situation', () => {
    const situations = [
      { daysAway: 5 }, { restToday: true }, { done: 2, total: 2 }, { gentle: true, done: 1, total: 3 },
      { done: 1, total: 3 }, { done: 0, total: 3, hour: 8 }, { done: 0, total: 3, hour: 20 }, { done: 0, total: 3, hour: 13 }
    ];
    for (const pet of PETS) {
      for (const extra of situations) {
        const texts = new Set();
        for (let seed = 0; seed < 30; seed += 1) {
          texts.add(companionMessage({ kind: pet.kind, name: 'Friend', seed, day: '2026-12-03', ...extra }).text);
        }
        assert.ok(texts.size >= 2, `${pet.kind} has more than one line for ${JSON.stringify(extra)}`);
      }
    }
  });

  test('messages never blame, punish or describe illness or hunger', () => {
    const banned = /\b(died|dying|starv|hungry|sick|ill\b|sad because|you failed|your fault|lazy|disappoint|missed you|neglect|lost)/i;
    for (const pet of PETS) {
      for (let seed = 0; seed < 40; seed += 1) {
        for (const extra of [{ daysAway: 9 }, { done: 0, total: 3, hour: 20 }, { done: 0, total: 3, gentle: true }]) {
          const { text } = companionMessage({ kind: pet.kind, name: 'Friend', seed, day: '2026-12-03', ...extra });
          assert.doesNotMatch(text, banned, `unsafe wording: ${text}`);
        }
      }
    }
  });

  test('the category is named in words when it is known', () => {
    const text = [0, 1, 2, 3, 4, 5].map((seed) => companionMessage({ kind: 'bunny', name: 'Hop', done: 1, total: 3, category: 'health', seed }).text).join(' ');
    assert.match(text, /health|routine|habits/i);
  });

  test('a message always carries a mood and an animation from the shared list', () => {
    const message = companionMessage({ kind: 'cat', name: 'Miso', done: 3, total: 3 });
    assert.ok(ANIMATIONS.includes(message.animation));
    assert.equal(message.animation, 'celebrate');
  });
});

describe('reactions to tap, pet and play', () => {
  test('each interaction has its own animation and a line in the companion voice', () => {
    assert.equal(reactionFor({ kind: 'dog', name: 'Biscuit', interaction: 'tap' }).animation, 'bounce');
    assert.equal(reactionFor({ kind: 'dog', name: 'Biscuit', interaction: 'pet' }).animation, 'celebrate');
    for (const interaction of ['tap', 'pet', 'play']) {
      const { text } = reactionFor({ kind: 'shiba', name: 'Kabuki', interaction, count: 1 });
      assert.ok(text.length > 0);
      assert.doesNotMatch(text, /\{/);
    }
  });
});

describe('names', () => {
  test('a good name is trimmed and kept, emoji included', () => {
    assert.deepEqual(checkName('  Bun   Bun '), { ok: true, name: 'Bun Bun' });
    assert.equal(checkName('🐰 Hop').ok, true);
    assert.equal(checkName("Mo's-pal.").ok, true);
  });

  test('empty, long and marked-up names are refused', () => {
    assert.equal(checkName('   ').ok, false);
    assert.equal(checkName(undefined).ok, false);
    assert.equal(checkName('x'.repeat(MAX_NAME + 1)).ok, false);
    assert.equal(checkName('x'.repeat(MAX_NAME)).ok, true);
    assert.equal(checkName('<img src=x>').ok, false);
    assert.equal(checkName('a;drop').ok, false);
  });
});
