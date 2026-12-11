import { bindWindowChrome } from './window-chrome.js';
import { bindDesktopSupport } from './desktop-support.js';
import { bindUpdateDialog } from './update-dialog.js';
import { bindUpdateHistory } from './update-history.js';
import { applyAppearance, effectiveAppearance } from './appearance.js';
import { bindPermissions } from './permissions.js';
import { bindModelPicker } from './model-picker.js';
import { bindWorkspacePicker } from './workspace-picker.js';
import { groupMessageTurns, formatMessageTime, assistantTurnMetadata } from './message-turns.js';
import { buildToolTimeline } from './tool-timeline.js';
import { bindApprovals } from './approval-ui.js';
import { bindI18n, t } from './i18n.js';
import { bindTaskMenu } from './task-menu.js';
import { bindFilePanel } from './file-panel.js';
import { createSettingsPanel } from './settings-panel.js';
import { byId, escape, toast, perform, nearBottom, syncReadingNavigation } from './dom.js';
import { markdown, cachedMarkdown } from './markdown.js';
import { enhanceHtmlBlocks, htmlBlockSource, htmlDocumentTitle } from './html-preview.js';
import {
  attachmentHtml, messageActionHtml, reasoningHtml, liveReasoningHtml,
  assistantFooterHtml, toolGroupHtml, draftIntroHtml
} from './message-html.js';

let state;
let chatId;
let profileId = '';
let busy = false;
let live = '';
let liveReasoning = '';
let editProjectId = '';
const collapsedProjects = new Set();
const filteredCollapsedProjects = new Set();
let draftAttachments = [];
let messageEdit = null;
let showArchived = false;
let batchMode = false;
let renameTaskId = '';
const selectedTasks = new Set();
let updateSnapshot = { phase: 'idle', sequence: -1 };
let approvedUpdateDraft = '';
let draftCategory = 'office';
// 草稿只保存在当前窗口内存中，避免把尚未发送的敏感文本写入磁盘。
const textDrafts = new Map();
const readingPositions = new Map();
let renderedConversation;
/** 标识当前输入归属，准备页按空间隔离，避免串入已有任务。
 * @return {string} 当前任务或空间准备页的键。
 */
function composerKey() {
  return chatId || `draft:${state?.selectedProjectId || 'general'}`;
}
/** 当前任务标题，作为预览与导出的默认文件名。
 * @return {string} 会话标题，未命名时回落到默认名称。
 */
function currentTaskTitle() {
  return state.chats.find(chat => chat.id === chatId)?.title || 'ACodex 输出';
}
/** 切换前保留文字和阅读位置；附件继续沿用现有的空间隔离清理规则。
 * @return {void} 当前窗口的草稿与位置已记录。
 */
function rememberComposer() {
  const key = composerKey();
  const text = byId('prompt').value;
  if (text) {
    textDrafts.set(key, text);
  } else {
    textDrafts.delete(key);
  }
  readingPositions.set(key, byId('messages').scrollTop);
}
/** 切换后恢复目标任务的草稿，不继承其他任务的输入。
 * @return {void} 输入及按钮已同步。
 */
