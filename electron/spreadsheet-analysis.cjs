/** 转换明确的数字/百分数字符串，保留带前导零的标识符含义。
 * @param {unknown} value 原始单元格值。
 * @return {number|null} 数值，非数值或无效值返回null。
 */
function numeric(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || !/^[+-]?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?%?$/i.test(value.trim())) return null;
  const text = value.trim();
  const number = Number(text.replace(/%$/, '')) / (text.endsWith('%') ? 100 : 1);
  return Number.isFinite(number) ? number : null;
}
/** 将零基列序号转为Excel列字母。
 * @param {number} index 零基列序号。
 * @return {string} Excel列名。
 */
function columnName(index) {
  let result = '';
  for (let value = index + 1; value > 0; value = Math.floor((value - 1) / 26)) {
    result = String.fromCharCode(65 + ((value - 1) % 26)) + result;
  }
  return result;
}
const present = value => value !== null && value !== undefined && value !== '';
const numberText = value => value === null ? '不可用' : String(Number(value.toFixed(6)));

/** 识别表头并生成全部有效数据行的统计，样例和精确汇总明确分开。
 * @param {object} workbook 本地结构化工作簿；表头识别结果写回以供后续工具复用。
 * @return {object} 可发送模型的概览、字段统计和数据字符规模。
 */
function summarizeWorkbook(workbook) {
  const summaries = [];
  const text = ['表格已在本地完整读取。以下统计基于全量有效数据行，样例不等同完整明细；公式使用文件保存时的缓存值，未重新计算。'];
  let sourceCharacters = 0;
  for (const sheet of workbook.sheets) {
    if (!sheet.columns) {
      let headerIndex = 0;
      // 合并标题通常只有一个单元格；不能把它当成49列明细的字段行。
      if (sheet.rows[0]?.filter(present).length === 1 && sheet.rows[1]?.filter(present).length > 1) headerIndex = 1;
      const candidate = sheet.rows[headerIndex] || [];
      const hasHeader = candidate.filter(present).length > 0 && candidate.filter(present).every(value => typeof value === 'string' && numeric(value) === null);
      const width = sheet.rows.reduce((max, row) => Math.max(max, row.length), 0);
      sheet.columns = Array.from({ length: width }, (_, i) => {
        const name = hasHeader && present(candidate[i]) ? String(candidate[i]) : columnName(i);
        return { key: columnName(i), name, index: i };
      });
      sheet.headerRow = hasHeader ? sheet.rowNumbers[headerIndex] : null;
      sheet.prelude = hasHeader ? sheet.rows.slice(0, headerIndex) : [];
      if (hasHeader) {
        sheet.rows = sheet.rows.slice(headerIndex + 1);
        sheet.rowNumbers = sheet.rowNumbers.slice(headerIndex + 1);
      }
    }
    const columns = sheet.columns.map(column => ({ ...column, nonEmpty: 0, numericCount: 0, sum: 0, correction: 0, min: null, max: null, categories: new Map(), distinctExact: true, identifier: /(?:\b(?:id|uid|ip)\b)|唯一|编号|编码|账号|指纹|手机号|电话|姓名|邮箱/i.test(column.name) }));
    for (const row of sheet.rows) {
      for (const column of columns) {
        const value = row[column.index];
        if (!present(value)) continue;
        sourceCharacters += String(value).length;
        column.nonEmpty++;
        const number = numeric(value);
        if (number !== null && !column.identifier) {
          column.numericCount++;
          const adjusted = number - column.correction;
          const next = column.sum + adjusted;
          // 补偿求和减少大量小数累加误差，不能让看板金额受普通浮点累积误差影响。
          column.correction = (next - column.sum) - adjusted;
          column.sum = next;
          column.min = column.min === null ? number : Math.min(column.min, number);
          column.max = column.max === null ? number : Math.max(column.max, number);
        } else {
          const key = String(value);
          if (column.categories.has(key)) column.categories.set(key, column.categories.get(key) + 1);
          else if (column.categories.size < 65536) column.categories.set(key, 1);
          else column.distinctExact = false;
        }
      }
    }
    const summary = { name: sheet.name, headerRow: sheet.headerRow, rowCount: sheet.rows.length, ignoredEmptyRows: sheet.ignoredEmptyRows, formulaCount: sheet.formulaCount, missingFormulaCache: sheet.missingFormulaCache, cellErrors: sheet.cellErrors, columns: columns.map(column => ({ key: column.key, name: column.name, nonEmpty: column.nonEmpty, missing: sheet.rows.length - column.nonEmpty, identifier: column.identifier, role: column.identifier ? 'identifier' : column.numericCount ? 'numeric' : 'category', numericCount: column.numericCount, sum: column.numericCount ? column.sum : null, average: column.numericCount ? column.sum / column.numericCount : null, min: column.min, max: column.max, distinctCount: column.numericCount ? null : column.categories.size, distinctExact: column.distinctExact, top: [...column.categories].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([value, count]) => ({ value: value.slice(0, 80), count, valueTruncated: value.length > 80 })) })) };
    summaries.push(summary);
    text.push(`工作表：${sheet.name}；表头行${sheet.headerRow ?? '未识别'}；数据行${summary.rowCount}；字段${summary.columns.length}；跳过格式空行${sheet.ignoredEmptyRows}。`);
    text.push('字段：' + summary.columns.map(column => `${column.key}=${column.name}`).join('；'));
    for (const column of summary.columns) text.push(column.numericCount ? `${column.key} ${column.name}：有效数值${column.numericCount}，空值${column.missing}，合计${numberText(column.sum)}，均值${numberText(column.average)}，范围${numberText(column.min)}～${numberText(column.max)}。` : `${column.key} ${column.name}：非空${column.nonEmpty}，空值${column.missing}，${column.distinctExact ? '去重数' : '去重数下界'}${column.distinctCount}；常见值${column.identifier ? '标识符不作为数值求和' : column.top.map(value => `${value.value}${value.valueTruncated ? '…' : ''}:${value.count}`).join('、')}。`);
    if (sheet.formulaCount) text.push(`公式${sheet.formulaCount}个，缺失缓存${sheet.missingFormulaCache}个，错误单元格${sheet.cellErrors}个；相关指标必须检查缓存状态。`);
    text.push('仅供核对的前两行样例（不用于代替全量统计）：');
    for (let i = 0; i < Math.min(2, sheet.rows.length); i++) {
      text.push(sheet.columns.filter(column => present(sheet.rows[i][column.index])).map(column => {
        const cell = `${column.key}${sheet.rowNumbers[i]}`;
        const formula = sheet.formulas.find(value => value.cell === cell);
        return `${cell}: ${columns[column.index].identifier ? '（标识符留在本地）' : String(sheet.rows[i][column.index]).slice(0, 80)}${formula ? ` [公式：${formula.formula}；值为保存时缓存]` : ''}`;
      }).join('\t'));
    }
  }
  return { text: text.join('\n'), sheets: summaries, sourceCharacters };
}

