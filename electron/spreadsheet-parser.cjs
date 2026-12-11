const path = require('node:path');
const { StringDecoder } = require('node:string_decoder');
const { Unzip, UnzipInflate } = require('fflate');
const sax = require('sax');
const { summarizeWorkbook } = require('./spreadsheet-analysis.cjs');
const local = name => name.split(':').at(-1);

/** 流式读取指定 ZIP 内 XML，不构造整份 XML 字符串或 DOM，也不落地解压文件。
 * @param {Buffer} bytes 原始 XLSX ZIP。
 * @param {string} name 可信工作簿关系解析得到的条目名。
 * @param {object} handlers SAX 事件处理器。
 * @param {object} resources 本次解析实际展开字节统计。
 * @return {boolean} 条目是否存在。
 * @throws {Error} XML/ZIP 损坏、外部实体或实际资源开销超限。
 */
function streamXml(bytes, name, handlers, resources) {
  let found = false;
  let ended = false;
  const unzip = new Unzip(file => {
    if (file.name !== name) return;
    if (found) throw new Error(`工作簿包含重复条目：${name}`);
    found = true;
    const decoder = new StringDecoder('utf8');
    const parser = sax.parser(true, { strictEntities: true, position: false });
    parser.ondoctype = () => {
      throw new Error('不支持包含外部实体或 DOCTYPE 的工作簿');
    };
    parser.onerror = error => {
      throw new Error(`工作簿 XML 无效：${error.message}`);
    };
    for (const [event, handler] of Object.entries(handlers)) parser[event] = handler;
    file.ondata = (error, chunk, final) => {
      if (error) throw error;
      resources.expandedBytes += chunk.length;
      // 约束实际处理成本而非压缩包声明大小；正常大工作表按流处理，不受旧16MB单项阈值限制。
      if (resources.expandedBytes > 1024 * 1024 * 1024) throw new Error('表格实际展开处理超过 1GB，请检查异常膨胀内容');
      parser.write(decoder.write(Buffer.from(chunk)));
      if (final) {
        parser.write(decoder.end()).close();
        ended = true;
      }
    };
    file.start();
  });
  unzip.register(UnzipInflate);
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    unzip.push(bytes.subarray(offset, offset + 8192), offset + 8192 >= bytes.length);
  }
  if (found && !ended) throw new Error(`工作簿条目不完整：${name}`);
  return found;
}

/** 将 Excel 列字母转换为零基序号，拒绝超出格式规范的列。
 * @param {string} address 单元格位置或列名。
 * @return {number} 零基列序号。
 * @throws {Error} 列名无效。
 */
function columnIndex(address) {
  const letters = /^[A-Z]+/i.exec(address)?.[0].toUpperCase();
  let value = 0;
  for (const char of letters || '') value = value * 26 + char.charCodeAt(0) - 64;
  if (value < 1 || value > 16384) throw new Error('工作表列位置无效');
  return value - 1;
}

/** 转换 Excel 日期序号，兼容1904日期系统及1900虚构闰日。
 * @param {number} value Excel 缓存数值。
 * @param {boolean} date1904 是否使用1904纪元。
 * @return {string|number} ISO 日期或无法转换时的原数值。
 */
function excelDate(value, date1904) {
  if (!date1904 && Math.floor(value) === 60) return '1900-02-29';
  const base = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 31);
  const date = new Date(base + (value - (!date1904 && value >= 60 ? 1 : 0)) * 86400000);
  return Number.isFinite(date.getTime()) ? date.toISOString().replace(/T00:00:00\.000Z$/, '') : value;
}

/** 读取完整工作簿的实际数据，不计算或执行宏、外链及公式代码。
 * @param {Buffer} bytes XLSX 原始内容。
 * @return {object} 有界概览以及仅保留本地的结构化全量行。
 * @throws {Error} 包、关系、共享字符串或数据类型无效。
 */
