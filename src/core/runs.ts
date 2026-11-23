import * as fs from 'fs';
import * as path from 'path';
import { RunRecord } from '../types';

type RawRun = {
  agent?: string;
  task?: string;
  slug?: string;
  outcome?: string;
  summary?: string;
  closed_at?: string;
};

/** Read closeout records produced by memory/_tools/closeout.py. */
export function scanRuns(memoryRoot: string, limit: number): { runs: RunRecord[]; warnings: string[] } {
  const warnings: string[] = [];
  const agentsDir = path.join(memoryRoot, 'agents');
  if (!fs.existsSync(agentsDir)) {
    warnings.push(`记忆目录不存在：${agentsDir}`);
    return { runs: [], warnings };
  }

  let agentDirs: fs.Dirent[] = [];
  try {
    agentDirs = fs.readdirSync(agentsDir, { withFileTypes: true }).filter((entry) => entry.isDirectory());
  } catch (error) {
    warnings.push(`无法读取记忆目录：${agentsDir}（${(error as Error).message}）`);
    return { runs: [], warnings };
  }

  const runs: Array<RunRecord & { mtimeMs: number }> = [];
  for (const agentDir of agentDirs) {
    const runsDir = path.join(agentsDir, agentDir.name, 'runs');
    if (!fs.existsSync(runsDir)) continue;
    let runDirs: fs.Dirent[] = [];
    try {
      runDirs = fs.readdirSync(runsDir, { withFileTypes: true }).filter((entry) => entry.isDirectory());
    } catch {
      continue;
    }
    for (const runDir of runDirs) {
      const runFile = path.join(runsDir, runDir.name, 'run.json');
      if (!fs.existsSync(runFile)) continue;
      let mtimeMs = 0;
      let data: RawRun;
      try {
        mtimeMs = fs.statSync(runFile).mtimeMs;
        data = JSON.parse(fs.readFileSync(runFile, 'utf8')) as RawRun;
      } catch {
        continue;
      }
      runs.push({
        agent: data.agent || agentDir.name,
        task: data.task || runDir.name,
        slug: data.slug || runDir.name,
        outcome: (data.outcome || 'unknown').toLowerCase(),
        closedAt: data.closed_at || new Date(mtimeMs).toISOString(),
        summary: data.summary || '',
        mtimeMs,
      });
    }
  }

  runs.sort((a, b) => {
    const bt = Date.parse(b.closedAt);
    const at = Date.parse(a.closedAt);
    const bv = Number.isFinite(bt) ? bt : b.mtimeMs;
    const av = Number.isFinite(at) ? at : a.mtimeMs;
    return bv - av;
  });

  return {
    runs: runs.slice(0, limit).map(({ mtimeMs: _mtimeMs, ...rest }) => rest),
    warnings,
  };
}
