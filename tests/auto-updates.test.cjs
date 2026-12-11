const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { createUpdateController, validateUpdateInfo, updateCapability } = require('../electron/auto-updates.cjs');
const { updateManifestName, updateProvider } = require('../electron/update-config.cjs');

/** 创建不安装程序的更新器替身，让测试决定何时结束下载。
 * @return {object} 更新器、下载控制及调用计数。
 */
function fixture() {
  const engine = new EventEmitter(); const download = Promise.withResolvers(); let checks = 0; let installs = 0;
  const info = { version: '1.2.3', files: [{ url: 'ACodex-1.2.3-win-x64.exe', size: 10, isAdminRightsRequired: true, sha512: Buffer.alloc(64, 1).toString('base64') }] };
  engine.checkForUpdates = async () => { checks++; return { isUpdateAvailable: true, updateInfo: info }; };
  engine.downloadUpdate = () => download.promise; engine.quitAndInstall = (silent, runAfter) => { assert.equal(silent, false); assert.equal(runAfter, true); installs++; };
  return { engine, download, info, checks: () => checks, installs: () => installs };
}

test('各架构通道不覆盖，固定发布目录且不接受预发布或任意地址', () => {
  assert.equal(updateManifestName('win32', 'x64'), 'latest-x64.yml'); assert.equal(updateManifestName('win32', 'arm64'), 'latest-arm64.yml');
  assert.equal(updateManifestName('darwin', 'arm64'), 'latest-arm64-mac.yml'); assert.equal(updateManifestName('linux', 'arm64'), 'latest-arm64-linux-arm64.yml');
  assert.equal(new Set(['win32','darwin','linux'].flatMap(platform => ['x64','arm64'].map(arch => updateManifestName(platform, arch)))).size, 6);
  assert.equal(updateProvider('1.2.3', 'x64').url, 'https://github.com/yujiady/ACodex/releases/download/v1.2.3/');
  assert.throws(() => updateProvider('1.2.3-beta.1', 'x64')); assert.throws(() => updateProvider('https://example.com', 'x64'));
});

test('校验后才能安装，重复检查复用下载，任务忙碌和保存失败不会重启', async () => {
  const fake = fixture(); let busy = true; let persisted = false; let savingFails = true; const scheduled = [];
  const snapshots = [];
  const controller = createUpdateController({ current: '1.0.0', platform: 'win32', arch: 'x64',
    capability: async () => ({ kind: 'nsis' }), inspect: async () => ({ available: true, current: '1.0.0', latest: '1.2.3' }), factory: () => fake.engine,
    notify: state => snapshots.push(state), canRestart: () => !busy,
    prepareRestart: async () => { if (savingFails) throw new Error('disk full'); persisted = true; }, schedule: callback => scheduled.push(callback)
  });
  await Promise.all([controller.check(), controller.check()]); assert.equal(fake.checks(), 0); assert.equal(controller.status().phase, 'available');
  await assert.rejects(() => controller.start(), /停止当前任务/); busy = false;
  await Promise.all([controller.start(), controller.start()]); assert.equal(fake.checks(), 1); assert.equal(controller.status().phase, 'downloading');
  fake.engine.emit('download-progress', { percent: 30, transferred: 3, total: 10 }); assert.equal(controller.status().percent, 30);
  await assert.rejects(() => controller.install(), /尚未下载/);
  fake.download.resolve(['verified.exe']); await new Promise(setImmediate); assert.equal(controller.status().phase, 'downloaded'); assert.equal(fake.installs(), 0);
  await controller.check(); assert.equal(fake.checks(), 1);
  busy = true; await assert.rejects(() => controller.install(), /停止当前任务/); busy = false;
  await assert.rejects(() => controller.install(), /disk full/); assert.equal(controller.status().phase, 'downloaded'); assert.equal(fake.installs(), 0);
  savingFails = false; await controller.install(); assert.equal(persisted, true); assert.equal(controller.status().phase, 'installing'); assert.equal(fake.installs(), 0);
  await controller.install(); assert.equal(scheduled.length, 1); scheduled[0](); assert.equal(fake.installs(), 1);
  assert(snapshots.every((state, i) => i === 0 || state.sequence > snapshots[i - 1].sequence));
});

