import type { TaskBoard, TaskCard, TaskColumn } from './taskBoardStore';

/**
 * 待办池 / 本周待办 scheduling model:
 * - 待办池 is the master pool and the first claim step. Cards queue FIFO by their first-entry time
 *   (`createdAt`), so the oldest card is claimed / executed first.
 * - 本周待办 is the weekly reserve. Its size is bounded by the weekly capacity:
 *   weeklyCapacity = effectiveConcurrency × weekHours ÷ averageTaskHours, where weekHours defaults
 *   to 24×7 = 168 h and averageTaskHours is the mean of finished cards' claim → execute/accept
 *   durations (falling back to `defaultTaskHours` when no history exists).
 * - effectiveConcurrency = min(teamCap, teamSize × perAgentCap); teamCap 0 means no team limit.
 */

export type TaskColumnRole = 'backlog' | 'todo' | 'doing' | 'review' | 'done';

export type TaskScheduleOptions = {
  agentConcurrency?: number;
  teamConcurrency?: number;
  defaultTaskHours?: number;
  weekHours?: number;
  now?: Date | string;
};

export const DEFAULT_SCHEDULE_OPTIONS = {
  agentConcurrency: 1,
  teamConcurrency: 4,
  defaultTaskHours: 8,
  weekHours: 168,
} as const;

export type TaskDurationStat = {
  assignee: string;
  samples: number;
  averageHours: number;
};

export type TaskSchedulePlan = {
  generatedAt: string;
  weekStart: string;
  teamSize: number;
  agentConcurrency: number;
  teamConcurrency: number;
  effectiveConcurrency: number;
  weekHours: number;
  duration: {
    samples: number;
    averageHours: number;
    source: 'history' | 'default';
    byAssignee: TaskDurationStat[];
  };
  weeklyCapacity: number;
  used: {
    doneThisWeek: number;
    review: number;
    doing: number;
    claimedTodo: number;
    unclaimedTodo: number;
  };
  freeSlots: number;
  /** Backlog cards that should move into 本周待办 now (oldest first). */
  toSchedule: string[];
  /** Unclaimed 本周待办 cards over capacity that should return to 待办池 (newest first). */
  toDemote: string[];
  /** Ordered 待办池 claim queue: oldest first. */
  queue: Array<{ id: string; title: string; createdAt: string; position: number }>;
  backlogTotal: number;
  warnings: string[];
};

const ROLE_PATTERNS: Record<TaskColumnRole, RegExp> = {
  backlog: /待办池|backlog/i,
  todo: /本周待办|to\s*do/i,
  doing: /进行中|in\s*progress|doing/i,
  review: /评审|验收|review/i,
  done: /已完成|\bdone\b/i,
};

export function findRoleColumn(board: TaskBoard, role: TaskColumnRole): TaskColumn | undefined {
  const columns = Array.isArray(board.columns) ? board.columns : [];
  const direct = columns.find((column) => column.id === role);
  if (direct) return direct;
  return columns.find((column) => ROLE_PATTERNS[role].test(String(column.name || '')));
}

export function resolveRoleColumns(board: TaskBoard): Partial<Record<TaskColumnRole, TaskColumn>> {
  const resolved: Partial<Record<TaskColumnRole, TaskColumn>> = {};
  for (const role of Object.keys(ROLE_PATTERNS) as TaskColumnRole[]) {
    const column = findRoleColumn(board, role);
    if (column) resolved[role] = column;
  }
  return resolved;
}

function parseTime(value: unknown): number | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** First time the card entered the board (`createdAt`, falling back to the earliest recorded activity). */
export function cardFirstEnteredAt(card: TaskCard): number {
  const created = parseTime(card.createdAt);
  if (created !== undefined) return created;
  let earliest = Number.POSITIVE_INFINITY;
  for (const entry of card.activity || []) {
    const at = parseTime(entry.at);
    if (at !== undefined) earliest = Math.min(earliest, at);
  }
  if (Number.isFinite(earliest)) return earliest;
  return parseTime(card.updatedAt) ?? 0;
}

