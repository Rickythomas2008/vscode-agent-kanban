import * as fs from 'fs';
import * as path from 'path';
import { RunRecord, TaskBoardSnapshot, TeamAgentRow, TeamAssets, TeamGroup, TeamPending, TeamSession, TeamSlot, TeamSnapshot, TeamTicket } from '../types';
import { ASSIGNEE_ALIASES, assigneeKey, collectTaskBoard } from './taskBoard';

type SqliteDb = {
  prepare(sql: string): { all(): Array<Record<string, unknown>> };
  close(): void;
};

type SqliteModule = {
  DatabaseSync: new (
    path: string,
    options?: { readOnly?: boolean },
  ) => SqliteDb;
};

const REGULAR_SLOTS = 3;
const RESERVED_SLOTS = 1;
const MIN_SAMPLE = 10;

function loadSqlite(): SqliteModule | undefined {
  try {
    return require('node:sqlite') as SqliteModule;
  } catch {
    return undefined;
  }
}

function str(value: unknown): string {
  return value === null || value === undefined ? '' : String(value);
}

type AssignmentRow = { id: string; ticket_id: string; executor: string; state: string; delivery: string; slot: number | null; created_at: string };
type ReportRow = { id: string; ticket_id: string; state: string; body: string; human_action: string; created_at: string };
type TicketRow = { id: string; title: string; lifecycle: string; created_at: string; updated_at: string };

function derivePhase(
  ticket: TicketRow,
  assignment: AssignmentRow | undefined,
  report: ReportRow | undefined,
  replied: boolean,
): string {
  if (ticket.lifecycle === 'ended') return 'ended';
  if (assignment && assignment.delivery === 'failed') return 'human/delivery-failed';
  if (report && report.human_action && !replied) return 'human/awaiting-answer';
  if (report && report.state === 'ready') return 'human/awaiting-review';
  if (report && (report.state === 'blocked' || report.state === 'failed') && !replied) return 'human/blocked-or-failed';
  if (!assignment || assignment.state === 'pending') return 'working/queued';
  if (report && report.state === 'waiting') return 'idle';
  return 'working';
}

function readGraph(memoryRoot: string, warnings: string[]): TeamSnapshot['graph'] {
  const graphPath = path.join(memoryRoot, 'graph', 'graph.json');
  if (!fs.existsSync(graphPath)) {
    warnings.push(`未找到团队记忆图谱：${graphPath}`);
    return undefined;
  }
  try {
    const data = JSON.parse(fs.readFileSync(graphPath, 'utf8')) as {
      nodes?: Array<{ attributes?: Record<string, unknown> }>;
      links?: Array<{ relation?: string }>;
    };
    const nodes = data.nodes ?? [];
    const links = data.links ?? [];
    const rel = (name: string): number => links.filter((edge) => edge.relation === name).length;
    return {
      nodes: nodes.length,
      edges: links.length,
      atoms: nodes.filter((node) => node.attributes?.layer === 'L1').length,
      runs: nodes.filter((node) => node.attributes?.type === 'run').length,
      tools: nodes.filter((node) => node.attributes?.type === 'tool').length,
      supersedes: rel('supersedes'),
      conflict: rel('conflict'),
      derivedFrom: rel('derived_from'),
    };
  } catch (error) {
    warnings.push(`无法读取团队图谱：${(error as Error).message}`);
    return undefined;
  }
}

type RegistrySummary = { total: number; byType: Record<string, number> };

function readRegistry(memoryRoot: string): RegistrySummary | undefined {
  const registry = path.join(memoryRoot, 'assets', 'registry.md');
  if (!fs.existsSync(registry)) return undefined;
  try {
    const lines = fs.readFileSync(registry, 'utf8').split(/\r?\n/).filter((line) => line.trim().startsWith('|'));
    const byType: Record<string, number> = {};
    let total = 0;
    for (const line of lines) {
      const cells = line.split('|').slice(1, -1).map((cell) => cell.trim());
      const name = cells[0] ?? '';
      const type = cells[1] ?? '';
      if (!name || !type) continue;
      if (/^[:\-\s]+$/.test(type) || /^(类型|type)$/i.test(type)) continue;
      total += 1;
      const key = type.toLowerCase();
      byType[key] = (byType[key] ?? 0) + 1;
    }
    return { total, byType };
  } catch {
    return undefined;
  }
}

