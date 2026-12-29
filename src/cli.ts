import * as fs from 'fs';
import * as path from 'path';
import { defaultMemoryRoot, defaultSessionStateRoot } from './core/env';
import { collectSnapshot, summarize } from './core/scan';
import { renderHtml } from './render';

function argValue(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  if (index < 0) return undefined;
  return process.argv[index + 1];
}

function roots(): string[] {
  const raw = argValue('roots');
  if (!raw) return [];
  return raw
    .split(';')
    .map((item) => item.trim())
    .filter(Boolean);
}

const snapshot = collectSnapshot({
  projectRoots: roots(),
  sessionStateRoot: argValue('sessions') || defaultSessionStateRoot(),
  memoryRoot: argValue('memory') || defaultMemoryRoot(),
  sessionLimit: Number(argValue('session-limit') ?? 300),
  runLimit: Number(argValue('run-limit') ?? 200),
  activeWindowHours: Number(argValue('active-hours') ?? 24),
  runningWindowMinutes: Number(argValue('running-minutes') ?? 30),
  taskBoardPath: argValue('board') || argValue('task-board') || '',
});

const htmlTarget = argValue('html');
if (process.argv.includes('--team')) {
  process.stdout.write(JSON.stringify(snapshot.team, null, 2));
} else if (htmlTarget) {
  fs.mkdirSync(path.dirname(path.resolve(htmlTarget)), { recursive: true });
  fs.writeFileSync(htmlTarget, renderHtml(snapshot, { nonce: 'cli-static', cspSource: "'self'" }), 'utf8');
  process.stdout.write(JSON.stringify({ html: path.resolve(htmlTarget), projects: snapshot.projects.length }, null, 2));
} else if (process.argv.includes('--full')) {
  process.stdout.write(JSON.stringify(snapshot, null, 2));
} else {
  process.stdout.write(JSON.stringify(summarize(snapshot), null, 2));
}
