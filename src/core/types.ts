export type DiffLine = {
  kind: 'context' | 'removed' | 'added';
  text: string;
  oldNo?: number;
  newNo?: number;
  /** Boilerplate: filled in for the user instead of typed. */
  auto?: boolean;
  /** Where a comment after the code starts, if it is filled in. */
  commentAt?: number;
};

export type Change = {
  id: string;
  path: string;
  languageId: string;
  lines: DiffLine[];
  /** How many places the edit applies to (more than 1 only for replace_all). */
  occurrences: number;
  /** Punctuation that is filled in for the user instead of typed. */
  filled?: string;
  /** Set when the user types only the first `typed` of `total` lines. */
  limit?: { typed: number; total: number };
  /** The whole file before and after, for colouring it. Not sent to the tab. */
  source?: { before: string; after: string };
  /** The project folder, and what the user last asked Claude Code for. Not sent to the tab either. */
  folder?: string;
  requests?: string[];
};

/** One character the user has to type. `line` indexes Change.lines; '\n' ends a line. */
export type Target = { line: number; col: number; char: string };

/**
 * `typed` holds one entry per target position, right or wrong. `mistakes` counts wrong keys that
 * were held back instead, when the cursor waits for the right one. `completed` lists the positions
 * that Tab filled in, in order.
 */
export type TypingState = { typed: string[]; activeMs: number; lastKeyAt: number | null; mistakes: number; completed?: number[] };

/**
 * `accuracy` and `wpm` cover the keys pressed. `textAccuracy` covers the text on screen, so it includes
 * what Tab filled in and ignores mistakes that never made it into the text.
 */
export type Stats = { progress: number; accuracy: number; textAccuracy: number; wpm: number; finished: boolean };
