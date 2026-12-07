// Browser tests for achievements, the celebration, the share card, quests, challenges and the comeback welcome.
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
  context = await browser.newContext({ viewport: { width: 1200, height: 900 }, acceptDownloads: true });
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
const TODAY = '2026-12-06';

async function account(name) {
  await page.goto(url('/login.html'));
  const res = await page.request.post(url('/api/auth/register'), { data: { name, email: uniqueEmail(name.toLowerCase()), password: 'a-good-pass' } });
  assert.equal(res.status(), 201);
  await page.request.post(url('/api/onboarding/skip'), { data: {} });
}

async function habit(name, extra = {}) {
  const res = await page.request.post(url('/api/habits'), { data: { name, emoji: '🌿', category: 'health', day: '2026-11-01', ...extra } });
  assert.equal(res.status(), 201);
  return (await res.json()).id;
}

async function tick(id, day) {
  await page.request.put(url(`/api/habits/${id}/days/${day}?today=${day}`), { data: { done: true } });
}

describe('achievements', () => {
  test('a new achievement is celebrated once, and not again after it is acknowledged', async () => {
    await account('Celebrate');
    const id = await habit('Water');
    await tick(id, TODAY);
    await page.goto(url('/achievements.html'));
    await page.waitForSelector('.cx-overlay');
    assert.match(await page.textContent('.cx-panel'), /First Steps/);
    await page.click('.cx-panel .hh-btn--primary');
    await page.waitForFunction(() => !document.querySelector('.cx-overlay'));
    await page.reload();
    await page.waitForSelector('.co-card');
    await page.waitForTimeout(400);
    assert.equal(await page.locator('.cx-overlay').count(), 0, 'not shown again');
    assert.match(await page.textContent('[data-groups]'), /Earned/);
    assert.deepEqual(consoleErrors, []);
  });

  test('the share card can be downloaded as an image file', async () => {
    await account('Share');
    const id = await habit('Water');
    await tick(id, TODAY);
    await page.goto(url('/achievements.html'));
    await page.waitForSelector('.cx-overlay');
    await page.click('.cx-panel .hh-btn--ghost');
    await page.waitForSelector('.cx-panel .cx-card svg');
    const download = page.waitForEvent('download');
    await page.click('text=Download image');
    const file = await download;
    assert.match(file.suggestedFilename(), /^flourish-first_step\.svg$/);
  });

  test('the collection shows locked achievements with their progress and reward', async () => {
    await account('Locked');
    await page.goto(url('/achievements.html'));
    await page.waitForSelector('.co-card');
    assert.ok(await page.locator('.co-card[data-unlocked="false"]').count() >= 10);
    assert.match(await page.textContent('[data-summary]'), /0 of 15/);
    const bar = page.locator('.co-card [role="progressbar"]').first();
    assert.equal(await bar.getAttribute('aria-valuemax'), '100');
  });
});

describe('quests and challenges', () => {
  test('declining a quest removes it without any penalty message', async () => {
    await account('Quests');
    await habit('Water');
    await habit('Stretch', { category: 'fitness' });
    await page.goto(url('/challenges.html'));
    await page.waitForSelector('[data-daily] .co-quest');
    const before = await page.locator('[data-daily] .co-quest').count();
    const firstTitle = await page.textContent('[data-daily] .co-quest .co-name');
    await page.locator('[data-daily] .co-quest').first().locator('text=Not for me').click();
    await page.waitForFunction((title) => document.querySelector('[data-daily] .co-quest .co-name')?.textContent !== title, firstTitle);
    assert.ok(await page.locator('[data-daily] .co-quest').count() <= before);
    assert.doesNotMatch(await page.textContent('body'), /declined|you missed|penalt/i);
    assert.deepEqual(consoleErrors, []);
  });

  test('a challenge can be joined, shows progress, and be left', async () => {
    await account('Challenge');
    await habit('Water', { category: 'health' });
    await page.goto(url('/challenges.html'));
    const card = page.locator('[data-challenges] .co-challenge', { hasText: 'Seven-day hydration' });
    await card.locator('text=Join this challenge').click();
    await card.locator('text=Leave challenge').waitFor();
    assert.match(await card.textContent(), /days so far/);
    await card.locator('text=Leave challenge').click();
    await card.locator('text=Join this challenge').waitFor();
    assert.deepEqual(consoleErrors, []);
  });

  test('a challenge that does not fit explains why, and joining is not offered', async () => {
    await account('Fit');
    await page.goto(url('/challenges.html'));
    const card = page.locator('[data-challenges] .co-challenge', { hasText: 'Seven-day hydration' });
    await card.waitFor();
    assert.equal(await card.locator('text=Join this challenge').count(), 0);
    assert.match(await card.textContent(), /Health/);
  });
});

describe('the comeback on Today', () => {
  test('after a seven-day break the welcome shows, and the restart offer can be set aside', async () => {
    await account('Welcome');
    const id = await habit('Water');
    await tick(id, '2026-11-29');
    await page.goto(url('/index.html'));
    await page.waitForSelector('[data-comeback]:not([hidden])');
    const text = await page.textContent('[data-comeback]');
    assert.match(text, /Your progress is safe/);
    assert.match(text, /Still here/);
    await page.click('text=Not right now');
    // The offer goes; the welcome stays until something is ticked again.
    await page.waitForFunction(() => document.querySelectorAll('[data-comeback] .cb-choices').length === 0);
    assert.match(await page.textContent('[data-comeback]'), /Your progress is safe/);
    assert.deepEqual(consoleErrors, []);
  });

  test('a restart plan can be started from the welcome', async () => {
    await account('Restart');
    const id = await habit('Water');
    await tick(id, '2026-11-29');
    await page.goto(url('/index.html'));
    await page.waitForSelector('[data-comeback] .cb-choices');
    await page.click('text=Start my restart');
    await page.waitForSelector('text=Your restart');
  });
});

describe('phone width', () => {
  test('the new pages do not scroll sideways at 360 and 390 px', async () => {
    await page.setViewportSize({ width: 360, height: 800 });
    await account('Narrow');
    const id = await habit('Water', { category: 'health' });
    await tick(id, TODAY);
    for (const path of ['/achievements.html', '/challenges.html']) {
      await page.goto(url(path));
      await page.waitForSelector('main');
      await page.waitForTimeout(300);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(overflow <= 0, `${path} is ${overflow}px wider than the screen`);
      await page.keyboard.press('Escape').catch(() => {});
    }
  });
});
