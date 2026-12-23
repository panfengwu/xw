/**
 * 同书契约 1｜E：主笔合流。
 *
 * `composeScene` 是普通写作将来接入的唯一入口：先经 A1b 的 `readSelected` 读当前选定版，
 * 再以选定版六元组与同一时间截止约束地图、过去、作者与场景，真实调用
 * D2 `evolveHistory`（注入 D1 `findRoute`）、C1 `recallLife`（按本场人分别调用）、
 * B1 `nextRequests`，最后复核书位与代次未漂移才交付材料。
 *
 * 返回的 `writer` / `reader` / `requests` 三份用途分开：主笔、读者披露对照、各人独立请求。
 * 真实演员调用不在本函数内；`requests` 只是内部交付封套，不得整份序列化给任一方。
 */
import type { Compose } from '../domain/series-contract.js';
export declare const composeScene: Compose;
