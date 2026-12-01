const { test } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');

function runCli(args) {
  return execFileSync(process.execPath, [path.join(root, 'out', 'cli.js'), ...args], {
    encoding: 'utf8',
    cwd: root,
    timeout: 180000,
  });
}

test('cli summary reports projects and sessions consistently', () => {
  const summary = JSON.parse(runCli([]));
  assert.ok(summary.generatedAt, 'generatedAt missing');
  assert.ok(Array.isArray(summary.projects), 'projects must be an array');
  assert.strictEqual(summary.projectCount, summary.projects.length);
  assert.ok(Array.isArray(summary.warnings));
  for (const project of summary.projects) {
    assert.ok(project.name, 'project name missing');
    assert.ok(project.activeSessions <= project.sessions, 'active sessions exceed total');
    assert.ok(project.runningSessions <= project.activeSessions, 'running sessions exceed active sessions');
    if (project.todos) {
      const { pending, inProgress, done, blocked, total } = project.todos;
      assert.strictEqual(pending + inProgress + done + blocked, total, 'todo buckets must sum to total');
    }
  }
  console.log(`projects=${summary.projectCount} runs=${summary.recentRuns} warnings=${summary.warnings.length}`);
});

test('cli renders a self-contained html dashboard', () => {
  const target = path.join(root, 'out', 'dashboard-test.html');
  const html = JSON.parse(runCli(['--html', target]));
  const content = fs.readFileSync(html.html, 'utf8');
  assert.ok(content.includes('项目进度'));
  assert.ok(content.includes('Content-Security-Policy'));
  assert.ok(content.includes('acquireVsCodeApi'));
  console.log(`html=${html.html} bytes=${content.length}`);
});
