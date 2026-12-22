import type { Check } from './core/check.ts';
import type { LineComment } from './core/comments.ts';
import type { ShadedLine } from './core/highlight.ts';
import type { Summary } from './core/history.ts';
import type { CommentLevel, Preferences } from './core/preferences.ts';
import type { Change, TypingState } from './core/types.ts';

export type PanelPreferences = Pick<Preferences, 'minAccuracy' | 'comments' | 'onMistake'>;

export type ToWebview =
  | { type: 'show'; change: Change; state: TypingState; waiting: number; preferences: PanelPreferences }
  /** `note` replaces the usual text, for example while snoozed. */
  | { type: 'empty'; note?: string }
  | { type: 'theme'; theme: string }
  | { type: 'colors'; id: string; lines: ShadedLine[] }
  | { type: 'check'; id: string; check: Check }
  | { type: 'comments'; id: string; level: CommentLevel; status: 'loading' | 'ready' | 'failed'; comments: LineComment[] }
  | { type: 'explanation'; requestId: number; source: 'hover' | 'claude'; text: string; error?: boolean };

export type FromWebview =
  | { type: 'ready' }
  | { type: 'openSettings' }
  | { type: 'openProgress' }
  | { type: 'snooze' }
  | { type: 'setTheme'; theme: string }
  /** `correct` is null when the question was skipped. */
  | { type: 'checkDone'; id: string; correct: boolean | null }
  | { type: 'setComments'; level: CommentLevel }
  | { type: 'retryComments'; id: string }
  | { type: 'skipKind'; id: string }
  | { type: 'progress'; id: string; state: TypingState }
  | { type: 'complete'; id: string; state: TypingState }
  | { type: 'reject'; id: string; reason: string }
  | { type: 'explain'; requestId: number; id: string; line: number; text: string };

export type ToProgress = { type: 'summary'; summary: Summary; theme: string };
export type FromProgress = { type: 'ready' | 'clear' };
