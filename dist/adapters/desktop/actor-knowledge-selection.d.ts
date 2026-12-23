import type { KnowledgeView } from '../../application/writing-service.js';
import type { ActorKnowledgeInput } from '../../domain/actor-context.js';
import type { StageScene } from '../../domain/actor-stage.js';
/** 与本插件普通查询一致的上限；stage 只试读在此范围内重排，不扩到 100。 */
export declare const STAGE_ACTOR_MEMORY_LIMIT = 30;
/** 材料包文本累计预算（按 JS 字符数，不截半句）。 */
export declare const STAGE_ACTOR_MEMORY_TEXT_BUDGET = 4000;
/** 为较早的当场对象相关经历预留的席位数。 */
export declare const STAGE_ACTOR_RELATED_SEATS = 3;
/**
 * stage 只试读的本人经历选材。
 *
 * 只消费角色视图里的最初 perceivedText；不读作者摘要、来源、话题或依据原文，
 * 也不从场景里生成标签。未扣留、来源核实、非忘记且能实际放进材料包的条目才参与。
 * 文本不超过 30 条 / 4000 字符且未超预算时，原顺序原内容全部保留；
 * 否则最近经历优先，最多留 3 个较早的当场可见对象相关席位，最后按时间正序返回。
 */
export declare function selectActorKnowledge(knowledge: readonly KnowledgeView[], scene: StageScene, actor: string): KnowledgeView[];
/** 仅 stage 路径使用：文本取最初 perceivedText，并保留原有四字段。 */
export declare function mapSelectedActorKnowledge(knowledge: readonly KnowledgeView[]): readonly ActorKnowledgeInput[];