type RosterInfo = { name: string; domains: string[]; skills: string[]; status: string };

function parseList(raw: string): string[] {
  return raw
    .replace(/^\[/, '')
    .replace(/\]$/, '')
    .split(',')
    .map((item) => item.trim().replace(/^['"]|['"]$/g, ''))
    .filter(Boolean);
}

function parseProfile(text: string): RosterInfo | undefined {
  if (!text.startsWith('---')) return undefined;
  const end = text.indexOf('\n---', 3);
  if (end < 0) return undefined;
  const fields = new Map<string, string>();
  for (const line of text.slice(3, end).split(/\r?\n/)) {
    const match = /^([A-Za-z0-9_]+):\s*(.*)$/.exec(line.trim());
    if (match) fields.set(match[1], match[2].trim());
  }
  const name = fields.get('name');
  if (!name) return undefined;
  return {
    name,
    domains: parseList(fields.get('domains') ?? ''),
    skills: parseList(fields.get('skills') ?? ''),
    status: fields.get('status') ?? '',
  };
}

function readAgentProfiles(memoryRoot: string): Map<string, RosterInfo> {
  const out = new Map<string, RosterInfo>();
  const agentsDir = path.join(memoryRoot, 'agents');
  if (!fs.existsSync(agentsDir)) return out;
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(agentsDir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name === '_template') continue;
    const profilePath = path.join(agentsDir, entry.name, 'profile.md');
    if (!fs.existsSync(profilePath)) continue;
    try {
      const info = parseProfile(fs.readFileSync(profilePath, 'utf8'));
      if (info) out.set(entry.name, info);
    } catch {
      // unreadable profile: the agent still appears through its runs and tickets
    }
  }
  return out;
}

function readCatalogKinds(memoryRoot: string): Map<string, string> {
  const out = new Map<string, string>();
  const catalogPath = path.join(memoryRoot, '_tools', 'agent_catalog.py');
  if (!fs.existsSync(catalogPath)) return out;
  try {
    const text = fs.readFileSync(catalogPath, 'utf8');
    const pattern = /Agent\(\s*"([a-z0-9-]+)"\s*,\s*"([^"]+)"\s*,\s*"([^"]+)"/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) out.set(match[1], match[3]);
  } catch {
    // catalog is optional; kind falls back to the domain
  }
  return out;
}

function countFiles(dir: string, suffix: string): number {
  if (!fs.existsSync(dir)) return 0;
  let count = 0;
  const stack = [dir];
  while (stack.length > 0) {
    const current = stack.pop() as string;
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile() && entry.name.endsWith(suffix)) count += 1;
    }
  }
  return count;
}

function countToolCards(memoryRoot: string): number {
  const agentsDir = path.join(memoryRoot, 'agents');
  if (!fs.existsSync(agentsDir)) return 0;
  let count = 0;
  try {
    for (const agent of fs.readdirSync(agentsDir, { withFileTypes: true })) {
      if (!agent.isDirectory()) continue;
      count += countFiles(path.join(agentsDir, agent.name, 'tools'), '.md');
    }
  } catch {
    return count;
  }
  return count;
}

/**
 * Team grouping follows the same domain channels the agents are configured with
 * (`domains` in memory/agents/<slug>/profile.md): router/orchestration, software delivery,
 * data & evidence, reports, engineering simulation and specialist tasks.
 */
const TEAM_GROUP_DEFS: Array<{ id: string; title: string; description: string; domains: string[] }> = [
  { id: 'coordination', title: '调度与编排', description: 'router / 派发、台账与记忆巡检', domains: ['orchestration'] },
  { id: 'software', title: '软件产品交付', description: '产品 → 设计 → 研发 → 质量 → 运维 → 文档', domains: ['software'] },
  { id: 'data-evidence', title: '数据与佐证', description: '数据库、文献检索、数据归类与申报佐证', domains: ['database', 'literature', 'declaration'] },
  { id: 'report-deck', title: '报告与演示', description: '科技报告编辑、图件高清化与演示文稿', domains: ['report', 'ppt'] },
  { id: 'engineering', title: '工程设计与仿真', description: 'CAD 制图、相图/凝固与 CFD 传热仿真', domains: ['freecad', 'phase-diagram', 'cfd'] },
  { id: 'specialists', title: '专项分析', description: '专利撰写、视频解析与交付物逆向', domains: ['patent', 'video', 'rea'] },
];
const UNGROUPED_DEF = { id: 'ungrouped', title: '未登记成员', description: '有工单或收工记录，但缺少 profile 或 domain 不在以上分组', domains: [] };

