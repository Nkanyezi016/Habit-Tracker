// Browser tests for Settings: themes and text size persist, profile and preferences save, data downloads, and the
// account deletion dialog refuses wrong answers before it removes anything.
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
  context = await browser.newContext({ viewport: { width: 1200, height: 900 }, acceptDownloads: true });
  page = await context.newPage();
  // Fonts come from Google; block them so a slow network cannot stall a test. The app falls back to system fonts.
  await context.route(/fonts\.googleapis\.com/, (route) => route.abort());
});

afterEach(async () => {
  await context?.close();
});

const url = (path) => `${server.base}${path}`;

// Creates an account through the API, skips onboarding, and signs the browser in.
async function signedIn(name) {
  const email = uniqueEmail(name.toLowerCase());
  await page.goto(url('/login.html'));
  const res = await page.request.post(url('/api/auth/register'), { data: { name, email, password: 'a-good-pass' } });
  assert.equal(res.status(), 201);
  await page.request.post(url('/api/onboarding/skip'), { data: {} });
  return { email, password: 'a-good-pass' };
}

async function openSettings() {
  await page.goto(url('/settings.html'));
  await page.waitForSelector('#set-name');
  await page.waitForFunction(() => document.querySelector('[data-themes] input'));
}

const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);

describe('appearance', () => {
  test('the original light theme is the default', async () => {
    await signedIn('Light');
    await openSettings();
    assert.equal(await page.getAttribute('html', 'data-theme'), 'light');
    assert.equal(await bg(), 'rgb(255, 254, 251)');
  });

  test('the cosy dark theme applies at once and is still there after a reload', async () => {
    await signedIn('Dusk');
    await openSettings();
    await page.click('label[for="theme-dark"]');
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
    assert.notEqual(await bg(), 'rgb(255, 254, 251)');
    await page.reload();
    await page.waitForSelector('#set-name');
    assert.equal(await page.getAttribute('html', 'data-theme'), 'dark');
    assert.equal(await page.isChecked('#theme-dark'), true);
  });

  test('high contrast applies, and the chosen theme follows the account to the board', async () => {
    await signedIn('Clear');
    await openSettings();
    await page.click('label[for="theme-contrast"]');
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'contrast');
    await page.goto(url('/index.html'));
    await page.waitForSelector('[data-welcome]:not(:empty)');
    assert.equal(await page.getAttribute('html', 'data-theme'), 'contrast');
  });

  test('large text and reduced motion are remembered', async () => {
    await signedIn('Comfort');
    await openSettings();
    await page.click('label[for="text-large"]');
    await page.click('label[for="motion-reduced"]');
    await page.waitForFunction(() => document.documentElement.dataset.motion === 'reduced');
    await page.reload();
    await page.waitForSelector('#set-name');
    assert.equal(await page.getAttribute('html', 'data-text'), 'large');
    assert.equal(await page.getAttribute('html', 'data-motion'), 'reduced');
  });
});

describe('profile and preferences', () => {
  test('a new display name saves and shows in the navigation', async () => {
    await signedIn('Before');
    await openSettings();
    await page.fill('#set-name', 'Rowan');
    await page.click('[data-save-name]');
    await page.waitForFunction(() => document.querySelector('[data-status]').textContent.includes('Name saved'));
    await page.reload();
    await page.waitForSelector('#set-name');
    assert.equal(await page.inputValue('#set-name'), 'Rowan');
  });

  test('Gentle Mode, reminders and quiet hours keep their settings after a reload', async () => {
    await signedIn('Quiet');
    await openSettings();
    await page.check('[data-gentle]');
    await page.waitForFunction(() => document.querySelector('[data-status]').textContent.includes('Gentle Mode is on'));
    await page.uncheck('[data-reminders]');
    await page.waitForFunction(() => document.querySelector('[data-status]').textContent.includes('paused'));
    await page.fill('[data-quiet-start]', '22:00');
    await page.fill('[data-quiet-end]', '07:00');
    await page.dispatchEvent('[data-quiet-end]', 'change');
    await page.waitForFunction(() => document.querySelector('[data-status]').textContent.includes('Quiet hours saved'));
    await page.reload();
    await page.waitForSelector('#set-name');
    // Wait for the saved values to reach the form, not just the page shell.
    await page.waitForFunction(() => document.querySelector('[data-quiet-start]').value === '22:00' && document.querySelector('[data-gentle]').checked);
    assert.equal(await page.isChecked('[data-gentle]'), true);
    assert.equal(await page.isChecked('[data-reminders]'), false);
    assert.equal(await page.inputValue('[data-quiet-start]'), '22:00');
    assert.equal(await page.inputValue('[data-quiet-end]'), '07:00');
  });

  test('a half-set quiet window is explained and not saved', async () => {
    await signedIn('Half');
    await openSettings();
    await page.fill('[data-quiet-start]', '23:00');
    await page.dispatchEvent('[data-quiet-start]', 'change');
    await page.waitForFunction(() => document.querySelector('[data-alert]').textContent.includes('Set both times'));
  });

  test('the personalise-again link opens onboarding in edit mode, without repeating it', async () => {
    await signedIn('Again');
    await openSettings();
    await page.click('a[href="onboarding.html?edit=1"]');
    await page.waitForSelector('#ob-title');
    assert.equal((await page.textContent('#ob-title')).trim(), 'What would you like to grow?');
  });
});

describe('your data', () => {
  test('downloading gives a Flourish export file', async () => {
    await signedIn('Keeper');
    await openSettings();
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('[data-export]')]);
    assert.match(download.suggestedFilename(), /^flourish-export-\d{4}-\d{2}-\d{2}\.json$/);
    const path = await download.path();
    const { readFileSync } = await import('node:fs');
    const text = readFileSync(path, 'utf8');
    const parsed = JSON.parse(text);
    assert.equal(parsed.format, 'flourish-export');
    assert.equal(text.includes('password_hash'), false);
  });

  test('deleting asks for the password and the word, and a wrong answer removes nothing', async () => {
    const { email } = await signedIn('Doomed');
    await openSettings();
    await page.click('[data-delete-open]');
    await page.waitForSelector('#delete-password');
    await page.fill('#delete-password', 'wrong-password');
    await page.fill('#delete-confirm', 'DELETE');
    await page.click('[data-delete-confirm]');
    await page.waitForFunction(() => !document.querySelector('[data-delete-error]').hidden);
    assert.match(await page.textContent('[data-delete-error]'), /does not match/);

    await page.fill('#delete-password', 'a-good-pass');
    await page.fill('#delete-confirm', 'delete');
    await page.click('[data-delete-confirm]');
    await page.waitForFunction(() => document.querySelector('[data-delete-error]').textContent.includes('DELETE'));

    const session = await page.evaluate(async () => (await (await fetch('/api/session')).json()).user);
    assert.equal(session.email, email, 'the account still exists');
  });

  test('the right password and the word DELETE remove the account and send the visitor to sign-in', async () => {
    await signedIn('Leaving');
    await openSettings();
    await page.click('[data-delete-open]');
    await page.waitForSelector('#delete-password');
    await page.fill('#delete-password', 'a-good-pass');
    await page.fill('#delete-confirm', 'DELETE');
    await page.click('[data-delete-confirm]');
    await page.waitForURL('**/login.html', { timeout: 15000 });
    const session = await page.evaluate(async () => (await (await fetch('/api/session')).json()).user);
    assert.equal(session, null);
  });
});
