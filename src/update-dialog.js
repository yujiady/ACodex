import { t } from './i18n.js';

/** 各阶段标题的文案键，实际翻译在渲染时进行。 */
const PHASE_TITLES = { idle: '检查软件更新', checking: '正在检查更新…', latest: '已是最新版本', unpublished: '暂无正式版本', available: '发现新版本', manual: '发现新版本', downloading: '正在下载新版本', downloaded: '更新已准备就绪', installing: '正在重启更新…', error: '暂时无法完成更新' };
/** 各阶段的状态图标，未列出的阶段使用下载箭头。 */
const PHASE_SYMBOLS = { latest: '✓', downloaded: '✓', error: '!', unpublished: 'i' };
/** 关闭按钮在各阶段的文案，未列出的阶段使用「知道了」。 */
const PHASE_DISMISS = { checking: '关闭', downloading: '关闭', available: '稍后', downloaded: '关闭', manual: '稍后', error: '关闭', installing: '关闭' };

/** 生成当前阶段的状态说明。
 * @param {object} next 更新快照。
 * @return {string} 待翻译的状态文案。
 */
function phaseMessage(next) {
  const percent = Math.floor(next.percent || 0);
  switch (next.phase) {
    case 'checking': return '正在查询发布源…';
    case 'unpublished': return '尚未发布正式版本。';
    case 'latest': return '当前已是最新版本，无需更新。';
    case 'downloading': return `正在下载 v${next.latest}：${percent}%`;
    case 'available': return '点击立即更新，下载完成后将自动安装并重启。';
    case 'downloaded': return next.error ? `${t('更新包已校验，暂未安装。')} ${t(next.error)}` : '正在准备自动安装更新…';
    case 'installing': return next.visibleInstaller ? '数据已保存，即将关闭应用并启动安装程序。请在安装窗口中查看进度，完成后启动新版。' : '数据已保存，即将退出应用并安装更新，完成后自动重新打开。请稍候。';
    case 'error': return `更新失败：${next.error}`;
    case 'manual': return `发现新版本 v${next.latest}，当前为 v${next.current}。 ${next.reason || ''}`;
    default: return '';
  }
}

/** 未签名安装包的系统提示，仅在相关平台与阶段显示。
 * @param {object} next 更新快照。
 * @param {boolean} hasRelease 是否已取得远端版本。
 * @return {string} 待翻译的提示文案，空字符串表示不显示。
 */
function unsignedHint(next, hasRelease) {
  if (!hasRelease) return '';
  if (next.platform === 'win32' && next.kind === 'nsis') return '安装包尚未签名，Windows 可能显示 SmartScreen。请确认更新来自 GitHub Releases，并在提示中选择“更多信息 → 仍要运行”；安装窗口接管更新时应用关闭属于正常流程。';
  if (next.platform === 'darwin' && next.phase === 'manual') return '当前 macOS 安装包未签名，系统可能拦截首次打开。请确认来源后，在“系统设置 → 隐私与安全性”中允许打开；应用不会绕过系统签名校验。';
  return '';
}

/** 建立更新弹窗，复用主进程的更新事务，关闭窗口不会中断后台下载。
 * @param {object} options 检查、立即更新、手动下载、更新历史及错误提示回调。
 * @return {object} 打开弹窗和渲染更新快照的方法。
 */
