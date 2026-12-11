/** 创建可被真实 PDF 引擎读取的最小文档。
 * @param {string} text ASCII 文本；空字符串生成无文本层页面。
 * @param {number} pages 页面数量，每页含独立页码以验证完整性。
 * @param {boolean} graphics 是否在文字页中追加矢量图形。
 * @return {Buffer} 完整 PDF 文件。
 */
function makePdf(text = 'File recognition fixture', pages = 1, graphics = false) {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  const kids = [];
  for (let i = 1; i <= pages; i++) {
    const drawing = '0.3 0.6 0.9 rg 30 30 100 50 re f';
    const label = pages > 1 ? `${text} PAGE_${i}` : text;
    // 真实排版到页面内部，避免测试尾部标记被 PDF 引擎按页面边界裁掉。
    const lines = (label.match(/.{1,90}/g) || []).map(line => `(${line.replace(/[()\\]/g, '\\$&')}) Tj T*`).join(' ');
    const stream = text ? `BT /F1 10 Tf 12 TL 40 400 Td ${lines} ET` + (graphics ? drawing : '') : drawing;
    const pageId = objects.length + 1; const contentId = pageId + 1; kids.push(`${pageId} 0 R`);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 640 480] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`, `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pages} >>`;
  let output = '%PDF-1.4\n'; const offsets = [0];
  objects.forEach((object, index) => { offsets.push(Buffer.byteLength(output)); output += `${index + 1} 0 obj\n${object}\nendobj\n`; });
  const start = Buffer.byteLength(output);
  output += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` + offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  output += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(output);
}
module.exports = { makePdf };