function buildGroups(agents: TeamAgentRow[]): TeamGroup[] {
  const buckets = new Map<string, { def: (typeof TEAM_GROUP_DEFS)[number]; rows: TeamAgentRow[] }>();
  for (const agent of agents) {
    const def = TEAM_GROUP_DEFS.find((group) => group.domains.some((domain) => agent.domains.includes(domain))) ?? UNGROUPED_DEF;
    if (!buckets.has(def.id)) buckets.set(def.id, { def, rows: [] });
    (buckets.get(def.id) as { rows: TeamAgentRow[] }).rows.push(agent);
  }
  return [...TEAM_GROUP_DEFS, UNGROUPED_DEF]
    .filter((def) => buckets.has(def.id))
    .map((def) => {
      const rows = (buckets.get(def.id) as { rows: TeamAgentRow[] }).rows
        .slice()
        .sort((a, b) => {
          const attention = (row: TeamAgentRow) => row.open + row.review + row.blocked + row.failed;
          return attention(b) - attention(a) || b.totalRuns - a.totalRuns || a.name.localeCompare(b.name);
        });
      return {
        id: def.id,
        title: def.title,
        description: def.description,
        domains: def.domains,
        agents: rows,
        counts: {
          agents: rows.length,
          open: rows.reduce((n, row) => n + row.open, 0),
          review: rows.reduce((n, row) => n + row.review, 0),
          blocked: rows.reduce((n, row) => n + row.blocked, 0),
          failed: rows.reduce((n, row) => n + row.failed, 0),
          runs: rows.reduce((n, row) => n + row.totalRuns, 0),
          boardOpen: rows.reduce((n, row) => n + row.boardOpen, 0),
          boardOverdue: rows.reduce((n, row) => n + row.boardOverdue, 0),
        },
      };
    });
}

function buildAgentRows(
  memoryRoot: string,
  tickets: TeamTicket[],
  recentRuns: RunRecord[],
  taskBoard: TaskBoardSnapshot,
): { agents: TeamAgentRow[]; groups: TeamGroup[]; skills: number } {
  const profiles = readAgentProfiles(memoryRoot);
  const kinds = readCatalogKinds(memoryRoot);
  const rows = new Map<string, TeamAgentRow>();
  const ensure = (slug: string): TeamAgentRow => {
    const existing = rows.get(slug);
    if (existing) return existing;
    const info = profiles.get(slug);
    const domains = info?.domains ?? [];
    const row: TeamAgentRow = {
      agent: slug,
      name: info?.name || slug,
      kind: kinds.get(slug) || (domains.includes('orchestration') ? 'orchestrator' : 'subagent'),
      domains,
      skills: info?.skills ?? [],
      status: info?.status ?? '',
      open: 0,
      blocked: 0,
      failed: 0,
      review: 0,
      totalRuns: 0,
      boardCards: 0,
      boardOpen: 0,
      boardOverdue: 0,
      recent: [],
    };
    rows.set(slug, row);
    return row;
  };

  for (const slug of profiles.keys()) ensure(slug);
  for (const ticket of tickets) {
    if (!ticket.executor) continue;
    const row = ensure(ticket.executor);
    if (ticket.lifecycle !== 'ended') row.open += 1;
    if (ticket.phase === 'human/blocked-or-failed') row.blocked += 1;
    if (ticket.reportState === 'failed') row.failed += 1;
    if (ticket.phase === 'human/awaiting-review') row.review += 1;
  }
  const skillSet = new Set<string>();
  for (const row of rows.values()) for (const skill of row.skills) skillSet.add(skill);
  for (const run of recentRuns) {
    if (!run.agent || /^<.*>$/.test(run.agent)) continue;
    const row = ensure(run.agent);
    row.totalRuns += 1;
    if (row.recent.length < 3) row.recent.push(run);
  }

  const byKey = new Map<string, string>();
  for (const row of rows.values()) {
    byKey.set(assigneeKey(row.name), row.agent);
    byKey.set(assigneeKey(row.agent), row.agent);
  }
  for (const [alias, slug] of Object.entries(ASSIGNEE_ALIASES)) {
    if (rows.has(slug)) byKey.set(assigneeKey(alias), slug);
  }
  for (const entry of taskBoard.assignees) {
    const slug = byKey.get(assigneeKey(entry.assignee));
    if (!slug) continue;
    entry.agent = slug;
    const row = rows.get(slug);
    if (!row) continue;
    row.boardCards += entry.total;
    row.boardOpen += entry.open;
    row.boardOverdue += entry.overdue;
  }

  const agents = Array.from(rows.values()).sort((a, b) => b.open - a.open || a.agent.localeCompare(b.agent));
  return { agents, groups: buildGroups(agents), skills: skillSet.size };
}

