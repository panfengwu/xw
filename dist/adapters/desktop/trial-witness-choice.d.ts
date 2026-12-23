/**
 * 并行 09 C｜一次作者选择，只给这个人（只读、单问、无落盘）。
 *
 * 本模块只做一件窄事：在 A 用原 `openStageScene` 预验出的绑定首拍上，让宿主作者从
 * 「本人最近 3 条可核对经历」中单选一条，把展示时那份 `prepareBoundRehearsal` 准备件
 * 原样交回 A。它不注册工具、不建场、不派发、不写任何文件、不调用模型；问题与选项也
 * 不是模型参数。
 *
 * 调用形状：
 * - `deps = BoundRehearsalDeps & { questions, agent, signal }`；`service` 始终用调用方
 *   给的同一份对象（A1 可扩展它），不包装、不复制、不丢 per-call 上下文；`hasher` 同原接口；
 *   `questions` 是宿主作者渠道；`agent` 与 `signal` 原样转交，不改写。
 * - `ctx` 是主控的 `CallContext`；`input` 严格只含 `{ scene, actor }`。`scene` 是完整绑定
 *   首拍 `StageScene`；`actor` 必须在场且 `feedback:'now'`。所有入参在第一处 await 前校验并
 *   复制，问答过程不跟随调用方对原场景的修改。
 *
 * 正常路径：
 * 1. 先无 pick 调一次原 `prepareBoundRehearsal` 核清绑定/前章/名单，并用它的
 *    `materials.load` 核清展示场就是该绑定首拍；随后只从**已核绑定**的
 *    `trialBinding.sourceContinuationId` 用原 `queryActorKnowledge` 单查本人。
 * 2. 只对角色视图里按原序从后往前的最近 3 个初筛合格条目逐条用带 `pick` 的
 *    `prepareBoundRehearsal` 真实核验；`memory` 不合格跳过且不补位，`binding` 不符整批停。
 *    再用该准备件的 `materials.load` 核候选只属本人、最终 text/belief 与查询原值一致。
 * 3. 无可选项不问；否则只用一次 `questions.ask` 单选，末项精确「取消本次开场」。
 *    回答严格为单答；取消、错题、空答、多选、非字符串、非空自定义、回调异常或中止均停。
 * 4. 回答后只用**展示时那份**准备件 `await verifyScene(scene)`；成功且 signal 未中止才返回
 *    `{ok:true,prepared}`。不重抽、不替选、不落盘、不把选择索引/原文/知识编号回传。
 *
 * 失败投影（只有 `{ok:false,code}`）：
 * - `invalid`：入参/依赖/场景身份/当前会话与工作区根不成立，或原 prepare 判参数坏；
 * - `none`：绑定与场核清、但本人没有可选经历；
 * - `declined`：作者取消、回答结构不严格、问答回调异常，或调用中止；
 * - `stale`：绑定/前章/窗口依据漂移、候选最终内容与查询不一致，或回答后复核不成立；
 * - `read`：知识查询失败/结构坏、准备件材料端口异常等其它依赖失败。
 *
 * 不自带全局状态，不缓存，不修改输入。全部材料为只读；本模块不声明跨文件原子性。
 */
import type { BoundRehearsalDeps, BoundRehearsalSuccess } from '../../application/bound-rehearsal.js';
import type { CallContext } from '../../application/ports.js';
import type { DshAgent, DshUserQuestions } from './dsh-types.js';
/** C 的依赖：原 08 准备接口 + 宿主作者渠道 + 原 agent/中止信号。 */
export type TrialWitnessDeps = BoundRehearsalDeps & {
    readonly questions: DshUserQuestions;
    readonly agent: DshAgent;
    readonly signal: AbortSignal;
};
type FailureCode = 'invalid' | 'none' | 'declined' | 'stale' | 'read';
interface TrialWitnessSuccess {
    readonly ok: true;
    /** 展示时那份 08 准备件，原引用返回；不重新准备、不替换内容。 */
    readonly prepared: BoundRehearsalSuccess;
}
interface TrialWitnessFailure {
    readonly ok: false;
    readonly code: FailureCode;
}
/** 对外结果：成功精确 `{ok:true,prepared}`；失败精确 `{ok:false,code}`。 */
export type TrialWitnessResult = TrialWitnessSuccess | TrialWitnessFailure;
/**
 * 一次作者选择：只把展示时那份绑定准备件交回 A，成功或固定失败码，绝不落盘。
 *
 * @param deps 原 08 准备依赖 + 宿主作者问答 + 原 agent/signal；原引用使用，不复制/包装。
 * @param ctx 原 CallContext；会话与工作区根必须与场景一致。
 * @param input 仅 `{scene, actor}`；scene 为绑定首拍完整 StageScene。
 * @returns 成功 `{ok:true,prepared}`；失败仅 `{ok:false,code}`。
 */
export declare function chooseTrialWitness(deps: TrialWitnessDeps, ctx: CallContext, input: unknown): Promise<TrialWitnessResult>;
export {};
