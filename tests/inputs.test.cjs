const { makePdf } = require('./document-fixtures.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { createHash } = require('node:crypto');
const { classify, createAttachmentStore } = require('../electron/attachments.cjs');
const { completion } = require('../electron/provider.cjs');
const { searchWeb, readWebpage, isPublicAddress, htmlToText } = require('../electron/web.cjs');
const { makeLinuxInstaller } = require('../scripts/build.cjs');
const { spawnSync } = require('node:child_process');

test('附件签名、编码与路径限制；多模态请求含图片、PDF 和文本', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'acodex-inputs-')); t.after(() => fs.rm(root, { recursive: true, force: true })); const store = createAttachmentStore(root);
  const image = await fs.readFile(path.join(__dirname, '..', 'build', 'icon.png'));
  const a = await store.save('../../截图.png', image, 'p1'); const b = await store.save('内容.md', Buffer.from('文件内容你好'), 'p1'); const c = await store.save('test.pdf', makePdf(), 'p1');
  assert.equal(a.name, '截图.png'); assert.equal(a.kind, 'image'); assert(!a.data);
  const materialized = await store.materialize([{ role: 'user', content: '根据截图和文件回答', attachments: [a,b,c] }], { pdfMode: 'native', costSaving: false });
  assert.equal(materialized[0].content[1].type, 'image_url'); assert(materialized[0].content[2].text.includes('文件内容你好')); assert.equal(materialized[0].content[3].type, 'file'); assert(!materialized[0].attachments);
  await assert.rejects(() => store.load('../../secret')); assert.throws(() => classify('fake.png', Buffer.from('not an image'))); assert.throws(() => classify('binary.txt', Buffer.from([0,1,2]))); assert.throws(() => classify('gbk.txt', Buffer.from([0xff,0xfe]))); assert.throws(() => classify('large.txt', Buffer.alloc(300000, 65)));
  await store.remove(a.id); await assert.rejects(() => store.load(a.id));
});
test('思考强度真实传输；Anthropic 图片/PDF 转换且保留签名工具块', async t => {
  const requests = [];
  const server = http.createServer(async (req,res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk); requests.push(JSON.parse(Buffer.concat(chunks))); res.writeHead(200, { 'Content-Type':'text/event-stream' });
    const events = req.url === '/v1/messages' ? [
      { type:'content_block_start', index:0, content_block:{ type:'thinking',thinking:'',signature:'' } }, { type:'content_block_delta',index:0,delta:{ type:'thinking_delta',thinking:'mock provider summary' } }, { type:'content_block_delta',index:0,delta:{ type:'signature_delta',signature:'signed-block' } },
      { type:'content_block_start', index:1, content_block:{ type:'tool_use',id:'w1',name:'web_search',input:{} } }, { type:'content_block_delta',index:1,delta:{ type:'input_json_delta',partial_json:'{"query":"hello"}' } },
      { type:'content_block_start',index:2,content_block:{ type:'text',text:'' } }, { type:'content_block_delta',index:2,delta:{ type:'text_delta',text:'查证中' } }
    ] : [{ choices:[{ delta:{ content:'ok' } }] }];
    for (const event of events) res.write('data: ' + JSON.stringify(event) + '\n\n'); res.end();
  }); await new Promise(resolve => server.listen(0,'127.0.0.1',resolve)); t.after(() => server.close());
  const config = { baseUrl:`http://127.0.0.1:${server.address().port}/v1`, model:'mock' }; const signal = new AbortController().signal;
  await completion({ ...config,reasoningEffort:'high' },[{ role:'user',content:'hi' }],[],signal,() => {}); assert.equal(requests[0].reasoning_effort,'high');
  await completion(config,[{ role:'user',content:'hi' }],[],signal,() => {}); assert.equal(requests[1].reasoning_effort,undefined);
  const user = { role:'user',content:[{ type:'text',text:'look' },{ type:'image_url',image_url:{ url:'data:image/png;base64,aGVsbG8=' } },{ type:'file',file:{ filename:'a.pdf',file_data:'data:application/pdf;base64,cGRm' } }] };
  const result = await completion({ ...config,protocol:'anthropic',reasoningEffort:'xhigh' },[user],[],signal,() => {});
  assert.equal(requests[2].output_config.effort,'xhigh'); assert.equal(requests[2].messages[0].content[1].source.media_type,'image/png'); assert.equal(requests[2].messages[0].content[2].type,'document'); assert.equal(result.anthropicBlocks[0].signature,'signed-block');
  await completion({ ...config,protocol:'anthropic',reasoningEffort:'high',thinkingMode:'budget' },[user,result,{ role:'tool',tool_call_id:'w1',content:'result' }],[],signal,() => {});
  assert.equal(requests[3].thinking.budget_tokens,8192); assert.equal(requests[3].messages[1].content[0].signature,'signed-block');
});
test('联网搜索适配 Tavily 与 SearXNG，并保留原始来源', async t => {
  let request;
  const server = http.createServer(async(req,res) => { const chunks = [];for await (const c of req)chunks.push(c); request = { url:req.url,auth:req.headers.authorization,body:chunks.length ? JSON.parse(Buffer.concat(chunks)) : null }; res.setHeader('Content-Type','application/json');res.end(JSON.stringify({ results:[{ title:'Source',url:'https://example.com/info',content:'摘要' },{ title:'bad',url:'javascript:bad',content:'x' }] })); });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));t.after(() => server.close()); const baseUrl = `http://127.0.0.1:${server.address().port}`; const signal = new AbortController().signal;
  const result = await searchWeb({ provider:'tavily',baseUrl,apiKey:'search-secret' },'测试查询',signal); assert.equal(request.auth,'Bearer search-secret');assert.equal(request.body.query,'测试查询');assert.equal(result.results.length,1);assert.equal(result.results[0].url,'https://example.com/info');
  await searchWeb({ provider:'searxng',baseUrl },'a & b',signal);assert(request.url.includes('format=json'));assert(request.url.includes(encodeURIComponent('a & b')));assert.equal(request.auth,undefined);
});
test('网页读取拒绝本机、私网、云元数据和非 HTTPS', async () => {
  for (const address of ['127.0.0.1','10.1.2.3','169.254.169.254','192.168.1.1','::1','::ffff:127.0.0.1','fd00::1','2001:db8::1'])assert.equal(isPublicAddress(address),false,address);
  assert.equal(isPublicAddress('8.8.8.8'),true);assert.equal(isPublicAddress('2606:4700:4700::1111'),true);
  for (const url of ['http://example.com','https://127.0.0.1','https://[::1]','https://169.254.169.254','https://user:pass@example.com']) await assert.rejects(() => readWebpage(url,new AbortController().signal));
  assert.equal(htmlToText('<script>steal()</script><h1>Hello &amp; world</h1>'),'Hello & world');
});
test('Linux 目录选择安装器的载荷与 SHA256 一致', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'acodex-installer-'));t.after(() => fs.rm(root,{ recursive:true,force:true }));const input = path.join(root,'ACodex-test-linux-x64.AppImage');const payload = Buffer.from('#!/bin/sh\nprintf "ACodex fixture"\n');await fs.writeFile(input,payload);const output = await makeLinuxInstaller(input,'x64');const installer = await fs.readFile(output);const marker = Buffer.from('__ACODEX_PAYLOAD__\n');const boundary = installer.lastIndexOf(marker) + marker.length;assert(installer.subarray(boundary).equals(payload));assert(installer.subarray(0,boundary).toString().includes(createHash('sha256').update(payload).digest('hex')));
  const gitPath = process.platform === 'win32' ? spawnSync('where.exe',['git'],{ encoding:'utf8' }).stdout?.trim().split(/\r?\n/)[0] : '';
  const bash = process.platform === 'win32' ? path.join(path.dirname(path.dirname(gitPath || 'C:/Program Files/Git/cmd/git.exe')),'bin','bash.exe') : '/bin/sh';try {await fs.access(bash);} catch {return t.skip('未找到 shell，载荷校验已完成，跳过安装器语法检查');} const result = spawnSync(bash,['-n',path.join(__dirname,'..','scripts','linux-installer.sh')],{ encoding:'utf8' });assert.equal(result.status,0,result.stderr);
  if (process.platform !== 'linux') return t.diagnostic('已验证载荷与 shell 语法；Linux 安装及依赖管理需在 Linux 主机执行');
  const target = path.join(root,'chosen folder'); const shellPath = value => process.platform === 'win32' ? value.replaceAll('\\','/').replace(/^([A-Za-z]):/,(_,drive) => '/' + drive.toLowerCase()) : value;
  const install = spawnSync(bash,[shellPath(output),'--target',shellPath(target)],{ encoding:'utf8' });assert.equal(install.status,0,install.stderr);assert((await fs.readFile(path.join(target,'ACodex-x64.AppImage'))).equals(payload));
  // 即使桌面安装了 zenity，显式 --target 也不能弹窗等待；替身记录任何意外调用。
  const bin = path.join(root, 'bin'); await fs.mkdir(bin);
  const markerFile = path.join(root, 'unexpected-dialog');
  for (const name of ['bwrap', 'socat', 'zenity']) await fs.writeFile(path.join(bin, name), name === 'zenity' ? '#!/bin/sh\ntouch "$DIALOG_MARKER"\nexit 9\n' : '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const unattended = path.join(root, 'unattended folder');
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, DIALOG_MARKER: markerFile };
  const explicit = spawnSync(bash, [output, '--target', unattended], { encoding: 'utf8', env, timeout: 10000 });
  assert.equal(explicit.status, 0, explicit.stderr); await assert.rejects(fs.access(markerFile), { code: 'ENOENT' });
  assert((await fs.readFile(path.join(unattended, 'ACodex-x64.AppImage'))).equals(payload));
  const corrupt = Buffer.from(installer); corrupt[corrupt.length - 1] ^= 1;
  const broken = path.join(root, 'broken.run'); await fs.writeFile(broken, corrupt);
  const rejected = spawnSync(bash, [broken, '--target', path.join(root, 'broken target')], { encoding: 'utf8', env, timeout: 10000 });
  assert.notEqual(rejected.status, 0); assert.match(rejected.stderr, /Checksum failed/);
  await assert.rejects(fs.access(path.join(root, 'broken target/ACodex-x64.AppImage')), { code: 'ENOENT' });
});