test('三系统两种架构均可完成校验与安装事务，拒绝其他架构清单', async () => {
  for (const platform of ['win32', 'darwin', 'linux']) {for (const arch of ['x64', 'arm64']) {
    const fake = fixture();
    const osName = { win32: 'win', darwin: 'mac', linux: 'linux' }[platform];
    const extension = { win32: 'exe', darwin: 'zip', linux: 'AppImage' }[platform];
    fake.info.files[0].url = `ACodex-1.2.3-${osName}-${arch}.${extension}`;
    const calls = []; fake.engine.quitAndInstall = (...args) => calls.push(args);
    const controller = createUpdateController({ current: '1.0.0', platform, arch, capability: async () => ({ kind: { win32: 'nsis', darwin: 'mac', linux: 'appimage' }[platform] }), factory: () => fake.engine, inspect: async () => ({ available: true, latest: '1.2.3' }), schedule: callback => callback() });
    await controller.check(); await controller.start(); fake.download.resolve(['verified']);
    await new Promise(setImmediate);
    assert.deepEqual(calls, [[platform !== 'win32', true]], `${platform}/${arch}`);
    fake.info.files[0].url = `ACodex-1.2.3-${osName}-${arch === 'x64' ? 'arm64' : 'x64'}.${extension}`;
    assert.throws(() => validateUpdateInfo(fake.info, { platform, arch, version: '1.2.3' }), /架构/);
  }}
});

test('摘要失败或清单架构不匹配时不能显示可安装，允许失败后重新检查', async () => {
  const fake = fixture(); const controller = createUpdateController({ current: '1.0.0', platform: 'win32', arch: 'x64', capability: async () => ({ kind: 'nsis' }), factory: () => fake.engine, inspect: async () => ({ available: true, latest: '1.2.3' }) });
  await controller.check(); await controller.start(); fake.download.reject(new Error('sha512 mismatch')); await new Promise(setImmediate);
  assert.equal(controller.status().phase, 'error'); await assert.rejects(() => controller.install(), /尚未下载/); assert.equal(fake.installs(), 0);
  fake.info.files[0].url = 'ACodex-1.2.3-win-arm64.exe'; await controller.check(); await controller.start(); assert.equal(controller.status().phase, 'error');
  assert.throws(() => validateUpdateInfo({ ...fake.info, version: '0.0.1' }, { version: '1.2.3', platform: 'win32', arch: 'x64' }), /版本/);
});

test('开发模式和不支持的安装形式只提供明确的手动更新原因', async () => {
  assert.equal((await updateCapability({ app: { isPackaged: false }, platform: 'win32' })).kind, 'manual');
  const controller = createUpdateController({ current: '1.0.0', capability: async () => ({ kind: 'manual', reason: 'manual required' }), inspect: async () => ({ available: true, latest: '1.2.3', url: 'https://github.com/yujiady/ACodex/releases/latest' }) });
  assert.equal((await controller.check()).phase, 'manual'); assert.equal(controller.status().reason, 'manual required');
  await assert.rejects(() => controller.start(), /manual required/);
});

