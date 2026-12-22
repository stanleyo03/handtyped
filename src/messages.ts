import type { Change, TypingState } from './core/types.ts';

export type ToWebview =
  | { type: 'show'; change: Change; state: TypingState; waiting: number; minAccuracy: number }
  | { type: 'empty' }
  | { type: 'explanation'; requestId: number; source: 'hover' | 'claude'; text: string; error?: boolean };

export type FromWebview =
  | { type: 'ready' }
  | { type: 'progress'; id: string; state: TypingState }
  | { type: 'complete'; id: string }
  | { type: 'reject'; id: string; reason: string }
  | { type: 'explain'; requestId: number; id: string; line: number; text: string };
