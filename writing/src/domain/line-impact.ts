/**
 * L｜长篇支线影响：改旧章时，哪几条显式情节线值得回看（并行 08，047 基线）。
 *
 * 只读、同步、纯函数层：给定显式作品版本支线、拟修改的原章与一个截止章序，
 * 从作者自管的情节线台账（047 `PlotlineLedger` 原形）里列出需要复核的线和接点。
 * 本模块只给作者/主笔一个待复核范围，不从同名词、同名标题或搜索命中推断因果，
 * 不替作者改后文，也不判定改稿是否已经把后文“写坏”。
 *
 * 边界：
 * - 复用 047 `parsePlotlineLedger` 校验并规范化台账（保留 40 条线、1200 个接点、
 *   各字段长度与 pending 的 null/[] 语义）；调用前先自检普通对象、自身键、数组稠密与上限，
 *   避免原解析器静默放过稀疏 pending 或继承字段。任何结构问题整份 `invalid`，不返回半份结果。
 * - 只选同 `branchId` 且在 `chapterOrder === edited.order` 有接点的线；接点章号或修订与当前章
 *   不符仍保留该线，只在对应步骤报 `stale`，不静默漏掉待核。故事线 id 不等于作品版本支线。
 * - `steps` 只列同支线、`edited.order..throughOrder`（含两端）的接点，按 `chapterOrder` 升序，
 *   每项带台账原下标；章缺失 `unavailable`、章序或修订不符 `stale`，否则原样转述
 *   `locatePreviewBasis` 的 `unique | multiple | missing`，仅 `unique` 给唯一 `{offset, line}`。
 *   未来章、别支接点不参与判断，也不返回任何正文或原句。
 * - `latestIndex` 先取 `latestPlotlineCheckpoint` 在截止时点的最后接点原下标，再判依据：
 *   末项非 `unique` 时 `pending: 'unverified'`；末项 `unique` 才按末项 pending 原值给出
 *   `null → 'unknown'`、`[] → 'none'`、有项 `→ 'open'`，不借早期状态。
 *   `needsCheck` 只要所列任何一步非 `unique` 就为真，即使末项 pending 已知。
 * - 输入根须为普通对象；版本双键先做编号形状检查，坏键 `invalid`、两个合法键不同 `version`。
 *   先完成全部结构校验，再判 `stale`（作品不符、edited 不在范围或章号/序/修订不一致）。
 *   结果严格白名单，只含下标、检查类别、唯一位置、pending 分类与布尔；失败只含 `{ok:false, code}`。
 *   不读盘、不联网、不读会话、不自验文件哈希、不缓存、不改输入、不抛原生异常。
 */

import { latestPlotlineCheckpoint, parsePlotlineLedger } from './plotline-ledger.js';
import type { PlotlineCheckpoint } from './plotline-ledger.js';
import { locatePreviewBasis } from './preview-location.js';
import type { Spot } from './preview-location.js';

/** 单步依据核对结果：章缺失、同章异序/异修订，或原定位器的三种结果。 */
export type LineImpactCheck = 'unavailable' | 'stale' | 'unique' | 'multiple' | 'missing';

/** 末项 pending 分类；`unverified` 表示末项依据未唯一命中，不借更早的待办状态。 */
export type LineImpactPending = 'unverified' | 'unknown' | 'none' | 'open';

/** 失败码：版本不符、结构/范围无效，或请求依据已过期（作品、edited 或截止范围不符）。 */
export type LineImpactFailureCode = 'version' | 'invalid' | 'stale';

/** 唯一命中的起点；offset 按规范化 LF 正文的 UTF-16 单元计（0 起），line 按 LF 计（1 起）。 */
export interface LineImpactPoint {
  readonly offset: number;
  readonly line: number;
}

/** 一个复核步骤；index 为该接点在所属故事线 checkpoints 中的原下标。 */
export interface LineImpactStep {
  readonly index: number;
  readonly check: LineImpactCheck;
  /** 仅 `check === 'unique'` 时是唯一 `{offset, line}`；其余一律 null。 */
  readonly point: LineImpactPoint | null;
}

