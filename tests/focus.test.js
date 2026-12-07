// Focus timing as pure arithmetic on timestamps, with a fake clock. A session's time is what the timestamps say,
// whatever the tab did in between, so these cases cover pauses, breaks, completion and the credit rule.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { timerAt, creditedSecondsAt, readFocusSettings } from '../server/focus.js';

const START = Date.parse('2026-12-03T09:00:00.000Z');
const at = (minutes) => START + minutes * 60_000;
const iso = (ms) => new Date(ms).toISOString();

// A running session: 25 minutes of focus, optional break, started at START with nothing banked.
function running({ focus = 25, breakMinutes = 0, banked = 0, segmentStart = START } = {}) {
  return {
    status: 'running', focus_seconds: focus * 60, break_seconds: breakMinutes * 60,
    accumulated_ms: banked * 60_000, segment_started_at: iso(segmentStart), started_at: iso(START)
  };
}
const paused = (over = {}) => ({ ...running(over), status: 'paused', segment_started_at: null });

describe('timer arithmetic', () => {
  test('a running session counts elapsed time from its start timestamp', () => {
    const t = timerAt(running(), at(10));
    assert.equal(t.elapsedMs, 10 * 60_000);
    assert.equal(t.focusRemainingMs, 15 * 60_000);
    assert.equal(t.phase, 'focus');
  });

  test('a long gap with no updates is still exact, because nothing counts ticks', () => {
    // A throttled or hidden tab may skip many seconds. The result depends only on the clock.
    assert.equal(timerAt(running(), at(24.5)).focusRemainingMs, 30_000);
    assert.equal(timerAt(running(), at(40)).focusRemainingMs, 0);
  });

  test('a paused session does not move while the clock runs on', () => {
    const session = paused({ banked: 7 });
    assert.equal(timerAt(session, at(3)).elapsedMs, 7 * 60_000);
    assert.equal(timerAt(session, at(300)).elapsedMs, 7 * 60_000);
  });

  test('resumed time adds to the time banked before the pause', () => {
    // Ran 7 minutes, paused, then resumed at minute 50 and ran 3 more minutes.
    const resumed = running({ banked: 7, segmentStart: at(50) });
    assert.equal(timerAt(resumed, at(53)).elapsedMs, 10 * 60_000);
    assert.equal(timerAt(resumed, at(53)).focusRemainingMs, 15 * 60_000);
  });

  test('a break starts when focus time runs out and is not counted as focus', () => {
    const session = running({ focus: 25, breakMinutes: 5 });
    assert.equal(timerAt(session, at(20)).phase, 'focus');
    assert.equal(timerAt(session, at(27)).phase, 'break');
    assert.equal(timerAt(session, at(27)).focusRemainingMs, 0);
    assert.equal(timerAt(session, at(27)).remainingMs, 3 * 60_000);
    assert.equal(creditedSecondsAt(session, at(27)), 25 * 60);
  });

  test('a session reaches done once focus and break have both passed, and says when', () => {
    const session = running({ focus: 25, breakMinutes: 5 });
    const done = timerAt(session, at(45));
    assert.equal(done.phase, 'done');
    assert.equal(done.remainingMs, 0);
    assert.equal(done.endsAtMs, at(30), 'the end is dated to when the timer ran out, not to the later check');
  });

  test('credit is the focus time only, rounded down to whole seconds', () => {
    assert.equal(creditedSecondsAt(running({ focus: 25 }), at(4) + 1500), 4 * 60 + 1);
    assert.equal(creditedSecondsAt(running({ focus: 25 }), at(60)), 25 * 60);
    assert.equal(creditedSecondsAt(paused({ banked: 0.5 }), at(60)), 30, 'time banked before a pause is kept');
  });

  test('negative clock steps never add time', () => {
    assert.equal(timerAt(running(), START - 60_000).elapsedMs, 0);
  });
});

describe('settings', () => {
  test('defaults are a 25 minute focus with no break and the study companion', () => {
    assert.deepEqual(readFocusSettings({}), { focusSeconds: 25 * 60, breakSeconds: 0, activity: 'study' });
  });

  test('custom durations and companion activities are accepted', () => {
    assert.deepEqual(readFocusSettings({ focusMinutes: 90, breakMinutes: 15, companionActivity: 'read' }),
      { focusSeconds: 90 * 60, breakSeconds: 15 * 60, activity: 'read' });
  });

  test('out of range and fractional values are refused', () => {
    for (const focusMinutes of [0, 241, 12.5, 'soon', -5]) {
      assert.throws(() => readFocusSettings({ focusMinutes }), /whole number/, `focusMinutes ${focusMinutes}`);
    }
    for (const breakMinutes of [-1, 61, 2.5]) {
      assert.throws(() => readFocusSettings({ breakMinutes }), /break/, `breakMinutes ${breakMinutes}`);
    }
  });

  test('only the fixed companion activities are accepted', () => {
    assert.throws(() => readFocusSettings({ companionActivity: 'dance' }), /study, sleep, read or relax/);
  });
});
