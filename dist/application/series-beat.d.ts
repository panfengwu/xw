/**
 * 全线 01｜B1 独立人物应对与分人转送。
 *
 * 纯应用层：不读文件、不联网、不感知宿主。
 * - nextRequests：把一场已选言行与转送裁成每位人物各自的一份最终请求；
 *   材料包只走既有 buildActorPacket 白名单，提示只走 actorPrompt，不另造演员格式。
 * - dispatchBeat：同一拍先造完全部请求，再逐人预检隔离、核活、限流调用注入的运行端；
 *   超时/取消/异常/未核/主动沉默各记各的状态，终止前不重抽，输出只是候选。
 */
import type { EntryActorLife, EntrySceneProjection } from '../domain/entry-scene.js';
import type { Carry, EntryAftermath, MutableBeatDispatchFacts } from './continuity-contract.js';
export type { EntryAftermath } from './continuity-contract.js';
import type { StageReach } from '../domain/actor-stage.js';
import type { ActorRuntimePort } from './actor-runtime.js';
import type { BeatPort, BeatRow, Exchange, Life, NextRequests, Result } from '../domain/series-contract.js';
/**
 * 校验新入场路线投影与本次 exchange 的最小一致性（只读，不改输入）：
 * - entry.people 必须与 exchange.people 同名、同序，每人有 life 对象；
 * - entry.asOf 非空（≤200），每人的 life.asOf 与 entry.asOf 相同（同一入场时点）；
 * - entry.place 非空（≤200）；
 * - entry.reach 是合法有向行（无重复、无自指、人都在场），且逐对实际可达与 exchange.reach 语义一致：
 *   exchange 缺行按旧口径即不可见、不可传；entry 缺行同样按此默认，只有实际语义一致才通过。
 * 通过时返回按人名索引的本人 life；不通过返回 undefined（调用方统一判 invalid）。
 */
export declare function validateEntryProjection(entry: unknown, people: readonly string[], reachByDirection: ReadonlyMap<string, StageReach>): ReadonlyMap<string, EntryActorLife> | undefined;
/**
 * 校验 Exchange 并为每位人物装配独立的下一拍请求（顺序按 people）。
 *
 * 错误码口径：形状/范围坏为 invalid；人物/版/时/地错位为 scope；越权投递为 blocked；
 * 明确超量为 limit。失败只返回 {ok:false, code}，不携带正文、路径、栈或候选。
 */
export declare const nextRequests: NextRequests;
/** 仅由入场会话传入。首拍言行用原可达，第二拍言行用当时的可达，不拿最新位置改写旧见闻。 */
interface EntryWindow {
    readonly wake: readonly string[];
    readonly second?: {
        readonly refs: readonly string[];
        readonly reach: readonly StageReach[];
    };
}
/**
 * 派发一拍：先为 people 每人造好独立请求，再逐人预检隔离、核活、限流调用运行端。
 *
 * - 预检失败/隔离声明不足/抛错的人绝不调用 runtime.run，分别记 unverified/failed。
 * - 首次 verify 为假 → 整体 {ok:false, code:'unavailable'}，不预检不调用。
 * - 发前复核为假 → 不再发起后续调用并丢本批；发后复核为假 → 丢本批（'stale'）。
 * - 真正启动前的 canStart 复核为假（可能是异步配置解析期间已知失效）→ 不启动该演员，
 *   整批置 stale 并 abort 其它在途 guard（当前 run 由运行端自行报 not-started）。
 * - port.signal 取消 → 未完成者记 'cancelled'，已完成的保留；取消后不再发起调用。
 * - 本地超时 → 记 'timeout' 并 abort 该调用 signal，迟到结果不采用、不重抽。
 * - 在途最多 3 个，人员多时按 people 顺序排队；返回行按 people 顺序。
 * - 第 8 参 facts（可写累计器）逐 run 记录进入/启动尝试/确认启动/未知；同一对象可在两拍间累计。
 *   旧调用不传 facts 时 request 形状与行结果都不变（不附带 canStart/onHostStart）。
 */
export declare function dispatchBeat(scene: Exchange, lives: readonly Life[], runtime: ActorRuntimePort, port: BeatPort, carry?: readonly Carry[], entry?: EntrySceneProjection, aftermath?: EntryAftermath, facts?: MutableBeatDispatchFacts, window?: EntryWindow): Promise<Result<readonly BeatRow[]>>;