/** 一条需要复核的故事线；index 为该线在 ledger.lines 中的原下标。 */
export interface LineImpactLine {
  readonly index: number;
  /** 同支线、edited.order..throughOrder（含两端）的接点，按 chapterOrder 升序。 */
  readonly steps: readonly LineImpactStep[];
  /** 截止时点该支线最后接点的原下标（先取最后，再判依据）。 */
  readonly latestIndex: number;
  readonly pending: LineImpactPending;
  /** 所列任何一步非 unique 即为 true。 */
  readonly needsCheck: boolean;
}

/** 成功结果严格白名单：只含 ok 与待复核线列表。 */
export interface LineImpactSuccess {
  readonly ok: true;
  readonly lines: readonly LineImpactLine[];
}

/** 失败结果只有 ok 与 code 两个键，不带原因、路径、编号或异常信息。 */
export interface LineImpactFailure {
  readonly ok: false;
  readonly code: LineImpactFailureCode;
}

export type LineImpactResult = LineImpactSuccess | LineImpactFailure;

/** C/D/L 共用：最多接受的章数。 */
const MAX_CHAPTERS = 256;
/** 与 047 `parsePlotlineLedger` 一致：最多 40 条故事线。 */
const MAX_LINES = 40;
/** 与 047 `parsePlotlineLedger` 一致：台账接点总数上限。 */
const MAX_CHECKPOINTS = 1200;
/** 与 047 `parsePlotlineLedger` 一致：单接点 pending 最多 6 项。 */
const MAX_PENDING = 6;
/** 修订身份：sha256: 加 64 位小写十六进制；只核对给定身份，不重算摘要。 */
const REVISION_ID = /^sha256:[0-9a-f]{64}$/u;
/** 编号口径：C0/C1 控制字符与行/段分隔符都不算合法编号；首尾空白另行拒绝。 */
const FORBIDDEN_IN_LABEL = /[\p{Cc}\u2028\u2029]/u;

function fail(code: LineImpactFailureCode): LineImpactFailure {
  return { ok: false, code };
}

/** 非数组对象（仅用于普通对象判定的前置过滤）。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 普通对象：只接受 Object.prototype 或 null 原型；数组、类实例、日期、映射等都不算。 */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** 只读自身键：缺键、继承字段与未规定的额外字段都不解读。 */
function own(record: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

/** 编号与人名：非空、首尾无空白、无控制字符或行分隔符；精确区分，不 trim 修复。 */
function isLabel(value: unknown): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.trim() === value
    && !FORBIDDEN_IN_LABEL.test(value);
}

/** 修订身份：sha256: 加 64 位小写十六进制。 */
function isRevisionId(value: unknown): value is string {
  return typeof value === 'string' && REVISION_ID.test(value);
}

/** 章序、版次等：正安全整数（从 1 起）。 */
function isPositiveSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

/**
 * 只接受稠密数组：0..length-1 都是自身元素；空槽、非数组、超限一律拒绝。
 * 逐个读出元素副本，数组自身额外属性不解读、不复制。
 */
function denseItems(value: unknown, max: number): readonly unknown[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const length: unknown = value.length;
  if (typeof length !== 'number' || !Number.isSafeInteger(length) || length < 0 || length > max) return undefined;
  const items: unknown[] = [];
  for (let index = 0; index < length; index += 1) {
    if (!Object.hasOwn(value, index)) return undefined;
    items.push(value[index]);
  }
  return items;
}

interface Chapter {
  readonly chapterId: string;
  readonly revisionId: string;
  readonly order: number;
  readonly text: string;
}

interface Edited {
  readonly chapterId: string;
  readonly order: number;
  readonly revisionId: string;
}

/**
 * 校验并复制章节切片：0–256 行、稠密、普通对象；chapterId 与 order 分别唯一；
 * revisionId 为 sha256 身份、text 为字符串（可空）、order 为正安全整数。
 * 可含超过 throughOrder 的章；是否输出由步骤范围决定。
 */
