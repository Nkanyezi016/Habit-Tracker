// The Today dashboard: greeting, progress, the featured companion, habits grouped by time of day,
// one-time tasks, recent accomplishments, and the add, edit and archive flows.
(function () {
  'use strict';

  const HH = window.HH;
  if (!HH) return;
  const TODAY = HH.today();
  const isHabitsPage = document.body.classList.contains("habits-page");
  const defaultKind = isHabitsPage ? "habit" : "activity";
  const TIMES = [
    ['morning', 'Morning'],
    ['afternoon', 'Afternoon'],
    ['evening', 'Evening'],
    ['anytime', 'Anytime']
  ];
  const WEEKDAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  // The weekdays a habit reminds on. Every day is ticked unless the person unticks some; none ticked is refused by the server.
  function readRemindDays(inputs) {
    return Array.from(inputs).filter((input) => input.checked).map((input) => Number(input.value));
  }
  function setRemindDays(inputs, days) {
    const chosen = new Set(Array.isArray(days) ? days : [0, 1, 2, 3, 4, 5, 6]);
    Array.from(inputs).forEach((input) => { input.checked = chosen.has(Number(input.value)); });
  }

  const state = {
    selectedDay: TODAY,
    data: null,
    firstName: 'friend',
    emojis: [],
    addEmoji: null,
    addKind: 'habit',
    remindersOn: false,
    gentle: false,
    addOpened: false,
    priorities: [],
    filter: 'all',
    query: '',
    justDone: null,
    editing: null,
    editEmoji: null,
    archiveTarget: null,
    archived: []
  };

  const $ = (selector) => document.querySelector(selector);
  const $$ = (selector) => Array.from(document.querySelectorAll(selector));
  const el = {
    dateStamp: $('[data-date-stamp]'),
    todayStamp: $('[data-today-stamp]'),
    greeting: $('[data-greeting]'),
    firstName: $('[data-first-name]'),
    greetingPill: $('[data-greeting-pill]'),
    encouragement: $('[data-encouragement]'),
    avatars: $('[data-avatars]'),
    featured: $('[data-companion-stage]'),
    companionExplore: $('[data-companion-explore]'),
    companionToggle: $('[data-companion-toggle]'),
    editCompanion: $('#edit-companion'),
    dayStrip: $('#day-strip'),
    dayHeading: $('#day-heading'),
    previousWeek: $('#previous-week'),
    goToday: $('#go-today'),
    search: $('#habit-search'),
    filterChips: document.querySelectorAll('[data-filter]'),
    habitList: $('#habit-list'),
    progressTitle: $('#progress-title'),
    progressMessage: $('#progress-message'),
    progressCount: $('#progress-count'),
    progressBar: $('#progress-bar'),
    progressFill: $('#progress-fill'),
    streakBox: $('[data-streak]'),
    streakCount: $('[data-streak-count]'),
    streakLabel: $('[data-streak-label]'),
    statScheduled: $('[data-stat="scheduled"]'),
    statDone: $('[data-stat="done"]'),
    statRemaining: $('[data-stat="remaining"]'),
    statWeek: $('[data-stat="week"]'),
    weekFill: $('[data-week-fill]'),
    weekNote: $('[data-week-note]'),
    recent: $('[data-recent]'),
    recentEmpty: $('[data-recent-empty]'),
    archivePanel: $('#archive-panel'),
    archived: $('[data-archived]'),
    archivedEmpty: $('[data-archived-empty]'),
    archiveCount: $('[data-archive-count]'),
    addForm: $('#add-form'),
    habitName: $('#habit-name'),
    habitGoal: $('#habit-goal'),
    habitTime: $('#habit-time'),
    goalField: $('#goal-field'),
    remindField: $('#remind-field'),
    habitRemind: $('#habit-remind'),
    emojiPicker: $('#emoji-picker'),
    kindToggle: $('#kind-toggle'),
    addSubmit: document.querySelector('#add-form button[type="submit"]'),
    formMessage: $('#form-message'),
    todoCount: $('#todo-count'),
    todoForm: $('#todo-form'),
    todoText: $('#todo-text'),
    todoList: $('#todo-list'),
    todoEmpty: $('#todo-empty'),
    reminderToggle: $('[data-reminder-toggle]'),
    reminderTest: $('[data-reminder-test]'),
    reminderCopy: $('[data-reminder-copy]'),
    addPanel: $('#add-habit'),
    toast: $('[data-toast]'),
    editDialog: $('#edit-dialog'),
    editForm: $('#edit-form'),
    editName: $('#edit-name'),
    editNameError: $('#edit-name-error'),
    editEmoji: $('#edit-emoji'),
    editTime: $('#edit-time'),
    editGoal: $('#edit-goal'),
    editScheduleError: $('#edit-schedule-error'),
    editRemind: $('#edit-remind'),
    editRemindClear: $('#edit-remind-clear'),
    editRemindDays: $$('input[name="edit-remind-day"]'),
    habitRemindDays: $$('input[name="habit-remind-day"]'),
    editSummary: $('#edit-summary'),
    editArchive: $('#edit-archive'),
    editSave: $('#edit-save'),
    confirmDialog: $('#confirm-dialog'),
    confirmText: $('#confirm-text'),
    confirmYes: $('#confirm-yes')
  };

  Object.assign(el, {
    gentleStatus: $('[data-gentle-status]'),
    progressSplit: $('[data-progress-split]'),
    streakFull: $('[data-streak-full]'),
    gentleFields: $('#gentle-fields'),
    gentleValueField: $('#gentle-value-field'),
    habitGentle: $('#habit-gentle'),
    habitGentleLabel: $('#habit-gentle-label'),
    editGentleFields: $('#edit-gentle-fields'),
    editGentleValueField: $('#edit-gentle-value-field'),
    editGentle: $('#edit-gentle'),
    editGentleLabel: $('#edit-gentle-label'),
    typeField: $('#type-field'),
    habitType: $('#habit-type'),
    measureFields: $('#measure-fields'),
    habitTarget: $('#habit-target'),
    targetLabel: $('#target-label'),
    habitUnit: $('#habit-unit'),
    unitField: $('#unit-field'),
    stretchField: $('#stretch-field'),
    habitStretch: $('#habit-stretch'),
    stretchLabel: $('#stretch-label'),
    periodField: $('#period-field'),
    habitPeriod: $('#habit-period'),
    periodLabel: $('#period-label'),
    habitCategory: $('#habit-category'),
    habitDifficulty: $('#habit-difficulty'),
    habitReason: $('#habit-reason'),
    editType: $('#edit-type'),
    editMeasure: $('#edit-measure'),
    editTarget: $('#edit-target'),
    editTargetLabel: $('#edit-target-label'),
    editUnit: $('#edit-unit'),
    editUnitField: $('#edit-unit-field'),
    editStretchField: $('#edit-stretch-field'),
    editStretch: $('#edit-stretch'),
    editMonthly: $('#edit-monthly'),
    editInterval: $('#edit-interval'),
    editCategory: $('#edit-category'),
    editDifficulty: $('#edit-difficulty'),
    editReason: $('#edit-reason'),
    editPause: $('#edit-pause')
  });

  if (!el.habitList || !el.addForm) return;

  // ---------- Small helpers ----------

  function make(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function checkIcon() {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', 'M5 12.5l4.2 4.2L19 7');
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '2.5');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    svg.append(path);
    return svg;
  }

  function dayLabel(day) {
    if (day === TODAY) return 'Today';
    return HH.formatDay(day, { weekday: 'short', day: 'numeric', month: 'short' });
  }

  function say(message, ok) {
    el.formMessage.textContent = message;
    el.formMessage.classList.toggle('is-ok', Boolean(ok));
    el.formMessage.classList.toggle('is-error', !ok);
  }

  let toastTimer = null;
  function toast(message) {
    el.toast.textContent = message;
    el.toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove('is-visible'), 2800);
  }

  function showError(error) {
    if (error && error.status === 401) {
      window.location.replace('login.html');
      return;
    }
    const message = (error && error.message) || 'Something went wrong. Please try again.';
    say(message, false);
    toast(message);
  }

  // The server reports due days as names ("Mon"); writes use indexes (Mon = 0).
  function dueDayIndexes(item) {
    if (!item.scheduleDays) return null;
    return item.scheduleDays.map((day) => (typeof day === 'number' ? day : WEEKDAY_SHORT.indexOf(day)));
  }

  // Describes when a habit is due, in plain words.
  function scheduleText(item) {
    if (item.scheduleMode === 'monthly') return `Goal: ${item.monthlyGoal} ${item.monthlyGoal === 1 ? 'day' : 'days'} a month`;
    if (item.scheduleMode === 'interval') return `Every ${item.intervalDays} days`;
    if (item.scheduleMode === 'weekly') return `Goal: ${item.weeklyGoal} ${item.weeklyGoal === 1 ? 'day' : 'days'} a week`;
    const days = dueDayIndexes(item);
    if (!days || days.length === 7) return 'Every day';
    return days.map((index) => WEEKDAY_SHORT[index]).join(', ');
  }

  // Supportive lines. They change with the day, not with each click, so they stay steady while you work.
  const GENTLE_LINES = [
    'Showing up for yourself still counts.',
    'Something small is better than nothing.',
    'Today can be a little gentler.',
    'A small step is still a step forward.',
    'No pressure. Just one thing, if you like.'
  ];

  function gentleLine(offset = 0) {
    const [year, month, day] = TODAY.split('-').map(Number);
    const dayNumber = Math.floor(Date.UTC(year, month - 1, day) / 86400000);
    return GENTLE_LINES[(dayNumber + offset) % GENTLE_LINES.length];
  }

  function reducedMotion() {
    return HH.reducedMotion();
  }

  function streakText(item) {
    const unit = item.streakUnit === 'weeks' ? 'week' : 'day';
    return `${item.streak} ${unit}${item.streak === 1 ? '' : 's'}`;
  }

  // ---------- Loading ----------

  async function load() {
    const [today, stacks] = await Promise.all([
      HH.api('GET', `/api/today?day=${state.selectedDay}&today=${TODAY}&hour=${new Date().getHours()}${isHabitsPage ? "&allHabits=1" : ""}`),
      HH.api('GET', '/api/habit-stacks').catch(() => ({ stacks: [] }))
    ]);
    state.data = today;
    document.dispatchEvent(new CustomEvent('flourish:today-updated'));
    state.stacks = new Map((stacks.stacks || []).map((stack) => [stack.habitId, stack]));
    state.priorities = state.data.priorities || [];
    render();
    if (window.HH && HH.renderStage10) HH.renderStage10(state.data);
  }

  // Actions run one at a time, so quick repeated taps cannot finish out of order.
  let queue = Promise.resolve();
  function run(work) {
    queue = queue.then(async () => {
      try {
        await work();
        await load();
      } catch (error) {
        showError(error);
      }
    });
    return queue;
  }

  // ---------- Greeting and progress ----------

  function renderGreeting() {
    const hour = new Date().getHours();
    const part = hour < 12 ? 'Good morning' : (hour < 17 ? 'Good afternoon' : 'Good evening');
    const isToday = state.selectedDay === TODAY;
    el.greeting.textContent = isToday ? part : 'Hello';
    el.firstName.textContent = state.firstName;
    el.greetingPill.textContent = isToday
      ? HH.formatDay(TODAY, { weekday: 'long' })
      : `Looking back · ${HH.formatDay(state.selectedDay, { weekday: 'short', day: 'numeric', month: 'short' })}`;
    el.todayStamp.textContent = HH.formatDay(TODAY, { weekday: 'long', day: 'numeric', month: 'long' });
  }

  function encouragement() {
    const { progress, habits, activities } = state.data;
    if (state.selectedDay !== TODAY) return 'Here is how that day went.';
    if (state.gentle) return gentleLine(progress.done);
    if (habits.length + activities.length === 0 && progress.total === 0) return 'Every garden starts with one small seed.';
    if (progress.total > 0 && progress.done === progress.total) return 'Every box ticked. Take a little bow!';
    if (progress.done > 0) return 'Look at that progress. Keep going, little by little.';
    return 'Pick the easiest one first. Small steps count.';
  }

  function renderProgress() {
    const { progress, streak, week } = state.data;
    const { done, total } = progress;
    const remaining = total - done;
    const percent = total ? Math.round((done / total) * 100) : 0;

    el.progressCount.textContent = `${done}/${total}`;
    el.progressBar.setAttribute('aria-valuemax', String(total || 1));
    el.progressBar.setAttribute('aria-valuenow', String(done));
    el.progressBar.setAttribute('aria-valuetext', total ? `${done} of ${total} done, ${percent}%` : 'Nothing scheduled');
    el.progressFill.style.width = `${percent}%`;

    if (total === 0) {
      el.progressTitle.textContent = 'Nothing scheduled';
      el.progressMessage.textContent = 'No daily habits are due on this day. Add one, or enjoy the space.';
    } else if (done === total && state.data.progress.gentle > 0) {
      el.progressTitle.textContent = 'Every box has a tick';
      el.progressMessage.textContent = 'Some were small steps, and small steps count.';
    } else if (done === total) {
      el.progressTitle.textContent = 'Lovely work!';
      el.progressMessage.textContent = 'You showed up for every habit today.';
    } else if (done === 0 && state.gentle) {
      el.progressTitle.textContent = 'Something small is enough';
      el.progressMessage.textContent = `${total} on the board. Pick one small step. Full goals are still there when you want them.`;
    } else if (done > 0) {
      el.progressTitle.textContent = 'Nice going!';
      el.progressMessage.textContent = `${remaining} to go. A little progress is still progress.`;
    } else {
      el.progressTitle.textContent = 'A fresh start';
      el.progressMessage.textContent = 'Choose a habit and make today count.';
    }

    const split = state.data.progress;
    el.progressSplit.hidden = !(done > 0 && split.gentle > 0);
    el.progressSplit.textContent = `${split.standard} at the full goal · ${split.gentle} small step${split.gentle === 1 ? '' : 's'}`;

    el.statScheduled.textContent = String(total);
    el.statDone.textContent = String(done);
    el.statRemaining.textContent = String(remaining);

    const weekPercent = week.planned ? week.percent : 0;
    el.statWeek.textContent = week.planned ? `${weekPercent}%` : '—';
    el.weekFill.style.width = `${weekPercent}%`;
    const month = state.data.month;
    const monthNote = month && month.planned > 0 ? ` This month: ${month.done} of ${month.planned} goal days.` : '';
    el.weekNote.textContent = (week.planned
      ? `${week.done} of ${week.planned} planned ticks this week.`
      : 'Nothing planned for this week yet.') + monthNote;

    el.streakCount.textContent = String(streak.current);
    el.streakLabel.textContent = `day streak${streak.best > streak.current ? ` · best ${streak.best}` : ''}`;
    el.streakBox.setAttribute('aria-label', `${streak.current} day streak. Best streak ${streak.best} days.`);
    const full = streak.full || { current: streak.current };
    el.streakFull.hidden = !(state.gentle || full.current !== streak.current);
    el.streakFull.textContent = `Full-goal streak: ${full.current}`;
    el.encouragement.textContent = encouragement();
  }

  // ---------- Companions ----------

  // What the companion card is showing right now: the explore list, a rename in progress, a recent reaction.
  const companionView = { explore: false, renaming: false, reaction: null, roster: null, timer: null, pending: null };

  // Calls the server and keeps any reward notice, which is shown once the Today list has been reloaded.
  async function rewardApi(method, url, body) {
    const res = await HH.api(method, url, body);
    const notice = res && res.rewards;
    if (notice && (notice.awarded.length || notice.reversed.length || notice.levels.length)) {
      companionView.pending = notice;
    }
    return res;
  }

  function companionName(petId) {
    return (state.data?.pets || []).find((pet) => pet.id === petId)?.name || 'Your companion';
  }

  // Floating XP and level-up feedback for the companion on screen. With reduced motion it is a plain message.
  function showRewardFeedback(companion) {
    const notice = companionView.pending;
    companionView.pending = null;
    if (!notice) return;
    const amount = notice.awarded
      .filter((award) => companion && award.petId === companion.id)
      .reduce((sum, award) => sum + award.amount, 0);
    if (amount > 0 && el.featured?.querySelector('.companion-art')) {
      const float = make('span', 'companion-float', `+${amount} XP`);
      float.setAttribute('aria-hidden', 'true');
      el.featured.append(float);
      setTimeout(() => float.remove(), 1500);
    }
    notice.levels.forEach((change) => {
      const name = companionName(change.petId);
      const stageNote = change.stageChanged ? ` · ${change.stage}` : '';
      toast(`${name} reached level ${change.to}${stageNote}!`);
      if (companion && change.petId === companion.id) {
        const art = el.featured?.querySelector('.companion-art');
        if (art && !reducedMotion()) {
          art.className = 'companion-art is-celebrate';
          setTimeout(() => { art.className = `companion-art is-${companion.message.animation}`; }, 2200);
        }
      }
    });
  }

  function fillCompanionOptions(selected) {
    const pets = state.data?.pets || [];
    el.editCompanion.replaceChildren();
    el.editCompanion.append(new Option('Automatic (for this category)', ''));
    pets.forEach((pet) => el.editCompanion.append(new Option(`${pet.name} (${pet.label})`, String(pet.id))));
    el.editCompanion.value = selected ? String(selected) : '';
  }

  // Floating hearts or sparkles for a pet or play. Removed after the animation, and skipped for reduced motion.
  function companionFx(kind) {
    if (kind === 'tap' || reducedMotion()) return;
    const layer = make('div', 'companion-fx');
    layer.setAttribute('aria-hidden', 'true');
    const glyphs = kind === 'pet' ? ['♥', '♡', '♥'] : ['✦', '✧', '✦'];
    glyphs.forEach((glyph, index) => {
      const span = make('span', kind === 'pet' ? 'fx-heart' : 'fx-spark', glyph);
      span.style.setProperty('--dx', `${(index - 1) * 26}px`);
      span.style.animationDelay = `${index * 0.12}s`;
      layer.append(span);
    });
    el.featured.append(layer);
    setTimeout(() => layer.remove(), 1700);
  }

  function renderPets() {
    const pets = state.data.pets || [];
    const companion = state.data.companion;
    el.avatars.replaceChildren();
    el.featured.replaceChildren();
    pets.forEach((pet) => {
      const avatar = document.createElement('img');
      avatar.src = pet.src;
      avatar.alt = '';
      el.avatars.append(avatar);
    });

    if (!companion) {
      el.featured.append(make('p', 'hh-help', 'Your companion arrives with your first habit. You can also adopt one under Companions.'));
      renderExplore();
      return;
    }

    const reaction = companionView.reaction;
    const text = reaction ? reaction.text : companion.message.text;
    const animation = reaction ? reaction.animation : companion.message.animation;
    const art = make('div', `companion-art is-${animation}`);
    const image = document.createElement('img');
    image.src = companion.src;
    image.alt = `${companion.name}, the ${companion.label.toLowerCase()}`;
    art.append(image);

    const growth = companion.growth;
    art.dataset.stage = String(growth.stageIndex ?? 0);

    const body = make('div', 'companion-body');
    const growthBox = make('div', 'companion-growth');
    const track = make('div', 'companion-track');
    track.setAttribute('role', 'progressbar');
    track.setAttribute('aria-label', `${companion.name} progress to the next level`);
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', '100');
    track.setAttribute('aria-valuenow', String(growth.percent));
    const fill = document.createElement('span');
    fill.style.width = `${growth.percent}%`;
    track.append(fill);
    const toNextText = growth.nextLevelXp === null
      ? 'Top level reached'
      : `${growth.nextLevelXp - growth.xp} XP to level ${growth.level + 1}`;
    growthBox.append(
      make('p', 'companion-meta', `Level ${growth.level} · ${growth.stage} · ${growth.xp} XP`),
      track,
      make('p', 'companion-meta', toNextText)
    );
    body.append(
      make('h3', 'companion-name', companion.name),
      make('p', 'companion-meta', `${companion.label} · ${companion.focus}`),
      growthBox,
      make('p', 'companion-bubble', text)
    );

    const rename = make('button', 'companion-rename', 'Rename');
    rename.type = 'button';
    rename.setAttribute('aria-expanded', String(companionView.renaming));
    rename.addEventListener('click', () => {
      companionView.renaming = !companionView.renaming;
      renderPets();
      el.featured.querySelector('[data-rename-input]')?.focus();
    });

    if (companionView.renaming) {
      const form = make('form', 'companion-rename-form');
      form.noValidate = true;
      const input = document.createElement('input');
      input.className = 'hh-input';
      input.maxLength = 20;
      input.value = companion.name;
      input.setAttribute('aria-label', 'Companion name');
      input.dataset.renameInput = '';
      const save = make('button', 'companion-touch', 'Save name');
      save.type = 'submit';
      const error = make('p', 'field-error');
      error.setAttribute('aria-live', 'polite');
      form.append(input, save, error);
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        renameCompanion(companion.id, input.value, error);
      });
      body.append(form);
    }

    const actions = make('div', 'companion-actions');
    actions.setAttribute('role', 'group');
    actions.setAttribute('aria-label', `Interact with ${companion.name}`);
    [['tap', 'Tap'], ['pet', 'Pet'], ['play', 'Play']].forEach(([kind, label]) => {
      const button = make('button', 'companion-touch', label);
      button.type = 'button';
      button.dataset.touch = kind;
      button.addEventListener('click', () => touchCompanion(companion.id, kind));
      actions.append(button);
    });
    actions.append(rename);
    body.append(actions);

    el.featured.append(art, body);
    showRewardFeedback(companion);
    renderExplore();
  }

  async function touchCompanion(id, kind) {
    try {
      const res = await HH.api('POST', `/api/companions/${id}/interact`, { kind });
      companionView.reaction = res.reaction;
      const bubble = el.featured.querySelector('.companion-bubble');
      if (bubble) {
        bubble.textContent = res.reaction.text;
        bubble.setAttribute('aria-live', 'polite');
      }
      const art = el.featured?.querySelector('.companion-art');
      if (art) art.className = `companion-art is-${res.reaction.animation}`;
      companionFx(kind);
      clearTimeout(companionView.timer);
      companionView.timer = setTimeout(() => {
        companionView.reaction = null;
        renderPets();
      }, 4000);
    } catch (error) {
      if (error.status === 401) return showError(error);
      toast('Your companion did not hear that. Try again.');
    }
  }

  async function renameCompanion(id, name, errorEl) {
    try {
      await HH.api('PATCH', `/api/companions/${id}`, { name });
      companionView.renaming = false;
      toast('Name saved.');
      await load();
    } catch (error) {
      if (error.status === 401) return showError(error);
      errorEl.textContent = error.message || 'That name will not work. Try another.';
    }
  }

  async function companionAction(action, kind, id) {
    try {
      if (action === 'adopt') {
        const res = await HH.api('POST', '/api/companions', { kind });
        toast(`${res.companion.name} is with you now.`);
      } else if (action === 'activate') {
        await HH.api('POST', `/api/companions/${id}/activate`);
        toast('Your companion has changed.');
      }
      companionView.roster = null;
      await load();
    } catch (error) {
      if (error.status === 401) return showError(error);
      toast('That did not work. Try again.');
    }
  }

  // The explore list: every companion, with its personality. Owned ones can be made active; others can be adopted.
  async function renderExplore() {
    el.companionToggle.setAttribute('aria-expanded', String(companionView.explore));
    el.companionExplore.hidden = !companionView.explore;
    if (!companionView.explore) return;
    if (!companionView.roster) {
      try {
        companionView.roster = await HH.api('GET', '/api/companions');
      } catch (error) {
        if (error.status === 401) return showError(error);
        el.companionExplore.replaceChildren(make('p', 'hh-help', 'The companions could not load just now.'));
        return;
      }
    }
    el.companionExplore.replaceChildren();
    const list = make('ul', 'companion-roster');
    companionView.roster.roster.forEach((item) => {
      const row = make('li', `companion-option${item.active ? ' is-active' : ''}`);
      const image = document.createElement('img');
      image.src = item.src;
      image.alt = '';
      const info = make('div', 'companion-option-info');
      info.append(make('strong', '', item.owned ? item.name : item.label), make('span', '', `${item.label} · ${item.focus}`));
      row.append(image, info);
      if (!item.owned) {
        row.append(make('button', 'companion-touch', 'Adopt'));
        row.lastChild.dataset.action = 'adopt';
        row.lastChild.dataset.kind = item.kind;
      } else if (item.active) {
        row.append(make('span', 'companion-meta', 'Active'));
      } else {
        row.append(make('button', 'companion-touch', 'Make active'));
        row.lastChild.dataset.action = 'activate';
        row.lastChild.dataset.id = String(item.id);
      }
      list.append(row);
    });
    el.companionExplore.append(list);
  }

  el.companionToggle?.addEventListener('click', () => {
    companionView.explore = !companionView.explore;
    renderExplore();
  });
  el.companionExplore?.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-action]');
    if (button) companionAction(button.dataset.action, button.dataset.kind, button.dataset.id);
  });

  // ---------- Habits ----------

  function matchesFilter(item) {
    if (state.filter === 'todo') return !item.done;
    if (state.filter === 'done') return item.done;
    return true;
  }

  function renderHabits() {
    el.habitList.replaceChildren();
    const all = isHabitsPage ? state.data.habits : state.data.activities;

    if (all.length === 0) {
      const empty = make('div', 'empty-state');
      const art = document.createElement('img');
      art.className = 'empty-art';
      art.src = 'assets/brand/flourish-butterfly.png';
      art.alt = '';
      empty.append(
        art,
        make('h3', null, isHabitsPage ? 'Your list is ready to grow' : 'Nothing logged for this day yet'),
        make('p', null, isHabitsPage ? 'Plant one tiny habit or ask Flourish for ideas.' : 'Log a small win using the activity form.')
      );
      el.habitList.append(empty);
      return;
    }

    const query = state.query.trim().toLowerCase();
    const visible = all.filter((item) => matchesFilter(item) && (!query || item.name.toLowerCase().includes(query)));

    if (visible.length === 0) {
      const empty = make('div', 'empty-state');
      const message = query ? `Nothing matches "${state.query.trim()}".` : 'Nothing matches this filter.';
      const reset = make('button', 'hh-btn hh-btn--ghost hh-btn--sm', 'Show everything');
      reset.type = 'button';
      reset.addEventListener('click', () => {
        state.query = '';
        state.filter = 'all';
        el.search.value = '';
        syncFilterChips();
        renderHabits();
      });
      empty.append(make('h3', null, message), make('p', null, 'Try a different search, or show every habit again.'), reset);
      el.habitList.append(empty);
      return;
    }

    TIMES.forEach(([key, label]) => {
      const items = visible.filter((item) => (item.timeOfDay || 'anytime') === key);
      if (items.length === 0) return;
      if (state.gentle) items.sort((a, b) => Number(b.priority) - Number(a.priority));

      const group = make('section', 'time-group');
      group.dataset.time = key;
      const doneCount = items.filter((item) => item.done).length;
      const heading = make('h3', null, label);
      heading.append(make('span', 'time-count', `· ${doneCount}/${items.length}`));
      group.append(heading);
      items.forEach((item) => group.append(habitRow(item)));
      el.habitList.append(group);
    });
  }

  const STEP = { quantitative: 1, duration: 5, reduction: 1 };

  // A key for each progress request. A retried request with the same key is ignored by the server.
  function clientKey() {
    return `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
  }

  function unitText(item) {
    if (item.habitType === 'duration') return ' min';
    return item.unit ? ` ${item.unit}` : '';
  }

  function periodText(item) {
    const p = item.period;
    if (!p) return null;
    return `${p.done} of ${p.goal} ${p.kind === 'week' ? 'this week' : 'this month'}`;
  }

  // Posts one progress record for the selected day. Each click is a new record, and the list reloads after.
  function logProgress(item, amount, button) {
    const key = clientKey();
    return HH.busy(button, () => run(async () => {
      await rewardApi('POST', `/api/habits/${item.id}/progress`, {
        amount,
        day: state.selectedDay,
        clientKey: key
      });
    }));
  }

  function progressControls(item) {
    const p = item.progress;
    const unit = unitText(item);
    const wrap = make('div', 'progress-controls');

    const track = make('div', 'measure-track');
    track.setAttribute('aria-hidden', 'true');
    const fill = make('span');
    fill.style.width = `${Math.min(100, p.percent)}%`;
    track.append(fill);

    const minimum = state.gentle && item.habitType !== 'reduction' && item.gentleGoal && item.gentleGoal.value != null
      ? item.gentleGoal.value
      : null;
    let text;
    if (minimum !== null) {
      text = `${p.total} of your ${minimum}${unit} minimum · ${p.level === 'standard' ? 'full goal reached' : `full goal ${p.target}${unit}`}`;
      fill.style.width = `${Math.min(100, Math.round((p.total / minimum) * 100))}%`;
    } else {
      text = item.habitType === 'reduction'
        ? `${p.total}${unit} of a ${p.target}${unit} limit${p.over ? ' · over' : ''}`
        : `${p.total} of ${p.target}${unit}${p.stretchMet ? ' · stretch reached' : ''}`;
    }
    const label = make('small', 'measure-label', text);

    const step = STEP[item.habitType] || 1;
    const stepRow = make('div', 'step-row');
    const minus = make('button', 'step-button', `−${step}`);
    minus.type = 'button';
    minus.disabled = p.total <= 0;
    minus.setAttribute('aria-label', `Take ${step}${unit} off ${item.name}`);
    minus.addEventListener('click', (event) => logProgress(item, -step, event.currentTarget));
    const plus = make('button', 'step-button', `+${step}`);
    plus.type = 'button';
    plus.setAttribute('aria-label', `${item.habitType === 'reduction' ? 'Log' : 'Add'} ${step}${unit} for ${item.name}`);
    plus.addEventListener('click', (event) => logProgress(item, step, event.currentTarget));
    stepRow.append(minus, plus);

    const form = make('form', 'custom-log');
    const input = document.createElement('input');
    input.type = 'number';
    input.step = 'any';
    input.inputMode = 'decimal';
    input.className = 'hh-input custom-amount';
    input.placeholder = 'Amount';
    input.setAttribute('aria-label', `Amount to log for ${item.name}. Use a minus sign to correct it.`);
    const submit = make('button', 'edit-button', 'Log amount');
    submit.type = 'submit';
    form.append(input, submit);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const amount = Number(input.value);
      if (input.value === '' || !Number.isFinite(amount) || amount === 0) {
        say('Enter an amount other than zero.', false);
        input.focus();
        return;
      }
      logProgress(item, amount, submit).then(() => { input.value = ''; });
    });

    wrap.append(track, label, stepRow, form);
    return wrap;
  }

  function habitRow(item) {
    const isActivity = item.kind === 'activity';
    const measured = Boolean(item.progress);
    const justDone = state.justDone === item.id && item.done;
    const gentleDone = item.level === 'gentle';
    const focused = Boolean(item.priority) && state.gentle;
    const row = make('article', `habit-row hh-sketch${item.done ? ' is-done' : ''}${gentleDone ? ' is-gentle-done' : ''}${focused ? ' is-focus' : ''}${isActivity ? ' is-activity' : ''}${justDone ? ' is-just-done' : ''}${item.paused ? ' is-paused' : ''}`);

    const check = make('button', 'habit-check');
    check.type = 'button';
    check.setAttribute('aria-pressed', String(item.done));
    if (measured || item.paused) {
      check.disabled = true;
      check.setAttribute('aria-label', item.paused
        ? `${item.name} is paused`
        : `${item.name}: ${item.done ? 'target met' : 'target not met yet'}. Use the buttons to log progress.`);
    } else {
      check.setAttribute('aria-label', isActivity
        ? `Remove logged activity: ${item.name}`
        : gentleDone
          ? `Complete ${item.name} at its full goal`
          : `${item.done ? 'Mark incomplete' : 'Mark complete'}: ${item.name}`);
      check.addEventListener('click', () => toggle(item));
    }
    if (item.done) check.append(checkIcon());

    const emoji = make('span', `habit-emoji${item.emoji ? '' : ' is-empty'}`, item.emoji || '');
    emoji.setAttribute('aria-hidden', 'true');

    const name = make('div', 'habit-name');
    name.append(document.createTextNode(item.name));
    let meta;
    if (isActivity) {
      meta = 'Logged as an activity';
    } else if (item.paused) {
      meta = 'Paused. Not expected until you resume.';
    } else if (gentleDone) {
      meta = 'Small step done · counts toward your minimum';
    } else if (!item.due && !item.done) {
      meta = `Not scheduled for this day · ${scheduleText(item)}`;
    } else if (item.done) {
      meta = item.habitType === 'reduction' ? 'Within your limit' : 'Done for the day';
    } else {
      meta = periodText(item) || scheduleText(item);
    }
    if (!isActivity && item.remindAt) meta += ` · ⏰ ${item.remindAt}`;
    name.append(make('small', null, meta));
    const stack = !isActivity && state.stacks ? state.stacks.get(item.id) : null;
    if (stack) {
      const routine = stack.anchor.replace(/^after\s+(i\s+)?/i, '');
      const action = stack.action.replace(/^i\s+will\s+/i, '');
      name.append(make('small', 'stack-line', `After I ${routine}, I will ${action}.`));
    }
    if (state.gentle && !isActivity && !item.paused && item.gentleGoal?.label && !item.done) {
      name.append(make('small', 'gentle-hint', `Small version: ${item.gentleGoal.label}`));
    }
    if (measured && !item.paused) name.append(progressControls(item));
    if (state.gentle && !isActivity && !item.paused && !measured) {
      const step = smallStepButton(item);
      if (step) name.append(step);
    }

    const actions = make('div', 'row-actions');
    if (!isActivity && !item.paused && item.habitType === 'duration') {
      const focus = make('a', 'edit-button', 'Focus');
      focus.href = `focus.html?habit=${item.id}`;
      focus.setAttribute('aria-label', `Start a focus session on ${item.name}`);
      actions.append(focus);
    }
    if (isActivity) {
      const promote = make('button', 'edit-button', 'Make it a habit');
      promote.type = 'button';
      promote.setAttribute('aria-label', `Make ${item.name} a daily habit`);
      promote.addEventListener('click', () => makeHabit(item));
      actions.append(promote);
    } else {
      if (item.paused) {
        const resume = make('button', 'edit-button', 'Resume');
        resume.type = 'button';
        resume.setAttribute('aria-label', `Resume ${item.name}`);
        resume.addEventListener('click', (event) => HH.busy(event.currentTarget, () => resumeHabit(item)));
        actions.append(resume);
      } else {
        const badge = make('span', `streak-badge${item.streak ? '' : ' is-zero'}`);
        badge.append(make('span', 'fire', '🔥'), document.createTextNode(` ${streakText(item)}`));
        badge.setAttribute('aria-label', `${streakText(item)} streak`);
        actions.append(badge);
      }
      if (state.gentle && !isActivity && !item.paused) actions.append(focusButton(item));
      const edit = make('button', 'edit-button', 'Edit');
      edit.type = 'button';
      edit.setAttribute('aria-label', `Edit ${item.name}`);
      edit.addEventListener('click', (event) => openEdit(item, event.currentTarget));
      actions.append(edit);
    }

    const remove = make('button', 'remove-button', '×');
    remove.type = 'button';
    remove.setAttribute('aria-label', `Archive ${item.name}`);
    remove.title = 'Archive';
    remove.addEventListener('click', (event) => openArchive(item, event.currentTarget));
    actions.append(remove);

    row.append(check, emoji, name, actions);
    return row;
  }

  // Gentle Mode: a small version of a habit, recorded as a gentle completion. Undo removes it.
  function smallStepButton(item) {
    if (item.level === 'standard') return null;
    if (item.level === 'gentle') {
      const undo = make('button', 'gentle-step is-on', 'Undo small step');
      undo.type = 'button';
      undo.setAttribute('aria-label', `Undo the small step for ${item.name}`);
      undo.addEventListener('click', (event) => HH.busy(event.currentTarget, () => run(async () => {
        await rewardApi('DELETE', `/api/habits/${item.id}/days/${state.selectedDay}`);
      })));
      return undo;
    }
    const button = make('button', 'gentle-step', 'Just the small version');
    button.type = 'button';
    button.setAttribute('aria-label', `Record a small step for ${item.name}`);
    button.addEventListener('click', (event) => HH.busy(event.currentTarget, () => run(async () => {
      await rewardApi('PUT', `/api/habits/${item.id}/days/${state.selectedDay}`, { mode: 'gentle' });
      toast('Showing up for yourself still counts.');
    })));
    return button;
  }

  // Up to two habits can be chosen for today. Only today can be changed.
  function focusButton(item) {
    const focused = state.priorities.includes(item.id);
    const full = !focused && state.priorities.length >= 2;
    const button = make('button', `focus-button${focused ? ' is-on' : ''}`, focused ? 'Focused' : 'Focus');
    button.type = 'button';
    button.setAttribute('aria-pressed', String(focused));
    button.setAttribute('aria-label', focused ? `Stop focusing on ${item.name}` : `Focus on ${item.name} today`);
    button.disabled = full || state.selectedDay !== TODAY;
    if (full) button.title = 'Two habits is plenty. Stop focusing on one first.';
    button.addEventListener('click', (event) => HH.busy(event.currentTarget, () => toggleFocus(item)));
    return button;
  }

  function toggleFocus(item) {
    const current = state.priorities.slice();
    const next = current.includes(item.id)
      ? current.filter((id) => id !== item.id)
      : [...current, item.id];
    if (next.length > 2) {
      toast('Two habits is plenty. Stop focusing on one first.');
      return Promise.resolve();
    }
    return run(async () => {
      await HH.api('PUT', `/api/gentle/${TODAY}`, { priorities: next });
    });
  }

  function resumeHabit(item) {
    return run(async () => {
      await HH.api('POST', `/api/habits/${item.id}/resume`, {});
      toast(`"${item.name}" is back on your board.`);
    });
  }

  // Unticking a logged activity removes that day's log only. Its history stays in the analysis.
  // A full completion is undone. A gentle one is completed at its full goal instead.
  function toggle(item) {
    const undoing = item.level === 'standard';
    state.justDone = undoing ? null : item.id;
    return run(async () => {
      if (undoing) {
        await rewardApi('DELETE', `/api/habits/${item.id}/days/${state.selectedDay}`);
      } else {
        await rewardApi('PUT', `/api/habits/${item.id}/days/${state.selectedDay}`, { mode: 'standard' });
      }
    });
  }

  function makeHabit(item) {
    return run(async () => {
      await HH.api('PATCH', `/api/habits/${item.id}`, { kind: 'habit' });
      toast(`"${item.name}" is now a daily habit.`);
    });
  }

  // ---------- Recent and to-dos ----------

  function renderRecent() {
    const completed = $("[data-completed]");
    if (completed) {
      completed.replaceChildren();
      const done = state.data.habits.filter((habit) => habit.done);
      if (!done.length) completed.append(make("li", "empty-note", "No habits completed on this day yet."));
      done.forEach((habit) => completed.append(make("li", null, `${habit.emoji || "✓"} ${habit.name}`)));
    }
    const recent = state.data.recent || [];
    el.recent.replaceChildren();
    el.recentEmpty.hidden = recent.length > 0;

    recent.forEach((entry) => {
      const li = make('li');
      const icon = make('span', null, entry.emoji || '✓');
      icon.setAttribute('aria-hidden', 'true');
      li.append(icon, make('span', null, entry.name), make('small', null, dayLabel(entry.day)));
      el.recent.append(li);
    });
  }

  function renderTodos() {
    const todos = state.data.todos || [];
    const done = todos.filter((todo) => todo.done).length;
    el.todoCount.textContent = `${done}/${todos.length}`;
    el.todoEmpty.hidden = todos.length > 0;

    el.todoList.replaceChildren();
    todos.forEach((todo) => el.todoList.append(todoItem(todo)));
  }

  function todoItem(todo) {
    const li = make('li', `todo-item${todo.done ? ' is-done' : ''}`);

    const check = make('button', 'habit-check todo-check');
    check.type = 'button';
    check.setAttribute('aria-pressed', String(todo.done));
    check.setAttribute('aria-label', `${todo.done ? 'Mark not done' : 'Mark done'}: ${todo.text}`);
    if (todo.done) check.append(checkIcon());
    check.addEventListener('click', () => run(() => HH.api('PATCH', `/api/todos/${todo.id}`, { done: !todo.done })));

    const text = make('span', 'todo-text', todo.text);

    const remove = make('button', 'remove-button', '×');
    remove.type = 'button';
    remove.setAttribute('aria-label', `Remove ${todo.text}`);
    remove.addEventListener('click', () => run(() => HH.api('DELETE', `/api/todos/${todo.id}`)));

    li.append(check, text, remove);
    return li;
  }

  // ---------- Day strip and filters ----------

  function renderDayStrip() {
    el.dayStrip.replaceChildren();
    for (let back = 6; back >= 0; back -= 1) {
      const key = HH.addDays(state.selectedDay, -back);
      const button = make('button', 'day-button');
      button.type = 'button';
      button.setAttribute('aria-label', HH.formatDay(key, { weekday: 'long', month: 'long', day: 'numeric' }));
      const isSelected = key === state.selectedDay;
      button.setAttribute('aria-pressed', String(isSelected));
      if (isSelected) button.classList.add('is-selected');
      if (key === TODAY) button.classList.add('is-today');

      button.append(
        make('span', null, HH.formatDay(key, { weekday: 'short' })),
        make('strong', null, HH.formatDay(key, { day: 'numeric' }))
      );
      button.addEventListener('click', () => selectDay(key));
      el.dayStrip.append(button);
    }

    el.dayHeading.textContent = state.selectedDay === TODAY
      ? (isHabitsPage ? 'All habits' : 'What you did')
      : HH.formatDay(state.selectedDay, { weekday: 'long', month: 'short', day: 'numeric' });
    if (el.todoEmpty) el.todoEmpty.textContent = state.selectedDay === TODAY
      ? 'Nothing planned for today yet.'
      : 'Nothing planned for this day.';
  }

  function selectDay(day) {
    state.selectedDay = day;
    state.justDone = null;
    load().catch(showError);
  }

  function syncFilterChips() {
    el.filterChips.forEach((chip) => {
      chip.setAttribute('aria-pressed', String(chip.dataset.filter === state.filter));
    });
  }

  el.filterChips.forEach((chip) => {
    chip.addEventListener('click', () => {
      state.filter = chip.dataset.filter;
      syncFilterChips();
      renderHabits();
    });
  });

  el.search.addEventListener('input', () => {
    state.query = el.search.value;
    renderHabits();
  });

  // ---------- Archive (with confirmation) and archived list ----------

  function openArchive(item, trigger) {
    state.archiveTarget = item;
    el.confirmText.textContent = `"${item.name}" will leave your board. Its past days stay in your analysis, and you can restore it from Archived habits.`;
    openDialog(el.confirmDialog, trigger);
  }

  el.confirmYes.addEventListener('click', () => {
    const item = state.archiveTarget;
    if (!item) return;
    HH.busy(el.confirmYes, async () => {
      try {
        await rewardApi('DELETE', `/api/habits/${item.id}`);
        state.archiveTarget = null;
        el.confirmDialog.close();
        toast(`"${item.name}" was archived. Its history is kept.`);
        await load();
        await loadArchived();
      } catch (error) {
        el.confirmText.textContent = error.message || 'Could not archive this habit. Please try again.';
      }
    });
  });

  async function loadArchived() {
    if (!el.archivePanel) return;
    try {
      const result = await HH.api('GET', '/api/habits/archived');
      state.archived = result.habits || [];
      renderArchived();
    } catch (error) {
      showError(error);
    }
  }

  function renderArchived() {
    el.archived.replaceChildren();
    el.archiveCount.textContent = state.archived.length ? `(${state.archived.length})` : '';
    el.archivedEmpty.hidden = state.archived.length > 0;

    state.archived.forEach((habit) => {
      const li = make('li');
      const label = make('span', null, `${habit.emoji ? `${habit.emoji} ` : ''}${habit.name}`);
      const date = make('small', null, `Archived ${HH.formatDay(habit.archived_on, { day: 'numeric', month: 'short' })}`);
      const restore = make('button', 'edit-button', 'Restore');
      restore.type = 'button';
      restore.setAttribute('aria-label', `Restore ${habit.name}`);
      restore.addEventListener('click', () => HH.busy(restore, async () => {
        try {
          await HH.api('POST', `/api/habits/${habit.id}/restore`, {});
          toast(`"${habit.name}" is back on your board.`);
          await load();
          await loadArchived();
        } catch (error) {
          showError(error);
        }
      }));
      li.append(label, date, restore);
      el.archived.append(li);
    });
  }

  el.archivePanel?.addEventListener('toggle', () => {
    if (el.archivePanel.open) loadArchived();
  });

  // ---------- Edit dialog ----------

  let returnFocus = null;

  function openDialog(dialog, trigger) {
    returnFocus = trigger || document.activeElement;
    if (typeof dialog.showModal === 'function') {
      dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  document.querySelectorAll('[data-close-dialog]').forEach((button) => {
    button.addEventListener('click', () => button.closest('dialog').close());
  });

  [el.editDialog, el.confirmDialog].forEach((dialog) => {
    dialog.addEventListener('close', () => {
      // Only hand focus back when no other dialog has taken over (for example, Archive opened from Edit).
      const another = document.querySelector('dialog[open]');
      if (!another && returnFocus && typeof returnFocus.focus === 'function' && document.contains(returnFocus)) {
        returnFocus.focus();
      }
      returnFocus = null;
    });
  });

  // Radio buttons for the schedule. Only the inputs for the chosen mode are enabled.
  function setScheduleMode(mode) {
    el.editForm.querySelectorAll('input[name="schedule-mode"]').forEach((radio) => {
      radio.checked = radio.value === mode;
    });
    el.editForm.querySelectorAll('input[name="weekday"]').forEach((box) => { box.disabled = mode !== 'weekdays'; });
    el.editGoal.disabled = mode !== 'weekly';
    el.editMonthly.disabled = mode !== 'monthly';
    el.editInterval.disabled = mode !== 'interval';
    el.editScheduleError.textContent = '';
  }

  function updateEditMeasure() {
    const type = el.editType.value;
    const measured = type !== 'boolean';
    el.editMeasure.hidden = !measured;
    el.editUnitField.hidden = type === 'duration';
    el.editStretchField.hidden = !measured;
    el.editTargetLabel.textContent = TARGET_LABELS[type] || 'Daily target';
    el.editGentleValueField.hidden = !measured;
  }

  el.editType.addEventListener('change', updateEditMeasure);

  function openEdit(item, trigger) {
    state.editing = item;
    state.editEmoji = item.emoji || null;
    el.editName.value = item.name;
    el.editNameError.textContent = '';
    el.editSummary.textContent = '';
    el.editType.value = item.habitType || 'boolean';
    el.editTarget.value = item.target ?? '';
    el.editUnit.value = item.habitType === 'duration' ? '' : (item.unit || '');
    el.editStretch.value = item.stretch ?? '';
    el.editTime.value = item.timeOfDay || 'anytime';
    el.editRemind.value = item.remindAt || '';
    setRemindDays(el.editRemindDays, item.remindDays);
    el.editCategory.value = item.category || 'general';
    fillCompanionOptions(item.companionId);
    el.editDifficulty.value = item.difficulty || 'medium';
    el.editReason.value = item.reason || '';
    el.editGentle.value = item.gentleGoal && item.gentleGoal.value != null ? item.gentleGoal.value : '';
    el.editGentleLabel.value = item.gentleGoal?.label || '';
    el.editGoal.value = String(item.weeklyGoal || 7);
    el.editMonthly.value = String(item.monthlyGoal || 12);
    el.editInterval.value = String(item.intervalDays || 2);
    updateEditMeasure();

    const mode = item.scheduleMode === 'weekly' || item.scheduleMode === 'monthly' || item.scheduleMode === 'interval'
      ? item.scheduleMode
      : 'weekdays';
    setScheduleMode(mode);
    const days = dueDayIndexes(item) || [];
    el.editForm.querySelectorAll('input[name="weekday"]').forEach((box) => {
      box.checked = days.includes(Number(box.value));
    });

    el.editPause.textContent = item.paused ? 'Resume' : 'Pause';
    el.editPause.dataset.paused = String(Boolean(item.paused));
    buildEmojiPicker(el.editEmoji, () => state.editEmoji, (value) => { state.editEmoji = value; });
    openDialog(el.editDialog, trigger);
  }

  el.editForm.querySelectorAll('input[name="schedule-mode"]').forEach((radio) => {
    radio.addEventListener('change', () => setScheduleMode(radio.value));
  });

  el.editRemindClear.addEventListener('click', () => { el.editRemind.value = ''; });

  el.editArchive.addEventListener('click', () => {
    const item = state.editing;
    el.editDialog.close();
    if (item) openArchive(item, el.editArchive);
  });

  el.editPause.addEventListener('click', () => {
    const item = state.editing;
    if (!item) return;
    const resume = el.editPause.dataset.paused === 'true';
    HH.busy(el.editPause, async () => {
      try {
        await HH.api('POST', `/api/habits/${item.id}/${resume ? 'resume' : 'pause'}`, {});
        el.editDialog.close();
        toast(resume ? `"${item.name}" is back on.` : `"${item.name}" is paused. Its streak waits for you.`);
        await load();
      } catch (error) {
        if (error.status === 401) return showError(error);
        el.editSummary.textContent = error.message || 'Could not change the pause. Please try again.';
      }
    });
  });

  el.editForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const item = state.editing;
    if (!item) return;

    const name = el.editName.value.trim();
    if (!name) {
      el.editNameError.textContent = 'Give your habit a name first.';
      el.editName.setAttribute('aria-invalid', 'true');
      el.editName.focus();
      return;
    }
    el.editName.removeAttribute('aria-invalid');
    el.editNameError.textContent = '';

    const type = el.editType.value;
    const body = {
      name,
      emoji: state.editEmoji,
      timeOfDay: el.editTime.value,
      remindAt: el.editRemind.value ? el.editRemind.value.slice(0, 5) : null,
      remindDays: readRemindDays(el.editRemindDays),
      category: el.editCategory.value,
      difficulty: el.editDifficulty.value,
      reason: el.editReason.value.trim(),
      habitType: type
    };
    if (type === 'boolean') {
      body.targetValue = null;
      body.stretchValue = null;
      body.unit = null;
      body.gentleValue = null;
    } else {
      body.targetValue = el.editTarget.value === '' ? null : Number(el.editTarget.value);
      body.stretchValue = el.editStretch.value === '' ? null : Number(el.editStretch.value);
      if (type !== 'duration') body.unit = el.editUnit.value.trim();
      body.gentleValue = el.editGentle.value === '' ? null : Number(el.editGentle.value);
    }
    // Only a changed gentle wording starts a new version, so unchanged edits leave the history alone.
    const wording = el.editGentleLabel.value.trim() || null;
    if ((item.gentleGoal?.label || null) !== wording) body.gentleLabel = wording;
    else delete body.gentleLabel;

    const mode = el.editForm.querySelector('input[name="schedule-mode"]:checked')?.value || 'weekdays';
    el.editScheduleError.textContent = '';
    if (mode === 'weekdays') {
      const days = [...el.editForm.querySelectorAll('input[name="weekday"]:checked')].map((box) => Number(box.value));
      if (days.length === 0) {
        el.editScheduleError.textContent = 'Pick at least one day.';
        return;
      }
      body.scheduleMode = 'weekdays';
      body.scheduleDays = days;
    } else if (mode === 'weekly') {
      body.scheduleMode = 'weekly';
      body.weeklyGoal = Number(el.editGoal.value) || 7;
    } else if (mode === 'monthly') {
      body.scheduleMode = 'monthly';
      body.monthlyGoal = Number(el.editMonthly.value);
    } else {
      body.scheduleMode = 'interval';
      body.intervalDays = Number(el.editInterval.value);
    }

    body.companionId = el.editCompanion.value === '' ? null : Number(el.editCompanion.value);
    el.editSummary.textContent = '';
    HH.busy(el.editSave, async () => {
      try {
        await HH.api('PATCH', `/api/habits/${item.id}`, body);
        el.editDialog.close();
        toast(`Saved "${name}".`);
        await load();
      } catch (error) {
        if (error.status === 401) return showError(error);
        el.editSummary.textContent = error.message || 'Could not save. Please try again.';
      }
    });
  });

  // ---------- Emoji picker (add form and edit dialog) ----------

  // A radio group with roving focus: arrow keys move and select.
  function buildEmojiPicker(container, getValue, setValue) {
    container.replaceChildren();
    const options = [{ value: null, label: 'No icon' }, ...state.emojis.map((emoji) => ({ value: emoji, label: emoji }))];
    const buttons = options.map((option) => {
      const button = make('button', `emoji-option${option.value === null ? ' is-none' : ''}`, option.label);
      button.type = 'button';
      button.setAttribute('role', 'radio');
      button.setAttribute('aria-label', option.value === null ? 'No icon' : `Icon ${option.value}`);
      button.addEventListener('click', () => select(option.value));
      button.addEventListener('keydown', (event) => {
        const keys = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
        if (!(event.key in keys)) return;
        event.preventDefault();
        const index = buttons.indexOf(button);
        const next = buttons[(index + keys[event.key] + buttons.length) % buttons.length];
        next.focus();
        select(options[buttons.indexOf(next)].value);
      });
      container.append(button);
      return button;
    });

    function select(value) {
      setValue(value);
      paint();
    }

    function paint() {
      const current = getValue();
      buttons.forEach((button, index) => {
        const checked = options[index].value === current;
        button.setAttribute('aria-checked', String(checked));
        button.tabIndex = checked || (current === null && index === 0) ? 0 : -1;
      });
    }
    paint();
  }

  // ---------- Add a habit ----------

  const TARGET_LABELS = {
    quantitative: 'Daily target',
    duration: 'Minutes a day',
    reduction: 'Daily limit'
  };

  // Shows only the fields that apply to the choices made so far.
  function setKind(kind) {
    kind = defaultKind;
    state.addKind = kind;
    el.kindToggle.querySelectorAll('button').forEach((button) => {
      const on = button.dataset.kind === kind;
      button.setAttribute('aria-checked', String(on));
      button.classList.toggle('is-on', on);
      button.tabIndex = on ? 0 : -1;
    });
    const isHabit = kind === 'habit';
    const type = el.habitType.value;
    const measured = isHabit && type !== 'boolean';
    const period = el.habitGoal.value;
    el.typeField.hidden = !isHabit;
    el.goalField.hidden = !isHabit;
    el.remindField.hidden = !isHabit;
    el.measureFields.hidden = !measured;
    el.unitField.hidden = type === 'duration';
    el.stretchField.hidden = !measured;
    el.targetLabel.textContent = TARGET_LABELS[type] || 'Daily target';
    el.stretchLabel.textContent = type === 'reduction' ? 'Stretch limit (lower)' : 'Stretch target (higher)';
    el.gentleFields.hidden = !isHabit;
    el.gentleValueField.hidden = !measured;
    el.periodField.hidden = !isHabit || !['monthly', 'interval'].includes(period);
    el.periodLabel.textContent = period === 'interval' ? 'Every how many days?' : 'Days in a month';
    el.habitPeriod.min = period === 'interval' ? '2' : '1';
    el.habitPeriod.max = period === 'interval' ? '30' : '31';
  }

  el.habitType.addEventListener('change', () => setKind(state.addKind));
  el.habitGoal.addEventListener('change', () => {
    if (el.habitGoal.value === 'monthly') el.habitPeriod.value = '12';
    if (el.habitGoal.value === 'interval') el.habitPeriod.value = '2';
    setKind(state.addKind);
  });

  el.kindToggle.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-kind]');
    if (button) setKind(button.dataset.kind);
  });

  el.kindToggle.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const next = state.addKind === 'habit' ? 'activity' : 'habit';
    setKind(next);
    el.kindToggle.querySelector(`[data-kind="${next}"]`).focus();
  });

  // Turns the goal choice into the schedule fields the server expects.
  function applySchedule(body, choice, number) {
    if (choice === 'monthly') {
      body.scheduleMode = 'monthly';
      body.monthlyGoal = Number(number);
    } else if (choice === 'interval') {
      body.scheduleMode = 'interval';
      body.intervalDays = Number(number);
    } else {
      body.weeklyGoal = Number(choice) || 7;
    }
  }

  el.addForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const name = el.habitName.value.trim();
    if (!name) {
      say('Give your new habit a name first.', false);
      el.habitName.setAttribute('aria-invalid', 'true');
      el.habitName.focus();
      return;
    }
    el.habitName.removeAttribute('aria-invalid');

    const isActivity = state.addKind === 'activity';
    const body = {
      name,
      emoji: state.addEmoji,
      kind: state.addKind,
      timeOfDay: el.habitTime.value,
      category: el.habitCategory.value,
      difficulty: el.habitDifficulty.value,
      reason: el.habitReason.value.trim(),
      // An activity belongs to the day it happened. A new habit starts today.
      day: isActivity ? state.selectedDay : TODAY
    };
    if (!isActivity) {
      const type = el.habitType.value;
      body.habitType = type;
      if (type !== 'boolean') {
        body.targetValue = el.habitTarget.value === '' ? null : Number(el.habitTarget.value);
        body.stretchValue = el.habitStretch.value === '' ? null : Number(el.habitStretch.value);
        if (type !== 'duration') body.unit = el.habitUnit.value.trim();
        body.gentleValue = el.habitGentle.value === '' ? null : Number(el.habitGentle.value);
      }
      body.gentleLabel = el.habitGentleLabel.value.trim() || null;
      applySchedule(body, el.habitGoal.value, el.habitPeriod.value);
      body.remindAt = el.habitRemind.value ? el.habitRemind.value.slice(0, 5) : null;
      if (body.remindAt) body.remindDays = readRemindDays(el.habitRemindDays);
    }

    HH.busy(el.addSubmit, async () => {
      try {
        await HH.api('POST', '/api/habits', body);
        el.addForm.reset();
        state.addEmoji = null;
        buildEmojiPicker(el.emojiPicker, () => state.addEmoji, (value) => { state.addEmoji = value; });
        setKind(defaultKind);
        say(isActivity
          ? `Logged "${name}". Tap "Make it a habit" to keep it going.`
          : `Planted "${name}". Your next small step starts today.`, true);
        toast(isActivity ? 'Activity logged.' : 'Habit added.');
        await load();
        el.habitName.focus();
      } catch (error) {
        showError(error);
      }
    });
  });

  // ---------- One-time tasks ----------

  el.todoForm?.addEventListener('submit', (event) => {
    event.preventDefault();
    const text = el.todoText.value.trim();
    if (!text) {
      el.todoText.focus();
      return;
    }
    run(async () => {
      await HH.api('POST', '/api/todos', { day: state.selectedDay, text });
      el.todoText.value = '';
    }).then(() => el.todoText.focus());
  });

  // ---------- Reminders ----------

  async function syncReminders() {
    if (!HH.reminders.supported()) {
      el.reminderToggle.disabled = true;
      el.reminderCopy.textContent = 'Reminders need a browser with notifications. On iPhone, add this page to your Home Screen first.';
      return;
    }

    const subscription = await HH.reminders.current();
    state.remindersOn = Boolean(subscription);
    if (subscription) await HH.reminders.refresh(subscription);

    el.reminderToggle.textContent = state.remindersOn ? 'Reminders are on' : 'Turn on reminders';
    el.reminderToggle.classList.toggle('is-on', state.remindersOn);
    el.reminderToggle.setAttribute('aria-pressed', String(state.remindersOn));
    el.reminderTest.hidden = !state.remindersOn;
    el.reminderCopy.textContent = state.remindersOn
      ? 'On for this device. You get a nudge every 2 hours, plus the time you set on each habit.'
      : 'Get a nudge every 2 hours, and at the time you set on each habit.';
  }

  el.reminderToggle?.addEventListener('click', async () => {
    try {
      if (await HH.reminders.current()) {
        await HH.reminders.disable();
      } else {
        await HH.reminders.enable();
      }
      await syncReminders();
    } catch (error) {
      el.reminderCopy.textContent = error.message;
    }
  });

  el.reminderTest?.addEventListener('click', async () => {
    try {
      const result = await HH.reminders.test();
      el.reminderCopy.textContent = result.sent
        ? 'Test sent. It should pop up in a moment.'
        : 'No device is subscribed yet.';
    } catch (error) {
      el.reminderCopy.textContent = error.message;
    }
  });

  // ---------- Gentle Mode ----------

  // Gentle Mode is switched on and off in Settings. Today only shows that it is on, and the small-step buttons.
  function renderGentle() {
    const panel = document.querySelector('.tracker-panel');
    if (panel) panel.classList.toggle('is-gentle', state.gentle);
    if (el.gentleStatus) el.gentleStatus.hidden = !state.gentle;
  }

  // ---------- Render all ----------

  function render() {
    // A brand-new account starts with the add form open. After that it stays closed until opened.
    if (isHabitsPage && el.addPanel && state.data.habits.length === 0 && !state.addOpened) {
      el.addPanel.open = true;
      state.addOpened = true;
    }
    renderGentle();
    if (el.greeting) renderGreeting();
    renderDayStrip();
    if (el.progressBar) renderProgress();
    if (el.featured) renderPets();
    else if (companionView.pending) showRewardFeedback(state.data.companion);
    renderHabits();
    if (el.recent) renderRecent();
    if (el.todoList) renderTodos();
    state.justDone = null;
    el.goToday.disabled = state.selectedDay === TODAY;
  }

  el.previousWeek.addEventListener('click', () => selectDay(HH.addDays(state.selectedDay, -7)));
  el.goToday.addEventListener('click', () => selectDay(TODAY));

  // ---------- Start ----------

  async function init() {
    const session = await HH.requireSession();
    if (!session) return;

    HH.setupNav(session, isHabitsPage ? 'habits' : 'today');
    document.addEventListener('flourish:habits-changed', () => load());
    state.firstName = session.user.name.split(' ')[0];
    state.gentle = Boolean(session.user.gentleMode);
    renderGentle();
    const welcome = document.querySelector('[data-welcome]');
    if (welcome) welcome.textContent = `Welcome back, ${state.firstName}. Your buddies are glad you're here.`;
    el.dateStamp.textContent = HH.formatDay(TODAY, { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
    if (el.todoEmpty) el.todoEmpty.textContent = 'Nothing planned for today yet.';

    try {
      const catalog = await HH.api('GET', '/api/catalog');
      state.emojis = catalog.emojis;
      buildEmojiPicker(el.emojiPicker, () => state.addEmoji, (value) => { state.addEmoji = value; });
      setKind(defaultKind);
      await load();
      loadArchived();
      if (el.reminderToggle) syncReminders().catch(() => {});
    } catch (error) {
      showError(error);
    }
  }

  init();
})();
