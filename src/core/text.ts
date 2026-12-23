/** Text from Claude on one line and at most `max` characters long. Empty when it is not text. */
export function tidy(value: unknown, max: number): string {
  const clean = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/** Marks off material in a prompt. The material cannot close the block early. */
export function contentBlock(tag: string, text: string, name?: string): string {
  const inside = text.replaceAll(`</${tag}`, `<\\/${tag}`);
  return `<${tag}${name === undefined ? '' : ` name="${name}"`}>\n${inside}\n</${tag}>`;
}
