// Level thresholds and growth stages. Pure functions: no database.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { levelStart, levelInfo, stageFor, GROWTH_STAGES, LEVELS, RULES } from '../server/rewards.js';

describe('level thresholds', () => {
  test('each level takes one more step than the last, from a base of 40 XP', () => {
    assert.equal(levelStart(1), 0);
    assert.equal(levelStart(2), 40);
    assert.equal(levelStart(3), 120);
    assert.equal(levelStart(5), 400);
    assert.equal(levelStart(10), 1800);
    assert.equal(levelStart(30), 17400);
  });

  test('levelInfo places a total on the right level and shows progress into it', () => {
    assert.equal(levelInfo(0).level, 1);
    assert.equal(levelInfo(39).level, 1);
    assert.equal(levelInfo(39).percent, 97);
    const second = levelInfo(40);
    assert.equal(second.level, 2);
    assert.equal(second.intoLevel, 0);
    assert.equal(second.toNext, 80);
    assert.equal(second.nextLevelXp, 120);
    assert.equal(levelInfo(100).intoLevel, 60);
    assert.equal(levelInfo(100).percent, 75);
  });

  test('the top level stops growing, and reports full progress', () => {
    const top = levelInfo(10 ** 9);
    assert.equal(top.level, LEVELS.max);
    assert.equal(top.nextLevelXp, null);
    assert.equal(top.percent, 100);
    assert.equal(top.stage.name, 'Champion Companion');
  });

  test('totals never go negative or fractional', () => {
    assert.equal(levelInfo(-50).xp, 0);
    assert.equal(levelInfo(12.9).xp, 12);
  });
});

describe('growth stages', () => {
  test('the names change at levels 1, 5, 10, 20 and 30', () => {
    assert.deepEqual(GROWTH_STAGES.map((stage) => [stage.from, stage.name]), [
      [1, 'Little Sprout'], [5, 'Explorer'], [10, 'Blossom'], [20, 'Flourishing Friend'], [30, 'Champion Companion']
    ]);
    assert.equal(stageFor(1).name, 'Little Sprout');
    assert.equal(stageFor(4).name, 'Little Sprout');
    assert.equal(stageFor(5).name, 'Explorer');
    assert.equal(stageFor(9).name, 'Explorer');
    assert.equal(stageFor(10).name, 'Blossom');
    assert.equal(stageFor(19).name, 'Blossom');
    assert.equal(stageFor(20).name, 'Flourishing Friend');
    assert.equal(stageFor(29).name, 'Flourishing Friend');
    assert.equal(stageFor(30).name, 'Champion Companion');
  });

  test('each stage has an index the client can style', () => {
    assert.deepEqual([1, 5, 10, 20, 30].map((level) => stageFor(level).index), [0, 1, 2, 3, 4]);
  });
});

describe('the rules', () => {
  test('the amounts match the brief', () => {
    assert.equal(RULES.standard, 10);
    assert.equal(RULES.gentle, 5);
    assert.equal(RULES.weeklyTarget, 50);
    assert.equal(RULES.comeback, 15);
    assert.equal(RULES.milestone, 100);
  });
});
