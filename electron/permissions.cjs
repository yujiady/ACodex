const path = require('node:path');
const os = require('node:os');
/** 校验权限模式，并将旧版权限迁移到逐次询问。
 * @param {string} value 权限模式。
 * @return {string} ask、auto 或 full。
 * @throws {Error} 模式不受支持。
 */
function permissionMode(value) {
  if (!value || ['default', 'readonly'].includes(value)) return 'ask';
  if (!['ask', 'auto', 'full'].includes(value)) throw new Error('任务权限无效');
  return value;
}
/** 构造由应用控制的沙箱边界，项目文件不能扩大这些权限。
 * @param {string} root 用户选择的空间目录。
 * @param {string} privateDir 应用凭据与会话存储目录。
 * @param {object} options 平台，默认使用当前系统；readPaths 为必须始终可读的助手目录。
 * @return {object} 官方沙箱运行时配置。
 */
function sandboxConfig(root, privateDir, { platform = process.platform, readPaths = [] } = {}) {
  const literal = value => ({ path: path.resolve(value), literal: true });
  // Windows 使用独立账户现有的用户目录隔离；执行器会拒绝存在 profile read grant 的环境。
  // 对整个 home 追加 DENY 会遍历全部用户文件，并修改无权访问的 C:\Users 父目录，不能沿用 Unix 的挂载规则。
  // Unix 上整段拒绝 home 会被实现成临时层：空间外写入不会落盘，但命令本身可能返回成功；
  // 这里优先保证凭据与个人文件不可读，写入边界由"不落到宿主磁盘"来保证。
  const homeDeny = platform === 'win32' ? [] : [literal(os.homedir())];
  const inside = (child, parent) => {
    const relative = path.relative(parent, child);
    return !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep);
  };
  // profile 未共享时，工作区之外的 AppData 已由独立账户隔离；再给 Roaming/Temp 加继承型防删除 ACL 会遍历其他应用。
  // 私有目录位于工作区内或用户目录外时仍须显式拒绝，不能因路径位置不同而暴露凭据。
  const privateDeny = privateDir && !(platform === 'win32' && inside(privateDir, os.homedir()) && !inside(privateDir, root)) ? [literal(privateDir)] : [];
  // 目录本身的拒绝 ACL 会继承到子项，无需把 .git/.ssh 下每个文件分别展开和授权。
  const tree = name => platform === 'win32' ? `**/${name}` : `**/${name}/**`;
  // 沙箱助手（apply-seccomp、rg）可能随应用安装在主目录内，被 home 的读拒绝一并遮蔽，
  // 命令就会因为找不到助手而失败。它们必须显式放行，读取权限只覆盖助手所在目录。
  const allowedRead = [...new Set([root, ...readPaths].map(value => path.resolve(value)))];
  return {
    network: { allowedDomains: [], deniedDomains: [], allowLocalBinding: false },
    filesystem: {
      denyRead: [...homeDeny, ...privateDeny, '**/.env', '**/.env.*', tree('.ssh'), tree('.aws'), '**/*.pem', '**/*.key', '**/.npmrc'],
      allowRead: allowedRead.map(literal), allowWrite: [literal(root)],
      denyWrite: [tree('.git'), tree('.agents'), tree('.codex'), tree('.claude'), '**/.env', '**/.env.*', ...privateDeny]
    }
  };
}
/** 提供不含模型密钥的执行器环境。
 * @param {NodeJS.ProcessEnv} [source=process.env] 宿主环境变量。
 * @return {NodeJS.ProcessEnv} 仅包含操作系统与工具定位变量的环境。
 */
function executionEnv(source = process.env) {
  const allowed = new Set(['path','pathext','systemroot','windir','comspec','userprofile','homedrive','homepath','home','appdata','localappdata','programdata','programfiles','programfiles(x86)','temp','tmp','lang','lc_all']);
  return Object.fromEntries(Object.entries(source).filter(([key]) => allowed.has(key.toLowerCase())));
}
/** 仅让保守识别的只读命令复用任务授权，脚本、重定向及未知命令仍逐次批准。
 * @param {string} command 原始命令。
 * @return {boolean} 是否属于可复用任务授权的常规只读命令。
 */
function isRoutineCommand(command) {
  // 禁止脚本插值与命令拼接；不能因命令以 Get-Content 开头就放行后面的任意执行。
  if (/[`$;&<>\r\n{}()]/.test(command) || /--pre\b|--exec\b|--output\b/i.test(command)) return false;
  const allowed = new Set(['get-childitem', 'get-content', 'select-object', 'sort-object', 'format-table', 'format-list', 'measure-object', 'test-path', 'get-location', 'resolve-path', 'get-filehash', 'write-output', 'ls', 'pwd', 'cat', 'head', 'tail', 'wc', 'rg']);
  return command.split('|').every(part => allowed.has(part.trim().split(/\s+/)[0].toLowerCase()));
}
module.exports = { permissionMode, sandboxConfig, executionEnv, isRoutineCommand };
