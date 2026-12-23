/**
 * D｜物件交接与履约：把“最后一次有据的持有人”与“一项承诺的最后真实状态”并排核对。
 *
 * 只读、同步、纯函数层。给定显式支线、物件身份与承诺身份，先用 07 的
 * `traceHoldingTrail` 原样核对整份 records 数组并算出 holding，再按
 * `previousRecordId` 把同支同 `promiseId` 的承诺事件接成唯一一条链，逐条回到每条
 * basis 指定的章与修订核对原句；最后只在两边都 located、最后明确持有者有据且承诺
 * 末条状态为 fulfilled 时，比较“最后明确持有记录”与“兑现依据”是不是同一处原文。
 *
 * 边界：
 * - 两条证据链相互独立：物件侧完全由 07 判定；承诺侧只匹配 `kind:'promise'` 且显式
 *   同 `branchId`、`promiseId` 的事件，不按物名、同一人、关键词或正文同样字句自动
 *   配对，也不向旧支线或同文借位。
 * - 承诺链与 07 物件链同口径：目标事件 `recordId` 在全表唯一，依 `previousRecordId`
 *   串成单根、无分叉、无环、全部可达的唯一链；断链、跨对象引用、重号均整份 `chain`。
 *   同链只要求 promiseKind、promisor、promisee、content 一致；不要求履行人（doneBy）
 *   等于许诺人，也不把 doneBy、note、terms 当作链身份。
 * - 只有全部依据在同版唯一命中才 located；有任一步未唯一命中则 pending 并保留逐项
 *   结果，status/statusAt 与 holderAt 一样不给。open 只表示有据而尚未结清，不按后文
 *   没提自动结清。
 * - 比较只回答“最后明确持有记录与兑现依据是不是同章同版同偏移同句”，不证明交接给了
 *   谁、因果、是否真的兑现、是否合理，也不代替主笔读正文。
 * - 结果严格白名单：只给状态、逐项检查、偏移/行号、records 原始下标与比较类别，绝不
 *   回显物件名、人名、承诺内容、原句、章号或任何字段内容。
 */
import type { HoldingTrailCheck, HoldingTrailPoint, HoldingTrailStep } from './holding-trail.js';
import type { StoryPromiseStatus } from './story-records.js';
/** 唯一命中的起点；offset 按规范化 LF 正文的 UTF-16 单元计（0 起），line 按 LF 计（1 起）。 */
export type WorldFollowupPoint = HoldingTrailPoint;
/** 单条依据的核对结果：章缺 unavailable、错修订 stale，否则同版定位的三种结果。 */
export type WorldFollowupCheck = HoldingTrailCheck;
/** 链上一条事件的核对记录；index 为该事件在输入 records 中的原始下标。 */
export type WorldFollowupStep = HoldingTrailStep;
/** 物件侧：07 `traceHoldingTrail` 成功结果去掉 ok，不重述其语义。 */
export interface WorldFollowupHolding {
    readonly state: 'located' | 'pending' | 'unknown';
    readonly steps: readonly WorldFollowupStep[];
    /** 沿链最后一条明确 changes.holder 的原始下标；非 located 或未明确给出时为 null。 */
    readonly holderAt: number | null;
}
/** 承诺侧：沿链逐条核对后的整体状态与末条真实状态。 */
export interface WorldFollowupPromise {
    readonly state: 'located' | 'pending' | 'unknown';
    readonly steps: readonly WorldFollowupStep[];
    /** 仅 located 时为末条事件的原样状态；pending/unknown 恒为 null。 */
    readonly status: StoryPromiseStatus | null;
    /** 仅 located 时为末条事件在输入 records 中的原始下标；pending/unknown 恒为 null。 */
    readonly statusAt: number | null;
}
/** 最后明确持有记录与兑现依据的两处原文比较；不裁定因果、归属或合理性。 */
export type WorldFollowupComparison = 'same_passage' | 'different_passages' | 'not_comparable';
/** 成功结果严格白名单。 */
export interface WorldFollowupSuccess {
    readonly ok: true;
    readonly holding: WorldFollowupHolding;
    readonly promise: WorldFollowupPromise;
    readonly comparison: WorldFollowupComparison;
}
/** 失败只给 code：版本不符、输入/结构无效，或任一目标链不成立。 */
export interface WorldFollowupFailure {
    readonly ok: false;
    readonly code: 'version' | 'invalid' | 'chain';
}
export type WorldFollowupResult = WorldFollowupSuccess | WorldFollowupFailure;
/**
 * 追踪显式支线 + 物件与显式承诺的并排后果链，并逐条核对原文依据。
 *
 * @param input 未知输入；根须为普通对象，含版本键、chapters、branchId、holdingId、
 *   promiseId、records。chapters/records 的完整校验与物件链由 07 `traceHoldingTrail`
 *   对原输入原样完成，本函数不预过滤、不重排。
 * @returns 失败仅 `{ok:false, code}`（version/invalid/chain）；成功仅
 *   `{ok:true, holding:{state,steps,holderAt}, promise:{state,steps,status,statusAt}, comparison}`，
 *   不含物件名、人名、承诺内容、原句、章号或字段内容。
 */
export declare function traceWorldFollowup(input: unknown): WorldFollowupResult;
