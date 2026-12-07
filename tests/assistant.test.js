// The Flourish helper's rules: reading a request, choosing habits and activities, never suggesting what is already
// on the list, safety wording, and no suggestions when a request gives nothing to work from.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { suggest, ACTIVITIES } from '../server/assistant.js';
import { EMOJIS } from '../server/catalog.js';
import { STARTERS } from '../server/starters.js';

describe('reading a request', () => {
  test('an empty request asks for more and suggests nothing', () => {
    const result = suggest({ message: '   ' });
    assert.deepEqual(result.suggestions, []);
    assert.match(result.reply, /Tell me/);
  });

  test('a request about sleep suggests sleep habits and a sleep activity', () => {
    const result = suggest({ message: 'I am so tired and cannot sleep', prefs: {} });
    assert.ok(result.suggestions.length > 0);
    assert.ok(result.suggestions.some((item) => item.kind === 'activity' && item.key === 'act-bed-routine'));
    assert.ok(result.suggestions.some((item) => item.kind === 'habit' && ['lights-out', 'screens-down'].includes(item.starterKey)));
    assert.match(result.reply, /sleep and energy/);
  });

  test('every suggestion carries what the checklist needs', () => {
    const result = suggest({ message: 'I feel overwhelmed and anxious', prefs: {} });
    for (const item of result.suggestions) {
      assert.equal(typeof item.name, 'string');
      assert.ok(item.name.length > 0 && item.name.length <= 50, 'names fit the habit name limit');
      assert.ok(['habit', 'activity'].includes(item.kind));
      assert.ok(Number.isInteger(item.minutes) && item.minutes > 0);
      assert.ok(['morning', 'afternoon', 'evening', 'anytime'].includes(item.timeOfDay));
      assert.equal(typeof item.reason, 'string');
    }
  });

  test('a request that matches nothing says so, and still offers general small steps', () => {
    const result = suggest({ message: 'xyzzy plugh', prefs: {} });
    assert.match(result.reply, /I did not catch a specific area/);
    assert.ok(result.suggestions.length > 0, 'general small steps still help');
  });

  test('the profile goals are used when the request names no area', () => {
    const result = suggest({ message: 'help', prefs: { goals: ['education'] } });
    assert.ok(result.suggestions.some((item) => item.starterKey === 'read-page' || item.starterKey === 'learn-word'));
  });
});

describe('what is never suggested', () => {
  test('habits already on the list are not offered again', () => {
    const first = suggest({ message: 'I need to sleep better', prefs: {} });
    const starters = first.suggestions.filter((item) => item.starterKey).map((item) => item.starterKey);
    const again = suggest({ message: 'I need to sleep better', prefs: {}, addedStarterKeys: starters });
    for (const key of starters) assert.ok(!again.suggestions.some((item) => item.starterKey === key));
  });

  test('an activity with the same name as an active habit is not offered', () => {
    const bed = ACTIVITIES.find((item) => item.key === 'act-bed-routine');
    const result = suggest({ message: 'I cannot sleep', prefs: {}, activeNames: [bed.name] });
    assert.ok(!result.suggestions.some((item) => item.key === 'act-bed-routine'));
  });

  test('a request that signals risk to safety gets no tasks and a way to reach people', () => {
    const result = suggest({ message: 'I want to hurt myself', prefs: {} });
    assert.deepEqual(result.suggestions, []);
    assert.match(result.reply, /emergency|crisis|trust/);
  });

  test('a long request is limited, so the reply stays bounded', () => {
    const result = suggest({ message: 'sleep '.repeat(400), prefs: {} });
    assert.ok(result.suggestions.length <= 7);
  });
});

describe('the icons offered', () => {
  test('every activity and starter uses an icon the app accepts', () => {
    for (const item of [...ACTIVITIES, ...STARTERS]) assert.ok(EMOJIS.includes(item.emoji), `${item.name}: ${item.emoji}`);
  });
});

describe('the activity list', () => {
  test('activities have unique keys and fit the name limit', () => {
    const keys = new Set(ACTIVITIES.map((item) => item.key));
    assert.equal(keys.size, ACTIVITIES.length);
    for (const item of ACTIVITIES) assert.ok(item.name.length <= 50, item.name);
  });
});
