/**
 * 0.2.38–0.2.39：本版实说与实听的最小持久化形状、解析与版本读取。
 *
 * 只保存最终版本认可的最小说听和必要状态；不保存私念、完整请求、位置、
 * 动作、未说尾句或被排除的听闻。0.2.39 仅增加可选逐项身份/关系：主关系项
 * 仍在 utterances 内，其他项在 items 内，取消/未定项不得携带说听内容。
 * 待核数据在冻结稿里，只有同版 pass 且 stage 试读成功后，才复制成带
 * versionId 的版本记录。
 */
import type { WorkRecord } from './continuation.js';
export type StageTrialSpeechRelation = 'keep' | 'speech_only' | 'not_kept' | 'undecided';
export type StageTrialSpeechHeardChannel = 'heard' | 'half_heard';
export type StageTrialSpeechHeardState = 'complete' | 'partial' | 'undecided' | 'none' | 'not_retained';
export interface StageTrialSpeechHeard {
    readonly holder: string;
    readonly fragment: string;
    readonly channel: StageTrialSpeechHeardChannel;
    readonly recognizedFrom?: string;
}
export interface StageTrialSpeechUtterance {
    readonly speaker: string;
    readonly text: string;
    readonly heard: readonly StageTrialSpeechHeard[];
    readonly heardState: StageTrialSpeechHeardState;
    /** 仅 0.2.39 逐人取舍记录的主关系项使用；旧记录没有。 */
    readonly utteranceRef?: string;
}
export interface StageTrialSpeechItem {
    readonly utteranceRef: string;
    readonly speaker: string;
    readonly relation: StageTrialSpeechRelation;
    /** 保留实说/实听时出现；取消或未定不得携带。 */
    readonly utterance?: StageTrialSpeechUtterance;
}
export interface StageTrialSpeechEntry {
    readonly relation: StageTrialSpeechRelation;
    readonly utterances: readonly StageTrialSpeechUtterance[];
    /** 0.2.39 逐人取舍：同组/拍次与默认关系；旧记录没有。 */
    readonly groupRef?: string;
    readonly beat?: number;
    readonly defaultRelation?: StageTrialSpeechRelation;
    /** 主关系之外的逐项取舍；主关系项在 utterances 内，全部身份恰好出现一次。 */
    readonly items?: readonly StageTrialSpeechItem[];
}
/** 冻结稿上的待核资料；试读成功前不是有效版本记录。 */
export interface StageTrialSpeechDraft {
    readonly version: 1;
    readonly entries: readonly StageTrialSpeechEntry[];
}
/** 与试读回执一起提交的版本记录；versionId 必须对得上 trialSource。 */
export interface StageTrialSpeechVersionRecord extends StageTrialSpeechDraft {
    readonly versionId: string;
}
export interface StageTrialSpeechRead {
    readonly versionId: string;
    readonly status: 'recorded' | 'undecided' | 'cancelled' | 'missing';
    readonly partial: boolean;
    readonly entries: readonly StageTrialSpeechEntry[];
    readonly reason?: 'not_recorded' | 'invalid_metadata';
}
export declare function parseStageTrialSpeechDraft(raw: unknown): StageTrialSpeechDraft | undefined;
export declare function parseStageTrialSpeechVersionRecord(raw: unknown): StageTrialSpeechVersionRecord | undefined;
/** 只给本人看的一句实说；不带项号、来源身份或别人的听闻。 */
export interface StageTrialActorSaid {
    readonly text: string;
}
/** 只给本人看的实际听闻；认出来源时才带 recognizedFrom，半句仍保留半句频道。 */
export interface StageTrialActorHeard {
    readonly channel: StageTrialSpeechHeardChannel;
    readonly fragment: string;
    readonly recognizedFrom?: string;
}
/** 从一份已复核的版本说听中展开某个人的本人实说和实听。 */
export interface StageTrialActorSpeechMaterial {
    readonly said: readonly StageTrialActorSaid[];
    readonly heard: readonly StageTrialActorHeard[];
}
/**
 * 按人展开主项与 items，保留重复发生，不按文字合并，不补后台 speaker。
 * 只有最终 keep / speech_only 的本人发言，和最终 keep 的本人 heard 进入材料。
 */
export declare function stageTrialActorSpeechMaterial(read: StageTrialSpeechRead, actor: string): StageTrialActorSpeechMaterial;
/**
 * 041 按人提取的边界核对：同一条发言的 heard 里，同一个 holder 只能出现一次。
 * 只按单条 utterance 计数，不做全文去重，也不改旧解析/转送入口。
 */
export declare function stageTrialActorSpeechHasDuplicateHolder(read: StageTrialSpeechRead, actor: string): boolean;
/**
 * 只从持久化工作记录读取精确版本，不读内存、当前全局 handoff 或“最新”文件。
 * 必须重核任务、作品/支线/前章、目标卡、同任务唯一冻结稿/审核、正文实际哈希、
 * 审核通过与待核/版本记录一致。异常一律不交出正记录。
 */
export declare function readStageTrialSpeechFromWork(work: WorkRecord, versionId: string): StageTrialSpeechRead;
