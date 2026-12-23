const EDITION_FIELDS = ['workspace', 'book', 'line', 'version', 'world', 'anchors'];
/** 保护上限：至少支持 100 个地点、200 条有向路；超出返回 limit。 */
const MAX_PLACES = 512;
const MAX_ROADS = 2048;
function failed(code) {
    return { ok: false, code };
}
function unreachable() {
    return { ok: true, value: { arrival: null, legs: [] } };
}
function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
/** 版线六项：非空字符串，且无首尾空白。 */
function isBoundedText(value) {
    return typeof value === 'string' && value.length > 0 && value.trim() === value;
}
function isEdition(value) {
    if (!isRecord(value))
        return false;
    for (const field of EDITION_FIELDS) {
        if (!isBoundedText(value[field]))
            return false;
    }
    return true;
}
function sameEdition(left, right) {
    for (const field of EDITION_FIELDS) {
        if (left[field] !== right[field])
            return false;
    }
    return true;
}
/**
 * 在 at 时刻位于某条路起点的最早可用行程。
 * 不可用（整个窗口容不下 days，或相加会超出安全整数）时返回 -1。
 * 因 days 为正且 close 为安全整数，`days <= close - leave` 保证
 * `leave + days <= close <= MAX_SAFE_INTEGER`，加法始终安全。
 */
