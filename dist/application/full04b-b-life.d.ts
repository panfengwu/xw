/**
 * 全线 04B B 线：全书主角与场内名单分离，本人生活按持有人身份与截止日投影。
 *
 * 纯应用层：不读文件、不联网、不感知宿主，也不调用任何模型或演员。
 *
 * `buildFull04bCast` 的取舍（与主控锁定的接口约定一致）：
 * - 只按 `holder` 身份归并，绝不按 `text` 字面相同归并：同一句落在两个人名下，仍是各自独立的条目；
 * - 只纳入 `at <= throughDay` 的条目；更晚的条目只计入 `withheld` 的条数，不带任何内容；
 * - 主角可以在本场 `people` 内，也可以不在（新准备路径）。主角的线索只进 `threads[bookProtagonist]`，
 *   绝不混入任何在场人的 `life`；主角缺席时不会为它造一个名单成员或“替身”；
 * - 只为本场 `people` 逐人生成 `people[].life`（顺序同输入 people），每条去掉 `holder` 与 `at` 两键，
 *   其余字段原样保留，可直接交给 `validateEntryBrief` 做严格校验（本模块先按同一入口把本场可见条目
 *   完整校验一遍，含缺席主角的 thread 条目）；
 * - 未选入的条目绝不补写：不替人补动机，不要求每次重复旧愿，不评成长、不贴标签、不下“变了/没变”的结论；
 * - 返回全新对象，不修改入参（深层冻结的输入也能安全通过）。
 *
 * 补充决定（契约未细定，写在这里供主控与复验者核对）：
 * - 顶层未知键忽略（便于主控直接传入口片段），不进入任何输出；
 * - 同一持有人 `people[].life` 内保留输入顺序（稳定分组）；`threads` 按 `at` 升序、同 `at` 保输入顺序；
 * - `threads` 只给本场有可见记录（至少一条 `at <= throughDay`）的持有人建键；
 *   在场人按 people 顺序，主角若不在场则排在最后；
 * - `withheld` 只列条数大于 0 的持有人，顺序与 `threads` 的持有人顺序一致（只有 holder/count 两键）；
 * - 上限：名单 1..8（沿用 ENTRY_LIMITS.people），姓名 ≤80，text/quote ≤4000（沿用入口上限），
 *   每位持有人在本场的可见条目 ≤64（沿用 ENTRY_LIMITS.lifePerPerson），整份 life 输入 ≤2048 条；
 *   截止日之后的条目不计入每人的 64 条上限，但计入整份 2048 条上限；
 * - 所有 life 条目先做基本形状预检（holder/at/kind/text/basis/quote 及与入口一致的互斥口径）；
 *   纳入本场的条目再经 `validateEntryBrief` 完整严格校验（含 saying / obligation 载荷、跨类夹带等）。
 *   截止日之后被挡住的条目只做基本预检，不进入本场视图。
 *
 * `summarizeFull04bThread` 只把该持有人已有的线索按 `at` 升序中性排成 `{at, kind, text}`：
 * 不添加依据之外的推断，不输出成长/标签/结论，也不改入参；未知持有人或坏形状回空数组。
 */
import type { Full04bCastPlan, Full04bResult } from '../domain/full04b-core-contract.js';
/** B 线使用的有限上限；除 lifeTotal 外均沿用既有入场入口的上限。 */
export declare const FULL04B_CAST_LIMITS: {
    readonly name: 80;
    readonly people: 8;
    readonly text: 4000;
    readonly quote: 4000;
    readonly lifePerHolder: 64;
    /** 整份 life 输入数组的硬上限（含截止日之后被挡住的条目）。 */
    readonly lifeTotal: 2048;
};
/**
 * 校验收束并生成 `Full04bCastPlan`。失败只回安全的中文短句，不回显正文、姓名或路径。
 * 不修改入参；成功返回全新对象/数组。
 */
export declare function buildFull04bCast(input: unknown): Full04bResult<Full04bCastPlan>;
/**
 * 中性列出某位持有人已有的线索：只按 `at` 升序（同 `at` 保原顺序）给 `{at, kind, text}`，
 * 不评成长、不贴标签、不给“变化/没变”的结论，也不补写任何没有提供的条目。
 * 未知持有人或坏形状回空数组；返回新数组/新对象，改它不会动到传入的 plan。
 */
export declare function summarizeFull04bThread(state: Full04bCastPlan, holder: string): readonly {
    readonly at: number;
    readonly kind: string;
    readonly text: string;
}[];
