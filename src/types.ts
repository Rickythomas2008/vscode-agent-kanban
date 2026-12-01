export type TodoCounts = {
  pending: number;
  inProgress: number;
  done: number;
  blocked: number;
  total: number;
};

export type SessionRef = {
  id: string;
  dir: string;
  cwd: string;
  gitRoot?: string;
  repository?: string;
  branch?: string;
  title: string;
  /** Latest real activity: newest of workspace.yaml updated_at, session transcript, session.db and folder mtime. */
  updatedAt: string;
  /** Had activity within `activeWindowHours`. */
  active: boolean;
  /** Had activity within `runningWindowMinutes`, i.e. the session is working right now. */
  live: boolean;
  /** A running host holds the session (`inuse.<pid>.lock` whose process is still alive). */
  attached?: boolean;
};

/** The session a project is executing right now, used to show live progress in the dashboard. */
export type CurrentWork = {
  sessionId: string;
  title: string;
  cwd: string;
  updatedAt: string;
  attached: boolean;
};

export type RunRecord = {
  agent: string;
  task: string;
  slug: string;
  outcome: string;
  closedAt: string;
  summary: string;
};

export type GitInfo = {
  branch: string;
  dirty: number;
  lastCommitDate?: string;
  lastCommitSubject?: string;
};

export type ProjectInfo = {
  key: string;
  name: string;
  root: string;
  repository?: string;
  branch?: string;
  git?: GitInfo;
  sessions: SessionRef[];
  /** Sessions active within `activeWindowHours`. */
  activeSessions: number;
  /** Sessions active within `runningWindowMinutes`. */
  runningSessions: number;
  /** Newest running session, when the project has one. */
  current?: CurrentWork;
  lastActivity: string;
  todos?: TodoCounts;
  todoSource?: string;
  /** How many session databases contributed to `todos`. */
  todoSessions?: number;
  runs: RunRecord[];
};

export type Snapshot = {
  generatedAt: string;
  sessionStateRoot: string;
  memoryRoot: string;
  projectRoots: string[];
  projects: ProjectInfo[];
  recentRuns: RunRecord[];
  warnings: string[];
};

export type ScanOptions = {
  projectRoots: string[];
  sessionStateRoot: string;
  memoryRoot: string;
  sessionLimit?: number;
  runLimit?: number;
  activeWindowHours?: number;
  runningWindowMinutes?: number;
};
