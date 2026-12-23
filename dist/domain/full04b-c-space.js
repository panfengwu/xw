import { FULL04B_C_BASE_LIMITS, defineCOwn, full04bCFailure, readCFields, readCOpenRecord, readCPeople, rejectFull04bC, requireCleanName, } from './full04b-c-shared.js';
export const FULL04B_C_SPACE_LIMITS = {
    spots: 16,
    at: 64,
    views: 256,
    moves: 256,
};
function pairKey(from, to) {
    return JSON.stringify([from, to]);
}
function requireSpot(value, spotSet, what) {
    if (typeof value !== 'string' || !spotSet.has(value)) {
        rejectFull04bC('invalid', `${what}必须是 spots 中列出的地点`);
    }
    return value;
}
function requireHearing(value, what) {
    if (value === 'none' || value === 'partial' || value === 'clear')
        return value;
    rejectFull04bC('invalid', `${what}只能是 none、partial 或 clear`);
}
function parseSpace(space) {
    const fields = readCFields(space, ['spots', 'at', 'views'], ['moves']);
    if (fields === undefined) {
        rejectFull04bC('invalid', 'space 必须只含 spots、at、views 与可选 moves');
    }
    const rawSpotsValue = fields.get('spots');
    if (!Array.isArray(rawSpotsValue))
        rejectFull04bC('invalid', 'spots 必须是地点名数组');
    const rawSpots = rawSpotsValue;
    if (rawSpots.length === 0)
        rejectFull04bC('invalid', 'spots 至少需要一个地点');
    if (rawSpots.length > FULL04B_C_SPACE_LIMITS.spots) {
        rejectFull04bC('limit', `spots 最多 ${FULL04B_C_SPACE_LIMITS.spots} 个地点`);
    }
    const spots = [];
    const spotSet = new Set();
    for (let index = 0; index < rawSpots.length; index += 1) {
        const spot = requireCleanName(rawSpots[index], `spots 第 ${index + 1} 项`, FULL04B_C_BASE_LIMITS.name);
        if (spotSet.has(spot))
            rejectFull04bC('conflict', `spots 第 ${index + 1} 项与前面重复`);
        spotSet.add(spot);
        spots.push(spot);
    }
    const atEntries = readCOpenRecord(fields.get('at'), FULL04B_C_SPACE_LIMITS.at, 'at');
    const at = new Map();
    let atIndex = 0;
    for (const [rawPerson, rawSpot] of atEntries) {
        atIndex += 1;
        const person = requireCleanName(rawPerson, `at 第 ${atIndex} 个键`, FULL04B_C_BASE_LIMITS.name);
        const spot = requireSpot(rawSpot, spotSet, `at 第 ${atIndex} 个位置`);
        at.set(person, spot);
    }
    const rawViewsValue = fields.get('views');
    if (!Array.isArray(rawViewsValue))
        rejectFull04bC('invalid', 'views 必须是数组');
    const rawViews = rawViewsValue;
    if (rawViews.length > FULL04B_C_SPACE_LIMITS.views) {
        rejectFull04bC('limit', `views 最多 ${FULL04B_C_SPACE_LIMITS.views} 行`);
    }
    const views = new Map();
    for (let index = 0; index < rawViews.length; index += 1) {
        const what = `views 第 ${index + 1} 项`;
        const item = readCFields(rawViews[index], ['from', 'to', 'sight', 'hearing']);
        if (item === undefined)
            rejectFull04bC('invalid', `${what}必须只含 from、to、sight、hearing`);
        const from = requireSpot(item.get('from'), spotSet, `${what}的 from`);
        const to = requireSpot(item.get('to'), spotSet, `${what}的 to`);
        const sight = item.get('sight');
        if (typeof sight !== 'boolean')
            rejectFull04bC('invalid', `${what}的 sight 必须是布尔值`);
        const hearing = requireHearing(item.get('hearing'), `${what}的 hearing`);
        const key = pairKey(from, to);
        if (views.has(key))
            rejectFull04bC('conflict', `${what}与前面已列的方向重复`);
        views.set(key, { from, to, sight, hearing });
    }
    const moves = [];
    const rawMovesValue = fields.get('moves');
    if (rawMovesValue !== undefined) {
        if (!Array.isArray(rawMovesValue))
            rejectFull04bC('invalid', 'moves 必须是数组');
        const rawMoves = rawMovesValue;
        if (rawMoves.length > FULL04B_C_SPACE_LIMITS.moves) {
            rejectFull04bC('limit', `moves 最多 ${FULL04B_C_SPACE_LIMITS.moves} 行`);
        }
        const seenMoves = new Set();
        for (let index = 0; index < rawMoves.length; index += 1) {
            const what = `moves 第 ${index + 1} 项`;
            const item = readCFields(rawMoves[index], ['from', 'to', 'open']);
            if (item === undefined)
                rejectFull04bC('invalid', `${what}必须只含 from、to、open`);
            const from = requireSpot(item.get('from'), spotSet, `${what}的 from`);
            const to = requireSpot(item.get('to'), spotSet, `${what}的 to`);
            const open = item.get('open');
            if (typeof open !== 'boolean')
                rejectFull04bC('invalid', `${what}的 open 必须是布尔值`);
            const key = pairKey(from, to);
            if (seenMoves.has(key))
                rejectFull04bC('conflict', `${what}与前面已列的通路重复`);
            seenMoves.add(key);
            moves.push({ from, to, open });
        }
    }
    return { spots, at, views, moves };
}
/** 供 application 层组合使用：一次校验，同时得到 reach 与 positions。 */
export function full04bProjectSpace(space, people) {
    try {
        const names = readCPeople(people);
        const model = parseSpace(space);
        const positions = {};
        for (let index = 0; index < names.length; index += 1) {
            const name = names[index];
            if (name === undefined)
                continue;
            const spot = model.at.get(name);
            if (spot === undefined)
                rejectFull04bC('invalid', `people 第 ${index + 1} 位不在 at 中`);
            defineCOwn(positions, name, spot);
        }
        const rows = [];
        for (const from of names) {
            for (const to of names) {
                if (from === to)
                    continue;
                const fromSpot = model.at.get(from);
                const toSpot = model.at.get(to);
                if (fromSpot === undefined || toSpot === undefined)
                    rejectFull04bC('invalid', '本场人物不在 at 中');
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
    }
    catch (error) {
        return full04bCFailure(error, '局部空间资料无法读取');
    }
}
/** 完整有向人→人见闻矩阵：按 people 顺序的 from 外层、to 内层，不含自环。 */
export function full04bReachFromSpace(space, people) {
    const projected = full04bProjectSpace(space, people);
    if (!projected.ok)
        return projected;
    return { ok: true, value: projected.value.reach };
}
/**
 * 单一通路开关：同一 spot 视作原地可达；其余必须直接列出 from→to 且 open:true。
 * 未列通路、open:false、以及只能经别处绕行的路线都返回 false；资料不合法时也 false。
 */
export function full04bCanMove(space, fromSpot, toSpot) {
    try {
        const model = parseSpace(space);
        if (typeof fromSpot !== 'string' || typeof toSpot !== 'string')
            return false;
        const modelSpots = new Set(model.spots);
        if (!modelSpots.has(fromSpot) || !modelSpots.has(toSpot))
            return false;
        if (fromSpot === toSpot)
            return true;
        for (const move of model.moves) {
            if (move.from === fromSpot && move.to === toSpot)
                return move.open;
        }
        return false;
    }
    catch {
        return false;
    }
}
