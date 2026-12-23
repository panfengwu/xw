/**
 * 全线 01｜B1 独立人物应对与分人转送。
 *
 * 纯应用层：不读文件、不联网、不感知宿主。
 * - nextRequests：把一场已选言行与转送裁成每位人物各自的一份最终请求；
 *   材料包只走既有 buildActorPacket 白名单，提示只走 actorPrompt，不另造演员格式。
 * - dispatchBeat：同一拍先造完全部请求，再逐人预检隔离、核活、限流调用注入的运行端；
 *   超时/取消/异常/未核/主动沉默各记各的状态，终止前不重抽，输出只是候选。
 */
import { actorPrompt, buildActorPacket } from '../domain/actor-context.js';
import { full04bProjectSpace } from '../domain/full04b-c-space.js';
import { validateActorOutput } from '../domain/actor-stage.js';
/** 输入保护上限：至少支持一次 3 人，其余只防无界运行。 */
const MAX_PEOPLE = 8;
const MAX_REACH = MAX_PEOPLE * (MAX_PEOPLE - 1);
const MAX_CANDIDATES = 64;
const MAX_CHOSEN = 64;
const MAX_DELIVERIES = 128;
const MAX_ENTRIES = 2048;
const MAX_IN_FLIGHT = 3;
const MAX_TIMEOUT_MS = 600_000;
const MAX_CANDIDATE_ID = 200;
const MAX_PERSON_KEY = 80;
const MAX_PLACE_KEY = 200;
const MAX_EDITION_KEY = 500;
const MAX_ENTRY_ID = 200;
const MAX_CANDIDATE_TEXT = 600;
const MAX_FRAGMENT = 600;
const MAX_BASIS = 400;
const MAX_NOTE = 400;
const MAX_ENTRY_TEXT = 2000;
const MAX_BASIC_LABEL = 200;
const MAX_AFTERMATH_DOING = 4000;
const AT_CUT_KEEP = 3;
const AT_CUT_MAX = 160;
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
/** 自由文本：trim 后非空、有界；只禁不可见控制字符，允许换行/制表（与既有 freeText 同口径）。 */
function isFree(value, max) {
    return typeof value === 'string' && value.length > 0 && value.length <= max
        && value.trim().length > 0 && !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u2028\u2029]/u.test(value);
}
function isSafeDay(value) {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}
const EDITION_FIELDS = ['workspace', 'book', 'line', 'version', 'world', 'anchors'];
function readEdition(value) {
    if (!isRecord(value))
        return undefined;
    const { workspace, book, line, version, world, anchors } = value;
    if (!isKey(workspace, MAX_EDITION_KEY) || !isKey(book, MAX_EDITION_KEY)
        || !isKey(line, MAX_EDITION_KEY) || !isKey(version, MAX_EDITION_KEY)
        || !isKey(world, MAX_EDITION_KEY) || !isKey(anchors, MAX_EDITION_KEY))
        return undefined;
    return { workspace, book, line, version, world, anchors };
}
function sameEdition(a, b) {
    return EDITION_FIELDS.every(field => a[field] === b[field]);
}
function directionKey(from, to) {
    return `${from}\u0000${to}`;
}
const ENTRY_KINDS = [
    'feeling', 'plan', 'belief', 'private', 'witness', 'told',
];
/**
 * 读取并校验每位人物的 Life：同一版、同一截止、同一地点、一人一条。
 * 顺序无关（按 holder 建表）；缺一条、重一条、多条、版/时/地不符都拒绝。
 */
function readLives(rawLives, people, personSet, edition, through, place) {
    if (!Array.isArray(rawLives))
        return fail('invalid');
    const lives = new Map();
    for (const rawLife of rawLives) {
        if (!isRecord(rawLife))
            return fail('invalid');
        const lifeEdition = readEdition(rawLife.edition);
        if (lifeEdition === undefined)
            return fail('invalid');
        const holder = rawLife.holder;
        if (!isKey(holder, MAX_PERSON_KEY))
            return fail('invalid');
        if (!personSet.has(holder))
            return fail('scope');
        if (lives.has(holder))
            return fail('scope');
        const lifeThrough = rawLife.through;
        if (!isSafeDay(lifeThrough))
            return fail('invalid');
        const lifePlace = rawLife.place;
        if (lifePlace !== null && typeof lifePlace !== 'string')
            return fail('invalid');
        const rawEntries = rawLife.entries;
        if (!Array.isArray(rawEntries))
            return fail('invalid');
        if (rawEntries.length > MAX_ENTRIES)
            return fail('limit');
        if (!sameEdition(lifeEdition, edition))
            return fail('scope');
        if (lifeThrough !== through)
            return fail('scope');
        if (lifePlace !== place)
            return fail('scope');
        const entries = [];
        for (const rawEntry of rawEntries) {
            if (!isRecord(rawEntry))
                return fail('invalid');
            const { id, at, kind, text } = rawEntry;
            if (!isKey(id, MAX_ENTRY_ID))
                return fail('invalid');
            if (!isSafeDay(at))
                return fail('invalid');
            // 未来条目不属于这一拍：不提前、不静默丢弃，直接判超出本拍范围。
            if (at > through)
                return fail('scope');
            if (typeof kind !== 'string' || !ENTRY_KINDS.includes(kind))
                return fail('invalid');
            if (!isFree(text, MAX_ENTRY_TEXT))
                return fail('invalid');
            entries.push({ id, at, kind: kind, text });
        }
        lives.set(holder, { edition: lifeEdition, through: lifeThrough, holder, place, entries });
    }
    if (lives.size !== people.length || rawLives.length !== people.length)
        return fail('scope');
    for (const person of people)
        if (!lives.has(person))
            return fail('scope');
    return { ok: true, value: lives };
}
/** 知识渠道映射：witness→witnessed，told→told，belief→guessed，private→本人私下记忆（unknown）。 */
function acquisitionOf(kind) {
    if (kind === 'witness')
        return 'witnessed';
    if (kind === 'told')
        return 'told';
    if (kind === 'belief')
        return 'guessed';
    return 'unknown';
}
/** 不拆代理对地截到 max 个 JS 单元，超出加省略号；只用于 atCut 适配既有 160 单元上限。 */
function clampText(text, max) {
    if (text.length <= max)
        return text;
    let out = '';
    for (const ch of text) {
        if (out.length + ch.length > max - 1)
            break;
        out += ch;
    }
    return `${out}…`;
}
/** 早先近况只描述本人先前有据的心情/打算，不是今日心意，也不加指令、评分或公式。 */
function cutItem(kind, text) {
    const prefix = kind === 'feeling' ? '早先心情：' : '早先打算：';
    const line = `${prefix}${text}`;
    if (line.length <= AT_CUT_MAX)
        return line;
    return clampText(text, AT_CUT_MAX);
}
/** Keep last chapter's receipt separate from present perceptions and beliefs. */
function priorFor(holder, carry) {
    const said = [];
    const heard = [];
    const did = [];
    const saw = [];
    for (const row of carry) {
        if (row.holder !== holder)
            continue;
        const origin = row.recognizedFrom === undefined ? {} : { recognizedFrom: row.recognizedFrom };
        switch (row.kind) {
            case 'said':
                said.push({ text: row.fragment });
                break;
            case 'did':
                did.push({ text: row.fragment });
                break;
            case 'heard':
                heard.push({ channel: 'heard', fragment: row.fragment, ...origin });
                break;
            case 'half_heard':
                heard.push({ channel: 'half_heard', fragment: row.fragment });
                break;
            case 'saw':
                saw.push({ fragment: row.fragment, ...origin });
                break;
        }
    }
    return {
        ...(said.length || heard.length ? { priorScene: { said, heard } } : {}),
        ...(did.length || saw.length ? { priorActions: { did, saw } } : {}),
    };
}
/* ------------------------------------------------------------------ */
/* 新入场路线：EntrySceneProjection 与 exchange 的最小一致性校验        */
/* ------------------------------------------------------------------ */
/** 与 A 的 requireText 同口径：非空（trim 后）且有界，不改写原文。 */
function isEntryText(value, max) {
    return typeof value === 'string' && value.length > 0 && value.length <= max && value.trim().length > 0;
}
/**
 * 校验新入场路线投影与本次 exchange 的最小一致性（只读，不改输入）：
 * - entry.people 必须与 exchange.people 同名、同序，每人有 life 对象；
 * - entry.asOf 非空（≤200），每人的 life.asOf 与 entry.asOf 相同（同一入场时点）；
 * - entry.place 非空（≤200）；
 * - entry.reach 是合法有向行（无重复、无自指、人都在场），且逐对实际可达与 exchange.reach 语义一致：
 *   exchange 缺行按旧口径即不可见、不可传；entry 缺行同样按此默认，只有实际语义一致才通过。
 * 通过时返回按人名索引的本人 life；不通过返回 undefined（调用方统一判 invalid）。
 */
