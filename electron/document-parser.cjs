const path = require('node:path');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
const { unzipSync } = require('fflate');
const { XMLParser } = require('fast-xml-parser');
const { parseSpreadsheet } = require('./spreadsheet-parser.cjs');
const MAX_TEXT = 256000;
const MAX_IMAGES = 30;
const MAX_PDF_IMAGES = 256;

/** 检查转换后的体积，拒绝静默截断导致模型误以为读完全文。
 * @param {object} result 文本及图片解析结果。
 * @param {number} maxImages 实际图片数量上限，PDF 与 Office 按各自转换方式设置。
 * @return {object} 通过限制的结果。
 * @throws {Error} 解析结果超过安全上限。
 */
function bounded(result, maxImages = MAX_IMAGES) {
  if (result.text.length > MAX_TEXT) throw new Error('文档提取后的正文超过 25.6 万字符，请拆分文档后上传');
  if (result.images.length > maxImages) throw new Error(maxImages === MAX_PDF_IMAGES ? 'PDF 需要识别的图片页面超过 256 页，请拆分文档或关闭图片输入后提取文字' : 'Office 内嵌图片超过 30 张，请拆分文档后上传');
  if (result.images.reduce((n, image) => n + image.data.length, 0) > 24 * 1024 * 1024) throw new Error('文档展开后的图片合计超过 18MB，请拆分文档或关闭图片输入后提取文字');
  return result;
}

/** 保留 XML 的文档顺序，提取段落与表格边界。
 * @param {Array} nodes 按原文顺序排列的 XML 节点。
 * @return {string} 可供模型阅读的正文。
 */
function orderedText(nodes) {
  let text = '';
  for (const node of nodes || []) {
    for (const [key, value] of Object.entries(node)) {
      if (key === '#text') text += String(value);
      else if (Array.isArray(value)) {
        text += orderedText(value);
        if (['p', 'tr', 'row', 'br'].includes(key)) text += '\n';
        if (['tc', 'c', 'tab'].includes(key)) text += '\t';
      }
    }
  }
  return text;
}

/** 解析 Office Open XML，保留工作表、单元格和幻灯片定位。
 * @param {Buffer} bytes 原始 Office 压缩包。
 * @param {string} extension 已校验的扩展名。
 * @return {object} 文本与内嵌图片。
 * @throws {Error} 包格式损坏、加密或展开体积超限。
 */
