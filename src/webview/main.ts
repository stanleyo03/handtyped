import { commentMarkers } from '../core/classify.ts';
import { activeComment, type LineComment } from '../core/comments.ts';
import type { ShadedLine } from '../core/highlight.ts';
import { skipPattern } from '../core/kinds.ts';
import type { CommentLevel } from '../core/preferences.ts';
import { backspace, tabFill, press, start, stats, targets } from '../core/typing.ts';
import type { Change, Stats, Target, TypingState } from '../core/types.ts';
import type { FromWebview, PanelPreferences, ToWebview } from '../messages.ts';
import { hideBriefing, showBriefing } from './briefing.ts';
import { hideCheck, showCheck } from './check.ts';
import { applyTheme } from './theme.ts';

declare function acquireVsCodeApi(): { postMessage(message: FromWebview): void };

const vscode = acquireVsCodeApi();
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const input = $<HTMLTextAreaElement>('input');
const SAVE_MS = 250;

let change: Change | undefined;
let state: TypingState = start();
let goal: Target[] = [];
/** Index into `goal` of each line's first character, keyed by line. */
let firstTarget = new Map<number, number>();
let rows: HTMLElement[] = [];
let preferences: PanelPreferences = { minAccuracy: 90, comments: 'none', onMistake: 'continue', tabCompletion: 'word', briefing: true };
/** The level whose comments are on screen, if any have arrived. */
let commented: CommentLevel | undefined;
/** Syntax colours by line, once they have arrived. */
let colors: ShadedLine[] | undefined;
/** The last key was wrong and the cursor is waiting for the right one. */
let missed = false;
let requestId = 0;
/** What "Start over" cleared, until typing begins again. */
let cleared: TypingState | undefined;
let leaving = false;
let saveTimer: ReturnType<typeof setTimeout> | undefined;

const post = (message: FromWebview) => vscode.postMessage(message);
const isAccurate = (s: Stats) => s.textAccuracy * 100 + 1e-9 >= preferences.minAccuracy;
const percent = (n: number) => `${Math.floor(n * 100 + 1e-9)}%`;

/** Puts the cursor back in the code, but never pulls focus here from elsewhere in VS Code. */
function focusWork(): void {
  // Not the Apply button: an Enter meant for the last change would apply this one unread.
  if (document.hasFocus()) (goal.length > 0 ? input : $('code')).focus({ preventScroll: true });
}

// Rendering

function span(className: string, text: string): HTMLSpanElement {
  const el = document.createElement('span');
  el.className = className;
  el.textContent = text;
  return el;
}

/** Shows text in syntax colours that never change, for lines that are not typed. */
function plainCode(text: string, shades: ShadedLine = []): HTMLSpanElement[] {
  let at = 0;
  const parts = shades.map(([length, , ghost]) => {
    const part = span('', text.slice(at, (at += length)));
    part.style.color = ghost;
    return part;
  });
  return [...parts, span('', text.slice(at))];
}

/** Fills in one line's code. Neighbouring characters in the same state and colour share an element. */
function renderCode(line: number): void {
  const row = rows[line];
  const code = row?.lastElementChild;
  const { text, kind, auto } = change!.lines[line]!;
  if (!row || !code) return;
  const first = firstTarget.get(line);
  if (kind !== 'added' || auto || first === undefined) {
    code.replaceChildren(...plainCode(text, colors?.[line]));
    return;
  }
  const shades = (colors?.[line] ?? []).flatMap(([length, typed, ghost]) => Array<[string, string]>(length).fill([typed, ghost]));
  const parts: HTMLSpanElement[] = [];
  let lastColor = '';
  const add = (className: string, char: string, col: number) => {
    const last = parts.at(-1);
    const color = className === 'typed' ? shades[col]?.[0] : className === 'ghost' ? shades[col]?.[1] : undefined;
    if (last?.className === className && !className.startsWith('cursor') && lastColor === (color ?? '')) last.textContent += char;
    else {
      const part = span(className, char);
      if (color) part.style.color = color;
      parts.push(part);
    }
    lastColor = color ?? '';
  };
  const now = state.typed.length;
  const active = goal[now]?.line === line;
  /** Where Enter is expected, which is before any comment that is filled in. */
  const enterAt = active && goal[now]?.char === '\n' ? goal[now].col : -1;
  let i = first;
  for (let col = 0; col < text.length; col++) {
    if (col === enterAt) {
      parts.push(span('cursor enter', '⏎'));
      if (text[col] === ' ') continue; // Takes the place of the space, so that the comment stays put.
    }
    if (goal[i]?.col !== col || goal[i]?.char === '\n') add(i <= now ? 'typed' : 'ghost', text[col]!, col);
    else {
      add(i === now ? (missed ? 'cursor missed' : 'cursor') : i > now ? 'ghost' : state.typed[i] === text[col] ? 'typed' : 'wrong', text[col]!, col);
      i++;
    }
  }
  if (enterAt >= text.length) parts.push(span('cursor enter', '⏎'));
  row.classList.toggle('active', active);
  code.replaceChildren(...parts);
}

