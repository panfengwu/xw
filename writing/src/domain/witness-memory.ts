/**
 * C｜从个人经历依据到一条可用的本人记忆：人物本人旧经历的窄投影（并行 08，只读、纯同步）。
 *
 * 本模块只做一件事：在调用方已经给定的正式人物所知记录里，按显式 branchId + knowledgeId
 * 找到“唯一一条初始记录”，核清它确实是本人亲历、记得、且原始感知片段在同版同句里有唯一
 * 出处，然后把这一小段原样投影成一条可交给 `buildActorPacket` 的本人记忆。它不读文件、
 * 不调服务、不选下一步、不改任何旧入口或投递，也不写正式记录。
 *
 * 接受口径（均来自 C-本人旧经历.md 与共用契约.md）：
 * - 输入根为普通对象，必含 expectedVersionId/versionId、branchId、actor、knowledgeId、
 *   chapters、records。两个版本键先做编号形状检查（坏键 invalid），合法但逐字不同返回
 *   version（即使余下字段也坏）；版本门禁先于其余结构。
 * - chapters 稠密数组，至多 256 章，每章 {chapterId,revisionId,text}，chapterId 唯一、
 *   revisionId 为 sha256:<64hex>、text 可为空串；即使没有目标记录也先验章节结构。
 * - records 稠密数组，0–4096 项，每项先经 047 原 `parseKnowledgeRecord` 核基本结构；
 *   任一条（含非本人、非本支线）结构不合法都整份 invalid。随后再按未经修剪的原始编号
 *   （recordId/knowledgeId/holder、可选 branchId/previousRecordId、basis.chapterId）核
 *   形状，不允许解析器 trim 后再匹配。全体 recordId 唯一（不按支线分开）。未提供
 *   branchId 的合法旧行不作为任何支线依据。
 * - 只按显式 branchId + knowledgeId 找行：同支线同 knowledgeId 必须恰好一条初始记录。
 *   没有、多条初始、多人错挂、显式更新（哪怕最后一行记得）、带 previousRecordId 的孤立
 *   行，一律 ineligible；不挑第一、不退回上一条、不按片段或人名补齐。不同支线的同号
 *   不计入目标。选中行 holder 必须精确等于 actor。
 * - 只接受 acquisition='witnessed' 且 memory='remembers'；belief 原值保留，不改写。
 *   含任一 @cut: 话题、带任一 speechId/speechEventId/speechContinuationId、withheld 有值，
 *   或缺原始 perceivedText、有首尾空白、为空、超过 600 个 JS 单元，一律 ineligible；
 *   其中被 047 解析器直接拒绝的非字符串/纯空 perceivedText 按 invalid。
 * - 用这条正式记录的 basis 和“原始”perceivedText 作为 fragment 调 07 `auditPersonalBasis`
 *   （kind=experience，holder/memory 取自记录）。仅本人该行 located（完整引句同版唯一、
 *   片段在其内连续出现）才返回；重复、异版、无章、缺引句、片段拼接或非唯一一律
 *   ineligible。没有真凭据时不用相同文本借位，也不从 content、来源名、topics、私念或
 *   作者注释补文。
 *
 * 输出边界：
 * - 成功精确 `{ok:true,knowledge:[{text,acquisition:'witnessed',belief,memory:'remembers'}]}`，
 *   text 仅为原始本人感知片段；每次都新建普通对象与数组，不透传输入、正文、记录身份、
 *   引句、来源或任何备注。
 * - 失败只有 `{ok:false,code}`：invalid（结构/类型/重复身份/稀疏/超限）、version（两个
 *   合法版本键逐字不同）、ineligible（结构合法但本轮不能作为本人旧经历）。不回显名字、
 *   原文、私念、错误消息、路径、堆栈或异常文本；异常读取也返回固定码，不向调用方抛出。
 * - 入参可深冻结，只读一次所需自身字段，不修改输入、不缓存、不共享可变引用；根与记录上
 *   未声明字段忽略不读。本函数是内部受检输入的窄投影，不能独立充当授权入口；显式不选由
 *   调用方处理（不调用本函数），不能返回空记忆假装选择成功。
 */

