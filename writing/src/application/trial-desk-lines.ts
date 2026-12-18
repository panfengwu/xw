/**
 * L｜案头跨章影响（并行 09，0.2.48 私有候选）：从被改旧章按绑定接点向前查支线。
 *
 * 应用层只读入口：给定主控构造的只读依赖（scope）与模型的 `{fromOrder}`，以
 * `source.predecessor.order` 为截止，把 `fromOrder..截止` 内同支接点的依据章与
 * 被改的旧章读成一份核过哈希的切片，交给 08 `traceLineImpact` 判断哪些显式情节线
 * 值得回看。只读：不写台账、不读草稿正文、不读全书、不推断因果、不调用模型。
 *
 * 边界：
 * - 只接受普通对象（或空原型）的 `{fromOrder}`，且 `fromOrder` 必须是正安全整数；
 *   未知字段、访问器异常、继承字段一律 `invalid`，第一处 await 之前完成校验与复制。
 * - 先核 source/index 的真实形状（projectId/branchId/chapterId 等编号无首尾空白、
 *   控制字符或行/段分隔符；branches/chapters 为稠密数组）；结构坏 `invalid`，
 *   绑定不成立（异项目、源支线/前章不在、前章三项不符、无同支同序起点章、超截止）`scope`。
 * - `scope.ledger()` 只调一次：null → `no_ledger`；抛错按受信 `.code` 映射
 *   `limit|invalid|read|stale`；台账用本模块自检（普通对象、自身键、稠密、40 线/
 *   1200 接点/6 项 pending、编号）再由原 `parsePlotlineLedger` 校验真实形状，坏台账整份
 *   `invalid`；台账 projectId 与作品不符 `scope`。不裁剪、不改写台账，完整原始台账交给
 *   `traceLineImpact`。
 * - 先用完整台账选线：只选在本支线 `fromOrder` 处确有接点的线（该接点依据是否有效都保留）。
 *   只收集这些线 `fromOrder..截止` 内同支接点的依据章与被改旧章（index 中同支、实际章序
 *   等于 `fromOrder` 的正式章，不含未采用试稿）。同支且不晚于截止的索引章才读；未来、
 *   别支、索引无章的依据不读、不从别处借用，由 08 按缺章/异修订/位置不符语义列待核。
 *   所需不同章（含被改旧章）最多 256；读取的章用 `scope.hasher` 对 LF 正文重算真实
 *   摘要，身份或摘要不符整份 `stale`；在范围内却读不到的章不得当缺章静默跳过。
 * - 输出只保留白名单位置：`latestOrder` 为截止时最后显式接点章序，`pending`/`needsCheck`
 *   用 08 结果；`checks` 保留所有非 unique 步骤并另含当前最后一步（不重复），按章序升序；
 *   `line` 仅 unique 给 1 起行号。最多 16 条匹配线、合计 64 个输出 checks，超出整份
 *   `limit`；空 lines 是正常无命中。不输出后台原下标、其它线数量、待办内容、标题、
 *   幕后线 ID、后续章信息、正文、路径或摘要。
 */

import { traceLineImpact } from '../domain/line-impact.js';
import type { LineImpactCheck, LineImpactPending } from '../domain/line-impact.js';
import { parsePlotlineLedger } from '../domain/plotline-ledger.js';
import type { PlotlineLedger, PlotlineLedgerLine } from '../domain/plotline-ledger.js';
import type { StageTrialPreviewSource } from '../domain/continuation.js';
import type { ProjectIndex } from '../domain/project.js';
import type { CallContext, HasherPort } from './ports.js';
import type { WritingService } from './writing-service.js';

