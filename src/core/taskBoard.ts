import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  TaskBoardAssignee,
  TaskBoardCard,
  TaskBoardColumn,
  TaskBoardFeedItem,
  TaskBoardFeedback,
  TaskBoardSnapshot,
} from '../types';

const DONE_COLUMN_IDS = new Set(['done', 'complete', 'completed', 'closed']);
const DONE_COLUMN_NAME = /(^|\s)(done|completed?|closed)(\s|$)|完成|已结束|结束/i;
const PRIORITY_ORDER = ['P0', 'P1', 'P2', 'P3'];
const FEED_LIMIT = 40;
const FEEDBACK_LIMIT = 50;
const DUE_SOON_DAYS = 7;

type RawCard = {
  id?: unknown;
  title?: unknown;
  description?: unknown;
  priority?: unknown;
  assignee?: unknown;
  labels?: unknown;
  due?: unknown;
  gh?: unknown;
  comments?: unknown;
  activity?: unknown;
  updatedAt?: unknown;
};

type RawColumn = { id?: unknown; name?: unknown; cards?: unknown };
type RawBoard = { title?: unknown; updatedAt?: unknown; roster?: unknown; columns?: unknown };

function text(value: unknown): string {
  return value === null || value === undefined ? '' : String(value).trim();
}

function localDateString(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function dayDiff(due: string, today: string): number | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(due.trim());
  if (!match) return undefined;
  const dueMs = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const todayMs = Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1, Number(today.slice(8, 10)));
  return Math.round((dueMs - todayMs) / 86400000);
}

function dueState(due: string, today: string): TaskBoardCard['dueState'] {
  const diff = dayDiff(due, today);
  if (diff === undefined) return 'none';
  if (diff < 0) return 'overdue';
  if (diff === 0) return 'today';
  if (diff <= DUE_SOON_DAYS) return 'soon';
  return 'later';
}

