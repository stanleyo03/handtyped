import type { Check } from '../core/check.ts';

/** Keys still arriving from typing the last line must not answer the question. */
const IGNORE_KEYS_MS = 500;

const $ = (id: string) => document.getElementById(id)!;

let shown: { id: string; check: Check; done: (correct: boolean | null) => void } | undefined;
let answered: boolean | null = null;
let since = 0;

export function showCheck(id: string, check: Check, done: (correct: boolean | null) => void): void {
  if (shown?.id === id) return; // Sent again after a settings change; keep the answer.
  shown = { id, check, done };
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
  const { check } = shown;
  answered = i === check.correct;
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
  current?.done(answered);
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
