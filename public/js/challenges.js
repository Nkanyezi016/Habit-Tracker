// Today's and this week's quests, and the optional challenges: explore, join, see progress, leave, and optionally
// connect with others doing the same challenge. Built with DOM methods only.
// Built with DOM methods only. Declining is quiet, with no count and no penalty.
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

  function bar(label, done, target) {
    const track = el('div', 'co-bar');
    track.setAttribute('role', 'progressbar');
    track.setAttribute('aria-label', label);
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', String(Math.max(1, target)));
    track.setAttribute('aria-valuenow', String(Math.min(done, target)));
    const fill = el('div', 'co-bar-fill');
    fill.style.width = `${target ? Math.min(100, Math.round((done / target) * 100)) : 0}%`;
    track.append(fill);
    return track;
  }

  async function act(method, url, body) {
    try {
      await HH.api(method, url, body);
      showError('');
      await load();
    } catch (error) {
      showError(error.message || 'Something went wrong. Please try again.');
    }
  }

  function questCard(quest, weekly) {
    const li = el('li', 'co-quest');
    li.dataset.done = String(quest.done);
    li.append(el('span', 'co-tag', weekly ? 'Weekly' : 'Daily'));
    li.append(el('p', 'co-name', quest.title));
    li.append(el('p', 'co-desc', quest.text));
    li.append(bar(`${quest.title} progress`, quest.progress, quest.target));
    const unit = weekly ? 'this week' : 'today';
    li.append(el('p', 'co-progress-text', quest.done ? `Done ${unit}. Well done.` : `${quest.progress} of ${quest.target} ${unit}`));
    li.append(el('p', 'co-help', HH.rewardText({ coins: quest.reward })));
    if (!quest.done) {
      const actions = el('div', 'co-actions');
      const decline = el('button', 'hh-btn hh-btn--ghost hh-btn--sm', 'Not for me');
      decline.type = 'button';
      decline.addEventListener('click', () => act('POST', `/api/quests/${encodeURIComponent(quest.key)}/decline`, {}));
      actions.append(decline);
      li.append(actions);
    }
    return li;
  }

  let firstName = 'Friend';

  // Optional: connect with others doing this challenge. Off unless the person ticks it.
  function shareFields() {
    const wrap = el('div', 'co-share');
    const toggle = el('label', 'co-check');
    const box = document.createElement('input');
    box.type = 'checkbox';
    toggle.append(box, el('span', '', 'Connect with others doing this challenge (optional)'));
    const detail = el('div', 'co-share-detail');
    detail.hidden = true;
    const field = el('label', 'hh-field');
    field.append(el('span', 'hh-label', 'Name others will see'));
    const name = document.createElement('input');
    name.className = 'hh-input';
    name.maxLength = 20;
    name.autocomplete = 'off';
    name.value = firstName;
    field.append(name);
    detail.append(field, el('p', 'co-help', 'Others see only this name and how many days you have finished. Nothing else is shared, and you can stop at any time.'));
    box.addEventListener('change', () => { detail.hidden = !box.checked; });
    wrap.append(toggle, detail);
    return {
      node: wrap,
      read: () => (box.checked ? { shareProfile: true, displayName: name.value } : { shareProfile: false })
    };
  }

  function communityBlock(item, community) {
    const key = encodeURIComponent(item.key);
    const box = el('section', 'co-community');
    box.append(el('h3', 'co-sub', 'Others doing this challenge'));

    if (!community || !community.sharing) {
      box.append(el('p', 'co-help', 'You are not sharing your progress in this challenge. Turn it on to connect with others doing it.'));
      const row = el('div', 'co-actions');
      const name = document.createElement('input');
      name.className = 'hh-input';
      name.maxLength = 20;
      name.setAttribute('aria-label', 'Name others will see');
      name.value = firstName;
      const share = el('button', 'hh-btn hh-btn--primary hh-btn--sm', 'Share my progress');
      share.type = 'button';
      share.addEventListener('click', () => act('PATCH', `/api/challenges/${key}/sharing`, { shareProfile: true, displayName: name.value }));
      row.append(name, share);
      box.append(row);
      return box;
    }

    const list = el('ul', 'co-people');
    for (const person of community.participants) {
      const li = el('li', 'co-person');
      li.dataset.you = String(person.you);
      li.append(el('p', 'co-person-name', person.you ? `${person.name} (you)` : person.name));
      li.append(bar(`${person.name} progress`, person.done, person.target));
      li.append(el('p', 'co-progress-text', `${person.done} of ${person.target} days · ${person.daysLeft} day${person.daysLeft === 1 ? '' : 's'} left`));
      if (!person.you) {
        const sent = community.sentToday.includes(person.id);
        const row = el('div', 'co-actions');
        const select = document.createElement('select');
        select.className = 'hh-select';
        select.setAttribute('aria-label', `Encouragement for ${person.name}`);
        for (const option of community.options) {
          const node = el('option', '', option.text);
          node.value = option.key;
          select.append(node);
        }
        const send = el('button', 'hh-btn hh-btn--ghost hh-btn--sm', sent ? 'Sent today' : 'Send');
        send.type = 'button';
        send.disabled = sent;
        send.addEventListener('click', () => act('POST', `/api/challenges/${key}/cheer`, { participationId: person.id, cheerKey: select.value }));
        row.append(select, send);
        li.append(row);
      }
      list.append(li);
    }
    box.append(list);
    if (community.participants.length <= 1) box.append(el('p', 'co-help', 'You are the first one here. Others who join and share will appear here.'));

    box.append(el('h3', 'co-sub', 'Encouragement you received'));
    if (community.cheers.length === 0) {
      box.append(el('p', 'co-help', 'Nothing yet. Kind words from others will appear here.'));
    } else {
      const cheers = el('ul', 'co-cheers');
      for (const cheer of community.cheers) cheers.append(el('li', '', `${cheer.fromName}: ${cheer.text}`));
      box.append(cheers);
    }

    const stop = el('button', 'hh-btn hh-btn--ghost hh-btn--sm', 'Stop sharing');
    stop.type = 'button';
    stop.addEventListener('click', () => act('PATCH', `/api/challenges/${key}/sharing`, { shareProfile: false }));
    box.append(stop);
    return box;
  }

  function challengeCard(item, community) {
    const li = el('li', 'co-challenge');
    const p = item.participation;
    li.dataset.state = p ? p.status : 'open';
    li.append(el('span', 'co-badge', item.emoji));
    li.append(el('p', 'co-name', item.title));
    li.append(el('p', 'co-desc', item.description));
    li.append(el('p', 'co-help', `${item.days} days. Aim for ${item.target} scheduled days. ${item.requirement}`));
    li.append(el('p', 'co-help', `Reward: ${HH.rewardText(item.reward).replace(/^Reward: /, '')}`));

    if (p && p.status === 'joined') {
      li.append(el('p', 'co-progress-text', `${p.progress.done} of ${p.progress.target} days so far. ${p.daysLeft} day${p.daysLeft === 1 ? '' : 's'} left.`));
      li.append(bar(`${item.title} progress`, p.progress.done, p.progress.target));
      li.append(el('p', 'co-habits', `Counting: ${p.habits.map((habit) => habit.name).join(', ')}`));
      li.append(communityBlock(item, community));
      const actions = el('div', 'co-actions');
      const leave = el('button', 'hh-btn hh-btn--ghost hh-btn--sm', 'Leave challenge');
      leave.type = 'button';
      leave.addEventListener('click', () => act('POST', `/api/challenges/${encodeURIComponent(item.key)}/leave`, {}));
      actions.append(leave);
      li.append(actions);
    } else if (p && p.status === 'completed') {
      li.append(el('p', 'co-pill', `Completed ${HH.dateText(p.completedOn)}`));
    } else {
      if (p && p.status === 'left') li.append(el('p', 'co-help', 'This window has closed. You can join again any time.'));
      if (item.eligible) {
        const share = shareFields();
        li.append(share.node);
        const actions = el('div', 'co-actions');
        const join = el('button', 'hh-btn hh-btn--primary hh-btn--sm', 'Join this challenge');
        join.type = 'button';
        join.addEventListener('click', () => act('POST', `/api/challenges/${encodeURIComponent(item.key)}/join`, share.read()));
        actions.append(join);
        li.append(actions);
      } else {
        li.append(el('p', 'co-help', item.reason || 'Not available with your habits yet.'));
      }
    }
    return li;
  }

  function render(quests, challenges, communities) {
    const daily = $('[data-daily]');
    daily.replaceChildren();
    if (quests.daily.length === 0) daily.append(el('li', 'co-empty', 'No quests fit your habits today. That is perfectly fine.'));
    for (const quest of quests.daily) daily.append(questCard(quest, false));

    $('[data-week]').textContent = `Monday ${HH.dateText(quests.week.start)} to Sunday ${HH.dateText(quests.week.end)}`;
    const weekly = $('[data-weekly]');
    weekly.replaceChildren();
    if (quests.weekly.length === 0) weekly.append(el('li', 'co-empty', 'No weekly quests fit your habits right now.'));
    for (const quest of quests.weekly) weekly.append(questCard(quest, true));

    const list = $('[data-challenges]');
    list.replaceChildren();
    for (const item of challenges.challenges) list.append(challengeCard(item, communities[item.key] ?? null));
  }

  async function load() {
    try {
      const [quests, challenges] = await Promise.all([HH.api('GET', '/api/quests'), HH.api('GET', '/api/challenges')]);
      const joined = challenges.challenges.filter((item) => item.participation?.status === 'joined');
      const found = await Promise.all(joined.map((item) => HH.api('GET', `/api/challenges/${encodeURIComponent(item.key)}/community`).catch(() => null)));
      const communities = Object.fromEntries(joined.map((item, index) => [item.key, found[index]]));
      render(quests, challenges, communities);
    } catch (error) {
      showError(error.message || 'Quests could not be loaded. Please try again.');
    }
  }

  async function boot() {
    const session = await HH.session();
    if (!session.user) return window.location.replace('login.html');
    HH.setupNav(session, 'quests');
    firstName = (session.user.name || 'Friend').split(' ')[0];
    await load();
  }

  boot().catch((error) => showError(error.message || 'Quests could not be loaded.'));
})();
