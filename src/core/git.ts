import { execFileSync } from 'child_process';
import * as fs from 'fs';
import { GitInfo } from '../types';

let resolved: string | null | undefined;

function candidates(): string[] {
  const list: string[] = [];
  if (process.env.GIT_EXE) list.push(process.env.GIT_EXE);
  list.push('git', 'C:\\Program Files\\Git\\cmd\\git.exe', 'C:\\Program Files (x86)\\Git\\cmd\\git.exe');
  return list;
}

function gitExe(): string | null {
  if (resolved !== undefined) return resolved;
  for (const candidate of candidates()) {
    try {
      execFileSync(candidate, ['--version'], { stdio: 'ignore', windowsHide: true, timeout: 5000 });
      resolved = candidate;
      return candidate;
    } catch {
      // try next candidate
    }
  }
  resolved = null;
  return null;
}

function runGit(args: string[]): string | undefined {
  const exe = gitExe();
  if (!exe) return undefined;
  try {
    return execFileSync(exe, args, {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 8000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return undefined;
  }
}

export function isGitAvailable(): boolean {
  return gitExe() !== null;
}

/**
 * `git status` costs a process spawn per project, and the dashboard now refreshes every few seconds
 * while a session works. Reuse a recent result so repeated scans stay cheap; a short TTL keeps the
 * dirty count close enough to reality.
 */
const GIT_CACHE_TTL_MS = 15000;
const gitCache = new Map<string, { at: number; info: GitInfo | undefined }>();

export function readGitInfo(root: string): GitInfo | undefined {
  const cached = gitCache.get(root);
  if (cached && Date.now() - cached.at < GIT_CACHE_TTL_MS) return cached.info;

  const info = readGitInfoUncached(root);
  if (gitCache.size > 200) gitCache.clear();
  gitCache.set(root, { at: Date.now(), info });
  return info;
}

function readGitInfoUncached(root: string): GitInfo | undefined {
  if (!fs.existsSync(root)) return undefined;
  let branch = runGit(['-C', root, 'rev-parse', '--abbrev-ref', 'HEAD']);
  if (branch === undefined) {
    // Repositories without commits cannot resolve HEAD; fall back to the symbolic ref.
    branch = runGit(['-C', root, 'symbolic-ref', '--short', 'HEAD']);
  }
  if (branch === undefined) return undefined;

  const status = runGit(['-C', root, 'status', '--porcelain']) ?? '';
  const dirty = status.split(/\r?\n/).filter((line) => line.trim().length > 0).length;

  const log = runGit(['-C', root, 'log', '-1', '--format=%cI%x1f%s']) ?? '';
  const [date, subject] = log.trim().split('\x1f');

  return {
    branch: branch.trim() || 'HEAD',
    dirty,
    lastCommitDate: date?.trim() || undefined,
    lastCommitSubject: subject?.trim() || undefined,
  };
}
