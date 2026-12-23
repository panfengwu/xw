/**
 * F02 A｜书位与授权：把 writing_trial_progress 的 books 表升级为「一条书位记录」。
 *
 * 同一个域（writing_trial_progress）、同一张 books 表、同一个安全键（bookId）与同一份
 * 许可身份（trialLine='opening' + consentVersion）。旧 v1 首章记录只读兼容，绝不改写或
 * 静默补字段；推进（advance）、绑定资料（attach）或从正式接点另起试读（fromFormal）后，
 * 在同一键上写 recordVersion=2 的连续记录。旧包只会解析 recordVersion=1 的严格结构，
 * 遇到 v2 会在打开存储域时按损坏拒绝（不可读、不可清）；这是为了不让旧包把续章当首章，
 * 本包不降级写回 v1 来迁就旧包，清除只能由本包的一次确认完成。
 *
 * v2 记录只保留：当前章完整快照（含 edition/稿审展示身份）、确切父版、正式锚（如有）、
 * 绑定修订 pin（如有）、当前章留下给下一章的最少逐人片段、原授权与代次、全记录校验和。
 * 不复制旧原文、弃稿、会话、人物档案或整套历史。
 *
 * 所有访问先核真实根会话、当前工作目录、规范目录与工作区身份；commit 在宿主队列内完成
 * expected 全量比较、stillValid 复核与代次 +1 的 CAS 替换；失败/不确定态不重试。
 */
import type { BookAccess, Carry, CurrentBook, SourcePin } from '../../application/continuity-contract.js';
import type { DialogueVersion } from '../../domain/full-cast-dialogue.js';
import type { Chapter, Result } from '../../domain/series-contract.js';
import type { CallContext } from '../../application/ports.js';
import type { TrialBookRecord, TrialProgressHost, TrialRecordBinding, TrialScopeIdentity, TrialSelection } from '../../application/trial-progress-contract.js';
import type { DshAgent, DshHostContext, DshToolRunContext } from './dsh-types.js';
/** 连续书位记录版本；与 v1 首章记录严格区分。 */
export declare const CONTINUITY_RECORD_VERSION: 2;
/** 未绑定资料的 edition.world / edition.anchors 哨兵（来自冻结契约）。 */
export declare const UNBOUND = "unbound";
export declare const TRIAL_QUESTION_FORMAL = "trial-chapter-formal";
export declare const FORMAL_FROM_HERE = "\u4ECE\u8FD9\u91CC\u8BD5\u8BFB";
export declare const FORMAL_CANCEL = "\u53D6\u6D88";
export interface ContinuityFormalAnchor {
    readonly projectId: string;
    readonly branchId: string;
    readonly chapterId: string;
    readonly order: number;
    readonly title: string;
    readonly revisionId: string;
    readonly file: string;
    /** 正式接点在正式索引中的确切父版（同支 order-1 的 revisionId）；首章为 null。 */
    readonly parentRevision: string | null;
}
export type ContinuityOrigin = 'opening' | 'formal';
export interface ContinuityBookRecord {
    readonly recordVersion: typeof CONTINUITY_RECORD_VERSION;
    readonly bookId: string;
    readonly workspaceId: string;
    readonly canonicalDirDigest: string;
    readonly trialLine: string;
    readonly consentVersion: number;
    readonly grantedAtIso: string;
    readonly origin: ContinuityOrigin;
    readonly formal: ContinuityFormalAnchor | null;
    readonly chapter: Chapter;
    readonly pin: SourcePin | null;
    readonly carry: readonly Carry[];
    /** 05A：仅全人物对白选版成功时出现；缺席保持旧记录形状。 */
    readonly speech?: DialogueVersion;
    readonly revisionCount: number;
    readonly checksum: string;
}
/** 还没有 checksum 的 v2 记录字段。 */
export type ContinuityRecordBase = Omit<ContinuityBookRecord, 'checksum'>;
export declare function isContinuityRecord(value: unknown): value is ContinuityBookRecord;
export declare function isLegacyRecord(value: unknown): value is TrialBookRecord;
export declare function continuityChecksum(record: ContinuityRecordBase): string;
/** 存储打开时的 v2 严格结构解析；校验和只核形状，语义在 verifyContinuityBookRecord 核。 */
export declare function parseContinuityRecord(value: unknown): ContinuityBookRecord;
/** 只组装并封口新记录；调用方负责传入已核字段。 */
export declare function buildContinuityRecord(base: ContinuityRecordBase): ContinuityBookRecord;
/**
 * 旧 v1 首章 → CurrentBook（只读映射，不写回、不补字段）。
 * 保留实际稿审/展示身份：draftId/reviewCallId/previewCallId；稳定版号由已核来源确定性导出。
 */
export declare function legacyToCurrentBook(record: TrialBookRecord): CurrentBook | undefined;
export declare function toCurrentBook(record: ContinuityBookRecord): CurrentBook;
/**
 * v2 记录的语义校验：绑定、校验和、正文 revision、父版/章序、pin 与 edition 一致、
 * 正式锚记录自洽、逐人片段在正文内。正式锚对正式索引的复核是异步的，另行执行。
 */
export declare function verifyContinuityBookRecord(raw: ContinuityBookRecord, binding: TrialRecordBinding, expectedKey?: string): Result<CurrentBook>;
/**
 * 与 openingScope 相同的目录/作用域核验，但不因 `.writing/project.json` 存在而拒绝：
 * 书位访问需要同时覆盖未登记首章与已登记正式接点；是否允许某动作由调用方按 action 判。
 */
export declare function resolveBookScope(callCtx: CallContext, dir: string | undefined): Promise<Result<TrialScopeIdentity>>;
export interface ContinuityBookDeps {
    readonly ctx: DshHostContext;
    readonly host: TrialProgressHost;
    readonly selection: Pick<TrialSelection, 'dirDigest' | 'verifyRecord'>;
    readonly isDisposed: () => boolean;
    readonly active: (agent: DshAgent, cwd: string, signal: AbortSignal) => boolean;
    readonly epochOf: (projectIdentity: string) => number;
    readonly advanceEpoch: (projectIdentity: string) => void;
}
export declare function sameStoredRecord(left: unknown, right: unknown): boolean;
/** 构造 BookAccess；A 的工具运行时把同一个 host/selection/epochs 交给它。 */
export declare function createContinuityBookAccess(deps: ContinuityBookDeps): BookAccess<DshToolRunContext>;
