import path from 'node:path';

const normalise = (p: string) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));

export function contains(folder: string, file: string): boolean {
  const rel = path.relative(normalise(folder), normalise(file));
  return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

function globToRegExp(glob: string): RegExp {
  const source = glob
    .replace(/[.+^${}()|[\]\\?]/g, '\\$&')
    .replace(/\*\*\/|\*\*|\*/g, (m) => (m === '**/' ? '(?:.*/)?' : m === '**' ? '.*' : '[^/]*'));
  return new RegExp(`^${source}$`, 'i');
}

/** Supports `*` and `**`. A pattern without a slash is matched against the file name alone. */
export function isExcluded(relativePath: string, patterns: string[]): boolean {
  const file = relativePath.replaceAll('\\', '/');
  const name = file.slice(file.lastIndexOf('/') + 1);
  return patterns.some((p) => globToRegExp(p).test(p.includes('/') ? file : name));
}
