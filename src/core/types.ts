export type DiffLine = {
  kind: 'context' | 'removed' | 'added';
  text: string;
  oldNo?: number;
  newNo?: number;
  /** Boilerplate: filled in for the user instead of typed. */
  auto?: boolean;
};

export type Change = {
  id: string;
  path: string;
  languageId: string;
  lines: DiffLine[];
  /** How many places the edit applies to (more than 1 only for replace_all). */
  occurrences: number;
};

/** One character the user has to type. `line` indexes Change.lines; '\n' ends a line. */
export type Target = { line: number; col: number; char: string };

/** `typed` holds one entry per target position, right or wrong. */
export type TypingState = { typed: string[]; activeMs: number; lastKeyAt: number | null };

export type Stats = { progress: number; accuracy: number; wpm: number; finished: boolean };
