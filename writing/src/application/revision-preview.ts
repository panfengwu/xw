/**
 * 并行 11｜旧章改写影响预检（只读、无副作用）。
 *
 * 只读指定项目的一份索引、索引指定的目标章正文和同项目的一本情节线台账；
 * 按共用契约调用 C/R/D/L 四条领域线，把内部 Touch 的 at 回查到直接依据，
 * 用原 locatePreviewBasis 比对旧文与新拟稿，统一返回可核对的影响清单。
 *
 * 边界：
 * - 输入结构非法零读取；先固定业务输入、会话、工作区对象、rootDisplay 与读/哈希
 *   方法，之后不再重读可变请求；只用 workspace.readText 与 hasher.sha256。
 * - 成功前重读同样三个路径，核对索引/台账原始字符串、目标章 LF 文本与摘要、
 *   上下文未变；任一漂移整份 stale。
 * - 不注册工具、不写文件、不输出 at、正文、引句、编号、标题、诊断或路径。
 * - 合并结果最多 256 项、合计最多 1024 个 laterOrders 数字，超限整份 limit。
 */

import type { CallContext, FileRead, HasherPort, WorkspacePort } from './ports.js';
import type { ProjectIndex } from '../domain/project.js';
import {
  indexPath,
  isRevisionId,
  joinPath,
  normalizeProjectDir,
  normalizeRelativePath,
  parseProjectIndex,
} from '../domain/project.js';
import {
  MAX_PLOTLINE_LEDGER_CHARS,
  PLOTLINE_LEDGER_PATH,
  parsePlotlineLedger,
} from '../domain/plotline-ledger.js';
import type { PlotlineLedger } from '../domain/plotline-ledger.js';
import { locatePreviewBasis } from '../domain/preview-location.js';
import { collectKnowledgeTouches } from '../domain/revision-knowledge.js';
import { collectRelationTouches } from '../domain/revision-relations.js';
import { collectWorldTouches } from '../domain/revision-world.js';
import { collectLineTouches } from '../domain/revision-lines.js';

/** 对外固定失败码。 */
type FailureCode = 'invalid' | 'scope' | 'stale' | 'read' | 'limit';

/** 失败只给固定码，不带诊断。 */
interface Failure {
  readonly ok: false;
  readonly code: FailureCode;
}

/** 对外一条待核项：不回显 at，也不回显正文或引句。 */
interface OutputItem {
  readonly kind: string;
  readonly state: string;
  readonly beforeLine: number | null;
  readonly afterLine: number | null;
  readonly laterOrders: readonly number[];
}

/** 成功精确回包。 */
interface Success {
  readonly ok: true;
  readonly order: number;
  readonly changed: boolean;
  readonly ledger: 'absent' | 'present';
  readonly items: readonly OutputItem[];
}

type PreviewResult = Success | Failure;

/** 已校验的业务输入副本。 */
interface ParsedRequest {
  readonly projectId: string;
  readonly branchId: string;
  readonly chapterId: string;
  readonly revisionId: string;
  readonly throughOrder: number;
  readonly proposedText: string;
  readonly projectDir: string;
}

type InputParse = { readonly ok: true; readonly request: ParsedRequest } | Failure;

interface Runtime {
  readonly sessionId: string;
  readonly workspace: WorkspacePort;
  readonly rootDisplay: string;
  readonly readText: (relPath: string) => Promise<FileRead>;
  readonly sha256: (text: string) => Promise<string>;
}

type LaneGroup = 'C' | 'R' | 'D' | 'L';
type LaneCode = 'invalid' | 'scope' | 'stale' | 'limit';

interface LaneTouch {
  readonly kind: string;
  readonly at: number;
  readonly laterOrders: readonly number[];
}

type LaneOutcome =
  | { readonly ok: true; readonly items: readonly LaneTouch[] }
  | { readonly ok: false; readonly code: LaneCode };

interface BasisView {
  readonly chapterId: string;
  readonly revisionId: string;
  readonly quote: string;
}

