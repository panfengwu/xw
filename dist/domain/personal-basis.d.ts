/**
 * C｜按人核对旧话、往事、关系依据：哪项有同版原文位置，哪项不能直接用（只读、纯同步）。
 *
 * 本模块只做内部、主笔侧的只读核对，不写盘、不读会话、不发请求、不注册工具、不改正文、
 * 不选下一步；结果不送演员，也不进入知识、关系、沙盘或正式记录。每行独立判断：
 * - author、private 或 memory 不是 remembers：held，不检索；不能把未知当忘记，
 *   也不能从记得推成相信（belief 等可选字段不解读、不参与结论）。
 * - 其它行必须显式给出 fragment，且 fragment 是 basis.quote.trim() 内的逐字连续子串，
 *   否则 held；不从整句或全章捞取。片段只是上游声称，不能证明它没有别人的心事。
 * - 通过后按 basis.chapterId 只查该章：无章 unavailable；同章但修订不同 stale；
 *   再用 locatePreviewBasis 定位完整 quote：非唯一 missing/multiple，唯一 located。
 * - 仅 located 给原句唯一 {offset,line}，其余 point 为 null；located 只说明找到出处，
 *   不表示获准投给演员，也不证明人物知道、听见、记全、相信或事情真的发生。
 *
 * 输入与输出边界：
 * - 输入根须为普通对象，必含 expectedVersionId/versionId；两者都是上游给出的完整、不透明
 *   版本键（非空、首尾无空白、无控制字符，可为长串），逐字相同才继续；不同返回 version。
 * - chapters 至多 256 章、chapterId 唯一；items 至多 128 项；数组必须稠密。
 *   所有行先做结构检查，任一行（含 holder 不是 actor 的行）结构不合法都返回 invalid。
 * - 仅列 holder 精确等于 actor 的行，按原输入下标；无此人返回空 rows。
 *   不按姓名匹配全书、不按同字去重、不造情感倾向、不反向投递、不跨调用记忆、不改输入、不抛异常。
 * - 成功精确 {ok:true,rows:[{index,state,point}]}；失败只有 {ok:false,code}（version/invalid）。
 *   不回显人物名、原文、引句、私念、片段、章节/修订号、路径或异常；未规定额外字段不解读、不复制。
 * - 人物是否真的知道、是否听见、片段是否听全、是否另有来源，仍须上游/主笔另行证明；
 *   本轮不改变任何演员输入。
 */
/** 一行依据的核对结论；located 只表示完整引句在同版章节里有唯一字面位置，不代表获准投人。 */
export type PersonalBasisState = 'held' | 'unavailable' | 'stale' | 'missing' | 'multiple' | 'located';
/** 原句唯一命中位置：offset 为规范化 LF 正文中的 UTF-16 下标（0 起），line 为 LF 行号（1 起）。 */
export interface PersonalBasisPoint {
    readonly offset: number;
    readonly line: number;
}
/** 一条属于 actor 的候选依据行的核对结果；index 是该项在输入 items 中的原下标。 */
export interface PersonalBasisRow {
    readonly index: number;
    readonly state: PersonalBasisState;
    /** 仅 located 为原句唯一位置，其余一律 null。 */
    readonly point: PersonalBasisPoint | null;
}
/** 失败码：version 仅表示两个版本键都合法但逐字不同；其余结构问题一律 invalid。 */
export type PersonalBasisFailureCode = 'version' | 'invalid';
/** 失败结果：只有 ok 与 code 两个键，不带原因、路径或异常信息。 */
export interface PersonalBasisFailure {
    readonly ok: false;
    readonly code: PersonalBasisFailureCode;
}
/** 成功结果：只列 holder 精确等于 actor 的行，按原输入下标排列。 */
export interface PersonalBasisSuccess {
    readonly ok: true;
    readonly rows: readonly PersonalBasisRow[];
}
export type PersonalBasisResult = PersonalBasisSuccess | PersonalBasisFailure;
/**
 * 按人核对一批候选依据行是否有同版原文位置（只读、纯同步、不缓存、不改输入）。
 *
 * 结果只说明字面定位状态，不判断人物是否知道、听见、记全、相信或事情是否发生；
 * 也不判断证据方向、情感倾向或能否投给演员。成功行只含 index/state/point，失败只含 ok/code。
 *
 * @param input 普通对象：expectedVersionId/versionId、chapters、actor、items。
 * @returns 成功 `{ok:true,rows}`（仅 holder 精确等于 actor 的行，按原下标）；失败 `{ok:false,code}`。
 */
export declare function auditPersonalBasis(input: unknown): PersonalBasisResult;
