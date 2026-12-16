import type { KnowledgeView } from '../../application/writing-service.js';
import type { ActorKnowledgeInput } from '../../domain/actor-context.js';
import { stageSceneSight } from '../../domain/actor-stage.js';
import type { StageScene } from '../../domain/actor-stage.js';

/** 与本插件普通查询一致的上限；stage 只试读在此范围内重排，不扩到 100。 */
export const STAGE_ACTOR_MEMORY_LIMIT = 30;
/** 材料包文本累计预算（按 JS 字符数，不截半句）。 */
export const STAGE_ACTOR_MEMORY_TEXT_BUDGET = 4000;
/** 为较早的当场对象相关经历预留的席位数。 */
export const STAGE_ACTOR_RELATED_SEATS = 3;
/** 与建包时单条文本上限一致；超过的条目本来就送不进演员。 */
const STAGE_ACTOR_MEMORY_TEXT_MAX = 2000;
const MEMORY_CHANNELS = new Set(['witnessed', 'heard', 'told', 'guessed', 'misbelieved', 'unknown']);

interface Candidate {
  readonly item: KnowledgeView;
  readonly index: number;
  readonly text: string;
  readonly related: boolean;
}

function presentNames(scene: StageScene, actor: string): readonly string[] {
  return scene.participants
    .filter(participant => participant.holder !== actor)
    // 只把本人实际看得见的人名当作当场对象：先核对方原 visibleTo，再由本场有向 reach 收窄。
    .filter(participant => stageSceneSight(scene, participant.holder, actor))
    .map(participant => participant.holder)
    .filter(name => name !== actor && name.length >= 2);
}

/**
 * stage 只试读的本人经历选材。
 *
 * 只消费角色视图里的最初 perceivedText；不读作者摘要、来源、话题或依据原文，
 * 也不从场景里生成标签。未扣留、来源核实、非忘记且能实际放进材料包的条目才参与。
 * 文本不超过 30 条 / 4000 字符且未超预算时，原顺序原内容全部保留；
 * 否则最近经历优先，最多留 3 个较早的当场可见对象相关席位，最后按时间正序返回。
 */
export function selectActorKnowledge(
  knowledge: readonly KnowledgeView[],
  scene: StageScene,
  actor: string,
): KnowledgeView[] {
  const names = presentNames(scene, actor);
  const candidates: Candidate[] = [];
  for (const [index, item] of knowledge.entries()) {
    if (item.holder !== actor || item.withheld !== undefined) continue;
    const text = item.perceivedText;
    if (typeof text !== 'string' || text.trim().length === 0 || text.length > STAGE_ACTOR_MEMORY_TEXT_MAX) continue;
    if (item.acquisition === undefined || !MEMORY_CHANNELS.has(item.acquisition)) continue;
    candidates.push({
      item,
      index,
      text,
      // 只拿本人实际可用的感知片段（最初 perceivedText）与真实、可见的其他在场者姓名逐字匹配。
      related: names.some(name => text.includes(name)),
    });
  }
  const total = candidates.reduce((sum, candidate) => sum + candidate.text.length, 0);
  if (candidates.length <= STAGE_ACTOR_MEMORY_LIMIT && total <= STAGE_ACTOR_MEMORY_TEXT_BUDGET) {
    return candidates.map(candidate => candidate.item);
  }

  // 最近 27 条先占位，给较早的对象相关经历留出至多 3 席；未命中时再按近期补齐。
  const recentWindow = candidates.slice(-(STAGE_ACTOR_MEMORY_LIMIT - STAGE_ACTOR_RELATED_SEATS));
  const recentIds = new Set(recentWindow.map(candidate => candidate.index));
  const relatedOlder = candidates
    .filter(candidate => !recentIds.has(candidate.index) && candidate.related)
    .slice(-STAGE_ACTOR_RELATED_SEATS)
    .reverse();
  const chosen = new Set<number>();
  let used = 0;
  const add = (candidate: Candidate): void => {
    if (chosen.has(candidate.index)) return;
    if (chosen.size >= STAGE_ACTOR_MEMORY_LIMIT) return;
    if (used + candidate.text.length > STAGE_ACTOR_MEMORY_TEXT_BUDGET) return;
    chosen.add(candidate.index);
    used += candidate.text.length;
  };
  for (const candidate of [...recentWindow].reverse()) add(candidate);
  for (const candidate of relatedOlder) add(candidate);
  for (const candidate of [...candidates].reverse()) add(candidate);
  return candidates.filter(candidate => chosen.has(candidate.index)).map(candidate => candidate.item);
}

/** 仅 stage 路径使用：文本取最初 perceivedText，并保留原有四字段。 */
export function mapSelectedActorKnowledge(knowledge: readonly KnowledgeView[]): readonly ActorKnowledgeInput[] {
  return knowledge.map(item => ({
    ...(item.perceivedText === undefined ? {} : { text: item.perceivedText }),
    ...(item.acquisition === undefined ? {} : { acquisition: item.acquisition }),
    ...(item.belief === undefined ? {} : { belief: item.belief }),
    ...(item.memory === undefined ? {} : { memory: item.memory }),
  }));
}
