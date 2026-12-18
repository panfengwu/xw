/**
 * P｜精确试改一处，只在内存（并行 12）。
 *
 * 唯一导出同步纯函数 proposeSingleEdit(input)。只接受普通或空原型对象的精确三键
 * {text, quote, replacement}：逐键读取自有可枚举数据描述符，不触发 getter；拒绝多余键、
 * symbol、访问器、显式 undefined、非普通对象等，失败一律只有 {ok:false, code} 两键。
 *
 * 口径：
 * - text 须为非空白、无孤立代理项的字符串，CRLF 与单 CR 规范为 LF 后最多 1,000,000 个
 *   JS UTF-16 单元；quote 原始长度 1–600、非空白、无首尾空白；replacement 原始长度
 *   0–2000，不裁边、可为空串或纯空白。quote/replacement 内部只允许 tab、LF、CRLF、CR，
 *   拒其他 Cc、U+2028、U+2029 与孤立代理项。三者的 CRLF/单 CR 都规范为 LF，不做 Unicode 归一。
 * - 唯一位置只用旧 locatePreviewBasis 判定（重叠起点计入）：missing/multiple 原样返回，
 *   不选第一处、不按行号猜、不做语义搜索。
 * - 唯一命中后用 slice 拼接：只把该处原字换成 replacement 的 LF 规范内容，不把 `$&`、`$1`
 *   等当替换指令；editLine 是替换前起点行号。结果为空或仅空白、拟稿超过 1,000,000 单元即失败。
 * - 不改输入、不缓存、不共享可变结果；成功精确 {ok:true, proposedText, editLine}。
 */

import { locatePreviewBasis } from './preview-location.js';

/** 失败码：输入非法、正文/拟稿超限、查无原句、原句不唯一。 */
type EditFailureCode = 'invalid' | 'limit' | 'missing' | 'multiple';

/** 成功给出可回查的拟稿与替换前起点行号；失败只有 ok/code 两键。 */
type EditResult =
  | { readonly ok: true; readonly proposedText: string; readonly editLine: number }
  | { readonly ok: false; readonly code: EditFailureCode };

/** 旧章正文与拟稿共用的上限：LF 规范后的 JS UTF-16 单元数。 */
const MAX_TEXT_UNITS = 1_000_000;
/** quote 的原始 UTF-16 单元数上限。 */
const MAX_QUOTE_UNITS = 600;
/** replacement 的原始 UTF-16 单元数上限。 */
const MAX_REPLACEMENT_UNITS = 2_000;
/** 输入精确白名单：恰好这三个自有可枚举数据字段。 */
const INPUT_KEYS: ReadonlySet<string> = new Set(['text', 'quote', 'replacement']);
/** 引文与替换文禁止的字符：除 tab/LF/CR 外的 Cc，以及 U+2028/U+2029。 */
const FORBIDDEN_EDIT_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u2028\u2029]/u;

function fail(code: EditFailureCode): EditResult {
  return { ok: false, code };
}

/** 非数组对象，仅用于普通对象判定的前置过滤。 */
function isRecordValue(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 普通对象：只接受 Object.prototype 或 null 原型；数组、类实例、日期、映射等都不算。 */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  try {
    // Array.isArray 本身也可能因传入的是已撤销的代理而抛错。
    if (!isRecordValue(value)) return false;
    const prototype: unknown = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
  } catch {
    return false;
  }
}

