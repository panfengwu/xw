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
import {
  FULL04B_C_BASE_LIMITS,
  defineCOwn,
  full04bCFailure,
  readCFields,
  readCOpenRecord,
  readCPeople,
  rejectFull04bC,
  requireCleanName,
} from './full04b-c-shared.js';

export const FULL04B_C_SPACE_LIMITS = {
  spots: 16,
  at: 64,
  views: 256,
  moves: 256,
} as const;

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

function pairKey(from: string, to: string): string {
  return JSON.stringify([from, to]);
}

function requireSpot(value: unknown, spotSet: ReadonlySet<string>, what: string): string {
  if (typeof value !== 'string' || !spotSet.has(value)) {
    rejectFull04bC('invalid', `${what}必须是 spots 中列出的地点`);
  }
  return value;
}

function requireHearing(value: unknown, what: string): Full04bCSpaceHearing {
  if (value === 'none' || value === 'partial' || value === 'clear') return value;
  rejectFull04bC('invalid', `${what}只能是 none、partial 或 clear`);
}

function parseSpace(space: unknown): Full04bCSpaceModel {
  const fields = readCFields(space, ['spots', 'at', 'views'], ['moves']);
  if (fields === undefined) {
    rejectFull04bC('invalid', 'space 必须只含 spots、at、views 与可选 moves');
  }

  const rawSpotsValue = fields.get('spots');
  if (!Array.isArray(rawSpotsValue)) rejectFull04bC('invalid', 'spots 必须是地点名数组');
  const rawSpots: readonly unknown[] = rawSpotsValue;
  if (rawSpots.length === 0) rejectFull04bC('invalid', 'spots 至少需要一个地点');
  if (rawSpots.length > FULL04B_C_SPACE_LIMITS.spots) {
    rejectFull04bC('limit', `spots 最多 ${FULL04B_C_SPACE_LIMITS.spots} 个地点`);
  }
  const spots: string[] = [];
  const spotSet = new Set<string>();
  for (let index = 0; index < rawSpots.length; index += 1) {
    const spot = requireCleanName(rawSpots[index], `spots 第 ${index + 1} 项`, FULL04B_C_BASE_LIMITS.name);
    if (spotSet.has(spot)) rejectFull04bC('conflict', `spots 第 ${index + 1} 项与前面重复`);
    spotSet.add(spot);
    spots.push(spot);
  }

  const atEntries = readCOpenRecord(fields.get('at'), FULL04B_C_SPACE_LIMITS.at, 'at');
  const at = new Map<string, string>();
  let atIndex = 0;
  for (const [rawPerson, rawSpot] of atEntries) {
    atIndex += 1;
    const person = requireCleanName(rawPerson, `at 第 ${atIndex} 个键`, FULL04B_C_BASE_LIMITS.name);
    const spot = requireSpot(rawSpot, spotSet, `at 第 ${atIndex} 个位置`);
    at.set(person, spot);
  }

  const rawViewsValue = fields.get('views');
  if (!Array.isArray(rawViewsValue)) rejectFull04bC('invalid', 'views 必须是数组');
  const rawViews: readonly unknown[] = rawViewsValue;
  if (rawViews.length > FULL04B_C_SPACE_LIMITS.views) {
    rejectFull04bC('limit', `views 最多 ${FULL04B_C_SPACE_LIMITS.views} 行`);
  }
  const views = new Map<string, Full04bCSpaceCell>();
  for (let index = 0; index < rawViews.length; index += 1) {
    const what = `views 第 ${index + 1} 项`;
    const item = readCFields(rawViews[index], ['from', 'to', 'sight', 'hearing']);
    if (item === undefined) rejectFull04bC('invalid', `${what}必须只含 from、to、sight、hearing`);
    const from = requireSpot(item.get('from'), spotSet, `${what}的 from`);
    const to = requireSpot(item.get('to'), spotSet, `${what}的 to`);
    const sight = item.get('sight');
    if (typeof sight !== 'boolean') rejectFull04bC('invalid', `${what}的 sight 必须是布尔值`);
    const hearing = requireHearing(item.get('hearing'), `${what}的 hearing`);
    const key = pairKey(from, to);
    if (views.has(key)) rejectFull04bC('conflict', `${what}与前面已列的方向重复`);
    views.set(key, { from, to, sight, hearing });
  }

  const moves: Full04bCSpaceMove[] = [];
  const rawMovesValue = fields.get('moves');
  if (rawMovesValue !== undefined) {
    if (!Array.isArray(rawMovesValue)) rejectFull04bC('invalid', 'moves 必须是数组');
    const rawMoves: readonly unknown[] = rawMovesValue;
    if (rawMoves.length > FULL04B_C_SPACE_LIMITS.moves) {
      rejectFull04bC('limit', `moves 最多 ${FULL04B_C_SPACE_LIMITS.moves} 行`);
    }
    const seenMoves = new Set<string>();
    for (let index = 0; index < rawMoves.length; index += 1) {
      const what = `moves 第 ${index + 1} 项`;
      const item = readCFields(rawMoves[index], ['from', 'to', 'open']);
      if (item === undefined) rejectFull04bC('invalid', `${what}必须只含 from、to、open`);
      const from = requireSpot(item.get('from'), spotSet, `${what}的 from`);
      const to = requireSpot(item.get('to'), spotSet, `${what}的 to`);
      const open = item.get('open');
      if (typeof open !== 'boolean') rejectFull04bC('invalid', `${what}的 open 必须是布尔值`);
      const key = pairKey(from, to);
      if (seenMoves.has(key)) rejectFull04bC('conflict', `${what}与前面已列的通路重复`);
      seenMoves.add(key);
      moves.push({ from, to, open });
    }
  }

  return { spots, at, views, moves };
}

