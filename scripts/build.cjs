const fs = require('node:fs/promises');
const path = require('node:path');
const { runBuilder } = require('./builder-retry.cjs');
const { createHash } = require('node:crypto');
const { updateManifestName } = require('../electron/update-config.cjs');
const root = path.resolve(__dirname, '..');
/** 导出交付附件并计算实际导出文件摘要，Linux 可执行包需保留启动权限。
 * @param {string} source 构建产物路径。
 * @param {string} destination 最终交付路径。
 * @param {object} options 是否必须设置可执行权限。
 * @return {Promise<string>} 最终交付文件的 SHA256。
 * @throws {Error} 文件复制、权限设置或读取失败。
 */
async function copyArtifact(source, destination, { executable = false } = {}) {
  await fs.copyFile(source, destination);
  // 新建文件默认 0644，导出 AppImage/.run 时必须显式恢复直接启动所需的执行位。
  if (executable) await fs.chmod(destination, 0o755);
  const hash = createHash('sha256');
  for await (const chunk of require('node:fs').createReadStream(destination)) hash.update(chunk);
  return hash.digest('hex');
}
/** 固定 Linux 附件的架构名称，与发布清单和更新校验规则一致。
 * @param {string} arch 目标架构，支持 x64 和 arm64。
 * @return {string} 保留产品名、版本和扩展名宏的安装包命名模板。
 * @throws {Error} 目标架构不受支持。
 */
function linuxArtifactName(arch) {
  if (!['x64', 'arm64'].includes(arch)) throw new Error('仅支持 x64 或 arm64');
  // ${arch} 会被打包器按格式转换成 x86_64 或 amd64；固定已校验的架构值避免清单失配。
  return '${productName}-${version}-linux-' + arch + '.${ext}';
}
/** 将 AppImage 包装为带目录选择与内容校验的自解包安装器。
 * @param {string} appImage AppImage 的绝对路径。
 * @param {string} arch x64 或 arm64。
 * @return {Promise<string>} .run 安装器路径。
 */
async function makeLinuxInstaller(appImage, arch) {
  if (!['x64','arm64'].includes(arch)) throw new Error('安装器架构无效');
  const payload = await fs.readFile(appImage);
  const template = (await fs.readFile(path.join(__dirname, 'linux-installer.sh'), 'utf8')).replaceAll('\r\n', '\n').replaceAll('__ARCH__', arch).replace('__SHA256__', createHash('sha256').update(payload).digest('hex'));
  const output = appImage.replace(/\.AppImage$/, '.run');
  await fs.writeFile(output, Buffer.concat([Buffer.from(template.endsWith('\n') ? template : template + '\n'), payload]), { mode: 0o755 });
  return output;
}
/** 按单一平台与架构构建并导出安装包，避免不同运行时混入同一目录。
 * @param {string[]} args electron-builder 参数，每次只能选择一种平台和架构。
 * @return {Promise<void>} 构建与校验和生成完成。
 * @throws {Error} 参数冲突、构建失败或没有生成安装包。
 */
async function build(args) {
  const platforms = ['--win', '--mac', '--linux'].filter(flag => args.includes(flag));
  const architectures = ['--x64', '--arm64'].filter(flag => args.includes(flag));
  if (platforms.length > 1 || architectures.length > 1 || args.some(arg => /^--(all|ia32|armv7l|universal|dir|config\.directories\.output)/.test(arg))) throw new Error('请一次构建一个平台和架构，内部输出目录由 ACodex 管理');
  const flag = platforms[0] || { win32: '--win', darwin: '--mac', linux: '--linux' }[process.platform];
  if (!flag) throw new Error('当前系统不支持构建');
  const platform = { '--win': 'windows', '--mac': 'macos', '--linux': 'linux' }[flag];
  const arch = architectures[0]?.slice(2) || process.arch;
  if (!['x64', 'arm64'].includes(arch)) throw new Error('仅支持 x64 或 arm64');
  const internal = path.join(root, 'artifacts', 'build', platform, arch);
  const output = path.join(root, 'artifacts', 'installers', platform, arch);
  const forwarded = args.filter(arg => !['--win', '--mac', '--linux', '--x64', '--arm64'].includes(arg));
  const naming = platform === 'linux' ? [`--config.linux.artifactName=${linuxArtifactName(arch)}`] : [];
  await runBuilder(process.execPath, [require.resolve('electron-builder/cli.js'), '--publish', 'never', flag, `--${arch}`, ...forwarded, ...naming, `--config.directories.output=${internal}`], { cwd: root });
  await fs.mkdir(output, { recursive: true });
  const { version } = require('../package.json');
  if (platform === 'linux') for (const name of await fs.readdir(internal)) if (name.startsWith(`ACodex-${version}-`) && name.endsWith('.AppImage')) await makeLinuxInstaller(path.join(internal, name), arch);
  const names = await fs.readdir(internal);
  const installers = names.filter(name => name.startsWith(`ACodex-${version}-`) && /\.(exe|dmg|zip|AppImage|deb|run)$/.test(name));
  if (!installers.length) throw new Error('没有发现用户安装包');
  const manifest = updateManifestName({ windows: 'win32', macos: 'darwin', linux: 'linux' }[platform], arch);
  const blockmaps = platform === 'windows' ? [`ACodex-${version}-win-${arch}.exe.blockmap`] : platform === 'macos' ? [`ACodex-${version}-mac-${arch}.zip.blockmap`] : [];
  // 缺少清单或差分文件时立即失败，不能发布看似完整、实际无法更新的版本。
  for (const required of [manifest, ...blockmaps]) if (!names.includes(required)) throw new Error(`缺少更新附件：${required}`);
  const artifacts = [...installers, manifest, ...blockmaps];
  const sums = [];
  for (const name of artifacts) {
    const destination = path.join(output, name);
    const digest = await copyArtifact(path.join(internal, name), destination, { executable: platform === 'linux' && /\.(AppImage|run)$/.test(name) });
    sums.push(`${digest}  ${name}`);
  }
  await fs.writeFile(path.join(output, 'SHA256SUMS.txt'), sums.join('\n') + '\n');
  console.log(`用户安装包：${output}`);
}
if (require.main === module) {
  build(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
module.exports = { build, makeLinuxInstaller, linuxArtifactName, copyArtifact };
