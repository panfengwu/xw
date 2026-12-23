/**
 * 0.2.46：stage 同稿审核的动作与所见短引用登记器（D 线：仅内存、与场次同寿命）。
 *
 * 这里只保存一次本插件实例内、045 成功 next 之后的可选动作与其可见转送：
 * - 引用由注入的 nextId 发放，形如 `act-`/`saw-` + 32 位小写十六进制；每次发号都校验格式、
 *   是否撞上已发放的号，并在有界次数内重试；任一号发不出时整批不登记，旧号永不复用或改接。
 * - 登记按 owner 对象身份隔离（不按可能复用的 sceneId）；主控在撤场、作废及关闭时调用
 *   invalidate/dispose。失效只清本实例尚未提交的引用，不改写已取回的记录。
 * - resolve 按 9 维 scope 精确核对，并按 picks 严格全批校验；只有非空且全批合法时才返回
 *   C 契约的 RecordV1（不含引用、序号或 scope），且不消费引用、不自动继承。
 * - 只保存必要字段的值副本，不保存完整输入对象，不向外传 owner 或 nextId 闭包。
 * - 不读盘、不联网、不调模型、不写记录，不 import 其它分线；每实例独立，无模块级单例。
 */
/** 一条所见：谁在场看见/听见、看到/听到的精确片段，以及可选的实际认源。 */
export interface Seen {
    readonly holder: string;
    readonly fragment: string;
    readonly recognizedFrom?: string;
}
/** C 持久化格式中的一个动作条目；顺序按主笔提交的引用顺序，不宣称故事时间。 */
export interface Entry {
    readonly actor: string;
    readonly text: string;
    readonly saw: Seen[];
}
/** C 的格式 1 记录；version 固定为 1，不夹带引用号、序号、scope、时间或依据。 */
export interface RecordV1 {
    version: 1;
    entries: Entry[];
}
/** B 给出的一个可见项：Seen 加上本次 views 的原序下标（内部 0 起）。 */
export interface OfferSaw extends Seen {
    readonly viewIndex: number;
}
/** B 给出的一个可选动作；本模块只读取并复制必要字段。 */
export interface Offer {
    readonly selectedIndex: number;
    readonly actor: string;
    readonly text: string;
    readonly saw: readonly OfferSaw[];
}
/** 返给主笔的可见项引用；不含人物、片段或原始下标以外的材料。 */
export interface ChoiceSaw {
    readonly viewIndex: number;
    readonly sawRef: string;
}
/** 返给主笔的一个动作用引用；selectedIndex 仅供回指原 selected，显示时再加 1。 */
export interface Choice {
    readonly selectedIndex: number;
    readonly actionRef: string;
    readonly saw: ChoiceSaw[];
}
/** 主笔在 writing_review 提交的一项取舍；两键必有，具体校验在 resolve 中做。 */
export interface Retention {
    readonly actionRef: string;
    readonly sawRefs: readonly string[];
}
/** 契约里的 Pick；用别名避免遮蔽内建 Pick。 */
export type Pick = Retention;
/** 本场范围；与既有 StageSpeechScope 对齐并多一维 projectDir，9 维全部精确核对。 */
export interface Scope {
    readonly workspaceKey: string;
    readonly projectDir: string;
    readonly sessionId: string;
    readonly projectId: string;
    readonly branchId: string;
    readonly continuationId: string;
    readonly predecessor: {
        readonly chapterId: string;
        readonly revisionId: string;
        readonly order: number;
    };
}
/** 构造参数；nextId 只负责发新号，返回裸 32 位小写十六进制。 */
export interface StageActionEvidenceOptions {
    readonly nextId: () => string;
}
/**
 * 仅内存的动作/所见短引用登记器。
 *
 * 发号、登记与解析都不进行异步操作；同一时刻只有一个调用在读写本实例。
 * 每实例各自持有引用表、owner 表与已发号集合，实例之间不共享任何可变状态。
 */
export declare class StageActionEvidence {
    private readonly nextId;
    private readonly actions;
    private readonly usedTokens;
    private ownerRefs;
    private disposed;
    constructor(options: StageActionEvidenceOptions);
    /**
     * 取一个新号：必须是 32 位小写十六进制，且未在本实例发放过（含本次 offer 的暂存号）。
     * 生成器异常、格式不符或碰撞都计入次数；达到上限即失败，不用序号或随机数兜底。
     */
    private allocate;
    /**
     * 登记本场本次可选动作与所见。全部行校验通过且全部新号发得出才一次性登记；
     * 任一失败返回 [] 且不留下半套引用。返回的 Choice 只含序号与短引用，是值副本。
     * 旧登记不被覆盖；同一 owner 可多次 offer（不同拍/不同批）。invalidate 只清此前引用，
     * 旧号不再复用或改接；之后同一 owner 仍可登记，但必须另发新号。
     */
    offer(scope: Scope, owner: object, rows: readonly Offer[]): Choice[];
    /**
     * 严格按 picks 解析：picks 必须非空、1..8 项；每项只认 actionRef 与 sawRefs 两键；
     * actionRef 必须有效、未过期且 9 维 scope 全等；sawRefs 只能取该动作自己登记过的所见，
     * 不重复且合计不超过 8。任何一项不合法都整批返回 undefined，且不消费任何引用。
     * 返回值是新的 RecordV1 值副本，不含引用、序号或 scope。
     */
    resolve(scope: Scope, picks: readonly Pick[]): RecordV1 | undefined;
    /**
     * 按 owner 对象身份作废其全部未持久引用；不按结构相同或内容相同的别的对象，
     * 也不影响其它 owner。只清本 owner 已有引用、不消费已发号：旧引用不再解析；
     * 之后的 offer 必须另发新号，不会把旧号恢复或改接到新动作。
     * 重复调用、未知 owner 或非对象参数都是安全的空操作。
     */
    invalidate(owner: object): void;
    /** 关闭本实例：丢弃全部未持久引用与已发号记录，之后不再登记或解析。可重复调用。 */
    dispose(): void;
}
