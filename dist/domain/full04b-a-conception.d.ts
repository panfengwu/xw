/**
 * 全线 04B A 线（作者原意、长篇方向与可变构思）的纯领域规则。
 *
 * 这里只回答一件事：把一组“构思更新”并进上一版构思快照，得到一版新的、纯新的快照。
 * 不读写文件、不派发演员、不触达宿主、不保存任何持久画像；会话内的存放与展示由调用方
 * （writing_scene_prep.conceive）负责。`previous === null` 表示本会话还没有构思。
 *
 * 五类作者/主笔分层（同一段内容不得同时落在两类）：
 *  - fixed       作者已定条件（主笔不得改）
 *  - delegated   作者委托主笔补足的空处（主笔可填）
 *  - reserved    作者保留未定（主笔不得替作者写定）
 *  - unrevealed  作者已定但暂不揭（仍属作者已定，不进演员材料）
 *  - tentative   主笔暂想（可改可撤，不是情节结论）
 *
 * direction 是主笔暂想或作者方向，同样不是必经情节或结论；origin 记来路（缺省 writer）。
 * 已定身份只有 protagonist 受硬保护：作者定下的主角（basis:'author'）不能被后来的
 * 方向/委托顶替，除非作者明确改定（authorChanged:true 且 basis:'author'）。
 *
 * 归一比较口径（判重 / reserved 包含判定）：NFKC → 小写 → 去掉全部空白、Unicode 标点与符号。
 * 条目在各字段内做显式 trim 与换行归一（CRLF→LF），不做其他改写；这属于本模块的明确规范，
 * 不是静默裁剪。标签里的长度均按 Unicode 码点计。
 */
import type { Full04bBasisClass, Full04bConceptionState, Full04bResult } from './full04b-core-contract.js';
/** 五类内容层的固定顺序（错误信息与遍历用）。 */
export declare const FULL04B_CONCEPTION_CLASSES: readonly Full04bBasisClass[];
export type Full04bConceptionClass = Full04bBasisClass;
/** 构思各字段的硬上限（码点/条数）。调用方展示与测试共用同一份数字。 */
export declare const FULL04B_CONCEPTION_LIMITS: {
    readonly premise: 4000;
    readonly directionText: 2000;
    readonly directionAside: 400;
    readonly focus: 200;
    readonly categoryItems: 64;
    readonly categoryItem: 400;
    readonly protagonistName: 80;
};
/** 顶层更新允许的键；其余一律 invalid（不回显键名，免得把敏感正文带进 message）。 */
export declare const FULL04B_CONCEPTION_UPDATE_KEYS: readonly ["intent", "premise", "fixed", "delegated", "reserved", "unrevealed", "tentative", "direction", "focus", "protagonist", "authorChanged"];
/**
 * “同一段内容”的比较键：NFKC 归一 → 小写 → 去掉全部空白、Unicode 标点与符号。
 * 例：“她，最后留不留在镇上？”与“她最后留不留在镇上”得到同一个键。
 */
export declare function full04bConceptionCompareKey(value: string): string;
/**
 * 把一条构思更新并进上一版构思快照（会话内可修订，不是永久画像）。
 *
 * update 只允许 FULL04B_CONCEPTION_UPDATE_KEYS 里的顶层键；不认识的键、错型、超限、
 * 五类重叠、保留未定被抢答、作者已定主角被覆盖 → 相应 invalid / limit / conflict，
 * message 只含字段名、序号与上限，不回显任何正文。成功必得纯新对象与纯新数组，
 * revision = previous.revision + 1（previous=null 时从 1 起）；不改入参。
 */
export declare function applyFull04bConception(previous: Full04bConceptionState | null, update: unknown): Full04bResult<Full04bConceptionState>;
/**
 * 当前构思离“可以进入本场备料/正文”还缺什么（只给主笔看的提醒，不是拦截）：
 * - intent === 'discuss'（只聊方向）不要求主角，也不要求本场名单；
 * - intent 为 'prose' 或 'scene' 时，protagonist 缺失 → ['protagonist']。
 * 本场 people / 地点 / 截止点不在这份构思状态里，由 prepare 另收，不在本函数范围。
 * 传入 null/undefined（尚未构思）按默认 discuss 处理，返回 []。
 */
export declare function full04bConceptionMissing(state: Full04bConceptionState | null | undefined): string[];
