/**
 * 0.2.45：同场下一拍动作交接回执的组合。
 *
 * 只在 stage 试读成功 next 后调用：先由 D 核两拍身份，B 罗列上一拍已选动作与本次可见转送，
 * C 再逐项核对本次实际请求。只输出编号与有限枚举，不回显原文、人物、候选 ID 或请求材料。
 * 本模块只读本次作用域的快照，不读文件、不调模型、不重建演员请求，也不写任何正式记录。
 */

import type { ActorPerception } from '../domain/actor-context.js';
import type { ActorBeat, StageScene } from '../domain/actor-stage.js';
import { checkActionReceipt } from '../domain/action-receipt.js';
import { readActionFrame } from '../domain/action-frame.js';
import { selectActionSources } from '../domain/action-sources.js';
import type { StageSpeechRequestFact } from './stage-speech.js';

/** 来源核验或实收核验的有限结果；没有足够凭据一律 unknown，不等于没有看见。 */
export type ActionReceiptCheck = 'verified' | 'unknown';

/** 一条动作对应的一次本拍可见转送；viewIndex 是本次 views 原序下标。 */
export interface StageActionReceiptSaw {
  readonly viewIndex: number;
  readonly receipt: ActionReceiptCheck;
}

/** 上一拍最终选用里的一个动作及其本次实收。 */
export interface StageActionReceiptItem {
  /** 在上一拍最后一次成功 select 返回的 selected 原序，0 起。 */
  readonly selectedIndex: number;
  readonly form: 'act' | 'with_speech';
  readonly origin: ActionReceiptCheck;
  readonly saw: readonly StageActionReceiptSaw[];
}

/** 只核对试演里发出的材料与本次实际请求，不证明动作完成、人物感受或世界后果。 */
export interface StageActionReceipt {
  readonly scope: 'stage_next_only';
  readonly fromBeat: number;
  readonly toBeat: number;
  /** 原场景未决备注条数；不按文本去重，0 不等于现场已解决。 */
  readonly unresolvedCount: number;
  readonly items: readonly StageActionReceiptItem[];
}

/** 组合输入：before/beat 是上一拍，after 是本次 next 已推进的场景，views/current 只来自本次。 */
export interface StageActionReceiptInput {
  readonly before: StageScene;
  readonly beat: ActorBeat;
  readonly after: StageScene;
  readonly prior: readonly StageSpeechRequestFact[];
  readonly views: readonly ActorPerception[];
  readonly current: readonly StageSpeechRequestFact[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSafeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

/**
 * 组合本次动作交接回执。
 * 任何身份、来源、收件或结构不自洽都只返回 undefined（调用方省略新增字段），不抛异常。
 */
export function buildStageActionReceipt(input: StageActionReceiptInput): StageActionReceipt | undefined {
  try {
    const { before, beat, after, prior, views, current } = input;

    // 先由 D 核两拍身份：同场普通续写、相邻拍次、未撤场；首章/绑定/异常一律无回执。
    if (!Array.isArray(views) || !Array.isArray(before.unresolved) || !Array.isArray(beat.selected)) return undefined;
    const frame = readActionFrame(before, beat, after);
    if (!isRecord(frame)) return undefined;
    const { fromBeat, toBeat, unresolvedCount } = frame;
    if (!isSafeInt(fromBeat) || fromBeat < 1) return undefined;
    if (!isSafeInt(toBeat) || toBeat !== fromBeat + 1) return undefined;
    if (!isSafeInt(unresolvedCount) || unresolvedCount < 0 || unresolvedCount !== before.unresolved.length) return undefined;
    if (!isSafeInt(beat.beat) || beat.beat !== fromBeat || !isSafeInt(after.beat) || after.beat !== toBeat) return undefined;

    // 再由 B 罗列上一拍最终选用的动作与本次可见转送；无动作/异常拍整字段省略。
    const actions: unknown = selectActionSources(beat, prior, views);
    if (!Array.isArray(actions) || actions.length === 0 || actions.length > 6) return undefined;

    const items: StageActionReceiptItem[] = [];
    const seenViews = new Set<number>();
    let previousSelected = -1;
    let totalViews = 0;
    for (const action of actions) {
      if (!isRecord(action)) return undefined;
      const selectedIndex = action.selectedIndex;
      const form = action.form;
      const origin = action.origin;
      const viewIndexes: unknown = action.viewIndexes;
      if (!isSafeInt(selectedIndex) || selectedIndex < 0 || selectedIndex > 5 || selectedIndex <= previousSelected) return undefined;
      if (selectedIndex >= beat.selected.length) return undefined;
      if (form !== 'act' && form !== 'with_speech') return undefined;
      if (origin !== 'verified' && origin !== 'unknown') return undefined;
      if (!Array.isArray(viewIndexes) || viewIndexes.length > 8) return undefined;

      // C 逐项核对本次实际请求；索引必须回指本次 views 原序，不重排、不补位。
      const saw: StageActionReceiptSaw[] = [];
      let previousView = -1;
      for (const viewIndex of viewIndexes) {
        if (!isSafeInt(viewIndex) || viewIndex < 0 || viewIndex > 7 || viewIndex >= views.length) return undefined;
        if (viewIndex <= previousView || seenViews.has(viewIndex)) return undefined;
        const view = views[viewIndex];
        if (view === undefined) return undefined;
        const receipt = checkActionReceipt(view, current);
        if (receipt !== 'verified' && receipt !== 'unknown') return undefined;
        saw.push({ viewIndex, receipt });
        previousView = viewIndex;
        seenViews.add(viewIndex);
        totalViews += 1;
        if (totalViews > 8) return undefined;
      }
      items.push({ selectedIndex, form, origin, saw });
      previousSelected = selectedIndex;
    }

    return { scope: 'stage_next_only', fromBeat, toBeat, unresolvedCount, items };
  } catch {
    // 组合异常只省略新增字段；不触发原调度 catch 的作废路径，也不吞掉调度本身的真实错误。
    return undefined;
  }
}
