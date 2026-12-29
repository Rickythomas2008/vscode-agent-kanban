import { execFile } from 'child_process';

export type GhIssueSummary = {
  number: number;
  title: string;
  state: string;
  labels: string[];
  assignees: string[];
  author: string;
  updatedAt: string;
  comments: number;
  url: string;
};

export type GhIssuesResult = {
  issues: GhIssueSummary[];
  stats: { open: number; closed: number };
};

export type GhIssueDetail = {
  number: number;
  title: string;
  body: string;
  url: string;
  labels: string[];
};

/**
 * Canonical `owner/repo` for `agentProgress.githubRepo`. Accepts the shapes people paste from
 * GitHub (`https://github.com/owner/repo`, `owner/repo.git`, `git@github.com:owner/repo`) and
 * returns undefined when the value is not a GitHub repository reference.
 */
export function normalizeGithubRepo(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  let raw = value.trim();
  if (!raw) return undefined;
  raw = raw
    .replace(/^git@github\.com:/i, '')
    .replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//i, '')
    .replace(/\/+$/, '')
    .replace(/\.git$/i, '')
    .replace(/\/+$/, '');
  const match = /^([A-Za-z0-9][A-Za-z0-9-]*)\/([A-Za-z0-9._-]+)$/.exec(raw);
  if (!match) return undefined;
  if (match[1].includes('..') || match[2].includes('..')) return undefined;
  return `${match[1]}/${match[2]}`;
}

function describeGhFailure(
  error: { code?: string | number | null; killed?: boolean; message?: string },
  stderr: string,
  stdout: string,
): string {
  const code = error.code ?? '';
  if (code === 'ENOENT') return '未找到 gh CLI：请安装 GitHub CLI（https://cli.github.com）并运行 gh auth login';
  if (error.killed) return 'gh 调用超时：请检查网络或代理后重试';
  const detail = String(stderr || stdout || error.message || error)
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 300);
  if (/auth login|not logged in|authentication|no oauth/i.test(detail)) {
    return `gh 未登录：请先运行 gh auth login（${detail}）`;
  }
  if (/could not resolve to a (repository|issue)|no such repository/i.test(detail)) {
    return `仓库或 Issue 不存在 / 无权限（${detail}）`;
  }
  return detail || `gh 调用失败（${code || 'unknown'}）`;
}

function runGh(args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('gh', args, { timeout: timeoutMs, windowsHide: true }, (error, stdout, stderr) => {
      if (error) reject(new Error(describeGhFailure(error, String(stderr || ''), String(stdout || ''))));
      else resolve(String(stdout));
    });
  });
}

export async function ghAvailable(): Promise<boolean> {
  try {
    await runGh(['--version'], 8000);
    return true;
  } catch {
    return false;
  }
}

type RawIssue = {
  number?: number;
  title?: string;
  state?: string;
  body?: string;
  url?: string;
  updatedAt?: string;
  labels?: Array<{ name?: string } | string>;
  assignees?: Array<{ login?: string } | string>;
  author?: { login?: string } | string;
  comments?: unknown[];
};

function labelNames(labels: RawIssue['labels']): string[] {
  return (labels || []).map((label) => (typeof label === 'string' ? label : String(label?.name || ''))).filter(Boolean);
}

function summarize(issue: RawIssue): GhIssueSummary {
  const author = issue.author;
  return {
    number: Number(issue.number || 0),
    title: String(issue.title || ''),
    state: String(issue.state || ''),
    labels: labelNames(issue.labels),
    assignees: (issue.assignees || [])
      .map((assignee) => (typeof assignee === 'string' ? assignee : String(assignee?.login || '')))
      .filter(Boolean),
    author: typeof author === 'string' ? author : String(author?.login || ''),
    updatedAt: String(issue.updatedAt || ''),
    comments: Array.isArray(issue.comments) ? issue.comments.length : 0,
    url: String(issue.url || ''),
  };
}

export async function ghListIssues(
  repo: string,
  state: 'open' | 'closed' | 'all',
  limit: number,
): Promise<GhIssuesResult> {
  const output = await runGh(
    [
      'issue',
      'list',
      '--repo',
      repo,
      '--state',
      state,
      '--limit',
      String(limit),
      '--json',
      'number,title,state,labels,assignees,author,updatedAt,comments,url',
    ],
    30000,
  );
  const raw = JSON.parse(output) as RawIssue[];
  const issues = raw.map(summarize);
  return {
    issues,
    stats: {
      open: issues.filter((issue) => issue.state.toLowerCase() === 'open').length,
      closed: issues.filter((issue) => issue.state.toLowerCase() === 'closed').length,
    },
  };
}

export async function ghIssueDetail(repo: string, number: number): Promise<GhIssueDetail> {
  const output = await runGh(
    ['issue', 'view', String(number), '--repo', repo, '--json', 'number,title,body,url,labels'],
    20000,
  );
  const raw = JSON.parse(output) as RawIssue;
  return {
    number: Number(raw.number || number),
    title: String(raw.title || ''),
    body: String(raw.body || ''),
    url: String(raw.url || ''),
    labels: labelNames(raw.labels),
  };
}

export async function ghCreateIssue(repo: string, title: string, body: string): Promise<number> {
  const output = await runGh(['issue', 'create', '--repo', repo, '--title', title, '--body', body], 20000);
  const match = output.match(/\/issues\/(\d+)/);
  if (!match) throw new Error('cannot parse issue number from gh output');
  return Number(match[1]);
}

export async function ghEditIssue(
  repo: string,
  number: number | string,
  title: string,
  body: string,
): Promise<void> {
  await runGh(['issue', 'edit', String(number), '--repo', repo, '--title', title, '--body', body], 20000);
}

export function issueCardTitle(number: number, title: string): string {
  return `#${number} ${title.trim()}`.trim();
}

export function issueCardDescription(body: string, url: string): string {
  return `${body.trim()}\n\n${url.trim()}`.trim();
}