/** 供 application 层组合使用：一次校验，同时得到 reach 与 positions。 */
export function full04bProjectSpace(
  space: unknown,
  people: readonly string[],
): Full04bResult<Full04bCSpaceProjection> {
  try {
    const names = readCPeople(people);
    const model = parseSpace(space);
    const positions: Record<string, string> = {};
    for (let index = 0; index < names.length; index += 1) {
      const name = names[index];
      if (name === undefined) continue;
      const spot = model.at.get(name);
      if (spot === undefined) rejectFull04bC('invalid', `people 第 ${index + 1} 位不在 at 中`);
      defineCOwn(positions, name, spot);
    }
    const rows: Full04bReachRow[] = [];
    for (const from of names) {
      for (const to of names) {
        if (from === to) continue;
        const fromSpot = model.at.get(from);
        const toSpot = model.at.get(to);
        if (fromSpot === undefined || toSpot === undefined) rejectFull04bC('invalid', '本场人物不在 at 中');
        const cell = model.views.get(pairKey(fromSpot, toSpot));
        rows.push({
          from,
          to,
          sight: cell === undefined ? false : cell.sight,
          hearing: cell === undefined ? 'none' : cell.hearing,
        });
      }
    }
    const snapshot = { spots: model.spots, at: positions, views: [...model.views.values()], moves: model.moves };
    return { ok: true, value: { reach: rows, positions, space: snapshot } };
  } catch (error) {
    return full04bCFailure<Full04bCSpaceProjection>(error, '局部空间资料无法读取');
  }
}

/** 完整有向人→人见闻矩阵：按 people 顺序的 from 外层、to 内层，不含自环。 */
export function full04bReachFromSpace(
  space: unknown,
  people: readonly string[],
): Full04bResult<readonly Full04bReachRow[]> {
  const projected = full04bProjectSpace(space, people);
  if (!projected.ok) return projected;
  return { ok: true, value: projected.value.reach };
}

/**
 * 单一通路开关：同一 spot 视作原地可达；其余必须直接列出 from→to 且 open:true。
 * 未列通路、open:false、以及只能经别处绕行的路线都返回 false；资料不合法时也 false。
 */
export function full04bCanMove(space: unknown, fromSpot: unknown, toSpot: unknown): boolean {
  try {
    const model = parseSpace(space);
    if (typeof fromSpot !== 'string' || typeof toSpot !== 'string') return false;
    const modelSpots: ReadonlySet<string> = new Set(model.spots);
    if (!modelSpots.has(fromSpot) || !modelSpots.has(toSpot)) return false;
    if (fromSpot === toSpot) return true;
    for (const move of model.moves) {
      if (move.from === fromSpot && move.to === toSpot) return move.open;
    }
    return false;
  } catch {
    return false;
  }
}
