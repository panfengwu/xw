/**
 * 跨章故事记录：只记两类正式事实。
 *
 * 1. `holding`：物件、能力、身份或权限的现状与变化。归属、持有人、可用性和条件
 *    分开记录；每一次变化追加一条事件，不覆盖旧事件。每件物件另有稳定的
 *    `holdingId`，同一支线可以有两件同名物件；`recordId` 是具体事件的身份。
 * 2. `promise`：人物许过的承诺，或别人交代的待办。`promise` / `assignment`
 *    分开；只有正文明确写了兑现、食言或免除，才追加结清事件，不按“后文没提”
 *    自动结清。
 *
 * 本模块是纯函数层：不读文件、不调模型、不感知宿主。所有依据都必须能回到
 * 已采用正文的章节、版本和原句。
 */
/** 一条故事事实的原文依据：必须能在被采用的正文里原样找到。 */
export interface StoryBasis {
    readonly chapterId: string;
    readonly revisionId: string;
    readonly quote: string;
}
/** 物件/能力/身份/权限的类别。 */
export type StorySubjectKind = 'item' | 'ability' | 'identity' | 'permission' | 'other';
/** “现在能不能用”。未知就是未知，不默认可用。 */
export type StoryUsable = 'yes' | 'no' | 'conditional' | 'unknown';
/** 承诺是人物自己许下的，还是别人交代的待办。 */
export type StoryPromiseKind = 'promise' | 'assignment';
/** 承诺/待办当前怎么了结。 */
export type StoryPromiseStatus = 'open' | 'fulfilled' | 'broken' | 'waived';
/** 模型提出的一条记录候选；采用时才写入正式索引。 */
export interface StoryChangeProposal {
    /**
     * 省略时按旧版简单状态处理：等价于 `holding`，`key` 作 subject，`value` 作 state。
     * 旧版字段只为兼容已有调用，不要求新调用继续使用。
     */
    readonly kind?: 'holding' | 'promise';
    /** 旧版简单状态键；等价于 holding 的 subject。 */
    readonly key?: string;
    /** 旧版简单状态值；等价于 holding 的 state。 */
    readonly value?: string;
    /** 更新已有记录时传查询返回的 recordId；新记录省略。 */
    readonly recordId?: string;
    /**
     * holding 专用：明确新建一件独立物件，即使同一支线已有同名记录。
     * 同一支线可以有两件同名物件；只给 subject 且命中多条时必须改用 recordId。
     */
    readonly newIdentity?: boolean;
    /** holding：物件/能力/身份/权限的名称。 */
    readonly subject?: string;
    /** holding：类别；省略时沿用旧记录或 other。 */
    readonly subjectKind?: StorySubjectKind;
    /** holding：归谁。 */
    readonly owner?: string;
    /** holding：现在在谁手里。 */
    readonly holder?: string;
    /** holding：能不能用。 */
    readonly usable?: StoryUsable;
    /** holding：使用条件。 */
    readonly condition?: string;
    /** holding：这次的现状/变化说明（必填）。 */
    readonly state?: string;
    /** promise：承诺或交代。 */
    readonly promiseKind?: StoryPromiseKind;
    /** promise：许下承诺的人，或被交代待办的人。 */
    readonly promisor?: string;
    /** promise：被许诺的人，或交代待办的人。 */
    readonly promisee?: string;
    /** promise：承诺/待办内容。 */
    readonly content?: string;
    /** promise：期限或条件；正文没说就留空。 */
    readonly terms?: string;
    /** promise：这次带来的状态；新记录省略时是 open。 */
    readonly status?: StoryPromiseStatus;
    /** promise：结清或变化时说明什么已经做成/没做成。 */
    readonly note?: string;
    /** promise：实际做成这件事的人（可以和承诺人不同）。 */
    readonly doneBy?: string;
    /** 必须原样出现在被采用正文里的原句。 */
    readonly basisQuote: string;
}
/** 兼容旧调用名。 */
export type StateChangeProposal = StoryChangeProposal;
/** 一条旧版故事状态入口；保留旧形状，便于旧查询和既有项目迁移。 */
export interface StoryStateEntry {
    readonly key: string;
    readonly value: string;
    readonly basis: StoryBasis;
}
/** 物件/能力/身份/权限的一次追加变化。 */
export interface HoldingEvent {
    readonly recordId: string;
    readonly kind: 'holding';
    /**
     * 一件物件的跨章稳定身份。同名物件可以各有 holdingId；旧索引记录缺少时，
     * 读取时用该链第一条事件的 recordId 补上。
     */
    readonly holdingId?: string;
    /** 记录所属支线；旧索引迁移的记录可能没有。 */
    readonly branchId?: string;
    readonly subject: string;
    readonly subjectKind: StorySubjectKind;
    readonly changes: {
        readonly owner?: string;
        readonly holder?: string;
        readonly usable?: StoryUsable;
        readonly condition?: string;
        readonly state: string;
    };
    readonly basis: StoryBasis;
    readonly previousRecordId?: string;
}
/** 承诺/待办的一次追加事件；结清也是追加，不覆盖原承诺。 */
export interface PromiseEvent {
    readonly recordId: string;
    readonly kind: 'promise';
    /** 记录所属支线；旧索引迁移的记录可能没有。 */
    readonly branchId?: string;
    readonly promiseId: string;
    readonly promiseKind: StoryPromiseKind;
    readonly promisor: string;
    readonly promisee: string;
    readonly content: string;
    readonly terms?: string;
    readonly status: StoryPromiseStatus;
    readonly note?: string;
    readonly doneBy?: string;
    readonly basis: StoryBasis;
    readonly previousRecordId?: string;
}
export type StoryRecord = HoldingEvent | PromiseEvent;
/** 带出处的当前字段。 */
export interface ProvenancedValue<T> {
    readonly value: T;
    readonly recordId: string;
    readonly basis: StoryBasis;
}
/** 一个物件/能力/身份/权限的当前投影和历史。 */
export interface HoldingState {
    readonly holdingId: string;
    readonly subject: string;
    readonly subjectKind: StorySubjectKind;
    readonly owner?: ProvenancedValue<string>;
    readonly holder?: ProvenancedValue<string>;
    readonly usable?: ProvenancedValue<StoryUsable>;
    readonly condition?: ProvenancedValue<string>;
    readonly state: ProvenancedValue<string>;
    readonly events: readonly HoldingEvent[];
}
/** 一条承诺/待办的当前投影和历史。 */
export interface PromiseState {
    readonly promiseId: string;
    readonly promiseKind: StoryPromiseKind;
    readonly promisor: string;
    readonly promisee: string;
    readonly content: string;
    readonly terms?: string;
    readonly status: StoryPromiseStatus;
    readonly statusSince: ProvenancedValue<StoryPromiseStatus>;
    readonly note?: string;
    readonly doneBy?: string;
    readonly events: readonly PromiseEvent[];
}
/** 追加记录后的结果。 */
export interface AppliedStoryChanges {
    readonly ok: true;
    readonly records: readonly StoryRecord[];
    readonly events: readonly StoryRecord[];
    readonly touchedHoldingKeys: readonly string[];
    readonly touchedPromiseIds: readonly string[];
}
export interface StoryChangeFailure {
    readonly ok: false;
    readonly code: string;
    readonly message: string;
}
export type ApplyStoryChangesResult = AppliedStoryChanges | StoryChangeFailure;
/** 校验一条正式记录；字段缺失或类型不符时返回错误路径。 */
export declare function parseStoryRecord(raw: unknown, path?: string): {
    readonly ok: true;
    readonly record: StoryRecord;
} | {
    readonly ok: false;
    readonly errors: readonly string[];
};
/**
 * 给缺少 holdingId 的旧记录补稳定身份：同一链沿用 previousRecordId 指向的身份，
 * 新链用该链第一条事件的 recordId。已有 holdingId 的记录原样保留。
 */
