/**
 * I｜曾有的打算与感受：只把本次来稿标出的线索对回正式章的位置。
 *
 * 本模块是同步纯函数：只读传入的请求与经 `parseProjectIndex` 解析的真实索引，
 * 不读盘、不联网、不缓存、不改输入、不抛异常，也不判断原句的含义、主语或归属
 * 是否真实。来稿的 `signals` 是调用者临时标出的 1–2 条线索，不是新的正式资料表；
 * 每类至多一条。这里只核显式 actor/branchId、章、章序与修订；原句只做
 * CRLF/CR → LF 的规范并原样回报，供 A 内部定位，不裁边，也不改写其他字符。
 *
 * 边界：
 * - 请求对象、信号项与其 basis 必须是普通/空原型对象，键集精确且都是可枚举的
 *   自有数据属性；校验只读属性描述符，绝不触发 getter；`signals` 数组必须稠密、
 *   无附键。已解析的 `index` 不要求按业务键封闭，只要求 branches/chapters 可读，
 *   数组里的无关杂项容错跳过。
 * - 支线或截止章不存在、signal 自报的本人/支线不符、依据章越过截止是 scope；
 *   依据章不存在、实际属于别支或修订不符是 stale；其余格式错一律 invalid。
 *   多错只整份拒绝，不返回部分材料，也不回显人名、原句、路径或诊断。
 * - 成功只给 `{ok:true, signals:[{kind, order, quote}]}`，保持输入顺序，order 取
 *   对应正式章的章序；quote 是 LF 规范化后的原字，只交 A 内部使用。
 */
/** 线索类别：曾有的打算、曾有的感受。 */
export type ReturnSignalKind = 'intention' | 'feeling';
/** 一条线索的定位结果；quote 是 LF 规范化后的原字，仅供 A 内部定位。 */
export interface ReturnSignalHit {
    readonly kind: ReturnSignalKind;
    readonly order: number;
    readonly quote: string;
}
/** 全部线索都在请求支线与截止内找到对应正式章。 */
export interface ReturnSignalsSuccess {
    readonly ok: true;
    readonly signals: readonly ReturnSignalHit[];
}
/** 失败只给 code：格式错 invalid，越界/非本人 scope，依据陈旧或矛盾 stale。 */
export interface ReturnSignalsFailure {
    readonly ok: false;
    readonly code: 'invalid' | 'scope' | 'stale';
}
export type ReturnSignalsResult = ReturnSignalsSuccess | ReturnSignalsFailure;
/**
 * 定位本次来稿标出的打算与感受：只核显式本人/支线、截止章、依据章与修订，并按
 * 输入顺序回传每条的类别、对应正式章序与 LF 规范化后的原字。
 * @param input 请求对象 `{index,branchId,throughOrder,actor,signals}`。
 * @returns 成功 `{ok:true,signals}`；失败只有 `{ok:false,code}`。不修改输入，不抛异常。
 */
export declare function locateReturnSignals(input: unknown): ReturnSignalsResult;
