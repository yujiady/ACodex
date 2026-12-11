const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { migrateBrandData } = require('../electron/brand-migration.cjs');
const manifest = require('../package.json');

test('应用标识和安装器统一使用 ACodex', () => {
  assert.equal(manifest.name, 'acodex'); assert.equal(manifest.build.productName, 'ACodex'); assert.equal(manifest.build.appId, 'dev.acodex.desktop');
});
test('复制旧会话、密钥元数据和附件，保留原数据并禁止覆盖新版', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'acodex-migration-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  const old = path.join(root, 'ACode'); const target = path.join(root, 'ACodex');
  await fs.mkdir(path.join(old, 'attachments'), { recursive: true }); await fs.mkdir(target);
  const state = { profiles: [{ id: 'p', encryptedKey: 'cipher' }], chats: [{ messages: [{ role: 'user', content: '旧对话原文' }] }], systemPrompt: '你是 ACode，一个可靠的 AI 编程与办公助手。' };
  await fs.writeFile(path.join(old, 'state.json'), JSON.stringify(state)); await fs.writeFile(path.join(old, 'attachments', 'image.bin'), 'image');
  assert.equal(await migrateBrandData(root, target), true);
  const migrated = JSON.parse(await fs.readFile(path.join(target, 'state.json'), 'utf8'));
  assert.equal(migrated.profiles[0].encryptedKey, 'cipher'); assert.equal(migrated.chats[0].messages[0].content, '旧对话原文'); assert(migrated.systemPrompt.startsWith('你是 ACodex，'));
  assert.equal(await fs.readFile(path.join(target, 'attachments', 'image.bin'), 'utf8'), 'image');
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(old, 'state.json'), 'utf8')), state);
  await fs.writeFile(path.join(target, 'state.json'), '{"new":true}'); assert.equal(await migrateBrandData(root, target), false);
  assert.equal(await fs.readFile(path.join(target, 'state.json'), 'utf8'), '{"new":true}');
});
test('没有旧数据时不创建业务文件；旧状态损坏时停止迁移', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'acodex-empty-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  assert.equal(await migrateBrandData(root, path.join(root, 'ACodex')), false);
  await fs.mkdir(path.join(root, 'ACode')); await fs.writeFile(path.join(root, 'ACode', 'state.json'), 'broken');
  await assert.rejects(() => migrateBrandData(root, path.join(root, 'ACodex')));
  await assert.rejects(() => fs.access(path.join(root, 'ACodex', 'state.json')));
});
