/** 身份与地名的最长 UTF-16 单元数（含版线六项）。 */
const MAX_KEY = 200;
/** 细节正文、事实正文与通知片段各自的最长 UTF-16 单元数。 */
const MAX_TEXT = 4000;
/** 地图地点与有向路条数上限（至少容纳 100 个地点、200 条路）。 */
const MAX_PLACES = 1000;
const MAX_ROADS = 2000;
/** 单人驻留段、细节条数上限。 */
const MAX_STAYS = 2000;
const MAX_DETAILS = 2000;
/** 历史事实、通知条数与余额键数量上限（至少容纳 500 件事）。 */
const MAX_FACTS = 2000;
const MAX_NOTICES = 2000;
const MAX_BALANCES = 1000;
function fail(code) {
    return { ok: false, code };
}
function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function isList(value) {
    return Array.isArray(value);
}
function isDay(value) {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}
function isKind(value) {
    return value === 'feeling' || value === 'plan' || value === 'belief' || value === 'private' || value === 'witness';
}
function isCode(value) {
    return value === 'invalid' || value === 'scope' || value === 'stale' || value === 'conflict'
        || value === 'missing' || value === 'blocked' || value === 'declined' || value === 'unavailable' || value === 'limit';
}
function hasOwn(value, key) {
    return Object.prototype.hasOwnProperty.call(value, key);
}
/** 标识/地名：非空、无首尾空白、不超过上限；过长单独归入 limit。 */
function keyShape(value) {
    if (typeof value !== 'string' || value.length === 0 || value.trim() !== value)
        return 'invalid';
    return value.length > MAX_KEY ? 'limit' : 'ok';
}
/** 正文/片段：非空字符串；过长归入 limit，不裁边也不改写。 */
function textShape(value) {
    if (typeof value !== 'string' || value.length === 0)
        return 'invalid';
    return value.length > MAX_TEXT ? 'limit' : 'ok';
}
function readKey(value) {
    const shape = keyShape(value);
    if (shape !== 'ok')
        return fail(shape);
    return { ok: true, value: value };
}
function readText(value) {
    const shape = textShape(value);
    if (shape !== 'ok')
        return fail(shape);
    return { ok: true, value: value };
}
function compareKey(left, right) {
    return left < right ? -1 : left > right ? 1 : 0;
}
function copyEdition(edition) {
    return {
        workspace: edition.workspace,
        book: edition.book,
        line: edition.line,
        version: edition.version,
        world: edition.world,
        anchors: edition.anchors,
    };
}
function sameEdition(left, right) {
    return left.workspace === right.workspace && left.book === right.book && left.line === right.line
        && left.version === right.version && left.world === right.world && left.anchors === right.anchors;
}
function readEdition(value) {
    if (!isRecord(value))
        return fail('invalid');
    const workspace = readKey(value['workspace']);
    if (!workspace.ok)
        return workspace;
    const book = readKey(value['book']);
    if (!book.ok)
        return book;
    const line = readKey(value['line']);
    if (!line.ok)
        return line;
    const version = readKey(value['version']);
    if (!version.ok)
        return version;
    const world = readKey(value['world']);
    if (!world.ok)
        return world;
    const anchors = readKey(value['anchors']);
    if (!anchors.ok)
        return anchors;
    return {
        ok: true,
        value: {
            workspace: workspace.value, book: book.value, line: line.value,
            version: version.value, world: world.value, anchors: anchors.value,
        },
    };
}
function readAtlas(value) {
    if (!isRecord(value))
        return fail('invalid');
    const edition = readEdition(value['edition']);
    if (!edition.ok)
        return edition;
    const rawPlaces = value['places'];
    if (!isList(rawPlaces))
        return fail('invalid');
    if (rawPlaces.length > MAX_PLACES)
        return fail('limit');
    const places = [];
    const seenPlaces = new Set();
    for (const item of rawPlaces) {
        const place = readKey(item);
        if (!place.ok)
            return place;
        if (seenPlaces.has(place.value))
            return fail('conflict');
        seenPlaces.add(place.value);
        places.push(place.value);
    }
    const rawRoads = value['roads'];
    if (!isList(rawRoads))
        return fail('invalid');
    if (rawRoads.length > MAX_ROADS)
        return fail('limit');
    const roads = [];
    for (const item of rawRoads) {
        if (!isRecord(item))
            return fail('invalid');
        const id = readKey(item['id']);
        if (!id.ok)
            return id;
        const from = readKey(item['from']);
        if (!from.ok)
            return from;
        const to = readKey(item['to']);
        if (!to.ok)
            return to;
        const days = item['days'];
        const open = item['open'];
        const close = item['close'];
        if (!isDay(days) || !isDay(open) || !isDay(close))
            return fail('invalid');
        roads.push({ id: id.value, from: from.value, to: to.value, days, open, close });
    }
    return { ok: true, value: { edition: edition.value, places, roads } };
}
function readFact(value) {
    if (!isRecord(value))
        return fail('invalid');
    const id = readKey(value['id']);
    if (!id.ok)
        return id;
    const at = value['at'];
    if (!isDay(at))
        return fail('invalid');
    const place = readKey(value['place']);
    if (!place.ok)
        return place;
    const text = readText(value['text']);
    if (!text.ok)
        return text;
    const readerAt = value['readerAt'];
    if (!(readerAt === null || isDay(readerAt)))
        return fail('invalid');
    return { ok: true, value: { id: id.value, at, place: place.value, text: text.value, readerAt } };
}
function readNotice(value) {
    if (!isRecord(value))
        return fail('invalid');
    const id = readKey(value['id']);
    if (!id.ok)
        return id;
    const fact = readKey(value['fact']);
    if (!fact.ok)
        return fact;
    const holder = readKey(value['holder']);
    if (!holder.ok)
        return holder;
    const to = readKey(value['to']);
    if (!to.ok)
        return to;
    const depart = value['depart'];
    if (!isDay(depart))
        return fail('invalid');
    const received = value['received'];
    if (!(received === null || isDay(received)))
        return fail('invalid');
    const fragment = readText(value['fragment']);
    if (!fragment.ok)
        return fragment;
    const arrival = value['arrival'];
    if (!(arrival === null || isDay(arrival)))
        return fail('invalid');
    return {
        ok: true,
        value: {
            id: id.value, fact: fact.value, holder: holder.value, to: to.value,
            depart, received, fragment: fragment.value, arrival,
        },
    };
}
function readPast(value) {
    if (!isRecord(value))
        return fail('invalid');
    const edition = readEdition(value['edition']);
    if (!edition.ok)
        return edition;
    const through = value['through'];
    if (!isDay(through))
        return fail('invalid');
    const balances = value['balances'];
    if (!isRecord(balances))
        return fail('invalid');
    const balanceKeys = Object.keys(balances);
    if (balanceKeys.length > MAX_BALANCES)
        return fail('limit');
    for (const key of balanceKeys) {
        const shape = keyShape(key);
        if (shape !== 'ok')
            return fail(shape);
        const amount = balances[key];
        if (typeof amount !== 'number' || !Number.isSafeInteger(amount))
            return fail('invalid');
    }
    const rawFacts = value['facts'];
    if (!isList(rawFacts))
        return fail('invalid');
    if (rawFacts.length > MAX_FACTS)
        return fail('limit');
    const facts = [];
    const factIds = new Set();
    for (const item of rawFacts) {
        const fact = readFact(item);
        if (!fact.ok)
            return fact;
        if (factIds.has(fact.value.id))
            return fail('conflict');
        factIds.add(fact.value.id);
        facts.push(fact.value);
    }
    const rawNotices = value['notices'];
    if (!isList(rawNotices))
        return fail('invalid');
    if (rawNotices.length > MAX_NOTICES)
        return fail('limit');
    const notices = [];
    const noticeIds = new Set();
    for (const item of rawNotices) {
        const notice = readNotice(item);
        if (!notice.ok)
            return notice;
        if (noticeIds.has(notice.value.id))
            return fail('conflict');
        noticeIds.add(notice.value.id);
        notices.push(notice.value);
    }
    return { ok: true, value: { edition: edition.value, through, facts, notices } };
}
function readDetail(value) {
    if (!isRecord(value))
        return fail('invalid');
    const id = readKey(value['id']);
    if (!id.ok)
        return id;
    const at = value['at'];
    if (!isDay(at))
        return fail('invalid');
    const kind = value['kind'];
    if (typeof kind !== 'string' || !isKind(kind))
        return fail('invalid');
    const text = readText(value['text']);
    if (!text.ok)
        return text;
    const carriesFact = hasOwn(value, 'fact');
    if (kind === 'witness') {
        if (!carriesFact)
            return fail('invalid');
        const fact = readKey(value['fact']);
        if (!fact.ok)
            return fact;
        return { ok: true, value: { id: id.value, at, kind, text: text.value, fact: fact.value } };
    }
    // 非 witness 只能作为本人的私下材料，不得携带 fact 字段冒充亲历。
    if (carriesFact)
        return fail('invalid');
    return { ok: true, value: { id: id.value, at, kind, text: text.value } };
}
function readPerson(value) {
    if (!isRecord(value))
        return fail('invalid');
    const id = readKey(value['id']);
    if (!id.ok)
        return id;
    const born = value['born'];
    if (!isDay(born))
        return fail('invalid');
    const rawStays = value['stays'];
    if (!isList(rawStays))
        return fail('invalid');
    if (rawStays.length > MAX_STAYS)
        return fail('limit');
    const stays = [];
    for (const item of rawStays) {
        if (!isRecord(item))
            return fail('invalid');
        const place = readKey(item['place']);
        if (!place.ok)
            return place;
        const start = item['start'];
        const end = item['end'];
        if (!isDay(start) || !isDay(end))
            return fail('invalid');
        stays.push({ place: place.value, start, end });
    }
    const rawDetails = value['details'];
    if (!isList(rawDetails))
        return fail('invalid');
    if (rawDetails.length > MAX_DETAILS)
        return fail('limit');
    const details = [];
    const detailIds = new Set();
    for (const item of rawDetails) {
        const detail = readDetail(item);
        if (!detail.ok)
            return detail;
        if (detailIds.has(detail.value.id))
            return fail('conflict');
        detailIds.add(detail.value.id);
        details.push(detail.value);
    }
    return { ok: true, value: { id: id.value, born, stays, details } };
}
/**
 * 驻留的时序与语义校验，并合并同地重叠/首尾相接的覆盖段。
 * 盘点时按 (start, end, place) 排序；逐段检查是否与另一地点仍在覆盖的驻留重叠，
 * 因而与输入顺序无关。合并只发生在同一地点之间，不同地点的重叠已先被拒绝。
 */
