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
import { actorPrompt } from '../domain/actor-context.js';
import { stageSpokenPrefixes, stageWakeTargets } from '../domain/actor-stage.js';
import { dialoguePriorCarry, parseDialogueVersion } from '../domain/full-cast-dialogue.js';
import { entryReservedTextConflict, normalizeForReserved } from '../domain/entry-scene.js';
import { full04bCanMove, full04bReachFromSpace } from '../domain/full04b-c-space.js';
import { dispatchBeat, validateEntryProjection } from './series-beat.js';
/** 原两拍和按需三拍共用同一个总人次上限。 */
const MAX_PEOPLE = 8;
export const ENTRY_RELAY_BEATS = 3;
export const entryCallLimit = (people) => people * 2;
const MAX_REACH = MAX_PEOPLE * (MAX_PEOPLE - 1);
const MAX_SELECTED = 64;
const MAX_DELIVERIES = 128;
const MAX_REF = 200;
const MAX_PERSON = 80;
const MAX_PLACE = 200;
const MAX_EDITION = 500;
const MAX_FRAGMENT = 600;
const MAX_BASIS = 400;
const MAX_CARRY = 1024;
const MAX_CARRY_TEXT = 4000;
/** 与下一章资料读取侧（B）的上一章 carry 上限对齐：C 先拒绝，避免冻结出下一章读不动的保留。 */
const MAX_CARRY_ITEMS = 64;
const MAX_TIMEOUT_MS = 600_000;
/** changes.doing 的输入上限（与入口工具 parseChanges 同口径；actor-context 再 clamp 到 600）。 */
const MAX_CHANGE_DOING = 4000;
const CARRY_KINDS = ['said', 'did', 'heard', 'half_heard', 'saw'];
const FORWARD_KEYS = ['ref', 'to', 'channel', 'fragment', 'recognized'];
function fail(code) {
    return { ok: false, code };
}
function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
/** 稳定标识：非空、无首尾空白、无控制字符与行分隔符。 */
function isKey(value, max) {
    return typeof value === 'string' && value.length > 0 && value.length <= max
        && value.trim() === value && !/[\p{Cc}\u2028\u2029]/u.test(value);
}
/** 自由文本：trim 后非空、有界；只禁不可见控制字符，允许换行/制表（与旧口径一致）。 */
function isFree(value, max) {
    return typeof value === 'string' && value.length > 0 && value.length <= max
        && value.trim().length > 0 && !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u2028\u2029]/u.test(value);
}
function isSafeInt(value) {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}
function directionKey(from, to) {
    return `${from}\u0000${to}`;
}
function readEdition(value) {
    if (!isRecord(value))
        return undefined;
    const workspace = value['workspace'];
    const book = value['book'];
    const line = value['line'];
    const version = value['version'];
    const world = value['world'];
    const anchors = value['anchors'];
    if (!isKey(workspace, MAX_EDITION) || !isKey(book, MAX_EDITION) || !isKey(line, MAX_EDITION)
        || !isKey(version, MAX_EDITION) || !isKey(world, MAX_EDITION) || !isKey(anchors, MAX_EDITION)) {
        return undefined;
    }
    return { workspace, book, line, version, world, anchors };
}
function sameEdition(left, right) {
    return left.workspace === right.workspace && left.book === right.book && left.line === right.line
        && left.version === right.version && left.world === right.world && left.anchors === right.anchors;
}
function editionSignature(edition) {
    return [edition.workspace, edition.book, edition.line, edition.version, edition.world, edition.anchors].join('\u0000');
}
/** 读并校验 Selected（generation + 选定章完整身份）；只接受形状齐全的对象。 */
function readSelected(raw) {
    if (!isRecord(raw))
        return undefined;
    const generation = raw['generation'];
    if (!isSafeInt(generation))
        return undefined;
    const chapter = raw['chapter'];
    if (!isRecord(chapter))
        return undefined;
    const edition = readEdition(chapter['edition']);
    if (edition === undefined)
        return undefined;
    const order = chapter['order'];
    if (!isSafeInt(order))
        return undefined;
    const parent = chapter['parent'];
    if (!(parent === null || typeof parent === 'string'))
        return undefined;
    const title = chapter['title'];
    const text = chapter['text'];
    const revision = chapter['revision'];
    const draft = chapter['draft'];
    const review = chapter['review'];
    const card = chapter['card'];
    if (typeof title !== 'string' || typeof text !== 'string' || typeof revision !== 'string'
        || typeof draft !== 'string' || typeof review !== 'string' || typeof card !== 'string') {
        return undefined;
    }
    return {
        generation,
        chapter: { edition, order, parent, title, text, revision, draft, review, card },
    };
}
/**
 * 拍前复核用的 Selected 签名：generation 与选定章全部身份（含正文）都算。
 * 只比对字段，不信任调用方传回的引用是否同一个对象。
 */
function selectedSignature(raw) {
    const selected = readSelected(raw);
    if (selected === undefined)
        return undefined;
    const c = selected.chapter;
    return [
        String(selected.generation), editionSignature(c.edition), String(c.order), c.parent ?? '\u0001',
        c.title, c.text, c.revision, c.draft, c.review, c.card,
    ].join('\u0002');
}
function readReach(raw, people) {
    if (!Array.isArray(raw))
        return fail('invalid');
    if (raw.length > MAX_REACH)
        return fail('limit');
    const personSet = new Set(people);
    const seen = new Set();
    const rows = [];
    for (const item of raw) {
        if (!isRecord(item))
            return fail('invalid');
        const keys = Object.keys(item);
        if (keys.length !== 4 || !keys.includes('from') || !keys.includes('to')
            || !keys.includes('sight') || !keys.includes('hearing'))
            return fail('invalid');
        const from = item['from'];
        const to = item['to'];
        const sight = item['sight'];
        const hearing = item['hearing'];
        if (!isKey(from, MAX_PERSON) || !isKey(to, MAX_PERSON))
            return fail('invalid');
        if (!personSet.has(from) || !personSet.has(to))
            return fail('scope');
        if (from === to)
            return fail('invalid');
        if (typeof sight !== 'boolean')
            return fail('invalid');
        if (hearing !== 'none' && hearing !== 'partial' && hearing !== 'clear')
            return fail('invalid');
        const key = directionKey(from, to);
        if (seen.has(key))
            return fail('invalid');
        seen.add(key);
        rows.push({ from, to, sight, hearing });
    }
    return { ok: true, value: rows };
}
/** 递归按键排序的稳定 JSON（数组顺序保留）；只用于把 entry 投影的每一个值都纳入签名。 */
function canonicalEntryJson(value) {
    const seen = new WeakSet();
    const walk = (input) => {
        if (Array.isArray(input))
            return input.map(walk);
        if (typeof input === 'object' && input !== null) {
            if (seen.has(input))
                return '[circular]';
            seen.add(input);
            const record = input;
            const out = {};
            for (const key of Object.keys(record).sort())
                out[key] = walk(record[key]);
            return out;
        }
        return input;
    };
    return JSON.stringify(walk(value)) ?? '';
}
/**
 * 场景签名：版线、截止、地点、人序、可达上限、逐人 Life 与其余材料。
 * 只为发现「同一次授权内输入被换」；字段规范化后比较，reach/lives 与顺序无关。
 * 新入场路线的 scene.entry（按人入场前生活、同一 asOf、reach）整体纳入，任何一处漂移都判 stale。
 */
function sceneSignature(scene) {
    const exchange = scene.request.exchange;
    const reach = exchange.reach.map(row => [row.from, row.to, row.sight ? '1' : '0', row.hearing].join('\u0001'))
        .sort().join('\u0002');
    const lives = scene.lives.map(life => [
        life.holder, String(life.through), editionSignature(life.edition), life.place ?? '\u0003',
        life.entries.map(entry => [String(entry.at), entry.id, entry.kind, entry.text].join('\u0004')).join('\u0005'),
    ].join('\u0006')).sort().join('\u0007');
    let rest = '';
    try {
        rest = JSON.stringify([
            scene.request.atlas, scene.request.past, scene.request.author, scene.request.cast, scene.writer,
        ]);
    }
    catch {
        rest = '';
    }
    let entrySig = '';
    try {
        entrySig = scene.entry === undefined ? '\u0000none' : canonicalEntryJson(scene.entry);
    }
    catch {
        entrySig = '\u0000unserializable';
    }
    return [
        editionSignature(exchange.edition), String(exchange.through), exchange.place, exchange.people.join('\u0008'),
        reach, lives, String(exchange.candidates.length), String(exchange.chosen.length),
        String(exchange.deliveries.length), rest, entrySig,
    ].join('\u0009');
}
/**
 * 真正的无前章 book：恰好两个键、opening 标记准确、carry 为空数组。
 * 任何多键/少键/非空 carry/伪标记都不算，交给普通 CurrentBook 旧校验去拒绝。
 */
