/**
 * 全线 04B · D 线共享的纯小工具：上限、安全带码失败、形状/文本/标签校验、标签归一。
 *
 * 只放纯函数：不读盘、不联网、不感知宿主；错误只带机器码与不含原文的中文短说明。
 * 上限与 `full04b-core-prep.ts` 的 SCENE_PREP_LIMITS 对齐（consequences/claims ≤ 64 等），
 * 并由本模块独立强制，调用方不得依赖上游已校验。
 */
import type { Full04bCode, Full04bResult } from './full04b-core-contract.js';
/** D 线自己的有限上限；入口/测试按这里断言。 */
export declare const FULL04B_D_LIMITS: {
    /** 资料原文（materialText）最多 512KiB 字符（对齐入口的 sourceBytes 上限）。 */
    readonly materialText: number;
    readonly people: 8;
    readonly name: 80;
    readonly id: 80;
    readonly text: 4000;
    readonly quote: 4000;
    readonly consequences: 64;
    readonly claims: 64;
    readonly claimKey: 200;
    readonly claimValue: 2000;
    readonly claimAt: 200;
    readonly chapterTitle: 200;
    readonly chapterText: 2000000;
    readonly lifePerHolder: 64;
};
/** 内部拒绝：只在 D 线模块内抛出，由公开导出函数捕获后转成 `Full04bResult`。 */
export declare class Full04bDReject extends Error {
    readonly code: Full04bCode;
    constructor(code: Full04bCode, message: string);
}
export declare function full04bDFailure<T>(code: Full04bCode, message: string): Full04bResult<T>;
/**
 * 只接受普通对象（Object 原型或 null 原型）；数组、Date、Map、类实例等一律不算。
 * 读取属性由调用方整体 try/catch 包裹，getter 抛错不会逃出公开入口。
 */
export declare function isFull04bDRecord(value: unknown): value is Record<string, unknown>;
export declare function takeFull04bDName(value: unknown, what: string, max?: number): string;
/** 正文/引文/主张值：非空（trim 后）、有界；保留原值（含空白与换行）。 */
export declare function takeFull04bDText(value: unknown, what: string, max: number): string;
/** 标识/标签：非空（trim 后）、有界、不含不可见控制字符；保留原值。 */
export declare function takeFull04bDLabel(value: unknown, what: string, max: number): string;
export declare function takeFull04bDSafeInt(value: unknown, what: string): number;
/** 未知键直接拒绝：只回显字段名（不是用户原文），不回显字段值。 */
export declare function rejectUnknownFull04bDKeys(record: Record<string, unknown>, allowed: ReadonlySet<string>, what: string): void;
/**
 * “去空白标点归一”：去掉空白、标点（P*）、分隔（Z*）与格式/零宽字符（Cf），不改变字面其余部分。
 * 用于 claims 的 key/at 比较（同称、同时点）；不用于 value 或 quote。
 */
export declare function normalizeFull04bDLabel(value: string): string;