/** 根据列名或字母定位字段，重名时要求使用明确列字母。
 * @param {object} sheet 工作表。
 * @param {string} field 列字母或原始字段名。
 * @return {object} 字段定义。
 * @throws {Error} 字段不存在或重名。
 */
function resolveColumn(sheet, field) {
  if (typeof field !== 'string') throw new Error('请指定字段名或列字母');
  const key = sheet.columns.find(column => column.key === field);
  if (key) return key;
  const matches = sheet.columns.filter(column => column.name === field);
  if (matches.length !== 1) throw new Error(matches.length ? '字段重名，请使用列字母' : `字段不存在：${field}`);
  return matches[0];
}

/** 对本地全量明细进行筛选和精确聚合，不运行模型提供的代码。
 * @param {object} workbook 已解析的完整工作簿。
 * @param {object} options 工作表、分组、数值字段、操作、筛选和可选分箱。
 * @return {object} 全量口径与有界分组结果；超出展示数量时明确标记。
 * @throws {Error} 字段、筛选、分箱或统计参数无效。
 */
function analyzeSpreadsheet(workbook, options = {}) {
  const sheet = options.sheet ? workbook.sheets.find(value => value.name === options.sheet) : workbook.sheets[0];
  if (!sheet) throw new Error('工作表不存在');
  const operation = options.operation || 'count';
  if (!['count', 'sum', 'average', 'min', 'max', 'distinct'].includes(operation)) throw new Error('统计操作无效');
  const group = options.groupBy ? resolveColumn(sheet, options.groupBy) : null;
  const metric = options.column ? resolveColumn(sheet, options.column) : null;
  if (operation !== 'count' && !metric) throw new Error('此统计操作需要指定数值或去重字段');
  const limit = options.limit ?? 20;
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new Error('分组展示数量需在1到50之间');
  const bin = options.binWidth;
  if (bin !== undefined && (typeof bin !== 'number' || !Number.isFinite(bin) || bin <= 0 || !group)) throw new Error('分箱宽度需为正数并指定分组字段');
  if (options.timeUnit && (!['day', 'month', 'year'].includes(options.timeUnit) || !group)) throw new Error('时间分组参数无效');
  const filters = options.filters || [];
  if (!Array.isArray(filters) || filters.length > 8) throw new Error('最多支持8项筛选条件');
  const rules = filters.map(filter => {
    if (!['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'contains'].includes(filter.operator) || !['string', 'number', 'boolean'].includes(typeof filter.value)) throw new Error('筛选条件无效');
    return { ...filter, field: resolveColumn(sheet, filter.column) };
  });
  const fresh = () => ({
    count: 0,
    numericCount: 0,
    missing: 0,
    sum: 0,
    correction: 0,
    min: null,
    max: null,
    distinct: new Set()
  });
  const groups = new Map();
  const total = fresh();
  const add = (state, row) => {
    state.count++;
    if (!metric) return;
    const value = row[metric.index];
    if (!present(value)) {
      state.missing++;
      return;
    }
    if (operation === 'distinct') {
      state.distinct.add(JSON.stringify(value));
      return;
    }
    const number = numeric(value);
    if (number === null) return;
    state.numericCount++;
    const adjusted = number - state.correction;
    const sum = state.sum + adjusted;
    state.correction = (sum - state.sum) - adjusted;
    state.sum = sum;
    state.min = state.min === null ? number : Math.min(state.min, number);
    state.max = state.max === null ? number : Math.max(state.max, number);
  };
  for (const row of sheet.rows) {
    if (!rules.every(rule => {
      const value = row[rule.field.index];
      const leftNumber = numeric(value);
      const rightNumber = numeric(rule.value);
      const left = leftNumber !== null && rightNumber !== null ? leftNumber : String(value ?? '');
      const right = leftNumber !== null && rightNumber !== null ? rightNumber : String(rule.value);
      return ({ eq: () => left === right, ne: () => left !== right, gt: () => present(value) && left > right, gte: () => present(value) && left >= right, lt: () => present(value) && left < right, lte: () => present(value) && left <= right, contains: () => String(value ?? '').includes(String(rule.value)) })[rule.operator]();
    })) continue;
    let key = group ? row[group.index] : '全部';
    if (group && bin !== undefined) {
      const number = numeric(key);
      key = number === null ? '（非数值/空值）' : `${Math.floor(number / bin) * bin}–<${(Math.floor(number / bin) + 1) * bin}`;
    }
    if (group && options.timeUnit) {
      const date = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(String(key ?? ''));
      key = !date ? '（日期无效/空值）' : options.timeUnit === 'year' ? date[1] : `${date[1]}-${date[2].padStart(2, '0')}${options.timeUnit === 'day' ? '-' + date[3].padStart(2, '0') : ''}`;
    }
    if (!present(key)) key = '（空值）';
    const label = String(key);
    if (!groups.has(label)) groups.set(label, fresh());
    add(groups.get(label), row);
    add(total, row);
  }
  const finish = state => ({ rowCount: state.count, numericCount: operation === 'distinct' ? null : state.numericCount, missing: state.missing, nonNumeric: operation === 'distinct' ? null : metric ? state.count - state.missing - state.numericCount : 0, value: operation === 'count' ? state.count : operation === 'distinct' ? state.distinct.size : !state.numericCount ? null : operation === 'sum' ? state.sum : operation === 'average' ? state.sum / state.numericCount : state[operation] });
  const result = [...groups].map(([key, state]) => ({
    group: key.slice(0, 200),
    labelTruncated: key.length > 200,
    ...finish(state)
  }));
  if (options.sortBy === 'key') {
    result.sort((a, b) => a.group.localeCompare(b.group, 'zh', { numeric: true }));
  } else {
    result.sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity) || b.rowCount - a.rowCount);
  }
  return { sheet: sheet.name,
    dataRows: sheet.rows.length,
    matchedRows: total.count,
    headerRow: sheet.headerRow,
    groupBy: group?.name || null,
    column: metric?.name || null,
    operation,
    grandTotal: finish(total),
    totalGroups: result.length,
    truncated: result.length > limit,
    groups: result.slice(0, limit),
    formulaCache: {
      formulas: sheet.formulaCount,
      missing: sheet.missingFormulaCache,
      errors: sheet.cellErrors,
      recalculated: false
    }
  };
}
/** 返回小窗口明细，显示原始Excel行号，不让大表格整体进入模型上下文。
 * @param {object} workbook 本地完整工作簿。
 * @param {object} options 工作表、源行号、展示行数与选定列。
 * @return {object} 有界样例和后续行号；被缩短的单元格明确标记。
 * @throws {Error} 工作表或范围无效。
 */
