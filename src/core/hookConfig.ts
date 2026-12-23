type Hook = { args?: unknown; [field: string]: unknown };
type Group = { matcher?: string; hooks?: Hook[] };
const EVENTS = ['PreToolUse', 'SessionStart', 'UserPromptSubmit'] as const;
type Settings = { hooks?: Record<string, unknown> & Partial<Record<(typeof EVENTS)[number], Group[]>> };

const FOUR_HOURS = 14_400;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function parse(json: string | null): Settings {
  const invalid = (why: string) => new Error(`.claude/settings.local.json ${why}. Fix it, then try again.`);
  let value: unknown;
  try {
    value = json?.trim() ? JSON.parse(json) : {};
  } catch {
    throw invalid('is not valid JSON');
  }
  if (!isRecord(value)) throw invalid('should hold a JSON object');
  if (value.hooks !== undefined && !isRecord(value.hooks)) throw invalid('has an invalid "hooks" section');
  for (const event of EVENTS) {
    const groups = value.hooks?.[event];
    if (groups !== undefined && !Array.isArray(groups)) throw invalid(`has an invalid "${event}" section`);
  }
  return value as Settings;
}

// The extension used to be called TypeCode.
const isOurs = (h: Hook) =>
  Array.isArray(h?.args) && h.args.some((a) => /[\\/](handtyped|typecode)-hook\.mjs$/.test(String(a)));

function withoutOurs(groups: Group[]): Group[] {
  return groups.flatMap((g) => {
    if (!Array.isArray(g?.hooks) || !g.hooks.some(isOurs)) return [g];
    const hooks = g.hooks.filter((h) => !isOurs(h));
    return hooks.length > 0 ? [{ ...g, hooks }] : [];
  });
}

const format = (s: Settings) => JSON.stringify(s, null, 2) + '\n';

export function hasHook(json: string): boolean {
  const { hooks } = parse(json);
  return EVENTS.flatMap((event) => hooks?.[event] ?? []).some((g) => Array.isArray(g?.hooks) && g.hooks.some(isOurs));
}

export function addHook(json: string | null, scriptPath: string): string {
  const settings = parse(json);
  const run = { type: 'command', command: 'node', args: [scriptPath] };
  const edits = { ...run, timeout: FOUR_HOURS, onFailure: 'block', statusMessage: 'Waiting for you to type this change in VS Code' };
  return format({
    ...settings,
    hooks: {
      ...settings.hooks,
      PreToolUse: [
        ...withoutOurs(settings.hooks?.PreToolUse ?? []),
        { matcher: 'Edit|Write', hooks: [edits] },
        { matcher: 'Bash|PowerShell', hooks: [{ ...run, timeout: 30, onFailure: 'block' }] },
      ],
      SessionStart: [...withoutOurs(settings.hooks?.SessionStart ?? []), { hooks: [{ ...run, timeout: 30 }] }],
      // Without onFailure, because a prompt must go ahead whatever happens here.
      UserPromptSubmit: [...withoutOurs(settings.hooks?.UserPromptSubmit ?? []), { hooks: [{ ...run, timeout: 5 }] }],
    },
  });
}

export function removeHook(json: string): string {
  const { hooks, ...rest } = parse(json);
  if (!hooks) return format(rest);
  const left: Record<string, unknown> = { ...hooks };
  for (const event of EVENTS) {
    const kept = withoutOurs(hooks[event] ?? []);
    if (kept.length > 0) left[event] = kept;
    else delete left[event];
  }
  return format(Object.keys(left).length > 0 ? { ...rest, hooks: left } : rest);
}
