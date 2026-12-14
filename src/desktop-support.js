import { t, currentLanguage } from './i18n.js';

/** 绑定帮助窗口及原生菜单，采样只在资源窗口可见时进行。
 * @param {object} options 桌面 API、提示函数及复用已有界面的菜单操作。
 * @return {void} 菜单订阅与窗口已就绪。
 */
export function bindDesktopSupport({ api, toast, actions }) {
  const dialog = document.createElement('dialog');
  dialog.id = 'desktop-support';
  dialog.setAttribute('aria-labelledby', 'support-title');
  dialog.innerHTML = `<div class="dialog-header"><h2 id="support-title"></h2><button id="support-close" aria-label="关闭">✕</button></div><div class="support-body"><p id="support-note" class="support-muted"></p><div id="support-content" data-i18n-skip></div><p id="support-status" role="status"></p></div><div class="support-actions"><button id="support-copy">复制诊断信息</button><button id="support-remedy" hidden>复制修复命令</button><button id="support-logs">打开日志目录</button><button id="support-repair" hidden>修复安装</button><button id="support-refresh">重新检查</button></div>`;
  document.body.append(dialog);
  const $ = id => dialog.querySelector(`#support-${id}`);
  let mode;
  let generation = 0;
  let timer;
  let pending = false;
  let snapshot;
  let copiedText = '';
  let warming = true;
  const escape = value => String(value ?? '—').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const text = value => escape(t(value));
  const bytes = value => value === null || !Number.isFinite(value) ? t('不可用') : value >= 1024 ** 3 ? `${(value / 1024 ** 3).toFixed(2)} GB` : `${(value / 1024 ** 2).toFixed(1)} MB`;
  const cpu = value => value === null || !Number.isFinite(value) ? t('不可用') : `${value.toFixed(1)}%`;
  const yes = value => t(value ? '是' : '否');
  /** 以文本节点展示诊断内容，避免环境值与沙箱错误被当成 HTML。
   * @param {Array<Array<string>>} entries 诊断名称与值。
   * @return {void} 表格与可复制内容已更新。
   */
  function showEntries(entries) {
    $('content').innerHTML = `<dl class="support-facts">${entries.map(([key, value]) => `<dt>${text(key)}</dt><dd>${escape(value)}</dd>`).join('')}</dl>`;
    copiedText = entries.map(([key, value]) => `${t(key)}: ${value}`).join('\n');
  }
  /** 展示真实进程统计，提示 Electron 监测范围与共享内存的计算限制。
   * @param {object} data 资源快照。
   * @return {void} 汇总与模块表格已刷新。
   */
  function showResources(data) {
    const appCpu = warming ? t('采样中…') : cpu(data.cpu);
    $('content').innerHTML = `<div class="support-summary"><div><span>${text('ACodex 内存')}</span><strong>${escape(bytes(data.memory))}</strong></div><div><span>${text('系统空闲 / 总内存')}</span><strong>${escape(bytes(data.free))} / ${escape(bytes(data.total))}</strong></div><div><span>CPU</span><strong>${escape(appCpu)}</strong></div></div><progress class="support-memory" max="${data.total}" value="${data.memory ?? 0}" aria-label="${text('ACodex 内存')}"></progress><table class="support-table"><thead><tr>${['模块', '进程', '内存', 'CPU'].map(label => `<th>${text(label)}</th>`).join('')}</tr></thead><tbody>${data.rows.map(row => `<tr><th scope="row">${text(row.name)}</th><td>${row.count}</td><td>${escape(bytes(row.memory))}</td><td>${escape(warming ? '—' : cpu(row.cpu))}</td></tr>`).join('')}</tbody></table>`;
    copiedText = JSON.stringify({ application: 'ACodex', scope: 'Electron processes only; working set memory may include shared pages; CPU may exceed 100% on multicore systems', ...data, ...(warming ? { cpu: null, rows: data.rows.map(row => ({ ...row, cpu: null })) } : {}) }, null, 2);
    warming = false;
  }
  /** 串行刷新当前工具，用代次隔离关闭窗口后或切换工具后的迟到响应。
   * @return {Promise<void>} 当前工具内容或错误已显示。
   */
  async function refresh() {
    if (pending || !dialog.open || document.hidden) return;
    const version = generation;
    const current = mode;
    pending = true;
    $('refresh').disabled = true;
    $('status').textContent = t(current === 'resources' ? '采样中…' : '正在检查…');
    try {
      const data = await api({ resources: 'app:resources', diagnostics: 'app:diagnostics', sandbox: 'sandbox:status' }[current]);
      if (version !== generation || !dialog.open) return;
      snapshot = data;
      if (current === 'resources') showResources(data);
      if (current === 'diagnostics') {
        showEntries([
          ['应用版本', `ACodex ${data.version}`], ['操作系统', `${data.platform} ${data.arch} (${data.os})`], ['运行环境', `Electron ${data.electron} / Chromium ${data.chrome} / Node ${data.node}`],
          ['正式安装包', yes(data.packaged)], ['数据目录可写', yes(data.dataWritable)], ['系统密钥加密可用', yes(data.encryptedStorage)], ['已配置模型', String(data.models)], ['已打开工作空间', yes(data.workspaceOpen)], ['任务正在运行', yes(data.taskRunning)]
        ]);
      }
      if (current === 'sandbox') {
        const entries = [['沙箱状态', t(data.ready ? '沙箱组件可用' : '沙箱尚未就绪')], ['检查结果', t(data.message)], ['详细信息', t(data.details || '无')], ['操作系统', data.platform]];
        if (data.remedy?.hint) entries.push(['修复建议', t(data.remedy.hint)]);
        showEntries(entries);
        // 系统组件必须由发行版提供，命令只展示和复制，绝不代替用户提权执行。
        if (data.remedy?.command) {
          $('content').insertAdjacentHTML('beforeend', `<pre class="support-command" data-i18n-skip>${escape(data.remedy.command)}</pre>`);
          copiedText += `\n\n${data.remedy.command}`;
        }
        $('repair').hidden = data.platform !== 'win32' || data.ready;
        $('remedy').hidden = !data.remedy?.command;
      }
      $('status').textContent = `${t('更新时间')} ${new Date().toLocaleTimeString(currentLanguage())}`;
    } catch (error) {
      if (version === generation && dialog.open) $('status').textContent = error.message;
    }
    finally {
      if (version === generation) {
        pending = false;
        $('refresh').disabled = false;
        if (mode === 'resources' && dialog.open) timer = setTimeout(refresh, 2000);
      }
    }
  }
  /** 打开指定工具，清除上一工具的采样与结果。
   * @param {string} next resources、diagnostics 或 sandbox。
   * @return {void} 工具窗口已打开并开始读取。
   */
  function open(next) {
    clearTimeout(timer);
    generation++;
    pending = false;
    mode = next;
    snapshot = null;
    copiedText = '';
    warming = true;
    $('title').textContent = t({ resources: '资源占用', diagnostics: '诊断工具', sandbox: '检查沙箱' }[next]);
    $('note').textContent = t({ resources: '每 2 秒采样，仅统计 Electron 管理的进程；终端和独立执行器不在统计范围。内存为工作集，可能包含共享页；多核 CPU 合计可超过 100%。', diagnostics: '检查本机运行环境，不调用模型接口。复制结果不包含密钥、会话正文和工作空间路径。沙箱状态请使用“帮助 → 检查沙箱”。', sandbox: '检查沙箱组件与系统依赖。组件可用不代表工作空间隔离已通过；文件与网络隔离会在执行命令前验证。' }[next]);
    $('content').replaceChildren();
    $('repair').hidden = true;
    $('remedy').hidden = true;
    $('refresh').textContent = t(next === 'resources' ? '立即刷新' : '重新检查');
    if (!dialog.open) dialog.showModal();
    void refresh();
  }
  $('close').onclick = () => dialog.close();
  dialog.addEventListener('close', () => {
    // close 事件异步派发，快速从菜单重开窗口时不能让旧事件作废新请求。
    if (dialog.open) return;
    clearTimeout(timer);
    generation++;
    pending = false;
  });
  document.addEventListener('visibilitychange', () => {
    clearTimeout(timer);
    if (!document.hidden && mode === 'resources') {
      warming = true;
      void refresh();
    }
  });
  $('refresh').onclick = () => {
    clearTimeout(timer);
    void refresh();
  };
  $('copy').onclick = async () => {
    try {
      if (!copiedText) throw new Error(t('暂无诊断信息'));
      await api('app:copy-diagnostics', copiedText);
      toast('诊断信息已复制');
    } catch (error) {
      toast(error.message);
    }
  };
  $('logs').onclick = () => api('app:open-logs').catch(error => toast(error.message));
  $('remedy').onclick = async () => {
    try {
      const command = snapshot?.remedy?.command;
      if (!command) throw new Error(t('暂无可复制的命令'));
      await api('app:copy-diagnostics', command);
      toast('修复命令已复制');
    } catch (error) {
      toast(error.message);
    }
  };
  $('repair').onclick = async () => {
    if (pending || snapshot?.platform !== 'win32') return;
    const version = generation;
    pending = true;
    $('repair').disabled = true;
    $('refresh').disabled = true;
    $('status').textContent = t('正在修复沙箱组件…');
    try {
      await api('sandbox:install');
    }
    catch (error) {
      if (generation === version) {
        $('status').textContent = error.message;
        return;
      }
    }
    finally {
      $('repair').disabled = false;
      if (generation === version) {
        pending = false;
        $('refresh').disabled = false;
      }
    }
    if (generation === version) await refresh();
  };
  window.acodex.onMenu(command => {
    if (['resources', 'diagnostics', 'sandbox'].includes(command)) {
      open(command);
      return;
    }
    if (command === 'logs') {
      $('logs').click();
      return;
    }
    if (command === 'docs' || command === 'feedback') {
      void api('link:open', `https://github.com/yujiady/ACodex${command === 'docs' ? '#readme' : '/issues'}`).catch(error => toast(error.message));
      return;
    }
    // 原生菜单仍可在模态框打开时触发，避免在编辑未保存内容时切换任务。
    if (!document.querySelector('dialog[open]') || ['about', 'updates', 'settings'].includes(command)) actions[command]?.();
  });
}
