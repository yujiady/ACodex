const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { WORKER_PACKAGES, workerDependencyDirectories, beforePack } = require('../scripts/worker-dependencies.cjs');

/** 创建支持 exports 限制的假包，验证清单定位不依赖公开子路径。
 * @param {string} root 测试应用目录。
 * @param {string} name 包名称。
 * @param {object} extra 依赖与其他清单字段。
 * @return {Promise<void>} 包清单已保存。
 */
async function writePackage(root, name, extra = {}) {
  const directory = path.join(root, 'node_modules', name); await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(path.join(directory, 'package.json'), JSON.stringify({ name, version: '1.0.0', exports: { '.': './index.js' }, ...extra }));
}

test('解包完整传递依赖，包括 node-forge 与间接 XML 依赖，未安装可选依赖不会失败', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'acodex-worker-deps-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  for (const name of WORKER_PACKAGES) await writePackage(root, name);
  await writePackage(root, '@anthropic-ai/sandbox-runtime', { dependencies: { 'node-forge': '*' } });
  await writePackage(root, 'node-forge');
  await writePackage(root, 'fast-xml-parser', { dependencies: { 'fixture-xml-builder': '*' }, optionalDependencies: { 'fixture-uninstalled-native': '*' } });
  await writePackage(root, 'fixture-xml-builder', { dependencies: { 'fixture-xml-number': '*' } });
  await writePackage(root, 'fixture-xml-number');
  const directories = workerDependencyDirectories(root);
  for (const name of ['node-forge', 'fixture-xml-builder', 'fixture-xml-number']) assert(directories.includes('node_modules/' + name));
  const context = { packager: { projectDir: root, config: { asarUnpack: ['electron/sandbox*.cjs'] } } };
  beforePack(context); beforePack(context);
  assert(context.packager.config.asarUnpack.includes('node_modules/node-forge/**/*'));
  assert.equal(new Set(context.packager.config.asarUnpack).size, context.packager.config.asarUnpack.length);
  await fs.rm(path.join(root, 'node_modules', 'node-forge'), { recursive: true, force: true });
  assert.throws(() => workerDependencyDirectories(root), /node-forge/);
});

test('应用目录之外的父目录依赖不能掩盖安装包缺失', async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'acodex-worker-outside-')); const root = path.join(temp, 'app');
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  for (const name of WORKER_PACKAGES) await writePackage(root, name);
  await writePackage(root, '@anthropic-ai/sandbox-runtime', { dependencies: { 'fixture-outside-only': '*' } });
  await writePackage(temp, 'fixture-outside-only');
  assert.throws(() => workerDependencyDirectories(root), /应用目录外/);
});
