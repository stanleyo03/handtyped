import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { buildLines, parseHookInput } from './change.ts';
import { languageOf, markAuto } from './classify.ts';
import { contains, isExcluded } from './paths.ts';
import type { ChangeQueue, Decision } from './queue.ts';

export type IntakeOptions = { queue: ChangeQueue; folders(): string[]; exclude(): string[] };

/** The workspace folder holding `file`, preferring the innermost when folders are nested. */
export function folderOf(folders: string[], file: string): string | undefined {
  return folders.filter((f) => contains(f, file)).sort((a, b) => b.length - a.length)[0];
}

/** Turns what Claude Code proposes into a queued change, or leaves it to Claude Code. */
export function createHandler({ queue, folders, exclude }: IntakeOptions) {
  return async (raw: unknown, signal: AbortSignal): Promise<Decision> => {
    const input = parseHookInput(raw);
    if (!input) return { type: 'deny', reason: 'TypeCode could not read this edit, so it was blocked.' };
    const { call } = input;
    const folder = folderOf(folders(), call.path);
    if (!folder) return { type: 'pass' };
    const relative = path.relative(folder, call.path).replaceAll('\\', '/');
    if (isExcluded(relative, exclude())) return { type: 'pass' };

    const before = await readIfExists(call.path);
    const built = buildLines(call, before);
    if (!built || built.lines.length === 0) return { type: 'pass' };

    const languageId = languageOf(call.path);
    const change = { id: randomUUID(), path: relative, languageId, ...built, lines: markAuto(built.lines, languageId) };
    const retryKey = createHash('sha256').update(JSON.stringify([call, before])).digest('hex');
    const decision = await queue.add(change, retryKey, signal);
    if (decision.type !== 'deny') return decision;
    const why = decision.reason ? `Their reason: ${decision.reason}` : 'Ask what they would like instead.';
    return { type: 'deny', reason: `The user rejected this change in TypeCode. ${why}` };
  };
}

async function readIfExists(file: string): Promise<string | null> {
  try {
    return await fs.readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}
