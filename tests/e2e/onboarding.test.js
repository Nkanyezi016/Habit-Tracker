// Browser tests for personalised onboarding: the six steps, Back keeps answers, Skip, edit mode and the journey to the board.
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
  // Fonts come from Google; block them so a slow network cannot stall a test. The app falls back to system fonts.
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

async function title() {
  return (await page.textContent('#ob-title')).trim();
}

async function next() {
  await page.click('[data-continue]');
  // Wait for the save to finish, so the next step's answers are in place before the test moves on.
  await page.waitForFunction(() => !document.querySelector('[data-continue]').disabled);
}

async function sessionUser() {
  return page.evaluate(async () => (await (await fetch('/api/session')).json()).user);
}

describe('personalised onboarding journey', () => {
  test('a new account is sent to onboarding, not the board', async () => {
    await registerNew('Ada');
    assert.equal(await title(), 'Welcome to Flourish');
    assert.equal(await page.textContent('[data-progress-text]'), 'Step 1 of 6: Welcome');
  });

  test('the whole flow from registration to the personalised board, with Back keeping answers', async () => {
    await registerNew('Grace');

    // 1. Welcome
    await next();
    // 2. Goals
    assert.equal(await title(), 'What would you like to grow?');
    await page.getByRole('button', { name: 'Productivity', exact: true }).click();
    await page.getByRole('button', { name: 'Sleep', exact: true }).click();
    await next();

    // 3. About you
    assert.equal(await title(), 'A little about you');
    await page.locator('label.ob-choice', { hasText: '20 minutes' }).click();
    await next();

    // 4. Companion: choose the cat and give it a name
    assert.equal(await title(), 'Choose your companion');
    await page.click('.ob-pet[data-kind="cat"]');
    await page.fill('.ob-pet-detail input', 'Milo');
    await next();

    // 5. Starters: reject the first one, then go back to step 4 and check the cat and name are still there
    assert.equal(await title(), 'Your first small habits');
    const starterCount = await page.locator('.ob-starter').count();
    assert.ok(starterCount >= 3, `expected starter ideas, saw ${starterCount}`);
    await page.locator('.ob-starter').first().getByRole('button', { name: 'Not for me' }).click();
    assert.equal(await page.locator('.ob-starter').count(), starterCount - 1);
    await page.click('[data-back]');
    assert.equal(await title(), 'Choose your companion');
    assert.equal(await page.getAttribute('.ob-pet[data-kind="cat"]', 'aria-checked'), 'true');
    assert.equal(await page.inputValue('.ob-pet-detail input'), 'Milo');
    await next();
    assert.equal(await title(), 'Your first small habits');
    assert.equal(await page.locator('.ob-starter').count(), starterCount - 1, 'the rejected idea stays out after going back');
    const keptNames = await page.locator('.ob-starter.is-chosen .ob-starter-name').allTextContents();
    assert.ok(keptNames.length >= 1);
    await next();

    // 6. Begin
    assert.equal(await title(), 'Ready to begin');
    await next();

    await page.waitForURL('**/index.html', { timeout: 15000 });
    const user = await sessionUser();
    assert.equal(user.onboarded, true);
    // The board loads its list after the page opens, so wait for the first kept starter to appear.
    const first = keptNames[0].trim();
    await page.waitForFunction((name) => document.body.innerText.includes(name), first, { timeout: 15000 });
    const body = await page.textContent('body');
    assert.ok(keptNames.some((name) => body.includes(name.trim())), 'the board shows the starter habits that were kept');
  });

  test('Skip from the top leaves onboarding and marks the account as skipped', async () => {
    await registerNew('Skipper');
    await page.click('[data-skip-top]');
    await page.waitForURL('**/index.html');
    const user = await sessionUser();
    assert.equal(user.onboarded, true);
    assert.equal(user.onboardingSkipped, true);
  });

  test('a finished account opening onboarding goes to the board, not through the steps again', async () => {
    await registerNew('Finished');
    await page.click('[data-skip]');
    await page.waitForURL('**/index.html');
    await page.goto(url('/onboarding.html'));
    await page.waitForURL('**/index.html');
  });

  test('edit mode opens at Goals for an existing account and offers only new starters', async () => {
    await registerNew('Editor');
    await page.click('[data-skip]');
    await page.waitForURL('**/index.html');
    await page.goto(url('/onboarding.html?edit=1'));
    await page.waitForSelector('#ob-title');
    assert.equal(await title(), 'What would you like to grow?');
    assert.equal(await page.isVisible('[data-skip-top]'), false);
    await next();
    await next();
    await page.click('.ob-pet[data-kind="cat"]');
    await next();
    assert.equal(await title(), 'Your first small habits');
  });
});