function isOpeningBook(raw) {
    if (!isRecord(raw))
        return false;
    const keys = Object.keys(raw);
    if (keys.length !== 2 || !keys.includes('opening') || !keys.includes('carry'))
        return false;
    if (raw['opening'] !== 'entry-no-chapter')
        return false;
    const carry = raw['carry'];
    return Array.isArray(carry) && carry.length === 0;
}
/** 首章无前章 book 的专属签名；不调 selectedSignature，也不与任何 CurrentBook 签名同形。 */
const OPENING_BOOK_SIGNATURE = '\u0000entry-no-chapter\u0000';
function bookSignature(raw) {
    if (isOpeningBook(raw))
        return OPENING_BOOK_SIGNATURE;
    const book = raw;
    if (!isRecord(book))
        throw new Error('bad book');
    const selected = selectedSignature(book.selected);
    if (selected === undefined)
        throw new Error('bad selected');
    const pin = book.pin === null ? '\u0001' : `${book.pin.world}\u0002${book.pin.anchors}`;
    const carry = book.carry.map(item => [
        item.holder, item.kind, item.fragment, String(item.offset), item.recognizedFrom ?? '\u0003',
    ].join('\u0004')).join('\u0005');
    const speech = book.speech === undefined ? '\u0003' : JSON.stringify(book.speech);
    return [selected, pin, carry, speech].join('\u0006');
}
/** 05A：版本内最小说听与旧逐字 carry 分开保存；读侧合并时只去重，不改写片段。 */
function priorCarryFor(book) {
    if (isOpeningBook(book) || book.speech === undefined)
        return book.carry;
    const seen = new Set(book.carry.map(item => JSON.stringify([
        item.holder, item.kind, item.fragment, item.recognizedFrom ?? null,
    ])));
    const extra = [];
    for (const item of dialoguePriorCarry(book.speech)) {
        const key = JSON.stringify([item.holder, item.kind, item.fragment, item.recognizedFrom ?? null]);
        if (seen.has(key))
            continue;
        extra.push(item);
    }
    return [...book.carry, ...extra];
}
/**
 * 校验并冻结本次 BeatAccess 的数据面（不调用任何端口函数）。
 * 只信本函数核过的副本：之后所有派发/比较都用这份副本，调用方改原对象不会偷换。
 */
function prepare(access) {
    const raw = access;
    if (!isRecord(raw))
        return fail('invalid');
    if (typeof raw['verify'] !== 'function' || typeof raw['issue'] !== 'function')
        return fail('invalid');
    const runtime = raw['runtime'];
    if (!isRecord(runtime) || typeof runtime['preflight'] !== 'function' || typeof runtime['run'] !== 'function') {
        return fail('invalid');
    }
    const signal = raw['signal'];
    if (!isRecord(signal) || typeof signal['aborted'] !== 'boolean'
        || typeof signal['addEventListener'] !== 'function' || typeof signal['removeEventListener'] !== 'function') {
        return fail('invalid');
    }
    const timeoutRaw = raw['timeoutMs'];
    if (typeof timeoutRaw !== 'number' || !Number.isSafeInteger(timeoutRaw) || timeoutRaw <= 0)
        return fail('invalid');
    if (timeoutRaw > MAX_TIMEOUT_MS)
        return fail('limit');
    let bookRaw;
    let sceneRaw;
    try {
        bookRaw = structuredClone(raw['book']);
        sceneRaw = structuredClone(raw['scene']);
    }
    catch {
        return fail('invalid');
    }
    if (!isRecord(bookRaw) || !isRecord(sceneRaw))
        return fail('invalid');
    // R1-5：首章入场试演可以真正无前章 —— book 只有 { opening:'entry-no-chapter', carry:[] }。
    // 普通 CurrentBook 的旧校验（selected/pin/carry）一字不放宽；opening 的 edition 从 exchange 取。
    const openingBook = Object.hasOwn(bookRaw, 'opening');
    let selected;
    let edition;
    let pin = null;
    const carry = [];
    let speech;
    if (openingBook) {
        if (!isOpeningBook(bookRaw))
            return fail('invalid');
    }
    else {
        selected = readSelected(bookRaw['selected']);
        if (selected === undefined)
            return fail('invalid');
        edition = selected.chapter.edition;
        const rawPin = bookRaw['pin'];
        if (rawPin === null) {
            pin = null;
        }
        else if (isRecord(rawPin) && isKey(rawPin['world'], MAX_EDITION) && isKey(rawPin['anchors'], MAX_EDITION)) {
            pin = { world: rawPin['world'], anchors: rawPin['anchors'] };
        }
        else {
            return fail('invalid');
        }
        const rawCarry = bookRaw['carry'];
        if (!Array.isArray(rawCarry))
            return fail('invalid');
        if (rawCarry.length > MAX_CARRY)
            return fail('limit');
        for (const item of rawCarry) {
            if (!isRecord(item))
                return fail('invalid');
            const holder = item['holder'];
            const kind = item['kind'];
            const fragment = item['fragment'];
            const offset = item['offset'];
            const recognizedFrom = item['recognizedFrom'];
            if (!isKey(holder, MAX_PERSON))
                return fail('invalid');
            if (typeof kind !== 'string' || !CARRY_KINDS.includes(kind))
                return fail('invalid');
            if (!isFree(fragment, MAX_CARRY_TEXT))
                return fail('invalid');
            if (!isSafeInt(offset))
                return fail('invalid');
            if (recognizedFrom !== undefined && (typeof recognizedFrom !== 'string' || !isKey(recognizedFrom, MAX_PERSON))) {
                return fail('invalid');
            }
            if (recognizedFrom !== undefined && (recognizedFrom === holder || (kind !== 'heard' && kind !== 'saw'))) {
                return fail('invalid');
            }
            if (fragment.length > MAX_FRAGMENT)
                return fail('limit');
            // 有锚的上一章片段必须真的在本次选定正文的 offset 上；否则是版/稿漂移。
            if (offset + fragment.length > selected.chapter.text.length)
                return fail('scope');
            if (selected.chapter.text.slice(offset, offset + fragment.length) !== fragment)
                return fail('scope');
            carry.push({
                holder, kind: kind, fragment, offset,
                ...(recognizedFrom === undefined ? {} : { recognizedFrom }),
            });
        }
        if (Object.hasOwn(bookRaw, 'speech')) {
            const parsedSpeech = parseDialogueVersion(bookRaw['speech']);
            if (parsedSpeech === undefined)
                return fail('invalid');
            speech = parsedSpeech;
        }
    }
    const request = sceneRaw['request'];
    if (!isRecord(request))
        return fail('invalid');
    const atlas = request['atlas'];
    const past = request['past'];
    const author = request['author'];
    const exchange = request['exchange'];
    if (!isRecord(atlas) || !isRecord(past) || !isRecord(author) || !isRecord(exchange))
        return fail('invalid');
    if (!Array.isArray(request['cast']))
        return fail('invalid');
    if (!isRecord(sceneRaw['writer']))
        return fail('invalid');
    if (!Array.isArray(sceneRaw['lives']))
        return fail('invalid');
    const atlasEdition = readEdition(atlas['edition']);
    const pastEdition = readEdition(past['edition']);
    const authorEdition = readEdition(author['edition']);
    const exchangeEdition = readEdition(exchange['edition']);
    if (atlasEdition === undefined || pastEdition === undefined || authorEdition === undefined
        || exchangeEdition === undefined)
        return fail('invalid');
    // opening 没有 selected 可依：edition 取 exchange.edition，但仍要求四份 edition 完全相同。
    if (openingBook)
        edition = exchangeEdition;
    if (edition === undefined)
        return fail('invalid');
    for (const other of [atlasEdition, pastEdition, authorEdition, exchangeEdition]) {
        if (!sameEdition(other, edition))
            return fail('scope');
    }
    const book = openingBook
        ? { opening: 'entry-no-chapter', carry: [] }
        : { selected: selected, pin, carry, ...(speech === undefined ? {} : { speech }) };
    const pastThrough = past['through'];
    const exchangeThrough = exchange['through'];
    if (!isSafeInt(pastThrough) || !isSafeInt(exchangeThrough))
        return fail('invalid');
    if (pastThrough !== exchangeThrough)
        return fail('conflict');
    const rawPeople = exchange['people'];
    if (!Array.isArray(rawPeople) || rawPeople.length === 0)
        return fail('invalid');
    if (rawPeople.length > MAX_PEOPLE)
        return fail('limit');
    const people = [];
    const personSet = new Set();
    for (const item of rawPeople) {
        if (!isKey(item, MAX_PERSON))
            return fail('invalid');
        if (personSet.has(item))
            return fail('invalid');
        personSet.add(item);
        people.push(item);
    }
    const place = exchange['place'];
    if (!isKey(place, MAX_PLACE))
        return fail('invalid');
    const reachRead = readReach(exchange['reach'], people);
    if (!reachRead.ok)
        return reachRead;
    const reach = reachRead.value;
    const reachByDirection = new Map();
    for (const row of reach)
        reachByDirection.set(directionKey(row.from, row.to), row);
    // 新入场路线：scene.entry 可选；有则做最小形状/一致性校验，其内容同时进入 sceneSignature 防漂移。
    // 旧无 entry 的场景保持原路径，一个字段也不多要。
    const rawEntry = sceneRaw['entry'];
    let entryLives;
    if (rawEntry !== undefined) {
        entryLives = validateEntryProjection(rawEntry, people, reachByDirection);
        if (entryLives === undefined)
            return fail('invalid');
    }
    // 第一拍必须从干净场景起：旧候选/选择/投递不能冒充本拍事实。
    if (!Array.isArray(exchange['candidates']) || !Array.isArray(exchange['chosen'])
        || !Array.isArray(exchange['deliveries']))
        return fail('invalid');
    if (exchange['candidates'].length !== 0 || exchange['chosen'].length !== 0
        || exchange['deliveries'].length !== 0)
        return fail('blocked');
    const rawLives = sceneRaw['lives'];
    if (rawLives.length !== people.length)
        return fail('scope');
    const seenHolders = new Set();
    for (const rawLife of rawLives) {
        if (!isRecord(rawLife))
            return fail('invalid');
        const holder = rawLife['holder'];
        if (!isKey(holder, MAX_PERSON))
            return fail('invalid');
        if (!personSet.has(holder))
            return fail('scope');
        if (seenHolders.has(holder))
            return fail('scope');
        seenHolders.add(holder);
        const lifeEdition = readEdition(rawLife['edition']);
        if (lifeEdition === undefined)
            return fail('invalid');
        if (!sameEdition(lifeEdition, edition))
            return fail('scope');
        const lifeThrough = rawLife['through'];
        if (!isSafeInt(lifeThrough))
            return fail('invalid');
        if (lifeThrough !== pastThrough)
            return fail('scope');
        const lifePlace = rawLife['place'];
        if (lifePlace !== null && typeof lifePlace !== 'string')
            return fail('invalid');
        if (lifePlace !== place)
            return fail('scope');
        if (!Array.isArray(rawLife['entries']))
            return fail('invalid');
    }
    if (seenHolders.size !== people.length)
        return fail('scope');
    for (const person of people)
        if (!seenHolders.has(person))
            return fail('scope');
    const scene = sceneRaw;
    const exchange0 = {
        edition: { ...edition },
        through: pastThrough,
        place,
        people: [...people],
        reach: reach.map(row => ({ ...row })),
        candidates: [],
        chosen: [],
        deliveries: [],
    };
    const lives = scene.lives;
    let sceneSig;
    try {
        sceneSig = sceneSignature(scene);
    }
    catch {
        return fail('invalid');
    }
    const bookSig = bookSignature(book);
    return {
        ok: true,
        value: {
            access,
            book,
            scene,
            selected,
            opening: openingBook,
            edition,
            through: pastThrough,
            place,
            people,
            reach,
            reachByDirection,
            exchange0,
            lives,
            entryLives,
            timeoutMs: timeoutRaw,
            bookSig,
            sceneSig,
        },
    };
}
/** 把 BeatRow 折成主笔可见行：只有契约白名单字段，privateNote/evidence/内部依据全部丢弃。 */
function visibleRow(row) {
    const candidate = row.candidate;
    if (row.state === 'candidate' && candidate !== undefined && candidate.outcome !== 'silent') {
        return {
            actor: row.holder,
            state: 'candidate',
            ref: candidate.candidateId,
            outcome: candidate.outcome,
            text: candidate.text,
            ...(candidate.actionText === undefined ? {} : { actionText: candidate.actionText }),
        };
    }
    if (row.state === 'candidate' && candidate?.outcome === 'silent')
        return { actor: row.holder, state: 'silent' };
    return { actor: row.holder, state: row.state === 'candidate' ? 'failed' : row.state };
}
/** 从真实候选行折出本场内部记录（不保留 privateNote）。 */
function beatCandidate(row) {
    if (row.state !== 'candidate')
        return undefined;
    const candidate = row.candidate;
    if (candidate === undefined || candidate.outcome === 'silent')
        return undefined;
    if (candidate.actor !== row.holder)
        return undefined;
    return {
        ref: candidate.candidateId,
        actor: candidate.actor,
        outcome: candidate.outcome,
        text: candidate.text,
        ...(candidate.actionText === undefined ? {} : { actionText: candidate.actionText }),
    };
}
/** 内部 basis 由本次候选的 actor 与 reach 上限生成；Forward 不接受调用方 basis。 */
function makeBasis(channel, from, to, reach) {
    return `本拍上限：${from}→${to} ${channel}（sight=${reach.sight ? 'true' : 'false'}，hearing=${reach.hearing}）`;
}
/**
 * 校验下一拍的 selected 与 Forward。
 * - selected 只接受上一拍真实候选的 ref，去重、有界；
 * - Forward 逐条核：ref 已选且是本人 speak/act 外显、to 在场、方向可达、片段连续、
 *   recognized 仅直接 heard/saw 且来源就是候选本人；half_heard 不得补全/认源；
 * - 同一候选对同一接收者的 speech/action 各最多一条；额外键（如 basis）一律拒绝。
 */
