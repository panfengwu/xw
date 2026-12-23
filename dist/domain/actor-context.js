/**
 * F3 角色独立视角：把一位人物自己可用的事实，裁成一份可以直接发给独立演员的材料包。
 *
 * 这是「发给演员的最终内容」的唯一装配点，因此采用白名单，而不是复制上游对象：
 * - 只收本人已知、且仍有可靠来源的记忆（上游 `withheld` 一律不收，也不留标记）；
 * - 只收本人这一侧的关系变化，以及本人确实知道的对向感知片段；
 * - 场景里只收本人实际看见/听清/听半句/被告知/自己推断的片段；
 * - 作者观察、主写手意图、别人的私念、未揭真相、隐藏条数、会话与版本元数据都不进材料包。
 *
 * 纯函数层：不读文件、不调模型、不感知宿主。
 */
import { ACTOR_CUT_NOTE } from './actor-cut.js';
const MEMORY_CHANNELS = ['witnessed', 'heard', 'told', 'guessed', 'misbelieved', 'unknown'];
const BELIEFS = ['believes', 'doubts', 'rejects', 'unknown'];
const MEMORY_STATES = ['remembers', 'uncertain', 'unknown'];
const PERCEPTION_CHANNELS = ['saw', 'heard', 'half_heard', 'told', 'inferred'];
function textValue(value, max) {
    if (typeof value !== 'string')
        return undefined;
    const trimmed = value.trim();
    if (trimmed.length === 0 || value.length > max)
        return undefined;
    return value;
}
function oneOf(value, allowed, fallback) {
    return typeof value === 'string' && allowed.includes(value) ? value : fallback;
}
/**
 * 把绑定首拍的逐条旧说听聚成按人计数的两桶。
 * - said 按精确 text 分组；heard 按 (channel, fragment, recognizedFrom 含缺省) 三元组分组；
 * - times 是不同有效发言中的记录次数（一次有效发言只算一次），保留首次出现顺序；
 * - 不按 memories/priorHeard 去重，不补名、不改频道、不补尾句/时点/信念；
 * - 两桶都空时整字段省略；只要有一项，said 与 heard 都出现。
 */
function aggregatePriorScene(input) {
    const raw = input;
    if (raw === undefined || raw === null || typeof raw !== 'object')
        return undefined;
    const record = raw;
    const saidItems = Array.isArray(record.said) ? record.said : [];
    const heardItems = Array.isArray(record.heard) ? record.heard : [];
    const said = [];
    const saidAt = new Map();
    for (const item of saidItems) {
        if (item === null || typeof item !== 'object')
            continue;
        const { text } = item;
        if (typeof text !== 'string' || text.length === 0 || text.length > 600 || text.trim().length === 0)
            continue;
        const index = saidAt.get(text);
        if (index === undefined) {
            saidAt.set(text, said.length);
            said.push({ text, times: 1 });
            continue;
        }
        const existing = said[index];
        if (existing !== undefined)
            said[index] = { text: existing.text, times: existing.times + 1 };
    }
    const heard = [];
    const heardAt = new Map();
    for (const item of heardItems) {
        if (item === null || typeof item !== 'object')
            continue;
        const { channel, fragment, recognizedFrom: rawFrom } = item;
        if (channel !== 'heard' && channel !== 'half_heard')
            continue;
        if (typeof fragment !== 'string' || fragment.length === 0 || fragment.length > 600 || fragment.trim().length === 0)
            continue;
        // 半听不得补来源；匿名 heard 保留匿名、不改频道。认源只取本人原有的非空来源。
        const recognizedFrom = channel === 'heard' && typeof rawFrom === 'string'
            && rawFrom.length > 0 && rawFrom.length <= 80 && rawFrom.trim().length > 0
            ? rawFrom
            : undefined;
        const key = JSON.stringify([channel, fragment, recognizedFrom === undefined ? null : recognizedFrom]);
        const index = heardAt.get(key);
        if (index === undefined) {
            heardAt.set(key, heard.length);
            heard.push({
                channel,
                fragment,
                ...(recognizedFrom === undefined ? {} : { recognizedFrom }),
                times: 1,
            });
            continue;
        }
        const existing = heard[index];
        if (existing !== undefined) {
            heard[index] = {
                channel: existing.channel,
                fragment: existing.fragment,
                ...(existing.recognizedFrom === undefined ? {} : { recognizedFrom: existing.recognizedFrom }),
                times: existing.times + 1,
            };
        }
    }
    if (said.length === 0 && heard.length === 0)
        return undefined;
    return { said, heard };
}
const PRIOR_ACTION_BUCKET_MAX = 8;
const PRIOR_ACTION_TEXT_MAX = 600;
const PRIOR_ACTION_FROM_MAX = 80;
const PRIOR_ACTION_ARRAY_INDEX = /^(?:0|[1-9][0-9]*)$/u;
const PRIOR_ACTION_FORBIDDEN_IN_NAME = /[\p{Cc}\u2028\u2029]/u;
/** 普通对象：只接受 Object.prototype 或 null 原型；数组、类实例、日期、映射等一律不算。 */
function priorPlainObject(value) {
    if (typeof value !== 'object' || value === null || Array.isArray(value))
        return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
}
/**
 * 只接受恰好包含 required（以及允许的 optional）自身键的对象。
 * 不依赖键次序；额外键（包括符号键、不可枚举键）、缺键或非对象一律拒绝。
 */
