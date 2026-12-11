const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { createReadStream } = require('node:fs');
const { spawnSync } = require('node:child_process');
const { parseReleaseTag, releaseTargets } = require('./prepare-release.cjs');
const { RELEASE_REPOSITORY, updateManifestName } = require('../electron/update-config.cjs');
const { readPreparedNotes } = require('./release-notes.cjs');
/** 流式计算安装包校验和，避免同时读取多平台大文件占满 CI 内存。
 * @param {string} file 安装包路径。
 * @return {Promise<string>} SHA256 十六进制校验和。
 * @throws {Error} 文件无法读取。
 */
async function hashFile(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
/** 列出可公开的安装包及更新附件，源码归档不属于公开发行内容。
 * @param {string} tag 发布标签。
 * @return {Array<object>} 文件名、构建组和展示标签。
 * @throws {Error} 标签格式无效。
 */
function expectedAssets(tag) {
  const { version } = parseReleaseTag(tag);
  const installers = releaseTargets.flatMap(({ platform, arch }) => (platform === 'windows' ? ['exe'] : platform === 'macos' ? ['dmg','zip'] : ['AppImage','deb','run']).map(extension => ({
    group: `ACodex-installers-${platform}-${arch}`, name: `ACodex-${version}-${{ windows: 'win', macos: 'mac', linux: 'linux' }[platform]}-${arch}.${extension}`, label: `${{ windows: 'Windows', macos: 'macOS', linux: 'Linux' }[platform]} ${arch}`
  })));
  const updates = releaseTargets.flatMap(({ platform, arch }) => {
    const group = `ACodex-installers-${platform}-${arch}`;
    const metadata = { group, name: updateManifestName({ windows: 'win32', macos: 'darwin', linux: 'linux' }[platform], arch), platform, arch };
    const blockmap = platform === 'windows' ? `ACodex-${version}-win-${arch}.exe.blockmap` : platform === 'macos' ? `ACodex-${version}-mac-${arch}.zip.blockmap` : '';
    return blockmap ? [metadata, { group, name: blockmap }] : [metadata];
  });
  return [...installers, ...updates];
}
/** 校验矩阵产物与各组校验和，生成完整附件集和下载说明。
 * @param {object} options 根目录、标签、仓库标识和人工更新内容 changes。
 * @return {Promise<object>} 待上传文件与 Release 描述。
 * @throws {Error} 缺少产物、存在链接或校验和不匹配。
 */
async function prepareAssets({ root = path.resolve(__dirname, '..'), tag, repository, changes = '' }) {
  const metadata = parseReleaseTag(tag);
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository || '')) throw new Error('GitHub 仓库标识无效');
  const entries = expectedAssets(tag);
  const output = path.join(root, 'artifacts', 'publish');
  const files = [];
  const sums = [];
  const rows = [];
  // 在复制或调用 GitHub 之前完整校验，缺任何一种架构都不能公开发行版。
  const data = [];
  for (const entry of entries) {
    const directory = path.join(root, 'artifacts', 'downloaded', entry.group);
    const file = path.join(directory, entry.name);
    const stat = await fs.lstat(file);
    if (!stat.isFile()) throw new Error(`附件不是普通文件：${entry.name}`);
    if (!stat.size) throw new Error(`附件为空：${entry.name}`);
    const hash = await hashFile(file);
    const checksum = await fs.readFile(path.join(directory, 'SHA256SUMS.txt'), 'utf8');
    if (!checksum.split(/\r?\n/).includes(`${hash}  ${entry.name}`)) throw new Error(`附件校验失败：${entry.name}`);
    data.push({ entry, file, hash });
  }
  // 清单摘要不仅要自洽，还要与即将上传的实际安装包匹配，拒绝陈旧或跨架构的清单。
  for (const { entry, file } of data) {
    if (entry.name.endsWith('.yml')) {
      const { load } = require('js-yaml');
      const info = load(await fs.readFile(file, 'utf8'));
      if (info?.version !== metadata.version || !Array.isArray(info.files) || !info.files.length) throw new Error(`更新清单版本无效：${entry.name}`);
      if (entry.platform === 'windows' && info.files.some(item => item.isAdminRightsRequired !== true)) throw new Error(`更新清单缺少系统安装授权标记：${entry.name}`);
      const platformName = { windows: 'win', macos: 'mac', linux: 'linux' }[entry.platform];
      for (const item of info.files) {
        const target = data.find(record => record.entry.group === entry.group && record.entry.name === item.url);
        if (!target || !item.url.startsWith(`ACodex-${metadata.version}-${platformName}-${entry.arch}.`) || !/\.(exe|dmg|zip|AppImage|deb)$/.test(item.url)) throw new Error(`更新清单引用了不匹配的安装包：${entry.name}`);
        const digest = createHash('sha512');
        for await (const chunk of createReadStream(target.file)) digest.update(chunk);
        if ((await fs.stat(target.file)).size !== item.size || digest.digest('base64') !== item.sha512) throw new Error(`更新清单摘要不匹配：${entry.name}`);
      }
    }
  }
  await fs.mkdir(output, { recursive: true });
  for (const { entry, file, hash } of data) {
    const target = path.join(output, entry.name);
    await fs.copyFile(file, target);
    if (await hashFile(target) !== hash) throw new Error(`复制过程中附件发生变化：${entry.name}`);
    files.push(target);
    sums.push(`${hash}  ${entry.name}`);
    if (entry.label) rows.push(`| ${entry.label} | [${entry.name}](https://github.com/${repository}/releases/download/${tag}/${encodeURIComponent(entry.name)}) |`);
  }
  const checksums = path.join(output, 'SHA256SUMS.txt');
  await fs.writeFile(checksums, sums.join('\n') + '\n');
  files.push(checksums);
  const notes = path.join(output, 'release-notes.md');
  if (!changes.trim()) throw new Error('缺少更新内容，请在 CHANGELOG.md 中填写对应版本说明');
  await fs.writeFile(notes, `# ACodex ${metadata.version}\n\n## 更新内容\n\n<!-- acodex:changes:start -->\n${changes.trim()}\n<!-- acodex:changes:end -->\n\n## 下载安装\n\n下载对应系统与架构的安装包。Windows 安装器自动配置沙箱；Linux 优先使用 .run 或系统软件安装器打开 .deb；macOS 使用 .dmg。\n\n| 系统 / 架构 | 下载 |\n| --- | --- |\n${rows.join('\n')}\n\nSHA256SUMS.txt 用于核对下载完整性。当前自动构建未配置代码签名及 Apple 公证。\n`);
  return { ...metadata, files, notes, tag, repository };
}
/** 通过参数数组调用 GitHub CLI，不经 shell 解析标签或文件路径。
 * @param {string[]} args GitHub CLI 参数。
 * @param {string} token 本次请求所用令牌，私有校验与公开写入分开授权。
 * @return {object} 子进程的状态和输出。
 * @throws {Error} CLI 无法启动。
 */
