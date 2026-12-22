/** Colours are `#rrggbb`. */
const channels = (color: string) => [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16));

function luminance(color: string): number {
  const [r, g, b] = channels(color).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** Contrast ratio as defined by WCAG, from 1 to 21. */
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** `share` of `a`, the rest `b`. */
export function mix(a: string, b: string, share: number): string {
  const other = channels(b);
  return `#${channels(a).map((v, i) => Math.round(v * share + other[i]! * (1 - share)).toString(16).padStart(2, '0')).join('')}`;
}

/** Moves a colour towards another until it can be read on every background. */
export function readable(color: string, backs: string[], towards: string, least: number): string {
  const ok = (c: string) => backs.every((back) => contrast(c, back) >= least);
  for (const target of [towards, luminance(backs[0]!) < 0.18 ? '#ffffff' : '#000000']) {
    for (let share = 1; share >= 0; share -= 0.05) {
      const candidate = mix(color, target, Math.max(share, 0));
      if (ok(candidate)) return candidate;
    }
  }
  return towards;
}

const UNTYPED_SHARE = 0.58;

/** A syntax colour as shown once typed, and the faded version shown before that. */
export function shades(color: string, bg: string): [typed: string, ghost: string] {
  // Towards white or black, because the text colour is often grey and would wash the colour out.
  const typed = readable(color, [bg], contrast('#ffffff', bg) > contrast('#000000', bg) ? '#ffffff' : '#000000', 4.5);
  return [typed, readable(mix(typed, bg, UNTYPED_SHARE), [bg], typed, 3)];
}

/** A colour that may be see-through, as it looks on `bg`. Null if it is not a colour. */
export function onTop(value: unknown, bg: string): string | null {
  const color = hex(value);
  if (!color) return null;
  const digits = (value as string).trim().slice(1);
  const alpha = digits.length === 8 ? digits.slice(6) : digits.length === 4 ? digits[3]!.repeat(2) : 'ff';
  return mix(color, bg, Number.parseInt(alpha, 16) / 255);
}

/** Turns `#rgb`, `#rgba` and `#rrggbbaa` into `#rrggbb`. Anything else gives null. */
export function hex(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const color = value.trim().toLowerCase();
  if (/^#[0-9a-f]{6}([0-9a-f]{2})?$/.test(color)) return color.slice(0, 7);
  if (/^#[0-9a-f]{3,4}$/.test(color)) return `#${[...color.slice(1, 4)].map((c) => c + c).join('')}`;
  return null;
}
