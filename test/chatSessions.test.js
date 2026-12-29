const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..');
const catalog = require(path.join(root, 'out', 'core', 'chatSessions.js'));

const SDK = 'a67dc76d-8b62-49fe-bf70-1b34779e9bde';
const OWNER = '4b5accc6-23a1-49d4-b2d5-ded198653328';

test('chat session resources resolve to their bare session id', () => {
  assert.strictEqual(catalog.sessionIdFromResource(`copilotcli:/${OWNER}`), OWNER);
  assert.strictEqual(catalog.sessionIdFromResource(`agent-host-copilotcli:/${OWNER}`), OWNER);
  assert.strictEqual(
    catalog.sessionIdFromResource(`copilotcli:/${OWNER}?subagentChatResource%3Dahp-chat%253A%252Fabc`),
    OWNER,
    'a subagent chat suffix still names the owning session',
  );
  assert.strictEqual(catalog.sessionIdFromResource('agent-host-session://local/' + OWNER), undefined);
  assert.strictEqual(catalog.sessionIdFromResource(''), undefined);
});

test('the SDK session id is read out of a chat provider payload', () => {
  assert.strictEqual(catalog.sdkSessionId(`{"sdkSessionId":"${SDK}","model":{"id":"x"}}`), SDK);
  assert.strictEqual(catalog.sdkSessionId('{"model":{"id":"x"}}'), undefined);
  assert.strictEqual(catalog.sdkSessionId(''), undefined);
});

test('catalog rows pair every SDK session with the chat that owns it', () => {
  const rows = [
    { owner: `copilotcli:/${OWNER}`, data: `{"sdkSessionId":"${SDK}"}` },
    { owner: `copilotcli:/${OWNER}?subagentChatResource%3Dx`, data: `{"sdkSessionId":"${SDK}"}` },
    { owner: `copilotcli:/${SDK}`, data: `{"sdkSessionId":"${SDK}"}` },
    { owner: 'copilotcli:/not-a-session', data: '{}' },
  ];
  const index = catalog.indexFromRows(rows, new Set([OWNER]));
  assert.strictEqual(index.owners.get(SDK), OWNER, 'the first chat that names the session wins');
  assert.ok(index.registered.has(OWNER));
});

test('the text scan pairs an SDK session with the chat recorded before it', () => {
  const text = [
    `ahp-chat://default/AAAAcopilotcli:/${OWNER}copilotcli`,
    `{"sdkSessionId":"${SDK}","model":{"id":"x"}}`,
    'ahp-chat://default/BBBB',
  ].join('');
  const owners = catalog.scanAgentHostIndex(text);
  assert.strictEqual(owners.get(SDK), OWNER);
});

test('a missing catalog is reported instead of throwing', () => {
  const missing = catalog.readAgentHostIndex(path.join(os.tmpdir(), 'no-such-agent-host', 'agent-host.db'));
  assert.strictEqual(missing.source, 'none');
  assert.strictEqual(missing.owners.size, 0);
  assert.ok(missing.note, 'the reason is logged');
  assert.strictEqual(catalog.readAgentHostIndex(undefined).source, 'none');
});

test('an unreadable catalog falls back to the text scan', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kanban-catalog-'));
  const dbPath = path.join(dir, 'agent-host.db');
  fs.writeFileSync(dbPath, `ahp-chat://default/AAAAcopilotcli:/${OWNER}copilotcli{"sdkSessionId":"${SDK}"}`, 'utf8');
  try {
    const index = catalog.readAgentHostIndex(dbPath);
    assert.strictEqual(index.owners.get(SDK), OWNER);
    assert.ok(index.source === 'scan' || index.source === 'sqlite');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
