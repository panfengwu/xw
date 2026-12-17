/**
 * 0.2.46 B｜基于真实有据动作建立候选清单（collectActionOffers）。
 *
 * 只在 045 的相邻两拍已核结构与本次 actionReceipt 上工作：
 * - 先复用原 buildStageActionReceipt(input) 重建本批唯一应有的回执，并核对传入回执与本批完全相符；
 * - 再以最后选用原序（selectedIndex）与候选号匹配唯一候选，取完整动作（act.text 或 speak.actionText），
 *   完整动作只放在内部本人项；可见项只来自本次确实进入该人已核请求的唯一 saw；
 * - 只读输入与回执，不改 045 调度、回执或旧模块；坏输入、错原序或伪造回执一律返回 []。
 *
 * 输出是值副本：每个 Offer 与 saw 条目都是新对象，不持有输入或回执中的可变引用。
 * 本模块不证明动作完成、人物感受、正文采用或世界后果，也不推断角色心理。
 */

import type { ActorPerception } from '../domain/actor-context.js';
import type { ActorBeat } from '../domain/actor-stage.js';
import { checkActionReceipt } from '../domain/action-receipt.js';
import { buildStageActionReceipt } from './stage-action-receipt.js';
import type {
  StageActionReceipt,
  StageActionReceiptInput,
  StageActionReceiptItem,
  StageActionReceiptSaw,
} from './stage-action-receipt.js';

/** 一条可见转送：holder 是实际收到片段的人；fragment 是实际发送的 trim 后片段，内部空白原样保留。 */
export interface ActionOfferSaw {
  readonly holder: string;
  readonly fragment: string;
  /** 仅当请求原文明确认出来源时保留；匿名条目必须缺少本字段，不能从后台补名。 */
  readonly recognizedFrom?: string;
  readonly viewIndex: number;
}

/** 一个有据动作候选：actor/text 是内部本人项；saw 才是可以给对应人的可见项。 */
export interface Offer {
  readonly selectedIndex: number;
  readonly actor: string;
  readonly text: string;
  readonly saw: ActionOfferSaw[];
}

type PlainRecord = Record<string, unknown>;

const RECEIPT_KEYS: readonly string[] = ['scope', 'fromBeat', 'toBeat', 'unresolvedCount', 'items'];
const ITEM_KEYS: readonly string[] = ['selectedIndex', 'form', 'origin', 'saw'];
const SAW_KEYS: readonly string[] = ['viewIndex', 'receipt'];

