/**
 * 全线 04B｜C 线内部共用：严格结构读取、命名与安全结果。
 *
 * 只做结构、类型、字符与长度检查；不读文件、不联网、不改入参，也不回显输入正文。
 * 失败只暴露固定机器码与中文短说明。
 */
import type { Full04bCode, Full04bResult } from './full04b-core-contract.js';
/** 与既有入场/派发上限对齐：姓名 80、place 200、quote 4000、本场人 8。 */
export declare const FULL04B_C_BASE_LIMITS: {
    readonly name: 80;
    readonly place: 200;
    readonly quote: 4000;
    readonly people: 8;
};
export declare class Full04bCProblem {
    readonly code: Full04bCode;
    readonly safeMessage: string;
    constructor(code: Full04bCode, message: string);
}
export declare function rejectFull04bC(code: Full04bCode, message: string): never;
export declare function full04bCFailure<T>(error: unknown, fallback: string): Full04bResult<T>;
export declare function hasLoneSurrogate(text: string): boolean;
export declare function isPlainObject(value: unknown): value is Record<string, unknown>;
export declare function isDay(value: unknown): value is number;
export type CFields = ReadonlyMap<string, unknown>;
/**
 * 只读对象自身的可枚举数据属性：不触发 getter；未知键、符号键、访问器或不可枚举属性视为形状不符。
 * 可选键显式为 undefined 时按缺省处理（与既有模块一致）。
 */
export declare function readCFields(value: unknown, required: readonly string[], optional?: readonly string[]): CFields | undefined;
/** 读取键任意的普通对象（world.initial / space.at）；键数与访问器均受检。 */
export declare function readCOpenRecord(value: unknown, maxKeys: number, what: string): Map<string, unknown>;
/** 姓名/编号/地点名：非空、无首尾空白、无控制字符与孤立代理项、有界。 */
export declare function requireCleanName(value: unknown, what: string, max: number): string;
/** 自由标签（本场 place）：非空、可有内部空白、不裁剪原值；无不可见控制字符、有界。 */
export declare function requireFreeLabel(value: unknown, what: string, max: number): string;
/** 本场名单：1..8 位、非空、无首尾空白、无控制字符、不重复；保持输入顺序。 */
export declare function readCPeople(value: unknown): readonly string[];
/** 仅校验并丢弃主控核源用的 quote；不进入任何视图。 */
export declare function readCQuote(fields: CFields, what: string): void;
/** 安全写入任意字符串键（包括 "__proto__"）：只建自有数据属性。 */
export declare function defineCOwn<T>(target: Record<string, T>, key: string, value: T): void;