export declare function normalizeHoldingIds(records: readonly StoryRecord[]): readonly StoryRecord[];
/** 校验正式索引里的全部故事记录，并拒绝重复 recordId。 */
export declare function parseStoryRecords(raw: unknown): {
    readonly ok: true;
    readonly records: readonly StoryRecord[];
} | {
    readonly ok: false;
    readonly errors: readonly string[];
};
/** 把旧版 `storyState` 迁移成追加式 holding 事件；不丢旧值。 */
export declare function migrateLegacyStoryState(entries: readonly StoryStateEntry[], branchOfChapter?: (chapterId: string) => string | undefined): readonly StoryRecord[];
/** 取索引里的记录；旧索引没有 storyRecords 时从 storyState 迁移。 */
export declare function storyRecordsOf(index: {
    readonly storyRecords?: readonly StoryRecord[];
    readonly storyState?: readonly StoryStateEntry[];
}, branchOfChapter?: (chapterId: string) => string | undefined): readonly StoryRecord[];
/** 按 holdingId 汇总当前状态；同名物件各有独立身份，每次变化都留在 events 里。 */
export declare function projectHoldings(records: readonly StoryRecord[]): readonly HoldingState[];
/** 按 promiseId 汇总当前状态；结清事件追加在 history 里。 */
export declare function projectPromises(records: readonly StoryRecord[]): readonly PromiseState[];
/** 由 holding 投影生成旧版 `storyState` 形状；只读视图用，同名条目按出现顺序取最后一条。 */
export declare function deriveStoryState(records: readonly StoryRecord[]): readonly StoryStateEntry[];
/**
 * 把一批模型候选追加到正式记录后面。
 *
 * 规则：
 * - 更新已有 holding 时按 recordId 找链；没给 recordId 但 subject 完全相同时接到同一链上。
 * - 更新已有 promise 必须给 recordId 和新的 status；同章新写下的结清事件也允许。
 * - 旧版 `{key,value,basisQuote}` 原样迁移为 holding 的一次现状变化。
 * - 任何缺少依据、身份对不上、找不到记录或状态非法的候选都拒绝，不猜。
 */
export declare function applyStoryChanges(baseRecords: readonly StoryRecord[], proposals: readonly StoryChangeProposal[], basis: StoryBasis, branchId: string, nextRecordId: (kind: 'holding' | 'promise') => string): ApplyStoryChangesResult;
