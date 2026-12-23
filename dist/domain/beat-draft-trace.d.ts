/**
 * B｜人物取舍：候选、显式选用与成稿原句痕迹（并行 07 只读模块，0.2.47 基线）。
 *
 * 纯函数层：不读盘、不读会话、不联网、不缓存、不改输入；只回答主笔侧可以核对的三件事：
 * - 本拍每行是什么状态，是不是本拍真实候选；
 * - 主笔记录里有没有明确选用这个候选（没有记录与记录为空严格分开）；
 * - 候选交出的外显片段（发言/动作）在本稿哪里原样出现。
 *
 * 只做字面定位，不判语义、不推断采纳、回应、因果或人物动机；不把顺序、私念、沉默占位、
 * 失败原因或成文同句当作用以证明“选用/回应/采纳”的证据。
 *
 * 规则：
 * - 版本键 expectedVersionId/versionId 必须逐字相同，否则 {ok:false,code:'version'}；
 * - 场号、拍号、代次任一不符或已撤场，固定 {ok:false,code:'stale'}；
 * - 其余结构、身份冲突、字段类型与越限统一 {ok:false,code:'invalid'}，任何校验都不抛原生异常；
 * - silent 允许无候选，或 047 原生私念附带的同人占位：字面 candidateId:'silent' 可多人复用；
 *   真实 ActorStage 经 recordStageBeat 规范化后的 `${sceneId}:b${beat}:${actor}` 同人占位亦可。
 *   占位不可选；失败、超时、取消、未核、缺料等状态不带候选，也不得转成 silent；
 * - privateNote 永不检索，也不出现在结果里；成功结果严格白名单，不回显原文、人名、编号、路径或异常。
 */
import type { ActorDispatchStatus } from './actor-stage.js';
import type { Spot } from './preview-location.js';
/** 失败码：版本不符、结构无效、拍已过期或被撤场。 */
export type BeatDraftTraceCode = 'version' | 'invalid' | 'stale';
/** 失败结果只有 ok 与 code 两个键。 */
export interface BeatDraftTraceFailure {
    readonly ok: false;
    readonly code: BeatDraftTraceCode;
}
/** 选用证据：非候选一律 na；候选无选用记录为 unknown，有记录则按成员关系 selected/unselected。 */
export type BeatDraftTracePick = 'na' | 'unknown' | 'selected' | 'unselected';
/** 每行只报原序号、状态、选用证据与两类外显片段的字面定位。 */
export interface BeatDraftTraceRow {
    readonly index: number;
    readonly status: ActorDispatchStatus;
    readonly pick: BeatDraftTracePick;
    readonly speech: Spot | null;
    readonly action: Spot | null;
}
export interface BeatDraftTraceSuccess {
    readonly ok: true;
    readonly rows: readonly BeatDraftTraceRow[];
}
export type BeatDraftTraceResult = BeatDraftTraceSuccess | BeatDraftTraceFailure;
/**
 * 核对一拍草稿里的人物候选、明确选用与成稿原句痕迹。
 *
 * @param input 未知输入；只读取本模块规定的字段，不修改、不保留引用。
 * @returns 成功 `{ok:true,rows}`（原序、严格白名单）；失败 `{ok:false,code}`，不抛原生异常。
 */
export declare function traceBeatDraft(input: unknown): BeatDraftTraceResult;