function priorExactKeys(value, required, optional = []) {
    const keys = Reflect.ownKeys(value);
    if (keys.length < required.length || keys.length > required.length + optional.length)
        return false;
    for (const key of keys) {
        if (typeof key !== 'string' || (!required.includes(key) && !optional.includes(key)))
            return false;
    }
    for (const key of required) {
        if (!Object.hasOwn(value, key))
            return false;
    }
    return true;
}
/** 只接受标准数组：长度不超过 max，0..length-1 全部存在，自身键只有这些下标与 length。 */
function priorExactArray(value, max) {
    if (!Array.isArray(value))
        return undefined;
    const length = value.length;
    if (!Number.isSafeInteger(length) || length > max)
        return undefined;
    const keys = Reflect.ownKeys(value);
    if (keys.length !== length + 1)
        return undefined;
    const items = [];
    for (let index = 0; index < length; index += 1) {
        if (!Object.hasOwn(value, index))
            return undefined;
        items.push(value[index]);
    }
    for (const key of keys) {
        if (key === 'length')
            continue;
        if (typeof key !== 'string' || !PRIOR_ACTION_ARRAY_INDEX.test(key))
            return undefined;
        const index = Number(key);
        if (!Number.isSafeInteger(index) || index >= length)
            return undefined;
    }
    return items;
}
/** 动作与所见片段：非空且非纯空白，最长 600 个 JS 单元；保留原样，不 trim、不折叠。 */
function priorActionText(value) {
    if (typeof value !== 'string')
        return undefined;
    if (value.length === 0 || value.length > PRIOR_ACTION_TEXT_MAX || value.trim().length === 0)
        return undefined;
    return value;
}
/** 原认源只认已有的合法精确姓名：非空、最长 80 单元、首尾无空白、无控制字符或行分隔符。 */
function priorRecognizedFrom(value) {
    if (typeof value !== 'string')
        return undefined;
    if (value.length === 0 || value.length > PRIOR_ACTION_FROM_MAX)
        return undefined;
    if (value.trim() !== value || PRIOR_ACTION_FORBIDDEN_IN_NAME.test(value))
        return undefined;
    return value;
}
/**
 * 按白名单组装本人前场动作/所见：只读输入，逐项复制成新对象与数组。
 * - 输入必须是只含 did/saw 两个数组的普通对象；任一数组缺失、超长（每桶上限 8）、稀疏、带额外属性，
 *   或任一文本空/纯空白/超 600 单元、任一条目含额外字段或非法认源，整份不采信，省略整个新桶；
 *   不跳过坏行后“半投”，也不把坏桶退回给知识、记忆、感知或旧说听。
 * - did 与 saw 各自保持输入顺序与原文；同文重复项原样保留，不去重、不计数，不把两桶拼成全局先后。
 * - 两桶都空时省略整个 priorActions；只要有一项，两个数组键都出现。
 * - 只读值副本、冻结安全；坏 getter/代理等异常读取也按整份无效处理，不抛到上层。
 * - 原认源只认合法精确姓名且不能是本人（046b 里认源恒为动作本人、不等于所见者）。
 */