function github(args, token = process.env.GH_TOKEN) {
  const result = spawnSync('gh', args, { encoding: 'utf8', shell: false, env: { ...process.env, GH_TOKEN: token } });
  if (result.error) throw result.error;
  return result;
}
/** 使用只读凭据核对构建标签仍指向本次构建的提交，避免发布标签已被移动的安装包。
 * 源码仓库与发布仓库可以是同一个公开仓库，此时只用同一令牌做只读校验。
 * @param {object} release 源仓库、标签与构建提交。
 * @param {Function} command 只读 GitHub CLI 调用器。
 * @return {void} 标签仍指向构建使用的提交。
 * @throws {Error} 仓库标识无效、标签移动或查询失败。
 */
function verifySourceRelease({ sourceRepository, tag, commit }, command = github) {
  parseReleaseTag(tag);
  if (!/^[\w.-]+\/[\w.-]+$/.test(sourceRepository || '')) throw new Error('源码仓库标识无效');
  if (!/^[a-f0-9]{40}$/.test(commit || '')) throw new Error('缺少预期的构建提交');
  const result = command(['api', `repos/${sourceRepository}/commits/${tag}`, '--jq', '.sha']);
  if (result.status !== 0) throw new Error('无法校验私有源码标签，请检查只读令牌权限');
  if (result.stdout.trim() !== commit) throw new Error('版本标签已移动，拒绝发布不匹配的构建');
}
/** 创建或续传草稿，仅在全部附件上传成功后将其公开。
 * @param {object} release 已校验的附件集及预期提交。
 * @param {Function} command 可替换的 GitHub CLI 调用器，供离线回归。
 * @return {void} 发布成功。
 * @throws {Error} 标签移动、已公开、上传失败或权限不足。
 */
