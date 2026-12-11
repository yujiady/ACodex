const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs/promises');
const { desktopLaunch } = require('./desktop-launch.cjs');
const { packagedExecutable } = require('./packaged-app.cjs');
const { comparePayload } = require('./unix-installer-payload.cjs');
const { copyArtifact } = require('../scripts/build.cjs');

test('导出 Linux 安装包恢复执行位，交付校验和来自实际输出文件', async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'acodex-export-test-'));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const source = path.join(temp, 'source'); const target = path.join(temp, 'app.AppImage');
  await fs.writeFile(source, 'Linux payload', { mode: 0o644 });
  const result = await copyArtifact(source, target, { executable: true });
  assert.equal(await fs.readFile(target, 'utf8'), 'Linux payload');
  assert.equal(result, require('node:crypto').createHash('sha256').update('Linux payload').digest('hex'));
  if (process.platform !== 'win32') assert.equal((await fs.stat(target)).mode & 0o777, 0o755);
});

test('六种原生启动均选择自身包；Linux 强制密钥环，清除 Node 模式但保留桌面会话', () => {
  const root = path.resolve(__dirname, '..');
  for (const platform of ['win32', 'darwin', 'linux']) {for (const arch of ['x64', 'arm64']) {
    const env = { ELECTRON_RUN_AS_NODE: '1', DISPLAY: ':99', DBUS_SESSION_BUS_ADDRESS: 'fixture' };
    const result = desktopLaunch(root, env, { platform, arch, args: ['--packaged'] });
    assert.equal(result.executablePath, packagedExecutable(root, platform, arch));
    assert.equal(result.env.ELECTRON_RUN_AS_NODE, undefined);
    assert.equal(env.ELECTRON_RUN_AS_NODE, '1');
    assert.equal(result.env.DISPLAY, ':99');
    assert.equal(result.env.DBUS_SESSION_BUS_ADDRESS, 'fixture');
    assert.deepEqual(result.args, platform === 'linux' ? ['--password-store=gnome-libsecret'] : []);
  }}
});

test('最终载荷检查识别缺失原生模块及损坏 ASAR，不能只校验主程序', async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'acodex-payload-test-'));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const expected = path.join(temp, 'expected'); const actual = path.join(temp, 'actual');
  const files = ['acodex', 'resources/app.asar', 'resources/app.asar.unpacked/electron/sandbox-worker.cjs', 'resources/app.asar.unpacked/electron/document-parser.cjs', 'resources/app.asar.unpacked/electron/spreadsheet-parser.cjs', 'resources/app.asar.unpacked/node_modules/native/addon.node', 'resources/sandbox/rg', 'resources/sandbox/apply-seccomp'];
  for (const file of files) {
    const target = path.join(expected, file); await fs.mkdir(path.dirname(target), { recursive: true }); await fs.writeFile(target, file, { mode: 0o755 });
  }
  await fs.cp(expected, actual, { recursive: true });
  await comparePayload(expected, actual, 'acodex', 'resources');
  await fs.unlink(path.join(actual, files[5]));
  await assert.rejects(() => comparePayload(expected, actual, 'acodex', 'resources'), { code: 'ENOENT' });
  await fs.copyFile(path.join(expected, files[5]), path.join(actual, files[5]));
  await fs.writeFile(path.join(actual, 'resources/app.asar'), 'corrupt');
  await assert.rejects(() => comparePayload(expected, actual, 'acodex', 'resources'), /resources.*app.asar/);
});