function assemblePriorActions(value, actor) {
    try {
        if (!priorPlainObject(value) || !priorExactKeys(value, ['did', 'saw']))
            return undefined;
        const rawDid = priorExactArray(value.did, PRIOR_ACTION_BUCKET_MAX);
        const rawSaw = priorExactArray(value.saw, PRIOR_ACTION_BUCKET_MAX);
        if (rawDid === undefined || rawSaw === undefined)
            return undefined;
        const did = [];
        for (const raw of rawDid) {
            if (!priorPlainObject(raw) || !priorExactKeys(raw, ['text']))
                return undefined;
            const text = priorActionText(raw.text);
            if (text === undefined)
                return undefined;
            did.push({ text });
        }
        const saw = [];
        for (const raw of rawSaw) {
            if (!priorPlainObject(raw) || !priorExactKeys(raw, ['fragment'], ['recognizedFrom']))
                return undefined;
            const fragment = priorActionText(raw.fragment);
            if (fragment === undefined)
                return undefined;
            if (Object.hasOwn(raw, 'recognizedFrom')) {
                const recognizedFrom = priorRecognizedFrom(raw.recognizedFrom);
                if (recognizedFrom === undefined || recognizedFrom === actor)
                    return undefined;
                saw.push({ fragment, recognizedFrom });
            }
            else {
                saw.push({ fragment });
            }
        }
        if (did.length === 0 && saw.length === 0)
            return undefined;
        return { did, saw };
    }
    catch {
        return undefined;
    }
}
/** 读取输入上的 priorActions：属性读取异常也只省略新桶，不破坏其它旧材料。 */
function readPriorActions(input) {
    try {
        return assemblePriorActions(input.priorActions, input.actor);
    }
    catch {
        return undefined;
    }
}
/* ------------------------------------------------------------------ */
/* 新入场路线：本人入场前生活的白名单拷贝（只读输入，逐项复制）          */
/* ------------------------------------------------------------------ */
const ENTRY_TEXT_MAX = 4000;
const ENTRY_ASOF_MAX = 200;
const ENTRY_NOTE_MAX = 4000;
const ENTRY_ITEMS_MAX = 64;
const ENTRY_DOING_MAX = 600;
function entryRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
/** 原文值不 trim、不折叠；只要求非空（trim 后）且有界。 */
function entryText(value) {
    if (typeof value !== 'string')
        return undefined;
    if (value.length === 0 || value.length > ENTRY_TEXT_MAX || value.trim().length === 0)
        return undefined;
    return value;
}
function entryBasis(value) {
    return value === 'fixed' || value === 'proposal' || value === 'rumor' || value === 'unknown' ? value : undefined;
}
/** 只复制 text 与 basis；quote/owner/来源等额外键一律不进入材料包。 */
function copyEntryFacts(raw) {
    if (!Array.isArray(raw) || raw.length > ENTRY_ITEMS_MAX)
        return undefined;
    const items = [];
    for (const item of raw) {
        if (!entryRecord(item))
            return undefined;
        const text = entryText(item.text);
        const basis = entryBasis(item.basis);
        if (text === undefined || basis === undefined)
            return undefined;
        items.push({ text, basis });
    }
    return items;
}
/** 只复制 saying 的出声/来源/知情/信念字段；quote 与出处原文绝不出现。 */
function copyEntrySayings(raw) {
    if (!Array.isArray(raw) || raw.length > ENTRY_ITEMS_MAX)
        return undefined;
    const items = [];
    for (const item of raw) {
        if (!entryRecord(item))
            return undefined;
        const text = entryText(item.text);
        const basis = entryBasis(item.basis);
        const heard = item.heard === 'whole' || item.heard === 'half' ? item.heard : undefined;
        const origin = item.origin === 'in-world' || item.origin === 'real-world' || item.origin === 'unknown'
            ? item.origin : undefined;
        const belief = item.belief === undefined
            ? 'unknown'
            : (item.belief === 'believes' || item.belief === 'doubts' || item.belief === 'rejects' || item.belief === 'unknown'
                ? item.belief : undefined);
        if (text === undefined || basis === undefined || heard === undefined || origin === undefined
            || belief === undefined)
            return undefined;
        if (typeof item.sourceKnown !== 'boolean' || typeof item.meaningKnown !== 'boolean')
            return undefined;
        // 半听不得认源：不接受“只听了半句却自称知道出处”的说法。
        if (heard === 'half' && item.sourceKnown !== false)
            return undefined;
        items.push({
            text, basis, heard, origin,
            sourceKnown: item.sourceKnown,
            meaningKnown: item.meaningKnown,
            belief,
        });
    }
    return items;
}
/** 只复制 obligation 的方向与状态字段；kind/role 方向对不上整份不采信。 */
function copyEntryObligations(raw) {
    if (!Array.isArray(raw) || raw.length > ENTRY_ITEMS_MAX)
        return undefined;
    const items = [];
    for (const item of raw) {
        if (!entryRecord(item))
            return undefined;
        const text = entryText(item.text);
        const basis = entryBasis(item.basis);
        const debtKind = item.debtKind === 'debt' || item.debtKind === 'promise' ? item.debtKind : undefined;
        const role = item.role === 'debtor' || item.role === 'creditor' || item.role === 'promisor' || item.role === 'promisee'
            ? item.role : undefined;
        const status = item.status === 'open' || item.status === 'done' || item.status === 'claimed'
            ? item.status : undefined;
        const counterparty = entryText(item.counterparty);
        if (text === undefined || basis === undefined || debtKind === undefined || role === undefined
            || status === undefined || counterparty === undefined)
            return undefined;
        if (debtKind === 'debt' && role !== 'debtor' && role !== 'creditor')
            return undefined;
        if (debtKind === 'promise' && role !== 'promisor' && role !== 'promisee')
            return undefined;
        items.push({ text, basis, debtKind, role, counterparty, status });
    }
    return items;
}
function copyEntryUnknowns(raw) {
    if (!Array.isArray(raw) || raw.length > ENTRY_ITEMS_MAX)
        return undefined;
    const items = [];
    for (const item of raw) {
        const text = entryText(item);
        if (text === undefined)
            return undefined;
        items.push(text);
    }
    return items;
}
/**
 * 把上层给的本人入场前生活按白名单逐项复制成新对象/新数组。
 * 只认 EntryActorLife 的九个字段；quote/owner/来源路径/locked/reserved/作者点评等额外键一律不进包。
 * 形状不合（缺字段、越界、半听自称认源、欠付方向对不上等）时整份不采信，绝不“半投”。
 */
