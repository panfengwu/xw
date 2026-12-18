/**
 * 并行 13｜人物离场后：readReturnContext 只读汇合入口。
 *
 * 把请求的一次“回来看看”所需的过去依据分开交给四条真实领域线（I 打算/感受、
 * K 本人所知、R 关系方向、D 在身承诺），再只读同支、截至章以内的那些正式章节，
 * 用原 locatePreviewBasis 逐条核对依据位置。只返回位置与状态，不判断今天的心意、
 * 不推断幕后经历、不投递、不写盘、不注册工具。
 *
 * 边界：
 * - 入场先同步校验并复制全部输入（结构坏零读取）；结构坏 `invalid`。
 * - 只读 `.writing/project.json` 两次（开场一次、成功前复核一次）与命中依据所在
 *   的不同章节各一次；读数 = 2 + 命中不同章数；不扫目录、不读未命中章节。
 * - 缺索引/项目/支线/截止章、缺原生事件表、越过截止 → `scope`；索引或原始记录
 *   被旧解析器裁边/重建后错接、损坏 → `invalid`；依据章、修订、链、索引复核漂移
 *   或上下文切换 → `stale`；I/O 或哈希端口异常 → `read`；依据不唯一 → `missing` /
 *   `multiple`；章数或正文长度超限 → `limit`。
 * - 不缓存、不共享可变结果、不把正文/引文/路径/哈希/编号/下标带出。
 */

import type { CallContext, HasherPort } from './ports.js';
import type { ChapterRecord, ProjectIndex } from '../domain/project.js';
import {
  indexPath,
  isRevisionId,
  joinPath,
  normalizeProjectDir,
  normalizeRelativePath,
  parseProjectIndex,
} from '../domain/project.js';
import { locatePreviewBasis } from '../domain/preview-location.js';
import { locateReturnSignals } from '../domain/return-signals.js';
import { traceReturnKnowledge } from '../domain/return-knowledge.js';
import { traceReturnRelation } from '../domain/return-relation.js';
import { traceReturnObligation } from '../domain/return-obligation.js';

/** 对外失败码。 */
export type ReturnContextFailureCode = 'invalid' | 'scope' | 'stale' | 'read' | 'limit' | 'missing' | 'multiple';

/** 失败只给固定码。 */
export interface ReturnContextFailure {
  readonly ok: false;
  readonly code: ReturnContextFailureCode;
}

/** 一个依据在正式章节中的位置；线号按 LF 计、1 起。 */
export interface ReturnContextPosition {
  readonly order: number;
  readonly line: number;
}

/** 一条输入里标出的打算或感受（A 内部固定副本）。 */
export interface ReturnSignalInput {
  readonly kind: 'intention' | 'feeling';
  readonly actor: string;
  readonly branchId: string;
  readonly basis: {
    readonly chapterId: string;
    readonly revisionId: string;
    readonly quote: string;
  };
}

export interface ReturnContextSuccess {
  readonly ok: true;
  readonly throughOrder: number;
  readonly signals: readonly { readonly kind: 'intention' | 'feeling'; readonly at: ReturnContextPosition }[];
  readonly knowledge: {
    readonly acquisition: 'witnessed' | 'heard' | 'told' | 'guessed' | 'misbelieved' | 'unknown';
    readonly belief: 'believes' | 'doubts' | 'rejects' | 'unknown';
    readonly memory: 'remembers' | 'forgot' | 'uncertain' | 'unknown';
    readonly first: ReturnContextPosition;
    readonly latest: ReturnContextPosition;
  } | null;
  readonly relationship: {
    readonly aspect: 'trust' | 'respect' | 'affection' | 'fear' | 'resentment' | 'obligation' | 'other';
    readonly knownByTarget: 'yes' | 'no' | 'unknown';
    readonly first: ReturnContextPosition;
    readonly latest: ReturnContextPosition;
  } | null;
  readonly obligation: {
    readonly promiseKind: 'promise' | 'assignment';
    readonly role: 'promisor' | 'promisee';
    readonly status: 'open' | 'fulfilled' | 'broken' | 'waived';
    readonly first: ReturnContextPosition;
    readonly latest: ReturnContextPosition;
  } | null;
}

export type ReturnContextResult = ReturnContextSuccess | ReturnContextFailure;

type PlainRecord = Record<string, unknown>;

const MAX_ID_UNITS = 200;
const MAX_SIGNAL_QUOTE_UNITS = 600;
const MAX_CHAPTERS = 64;
const MAX_CHAPTER_UNITS = 1_000_000;
const MAX_CHAIN = 32;
const FORBIDDEN_IN_LABEL = /[\p{Cc}\u2028\u2029]/u;
/** 与旧 11 同口径：控制目录固定从索引路径首段取得；大小写变体也算控制目录。 */
const CONTROL_DIRECTORY = (indexPath().split('/')[0] ?? '.writing').toLowerCase();

const REQUEST_KEYS: ReadonlySet<string> = new Set([
  'projectId',
  'branchId',
  'throughOrder',
  'actor',
  'projectDir',
  'signals',
  'knowledgeId',
  'relationshipId',
  'promiseId',
]);
const REQUIRED_REQUEST_KEYS = ['projectId', 'branchId', 'throughOrder', 'actor'] as const;
const OPTION_KEYS = ['signals', 'knowledgeId', 'relationshipId', 'promiseId'] as const;
const SIGNAL_KEYS = ['kind', 'actor', 'branchId', 'basis'] as const;
const BASIS_KEYS = ['chapterId', 'revisionId', 'quote'] as const;

