/**
 * 关系变化：单方向记录谁对谁的态度/做法变了、被哪件事改变、目标人物是否知道这一次变化。
 *
 * 三个边界：
 * - 一条记录只写一个方向；不因为甲帮了乙，就替双方各改一条。
 * - `knownByTarget` 只表示目标人物是否知道“对方对自己的这一次态度变化”，
 *   不表示他知道原因、全部想法或以后都一直知道。
 * - 获知是事件，追加在同一个 relationshipId 上；不改最初的态度变化。
 */
import type { StoryBasis } from './story-records.js';
/** 关系维度；只记方向与变化，不用共同好感度或数值分。 */
export type RelationshipAspect = 'trust' | 'respect' | 'affection' | 'fear' | 'resentment' | 'obligation' | 'other';
/** 目标人物是否知道这一次关系变化。 */
export type RelationshipTargetKnowledge = 'yes' | 'no' | 'unknown';
/** 一条关系变化候选；正式采用时才写入。 */
export interface RelationshipChangeProposal {
    /** 更新同一条关系时传事件 recordId；新记录省略。 */
    readonly recordId?: string;
    /** 更新同一条关系时传 relationshipId；新记录省略。 */
    readonly relationshipId?: string;
    /** 谁的态度/做法变了；新记录必填，更新时若给必须一致。 */
    readonly holder?: string;
    /** 对谁；新记录必填，更新时若给必须一致。 */
    readonly target?: string;
    /** 关系维度；新记录必填，更新时若给必须一致。 */
    readonly aspect?: RelationshipAspect;
    /** 这次变化是什么，如“开始信任”；新记录必填。 */
    readonly change?: string;
    /** 被哪件事改变；新记录必填。 */
    readonly cause?: string;
    /** 引起变化的事件所在章，可选。 */
    readonly causeChapterId?: string;
    /** 目标人物是否知道这一次变化；新记录省略时是 unknown。 */
    readonly knownByTarget?: RelationshipTargetKnowledge;
    /** 目标人物实际知道的那一部分；knownByTarget=yes 时必填。 */
    readonly targetKnown?: string;
    /** 目标人物实际听见/看见的安全片段，必须原样出现在依据句里；可选。 */
    readonly targetPerception?: string;
    /** 必须原样出现在被采用正文里的原句。 */
    readonly basisQuote: string;
}
/** 一条正式关系事件；更新也追加，不覆盖旧事件。 */
export interface RelationshipEvent {
    readonly recordId: string;
    readonly kind: 'relationship';
    readonly relationshipId: string;
    readonly branchId?: string;
    readonly holder: string;
    readonly target: string;
    readonly aspect: RelationshipAspect;
    readonly change: string;
    readonly cause: string;
    readonly causeChapterId?: string;
    readonly knownByTarget: RelationshipTargetKnowledge;
    readonly targetKnown?: string;
    readonly targetPerception?: string;
    readonly basis: StoryBasis;
    readonly previousRecordId?: string;
}
/** 同一条关系的当前投影和历史。 */
export interface RelationshipState {
    readonly relationshipId: string;
    readonly holder: string;
    readonly target: string;
    readonly aspect: RelationshipAspect;
    readonly change: string;
    readonly cause: string;
    readonly causeChapterId?: string;
    readonly knownByTarget: RelationshipTargetKnowledge;
    readonly targetKnown?: string;
    readonly targetPerception?: string;
    readonly events: readonly RelationshipEvent[];
    /** 最初那条态度变化事件；后来的获知事件不能替代它的依据。 */
    readonly changeEvent: RelationshipEvent;
    readonly latest: {
        readonly recordId: string;
        readonly basis: StoryBasis;
    };
}
export interface AppliedRelationshipChanges {
    readonly ok: true;
    readonly records: readonly RelationshipEvent[];
    readonly events: readonly RelationshipEvent[];
    readonly touchedRelationshipIds: readonly string[];
}
export interface RelationshipChangeFailure {
    readonly ok: false;
    readonly code: string;
    readonly message: string;
}
export type ApplyRelationshipChangesResult = AppliedRelationshipChanges | RelationshipChangeFailure;
/** 校验索引里的单条关系记录。 */
export declare function parseRelationshipRecord(raw: unknown, path?: string): {
    readonly ok: true;
    readonly record: RelationshipEvent;
} | {
    readonly ok: false;
    readonly errors: readonly string[];
};
export declare function parseRelationshipRecords(raw: unknown): {
    readonly ok: true;
    readonly records: readonly RelationshipEvent[];
} | {
    readonly ok: false;
    readonly errors: readonly string[];
};
export declare function relationshipRecordsOf(index: {
    readonly relationshipRecords?: readonly RelationshipEvent[];
}): readonly RelationshipEvent[];
export declare function projectRelationships(records: readonly RelationshipEvent[]): readonly RelationshipState[];
export declare function applyRelationshipChanges(baseRecords: readonly RelationshipEvent[], proposals: readonly RelationshipChangeProposal[], basis: StoryBasis, branchId: string, nextRecordId: () => string): ApplyRelationshipChangesResult;