export function validateEntryProjection(entry, people, reachByDirection) {
    try {
        if (!isRecord(entry))
            return undefined;
        const asOf = entry.asOf;
        if (!isEntryText(asOf, 200))
            return undefined;
        if (!isEntryText(entry.place, MAX_PLACE_KEY))
            return undefined;
        const rawPeople = entry.people;
        if (!Array.isArray(rawPeople) || rawPeople.length !== people.length)
            return undefined;
        const lives = new Map();
        for (let index = 0; index < people.length; index += 1) {
            const person = people[index];
            if (person === undefined)
                return undefined;
            const rawPerson = rawPeople[index];
            if (!isRecord(rawPerson))
                return undefined;
            if (rawPerson.name !== person)
                return undefined;
            const life = rawPerson.life;
            if (!isRecord(life))
                return undefined;
            if (life.asOf !== asOf)
                return undefined;
            if (typeof life.note !== 'string' || life.note.trim().length === 0)
                return undefined;
            for (const bucket of ['history', 'feelings', 'plans', 'doing', 'sayings', 'obligations', 'unknowns']) {
                if (!Array.isArray(life[bucket]))
                    return undefined;
            }
            lives.set(person, life);
        }
        // 不接受与投影不一致的局部位置或视听；不能从同一处所推断彼此知情。
        if (entry.space !== undefined) {
            const local = full04bProjectSpace(entry.space, people);
            if (!local.ok)
                return undefined;
            for (const row of local.value.reach) {
                const actual = reachByDirection.get(directionKey(row.from, row.to));
                if (row.sight !== (actual?.sight ?? false) || row.hearing !== (actual?.hearing ?? 'none'))
                    return undefined;
            }
        }
        const rawReach = entry.reach;
        if (!Array.isArray(rawReach))
            return undefined;
        const entryReach = new Map();
        for (const rawRow of rawReach) {
            if (!isRecord(rawRow))
                return undefined;
            const from = rawRow.from;
            const to = rawRow.to;
            if (!isKey(from, MAX_PERSON_KEY) || !isKey(to, MAX_PERSON_KEY))
                return undefined;
            if (!people.includes(from) || !people.includes(to) || from === to)
                return undefined;
            if (typeof rawRow.sight !== 'boolean')
                return undefined;
            const hearing = rawRow.hearing;
            if (hearing !== 'none' && hearing !== 'partial' && hearing !== 'clear')
                return undefined;
            const key = directionKey(from, to);
            if (entryReach.has(key))
                return undefined;
            entryReach.set(key, { sight: rawRow.sight, hearing });
        }
        for (const from of people) {
            for (const to of people) {
                if (from === to)
                    continue;
                const key = directionKey(from, to);
                const entryRow = entryReach.get(key);
                const exchangeRow = reachByDirection.get(key);
                if ((entryRow?.sight ?? false) !== (exchangeRow?.sight ?? false))
                    return undefined;
                if ((entryRow?.hearing ?? 'none') !== (exchangeRow?.hearing ?? 'none'))
                    return undefined;
            }
        }
        return lives;
    }
    catch {
        return undefined;
    }
}
/* ------------------------------------------------------------------ */
/* R1-3 明确场面变化：aftermath 的形状校验与内部索引                    */
/* ------------------------------------------------------------------ */
/** 合法有向行：与 exchange.reach 同一口径（键恰为 4、人都在场、非自指、不重复）。 */
function readReachRows(raw, people) {
    if (!Array.isArray(raw))
        return undefined;
    if (raw.length > MAX_REACH)
        return undefined;
    const personSet = new Set(people);
    const rows = [];
    const byDirection = new Map();
    for (const rawRow of raw) {
        if (!isRecord(rawRow))
            return undefined;
        const keys = Object.keys(rawRow);
        if (keys.length !== 4 || !keys.includes('from') || !keys.includes('to')
            || !keys.includes('sight') || !keys.includes('hearing'))
            return undefined;
        const from = rawRow.from;
        const to = rawRow.to;
        const sight = rawRow.sight;
        const hearing = rawRow.hearing;
        if (!isKey(from, MAX_PERSON_KEY) || !isKey(to, MAX_PERSON_KEY))
            return undefined;
        if (!personSet.has(from) || !personSet.has(to))
            return undefined;
        if (from === to)
            return undefined;
        if (typeof sight !== 'boolean')
            return undefined;
        if (hearing !== 'none' && hearing !== 'partial' && hearing !== 'clear')
            return undefined;
        const key = directionKey(from, to);
        if (byDirection.has(key))
            return undefined;
        const row = { from, to, sight, hearing };
        byDirection.set(key, row);
        rows.push(row);
    }
    return { rows, byDirection };
}
/** 读取 aftermath：只接受完整、自洽、白名单字段；任一不合返回 undefined（调用方判 invalid）。 */
function readAftermath(raw, people) {
    try {
        if (!isRecord(raw))
            return undefined;
        const allowed = ['locations', 'present', 'currentDoing', 'noticed', 'audible', 'baseReach', 'reach'];
        for (const key of Object.keys(raw))
            if (!allowed.includes(key))
                return undefined;
        const personSet = new Set(people);
        const base = readReachRows(raw['baseReach'], people);
        const after = readReachRows(raw['reach'], people);
        if (base === undefined || after === undefined)
            return undefined;
        const rawLocations = raw['locations'];
        if (!isRecord(rawLocations))
            return undefined;
        const locations = new Map();
        for (const key of Object.keys(rawLocations)) {
            if (!personSet.has(key))
                return undefined;
            const value = rawLocations[key];
            if (!isKey(value, MAX_PLACE_KEY))
                return undefined;
            locations.set(key, value);
        }
        if (locations.size !== people.length)
            return undefined;
        const readNameList = (value, self) => {
            if (!Array.isArray(value))
                return undefined;
            const out = [];
            const seen = new Set();
            for (const item of value) {
                if (!isKey(item, MAX_PERSON_KEY))
                    return undefined;
                if (!personSet.has(item) || item === self || seen.has(item))
                    return undefined;
                seen.add(item);
                out.push(item);
            }
            return out;
        };
        const rawPresent = raw['present'];
        if (!isRecord(rawPresent))
            return undefined;
        const present = new Map();
        for (const person of people) {
            const names = readNameList(rawPresent[person], person);
            if (names === undefined)
                return undefined;
            present.set(person, names);
        }
        if (Object.keys(rawPresent).some(key => !personSet.has(key)))
            return undefined;
        const rawCurrentDoing = raw['currentDoing'];
        if (!isRecord(rawCurrentDoing))
            return undefined;
        const currentDoing = new Map();
        for (const key of Object.keys(rawCurrentDoing)) {
            if (!personSet.has(key))
                return undefined;
            const value = rawCurrentDoing[key];
            if (value === null) {
                currentDoing.set(key, null);
                continue;
            }
            if (typeof value !== 'string' || value.length > MAX_AFTERMATH_DOING)
                return undefined;
            if (value.trim().length === 0) {
                currentDoing.set(key, null);
                continue;
            }
            if (!isFree(value, MAX_AFTERMATH_DOING))
                return undefined;
            currentDoing.set(key, value);
        }
        const rawNoticed = raw['noticed'];
        if (!isRecord(rawNoticed))
            return undefined;
        const noticed = new Map();
        for (const person of people) {
            const value = rawNoticed[person];
            if (!Array.isArray(value))
                return undefined;
            const rows = [];
            for (const item of value) {
                if (!isRecord(item))
                    return undefined;
                const keys = Object.keys(item);
                if (keys.length !== 3 || !keys.includes('actor') || !keys.includes('from') || !keys.includes('to')) {
                    return undefined;
                }
                const actor = item['actor'];
                const from = item['from'];
                const to = item['to'];
                if (!isKey(actor, MAX_PERSON_KEY) || !personSet.has(actor))
                    return undefined;
                if (!isKey(from, MAX_PLACE_KEY) || !isKey(to, MAX_PLACE_KEY))
                    return undefined;
                rows.push({ actor, from, to });
            }
            noticed.set(person, rows);
        }
        if (Object.keys(rawNoticed).some(key => !personSet.has(key)))
            return undefined;
        const rawAudible = raw['audible'];
        if (!isRecord(rawAudible))
            return undefined;
        const audible = new Map();
        for (const person of people) {
            const names = readNameList(rawAudible[person], person);
            if (names === undefined)
                return undefined;
            audible.set(person, names);
        }
        if (Object.keys(rawAudible).some(key => !personSet.has(key)))
            return undefined;
        return {
            locations,
            present,
            currentDoing,
            noticed,
            audible,
            baseReach: base.rows,
            baseReachByDirection: base.byDirection,
            reach: after.rows,
            reachByDirection: after.byDirection,
        };
    }
    catch {
        return undefined;
    }
}
/**
 * 校验 Exchange 并为每位人物装配独立的下一拍请求（顺序按 people）。
 *
 * 错误码口径：形状/范围坏为 invalid；人物/版/时/地错位为 scope；越权投递为 blocked；
 * 明确超量为 limit。失败只返回 {ok:false, code}，不携带正文、路径、栈或候选。
 */
