/**
 * 全线 04B｜C 线内部共用：严格结构读取、命名与安全结果。
 *
 * 只做结构、类型、字符与长度检查；不读文件、不联网、不改入参，也不回显输入正文。
 * 失败只暴露固定机器码与中文短说明。
 */

import type { Full04bCode, Full04bResult } from './full04b-core-contract.js';

/** 与既有入场/派发上限对齐：姓名 80、place 200、quote 4000、本场人 8。 */
export const FULL04B_C_BASE_LIMITS = {
  name: 80,
  place: 200,
  quote: 4000,
  people: 8,
} as const;

export class Full04bCProblem {
  readonly code: Full04bCode;
  readonly safeMessage: string;

  constructor(code: Full04bCode, message: string) {
    this.code = code;
    this.safeMessage = message;
  }
}

export function rejectFull04bC(code: Full04bCode, message: string): never {
  throw new Full04bCProblem(code, message);
}

export function full04bCFailure<T>(error: unknown, fallback: string): Full04bResult<T> {
  if (error instanceof Full04bCProblem) {
    return { ok: false, code: error.code, message: error.safeMessage };
  }
  return { ok: false, code: 'invalid', message: fallback };
}

const CONTROL = /[\p{Cc}\u2028\u2029]/u;

export function hasLoneSurrogate(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = text.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      index += 1;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      return true;
    }
  }
  return false;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export function isDay(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export type CFields = ReadonlyMap<string, unknown>;

/**
 * 只读对象自身的可枚举数据属性：不触发 getter；未知键、符号键、访问器或不可枚举属性视为形状不符。
 * 可选键显式为 undefined 时按缺省处理（与既有模块一致）。
 */
export function readCFields(
  value: unknown,
  required: readonly string[],
  optional: readonly string[] = [],
): CFields | undefined {
  if (!isPlainObject(value)) return undefined;
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string') return undefined;
    if (!required.includes(key) && !optional.includes(key)) return undefined;
  }
  const fields = new Map<string, unknown>();
  for (const key of required) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || descriptor.enumerable !== true || !('value' in descriptor)) return undefined;
    fields.set(key, descriptor.value);
  }
  for (const key of optional) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined) continue;
    if (descriptor.enumerable !== true || !('value' in descriptor)) return undefined;
    if (descriptor.value === undefined) continue;
    fields.set(key, descriptor.value);
  }
  return fields;
}

/** 读取键任意的普通对象（world.initial / space.at）；键数与访问器均受检。 */
export function readCOpenRecord(value: unknown, maxKeys: number, what: string): Map<string, unknown> {
  if (!isPlainObject(value)) rejectFull04bC('invalid', `${what}必须是普通对象`);
  const own = Reflect.ownKeys(value);
  if (own.length > maxKeys) rejectFull04bC('limit', `${what}超过键数上限（${maxKeys}）`);
  const out = new Map<string, unknown>();
  for (const key of own) {
    if (typeof key !== 'string') rejectFull04bC('invalid', `${what}不能包含符号键`);
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || descriptor.enumerable !== true || !('value' in descriptor)) {
      rejectFull04bC('invalid', `${what}只能包含可枚举的数据属性`);
    }
    out.set(key, descriptor.value);
  }
  return out;
}

/** 姓名/编号/地点名：非空、无首尾空白、无控制字符与孤立代理项、有界。 */
export function requireCleanName(value: unknown, what: string, max: number): string {
  if (typeof value !== 'string') rejectFull04bC('invalid', `${what}必须是字符串`);
  if (value.trim().length === 0) rejectFull04bC('invalid', `${what}不能为空`);
  if (value.trim() !== value) rejectFull04bC('invalid', `${what}不能有首尾空白`);
  if (CONTROL.test(value) || hasLoneSurrogate(value)) rejectFull04bC('invalid', `${what}包含不可见字符`);
  if (value.length > max) rejectFull04bC('limit', `${what}超过长度上限（${max}）`);
  return value;
}

/** 自由标签（本场 place）：非空、可有内部空白、不裁剪原值；无不可见控制字符、有界。 */
export function requireFreeLabel(value: unknown, what: string, max: number): string {
  if (typeof value !== 'string') rejectFull04bC('invalid', `${what}必须是字符串`);
  if (value.trim().length === 0) rejectFull04bC('invalid', `${what}不能为空`);
  if (CONTROL.test(value) || hasLoneSurrogate(value)) rejectFull04bC('invalid', `${what}包含不可见字符`);
  if (value.length > max) rejectFull04bC('limit', `${what}超过长度上限（${max}）`);
  return value;
}

/** 本场名单：1..8 位、非空、无首尾空白、无控制字符、不重复；保持输入顺序。 */
export function readCPeople(value: unknown): readonly string[] {
  if (!Array.isArray(value)) rejectFull04bC('invalid', 'people 必须是人物名数组');
  const raw: readonly unknown[] = value;
  if (raw.length === 0) rejectFull04bC('invalid', 'people 至少需要一位人物');
  if (raw.length > FULL04B_C_BASE_LIMITS.people) {
    rejectFull04bC('limit', `people 最多 ${FULL04B_C_BASE_LIMITS.people} 位`);
  }
  const names: string[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < raw.length; index += 1) {
    const name = requireCleanName(raw[index], `people 第 ${index + 1} 位`, FULL04B_C_BASE_LIMITS.name);
    if (seen.has(name)) rejectFull04bC('conflict', `people 第 ${index + 1} 位与前面重复`);
    seen.add(name);
    names.push(name);
  }
  return names;
}

/** 仅校验并丢弃主控核源用的 quote；不进入任何视图。 */
export function readCQuote(fields: CFields, what: string): void {
  if (!fields.has('quote')) return;
  const quote = fields.get('quote');
  if (typeof quote !== 'string') rejectFull04bC('invalid', `${what}的 quote 必须是字符串`);
  if (quote.length > FULL04B_C_BASE_LIMITS.quote) {
    rejectFull04bC('limit', `${what}的 quote 超过长度上限（${FULL04B_C_BASE_LIMITS.quote}）`);
  }
}

/** 安全写入任意字符串键（包括 "__proto__"）：只建自有数据属性。 */
export function defineCOwn<T>(target: Record<string, T>, key: string, value: T): void {
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
}
