// My Growth: the last fourteen days as a bar chart, the share of each day's habits that were finished. It works from
// the first day, so a new account sees its first bar straight away. Text is set with textContent only.
(function () {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const root = document.querySelector('[data-recent-chart]');
  if (!root || !window.HH) return;
  const summary = document.querySelector('[data-recent-summary]');
  let timer = null;

  function svg(tag, attrs) {
    const node = document.createElementNS(SVG_NS, tag);
    Object.entries(attrs || {}).forEach(([key, value]) => node.setAttribute(key, String(value)));
    return node;
  }

  function dayNumber(key) {
    return new Date(`${key}T00:00:00`).getDate();
  }

  function longDate(key) {
    return new Date(`${key}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  }

  function draw(days) {
    root.replaceChildren();
    const width = 560;
    const height = 160;
    const pad = { l: 8, r: 8, t: 10, b: 26 };
    const plot = height - pad.t - pad.b;
    const slot = (width - pad.l - pad.r) / days.length;
    const barWidth = slot * 0.62;
    const chart = svg('svg', { viewBox: `0 0 ${width} ${height}`, role: 'img', class: 'rc-svg', focusable: 'false' });
    const title = svg('title', {});
    title.textContent = `Share of habits finished on each of the last ${days.length} days`;
    chart.append(title);

    let activeDays = 0;
    days.forEach((entry, index) => {
      const x = pad.l + index * slot + (slot - barWidth) / 2;
      const rate = entry.total > 0 ? entry.done / entry.total : null;
      if (rate !== null && entry.done > 0) activeDays += 1;
      const barHeight = rate === null ? 2 : Math.max(rate > 0 ? 3 : 0, rate * plot);
      const bar = svg('rect', {
        x: x.toFixed(1), y: (height - pad.b - barHeight).toFixed(1), width: barWidth.toFixed(1), height: barHeight.toFixed(1),
        rx: 3, class: rate === null ? 'rc-bar rc-bar--none' : rate === 1 ? 'rc-bar is-full' : 'rc-bar'
      });
      const tip = svg('title', {});
      tip.textContent = rate === null
        ? `${longDate(entry.day)}: nothing scheduled`
        : `${longDate(entry.day)}: ${entry.done} of ${entry.total} done`;
      bar.append(tip);
      chart.append(bar);
      const label = svg('text', { x: (x + barWidth / 2).toFixed(1), y: height - 8, class: 'rc-label', 'text-anchor': 'middle' });
      label.textContent = String(dayNumber(entry.day));
      chart.append(label);
    });
    chart.append(svg('line', { x1: pad.l, x2: width - pad.r, y1: height - pad.b, y2: height - pad.b, class: 'rc-base' }));
    root.append(chart);

    if (summary) {
      const last = days[days.length - 1];
      summary.textContent = activeDays === 0
        ? 'Finish one habit today to start your line.'
        : `Something finished on ${activeDays} of ${days.length} days${last && last.total > 0 && last.done === last.total ? '. Today is complete.' : '.'}`;
    }
  }

  async function refresh() {
    try {
      const data = await HH.api('GET', `/api/progress/recent?today=${HH.today()}&hour=${new Date().getHours()}`);
      draw(data.days);
    } catch (error) {
      root.replaceChildren();
      if (summary) summary.textContent = 'Your progress line could not be loaded just now.';
    }
  }

  // Today reports each change; wait briefly so a burst of ticks makes one request.
  document.addEventListener('flourish:today-updated', () => {
    clearTimeout(timer);
    timer = setTimeout(refresh, 300);
  });
  refresh();
})();