function renderLines(): void {
  let lastOld: number | undefined;
  let lastNew: number | undefined;
  const out: HTMLElement[] = [];
  rows = change!.lines.map((l) => {
    const skipped = (no?: number, last?: number) => no !== undefined && last !== undefined && no > last + 1;
    if (skipped(l.newNo, lastNew) || skipped(l.oldNo, lastOld)) {
      const gap = document.createElement('div');
      gap.className = 'gap';
      out.push(gap);
    }
    lastOld = l.oldNo ?? lastOld;
    lastNew = l.newNo ?? lastNew;
    const row = document.createElement('div');
    row.className = `row ${l.kind}${l.auto ? ' auto' : ''}`;
    const mark = { context: ' ', removed: '-', added: '+' }[l.kind];
    row.append(span('no', `${mark} ${l.newNo ?? l.oldNo ?? ''}`), span('code', ''));
    out.push(row);
    return row;
  });
  const digits = String(Math.max(...change!.lines.map((l) => l.newNo ?? l.oldNo ?? 0))).length;
  $('lines').style.setProperty('--digits', String(Math.max(digits, 3)));
  commentRows = [];
  comments = [];
  $('lines').replaceChildren(...out);
  rows.forEach((_, i) => renderCode(i));
}

let commentRows: HTMLElement[] = [];
let comments: LineComment[] = [];

/** Brightens the comment that goes with the line being typed. */
function highlightComment(): void {
  const line = goal[state.typed.length]?.line ?? goal.at(-1)?.line ?? 0;
  const current = activeComment(comments, line);
  commentRows.forEach((row, i) => row.classList.toggle('current', i === current));
}

/** Puts comments above their lines without moving the line being typed. */
function placeComments(next: LineComment[]): void {
  const pane = $('code');
  const view = pane.getBoundingClientRect();
  const isVisible = (row: HTMLElement) => {
    const { top, bottom } = row.getBoundingClientRect();
    return bottom > view.top && top < view.bottom;
  };
  const typing = rows[goal[state.typed.length]?.line ?? -1];
  const anchor = typing && isVisible(typing) ? typing : rows.find(isVisible);
  const before = anchor?.getBoundingClientRect().top ?? 0;

  for (const row of commentRows) row.remove();
  comments = next;
  const [open, close] = commentMarkers(change?.path ?? '');
  commentRows = comments.map(({ line, text }) => {
    const row = rows[line]!;
    const el = document.createElement('div');
    el.className = 'comment';
    el.setAttribute('role', 'note');
    el.append(span('', open + text + close));
    const indent = /^\s*/.exec(change!.lines[line]!.text)![0].replaceAll('\t', '    ').length;
    el.style.setProperty('--indent', String(indent));
    row.before(el);
    return el;
  });
  highlightComment();

  if (state.typed.length > 0) pane.scrollTop += (anchor?.getBoundingClientRect().top ?? 0) - before;
  else showCursor(); // Nothing typed yet, so let the first comment push the code down into view.
}

function showCommentStatus(text: string, failed = false): void {
  $('comment-status').textContent = text;
  $('retry-comments').hidden = !failed;
}

function clearComments(): void {
  commented = undefined;
  showCommentStatus('');
  placeComments([]);
}

function receiveComments({ id, level, status, comments: written }: Extract<ToWebview, { type: 'comments' }>): void {
  if (id !== change?.id || level !== preferences.comments) return;
  if (status === 'failed') return showCommentStatus('Comments could not be written.', true);
  if (status === 'loading') {
    if (commented !== level) showCommentStatus('Writing comments…');
    return;
  }
  if (commented !== level) placeComments(written);
  commented = level;
  showCommentStatus(written.length === 0 ? 'No comments needed' : '');
}

