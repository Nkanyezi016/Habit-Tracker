// Shared by Today, the collection and the quests page: celebrations for new achievements, shareable achievement
// cards, the comeback welcome and the quest summary. Text from the server is always set with textContent.
(function () {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const FALLBACK = { paper: '#fffefb', ink: '#2b2a33', violet: '#6f5bd6', mint: '#3f9c7f', wash: '#efeaff' };

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function token(name, fallback) {
    const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return value || fallback;
  }

  function coins(n) {
    return `${n} Bloom Coin${n === 1 ? '' : 's'}`;
  }

  function rewardText(reward) {
    if (!reward) return '';
    const parts = [];
    if (reward.coins) parts.push(coins(reward.coins));
    if (reward.xp) parts.push(`${reward.xp} XP for your companion`);
    return parts.length ? `Reward: ${parts.join(' and ')}` : '';
  }

  function dateText(key) {
    if (!key) return '';
    const date = new Date(key.length === 10 ? `${key}T00:00:00` : key);
    return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  }

  // ---------- Shareable card ----------

  function cardSvg(item) {
    const palette = {
      paper: token('--hh-paper', FALLBACK.paper),
      ink: token('--hh-ink', FALLBACK.ink),
      violet: token('--hh-violet', FALLBACK.violet),
      wash: token('--hh-violet-wash', FALLBACK.wash),
      mint: token('--hh-mint-ink', FALLBACK.mint)
    };
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('xmlns', SVG_NS);
    svg.setAttribute('viewBox', '0 0 1200 630');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', `Achievement card: ${item.title}`);
    const add = (tag, attrs, text) => {
      const node = document.createElementNS(SVG_NS, tag);
      for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
      if (text !== undefined) node.textContent = text;
      svg.append(node);
      return node;
    };
    const font = 'Lexend, Helvetica, Arial, sans-serif';
    add('rect', { x: 0, y: 0, width: 1200, height: 630, fill: palette.paper });
    add('rect', { x: 40, y: 40, width: 1120, height: 550, rx: 40, fill: palette.wash });
    add('circle', { cx: 300, cy: 315, r: 170, fill: palette.paper });
    add('text', { x: 300, y: 362, 'text-anchor': 'middle', 'font-size': 170, 'font-family': 'Segoe UI Emoji, Apple Color Emoji, sans-serif' }, item.emoji || '🌱');
    add('text', { x: 560, y: 230, 'font-size': 26, 'font-family': font, fill: palette.mint, 'font-weight': 600 }, 'ACHIEVEMENT UNLOCKED');
    add('text', { x: 560, y: 310, 'font-size': 72, 'font-family': font, fill: palette.ink, 'font-weight': 700 }, item.title);
    const condition = String(item.condition || item.cheer || '');
    add('text', { x: 560, y: 370, 'font-size': 28, 'font-family': font, fill: palette.ink }, condition.length > 70 ? `${condition.slice(0, 67)}…` : condition);
    const earned = item.unlockedAt ? `Earned ${dateText(item.unlockedAt)}` : '';
    if (earned) add('text', { x: 560, y: 430, 'font-size': 26, 'font-family': font, fill: palette.violet, 'font-weight': 600 }, earned);
    add('text', { x: 1120, y: 560, 'text-anchor': 'end', 'font-size': 30, 'font-family': font, fill: palette.violet, 'font-weight': 700 }, 'Flourish');
    return svg;
  }

  function dialogShell(labelText) {
    const overlay = el('div', 'cx-overlay');
    const panel = el('section', 'cx-panel');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-label', labelText);
    overlay.append(panel);
    return { overlay, panel };
  }

  HH.shareCard = function (item) {
    const { overlay, panel } = dialogShell('Share this achievement');
    panel.append(el('h2', 'cx-title', 'Share this achievement'));
    const preview = el('div', 'cx-card');
    preview.append(cardSvg(item));
    panel.append(preview);
    panel.append(el('p', 'cx-help', 'The card only shows the achievement, its date and Flourish. Nothing about your habits is included.'));
    const actions = el('div', 'cx-actions');
    const close = () => overlay.remove();

    const download = el('button', 'hh-btn hh-btn--primary hh-btn--sm', 'Download image');
    download.type = 'button';
    download.addEventListener('click', () => {
      const markup = new XMLSerializer().serializeToString(cardSvg(item));
      const url = URL.createObjectURL(new Blob([markup], { type: 'image/svg+xml' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `flourish-${item.code || 'achievement'}.svg`;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
    actions.append(download);

    const message = `I earned “${item.title}” in Flourish.`;
    const copy = el('button', 'hh-btn hh-btn--ghost hh-btn--sm', 'Copy message');
    copy.type = 'button';
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(message);
        copy.textContent = 'Copied';
      } catch (error) {
        copy.textContent = 'Could not copy';
      }
    });
    actions.append(copy);

    if (navigator.share) {
      const share = el('button', 'hh-btn hh-btn--ghost hh-btn--sm', 'Share');
      share.type = 'button';
      share.addEventListener('click', () => {
        navigator.share({ title: 'Flourish', text: message }).catch(() => {});
      });
      actions.append(share);
    }

    const done = el('button', 'hh-btn hh-btn--ghost hh-btn--sm', 'Close');
    done.type = 'button';
    done.addEventListener('click', close);
    actions.append(done);
    panel.append(actions);

    overlay.addEventListener('keydown', (event) => { if (event.key === 'Escape') close(); });
    document.body.append(overlay);
    done.focus();
  };

  // ---------- Celebrations ----------

  let celebrating = false;

  async function acknowledge(code) {
    try {
      await HH.api('POST', `/api/achievements/${encodeURIComponent(code)}/acknowledge`, {});
    } catch (error) {
      // If this fails, the celebration simply shows again next time, which is harmless.
    }
  }

  function showNext(queue) {
    const item = queue.shift();
    if (!item) {
      celebrating = false;
      return;
    }
    const { overlay, panel } = dialogShell(`New achievement: ${item.title}`);
    panel.classList.add('cx-celebrate');
    panel.append(el('p', 'cx-kicker', 'New achievement'));
    panel.append(el('p', 'cx-emoji', item.emoji || '🌱'));
    panel.append(el('h2', 'cx-title', item.title));
    if (item.cheer) {
      const line = item.companion ? `${item.companion}: “${item.cheer}”` : `“${item.cheer}”`;
      panel.append(el('p', 'cx-cheer', line));
    }
    const reward = rewardText(item.reward);
    if (reward) panel.append(el('p', 'cx-help', reward));

    const actions = el('div', 'cx-actions');
    const share = el('button', 'hh-btn hh-btn--ghost hh-btn--sm', 'Share');
    share.type = 'button';
    share.addEventListener('click', () => HH.shareCard({ ...item, unlockedAt: new Date().toISOString() }));
    const keep = el('button', 'hh-btn hh-btn--primary hh-btn--sm', queue.length ? 'Next' : 'Keep going');
    keep.type = 'button';
    const finish = () => {
      acknowledge(item.code);
      overlay.remove();
      showNext(queue);
    };
    keep.addEventListener('click', finish);
    overlay.addEventListener('keydown', (event) => { if (event.key === 'Escape') finish(); });
    actions.append(share, keep);
    panel.append(actions);
    document.body.append(overlay);
    keep.focus();
  }

  HH.celebrate = function (items) {
    if (!items || items.length === 0 || celebrating) return;
    celebrating = true;
    showNext(items.slice());
  };

  // ---------- Comeback and quests on Today ----------

  function renderComeback(comeback) {
    const box = document.querySelector('[data-comeback]');
    if (!box) return;
    box.replaceChildren();
    if (!comeback || !comeback.away) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    const card = el('section', 'cb-card');
    if (comeback.welcome) {
      card.append(el('h2', 'cb-title', comeback.message));
      card.append(el('p', 'cb-reassure', comeback.reassurance));
      const kept = comeback.kept;
      card.append(el('p', 'cb-kept', `Still here: ${kept.completions} completions, ${kept.achievements} achievements and ${coins(kept.coins)}.`));
      if (comeback.companion) card.append(el('p', 'cb-greet', `${comeback.companion} is glad you're back.`));
    }
    const plan = comeback.plan;
    if (plan && plan.status === 'offer' && plan.habits && plan.habits.length) {
      card.append(el('p', 'cb-help', 'Want a small restart? Choose up to three habits to focus on for the next week. Nothing about your schedule or goals changes.'));
      const list = el('fieldset', 'cb-choices');
      list.append(el('legend', 'cb-legend', 'Habits to restart with'));
      for (const habit of plan.habits) {
        const label = el('label', 'cb-choice');
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.value = String(habit.id);
        input.checked = true;
        label.append(input, el('span', '', `${habit.emoji ?? '🌿'} ${habit.name}`));
        list.append(label);
      }
      card.append(list);
      const actions = el('div', 'cx-actions');
      const start = el('button', 'hh-btn hh-btn--primary hh-btn--sm', 'Start my restart');
      start.type = 'button';
      start.addEventListener('click', async () => {
        const ids = [...list.querySelectorAll('input:checked')].map((input) => Number(input.value));
        if (ids.length === 0) {
          card.append(el('p', 'cb-help', 'Choose at least one habit, or leave the restart for now.'));
          return;
        }
        await decide('/api/comeback/plan', { habitIds: ids }, box, comeback);
      });
      const later = el('button', 'hh-btn hh-btn--ghost hh-btn--sm', 'Not right now');
      later.type = 'button';
      later.addEventListener('click', () => decide('/api/comeback/dismiss', {}, box, comeback));
      actions.append(start, later);
      card.append(actions);
    } else if (plan && plan.status === 'started') {
      const names = (plan.habits || []).map((habit) => `${habit.emoji ?? '🌿'} ${habit.name}`).join(', ');
      card.append(el('p', 'cb-help', `Your restart: ${plan.done} of ${plan.possible} done so far${plan.finished ? ' (the week is over)' : ''}. ${names}`));
    }
    box.append(card);
  }

  async function decide(url, body, box, previous) {
    try {
      const next = await HH.api('POST', url, body);
      renderComeback(next);
    } catch (error) {
      renderComeback(previous);
      const alert = el('p', 'cb-help', error.message || 'Something went wrong. Please try again.');
      box.append(alert);
    }
  }

  function renderQuestSummary(quests) {
    const box = document.querySelector('[data-quest-summary]');
    if (!box || !quests) return;
    box.replaceChildren();
    const daily = quests.daily || [];
    if (daily.length === 0) {
      box.append(el('span', '', 'No quests today. That is perfectly fine.'));
      return;
    }
    const done = daily.filter((quest) => quest.done).length;
    box.append(el('span', '', `Quests today: ${done} of ${daily.length} done. `));
    const link = el('a', 'cb-link', 'See quests and challenges');
    link.href = 'challenges.html';
    box.append(link);
  }

  HH.renderStage10 = function (data) {
    renderComeback(data.comeback);
    renderQuestSummary(data.quests);
  };
  HH.rewardText = rewardText;
  HH.coinsText = coins;
  HH.dateText = dateText;
})();