function planNext(selectedRaw, deliveriesRaw, first, people, reachByDirection) {
    const selectedUnknown = selectedRaw;
    if (!Array.isArray(selectedUnknown))
        return fail('invalid');
    if (selectedUnknown.length > MAX_SELECTED)
        return fail('limit');
    const selected = [];
    const selectedSet = new Set();
    for (const item of selectedUnknown) {
        if (typeof item !== 'string' || !isKey(item, MAX_REF))
            return fail('invalid');
        if (selectedSet.has(item))
            return fail('invalid');
        if (!first.has(item))
            return fail('blocked');
        selectedSet.add(item);
        selected.push(item);
    }
    const rawDeliveries = deliveriesRaw;
    if (!Array.isArray(rawDeliveries))
        return fail('invalid');
    if (rawDeliveries.length > MAX_DELIVERIES)
        return fail('limit');
    const personSet = new Set(people);
    const planned = [];
    const routes = new Set();
    for (const item of rawDeliveries) {
        if (!isRecord(item))
            return fail('invalid');
        for (const key of Object.keys(item)) {
            if (!FORWARD_KEYS.includes(key))
                return fail('invalid');
        }
        const ref = item['ref'];
        const to = item['to'];
        const channel = item['channel'];
        const fragment = item['fragment'];
        const recognizedRaw = item['recognized'];
        if (typeof ref !== 'string' || !isKey(ref, MAX_REF))
            return fail('invalid');
        if (typeof to !== 'string' || !isKey(to, MAX_PERSON))
            return fail('invalid');
        if (recognizedRaw !== undefined && typeof recognizedRaw !== 'boolean')
            return fail('invalid');
        if (channel !== 'heard' && channel !== 'half_heard' && channel !== 'saw')
            return fail('blocked');
        if (!isFree(fragment, MAX_FRAGMENT))
            return fail('invalid');
        const source = first.get(ref);
        if (source === undefined)
            return fail('blocked');
        if (!selectedSet.has(ref))
            return fail('blocked');
        if (!personSet.has(to))
            return fail('scope');
        if (source.outcome !== 'speak' && source.outcome !== 'act')
            return fail('blocked');
        const reach = reachByDirection.get(directionKey(source.actor, to));
        if (reach === undefined)
            return fail('blocked');
        const recognized = recognizedRaw === true;
        let recognizedFrom;
        if (channel === 'heard') {
            if (source.outcome !== 'speak')
                return fail('blocked');
            if (reach.hearing !== 'clear')
                return fail('blocked');
            if (fragment !== source.text)
                return fail('invalid');
            if (recognized)
                recognizedFrom = source.actor;
        }
        else if (channel === 'half_heard') {
            if (source.outcome !== 'speak')
                return fail('blocked');
            if (reach.hearing !== 'partial' && reach.hearing !== 'clear')
                return fail('blocked');
            // 半听只能是非空、真连续、且确实少于一整句的片段；匿名不补来源。
            if (fragment.length >= source.text.length || !source.text.includes(fragment))
                return fail('invalid');
            if (recognized)
                return fail('blocked');
        }
        else {
            const action = source.outcome === 'act' ? source.text : source.actionText;
            if (action === undefined)
                return fail('blocked');
            if (reach.sight !== true)
                return fail('blocked');
            if (!action.includes(fragment))
                return fail('invalid');
            if (recognized)
                recognizedFrom = source.actor;
        }
        const route = channel === 'saw' ? 'action' : 'speech';
        const routeKey = `${ref}\u0000${to}\u0000${route}`;
        if (routes.has(routeKey))
            return fail('invalid');
        routes.add(routeKey);
        const basis = makeBasis(channel, source.actor, to, reach);
        if (!isFree(basis, MAX_BASIS))
            return fail('invalid');
        planned.push({
            ref,
            from: source.actor,
            to,
            channel,
            fragment,
            recognized,
            ...(recognizedFrom === undefined ? {} : { recognizedFrom }),
            basis,
        });
    }
    return { ok: true, value: { selected, deliveries: planned } };
}
/**
 * 校验 next 的 changes（仅 entry 路线）：返回归一后的变化或安全错误码（invalid/blocked/conflict）。
 * - ref 必须已选且是上一拍真实候选；actor 必须与该候选一致；候选必须是 act 或带非空 actionText 的 speak；
 * - 同一 actor 至多一条；location 合法（同 place 口径）；doing 为 string|null（trim 空白按 null）；
 * - noticedBy 省略 = 无人（仅 actor 自己知道自己的变化）；给了就必须人人都在同次 deliveries 里
 *   saw 过该 ref，并且收到的是完整动作（act=text；带动作 speak=actionText）且已认源（recognizedFrom=actor）；
 *   R2：漏认源/只看见片段/只听见的都不算“注意到”，fail-closed 拒绝；
 * - reach 复用 readReach 的严格行校验；覆盖语义在 buildEntryAftermath 里应用。
 */
