// Personalised onboarding: six steps. Each step's answers are kept in memory while the user moves around, and
// saved to the account when they continue. Nothing is added as a habit until the last step.
(function () {
  'use strict';

  const STEP_NAMES = ['Welcome', 'Goals', 'About you', 'Companion', 'Starters', 'Begin'];
  const TOTAL = STEP_NAMES.length;
  const PETS_SRC = ['bunny', 'cat', 'dog', 'panda', 'penguin', 'shiba'].map((kind) => `assets/pets/${kind}.png`);

  const state = {
    step: 1,
    editMode: false,
    busy: false,
    goalAreas: [], obstacles: [], preferredTimes: [], motivations: [], minutesOptions: [],
    goals: [], obstacleChoices: [], timeChoices: [], motivation: [], availableMinutes: null, supportStyle: null,
    pets: [], roster: [],
    companionKind: null, companionName: '',
    starters: [],        // the recommendations on screen: { key, name, emoji, reason, timeOfDay, minutes, added, accepted }
    rejected: [],        // starters the user said no to, kept so they can be brought back
    startersFor: null,   // the answers the starters were chosen for
    error: ''
  };

  const el = {
    body: document.querySelector('[data-body]'),
    steps: document.querySelector('[data-steps]'),
    progressText: document.querySelector('[data-progress-text]'),
    barFill: document.querySelector('[data-bar-fill]'),
    bar: document.querySelector('[data-bar]'),
    alert: document.querySelector('[data-alert]'),
    back: document.querySelector('[data-back]'),
    skip: document.querySelector('[data-skip]'),
    skipTop: document.querySelector('[data-skip-top]'),
    continue: document.querySelector('[data-continue]'),
    transition: document.querySelector('[data-transition]'),
    transitionTitle: document.querySelector('[data-transition-title]')
  };

  function make(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function reduced() {
    return HH.reducedMotion();
  }

  function showError(message) {
    state.error = message || '';
    el.alert.textContent = state.error;
    el.alert.hidden = !state.error;
  }

  function setBusy(busy) {
    state.busy = busy;
    el.continue.disabled = busy;
    el.skip.disabled = busy;
    el.back.disabled = busy;
  }

  // ---------- Chips and choices ----------

  function chip(label, selected, onToggle, extraClass) {
    const button = make('button', `ob-chip${extraClass ? ` ${extraClass}` : ''}`, label);
    button.type = 'button';
    button.setAttribute('aria-pressed', String(selected));
    button.addEventListener('click', () => {
      onToggle();
      render();
    });
    return button;
  }

  function toggleIn(list, key) {
    return list.includes(key) ? list.filter((item) => item !== key) : [...list, key];
  }

  // ---------- Steps ----------

  const renderers = {
    1() {
      const hero = make('div', 'ob-hero');
      const mark = document.createElement('img');
      mark.className = 'ob-hero-mark';
      mark.src = 'assets/brand/flourish-butterfly.png';
      mark.alt = '';
      mark.width = 96;
      mark.height = 96;
      const pets = make('div', 'ob-pets');
      PETS_SRC.forEach((src, index) => {
        const img = document.createElement('img');
        img.src = src;
        img.alt = '';
        img.style.setProperty('--i', String(index));
        pets.append(img);
      });
      hero.append(mark, pets);
      const title = make('h1', 'ob-title', 'Welcome to Flourish');
      title.id = 'ob-title';
      el.body.append(
        hero,
        title,
        make('p', 'ob-lead', 'Everyone grows at their own pace. Flourish helps you keep small, kind habits one day at a time, with a companion beside you that cheers you on and never keeps score.'),
        make('p', 'ob-note', 'This takes about two minutes. Every question is optional, and you can change any answer later in Settings.')
      );
    },

    2() {
      appendTitle('What would you like to grow?', 'Pick as many as you like. You can change these at any time.');
      const group = make('div', 'ob-chips');
      group.setAttribute('role', 'group');
      group.setAttribute('aria-label', 'Growth goals');
      state.goalAreas.forEach((area) => {
        group.append(chip(area.label, state.goals.includes(area.key), () => {
          state.goals = toggleIn(state.goals, area.key);
          state.startersFor = null;
        }));
      });
      el.body.append(group);
    },

    3() {
      appendTitle('A little about you', 'All of this is optional. Skip anything you would rather not answer.');

      const minutes = fieldset('How much time can you give a habit each day?');
      const options = make('div', 'ob-choices');
      const choices = [...state.minutesOptions.map((value) => [value, `${value} minutes`]), ['unsure', 'Not sure yet']];
      choices.forEach(([value, label]) => {
        const id = `minutes-${value}`;
        const input = document.createElement('input');
        input.type = 'radio';
        input.name = 'minutes';
        input.id = id;
        input.value = String(value);
        input.checked = value === 'unsure' ? state.availableMinutes === null : state.availableMinutes === value;
        input.addEventListener('change', () => {
          state.availableMinutes = value === 'unsure' ? null : value;
          state.startersFor = null;
        });
        const label2 = make('label', 'ob-choice', label);
        label2.htmlFor = id;
        options.append(input, label2);
      });
      minutes.append(options);
      el.body.append(minutes);

      const obstacles = fieldset('What usually gets in the way?');
      obstacles.append(chipGroup(state.obstacleChoices, state.obstacles, (key) => {
        state.obstacles = toggleIn(state.obstacles, key);
        state.startersFor = null;
      }));
      el.body.append(obstacles);

      const times = fieldset('When would you prefer to do them?');
      times.append(chipGroup(state.preferredTimes, state.timeChoices, (key) => {
        state.preferredTimes = toggleIn(state.preferredTimes, key);
        state.startersFor = null;
      }));
      el.body.append(times);

      const motivation = fieldset('What keeps you going?');
      motivation.append(chipGroup(state.motivations, state.motivation, (key) => {
        state.motivation = toggleIn(state.motivation, key);
      }));
      el.body.append(motivation);

      const support = fieldset('How would you like to be encouraged?');
      const cards = make('div', 'ob-support');
      [
        ['gentle', 'Gentle encouragement', 'Kind words, room to bend, and one missed day in a streak is forgiven.'],
        ['structured', 'Structured accountability', 'Clear targets, honest check-ins and a plain record of what you did.']
      ].forEach(([value, title, text]) => {
        const id = `support-${value}`;
        const input = document.createElement('input');
        input.type = 'radio';
        input.name = 'support';
        input.id = id;
        input.checked = state.supportStyle === value;
        input.addEventListener('change', () => { state.supportStyle = value; });
        const card = make('label', 'ob-support-card');
        card.htmlFor = id;
        card.append(make('strong', '', title), make('span', '', text));
        cards.append(input, card);
      });
      support.append(cards);
      support.append(make('p', 'ob-help', 'Gentle Mode is still a switch you control. Nothing turns it on for you.'));
      el.body.append(support);
    },

    4() {
      appendTitle('Choose your companion', 'Each one supports you in its own way. You can adopt more later.');
      const grid = make('div', 'ob-pet-grid');
      grid.setAttribute('role', 'radiogroup');
      grid.setAttribute('aria-label', 'Companions');
      state.pets.forEach((pet) => {
        const button = make('button', 'ob-pet');
        button.type = 'button';
        button.setAttribute('role', 'radio');
        button.setAttribute('aria-checked', String(state.companionKind === pet.kind));
        button.dataset.kind = pet.kind;
        const img = document.createElement('img');
        img.src = pet.src;
        img.alt = '';
        button.append(img, make('strong', '', pet.label), make('span', '', pet.focus));
        button.addEventListener('click', () => {
          state.companionKind = pet.kind;
          const owned = state.roster.find((item) => item.kind === pet.kind && item.owned);
          state.companionName = owned ? owned.name : pet.label;
          render();
        });
        grid.append(button);
      });
      el.body.append(grid);

      const chosen = state.pets.find((pet) => pet.kind === state.companionKind);
      const detail = make('div', 'ob-pet-detail');
      if (chosen) {
        detail.append(make('p', 'ob-pet-voice', `${chosen.label} is ${chosen.voice}. It helps with ${chosen.focus}.`));
        const field = make('label', 'hh-field');
        field.append(make('span', 'hh-label', 'Give it a name'));
        const input = document.createElement('input');
        input.className = 'hh-input';
        input.maxLength = 20;
        input.value = state.companionName || chosen.label;
        input.placeholder = chosen.label;
        input.addEventListener('input', () => { state.companionName = input.value; });
        field.append(input, make('span', 'hh-help', 'Up to 20 characters. You can rename it any time.'));
        detail.append(field);
      } else {
        detail.append(make('p', 'ob-help', 'Choose one to continue.'));
      }
      el.body.append(detail);
    },

    5() {
      appendTitle('Your first small habits', 'These fit what you told us. Keep the ones you like, edit their names, or say no to any.');
      if (!state.starters.length) {
        el.body.append(make('p', 'ob-help', 'Looking for ideas that fit you…'));
        return;
      }
      const list = make('ul', 'ob-starters');
      state.starters.forEach((item) => list.append(starterCard(item)));
      el.body.append(list);

      const rejectedCount = state.rejected.length;
      const tools = make('div', 'ob-starter-tools');
      const more = make('button', 'hh-btn hh-btn--ghost hh-btn--sm', 'Show other ideas');
      more.type = 'button';
      more.addEventListener('click', async () => {
    more.disabled = true;
    try {
      await loadStarters(true);
      render();
    } catch (error) {
      showError(error.message || 'New ideas could not be loaded. Please try again.');
      more.disabled = false;
    }
  });
      tools.append(more, make('span', 'ob-help', `${state.starters.filter((item) => item.accepted && !item.added).length} chosen`));
      el.body.append(tools);

      if (rejectedCount) {
        const back = make('div', 'ob-rejected');
        back.append(make('p', 'ob-help', `Not right now (${rejectedCount}): `));
        state.rejected.forEach((item) => {
          const restore = make('button', 'ob-chip', `Bring back ${item.name}`);
          restore.type = 'button';
          restore.addEventListener('click', () => {
            state.rejected = state.rejected.filter((other) => other.key !== item.key);
            state.starters.push({ ...item, accepted: true });
            render();
          });
          back.append(restore);
        });
        el.body.append(back);
      }
    },

    6() {
      appendTitle(state.editMode ? 'Save your changes' : 'Ready to begin', 'Nothing is added until you press the button below.');
      const summary = make('div', 'ob-summary');
      const pet = state.pets.find((item) => item.kind === state.companionKind);
      const companionName = state.companionName || pet?.label || 'Your companion';
      summary.append(make('h2', 'ob-summary-title', 'Your companion'));
      const petLine = make('p', 'ob-summary-line');
      if (pet) {
        const img = document.createElement('img');
        img.src = pet.src;
        img.alt = '';
        img.width = 56;
        img.height = 56;
        petLine.append(img, make('span', '', `${companionName}, the ${pet.label.toLowerCase()}`));
      } else {
        petLine.textContent = 'No companion chosen yet. One will arrive with your first habit.';
      }
      summary.append(petLine);

      const adding = state.starters.filter((item) => item.accepted && !item.added);
      summary.append(make('h2', 'ob-summary-title', `Starter habits (${adding.length})`));
      if (adding.length) {
        const list = make('ul', 'ob-summary-list');
        adding.forEach((item) => list.append(make('li', '', `${item.emoji} ${item.name}`)));
        summary.append(list);
      } else {
        summary.append(make('p', 'ob-help', 'You have none to add right now. You can add habits from the board at any time.'));
      }
      el.body.append(summary);
    }
  };

  function appendTitle(text, lead) {
    const title = make('h1', 'ob-title', text);
    title.id = 'ob-title';
    title.tabIndex = -1;
    el.body.append(title);
    if (lead) el.body.append(make('p', 'ob-lead', lead));
  }

  function fieldset(legend) {
    const set = make('fieldset', 'ob-fieldset');
    set.append(make('legend', 'ob-legend', legend));
    return set;
  }

  function chipGroup(choices, selected, onToggle) {
    const group = make('div', 'ob-chips');
    choices.forEach((choice) => {
      group.append(chip(choice.label, selected.includes(choice.key), () => onToggle(choice.key)));
    });
    return group;
  }

  function starterCard(item) {
    const card = make('li', `ob-starter${item.accepted ? ' is-chosen' : ''}${item.added ? ' is-added' : ''}`);
    const top = make('div', 'ob-starter-top');
    top.append(make('span', 'ob-starter-emoji', item.emoji || '🌱'));
    const text = make('div', 'ob-starter-text');
    if (item.editing) {
      const input = document.createElement('input');
      input.className = 'hh-input';
      input.maxLength = 50;
      input.value = item.name;
      input.setAttribute('aria-label', 'Habit name');
      input.addEventListener('input', () => { item.name = input.value; });
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          item.name = item.name.trim() || item.defaultName;
          item.editing = false;
          render();
        }
      });
      text.append(input);
    } else {
      text.append(make('p', 'ob-starter-name', item.name));
    }
    text.append(make('p', 'ob-help', `${item.reason} · about ${item.minutes} min · ${timeLabel(item.timeOfDay)}`));
    if (item.added) text.append(make('p', 'ob-starter-badge', 'Already in your habits'));
    top.append(text);
    card.append(top);

    if (!item.added) {
      const actions = make('div', 'ob-starter-actions');
      const keep = make('button', 'ob-chip', item.accepted ? 'Keeping' : 'Keep');
      keep.type = 'button';
      keep.setAttribute('aria-pressed', String(item.accepted));
      keep.addEventListener('click', () => {
        item.accepted = !item.accepted;
        render();
      });
      const edit = make('button', 'ob-chip', item.editing ? 'Done' : 'Edit name');
      edit.type = 'button';
      edit.addEventListener('click', () => {
        if (item.editing) item.name = item.name.trim() || item.defaultName;
        item.editing = !item.editing;
        render();
      });
      const reject = make('button', 'ob-chip ob-chip--quiet', 'Not for me');
      reject.type = 'button';
      reject.addEventListener('click', () => {
        state.starters = state.starters.filter((other) => other.key !== item.key);
        state.rejected.push({ ...item, accepted: false, editing: false });
        render();
      });
      actions.append(keep, edit, reject);
      card.append(actions);
    }
    return card;
  }

  function timeLabel(value) {
    return { morning: 'morning', afternoon: 'afternoon', evening: 'evening', anytime: 'any time' }[value] || 'any time';
  }

  // ---------- Starters ----------

  async function loadStarters(more) {
    const answers = JSON.stringify([state.goals, state.obstacles, state.preferredTimes, state.availableMinutes]);
    if (!more && state.startersFor === answers && state.starters.length) return;
    const shown = state.starters.map((item) => item.key);
    const excluded = [...shown, ...state.rejected.map((item) => item.key)];
    const query = more || state.rejected.length ? `?exclude=${encodeURIComponent(excluded.join(','))}` : '';
    const { recommendations } = await HH.api('GET', `/api/onboarding/recommendations${query}`);
    if (more) {
      // Keep the ones the user has already chosen, and replace the rest with new ideas.
      const kept = state.starters.filter((item) => item.accepted || item.added);
      state.starters = [...kept, ...recommendations.map(toStarter)];
    } else {
      const previouslyAccepted = new Set(state.starters.filter((item) => item.accepted).map((item) => item.key));
      state.starters = recommendations.map((item) => ({ ...toStarter(item), accepted: item.added ? false : (previouslyAccepted.size ? previouslyAccepted.has(item.key) : true) }));
    }
    state.startersFor = answers;
  }

  function toStarter(item) {
    return {
      key: item.key, name: item.name, defaultName: item.name, emoji: item.emoji, category: item.category,
      timeOfDay: item.timeOfDay, minutes: item.minutes, reason: item.reason, added: Boolean(item.added),
      accepted: !item.added, editing: false
    };
  }

  // ---------- Saving ----------

  async function saveStep(step) {
    if (step === 1) {
      await HH.api('PUT', '/api/preferences', { onboardingStep: 2 });
    } else if (step === 2) {
      await HH.api('PUT', '/api/preferences', { goals: state.goals, onboardingStep: 3 });
    } else if (step === 3) {
      await HH.api('PUT', '/api/preferences', {
        availableMinutes: state.availableMinutes,
        obstacles: state.obstacles,
        preferredTimes: state.preferredTimes,
        motivation: state.motivation,
        supportStyle: state.supportStyle,
        onboardingStep: 4
      });
    } else if (step === 4) {
      await saveCompanion();
      await HH.api('PUT', '/api/preferences', { onboardingStep: 5 });
    } else if (step === 5) {
      await HH.api('PUT', '/api/preferences', { onboardingStep: 6 });
    }
  }

  async function saveCompanion() {
    if (!state.companionKind) throw new Error('Choose a companion to continue.');
    const name = (state.companionName || '').trim();
    const owned = state.roster.find((item) => item.kind === state.companionKind && item.owned);
    if (!owned) {
      await HH.api('POST', '/api/companions', { kind: state.companionKind, name: name || undefined });
    } else if (name && name !== owned.name) {
      await HH.api('PATCH', `/api/companions/${owned.id}`, { name });
      owned.name = name;
    }
    state.roster = (await HH.api('GET', '/api/companions')).roster;
  }

  async function finish() {
    const adding = state.starters.filter((item) => item.accepted && !item.added);
    for (const item of adding) {
      await HH.api('POST', '/api/habits', {
        name: (item.name || item.defaultName).trim().slice(0, 50) || item.defaultName,
        emoji: item.emoji,
        category: item.category,
        timeOfDay: item.timeOfDay,
        starterKey: item.key,
        day: HH.today()
      });
    }
    await HH.api('POST', '/api/onboarding/complete', state.companionKind ? { companionKind: state.companionKind } : {});
    showTransition();
  }

  function showTransition() {
    el.transitionTitle.textContent = state.editMode ? 'Saved' : 'Your journey begins';
    el.transition.hidden = false;
    setTimeout(() => {
      window.location.replace(state.editMode ? 'settings.html' : 'index.html');
    }, reduced() ? 600 : 2000);
  }

  // ---------- Navigation ----------

  async function next() {
    if (state.busy) return;
    showError('');
    setBusy(true);
    try {
      if (state.step === 4 && !state.companionKind) throw new Error('Choose a companion to continue.');
      if (state.step === 6) {
        await finish();
        return;
      }
      await saveStep(state.step);
      state.step += 1;
      if (state.step === 5) await loadStarters(false);
      render();
    } catch (error) {
      showError(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function back() {
    if (state.busy || state.step === 1) return;
    showError('');
    state.step -= 1;
    if (state.step === 5) {
      try { await loadStarters(false); } catch (error) { showError(error.message); }
    }
    render();
  }

  async function skip() {
    if (state.busy) return;
    setBusy(true);
    try {
      await HH.api('POST', '/api/onboarding/skip', {});
      window.location.replace(state.editMode ? 'settings.html' : 'index.html');
    } catch (error) {
      showError(error.message);
      setBusy(false);
    }
  }

  function render() {
    el.body.replaceChildren();
    renderers[state.step]();
    el.steps.replaceChildren();
    STEP_NAMES.forEach((name, index) => {
      const item = make('li', index + 1 < state.step ? 'is-done' : index + 1 === state.step ? 'is-current' : '', name);
      if (index + 1 === state.step) item.setAttribute('aria-current', 'step');
      el.steps.append(item);
    });
    el.progressText.textContent = `Step ${state.step} of ${TOTAL}: ${STEP_NAMES[state.step - 1]}`;
    el.barFill.style.width = `${((state.step - 1) / (TOTAL - 1)) * 100}%`;
    el.bar.setAttribute('aria-valuenow', String(state.step));
    el.back.hidden = state.step === 1;
    el.continue.textContent = state.step === 1 ? "Let's begin" : state.step === TOTAL ? (state.editMode ? 'Save changes' : 'Begin my journey') : 'Continue';
    el.skipTop.hidden = state.editMode;
    const title = el.body.querySelector('h1');
    if (title && state.step > 1) title.focus({ preventScroll: true });
  }

  // ---------- Start ----------

  async function boot() {
    state.editMode = new URLSearchParams(window.location.search).get('edit') === '1';
    let session;
    try {
      session = await HH.session();
    } catch (error) {
      session = { user: null };
    }
    if (!session.user) return window.location.replace('login.html');
    if (session.user.onboarded && !state.editMode) return window.location.replace('index.html');

    const [prefs, catalog, roster] = await Promise.all([
      HH.api('GET', '/api/preferences'),
      HH.api('GET', '/api/catalog'),
      HH.api('GET', '/api/companions')
    ]);
    const p = prefs.preferences;
    state.goalAreas = prefs.goalAreas;
    state.obstacleChoices = prefs.obstacles;
    state.timeChoices = prefs.preferredTimes;
    state.motivations = prefs.motivations;
    state.minutesOptions = prefs.availableMinutes;
    state.goals = p.goals;
    state.obstacles = p.obstacles;
    state.preferredTimes = p.preferredTimes;
    state.motivation = p.motivation;
    state.availableMinutes = p.availableMinutes;
    state.supportStyle = p.supportStyle;
    state.pets = catalog.pets;
    state.roster = roster.roster;
    const active = roster.roster.find((item) => item.active);
    state.companionKind = active ? active.kind : null;
    state.companionName = active ? active.name : '';
    state.step = state.editMode ? 2 : Math.min(Math.max(p.onboardingStep || 1, 1), TOTAL);
    if (state.step === 5) await loadStarters(false);
    render();
  }

  el.continue.addEventListener('click', next);
  el.back.addEventListener('click', back);
  el.skip.addEventListener('click', skip);
  el.skipTop.addEventListener('click', skip);

  boot().catch((error) => {
    showError(error.message || 'Something went wrong. Please try again.');
  });
})();
