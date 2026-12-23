/**
 * 入场试演（entry scene）的纯领域材料：
 * - 校验主笔整理的「入场前生活」并归一化（按类分桶、补全 reach 矩阵）；
 * - 核对 Markdown 模式下的逐字引文；
 * - 生成用于哈希的稳定 canonical JSON；
 * - 生成发给演员的白名单投影与统一生活说明。
 *
 * 纯函数层：不读文件、不调模型、不感知宿主，也不引用 node builtins 或适配层。
 * 所有失败都只回安全的 `{ ok:false, code, message }`，message 只含字段名、位置和上限，
 * 绝不回显原文、姓名、来源路径或其它输入值。
 */
export declare const ENTRY_BASES: readonly ["fixed", "proposal", "rumor", "unknown"];
export type EntryBasis = (typeof ENTRY_BASES)[number];
export declare const ENTRY_SAYING_HEARDS: readonly ["whole", "half"];
export type EntrySayingHeard = (typeof ENTRY_SAYING_HEARDS)[number];
export declare const ENTRY_SAYING_ORIGINS: readonly ["in-world", "real-world", "unknown"];
export type EntrySayingOrigin = (typeof ENTRY_SAYING_ORIGINS)[number];
export declare const ENTRY_BELIEFS: readonly ["believes", "doubts", "rejects", "unknown"];
export type EntryBelief = (typeof ENTRY_BELIEFS)[number];
export declare const ENTRY_OBLIGATION_KINDS: readonly ["debt", "promise"];
export type EntryObligationKind = (typeof ENTRY_OBLIGATION_KINDS)[number];
export declare const ENTRY_OBLIGATION_ROLES: readonly ["debtor", "creditor", "promisor", "promisee"];
export type EntryObligationRole = (typeof ENTRY_OBLIGATION_ROLES)[number];
export declare const ENTRY_OBLIGATION_STATUSES: readonly ["open", "done", "claimed"];
export type EntryObligationStatus = (typeof ENTRY_OBLIGATION_STATUSES)[number];
export declare const ENTRY_HEARING: readonly ["none", "partial", "clear"];
export type EntryHearing = (typeof ENTRY_HEARING)[number];
/** `life` 条目的七种分类；`kind` 是原始输入的唯一判别字段。 */
export declare const ENTRY_LIFE_KINDS: readonly ["history", "feeling", "plan", "doing", "saying", "obligation", "unknown"];
export type EntryLifeKind = (typeof ENTRY_LIFE_KINDS)[number];
/** 本人经历/心情/打算/手头事只允许这三种 basis；传闻不能直接当本人生活。 */
export declare const ENTRY_FACT_BASES: readonly ["fixed", "proposal", "unknown"];
export type EntryFactBasis = (typeof ENTRY_FACT_BASES)[number];
/**
 * 校验上限（导出给工具 schema 与适配层共用，测试按这里断言）。
 * owner/cutoff 不属于 brief（由适配层持有），这里一并给出边界供入口校验参考。
 */
