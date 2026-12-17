/**
 * 0.2.45 动作交接（B）：从上一拍的最终选用里找出真正的动作，并列出本拍可见转送。
 *
 * 纯函数层：只读 beat / prior / views，不读文件、环境、时钟或随机数，无副作用。
 *
 * 口径：
 * - 只以 beat.selected 的最终顺序为准；selectedIndex 是它在 selected 中的 0 起原序。
 * - 只按候选 ID 精确匹配本拍唯一一条 status='candidate'、行与 candidate.actor 一致且非空的行；
 *   撤场、重复选用、找不到、多个匹配、状态不符、身份不符等不自洽一律整拍返回 []，不猜也不抛错。
 * - act 的非空 text 是单动作；speak 的非空 actionText 是同刻动作（with_speech）；
 *   纯说、沉默、propose、失败、未选都不是动作，跳过但 selectedIndex 仍按原序。
 * - origin 只认 prior 中唯一一条同 actor、同 candidateId、status='candidate' 且 requestVerified===true
 *   的 fact；0 条或多条都记 unknown，不凭姓名、拍号、同字或另一人的已核请求代签。
 * - viewIndexes 只列 views 中 sourceId 精确等于该候选 ID 且 channel==='saw' 的本次原序下标，
 *   升序、不去重、不按片段文字或 raw args 匹配；同一动作多接收人全部列入。
 * - 输出只含索引、形式、来源核验与视图下标，不含正文、人物身份、候选 ID 或 sourceId。
 */

import type { ActorBeat } from '../domain/actor-stage.js';
import type { ActorPerception } from '../domain/actor-context.js';

/**
 * 上一拍实际请求事实的局部结构类型；与 application/stage-speech.ts 的 StageSpeechRequestFact 兼容。
 * 只作结构对齐，不 import application，也不要求改动后者。
 */
type Fact = {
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
};

type ActionForm = 'act' | 'with_speech';
type Check = 'verified' | 'unknown';

/** 一条已经确认是动作的选用项（尚未核来源与可见转送）。 */
interface ResolvedAction {
  readonly selectedIndex: number;
  readonly form: ActionForm;
  readonly candidateId: string;
  readonly actor: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 非空字符串：只有空白不算内容。 */
function hasText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * 罗列上一拍最终选用里的动作及其本拍可见转送。
 * @param beat 上一拍（含 rows、selected、withdrawn）；只读。
 * @param prior 上一拍实际请求事实快照；只读。
 * @param views 本次 next 已通过 validateDeliveries 的 perceptions 原序；只读。
 */
export function selectActionSources(
  beat: ActorBeat,
  prior: readonly Fact[],
  views: readonly ActorPerception[],
): { selectedIndex: number; form: 'act' | 'with_speech'; origin: 'verified' | 'unknown'; viewIndexes: number[] }[] {
  if (!isRecord(beat)) return [];
  const rawBeat = beat as unknown as Record<string, unknown>;
  // 撤场拍、缺 withdrawn 或非 false 的拍都不可回执；异常拍无回执。
  if (rawBeat.withdrawn !== false) return [];
  const rawSelected = rawBeat.selected;
  const rawRows = rawBeat.rows;
  if (!Array.isArray(rawSelected) || !Array.isArray(rawRows)) return [];

  // 拍级自洽：重复选用、空号、非字符串选用号一律整拍无回执。
  const ids: string[] = [];
  const seenIds = new Set<string>();
  for (const rawId of rawSelected) {
    if (!hasText(rawId) || seenIds.has(rawId)) return [];
    seenIds.add(rawId);
    ids.push(rawId);
  }
  if (ids.length === 0) return [];

  // 行结构：每行必须是对象；candidate 若存在必须是对象（未选行的其余字段不参与判断）。
  const rows: Record<string, unknown>[] = [];
  for (const rawRow of rawRows) {
    if (!isRecord(rawRow)) return [];
    const candidate = rawRow.candidate;
    if (candidate !== undefined && !isRecord(candidate)) return [];
    rows.push(rawRow);
  }

  // 1) 按 selected 原序逐项解析候选；任何一项不自洽都整拍返回 []，不返回部分结果。
  const actions: ResolvedAction[] = [];
  for (const [selectedIndex, id] of ids.entries()) {
    let matchCount = 0;
    let matchedRow: Record<string, unknown> | undefined;
    for (const row of rows) {
      const candidate = row.candidate;
      if (isRecord(candidate) && candidate.candidateId === id) {
        matchCount += 1;
        matchedRow = row;
      }
    }
    if (matchCount !== 1 || matchedRow === undefined) return [];
    const row = matchedRow;
    const candidate = row.candidate;
    if (!isRecord(candidate)) return [];
    if (row.status !== 'candidate') return [];
    const rowActor = row.actor;
    const candidateActor = candidate.actor;
    // 行与候选必须指向同一非空人物；不凭候选 ID 或姓名猜身份。
    if (!hasText(rowActor) || !hasText(candidateActor) || rowActor !== candidateActor) return [];

    const outcome = candidate.outcome;
    if (outcome !== 'act' && outcome !== 'speak' && outcome !== 'propose' && outcome !== 'silent') return [];
    if (outcome === 'act') {
      // act 没有非空 text 的候选不自洽（044b 校验不会产生），不当作纯说跳过。
      if (!hasText(candidate.text)) return [];
      actions.push({ selectedIndex, form: 'act', candidateId: id, actor: candidateActor });
      continue;
    }
    if (outcome === 'speak') {
      const actionText = candidate.actionText;
      // 无同刻动作（或空串/纯空白）：纯说，不是动作；不列该项但 selectedIndex 原序不变。
      if (actionText === undefined || actionText === '') continue;
      if (typeof actionText !== 'string') return [];
      if (!hasText(actionText)) continue;
      actions.push({ selectedIndex, form: 'with_speech', candidateId: id, actor: candidateActor });
      continue;
    }
    // propose / silent：都不是动作。
  }
  if (actions.length === 0) return [];

  // 输入字段损坏时按“无来源凭据 / 无可见转送”处理，不抛错：来源一律 unknown，下标列表为空。
  const facts: Record<string, unknown>[] = [];
  if (Array.isArray(prior)) {
    for (const rawFact of prior) {
      if (isRecord(rawFact)) facts.push(rawFact);
    }
  }
  const rawViews: readonly unknown[] = Array.isArray(views) ? views : [];

  // 2) 来源：唯一一条完全匹配的已核候选请求事实才算 verified；0 条或多条都 unknown。
  const originOf = (action: ResolvedAction): Check => {
    let matches = 0;
    for (const fact of facts) {
      if (fact.actor === action.actor
        && fact.candidateId === action.candidateId
        && fact.status === 'candidate'
        && fact.requestVerified === true) {
        matches += 1;
      }
    }
    return matches === 1 ? 'verified' : 'unknown';
  };

  // 3) 可见转送：只看 views 的 sourceId 与 channel，保留本次原数组下标；升序、不去重。
  const viewIndexesOf = (candidateId: string): number[] => {
    const indexes: number[] = [];
    for (let index = 0; index < rawViews.length; index += 1) {
      const view = rawViews[index];
      if (isRecord(view) && view.sourceId === candidateId && view.channel === 'saw') indexes.push(index);
    }
    return indexes;
  };

  return actions.map(action => ({
    selectedIndex: action.selectedIndex,
    form: action.form,
    origin: originOf(action),
    viewIndexes: viewIndexesOf(action.candidateId),
  }));
}
