const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { parseReleaseTag, isCommitSha, prepareRelease, releaseTargets } = require('../scripts/prepare-release.cjs');
const { expectedAssets, prepareAssets, verifySourceRelease, publishRelease } = require('../scripts/release.cjs');

/** 在隔离目录生成多平台小文件夹具，不运行实际发布。
 * @param {object} t Node 测试上下文。
 * @return {Promise<string>} 临时根目录。
 */
async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'acodex-release-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  for (const entry of expectedAssets('v1.2.3')) {
    const directory = path.join(root, 'artifacts', 'downloaded', entry.group); await fs.mkdir(directory, { recursive: true });
    const bytes = Buffer.from(entry.name); await fs.writeFile(path.join(directory, entry.name), bytes);

  }
  const entries = expectedAssets('v1.2.3');
  for (const entry of entries.filter(entry => entry.name.endsWith('.yml'))) {
    const candidates = entries.filter(item => item.group === entry.group && /\.(exe|dmg|zip|AppImage|deb)$/.test(item.name));
    const files = candidates.map(item => ({ url: item.name, size: Buffer.byteLength(item.name), ...(entry.platform === 'windows' ? { isAdminRightsRequired: true } : {}), sha512: createHash('sha512').update(item.name).digest('base64') }));
    const info = { version: '1.2.3', files };
    await fs.writeFile(path.join(root, 'artifacts/downloaded', entry.group, entry.name), require('js-yaml').dump(info));
  }
  for (const entry of entries) {
    const directory = path.join(root, 'artifacts/downloaded', entry.group);
    const bytes = await fs.readFile(path.join(directory, entry.name));
    await fs.appendFile(path.join(directory, 'SHA256SUMS.txt'), `${createHash('sha256').update(bytes).digest('hex')}  ${entry.name}\n`);
  }
  return root;
}
test('标签版本驱动清单与锁文件；无效标签在构建前拒绝', async t => {
  assert.deepEqual(parseReleaseTag('v1.2.3-beta.1'), { version: '1.2.3-beta.1', prerelease: true });
  for (const tag of ['1.0.0', 'v01.2.3', 'v1.2.3-01', 'v1.0.0;echo bad', 'v1.2.3/evil', 'v1.0.0\n', 'main']) assert.throws(() => parseReleaseTag(tag));
  const root = await fixture(t);
  await fs.writeFile(path.join(root, 'package.json'), JSON.stringify({ name: 'acodex', version: '0.0.1' }));
  await fs.writeFile(path.join(root, 'package-lock.json'), JSON.stringify({ name: 'acodex', version: '0.0.1', packages: { '': { name: 'acodex', version: '0.0.1' } } }));
  await prepareRelease('v1.2.3', root);
  assert.equal(JSON.parse(await fs.readFile(path.join(root, 'package.json'))).version, '1.2.3');
  assert.equal(JSON.parse(await fs.readFile(path.join(root, 'package-lock.json'))).packages[''].version, '1.2.3');
});
test('分支检查输出固定提交与六平台矩阵，不改写版本且不会把 main 当标签', async t => {
  const root = path.resolve(__dirname, '..');
  const directory = await fixture(t);
  const output = path.join(directory, 'github-output.txt');
  const manifests = ['package.json', 'package-lock.json'];
  const before = await Promise.all(manifests.map(name => fs.readFile(path.join(root, name))));
  execFileSync(process.execPath, [path.join(root, 'scripts/prepare-release.cjs'), '--check'], {
    cwd: root, env: { ...process.env, RELEASE_TAG: '', GITHUB_REF_NAME: 'main', GITHUB_OUTPUT: output }
  });
  const values = Object.fromEntries((await fs.readFile(output, 'utf8')).trim().split('\n').map(line => {
    const separator = line.indexOf('='); return [line.slice(0, separator), line.slice(separator + 1)];
  }));
  assert.match(values.sha, /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/);
  // 输出的提交号必须是当前检出的真实提交，SHA-256 仓库为 64 位也不能被截断或改写。
  assert.equal(values.sha, execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim());
  assert.deepEqual(JSON.parse(values.matrix).include, releaseTargets);
  assert.equal(values.version, require('../package.json').version);
  assert.deepEqual(await Promise.all(manifests.map(name => fs.readFile(path.join(root, name)))), before);
});