/** 与 08 一致：一次最多交给 traceLineImpact 的所需章数（含被改旧章）。 */
const MAX_NEEDED_CHAPTERS = 256;
/** 输出上限：匹配线数、合计输出 checks。 */
const MAX_MATCHED_LINES = 16;
const MAX_OUTPUT_CHECKS = 64;
/** 原台账上限，与 parsePlotlineLedger 一致。 */
const MAX_LEDGER_LINES = 40;
const MAX_LEDGER_CHECKPOINTS = 1200;
const MAX_LEDGER_PENDING = 6;
/** 修订身份：sha256: 加 64 位小写十六进制；只核对给定身份与重算摘要。 */
const REVISION_ID = /^sha256:[0-9a-f]{64}$/u;
/** 编号口径：C0/C1 控制字符与行/段分隔符都不算合法编号；首尾空白另行拒绝。 */
const FORBIDDEN_IN_LABEL = /[\p{Cc}\u2028\u2029]/u;

/** 失败码：参数/结构、绑定范围、文件漂移、端口异常、上限、无台账。 */
export type DeskLinesFailureCode = 'invalid' | 'scope' | 'stale' | 'read' | 'limit' | 'no_ledger';

/** 单条输出的待核步骤：章序、08 检查类别、仅 unique 的 1 起行号。 */
export interface DeskLinesCheck {
  readonly order: number;
  readonly check: LineImpactCheck;
  readonly line: number | null;
}

/** 一条匹配线的输出：最后显式接点章序、08 待办分类、是否需复核与待核步骤。 */
export interface DeskLinesLine {
  readonly latestOrder: number;
  readonly pending: LineImpactPending;
  readonly needsCheck: boolean;
  readonly checks: readonly DeskLinesCheck[];
}

/** 成功精确白名单，失败只有 `{ok:false,code}`。 */
export type DeskLinesResult =
  | { readonly ok: true; readonly action: 'lines'; readonly lines: readonly DeskLinesLine[] }
  | { readonly ok: false; readonly code: DeskLinesFailureCode };

/** 主控构造的只读依赖；只有 L 需要 `ledger`。 */
export interface DeskLinesScope {
  readonly source: StageTrialPreviewSource;
  readonly index: ProjectIndex;
  readonly ctx: CallContext;
  readonly hasher: HasherPort;
  readonly service: Pick<WritingService, 'readDraft'>;
  chapter(chapterId: string): Promise<{ readonly chapterId: string; readonly revisionId: string; readonly text: string } | null>;
  ledger(): Promise<unknown | null>;
}

type PlainRecord = Record<string, unknown>;

function fail(code: DeskLinesFailureCode): { readonly ok: false; readonly code: DeskLinesFailureCode } {
  return { ok: false, code };
}

