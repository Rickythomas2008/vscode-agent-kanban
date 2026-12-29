import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import {
  TaskScheduleOptions,
  TaskSchedulePlan,
  compareFifo,
  computeSchedulePlan,
  findRoleColumn,
} from './taskSchedule';

export type TaskPriority = 'P0' | 'P1' | 'P2' | 'P3';

export type TaskComment = {
  id: string;
  author: string;
  text: string;
  at: string;
};

export type TaskActivity = {
  id: string;
  type: string;
  text: string;
  author: string;
  at: string;
};

export type TaskCard = {
  id: string;
  title: string;
  description: string;
  priority: TaskPriority;
  assignee: string;
  labels: string[];
  due: string;
  gh?: string;
  comments: TaskComment[];
  activity: TaskActivity[];
  createdAt: string;
  updatedAt: string;
};

export type TaskColumn = {
  id: string;
  name: string;
  cards: TaskCard[];
};

export type TaskBoard = {
  title: string;
  updatedAt: string;
  roster: string[];
  columns: TaskColumn[];
};

export type TaskFeedbackEntry = {
  at: string;
  author: string;
  cardId: string;
  title: string;
  from: string;
  to: string;
};

export type TaskInput = {
  columnId: string;
  title: string;
  description?: string;
  priority?: string;
  assignee?: string;
  labels?: string[];
  due?: string;
  gh?: number | string;
};

export type TaskPatch = {
  title?: string;
  description?: string;
  priority?: string;
  assignee?: string;
  due?: string;
  labels?: string[];
  columnId?: string;
  position?: number;
  gh?: number | string;
};

export type TaskBoardOptions = {
  author?: string;
  now?: () => string;
  id?: () => string;
  ghLookup?: (number: number) => void;
};

export type ImportResult = {
  backup: string;
  columns: number;
  cards: number;
};

const PRIORITIES: TaskPriority[] = ['P0', 'P1', 'P2', 'P3'];
const MAX_ACTIVITY = 50;
const MAX_COMMENT_CHARS = 2000;
const MAX_FEEDBACK_LIMIT = 200;

/** Team roster shipped with the original Team Task Dashboard. */
export const ROLE_ROSTER: readonly string[] = [
  'Architect Assistant',
  'Product Manager',
  'Tech Lead',
  'UX Designer',
  'Frontend Engineer',
  'Backend Engineer',
  'QA Engineer',
  'DevOps SRE',
  'Data Analyst',
  'Security Engineer',
  'Technical Writer',
  'Report Editor',
  'Data Ingestion',
  'Database DevOps',
  'Declaration Support',
  'Evidence Scout',
  'Figure Quality',
  'FreeCAD Cooling Designer',
  'Global Workflow',
  'Materials Thermo Simulator',
  'Patent Drafter',
  'PPT Deck Builder',
];

export const SEED_COLUMNS: ReadonlyArray<{ id: string; name: string }> = [
  { id: 'backlog', name: '待办池 Backlog' },
  { id: 'todo', name: '本周待办 To Do' },
  { id: 'doing', name: '进行中 In Progress' },
  { id: 'review', name: '评审 / 验收 Review' },
  { id: 'done', name: '已完成 Done' },
];

function normalizePriority(value: unknown): TaskPriority {
  const text = String(value || '');
  return (PRIORITIES as string[]).includes(text) ? (text as TaskPriority) : 'P2';
}

export function createSeedBoard(now: string): TaskBoard {
  return {
    title: '团队任务看板',
    updatedAt: now,
    roster: [...ROLE_ROSTER],
    columns: SEED_COLUMNS.map((column) => ({ id: column.id, name: column.name, cards: [] })),
  };
}

/** Returns an error message when the raw JSON cannot be used as a task board, else `null`. */
export function validateBoard(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object') return 'not an object';
  const candidate = raw as { columns?: unknown };
  if (!Array.isArray(candidate.columns) || candidate.columns.length === 0) return 'columns[] required';
  for (const column of candidate.columns as Array<Record<string, unknown>>) {
    if (
      !column ||
      typeof column.id !== 'string' ||
      typeof column.name !== 'string' ||
      !Array.isArray(column.cards)
    ) {
      return 'column shape invalid';
    }
    for (const card of column.cards as Array<Record<string, unknown>>) {
      if (!card || typeof card.id !== 'string' || typeof card.title !== 'string') return 'card shape invalid';
    }
  }
  return null;
}