function restoreComposer() {
  byId('prompt').value = textDrafts.get(composerKey()) || '';
  syncSendButton();
}
const draftTemplates = {
  office: [['创作文档', '请帮我撰写一份文档：\n\n'], ['分析数据', '请帮我分析以下数据，并给出结论：\n\n'], ['演示大纲', '请帮我整理一份演示文稿大纲：\n\n'], ['深度研究', '请帮我研究以下主题：\n\n'], ['策划方案', '请帮我制定一份可执行的方案：\n\n']],
  development: [['理解代码', '请分析当前空间的代码结构和主要入口。'], ['排查问题', '请帮我定位并修复以下问题：\n\n'], ['实现功能', '请帮我实现以下功能：\n\n'], ['代码审阅', '请审阅当前空间的代码，优先指出会影响正确性的问题。']],
  design: [['梳理需求', '请帮我梳理以下产品需求：\n\n'], ['设计方案', '请为以下产品场景提供设计方案：\n\n'], ['交互流程', '请帮我设计以下功能的交互流程：\n\n'], ['优化文案', '请帮我优化以下界面文案：\n\n']]
};
const api = async (channel, payload) => {
  try {
    return await window.acodex.invoke(channel, payload);
  }
  catch (error) {
    throw new Error(t(error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')));
  }
};
bindWindowChrome({ api });
const languageUI = bindI18n();
// 回调由导入的界面模块调用；静态检查无法追踪解构参数的跨模块引用。
// noinspection JSUnusedGlobalSymbols
const approvalUI = bindApprovals({ api, getChatId: () => chatId, toast });
const filePanel = bindFilePanel({
  api,
  getState: () => state,
  getChatId: () => chatId,
  isBusy: () => busy,
  syncSendButton
});
// 回调由导入的界面模块调用；静态检查无法追踪解构参数的跨模块引用。
// noinspection JSUnusedGlobalSymbols
const settingsPanel = createSettingsPanel({
  api,
  getState: () => state,
  applyState: next => {
    state = next;
  },
  getProfileId: () => profileId,
  renderShell,
  renderUpdate: snapshot => renderUpdate(snapshot)
});
/** 设置侧边栏展开状态并保存到本机。
 * @param {boolean} collapsed 是否收起侧边栏。
 * @return {void} 布局及按钮的可访问状态已更新。
 */
function setSidebarCollapsed(collapsed) {
  document.body.classList.toggle('sidebar-collapsed', collapsed);
  const button = byId('toggle-sidebar');
  const label = collapsed ? '展开侧边栏' : '收起侧边栏';
  button.setAttribute('aria-expanded', String(!collapsed));
  button.setAttribute('aria-label', label);
  button.title = label;
  try {
    localStorage.setItem('acodex.sidebarCollapsed', String(collapsed));
  } catch { /* 存储不可用时仍允许正常切换布局。 */ }
}
let sidebarCollapsed = false;
try {
  sidebarCollapsed = localStorage.getItem('acodex.sidebarCollapsed') === 'true';
} catch { /* 首次启动或存储不可用时默认展开。 */ }
setSidebarCollapsed(sidebarCollapsed);
byId('toggle-sidebar').onclick = () => setSidebarCollapsed(!document.body.classList.contains('sidebar-collapsed'));
/** 合并流式 delta 的高频重绘，首段立即安排下一帧，后续只更新当前输出。
 * @return {void} 待渲染的增量已合并，不重复创建历史消息 DOM。
 */
let streamRenderTimer = 0;
function scheduleStreamRender() {
  if (streamRenderTimer) return;
  const hasLive = !!byId('messages').querySelector('.live-segment');
  streamRenderTimer = setTimeout(() => {
    streamRenderTimer = 0;
    if (live || busy) renderStreamText();
  }, hasLive ? 60 : 0);
}
/** 取消尚未执行的流式刷新，避免完成或切换任务后显示过期内容。
 * @return {void} 刷新计时器已清除。
 */
function cancelStreamRender() {
  clearTimeout(streamRenderTimer);
  streamRenderTimer = 0;
}
/** 仅替换当前流式段落，历史消息和展开的过程记录保持原 DOM。
 * @return {void} 当前增量已净化并呈现。
 */
function renderStreamText() {
  const view = byId('messages');
  const segment = view.querySelector('.message.assistant:last-child .live-segment');
  // 第一段或任务结构改变时需要创建容器；后续 token 不再重建整个历史。
  if (!segment) {
    renderMessages();
    return;
  }
  const following = nearBottom(view);
  // 还没有正文时把光标接在思考预览末尾，避免单独占一行。
  const answer = markdown(live);
  segment.innerHTML = liveReasoningHtml(liveReasoning, !answer) + answer + (answer ? '<span class="stream-caret">▍</span>' : '');
  enhanceHtmlBlocks(segment);
  if (following) view.scrollTop = view.scrollHeight;
  syncReadingNavigation();
}
/** 添加草稿附件并限制消息体积，不影响已发送附件。
 * @param {Array} files 新导入的附件元信息。
 * @return {Promise<void>} 附件列表已更新。
 */
async function addAttachments(files) {
  const merged = [...draftAttachments, ...files];
  const oversized = merged.reduce((sum, file) => sum + file.size, 0) > 24 * 1024 * 1024;
  if (merged.length > 6 || oversized) {
    await Promise.all(files.map(f => api('attachment:discard', f.id)));
    throw new Error('每条消息最多 6 个附件，合计不超过 24MB');
  }
  draftAttachments.push(...files);
  byId('attachment-list').innerHTML = attachmentHtml(draftAttachments, true);
  syncSendButton();
}
/** 清空未发送附件并删除不再被消息引用的本地副本。
 * @return {void} 无返回值。
 */
function clearDraftAttachments() {
  const previous = draftAttachments;
  draftAttachments = [];
  byId('attachment-list').replaceChildren();
  syncSendButton();
  void Promise.all(previous.map(f => api('attachment:discard', f.id))).catch(error => toast(error.message));
}
/** 恢复当前会话的请求选项。
 * @return {void} 无返回值。
 */
function restoreRequestOptions() {
  const options = state.chats.find(c => c.id === chatId)?.requestOptions;
  byId('permission-mode').value = ['ask', 'auto'].includes(options?.permissionMode) ? options.permissionMode : 'ask';
  permissionUI.sync();
}

/** 更新会话列表与模型选择，保留当前选中项。
 * @return {void} 无返回值。
 */
function renderShell() {
  byId('sidebar-version').textContent = `v${state.version}`;
  byId('workbench-version').textContent = `v${state.version}`;
  byId('space-count').textContent = state.projects.length;
  const filter = byId('chat-filter').value.toLowerCase();
  const project = state.projects.find(p => p.id === state.selectedProjectId);
  const visibleChats = state.chats.filter(chat => !!chat.archived === showArchived);
  const chatRows = chats => chats.toSorted((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt - a.updatedAt).map(c => `<div class="chat-row ${c.id === chatId ? 'active' : ''}" data-task-id="${escape(c.id)}">${batchMode ? `<input type="checkbox" data-task-check="${escape(c.id)}" aria-label="${escape(t('选择任务') + ' ' + c.title)}" ${selectedTasks.has(c.id) ? 'checked' : ''}>` : ''}<button class="chat-name" data-chat="${c.id}" aria-current="${c.id === chatId ? 'page' : 'false'}">${c.pinned ? '<span class="control-icon pin-icon task-pinned" aria-hidden="true"></span>' : ''}<span class="task-title">${escape(c.title)}</span><span class="task-time">${formatMessageTime(c.updatedAt)}</span></button><button type="button" class="task-menu-trigger" data-task-menu="${escape(c.id)}" aria-label="任务操作" aria-controls="task-menu" aria-expanded="false"><span class="control-icon more-icon" aria-hidden="true"></span></button></div>`).join('');
  byId('chat-count').textContent = visibleChats.filter(c => !c.projectId).length;
  byId('chat-list').innerHTML = chatRows(visibleChats.filter(c => !c.projectId && c.title.toLowerCase().includes(filter))) || '<div class="empty-chats">在任务中自由对话</div>';
  byId('task-batch-toolbar').hidden = !batchMode;
  byId('batch-count').textContent = `${selectedTasks.size}`;
  for (const id of ['batch-archive', 'batch-delete']) byId(id).disabled = selectedTasks.size === 0;
  byId('batch-archive').textContent = showArchived ? '取消归档' : '归档';
  byId('archived-tasks').hidden = !state.chats.some(chat => chat.archived) && !showArchived;
  byId('archived-tasks').textContent = showArchived ? '返回任务' : `已归档 (${state.chats.filter(chat => chat.archived).length})`;
  byId('project-list').innerHTML = state.projects.map(p => {
    const chats = visibleChats.filter(c => c.projectId === p.id);
    const matching = chats.filter(c => c.title.toLowerCase().includes(filter));
    if (filter && !p.name.toLowerCase().includes(filter) && !matching.length) return '';
    const expanded = !(filter ? filteredCollapsedProjects : collapsedProjects).has(p.id);
    return `<section class="project-group ${p.id === state.selectedProjectId ? 'selected-project' : ''}"><div class="project-item" data-space-toggle="${p.id}"><button class="project-collapse" data-collapse="${p.id}" title="折叠或展开空间" aria-expanded="${expanded}">${expanded ? '▾' : '▸'}</button><button class="project-select" data-project="${p.id}" title="${escape(p.path)}" aria-expanded="${expanded}"><span class="ui-icon" aria-hidden="true">&#xE8B7;</span><span class="space-name">${escape(p.name)}</span></button><button data-project-new="${p.id}" title="在此空间新建会话">＋</button><button data-project-settings="${p.id}" title="空间设置">⋯</button></div>${expanded ? `<div class="project-chats">${chatRows(filter && !p.name.toLowerCase().includes(filter) ? matching : chats)}${chats.length ? '' : '<span class="empty-project">点击 ＋ 开始空间会话</span>'}</div>` : ''}</section>`;
  }).join('') || '<div class="empty-chats">打开文件夹，添加你的第一个空间。</div>';
  byId('workspace-name').dataset.i18nSkip = project ? '' : 'false';
  byId('workspace-name').textContent = project?.name || '任务';
  byId('general-space').classList.toggle('active', !project);
  const currentChat = state.chats.find(c => c.id === chatId);
  byId('chat-title').dataset.i18nSkip = currentChat ? '' : 'false';
  byId('chat-title').textContent = currentChat?.title || '新建任务';
  syncGlobalModel();
  byId('model-select').innerHTML = state.profiles.length ? state.profiles.map(p => `<option value="${p.id}">${escape(p.name)} · ${escape(p.model)}</option>`).join('') : '<option value="">＋ 配置你的模型</option>';
  byId('model-select').value = profileId;
  modelPicker.refresh();
  byId('draft-space').innerHTML = '<option value="">不指定空间</option>' + state.projects.map(p => `<option value="${p.id}">${escape(p.name)}</option>`).join('');
  byId('draft-space').value = state.selectedProjectId || '';
  workspacePicker.refresh();
  byId('project-root').dataset.i18nSkip = state.workspace ? '' : 'false';
  byId('project-root').textContent = state.workspace?.split(/[\\/]/).at(-1) || '未打开空间';
  byId('project-root').title = state.workspace || '';
  if (!byId('settings').open) byId('system-prompt').value = state.systemPrompt;
  syncSendButton();
  applyAppearance(effectiveAppearance(state));
}
/** 渲染历史与正在生成的消息，模型内容通过净化器过滤。
 * @return {void} 无返回值。
 */
function renderMessages() {
  const messages = state.chats.find(c => c.id === chatId)?.messages || [];
  const view = byId('messages');
  const key = composerKey();
  const changed = renderedConversation !== key;
  const previousTop = view.scrollTop;
  const following = view.scrollHeight - previousTop - view.clientHeight < 120;
  renderedConversation = key;
  // 流式输出会重建内容；按稳定调用 ID 恢复展开状态，避免用户查看记录时被自动收起。
  const opened = new Set([...view.querySelectorAll('details[data-tool-key][open]')].map(node => node.dataset.toolKey));
  const focusedKey = document.activeElement?.matches('summary') ? document.activeElement.parentElement.dataset.toolKey : null;
  const drafting = !messages.length && !live;
  byId('conversation').classList.toggle('new-task', drafting);
  byId('draft-controls').hidden = !drafting;
  byId(drafting ? 'draft-permission-slot' : 'chat-permission-slot').append(byId('permission-control'));
  byId('new-chat').classList.toggle('active', drafting);
  if (!messages.length && !live) {
    view.innerHTML = draftIntroHtml(draftCategory, draftTemplates);
    syncReadingNavigation();
    return;
  }
  view.innerHTML = groupMessageTurns(messages, live, busy).map((turn, turnIndex) => {
    if (turn.messages[0]?.contextSummary) return `<article class="message context-summary"><div class="message-heading">上下文压缩摘要</div><details><summary>较早会话已整理，点击查看摘要</summary><div class="message-content">${cachedMarkdown(turn.messages[0].content)}</div></details></article>`;
    if (turn.role === 'user') {
      const m = turn.messages[0];
      if (messageEdit?.id === m.id) return `<article class="message user is-editing"><div class="message-editor"><textarea class="message-edit-input" aria-label="${t('编辑消息')}" maxlength="60000">${escape(messageEdit.text)}</textarea><small>${t('修改并重发将替换此问题之后的对话。')}</small><div class="message-edit-actions"><button type="button" data-message-cancel>${t('取消')}</button><button type="button" class="primary" data-message-save="${escape(m.id)}">${t('保存并重新发送')}</button></div></div></article>`;
      const time = formatMessageTime(m.createdAt);
      return `<article class="message user" data-message-id="${escape(m.id || '')}"><div class="message-content">${m.attachments?.length ? `<div class="message-attachments">${attachmentHtml(m.attachments)}</div>` : ''}${escape(m.content).replaceAll('\n', '<br>')}</div><footer class="message-actions">${time ? `<time datetime="${new Date(m.createdAt).toISOString()}">${time}</time>` : ''}${m.id ? messageActionHtml('copy', m.id, busy) + messageActionHtml('edit', m.id, busy) : ''}</footer></article>`;
    }
    const metadata = assistantTurnMetadata(turn);
    const prefix = `${chatId}-${turnIndex}`;
    const parts = buildToolTimeline(turn).map((segment, index) => {
      if (segment.kind === 'text') return `<div class="assistant-segment${metadata.completed && segment.message === metadata.last ? ' final-response' : ''}">${cachedMarkdown(segment.message.content)}</div>`;
      if (segment.kind === 'reasoning') return reasoningHtml(segment.text, segment.message.id || `${prefix}-reasoning-${index}`);
      return toolGroupHtml(segment, prefix);
    }).join('');
    const liveAnswer = markdown(turn.live);
    const streaming = turn.live || (turn.pending && liveReasoning) ? `<div class="assistant-segment live-segment">${liveReasoningHtml(liveReasoning, !liveAnswer)}${liveAnswer}${liveAnswer ? '<span class="stream-caret">▍</span>' : ''}</div>` : '';
    if (!parts && !streaming && !turn.pending) return '';
    return `<article class="message assistant"><div class="message-heading"><span class="avatar"><img src="./assets/icon.png" alt=""></span>ACodex</div><div class="message-content">${parts}${streaming}${turn.pending && !turn.live ? `<span class="turn-working" role="status">${t('正在处理…')}</span>` : ''}</div>${assistantFooterHtml(turn)}</article>`;
  }).join('');
  enhanceHtmlBlocks(view);
  for (const node of view.querySelectorAll('details[data-tool-key]')) {
    // 思考块输出结束后默认收起，只恢复用户主动展开过的那几个。
    if (opened.has(node.dataset.toolKey)) node.open = true;
    if (focusedKey === node.dataset.toolKey) node.querySelector('summary')?.focus({ preventScroll: true });
  }
  // 首次打开长会话定位到最新消息；返回已读任务时保留原阅读位置。
  const saved = readingPositions.get(key) ?? view.scrollHeight;
  const restore = changed ? saved : following ? view.scrollHeight : previousTop;
  view.scrollTop = restore;
  syncReadingNavigation();
}
/** 校验后编辑并重发已有问题，保留原问题的附件，不混入未发送的输入草稿。
 * @param {string} id 用户选择编辑的消息 ID。
 * @return {Promise<void>} 编辑请求已启动；失败时保留编辑文本。
 * @throws {Error} 消息、模型或权限无效，或另一个任务正在运行。
 */
async function resendEditedMessage(id) {
  if (busy || messageEdit?.id !== id) throw new Error('请先停止当前任务');
  const text = messageEdit.text;
  if (!text.trim()) throw new Error('消息不能为空');
  const chat = state.chats.find(item => item.id === chatId);
  const index = chat?.messages.findIndex(item => item.id === id);
  if (index == null || index < 0) throw new Error('消息不存在');
  setBusy(true);
  try {
    const message = await api('agent:start', { ...buildRunPayload(text), editMessageId: id });
    chat.messages = [...chat.messages.slice(0, index), message];
    messageEdit = null;
    live = '';
    renderShell();
    renderMessages();
  } catch (error) {
    setBusy(false);
    throw error;
  }
}
/** 打开任务准备页；首次发送前不向侧栏写入空任务。
 * @param {string|null} spaceId 预选空间，默认不指定空间。
 * @return {Promise<void>} 准备页与空间上下文已切换。
 */
async function newChat(spaceId = null) {
  showArchived = false;
  batchMode = false;
  selectedTasks.clear();
  taskMenu.close();
  if (busy) throw new Error('请先停止当前任务');
  rememberComposer();
  if (state.selectedProjectId !== spaceId || (spaceId && !state.workspace)) state = await api('project:select', spaceId);
  clearDraftAttachments();
  messageEdit = null;
  chatId = undefined;
  live = '';
  byId('prompt').value = '';
  restoreRequestOptions();
  restoreComposer();
  renderShell();
  renderMessages();
  byId('project-panel').classList.add('collapsed');
  await filePanel.refresh();
  byId('prompt').focus();
}
/** 切换待创建任务的空间，保留输入内容和权限选择。
 * @param {string|null} id 目标空间，null 表示不指定空间。
 * @return {Promise<void>} 草稿空间与文件上下文已更新。
 * @throws {Error} 草稿已有附件或空间不可访问。
 */
async function changeDraftSpace(id) {
  if (id === state.selectedProjectId && (!id || state.workspace)) return;
  if (draftAttachments.length) {
    byId('draft-space').value = state.selectedProjectId || '';
    throw new Error('请先移除附件再切换空间，避免把附件发送到其他空间');
  }
  state = await api('project:select', id);
  chatId = undefined;
  renderShell();
  renderMessages();
  await filePanel.refresh();
}
/** 更新任务状态，锁定会影响当前请求的输入。
 * @param {boolean} value 是否正在执行。
 * @return {void} 无返回值。
 */
function setBusy(value) {
  busy = value;
  if (value) {
    modelPicker.close();
    permissionUI.close();
    workspacePicker.close();
  }
  byId('send').hidden = value;
  byId('stop').hidden = !value;
  for (const id of ['model-select','model-trigger','permission-trigger','workspace-trigger','draft-space','permission-mode','add-attachment']) byId(id).disabled = value;
  syncSendButton();
}
/** 同步空白、可发送与执行中状态，附件也可单独发送。
 * @return {void} 按钮状态已更新。
 */
function syncSendButton() {
  const prompt = byId('prompt');
  const view = byId('messages');
  const following = view.scrollHeight - view.scrollTop - view.clientHeight < 120;
  // 先还原高度才能在删掉多行内容后缩回；上限随窗口变化，保留阅读空间。
  prompt.style.height = 'auto';
  prompt.style.height = `${Math.min(Math.max(prompt.scrollHeight, 64), Math.min(240, innerHeight * 0.3))}px`;
  if (following) view.scrollTop = view.scrollHeight;
  syncReadingNavigation();
  byId('send').disabled = busy || (!byId('prompt').value.trim() && draftAttachments.length === 0);
  byId('send').title = byId('send').disabled ? '输入内容或添加附件后发送' : 'Enter 发送，Shift+Enter 换行';
}
/** 构造启动任务所需的公共载荷；模式由空间上下文与模型工具能力共同决定。
 * @param {string} text 用户输入文本。
 * @return {object} agent:start 载荷，发送与编辑重发共用。
 */
function buildRunPayload(text) {
  return { chatId, profileId, text, mode: state.selectedProjectId && state.profiles.find(profile => profile.id === profileId)?.toolsEnabled !== false ? 'agent' : 'chat', permissionMode: byId('permission-mode').value, permissionGrant: permissionUI.grant() };
}
/** 发送用户输入并启动后台 Agent。
 * @return {Promise<void>} 请求已接受。
 */
async function send() {
  if (messageEdit) throw new Error('请先保存或取消正在编辑的消息');
  const text = byId('prompt').value.trim();
  if ((!text && !draftAttachments.length) || busy) return;
  if (!profileId) {
    settingsPanel.open();
    toast('先保存模型配置，即可开始使用');
    return;
  }
  setBusy(true);
  byId('activity').textContent = '正在连接模型…';
  try {
    const draftKey = composerKey();
    // 重启只恢复空间选择，不自动访问文件；首次发送前重新验证待创建任务的空间目录。
    if (!chatId && state.selectedProjectId && !state.workspace) state = await api('project:select', state.selectedProjectId);
    if (!chatId) {
      const chat = await api('chat:create');
      state.chats.unshift(chat);
      chatId = chat.id;
    }
    const options = { reasoningEffort: 'profile', permissionMode: byId('permission-mode').value, permissionGrant: permissionUI.grant() };
    const message = await api('agent:start', { ...buildRunPayload(text), attachmentIds: draftAttachments.map(f => f.id), ...options });
    const chat = state.chats.find(c => c.id === chatId);
    chat.messages.push(message);
    chat.requestOptions = { reasoningEffort: 'profile', permissionMode: options.permissionMode };
    if (chat.title === '新会话') chat.title = Array.from(text || draftAttachments[0]?.name || '附件分析').slice(0, 20).join('');
    textDrafts.delete(draftKey);
    textDrafts.delete(chatId);
    draftAttachments = [];
    byId('attachment-list').replaceChildren();
    byId('prompt').value = '';
    syncSendButton();
    renderShell();
    renderMessages();
    byId('messages').scrollTop = byId('messages').scrollHeight;
    syncReadingNavigation();
    byId('prompt').focus();
  } catch (error) {
    setBusy(false);
    byId('activity').textContent = '';
    throw error;
  }
}
const permissionUI = bindPermissions({ api, toast });
// 回调由导入的界面模块调用；静态检查无法追踪解构参数的跨模块引用。
// noinspection JSUnusedGlobalSymbols
const taskMenu = bindTaskMenu({ getState: () => state, action: (action, ids) => perform(() => taskAction(action, ids)), openWindow: id => perform(() => api('chat:open-window', id)), openFolder: id => perform(() => api('chat:open-folder', id)), startBatch: id => {
  batchMode = true;
  selectedTasks.clear();
  selectedTasks.add(id);
  renderShell();
} });
const workspacePicker = bindWorkspacePicker({
  getState: () => state,
  selectWorkspace: changeDraftSpace,
  openWorkspace: openDraftWorkspace,
  toast
});
// 回调由导入的界面模块调用；静态检查无法追踪解构参数的跨模块引用。
// noinspection JSUnusedGlobalSymbols
const modelPicker = bindModelPicker({
  getState: () => state,
  saveOptions: async data => {
    state = await api('profile:options', data);
    renderShell();
    settingsPanel.refreshIfEditing(data.id);
  },
  selectModel: async id => {
    state = await api('profile:select', id);
    renderShell();
  },
  configure: id => {
    settingsPanel.open();
    settingsPanel.load(id);
  }, toast
});
/** 打开本地空间并刷新文件树。
 * @return {Promise<void>} 空间加载完成。
 */
async function openProject() {
  rememberComposer();
  const previous = state.selectedProjectId;
  state = await api('workspace:open');
  if (previous !== state.selectedProjectId) {
    clearDraftAttachments();
    chatId = state.chats.find(c => c.projectId === state.selectedProjectId)?.id;
    restoreComposer();
    restoreRequestOptions();
  }
  syncGlobalModel();
  renderShell();
  renderMessages();
  byId('project-panel').classList.remove('collapsed');
  await filePanel.refresh();
}
/** 从草稿菜单注册文件夹，保留尚未发送的文字和权限设置。
 * @param {boolean} create 是否提示新建工作空间。
 * @return {Promise<void>} 选择完成或用户取消。
 * @throws {Error} 已附加文件，或所选目录不可访问。
 */
async function openDraftWorkspace(create) {
  // 附件归属在导入时确定，切换空间前先阻止跨空间发送。
  if (draftAttachments.length) throw new Error('请先移除附件再切换空间，避免把附件发送到其他空间');
  state = await api('workspace:open', { create });
  chatId = undefined;
  renderShell();
  renderMessages();
  await filePanel.refresh();
}
/** 同步最近一次明确选择的全局模型。
 * @return {void} 无返回值。
 */
function syncGlobalModel() {
  profileId = state.profiles.some(p => p.id === state.selectedProfile) ? state.selectedProfile : state.profiles[0]?.id || '';
}
/** 激活空间与所属会话，按任务恢复草稿以免跨空间误发。
 * @param {string|null} id 空间 ID；null 为任务。
 * @return {Promise<void>} 空间与界面切换完成。
 */
async function selectProject(id) {
  rememberComposer();
  state = await api('project:select', id);
  clearDraftAttachments();
  chatId = state.chats.find(c => (c.projectId || null) === state.selectedProjectId)?.id;
  live = '';
  restoreComposer();
  restoreRequestOptions();
  syncGlobalModel();
  renderShell();
  renderMessages();
  await filePanel.refresh();
}
/** 打开空间的名称与默认模型设置。
 * @param {string} id 空间 ID。
 * @return {void} 无返回值。
 */
function openProjectSettings(id) {
  const project = state.projects.find(p => p.id === id);
  if (!project) return;
  editProjectId = id;
  byId('project-name').value = project.name;
  byId('project-path').value = project.path;
  byId('project-settings').showModal();
}
/** 用模型生成的标题更新任务，标题事件可能不属于当前会话。
 * @param {string} id 任务 ID。
 * @param {string} title 新标题。
 * @return {void} 无返回值。
 */
function applyModelTitle(id, title) {
  const chat = state?.chats.find(item => item.id === id);
  if (!chat) return;
  chat.title = title;
  chat.titleSource = 'model';
  renderShell();
}
/** 用开始事件携带的标题更新当前任务，不改写标题来源。
 * @param {string} title 新标题。
 * @return {void} 无返回值。
 */
function applyChatTitle(title) {
  const chat = state.chats.find(item => item.id === chatId);
  if (!chat) return;
  chat.title = title;
  renderShell();
}
/** 开始事件：切换活动提示，并按需应用标题。
 * @param {object} event Agent 事件。
 * @return {void} 无返回值。
 */
function onAgentStart(event) {
  byId('activity').textContent = '✦ 正在思考…';
  if (event.title) applyChatTitle(event.title);
}
/** 用量事件：把本轮调用统计挂到对应消息上。
 * @param {object} event Agent 事件。
 * @return {void} 无返回值。
 */
function onAgentUsage(event) {
  const chat = state.chats.find(item => item.id === chatId);
  const target = chat?.messages.find(message => message.id === event.messageId) || [...(chat?.messages || [])].reverse().find(message => message.role === 'assistant' && !message.interrupted);
  if (!target) return;
  target.requestUsage = { total: event.total, calls: event.calls, partial: event.partial };
  renderMessages();
}
/** 上下文整理事件：开始与完成分别提示，完成后补一条摘要消息。
 * @param {object} event Agent 事件。
 * @return {void} 无返回值。
 */
function onAgentCompaction(event) {
  if (event.status === 'start') {
    byId('activity').textContent = '正在整理较早的会话上下文…';
    return;
  }
  if (event.status !== 'done') return;
  byId('activity').textContent = '上下文已整理，继续生成…';
  const chat = state.chats.find(item => item.id === chatId);
  if (chat && !chat.messages.some(message => message.contextSummary)) chat.messages.push({ id: `summary-${crypto.randomUUID()}`, role: 'system', content: event.summary, contextSummary: true, createdAt: Date.now(), estimatedTokens: event.estimatedTokens });
  renderMessages();
}
/** 思考增量事件。
 * @param {object} event Agent 事件。
 * @return {void} 无返回值。
 */
function onAgentReasoning(event) {
  liveReasoning += event.text;
  scheduleStreamRender();
  if (!live) byId('activity').textContent = '✦ 正在思考…';
}
/** 正文增量事件。
 * @param {object} event Agent 事件。
 * @return {void} 无返回值。
 */
function onAgentDelta(event) {
  live += event.text;
  scheduleStreamRender();
  byId('activity').textContent = '✦ 正在生成回复…';
}
/** 完整消息事件：结束本轮流式渲染并写入历史。
 * @param {object} event Agent 事件。
 * @return {void} 无返回值。
 */
function onAgentMessage(event) {
  state.chats.find(c => c.id === chatId)?.messages.push(event.message);
  live = '';
  liveReasoning = '';
  cancelStreamRender();
  renderMessages();
  if (event.message.role === 'tool') byId('activity').textContent = '正在处理工具结果';
}
/** 工具进度事件。
 * @param {object} event Agent 事件。
 * @return {void} 无返回值。
 */
function onAgentToolProgress(event) {
  byId('activity').textContent = `◇ ${event.name} · ${t(event.message)}`;
}
/** 等待模型继续的事件。
 * @return {void} 无返回值。
 */
function onAgentModelWait() {
  byId('activity').textContent = '正在等待模型继续';
}
/** 模型阶段事件：正文尚未输出时说明模型在做什么。
 * @param {object} event Agent 事件。
 * @return {void} 无返回值。
 */
function onAgentModelProgress(event) {
  if (live) return;
  byId('activity').textContent = t({ responding: '模型接口已响应，等待正文', thinking: '模型正在思考，尚未输出正文', 'tool-call': '模型正在生成工具调用' }[event.phase] || '正在等待模型继续');
}
/** 工具请求事件。
 * @param {object} event Agent 事件。
 * @return {void} 无返回值。
 */
function onAgentTool(event) {
  byId('activity').textContent = `◇ ${event.name} · ${event.name === 'run_command' ? '正在执行命令或等待授权' : '正在处理工具请求'}`;
}
/** 错误事件。
 * @param {object} event Agent 事件。
 * @return {void} 无返回值。
 */
function onAgentError(event) {
  toast(event.message);
  byId('activity').textContent = event.message;
}
/** 结束事件：丢弃未完成的流式片段并重新同步状态。
 * @return {void} 无返回值。
 */
function onAgentDone() {
  if (live) {
    toast('回复中断，未完成的片段未保存');
    live = '';
  }
  liveReasoning = '';
  cancelStreamRender();
  setBusy(false);
  byId('activity').textContent = '';
  void perform(async () => {
    state = await api('state:get');
    renderShell();
    renderMessages();
    await filePanel.refresh();
  });
}
const agentEventHandlers = {
  start: onAgentStart,
  usage: onAgentUsage,
  'context-compaction': onAgentCompaction,
  reasoning: onAgentReasoning,
  delta: onAgentDelta,
  message: onAgentMessage,
  'tool-progress': onAgentToolProgress,
  'model-wait': onAgentModelWait,
  'model-progress': onAgentModelProgress,
  tool: onAgentTool,
  error: onAgentError,
  done: onAgentDone
};
window.acodex.onEvent(event => {
  approvalUI.onEvent(event);
  if (event.type === 'title') {
    applyModelTitle(event.chatId, event.title);
    return;
  }
  if (event.chatId !== chatId) return;
  agentEventHandlers[event.type]?.(event);
});
byId('new-chat').onclick = () => perform(newChat);
let filterTimer;
byId('chat-filter').oninput = () => {
  filteredCollapsedProjects.clear();
  clearTimeout(filterTimer);
  filterTimer = setTimeout(renderShell, 150);
};
/** 切换空间列表的可见性，不切换当前任务或清空草稿。
 * @param {string} id 要展开或收起的空间 ID。
 * @return {void} 空间列表与展开状态已同步。
 */
function toggleSpace(id) {
  const collapsed = byId('chat-filter').value ? filteredCollapsedProjects : collapsedProjects;
  if (collapsed.has(id)) {
    collapsed.delete(id);
  } else {
    collapsed.add(id);
  }
  renderShell();
}
/** 处理会话切换或删除，并将文件上下文绑定到会话所属空间。
 * @param {MouseEvent} event 列表点击事件。
 * @return {Promise<void>} 操作完成。
 */
async function handleChatClick(event) {
  if (event.target.closest('[data-task-menu], [data-task-check]')) return;
  const button = event.target.closest('button');
  const id = button?.dataset.chat;
  const remove = button?.dataset.delete;
  if (id) {
    rememberComposer();
    state = await api('chat:select', id);
    clearDraftAttachments();
    messageEdit = null;
    chatId = id;
    restoreComposer();
    restoreRequestOptions();
    syncGlobalModel();
    renderShell();
    renderMessages();
    await filePanel.refresh();
  }
  if (remove && window.confirm(t('删除此会话？此操作无法撤销。'))) {
    state = await api('chat:delete', remove);
    if (chatId === remove) chatId = state.chats.find(c => (c.projectId || null) === state.selectedProjectId)?.id;
    renderShell();
    renderMessages();
  }
}
/** 执行单项或批量任务操作，删除前提供明确确认，归档保留全部消息。
 * @param {string} action 任务操作名。
 * @param {string[]} ids 所选任务标识。
 * @return {Promise<void>} 任务及侧栏已同步。
 */
async function taskAction(action, ids) {
  taskMenu.close();
  if (action === 'rename') {
    renameTaskId = ids[0];
    byId('task-rename-input').value = state.chats.find(chat => chat.id === ids[0])?.title || '';
    byId('task-rename').showModal();
    byId('task-rename-input').focus();
    byId('task-rename-input').select();
    return;
  }
  if (action === 'delete' && !window.confirm(t('确定删除所选任务？此操作无法撤销。'))) return;
  rememberComposer();
  state = await api('chat:action', { action, ids });
  if (action === 'delete') {
    for (const id of ids) {
      textDrafts.delete(id);
      readingPositions.delete(id);
    }
  }
  if (!state.chats.some(chat => chat.id === chatId && !!chat.archived === showArchived)) {
    chatId = undefined;
    messageEdit = null;
    live = '';
    clearDraftAttachments();
    restoreComposer();
  }
  batchMode = false;
  selectedTasks.clear();
  renderShell();
  renderMessages();
}
document.querySelector('.sidebar').addEventListener('change', event => {
  const id = event.target.dataset.taskCheck;
  if (!id) return;
  if (event.target.checked) {
    selectedTasks.add(id);
  } else {
    selectedTasks.delete(id);
  }
  byId('batch-count').textContent = String(selectedTasks.size);
  for (const key of ['batch-archive', 'batch-delete']) byId(key).disabled = selectedTasks.size === 0;
});
byId('archived-tasks').onclick = () => {
  showArchived = !showArchived;
  batchMode = false;
  selectedTasks.clear();
  renderShell();
};
byId('batch-select-all').onclick = () => {
  for (const chat of state.chats.filter(item => !!item.archived === showArchived && item.title.toLowerCase().includes(byId('chat-filter').value.toLowerCase()))) selectedTasks.add(chat.id);
  renderShell();
};
byId('batch-cancel').onclick = () => {
  batchMode = false;
  selectedTasks.clear();
  renderShell();
};
byId('batch-archive').onclick = () => perform(() => taskAction(showArchived ? 'restore' : 'archive', [...selectedTasks]));
byId('batch-delete').onclick = () => perform(() => taskAction('delete', [...selectedTasks]));
byId('task-rename-cancel').onclick = () => byId('task-rename').close();
byId('task-rename-form').onsubmit = event => {
  event.preventDefault();
  void perform(async () => {
    state = await api('chat:action', { action: 'rename', ids: [renameTaskId], title: byId('task-rename-input').value });
    byId('task-rename').close();
    renderShell();
  }, event.submitter);
};
byId('chat-list').onclick = event => perform(() => handleChatClick(event));
byId('project-list').onclick = event => perform(async () => {
  const data = event.target.closest('button')?.dataset || {};
  if (data.projectNew) await newChat(data.projectNew);
  else if (data.projectSettings) openProjectSettings(data.projectSettings);
  else if (data.project || data.collapse) toggleSpace(data.project || data.collapse);
  else if (!event.target.closest('button') && event.target.closest('[data-space-toggle]')) toggleSpace(event.target.closest('[data-space-toggle]').dataset.spaceToggle);
  else await handleChatClick(event);
});
byId('general-space').onclick = () => perform(() => selectProject(null));
byId('add-project').onclick = () => perform(openProject);
byId('project-form').onsubmit = event => {
  event.preventDefault();
  void perform(async () => {
    state = await api('project:update', { id: editProjectId, name: byId('project-name').value });
    renderShell();
    byId('project-settings').close();
  }, event.submitter);
};
byId('close-project-settings').onclick = () => byId('project-settings').close();
byId('remove-project').onclick = () => perform(async () => {
  if (!window.confirm(t('移除此空间登记？文件保留，会话将移入任务。'))) return;
  rememberComposer();
  state = await api('project:remove', editProjectId);
  chatId = state.chats.find(c => (c.projectId || null) === state.selectedProjectId)?.id;
  clearDraftAttachments();
  restoreComposer();
  renderShell();
  renderMessages();
  await filePanel.refresh();
  byId('project-settings').close();
});
byId('model-select').onchange = event => {
  const id = event.target.value;
  if (!id) return settingsPanel.open();
  void perform(async () => {
    try {
      state = await api('profile:select', id);
    } finally {
      renderShell();
    }
  }, event.currentTarget);
};
byId('draft-space').onchange = event => {
  const id = event.target.value || null;
  void perform(async () => {
    try {
      await changeDraftSpace(id);
    } finally {
      byId('draft-space').value = state.selectedProjectId || '';
    }
  }, event.currentTarget);
};
byId('send').onclick = () => perform(send);
byId('prompt').addEventListener('input', syncSendButton);
window.addEventListener('resize', syncSendButton);
byId('messages').addEventListener('scroll', syncReadingNavigation, { passive: true });
byId('jump-latest').onclick = () => {
  byId('messages').scrollTop = byId('messages').scrollHeight;
  syncReadingNavigation();
};
// 部分输入法在确认候选词时 isComposing 已变为 false，仍需用 229 避免误发。
// noinspection JSDeprecatedSymbols
byId('prompt').onkeydown = event => {
  // 输入法确认候选词的兼容判断只作用于此事件，不屏蔽其他弃用 API 提示。
  // noinspection JSDeprecatedSymbols
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229 && !event.repeat) {
    event.preventDefault();
    void perform(send);
  }
};
byId('stop').onclick = () => perform(() => api('agent:stop'));
byId('settings-button').onclick = () => settingsPanel.open();
byId('close-settings').onclick = () => byId('settings').close();
byId('settings').addEventListener('close', () => settingsPanel.appearance.restore());
byId('tab-model').onclick = () => settingsPanel.selectTab('model');
byId('interface-language').onchange = event => perform(async () => {
  const next = await api('language:save', event.target.value);
  state.language = next.language;
  state.systemLocale = next.systemLocale;
  languageUI.apply(state.language, state.systemLocale);
  renderMessages();
}, event.currentTarget);
byId('tab-appearance').onclick = () => settingsPanel.selectTab('appearance');
byId('tab-search').onclick = () => settingsPanel.selectTab('search');
byId('tab-prefs').onclick = () => settingsPanel.selectTab('prefs');
byId('search-provider').onchange = () => {
  byId('search-url').value = byId('search-provider').value === 'bing' ? 'https://www.bing.com' : byId('search-provider').value === 'duckduckgo' ? 'https://html.duckduckgo.com' : byId('search-provider').value === 'tavily' ? 'https://api.tavily.com' : 'http://127.0.0.1:8080';
  settingsPanel.syncSearchProvider();
};
byId('search-form').onsubmit = event => {
  event.preventDefault();
  void perform(async () => {
    state = await api('search:save', { provider: byId('search-provider').value, baseUrl: byId('search-url').value.trim(), apiKey: byId('search-key').value.trim(), clearKey: byId('search-clear-key').checked });
    byId('search-key').value = '';
    byId('search-clear-key').checked = false;
    byId('search-status').textContent = '搜索配置已保存。可以测试连接。';
  }, event.submitter);
};
byId('test-search').onclick = event => perform(async () => {
  byId('search-status').textContent = '正在查询已保存的搜索服务…';
  try {
    const result = await api('search:test');
    byId('search-status').textContent = `连接成功，返回 ${result.results.length} 条结果`;
  } catch (error) {
    byId('search-status').textContent = error.message;
  }
}, event.currentTarget);
byId('add-attachment').onclick = () => perform(async () => {
  await addAttachments(await api('attachment:pick'));
});
byId('attachment-list').onclick = event => {
  const id = event.target.dataset.removeAttachment;
  if (id && !busy) {
    void perform(async () => {
      await api('attachment:discard', id);
      draftAttachments = draftAttachments.filter(f => f.id !== id);
      byId('attachment-list').innerHTML = attachmentHtml(draftAttachments, true);
      syncSendButton();
    });
  }
};
byId('prompt').addEventListener('paste', event => {
  const images = [...event.clipboardData.items].filter(item => item.kind === 'file' && item.type.startsWith('image/'));
  if (!images.length) return;
  event.preventDefault();
  void perform(async () => {
    if (busy) throw new Error('请先停止任务再粘贴截图');
    for (const item of images) {
      const file = item.getAsFile();
      if (file.size > 5 * 1024 * 1024) throw new Error('截图不能超过 5MB');
      const data = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result.split(',')[1]);
        reader.onerror = () => reject(new Error('无法读取截图'));
        reader.readAsDataURL(file);
      });
      await addAttachments([await api('attachment:paste', { name: `截图-${Date.now()}.png`, data })]);
    }
  });
});
byId('add-profile').onclick = () => settingsPanel.load();
byId('profile-list').onclick = event => {
  const remove = event.target.closest('[data-profile-delete]');
  if (remove) {
    void perform(() => deleteProfile(remove.dataset.profileDelete));
    return;
  }
  const open = event.target.closest('[data-profile]');
  if (open) settingsPanel.load(open.dataset.profile);
};
byId('profile-form').onsubmit = event => {
  event.preventDefault();
  void perform(settingsPanel.saveProfile, event.submitter);
};
byId('profile-protocol').onchange = settingsPanel.syncProfileProtocol;
byId('add-model-id').onclick = () => settingsPanel.addModelIdRow().focus();
byId('model-id-extras').onclick = event => {
  const button = event.target.closest('[data-remove-model-id]');
  if (button) button.closest('.model-id-row').remove();
};
byId('profile-reasoning').onchange = settingsPanel.syncProfileProtocol;
byId('profile-custom-endpoint').onchange = settingsPanel.syncProfileProtocol;
byId('profile-input-tokens').oninput = settingsPanel.syncTokenPresets;
byId('profile-output-tokens').oninput = settingsPanel.syncTokenPresets;
document.querySelectorAll('[data-token-target]').forEach(button => {
  button.onclick = () => {
    byId(button.dataset.tokenTarget).value = button.dataset.tokenValue;
    settingsPanel.syncTokenPresets();
  };
});
byId('toggle-profile-key').onclick = () => {
  const show = byId('profile-key').type === 'password';
  byId('profile-key').type = show ? 'text' : 'password';
  byId('toggle-profile-key').textContent = show ? '隐藏' : '显示';
  byId('toggle-profile-key').setAttribute('aria-label', show ? '隐藏 API Key' : '显示 API Key');
  byId('toggle-profile-key').setAttribute('aria-pressed', String(show));
};
byId('tab-about').onclick = () => settingsPanel.selectTab('about');
byId('about-form').onsubmit = event => event.preventDefault();
// 回调由导入的界面模块调用；静态检查无法追踪解构参数的跨模块引用。
// noinspection JSUnusedGlobalSymbols
const updateHistory = bindUpdateHistory({ load: page => api('app:update-history', page), openRelease: url => api('app:open-update', url), current: () => updateSnapshot.current || byId('app-version').textContent.replace(/^v/, ''), toast });
const historyButton = document.createElement('button');
historyButton.id = 'view-update-history';
historyButton.type = 'button';
historyButton.textContent = t('更新历史');
historyButton.onclick = () => {
  void updateHistory.open();
};
byId('check-updates').after(historyButton);
const updateDialog = bindUpdateDialog({ check: async () => renderUpdate(await api('app:check-updates')), install: installUpdate, download: () => api('app:open-update', updateSnapshot.url), history: () => updateHistory.open(), toast });
/** 将主进程更新快照同步到弹窗，晚到的 IPC 响应不会覆盖新进度。
 * @param {object} snapshot 更新状态与递增序号。
 * @return {void} 文案、进度和安装按钮已同步。
 */