function renderStats(): void {
  const s = stats(goal, state);
  const low = !isAccurate(s);
  $('bar').style.width = `${s.progress * 100}%`;
  $('progress').setAttribute('aria-valuenow', String(Math.floor(s.progress * 100)));
  $('wpm').textContent = `${Math.round(s.wpm)} WPM`;
  $('accuracy').textContent = `${percent(s.accuracy)} accuracy`;
  $('accuracy').classList.toggle('low', low);
  $('apply').hidden = !s.finished || low;
  const blocked = goal.length > 0 && s.finished && low;
  if (!blocked && tooLow) notify(null); // The requirement was lowered.
  if (blocked) {
    notify(
      `You need ${preferences.minAccuracy}% accuracy to apply this change and have ${percent(s.textAccuracy)}. ` +
        'Backspace to fix the red characters, or start over.',
    );
    tooLow = true;
  }
}

function showCursor(): void {
  document.querySelector('.cursor')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

/** The notice says that the accuracy is too low. */
let tooLow = false;

function notify(text: string | null): void {
  tooLow = false;
  $('notice').hidden = text === null;
  $('notice').textContent = text;
}

// Typing

function update(next: TypingState): void {
  if (next === state) return;
  const before = goal[state.typed.length]?.line ?? goal.at(-1)?.line;
  missed = next.mistakes > state.mistakes;
  state = next;
  setCleared(undefined);
  const after = goal[state.typed.length]?.line ?? goal.at(-1)?.line;
  notify(null);
  for (const line of new Set([before, after])) if (line !== undefined) renderCode(line);
  renderStats();
  highlightComment();
  showCursor();
  saveTimer ??= setTimeout(save, SAVE_MS);
  const s = stats(goal, state);
  if (s.finished && isAccurate(s)) complete();
}

function save(): void {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  if (change) post({ type: 'progress', id: change.id, state });
}

function complete(): void {
  const done = change!;
  const s = stats(goal, state);
  clearTimeout(saveTimer);
  saveTimer = undefined;
  $('result').hidden = false;
  $('result').textContent =
    goal.length === 0
      ? `Applied ${done.path}.`
      : `Applied ${done.path} at ${Math.round(s.wpm)} WPM with ${percent(s.accuracy)} accuracy.`;
  change = undefined; // Ignore further keys until the next change arrives.
  post({ type: 'complete', id: done.id, state });
}

function typeKeys(keys: string): void {
  for (const key of keys) if (change) update(press(goal, state, key, Date.now(), preferences.onMistake === 'wait'));
}

function refusePaste(): void {
  notify('Pasting is off. Type the change to apply it.');
}

input.addEventListener('beforeinput', (e) => {
  if (e.inputType === 'insertCompositionText') return; // Dead keys and input methods; read when they finish.
  e.preventDefault();
  if (e.inputType === 'insertLineBreak' || e.inputType === 'insertParagraph') typeKeys('\n');
  else if (e.inputType === 'insertText' && e.data?.length === 1) typeKeys(e.data);
  else if (e.inputType.startsWith('insert')) refusePaste();
});
input.addEventListener('compositionend', (e) => {
  // A dead key followed by a letter it cannot modify produces both characters.
  if (e.data.length <= 2) typeKeys(e.data);
  else refusePaste();
  setTimeout(() => (input.value = ''));
});
input.addEventListener('keydown', (e) => {
  if (e.key !== 'Backspace' || e.isComposing) return;
  e.preventDefault();
  if (!change) return;
  let next = backspace(state);
  if (e.ctrlKey || e.altKey) while (/\S/.test(next.typed.at(-1) ?? '')) next = backspace(next);
  update(next);
});
for (const type of ['paste', 'drop'] as const) {
  $('code').addEventListener(type, (e) => {
    e.preventDefault();
    refusePaste();
  });
}
$('code').addEventListener('dragover', (e) => e.preventDefault());

// Leave a selection alone so it can be explained; otherwise a click returns to typing.
$('code').addEventListener('mouseup', () => {
  if (getSelection()?.isCollapsed ?? true) focusWork();
});
document.addEventListener('keydown', (e) => {
  if (e.target === document.body && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
    focusWork();
  }
});

// Tab fills in code. Otherwise it would move to the buttons, where the next keys typed would press them. Esc first lets it through.
input.addEventListener('keydown', (e) => {
  if (e.key === 'Tab' && !e.shiftKey && !leaving) {
    e.preventDefault();
    const { tabCompletion } = preferences;
    const next = change && tabCompletion !== 'off' ? tabFill(goal, state, Date.now(), tabCompletion) : state;
    if (next !== state) update(next);
    else if (goal[state.typed.length]?.char === '\n') notify('Press Enter for the next line. To reach the buttons, press Esc and then Tab.');
    else if (tabCompletion !== 'off' && state.typed.length < goal.length) notify('Fix the mistake in this word, then press Tab to finish it. To reach the buttons, press Esc and then Tab.');
    else notify('Indentation is filled in for you. To reach the buttons, press Esc and then Tab.');
  }
  if (e.key !== 'Shift') leaving = e.key === 'Escape';
});

// Actions

function setCleared(previous: TypingState | undefined): void {
  cleared = previous;
  $('restart').textContent = previous ? 'Undo start over' : 'Start over';
}

function lineOf(node: Node | null | undefined): number {
  const at = (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>('.row, .comment');
  const row = at?.classList.contains('comment') ? (at.nextElementSibling as HTMLElement) : at;
  return row ? rows.indexOf(row) : -1;
}

function explain(): void {
  if (!change) return;
  const selection = getSelection();
  const picked = selection && !selection.isCollapsed && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
  let line = goal[state.typed.length]?.line ?? goal.at(-1)?.line ?? 0;
  let text = change.lines[line]?.text ?? '';
  if (picked && $('lines').contains(picked.commonAncestorContainer) && selection!.toString().trim()) {
    line = Math.max(0, lineOf(picked.startContainer));
    text = selection!.toString();
  }
  save();
  $('explanation').hidden = false;
  $('explained').textContent = text.trim();
  $('hover').textContent = '';
  $('answer').textContent = 'Asking Claude…';
  $('answer').className = 'busy';
  post({ type: 'explain', requestId: ++requestId, id: change.id, line, text });
  focusWork();
  showCursor();
}

function showRejectForm(show: boolean): void {
  $('reject-form').hidden = !show;
  if (show) $('reason').focus();
  else focusWork();
}

function closeExplanation(): void {
  requestId++; // An answer still on its way is no longer wanted.
  $('explanation').hidden = true;
}

// Keep the selection when the button is pressed.
$('explain').addEventListener('mousedown', (e) => e.preventDefault());
$('explain').addEventListener('click', explain);
$('close-explanation').addEventListener('click', () => {
  closeExplanation();
  focusWork();
});
$('apply').addEventListener('click', () => {
  if (change) complete();
});
$('restart').addEventListener('click', () => {
  if (!change || (!cleared && state.typed.length === 0)) return;
  const previous = cleared ? undefined : state;
  state = cleared ?? start();
  setCleared(previous);
  missed = false;
  notify(null);
  save();
  rows.forEach((_, i) => renderCode(i));
  highlightComment();
  renderStats();
  focusWork();
  showCursor();
});
function picker(id: string, choose: (value: string) => void): HTMLSelectElement {
  const list = $<HTMLSelectElement>(id);
  list.addEventListener('change', () => {
    choose(list.value);
    focusWork();
  });
  // Otherwise code typed while the list still has the keyboard would pick an option by its first letter.
  list.addEventListener('keydown', (e) => {
    if (e.key.length !== 1 || e.key === ' ' || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    focusWork();
  });
  return list;
}
const levels = picker('comments', (level) => post({ type: 'setComments', level: level as CommentLevel }));
const themes = picker('theme', (theme) => post({ type: 'setTheme', theme }));
$('snooze').addEventListener('click', () => {
  save();
  post({ type: 'snooze' });
});
$('open-progress').addEventListener('click', () => post({ type: 'openProgress' }));
$('retry-comments').addEventListener('click', () => {
  if (change) post({ type: 'retryComments', id: change.id });
  focusWork();
});
$('retry-briefing').addEventListener('click', () => {
  if (change) post({ type: 'retryBriefing', id: change.id });
  focusWork();
});
$('open-overview').addEventListener('click', () => post({ type: 'openOverview' }));
// After a click, typing goes on. From the keyboard, focus stays so that the links can be reached.
$('brief').addEventListener('click', (e) => {
  if (e.detail > 0 && (e.target as Element).closest('summary')) setTimeout(focusWork);
});
$('settings').addEventListener('click', () => post({ type: 'openSettings' }));
$('skip').addEventListener('click', () => {
  if (!change) return;
  save();
  $('result').hidden = true;
  post({ type: 'skipKind', id: change.id });
  focusWork();
});
$('reject').addEventListener('click', () => showRejectForm(true));
$('cancel-reject').addEventListener('click', () => showRejectForm(false));
$('reject-form').addEventListener('submit', (e) => {
  e.preventDefault();
  if (!change) return;
  const { id } = change;
  change = undefined;
  $('result').hidden = true;
  post({ type: 'reject', id, reason: $<HTMLInputElement>('reason').value.trim() });
});

// Messages from the extension

function show(message: Extract<ToWebview, { type: 'show' }>): void {
  const levelChanged = message.preferences.comments !== preferences.comments;
  preferences = message.preferences;
  levels.value = preferences.comments;
  const isNew = message.change.id !== change?.id;
  if (isNew) {
    change = message.change;
    colors = undefined;
    state = message.state;
    goal = targets(change.lines, change.filled);
    missed = false;
    input.disabled = goal.length === 0; // So that Tab goes straight to the Apply button.
    firstTarget = new Map();
    goal.forEach((t, i) => {
      if (!firstTarget.has(t.line)) firstTarget.set(t.line, i);
    });
  }
  const notes = [];
  const { limit } = message.change;
  if (limit) notes.push(`Typing ${limit.typed} of ${limit.total} lines`);
  if (message.change.occurrences > 1) notes.push(`Applies in ${message.change.occurrences} places`);
  if (message.waiting > 0) notes.push(`${message.waiting} more waiting`);
  $('path').textContent = message.change.path;
  $('notes').textContent = notes.join(', ');
  if (!isNew) {
    if (levelChanged) clearComments();
    if (!preferences.briefing) hideBriefing();
    renderStats();
    return;
  }
  setCleared(undefined);

  for (const id of ['header', 'work', 'footer']) $(id).hidden = false;
  $('empty').hidden = true;
  hideCheck();
  hideBriefing();
  $('reject-form').hidden = true;
  $<HTMLInputElement>('reason').value = '';
  closeExplanation();
  notify(goal.length === 0 ? 'There is nothing to type here, only deletions or boilerplate. Read it, then apply it.' : null);
  $('restart').hidden = $('stats').hidden = goal.length === 0;
  $('skip').textContent = `Skip ${skipPattern(change!.path).label}`;
  commented = undefined;
  showCommentStatus('');
  renderLines();
  renderStats();
  focusWork();
  showCursor();
}

/** Leaves only the result of the last change on screen. */
function clearWork(): void {
  change = undefined;
  closeExplanation();
  hideBriefing();
  notify(null);
  for (const id of ['header', 'work', 'footer']) $(id).hidden = true;
}

const EMPTY_NOTE = $('empty-note').textContent;

window.addEventListener('message', ({ data }: MessageEvent<ToWebview>) => {
  if (data.type === 'show') show(data);
  else if (data.type === 'comments') receiveComments(data);
  else if (data.type === 'briefing') {
    if (data.state.id === change?.id) showBriefing(data.state, state.typed.length > 0, (path) => post({ type: 'openFile', path }));
  } else if (data.type === 'theme') {
    applyTheme(data.theme);
    themes.value = data.theme;
  } else if (data.type === 'colors') {
    if (data.id !== change?.id || JSON.stringify(data.lines) === JSON.stringify(colors)) return; // Keeps any selection.
    colors = data.lines;
    rows.forEach((_, i) => renderCode(i));
  } else if (data.type === 'check') {
    clearWork();
    $('empty').hidden = true;
    showCheck(data.id, data.check, {
      answer: (correct) => post({ type: 'checkAnswered', id: data.id, correct }),
      leave: () => post({ type: 'checkDone', id: data.id }),
    });
  } else if (data.type === 'empty') {
    clearWork();
    hideCheck();
    $('empty-note').textContent = data.note ?? EMPTY_NOTE;
    $('empty').hidden = false;
  } else if (data.type === 'explanation' && data.requestId === requestId) {
    const el = $(data.source === 'hover' ? 'hover' : 'answer');
    el.textContent = data.text;
    if (data.source === 'claude') el.className = data.error ? 'error' : '';
  }
});

// The page is destroyed when its tab is hidden, so hand over the latest keys first.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) save();
});
window.addEventListener('focus', () => {
  if (change && document.activeElement === document.body) focusWork();
});

post({ type: 'ready' });
