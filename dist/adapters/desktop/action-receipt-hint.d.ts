/**
 * 0.2.45｜写手侧动作交接短段（E 线，纯渲染）。
 *
 * 只接收本次 `writing_actor_stage` 成功回包的完整响应对象（不是 args），把组合层核过的
 * `actionReceipt` 渲染成固定短段；不 import 任何项目模块，不读文件、DOM、缓存、环境、
 * 时间或随机数，不修改入参，无副作用。
 *
 * 只做渲染，不重建上一拍选择：不回读 rows/scene/evidence 等旧字段，也不从下一拍候选倒推。
 * 旧回包、缺键、额外夹带字段、类型/数值/枚举/越界/重复/顺序异常一律只返回 `undefined`
 * （省略新增部分），不改旧显示、绝不抛异常。输出只有固定文案、已校验的安全整数与 # 序号，
 * 不回显人物名、动作原文、私念、未决内容、原始字段值、账户、路径或候选 ID。
 */
/**
 * 把本次 `writing_actor_stage` 成功回包里的动作交接回执渲染成固定短段。
 *
 * 固定文案（行间 `\n`，无尾换行）：标题、拍次与未决数、每个动作一行 `选用#N`、末行边界。
 * 所有 # 取原数组下标 + 1；拍号与未决数取原值。只核对试演收件，不证明动作完成或人物感受。
 *
 * @param value 本次工具调用的完整响应对象（不是 args，不是 actionReceipt 本身）。
 * @returns 渲染后的固定短段；任何不满足契约或异常的情况返回 `undefined`，绝不抛异常。
 */
export declare function renderActionReceipt(value: unknown): string | undefined;
