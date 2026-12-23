/**
 * 0.2.46 B｜基于真实有据动作建立候选清单（collectActionOffers）。
 *
 * 只在 045 的相邻两拍已核结构与本次 actionReceipt 上工作：
 * - 先复用原 buildStageActionReceipt(input) 重建本批唯一应有的回执，并核对传入回执与本批完全相符；
 * - 再以最后选用原序（selectedIndex）与候选号匹配唯一候选，取完整动作（act.text 或 speak.actionText），
 *   完整动作只放在内部本人项；可见项只来自本次确实进入该人已核请求的唯一 saw；
 * - 只读输入与回执，不改 045 调度、回执或旧模块；坏输入、错原序或伪造回执一律返回 []。
 *
 * 输出是值副本：每个 Offer 与 saw 条目都是新对象，不持有输入或回执中的可变引用。
 * 本模块不证明动作完成、人物感受、正文采用或世界后果，也不推断角色心理。
 */
import type { StageActionReceipt, StageActionReceiptInput } from './stage-action-receipt.js';
/** 一条可见转送：holder 是实际收到片段的人；fragment 是实际发送的 trim 后片段，内部空白原样保留。 */
export interface ActionOfferSaw {
    readonly holder: string;
    readonly fragment: string;
    /** 仅当请求原文明确认出来源时保留；匿名条目必须缺少本字段，不能从后台补名。 */
    readonly recognizedFrom?: string;
    readonly viewIndex: number;
}
/** 一个有据动作候选：actor/text 是内部本人项；saw 才是可以给对应人的可见项。 */
export interface Offer {
    readonly selectedIndex: number;
    readonly actor: string;
    readonly text: string;
    readonly saw: ActionOfferSaw[];
}
/**
 * 基于 045 已核相邻两拍结构与本次回执，建立有据动作候选清单。
 *
 * @param input 045 相邻两拍结构：before/beat/after 与本次 prior/views/current。
 * @param receipt 本次 actionReceipt；必须与本批由原 buildStageActionReceipt(input) 重建的回执完全相符。
 * @returns 来源已核的动作 Offer（按原 selectedIndex 升序）；来源未核整项省略。任何坏输入、错序或伪造返回 []。
 */
export declare function collectActionOffers(input: StageActionReceiptInput, receipt: StageActionReceipt): Offer[];
