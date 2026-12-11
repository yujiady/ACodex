import { t } from './i18n.js';

/** 可以在浏览器中直接打开的代码块语言。 */
const BROWSABLE = new Set(['html', 'xhtml', 'svg']);

/** 读取代码块声明的语言，marked 用 language-xxx 类名标注。
 * @param {HTMLElement} code 代码块元素。
 * @return {string} 小写语言名，未声明时为空字符串。
 */
function blockLanguage(code) {
  const name = [...code.classList].find(item => item.startsWith('language-'));
  return name ? name.slice('language-'.length).toLowerCase() : '';
}

/** 给可浏览的输出代码块加上「预览 / 导出」工具条。
 * 已在工具条内的代码块会被跳过，流式重复渲染时不会叠加。
 * @param {ParentNode} root 消息区域或单个流式段落。
 * @return {void} 工具条已插入。
 */
export function enhanceHtmlBlocks(root) {
  for (const code of root.querySelectorAll('pre > code')) {
    const language = blockLanguage(code);
    if (!BROWSABLE.has(language)) continue;
    const pre = code.parentElement;
    if (pre.parentElement?.classList.contains('html-block')) continue;
    const wrapper = document.createElement('div');
    wrapper.className = 'html-block';
    const bar = document.createElement('div');
    bar.className = 'html-block-bar';
    const label = document.createElement('span');
    label.className = 'html-block-label';
    label.textContent = language === 'svg' ? 'SVG' : 'HTML';
    const actions = document.createElement('div');
    actions.className = 'html-block-actions';
    for (const [attribute, text, hint] of [
      ['data-preview-html', '预览', '在内置窗口预览'],
      ['data-open-html', '浏览器', '在系统浏览器中打开'],
      ['data-export-html', '导出', '导出 HTML']
    ]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute(attribute, '');
      button.textContent = t(text);
      button.title = t(hint);
      actions.append(button);
    }
    bar.append(label, actions);
    pre.replaceWith(wrapper);
    wrapper.append(bar, pre);
  }
}

/** 取工具条所属代码块的原始文本。
 * @param {Element} button 预览或导出按钮。
 * @return {string} 代码块源码，缺失时为空字符串。
 */
export function htmlBlockSource(button) {
  return button.closest('.html-block')?.querySelector('pre code')?.textContent || '';
}

/** 优先用文档 <title> 作为文件名，页面没有标题时交给调用方回落。
 * @param {string} source HTML 源码。
 * @return {string} 页面标题，没有时为空字符串。
 */
export function htmlDocumentTitle(source) {
  const title = String(source).match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  return (title || '').replace(/\s+/g, ' ').trim();
}
