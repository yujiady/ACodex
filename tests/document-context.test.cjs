const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { indexDocument, retrieve, needsAutomaticSearch } = require('../electron/document-context.cjs');
const { createAttachmentStore } = require('../electron/attachments.cjs');

test('长文档从中段召回工资同义词，页码保留且证据总量有界', () => {
  const text = Array.from({ length: 100 }, (_, i) => `第 ${i + 1} 页\n` + (i === 66 ? '薪金构成：基本工资60%，绩效工资30%，岗位津贴10%。' : '一般行政制度及办公流程。'.repeat(60))).join('\n');
  const result = retrieve(indexDocument(text), '文件中工资是由哪些组成');
  assert(result.chunks.some(chunk => chunk.page === 67 && /基本工资60%/.test(chunk.text))); assert(result.selectedCharacters <= 6000);
  assert(result.selectedCharacters < text.length * 0.1);
  const missing = retrieve(indexDocument(text), '火星探测器燃料'); assert.equal(missing.matched, false);
  assert(missing.selectedCharacters <= 300);
  const overview = retrieve(indexDocument(text), '总结全文'); assert(overview.sampledOverview); assert(overview.chunks.some(chunk => chunk.page === 100));
  const followup = retrieve(indexDocument(text), '工资构成\n[历史问题线索]\n总结全文'); assert.equal(followup.sampledOverview, false); assert(followup.chunks.some(chunk => chunk.page === 67));
});

test('附件按最新问题重新检索，历史不重复塞入全文，同内容附件去重且原始记录不变', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'acodex-context-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  const store = createAttachmentStore(root); const text = '一般行政流程\n'.repeat(10000) + '\n薪金构成：基本工资、绩效工资、津贴。\n绩效计算：考核分乘以绩效系数。';
  const file = await store.save('手册.txt', Buffer.from(text), null); const duplicate = await store.save('副本.txt', Buffer.from(text), null);
  const history = [{ role: 'user', content: '工资由哪些组成', attachments: [file] }, { role: 'assistant', content: '已回答' }, { role: 'user', content: '绩效怎么计算', attachments: [duplicate] }]; const before = JSON.stringify(history);
  const result = await store.materialize(history);
  assert.equal(JSON.stringify(history), before); assert(!JSON.stringify(result[0]).includes('薪金构成'));
  assert(JSON.stringify(result.at(-1)).includes('考核分乘以绩效系数')); assert.equal(result.contextStats.files, 1); assert(result.contextStats.selectedCharacters <= 6000);
  assert.equal(needsAutomaticSearch('工资组成', true), false); assert.equal(needsAutomaticSearch('联网查最新劳动法', true), true);
  assert((await store.search([file.id], '绩效系数')).some(result => result.matched));
  await assert.rejects(() => store.readRange(file.id, 1, 999), /最多 80/);
});
