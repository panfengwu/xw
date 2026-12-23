/**
 * 人物离场后的「在身的事」：按承诺/待办的稳定编号，从正式承诺事件里核出一条
 * 仍有来路的许诺或交代。
 *
 * 本模块只读已解析的作品索引（`parseProjectIndex` 的产物），不读正文与旧
 * `storyState` 投影，不按人先筛，不按数组末项或行号猜故事先后。链下标始终是
 * 起点到末项在原 `storyRecords` 数组里的 0 起下标（holding 行也占位）。
 * 同步纯函数：不改输入、不调 getter、不抛异常，失败只返回错误码。
 */
import type { StoryPromiseKind, StoryPromiseStatus } from './story-records.js';
/** 失败码：格式错 / 无范围或非本人 / 依据或链矛盾 / 超上限。 */
export type ReturnObligationCode = 'invalid' | 'scope' | 'stale' | 'limit';
/** 成功结果；`chain` 是起点到末项在原 `storyRecords` 里的 0 起下标。 */
export interface ReturnObligationSuccess {
    readonly ok: true;
    readonly chain: number[];
    readonly promiseKind: StoryPromiseKind;
    readonly role: 'promisor' | 'promisee';
    readonly status: StoryPromiseStatus;
}
/** 失败结果只有错误码，不带材料或诊断。 */
export interface ReturnObligationFailure {
    readonly ok: false;
    readonly code: ReturnObligationCode;
}
export type ReturnObligationResult = ReturnObligationSuccess | ReturnObligationFailure;
/**
 * 按 `promiseId` 在正式 `storyRecords` 中核出一条承诺/交代的完整来路。
 * 同步纯函数：异常一律 `invalid`，不修改输入，不共享可变结果。
 * @param input 精确 `{index,branchId,throughOrder,actor,promiseId}` 的普通/空原型对象。
 * @returns 成功 `{ok:true,chain,promiseKind,role,status}` 或失败 `{ok:false,code}`。
 */
export declare function traceReturnObligation(input: unknown): ReturnObligationResult;