function cross(edge, at) {
    const leave = at > edge.open ? at : edge.open;
    if (edge.days > edge.close - leave)
        return -1;
    return leave + edge.days;
}
export const findRoute = (atlas, query) => {
    const rawAtlas = atlas;
    const rawQuery = query;
    if (!isRecord(rawAtlas) || !isRecord(rawQuery))
        return failed('invalid');
    // 版线先验形状（invalid），再验六项精确一致（scope）。
    const atlasEdition = rawAtlas['edition'];
    const queryEdition = rawQuery['edition'];
    if (!isEdition(atlasEdition) || !isEdition(queryEdition))
        return failed('invalid');
    if (!sameEdition(atlasEdition, queryEdition))
        return failed('scope');
    const rawPlaces = rawAtlas['places'];
    if (!Array.isArray(rawPlaces) || rawPlaces.length === 0)
        return failed('invalid');
    if (rawPlaces.length > MAX_PLACES)
        return failed('limit');
    const placeIndex = new Map();
    for (const item of rawPlaces) {
        const place = item;
        if (typeof place !== 'string' || place.length === 0)
            return failed('invalid');
        if (placeIndex.has(place))
            return failed('invalid');
        placeIndex.set(place, placeIndex.size);
    }
    const rawFrom = rawQuery['from'];
    const rawTo = rawQuery['to'];
    if (typeof rawFrom !== 'string' || typeof rawTo !== 'string')
        return failed('invalid');
    const source = placeIndex.get(rawFrom);
    const target = placeIndex.get(rawTo);
    if (source === undefined || target === undefined)
        return failed('invalid');
    const depart = rawQuery['depart'];
    const through = rawQuery['through'];
    if (typeof depart !== 'number' || !Number.isSafeInteger(depart) || depart < 0)
        return failed('invalid');
    if (typeof through !== 'number' || !Number.isSafeInteger(through) || through < 0)
        return failed('invalid');
    const rawRoads = rawAtlas['roads'];
    if (!Array.isArray(rawRoads))
        return failed('invalid');
    if (rawRoads.length > MAX_ROADS)
        return failed('limit');
    const roadIds = new Set();
    const rows = [];
    for (const item of rawRoads) {
        if (!isRecord(item))
            return failed('invalid');
        const id = item['id'];
        if (typeof id !== 'string' || id.length === 0 || roadIds.has(id))
            return failed('invalid');
        const from = item['from'];
        const to = item['to'];
        if (typeof from !== 'string' || typeof to !== 'string')
            return failed('invalid');
        const fromIndex = placeIndex.get(from);
        const toIndex = placeIndex.get(to);
        if (fromIndex === undefined || toIndex === undefined)
            return failed('invalid');
        const days = item['days'];
        const open = item['open'];
        const close = item['close'];
        if (typeof days !== 'number' || !Number.isSafeInteger(days) || days <= 0)
            return failed('invalid');
        if (typeof open !== 'number' || !Number.isSafeInteger(open) || open < 0)
            return failed('invalid');
        if (typeof close !== 'number' || !Number.isSafeInteger(close) || close < 0 || open > close) {
            return failed('invalid');
        }
        roadIds.add(id);
        rows.push({ id, from: fromIndex, to: toIndex, days, open, close });
    }
    // 全部形状与范围通过后，才开始处理业务上的边界（同地、截止、可达性）。
    if (source === target) {
        return { ok: true, value: { arrival: depart <= through ? depart : null, legs: [] } };
    }
    if (depart > through)
        return unreachable();
    // 不排序调用方的数组：只排序自己刚建的行；每个节点按路 ID 升序相邻。
    const sortedRoads = rows
        .slice()
        .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
    const placeCount = placeIndex.size;
    const adjacency = Array.from({ length: placeCount }, () => []);
    for (const row of sortedRoads) {
        adjacency[row.from].push({
            id: row.id,
            to: row.to,
            days: row.days,
            open: row.open,
            close: row.close,
        });
    }
    // 第 1 阶段：earliest[k][v] = 至多 k 条腿从起点到 v 的最早抵达；-1 表示到不了。
    const earliest = [];
    let step = new Array(placeCount).fill(-1);
    step[source] = depart;
    earliest.push(step);
    for (let count = 1; count <= placeCount - 1; count += 1) {
        const next = step.slice();
        for (let node = 0; node < placeCount; node += 1) {
            const at = step[node];
            if (at < 0)
                continue;
            for (const edge of adjacency[node]) {
                const arrive = cross(edge, at);
                if (arrive < 0)
                    continue;
                const previous = next[edge.to];
                if (previous < 0 || arrive < previous)
                    next[edge.to] = arrive;
            }
        }
        earliest.push(next);
        step = next;
    }
    const arrival = step[target];
    if (arrival < 0 || arrival > through)
        return unreachable();
    let legsNeeded = -1;
    for (let count = 0; count < earliest.length; count += 1) {
        if (earliest[count][target] === arrival) {
            legsNeeded = count;
            break;
        }
    }
    if (legsNeeded < 1)
        return unreachable();
    // 第 2 阶段：latest[r][u] = 从 u 在时刻 t 出发、恰用 r 条腿还能在 arrival
    // 前抵达终点的最大 t（-1 表示这种剩余腿数做不到）。它把“等候后同日到达”
    // 与“同腿数下的字典序”一起纳入可行性，而不是只记每一节点最早到的一条路。
    const latest = [];
    let back = new Array(placeCount).fill(-1);
    back[target] = arrival;
    latest.push(back);
    for (let count = 1; count <= legsNeeded; count += 1) {
        const after = latest[count - 1];
        const cur = new Array(placeCount).fill(-1);
        for (let node = 0; node < placeCount; node += 1) {
            let last = -1;
            for (const edge of adjacency[node]) {
                const tail = after[edge.to];
                if (tail < 0)
                    continue;
                const byWindow = edge.close - edge.days;
                const byTail = tail - edge.days;
                const leave = byWindow < byTail ? byWindow : byTail;
                if (leave < edge.open)
                    continue;
                if (leave > last)
                    last = leave;
            }
            cur[node] = last;
        }
        latest.push(cur);
        back = cur;
    }
    // 第 3 阶段：逐腿取路 ID 最小的可行边；可行性 = 仍能在剩余腿数内按期到达。
    const legs = [];
    let node = source;
    let at = depart;
    for (let remaining = legsNeeded; remaining >= 1; remaining -= 1) {
        const after = latest[remaining - 1];
        let chosen;
        for (const edge of adjacency[node]) {
            const leave = at > edge.open ? at : edge.open;
            if (edge.days > edge.close - leave)
                continue;
            const arrive = leave + edge.days;
            const limit = after[edge.to];
            if (limit < 0 || arrive > limit)
                continue;
            chosen = { edge, leave, arrive };
            break;
        }
        if (chosen === undefined)
            return unreachable();
        legs.push({ road: chosen.edge.id, leave: chosen.leave, arrive: chosen.arrive });
        node = chosen.edge.to;
        at = chosen.arrive;
    }
    if (node !== target)
        return unreachable();
    return { ok: true, value: { arrival: at, legs } };
};
