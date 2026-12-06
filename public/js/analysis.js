// Analysis page: things done and habits completed for a calendar week or month.
(function () {
  'use strict';

  const HH = window.HH;
  const TODAY = HH.today();
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const state = { range: 'week', anchor: TODAY, data: null };

  const el = {
    tabs: document.querySelectorAll('[role="tab"][data-range]'),
    label: document.querySelector('[data-range-label]'),
    steps: document.querySelectorAll('[data-step]'),
    reset: document.querySelector('[data-reset]'),
    error: document.querySelector('[data-error]'),
    stats: document.querySelector('[data-stats]'),
    bestDay: document.querySelector('[data-best-day]'),
    chart: document.querySelector('[data-chart]'),
    habits: document.querySelector('[data-habits]'),
    activities: document.querySelector('[data-activities]'),
    dateStamp: document.querySelector('[data-date-stamp]')
  };

  function make(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function svgEl(tag, attrs) {
    const node = document.createElementNS(SVG_NS, tag);
    Object.entries(attrs || {}).forEach(([key, value]) => node.setAttribute(key, String(value)));
    return node;
  }

  function percent(value) {
    return `${Math.round((value || 0) * 100)}%`;
  }

  function plural(count, word) {
    return `${count} ${word}${count === 1 ? '' : 's'}`;
  }

  // ---------- Loading ----------

  async function load() {
    try {
      state.data = await HH.api('GET', `/api/analysis?range=${state.range}&anchor=${state.anchor}&today=${TODAY}`);
      el.error.textContent = '';
      render();
    } catch (error) {
      if (error.status === 401) {
        window.location.replace('login.html');
        return;
      }
      el.error.textContent = error.message;
    }
  }

  // ---------- Render ----------

  function periodLabel(data) {
    const inCurrent = data.start <= TODAY && TODAY <= data.end;
    if (inCurrent) return state.range === 'week' ? 'This week' : 'This month';
    if (state.range === 'month') return HH.formatDay(data.start, { month: 'long', year: 'numeric' });
    return `${HH.formatDay(data.start, { day: 'numeric', month: 'short' })} – ${HH.formatDay(data.end, { day: 'numeric', month: 'short' })}`;
  }

  function renderTabs() {
    el.tabs.forEach((tab) => {
      const on = tab.dataset.range === state.range;
      tab.setAttribute('aria-selected', String(on));
      tab.classList.toggle('is-on', on);
    });
  }

  function statCard(label, value, sub, fire) {
    const card = make('div', `stat-card${fire ? ' is-fire' : ''}`);
    card.append(make('span', null, label), make('strong', null, value));
    if (sub) card.append(make('small', null, sub));
    return card;
  }

  function renderStats(data) {
    const { totals, streak } = data;
    el.stats.replaceChildren(
      statCard('Things done', String(totals.thingsDone), `${totals.habitsDone} habits · ${totals.activitiesDone} activities`),
      statCard('Habits completed', String(totals.habitsDone), `of ${totals.planned} planned`),
      statCard('Completion rate', percent(totals.rate), 'of your weekly goals'),
      statCard('Active days', String(totals.activeDays), `${totals.perfectDays} perfect ${totals.perfectDays === 1 ? 'day' : 'days'}`),
      statCard('🔥 Current streak', plural(streak.current, 'day'), 'in a row, up to today', true),
      statCard('🔥 Best streak', plural(streak.best, 'day'), 'your longest run', true)
    );

    if (totals.bestDay) {
      el.bestDay.hidden = false;
      el.bestDay.textContent = `Biggest day: ${HH.formatDay(totals.bestDay.day, { weekday: 'long', day: 'numeric', month: 'long' })}, with ${plural(totals.bestDay.total, 'thing')} done.`;
    } else {
      el.bestDay.hidden = true;
    }
  }

  function renderChart(data) {
    el.chart.replaceChildren();
    const days = data.days;
    const count = days.length;
    const width = 640;
    const height = 220;
    const padX = 8;
    const padTop = 14;
    const padBottom = 30;
    const baseline = height - padBottom;
    const plotHeight = baseline - padTop;
    const max = Math.max(1, ...days.map((day) => day.habitsDone + day.activitiesDone));
    const slot = (width - padX * 2) / count;
    const barWidth = Math.min(40, slot * 0.6);

    const summary = `${plural(data.totals.habitsDone, 'habit')} and ${plural(data.totals.activitiesDone, 'activity')} done in this period.`;
    const svg = svgEl('svg', {
      viewBox: `0 0 ${width} ${height}`,
      class: 'chart-svg',
      role: 'img',
      'aria-label': summary,
      preserveAspectRatio: 'xMidYMid meet'
    });

    const defs = svgEl('defs');
    const pattern = svgEl('pattern', { id: 'hatch-activity', width: 6, height: 6, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(-45)' });
    const paper = svgEl('rect', { width: 6, height: 6 });
    paper.style.fill = 'var(--hh-mint)';
    const stripe = svgEl('rect', { width: 2.5, height: 6 });
    stripe.style.fill = 'var(--hh-mint-ink)';
    pattern.append(paper, stripe);
    defs.append(pattern);
    svg.append(defs);

    const axis = svgEl('line', { x1: padX, y1: baseline, x2: width - padX, y2: baseline });
    axis.style.stroke = 'var(--hh-line-strong)';
    svg.append(axis);

    days.forEach((day, index) => {
      const centre = padX + index * slot + slot / 2;
      const x = centre - barWidth / 2;
      const total = day.habitsDone + day.activitiesDone;
      const group = svgEl('g');
      const date = HH.formatDay(day.day, { weekday: 'long', day: 'numeric', month: 'long' });

      if (day.future) {
        const stub = svgEl('rect', { x, y: baseline - 6, width: barWidth, height: 6, rx: 2, class: 'bar-future' });
        group.append(stub);
      } else if (total === 0) {
        group.append(svgEl('rect', { x, y: baseline - 3, width: barWidth, height: 3, rx: 1.5, class: 'bar-empty' }));
      } else {
        const habitHeight = (day.habitsDone / max) * plotHeight;
        const activityHeight = (day.activitiesDone / max) * plotHeight;
        if (day.habitsDone) {
          group.append(svgEl('rect', { x, y: baseline - habitHeight, width: barWidth, height: habitHeight, rx: 3, class: 'bar-habit' }));
        }
        if (day.activitiesDone) {
          group.append(svgEl('rect', {
            x,
            y: baseline - habitHeight - activityHeight,
            width: barWidth,
            height: activityHeight,
            rx: 3,
            class: 'bar-activity'
          }));
        }
      }

      const title = svgEl('title');
      title.textContent = day.future
        ? `${date}: not yet`
        : `${date}: ${plural(day.habitsDone, 'habit')}, ${plural(day.activitiesDone, 'activity')}`;
      group.append(title);

      const label = svgEl('text', { x: centre, y: height - 10, 'text-anchor': 'middle' });
      if (day.day === TODAY) label.setAttribute('class', 'is-today');
      label.textContent = state.range === 'week'
        ? HH.formatDay(day.day, { weekday: 'short' })
        : HH.formatDay(day.day, { day: 'numeric' });
      group.append(label);

      svg.append(group);
    });

    el.chart.append(svg);
  }

  function renderHabits(data) {
    el.habits.replaceChildren();
    if (data.habits.length === 0) {
      el.habits.append(make('p', 'empty-note', 'No habits yet. Plant one on the Today page.'));
      return;
    }

    const list = make('ul', 'stat-list');
    data.habits.forEach((habit) => {
      const item = make('li', 'stat-item');

      const icon = make('span', `habit-emoji${habit.emoji ? '' : ' is-empty'}`, habit.emoji || '');
      icon.setAttribute('aria-hidden', 'true');

      const meta = make('div', 'meta');
      meta.append(make('strong', null, habit.archived ? `${habit.name} (archived)` : habit.name));
      meta.append(make('small', null, `${habit.done} of ${habit.planned} planned · ${percent(habit.rate)}`));

      const track = make('div', 'progress-track');
      track.setAttribute('role', 'progressbar');
      track.setAttribute('aria-label', `${habit.name} completion`);
      track.setAttribute('aria-valuemin', '0');
      track.setAttribute('aria-valuemax', '100');
      track.setAttribute('aria-valuenow', String(Math.round(habit.rate * 100)));
      const fill = make('div', 'progress-fill');
      fill.style.width = `${Math.round(habit.rate * 100)}%`;
      track.append(fill);
      meta.append(track);

      const unit = habit.streakUnit === 'weeks' ? 'week' : 'day';
      const streakText = `${habit.streak} ${unit}${habit.streak === 1 ? '' : 's'}`;
      const streak = make('span', `streak-badge${habit.streak ? '' : ' is-zero'}`);
      streak.append(make('span', 'fire', '🔥'), document.createTextNode(` ${streakText}`));
      streak.setAttribute('aria-label', `${streakText} streak`);

      item.append(icon, meta, streak);
      list.append(item);
    });
    el.habits.append(list);
  }

  function renderActivities(data) {
    el.activities.replaceChildren();
    if (data.activities.length === 0) {
      el.activities.append(make('p', 'empty-note', 'Nothing logged in this period yet. Log something you did from the Today page.'));
      return;
    }

    const chips = make('div', 'activity-chips');
    data.activities.forEach((activity) => {
      const chip = make('span', 'activity-chip');
      chip.append(
        make('span', null, activity.emoji || '✦'),
        make('span', null, activity.name),
        make('small', null, HH.formatDay(activity.day, { weekday: 'short', day: 'numeric', month: 'short' }))
      );
      chips.append(chip);
    });
    el.activities.append(chips);
  }

  function render() {
    const data = state.data;
    renderTabs();
    el.label.textContent = periodLabel(data);
    el.reset.disabled = data.start <= TODAY && TODAY <= data.end;
    renderStats(data);
    renderChart(data);
    renderHabits(data);
    renderActivities(data);
  }

  // ---------- Controls ----------

  el.tabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      state.range = tab.dataset.range;
      load();
    });
  });

  el.steps.forEach((button) => {
    button.addEventListener('click', () => {
      const step = Number(button.dataset.step);
      state.anchor = state.range === 'week' ? HH.addDays(state.anchor, step * 7) : HH.addMonths(state.anchor, step);
      load();
    });
  });

  el.reset.addEventListener('click', () => {
    state.anchor = TODAY;
    load();
  });

  // ---------- Start ----------

  async function init() {
    const session = await HH.requireSession({ pets: false });
    if (!session) return;
    HH.setupNav(session, 'growth');
    el.dateStamp.textContent = HH.formatDay(TODAY, { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
    load();
  }

  init();
})();
