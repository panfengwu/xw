/**
 * B｜提案边界：从本次冻结的采用计划里，选出正式预览要回看原文的“声明”。
 *
 * 纯函数层：只看计划里显式写出的 `acquisition`、`kind`、`status` 与有效 ID，
 * 不读取正文、不推断现场是否发生、不判断是否真听见或真兑现，也不改写传入的计划。
 * 这里只返回原始数组下标与省略数量，供组合层生成核对提示；是否可比、片段关系
 * 与原文位置分别交给 D、C、E。
 */

import type { PreviewPlan } from './continuation.js';
import type { KnowledgeChangeProposal } from './knowledge.js';
import type { StateChangeProposal } from './story-records.js';

/** 每类最多保留的声明条数；超出的只计数，不截断源数组。 */
const MAX_CLAIMS_PER_KIND = 4;

/** 结果只描述这份计划，不宣称任何世界事实。 */
const PLAN_ONLY_SCOPE = 'plan_only' as const;

/** `selectPreviewClaims` 的结果：只有原始整数下标、省略数与固定 scope。 */
export interface PreviewClaimSelection {
  readonly scope: 'plan_only';
  /** `knowledgeChanges` 中原数组下标，最多 4 个，按扫描顺序。 */
  readonly heard: number[];
  /** `stateChanges` 中原数组下标，最多 4 个，按扫描顺序。 */
  readonly fulfilled: number[];
  /** 入选条件成立但未保留的 `heard` 条数。 */
  readonly omittedHeard: number;
  /** 入选条件成立但未保留的 `fulfilled` 条数。 */
  readonly omittedFulfilled: number;
}

/**
 * 有效 ID：必须是字符串且 trim 后非空；缺省、纯空白与非字符串都按未给处理。
 * 与既有 `nonEmpty` 的口径一致，但这里只判有没有，不返回值。
 */
function hasNonEmptyText(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * 新听闻：显式 `acquisition === 'heard'`，且没有指向已有记录的有效 recordId/knowledgeId。
 * 旧认知更新不算新听到一次；不要求 `perceivedText`，也不从 content 或原句猜语义。
 */
function isNewHeard(change: KnowledgeChangeProposal): boolean {
  return change.acquisition === 'heard'
    && !hasNonEmptyText(change.recordId)
    && !hasNonEmptyText(change.knowledgeId);
}

/**
 * 已兑现的承诺/待办：只认 `kind === 'promise'` 且 `status === 'fulfilled'`。
 * 带 recordId 的更新和 `promiseKind === 'assignment'` 不在这里排除；能否配对由 D 判断。
 */
function isFulfilledPromise(change: StateChangeProposal): boolean {
  return change.kind === 'promise' && change.status === 'fulfilled';
}

/**
 * 从冻结的采用计划中选出本次要核对的声明。
 *
 * - `knowledgeChanges`：只选显式 heard 且没有有效 recordId/knowledgeId 的条目，
 *   保留原数组前 4 个下标；同字多条逐条保留，不按内容去重。
 * - `stateChanges`：只选 kind 为 promise 且 status 为 fulfilled 的条目，
 *   保留原数组前 4 个下标；物件、未结、食言与放弃不算履行。
 * - 两类分别计数，互不影响；两类都空也返回完整结构。
 *
 * @param plan 本次成功预览冻结的采用计划（只读，不会被改写）。
 * @returns 原始下标、省略数量与固定 `scope: 'plan_only'`。
 */
export function selectPreviewClaims(plan: PreviewPlan): PreviewClaimSelection {
  const heard: number[] = [];
  const fulfilled: number[] = [];
  let heardMatches = 0;
  let fulfilledMatches = 0;

  for (const [index, change] of plan.knowledgeChanges.entries()) {
    if (!isNewHeard(change)) continue;
    heardMatches += 1;
    if (heard.length < MAX_CLAIMS_PER_KIND) heard.push(index);
  }

  for (const [index, change] of plan.stateChanges.entries()) {
    if (!isFulfilledPromise(change)) continue;
    fulfilledMatches += 1;
    if (fulfilled.length < MAX_CLAIMS_PER_KIND) fulfilled.push(index);
  }

  return {
    scope: PLAN_ONLY_SCOPE,
    heard,
    fulfilled,
    omittedHeard: heardMatches - heard.length,
    omittedFulfilled: fulfilledMatches - fulfilled.length,
  };
}
