/**
 * 0.2.47 B 线：从同一次已核绑定读取的内存值中，按版核对并交出一份动作记录。
 *
 * 只做纯值核对，不读盘、不调模型、不重新绑定、不散列正文，也不按人展开；
 * 主笔在本版审核里明确保留的动作/所见才是这里核对的对象，不证明动作完成、人物记得或世界后果。
 * 已由上游核过作品、实际正文哈希、审核可用性与前章；这里只按 source 精确定位同一任务、接点、
 * 冻结稿、审核与那张真实试读卡，再核对动作记录、摘要与同版卡一致性。
 * 返回的 record 是独立值副本；任何失败都只含固定 code 与固定短句，不带引文、姓名、路径或原生异常。
 */
import type { StageTrialPreviewSource, WorkRecord } from '../domain/continuation.js';
import type { RecordV1 } from '../domain/trial-actions.js';
import type { HasherPort } from './ports.js';
/** 共用契约锁定的按版核对结果；失败只含固定 code/message。 */
export type BoundActionRecordResult = {
    readonly ok: true;
    readonly kind: 'unknown';
} | {
    readonly ok: true;
    readonly kind: 'recorded';
    readonly record: RecordV1;
    readonly digest: string;
} | {
    readonly ok: false;
    readonly code: string;
    readonly message: string;
};
/**
 * 按版核对一份已选动作记录。
 *
 * @param work 同一次已核绑定读取留下的源工作记录（不再读盘）。
 * @param source 该次读取核过的来源标识（选中任务、前章接点、冻结稿、审核与卡）。
 * @param hasher 既有哈希端口；合法记录每批只调用一次，双缺省不调用。
 *
 * 失败优先级与原 readTrialActionsForBind 一致：先定位/身份（card_conflict），再读字段
 * （partial / invalid），再核摘要（checksum_mismatch → 同版冲突），最后同版卡冲突。
 */
export declare function verifyBoundActionRecord(work: WorkRecord, source: StageTrialPreviewSource, hasher: HasherPort): Promise<BoundActionRecordResult>;