test('提交号校验同时接受 SHA-1 与 SHA-256 仓库，拒绝截断或非十六进制值', () => {
  assert(isCommitSha('a'.repeat(40))); assert(isCommitSha('b'.repeat(64)));
  for (const value of ['a'.repeat(39), 'a'.repeat(41), 'a'.repeat(63), 'A'.repeat(64), 'g'.repeat(64), '', 'HEAD', undefined]) assert.equal(isCommitSha(value), false, String(value));
  // 发布前校验不能把 SHA-256 仓库的有效提交号当成缺失。
  const commit = 'c'.repeat(64);
  verifySourceRelease({ tag: 'v1.2.3', sourceRepository: 'owner/ACodex', commit }, () => ({ status: 0, stdout: commit }));
  assert.throws(() => verifySourceRelease({ tag: 'v1.2.3', sourceRepository: 'owner/ACodex', commit: 'c'.repeat(41) }), /缺少预期的构建提交/);
  const release = { tag: 'v1.2.3', repository: 'owner/ACodex', files: [], notes: 'notes.md' };
  const github = args => args[0] === 'api'
    ? { status: 0, stdout: args[1].includes('/commits/') ? commit : '{"private":false,"default_branch":"main"}' }
    : args[1] === 'view' ? { status: 1, stderr: 'release not found' } : { status: 0, stdout: '' };
  const calls = []; publishRelease(release, args => { calls.push(args); return github(args); });
  assert(calls.find(args => args[1] === 'create').includes(commit));
});

test('六种原生目标的完整附件与汇总校验和正确', async t => {
  assert.equal(releaseTargets.length, 6); assert.equal(new Set(releaseTargets.map(item => `${item.platform}-${item.arch}`)).size, 6);
  const root = await fixture(t); const result = await prepareAssets({ root, tag: 'v1.2.3', repository: 'owner/ACodex', changes: '- Bug修复：修复更新检查失败。' });
  assert.equal(result.files.length, 23); const checksums = await fs.readFile(result.files.at(-1), 'utf8'); assert.equal(checksums.trim().split('\n').length, 22);
  assert(!result.files.some(file => file.includes('source.zip')));
  assert((await fs.readFile(result.notes, 'utf8')).includes('/releases/download/v1.2.3/ACodex-1.2.3-win-arm64.exe'));
  const { extractUpdateNotes } = require('../electron/updates.cjs');
  assert.equal(extractUpdateNotes(await fs.readFile(result.notes, 'utf8')), '• Bug修复：修复更新检查失败。');
  await assert.rejects(() => prepareAssets({ root, tag: 'v1.2.3', repository: 'owner/ACodex' }), /缺少更新内容/);
});

test('下载目录遗留源码归档也不会进入公开附件或校验和', async t => {
  const root = await fixture(t);
  const source = path.join(root, 'artifacts/downloaded/ACodex-source');
  await fs.mkdir(source, { recursive: true });
  await fs.writeFile(path.join(source, 'ACodex-1.2.3-source.zip'), 'private source sentinel');
  const result = await prepareAssets({ root, tag: 'v1.2.3', repository: 'yujiady/ACodex', changes: '- 优化：改进软件更新。' });
  assert(!result.files.some(file => file.includes('source')));
  assert(!(await fs.readFile(result.files.at(-1), 'utf8')).includes('source'));
  assert(!(await fs.readFile(result.notes, 'utf8')).includes('开发者源码'));
});

