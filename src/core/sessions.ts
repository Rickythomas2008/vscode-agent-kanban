import * as fs from 'fs';
import * as path from 'path';
import { SessionRef } from '../types';
import { parseFlatYaml } from './env';

export type SessionScanResult = {
  sessions: SessionRef[];
  warnings: string[];
};

/** Scan Copilot session-state folders and map each session to its workspace. */
export function scanSessions(stateRoot: string, limit: number, activeWindowHours: number, now: number): SessionScanResult {
  const warnings: string[] = [];
  if (!fs.existsSync(stateRoot)) {
    warnings.push(`会话目录不存在：${stateRoot}`);
    return { sessions: [], warnings };
  }

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(stateRoot, { withFileTypes: true }).filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'));
  } catch (error) {
    warnings.push(`无法读取会话目录：${stateRoot}（${(error as Error).message}）`);
    return { sessions: [], warnings };
  }

  const activeWindowMs = activeWindowHours * 3600 * 1000;
  const candidates: Array<{ id: string; dir: string; mtimeMs: number }> = [];
  for (const entry of entries) {
    const dir = path.join(stateRoot, entry.name);
    try {
      candidates.push({ id: entry.name, dir, mtimeMs: fs.statSync(dir).mtimeMs });
    } catch {
      // skip unreadable session folder
    }
  }
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);

  const sessions: SessionRef[] = [];
  for (const candidate of candidates.slice(0, limit)) {
    const workspaceFile = path.join(candidate.dir, 'workspace.yaml');
    let meta: Record<string, string> = {};
    if (fs.existsSync(workspaceFile)) {
      try {
        meta = parseFlatYaml(fs.readFileSync(workspaceFile, 'utf8'));
      } catch {
        meta = {};
      }
    }

    const cwd = meta.cwd || candidate.dir;
    const updatedMs = meta.updated_at ? Date.parse(meta.updated_at) : NaN;
    const timestamp = Number.isFinite(updatedMs) ? updatedMs : candidate.mtimeMs;

    sessions.push({
      id: candidate.id,
      dir: candidate.dir,
      cwd,
      gitRoot: meta.git_root || undefined,
      repository: meta.repository || undefined,
      branch: meta.branch || undefined,
      title: meta.name || '',
      updatedAt: new Date(timestamp).toISOString(),
      active: now - timestamp <= activeWindowMs,
    });
  }

  return { sessions, warnings };
}
