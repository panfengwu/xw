/**
 * P｜精确试改一处，只在内存（并行 12）。
 *
 * 唯一导出同步纯函数 proposeSingleEdit(input)。只接受普通或空原型对象的精确三键
 * {text, quote, replacement}：逐键读取自有可枚举数据描述符，不触发 getter；拒绝多余键、
 * symbol、访问器、显式 undefined、非普通对象等，失败一律只有 {ok:false, code} 两键。
 *
 * 口径：
 * - text 须为非空白、无孤立代理项的字符串，CRLF 与单 CR 规范为 LF 后最多 1,000,000 个
 *   JS UTF-16 单元；quote 原始长度 1–600、非空白、无首尾空白；replacement 原始长度
 *   0–2000，不裁边、可为空串或纯空白。quote/replacement 内部只允许 tab、LF、CRLF、CR，
 *   拒其他 Cc、U+2028、U+2029 与孤立代理项。三者的 CRLF/单 CR 都规范为 LF，不做 Unicode 归一。
 * - 唯一位置只用旧 locatePreviewBasis 判定（重叠起点计入）：missing/multiple 原样返回，
 *   不选第一处、不按行号猜、不做语义搜索。
 * - 唯一命中后用 slice 拼接：只把该处原字换成 replacement 的 LF 规范内容，不把 `$&`、`$1`
 *   等当替换指令；editLine 是替换前起点行号。结果为空或仅空白、拟稿超过 1,000,000 单元即失败。
 * - 不改输入、不缓存、不共享可变结果；成功精确 {ok:true, proposedText, editLine}。
 */
/** 失败码：输入非法、正文/拟稿超限、查无原句、原句不唯一。 */
type EditFailureCode = 'invalid' | 'limit' | 'missing' | 'multiple';
/** 成功给出可回查的拟稿与替换前起点行号；失败只有 ok/code 两键。 */
type EditResult = {
    readonly ok: true;
    readonly proposedText: string;
    readonly editLine: number;
} | {
    readonly ok: false;
    readonly code: EditFailureCode;
};
/**
 * 在内存里精确试改唯一一处原句。
 * @param input 未知输入；须为普通或空原型对象，恰有 text、quote、replacement 三个可枚举自有数据字段。
 * @returns 成功 {ok:true, proposedText, editLine}；失败 {ok:false, code}。同步、不抛异常、不改输入。
 */
export declare function proposeSingleEdit(input: unknown): EditResult;
export {};
