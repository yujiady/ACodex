import { formatMessageTime } from './message-turns.js';
/** 绑定侧栏任务信息卡和任务菜单。
 * @param {object} options 状态读取、任务操作及窗口/文件夹/批量入口。
 * @return {object} 关闭弹层和刷新可见详情的方法。
 */
export function bindTaskMenu({ getState, action, openWindow, openFolder, startBatch }) {
  const menu = document.getElementById('task-menu');
  const info = document.getElementById('task-info');
  let target = '';
  let showTimer;
  let hideTimer;
  let anchor;
  const safe = value => String(value || '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  /** 将弹层约束在当前窗口内，信息卡优先放在行的右侧。
   * @param {HTMLElement} popup 当前弹层。
   * @param {boolean} side 是否侧向展示。
   * @return {void} 弹层位置已更新。
   */
  function position(popup, side) {
    if (!anchor?.isConnected) return;
    const rect = anchor.getBoundingClientRect();
    popup.style.left = `${Math.max(8, Math.min(side ? rect.right + 10 : rect.left - 12, innerWidth - popup.offsetWidth - 8))}px`;
    popup.style.top = `${Math.max(8, Math.min(side ? rect.top : rect.bottom + 4, innerHeight - popup.offsetHeight - 8))}px`;
  }
  /** 隐藏悬停信息，清理跨行移动时的延迟。
   * @return {void} 信息卡已隐藏。
   */
  function hideInfo() {
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
    if (info.matches(':popover-open')) info.hidePopover();
  }
  /** 关闭全部任务浮层，恢复三点按钮状态。
   * @return {void} 任务浮层已关闭。
   */
  function close() {
    hideInfo();
    if (menu.matches(':popover-open')) menu.hidePopover();
  }
  /** 使用真实任务与空间信息展示详情，不改变选中任务。
   * @param {HTMLElement} row 被指向的任务行。
   * @return {void} 详情卡已显示。
   */
  function showInfo(row) {
    if (menu.matches(':popover-open')) return;
    const state = getState();
    const chat = state.chats.find(item => item.id === row.dataset.taskId);
    if (!chat) return;
    const project = state.projects.find(item => item.id === chat.projectId);
    anchor = row;
    info.innerHTML = `<strong data-i18n-skip>${safe(chat.title)}</strong><p><span class="control-icon desktop-icon" aria-hidden="true"></span><span>本地电脑</span></p><p><span class="control-icon folder-icon" aria-hidden="true"></span><span>所属空间：</span><span data-i18n-skip>${safe(project?.name || '未指定空间')}</span></p><p><span class="control-icon clock-icon" aria-hidden="true"></span><span>更新于</span><time>${formatMessageTime(chat.updatedAt)}</time></p>`;
    if (!info.matches(':popover-open')) info.showPopover();
    position(info, true);
  }
  /** 收集三点菜单目标并展示相应的置顶/恢复状态。
   * @param {HTMLElement} trigger 点击的三点按钮。
   * @return {void} 操作菜单已打开。
   */
  function open(trigger) {
    if (menu.matches(':popover-open') && target === trigger.dataset.taskMenu) {
      close();
      return;
    }
    const chat = getState().chats.find(item => item.id === trigger.dataset.taskMenu);
    if (!chat) return;
    close();
    target = chat.id;
    anchor = trigger;
    document.getElementById('task-pin-label').textContent = chat.pinned ? '取消置顶' : '置顶';
    document.getElementById('task-archive-label').textContent = chat.archived ? '取消归档' : '归档';
    const folder = document.getElementById('task-open-folder');
    folder.disabled = !chat.projectId;
    folder.title = chat.projectId ? '' : '任务未关联工作空间';
    menu.showPopover();
    trigger.setAttribute('aria-expanded', 'true');
    trigger.closest('.chat-row').classList.add('menu-open');
    position(menu, false);
    menu.querySelector('[role="menuitem"]').focus();
  }
  document.querySelector('.sidebar').addEventListener('click', event => {
    const trigger = event.target.closest('[data-task-menu]');
    if (trigger) {
      event.stopPropagation();
      open(trigger);
    }
  });
  document.querySelector('.sidebar').addEventListener('pointerover', event => {
    const row = event.target.closest('[data-task-id]');
    if (!row) return;
    clearTimeout(hideTimer);
    if (event.relatedTarget?.closest?.('[data-task-id]') === row) return;
    hideInfo();
    showTimer = setTimeout(() => showInfo(row), 220);
  });
  document.querySelector('.sidebar').addEventListener('pointerout', event => {
    if (event.target.closest('[data-task-id]') && !event.relatedTarget?.closest?.('[data-task-id]')) {
      clearTimeout(showTimer);
      hideTimer = setTimeout(hideInfo, 160);
    }
  });
  document.querySelector('.sidebar').addEventListener('focusin', event => {
    if (event.target.matches('.chat-name')) showInfo(event.target.closest('.chat-row'));
  });
  document.querySelector('.sidebar-scroll').addEventListener('scroll', hideInfo);
  info.onpointerenter = () => clearTimeout(hideTimer);
  info.onpointerleave = () => {
    hideTimer = setTimeout(hideInfo, 160);
  };
  menu.addEventListener('toggle', () => {
    if (!menu.matches(':popover-open')) {
      document.querySelectorAll('[data-task-menu][aria-expanded="true"]').forEach(button => {
        button.setAttribute('aria-expanded', 'false');
        button.closest('.chat-row').classList.remove('menu-open');
      });
    }
  });
  menu.onclick = event => {
    const operation = event.target.closest('[data-task-action]')?.dataset.taskAction;
    if (!operation) return;
    const chat = getState().chats.find(item => item.id === target);
    if (!chat) {
      close();
      return;
    }
    close();
    if (operation === 'window') openWindow(chat.id);
    else if (operation === 'folder') openFolder(chat.id);
    else if (operation === 'batch') startBatch(chat.id);
    else action(operation === 'archive' && chat.archived ? 'restore' : operation, [chat.id]);
  };
  menu.onkeydown = event => {
    const buttons = [...menu.querySelectorAll('button:not(:disabled)')];
    const index = buttons.indexOf(document.activeElement);
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
      buttons[next]?.focus();
    }
    if (event.key === 'Escape') {
      const trigger = document.querySelector(`[data-task-menu="${CSS.escape(target)}"]`);
      close();
      trigger?.focus();
    }
  };
  window.addEventListener('resize', close);
  return { close };
}
