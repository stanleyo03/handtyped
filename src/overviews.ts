import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { buildOverviewPrompt, type Overview, parseOverview, readOverview } from './core/overview.ts';
import type { Project } from './project.ts';

/** With fewer, there is little to find your way around in. */
const MIN_CODE_FILES = 5;
const CENTRAL_FILES = 12;
const MANIFESTS = [
  'package.json', 'pyproject.toml', 'go.mod', 'Cargo.toml', 'pom.xml', 'build.gradle', 'build.gradle.kts', 'composer.json', 'Gemfile', 'CMakeLists.txt', 'requirements.txt',
];

/** Writes an overview of each project once, and keeps it in VS Code's storage rather than in the project. */
export class Overviews {
  private readonly folder: string | undefined;
  private readonly ask: (prompt: string) => Promise<string>;
  private readonly known = new Map<string, Overview>();
  private readonly writing = new Map<string, Promise<Overview>>();
  private readonly failed = new Set<string>();

  constructor(folder: string | undefined, ask: (prompt: string) => Promise<string>) {
    this.folder = folder;
    this.ask = ask;
  }

  async saved(project: Project): Promise<Overview | undefined> {
    const known = this.known.get(project.root);
    if (known || !this.folder) return known;
    try {
      const raw = JSON.parse(await fs.readFile(this.file(project), 'utf8')) as Record<string, unknown>;
      const overview = typeof raw.at === 'number' ? readOverview(raw, raw.at, await project.files()) : null;
      if (overview) this.known.set(project.root, overview);
      return overview ?? undefined;
    } catch {
      return undefined; // Never written, or damaged.
    }
  }

  isWriting(project: Project): boolean {
    return this.writing.has(project.root);
  }

  /** Writes the overview if there is none yet and the project is large enough. Quiet, and tried only once. */
  async ensure(project: Project): Promise<void> {
    if (this.failed.has(project.root) || (await this.saved(project))) return;
    await this.write(project).catch(() => {});
  }

  /** Writes a new overview. Asking again while one is being written gives the same one. */
  write(project: Project): Promise<Overview> {
    let work = this.writing.get(project.root);
    if (!work) {
      work = this.create(project)
        .catch((error: unknown) => {
          this.failed.add(project.root);
          throw error;
        })
        .finally(() => this.writing.delete(project.root));
      this.writing.set(project.root, work);
    }
    return work;
  }

  private async create(project: Project): Promise<Overview> {
    project.refresh();
    if ((await project.codeFiles()).length < MIN_CODE_FILES) throw new Error('This project has fewer than 5 code files, so there is no overview to write yet.');
    const files = await project.files();
    const readme = files.find((file) => /^readme(\.\w+)?$/i.test(file));
    const manifest = MANIFESTS.find((file) => files.includes(file));
    const central = await Promise.all((await project.central(CENTRAL_FILES)).map(async (file) => ({ path: file, text: (await project.read(file)) ?? '' })));
    const prompt = buildOverviewPrompt({
      files,
      readme: (readme && (await project.read(readme))) ?? '',
      manifest: manifest ? { path: manifest, text: (await project.read(manifest)) ?? '' } : undefined,
      central,
    });
    const overview = parseOverview(await this.ask(prompt), files, Date.now());
    this.known.set(project.root, overview);
    this.failed.delete(project.root);
    await this.save(project, overview);
    return overview;
  }

  private async save(project: Project, overview: Overview): Promise<void> {
    if (!this.folder) return;
    try {
      await fs.mkdir(this.folder, { recursive: true });
      await fs.writeFile(this.file(project), JSON.stringify(overview));
    } catch {
      // It is still shown until VS Code closes, and written again next time.
    }
  }

  private file(project: Project): string {
    return path.join(this.folder!, `overview-${createHash('sha256').update(project.root).digest('hex').slice(0, 16)}.json`);
  }
}
