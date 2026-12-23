/**
 * 全线 04B｜C 线：已有世界历史、地图、消息与局部空间的普通备料入口。
 *
 * `buildFull04bWorld({through, place, people, bookProtagonist?, world?, space?})` 只做三件事：
 *  1. 校验并把 `world` 的每项（可带只供主控核源的 `quote`）剥成既有 `Atlas` / `PastInput`，
 *     真实调用 `evolveHistory`（注入真实 `findRoute`），绝不复制历史/路线逻辑、不按日穷举；
 *  2. 按同一 `through` 输出 `localFacts`（已发生、本场 place、at<=through，按 history 顺序）、
 *     `allFacts`（审计）、`balances`、`notices`（arrival/received 原样来自 history）；
 *     收到确收的收件片段才进 `receivedBy[holder]`；给了 `stays` 时逐条核对确收人当日
 *     确实在 `to` 地（未覆盖/人在别处 → conflict），不给 `stays` 则只按 history 的抵达与确收；
 *  3. 可选 `space`：经 `full04bReachFromSpace` 得到完整有向人→人见闻矩阵与 positions；
 *     无 space → 两者 null，无 world → 空事实/空消息/空余额（仍合法，不猜资料）。
 *
 * 输入边界：顶层键只允许 through、place、people、bookProtagonist（主控调用时随带，C 只接收不参与）、
 * world、space；world 对象只允许 places、roads、initial、rules、facts、notices、stays、quote；
 * 各数组元素只允许其既有字段 + 可选 quote；未知额外键一律 invalid。
 * 上限沿用 series-history / entry-scene：places≤1024、roads≤4096、initial 键≤1024、rules≤1000、
 * facts≤10000、notices≤5000、stays≤2000、people≤8；space 上限见 full04b-c-space。
 * 纯同步、不改入参、不写盘、不联网；失败只给机器码与中文短说明，不回显正文。
 */
import type { Full04bResult, Full04bWorldView } from '../domain/full04b-core-contract.js';
export { FULL04B_C_SPACE_LIMITS, full04bCanMove, full04bProjectSpace, full04bReachFromSpace, } from '../domain/full04b-c-space.js';
/** 本线对外上限（测试与主控可直接引用）。 */
export declare const FULL04B_C_LIMITS: {
    readonly label: 512;
    readonly text: 4000;
    readonly places: 1024;
    readonly roads: 4096;
    readonly initialKeys: 1024;
    readonly rules: 1000;
    readonly facts: 10000;
    readonly notices: 5000;
    readonly stays: 2000;
    readonly spots: 16;
    readonly at: 64;
    readonly views: 256;
    readonly moves: 256;
    readonly name: 80;
    readonly place: 200;
    readonly quote: 4000;
    readonly people: 8;
};
/**
 * C 线唯一备料入口：同一截止下的世界历史/地图/消息/局部空间投影。
 * 失败只返回机器码与中文短说明，不回显正文、路径或隐私。
 */
export declare function buildFull04bWorld(input: unknown, use?: 'history' | 'scene'): Full04bResult<Full04bWorldView>;
