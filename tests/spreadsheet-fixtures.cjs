const { zipSync, strToU8 } = require('fflate');
/** 将工作表XML包装为本地测试压缩包。
 * @param {string} sheet XML工作表内容。
 * @param {object} options 样式、共享字符串及纪元。
 * @return {Buffer} 最小XLSX样本。
 */
function workbookFixture(sheet, options = {}) {
  const files = { 'xl/workbook.xml': `<workbook xmlns:r="r"><workbookPr date1904="${options.date1904 ? 1 : 0}"/><sheets><sheet name="明细" r:id="r1"/></sheets></workbook>`, 'xl/_rels/workbook.xml.rels': `<Relationships><Relationship Id="r1" Target="${options.target || 'worksheets/sheet2.xml'}" ${options.external ? 'TargetMode="External"' : ''}/></Relationships>`, 'xl/worksheets/sheet2.xml': sheet };
  if (options.strings) files['xl/sharedStrings.xml'] = options.strings;
  if (options.styles) files['xl/styles.xml'] = options.styles;
  return Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([key, value]) => [key, strToU8(value)]))));
}
module.exports = { workbookFixture };