function normalizeComment(raw: unknown, fallbackAt: string, newId: () => string): TaskComment {
  const item = (raw || {}) as Record<string, unknown>;
  return {
    id: String(item.id || newId()),
    author: String(item.author || ''),
    text: String(item.text || ''),
    at: String(item.at || fallbackAt),
  };
}

function normalizeActivity(raw: unknown, fallbackAt: string, newId: () => string): TaskActivity {
  const item = (raw || {}) as Record<string, unknown>;
  return {
    id: String(item.id || newId()),
    type: String(item.type || 'note'),
    text: String(item.text || ''),
    author: String(item.author || ''),
    at: String(item.at || fallbackAt),
  };
}

export function normalizeBoard(raw: unknown, options: { now?: string; id?: () => string } = {}): TaskBoard {
  const now = options.now || new Date().toISOString();
  const newId = options.id || (() => crypto.randomUUID().slice(0, 8));
  const source = raw as Record<string, unknown>;
  const roster = Array.isArray(source.roster) ? (source.roster as unknown[]).map(String) : [...ROLE_ROSTER];
  const columns = (source.columns as Array<Record<string, unknown>>).map((column) => ({
    id: String(column.id),
    name: String(column.name),
    cards: (column.cards as Array<Record<string, unknown>>).map((card) => {
      const activity = Array.isArray(card.activity)
        ? (card.activity as unknown[]).map((entry) => normalizeActivity(entry, now, newId)).slice(-MAX_ACTIVITY)
        : [];
      return {
        id: String(card.id),
        title: String(card.title),
        description: String(card.description || ''),
        priority: normalizePriority(card.priority),
        assignee: String(card.assignee || ''),
        labels: Array.isArray(card.labels) ? (card.labels as unknown[]).map(String) : [],
        due: String(card.due || ''),
        ...(card.gh === undefined || card.gh === null || card.gh === '' ? {} : { gh: String(card.gh) }),
        comments: Array.isArray(card.comments)
          ? (card.comments as unknown[]).map((entry) => normalizeComment(entry, now, newId))
          : [],
        activity,
        createdAt: String(card.createdAt || now),
        updatedAt: String(card.updatedAt || now),
      };
    }),
  }));
  return {
    title: String(source.title || '团队任务看板'),
    updatedAt: now,
    roster,
    columns,
  };
}

export type DueBuckets = {
  overdue: TaskCard[];
  dueToday: TaskCard[];
};

