import type { Check } from '../core/check.ts';

/** Keys still arriving from typing the last line must not answer the question. */
const IGNORE_KEYS_MS = 500;

const $ = (id: string) => document.getElementById(id)!;

type Actions = { answer(correct: boolean): void; leave(): void };

let shown: { id: string; check: Check; actions: Actions } | undefined;
let answered: boolean | null = null;
let since = 0;

export function showCheck(id: string, check: Check, actions: Actions): void {
  if (shown?.id === id) return; // Sent again after a settings change; keep the answer.
  shown = { id, check, actions };
  answered = null;
  since = performance.now();
  $('question').textContent = check.question;
  $('options').replaceChildren(
    ...check.options.map((option, i) => {
      const button = document.createElement('button');
      const number = document.createElement('kbd');
      number.textContent = String(i + 1);
      const text = document.createElement('span');
      text.textContent = option;
      button.className = 'option';
      button.append(number, text);
      button.addEventListener('click', () => choose(i));
      return button;
    }),
  );
  $('verdict').textContent = $('why').textContent = '';
  $('verdict').className = '';
  $('leave').textContent = 'Skip (Esc)';
  $('check').hidden = false;
}

export function hideCheck(): void {
  shown = undefined;
  $('check').hidden = true;
}

function choose(i: number): void {
  if (!shown || answered !== null) return;
  const { check, actions } = shown;
  answered = i === check.correct;
  actions.answer(answered);
  [...$('options').children].forEach((el, j) => {
    (el as HTMLButtonElement).disabled = true;
    if (j === check.correct) el.classList.add('right');
    else if (j === i) el.classList.add('chosen');
  });
  $('verdict').textContent = answered ? 'Right.' : `Not quite. The answer is ${check.correct + 1}.`;
  $('verdict').className = answered ? 'good' : 'bad';
  $('why').textContent = check.why;
  $('leave').textContent = 'Continue (Enter)';
}

function leave(): void {
  const current = shown;
  shown = undefined;
  current?.actions.leave();
}

$('leave').addEventListener('click', leave);
document.addEventListener('keydown', (e) => {
  if (!shown || e.ctrlKey || e.metaKey || e.altKey) return;
  const onButton = e.target instanceof HTMLButtonElement && (e.key === 'Enter' || e.key === ' ');
  const early = e.repeat || performance.now() - since < IGNORE_KEYS_MS;
  if (early && e.key !== 'Tab') return e.preventDefault();
  if (onButton) return;
  const option = Number(e.key) - 1;
  if (e.key === 'Escape' || (e.key === 'Enter' && answered !== null)) leave();
  else if (e.key !== ' ' && shown.check.options[option] !== undefined) choose(option);
});

// A key held down to leave the question must not go on to type into the next change.
let leftWith: string | undefined;
document.addEventListener(
  'keydown',
  (e) => {
    if (!e.repeat) leftWith = shown ? e.key : undefined;
    else if (!shown && e.key === leftWith) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  },
  { capture: true },
);