/** 检测孤立代理项；成对代理项按一个 UTF-16 码元对正常通过。 */
function hasLoneSurrogate(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = index + 1 < value.length ? value.charCodeAt(index + 1) : 0;
      if (next < 0xdc00 || next > 0xdfff) return true;
      index += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

/** 正文换行规范化：CRLF 与单独 CR 各规范为一个 LF；不裁边、不补换行、不做 Unicode 归一。 */
function toLf(value: string): string {
  return value.replace(/\r\n?/gu, '\n');
}

/** 从输入对象安全复制的三个字符串字段。 */
interface RequestFields {
  readonly text: string;
  readonly quote: string;
  readonly replacement: string;
}

/**
 * 核对精确形状并读取三键；只读自有属性描述符，绝不触发 getter。
 * 任何反射异常、多余/缺失键、symbol、访问器、非可枚举字段、非字符串值都返回 undefined。
 */
function readRequest(input: unknown): RequestFields | undefined {
  if (!isPlainObject(input)) return undefined;

  let names: string[];
  try {
    if (Object.getOwnPropertySymbols(input).length > 0) return undefined;
    names = Object.getOwnPropertyNames(input);
  } catch {
    return undefined;
  }
  if (names.length !== INPUT_KEYS.size) return undefined;

  const values = new Map<string, unknown>();
  for (const name of names) {
    if (!INPUT_KEYS.has(name)) return undefined;
    let descriptor: PropertyDescriptor | undefined;
    try {
      descriptor = Object.getOwnPropertyDescriptor(input, name);
    } catch {
      return undefined;
    }
    if (descriptor === undefined || descriptor.enumerable !== true || !('value' in descriptor)) {
      return undefined;
    }
    values.set(name, descriptor.value);
  }

  const text = values.get('text');
  const quote = values.get('quote');
  const replacement = values.get('replacement');
  if (typeof text !== 'string' || typeof quote !== 'string' || typeof replacement !== 'string') {
    return undefined;
  }
  return { text, quote, replacement };
}

/** quote 原始口径：长度 1–600、非空白、无首尾空白、无禁用字符/孤立代理项。 */
function isValidQuote(value: string): boolean {
  return value.length >= 1
    && value.length <= MAX_QUOTE_UNITS
    && value.trim() === value
    && !FORBIDDEN_EDIT_CHARS.test(value)
    && !hasLoneSurrogate(value);
}

/** replacement 原始口径：长度 0–2000、不裁边、可为空串或纯空白、无禁用字符/孤立代理项。 */
function isValidReplacement(value: string): boolean {
  return value.length <= MAX_REPLACEMENT_UNITS
    && !FORBIDDEN_EDIT_CHARS.test(value)
    && !hasLoneSurrogate(value);
}

/**
 * 在内存里精确试改唯一一处原句。
 * @param input 未知输入；须为普通或空原型对象，恰有 text、quote、replacement 三个可枚举自有数据字段。
 * @returns 成功 {ok:true, proposedText, editLine}；失败 {ok:false, code}。同步、不抛异常、不改输入。
 */
export function proposeSingleEdit(input: unknown): EditResult {
  const fields = readRequest(input);
  if (fields === undefined) return fail('invalid');
  const { text, quote, replacement } = fields;

  // quote/replacement 的格式与超限都是 invalid，先于定位与正文 limit 判定。
  if (!isValidQuote(quote)) return fail('invalid');
  if (!isValidReplacement(replacement)) return fail('invalid');

  // 旧章：先按 LF 规范，再核长度上限；非空白、无孤立代理项。
  const textLf = toLf(text);
  if (textLf.length > MAX_TEXT_UNITS) return fail('limit');
  if (!/\S/u.test(textLf) || hasLoneSurrogate(textLf)) return fail('invalid');

  const quoteLf = toLf(quote);
  const replacementLf = toLf(replacement);

  // 唯一位置完全复用旧定位器：重叠起点也计数，不选第一处、不猜行号、不做语义搜索。
  const spot = locatePreviewBasis(textLf, quoteLf);
  if (spot.match === 'missing') return fail('missing');
  if (spot.match === 'multiple') return fail('multiple');
  const point = spot.points[0];
  if (point === undefined) return fail('missing');

  // 只在该唯一命中处用 slice 拼接，替换文按字面内容进入，不解释 $&、$1 等替换指令。
  const proposedText = textLf.slice(0, point.offset)
    + replacementLf
    + textLf.slice(point.offset + quoteLf.length);

  if (proposedText.length > MAX_TEXT_UNITS) return fail('limit');
  if (!/\S/u.test(proposedText) || hasLoneSurrogate(proposedText)) return fail('invalid');

  // editLine 取替换前起点行号；不补句号或结尾换行，保留其他空白与组合字符。
  return { ok: true, proposedText, editLine: point.line };
}
