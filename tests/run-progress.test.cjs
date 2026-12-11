const test = require('node:test'); const assert = require('node:assert/strict');
const { createProgressMonitor, canonical, projectToolHistory, readToolResult, needsWorkspaceTools } = require('../electron/run-progress.cjs');
const call = (name, args) => ({ function: { name, arguments: JSON.stringify(args) } });
test('明确继续同一制作任务保留项目工具，普通附件问答不引入项目能力', () => {
  const history = [{ role: 'user', content: '分析数据帮我制作一个看板' }, { role: 'assistant', content: '未完成' }, { role: 'user', content: '继续' }];
  assert(needsWorkspaceTools('继续完成', history)); assert(!needsWorkspaceTools('绩效怎么计算', history)); assert(!needsWorkspaceTools('继续', [{ role: 'user', content: '工资如何构成' }]));
});
test('有新进展的任务超过12及100轮均继续，重复循环和连续错误才停止', () => {
  const monitor = createProgressMonitor();
  for (let index = 0; index < 150; index++) { monitor.begin(); monitor.record(call('read_file', { path: index + '.txt' }), 'source-' + index); assert.equal(monitor.finish().stop, false); }
  for (let index = 0; index < 3; index++) { monitor.begin(); monitor.record(call('read_file', { path: '0.txt' }), 'source-0', true); assert.equal(monitor.finish().stop, index === 2); }
  const failed = createProgressMonitor(); for (let index = 0; index < 4; index++) { failed.begin(); failed.record(call('run_command', { command: 'retry-' + index }), '{"code":1,"output":"failure"}'); assert.equal(failed.finish().stop, index === 3); }
  const debugging = createProgressMonitor(); for (let index = 0; index < 10; index++) { debugging.begin(); debugging.record(call('read_file', { path: index + '.txt' }), '工具失败：不同问题-' + index); assert.equal(debugging.finish().stop, false); }
});
test('批次中局部重复不会截断其他正常进展，嵌套参数排序也无法绕过识别', () => {
  assert.equal(canonical({ a: [{ y: 1, x: 2 }], b: 0 }), canonical({ b: 0, a: [{ x: 2, y: 1 }] }));
  const monitor = createProgressMonitor();
  for (let index = 0; index < 10; index++) { monitor.begin(); monitor.record(call('read_file', { path: 'old' }), 'old', true); monitor.record(call('read_file', { path: String(index) }), String(index)); assert.equal(monitor.finish().stagnant, 0); }
});
test('旧工具正文按明确引用节选，保留最新两轮、签名与原始历史，可以本地恢复', () => {
  const messages = [];
  for (let i = 0; i < 20; i++) { messages.push({ role: 'assistant', tool_calls: [{ id: 'id-' + i, ...call('read_file', { path: i + '.txt' }) }], anthropicBlocks: [{ type: 'thinking', signature: 'KEEP_SIGNATURE', thinking: 'signed' }] }); messages.push({ role: 'tool', tool_call_id: 'id-' + i, name: 'read_file', content: 'x'.repeat(9000) + 'END_' + i }); }
  const before = JSON.stringify(messages); const result = projectToolHistory(messages); assert.equal(JSON.stringify(messages), before); assert(result.compacted > 0); assert(result.savedCharacters > 100000);
  assert(result.messages[1].content.includes('read_tool_result')); assert(result.messages[1].content.length < 800); assert.equal(result.messages.at(-1).content, messages.at(-1).content); assert.deepEqual(result.messages[0].anthropicBlocks, messages[0].anthropicBlocks);
  assert(readToolResult(messages, 'id-0', 8900).text.endsWith('END_0')); assert.equal(readToolResult(messages, 'id-0').nextOffset, 4000);
  assert.throws(() => readToolResult(messages, 'foreign'), /当前会话/); assert.throws(() => readToolResult(messages, 'id-0', -1), /偏移/);
});