/** 与 045 同口径的宽松记录判断：对象、非 null、非数组。 */
function isRecord(value: unknown): value is PlainRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 回执只接受普通对象（{} 或 null 原型）；数组、类实例等不算。 */
function isPlainRecord(value: unknown): value is PlainRecord {
  if (!isRecord(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** 键集合必须与契约完全一致：缺键、多键、夹带字段（含不可枚举键与符号键）都不通过。 */
function hasExactKeys(record: PlainRecord, expected: readonly string[]): boolean {
  const keys = Reflect.ownKeys(record);
  if (keys.length !== expected.length) return false;
  return keys.every(key => typeof key === 'string' && expected.includes(key))
    && expected.every(key => Object.hasOwn(record, key));
}

function isSafeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

/** 有效非空字符串：纯空白不算；是否逐字相等另按各字段规则比较。 */
function hasText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * 核对传入回执与本批（由原 buildStageActionReceipt 重建）是否完全相符。
 * 回执、项、saw 均要求固定键集合；任何倒序、错位、改值、缺项、夹带或异常类型都不相符。
 */
function receiptMatches(receipt: unknown, expected: StageActionReceipt): boolean {
  if (!isPlainRecord(receipt) || !hasExactKeys(receipt, RECEIPT_KEYS)) return false;
  if (receipt.scope !== expected.scope) return false;
  if (receipt.fromBeat !== expected.fromBeat) return false;
  if (receipt.toBeat !== expected.toBeat) return false;
  if (receipt.unresolvedCount !== expected.unresolvedCount) return false;

  const rawItems = receipt.items;
  if (!Array.isArray(rawItems) || rawItems.length !== expected.items.length) return false;
  for (let index = 0; index < expected.items.length; index += 1) {
    const expectedItem = expected.items[index];
    const rawItem = rawItems[index];
    if (expectedItem === undefined) return false;
    if (!isPlainRecord(rawItem) || !hasExactKeys(rawItem, ITEM_KEYS)) return false;
    if (rawItem.selectedIndex !== expectedItem.selectedIndex) return false;
    if (rawItem.form !== expectedItem.form) return false;
    if (rawItem.origin !== expectedItem.origin) return false;

    const rawSaw = rawItem.saw;
    if (!Array.isArray(rawSaw) || rawSaw.length !== expectedItem.saw.length) return false;
    for (let sawIndex = 0; sawIndex < expectedItem.saw.length; sawIndex += 1) {
      const expectedSaw = expectedItem.saw[sawIndex];
      const rawEntry = rawSaw[sawIndex];
      if (expectedSaw === undefined) return false;
      if (!isPlainRecord(rawEntry) || !hasExactKeys(rawEntry, SAW_KEYS)) return false;
      if (rawEntry.viewIndex !== expectedSaw.viewIndex) return false;
      if (rawEntry.receipt !== expectedSaw.receipt) return false;
    }
  }
  return true;
}

/** 上一拍已核结构里唯一匹配到的动作候选：候选号来自最后选用原序。 */
interface ResolvedAction {
  readonly candidateId: string;
  readonly actor: string;
  readonly text: string;
}

/**
 * 以最后选用原序（selectedIndex）与候选号匹配唯一候选，并取完整动作。
 * act 只用非空 text；带动作的 speak 只用非空 actionText；纯说、propose 或结构不自洽不产出。
 */
function resolveAction(beat: ActorBeat, selectedIndex: number, form: 'act' | 'with_speech'): ResolvedAction | undefined {
  const rawBeat: unknown = beat;
  if (!isRecord(rawBeat)) return undefined;
  const rawSelected = rawBeat.selected;
  const rawRows = rawBeat.rows;
  if (!Array.isArray(rawSelected) || !Array.isArray(rawRows)) return undefined;
  if (!isSafeInt(selectedIndex) || selectedIndex < 0 || selectedIndex >= rawSelected.length) return undefined;
  const candidateId = rawSelected[selectedIndex];
  if (!hasText(candidateId)) return undefined;

  let matchCount = 0;
  let matchedRow: PlainRecord | undefined;
  for (const rawRow of rawRows as readonly unknown[]) {
    // 与 045 selectActionSources 同口径：行或 candidate 结构异常即整拍不自洽，不返回部分结果。
    if (!isRecord(rawRow)) return undefined;
    const rawCandidate = rawRow.candidate;
    if (rawCandidate !== undefined && !isRecord(rawCandidate)) return undefined;
    if (isRecord(rawCandidate) && rawCandidate.candidateId === candidateId) {
      matchCount += 1;
      matchedRow = rawRow;
    }
  }
  if (matchCount !== 1 || matchedRow === undefined) return undefined;
  const candidate = matchedRow.candidate;
  if (!isRecord(candidate)) return undefined;
  if (matchedRow.status !== 'candidate') return undefined;
  const rowActor = matchedRow.actor;
  const candidateActor = candidate.actor;
  // 行与候选必须指向同一非空人物；不凭候选号、姓名或文字猜归属。
  if (!hasText(rowActor) || !hasText(candidateActor) || rowActor !== candidateActor) return undefined;

  if (form === 'act') {
    const text = candidate.text;
    if (candidate.outcome !== 'act' || !hasText(text)) return undefined;
    return { candidateId, actor: candidateActor, text };
  }
  if (form === 'with_speech') {
    if (candidate.outcome !== 'speak') return undefined;
    const actionText = candidate.actionText;
    if (typeof actionText !== 'string' || !hasText(actionText)) return undefined;
    return { candidateId, actor: candidateActor, text: actionText };
  }
  return undefined;
}

interface ResolvedSaw {
  readonly ok: boolean;
  readonly saw: ActionOfferSaw[];
}

/**
 * 为一个已核来源的动作组装可见项。
 *
 * 只有同时满足以下条件的 saw 才作为正选保留：
 * - 回执里该条 receipt 为 verified，且重新对照本次已核视图与请求仍是 verified；
 * - 视图与回执一致：同候选号（sourceId）、同向（channel='saw'）、holder 一致；
 * - 该 holder 在本动作的 saw 里只出现一次（重复接收者不构成“唯一 saw”）；
 * - holder 不是动作本人（自身不当旁观者）；
 * - 片段为本动作内连续子串，取实际发送的 trim 后值，内部空白逐字保留；
 * - 认源若存在必须严格等于本动作 actor，匿名保持缺省；认成别人时不作为正选。
 *
 * 任何回执条目与视图/请求内部矛盾（本不该由 045 组合产生）都返回 ok=false，整批不产出。
 */
function resolveSaw(
  action: ResolvedAction,
  item: StageActionReceiptItem,
  views: readonly unknown[],
  current: StageActionReceiptInput['current'],
): ResolvedSaw {
  // 先按该动作全部 saw 条目统计接收者：同动作同 holder 出现多次即非唯一，整组不出正选。
  const holders: (string | undefined)[] = [];
  const counts = new Map<string, number>();
  for (const entry of item.saw) {
    const view = views[entry.viewIndex];
    const holder = isRecord(view) && hasText(view.holder) ? view.holder : undefined;
    holders.push(holder);
    if (holder !== undefined) counts.set(holder, (counts.get(holder) ?? 0) + 1);
  }

  const saw: ActionOfferSaw[] = [];
  for (let index = 0; index < item.saw.length; index += 1) {
    const entry: StageActionReceiptSaw | undefined = item.saw[index];
    if (entry === undefined) return { ok: false, saw: [] };
    const holder = holders[index];
    // 重复接收者：即使某一条 receipt 已核，也不把该接收者列为正选。
    if (holder !== undefined && (counts.get(holder) ?? 0) > 1) continue;
    // 收件未核：不进入可见项；只有来源已核时才会来到这里，本人项仍可保留。
    if (entry.receipt !== 'verified') continue;

    const view = views[entry.viewIndex];
    if (!isRecord(view)) return { ok: false, saw: [] };
    if (!hasText(view.holder) || holder === undefined || view.holder !== holder) return { ok: false, saw: [] };
    // 必须是同候选号、同向的 saw；不由听见、推测、同字或别条来源补项。
    if (view.channel !== 'saw' || view.sourceId !== action.candidateId) return { ok: false, saw: [] };
    // 重新核对确实进入本次该人的已核可用请求（与 045 回执重建同一口径）。
    if (checkActionReceipt(view as unknown as ActorPerception, current) !== 'verified') {
      return { ok: false, saw: [] };
    }
    // 自身当旁观者：动作本人不得成为自己动作的可见接收者。
    if (holder === action.actor) continue;

    // 实际发送的片段按首尾 trim；内部空白、大小写与标点都逐字保留，必须是本动作内连续子串。
    const rawFragment = view.fragment;
    if (!hasText(rawFragment)) return { ok: false, saw: [] };
    const fragment = rawFragment.trim();
    if (!action.text.includes(fragment)) continue;

    // 认源与匿名按请求原样保留：只认本动作 actor 为来源；认成别人时不是本动作的正选。
    const rawRecognizedFrom = view.recognizedFrom;
    let recognizedFrom: string | undefined;
    if (rawRecognizedFrom !== undefined) {
      if (!hasText(rawRecognizedFrom)) return { ok: false, saw: [] };
      if (rawRecognizedFrom !== action.actor) continue;
      recognizedFrom = rawRecognizedFrom;
    }

    saw.push({
      holder,
      fragment,
      ...(recognizedFrom === undefined ? {} : { recognizedFrom }),
      viewIndex: entry.viewIndex,
    });
  }
  return { ok: true, saw };
}

/**
 * 基于 045 已核相邻两拍结构与本次回执，建立有据动作候选清单。
 *
 * @param input 045 相邻两拍结构：before/beat/after 与本次 prior/views/current。
 * @param receipt 本次 actionReceipt；必须与本批由原 buildStageActionReceipt(input) 重建的回执完全相符。
 * @returns 来源已核的动作 Offer（按原 selectedIndex 升序）；来源未核整项省略。任何坏输入、错序或伪造返回 []。
 */
export function collectActionOffers(input: StageActionReceiptInput, receipt: StageActionReceipt): Offer[] {
  try {
    // 1) 复用 045 原组合：本批唯一应有的回执只由 input 决定；不合 045 口径即无回执、无候选。
    const expected = buildStageActionReceipt(input);
    if (expected === undefined) return [];
    // 2) 核实给定回执与本批完全相符（拍次、未决数、项序、每项与每条 saw 原值）。
    if (!receiptMatches(receipt, expected)) return [];

    const rawInput: unknown = input;
    if (!isRecord(rawInput)) return [];
    const rawViews = rawInput.views;
    const rawBeat = rawInput.beat;
    // buildStageActionReceipt 已保证 views 为数组、beat 可读；这里只为取值收窄类型。
    if (!Array.isArray(rawViews) || !isRecord(rawBeat)) return [];
    // current 允许缺失或非数组以保持与 045 回执重建一致：此时所有 saw 只会是 unknown，本人项仍按 origin 决定。
    const current = rawInput.current as StageActionReceiptInput['current'];

    const offers: Offer[] = [];
    for (const item of expected.items) {
      // 来源未核：连同整项省略，即使另一侧收件已核。纯说/propose/未选本就不在 items 中。
      if (item.origin !== 'verified') continue;
      // 3) 以最后选用原序与候选号匹配唯一候选，取完整动作（仅内部本人项）。
      const action = resolveAction(rawBeat as unknown as ActorBeat, item.selectedIndex, item.form);
      if (action === undefined) return [];
      // 4) 可见项只取同候选号、同向且确实进入本人已核请求的唯一 saw；保留原 viewIndex 顺序。
      const resolved = resolveSaw(action, item, rawViews, current);
      if (!resolved.ok) return [];
      offers.push({
        selectedIndex: item.selectedIndex,
        actor: action.actor,
        text: action.text,
        saw: resolved.saw,
      });
    }
    return offers;
  } catch {
    // 坏输入、异常 getter/Proxy 或不可信对象一律按无候选处理，不把异常抛给调度。
    return [];
  }
}
