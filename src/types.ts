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

/** One open todo of a session that is running right now, listed beside the closeout ledger. */
export type LiveTodo = {
  projectKey: string;
  projectName: string;
  projectRoot: string;
  sessionId: string;
  sessionTitle: string;
  todoId: string;
  title: string;
  /** Normalized session todo status: `pending`, `in_progress` or `blocked`. */
  status: string;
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

export type TeamTicket = {
  id: string;
  title: string;
  lifecycle: string;
  phase: string;
  executor?: string;
  createdAt: string;
  updatedAt: string;
  reportState?: string;
  humanAction?: string;
  dependencies: string[];
};

export type TeamSlot = {
  slot: number;
  ticket: string;
  executor: string;
  state: string;
};

export type TeamPending = {
  ticket: string;
  title: string;
  humanAction: string;
  createdAt: string;
};

export type TeamSession = {
  id: string;
  title: string;
  project?: string;
  root: string;
  updatedAt: string;
  /** A running host still holds the session (`inuse.<pid>.lock`); otherwise detected by recent activity. */
  attached: boolean;
};

export type TeamAgentRow = {
  agent: string;
  name: string;
  /** `orchestrator` (router) or `subagent` (worker), from the agent catalog when available. */
  kind: string;
  domains: string[];
  skills: string[];
  status: string;
  open: number;
  blocked: number;
  failed: number;
  review: number;
  totalRuns: number;
  /** Cards assigned to this member on the Team Task Dashboard. */
  boardCards: number;
  boardOpen: number;
  boardOverdue: number;
  recent: RunRecord[];
};

export type TeamGroup = {
  id: string;
  title: string;
  description: string;
  domains: string[];
  agents: TeamAgentRow[];
  counts: {
    agents: number;
    open: number;
    review: number;
    blocked: number;
    failed: number;
    runs: number;
    boardOpen: number;
    boardOverdue: number;
  };
};

export type TeamAssets = {
  l0: number;
  l1: number;
  l2: number;
  skills: number;
  tools: number;
  runs: number;
  registry: number;
  registryByType: Record<string, number>;
};

/** One card of the Team Task Dashboard (`team-task-dashboard/data/board.json`). */
export type TaskBoardCard = {
  id: string;
  title: string;
  description: string;
  priority: string;
  assignee: string;
  labels: string[];
  due: string;
  gh?: string;
  columnId: string;
  columnName: string;
  done: boolean;
  commentCount: number;
  activityCount: number;
  updatedAt: string;
  dueState: 'overdue' | 'today' | 'soon' | 'later' | 'none';
  lastMove?: string;
};

export type TaskBoardColumn = {
  id: string;
  name: string;
  done: boolean;
  cards: TaskBoardCard[];
};

export type TaskBoardAssignee = {
  assignee: string;
  /** Matched team agent slug, when the roster name maps to a member. */
  agent?: string;
  total: number;
  open: number;
  done: number;
  overdue: number;
};

export type TaskBoardFeedback = {
  at: string;
  author: string;
  cardId: string;
  title: string;
  from: string;
  to: string;
};

export type TaskBoardFeedItem = {
  id: string;
  cardId: string;
  cardTitle: string;
  columnName: string;
  type: string;
  text: string;
  author: string;
  at: string;
};

export type TaskBoardSnapshot = {
  available: boolean;
  path: string;
  title: string;
  updatedAt: string;
  roster: string[];
  columns: TaskBoardColumn[];
  cards: TaskBoardCard[];
  counts: {
    cards: number;
    open: number;
    done: number;
    overdue: number;
    dueToday: number;
    unassigned: number;
    comments: number;
    feedback: number;
  };
  priorities: Record<string, number>;
  labels: Array<{ label: string; count: number }>;
  assignees: TaskBoardAssignee[];
  dueBuckets: { overdue: TaskBoardCard[]; today: TaskBoardCard[]; soon: TaskBoardCard[] };
  feedback: TaskBoardFeedback[];
  feedbackTotal: number;
  feed: TaskBoardFeedItem[];
  warnings: string[];
};

export type TeamSnapshot = {
  available: boolean;
  dbPath: string;
  generatedAt: string;
  tickets: TeamTicket[];
  counts: Record<string, number>;
  slots: { regular: number; reserved: number; busy: TeamSlot[]; free: number[] };
  pending: TeamPending[];
  agents: TeamAgentRow[];
  /** Sessions running right now (host lock held, or activity inside the running window). */
  runningSessions: TeamSession[];
  groups: TeamGroup[];
  taskBoard: TaskBoardSnapshot;
  assets: TeamAssets;
  recentRuns: RunRecord[];
  graph?: {
    nodes: number;
    edges: number;
    atoms: number;
    runs: number;
    tools: number;
    supersedes: number;
    conflict: number;
    derivedFrom: number;
  };
  registryAssets?: number;
  metrics: {
    finishedTickets: number;
    interruptionsPerFinishedTask: number | null;
    sampleSufficient: boolean;
    minSample: number;
  };
  warnings: string[];
};

export type Snapshot = {
  generatedAt: string;
  sessionStateRoot: string;
  memoryRoot: string;
  projectRoots: string[];
  projects: ProjectInfo[];
  recentRuns: RunRecord[];
  /** Open todos read from sessions that are running now, newest session first within a project. */
  liveTodos: LiveTodo[];
  team?: TeamSnapshot;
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
  /** Team Task Dashboard root, `data` folder or `board.json`; empty tries env and project roots. */
  taskBoardPath?: string;
};
