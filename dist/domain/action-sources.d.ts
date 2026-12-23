/**
 * 0.2.45 动作交接（B）：从上一拍的最终选用里找出真正的动作，并列出本拍可见转送。
 *
 * 纯函数层：只读 beat / prior / views，不读文件、环境、时钟或随机数，无副作用。
 *
 * 口径：
 * - 只以 beat.selected 的最终顺序为准；selectedIndex 是它在 selected 中的 0 起原序。
 * - 只按候选 ID 精确匹配本拍唯一一条 status='candidate'、行与 candidate.actor 一致且非空的行；
 *   撤场、重复选用、找不到、多个匹配、状态不符、身份不符等不自洽一律整拍返回 []，不猜也不抛错。
 * - act 的非空 text 是单动作；speak 的非空 actionText 是同刻动作（with_speech）；
 *   纯说、沉默、propose、失败、未选都不是动作，跳过但 selectedIndex 仍按原序。
 * - origin 只认 prior 中唯一一条同 actor、同 candidateId、status='candidate' 且 requestVerified===true
 *   的 fact；0 条或多条都记 unknown，不凭姓名、拍号、同字或另一人的已核请求代签。
 * - viewIndexes 只列 views 中 sourceId 精确等于该候选 ID 且 channel==='saw' 的本次原序下标，
 *   升序、不去重、不按片段文字或 raw args 匹配；同一动作多接收人全部列入。
 * - 输出只含索引、形式、来源核验与视图下标，不含正文、人物身份、候选 ID 或 sourceId。
 */
import type { ActorBeat } from '../domain/actor-stage.js';
import type { ActorPerception } from '../domain/actor-context.js';
/**
 * 上一拍实际请求事实的局部结构类型；与 application/stage-speech.ts 的 StageSpeechRequestFact 兼容。
 * 只作结构对齐，不 import application，也不要求改动后者。
 */
type Fact = {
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
};
/**
 * 罗列上一拍最终选用里的动作及其本拍可见转送。
 * @param beat 上一拍（含 rows、selected、withdrawn）；只读。
 * @param prior 上一拍实际请求事实快照；只读。
 * @param views 本次 next 已通过 validateDeliveries 的 perceptions 原序；只读。
 */
export declare function selectActionSources(beat: ActorBeat, prior: readonly Fact[], views: readonly ActorPerception[]): {
    selectedIndex: number;
    form: 'act' | 'with_speech';
    origin: 'verified' | 'unknown';
    viewIndexes: number[];
}[];
export {};