function parseSpreadsheet(bytes) {
  const resources = { expandedBytes: 0 };
  const definitions = [];
  const relationships = new Map();
  let date1904 = false;
  if (!streamXml(bytes, 'xl/workbook.xml', { onopentag(node) {
    if (local(node.name) === 'workbookPr') date1904 = ['1', 'true'].includes(node.attributes.date1904);
    if (local(node.name) === 'sheet') definitions.push({ name: node.attributes.name, id: Object.entries(node.attributes).find(([key]) => key.includes(':') && local(key) === 'id')?.[1] });
  } }, resources)) throw new Error('Office 文件缺少 xl/workbook.xml');
  if (!definitions.length) throw new Error('工作簿没有可读取的工作表');
  if (!streamXml(bytes, 'xl/_rels/workbook.xml.rels', { onopentag(node) {
    if (local(node.name) === 'Relationship' && node.attributes.TargetMode !== 'External') {
      const target = node.attributes.Target || '';
      relationships.set(node.attributes.Id, path.posix.normalize(target.startsWith('/') ? target.slice(1) : `xl/${target}`));
    }
  } }, resources)) throw new Error('Office 文件缺少工作簿关系');
  const strings = [];
  let item = null;
  let textDepth = 0;
  let phonetic = 0;
  streamXml(bytes, 'xl/sharedStrings.xml', {
    onopentag(node) {
      const tag = local(node.name);
      if (tag === 'si') item = '';
      if (tag === 'rPh') phonetic++;
      if (tag === 't' && !phonetic) textDepth++;
    },
    ontext(text) {
      if (item !== null && textDepth) item += text;
    },
    oncdata(text) {
      if (item !== null && textDepth) item += text;
    },
    onclosetag(name) {
      const tag = local(name);
      if (tag === 't' && !phonetic) textDepth--;
      if (tag === 'rPh') phonetic--;
      if (tag === 'si') {
        strings.push(item);
        item = null;
      }
    }
  }, resources);
  const formats = new Map();
  const styles = [];
  let cellXfs = false;
  streamXml(bytes, 'xl/styles.xml', {
    onopentag(node) {
      const tag = local(node.name);
      if (tag === 'numFmt') formats.set(Number(node.attributes.numFmtId), node.attributes.formatCode);
      if (tag === 'cellXfs') cellXfs = true;
      if (tag === 'xf' && cellXfs) styles.push(Number(node.attributes.numFmtId));
    },
    onclosetag(name) {
      if (local(name) === 'cellXfs') cellXfs = false;
    }
  }, resources);
  const workbook = { sheets: [], date1904, expandedBytes: 0 };
  for (const definition of definitions) {
    const target = relationships.get(definition.id);
    if (!target || !/^xl\/worksheets\/[^/]+\.xml$/.test(target)) throw new Error('工作表引用无效或引用了外部内容');
    const sheet = { name: definition.name,
      rows: [],
      rowNumbers: [],
      formulas: [],
      formulaCount: 0,
      missingFormulaCache: 0,
      cellErrors: 0,
      xmlRows: 0,
      ignoredEmptyRows: 0 };
    let row = null;
    let rowNumber = 0;
    let previousColumn = -1;
    let cell = null;
    let capture = '';
    let rowHasFormula = false;
    if (!streamXml(bytes, target, {
      onopentag(node) {
        const tag = local(node.name);
        if (tag === 'row') {
          const nextRow = Number(node.attributes.r || rowNumber + 1);
          // 源行号必须符合Excel格式且递增，否则分页与引用无法准确对应原文件。
          if (!Number.isInteger(nextRow) || nextRow <= rowNumber || nextRow > 1048576) throw new Error('工作表源行号无效或不按顺序');
          row = [];
          rowHasFormula = false;
          rowNumber = nextRow;
          previousColumn = -1;
          sheet.xmlRows++;
        }
        if (tag === 'c' && row) {
          const column = node.attributes.r ? columnIndex(node.attributes.r) : previousColumn + 1;
          if (column >= 16384) throw new Error('工作表列位置超出Excel格式');
          previousColumn = column;
          cell = { column, address: node.attributes.r || `${column + 1}:${rowNumber}`, type: node.attributes.t, style: Number(node.attributes.s || 0), raw: '', inline: '', formula: '', hasFormula: false, phonetic: 0 };
        }
        if (cell && tag === 'rPh') cell.phonetic++;
        if (cell && ['v', 't', 'f'].includes(tag)) {
          capture = tag;
          if (tag === 'f') cell.hasFormula = true;
        }
      },
      ontext(text) {
        if (!cell) return;
        if (capture === 'v') cell.raw += text;
        if (capture === 't' && !cell.phonetic) cell.inline += text;
        if (capture === 'f') cell.formula += text;
      },
      oncdata(text) {
        if (!cell) return;
        if (capture === 'v') cell.raw += text;
        if (capture === 't' && !cell.phonetic) cell.inline += text;
        if (capture === 'f') cell.formula += text;
      },
      onclosetag(name) {
        const tag = local(name);
        if (cell && tag === 'rPh') cell.phonetic--;
        if (['v', 't', 'f'].includes(tag)) capture = '';
        if (tag === 'c' && cell) {
          let value = cell.raw;
          if (cell.type === 's' && value !== '') {
            const index = Number(value);
            if (!Number.isInteger(index) || index < 0 || index >= strings.length) throw new Error('共享字符串引用无效');
            value = strings[index];
          }
          else if (cell.type === 'inlineStr') value = cell.inline;
          else if (cell.type === 'b' && value !== '') value = value === '1';
          else if ((!cell.type || cell.type === 'n') && value !== '') {
            value = Number(value);
            if (!Number.isFinite(value)) throw new Error('工作表数值无效');
            const formatId = styles[cell.style];
            const format = (formats.get(formatId) || '').replace(/"[^"]*"|\\./g, '');
            if ((formatId >= 14 && formatId <= 17) || formatId === 22 || (formatId >= 27 && formatId <= 36) || /[yd]/i.test(format)) value = excelDate(value, date1904);
          }
          if (cell.type === 'e') sheet.cellErrors++;
          if (cell.hasFormula) {
            rowHasFormula = true;
            sheet.formulaCount++;
            if (cell.raw === '') sheet.missingFormulaCache++;
            if (sheet.formulas.length < 50) sheet.formulas.push({ cell: cell.address, formula: cell.formula, cachedValue: cell.raw === '' ? null : value });
          }
          // 格式化空单元格不占用稠密数组，不把样式延伸误算为真实数据量；0与false仍是有效值。
          if (value !== '' || cell.hasFormula) row[cell.column] = value === '' ? null : value;
          cell = null;
        }
        if (tag === 'row' && row) {
          if (rowHasFormula || row.some(value => value !== null && value !== undefined && value !== '')) {
            sheet.rows.push(row);
            sheet.rowNumbers.push(rowNumber);
          }
          else sheet.ignoredEmptyRows++;
          row = null;
        }
      }
    }, resources)) throw new Error(`工作表内容丢失：${definition.name}`);
    workbook.sheets.push(sheet);
  }
  workbook.expandedBytes = resources.expandedBytes;
  const summary = summarizeWorkbook(workbook);
  return { text: summary.text,
    images: [],
    requiresVision: false,
    spreadsheet: workbook,
    spreadsheetSummary: summary.sheets,
    sourceCharacters: summary.sourceCharacters };
}
module.exports = { parseSpreadsheet, columnIndex, excelDate };