export declare const ENTRY_LIMITS: {
    readonly at: 200;
    readonly place: 200;
    readonly owner: 200;
    readonly cutoff: 200;
    readonly name: 80;
    readonly text: 4000;
    readonly quote: 4000;
    readonly restrictionItem: 200;
    readonly restrictionItems: 64;
    readonly people: 8;
    readonly lifePerPerson: 64;
    /** 8 人时的全部有序人对数：8 × 7 = 56。 */
    readonly reachRows: 56;
};
/** 单个传入 reach 行的形状；与归一后的 `EntryReachView` 同形。 */
export interface EntryReachView {
    readonly from: string;
    readonly to: string;
    readonly sight: boolean;
    readonly hearing: EntryHearing;
}
export type EntryReachInput = EntryReachView;
export interface EntryFactInput {
    readonly kind: 'history' | 'feeling' | 'plan' | 'doing';
    readonly text: string;
    readonly basis: EntryFactBasis;
    readonly quote?: string;
}
export interface EntrySayingInput {
    readonly kind: 'saying';
    readonly text: string;
    readonly basis: EntryBasis;
    readonly quote?: string;
    readonly heard: EntrySayingHeard;
    readonly origin: EntrySayingOrigin;
    readonly sourceKnown: boolean;
    readonly meaningKnown: boolean;
    /** 可缺省；归一后恒为 `unknown`。 */
    readonly belief?: EntryBelief;
}
export interface EntryObligationInput {
    readonly kind: 'obligation';
    readonly text: string;
    readonly basis: EntryBasis;
    readonly quote?: string;
    /** 欠付（debt）或承诺（promise）；和 `kind` 这个分类判别字段不是同一个键。 */
    readonly debtKind: EntryObligationKind;
    readonly role: EntryObligationRole;
    readonly counterparty: string;
    readonly status: EntryObligationStatus;
}
export interface EntryUnknownInput {
    readonly kind: 'unknown';
    readonly text: string;
    readonly basis: 'unknown';
}
export type EntryLifeItem = EntryFactInput | EntrySayingInput | EntryObligationInput | EntryUnknownInput;
export interface EntryPersonInput {
    readonly name: string;
    readonly life: readonly EntryLifeItem[];
}
/** 主笔交给领域校验的原始 brief；来源信息（路径、修订、owner、cutoff）不在这里。 */
export interface EntryBriefInput {
    readonly at: string;
    readonly place: string;
    readonly protagonist: string;
    readonly locked: readonly string[];
    readonly reserved: readonly string[];
    readonly people: readonly EntryPersonInput[];
    /** 缺省或 []：默认全员两两 sight=true、hearing='clear'；给了行只覆盖指定方向。 */
    readonly reach?: readonly EntryReachInput[];
}
/** 一条本人生活事实（history/feelings/plans/doing 共用）。`quote` 只留给程序核对，不进演员包。 */
export interface EntryFactView {
    readonly text: string;
    readonly basis: EntryBasis;
    readonly quote?: string;
}
export interface EntrySayingView {
    readonly text: string;
    readonly basis: EntryBasis;
    readonly quote?: string;
    readonly heard: EntrySayingHeard;
    readonly origin: EntrySayingOrigin;
    readonly sourceKnown: boolean;
    readonly meaningKnown: boolean;
    readonly belief: EntryBelief;
}
export interface EntryObligationView {
    readonly text: string;
    readonly basis: EntryBasis;
    readonly quote?: string;
    readonly debtKind: EntryObligationKind;
    readonly role: EntryObligationRole;
    readonly counterparty: string;
    readonly status: EntryObligationStatus;
}
export interface EntryUnknownView {
    readonly text: string;
    readonly basis: 'unknown';
}
export interface EntryLifeView {
    readonly history: readonly EntryFactView[];
    readonly feelings: readonly EntryFactView[];
    readonly plans: readonly EntryFactView[];
    readonly doing: readonly EntryFactView[];
    readonly sayings: readonly EntrySayingView[];
    readonly obligations: readonly EntryObligationView[];
    readonly unknowns: readonly EntryUnknownView[];
}
export interface EntryPersonView {
    readonly name: string;
    readonly life: EntryLifeView;
}
export interface EntryBriefView {
    readonly at: string;
    readonly place: string;
    readonly protagonist: string;
    readonly locked: readonly string[];
    readonly reserved: readonly string[];
    readonly people: readonly EntryPersonView[];
    /** 归一后恒为全体有序人对的完整矩阵（按 people 顺序的 from 外层、to 内层）。 */
    readonly reach: readonly EntryReachView[];
}
export type EntryFailureCode = 'invalid' | 'limit' | 'conflict' | 'scope';
export type EntryResult<T> = {
    readonly ok: true;
    readonly value: T;
} | {
    readonly ok: false;
    readonly code: EntryFailureCode;
    readonly message: string;
};
/**
 * 发给每位演员的统一说明（也是 EntryActorLife.note）。
 * 明文区分：本人经历、先前心情/打算、入场时手头的事、只是听过的说法、方向已定的欠付/承诺、
 * basis 的强弱，以及 perceived 才是本拍现场实际见闻。
 */
