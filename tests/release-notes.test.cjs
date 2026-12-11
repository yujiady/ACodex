const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { readPreparedNotes } = require('../scripts/release-notes.cjs');
const { extractUpdateNotes } = require('../electron/updates.cjs');

test('人工说明精确匹配版本，保留正文且不混入其他版本；空章节与重复章节阻止发布', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'acodex-manual-notes-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await assert.rejects(() => readPreparedNotes(root, 'v1.2.3'), /缺少 CHANGELOG/);
  const file = path.join(root, 'CHANGELOG.md');
  await fs.writeFile(file, '# 更新日志\n\n## [1.2.3] - 2026-11-06\n\n### 新增功能\n\n- 手工内容。\n\n## [1.2.2]\n旧内容');
  assert.equal(await readPreparedNotes(root, 'v1.2.3'), '### 新增功能\n\n- 手工内容。');
  await assert.rejects(() => readPreparedNotes(root, 'v1.2.4'), /缺少 v1.2.4/);
  await fs.writeFile(file, '## v1.2.3\r\n<!-- 待填写 -->\r\n## [1.2.2]\r\n旧内容');
  await assert.rejects(() => readPreparedNotes(root, 'v1.2.3'), /内容为空/);
  await fs.writeFile(file, '## [1.2.3]\nfirst\n## v1.2.3\nsecond');
  await assert.rejects(() => readPreparedNotes(root, 'v1.2.3'), /章节重复/);
});

test('兼容没有标记的更新章节、自定义文本和旧版纯下载说明', () => {
  assert.equal(extractUpdateNotes('## 更新内容\n\n- 新增功能：支持附件。\n\n## 下载安装\nexe'), '• 新增功能：支持附件。');
  assert.equal(extractUpdateNotes('## 更新内容\n- 优化：末尾章节。'), '• 优化：末尾章节。');
  assert.equal(extractUpdateNotes('测试更新说明'), '测试更新说明');
  assert.equal(extractUpdateNotes(null), '');
  assert(!extractUpdateNotes('# ACodex\n下载对应系统与架构的安装包。\n| 系统 / 架构 | 下载 |').includes('安装包'));
});
