// Run by Claude Code before each Edit or Write. Asks the VS Code window that has the
// project open, and waits until the change has been typed. Anything unexpected blocks the edit.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { contains } from '../core/paths.ts';
import type { Decision } from '../core/queue.ts';

type Instance = { port: number; token: string; folders: string[] };

const OFFLINE: Decision = {
  type: 'deny',
  reason:
    'TypeCode blocked this edit because no VS Code window could show it. Ask the user to: ' +
    'Open this project in VS Code with TypeCode enabled, or run TypeCode: Disable for This Workspace. ' +
    'Do not make the change another way.',
};

function respond(decision: Decision): void {
  if (decision.type === 'pass') return;
  const output = {
    hookEventName: 'PreToolUse',
    permissionDecision: decision.type,
    permissionDecisionReason: decision.type === 'deny' ? decision.reason : undefined,
  };
  process.stdout.write(JSON.stringify({ hookSpecificOutput: output }));
}

/** Running windows that have the file's folder open, most specific folder first. */
function findInstances(file: string): Instance[] {
  const dir = path.join(os.homedir(), '.typecode', 'instances');
  const found: { instance: Instance; depth: number }[] = [];
  for (const name of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    try {
      const instance = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')) as Instance;
      const depths = instance.folders.filter((f) => contains(f, file)).map((f) => f.length);
      if (depths.length > 0) found.push({ instance, depth: Math.max(...depths) });
    } catch {
      // Left behind by a window that crashed, or being written right now.
    }
  }
  return found.sort((a, b) => b.depth - a.depth).map((f) => f.instance);
}

/** Null when the window is not there any more. Uses http because fetch gives up after five minutes. */
function ask({ port, token }: Instance, body: string): Promise<Decision | null> {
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
    req.end(body);
  });
}

async function decide(): Promise<Decision> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  const body = Buffer.concat(chunks).toString('utf8');
  const input = JSON.parse(body) as { cwd: string; tool_input: { file_path: unknown } };
  if (typeof input.tool_input.file_path !== 'string') throw new Error('no file_path in the hook input');
  const file = path.resolve(input.cwd, input.tool_input.file_path);

  for (const instance of findInstances(file)) {
    const decision = await ask(instance, body);
    if (decision) return decision;
  }
  return contains(process.env.CLAUDE_PROJECT_DIR ?? input.cwd, file) ? OFFLINE : { type: 'pass' };
}

try {
  respond(await decide());
} catch (error) {
  respond({ type: 'deny', reason: `TypeCode could not read this edit: ${(error as Error).message}` });
}
