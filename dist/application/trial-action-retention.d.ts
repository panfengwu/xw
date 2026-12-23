/**
 * 0.2.46 A 组合层：动作按版留证的严格参数入口、校验串与卡/审核核对。
 *
 * 只做纯值核对与组合，不读盘、不调模型、不持有登记器；持久化与写入仍由 WritingService 负责。
 * 这里复用 C 的严格解析、校验串与逐人投影；哈希由应用层既有 hasher 计算。
 * 动作取舍只是主笔在本版审核里显式保留的内容，不证明动作完成、人物感受或世界后果。
 */
import type { WorkRecord } from '../domain/continuation.js';
import type { RecordV1 } from '../domain/trial-actions.js';
import { parseTrialActions, projectTrialActions, trialActionsSha256Payload } from '../domain/trial-actions.js';
import type { CallContext } from './ports.js';
import type { StageSpeechScope } from './stage-speech.js';
export { parseTrialActions, projectTrialActions, trialActionsSha256Payload };
export type { RecordV1, RecordView, TrialActionsProjection } from '../domain/trial-actions.js';
/** 主笔提交的一条取舍：一个动作引用与要保留的已核视图引用；空数组只留本人动作。 */
export interface ActionRetentionPick {
    readonly actionRef: string;
    readonly sawRefs: readonly string[];
}
/** 动作取舍作用域：与说听作用域同一根/会话/任务口径，另加本场已核的正规项目目录。 */
export interface ActionRetentionScope extends StageSpeechScope {
    readonly projectDir: string;
}
/** 读盘后的审核/试读卡动作字段状态；坏结构不当作“没有记录”。 */
export type StoredTrialActionsCheck = {
    readonly kind: 'unknown';
} | {
    readonly kind: 'partial';
} | {
    readonly kind: 'invalid';
} | {
    readonly kind: 'recorded';
    readonly record: RecordV1;
    readonly sha256: string;
};
/** 审核侧动作字段状态（写卡前核对用）。 */
export type ReviewTrialActionsCheck = {
    readonly kind: 'none';
} | {
    readonly kind: 'invalid';
} | {
    readonly kind: 'recorded';
    readonly record: RecordV1;
};
/**
 * 服务侧独立校验 `actionRetentions` 字段值；与 E 的桌面执行层 parser 同口径，但不 import 桌面层。
 * 只认数组 0..8 项、每项只含 `{ actionRef, sawRefs }`、引用格式与总量/去重限制；不 trim 修复。
 * 返回深拷贝；任何非法输入返回 undefined（合法空数组返回 []）。
 */
export declare function parseActionRetentionsForService(raw: unknown): ActionRetentionPick[] | undefined;
/** 组装动作取舍作用域；与 review 侧共用同一个已规范项目目录，不使用当次可变 args。 */
export declare function actionRetentionScopeOf(ctx: CallContext, record: WorkRecord, projectDir: string): ActionRetentionScope;
/** 读取审核侧的动作字段：缺字段、坏结构、额外跨字段都分别返回，不把坏记录当作无记录。 */
export declare function readReviewTrialActions(review: unknown): ReviewTrialActionsCheck;
/**
 * 读取“选中审核 + 选中卡”的动作字段。只做结构与单侧核对；摘要是否匹配、同版其他卡是否冲突
 * 由调用方在拿到现有 hasher 后另行核对，避免在这里引入时间或异步。
 */
export declare function readStoredTrialActions(review: unknown, preview: unknown): StoredTrialActionsCheck;
/**
 * 同一 versionId 的所有试读卡必须共享同一动作摘要：旧卡无字段而当前有正选、或任一张卡
 * 摘要不同/错类型/直接夹带 trialActions，都视为已知冲突；不能让新卡或新读口洗白。
 */
export declare function sameVersionTrialActionsConflict(previews: readonly unknown[], versionId: string, expectedSha256: string | undefined): boolean;