export const nextRequests = (scene, lives) => buildRequests(scene, lives, []);
function buildRequests(scene, lives, carry, entry, aftermath, window) {
    const rawScene = scene;
    const rawLives = lives;
    if (!isRecord(rawScene))
        return fail('invalid');
    const edition = readEdition(rawScene.edition);
    if (edition === undefined)
        return fail('invalid');
    const through = rawScene.through;
    if (!isSafeDay(through))
        return fail('invalid');
    const place = rawScene.place;
    if (!isKey(place, MAX_PLACE_KEY))
        return fail('invalid');
    // people：非空、唯一、最多 8 人；顺序就是输出顺序。
    const rawPeople = rawScene.people;
    if (!Array.isArray(rawPeople) || rawPeople.length === 0)
        return fail('invalid');
    if (rawPeople.length > MAX_PEOPLE)
        return fail('limit');
    const people = [];
    const personSet = new Set();
    for (const person of rawPeople) {
        if (!isKey(person, MAX_PERSON_KEY))
            return fail('invalid');
        if (personSet.has(person))
            return fail('invalid');
        personSet.add(person);
        people.push(person);
    }
    // reach：有向物理上限；同一方向唯一；缺行默认不可见、不可传。
    const rawReach = rawScene.reach;
    if (!Array.isArray(rawReach))
        return fail('invalid');
    if (rawReach.length > MAX_REACH)
        return fail('limit');
    const reachByDirection = new Map();
    for (const rawRow of rawReach) {
        if (!isRecord(rawRow))
            return fail('invalid');
        const keys = Object.keys(rawRow);
        if (keys.length !== 4 || !keys.includes('from') || !keys.includes('to')
            || !keys.includes('sight') || !keys.includes('hearing'))
            return fail('invalid');
        const from = rawRow.from;
        const to = rawRow.to;
        const sight = rawRow.sight;
        const hearing = rawRow.hearing;
        if (!isKey(from, MAX_PERSON_KEY) || !isKey(to, MAX_PERSON_KEY))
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
        if (reachByDirection.has(key))
            return fail('invalid');
        reachByDirection.set(key, { from, to, sight, hearing });
    }
    // R1-3 变化后处境（仅 entry 路线）：形状不合或与 entry 路线混用一律 invalid。
    let after;
    if (aftermath !== undefined) {
        if (entry === undefined)
            return fail('invalid');
        after = readAftermath(aftermath, people);
        if (after === undefined)
            return fail('invalid');
    }
    // 第一拍 deliveries 与 entry 投影的 reach 一致性都用变化前的 baseReach 比；
    // 变化后的 reach（scene.reach = afterReach）只决定第二拍的 audible 等处境。
    const baseReachByDirection = after === undefined ? reachByDirection : after.baseReachByDirection;
    const second = window?.second;
    const secondReach = second === undefined ? undefined : readReachRows(second.reach, people);
    if (window !== undefined && (entry === undefined || !Array.isArray(window.wake) || window.wake.length === 0
        || window.wake.length > people.length || new Set(window.wake).size !== window.wake.length
        || window.wake.some(name => !personSet.has(name))))
        return fail('invalid');
    if (second !== undefined && (secondReach === undefined || !Array.isArray(second.refs)))
        return fail('invalid');
    // 新入场路线：可选 entry 投影必须与本次 exchange 同人、同序、同一入场时点，且 reach 语义一致。
    let entryLives;
    if (entry !== undefined) {
        entryLives = validateEntryProjection(entry, people, baseReachByDirection);
        if (entryLives === undefined)
            return fail('invalid');
    }
    // candidates：本拍候选取材；candidateId 唯一，actor 必须在场。
    const rawCandidates = rawScene.candidates;
    if (!Array.isArray(rawCandidates))
        return fail('invalid');
    if (rawCandidates.length > MAX_CANDIDATES)
        return fail('limit');
    const candidates = new Map();
    for (const rawCandidate of rawCandidates) {
        if (!isRecord(rawCandidate))
            return fail('invalid');
        for (const key of Object.keys(rawCandidate)) {
            if (!['candidateId', 'actor', 'outcome', 'text', 'actionText', 'privateNote'].includes(key)) {
                return fail('invalid');
            }
        }
        const candidateId = rawCandidate.candidateId;
        if (!isKey(candidateId, MAX_CANDIDATE_ID) || candidates.has(candidateId))
            return fail('invalid');
        const actor = rawCandidate.actor;
        if (!isKey(actor, MAX_PERSON_KEY))
            return fail('invalid');
        if (!personSet.has(actor))
            return fail('scope');
        const outcome = rawCandidate.outcome;
        if (outcome !== 'speak' && outcome !== 'act' && outcome !== 'propose' && outcome !== 'silent') {
            return fail('invalid');
        }
        const text = rawCandidate.text;
        if (typeof text !== 'string')
            return fail('invalid');
        if (outcome === 'silent') {
            // 沉默不带台词；也不带动作。
            if (text !== '')
                return fail('invalid');
            if (rawCandidate.actionText !== undefined && rawCandidate.actionText !== '')
                return fail('invalid');
        }
        else if (!isFree(text, MAX_CANDIDATE_TEXT)) {
            return fail('invalid');
        }
        let actionText;
        if (rawCandidate.actionText !== undefined) {
            if (typeof rawCandidate.actionText !== 'string')
                return fail('invalid');
            if (rawCandidate.actionText !== '') {
                // 同刻外显动作只属于 speak，且是要有实际内容的短文本。
                if (outcome !== 'speak' || !isFree(rawCandidate.actionText, MAX_CANDIDATE_TEXT))
                    return fail('invalid');
                actionText = rawCandidate.actionText;
            }
        }
        let privateNote;
        if (rawCandidate.privateNote !== undefined) {
            const note = rawCandidate.privateNote;
            if (typeof note !== 'string' || note.length > MAX_NOTE)
                return fail('invalid');
            if (note !== '') {
                if (outcome === 'silent' && !isFree(note, MAX_NOTE))
                    return fail('invalid');
                privateNote = note;
            }
        }
        const candidate = {
            candidateId,
            actor,
            outcome,
            text,
            ...(actionText === undefined ? {} : { actionText }),
            ...(privateNote === undefined ? {} : { privateNote }),
        };
        candidates.set(candidateId, {
            candidate,
            ...(actionText === undefined ? {} : { action: actionText }),
        });
    }
    // chosen：候选 id 的唯一子集；可空（首拍）；silent/propose 可选但不可转送。
    const rawChosen = rawScene.chosen;
    if (!Array.isArray(rawChosen))
        return fail('invalid');
    if (rawChosen.length > MAX_CHOSEN)
        return fail('limit');
    const chosen = [];
    const chosenSet = new Set();
    for (const id of rawChosen) {
        if (typeof id !== 'string' || !candidates.has(id) || chosenSet.has(id))
            return fail('invalid');
        chosenSet.add(id);
        chosen.push(id);
    }
    // deliveries：只从已选 speak/act 转送；逐条核来源、接收者、频道、reach、片段、认源。
    const rawDeliveries = rawScene.deliveries;
    if (!Array.isArray(rawDeliveries))
        return fail('invalid');
    if (rawDeliveries.length > MAX_DELIVERIES)
        return fail('limit');
    const deliveries = [];
    const routeKeys = new Set();
    for (const rawDelivery of rawDeliveries) {
        if (!isRecord(rawDelivery))
            return fail('invalid');
        for (const key of Object.keys(rawDelivery)) {
            if (!['fromCandidateId', 'toHolder', 'fragment', 'basis', 'channel', 'recognizedFrom'].includes(key)) {
                return fail('invalid');
            }
        }
        const fromCandidateId = rawDelivery.fromCandidateId;
        const toHolder = rawDelivery.toHolder;
        const fragment = rawDelivery.fragment;
        const basis = rawDelivery.basis;
        if (typeof fromCandidateId !== 'string')
            return fail('invalid');
        const found = candidates.get(fromCandidateId);
        if (found === undefined)
            return fail('invalid');
        if (!isKey(toHolder, MAX_PERSON_KEY))
            return fail('invalid');
        if (!personSet.has(toHolder))
            return fail('scope');
        if (!isFree(fragment, MAX_FRAGMENT))
            return fail('invalid');
        if (!isFree(basis, MAX_BASIS))
            return fail('invalid');
        const candidate = found.candidate;
        if (!chosenSet.has(fromCandidateId))
            return fail('blocked');
        if (candidate.outcome !== 'speak' && candidate.outcome !== 'act')
            return fail('blocked');
        const compound = candidate.outcome === 'speak' && found.action !== undefined;
        const rawChannel = rawDelivery.channel;
        if (rawChannel !== undefined && rawChannel !== 'saw' && rawChannel !== 'heard' && rawChannel !== 'half_heard') {
            // 本模块只认直接所见/所听；told/inferred 或未知频道一律拒绝。
            return fail('blocked');
        }
        if (compound && rawChannel === undefined) {
            // 同刻说与做：不许自动猜是哪一路。
            return fail('blocked');
        }
        const channel = rawChannel === undefined
            ? (candidate.outcome === 'act' ? 'saw' : 'heard')
            : rawChannel;
        const atDelivery = secondReach && second?.refs.includes(fromCandidateId) ? secondReach.byDirection : baseReachByDirection;
        const reachRow = atDelivery.get(directionKey(candidate.actor, toHolder));
        if (channel === 'heard') {
            if (candidate.outcome !== 'speak')
                return fail('blocked');
            if (reachRow?.hearing !== 'clear')
                return fail('blocked');
            if (fragment !== candidate.text)
                return fail('invalid');
        }
        else if (channel === 'half_heard') {
            if (candidate.outcome !== 'speak')
                return fail('blocked');
            if (reachRow?.hearing !== 'partial' && reachRow?.hearing !== 'clear')
                return fail('blocked');
            // 必须是非空真连续子串：不能用 half_heard 把整句发出去，也不能补全或改写。
            if (fragment.length >= candidate.text.length || !candidate.text.includes(fragment))
                return fail('invalid');
        }
        else {
            // saw：只认本人对应的外显动作文本；无动作的 speak 没有可看的动作。
            const action = candidate.outcome === 'act'
                ? candidate.text
                : (compound ? found.action : undefined);
            if (action === undefined)
                return fail('blocked');
            if (reachRow?.sight !== true)
                return fail('blocked');
            if (!action.includes(fragment))
                return fail('invalid');
        }
        let recognizedFrom;
        if (rawDelivery.recognizedFrom !== undefined) {
            const rawFrom = rawDelivery.recognizedFrom;
            if (!isKey(rawFrom, MAX_PERSON_KEY))
                return fail('invalid');
            // 只有直接听清/看见才谈得上认源；半听匿名，不认源。
            if (channel !== 'heard' && channel !== 'saw')
                return fail('blocked');
            // 只有显式给出且与这条候选的实际来源一致，才允许带名；不能是接收者本人。
            if (rawFrom !== candidate.actor || rawFrom === toHolder)
                return fail('blocked');
            recognizedFrom = rawFrom;
        }
        const route = channel === 'saw' ? 'action' : 'speech';
        const routeKey = `${fromCandidateId}\u0000${toHolder}\u0000${route}`;
        if (routeKeys.has(routeKey))
            return fail('invalid');
        routeKeys.add(routeKey);
        deliveries.push({
            fromCandidateId,
            toHolder,
            fragment,
            basis,
            channel,
            ...(recognizedFrom === undefined ? {} : { recognizedFrom }),
        });
    }
    const read = readLives(rawLives, people, personSet, edition, through, place);
    if (!read.ok)
        return read;
    const requests = [];
    for (const person of people) {
        // 先核全场，后按需投递。未唤醒的人仍在场，但不进入预检、运行端或沉默行。
        if (window !== undefined && !window.wake.includes(person))
            continue;
        const life = read.value.get(person);
        if (life === undefined)
            return fail('scope');
        // 在场：变化后（aftermath）用显式 present；否则仍只取 from→本人 sight 为真者，按 people 顺序，不含本人。
        const present = after !== undefined
            ? [...(after.present.get(person) ?? [])]
            : people.filter(other => other !== person
                && reachByDirection.get(directionKey(other, person))?.sight === true);
        // 本人已选外显：只取 chosen 中 actor===本人的 speak/act；未选/propose/silent 不进。
        const ownOutward = [];
        for (const id of chosen) {
            const found = candidates.get(id);
            if (found === undefined)
                continue;
            const candidate = found.candidate;
            if (candidate.actor !== person)
                continue;
            if (candidate.outcome === 'speak') {
                ownOutward.push({ holder: person, kind: 'speak', text: candidate.text });
                if (found.action !== undefined)
                    ownOutward.push({ holder: person, kind: 'act', text: found.action });
            }
            else if (candidate.outcome === 'act') {
                ownOutward.push({ holder: person, kind: 'act', text: candidate.text });
            }
        }
        // 本人实际感知：只取投给本人的合法转送，按 deliveries 输入顺序；basis 只作后台依据。
        const perceptions = [];
        let earlierPerceptionCount = 0;
        for (const delivery of deliveries) {
            if (delivery.toHolder !== person)
                continue;
            if (second && !second.refs.includes(delivery.fromCandidateId)) {
                if (perceptions.length !== earlierPerceptionCount)
                    return fail('invalid');
                earlierPerceptionCount += 1;
            }
            perceptions.push({
                holder: person,
                channel: delivery.channel,
                fragment: delivery.fragment,
                basis: delivery.basis,
                ...(delivery.recognizedFrom === undefined ? {} : { recognizedFrom: delivery.recognizedFrom }),
                sourceId: delivery.fromCandidateId,
            });
        }
        const entryLife = entryLives?.get(person);
        if (entryLife !== undefined) {
            // 新入场路线：只投本人 entry life（history/feelings/plans/doing/sayings/obligations/unknowns），
            // 不再从旧 Life.entries 投 knowledge/atCut（新工具给的是空 entries 的 lives）。
            // R1-4：默认 situation.doing 只 join basis !== 'unknown' 的 doing；unknown 仍完整留在 entryLife.doing。
            const doing = entryLife.doing
                .filter(item => item.basis !== 'unknown' && item.text.length > 0)
                .map(item => item.text)
                .join('；');
            const noticeRows = after?.noticed.get(person) ?? [];
            const audibleNames = after?.audible.get(person);
            const input = {
                ...priorFor(person, carry),
                actor: person,
                location: after?.locations.get(person) ?? entry?.space?.at[person] ?? place,
                present,
                ...(doing.length === 0 ? {} : { doing }),
                entryLife,
                ...(earlierPerceptionCount ? { earlierPerceptionCount } : {}),
                ...(perceptions.length === 0 ? {} : { perceptions }),
                ...(ownOutward.length === 0 ? {} : { ownOutward }),
                ...(after === undefined ? {} : {
                    ...(after.currentDoing.has(person) ? { currentDoing: after.currentDoing.get(person) ?? null } : {}),
                    ...(noticeRows.length === 0 ? {} : { noticedChanges: noticeRows }),
                    ...(audibleNames === undefined ? {} : { audible: audibleNames }),
                }),
            };
            const built = buildActorPacket(input);
            if (earlierPerceptionCount && built.packet.earlierThisScene?.items.length !== earlierPerceptionCount)
                return fail('invalid');
            if ((input.priorActions && !built.packet.priorActions) || (input.priorScene && !built.packet.priorScene)) {
                return fail('invalid');
            }
            // 形状不合的 entryLife 会被白名单拷贝整份拒绝；此时不得悄悄退回旧包继续派发。
            if (built.packet.entryLife === undefined)
                return fail('invalid');
            requests.push({ actor: person, packet: built.packet, prompt: actorPrompt(built.packet) });
            continue;
        }
        const knowledge = [];
        const recent = [];
        for (const item of life.entries) {
            if (item.kind === 'feeling' || item.kind === 'plan') {
                recent.push({ kind: item.kind, text: item.text });
                continue;
            }
            const acquisition = acquisitionOf(item.kind);
            knowledge.push({
                text: item.text,
                ...(acquisition === undefined ? {} : { acquisition }),
            });
        }
        // 只带最近三项本人早先近况（按 entries 顺序取最后三项 feeling/plan），旧条目不抹掉原 Life。
        const atCut = recent.slice(-AT_CUT_KEEP).map(item => cutItem(item.kind, item.text));
        const input = {
            ...priorFor(person, carry),
            actor: person,
            location: place,
            present,
            ...(knowledge.length === 0 ? {} : { knowledge }),
            ...(atCut.length === 0 ? {} : { atCut }),
            ...(perceptions.length === 0 ? {} : { perceptions }),
            ...(ownOutward.length === 0 ? {} : { ownOutward }),
        };
        const built = buildActorPacket(input);
        if ((input.priorActions && !built.packet.priorActions) || (input.priorScene && !built.packet.priorScene)) {
            return fail('invalid');
        }
        requests.push({ actor: person, packet: built.packet, prompt: actorPrompt(built.packet) });
    }
    return { ok: true, value: requests };
}
/** 一次本地调用的取消/超时守卫：组合 port.signal 与独立计时器。 */
function createGuard(outer, timeoutMs) {
    const controller = new AbortController();
    let resolveStopped;
    const stopped = new Promise(resolve => { resolveStopped = resolve; });
    let disposed = false;
    let timer;
    let guard;
    const onOuter = () => { guard.abort('cancelled'); };
    guard = {
        signal: controller.signal,
        stopped,
        stop: null,
        abort(reason) {
            if (guard.stop !== null)
                return;
            guard.stop = reason;
            try {
                controller.abort();
            }
            catch { /* 仅本地取消信号；不因 abort 再抛 */ }
            resolveStopped();
        },
        dispose() {
            if (disposed)
                return;
            disposed = true;
            if (timer !== undefined)
                clearTimeout(timer);
            outer.removeEventListener('abort', onOuter);
        },
    };
    if (outer.aborted) {
        guard.abort('cancelled');
    }
    else {
        outer.addEventListener('abort', onOuter, { once: true });
        timer = setTimeout(() => { guard.abort('timeout'); }, timeoutMs);
    }
    return guard;
}
/**
 * 让一次运行端调用与守卫赛跑：一旦本地超时/取消/整批失效，先返回 stopped，
 * 之后迟到的回包只被吸收，绝不当作候选；原 promise 的拒绝也已挂处理，不留未处理拒绝。
 */
