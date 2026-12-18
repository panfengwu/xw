/**
 * C｜按人核对旧话、往事、关系依据：哪项有同版原文位置，哪项不能直接用（只读、纯同步）。
 *
 * 本模块只做内部、主笔侧的只读核对，不写盘、不读会话、不发请求、不注册工具、不改正文、
 * 不选下一步；结果不送演员，也不进入知识、关系、沙盘或正式记录。每行独立判断：
 * - author、private 或 memory 不是 remembers：held，不检索；不能把未知当忘记，
 *   也不能从记得推成相信（belief 等可选字段不解读、不参与结论）。
 * - 其它行必须显式给出 fragment，且 fragment 是 basis.quote.trim() 内的逐字连续子串，
 *   否则 held；不从整句或全章捞取。片段只是上游声称，不能证明它没有别人的心事。
 * - 通过后按 basis.chapterId 只查该章：无章 unavailable；同章但修订不同 stale；
 *   再用 locatePreviewBasis 定位完整 quote：非唯一 missing/multiple，唯一 located。
 * - 仅 located 给原句唯一 {offset,line}，其余 point 为 null；located 只说明找到出处，
 *   不表示获准投给演员，也不证明人物知道、听见、记全、相信或事情真的发生。
 *
 * 输入与输出边界：
 * - 输入根须为普通对象，必含 expectedVersionId/versionId；两者都是上游给出的完整、不透明
 *   版本键（非空、首尾无空白、无控制字符，可为长串），逐字相同才继续；不同返回 version。
 * - chapters 至多 256 章、chapterId 唯一；items 至多 128 项；数组必须稠密。
 *   所有行先做结构检查，任一行（含 holder 不是 actor 的行）结构不合法都返回 invalid。
 * - 仅列 holder 精确等于 actor 的行，按原输入下标；无此人返回空 rows。
 *   不按姓名匹配全书、不按同字去重、不造情感倾向、不反向投递、不跨调用记忆、不改输入、不抛异常。
 * - 成功精确 {ok:true,rows:[{index,state,point}]}；失败只有 {ok:false,code}（version/invalid）。
 *   不回显人物名、原文、引句、私念、片段、章节/修订号、路径或异常；未规定额外字段不解读、不复制。
 * - 人物是否真的知道、是否听见、片段是否听全、是否另有来源，仍须上游/主笔另行证明；
 *   本轮不改变任何演员输入。
 */

import { locatePreviewBasis } from './preview-location.js';

/** 一行依据的核对结论；located 只表示完整引句在同版章节里有唯一字面位置，不代表获准投人。 */
export type PersonalBasisState = 'held' | 'unavailable' | 'stale' | 'missing' | 'multiple' | 'located';

/** 原句唯一命中位置：offset 为规范化 LF 正文中的 UTF-16 下标（0 起），line 为 LF 行号（1 起）。 */
export interface PersonalBasisPoint {
  readonly offset: number;
  readonly line: number;
}

/** 一条属于 actor 的候选依据行的核对结果；index 是该项在输入 items 中的原下标。 */
export interface PersonalBasisRow {
  readonly index: number;
  readonly state: PersonalBasisState;
  /** 仅 located 为原句唯一位置，其余一律 null。 */
  readonly point: PersonalBasisPoint | null;
}

/** 失败码：version 仅表示两个版本键都合法但逐字不同；其余结构问题一律 invalid。 */
export type PersonalBasisFailureCode = 'version' | 'invalid';

/** 失败结果：只有 ok 与 code 两个键，不带原因、路径或异常信息。 */
export interface PersonalBasisFailure {
  readonly ok: false;
  readonly code: PersonalBasisFailureCode;
}

/** 成功结果：只列 holder 精确等于 actor 的行，按原输入下标排列。 */
export interface PersonalBasisSuccess {
  readonly ok: true;
  readonly rows: readonly PersonalBasisRow[];
}

export type PersonalBasisResult = PersonalBasisSuccess | PersonalBasisFailure;

type ItemKind = 'heard' | 'experience' | 'relationship' | 'author' | 'private';
type MemoryState = 'remembers' | 'forgot' | 'uncertain' | 'unknown';

/** 每份输入最多接受的章节数；超限整体 invalid。 */
const MAX_CHAPTERS = 256;
/** 每份输入最多接受的候选依据行数；超限整体 invalid。 */
const MAX_ITEMS = 128;

