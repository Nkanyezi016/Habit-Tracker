// Shared helpers for every page: the API client, dates, the session guard, nav and reminders.
(function () {
  'use strict';

  const HH = (window.HH = window.HH || {});

  // ---------- API ----------

  HH.api = async function (method, url, body) {
    // Every habit call carries the device's calendar day, so ticks and progress are judged in the user's time zone,
    // not the server's clock.
    if (url.startsWith('/api/') && !/[?&]today=/.test(url) && typeof HH.today === 'function') {
      url += `${url.includes('?') ? '&' : '?'}today=${HH.today()}`;
    }
    const options = { method, credentials: 'same-origin', headers: {} };
    if (body !== undefined) {
      options.headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }
    const response = await fetch(url, options);
    let data = null;
    try {
      data = await response.json();
    } catch (error) {
      data = null;
    }
    if (!response.ok) {
      const error = new Error((data && data.error) || `Request failed (${response.status}).`);
      error.status = response.status;
      throw error;
    }
    return data;
  };

  // The browser's own calendar day, as YYYY-MM-DD. Sent with each request so streaks match the user's day.
  HH.dayKey = function (date) {
    const d = date || new Date();
    return [
      d.getFullYear(),
      String(d.getMonth() + 1).padStart(2, '0'),
      String(d.getDate()).padStart(2, '0')
    ].join('-');
  };

  HH.today = function () {
    return HH.dayKey(new Date());
  };

  HH.parseDay = function (key) {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(y, m - 1, d, 12);
  };

  HH.addDays = function (key, amount) {
    const d = HH.parseDay(key);
    d.setDate(d.getDate() + amount);
    return HH.dayKey(d);
  };

  HH.addMonths = function (key, amount) {
    const d = HH.parseDay(key);
    d.setDate(1);
    d.setMonth(d.getMonth() + amount);
    return HH.dayKey(d);
  };

  HH.formatDay = function (key, options) {
    return new Intl.DateTimeFormat(undefined, options).format(HH.parseDay(key));
  };

  // The device's own time zone, so reminder times fire on the user's clock.
  HH.timeZone = function () {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  };

  // ---------- Session ----------

  // Applies the account's appearance (theme, motion, text size) and remembers it for the next page load.
  // The value is only a cache: the account on the server is the one that counts.
  HH.THEMES = ['light', 'dark', 'contrast'];
  HH.applyAppearance = function (appearance) {
    if (!appearance) return;
    const root = document.documentElement;
    const theme = HH.THEMES.includes(appearance.theme) ? appearance.theme : 'light';
    const motion = appearance.motion === 'reduced' ? 'reduced' : 'system';
    const textSize = appearance.textSize === 'large' ? 'large' : 'normal';
    root.dataset.theme = theme;
    root.dataset.motion = motion;
    root.dataset.text = textSize;
    try {
      localStorage.setItem('flourish-appearance', JSON.stringify({ theme, motion, textSize }));
    } catch (error) {
      // Private windows can refuse storage. The page still uses the theme it was given.
    }
  };

  // True when the person asked for less motion, either in Settings or through the operating system.
  HH.reducedMotion = function () {
    if (document.documentElement.dataset.motion === 'reduced') return true;
    return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  };

  HH.session = async function () {
    const session = await HH.api('GET', '/api/session');
    if (session.user && session.user.appearance) HH.applyAppearance(session.user.appearance);
    return session;
  };

  // Sends signed-out visitors to the sign-in page. With { pets: true }, also sends users without pets to choose them.
  HH.requireSession = async function () {
    const session = await HH.session();
    if (!session.user) {
      window.location.replace('login.html');
      return null;
    }
    // Accounts that have not finished personalised onboarding go there first. Demo and existing accounts are marked onboarded.
    if (session.user.onboarded === false && !window.location.pathname.endsWith('onboarding.html')) {
      window.location.replace('onboarding.html');
      return null;
    }
    return session;
  };

  HH.setupNav = function (session, currentPage) {
    const nameEl = document.querySelector('[data-user-name]');
    if (nameEl && session && session.user) {
      nameEl.textContent = `Hi, ${session.user.name.split(' ')[0]}`;
    }

    document.querySelectorAll('[data-nav]').forEach((link) => {
      if (link.dataset.nav === currentPage) link.setAttribute('aria-current', 'page');
    });

    document.querySelectorAll('[data-sign-out]').forEach((button) => {
      button.addEventListener('click', async () => {
        try {
          await HH.api('POST', '/api/auth/logout', {});
        } finally {
          window.location.replace('login.html');
        }
      });
    });
  };

  // ---------- Buttons and loading ----------

  // Shows a spinner on a button while `work` runs, and restores it afterwards, even on failure.
  HH.busy = async function (button, work) {
    if (!button) return work();
    button.classList.add('is-loading');
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    try {
      return await work();
    } finally {
      button.classList.remove('is-loading');
      button.disabled = false;
      button.removeAttribute('aria-busy');
    }
  };

  // ---------- Pets and moods ----------

  HH.moodCopy = {
    happy: { label: '😄 Happy', line: "You're on a roll. Keep it going!" },
    okay: { label: '🙂 Okay', line: 'Nice start. One more tick?' },
    sad: { label: '💧 Sad', line: 'I miss you a little. Log something?' }
  };

  // ---------- Service worker and reminders ----------

  HH.registerWorker = function () {
    if (!('serviceWorker' in navigator)) return Promise.resolve(null);
    return navigator.serviceWorker.register('/sw.js').catch(() => null);
  };

  HH.reminders = {
    supported() {
      return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
    },

    async current() {
      if (!this.supported()) return null;
      const registration = await navigator.serviceWorker.getRegistration();
      return registration ? registration.pushManager.getSubscription() : null;
    },

    async enable() {
      if (!this.supported()) {
        throw new Error('Reminders need a browser with notifications. On iPhone, add this page to your Home Screen first.');
      }
      // A refusal the browser has already recorded is final for the app: it is not asked again.
      if (Notification.permission === 'denied') {
        throw new Error('Notifications are blocked for this site. Allow them in your browser settings, then turn reminders on again.');
      }
      const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
      if (permission !== 'granted') {
        throw new Error('Notifications were not allowed. Reminders stay off until you allow them.');
      }
      const registration = await HH.registerWorker();
      if (!registration) throw new Error('Reminders could not start in this browser.');
      await navigator.serviceWorker.ready;

      const { publicKey } = await HH.api('GET', '/api/push/key');
      if (!publicKey) throw new Error('The reminder service is not set up yet.');

      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToBytes(publicKey)
        });
      }
      await this.refresh(subscription);
      return subscription;
    },

    // Re-sends the subscription so the server always knows this device's time zone.
    async refresh(subscription) {
      await HH.api('POST', '/api/push/subscribe', {
        subscription: subscription.toJSON(),
        timezone: HH.timeZone()
      });
    },

    async disable() {
      const subscription = await this.current();
      if (!subscription) return;
      await HH.api('POST', '/api/push/unsubscribe', { endpoint: subscription.endpoint });
      await subscription.unsubscribe();
    },

    async test() {
      return HH.api('POST', '/api/push/test', {});
    }
  };

  function urlBase64ToBytes(base64) {
    const padding = '='.repeat((4 - (base64.length % 4)) % 4);
    const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(raw, (char) => char.charCodeAt(0));
  }

  HH.registerWorker();
})();
