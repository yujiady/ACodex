import { t, currentLanguage } from './i18n.js';

/** 创建可独立打开的历史窗口，查看历史不会触发检查、下载或安装。
 * @param {object} options 分页读取、打开发布页、当前版本和错误通知回调。
 * @return {object} 打开历史窗口的方法。
 */
export function bindUpdateHistory({ load, openRelease, current, toast }) {
  const dialog = document.createElement('dialog');
  dialog.id = 'update-history-dialog';
  dialog.setAttribute('aria-labelledby', 'update-history-title');
  dialog.innerHTML = `<div class="update-dialog-header"><h2 id="update-history-title">更新历史</h2><button type="button" id="close-update-history" aria-label="关闭更新历史">✕</button></div><div class="update-dialog-body"><p id="update-history-status" role="status" aria-live="polite"></p><div id="update-history-list"></div></div><div class="update-dialog-actions"><button type="button" id="update-history-more" hidden>加载更多</button><button type="button" id="update-history-retry" hidden>重试</button></div>`;
  document.body.append(dialog);
  const byId = id => dialog.querySelector(`#${id}`);
  let entries = [];
  let nextPage = 1;
  let loading = false;
  let error = '';
  /** 刷新历史列表与分页状态，日期按当前界面语言本地化。
   * @return {void} 历史窗口已更新。
   */
  function render() {
    byId('update-history-title').textContent = t('更新历史');
    byId('close-update-history').setAttribute('aria-label', t('关闭更新历史'));
    byId('update-history-status').textContent = loading ? t('正在加载更新历史…') : error ? `${t('更新历史加载失败。')} ${t(error)}` : entries.length ? '' : t('暂无更新历史。');
    byId('update-history-more').hidden = loading || !!error || !nextPage;
    byId('update-history-more').textContent = t('加载更多');
    byId('update-history-retry').hidden = !error || loading;
    byId('update-history-retry').textContent = t('重试');
    const list = byId('update-history-list');
    list.replaceChildren();
    for (const entry of entries) {
      const article = document.createElement('article');
      article.className = 'update-history-entry';
      const heading = document.createElement('h3');
      heading.textContent = `v${entry.version}${entry.version === current() ? ` · ${t('当前版本')}` : ''}`;
      const date = document.createElement('p');
      date.className = 'update-versions';
      const published = new Date(entry.publishedAt);
      date.textContent = Number.isNaN(published.getTime()) ? '' : published.toLocaleDateString(currentLanguage());
      const notes = document.createElement('pre');
      notes.className = 'update-history-notes';
      notes.setAttribute('data-i18n-skip', '');
      notes.textContent = entry.notes || t('此版本未提供更新说明。');
      const link = document.createElement('button');
      link.type = 'button';
      link.textContent = t('查看发布页');
      link.onclick = () => Promise.resolve()
        .then(() => openRelease(entry.url))
        .catch(failure => toast(failure.message));
      article.append(heading, date, notes, link);
      list.append(article);
    }
  }
  /** 获取下一页，失败后保留已加载内容，并在相同页码重试。
   * @return {Promise<void>} 条目已追加或可重试的错误已展示。
   */
  async function more() {
    if (loading || !nextPage) return;
    loading = true;
    error = '';
    render();
    try {
      const result = await load(nextPage);
      const known = new Set(entries.map(entry => entry.version));
      entries = [...entries, ...result.entries.filter(entry => !known.has(entry.version))];
      nextPage = result.nextPage;
    } catch (failure) {
      error = failure.message;
    }
    finally {
      loading = false;
      render();
    }
  }
  /** 打开历史窗口并加载首屏；再次打开复用已加载条目。
   * @return {Promise<void>} 窗口已展示。
   */
  async function open() {
    if (!dialog.open) dialog.showModal();
    if (!entries.length) await more();
  }
  byId('close-update-history').onclick = () => dialog.close();
  byId('update-history-more').onclick = byId('update-history-retry').onclick = () => {
    void more();
  };
  document.addEventListener('languagechange', render);
  render();
  return { open };
}
