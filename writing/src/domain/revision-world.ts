/**
 * D｜物件与承诺：旧章改写前，只列后文里需要回看的物件/承诺登记章位。
 *
 * 只读、同步、纯函数层。只认 `index.storyRecords`（不借投影 `storyState`），
 * `at` 是记录在 `storyRecords` 原表中的 0 起下标。只按显式支线与稳定身份
 * `(kind, holdingId)` / `(kind, promiseId)` 找同支后续章位；两种 ID 同字也隔离。
 *
 * 边界：
 * - holding 事件只有 `changes` 自有非空 `holder` 才是 `holder`，仅改 owner/usable
 *   或没有 holder 只是 `holding_state`；物件身份只认 `holdingId`，不认 subject、
 *   holder 或 owner。
 * - promise 没有 `previousRecordId` 是 `promise_start`，有则是 `promise_update`；
 *   fulfilled/waived/broken 与 doneBy 都不据此认定人物已知或实际完成，也不把
 *   doneBy 当成 promisor。同号承诺只有 promisor、promisee、promiseKind 不符才是
 *   身份冲突。
 * - 目标记录缺稳定编号（holdingId/promiseId）或同支同身份的后续事件找不到依据章、
 *   依据章指向别支，整线 `stale`；无关身份的缺章不影响。依据章晚于截止的事件不参与。
 * - `laterOrders` 只含目标章之后、截止及之前、同支且同身份的其他登记章位；去重升序，
 *   不含本章，按索引真实章序，不看数组先后、正文或时间。
 * - 上限：最多 128 条 Touch、每条最多 64 个 laterOrders，超限 `limit`，不截取。
 * - 成功只给 `{kind, at, laterOrders}`；不回显正文、原句、编号、人物、标题或路径。
 */

import type { PlotlineLedger } from './plotline-ledger.js';
import type { ProjectIndex } from './project.js';

/** 命中类型：持有者变更、物件状态变化、承诺开始、承诺更新。 */
export type WorldTouchKind = 'holder' | 'holding_state' | 'promise_start' | 'promise_update';

/** 一条命中；`at` 是该目标记录在 `index.storyRecords` 中的原下标。 */
export interface WorldTouch {
  readonly kind: WorldTouchKind;
  readonly at: number;
  readonly laterOrders: readonly number[];
}

/** 本线结果：成功只给 Touch 列表；失败只给固定错误码。 */
export type WorldTouchesResult =
  | { readonly ok: true; readonly items: readonly WorldTouch[] }
  | { readonly ok: false; readonly code: 'invalid' | 'scope' | 'stale' | 'limit' };

/**
 * 预检范围。`index` 与 `ledger` 应是原解析器成功后的可信对象；本线不读
 * `ledger` 内容、`storyState`、人物所知或关系记录，只校验自身用到的字段。
 */
export interface WorldScope {
  readonly index: ProjectIndex;
  readonly ledger: PlotlineLedger | null;
  readonly branchId: string;
  readonly chapterId: string;
  readonly throughOrder: number;
}

type FailureCode = 'invalid' | 'scope' | 'stale' | 'limit';
type StoryRecordKind = 'holding' | 'promise';

interface PromiseIdentity {
  readonly promisor: string;
  readonly promisee: string;
  readonly promiseKind: 'promise' | 'assignment';
}

interface ChapterRow {
  readonly id: string;
  readonly branchId: string;
  readonly order: number;
}

interface Target {
  readonly at: number;
  readonly touchKind: WorldTouchKind;
  readonly recordKind: StoryRecordKind;
  readonly key: string;
  readonly promise?: PromiseIdentity;
}

interface Candidate {
  readonly at: number;
  readonly record: Record<string, unknown>;
  readonly recordKind: StoryRecordKind;
}

interface TargetGroup {
  readonly recordKind: StoryRecordKind;
  readonly promise?: PromiseIdentity;
  readonly later: Set<number>;
}

interface ScopeFields {
  readonly index: Record<string, unknown>;
  readonly branchId: string;
  readonly chapterId: string;
  readonly throughOrder: number;
}

interface IndexFields {
  readonly storyRecords: readonly unknown[];
  readonly chapterById: ReadonlyMap<string, readonly ChapterRow[]>;
  readonly chaptersByBranchOrder: ReadonlyMap<string, readonly ChapterRow[]>;
  readonly branchIds: ReadonlySet<string>;
}

