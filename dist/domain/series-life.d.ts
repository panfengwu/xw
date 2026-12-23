/**
 * C1｜人物补史与离场经历：同一个入口，只读本人那一份。
 *
 * 本模块是同步纯函数：只读传入的地图、已演化历史、人物与注入的路线函数，不读盘、
 * 不联网、不缓存、不修改任何输入，也不替别人补经历。同一版线、截止日与人物输入
 * 若只是数组次序不同，输出的事件事实相同；输出为新对象，不暴露输入引用。
 *
 * 语义边界（与 C1-人物.md、共用契约.md 对齐）：
 * - 版线六项逐一精确一致，否为 scope；形状、缺项、乱型、非安全整数为 invalid；
 *   重复身份（地点、事实、细节 id、通知 id，以及细节与通知同号）为 conflict。
 *   数量或文本长度超限为 limit（见下方上限）。
 * - 出生含当日：截止日早于出生为 missing，不是空生活。任何驻留或细节早于出生、
 *   驻留起止倒置、不同地点驻留区间重叠（含未来段）为 conflict。驻地不在
 *   atlas.places 为 scope（过去与未来都核）。
 * - 驻留含首末日。同地重叠或首尾相接的驻留合并为一段连续覆盖；变更到另一地点
 *   时按合并后前一段的覆盖终点离开：查询 route 的 depart 为该终点、through 为
 *   下一段起点，要求 arrival 非 null 且 depart <= arrival <= through；不可达为
 *   conflict。同地相邻无需 route。只对下一段起点不晚于截止日的变更加以查询；
 *   未来段与其路线不提前参与今日判断。route 返回失败则传播其 code，抛错或返回
 *   乱型为 unavailable。
 * - 截止日处于空档或最后一段结束后 place 为 null，不默认停在原地；离场前的
 *   细节与已收通知仍保留。
 * - 非 witness 的 feeling/plan/belief/private 是本人有据的私下材料，不得携带
 *   fact 字段（带则 invalid）；不因后来出现新说法或行为而删改旧条目。
 * - witness 须带非空 fact；事实不存在为 missing；当日不符、非连续原文片段、
 *   本人当日不在 fact.place（含尚未出生、空档、已离场）为 conflict。输出只给
 *   detail.text 原文片段。
 * - told 只由 holder 明确为本人、received 非 null 且不晚于截止日的通知生成：
 *   fact 必须存在（否则 conflict），fact.at <= depart <= arrival <= received
 *   <= through，fragment 为 fact.text 连续子串，且 placeAt(received) === to；
 *   任一不满足为 conflict。未收、未来收、非本人的通知不追加、不预判。输出
 *   id=notice.id、at=received、kind='told'、text=notice.fragment，不补全原文，
 *   不按文本合并不同来源。detail 与 notice 同号（含未来或他人的通知）为 conflict。
 * - entries 合并全部今日细节与 told，按 (at, id) 升序（id 按 UTF-16 单元比较）。
 */
import type { Recall } from './series-contract.js';
/** 只读本人那一份：补旧日、核在场与路线、重核目击与实收，离场后保留既有经历。 */
export declare const recallLife: Recall;
