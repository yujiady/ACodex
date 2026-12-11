import { t } from './i18n.js';
import { escape } from './dom.js';
import { cachedMarkdown } from './markdown.js';
import { assistantTurnMetadata, formatMessageTime } from './message-turns.js';
import { toolGroupSummary } from './tool-timeline.js';

/** 展示附件缩略图或文件名，图片仅从本地隔离协议加载。
 * @param {Array} files 附件元信息。
 * @param {boolean} [removable] 是否显示移除按钮。
 * @return {string} 安全的附件 HTML。
 */
export function attachmentHtml(files, removable = false) {
  return files.map(file => `<div class="attachment-chip">${file.kind === 'image' ? `<img src="acodex://attachments/${file.id}" alt="${escape(file.name)}">` : '<span class="file-badge">▤</span>'}<span>${escape(file.name)}<small>${Math.ceil(file.size / 1024)} KB</small></span>${removable ? `<button data-remove-attachment="${file.id}" title="移除附件">×</button>` : ''}</div>`).join('');
}

/** 生成为消息提供复制或编辑操作的图标按钮。
 * @param {string} action copy 或 edit。
 * @param {string} id 消息稳定标识。
 * @param {boolean} busy 任务是否正在执行。
 * @return {string} 含可访问名称的按钮 HTML。
 */
export function messageActionHtml(action, id, busy) {
  const label = t(action === 'copy' ? '复制消息' : '编辑消息');
  return `<button type="button" class="message-action" data-message-${action}="${escape(id)}" title="${label}" aria-label="${label}" ${action === 'edit' && busy ? 'disabled' : ''}><span class="control-icon ${action}-icon" aria-hidden="true"></span></button>`;
}

/** 渲染思考内容，输出结束后收起为一行摘要，点击可展开完整文本。
 * @param {string} text 思考内容。
 * @param {string} key 稳定的展开状态标识。
 * @return {string} 已净化的思考块 HTML。
 */
export function reasoningHtml(text, key) {
  const preview = String(text).replace(/\s+/g, ' ').trim().slice(0, 140);
  return `<details class="reasoning-block" data-tool-key="${escape(`reasoning-${key}`)}"><summary><span class="control-icon chevron-icon" aria-hidden="true"></span><span class="reasoning-label">${t('已思考')}</span>${preview ? `<span class="reasoning-preview">${escape(preview)}</span>` : ''}</summary><div class="reasoning-content">${cachedMarkdown(text)}</div></details>`;
}

/** 流式阶段逐字展示完整思考内容，不截断、不折叠，按容器宽度换行。
 * @param {string} text 当前累计的思考文本。
 * @param {boolean} [streaming] 是否在末尾显示流式光标。
 * @return {string} 思考预览 HTML，没有思考内容时为空字符串。
 */
export function liveReasoningHtml(text, streaming = false) {
  const full = text.trim();
  if (!full) return '';
  return `<div class="reasoning-live"><span>${t('已思考')}</span> · ${escape(full)}${streaming ? '<span class="stream-caret">▍</span>' : ''}</div>`;
}

/** 展示最终回答的累计用量和模型快照；结束时间只在消息区域交互时显现。
 * @param {object} turn 已分组的助手轮次。
 * @return {string} 回复底部信息，生成过程中返回空字符串。
 */
export function assistantFooterHtml(turn) {
  const metadata = assistantTurnMetadata(turn);
  if (!metadata.completed) return '';
  const message = metadata.last;
  const selection = message.contextSelection;
  const savings = selection?.sourceCharacters ? `<span class="context-saving">${selection.spreadsheetRows ? `${t('本地汇总')} ${selection.spreadsheetRows.toLocaleString()} ${t('行')} · ${selection.selectedCharacters.toLocaleString()} ${t('字符')}` : `${t('文档按需取证')} ${selection.selectedCharacters.toLocaleString()} / ${selection.sourceCharacters.toLocaleString()} ${t('字符')}`}</span>` : '';
  // 一次完整请求内的所有模型调用（工具循环、标题生成、上下文压缩）统一计入总消耗。
  const requestUsage = message.requestUsage;
  // 本次请求没有任何调用返回用量时仍显示「未返回」，避免把未知用量误报为 0。
  const knownRequest = requestUsage && (requestUsage.total > 0 || !requestUsage.partial);
  const total = knownRequest ? `${Number(requestUsage.total).toLocaleString('en-US')}${requestUsage.partial ? '+' : ''} tokens` : metadata.total === null ? t('未返回') : `${Number(metadata.total).toLocaleString('en-US')}${metadata.partial ? '+' : ''} tokens`;
  const partial = knownRequest ? requestUsage.partial : metadata.partial;
  const model = [message.modelName, message.model].filter(Boolean).join(' · ');
  const time = formatMessageTime(message.completedAt);
  return `<footer class="assistant-footer">${message.id ? messageActionHtml('copy', message.id, false) : ''}<span class="message-usage" title="${t(partial ? '部分调用未返回用量，当前为已知消耗' : '本次请求（用户输入到最终响应）内所有模型调用的输入与输出 token 合计，含工具循环、自动标题与上下文压缩')}"><span>${t('总消耗')}</span> <span>${total}</span></span>${model ? `<span class="message-model" data-i18n-skip>${escape(model)}</span>` : ''}${responseTimingsHtml(turn)}${savings}${time ? `<time class="response-time" datetime="${new Date(message.completedAt).toISOString()}">${time}</time>` : ''}</footer>`;
}

