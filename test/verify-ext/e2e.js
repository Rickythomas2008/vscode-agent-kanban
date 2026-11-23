const fs = require('fs');
const path = require('path');
const vscode = require('vscode');

function sessionTabs() {
  const tabs = [];
  for (const group of vscode.window.tabGroups.all) {
    for (const tab of group.tabs) {
      const input = tab.input || {};
      if (input.uri && /^(agent-host-|vscode-chat-session:)/.test(input.uri.scheme)) {
        tabs.push({ label: tab.label, uri: input.uri.toString() });
      }
    }
  }
  return tabs;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function activate() {
  const outFile = process.env.AGENT_PROGRESS_VERIFY_OUT || path.join(__dirname, 'verify-e2e.json');
  const results = [];
  const record = (entry) => {
    results.push(entry);
    fs.writeFileSync(outFile, JSON.stringify({ at: new Date().toISOString(), results }, null, 2), 'utf8');
  };

  try {
    await sleep(3000);
    const target = vscode.extensions.getExtension('zefeng.agent-progress-kanban');
    record({ step: 'installed-extension', found: !!target, version: target && target.packageJSON && target.packageJSON.version });
    if (target) await target.activate();

    const commands = new Set(await vscode.commands.getCommands(true));
    record({
      step: 'commands',
      openSession: commands.has('agentProgress.openSession'),
      refresh: commands.has('agentProgress.refresh'),
      folders: (vscode.workspace.workspaceFolders || []).map((f) => f.uri.fsPath),
    });
    if (!commands.has('agentProgress.openSession')) {
      record({ step: 'abort', reason: 'agentProgress.openSession not registered' });
      return;
    }

    const stateRoot = path.join(process.env.USERPROFILE || '', '.copilot', 'session-state');
    const ids = fs
      .readdirSync(stateRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
      .map((d) => d.id);

    const before = sessionTabs();
    record({ step: 'before', tabs: before, sessionStateIds: ids.length });

    const id = process.env.AGENT_PROGRESS_VERIFY_ID || ids[0];
    record({ step: 'invoke', id });
    await vscode.commands.executeCommand('agentProgress.openSession', id);

    for (let i = 0; i < 20; i += 1) {
      await sleep(500);
      const after = sessionTabs();
      const added = after.filter((tab) => !before.some((old) => old.uri === tab.uri));
      if (added.length) {
        record({ step: 'opened', added, seconds: (i + 1) / 2 });
        break;
      }
      if (i === 19) record({ step: 'not-opened', after });
    }
  } catch (e) {
    record({ step: 'fatal', error: String(e && e.stack ? e.stack : e) });
  }
}

function deactivate() {}

module.exports = { activate, deactivate };
