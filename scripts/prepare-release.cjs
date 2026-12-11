const fs = require('node:fs/promises');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const releaseTargets = [
  { platform: 'windows', flag: '--win', arch: 'x64', runner: 'windows-2022' },
  { platform: 'windows', flag: '--win', arch: 'arm64', runner: 'windows-11-arm' },
  { platform: 'macos', flag: '--mac', arch: 'x64', runner: 'macos-15-intel' },
  { platform: 'macos', flag: '--mac', arch: 'arm64', runner: 'macos-15' },
  { platform: 'linux', flag: '--linux', arch: 'x64', runner: 'ubuntu-22.04', fusePackage: 'libfuse2' },
  { platform: 'linux', flag: '--linux', arch: 'arm64', runner: 'ubuntu-24.04-arm', fusePackage: 'libfuse2t64' }
];
/** 校验标签，拒绝路径、命令字符及不规范的语义版本。
 * @param {string} tag v 前缀的版本标签。
 * @return {object} 安装包版本与预发布标记。
 * @throws {Error} 标签格式无效。
 */
function parseReleaseTag(tag) {
  const match = /^v((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?)$/.exec(tag || '');
  if (!match || match[0] !== tag || match[2]?.split('.').some(part => /^\d+$/.test(part) && part.length > 1 && part.startsWith('0'))) throw new Error('标签必须为 v1.0.0 或 v1.0.0-beta.1 形式');
  return { version: match[1], prerelease: Boolean(match[2]) };
}
/** 校验完整提交号。仓库可能是 SHA-1（40 位）或 SHA-256（64 位）对象格式，
 * 两种都要接受，不能只认 40 位而让 SHA-256 仓库在发版入口失败。
 * @param {string} value 待校验的提交号。
 * @return {boolean} 是否为小写十六进制的完整提交号。
 */
function isCommitSha(value) {
  return typeof value === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value);
}
/** 在 CI 临时检出目录写入标签版本，不修改标签或生成 Git 提交。
 * @param {string} tag 发布标签。
 * @param {string} root 项目根目录。
 * @return {Promise<object>} 准备后的版本元数据。
 * @throws {Error} 清单损坏或锁文件不匹配。
 */
async function prepareRelease(tag, root = path.resolve(__dirname, '..')) {
  const metadata = parseReleaseTag(tag);
  const manifestPath = path.join(root, 'package.json');
  const lockPath = path.join(root, 'package-lock.json');
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  const lock = JSON.parse(await fs.readFile(lockPath, 'utf8'));
  if (manifest.name !== 'acodex' || lock.name !== manifest.name || !lock.packages?.['']) throw new Error('项目与 npm 锁文件不匹配');
  manifest.version = metadata.version;
  lock.version = metadata.version;
  lock.packages[''].version = metadata.version;
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  await fs.writeFile(lockPath, JSON.stringify(lock, null, 2) + '\n');
  return metadata;
}
/** 准备当前工作流，并将固定的构建矩阵与提交号交给后续任务。
 * @return {Promise<void>} 元数据输出完成。
 * @throws {Error} 标签无效、Git 不可用或写入失败。
 */
async function main() {
  // 普通提交也运行完整构建，但不能把 main 或 PR 引用误写成应用版本。
  const checkOnly = process.argv.includes('--check');
  const metadata = checkOnly
    ? { version: require('../package.json').version, prerelease: false }
    : await prepareRelease(process.env.RELEASE_TAG || process.env.GITHUB_REF_NAME);
  const sha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  if (!isCommitSha(sha)) throw new Error('无法确认构建提交');
  if (process.env.GITHUB_OUTPUT) await fs.appendFile(process.env.GITHUB_OUTPUT, `version=${metadata.version}\nprerelease=${metadata.prerelease}\nsha=${sha}\nmatrix=${JSON.stringify({ include: releaseTargets })}\n`);
  console.log(`${checkOnly ? '检查构建' : '准备发布'} ACodex ${metadata.version}，提交 ${sha}`);
}
if (require.main === module) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
module.exports = { parseReleaseTag, isCommitSha, prepareRelease, releaseTargets };