test('应用检查、下载和打包内置地址一致指向公开发布仓库', () => {
  const { RELEASE_REPOSITORY, UPDATE_DOWNLOAD_ROOT } = require('../electron/update-config.cjs');
  const { UPDATE_REPOSITORY, updateFeed } = require('../electron/updates.cjs');
  assert.equal(RELEASE_REPOSITORY, 'yujiady/ACodex');
  assert.equal(updateFeed(UPDATE_REPOSITORY), `https://api.github.com/repos/${RELEASE_REPOSITORY}/releases/latest`);
  assert.equal(require('../package.json').build.publish.url, `${UPDATE_DOWNLOAD_ROOT}/latest/download/`);
});
test('缺少任一架构或附件被篡改时停止发布准备', async t => {
  const root = await fixture(t); const entry = expectedAssets('v1.2.3')[0]; const file = path.join(root, 'artifacts/downloaded', entry.group, entry.name);
  await fs.writeFile(file, 'tampered'); await assert.rejects(() => prepareAssets({ root, tag: 'v1.2.3', repository: 'owner/ACodex' }), /校验失败/);
  await fs.unlink(file); await assert.rejects(() => prepareAssets({ root, tag: 'v1.2.3', repository: 'owner/ACodex' }), { code: 'ENOENT' });
});

test('缺少差分附件或更新清单引用错误版本、架构、大小和摘要时禁止发布', async t => {
  const entry = expectedAssets('v1.2.3').find(item => item.name === 'latest-x64.yml');
  for (const field of ['version', 'url', 'size', 'sha512', 'isAdminRightsRequired']) {
    const root = await fixture(t); const directory = path.join(root, 'artifacts/downloaded', entry.group);
    const file = path.join(directory, entry.name); const yaml = require('js-yaml'); const info = yaml.load(await fs.readFile(file, 'utf8'));
    if (field === 'version') info.version = '1.0.0';
    else info.files[0][field] = { url: 'ACodex-1.2.3-win-arm64.exe', size: 1, sha512: Buffer.alloc(64).toString('base64'), isAdminRightsRequired: false }[field];
    const bytes = Buffer.from(yaml.dump(info)); await fs.writeFile(file, bytes);
    // 更新外层校验和后仍必须识别清单与安装包不一致，避免只测到最外层 SHA256。
    const sumFile = path.join(directory, 'SHA256SUMS.txt'); const sums = (await fs.readFile(sumFile, 'utf8')).split('\n').map(line => line.endsWith(`  ${entry.name}`) ? `${createHash('sha256').update(bytes).digest('hex')}  ${entry.name}` : line).join('\n');
    await fs.writeFile(sumFile, sums);
    await assert.rejects(() => prepareAssets({ root, tag: 'v1.2.3', repository: 'owner/ACodex' }), /更新清单/);
  }
  const root = await fixture(t); const map = expectedAssets('v1.2.3').find(item => item.name.endsWith('.exe.blockmap'));
  await fs.unlink(path.join(root, 'artifacts/downloaded', map.group, map.name));
  await assert.rejects(() => prepareAssets({ root, tag: 'v1.2.3', repository: 'owner/ACodex' }), { code: 'ENOENT' });
});
test('先上传草稿再公开；上传失败不公开，续传草稿可恢复', () => {
  const commit = 'a'.repeat(40); const calls = [];
  const release = { tag: 'v1.2.3', repository: 'owner/ACodex', files: ['ACodex-1.2.3-win-x64.exe'], notes: 'notes.md', prerelease: false };
  const command = args => { calls.push(args); if (args[0] === 'api') return { status: 0, stdout: args[1].includes('/commits/') ? 'b'.repeat(40) : '{"private":false,"default_branch":"main"}' }; if (args[1] === 'view') return { status: 1, stderr: 'release not found' }; return { status: 0, stdout: '' }; };
  publishRelease(release, command);
  assert(calls.find(args => args[1] === 'create').includes('--draft')); assert(calls.at(-1).includes('--draft=false'));
  assert(calls.find(args => args[1] === 'create').includes('--target'));
  assert(!calls.flat().includes(commit));
  calls.length = 0;
  assert.throws(() => publishRelease(release, args => { if (args[1] === 'upload') return { status: 1, stderr: 'network failed' }; return command(args); }), /network failed/);
  assert(!calls.some(args => args[1] === 'edit'));
  calls.length = 0;
  publishRelease({ ...release, prerelease: true }, args => args[1] === 'view' ? { status: 0, stdout: '{"isDraft":true}' } : command(args));
  assert(!calls.some(args => args[1] === 'create')); assert(calls.at(-1).includes('--prerelease=true')); assert(calls.at(-1).includes('--latest=false'));
});
test('拒绝覆盖已公开的版本和移动后的标签', () => {
  const release = { tag: 'v1.2.3', sourceRepository: 'owner/ACodex', repository: 'owner/ACodex', commit: 'a'.repeat(40), files: [], notes: 'notes.md' };
  verifySourceRelease(release, args => { assert.equal(args[1], 'repos/owner/ACodex/commits/v1.2.3'); return { status: 0, stdout: release.commit }; });
  assert.throws(() => verifySourceRelease(release, () => ({ status: 0, stdout: 'b'.repeat(40) })), /标签已移动/);
  // 源码与发布合并为同一公开仓库是允许的，但标识仍必须是 owner/name 形式。
  verifySourceRelease({ ...release, repository: release.sourceRepository }, () => ({ status: 0, stdout: release.commit }));
  assert.throws(() => verifySourceRelease({ ...release, sourceRepository: 'owner' }), /仓库标识无效/);
  assert.throws(() => publishRelease(release, args => ({ status: 0, stdout: args[0] === 'api' ? (args[1].includes('/commits/') ? 'b'.repeat(40) : '{"private":false,"default_branch":"main"}') : '{"isDraft":false}' })), /已公开/);
});

