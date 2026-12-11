const { test } = require('node:test');
const assert = require('node:assert/strict');
const { defaultAppearance, normalizeAppearance, migrateState } = require('../electron/state.cjs');
const { crc32 } = require('../scripts/package-source.cjs');
test('旧会话迁移到通用空间且保留消息与加密凭据', () => {
  const state = migrateState({ profiles: [{ encryptedKey: 'ciphertext' }], chats: [{ messages: [{ role: 'user', content: 'hello' }] }] });
  assert.equal(state.chats[0].projectId, null); assert.equal(state.chats[0].messages[0].content, 'hello'); assert.equal(state.profiles[0].encryptedKey, 'ciphertext'); assert.deepEqual(state.projects, []); assert.deepEqual(state.appearance, defaultAppearance);
});
test('外观参数拒绝样式注入、非法字号与未知模式', () => {
  for (const invalid of [{ accent: 'red;display:none' }, { background: 'url(x)' }, { fontSize: 30 }, { font: 'javascript' }, { mode: 'unknown' }]) assert.throws(() => normalizeAppearance({ ...defaultAppearance, ...invalid }));
  assert.equal(normalizeAppearance({ ...defaultAppearance, mode: 'light', unknown: 'ignored' }).unknown, undefined);
});
test('已有项目会话与独立外观在状态迁移后保持归属', () => {
  const state = migrateState({ profiles: [], chats: [{ projectId: 'p1', messages: [] }], projects: [{ id: 'p1', appearance: { ...defaultAppearance, mode: 'dark' } }], selectedProjectId: 'p1' });
  assert.equal(state.chats[0].projectId, 'p1'); assert.equal(state.selectedProjectId, 'p1'); assert.equal(state.projects[0].appearance.mode, 'dark');
});
test('源码 ZIP CRC32 与标准向量一致', () => { assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926); });

test('全局模型选择迁移优先保留最近选择，缺失时回退第一个且不使用空间模型', () => {
  const base = { profiles: [{ id: 'first' }, { id: 'second' }], chats: [], projects: [{ id: 'space', defaultProfileId: 'second' }] };
  const first = migrateState(structuredClone(base)); assert.equal(first.selectedProfile, 'first'); assert.equal(first.projects[0].defaultProfileId, undefined);
  assert.equal(migrateState({ ...structuredClone(base), selectedProfile: 'second' }).selectedProfile, 'second');
  assert.equal(migrateState({ ...structuredClone(base), selectedProfile: 'deleted' }).selectedProfile, 'first');
});