/** 非数组对象（仅用于普通对象判定的前置过滤）。 */
function isRecord(value: unknown): value is PlainRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 普通对象：只接受 Object.prototype 或 null 原型；数组、类实例、日期、映射等都不算。 */
function isPlainObject(value: unknown): value is PlainRecord {
  if (!isRecord(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** 只读自身键：缺键、继承字段与未规定的额外字段都不解读。 */
function own(record: PlainRecord, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

/** 编号：非空、首尾无空白、无控制字符或行/段分隔符；精确区分，不 trim 修复。 */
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
function denseItems(value: unknown, max?: number): readonly unknown[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const length: unknown = value.length;
  if (typeof length !== 'number' || !Number.isSafeInteger(length) || length < 0) return undefined;
  if (max !== undefined && length > max) return undefined;
  const items: unknown[] = [];
  for (let index = 0; index < length; index += 1) {
    if (!Object.hasOwn(value, index)) return undefined;
    items.push(value[index]);
  }
  return items;
}

/** 业务输入：只接受 `{fromOrder}`，正安全整数；未知字段（含符号键）拒绝。 */
function parseInput(input: unknown): { readonly fromOrder: number } | undefined {
  if (!isPlainObject(input)) return undefined;
  for (const key of Reflect.ownKeys(input)) {
    if (key !== 'fromOrder') return undefined;
  }
  if (!Object.hasOwn(input, 'fromOrder')) return undefined;
  const fromOrder = own(input, 'fromOrder');
  if (!isPositiveSafeInteger(fromOrder)) return undefined;
  return { fromOrder };
}

/** 受信依赖里用到的 source 字段快照（第一处 await 前固定，不再回读 scope）。 */
interface SourceSnapshot {
  readonly projectId: string;
  readonly branchId: string;
  readonly versionId: string;
  readonly predecessor: {
    readonly chapterId: string;
    readonly revisionId: string;
    readonly order: number;
  };
}

function inspectSource(raw: unknown): SourceSnapshot | undefined {
  if (!isPlainObject(raw)) return undefined;
  const projectId = own(raw, 'projectId');
  const branchId = own(raw, 'branchId');
  const versionId = own(raw, 'versionId');
  const rawPredecessor = own(raw, 'predecessor');
  if (!isPlainObject(rawPredecessor)) return undefined;
  const chapterId = own(rawPredecessor, 'chapterId');
  const revisionId = own(rawPredecessor, 'revisionId');
  const order = own(rawPredecessor, 'order');
  if (!isLabel(projectId) || !isLabel(branchId) || !isLabel(versionId)
    || !isLabel(chapterId) || !isRevisionId(revisionId) || !isPositiveSafeInteger(order)) {
    return undefined;
  }
  return { projectId, branchId, versionId, predecessor: { chapterId, revisionId, order } };
}

/** 索引里一条章的只读身份。 */
interface IndexChapter {
  readonly id: string;
  readonly branchId: string;
  readonly order: number;
  readonly revisionId: string;
}

/** 索引快照：第一处 await 前复制身份与定位，之后不再回读 scope.index。 */
interface IndexSnapshot {
  readonly projectId: string;
  readonly branchIds: ReadonlySet<string>;
  readonly chaptersById: ReadonlyMap<string, IndexChapter>;
  readonly chaptersByBranchOrder: ReadonlyMap<string, ReadonlyMap<number, IndexChapter>>;
}

/**
 * 校验并复制索引里本模块用到的字段：projectId、支线 id、章节 id/branchId/order/
 * revisionId；数组必须稠密，编号必须合法，id 与 (branchId, order) 不得重复。
 * 其余索引字段（标题、路径、故事记录等）不读、不复制。
 */
function inspectIndex(raw: unknown): IndexSnapshot | undefined {
  if (!isPlainObject(raw)) return undefined;
  const projectId = own(raw, 'projectId');
  if (!isLabel(projectId)) return undefined;

  const branchItems = denseItems(own(raw, 'branches'));
  if (branchItems === undefined) return undefined;
  const branchIds = new Set<string>();
  for (const item of branchItems) {
    if (!isPlainObject(item)) return undefined;
    const id = own(item, 'id');
    if (!isLabel(id) || branchIds.has(id)) return undefined;
    branchIds.add(id);
  }

  const chapterItems = denseItems(own(raw, 'chapters'));
  if (chapterItems === undefined) return undefined;
  const chaptersById = new Map<string, IndexChapter>();
  const chaptersByBranchOrder = new Map<string, Map<number, IndexChapter>>();
  for (const item of chapterItems) {
    if (!isPlainObject(item)) return undefined;
    const id = own(item, 'id');
    const branchId = own(item, 'branchId');
    const order = own(item, 'order');
    const revisionId = own(item, 'revisionId');
    if (!isLabel(id) || !isLabel(branchId) || !isPositiveSafeInteger(order) || !isRevisionId(revisionId)) return undefined;
    if (!branchIds.has(branchId)) return undefined;
    if (chaptersById.has(id)) return undefined;
    let byOrder = chaptersByBranchOrder.get(branchId);
    if (byOrder === undefined) {
      byOrder = new Map<number, IndexChapter>();
      chaptersByBranchOrder.set(branchId, byOrder);
    }
    if (byOrder.has(order)) return undefined;
    const chapter: IndexChapter = { id, branchId, order, revisionId };
    chaptersById.set(id, chapter);
    byOrder.set(order, chapter);
  }
  return { projectId, branchIds, chaptersById, chaptersByBranchOrder };
}

type Sha256Fn = (this: unknown, text: string) => Promise<unknown>;
type ChapterFn = (this: unknown, chapterId: string) => Promise<unknown>;
type LedgerFn = (this: unknown) => Promise<unknown>;

/** 第一处 await 前固定的端口方法及其宿主。 */
interface BoundPorts {
  readonly scopeHost: unknown;
  readonly hasherHost: unknown;
  readonly sha256: Sha256Fn;
  readonly chapter: ChapterFn;
  readonly ledger: LedgerFn;
}

function capturePorts(scope: PlainRecord): BoundPorts | undefined {
  try {
    const hasher = scope.hasher;
    const chapter = scope.chapter;
    const ledger = scope.ledger;
    if (hasher === null || (typeof hasher !== 'object' && typeof hasher !== 'function')) return undefined;
    if (typeof chapter !== 'function' || typeof ledger !== 'function') return undefined;
    const sha256 = (hasher as { readonly sha256?: unknown }).sha256;
    if (typeof sha256 !== 'function') return undefined;
    return {
      scopeHost: scope,
      hasherHost: hasher,
      sha256: sha256 as unknown as Sha256Fn,
      chapter: chapter as unknown as ChapterFn,
      ledger: ledger as unknown as LedgerFn,
    };
  } catch {
    return undefined;
  }
}

/**
 * 受信端口抛错：只读白名单 `.code`，不读 message / 栈 / 其他字段，不回显。
 * 允许 stale/read/limit/invalid；其它（含无 code、getter 抛错）一律按 read。
 */
function mappedThrown(error: unknown): DeskLinesFailureCode {
  try {
    if (error === null || typeof error !== 'object') return 'read';
    const code = (error as { readonly code?: unknown }).code;
    if (code === 'stale' || code === 'read' || code === 'limit' || code === 'invalid') return code;
    return 'read';
  } catch {
    return 'read';
  }
}

/** scope.chapter 返回的成功形状。 */
interface ChapterRead {
  readonly chapterId: string;
  readonly revisionId: string;
  readonly text: string;
}

function inspectChapterRead(raw: unknown): ChapterRead | undefined {
  if (!isRecord(raw)) return undefined;
  try {
    const chapterId = own(raw, 'chapterId');
    const revisionId = own(raw, 'revisionId');
    const text = own(raw, 'text');
    if (typeof chapterId !== 'string' || typeof revisionId !== 'string' || typeof text !== 'string') return undefined;
    return { chapterId, revisionId, text };
  } catch {
    return undefined;
  }
}

/** pending：null 是未标；数组是作者明确标注；数组必须稠密且至多 6 项。 */
function readPending(raw: unknown): { readonly ok: true; readonly value: unknown } | { readonly ok: false } {
  if (raw === null) return { ok: true, value: null };
  const items = denseItems(raw, MAX_LEDGER_PENDING);
  if (items === undefined) return { ok: false };
  return { ok: true, value: [...items] };
}

/**
 * 先自检台账的结构与稠密性，再返回只含已声明字段的普通对象快照交给原解析器。
 *
 * 原解析器直接用属性访问，且 pending 的 `every` 会跳过空槽；因此先要求：
 * - 台账、线、接点、basis 都是普通对象，所需键都是自身键；
 * - lines / checkpoints / pending 必须稠密，线与接点总数不超过 40 / 1200；
 * - projectId、branchId、basis.chapterId 是合法编号（无控制/行分隔符、无首尾空白）；
 * - pending 为 null 或至多 6 项的稠密数组。
 * 额外字段（含可能的 getter）不读取、不复制；返回的快照只用于校验与选线，
 * 交给 `traceLineImpact` 的仍是完整原始台账。
 */
function inspectLedger(raw: unknown): unknown | undefined {
  if (!isPlainObject(raw)) return undefined;
  if (!Object.hasOwn(raw, 'version') || !Object.hasOwn(raw, 'projectId') || !Object.hasOwn(raw, 'lines')) return undefined;
  const version = own(raw, 'version');
  const projectId = own(raw, 'projectId');
  if (!isLabel(projectId)) return undefined;
  const rawLines = denseItems(own(raw, 'lines'), MAX_LEDGER_LINES);
  if (rawLines === undefined) return undefined;

  const lines: unknown[] = [];
  let total = 0;
  for (const rawLine of rawLines) {
    if (!isPlainObject(rawLine)) return undefined;
    if (!Object.hasOwn(rawLine, 'id') || !Object.hasOwn(rawLine, 'title') || !Object.hasOwn(rawLine, 'checkpoints')) return undefined;
    const rawCheckpoints = denseItems(own(rawLine, 'checkpoints'), MAX_LEDGER_CHECKPOINTS);
    if (rawCheckpoints === undefined || rawCheckpoints.length === 0) return undefined;
    total += rawCheckpoints.length;
    if (total > MAX_LEDGER_CHECKPOINTS) return undefined;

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
 * 按绑定接点向前查某旧章可能牵动的显式情节线（只读、不改台账、不推断因果）。
 *
 * @param scope 主控构造的只读依赖；不从模型取得，不作结果透传。
 * @param input 未知形状的业务输入；仅接受 `{fromOrder}` 且为正安全整数。
 * @returns 成功 `{ok:true,action:'lines',lines:[{latestOrder,pending,needsCheck,checks}]}`；
 *   失败只有 `{ok:false,code}`（invalid/scope/stale/read/limit/no_ledger）。
 */
export async function readDeskLines(scope: DeskLinesScope, input: unknown): Promise<DeskLinesResult> {
  // 1) 业务参数：第一处 await 前校验并复制；非法零读。
  let fromOrderValue: number;
  try {
    const parsedInput = parseInput(input);
    if (parsedInput === undefined) return fail('invalid');
    fromOrderValue = parsedInput.fromOrder;
  } catch {
    // 恶意 getter/Proxy 等异常不越界，按坏输入处理。
    return fail('invalid');
  }

  // 2) 第一处 await 前固定依赖与范围快照；之后不再回读 scope 的 source/index。
  const scopeValue: unknown = scope;
  if (scopeValue === null || typeof scopeValue !== 'object') return fail('scope');
  const rawScope = scopeValue as PlainRecord;
  let rawSource: unknown;
  let rawIndex: unknown;
  try {
    rawSource = rawScope.source;
    rawIndex = rawScope.index;
  } catch {
    return fail('scope');
  }
  if (rawSource === null || typeof rawSource !== 'object' || rawIndex === null || typeof rawIndex !== 'object') return fail('scope');

  let sourceSnap: SourceSnapshot | undefined;
  let indexSnap: IndexSnapshot | undefined;
  try {
    sourceSnap = inspectSource(rawSource);
    indexSnap = inspectIndex(rawIndex);
  } catch {
    return fail('invalid');
  }
  if (sourceSnap === undefined || indexSnap === undefined) return fail('invalid');
  const source = sourceSnap;
  const index = indexSnap;

  let ports: BoundPorts | undefined;
  try {
    ports = capturePorts(rawScope);
  } catch {
    return fail('read');
  }
  if (ports === undefined) return fail('read');

  // 3) 绑定范围：项目、源支线、前章三项、起点章与截止；全部先于读台账。
  if (source.projectId !== index.projectId) return fail('scope');
  if (!index.branchIds.has(source.branchId)) return fail('scope');
  const predecessor = index.chaptersById.get(source.predecessor.chapterId);
  if (predecessor === undefined
    || predecessor.branchId !== source.branchId
    || predecessor.order !== source.predecessor.order
    || predecessor.revisionId !== source.predecessor.revisionId) {
    return fail('scope');
  }
  const throughOrder = source.predecessor.order;
  if (fromOrderValue > throughOrder) return fail('scope');
  // 被改的旧章只取 index 里同支线、实际章序等于 fromOrder 的正式章；未采用试稿不在 index 中。
  const edited = index.chaptersByBranchOrder.get(source.branchId)?.get(fromOrderValue);
  if (edited === undefined) return fail('scope');

  // 4) 台账只读一次；null 是 no_ledger，受信异常按白名单 .code 映射。
  let rawLedger: unknown;
  try {
    rawLedger = await ports.ledger.call(ports.scopeHost);
  } catch (error) {
    return fail(mappedThrown(error));
  }
  if (rawLedger === null) return fail('no_ledger');

  // 5) 台账：先自检结构/稠密/编号，再由原 parsePlotlineLedger 校验真实形状；坏台账整份 invalid。
  let ledgerSnapshot: unknown;
  try {
    ledgerSnapshot = inspectLedger(rawLedger);
  } catch {
    return fail('invalid');
  }
  if (ledgerSnapshot === undefined) return fail('invalid');
  let parsedLedger: PlotlineLedger;
  try {
    const parsed = parsePlotlineLedger(ledgerSnapshot);
    if (!parsed.ok) return fail('invalid');
    parsedLedger = parsed.ledger;
  } catch {
    return fail('invalid');
  }
  // 结构全好后才判台账是否属于当前作品；异项目 scope。
  if (parsedLedger.projectId !== index.projectId) return fail('scope');

  // 6) 选线：只看显式支线与接点章序；接点依据是否有效都不丢线。保持原台账相对顺序。
  const selectedLines: { readonly ledgerIndex: number; readonly line: PlotlineLedgerLine }[] = [];
  for (const [ledgerIndex, line] of parsedLedger.lines.entries()) {
    if (line.checkpoints.some(checkpoint => checkpoint.branchId === source.branchId && checkpoint.chapterOrder === fromOrderValue)) {
      selectedLines.push({ ledgerIndex, line });
    }
  }
  if (selectedLines.length > MAX_MATCHED_LINES) return fail('limit');

  // 7) 所需章：被改旧章 + 这些线 fromOrder..截止 内同支接点的依据章（含缺失/别支/未来引用）。
  const neededIds = new Set<string>();
  neededIds.add(edited.id);
  for (const { line } of selectedLines) {
    for (const checkpoint of line.checkpoints) {
      if (checkpoint.branchId !== source.branchId) continue;
      if (checkpoint.chapterOrder < fromOrderValue || checkpoint.chapterOrder > throughOrder) continue;
      neededIds.add(checkpoint.basis.chapterId);
    }
  }
  if (neededIds.size > MAX_NEEDED_CHAPTERS) return fail('limit');

  // 8) 可读章：索引里同支、且不晚于截止的章；未来/别支/索引无章不读，留待 08 列待核。
  const toRead: IndexChapter[] = [];
  for (const id of neededIds) {
    const chapter = index.chaptersById.get(id);
    if (chapter === undefined) continue;
    if (chapter.branchId !== source.branchId || chapter.order > throughOrder) continue;
    toRead.push(chapter);
  }
  toRead.sort((left, right) => left.order - right.order || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));

  // 9) 逐章读取：核返回身份、LF 归一、用原 HasherPort 重算真实摘要；漂移整份 stale。
  const chaptersForTrace: { readonly chapterId: string; readonly order: number; readonly revisionId: string; readonly text: string }[] = [];
  for (const chapter of toRead) {
    let rawRead: unknown;
    try {
      rawRead = await ports.chapter.call(ports.scopeHost, chapter.id);
    } catch (error) {
      return fail(mappedThrown(error));
    }
    // 只对同支、不晚于截止的索引章发起读取；受信端口若仍返回 null，不得当缺章静默跳过。
    if (rawRead === null) return fail('stale');
    let read: ChapterRead | undefined;
    try {
      read = inspectChapterRead(rawRead);
    } catch {
      return fail('read');
    }
    if (read === undefined) return fail('read');
    if (read.chapterId !== chapter.id || read.revisionId !== chapter.revisionId) return fail('stale');
    const text = read.text.replace(/\r\n?/gu, '\n');
    let digest: unknown;
    try {
      digest = await ports.sha256.call(ports.hasherHost, text);
    } catch {
      return fail('read');
    }
    if (typeof digest !== 'string' || !REVISION_ID.test(digest)) return fail('read');
    if (digest !== chapter.revisionId) return fail('stale');
    chaptersForTrace.push({ chapterId: chapter.id, order: chapter.order, revisionId: chapter.revisionId, text });
  }

  // 10) 完整原始台账交给 08：保留输入身份（project/branch/version/edited/台账原样），
  // 只把本支、范围内且核过哈希的章切片送进去。
  let traced: ReturnType<typeof traceLineImpact>;
  try {
    traced = traceLineImpact({
      versionId: source.versionId,
      expectedVersionId: source.versionId,
      projectId: index.projectId,
      branchId: source.branchId,
      throughOrder,
      edited: { chapterId: edited.id, order: edited.order, revisionId: edited.revisionId },
      chapters: chaptersForTrace,
      ledger: rawLedger,
    });
  } catch {
    return fail('invalid');
  }
  if (!traced.ok) {
    // 结构已全部校验；此时 08 的 stale 只可能来自台账/作品身份不一致（异项目或身份漂移）。
    return fail(traced.code === 'stale' ? 'scope' : 'invalid');
  }
  if (traced.lines.length > MAX_MATCHED_LINES) return fail('limit');

  // 11) 输出只按白名单重建：不输出 08 的原下标、步内偏移、其它线数量、标题、待办内容或后续章。
  const ordersByLine = parsedLedger.lines.map(line => line.checkpoints.map(checkpoint => checkpoint.chapterOrder));
  const selectedIndices = new Set(selectedLines.map(entry => entry.ledgerIndex));
  const resultLines: DeskLinesLine[] = [];
  let totalChecks = 0;
  for (const tracedLine of traced.lines) {
    if (!selectedIndices.has(tracedLine.index)) return fail('invalid');
    const orders = ordersByLine[tracedLine.index];
    if (orders === undefined) return fail('invalid');
    // latestOrder：截止时最后显式接点的章序（08 的 latestIndex 是接点原下标，仅内部使用）。
    const latestOrder = orders[tracedLine.latestIndex];
    if (latestOrder === undefined) return fail('invalid');

    const checks: DeskLinesCheck[] = [];
    for (const step of tracedLine.steps) {
      const order = orders[step.index];
      if (order === undefined) return fail('invalid');
      // 保留所有非 unique 步骤，并另含当前最后一步；最后一步若已是非 unique 不重复。
      const keep = step.check !== 'unique' || step.index === tracedLine.latestIndex;
      if (!keep) continue;
      if (step.check === 'unique') {
        if (step.point === null) return fail('invalid');
        checks.push({ order, check: 'unique', line: step.point.line });
      } else {
        checks.push({ order, check: step.check, line: null });
      }
    }
    checks.sort((left, right) => left.order - right.order);
    totalChecks += checks.length;
    resultLines.push({
      latestOrder,
      pending: tracedLine.pending,
      needsCheck: tracedLine.needsCheck,
      checks,
    });
  }
  if (totalChecks > MAX_OUTPUT_CHECKS) return fail('limit');

  return { ok: true, action: 'lines', lines: resultLines };
}