function parseOffice(bytes, extension) {
  // 工作表XML天然比压缩文件大得多；流式路径不套用小文档的DOM展开阈值。
  if (extension === '.xlsx') return parseSpreadsheet(bytes);
  let expanded = 0;
  const files = unzipSync(bytes, { filter(entry) {
    // 在解压前检查中央目录声明的大小，避免压缩炸弹占满桌面进程内存。
    expanded += entry.originalSize;
    if (expanded > 48 * 1024 * 1024 || entry.originalSize > 16 * 1024 * 1024) throw new Error('Office 解压后超过 48MB 或单项超过 16MB');
    return /\.(xml|rels|png|jpe?g)$/i.test(entry.name);
  } });
  const xml = new XMLParser({
    ignoreAttributes: false,
    removeNSPrefix: true,
    processEntities: true,
    parseTagValue: false,
    parseAttributeValue: false
  });
  const ordered = new XMLParser({
    preserveOrder: true,
    removeNSPrefix: true,
    processEntities: true,
    parseTagValue: false
  });
  const read = name => {
    const source = files[name];
    if (!source) throw new Error(`Office 文件缺少 ${name}，请确认文件完整且未加密`);
    const text = Buffer.from(source).toString('utf8');
    if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new Error('不支持包含外部实体声明的 Office 文件');
    return text;
  };
  const list = value => value == null ? [] : Array.isArray(value) ? value : [value];
  let text = '';
  if (extension === '.docx') text = orderedText(ordered.parse(read('word/document.xml')));
  if (extension === '.pptx') {
    const presentation = xml.parse(read('ppt/presentation.xml'));
    const relations = xml.parse(read('ppt/_rels/presentation.xml.rels'));
    const targets = new Map(list(relations.Relationships?.Relationship).filter(r => r['@_TargetMode'] !== 'External').map(r => [r['@_Id'], path.posix.normalize(r['@_Target'].startsWith('/') ? r['@_Target'].slice(1) : `ppt/${r['@_Target']}`)]));
    // 幻灯片文件名并不代表播放顺序，必须沿 presentation 中的关系读取。
    const slides = list(presentation.presentation?.sldIdLst?.sldId).map(slide => targets.get(slide['@_id']));
    if (!slides.length) throw new Error('演示文稿没有可解析的幻灯片');
    if (slides.some(name => !/^ppt\/slides\//.test(name || ''))) throw new Error('幻灯片引用无效');
    text = slides.map((name, index) => `幻灯片 ${index + 1}\n${orderedText(ordered.parse(read(name)))}`).join('\n\n');
  }

  const images = Object.keys(files).filter(name => /^(word|ppt|xl)\/media\/.*\.(png|jpe?g)$/i.test(name)).sort().map(name => ({ label: `内嵌图片 ${path.posix.basename(name)}`, mime: /\.png$/i.test(name) ? 'image/png' : 'image/jpeg', data: Buffer.from(files[name]).toString('base64') }));
  if (!text.trim() && !images.length) throw new Error('文件没有可读取的正文或图片');
  return bounded({ text, images, requiresVision: !text.trim() });
}

/** 提取 PDF 文字并渲染页面，让仅支持图片的模型也能读取图表与扫描件。
 * @param {Buffer} bytes PDF 原始内容。
 * @param {boolean} render 是否生成页面图片。
 * @return {Promise<object>} 带页码的文本及页面图片。
 * @throws {Error} PDF 无效、加密、实际展开资源超限或解析失败。
 */
async function parsePdf(bytes, render) {
  const canvas = require('@napi-rs/canvas');
  // PDF.js 的 Node 路径需要这些图形原语，工作线程没有浏览器全局对象。
  for (const key of ['DOMMatrix', 'ImageData', 'Path2D']) globalThis[key] ??= canvas[key];
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  // PDF.js 校验 URL 时仅接受正斜杠结尾；Windows 文件系统同样支持这种路径。
  const packageRoot = path.dirname(require.resolve('pdfjs-dist/package.json')).replaceAll('\\', '/');
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, useSystemFonts: true, standardFontDataUrl: `${packageRoot}/standard_fonts/`, cMapUrl: `${packageRoot}/cmaps/`, cMapPacked: true, wasmUrl: `${packageRoot}/wasm/` });
  try {
    const pdf = await task.promise;
    const result = { text: '', images: [], requiresVision: false, pageCount: pdf.numPages };
    const graphicOps = new Set(['constructPath', 'shadingFill', 'paintImageXObject', 'paintInlineImageXObject', 'paintImageMaskXObject', 'paintImageMaskXObjectGroup', 'paintImageXObjectRepeat', 'paintImageMaskXObjectRepeat', 'paintSolidColorImageMask'].map(name => pdfjs.OPS[name]).filter(Number.isInteger));
    for (let index = 1; index <= pdf.numPages; index++) {
      const page = await pdf.getPage(index);
      const content = await page.getTextContent();
      const text = content.items.map(item => (item.str || '') + (item.hasEOL ? '\n' : ' ')).join('').trim();
      if (!text) result.requiresVision = true;
      result.text += `第 ${index} 页\n${text || '（此页无文本层，需要查看页面图片）'}\n\n`;
      // 纯文字页无需再发一张相同内容的图片；图表、矢量绘图及扫描页仍保留完整页面，避免丢失视觉信息。
      const enabled = Array.isArray(render) ? render.includes(index) : render;
      const visual = enabled && (!text || (await page.getOperatorList()).fnArray.some(op => graphicOps.has(op)));
      if (visual) {
        const size = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(1.8, 1800 / Math.max(size.width, size.height)) });
        const surface = canvas.createCanvas(Math.max(1, Math.ceil(viewport.width)),
          Math.max(1, Math.ceil(viewport.height)));
        await page.render({ canvasContext: surface.getContext('2d'), viewport }).promise;
        // 长文档图片采用高质量 JPEG，减少无损整页截图造成的请求体膨胀；文字本身始终独立完整提取。
        const mime = pdf.numPages > 20 ? 'image/jpeg' : 'image/png';
        result.images.push({ label: `第 ${index} 页`, mime, data: surface.toBuffer(mime, 90).toString('base64') });
      }
      bounded(result, MAX_PDF_IMAGES);
      page.cleanup();
    }
    return result;
  } finally {
    await task.destroy();
  }
}

/** 在有超时与堆上限的工作线程解析附件，不阻塞 Electron 主进程。
 * @param {string} name 原文件名。
 * @param {Buffer} bytes 文件内容。
 * @param {boolean} render 是否需要 PDF 页面图片。
 * @return {Promise<object>} 可持久化的解析结果。
 * @throws {Error} 解析失败、超时或工作线程内存不足。
 */
function parseDocument(name, bytes, render = true) {
  return new Promise((resolve, reject) => {
    // Node 工作线程通过真实文件系统读取脚本和原生模块，安装版必须使用解包后的入口。
    const entry = __filename.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
    const worker = new Worker(entry,
      { workerData: { name, bytes, render }, resourceLimits: { maxOldGenerationSizeMb: 256 } });
    const timer = setTimeout(() => {
      void worker.terminate();
      reject(new Error('文件解析超过 60 秒，请拆分文件后重试'));
    }, 60000);
    worker.once('message', result => {
      if (result.error) {
        reject(new Error(result.error));
      } else {
        resolve(result);
      }
    });
    worker.once('error', reject);
    worker.once('exit', code => {
      clearTimeout(timer);
      if (code !== 0) reject(new Error('文件解析线程意外退出'));
    });
  });
}

if (!isMainThread) {
  void (async () => {
    try {
      const bytes = Buffer.from(workerData.bytes);
      const extension = path.extname(workerData.name).toLowerCase();
      parentPort.postMessage(extension === '.pdf' ? await parsePdf(bytes, workerData.render) : parseOffice(bytes, extension));
    } catch (error) {
      parentPort.postMessage({ error: `无法解析文件：${error.message}` });
    }
  })();
}
module.exports = { parseDocument };
