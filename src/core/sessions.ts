import * as fs from 'fs';
import * as path from 'path';
import { SessionRef } from '../types';
import { parseFlatYaml } from './env';

export type SessionScanResult = {
  sessions: SessionRef[];
  warnings: string[];
};

function mtimeMs(file: string): number {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return 0;
  }
}

function processAlive(pid: number): boolean {
  if (!Number.isFinite(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means the process exists but is owned by someone else.
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * A host that is working in a session keeps `inuse.<pid>.lock` in the session folder. That is the
 * only marker that stays fresh while the transcript is quiet, so it decides "running" ahead of any
 * timestamp window. Locks left behind by a closed host are ignored via the pid liveness check.
 */
function attachedToLiveHost(dir: string): boolean {
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return false;
  }
  return names.some((name) => {
    const match = /^inuse\.(\d+)\.lock$/.exec(name);
    return match ? processAlive(Number(match[1])) : false;
  });
}

/** Scan Copilot session-state folders and map each session to its workspace. */
export function scanSessions(
  stateRoot: string,
  limit: number,
  activeWindowHours: number,
  now: number,
  runningWindowMinutes = 30,
): SessionScanResult {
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
  const runningWindowMs = runningWindowMinutes * 60 * 1000;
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
    // workspace.yaml is only rewritten on workspace changes, so a resumed session keeps a stale
    // updated_at. The transcript and session.db are written while the agent works; use the newest
    // signal so "last activity" and "running" match reality. WAL side files change even when the
    // main database file keeps its mtime.
    const timestamp = Math.max(
      Number.isFinite(updatedMs) ? updatedMs : 0,
      mtimeMs(path.join(candidate.dir, 'events.jsonl')),
      mtimeMs(path.join(candidate.dir, 'session.db')),
      mtimeMs(path.join(candidate.dir, 'session.db-wal')),
      mtimeMs(path.join(candidate.dir, 'session.db-shm')),
      candidate.mtimeMs,
    );
    const attached = attachedToLiveHost(candidate.dir);

    sessions.push({
      id: candidate.id,
      dir: candidate.dir,
      cwd,
      gitRoot: meta.git_root || undefined,
      repository: meta.repository || undefined,
      branch: meta.branch || undefined,
      title: meta.name || '',
      updatedAt: new Date(timestamp).toISOString(),
      active: attached || now - timestamp <= activeWindowMs,
      live: attached || now - timestamp <= runningWindowMs,
      attached,
    });

  }

  return { sessions, warnings };
}
