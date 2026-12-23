/**
 * 0.2.45｜相邻拍身份与未决数：只认同场、同拍、恰好前进一拍的已登记普通续写场。
 *
 * 纯函数层：只读输入，不读文件/环境/时间/随机数，不抛异常。
 * 只核对试演里的两拍身份与 before 的未决备注条数；不证明动作完成，也不推断悬念是否解决。
 * 不按 createdAt、请求发出或回包顺序判断故事先后。
 */
import type { ActorBeat, StageScene } from './actor-stage.js';
/** 相邻两拍的框架：上一拍/下一拍拍次与 before 的未决备注条数。 */
export interface ActionFrame {
    readonly fromBeat: number;
    readonly toBeat: number;
    readonly unresolvedCount: number;
}
/**
 * 读取相邻两拍：beat 属于 before 所在拍，after 是同一已登记普通续写场的下一拍。
 * 只认结构上的相邻身份；不按 createdAt 或回包顺序判断故事先后，不推断未决项是否解决。
 * @param before 换拍前的场景。
 * @param beat 上一拍的记录。
 * @param after 换拍后的场景。
 * @returns 两拍拍次与 before 的未决备注条数；任何不一致、缺失、类型异常或越界均返回 undefined。
 */
export declare function readActionFrame(before: StageScene, beat: ActorBeat, after: StageScene): ActionFrame | undefined;
