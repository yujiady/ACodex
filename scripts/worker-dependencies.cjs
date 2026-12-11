const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const WORKER_PACKAGES = ['@anthropic-ai/sandbox-runtime', '@napi-rs/canvas', 'pdfjs-dist', 'fflate', 'fast-xml-parser', 'sax'];

/** 按实际 Node 查找路径定位清单，不依赖 package.json 是否通过 exports 对外开放。
 * @param {string} name 依赖包名称。
 * @param {string} parentManifest 引用该依赖的清单路径。
 * @return {string|undefined} 清单路径，未安装时为空。
 */
function findManifest(name, parentManifest) {
  return (createRequire(parentManifest).resolve.paths(name) || []).map(directory => path.join(directory, name, 'package.json')).find(file => fs.existsSync(file));
}

/** 收集工作进程根依赖及所有必需、已安装可选依赖。
 * @param {string} root 真实 node_modules 所在的应用根目录。
 * @return {Array<string>} 相对于应用根目录的包路径。
 * @throws {Error} 必需依赖缺失或依赖路径超出应用根目录。
 */
function workerDependencyDirectories(root) {
  const seen = new Set();
  const directories = [];
  const visit = (name, parent, optional = false) => {
    const file = findManifest(name, parent);
    if (!file) {
      if (optional) return;
      throw new Error(`独立工作进程缺少依赖 ${name}，引用方：${parent}`);
    }
    const relative = path.relative(root, path.dirname(file));
    if (relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) throw new Error(`工作进程依赖位于应用目录外：${file}`);
    if (seen.has(file)) return;
    seen.add(file);
    directories.push(relative.replaceAll('\\', '/'));
    const metadata = JSON.parse(fs.readFileSync(file, 'utf8'));
    const optionalNames = new Set(Object.keys(metadata.optionalDependencies || {}));
    for (const dependency of new Set([...Object.keys(metadata.dependencies || {}), ...optionalNames])) visit(dependency, file, optionalNames.has(dependency));
  };
  for (const name of WORKER_PACKAGES) visit(name, path.join(root, 'package.json'));
  return directories.sort();
}

/** 打包前将完整传递依赖加入解包清单，避免只解包根包而遗漏 node-forge 等依赖。
 * @param {object} context electron-builder 的打包上下文。
 * @return {void} 当前目标的解包配置已补齐。
 * @throws {Error} 依赖树不完整。
 */
function beforePack(context) {
  const root = context.packager.projectDir;
  const patterns = workerDependencyDirectories(root).flatMap(directory => {
    const metadata = JSON.parse(fs.readFileSync(path.join(root, directory, 'package.json'), 'utf8'));
    // 打包器会把生产依赖从嵌套目录提升到根 node_modules，不能只按开发目录的物理位置匹配。
    return [`${directory}/**/*`, `node_modules/${metadata.name}/**/*`, `node_modules/**/node_modules/${metadata.name}/**/*`];
  });
  const existing = context.packager.config.asarUnpack || [];
  context.packager.config.asarUnpack = [...new Set([...(Array.isArray(existing) ? existing : [existing]), ...patterns])];
}
module.exports = { WORKER_PACKAGES, workerDependencyDirectories, beforePack };
