const { test } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const root = path.join(__dirname, '..');
const sessionUri = require(path.join(root, 'out', 'core', 'sessionUri.js'));

test('session chat uri matches VS Code vscode-chat-session scheme', () => {
  const id = '8bd636ca-2c75-4ba7-9979-66252df6be84';
  const parts = sessionUri.sessionChatUriParts(id);
  assert.strictEqual(parts.scheme, 'vscode-chat-session');
  assert.strictEqual(parts.authority, 'local');
  assert.ok(parts.path.startsWith('/'));
  const encoded = parts.path.slice(1);
  assert.ok(!encoded.includes('/'), 'encoded id must not contain a path separator');
  assert.strictEqual(sessionUri.decodeSessionId(encoded), id);
  assert.strictEqual(sessionUri.sessionChatUriString(id), `vscode-chat-session://local${parts.path}`);
});

test('session id validation rejects junk from webview messages', () => {
  assert.ok(sessionUri.isSessionId('8bd636ca-2c75-4ba7-9979-66252df6be84'));
  assert.ok(!sessionUri.isSessionId(''));
  assert.ok(!sessionUri.isSessionId('../../etc'));
  assert.ok(!sessionUri.isSessionId('a b'));
});