function renderUpdate(snapshot) {
  if (snapshot.sequence < updateSnapshot.sequence) return;
  updateSnapshot = snapshot;
  const phase = snapshot.phase;
  byId('check-updates').disabled = ['checking', 'downloading', 'installing'].includes(phase);
  byId('check-updates').textContent = phase === 'checking' ? '检查中…' : '检查更新';
  const updateBadge = byId('workbench-update');
  updateBadge.hidden = !snapshot.available || !snapshot.latest;
  updateBadge.textContent = t('有新版本');
  const updateLabel = t('发现新版本 v{version}，点击查看更新').replace('{version}', snapshot.latest || '');
  updateBadge.title = updateLabel;
  updateBadge.setAttribute('aria-label', updateLabel);
  updateDialog.render(snapshot);
}
window.acodex.onUpdate(renderUpdate);
/** 记录所有尚未发送或保存的内容，切换任务时仍保留其他任务草稿的保护。
 * @return {string} 仅驻留当前窗口内存的草稿指纹；空字符串表示没有未保存内容。
 */
function updateDraftFingerprint() {
  const drafts = new Map(textDrafts);
  drafts.set(composerKey(), byId('prompt').value);
  const text = [...drafts].filter(([, value]) => value.trim()).sort(([left], [right]) => left.localeCompare(right));
  const editor = filePanel.dirtyEditor();
  return text.length || draftAttachments.length || editor || messageEdit ? JSON.stringify({ text, attachments: draftAttachments.map(file => file.id), editor, messageEdit }) : '';
}
window.acodex.onPrepareUpdate(async ({ id }) => {
  const fingerprint = updateDraftFingerprint();
  const allowed = !fingerprint || fingerprint === approvedUpdateDraft || window.confirm(t('仍有未保存的输入或文件修改。现在重启会丢失这些内容，继续更新？'));
  await api('app:update-ready', { id, allowed }).catch(error => toast(error.message));
});
byId('check-updates').onclick = () => {
  void updateDialog.open();
};
byId('workbench-update').onclick = () => {
  void updateDialog.open();
};
/** 用户确认后发起下载和自动安装，后端负责阻止任务运行时重启。
 * @return {Promise<void>} 下载或安装已安排，或用户选择稍后。
 * @throws {Error} 任务运行中、安装包不可用或保存失败。
 */