function readRecentRuns(memoryRoot: string): RunRecord[] {
  const agentsDir = path.join(memoryRoot, 'agents');
  if (!fs.existsSync(agentsDir)) return [];
  const runs: RunRecord[] = [];
  for (const agent of fs.readdirSync(agentsDir, { withFileTypes: true })) {
    if (!agent.isDirectory() || agent.name === '_template') continue;
    const runsDir = path.join(agentsDir, agent.name, 'runs');
    if (!fs.existsSync(runsDir)) continue;
    for (const runDir of fs.readdirSync(runsDir, { withFileTypes: true })) {
      if (!runDir.isDirectory()) continue;
      const manifest = path.join(runsDir, runDir.name, 'run.json');
      if (!fs.existsSync(manifest)) continue;
      try {
        const data = JSON.parse(fs.readFileSync(manifest, 'utf8')) as Record<string, unknown>;
        runs.push({
          agent: str(data.agent) || agent.name,
          task: str(data.task),
          slug: str(data.slug),
          outcome: str(data.outcome),
          closedAt: str(data.created),
          summary: str(data.summary),
        });
      } catch {
        // unreadable manifest: skip rather than failing the whole dashboard
      }
    }
  }
  runs.sort((a, b) => b.closedAt.localeCompare(a.closedAt));
  return runs;
}

