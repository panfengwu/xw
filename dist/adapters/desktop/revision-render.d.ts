/**
 * 并行 12｜R：把 V 已投影的旧章试改结果固定渲染为主笔可读的回看提示。
 *
 * 本模块只导出同步纯函数 renderRevisionReport；无 I/O、无副作用、不抛异常，
 * 不接受渲染以外的输入，也不从模型文字、错误消息、原始参数中取任何字词。
 * 回包永远只有一个 text 内容块：
 * - 合法的 V 成功报告按固定中文模板逐项列出业务类别、旧/拟行号与后续章序；
 * - 已知的七种两键失败各用一条不同的固定短句；
 * - 其余任何坏值（结构、枚举、行号、条数、状态矛盾、未折叠的同一行
 *   unique_again、reviewOrders 并集不符、额外字段、symbol、访问器、异常
 *   getter、稀疏数组或数组附键等）一律只回固定“无法确认、未写入”提示。
 *
 * 校验只读取自有数据属性描述符，不触发 getter；普通对象/空原型对象可接受，
 * 数组必须稠密且没有额外自有键。输入从不被修改，每次返回新的数组与块。
 * 渲染上只使用通过校验的数字、布尔、固定枚举与固定中文。
 */
import type { DshContentBlock } from './dsh-types.js';
/**
 * 把 V 的已投影成功报告或七类固定失败渲染成单个 text 块；其余坏值统一“无法确认”。
 * @param value 未知输入；只有精确形状的两键失败或十键成功报告会被当作可信结果。
 * @returns 非空、恰好一项的 DshContentBlock 数组；不抛异常、不改输入。
 */
export declare function renderRevisionReport(value: unknown): DshContentBlock[];
