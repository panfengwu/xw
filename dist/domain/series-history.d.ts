/**
 * D2｜历史先行，前因不能借用后来结果。
 *
 * `evolveHistory` 只依据当前版本的 `initial`、`rules`、`facts` 与 `notices` 推进到
 * `through`（含当日）：
 *  - 规则从 `first` 起每 `every` 天触发，含 `last`，只算到 `through`；
 *  - 同一日以「日初」余额一次性判断所有 `when`，再合计当日全部 `delta` 得到日末；
 *  - 有效触发各产出一条 `id = 规则id@发生日` 的公共事实，与显式事实一起按
 *    `(at, id)`（UTF-16）排序，绝不按输入顺序覆盖；
 *  - 只对已发生事实、且 `depart <= through` 的消息调用注入的 `route`；
 *  - `arrival` 是路线最早抵达日（截止内），`received` 是本人确收日：抵达不等于签收；
 *  - 将来披露、截止后确收、未发送消息及未发生事实的日期不进入输出。
 *
 * 这是同步纯函数层：不读文件、不访问宿主、不改输入，输出均为新对象/新数组。
 * 失败只返回 `{ ok: false, code }`，不带说明、路径或异常文本。
 *
 * 失败码约定：
 *  - invalid：形状/类型/范围坏、空文本、未知键、非法地点、非安全整数、非法端口参数；
 *  - scope：atlas 与 input 的 edition 六项不完全一致；
 *  - conflict：身份重复或撞号、披露早于发生、消息早于事实、片段不是原文子串、
 *    计数溢出、确收早于抵达/发送、无路径却声称截止内收到、引用不存在或未发生事实；
 *  - limit：超过下方明确上限；
 *  - unavailable：注入路线抛错、返回形状不符，或返回了无法识别的失败码；
 *  - 其余路线失败码（合法 Code）原样传播。
 */
import type { Evolve } from './series-contract.js';
/**
 * 演化当前版本内的公共历史并核实消息的抵达与实收。
 * 纯同步函数；任何未预期异常也只投影为固定错误码，不泄露异常文本。
 */
export declare const evolveHistory: Evolve;
