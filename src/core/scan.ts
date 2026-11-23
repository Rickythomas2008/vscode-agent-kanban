import * as fs from 'fs';
import * as path from 'path';
import { ProjectInfo, RunRecord, ScanOptions, SessionRef, Snapshot } from '../types';
import { defaultMemoryRoot, defaultSessionStateRoot, isScratchPath, normalizeKey } from './env';
import { readGitInfo } from './git';
import { scanRuns } from './runs';
import { scanSessions } from './sessions';
import { readProjectTodos, readTodosFromDb } from './todos';

const PROJECT_MARKERS = ['.git', 'AGENTS.md', 'package.json', 'pyproject.toml', 'Cargo.toml', '.copilot'];

function isProjectDir(dir: string): boolean {
  return PROJECT_MARKERS.some((marker) => fs.existsSync(path.join(dir, marker)));
}

function discoverFromRoots(roots: string[], warnings: string[]): Array<{ root: string; name: string }> {
  const found: Array<{ root: string; name: string }> = [];
  for (const root of roots) {
    if (!root) continue;
    if (!fs.existsSync(root)) {
      warnings.push(`项目根目录不存在：${root}`);
      continue;
    }
    if (isProjectDir(root)) {
      found.push({ root, name: path.basename(root) });
      continue;
    }
    let children: fs.Dirent[] = [];
    try {
      children = fs.readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'));
    } catch (error) {
      warnings.push(`无法读取项目根目录：${root}（${(error as Error).message}）`);
      continue;
    }
    for (const child of children.slice(0, 80)) {
      const childPath = path.join(root, child.name);
      if (isProjectDir(childPath)) found.push({ root: childPath, name: child.name });
    }
  }
  return found;
}

function matchRuns(projectName: string, runs: RunRecord[], limit: number): RunRecord[] {
  const needle = projectName.toLowerCase();
  if (needle.length < 3) return [];
  return runs
    .filter((run) => `${run.task} ${run.summary} ${run.slug}`.toLowerCase().includes(needle))
    .slice(0, limit);
}

export function collectSnapshot(options: ScanOptions): Snapshot {
  const warnings: string[] = [];
  const sessionStateRoot = options.sessionStateRoot || defaultSessionStateRoot();
  const memoryRoot = options.memoryRoot || defaultMemoryRoot();
  const sessionLimit = options.sessionLimit ?? 300;
  const runLimit = options.runLimit ?? 200;
  const activeWindowHours = options.activeWindowHours ?? 24;
  const now = Date.now();

  const sessionScan = scanSessions(sessionStateRoot, sessionLimit, activeWindowHours, now);
  warnings.push(...sessionScan.warnings);
  const runScan = scanRuns(memoryRoot, runLimit);
  warnings.push(...runScan.warnings);

  const projects = new Map<string, ProjectInfo>();

  const ensureProject = (root: string, name: string): ProjectInfo => {
    const key = normalizeKey(root);
    const existing = projects.get(key);
    if (existing) return existing;
    const created: ProjectInfo = {
      key,
      name,
      root,
      sessions: [],
      activeSessions: 0,
      lastActivity: '',
      runs: [],
    };
    projects.set(key, created);
    return created;
  };

  for (const discovered of discoverFromRoots(options.projectRoots, warnings)) {
    ensureProject(discovered.root, discovered.name);
  }

  for (const session of sessionScan.sessions) {
    if (isScratchPath(session.cwd)) continue;
    const root = session.gitRoot || session.cwd;
    if (!root || root === session.dir) continue;
    const project = ensureProject(root, path.basename(root));
    project.sessions.push(session);
    if (!project.repository && session.repository) project.repository = session.repository;
    if (!project.branch && session.branch) project.branch = session.branch;
  }

  for (const project of projects.values()) {
    project.sessions.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    project.activeSessions = project.sessions.filter((session) => session.active).length;

    const git = readGitInfo(project.root);
    if (git) {
      project.git = git;
      project.branch = project.branch || git.branch;
    }

    const latest = project.sessions[0];
    let todos;
    let todoSource: string | undefined;
    if (latest) {
      todos = readTodosFromDb(path.join(latest.dir, 'session.db'));
      if (todos && todos.total > 0) todoSource = 'session.db';
    }
    // An empty todos table means this session never used todos; fall back to project-local sources.
    if (!todos || todos.total === 0) {
      const local = readProjectTodos(project.root);
      if (local && local.counts.total > 0) {
        todos = local.counts;
        todoSource = local.source;
      }
    }
    if (todos && todos.total > 0) {
      project.todos = todos;
      project.todoSource = todoSource;
    }

    project.runs = matchRuns(project.name, runScan.runs, 5);

    const candidates: number[] = [];
    if (latest) candidates.push(Date.parse(latest.updatedAt));
    if (git?.lastCommitDate) candidates.push(Date.parse(git.lastCommitDate));
    const valid = candidates.filter((value) => Number.isFinite(value));
    project.lastActivity = valid.length ? new Date(Math.max(...valid)).toISOString() : '';
  }

  const sorted = Array.from(projects.values()).sort((a, b) => {
    const at = Date.parse(a.lastActivity || '1970-01-01T00:00:00.000Z');
    const bt = Date.parse(b.lastActivity || '1970-01-01T00:00:00.000Z');
    if (bt !== at) return bt - at;
    return a.name.localeCompare(b.name);
  });

  return {
    generatedAt: new Date(now).toISOString(),
    sessionStateRoot,
    memoryRoot,
    projectRoots: options.projectRoots,
    projects: sorted,
    recentRuns: runScan.runs.slice(0, 12),
    warnings,
  };
}

export function summarize(snapshot: Snapshot): Record<string, unknown> {
  return {
    generatedAt: snapshot.generatedAt,
    projectCount: snapshot.projects.length,
    projects: snapshot.projects.map((project) => ({
      name: project.name,
      root: project.root,
      branch: project.git?.branch ?? project.branch ?? '',
      dirty: project.git?.dirty ?? 0,
      sessions: project.sessions.length,
      activeSessions: project.activeSessions,
      todos: project.todos ?? null,
      todoSource: project.todoSource ?? null,
      lastActivity: project.lastActivity,
      runs: project.runs.length,
    })),
    recentRuns: snapshot.recentRuns.length,
    warnings: snapshot.warnings,
  };
}

export type { SessionRef };