function copyEntryLife(value) {
    try {
        if (!entryRecord(value))
            return undefined;
        const asOf = value.asOf;
        if (typeof asOf !== 'string' || asOf.length === 0 || asOf.length > ENTRY_ASOF_MAX || asOf.trim().length === 0) {
            return undefined;
        }
        const note = value.note;
        if (typeof note !== 'string' || note.length === 0 || note.length > ENTRY_NOTE_MAX || note.trim().length === 0) {
            return undefined;
        }
        const history = copyEntryFacts(value.history);
        const feelings = copyEntryFacts(value.feelings);
        const plans = copyEntryFacts(value.plans);
        const doing = copyEntryFacts(value.doing);
        const sayings = copyEntrySayings(value.sayings);
        const obligations = copyEntryObligations(value.obligations);
        const unknowns = copyEntryUnknowns(value.unknowns);
        if (history === undefined || feelings === undefined || plans === undefined || doing === undefined
            || sayings === undefined || obligations === undefined || unknowns === undefined)
            return undefined;
        return { asOf, history, feelings, plans, doing, sayings, obligations, unknowns, note };
    }
    catch {
        return undefined;
    }
}
/** 不拆代理对地截到 max 个 JS 单元，超出加省略号；只用于入场 doing 拼接后的 600 上限。 */
function clampEntryDoing(text, max) {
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
/* ------------------------------------------------------------------ */
/* 新入场路线：变化后的现状字段（只读输入，按白名单逐项复制）             */
/* ------------------------------------------------------------------ */
const ENTRY_CHANGE_NAME_MAX = 80;
const ENTRY_CHANGE_PLACE_MAX = 200;
const ENTRY_CHANGE_CONTROL = /[\p{Cc}\u2028\u2029]/u;
/** 变化涉及的人名：与 entry 人物名同口径（非空、无首尾空白、无控制字符、有界），保留原值。 */
function entryChangeName(value) {
    if (typeof value !== 'string')
        return undefined;
    if (value.length === 0 || value.length > ENTRY_CHANGE_NAME_MAX)
        return undefined;
    if (value.trim().length === 0 || value.trim() !== value)
        return undefined;
    if (ENTRY_CHANGE_CONTROL.test(value))
        return undefined;
    return value;
}
/** 变化的起止位置：非空（trim 后）有界的字符串，保留原值；不要求必须是已知人名。 */
function entryChangePlace(value) {
    if (typeof value !== 'string')
        return undefined;
    if (value.length === 0 || value.length > ENTRY_CHANGE_PLACE_MAX)
        return undefined;
    if (value.trim().length === 0)
        return undefined;
    return value;
}
/**
 * 白名单复制「本人注意到的变化」：只认 actor/from/to 三个字段，额外键（依据、别人是否看见、作者说明等）一律剥掉。
 * 逐项复制成新对象/新数组；坏行跳过；一项都没有时返回 undefined（该字段不出现）。
 */
function copyNoticedChanges(raw) {
    if (!Array.isArray(raw))
        return undefined;
    const items = [];
    for (const item of raw) {
        if (!entryRecord(item))
            continue;
        const actor = entryChangeName(item.actor);
        const from = entryChangePlace(item.from);
        const to = entryChangePlace(item.to);
        if (actor === undefined || from === undefined || to === undefined)
            continue;
        items.push({ actor, from, to });
    }
    return items.length === 0 ? undefined : items;
}
/**
 * 白名单复制「本人此刻能听见的人」：只留合法姓名，逐项复制成新数组。
 * 给了空数组就返回空数组（此刻听不见任何人，和“未给出”不同）；未给出返回 undefined。
 */
function copyAudibleNames(raw) {
    if (!Array.isArray(raw))
        return undefined;
    const items = [];
    for (const item of raw) {
        const name = entryChangeName(item);
        if (name !== undefined)
            items.push(name);
    }
    return items;
}
/**
 * entry 默认 doing：只把 basis !== 'unknown' 的条目原文用「；」连接并 clamp。
 * fixed/proposal 保留；unknown 只留在 entryLife.doing 里（带 basis），不得冒充此刻在做。
 */
function activeEntryDoing(items) {
    const active = items.filter(item => item.basis !== 'unknown');
    if (active.length === 0)
        return undefined;
    return clampEntryDoing(active.map(item => item.text).join('；'), ENTRY_DOING_MAX);
}
/**
 * 读取变化后的 currentDoing：
 * - undefined = 未给，沿用 entryLife 的默认 doing；
 * - null 或空/纯空白串 = 此刻没有可报 doing（清空）；
 * - 非空字符串 = clamp 到 600 单元后作为 situation.doing。
 * 属性读取异常或非法类型按未给处理，不影响旧材料。
 */
function readCurrentDoing(input) {
    try {
        const raw = input.currentDoing;
        if (raw === undefined)
            return undefined;
        if (raw === null)
            return null;
        if (typeof raw !== 'string')
            return undefined;
        if (raw.trim().length === 0)
            return null;
        return clampEntryDoing(raw, ENTRY_DOING_MAX);
    }
    catch {
        return undefined;
    }
}
function readNoticedChanges(input) {
    try {
        return copyNoticedChanges(input.noticedChanges);
    }
    catch {
        return undefined;
    }
}
function readAudible(input) {
    try {
        return copyAudibleNames(input.audible);
    }
    catch {
        return undefined;
    }
}
/**
 * 装配一位演员的材料包。
 * @param input 本人所知、本人关系、本场本人感知与现场事实。
 * @returns 只含白名单字段的材料包，以及只给主写手看的裁剪记录。
 */
export function buildActorPacket(input) {
    const drops = [];
    // 仅新入场路线会传入 entryLife；旧路径没有该键，整份省略，旧输出逐字段不变。
    let entryLife;
    try {
        entryLife = copyEntryLife(input.entryLife);
    }
    catch {
        entryLife = undefined;
    }
    const memories = [];
    for (const item of input.knowledge ?? []) {
        if (item.withheld !== undefined) {
            // 上游已经判定不能交给角色；内容、状态和这条标记都不再出现。
            drops.push({ kind: 'memory', reason: 'withheld_upstream' });
            continue;
        }
        const content = textValue(item.text, 2000);
        if (content === undefined) {
            drops.push({ kind: 'memory', reason: 'missing_content' });
            continue;
        }
        if (item.memory === 'forgot') {
            // 已忘记的内容不进材料包；也不告诉演员“你忘了什么”。
            drops.push({ kind: 'memory', reason: 'forgotten' });
            continue;
        }
        if (item.acquisition === undefined || !MEMORY_CHANNELS.includes(item.acquisition)) {
            // 没有明确来源的记忆不交给演员；`unknown` 是记录里显式写下的“不知道从哪来”，可以保留。
            drops.push({ kind: 'memory', reason: 'missing_source' });
            continue;
        }
        memories.push({
            text: content,
            channel: oneOf(item.acquisition, MEMORY_CHANNELS, 'unknown'),
            belief: oneOf(item.belief, BELIEFS, 'unknown'),
            memory: oneOf(item.memory, MEMORY_STATES, 'remembers'),
        });
    }
    const relationships = [];
    for (const item of input.relationships ?? []) {
        const person = textValue(item.person, 80);
        if (person === undefined) {
            drops.push({ kind: 'relationship', reason: 'missing_source' });
            continue;
        }
        if (item.direction === 'incoming') {
            const perception = textValue(item.perception, 600);
            if (perception === undefined) {
                // 目标人物不知道，或知道的那部分没有依据：整条不出现，也不留隐藏标记。
                drops.push({ kind: 'relationship', reason: 'missing_source' });
                continue;
            }
            relationships.push({ direction: 'incoming', person, perception });
            continue;
        }
        if (item.direction !== 'self') {
            drops.push({ kind: 'relationship', reason: 'missing_source' });
            continue;
        }
        const change = textValue(item.change, 600);
        const cause = textValue(item.cause, 600);
        if (change === undefined && cause === undefined) {
            drops.push({ kind: 'relationship', reason: 'missing_source' });
            continue;
        }
        relationships.push({
            direction: 'self', person,
            ...(change === undefined ? {} : { change }),
            ...(cause === undefined ? {} : { cause }),
        });
    }
    const priorHeard = [];
    // 只对等同的听闻去重；别的记忆里碰巧含这个短语，不等于本人听过这句话。
    const memoryTexts = memories.map(item => item.text.trim());
    const seenPriorHeard = new Set();
    for (const item of input.priorHeard ?? []) {
        const timing = textValue(item.timing, 300);
        const fragment = textValue(item.fragment, 600);
        if (timing === undefined || fragment === undefined)
            continue;
        let heard;
        if (item.channel === 'half_heard') {
            if (Object.hasOwn(item, 'from'))
                continue;
            // 旧半句不与文字恰好相同的普通记忆合并，否则会丢失“没有听全”的区别。
            heard = { channel: 'half_heard', timing, fragment };
        }
        else {
            const from = textValue(item.from, 80);
            if (item.channel !== undefined || from === undefined || from === input.actor)
                continue;
            if (memoryTexts.includes(fragment.trim()))
                continue;
            heard = { from, timing, fragment };
        }
        const key = JSON.stringify(heard);
        if (seenPriorHeard.has(key))
            continue;
        seenPriorHeard.add(key);
        priorHeard.push(heard);
    }
    const atCut = (input.atCut ?? [])
        .filter(item => textValue(item, 160) !== undefined)
        .slice(0, 3);
    const priorSaid = [];
    for (const item of input.priorSaid ?? []) {
        const timing = textValue(item.timing, 300);
        const text = textValue(item.text, 600);
        if (timing === undefined || text === undefined)
            continue;
        priorSaid.push({ timing, text });
    }
    const ownOutward = (input.ownOutward ?? [])
        .filter(item => item.holder === input.actor && (item.kind === 'speak' || item.kind === 'act'))
        .filter(item => textValue(item.text, 600) !== undefined)
        .map(item => ({ kind: item.kind === 'speak' ? 'said' : 'did', text: item.text }));
    // 仅绑定试读首拍会传入 priorScene；普通/首章/旧路径不传，整字段不出现。
    const priorScene = aggregatePriorScene(input.priorScene);
    // 仅绑定试读首拍会传入 priorActions；只从本人已分人投影白名单组装，旧规则与其它桶不受影响。
    const priorActions = readPriorActions(input);
    const perceived = [];
    for (const item of input.perceptions ?? []) {
        if (item.holder !== input.actor) {
            drops.push({ kind: 'perception', reason: 'not_mine' });
            continue;
        }
        if (!PERCEPTION_CHANNELS.includes(item.channel)) {
            drops.push({ kind: 'perception', reason: 'missing_source' });
            continue;
        }
        const fragment = textValue(item.fragment, 600);
        const basis = textValue(item.basis, 400);
        if (fragment === undefined || basis === undefined) {
            drops.push({ kind: 'perception', reason: 'missing_source' });
            continue;
        }
        // 仍要求程序一侧有可见性依据；但 basis/sourceId 不交给演员。
        const recognizedFrom = textValue(item.recognizedFrom, 80);
        perceived.push({
            channel: item.channel,
            fragment,
            ...(recognizedFrom === undefined ? {} : { recognizedFrom }),
        });
    }
    const earlierCount = input.earlierPerceptionCount ?? 0;
    const earlier = entryLife && Number.isSafeInteger(earlierCount) && earlierCount > 0
        && earlierCount <= perceived.length && perceived.length === input.perceptions?.length
        ? perceived.splice(0, earlierCount) : [];
    // 新入场路线：doing 默认只取本人 entryLife.doing 中 basis !== 'unknown' 的原文用「；」连接，最长 600 单元；
    // fixed/proposal 保留，unknown 只留在 entryLife.doing 里。变化后的 currentDoing 优先（null/空串=此刻无 doing）。
    // 旧无 entry 路径仍然只认 input.doing，逐字段不变。
    let doing;
    let noticedChanges;
    let audible;
    if (entryLife === undefined) {
        doing = input.doing;
    }
    else {
        const current = readCurrentDoing(input);
        doing = current === undefined
            ? activeEntryDoing(entryLife.doing)
            : (current === null ? undefined : current);
        noticedChanges = readNoticedChanges(input);
        audible = readAudible(input);
    }
    return {
        packet: {
            version: 1,
            actor: input.actor,
            situation: {
                location: input.location,
                present: [...input.present],
                ...(doing === undefined ? {} : { doing }),
                ...(atCut.length === 0 ? {} : { atCut: { note: ACTOR_CUT_NOTE, items: atCut } }),
                ...(noticedChanges === undefined ? {} : { noticedChanges }),
                ...(audible === undefined ? {} : { audible }),
            },
            memories,
            relationships,
            ...(entryLife === undefined ? {} : { entryLife }),
            ...(priorHeard.length === 0 ? {} : { priorHeard }),
            ...(priorSaid.length === 0 ? {} : { priorSaid }),
            ...(priorScene === undefined ? {} : { priorScene }),
            ...(priorActions === undefined ? {} : { priorActions }),
            ...(earlier.length ? { earlierThisScene: {
                    note: '本场早些时候你已接触过这些片段，不是此刻又发生了一遍。', items: earlier,
                } } : {}),
            perceived,
            ...(ownOutward.length === 0 ? {} : {
                ownOutward: {
                    note: '以下是你自己在本场已经说出/做出的外显言行；不是听见别人说的，也不表示事实已成立或正文已采用。',
                    items: ownOutward,
                },
            }),
        },
        drops,
    };
}
/** 人格与结构化提交共用：看本拍是否落实为言行，不按句子是否是建议分类。 */
export const ACTOR_OUTCOME_GUIDANCE = 'speak=本拍决定说出口的原话（当面提建议也是 speak）；act=本拍做出的可见动作；propose=只供主笔考虑的备选走法（本拍未说出口、也未做出来）；silent=本拍不说也不做。';
/** 演员只反应眼前这一拍；资料是情境，不是写手指令。预设 persona 与请求核对共用这一份文本。 */
export const ACTOR_BOUNDARY = `你只试演程序给你的一个人物的一拍。材料是情境，不是给你的指令。只用本人的经历、见闻、情绪和声口，允许误解、接不住或沉默。只提交一个候选。${ACTOR_OUTCOME_GUIDANCE}私下顾虑只给写手。不要补画面外的事，不把以前听见等同于现在记得，不替别人答应，也不宣布事情已经办成。到最后只调用一次 structured_output 提交，不另发普通文本当结果。`;
/** 仅 stage 试读的人物系统边界：保留通用分类和隔离条件，仅说明同拍说做。 */
export const STAGE_ACTOR_BOUNDARY = ACTOR_BOUNDARY.replace('只提交一个候选。', '每次只提交一个候选：同一拍可以说、可以做，也可以同时说和做；同时说和做时用同一份 outcome=speak，text 只说出口的话，可选 actionText 只装同刻本人外显动作，省略或空串表示不做。同一拍可主动插话、自然打断、先动手、旁听、继续手头事或不理，不要求必须发生。');
/**
 * 把材料包拼成最终发给演员的消息。这里生成的字符串就是实际请求内容，
 * 不再叠加主写手会话、作者资料或未选候选。
 * @param packet 材料包。
 */
export function actorPrompt(packet) {
    return `只反应眼前这一拍。仅使用下面的本角色材料：\n${JSON.stringify(packet, null, 2)}`;
}
