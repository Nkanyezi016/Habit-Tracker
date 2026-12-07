// Habit stacks on the focus page: "After I [routine], I will [habit]", with an optional small step and a short list of
// obstacles. Built with DOM methods only, so the person's own words are never read as HTML.
(function () {
  'use strict';

  const $ = (selector) => document.querySelector(selector);
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  };

  function showError(message) {
    const alert = $('[data-stacks-alert]');
    alert.textContent = message || '';
    alert.hidden = !message;
  }

  let habits = [];
  let stacks = [];

  // People often type "After I…" or "I will…" themselves, so the lead-in is removed before the sentence is built.
  const routineOf = (stack) => stack.anchor.replace(/^after\s+(i\s+)?/i, '');
  const actionOf = (stack) => stack.action.replace(/^i\s+will\s+/i, '');

  function habitOption(habit) {
    const option = el('option', '', `${habit.emoji ?? ''} ${habit.name}`.trim());
    option.value = String(habit.id);
    return option;
  }

  function fillHabitSelect() {
    const select = $('[data-stack-habit]');
    const taken = new Set(stacks.map((stack) => stack.habitId));
    select.replaceChildren();
    const free = habits.filter((habit) => !taken.has(habit.id));
    if (free.length === 0) {
      select.append(el('option', '', 'Every habit already has a stack'));
      select.disabled = true;
      $('[data-stack-save]').disabled = true;
      return;
    }
    select.disabled = false;
    $('[data-stack-save]').disabled = false;
    free.forEach((habit) => select.append(habitOption(habit)));
  }

  function obstacleRow(stack, obstacle) {
    const row = el('li', 'stack-obstacle');
    row.append(el('span', 'stack-obstacle-note', obstacle.note));
    const remove = el('button', 'hh-btn hh-btn--ghost hh-btn--sm', 'Remove');
    remove.type = 'button';
    remove.setAttribute('aria-label', `Remove this note about ${stack.habitName || 'the habit'}`);
    remove.addEventListener('click', () => removeObstacle(obstacle.id));
    row.append(remove);
    return row;
  }

  function stackItem(stack) {
    const item = el('li', 'stack-item');
    const sentence = el('p', 'stack-sentence');
    sentence.append(document.createTextNode('After I '), el('strong', '', routineOf(stack)), document.createTextNode(', I will '),
      el('strong', '', actionOf(stack)), document.createTextNode('.'));
    item.append(el('p', 'stack-habit', `${stack.habitEmoji ?? ''} ${stack.habitName ?? 'Habit'}`.trim()), sentence);
    if (stack.smallStep) item.append(el('p', 'stack-step', `Small step: ${stack.smallStep}`));

    const obstacles = el('ul', 'stack-obstacles');
    stack.obstacles.forEach((obstacle) => obstacles.append(obstacleRow(stack, obstacle)));
    item.append(obstacles);

    const log = el('form', 'stack-log');
    log.noValidate = true;
    const label = el('label', 'focus-field');
    label.append(el('span', '', 'What got in the way?'));
    const input = el('input');
    input.type = 'text';
    input.maxLength = 200;
    input.name = 'note';
    input.required = true;
    label.append(input);
    const button = el('button', 'hh-btn hh-btn--ghost hh-btn--sm', 'Log obstacle');
    button.type = 'submit';
    log.append(label, button);
    log.addEventListener('submit', (event) => {
      event.preventDefault();
      const note = input.value.trim();
      if (!note) return;
      logObstacle(stack.habitId, note);
    });
    item.append(log);

    const archive = el('button', 'hh-btn hh-btn--ghost hh-btn--sm', 'Archive this stack');
    archive.type = 'button';
    archive.addEventListener('click', () => archiveStack(stack.id));
    item.append(archive);
    return item;
  }

  function render() {
    const list = $('[data-stack-list]');
    list.replaceChildren();
    if (stacks.length === 0) {
      list.append(el('li', 'focus-empty', 'No habit stacks yet. Try linking a new habit to something you already do each day.'));
    } else {
      stacks.forEach((stack) => list.append(stackItem(stack)));
    }
    fillHabitSelect();
  }

  async function run(work) {
    try {
      showError('');
      await work();
      await load();
    } catch (error) {
      showError(error.message || 'That did not save. Please try again.');
    }
  }

  function removeObstacle(id) {
    return run(() => HH.api('DELETE', `/api/obstacles/${id}`));
  }

  function logObstacle(habitId, note) {
    return run(() => HH.api('POST', `/api/habits/${habitId}/obstacles`, { note }));
  }

  function archiveStack(id) {
    return run(() => HH.api('PUT', `/api/habit-stacks/${id}`, { archived: true }));
  }

  async function load() {
    const [today, list] = await Promise.all([
      HH.api('GET', '/api/today'),
      HH.api('GET', '/api/habit-stacks')
    ]);
    habits = (today.habits || []).filter((habit) => habit.kind === 'habit' && !habit.archived);
    stacks = list.stacks || [];
    render();
  }

  function wireForm() {
    $('[data-stack-form]').addEventListener('submit', (event) => {
      event.preventDefault();
      const habitId = $('[data-stack-habit]').value;
      const anchor = $('[data-stack-anchor]').value.trim();
      const action = $('[data-stack-action]').value.trim();
      const smallStep = $('[data-stack-step]').value.trim();
      if (!habitId || anchor.length < 2 || action.length < 2) {
        showError('Write both the routine you already do and the new habit, so the sentence reads clearly.');
        return;
      }
      run(async () => {
        await HH.api('POST', '/api/habit-stacks', { habitId: Number(habitId), anchor, action, smallStep: smallStep || null });
        $('[data-stack-form]').reset();
      });
    });
  }

  async function boot() {
    const session = await HH.session();
    if (!session.user) return;
    wireForm();
    await load();
  }

  boot().catch((error) => showError(error.message || 'Your habit stacks could not be loaded.'));
})();
