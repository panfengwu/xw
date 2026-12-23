/**
 * 0.2.45：同场下一拍动作交接回执的组合。
 *
 * 只在 stage 试读成功 next 后调用：先由 D 核两拍身份，B 罗列上一拍已选动作与本次可见转送，
 * C 再逐项核对本次实际请求。只输出编号与有限枚举，不回显原文、人物、候选 ID 或请求材料。
 * 本模块只读本次作用域的快照，不读文件、不调模型、不重建演员请求，也不写任何正式记录。
 */
import type { ActorPerception } from '../domain/actor-context.js';
import type { ActorBeat, StageScene } from '../domain/actor-stage.js';
import type { StageSpeechRequestFact } from './stage-speech.js';
/** 来源核验或实收核验的有限结果；没有足够凭据一律 unknown，不等于没有看见。 */
export type ActionReceiptCheck = 'verified' | 'unknown';
/** 一条动作对应的一次本拍可见转送；viewIndex 是本次 views 原序下标。 */
export interface StageActionReceiptSaw {
    readonly viewIndex: number;
    readonly receipt: ActionReceiptCheck;
}
/** 上一拍最终选用里的一个动作及其本次实收。 */
export interface StageActionReceiptItem {
    /** 在上一拍最后一次成功 select 返回的 selected 原序，0 起。 */
    readonly selectedIndex: number;
    readonly form: 'act' | 'with_speech';
    readonly origin: ActionReceiptCheck;
    readonly saw: readonly StageActionReceiptSaw[];
}
/** 只核对试演里发出的材料与本次实际请求，不证明动作完成、人物感受或世界后果。 */
export interface StageActionReceipt {
    readonly scope: 'stage_next_only';
    readonly fromBeat: number;
    readonly toBeat: number;
    /** 原场景未决备注条数；不按文本去重，0 不等于现场已解决。 */
    readonly unresolvedCount: number;
    readonly items: readonly StageActionReceiptItem[];
}
/** 组合输入：before/beat 是上一拍，after 是本次 next 已推进的场景，views/current 只来自本次。 */
export interface StageActionReceiptInput {
    readonly before: StageScene;
    readonly beat: ActorBeat;
    readonly after: StageScene;
    readonly prior: readonly StageSpeechRequestFact[];
    readonly views: readonly ActorPerception[];
    readonly current: readonly StageSpeechRequestFact[];
}
/**
 * 组合本次动作交接回执。
 * 任何身份、来源、收件或结构不自洽都只返回 undefined（调用方省略新增字段），不抛异常。
 */
export declare function buildStageActionReceipt(input: StageActionReceiptInput): StageActionReceipt | undefined;
