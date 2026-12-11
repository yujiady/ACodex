const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { Arch } = require('builder-util');
const { Platform } = require('app-builder-lib');
const { PlatformPackager } = require('app-builder-lib/out/platformPackager');
const { packagedExecutable, windowsPackagedExecutable } = require('./packaged-app.cjs');

test('六种目标的验收路径与实际打包器输出一致', () => {
  const root = path.resolve(__dirname, '..');
  for (const [platform, target, directory, executable] of [
    ['win32', Platform.WINDOWS, 'windows', 'ACodex.exe'],
    ['darwin', Platform.MAC, 'macos', path.join('ACodex.app', 'Contents', 'MacOS', 'ACodex')],
    ['linux', Platform.LINUX, 'linux', 'acodex']
  ]) {for (const arch of ['x64', 'arm64']) {
    const packager = { packagerOptions: {}, platform: target, platformSpecificBuildOptions: {} };
    const output = path.join(root, 'artifacts', 'build', directory, arch);
    const actualDirectory = PlatformPackager.prototype.computeAppOutDir.call(packager, output, Arch[arch]);
    assert.equal(packagedExecutable(root, platform, arch), path.join(actualDirectory, executable));
  }}
  assert.throws(() => packagedExecutable(root, 'unsupported', 'x64'), /不支持/);
});

test('Windows 两种架构的验收路径与实际打包器输出一致', () => {
  const root = path.resolve(__dirname, '..');
  const packager = { packagerOptions: {}, platform: Platform.WINDOWS, platformSpecificBuildOptions: {} };
  for (const arch of ['x64', 'arm64']) {for (const local of [false, true]) {
    const output = local ? path.join(root, 'artifacts', 'build', 'local') : path.join(root, 'artifacts', 'build', 'windows', arch);
    const actualDirectory = PlatformPackager.prototype.computeAppOutDir.call(packager, output, Arch[arch]);
    assert.equal(windowsPackagedExecutable(root, arch, local), path.join(actualDirectory, 'ACodex.exe'));
  }}
  assert.notEqual(windowsPackagedExecutable(root, 'x64'), windowsPackagedExecutable(root, 'arm64'));
});

test('验收拒绝不支持的架构，避免误测其它架构的安装包', () => {
  assert.throws(() => windowsPackagedExecutable(__dirname, 'ia32'), /不支持/);
});
