const { test } = require('node:test');
const assert = require('node:assert/strict');

test('过程按正文分组，调用参数与结果正确配对，原始历史保持不变', async () => {
  const { buildToolTimeline } = await import('../src/tool-timeline.js');
  const messages = [
    { role: 'assistant', content: '先检查文件', tool_calls: [{ id: 'read', function: { name: 'read_file', arguments: '{"path":"src/app.js"}' } }, { id: 'search', function: { name: 'search_files', arguments: '{"query":"renderMessages"}' } }] },
    { role: 'tool', tool_call_id: 'read', name: 'read_file', content: '源代码' },
    { role: 'tool', tool_call_id: 'search', name: 'search_files', content: '匹配结果' },
    { role: 'assistant', content: '已找到原因', tool_calls: [{ id: 'run', function: { name: 'run_command', arguments: '{"command":"npm test"}' } }] },
    { role: 'tool', tool_call_id: 'run', name: 'run_command', content: '{"code":0,"output":"pass"}' },
    { role: 'assistant', content: '最终结论' }
  ];
  const before = JSON.stringify(messages); const segments = buildToolTimeline({ messages });
  assert.deepEqual(segments.map(segment => segment.kind), ['text', 'tools', 'text', 'tools', 'text']);
  assert.equal(segments[1].items.length, 2); assert.equal(segments[1].items[0].target, 'src/app.js');
  assert.equal(segments[1].items[0].output, '源代码'); assert.equal(segments[3].items[0].target, 'npm test');
  assert.equal(JSON.stringify(messages), before);
});

test('失败、超时、取消及清理警告不会伪装为成功，收起状态有准确汇总', async () => {
  const { buildToolTimeline, toolGroupSummary } = await import('../src/tool-timeline.js');
  const outputs = ['{"code":0}', '{"code":1}', '{"code":null,"timedOut":true}', '工具失败：沙箱初始化超时', '工具失败：用户取消了命令', '{"code":0,"cleanupWarning":"cleanup failed"}'];
  const items = buildToolTimeline({ messages: outputs.map((content, index) => ({ role: 'tool', tool_call_id: String(index), name: 'run_command', content })) })[0].items;
  assert.deepEqual(items.map(item => item.status), ['done', 'failed', 'failed', 'failed', 'cancelled', 'warning']);
  const summary = toolGroupSummary(items); assert.equal(summary.failed, 3); assert.equal(summary.attention, 2);
  assert.equal(summary.parts[0], '运行 6 条命令');
});

test('没有结果的调用在执行时显示进行中，历史中显示未完成，损坏参数和孤立结果仍可查看', async () => {
  const { buildToolTimeline } = await import('../src/tool-timeline.js');
  const messages = [{ role: 'assistant', tool_calls: [{ id: 'pending', function: { name: 'read_file', arguments: '{broken' } }] }];
  assert.equal(buildToolTimeline({ messages, pending: true })[0].items[0].status, 'pending');
  assert.equal(buildToolTimeline({ messages })[0].items[0].status, 'interrupted');
  assert.equal(buildToolTimeline({ messages })[0].items[0].args, '{broken');
  const orphan = buildToolTimeline({ messages: [{ role: 'tool', name: 'custom_tool', content: '原始结果' }] })[0].items[0];
  assert.equal(orphan.output, '原始结果'); assert.equal(orphan.action, '工具调用');
});

test('读取文件内的 code 字段不当成命令失败，混合自定义工具不会漏出摘要', async () => {
  const { buildToolTimeline, toolGroupSummary } = await import('../src/tool-timeline.js');
  const items = buildToolTimeline({ messages: [{ role: 'tool', name: 'read_file', content: '{"code":1,"cancelled":true}' }, { role: 'tool', name: 'custom_tool', content: '结果' }] })[0].items;
  assert.equal(items[0].status, 'done');
  assert.deepEqual(toolGroupSummary(items).parts, ['查看 1 个文件或目录', '1 项工具操作']);
});
