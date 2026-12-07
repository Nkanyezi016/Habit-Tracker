// The Flourish helper on Habits. It asks the server for a checklist of small habits and activities, the person ticks
// what they want, and only then are those added. Text is set with textContent only.
(function () {
  'use strict';

  const form = document.querySelector('[data-assistant-form]');
  if (!form || !window.HH) return;
  const input = document.querySelector('[data-assistant-input]');
  const log = document.querySelector('[data-assistant-log]');
  const checklist = document.querySelector('[data-assistant-checklist]');
  const items = document.querySelector('[data-assistant-items]');
  const status = document.querySelector('[data-assistant-status]');
  let current = [];

  function message(who, text) {
    const p = document.createElement('p');
    p.className = `assistant-msg assistant-${who}`;
    const label = document.createElement('strong');
    label.textContent = who === 'you' ? 'You' : 'Flourish';
    const body = document.createElement('span');
    body.textContent = text;
    p.append(label, ' ', body);
    log.append(p);
    p.scrollIntoView({ block: 'nearest' });
  }

  function renderItems(list) {
    items.replaceChildren();
    checklist.hidden = list.length === 0;
    list.forEach((item, index) => {
      const li = document.createElement('li');
      const label = document.createElement('label');
      label.className = 'assistant-item';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.value = String(index);
      box.id = `assistant-item-${index}`;
      label.htmlFor = box.id;
      const text = document.createElement('span');
      text.textContent = `${item.emoji} ${item.name}`;
      const meta = document.createElement('small');
      meta.textContent = `${item.kind === 'habit' ? 'Habit' : 'Activity'} · about ${item.minutes} min · ${item.reason}`;
      const wrap = document.createElement('div');
      wrap.append(text, meta);
      label.append(box, wrap);
      li.append(label);
      items.append(li);
    });
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    const button = form.querySelector('button');
    message('you', text);
    input.value = '';
    button.disabled = true;
    try {
      const result = await HH.api('POST', '/api/assistant', { message: text });
      message('flourish', result.reply);
      current = result.suggestions || [];
      renderItems(current);
      status.textContent = '';
    } catch (error) {
      message('flourish', 'Sorry, I could not come up with ideas just now. Please try again.');
    } finally {
      button.disabled = false;
    }
  });

  checklist.addEventListener('submit', async (event) => {
    event.preventDefault();
    const picked = [...items.querySelectorAll('input:checked')].map((box) => current[Number(box.value)]).filter(Boolean);
    if (!picked.length) {
      status.textContent = 'Tick at least one to add it.';
      return;
    }
    const button = checklist.querySelector('[data-assistant-add]');
    button.disabled = true;
    const added = [];
    const failed = [];
    for (const item of picked) {
      const body = { name: item.name, emoji: item.emoji, kind: item.kind, timeOfDay: item.timeOfDay, category: item.category, reason: item.reason };
      if (item.starterKey) body.starterKey = item.starterKey;
      try {
        await HH.api('POST', '/api/habits', body);
        added.push(item);
      } catch (error) {
        failed.push(item.name);
      }
    }
    button.disabled = false;
    current = current.filter((item) => !added.includes(item));
    renderItems(current);
    const parts = [];
    if (added.length) parts.push(`Added ${added.length} to your account. Activities appear on Today; recurring habits appear here.`);
    if (failed.length) parts.push(`Could not add: ${failed.join(', ')}.`);
    status.textContent = parts.join(' ');
    if (added.length) document.dispatchEvent(new CustomEvent('flourish:habits-changed'));
  });
})();