type SignalKind = 'intention' | 'feeling';
type KnowledgeAcquisition = 'witnessed' | 'heard' | 'told' | 'guessed' | 'misbelieved' | 'unknown';
type KnowledgeBelief = 'believes' | 'doubts' | 'rejects' | 'unknown';
type KnowledgeMemory = 'remembers' | 'forgot' | 'uncertain' | 'unknown';
type RelationshipAspect = 'trust' | 'respect' | 'affection' | 'fear' | 'resentment' | 'obligation' | 'other';
type RelationshipTargetKnowledge = 'yes' | 'no' | 'unknown';
type PromiseKind = 'promise' | 'assignment';
type PromiseStatus = 'open' | 'fulfilled' | 'broken' | 'waived';
type PromiseRole = 'promisor' | 'promisee';

const ACQUISITIONS: ReadonlySet<string> = new Set(['witnessed', 'heard', 'told', 'guessed', 'misbelieved', 'unknown']);
const BELIEFS: ReadonlySet<string> = new Set(['believes', 'doubts', 'rejects', 'unknown']);
const MEMORIES: ReadonlySet<string> = new Set(['remembers', 'forgot', 'uncertain', 'unknown']);
const ASPECTS: ReadonlySet<string> = new Set(['trust', 'respect', 'affection', 'fear', 'resentment', 'obligation', 'other']);
const TARGET_KNOWLEDGE: ReadonlySet<string> = new Set(['yes', 'no', 'unknown']);
const PROMISE_KINDS: ReadonlySet<string> = new Set(['promise', 'assignment']);
const PROMISE_STATUSES: ReadonlySet<string> = new Set(['open', 'fulfilled', 'broken', 'waived']);
const LINE_CODES: ReadonlySet<string> = new Set(['invalid', 'scope', 'stale', 'limit']);

function isAcquisition(value: unknown): value is KnowledgeAcquisition {
  return typeof value === 'string' && ACQUISITIONS.has(value);
}
function isBelief(value: unknown): value is KnowledgeBelief {
  return typeof value === 'string' && BELIEFS.has(value);
}
function isMemory(value: unknown): value is KnowledgeMemory {
  return typeof value === 'string' && MEMORIES.has(value);
}
function isAspect(value: unknown): value is RelationshipAspect {
  return typeof value === 'string' && ASPECTS.has(value);
}
function isTargetKnowledge(value: unknown): value is RelationshipTargetKnowledge {
  return typeof value === 'string' && TARGET_KNOWLEDGE.has(value);
}
function isPromiseKind(value: unknown): value is PromiseKind {
  return typeof value === 'string' && PROMISE_KINDS.has(value);
}
function isPromiseStatus(value: unknown): value is PromiseStatus {
  return typeof value === 'string' && PROMISE_STATUSES.has(value);
}

function fail(code: ReturnContextFailureCode): ReturnContextFailure {
  return { ok: false, code };
}

/** 普通对象：只接受 Object.prototype 或 null 原型；数组、类实例、日期等都不算。 */
function isPlainRecord(value: unknown): value is PlainRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  try {
    const prototype: unknown = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
  } catch {
    return false;
  }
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

/** 标识/人名：非空、≤200 JS 单元、首尾无空白、无 Cc/U+2028/2029/孤立代理项。 */
function isCleanLabel(value: unknown): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= MAX_ID_UNITS
    && value.trim() === value
    && !FORBIDDEN_IN_LABEL.test(value)
    && !hasLoneSurrogate(value);
}

/** 章序：正安全整数。 */
function isPositiveOrder(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

/**
 * 逐项读取自身数据描述符并复制：不接受符号、非枚举、访问器；不触发 getter。
 * 是否缺键/多键由调用方按允许键表判断。
 */
function ownDataEntries(value: unknown): Map<string, unknown> | undefined {
  try {
    if (!isPlainRecord(value)) return undefined;
    if (Object.getOwnPropertySymbols(value).length > 0) return undefined;
    const entries = new Map<string, unknown>();
    for (const name of Object.getOwnPropertyNames(value)) {
      const descriptor = Object.getOwnPropertyDescriptor(value, name);
      if (descriptor === undefined || descriptor.enumerable !== true || !('value' in descriptor)) return undefined;
      entries.set(name, descriptor.value);
    }
    return entries;
  } catch {
    return undefined;
  }
}

/** 精确键表：必须恰好给出这些键，且每个值都不是显式 undefined。 */
function exactEntries(value: unknown, keys: readonly string[]): Map<string, unknown> | undefined {
  const entries = ownDataEntries(value);
  if (entries === undefined || entries.size !== keys.length) return undefined;
  for (const key of keys) {
    if (!entries.has(key) || entries.get(key) === undefined) return undefined;
  }
  return entries;
}

/** 只接受稠密数组：0..length-1 都是可枚举自身数据项，无洞、无附键、无符号键。 */
function denseItems(value: unknown, min: number, max: number): readonly unknown[] | undefined {
  try {
    if (!Array.isArray(value)) return undefined;
    if (Object.getOwnPropertySymbols(value).length > 0) return undefined;
    if (Object.getOwnPropertyNames(value).length !== value.length + 1) return undefined;
    if (value.length < min || value.length > max) return undefined;
    const items: unknown[] = [];
    for (let index = 0; index < value.length; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, index);
      if (descriptor === undefined || descriptor.enumerable !== true || !('value' in descriptor)) return undefined;
      items.push(descriptor.value);
    }
    return items;
  } catch {
    return undefined;
  }
}

/** 信号原句：原始 1–600 单元、非空、无边缘空白；只把 CRLF/CR 规范为 LF；只允许 tab 与换行。 */
function normalizeSignalQuote(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  if (value.length < 1 || value.length > MAX_SIGNAL_QUOTE_UNITS) return undefined;
  if (value.trim() !== value) return undefined;
  const quote = value.replace(/\r\n?/gu, '\n');
  if (hasLoneSurrogate(quote)) return undefined;
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u2028\u2029]/u.test(quote)) return undefined;
  return quote;
}

