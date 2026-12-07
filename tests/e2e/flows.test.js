// Browser tests for the welcome page, sign-in, registration, navigation and the Today and Analysis pages.
// Needs a Chromium for Playwright: run `npx playwright install chromium` once, then `npm run test:e2e`.
import { test, describe, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startServer, uniqueEmail } from '../support.js';

const MOBILE = { width: 390, height: 844 };
const TABLET = { width: 820, height: 1180 };
const DESKTOP = { width: 1280, height: 860 };

let server;
let browser;
let context;
let page;

before(async () => {
  server = await startServer();
  // On a machine with a Playwright browser installed, nothing extra is needed. Set CHROMIUM_PATH to use another Chromium.
  const executablePath = process.env.CHROMIUM_PATH || undefined;
  browser = await chromium.launch({ executablePath });
});

after(async () => {
  await browser?.close();
  await server?.stop();
});

beforeEach(async () => {
  context = await browser.newContext({ viewport: DESKTOP });
  page = await context.newPage();
  // Fonts come from Google; block them so a slow network cannot stall a test. The app falls back to system fonts.
  await context.route(/fonts\.googleapis\.com/, (route) => route.abort());
});

afterEach(async () => {
  await context?.close();
});

const url = (path) => `${server.base}${path}`;

// Creates an account through the API (the sign-in form is covered by its own tests) and skips onboarding,
// so these tests start on the board. Onboarding has its own tests in onboarding.test.js.
async function register(name, email, password = 'a-good-pass') {
  const res = await page.request.post(url('/api/auth/register'), { data: { name, email, password } });
  if (!res.ok()) throw new Error(`register failed: ${res.status()} ${await res.text()}`);
  await page.request.post(url('/api/onboarding/skip'), { data: {} });
  await page.goto(url('/index.html'));
  await page.waitForURL('**/index.html');
}

// Buddies are not chosen any more; the board opens straight away.
// Gentle Mode is switched on and off in Settings. Today then shows whether it is on.
async function setGentle(on) {
  await page.goto(url('/settings.html'));
  await page.waitForSelector('[data-gentle]');
  if (on) await page.check('[data-gentle]');
  else await page.uncheck('[data-gentle]');
  await page.waitForFunction(async (want) => (await (await fetch('/api/session')).json()).user.gentleMode === want, on);
}

async function pickBuddy() {
  await page.waitForSelector('[data-welcome]:not(:empty)');
}

describe('the front door is sign-in', () => {
  test('the home page is the sign-in page, with no landing content', async () => {
    await page.goto(url('/'));
    await page.waitForSelector('#auth-heading');
    assert.match(await page.textContent('#auth-heading'), /Welcome\s+back/);
    assert.equal(await page.isVisible('.landing-hero'), false);
    assert.equal(await page.locator('button, a').filter({ hasText: /demo/i }).count(), 0);
  });

  test('a signed-in visitor opening the home page goes straight to the board', async () => {
    await register('Returning', uniqueEmail('returning'));
    await pickBuddy();
    await page.goto(url('/'));
    await page.waitForURL('**/index.html');
  });
});

describe('navigation between pages', () => {
  test('welcome to sign-in, to create an account, and back to welcome', async () => {
    await page.goto(url('/login.html'));
    assert.match(await page.textContent('#auth-heading'), /Welcome\s+back/);

    await page.click('#tab-register');
    await page.waitForFunction(() => location.search.includes('mode=register'));
    assert.match(await page.textContent('#auth-heading'), /Welcome to\s+Flourish/);
    assert.equal(await page.isVisible('#field-name'), true);

    await page.click('#tab-login');
    await page.waitForFunction(() => !location.search.includes('mode=register'));
    assert.match(await page.textContent('#auth-heading'), /Welcome\s+back/);
  });

  test('the logo returns to the welcome page from sign-in', async () => {
    await page.goto(url('/login.html'));
    await page.click('.hh-logo');
    await page.waitForURL(url('/'));
  });

  test('a visitor opening the board is sent to sign in', async () => {
    await page.goto(url('/index.html'));
    await page.waitForURL('**/login.html');
  });

  test('the Today page links to the analysis page, and back', async () => {
    await register('Walker', uniqueEmail('walker'));
    await pickBuddy();
    await page.click('.hh-nav-links a[href="analysis.html"], [data-nav="analysis"]');
    await page.waitForURL('**/analysis.html');
    await page.waitForSelector('[data-overview] .gr-stat');
    await page.click('.hh-logo');
    await page.waitForURL('**/index.html');
  });
});