async function guarded(promise, guard) {
    const settled = promise.then(value => ({ kind: 'value', value }), () => ({ kind: 'error' }));
    await Promise.race([settled, guard.stopped]);
    if (guard.stop !== null)
        return { kind: 'stopped' };
    return await settled;
}
/** 回包证据必须与本次请求一致：人、隔离级别、请求已核、实际最终消息、预检 provider。 */
function evidenceMatches(raw, actor, prompt, provider) {
    if (!isRecord(raw))
        return false;
    if (raw.actor !== actor)
        return false;
    if (raw.isolation !== 'declared-fresh')
        return false;
    if (raw.requestVerified !== true)
        return false;
    if (raw.finalMessage !== prompt)
        return false;
    if (provider === undefined || raw.provider !== provider)
        return false;
    return true;
}
/** 校验端口形状与 timeoutMs；不调用任何端口函数。 */
function portFailure(port) {
    try {
        if (typeof port !== 'object' || port === null)
            return fail('invalid');
        if (typeof port.verify !== 'function' || typeof port.issue !== 'function')
            return fail('invalid');
        const signal = port.signal;
        if (!isRecord(signal) || typeof signal.aborted !== 'boolean'
            || typeof signal.addEventListener !== 'function'
            || typeof signal.removeEventListener !== 'function')
            return fail('invalid');
        const timeoutMs = port.timeoutMs;
        if (typeof timeoutMs !== 'number' || !Number.isSafeInteger(timeoutMs) || timeoutMs <= 0)
            return fail('invalid');
        if (timeoutMs > MAX_TIMEOUT_MS)
            return fail('limit');
        return undefined;
    }
    catch {
        return fail('invalid');
    }
}
/** 把一位人物的回包归为一行：失败/超时/取消/未核/沉默/候选严格分开，错误文本一律不外传。 */
function interpretOutcome(request, rawOutcome, provider, issue, usedIds) {
    const holder = request.actor;
    if (!isRecord(rawOutcome))
        return { holder, state: 'failed' };
    const status = rawOutcome.status;
    if (status === 'timeout')
        return { holder, state: 'timeout' };
    if (status === 'cancelled')
        return { holder, state: 'cancelled' };
    if (status === 'failed')
        return { holder, state: 'failed' };
    if (status !== 'candidate')
        return { holder, state: 'failed' };
    if (!evidenceMatches(rawOutcome.evidence, holder, request.prompt, provider)) {
        return { holder, state: 'unverified' };
    }
    const validated = validateActorOutput(rawOutcome.structured);
    if ('code' in validated)
        return { holder, state: 'failed' };
    if (validated.outcome === 'silent')
        return { holder, state: 'silent' };
    let issued;
    try {
        issued = issue();
    }
    catch {
        return { holder, state: 'failed' };
    }
    if (!isKey(issued, MAX_CANDIDATE_ID) || usedIds.has(issued))
        return { holder, state: 'failed' };
    usedIds.add(issued);
    const candidate = {
        candidateId: issued,
        actor: holder,
        outcome: validated.outcome,
        text: validated.text,
        ...(validated.actionText === undefined ? {} : { actionText: validated.actionText }),
        ...(validated.privateNote === undefined ? {} : { privateNote: validated.privateNote }),
    };
    return { holder, state: 'candidate', candidate };
}
const HOST_START_EVENT_STAGE = {
    'not-started': 1,
    'start-attempted': 2,
    started: 3,
};
const HOST_START_FACT_KEYS = ['runtimeEntered', 'hostStartAttempts', 'hostStarted', 'hostStartUnknown'];
/** 进入一次 runtime.run：先记一条 unknown 槽（尚未确认启动，也还没收到 not-started）。 */
function beginHostStartSlot(facts) {
    if (facts !== undefined) {
        facts.runtimeEntered += 1;
        facts.hostStartUnknown += 1;
    }
    return { stage: 0 };
}
/**
 * 按事件推进一条槽：not-started 消去 unknown；start-attempted 记尝试；started 记确认启动
 * 并消去 unknown。只认三个合法事件；重复、迟到或逆序的回调（含 dispatchBeat 已返回之后）
 * 一律不重复累计、不回退。
 */
