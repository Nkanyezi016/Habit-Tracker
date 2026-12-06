import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { minutesOf, inQuietHours, reminderAllowed } from '../server/quiet.js';

describe('quiet hours', () => {
  test('times are read as minutes from midnight, and bad times are refused', () => {
    assert.equal(minutesOf('00:00'), 0);
    assert.equal(minutesOf('07:30'), 450);
    assert.equal(minutesOf('23:59'), 1439);
    assert.equal(minutesOf('24:00'), null);
    assert.equal(minutesOf('7:30'), null);
    assert.equal(minutesOf(null), null);
  });

  test('a window within one day covers its start and not its end', () => {
    assert.equal(inQuietHours('13:00', '12:00', '14:00'), true);
    assert.equal(inQuietHours('12:00', '12:00', '14:00'), true);
    assert.equal(inQuietHours('14:00', '12:00', '14:00'), false);
    assert.equal(inQuietHours('11:59', '12:00', '14:00'), false);
  });

  test('a window that crosses midnight covers the late evening and the early morning', () => {
    assert.equal(inQuietHours('23:30', '22:00', '07:00'), true);
    assert.equal(inQuietHours('22:00', '22:00', '07:00'), true);
    assert.equal(inQuietHours('03:15', '22:00', '07:00'), true);
    assert.equal(inQuietHours('07:00', '22:00', '07:00'), false);
    assert.equal(inQuietHours('12:00', '22:00', '07:00'), false);
  });

  test('no window, or equal start and end, means reminders are never held back by quiet hours', () => {
    assert.equal(inQuietHours('03:00', null, null), false);
    assert.equal(inQuietHours('03:00', '22:00', null), false);
    assert.equal(inQuietHours('03:00', '08:00', '08:00'), false);
  });

  test('reminders stay off when the person has switched them off, whatever the time', () => {
    assert.equal(reminderAllowed({ remindersOn: false, quietStart: null, quietEnd: null }, '10:00'), false);
    assert.equal(reminderAllowed({ remindersOn: true, quietStart: '22:00', quietEnd: '07:00' }, '23:00'), false);
    assert.equal(reminderAllowed({ remindersOn: true, quietStart: '22:00', quietEnd: '07:00' }, '10:00'), true);
  });
});
