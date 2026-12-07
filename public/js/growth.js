// My Growth: the page. Charts are drawn with SVG and CSS from the numbers the server sends, and each chart has a
// plain-text summary. Text from the server is always placed with textContent, never as HTML.
(function () {
  'use strict';

  const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const BUCKET_LABEL = { morning: 'Morning', afternoon: 'Afternoon', evening: 'Evening', anytime: 'Any time' };
  const STATUS_LABEL = {
    running: 'Running now',
    ended: 'Two weeks are up. Keep it or undo it.',
    kept: 'Kept',
    reverted: 'Undone'
  };
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const state = {
    filters: { from: null, to: null, habit: '', category: '', type: 'all' },
    growth: null,
    busy: false
  };

  const $ = (selector) => document.querySelector(selector);
  const make = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  };
  const svg = (tag, attrs = {}) => {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
    return node;
  };
  const pct = (rate) => (rate === null || rate === undefined ? '—' : `${Math.round(rate * 100)}%`);
  const pctValue = (value) => (value === null || value === undefined ? '—' : `${Math.round(value)}%`);
  const signed = (value) => (value > 0 ? `+${value}` : `${value}`);
  const empty = (text) => make('p', 'gr-empty', text);

  // ---------- Day arithmetic in UTC, so no time zone shifts a day ----------

  function dayIndex(key) {
    const [y, m, d] = key.split('-').map(Number);
    return Date.UTC(y, m - 1, d) / 86400000;
  }
  function keyFromIndex(index) {
    const date = new Date(index * 86400000);
    return date.toISOString().slice(0, 10);
  }
  function weekdayOf(key) {
    return (new Date(`${key}T00:00:00Z`).getUTCDay() + 6) % 7;
  }
  function shortDate(key) {
    return new Date(`${key}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  }
  function longDate(key) {
    return new Date(`${key}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  }

  function showError(message) {
    const alert = $('[data-alert]');
    alert.textContent = message || '';
    alert.hidden = !message;
  }

  // ---------- Overview ----------

  function renderOverview(g) {
    const o = g.overview;
    const dl = $('[data-overview]');
    dl.replaceChildren();
    const items = [
      ['Completed', `${o.completed} of ${o.opportunities} scheduled days`, 'Only days a habit was due are counted.'],
      ['Scheduled completion rate', pct(o.rate), o.opportunities ? '' : 'No scheduled days in this view yet.'],
      ['Current run', `${o.currentRun} in a row`, 'Completed scheduled days in a row, counting back from the latest.'],
      ['Longest run', `${o.longestRun} in a row`, 'The best run for any one habit in this view.'],
      ['Full goal and gentle', `${o.standard} full · ${o.gentle} gentle`, 'Gentle completions count, and they are shown apart.'],
      ['Average progress to targets', pctValue(o.averageTargetProgress === null ? null : o.averageTargetProgress * 100), 'Measured habits only. Capped at 100% for each day.']
    ];
    const wow = g.weekOnWeek;
    items.push(['Last full week', wow.current === null ? '—' : pct(wow.current),
      wow.pointChange === null
        ? 'Not enough history to compare with the week before.'
        : `${signed(wow.pointChange)} percentage points on the week before${wow.percentChange === null ? ' (no percentage change: nothing was done the week before)' : `, which is ${signed(wow.percentChange)}% change`}.`]);
    const mom = g.momentum;
    items.push(['Momentum', mom.pointChange === null ? '—' : `${signed(mom.pointChange)} points`,
      mom.pointChange === null
        ? 'Needs scheduled days in both of the last two weeks.'
        : `Last 7 days at ${pct(mom.rate)}, against ${pct(mom.previousRate)} in the 7 days before. ${mom.formula}`]);
    for (const [label, value, note] of items) {
      const cell = make('div', 'gr-stat');
      cell.append(make('dt', '', label), make('dd', 'gr-stat-value', value));
      if (note) cell.append(make('dd', 'gr-stat-note', note));
      dl.append(cell);
    }
  }

  // ---------- Coach ----------

  function actionButtons(item, onDone) {
    const row = make('div', 'gr-actions');
    const act = (decision, values) => decideCoach(item.key, decision, values);
    const action = item.action;
    if (action.type === 'none') {
      row.append(button('Got it', 'primary', () => act('accept')));
    } else if (action.type === 'review') {
      const link = make('a', 'hh-btn hh-btn--ghost hh-btn--sm', action.label);
      link.href = action.href;
      row.append(link, button('Got it', 'ghost', () => act('accept')));
    } else {
      row.append(button(action.label, 'primary', () => act('accept')));
      row.append(button('Try for two weeks', 'ghost', () => act('experiment')));
      if (action.editable) {
        row.append(button('Change the number', 'ghost', () => onDone('customise')));
      }
    }
    row.append(button('Snooze a week', 'ghost', () => act('snooze')));
    row.append(button('Not for me', 'quiet', () => act('dismiss')));
    return row;
  }

  function button(label, kind, onClick) {
    const node = make('button', kind === 'primary' ? 'hh-btn hh-btn--primary hh-btn--sm' : kind === 'quiet' ? 'hh-btn hh-btn--ghost hh-btn--sm gr-quiet' : 'hh-btn hh-btn--ghost hh-btn--sm', label);
    node.type = 'button';
    node.addEventListener('click', onClick);
    return node;
  }

  function insightCard(item) {
    const card = make('article', `gr-insight gr-insight--${item.rule}`);
    card.append(make('p', 'gr-pattern', item.pattern));
    if (item.data && item.data.done !== undefined) {
      card.append(make('p', 'gr-data', `${item.data.done} of ${item.data.opps} days · ${item.data.rate === null ? '—' : `${item.data.rate}%`} over ${item.data.window}`));
    }
    card.append(make('p', 'gr-explain', item.explanation));

    let customise = null;
    const actions = actionButtons(item, (mode) => {
      if (mode === 'customise' && customise) customise.hidden = !customise.hidden;
    });
    if (item.action.editable) {
      customise = make('div', 'gr-customise');
      customise.hidden = true;
      const key = Object.keys(item.action.editable)[0];
      const spec = item.action.editable[key];
      const label = make('label', 'hh-field');
      label.append(make('span', 'hh-label', key === 'weeklyGoal' ? 'Days a week' : 'Your target'));
      const input = document.createElement('input');
      input.type = 'number';
      input.className = 'hh-input';
      input.min = String(spec.min);
      input.max = String(spec.max);
      input.step = key === 'weeklyGoal' ? '1' : 'any';
      input.value = String(spec.value);
      label.append(input);
      const apply = button('Apply my number', 'primary', () => decideCoach(item.key, 'customise', { [key]: input.value }));
      customise.append(label, apply);
      card.append(actions, customise);
    } else {
      card.append(actions);
    }
    return card;
  }

  async function decideCoach(key, decision, values) {
    if (state.busy) return;
    state.busy = true;
    try {
      const body = { decision };
      if (values) body.values = values;
      await HH.api('POST', `/api/coach/${encodeURIComponent(key)}/decision`, body);
      showError('');
      await loadAll();
    } catch (error) {
      showError(error.message);
    } finally {
      state.busy = false;
    }
  }

  async function experimentAction(id, action) {
    if (state.busy) return;
    state.busy = true;
    try {
      await HH.api('POST', `/api/coach/experiments/${id}/${action}`, {});
      showError('');
      await loadAll();
    } catch (error) {
      showError(error.message);
    } finally {
      state.busy = false;
    }
  }

  function renderCoach(coach) {
    $('[data-coach-mode]').textContent = coach.mode === 'personal' ? 'Based on your history' : 'General tips for now';
    $('[data-coach-message]').textContent = coach.message || 'Every suggestion shows what it noticed, the numbers behind it, why it matters, and one change you could make. Nothing changes until you accept it.';
    const list = $('[data-insights]');
    list.replaceChildren();
    if (!coach.insights.length) {
      list.append(empty('Nothing new to suggest right now. Keep going, and check back.'));
    } else {
      for (const item of coach.insights) list.append(insightCard(item));
    }

    const experiments = $('[data-experiments]');
    experiments.replaceChildren();
    if (!coach.experiments.length) {
      experiments.append(empty('No experiments yet. Try one from a suggestion above.'));
      return;
    }
    for (const item of coach.experiments) {
      const card = make('article', 'gr-experiment');
      card.append(make('p', 'gr-pattern', `${item.habitName}: ${item.kind === 'time' ? `moved to ${BUCKET_LABEL[item.after.timeOfDay] ?? item.after.timeOfDay}` : item.kind === 'target' ? `target ${item.after.targetValue}` : 'a lighter weekly goal'}`));
      card.append(make('p', 'gr-data', `${longDate(item.startedOn)} to ${longDate(item.endsOn)} · ${STATUS_LABEL[item.status] || item.status}`));
      if (item.result) {
        if (item.result.enough) {
          card.append(make('p', 'gr-explain', `Before: ${item.result.before.done} of ${item.result.before.opps} days (${pctValue(item.result.before.rate)}). During the trial: ${item.result.trial.done} of ${item.result.trial.opps} (${pctValue(item.result.trial.rate)}).`));
        }
        card.append(make('p', 'gr-help', item.result.note));
      }
      const row = make('div', 'gr-actions');
      if (item.status !== 'reverted') row.append(button('Keep it', 'primary', () => experimentAction(item.id, 'keep')));
      if (item.status !== 'kept') row.append(button('Undo it', 'ghost', () => experimentAction(item.id, 'revert')));
      if (row.childNodes.length) card.append(row);
      experiments.append(card);
    }
  }

  // ---------- Charts ----------

  function trendChart(g) {
    const daily = g.trends.daily;
    const rolling = g.trends.rolling;
    const box = $('[data-trend]');
    box.replaceChildren();
    if (!daily.length) {
      box.append(empty('No scheduled days in this range yet.'));
      return;
    }
    const width = 640;
    const height = 220;
    const pad = { l: 36, r: 12, t: 12, b: 26 };
    const first = dayIndex(daily[0].day);
    const span = Math.max(1, dayIndex(daily[daily.length - 1].day) - first);
    const x = (day) => pad.l + ((dayIndex(day) - first) / span) * (width - pad.l - pad.r);
    const y = (rate) => pad.t + (1 - rate) * (height - pad.t - pad.b);
    const chart = svg('svg', { viewBox: `0 0 ${width} ${height}`, role: 'img', class: 'gr-chart', focusable: 'false' });
    const title = svg('title');
    title.textContent = `Daily completion rate from ${shortDate(daily[0].day)} to ${shortDate(daily[daily.length - 1].day)}`;
    chart.append(title);
    for (const level of [0, 0.5, 1]) {
      chart.append(svg('line', { x1: pad.l, x2: width - pad.r, y1: y(level), y2: y(level), class: 'gr-grid-line' }));
      const label = svg('text', { x: pad.l - 6, y: y(level) + 4, class: 'gr-axis', 'text-anchor': 'end' });
      label.textContent = `${level * 100}%`;
      chart.append(label);
    }
    const points = (list) => list.map((entry) => `${x(entry.day).toFixed(1)},${y(entry.rate ?? 0).toFixed(1)}`).join(' ');
    chart.append(svg('polyline', { points: points(daily.filter((entry) => entry.rate !== null)), class: 'gr-line-daily', fill: 'none' }));
    chart.append(svg('polyline', { points: points(rolling.filter((entry) => entry.rate !== null)), class: 'gr-line-rolling', fill: 'none' }));
    for (const entry of daily) {
      if (entry.rate === null) continue;
      const dot = svg('circle', { cx: x(entry.day), cy: y(entry.rate), r: 3.5, class: 'gr-dot' });
      const tip = svg('title');
      tip.textContent = `${longDate(entry.day)}: ${entry.done} of ${entry.opps} (${pct(entry.rate)})`;
      dot.append(tip);
      chart.append(dot);
    }
    const startLabel = svg('text', { x: pad.l, y: height - 6, class: 'gr-axis' });
    startLabel.textContent = shortDate(daily[0].day);
    const endLabel = svg('text', { x: width - pad.r, y: height - 6, class: 'gr-axis', 'text-anchor': 'end' });
    endLabel.textContent = shortDate(daily[daily.length - 1].day);
    chart.append(startLabel, endLabel);
    box.append(chart);
    const scheduled = daily.filter((entry) => entry.rate !== null);
    const best = scheduled.reduce((top, entry) => (!top || entry.rate > top.rate ? entry : top), null);
    box.append(make('p', 'gr-summary', `${scheduled.length} days with scheduled habits. Best day ${best ? `${shortDate(best.day)} at ${pct(best.rate)}` : 'not yet'}.`));
  }

  function weeklyBars(g) {
    const weeks = g.trends.weekly;
    const box = $('[data-weekly]');
    box.replaceChildren();
    if (!weeks.length) {
      box.append(empty('No scheduled weeks in this range yet.'));
      return;
    }
    const list = make('ol', 'gr-bars gr-bars--columns');
    list.setAttribute('aria-label', 'Completion rate for each week');
    for (const week of weeks) {
      const item = make('li', 'gr-bar-col');
      const bar = make('div', 'gr-bar-fill');
      bar.style.height = `${Math.round((week.rate ?? 0) * 100)}%`;
      bar.title = `${shortDate(week.start)} week: ${week.done} of ${week.opps}`;
      item.append(make('span', 'gr-bar-value', week.rate === null ? '—' : pct(week.rate)), bar, make('span', 'gr-bar-label', shortDate(week.start)));
      list.append(item);
    }
    box.append(list);
    box.append(make('p', 'gr-summary', `${weeks.length} weeks. Each bar is the share of that week's scheduled days that were completed.`));
  }

  function calendar(g) {
    const box = $('[data-calendar]');
    const legend = $('[data-legend]');
    box.replaceChildren();
    legend.replaceChildren();
    const { from, to } = g.range;
    const byDay = new Map(g.trends.daily.map((entry) => [entry.day, entry]));
    const startIndex = dayIndex(from) - weekdayOf(from);
    const endIndex = dayIndex(to);
    const grid = make('div', 'gr-calendar');
    grid.setAttribute('role', 'img');
    grid.setAttribute('aria-label', `Calendar of completions from ${shortDate(from)} to ${shortDate(to)}`);
    for (let index = startIndex; index <= endIndex; index += 1) {
      const key = keyFromIndex(index);
      const entry = byDay.get(key);
      const cell = make('span', 'gr-cell');
      const level = !entry || entry.rate === null ? 'none' : entry.rate === 0 ? 0 : entry.rate < 0.34 ? 1 : entry.rate < 0.67 ? 2 : entry.rate < 1 ? 3 : 4;
      cell.classList.add(`gr-cell--${level}`);
      if (index < dayIndex(from) || index > endIndex) cell.classList.add('gr-cell--outside');
      cell.title = entry && entry.rate !== null ? `${longDate(key)}: ${entry.done} of ${entry.opps}` : `${longDate(key)}: nothing scheduled`;
      cell.style.gridColumn = String(Math.floor((index - startIndex) / 7) + 1);
      cell.style.gridRow = String(weekdayOf(key) + 1);
      grid.append(cell);
    }
    const labels = make('div', 'gr-calendar-days');
    labels.setAttribute('aria-hidden', 'true');
    WEEKDAYS.forEach((name) => labels.append(make('span', '', name[0])));
    const wrap = make('div', 'gr-calendar-wrap');
    wrap.append(labels, grid);
    box.append(wrap);
    box.append(make('p', 'gr-summary', 'Each square is a day. Darker squares are higher completion rates. Days with nothing scheduled are left blank.'));
    const names = ['Nothing scheduled', 'None done', 'Under a third', 'A third to two thirds', 'Most done', 'All done'];
    const keys = ['none', 0, 1, 2, 3, 4];
    keys.forEach((level, index) => {
      const item = make('span', 'gr-legend-item');
      const swatch = make('span', `gr-cell gr-cell--${level}`);
      swatch.setAttribute('aria-hidden', 'true');
      item.append(swatch, make('span', '', names[index]));
      legend.append(item);
    });
  }

  function barRows(container, rows, emptyText) {
    container.replaceChildren();
    if (!rows.length) {
      container.append(empty(emptyText));
      return;
    }
    const list = make('ul', 'gr-bars');
    for (const row of rows) {
      const li = make('li', 'gr-bar-row');
      const head = make('div', 'gr-bar-head');
      head.append(make('span', 'gr-bar-name', row.label), make('span', 'gr-bar-value', row.value));
      const track = make('div', 'gr-bar-track');
      const fill = make('div', 'gr-bar-fill gr-bar-fill--row');
      fill.style.width = `${Math.round((row.rate ?? 0) * 100)}%`;
      track.append(fill);
      li.append(head, track);
      if (row.note) li.append(make('p', 'gr-help', row.note));
      list.append(li);
    }
    container.append(list);
  }

  function renderHabits(g) {
    const rows = [...g.perHabit].sort((a, b) => (b.rate ?? -1) - (a.rate ?? -1)).map((habit) => {
      const trend = habit.trend === 'improving' ? 'Improving' : habit.trend === 'declining' ? 'Declining' : habit.trend === 'steady' ? 'Steady' : null;
      const notes = [`${habit.standard} full goal, ${habit.gentle} gentle`, `longest run ${habit.longestRun}`];
      if (trend) notes.push(trend.toLowerCase());
      if (habit.targetProgress !== null) notes.push(`${pctValue(habit.targetProgress * 100)} of target on average`);
      return { label: `${habit.name}`, value: `${habit.done} of ${habit.opps} · ${pct(habit.rate)}`, rate: habit.rate, note: notes.join(' · ') };
    });
    barRows($('[data-habits]'), rows, 'No habits in this view yet.');
  }

  function renderCategories(g) {
    const rows = g.categories.map((entry) => ({ label: entry.category, value: `${entry.done} of ${entry.opps} · ${pct(entry.rate)}`, rate: entry.rate }));
    barRows($('[data-categories]'), rows, 'No categories in this view yet.');
  }

  // Focus time for the period: a plain summary, and the days with focus, each as a bar against the best day.
  function renderFocus(g) {
    const focus = g.focus || { summary: '', days: [], minutes: 0 };
    const summary = $('[data-focus]');
    summary.replaceChildren(make('p', 'gr-note', focus.summary));
    const best = focus.days.reduce((max, day) => Math.max(max, day.minutes), 0);
    const rows = focus.days.slice(-14).map((day) => ({
      label: day.day,
      value: `${day.minutes} min · ${day.sessions} ${day.sessions === 1 ? 'session' : 'sessions'}`,
      rate: best > 0 ? day.minutes / best : 0
    }));
    barRows($('[data-focus-days]'), rows, 'No focus sessions in this period yet.');
  }

  // Mood and energy: shown only once there are enough check-ins. Patterns are described, never explained as causes.
  function renderWellbeing(g) {
    const card = $('[data-wellbeing-card]');
    const box = $('[data-wellbeing]');
    const wellbeing = g.wellbeing;
    card.hidden = !wellbeing || wellbeing.checkins === 0;
    if (card.hidden) return;
    box.replaceChildren();
    box.append(make('p', 'gr-note', wellbeing.text));
    if (wellbeing.weekly && wellbeing.weekly.length) {
      const rows = wellbeing.weekly.map((week) => ({
        label: `Week of ${week.week}`,
        value: `mood ${week.mood} of 5 · energy ${week.energy} of 5 · ${week.days} ${week.days === 1 ? 'day' : 'days'}`,
        rate: week.energy / 5
      }));
      const list = make('div');
      box.append(list);
      barRows(list, rows, 'No weeks to show yet.');
    }
    if (wellbeing.pattern) {
      box.append(make('p', 'gr-note', `Days with low energy: ${wellbeing.pattern.lowDays}. Other days: ${wellbeing.pattern.otherDays}.`));
    }
  }

  function renderTimeOfDay(g) {
    const rows = g.timeOfDay.filter((entry) => entry.opps > 0).map((entry) => ({ label: BUCKET_LABEL[entry.bucket], value: `${entry.done} of ${entry.opps} · ${pct(entry.rate)}`, rate: entry.rate }));
    barRows($('[data-timeofday]'), rows, 'Set a time of day on a habit to compare them here.');
  }

  function renderWeekdays(g) {
    const rows = g.weekdays.filter((entry) => entry.opps > 0).map((entry) => ({
      label: entry.name, value: `${entry.done} of ${entry.opps} · ${pct(entry.rate)}`, rate: entry.rate,
      note: entry.ranked ? '' : 'Not enough days yet to rank this weekday.'
    }));
    barRows($('[data-weekdays]'), rows, 'No scheduled days in this view yet.');
  }

  function renderLevels(g) {
    const box = $('[data-levels]');
    box.replaceChildren();
    const total = g.levels.standard + g.levels.gentle;
    if (!total) {
      box.append(empty('No completions in this view yet.'));
      return;
    }
    const bar = make('div', 'gr-stack');
    bar.setAttribute('role', 'img');
    bar.setAttribute('aria-label', `${g.levels.standard} full goal and ${g.levels.gentle} gentle completions`);
    const full = make('div', 'gr-stack-full');
    full.style.width = `${(g.levels.standard / total) * 100}%`;
    const gentle = make('div', 'gr-stack-gentle');
    gentle.style.width = `${(g.levels.gentle / total) * 100}%`;
    bar.append(full, gentle);
    box.append(bar);
    box.append(make('p', 'gr-summary', `${g.levels.standard} at full goal (${pctValue((g.levels.standard / total) * 100)}), ${g.levels.gentle} gentle (${pctValue((g.levels.gentle / total) * 100)}). Gentle completions are real completions, shown apart.`));
  }

  function renderGoals(g) {
    const box = $('[data-goals]');
    box.replaceChildren();
    if (!g.weeklyGoals.length) {
      box.append(empty('Weekly and monthly goals show here once you have one.'));
      return;
    }
    for (const goal of g.weeklyGoals) {
      const block = make('div', 'gr-goal');
      block.append(make('p', 'gr-pattern', `${goal.name}: ${goal.mode === 'monthly' ? 'monthly' : 'weekly'} goal of ${goal.goal}`));
      if (!goal.periods.length) block.append(make('p', 'gr-help', 'No days logged in this range yet.'));
      for (const period of goal.periods.slice(-8)) {
        block.append(make('p', 'gr-data', `${goal.mode === 'monthly' ? period.key : `Week of ${shortDate(period.key)}`}: ${period.done} of ${period.goal} ${period.met ? '· goal met' : ''}`));
      }
      box.append(block);
    }
  }

  function renderStatistics(g) {
    const box = $('[data-statistics]');
    box.replaceChildren();
    const list = make('dl', 'gr-kv');
    const add = (label, value) => {
      list.append(make('dt', '', label), make('dd', '', value));
    };
    const w = g.weekOnWeek;
    add('Week on week, completion rate', w.current === null || w.previous === null
      ? 'Not enough history yet.'
      : `${pct(w.previous)} → ${pct(w.current)}: ${signed(w.pointChange)} percentage points${w.percentChange === null ? ' (no percentage: nothing was done the week before)' : `, a ${signed(w.percentChange)}% change`}.`);
    const latest = g.trends.rolling[g.trends.rolling.length - 1];
    add('Rolling seven-day consistency (latest)', latest && latest.rate !== null ? pct(latest.rate) : 'Not enough days yet.');
    const top = g.weekdays.filter((entry) => entry.ranked && entry.rate !== null).sort((a, b) => b.rate - a.rate).slice(0, 2);
    add('Most consistent weekdays', top.length ? top.map((entry) => `${entry.name} (${pct(entry.rate)})`).join(', ') : 'Needs at least four days of each weekday.');
    const improving = g.perHabit.filter((entry) => entry.trend === 'improving').map((entry) => entry.name);
    const declining = g.perHabit.filter((entry) => entry.trend === 'declining').map((entry) => entry.name);
    add('Improving habits', improving.length ? improving.join(', ') : 'None yet, or not enough history.');
    add('Declining habits', declining.length ? declining.join(', ') : 'None.');
    add('Average progress towards measurable targets', g.overview.averageTargetProgress === null ? 'No measured habits in this view.' : pctValue(g.overview.averageTargetProgress * 100));
    const m = g.momentum;
    add('Momentum', m.pointChange === null ? 'Needs scheduled days in both weeks.' : `${signed(m.pointChange)} percentage points. ${m.formula}`);
    box.append(list);
    box.append(make('p', 'gr-help', 'Percentages are changes in a rate. Points are differences between two rates. The two are not the same thing and are never mixed here.'));
  }

  function renderBests(g) {
    const box = $('[data-bests]');
    box.replaceChildren();
    const bests = g.overview.personalBests;
    const comebacks = g.timeline.filter((event) => event.kind === 'comeback');
    if (!bests.length && !comebacks.length) {
      box.append(empty('Personal bests appear as you build them. Your first run is a good place to start.'));
      return;
    }
    const list = make('ul', 'gr-list');
    for (const best of bests) {
      if (best.kind === 'run') list.append(make('li', '', `Longest run: ${best.value} in a row, ${best.name}`));
      if (best.kind === 'week') list.append(make('li', '', `Most completed in one week: ${best.value}, week of ${shortDate(best.start)}`));
      if (best.kind === 'day') list.append(make('li', '', `Most completed in one day: ${best.value}, ${longDate(best.day)}`));
    }
    for (const back of comebacks.slice(-5)) list.append(make('li', 'gr-comeback', `${longDate(back.day)}: ${back.text}`));
    box.append(list);
  }

  function renderCompanions(g) {
    const box = $('[data-companions]');
    box.replaceChildren();
    if (!g.companions.length) {
      box.append(empty('Companions grow as you complete habits. Adopt one from Settings.'));
      return;
    }
    for (const pet of g.companions) {
      const card = make('div', 'gr-companion');
      card.append(make('p', 'gr-pattern', `${pet.name}`));
      const stageName = pet.stage && typeof pet.stage === 'object' ? pet.stage.name : pet.stage;
      card.append(make('p', 'gr-data', `Level ${pet.level}${stageName ? ` · ${stageName}` : ''} · ${pet.xp} XP`));
      const track = make('div', 'gr-bar-track');
      const fill = make('div', 'gr-bar-fill gr-bar-fill--row');
      fill.style.width = `${pet.percent ?? 100}%`;
      track.append(fill);
      card.append(track);
      card.append(make('p', 'gr-help', pet.nextLevelXp ? `${pet.nextLevelXp - pet.xp} XP to level ${pet.level + 1}` : 'Fully grown for now.'));
      box.append(card);
    }
  }

  function renderTimeline(g) {
    const box = $('[data-timeline]');
    box.replaceChildren();
    const events = g.timeline;
    if (!events.length) {
      box.append(empty('Your timeline fills in as you complete habits.'));
      return;
    }
    const shown = events.slice(-60);
    if (events.length > shown.length) box.append(make('p', 'gr-help', `Showing the latest ${shown.length} of ${events.length} entries.`));
    const list = make('ol', 'gr-timeline');
    for (const event of shown) {
      const item = make('li', `gr-timeline-item gr-timeline-item--${event.kind}`);
      item.append(make('span', 'gr-timeline-day', longDate(event.day)), make('span', 'gr-timeline-text', event.text));
      list.append(item);
    }
    box.append(list);
  }

  // ---------- Filters ----------

  function fillOptions(g) {
    const habit = $('[data-habit]');
    const category = $('[data-category]');
    if (habit.options.length <= 1) {
      for (const item of g.options.habits) {
        const option = make('option', '', item.archived ? `${item.name} (archived)` : item.name);
        option.value = String(item.id);
        habit.append(option);
      }
    }
    if (category.options.length <= 1) {
      for (const name of g.options.categories) {
        const option = make('option', '', name.charAt(0).toUpperCase() + name.slice(1));
        option.value = name;
        category.append(option);
      }
    }
    habit.value = state.filters.habit;
    category.value = state.filters.category;
  }

  function setPreset(days) {
    const today = HH.today();
    state.filters.to = today;
    state.filters.from = keyFromIndex(dayIndex(today) - (days - 1));
    $('[data-from]').value = state.filters.from;
    $('[data-to]').value = state.filters.to;
    document.querySelectorAll('[data-preset]').forEach((node) => {
      node.setAttribute('aria-pressed', String(Number(node.dataset.preset) === days));
    });
  }

  function queryString() {
    const params = new URLSearchParams();
    params.set('from', state.filters.from);
    params.set('to', state.filters.to);
    if (state.filters.habit) params.set('habit', state.filters.habit);
    if (state.filters.category) params.set('category', state.filters.category);
    if (state.filters.type !== 'all') params.set('type', state.filters.type);
    return params.toString();
  }

  function renderAll(g) {
    renderOverview(g);
    trendChart(g);
    weeklyBars(g);
    calendar(g);
    renderHabits(g);
    renderCategories(g);
    renderTimeOfDay(g);
    renderFocus(g);
    renderWellbeing(g);
    renderWeekdays(g);
    renderLevels(g);
    renderGoals(g);
    renderStatistics(g);
    renderBests(g);
    renderCompanions(g);
    renderTimeline(g);
  }

  async function loadAll() {
    $('[data-status]').textContent = 'Updating…';
    try {
      const g = await HH.api('GET', `/api/growth?${queryString()}`);
      state.growth = g;
      fillOptions(g);
      renderAll(g);
      const coach = await HH.api('GET', '/api/coach');
      renderCoach(coach);
      $('[data-status]').textContent = '';
      showError('');
    } catch (error) {
      $('[data-status]').textContent = '';
      showError(error.message || 'My Growth could not be loaded. Please try again.');
    }
  }

  async function boot() {
    const session = await HH.session();
    if (!session.user) return window.location.replace('login.html');
    HH.setupNav(session, 'growth');
    setPreset(90);
    await loadAll();
  }

  document.querySelectorAll('[data-preset]').forEach((node) => {
    node.addEventListener('click', () => {
      setPreset(Number(node.dataset.preset));
      loadAll();
    });
  });
  $('[data-filters]').addEventListener('change', (event) => {
    const target = event.target;
    if (target.matches('[data-from]')) state.filters.from = target.value;
    if (target.matches('[data-to]')) state.filters.to = target.value;
    if (target.matches('[data-habit]')) state.filters.habit = target.value;
    if (target.matches('[data-category]')) state.filters.category = target.value;
    if (target.name === 'type') state.filters.type = target.value;
    if (state.filters.from && state.filters.to && state.filters.from > state.filters.to) {
      showError('The start date must be before the end date.');
      return;
    }
    showError('');
    loadAll();
  });

  boot().catch((error) => showError(error.message || 'My Growth could not be loaded. Please try again.'));
})();
