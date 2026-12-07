// The focus page: start a timed session, pause, resume and stop it, and see what the companion is doing.
// Time shown on screen is worked out from the server's timestamps plus the time since the last reply, so a tab that
// was in the background (where timers are throttled) still shows the right time. The page built with DOM methods only.
(function () {
  'use strict';

  const $ = (selector) => document.querySelector(selector);
  const $$ = (selector) => Array.from(document.querySelectorAll(selector));
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  };
  const RING_RADIUS = 88;
  const RING_LENGTH = 2 * Math.PI * RING_RADIUS;
  const ACTIVITY = {
    study: { figure: '📖', verb: 'studying' },
    read: { figure: '📚', verb: 'reading' },
    relax: { figure: '🌿', verb: 'relaxing' },
    sleep: { figure: '😴', verb: 'napping' }
  };
  const MUTE_KEY = 'hh-focus-muted';

  let snapshot = null; // { session, received } where received is the local time of the reply
  let companionName = null;
  let habits = [];
  let busy = false;
  let lastSync = 0;
  let syncing = false;
  let ambient = null;
  let audio = null;
  let muted = readMuted();

  function readMuted() {
    try {
      return window.localStorage.getItem(MUTE_KEY) === '1';
    } catch (error) {
      return false;
    }
  }

  function saveMuted(value) {
    try {
      window.localStorage.setItem(MUTE_KEY, value ? '1' : '0');
    } catch (error) {
      // Storage can be blocked. The mute still works for this visit.
    }
  }

  function showError(message) {
    const alert = $('[data-alert]');
    alert.textContent = message || '';
    alert.hidden = !message;
  }

  function clientKey() {
    const bytes = new Uint8Array(12);
    window.crypto.getRandomValues(bytes);
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  }

  // Remaining time as m:ss. Rounds up, so the display reads 25:00 at the start and 0:00 only at the end.
  function clock(ms) {
    const total = Math.max(0, Math.ceil(ms / 1000));
    const minutes = Math.floor(total / 60);
    const seconds = total % 60;
    return `${minutes}:${String(seconds).padStart(2, '0')}`;
  }

  // What the timer reads right now, from the last server reply and the local time since then.
  function live() {
    if (!snapshot || !snapshot.session || !snapshot.session.timer) return null;
    const { session, received } = snapshot;
    const timer = session.timer;
    const running = session.status === 'running';
    const elapsedMs = Math.min(timer.totalMs, timer.elapsedMs + (running ? Math.max(0, Date.now() - received) : 0));
    const phase = elapsedMs >= timer.totalMs ? 'done' : elapsedMs < timer.focusMs ? 'focus' : 'break';
    return {
      session,
      running,
      phase,
      elapsedMs,
      focusMs: timer.focusMs,
      totalMs: timer.totalMs,
      focusRemainingMs: Math.max(0, timer.focusMs - elapsedMs),
      remainingMs: Math.max(0, timer.totalMs - elapsedMs)
    };
  }

  function setRing(state) {
    const ring = $('[data-progress]');
    let fraction;
    if (state.phase === 'focus') fraction = state.elapsedMs / state.focusMs;
    else if (state.phase === 'break') {
      const breakMs = state.totalMs - state.focusMs;
      fraction = breakMs > 0 ? (state.elapsedMs - state.focusMs) / breakMs : 1;
    } else fraction = 1;
    ring.style.strokeDasharray = String(RING_LENGTH);
    ring.style.strokeDashoffset = String(RING_LENGTH * (1 - Math.min(1, Math.max(0, fraction))));
  }

  function companionLine(state) {
    const name = companionName || 'Your companion';
    if (state.phase === 'done') return 'Well done. Your companion is pleased with you.';
    if (!state.running) return `Paused. ${name} is waiting for you.`;
    if (state.phase === 'break') return 'Break time. Stretch, sip some water, and look away from the screen.';
    const activity = ACTIVITY[state.session.companionActivity] ?? ACTIVITY.study;
    return `${name} is ${activity.verb} beside you.`;
  }

  function render() {
    const state = live();
    const setup = $('[data-setup]');
    const liveSection = $('[data-live]');
    if (!state) {
      liveSection.hidden = true;
      if (!$('[data-summary-card]').hidden) return;
      setup.hidden = false;
      return;
    }
    setup.hidden = true;
    $('[data-summary-card]').hidden = true;
    liveSection.hidden = false;

    const activity = ACTIVITY[state.session.companionActivity] ?? ACTIVITY.study;
    $('[data-phase]').textContent = state.phase === 'break' ? 'Break' : state.phase === 'done' ? 'Finished' : 'Focus';
    $('[data-time]').textContent = clock(state.phase === 'focus' ? state.focusRemainingMs : state.remainingMs);
    $('[data-time]').setAttribute('aria-label', state.phase === 'break' ? 'Break time remaining' : 'Focus time remaining');
    $('[data-status]').textContent = state.running ? '' : 'Paused';
    setRing(state);
    $('[data-companion-figure]').textContent = activity.figure;
    $('[data-companion]').dataset.activity = state.session.companionActivity;
    $('[data-companion-text]').textContent = companionLine(state);
    $('[data-linked]').textContent = state.session.habitName
      ? `Linked to “${state.session.habitName}”. Focus time is recorded as it runs.`
      : 'Not linked to a habit. Your time is still kept in your history.';

    $('[data-pause]').hidden = !state.running;
    $('[data-resume]').hidden = state.running;
    $('[data-stop]').hidden = state.phase === 'done';
  }

  function tick() {
    const state = live();
    if (!state) return;
    render();
    // Asks the server to settle a finished timer. The short wait stops a clock disagreement from causing a request storm.
    if (state.phase === 'done' && state.running && Date.now() - lastSync > 1000) sync();
    else if (state.running && Date.now() - lastSync > 15000) sync();
  }

  function showSummary(text) {
    $('[data-live]').hidden = true;
    $('[data-setup]').hidden = true;
    $('[data-summary-text]').textContent = text;
    $('[data-summary-card]').hidden = false;
  }

  async function sync() {
    if (syncing) return;
    syncing = true;
    try {
      const previous = snapshot && snapshot.session ? snapshot.session : null;
      const reply = await HH.api('GET', '/api/focus/active');
      lastSync = Date.now();
      if (reply.session) {
        snapshot = { session: reply.session, received: Date.now() };
        if (!ambient && reply.session.status === 'running') playAmbient(currentSound());
        render();
        return;
      }
      stopAmbient();
      if (previous) {
        await finishedSummary(previous);
      } else {
        snapshot = null;
        render();
      }
      await loadHistory();
    } catch (error) {
      showError(error.message || 'Your focus session could not be checked. It is still running on the server.');
    } finally {
      syncing = false;
    }
  }

  async function finishedSummary(previous) {
    snapshot = null;
    const history = await HH.api('GET', '/api/focus/history');
    const row = history.sessions.find((item) => item.id === previous.id);
    if (!row) return render();
    if (row.status === 'completed') {
      const linked = row.habitName ? ` Added to “${row.habitName}”.` : '';
      showSummary(`Focus complete: ${row.creditedMinutes} minutes.${linked} Well done.`);
    } else {
      showSummary(`You stopped after ${row.creditedMinutes} minutes. That time is kept, and nothing is lost by stopping early.`);
    }
  }

  function currentSound() {
    const choice = document.querySelector('input[name="sound"]:checked');
    return choice ? choice.value : 'none';
  }

  // Ambient sound is generated in the browser, so nothing is downloaded. It starts from a button press (browsers
  // require one) and stops when the session pauses, ends or is muted.
  function audioContext() {
    if (audio) return audio;
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return null;
    audio = new Context();
    return audio;
  }

  function noiseBuffer(context, kind) {
    const length = context.sampleRate * 2;
    const buffer = context.createBuffer(1, length, context.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < length; i += 1) {
      const white = Math.random() * 2 - 1;
      if (kind === 'brown') {
        last = (last + 0.02 * white) / 1.02;
        data[i] = last * 3.5;
      } else {
        data[i] = white;
      }
    }
    return buffer;
  }

  function playAmbient(kind) {
    stopAmbient();
    if (kind !== 'rain' && kind !== 'brown') return;
    const context = audioContext();
    if (!context) return;
    if (context.state === 'suspended') context.resume();
    const source = context.createBufferSource();
    source.buffer = noiseBuffer(context, kind);
    source.loop = true;
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = kind === 'rain' ? 1400 : 320;
    const gain = context.createGain();
    gain.gain.value = muted ? 0 : (kind === 'rain' ? 0.1 : 0.16);
    source.connect(filter).connect(gain).connect(context.destination);
    source.start();
    ambient = { source, gain, level: kind === 'rain' ? 0.1 : 0.16 };
  }

  function stopAmbient() {
    if (!ambient) return;
    try {
      ambient.source.stop();
    } catch (error) {
      // Already stopped.
    }
    ambient = null;
  }

  function setMuted(value) {
    muted = value;
    saveMuted(value);
    if (ambient) ambient.gain.gain.value = value ? 0 : ambient.level;
    const button = $('[data-mute]');
    button.textContent = value ? 'Unmute sound' : 'Mute sound';
    button.setAttribute('aria-pressed', String(value));
  }

  function setBusy(button, value) {
    busy = value;
    if (button) button.disabled = value;
  }

  async function start(event) {
    event.preventDefault();
    if (busy) return;
    const choice = document.querySelector('input[name="focus"]:checked');
    let focusMinutes = choice ? choice.value : '25';
    if (focusMinutes === 'custom') focusMinutes = $('[data-custom-minutes]').value;
    const minutes = Number(focusMinutes);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 240) {
      showError('Choose a focus time from 1 to 240 minutes.');
      return;
    }
    const habit = $('[data-habit]').value;
    const sound = currentSound();
    const button = $('[data-start]');
    showError('');
    setBusy(button, true);
    try {
      const body = {
        clientKey: clientKey(),
        focusMinutes: minutes,
        breakMinutes: Number($('[data-break]').value),
        companionActivity: document.querySelector('input[name="companionActivity"]:checked')?.value ?? 'study',
        habitId: habit ? Number(habit) : null
      };
      const reply = await HH.api('POST', '/api/focus', body);
      snapshot = { session: reply.session, received: Date.now() };
      lastSync = Date.now();
      playAmbient(sound);
      render();
    } catch (error) {
      showError(error.message || 'The session could not start. Please try again.');
      await sync();
    } finally {
      setBusy(button, false);
    }
  }

  async function act(path, button) {
    if (busy || !snapshot || !snapshot.session) return;
    setBusy(button, true);
    showError('');
    try {
      const reply = await HH.api('POST', `/api/focus/${snapshot.session.id}/${path}`, {});
      snapshot = { session: reply.session, received: Date.now() };
      lastSync = Date.now();
      if (path === 'pause' || path === 'stop') stopAmbient();
      if (path === 'resume') playAmbient(currentSound());
      if (path === 'stop') {
        stopAmbient();
        await finishedSummary(reply.session);
        await loadHistory();
        return;
      }
      render();
    } catch (error) {
      showError(error.message || 'That did not work. Please try again.');
      await sync();
    } finally {
      setBusy(button, false);
    }
  }

  async function loadHistory() {
    const list = $('[data-history]');
    try {
      const reply = await HH.api('GET', '/api/focus/history');
      list.replaceChildren();
      if (reply.sessions.length === 0) {
        list.append(el('li', 'focus-empty', 'No finished sessions yet. Your first one will show here.'));
        return;
      }
      for (const row of reply.sessions.slice(0, 20)) {
        const item = el('li', 'focus-row');
        item.dataset.status = row.status;
        const when = row.endedAt || row.startedAt;
        const date = new Date(when);
        const label = Number.isNaN(date.getTime()) ? row.day : date.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
        item.append(el('span', 'focus-row-when', label));
        item.append(el('span', 'focus-row-what', row.habitName ? `${row.habitName}` : 'Focus only'));
        item.append(el('span', 'focus-row-minutes', `${row.creditedMinutes} min`));
        item.append(el('span', 'focus-row-status', row.status === 'completed' ? 'Finished' : 'Stopped early'));
        list.append(item);
      }
    } catch (error) {
      showError(error.message || 'Your history could not be loaded.');
    }
  }

  function fillHabits(items) {
    const select = $('[data-habit]');
    const kept = select.firstElementChild;
    select.replaceChildren(kept);
    for (const habit of items) {
      const note = habit.habitType === 'duration' ? 'counts toward goal' : 'history only';
      const option = el('option', '', `${habit.emoji ?? ''} ${habit.name} (${note})`.trim());
      option.value = String(habit.id);
      select.append(option);
    }
    const preset = new URLSearchParams(window.location.search).get('habit');
    if (preset && items.some((habit) => String(habit.id) === preset)) select.value = preset;
  }

  function wireCustom() {
    const custom = $('[data-custom]');
    for (const radio of $$('input[name="focus"]')) {
      radio.addEventListener('change', () => {
        custom.hidden = radio.value !== 'custom' || !radio.checked;
      });
    }
  }

  async function loadToday() {
    try {
      const data = await HH.api('GET', '/api/today');
      companionName = data.companion ? data.companion.name : null;
      habits = (data.habits || []).filter((habit) => habit.kind === 'habit');
      fillHabits(habits);
    } catch (error) {
      showError(error.message || 'Your habits could not be loaded.');
    }
  }

  async function boot() {
    const session = await HH.session();
    if (!session.user) return window.location.replace('login.html');
    HH.setupNav(session, 'focus');

    $('[data-form]').addEventListener('submit', start);
    $('[data-pause]').addEventListener('click', (event) => act('pause', event.currentTarget));
    $('[data-resume]').addEventListener('click', (event) => act('resume', event.currentTarget));
    $('[data-stop]').addEventListener('click', (event) => act('stop', event.currentTarget));
    $('[data-mute]').addEventListener('click', () => setMuted(!muted));
    $('[data-again]').addEventListener('click', () => {
      $('[data-summary-card]').hidden = true;
      $('[data-setup]').hidden = false;
    });
    wireCustom();
    setMuted(muted);

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') sync();
    });
    window.addEventListener('focus', () => sync());

    await loadToday();
    await sync();
    await loadHistory();
    setInterval(tick, 250);
  }

  boot().catch((error) => showError(error.message || 'The focus page could not load.'));
})();
