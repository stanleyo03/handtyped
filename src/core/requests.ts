const PER_SESSION = 3;
const SESSIONS = 20;
const MAX_LENGTH = 1500;

/** What the user last asked Claude Code for, by session. Kept in memory only. */
export class Requests {
  private readonly sessions = new Map<string, string[]>();

  add(session: string, prompt: string): void {
    const text = prompt.trim().slice(0, MAX_LENGTH);
    if (!text) return;
    const list = [...this.recent(session), text].slice(-PER_SESSION);
    this.sessions.delete(session); // So that the session used longest ago comes first.
    this.sessions.set(session, list);
    if (this.sessions.size > SESSIONS) this.sessions.delete(this.sessions.keys().next().value!);
  }

  /** Oldest first. */
  recent(session: string): string[] {
    return this.sessions.get(session) ?? [];
  }
}
