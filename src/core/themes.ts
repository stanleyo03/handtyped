import { mix, readable } from './color.ts';

/** Every colour in the tab. style.css gives each one a default taken from the VS Code theme. */
export const TOKENS = [
  'bg', 'ink', 'ghost', 'muted', 'comment', 'wrong', 'line', 'accent', 'cursor', 'number', 'added', 'removed',
  'field', 'field-ink', 'button', 'button-ink', 'warn',
] as const;
export type Token = (typeof TOKENS)[number];

export type Theme = {
  id: string;
  label: string;
  dark: boolean;
  /** Typing-test look: larger code without bands behind the lines. */
  focus?: boolean;
  colors: Record<Token, string>;
  /** Name of the syntax colours that go with it. */
  syntax: string;
};

type Palette = { bg: string; ink: string; accent: string; wrong: string; added: string; removed: string; comment?: string; cursor?: string };

/** Fills in the rest of the colours, and adjusts any that would be hard to read. */
function theme(id: string, label: string, syntax: string, p: Palette, focus?: boolean): Theme {
  const dark = p.bg < '#8';
  const backs = [p.bg, p.added, p.removed];
  const text = (color: string, least = 4.5) => readable(color, backs, p.ink, least);
  const field = mix(p.ink, p.bg, 0.1);
  const accent = text(p.accent);
  return {
    id, label, dark, syntax, focus,
    colors: {
      bg: p.bg,
      ink: p.ink,
      ghost: text(mix(p.ink, p.bg, 0.55)),
      muted: text(mix(p.ink, p.bg, 0.55)),
      comment: text(p.comment ?? p.accent),
      wrong: text(p.wrong),
      line: mix(p.ink, p.bg, 0.16),
      accent,
      cursor: readable(p.cursor ?? p.accent, [p.bg], p.ink, 4.5),
      number: text(mix(p.ink, p.bg, 0.4), 3),
      added: p.added,
      removed: p.removed,
      field,
      'field-ink': readable(p.ink, [field], p.ink, 4.5),
      button: accent,
      'button-ink': readable(p.bg, [accent], p.bg, 4.5),
      warn: mix(p.accent, p.bg, 0.14),
    },
  };
}

export const THEMES: Theme[] = [
  theme('dracula', 'Dracula', 'dracula', {
    bg: '#282a36', ink: '#f8f8f2', accent: '#bd93f9', wrong: '#ff5555', added: '#2b3d3a', removed: '#452f3d', comment: '#8be9fd', cursor: '#ff79c6',
  }),
  theme('nord', 'Nord', 'nord', {
    bg: '#2e3440', ink: '#eceff4', accent: '#88c0d0', wrong: '#ec8a93', added: '#37433f', removed: '#443a44', comment: '#8fbcbb',
  }),
  theme('gruvbox-dark', 'Gruvbox Dark', 'gruvbox-dark-medium', {
    bg: '#282828', ink: '#ebdbb2', accent: '#fabd2f', wrong: '#fb4934', added: '#33361f', removed: '#40271f', comment: '#8ec07c',
  }),
  theme('solarized-light', 'Solarized Light', 'solarized-light', {
    bg: '#fdf6e3', ink: '#073642', accent: '#268bd2', wrong: '#dc322f', added: '#eef0c8', removed: '#fae0d0', comment: '#2aa198',
  }),
  theme('catppuccin-latte', 'Catppuccin Latte', 'catppuccin-latte', {
    bg: '#eff1f5', ink: '#33354a', accent: '#8839ef', wrong: '#d20f39', added: '#dfeede', removed: '#f3dbe1', comment: '#179299',
  }),
  theme('terminal', 'Terminal', 'terminal', {
    bg: '#050b06', ink: '#7dff9b', accent: '#ffc24d', wrong: '#ff6b57', added: '#0a1c0e', removed: '#24100c', cursor: '#7dff9b',
  }),
  theme('blueprint', 'Blueprint', 'blueprint', {
    bg: '#0a2a66', ink: '#f2f6ff', accent: '#ffd84d', wrong: '#ff9d8a', added: '#0f3680', removed: '#33285f', comment: '#8fd3ff',
  }),
  theme('focus-dark', 'Focus Dark', 'focus-dark', {
    bg: '#23252b', ink: '#eceae4', accent: '#e8b04a', wrong: '#ef6a6a', added: '#23252b', removed: '#23252b',
  }, true),
  theme('focus-light', 'Focus Light', 'focus-light', {
    bg: '#f3f4f6', ink: '#23272e', accent: '#0f766e', wrong: '#c02626', added: '#f3f4f6', removed: '#f3f4f6',
  }, true),
];

/** The chosen theme, or undefined to follow VS Code. */
export const findTheme = (id: string): Theme | undefined => THEMES.find((t) => t.id === id);
