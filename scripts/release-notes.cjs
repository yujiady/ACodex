const fs = require('node:fs/promises');
const path = require('node:path');
const { parseReleaseTag } = require('./prepare-release.cjs');

/** 读取指定版本章节，禁止缺失内容时发布。
 * @param {string} root 项目根目录。
 * @param {string} tag 本次发布标签。
 * @return {Promise<string>} 原样保留的 Markdown 更新内容。
 * @throws {Error} 文件或章节缺失、章节重复、内容为空或读取失败。
 */
async function readPreparedNotes(root, tag) {
  const { version } = parseReleaseTag(tag);
  let text;
  try {
    text = await fs.readFile(path.join(root, 'CHANGELOG.md'), 'utf8');
  }
  catch (error) {
    if (error.code === 'ENOENT') throw new Error('缺少 CHANGELOG.md，请在发版前填写对应版本的更新内容');
    throw error;
  }
  const headings = [...text.matchAll(/^##[ \t]+\[?v?((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[\w.-]+)?)]?(?:[ \t]+[^\r\n]*)?[ \t]*\r?$/gm)];
  const matching = headings.filter(heading => heading[1] === version);
  if (matching.length > 1) throw new Error(`CHANGELOG.md 中 ${tag} 章节重复`);
  if (!matching.length) throw new Error(`CHANGELOG.md 中缺少 ${tag} 的更新内容`);
  const heading = matching[0];
  // 以任意下一个二级标题为边界，避免将模板或其他版本的说明一并公开。
  const remaining = text.slice(heading.index + heading[0].length);
  const boundary = /\r?\n##[ \t]+/.exec(remaining);
  const notes = remaining.slice(0, boundary?.index ?? remaining.length).trim();
  if (!notes.replace(/<!--[\s\S]*?-->/g, '').trim()) throw new Error(`CHANGELOG.md 中 ${tag} 的更新内容为空`);
  if (/<!--\s*acodex:changes:/i.test(notes)) throw new Error('人工更新内容不能包含摘要边界标记');
  return notes;
}

if (require.main === module) {
  readPreparedNotes(process.cwd(), process.env.RELEASE_TAG || process.env.GITHUB_REF_NAME)
    .then(() => console.log('CHANGELOG.md 对应版本的更新内容校验通过。'))
    .catch(error => {
      console.error(error.message);
      process.exitCode = 1;
    });
}
module.exports = { readPreparedNotes };
