// Connecting with others on a challenge, over HTTP: sharing is optional and per challenge, a name is required to share,
// others see only that name and day counts, encouragement is preset and once a day, and leaving or stopping hides
// a person straight away.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, client, uniqueEmail } from './support.js';

const DAY = '2026-12-03';
const CHALLENGE = 'hydration-7';
let server;
before(async () => { server = await startServer(); });
after(async () => { await server?.stop(); });

async function person(label, { habit = true } = {}) {
  const c = client(server.base);
  const email = uniqueEmail(label.replace(/[^a-z]/gi, '') || 'user');
  const reg = await c.post('/api/auth/register', { name: label, email, password: 'a-good-pass' });
  assert.equal(reg.status, 201);
  await c.post('/api/onboarding/skip', {});
  if (habit) {
    const made = await c.post(`/api/habits?today=${DAY}`, { name: 'Drink water', emoji: '💧', kind: 'habit', category: 'health' });
    assert.ok([200, 201].includes(made.status), `habit ${made.status}`);
  }
  return { c, email, id: reg.body.user.id };
}

const join = (p, body) => p.c.post(`/api/challenges/${CHALLENGE}/join?today=${DAY}`, body);
const community = (p) => p.c.get(`/api/challenges/${CHALLENGE}/community?today=${DAY}`);

describe('optional sharing', () => {
  test('joining without sharing keeps you out of the community', async () => {
    const ann = await person('Ann Quiet');
    const res = await join(ann, { shareProfile: false });
    assert.equal(res.status, 200);
    const view = await community(ann);
    assert.equal(view.body.joined, true);
    assert.equal(view.body.sharing, false);
    assert.deepEqual(view.body.participants, []);
  });

  test('sharing needs a name, and a name cannot look like contact details', async () => {
    const bo = await person('Bo Name');
    assert.equal((await join(bo, { shareProfile: true })).status, 400, 'no name');
    assert.equal((await join(bo, { shareProfile: true, displayName: 'bo@example.com' })).status, 400, 'email');
    assert.equal((await join(bo, { shareProfile: true, displayName: 'x'.repeat(21) })).status, 400, 'too long');
    assert.equal((await join(bo, { shareProfile: 'yes' })).status, 400, 'not a yes or no');
    assert.equal((await join(bo, { shareProfile: true, displayName: 'Bo' })).status, 200);
  });

  test('a challenge can be shared on joining, and only the chosen name and day counts are visible', async () => {
    const cy = await person('Cy Private');
    await join(cy, { shareProfile: true, displayName: 'Cy' });
    const view = await community(cy);
    assert.equal(view.body.sharing, true);
    assert.equal(view.body.displayName, 'Cy');
    const text = JSON.stringify(view.body);
    assert.ok(!text.includes(cy.email), 'no email is shared');
    assert.ok(!text.includes('Drink water'), 'no habit names are shared');
    assert.ok(!text.includes('Cy Private'), 'the full name is not shared');
    for (const item of view.body.participants) {
      assert.deepEqual(Object.keys(item).sort(), ['daysLeft', 'done', 'id', 'name', 'target', 'you'].sort());
    }
  });
});

