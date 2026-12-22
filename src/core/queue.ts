import type { Change } from './types.ts';

/** `pass` leaves the edit to Claude Code's normal permission flow. */
export type Decision = { type: 'allow' } | { type: 'deny'; reason: string } | { type: 'pass' };

type Entry = { change: Change; retryKey: string; settle(decision: Decision): void };

const REMEMBERED = 50;

export class ChangeQueue {
  private entries: Entry[] = [];
  private typed: string[] = [];
  private listeners: (() => void)[] = [];

  /** Resolves once the change is typed, rejected or aborted. `retryKey` identifies an identical proposal. */
  add(change: Change, retryKey: string, signal: AbortSignal): Promise<Decision> {
    if (signal.aborted) return Promise.resolve({ type: 'pass' });
    if (this.typed.includes(retryKey)) return Promise.resolve({ type: 'allow' });
    return new Promise((settle) => {
      this.entries.push({ change, retryKey, settle });
      signal.addEventListener('abort', () => this.finish(change.id, { type: 'pass' }), { once: true });
      this.notify();
    });
  }

  current(): Change | undefined {
    return this.entries[0]?.change;
  }

  size(): number {
    return this.entries.length;
  }

  complete(id: string): void {
    const entry = this.entries.find((e) => e.change.id === id);
    if (entry) this.typed = [...this.typed, entry.retryKey].slice(-REMEMBERED);
    this.finish(id, { type: 'allow' });
  }

  reject(id: string, reason: string): void {
    this.finish(id, { type: 'deny', reason });
  }

  /** Leaves every change that matches to Claude Code. */
  release(matches: (change: Change) => boolean): void {
    const released = this.entries.filter((e) => matches(e.change));
    if (released.length === 0) return;
    this.entries = this.entries.filter((e) => !released.includes(e));
    for (const entry of released) entry.settle({ type: 'pass' });
    this.notify(); // Once, so that none of them is shown on its way out.
  }

  onChange(listener: () => void): void {
    this.listeners.push(listener);
  }

  private finish(id: string, decision: Decision): void {
    const entry = this.entries.find((e) => e.change.id === id);
    if (!entry) return;
    this.entries = this.entries.filter((e) => e !== entry);
    entry.settle(decision);
    this.notify();
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }
}
