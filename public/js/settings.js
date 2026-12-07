// Profile and personalisation settings. Each control saves on its own, so there is no big form to lose.
(function () {
  'use strict';

  const THEME_OPTIONS = [
    { value: 'light', label: 'Original light', text: 'The bright paper look Flourish started with.' },
    { value: 'dark', label: 'Cosy dark', text: 'Deep violet evenings, easy on the eyes.' },
    { value: 'contrast', label: 'High contrast', text: 'Black, white and yellow edges for the clearest reading.' }
  ];
  const MOTION_OPTIONS = [
    { value: 'system', label: 'Follow my device' },
    { value: 'reduced', label: 'Reduce motion' }
  ];
  const TEXT_OPTIONS = [
    { value: 'normal', label: 'Standard' },
    { value: 'large', label: 'Larger' }
  ];
  const SUPPORT_OPTIONS = [
    { value: 'gentle', label: 'Gentle encouragement' },
    { value: 'structured', label: 'Structured accountability' }
  ];

  const state = {
    user: null,
    prefs: null,
    options: null,     // goalAreas, obstacles, preferredTimes, motivations, availableMinutes from the server
    roster: [],
    busy: false
  };

  const $ = (selector) => document.querySelector(selector);
  const el = {
    alert: $('[data-alert]'),
    status: $('[data-status]'),
    name: $('#set-name'),
    profileForm: $('[data-profile-form]'),
    avatars: $('[data-avatars]'),
    goals: $('[data-goals]'),
    support: $('[data-support]'),
    motivation: $('[data-motivation]'),
    minutes: $('[data-minutes]'),
    obstacles: $('[data-obstacles]'),
    times: $('[data-times]'),
    companions: $('[data-companions]'),
    gentle: $('[data-gentle]'),
    reminders: $('[data-reminders]'),
    quietStart: $('[data-quiet-start]'),
    quietEnd: $('[data-quiet-end]'),
    quietClear: $('[data-quiet-clear]'),
    logHours: $('[data-log-hours]'),
    weeklySummary: $('[data-weekly-summary]'),
    companionMessages: $('[data-companion-messages]'),
    achievementAlerts: $('[data-achievement-alerts]'),
    comebackReminders: $('[data-comeback-reminders]'),
    permissionNote: $('[data-permission-note]'),
    timezone: $('[data-timezone]'),
    timezoneDevice: $('[data-timezone-device]'),
    themes: $('[data-themes]'),
    text: $('[data-text]'),
    motion: $('[data-motion]'),
    sound: $('[data-sound]'),
    exportButton: $('[data-export]'),
    deleteOpen: $('[data-delete-open]'),
    deleteDialog: $('[data-delete-dialog]'),
    deleteForm: $('[data-delete-form]'),
    deleteError: $('[data-delete-error]'),
    deleteCancel: $('[data-delete-cancel]'),
    deleteConfirm: $('[data-delete-confirm]'),
    deletePassword: $('#delete-password'),
    deleteConfirmInput: $('#delete-confirm')
  };

  function make(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function alertError(message) {
    el.alert.textContent = message || '';
    el.alert.hidden = !message;
    if (message) el.status.textContent = '';
  }

  function saved(message) {
    alertError('');
    el.status.textContent = message || 'Saved.';
    clearTimeout(saved.timer);
    saved.timer = setTimeout(() => { el.status.textContent = ''; }, 2500);
  }

  async function run(work, message) {
    if (state.busy) return;
    state.busy = true;
    alertError('');
    try {
      await work();
      if (message !== false) saved(typeof message === 'string' ? message : undefined);
    } catch (error) {
      alertError(error.message);
      // Re-read everything so the screen never shows a change the server did not keep.
      await loadAll().catch(() => {});
    } finally {
      state.busy = false;
    }
  }

  async function savePrefs(partial, message) {
    const res = await HH.api('PUT', '/api/preferences', partial);
    state.prefs = res.preferences;
    if (message !== false) saved(message);
  }

  // A group of toggle-like buttons or radio cards. Each option is { value, label, text? }.
  function choices(container, options, selected, onPick, name, type) {
    container.replaceChildren();
    options.forEach((option) => {
      const id = `${name}-${option.value}`;
      const input = document.createElement('input');
      input.type = type;
      input.name = name;
      input.id = id;
      input.value = option.value;
      input.checked = type === 'checkbox' ? selected.includes(option.value) : selected === option.value;
      input.addEventListener('change', () => {
        if (type === 'checkbox') {
          const next = input.checked ? [...selected, option.value] : selected.filter((item) => item !== option.value);
          onPick(next);
        } else {
          onPick(option.value);
        }
      });
      const label = make('label', 'set-choice');
      label.htmlFor = id;
      label.append(make('span', '', option.label));
      if (option.text) label.append(make('span', 'set-choice-text', option.text));
      container.append(input, label);
    });
  }

  // Multi-select chips use the same inputs, styled as chips.
  function chipList(container, options, selected, onChange, name) {
    choices(container, options, selected, onChange, name, 'checkbox');
    container.classList.add('set-chips');
  }

  function renderPrefs() {
    const p = state.prefs;
    chipList(el.goals, state.options.goalAreas, p.goals, (next) => run(() => savePrefs({ goals: next })), 'goal');
    choices(el.support, SUPPORT_OPTIONS, p.supportStyle, (value) => run(() => savePrefs({ supportStyle: value })), 'support', 'radio');
    chipList(el.motivation, state.options.motivations, p.motivation, (next) => run(() => savePrefs({ motivation: next })), 'motivation');
    const minuteOptions = [...state.options.availableMinutes.map((value) => ({ value: String(value), label: `${value} minutes` })), { value: 'unsure', label: 'Not sure yet' }];
    choices(el.minutes, minuteOptions, p.availableMinutes === null ? 'unsure' : String(p.availableMinutes), (value) => {
      run(() => savePrefs({ availableMinutes: value === 'unsure' ? null : Number(value) }));
    }, 'minutes', 'radio');
    chipList(el.obstacles, state.options.obstacles, p.obstacles, (next) => run(() => savePrefs({ obstacles: next })), 'obstacle');
    chipList(el.times, state.options.preferredTimes, p.preferredTimes, (next) => run(() => savePrefs({ preferredTimes: next })), 'time');

    el.reminders.checked = Boolean(p.remindersOn);
    el.logHours.value = String(p.logReminderHours ?? 2);
    el.weeklySummary.checked = Boolean(p.weeklySummaryOn);
    el.companionMessages.checked = p.companionMessagesOn !== false;
    el.achievementAlerts.checked = p.achievementAlertsOn !== false;
    el.comebackReminders.checked = p.comebackRemindersOn !== false;
    showPermission();
    el.quietStart.value = p.quietStart || '';
    el.quietEnd.value = p.quietEnd || '';
    el.sound.checked = Boolean(p.soundOn);

    choices(el.themes, THEME_OPTIONS, p.theme, (value) => run(async () => {
      await savePrefs({ theme: value }, false);
      applyLocal({ theme: value });
    }, 'Theme saved.'), 'theme', 'radio');
    el.themes.querySelectorAll('.set-choice').forEach((label) => label.classList.add('set-theme'));
    choices(el.text, TEXT_OPTIONS, p.textSize, (value) => run(async () => {
      await savePrefs({ textSize: value }, false);
      applyLocal({ textSize: value });
    }, 'Text size saved.'), 'text', 'radio');
    choices(el.motion, MOTION_OPTIONS, p.motion, (value) => run(async () => {
      await savePrefs({ motion: value }, false);
      applyLocal({ motion: value });
    }, 'Animation setting saved.'), 'motion', 'radio');

    el.timezone.value = p.timezone || browserZone();
  }

  function applyLocal(change) {
    const current = state.prefs;
    HH.applyAppearance({
      theme: change.theme || current.theme,
      motion: change.motion || current.motion,
      textSize: change.textSize || current.textSize
    });
  }

  function browserZone() {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch (error) {
      return 'UTC';
    }
  }

  function renderProfile() {
    el.name.value = state.user.name;
    el.avatars.replaceChildren();
    const options = [{ kind: 'butterfly', label: 'Butterfly', src: 'assets/brand/flourish-butterfly.png' }, ...state.roster.map((pet) => ({ kind: pet.kind, label: pet.label, src: pet.src }))];
    options.forEach((option) => {
      const button = make('button', 'set-avatar');
      button.type = 'button';
      button.setAttribute('role', 'radio');
      const chosen = (state.user.avatar || 'butterfly') === option.kind;
      button.setAttribute('aria-checked', String(chosen));
      button.setAttribute('aria-label', option.label);
      const img = document.createElement('img');
      img.src = option.src;
      img.alt = '';
      button.append(img);
      button.addEventListener('click', () => run(async () => {
        const res = await HH.api('PATCH', '/api/profile', { avatar: option.kind });
        state.user = { ...state.user, avatar: res.user ? res.user.avatar : option.kind };
        renderProfile();
      }, 'Avatar saved.'));
      el.avatars.append(button);
    });
  }

  function renderCompanions() {
    el.companions.replaceChildren();
    state.roster.forEach((pet) => {
      const item = make('li', `set-companion${pet.active ? ' is-active' : ''}`);
      const img = document.createElement('img');
      img.src = pet.src;
      img.alt = '';
      item.append(img);
      if (!pet.owned) {
        item.append(make('strong', '', pet.label), make('span', 'hh-help', pet.focus));
        const adopt = make('button', 'hh-btn hh-btn--ghost hh-btn--sm', `Adopt ${pet.label}`);
        adopt.type = 'button';
        adopt.addEventListener('click', () => run(async () => {
          await HH.api('POST', '/api/companions', { kind: pet.kind });
          await reloadRoster();
        }, `${pet.label} has joined you.`));
        item.append(adopt);
      } else {
        const body = make('div', 'set-companion-body');
        const label = make('label', 'hh-field');
        label.append(make('span', 'hh-label', `${pet.label}'s name`));
        const input = document.createElement('input');
        input.className = 'hh-input';
        input.maxLength = 20;
        input.value = pet.name || pet.label;
        label.append(input);
        const row = make('div', 'set-row');
        const rename = make('button', 'hh-btn hh-btn--ghost hh-btn--sm', 'Save name');
        rename.type = 'button';
        rename.addEventListener('click', () => run(async () => {
          await HH.api('PATCH', `/api/companions/${pet.id}`, { name: input.value.trim() });
          await reloadRoster();
        }, 'Name saved.'));
        row.append(rename);
        if (pet.active) {
          row.append(make('span', 'hh-badge hh-badge--mint', 'Active companion'));
        } else {
          const make_active = make('button', 'hh-btn hh-btn--primary hh-btn--sm', 'Make active');
          make_active.type = 'button';
          make_active.addEventListener('click', () => run(async () => {
            await HH.api('POST', `/api/companions/${pet.id}/activate`, {});
            await reloadRoster();
          }, `${pet.name || pet.label} is now your companion.`));
          row.append(make_active);
        }
        body.append(label, row);
        item.append(body);
      }
      el.companions.append(item);
    });
  }

  async function reloadRoster() {
    const res = await HH.api('GET', '/api/companions');
    state.roster = res.roster;
    renderCompanions();
    renderProfile();
  }

  function timeZones() {
    if (typeof Intl.supportedValuesOf === 'function') {
      try { return Intl.supportedValuesOf('timeZone'); } catch (error) { /* fall through */ }
    }
    return ['UTC', 'Africa/Johannesburg', 'Europe/London', 'Europe/Paris', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'Asia/Kolkata', 'Asia/Singapore', 'Australia/Sydney'];
  }

  function renderTimezones() {
    const zones = timeZones();
    const current = state.prefs.timezone || browserZone();
    if (!zones.includes(current)) zones.unshift(current);
    el.timezone.replaceChildren(...zones.map((zone) => {
      const option = make('option', '', zone.replace(/_/g, ' '));
      option.value = zone;
      return option;
    }));
    el.timezone.value = current;
  }

  async function loadAll() {
    const [session, prefs, roster] = await Promise.all([
      HH.session(),
      HH.api('GET', '/api/preferences'),
      HH.api('GET', '/api/companions')
    ]);
    state.user = session.user;
    state.prefs = prefs.preferences;
    state.options = prefs;
    state.roster = roster.roster;
    HH.setupNav(session, 'settings');
    el.gentle.checked = Boolean(state.user.gentleMode);
    renderProfile();
    renderCompanions();
    renderPrefs();
    renderTimezones();
  }

  // ---------- Profile ----------

  el.profileForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const name = el.name.value.trim();
    if (!name) {
      alertError('Your name cannot be empty.');
      return;
    }
    run(async () => {
      const res = await HH.api('PATCH', '/api/profile', { name });
      state.user = { ...state.user, name: res.user ? res.user.name : name };
      document.querySelectorAll('[data-user-name]').forEach((node) => { node.textContent = `Hi, ${state.user.name.split(' ')[0]}`; });
    }, 'Name saved.');
  });

  // ---------- Gentle Mode, reminders, quiet hours, timezone, sound ----------

  el.gentle.addEventListener('change', () => run(async () => {
    await HH.api('POST', '/api/settings', { gentleMode: el.gentle.checked });
    state.user = { ...state.user, gentleMode: el.gentle.checked };
  }, el.gentle.checked ? 'Gentle Mode is on.' : 'Gentle Mode is off.'));

  el.reminders.addEventListener('change', () => run(() => savePrefs({ remindersOn: el.reminders.checked }),
    el.reminders.checked ? 'Reminders are on.' : 'Reminders are paused.'));

  // Notifications the browser has been refused stay refused: the app does not ask again, and says where to change it.
  function showPermission() {
    const denied = typeof Notification !== 'undefined' && Notification.permission === 'denied';
    el.permissionNote.hidden = !denied;
    el.permissionNote.textContent = denied
      ? 'Notifications are blocked for this site in your browser, so reminders cannot reach this device. Allow them in your browser settings to receive them.'
      : '';
  }

  function quietChanged() {
    const start = el.quietStart.value;
    const end = el.quietEnd.value;
    if (Boolean(start) !== Boolean(end)) {
      alertError('Set both times for quiet hours, or clear them.');
      return;
    }
    run(() => savePrefs({ quietStart: start || null, quietEnd: end || null }), start ? 'Quiet hours saved.' : 'Quiet hours cleared.');
  }
  el.quietStart.addEventListener('change', quietChanged);
  el.logHours.addEventListener('change', () => run(() => savePrefs({ logReminderHours: Number(el.logHours.value) }), 'Reminder frequency saved.'));
  el.weeklySummary.addEventListener('change', () => run(() => savePrefs({ weeklySummaryOn: el.weeklySummary.checked }),
    el.weeklySummary.checked ? 'Weekly summary is on.' : 'Weekly summary is off.'));
  el.companionMessages.addEventListener('change', () => run(() => savePrefs({ companionMessagesOn: el.companionMessages.checked }),
    'Reminder wording saved.'));
  el.achievementAlerts.addEventListener('change', () => run(() => savePrefs({ achievementAlertsOn: el.achievementAlerts.checked }),
    'Achievement alerts saved.'));
  el.comebackReminders.addEventListener('change', () => run(() => savePrefs({ comebackRemindersOn: el.comebackReminders.checked }),
    'Welcome-back reminder saved.'));
  el.quietEnd.addEventListener('change', quietChanged);
  el.quietClear.addEventListener('click', () => {
    el.quietStart.value = '';
    el.quietEnd.value = '';
    run(() => savePrefs({ quietStart: null, quietEnd: null }), 'Quiet hours cleared.');
  });

  el.timezone.addEventListener('change', () => run(() => savePrefs({ timezone: el.timezone.value }), 'Time zone saved.'));
  el.timezoneDevice.addEventListener('click', () => {
    const zone = browserZone();
    run(async () => {
      await savePrefs({ timezone: zone }, false);
      renderTimezones();
    }, `Time zone set to ${zone.replace(/_/g, ' ')}.`);
  });

  el.sound.addEventListener('change', () => run(() => savePrefs({ soundOn: el.sound.checked }),
    el.sound.checked ? 'Sounds are on.' : 'Sounds are off.'));

  // ---------- Your data ----------

  el.exportButton.addEventListener('click', async () => {
    if (state.busy) return;
    state.busy = true;
    el.exportButton.disabled = true;
    alertError('');
    try {
      const response = await fetch('/api/account/export', { credentials: 'same-origin' });
      if (!response.ok) throw new Error('The export could not be made. Please try again.');
      const blob = await response.blob();
      const disposition = response.headers.get('Content-Disposition') || '';
      const match = /filename="([^"]+)"/.exec(disposition);
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = match ? match[1] : 'flourish-export.json';
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      saved('Your data is downloading.');
    } catch (error) {
      alertError(error.message);
    } finally {
      state.busy = false;
      el.exportButton.disabled = false;
    }
  });

  // ---------- Delete account ----------

  function openDelete() {
    el.deleteError.hidden = true;
    el.deletePassword.value = '';
    el.deleteConfirmInput.value = '';
    if (typeof el.deleteDialog.showModal === 'function') {
      el.deleteDialog.showModal();
    } else {
      el.deleteDialog.setAttribute('open', '');
    }
    el.deletePassword.focus();
  }

  function closeDelete() {
    if (typeof el.deleteDialog.close === 'function') el.deleteDialog.close();
    else el.deleteDialog.removeAttribute('open');
    el.deleteOpen.focus();
  }

  el.deleteOpen.addEventListener('click', openDelete);
  el.deleteCancel.addEventListener('click', closeDelete);
  el.deleteForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (state.busy) return;
    el.deleteError.hidden = true;
    if (el.deleteConfirmInput.value.trim() !== 'DELETE') {
      el.deleteError.textContent = 'Type DELETE in capitals to confirm.';
      el.deleteError.hidden = false;
      return;
    }
    state.busy = true;
    el.deleteConfirm.disabled = true;
    try {
      await HH.api('DELETE', '/api/account', { password: el.deletePassword.value, confirm: el.deleteConfirmInput.value.trim() });
      window.location.replace('login.html');
    } catch (error) {
      el.deleteError.textContent = error.message;
      el.deleteError.hidden = false;
      state.busy = false;
      el.deleteConfirm.disabled = false;
    }
  });

  // ---------- Start ----------

  async function boot() {
    const session = await HH.session();
    if (!session.user) return window.location.replace('login.html');
    if (session.user.onboarded === false) return window.location.replace('onboarding.html');
    await loadAll();
  }

  boot().catch((error) => alertError(error.message || 'Settings could not be loaded. Please try again.'));
})();
