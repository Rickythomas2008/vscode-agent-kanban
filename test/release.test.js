const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const manifest = require(path.join(root, 'package.json'));

test('Marketplace manifest has public metadata and local-neutral defaults', () => {
  assert.ok(manifest.displayName);
  assert.ok(manifest.description);
  assert.ok(manifest.publisher);
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  assert.ok(manifest.repository.url.startsWith('https://'));
  assert.ok(manifest.bugs.url.startsWith('https://'));
  assert.ok(manifest.homepage.startsWith('https://'));
  assert.deepStrictEqual(manifest.extensionKind, ['ui']);
  assert.ok(manifest.activationEvents.includes('onStartupFinished'));
  assert.ok(manifest.activationEvents.includes('onView:agentProgress.dashboard'));
  assert.ok(manifest.contributes.viewsContainers.activitybar.some((view) => view.id === 'agentProgress'));
  assert.ok(manifest.contributes.views.agentProgress.some((view) => view.id === 'agentProgress.dashboard'));
  assert.ok(
    manifest.contributes.commands.some((command) =>
      command.command === 'agentProgress.openPanel' && command.icon === '$(open-preview)'),
    'dashboard reopen command must have a visible toolbar icon',
  );
  assert.ok(manifest.keywords.length > 0 && manifest.keywords.length <= 30);
  assert.strictEqual(manifest.contributes.configuration.properties['agentProgress.projectRoots'].default.length, 0);
  assert.strictEqual(
    manifest.contributes.configuration.properties['agentProgress.progressCheckSeconds'].default,
    300,
    'progress checks must default to every 300 seconds',
  );
  assert.ok(!JSON.stringify(manifest).includes('D:\\\\GitHub'));
  assert.strictEqual(manifest.icon, 'media/marketplace-icon.png');
});

test('Marketplace assets and public release documents are present', () => {
  const iconPath = path.join(root, manifest.icon);
  const icon = fs.readFileSync(iconPath);
  assert.strictEqual(icon.readUInt32BE(0), 0x89504e47, 'icon must be PNG');
  assert.strictEqual(icon.readUInt32BE(16), 128, 'icon width must be 128px');
  assert.strictEqual(icon.readUInt32BE(20), 128, 'icon height must be 128px');
  assert.ok(fs.existsSync(path.join(root, 'media', 'icon.svg')), 'Activity Bar icon must be present in source');
  for (const file of ['LICENSE', 'CHANGELOG.md', 'PUBLISHING.md']) {
    assert.ok(fs.existsSync(path.join(root, file)), `${file} must exist`);
  }
  assert.match(fs.readFileSync(path.join(root, 'LICENSE'), 'utf8'), /MIT License/);
});
