import fs from 'node:fs/promises';
import path from 'node:path';
import * as vscode from 'vscode';
import { type Entry, parseHistory } from './core/history.ts';

/** Typing history in one file on this computer. Each window only ever adds whole lines, so they can share it. */
export class History {
  private readonly file: string;
  private readonly changed = new vscode.EventEmitter<void>();
  private warned = false;
  readonly onChange = this.changed.event;

  constructor(folder: string) {
    this.file = path.join(folder, 'history.jsonl');
  }

  async add(entry: Entry): Promise<void> {
    try {
      await fs.mkdir(path.dirname(this.file), { recursive: true });
      // The leading line break keeps this entry whole if the last one was cut short.
      await fs.appendFile(this.file, `\n${JSON.stringify(entry)}`);
      this.changed.fire();
    } catch (error) {
      if (this.warned) return;
      this.warned = true;
      void vscode.window.showWarningMessage(`Handtyped could not save your progress: ${(error as Error).message}`);
    }
  }

  async read(): Promise<Entry[]> {
    try {
      return parseHistory(await fs.readFile(this.file, 'utf8'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
  }

  async clear(): Promise<void> {
    await fs.rm(this.file, { force: true });
    this.changed.fire();
  }
}
