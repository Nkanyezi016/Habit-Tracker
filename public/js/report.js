// Printable weekly and monthly growth report. Built with DOM methods only; server text is never parsed as HTML.
(function () {
  'use strict';

  const params = new URLSearchParams(window.location.search);
  const state = {
    period: params.get('period') === 'month' ? 'month' : 'week',
    anchor: /^\d{4}-\d{2}-\d{2}$/.test(params.get('anchor') || '') ? params.get('anchor') : null
  };

  const $ = (selector) => document.querySelector(selector);
  const make = (tag, text) => {
    const node = document.createElement(tag);
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  };
  const fill = (container, lines, emptyText) => {
    container.replaceChildren();
    if (!lines.length) {
      container.append(make('li', emptyText));
      return;
    }
    for (const line of lines) container.append(make('li', line));
  };

  function shift(key, days) {
    const date = new Date(`${key}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  }

  function formatDay(key) {
    return new Date(`${key}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  }

  function writeUrl() {
    const search = new URLSearchParams();
    search.set('period', state.period);
    if (state.anchor) search.set('anchor', state.anchor);
    window.history.replaceState(null, '', `report.html?${search}`);
  }

  function showError(message) {
    const alert = $('[data-alert]');
    alert.textContent = message || '';
    alert.hidden = !message;
  }

  function render(report) {
    const label = report.period === 'month' ? 'Monthly report' : 'Weekly report';
    document.title = `Flourish · ${label}`;
    $('[data-kicker]').textContent = label;
    $('[data-title]').textContent = `${formatDay(report.from)} to ${formatDay(report.to)}`;
    $('[data-range]').textContent = `${formatDay(report.from)} – ${formatDay(report.to)}`;
    $('[data-lead]').textContent = report.sufficient.enough
      ? `${report.sufficient.opportunities} scheduled days in this period.`
      : `Not enough history yet for personal patterns: ${report.sufficient.opportunities} scheduled days so far, and ${report.sufficient.minimum} are needed. Keep going.`;
    $('[data-generated]').textContent = formatDay(report.generatedOn);

    fill($('[data-accomplishments]'), report.accomplishments, 'Nothing completed in this period yet.');
    fill($('[data-challenges]'), report.challenges, 'No challenges stood out in this period.');
    fill($('[data-milestones]'), report.milestones, 'No milestones in this period.');
    fill($('[data-next]'), report.nextSteps, 'No next steps yet.');

    const habitBody = $('[data-habits] tbody');
    habitBody.replaceChildren();
    if (!report.perHabit.length) {
      habitBody.append(rowOf(['No habits were scheduled in this period.', '', '']));
    }
    for (const habit of report.perHabit) {
      habitBody.append(rowOf([habit.name, `${habit.done} of ${habit.opps}`, habit.rate === null ? '—' : `${habit.rate}%`]));
    }

    const dayBody = $('[data-weekdays] tbody');
    dayBody.replaceChildren();
    for (const day of report.weekdays) {
      dayBody.append(rowOf([day.name, String(day.opps), day.rate === null ? '—' : `${day.rate}%`]));
    }
  }

  function rowOf(cells) {
    const row = make('tr');
    cells.forEach((text, index) => {
      const cell = make(index === 0 ? 'th' : 'td', text);
      if (index === 0) cell.scope = 'row';
      row.append(cell);
    });
    return row;
  }

  async function load() {
    try {
      const search = new URLSearchParams({ period: state.period });
      if (state.anchor) search.set('anchor', state.anchor);
      const report = await HH.api('GET', `/api/growth/report?${search}`);
      state.anchor = report.from;
      writeUrl();
      document.querySelectorAll('[data-period]').forEach((node) => {
        node.setAttribute('aria-pressed', String(node.dataset.period === state.period));
      });
      render(report);
      showError('');
    } catch (error) {
      showError(error.message || 'The report could not be loaded. Please try again.');
    }
  }

  async function boot() {
    const session = await HH.session();
    if (!session.user) return window.location.replace('login.html');
    await load();
  }

  document.querySelectorAll('[data-period]').forEach((node) => {
    node.addEventListener('click', () => {
      state.period = node.dataset.period;
      state.anchor = null;
      load();
    });
  });
  document.querySelectorAll('[data-step]').forEach((node) => {
    node.addEventListener('click', () => {
      const days = state.period === 'month' ? 31 : 7;
      const base = state.anchor || HH.today();
      state.anchor = state.period === 'month'
        ? `${shift(base, Number(node.dataset.step) * days).slice(0, 7)}-01`
        : shift(base, Number(node.dataset.step) * days);
      load();
    });
  });
  $('[data-print]').addEventListener('click', () => window.print());

  boot().catch((error) => showError(error.message || 'The report could not be loaded. Please try again.'));
})();
