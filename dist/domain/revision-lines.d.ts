/**
 * L｜长篇只列有明确接点的线（并行 11，旧章改写前预检）。
 *
 * 只读、同步、纯函数：接收 A 构造的同一份 scope（作品索引、情节线台账、目标支线/章、
 * 截止章序），列出在目标章有显式接点的情节线。每条线只回 `at`（`ledger.lines` 原下标）
 * 与目标之后、截止之内的同支接点章序 `laterOrders`；A 用 `at` 回查该线与目标接点的
 * basis。本模块不判断依据修订是否过期（交 A 比较），不比较正文，不从标题、同文或搜索
 * 命中推断因果，也不输出任何台账文字。
 *
 * 边界：
 * - scope 必为普通或空原型对象，恰有五个自有数据字段；index/ledger 是原解析器成功后的
 *   可信结果，只校验本模块实际用到的字段、编号与稠密数组，不重跑整份 schema。
 * - 先完成结构校验（`invalid`），再核章位范围（`scope`）：支线、目标章、截止章序须在
 *   索引存在且目标不晚于截止；`ledger:null` 是未配置，仍先做这套范围校验再返回空列表。
 * - 非空台账的作品号必须与索引一致（异项目 `scope`）。
 * - 同支接点与目标章序、章号互相校对：声明目标章序却引别章，或引目标章却声明别的章序
 *   （含早于目标或写在上限外的接点），是矛盾 `stale`；一条线同支同章重复也是 `stale`。
 * - 选中有目标章序接点的线；对目标后且截止内的同支接点，章序与章号须在索引中一一对应，
 *   对不上 `stale`。未来或别支的接点不读、不列；但未来同支接点若引用目标章仍是矛盾。
 * - 无直接命中的线，其后续缺章不影响；pending 的 null、[]、有内容都不筛选、不输出。
 * - 每线最多 128 项 Touch、每项最多 64 个不同 laterOrders，超限 `limit`，不静默截取。
 * - 成功只含 `{ok,items}`，items 每项只含 `{kind:'checkpoint',at,laterOrders}`；失败只含
 *   `{ok:false,code}`。不抛原生异常、不改输入、不缓存、不共享可变数组。
 */
import type { PlotlineLedger } from './plotline-ledger.js';
import type { ProjectIndex } from './project.js';
/** 本线唯一允许的输出种类。 */
export type LineTouchKind = 'checkpoint';
/** 一项待回看的显式接点：`at` 是所属线在 `ledger.lines` 中的原下标。 */
export interface LineTouch {
    readonly kind: LineTouchKind;
    readonly at: number;
    /** 同支、目标章之后且不晚于截止的登记章序：去重、升序、不含目标章。 */
    readonly laterOrders: readonly number[];
}
/** 失败码：结构非法、范围不成立、台账与目标矛盾，或超出输出上限。 */
export type LineTouchFailureCode = 'invalid' | 'scope' | 'stale' | 'limit';
/** 成功严格白名单；失败只有 ok/code，不带原因、路径、编号或异常信息。 */
export type LineTouchResult = {
    readonly ok: true;
    readonly items: readonly LineTouch[];
} | {
    readonly ok: false;
    readonly code: LineTouchFailureCode;
};
/** A 传入的只读 scope 的声明形状；运行时仍按未知输入逐项校验。 */
export interface LineTouchScope {
    readonly index: ProjectIndex;
    readonly ledger: PlotlineLedger | null;
    readonly branchId: string;
    readonly chapterId: string;
    readonly throughOrder: number;
}
/** 与共用契约同名的类型别名，便于调用方直接引用。 */
export type Scope = LineTouchScope;
export type Touch = LineTouch;
export type Result = LineTouchResult;
/**
 * 列出改旧章时哪些显式情节线需要回看（只读、同步、纯函数、不改输入）。
 *
 * scope 的五个自有数据字段为 `index`、`ledger`、`branchId`、`chapterId`、`throughOrder`。
 * 成功只返回 `{ok:true, items}`；失败只返回 `{ok:false, code}`，码为
 * `invalid`、`scope`、`stale` 或 `limit`。`items` 按 `ledger.lines` 原序，一条线一项，
 * 不含标题、线 id、章号、引文、进度、待办或任何正文，也不证明后文已被写坏。
 *
 * @param scope 未知形状的只读输入（不会被改写）。
 * @returns 成功 `{ok:true, items:[{kind:'checkpoint', at, laterOrders}]}`；失败 `{ok:false, code}`。
 */
export declare function collectLineTouches(scope: unknown): LineTouchResult;
