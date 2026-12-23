/**
 * 0.2.42 绑定试读首拍：整场共用的只读快照、稳定摘要与复核比较。
 *
 * 快照只描述已由 WritingService 复核过的绑定/来源/选中卡/前章/稿审/版本身份，
 * 以及从同一份已核验说听中按人展开的本人材料；不含来源正文、完整请求或后台身份。
 * 0.2.47 起，选中版若确有已核动作记录，快照另带整版动作摘要与逐人非空投影。
 * 摘要只用于同一绑定版本在复核点的稳定比较，不代替对原文件的重新校验。
 */
import type { DraftRecord, FrozenPredecessor, PreviewRecord, ReviewRecord, StageTrialPreviewSource, TrialInflightMark, WorkRecord } from '../domain/continuation.js';
import type { StageTrialActorHeard, StageTrialActorSaid, StageTrialSpeechRead } from '../domain/stage-speech.js';
import type { StageTrialBindRecord } from '../domain/stage-trial-bind.js';
import type { TrialActionsProjection } from '../domain/trial-actions.js';
/** 绑定首拍中一人的不可变材料视图：只说本人实际说过的和实际听到的，以及本人保留的动作与所见。 */
export type StageTrialSceneActorMaterial = {
    readonly actor: string;
    readonly said: readonly StageTrialActorSaid[];
    readonly heard: readonly StageTrialActorHeard[];
    /** 旧版同一条发言里该听者有两份收件记录；只停该人请求，不改整场状态。 */
    readonly duplicateHolder: boolean;
    /**
     * 仅绑定首拍且该人确有动作或所见时出现：本人此前那一版主笔明确保留的本人动作与本人所见。
     * 两桶都空则整个字段省略；无该版本动作记录时也省略，不改变旧材料。
     */
    readonly priorActions?: TrialActionsProjection;
};
/** 一次读出、整场共用、复核时整份重新读取并比较的只读快照。 */
export type StageTrialSceneSnapshot = {
    readonly trialTaskId: string;
    readonly projectDir: string;
    readonly projectId: string;
    readonly branchId: string;
    readonly predecessor: {
        readonly chapterId: string;
        readonly revisionId: string;
        readonly order: number;
    };
    readonly sourceContinuationId: string;
    readonly versionId: string;
    readonly previewId: string;
    readonly draftId: string;
    readonly reviewId: string;
    readonly textSha256: string;
    /** 选中审核上的在途原文标注；旧审核/未标注为 null（未知）。 */
    readonly trialInflight: TrialInflightMark | null;
    /** 选中试读卡上的标注校验值；旧卡为 null。 */
    readonly trialInflightSha256: string | null;
    readonly bindingDigest: string;
    readonly speechDigest: string;
    readonly speechStatus: 'recorded' | 'cancelled';
    readonly speechPartial: boolean;
    readonly speechReason?: 'not_recorded' | 'invalid_metadata';
    /**
     * 仅当选中版确有已核动作记录时存在：该版整版动作摘要（与选中卡 trialActionsSha256 同口径）。
     * 供复核比较，不送演员；旧版无记录时整个字段省略，不以在场人数推断。
     */
    readonly actionDigest?: string;
    readonly actors: Record<string, StageTrialSceneActorMaterial>;
};
/** 绑定摘要的输入：只取与选中版身份、来源、前章、稿审相关的已核验部分。 */
export interface StageTrialSceneBindingDigestInput {
    readonly binding: StageTrialBindRecord;
    readonly continuation: WorkRecord['continuation'];
    readonly source: StageTrialPreviewSource;
    readonly preview: PreviewRecord;
    readonly draft: DraftRecord;
    readonly review: ReviewRecord;
    readonly reviews: readonly ReviewRecord[];
    readonly predecessor: FrozenPredecessor;
    readonly projectTitle: string;
    readonly branchTitle: string;
    readonly predecessorTitle: string;
}
/**
 * 绑定/来源/选中卡/前章/稿审/版号/哈希的稳定摘要载荷。
 * 只包含本次选中版本相关内容：新增无关版本、无关卡或无关审核不会改变它。
 */
export declare function trialSceneSnapshotBindingDigestPayload(input: StageTrialSceneBindingDigestInput): string;
/**
 * 整版说听摘要：版号、状态、是否部分、原因与全部条目（含顺序）。
 * recognizedFrom 缺省时省略该键，与解析后的对象形状一致，避免空值/缺失两种写法漂移；
 * 条目顺序保留，因为逐人材料的展开顺序和旧闻首次出现顺序都取决于它。
 */
export declare function trialSceneSnapshotSpeechDigestPayload(speech: StageTrialSpeechRead): string;
/** 把已按人物顺序展开的材料收成普通对象；键为人物精确名，保留首次出现顺序。 */
export declare function trialSceneActorMap(materials: readonly StageTrialSceneActorMaterial[]): Record<string, StageTrialSceneActorMaterial>;
/**
 * 两份完整快照是否描述同一相关状态：绑定/来源/选中卡/前章/稿审/版号/哈希/说听摘要/逐人材料全部一致。
 * 只比较快照公开的内容；调用方传进来的额外字段不参与判断。
 */
export declare function sameStageTrialSceneSnapshot(expected: StageTrialSceneSnapshot, actual: StageTrialSceneSnapshot): boolean;
/**
 * 把调用方保存的快照收成已知形状的副本供复核比较；只做结构与类型校验，不在这里读盘。
 * 类型合法而取值不同的字段留给比较阶段判为“已变化”，不会被误当成坏输入。
 * 新动作字段严格验证：摘要须为标准哈希、有投影必有摘要、两桶须为合法非空投影，且整份深复制。
 * 坏 getter、代理或其它异常读取一律安全返回无效，不向调用方泄漏原生异常。
 */
export declare function parseStageTrialSceneSnapshotExpected(raw: unknown): StageTrialSceneSnapshot | undefined;
