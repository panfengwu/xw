/**
 * F02 C｜人物接戏：独立应对、合法转送与可核继承。
 *
 * 纯应用层：不读文件、不联网、不构造宿主，只经注入的 ActorRuntimePort 与既有
 * dispatchBeat/nextRequests 派发。默认两拍；仅显式授权的 entry 可在原调用预算内按需三拍。
 * next 只把本拍已选本人外显按 Forward 合法转给实际接收者；carryFor 从本场真实、
 * 已核的来路中，在当前冻结正文里逐人、唯一定位可保留片段。
 *
 * 公开给主笔的只有 VisibleRow 的公开字段与 retainable refs；privateNote、basis、
 * 完整 packet、prompt、life 原文与内部编号都不随结果回传。
 */
import type { OpenBeat } from './continuity-contract.js';
export declare const ENTRY_RELAY_BEATS = 3;
export declare const entryCallLimit: (people: number) => number;
export declare const openBeat: OpenBeat;
