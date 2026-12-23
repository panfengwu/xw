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
import { findRoute } from '../domain/series-map.js';
import { evolveHistory } from '../domain/series-history.js';
import { recallLife } from '../domain/series-life.js';
import { nextRequests } from './series-beat.js';
import { readSelected } from './series-chapter.js';
const CONTROL_PATTERN = /[\p{Cc}\u2028\u2029]/u;
const MAX_KEY_LENGTH = 512;
const MAX_TAG_LENGTH = 200;
const MAX_TAGS = 64;
const MAX_CAST = 200;
const MAX_PEOPLE = 64;
const EDITION_FIELDS = ['workspace', 'book', 'line', 'version', 'world', 'anchors'];
function fail(code) {
    return { ok: false, code };
}
function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function isCleanKey(value, max = MAX_KEY_LENGTH) {
    if (typeof value !== 'string')
        return false;
    if (value.length === 0 || value.length > max)
        return false;
    if (value.trim() !== value)
        return false;
    if (CONTROL_PATTERN.test(value))
        return false;
    return true;
}
function readEdition(value) {
    if (!isRecord(value))
        return undefined;
    const { workspace, book, line, version, world, anchors } = value;
    if (!isCleanKey(workspace) || !isCleanKey(book) || !isCleanKey(line)
        || !isCleanKey(version) || !isCleanKey(world) || !isCleanKey(anchors)) {
        return undefined;
    }
    return { workspace, book, line, version, world, anchors };
}
function sameEdition(left, right) {
    for (const field of EDITION_FIELDS) {
        if (left[field] !== right[field])
            return false;
    }
    return true;
}
function sameSelected(left, right) {
    if (left.generation !== right.generation)
        return false;
    const a = left.chapter;
    const b = right.chapter;
    return sameEdition(a.edition, b.edition)
        && a.order === b.order
        && a.parent === b.parent
        && a.title === b.title
        && a.text === b.text
        && a.revision === b.revision
        && a.draft === b.draft
        && a.review === b.review
        && a.card === b.card;
}
function readTags(value) {
    if (!Array.isArray(value) || value.length > MAX_TAGS)
        return undefined;
    const out = [];
    const seen = new Set();
    for (const item of value) {
        if (!isCleanKey(item, MAX_TAG_LENGTH))
            return undefined;
        if (seen.has(item))
            return undefined;
        seen.add(item);
        out.push(item);
    }
    return out;
}
async function compose(port, input) {
    if (!isRecord(input))
        return fail('invalid');
    let request;
    try {
        // 复制本次请求：之后的等待与调用只读这份副本，绝不改传入值。
        request = structuredClone(input);
    }
    catch {
        return fail('invalid');
    }
    // 1. 先经 A1b 读当前选定版；同书不同版、不同文一律拒绝。
    const selectedResult = await readSelected(port);
    if (!selectedResult.ok)
        return fail(selectedResult.code);
    const snapshot = selectedResult.value;
    const selectedChapter = snapshot.chapter;
    const selectedEdition = selectedChapter.edition;
    if (selectedChapter.order >= Number.MAX_SAFE_INTEGER)
        return fail('limit');
    if (!isRecord(request.atlas) || !isRecord(request.past) || !isRecord(request.author)
        || !isRecord(request.exchange) || !Array.isArray(request.cast)) {
        return fail('invalid');
    }
    const atlas = request.atlas;
    const past = request.past;
    const author = request.author;
    const exchange = request.exchange;
    const castRaw = request.cast;
    for (const rawEdition of [atlas.edition, past.edition, exchange.edition, author.edition]) {
        const edition = readEdition(rawEdition);
        if (edition === undefined)
            return fail('invalid');
        if (!sameEdition(edition, selectedEdition))
            return fail('scope');
    }
    // 时间：过去与本次场景共用同一截止；所有可见点含当天。
    const pastThrough = past.through;
    const exchangeThrough = exchange.through;
    if (typeof pastThrough !== 'number' || !Number.isSafeInteger(pastThrough) || pastThrough < 0
        || typeof exchangeThrough !== 'number' || !Number.isSafeInteger(exchangeThrough) || exchangeThrough < 0) {
        return fail('invalid');
    }
    if (pastThrough !== exchangeThrough)
        return fail('conflict');
    // 作者分栏：已定 / 委托 / 保留分开且互不重叠；主角必须对应唯一人物，可不在本场。
    if (castRaw.length === 0 || castRaw.length > MAX_CAST)
        return fail(castRaw.length === 0 ? 'invalid' : 'limit');
    const castIds = new Set();
    for (const raw of castRaw) {
        if (!isRecord(raw))
            return fail('invalid');
        const id = raw.id;
        if (!isCleanKey(id))
            return fail('invalid');
        if (castIds.has(id))
            return fail('conflict');
        const born = raw.born;
        if (typeof born !== 'number' || !Number.isSafeInteger(born) || born < 0)
            return fail('invalid');
        if (!Array.isArray(raw.stays) || !Array.isArray(raw.details))
            return fail('invalid');
        castIds.add(id);
    }
    const protagonist = author.protagonist;
    if (!isCleanKey(protagonist))
        return fail('invalid');
    if (!castIds.has(protagonist))
        return fail('missing');
    const locked = readTags(author.locked);
    const delegated = readTags(author.delegated);
    const reserved = readTags(author.reserved);
    if (locked === undefined || delegated === undefined || reserved === undefined)
        return fail('invalid');
    const tagSeen = new Set();
    for (const tag of [...locked, ...delegated, ...reserved]) {
        if (tagSeen.has(tag))
            return fail('conflict');
        tagSeen.add(tag);
    }
    // 本场人：必须是人物表里的唯一人物；按 people 顺序取。
    const peopleRaw = Array.isArray(exchange.people) ? exchange.people : [];
    if (!Array.isArray(exchange.people) || peopleRaw.length === 0)
        return fail('invalid');
    if (peopleRaw.length > MAX_PEOPLE)
        return fail('limit');
    const people = [];
    const peopleSeen = new Set();
    for (const item of peopleRaw) {
        if (!isCleanKey(item))
            return fail('invalid');
        if (peopleSeen.has(item))
            return fail('conflict');
        if (!castIds.has(item))
            return fail('missing');
        peopleSeen.add(item);
        people.push(item);
    }
    if (!isCleanKey(exchange.place))
        return fail('invalid');
    // 2. D2 真实演化（注入 D1 真实路线）；版本与时间已按选定版约束。
    const historyResult = evolveHistory(atlas, past, findRoute);
    if (!historyResult.ok)
        return fail(historyResult.code);
    const history = historyResult.value;
    // 3. C1 按本场人分别读个人经历（仅本场人，不喂整份过去；也传 D1 真实路线）。
    const personById = new Map();
    for (const raw of castRaw) {
        const person = raw;
        personById.set(person.id, person);
    }
    const lives = [];
    for (const holder of people) {
        const person = personById.get(holder);
        if (person === undefined)
            return fail('missing');
        const lifeResult = recallLife(atlas, history, person, findRoute);
        if (!lifeResult.ok)
            return fail(lifeResult.code);
        lives.push(lifeResult.value);
    }
    // 4. B1 真实组包：每人独立一份最终请求（只含自己那一份材料）。
    const requestsResult = nextRequests(exchange, lives);
    if (!requestsResult.ok)
        return fail(requestsResult.code);
    const requests = structuredClone(requestsResult.value);
    if (requests.length !== people.length)
        return fail('conflict');
    for (let index = 0; index < people.length; index += 1) {
        const row = requests[index];
        if (row === undefined || row.actor !== people[index])
            return fail('conflict');
    }
    // 5. writer / reader 分流：主笔只拿前章原文、本地且未越截止的共同事件；读者只作披露对照。
    const local = [];
    const reader = [];
    for (const fact of history.facts) {
        if (fact.place === exchange.place && fact.at <= pastThrough) {
            local.push({ id: fact.id, at: fact.at, place: fact.place, text: fact.text, readerAt: fact.readerAt });
        }
        if (fact.readerAt !== null && fact.readerAt <= pastThrough) {
            reader.push(fact.text);
        }
    }
    // 6. 返回前复核书位与代次；等待期间漂移/清除则不交任何材料。
    const back = await readSelected(port);
    if (!back.ok)
        return fail(back.code === 'missing' ? 'stale' : back.code);
    if (!sameSelected(back.value, snapshot))
        return fail('stale');
    const output = {
        writer: {
            previous: selectedChapter.text,
            nextOrder: selectedChapter.order + 1,
            protagonist,
            locked,
            delegated,
            reserved,
            local,
        },
        reader,
        requests,
    };
    return { ok: true, value: output };
}
export const composeScene = async (port, input) => {
    try {
        return await compose(port, input);
    }
    catch {
        return fail('unavailable');
    }
};
