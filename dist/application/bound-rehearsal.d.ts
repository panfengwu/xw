/**
 * 并行 08 A1｜在真实绑定试演上接通一条可复核的本人旧经历路径（内部测试应用服务）。
 *
 * 本模块只在四线交回后由主控使用：先调用原 `readStageTrialSceneSnapshot` 一次，按原核对后的
 * 身份、版本与名单构造绑定首拍的身份与逐人材料端口；无 `pick` 时不额外查所知或章节，保持
 * 与原绑定试读相同的逐人最终请求。显式给出 `pick` 时，才按原服务、索引与正文核对一位
 * 人物的旧经历，再交给 C 的窄投影；只有核验通过才让本人多出一条本人旧经历。
 *
 * 只读边界：
 * - 不注册工具、不改 ActorStage、绑定规则、默认材料、提示、入口或持久化，不写任何文件；
 * - 只在准备/复核时读索引、正文与原服务，不在每名演员的 `materials.load` 中读盘或查询；
 * - 结果只含 `{ok:true,identity,materials,verifyScene}` 或 `{ok:false,code}`；
 * - 端口失败只给旧接口的固定 `{ok:false,code:'rehearsal_stale',message:'试演依据待核'}`，
 *   不回显路径、记录、正文、上游动态消息或异常；不声明跨文件原子性。
 */
import type { ActorMaterialPort } from './actor-stage.js';
import type { CallContext, HasherPort } from './ports.js';
import type { WritingService } from './writing-service.js';
import type { StageScene, StageSceneIdentity } from '../domain/actor-stage.js';
/** A1 依赖：只借用原服务的三个只读读口与真实哈希端口。 */
export interface BoundRehearsalDeps {
    readonly service: Pick<WritingService, 'readStageTrialSceneSnapshot' | 'recheckStageTrialSceneSnapshot' | 'queryActorKnowledge'>;
    readonly hasher: HasherPort;
}
/**
 * 端口失败沿用 ActorStage 的旧失败形状；这里固定为可核的“待核”，不带上游动态值。
 * 可选第二参数是当前工具调用的 CallContext；旧调用只传 scene 时行为不变。
 */
export type BoundRehearsalVerifyScene = (scene: StageScene, currentCtx?: CallContext) => Promise<{
    readonly ok: true;
} | {
    readonly ok: false;
    readonly code: string;
    readonly message: string;
}>;
/** 成功结果严格白名单：内部试演身份、逐人材料端口与复核端口。 */
export interface BoundRehearsalSuccess {
    readonly ok: true;
    readonly identity: Omit<StageSceneIdentity, 'sceneId'>;
    readonly materials: ActorMaterialPort;
    readonly verifyScene: BoundRehearsalVerifyScene;
}
/** 顶层失败码：invalid=参数坏；binding=原绑定/快照不成立；memory=选中旧经历不可用。 */
export type BoundRehearsalFailureCode = 'invalid' | 'binding' | 'memory';
/** 顶层失败只有 ok 与 code 两键。 */
export interface BoundRehearsalFailure {
    readonly ok: false;
    readonly code: BoundRehearsalFailureCode;
}
export type BoundRehearsalResult = BoundRehearsalSuccess | BoundRehearsalFailure;
/**
 * 在真实绑定首拍上准备一次可复核试演。
 *
 * 无 pick：只读原绑定快照一次，构造与 047 绑定场相同的身份、旧说听/动作与空知识/关系材料；
 * 有 pick：额外按原服务、索引、真实哈希与 C 的窄投影核对本人一条有据旧经历，成功后只让本人
 * 多出这一条记忆。复核端口每次先走原 recheck，再重核选中旧经历并按稳定指纹比较。
 *
 * @param deps 只读依赖：原 WritingService 三个读口与真实 HasherPort。
 * @param ctx 原 CallContext；会话 ID 与工作区标识取自此，传给原服务的目录/任务/稿号均已校验。
 * @param input 未知形状入参；只接受 trialTaskId、actors、可选 projectDir 与可选 pick。
 * @returns 成功 `{ok:true,identity,materials,verifyScene}`；失败仅 `{ok:false,code}`。
 */
export declare function prepareBoundRehearsal(deps: BoundRehearsalDeps, ctx: CallContext, input: unknown): Promise<BoundRehearsalResult>;
