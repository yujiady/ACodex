const test = require('node:test'); const assert = require('node:assert/strict');
const fs = require('node:fs/promises'); const os = require('node:os'); const path = require('node:path'); const vm = require('node:vm');
const { workbookFixture } = require('./spreadsheet-fixtures.cjs');
const { parseDocument } = require('../electron/document-parser.cjs');
const { analyzeSpreadsheet, readSpreadsheet, numeric } = require('../electron/spreadsheet-analysis.cjs');
const { createAttachmentStore } = require('../electron/attachments.cjs');
const { createWorkspace } = require('../electron/workspace.cjs');
const { saveDataset } = require('../electron/dataset-export.cjs');

test('超过16MB单项XML完整解析10000行；格式空行不计数且模型只接收小概览', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'acodex-table-')); t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const head = '<row r="1"><c r="A1" t="inlineStr"><is><t>用户唯一ID</t></is></c><c r="B1" t="inlineStr"><is><t>金额</t></is></c><c r="C1" t="inlineStr"><is><t>渠道</t></is></c></row>';
  const body = Array.from({ length: 10000 }, (_, i) => `<row r="${i + 2}"><c r="A${i + 2}" t="inlineStr"><is><t>PRIVATE_ID_${i}</t></is></c><c r="B${i + 2}"><v>${i}</v></c><c r="C${i + 2}" t="inlineStr"><is><t>${i % 2 ? '甲' : '乙'}</t></is></c></row>`).join('');
  // 正常XML空白同样会突破旧的DOM单项阈值，测试不依靠虚假的ZIP声明大小。
  const bytes = workbookFixture(`<worksheet><sheetData>${head}${body}${' '.repeat(17 * 1024 * 1024)}<row r="1048576"><c r="A1048576" s="0"/></row></sheetData></worksheet>`);
  const parsed = await parseDocument('large.xlsx', bytes, false); const sheet = parsed.spreadsheet.sheets[0];
  assert(parsed.spreadsheet.expandedBytes > 16 * 1024 * 1024); assert.equal(sheet.rows.length, 10000); assert.equal(sheet.ignoredEmptyRows, 1);
  const result = analyzeSpreadsheet(parsed.spreadsheet, { operation: 'sum', column: '金额', groupBy: '渠道', limit: 1 });
  assert.equal(result.grandTotal.value, 49995000); assert.equal(result.matchedRows, 10000); assert.equal(result.groups[0].rowCount, 5000); assert(result.truncated); assert.equal(result.totalGroups, 2);
  assert.equal(analyzeSpreadsheet(parsed.spreadsheet, { operation: 'count', filters: [{ column: '金额', operator: 'gte', value: 9990 }] }).grandTotal.value, 10);
  const preview = readSpreadsheet(parsed.spreadsheet, { startRow: 10000, columns: ['金额'] }); assert.deepEqual(preview.rows.map(row => row.row), [10000, 10001]);
  const store = createAttachmentStore(directory); const file = await store.save('large.xlsx', bytes, null);
  const messages = await store.materialize([{ role: 'user', content: '制作数据看板', attachments: [file] }]);
  assert.equal(messages.contextStats.spreadsheetRows, 10000); assert(JSON.stringify(messages).length < 9000); assert(!JSON.stringify(messages).includes('PRIVATE_ID_'));
  assert.equal((await store.analyze(file.id, { operation: 'sum', column: '金额' })).grandTotal.value, 49995000);
  const exported = await store.exportTable(file.id, { path: 'data.js' }); const context = { window: {} }; vm.runInNewContext(exported.content, context);
  assert.equal(context.window.ACODEX_DATA.rows.length, 10000); assert.equal(context.window.ACODEX_DATA.rows[9999][0], 'PRIVATE_ID_9999');
});