const MAX_TOUCHES = 128;
const MAX_LATER_ORDERS = 64;
const MAX_ID_LENGTH = 200;
const MAX_NAME_LENGTH = 80;
/** 控制字符（C0、DEL、C1）与行分隔符；ID/人名不得包含。 */
const CONTROL_CHARS = /[\p{Cc}\u2028\u2029]/u;
const SCOPE_KEYS = ['index', 'ledger', 'branchId', 'chapterId', 'throughOrder'] as const;
const HOLDING = 'holding';
const PROMISE = 'promise';

function fail(code: FailureCode): WorldTouchesResult {
  return { ok: false, code };
}

/** 非数组的普通对象（记录沿用 parseStoryRecord 的同类口径）。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 输入根必须是普通对象或空原型对象；类实例、数组等不算。 */
function isScopeObject(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** 数组必须稠密：0..length-1 每个下标都是自身属性，不接受空洞。 */
function isDenseArray(value: unknown): value is unknown[] {
  if (!Array.isArray(value)) return false;
  for (let index = 0; index < value.length; index += 1) {
    if (!Object.hasOwn(value, index)) return false;
  }
  return true;
}

/** 编号：非空、无首尾空白、无控制字符/行分隔符，最长 200 个 JS 单元。 */
function isId(value: unknown): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= MAX_ID_LENGTH
    && value.trim() === value
    && !CONTROL_CHARS.test(value);
}

/** 人物名：与编号同样精确，最长 80 个 JS 单元。 */
function isName(value: unknown): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= MAX_NAME_LENGTH
    && value.trim() === value
    && !CONTROL_CHARS.test(value);
}

/** 章序：正的、可安全表示的整数。 */
function isPositiveSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

function branchOrderKey(branchId: string, order: number): string {
  return `${branchId}\u0000${String(order)}`;
}

function identityKey(recordKind: StoryRecordKind, id: string): string {
  return `${recordKind === HOLDING ? 'h' : 'p'}\u0000${id}`;
}

/**
 * 读取 scope：五个控制键必须全是自有数据字段，不多不少；不触发访问器。
 * `ledger` 只核控制键与对象/null 外形，不读其内容（仅 L 线读台账）。
 */
function readScopeFields(scope: unknown): ScopeFields | undefined {
  if (!isScopeObject(scope)) return undefined;
  const keys = Reflect.ownKeys(scope);
  if (keys.length !== SCOPE_KEYS.length) return undefined;
  const values = new Map<string, unknown>();
  for (const key of SCOPE_KEYS) {
    const descriptor = Object.getOwnPropertyDescriptor(scope, key);
    if (descriptor === undefined || !('value' in descriptor)) return undefined;
    values.set(key, descriptor.value);
  }
  // 五个控制键都在且 ownKeys 数量恰好为五，说明没有多余键或 symbol 键。
  const index = values.get('index');
  const ledger = values.get('ledger');
  const branchId = values.get('branchId');
  const chapterId = values.get('chapterId');
  const throughOrder = values.get('throughOrder');
  if (!isRecord(index)) return undefined;
  // 台账内容归 L 线；这里只核它仍是受信解析结果的对象或 null，不读其内部字段。
  if (ledger !== null && !isRecord(ledger)) return undefined;
  if (!isId(branchId) || !isId(chapterId) || !isPositiveSafeInteger(throughOrder)) return undefined;
  return { index, branchId, chapterId, throughOrder };
}

/** 验证本线用到的索引外层：支线 id、章节 id/支线/章序与三张稠密数组。 */
function readIndex(index: Record<string, unknown>): IndexFields | undefined {
  if (!Object.hasOwn(index, 'storyRecords') || !Object.hasOwn(index, 'chapters') || !Object.hasOwn(index, 'branches')) {
    return undefined;
  }
  const storyRecords = index.storyRecords;
  const rawChapters = index.chapters;
  const rawBranches = index.branches;
  if (!isDenseArray(storyRecords) || !isDenseArray(rawChapters) || !isDenseArray(rawBranches)) return undefined;

  const branchIds = new Set<string>();
  for (const item of rawBranches) {
    if (!isRecord(item)) return undefined;
    const id = item.id;
    if (!isId(id)) return undefined;
    branchIds.add(id);
  }

  const chapters: ChapterRow[] = [];
  for (const item of rawChapters) {
    if (!isRecord(item)) return undefined;
    const id = item.id;
    const branchId = item.branchId;
    const order = item.order;
    if (!isId(id) || !isId(branchId) || !isPositiveSafeInteger(order)) return undefined;
    chapters.push({ id, branchId, order });
  }

  const chapterById = new Map<string, ChapterRow[]>();
  const chaptersByBranchOrder = new Map<string, ChapterRow[]>();
  for (const chapter of chapters) {
    const byId = chapterById.get(chapter.id);
    if (byId === undefined) chapterById.set(chapter.id, [chapter]);
    else byId.push(chapter);
    const orderKey = branchOrderKey(chapter.branchId, chapter.order);
    const byOrder = chaptersByBranchOrder.get(orderKey);
    if (byOrder === undefined) chaptersByBranchOrder.set(orderKey, [chapter]);
    else byOrder.push(chapter);
  }
  return { storyRecords, chapterById, chaptersByBranchOrder, branchIds };
}

