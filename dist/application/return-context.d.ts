/**
 * 并行 13｜人物离场后：readReturnContext 只读汇合入口。
 *
 * 把请求的一次“回来看看”所需的过去依据分开交给四条真实领域线（I 打算/感受、
 * K 本人所知、R 关系方向、D 在身承诺），再只读同支、截至章以内的那些正式章节，
 * 用原 locatePreviewBasis 逐条核对依据位置。只返回位置与状态，不判断今天的心意、
 * 不推断幕后经历、不投递、不写盘、不注册工具。
 *
 * 边界：
 * - 入场先同步校验并复制全部输入（结构坏零读取）；结构坏 `invalid`。
 * - 只读 `.writing/project.json` 两次（开场一次、成功前复核一次）与命中依据所在
 *   的不同章节各一次；读数 = 2 + 命中不同章数；不扫目录、不读未命中章节。
 * - 缺索引/项目/支线/截止章、缺原生事件表、越过截止 → `scope`；索引或原始记录
 *   被旧解析器裁边/重建后错接、损坏 → `invalid`；依据章、修订、链、索引复核漂移
 *   或上下文切换 → `stale`；I/O 或哈希端口异常 → `read`；依据不唯一 → `missing` /
 *   `multiple`；章数或正文长度超限 → `limit`。
 * - 不缓存、不共享可变结果、不把正文/引文/路径/哈希/编号/下标带出。
 */
import type { CallContext, HasherPort } from './ports.js';
/** 对外失败码。 */
export type ReturnContextFailureCode = 'invalid' | 'scope' | 'stale' | 'read' | 'limit' | 'missing' | 'multiple';
/** 失败只给固定码。 */
export interface ReturnContextFailure {
    readonly ok: false;
    readonly code: ReturnContextFailureCode;
}
/** 一个依据在正式章节中的位置；线号按 LF 计、1 起。 */
export interface ReturnContextPosition {
    readonly order: number;
    readonly line: number;
}
/** 一条输入里标出的打算或感受（A 内部固定副本）。 */
export interface ReturnSignalInput {
    readonly kind: 'intention' | 'feeling';
    readonly actor: string;
    readonly branchId: string;
    readonly basis: {
        readonly chapterId: string;
        readonly revisionId: string;
        readonly quote: string;
    };
}
export interface ReturnContextSuccess {
    readonly ok: true;
    readonly throughOrder: number;
    readonly signals: readonly {
        readonly kind: 'intention' | 'feeling';
        readonly at: ReturnContextPosition;
    }[];
    readonly knowledge: {
        readonly acquisition: 'witnessed' | 'heard' | 'told' | 'guessed' | 'misbelieved' | 'unknown';
        readonly belief: 'believes' | 'doubts' | 'rejects' | 'unknown';
        readonly memory: 'remembers' | 'forgot' | 'uncertain' | 'unknown';
        readonly first: ReturnContextPosition;
        readonly latest: ReturnContextPosition;
    } | null;
    readonly relationship: {
        readonly aspect: 'trust' | 'respect' | 'affection' | 'fear' | 'resentment' | 'obligation' | 'other';
        readonly knownByTarget: 'yes' | 'no' | 'unknown';
        readonly first: ReturnContextPosition;
        readonly latest: ReturnContextPosition;
    } | null;
    readonly obligation: {
        readonly promiseKind: 'promise' | 'assignment';
        readonly role: 'promisor' | 'promisee';
        readonly status: 'open' | 'fulfilled' | 'broken' | 'waived';
        readonly first: ReturnContextPosition;
        readonly latest: ReturnContextPosition;
    } | null;
}
export type ReturnContextResult = ReturnContextSuccess | ReturnContextFailure;
/**
 * 只读汇合：按请求查看某人在某支线截至章以内的打算/感受、所知、关系方向与在身承诺，
 * 把每条明确依据定位到正式章节行号。
 *
 * @param deps 只读依赖：只使用 `hasher.sha256`。
 * @param ctx 原调用上下文：只使用 sessionId、workspace.rootDisplay 与 workspace.readText。
 * @param input 精确输入 `{projectId,branchId,throughOrder,actor,projectDir?,signals?,knowledgeId?,relationshipId?,promiseId?}`，
 *              四个选项（signals/knowledgeId/relationshipId/promiseId）至少一个。
 * @returns 成功 `{ok:true,throughOrder,signals,knowledge,relationship,obligation}`；失败仅 `{ok:false,code}`。
 */
export declare function readReturnContext(deps: {
    readonly hasher: HasherPort;
}, ctx: CallContext, input: unknown): Promise<ReturnContextResult>;
