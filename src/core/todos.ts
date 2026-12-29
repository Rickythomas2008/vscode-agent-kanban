import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { TodoCounts } from '../types';

export function emptyCounts(): TodoCounts {
  return { pending: 0, inProgress: 0, done: 0, blocked: 0, total: 0 };
}

function normalizeStatus(status: unknown): string {
  return String(status ?? 'pending')
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
}

export function isDoneStatus(status: unknown): boolean {
  const normalized = normalizeStatus(status);
  return normalized === 'done' || normalized === 'completed' || normalized === 'complete';
}

export function countsFromStatuses(statuses: string[]): TodoCounts {
  const counts = emptyCounts();
  for (const status of statuses) {
    const normalized = normalizeStatus(status);
    counts.total += 1;
    if (isDoneStatus(normalized)) counts.done += 1;
    else if (normalized === 'in_progress' || normalized === 'doing' || normalized === 'active') counts.inProgress += 1;
    else if (normalized === 'blocked') counts.blocked += 1;
    else counts.pending += 1;
  }
  return counts;
}

type TodoRow = { id: unknown; status: unknown; title?: unknown };
type TodoDependency = { todo_id: unknown; depends_on: unknown };

/** One todo row after dependency relaxation, identified by its stable session todo id. */
export type TodoEntry = { id: string; status: string; title?: string };

function rowTitle(row: TodoRow): string | undefined {
  if (row.title === undefined || row.title === null) return undefined;
  const title = String(row.title).trim();
  return title || undefined;
}

function effectiveEntries(rows: TodoRow[], dependencies: TodoDependency[]): TodoEntry[] {
  const statusById = new Map(rows.map((row) => [String(row.id), normalizeStatus(row.status)]));
  const dependenciesByTodo = new Map<string, string[]>();
  for (const dependency of dependencies) {
    const todoId = String(dependency.todo_id);
    dependenciesByTodo.set(todoId, [...(dependenciesByTodo.get(todoId) ?? []), String(dependency.depends_on)]);
  }

  return rows.map((row) => {
    const status = normalizeStatus(row.status);
    const title = rowTitle(row);
    const blockers = dependenciesByTodo.get(String(row.id)) ?? [];
    if (
      status === 'blocked' &&
      blockers.length > 0 &&
      blockers.every((dependencyId) => {
        const dependencyStatus = statusById.get(dependencyId);
        return dependencyStatus !== undefined && isDoneStatus(dependencyStatus);
      })
    ) {
      return { id: String(row.id), status: 'pending', title };
    }
    return { id: String(row.id), status, title };
  });
}

/**
 * Count a project's todos across its sessions. Sessions are passed oldest first so that a todo id
 * repeated by a newer session (resumed or forked conversation) wins over the older copy instead of
 * being counted twice.
 */
export function mergeSessionTodos(entryGroups: TodoEntry[][]): TodoCounts {
  const merged = new Map<string, string>();
  for (const group of entryGroups) {
    for (const entry of group) merged.set(entry.id, entry.status);
  }
  return countsFromStatuses(Array.from(merged.values()));
}

const SQLITE_SCRIPT = String.raw`const{DatabaseSync}=require('node:sqlite');
try{
  const d=new DatabaseSync(process.argv[1],{readOnly:true});
  const has=n=>d.prepare("select 1 from sqlite_master where type='table' and name='"+n+"'").all().length>0;
  if(!has('todos')){d.close();process.stdout.write('[]')}else{
    const hasTitle=d.prepare('pragma table_info(todos)').all().some(c=>String(c.name).toLowerCase()==='title');
    const r=d.prepare(hasTitle?'select id,status,title from todos':'select id,status from todos').all();
    const q=has('todo_deps')?d.prepare('select todo_id,depends_on from todo_deps').all():[];
    const s=new Map(r.map(x=>[String(x.id),String(x.status).toLowerCase().replace(/[\s-]+/g,'_')]));
    const m=new Map();
    for(const x of q){const k=String(x.todo_id);m.set(k,[...(m.get(k)||[]),String(x.depends_on)])}
    const done=v=>['done','completed','complete'].includes(v);
    const out=r.map(x=>{const v=s.get(String(x.id));const b=m.get(String(x.id))||[];
      return [String(x.id),v==='blocked'&&b.length&&b.every(k=>s.has(k)&&done(s.get(k)))?'pending':v,x.title==null?null:String(x.title)]});
    d.close();process.stdout.write(JSON.stringify(out))
  }
}catch(e){process.stderr.write(String((e&&e.message)||e));process.exit(3)}`;

function nodeCandidates(): string[] {
  const list: string[] = [];
  if (process.env.NODE_EXE) list.push(process.env.NODE_EXE);
  list.push('node', 'C:\\Program Files\\nodejs\\node.exe');
  return list;
}

function parseEntries(parsed: unknown): TodoEntry[] | undefined {
  if (!Array.isArray(parsed)) return undefined;
  return parsed
    .filter((item): item is unknown[] => Array.isArray(item) && item.length >= 2)
    .map((item) => ({
      id: String(item[0]),
      status: normalizeStatus(item[1]),
      title: item[2] === undefined || item[2] === null ? undefined : String(item[2]),
    }));
}

/**
 * Read one session.db as identified todos. Results are cached per file revision because a dashboard
 * refresh re-reads the same databases on every tick.
 */