function readSpreadsheet(workbook, options = {}) {
  const sheet = options.sheet ? workbook.sheets.find(value => value.name === options.sheet) : workbook.sheets[0];
  if (!sheet) throw new Error('工作表不存在');
  const startRow = options.startRow ?? (sheet.rowNumbers[0] || 1);
  const limit = options.limit ?? 5;
  if (!Number.isInteger(startRow) || startRow < 1 || !Number.isInteger(limit) || limit < 1 || limit > 20) throw new Error('明细读取需指定有效源行号，每次最多20行');
  if (options.columns && (!Array.isArray(options.columns) || options.columns.length > 12 || !options.columns.length)) throw new Error('明细每次选择1到12列');
  const columns = options.columns ? options.columns.map(field => resolveColumn(sheet, field)) : sheet.columns.slice(0,
    8);
  const rows = [];
  let budget = 6000;
  let nextRow = null;
  for (let i = 0; i < sheet.rows.length; i++) {
    if (sheet.rowNumbers[i] < startRow) continue;
    const entry = { row: sheet.rowNumbers[i], values: columns.map(column => {
      const value = sheet.rows[i][column.index] ?? null;
      return typeof value === 'string' && value.length > 200 ? value.slice(0, 200) + '…（样例省略）' : value;
    }) };
    const length = JSON.stringify(entry).length;
    if (rows.length >= limit || length > budget) {
      nextRow = sheet.rowNumbers[i];
      break;
    }
    rows.push(entry);
    budget -= length;
  }
  return { sheet: sheet.name,
    totalDataRows: sheet.rows.length,
    columns: columns.map(({ key, name }) => ({ key, name })),
    rows,
    nextRow,
    truncated: nextRow !== null };
}

