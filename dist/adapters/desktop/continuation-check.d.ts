/**
 * 续写接点的共同核对：桌面入口在读写任何续写相关文件之前，都先走这一份判断。
 *
 * 只认真实作品索引、真实工作记录、同一作品/支线/任务以及仍然有效的前章；
 * 失败返回可读原因，调用方不得在建文件或派发之后才报错。
 */
import type { StatusResult } from '../../application/writing-service.js';
/** 期望核对的接点；省略的字段不做额外匹配。 */
export interface ContinuationTarget {
    readonly projectId?: string;
    readonly branchId?: string;
    readonly continuationId?: string;
    readonly predecessor?: {
        readonly chapterId: string;
        readonly revisionId: string;
        readonly order: number;
    };
}
/** 核对结果。 */
export type ContinuationCheck = {
    readonly ok: true;
} | {
    readonly ok: false;
    readonly code: string;
    readonly message: string;
};
/**
 * 核对状态能否支撑续写接点。
 * @param status 应用层 `status` 结果。
 * @param target 期望匹配的作品/支线/任务/前章。
 */
export declare function checkContinuation(status: StatusResult, target: ContinuationTarget): ContinuationCheck;
