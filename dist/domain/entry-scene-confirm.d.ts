/**
 * 全线 03｜作者确认前的可辨内容（R1-2）。
 *
 * 纯函数层：只读传入的 brief 视图与来源元数据，不读文件、不联网、不调模型。
 * - 读权限 detail 只能使用 path/owner/cutoff/at/protagonist/people，
 *   绝不出现正文、引文或 revision；
 * - 提案 detail 逐人逐条列出实际会投给演员的生活文本、basis、quote 与方向/属性，
 *   只列 brief 中已列入的条目与 quote，不展开整份 Markdown 原文；
 * - 口头提案与 Markdown 提案都在同一份逐条 detail 里说明来路；
 *   口头提案必须写明“不是既有史实”“仅限本场”。
 */
import type { EntryBasis, EntryBriefView } from './entry-scene.js';
/**
 * 单份作者确认 detail 的长度上限（按 JavaScript 字符串长度计）。
 * 由调用方在发问前判定；helper 本身不截断（截断会藏掉作者要核对的内容）。
 */
export declare const ENTRY_CONFIRM_DETAIL_MAX = 80000;
/** 来源元数据：提案 detail 只使用这五个字段，不读取来源的正文等其他字段。 */
export interface EntryConfirmSource {
    readonly kind: 'markdown' | 'oral';
    readonly path?: string;
    readonly revision: string;
    readonly owner: string;
    readonly cutoff: string;
}
export interface EntryReadPermissionDetailInput {
    readonly path: string;
    readonly owner: string;
    readonly cutoff: string;
    readonly at: string;
    readonly protagonist: string;
    readonly people: readonly string[];
}
export interface EntryProposalDetailInput {
    readonly brief: EntryBriefView;
    readonly source: EntryConfirmSource;
    readonly counts: Readonly<Record<EntryBasis, number>>;
}
/** 提案 detail 是否在上限之内（等于上限算在内）。 */
export declare function entryProposalDetailFits(detail: string): boolean;
/**
 * Markdown 读权限一问的 detail。
 * 只用 path/owner/cutoff/at/protagonist/people，不接收也不输出正文、引文、revision。
 * 说清：尚未读取；同意后才会读取所选这一份文件并核对引文；只读这一份、不搜全库；
 * 选读 ≠ 采用提案 ≠ 演员试演 ≠ 保存；取消 = 不读、不采用、不派发。
 */
export declare function renderEntryReadPermissionDetail(input: EntryReadPermissionDetailInput): string;
/**
 * 提案确认的 detail（口头与 Markdown 共用）。
 * 逐人逐条列出全部 life 文本、basis（中英）、quote 原文与核对提醒、obligation 的
 * debtKind/role（中英）/counterparty/status、saying 的 heard/origin/sourceKnown/
 * meaningKnown/belief、以及 unknown 文本；另给来源、owner、cutoff、at、place、主角、
 * locked、reserved、人数与「材料区分」计数。
 * 只读 brief 和来源的元数据：不读来源正文，也不展开 brief 之外的任何内容。
 */
export declare function renderEntryProposalDetail(input: EntryProposalDetailInput): string;
