import { aroundLines, type Briefing, buildBriefingPrompt, parseBriefing } from './core/briefing.ts';
import { partOf } from './core/overview.ts';
import { isSecret } from './core/project.ts';
import type { Change } from './core/types.ts';
import type { Overviews } from './overviews.ts';
import type { Project } from './project.ts';

/** `usedBy` is null until the project has been searched. `open` is for files not met before in this session. */
export type BriefingState = {
  id: string;
  /** `private` means that git ignores the file, so nothing is sent. */
  status: 'loading' | 'ready' | 'failed' | 'private';
  usedBy: string[] | null;
  part?: string;
  briefing?: Briefing;
  open: boolean;
};

export type BrieferOptions = {
  ask(prompt: string, signal: AbortSignal): Promise<string>;
  projectAt(folder: string): Project;
  overviews: Overviews;
  /** Called when the state of the current briefing changes. */
  onUpdate(state: BriefingState): void;
};

type Job = { change: Change; project: Project; abort: AbortController; state: BriefingState };

const USERS_SENT = 5;
const LINES_AROUND = 3;
const LINES_SENT = 20;

/** Prepares a briefing for one change at a time. */
export class Briefer {
  private readonly options: BrieferOptions;
  private readonly met = new Set<string>();
  private job: Job | undefined;

  constructor(options: BrieferOptions) {
    this.options = options;
  }

  /** The briefing for a change as far as it is known, starting on it if need be. */
  show(change: Change): BriefingState | undefined {
    if (this.job?.change.id === change.id) return this.job.state;
    this.forget();
    if (!change.folder || isSecret(change.path)) return undefined;
    const project = this.options.projectAt(change.folder);
    const file = `${change.folder}/${change.path}`;
    this.job = { change, project, abort: new AbortController(), state: { id: change.id, status: 'loading', usedBy: null, open: !this.met.has(file) } };
    this.met.add(file);
    project.refresh(); // Files may have been added since the last change.
    void this.write(this.job);
    return this.job.state;
  }

  retry(id: string): void {
    const { job } = this;
    if (job?.change.id !== id || job.state.status !== 'failed') return;
    this.update(job, { status: 'loading' });
    void this.write(job);
  }

  /** What is known about the file being changed, for Claude's other answers. */
  about(id: string): string {
    if (this.job?.change.id !== id) return '';
    const { usedBy, briefing } = this.job.state;
    return [
      briefing && `What the file is for: ${briefing.purpose}\nWhat the change does: ${briefing.why}`,
      usedBy && usedBy.length > 0 && `Files that import it: ${usedBy.slice(0, USERS_SENT).join(', ')}`,
    ].filter(Boolean).join('\n');
  }

  /** The project of the change on screen. */
  project(): Project | undefined {
    return this.job?.project;
  }

  /** Cancels work in progress, for when the change is gone. */
  forget(): void {
    this.job?.abort.abort();
    this.job = undefined;
  }

  private update(job: Job, part: Partial<BriefingState>): void {
    if (this.job !== job) return;
    job.state = { ...job.state, ...part };
    this.options.onUpdate(job.state);
  }

  private async write(job: Job): Promise<void> {
    const { change, project, abort } = job;
    const { ask, overviews } = this.options;
    try {
      if (!(await project.canSend(change.path))) return this.update(job, { status: 'private' });
      const [users, overview] = await Promise.all([project.usedBy(change.path), overviews.saved(project)]);
      this.update(job, { usedBy: users.map((u) => u.path), part: overview && partOf(overview, change.path) });
      const usedBy = await Promise.all(
        users.slice(0, USERS_SENT).map(async ({ path, lines }) => ({ path, excerpt: aroundLines((await project.read(path)) ?? '', lines.slice(0, LINES_SENT), LINES_AROUND) })),
      );
      abort.signal.throwIfAborted();
      const briefing = parseBriefing(await ask(buildBriefingPrompt(change, { usedBy, overview }), abort.signal));
      this.update(job, { status: 'ready', briefing });
    } catch {
      this.update(job, { status: 'failed' });
    }
    // Afterwards, so that the first briefing does not have to share Claude with it.
    if (this.job === job) void overviews.ensure(project);
  }
}