const ITEM_KINDS: readonly ItemKind[] = ['heard', 'experience', 'relationship', 'author', 'private'];
const MEMORY_STATES: readonly MemoryState[] = ['remembers', 'forgot', 'uncertain', 'unknown'];

/** 与既有姓名口径一致：C0/C1 控制字符与行分隔符不算合法编号/人名。 */
const NAME_FORBIDDEN = /[\p{Cc}\u2028\u2029]/u;
/** 修订号是上游已给的身份：sha256: 加 64 位小写十六进制；不在纯函数里重算。 */
const REVISION_ID = /^sha256:[0-9a-f]{64}$/u;
const CANONICAL_ARRAY_INDEX = /^(?:0|[1-9][0-9]*)$/u;

interface Basis {
  readonly chapterId: string;
  readonly revisionId: string;
  readonly quote: string;
}

interface Chapter {
  readonly chapterId: string;
  readonly revisionId: string;
  readonly text: string;
}

interface Item {
  readonly holder: string;
  readonly kind: ItemKind;
  readonly memory: MemoryState;
  readonly basis: Basis;
  /** undefined 表示未给；显式 undefined 也按未给处理（可选字段），null/空白/非字符串 invalid。 */
  readonly fragment: string | undefined;
}

/** 普通对象：只接受 Object.prototype 或 null 原型；数组、类实例、日期、映射等都不算。 */
function isObject(value: unknown): value is Record<string, unknown> {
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

function isOneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value);
}

