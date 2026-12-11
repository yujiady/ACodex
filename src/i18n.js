import { resolveLanguage, translate } from './i18n-catalog.mjs';
let language = 'zh-CN';
const protectedContent = '[data-i18n-skip]:not([data-i18n-skip="false"]), .assistant-segment, .message.user, .tool-result pre, .task-title, .space-name, .file-entry, .attachment-chip > span, #editor-path, #git-branch-name, #model-card h3, .model-card-id, #profile-list [data-profile], #model-picker-list button > span:nth-child(2), #draft-space option:not([value=""]), #model-select option:not([value=""]), script, style, code';
const attributes = ['title', 'placeholder', 'aria-label'];

/** 翻译非 DOM 交互文案，例如确认对话框和内置提示模板。
 * @param {string} source 中文源文案。
 * @return {string} 当前语言的文案。
 */
export function t(source) {
  return translate(source, language);
}

/** 读取已经解析系统跟随设置的有效界面语言。
 * @return {string} zh-CN 或 en-US，与当前界面翻译保持一致。
 */
export function currentLanguage() {
  return language;
}

/** 将静态模板和动态组件绑定到同一词典，切换时恢复中文源文案。
 * @return {object} apply 方法接收保存的语言偏好与系统语言。
 */
export function bindI18n() {
  const sources = new WeakMap();
  /** 保留源字符串，防止多次切换后把译文当成新的翻译键。
   * @param {object} owner 文本节点或元素。
   * @param {string} key 文本或属性名。
   * @param {string} current 当前显示内容。
   * @return {string} 当前语言应该显示的文案。
   */
  function localized(owner, key, current) {
    let records = sources.get(owner);
    if (!records) {
      records = new Map();
      sources.set(owner, records);
    }
    let record = records.get(key);
    if (!record || record.output !== current) record = { source: current };
    record.output = t(record.source);
    records.set(key, record);
    return record.output;
  }
  /** 更新单个子树，跳过用户消息、文件、模型名称和编辑内容。
   * @param {Node} root 变化的节点或完整文档。
   * @return {void} 界面文案已更新。
   */
  function refresh(root) {
    const parent = root.nodeType === Node.TEXT_NODE ? root.parentElement : root;
    // 消息区域的所有固定文案都在模板生成时翻译，跳过整棵消息树避免流式期间重复扫描。
    if (parent?.closest?.(protectedContent) || parent?.closest?.('#messages')) return;
    if (root.nodeType === Node.TEXT_NODE) {
      const next = localized(root, 'text', root.nodeValue);
      if (root.nodeValue !== next) root.nodeValue = next;
      return;
    }
    if (root.nodeType === Node.ELEMENT_NODE) {
      for (const key of attributes) {
        if (root.hasAttribute(key)) {
        // 标题可能是用户提供的名称，只有固定控件文案才进入翻译。
          if (root.matches('.chat-name, .project-select')) continue;
          const current = root.getAttribute(key);
          const next = localized(root, key, current);
          if (current !== next) root.setAttribute(key, next);
        }
      }
    }
    for (const child of root.childNodes) refresh(child);
  }
  const observer = new MutationObserver(records => {
    for (const record of records) {
      if (record.type === 'childList') for (const node of record.addedNodes) refresh(node);
      else refresh(record.target);
    }
  });
  observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: [...attributes, 'data-i18n-skip'] });
  return {
    /** 应用语言并重新翻译已存在的界面，保持输入草稿和选择状态。
     * @param {string} preference 保存的语言偏好。
     * @param {string} systemLocale 操作系统语言。
     * @return {void} 文档语言和界面已同步。
     */
    apply(preference, systemLocale) {
      language = resolveLanguage(preference, systemLocale);
      document.documentElement.lang = language;
      refresh(document.documentElement);
      document.getElementById('interface-language').value = preference;
      document.dispatchEvent(new CustomEvent('languagechange'));
    }
  };
}