interface SignalInput {
  readonly kind: SignalKind;
  readonly actor: string;
  readonly branchId: string;
  readonly basis: {
    readonly chapterId: string;
    readonly revisionId: string;
    readonly quote: string;
  };
}

interface ParsedRequest {
  readonly projectId: string;
  readonly branchId: string;
  readonly throughOrder: number;
  readonly actor: string;
  readonly projectDir: string;
  readonly signals: readonly SignalInput[] | null;
  readonly knowledgeId: string | undefined;
  readonly relationshipId: string | undefined;
  readonly promiseId: string | undefined;
}

/**
 * 同步校验并复制输入。任何非法形状、访问器、符号键、隐藏键、显式 undefined、
 * 数组洞或附键、越界、非法目录都返回 undefined；不读盘、不触碰依赖。
 */
function parseRequest(input: unknown): ParsedRequest | undefined {
  try {
    const entries = ownDataEntries(input);
    if (entries === undefined) return undefined;
    for (const [name, value] of entries) {
      if (!REQUEST_KEYS.has(name) || value === undefined) return undefined;
    }
    for (const key of REQUIRED_REQUEST_KEYS) {
      if (!entries.has(key)) return undefined;
    }
    if (!OPTION_KEYS.some(key => entries.has(key))) return undefined;

    const projectId = entries.get('projectId');
    const branchId = entries.get('branchId');
    const throughOrder = entries.get('throughOrder');
    const actor = entries.get('actor');
    if (!isCleanLabel(projectId) || !isCleanLabel(branchId) || !isCleanLabel(actor) || !isPositiveOrder(throughOrder)) {
      return undefined;
    }

    let projectDir = '.';
    if (entries.has('projectDir')) {
      const rawDir = entries.get('projectDir');
      if (typeof rawDir !== 'string') return undefined;
      const normalized = normalizeProjectDir(rawDir);
      if (!normalized.ok) return undefined;
      if (normalized.path.split('/').some(segment => segment.toLowerCase() === CONTROL_DIRECTORY)) return undefined;
      projectDir = normalized.path;
    }

    let signals: SignalInput[] | null = null;
    if (entries.has('signals')) {
      const rawSignals = denseItems(entries.get('signals'), 1, 2);
      if (rawSignals === undefined) return undefined;
      const seenKinds = new Set<SignalKind>();
      const list: SignalInput[] = [];
      for (const rawSignal of rawSignals) {
        const signal = exactEntries(rawSignal, SIGNAL_KEYS);
        if (signal === undefined) return undefined;
        const kind = signal.get('kind');
        if (kind !== 'intention' && kind !== 'feeling') return undefined;
        if (seenKinds.has(kind)) return undefined;
        seenKinds.add(kind);
        const signalActor = signal.get('actor');
        const signalBranch = signal.get('branchId');
        if (!isCleanLabel(signalActor) || !isCleanLabel(signalBranch)) return undefined;
        const basis = exactEntries(signal.get('basis'), BASIS_KEYS);
        if (basis === undefined) return undefined;
        const chapterId = basis.get('chapterId');
        const revisionId = basis.get('revisionId');
        if (!isCleanLabel(chapterId) || !isRevisionId(revisionId)) return undefined;
        const quote = normalizeSignalQuote(basis.get('quote'));
        if (quote === undefined) return undefined;
        list.push({ kind, actor: signalActor, branchId: signalBranch, basis: { chapterId, revisionId, quote } });
      }
      signals = list;
    }

    let knowledgeId: string | undefined;
    if (entries.has('knowledgeId')) {
      const value = entries.get('knowledgeId');
      if (!isCleanLabel(value)) return undefined;
      knowledgeId = value;
    }
    let relationshipId: string | undefined;
    if (entries.has('relationshipId')) {
      const value = entries.get('relationshipId');
      if (!isCleanLabel(value)) return undefined;
      relationshipId = value;
    }
    let promiseId: string | undefined;
    if (entries.has('promiseId')) {
      const value = entries.get('promiseId');
      if (!isCleanLabel(value)) return undefined;
      promiseId = value;
    }

    return {
      projectId,
      branchId,
      throughOrder,
      actor,
      projectDir,
      signals,
      knowledgeId,
      relationshipId,
      promiseId,
    };
  } catch {
    return undefined;
  }
}

interface Runtime {
  readonly sessionId: string;
  readonly workspace: object;
  readonly rootDisplay: string;
  readonly readText: (relPath: string) => Promise<unknown>;
  readonly sha256: (text: string) => Promise<unknown>;
}

/**
 * 在第一处 await 前固定 sessionId、workspace 对象、rootDisplay、readText 与 sha256 的 this。
 * 之后不再重读请求；上下文变化只通过 sameContext 比较固定值。
 */
