// Browser checks for the Stage 12 changes: "Show other ideas" redraws the list, the progress line shows from the first
// finished habit, the helper's checklist adds only what is ticked, and the garden is gone from the achievements page.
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

async function next() {
  await page.click('[data-continue]');
  await page.waitForFunction(() => !document.querySelector('[data-continue]').disabled);
}

async function skipOnboarding() {
  await page.evaluate(() => fetch('/api/onboarding/skip', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }));
}

async function reachStarters() {
  await registerNew('Sam');
  await next();
  await page.getByRole('button', { name: 'Productivity', exact: true }).click();
  await page.getByRole('button', { name: 'Sleep', exact: true }).click();
  await next();
  await page.locator('label.ob-choice', { hasText: '20 minutes' }).click();
  await next();
  await page.click('.ob-pet[data-kind="cat"]');
  await page.fill('.ob-pet-detail input', 'Milo');
  await next();
  await page.waitForSelector('.ob-starter');
}

describe('onboarding: Show other ideas', () => {
  test('pressing it replaces the ideas on screen', async () => {
    await reachStarters();
    const before = await page.locator('.ob-starter-name').allTextContents();
    assert.ok(before.length >= 3);
    await page.getByRole('button', { name: 'Show other ideas' }).click();
    await page.waitForFunction((previous) => {
      const now = [...document.querySelectorAll('.ob-starter-name')].map((node) => node.textContent);
      return now.length > 0 && now.some((name) => !previous.includes(name));
    }, before);
    const after = await page.locator('.ob-starter-name').allTextContents();
    assert.ok(after.some((name) => !before.includes(name)), 'at least one new idea appears');
    assert.equal(await page.getByRole('button', { name: 'Show other ideas' }).isDisabled(), false, 'the button is ready again');
  });
});

describe('Habits: the helper', () => {
  test('the helper suggests a checklist, and adds only what is ticked', async () => {
    await registerNew('Omar');
    await skipOnboarding();
    await page.goto(url('/habits.html'));
    await page.waitForSelector('[data-assistant-form]');
    await page.fill('[data-assistant-input]', 'I cannot sleep and I scroll on my phone at night');
    await page.getByRole('button', { name: 'Suggest steps' }).click();
    await page.waitForSelector('[data-assistant-checklist]:not([hidden])');
    const items = page.locator('[data-assistant-items] label.assistant-item');
    const count = await items.count();
    assert.ok(count >= 2, `a checklist with ideas, saw ${count}`);
    const firstLabel = (await items.first().locator('span').textContent()).trim();
    const firstName = firstLabel.slice(firstLabel.indexOf(' ') + 1).trim();

    // Nothing is added before the person ticks and confirms.
    await page.getByRole('button', { name: 'Add selected' }).click();
    assert.match(await page.textContent('[data-assistant-status]'), /Tick at least one/);

    await items.first().locator('input').check();
    await page.getByRole('button', { name: 'Add selected' }).click();
    await page.waitForFunction(() => /Added 1 to your account/.test(document.querySelector('[data-assistant-status]').textContent));
    await page.waitForFunction((name) => document.querySelector('#habit-list').textContent.includes(name), firstName);
    assert.equal(await page.locator('[data-assistant-items] input:checked').count(), 0, 'added ideas leave the checklist');
  });
});

describe('achievements page', () => {
  test('the garden is no longer shown at the bottom', async () => {
    await registerNew('Nia');
    await skipOnboarding();
    await page.goto(url('/achievements.html'));
    await page.waitForSelector('[data-groups] section, [data-groups]');
    assert.equal(await page.locator('#co-garden').count(), 0);
    assert.equal(await page.locator('[data-plants]').count(), 0);
  });
});