async function installUpdate() {
  // 草稿和编辑器内容没有持久化，只有存在这些内容时才额外确认，避免重启后丢失编辑。
  const fingerprint = updateDraftFingerprint();
  if (fingerprint && !window.confirm(t('输入草稿或文件修改尚未保存，下载完成后将自动重启，确定立即更新？'))) return;
  approvedUpdateDraft = fingerprint;
  renderUpdate(await api('app:start-update'));
}
byId('test-profile').onclick = event => perform(async () => {
  if (!byId('profile-form').reportValidity()) return;
  const button = event.currentTarget;
  const status = byId('connection-status');
  button.textContent = '测试中…';
  button.setAttribute('aria-busy', 'true');
  status.textContent = '正在测试当前填写的配置（最多等待 30 秒，可能产生少量 API 费用）…';
  status.scrollIntoView({ block: 'nearest' });
  try {
    const result = await api('profile:test', settingsPanel.readProfileForm());
    status.textContent = `连接成功：${result}。测试不会保存修改，请点击「保存配置」。`;
  }
  catch (error) {
    status.textContent = `连接失败：${error.message}`;
  }
  finally {
    button.textContent = '测试连接';
    button.removeAttribute('aria-busy');
    status.scrollIntoView({ block: 'nearest' });
  }
}, event.currentTarget);
/** 删除模型连接并保留正在编辑的那一条，只有它被删除时才切到剩余的选中项。
 * @param {string} id 要删除的连接 ID。
 * @return {Promise<void>} 删除完成且界面已刷新。
 */
