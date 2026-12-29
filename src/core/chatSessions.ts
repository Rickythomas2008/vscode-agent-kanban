import * as fs from 'fs';

/**
 * A Copilot session-state folder (`~/.copilot/session-state/<id>`) is an SDK session, not the chat
 * VS Code shows. VS Code 1.144 keeps the pairing in the Agent Host catalog
 * (`<globalStorage>/agent-host.db`): `chats_v2.provider_data.sdkSessionId` names the SDK session and
 * `chats_v2.owner_session_uri` names the chat that owns it (`copilotcli:/<id>`). Opening the folder
 * id fails with "Session identity was not advertised by its agent host"; opening the owner works.
 *
 * The catalog is read with `node:sqlite` when the runtime has it, and by scanning the database text
 * otherwise. Both paths only produce a *hint*: the caller still verifies that a tab opened.
 */
export const AGENT_HOST_DB = 'agent-host.db';

export type AgentHostIndex = {
  /** Session-state folder id (`sdkSessionId`) -> the chat session that owns it. */
  owners: Map<string, string>;
  /** Session ids the Agent Host registers; empty when the catalog had to be text-scanned. */
  registered: Set<string>;
  /** How the catalog was read; `none` when it is missing or unreadable. */
  source: 'sqlite' | 'scan' | 'none';
  note?: string;
};

export type AgentHostRow = { owner?: unknown; data?: unknown };

const SESSION_FOLDER = /^[A-Za-z0-9][A-Za-z0-9._-]{5,80}$/;
/** How far back a `sdkSessionId` may reach for its owning chat inside the database text. */
const SCAN_LOOKBACK = 4096;

type SqliteModule = {
  DatabaseSync: new (
    path: string,
    options?: { readOnly?: boolean },
  ) => {
    prepare(sql: string): { all(): Array<Record<string, unknown>> };
    close(): void;
  };
};

/** `copilotcli:/<id>` (with an optional `?subagent…` suffix) -> `<id>`; anything else -> undefined. */
export function sessionIdFromResource(value: string): string | undefined {
  const match = /^(?:agent-host-copilotcli|copilotcli):\/([^?#]+)/.exec(value.trim());
  const id = match?.[1];
  return id && SESSION_FOLDER.test(id) ? id : undefined;
}

/** SDK session id recorded in a chat's `provider_data`, when the row carries one. */
export function sdkSessionId(providerData: string): string | undefined {
  if (!providerData) return undefined;
  const match = /"sdkSessionId"\s*:\s*"([^"]{6,80})"/.exec(providerData);
  const id = match?.[1];
  return id && SESSION_FOLDER.test(id) ? id : undefined;
}

/** Pair every catalog row by its SDK session id, keeping the first chat that names it. */
export function indexFromRows(rows: AgentHostRow[], registered: Set<string>): Pick<AgentHostIndex, 'owners' | 'registered'> {
  const owners = new Map<string, string>();
  for (const row of rows) {
    const sdk = sdkSessionId(String(row.data ?? ''));
    const owner = sessionIdFromResource(String(row.owner ?? ''));
    if (!sdk || !owner || owners.has(sdk)) continue;
    owners.set(sdk, owner);
  }
  return { owners, registered };
}

/** Text fallback for hosts without `node:sqlite`: pair each SDK id with the chat recorded before it. */
export function scanAgentHostIndex(text: string): Map<string, string> {
  const owners = new Map<string, string>();
  const markers = /"sdkSessionId"\s*:\s*"([^"]{6,80})"/g;
  let marker: RegExpExecArray | null;
  while ((marker = markers.exec(text)) !== null) {
    const sdk = marker[1];
    if (!SESSION_FOLDER.test(sdk) || owners.has(sdk)) continue;
    const window = text.slice(Math.max(0, marker.index - SCAN_LOOKBACK), marker.index);
    // Catalog ids are UUIDs; the raw record has no separators, so a loose pattern would swallow the
    // next column ("…1b34779e9bdecopilotcli").
    const refs = /(?:agent-host-copilotcli|copilotcli):\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi;
    let ref: RegExpExecArray | null;
    let owner: string | undefined;
    while ((ref = refs.exec(window)) !== null) owner = ref[1];
    if (owner) owners.set(sdk, owner);
  }
  return owners;
}

function loadSqlite(): SqliteModule | undefined {
  try {
    // VS Code's Node runtime ships node:sqlite; older hosts throw and the text scan takes over.
    return require('node:sqlite') as SqliteModule;
  } catch {
    return undefined;
  }
}

function readWithSqlite(sqlite: SqliteModule, dbPath: string): AgentHostIndex {
  const db = new sqlite.DatabaseSync(dbPath, { readOnly: true });
  try {
    const rows = db.prepare('select owner_session_uri as owner, provider_data as data from chats_v2').all();
    const registered = new Set<string>();
    for (const row of db.prepare('select session_uri as uri from sessions_v2').all()) {
      const id = sessionIdFromResource(String(row.uri ?? ''));
      if (id) registered.add(id);
    }
    return { ...indexFromRows(rows, registered), source: 'sqlite' };
  } finally {
    db.close();
  }
}

/** Read the Agent Host catalog, or report why it could not be read. Never throws. */
export function readAgentHostIndex(dbPath?: string): AgentHostIndex {
  if (!dbPath) return { owners: new Map(), registered: new Set(), source: 'none', note: '未找到 Agent Host 目录' };
  if (!fs.existsSync(dbPath)) {
    return { owners: new Map(), registered: new Set(), source: 'none', note: `${dbPath} 不存在` };
  }
  const sqlite = loadSqlite();
  if (sqlite) {
    try {
      return readWithSqlite(sqlite, dbPath);
    } catch {
      // locked, half-written or older catalog: fall through to the text scan
    }
  }
  try {
    return { owners: scanAgentHostIndex(fs.readFileSync(dbPath, 'utf8')), registered: new Set(), source: 'scan' };
  } catch (error) {
    return { owners: new Map(), registered: new Set(), source: 'none', note: (error as Error).message };
  }
}
