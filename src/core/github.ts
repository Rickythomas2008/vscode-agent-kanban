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

function runGh(args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('gh', args, { timeout: timeoutMs, windowsHide: true }, (error, stdout, stderr) => {
      if (error) reject(new Error(String(stderr || error.message || error).trim().slice(0, 300)));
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
