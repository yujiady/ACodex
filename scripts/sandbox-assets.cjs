const fs = require('node:fs/promises');
const path = require('node:path');
/** 返回目标包允许携带的沙箱可执行文件名。
 * @param {string} platform Electron 平台。
 * @param {string} arch CPU 架构。
 * @return {string[]} 当前系统的可执行文件白名单。
 * @throws {Error} 构建目标不受支持。
 */
function sandboxAssets(platform, arch) {
  if (!['x64', 'arm64'].includes(arch)) throw new Error('仅支持 x64 和 arm64 沙箱');
  if (platform === 'win32') return ['srt-win.exe'];
  if (platform === 'linux') return ['apply-seccomp', 'rg'];
  if (platform === 'darwin') return [];
  throw new Error('不支持的沙箱平台');
}
/** 检查已生成的二进制格式，防止交叉构建时混入其它平台或架构。
 * @param {string} file 打包后的资源文件。
 * @param {string} platform 目标系统。
 * @param {string} arch 目标架构。
 * @return {Promise<void>} 验证通过。
 * @throws {Error} 文件格式或架构不匹配。
 */
async function verifyBinary(file, platform, arch) {
  const data = await fs.readFile(file);
  let valid = false;
  if (platform === 'win32' && data.length > 64 && data.toString('ascii', 0, 2) === 'MZ') {
    const offset = data.readUInt32LE(60);
    valid = offset + 6 <= data.length && data.toString('ascii', offset, offset + 4) === 'PE\0\0' && data.readUInt16LE(offset + 4) === (arch === 'x64' ? 0x8664 : 0xaa64);
  }
  if (platform === 'linux' && data.length > 20 && data.subarray(0,4).equals(Buffer.from([127,69,76,70]))) valid = data[4] === 2 && data[5] === 1 && data.readUInt16LE(18) === (arch === 'x64' ? 62 : 183);
  if (!valid) throw new Error(`沙箱二进制与目标 ${platform}/${arch} 不匹配：${path.basename(file)}`);
}
module.exports = { sandboxAssets, verifyBinary };
