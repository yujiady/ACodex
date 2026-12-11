const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createRequire } = require('node:module');
const { bindUpdateFixture } = require('./update-fixture.cjs');

test('存在路径大小写不同的模块副本时，只替换主模块实际使用的更新器', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'acodex-update-fixture-'));
  t.after(async () => {
    for (const key of Object.keys(require.cache)) if (key.toLowerCase().startsWith(root.toLowerCase() + path.sep)) delete require.cache[key];
    delete globalThis.testAutomaticUpdates;
    await fs.rm(root, { recursive: true, force: true });
  });
  await fs.mkdir(path.join(root, 'electron'));
  await fs.writeFile(path.join(root, 'electron/auto-updates.cjs'), 'module.exports = {};\n');
  await fs.writeFile(path.join(root, 'electron/main.cjs'), 'module.exports = require("./auto-updates.cjs");\n');
  const original = require(path.join(root, 'electron/main.cjs'));
  const alternate = process.platform === 'win32' ? root[0].toLowerCase() + root.slice(1) : root;
  const alias = createRequire(alternate + '/package.json')('./electron/auto-updates.cjs');
  if (process.platform === 'win32') assert.notStrictEqual(original, alias, '必须确实复现两个缓存对象，才能验证回归');
  bindUpdateFixture({ app: { getAppPath: () => alternate } });
  assert.strictEqual(globalThis.testAutomaticUpdates, original);
  assert.equal((await original.updateCapability()).kind, 'manual');
  if (process.platform === 'win32') assert.equal(alias.updateCapability, undefined);
});

test('主模块尚未加载时立即说明替身未生效，不偷偷 require 一份副本', () => {
  assert.throws(() => bindUpdateFixture({ app: { getAppPath: () => path.resolve('test-output/unloaded-app') } }), /无法定位主进程已加载的更新模块/);
});

test('应用路径经过目录链接时仍绑定已加载模块，覆盖 macOS 临时目录别名', async t => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'acodex-update-link-'));
  const root = path.join(folder, 'real');
  const alias = path.join(folder, 'alias');
  t.after(async () => {
    for (const key of Object.keys(require.cache)) if (key.startsWith(folder + path.sep) || key.startsWith(require('node:fs').realpathSync(folder) + path.sep)) delete require.cache[key];
    delete globalThis.testAutomaticUpdates;
    // 先移除目录链接，避免清理时把链接目标作为递归删除入口。
    await fs.rm(alias, { force: true, recursive: true });
    await fs.rm(folder, { recursive: true, force: true });
  });
  await fs.mkdir(path.join(root, 'electron'), { recursive: true });
  await fs.writeFile(path.join(root, 'electron/auto-updates.cjs'), 'module.exports = {};\n');
  await fs.writeFile(path.join(root, 'electron/main.cjs'), 'module.exports = require("./auto-updates.cjs");\n');
  const original = require(path.join(root, 'electron/main.cjs'));
  await fs.symlink(root, alias, process.platform === 'win32' ? 'junction' : 'dir');
  bindUpdateFixture({ app: { getAppPath: () => alias } });
  assert.strictEqual(globalThis.testAutomaticUpdates, original);
  assert.equal((await original.updateCapability()).kind, 'manual');
});