type ReadOutcome =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly kind: 'not_found' | 'not_a_file' | 'io' };

const MAX_ID_UNITS = 200;
const MAX_PROPOSED_TEXT_UNITS = 1_000_000;
const MAX_ITEMS = 256;
const MAX_LATER_ORDERS_TOTAL = 1024;
const MAX_LANE_ITEMS = 128;
const MAX_TOUCH_LATER_ORDERS = 64;
const REQUIRED_INPUT_KEYS = ['projectId', 'branchId', 'chapterId', 'revisionId', 'throughOrder', 'proposedText'] as const;
const ALLOWED_INPUT_KEYS: ReadonlySet<string> = new Set([...REQUIRED_INPUT_KEYS, 'projectDir']);
const FORBIDDEN_IN_LABEL = /[\p{Cc}\u2028\u2029]/u;
const CONTROL_DIRECTORY = indexPath().split('/')[0] ?? '.writing';
const LANE_KINDS: Readonly<Record<LaneGroup, ReadonlySet<string>>> = {
  C: new Set(['acquired', 'knowledge_update']),
  R: new Set(['attitude', 'awareness_update', 'cause_link']),
  D: new Set(['holder', 'holding_state', 'promise_start', 'promise_update']),
  L: new Set(['checkpoint']),
};

function fail(code: FailureCode): Failure {
  return { ok: false, code };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  try {
    const prototype: unknown = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
  } catch {
    return false;
  }
}

/** 编号：非空、无首尾空白、无控制字符/行段分隔符、最多 200 个 JS 单元。 */
function isCleanId(value: unknown): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= MAX_ID_UNITS
    && value.trim() === value
    && !FORBIDDEN_IN_LABEL.test(value);
}

