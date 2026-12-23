/**
 * 并行 13｜人物离场后：K 线「本人所知」。
 *
 * 只读已通过 `parseProjectIndex` 的正式索引：按请求支线与 `knowledgeId` 取出
 * `knowledgeRecords` 中的知识事件，先排除能定位到截止章之后的事件，再核范围内
 * 依据的章与修订、recordId 与 previousRecordId 组成的唯一完整单链、链成员身份
 * 的稳定以及章序不倒退。结果不从文本、数组顺序或截止后的状态推测：
 * `acquisition` 只取链首，`belief` / `memory` 只取链末，且未知时不回退旧值。
 *
 * 本模块是同步纯函数层：不读文件、不访问宿主；请求对象只按自身数据描述符读取，
 * 不调用 getter、不修改输入，任何异常都只投影为固定错误码。
 */
import type { KnowledgeAcquisition, KnowledgeBelief, KnowledgeMemory } from './knowledge.js';
/** K 线固定失败码。 */
export type ReturnKnowledgeFailureCode = 'invalid' | 'scope' | 'stale' | 'limit';
/** K 线成功结果：chain 为起点到末项在原 knowledgeRecords 中的 0 起下标。 */
export interface ReturnKnowledgeSuccess {
    readonly ok: true;
    readonly chain: number[];
    readonly acquisition: KnowledgeAcquisition;
    readonly belief: KnowledgeBelief;
    readonly memory: KnowledgeMemory;
}
/** K 线失败结果：只有固定码，不带说明或材料。 */
export interface ReturnKnowledgeFailure {
    readonly ok: false;
    readonly code: ReturnKnowledgeFailureCode;
}
/** K 线返回值。 */
export type ReturnKnowledgeResult = ReturnKnowledgeSuccess | ReturnKnowledgeFailure;
/**
 * 追踪某支线、某 `knowledgeId` 截至某章序的本人所知。
 * @param input 精确五键 `{index,branchId,throughOrder,actor,knowledgeId}` 的普通/空原型对象。
 * @returns 成功时 `chain` 为起点到末项的原 `knowledgeRecords` 下标，`acquisition` 取链首，
 *          `belief` / `memory` 取链末；失败时只有 `{ok:false,code}`，不抛出异常。
 */
export declare function traceReturnKnowledge(input: unknown): ReturnKnowledgeResult;
