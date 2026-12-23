/**
 * R｜旧章改写预检：关系变化与“知道这件事”的后续章位（并行 11）。
 *
 * 只读、同步、纯函数层：给定显式作品支线、拟改的原章与截止章序，从
 * `index.relationshipRecords` 里列出该章明确依据的关系事件，以及关系独有的
 * 原因链接（`cause_link`），供主控回查与回包。本模块不改正文，不判断改稿
 * 是否已经写坏后文，也不证明后文已经复核通过。
 *
 * 边界：
 * - 只读 `index.relationshipRecords`；故事记录、知识记录、情节线台账与正文
 *   一律不读。记录必须在同一显式支线；缺支线或异支不借，两个方向也不互认。
 * - 目标章每条明确依据（basis.chapterId 就是目标章）一项：无 previousRecordId
 *   是 `attitude`，有则是 `awareness_update`；标签只表示登记阶段，不判目标
 *   是否知道原因，也不按 knownByTarget 过滤。
 * - 关系身份只认同支同 relationshipId。截止内初次记录（无 previousRecordId）是方向
 *   holder→target 与 aspect 的基准；没有无 previousRecordId 的记录时取该支该号
 *   截止内最先出现的记录为基准。同支该号、依据章序不晚于截止的记录（含目标章之前、
 *   目标章本身与目标后）只要任一与基准不符，整线 `stale`；截止后记录不参与
 *   一致性判断。
 * - `laterOrders` 只收同支同 relationshipId 在目标章之后、截止及之前的依据章序，
 *   去重升序，不含目标章；不看数组先后、文本与时间。
 * - 间接 `cause_link`：该关系没有任何目标章直接事件，且无 previousRecordId 的
 *   初次记录 causeChapterId 明确等于目标章、其依据章序在 (目标.order, throughOrder]
 *   时，才在初次记录位置发一项；追加记录继承 causeChapterId 不重复，有直接事件
 *   时完全省略，早于目标章或晚于截止的初次记录不命中。
 * - 依据章缺失、索引找不到或指向别支：只要该关系有目标章直接命中或符合间接
 *   候选，整线 `stale`，不能把无法定位的记录当成“范围外”。无命中且非候选的
 *   关系不受其缺章影响。
 * - 结构问题（scope 形状、编号、章序、index 数组稠密性、本线所用记录字段）整份
 *   `invalid`；支线/目标章/截止章范围不符 `scope`；每线最多 128 项、每项最多
 *   64 个不同 laterOrders，超限 `limit`。成功项严格只有 kind/at/laterOrders；
 *   失败只有 ok/code，不回显原因、引文、人物、关系号或任何正文。
 */
import type { PlotlineLedger } from './plotline-ledger.js';
import type { ProjectIndex } from './project.js';
/** 一条关系命中的类别：初次态度、后来获知，或关系独有的原因链接。 */
export type RelationTouchKind = 'attitude' | 'awareness_update' | 'cause_link';
/** 对外的一项命中；at 为该记录在 relationshipRecords 中的原下标。 */
export interface RelationTouch {
    readonly kind: RelationTouchKind;
    readonly at: number;
    readonly laterOrders: readonly number[];
}
/** 失败码：结构非法、范围不符、依据/身份悬空或冲突、超限。 */
export type RelationFailureCode = 'invalid' | 'scope' | 'stale' | 'limit';
/** 成功只给 items；失败只给固定 code，不带诊断或原数据。 */
export type RelationResult = {
    readonly ok: true;
    readonly items: readonly RelationTouch[];
} | {
    readonly ok: false;
    readonly code: RelationFailureCode;
};
/** 主控内部构造的只读调用范围；五个字段必有。 */
export type Scope = {
    readonly index: ProjectIndex;
    readonly ledger: PlotlineLedger | null;
    readonly branchId: string;
    readonly chapterId: string;
    readonly throughOrder: number;
};
/** 与共用契约同名的类型别名。 */
export type Touch = RelationTouch;
export type Result = RelationResult;
/**
 * 列出改写目标旧章时值得回看的关系事件与原因链接（只读、同步、纯函数）。
 *
 * @param scope 主控内部构造的范围；普通或空原型对象，恰含 index、ledger、
 *   branchId、chapterId、throughOrder。输入不会被修改，结果不共享可变数组。
 * @returns 成功 `{ok:true, items:[{kind,at,laterOrders}]}`（按原关系表下标升序）；
 *   失败只有 `{ok:false, code:'invalid'|'scope'|'stale'|'limit'}`。
 */
export declare function collectRelationTouches(scope: unknown): RelationResult;