/** 章序：正安全整数。 */
function isPositiveOrder(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

/** 检测孤立代理项；成对代理项按一个字符正常通过。 */
function hasLoneSurrogate(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = index + 1 < text.length ? text.charCodeAt(index + 1) : 0;
      if (next < 0xdc00 || next > 0xdfff) return true;
      index += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

/** 正文换行规范化：CRLF 与单独 CR 各规范为一个 LF；不裁边、不补换行。 */
function toLf(text: string): string {
  return text.replace(/\r\n?/gu, '\n');
}

/**
 * 校验 input 的精确形状并复制业务字段；不读盘、不触发属性访问。
 * @param input 未知输入。
 * @returns 已校验请求，或固定失败码。
 */
function parseRequest(input: unknown): InputParse {
  if (!isPlainObject(input)) return fail('invalid');
  let names: string[];
  try {
    if (Object.getOwnPropertySymbols(input).length > 0) return fail('invalid');
    names = Object.getOwnPropertyNames(input);
  } catch {
    return fail('invalid');
  }
  const values = new Map<string, unknown>();
  for (const name of names) {
    if (!ALLOWED_INPUT_KEYS.has(name)) return fail('invalid');
    let descriptor: PropertyDescriptor | undefined;
    try {
      descriptor = Object.getOwnPropertyDescriptor(input, name);
    } catch {
      return fail('invalid');
    }
    if (descriptor === undefined || descriptor.enumerable !== true || !('value' in descriptor)) {
      return fail('invalid');
    }
    values.set(name, descriptor.value);
  }
  for (const key of REQUIRED_INPUT_KEYS) {
    if (!values.has(key)) return fail('invalid');
  }

  const projectId = values.get('projectId');
  const branchId = values.get('branchId');
  const chapterId = values.get('chapterId');
  const revisionId = values.get('revisionId');
  const throughOrder = values.get('throughOrder');
  const proposedText = values.get('proposedText');
  if (!isCleanId(projectId)) return fail('invalid');
  if (!isCleanId(branchId)) return fail('invalid');
  if (!isCleanId(chapterId)) return fail('invalid');
  if (!isRevisionId(revisionId)) return fail('invalid');
  if (!isPositiveOrder(throughOrder)) return fail('invalid');
  if (typeof proposedText !== 'string') return fail('invalid');
  if (proposedText.length > MAX_PROPOSED_TEXT_UNITS) return fail('limit');
  if (!/\S/u.test(proposedText) || hasLoneSurrogate(proposedText)) return fail('invalid');

  let projectDir = '.';
  if (values.has('projectDir')) {
    const rawDir = values.get('projectDir');
    if (typeof rawDir !== 'string') return fail('invalid');
    const normalizedDir = normalizeProjectDir(rawDir);
    if (!normalizedDir.ok) return fail('invalid');
    projectDir = normalizedDir.path;
  }

  return {
    ok: true,
    request: {
      projectId,
      branchId,
      chapterId,
      revisionId,
      throughOrder,
      proposedText,
      projectDir,
    },
  };
}

/**
 * 在第一处 await 前固定本次会话、工作区对象、rootDisplay 与读写方法。
 * @param deps 应用依赖。
 * @param ctx 调用上下文。
 * @returns 固定的运行时对象，或 undefined。
 */
function captureRuntime(deps: unknown, ctx: unknown): Runtime | undefined {
  try {
    const d = deps as { readonly hasher?: HasherPort } | null | undefined;
    const c = ctx as CallContext | null | undefined;
    const hasher = d?.hasher;
    const workspace = c?.workspace;
    if (hasher === undefined || hasher === null || typeof hasher.sha256 !== 'function') return undefined;
    if (workspace === undefined || workspace === null || typeof workspace.readText !== 'function') return undefined;
    const sessionId = c?.sessionId;
    const rootDisplay = workspace.rootDisplay;
    if (!isCleanId(sessionId) || typeof rootDisplay !== 'string' || rootDisplay.trim().length === 0) return undefined;
    return {
      sessionId,
      workspace,
      rootDisplay,
      readText: workspace.readText.bind(workspace),
      sha256: hasher.sha256.bind(hasher),
    };
  } catch {
    return undefined;
  }
}

/** 每个等待点恢复后先核现场，不能等换过的目录或会话又切回来才作一次比较。 */
function sameContext(ctx: unknown, runtime: Runtime): boolean {
  try {
    const current = ctx as CallContext;
    return current.sessionId === runtime.sessionId
      && current.workspace === runtime.workspace
      && runtime.workspace.rootDisplay === runtime.rootDisplay;
  } catch {
    return false;
  }
}

/**
 * 旧解析器为兼容历史索引会裁边或迁移投影。预检不能由此把错号、错人、错支接成一条线。
 * 在已完成形状解析的情况下，只复核本支关联需要的原始身份字段，不改变公共解析器。
 */
function exactRecordIdentities(raw: unknown, branchId: string): boolean {
  if (!isPlainObject(raw)) return false;
  if (raw.storyRecords === undefined && Array.isArray(raw.storyState) && raw.storyState.length > 0) {
    // 只有旧状态投影，无法区分同名物件的稳定身份，不能按名字回造跨章关系。
    return false;
  }
  for (const table of [raw.knowledgeRecords, raw.relationshipRecords, raw.storyRecords]) {
    if (table === undefined) continue;
    if (!Array.isArray(table)) return false;
    for (const row of table as readonly unknown[]) {
      if (!isPlainObject(row)) return false;
      if (typeof row.branchId !== 'string' || row.branchId.trim() !== branchId) continue;
      if (row.branchId !== branchId || !isCleanId(row.recordId)
        || !isPlainObject(row.basis) || !isCleanId(row.basis.chapterId)
        || (row.previousRecordId !== undefined && !isCleanId(row.previousRecordId))) return false;
      if (row.kind === 'knowledge') {
        if (!isCleanId(row.knowledgeId) || !isCleanId(row.holder)) return false;
      } else if (row.kind === 'relationship') {
        if (!isCleanId(row.relationshipId) || !isCleanId(row.holder) || !isCleanId(row.target)
          || (row.causeChapterId !== undefined && !isCleanId(row.causeChapterId))) return false;
      } else if (row.kind === 'holding') {
        if (row.holdingId !== undefined && !isCleanId(row.holdingId)) return false;
        if (!isPlainObject(row.changes)
          || (row.changes.holder !== undefined && !isCleanId(row.changes.holder))) return false;
      } else if (row.kind === 'promise') {
        if (!isCleanId(row.promiseId) || !isCleanId(row.promisor) || !isCleanId(row.promisee)) return false;
      }
    }
  }
  return true;
}

/** 一次读文件，把所有异常投影为固定 I/O 或缺失分类。 */
async function readOnce(readText: Runtime['readText'], relPath: string): Promise<ReadOutcome> {
  try {
    const read = await readText(relPath);
    if (read.ok === true) {
      if (typeof read.text !== 'string') return { ok: false, kind: 'io' };
      return { ok: true, text: read.text };
    }
    if (read.ok === false) {
      const code = read.code;
      if (code === 'not_found' || code === 'not_a_file' || code === 'io') return { ok: false, kind: code };
    }
    return { ok: false, kind: 'io' };
  } catch {
    return { ok: false, kind: 'io' };
  }
}

/** 一次哈希，异常或非版本号格式按端口异常处理。 */
async function hashOnce(sha256: Runtime['sha256'], text: string): Promise<string | undefined> {
  try {
    const digest = await sha256(text);
    return typeof digest === 'string' && isRevisionId(digest) ? digest : undefined;
  } catch {
    return undefined;
  }
}

/** 把一条线的结果收窄成固定内部形状；不信任外部返回值。 */
function normalizeLaneOutcome(raw: unknown, group: LaneGroup): LaneOutcome {
  try {
    if (!isPlainObject(raw)) return { ok: false, code: 'invalid' };
    const okValue = raw.ok;
    if (okValue === false) {
      const code = raw.code;
      if (code === 'invalid' || code === 'scope' || code === 'stale' || code === 'limit') {
        return { ok: false, code };
      }
      return { ok: false, code: 'invalid' };
    }
    if (okValue !== true) return { ok: false, code: 'invalid' };
    const rawItems = raw.items;
    if (!Array.isArray(rawItems)) return { ok: false, code: 'invalid' };
    if (rawItems.length > MAX_LANE_ITEMS) return { ok: false, code: 'limit' };
    const allowedKinds = LANE_KINDS[group];
    const items: LaneTouch[] = [];
    for (const rawItem of rawItems) {
      if (!isPlainObject(rawItem)) return { ok: false, code: 'invalid' };
      const kind = rawItem.kind;
      if (typeof kind !== 'string' || !allowedKinds.has(kind)) return { ok: false, code: 'invalid' };
      const at = rawItem.at;
      if (typeof at !== 'number' || !Number.isSafeInteger(at) || at < 0) return { ok: false, code: 'invalid' };
      const rawLater = rawItem.laterOrders;
      if (!Array.isArray(rawLater)) return { ok: false, code: 'invalid' };
      if (rawLater.length > MAX_TOUCH_LATER_ORDERS) return { ok: false, code: 'limit' };
      const laterOrders: number[] = [];
      for (const order of rawLater) {
        if (typeof order !== 'number' || !Number.isSafeInteger(order) || order < 1) {
          return { ok: false, code: 'invalid' };
        }
        const previous = laterOrders[laterOrders.length - 1];
        if (previous !== undefined && order <= previous) return { ok: false, code: 'invalid' };
        laterOrders.push(order);
      }
      items.push({ kind, at, laterOrders });
    }
    return { ok: true, items };
  } catch {
    return { ok: false, code: 'invalid' };
  }
}

/** 校验目标章正文路径：规范投影、在目标支线目录内，且不是控制文件树。 */
function isSafeChapterPath(file: string, branchDir: string): boolean {
  const normalized = normalizeRelativePath(file);
  if (!normalized.ok || normalized.path !== file) return false;
  if (!file.startsWith(`${branchDir}/`)) return false;
  return !file.split('/').some(segment => segment.toLowerCase() === CONTROL_DIRECTORY);
}

/** 该组 at 是否能在原表/台账找到对应位置。 */
function hasTouchAt(group: LaneGroup, at: number, index: ProjectIndex, ledger: PlotlineLedger | null): boolean {
  switch (group) {
    case 'C':
      return at >= 0 && at < index.knowledgeRecords.length;
    case 'R':
      return at >= 0 && at < index.relationshipRecords.length;
    case 'D':
      return at >= 0 && at < index.storyRecords.length;
    case 'L':
      return ledger !== null && at >= 0 && at < ledger.lines.length;
    default:
      return false;
  }
}

/** 按本组 at 回查直接依据；L 取该线在目标支线、目标章序的唯一接点。 */
function resolveBasis(
  group: LaneGroup,
  at: number,
  index: ProjectIndex,
  ledger: PlotlineLedger | null,
  branchId: string,
  targetOrder: number,
): BasisView | undefined {
  switch (group) {
    case 'C': {
      const record = index.knowledgeRecords[at];
      return record === undefined ? undefined : record.basis;
    }
    case 'R': {
      const record = index.relationshipRecords[at];
      return record === undefined ? undefined : record.basis;
    }
    case 'D': {
      const record = index.storyRecords[at];
      return record === undefined ? undefined : record.basis;
    }
    case 'L': {
      if (ledger === null) return undefined;
      const line = ledger.lines[at];
      if (line === undefined) return undefined;
      const checkpoint = line.checkpoints.find(item => item.branchId === branchId && item.chapterOrder === targetOrder);
      return checkpoint?.basis;
    }
    default:
      return undefined;
  }
}

/**
 * 内部主流程：校验、读取、调四线、回查与重读。
 * @param deps 应用依赖。
 * @param ctx 调用上下文。
 * @param input 未知输入。
 * @returns 固定成功或失败形状。
 */
async function runPreview(deps: unknown, ctx: unknown, input: unknown): Promise<PreviewResult> {
  const parsedInput = parseRequest(input);
  if (!parsedInput.ok) return parsedInput;
  const request = parsedInput.request;

  const runtime = captureRuntime(deps, ctx);
  if (runtime === undefined) return fail('invalid');

  const indexRel = joinPath(request.projectDir, indexPath());
  const ledgerRel = joinPath(request.projectDir, PLOTLINE_LEDGER_PATH);

  // 1) 读取并核对索引、项目、支线、目标章、截止章序与目标正文路径。
  const indexRead = await readOnce(runtime.readText, indexRel);
  if (!sameContext(ctx, runtime)) return fail('stale');
  if (!indexRead.ok) return fail(indexRead.kind === 'not_found' ? 'scope' : 'read');
  const indexText = indexRead.text;
  let rawIndex: unknown;
  try {
    rawIndex = JSON.parse(indexText) as unknown;
  } catch {
    return fail('invalid');
  }
  const parsedIndex = parseProjectIndex(rawIndex);
  if (!parsedIndex.ok) return fail('invalid');
  const index = parsedIndex.index;

  if (index.projectId !== request.projectId) return fail('scope');
  const branchMatches = index.branches.filter(branch => branch.id === request.branchId);
  if (branchMatches.length !== 1) return fail('scope');
  const branch = branchMatches[0];
  if (branch === undefined) return fail('scope');
  const targetMatches = index.chapters.filter(chapter => chapter.id === request.chapterId);
  if (targetMatches.length !== 1) return fail('scope');
  const target = targetMatches[0];
  if (target === undefined) return fail('scope');
  if (target.branchId !== request.branchId) return fail('scope');
  if (target.order > request.throughOrder) return fail('scope');
  const cutoffMatches = index.chapters.filter(
    chapter => chapter.branchId === request.branchId && chapter.order === request.throughOrder,
  );
  if (cutoffMatches.length !== 1) return fail('scope');
  if (!isSafeChapterPath(target.file, branch.dir)) return fail('scope');
  if (target.revisionId !== request.revisionId) return fail('stale');
  if (!exactRecordIdentities(rawIndex, request.branchId)) return fail('invalid');

  // 2) 只读索引指定的目标章正文，验真实修订；不读其他章。
  const chapterRel = joinPath(request.projectDir, target.file);
  const chapterRead = await readOnce(runtime.readText, chapterRel);
  if (!sameContext(ctx, runtime)) return fail('stale');
  if (!chapterRead.ok) return fail(chapterRead.kind === 'io' ? 'read' : 'stale');
  const oldLf = toLf(chapterRead.text);
  const oldHash = await hashOnce(runtime.sha256, oldLf);
  if (!sameContext(ctx, runtime)) return fail('stale');
  if (oldHash === undefined) return fail('read');
  if (oldHash !== target.revisionId || oldHash !== request.revisionId) return fail('stale');
  const proposedLf = toLf(request.proposedText);

  // 3) 读同项目台账：只有 not_found 算未配置；坏内容 invalid、超长 limit。
  const ledgerRead = await readOnce(runtime.readText, ledgerRel);
  if (!sameContext(ctx, runtime)) return fail('stale');
  let ledger: PlotlineLedger | null = null;
  let ledgerText: string | null = null;
  if (!ledgerRead.ok) {
    if (ledgerRead.kind !== 'not_found') return fail('read');
  } else {
    if (ledgerRead.text.length > MAX_PLOTLINE_LEDGER_CHARS) return fail('limit');
    ledgerText = ledgerRead.text;
    let rawLedger: unknown;
    try {
      rawLedger = JSON.parse(ledgerRead.text.replace(/^\uFEFF/u, '')) as unknown;
    } catch {
      return fail('invalid');
    }
    const parsedLedger = parsePlotlineLedger(rawLedger);
    if (!parsedLedger.ok) return fail('invalid');
    ledger = parsedLedger.ledger;
  }

  // 4) 按 C、R、D、L 顺序各调用一次真实领域线，传同一份只读 scope。
  const scope = {
    index,
    ledger,
    branchId: request.branchId,
    chapterId: request.chapterId,
    throughOrder: request.throughOrder,
  };
  const lanes: { readonly group: LaneGroup; readonly result: LaneOutcome }[] = [];
  const invoke = (group: LaneGroup, run: () => unknown): void => {
    let raw: unknown;
    try {
      raw = run();
    } catch {
      raw = undefined;
    }
    lanes.push({ group, result: normalizeLaneOutcome(raw, group) });
  };
  invoke('C', () => collectKnowledgeTouches(scope));
  invoke('R', () => collectRelationTouches(scope));
  invoke('D', () => collectWorldTouches(scope));
  invoke('L', () => collectLineTouches(scope));

  for (const lane of lanes) {
    if (!lane.result.ok) return fail(lane.result.code);
  }

  let itemCount = 0;
  let laterCount = 0;
  for (const lane of lanes) {
    if (!lane.result.ok) continue;
    itemCount += lane.result.items.length;
    if (itemCount > MAX_ITEMS) return fail('limit');
    for (const touch of lane.result.items) {
      for (const order of touch.laterOrders) {
        if (order <= target.order || order > request.throughOrder) return fail('invalid');
      }
      laterCount += touch.laterOrders.length;
      if (laterCount > MAX_LATER_ORDERS_TOTAL) return fail('limit');
    }
  }

  // 5) 只按各组 at 回查直接依据；用原定位器核对旧文并比对拟稿。
  const items: OutputItem[] = [];
  const oldSpots = new Map<string, ReturnType<typeof locatePreviewBasis>>();
  const newSpots = new Map<string, ReturnType<typeof locatePreviewBasis>>();
  for (const lane of lanes) {
    if (!lane.result.ok) continue;
    for (const touch of lane.result.items) {
      if (!hasTouchAt(lane.group, touch.at, index, ledger)) return fail('invalid');
      let state: string;
      let beforeLine: number | null = null;
      let afterLine: number | null = null;
      if (touch.kind === 'cause_link') {
        state = 'linked';
      } else {
        const basis = resolveBasis(lane.group, touch.at, index, ledger, request.branchId, target.order);
        if (basis === undefined) return fail('invalid');
        if (basis.chapterId !== request.chapterId || basis.revisionId !== oldHash) {
          state = 'prior_unverified';
        } else {
          let oldSpot = oldSpots.get(basis.quote);
          if (oldSpot === undefined) {
            oldSpot = locatePreviewBasis(oldLf, basis.quote);
            oldSpots.set(basis.quote, oldSpot);
          }
          if (oldSpot.match !== 'unique' || oldSpot.points[0] === undefined) {
            state = 'prior_unverified';
          } else {
            beforeLine = oldSpot.points[0].line;
            let newSpot = newSpots.get(basis.quote);
            if (newSpot === undefined) {
              newSpot = locatePreviewBasis(proposedLf, basis.quote);
              newSpots.set(basis.quote, newSpot);
            }
            if (newSpot.match === 'unique' && newSpot.points[0] !== undefined) {
              state = 'unique_again';
              afterLine = newSpot.points[0].line;
            } else if (newSpot.match === 'missing') {
              state = 'removed';
            } else {
              state = 'repeated';
            }
          }
        }
      }
      items.push({
        kind: touch.kind,
        state,
        beforeLine,
        afterLine,
        laterOrders: touch.laterOrders.slice(),
      });
    }
  }

  // 6) 同样三个路径各复查一次。每一步确认仍在同一现场，发现漂移立即停止。
  const indexAgain = await readOnce(runtime.readText, indexRel);
  if (!sameContext(ctx, runtime)) return fail('stale');
  if (!indexAgain.ok) return fail(indexAgain.kind === 'io' ? 'read' : 'stale');
  if (indexAgain.text !== indexText) return fail('stale');

  const chapterAgain = await readOnce(runtime.readText, chapterRel);
  if (!sameContext(ctx, runtime)) return fail('stale');
  if (!chapterAgain.ok) return fail(chapterAgain.kind === 'io' ? 'read' : 'stale');
  const oldLfAgain = toLf(chapterAgain.text);
  if (oldLfAgain !== oldLf) return fail('stale');

  const ledgerAgain = await readOnce(runtime.readText, ledgerRel);
  if (!sameContext(ctx, runtime)) return fail('stale');
  if (ledgerAgain.ok) {
    if (ledgerText === null || ledgerAgain.text !== ledgerText) return fail('stale');
  } else if (ledgerAgain.kind === 'not_found') {
    if (ledgerText !== null) return fail('stale');
  } else {
    return fail(ledgerAgain.kind === 'io' ? 'read' : 'stale');
  }
  const hashAgain = await hashOnce(runtime.sha256, oldLfAgain);
  if (!sameContext(ctx, runtime)) return fail('stale');
  if (hashAgain === undefined) return fail('read');
  if (hashAgain !== oldHash || hashAgain !== target.revisionId) return fail('stale');

  return {
    ok: true,
    order: target.order,
    changed: proposedLf !== oldLf,
    ledger: ledger === null ? 'absent' : 'present',
    items,
  };
}

/**
 * 只读预检：拟改一章正文时，列出旧依据与需要回看的其他章位。
 * @param deps 应用依赖，只使用 hasher.sha256。
 * @param ctx 调用上下文，只使用 sessionId、workspace.rootDisplay、workspace.readText。
 * @param input 精确输入 `{projectId,branchId,chapterId,revisionId,throughOrder,proposedText,projectDir?}`。
 * @returns 成功 `{ok:true,order,changed,ledger,items}`；失败仅 `{ok:false,code}`。
 */
export async function previewRevisionImpact(
  deps: { readonly hasher: HasherPort },
  ctx: CallContext,
  input: unknown,
): Promise<PreviewResult> {
  try {
    return await runPreview(deps, ctx, input);
  } catch {
    return fail('invalid');
  }
}