/** 读取目标章上一条 holding 的 kind 与稳定身份；缺编号 stale，结构坏 invalid。 */
function addHoldingTarget(targets: Target[], raw: Record<string, unknown>, at: number, failCode: (code: FailureCode) => WorldTouchesResult): WorldTouchesResult | undefined {
  const holdingId = raw.holdingId;
  if (holdingId === undefined) return failCode('stale');
  if (typeof holdingId !== 'string') return failCode('invalid');
  if (holdingId.trim().length === 0) return failCode('stale');
  if (!isId(holdingId)) return failCode('invalid');

  const changes = raw.changes;
  if (!isRecord(changes)) return failCode('invalid');
  let touchKind: WorldTouchKind = 'holding_state';
  if (Object.hasOwn(changes, 'holder')) {
    const holder = changes.holder;
    if (holder !== undefined) {
      if (typeof holder !== 'string') return failCode('invalid');
      if (holder.trim().length > 0) {
        if (!isName(holder)) return failCode('invalid');
        touchKind = 'holder';
      }
    }
  }
  targets.push({ at, touchKind, recordKind: HOLDING, key: identityKey(HOLDING, holdingId) });
  return undefined;
}

/** 读取目标章上一条 promise 的 kind 与稳定身份；缺编号 stale，结构坏 invalid。 */
function addPromiseTarget(targets: Target[], raw: Record<string, unknown>, at: number, failCode: (code: FailureCode) => WorldTouchesResult): WorldTouchesResult | undefined {
  const promiseId = raw.promiseId;
  if (promiseId === undefined) return failCode('stale');
  if (typeof promiseId !== 'string') return failCode('invalid');
  if (promiseId.trim().length === 0) return failCode('stale');
  if (!isId(promiseId)) return failCode('invalid');

  const promiseKind = raw.promiseKind;
  if (promiseKind !== 'promise' && promiseKind !== 'assignment') return failCode('invalid');
  const promisor = raw.promisor;
  const promisee = raw.promisee;
  if (!isName(promisor) || !isName(promisee)) return failCode('invalid');

  let touchKind: WorldTouchKind = 'promise_start';
  if (Object.hasOwn(raw, 'previousRecordId') && raw.previousRecordId !== undefined) {
    const previousRecordId = raw.previousRecordId;
    if (typeof previousRecordId !== 'string' || previousRecordId.trim().length === 0 || !isId(previousRecordId)) {
      return failCode('invalid');
    }
    touchKind = 'promise_update';
  }
  targets.push({
    at,
    touchKind,
    recordKind: PROMISE,
    key: identityKey(PROMISE, promiseId),
    promise: { promisor, promisee, promiseKind },
  });
  return undefined;
}