describe('registration', () => {
  test('empty fields show clear errors next to each field', async () => {
    await page.goto(url('/login.html?mode=register'));
    await page.click('#auth-submit');
    assert.equal(await page.getAttribute('#field-name', 'aria-invalid'), 'true');
    assert.equal(await page.textContent('#error-name'), 'Tell us your name.');
    assert.equal(await page.getAttribute('#field-email', 'aria-invalid'), 'true');
    assert.equal(await page.textContent('#error-email'), 'Add your email address.');
    assert.match(await page.textContent('#form-summary'), /highlighted fields/);
  });

  test('a badly formed email and a short password are explained', async () => {
    await page.goto(url('/login.html?mode=register'));
    await page.fill('#field-name', 'Ada');
    await page.fill('#field-email', 'not-an-email');
    await page.fill('#field-password', 'short');
    await page.click('#auth-submit');
    assert.equal(await page.textContent('#error-email'), 'That email does not look quite right.');
    assert.match(await page.textContent('#error-password'), /at least 8 characters/i);
  });

  test('the password can be shown and hidden', async () => {
    await page.goto(url('/login.html?mode=register'));
    const toggle = page.locator('#password-toggle');
    assert.equal(await page.getAttribute('#field-password', 'type'), 'password');
    await toggle.click();
    assert.equal(await page.getAttribute('#field-password', 'type'), 'text');
    assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
    assert.equal(await toggle.getAttribute('aria-label'), 'Hide password');
    await toggle.click();
    assert.equal(await page.getAttribute('#field-password', 'type'), 'password');
  });

  test('the button shows a busy state while the account is created', async () => {
    await page.route('**/api/auth/register', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 600));
      await route.continue();
    });
    await page.goto(url('/login.html?mode=register'));
    await page.fill('#field-name', 'Busy');
    await page.fill('#field-email', uniqueEmail('busy'));
    await page.fill('#field-password', 'a-good-pass');
    await page.click('#auth-submit');
    await page.waitForSelector('#auth-submit.is-loading');
    assert.equal(await page.isDisabled('#auth-submit'), true);
    await page.waitForURL('**/index.html');
  });

  test('a new account lands on the board with a welcome line, and no buddy yet', async () => {
    const name = 'Newcomer';
    await register(name, uniqueEmail('newcomer'));
    await pickBuddy();
    assert.equal(await page.textContent('[data-welcome]'), `Welcome back, ${name}. Your buddies are glad you're here.`);
    const emptyArt = await page.getAttribute('.empty-art', 'src');
    assert.match(emptyArt, /flourish-butterfly\.png/);
  });

  test('an email that already has an account is explained', async () => {
    const email = uniqueEmail('taken');
    await register('First', email);
    await context.clearCookies();
    await page.goto(url('/login.html?mode=register'));
    await page.fill('#field-name', 'Second');
    await page.fill('#field-email', email);
    await page.fill('#field-password', 'a-good-pass');
    await page.click('#auth-submit');
    await page.waitForSelector('#error-email:not(:empty)');
    assert.match(await page.textContent('#error-email'), /already has an account/);
  });
});