function buildSegments(stays, places, born) {
    const ordered = [...stays].sort((left, right) => left.start - right.start || left.end - right.end || compareKey(left.place, right.place));
    const farEnd = new Map();
    for (const stay of ordered) {
        if (!places.has(stay.place))
            return fail('scope');
        if (stay.start > stay.end)
            return fail('conflict');
        if (stay.start < born)
            return fail('conflict');
        for (const [place, end] of farEnd) {
            if (place !== stay.place && end >= stay.start)
                return fail('conflict');
        }
        const previousEnd = farEnd.get(stay.place);
        if (previousEnd === undefined || stay.end > previousEnd)
            farEnd.set(stay.place, stay.end);
    }
    const merged = [];
    for (const stay of ordered) {
        const last = merged[merged.length - 1];
        if (last !== undefined && last.place === stay.place && stay.start <= last.end + 1) {
            if (stay.end > last.end)
                last.end = stay.end;
        }
        else {
            merged.push({ place: stay.place, start: stay.start, end: stay.end });
        }
    }
    return { ok: true, value: merged };
}
/** 截止日或某日所在的地点；未覆盖（含空档、离场后、出生前）为 null。 */
function placeAt(segments, day) {
    for (const segment of segments) {
        if (day < segment.start)
            break;
        if (day <= segment.end)
            return segment.place;
    }
    return null;
}
/** 调用注入的 route，并把各种端口异常收敛为 Result，不让异常穿出。 */
function inviteRoute(route, atlas, query) {
    let raw;
    try {
        raw = route(atlas, query);
    }
    catch {
        return fail('unavailable');
    }
    try {
        if (!isRecord(raw))
            return fail('unavailable');
        const okFlag = raw['ok'];
        if (okFlag === false) {
            const code = raw['code'];
            return isCode(code) ? fail(code) : fail('unavailable');
        }
        if (okFlag !== true)
            return fail('unavailable');
        const value = raw['value'];
        if (!isRecord(value))
            return fail('unavailable');
        const arrival = value['arrival'];
        if (arrival === null)
            return { ok: true, value: null };
        if (!isDay(arrival))
            return fail('unavailable');
        return { ok: true, value: arrival };
    }
    catch {
        return fail('unavailable');
    }
}
/** 只读本人那一份：补旧日、核在场与路线、重核目击与实收，离场后保留既有经历。 */
export const recallLife = (atlasInput, pastInput, personInput, routeInput) => {
    const atlas = readAtlas(atlasInput);
    if (!atlas.ok)
        return atlas;
    const past = readPast(pastInput);
    if (!past.ok)
        return past;
    const person = readPerson(personInput);
    if (!person.ok)
        return person;
    const edition = atlas.value.edition;
    if (!sameEdition(edition, past.value.edition))
        return fail('scope');
    // 细节与通知共用 entries 的编号空间：任一重复或跨类同号都是身份冲突。
    const detailIds = new Set();
    for (const detail of person.value.details)
        detailIds.add(detail.id);
    for (const notice of past.value.notices) {
        if (detailIds.has(notice.id))
            return fail('conflict');
    }
    const through = past.value.through;
    const holder = person.value.id;
    const born = person.value.born;
    if (through < born)
        return fail('missing');
    // 任何细节早于出生都是时序矛盾（未来细节同样拒绝，但不提前输出）。
    for (const detail of person.value.details) {
        if (detail.at < born)
            return fail('conflict');
    }
    if (typeof routeInput !== 'function')
        return fail('unavailable');
    const segments = buildSegments(person.value.stays, new Set(atlas.value.places), born);
    if (!segments.ok)
        return segments;
    // 交给 route 的是本模块自己的副本：即使端口改动入参，也不会污染调用方输入。
    const atlasForRoute = {
        edition: copyEdition(edition),
        places: [...atlas.value.places],
        roads: atlas.value.roads.map((road) => ({
            id: road.id, from: road.from, to: road.to, days: road.days, open: road.open, close: road.close,
        })),
    };
    for (let index = 1; index < segments.value.length; index += 1) {
        const previous = segments.value[index - 1];
        const next = segments.value[index];
        if (previous === undefined || next === undefined)
            continue;
        if (previous.place === next.place)
            continue;
        // 下一段尚未在截止日前开始：属于未来，不提前查询路线。
        if (next.start > through)
            continue;
        const query = {
            edition: copyEdition(edition),
            from: previous.place,
            to: next.place,
            depart: previous.end,
            through: next.start,
        };
        const routed = inviteRoute(routeInput, atlasForRoute, query);
        if (!routed.ok)
            return routed;
        if (routed.value === null)
            return fail('conflict');
        if (routed.value < previous.end || routed.value > next.start)
            return fail('conflict');
    }
    const factsById = new Map();
    for (const fact of past.value.facts)
        factsById.set(fact.id, fact);
    const entries = [];
    for (const detail of person.value.details) {
        // 未来才有的细节不参与今日判断（形状、同号与时序已在上面核过）。
        if (detail.at > through)
            continue;
        if (detail.kind === 'witness') {
            const reference = detail.fact;
            if (reference === undefined)
                return fail('invalid');
            const fact = factsById.get(reference);
            if (fact === undefined)
                return fail('missing');
            if (fact.at !== detail.at)
                return fail('conflict');
            if (!fact.text.includes(detail.text))
                return fail('conflict');
            const there = placeAt(segments.value, detail.at);
            if (there === null || there !== fact.place)
                return fail('conflict');
            entries.push({ id: detail.id, at: detail.at, kind: 'witness', text: detail.text });
        }
        else {
            entries.push({ id: detail.id, at: detail.at, kind: detail.kind, text: detail.text });
        }
    }
    for (const notice of past.value.notices) {
        // 别人的通知、尚未收到的通知、截止后才收到的通知：都不追加，也不预判。
        if (notice.holder !== holder)
            continue;
        if (notice.received === null || notice.received > through)
            continue;
        const received = notice.received;
        if (notice.arrival === null)
            return fail('conflict');
        const arrival = notice.arrival;
        const fact = factsById.get(notice.fact);
        if (fact === undefined)
            return fail('conflict');
        if (fact.at > notice.depart)
            return fail('conflict');
        if (notice.depart > arrival)
            return fail('conflict');
        if (arrival > received)
            return fail('conflict');
        if (!fact.text.includes(notice.fragment))
            return fail('conflict');
        if (placeAt(segments.value, received) !== notice.to)
            return fail('conflict');
        entries.push({ id: notice.id, at: received, kind: 'told', text: notice.fragment });
    }
    entries.sort((left, right) => left.at - right.at || compareKey(left.id, right.id));
    return {
        ok: true,
        value: {
            edition: copyEdition(edition),
            through,
            holder,
            place: placeAt(segments.value, through),
            entries,
        },
    };
};
