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
  updatedAt: string;
  active: boolean;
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
  activeSessions: number;
  lastActivity: string;
  todos?: TodoCounts;
  todoSource?: string;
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
};