test('拒绝向私有或空仓库发布，也不能把源码包混入公开附件', () => {
  const release = { tag: 'v1.2.3', repository: 'owner/releases', files: [], notes: 'notes.md' };
  for (const metadata of [{ private: true, default_branch: 'main' }, { private: false }]) {
    assert.throws(() => publishRelease(release, () => ({ status: 0, stdout: JSON.stringify(metadata) })), /已初始化的公开仓库/);
  }
  assert.throws(() => publishRelease({ ...release, files: ['ACodex-1.2.3-source.zip'] }, () => assert.fail('拒绝前不能联网')), /非安装包/);
});
test('工作流固定官方 Action，构建只读，发布等待完整矩阵', async () => {
  const { load } = require('js-yaml'); const yaml = load(await fs.readFile(path.join(__dirname, '../.github/workflows/release.yml'), 'utf8'));
  assert.deepEqual(yaml.on.push.tags, ['v*']); assert.equal(yaml.permissions.contents, 'read');
  // 源码与 Release 同仓：只有发布任务需要写权限，其余任务保持只读。
  assert.equal(yaml.jobs.publish.permissions.contents, 'write');
  const publish = yaml.jobs.publish.steps.find(step => step.name === 'Verify assets and publish Release');
  assert.equal(publish.env.GH_TOKEN, '${{ github.token }}');
  assert.equal(publish.env.SOURCE_TOKEN, undefined);
  const notes = yaml.jobs.prepare.steps.find(step => step.name === 'Validate release notes');
  assert.equal(notes.run, 'node scripts/release-notes.cjs');
  assert.equal(notes.if, "env.RELEASE_TAG != ''");
  assert.equal(yaml.jobs.publish.steps.find(step => step.uses?.startsWith('actions/download-artifact@')).with.pattern, 'ACodex-installers-*');
  assert(!yaml.jobs.prepare.steps.some(step => step.run?.includes('package-source') || step.with?.name === 'ACodex-source'));
  assert.deepEqual(yaml.jobs.publish.needs, ['prepare', 'build']); assert.equal(yaml.jobs.build.strategy['fail-fast'], false);
  assert.deepEqual(Object.keys(yaml.on.push), ['tags']); assert(!('pull_request' in yaml.on));
  assert(yaml.jobs.prepare.steps.some(step => step.name === 'Lint' && step.run === 'npm run lint'));
  assert(yaml.on.workflow_dispatch.inputs.tag.required);
  assert.equal(yaml.jobs.publish.if, "startsWith(github.ref, 'refs/tags/v') || github.event_name == 'workflow_dispatch'");
  assert.equal(yaml.jobs.build.steps.find(step => step.name === 'Stamp release version').if, "env.RELEASE_TAG != ''");
  for (const job of Object.values(yaml.jobs)) for (const step of job.steps) if (step.uses) assert.match(step.uses, /^actions\/[\w-]+@[a-f0-9]{40}$/);
});

