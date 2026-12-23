/**
 * R｜人物离场后：关系方向的可回看依据（并行 13）。
 *
 * 只读、同步、纯函数层：给定显式作品支线、截止章序、本人名与一个
 * relationshipId，从 `index.relationshipRecords` 里追出这条单方向关系的
 * 完整链，返回链成员在原关系事件表中的 0 起下标、起点的关系维度与末项的
 * “目标人物是否知道这一次变化”。
 *
 * 边界：
 * - 输入是普通或空原型对象，恰含 index、branchId、throughOrder、actor、
 *   relationshipId 五个自有可枚举数据键；不调用访问器、不修改输入、任何异常
 *   都归为 invalid。index 是真实 parseProjectIndex 的产物，只读本线所需的
 *   支线、章节与关系记录字段。
 * - 先核支线与截止章存在，再只筛 kind=relationship、branchId 精确等于请求
 *   支线、relationshipId 精确等于请求号的行。不按 holder 预筛、不拿 recordId
 *   替代业务号、不补没有 branchId 的旧行；不同支线、不同业务号互不拼接。
 * - 候选行按 basis.chapterId 找章：章存在且属该支线、章序在截止之后的行先
 *   排除；其余进入范围。范围内无行是 scope；范围内的章缺失、错支或
 *   basis.revisionId 与当时章修订不一致是 stale。
 * - 范围内 recordId 不得重复，previousRecordId 必须把它们串成唯一完整单链：
 *   恰有一个无 previous 的起点；缺前驱、跨号或跨支借前驱、自环、分叉、多起点、
 *   孤环、未连通都 stale；沿链章序不得倒退，同章多次更新允许；范围内行数
 *   超过 32 是 limit，不截断。
 * - 链成员 holder、target、aspect 必须各自稳定（变更 stale）；链校验完成后
 *   只认 holder 为本人（holder !== actor 是 scope），target 不是反方向 holder。
 * - 成功只返回 {ok:true, chain, aspect, knownByTarget}：chain 是起点到末项在
 *   原 relationshipRecords 中的下标，aspect 取起点，knownByTarget 取末项
 *   （yes/no/unknown）。不返回 target、change、cause、targetKnown、
 *   targetPerception 等任何别的内容；失败只有 {ok:false, code}。
 */
import type { ProjectIndex } from './project.js';
/** 关系维度；与旧 relationships 层的枚举一致。 */
export type ReturnRelationAspect = 'trust' | 'respect' | 'affection' | 'fear' | 'resentment' | 'obligation' | 'other';
/** 目标人物是否知道这一次变化；只看末项登记的值。 */
export type ReturnRelationTargetKnowledge = 'yes' | 'no' | 'unknown';
/** 失败码：格式错、范围不符、依据或链矛盾、超上限。 */
export type ReturnRelationFailureCode = 'invalid' | 'scope' | 'stale' | 'limit';
/** 单线输入形状（调用方以 unknown 传入；这里只用于说明与类型提示）。 */
export interface ReturnRelationInput {
    readonly index: ProjectIndex;
    readonly branchId: string;
    readonly throughOrder: number;
    readonly actor: string;
    readonly relationshipId: string;
}
/** 成功结果；键必须精确。 */
export interface ReturnRelationSuccess {
    readonly ok: true;
    /** 起点到末项在原 index.relationshipRecords 中的 0 起下标。 */
    readonly chain: readonly number[];
    /** 起点的关系维度。 */
    readonly aspect: ReturnRelationAspect;
    /** 末项的“目标是否知道这一次变化”。 */
    readonly knownByTarget: ReturnRelationTargetKnowledge;
}
/** 失败结果；只带固定失败码，不带诊断、原名或数据。 */
export interface ReturnRelationFailure {
    readonly ok: false;
    readonly code: ReturnRelationFailureCode;
}
/** 对外结果。 */
export type ReturnRelationResult = ReturnRelationSuccess | ReturnRelationFailure;
/**
 * 追溯一个人对另一个人的一条单方向关系链（只读、同步、纯函数）。
 *
 * @param input 普通或空原型对象，恰含 index、branchId、throughOrder、actor、
 *   relationshipId 五个自有可枚举数据键；index 须是真实 parseProjectIndex 产物。
 *   不修改输入，不调用访问器，不抛出异常。
 * @returns 成功 `{ok:true, chain, aspect, knownByTarget}`：chain 为起点到末项在
 *   index.relationshipRecords 中的 0 起下标，aspect 取起点，knownByTarget 取末项；
 *   失败只有 `{ok:false, code:'invalid'|'scope'|'stale'|'limit'}`。
 */
export declare function traceReturnRelation(input: unknown): ReturnRelationResult;
