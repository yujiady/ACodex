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
// 三个系统共用的定位变量：PATH 与临时目录是子进程启动的最低要求。
const BASE_ENV_KEYS = ['path','pathext','systemroot','windir','comspec','userprofile','homedrive','homepath','home','appdata','localappdata','programdata','programfiles','programfiles(x86)','temp','tmp','lang','lc_all'];
// Unix 上图形会话的必备变量：macOS 的 TMPDIR 是每用户私有临时目录，SSH_AUTH_SOCK 决定 git 能否走密钥，
// XDG/DISPLAY/DBUS 决定 xdg-open、secret-tool 等工具能否连上桌面会话。缺失时命令看似“能跑但行为异常”。
const UNIX_ENV_KEYS = ['tmpdir','user','logname','shell','lc_ctype','ssh_auth_sock','xdg_runtime_dir','xdg_config_home','xdg_data_home','xdg_data_dirs','display','wayland_display','dbus_session_bus_address'];
/** 提供不含模型密钥的执行器环境。
 * @param {NodeJS.ProcessEnv} [source=process.env] 宿主环境变量。
 * @param {object} [options] 平台，默认使用当前系统；测试可模拟其它系统。
 * @return {NodeJS.ProcessEnv} 仅包含操作系统与工具定位变量的环境。
 */
function executionEnv(source = process.env, { platform = process.platform } = {}) {
  const allowed = new Set([...BASE_ENV_KEYS, ...(platform === 'win32' ? [] : UNIX_ENV_KEYS)]);
  return Object.fromEntries(Object.entries(source).filter(([key]) => allowed.has(key.toLowerCase())));
}
// PowerShell 命令名与 POSIX 只读工具合并成一张表：两端互不冲突，同一份判定可以在任意系统复用。
const READ_ONLY_COMMANDS = new Set(['get-childitem', 'get-content', 'select-object', 'sort-object', 'format-table', 'format-list', 'measure-object', 'test-path', 'get-location', 'resolve-path', 'get-filehash', 'write-output', 'ls', 'pwd', 'cat', 'head', 'tail', 'wc', 'rg', 'grep', 'find', 'tree', 'stat', 'file', 'du', 'df', 'which', 'whoami', 'id', 'date', 'echo', 'printf', 'sort', 'uniq', 'cut', 'tr', 'basename', 'dirname', 'realpath', 'diff']);
// git 只放行明确的只读子命令；branch、stash、checkout 等会改仓库状态的子命令不在其中。
const READ_ONLY_GIT = new Set(['status', 'log', 'diff', 'show', 'rev-parse', 'ls-files', 'blame', 'describe', 'shortlog']);
const UNSAFE_FIND_FLAGS = /(^|\s)-(delete|exec|execdir|ok|okdir|fprint|fprint0|fls)(\s|$)/;
const UNSAFE_GIT_FLAGS = /(^|\s)(-d|-D|--delete|--force|-f|--hard|--keep)(\s|$)/;
/** 仅让保守识别的只读命令复用任务授权，脚本、重定向及未知命令仍逐次批准。
 * @param {string} command 原始命令。
 * @return {boolean} 是否属于可复用任务授权的常规只读命令。
 */
function isRoutineCommand(command) {
  // 禁止脚本插值与命令拼接；不能因命令以 Get-Content 开头就放行后面的任意执行。
  if (/[`$;&<>\r\n{}()]/.test(command) || /--pre\b|--exec\b|--output\b/i.test(command)) return false;
  // find 的删除/执行类参数与 git 的强制/删除类参数会把只读命令变成写操作。
  if (UNSAFE_FIND_FLAGS.test(command) || UNSAFE_GIT_FLAGS.test(command)) return false;
  return command.split('|').every(part => {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    const head = (tokens[0] || '').toLowerCase();
    // git 只按子命令放行：status/log/diff 只读，push/reset/branch -D 一律逐次批准。
    if (head === 'git') return READ_ONLY_GIT.has((tokens[1] || '').toLowerCase());
    return READ_ONLY_COMMANDS.has(head);
  });
}
module.exports = { permissionMode, sandboxConfig, executionEnv, isRoutineCommand };