/** 构造本地看板数据，明细只写本地文件，不经由模型回传。
 * @param {object} workbook 完整工作簿。
 * @param {object} options 工作表及可选列。
 * @return {object} 可序列化的完整看板数据。
 * @throws {Error} 工作表或列不存在。
 */
function spreadsheetDataset(workbook, options = {}) {
  const sheet = options.sheet ? workbook.sheets.find(value => value.name === options.sheet) : workbook.sheets[0];
  if (!sheet) throw new Error('工作表不存在');
  if (options.columns && (!Array.isArray(options.columns) || !options.columns.length || options.columns.length > 16384)) throw new Error('导出列无效');
  const columns = options.columns ? options.columns.map(field => resolveColumn(sheet, field)) : sheet.columns;
  return { sheet: sheet.name,
    headerRow: sheet.headerRow,
    rowCount: sheet.rows.length,
    columns: columns.map(({ key, name }) => ({ key, name })),
    sourceRows: sheet.rowNumbers,
    rows: sheet.rows.map(row => columns.map(column => row[column.index] ?? null)),
    formulaCache: { recalculated: false, missing: sheet.missingFormulaCache, errors: sheet.cellErrors } };
}
module.exports = { summarizeWorkbook, analyzeSpreadsheet, readSpreadsheet, spreadsheetDataset, numeric, columnName };
