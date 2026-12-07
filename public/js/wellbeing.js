// The optional check-in on Today: how you feel, your energy, what is shaping the day, and an optional reflection.
// Nothing here is required, and nothing is shared. Gentle Mode is only ever suggested here; it is turned on only when the
// person presses the button. Built with DOM methods only.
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
  const DISMISS_KEY = 'hh-gentle-suggest-dismissed';

  const state = {
    day: null,
    today: null,
    mood: null,
    energy: null,
    reasons: new Set(),
    editing: false,
    data: null
  };

  function status(message) {
    $('[data-wb-status]').textContent = message || '';
  }

  function dismissedToday() {
    try {
      return window.localStorage.getItem(DISMISS_KEY) === state.today;
    } catch (error) {
      return false;
    }
  }

  function rememberDismissal() {
    try {
      window.localStorage.setItem(DISMISS_KEY, state.today);
    } catch (error) {
      // Storage can be blocked. The suggestion simply returns on the next visit.
    }
  }

  function choice(label, pressed, onPress, emoji) {
    const button = el('button', 'wb-choice', null);
    button.type = 'button';
    button.setAttribute('aria-pressed', String(pressed));
    if (emoji) button.append(el('span', 'wb-emoji', emoji), document.createTextNode(' '));
    button.append(document.createTextNode(label));
    button.addEventListener('click', onPress);
    return button;
  }

  function drawChoices() {
    const moods = $('[data-wb-moods]');
    moods.replaceChildren();
    for (const mood of state.data.moods) {
      moods.append(choice(mood.label, state.mood === mood.key, () => { state.mood = mood.key; drawChoices(); }, mood.emoji));
    }

    const energy = $('[data-wb-energy]');
    energy.replaceChildren();
    state.data.energyLabels.forEach((label, index) => {
      const level = index + 1;
      energy.append(choice(`${level} ${label}`, state.energy === level, () => { state.energy = level; drawChoices(); }));
    });

    const reasons = $('[data-wb-reasons]');
    reasons.replaceChildren();
    for (const reason of state.data.reasons) {
      reasons.append(choice(reason.label, state.reasons.has(reason.key), () => {
        if (state.reasons.has(reason.key)) state.reasons.delete(reason.key);
        else state.reasons.add(reason.key);
        drawChoices();
      }));
    }
  }

  function showForm(show) {
    state.editing = show;
    $('[data-wb-form]').hidden = !show;
    $('[data-wb-summary]').hidden = show || !state.data.checkin;
  }

  function fillFromCheckin(checkin) {
    state.mood = checkin ? checkin.mood : null;
    state.energy = checkin ? checkin.energy : null;
    state.reasons = new Set(checkin ? checkin.reasons : []);
    $('[data-wb-note]').value = checkin && checkin.note ? checkin.note : '';
    drawChoices();
  }

  function render(data) {
    state.data = data;
    state.day = data.day;
    const checkin = data.checkin;

    const message = $('[data-wb-message]');
    message.textContent = data.message || '';
    message.hidden = !data.message;

    const summary = $('[data-wb-summary-text]');
    if (checkin) {
      const reasons = checkin.reasons.length
        ? ` · ${checkin.reasons.map((key) => (data.reasons.find((reason) => reason.key === key) || { label: key }).label).join(', ')}`
        : '';
      summary.textContent = `Today: ${checkin.moodEmoji} ${checkin.moodLabel}, energy ${checkin.energyLabel.toLowerCase()}${reasons}.`;
    }
    fillFromCheckin(checkin);
    showForm(!checkin);

    const suggest = $('[data-wb-suggest]');
    suggest.hidden = !data.suggestGentle || dismissedToday();

    const reflectCard = $('[data-wb-reflect-card]');
    reflectCard.hidden = false;
    const reflection = data.reflection;
    $('[data-wb-went-well]').value = reflection && reflection.wentWell ? reflection.wentWell : '';
    $('[data-wb-challenging]').value = reflection && reflection.challenging ? reflection.challenging : '';
    $('[data-wb-improve]').value = reflection && reflection.improve ? reflection.improve : '';
    if (reflection && reflection.skipped) reflectCard.open = false;
  }

  async function load() {
    const data = await HH.api('GET', '/api/wellbeing');
    state.today = HH.today();
    $('[data-wellbeing-panel]').hidden = false;
    render(data);
  }

  async function saveCheckin(event) {
    event.preventDefault();
    if (!state.mood || !state.energy) {
      status('Choose a mood and an energy level to save your check-in.');
      return;
    }
    const button = $('[data-wb-save]');
    button.disabled = true;
    try {
      await HH.api('PUT', `/api/checkins/${state.day}`, {
        mood: state.mood,
        energy: state.energy,
        reasons: Array.from(state.reasons),
        note: $('[data-wb-note]').value.trim() || null
      });
      status('Saved. Thank you for checking in.');
      await load();
    } catch (error) {
      status(error.message || 'Your check-in could not be saved. Please try again.');
    } finally {
      button.disabled = false;
    }
  }

  async function deleteCheckin() {
    if (!window.confirm('Delete today\'s check-in? This cannot be undone.')) return;
    try {
      await HH.api('DELETE', `/api/checkins/${state.day}`);
      status('Check-in deleted.');
      await load();
    } catch (error) {
      status(error.message || 'The check-in could not be deleted.');
    }
  }

  async function saveReflection(event, skip) {
    if (event) event.preventDefault();
    const body = skip
      ? { skip: true }
      : {
        wentWell: $('[data-wb-went-well]').value.trim(),
        challenging: $('[data-wb-challenging]').value.trim(),
        improve: $('[data-wb-improve]').value.trim()
      };
    try {
      await HH.api('PUT', `/api/reflections/${state.day}`, body);
      status(skip ? 'Skipped for today. That is fine.' : 'Reflection saved.');
    } catch (error) {
      status(error.message || 'The reflection could not be saved.');
    }
  }

  async function turnOnGentle() {
    const button = $('[data-wb-gentle-on]');
    button.disabled = true;
    try {
      await HH.api('POST', '/api/settings', { gentleMode: true });
      $('[data-wb-suggest]').hidden = true;
      status('Gentle Mode is on. You can switch it off in Settings at any time.');
    } catch (error) {
      status(error.message || 'Gentle Mode could not be switched on. Please try again.');
    } finally {
      button.disabled = false;
    }
  }

  function wire() {
    $('[data-wb-form]').addEventListener('submit', saveCheckin);
    $('[data-wb-edit]').addEventListener('click', () => { status(''); showForm(true); });
    $('[data-wb-delete]').addEventListener('click', deleteCheckin);
    $('[data-wb-reflect-form]').addEventListener('submit', (event) => saveReflection(event, false));
    $('[data-wb-skip]').addEventListener('click', () => saveReflection(null, true));
    $('[data-wb-gentle-on]').addEventListener('click', turnOnGentle);
    $('[data-wb-gentle-later]').addEventListener('click', () => {
      rememberDismissal();
      $('[data-wb-suggest]').hidden = true;
    });
  }

  async function boot() {
    const session = await HH.session();
    if (!session.user) return;
    if (!$('[data-wellbeing-panel]')) return;
    wire();
    await load();
  }

  boot().catch((error) => status(error.message || 'Your check-in could not load.'));
})();