async function deleteProfile(id) {
  if (!id || !window.confirm(t('删除这个模型连接？'))) return;
  const editing = settingsPanel.currentProfileId();
  state = await api('profile:delete', id);
  profileId = state.selectedProfile;
  renderShell();
  settingsPanel.load(state.profiles.some(profile => profile.id === editing) ? editing : profileId);
}
byId('delete-profile').onclick = () => perform(() => deleteProfile(settingsPanel.currentProfileId()));
byId('save-preferences').onclick = event => perform(async () => {
  state = await api('settings:save', { systemPrompt: byId('system-prompt').value });
  toast('偏好已保存');
}, event.currentTarget);
document.querySelectorAll('[data-preset]').forEach(button => {
  button.onclick = () => settingsPanel.applyPreset(button.dataset.preset);
});
byId('panel-open-project').onclick = () => perform(openProject);
byId('messages').onclick = event => {
  const output = event.target.closest('[data-open-output]');
  if (output) {
    void perform(() => api('workspace:open-output', { chatId, callId: output.dataset.openOutput }));
    return;
  }
  // 可浏览的输出：内置窗口预览、交给系统浏览器打开，或另存为本地 HTML 文件。
  const preview = event.target.closest('[data-preview-html]');
  if (preview) {
    const source = htmlBlockSource(preview);
    void perform(() => api('output:preview-html', { html: source, name: htmlDocumentTitle(source) || currentTaskTitle() }));
    return;
  }
  const external = event.target.closest('[data-open-html]');
  if (external) {
    const source = htmlBlockSource(external);
    void perform(() => api('output:open-html', { html: source, name: htmlDocumentTitle(source) || currentTaskTitle() }));
    return;
  }
  const exporter = event.target.closest('[data-export-html]');
  if (exporter) {
    const source = htmlBlockSource(exporter);
    void perform(async () => {
      const file = await api('output:export-html', { html: source, name: htmlDocumentTitle(source) || currentTaskTitle() });
      if (file) toast(t(`已导出到 ${file}`));
    });
    return;
  }
  const copy = event.target.closest('[data-message-copy]');
  if (copy) {
    void perform(async () => {
      await api('message:copy', { chatId, messageId: copy.dataset.messageCopy });
      toast('消息已复制');
    });
    return;
  }
  const link = event.target.closest('a');
  if (link) {
    event.preventDefault();
    void perform(() => api('link:open', link.href));
    return;
  }
  if (busy) return;
  const edit = event.target.closest('[data-message-edit]');
  if (edit) {
    const messages = state.chats.find(chat => chat.id === chatId)?.messages || [];
    const message = messages.find(item => item.id === edit.dataset.messageEdit);
    if (message) {
      messageEdit = { id: message.id, text: message.content || '' };
      renderMessages();
      const input = document.querySelector('.message-edit-input');
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }
    return;
  }
  if (event.target.closest('[data-message-cancel]')) {
    messageEdit = null;
    renderMessages();
    return;
  }
  const save = event.target.closest('[data-message-save]');
  if (save) {
    void perform(() => resendEditedMessage(save.dataset.messageSave), save);
    return;
  }
  const category = event.target.closest('[data-draft-category]');
  if (category) {
    draftCategory = category.dataset.draftCategory;
    renderMessages();
    return;
  }
  const template = event.target.closest('[data-draft-template]');
  if (template) {
    byId('prompt').value = t(draftTemplates[draftCategory][Number(template.dataset.draftTemplate)][1]);
    syncSendButton();
    byId('prompt').focus();
  }
};
byId('messages').addEventListener('input', event => {
  if (event.target.matches('.message-edit-input') && messageEdit) messageEdit.text = event.target.value;
});
bindDesktopSupport({ api, toast, actions: {
  new: () => {
    if (state) byId('new-chat').click();
  }, open: () => {
    if (state) byId('panel-open-project').click();
  }, export: () => {
    if (state) byId('export-chat').click();
  },
  settings: () => {
    if (state) settingsPanel.open();
  }, sidebar: () => byId('toggle-sidebar').click(), 'project-panel': () => byId('toggle-project').click(),
  about: () => {
    if (state) {
      settingsPanel.open();
      settingsPanel.selectTab('about');
    }
  },
  updates: () => {
    if (state) void updateDialog.open();
  }
} });
/** 初始化界面与默认会话。
 * @return {Promise<void>} 界面就绪。
 */
