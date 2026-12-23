/**
 * 并行 12｜V 回看清单投影（只读、同步、纯函数）。
 *
 * 输入精确 `{result,throughOrder,editLine}`，其中 result 是 11 `previewRevisionImpact`
 * 的实际预检返回。先把完整结果逐项核完（枚举、行号、laterOrders、条数、台账与截止
 * 范围），再把“前后同一行的 unique_again”折叠进 sameLineCount，其余项按旧序保留。
 * reviewOrders 只由保留项的 laterOrders 求去重升序并集。
 *
 * 边界：
 * - 不读文件、不联网、不触发访问器、不改写输入；返回的对象与数组都是新引用。
 * - 11 的精确两键失败原样返回新对象；动态消息、未知码、坏结构一律 invalid。
 * - items > 256、单项 laterOrders > 64、合计 > 1024 或折叠前计数越界一律 limit，不截取。
 * - 只折叠同线 unique_again，不合并同句的多个正式用途，不排序 items，不输出 at。
 */
/** 对外固定失败码（V 自己只产生 invalid 与 limit，其余来自 11 的精确透传）。 */
type FailureCode = 'invalid' | 'scope' | 'stale' | 'read' | 'limit';
/** 固定类别枚举，与共用契约一致。 */
type RevisionKind = 'acquired' | 'knowledge_update' | 'attitude' | 'awareness_update' | 'cause_link' | 'holder' | 'holding_state' | 'promise_start' | 'promise_update' | 'checkpoint';
/** 固定状态枚举，与共用契约一致。 */
type RevisionState = 'unique_again' | 'removed' | 'repeated' | 'prior_unverified' | 'linked';
/** 统一失败只有两键。 */
interface RevisionFailure {
    readonly ok: false;
    readonly code: FailureCode;
}
/** 对外显示的一项：精确五键，不含 at。 */
interface RevisionReportItem {
    readonly kind: RevisionKind;
    readonly state: RevisionState;
    readonly beforeLine: number | null;
    readonly afterLine: number | null;
    readonly laterOrders: readonly number[];
}
/** V 的成功报告：精确九键。 */
interface RevisionReportSuccess {
    readonly ok: true;
    readonly order: number;
    readonly throughOrder: number;
    readonly editLine: number;
    readonly changed: boolean;
    readonly ledger: 'absent' | 'present';
    readonly sameLineCount: number;
    readonly items: readonly RevisionReportItem[];
    readonly reviewOrders: readonly number[];
}
type RevisionReportResult = RevisionReportSuccess | RevisionFailure;
/**
 * V 回看清单投影：同步纯函数，不读文件、不联网、不触发访问器、不改写输入。
 * @param input 精确 `{result,throughOrder,editLine}`。
 * @returns 成功 `{ok:true,order,throughOrder,editLine,changed,ledger,sameLineCount,items,reviewOrders}`；
 *   失败统一 `{ok:false,code}`。11 的五种固定失败码原样透传，V 自身只产生 invalid 与 limit。
 */
export declare function projectRevisionReport(input: unknown): RevisionReportResult;
export {};