/** 只读取自身字段；缺键、继承字段或显式 undefined 都按未给处理（不解读额外字段）。 */
function own(record: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

/**
 * 只接受标准数组：0..length-1 全部存在（稠密）、自身键只有这些下标与 length。
 * 空槽、额外数组属性、非数组或超长一律拒绝；读取一次 length 与各元素，避免边读边变。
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

/** 读取一条 basis：三个字段均须合法；quote 为非空白字符串（定位时只 trim，内部不二次规范）。 */
function readBasis(raw: unknown): Basis | undefined {
  if (!isObject(raw)) return undefined;
  const chapterId = own(raw, 'chapterId');
  const revisionId = own(raw, 'revisionId');
  const quote = own(raw, 'quote');
  if (!isName(chapterId) || !isRevisionId(revisionId)) return undefined;
  if (typeof quote !== 'string' || quote.trim().length === 0) return undefined;
  return { chapterId, revisionId, quote };
}

/** 读取一章：chapterId 合法、revisionId 为 sha256:<64hex>、text 为字符串（可空）。 */
function readChapter(raw: unknown): Chapter | undefined {
  if (!isObject(raw)) return undefined;
  const chapterId = own(raw, 'chapterId');
  const revisionId = own(raw, 'revisionId');
  const text = own(raw, 'text');
  if (!isName(chapterId) || !isRevisionId(revisionId) || typeof text !== 'string') return undefined;
  return { chapterId, revisionId, text };
}

/**
 * 读取一条候选依据行：holder、kind、memory、basis 必填且合法；fragment 未给（undefined）合法，
 * 给了就必须是非空白字符串。target/source/belief/privateNote 等额外字段不解读、不校验、不复制。
 */
function readItem(raw: unknown): Item | undefined {
  if (!isObject(raw)) return undefined;
  const holder = own(raw, 'holder');
  const kind = own(raw, 'kind');
  const memory = own(raw, 'memory');
  const basis = readBasis(own(raw, 'basis'));
  const fragment = own(raw, 'fragment');
  if (!isName(holder) || !isOneOf(kind, ITEM_KINDS) || !isOneOf(memory, MEMORY_STATES) || basis === undefined) {
    return undefined;
  }
  if (fragment !== undefined && (typeof fragment !== 'string' || fragment.trim().length === 0)) return undefined;
  return { holder, kind, memory, basis, fragment };
}

interface Verdict {
  readonly state: PersonalBasisState;
  readonly point: PersonalBasisPoint | null;
}

/**
 * 核对一条属于 actor 的行：
 * 1) author/private 或 memory 非 remembers -> held（不检索；不把未知当忘记，也不推断相信）；
 * 2) 缺 fragment 或 fragment 不是 basis.quote.trim() 的逐字连续子串 -> held（不从整句捞取）；
 * 3) 只按 basis.chapterId 查该章：无章 unavailable；同章修订不同 stale；
 * 4) 用 locatePreviewBasis 定位完整 quote：非唯一 missing/multiple，唯一 located 并给唯一点。
 */
function auditItem(item: Item, chapters: ReadonlyMap<string, Chapter>): Verdict {
  if (item.kind === 'author' || item.kind === 'private' || item.memory !== 'remembers') {
    return { state: 'held', point: null };
  }
  if (item.fragment === undefined || !item.basis.quote.trim().includes(item.fragment)) {
    return { state: 'held', point: null };
  }
  const chapter = chapters.get(item.basis.chapterId);
  if (chapter === undefined) return { state: 'unavailable', point: null };
  if (chapter.revisionId !== item.basis.revisionId) return { state: 'stale', point: null };
  const spot = locatePreviewBasis(chapter.text, item.basis.quote);
  if (spot.match === 'missing') return { state: 'missing', point: null };
  if (spot.match === 'multiple') return { state: 'multiple', point: null };
  const first = spot.points[0];
  if (first === undefined) return { state: 'missing', point: null };
  return { state: 'located', point: { offset: first.offset, line: first.line } };
}

function audit(input: unknown): PersonalBasisResult {
  if (!isObject(input)) return { ok: false, code: 'invalid' };

  // 版本门禁先于其余结构：两个版本键都须合法且逐字相同，才继续处理 chapters/actor/items。
  const expectedVersionId = own(input, 'expectedVersionId');
  const versionId = own(input, 'versionId');
  if (!isName(expectedVersionId) || !isName(versionId)) return { ok: false, code: 'invalid' };
  if (expectedVersionId !== versionId) return { ok: false, code: 'version' };

  const actor = own(input, 'actor');
  if (!isName(actor)) return { ok: false, code: 'invalid' };

  const rawChapters = exactArray(own(input, 'chapters'), MAX_CHAPTERS);
  if (rawChapters === undefined) return { ok: false, code: 'invalid' };
  const chapters = new Map<string, Chapter>();
  for (const rawChapter of rawChapters) {
    const chapter = readChapter(rawChapter);
    // chapterId 是章的身份：重复（即使内容或修订相同）一律整份 invalid。
    if (chapter === undefined || chapters.has(chapter.chapterId)) return { ok: false, code: 'invalid' };
    chapters.set(chapter.chapterId, chapter);
  }

  // 所有行都先做结构检查（包括 holder 不是 actor 的行）；任一行不合法，整份 invalid，不返回部分结果。
  const rawItems = exactArray(own(input, 'items'), MAX_ITEMS);
  if (rawItems === undefined) return { ok: false, code: 'invalid' };
  const items: Item[] = [];
  for (const rawItem of rawItems) {
    const item = readItem(rawItem);
    if (item === undefined) return { ok: false, code: 'invalid' };
    items.push(item);
  }

  const rows: PersonalBasisRow[] = [];
  for (const [index, item] of items.entries()) {
    // 只列本人行：精确相等，不 trim、不忽略大小写、不做前缀/同字匹配；关系方向只看 holder。
    if (item.holder !== actor) continue;
    const verdict = auditItem(item, chapters);
    rows.push({ index, state: verdict.state, point: verdict.point });
  }
  return { ok: true, rows };
}

/**
 * 按人核对一批候选依据行是否有同版原文位置（只读、纯同步、不缓存、不改输入）。
 *
 * 结果只说明字面定位状态，不判断人物是否知道、听见、记全、相信或事情是否发生；
 * 也不判断证据方向、情感倾向或能否投给演员。成功行只含 index/state/point，失败只含 ok/code。
 *
 * @param input 普通对象：expectedVersionId/versionId、chapters、actor、items。
 * @returns 成功 `{ok:true,rows}`（仅 holder 精确等于 actor 的行，按原下标）；失败 `{ok:false,code}`。
 */
export function auditPersonalBasis(input: unknown): PersonalBasisResult {
  try {
    return audit(input);
  } catch {
    // 坏 getter、代理或其它异常读取一律按坏输入处理，不向调用方泄漏原生异常或异常信息。
    return { ok: false, code: 'invalid' };
  }
}
