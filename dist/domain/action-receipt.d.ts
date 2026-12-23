/**
 * 0.2.45：本人实际收件核对——这段可见动作有没有进入这位人物本拍的已核请求材料。
 *
 * 纯函数，只读传入的本拍视图与本次请求事实：
 * - 不读文件、环境、时间或随机数，不读私念，也不拿旧 priorScene/ownOutward/atCut 代签；
 * - 不因后台知道来源而给匿名接收者补名，也不凭同字、包含关系或别人的收件代签；
 * - 目标自己的 candidateId 是本人新反应，不是上一拍的 sourceId，本函数不读它。
 *
 * 返回 'verified' 只表示程序核对到实际请求材料；不表示角色理解、情绪、记忆改变、
 * 正文采用或动作已产生世界后果，也不能从主动沉默推断心理。
 */
import type { ActorPerception } from './actor-context.js';
/**
 * 本次实际请求事实的局部结构类型，与 application/stage-speech.ts 的
 * StageSpeechRequestFact 兼容；按约定不 import 上层模块。
 */
interface Fact {
    readonly actor: string;
    readonly status: string;
    readonly requestVerified: boolean;
    readonly candidateId?: string;
    readonly perceived: readonly {
        readonly channel: string;
        readonly fragment: string;
        readonly recognizedFrom?: string;
        readonly sourceId?: string;
    }[];
}
/**
 * 核对一条本次视图是否是本人实际收到的可见动作。
 *
 * 只有以下全部成立才返回 'verified'，其余一律 'unknown'（含输入异常）：
 * 1. 视图渠道是 'saw'；holder、sourceId、fragment 为有效非空字符串
 *    （fragment 先按最终材料口径 trim 后判空；不折叠内部，不用包含关系）。
 * 2. current 中 holder 精确匹配的 fact 恰好一份。
 * 3. 该 fact 的 requestVerified 严格为 true，回包状态为 candidate 或 silent。
 * 4. 该 fact.perceived 为数组；按 sourceId 精确定位到的 saw 片段恰好一条
 *    （同源 heard/half_heard 等不算重复；同一 sourceId 两条及以上 saw 即重复）。
 * 5. 该 saw 片段 fragment 与 view.fragment.trim() 逐字相同。
 * 6. recognizedFrom 两边严格相符：都有则逐字相同，都无则皆缺省；
 *    单边有值或名称不同都不算（不补名、不猜来源）。
 *
 * @param view 本次已核验的转送视图（单条）。
 * @param current 本次实际请求事实（本拍、本人唯一）。
 */
export declare function checkActionReceipt(view: ActorPerception, current: readonly Fact[]): 'verified' | 'unknown';
export {};
