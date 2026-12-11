const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const manifest = require('../package.json');
const root = path.resolve(__dirname, '..');

test('DMG 附加文件均可读取，目录选择脚本使用 dir.command 文件名', async () => {
  // 应用本体由打包器生成，Applications 是系统链接；这里只验证仓库提供的文件。
  const files = manifest.build.dmg.contents.filter(item => item.type === 'file');
  for (const item of files) {
    const content = await fs.readFile(path.resolve(root, item.path), 'utf8');
    if ((item.name || path.basename(item.path)).endsWith('.command')) {
      assert.match(content, /^#!\/bin\/sh\r?\n/);
      assert.match(content, /choose folder/);
    }
  }
  const installer = files.find(item => item.path === 'build/dir.command');
  assert(installer);
  assert.equal(installer.name || path.basename(installer.path), 'dir.command');
});