function parseChapters(raw: unknown): readonly Chapter[] | undefined {
  const items = denseItems(raw, MAX_CHAPTERS);
  if (items === undefined) return undefined;
  const chapters: Chapter[] = [];
  const chapterIds = new Set<string>();
  const orders = new Set<number>();
  for (const item of items) {
    if (!isPlainObject(item)) return undefined;
    const chapterId = own(item, 'chapterId');
    const revisionId = own(item, 'revisionId');
    const order = own(item, 'order');
    const text = own(item, 'text');
    if (!isLabel(chapterId) || !isRevisionId(revisionId) || !isPositiveSafeInteger(order) || typeof text !== 'string') {
      return undefined;
    }
    if (chapterIds.has(chapterId) || orders.has(order)) return undefined;
    chapterIds.add(chapterId);
    orders.add(order);
    chapters.push({ chapterId, revisionId, order, text });
  }
  return chapters;
}

/** 校验并复制 edited：只读自身键，三个字段都须合法；额外字段忽略。 */
function parseEdited(raw: unknown): Edited | undefined {
  if (!isPlainObject(raw)) return undefined;
  const chapterId = own(raw, 'chapterId');
  const order = own(raw, 'order');
  const revisionId = own(raw, 'revisionId');
  if (!isLabel(chapterId) || !isPositiveSafeInteger(order) || !isRevisionId(revisionId)) return undefined;
  return { chapterId, order, revisionId };
}

/**
 * 读取 pending：null（未标）与数组（作者明确标注）严格分开。
 * 数组必须稠密且至多 6 项；元素类型/长度交由原解析器校验。返回快照副本，不保留输入引用。
 */
function readPending(raw: unknown): { readonly ok: true; readonly value: unknown } | { readonly ok: false } {
  if (raw === null) return { ok: true, value: null };
  const items = denseItems(raw, MAX_PENDING);
  if (items === undefined) return { ok: false };
  return { ok: true, value: [...items] };
}

/**
 * 先自检台账的结构与稠密性，再返回只含已声明字段的普通对象快照，交给 047 原解析器。
 *
 * 原解析器直接点读字段、对 pending 用 `every`（会跳过空槽），因此这里先把：
 * - 台账、线、接点、basis 必须是普通对象且所需键为自身键；
 * - lines / checkpoints / pending 数组必须稠密；
 * - 线与接点总数不超过原上限（40 / 1200）；
 * - pending 为 null 或至多 6 项的稠密数组；
 * 检查并复制后，再调用原解析器保留其版本、编号、长度与 null 语义。
 * 额外字段（含可能的 getter）不读取、不复制。
 */
