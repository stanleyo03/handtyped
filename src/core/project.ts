import { posix } from 'node:path';
import { languageOf } from './classify.ts';

/** One place where a file names another. `names` are the file or folder names it could mean, and `hits` settles it. */
export type Import = { line: number; names: string[]; hits(target: string): boolean };
export type Parsed = { path: string; imports: Import[] };
export type User = { path: string; lines: number[] };

const SECRET_NAMES = [
  /^\.env(\..+)?$/, /\.env$/, /\.(pem|key|p12|pfx|jks|keystore|crt|cer|der|kdbx|asc|gpg)$/, /^id_(rsa|dsa|ecdsa|ed25519)/,
  /^\.(npmrc|netrc|pypirc|htpasswd|pgpass)$/, /(^|[._-])(credentials?|secrets?)([._-]|$)/,
];

/** Whether a file may hold passwords or keys, judged by its name. Such files are never sent anywhere. */
export function isSecret(path: string): boolean {
  const parts = path.toLowerCase().replaceAll('\\', '/').split('/');
  const name = parts.at(-1)!;
  if (/^\.env\.(example|sample|template)$/.test(name)) return false;
  return parts.slice(0, -1).some((part) => /^\.?secrets?$/.test(part)) || SECRET_NAMES.some((pattern) => pattern.test(name));
}

const FAMILIES: Record<string, string> = { typescript: 'web', vue: 'web', html: 'web', css: 'web', java: 'jvm', kotlin: 'jvm' };
const familyOf = (path: string) => FAMILIES[languageOf(path)] ?? languageOf(path);

const withoutExtension = (path: string) => path.replace(/\.\w+$/, '');
const nameOf = (path: string) => posix.basename(withoutExtension(path));
/** Files that stand for the folder they are in. */
const isIndex = (path: string) => /^(index|__init__|mod)$/.test(nameOf(path));
/** The names another file could call this one by. */
const callNames = (path: string) => [nameOf(path).replace(/^_/, ''), posix.basename(posix.dirname(path))];
/** The path as imports write it: without the extension, or the folder of an index file. */
const keyOf = (path: string) => (isIndex(path) ? posix.dirname(path) : withoutExtension(path));
const endsWith = (path: string, part: string) => path === part || path.endsWith(`/${part}`);

type Found = { index: number; names: string[]; hits(target: string): boolean };

