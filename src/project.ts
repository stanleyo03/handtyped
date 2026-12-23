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
const BATCH = 50;
const GENERATED = /(^|\/)(node_modules|bower_components|vendor|dist|build|out|target|coverage|venv|__pycache__|\.[^/]+)\//;

/** The files of one project folder, and which of them use each other. */
export class Project {
  readonly root: string;
  private readonly listOtherwise: () => Promise<string[]>;
  private readonly maxSearched: number;
  private listing: Promise<string[]> | undefined;
  /** What each file imports, for as long as the file stays the same. */
  private readonly parsed = new Map<string, { stamp: string; imports: Import[] }>();

  /** `listOtherwise` lists files when git cannot. */
  constructor(root: string, listOtherwise: () => Promise<string[]>, maxSearched = MAX_SEARCHED) {
    this.root = root;
    this.maxSearched = maxSearched;
    this.listOtherwise = listOtherwise;
  }

  /** Paths from the root with forward slashes, without ignored files and secrets. */
  files(): Promise<string[]> {
    this.listing ??= this.list();
    return this.listing;
  }

  async codeFiles(): Promise<string[]> {
    return (await this.files()).filter((file) => languageOf(file) !== 'plaintext');
  }

  /** Lists the files again when they are next needed. */
  refresh(): void {
    this.listing = undefined;
  }

  /** Null for a file that is missing, outside the project, or may hold secrets. */
  async read(file: string): Promise<string | null> {
    const full = path.join(this.root, file);
    if (isSecret(file) || !contains(this.root, full)) return null;
    try {
      // A link could lead out of the project.
      return (await fs.lstat(full)).isFile() ? await fs.readFile(full, 'utf8') : null;
    } catch {
      return null;
    }
  }

  async usedBy(file: string): Promise<User[]> {
    return usedBy(file, await this.parse(file));
  }

  async central(max: number): Promise<string[]> {
    return central(await this.parse(''), max);
  }

  private async list(): Promise<string[]> {
    let files: string[];
    try {
      const { stdout } = await promisify(execFile)('git', ['ls-files', '-z', '-co', '--exclude-standard'], {
        cwd: this.root, maxBuffer: 100 * 1024 * 1024, windowsHide: true,
      });
      files = [...new Set(stdout.split('\0').filter(Boolean))];
    } catch {
      files = (await this.listOtherwise()).filter((file) => !GENERATED.test(file));
    }
    return files.filter((file) => !isSecret(file));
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
      const batch = await Promise.all(files.slice(i, i + BATCH).map(({ other }) => this.imports(other)));
      out.push(...batch.filter((p) => p !== null));
    }
    return out;
  }

  private async readStart(file: string): Promise<string | null> {
    const full = path.join(this.root, file);
    if (!(await fs.lstat(full)).isFile()) return null;
    const handle = await fs.open(full);
    try {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(MAX_BYTES), 0, MAX_BYTES, 0);
      return buffer.toString('utf8', 0, bytesRead);
    } finally {
      await handle.close();
    }
  }

  private async imports(file: string): Promise<Parsed | null> {
    try {
      const { size, mtimeMs } = await fs.lstat(path.join(this.root, file));
      const stamp = `${size} ${mtimeMs}`;
      let known = this.parsed.get(file);
      if (known?.stamp !== stamp) {
        const text = size > MAX_BYTES ? await this.readStart(file) : await this.read(file);
        if (text === null) return null;
        known = { stamp, imports: importsOf(file, text) };
        this.parsed.set(file, known);
      }
      return { path: file, imports: known.imports };
    } catch {
      return null; // Deleted since the files were listed.
    }
  }
}
