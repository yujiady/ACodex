const stop = new Set(['文件', '文档', '内容', '哪些', '什么', '这个', '那个', '请问', '帮我', '如何', '需要', '可以', '里面', '有关', 'the', 'and', 'what', 'this', 'that', 'with', 'from']);
const synonyms = [['工资', '薪酬', '薪资', '薪金', '报酬', 'salary', 'compensation'], ['构成', '组成', '结构', '包括', 'components'], ['绩效', '考核', 'performance'], ['假期', '休假', '年假', 'leave', 'vacation']];
const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });
/** 将中英文问题转换为可匹配词，补充常用文档同义词而不产生付费请求。
 * @param {string} text 查询文字。
 * @return {string[]} 去重的检索词。
 */
function queryTerms(text) {
  const value = String(text || '').toLowerCase();
  const words = new Set();
  for (const part of segmenter.segment(value)) {
    if (part.isWordLike && !stop.has(part.segment) && part.segment.length > 1) words.add(part.segment);
  }
  for (const group of synonyms) if (group.some(word => value.includes(word))) for (const word of group) words.add(word);
  // 分词词典未收录的中文组合仍可通过相邻双字召回；停用词不参与打分。
  for (const run of value.match(/[\p{Script=Han}]{2,}/gu) || []) for (let i = 0; i < run.length - 1; i++) if (!stop.has(run.slice(i, i + 2))) words.add(run.slice(i, i + 2));
  return [...words].slice(0, 80);
}
/** 按原始行号和页码分块，长行分段，避免单行占满上下文预算。
 * @param {string} text 已在本地提取的文档全文。
 * @return {object} 行表、可引用片段和原始长度。
 */
function indexDocument(text) {
  const lines = String(text || '').split(/\r?\n/);
  const chunks = [];
  let page = null;
  let current = null;
  for (let i = 0; i < lines.length; i++) {
    const marker = /^第 (\d+) 页$/.exec(lines[i]);
    if (marker) {
      page = Number(marker[1]);
      current = null;
    }
    for (let offset = 0; offset < Math.max(1, lines[i].length); offset += 800) {
      const part = lines[i].slice(offset, offset + 800);
      if (!current || current.text.length + part.length > 1100) {
        current = { id: chunks.length, startLine: i + 1, endLine: i + 1, page, text: '' };
        chunks.push(current);
      }
      current.text += part + '\n';
      current.endLine = i + 1;
    }
  }
  return { lines, chunks, characters: text.length };
}
/** 在固定字符预算内选择相关证据，未命中时只给导航样本，明确不等同全文。
 * @param {object} index 本地分块索引。
 * @param {string} query 当前问题及必要的前文。
 * @param {number} budget 返回证据的字符预算。
 * @return {object} 片段、命中状态和原始体积。
 */
function retrieve(index, query, budget = 6000) {
  const primary = query.split('\n[历史问题线索]\n')[0];
  const terms = queryTerms(query);
  const pageMatch = /第\s*(\d+)\s*页|\bpage\s+(\d+)/i.exec(primary);
  const wantedPage = pageMatch ? Number(pageMatch[1] || pageMatch[2]) : null;
  const scores = index.chunks.map(chunk => {
    const text = chunk.text.toLowerCase();
    let score = 0;
    for (const term of terms) if (text.includes(term)) score += 1 + Math.log(1 + term.length);
    if (wantedPage && chunk.page === wantedPage) score += 100;
    // 目录中的孤立章节名不应压过包含具体条款、金额和比例的正文。
    if (/\.{3,}|…{2,}/.test(text)) score *= 0.4;
    return { chunk, score };
  }).sort((a, b) => b.score - a.score || a.chunk.id - b.chunk.id);
  const matched = scores[0]?.score > 0;
  const overview = /总结|概括|全文|概览|overview|summari[sz]e/i.test(primary);
  const sampleCount = Math.min(6, index.chunks.length);
  const sample = Array.from({ length: sampleCount }, (_, i) => {
    const position = Math.round(i * (index.chunks.length - 1) / Math.max(1, sampleCount - 1));
    return index.chunks[position];
  });
  const empty = chunk => ({ chunk, score: 0 });
  let candidates;
  if (overview) candidates = sample.map(empty);
  else if (matched) candidates = scores.filter(item => item.score > 0);
  else candidates = index.chunks.slice(0, 2).map(empty);
  const chosen = new Map();
  let remaining = Math.max(0, !matched && !overview ? Math.min(300, budget) : budget);
  for (const { chunk } of candidates) {
    if (remaining < 100 || chosen.size >= 6) break;
    // 包含相邻上下文，避免将“基本工资”与下一段组成项目切开；相关命中优先于邻段。
    for (const value of (overview ? [chunk] : [chunk, index.chunks[chunk.id + 1]])) {
      if (!value || chosen.has(value.id) || remaining < 100 || (value !== chunk && value.page !== chunk.page)) continue;
      const text = value.text.slice(0, remaining);
      chosen.set(value.id, { ...value, text });
      remaining -= text.length;
    }
  }
  return { chunks: [...chosen.values()].sort((a, b) => a.id - b.id),
    matched: !overview && matched,
    sampledOverview: overview,
    sourceCharacters: index.characters,
    selectedCharacters: [...chosen.values()].reduce((sum, chunk) => sum + chunk.text.length, 0) };
}
/** 判断用户是否明确要求外部检索，附件问答不再默认为无工具模型联网。
 * @param {string} question 当前用户文字。
 * @param {boolean} hasDocuments 当前会话是否有文档。
 * @return {boolean} 是否需要自动检索外部资料。
 */
function needsAutomaticSearch(question, hasDocuments) {
  return (hasDocuments ? /联网|网上|外部资料|最新|实时|online|web search|latest/i : /联网|网上|搜索|最新|实时|新闻|天气|股价|汇率|online|search|latest|weather/i).test(question);
}
module.exports = { indexDocument, retrieve, queryTerms, needsAutomaticSearch };