function noteHostStart(facts, slot, event) {
    if (facts === undefined || typeof event !== 'string' || !Object.hasOwn(HOST_START_EVENT_STAGE, event))
        return;
    const next = HOST_START_EVENT_STAGE[event];
    if (next <= slot.stage)
        return;
    const previous = slot.stage;
    slot.stage = next;
    if (next === 1) {
        facts.hostStartUnknown -= 1;
        return;
    }
    if (previous < 2)
        facts.hostStartAttempts += 1;
    if (next === 3) {
        facts.hostStarted += 1;
        if (previous !== 1)
            facts.hostStartUnknown -= 1;
    }
}
/**
 * 派发一拍：先为 people 每人造好独立请求，再逐人预检隔离、核活、限流调用运行端。
 *
 * - 预检失败/隔离声明不足/抛错的人绝不调用 runtime.run，分别记 unverified/failed。
 * - 首次 verify 为假 → 整体 {ok:false, code:'unavailable'}，不预检不调用。
 * - 发前复核为假 → 不再发起后续调用并丢本批；发后复核为假 → 丢本批（'stale'）。
 * - 真正启动前的 canStart 复核为假（可能是异步配置解析期间已知失效）→ 不启动该演员，
 *   整批置 stale 并 abort 其它在途 guard（当前 run 由运行端自行报 not-started）。
 * - port.signal 取消 → 未完成者记 'cancelled'，已完成的保留；取消后不再发起调用。
 * - 本地超时 → 记 'timeout' 并 abort 该调用 signal，迟到结果不采用、不重抽。
 * - 在途最多 3 个，人员多时按 people 顺序排队；返回行按 people 顺序。
 * - 第 8 参 facts（可写累计器）逐 run 记录进入/启动尝试/确认启动/未知；同一对象可在两拍间累计。
 *   旧调用不传 facts 时 request 形状与行结果都不变（不附带 canStart/onHostStart）。
 */
