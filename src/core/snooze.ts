/** Whether Handtyped is paused. Compares clock times, because timers stand still while the computer sleeps. */
export class Snooze {
  private readonly now: () => number;
  private end: number | undefined;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  /** Null means until `stop`. */
  start(ms: number | null): void {
    this.end = ms === null ? Infinity : this.now() + ms;
  }

  stop(): void {
    this.end = undefined;
  }

  active(): boolean {
    return this.end !== undefined && this.now() < this.end;
  }

  /** When it ends, or null if it is not active or has no end. */
  until(): number | null {
    return this.active() && this.end !== Infinity ? this.end! : null;
  }
}