function isDoneColumn(id: string, name: string): boolean {
  return DONE_COLUMN_IDS.has(id.toLowerCase()) || DONE_COLUMN_NAME.test(name);
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function readFeedback(feedbackPath: string): { entries: TaskBoardFeedback[]; total: number } {
  if (!fs.existsSync(feedbackPath)) return { entries: [], total: 0 };
  try {
    const lines = fs
      .readFileSync(feedbackPath, 'utf8')
      .replace(/^\uFEFF/, '')
      .split(/\r?\n/)
      .filter((line) => line.trim());
    const entries: TaskBoardFeedback[] = [];
    for (const line of lines) {
      try {
        const raw = JSON.parse(line) as Record<string, unknown>;
        entries.push({
          at: text(raw.at),
          author: text(raw.author),
          cardId: text(raw.cardId),
          title: text(raw.title),
          from: text(raw.from),
          to: text(raw.to),
        });
      } catch {
        // a partial trailing line after a crash is skipped
      }
    }
    return { entries: entries.slice(-FEEDBACK_LIMIT), total: entries.length };
  } catch {
    return { entries: [], total: 0 };
  }
}

type BoardLocation = { boardPath: string; feedbackPath: string };

/**
 * Find `board.json` + `team-feedback.jsonl`. `input` may point at the dashboard repo, its `data`
 * folder or `board.json` itself. Without input, TTD_* environment variables and
 * `team-task-dashboard` folders beside the configured project roots are tried.
 */
export function resolveTaskBoardLocation(
  input: string | undefined,
  projectRoots: string[] = [],
  env: NodeJS.ProcessEnv = process.env,
): BoardLocation | undefined {
  const raw: string[] = [];
  const push = (value: string | undefined) => {
    const trimmed = (value || '').trim();
    if (trimmed && !raw.includes(trimmed)) raw.push(trimmed);
  };
  push(input);
  if (!(input || '').trim()) {
    push(env.TTD_BOARD_PATH);
    push(env.TTD_DATA_DIR);
    const drives = new Set<string>();
    for (const value of [process.cwd(), os.homedir(), ...projectRoots]) {
      const match = /^([A-Za-z]):[\\/]/.exec(value || '');
      if (match) drives.add(`${match[1].toUpperCase()}:\\`);
    }
    for (const drive of drives) {
      push(path.join(drive, 'repos', 'team-task-dashboard'));
      push(path.join(drive, 'GitHub', 'team-task-dashboard'));
    }
    push(path.join(os.homedir(), 'repos', 'team-task-dashboard'));
    push(path.join(os.homedir(), 'projects', 'team-task-dashboard'));
    push(path.join(os.homedir(), 'source', 'repos', 'team-task-dashboard'));
    for (const root of projectRoots) {
      if (!root) continue;
      const base = path.basename(root).toLowerCase();
      if (base === 'team-task-dashboard') push(root);
      push(path.join(root, 'team-task-dashboard'));
      push(path.join(path.dirname(root), 'team-task-dashboard'));
    }
  }

  for (const candidate of raw) {
    let dataDir: string | undefined;
    let boardPath: string | undefined;
    try {
      const stat = fs.statSync(candidate);
      if (stat.isFile()) {
        boardPath = candidate;
        dataDir = path.dirname(candidate);
      } else if (stat.isDirectory()) {
        const direct = path.join(candidate, 'board.json');
        const nested = path.join(candidate, 'data', 'board.json');
        if (fs.existsSync(direct)) boardPath = direct;
        else if (fs.existsSync(nested)) boardPath = nested;
        dataDir = boardPath ? path.dirname(boardPath) : undefined;
      }
    } catch {
      // candidate does not exist; keep looking
    }
    if (boardPath && dataDir) return { boardPath, feedbackPath: path.join(dataDir, 'team-feedback.jsonl') };
  }
  return undefined;
}

/** Read-only snapshot of the Team Task Dashboard board. Missing or unreadable data degrades to a warning. */
export function collectTaskBoard(options: {
  input?: string;
  projectRoots?: string[];
  env?: NodeJS.ProcessEnv;
  now?: Date;
}): TaskBoardSnapshot {
  const warnings: string[] = [];
  const now = options.now ?? new Date();
  const today = localDateString(now);
  const location = resolveTaskBoardLocation(options.input, options.projectRoots ?? [], options.env);
  const configured = Boolean((options.input || '').trim());
  const empty: TaskBoardSnapshot = {
    available: false,
    path: location?.boardPath ?? '',
    title: '',
    updatedAt: '',
    roster: [],
    columns: [],
    cards: [],
    counts: { cards: 0, open: 0, done: 0, overdue: 0, dueToday: 0, unassigned: 0, comments: 0, feedback: 0 },
    priorities: {},
    labels: [],
    assignees: [],
    dueBuckets: { overdue: [], today: [], soon: [] },
    feedback: [],
    feedbackTotal: 0,
    feed: [],
    warnings,
  };

  if (!location) {
    if (configured) {
      warnings.push(
        `未找到团队任务看板数据：${options.input}（应为 team-task-dashboard 仓库、data 目录或 board.json）`,
      );
    }
    return empty;
  }
  if (!fs.existsSync(location.boardPath)) {
    warnings.push(`任务看板文件不存在：${location.boardPath}`);
    return empty;
  }

  let raw: RawBoard;
  try {
    raw = JSON.parse(fs.readFileSync(location.boardPath, 'utf8').replace(/^\uFEFF/, '')) as RawBoard;
  } catch (error) {
    warnings.push(`无法读取任务看板：${(error as Error).message}`);
    return empty;
  }
  if (!raw || !Array.isArray(raw.columns)) {
    warnings.push('任务看板格式无效：缺少 columns[]');
    return empty;
  }

  const cards: TaskBoardCard[] = [];
  const columns: TaskBoardColumn[] = [];
  const feed: TaskBoardFeedItem[] = [];
  let commentsTotal = 0;
  for (const rawColumn of raw.columns as RawColumn[]) {
    if (!rawColumn || typeof rawColumn !== 'object') continue;
    const columnId = text(rawColumn.id);
    const columnName = text(rawColumn.name) || columnId;
    const done = isDoneColumn(columnId, columnName);
    const columnCards: TaskBoardCard[] = [];
    for (const rawCard of asArray(rawColumn.cards) as RawCard[]) {
      if (!rawCard || typeof rawCard !== 'object') continue;
      const id = text(rawCard.id);
      const title = text(rawCard.title);
      if (!id || !title) continue;
      const due = text(rawCard.due);
      const comments = asArray(rawCard.comments) as Array<Record<string, unknown>>;
      const activity = asArray(rawCard.activity) as Array<Record<string, unknown>>;
      const priority = text(rawCard.priority) || 'P2';
      const card: TaskBoardCard = {
        id,
        title,
        description: text(rawCard.description),
        priority,
        assignee: text(rawCard.assignee),
        labels: asArray(rawCard.labels).map((label) => text(label)).filter(Boolean),
        due,
        gh: text(rawCard.gh) || undefined,
        columnId,
        columnName,
        done,
        commentCount: comments.length,
        activityCount: activity.length,
        updatedAt: text(rawCard.updatedAt),
        dueState: dueState(due, today),
        lastMove: [...activity].reverse().map((item) => text(item.text)).find((value) => value) || undefined,
      };
      columnCards.push(card);
      cards.push(card);
      commentsTotal += comments.length;
      for (const comment of comments) {
        feed.push({
          id: `${id}:c:${text(comment.id)}`,
          cardId: id,
          cardTitle: title,
          columnName,
          type: 'comment',
          text: text(comment.text),
          author: text(comment.author) || '匿名',
          at: text(comment.at),
        });
      }
      for (const item of activity) {
        feed.push({
          id: `${id}:a:${text(item.id)}`,
          cardId: id,
          cardTitle: title,
          columnName,
          type: text(item.type) || 'note',
          text: text(item.text),
          author: text(item.author) || '匿名',
          at: text(item.at),
        });
      }
    }
    columns.push({ id: columnId, name: columnName, done, cards: columnCards });
  }

  feed.sort((a, b) => b.at.localeCompare(a.at));

  const priorities: Record<string, number> = {};
  const labelCounts = new Map<string, number>();
  const assigneeRows = new Map<string, { total: number; open: number; done: number; overdue: number }>();
  const dueBuckets: TaskBoardSnapshot['dueBuckets'] = { overdue: [], today: [], soon: [] };
  let open = 0;
  let doneCount = 0;
  let unassigned = 0;
  for (const card of cards) {
    priorities[card.priority] = (priorities[card.priority] ?? 0) + 1;
    for (const label of card.labels) labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1);
    if (card.done) doneCount += 1;
    else open += 1;
    if (!card.assignee) unassigned += 1;
    else {
      const row = assigneeRows.get(card.assignee) ?? { total: 0, open: 0, done: 0, overdue: 0 };
      row.total += 1;
      if (card.done) row.done += 1;
      else row.open += 1;
      if (!card.done && card.dueState === 'overdue') row.overdue += 1;
      assigneeRows.set(card.assignee, row);
    }
    if (!card.done) {
      if (card.dueState === 'overdue') dueBuckets.overdue.push(card);
      else if (card.dueState === 'today') dueBuckets.today.push(card);
      else if (card.dueState === 'soon') dueBuckets.soon.push(card);
    }
  }
  const sortedPriorityMap: Record<string, number> = {};
  for (const key of [...PRIORITY_ORDER, ...Object.keys(priorities).filter((key) => !PRIORITY_ORDER.includes(key)).sort()]) {
    if (priorities[key]) sortedPriorityMap[key] = priorities[key];
  }

  const assignees: TaskBoardAssignee[] = Array.from(assigneeRows.entries())
    .map(([assignee, row]) => ({ assignee, ...row }))
    .sort((a, b) => b.total - a.total || b.overdue - a.overdue || a.assignee.localeCompare(b.assignee));
  const labels = Array.from(labelCounts.entries())
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

  const feedback = readFeedback(location.feedbackPath);

  return {
    available: true,
    path: location.boardPath,
    title: text(raw.title) || '团队任务看板',
    updatedAt: text(raw.updatedAt),
    roster: asArray(raw.roster).map((name) => text(name)).filter(Boolean),
    columns,
    cards,
    counts: {
      cards: cards.length,
      open,
      done: doneCount,
      overdue: dueBuckets.overdue.length,
      dueToday: dueBuckets.today.length,
      unassigned,
      comments: commentsTotal,
      feedback: feedback.total,
    },
    priorities: sortedPriorityMap,
    labels,
    assignees,
    dueBuckets,
    feedback: feedback.entries,
    feedbackTotal: feedback.total,
    feed: feed.slice(0, FEED_LIMIT),
    warnings,
  };
}

/** Normalise an assignee / roster display name for matching against agent profiles. */
export function assigneeKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

const ASSIGNEE_ALIASES: Record<string, string> = {
  'freecad cooling designer': 'freecad-cad-designer',
};

export { ASSIGNEE_ALIASES };
