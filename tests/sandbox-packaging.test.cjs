const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const { sandboxAssets, verifyBinary } = require('../scripts/sandbox-assets.cjs');
const { platformConfig, sandboxHelperPaths } = require('../electron/sandbox-platform.cjs');
const manifest = require('../package.json');
const root = path.resolve(__dirname, '..');

test('三平台资源互斥，macOS 使用系统沙箱且不携带外部助手', () => {
  assert.deepEqual(sandboxAssets('win32', 'x64'), ['srt-win.exe']);
  assert.deepEqual(sandboxAssets('linux', 'arm64'), ['apply-seccomp', 'rg']);
  assert.deepEqual(sandboxAssets('darwin', 'arm64'), []);
  assert.throws(() => sandboxAssets('win32', 'ia32'));
  const resources = path.join(root, 'resources');
  assert.deepEqual(platformConfig({ platform: 'darwin', arch: 'arm64', packaged: true, resources }), {});
  assert.equal(platformConfig({ platform: 'win32', arch: 'arm64', packaged: true, resources }).windows.srtWin.path, path.join(resources, 'sandbox', 'srt-win.exe'));
  assert.equal(platformConfig({ platform: 'linux', arch: 'x64', packaged: true, resources }).seccomp.applyPath, path.join(resources, 'sandbox', 'apply-seccomp'));
});
test('打包后的助手路径单独列出，用于放行被主目录读拒绝遮蔽的二进制', () => {
  const resources = path.join(root, 'resources');
  const sandbox = path.join(resources, 'sandbox');
  assert.deepEqual(sandboxHelperPaths(platformConfig({ platform: 'linux', arch: 'x64', packaged: true, resources })), [path.join(sandbox, 'apply-seccomp'), path.join(sandbox, 'rg')]);
  assert.deepEqual(sandboxHelperPaths(platformConfig({ platform: 'win32', arch: 'x64', packaged: true, resources })), [path.join(sandbox, 'srt-win.exe')]);
  // macOS 使用系统沙箱，没有需要额外放行的助手。
  assert.deepEqual(sandboxHelperPaths(platformConfig({ platform: 'darwin', arch: 'arm64', packaged: true, resources })), []);
});
test('实际 x64/arm64 沙箱二进制格式正确，跨平台或跨架构混入会被拒绝', async () => {
  for (const arch of ['x64', 'arm64']) {
    const win = path.join(root, 'node_modules/@anthropic-ai/sandbox-runtime/vendor/srt-win', arch, 'srt-win.exe');
    const linux = path.join(root, 'node_modules/@anthropic-ai/sandbox-runtime/vendor/seccomp', arch, 'apply-seccomp');
    const rg = path.join(root, 'node_modules/@vscode/ripgrep-universal/bin', `linux-${arch}`, 'rg');
    await verifyBinary(win, 'win32', arch); await verifyBinary(linux, 'linux', arch); await verifyBinary(rg, 'linux', arch);
    await assert.rejects(() => verifyBinary(win, 'linux', arch));
    await assert.rejects(() => verifyBinary(win, 'win32', arch === 'x64' ? 'arm64' : 'x64'));
  }
});
test('安装器集成初始化和 Linux 系统依赖，不把多平台二进制当生产依赖打包', async () => {
  assert.equal(manifest.build.nsis.perMachine, true);
  assert(manifest.build.deb.depends.includes('bubblewrap')); assert(manifest.build.deb.depends.includes('socat'));
  assert(!manifest.dependencies['@vscode/ripgrep-universal']); assert(manifest.devDependencies['@vscode/ripgrep-universal']);
  for (const dir of ['srt-win', 'seccomp']) assert(manifest.build.files.includes(`!node_modules/@anthropic-ai/sandbox-runtime/vendor/${dir}/**/*`));
  const nsis = await fs.readFile(path.join(root, manifest.build.nsis.include), 'utf8');
  assert(nsis.includes('!macro customInstall')); assert(nsis.includes('srt-win.exe" install')); assert(nsis.includes('Abort'));
});