function localDayStart(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** Cards whose due date is before today (overdue) or today (dueToday), using local calendar days. */
export function dueBuckets(board: TaskBoard, today: Date = new Date()): DueBuckets {
  const start = localDayStart(today);
  const overdue: TaskCard[] = [];
  const dueToday: TaskCard[] = [];
  for (const column of board.columns) {
    for (const card of column.cards) {
      if (!card.due) continue;
      const due = new Date(`${card.due}T00:00:00`);
      if (Number.isNaN(due.getTime())) continue;
      const days = Math.round((localDayStart(due) - start) / 86400000);
      if (days < 0) overdue.push(card);
      else if (days === 0) dueToday.push(card);
    }
  }
  return { overdue, dueToday };
}

/**
 * File-backed task board store for the combined dashboard.
 *
 * Mirrors the Team Task Dashboard API semantics (task CRUD, column CRUD, comments,
 * activity, move feedback) but runs inside the VS Code extension host, so there is no
 * local HTTP server, no login and no SSE — webview messages replace the REST calls.
 */
export class TaskBoardStore {
  private board: TaskBoard | undefined;
  private readonly now: () => string;
  private readonly newId: () => string;
  private readonly author: string;
  private readonly feedbackFile: string;
  private readonly backupDir: string;

  constructor(
    private readonly file: string,
    options: TaskBoardOptions = {},
  ) {
    this.now = options.now || (() => new Date().toISOString());
    this.newId = options.id || (() => crypto.randomUUID().slice(0, 8));
    this.author = options.author || '本机用户';
    const dir = path.dirname(file);
    this.feedbackFile = path.join(dir, 'team-feedback.jsonl');
    this.backupDir = path.join(dir, 'backups');
  }

  get filePath(): string {
    return this.file;
  }

  private ensureLoaded(): TaskBoard {
    if (this.board) return this.board;
    if (fs.existsSync(this.file)) {
      try {
        const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        const problem = validateBoard(raw);
        if (!problem) {
          this.board = normalizeBoard(raw, { now: this.now(), id: this.newId });
          return this.board;
        }
        this.preserveCorruptFile(`invalid: ${problem}`);
      } catch (error) {
        this.preserveCorruptFile((error as Error).message);
      }
    }
    this.board = createSeedBoard(this.now());
    this.save();
    return this.board;
  }

  private preserveCorruptFile(reason: string): void {
    try {
      const target = `${this.file}.corrupt-${Date.now()}.json`;
      fs.copyFileSync(this.file, target);
    } catch {
      // best effort: the file may be unreadable, the seed board takes over
    }
  }

  private save(): void {
    const board = this.board;
    if (!board) return;
    board.updatedAt = this.now();
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(board, null, 2), 'utf8');
    fs.renameSync(tmp, this.file);
  }

  /** Deep copy so callers (webview payloads, tests) cannot mutate the stored board. */
  snapshot(): TaskBoard {
    return JSON.parse(JSON.stringify(this.ensureLoaded())) as TaskBoard;
  }

  private findCard(id: string): { column: TaskColumn; card: TaskCard; index: number } | undefined {
    const board = this.ensureLoaded();
    for (const column of board.columns) {
      const index = column.cards.findIndex((card) => card.id === id);
      if (index >= 0) return { column, card: column.cards[index], index };
    }
    return undefined;
  }

  createTask(input: TaskInput): TaskCard {
    const board = this.ensureLoaded();
    const column = board.columns.find((candidate) => candidate.id === input.columnId);
    if (!column) throw new Error('unknown columnId');
    const title = String(input.title || '').trim();
    if (!title) throw new Error('title required');
    const stamp = this.now();
    const card: TaskCard = {
      id: this.newId(),
      title,
      description: String(input.description || ''),
      priority: normalizePriority(input.priority),
      assignee: String(input.assignee || ''),
      labels: Array.isArray(input.labels) ? input.labels.map(String) : [],
      due: String(input.due || ''),
      ...(input.gh === undefined || input.gh === null || input.gh === '' ? {} : { gh: String(input.gh) }),
      comments: [],
      activity: [],
      createdAt: stamp,
      updatedAt: stamp,
    };
    column.cards.unshift(card);
    this.save();
    return card;
  }

  updateTask(id: string, patch: TaskPatch): TaskCard {
    const board = this.ensureLoaded();
    const found = this.findCard(id);
    if (!found) throw new Error('card not found');
    const { card } = found;

    if (patch.title !== undefined) {
      const title = String(patch.title).trim();
      if (title) card.title = title;
    }
    if (patch.description !== undefined) card.description = String(patch.description);
    if (patch.priority !== undefined) card.priority = normalizePriority(patch.priority);
    if (patch.assignee !== undefined) card.assignee = String(patch.assignee);
    if (patch.due !== undefined) card.due = String(patch.due);
    if (patch.labels !== undefined && Array.isArray(patch.labels)) card.labels = patch.labels.map(String);
    if (patch.gh !== undefined && patch.gh !== null && patch.gh !== '') card.gh = String(patch.gh);

    if (patch.columnId && patch.columnId !== found.column.id) {
      const target = board.columns.find((column) => column.id === patch.columnId);
      if (!target) throw new Error('unknown columnId');
      const stamp = this.now();
      card.activity = Array.isArray(card.activity) ? card.activity : [];
      card.activity.push({
        id: this.newId(),
        type: 'move',
        text: `从「${found.column.name}」移到「${target.name}」`,
        author: this.author,
        at: stamp,
      });
      if (card.activity.length > MAX_ACTIVITY) card.activity.splice(0, card.activity.length - MAX_ACTIVITY);
      this.appendFeedback({
        at: stamp,
        author: this.author,
        cardId: card.id,
        title: card.title,
        from: found.column.name,
        to: target.name,
      });
      found.column.cards.splice(found.index, 1);
      const position = Number.isInteger(patch.position)
        ? Math.max(0, Math.min(Number(patch.position), target.cards.length))
        : target.cards.length;
      target.cards.splice(position, 0, card);
    } else if (Number.isInteger(patch.position)) {
      const cards = found.column.cards;
      cards.splice(found.index, 1);
      const position = Math.max(0, Math.min(Number(patch.position), cards.length));
      cards.splice(position, 0, card);
    }

    card.updatedAt = this.now();
    this.save();
    return card;
  }

  deleteTask(id: string): { ok: true; id: string } {
    const found = this.findCard(id);
    if (!found) throw new Error('card not found');
    found.column.cards.splice(found.index, 1);
    this.save();
    return { ok: true, id };
  }

  addComment(cardId: string, text: string): TaskComment {
    const found = this.findCard(cardId);
    if (!found) throw new Error('card not found');
    const body = String(text || '').trim();
    if (!body) throw new Error('text required');
    if (body.length > MAX_COMMENT_CHARS) throw new Error('text too long (max 2000 chars)');
    const comment: TaskComment = { id: this.newId(), author: this.author, text: body, at: this.now() };
    if (!Array.isArray(found.card.comments)) found.card.comments = [];
    found.card.comments.push(comment);
    found.card.updatedAt = this.now();
    this.save();
    return comment;
  }

  deleteComment(cardId: string, commentId: string): { ok: true; id: string } {
    const found = this.findCard(cardId);
    if (!found) throw new Error('card not found');
    const comments = Array.isArray(found.card.comments) ? found.card.comments : [];
    const index = comments.findIndex((comment) => comment.id === commentId);
    if (index < 0) throw new Error('comment not found');
    comments.splice(index, 1);
    found.card.updatedAt = this.now();
    this.save();
    return { ok: true, id: commentId };
  }

  addColumn(name: string): TaskColumn {
    const board = this.ensureLoaded();
    const title = String(name || '').trim();
    if (!title) throw new Error('name required');
    const column: TaskColumn = { id: this.newId(), name: title, cards: [] };
    board.columns.push(column);
    this.save();
    return column;
  }

  renameColumn(id: string, name: string): TaskColumn {
    const board = this.ensureLoaded();
    const column = board.columns.find((candidate) => candidate.id === id);
    if (!column) throw new Error('column not found');
    const title = String(name || '').trim();
    if (title) column.name = title;
    this.save();
    return column;
  }

  deleteColumn(id: string): { ok: true; id: string } {
    const board = this.ensureLoaded();
    const column = board.columns.find((candidate) => candidate.id === id);
    if (!column) throw new Error('column not found');
    if (column.cards.length > 0) throw new Error('column not empty');
    board.columns = board.columns.filter((candidate) => candidate.id !== id);
    this.save();
    return { ok: true, id };
  }

  importBoard(raw: unknown): ImportResult {
    const problem = validateBoard(raw);
    if (problem) throw new Error(`invalid board: ${problem}`);
    fs.mkdirSync(this.backupDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupFile = path.join(this.backupDir, `board-${stamp}.json`);
    fs.writeFileSync(backupFile, JSON.stringify(this.ensureLoaded(), null, 2), 'utf8');
    this.board = normalizeBoard(raw, { now: this.now(), id: this.newId });
    this.save();
    const board = this.board;
    return {
      backup: path.basename(backupFile),
      columns: board.columns.length,
      cards: board.columns.reduce((sum, column) => sum + column.cards.length, 0),
    };
  }

  /** Read-only calculation of the weekly 待办池 → 本周待办 classification. */
  planWeek(options: TaskScheduleOptions = {}): TaskSchedulePlan {
    return computeSchedulePlan(this.ensureLoaded(), options);
  }

  /**
   * Re-balance 待办池 and 本周待办 against the weekly capacity.
   *
   * - 待办池 stays in FIFO claim order (oldest `createdAt` first).
   * - Unclaimed 本周待办 cards over capacity return to 待办池 (newest first).
   * - Oldest 待办池 cards fill the remaining 本周待办 slots first.
   */
  scheduleWeek(options: TaskScheduleOptions = {}): {
    plan: TaskSchedulePlan;
    movedIn: string[];
    movedOut: string[];
    changed: boolean;
  } {
    const board = this.ensureLoaded();
    const plan = computeSchedulePlan(board, options);
    const backlog = findRoleColumn(board, 'backlog');
    const todo = findRoleColumn(board, 'todo');
    const stamp = this.now();
    const movedIn: string[] = [];
    const movedOut: string[] = [];
    let changed = false;

    if (backlog && todo) {
      const ordered = backlog.cards.slice().sort(compareFifo);
      if (ordered.some((card, index) => card !== backlog.cards[index])) {
        backlog.cards = ordered;
        changed = true;
      }

      for (const id of plan.toDemote) {
        const index = todo.cards.findIndex((card) => card.id === id);
        if (index < 0) continue;
        const [card] = todo.cards.splice(index, 1);
        card.activity = Array.isArray(card.activity) ? card.activity : [];
        card.activity.push({
          id: this.newId(),
          type: 'schedule',
          text: `排期：超出本周容量（${plan.weeklyCapacity}），退回「${backlog.name}」`,
          author: this.author,
          at: stamp,
        });
        if (card.activity.length > MAX_ACTIVITY) card.activity.splice(0, card.activity.length - MAX_ACTIVITY);
        card.updatedAt = stamp;
        backlog.cards.push(card);
        backlog.cards.sort(compareFifo);
        movedOut.push(id);
        changed = true;
      }

      for (const id of plan.toSchedule) {
        const index = backlog.cards.findIndex((card) => card.id === id);
        if (index < 0) continue;
        const [card] = backlog.cards.splice(index, 1);
        const position = plan.queue.find((entry) => entry.id === id)?.position ?? index + 1;
        card.activity = Array.isArray(card.activity) ? card.activity : [];
        card.activity.push({
          id: this.newId(),
          type: 'schedule',
          text: `排期：按首次录入时间入「${todo.name}」（待办池队列 #${position}，周容量 ${plan.weeklyCapacity}）`,
          author: this.author,
          at: stamp,
        });
        if (card.activity.length > MAX_ACTIVITY) card.activity.splice(0, card.activity.length - MAX_ACTIVITY);
        card.updatedAt = stamp;
        todo.cards.push(card);
        movedIn.push(id);
        changed = true;
      }
    }

    if (changed) this.save();
    return { plan, movedIn, movedOut, changed };
  }

  exportJson(): string {
    return JSON.stringify(this.ensureLoaded(), null, 2);
  }

  feedback(limit = 50): { entries: TaskFeedbackEntry[]; total: number } {
    const entries: TaskFeedbackEntry[] = [];
    try {
      if (fs.existsSync(this.feedbackFile)) {
        for (const line of fs.readFileSync(this.feedbackFile, 'utf8').split('\n')) {
          if (!line.trim()) continue;
          try {
            entries.push(JSON.parse(line) as TaskFeedbackEntry);
          } catch {
            // skip malformed line
          }
        }
      }
    } catch {
      // unreadable feedback file behaves like an empty one
    }
    const bounded = Math.max(1, Math.min(MAX_FEEDBACK_LIMIT, Number(limit) || 50));
    return { entries: entries.slice(-bounded), total: entries.length };
  }

  private appendFeedback(entry: TaskFeedbackEntry): void {
    try {
      fs.mkdirSync(path.dirname(this.feedbackFile), { recursive: true });
      fs.appendFileSync(this.feedbackFile, JSON.stringify(entry) + '\n', 'utf8');
    } catch {
      // non-fatal: board changes still persist
    }
  }
}