export declare const ENTRY_LIFE_NOTE: string;
/** 演员材料里的一条本人事实：只留文本与依据强弱，不带 quote 或任何来源元数据。 */
export interface EntryActorFact {
    readonly text: string;
    readonly basis: EntryBasis;
}
export interface EntryActorSaying {
    readonly text: string;
    readonly basis: EntryBasis;
    readonly heard: EntrySayingHeard;
    readonly origin: EntrySayingOrigin;
    readonly sourceKnown: boolean;
    readonly meaningKnown: boolean;
    readonly belief: EntryBelief;
}
export interface EntryActorObligation {
    readonly text: string;
    readonly basis: EntryBasis;
    readonly debtKind: EntryObligationKind;
    readonly role: EntryObligationRole;
    readonly counterparty: string;
    readonly status: EntryObligationStatus;
}
export interface EntryActorLife {
    readonly asOf: string;
    readonly history: readonly EntryActorFact[];
    readonly feelings: readonly EntryActorFact[];
    readonly plans: readonly EntryActorFact[];
    readonly doing: readonly EntryActorFact[];
    readonly sayings: readonly EntryActorSaying[];
    readonly obligations: readonly EntryActorObligation[];
    readonly unknowns: readonly string[];
    readonly note: string;
}
/** 已核的局部位置与通路。只保存普通数据，原有入场路线没有此字段。 */
export interface EntryLocalSpace {
    readonly spots: readonly string[];
    readonly at: Readonly<Record<string, string>>;
    readonly views: readonly EntryReachView[];
    readonly moves: readonly {
        readonly from: string;
        readonly to: string;
        readonly open: boolean;
    }[];
}
export interface EntrySceneProjection {
    /** 仅备料路线；参与场景签名。演员仅收到本人所处位置。 */
    readonly space?: EntryLocalSpace;
    readonly asOf: string;
    readonly place: string;
    readonly people: readonly {
        readonly name: string;
        readonly life: EntryActorLife;
    }[];
    readonly reach: readonly EntryReachView[];
}
/** 全线 04B：新准备路径可以把「全书主角」与「本场在场名单」分开传；旧调用不传选项，旧边界不变。 */
export interface EntryBriefOptions {
    /** 仅新准备路径显式传入 true：允许 protagonist 不在本场 people（全书主角本场缺席）。 */
    readonly allowAbsentProtagonist?: boolean;
}
/** 一条生活交付文本命中了哪一项作者保留事项；序号均从 1 起。 */
export interface EntryReservedConflict {
    /** 第几位人物（1 起，按 people 顺序）。 */
    readonly person: number;
    /** 第几项作者保留事项（1 起，按 reserved 顺序）。 */
    readonly reserved: number;
    /** 命中的 life 分类；`counterparty` 命中归入 obligation。 */
    readonly kind: EntryLifeKind;
    /** 命中的字段：条目 text，或 obligation 的 counterparty。 */
    readonly field: 'text' | 'counterparty';
}
/**
 * 文本与保留事项的比较口径：统一 LF、trim、把连续空白压成一个空格。
 * 首拍 `entryReservedConflict` 与第二拍 `entryReservedTextConflict` 共用这一条规则。
 */
export declare function normalizeForReserved(value: string): string;
/**
 * 归一后相等 → 重叠；或较短一方至少 4 个字、且较短一方被另一方包含 → 重叠。
 * 4 字门槛按 Unicode 码点计（“字”），避免把极短巧合（如两字地名）当作泄漏。
 */
export declare function reservedOverlap(left: string, right: string): boolean;
/**
 * 一段将投给演员的文本与作者保留事项是否直接冲突（R2 第二拍复用首拍同一口径）：
 * 归一后相等，或较短一方 ≥4 码点且被较长一方包含。空文本永不冲突。
 * 只回答“是否直接冲突”；是否已有合法依据由调用方另判，不在此放宽。
 */
export declare function entryReservedTextConflict(text: string, reserved: readonly string[]): boolean;
/**
 * 找出「保留事项原样泄漏」：某位人物的某条生活交付文本（各桶 text，外加
 * obligation.counterparty）归一后与某条 reserved 相等，或较短一方 ≥4 字且互为包含。
 * reserved 是作者不打算交给演员的答案；把它照抄进 life（哪怕放到 unknowns，或标成
 * basis:'unknown' 的 doing）会随本人材料一起投给演员，所以整份 brief 必须拒绝。
 * 只比较会投给演员的 text/counterparty，不比较只用于核对的 quote；未与 reserved
 * 重叠的 unknown、传闻、说法一律不误杀。
 * 检查顺序：people → history/feelings/plans/doing/sayings/obligations/unknowns →
 * 每条（obligation 先 text 后 counterparty）→ reserved；返回第一处命中，未命中为 undefined。
 */
