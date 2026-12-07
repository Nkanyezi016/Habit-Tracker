// Browser checks for the Stage 13 changes: the progress graph lives on My Growth, Gentle Mode is switched on in Settings
// (Today only shows that it is on), achievements are not celebrated on Today, and people doing the same challenge can
// see each other once they choose to share.
import { test, describe, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startServer, uniqueEmail } from '../support.js';

let server;
let browser;
let context;
let page;

before(async () => {
  server = await startServer();
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
});
after(async () => {
  await browser?.close();
  await server?.stop();
});
beforeEach(async () => {
  context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  page = await context.newPage();
  await context.route(/fonts\.googleapis\.com/, (route) => route.abort());
});
afterEach(async () => {
  await context?.close();
});

const url = (path) => `${server.base}${path}`;

async function registerNew(name) {
  await page.goto(url('/login.html?mode=register'));
  await page.fill('#field-name', name);
  await page.fill('#field-email', uniqueEmail(name.toLowerCase()));
  await page.fill('#field-password', 'a-good-pass');
  await page.click('#auth-submit');
  await page.waitForURL('**/onboarding.html');
  await page.waitForSelector('#ob-title');
}

async function skipOnboarding() {
  await page.evaluate(() => fetch('/api/onboarding/skip', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }));
}

// Creates a habit in the given category and ticks it for today, using the browser's own date.
async function habitTickedToday(name, category) {
  await page.evaluate(async ({ name, category }) => {
    const made = await (await fetch('/api/habits', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, emoji: '💧', kind: 'habit', category }) })).json();
    const today = new Date();
    const key = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    await fetch(`/api/habits/${made.id}/days/${key}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'standard' }) });
  }, { name, category });
}

describe('Today is simpler', () => {
  test('the progress graph, the Gentle Mode bar and achievement pop-ups are not on Today', async () => {
    await registerNew('Ivy');
    await skipOnboarding();
    await habitTickedToday('Drink water', 'health');
    await page.goto(url('/index.html'));
    await page.waitForSelector('#habit-list .habit-row, #habit-list [data-loader]', { state: 'attached' });
    await page.waitForTimeout(1200);
    assert.equal(await page.locator('[data-recent-chart]').count(), 0, 'no progress graph on Today');
    assert.equal(await page.locator('[data-gentle-toggle]').count(), 0, 'no Gentle Mode switch on Today');
    assert.equal(await page.locator('.cx-overlay').count(), 0, 'no achievement pop-up on Today');
  });

  test('achievements still celebrate on the achievements page', async () => {
    await registerNew('Jun');
    await skipOnboarding();
    await habitTickedToday('Drink water', 'health');
    const pending = await page.evaluate(async () => (await (await fetch('/api/achievements')).json()).celebrate.length);
    await page.goto(url('/achievements.html'));
    if (pending > 0) {
      await page.waitForSelector('.cx-overlay', { timeout: 10000 });
    } else {
      assert.equal(await page.locator('.cx-overlay').count(), 0);
    }
  });
});

describe('My Growth', () => {
  test('shows the last fourteen days from the first finished habit', async () => {
    await registerNew('Kai');
    await skipOnboarding();
    await habitTickedToday('Walk', 'fitness');
    await page.goto(url('/analysis.html'));
    await page.waitForSelector('[data-recent-chart] svg');
    assert.equal(await page.locator('[data-recent-chart] rect.rc-bar').count(), 14);
    assert.equal(await page.locator('[data-recent-chart] rect.rc-bar.is-full').count(), 1, 'today is a full bar');
    assert.match(await page.textContent('[data-recent-summary]'), /Something finished on 1 of 14 days/);
  });
});

describe('Gentle Mode lives in Settings', () => {
  test('switching it on in Settings shows a small status line on Today, and it can be switched off', async () => {
    await registerNew('Lou');
    await skipOnboarding();
    await page.goto(url('/settings.html'));
    await page.waitForSelector('[data-gentle]');
    await page.check('[data-gentle]');
    await page.waitForFunction(async () => (await (await fetch('/api/session')).json()).user.gentleMode === true);
    await page.goto(url('/index.html'));
    await page.waitForSelector('[data-gentle-status]', { state: 'visible' });
    assert.match(await page.textContent('[data-gentle-status]'), /Gentle Mode is on/);

    await page.goto(url('/settings.html'));
    await page.waitForSelector('[data-gentle]');
    await page.uncheck('[data-gentle]');
    await page.waitForFunction(async () => (await (await fetch('/api/session')).json()).user.gentleMode === false);
    await page.goto(url('/index.html'));
    await page.waitForSelector('#habit-list', { state: 'attached' });
    await page.waitForTimeout(600);
    assert.equal(await page.locator('[data-gentle-status]').isVisible(), false);
  });
});

describe('challenges: connecting with others', () => {
  test('joining with sharing on puts you in the community with your chosen name', async () => {
    await registerNew('Max');
    await skipOnboarding();
    await habitTickedToday('Drink water', 'health');
    await page.goto(url('/challenges.html'));
    const card = page.locator('li.co-challenge', { hasText: 'Seven-day hydration' });
    await card.waitFor();
    await card.locator('.co-check input').check();
    await card.locator('.co-share-detail input').fill('Mo');
    await card.getByRole('button', { name: 'Join this challenge' }).click();
    await page.waitForSelector('.co-person[data-you="true"]');
    assert.match(await page.textContent('.co-person[data-you="true"] .co-person-name'), /Mo \(you\)/);
    assert.ok(await page.locator('.co-community', { hasText: 'Others doing this challenge' }).count() > 0);
  });
});
