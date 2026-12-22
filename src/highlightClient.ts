import { Worker } from 'node:worker_threads';
import type { ColoredFile } from './core/highlight.ts';
import type { SyntaxTheme } from './core/themeFile.ts';

export type HighlightRequest = { source: { before: string; after: string }; path: string; theme: SyntaxTheme | string };
type Result = (ColoredFile & { fg: string }) | null;
export type HighlightResponse = { result: Result } | { error: string };

type Job = { request: HighlightRequest; resolve(result: Result): void; reject(error: Error): void };

/**
 * Colours code on another thread, because a large file can take seconds. Works on one request at a time
 * and keeps only the newest one waiting, since only one change is on screen.
 */
export class HighlightClient {
  private readonly file: string;
  private readonly timeoutMs: number;
  private worker: Worker | undefined;
  private running: Job | undefined;
  private waiting: Job | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(file: string, timeoutMs = 20_000) {
    this.file = file;
    this.timeoutMs = timeoutMs;
  }

  highlight(source: HighlightRequest['source'], path: string, theme: SyntaxTheme | string): Promise<Result> {
    return new Promise((resolve, reject) => {
      this.waiting?.reject(new Error('A newer change was shown.'));
      this.waiting = { request: { source, path, theme }, resolve, reject };
      this.next();
    });
  }

  dispose(): void {
    this.waiting?.reject(new Error('Handtyped was closed.'));
    this.waiting = undefined;
    this.stop(new Error('Handtyped was closed.'));
  }

  private next(): void {
    if (this.running || !this.waiting) return;
    this.running = this.waiting;
    this.waiting = undefined;
    this.timer = setTimeout(() => this.stop(new Error('Colouring this file took too long.')), this.timeoutMs);
    try {
      this.worker ??= this.startWorker();
      this.worker.postMessage(this.running.request);
    } catch (error) {
      this.stop(error as Error);
    }
  }

  private startWorker(): Worker {
    const worker = new Worker(this.file);
    worker.unref();
    worker.on('message', (response: HighlightResponse) => {
      if (worker !== this.worker) return;
      const job = this.finish();
      if ('error' in response) job?.reject(new Error(response.error));
      else job?.resolve(response.result);
      this.next();
    });
    worker.on('error', (error) => {
      if (worker === this.worker) this.stop(error as Error);
    });
    return worker;
  }

  private finish(): Job | undefined {
    clearTimeout(this.timer);
    const job = this.running;
    this.running = undefined;
    return job;
  }

  /** Gives up on the current request. The next one gets a new worker. */
  private stop(reason: Error): void {
    void this.worker?.terminate();
    this.worker = undefined;
    this.finish()?.reject(reason);
    this.next();
  }
}
