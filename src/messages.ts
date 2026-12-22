import type { LineComment } from './core/comments.ts';
import type { CommentLevel, Preferences } from './core/preferences.ts';
import type { Change, TypingState } from './core/types.ts';

export type PanelPreferences = Pick<Preferences, 'minAccuracy' | 'comments' | 'onMistake'>;

export type ToWebview =
  | { type: 'show'; change: Change; state: TypingState; waiting: number; preferences: PanelPreferences }
  | { type: 'empty' }
  | { type: 'comments'; id: string; level: CommentLevel; status: 'loading' | 'ready' | 'failed'; comments: LineComment[] }
  | { type: 'explanation'; requestId: number; source: 'hover' | 'claude'; text: string; error?: boolean };

export type FromWebview =
  | { type: 'ready' }
  | { type: 'openSettings' }
  | { type: 'setComments'; level: CommentLevel }
  | { type: 'retryComments'; id: string }
  | { type: 'skipKind'; id: string }
  | { type: 'progress'; id: string; state: TypingState }
  | { type: 'complete'; id: string }
  | { type: 'reject'; id: string; reason: string }
  | { type: 'explain'; requestId: number; id: string; line: number; text: string };
