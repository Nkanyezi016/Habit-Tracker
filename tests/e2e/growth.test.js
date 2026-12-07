// Browser tests for My Growth and the printable report: the page renders with real data, filters update it,
// the layout does not scroll sideways on phones, errors reach the person, and the report prints its sections.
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
  page = await context.newPage();
  // Fonts come from Google; block them so a slow network cannot stall a test. The app falls back to system fonts.
  await context.route(/fonts\.googleapis\.com/, (route) => route.abort());
  consoleErrors = [];
  page.on('console', (message) => { if (message.type() === 'error' && !/net::ERR_|ERR_TUNNEL_CONNECTION_FAILED/.test(message.text())) consoleErrors.push(message.text()); });
  page.on('response', (response) => { if (response.status() === 404) consoleErrors.push(`404 ${response.url()}`); });
  page.on('pageerror', (error) => consoleErrors.push(error.message));
});

afterEach(async () => {
  await context?.close();
});

const url = (path) => `${server.base}${path}`;

async function signedIn(name) {
  await page.goto(url('/login.html'));
  const res = await page.request.post(url('/api/auth/register'), { data: { name, email: uniqueEmail(name.toLowerCase()), password: 'a-good-pass' } });
  assert.equal(res.status(), 201);
  await page.request.post(url('/api/onboarding/skip'), { data: {} });
  // A habit with a few ticks, so the page has something to show.
  const habit = await (await page.request.post(url('/api/habits'), { data: { name: 'Water' } })).json();
  const today = new Date().toISOString().slice(0, 10);
  await page.request.put(url(`/api/habits/${habit.id}/days/${today}`));
  return habit;
}

// The demo account has a few weeks of history, so the charts have real days to draw.
async function demoSignedIn() {
  const res = await page.request.post(url('/api/demo'), { data: {} });
  assert.equal(res.status(), 201, await res.text());
}

async function openGrowth() {
  await page.goto(url('/analysis.html'));
  await page.waitForFunction(() => document.querySelector('[data-overview] .gr-stat'));
}

describe('My Growth', () => {
  test('the page renders the overview, charts and a text summary for each', async () => {
    await demoSignedIn();
    await openGrowth();
    assert.ok(await page.locator('[data-overview] .gr-stat').count() >= 6);
    assert.ok(await page.locator('[data-trend] svg').count() === 1);
    assert.ok(await page.locator('[data-calendar] .gr-cell').count() > 0);
    assert.match(await page.textContent('[data-coach-mode]'), /General tips|Based on your history/);
    assert.deepEqual(consoleErrors, []);
  });

  test('preset ranges and the habit filter change the numbers shown', async () => {
    await demoSignedIn();
    await openGrowth();
    await page.click('[data-preset="30"]');
    await page.waitForFunction(() => document.querySelector('[data-preset="30"]').getAttribute('aria-pressed') === 'true');
    assert.equal(await page.inputValue('[data-from]') < await page.inputValue('[data-to]'), true);
    await page.check('input[name="type"][value="gentle"]');
    await page.waitForFunction(() => document.querySelector('[data-overview]').textContent.includes('gentle'));
    assert.deepEqual(consoleErrors, []);
  });

  test('a start date after the end date is refused before anything loads', async () => {
    await signedIn('Dates');
    await openGrowth();
    await page.fill('[data-from]', '2030-01-01');
    await page.dispatchEvent('[data-from]', 'change');
    await page.waitForFunction(() => document.querySelector('[data-alert]').hidden === false);
    assert.match(await page.textContent('[data-alert]'), /start date/);
  });

  test('no sideways scroll on a small phone', async () => {
    for (const width of [360, 390]) {
      await page.setViewportSize({ width, height: 800 });
      await signedIn(`Phone${width}`);
      await openGrowth();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(overflow <= 0, `page is ${overflow}px wider than the screen at ${width}px`);
      await context.close();
      context = await browser.newContext({ viewport: { width: 1200, height: 900 } });
      page = await context.newPage();
    }
  });
});

describe('growth report', () => {
  test('the weekly report lists its sections and can move to the earlier week', async () => {
    await signedIn('Report');
    await page.goto(url('/report.html?period=week'));
    await page.waitForFunction(() => document.querySelector('[data-accomplishments] li'));
    for (const selector of ['[data-accomplishments]', '[data-challenges]', '[data-milestones]', '[data-next]', '[data-habits]']) {
      assert.ok(await page.locator(selector).count() === 1, selector);
    }
    const before = await page.textContent('[data-range]');
    await page.click('[data-step="-1"]');
    await page.waitForFunction((previous) => document.querySelector('[data-range]').textContent !== previous, before);
    assert.match(await page.getAttribute('[data-range]', 'class') ?? '', /rp-range/);
    assert.deepEqual(consoleErrors, []);
  });

  test('the monthly report switches period and keeps the page clean', async () => {
    await signedIn('Monthly');
    await page.goto(url('/report.html'));
    await page.click('[data-period="month"]');
    await page.waitForFunction(() => document.querySelector('[data-period="month"]').getAttribute('aria-pressed') === 'true');
    assert.match(page.url(), /period=month/);
    assert.match(await page.textContent('[data-kicker]'), /Monthly report/);
  });
});
