const semver = require('semver');
const { normalizeBase } = require('./provider.cjs');
const { RELEASE_REPOSITORY } = require('./update-config.cjs');
const UPDATE_REPOSITORY = `https://github.com/${RELEASE_REPOSITORY}.git`;
/** 将 GitHub 仓库地址或 JSON 清单地址规范化为更新请求地址。
 * @param {string} source 用户配置的公开发布源。
 * @return {string} 更新清单或 GitHub 最新发行版 API 地址。
 * @throws {Error} 地址或仓库路径无效。
 */
function updateFeed(source) {
  if (!source?.trim()) return '';
  const url = new URL(normalizeBase(source.trim()));
  if (url.hostname === 'github.com') {
    const match = /^\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/releases(?:\/latest)?)?$/.exec(url.pathname);
    if (!match) throw new Error('请填写 GitHub 仓库地址，例如 https://github.com/用户/仓库');
    return `https://api.github.com/repos/${match[1]}/${match[2]}/releases/latest`;
  }
  return url.href;
}
/** 比较远端正式版本与当前安装版本，忽略可选 v 前缀。
 * @param {string} latest 发布源提供的版本号。
 * @param {string} current 当前应用版本，允许预发布及构建元数据。
 * @return {boolean} 远端版本是否更高。
 * @throws {Error} 版本格式无效或远端属于预发布版本。
 */
function isNewer(latest, current) {
  // 正式更新通道继续拒绝远端 beta；本地 beta 必须能升级到同版本的正式版。
  if (typeof latest !== 'string' || !/^v?\d+\.\d+\.\d+$/.test(latest) || !semver.valid(latest)) throw new Error('更新源的稳定版本号格式无效');
  if (typeof current !== 'string' || !semver.valid(current)) throw new Error('当前应用版本号格式无效');
  return semver.gt(latest, current);
}
/** 校验供浏览器打开的下载地址，禁止本地文件与可执行 URL 协议。
 * @param {string} input 安装包或发行说明地址。
 * @return {string} HTTPS 地址。
 * @throws {Error} 下载地址不安全。
 */
function downloadUrl(input) {
  const url = new URL(input);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('更新下载地址必须为不含认证信息的 HTTPS 地址');
  return url.href;
}
/** 从发行正文中分离更新条目，兼容旧发布源且不把安装表格显示为功能更新。
 * @param {string} body Release 正文或自定义清单说明。
 * @return {string} 纯文本更新摘要。
 */
