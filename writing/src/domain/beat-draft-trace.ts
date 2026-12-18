/**
 * B｜人物取舍：候选、显式选用与成稿原句痕迹（并行 07 只读模块，0.2.47 基线）。
 *
 * 纯函数层：不读盘、不读会话、不联网、不缓存、不改输入；只回答主笔侧可以核对的三件事：
 * - 本拍每行是什么状态，是不是本拍真实候选；
 * - 主笔记录里有没有明确选用这个候选（没有记录与记录为空严格分开）；
 * - 候选交出的外显片段（发言/动作）在本稿哪里原样出现。
 *
 * 只做字面定位，不判语义、不推断采纳、回应、因果或人物动机；不把顺序、私念、沉默占位、
 * 失败原因或成文同句当作用以证明“选用/回应/采纳”的证据。
 *
 * 规则：
 * - 版本键 expectedVersionId/versionId 必须逐字相同，否则 {ok:false,code:'version'}；
 * - 场号、拍号、代次任一不符或已撤场，固定 {ok:false,code:'stale'}；
 * - 其余结构、身份冲突、字段类型与越限统一 {ok:false,code:'invalid'}，任何校验都不抛原生异常；
 * - silent 允许无候选，或 047 原生私念附带的同人占位：字面 candidateId:'silent' 可多人复用；
 *   真实 ActorStage 经 recordStageBeat 规范化后的 `${sceneId}:b${beat}:${actor}` 同人占位亦可。
 *   占位不可选；失败、超时、取消、未核、缺料等状态不带候选，也不得转成 silent；
 * - privateNote 永不检索，也不出现在结果里；成功结果严格白名单，不回显原文、人名、编号、路径或异常。
 */

import type { ActorDispatchStatus } from './actor-stage.js';
import { locatePreviewBasis } from './preview-location.js';
import type { Spot } from './preview-location.js';

/** 失败码：版本不符、结构无效、拍已过期或被撤场。 */
export type BeatDraftTraceCode = 'version' | 'invalid' | 'stale';

/** 失败结果只有 ok 与 code 两个键。 */
export interface BeatDraftTraceFailure {
  readonly ok: false;
  readonly code: BeatDraftTraceCode;
}

/** 选用证据：非候选一律 na；候选无选用记录为 unknown，有记录则按成员关系 selected/unselected。 */
export type BeatDraftTracePick = 'na' | 'unknown' | 'selected' | 'unselected';

/** 每行只报原序号、状态、选用证据与两类外显片段的字面定位。 */
export interface BeatDraftTraceRow {
  readonly index: number;
  readonly status: ActorDispatchStatus;
  readonly pick: BeatDraftTracePick;
  readonly speech: Spot | null;
  readonly action: Spot | null;
}

export interface BeatDraftTraceSuccess {
  readonly ok: true;
  readonly rows: readonly BeatDraftTraceRow[];
}

export type BeatDraftTraceResult = BeatDraftTraceSuccess | BeatDraftTraceFailure;

/** 每拍至多 32 行（共用契约上限）。 */
const MAX_ROWS = 32;
/** 047 保留的沉默占位 ID；真实候选不得使用。 */
const SILENT_ID = 'silent';
/** 047 的 ActorDispatchStatus 枚举，只认这些值。 */
const STATUSES: readonly ActorDispatchStatus[] = [
  'candidate', 'silent', 'timeout', 'cancelled', 'failed', 'unavailable', 'missing_material', 'unverified',
];
/** 真实候选只允许的三种 outcome；silent 只用于沉默占位。 */
const REAL_OUTCOMES = ['speak', 'act', 'propose'] as const;
type RealOutcome = (typeof REAL_OUTCOMES)[number];
/** 与旧 label 口径一致：拒绝控制字符（含行/段分隔符）。 */
const CONTROL = /[\p{Cc}\u2028\u2029]/u;

