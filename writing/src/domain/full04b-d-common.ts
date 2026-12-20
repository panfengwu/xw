/**
 * 全线 04B · D 线共享的纯小工具：上限、安全带码失败、形状/文本/标签校验、标签归一。
 *
 * 只放纯函数：不读盘、不联网、不感知宿主；错误只带机器码与不含原文的中文短说明。
 * 上限与 `full04b-core-prep.ts` 的 SCENE_PREP_LIMITS 对齐（consequences/claims ≤ 64 等），
 * 并由本模块独立强制，调用方不得依赖上游已校验。
 */
import type { Full04bCode, Full04bResult } from './full04b-core-contract.js';

/** D 线自己的有限上限；入口/测试按这里断言。 */
export const FULL04B_D_LIMITS = {
  /** 资料原文（materialText）最多 512KiB 字符（对齐入口的 sourceBytes 上限）。 */
  materialText: 512 * 1024,
  people: 8,
  name: 80,
  id: 80,
  text: 4000,
  quote: 4000,
  consequences: 64,
  claims: 64,
  claimKey: 200,
  claimValue: 2000,
  claimAt: 200,
  chapterTitle: 200,
  chapterText: 2_000_000,
  lifePerHolder: 64,
} as const;

/** 内部拒绝：只在 D 线模块内抛出，由公开导出函数捕获后转成 `Full04bResult`。 */
export class Full04bDReject extends Error {
  readonly code: Full04bCode;

  constructor(code: Full04bCode, message: string) {
    super(message);
    this.name = 'Full04bDReject';
    this.code = code;
  }
}

export function full04bDFailure<T>(code: Full04bCode, message: string): Full04bResult<T> {
  return { ok: false, code, message };
}

/**
 * 只接受普通对象（Object 原型或 null 原型）；数组、Date、Map、类实例等一律不算。
 * 读取属性由调用方整体 try/catch 包裹，getter 抛错不会逃出公开入口。
 */
export function isFull04bDRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** 姓名/人名键：非空、无首尾空白、无控制字符、有界；保留原值。 */
const D_NAME_CONTROL = /[\p{Cc}\u2028\u2029]/u;
/** 自由标签（at / key / id 等）：只禁不可见控制字符，允许内部空格与标点。 */
const D_LABEL_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u2028\u2029]/u;

export function takeFull04bDName(value: unknown, what: string, max: number = FULL04B_D_LIMITS.name): string {
  if (typeof value !== 'string') throw new Full04bDReject('invalid', `${what}必须是字符串`);
  if (value.trim().length === 0) throw new Full04bDReject('invalid', `${what}不能为空`);
  if (value.trim() !== value) throw new Full04bDReject('invalid', `${what}不能有首尾空白`);
  if (value.length > max) throw new Full04bDReject('limit', `${what}超过长度上限（${max}）`);
  if (D_NAME_CONTROL.test(value)) throw new Full04bDReject('invalid', `${what}不能包含控制字符`);
  return value;
}

/** 正文/引文/主张值：非空（trim 后）、有界；保留原值（含空白与换行）。 */
export function takeFull04bDText(value: unknown, what: string, max: number): string {
  if (typeof value !== 'string') throw new Full04bDReject('invalid', `${what}必须是字符串`);
  if (value.trim().length === 0) throw new Full04bDReject('invalid', `${what}不能为空`);
  if (value.length > max) throw new Full04bDReject('limit', `${what}超过长度上限（${max}）`);
  return value;
}

/** 标识/标签：非空（trim 后）、有界、不含不可见控制字符；保留原值。 */
export function takeFull04bDLabel(value: unknown, what: string, max: number): string {
  if (typeof value !== 'string') throw new Full04bDReject('invalid', `${what}必须是字符串`);
  if (value.trim().length === 0) throw new Full04bDReject('invalid', `${what}不能为空`);
  if (value.length > max) throw new Full04bDReject('limit', `${what}超过长度上限（${max}）`);
  if (D_LABEL_CONTROL.test(value)) throw new Full04bDReject('invalid', `${what}不能包含不可见控制字符`);
  return value;
}

export function takeFull04bDSafeInt(value: unknown, what: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Full04bDReject('invalid', `${what}必须是非负安全整数`);
  }
  return value;
}

/** 未知键直接拒绝：只回显字段名（不是用户原文），不回显字段值。 */
export function rejectUnknownFull04bDKeys(
  record: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  what: string,
): void {
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) {
      throw new Full04bDReject('invalid', `${what}包含未识别的字段「${key}」`);
    }
  }
}

/**
 * “去空白标点归一”：去掉空白、标点（P*）、分隔（Z*）与格式/零宽字符（Cf），不改变字面其余部分。
 * 用于 claims 的 key/at 比较（同称、同时点）；不用于 value 或 quote。
 */
export function normalizeFull04bDLabel(value: string): string {
  return value.replace(/[\s\p{P}\p{Z}\p{Cf}]/gu, '');
}
