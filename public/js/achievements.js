// The achievement collection: every achievement with its condition, progress, unlock date and reward, plus the garden.
// Built with DOM methods only, so text from the server is never parsed as HTML.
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
    const alert = $('[data-alert]');
    alert.textContent = message || '';
    alert.hidden = !message;
  }

  function card(item) {
    const li = el('li', 'co-card');
    li.dataset.unlocked = String(item.unlocked);
    const top = el('div', 'co-card-top');
    top.append(el('span', 'co-badge', item.emoji), el('div'));
    const info = top.lastChild;
    info.append(el('p', 'co-name', item.title));
    info.append(item.unlocked
      ? el('span', 'co-pill', item.unlockedAt ? `Earned ${HH.dateText(item.unlockedAt)}` : 'Earned')
      : el('span', 'co-pill co-pill--locked', 'Not yet'));
    li.append(top);
    li.append(el('p', 'co-desc', item.description));
    li.append(el('p', 'co-cond', `To unlock: ${item.condition}`));

    const bar = el('div', 'co-bar');
    bar.setAttribute('role', 'progressbar');
    bar.setAttribute('aria-label', `${item.title} progress`);
    bar.setAttribute('aria-valuemin', '0');
    bar.setAttribute('aria-valuemax', '100');
    bar.setAttribute('aria-valuenow', String(item.percent));
    const fill = el('div', 'co-bar-fill');
    fill.style.width = `${Math.min(100, item.percent)}%`;
    bar.append(fill);
    li.append(bar);
    const unit = item.unit && item.target > 1 ? ` ${item.unit}` : '';
    li.append(el('p', 'co-progress-text', `${item.current} of ${item.target}${unit}`));

    li.append(el('p', 'co-help', HH.rewardText(item.reward) || 'No reward attached.'));
    if (item.unlocked) {
      const companion = el('p', 'co-cheer', `${item.cheer}`);
      li.append(companion);
      const actions = el('div', 'co-actions');
      const share = el('button', 'hh-btn hh-btn--ghost hh-btn--sm', 'Share this achievement');
      share.type = 'button';
      share.addEventListener('click', () => HH.shareCard({ ...item }));
      actions.append(share);
      li.append(actions);
    }
    return li;
  }

  function render(data) {
    $('[data-summary]').textContent = `You have earned ${data.unlocked} of ${data.total} achievements, and hold ${HH.coinsText(data.coins)}.`;
    const groups = $('[data-groups]');
    groups.replaceChildren();
    const byGroup = new Map();
    for (const item of data.items) {
      if (!byGroup.has(item.group)) byGroup.set(item.group, []);
      byGroup.get(item.group).push(item);
    }
    for (const [name, items] of byGroup) {
      const section = el('section', 'co-section');
      section.append(el('h3', '', name));
      const list = el('ul', 'co-grid');
      for (const item of items) list.append(card(item));
      section.append(list);
      groups.append(section);
    }

  }

  async function load() {
    try {
      const data = await HH.api('GET', '/api/achievements');
      render(data);
      showError('');
      if (data.celebrate && data.celebrate.length) HH.celebrate(data.celebrate);
    } catch (error) {
      showError(error.message || 'Your achievements could not be loaded. Please try again.');
    }
  }

  async function boot() {
    const session = await HH.session();
    if (!session.user) return window.location.replace('login.html');
    HH.setupNav(session, 'achievements');
    await load();
  }

  boot().catch((error) => showError(error.message || 'Your achievements could not be loaded.'));
})();
