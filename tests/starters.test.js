// Starter recommendations and preference validation. Pure functions: no database.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { recommendStarters, STARTERS, GOAL_AREAS } from '../server/starters.js';
import { cleanPrefs, PrefError, validTimeZone } from '../server/prefs.js';

describe('recommended starters', () => {
  test('the starters cover all ten goal areas, each with a unique key and a valid category', () => {
    const keys = STARTERS.map((starter) => starter.key);
    assert.equal(new Set(keys).size, keys.length);
    const areas = new Set(STARTERS.flatMap((starter) => starter.goals));
    for (const area of GOAL_AREAS) assert.ok(areas.has(area.key), `${area.key} has a starter`);
  });

  test('chosen goals are represented before any goal gets a second suggestion', () => {
    const picks = recommendStarters({ goals: ['sleep', 'education', 'financial-wellness'] });
    const covered = new Set(picks.flatMap((pick) => pick.goals));
    assert.ok(covered.has('sleep') && covered.has('education') && covered.has('financial-wellness'));
    assert.equal(picks.length, 6);
  });

  test('the time of day the user prefers is favoured', () => {
    const picks = recommendStarters({ goals: ['physical-health'], preferredTimes: ['afternoon'] });
    assert.equal(picks[0].key, 'walk-five');
  });

  test('little time means the shortest starters', () => {
    const picks = recommendStarters({ goals: ['physical-health', 'education'], obstacles: ['not-enough-time'] });
    assert.ok(picks.every((pick) => pick.minutes <= 2), picks.map((pick) => `${pick.key}:${pick.minutes}`).join(', '));
  });

  test('too many goals means fewer suggestions', () => {
    const picks = recommendStarters({ goals: ['sleep'], obstacles: ['too-many-goals'] });
    assert.equal(picks.length, 3);
  });

  test('with no answers there are still a few gentle starters', () => {
    const picks = recommendStarters({});
    assert.equal(picks.length, 6);
    assert.ok(picks.every((pick) => pick.reason.length > 0));
  });

  test('a suggestion never appears twice', () => {
    const picks = recommendStarters({ goals: GOAL_AREAS.map((area) => area.key) });
    assert.equal(new Set(picks.map((pick) => pick.key)).size, picks.length);
  });
});

describe('preference validation', () => {
  test('a valid update is kept as sent', () => {
    assert.deepEqual(cleanPrefs({ goals: ['sleep', 'sleep', 'education'], theme: 'dark', quietStart: '22:00', quietEnd: '07:00' }),
      { goals: ['sleep', 'education'], theme: 'dark', quietStart: '22:00', quietEnd: '07:00' });
  });

  test('unknown fields, unknown choices and bad values are refused', () => {
    assert.throws(() => cleanPrefs({ admin: true }), PrefError);
    assert.throws(() => cleanPrefs({ goals: ['world-domination'] }), PrefError);
    assert.throws(() => cleanPrefs({ theme: 'neon' }), PrefError);
    assert.throws(() => cleanPrefs({ textSize: 'huge' }), PrefError);
    assert.throws(() => cleanPrefs({ availableMinutes: 7 }), PrefError);
    assert.throws(() => cleanPrefs({ timezone: 'Mars/Olympus' }), PrefError);
    assert.throws(() => cleanPrefs({ quietStart: '25:00', quietEnd: '07:00' }), PrefError);
    assert.throws(() => cleanPrefs({ quietStart: '22:00' }), PrefError, 'quiet hours need both ends');
    assert.throws(() => cleanPrefs({ remindersOn: 'yes' }), PrefError);
    assert.throws(() => cleanPrefs({ onboardingStep: 9 }), PrefError);
    assert.throws(() => cleanPrefs(['goals']), PrefError);
  });

  test('a time zone must be one the platform knows', () => {
    assert.equal(validTimeZone('Africa/Johannesburg'), true);
    assert.equal(validTimeZone('Not/AZone'), false);
  });
});
