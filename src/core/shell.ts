import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { contains } from './paths.ts';

export type ShellTool = 'Bash' | 'PowerShell';

type Segment = { words: string[]; redirects: string[] };

/** Keywords and wrappers that can come before the command that matters. */
const PREFIXES = new Set(['do', 'then', 'else', 'if', 'while', 'until', '!', '{', 'time', 'sudo', 'command', 'env', 'nohup', 'exec', 'xargs', 'export']);
const INTERPRETER = /^(python[\d.]*|py|node|ruby|perl|deno|bun|tsx)(\.exe)?$/;
const WRITE_CALL =
  /\bopen\([^)\n]*,\s*(mode\s*=\s*)?["'][wax]|\bwrite_(text|bytes)\(|\b(writeFile|appendFile)(Sync)?\(|\bcreateWriteStream\(|\bWriteAll(Text|Lines|Bytes)\(/;
const CODE_FILE =
  /[\w.\-/\\:~@]*[\w-]\.(tsx?|jsx?|[mc][tj]s|pyi?|c|h|cc|cpp|cxx|hpp|hh|java|go|rs|html?|css|scss|sass|less|vue|svelte|astro|php|rb|sh|ps1|swift|kt|cs|sql|lua|r|dart|scala)\b/gi;

/**
 * Files a shell command appears to write, as absolute paths. This reads the command rather than
 * running it, so it catches the usual ways of writing code but not every possible one.
 * The working directory itself stands for "files here, names unknown".
 */
export function writtenFiles(tool: ShellTool, command: string, cwd: string): string[] {
  const { text, scripts } = tool === 'Bash' ? withoutHeredocs(command) : withoutHereStrings(command);
  const segments = split(text, tool === 'Bash' ? '\\' : '`');
  const vars = new Map<string, string>();
  const found: string[] = [];
  const mentioned: string[] = [...scripts];
  let dir = cwd;

  const expand = (word: string): string | null => {
    const value = word.replace(/\$(?:env:(\w+)|\{(\w+)\}|(\w+))/gi, (whole, a, b, c) => {
      const name = (a ?? b ?? c) as string;
      return vars.get(name) ?? process.env[name] ?? whole;
    });
    return /[$`]/.test(value) ? null : value;
  };
  const locate = (word: string): string | null => {
    let p = expand(word);
    if (p === null || p === '') return null;
    if (/^~([\\/]|$)/.test(p)) p = os.homedir() + p.slice(1);
    if (process.platform === 'win32') {
      p = p.replace(/^\/tmp(?=\/|$)/, () => os.tmpdir()).replace(/^\/([a-z])(?=\/|$)/i, (_, drive: string) => `${drive.toUpperCase()}:`);
    }
    return path.resolve(dir, p);
  };
  const add = (words: string[]) => {
    for (const word of words) {
      const file = locate(word);
      if (file) found.push(file);
    }
  };

  for (const { words, redirects } of segments) {
    if (words[0] === '[[') continue;
    if (words[0] === 'for' && words[2] === 'in') {
      vars.set(words[1]!, expand(words[3] ?? '') ?? '');
      continue;
    }
    if (/^\$\w+$/.test(words[0] ?? '') && words[1] === '=') vars.set(words[0]!.slice(1), expand(words[2] ?? '') ?? '');
    let at = 0;
    let piped = false;
    for (; at < words.length; at++) {
      const assignment = /^(\w+)=(.*)$/s.exec(words[at]!);
      if (assignment) vars.set(assignment[1]!, expand(assignment[2]!) ?? '$');
      else if (PREFIXES.has(words[at]!)) piped ||= words[at] === 'xargs';
      else if (!(piped && words[at]!.startsWith('-'))) break;
    }
    const name = path.basename(words[at] ?? '').toLowerCase();
    const args = words.slice(at + 1);
    const plain = args.filter((a) => !a.startsWith('-'));

    add(redirects.filter((r) => r !== '/dev/null' && r !== '$null'));
    if (['cd', 'pushd', 'set-location'].includes(name)) dir = locate(plain[0] ?? '~') ?? dir;
    else if (name === 'tee' || name === 'tee-object') add(plain);
    else if (name === 'sed' && args.some((a) => /^(-[a-z]*i|--in-place)/i.test(a))) {
      const files = positionals(args, /^-[a-z]*[ef]$/i);
      const hasScript = args.some((a) => /^-[a-z]*[ef]$/i.test(a));
      add(orHere(hasScript ? files : files.slice(1)));
    } else if ((name === 'perl' || name === 'ruby') && args.some((a) => /^-\w*i/.test(a))) add(orHere(positionals(args, /^-\w*e$/)));
    else if (name === 'patch' && !args.includes('--dry-run')) add(['.']);
    else if (name === 'git' && plain[0] === 'apply' && !args.some((a) => /^--(check|stat|numstat|summary)$/.test(a))) add(['.']);
    else if (['cp', 'mv', 'install', 'copy-item', 'move-item'].includes(name) && plain.length > 1) {
      const to = plain.at(-1)!;
      const incoming = plain.slice(0, -1).filter((from) => !contains(cwd, locate(from) ?? path.parse(cwd).root));
      const target = locate(to);
      const isFolder = /[\\/]$/.test(to) || (target !== null && fs.statSync(target, { throwIfNoEntry: false })?.isDirectory());
      add(isFolder ? incoming.map((from) => `${to}/${path.basename(from)}`) : incoming.slice(0, 1).map(() => to));
    } else if (
      ['set-content', 'add-content', 'out-file', 'sc', 'ac'].includes(name) ||
      (name === 'new-item' && args.some((a) => /^-value$/i.test(a)))
    ) add(cmdletPath(args));

    const runsFile = INTERPRETER.test(name) && !args.some((a) => /^-(e|c|p|pe|-eval|)$/.test(a));
    const script = runsFile ? plain[0] : undefined;
    mentioned.push(...words.filter((w) => w !== script));
  }

  if (WRITE_CALL.test(command)) {
    add(mentioned.flatMap((m) => (expand(m) ?? m).match(CODE_FILE) ?? []).filter((m) => !m.includes('//')));
  }
  return [...new Set(found)];
}

/** Build output and git's own files, which nobody writes by hand. */
export function isIncidental(relativePath: string): boolean {
  return /(^|\/)(\.git|node_modules)\/|\.(log|out|tmp)$/i.test(relativePath.replaceAll('\\', '/'));
}

const orHere = (files: string[]) => (files.length > 0 ? files : ['.']);

/** Arguments that are neither options nor the value of an option matching `takesValue`. */
function positionals(args: string[], takesValue: RegExp): string[] {
  return args.filter((a, i) => !a.startsWith('-') && !takesValue.test(args[i - 1] ?? ''));
}

function cmdletPath(args: string[]): string[] {
  const named = args.findIndex((a) => /^-(path|literalpath|filepath)$/i.test(a));
  if (named >= 0) return args.slice(named + 1, named + 2);
  const isSwitch = /^-(force|nonewline|append|passthru|confirm|noclobber|whatif)$/i;
  return args.filter((a, i) => !a.startsWith('-') && !(args[i - 1]?.startsWith('-') && !isSwitch.test(args[i - 1]!))).slice(0, 1);
}

/** Removes heredoc bodies, which are data. Those fed to an interpreter are returned as scripts. */
function withoutHeredocs(command: string): { text: string; scripts: string[] } {
  const kept: string[] = [];
  const scripts: string[] = [];
  const lines = command.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    kept.push(line);
    const isScript = /\b(python[\d.]*|node|ruby|perl|deno|bun)\b[^|;&]*<</.test(line);
    for (const [, dash, , end] of line.matchAll(/(?<!<)<<(-?)\s*(['"]?)([\w.]+)\2/g)) {
      const body: string[] = [];
      while (++i < lines.length && (dash ? lines[i]!.trimStart() : lines[i]) !== end) body.push(lines[i]!);
      if (isScript) scripts.push(body.join('\n'));
    }
  }
  return { text: kept.join('\n').replace(/\$?\(\([^\n;]*?\)\)/g, '0'), scripts };
}

function withoutHereStrings(command: string): { text: string; scripts: string[] } {
  return { text: command.replace(/@(['"])\r?\n[\s\S]*?\r?\n\1@/g, '""'), scripts: [] };
}

/** Splits a script into simple commands, resolving quotes and separating output redirects. */
function split(text: string, escape: string): Segment[] {
  const segments: Segment[] = [];
  let segment: Segment = { words: [], redirects: [] };
  let word: string | null = null;
  let awaiting: 'write' | 'skip' | null = null;

  const endWord = () => {
    if (word === null) return;
    if (awaiting === 'write') segment.redirects.push(word);
    else if (awaiting === null) segment.words.push(word);
    awaiting = null;
    word = null;
  };
  const endSegment = () => {
    endWord();
    awaiting = null;
    if (segment.words.length + segment.redirects.length > 0) segments.push(segment);
    segment = { words: [], redirects: [] };
  };

  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === "'" || c === '"') {
      word ??= '';
      while (++i < text.length && text[i] !== c) {
        if (c === '"' && text[i] === escape && /["\\$`]/.test(text[i + 1] ?? '')) i++;
        word += text[i];
      }
    } else if (c === escape) {
      if (text[++i] !== '\n') word = (word ?? '') + (text[i] ?? '');
    } else if (c === '#' && word === null) {
      while (i + 1 < text.length && text[i + 1] !== '\n') i++;
    } else if (c === ' ' || c === '\t' || c === '\r') endWord();
    else if (c === '>' || (c === '&' && text[i + 1] === '>')) {
      if (word !== null && /^(\d|\*)$/.test(word)) word = null; // A stream number, as in 2>
      endWord();
      const operator = /^&?>[>|&]?/.exec(text.slice(i))![0];
      i += operator.length - 1;
      awaiting = operator === '>&' && /[\d-]/.test(text[i + 1] ?? '') ? 'skip' : 'write';
    } else if (c === '<') {
      endWord();
      while (text[i + 1] === '<' || (text[i] === '<' && text[i + 1] === '-')) i++;
      awaiting = 'skip';
    } else if (/[\n;|&()]/.test(c)) endSegment();
    else word = (word ?? '') + c;
  }
  endSegment();
  return segments;
}