/** 展示实测阶段耗时，接口等待包含网络与服务端处理，不能冒充模型纯计算耗时。
 * @param {object} turn 助手轮次及工具结果。
 * @return {string} 默认收起的耗时详情，旧消息没有计时时返回空字符串。
 */
export function responseTimingsHtml(turn) {
  const measured = turn.messages.filter(message => message.role === 'assistant' && Number.isFinite(message.timings?.totalMs));
  if (!measured.length) return '';
  const sum = key => measured.reduce((total, message) => total + (message.timings[key] || 0), 0);
  const seconds = value => `${(value / 1000).toFixed(2)} s`;
  const latest = measured.at(-1).timings;
  const toolMs = turn.messages.filter(message => message.role === 'tool').reduce((total, message) => total + (message.durationMs || 0), 0);
  const rows = [
    ['接口调用次数', String(measured.at(-1)?.requestUsage?.calls ?? measured.length)],
    ['本地请求准备', seconds(sum('appPreparationMs') + sum('prepareMs'))],
    ['最近首段等待（含网络）', latest.firstTextMs === null ? t('未输出正文') : seconds(latest.firstTextMs)],
    ['接口累计（含思考与输出）', seconds(sum('totalMs'))],
    ['工具与审批', seconds(toolMs)]
  ];
  if (sum('preflightSearchMs')) rows.push(['其中自动检索', seconds(sum('preflightSearchMs'))]);
  return `<details class="response-timings" data-tool-key="${escape(`timing-${measured.at(-1).id || ''}`)}"><summary>${t('耗时详情')}</summary><dl>${rows.map(([label, value]) => `<dt>${t(label)}</dt><dd>${escape(value)}</dd>`).join('')}</dl></details>`;
}

/** 渲染可逐层展开的工具过程，参数和原始输出只在详情中出现。
 * @param {object} group 连续的工具展示条目。
 * @param {string} prefix 当前会话轮次的稳定前缀。
 * @return {string} 已转义的工具分组 HTML。
 */
export function toolGroupHtml(group, prefix) {
  const summary = toolGroupSummary(group.items);
  const statusLabels = { done: '已完成', failed: '失败', cancelled: '已取消', warning: '需留意', pending: '进行中', interrupted: '未完成' };
  const rows = group.items.map(item => {
    const alert = ['failed', 'cancelled', 'warning', 'interrupted'].includes(item.status);
    const stateIcon = { done: 'checkmark-circle', failed: 'dismiss-circle', cancelled: 'warning', warning: 'warning', pending: 'clock', interrupted: 'warning' }[item.status];
    const heading = `<span class="control-icon ${stateIcon}-icon tool-state-${item.status}" aria-hidden="true"></span><span class="tool-action">${t(item.action)}</span><span class="tool-status${alert ? ' tool-alert' : ''}">${t(statusLabels[item.status])}</span><span class="tool-target" data-i18n-skip title="${escape(item.target)}">${escape(item.target || item.name)}</span>`;
    if (!item.hasResult) return `<div class="tool-pending-row">${heading}</div>`;
    return `<details class="tool-result" data-tool-key="${escape(`${prefix}-item-${item.key}`)}"><summary>${heading}<span class="control-icon chevron-icon" aria-hidden="true"></span></summary><div class="tool-result-body" tabindex="0" aria-label="${t('工具结果')}">${item.args ? `<small>${t('调用参数')}</small><pre>${escape(item.args)}</pre>` : ''}<small>${t('工具结果')}</small><pre>${escape(item.output)}</pre></div></details>`;
  }).join('');
  const outputs = group.items.filter(item => item.name === 'create_spreadsheet_dashboard' && item.status === 'done').map(item => `<button type="button" class="dashboard-output" data-open-output="${escape(item.key)}">${t('打开本地看板')}</button>`).join('');
  return `<details class="tool-group" data-tool-key="${escape(`${prefix}-group-${group.key}`)}"><summary><span class="tool-group-toggle" aria-hidden="true"><span class="control-icon chevron-icon"></span></span><span class="tool-group-title">${summary.parts.map(part => t(part)).join(' · ')}</span>${summary.failed ? `<span class="tool-alert">${t(`${summary.failed} 项失败`)}</span>` : ''}${summary.attention ? `<span class="tool-alert">${t(`${summary.attention} 项需留意`)}</span>` : ''}${summary.pending ? `<span class="tool-pending">${t('进行中')}</span>` : ''}</summary><div class="tool-group-body">${rows}</div></details>${outputs}`;
}

/** 根据当前场景生成新任务标题、场景切换和可编辑的提示模板。
 * @param {string} category 当前场景标识。
 * @param {object} templates 场景到提示模板的映射。
 * @return {string} 不包含用户内容的新任务引导 HTML。
 */
export function draftIntroHtml(category, templates) {
  return `<div class="welcome new-task-welcome"><h1>${t('ACodex，我帮你')}</h1><div class="task-categories" aria-label="${t('任务场景')}">${[['office', '办公'], ['development', '开发'], ['design', '设计']].map(([id, label]) => `<button type="button" data-draft-category="${id}" aria-pressed="${category === id}">${t(label)}</button>`).join('')}</div><div class="task-presets">${templates[category].map(([label], index) => `<button type="button" data-draft-template="${index}">${t(label)}</button>`).join('')}</div></div>`;
}