function snapshotLedger(raw: unknown): unknown | undefined {
  if (!isPlainObject(raw)) return undefined;
  if (!Object.hasOwn(raw, 'version') || !Object.hasOwn(raw, 'projectId') || !Object.hasOwn(raw, 'lines')) return undefined;
  const version = own(raw, 'version');
  const projectId = own(raw, 'projectId');
  if (!isLabel(projectId)) return undefined;
  const rawLines = denseItems(own(raw, 'lines'), MAX_LINES);
  if (rawLines === undefined) return undefined;

  const lines: unknown[] = [];
  let total = 0;
  for (const rawLine of rawLines) {
    if (!isPlainObject(rawLine)) return undefined;
    if (!Object.hasOwn(rawLine, 'id') || !Object.hasOwn(rawLine, 'title') || !Object.hasOwn(rawLine, 'checkpoints')) {
      return undefined;
    }
    const rawCheckpoints = denseItems(own(rawLine, 'checkpoints'), MAX_CHECKPOINTS);
    if (rawCheckpoints === undefined || rawCheckpoints.length === 0) return undefined;
    total += rawCheckpoints.length;
    if (total > MAX_CHECKPOINTS) return undefined;

    const checkpoints: unknown[] = [];
    for (const rawCheckpoint of rawCheckpoints) {
      if (!isPlainObject(rawCheckpoint)) return undefined;
      if (!Object.hasOwn(rawCheckpoint, 'branchId') || !Object.hasOwn(rawCheckpoint, 'chapterOrder')
        || !Object.hasOwn(rawCheckpoint, 'basis') || !Object.hasOwn(rawCheckpoint, 'progress')
        || !Object.hasOwn(rawCheckpoint, 'pending')) {
        return undefined;
      }
      const rawBasis = own(rawCheckpoint, 'basis');
      if (!isPlainObject(rawBasis)
        || !Object.hasOwn(rawBasis, 'chapterId') || !Object.hasOwn(rawBasis, 'revisionId')
        || !Object.hasOwn(rawBasis, 'quote')) {
        return undefined;
      }
      // 旧台账的短行格式比跨组编号宽；先拒绝跨行和控制字符，不能静默丢掉一条线。
      const branchId = own(rawCheckpoint, 'branchId');
      const chapterId = own(rawBasis, 'chapterId');
      if (!isLabel(branchId) || !isLabel(chapterId)) return undefined;
      const pending = readPending(own(rawCheckpoint, 'pending'));
      if (!pending.ok) return undefined;
      checkpoints.push({
        branchId,
        chapterOrder: own(rawCheckpoint, 'chapterOrder'),
        basis: {
          chapterId,
          revisionId: own(rawBasis, 'revisionId'),
          quote: own(rawBasis, 'quote'),
        },
        progress: own(rawCheckpoint, 'progress'),
        pending: pending.value,
      });
    }
    lines.push({ id: own(rawLine, 'id'), title: own(rawLine, 'title'), checkpoints });
  }
  return { version, projectId, lines };
}

/**
 * 按一条接点的 basis 在当前章切片里核对原句。
 * 只按 basis.chapterId 找章，不按章序、标题或同文换章；章序或修订不符即 stale。
 * 位置口径全部复用 047 `locatePreviewBasis`，只转述结果，不裁定语义。
 */
function locateStep(
  checkpoint: PlotlineCheckpoint,
  chaptersById: ReadonlyMap<string, Chapter>,
): { readonly check: LineImpactCheck; readonly point: LineImpactPoint | null } {
  const chapter = chaptersById.get(checkpoint.basis.chapterId);
  if (chapter === undefined) return { check: 'unavailable', point: null };
  if (chapter.order !== checkpoint.chapterOrder || chapter.revisionId !== checkpoint.basis.revisionId) {
    return { check: 'stale', point: null };
  }
  const spot: Spot = locatePreviewBasis(chapter.text, checkpoint.basis.quote);
  if (spot.match !== 'unique') return { check: spot.match, point: null };
  const only = spot.points[0];
  if (only === undefined) return { check: 'missing', point: null };
  return { check: 'unique', point: { offset: only.offset, line: only.line } };
}