/** Finds a path, as written, from where the importing file is. Without a leading dot it may start anywhere. */
function byPath(from: string, spec: string, anywhere: boolean): Omit<Found, 'index'> {
  const clean = spec.replace(/[?#].*$/, '');
  const relative = posix.join(posix.dirname(from), clean);
  const loose = clean.replace(/^[@~#]?\//, '').replace(/^@/, '');
  const same = (target: string, path: string) =>
    target === path || keyOf(target) === path.replace(/\/$/, '') || (/\.\w+$/.test(path) && keyOf(target) === withoutExtension(path)) || target.replace(/\/_/, '/') === path;
  const dotted = clean.startsWith('.');
  const wanted = loose.replace(/\.(jsx?|tsx?|mjs|cjs)$/, '');
  return {
    names: [nameOf(clean), posix.basename(clean), posix.basename(relative)],
    hits: (target) => (dotted || anywhere ? same(target, relative) : false) || (!dotted && wanted.includes('/') && (endsWith(keyOf(target), wanted) || endsWith(target, loose))),
  };
}

function* matches(text: string, pattern: RegExp): Generator<RegExpMatchArray & { index: number }> {
  for (const m of text.matchAll(pattern)) yield m as RegExpMatchArray & { index: number };
}

function* web(path: string, text: string): Generator<Found> {
  const markup = /^(html|css)$/.test(languageOf(path));
  const code = /(?:\bfrom|\bimport|\brequire|@import|@use|@forward)\s*\(?\s*(?:url\(\s*)?(["'`])([^"'`\n]+)\1|<(?:link|script)\b[^>]*\b(?:href|src)=(["'])([^"'\n]+)\3/g;
  for (const m of matches(text, code)) {
    const start = text.lastIndexOf('\n', m.index) + 1;
    if (/^\s*(\/\/|\*)/.test(text.slice(start, m.index))) continue;
    yield { index: m.index, ...byPath(path, (m[2] ?? m[4])!, markup || m[4] !== undefined) };
  }
}

function* python(path: string, text: string): Generator<Found> {
  const folder = posix.dirname(path);
  const module = (dots: number, name: string): Omit<Found, 'index'> => {
    const parts = name.split('.').filter(Boolean);
    // Without dots, a module is found from the project's root, or from the folder of the script or one above it.
    const bases = [];
    if (dots > 0) bases.push(posix.join(folder, '../'.repeat(dots - 1)).replace(/\/$/, ''));
    else for (let at = folder; ; at = posix.dirname(at)) {
      bases.push(at, posix.join(at, 'src'));
      if (at === '.') break;
    }
    const wanted = bases.map((base) => posix.join(base, ...parts));
    return { names: [parts.at(-1) ?? '', posix.basename(wanted[0]!)], hits: (target) => wanted.includes(keyOf(target)) };
  };
  for (const m of matches(text, /^[ \t]*from[ \t]+(\.*)([\w.]*)[ \t]+import[ \t]+(\([^)]*\)|[^\n#]*)/gm)) {
    const [dots, from] = [m[1]!.length, m[2]!];
    yield { index: m.index, ...module(dots, from) };
    for (const name of m[3]!.replace(/#.*$/gm, '').replace(/[()]/g, '').split(',')) {
      const word = /\w+/.exec(name)?.[0];
      if (word) yield { index: m.index, ...module(dots, [from, word].filter(Boolean).join('.')) };
    }
  }
  for (const m of matches(text, /^[ \t]*import[ \t]+([^\n#]+)/gm)) {
    for (const name of m[1]!.split(',')) yield { index: m.index, ...module(0, /[\w.]+/.exec(name)?.[0] ?? '') };
  }
}

function* go(_: string, text: string): Generator<Found> {
  for (const m of matches(text, /^[ \t]*(?:import[ \t]+)?(?:[\w.]+[ \t]+)?"([^"\n]+)"[ \t]*(?:\/\/.*)?$/gm)) {
    const spec = m[1]!;
    yield { index: m.index, names: [posix.basename(spec)], hits: (target) => posix.dirname(target) !== '.' && endsWith(spec, posix.dirname(target)) };
  }
}

const withoutComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' ')).replace(/\/\/.*$/gm, '');

/** Uses of a type named after its file, for languages where files need no import. */
function* mentions(text: string, allowed: (target: string) => boolean): Generator<Found> {
  const seen = new Set<string>();
  for (const m of matches(withoutComments(text), /\b[A-Z]\w+\b/g)) {
    if (seen.has(m[0])) continue;
    seen.add(m[0]);
    yield { index: m.index, names: [m[0]], hits: (target) => nameOf(target) === m[0] && allowed(target) };
  }
}

function* jvm(path: string, text: string): Generator<Found> {
  for (const m of matches(text, /^[ \t]*import[ \t]+(?:static[ \t]+)?([\w.]+)/gm)) {
    const spec = m[1]!.replaceAll('.', '/');
    const owner = posix.dirname(spec); // Of a static member.
    yield { index: m.index, names: [posix.basename(spec), posix.basename(owner)], hits: (target) => endsWith(keyOf(target), spec) || (owner.includes('/') && endsWith(keyOf(target), owner)) };
  }
  yield* mentions(text, (target) => posix.dirname(target) === posix.dirname(path));
}

function* c(path: string, text: string): Generator<Found> {
  for (const m of matches(text, /^[ \t]*#[ \t]*include[ \t]*["<]([^">\n]+)[">]/gm)) {
    const spec = withoutExtension(m[1]!);
    const near = posix.join(posix.dirname(path), spec);
    // Using a header means using the file that implements it.
    yield { index: m.index, names: [posix.basename(spec)], hits: (target) => withoutExtension(target) === near || endsWith(withoutExtension(target), spec) };
  }
}

function* rust(_: string, text: string): Generator<Found> {
  for (const m of matches(text, /^[ \t]*(?:pub(?:\([^)]*\))?[ \t]+)?(?:mod[ \t]+\w+;|use[ \t]+(?:crate|self|super)\b[^;]*;)/gm)) {
    const words = m[0].match(/\w+/g)!;
    yield { index: m.index, names: words, hits: (target) => words.includes(posix.basename(keyOf(target))) };
  }
}

function* script(path: string, text: string): Generator<Found> {
  for (const m of matches(text, /^[ \t]*(?:require|require_relative|require_once|include|include_once|source|\.)[ \t(]+(?:__DIR__[ \t.]+)?["']?([^"'\s)]+)/gm)) {
    const spec = m[1]!.replace(/^\/(?=\w)/, '');
    const near = posix.join(posix.dirname(path), spec);
    const plain = withoutExtension(spec);
    yield { index: m.index, names: [nameOf(spec)], hits: (target) => target === near || withoutExtension(target) === withoutExtension(near) || (!spec.startsWith('.') && endsWith(withoutExtension(target), plain)) };
  }
  if (languageOf(path) !== 'php') return;
  for (const m of matches(text, /^[ \t]*use[ \t]+\\?([\w\\]+)/gm)) {
    const spec = m[1]!.split('\\').slice(-2).join('/'); // The start of a namespace rarely matches a folder.
    yield { index: m.index, names: [posix.basename(spec)], hits: (target) => endsWith(keyOf(target), spec) };
  }
}

const READERS: Record<string, (path: string, text: string) => Generator<Found>> = {
  web, python, go, jvm, rust, cpp: c, ruby: script, php: script, shell: script,
  csharp: (_, text) => mentions(text, () => true),
  swift: (_, text) => mentions(text, () => true),
};

export function importsOf(path: string, text: string): Import[] {
  const read = READERS[familyOf(path)];
  if (!read) return [];
  let line = 1;
  let counted = 0;
  return [...read(path, text)]
    .sort((a, b) => a.index - b.index)
    .map(({ index, names, hits }) => {
      for (; counted < index; counted++) if (text[counted] === '\n') line++;
      return { line, names, hits };
    });
}

/** The files that import `target`, as far as a search of the text can tell. */
export function usedBy(target: string, files: Parsed[]): User[] {
  const family = familyOf(target);
  const names = callNames(target);
  return files.flatMap(({ path, imports }) => {
    if (path === target || familyOf(path) !== family) return [];
    const lines = imports.filter((i) => i.names.some((n) => names.includes(n.replace(/^_/, ''))) && i.hits(target)).map((i) => i.line);
    return lines.length > 0 ? [{ path, lines: [...new Set(lines)] }] : [];
  });
}

const START_NAMES = /^(main|app|index|server|cli|program|extension|manage|__main__)$/i;

/** Files worth reading first: those imported by the most others, then likely starting points near the top. */
export function central(files: Parsed[], max: number): string[] {
  const byName = new Map<string, string[]>();
  for (const { path } of files) for (const name of new Set(callNames(path))) byName.set(name, [...(byName.get(name) ?? []), path]);
  const users = new Map<string, number>();
  for (const { path, imports } of files) {
    const used = new Set<string>();
    for (const { names, hits } of imports) {
      const candidates = new Set(names.flatMap((n) => byName.get(n.replace(/^_/, '')) ?? []));
      for (const target of candidates) if (target !== path && familyOf(target) === familyOf(path) && hits(target)) used.add(target);
    }
    for (const target of used) users.set(target, (users.get(target) ?? 0) + 1);
  }
  const depth = (path: string) => path.split('/').length;
  const imported = [...users].sort((a, b) => b[1] - a[1] || depth(a[0]) - depth(b[0])).map(([path]) => path);
  const starts = files.map((f) => f.path).filter((p) => START_NAMES.test(nameOf(p)) && !users.has(p)).sort((a, b) => depth(a) - depth(b));
  // Keep room for a few starting points, which nothing imports.
  const reserved = Math.min(starts.length, Math.floor(max / 3));
  return [...imported.slice(0, max - reserved), ...starts].slice(0, max);
}