/** 待办池 claim order: oldest first, stable by id on equal timestamps. */
export function compareFifo(a: TaskCard, b: TaskCard): number {
  const diff = cardFirstEnteredAt(a) - cardFirstEnteredAt(b);
  if (diff !== 0) return diff;
  return String(a.id).localeCompare(String(b.id));
}

function sanitizeNumber(value: unknown, fallback: number, minimum: number): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < minimum) return fallback;
  return num;
}

/** Monday 00:00 local time of the week containing `now`. */
export function startOfWeek(now: Date): number {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const offset = (start.getDay() + 6) % 7;
  start.setDate(start.getDate() - offset);
  return start.getTime();
}

const ACTIVITY_START = new Set(['claim', 'delegate']);
const ACTIVITY_END = new Set(['execute', 'accept']);
const MAX_PLAUSIBLE_HOURS = 24 * 30;

function activityBounds(card: TaskCard): { start?: number; end?: number } {
  let start: number | undefined;
  let end: number | undefined;
  for (const entry of card.activity || []) {
    const at = parseTime(entry.at);
    if (at === undefined) continue;
    if (ACTIVITY_START.has(String(entry.type))) {
      start = start === undefined ? at : Math.min(start, at);
    }
    if (ACTIVITY_END.has(String(entry.type))) {
      end = end === undefined ? at : Math.max(end, at);
    }
  }
  return { start, end };
}

