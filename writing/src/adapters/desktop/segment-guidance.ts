import { readFileSync } from 'node:fs';

const worldRegisterSources = {
  draft: { skill: 'writing-author-draft', title: '## 世界观语态 · 落笔前' },
  readback: { skill: 'writing-author-readback', title: '## 世界观语态 · 同版回读' },
} as const;
const worldRegisterCache: Partial<Record<keyof typeof worldRegisterSources, string>> = {};

// Short skills and segment tools use the same phase text. Read only our packaged
// files, never infer or promote project materials into instructions.
export function worldRegisterGuidance(phase: keyof typeof worldRegisterSources): string {
  const cached = worldRegisterCache[phase];
  if (cached !== undefined) return cached;
  const { skill, title } = worldRegisterSources[phase];
  const url = new URL(`../../../skills/${skill}/SKILL.md`, import.meta.url);
  const text = readFileSync(url, 'utf8').replace(/\r\n/gu, '\n');
  const marker = `\n${title}\n`;
  const start = text.indexOf(marker);
  if (start < 0 || text.lastIndexOf(marker) !== start)
    throw new Error(`缺少或重复的阶段语态提示：${skill}`);
  const remainder = text.slice(start + marker.length);
  const nextHeading = remainder.search(/^## /mu);
  const body = (nextHeading < 0 ? remainder : remainder.slice(0, nextHeading)).trim();
  if (body.length === 0) throw new Error(`阶段语态提示为空：${skill}`);
  return worldRegisterCache[phase] = `${title}\n\n${body}`;
}

export const nextSegmentGuidance = `【只写眼下这一段】这是续写的分段试读。第一段先看本次续写的接点和已读前文；续段看实际读回的原文。接住留下的事，不必紧挨上一刻。挑眼前值得写的，让读者跟着事情经历。写到哪儿先停，看这一段的兴味，不必等事情办完才收。

写完先存。接下一段前，读回实际保存的原文，看清上一段停在哪儿，再决定怎么接、要不要回看。这一段真要用到、已读原文又不能确定的前情或设定，先补读相关原文。不先生成整章再切段。`;

export const wholeStoryReadbackGuidance = '【完整组稿·同版回读】先把下方冻结全文当小说从头读到尾，再对照习性。故事写的是什么，读者沿原文实际经历了什么？沿事情的实际经过，用各组习性回看具体位置。同一处涉及几面就一起看，原文成立就留，不按组找问题。用 writing_review 的现有 summary 给一句有原文依据的整体阅读判断，不只报版本、交接或时序。确有问题才在 findings 引用同版原句；不打分、不凑问题。writing_preview 不传章名和故事记录变更，只试读、不提采用卡。';

// Standalone skills and segment tools share one complete resource per phase.
const habitsSources = {
  draft: new URL('../../../resources/author-habits-draft.md', import.meta.url),
  readback: new URL('../../../resources/author-habits-readback.md', import.meta.url),
} as const;
const habitsCache: Partial<Record<keyof typeof habitsSources, string>> = {};

export function segmentHabits(phase: keyof typeof habitsSources): string {
  const cached = habitsCache[phase];
  if (cached !== undefined) return cached;
  const text = readFileSync(habitsSources[phase], 'utf8').replace(/\r\n/gu, '\n').trim();
  if (/<!-- habits:|^## 世界观语态|^\*\*(创作|回读)时：/mu.test(text) || (text.match(/^## /gmu)?.length !== 1))
    throw new Error(`作者习性 ${phase} 资源混入了其他阶段或同步标记`);
  const [common, ...groups] = text.split(/^### /mu);
  if (!common || !/^## 共同原则｜\S[^\n]*\n\n\S/u.test(common) || groups.length !== 12)
    throw new Error(`作者习性「${phase}」缺少共同原则或十二组`);
  for (const [index, group] of groups.entries()) {
    const match = /^(\d{2})｜\S[^\n]*\n\n\S/u.exec(group);
    if (match?.[1] !== String(index + 1).padStart(2, '0'))
      throw new Error(`作者习性 ${phase} 第 ${index + 1} 组组号不连续或正文为空`);
  }
  habitsCache[phase] = text;
  return text;
}

export const segmentRecheckGuidance = '【本段接缝待复核】把实际改过的前段和眼下这段连着读：这件事还是这么接下去吗？读者原来跟得上的所见所知、答复和动作结果，有哪一处因改动而不同？先判断事情是否仍成立，再看写法能不能留；若改动影响了本场所凭的规矩或关系，一并核它如何落在做法或说法上。只核实际受影响的地方，同一处涉及几面就一起看。成立就 recheck，只记简短依据；真有断处才按作者授权 save 新版。不是为了复核而改稿。';
