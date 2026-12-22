import { findTheme, TOKENS } from '../core/themes.ts';

/** Sets the colours of a Handtyped theme, or clears them so that the VS Code theme shows through. */
export function applyTheme(id: string): void {
  const theme = findTheme(id);
  const { style, dataset } = document.body;
  for (const token of TOKENS) {
    if (theme) style.setProperty(`--${token}`, theme.colors[token]);
    else style.removeProperty(`--${token}`);
  }
  style.colorScheme = theme ? (theme.dark ? 'dark' : 'light') : '';
  if (theme) dataset.theme = theme.focus ? 'focus' : 'plain';
  else delete dataset.theme;
}
