/**
 * 全线 04B · D 线：已选稿的选择与后果（宿主当前已选章 → 本场可用的有效变更/打算/判断与主张）。
 *
 * 公开导出（主控锁定）：
 *   - deriveFull04bConsequences(input, hash): 校验宿主当前已选章快照、逐条后果与主张，产出本场备料。
 *   - validateFull04bClaimSet(claims): 纯主张集合比较（同称同时点冲突、较早归 olderClaims）。
 *
 * 边界（来自接口约定）：
 *   - 后果的 quote 必须在宿主当前 selected 原文（source 缺省/selected）或 materialText（source=material）
 *     逐字命中；未选候选稿、演员回包、读者解读不在 selected.text → 自然进不来。
 *   - 机器只验：来源、holder 身份、明示类别（status↔kind）、版本（revision === sha256(text)）、
 *     逐字引文、重复与上限。引文出现不证明据此概括/关系/结论成立。
 *   - 输出 `changes`=effective、`plans`=plan、`judgments`=judgment；judgment 绝不进 changes，plan 不写成已做。
 *   - 输出 `life` 与 B 线同形，只带 entry-scene 认可字段，由主控原样并入 B 线台账：
 *       · 普通 fact：`{holder, at: day, kind, text, basis:'fixed', quote}`
 *       · saying：另带 heard/origin/sourceKnown/meaningKnown（belief 可选）
 *       · obligation：另带 debtKind/role/counterparty，且 `status` 映射为 obligationStatus（open/done/claimed）
 *       · unknown：`{holder, at: day, kind:'unknown', text, basis:'unknown'}`（entry-scene 要求 unknown 无 quote）
 *   - `claims`/`olderClaims` 只回 `{key,value,at,origin}`（quote 只供核对，不外露）。
 *   - 不改入参；失败只回机器码与不含原文/引文/人名的中文短说明。
 */
import type { ReadPort } from '../domain/series-contract.js';
import type { Full04bConsequenceView, Full04bResult } from '../domain/full04b-core-contract.js';
import { FULL04B_D_LIMITS } from '../domain/full04b-d-common.js';
import { validateFull04bClaimSet, type Full04bClaimSetView, type Full04bClaimView } from '../domain/full04b-d-claims.js';
export { FULL04B_D_LIMITS, validateFull04bClaimSet };
export type { Full04bClaimSetView, Full04bClaimView };
export declare const FULL04B_D_REVISION_PATTERN: RegExp;
/**
 * 已选稿 → 本场后果。输入必须是对象：
 * `{selected: 精确5键|null, materialText?: string, consequences: 数组, claims: 数组, day: 非负安全整数,
 *   people: string[], bookProtagonist: string}`。
 * 返回纯新对象；不改入参。失败只回机器码与安全短说明（不回显 quote/text/人名）。
 */
export declare function deriveFull04bConsequences(input: unknown, hash: ReadPort['hash']): Full04bResult<Full04bConsequenceView>;
