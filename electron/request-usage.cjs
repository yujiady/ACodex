/** 汇总一次完整请求内所有模型调用的用量，工具循环、标题生成和上下文压缩都计入同一次请求。
 * @return {object} 记录用量与读取快照的方法。
 */
function createUsageLedger() {
  let total = 0;
  let calls = 0;
  let partial = false;
  const snapshot = () => ({ total, calls, partial });
  /** 记录一次模型调用；没有返回用量的调用保留已知消耗标记。
   * @param {object} result completion 的返回值。
   * @return {object} 当前快照。
   */
  const record = result => {
    calls++;
    const usage = result?.cacheUsage;
    const known = usage && Number.isFinite(usage.inputTokens) && Number.isFinite(usage.outputTokens);
    if (known) total += usage.inputTokens + usage.outputTokens;
    else partial = true;
    return snapshot();
  };
  return { record, snapshot };
}
module.exports = { createUsageLedger };