describe('sign-in', () => {
  test('the wrong password is refused with a clear message', async () => {
    const email = uniqueEmail('login');
    await register('Login', email);
    await pickBuddy();
    await context.clearCookies();
    await page.goto(url('/login.html'));
    await page.fill('#field-email', email);
    await page.fill('#field-password', 'not-the-password');
    await page.click('#auth-submit');
    await page.waitForSelector('#form-summary:not(:empty)');
    assert.match(await page.textContent('#form-summary'), /do not match/);
    assert.equal(page.url().endsWith('/login.html'), true);
  });

  test('the right password opens the board', async () => {
    const email = uniqueEmail('right');
    await register('Right', email);
    await pickBuddy();
    await context.clearCookies();
    await page.goto(url('/login.html'));
    await page.fill('#field-email', email);
    await page.fill('#field-password', 'a-good-pass');
    await page.click('#auth-submit');
    await page.waitForURL('**/index.html');
    await page.waitForSelector('[data-welcome]:not(:empty)');
    assert.match(await page.textContent('[data-welcome]'), /Welcome back, Right/);
  });

  test('signing out returns to sign-in and the board is closed', async () => {
    await register('Leaver', uniqueEmail('leaver'));
    await pickBuddy();
    await page.click('[data-sign-out]');
    await page.waitForURL('**/login.html');
    await page.goto(url('/index.html'));
    await page.waitForURL('**/login.html');
  });
});

describe('the board', () => {
  test('a habit can be added, ticked and unticked, and Gentle Mode can be switched on in Settings', async () => {
    await register('Doer', uniqueEmail('doer'));
    await pickBuddy();
    await page.fill('#habit-name', 'Stretch');
    await page.click('#add-form button[type="submit"]');
    await page.waitForSelector('.habit-row');
    await page.click('.habit-check >> nth=0');
    await page.waitForSelector('.habit-row.is-done');
    await page.click('.habit-check >> nth=0');
    await page.waitForFunction(() => !document.querySelector('.habit-row.is-done'));

    await setGentle(true);
    await page.goto(url('/index.html'));
    await page.waitForSelector('[data-gentle-status]', { state: 'visible' });
    assert.match(await page.textContent('[data-gentle-status]'), /Gentle Mode is on/);
  });

  test('the loading state clears once the board is ready', async () => {
    await register('Loader', uniqueEmail('loader'));
    await pickBuddy();
    await page.waitForFunction(() => !document.querySelector('[data-loader]'));
    assert.equal(await page.locator('.hh-loader:not([hidden])').count(), 0);
  });
});

describe('layout at phone, tablet and desktop widths', () => {
  const pages = ['/', '/login.html', '/login.html?mode=register'];

  for (const [label, size] of [['phone', MOBILE], ['tablet', TABLET], ['desktop', DESKTOP]]) {
    test(`welcome and sign-in pages have no sideways scrolling on ${label}`, async () => {
      await page.setViewportSize(size);
      for (const path of pages) {
        await page.goto(url(path));
        await page.waitForSelector('h1');
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        assert.ok(overflow <= 1, `${path} overflows by ${overflow}px at ${label}`);
      }
    });
  }

  test('the board and analysis pages have no sideways scrolling on phone', async () => {
    await register('Phone', uniqueEmail('phone'));
    await pickBuddy();
    await page.setViewportSize(MOBILE);
    for (const path of ['/index.html', '/analysis.html']) {
      await page.goto(url(path));
      await page.waitForSelector('.hh-logo');
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(overflow <= 1, `${path} overflows by ${overflow}px`);
    }
  });
});

