/**
 * 0.2.45｜相邻拍身份与未决数：只认同场、同拍、恰好前进一拍的已登记普通续写场。
 *
 * 纯函数层：只读输入，不读文件/环境/时间/随机数，不抛异常。
 * 只核对试演里的两拍身份与 before 的未决备注条数；不证明动作完成，也不推断悬念是否解决。
 * 不按 createdAt、请求发出或回包顺序判断故事先后。
 */

import type { ActorBeat, StageScene } from './actor-stage.js';
import { sceneBindingKey } from './actor-stage.js';

/** 相邻两拍的框架：上一拍/下一拍拍次与 before 的未决备注条数。 */
export interface ActionFrame {
  readonly fromBeat: number;
  readonly toBeat: number;
  readonly unresolvedCount: number;
}

type RecordLike = Record<string, unknown>;

/** 已登记普通续写场的身份与拍次（不含 unresolved；未决只对 before 单独计数）。 */
interface SceneHeader {
  readonly sceneId: string;
  readonly workspaceKey: string;
  readonly sessionId: string;
  readonly projectId: string;
  readonly branchId: string;
  readonly continuationId: string;
  readonly predecessorChapterId: string;
  readonly predecessorRevisionId: string;
  readonly predecessorOrder: number;
  readonly beat: number;
  readonly epoch: number;
}

function isRecord(value: unknown): value is RecordLike {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 与 actor-stage 的 label 同口径：非空短标识，首尾无空白、无控制字符。 */
function isLabel(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max && value.trim() === value
    && !/[\p{Cc}\u2028\u2029]/u.test(value);
}

/** 工作区键与会话号：只要求存在且非空；它们不是写手可自报的身份字段。 */
function isKey(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/** 拍次/纪元/前章序号：正的、可安全表示与相加的整数。 */
function isPositiveSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

/**
 * 读取一个已登记普通续写场的身份与拍次。
 * 首章、绑定试读、带 trialBinding/trialTaskId 的冒称身份、已撤换场景或缺失/类型异常的字段一律返回 undefined。
 */
function readSceneHeader(value: RecordLike): SceneHeader | undefined {
  if (value.registered !== true || value.opening !== false) return undefined;
  if (value.kind !== undefined && value.kind !== 'continuation') return undefined;
  // 普通续写场不得夹带绑定材料；不同 trialTaskId 的绑定身份也不能借普通字段混入。
  if (value.trialBinding !== undefined || value.trialTaskId !== undefined) return undefined;
  if (value.withdrawn !== false) return undefined;
  const sceneId = value.sceneId;
  const workspaceKey = value.workspaceKey;
  const sessionId = value.sessionId;
  const projectId = value.projectId;
  const branchId = value.branchId;
  const continuationId = value.continuationId;
  if (!isLabel(sceneId, 120) || !isKey(workspaceKey) || !isKey(sessionId)) return undefined;
  if (!isLabel(projectId, 120) || !isLabel(branchId, 80) || !isLabel(continuationId, 80)) return undefined;
  const predecessor = value.predecessor;
  if (!isRecord(predecessor)) return undefined;
  const chapterId = predecessor.chapterId;
  const revisionId = predecessor.revisionId;
  const order = predecessor.order;
  if (!isLabel(chapterId, 120) || !isLabel(revisionId, 120)) return undefined;
  if (!isPositiveSafeInteger(order)) return undefined;
  const beat = value.beat;
  const epoch = value.epoch;
  if (!isPositiveSafeInteger(beat) || !isPositiveSafeInteger(epoch)) return undefined;
  return {
    sceneId,
    workspaceKey,
    sessionId,
    projectId,
    branchId,
    continuationId,
    predecessorChapterId: chapterId,
    predecessorRevisionId: revisionId,
    predecessorOrder: order,
    beat,
    epoch,
  };
}

/** 两场身份逐项相等；不依赖 sceneBindingKey 的缺省折叠。 */
function sameIdentity(a: SceneHeader, b: SceneHeader): boolean {
  return a.sceneId === b.sceneId
    && a.workspaceKey === b.workspaceKey
    && a.sessionId === b.sessionId
    && a.projectId === b.projectId
    && a.branchId === b.branchId
    && a.continuationId === b.continuationId
    && a.predecessorChapterId === b.predecessorChapterId
    && a.predecessorRevisionId === b.predecessorRevisionId
    && a.predecessorOrder === b.predecessorOrder;
}

/** beat 必须属于 before 所在拍：场、拍次、纪元都相同且未撤回。 */
function beatBelongsToBefore(value: RecordLike, before: SceneHeader): boolean {
  return value.withdrawn === false
    && value.sceneId === before.sceneId
    && value.beat === before.beat
    && value.epoch === before.epoch;
}

/** before.unresolved 必须是数组；每条都计数（重复不去重），元素须为字符串。 */
function countUnresolved(value: unknown): number | undefined {
  if (!Array.isArray(value)) return undefined;
  for (let index = 0; index < value.length; index += 1) {
    if (typeof value[index] !== 'string') return undefined;
  }
  return value.length;
}

/**
 * 读取相邻两拍：beat 属于 before 所在拍，after 是同一已登记普通续写场的下一拍。
 * 只认结构上的相邻身份；不按 createdAt 或回包顺序判断故事先后，不推断未决项是否解决。
 * @param before 换拍前的场景。
 * @param beat 上一拍的记录。
 * @param after 换拍后的场景。
 * @returns 两拍拍次与 before 的未决备注条数；任何不一致、缺失、类型异常或越界均返回 undefined。
 */
export function readActionFrame(before: StageScene, beat: ActorBeat, after: StageScene): ActionFrame | undefined {
  try {
    const rawBefore: unknown = before;
    const rawBeat: unknown = beat;
    const rawAfter: unknown = after;
    if (!isRecord(rawBefore) || !isRecord(rawBeat) || !isRecord(rawAfter)) return undefined;
    const beforeHeader = readSceneHeader(rawBefore);
    const afterHeader = readSceneHeader(rawAfter);
    if (beforeHeader === undefined || afterHeader === undefined) return undefined;
    // 显式逐项补核身份；sceneBindingKey 只作交叉核对，不代替上面的 registered/opening/kind/
    // trialBinding/withdrawn/predecessor.order 等检查。
    if (!sameIdentity(beforeHeader, afterHeader)) return undefined;
    if (sceneBindingKey(before) !== sceneBindingKey(after)) return undefined;
    if (!beatBelongsToBefore(rawBeat, beforeHeader)) return undefined;
    // after 的拍次与纪元必须恰好各 +1；先排除安全整数上界的溢出，再严格比对 after。
    const nextBeat = beforeHeader.beat + 1;
    const nextEpoch = beforeHeader.epoch + 1;
    if (!Number.isSafeInteger(nextBeat) || !Number.isSafeInteger(nextEpoch)) return undefined;
    if (afterHeader.beat !== nextBeat || afterHeader.epoch !== nextEpoch) return undefined;
    const unresolvedCount = countUnresolved(rawBefore.unresolved);
    if (unresolvedCount === undefined) return undefined;
    return { fromBeat: beforeHeader.beat, toBeat: afterHeader.beat, unresolvedCount };
  } catch {
    // 不可信对象（getter/代理等）抛出的异常一律视为不能确认。
    return undefined;
  }
}
