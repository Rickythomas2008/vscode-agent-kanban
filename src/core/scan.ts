import * as fs from 'fs';
import * as path from 'path';
import { LiveTodo, ProjectInfo, RunRecord, ScanOptions, SessionRef, Snapshot, TeamSession } from '../types';
import { defaultMemoryRoot, defaultSessionStateRoot, isScratchPath, normalizeKey } from './env';
import { readGitInfo } from './git';
import { scanRuns } from './runs';
import { scanSessions } from './sessions';
import { collectTeam } from './team';
import { TodoEntry, isDoneStatus, mergeSessionTodos, readProjectTodos, readTodoEntries } from './todos';


const PROJECT_MARKERS = ['.git', 'AGENTS.md', 'package.json', 'pyproject.toml', 'Cargo.toml', '.copilot'];
/** Cap session databases read per project so a long project history does not slow every refresh. */
const MAX_TODO_SESSIONS = 12;
/** Cap the running-session todo list so a busy machine cannot flood the dashboard. */
const MAX_LIVE_TODOS = 60;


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

/** Session titles are the first prompt and can be long multi-line text; keep the list readable. */
function sessionTitleText(session: SessionRef): string {
  const raw = session.title.replace(/\s+/g, ' ').trim();
  if (!raw) return `会话 ${session.id.slice(0, 8)}`;
  return raw.length > 80 ? `${raw.slice(0, 80)}…` : raw;
}

/** Keep a running project's work-in-progress on top, then blocked, then untouched pending items. */
function liveTodoRank(status: string): number {
  if (status === 'in_progress' || status === 'doing' || status === 'active') return 0;
  if (status === 'blocked') return 1;
  return 2;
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
  const runningWindowMinutes = options.runningWindowMinutes ?? 30;
  const now = Date.now();

  const sessionScan = scanSessions(sessionStateRoot, sessionLimit, activeWindowHours, now, runningWindowMinutes);
  warnings.push(...sessionScan.warnings);
  const runScan = scanRuns(memoryRoot, runLimit);
  warnings.push(...runScan.warnings);

  const projects = new Map<string, ProjectInfo>();
  const liveTodosByProject = new Map<string, LiveTodo[]>();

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
      runningSessions: 0,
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
    project.runningSessions = project.sessions.filter((session) => session.live).length;
    const running = project.sessions.find((session) => session.live);
    if (running) {
      project.current = {
        sessionId: running.id,
        title: running.title.trim() || `会话 ${running.id.slice(0, 8)}`,
        cwd: running.cwd,
        updatedAt: running.updatedAt,
        attached: Boolean(running.attached),
      };
    }

    const git = readGitInfo(project.root);
    if (git) {
      project.git = git;
      project.branch = project.branch || git.branch;
    }

    const latest = project.sessions[0];
    // A project's work is spread over many conversations; reading only the newest session.db hid
    // everything already completed elsewhere in the same project. Aggregate the recently active
    // sessions instead, oldest first so a resumed session's copy of a todo id wins.
    const recent = project.sessions.slice(0, MAX_TODO_SESSIONS).filter((session) => session.active);
    const groups: TodoEntry[][] = [];
    let contributingSessions = 0;
    for (const session of recent.reverse()) {
      const entries = readTodoEntries(path.join(session.dir, 'session.db'));
      if (!entries || entries.length === 0) continue;
      groups.push(entries);
      contributingSessions += 1;
    }
    let todos = contributingSessions > 0 ? mergeSessionTodos(groups) : undefined;
    let todoSource: string | undefined = contributingSessions > 0 ? 'session.db' : undefined;
    if (contributingSessions === 0 && latest) {
      // Idle project: keep showing what its last conversation recorded instead of dropping to
      // "untracked" just because nothing ran in the active window.
      const entries = readTodoEntries(path.join(latest.dir, 'session.db'));
      if (entries && entries.length > 0) {
        todos = mergeSessionTodos([entries]);
        todoSource = 'session.db';
        contributingSessions = 1;
      }
    }
    // An empty todos table means this session never used todos; fall back to project-local sources.
    if (!todos || todos.total === 0) {
      const local = readProjectTodos(project.root);
      if (local && local.counts.total > 0) {
        todos = local.counts;
        todoSource = local.source;
        contributingSessions = 0;
      }
    }
    if (todos && todos.total > 0) {
      project.todos = todos;
      project.todoSource = todoSource;
      if (todoSource === 'session.db') project.todoSessions = contributingSessions;
    }

    // The running-session panel lists todo text, not counts, so read the open todos of sessions
    // that are live right now. `project.sessions` is newest first, so a resumed session's copy of
    // the same todo id wins over the older one.
    const liveSessions = project.sessions.filter((session) => session.live);
    if (liveSessions.length > 0) {
      const seen = new Set<string>();
      const entries: LiveTodo[] = [];
      for (const session of liveSessions) {
        if (entries.length >= MAX_LIVE_TODOS) break;
        const sessionEntries = readTodoEntries(path.join(session.dir, 'session.db'));
        if (!sessionEntries) continue;
        for (const entry of sessionEntries) {
          if (entries.length >= MAX_LIVE_TODOS) break;
          if (isDoneStatus(entry.status) || seen.has(entry.id)) continue;
          seen.add(entry.id);
          entries.push({
            projectKey: project.key,
            projectName: project.name,
            projectRoot: project.root,
            sessionId: session.id,
            sessionTitle: sessionTitleText(session),
            todoId: entry.id,
            title: entry.title || entry.id,
            status: entry.status,
          });
        }
      }
      if (entries.length > 0) {
        liveTodosByProject.set(
          project.key,
          entries.sort((a, b) => liveTodoRank(a.status) - liveTodoRank(b.status)),
        );
      }
    }

    project.runs = matchRuns(project.name, runScan.runs, 5);

    const candidates: number[] = [];
    if (latest) candidates.push(Date.parse(latest.updatedAt));
    if (project.current) candidates.push(Date.parse(project.current.updatedAt));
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

  const runningSessions: TeamSession[] = sessionScan.sessions
    .filter((session) => session.live && !isScratchPath(session.cwd))
    .map((session) => {
      const root = session.gitRoot || session.cwd;
      const project = projects.get(normalizeKey(root));
      return {
        id: session.id,
        title: sessionTitleText(session),
        project: project?.name || path.basename(root),
        root,
        updatedAt: session.updatedAt,
        attached: Boolean(session.attached),
      };
    });

  return {
    generatedAt: new Date(now).toISOString(),
    sessionStateRoot,
    memoryRoot,
    projectRoots: options.projectRoots,
    projects: sorted,
    recentRuns: runScan.runs.slice(0, 12),
    liveTodos: sorted.flatMap((project) => liveTodosByProject.get(project.key) ?? []),
    team: collectTeam(memoryRoot, runningSessions, {
      taskBoardPath: options.taskBoardPath,
      projectRoots: options.projectRoots,
    }),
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
      runningSessions: project.runningSessions,
      current: project.current ?? null,
      todos: project.todos ?? null,
      todoSource: project.todoSource ?? null,
      todoSessions: project.todoSessions ?? null,
      lastActivity: project.lastActivity,
      runs: project.runs.length,
    })),
    recentRuns: snapshot.recentRuns.length,
    liveTodos: snapshot.liveTodos.length,
    team: snapshot.team
      ? {
          available: snapshot.team.available,
          tickets: snapshot.team.tickets.length,
          counts: snapshot.team.counts,
          slotsFree: snapshot.team.slots.free.length,
          pending: snapshot.team.pending.length,
        }
      : null,
    warnings: snapshot.warnings,
  };
}

export type { SessionRef };
