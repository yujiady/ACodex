const fs = require('node:fs/promises'); const path = require('node:path'); const { createHash } = require('node:crypto'); const assert = require('node:assert/strict'); const { execFile } = require('node:child_process'); const { promisify } = require('node:util');
const { getPath7za } = require('app-builder-lib/out/toolsets/7zip');
const { windowsPackagedExecutable } = require('./packaged-app.cjs');
/** 校验安装包压缩完整性及关键程序字节，避免仅测试构建目录却交付不同载荷。
 * @return {Promise<void>} 最终安装包与已验收构建的关键文件完全一致。
 * @throws {Error} 解压校验失败、关键文件缺失或字节不一致。
 */
async function main() {
  const root = path.resolve(__dirname, '..');
  const arch = process.arch;
  const { version } = require('../package.json');
  const expected = path.dirname(windowsPackagedExecutable(root, arch));
  const installer = path.resolve(process.argv[2] || path.join(root, 'artifacts/installers/windows', arch, `ACodex-${version}-win-${arch}.exe`));
  const outputRoot = path.join(root, 'test-output');
  await fs.mkdir(outputRoot, { recursive: true });
  const output = await fs.mkdtemp(path.join(outputRoot, 'installer-verify-'));
  // 打包器自带的 7za 不支持 NSIS 外层，但能扫描 EXE 内嵌的 7z；显式指定格式后直接验收交付载荷。
  // 外层 NSIS 尾部会被报告为附加数据；CRC 与关键文件比对仍必须全部通过。
  const seven = await getPath7za();
  const run = args => promisify(execFile)(seven, args, { windowsHide: true, timeout: 120000, maxBuffer: 4 * 1024 * 1024 });
  await run(['t', '-t7z', installer]);
  const files = ['ACodex.exe', 'resources/app.asar', 'resources/sandbox/srt-win.exe', 'resources/app.asar.unpacked/electron/spreadsheet-parser.cjs', 'resources/app.asar.unpacked/electron/spreadsheet-analysis.cjs', 'resources/app.asar.unpacked/node_modules/sax/lib/sax.js'];
  const extracted = path.join(output, 'payload'); await run(['x', '-t7z', '-y', '-o' + extracted, installer, ...files]);
  const sums = {};
  for (const file of files) {
    const digest = content => createHash('sha256').update(content).digest('hex'); const actual = digest(await fs.readFile(path.join(extracted, file))); assert.equal(actual, digest(await fs.readFile(path.join(expected, file))), file); sums[file] = actual;
  }
  const installerHash = createHash('sha256').update(await fs.readFile(installer)).digest('hex');
  const checksum = await fs.readFile(path.join(path.dirname(installer), 'SHA256SUMS.txt'), 'utf8'); assert(checksum.split(/\r?\n/).includes(installerHash + '  ' + path.basename(installer)));
  await fs.writeFile(path.join(root, `test-output/installer-payload-${arch}-verified.json`), JSON.stringify({ installer, installerHash, files: sums }, null, 2));
  console.log(`PASS: 最终 NSIS ${arch} 载荷 CRC、关键文件字节与交付 SHA256 一致。`);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