function captureRuntime(deps: unknown, ctx: unknown): Runtime | undefined {
  try {
    if (deps === null || typeof deps !== 'object') return undefined;
    const hasher = (deps as { readonly hasher?: unknown }).hasher;
    if (hasher === null || (typeof hasher !== 'object' && typeof hasher !== 'function')) return undefined;
    const rawSha256 = (hasher as { readonly sha256?: unknown }).sha256;
    if (typeof rawSha256 !== 'function') return undefined;
    if (ctx === null || typeof ctx !== 'object') return undefined;
    const current = ctx as { readonly sessionId?: unknown; readonly workspace?: unknown };
    const sessionId = current.sessionId;
    const workspace = current.workspace;
    if (!isCleanLabel(sessionId)) return undefined;
    if (workspace === null || (typeof workspace !== 'object' && typeof workspace !== 'function')) return undefined;
    const rootDisplay = (workspace as { readonly rootDisplay?: unknown }).rootDisplay;
    if (typeof rootDisplay !== 'string' || rootDisplay.trim().length === 0) return undefined;
    const rawReadText = (workspace as { readonly readText?: unknown }).readText;
    if (typeof rawReadText !== 'function') return undefined;
    const readText = (rawReadText as (this: unknown, relPath: string) => Promise<unknown>).bind(workspace);
    const sha256 = (rawSha256 as (this: unknown, text: string) => Promise<unknown>).bind(hasher);
    return { sessionId, workspace, rootDisplay, readText, sha256 };
  } catch {
    return undefined;
  }
}

/** 每个 await 前后核对：切会话、换工作区对象或改 rootDisplay 都算 stale。 */
function sameContext(ctx: unknown, runtime: Runtime): boolean {
  try {
    if (ctx === null || typeof ctx !== 'object') return false;
    const current = ctx as { readonly sessionId?: unknown; readonly workspace?: unknown };
    return current.sessionId === runtime.sessionId
      && current.workspace === runtime.workspace
      && (runtime.workspace as { readonly rootDisplay?: unknown }).rootDisplay === runtime.rootDisplay;
  } catch {
    return false;
  }
}

type ReadOutcome =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly kind: 'missing' | 'io' };

/** 一次读取：成功只认字符串正文；缺失/非文件与 I/O 异常分开。 */
async function readOnce(runtime: Runtime, relPath: string): Promise<ReadOutcome> {
  let raw: unknown;
  try {
    raw = await runtime.readText(relPath);
  } catch {
    return { ok: false, kind: 'io' };
  }
  try {
    if (raw === null || typeof raw !== 'object') return { ok: false, kind: 'io' };
    const value = raw as { readonly ok?: unknown; readonly code?: unknown; readonly text?: unknown };
    if (value.ok === true) {
      return typeof value.text === 'string' ? { ok: true, text: value.text } : { ok: false, kind: 'io' };
    }
    if (value.ok === false) {
      if (value.code === 'not_found' || value.code === 'not_a_file') return { ok: false, kind: 'missing' };
      return { ok: false, kind: 'io' };
    }
    return { ok: false, kind: 'io' };
  } catch {
    return { ok: false, kind: 'io' };
  }
}

/** 一次哈希：异常或非正式版本号形状都按端口异常（read）处理。 */
async function hashOnce(runtime: Runtime, text: string): Promise<{ readonly ok: true; readonly digest: string } | { readonly ok: false }> {
  let digest: unknown;
  try {
    digest = await runtime.sha256(text);
  } catch {
    return { ok: false };
  }
  if (typeof digest !== 'string' || !isRevisionId(digest)) return { ok: false };
  return { ok: true, digest };
}

interface BasisRef {
  readonly chapterId: string;
  readonly revisionId: string;
  readonly quote: string;
  pos: ReturnContextPosition | null;
}

interface LineSpec {
  readonly kind: 'knowledge' | 'relationship' | 'promise';
  readonly idKey: 'knowledgeId' | 'relationshipId' | 'promiseId';
  readonly fields: readonly { readonly name: string; readonly check: (value: unknown) => boolean }[];
}

const KNOWLEDGE_SPEC: LineSpec = {
  kind: 'knowledge',
  idKey: 'knowledgeId',
  fields: [
    { name: 'holder', check: isCleanLabel },
    { name: 'acquisition', check: isAcquisition },
    { name: 'belief', check: isBelief },
    { name: 'memory', check: isMemory },
  ],
};

const RELATION_SPEC: LineSpec = {
  kind: 'relationship',
  idKey: 'relationshipId',
  fields: [
    { name: 'holder', check: isCleanLabel },
    { name: 'target', check: isCleanLabel },
    { name: 'aspect', check: isAspect },
    { name: 'knownByTarget', check: isTargetKnowledge },
  ],
};

const OBLIGATION_SPEC: LineSpec = {
  kind: 'promise',
  idKey: 'promiseId',
  fields: [
    { name: 'promiseKind', check: isPromiseKind },
    { name: 'promisor', check: isCleanLabel },
    { name: 'promisee', check: isCleanLabel },
    { name: 'status', check: isPromiseStatus },
  ],
};

/**
 * 旧解析器会 trim 字段、补默认值并迁移投影。对本次请求真正接入的原始行，
 * 逐字段要求 raw 与 parsed 逐字一致且自身干净；否则可能把裁边后的号/人/章
 * 接成一条本来不存在的链。无关记录与未用字段不参与（忽略无关内容）。
 */
