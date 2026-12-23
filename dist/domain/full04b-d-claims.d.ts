/**
 * 全线 04B · D 线：主张（claims）集合的纯比较。
 *
 * 契约（主控锁定）：
 * - 同 key（去空白标点归一）+ 同时点且 value 不同 → `conflict`（不默选）。
 * - 同 key 不同时点 → 保留全部；较早时点进 `olderClaims`，最新时点进 `claims`；
 *   每个 key 各自取自己的最新时点（不同 key 的 at 互不影响）。
 * - `at` 是字符串，这里只对“可数”的时点做数值排序：
 *   十进制日（"108000"）、"第108000日"、"108000日"、"day:108000"、"YYYYMMDD"（含带分隔的日期）、
 *   "M月D日/号"、"初N"、"第N日"（中文数字）等。同一时点的等价写法（"108000" 与 "第108000日"）
 *   视为同一时点；同 key 下无法判定先后的 at → `conflict`（不默选，请用数字日或可数日期）。
 * - 完全相同的 (key, value, at, origin, quote) 去重保留首条；同一时点同值不同 origin 的会都保留。
 * - 本函数**不核 quote**（由 `deriveFull04bConsequences` 或调用方按来源核）；纯集合比较、不改入参。
 */
import type { Full04bCode, Full04bResult } from './full04b-core-contract.js';
export declare const FULL04B_CLAIM_ORIGINS: readonly ["material", "selected", "consequence"];
export type Full04bClaimOrigin = (typeof FULL04B_CLAIM_ORIGINS)[number];
/** 公开可见的一条主张（不含 quote；quote 只供来源核对，不进公开视图）。 */
export interface Full04bClaimView {
    readonly key: string;
    readonly value: string;
    readonly at: string;
    readonly origin: string;
}
export interface Full04bClaimSetView {
    readonly claims: readonly Full04bClaimView[];
    readonly olderClaims: readonly Full04bClaimView[];
}
/** 带 quote 与输入序号的内部记录：derive 用它核对引文。 */
export interface Full04bClaimRecord extends Full04bClaimView {
    readonly quote?: string;
    /** 输入数组里的 0 基序号（错误说明只报 1 基序号）。 */
    readonly index: number;
    readonly normKey: string;
}
export interface Full04bClaimAnalysis {
    readonly claims: readonly Full04bClaimRecord[];
    readonly olderClaims: readonly Full04bClaimRecord[];
}
export type Full04bClaimAtCmp = 'same' | 'less' | 'greater' | 'unknown';
/**
 * 比较两个 at：同归一或同序数 → 'same'；都可数且不等 → less/greater；否则 'unknown'。
 * 注意：'same' 包含“同一时点的不同写法”（如 "108000" 与 "第108000日"）。
 */
export declare function compareFull04bClaimAt(left: string, right: string): Full04bClaimAtCmp;
/**
 * 纯集合比较：校验 claims 形状/上限，按 key 分组做同名同时点冲突检测与较早/较新分流。
 * 不核 quote；不改入参。`claims === undefined` 视为空集合（derive 的缺省）。
 */
export declare function analyzeFull04bClaimSet(claims: unknown): Full04bClaimAnalysis;
/** 公开视图：只留 {key,value,at,origin}（quote 只供核对，不外露）。 */
export declare function full04bClaimSetPublic(analysis: Full04bClaimAnalysis): Full04bClaimSetView;
/**
 * 公开导出（由 application/full04b-d-consequences.ts 再导出）：
 * 只做集合比较；quote 若给由调用方负责核（derive 里会核）。
 */
export declare function validateFull04bClaimSet(claims: unknown): Full04bResult<Full04bClaimSetView>;
/** 供测试/调用方判断：某条 claims 输入错误码常量以外的稳定说明用。 */
export declare function full04bClaimFailureCode(error: unknown): Full04bCode;
