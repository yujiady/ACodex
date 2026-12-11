/** 同步查询并测量指定空间的任务条目，供 page.evaluate 序列化执行。
 * @param {string} projectId 待测量的空间 ID。
 * @return {Array<object>} 当前 DOM 中任务条目和标题的几何信息。
 * @throws {Error} 空间不存在或没有可测量的任务，避免空数组让断言误通过。
 */
function measureTaskRows(projectId) {
  const header = [...document.querySelectorAll('[data-project]')].find(node => node.dataset.project === projectId);
  const rows = [...(header?.closest('.project-group')?.querySelectorAll('.chat-row') || [])];
  if (!rows.length) throw new Error(`空间 ${projectId} 没有可测量的任务条目`);
  // 查询和布局读取之间不能 await；侧栏整体替换会让旧节点的矩形变成全零。
  return rows.map(row => {
    const box = row.getBoundingClientRect();
    const title = row.querySelector('.task-title').getBoundingClientRect();
    return { top: box.top, height: box.height, width: box.width, titleLeft: title.left, titleWidth: title.width };
  });
}

module.exports = { measureTaskRows };
