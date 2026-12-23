import type { FrozenPredecessor, StageTrialPreviewSource } from './continuation.js';
export declare const STAGE_TRIAL_BIND_KIND = "dsh-writing-stage-trial-bind";
export declare const STAGE_TRIAL_BIND_VERSION = 1;
export declare const STAGE_TRIAL_BIND_ID_PATTERN: RegExp;
export declare const STAGE_TRIAL_BIND_NOTE = "\u72EC\u7ACB\u8BD5\u8BFB\u7ED1\u5B9A\uFF1A\u53EA\u4FDD\u5B58\u8BFB\u8005\u9009\u4E2D\u7684\u8BD5\u8BFB\u539F\u6587\u5FEB\u7167\uFF1B\u672A\u4EA7\u751F\u65B0\u7A3F\u3001\u672A\u6B63\u5F0F\u5199\u5165\u3001\u672A\u91C7\u7528\u3001\u672A\u767B\u8BB0\uFF1B\u4EBA\u7269\u7ECF\u5386\u5C1A\u672A\u5177\u5907\uFF0C\u4E0D\u80FD\u63A5\u620F\u3002";
/** 当前动作的持久身份；key 仅用于同一宿主动作的核对与重放，不是读者授权。 */
export interface StageTrialBindAction {
    readonly key: string;
    readonly sessionId: string;
    readonly callId: string;
}
/** 绑定任务所属作品、支线和原正式接点。 */
export interface StageTrialBindProject {
    readonly projectId: string;
    readonly projectDir: string;
    readonly projectTitle: string;
    readonly branchId: string;
    readonly branchTitle: string;
    readonly predecessor: FrozenPredecessor;
}
/** 读者实际点选的那张试读卡；previewId 只是展示卡身份，不是版本身份。 */
export interface StageTrialBindCard {
    readonly previewId: string;
    readonly sessionId: string;
    readonly deliveredAt: string;
}
/** 独立试读绑定文件。 */
export interface StageTrialBindRecord {
    readonly kind: typeof STAGE_TRIAL_BIND_KIND;
    readonly version: typeof STAGE_TRIAL_BIND_VERSION;
    readonly trialTaskId: string;
    readonly createdAt: string;
    readonly action: StageTrialBindAction;
    readonly project: StageTrialBindProject;
    readonly source: StageTrialPreviewSource;
    readonly card: StageTrialBindCard;
    readonly text: string;
    readonly textSha256: string;
    readonly charCount: number;
    readonly experiencesReady: false;
    readonly experiencesStatus: 'not_implemented';
    readonly note: string;
}
/** 工作区相对路径：新试读任务号对应的独立绑定文件。 */
export declare function stageTrialBindPath(trialTaskId: string): string;
/** 严格解析独立绑定文件；任何必需身份、哈希或快照关联不符都返回 undefined。 */
export declare function parseStageTrialBindRecord(raw: unknown, expectedTrialTaskId?: string): StageTrialBindRecord | undefined;
