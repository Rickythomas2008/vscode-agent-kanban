import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { TodoCounts } from '../types';

export function emptyCounts(): TodoCounts {
  return { pending: 0, inProgress: 0, done: 0, blocked: 0, total: 0 };
}

export function countsFromStatuses(statuses: string[]): TodoCounts {
  const counts = emptyCounts();
  for (const status of statuses) {
    const normalized = String(status ?? '')
      .toLowerCase()
      .replace(/[\s-]+/g, '_');
    counts.total += 1;
    if (normalized === 'done' || normalized === 'completed' || normalized === 'complete') counts.done += 1;
    else if (normalized === 'in_progress' || normalized === 'doing' || normalized === 'active') counts.inProgress += 1;
    else if (normalized === 'blocked') counts.blocked += 1;
    else counts.pending += 1;
  }
  return counts;
}

const SQLITE_SCRIPT =
  "const{DatabaseSync}=require('node:sqlite');try{const d=new DatabaseSync(process.argv[1],{readOnly:true});" +
  "const r=d.prepare('select status from todos').all();d.close();process.stdout.write(JSON.stringify(r.map(x=>String(x.status))))}" +
  "catch(e){process.stderr.write(String((e&&e.message)||e));process.exit(3)}";

function nodeCandidates(): string[] {
  const list: string[] = [];
  if (process.env.NODE_EXE) list.push(process.env.NODE_EXE);
  list.push('node', 'C:\\Program Files\\nodejs\\node.exe');
  return list;
}

/** Read `todos` statuses from a Copilot session.db, with a graceful fallback if node:sqlite is unavailable. */
export function readTodosFromDb(dbPath: string): TodoCounts | undefined {
  if (!fs.existsSync(dbPath)) return undefined;

  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const sqlite = require('node:sqlite') as { DatabaseSync: new (p: string, o?: unknown) => { prepare(q: string): { all(): Array<{ status: unknown }> }; close(): void } };
    const db = new sqlite.DatabaseSync(dbPath, { readOnly: true });
    try {
      const rows = db.prepare('select status from todos').all();
      return countsFromStatuses(rows.map((row) => String(row.status)));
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
      const parsed = JSON.parse(out) as unknown;
      if (Array.isArray(parsed)) return countsFromStatuses(parsed.map(String));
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
      const parsed = JSON.parse(out) as unknown;
      if (Array.isArray(parsed)) return countsFromStatuses(parsed.map(String));
    } catch {
      // give up on sqlite for this project
    }
  }
  return undefined;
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
