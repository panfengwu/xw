/**
 * 同书契约 1｜A1b：选定父版到第二、三章。
 *
 * 应用层接续：父版由受信端口 `ReadPort` 的当前书位给出，选稿、冻结、审核、展示与
 * 原子替换都经由端口，不由模型参数或调用方另传正文/版号，也不另建私有缓存。
 * 一次 `createChapterLine(port)` 只是在启动时锁定的那份父版之上开一组候选；
 * 真正推进书位只发生在 `choose` 的 `replaceIfCurrent` 成功后，之后必须重开新 line。
 */
import type { ChapterLine, ChapterPort, ReadPort, Result, Selected } from '../domain/series-contract.js';
/**
 * 只读端口当前书位并核对整份记录；空记录是 missing，失效不回退、不猜版。
 * 校验只调用 `port.current()` 与 `port.hash(text)`，不写任何东西、不推进进度。
 */
export declare function readSelected(port: ReadPort): Promise<Result<Selected>>;
/**
 * 在端口当前书位（即本次锁定的父版）之上开一组候选操作。
 * 每次调用都是新的候选组；跨会话恢复只靠端口当前书位，不保留额外缓存。
 */
export type ResettableChapterLine = ChapterLine & {
    /**
     * 显式的新动作才可重新发起已经被作者取消/失效的那次问选。
     * 不自动调用；旧的无参数调用与既有拒绝缓存保持不变。
     */
    readonly newAction: () => void;
};
export declare const createChapterLine: (port: ChapterPort) => ResettableChapterLine;