export async function dispatchBeat(scene, lives, runtime, port, carry = [], entry, aftermath, facts, window) {
    const built = buildRequests(scene, lives, carry, entry, aftermath, window);
    if (!built.ok)
        return built;
    const requests = built.value;
    if ((typeof runtime !== 'object' && typeof runtime !== 'function') || runtime === null
        || typeof runtime.preflight !== 'function' || typeof runtime.run !== 'function') {
        return fail('invalid');
    }
    const badPort = portFailure(port);
    if (badPort !== undefined)
        return badPort;
    // 可写累计器由 openBeat 在两次 dispatchBeat 之间复用：只做数值兜底，绝不重置已有累计。
    if (facts !== undefined) {
        for (const key of HOST_START_FACT_KEYS) {
            if (typeof facts[key] !== 'number' || !Number.isFinite(facts[key]))
                facts[key] = 0;
        }
    }
    const timeoutMs = port.timeoutMs;
    const outer = port.signal;
    const total = requests.length;
    const rows = new Array(total).fill(undefined);
    const allCancelled = () => {
        const value = [];
        for (const request of requests)
            value.push({ holder: request.actor, state: 'cancelled' });
        return { ok: true, value };
    };
    const collect = () => {
        const value = [];
        for (let index = 0; index < total; index += 1) {
            const row = rows[index];
            const request = requests[index];
            if (row !== undefined)
                value.push(row);
            else if (request !== undefined)
                value.push({ holder: request.actor, state: 'failed' });
        }
        return { ok: true, value };
    };
    // 核活：串行化，避免 verify 重入；抛错/非 true 一律按失效处理（不外传异常文本）。
    let verifyTail = Promise.resolve();
    const checkAlive = () => {
        const next = verifyTail.then(async () => {
            try {
                return (await port.verify()) === true;
            }
            catch {
                return false;
            }
        });
        verifyTail = next.then(() => undefined, () => undefined);
        return next;
    };
    // 取消已发生：一个调用也不发起，未完成者都是 cancelled（不当作沉默）。
    if (outer.aborted)
        return allCancelled();
    const initiallyAlive = await checkAlive();
    if (outer.aborted)
        return allCancelled();
    if (!initiallyAlive)
        return fail('unavailable');
    // 预检隔离：全部在调用运行端之前做完；逐人顺序、独立时限与取消。
    const providers = new Array(total).fill(undefined);
    let cancelled = false;
    for (let index = 0; index < total; index += 1) {
        const request = requests[index];
        if (request === undefined)
            continue;
        if (cancelled || outer.aborted) {
            cancelled = true;
            break;
        }
        const guard = createGuard(outer, timeoutMs);
        let result;
        try {
            // 端口按契约返回 Promise；这里同时接纳同步返回的替身实现，统一当作已决值。
            const pending = Promise.resolve(runtime.preflight({ actor: request.actor, signal: guard.signal }));
            result = await guarded(pending, guard);
        }
        catch {
            result = guard.stop !== null ? { kind: 'stopped' } : { kind: 'error' };
        }
        finally {
            guard.dispose();
        }
        if (guard.stop === 'cancelled') {
            cancelled = true;
            break;
        }
        if (guard.stop === 'timeout') {
            rows[index] = { holder: request.actor, state: 'timeout' };
            continue;
        }
        if (result.kind === 'stopped') {
            cancelled = true;
            break;
        }
        if (result.kind === 'error') {
            rows[index] = { holder: request.actor, state: 'failed' };
            continue;
        }
        const value = result.value;
        if (isRecord(value) && value.ok === true && value.isolation === 'declared-fresh'
            && typeof value.provider === 'string' && value.provider.length > 0
            && value.provider.length <= MAX_BASIC_LABEL) {
            providers[index] = value.provider;
        }
        else {
            rows[index] = { holder: request.actor, state: 'unverified' };
        }
    }
    if (cancelled || outer.aborted) {
        for (let index = 0; index < total; index += 1) {
            const request = requests[index];
            if (request !== undefined && rows[index] === undefined) {
                rows[index] = { holder: request.actor, state: 'cancelled' };
            }
        }
        return collect();
    }
    // 运行阶段：只调用预检通过的人；在途最多 3 个，按 people 顺序排队。
    const runnable = [];
    for (let index = 0; index < total; index += 1)
        if (rows[index] === undefined)
            runnable.push(index);
    const usedIds = new Set();
    const activeGuards = new Set();
    let nextIndex = 0;
    let active = 0;
    let launchedAny = false;
    let invalidated = null;
    let resolvedAll = false;
    let resolveAll;
    const allDone = new Promise(resolve => { resolveAll = resolve; });
    const finishIfDone = () => {
        if (resolvedAll)
            return;
        if (active === 0 && (nextIndex >= runnable.length || invalidated !== null || outer.aborted)) {
            resolvedAll = true;
            resolveAll();
        }
    };
    const abortActive = (reason) => {
        for (const guard of activeGuards)
            guard.abort(reason);
    };
    function pump() {
        if (invalidated === null && !outer.aborted) {
            while (active < MAX_IN_FLIGHT && nextIndex < runnable.length) {
                const index = runnable[nextIndex];
                nextIndex += 1;
                if (index === undefined)
                    break;
                active += 1;
                void runActor(index).then(() => undefined, () => {
                    const request = requests[index];
                    if (request !== undefined && rows[index] === undefined) {
                        rows[index] = { holder: request.actor, state: 'failed' };
                    }
                }).finally(() => {
                    active -= 1;
                    pump();
                    finishIfDone();
                });
            }
        }
        finishIfDone();
    }
    async function runActor(index) {
        const request = requests[index];
        if (request === undefined)
            return;
        const holder = request.actor;
        if (invalidated !== null)
            return;
        if (outer.aborted) {
            rows[index] = { holder, state: 'cancelled' };
            return;
        }
        // 发前复核：变为不活就不再发起（这一位及后续都不调用运行端）。
        let alive = false;
        try {
            alive = await checkAlive();
        }
        catch {
            alive = false;
        }
        if (invalidated !== null)
            return;
        if (outer.aborted) {
            rows[index] = { holder, state: 'cancelled' };
            return;
        }
        if (!alive) {
            if (invalidated === null) {
                invalidated = launchedAny ? 'stale' : 'unavailable';
                abortActive('invalidated');
                pump();
            }
            return;
        }
        const guard = createGuard(outer, timeoutMs);
        activeGuards.add(guard);
        launchedAny = true;
        // 启动前复核：即使发前 verify 已过，真正启动宿主前仍要再核一次（异步配置解析后才启动）。
        // 若此时已知失效：整批置 stale、abort 除当前外的在途 guard、返回 false 让当前运行端
        // 自己报 not-started 后返回（计数与旧包丢弃一致），并阻止后续再启动新 actor。
        const canStart = async () => {
            if (invalidated !== null || outer.aborted || guard.stop !== null)
                return false;
            let alive = false;
            try {
                alive = await checkAlive();
            }
            catch {
                alive = false;
            }
            if (invalidated !== null || outer.aborted || guard.stop !== null)
                return false;
            if (!alive) {
                invalidated = 'stale';
                for (const other of activeGuards)
                    if (other !== guard)
                        other.abort('invalidated');
                pump();
                return false;
            }
            return true;
        };
        const slot = beginHostStartSlot(facts);
        let result;
        try {
            // 旧调用（不传第 8 参 facts）的 request 形状与行为逐字不变：不添加新键。
            // 只有传了 facts 的新调用才把 canStart/onHostStart 交给运行端。
            const pending = Promise.resolve(runtime.run({
                actor: holder,
                packet: request.packet,
                prompt: request.prompt,
                signal: guard.signal,
                timeoutMs,
                ...(facts === undefined
                    ? {}
                    : { canStart, onHostStart: (event) => noteHostStart(facts, slot, event) }),
            }));
            result = await guarded(pending, guard);
        }
        catch {
            result = guard.stop !== null ? { kind: 'stopped' } : { kind: 'error' };
        }
        finally {
            activeGuards.delete(guard);
            guard.dispose();
        }
        if (guard.stop === 'invalidated')
            return;
        if (guard.stop === 'timeout') {
            rows[index] = { holder, state: 'timeout' };
            return;
        }
        if (guard.stop === 'cancelled') {
            rows[index] = { holder, state: 'cancelled' };
            return;
        }
        if (result.kind === 'error') {
            rows[index] = { holder, state: 'failed' };
            return;
        }
        if (result.kind === 'stopped') {
            rows[index] = { holder, state: 'failed' };
            return;
        }
        rows[index] = interpretOutcome(request, result.value, providers[index], () => port.issue(), usedIds);
    }
    const onOuterAbort = () => {
        abortActive('cancelled');
        pump();
        finishIfDone();
    };
    outer.addEventListener('abort', onOuterAbort, { once: true });
    pump();
    try {
        await allDone;
    }
    finally {
        outer.removeEventListener('abort', onOuterAbort);
        for (const guard of activeGuards)
            guard.abort('cancelled');
    }
    // 整批已失效：一个候选也不交回（不是把部分行当成功）。
    if (invalidated !== null)
        return fail(invalidated);
    if (outer.aborted) {
        for (let index = 0; index < total; index += 1) {
            const request = requests[index];
            if (request !== undefined && rows[index] === undefined) {
                rows[index] = { holder: request.actor, state: 'cancelled' };
            }
        }
        return collect();
    }
    // 发后复核：活着才交回本批；变了就整批作废。
    const aliveAfter = await checkAlive();
    if (outer.aborted) {
        for (let index = 0; index < total; index += 1) {
            const request = requests[index];
            if (request !== undefined && rows[index] === undefined) {
                rows[index] = { holder: request.actor, state: 'cancelled' };
            }
        }
        return collect();
    }
    if (!aliveAfter)
        return fail(launchedAny ? 'stale' : 'unavailable');
    return collect();
}
