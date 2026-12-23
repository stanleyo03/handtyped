import type { BriefingState } from '../briefer.ts';
import { el, fileLink } from './dom.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const details = $<HTMLDetailsElement>('brief');
const SHOWN_USERS = 3;

/** The change whose finished briefing has been shown, so that showing it again leaves it open or closed. */
let settled: string | undefined;

export function hideBriefing(): void {
  $('briefing').hidden = true;
  details.open = false;
  settled = undefined;
}

function usedBy(files: string[], open: (path: string) => void): (Node | string)[] {
  if (files.length === 0) return ['No imports found'];
  const shown = files.slice(0, SHOWN_USERS).flatMap((file, i) => (i > 0 ? [', ', fileLink(file, open)] : [fileLink(file, open)]));
  const more = files.length - SHOWN_USERS;
  return more > 0 ? [...shown, ` and ${more} more`] : shown;
}

/** `started` means that typing has begun, so the code must stay where it is. */
export function showBriefing({ id, status, briefing, usedBy: files, part, open }: BriefingState, started: boolean, openFile: (path: string) => void): void {
  $('briefing').hidden = false;
  $('brief-why').textContent = briefing?.why ?? { loading: 'Writing a briefing…', ready: '', failed: 'The briefing could not be written.', private: 'No briefing, because git ignores this file or could not be asked about it.' }[status];
  $('brief-title').hidden = !briefing;
  $('retry-briefing').hidden = status !== 'failed';

  const facts: Node[] = [];
  const add = (label: string, ...content: (Node | string)[]) => {
    const value = el('dd');
    value.append(...content);
    facts.push(el('dt', '', label), value);
  };
  if (briefing) add('This file', briefing.purpose + (part ? ` Part of ${part}.` : ''));
  if (status !== 'private') add('Used by', ...(files ? usedBy(files, openFile) : ['Searching…']));
  for (const [i, { word, meaning }] of (briefing?.words ?? []).entries()) {
    add(i === 0 ? 'Words' : '', el('strong', '', word), `: ${meaning}`);
  }
  $('brief-facts').replaceChildren(...facts);

  if (status === 'ready' && settled !== id) {
    settled = id;
    if (open && !started) details.open = true;
  }
}