function checkAlignedRaw(
  rawRows: readonly unknown[],
  parsedRows: readonly unknown[],
  spec: LineSpec,
  branchId: string,
  requestedId: string,
  chapters: readonly ChapterRecord[],
  throughOrder: number,
): boolean {
  if (rawRows.length !== parsedRows.length) return false;
  for (let index = 0; index < parsedRows.length; index += 1) {
    const parsed = parsedRows[index];
    if (!isPlainRecord(parsed)) return false;
    if (parsed.kind !== spec.kind || parsed.branchId !== branchId || parsed[spec.idKey] !== requestedId) continue;
    // 先排除能定位到本支线截止之后的候选行：它们不会接入本次结果，原始字段不参与核验。
    const parsedBasisField = parsed.basis;
    if (isPlainRecord(parsedBasisField) && typeof parsedBasisField.chapterId === 'string') {
      const basisChapter = chapters.find(chapter => chapter.id === parsedBasisField.chapterId);
      if (basisChapter !== undefined && basisChapter.branchId === branchId && basisChapter.order > throughOrder) continue;
    }
    const raw = rawRows[index];
    if (!isPlainRecord(raw)) return false;
    if (raw.kind !== spec.kind) return false;
    if (!isCleanLabel(raw.branchId) || raw.branchId !== branchId || raw.branchId !== parsed.branchId) return false;
    if (!isCleanLabel(raw.recordId) || raw.recordId !== parsed.recordId) return false;
    if (!isCleanLabel(raw[spec.idKey]) || raw[spec.idKey] !== requestedId || raw[spec.idKey] !== parsed[spec.idKey]) {
      return false;
    }
    for (const field of spec.fields) {
      if (raw[field.name] !== parsed[field.name] || !field.check(raw[field.name])) return false;
    }
    if (Object.hasOwn(raw, 'previousRecordId')) {
      if (!isCleanLabel(raw.previousRecordId) || raw.previousRecordId !== parsed.previousRecordId) return false;
    } else if (parsed.previousRecordId !== undefined) {
      return false;
    }
    if (spec.kind === 'promise') {
      if (Object.hasOwn(raw, 'doneBy')) {
        if (!isCleanLabel(raw.doneBy) || raw.doneBy !== parsed.doneBy) return false;
      } else if (parsed.doneBy !== undefined) {
        return false;
      }
    }
    if (!isPlainRecord(raw.basis) || !isPlainRecord(parsed.basis)) return false;
    const rawBasis = raw.basis;
    const parsedBasis = parsed.basis;
    if (!isCleanLabel(rawBasis.chapterId) || rawBasis.chapterId !== parsedBasis.chapterId) return false;
    if (!isRevisionId(rawBasis.revisionId) || rawBasis.revisionId !== parsedBasis.revisionId) return false;
    if (typeof rawBasis.quote !== 'string' || rawBasis.quote.length === 0 || rawBasis.quote.trim() !== rawBasis.quote) {
      return false;
    }
    if (rawBasis.quote !== parsedBasis.quote) return false;
  }
  return true;
}

/** 链下标必须是原事件数组里的 0 起、互不重复、范围内的安全整数；最多 32 项。 */
function readChainIndexes(value: unknown, tableLength: number): readonly number[] | undefined {
  if (!Array.isArray(value)) return undefined;
  if (value.length < 1 || value.length > MAX_CHAIN) return undefined;
  const seen = new Set<number>();
  const chain: number[] = [];
  for (let index = 0; index < value.length; index += 1) {
    if (!Object.hasOwn(value, index)) return undefined;
    const at: unknown = value[index];
    if (typeof at !== 'number' || !Number.isSafeInteger(at) || at < 0 || at >= tableLength || seen.has(at)) return undefined;
    seen.add(at);
    chain.push(at);
  }
  return chain;
}

/** 领域失败原码：只接受四线约定错误码，其它形状一律 invalid。 */
function lineFailureCode(raw: unknown): ReturnContextFailureCode | undefined {
  try {
    if (!isPlainRecord(raw) || raw.ok !== false) return undefined;
    const code = raw.code;
    return typeof code === 'string' && LINE_CODES.has(code) ? code as ReturnContextFailureCode : undefined;
  } catch {
    return undefined;
  }
}

function basisOfRecord(record: unknown): BasisRef | undefined {
  if (!isPlainRecord(record) || !isPlainRecord(record.basis)) return undefined;
  const basis = record.basis;
  if (typeof basis.chapterId !== 'string' || typeof basis.revisionId !== 'string' || typeof basis.quote !== 'string') {
    return undefined;
  }
  // 原始字段已逐项比对；只在定位副本中把正式引文的换行与章节统一，不裁边或改写索引。
  const quote = basis.quote.replace(/\r\n?/gu, '\n');
  return { chapterId: basis.chapterId, revisionId: basis.revisionId, quote, pos: null };
}

/** 与旧 11 的 isSafeChapterPath 同口径：规范投影、在支线目录内、非控制文件树。 */
function isSafeChapterPath(file: string, branchDir: string): boolean {
  const normalized = normalizeRelativePath(file);
  if (!normalized.ok || normalized.path !== file) return false;
  if (!file.startsWith(`${branchDir}/`)) return false;
  return !file.split('/').some(segment => segment.toLowerCase() === CONTROL_DIRECTORY);
}

function copyPosition(position: ReturnContextPosition): ReturnContextPosition {
  return { order: position.order, line: position.line };
}