function readChanges(raw, selected, first, deliveries, people, place, space, previous) {
    if (!Array.isArray(raw))
        return fail('invalid');
    if (raw.length > MAX_PEOPLE)
        return fail('invalid');
    const selectedSet = new Set(selected);
    const personSet = new Set(people);
    const allowed = ['ref', 'actor', 'location', 'doing', 'noticedBy', 'reach'];
    const seenActors = new Set();
    const changes = [];
    for (const itemRaw of raw) {
        if (!isRecord(itemRaw))
            return fail('invalid');
        for (const key of Object.keys(itemRaw))
            if (!allowed.includes(key))
                return fail('invalid');
        const ref = itemRaw['ref'];
        const actor = itemRaw['actor'];
        if (typeof ref !== 'string' || !isKey(ref, MAX_REF))
            return fail('invalid');
        if (typeof actor !== 'string' || !isKey(actor, MAX_PERSON))
            return fail('invalid');
        if (!personSet.has(actor))
            return fail('invalid');
        if (!selectedSet.has(ref))
            return fail('blocked');
        const candidate = first.get(ref);
        if (candidate === undefined)
            return fail('blocked');
        if (candidate.actor !== actor)
            return fail('blocked');
        if (seenActors.has(actor))
            return fail('conflict');
        // 只有明确的动作候选（act），或同刻带非空外显动作的 speak 才能改变处境；propose/silent/纯说不行。
        const action = candidate.outcome === 'act'
            ? candidate.text
            : (candidate.outcome === 'speak' ? candidate.actionText : undefined);
        if (action === undefined || action.length === 0)
            return fail('blocked');
        const start = previous?.locations[actor] ?? space?.at[actor] ?? place;
        let location = start;
        let locationGiven = false;
        if (itemRaw['location'] !== undefined) {
            if (!isKey(itemRaw['location'], MAX_PLACE))
                return fail('invalid');
            location = itemRaw['location'];
            if (space && !full04bCanMove(space, start, location))
                return fail('blocked');
            locationGiven = true;
        }
        let doing = { explicit: false };
        if (Object.hasOwn(itemRaw, 'doing') && itemRaw['doing'] !== undefined) {
            const value = itemRaw['doing'];
            if (value === null) {
                doing = { explicit: true, text: null };
            }
            else if (typeof value === 'string') {
                if (value.length > MAX_CHANGE_DOING)
                    return fail('invalid');
                if (value.trim().length === 0)
                    doing = { explicit: true, text: null };
                else if (!isFree(value, MAX_CHANGE_DOING))
                    return fail('invalid');
                else
                    doing = { explicit: true, text: value };
            }
            else {
                return fail('invalid');
            }
        }
        // 该 ref 本次实际收到 saw 转送的接收者（按 deliveries 输入顺序、去重）。
        const sawRecipients = [];
        // R2：只有“看全 + 认出”的 saw 接收者，才可能被显式 noticedBy 通知。
        const noticedEligible = new Set();
        for (const delivery of deliveries) {
            if (delivery.ref !== ref || delivery.channel !== 'saw')
                continue;
            if (!sawRecipients.includes(delivery.to))
                sawRecipients.push(delivery.to);
            if (delivery.fragment === action && delivery.recognizedFrom === actor)
                noticedEligible.add(delivery.to);
        }
        let noticedBy;
        if (itemRaw['noticedBy'] === undefined) {
            // R2-1：省略 noticedBy 不再自动通知任何 saw 接收者；仅 actor 自己记自己的变化。
            noticedBy = [];
        }
        else {
            const rawNoticed = itemRaw['noticedBy'];
            if (!Array.isArray(rawNoticed) || rawNoticed.length > people.length)
                return fail('invalid');
            const picked = [];
            const seen = new Set();
            for (const name of rawNoticed) {
                if (typeof name !== 'string' || !isKey(name, MAX_PERSON))
                    return fail('invalid');
                if (!personSet.has(name) || name === actor)
                    return fail('invalid');
                if (seen.has(name))
                    return fail('invalid');
                seen.add(name);
                picked.push(name);
            }
            for (const name of picked)
                if (!sawRecipients.includes(name))
                    return fail('blocked');
            for (const name of picked)
                if (!noticedEligible.has(name))
                    return fail('blocked');
            noticedBy = picked;
        }
        let reach;
        if (itemRaw['reach'] !== undefined) {
            const reachRead = readReach(itemRaw['reach'], people);
            if (!reachRead.ok)
                return fail('invalid');
            reach = reachRead.value;
        }
        seenActors.add(actor);
        changes.push({ ref, actor, location, locationGiven, doing, noticedBy, ...(reach === undefined ? {} : { reach }) });
    }
    return { ok: true, value: changes };
}
/** 某位收件人在本拍可用的保留文本依据（已归一）：本人已选外显 text/actionText + 投给本人的 delivery 片段。 */
function reservedBasisFor(person, first, selected, deliveries) {
    const basis = [];
    for (const ref of selected) {
        const candidate = first.get(ref);
        if (candidate === undefined || candidate.actor !== person)
            continue;
        if (candidate.outcome !== 'speak' && candidate.outcome !== 'act')
            continue;
        basis.push(candidate.text);
        if (candidate.actionText !== undefined)
            basis.push(candidate.actionText);
    }
    for (const delivery of deliveries) {
        if (delivery.to === person)
            basis.push(delivery.fragment);
    }
    return basis.map(item => normalizeForReserved(item));
}
/**
 * R2-3 / R3-2：第二拍 changes 的显式 doing/location 与作者 reserved 直接冲突时拒绝整条 next。
 * - 口径完全复用首拍 `entryReservedConflict` 的归一/相等/≥4 码点包含规则；
 * - doing 省略或 null/空白 不检查；location 仅显式给出时检查（含与 place 同文）；
 * - 变更者本人的合法依据只取自己在第一拍已选候选的 text/actionText，以及本次 deliveries
 *   实际投给本人的已核 fragment；冲突文本已被依据文本涵盖则不算新增泄露；
 * - R3-2：显式 location 命中 reserved 且列了 noticedBy 时，被列的每位收件人也要各自有独立明确依据
 *   （同一口径，按收件人本人算：本人本拍已选外显 text/actionText + 本次明确投给本人的 delivery.fragment）。
 *   变更者本人的依据不自动借给观察者，仅被列入 noticedBy 不算依据；任一无依据者即拒绝整条 next；
 * - 不用中文关键词，也不拿别人的外显/未转送内容当依据；location 被拒也连 from/to 一起阻断。
 */
