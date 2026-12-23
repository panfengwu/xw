/**
 * D｜试读主笔案头：查一件物与一次承诺在接点之前的后续。
 *
 * 只读、异步的用例层：输入只有 `{holdingId, promiseRecordId}` 两个原
 * `writing_story_query` 编号。按主控构造并已核过身份的 `scope`（source/index/…）
 * 定位同支、接点范围内的目标事件，只读真正用到的章，再原样交给 08 的
 * `traceWorldFollowup` 核对两条链，最后按本组白名单收窄结果。
 *
 * 边界：
 * - 只接受 `{holdingId, promiseRecordId}` 两个非空、无首尾空白/控制字符、最长 200
 *   JS 单元的编号；未知字段、继承值、非普通对象一律 `invalid`，不读盘、不碰索引。
 * - `scope` 来自主控，不来自模型。仍独立复核 `source.projectId === index.projectId`、
 *   源支线存在、`predecessor` 的章号/修订/章序与索引同支章三项完全一致；只认同支线
 *   且 `order <= source.predecessor.order` 的章。接点之后的章不读、不计入。
 * - 所点承诺事件的定位集合只含：同支、basis 章在接点内、kind 为 promise、记录号
 *   等于所点 promiseRecordId 的记录。恰有一条才算定位成功；0 条（含缺明确支线、
 *   非承诺、只在异支）、多条同号匹配、所点事件 basis 越界都 `scope`。所点事件
 *   自身 basis 章查不到或属别支按 `stale`。物件必须在本分支范围内有显式
 *   holdingId；没有或只有范围外的都 `scope`。异支/未来/别类同号不参与定位。
 * - 给 08 的是两条目标链在范围内的事件（原相对次序、不截中段、不拼其它物件）。
 *   索引里明确同支同目标却查不到依据章（无此章或章属别支）不能静默丢事件，整份
 *   `stale`；目标链所有事件（含被点事件、holding 链与同 promiseId 后续事件）的
 *   recordId 在 index.storyRecords 全表重复、断链、上游指向别链按 `chain`——所以
 *   定位不借异支，但异支/未来/别类的同号仍会在全表重号处报 `chain`，不静默。
 * - 相关章按需去重读取：先查索引，再调 `scope.chapter`，核 chapterId、revisionId
 *   与 `scope.hasher` 的真实 sha256；索引有章但读取不可用或真实哈希不符不得当作没
 *   发生，整份 `stale`。有效切片所引旧修订或缺引句保留 08 的 `pending`。文件实际
 *   改动（真实哈希不符）整份 `stale`，不是 `pending`。
 * - 不写世界、记忆、索引、台账或任何文件；不调用 `service.readDraft`、`ledger`。
 *   成功只给 `{ok, action:'world', holding:{state,at}, promise:{state,status,at},
 *   comparison}`；`at` 是 holderAt/statusAt 原下标回查到的最后明确持有/承诺末条状态
 *   依据 `{order,line}`，对应下标为 null 则 null。失败只有 `{ok:false,code}`，不回显
 *   正文、路径、内部哈希、错误详情或任何编号原值。
 */
import type { StageTrialPreviewSource } from '../domain/continuation.js';
import type { ProjectIndex } from '../domain/project.js';
import type { StoryPromiseStatus } from '../domain/story-records.js';
import type { WorldFollowupComparison } from '../domain/world-followup.js';
import type { CallContext, HasherPort } from './ports.js';
import type { WritingService } from './writing-service.js';
/** 主控注入的只读依赖；`ctx`、`service`、`ledger` 在本线不读取。 */
export interface DeskWorldScope {
    readonly source: StageTrialPreviewSource;
    readonly index: ProjectIndex;
    readonly ctx: CallContext;
    readonly hasher: HasherPort;
    readonly service: Pick<WritingService, 'readDraft'>;
    /** 只按索引规范路径读同支范围内的一章；读不到/哈希不符按 A 的约定抛安全错误。 */
    chapter(chapterId: string): Promise<{
        readonly chapterId: string;
        readonly revisionId: string;
        readonly text: string;
    } | null>;
    ledger(): Promise<unknown | null>;
}
/** 08 的三态枚举，本线原样转述。 */
export type DeskWorldState = 'located' | 'pending' | 'unknown';
/** 最后明确持有/承诺末条状态的依据位置：章序与行号均 1 起。 */
export interface DeskWorldAt {
    readonly order: number;
    readonly line: number;
}
export interface DeskWorldHolding {
    readonly state: DeskWorldState;
    readonly at: DeskWorldAt | null;
}
export interface DeskWorldPromise {
    readonly state: DeskWorldState;
    readonly status: StoryPromiseStatus | null;
    readonly at: DeskWorldAt | null;
}
/** 成功严格白名单；`state`、`status`、`comparison` 全部沿用 08 枚举。 */
export interface DeskWorldSuccess {
    readonly ok: true;
    readonly action: 'world';
    readonly holding: DeskWorldHolding;
    readonly promise: DeskWorldPromise;
    readonly comparison: WorldFollowupComparison;
}
/** 本线失败码；`invalid`/`scope`/`stale`/`read`/`limit`，另有 `chain`。 */
export type DeskWorldFailureCode = 'invalid' | 'scope' | 'stale' | 'read' | 'limit' | 'chain';
export interface DeskWorldFailure {
    readonly ok: false;
    readonly code: DeskWorldFailureCode;
}
export type DeskWorldResult = DeskWorldSuccess | DeskWorldFailure;
/**
 * 试读主笔案头：查一件物与一次承诺在接点之前的后续（只读）。
 *
 * @param scope 主控构造并已核身份的依赖；本函数仍独立复核 source/index/前章与范围。
 * @param input 未知输入；只接受普通对象上的 `{holdingId, promiseRecordId}` 两个编号。
 * @returns 成功严格 `{ok:true, action:'world', holding:{state,at}, promise:{state,status,at},
 *   comparison}`；失败只 `{ok:false, code}`（invalid/scope/stale/read/limit/chain）。
 *   不返回正文、物件名、人名、承诺内容、原句、章号、路径、内部哈希或错误详情。
 */
export declare function readDeskWorld(scope: DeskWorldScope, input: unknown): Promise<DeskWorldResult>;