test('复用 Electron dist 前必须显式安装运行时，不依赖 npm ci 的隐式下载', async () => {
  const { load } = require('js-yaml');
  const workflow = load(await fs.readFile(path.join(__dirname, '../.github/workflows/release.yml'), 'utf8'));
  const steps = workflow.jobs.build.steps;
  const dependencies = steps.findIndex(step => step.name === 'Install locked dependencies');
  const runtime = steps.findIndex(step => step.name === 'Install Electron runtime');
  const tests = steps.findIndex(step => step.name === 'Test');
  const installers = steps.findIndex(step => step.name === 'Build platform installers');
  // Electron 45 不再通过 postinstall 下载；所有原生矩阵任务都必须先完成此步骤。
  assert(dependencies >= 0 && runtime > dependencies && tests > runtime && installers > tests);
  assert.equal(steps[runtime].if, undefined);
  assert.equal(steps[runtime].run, 'node node_modules/electron/install.js');
  assert.match(steps[installers].run, /--config\.electronDist=node_modules\/electron\/dist/);
});

test('用户命名空间兼容设置仅限 Linux ARM64 托管 runner，验收失败也恢复', async () => {
  const { load } = require('js-yaml');
  const workflow = load(await fs.readFile(path.join(__dirname, '../.github/workflows/release.yml'), 'utf8'));
  const steps = workflow.jobs.build.steps;
  const prepare = steps.find(step => step.id === 'linux-userns');
  const restore = steps.find(step => step.name === 'Restore Linux ARM64 sandbox runner');
  assert.equal(prepare.if, "matrix.platform == 'linux' && matrix.arch == 'arm64'");
  assert.match(prepare.run, /test "\$RUNNER_ENVIRONMENT" = 'github-hosted'/);
  assert(prepare.run.indexOf('previous=$previous') < prepare.run.indexOf('sudo sysctl -w'));
  assert.equal(restore.if, "always() && steps.linux-userns.outputs.previous != ''");
  assert.equal(restore.env.PREVIOUS_USERNS, '${{ steps.linux-userns.outputs.previous }}');
  assert.match(restore.run, /kernel\.apparmor_restrict_unprivileged_userns=\$PREVIOUS_USERNS/);
  assert(steps.indexOf(prepare) < steps.findIndex(step => step.name === 'Test packaged Linux desktop features'));
  assert(steps.indexOf(restore) > steps.findIndex(step => step.name === 'Test packaged Unix sandbox boundaries'));
});

