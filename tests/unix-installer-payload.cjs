const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { packagedExecutable } = require('./packaged-app.cjs');
const { removeTempDir } = require('./temp-dir.cjs');
const execute = promisify(execFile);

/** 计算文件摘要，逐块读取以适应 ARM runner 的内存预算。
 * @param {string} file 待校验文件。
 * @return {Promise<string>} SHA256 十六进制摘要。
 * @throws {Error} 文件不可读。
 */
async function digest(file) {
  const hash = createHash('sha256');
  for await (const chunk of require('node:fs').createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

/** 比对解压后的应用和已验收构建，原生模块也必须原样随包交付。
 * @param {string} expected 已验收应用根目录，macOS 为 Contents。
 * @param {string} actual 最终交付载荷根目录。
 * @param {string} executable 相对根目录的主程序路径。
 * @param {string} resources 相对根目录的资源目录。
 * @return {Promise<void>} 所有关键文件一致。
 * @throws {Error} 程序、ASAR、工作进程或原生模块缺失或不一致。
 */
async function comparePayload(expected, actual, executable, resources) {
  const files = [executable, path.join(resources, 'app.asar')];
  const unpacked = path.join(resources, 'app.asar.unpacked');
  for (const file of ['sandbox-worker.cjs', 'document-parser.cjs', 'spreadsheet-parser.cjs']) files.push(path.join(unpacked, 'electron', file));
  // 整个解包依赖树应与构建相同，防止 ZIP/DMG/DEB 漏掉 .node 或间接依赖。
  const collect = async relative => {
    for (const entry of await fs.readdir(path.join(expected, relative), { withFileTypes: true })) {
      const child = path.join(relative, entry.name);
      if (entry.isDirectory()) await collect(child);
      else if (entry.isFile()) files.push(child);
    }
  };
  await collect(unpacked);
  if (process.platform === 'linux') for (const name of ['rg', 'apply-seccomp']) files.push(path.join(resources, 'sandbox', name));
  for (const file of new Set(files)) assert.equal(await digest(path.join(actual, file)), await digest(path.join(expected, file)), file);
  await fs.access(path.join(actual, executable), require('node:fs').constants.X_OK);
}

/** 用原生解包工具验收全部 Unix 安装形式，不安装系统包或修改用户应用。
 * @return {Promise<void>} 最终交付文件校验通过并写入报告。
 * @throws {Error} 任一安装形式损坏、缺失或与构建不一致。
 */
async function main() {
  if (!['linux', 'darwin'].includes(process.platform)) throw new Error('此验收需在 macOS 或 Linux 原生运行');
  const root = path.resolve(__dirname, '..');
  const { version } = require('../package.json');
  const platform = process.platform === 'darwin' ? 'macos' : 'linux';
  const directory = path.join(root, 'artifacts/installers', platform, process.arch);
  const stem = `ACodex-${version}-${process.platform === 'darwin' ? 'mac' : 'linux'}-${process.arch}`;
  const executable = packagedExecutable(root, process.platform, process.arch);
  const output = path.join(root, 'test-output');
  await fs.mkdir(output, { recursive: true });
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'acodex-unix-payload-'));
  const run = (command, args, cwd = temp) => execute(command, args, { cwd, timeout: 180000, maxBuffer: 8 * 1024 * 1024 });
  const verified = [];
  try {
    const extensions = process.platform === 'darwin' ? ['zip', 'dmg'] : ['AppImage', 'deb', 'run'];
    const sums = (await fs.readFile(path.join(directory, 'SHA256SUMS.txt'), 'utf8')).split(/\r?\n/);
    for (const extension of extensions) {
      const file = path.join(directory, `${stem}.${extension}`);
      assert(sums.includes(`${await digest(file)}  ${path.basename(file)}`), `${extension} 交付 SHA256`);
      if (extension === 'zip') {
        await run('/usr/bin/ditto', ['-x', '-k', file, path.join(temp, 'zip')]);
        await comparePayload(path.resolve(path.dirname(executable), '..'), path.join(temp, 'zip/ACodex.app/Contents'), 'MacOS/ACodex', 'Resources');
      } else if (extension === 'dmg') {
        const mount = path.join(temp, 'dmg'); await fs.mkdir(mount);
        await run('/usr/bin/hdiutil', ['verify', file]);
        await run('/usr/bin/hdiutil', ['attach', '-readonly', '-nobrowse', '-mountpoint', mount, file]);
        try {
          await comparePayload(path.resolve(path.dirname(executable), '..'), path.join(mount, 'ACodex.app/Contents'), 'MacOS/ACodex', 'Resources');
          await fs.access(path.join(mount, 'dir.command'), require('node:fs').constants.X_OK);
          await run('/bin/sh', ['-n', path.join(mount, 'dir.command')]);
        } finally { await run('/usr/bin/hdiutil', ['detach', mount]); }
      } else if (extension === 'AppImage') {
        const folder = path.join(temp, 'appimage'); await fs.mkdir(folder);
        await run(file, ['--appimage-extract'], folder);
        await comparePayload(path.dirname(executable), path.join(folder, 'squashfs-root'), 'acodex', 'resources');
      } else if (extension === 'deb') {
        const arch = (await run('dpkg-deb', ['--field', file, 'Architecture'])).stdout.trim();
        assert.equal(arch, process.arch === 'x64' ? 'amd64' : 'arm64');
        const folder = path.join(temp, 'deb');
        await run('dpkg-deb', ['--extract', file, folder]);
        await comparePayload(path.dirname(executable), path.join(folder, 'opt/ACodex'), 'acodex', 'resources');
      } else {
        const target = path.join(temp, 'chosen folder');
        await run('/bin/sh', [file, '--target', target]);
        assert.equal(await digest(path.join(target, `ACodex-${process.arch}.AppImage`)), await digest(path.join(directory, `${stem}.AppImage`)));
      }
      verified.push(extension);
    }
    await fs.writeFile(path.join(output, 'unix-installer-verified.json'), JSON.stringify({ platform, arch: process.arch, version, verified }, null, 2));
    console.log(`PASS: ${platform}/${process.arch} 最终 ${verified.join('/')} 载荷与交付 SHA256 一致。`);
  } finally {
    await removeTempDir(temp, 'acodex-unix-payload-');
  }
}
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { comparePayload };