function reservedChangeConflict(changes, first, selected, deliveries, reserved, previous) {
    if (!Array.isArray(reserved) || reserved.length === 0)
        return false;
    const usable = reserved.filter((item) => typeof item === 'string');
    if (usable.length === 0)
        return false;
    for (const change of changes) {
        // 第三拍通知包含 from，即使本次没填 location 也会沿用旧去处。上次只有行动者
        // 知道的保留地点，不能因为旁人这次看见了一个无关动作就自动成为他的见闻。
        const origin = previous?.locations[change.actor];
        if (origin && entryReservedTextConflict(origin, usable)) {
            const normalized = normalizeForReserved(origin);
            for (const observer of change.noticedBy) {
                if (previous?.noticed[observer]?.some(row => row.actor === change.actor && row.to === origin))
                    continue;
                if (!reservedBasisFor(observer, first, selected, deliveries).some(item => item.includes(normalized)))
                    return true;
            }
        }
        const probes = [];
        if (change.locationGiven)
            probes.push(change.location);
        if (change.doing.explicit && change.doing.text !== null)
            probes.push(change.doing.text);
        if (probes.length === 0)
            continue;
        // R2 规则原样：变更者本人的已选外显与投给本人的 delivery 片段可涵盖冲突文本。
        const ownBasis = reservedBasisFor(change.actor, first, selected, deliveries);
        for (const probe of probes) {
            if (!entryReservedTextConflict(probe, usable))
                continue;
            const normalizedProbe = normalizeForReserved(probe);
            if (normalizedProbe.length === 0)
                continue;
            if (ownBasis.some(item => item.includes(normalizedProbe)))
                continue;
            return true;
        }
        // R3-2：显式 location 命中 reserved 且通知了 noticedBy 时，逐收件人核各自的独立明确依据。
        // 只看该收件人本人已选外显（text/actionText）与本次明确投给本人的 delivery.fragment；
        // 变更者本人的依据不外借，仅被列入 noticedBy 不构成依据。任一人缺依据即拒绝整条 next。
        if (!change.locationGiven || change.noticedBy.length === 0)
            continue;
        if (!entryReservedTextConflict(change.location, usable))
            continue;
        const normalizedLocation = normalizeForReserved(change.location);
        if (normalizedLocation.length === 0)
            continue;
        for (const observer of change.noticedBy) {
            if (observer === change.actor)
                continue;
            const observerBasis = reservedBasisFor(observer, first, selected, deliveries);
            if (!observerBasis.some(item => item.includes(normalizedLocation)))
                return true;
        }
    }
    return false;
}
/**
 * 由已校验的 changes 构造下一拍处境（纯函数）：
 * - locations：初始全员 place，按 changes 更新；
 * - present：默认=变化前 reach 的 sight 结果；变化 actor 按新位置 + 变化后 reach 重算本人所见；
 *   noticedBy 者按 actor 新位置与变化后 sight 增删 actor；未注意者保持原 present（不补全）；
 * - currentDoing：仅被 change 的 actor（显式 doing 优先；省略且位置变→null；省略且位置未变→沿用非 unknown doing）；
 * - noticed：actor 自己 + noticedBy 者各记 {actor, from: 原位置, to: 新位置}；未注意者空；
 * - audible：变化后 reach 下该人**有根据认识其名**且能听见的人（people 顺序）。
 *   R2-1：物理 hearing 只是候选；名字只给变化前 sight 看见过、变化后 present、
 *   显式 noticed，或本次已核 recognizedFrom 来源的人。未识别者不因 partial 听声冒名；
 *   已认的门外之人照旧保留；
 * - baseReach 始终保留入场时的视听上限；reach 为最新的可达方向，按 people 顺序。
 */
function buildEntryAftermath(changes, people, place, baseReach, baseReachByDirection, entryLives, deliveries, space, previous) {
    const start = (person) => previous?.locations[person] ?? space?.at[person] ?? place;
    const locations = Object.create(null);
    for (const person of people)
        locations[person] = start(person);
    for (const change of changes)
        locations[change.actor] = change.location;
    // 变化后 reach：baseReach 逐行被 changes.reach 里同方向的合法行覆盖；新方向追加。
    const afterByDirection = new Map();
    let nextReach = baseReach;
    if (space) {
        // 消息转送只按变化前的可达。此处只重算下一拍，没注意到的人仍保留原来所见。
        const revised = full04bReachFromSpace({ ...space, at: locations }, people);
        if (!revised.ok)
            return fail('invalid');
        // 只重算实际移动涉及的方向。第三拍不能因旁人做了件事就把已经关上的门重新打开。
        nextReach = previous === undefined ? revised.value : revised.value.map(row => {
            if (locations[row.from] !== start(row.from) || locations[row.to] !== start(row.to))
                return row;
            return baseReachByDirection.get(directionKey(row.from, row.to)) ?? row;
        });
    }
    for (const row of nextReach)
        afterByDirection.set(directionKey(row.from, row.to), { ...row });
    for (const change of changes) {
        for (const row of change.reach ?? []) {
            afterByDirection.set(directionKey(row.from, row.to), { ...row });
        }
    }
    const reach = [];
    for (const from of people) {
        for (const to of people) {
            if (from === to)
                continue;
            const row = afterByDirection.get(directionKey(from, to));
            if (row !== undefined)
                reach.push({ ...row });
        }
    }
    const present = Object.create(null);
    const noticed = Object.create(null);
    for (const person of people) {
        noticed[person] = [...(previous?.noticed[person] ?? [])];
        present[person] = previous ? [...(previous.present[person] ?? [])] : people.filter(other => other !== person
            && baseReachByDirection.get(directionKey(other, person))?.sight === true);
    }
    for (const change of changes) {
        const row = { actor: change.actor, from: start(change.actor), to: change.location };
        // actor 自己：知道自己的变化；所见按新位置 + 变化后 reach 重算。
        noticed[change.actor] = [...(noticed[change.actor] ?? []), row];
        present[change.actor] = people.filter(other => other !== change.actor
            && (space !== undefined || locations[other] === change.location)
            && afterByDirection.get(directionKey(other, change.actor))?.sight === true);
        // noticedBy 者：按 actor 新位置与变化后 sight 增删 actor；未注意者不动。
        for (const observer of change.noticedBy) {
            if (observer === change.actor)
                continue;
            noticed[observer] = [...(noticed[observer] ?? []), row];
            const visible = (space !== undefined || locations[observer] === change.location)
                && afterByDirection.get(directionKey(change.actor, observer))?.sight === true;
            const others = (present[observer] ?? []).filter(name => name !== change.actor);
            present[observer] = visible ? [...others, change.actor] : others;
        }
    }
    // present 统一按 people 顺序（并去重）。
    for (const person of people) {
        const keep = new Set(present[person] ?? []);
        present[person] = people.filter(name => keep.has(name));
    }
    const currentDoing = Object.assign(Object.create(null), previous?.currentDoing);
    for (const change of changes) {
        if (change.doing.explicit) {
            currentDoing[change.actor] = change.doing.text;
        }
        else if (change.location !== start(change.actor)) {
            currentDoing[change.actor] = null;
        }
        else if (Object.hasOwn(currentDoing, change.actor)) {
            continue;
        }
        else {
            // 位置未改、显式 doing 省略：沿用该人 entryLife 的当前 doing（只取 basis !== 'unknown'）。
            const life = entryLives.get(change.actor);
            const active = life === undefined
                ? []
                : life.doing.filter(item => item.basis !== 'unknown' && item.text.length > 0);
            currentDoing[change.actor] = active.length === 0 ? null : active.map(item => item.text).join('；');
        }
    }
    // 本次已核认源的转送：接收者由此知道来源的姓名（heard 认源 / saw 认出）。
    // 只在“给本人的已核转送”里取：d.to=接收者，recognizedFrom=来源本人。
    const recognizedSources = new Set();
    for (const delivery of deliveries) {
        if (delivery.recognizedFrom === undefined)
            continue;
        recognizedSources.add(directionKey(delivery.to, delivery.recognizedFrom));
    }
    const audible = Object.create(null);
    for (const person of people) {
        const known = (other) => 
        // 变化前已看见（baseReach 的 other→person sight）
        (previous === undefined ? baseReachByDirection.get(directionKey(other, person))?.sight === true
            : previous.present[person]?.includes(other) === true || previous.audible[person]?.includes(other) === true)
            // 变化后现在就在本人眼前（present 已按变化后处境算过）
            || (present[person] ?? []).includes(other)
            // 显式注意到其变化（只有注意到的人才会有该行）
            || (noticed[person] ?? []).some(row => row.actor === other)
            // 本次已核 recognizedFrom 的来源
            || recognizedSources.has(directionKey(person, other));
        audible[person] = people.filter(other => other !== person
            && (afterByDirection.get(directionKey(other, person))?.hearing ?? 'none') !== 'none'
            && known(other));
    }
    return { ok: true, value: {
            locations, present, currentDoing, noticed, audible,
            baseReach: previous?.baseReach ?? baseReach.map(row => ({ ...row })), reach,
        } };
}
function samePerception(item, delivery) {
    if (item.channel !== delivery.channel || item.fragment !== delivery.fragment)
        return false;
    return (item.recognizedFrom ?? undefined) === (delivery.recognizedFrom ?? undefined);
}
/**
 * 核实「实收」：只认当拍该接收者已核的 candidate/silent 行，且其真实请求的
 * prompt 与 packet.perceived 都确含这一条片段与认源状态（不含半听补名）。
 * 未核、失败、超时、取消与未真正调用都不算实收。
 */