async function run(deps: unknown, ctx: unknown, input: unknown): Promise<ReturnContextResult> {
  // 1) 入场同步校验并复制全部输入；此阶段不触碰依赖，结构坏零读取。
  let request: ParsedRequest | undefined;
  try {
    request = parseRequest(input);
  } catch {
    return fail('invalid');
  }
  if (request === undefined) return fail('invalid');

  // 2) 固定运行时；之后只走捕获的函数与对象。
  const runtime = captureRuntime(deps, ctx);
  if (runtime === undefined) return fail('invalid');

  const wantI = request.signals !== null;
  const wantK = request.knowledgeId !== undefined;
  const wantR = request.relationshipId !== undefined;
  const wantD = request.promiseId !== undefined;

  // 3) 读项目索引原字符串（第一次）。
  const indexRel = joinPath(request.projectDir, indexPath());
  if (!sameContext(ctx, runtime)) return fail('stale');
  const indexRead = await readOnce(runtime, indexRel);
  if (!sameContext(ctx, runtime)) return fail('stale');
  if (!indexRead.ok) return fail(indexRead.kind === 'missing' ? 'scope' : 'read');
  const indexText = indexRead.text;

  let rawIndex: unknown;
  try {
    rawIndex = JSON.parse(indexText) as unknown;
  } catch {
    return fail('invalid');
  }
  if (!isPlainRecord(rawIndex)) return fail('invalid');
  let index: ProjectIndex;
  try {
    const parsedIndex = parseProjectIndex(rawIndex);
    if (!parsedIndex.ok) return fail('invalid');
    index = parsedIndex.index;
  } catch {
    return fail('invalid');
  }

  // 4) 核项目身份、支线、截止章与所选支线的目录。
  if (index.projectId !== request.projectId) return fail('scope');
  const branchMatches = index.branches.filter(branch => branch.id === request.branchId);
  if (branchMatches.length !== 1) return fail('scope');
  const branch = branchMatches[0];
  if (branch === undefined) return fail('scope');
  const cutoffMatches = index.chapters.filter(
    chapter => chapter.branchId === request.branchId && chapter.order === request.throughOrder,
  );
  if (cutoffMatches.length !== 1) return fail('scope');

  // 5) K/R/D 只用对应原生事件数组；缺失即无可用事件（不拿 storyState 旧投影或迁移结果冒充）。
  const rawRecords = rawIndex as PlainRecord;
  if (wantK) {
    const knowledgeId = request.knowledgeId;
    if (knowledgeId === undefined) return fail('invalid');
    if (rawRecords.knowledgeRecords === undefined || !Array.isArray(rawRecords.knowledgeRecords)) return fail('scope');
    if (!checkAlignedRaw(rawRecords.knowledgeRecords, index.knowledgeRecords, KNOWLEDGE_SPEC, request.branchId, knowledgeId, index.chapters, request.throughOrder)) {
      return fail('invalid');
    }
  }
  if (wantR) {
    const relationshipId = request.relationshipId;
    if (relationshipId === undefined) return fail('invalid');
    if (rawRecords.relationshipRecords === undefined || !Array.isArray(rawRecords.relationshipRecords)) return fail('scope');
    if (!checkAlignedRaw(rawRecords.relationshipRecords, index.relationshipRecords, RELATION_SPEC, request.branchId, relationshipId, index.chapters, request.throughOrder)) {
      return fail('invalid');
    }
  }
  if (wantD) {
    const promiseId = request.promiseId;
    if (promiseId === undefined) return fail('invalid');
    if (rawRecords.storyRecords === undefined || !Array.isArray(rawRecords.storyRecords)) return fail('scope');
    if (!checkAlignedRaw(rawRecords.storyRecords, index.storyRecords, OBLIGATION_SPEC, request.branchId, promiseId, index.chapters, request.throughOrder)) {
      return fail('invalid');
    }
  }

  // 6) 按 I、K、R、D 顺序仅调被请求的真实函数各一次；错误原码整份拒绝。
  let signalRefs: { readonly kind: SignalKind; readonly ref: BasisRef }[] = [];
  if (wantI) {
    const requestedSignals = request.signals;
    if (requestedSignals === null) return fail('invalid');
    let rawResult: unknown;
    try {
      rawResult = locateReturnSignals({
        index,
        branchId: request.branchId,
        throughOrder: request.throughOrder,
        actor: request.actor,
        signals: requestedSignals.map(signal => ({
          kind: signal.kind,
          actor: signal.actor,
          branchId: signal.branchId,
          basis: { chapterId: signal.basis.chapterId, revisionId: signal.basis.revisionId, quote: signal.basis.quote },
        })),
      });
    } catch {
      return fail('invalid');
    }
    const code = lineFailureCode(rawResult);
    if (code !== undefined) return fail(code);
    if (!isPlainRecord(rawResult) || rawResult.ok !== true || !Array.isArray(rawResult.signals)) return fail('invalid');
    if (rawResult.signals.length !== requestedSignals.length) return fail('invalid');
    const accepted: { readonly kind: SignalKind; readonly ref: BasisRef }[] = [];
    for (let indexInSignals = 0; indexInSignals < requestedSignals.length; indexInSignals += 1) {
      const requestedSignal = requestedSignals[indexInSignals];
      const item: unknown = rawResult.signals[indexInSignals];
      if (requestedSignal === undefined || !isPlainRecord(item)) return fail('invalid');
      const chapter = index.chapters.find(candidate => candidate.id === requestedSignal.basis.chapterId);
      if (chapter === undefined || chapter.branchId !== request.branchId) return fail('stale');
      if (chapter.order > request.throughOrder) return fail('scope');
      if (item.kind !== requestedSignal.kind) return fail('invalid');
      if (item.order !== chapter.order) return fail('invalid');
      if (typeof item.quote !== 'string' || item.quote !== requestedSignal.basis.quote) return fail('invalid');
      accepted.push({
        kind: requestedSignal.kind,
        ref: {
          chapterId: requestedSignal.basis.chapterId,
          revisionId: requestedSignal.basis.revisionId,
          quote: item.quote,
          pos: null,
        },
      });
    }
    signalRefs = accepted;
  }

  let knowledgeFields: { readonly acquisition: KnowledgeAcquisition; readonly belief: KnowledgeBelief; readonly memory: KnowledgeMemory } | null = null;
  let knowledgeRefs: BasisRef[] = [];
  if (wantK) {
    const knowledgeId = request.knowledgeId;
    if (knowledgeId === undefined) return fail('invalid');
    let rawResult: unknown;
    try {
      rawResult = traceReturnKnowledge({
        index,
        branchId: request.branchId,
        throughOrder: request.throughOrder,
        actor: request.actor,
        knowledgeId,
      });
    } catch {
      return fail('invalid');
    }
    const code = lineFailureCode(rawResult);
    if (code !== undefined) return fail(code);
    if (!isPlainRecord(rawResult) || rawResult.ok !== true) return fail('invalid');
    const chain = readChainIndexes(rawResult.chain, index.knowledgeRecords.length);
    if (chain === undefined) return fail('invalid');
    if (!isAcquisition(rawResult.acquisition) || !isBelief(rawResult.belief) || !isMemory(rawResult.memory)) return fail('invalid');
    const refs: BasisRef[] = [];
    for (const at of chain) {
      const record = index.knowledgeRecords[at];
      if (record === undefined || record.kind !== 'knowledge' || record.branchId !== request.branchId || record.knowledgeId !== knowledgeId) {
        return fail('invalid');
      }
      const ref = basisOfRecord(record);
      if (ref === undefined) return fail('invalid');
      refs.push(ref);
    }
    knowledgeFields = { acquisition: rawResult.acquisition, belief: rawResult.belief, memory: rawResult.memory };
    knowledgeRefs = refs;
  }

  let relationFields: { readonly aspect: RelationshipAspect; readonly knownByTarget: RelationshipTargetKnowledge } | null = null;
  let relationRefs: BasisRef[] = [];
  if (wantR) {
    const relationshipId = request.relationshipId;
    if (relationshipId === undefined) return fail('invalid');
    let rawResult: unknown;
    try {
      rawResult = traceReturnRelation({
        index,
        branchId: request.branchId,
        throughOrder: request.throughOrder,
        actor: request.actor,
        relationshipId,
      });
    } catch {
      return fail('invalid');
    }
    const code = lineFailureCode(rawResult);
    if (code !== undefined) return fail(code);
    if (!isPlainRecord(rawResult) || rawResult.ok !== true) return fail('invalid');
    const chain = readChainIndexes(rawResult.chain, index.relationshipRecords.length);
    if (chain === undefined) return fail('invalid');
    if (!isAspect(rawResult.aspect) || !isTargetKnowledge(rawResult.knownByTarget)) return fail('invalid');
    const refs: BasisRef[] = [];
    for (const at of chain) {
      const record = index.relationshipRecords[at];
      if (record === undefined || record.kind !== 'relationship' || record.branchId !== request.branchId || record.relationshipId !== relationshipId) {
        return fail('invalid');
      }
      const ref = basisOfRecord(record);
      if (ref === undefined) return fail('invalid');
      refs.push(ref);
    }
    relationFields = { aspect: rawResult.aspect, knownByTarget: rawResult.knownByTarget };
    relationRefs = refs;
  }

  let obligationFields: { readonly promiseKind: PromiseKind; readonly role: PromiseRole; readonly status: PromiseStatus } | null = null;
  let obligationRefs: BasisRef[] = [];
  if (wantD) {
    const promiseId = request.promiseId;
    if (promiseId === undefined) return fail('invalid');
    let rawResult: unknown;
    try {
      rawResult = traceReturnObligation({
        index,
        branchId: request.branchId,
        throughOrder: request.throughOrder,
        actor: request.actor,
        promiseId,
      });
    } catch {
      return fail('invalid');
    }
    const code = lineFailureCode(rawResult);
    if (code !== undefined) return fail(code);
    if (!isPlainRecord(rawResult) || rawResult.ok !== true) return fail('invalid');
    const chain = readChainIndexes(rawResult.chain, index.storyRecords.length);
    if (chain === undefined) return fail('invalid');
    if (!isPromiseKind(rawResult.promiseKind) || !isPromiseStatus(rawResult.status)) return fail('invalid');
    if (rawResult.role !== 'promisor' && rawResult.role !== 'promisee') return fail('invalid');
    const role: PromiseRole = rawResult.role;
    const refs: BasisRef[] = [];
    for (const at of chain) {
      const record = index.storyRecords[at];
      if (record === undefined || record.kind !== 'promise' || record.branchId !== request.branchId || record.promiseId !== promiseId) {
        return fail('invalid');
      }
      const ref = basisOfRecord(record);
      if (ref === undefined) return fail('invalid');
      refs.push(ref);
    }
    obligationFields = { promiseKind: rawResult.promiseKind, role, status: rawResult.status };
    obligationRefs = refs;
  }

  // 7) 汇总全部依据（I 输入顺序、K/R/D 链顺序），按章分组；每章只读一次。
  const allRefs: BasisRef[] = [];
  for (const item of signalRefs) allRefs.push(item.ref);
  for (const ref of knowledgeRefs) allRefs.push(ref);
  for (const ref of relationRefs) allRefs.push(ref);
  for (const ref of obligationRefs) allRefs.push(ref);

  const grouped = new Map<string, BasisRef[]>();
  for (const ref of allRefs) {
    const list = grouped.get(ref.chapterId);
    if (list === undefined) grouped.set(ref.chapterId, [ref]);
    else list.push(ref);
  }
  if (grouped.size > MAX_CHAPTERS) return fail('limit');

  interface ChapterPlan {
    readonly chapter: ChapterRecord;
    readonly refs: readonly BasisRef[];
  }
  const plans: ChapterPlan[] = [];
  for (const [chapterId, refs] of grouped) {
    const chapter = index.chapters.find(candidate => candidate.id === chapterId);
    if (chapter === undefined) return fail('stale');
    if (chapter.branchId !== request.branchId) return fail('stale');
    if (chapter.order > request.throughOrder) return fail('scope');
    for (const ref of refs) {
      if (ref.revisionId !== chapter.revisionId) return fail('stale');
    }
    // 先核索引路径按旧 11 口径在支线目录内、非控制目录，再读任何正文。
    if (!isSafeChapterPath(chapter.file, branch.dir)) return fail('scope');
    plans.push({ chapter, refs });
  }

  // 8) 每章只读一次，LF 规范化后限长，再用原 hasher.sha256 实算与正式修订核对。
  for (const plan of plans) {
    if (!sameContext(ctx, runtime)) return fail('stale');
    const chapterRead = await readOnce(runtime, joinPath(request.projectDir, plan.chapter.file));
    if (!sameContext(ctx, runtime)) return fail('stale');
    if (!chapterRead.ok) return fail(chapterRead.kind === 'io' ? 'read' : 'stale');
    const lfText = chapterRead.text.replace(/\r\n?/gu, '\n');
    if (lfText.length > MAX_CHAPTER_UNITS) return fail('limit');
    if (!sameContext(ctx, runtime)) return fail('stale');
    const hashed = await hashOnce(runtime, lfText);
    if (!sameContext(ctx, runtime)) return fail('stale');
    if (!hashed.ok) return fail('read');
    if (hashed.digest !== plan.chapter.revisionId) return fail('stale');

    for (const ref of plan.refs) {
      if (ref.revisionId !== hashed.digest) return fail('stale');
      const spot = locatePreviewBasis(lfText, ref.quote);
      if (spot.match === 'missing') return fail('missing');
      if (spot.match !== 'unique') return fail('multiple');
      const point = spot.points[0];
      if (point === undefined || !Number.isSafeInteger(point.line) || point.line < 1) return fail('missing');
      ref.pos = { order: plan.chapter.order, line: point.line };
    }
  }

  // 9) 成功前再读一次相同索引，原字符串逐字比对；不同或消失 stale。
  if (!sameContext(ctx, runtime)) return fail('stale');
  const indexAgain = await readOnce(runtime, indexRel);
  if (!sameContext(ctx, runtime)) return fail('stale');
  if (!indexAgain.ok) return fail(indexAgain.kind === 'io' ? 'read' : 'stale');
  if (indexAgain.text !== indexText) return fail('stale');

  // 10) 只按白名单重建输出；位置一律 {order,line}，不带引文、编号、下标、路径或哈希。
  for (const item of signalRefs) {
    if (item.ref.pos === null) return fail('invalid');
  }
  for (const ref of knowledgeRefs) if (ref.pos === null) return fail('invalid');
  for (const ref of relationRefs) if (ref.pos === null) return fail('invalid');
  for (const ref of obligationRefs) if (ref.pos === null) return fail('invalid');

  const signalsOut = signalRefs.map(item => ({
    kind: item.kind,
    at: copyPosition(item.ref.pos as ReturnContextPosition),
  }));

  let knowledgeOut: ReturnContextSuccess['knowledge'] = null;
  if (wantK && knowledgeFields !== null && knowledgeRefs.length > 0) {
    const firstRef = knowledgeRefs[0];
    const latestRef = knowledgeRefs[knowledgeRefs.length - 1];
    if (firstRef === undefined || latestRef === undefined || firstRef.pos === null || latestRef.pos === null) return fail('invalid');
    knowledgeOut = {
      acquisition: knowledgeFields.acquisition,
      belief: knowledgeFields.belief,
      memory: knowledgeFields.memory,
      first: copyPosition(firstRef.pos),
      latest: copyPosition(latestRef.pos),
    };
  }

  let relationshipOut: ReturnContextSuccess['relationship'] = null;
  if (wantR && relationFields !== null && relationRefs.length > 0) {
    const firstRef = relationRefs[0];
    const latestRef = relationRefs[relationRefs.length - 1];
    if (firstRef === undefined || latestRef === undefined || firstRef.pos === null || latestRef.pos === null) return fail('invalid');
    relationshipOut = {
      aspect: relationFields.aspect,
      knownByTarget: relationFields.knownByTarget,
      first: copyPosition(firstRef.pos),
      latest: copyPosition(latestRef.pos),
    };
  }

  let obligationOut: ReturnContextSuccess['obligation'] = null;
  if (wantD && obligationFields !== null && obligationRefs.length > 0) {
    const firstRef = obligationRefs[0];
    const latestRef = obligationRefs[obligationRefs.length - 1];
    if (firstRef === undefined || latestRef === undefined || firstRef.pos === null || latestRef.pos === null) return fail('invalid');
    obligationOut = {
      promiseKind: obligationFields.promiseKind,
      role: obligationFields.role,
      status: obligationFields.status,
      first: copyPosition(firstRef.pos),
      latest: copyPosition(latestRef.pos),
    };
  }

  return {
    ok: true,
    throughOrder: request.throughOrder,
    signals: signalsOut,
    knowledge: knowledgeOut,
    relationship: relationshipOut,
    obligation: obligationOut,
  };
}

/**
 * 只读汇合：按请求查看某人在某支线截至章以内的打算/感受、所知、关系方向与在身承诺，
 * 把每条明确依据定位到正式章节行号。
 *
 * @param deps 只读依赖：只使用 `hasher.sha256`。
 * @param ctx 原调用上下文：只使用 sessionId、workspace.rootDisplay 与 workspace.readText。
 * @param input 精确输入 `{projectId,branchId,throughOrder,actor,projectDir?,signals?,knowledgeId?,relationshipId?,promiseId?}`，
 *              四个选项（signals/knowledgeId/relationshipId/promiseId）至少一个。
 * @returns 成功 `{ok:true,throughOrder,signals,knowledge,relationship,obligation}`；失败仅 `{ok:false,code}`。
 */
export async function readReturnContext(
  deps: { readonly hasher: HasherPort },
  ctx: CallContext,
  input: unknown,
): Promise<ReturnContextResult> {
  try {
    return await run(deps as unknown, ctx as unknown, input);
  } catch {
    return fail('invalid');
  }
}
