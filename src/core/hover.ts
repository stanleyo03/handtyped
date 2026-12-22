/** Offset of the first use of `text` in `code`, or -1 unless it is a single identifier found there. */
export function findWord(code: string, text: string): number {
  const word = text.trim();
  if (!/^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(word)) return -1;
  const inWord = /[\p{L}\p{N}_$]/u;
  for (let at = code.indexOf(word); at >= 0; at = code.indexOf(word, at + 1)) {
    if (!inWord.test(code[at - 1] ?? ' ') && !inWord.test(code[at + word.length] ?? ' ')) return at;
  }
  return -1;
}

export function plainHover(parts: string[]): string {
  return parts
    .join('\n\n')
    .replace(/^\s*```.*$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
