const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { zipSync, strToU8 } = require('fflate');
const { makePdf } = require('./document-fixtures.cjs');
const { parseDocument } = require('../electron/document-parser.cjs');
const { createAttachmentStore } = require('../electron/attachments.cjs');
const { completion } = require('../electron/provider.cjs');
const { cacheUsage } = require('../electron/cache-usage.cjs');

test('PDF 真实提取文字、渲染扫描页面；文字模型拒绝无文本层文档', async t => {
  const parsed = await parseDocument('read.pdf', makePdf());
  assert.match(parsed.text, /File recognition fixture/);
  assert.equal(parsed.images.length, 0);
  const visual = await parseDocument('visual.pdf', makePdf('Chart', 1, true));
  assert.equal(visual.images.length, 1); assert.equal(visual.images[0].mime, 'image/png');
  assert.equal(Buffer.from(visual.images[0].data, 'base64').subarray(1, 4).toString(), 'PNG');
  assert.equal((await parseDocument('scan.pdf', makePdf(''))).requiresVision, true);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'acodex-pdf-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  const store = createAttachmentStore(root); const file = await store.save('scan.pdf', makePdf(''), null);
  const limited = await store.materialize([{ role: 'user', content: '', attachments: [file] }], { imagesEnabled: false });
  assert(JSON.stringify(limited).includes('没有文本层')); assert(!JSON.stringify(limited).includes('image_url'));
  const native = await store.materialize([{ role: 'user', attachments: [file] }], { pdfMode: 'native', costSaving: false });
  assert.equal(native[0].content[1].type, 'file');
  await assert.rejects(() => parseDocument('bad.pdf', Buffer.from('%PDF-1.4\n%%EOF')), /无法解析/);
});

test('长 PDF 完整提取超过20页的正文，图形及扫描页保留视觉内容且不受30张Office限制', async () => {
  for (const render of [false, true]) {
    const document = await parseDocument('handbook.pdf', makePdf('Employee handbook salary', 200), render);
    assert.equal(document.pageCount, 200); assert.equal(document.images.length, 0);
    assert.match(document.text, /PAGE_1\b/); assert.match(document.text, /PAGE_200\b/);
    assert.equal((document.text.match(/第 \d+ 页/g) || []).length, 200);
  }
  const visual = await parseDocument('charts.pdf', makePdf('Chart salary', 32, true));
  assert.equal(visual.images.length, 32); assert.match(visual.text, /PAGE_32/);
  assert.equal(visual.images[31].label, '第 32 页'); assert.equal(visual.images[31].mime, 'image/jpeg');
  assert.equal(Buffer.from(visual.images[31].data, 'base64').subarray(0, 3).toString('hex'), 'ffd8ff');
  const scans = await parseDocument('scan-long.pdf', makePdf('', 31));
  assert.equal(scans.images.length, 31); assert.equal(scans.requiresVision, true);
  await assert.rejects(() => parseDocument('too-much-text.pdf', makePdf('x'.repeat(1400), 200), false), /正文超过/);
});

test('DOCX/PPTX/XLSX 保留正文、顺序、工作表和单元格，拒绝外部实体', async () => {
  const pack = files => Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([name, value]) => [name, strToU8(value)]))));
  const word = pack({ 'word/document.xml': '<w:document xmlns:w="word"><w:body><w:p><w:r><w:t>你好 &amp; file</w:t></w:r></w:p><w:p><w:r><w:t>第二段</w:t></w:r></w:p></w:body></w:document>' });
  assert.match((await parseDocument('read.docx', word)).text, /你好 & file\n第二段/);
  const slides = pack({ 'ppt/presentation.xml': '<p:presentation xmlns:p="p" xmlns:r="r"><p:sldIdLst><p:sldId r:id="second"/><p:sldId r:id="first"/></p:sldIdLst></p:presentation>', 'ppt/_rels/presentation.xml.rels': '<Relationships><Relationship Id="first" Target="slides/slide1.xml"/><Relationship Id="second" Target="slides/slide2.xml"/></Relationships>', 'ppt/slides/slide1.xml': '<p><t>最后</t></p>', 'ppt/slides/slide2.xml': '<p><t>最先</t></p>' });
  const ppt = (await parseDocument('read.pptx', slides)).text; assert(ppt.indexOf('最先') < ppt.indexOf('最后'));
  const excel = pack({ 'xl/workbook.xml': '<workbook xmlns:r="r"><sheets><sheet name="预算" r:id="s1"/></sheets></workbook>', 'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="s1" Target="worksheets/sheet1.xml"/></Relationships>', 'xl/sharedStrings.xml': '<sst><si><t>收入</t></si></sst>', 'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1"><f>1+2</f><v>3</v></c></row></sheetData></worksheet>' });
  const xlsx = (await parseDocument('read.xlsx', excel)).text; assert.match(xlsx, /工作表：预算/); assert.match(xlsx, /A1: 收入/); assert.match(xlsx, /C1: 3.*公式：1\+2/);
  await assert.rejects(() => parseDocument('bad.docx', pack({ 'word/document.xml': '<!DOCTYPE x [<!ENTITY secret SYSTEM "file:///secret">]><document>&secret;</document>' })), /实体/);
});

