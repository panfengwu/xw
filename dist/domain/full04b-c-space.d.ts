/**
 * 全线 04B｜C 线：局部空间（spot→spot）到完整有向见闻矩阵（人→人）。
 *
 * 输入形状（主控锁定）：
 *   { spots: string[] (1..16), at: Record<person, spot>, views: [{from,to,sight,hearing}], moves?: [{from,to,open}] }
 * - views 的 from/to 是 spot 名（不是人名）；同一 (from,to) 只能一条。
 * - 未在 views 列出的方向一律默认 {sight:false, hearing:'none'}：不因“同场/同处一室”共享见闻。
 * - 矩阵按 people 顺序的 from 外层、to 内层，包含除自己外的全部有序人对（与 entry-scene 的 reach 行集一致）；
 *   from===to 的自环行不出现。views 允许 from===to（同一 spot 内的人互相可见/可闻），未列则默认无见闻。
 * - positions 只列本场 people 的 spot（at 里多列的人仅校验、不输出）。
 * - moves 只影响 full04bCanMove，不影响见闻矩阵：一条通路须直接列出且 open:true 才可通行；
 *   from===to 视作原地不动；未列通路默认不通；open:false 或只有绕行路线都不算可达（不可绕过 open:false 通路）。
 * - 上限：spots ≤16、at ≤64 人、views ≤256 行、moves ≤256 行、名字 ≤80 单元。
 * - 纯同步、不读盘、不联网、不改入参；失败只给机器码与中文短说明。
 */
import type { Full04bReachRow, Full04bResult, Full04bSpaceSnapshot } from './full04b-core-contract.js';
export declare const FULL04B_C_SPACE_LIMITS: {
    readonly spots: 16;
    readonly at: 64;
    readonly views: 256;
    readonly moves: 256;
};
export type Full04bCSpaceHearing = 'none' | 'partial' | 'clear';
export interface Full04bCSpaceCell {
    readonly from: string;
    readonly to: string;
    readonly sight: boolean;
    readonly hearing: Full04bCSpaceHearing;
}
export interface Full04bCSpaceMove {
    readonly from: string;
    readonly to: string;
    readonly open: boolean;
}
export interface Full04bCSpaceModel {
    readonly spots: readonly string[];
    readonly at: ReadonlyMap<string, string>;
    readonly views: ReadonlyMap<string, Full04bCSpaceCell>;
    readonly moves: readonly Full04bCSpaceMove[];
}
export interface Full04bCSpaceProjection {
    readonly space: Full04bSpaceSnapshot;
    readonly reach: readonly Full04bReachRow[];
    readonly positions: Readonly<Record<string, string>>;
}
/** 供 application 层组合使用：一次校验，同时得到 reach 与 positions。 */
export declare function full04bProjectSpace(space: unknown, people: readonly string[]): Full04bResult<Full04bCSpaceProjection>;
/** 完整有向人→人见闻矩阵：按 people 顺序的 from 外层、to 内层，不含自环。 */
export declare function full04bReachFromSpace(space: unknown, people: readonly string[]): Full04bResult<readonly Full04bReachRow[]>;
/**
 * 单一通路开关：同一 spot 视作原地可达；其余必须直接列出 from→to 且 open:true。
 * 未列通路、open:false、以及只能经别处绕行的路线都返回 false；资料不合法时也 false。
 */
export declare function full04bCanMove(space: unknown, fromSpot: unknown, toSpot: unknown): boolean;