describe('the Today dashboard', () => {
  const stat = (name) => page.textContent(`[data-stat="${name}"]`);

  async function addHabit(name, time = 'anytime') {
    await page.fill('#habit-name', name);
    if (time !== 'anytime') {
      // The time of day sits under "More options", so open it first.
      if (!(await page.isVisible('#habit-time'))) await page.click('#more-options summary');
      await page.selectOption('#habit-time', time);
    }
    await page.click('#add-form button[type="submit"]');
    await page.waitForSelector(`.habit-row .habit-name:has-text("${name}")`);
  }

  async function tick(name) {
    await page.click(`.habit-row:has-text("${name}") .habit-check`);
  }

  test('a new user sees the empty welcome and zeroed stats', async () => {
    await register('Newbie', uniqueEmail('newbie'));
    await pickBuddy();
    await page.waitForSelector('.empty-state h3:has-text("Your list is ready to grow")');
    assert.equal(await stat('scheduled'), '0');
    assert.equal(await stat('done'), '0');
    assert.equal(await page.textContent('#progress-title'), 'Nothing scheduled');
    assert.equal(await page.textContent('[data-greeting-pill]') !== '', true);
  });

  test('completing a habit from the dashboard updates the stats and recent list', async () => {
    await register('Ticker', uniqueEmail('ticker'));
    await pickBuddy();
    await addHabit('Walk');
    assert.equal(await stat('scheduled'), '1');
    assert.equal(await stat('remaining'), '1');

    await tick('Walk');
    await page.waitForFunction(() => document.querySelector('[data-stat="done"]').textContent === '1');
    assert.equal(await stat('remaining'), '0');
    assert.equal(await page.textContent('#progress-title'), 'Lovely work!');
    await page.evaluate(() => { document.querySelector('#recent-panel').open = true; });
    await page.waitForSelector('[data-recent] li:has-text("Walk")');

    await tick('Walk');
    await page.waitForFunction(() => document.querySelector('[data-stat="done"]').textContent === '0');
    assert.equal(await stat('remaining'), '1');
  });

  test('habits are grouped by time of day in order', async () => {
    await register('Planner', uniqueEmail('planner'));
    await pickBuddy();
    await addHabit('Journal', 'evening');
    await addHabit('Coffee', 'morning');
    await addHabit('Stretch');
    const groups = await page.$$eval('.time-group', (nodes) => nodes.map((node) => node.dataset.time));
    assert.deepEqual(groups, ['morning', 'evening', 'anytime']);
    assert.match(await page.textContent('.time-group[data-time="evening"]'), /Journal/);
    assert.match(await page.textContent('.time-group[data-time="morning"]'), /Coffee/);
  });

  test('editing a habit updates its row and its time group', async () => {
    await register('Editor', uniqueEmail('editor'));
    await pickBuddy();
    await addHabit('Walk');
    await page.click('[aria-label="Edit Walk"]');
    await page.waitForSelector('#edit-dialog[open]');
    await page.fill('#edit-name', 'Evening walk');
    await page.click('#edit-form details summary');
    await page.selectOption('#edit-time', 'evening');
    await page.click('#edit-save');
    await page.waitForFunction(() => !document.querySelector('#edit-dialog[open]'));
    await page.waitForSelector('.time-group[data-time="evening"] .habit-name:has-text("Evening walk")');
    assert.equal(await page.locator('.habit-name:has-text("Walk")').count(), 1);
  });

  test('archiving asks first, removes the habit from today, and restoring brings it back', async () => {
    await register('Archivist', uniqueEmail('archivist'));
    await pickBuddy();
    await addHabit('Read');
    await page.click('[aria-label="Archive Read"]');
    await page.waitForSelector('#confirm-dialog[open]');
    assert.equal(await page.locator('.habit-row:has-text("Read")').count(), 1, 'still listed until confirmed');
    await page.click('#confirm-yes');
    await page.waitForFunction(() => document.querySelector('[data-stat="scheduled"]').textContent === '0');
    assert.equal(await page.locator('.habit-row:has-text("Read")').count(), 0);

    await page.click('#archive-panel summary');
    await page.waitForSelector('[data-archived] li:has-text("Read")');
    await page.click('[aria-label="Restore Read"]');
    await page.waitForSelector('.habit-row .habit-name:has-text("Read")');
    assert.equal(await stat('scheduled'), '1');
  });

  test('search and filters narrow the list, and an empty result says so', async () => {
    await register('Finder', uniqueEmail('finder'));
    await pickBuddy();
    await addHabit('Stretch');
    await addHabit('Read');
    await tick('Read');
    await page.waitForFunction(() => document.querySelector('[data-stat="done"]').textContent === '1');

    await page.fill('#habit-search', 'rea');
    assert.equal(await page.locator('.habit-row').count(), 1);
    await page.fill('#habit-search', '');

    await page.click('[data-filter="done"]');
    assert.equal(await page.locator('.habit-row').count(), 1);
    assert.match(await page.textContent('.habit-row'), /Read/);
    await page.click('[data-filter="todo"]');
    assert.match(await page.textContent('.habit-row'), /Stretch/);
    await page.click('[data-filter="all"]');

    await page.fill('#habit-search', 'zzzz');
    await page.waitForSelector('.empty-state h3:has-text("Nothing matches")');
    await page.click('.empty-state button');
    assert.equal(await page.locator('.habit-row').count(), 2);
  });

  test('closing the edit dialog with Escape returns focus to its Edit button', async () => {
    await register('Focus', uniqueEmail('focus'));
    await pickBuddy();
    await addHabit('Stretch');
    await page.focus('[aria-label="Edit Stretch"]');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#edit-dialog[open]');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('#edit-dialog[open]'));
    const label = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'));
    assert.equal(label, 'Edit Stretch');
  });

  test('the dashboard has no sideways scrolling at 360, 768, 1024 and 1440 pixels', async () => {
    await register('Widths', uniqueEmail('widths'));
    await pickBuddy();
    await addHabit('Stretch', 'morning');
    await addHabit('Read a few pages of a long book today', 'evening');
    for (const width of [360, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      for (const path of ['/index.html', '/analysis.html']) {
        await page.goto(url(path));
        await page.waitForSelector('.hh-logo');
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        assert.ok(overflow <= 1, `${path} overflows by ${overflow}px at ${width}px`);
      }
    }
  });
});

describe('habit types on the dashboard', () => {
  const rowText = (name) => page.textContent(`.habit-row:has-text("${name}") .habit-name`);

  async function addHabit(name) {
    await page.fill('#habit-name', name);
    await page.click('#add-form button[type="submit"]');
    await page.waitForSelector(`.habit-row .habit-name:has-text("${name}")`);
  }

  test('the add form starts simple, and the detail options are tucked away', async () => {
    await register('Simple', uniqueEmail('simple'));
    await pickBuddy();
    await page.waitForSelector('#habit-type', { state: 'visible' });
    assert.equal(await page.isVisible('#habit-time'), false, 'time of day is under More options');
    assert.equal(await page.getAttribute('#more-options', 'open'), null);
    await page.click('#more-options summary');
    assert.equal(await page.isVisible('#habit-time'), true);
  });

  test('a count habit logs with plus, minus and a custom amount, and finishes at its target', async () => {
    await register('Counter', uniqueEmail('counter-ui'));
    await pickBuddy();
    await page.fill('#habit-name', 'Water');
    await page.selectOption('#habit-type', 'quantitative');
    await page.fill('#habit-target', '8');
    await page.fill('#habit-unit', 'glasses');
    await page.click('#add-form button[type="submit"]');
    await page.waitForSelector('.habit-row:has-text("Water") .measure-label');
    assert.match(await rowText('Water'), /0 of 8 glasses/);

    for (let i = 0; i < 3; i += 1) {
      await page.click('[aria-label="Add 1 glasses for Water"]');
      await page.waitForFunction(() => /\d of 8/.test(document.querySelector('.habit-row .measure-label')?.textContent || ''));
    }
    await page.waitForFunction(() => document.querySelector('.habit-row .measure-label').textContent.startsWith('3 of 8'));
    await page.click('[aria-label="Take 1 glasses off Water"]');
    await page.waitForFunction(() => document.querySelector('.habit-row .measure-label').textContent.startsWith('2 of 8'));

    await page.fill('.custom-amount', '6');
    await page.click('.custom-log button[type="submit"]');
    await page.waitForFunction(() => document.querySelector('.habit-row .measure-label').textContent.startsWith('8 of 8'));
    await page.waitForSelector('.habit-row.is-done:has-text("Water")');
  });

  test('a limit habit shows when it has gone over', async () => {
    await register('Limiter', uniqueEmail('limiter-ui'));
    await pickBuddy();
    await page.fill('#habit-name', 'Sugary drinks');
    await page.selectOption('#habit-type', 'reduction');
    await page.fill('#habit-target', '2');
    await page.fill('#habit-unit', 'drinks');
    await page.click('#add-form button[type="submit"]');
    await page.waitForSelector('.habit-row:has-text("Sugary drinks") .measure-label');
    await page.fill('.habit-row .custom-amount', '3');
    await page.click('.habit-row .custom-log button[type="submit"]');
    await page.waitForFunction(() => document.querySelector('.habit-row .measure-label').textContent.includes('over'));
    assert.match(await page.textContent('.habit-row .measure-label'), /over/);
  });

  test('a habit can be paused from its edit dialog and resumed from its row', async () => {
    await register('Pauser', uniqueEmail('pauser'));
    await pickBuddy();
    await addHabit('Gym');
    await page.click('[aria-label="Edit Gym"]');
    await page.waitForSelector('#edit-dialog[open]');
    await page.click('#edit-pause');
    await page.waitForFunction(() => !document.querySelector('#edit-dialog[open]'));
    await page.waitForSelector('.habit-row.is-paused:has-text("Gym")');
    assert.match(await rowText('Gym'), /Paused/);
    await page.click('[aria-label="Resume Gym"]');
    await page.waitForFunction(() => !document.querySelector('.habit-row.is-paused'));
    assert.equal(await page.locator('.habit-row:has-text("Gym") .habit-check').isDisabled(), false);
  });
});

describe('Gentle Mode on the dashboard', () => {
  const rowFor = (name) => `.habit-row:has-text("${name}")`;

  async function addHabit(name, options = {}) {
    await page.fill('#habit-name', name);
    if (options.type) await page.selectOption('#habit-type', options.type);
    if (options.target) await page.fill('#habit-target', String(options.target));
    if (options.unit) await page.fill('#habit-unit', options.unit);
    if (options.gentle) await page.fill('#habit-gentle', String(options.gentle));
    if (options.wording) await page.fill('#habit-gentle-label', options.wording);
    await page.click('#add-form button[type="submit"]');
    await page.waitForSelector(`.habit-row .habit-name:has-text("${name}")`);
  }

  async function gentleOn() {
    await setGentle(true);
    await page.goto(url('/index.html'));
    await page.waitForSelector('.habit-row');
    await page.waitForSelector('[data-gentle-status]', { state: 'visible' });
  }

  async function gentleState() {
    return page.evaluate(async () => (await (await fetch('/api/session')).json()).user.gentleMode);
  }

  test('the switch is off by default, turns on and off in Settings, and keeps its state after a reload', async () => {
    await register('Switch', uniqueEmail('switch'));
    await pickBuddy();
    await addHabit('Read');
    assert.equal(await gentleState(), false);
    await gentleOn();
    assert.match(await page.textContent('[data-gentle-status]'), /Gentle Mode is on/);
    await page.reload();
    await page.waitForSelector('.habit-row');
    assert.equal(await page.locator('[data-gentle-status]').isVisible(), true, 'still on after a reload');
    await setGentle(false);
    await page.goto(url('/index.html'));
    await page.waitForSelector('.habit-row');
    await page.waitForTimeout(400);
    assert.equal(await page.locator('[data-gentle-status]').isVisible(), false, 'switched back off after a reload');
  });

  test('a small step is recorded, shows its own wording, and can be undone; it survives a reload', async () => {
    await register('Small', uniqueEmail('small'));
    await pickBuddy();
    await addHabit('Journal', { wording: 'Write one sentence' });
    await gentleOn();
    await page.waitForSelector(`${rowFor('Journal')} .gentle-hint`);
    assert.match(await page.textContent(`${rowFor('Journal')} .gentle-hint`), /Write one sentence/);

    await page.click(`${rowFor('Journal')} .gentle-step`);
    await page.waitForSelector(`${rowFor('Journal')}.is-gentle-done`);
    assert.match(await page.textContent(`${rowFor('Journal')} .habit-name`), /Small step done/);
    assert.match(await page.textContent('[data-progress-split]'), /0 at the full goal · 1 small step/);
    assert.equal(await page.getAttribute(`${rowFor('Journal')} .habit-check`, 'aria-label'), 'Complete Journal at its full goal');

    await page.reload();
    await page.waitForSelector(`${rowFor('Journal')}.is-gentle-done`);
    await page.click(`${rowFor('Journal')} .gentle-step.is-on`);
    await page.waitForFunction(() => !document.querySelector('.habit-row.is-gentle-done'));
    assert.equal(await page.isVisible('[data-progress-split]'), false);
  });

  test('the full check turns a small step into a full completion, and unchecking removes it', async () => {
    await register('Upgrade', uniqueEmail('upgrade'));
    await pickBuddy();
    await addHabit('Walk', { wording: 'Walk to the corner' });
    await gentleOn();
    await page.click(`${rowFor('Walk')} .gentle-step`);
    await page.waitForSelector(`${rowFor('Walk')}.is-gentle-done`);
    await page.click(`${rowFor('Walk')} .habit-check`);
    await page.waitForSelector(`${rowFor('Walk')} .habit-check[aria-pressed="true"]`);
    await page.click(`${rowFor('Walk')} .habit-check`);
    await page.waitForSelector(`${rowFor('Walk')} .habit-check[aria-pressed="false"]`);
  });

  test('a count habit measures against its gentle minimum, then its full goal', async () => {
    await register('Minimum', uniqueEmail('minimum'));
    await pickBuddy();
    await addHabit('Water', { type: 'quantitative', target: 8, unit: 'glasses', gentle: 2, wording: 'Two glasses is enough' });
    await gentleOn();
    await page.waitForSelector(`${rowFor('Water')} .measure-label`);
    assert.match(await page.textContent(`${rowFor('Water')} .measure-label`), /of your 2 glasses minimum/);
    for (let i = 0; i < 2; i += 1) await page.click(`${rowFor('Water')} button[aria-label^="Add 1"]`);
    await page.waitForSelector(`${rowFor('Water')} .measure-label:has-text("2 of your 2")`);
    assert.match(await page.textContent(`${rowFor('Water')} .measure-label`), /full goal 8 glasses/);
    assert.match(await page.textContent('[data-progress-split]'), /1 small step/);
    for (let i = 0; i < 6; i += 1) await page.click(`${rowFor('Water')} button[aria-label^="Add 1"]`);
    await page.waitForSelector(`${rowFor('Water')} .measure-label:has-text("full goal reached")`);
  });

  test('up to two habits can be focused on, the third is held back, and the focus survives a reload', async () => {
    await register('Focus', uniqueEmail('focus'));
    await pickBuddy();
    await addHabit('Alpha');
    await addHabit('Beta');
    await addHabit('Gamma');
    await gentleOn();
    await page.click(`${rowFor('Alpha')} .focus-button`);
    await page.waitForSelector(`${rowFor('Alpha')}.is-focus`);
    await page.click(`${rowFor('Beta')} .focus-button`);
    await page.waitForSelector(`${rowFor('Beta')}.is-focus`);
    assert.equal(await page.isDisabled(`${rowFor('Gamma')} .focus-button`), true, 'a third focus is held back');
    await page.reload();
    await page.waitForSelector(`${rowFor('Alpha')}.is-focus`);
    assert.equal(await page.locator(`${rowFor('Beta')}.is-focus`).count(), 1, 'the focus survives a reload');
    await page.click(`${rowFor('Alpha')} .focus-button.is-on`);
    await page.waitForSelector(`${rowFor('Alpha')}:not(.is-focus)`);
  });

  test('a gentle goal can be added and edited, and the wording is kept with the habit', async () => {
    await register('Editor', uniqueEmail('editor'));
    await pickBuddy();
    await addHabit('Study', { type: 'duration', target: 60, gentle: 5, wording: 'Review notes for five minutes' });
    await gentleOn();
    await page.waitForSelector(`${rowFor('Study')} .gentle-hint`);
    assert.match(await page.textContent(`${rowFor('Study')} .gentle-hint`), /Review notes for five minutes/);
    await page.click(`${rowFor('Study')} button[aria-label="Edit Study"]`);
    await page.waitForSelector('#edit-dialog[open]');
    assert.equal(await page.inputValue('#edit-gentle'), '5');
    await page.fill('#edit-gentle', '10');
    await page.fill('#edit-gentle-label', 'Skim the chapter');
    await page.click('#edit-save');
    await page.waitForFunction(() => !document.querySelector('#edit-dialog').open);
    await page.waitForSelector(`${rowFor('Study')} .gentle-hint:has-text("Skim the chapter")`);
  });

  test('reduced motion: switching on does not animate the bar', async () => {
    await context.close();
    context = await browser.newContext({ viewport: MOBILE, reducedMotion: 'reduce' });
    page = await context.newPage();
    await register('Still', uniqueEmail('still'));
    await pickBuddy();
    await addHabit('Breathe');
    await gentleOn();
    await page.goto(url('/index.html'));
    await page.waitForSelector('[data-gentle-status]', { state: 'visible' });
    assert.equal(await page.evaluate(() => document.querySelector('[data-gentle-status]').getAnimations().length), 0, 'no animation on the status line');
  });

  test('on a phone the Gentle Mode bar and rows fit without sideways scrolling', async () => {
    await context.close();
    context = await browser.newContext({ viewport: { width: 360, height: 760 } });
    page = await context.newPage();
    await register('Phone', uniqueEmail('phone'));
    await pickBuddy();
    await addHabit('A habit with a rather long name for a small screen', { type: 'quantitative', target: 20, unit: 'pages', gentle: 1, wording: 'Read one page, and that is a win' });
    await gentleOn();
    await page.waitForSelector(`${rowFor('A habit with')} .measure-label`);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 0, `page is ${overflow}px wider than the screen`);
    assert.equal(await page.isVisible('[data-gentle-status]'), true);
  });
});

