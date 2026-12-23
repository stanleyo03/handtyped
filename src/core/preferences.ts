import { THEMES } from './themes.ts';

export type FillIn = Record<'imports' | 'comments' | 'boilerplate' | 'semicolons' | 'commas' | 'brackets' | 'quotes', boolean>;
export type CommentLevel = 'none' | 'default' | 'verbose';

export type Preferences = {
  minAccuracy: number;
  exclude: string[];
  comments: CommentLevel;
  fillIn: FillIn;
  /** Most lines to type per change. 0 means no limit. */
  maxLines: number;
  onMistake: 'continue' | 'wait';
  /** 'vscode' or the id of a theme. */
  theme: string;
  syntaxHighlighting: boolean;
  quickCheck: boolean;
  /** How much Tab fills in. */
  tabCompletion: 'word' | 'line' | 'off';
  /** Explain what each change is for, above the code. */
  briefing: boolean;
};

/** Kept equal to the defaults in package.json by a test. */
export const DEFAULTS: Preferences = {
  minAccuracy: 90,
  exclude: ['*.md', '*.json', '*.lock', '*.yml', '*.yaml', '*.txt'],
  comments: 'default',
  fillIn: { imports: true, comments: true, boilerplate: true, semicolons: false, commas: false, brackets: false, quotes: false },
  maxLines: 0,
  onMistake: 'continue',
  theme: 'vscode',
  syntaxHighlighting: true,
  quickCheck: true,
  tabCompletion: 'word',
  briefing: true,
};

/** Settings can be edited by hand, so anything unusable falls back to its default. */
export function readPreferences(get: (key: string) => unknown): Preferences {
  const pick = <K extends keyof Preferences>(key: K, valid: (value: unknown) => boolean): Preferences[K] => {
    const value = get(key);
    return valid(value) ? (value as Preferences[K]) : DEFAULTS[key];
  };
  const fillIn = (get('fillIn') ?? {}) as Record<string, unknown>;
  const flag = (key: keyof FillIn) => {
    const value = fillIn[key];
    return typeof value === 'boolean' ? value : DEFAULTS.fillIn[key];
  };
  return {
    minAccuracy: pick('minAccuracy', (v) => typeof v === 'number' && v >= 0 && v <= 100),
    exclude: pick('exclude', Array.isArray).filter((p) => typeof p === 'string'),
    comments: pick('comments', (v) => ['none', 'default', 'verbose'].includes(v as string)),
    fillIn: {
      imports: flag('imports'),
      comments: flag('comments'),
      boilerplate: flag('boilerplate'),
      semicolons: flag('semicolons'),
      commas: flag('commas'),
      brackets: flag('brackets'),
      quotes: flag('quotes'),
    },
    maxLines: pick('maxLines', (v) => Number.isInteger(v) && (v as number) >= 0),
    onMistake: pick('onMistake', (v) => v === 'continue' || v === 'wait'),
    theme: pick('theme', (v) => v === 'vscode' || THEMES.some((t) => t.id === v)),
    syntaxHighlighting: pick('syntaxHighlighting', (v) => typeof v === 'boolean'),
    quickCheck: pick('quickCheck', (v) => typeof v === 'boolean'),
    // It used to be only on or off.
    tabCompletion: get('tabCompletion') === false ? 'off' : pick('tabCompletion', (v) => ['word', 'line', 'off'].includes(v as string)),
    briefing: pick('briefing', (v) => typeof v === 'boolean'),
  };
}

/** Punctuation the user does not type. `<` and `>` are left out because they are also comparisons. */
export function filledCharacters(fillIn: FillIn): string {
  return (
    (fillIn.semicolons ? ';' : '') + (fillIn.commas ? ',' : '') + (fillIn.brackets ? '()[]{}' : '') + (fillIn.quotes ? '\'"`' : '')
  );
}
