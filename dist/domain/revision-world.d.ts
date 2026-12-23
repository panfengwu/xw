/**
 * D｜物件与承诺：旧章改写前，只列后文里需要回看的物件/承诺登记章位。
 *
 * 只读、同步、纯函数层。只认 `index.storyRecords`（不借投影 `storyState`），
 * `at` 是记录在 `storyRecords` 原表中的 0 起下标。只按显式支线与稳定身份
 * `(kind, holdingId)` / `(kind, promiseId)` 找同支后续章位；两种 ID 同字也隔离。
 *
 * 边界：
 * - holding 事件只有 `changes` 自有非空 `holder` 才是 `holder`，仅改 owner/usable
 *   或没有 holder 只是 `holding_state`；物件身份只认 `holdingId`，不认 subject、
 *   holder 或 owner。
 * - promise 没有 `previousRecordId` 是 `promise_start`，有则是 `promise_update`；
 *   fulfilled/waived/broken 与 doneBy 都不据此认定人物已知或实际完成，也不把
 *   doneBy 当成 promisor。同号承诺只有 promisor、promisee、promiseKind 不符才是
 *   身份冲突。
 * - 目标记录缺稳定编号（holdingId/promiseId）或同支同身份的后续事件找不到依据章、
 *   依据章指向别支，整线 `stale`；无关身份的缺章不影响。依据章晚于截止的事件不参与。
 * - `laterOrders` 只含目标章之后、截止及之前、同支且同身份的其他登记章位；去重升序，
 *   不含本章，按索引真实章序，不看数组先后、正文或时间。
 * - 上限：最多 128 条 Touch、每条最多 64 个 laterOrders，超限 `limit`，不截取。
 * - 成功只给 `{kind, at, laterOrders}`；不回显正文、原句、编号、人物、标题或路径。
 */
import type { PlotlineLedger } from './plotline-ledger.js';
import type { ProjectIndex } from './project.js';
/** 命中类型：持有者变更、物件状态变化、承诺开始、承诺更新。 */
export type WorldTouchKind = 'holder' | 'holding_state' | 'promise_start' | 'promise_update';
/** 一条命中；`at` 是该目标记录在 `index.storyRecords` 中的原下标。 */
export interface WorldTouch {
    readonly kind: WorldTouchKind;
    readonly at: number;
    readonly laterOrders: readonly number[];
}
/** 本线结果：成功只给 Touch 列表；失败只给固定错误码。 */
export type WorldTouchesResult = {
    readonly ok: true;
    readonly items: readonly WorldTouch[];
} | {
    readonly ok: false;
    readonly code: 'invalid' | 'scope' | 'stale' | 'limit';
};
/**
 * 预检范围。`index` 与 `ledger` 应是原解析器成功后的可信对象；本线不读
 * `ledger` 内容、`storyState`、人物所知或关系记录，只校验自身用到的字段。
 */
export interface WorldScope {
    readonly index: ProjectIndex;
    readonly ledger: PlotlineLedger | null;
    readonly branchId: string;
    readonly chapterId: string;
    readonly throughOrder: number;
}
/**
 * 旧章改写影响预检（D 物件与承诺线）：同步、只读、纯函数。
 * 输入结构非法或范围不符时只返回固定错误码，不抛异常、不回显输入内容。
 */
export declare function collectWorldTouches(scope: unknown): WorldTouchesResult;