test('解析缓存跨重启复用；新附件只追加并在最后一个副本删除后清理派生数据', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'acodex-cache-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  const store = createAttachmentStore(root);
  const file = await store.save('a.pdf', makePdf(), 'p'); const duplicate = await store.save('b.pdf', makePdf(), 'p');
  const first = [{ role: 'user', content: '第一问', attachments: [file] }];
  await store.materialize(first); const cacheFile = (await fs.readdir(path.join(root, 'parsed')))[0]; const stat = await fs.stat(path.join(root, 'parsed', cacheFile));
  const restored = createAttachmentStore(root); const next = await restored.materialize([...first, { role: 'assistant', content: '回答' }, { role: 'user', content: '第二问', attachments: [duplicate] }]);
  assert(JSON.stringify(next[0]).includes('附件引用')); assert(!JSON.stringify(next[0]).includes('File recognition fixture'));
  assert(JSON.stringify(next.at(-1)).includes('File recognition fixture')); assert.equal((await fs.stat(path.join(root, 'parsed', cacheFile))).mtimeMs, stat.mtimeMs);
  await restored.remove(file.id); assert.equal((await fs.readdir(path.join(root, 'parsed'))).length, 1);
  await restored.remove(duplicate.id); assert.equal((await fs.readdir(path.join(root, 'parsed'))).length, 0);
});

test('两轮流请求保持历史前缀，统计不进入请求；Anthropic 合并开始与结束用量', async t => {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const chunks = []; for await (const part of req) chunks.push(part); const body = JSON.parse(Buffer.concat(chunks)); requests.push(body);
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const events = req.url.endsWith('/messages') ? [
      { type: 'message_start', message: { usage: { input_tokens: 50, cache_read_input_tokens: 900, cache_creation_input_tokens: 50 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '完成' } },
      { type: 'message_delta', usage: { output_tokens: 12 } }
    ] : [{ choices: [{ delta: { content: '完成' } }] }, { choices: [], usage: { prompt_tokens: 1000, completion_tokens: 12, prompt_tokens_details: { cached_tokens: 800 } } }];
    for (const event of events) res.write(`data: ${JSON.stringify(event)}\n\n`); res.end('data: [DONE]\n\n');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); t.after(() => server.close());
  const config = { baseUrl: `http://127.0.0.1:${server.address().port}/v1`, model: 'mock', sessionId: 'session' };
  for (const protocol of ['openai', 'anthropic']) {
    const history = [{ role: 'system', content: '固定提示' }, { role: 'user', content: '第一问' }];
    const result = await completion({ ...config, protocol }, history, [], new AbortController().signal, () => {});
    const start = requests.at(-1); assert.equal(result.cacheUsage.hitRatio, protocol === 'anthropic' ? 0.9 : 0.8);
    assert.equal(result.cacheUsage.outputTokens, 12);
    await completion({ ...config, protocol }, [...history, result, { role: 'user', content: '第二问' }], [], new AbortController().signal, () => {});
    const second = requests.at(-1); assert.deepEqual(second.messages.slice(0, start.messages.length), start.messages);
    assert.equal(second.messages.find(m => m.role === 'assistant').cacheUsage, undefined);
    if (protocol === 'anthropic') assert.deepEqual(second.cache_control, { type: 'ephemeral' });
    else { assert.deepEqual(second.stream_options, { include_usage: true }); assert.equal(second.prompt_cache_key, undefined); }
  }
  await completion({ ...config, protocol: 'anthropic', cacheEnabled: false }, [{ role: 'user', content: '关闭' }], [], new AbortController().signal, () => {}); assert.equal(requests.at(-1).cache_control, undefined);
  await completion({ ...config, streamUsage: false }, [{ role: 'user', content: '关闭' }], [], new AbortController().signal, () => {}); assert.equal(requests.at(-1).stream_options, undefined);
  assert.equal(cacheUsage({ prompt_tokens: 100 }).cacheReadTokens, null); assert.equal(cacheUsage(null), null);
});
