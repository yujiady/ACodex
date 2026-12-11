import { marked } from '../node_modules/marked/lib/marked.esm.js';
import DOMPurify from '../node_modules/dompurify/dist/purify.es.mjs';

const CACHE_LIMIT = 400;
const markdownCache = new Map();

/** 渲染并净化 Markdown，禁止脚本、表单与外部图片。
 * @param {string} value Markdown 源文本。
 * @return {string} 已净化的 HTML。
 */
export const markdown = value => DOMPurify.sanitize(marked.parse(value || '', { breaks: true }), { FORBID_TAGS: ['img', 'iframe', 'style', 'form', 'input'], FORBID_ATTR: ['style'] });

/** 带缓存的净化渲染；已完成消息内容不变，流式期间避免对全量历史重复解析。
 * @param {string} value Markdown 源文本。
 * @return {string} 已净化的 HTML。
 */
export function cachedMarkdown(value) {
  if (markdownCache.size > CACHE_LIMIT) markdownCache.clear();
  let html = markdownCache.get(value);
  if (html === undefined) {
    html = markdown(value);
    markdownCache.set(value, html);
  }
  return html;
}