function extractUpdateNotes(body) {
  const text = String(body || '');
  const marked = /<!-- acodex:changes:start -->([\s\S]*?)<!-- acodex:changes:end -->/.exec(text);
  const section = /^## 更新内容\s*\r?\n([\s\S]*?)(?=^## |$(?![\s\S]))/m.exec(text);
  let summary = marked?.[1] ?? section?.[1] ?? text;
  if (!marked && !section && /下载对应系统与架构的安装包|\| 系统 \/ 架构 \| 下载 \|/.test(text)) return '此版本未提供功能更新摘要，请查看发布页。';
  // 仍通过 textContent 展示；这里只去掉 Markdown 标记，绝不执行远端 HTML。
  summary = summary.replace(/^#{1,6}\s+/gm, '').replace(/^\s*[-*]\s+/gm, '• ').trim();
  return summary.slice(0, 12000);
}
/** 从公开发布源检查更新，不发送模型密钥或会话内容。
 * @param {object} options 当前版本、发布源、系统和架构。
 * @return {Promise<object>} 是否有更新、远端版本、说明和当前平台下载地址。
 * @throws {Error} 网络、响应格式或下载地址错误。
 */
async function checkUpdates({ source, current, platform, arch }) {
  const feed = updateFeed(source);
  if (!feed) return { configured: false, current };
  const response = await fetch(feed, { headers: { Accept: 'application/json', 'User-Agent': `ACodex/${current}` }, signal: AbortSignal.timeout(15000), redirect: 'error', credentials: 'omit' });
  // GitHub 也用 404 隐藏私有仓库；仅在仓库可公开访问时才能断言尚无正式版本。
  if (response.status === 404 && source === UPDATE_REPOSITORY) {
    await response.body?.cancel();
    const repository = await fetch(feed.replace(/\/releases\/latest$/, ''), { headers: { Accept: 'application/json', 'User-Agent': `ACodex/${current}` }, signal: AbortSignal.timeout(15000), redirect: 'error', credentials: 'omit' });
    await repository.body?.cancel();
    if (repository.ok) return { configured: true, unpublished: true, available: false, current };
    throw new Error(repository.status === 404 ? '无法公开访问更新仓库，请联系发布者检查仓库权限和地址。' : `更新服务返回 ${repository.status}`);
  }
  if (!response.ok) throw new Error(response.status === 404 ? '未找到公开正式版本，请检查发布源或先发布 Release' : `更新服务返回 ${response.status}`);
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 262144) {
        await reader.cancel();
        throw new Error('更新清单超过大小限制');
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (data.draft || data.prerelease) throw new Error('更新源尚未提供正式发布版本');
  const latest = data.tag_name || data.version;
  const available = isNewer(latest, current);
  const os = { win32: 'win', darwin: 'mac', linux: 'linux' }[platform];
  const extensions = { win32: ['exe'], darwin: ['dmg', 'zip'], linux: ['run', 'AppImage', 'deb'] }[platform] || [];
  const asset = extensions.map(ext => data.assets?.find(a => a.name === `ACodex-${latest.replace(/^v/, '')}-${os}-${arch}.${ext}`)).find(Boolean);
  const target = data.downloads?.[`${platform}-${arch}`] || asset?.browser_download_url || data.html_url || data.url;
  return { configured: true, current, latest: latest.replace(/^v/, ''), available, notes: extractUpdateNotes(data.body || data.notes), url: target ? downloadUrl(target) : '', checkedAt: new Date().toISOString() };
}
/** 分页读取固定公开仓库的正式更新历史，不接受任意请求地址或附带用户凭据。
 * @param {object} options 页码，从 1 开始。
 * @return {Promise<object>} 更新条目和下一页编号。
 * @throws {Error} 页码无效、网络错误、响应超限或格式无效。
 */
async function releaseHistory({ page = 1 } = {}) {
  if (!Number.isSafeInteger(page) || page < 1 || page > 1000) throw new Error('更新历史页码无效');
  const response = await fetch(`https://api.github.com/repos/${RELEASE_REPOSITORY}/releases?per_page=20&page=${page}`, {
    headers: { Accept: 'application/json', 'User-Agent': 'ACodex' },
    signal: AbortSignal.timeout(15000), redirect: 'error', credentials: 'omit'
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`更新服务返回 ${response.status}`);
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 1048576) {
        await reader.cancel();
        throw new Error('更新历史超过大小限制');
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!Array.isArray(data)) throw new Error('更新历史响应格式无效');
  const entries = data.filter(item => item && !item.draft && !item.prerelease && typeof item.tag_name === 'string' && /^v?\d+\.\d+\.\d+$/.test(item.tag_name) && semver.valid(item.tag_name)).map(item => ({
    version: item.tag_name.replace(/^v/, ''), publishedAt: typeof item.published_at === 'string' ? item.published_at : '',
    notes: extractUpdateNotes(item.body), url: `https://github.com/${RELEASE_REPOSITORY}/releases/tag/${encodeURIComponent(item.tag_name)}`
  }));
  // 用原始页长度决定是否继续，过滤掉草稿后不能提前误判已到末页。
  return { entries, nextPage: data.length === 20 && page < 1000 ? page + 1 : null };
}
module.exports = { UPDATE_REPOSITORY,
  updateFeed,
  isNewer,
  downloadUrl,
  extractUpdateNotes,
  checkUpdates,
  releaseHistory };