/** Read-only team state from the ticket DB, memory graph and closeout runs. Never throws. */
export function collectTeam(
  memoryRoot: string,
  runningSessions: TeamSession[] = [],
  options: { taskBoardPath?: string; projectRoots?: string[] } = {},
): TeamSnapshot {
  const now = new Date().toISOString();
  const warnings: string[] = [];
  const sessions = runningSessions
    .slice()
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const taskBoard = collectTaskBoard({
    input: options.taskBoardPath,
    projectRoots: options.projectRoots ?? [],
  });
  const dbPath = path.join(memoryRoot, 'tickets', 'tickets.db');
  const recentRuns = readRecentRuns(memoryRoot);
  const graph = readGraph(memoryRoot, warnings);
  const registry = readRegistry(memoryRoot);
  const initial = buildAgentRows(memoryRoot, [], recentRuns, taskBoard);
  const assets: TeamAssets = {
    l0: countFiles(path.join(memoryRoot, 'l0'), '.md'),
    l1: countFiles(path.join(memoryRoot, 'l1', 'atoms'), '.md') || (graph?.atoms ?? 0),
    l2: countFiles(path.join(memoryRoot, 'l2', 'scenarios'), '.md'),
    skills: initial.skills,
    tools: graph?.tools ?? countToolCards(memoryRoot),
    runs: recentRuns.length,
    registry: registry?.total ?? 0,
    registryByType: registry?.byType ?? {},
  };

  const base: TeamSnapshot = {
    available: false,
    dbPath,
    generatedAt: now,
    tickets: [],
    counts: {},
    slots: { regular: REGULAR_SLOTS, reserved: RESERVED_SLOTS, busy: [], free: [1, 2, 3] },
    pending: [],
    agents: initial.agents,
    runningSessions: sessions,
    groups: initial.groups,
    taskBoard,
    assets,
    recentRuns: recentRuns.slice(0, 20),
    graph,
    registryAssets: registry?.total,
    metrics: { finishedTickets: 0, interruptionsPerFinishedTask: null, sampleSufficient: false, minSample: MIN_SAMPLE },
    warnings,
  };

  const sqlite = loadSqlite();
  if (!sqlite) {
    warnings.push('当前运行时没有 node:sqlite，无法读取 tickets.db');
    return base;
  }
  if (!fs.existsSync(dbPath)) {
    warnings.push(`未找到工单库：${dbPath}`);
    return base;
  }

  let db: SqliteDb | undefined;
  try {
    db = new sqlite.DatabaseSync(dbPath, { readOnly: true });
    const tickets = db.prepare('select id, title, lifecycle, created_at, updated_at from tickets order by created_at desc').all() as unknown as TicketRow[];
    const assignments = db.prepare('select id, ticket_id, executor, state, delivery, slot, created_at from assignments order by created_at, rowid').all() as unknown as AssignmentRow[];
    const reports = db.prepare('select id, ticket_id, state, body, human_action, created_at from reports order by created_at, rowid').all() as unknown as ReportRow[];
    const inputs = db.prepare("select ticket_id, created_at from inputs where kind in ('resume','text')").all() as unknown as Array<{ ticket_id: string; created_at: string }>;
    let deps: Array<{ ticket_id: string; depends_on: string }> = [];
    try {
      deps = db.prepare('select ticket_id, depends_on from ticket_deps').all() as unknown as Array<{ ticket_id: string; depends_on: string }>;
    } catch {
      warnings.push('tickets.db 缺少 ticket_deps 表（旧库）；依赖显示为空');
    }

    const latestAssignment = new Map<string, AssignmentRow>();
    for (const row of assignments) latestAssignment.set(row.ticket_id, row);
    const latestReport = new Map<string, ReportRow>();
    for (const row of reports) latestReport.set(row.ticket_id, row);
    const repliedAfter = (ticketId: string, since: string): boolean =>
      inputs.some((input) => input.ticket_id === ticketId && input.created_at >= since);

    const ticketRows: TeamTicket[] = tickets.map((ticket) => {
      const assignment = latestAssignment.get(ticket.id);
      const report = latestReport.get(ticket.id);
      const replied = report ? repliedAfter(ticket.id, report.created_at) : false;
      return {
        id: ticket.id,
        title: ticket.title,
        lifecycle: ticket.lifecycle,
        phase: derivePhase(ticket, assignment, report, replied),
        executor: assignment?.executor,
        createdAt: ticket.created_at,
        updatedAt: ticket.updated_at,
        reportState: report?.state,
        humanAction: report?.human_action || undefined,
        dependencies: deps.filter((dep) => dep.ticket_id === ticket.id).map((dep) => dep.depends_on),
      };
    });

    const counts: Record<string, number> = {};
    for (const ticket of ticketRows) counts[ticket.phase] = (counts[ticket.phase] ?? 0) + 1;

    const busy: TeamSlot[] = assignments
      .filter((row) => row.state === 'pending' || row.state === 'running')
      .map((row) => ({ slot: row.slot ?? 0, ticket: row.ticket_id, executor: row.executor, state: row.state }));
    const busySlots = new Set(busy.map((row) => row.slot));
    const free = [1, 2, 3].filter((slot) => !busySlots.has(slot));

    const pending: TeamPending[] = [];
    for (const ticket of tickets) {
      const report = latestReport.get(ticket.id);
      if (report && report.human_action && !repliedAfter(ticket.id, report.created_at) && ticket.lifecycle !== 'ended') {
        pending.push({ ticket: ticket.id, title: ticket.title, humanAction: report.human_action, createdAt: report.created_at });
      }
    }

    const built = buildAgentRows(memoryRoot, ticketRows, recentRuns, taskBoard);

    const ended = ticketRows.filter((ticket) => ticket.lifecycle === 'ended');
    const interruptions = ended.filter((ticket) => {
      const report = latestReport.get(ticket.id);
      return Boolean(report?.human_action);
    }).length;
    const sampleSufficient = ended.length >= MIN_SAMPLE;
    base.available = true;
    base.tickets = ticketRows;
    base.counts = counts;
    base.slots = { regular: REGULAR_SLOTS, reserved: RESERVED_SLOTS, busy, free };
    base.pending = pending;
    base.agents = built.agents;
    base.groups = built.groups;
    base.assets.skills = built.skills;
    base.metrics = {
      finishedTickets: ended.length,
      interruptionsPerFinishedTask: sampleSufficient && ended.length > 0 ? interruptions / ended.length : null,
      sampleSufficient,
      minSample: MIN_SAMPLE,
    };
  } catch (error) {
    warnings.push(`读取工单库失败：${(error as Error).message}`);
  } finally {
    db?.close();
  }
  return base;
}
