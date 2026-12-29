const { test } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const root = path.join(__dirname, '..');
const sessionUri = require(path.join(root, 'out', 'core', 'sessionUri.js'));

const ID = '8bd636ca-2c75-4ba7-9979-66252df6be84';

test('session resource candidates carry no authority and use the shapes VS Code registers', () => {
  const candidates = sessionUri.sessionUriCandidates(ID);
  assert.deepStrictEqual(
    candidates.map((candidate) => candidate.label),
    ['copilotcli', 'agent-host-copilotcli'],
    'the editor chat provider is tried before the agent-host projection',
  );
  for (const candidate of candidates) {
    assert.strictEqual(candidate.parts.authority, undefined, 'a //local/ authority makes the lookup miss');
    assert.strictEqual(candidate.parts.path, `/${ID}`);
  }
});

test('a session tab is recognised for every chat session scheme', () => {
  assert.ok(sessionUri.isSessionScheme('copilotcli'));
  assert.ok(sessionUri.isSessionScheme('agent-host-copilotcli'));
  assert.ok(sessionUri.isSessionScheme('vscode-chat-session'));
  assert.ok(!sessionUri.isSessionScheme('file'));
  assert.ok(!sessionUri.isSessionScheme('agent-host-session'), 'the link scheme is not a resource scheme');
});

test('the shareable session link keeps the agent-host-session scheme', () => {
  assert.strictEqual(sessionUri.sessionLink(ID), `agent-host-session://local/${ID}`);
});

test('session id validation rejects junk from webview messages', () => {
  assert.ok(sessionUri.isSessionId(ID));
  assert.ok(!sessionUri.isSessionId(''));
  assert.ok(!sessionUri.isSessionId('../../etc'));
  assert.ok(!sessionUri.isSessionId('a b'));
});
