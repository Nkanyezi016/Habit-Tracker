// Browser tests for focus sessions, habit stacks, the Today check-in, the Gentle Mode suggestion and the My Growth blocks.
import { test, describe, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startServer, uniqueEmail } from '../support.js';

let server;
let browser;
let context;
let page;
let consoleErrors;

before(async () => {
  server = await startServer();
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
});

after(async () => {
  await browser?.close();
  await server?.stop();
});

beforeEach(async () => {
  context = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  await context.route(/fonts\.googleapis\.com/, (route) => route.abort());
  page = await context.newPage();
  consoleErrors = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && !/net::ERR_|ERR_TUNNEL_CONNECTION_FAILED/.test(message.text())) consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => consoleErrors.push(error.message));
});

afterEach(async () => {
  await context?.close();
});

const url = (path) => `${server.base}${path}`;

async function account(name) {
  await page.goto(url('/login.html'));
  const res = await page.request.post(url('/api/auth/register'), { data: { name, email: uniqueEmail(name.toLowerCase().replace(/[^a-z]/g, '') || 'user'), password: 'a-good-pass' } });
  assert.equal(res.status(), 201);
  await page.request.post(url('/api/onboarding/skip'), { data: {} });
}

async function habit(name, extra = {}) {
  const res = await page.request.post(url('/api/habits'), { data: { name, emoji: '🌿', category: 'health', day: '2026-11-01', ...extra } });
  assert.equal(res.status(), 201);
  return (await res.json()).id;
}

// A calendar day relative to this machine's date, in the same local terms the app uses for "today".
function dayFromToday(offset) {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

async function startFocusFromPage() {
  await page.goto(url('/focus.html'));
  await page.locator('[data-start]').click();
  await page.locator('[data-live]').waitFor({ state: 'visible' });
}

describe('focus sessions', () => {
  test('a session starts, pauses, resumes and stops, and the stopped session is in the history', async () => {
    await account('Focus flow');
    await page.goto(url('/focus.html'));
    await page.locator('[data-start]').click();
    await page.locator('[data-live]').waitFor({ state: 'visible' });
    const time = await page.locator('[data-time]').textContent();
    assert.match(time, /^2[45]:\d\d$/, `about twenty-five minutes, got ${time}`);

    await page.locator('[data-pause]').click();
    await page.locator('[data-resume]').waitFor({ state: 'visible' });
    assert.equal(await page.locator('[data-status]').textContent(), 'Paused');

    await page.locator('[data-resume]').click();
    await page.locator('[data-pause]').waitFor({ state: 'visible' });

    await page.locator('[data-stop]').click();
    await page.locator('[data-summary-card]').waitFor({ state: 'visible' });
    const history = await page.locator('[data-history] li').allTextContents();
    assert.ok(history.some((line) => /Stopped early/.test(line)), history.join(' | '));
    assert.deepEqual(consoleErrors, []);
  });

  test('a running session is still there after a refresh', async () => {
    await account('Focus refresh');
    await startFocusFromPage();
    await page.reload();
    await page.locator('[data-live]').waitFor({ state: 'visible' });
    assert.equal(await page.locator('[data-setup]').isHidden(), true, 'the setup form stays hidden while a session runs');
  });

  test('a double click on start makes only one session', async () => {
    await account('Focus double');
    await page.goto(url('/focus.html'));
    const start = page.locator('[data-start]');
    await start.dblclick();
    await page.locator('[data-live]').waitFor({ state: 'visible' });
    const active = await page.request.get(url('/api/focus/active'));
    const body = await active.json();
    assert.ok(body.session, 'a session is running');
    const sessions = await page.request.get(url('/api/focus/history'));
    const finished = (await sessions.json()).sessions;
    assert.equal(finished.length, 0, 'no second session was made');
  });

  test('the focus block appears on My Growth', async () => {
    await account('Focus growth');
    await habit('Read a book', { habitType: 'duration', targetValue: 20, unit: 'min' });
    await page.goto(url('/analysis.html'));
    await page.locator('#focus-heading').waitFor({ state: 'visible' });
    await page.locator('[data-focus] .gr-note').waitFor({ state: 'visible' });
    assert.match(await page.locator('[data-focus]').textContent(), /No focus sessions|focused for/);
  });
});

describe('habit stacks and obstacles', () => {
  test('a stack reads as a plan, and an obstacle can be logged and removed', async () => {
    await account('Stacks page');
    await habit('Drink a glass of water');
    await page.goto(url('/focus.html'));
    await page.locator('[data-stack-anchor]').fill('brushing my teeth');
    await page.locator('[data-stack-action]').fill('drink a glass of water');
    await page.locator('[data-stack-step]').fill('fill the glass first');
    await page.locator('[data-stack-form] button[type="submit"]').click();
    await page.locator('.stack-item').waitFor({ state: 'visible' });
    const sentence = await page.locator('.stack-sentence').textContent();
    assert.equal(sentence, 'After I brushing my teeth, I will drink a glass of water.');

    const note = page.locator('.stack-item .stack-log input[name="note"]');
    await note.fill('Forgot the glass');
    await page.locator('.stack-item .stack-log button[type="submit"]').click();
    await page.locator('.stack-obstacle-note', { hasText: 'Forgot the glass' }).waitFor({ state: 'visible' });
    await page.locator('.stack-obstacle').first().getByRole('button', { name: 'Remove' }).click();
    await page.waitForFunction(() => document.querySelectorAll('.stack-obstacle').length === 0);
    assert.deepEqual(consoleErrors, []);
  });
});

describe('check-in and Gentle Mode', () => {
  test('a check-in is saved, shows its summary after a refresh, and can be deleted', async () => {
    await account('Check in page');
    await page.goto(url('/index.html'));
    await page.locator('[data-wellbeing-panel]').waitFor({ state: 'visible' });
    await page.locator('[data-wb-moods] button', { hasText: 'Good' }).click();
    await page.locator('[data-wb-energy] button', { hasText: '4' }).click();
    await page.locator('[data-wb-reasons] button', { hasText: 'Sleep' }).click();
    await page.locator('[data-wb-note]').fill('Early start');
    await page.locator('[data-wb-save]').click();
    await page.locator('[data-wb-summary]').waitFor({ state: 'visible' });
    assert.match(await page.locator('[data-wb-summary-text]').textContent(), /Good/);

    await page.reload();
    await page.locator('[data-wb-summary]').waitFor({ state: 'visible' });

    page.once('dialog', (dialog) => dialog.accept());
    await page.locator('[data-wb-delete]').click();
    await page.locator('[data-wb-form]').waitFor({ state: 'visible' });
    assert.deepEqual(consoleErrors, []);
  });

  test('three low days suggest Gentle Mode, which turns on only after a press', async () => {
    await account('Gentle page');
    for (const day of [dayFromToday(-2), dayFromToday(-1), dayFromToday(0)]) {
      const res = await page.request.put(url(`/api/checkins/${day}`), { data: { mood: 'low', energy: 1, reasons: ['sleep'] } });
      assert.equal(res.status(), 200);
    }
    await page.goto(url('/index.html'));
    await page.locator('[data-wb-suggest]').waitFor({ state: 'visible' });
    const session = await (await page.request.get(url('/api/session'))).json();
    assert.equal(session.user.gentleMode, false, 'the suggestion alone does not switch Gentle Mode on');

    await page.locator('[data-wb-gentle-on]').click();
    await page.waitForFunction(() => document.querySelector('[data-wb-status]').textContent.includes('Gentle Mode is on'));
    const after = await (await page.request.get(url('/api/session'))).json();
    assert.equal(after.user.gentleMode, true);
  });
});