export declare function entryReservedConflict(view: EntryBriefView): EntryReservedConflict | undefined;
/**
 * 校验并归一化一份入场 brief。
 * 不抛给上层；失败只回安全 code/message。成功时返回全新的白名单视图：
 * - `basis`：`fixed|proposal|rumor|unknown`；history/feeling/plan/doing 不许 `rumor`；
 * - `kind:'unknown'` 的条目 basis 必为 `unknown`，不视为事实、不能带 quote；
 * - saying 的 `belief` 缺省补 `unknown`；`heard:'half'` 时 `sourceKnown` 必为 false；
 * - obligation 的 debt/promise 与四种 role 必须成对；counterparty 保留原方向；
 * - `reach` 恒为全员有序人对的完整矩阵，未给时全见全清，给了行只覆盖该方向。
 * - 生活交付文本（各桶 text、obligation.counterparty）与作者 reserved 原样重复或
 *   较长包含（较短一方 ≥4 字）时整份拒绝为 `conflict`，message 只用序号、不回显原文。
 */
export declare function validateEntryBrief(raw: unknown, options?: EntryBriefOptions): EntryResult<EntryBriefView>;
/**
 * 稳定 JSON：键序、数组顺序、归一后的 reach 矩阵都固定，用于生成 briefId / 修订哈希。
 * 只序列化视图的已知字段（不认识的额外键不会改变 canonical 值）。
 */
export declare function canonicalEntryBrief(view: EntryBriefView): string;
/**
 * Markdown 模式的引文核对：每个 basis='fixed' 或带 quote 的条目，
 * quote 必须非空、按 LF 归一后逐字出现在 sourceText（不 trim、不模糊匹配）。
 * - 缺 quote（或空/空白 quote）→ 'missing_quote'；
 * - 有 quote 但原文里找不到 → 'quote_not_found'；
 * - 无问题 → undefined。
 * 检查顺序：people 顺序 → 每人类别顺序（history/feelings/plans/doing/sayings/obligations/unknowns）。
 * 注意：这是对已校验视图的纯函数，不替代 validateEntryBrief 的 quote 形状校验。
 */
export declare function entryQuoteProblem(view: EntryBriefView, sourceText: string, 
/** 04B 新备料路径可选：除所选 Markdown 外，经宿主已选稿授权的额外原文（例如当前已选章）。 */
extraSources?: readonly string[]): 'missing_quote' | 'quote_not_found' | undefined;
/**
 * 按 basis 统计全部 life 条目（含 kind:'unknown'，它计入 unknown）。
 * 供 propose 回执的 basisCounts 使用；不包含任何原文。
 */
export declare function entryBasisCounts(view: EntryBriefView): Readonly<Record<EntryBasis, number>>;
/**
 * 可以当作「此刻在做」的 doing：只保留 basis 不是 `unknown` 的条目（fixed 与 proposal
 * 都保留）。basis:'unknown' 的 doing 仍完整留在 life.doing（让演员知道那是未确定的
 * 疑惑），但不得被直接写成无依据标签的 situation.doing 现状。
 * 返回新的数组（不修改 life.doing）；数组元素是原视图里的不可变条目。
 */
export declare function activeEntryDoing(life: EntryLifeView): readonly EntryFactView[];
/**
 * 按人白名单投影，供派发层使用：
 * - 每人只拿自己的 life，asOf 全部等于同一个入场时点，note 同一份；
 * - 绝不复制 quote、owner、cutoff、来源路径、locked/reserved、protagonist 或任何额外键；
 * - 不认识的键即使存在于传入对象上也不会被带出；数组与对象都是新副本，改投影不会改原视图。
 */
export declare function entrySceneProjection(view: EntryBriefView): EntrySceneProjection;