import { hasActorCutMarker } from './actor-cut.js';
import { parseKnowledgeRecord } from './knowledge.js';
import type { KnowledgeAcquisition, KnowledgeBelief, KnowledgeMemory } from './knowledge.js';
import { auditPersonalBasis } from './personal-basis.js';

/** C 的失败码：结构坏 invalid、双键不同 version、结构合法但本轮不可用 ineligible。 */
export type WitnessMemoryFailureCode = 'version' | 'invalid' | 'ineligible';

/** 成功时交给 actor 的唯一一条本人旧经历；四键白名单，字段名与 ActorKnowledgeInput 对齐。 */
export interface WitnessMemoryItem {
  /** 仅为原始 perceivedText（本人实际感知的那一小段），不含整句、摘要或作者注释。 */
  readonly text: string;
  readonly acquisition: 'witnessed';
  /** 记录里的 belief 原值，不把怀疑改成相信。 */
  readonly belief: KnowledgeBelief;
  readonly memory: 'remembers';
}

/** 成功结果：有且仅有一条本人旧经历。 */
export interface WitnessMemorySuccess {
  readonly ok: true;
  readonly knowledge: readonly WitnessMemoryItem[];
}

/** 失败结果：只有 ok 与 code 两键，不带原因、路径或异常信息。 */
export interface WitnessMemoryFailure {
  readonly ok: false;
  readonly code: WitnessMemoryFailureCode;
}

export type WitnessMemoryResult = WitnessMemorySuccess | WitnessMemoryFailure;

/** 每份输入最多接受的章节数；超限整体 invalid。 */
const MAX_CHAPTERS = 256;
/** 每份输入最多接受的正式记录数；超限整体 invalid。 */
const MAX_RECORDS = 4096;
/** 原始 perceivedText 的最大长度（按 JS UTF-16 单元计）；更长一律 ineligible。 */
const MAX_PERCEIVED_TEXT = 600;

/** 与共用契约/既有姓名口径一致：C0/C1 控制字符与行分隔符不算合法编号/人名。 */
const NAME_FORBIDDEN = /[\p{Cc}\u2028\u2029]/u;
/** 修订号是上游已给的身份：sha256: 加 64 位小写十六进制；不在纯函数里重算。 */
const REVISION_ID = /^sha256:[0-9a-f]{64}$/u;
const CANONICAL_ARRAY_INDEX = /^(?:0|[1-9][0-9]*)$/u;

/** 记录上会被本模块读取/交给解析器的自身字段；其余字段一律不读、不复制。 */
const RECORD_FIELDS = [
  'kind', 'recordId', 'knowledgeId', 'branchId', 'holder', 'content',
  'acquisition', 'belief', 'memory', 'perceivedText', 'source',
  'speechId', 'speechEventId', 'speechContinuationId', 'topics', 'basis', 'previousRecordId',
] as const;
/** basis 上会被读取的自身字段。 */
const BASIS_FIELDS = ['chapterId', 'revisionId', 'quote'] as const;

function invalid(): WitnessMemoryFailure {
  return { ok: false, code: 'invalid' };
}

function ineligible(): WitnessMemoryFailure {
  return { ok: false, code: 'ineligible' };
}

/** 普通对象：只接受 Object.prototype 或 null 原型；数组、类实例、日期、映射等都不算。 */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** 合法编号/人名/版本键：非空、首尾无空白、无控制字符或行分隔符；不设长度上限，精确区分。 */
function isName(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.trim() === value && !NAME_FORBIDDEN.test(value);
}

/** 修订号：sha256: 加 64 位小写十六进制；是上游已给的身份，不在本模块重算。 */
function isRevisionId(value: unknown): value is string {
  return typeof value === 'string' && REVISION_ID.test(value);
}

