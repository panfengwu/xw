/**
 * 人物所知：谁在什么时候、以什么方式知道了什么，以及他信不信、现在记不记得。
 *
 * 和故事事实分开：
 * - `witnessed` 亲见、`heard` 亲耳听见、`told` 被告知、`guessed` 猜到、`misbelieved` 误信；
 * - `belief` 表示他现在信不信，`memory` 表示他现在记不记得；
 * - 三者都独立，正文没交代就保持 `unknown`，不从故事事实推断人物一定知道。
 *
 * 本模块是纯函数层；所有记录都必须带已采用正文的章节、版本和原句依据。
 */
import type { StoryBasis } from './story-records.js';
/** 获知方式；不能把猜中、误信或旁听半句记成亲历。 */
export type KnowledgeAcquisition = 'witnessed' | 'heard' | 'told' | 'guessed' | 'misbelieved' | 'unknown';
/** 人物现在信不信。 */
export type KnowledgeBelief = 'believes' | 'doubts' | 'rejects' | 'unknown';
/** 人物现在记不记得；正文没交代就留在 unknown。 */
export type KnowledgeMemory = 'remembers' | 'forgot' | 'uncertain' | 'unknown';
/** 一条人物所知候选；采用时才写入正式索引。 */
export interface KnowledgeChangeProposal {
    /** 更新已有事件时传事件 recordId；新记录省略。 */
    readonly recordId?: string;
    /** 更新同一认知时传 knowledgeId；新记录省略。 */
    readonly knowledgeId?: string;
    /** 谁所知。新记录必填；更新时可省略，但给了必须一致。 */
    readonly holder?: string;
    /** 他知道了/相信了什么。新记录必填。 */
    readonly content?: string;
    /** 怎么知道的。新记录必填；更新时可省略。 */
    readonly acquisition?: KnowledgeAcquisition;
    /** 现在信不信；省略时沿用更新前的值，新记录默认 unknown。 */
    readonly belief?: KnowledgeBelief;
    /** 现在记不记得；省略时沿用更新前的值，新记录默认 unknown。 */
    readonly memory?: KnowledgeMemory;
    /**
     * 角色实际感知到的那一小段，供按人物查询使用。
     * 原句若同时写了别人的私念，不要整句放进这里。
     */
    readonly perceivedText?: string;
    /** 谁说的/谁告诉他的，可选。 */
    readonly source?: string;
    /** 查询用的话题、物件或人名；可选。 */
    readonly topics?: readonly string[];
    /** 必须原样出现在被采用正文里的原句。 */
    readonly basisQuote: string;
}
/** 一条正式人物所知事件；更新也是追加，不覆盖旧事件。 */
export interface KnowledgeEvent {
    readonly recordId: string;
    readonly kind: 'knowledge';
    readonly knowledgeId: string;
    /** 记录所属支线；旧索引迁移的记录可能没有。 */
    readonly branchId?: string;
    readonly holder: string;
    readonly content: string;
    readonly acquisition: KnowledgeAcquisition;
    readonly belief: KnowledgeBelief;
    readonly memory: KnowledgeMemory;
    readonly perceivedText?: string;
    readonly source?: string;
    /** 可选：本条记忆限制关联到哪一条旧任务显式发言；三项一起才形成可核对身份。 */
    readonly speechId?: string;
    /** 可选：发言事件 ID（与 speechId 一起定位，不能只靠 S01）。 */
    readonly speechEventId?: string;
    /** 可选：来源旧任务 ID（与作品、支线一起定位，不能把不同任务同名 S01 合并）。 */
    readonly speechContinuationId?: string;
    readonly topics: readonly string[];
    readonly basis: StoryBasis;
    readonly previousRecordId?: string;
}
/** 同一认知的当前投影和历史。 */
export interface KnowledgeState {
    readonly knowledgeId: string;
    readonly holder: string;
    readonly content: string;
    readonly acquisition: KnowledgeAcquisition;
    readonly belief: KnowledgeBelief;
    readonly memory: KnowledgeMemory;
    readonly perceivedText?: string;
    readonly source?: string;
    readonly topics: readonly string[];
    readonly events: readonly KnowledgeEvent[];
    /** 最初获知的那条事件；后续信念/记忆更新不能替代它的依据。 */
    readonly acquired: KnowledgeEvent;
    readonly latest: {
        readonly recordId: string;
        readonly basis: StoryBasis;
    };
}
export interface AppliedKnowledgeChanges {
    readonly ok: true;
    readonly records: readonly KnowledgeEvent[];
    readonly events: readonly KnowledgeEvent[];
    readonly touchedKnowledgeIds: readonly string[];
}
export interface KnowledgeChangeFailure {
    readonly ok: false;
    readonly code: string;
    readonly message: string;
}
export type ApplyKnowledgeChangesResult = AppliedKnowledgeChanges | KnowledgeChangeFailure;
/** 只读核对用：限制记录是否带了指向旧任务本人发言的关联。 */
export declare function speechBindingOf(record: KnowledgeEvent): {
    readonly present: boolean;
    readonly complete: boolean;
    readonly speechId?: string;
    readonly eventId?: string;
    readonly continuationId?: string;
};
/** 校验索引里的单条人物所知记录。 */
export declare function parseKnowledgeRecord(raw: unknown, path?: string): {
    readonly ok: true;
    readonly record: KnowledgeEvent;
} | {
    readonly ok: false;
    readonly errors: readonly string[];
};
/** 校验全部人物所知记录，并拒绝重复 recordId。 */
export declare function parseKnowledgeRecords(raw: unknown): {
    readonly ok: true;
    readonly records: readonly KnowledgeEvent[];
} | {
    readonly ok: false;
    readonly errors: readonly string[];
};
/** 取索引里的人物所知；旧索引没有该字段时为空。 */
export declare function knowledgeRecordsOf(index: {
    readonly knowledgeRecords?: readonly KnowledgeEvent[];
}): readonly KnowledgeEvent[];
/** 按 knowledgeId 汇总当前认知；每次更新都留在 events 里。 */
export declare function projectKnowledge(records: readonly KnowledgeEvent[]): readonly KnowledgeState[];
/**
 * 把一批人物所知候选追加到正式记录后面。
 * - 新记录必须说清谁、知道了什么、怎么知道；信不信和记不记得可留 unknown。
 * - 更新已有认知时用 recordId 或 knowledgeId 接同一条 knowledgeId，追加事件，不覆盖历史。
 * - 所有候选都必须有正文原句依据。
 */
export declare function applyKnowledgeChanges(baseRecords: readonly KnowledgeEvent[], proposals: readonly KnowledgeChangeProposal[], basis: StoryBasis, branchId: string, nextRecordId: () => string): ApplyKnowledgeChangesResult;
