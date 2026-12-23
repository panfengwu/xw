/**
 * D｜物件来路：最后有据的持有人，不是最后提到的人。
 *
 * 只读、同步、纯函数层：给定显式支线与物件身份，沿 `previousRecordId` 把乱序
 * 给出的 holding 事件接成唯一一条链，再逐条回到每条 basis 指定的章与修订核对原句。
 * 不写盘、不联网、不读会话、不缓存，也不改写传入对象。
 *
 * 边界：
 * - 只核对“这条链由哪些既有事件、各自凭什么原文构成”。链的顺序只来自
 *   `previousRecordId`，不按数组顺序、章序、时间戳或同名主体猜测。
 * - 只有一条链完整、所有原句都在同版同一章唯一命中时，才给出沿链最后一条
 *   明确 `changes.holder` 的事件下标；`owner`、`state`、可用性、条件、许诺、
 *   正文顺带提到、递出或看见，都不能代填持有人。
 * - 原句定位与位置口径全部复用 `preview-location.ts` 的 `locatePreviewBasis`；
 *   本模块只转述其 `unique | multiple | missing` 与唯一位置，不裁定语义。
 * - 记录的基本结构复用 `story-records.ts` 的 `parseStoryRecord`，但不回传
 *   解析器文案；标识与 basis 的章/修订引用不接受首尾空白或控制字符的隐式裁边。
 * - 结果严格白名单：只给状态、逐项检查结果、偏移/行号与 holders 下标，
 *   绝不回显物件名、人名、原句、状态说明或任何字段内容。
 */
/** 唯一命中的起点；offset 按规范化 LF 正文的 UTF-16 单元计（0 起），line 按 LF 计（1 起）。 */
export interface HoldingTrailPoint {
    readonly offset: number;
    readonly line: number;
}
/** 单条事件依据的核对结果：无章、异修订，或同版定位的三种结果。 */
export type HoldingTrailCheck = 'unavailable' | 'stale' | 'unique' | 'multiple' | 'missing';
/** 链上一条事件的核对记录；index 为该事件在输入 records 中的原始下标。 */
export interface HoldingTrailStep {
    readonly index: number;
    readonly check: HoldingTrailCheck;
    /** 仅 check 为 unique 时是唯一 {offset, line}；其余一律 null。 */
    readonly point: HoldingTrailPoint | null;
}
/** 所有事件依据都在同版唯一命中；holderAt 是沿链最后一条明确 changes.holder 的原始下标，无则 null。 */
export interface HoldingTrailLocated {
    readonly ok: true;
    readonly state: 'located';
    readonly steps: readonly HoldingTrailStep[];
    readonly holderAt: number | null;
}
/** 至少一条依据未唯一命中；逐项结果仍保留，但 holderAt 恒为 null。 */
export interface HoldingTrailPending {
    readonly ok: true;
    readonly state: 'pending';
    readonly steps: readonly HoldingTrailStep[];
    readonly holderAt: null;
}
/** 未找到显式 branchId + holdingId 的目标 holding。 */
export interface HoldingTrailUnknown {
    readonly ok: true;
    readonly state: 'unknown';
    readonly steps: readonly HoldingTrailStep[];
    readonly holderAt: null;
}
export type HoldingTrailSuccess = HoldingTrailLocated | HoldingTrailPending | HoldingTrailUnknown;
/** 失败只给 code：版本不符、结构/输入无效，或目标链不成立。 */
export interface HoldingTrailFailure {
    readonly ok: false;
    readonly code: 'version' | 'invalid' | 'chain';
}
export type HoldingTrailResult = HoldingTrailSuccess | HoldingTrailFailure;
/**
 * 追踪显式支线 + 物件的事件链，并逐条核对原文依据。
 *
 * @param input 未知输入；根须为普通对象，含版本键、chapters、branchId、holdingId、records。
 * @returns 失败仅 `{ok:false, code}`（version/invalid/chain）；成功仅
 *   `{ok:true, state, steps, holderAt}`，不含物件名、人名、原句或字段内容。
 */
export declare function traceHoldingTrail(input: unknown): HoldingTrailResult;
