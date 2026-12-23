/**
 * 指定旧任务的幕后场记只读交接。
 *
 * 只认作者手放的 `.writing/work/stage-handoff.json`；插件不创建、不改写它。
 * 交接只选旧沙盘里已经发生、确实听见、对本人可见的原文片段；主笔只拿上场事实，
 * 演员只拿自己听见过的 `priorHeard`。这里不读作品正文、工作记录或其它旧稿。
 */
import type { WorldSandbox } from './world-sandbox.js';
export declare const STAGE_HANDOFF_PATH = ".writing/work/stage-handoff.json";
export declare const STAGE_HANDOFF_NOTE = "\u4F5C\u8005\u6307\u5B9A\u7684\u65E7\u4EFB\u52A1\u53EA\u8BFB\u4EA4\u63A5\uFF1A\u4EE5\u4E0B\u53EA\u662F\u4E0A\u573A\u4E8B\u5B9E\u3001\u65F6\u95F4\u548C\u8C01\u542C\u8FC7\u4EC0\u4E48\uFF0C\u53EA\u4F5C\u4E0A\u573A\u4F9D\u636E\uFF1B\u4E0D\u662F\u672C\u573A\u521A\u53D1\u751F\u6216\u521A\u542C\u89C1\u7684\u4E8B\u3002\u4EBA\u7269\u65E7\u95FB\u4F1A\u7531\u7A0B\u5E8F\u81EA\u52A8\u6295\u7ED9\u672C\u4EBA\uFF0Cposition \u53EA\u9700\u4EA4\u4EE3\u773C\u4E0B\uFF0C\u4E0D\u8981\u5728 position/perceptions \u91CD\u6295\u3002\u4E0D\u8981\u628A\u5B83\u4EEC\u786C\u5199\u6210\u7EBF\u7D22\uFF0C\u4E5F\u4E0D\u8981\u518D\u585E\u6210\u672C\u573A\u542C\u95FB\u3002";
/** v1 的完整听闻保持原格式；v2 显式区分有来源整句与未辨声源的片段。 */
type HearingSource = {
    readonly from: string;
    readonly channel?: never;
} | {
    readonly channel: 'half_heard';
    readonly from?: never;
};
export type StageHandoffEntry = {
    readonly eventId: string;
    readonly holder: string;
} & ({
    readonly channel?: 'heard';
    readonly from: string;
} | {
    readonly channel: 'half_heard';
    readonly from?: never;
});
/** v3 只按旧事件和发言 ID 选择本人原话，不能携带说者、正文或限制开关。 */
export interface StageHandoffSaidSelector {
    readonly eventId: string;
    readonly speechId: string;
}
export interface StageHandoffFile {
    readonly version: 1 | 2 | 3;
    readonly projectId: string;
    readonly branchId: string;
    readonly chapterId: string;
    readonly revisionId: string;
    readonly sourceContinuationId: string;
    readonly worldSha256: string;
    readonly entries: readonly StageHandoffEntry[];
    readonly said?: readonly StageHandoffSaidSelector[];
}
/** 当前任务工作记录里只存选择绑定；不存旧内容，也不改交接文件。 */
export interface StageHandoffStamp {
    readonly handoffSha256: string;
    readonly sourceContinuationId: string;
    readonly worldSha256: string;
}
export type StageHandoffHeard = HearingSource & {
    readonly timing: string;
    readonly fragment: string;
};
export declare function stageHandoffUnseenParts(heard: StageHandoffHeard): readonly string[];
export type StageHandoffFactHeard = HearingSource & {
    readonly holder: string;
    readonly fragment: string;
};
export interface StageHandoffFact {
    readonly title: string;
    readonly summary: string;
    readonly timing: string;
    readonly heard: readonly StageHandoffFactHeard[];
}
/** 解析出的旧任务发言选择；只在程序内用于限制核对，不直接整对象交给演员。 */
export interface StageHandoffSaidFact {
    readonly eventId: string;
    readonly speechId: string;
    readonly speaker: string;
    readonly timing: string;
    readonly text: string;
}
export interface StageHandoffResolved {
    readonly facts: readonly StageHandoffFact[];
    readonly priorHeard: ReadonlyMap<string, readonly StageHandoffHeard[]>;
    readonly said?: readonly StageHandoffSaidFact[];
}
export interface StageHandoffFailure {
    readonly ok: false;
    readonly code: string;
    readonly message: string;
    readonly [key: string]: unknown;
}
export interface StageHandoffTarget {
    readonly projectId: string;
    readonly branchId: string;
    readonly chapterId: string;
    readonly revisionId: string;
    readonly continuationId?: string;
}
/** 最终演员材料复核：按实际可交付的本人发言 ID 与 heard 片段检查时点。 */
export declare function stageSpeechTimingContentLeaks(event: WorldSandbox['events'][number], authorizedSpeechIds: ReadonlySet<string>, authorizedFragments: readonly string[]): boolean;
/**
 * 严格解析交接文件。多字段、少字段、错类型、重复事件/人物、坏哈希都不猜。
 */
export declare function parseStageHandoff(raw: unknown): {
    readonly ok: true;
    readonly handoff: StageHandoffFile;
} | StageHandoffFailure;
/** 严格解析工作记录里的选择绑定；没有交接的任务不应有它。 */
export declare function parseStageHandoffStamp(raw: unknown): {
    readonly ok: true;
    readonly stamp: StageHandoffStamp;
} | StageHandoffFailure;
/** 同作品、同支线、同章、同版本；来源不能是当前任务自己。 */
export declare function validateStageHandoffTarget(handoff: StageHandoffFile, target: StageHandoffTarget): {
    readonly ok: true;
} | StageHandoffFailure;
/**
 * 把交接条目裁成逐人旧闻和主笔极简上场事实。
 * @param handoff 已解析的交接选择。
 * @param sandbox 已校验哈希的旧沙盘。
 */
export declare function resolveStageHandoff(handoff: StageHandoffFile, sandbox: WorldSandbox): {
    readonly ok: true;
    readonly resolved: StageHandoffResolved;
} | StageHandoffFailure;
export {};
