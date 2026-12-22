import * as vscode from 'vscode';
import { type Preferences, readPreferences } from './core/preferences.ts';

const config = () => vscode.workspace.getConfiguration('handtyped');

export const preferences = (): Preferences => readPreferences((key) => config().get(key));

/** Saves for all of the user's projects, unless this one already has its own value. */
export async function savePreference<K extends keyof Preferences>(key: K, value: Preferences[K]): Promise<void> {
  const here = config().inspect(key)?.workspaceValue !== undefined;
  await config().update(key, value, here ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global);
}

/** How to run Claude Code for comments and explanations. */
export function claudeProgram(): { command: string; model: string } {
  return { command: config().get('claudePath', 'claude'), model: config().get('explainModel', 'haiku') };
}