describe('seeing others', () => {
  test('people who share show up for each other, and people who do not stay hidden', async () => {
    const dee = await person('Dee Shares');
    const eve = await person('Eve Watches');
    const fay = await person('Fay Hidden');
    await join(dee, { shareProfile: true, displayName: 'Dee' });
    await join(eve, { shareProfile: true, displayName: 'Eve' });
    await join(fay, { shareProfile: false });

    const seen = await community(dee);
    const names = seen.body.participants.map((item) => item.name);
    assert.ok(names.includes('Dee') && names.includes('Eve'), 'both sharing people are listed');
    assert.ok(!names.includes('Fay'), 'a person not sharing is not listed');
    assert.equal(seen.body.participants.find((item) => item.name === 'Dee').you, true);

    const hidden = await community(fay);
    assert.equal(hidden.body.sharing, false);
    assert.deepEqual(hidden.body.participants, [], 'a person not sharing sees nobody');
  });

  test('someone who is not in the challenge sees nothing', async () => {
    const outsider = await person('Gus Outside');
    const view = await community(outsider);
    assert.equal(view.body.joined, false);
    assert.deepEqual(view.body.participants, []);
  });

  test('stopping sharing hides you from others straight away', async () => {
    const hal = await person('Hal Stops');
    const ivy = await person('Ivy Stays');
    await join(hal, { shareProfile: true, displayName: 'Hal' });
    await join(ivy, { shareProfile: true, displayName: 'Ivy' });
    const off = await hal.c.patch(`/api/challenges/${CHALLENGE}/sharing?today=${DAY}`, { shareProfile: false });
    assert.equal(off.status, 200);
    const seen = await community(ivy);
    assert.ok(seen.body.participants.some((item) => item.name === 'Ivy'));
    assert.ok(!seen.body.participants.some((item) => item.name === 'Hal'), 'stopped sharing is not listed');
  });

  test('leaving the challenge removes you from the community', async () => {
    const jo = await person('Jo Leaves');
    const kai = await person('Kai Stays');
    await join(jo, { shareProfile: true, displayName: 'Jo' });
    await join(kai, { shareProfile: true, displayName: 'Kai' });
    await jo.c.post(`/api/challenges/${CHALLENGE}/leave?today=${DAY}`, {});
    const seen = await community(kai);
    assert.ok(!seen.body.participants.some((item) => item.name === 'Jo'));
  });
});

describe('encouragement', () => {
  test('a preset cheer reaches the person it is for, with the sender name', async () => {
    const lee = await person('Lee Sends');
    const mia = await person('Mia Gets');
    await join(lee, { shareProfile: true, displayName: 'Lee' });
    await join(mia, { shareProfile: true, displayName: 'Mia' });
    const before = await community(lee);
    const target = before.body.participants.find((item) => item.name === 'Mia');
    const sent = await lee.c.post(`/api/challenges/${CHALLENGE}/cheer?today=${DAY}`, { participationId: target.id, cheerKey: 'keep-going' });
    assert.equal(sent.status, 200);
    assert.ok(sent.body.sentToday.includes(target.id));
    const received = await community(mia);
    assert.equal(received.body.cheers[0].fromName, 'Lee');
    assert.equal(received.body.cheers[0].text, 'Keep going, you are doing great.');
  });

  test('free text is refused, and one cheer per person per day', async () => {
    const nia = await person('Nia Writes');
    const oru = await person('Oru Reads');
    await join(nia, { shareProfile: true, displayName: 'Nia' });
    await join(oru, { shareProfile: true, displayName: 'Oru' });
    const target = (await community(nia)).body.participants.find((item) => item.name === 'Oru');
    const free = await nia.c.post(`/api/challenges/${CHALLENGE}/cheer?today=${DAY}`, { participationId: target.id, cheerKey: 'call me at 555' });
    assert.equal(free.status, 400);
    const first = await nia.c.post(`/api/challenges/${CHALLENGE}/cheer?today=${DAY}`, { participationId: target.id, cheerKey: 'proud' });
    assert.equal(first.status, 200);
    const again = await nia.c.post(`/api/challenges/${CHALLENGE}/cheer?today=${DAY}`, { participationId: target.id, cheerKey: 'with-you' });
    assert.equal(again.status, 409);
  });

  test('you cannot cheer yourself, someone not sharing, or from a challenge you are not sharing in', async () => {
    const pat = await person('Pat Self');
    const quinn = await person('Quinn Hidden');
    await join(pat, { shareProfile: true, displayName: 'Pat' });
    await join(quinn, { shareProfile: false });
    const mine = (await community(pat)).body.participants.find((item) => item.name === 'Pat');
    assert.equal((await pat.c.post(`/api/challenges/${CHALLENGE}/cheer?today=${DAY}`, { participationId: mine.id, cheerKey: 'proud' })).status, 400);

    assert.equal((await quinn.c.post(`/api/challenges/${CHALLENGE}/cheer?today=${DAY}`, { participationId: mine.id, cheerKey: 'proud' })).status, 409, 'not sharing, cannot send');
    assert.equal((await pat.c.post(`/api/challenges/${CHALLENGE}/cheer?today=${DAY}`, { participationId: 999999, cheerKey: 'proud' })).status, 404, 'unknown participant');
  });
});
