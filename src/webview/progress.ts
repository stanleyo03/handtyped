import type { Day, Summary } from '../core/history.ts';
import type { FromProgress, ToProgress } from '../messages.ts';
import { applyTheme } from './theme.ts';

declare function acquireVsCodeApi(): { postMessage(message: FromProgress): void };

const vscode = acquireVsCodeApi();
const $ = (id: string) => document.getElementById(id)!;
const whole = (n: number) => Math.round(n).toLocaleString();
const percent = (n: number) => `${Math.floor(n * 100 + 1e-9)}%`;
const dayName = (at: number) => new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

function el(tag: string, className = '', text = ''): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function tile(label: string, value: string): HTMLElement {
  const node = el('div', 'tile');
  node.append(el('dt', '', label), el('dd', '', value));
  return node;
}

// Charts

type Chart = { title: string; bars?: boolean; value(day: Day): number | null; format(n: number): string; range?: [number, number] };
const WIDTH = 640;
const HEIGHT = 120;
const LEFT = 44;
const TOP = 10;

function svg(tag: string, attributes: Record<string, string | number>, text = ''): SVGElement {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  node.textContent = text;
  return node;
}

/** A round number at or above `n`, so the axis has clean labels. */
function roundUp(n: number): number {
  const size = 10 ** Math.floor(Math.log10(Math.max(n, 1)));
  return [1, 2, 5, 10].map((step) => step * size).find((step) => step >= n) ?? n;
}

function drawChart(days: Day[], { title, bars, value, format, range }: Chart): HTMLElement {
  const values = days.map(value);
  const [low, high] = range ?? [0, roundUp(Math.max(...values.map((v) => v ?? 0), 10))];
  const step = (WIDTH - LEFT) / days.length;
  const x = (i: number) => LEFT + step * (i + 0.5);
  const y = (v: number) => TOP + HEIGHT * (1 - (Math.max(v, low) - low) / (high - low));

  const latest = values.findLast((v) => v !== null && v > 0);
  const picture = svg('svg', { viewBox: `0 0 ${WIDTH} ${HEIGHT + TOP + 24}`, role: 'img' });
  picture.setAttribute('aria-label', `${title}, last ${days.length} days. Latest: ${latest == null ? 'none' : format(latest)}.`);
  for (const v of [low, (low + high) / 2, high]) {
    picture.append(
      svg('line', { x1: LEFT, x2: WIDTH, y1: y(v), y2: y(v), class: 'grid' }),
      svg('text', { x: LEFT - 8, y: y(v) + 4, 'text-anchor': 'end' }, format(v)),
    );
  }
  days.forEach((day, i) => {
    if ((days.length - 1 - i) % 7 === 0) {
      picture.append(svg('text', { x: x(i), y: HEIGHT + TOP + 18, 'text-anchor': i === days.length - 1 ? 'end' : 'middle' }, dayName(day.at)));
    }
  });
  const guide = svg('line', { y1: TOP, y2: TOP + HEIGHT, class: 'guide', visibility: 'hidden' });
  picture.append(guide);
  if (bars) {
    values.forEach((v, i) => {
      if (!v) return;
      const [top, base, half] = [y(v), TOP + HEIGHT, Math.min(step - 2, 24) / 2];
      const r = Math.min(4, half, base - top);
      const [l, right] = [x(i) - half, x(i) + half];
      picture.append(svg('path', { class: 'bar', d: `M${l},${base}V${top + r}Q${l},${top} ${l + r},${top}H${right - r}Q${right},${top} ${right},${top + r}V${base}Z` }));
    });
  } else {
    // Joins the days with typing; days without any have no value to show.
    const points = values.flatMap((v, i) => (v === null ? [] : [[x(i), y(v)] as const]));
    picture.append(svg('polyline', { class: 'path', points: points.map((p) => p.join()).join(' ') }));
    for (const [cx, cy] of points) picture.append(svg('circle', { class: 'dot', cx, cy, r: 4 }));
  }

  const tip = el('div', 'tip');
  tip.hidden = true;
  const plot = el('div', 'plot');
  plot.append(picture, tip);
  plot.addEventListener('pointermove', (e) => {
    const box = picture.getBoundingClientRect();
    const at = ((e.clientX - box.left) / box.width) * WIDTH;
    const i = Math.min(days.length - 1, Math.max(0, Math.floor((at - LEFT) / step)));
    const v = values[i];
    tip.replaceChildren(el('strong', '', v ? format(v) : 'No typing'), el('span', '', dayName(days[i]!.at)));
    tip.hidden = false;
    const left = (x(i) / WIDTH) * box.width;
    tip.style.left = `${Math.min(left + 10, box.width - tip.offsetWidth)}px`;
    guide.setAttribute('x1', String(x(i)));
    guide.setAttribute('x2', String(x(i)));
    guide.setAttribute('visibility', 'visible');
  });
  plot.addEventListener('pointerleave', () => {
    tip.hidden = true;
    guide.setAttribute('visibility', 'hidden');
  });
  const figure = el('figure');
  figure.append(el('figcaption', '', title), plot);
  return figure;
}

function table(head: string[], rows: string[][]): HTMLElement {
  const node = el('table');
  const row = (cells: string[], tag: string) => {
    const tr = el('tr');
    tr.append(...cells.map((c) => el(tag, '', c)));
    return tr;
  };
  const [thead, tbody] = [el('thead'), el('tbody')];
  thead.append(row(head, 'th'));
  tbody.append(...rows.map((r) => row(r, 'td')));
  node.append(thead, tbody);
  return node;
}

function render({ streak, total, days, languages, checks }: Summary): void {
  const any = total.changes > 0 || checks.total > 0;
  $('no-history').hidden = any;
  $('history').hidden = !any;
  if (!any) return;
  $('tiles').replaceChildren(
    tile('Day streak', whole(streak)),
    tile('Lines typed', whole(total.lines)),
    tile('Average speed', `${whole(total.wpm)} WPM`),
    tile('Accuracy', percent(total.accuracy)),
    ...(checks.total > 0 ? [tile('Quick checks right', `${checks.correct} of ${checks.total}`)] : []),
  );
  const lowest = Math.min(...days.map((d) => d.accuracy ?? 1));
  $('charts').replaceChildren(
    drawChart(days, { title: 'Lines typed per day', bars: true, value: (d) => d.lines, format: whole }),
    drawChart(days, { title: 'Speed (WPM)', value: (d) => d.wpm, format: whole }),
    drawChart(days, { title: 'Accuracy', value: (d) => d.accuracy, format: percent, range: [Math.min(0.8, Math.floor(lowest * 5) / 5), 1] }),
  );
  $('by-language').replaceChildren(
    table(['Language', 'Lines', 'Speed', 'Accuracy'], languages.map((l) => [l.language, whole(l.lines), `${whole(l.wpm)} WPM`, percent(l.accuracy)])),
  );
  $('by-day').replaceChildren(
    table(
      ['Day', 'Lines', 'Speed', 'Accuracy'],
      days.filter((d) => d.lines > 0).reverse()
        .map((d) => [dayName(d.at), whole(d.lines), `${whole(d.wpm ?? 0)} WPM`, percent(d.accuracy ?? 0)]),
    ),
  );
}

$('clear').addEventListener('click', () => vscode.postMessage({ type: 'clear' }));
window.addEventListener('message', ({ data }: MessageEvent<ToProgress>) => {
  applyTheme(data.theme);
  render(data.summary);
});
vscode.postMessage({ type: 'ready' });
