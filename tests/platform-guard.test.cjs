const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const sourceExtensions = new Set(['.cjs', '.js', '.mjs']);
const ignored = new Set(['node_modules', '.git', 'artifacts', 'test-output', 'dist', 'out', 'release']);

/** 递归收集源码文件。
 * @param {string} dir 起始目录。
 * @param {Array<string>} out 收集结果。
 * @return {Array<string>} 文件绝对路径。
 */
function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ignored.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

/** 判断相对说明符在磁盘上是否存在，且每一级名称大小写完全一致。
 * Windows 与 macOS 的文件系统不区分大小写，Linux 区分；
 * 这里按目录项逐级比对，才能在任何平台上发现只在 Linux 报错的引用。
 * @param {string} fromFile 引用所在文件。
 * @param {string} spec 相对说明符。
 * @return {string|null} 实际大小写不一致的路径片段，完全一致时返回 null。
 */
function caseMismatch(fromFile, spec) {
  const base = path.resolve(path.dirname(fromFile), spec);
  const candidates = [base, `${base}.cjs`, `${base}.js`, `${base}.mjs`, path.join(base, 'index.cjs'), path.join(base, 'index.js')];
  const target = candidates.find(candidate => fs.existsSync(candidate));
  if (!target) return null;
  let cursor = root;
  for (const part of path.relative(root, target).split(path.sep)) {
    if (!fs.readdirSync(cursor).includes(part)) return path.join(path.relative(root, cursor), part);
    cursor = path.join(cursor, part);
  }
  return null;
}

test('相对模块引用的文件名大小写与磁盘一致，避免只在 Linux 报找不到模块', () => {
  const problems = [];
  const patterns = [/require\(\s*'(\.[^']*)'\s*\)/g, /require\(\s*"(\.[^"]*)"\s*\)/g, /from\s+'(\.[^']*)'/g];
  for (const file of walk(root)) {
    if (!sourceExtensions.has(path.extname(file))) continue;
    const text = fs.readFileSync(file, 'utf8');
    for (const pattern of patterns) {
      for (const match of text.matchAll(pattern)) {
        const mismatch = caseMismatch(file, match[1]);
        if (mismatch) problems.push(`${path.relative(root, file)} 引用 ${match[1]}，磁盘上是 ${mismatch}`);
      }
    }
  }
  assert.deepEqual(problems, []);
});

test('shell 脚本使用 LF 换行，Unix 上保留可执行位', async () => {
  const scripts = walk(root).filter(file => /\.(sh|command)$/.test(file));
  assert(scripts.length > 0, '应至少存在一个 shell 脚本');
  for (const file of scripts) {
    const bytes = await fsp.readFile(file);
    assert(!bytes.includes(Buffer.from('\r\n')), `${path.relative(root, file)} 含 CRLF，Unix 上会执行失败`);
    if (process.platform === 'win32') continue;
    const stat = await fsp.stat(file);
    assert(stat.mode & 0o111, `${path.relative(root, file)} 缺少可执行位`);
  }
});

test('打包配置引用的平台资源在安装依赖后确实存在', async t => {
  if (!fs.existsSync(path.join(root, 'node_modules'))) return t.skip('未安装依赖，跳过打包资源检查');
  const { build } = require('../package.json');
  const references = [
    ...build.win.extraResources.map(entry => entry.from),
    ...build.linux.extraResources.map(entry => entry.from)
  ];
  assert(references.length > 0, '应声明平台专属资源');
  for (const reference of references) {
    // 逐架构展开 ${arch}，任一架构缺失都会让对应平台的构建在打包阶段失败。
    for (const arch of ['x64', 'arm64']) {
      const file = path.join(root, reference.replace('${arch}', arch));
      assert(fs.existsSync(file), `缺少打包资源 ${reference.replace('${arch}', arch)}`);
    }
  }
  for (const entry of build.files.filter(file => file.startsWith('build/'))) {
    assert(fs.existsSync(path.join(root, entry)), `缺少打包文件 ${entry}`);
  }
});

test('应用图标是正方形且不小于 256 像素，打包器才能生成 ico 与 icns', async () => {
  const icon = await fsp.readFile(path.join(root, 'build', 'icon.png'));
  // 直接读 PNG 的 IHDR，避免为一次校验引入图像解码依赖。
  assert.equal(icon.subarray(1, 4).toString('ascii'), 'PNG', 'build/icon.png 不是 PNG');
  const width = icon.readUInt32BE(16);
  const height = icon.readUInt32BE(20);
  assert.equal(width, height, `图标必须是正方形，当前 ${width}×${height}`);
  assert(width >= 256, `图标边长至少 256，当前 ${width}`);
});

test('三平台目标与产物命名都按系统架构区分，避免更新清单互相覆盖', () => {
  const { build } = require('../package.json');
  for (const platform of ['win', 'mac', 'linux']) {
    assert(Array.isArray(build[platform].target) && build[platform].target.length, `${platform} 未声明打包目标`);
  }
  assert.match(build.artifactName, /\$\{os\}/, 'artifactName 必须包含 ${os}');
  assert.match(build.artifactName, /\$\{arch\}/, 'artifactName 必须包含 ${arch}');
});

test('代码引用的第三方包都已声明，不依赖安装树的提升结果', () => {
  const pkg = require('../package.json');
  const declared = new Set([...Object.keys(pkg.dependencies || {}), ...Object.keys(pkg.devDependencies || {})]);
  const problems = [];
  for (const file of walk(root)) {
    if (!sourceExtensions.has(path.extname(file))) continue;
    for (const match of fs.readFileSync(file, 'utf8').matchAll(/require\(\s*'([^'.][^']*)'\s*\)/g)) {
      const specifier = match[1];
      if (specifier.startsWith('node:')) continue;
      const name = specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0];
      if (!declared.has(name)) problems.push(`${path.relative(root, file)} 引用了未声明的 ${name}`);
    }
  }
  // 未声明的包只是因为 npm 恰好把它提升到顶层才可用，换一台机器或换一次安装就可能解析失败，
  // 而失败点往往在打包阶段，等于要到发版时才暴露。
  assert.deepEqual([...new Set(problems)], []);
});