/** 只读取自身字段；缺键、继承字段或显式 undefined 都按未给处理（不解读额外字段）。 */
function own(record: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

/**
 * 只接受标准数组：0..length-1 全部存在（稠密）、自身键只有这些下标与 length。
 * 空槽、额外数组属性、非数组或超长一律拒绝；只读一次 length 与各元素，避免边读边变。
 */
function exactArray(value: unknown, max: number): readonly unknown[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const array = value as readonly unknown[];
  const length = array.length;
  if (!Number.isSafeInteger(length) || length > max) return undefined;
  const keys = Reflect.ownKeys(array);
  if (keys.length !== length + 1) return undefined;
  const items: unknown[] = [];
  for (let index = 0; index < length; index += 1) {
    if (!Object.hasOwn(array, index)) return undefined;
    items.push(array[index]);
  }
  for (const key of keys) {
    if (key === 'length') continue;
    if (typeof key !== 'string' || !CANONICAL_ARRAY_INDEX.test(key)) return undefined;
    const index = Number(key);
    if (!Number.isSafeInteger(index) || index >= length) return undefined;
  }
  return items;
}

interface ChapterInfo {
  readonly chapterId: string;
  readonly revisionId: string;
  readonly text: string;
}

/** 一条已过结构检查的正式记录；只保留选区与判定需要的值，不保留可变引用。 */
interface CheckedRecord {
  /** 原始记录对象，仅用于在选中后读取 withheld（未声明字段不复制、不参与匹配）。 */
  readonly raw: Record<string, unknown>;
  readonly recordId: string;
  readonly knowledgeId: string;
  readonly branchId: string | undefined;
  readonly holder: string;
  readonly previousRecordId: string | undefined;
  readonly acquisition: KnowledgeAcquisition;
  readonly belief: KnowledgeBelief;
  readonly memory: KnowledgeMemory;
  readonly topics: readonly string[];
  /** 是否带任一旧任务发言关联；只有三项都齐才算可核对身份，但对本人旧经历一律不收。 */
  readonly speech: boolean;
  /** 原始 perceivedText 值（缺键为 undefined；不采用解析器 trim 后的值）。 */
  readonly perceivedText: unknown;
  readonly basisChapterId: string;
  readonly basisRevisionId: string;
  readonly basisQuote: string;
}

/** 读取一条记录的原始自身字段（每键只读一次），basis/topics 做成普通值副本。 */
function snapshotRecord(raw: Record<string, unknown>): Record<string, unknown> | undefined {
  const captured: Record<string, unknown> = {};
  for (const key of RECORD_FIELDS) {
    if (Object.hasOwn(raw, key)) captured[key] = raw[key];
  }
  if (Object.hasOwn(captured, 'basis')) {
    const rawBasis = captured.basis;
    if (!isPlainObject(rawBasis)) return undefined;
    const basis: Record<string, unknown> = {};
    for (const key of BASIS_FIELDS) {
      if (Object.hasOwn(rawBasis, key)) basis[key] = rawBasis[key];
    }
    captured.basis = basis;
  }
  if (Object.hasOwn(captured, 'topics') && captured.topics !== undefined) {
    // 解析器只对 topics 做每项 trim；稀疏数组/额外属性会在它那里漏过，这里先按契约拒绝。
    const dense = exactArray(captured.topics, Number.MAX_SAFE_INTEGER);
    if (dense === undefined) return undefined;
    captured.topics = [...dense];
  }
  return captured;
}

/**
 * 核一条记录：普通对象 → 047 原解析器 → 原始编号形状 → 记下后续判定所需值。
 * 返回 undefined 表示结构不合法（整份 invalid）。
 */
function readRecord(rawRecord: unknown, seenRecordIds: Set<string>): CheckedRecord | undefined {
  if (!isPlainObject(rawRecord)) return undefined;
  const captured = snapshotRecord(rawRecord);
  if (captured === undefined) return undefined;

  // 047 原解析器核基本结构；basis/topics 已是等值普通副本，编号仍为未修剪原值。
  const parsedResult = parseKnowledgeRecord(captured);
  if (!parsedResult.ok) return undefined;
  const parsed = parsedResult.record;

  // 原始编号形状：不允许解析器 trim 后再匹配；任一记录（含非目标）坏形状都 invalid。
  const rawRecordId = captured.recordId;
  const rawKnowledgeId = captured.knowledgeId;
  const rawHolder = captured.holder;
  const rawBranchId = captured.branchId;
  const rawPreviousRecordId = captured.previousRecordId;
  if (!isName(rawRecordId) || !isName(rawKnowledgeId) || !isName(rawHolder)) return undefined;
  if (Object.hasOwn(captured, 'branchId') && !isName(rawBranchId)) return undefined;
  if (Object.hasOwn(captured, 'previousRecordId') && rawPreviousRecordId !== undefined && !isName(rawPreviousRecordId)) {
    return undefined;
  }
  const basis = captured.basis as Record<string, unknown>;
  const basisChapterId = basis.chapterId;
  if (!isName(basisChapterId)) return undefined;
  const basisRevisionId = basis.revisionId;
  const basisQuote = basis.quote;
  if (!isRevisionId(basisRevisionId) || typeof basisQuote !== 'string' || basisQuote.trim().length === 0) {
    return undefined;
  }

  // 全体 recordId 唯一（不按支线或人分开）；重复关键身份整份 invalid。
  if (seenRecordIds.has(rawRecordId)) return undefined;
  seenRecordIds.add(rawRecordId);

  return {
    raw: rawRecord,
    recordId: rawRecordId,
    knowledgeId: rawKnowledgeId,
    branchId: rawBranchId as string | undefined,
    holder: rawHolder,
    previousRecordId: rawPreviousRecordId as string | undefined,
    acquisition: parsed.acquisition,
    belief: parsed.belief,
    memory: parsed.memory,
    topics: parsed.topics,
    speech: parsed.speechId !== undefined
      || parsed.speechEventId !== undefined
      || parsed.speechContinuationId !== undefined,
    perceivedText: captured.perceivedText,
    basisChapterId,
    basisRevisionId,
    basisQuote,
  };
}

function select(input: unknown): WitnessMemoryResult {
  if (!isPlainObject(input)) return invalid();

  // 版本门禁先于其余结构：两个键都要合法，合法但逐字不同立即 version（即使余下也坏）。
  const expectedVersionId = own(input, 'expectedVersionId');
  const versionId = own(input, 'versionId');
  if (!isName(expectedVersionId) || !isName(versionId)) return invalid();
  if (expectedVersionId !== versionId) return { ok: false, code: 'version' };

  // 本组显式编号：支线、本人、目标认知；均为精确值，不 trim 修复。
  const branchId = own(input, 'branchId');
  const actor = own(input, 'actor');
  const knowledgeId = own(input, 'knowledgeId');
  if (!isName(branchId) || !isName(actor) || !isName(knowledgeId)) return invalid();

  // 章节结构即使没有目标记录也要先验（与 07 同口径：普通对象、唯一 chapterId、修订号形状）。
  const rawChapters = exactArray(own(input, 'chapters'), MAX_CHAPTERS);
  if (rawChapters === undefined) return invalid();
  const chapters: ChapterInfo[] = [];
  const chapterIds = new Set<string>();
  for (const rawChapter of rawChapters) {
    if (!isPlainObject(rawChapter)) return invalid();
    const chapterId = own(rawChapter, 'chapterId');
    const revisionId = own(rawChapter, 'revisionId');
    const text = own(rawChapter, 'text');
    if (!isName(chapterId) || !isRevisionId(revisionId) || typeof text !== 'string') return invalid();
    if (chapterIds.has(chapterId)) return invalid();
    chapterIds.add(chapterId);
    chapters.push({ chapterId, revisionId, text });
  }

  // 记录结构：全部先过 047 解析器与原始编号形状，再谈选哪一条；坏记录 invalid，不返回部分结果。
  const rawRecords = exactArray(own(input, 'records'), MAX_RECORDS);
  if (rawRecords === undefined) return invalid();
  const seenRecordIds = new Set<string>();
  const records: CheckedRecord[] = [];
  for (const rawRecord of rawRecords) {
    const record = readRecord(rawRecord, seenRecordIds);
    if (record === undefined) return invalid();
    records.push(record);
  }

  // 只按显式支线 + knowledgeId 找行；同支线同 knowledgeId 必须恰好一条初始记录。
  const targetRows = records.filter(record => record.branchId === branchId && record.knowledgeId === knowledgeId);
  if (targetRows.length !== 1) return ineligible();
  const target = targetRows[0];
  if (target === undefined) return ineligible();
  // 带 previousRecordId 说明它不是初始记录（或前序缺失成为孤立链）；不能退到上一条。
  if (target.previousRecordId !== undefined) return ineligible();

  // 已选行必须是本人；不接受同标识的大小写/空格近似，也不按名字从别处补。
  if (target.holder !== actor) return ineligible();

  // 只收亲历且记得；belief 不参与筛选，稍后原值带出。
  if (target.acquisition !== 'witnessed' || target.memory !== 'remembers') return ineligible();

  // 内部保留标记、旧任务发言关联、上游 withheld 标记都不是可交给演员的本人旧经历。
  if (hasActorCutMarker(target.topics)) return ineligible();
  if (target.speech) return ineligible();
  if (own(target.raw, 'withheld') !== undefined) return ineligible();

  // 原始 perceivedText：必须存在、无首尾空白、非空、不超过 600 个 JS 单元；不借 content 等补文。
  const text = target.perceivedText;
  if (typeof text !== 'string') return ineligible();
  if (text.length === 0 || text.trim() !== text || text.length > MAX_PERCEIVED_TEXT) return ineligible();

  // 07 原核对：kind=experience，holder/memory 取自正式记录，fragment 用原始 perceivedText，
  // basis 用正式记录的原始三字段；只有本人该行 located（同版唯一、片段在完整引句内）才可用。
  const audited = auditPersonalBasis({
    expectedVersionId,
    versionId,
    chapters,
    actor,
    items: [{
      holder: target.holder,
      kind: 'experience',
      memory: target.memory,
      basis: { chapterId: target.basisChapterId, revisionId: target.basisRevisionId, quote: target.basisQuote },
      fragment: text,
    }],
  });
  if (!audited.ok) return { ok: false, code: audited.code };
  const row = audited.rows[0];
  if (audited.rows.length !== 1 || row === undefined) return invalid();
  if (row.state !== 'located') return ineligible();

  // 成功严格白名单：只给原始本人感知片段与四个约定键，belief 原样保留。
  return { ok: true, knowledge: [{ text, acquisition: 'witnessed', belief: target.belief, memory: 'remembers' }] };
}

/**
 * 从正式人物所知记录中选出一条可用的本人旧经历（只读、纯同步、不缓存、不改输入）。
 *
 * 只有显式 branchId + knowledgeId 唯一初始记录、holder 精确等于 actor、亲历且记得、
 * 原始 perceivedText 合法且经 07 核对在同版同句有唯一出处时才成功；
 * 成功结果只含 `{ok:true,knowledge:[{text,acquisition:'witnessed',belief,memory:'remembers'}]}`，
 * 失败只含 `{ok:false,code}`（invalid/version/ineligible）。不返回空记忆，不补文、不借位。
 *
 * @param input 普通对象：expectedVersionId/versionId、branchId、actor、knowledgeId、chapters、records。
 * @returns 成功为唯一一条本人感知片段；失败为固定码。
 */
export function selectWitnessMemory(input: unknown): WitnessMemoryResult {
  try {
    return select(input);
  } catch {
    // 坏 getter、代理或其它异常读取一律按坏输入处理，不向调用方泄漏原生异常或异常信息。
    return invalid();
  }
}
