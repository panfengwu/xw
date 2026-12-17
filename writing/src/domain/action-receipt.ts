/**
 * 0.2.45：本人实际收件核对——这段可见动作有没有进入这位人物本拍的已核请求材料。
 *
 * 纯函数，只读传入的本拍视图与本次请求事实：
 * - 不读文件、环境、时间或随机数，不读私念，也不拿旧 priorScene/ownOutward/atCut 代签；
 * - 不因后台知道来源而给匿名接收者补名，也不凭同字、包含关系或别人的收件代签；
 * - 目标自己的 candidateId 是本人新反应，不是上一拍的 sourceId，本函数不读它。
 *
 * 返回 'verified' 只表示程序核对到实际请求材料；不表示角色理解、情绪、记忆改变、
 * 正文采用或动作已产生世界后果，也不能从主动沉默推断心理。
 */

import type { ActorPerception } from './actor-context.js';

/**
 * 本次实际请求事实的局部结构类型，与 application/stage-speech.ts 的
 * StageSpeechRequestFact 兼容；按约定不 import 上层模块。
 */
interface Fact {
  readonly actor: string;
  readonly status: string;
  readonly requestVerified: boolean;
  readonly candidateId?: string;
  readonly perceived: readonly {
    readonly channel: string;
    readonly fragment: string;
    readonly recognizedFrom?: string;
    readonly sourceId?: string;
  }[];
}

interface PerceivedEntry {
  readonly channel: string;
  readonly fragment: string;
  readonly recognizedFrom?: string;
  readonly sourceId?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 有效非空字符串：纯空白不算；是否逐字相等另按各字段规则比较。 */
function nonEmptyText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/** 读取一条 perceived；字段类型或空值异常时整份事实不可信，不跳过坏行。 */
function readPerceivedEntry(value: unknown): PerceivedEntry | undefined {
  if (!isRecord(value)) return undefined;
  const { channel, fragment, recognizedFrom, sourceId } = value;
  if (typeof channel !== 'string') return undefined;
  if (!nonEmptyText(fragment)) return undefined;
  if (recognizedFrom !== undefined && !nonEmptyText(recognizedFrom)) return undefined;
  if (sourceId !== undefined && !nonEmptyText(sourceId)) return undefined;
  return {
    channel,
    fragment,
    ...(recognizedFrom === undefined ? {} : { recognizedFrom }),
    ...(sourceId === undefined ? {} : { sourceId }),
  };
}

/**
 * 核对一条本次视图是否是本人实际收到的可见动作。
 *
 * 只有以下全部成立才返回 'verified'，其余一律 'unknown'（含输入异常）：
 * 1. 视图渠道是 'saw'；holder、sourceId、fragment 为有效非空字符串
 *    （fragment 先按最终材料口径 trim 后判空；不折叠内部，不用包含关系）。
 * 2. current 中 holder 精确匹配的 fact 恰好一份。
 * 3. 该 fact 的 requestVerified 严格为 true，回包状态为 candidate 或 silent。
 * 4. 该 fact.perceived 为数组；按 sourceId 精确定位到的 saw 片段恰好一条
 *    （同源 heard/half_heard 等不算重复；同一 sourceId 两条及以上 saw 即重复）。
 * 5. 该 saw 片段 fragment 与 view.fragment.trim() 逐字相同。
 * 6. recognizedFrom 两边严格相符：都有则逐字相同，都无则皆缺省；
 *    单边有值或名称不同都不算（不补名、不猜来源）。
 *
 * @param view 本次已核验的转送视图（单条）。
 * @param current 本次实际请求事实（本拍、本人唯一）。
 */
export function checkActionReceipt(view: ActorPerception, current: readonly Fact[]): 'verified' | 'unknown' {
  try {
    const rawView: unknown = view;
    if (!isRecord(rawView)) return 'unknown';
    if (rawView.channel !== 'saw') return 'unknown';
    const holder = rawView.holder;
    const sourceId = rawView.sourceId;
    const rawFragment = rawView.fragment;
    if (!nonEmptyText(holder)) return 'unknown';
    if (!nonEmptyText(sourceId)) return 'unknown';
    if (!nonEmptyText(rawFragment)) return 'unknown';
    // 只对视图片段按首尾空白 trim；事实中的最终材料片段不在这里改写。
    const fragment = rawFragment.trim();
    const viewRecognizedFrom = rawView.recognizedFrom;
    if (viewRecognizedFrom !== undefined) {
      if (!nonEmptyText(viewRecognizedFrom)) return 'unknown';
    }

    const rawFacts: unknown = current;
    if (!Array.isArray(rawFacts)) return 'unknown';
    const matching: Record<string, unknown>[] = [];
    for (const rawFact of rawFacts as readonly unknown[]) {
      if (!isRecord(rawFact)) continue;
      if (rawFact.actor === holder) matching.push(rawFact);
    }
    // 0 份（没唤醒、仅填 views、错人）或多份（重复匹配）都不猜。
    if (matching.length !== 1) return 'unknown';
    const fact = matching[0];
    if (fact === undefined) return 'unknown';
    if (fact.requestVerified !== true) return 'unknown';
    if (fact.status !== 'candidate' && fact.status !== 'silent') return 'unknown';

    const rawPerceived = fact.perceived;
    if (!Array.isArray(rawPerceived)) return 'unknown';
    const sawEntries: PerceivedEntry[] = [];
    for (const rawEntry of rawPerceived as readonly unknown[]) {
      const entry = readPerceivedEntry(rawEntry);
      if (entry === undefined) return 'unknown';
      if (entry.channel === 'saw' && entry.sourceId === sourceId) sawEntries.push(entry);
    }
    // 按 sourceId 精确定位：同源 heard/half_heard 不算重复；同源两条及以上 saw 即重复。
    if (sawEntries.length !== 1) return 'unknown';
    const saw = sawEntries[0];
    if (saw === undefined) return 'unknown';
    if (saw.fragment !== fragment) return 'unknown';

    const sawRecognizedFrom = saw.recognizedFrom;
    if (viewRecognizedFrom === undefined || sawRecognizedFrom === undefined) {
      // 单边有认源：不能因后台知道来源给匿名接收者补名，也不能凭视图单方补名。
      if (viewRecognizedFrom !== undefined || sawRecognizedFrom !== undefined) return 'unknown';
    } else if (viewRecognizedFrom !== sawRecognizedFrom) {
      return 'unknown';
    }
    return 'verified';
  } catch {
    // 异常输入、坏 getter 或代理不得把异常抛给上层；一律按未确认处理。
    return 'unknown';
  }
}
