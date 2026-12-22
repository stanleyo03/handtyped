import fs from 'node:fs';
import path from 'node:path';

/** Written next to the hook by the extension each time it starts, because the hook outlives it. */
export const INSTALLED_FILE = 'installed.json';
export type Installed = { id: string; folder: string };

function readJson(file: string): Record<string, unknown> | null {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown> | null;
  } catch {
    return null;
  }
}

function siblings(folder: string): string[] {
  try {
    return fs.readdirSync(folder);
  } catch {
    return [];
  }
}

/** False only when the extension is known to be gone. An update moves it to a new folder, named after its version. */
export function isInstalled(hookDir: string): boolean {
  const record = readJson(path.join(hookDir, INSTALLED_FILE));
  if (typeof record?.id !== 'string' || typeof record.folder !== 'string') return true;
  const parent = path.dirname(record.folder);
  const prefix = `${record.id}-`.toLowerCase();
  // VS Code lists removed versions here and deletes their folders the next time it starts.
  const removed = new Set(Object.keys(readJson(path.join(parent, '.obsolete')) ?? {}).map((name) => name.toLowerCase()));
  return [path.basename(record.folder), ...siblings(parent).filter((name) => name.toLowerCase().startsWith(prefix))].some(
    (name) => !removed.has(name.toLowerCase()) && fs.existsSync(path.join(parent, name, 'package.json')),
  );
}
