type Hook = { command?: unknown; args?: unknown };
type Group = { matcher?: string; hooks?: Hook[] };
type Settings = { hooks?: Record<string, unknown> & { PreToolUse?: Group[] } };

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
  const groups = value.hooks?.PreToolUse;
  if (groups !== undefined && !Array.isArray(groups)) throw invalid('has an invalid "PreToolUse" section');
  return value as Settings;
}

const isOurs = (h: Hook) => Array.isArray(h?.args) && h.args.some((a) => /[\\/]typecode-hook\.mjs$/.test(String(a)));

function withoutOurs(groups: Group[]): Group[] {
  return groups.flatMap((g) => {
    if (!Array.isArray(g?.hooks) || !g.hooks.some(isOurs)) return [g];
    const hooks = g.hooks.filter((h) => !isOurs(h));
    return hooks.length > 0 ? [{ ...g, hooks }] : [];
  });
}

const format = (s: Settings) => JSON.stringify(s, null, 2) + '\n';

export function addHook(json: string | null, scriptPath: string): string {
  const settings = parse(json);
  const hook = {
    type: 'command',
    command: 'node',
    args: [scriptPath],
    timeout: FOUR_HOURS,
    onFailure: 'block',
    statusMessage: 'Waiting for you to type this change in VS Code',
  };
  const groups = [...withoutOurs(settings.hooks?.PreToolUse ?? []), { matcher: 'Edit|Write', hooks: [hook] }];
  return format({ ...settings, hooks: { ...settings.hooks, PreToolUse: groups } });
}

export function removeHook(json: string): string {
  const { hooks, ...rest } = parse(json);
  if (!hooks) return format(rest);
  const { PreToolUse, ...otherEvents } = hooks;
  const groups = withoutOurs(PreToolUse ?? []);
  const left = groups.length > 0 ? { ...otherEvents, PreToolUse: groups } : otherEvents;
  return format(Object.keys(left).length > 0 ? { ...rest, hooks: left } : rest);
}
