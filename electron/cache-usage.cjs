/** 规范化实际返回的缓存 token，缺失统计时保留未知状态。
 * @param {object|null} usage 模型服务原始用量。
 * @param {boolean} anthropic 是否采用 Anthropic 的互斥输入计数口径。
 * @return {object|null} 输入、输出、缓存读取、缓存写入与命中比例。
 */
function cacheUsage(usage, anthropic = false) {
  if (!usage) return null;
  const count = value => Number.isFinite(value) && value >= 0 ? value : 0;
  const read = usage.cache_read_input_tokens
    ?? usage.prompt_tokens_details?.cached_tokens
    ?? usage.input_tokens_details?.cached_tokens
    ?? usage.prompt_cache_hit_tokens;
  const written = usage.cache_creation_input_tokens ?? usage.prompt_tokens_details?.cache_write_tokens;
  const openaiInput = usage.prompt_tokens
    ?? usage.input_tokens
    ?? (count(usage.prompt_cache_hit_tokens) + count(usage.prompt_cache_miss_tokens));
  const input = anthropic ? count(usage.input_tokens) + count(read) + count(written) : count(openaiInput);
  return { inputTokens: input,
    outputTokens: count(usage.completion_tokens ?? usage.output_tokens),
    cacheReadTokens: read == null ? null : count(read),
    cacheWriteTokens: written == null ? null : count(written),
    hitRatio: read == null || !input ? null : Math.min(1, count(read) / input) };
}
module.exports = { cacheUsage };
