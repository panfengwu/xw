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
export type ContinuationCheck =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: string; readonly message: string };

function statusFailure(status: StatusResult): { readonly code: string; readonly message: string } | undefined {
  if (status.ok !== true) return { code: status.code, message: status.message };
  if (status.kind !== 'continuation') return { code: 'continuation_not_found', message: '不是续写任务状态' };
  return undefined;
}

/**
 * 核对状态能否支撑续写接点。
 * @param status 应用层 `status` 结果。
 * @param target 期望匹配的作品/支线/任务/前章。
 */
export function checkContinuation(status: StatusResult, target: ContinuationTarget): ContinuationCheck {
  const failure = statusFailure(status);
  if (failure !== undefined) return { ok: false, ...failure };
  if (status.ok !== true || status.kind !== 'continuation') return { ok: false, code: 'continuation_not_found', message: '不是续写任务状态' };
  if (status.continuation.status !== 'open') {
    return { ok: false, code: 'stage_predecessor_changed', message: '续写任务已结束或暂停；请先确认本场接点' };
  }
  if (status.predecessorStatus !== 'valid') {
    return { ok: false, code: 'stage_predecessor_changed', message: `前章已变化或读不到（${status.predecessorStatus}）；旧试演与候选不再有效` };
  }
  if (target.projectId !== undefined && status.continuation.projectId !== target.projectId) {
    return { ok: false, code: 'stage_predecessor_changed', message: '作品索引换了；旧记录不能继续' };
  }
  if (target.branchId !== undefined && status.continuation.branchId !== target.branchId) {
    return { ok: false, code: 'stage_predecessor_changed', message: '支线发生了变化；旧记录不能继续' };
  }
  if (target.continuationId !== undefined && status.continuation.continuationId !== target.continuationId) {
    return { ok: false, code: 'stage_predecessor_changed', message: '续写任务身份不符；旧记录不能继续' };
  }
  if (target.predecessor !== undefined) {
    const current = status.continuation.predecessor;
    if (current.chapterId !== target.predecessor.chapterId || current.revisionId !== target.predecessor.revisionId
      || current.order !== target.predecessor.order) {
      return { ok: false, code: 'stage_predecessor_changed', message: '前章版本或章序变了；请重新开一场' };
    }
  }
  return { ok: true };
}