function invalid(): BeatDraftTraceFailure {
  return { ok: false, code: 'invalid' };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function own(record: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

/** 编号与人名：非空字符串、无首尾空白、无控制字符，精确区分；不设长度上限（versionId 可为长串）。 */
function label(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 && value.trim() === value && !CONTROL.test(value)
    ? value
    : undefined;
}

/** beat 为正安全整数，epoch 为非负安全整数。 */
function safeInteger(value: unknown, min: number): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min ? value : undefined;
}

/** 候选 text 只要求非空白字符串；不裁边、不改写，定位时沿用 locatePreviewBasis 的既有口径。 */
function nonBlank(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined;
}

function isDense(value: readonly unknown[]): boolean {
  for (let index = 0; index < value.length; index += 1) {
    if (!Object.hasOwn(value, index)) return false;
  }
  return true;
}

function isStatus(value: unknown): value is ActorDispatchStatus {
  return typeof value === 'string' && (STATUSES as readonly string[]).includes(value);
}

function isRealOutcome(value: unknown): value is RealOutcome {
  return typeof value === 'string' && (REAL_OUTCOMES as readonly string[]).includes(value);
}

/**
 * actionText 缺省、空串或纯空白都按“没有动作”处理；非空且非空白才算动作。
 * 非字符串属于字段类型错误；非 speak 候选带非空白动作由调用处判 invalid（只有 speak 能带非空动作）。
 */
function readActionText(candidate: Record<string, unknown>): { readonly ok: true; readonly value: string | undefined } | { readonly ok: false } {
  const raw = own(candidate, 'actionText');
  if (raw === undefined) return { ok: true, value: undefined };
  if (typeof raw !== 'string') return { ok: false };
  return { ok: true, value: raw.trim().length > 0 ? raw : undefined };
}

function privateNoteTypeValid(candidate: Record<string, unknown>): boolean {
  const note = own(candidate, 'privateNote');
  return note === undefined || typeof note === 'string';
}

/** 已通过校验的真实候选。 */
interface RealCandidate {
  readonly candidateId: string;
  readonly outcome: RealOutcome;
  readonly text: string;
  readonly actionText: string | undefined;
}

/**
 * 校验 status=candidate 行的候选：同人、真实 outcome、不可用保留 ID、候选 ID 为合法编号、
 * text 非空白、actionText 类型与归属正确、privateNote 类型正确（内容永不检索）。
 */
function parseRealCandidate(raw: Record<string, unknown>, actor: string): RealCandidate | undefined {
  if (own(raw, 'actor') !== actor) return undefined;
  const candidateId = label(own(raw, 'candidateId'));
  if (candidateId === undefined || candidateId === SILENT_ID) return undefined;
  const outcome = own(raw, 'outcome');
  if (!isRealOutcome(outcome)) return undefined;
  const text = nonBlank(own(raw, 'text'));
  if (text === undefined) return undefined;
  const action = readActionText(raw);
  if (!action.ok) return undefined;
  if (outcome !== 'speak' && action.value !== undefined) return undefined;
  if (!privateNoteTypeValid(raw)) return undefined;
  return { candidateId, outcome, text, actionText: action.value };
}

/** 已通过校验的 silent 占位：返回其 candidateId 以核对冲突与不可选。 */
function readSilentPlaceholder(
  raw: Record<string, unknown>,
  actor: string,
  sceneId: string,
  beat: number,
): { readonly candidateId: string } | undefined {
  if (own(raw, 'actor') !== actor) return undefined;
  if (own(raw, 'outcome') !== 'silent') return undefined;
  if (own(raw, 'text') !== '') return undefined;
  const candidateId = label(own(raw, 'candidateId'));
  if (candidateId === undefined) return undefined;
  // 字面 'silent'（047 原生占位，可多人复用）或 recordStageBeat 规范化后的同人 ID。
  if (candidateId !== SILENT_ID && candidateId !== `${sceneId}:b${String(beat)}:${actor}`) return undefined;
  const action = readActionText(raw);
  if (!action.ok) return undefined;
  if (action.value !== undefined) return undefined; // 只有 speak 能带非空动作
  if (!privateNoteTypeValid(raw)) return undefined;
  return { candidateId };
}

interface ParsedCandidateRow {
  readonly index: number;
  readonly status: 'candidate';
  readonly candidateId: string;
  readonly outcome: RealOutcome;
  readonly text: string;
  readonly actionText: string | undefined;
}

type PlainStatus = Exclude<ActorDispatchStatus, 'candidate'>;

interface ParsedPlainRow {
  readonly index: number;
  readonly status: PlainStatus;
}

type ParsedRow = ParsedCandidateRow | ParsedPlainRow;

function trace(input: unknown): BeatDraftTraceResult {
  if (!isRecord(input)) return invalid();
  const prototype: unknown = Object.getPrototypeOf(input);
  if (prototype !== Object.prototype && prototype !== null) return invalid();

  // 共用键：二者都必须是合法的不透明版本键；逐字相同才继续，不同固定 version。
  const expectedVersionId = label(own(input, 'expectedVersionId'));
  const versionId = label(own(input, 'versionId'));
  if (expectedVersionId === undefined || versionId === undefined) return invalid();
  if (expectedVersionId !== versionId) return { ok: false, code: 'version' };

  // 本稿正文：字符串，可空；不裁边，换行口径由 locatePreviewBasis 统一处理。
  const text = own(input, 'text');
  if (typeof text !== 'string') return invalid();

  // 期望身份：场号（编号）、拍号（正安全整数）、代次（非负安全整数）。
  const rawExpected = own(input, 'expected');
  if (!isRecord(rawExpected)) return invalid();
  const expectedSceneId = label(own(rawExpected, 'sceneId'));
  const expectedBeat = safeInteger(own(rawExpected, 'beat'), 1);
  const expectedEpoch = safeInteger(own(rawExpected, 'epoch'), 0);
  if (expectedSceneId === undefined || expectedBeat === undefined || expectedEpoch === undefined) return invalid();

  // 拍记录身份：只接受一拍；withdrawn 必须是布尔。
  const rawBeat = own(input, 'beat');
  if (!isRecord(rawBeat)) return invalid();
  const sceneId = label(own(rawBeat, 'sceneId'));
  const beatNumber = safeInteger(own(rawBeat, 'beat'), 1);
  const epoch = safeInteger(own(rawBeat, 'epoch'), 0);
  const withdrawn = own(rawBeat, 'withdrawn');
  if (sceneId === undefined || beatNumber === undefined || epoch === undefined || typeof withdrawn !== 'boolean') {
    return invalid();
  }

  // rows：至多 32 行且稠密；selected 缺省表示没有可用选用回执，给出则必须是稠密数组。
  const rawRows = own(rawBeat, 'rows');
  if (!Array.isArray(rawRows) || rawRows.length > MAX_ROWS) return invalid();
  const rows: readonly unknown[] = rawRows;
  if (!isDense(rows)) return invalid();

  const rawSelected = own(rawBeat, 'selected');
  const selectedGiven = rawSelected !== undefined;
  if (selectedGiven && (!Array.isArray(rawSelected) || rawSelected.length > MAX_ROWS || !isDense(rawSelected))) {
    return invalid();
  }
  const selectedIds: readonly unknown[] = selectedGiven ? (rawSelected as readonly unknown[]) : [];

  // 场号/拍号/代次任一不符或已撤场：固定 stale；不再据旧拍内容产出任何行。
  if (withdrawn || sceneId !== expectedSceneId || beatNumber !== expectedBeat || epoch !== expectedEpoch) {
    return { ok: false, code: 'stale' };
  }

  const parsedRows: ParsedRow[] = [];
  const candidateById = new Map<string, ParsedCandidateRow>();
  const actors = new Set<string>();
  const placeholderIds = new Set<string>();

  for (let index = 0; index < rows.length; index += 1) {
    const rawRow = rows[index];
    if (!isRecord(rawRow)) return invalid();
    const actor = label(own(rawRow, 'actor'));
    if (actor === undefined || actors.has(actor)) return invalid();
    actors.add(actor);
    const status = own(rawRow, 'status');
    if (!isStatus(status)) return invalid();
    const rawCandidate = own(rawRow, 'candidate');
    const hasCandidate = rawCandidate !== undefined;

    if (status === 'candidate') {
      if (!hasCandidate || !isRecord(rawCandidate)) return invalid();
      const candidate = parseRealCandidate(rawCandidate, actor);
      if (candidate === undefined || candidateById.has(candidate.candidateId)) return invalid();
      const parsed: ParsedCandidateRow = {
        index,
        status: 'candidate',
        candidateId: candidate.candidateId,
        outcome: candidate.outcome,
        text: candidate.text,
        actionText: candidate.actionText,
      };
      candidateById.set(candidate.candidateId, parsed);
      parsedRows.push(parsed);
      continue;
    }

    if (status === 'silent') {
      if (hasCandidate) {
        if (!isRecord(rawCandidate)) return invalid();
        const placeholder = readSilentPlaceholder(rawCandidate, actor, sceneId, beatNumber);
        if (placeholder === undefined) return invalid();
        if (placeholder.candidateId !== SILENT_ID) {
          if (placeholderIds.has(placeholder.candidateId)) return invalid();
          placeholderIds.add(placeholder.candidateId);
        }
      }
      parsedRows.push({ index, status: 'silent' });
      continue;
    }

    // 失败、超时、取消、缺料、unverified 等状态不带候选，也不得转成 silent。
    if (hasCandidate) return invalid();
    parsedRows.push({ index, status });
  }

  // 规范化后的 silent 占位 ID 不得与本拍真实候选 ID 冲突（避免“同号异人/可选/不可选”歧义）。
  for (const id of placeholderIds) {
    if (candidateById.has(id)) return invalid();
  }

  // 选用记录只认本拍真实候选 ID；无效、重复、错人（他拍或占位 ID）整体 invalid。
  const selectedSet = new Set<string>();
  if (selectedGiven) {
    for (const rawId of selectedIds) {
      if (typeof rawId !== 'string') return invalid();
      if (!candidateById.has(rawId) || selectedSet.has(rawId)) return invalid();
      selectedSet.add(rawId);
    }
  }

  // 原序输出，每行一项；只查已校验候选的外显片段，privateNote 与行内错误文案永不参与检索。
  const output: BeatDraftTraceRow[] = [];
  for (const row of parsedRows) {
    if (row.status !== 'candidate') {
      output.push({ index: row.index, status: row.status, pick: 'na', speech: null, action: null });
      continue;
    }
    const pick: BeatDraftTracePick = !selectedGiven
      ? 'unknown'
      : selectedSet.has(row.candidateId) ? 'selected' : 'unselected';
    let speech: Spot | null = null;
    let action: Spot | null = null;
    if (row.outcome === 'speak') {
      speech = locatePreviewBasis(text, row.text);
      if (row.actionText !== undefined) action = locatePreviewBasis(text, row.actionText);
    } else if (row.outcome === 'act') {
      action = locatePreviewBasis(text, row.text);
    }
    // propose 不查原句：speech/action 均为 null（仍校验 text 非空白与选用记录）。
    output.push({ index: row.index, status: 'candidate', pick, speech, action });
  }
  return { ok: true, rows: output };
}

/**
 * 核对一拍草稿里的人物候选、明确选用与成稿原句痕迹。
 *
 * @param input 未知输入；只读取本模块规定的字段，不修改、不保留引用。
 * @returns 成功 `{ok:true,rows}`（原序、严格白名单）；失败 `{ok:false,code}`，不抛原生异常。
 */
export function traceBeatDraft(input: unknown): BeatDraftTraceResult {
  try {
    return trace(input);
  } catch {
    // 任何未预期的原生异常（例如异常 getter/代理）都按结构无效处理，不泄漏异常文本、路径或堆栈。
    return invalid();
  }
}
