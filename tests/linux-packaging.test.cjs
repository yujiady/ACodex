const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Arch } = require('builder-util');
const { Platform } = require('app-builder-lib');
const { PlatformPackager } = require('app-builder-lib/out/platformPackager');
const FpmTarget = require('app-builder-lib/out/targets/FpmTarget').default;
const manifest = require('../package.json');
const { linuxArtifactName } = require('../scripts/build.cjs');
const { expectedAssets } = require('../scripts/release.cjs');

test('DEB 元数据通过实际打包器校验，具备维护者邮箱和项目主页', async () => {
  const target = {
    packager: {
      appInfo: { computePackageUrl: async () => manifest.homepage, linuxPackageName: manifest.name },
      info: { metadata: manifest }
    },
    options: { ...manifest.build.linux, ...manifest.build.deb }
  };
  const metadata = await FpmTarget.prototype.computeFpmMetaInfoOptions.call(target);
  assert.equal(metadata.maintainer, `${manifest.author.name} <${manifest.author.email}>`);
  assert.match(manifest.author.email, /^[^\s@]+@[^\s@]+\.[^\s@]+$/);
  assert.equal(metadata.url, 'https://github.com/yujiady/ACodex');
  // 保留对原始故障的负向校验，确保夹具确实执行了打包器的邮箱检查。
  target.packager.info.metadata = { ...manifest, author: { name: manifest.author.name } };
  await assert.rejects(() => FpmTarget.prototype.computeFpmMetaInfoOptions.call(target), /email/);
});

test('Linux 两种架构的真实命名展开均匹配发布清单，更新清单可直接引用原文件', () => {
  const expected = expectedAssets('v1.2.3');
  for (const arch of ['x64', 'arm64']) {
    const packager = {
      config: manifest.build,
      platformSpecificBuildOptions: { ...manifest.build.linux, artifactName: linuxArtifactName(arch) },
      appInfo: { sanitizedProductName: manifest.build.productName, version: '1.2.3' },
      platform: Platform.LINUX
    };
    for (const method of ['artifactPatternConfig', 'computeArtifactName', 'expandMacro']) packager[method] = PlatformPackager.prototype[method];
    for (const extension of ['AppImage', 'deb']) {
      const name = PlatformPackager.prototype.expandArtifactNamePattern.call(packager, {}, extension, Arch[arch]);
      assert(expected.some(entry => entry.group === `ACodex-installers-linux-${arch}` && entry.name === name), name);
      if (extension === 'AppImage') assert(expected.some(entry => entry.name === name.replace(/\.AppImage$/, '.run')));
    }
  }
  assert.throws(() => linuxArtifactName('ia32'), /仅支持/);
});
