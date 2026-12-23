import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { buildLines, parseHookInput, parseShellInput } from './change.ts';
import { languageOf, markAuto } from './classify.ts';
import { contains, isExcluded } from './paths.ts';
import { filledCharacters, type Preferences } from './preferences.ts';
import type { ChangeQueue, Decision } from './queue.ts';
import { Requests } from './requests.ts';
import { isIncidental, writtenFiles } from './shell.ts';
import { limitLines, typableLines } from './typing.ts';

export type IntakeOptions = { queue: ChangeQueue; folders(): string[]; preferences(): Preferences; snoozed?(): boolean };

/** Claude Code matches some text loosely, such as curly quotes. It would apply this edit, so passing it on is not safe. */
const MISMATCH =
  'Handtyped could not find the exact old_string once in this file, so the edit was blocked. ' +
  'Read the file again and retry with text copied exactly, including quote characters.';

const shellReason = (files: string[]) =>
  `Handtyped blocked this command because it looks like it writes code to ${files.join(', ')}. ` +
  'The user is learning by typing each change, so code in this project must go through the Write or Edit tool, ' +
  'which lets them do that. Make the change with those tools. Do not look for another way to write the files. ' +
  'If the command also does something else, run that part separately.';

/** The workspace folder holding `file`, preferring the innermost when folders are nested. */
export function folderOf(folders: string[], file: string): string | undefined {
  return folders.filter((f) => contains(f, file)).sort((a, b) => b.length - a.length)[0];
}

/** Turns what Claude Code proposes into a queued change, or leaves it to Claude Code. */
export function createHandler({ queue, folders, preferences, snoozed = () => false }: IntakeOptions) {
  const requests = new Requests();
  return async (raw: unknown, signal: AbortSignal): Promise<Decision> => {
    const { hook_event_name: event, session_id: session, prompt } = (raw ?? {}) as Record<string, unknown>;
    if (event === 'UserPromptSubmit') {
      if (typeof session === 'string' && typeof prompt === 'string') requests.add(session, prompt);
      return { type: 'pass' };
    }
    if (snoozed()) return { type: 'pass' };
    const { exclude, fillIn, maxLines } = preferences();
    const shell = parseShellInput(raw);
    if (shell) {
      const written = writtenFiles(shell.tool, shell.command, shell.cwd).flatMap((file) => {
        const folder = folderOf(folders(), file);
        const relative = folder && (path.relative(folder, file).replaceAll('\\', '/') || 'files in this project');
        return relative && !isIncidental(relative) && !isExcluded(relative, exclude) ? [relative] : [];
      });
      return written.length > 0 ? { type: 'deny', reason: shellReason(written) } : { type: 'pass' };
    }
    const input = parseHookInput(raw);
    if (!input) return { type: 'deny', reason: 'Handtyped could not read this edit, so it was blocked.' };
    const call = { ...input.call, path: path.resolve(input.cwd, input.call.path) };
    const folder = folderOf(folders(), call.path);
    if (!folder) return { type: 'pass' };
    const relative = path.relative(folder, call.path).replaceAll('\\', '/');
    if (isExcluded(relative, exclude)) return { type: 'pass' };

    const before = await readIfExists(call.path);
    const languageId = languageOf(call.path);
    const filled = filledCharacters(fillIn);
    let total = 0;
    let source = { before: '', after: '' };
    const built = buildLines(call, before, (lines) => {
      const without = (kind: 'added' | 'removed') => lines.filter((l) => l.kind !== kind).map((l) => l.text).join('\n');
      source = { before: without('added'), after: without('removed') };
      const marked = markAuto(lines, languageId, fillIn);
      total = typableLines(marked, filled).length;
      return limitLines(marked, filled, maxLines);
    });
    if (!built) return { type: 'deny', reason: MISMATCH };
    if (built.lines.length === 0) return { type: 'pass' };

    if (snoozed()) return { type: 'pass' }; // Snoozed while the file was being read.

    const limit = maxLines > 0 && total > maxLines ? { typed: maxLines, total } : undefined;
    const change = { id: randomUUID(), path: relative, languageId, filled, limit, source, folder, requests: requests.recent(input.sessionId), ...built };
    const retryKey = createHash('sha256').update(JSON.stringify([call, before])).digest('hex');
    const decision = await queue.add(change, retryKey, signal);
    if (decision.type !== 'deny') return decision;
    const why = decision.reason ? `Their reason: ${decision.reason}` : 'Ask what they would like instead.';
    return { type: 'deny', reason: `The user rejected this change in Handtyped. ${why}` };
  };
}

async function readIfExists(file: string): Promise<string | null> {
  try {
    const bytes = await fs.readFile(file);
    const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe;
    return bytes.toString(utf16 ? 'utf16le' : 'utf8').replace(/^\ufeff/, '');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}
