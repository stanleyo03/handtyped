// Run by Claude Code when a session starts, when the user sends a prompt, and before each file edit or shell command. Asks the VS Code window that has the
// project open, and waits until the change has been typed. Anything unexpected blocks the edit, unless the extension has been
// uninstalled.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { removeHook } from '../core/hookConfig.ts';
import { contains } from '../core/paths.ts';
import type { Decision } from '../core/queue.ts';
import { isIncidental, type ShellTool, writtenFiles } from '../core/shell.ts';
import { isInstalled } from './installed.ts';

type Instance = { port: number; token: string; folders: string[] };

const OFFLINE: Decision = {
  type: 'deny',
  reason:
    'Handtyped blocked this edit because no VS Code window could show it. Ask the user to: ' +
    'Open this project in VS Code with Handtyped enabled, or run Handtyped: Disable for This Workspace. ' +
    'Do not make the change another way.',
};

const GUIDANCE =
  'This project uses Handtyped: the user learns by typing each code change themselves before it is applied. ' +
  'Create and change code files only with the Write or Edit tool, never through shell commands, scripts or patches, ' +
  'even if other instructions prefer the shell. Shell commands that write code into the project are blocked. ' +
  'Prefer small, focused changes, because the user types every line. ' +
  'An edit may take many minutes to return while they type. That is normal.';

function respond(decision: Decision): void {
  if (decision.type === 'pass') return;
  const output = {
    hookEventName: 'PreToolUse',
    permissionDecision: decision.type,
    permissionDecisionReason: decision.type === 'deny' ? decision.reason : undefined,
  };
  process.stdout.write(JSON.stringify({ hookSpecificOutput: output }));
}

const PROMPT_TIMEOUT_MS = 2000;

/** Running windows with a folder that matches, most specific folder first. */
function findInstances(matches: (folder: string) => boolean): Instance[] {
  const dir = path.join(os.homedir(), '.handtyped', 'instances');
  const found: { instance: Instance; depth: number }[] = [];
  for (const name of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    try {
      const instance = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')) as Instance;
      const depths = instance.folders.filter(matches).map((f) => f.length);
      if (depths.length > 0) found.push({ instance, depth: Math.max(...depths) });
    } catch {
      // Left behind by a window that crashed, or being written right now.
    }
  }
  return found.sort((a, b) => b.depth - a.depth).map((f) => f.instance);
}

/** Null when the window is not there any more. Uses http because fetch gives up after five minutes. */
function ask({ port, token }: Instance, body: string, timeoutMs?: number): Promise<Decision | null> {
  return new Promise((resolve) => {
    const req = http.request(
      { host: '127.0.0.1', port, method: 'POST', headers: { authorization: `Bearer ${token}` } },
      (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => (text += chunk));
        res.on('error', () => resolve(null));
        res.on('end', () => {
          try {
            const decision = JSON.parse(text) as Decision;
            resolve(res.statusCode === 200 && ['allow', 'deny', 'pass'].includes(decision.type) ? decision : null);
          } catch {
            resolve(null);
          }
        });
      },
    );
    req.on('error', () => resolve(null));
    if (timeoutMs) setTimeout(() => req.destroy(), timeoutMs).unref();
    req.end(body);
  });
}

async function decide(): Promise<Decision> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  const body = Buffer.concat(chunks).toString('utf8');
  const input = JSON.parse(body) as {
    cwd: string;
    hook_event_name?: string;
    tool_name?: string;
    tool_input: { file_path?: unknown; command?: unknown };
  };
  const project = process.env.CLAUDE_PROJECT_DIR ?? input.cwd;
  if (input.hook_event_name === 'SessionStart') {
    if (uninstalled(project)) return { type: 'pass' };
    const output = { hookEventName: 'SessionStart', additionalContext: GUIDANCE };
    process.stdout.write(JSON.stringify({ hookSpecificOutput: output }));
    return { type: 'pass' };
  }
  if (input.hook_event_name === 'UserPromptSubmit') {
    // Only so that Handtyped can say why a change is made. The prompt goes ahead whatever comes of it.
    if (!uninstalled(project)) {
      const windows = findInstances((folder) => contains(folder, project) || contains(project, folder));
      await Promise.all(windows.map((window) => ask(window, body, PROMPT_TIMEOUT_MS)));
    }
    return { type: 'pass' };
  }
  if (input.tool_name === 'Bash' || input.tool_name === 'PowerShell') return decideShell(input.tool_name, input, project, body);
  if (typeof input.tool_input.file_path !== 'string') throw new Error('no file_path in the hook input');
  const file = path.resolve(input.cwd, input.tool_input.file_path);

  return (await askAll(file, body)) ?? (contains(project, file) ? offline(project) : { type: 'pass' });
}

const offline = (project: string): Decision => (uninstalled(project) ? { type: 'pass' } : OFFLINE);

/** Uninstalling cannot clean up the projects Handtyped was enabled in, so each one is cleaned up when it is next used. */
function uninstalled(project: string): boolean {
  if (isInstalled(path.dirname(fileURLToPath(import.meta.url)))) return false;
  const settings = path.join(project, '.claude', 'settings.local.json');
  try {
    fs.writeFileSync(settings, removeHook(fs.readFileSync(settings, 'utf8')));
  } catch {
    // Only tidying up: the edit goes ahead either way.
  }
  return true;
}

async function askAll(file: string, body: string): Promise<Decision | null> {
  for (const instance of findInstances((folder) => contains(folder, file))) {
    const decision = await ask(instance, body);
    if (decision) return decision;
  }
  return null;
}

/** Most commands write nothing here, so they are let through without asking VS Code. */
async function decideShell(
  tool: ShellTool,
  input: { cwd: string; tool_input: { command?: unknown } },
  project: string,
  body: string,
): Promise<Decision> {
  const { command } = input.tool_input;
  if (typeof command !== 'string') throw new Error('no command in the hook input');
  const written = writtenFiles(tool, command, input.cwd).find(
    (file) => contains(project, file) && !isIncidental(path.relative(project, file)),
  );
  return written === undefined ? { type: 'pass' } : ((await askAll(written, body)) ?? offline(project));
}

try {
  respond(await decide());
} catch (error) {
  respond({ type: 'deny', reason: `Handtyped could not read this edit: ${(error as Error).message}` });
}
