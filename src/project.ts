import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { languageOf } from './core/classify.ts';
import { contains } from './core/paths.ts';
import { central, importsOf, isSecret, type Import, type Parsed, type User, usedBy } from './core/project.ts';

const MAX_SEARCHED = 3000;
/** Imports are nearly always at the top, so this much of a large file is enough. */
const MAX_BYTES = 200_000;
const SEARCH_MS = 2000;
const GIT_MS = 10_000;
const BATCH = 50;
const IGNORES_CASE = process.platform === 'win32' || process.platform === 'darwin';
const GENERATED = /(^|\/)(node_modules|bower_components|vendor|dist|build|out|target|coverage|venv|__pycache__|\.[^/]+)\//;

type Listing = { files: string[]; by: 'git' | 'folder' | 'nothing' };

/** The files of one project folder, and which of them use each other. */
export class Project {
  readonly root: string;
  private readonly listOtherwise: () => Promise<string[]>;
  private readonly maxSearched: number;
  private listing: Promise<Listing> | undefined;
  /** What each file imports, for as long as the file stays the same. */
  private readonly parsed = new Map<string, { stamp: string; imports: Import[] }>();

  /** `listOtherwise` lists files when git cannot. */
  constructor(root: string, listOtherwise: () => Promise<string[]>, maxSearched = MAX_SEARCHED) {
    this.root = root;
    this.maxSearched = maxSearched;
    this.listOtherwise = listOtherwise;
  }

  /** Paths from the root with forward slashes, without ignored files and secrets. */
  async files(): Promise<string[]> {
    return (await this.list()).files;
  }

  async codeFiles(): Promise<string[]> {
    return (await this.files()).filter((file) => languageOf(file) !== 'plaintext');
  }

  /** Lists the files again when they are next needed. */
  refresh(): void {
    this.listing = undefined;
  }

  /** Whether a file's contents may be sent to Claude. The file may be one that is about to be created. */
  async canSend(file: string): Promise<boolean> {
    if (isSecret(file) || !(await this.isInside(file))) return false;
    const { files, by } = await this.list();
    if (files.includes(await this.spelled(file))) return true;
    if (by !== 'git') return by === 'folder';
    try {
      await this.git('check-ignore', '-q', '--', file);
      return false;
    } catch (error) {
      return (error as { code?: unknown }).code === 1; // Not ignored. Anything else means git could not tell.
    }
  }

  /** Null for a file that is missing, outside the project, or may hold secrets. */
  async read(file: string): Promise<string | null> {
    return (await this.isReadable(file)) ? fs.readFile(path.join(this.root, file), 'utf8').catch(() => null) : null;
  }

  async usedBy(file: string): Promise<User[]> {
    const listed = await this.spelled(file);
    return usedBy(listed, await this.parse(listed));
  }

  async central(max: number): Promise<string[]> {
    return central(await this.parse(''), max);
  }

  private list(): Promise<Listing> {
    this.listing ??= this.find();
    return this.listing;
  }

  private async find(): Promise<Listing> {
    const allowed = (files: string[]) => files.filter((file) => !isSecret(file));
    try {
      return { files: allowed([...new Set((await this.git('ls-files', '-z', '-co', '--exclude-standard')).split('\0').filter(Boolean))]), by: 'git' };
    } catch {
      const files = (await this.listOtherwise()).filter((file) => !GENERATED.test(file));
      // Without git there is no telling which files are meant to stay private.
      if ((await this.hasGit()) || files.some((file) => path.posix.basename(file) === '.gitignore')) return { files: [], by: 'nothing' };
      return { files: allowed(files), by: 'folder' };
    }
  }

  private async git(...args: string[]): Promise<string> {
    return (await promisify(execFile)('git', args, { cwd: this.root, maxBuffer: 100 * 1024 * 1024, timeout: GIT_MS, windowsHide: true })).stdout;
  }

  private async hasGit(): Promise<boolean> {
    for (let at = this.root; ; at = path.dirname(at)) {
      if (await fs.lstat(path.join(at, '.git')).then(() => true, () => false)) return true;
      if (path.dirname(at) === at) return false;
    }
  }

  /** The path as it is listed, where the system does not tell upper from lower case. */
  private async spelled(file: string): Promise<string> {
    const files = await this.files();
    if (!IGNORES_CASE || files.includes(file)) return file;
    return files.find((other) => other.toLowerCase() === file.toLowerCase()) ?? file;
  }

  /** Whether a path stays in the project once links are followed, judged by its nearest folder that exists. */
  private async isInside(file: string): Promise<boolean> {
    const full = path.join(this.root, file);
    if (!contains(this.root, full)) return false;
    for (let at = full; ; at = path.dirname(at)) {
      try {
        return contains(await fs.realpath(this.root), await fs.realpath(at));
      } catch {
        if (path.dirname(at) === at) return false;
      }
    }
  }

  private async isReadable(file: string): Promise<boolean> {
    if (isSecret(file) || !(await this.isInside(file))) return false;
    return fs.lstat(path.join(this.root, file)).then((stat) => stat.isFile(), () => false);
  }

  /** Reads what the code files import, starting near `file`, until the limits are reached. */
  private async parse(file: string): Promise<Parsed[]> {
    const until = Date.now() + SEARCH_MS;
    const near = file.split('/').slice(0, -1);
    const shared = (other: string) => {
      const parts = other.split('/');
      const at = near.findIndex((part, i) => part !== parts[i]);
      return at < 0 ? near.length : at;
    };
    const files = (await this.codeFiles())
      .map((other) => ({ other, shared: shared(other) }))
      .sort((a, b) => b.shared - a.shared)
      .slice(0, this.maxSearched);
    const out: Parsed[] = [];
    for (let i = 0; i < files.length && Date.now() < until; i += BATCH) {
      const batch = await Promise.all(files.slice(i, i + BATCH).map(({ other }) => this.imports(other, until)));
      out.push(...batch.filter((p) => p !== null));
    }
    return out;
  }

  private async readStart(file: string): Promise<string | null> {
    if (!(await this.isReadable(file))) return null;
    const handle = await fs.open(path.join(this.root, file));
    try {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(MAX_BYTES), 0, MAX_BYTES, 0);
      return buffer.toString('utf8', 0, bytesRead);
    } finally {
      await handle.close();
    }
  }

  private async imports(file: string, until: number): Promise<Parsed | null> {
    try {
      const { size, mtimeMs } = await fs.lstat(path.join(this.root, file));
      const stamp = `${size} ${mtimeMs}`;
      let known = this.parsed.get(file);
      if (known?.stamp !== stamp) {
        const text = size > MAX_BYTES ? await this.readStart(file) : await this.read(file);
        if (text === null || Date.now() > until) return null;
        known = { stamp, imports: importsOf(file, text) };
        this.parsed.set(file, known);
      }
      return { path: file, imports: known.imports };
    } catch {
      return null; // Deleted since the files were listed.
    }
  }
}
