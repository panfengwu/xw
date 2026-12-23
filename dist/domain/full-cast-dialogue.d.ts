/**
 * 全线 05A｜全人物对白的最小版本记录与正文引语核对。
 *
 * 只保存作者/主笔明确保留的已选发言：说话人、完整实说、实际实听片段、稳定顺序身份。
 * “发生过”与“读者看到”分开：正文可以原句、插叙、只展示一部分或完全不展示；
 * 正文展示片段只用来核对归属与顺序，不改写实说，也不为在场者补听。
 *
 * 本模块不依赖 Node 或宿主：领域纯函数，便于单元测试与跨层复用。
 */
export type DialogueDecision = 'keep' | 'cancel' | 'undecided';
export type DialogueHeardChannel = 'heard' | 'half_heard';
export interface DialogueHeard {
    readonly holder: string;
    readonly channel: DialogueHeardChannel;
    readonly fragment: string;
    readonly recognizedFrom?: string;
}
/** 一次已选发言。eventId 只在同一 speechId（同一场/同代）内有意义，不能按同字合并。 */
export interface DialogueEvent {
    readonly eventId: string;
    readonly order: number;
    readonly beat: number;
    readonly speaker: string;
    readonly text: string;
    readonly heard: readonly DialogueHeard[];
}
/** 本版正文中来自某次发言的引语片段；多段按发言原顺序排列，可省略中间内容。 */
export interface DialogueQuote {
    readonly eventId: string;
    readonly fragments: readonly string[];
}
/** 随所选章节版本一起保存的最小说听；没有选择记录时整字段不存在。 */
export interface DialogueVersion {
    readonly version: 1;
    readonly speechId: string;
    readonly briefId: string;
    readonly events: readonly DialogueEvent[];
    readonly quotes: readonly DialogueQuote[];
}
export interface DialogueDecisionInput {
    readonly eventId: string;
    readonly decision: DialogueDecision;
    readonly quotes?: readonly string[];
}
export interface DialogueMappingInput {
    readonly speechId: string;
    readonly events: readonly DialogueDecisionInput[];
}
export interface DialogueSceneSource {
    readonly speechId: string;
    readonly briefId: string;
    /** 本场在场人（含主角）；用于辨认正文里的说话人归属。 */
    readonly cast?: readonly string[];
    readonly events: readonly DialogueEvent[];
}
export interface DialogueFinding {
    readonly index?: number;
    readonly eventId?: string;
    readonly quote?: string;
    readonly kind: string;
}
export type DialogueCompileFailure = {
    readonly ok: false;
    readonly code: 'invalid' | 'unverified' | 'stale' | 'limit';
    readonly reason: string;
    readonly message: string;
    readonly finding?: DialogueFinding;
};
export type DialogueCompileResult = {
    readonly ok: true;
    readonly value: DialogueVersion;
} | DialogueCompileFailure;
export declare function isDialogueDecision(value: unknown): value is DialogueDecision;
/** 严格解析存储/回执中的版本记录；形状、顺序、引语与听闻一致性都在这里复核。 */
export declare function parseDialogueVersion(raw: unknown): DialogueVersion | undefined;
export declare function dialogueVersionKey(record: DialogueVersion | undefined): string;
/**
 * 把已选版本的最小说听投影成只供本人读取的上一章片段。
 * offset 恒为 0：这些片段不要求出现在正文里，不能用来伪造逐字 carry。
 */
export declare function dialoguePriorCarry(record: DialogueVersion | undefined): readonly {
    readonly holder: string;
    readonly kind: 'said' | 'heard' | 'half_heard';
    readonly fragment: string;
    readonly offset: number;
    readonly recognizedFrom?: string;
}[];
/** 给作者选版时看的非揭密摘要：只显示谁说了、谁听了及数量，不显示原话。 */
export declare function dialogueChoiceHint(record: DialogueVersion | undefined): string | undefined;
/**
 * 核一份正文与发言映射，产出随版本保存的最小说听。
 *
 * 规则摘要：
 * - 每个已选事件由主笔明示 keep/cancel/undecided（未列按 undecided，不产生正向记录）。
 * - 正文里每个最外层直接引语都必须由 keep 事件声明，且是该次实说的连续片段；
 *   多段须按发言原顺序出现，可省略中间内容；同一片段只对应一条事件。
 * - 紧邻引语有明确说话人时必须就是事件说话人；写了“对某人说”时，那个人必须是
 *   该次发言实际实听的收件人，不从在场/可达补听。
 * - 引用链按实际收件边复核：取消或未定的事件若已被后文说话人实听，后文不能
 *   静默作为独立发言保留；同字的不同事件也不能互相顶替。
 */
export declare function compileDialogueVersion(source: DialogueSceneSource, rawMapping: unknown, prose: string): DialogueCompileResult;
/** 失败时给普通工具回执的固定说明；不回显整段正文或未选演员内容。 */
export declare function dialogueFailureMessage(error: DialogueCompileFailure): string;