test('保留0/false、源行号、稀疏列、富文本、公式缓存与1900/1904日期，不执行外链', async () => {
  const xml = '<worksheet><sheetData><row r="3"><c r="A3"><v>0</v></c><c r="C3" t="b"><v>0</v></c><c r="D3" t="s"><v>0</v></c><c r="E3" s="1"><v>61</v></c><c r="F3"><f>1+2</f><v>3</v></c><c r="G3"><f>NOW()</f></c><c r="H3" t="e"><v>#DIV/0!</v></c></row><row r="9"><c r="A9" t="n"><v>4</v></c></row></sheetData></worksheet>';
  const options = { strings: '<sst><si><r><t>你</t></r><rPh><t>ignore</t></rPh><r><t>好 &amp; world</t></r></si></sst>', styles: '<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>' };
  const workbook = (await parseDocument('types.xlsx', workbookFixture(xml, options))).spreadsheet; const sheet = workbook.sheets[0];
  assert.deepEqual(sheet.rowNumbers, [3, 9]); assert.equal(sheet.rows[0][0], 0); assert.equal(sheet.rows[0][2], false); assert.equal(sheet.rows[0][3], '你好 & world'); assert.equal(sheet.rows[0][4], '1900-03-01');
  assert.equal(sheet.formulaCount, 2); assert.equal(sheet.missingFormulaCache, 1); assert.equal(sheet.cellErrors, 1);
  const missing = analyzeSpreadsheet(workbook, { operation: 'average', column: 'G' }); assert.equal(missing.grandTotal.value, null); assert.equal(missing.grandTotal.missing, 2);
  const changed = (await parseDocument('dates.xlsx', workbookFixture(xml, { ...options, date1904: true }))).spreadsheet; assert.equal(changed.sheets[0].rows[0][4], '1904-03-02');
  await assert.rejects(() => parseDocument('external.xlsx', workbookFixture(xml, { external: true })), /外部|引用/);
  await assert.rejects(() => parseDocument('entity.xlsx', workbookFixture('<!DOCTYPE x [<!ENTITY e SYSTEM "file:///secret">]><worksheet>&e;</worksheet>')), /DOCTYPE|实体/);
  await assert.rejects(() => parseDocument('bad.xlsx', workbookFixture(xml.replace('<v>0</v>', '<v>broken</v>'))), /数值/);
  assert.equal(numeric('001'), null); assert.equal(numeric('25%'), 0.25); assert.equal(numeric(false), null);
});

test('本地大数据导出审批可拒绝、取消、冲突检查并备份；不扩大模型文本写入边界', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'acodex-export-')); t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const workspace = createWorkspace(directory); const backupDir = path.join(directory, 'backups'); const data = { content: 'x'.repeat(2 * 1024 * 1024), rows: 10000, columns: 49, sheet: '明细' };
  await assert.rejects(() => workspace.write('code.js', data.content), /1MB/);
  await assert.rejects(() => saveDataset(workspace, 'data.js', data, { backupDir, approve: async () => false }), /取消/); await assert.rejects(() => fs.stat(path.join(directory, 'data.js')), { code: 'ENOENT' });
  const options = { backupDir, approve: async () => true }; const result = await saveDataset(workspace, 'data.js', data, options); assert.equal(result.rows, 10000); assert(!JSON.stringify(result).includes(data.content));
  await assert.rejects(() => saveDataset(workspace, '../outside.js', data, options), /目录外/);
  await assert.rejects(() => saveDataset(workspace, '.env', data, options), /json/);
  await assert.rejects(() => saveDataset(workspace, 'data.js', data, { backupDir, approve: async () => { await fs.writeFile(path.join(directory, 'data.js'), 'external edit'); return true; } }), /外部修改/);
  assert.equal(await fs.readFile(path.join(directory, 'data.js'), 'utf8'), 'external edit');
  const abort = new AbortController(); await assert.rejects(() => saveDataset(workspace, 'data.js', data, { backupDir, signal: abort.signal, approve: async () => { abort.abort(); return true; } }), /取消/);
  await saveDataset(workspace, 'data.js', data, options); const backups = await fs.readdir(backupDir); assert.equal(backups.length, 2); assert.equal(await fs.readFile(path.join(backupDir, backups.find(name => name.endsWith('.data'))), 'utf8'), 'external edit');
  await assert.rejects(() => saveDataset(workspace, 'denied/new/data.js', data, { backupDir, approve: async () => false }), /取消/); await assert.rejects(() => fs.stat(path.join(directory, 'denied')), { code: 'ENOENT' });
  await saveDataset(workspace, 'nested/new/data.js', data, options); assert.equal((await fs.stat(path.join(directory, 'nested/new/data.js'))).size, data.content.length);
});