test('六种原生目标执行相同桌面功能集合，Unix 必须验收最终包与真实沙箱', async () => {
  const { load } = require('js-yaml');
  const workflow = load(await fs.readFile(path.join(__dirname, '../.github/workflows/release.yml'), 'utf8'));
  const steps = workflow.jobs.build.steps;
  const target = steps.find(step => step.name === 'Verify native runner target');
  assert.equal(target.env.EXPECTED_ARCH, '${{ matrix.arch }}');
  assert.equal(target.env.EXPECTED_PLATFORM, '${{ matrix.platform }}');
  assert(steps.indexOf(target) < steps.findIndex(step => step.name === 'Install locked dependencies'));
  const native = steps.find(step => step.run === 'node tests/desktop-suite.cjs');
  assert.equal(native.if, "matrix.platform != 'linux'");
  const linux = steps.find(step => step.name === 'Test packaged Linux desktop features');
  assert.equal(linux.if, "matrix.platform == 'linux'");
  assert.match(linux.run, /dbus-run-session -- xvfb-run/);
  const session = await fs.readFile(path.join(__dirname, '../scripts/test-linux-desktop.sh'), 'utf8');
  assert.match(session, /gnome-keyring-daemon.*--unlock/);
  assert.match(session, /node tests\/desktop-suite.cjs/);
  const { SUITES } = require('./desktop-suite.cjs');
  assert.deepEqual(SUITES, ['smoke', 'desktop-support-smoke', 'update-dialog-smoke', 'update-readiness-smoke', 'window-chrome-smoke', 'task-sidebar-smoke']);
  for (const [script, condition] of [['installer-payload', "matrix.platform == 'windows'"], ['unix-installer-payload', "matrix.platform != 'windows'"], ['unix-sandbox-smoke', "matrix.platform != 'windows'"]]) {
    const step = steps.find(step => step.run === `node tests/${script}.cjs`);
    assert(step, `缺少 ${script} 验收`); assert.equal(step.if, condition);
    assert.notEqual(step['continue-on-error'], true);
  }
  assert(!steps.find(step => step.name === 'Upload UI diagnostics on failure').if.includes('windows'));
});

test('日常 CI 在四个真实系统上验收，安装包验收只在手动触发时运行', async () => {
  const { load } = require('js-yaml');
  const workflow = load(await fs.readFile(path.join(__dirname, '../.github/workflows/ci.yml'), 'utf8'));
  assert.equal(workflow.permissions.contents, 'read');
  // 开发机无法覆盖 macOS/Linux，日常提交必须在真实系统上跑，且包含 24.04 的沙箱差异。
  assert.deepEqual(workflow.on.push.branches, ['dev', 'main']);
  assert('pull_request' in workflow.on);
  assert.deepEqual(workflow.jobs.verify.strategy.matrix.os, ['windows-latest', 'macos-latest', 'ubuntu-22.04', 'ubuntu-24.04']);
  assert.equal(workflow.jobs.verify.strategy['fail-fast'], false);
  const steps = workflow.jobs.verify.steps;
  const names = steps.map(step => step.name);
  // 平台运行时用例会真实调用 bwrap 与登录 shell，系统依赖必须先装好。
  assert(names.indexOf('Install Linux system dependencies') < names.indexOf('Install locked dependencies'));
  assert.equal(steps.find(step => step.name === 'Install Linux system dependencies').if, "runner.os == 'Linux'");
  assert(steps.some(step => step.name === 'Lint' && step.run === 'npm run lint'));
  assert(steps.some(step => step.name === 'Test' && step.run === 'npm test'));
  // 构建安装包成本高：只有手动触发并勾选 packaged 才执行。
  const packaged = workflow.jobs['packaged-unix'];
  assert.equal(packaged.if, 'github.event_name == \'workflow_dispatch\' && inputs.packaged');
  assert.deepEqual(packaged.strategy.matrix.os, ['macos-latest', 'ubuntu-22.04']);
  const build = packaged.steps.find(step => step.name === 'Build installers');
  assert.match(build.run, /--config\.electronDist=node_modules\/electron\/dist/);
  for (const script of ['unix-sandbox-smoke', 'unix-installer-payload']) assert(packaged.steps.some(step => step.run === `node tests/${script}.cjs`), script);
  for (const job of Object.values(workflow.jobs)) for (const step of job.steps) if (step.uses) assert.match(step.uses, /^actions\/[\w-]+@[a-f0-9]{40}$/);
});
