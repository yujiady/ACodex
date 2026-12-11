const fs = require('node:fs/promises');
const path = require('node:path');
const { deflateRawSync } = require('node:zlib');
const { createHash } = require('node:crypto');
const root = path.resolve(__dirname, '..');
/** 计算 ZIP 标准 CRC32，供解压工具校验每个文件。
 * @param {Buffer} bytes 文件原始字节。
 * @return {number} 无符号 CRC32。
 */
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}
/** 收集公开源码白名单，不跟随链接或包含本地生成文件。
 * @param {string} relative 项目相对路径。
 * @return {Promise<string[]>} 文件相对路径数组。
 */
async function collect(relative) {
  const stat = await fs.lstat(path.join(root, relative));
  if (stat.isSymbolicLink()) return [];
  if (!stat.isDirectory()) return [relative];
  const entries = await fs.readdir(path.join(root, relative));
  const files = [];
  // Python 验收可能在源码目录留下字节码；这些可再生缓存不属于可分发源码。
  for (const entry of entries.sort()) if (entry !== '__pycache__' && !/\.py[co]$/.test(entry)) files.push(...await collect(path.join(relative, entry)));
  return files;
}
/** 生成标准 ZIP，使用 UTF-8 文件名并独立输出到 source 目录。
 * @return {Promise<string>} 源码包绝对路径。
 * @throws {Error} 源文件缺失或文件写入失败。
 */
async function packageSource() {
  const { version } = require('../package.json');
  const files = [];
  for (const relative of ['electron', 'src', 'tests', 'scripts', 'build', '.github', '.gitignore', 'package.json', 'package-lock.json', 'README.md', 'LICENSE']) {
    // 源码快照可以不包含 CI 配置；必需源码缺失时仍保留原有报错。
    if (relative === '.github' && !(await fs.lstat(path.join(root, relative)).catch(error => {
      if (error.code === 'ENOENT') return null;
      throw error;
    }))) continue;
    files.push(...await collect(relative));
  }
  const local = [];
  const central = [];
  let offset = 0;
  // 固定 ZIP 时间戳，使同一源码的归档不因本机时区发生变化。
  for (const relative of files) {
    const data = await fs.readFile(path.join(root, relative));
    const compressed = deflateRawSync(data);
    const name = Buffer.from(`ACodex-${version}/${relative.replaceAll('\\', '/')}`);
    const crc = crc32(data);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0x800, 6);
    header.writeUInt16LE(8, 8);
    header.writeUInt16LE(33, 12);
    header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(compressed.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(name.length, 26);
    local.push(header, name, compressed);
    const directory = Buffer.alloc(46);
    directory.writeUInt32LE(0x02014b50, 0);
    directory.writeUInt16LE(20, 4);
    directory.writeUInt16LE(20, 6);
    directory.writeUInt16LE(0x800, 8);
    directory.writeUInt16LE(8, 10);
    directory.writeUInt16LE(33, 14);
    directory.writeUInt32LE(crc, 16);
    directory.writeUInt32LE(compressed.length, 20);
    directory.writeUInt32LE(data.length, 24);
    directory.writeUInt16LE(name.length, 28);
    directory.writeUInt32LE(offset, 42);
    central.push(directory, name);
    offset += header.length + name.length + compressed.length;
  }
  const directory = Buffer.concat(central);
  const footer = Buffer.alloc(22);
  footer.writeUInt32LE(0x06054b50, 0);
  footer.writeUInt16LE(files.length, 8);
  footer.writeUInt16LE(files.length, 10);
  footer.writeUInt32LE(directory.length, 12);
  footer.writeUInt32LE(offset, 16);
  const output = path.join(root, 'artifacts', 'source');
  await fs.mkdir(output, { recursive: true });
  const filename = `ACodex-${version}-source.zip`;
  const archive = Buffer.concat([...local, directory, footer]);
  await fs.writeFile(path.join(output, filename), archive);
  await fs.writeFile(path.join(output, 'SHA256SUMS.txt'), `${createHash('sha256').update(archive).digest('hex')}  ${filename}\n`);
  console.log(`源码包：${path.join(output, filename)}`);
  return path.join(output, filename);
}
if (require.main === module) {
  packageSource().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
module.exports = { crc32, packageSource };