export function bindUpdateDialog({ check, install, download, history, toast }) {
  const dialog = document.createElement('dialog');
  dialog.id = 'update-dialog';
  dialog.setAttribute('aria-labelledby', 'update-dialog-title');
  dialog.innerHTML = `<div class="update-dialog-header"><span id="update-dialog-title">软件更新</span><button type="button" id="close-update" aria-label="关闭更新窗口">✕</button></div><div class="update-dialog-body"><div class="update-hero"><div class="update-logo"><img src="./assets/icon.png" alt=""><span id="update-symbol" aria-hidden="true"></span></div><div class="update-overview"><h2 id="update-heading"></h2><p id="update-status" role="status" aria-live="polite"></p><p id="update-versions" class="update-versions"></p><p id="update-unsigned-note" class="update-unsigned-note" role="note" hidden></p></div></div><div id="update-download" hidden><progress id="update-progress" max="100" value="0" aria-label="更新下载进度"></progress><p id="update-download-note">下载完成后将自动安装并重启，请等待更新完成。</p></div><section id="update-release" hidden aria-labelledby="update-release-title"><h3 id="update-release-title">更新内容</h3><pre id="update-notes" data-i18n-skip></pre></section></div><div class="update-dialog-actions"><button type="button" id="update-dismiss">知道了</button><button type="button" id="download-update" hidden>手动下载</button><button type="button" id="update-retry" hidden>重试</button><button type="button" id="install-update" class="primary" hidden>立即更新</button></div>`;
  document.body.append(dialog);
  const byId = id => dialog.querySelector(`#${id}`);
  const historyButton = document.createElement('button');
  historyButton.type = 'button';
  historyButton.id = 'update-history';
  historyButton.textContent = t('更新历史');
  historyButton.onclick = () => {
    void history();
  };
  dialog.querySelector('.update-dialog-actions').prepend(historyButton);
  let snapshot = { phase: 'idle' };
  let requesting = false;
  /** 同步进度条与操作按钮的可见性和可用状态。
   * @param {object} next 更新快照。
   * @param {string} phase 当前阶段。
   * @param {boolean} hasRelease 是否已取得远端版本。
   * @return {void} 控件状态已更新。
   */
  function syncControls(next, phase, hasRelease) {
    const preparing = phase === 'installing' || (phase === 'downloaded' && !next.error);
    const progress = byId('update-progress');
    byId('update-download').hidden = phase !== 'downloading' && !preparing;
    progress.hidden = false;
    if (preparing) progress.removeAttribute('value');
    else progress.setAttribute('value', String(next.percent || 0));
    progress.setAttribute('aria-label', t(preparing ? '正在准备安装' : '更新下载进度'));
    const hasNotes = hasRelease && Boolean(next.notes);
    byId('update-release').hidden = !hasNotes;
    byId('update-notes').hidden = !hasNotes;
    byId('update-notes').textContent = next.notes || '';
    byId('download-update').hidden = !['manual', 'error'].includes(phase) || !next.url;
    byId('download-update').textContent = t('手动下载');
    byId('download-update').classList.remove('primary');
    const installButton = byId('install-update');
    installButton.textContent = t('立即更新');
    installButton.hidden = !['available', 'manual', 'downloaded'].includes(phase);
    installButton.disabled = phase === 'manual' || (phase === 'downloaded' && !next.error);
    installButton.title = phase === 'manual' ? t(next.reason || '当前安装形式不支持应用内更新') : '';
    byId('update-retry').hidden = phase !== 'error';
    byId('update-retry').classList.toggle('primary', phase === 'error');
  }
  /** 渲染完整的更新状态，发布说明仅作文本显示，防止远端内容执行 HTML。
   * @param {object} next 主进程更新快照。
   * @return {void} 标题、版本说明、进度与操作已更新。
   */
  function render(next) {
    snapshot = next;
    const phase = next.phase;
    const hasRelease = Boolean(next.latest) && ['available', 'manual', 'downloading', 'downloaded', 'installing', 'error'].includes(phase);
    dialog.dataset.phase = phase;
    // 下载窗口可能已被用户关闭；交接安装前再次显示说明，让应用退出有明确预期。
    if (phase === 'installing' && !dialog.open) dialog.showModal();
    byId('update-heading').textContent = phase === 'latest' ? t('ACodex v{version} 已是最新版本').replace('{version}', next.current) : t(PHASE_TITLES[phase] || PHASE_TITLES.idle);
    byId('update-status').textContent = t(phaseMessage(next));
    byId('update-versions').hidden = !hasRelease;
    byId('update-versions').textContent = hasRelease ? `${t('当前版本')} v${next.current}  →  v${next.latest}` : '';
    byId('update-symbol').textContent = PHASE_SYMBOLS[phase] || '↓';
    syncControls(next, phase, hasRelease);
    const hint = unsignedHint(next, hasRelease);
    const unsignedNote = byId('update-unsigned-note');
    unsignedNote.hidden = !hint;
    if (hint) unsignedNote.textContent = t(hint);
    byId('update-download-note').textContent = t(next.visibleInstaller ? '更新将打开 Windows 安装进度窗口；如出现系统授权提示，请允许安装。应用关闭表示正在交接安装。' : '下载完成后将自动安装并重启，请等待更新完成。');
    historyButton.textContent = t('更新历史');
    byId('update-dismiss').textContent = t(PHASE_DISMISS[phase] || '知道了');
    byId('update-dismiss').classList.toggle('primary', ['latest', 'unpublished', 'idle'].includes(phase));
  }
  /** 打开窗口并检查更新，进行中的下载与已校验安装包直接展示已有状态。
   * @return {Promise<void>} 检查已完成或错误已展示。
   */
  async function open() {
    if (!dialog.open) dialog.showModal();
    if (requesting || ['downloading', 'downloaded', 'installing'].includes(snapshot.phase)) return;
    requesting = true;
    // 立即清空上一轮结果，避免请求开始前短暂显示旧版本的发布说明。
    render({ ...snapshot, phase: 'checking', notes: '', latest: '', error: '', url: '', reason: '', percent: 0 });
    try {
      await check();
    }
    catch (error) {
      render({ ...snapshot, phase: 'error', error: error.message });
    }
    finally {
      requesting = false;
    }
  }
  byId('close-update').onclick = byId('update-dismiss').onclick = () => dialog.close();
  byId('update-retry').onclick = () => {
    void open();
  };
  byId('download-update').onclick = () => Promise.resolve().then(download).catch(error => toast(error.message));
  byId('install-update').onclick = async () => {
    const button = byId('install-update');
    button.disabled = true;
    try {
      await install();
    } catch (error) {
      toast(error.message);
    }
    finally {
      button.disabled = ['downloading', 'installing'].includes(snapshot.phase) || (snapshot.phase === 'downloaded' && !snapshot.error);
    }
  };
  document.addEventListener('languagechange', () => render(snapshot));
  render(snapshot);
  return { render, open };
}