test('立即更新才下载，校验成功后自动保存并安装，重复点击不重复安装', async () => {
  const fake = fixture(); let saved = 0; const scheduled = [];
  const controller = createUpdateController({ current: '1.0.0', platform: 'win32', arch: 'x64', capability: async () => ({ kind: 'nsis' }), inspect: async () => ({ available: true, current: '1.0.0', latest: '1.2.3' }), factory: () => fake.engine, prepareRestart: async () => { saved++; }, schedule: callback => scheduled.push(callback) });
  await controller.check(); assert.equal(fake.checks(), 0); assert.equal(saved, 0);
  assert.equal(controller.status().visibleInstaller, true);
  await Promise.all([controller.start(), controller.start()]); assert.equal(fake.checks(), 1);
  fake.download.resolve(['verified.exe']); await new Promise(setImmediate);
  assert.equal(controller.status().phase, 'installing'); assert.equal(saved, 1); assert.equal(scheduled.length, 1);
  await controller.start(); assert.equal(scheduled.length, 1); scheduled[0](); assert.equal(fake.installs(), 1);
});

test('非 Windows 更新仍使用平台更新器的自动安装模式', async () => {
  const fake = fixture(); const scheduled = []; let installed = false;
  fake.info.files[0].url = 'ACodex-1.2.3-linux-x64.AppImage';
  fake.engine.quitAndInstall = (silent, runAfter) => { assert.equal(silent, true); assert.equal(runAfter, true); installed = true; };
  const controller = createUpdateController({ current: '1.0.0', platform: 'linux', arch: 'x64', capability: async () => ({ kind: 'appimage' }), inspect: async () => ({ available: true, latest: '1.2.3' }), factory: () => fake.engine, schedule: callback => scheduled.push(callback) });
  await controller.check(); await controller.start(); fake.download.resolve(['verified.AppImage']);
  await new Promise(setImmediate);
  assert.equal(controller.status().visibleInstaller, false); assert.equal(controller.status().phase, 'installing');
  scheduled[0](); assert.equal(installed, true);
});

test('官方差分下载器只请求变化字节、复用旧文件，并校验合成后的 SHA512', async context => {
  const { GenericDifferentialDownloader } = require('electron-updater/out/differentialDownloader/GenericDifferentialDownloader');
  const { CancellationToken } = require('builder-util-runtime');
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'acodex-diff-')); context.after(() => fs.rm(folder, { recursive: true, force: true }));
  const oldBytes = Buffer.from('AAAABBBBCCCC'); const newBytes = Buffer.from('AAAAZZZZCCCC'); const ranges = [];
  const server = http.createServer((request, response) => {
    ranges.push(request.headers.range); const [, begin, end] = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range);
    const data = newBytes.subarray(Number(begin), Number(end) + 1);
    response.writeHead(206, { 'Content-Length': data.length, 'Content-Range': `bytes ${begin}-${end}/${newBytes.length}`, 'Accept-Ranges': 'bytes' }); response.end(data);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); context.after(() => {server.closeAllConnections(); server.close();});
  await fs.writeFile(path.join(folder, 'old'), oldBytes);
  const executor = { createRequest: (options, callback) => http.request(options, callback), addErrorAndTimeoutHandlers: (request, reject) => {request.on('error', reject); request.setTimeout(5000, () => request.destroy(new Error('timeout')));} };
  const logger = { info() {}, warn() {}, error() {} };
  const options = { oldFile: path.join(folder, 'old'), newFile: path.join(folder, 'new'), newUrl: new URL(`http://127.0.0.1:${server.address().port}/installer`), logger, isUseMultipleRangeRequest: false, cancellationToken: new CancellationToken() };
  const map = checksums => ({ version: '2', files: [{ name: 'file', offset: 0, sizes: [4,4,4], checksums }] });
  const digest = createHash('sha512').update(newBytes).digest('base64');
  await new GenericDifferentialDownloader({ size: 12, sha512: digest }, executor, options).download(map(['a','b','c']), map(['a','z','c']));
  assert.deepEqual(ranges, ['bytes=4-7']); assert.deepEqual(await fs.readFile(options.newFile), newBytes);
  await assert.rejects(() => new GenericDifferentialDownloader({ size: 12, sha512: Buffer.alloc(64).toString('base64') }, executor, { ...options, newFile: path.join(folder, 'corrupt') }).download(map(['a','b','c']), map(['a','z','c'])), /checksum|sha512/i);
});