function publishRelease(release, command = github) {
  const { tag, repository, files, notes, prerelease, draft = false } = release;
  parseReleaseTag(tag);
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository || '')) throw new Error('GitHub 仓库标识无效');
  const allowed = new Set([...expectedAssets(tag).map(entry => entry.name), 'SHA256SUMS.txt']);
  if (files.some(file => !allowed.has(path.basename(file)))) throw new Error('公开附件包含非安装包文件，拒绝上传');
  const checked = args => {
    const result = command(args);
    if (result.status !== 0) throw new Error(`GitHub 发布失败：${result.stderr || result.stdout || result.status}`);
    return result.stdout.trim();
  };
  const target = JSON.parse(checked(['api', `repos/${repository}`]));
  if (target.private !== false || !target.default_branch) throw new Error('发布目标必须是已初始化的公开仓库');
  // 空仓库也会返回默认分支名称，必须确认分支确有提交，避免上传完附件才发现标签无法创建。
  const publicCommit = checked(['api', `repos/${repository}/commits/${encodeURIComponent(target.default_branch)}`, '--jq', '.sha']);
  if (!/^[a-f0-9]{40}$/.test(publicCommit)) throw new Error('公开发布仓库尚未初始化，请先创建 README');
  const existing = command(['release', 'view', tag, '--repo', repository, '--json', 'isDraft']);
  if (existing.status === 0) {
    if (!JSON.parse(existing.stdout).isDraft) throw new Error('该版本已公开，不能覆盖；请使用新标签');
  }
  else if (!/release not found|HTTP 404|Not Found/i.test(existing.stderr || '')) throw new Error(`无法查询 Release：${existing.stderr}`);
  else {
    // --target 使用公开仓库自身的分支；GitHub 创建独立标签，不传输私有提交或历史。
    checked(['release', 'create', tag, '--repo', repository, '--target', publicCommit, '--draft', '--title', `ACodex ${tag.slice(1)}`, '--notes-file', notes]);
  }
  checked(['release', 'upload', tag, ...files, '--repo', repository, '--clobber']);
  checked(['release', 'edit', tag, '--repo', repository, '--notes-file', notes, `--prerelease=${prerelease}`, `--draft=${draft}`, ...(prerelease ? ['--latest=false'] : [])]);
}
/** 执行当前工作流的发布步骤。
 * @return {Promise<void>} 附件校验和远端发布完成。
 * @throws {Error} 元数据、附件或发布操作失败。
 */
async function main() {
  if (!process.env.GH_TOKEN) throw new Error('请配置 GH_TOKEN 发布令牌');
  const tag = process.env.RELEASE_TAG || process.env.GITHUB_REF_NAME;
  const root = path.resolve(__dirname, '..');
  const changes = await readPreparedNotes(root, tag);
  console.log(`使用 CHANGELOG.md 中 ${tag} 的更新内容。`);
  verifySourceRelease({ tag, sourceRepository: process.env.GITHUB_REPOSITORY, commit: process.env.RELEASE_COMMIT }, args => github(args, process.env.SOURCE_TOKEN || process.env.GH_TOKEN));
  const release = await prepareAssets({ root, tag, repository: RELEASE_REPOSITORY, changes });
  publishRelease({ ...release, draft: process.argv.includes('--draft') });
  console.log(`Release 已${process.argv.includes('--draft') ? '保存为草稿' : '公开'}：https://github.com/${release.repository}/releases/tag/${release.tag}`);
}
if (require.main === module) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
module.exports = { expectedAssets, prepareAssets, verifySourceRelease, publishRelease, main };
