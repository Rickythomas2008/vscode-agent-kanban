const fs = require('fs');
const path = require('path');
const vscode = require('vscode');

function sessionTabKeys() {
  const keys = [];
  for (const group of vscode.window.tabGroups.all) {
    for (const tab of group.tabs) {
      const input = tab.input || {};
      const uri = input.uri;
      if (uri && /^(agent-host-|vscode-chat-session:|chat)/.test(uri.scheme)) keys.push(uri.toString());
    }
  }
  return keys;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function tryEditor(command, uri, out) {
  const before = sessionTabKeys();
  let error;
  let tabs = [];
  try {
    await vscode.commands.executeCommand(command, { resource: uri });
  } catch (e) {
    error = String(e && e.message ? e.message : e);
  }
  for (let i = 0; i < 12; i += 1) {
    await sleep(250);
    tabs = [];
    for (const group of vscode.window.tabGroups.all) {
      for (const tab of group.tabs) {
        const input = tab.input || {};
        if (input.uri) tabs.push({ label: tab.label, uri: input.uri.toString(), type: input.constructor && input.constructor.name });
      }
    }
    const after = sessionTabKeys();
    const added = after.filter((key) => !before.includes(key));
    if (added.length) return { ...out, ok: true, error, added, tabs };
  }
  return { ...out, ok: false, error, added: [], tabs };
}

async function activate(context) {
  const outFile = process.env.AGENT_PROGRESS_VERIFY_OUT || path.join(__dirname, 'verify-out.json');
  const results = [];
  const record = (entry) => {
    results.push(entry);
    fs.writeFileSync(outFile, JSON.stringify({ at: new Date().toISOString(), results }, null, 2), 'utf8');
  };

  try {
    const commands = new Set(await vscode.commands.getCommands(true));
    record({
      step: 'commands',
      sessionEditor: commands.has('workbench.action.chat.openSessionInEditorGroup'),
      sessionAgentsWindow: commands.has('workbench.action.chat.openSessionInAgentsWindow'),
      copyLink: commands.has('workbench.action.chat.copySessionLink'),
      folders: (vscode.workspace.workspaceFolders || []).map((f) => f.uri.fsPath),
    });

    const stateRoot = path.join(process.env.USERPROFILE || '', '.copilot', 'session-state');
    let ids = [];
    try {
      ids = fs
        .readdirSync(stateRoot, { withFileTypes: true })
        .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
        .map((d) => ({ id: d.name, mtime: fs.statSync(path.join(stateRoot, d.name)).mtimeMs }))
        .sort((a, b) => b.mtime - a.mtime)
        .slice(0, 3)
        .map((d) => d.id);
    } catch (e) {
      record({ step: 'ids', error: String(e.message) });
    }
    record({ step: 'ids', ids });

    const sessionId = process.env.AGENT_PROGRESS_VERIFY_ID || ids[0];
    if (!sessionId) {
      record({ step: 'abort', reason: 'no session id' });
      return;
    }

    const candidates = [
      { label: 'agent-host-session', scheme: 'agent-host-session', authority: 'local', path: `/${sessionId}` },
      { label: 'agent-host-copilotcli', scheme: 'agent-host-copilotcli', authority: 'local', path: `/${sessionId}` },
      { label: 'agent-host-session-copilotcli', scheme: 'agent-host-session', authority: 'copilotcli', path: `/${sessionId}` },
      {
        label: 'vscode-chat-session-b64',
        scheme: 'vscode-chat-session',
        authority: 'local',
        path: `/${Buffer.from(sessionId, 'utf8').toString('base64url')}`,
      },
    ];

    const only = process.env.AGENT_PROGRESS_VERIFY_ONLY;
    const selected = only ? candidates.filter((c) => c.label === only) : candidates;

    for (const candidate of selected) {
      const uri = vscode.Uri.from({ scheme: candidate.scheme, authority: candidate.authority, path: candidate.path });
      const result = await tryEditor('workbench.action.chat.openSessionInEditorGroup', uri, {
        step: 'editorGroup',
        label: candidate.label,
        uri: uri.toString(),
      });
      record(result);
      if (result.ok) break;
    }

    record({ step: 'done' });
  } catch (e) {
    record({ step: 'fatal', error: String(e && e.stack ? e.stack : e) });
  }
}

function deactivate() {}

module.exports = { activate, deactivate };
