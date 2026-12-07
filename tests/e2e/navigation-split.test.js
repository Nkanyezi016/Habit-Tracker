import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startServer, uniqueEmail } from '../support.js';

test('Today and Habits have separate functions and consistent desktop/mobile navigation', async () => {
  const server = await startServer();
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
    const page = await browser.newPage({ viewport: {width: 1280, height: 850} });
    await page.route(/fonts\.googleapis\.com/, route => route.abort());
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const res = await page.request.post(`${server.base}/api/auth/register`, {data:{name:'Garden Tester', email:uniqueEmail('split'), password:'a-good-pass'}});
    assert.ok(res.ok());
    await page.request.post(`${server.base}/api/onboarding/skip`, {data:{}});
    const paths = ['index.html','habits.html','analysis.html','challenges.html','achievements.html','focus.html','report.html','settings.html'];
    const goto = path => page.goto(`${server.base}/${path}`);
    await goto('habits.html');
    await page.waitForSelector('#habit-list .empty-state');
    assert.equal(await page.locator('[data-wellbeing-panel]').count(),0);
    assert.equal(await page.locator('#todo-form').count(),0);
    assert.ok(await page.locator('[data-assistant-form]').isVisible());
    await page.locator('#habit-name').fill('Read a book');
    await page.locator('#add-form button[type=submit]').click();
    await page.waitForSelector('.habit-row:has-text("Read a book")');
    await page.getByRole('button',{name:'Mark complete: Read a book',exact:true}).click();
    await page.waitForSelector('.habit-row.is-done:has-text("Read a book")');
    await page.locator('#assistant-input').fill('I want to sleep better');
    await page.locator('[data-assistant-form] button').click();
    await page.waitForSelector('.assistant-flourish');
    await goto('index.html');
    await page.waitForSelector('[data-completed] li:has-text("Read a book")');
    assert.ok(await page.locator('[data-companion-stage]').isVisible());
    assert.equal(await page.locator('[data-assistant-form]').count(),0);
    assert.equal(await page.locator('.habit-row:has-text("Read a book")').count(),0);
    await page.locator('#habit-name').fill('Visited a friend');
    await page.locator('#add-form button[type=submit]').click();
    await page.waitForSelector('.habit-row:has-text("Visited a friend")');
    await page.locator('#todo-text').fill('Buy groceries');
    await page.locator('#todo-form button').click();
    await page.waitForSelector('#todo-list li:has-text("Buy groceries")');
    for (const path of paths) {
      await goto(path);
      for (const nav of ['.hh-nav-links','.mobile-nav']) {
        assert.deepEqual(await page.locator(`${nav} a`).evaluateAll(links => links.map(a => a.getAttribute('href'))),paths);
        assert.equal(await page.locator(`${nav} a[aria-current=page]`).getAttribute('href'),path);
      }
    }
    await page.setViewportSize({width:390,height:844});
    await goto('habits.html');
    assert.ok(await page.locator('.mobile-nav').isVisible());
    assert.equal(await page.locator('.hh-nav-links').isVisible(),false);
    await page.waitForSelector('.habit-row:has-text("Read a book")');
    assert.equal(await page.locator('.habit-row:has-text("Visited a friend")').count(),0);
    await page.locator('.mobile-nav [data-nav=today]').click();
    await page.waitForURL('**/index.html');
    assert.deepEqual(errors,[]);
  } finally { await browser?.close(); await server.stop(); }
});