function trace(input: unknown): LineImpactResult {
  if (!isPlainObject(input)) return fail('invalid');

  // 版本门禁先于其余校验：两键先做编号形状检查，坏键 invalid；都合法且不同才 version。
  const versionId = own(input, 'versionId');
  const expectedVersionId = own(input, 'expectedVersionId');
  if (!isLabel(versionId) || !isLabel(expectedVersionId)) return fail('invalid');
  if (versionId !== expectedVersionId) return fail('version');

  // 先完成全部结构校验（含台账原解析）；任一处结构坏整份 invalid，不返回半份结果。
  const projectId = own(input, 'projectId');
  const branchId = own(input, 'branchId');
  const throughOrder = own(input, 'throughOrder');
  if (!isLabel(projectId) || !isLabel(branchId) || !isPositiveSafeInteger(throughOrder)) return fail('invalid');

  const edited = parseEdited(own(input, 'edited'));
  if (edited === undefined) return fail('invalid');

  const chapters = parseChapters(own(input, 'chapters'));
  if (chapters === undefined) return fail('invalid');

  const snapshot = snapshotLedger(own(input, 'ledger'));
  if (snapshot === undefined) return fail('invalid');
  const parsed = parsePlotlineLedger(snapshot);
  if (!parsed.ok) return fail('invalid');
  const { ledger } = parsed;

  // 结构全部通过后，才判请求是否已过期（stale）；不猜新版本，不用同文或别章补位。
  if (ledger.projectId !== projectId) return fail('stale');

  const chaptersById = new Map<string, Chapter>();
  for (const chapter of chapters) chaptersById.set(chapter.chapterId, chapter);
  const editedChapter = chaptersById.get(edited.chapterId);
  if (editedChapter === undefined
    || editedChapter.order !== edited.order
    || editedChapter.revisionId !== edited.revisionId
    || edited.order > throughOrder) {
    return fail('stale');
  }

  const lines: LineImpactLine[] = [];
  for (const [lineIndex, line] of ledger.lines.entries()) {
    // 选线只看显式支线与接点章序；不按标题合并，也不看接点 basis 是否仍匹配当前章。
    if (!line.checkpoints.some(checkpoint => checkpoint.branchId === branchId && checkpoint.chapterOrder === edited.order)) {
      continue;
    }

    // 步骤限同支线、edited.order..throughOrder（含两端），按章序升序；保留接点原下标。
    const ordered = line.checkpoints
      .map((checkpoint, checkpointIndex) => ({ checkpoint, checkpointIndex }))
      .filter(({ checkpoint }) => checkpoint.branchId === branchId
        && checkpoint.chapterOrder >= edited.order
        && checkpoint.chapterOrder <= throughOrder)
      .sort((left, right) => left.checkpoint.chapterOrder - right.checkpoint.chapterOrder
        || left.checkpointIndex - right.checkpointIndex);

    const steps: LineImpactStep[] = [];
    for (const { checkpoint, checkpointIndex } of ordered) {
      const located = locateStep(checkpoint, chaptersById);
      steps.push({ index: checkpointIndex, check: located.check, point: located.point });
    }

    // 先取截止时点该支线的最后接点（原解析器函数），再判其依据；不因末项待核退回更早接点。
    const latest = latestPlotlineCheckpoint(line, branchId, throughOrder);
    if (latest === undefined) return fail('invalid');
    const latestIndex = line.checkpoints.findIndex(checkpoint => checkpoint === latest);
    if (latestIndex < 0) return fail('invalid');
    // 选中的线在 edited.order 有接点且 edited.order <= throughOrder，末项必已在 steps 中核过。
    const latestStep = steps.find(step => step.index === latestIndex);
    if (latestStep === undefined) return fail('invalid');

    let pending: LineImpactPending;
    if (latestStep.check !== 'unique') pending = 'unverified';
    else if (latest.pending === null) pending = 'unknown';
    else if (latest.pending.length === 0) pending = 'none';
    else pending = 'open';

    const needsCheck = steps.some(step => step.check !== 'unique');
    lines.push({ index: lineIndex, steps, latestIndex, pending, needsCheck });
  }

  return { ok: true, lines };
}

/**
 * 列出改旧章时值得回看的显式情节线接点（只读、纯同步、不缓存、不改输入）。
 *
 * 输入为普通对象，含 expectedVersionId/versionId、projectId、branchId、throughOrder、
 * edited{chapterId,order,revisionId}、chapters 与 047 原形 ledger。成功只返回
 * `{ok:true, lines}`；失败只返回 `{ok:false, code}`（version/invalid/stale）。
 * 不返回标题、progress、正文、原句、待办正文或幕后消息，也不证明后文已被写坏。
 *
 * @param input 未知形状的只读输入（不会被改写）。
 * @returns 成功 `{ok:true, lines:[{index, steps, latestIndex, pending, needsCheck}]}`；
 *   失败 `{ok:false, code:'version'|'invalid'|'stale'}`。
 */
export function traceLineImpact(input: unknown): LineImpactResult {
  try {
    return trace(input);
  } catch {
    // 恶意 getter、代理、撤销代理或任何底层异常：不向调用方泄漏原生异常或异常信息。
    return fail('invalid');
  }
}