describe('the companion card', () => {
  async function addHabit(name) {
    await page.fill('#habit-name', name);
    await page.click('#add-form button[type="submit"]');
    await page.waitForSelector(`.habit-row .habit-name:has-text("${name}")`);
  }

  test('a habit brings its companion, which can be touched, renamed, adopted and switched', async () => {
    await register('Pal', uniqueEmail('pal'));
    await addHabit('Stretch');
    await page.waitForSelector('.companion-name');
    assert.equal(await page.textContent('.companion-name'), 'Kitty', 'a general habit brings the kitty');
    assert.ok((await page.textContent('.companion-bubble')).length > 0, 'the companion says something');

    // Touch: the server answers and the card shows a reaction.
    const responded = page.waitForResponse((res) => res.url().includes('/interact') && res.status() === 200);
    await page.click('[data-touch="pet"]');
    await responded;
    assert.equal(await page.getAttribute('.companion-art', 'class'), 'companion-art is-celebrate');

    // Rename: the new name is saved and shown.
    await page.click('.companion-rename');
    await page.fill('[data-rename-input]', 'Mochi');
    await page.click('.companion-rename-form button[type="submit"]');
    await page.waitForSelector('.companion-name:has-text("Mochi")');

    // Explore: adopting a companion does not switch to it; making it active does.
    await page.click('[data-companion-toggle]');
    await page.waitForSelector('.companion-option');
    await page.click('[data-action="adopt"][data-kind="bunny"]');
    await page.waitForSelector('.companion-option:has-text("Bunny") [data-action="activate"]');
    assert.equal(await page.textContent('.companion-name'), 'Mochi', 'adopting keeps the active companion');
    await page.click('.companion-option:has-text("Bunny") [data-action="activate"]');
    await page.waitForSelector('.companion-name:has-text("Bunny")');
    assert.equal(await page.textContent('.companion-name'), 'Bunny');
  });

  test('the companion card fits a phone screen', async () => {
    await page.setViewportSize(MOBILE);
    await register('Phone', uniqueEmail('phone'));
    await addHabit('Walk');
    await page.waitForSelector('.companion-card');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 0, `page is ${overflow}px wider than the screen`);
  });
});