async function initialize() {
  state = await api('state:get');
  const requested = new URLSearchParams(location.search).get('chat');
  if (requested && state.chats.some(chat => chat.id === requested)) state = await api('chat:select', requested);
  languageUI.apply(state.language, state.systemLocale);
  chatId = requested || state.chats.find(c => !c.archived && (c.projectId || null) === state.selectedProjectId)?.id;
  showArchived = !!state.chats.find(chat => chat.id === chatId)?.archived;
  restoreRequestOptions();
  syncGlobalModel();
  renderShell();
  renderMessages();
  setBusy(state.running === chatId);
  await approvalUI.refresh();
  await filePanel.refresh();
  // 启动检查独立于界面初始化：离线或服务异常不能阻塞工作台，也不自动弹窗或下载。
  void api('app:check-updates').then(renderUpdate).catch(() => {});
}
/** 启动应用；初始化失败时显示可重试的错误页，而不是停留在空白界面。
 * @return {Promise<void>} 界面就绪或展示重试入口。
 */
async function bootstrap() {
  try {
    await initialize();
  }
  catch (error) {
    byId('messages').innerHTML = `<div class="welcome"><h1>${t('启动失败')}</h1><p>${escape(error.message)}</p><button type="button" class="primary" id="retry-init">${t('重试')}</button></div>`;
    byId('retry-init').onclick = () => {
      byId('messages').innerHTML = `<div class="welcome"><h1>${t('正在重新连接…')}</h1></div>`;
      void bootstrap();
    };
  }
}
await bootstrap();
