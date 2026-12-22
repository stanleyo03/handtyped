export type Kind = { label: string; patterns: string[] };

export const KINDS: Kind[] = [
  { label: 'JavaScript and TypeScript', patterns: ['*.js', '*.jsx', '*.mjs', '*.cjs', '*.ts', '*.tsx', '*.mts', '*.cts'] },
  { label: 'Python', patterns: ['*.py', '*.pyi'] },
  { label: 'HTML', patterns: ['*.html', '*.htm'] },
  { label: 'CSS', patterns: ['*.css', '*.scss', '*.sass', '*.less'] },
  { label: 'Vue, Svelte and Astro', patterns: ['*.vue', '*.svelte', '*.astro'] },
  { label: 'C and C++', patterns: ['*.c', '*.h', '*.cc', '*.cpp', '*.cxx', '*.hpp', '*.hh'] },
  { label: 'C#', patterns: ['*.cs'] },
  { label: 'Java and Kotlin', patterns: ['*.java', '*.kt', '*.kts'] },
  { label: 'Go', patterns: ['*.go'] },
  { label: 'Rust', patterns: ['*.rs'] },
  { label: 'Swift', patterns: ['*.swift'] },
  { label: 'PHP', patterns: ['*.php'] },
  { label: 'Ruby', patterns: ['*.rb'] },
  { label: 'R', patterns: ['*.r'] },
  { label: 'SQL', patterns: ['*.sql'] },
  { label: 'Shell scripts', patterns: ['*.sh', '*.bash', '*.ps1', '*.bat'] },
  { label: 'Markdown', patterns: ['*.md'] },
  { label: 'JSON', patterns: ['*.json'] },
  { label: 'YAML', patterns: ['*.yml', '*.yaml'] },
  { label: 'Plain text', patterns: ['*.txt'] },
];

export function isTyped(kind: Kind, exclude: string[]): boolean {
  return !kind.patterns.some((p) => exclude.includes(p));
}

/** The patterns that are skipped when a kind is only partly skipped, or nothing. */
export function skippedPart(kind: Kind, exclude: string[]): string {
  const skipped = kind.patterns.filter((p) => exclude.includes(p));
  return skipped.length < kind.patterns.length ? skipped.join(' ') : '';
}

/** The kind of a file, for statistics. */
export const kindOf = (path: string): string => KINDS.find((k) => k.patterns.includes(skipPattern(path).pattern))?.label ?? 'Other';

/** The new exclude list after ticking the kinds in `checked`. Kinds whose tick did not change are left as they were. */
export function applyChoice(exclude: string[], checked: string[]): string[] {
  let result = exclude;
  for (const kind of KINDS) {
    const typed = checked.includes(kind.label);
    if (typed === isTyped(kind, exclude)) continue;
    result = result.filter((p) => !kind.patterns.includes(p));
    if (!typed) result = [...result, ...kind.patterns];
  }
  return result;
}

/** The exclude pattern for files like this one, and how to describe them. */
export function skipPattern(path: string): { pattern: string; label: string } {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const extension = /.\.(\w+)$/.exec(name)?.[1]?.toLowerCase();
  return extension ? { pattern: `*.${extension}`, label: `.${extension} files` } : { pattern: name, label: `files named ${name}` };
}
