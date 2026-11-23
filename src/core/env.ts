import * as os from 'os';
import * as path from 'path';

export function homeDir(): string {
  return os.homedir();
}

export function defaultSessionStateRoot(): string {
  return path.join(homeDir(), '.copilot', 'session-state');
}

export function defaultMemoryRoot(): string {
  return path.join(homeDir(), '.copilot', 'memory');
}

export function normalizeKey(p: string): string {
  return path.resolve(p).replace(/\\+$/, '').toLowerCase();
}

/** Parse the flat `key: value` YAML used by session-state/workspace.yaml. */
export function parseFlatYaml(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim() || raw.trimStart().startsWith('#')) continue;
    if (/^\s/.test(raw)) continue;
    const m = /^([A-Za-z0-9_.-]+):\s?(.*)$/.exec(raw);
    if (!m) continue;
    let value = m[2].trim();
    if (value.length > 1 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
      value = value.slice(1, -1);
    }
    if (!value) continue;
    out[m[1]] = value;
  }
  return out;
}

export function isScratchPath(p: string): boolean {
  const lower = p.toLowerCase();
  return lower.includes(`${path.sep}.copilot${path.sep}chats`) || lower.includes('/.copilot/chats');
}