/** Hours from claim/delegate to execute/accept; `undefined` while the card has no finish evidence. */
export function measureTaskHours(card: TaskCard, role?: TaskColumnRole): number | undefined {
  const bounds = activityBounds(card);
  const start = bounds.start ?? (bounds.end !== undefined ? cardFirstEnteredAt(card) : undefined);
  let end = bounds.end;
  if (end === undefined && (role === 'done' || role === 'review')) end = parseTime(card.updatedAt);
  if (start === undefined || end === undefined) return undefined;
  const hours = (end - start) / 3600000;
  if (!Number.isFinite(hours) || hours <= 0 || hours > MAX_PLAUSIBLE_HOURS) return undefined;
  return hours;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function resolveNow(value: Date | string | undefined): Date {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value;
  const parsed = parseTime(value);
  return parsed !== undefined ? new Date(parsed) : new Date();
}

export function computeSchedulePlan(board: TaskBoard, options: TaskScheduleOptions = {}): TaskSchedulePlan {
  const now = resolveNow(options.now);
  const agentConcurrency = Math.max(1, Math.floor(sanitizeNumber(options.agentConcurrency, DEFAULT_SCHEDULE_OPTIONS.agentConcurrency, 1)));
  const teamConcurrency = Math.floor(sanitizeNumber(options.teamConcurrency, DEFAULT_SCHEDULE_OPTIONS.teamConcurrency, 0));
  const defaultTaskHours = sanitizeNumber(options.defaultTaskHours, DEFAULT_SCHEDULE_OPTIONS.defaultTaskHours, 0.001);
  const weekHours = sanitizeNumber(options.weekHours, DEFAULT_SCHEDULE_OPTIONS.weekHours, 0.001);

  const columns = resolveRoleColumns(board);
  const backlogCards = columns.backlog?.cards ?? [];
  const todoCards = columns.todo?.cards ?? [];
  const doingCards = columns.doing?.cards ?? [];
  const reviewCards = columns.review?.cards ?? [];
  const doneCards = columns.done?.cards ?? [];

  const rosterNames = (board.roster || []).map((name) => String(name || '').trim()).filter(Boolean);
  const assigneeNames = new Set<string>();
  for (const column of board.columns || []) {
    for (const card of column.cards || []) {
      const assignee = String(card.assignee || '').trim();
      if (assignee) assigneeNames.add(assignee);
    }
  }
  const teamSize = Math.max(1, rosterNames.length || assigneeNames.size || 1);

  const teamCap = teamConcurrency > 0 ? teamConcurrency : 0;
  const derived = teamSize * agentConcurrency;
  const effectiveConcurrency = Math.max(1, teamCap > 0 ? Math.min(teamCap, derived) : derived);

  const durationSamples: Array<{ assignee: string; hours: number }> = [];
  const roles = Object.entries(columns) as Array<[TaskColumnRole, TaskColumn]>;
  for (const [role, column] of roles) {
    for (const card of column.cards || []) {
      const hours = measureTaskHours(card, role);
      if (hours === undefined) continue;
      durationSamples.push({ assignee: String(card.assignee || '').trim(), hours });
    }
  }
  const averageHours =
    durationSamples.length > 0
      ? round2(durationSamples.reduce((sum, sample) => sum + sample.hours, 0) / durationSamples.length)
      : round2(defaultTaskHours);
  const byAssigneeSamples = new Map<string, number[]>();
  for (const sample of durationSamples) {
    if (!sample.assignee) continue;
    const list = byAssigneeSamples.get(sample.assignee) ?? [];
    list.push(sample.hours);
    byAssigneeSamples.set(sample.assignee, list);
  }
  const byAssignee: TaskDurationStat[] = Array.from(byAssigneeSamples.entries())
    .map(([assignee, hours]) => ({
      assignee,
      samples: hours.length,
      averageHours: round2(hours.reduce((sum, value) => sum + value, 0) / hours.length),
    }))
    .sort((a, b) => b.samples - a.samples || a.assignee.localeCompare(b.assignee));

  const weeklyCapacity = Math.max(0, Math.floor((effectiveConcurrency * weekHours) / averageHours));

  const weekStart = startOfWeek(now);
  const nowMs = now.getTime();
  let doneThisWeek = 0;
  for (const card of doneCards) {
    const bounds = activityBounds(card);
    const finishedAt = bounds.end ?? parseTime(card.updatedAt);
    if (finishedAt !== undefined && finishedAt >= weekStart && finishedAt <= nowMs) doneThisWeek += 1;
  }
  const claimedTodo = todoCards.filter((card) => String(card.assignee || '').trim()).length;
  const unclaimedTodo = todoCards.length - claimedTodo;
  const committed = doneThisWeek + reviewCards.length + doingCards.length + claimedTodo;
  const freeSlots = Math.max(0, weeklyCapacity - committed);

  const unclaimedNewestFirst = todoCards
    .filter((card) => !String(card.assignee || '').trim())
    .slice()
    .sort((a, b) => cardFirstEnteredAt(b) - cardFirstEnteredAt(a) || String(b.id).localeCompare(String(a.id)));
  const excess = Math.max(0, unclaimedTodo - freeSlots);
  const toDemote = unclaimedNewestFirst.slice(0, excess).map((card) => card.id);
  const slotsForBacklog = Math.max(0, freeSlots - (unclaimedTodo - excess));

  const fifoBacklog = backlogCards.slice().sort(compareFifo);
  const toSchedule = fifoBacklog.slice(0, slotsForBacklog).map((card) => card.id);
  const queue = fifoBacklog.map((card, index) => {
    const entered = cardFirstEnteredAt(card);
    return {
      id: card.id,
      title: card.title,
      createdAt: parseTime(card.createdAt) !== undefined ? card.createdAt : new Date(entered).toISOString(),
      position: index + 1,
    };
  });

  const warnings: string[] = [];
  if (durationSamples.length === 0) {
    warnings.push(`暂无历史任务时长，按默认单任务 ${round2(defaultTaskHours)}h 估算周容量。`);
  }
  if (weeklyCapacity === 0) {
    warnings.push('周容量计算为 0：并发上限或每周工时过小，或平均任务时长过长；待办池卡片暂不排入本周待办。');
  }

  return {
    generatedAt: now.toISOString(),
    weekStart: new Date(weekStart).toISOString(),
    teamSize,
    agentConcurrency,
    teamConcurrency: teamCap,
    effectiveConcurrency,
    weekHours,
    duration: {
      samples: durationSamples.length,
      averageHours,
      source: durationSamples.length > 0 ? 'history' : 'default',
      byAssignee,
    },
    weeklyCapacity,
    used: {
      doneThisWeek,
      review: reviewCards.length,
      doing: doingCards.length,
      claimedTodo,
      unclaimedTodo,
    },
    freeSlots,
    toSchedule,
    toDemote,
    queue,
    backlogTotal: backlogCards.length,
    warnings,
  };
}
