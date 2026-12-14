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

test('DEB 依赖同时满足 24.04 起的 t64 改名与旧发行版包名', () => {
  const depends = manifest.build.deb.depends;
  // fpm 原样写入 Depends 字段，每个条目只能是包名或“新名 | 旧名”的备选表达式。
  for (const entry of depends) assert.match(entry, /^[a-z0-9][a-z0-9+.-]*(?: \| [a-z0-9][a-z0-9+.-]*)?$/, entry);
  assert(depends.includes('libgtk-3-0t64 | libgtk-3-0'));
  assert(depends.includes('libatspi2.0-0t64 | libatspi2.0-0'));
  // 沙箱所需的系统组件必须由安装包声明，否则 .deb 安装后命令无法执行。
  for (const name of ['bubblewrap', 'socat']) assert(depends.includes(name));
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