function collect(scope: unknown): WorldTouchesResult {
  const fields = readScopeFields(scope);
  if (fields === undefined) return fail('invalid');
  const parsed = readIndex(fields.index);
  if (parsed === undefined) return fail('invalid');

  const { branchId, chapterId, throughOrder } = fields;
  if (!parsed.branchIds.has(branchId)) return fail('scope');

  // 先按 id 找目标章：不存在、重号或属于别的支线都不是本线可预检的范围。
  const targetMatches = parsed.chapterById.get(chapterId);
  if (targetMatches === undefined || targetMatches.length !== 1) return fail('scope');
  const targetChapter = targetMatches[0];
  if (targetChapter === undefined || targetChapter.branchId !== branchId) return fail('scope');
  if (targetChapter.order > throughOrder) return fail('scope');

  // 截止章序必须真实存在于本支；不能用数组位置或目标章序猜。
  const cutoffMatches = parsed.chaptersByBranchOrder.get(branchOrderKey(branchId, throughOrder));
  if (cutoffMatches === undefined || cutoffMatches.length !== 1) return fail('scope');

  const targets: Target[] = [];
  const candidates: Candidate[] = [];
  const records = parsed.storyRecords;

  for (let at = 0; at < records.length; at += 1) {
    const raw = records[at];
    if (!isRecord(raw)) return fail('invalid');

    // 缺支线与异支记录都不借；异支在读完支线号后立即跳过，不看其余字段。
    const recordBranch = raw.branchId;
    if (recordBranch === undefined) continue;
    if (typeof recordBranch !== 'string' || !isId(recordBranch)) return fail('invalid');
    if (recordBranch !== branchId) continue;

    const recordKind = raw.kind;
    if (recordKind !== HOLDING && recordKind !== PROMISE) return fail('invalid');

    const basis = raw.basis;
    const isTarget = isRecord(basis) && basis.chapterId === chapterId;
    if (!isTarget) {
      candidates.push({ at, record: raw, recordKind });
      continue;
    }

    if (recordKind === HOLDING) {
      const failed = addHoldingTarget(targets, raw, at, fail);
      if (failed !== undefined) return failed;
    } else {
      const failed = addPromiseTarget(targets, raw, at, fail);
      if (failed !== undefined) return failed;
    }
  }

  // 无命中：不因无关记录缺章而报错，也不读投影或其它记录表。
  if (targets.length === 0) return { ok: true, items: [] };
  if (targets.length > MAX_TOUCHES) return fail('limit');

  const groups = new Map<string, TargetGroup>();
  for (const target of targets) {
    const group = groups.get(target.key);
    if (group === undefined) {
      groups.set(target.key, {
        recordKind: target.recordKind,
        ...(target.promise === undefined ? {} : { promise: target.promise }),
        later: new Set<number>(),
      });
      continue;
    }
    if (target.recordKind === PROMISE) {
      const reference = group.promise;
      const current = target.promise;
      if (reference === undefined || current === undefined) return fail('invalid');
      // 同号承诺只有这三项不符才算身份冲突；content/terms/doneBy 不参与。
      if (reference.promisor !== current.promisor
        || reference.promisee !== current.promisee
        || reference.promiseKind !== current.promiseKind) {
        return fail('stale');
      }
    }
  }

  const targetOrder = targetChapter.order;
  for (const candidate of candidates) {
    const record = candidate.record;
    const recordKind = candidate.recordKind;
    const rawId = recordKind === HOLDING ? record.holdingId : record.promiseId;
    // 没有稳定编号不能按同名/同文匹配到目标身份；有编号但形体非法是结构错误。
    if (rawId === undefined) continue;
    if (typeof rawId !== 'string' || !isId(rawId)) return fail('invalid');
    const group = groups.get(identityKey(recordKind, rawId));
    if (group === undefined) continue; // 无关身份：完全不读它的依据章与承诺身份字段。

    const basis = record.basis;
    if (!isRecord(basis)) return fail('stale');
    const basisChapterId = basis.chapterId;
    if (basisChapterId === undefined) return fail('stale');
    if (typeof basisChapterId !== 'string') return fail('invalid');
    if (basisChapterId.trim().length === 0) return fail('stale');
    if (!isId(basisChapterId)) return fail('invalid');
    const chapterMatches = parsed.chapterById.get(basisChapterId);
    if (chapterMatches === undefined || chapterMatches.length !== 1) return fail('stale');
    const chapter = chapterMatches[0];
    if (chapter === undefined || chapter.branchId !== branchId) return fail('stale');
    // 晚于截止的事件不参与：不计章位，也不拿它判同号身份冲突。
    if (chapter.order > throughOrder) continue;

    if (recordKind === PROMISE) {
      const reference = group.promise;
      const promisor = record.promisor;
      const promisee = record.promisee;
      const promiseKind = record.promiseKind;
      if (!isName(promisor) || !isName(promisee) || (promiseKind !== 'promise' && promiseKind !== 'assignment')) {
        return fail('invalid');
      }
      if (reference === undefined) return fail('invalid');
      if (promisor !== reference.promisor
        || promisee !== reference.promisee
        || promiseKind !== reference.promiseKind) {
        return fail('stale');
      }
    }

    if (chapter.order > targetOrder) group.later.add(chapter.order);
  }

  const sortedByKey = new Map<string, readonly number[]>();
  for (const [key, group] of groups) {
    if (group.later.size > MAX_LATER_ORDERS) return fail('limit');
    sortedByKey.set(key, [...group.later].sort((left, right) => left - right));
  }

  const items: WorldTouch[] = [];
  for (const target of targets) {
    const orders = sortedByKey.get(target.key);
    if (orders === undefined) return fail('invalid');
    items.push({ kind: target.touchKind, at: target.at, laterOrders: orders.slice() });
  }
  return { ok: true, items };
}

/**
 * 旧章改写影响预检（D 物件与承诺线）：同步、只读、纯函数。
 * 输入结构非法或范围不符时只返回固定错误码，不抛异常、不回显输入内容。
 */
export function collectWorldTouches(scope: unknown): WorldTouchesResult {
  try {
    return collect(scope);
  } catch {
    return fail('invalid');
  }
}
