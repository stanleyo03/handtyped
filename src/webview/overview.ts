import type { FromOverview, ToOverview } from '../messages.ts';
import { el, fileLink } from './dom.ts';
import { applyTheme } from './theme.ts';

declare function acquireVsCodeApi(): { postMessage(message: FromOverview): void };

const vscode = acquireVsCodeApi();
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const link = (path: string) => fileLink(path, () => vscode.postMessage({ type: 'openFile', path }));

function item(tag: 'li' | 'div', head: Node[], text: string): HTMLElement {
  const node = el(tag);
  const title = el('div', 'item-title');
  title.append(...head);
  node.append(title, el('p', '', text));
  return node;
}

window.addEventListener('message', ({ data }: MessageEvent<ToOverview>) => {
  const { name, overview, writing, error, theme, folders } = data;
  applyTheme(theme);
  $('project-name').textContent = name;
  $('overview-status').textContent = writing ? 'Claude is reading the project. This can take a minute or two.' : (error ?? '');
  $('overview-status').classList.toggle('error', !writing && error !== undefined);
  $<HTMLButtonElement>('rewrite').disabled = writing;
  $('rewrite').textContent = overview ? 'Rewrite' : 'Try again';
  $('rewrite').hidden = !overview && writing;
  $('written').textContent = overview ? `Written by Claude on ${new Date(overview.at).toLocaleDateString(undefined, { dateStyle: 'medium' })}. It may contain mistakes.` : '';
  $('overview').hidden = !overview;
  if (!overview) return;
  $('what').textContent = overview.what;
  $('parts').replaceChildren(
    ...overview.parts.map((part) =>
      item('div', [el('strong', '', part.name), ...part.paths.map((path) => (folders.includes(path) ? el('span', 'folder', `${path}/`) : link(path)))], part.does),
    ),
  );
  $('flow-section').hidden = overview.flow.length === 0;
  $('flow').replaceChildren(...overview.flow.map(({ path, does }) => item('li', [link(path)], does)));
  $('start-section').hidden = overview.start.length === 0;
  $('start').replaceChildren(
    ...overview.start.map((path) => {
      const node = el('li');
      node.append(link(path));
      return node;
    }),
  );
});
$('rewrite').addEventListener('click', () => vscode.postMessage({ type: 'rewrite' }));

vscode.postMessage({ type: 'ready' });