const ENTRY_CACHE_LIMIT = 64;
const entryCache = new Map<string, { revision: string; entries: TodoEntry[] | undefined }>();

export function readTodoEntries(dbPath: string): TodoEntry[] | undefined {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(dbPath);
  } catch {
    return undefined;
  }
  const revision = [stat.mtimeMs, stat.size, mtimeMs(`${dbPath}-wal`), mtimeMs(`${dbPath}-shm`)].join(':');
  const cached = entryCache.get(dbPath);
  if (cached && cached.revision === revision) return cached.entries;

  const entries = readTodoEntriesUncached(dbPath);
  if (entries === undefined) {
    // A read can fail while the writer holds the database open; keep showing the last good values
    // instead of blanking the project until the next successful read.
    return cached?.entries;
  }
  if (entryCache.size >= ENTRY_CACHE_LIMIT) {
    const oldest = entryCache.keys().next();
    if (!oldest.done) entryCache.delete(oldest.value);
  }
  entryCache.set(dbPath, { revision, entries });
  return entries;
}

function mtimeMs(file: string): number {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return 0;
  }
}

function readTodoEntriesUncached(dbPath: string): TodoEntry[] | undefined {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const sqlite = require('node:sqlite') as {
      DatabaseSync: new (
        p: string,
        o?: unknown,
      ) => {
        prepare(q: string): { all(): Array<Record<string, unknown>> };
        close(): void;
      };
    };
    const db = new sqlite.DatabaseSync(dbPath, { readOnly: true });
    try {
      const hasTodos =
        db.prepare("select 1 from sqlite_master where type = 'table' and name = 'todos'").all().length > 0;
      if (!hasTodos) return [];
      const columns = db.prepare("pragma table_info('todos')").all() as Array<{ name?: unknown }>;
      const hasTitle = columns.some((column) => String(column.name ?? '').toLowerCase() === 'title');
      const rows = db
        .prepare(hasTitle ? 'select id, status, title from todos' : 'select id, status from todos')
        .all() as TodoRow[];
      const hasDependencies =
        db.prepare("select 1 from sqlite_master where type = 'table' and name = 'todo_deps'").all().length > 0;
      const dependencies = hasDependencies
        ? (db.prepare('select todo_id, depends_on from todo_deps').all() as TodoDependency[])
        : [];
      return effectiveEntries(rows, dependencies);
    } finally {
      db.close();
    }
  } catch {
    // node:sqlite unavailable in this host; fall back to spawning a Node process.
  }

  for (const exe of nodeCandidates()) {
    try {
      const out = execFileSync(exe, ['-e', SQLITE_SCRIPT, dbPath], {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 8000,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      const parsed = parseEntries(JSON.parse(out) as unknown);
      if (parsed) return parsed;
    } catch {
      // try next candidate
    }
  }

  // Electron hosts can run their own binary as Node (no separate node install required).
  if (process.versions.electron) {
    try {
      const out = execFileSync(process.execPath, ['--experimental-sqlite', '-e', SQLITE_SCRIPT, dbPath], {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 8000,
        stdio: ['ignore', 'pipe', 'ignore'],
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      });
      const parsed = parseEntries(JSON.parse(out) as unknown);
      if (parsed) return parsed;
    } catch {
      // give up on sqlite for this project
    }
  }
  return undefined;
}

/** Read `todos` statuses from a single Copilot session.db, with a graceful fallback if node:sqlite is unavailable. */
export function readTodosFromDb(dbPath: string): TodoCounts | undefined {
  const entries = readTodoEntries(dbPath);
  if (!entries) return undefined;
  return countsFromStatuses(entries.map((entry) => entry.status));
}

function countMarkdownCheckboxes(text: string): TodoCounts {
  const counts = emptyCounts();
  for (const line of text.split(/\r?\n/)) {
    const open = /^\s*[-*]\s+\[ \]/.test(line);
    const done = /^\s*[-*]\s+\[[xX]\]/.test(line);
    if (open) {
      counts.pending += 1;
      counts.total += 1;
    } else if (done) {
      counts.done += 1;
      counts.total += 1;
    }
  }
  return counts;
}

/** Read project-local todo sources: `.copilot/todos.json`, `TODO.md`, `AGENTS.md`. */
export function readProjectTodos(root: string): { counts: TodoCounts; source: string } | undefined {
  const jsonPath = path.join(root, '.copilot', 'todos.json');
  try {
    if (fs.existsSync(jsonPath)) {
      const raw = JSON.parse(fs.readFileSync(jsonPath, 'utf8')) as unknown;
      const list = Array.isArray(raw) ? raw : Array.isArray((raw as { todos?: unknown[] })?.todos) ? (raw as { todos: unknown[] }).todos : undefined;
      if (list) {
        const statuses = list.map((item) => String((item as { status?: unknown })?.status ?? 'pending'));
        return { counts: countsFromStatuses(statuses), source: '.copilot/todos.json' };
      }
    }
  } catch {
    // unreadable JSON: ignore
  }

  for (const name of ['TODO.md', 'AGENTS.md']) {
    const filePath = path.join(root, name);
    try {
      if (!fs.existsSync(filePath)) continue;
      const counts = countMarkdownCheckboxes(fs.readFileSync(filePath, 'utf8'));
      if (counts.total > 0) return { counts, source: name };
    } catch {
      // ignore unreadable file
    }
  }
  return undefined;
}