function receivedBy(delivery, rows, record) {
    const row = rows.find(item => item.holder === delivery.to);
    if (row === undefined)
        return false;
    if (row.state !== 'candidate' && row.state !== 'silent')
        return false;
    const request = record.find(item => item.actor === delivery.to);
    if (request === undefined || !request.promptMatches)
        return false;
    if (!request.perceived.some(item => samePerception(item, delivery)))
        return false;
    let escaped;
    try {
        escaped = JSON.stringify(delivery.fragment).slice(1, -1);
    }
    catch {
        return false;
    }
    return request.prompt.includes(escaped);
}
export const openBeat = (access) => {
    try {
        const prepared = prepare(access);
        if (!prepared.ok)
            return prepared;
        const p = prepared.value;
        const relay = access.entryWake !== undefined;
        const opening = relay ? access.entryWake : p.people;
        if (!Array.isArray(opening) || opening.length === 0 || opening.length > p.people.length
            || new Set(opening).size !== opening.length || opening.some(name => !p.people.includes(name)))
            return fail('invalid');
        if (relay && (p.scene.entry === undefined || p.people.length < 2))
            return fail('blocked');
        const openingTargets = p.people.filter(name => opening.includes(name));
        let remaining = entryCallLimit(p.people.length) - openingTargets.length;
        const awakened = new Set(openingTargets);
        let previous;
        let beatNumber = 0;
        let closed = false;
        let firstUsed = false;
        let nextUsed = false;
        let firstSucceeded = false;
        let nextSucceeded = false;
        let current = new Map();
        const retained = new Map();
        const issued = new Set();
        let deliveriesForCarry = [];
        /** 05A：本场明确选中的发言事件（跨拍累计）；只有真实候选与实际实收进入这里。 */
        let speechEvents = [];
        let speechOrder = 0;
        let settled = false;
        let lastRows = [];
        const baseCarry = priorCarryFor(p.book);
        /**
         * 本场派发事实累计器（跨拍复用同一对象）：由 dispatchBeat 第 8 参逐 run 记账。
         * runtimeEntered 是本地进入运行端次数；hostStarted 才是已确认启动的宿主次数；
         * hostStartAttempts/hostStartUnknown 分别记启动尝试与未知；close 不清零。
         */
        const dispatchSink = {
            runtimeEntered: 0,
            hostStartAttempts: 0,
            hostStarted: 0,
            hostStartUnknown: 0,
        };
        /** 呈现用只读快照：派生成 hostSend（已知未启动=未发送，否则 unknown）与 billed=unknown。 */
        const dispatchFactsSnapshot = () => {
            const view = {
                runtimeEntered: dispatchSink.runtimeEntered,
                hostStartAttempts: dispatchSink.hostStartAttempts,
                hostStarted: dispatchSink.hostStarted,
                hostStartUnknown: dispatchSink.hostStartUnknown,
                hostSend: dispatchSink.hostStartAttempts === 0 && dispatchSink.hostStartUnknown === 0
                    ? 'not-sent'
                    : 'unknown',
                billed: 'unknown',
            };
            return Object.freeze(view);
        };
        const sessionAbort = new AbortController();
        const onAccessAbort = () => {
            try {
                sessionAbort.abort();
            }
            catch { /* 只取消本场信号 */ }
        };
        if (p.access.signal.aborted)
            onAccessAbort();
        else
            p.access.signal.addEventListener('abort', onAccessAbort, { once: true });
        // 并行 verify 串行化，避免同一拍内 verify 重入；抛错按 false（未核）处理。
        let verifyTail = Promise.resolve();
        const serialVerify = () => {
            const next = verifyTail.then(async () => {
                try {
                    return (await p.access.verify()) === true;
                }
                catch {
                    return false;
                }
            });
            verifyTail = next.then(() => undefined, () => undefined);
            return next;
        };
        const portOf = () => ({
            verify: serialVerify,
            issue: () => {
                const id = p.access.issue();
                if (issued.has(id))
                    throw new Error('duplicate candidate');
                issued.add(id);
                return id;
            },
            signal: sessionAbort.signal,
            timeoutMs: p.timeoutMs,
        });
        /** 同步漂移复核：选定版（含正文）、pin、carry、scene 快照任何一处变了就 stale。 */
        const liveMatches = () => {
            try {
                const liveBook = p.access.book;
                if (!isRecord(liveBook))
                    return false;
                if (bookSignature(liveBook) !== p.bookSig)
                    return false;
                const liveScene = p.access.scene;
                if (!isRecord(liveScene))
                    return false;
                if (sceneSignature(liveScene) !== p.sceneSig)
                    return false;
                return true;
            }
            catch {
                return false;
            }
        };
        /** 拍前/送达后复核：close、切版漂移、撤销与 verify 都在这里失效。 */
        const precheck = async () => {
            if (closed)
                return 'stale';
            if (sessionAbort.signal.aborted)
                return 'cancelled';
            if (!liveMatches())
                return 'stale';
            let alive;
            try {
                alive = (await p.access.verify()) === true;
            }
            catch {
                return 'unavailable';
            }
            if (closed)
                return 'stale';
            if (sessionAbort.signal.aborted)
                return 'cancelled';
            if (!alive)
                return 'stale';
            if (!liveMatches())
                return 'stale';
            return 'ok';
        };
        const cancelledRows = (targets) => targets.map(actor => ({ actor, state: 'cancelled' }));
        const rowsMatchPeople = (rows, targets) => {
            if (rows.length !== targets.length)
                return false;
            for (let index = 0; index < rows.length; index += 1) {
                const row = rows[index];
                if (row === undefined || row.holder !== targets[index])
                    return false;
            }
            return true;
        };
        const finishBeat = (rows, targets) => {
            current = new Map();
            for (const row of rows) {
                const candidate = beatCandidate(row);
                if (candidate !== undefined)
                    current.set(candidate.ref, candidate);
            }
            lastRows = rows.map(visibleRow);
            beatNumber += 1;
            return { ok: true, value: {
                    rows: rows.map(visibleRow), retainable: [...retained.keys()],
                    ...(relay ? { relay: {
                            beat: beatNumber, remaining,
                            inactive: p.people.filter(name => !targets.includes(name)),
                            reach: (previous?.reach ?? p.reach).map(row => ({ ...row })),
                        } } : {}),
                } };
        };
        /**
         * 把本次由 plan.selected 选中的真实 speak 候选记成版本事件。
         * - 说话人取候选本人，文本取裁切后的实说（若有 spokenCuts）；
         * - 听到者只取 receivedBy 确认实收、且为该 ref 的 heard/half_heard；
         * - 末拍只选不派发时 standing 为空：只记本人实说，不为在场/可达者补听。
         */
        const recordSelectedSpeech = (selected, source, standing, beat) => {
            const added = [];
            for (const ref of selected) {
                const candidate = source.get(ref);
                if (candidate === undefined || candidate.outcome !== 'speak')
                    continue;
                speechOrder += 1;
                const heard = standing
                    .filter(item => item.ref === ref && item.received
                    && (item.channel === 'heard' || item.channel === 'half_heard'))
                    .map(item => ({
                    holder: item.to,
                    channel: item.channel,
                    fragment: item.fragment,
                    ...(item.channel === 'heard' && item.recognizedFrom !== undefined
                        ? { recognizedFrom: item.recognizedFrom } : {}),
                }));
                added.push({
                    eventId: `evt-${String(speechOrder)}`,
                    order: speechOrder,
                    beat,
                    ref,
                    speaker: candidate.actor,
                    text: candidate.text,
                    heard,
                });
            }
            speechEvents = [...speechEvents, ...added];
            return added;
        };
        /** 记录实际交给 runtime.run 的请求；绝不改写或复制给其它端口。 */
        const recordingRuntime = (record) => ({
            preflight(input) {
                return p.access.runtime.preflight(input);
            },
            run(request) {
                let promptMatches = false;
                const perceived = [];
                try {
                    promptMatches = request.prompt === actorPrompt(request.packet);
                    for (const item of request.packet.perceived) {
                        perceived.push({
                            channel: item.channel,
                            fragment: item.fragment,
                            ...(item.recognizedFrom === undefined ? {} : { recognizedFrom: item.recognizedFrom }),
                        });
                    }
                }
                catch {
                    promptMatches = false;
                }
                record.push({ actor: request.actor, prompt: request.prompt, promptMatches, perceived });
                return p.access.runtime.run(request);
            },
        });
        /** 只重建逐人的已选言行和实收见闻，不复用原始候选历史或旧模型会话。 */
        const buildExchange = (plan, source, afterReach) => {
            const candidates = [];
            for (const candidate of [...retained.values(), ...source.values()]) {
                candidates.push({
                    candidateId: candidate.ref, actor: candidate.actor, outcome: candidate.outcome, text: candidate.text,
                    ...(candidate.actionText === undefined ? {} : { actionText: candidate.actionText }),
                });
            }
            const delivered = deliveriesForCarry.filter(item => item.received);
            const deliveries = [...delivered, ...plan.deliveries].map(delivery => ({
                fromCandidateId: delivery.ref,
                toHolder: delivery.to,
                fragment: delivery.fragment,
                basis: delivery.basis,
                channel: delivery.channel,
                ...(delivery.recognizedFrom === undefined ? {} : { recognizedFrom: delivery.recognizedFrom }),
            }));
            return {
                edition: { ...p.edition },
                through: p.through,
                place: p.place,
                people: [...p.people],
                reach: afterReach.map(row => ({ ...row })),
                candidates,
                chosen: [...retained.keys(), ...plan.selected],
                deliveries,
            };
        };
        /** 拍结束后的公共收尾：closed → stale；非取消时再核 verify/快照。 */
        const settleAfterDispatch = async () => {
            if (closed)
                return 'stale';
            if (sessionAbort.signal.aborted)
                return 'cancelled';
            const post = await precheck();
            return post;
        };
        const first = async () => {
            try {
                if (closed)
                    return fail('stale');
                if (firstUsed)
                    return fail('blocked');
                firstUsed = true;
                const pre = await precheck();
                if (pre === 'cancelled')
                    return { ok: true, value: { rows: cancelledRows(openingTargets), retainable: [] } };
                if (pre === 'unavailable')
                    return fail('unavailable');
                if (pre !== 'ok')
                    return fail('stale');
                if (closed)
                    return fail('stale');
                const record = [];
                // 第 7 参是 aftermath（首拍没有）；第 8 参才是本场共享的派发事实累计器。
                const dispatched = await dispatchBeat(p.exchange0, p.lives, recordingRuntime(record), portOf(), baseCarry, p.scene.entry, undefined, dispatchSink, relay ? { wake: openingTargets } : undefined);
                if (dispatched === undefined)
                    return fail('unavailable');
                if (closed)
                    return fail('stale');
                if (!dispatched.ok)
                    return fail(dispatched.code);
                const settle = await settleAfterDispatch();
                if (settle === 'stale' || settle === 'unavailable')
                    return fail(settle);
                if (closed)
                    return fail('stale');
                const rows = dispatched.value;
                if (!rowsMatchPeople(rows, openingTargets))
                    return fail('conflict');
                firstSucceeded = true;
                return finishBeat(rows, openingTargets);
            }
            catch {
                return fail('unavailable');
            }
        };
        const next = async (selected, deliveries, changes, turn) => {
            try {
                if (closed)
                    return fail('stale');
                if (nextUsed || !firstSucceeded || relay !== (turn !== undefined))
                    return fail('blocked');
                if (beatNumber >= (relay ? ENTRY_RELAY_BEATS : 2))
                    return fail('blocked');
                nextUsed = true;
                nextSucceeded = false;
                const beforeReach = previous?.reach ?? p.reach;
                const beforeByDirection = previous === undefined ? p.reachByDirection
                    : new Map(beforeReach.map(row => [directionKey(row.from, row.to), row]));
                // 临时副本先裁实说，再做片段、作者保留、本人外显及正文引用校验。
                const source = new Map(current);
                if (turn !== undefined) {
                    if (!Array.isArray(selected) || !Array.isArray(deliveries) || !Array.isArray(turn.wake)
                        || turn.wake.length > p.people.length || new Set(turn.wake).size !== turn.wake.length
                        || turn.wake.some(person => !p.people.includes(person)))
                        return fail('invalid');
                    const cuts = stageSpokenPrefixes(turn.spokenCuts, selected, ref => current.get(ref));
                    if (!cuts.ok)
                        return fail('invalid');
                    for (const [ref, spoken] of cuts.prefixes) {
                        const candidate = current.get(ref);
                        if (!candidate || !deliveries.some(d => d?.ref === ref && (d.channel === 'heard' || d.channel === 'half_heard')))
                            return fail('blocked');
                        source.set(ref, { ...candidate, text: spoken });
                    }
                }
                const planned = planNext(selected, deliveries, source, p.people, beforeByDirection);
                if (!planned.ok)
                    return fail(planned.code);
                const plan = planned.value;
                let targets = p.people;
                if (turn !== undefined) {
                    const recipients = plan.deliveries.map(item => item.to);
                    const awake = stageWakeTargets(recipients, turn.wake.length ? turn.wake : undefined);
                    // 不静默漏投；主动点人可叫尚未演过的人，或有新见闻、刚有实说实做的人。不能原样重抽。
                    const outward = plan.selected.flatMap(ref => {
                        const row = source.get(ref);
                        return row?.outcome === 'speak' || row?.outcome === 'act' ? [row.actor] : [];
                    });
                    if (!awake.length || !outward.length || recipients.some(person => !awake.includes(person))
                        || awake.some(person => awakened.has(person) && !recipients.includes(person) && !outward.includes(person)))
                        return fail('blocked');
                    if (awake.length > remaining)
                        return fail('limit');
                    targets = p.people.filter(person => awake.includes(person));
                    remaining -= targets.length;
                    for (const person of targets)
                        awakened.add(person);
                }
                // planNext 已用变化前 reach 校验本拍转送。非法 changes 不派下一拍，不能重抽。
                let aftermath = previous;
                let afterReach = beforeReach;
                let applied = [];
                // 未声明变化时沿用上一拍的现场，不能回到开场位置。
                if (changes !== undefined && (!Array.isArray(changes) || changes.length > 0)) {
                    if (p.scene.entry === undefined || p.entryLives === undefined)
                        return fail('blocked');
                    const changed = readChanges(changes, plan.selected, source, plan.deliveries, p.people, p.place, p.scene.entry.space, previous);
                    if (!changed.ok)
                        return fail(changed.code);
                    // R2-3 / R3-2：显式 doing/location 与作者保留事项直接冲突且无合法依据，或 location 命中
                    // reserved 却要转给缺独立明确依据的 noticedBy 收件人时，整条 next 拒绝；
                    // 此刻尚未预检/派发，零新增；只回安全 code（conflict），不回显 reserved 原文。
                    if (reservedChangeConflict(changed.value, source, plan.selected, plan.deliveries, p.scene.writer.reserved, previous)) {
                        return fail('conflict');
                    }
                    const updated = buildEntryAftermath(changed.value, p.people, p.place, beforeReach, beforeByDirection, p.entryLives, [...deliveriesForCarry.filter(item => item.received), ...plan.deliveries], p.scene.entry.space, previous);
                    if (!updated.ok)
                        return fail(updated.code);
                    applied = changed.value;
                    aftermath = updated.value;
                    afterReach = aftermath.reach;
                }
                const pre = await precheck();
                if (pre === 'cancelled')
                    return { ok: true, value: { rows: cancelledRows(targets), retainable: [] } };
                if (pre === 'unavailable')
                    return fail('unavailable');
                if (pre !== 'ok')
                    return fail('stale');
                if (closed)
                    return fail('stale');
                const record = [];
                const dispatched = await dispatchBeat(buildExchange(plan, source, afterReach), p.lives, recordingRuntime(record), portOf(), baseCarry, p.scene.entry, aftermath, dispatchSink, relay ? { wake: targets, ...(beatNumber === 2 ? { second: { refs: plan.selected, reach: beforeReach } } : {}) } : undefined);
                if (dispatched === undefined)
                    return fail('unavailable');
                if (closed)
                    return fail('stale');
                if (!dispatched.ok)
                    return fail(dispatched.code);
                const settle = await settleAfterDispatch();
                if (settle === 'stale' || settle === 'unavailable')
                    return fail(settle);
                if (closed)
                    return fail('stale');
                const rows = dispatched.value;
                if (!rowsMatchPeople(rows, targets))
                    return fail('conflict');
                const standing = plan.deliveries.map(delivery => ({
                    ...delivery,
                    received: receivedBy(delivery, rows, record),
                }));
                // 送出前按计划组包；再次唤醒前按实收重建。失败者既不能补收动作，也不能由位置变化猜到它。
                // 动作者本人的位置及世界的物理可达仍然生效，不随某个旁观者的失败回退。
                if (relay && beatNumber === 1 && applied.length && standing.some(item => !item.received)) {
                    if (!p.entryLives || !p.scene.entry)
                        return fail('blocked');
                    const received = standing.filter(item => item.received);
                    const observed = applied.map(change => ({
                        ...change,
                        noticedBy: change.noticedBy.filter(name => received.some(item => item.ref === change.ref
                            && item.channel === 'saw' && item.to === name)),
                    }));
                    const actual = buildEntryAftermath(observed, p.people, p.place, beforeReach, beforeByDirection, p.entryLives, received, p.scene.entry.space);
                    if (!actual.ok)
                        return fail(actual.code);
                    aftermath = actual.value;
                }
                // 本人已选外显不要求有旁观者；别人的见闻则必须有实收。未被选的候选到此丢弃。
                if (record.length > 0) {
                    for (const ref of plan.selected) {
                        const candidate = source.get(ref);
                        if (candidate !== undefined && (candidate.outcome === 'speak' || candidate.outcome === 'act')) {
                            retained.set(ref, candidate);
                        }
                    }
                    recordSelectedSpeech(plan.selected, source, standing, beatNumber);
                }
                deliveriesForCarry = [...deliveriesForCarry, ...standing];
                previous = aftermath;
                nextSucceeded = true;
                const result = finishBeat(rows, targets);
                if (relay && beatNumber < ENTRY_RELAY_BEATS && remaining > 0)
                    nextUsed = false;
                return result;
            }
            catch {
                return fail('unavailable');
            }
        };
        /**
         * 05A：收场只选当前拍真实候选，不唤醒下一拍、不调用运行端、不新增派发。
         * selected 可为空数组（明确不选）；末拍没有新的实际投递，因此只记说者本人实说。
         */
        const settleFinal = async (selected) => {
            try {
                if (closed)
                    return fail('stale');
                if (!firstSucceeded || beatNumber < 1 || settled)
                    return fail('blocked');
                const source = new Map(current);
                const planned = planNext(selected, [], source, p.people, p.reachByDirection);
                if (!planned.ok)
                    return fail(planned.code);
                const plan = planned.value;
                const pre = await precheck();
                if (pre === 'cancelled')
                    return fail('declined');
                if (pre === 'unavailable')
                    return fail('unavailable');
                if (pre !== 'ok')
                    return fail('stale');
                if (closed)
                    return fail('stale');
                const added = recordSelectedSpeech(plan.selected, source, [], beatNumber);
                for (const ref of plan.selected) {
                    const candidate = source.get(ref);
                    if (candidate !== undefined && (candidate.outcome === 'speak' || candidate.outcome === 'act')) {
                        retained.set(ref, candidate);
                    }
                }
                settled = true;
                nextUsed = true;
                nextSucceeded = true;
                return { ok: true, value: {
                        selected: [...plan.selected],
                        rows: [...lastRows],
                        added: added.map(event => ({ ...event, heard: event.heard.map(item => ({ ...item })) })),
                    } };
            }
            catch {
                return fail('unavailable');
            }
        };
        /**
         * 从本场已核来路生成逐人 Carry：只收 retainable 里明确点的 refs，逐片段在传入的
         * 冻结正文里做严格 JS slice 定位；0 次 missing、多次 conflict，绝不挑首处。
         * refs 为空即无保留请求，返回空数组。
         */
        const carryFor = (text, refs) => {
            try {
                if (closed)
                    return fail('stale');
                if (sessionAbort.signal.aborted)
                    return fail('stale');
                if (!liveMatches())
                    return fail('stale');
                if (typeof text !== 'string')
                    return fail('invalid');
                const refsUnknown = refs;
                if (!Array.isArray(refsUnknown))
                    return fail('invalid');
                if (refsUnknown.length > MAX_SELECTED)
                    return fail('limit');
                const wanted = [];
                const seen = new Set();
                for (const item of refsUnknown) {
                    if (typeof item !== 'string' || !isKey(item, MAX_REF))
                        return fail('invalid');
                    if (seen.has(item))
                        return fail('invalid');
                    seen.add(item);
                    wanted.push(item);
                }
                if (wanted.length === 0)
                    return { ok: true, value: [] };
                if (!nextSucceeded)
                    return fail('blocked');
                for (const ref of wanted)
                    if (!retained.has(ref))
                        return fail('blocked');
                const carries = [];
                for (const ref of wanted) {
                    const candidate = retained.get(ref);
                    if (candidate === undefined)
                        return fail('blocked');
                    const pieces = [];
                    if (candidate.outcome === 'speak') {
                        pieces.push({ holder: candidate.actor, kind: 'said', fragment: candidate.text });
                        if (candidate.actionText !== undefined) {
                            pieces.push({ holder: candidate.actor, kind: 'did', fragment: candidate.actionText });
                        }
                    }
                    else if (candidate.outcome === 'act') {
                        pieces.push({ holder: candidate.actor, kind: 'did', fragment: candidate.text });
                    }
                    else {
                        return fail('blocked');
                    }
                    for (const delivery of deliveriesForCarry) {
                        if (delivery.ref !== ref || !delivery.received)
                            continue;
                        pieces.push({
                            holder: delivery.to,
                            kind: delivery.channel,
                            fragment: delivery.fragment,
                            ...(delivery.recognizedFrom === undefined ? {} : { recognizedFrom: delivery.recognizedFrom }),
                        });
                    }
                    for (const piece of pieces) {
                        if (carries.length >= MAX_CARRY_ITEMS)
                            return fail('limit');
                        const at = text.indexOf(piece.fragment);
                        if (at < 0)
                            return fail('missing');
                        if (text.indexOf(piece.fragment, at + 1) >= 0)
                            return fail('conflict');
                        if (text.slice(at, at + piece.fragment.length) !== piece.fragment)
                            return fail('conflict');
                        carries.push({
                            holder: piece.holder,
                            kind: piece.kind,
                            fragment: piece.fragment,
                            offset: at,
                            ...(piece.recognizedFrom === undefined ? {} : { recognizedFrom: piece.recognizedFrom }),
                        });
                    }
                }
                return { ok: true, value: carries };
            }
            catch {
                return fail('unavailable');
            }
        };
        const close = () => {
            if (closed)
                return;
            closed = true;
            try {
                p.access.signal.removeEventListener('abort', onAccessAbort);
            }
            catch { /* 只移除本场监听 */ }
            try {
                sessionAbort.abort();
            }
            catch { /* 仅本场取消信号 */ }
        };
        // dispatched/dispatchFacts 是新增方法但必须不可枚举：旧 2037 测严格断言 Object.keys(session)
        // 只有四个旧键，且会话对象仍须 Object.isFrozen === true。defineProperty 后再 freeze。
        // R2-2：dispatched() 只回已确认启动的宿主演员次数（hostStarted），不再回本地 runtime.run 次数；
        // dispatchFacts() 每次返回独立冻结快照，区分本地进入/启动尝试/已启动/未知、发送与计费。
        const session = { first, next, carryFor, close };
        Object.defineProperty(session, 'dispatched', {
            value: () => dispatchSink.hostStarted,
            enumerable: false,
            writable: false,
            configurable: false,
        });
        Object.defineProperty(session, 'dispatchFacts', {
            value: () => dispatchFactsSnapshot(),
            enumerable: false,
            writable: false,
            configurable: false,
        });
        Object.defineProperty(session, 'selectedSpeech', {
            value: () => speechEvents.map(event => ({
                ...event,
                heard: event.heard.map(item => ({ ...item })),
            })),
            enumerable: false,
            writable: false,
            configurable: false,
        });
        Object.defineProperty(session, 'settle', {
            value: settleFinal,
            enumerable: false,
            writable: false,
            configurable: false,
        });
        return { ok: true, value: Object.freeze(session) };
    }
    catch {
        return fail('invalid');
    }
};
