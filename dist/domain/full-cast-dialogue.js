/**
 * 全线 05A｜全人物对白的最小版本记录与正文引语核对。
 *
 * 只保存作者/主笔明确保留的已选发言：说话人、完整实说、实际实听片段、稳定顺序身份。
 * “发生过”与“读者看到”分开：正文可以原句、插叙、只展示一部分或完全不展示；
 * 正文展示片段只用来核对归属与顺序，不改写实说，也不为在场者补听。
 *
 * 本模块不依赖 Node 或宿主：领域纯函数，便于单元测试与跨层复用。
 */
const MAX_EVENTS = 64;
const MAX_QUOTES_PER_EVENT = 16;
const MAX_TEXT = 600;
const MAX_NAME = 80;
// 最多 8 人、按需三拍；每句最多 7 个实听者。留足正常预算下的总条目，不靠静默截断。
const MAX_ITEMS = 512;
const CONTROL_PATTERN = /[\p{Cc}\u2028\u2029]/u;
const EVENT_KEYS = ['eventId', 'order', 'beat', 'speaker', 'text', 'heard'];
const HEARD_REQUIRED = ['holder', 'channel', 'fragment'];
const HEARD_OPTIONAL = ['recognizedFrom'];
const VERSION_KEYS = ['version', 'speechId', 'briefId', 'events', 'quotes'];
const QUOTE_KEYS = ['eventId', 'fragments'];
const MAPPING_KEYS = ['speechId', 'events'];
const DECISION_KEYS = ['eventId', 'decision', 'quotes'];
const HEARD_STATES = ['heard', 'half_heard'];
const DECISIONS = ['keep', 'cancel', 'undecided'];
const QUOTE_PAIRS = {
    '“': '”',
    '‘': '’',
    '「': '」',
    '『': '』',
    '"': '"',
};
export function isDialogueDecision(value) {
    return typeof value === 'string' && DECISIONS.includes(value);
}
function isPlainRecord(value) {
    if (typeof value !== 'object' || value === null || Array.isArray(value))
        return false;
    try {
        const prototype = Object.getPrototypeOf(value);
        return prototype === Object.prototype || prototype === null;
    }
    catch {
        return false;
    }
}
function hasExactKeys(value, required, optional = []) {
    const keys = Object.keys(value);
    return required.every(key => Object.hasOwn(value, key))
        && keys.every(key => required.includes(key) || optional.includes(key));
}
function isCleanKey(value, max = 200) {
    return typeof value === 'string' && value.length > 0 && value.length <= max
        && value.trim() === value && !CONTROL_PATTERN.test(value);
}
function isFreeText(value, max = MAX_TEXT) {
    return typeof value === 'string' && value.length > 0 && value.length <= max
        && value.trim().length > 0 && !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u2028\u2029]/u.test(value);
}
function cloneHeard(item) {
    return item.recognizedFrom === undefined
        ? { holder: item.holder, channel: item.channel, fragment: item.fragment }
        : { holder: item.holder, channel: item.channel, fragment: item.fragment, recognizedFrom: item.recognizedFrom };
}
function cloneEvent(item) {
    return {
        eventId: item.eventId,
        order: item.order,
        beat: item.beat,
        speaker: item.speaker,
        text: item.text,
        heard: item.heard.map(cloneHeard),
    };
}
function cloneVersion(record) {
    return {
        version: 1,
        speechId: record.speechId,
        briefId: record.briefId,
        events: record.events.map(cloneEvent),
        quotes: record.quotes.map(item => ({ eventId: item.eventId, fragments: [...item.fragments] })),
    };
}
function parseHeard(raw) {
    if (!isPlainRecord(raw) || !hasExactKeys(raw, HEARD_REQUIRED, HEARD_OPTIONAL))
        return undefined;
    const holder = raw.holder;
    const channel = raw.channel;
    const fragment = raw.fragment;
    if (!isCleanKey(holder, MAX_NAME) || typeof channel !== 'string' || !HEARD_STATES.includes(channel)
        || !isFreeText(fragment, MAX_TEXT))
        return undefined;
    if (Object.hasOwn(raw, 'recognizedFrom')) {
        const recognizedFrom = raw.recognizedFrom;
        if (channel !== 'heard' || !isCleanKey(recognizedFrom, MAX_NAME) || recognizedFrom === holder)
            return undefined;
        return { holder, channel: channel, fragment, recognizedFrom };
    }
    return { holder, channel: channel, fragment };
}
function parseEvent(raw) {
    if (!isPlainRecord(raw) || !hasExactKeys(raw, EVENT_KEYS))
        return undefined;
    const eventId = raw.eventId;
    const order = raw.order;
    const beat = raw.beat;
    const speaker = raw.speaker;
    const text = raw.text;
    if (!isCleanKey(eventId, 80) || typeof order !== 'number' || !Number.isSafeInteger(order) || order < 1
        || typeof beat !== 'number' || !Number.isSafeInteger(beat) || beat < 1
        || !isCleanKey(speaker, MAX_NAME) || !isFreeText(text, MAX_TEXT))
        return undefined;
    if (!Array.isArray(raw.heard) || raw.heard.length > MAX_ITEMS)
        return undefined;
    const heard = [];
    const holders = new Set();
    for (const item of raw.heard) {
        const parsed = parseHeard(item);
        if (parsed === undefined)
            return undefined;
        if (holders.has(parsed.holder))
            return undefined;
        holders.add(parsed.holder);
        if (!text.includes(parsed.fragment))
            return undefined;
        if (parsed.recognizedFrom !== undefined && parsed.recognizedFrom !== speaker)
            return undefined;
        heard.push(parsed);
    }
    return { eventId, order, beat, speaker, text, heard };
}
/** 严格解析存储/回执中的版本记录；形状、顺序、引语与听闻一致性都在这里复核。 */
export function parseDialogueVersion(raw) {
    if (!isPlainRecord(raw) || !hasExactKeys(raw, VERSION_KEYS))
        return undefined;
    if (raw.version !== 1)
        return undefined;
    const speechId = raw.speechId;
    const briefId = raw.briefId;
    if (!isCleanKey(speechId, 200) || !isCleanKey(briefId, 200))
        return undefined;
    if (!Array.isArray(raw.events) || raw.events.length > MAX_EVENTS)
        return undefined;
    const events = [];
    const ids = new Set();
    let lastOrder = 0;
    let itemCount = 0;
    for (const row of raw.events) {
        const event = parseEvent(row);
        if (event === undefined)
            return undefined;
        if (ids.has(event.eventId) || event.order <= lastOrder)
            return undefined;
        ids.add(event.eventId);
        lastOrder = event.order;
        itemCount += 1 + event.heard.length;
        if (itemCount > MAX_ITEMS)
            return undefined;
        events.push(event);
    }
    if (!Array.isArray(raw.quotes) || raw.quotes.length > events.length)
        return undefined;
    const quotes = [];
    const quoted = new Set();
    for (const row of raw.quotes) {
        if (!isPlainRecord(row) || !hasExactKeys(row, QUOTE_KEYS))
            return undefined;
        const eventId = row.eventId;
        if (!isCleanKey(eventId, 80) || quoted.has(eventId))
            return undefined;
        const event = events.find(item => item.eventId === eventId);
        if (event === undefined)
            return undefined;
        if (!Array.isArray(row.fragments) || row.fragments.length === 0 || row.fragments.length > MAX_QUOTES_PER_EVENT) {
            return undefined;
        }
        const fragments = [];
        let cursor = 0;
        for (const fragment of row.fragments) {
            if (!isFreeText(fragment, MAX_TEXT))
                return undefined;
            const at = event.text.indexOf(fragment, cursor);
            if (at < 0)
                return undefined;
            cursor = at + fragment.length;
            fragments.push(fragment);
        }
        quoted.add(eventId);
        quotes.push({ eventId, fragments });
    }
    // 正常生成的记录按事件发生顺序排列；解析旧/坏数据时要求引语也按事件顺序，不能倒叙。
    const order = new Map(events.map((event, index) => [event.eventId, index]));
    for (let index = 1; index < quotes.length; index += 1) {
        const left = quotes[index - 1];
        const right = quotes[index];
        if ((order.get(left.eventId) ?? -1) >= (order.get(right.eventId) ?? -1))
            return undefined;
    }
    return cloneVersion({ version: 1, speechId, briefId, events, quotes });
}
export function dialogueVersionKey(record) {
    return record === undefined ? '' : JSON.stringify(record);
}
function toCarry(record) {
    const out = [];
    for (const event of record.events) {
        out.push({ holder: event.speaker, kind: 'said', fragment: event.text, offset: 0 });
        for (const heard of event.heard) {
            out.push({
                holder: heard.holder,
                kind: heard.channel,
                fragment: heard.fragment,
                offset: 0,
                ...(heard.channel === 'heard' && heard.recognizedFrom !== undefined
                    ? { recognizedFrom: heard.recognizedFrom } : {}),
            });
        }
    }
    return out;
}
/**
 * 把已选版本的最小说听投影成只供本人读取的上一章片段。
 * offset 恒为 0：这些片段不要求出现在正文里，不能用来伪造逐字 carry。
 */
export function dialoguePriorCarry(record) {
    if (record === undefined)
        return [];
    const parsed = parseDialogueVersion(record);
    return parsed === undefined ? [] : toCarry(parsed);
}
/** 给作者选版时看的非揭密摘要：只显示谁说了、谁听了及数量，不显示原话。 */
export function dialogueChoiceHint(record) {
    if (record === undefined)
        return undefined;
    const parsed = parseDialogueVersion(record);
    if (parsed === undefined)
        return '旧说听：未核';
    const source = `源${parsed.speechId.slice(-6) || '-'}`;
    if (parsed.events.length === 0)
        return `旧说听：无｜${source}｜事件-`;
    const said = new Map();
    const heard = new Map();
    for (const event of parsed.events) {
        said.set(event.speaker, (said.get(event.speaker) ?? 0) + 1);
        for (const item of event.heard)
            heard.set(item.holder, (heard.get(item.holder) ?? 0) + 1);
    }
    const parts = [];
    for (const [name, count] of said)
        parts.push(`${name}说${String(count)}`);
    for (const [name, count] of heard)
        parts.push(`${name}听${String(count)}`);
    // 稿件正文相同时，靠来源短尾与按序事件号区分两组经历；仍不显示原话。
    return `旧说听：${parts.join('、')}｜${source}｜事件${parsed.events.map(event => event.eventId).join(',')}`;
}
/** 只扫最外层直接引语：内层引号属于发言内容，不另当成一句。 */
function scanQuotedSpans(prose) {
    const spans = [];
    const stack = [];
    for (let index = 0; index < prose.length; index += 1) {
        const char = prose[index];
        if (stack.length === 0) {
            const close = QUOTE_PAIRS[char];
            if (close !== undefined)
                stack.push({ open: char, close, index });
            continue;
        }
        const top = stack[stack.length - 1];
        if (char === top.close) {
            stack.pop();
            if (stack.length === 0) {
                spans.push({ start: top.index + 1, end: index, text: prose.slice(top.index + 1, index) });
            }
            continue;
        }
        // 嵌套的同类型开引号或另一种开引号都留在原引语内部；只有对应闭引号才会收束。
        const nestedClose = QUOTE_PAIRS[char];
        if (nestedClose !== undefined && char !== top.close)
            stack.push({ open: char, close: nestedClose, index });
    }
    return spans.filter(span => span.text.length > 0);
}
/**
 * 去掉带引号引语及其配属的“韩槐问：”提示后，仍出现“某人说：”这类无引号直接引语：
 * 本批只核明确的带引号现场直接引语与省略，不把无引号改述/新话当已核。
 */
function maskQuotedSpans(prose, spans) {
    if (spans.length === 0)
        return prose;
    let cursor = 0;
    let masked = '';
    for (const span of spans) {
        const open = span.start - 1;
        const close = span.end + 1;
        masked += `${prose.slice(cursor, Math.max(cursor, open))}\u0001`;
        cursor = Math.max(cursor, close);
    }
    return `${masked}${prose.slice(cursor)}`;
}
function unquotedSpeechHint(prose, spans) {
    const masked = maskQuotedSpans(prose, spans);
    for (const match of masked.matchAll(UNSET_QUOTE_TAG)) {
        const tag = match[1];
        if (tag === undefined)
            continue;
        const end = (match.index ?? 0) + match[0].length;
        if (masked.slice(end).trimStart().startsWith('\u0001'))
            continue;
        return tag.trim();
    }
    return undefined;
}
const UNSET_QUOTE_TAG = /(?:^|[。！？!?\n\r；;])\s*([^\s，,。.!！?？、；;：:]{1,12}[^。！？!?\n\r]{0,14}?(?:承诺|答应|保证|发誓|应承|允诺|否认|拒绝|承认|追问|反问|接话|解释|补充|通知|提醒|嘀咕|嘟囔|低声|轻声|开口|笑道|叹道|说|问|道|答|回|应|喊|叫|喝|嚷|念|读|写|辩)\s*[：:])/gu;
/** 引语外的叙述也不能替人物改承诺/否认/承认；这类言语行为没有权威凭据时一律退回。 */
function behaviorWordingHint(maskedProse, names) {
    for (const name of names) {
        const escaped = name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
        const match = new RegExp(`${escaped}[^。！？!?\\n\\r，,]{0,12}?(承诺|答应|保证|发誓|应承|允诺|否认|拒绝|承认)`, 'u').exec(maskedProse);
        if (match !== null)
            return `${name}${match[1]}`;
    }
    return undefined;
}
const SPEECH_VERBS = [
    '追问', '反问', '接话', '承认', '否认', '承诺', '答应', '保证', '发誓', '应承', '允诺',
    '解释', '补充', '通知', '提醒', '嘀咕', '嘟囔', '低声', '轻声', '开口', '笑道', '叹道',
    '说', '问', '道', '答', '回', '应', '喊', '叫', '喝', '嚷', '念', '读', '写', '辩',
];
const SPEECH_VERB_PATTERN = SPEECH_VERBS.join('|');
const COMMIT_VERBS = ['承诺', '答应', '保证', '发誓', '应承', '允诺'];
const DENY_VERBS = ['否认', '拒绝'];
/** 这些措辞改变的是言语行为/承诺，不只是“谁把原话说了出来”；没有权威人物元数据时一律退回未核。 */
const BEHAVIOR_VERBS = [...COMMIT_VERBS, ...DENY_VERBS, '承认'];
const VERB_AT = new RegExp(`(${SPEECH_VERB_PATTERN})(?=[：:，,。.!！?？、；;\\s]|$|着|道|完|了)`, 'u');
const TARGET_AT = /(?:对|向|朝|给|跟|冲|同)\s*([^\s，,。.!！?？、；;：:]{1,16})/u;
const TRAILING_PUNCTUATION = /^([\s，,。.!！?？、；;：:]{0,6})/u;
const LEFT_SENTENCE_BOUNDARY = /[。！？!?\n\r]/gu;
/** 只留下紧邻当前引语、尚未跨过句末/换行的左窗文本。 */
function leftAttributionText(window) {
    let at = -1;
    for (const match of window.matchAll(LEFT_SENTENCE_BOUNDARY)) {
        const index = match.index ?? -1;
        if (index > at)
            at = index;
    }
    return at < 0 ? window : window.slice(at + 1);
}
/** 右窗只到本句句末/换行为止；下一句的“彭嫂道：”属于下一句，不能算给当前引语。 */
function rightAttributionText(window) {
    const match = /[。！？!?\n\r]/u.exec(window);
    return match === null ? window : window.slice(0, match.index);
}
function attributionStartingAt(scope, offset, names, side, distance) {
    const rest = scope.slice(offset);
    const name = names.find(candidate => rest.startsWith(candidate));
    if (name === undefined)
        return undefined;
    const tail = rest.slice(name.length);
    const limited = tail.slice(0, 24);
    const verbMatch = VERB_AT.exec(limited);
    if (verbMatch === null || verbMatch.index > 16)
        return undefined;
    const verb = verbMatch[1];
    const beforeVerb = tail.slice(0, verbMatch.index);
    if (isNegatedSpeechBefore(beforeVerb))
        return undefined;
    const targetMatch = TARGET_AT.exec(beforeVerb);
    const afterVerb = tail.slice(verbMatch.index + verb.length);
    const connectorMatch = TRAILING_PUNCTUATION.exec(afterVerb);
    let target = targetMatch?.[1];
    if (target === undefined && ['问', '喊', '叫', '告诉', '通知', '提醒'].includes(verb)) {
        const objectMatch = /^\s*([^\s，,。.!！?？、；;：:]{1,16})\s*[：:，,]/u.exec(afterVerb);
        if (objectMatch?.[1] !== undefined && names.includes(objectMatch[1]))
            target = objectMatch[1];
    }
    return {
        name,
        verb,
        ...(target === undefined ? {} : { target }),
        connector: connectorMatch?.[1] ?? '',
        distance,
        position: offset,
        side,
    };
}
const OBJECT_BEFORE_ONE = /[对向朝给跟冲同望看盯瞅瞥问了着]/u;
const OBJECT_BEFORE_TWO = ['望着', '看着', '盯着', '瞅着', '瞥着', '望向', '看向', '对着', '告诉', '提醒', '通知'];
/** 句首代词主语（含常见起笔虚词）表明本分句换了主语，不能回借前一分句的已知人名。 */
const LEADING_PRONOUN_SUBJECT = /^(?:然后|于是|随即|随后|接着|但|却|又|也|便|就|才|可|而|只见|此时|这时)?\s*(?:他们|她们|他|她|它|大家|众人|有人|对方|旁人)/u;
/** 言语动词前只允许这些不引入新主语的修饰/连接词；其余非空残片视为本分句自己的主语。 */
const SPEECH_SUBJECT_MODIFIERS = /^(?:又|也|便|就|才|只|却|仍|还|再|连忙|忙|笑着|低声|轻声|小声|沉声|冷冷地|低声地|小声地|缓缓|慢慢|轻轻|微微|随即|于是|然后|接着|继续|一边|一面|点头|摇头|顿了顿|想了想|顿了顿又|想了想又)+$/u;
/** 已知人名之后、同分句内又另起“她便问/她又低声问”这类代词主语：前名不能被拿来认领本句。 */
const PRONOUN_SPEECH_SUBJECT = /(?:^|[，,\s]|便|又|也|就|才|却|仍|还|再|随即|于是|然后|接着|眼|面|头)[他她它](?:们)?(?:便|又|也|就|才|却|仍|还|再|随即|顿了顿)?(?:低声|轻声|小声|沉声|笑着|顿了顿)?(?:追问|反问|接话|解释|补充|通知|提醒|低声|轻声|开口|笑道|叹道|说|问|道|答|回|应|喊|叫|喝|嚷|念|读|写|辩)/u;
function hasPronounSpeechSubject(text) {
    return PRONOUN_SPEECH_SUBJECT.test(text);
}
/**
 * 否定言语描述（没有开口、没再说、未曾回答……）不是正向归属；只检查言语动词前紧邻的小段，
 * 宁可在“没有听完就问”这类歧义句保守判未核，也不能把明确否定当成已说。
 */
const NEGATED_SPEECH_BEFORE = /(?:没有|没|未曾?|不曾|并未|并没有|从未|从不|不再|并不|绝不|决不|不敢|不肯|不愿|不想|不能|不会)[^。！？!?，,；;：:]{0,6}$/u;
const NEGATED_SPEECH_BARE_BU = /(?:^|[^不])不(?:再|曾)?(?:回|出|作|吭|吱)?$/u;
const NEGATED_SPEECH_PATTERN = /(?:没有|没|未曾?|不曾|并未|并没有|从未|从不|不再|并不|绝不|决不|不敢|不肯|不愿|不想|不能|不会)[^。！？!?，,；;：:\s]{0,6}(?:追问|反问|接话|解释|补充|通知|提醒|嘀咕|嘟囔|低声|轻声|开口|笑道|叹道|回答|出声|作声|说话|说|问|道|答|回|应|喊|叫|喝|嚷|念|读|写|辩)|不(?:再|曾)?(?:出声|作声|说话|开口|回答|吭声|吱声|说|问|道|答|回)/u;
function isNegatedSpeechBefore(beforeVerb) {
    const compact = beforeVerb.replace(/[\s，,。.!！?？、；;：:]/gu, '');
    return compact.length > 0 && (NEGATED_SPEECH_BEFORE.test(compact) || NEGATED_SPEECH_BARE_BU.test(compact));
}
/** “彭嫂望着韩槐问”里的韩槐是宾语，不是主语；避免按距离把宾语抢成说话人。 */
function isLikelyObject(scope, offset) {
    const beforeOne = offset > 0 ? scope[offset - 1] : '';
    if (OBJECT_BEFORE_ONE.test(beforeOne))
        return true;
    const beforeTwo = scope.slice(Math.max(0, offset - 2), offset);
    return OBJECT_BEFORE_TWO.some(verb => beforeTwo.endsWith(verb));
}
/**
 * 左窗按子句从后往前找主语：先看最后一个逗号子句，找不到再回看前一个子句。
 * 若更靠后的分句已有自己的代词/未知主语（如“她便问：”“她顿了顿，问：”），立即停止回借，
 * 不能被前一分句刚提到的人名认领；仅“问：/又问：/低声问：”这类无主语承接才回看前句。
 */
function leftSubjectOffset(left, names) {
    const clauses = [];
    let start = 0;
    for (let index = 0; index <= left.length; index += 1) {
        if (index === left.length || left[index] === '，' || left[index] === ',') {
            clauses.push({ start, text: left.slice(start, index) });
            start = index + 1;
        }
    }
    for (let clauseIndex = clauses.length - 1; clauseIndex >= 0; clauseIndex -= 1) {
        const clause = clauses[clauseIndex];
        for (let offset = 0; offset < clause.text.length; offset += 1) {
            if (isLikelyObject(clause.text, offset))
                continue;
            if (hasPronounSpeechSubject(clause.text.slice(offset)))
                continue;
            const absolute = clause.start + offset;
            if (attributionStartingAt(left, absolute, names, 'left', left.length - absolute) !== undefined) {
                return absolute;
            }
        }
        const verb = VERB_AT.exec(clause.text);
        if (verb !== null) {
            const beforeVerb = clause.text.slice(0, verb.index)
                .replace(/[\s，,。.!！?？、；;：:]/gu, '');
            // “她便问/她要问/掌柜问”等分句自带主语（或未知主语），不能借前句；“问/又问/低声问”才可回看。
            if (beforeVerb.length > 0 && !SPEECH_SUBJECT_MODIFIERS.test(beforeVerb))
                return undefined;
            continue;
        }
        // 中间插入“她顿了顿/她看了郑婶一眼”：本分句已换主语；即使它没有言语动词，也不能越过它回借前句人名。
        if (LEADING_PRONOUN_SUBJECT.test(clause.text.trim()))
            return undefined;
    }
    return undefined;
}
/** 认不出已知说话人、但窗里确实有“谁在说”的标注时，返回该标注，交给调用方判未核。 */
function unknownAttribution(scope, side) {
    const text = scope.trim();
    if (text.length === 0)
        return undefined;
    // 明确否定不是“谁在说”的提示；别把“阿青没有开口”报成未知说话人阿青。
    if (NEGATED_SPEECH_PATTERN.test(text))
        return undefined;
    if (side === 'left') {
        // “掌柜：”这种无动词标签也可能是直接引语的提示；拿不准就判归属未核。
        // 有逗号时先看紧邻引语的最后一个分句，避免把前分句人名一起塞进提示（如“她便问”）。
        const comma = Math.max(text.lastIndexOf('，'), text.lastIndexOf(','));
        const tail = text.slice(comma + 1).trim();
        const label = /^([^\s，,。.!！?？、；;：:]{1,12})\s*[：:]$/u.exec(tail);
        if (label !== null) {
            const candidate = label[1];
            const bareVerb = /^(?:(?:又|也|便|就|才|只|却|仍|还|再|低声|轻声|小声|沉声|笑着|顿了顿|想了想)*)(?:追问|反问|接话|解释|补充|通知|提醒|低声|轻声|开口|笑道|叹道|说|问|道|答|回|应|喊|叫|喝|嚷|念|读|写|辩)$/u;
            if (!bareVerb.test(candidate))
                return candidate;
        }
    }
    const tagged = /([\p{Script=Han}]{1,8}|[A-Za-z][\w·]{1,20})(?:[^。！？!?\n\r]{0,14})(?:承诺|答应|保证|发誓|应承|允诺|否认|拒绝|承认|追问|反问|接话|解释|补充|通知|提醒|嘀咕|嘟囔|低声|轻声|开口|笑道|叹道|说|问|道|答|回|应|喊|叫|喝|嚷|念|读|写|辩)(?:着|道|完|了)?\s*[：:，,]?$/u.exec(text);
    if (tagged !== null)
        return tagged[1];
    return undefined;
}
function inspectAttribution(prose, spans, index, names, previousEnd, nextStart, ignoreLeft = false) {
    const span = spans[index];
    const leftStart = Math.max(previousEnd, span.start - 80);
    // span.start/end 指向引号内部的正文；窗只取引号外的叙述，不把引号本身当标点/文字。
    const leftRaw = prose.slice(leftStart, Math.max(leftStart, span.start - 1));
    const rightRaw = prose.slice(span.end + 1, Math.min(nextStart, span.end + 81));
    const left = ignoreLeft ? '' : leftAttributionText(leftRaw);
    const right = rightAttributionText(rightRaw);
    // 左窗优先取子句主语（最靠左且不是宾语的人名），不按离动词最近的距离误认旁听者。
    const subject = leftSubjectOffset(left, names);
    let leftEvidence;
    if (subject !== undefined) {
        leftEvidence = attributionStartingAt(left, subject, names, 'left', left.length - subject);
    }
    if (leftEvidence === undefined) {
        // 已知说话人的纯冒号标签（如“韩槐：”）也是本地可核归属；未知称呼仍交 unknownAttribution 拒绝。
        const leftLabel = /^([^\s，,。.!！?？、；;：:]{1,16})\s*[：:]$/u.exec(left.trim());
        const leftLabelName = leftLabel?.[1];
        if (leftLabelName !== undefined && names.includes(leftLabelName)) {
            leftEvidence = {
                name: leftLabelName, verb: '', connector: '：',
                distance: left.length, position: left.indexOf(leftLabelName), side: 'left',
            };
        }
    }
    const rightCandidates = [];
    for (let offset = 0; offset < right.length; offset += 1) {
        if (isLikelyObject(right, offset))
            continue;
        const found = attributionStartingAt(right, offset, names, 'right', offset);
        if (found === undefined)
            continue;
        // “彭嫂道：”“A问道：”这种带冒号的提示属于后面那句引语，不是当前引语的后置说话人；
        // 动词后带“道/着/了/完”时 connector 会为空，所以按到句末前是否出现冒号来判断。
        // 但“A说，接着：”“A说完，又问：”的冒号前已有逗号，说明后置归属已经收束，
        // 不能把这类合法的前一句后置标签一并丢掉。
        if (/^[^。！？!?\n\r，,；;]{0,20}[：:]/u.test(right.slice(found.position)))
            continue;
        rightCandidates.push(found);
    }
    rightCandidates.sort((a, b) => a.position - b.position);
    const best = rightCandidates[0];
    let rightEvidence = best === undefined ? undefined : { ...best, distance: best.position };
    // 紧邻下一引语的单个“某人问，”既可能是本句后置标签，也可能是下一句的左置引导。
    // 若左窗已有明确归属且不同，不能把这种引导当成本句的冲突证据（D06 的 A/B/A 交替）。
    const rightIsLoneLeadIn = rightEvidence !== undefined && index + 1 < spans.length
        && /^[^。！？!?\n\r，,；;：:]{1,30}[，,]\s*$/u.test(right.trim());
    if (leftEvidence !== undefined && rightIsLoneLeadIn)
        rightEvidence = undefined;
    const rightLooksLikeNextCue = /^[^。！？!?\n\r，,；;]{0,20}[：:]\s*$/u.test(right.trim());
    if (leftEvidence !== undefined && rightEvidence !== undefined) {
        if (leftEvidence.name !== rightEvidence.name) {
            return { conflict: {
                    left: `${leftEvidence.name}${leftEvidence.verb}`,
                    right: `${rightEvidence.name}${rightEvidence.verb}`,
                } };
        }
        return { attribution: leftEvidence };
    }
    if (leftEvidence !== undefined) {
        if (!rightIsLoneLeadIn && !rightLooksLikeNextCue) {
            const unknownRight = unknownAttribution(right, 'right');
            if (unknownRight !== undefined) {
                return { conflict: { left: `${leftEvidence.name}${leftEvidence.verb}`, right: unknownRight } };
            }
        }
        return { attribution: leftEvidence };
    }
    if (rightEvidence !== undefined) {
        const unknownLeft = unknownAttribution(left, 'left');
        if (unknownLeft !== undefined) {
            return { conflict: { left: unknownLeft, right: `${rightEvidence.name}${rightEvidence.verb}` } };
        }
        return { attribution: rightEvidence };
    }
    const unknownLeft = unknownAttribution(left, 'left');
    if (unknownLeft !== undefined)
        return { unknownTag: unknownLeft };
    const unknownRight = unknownAttribution(right, 'right');
    if (unknownRight !== undefined)
        return { unknownTag: unknownRight };
    return {};
}
function normalizeForOverlap(text) {
    return text.replace(/[\s\p{P}\p{S}]/gu, '');
}
function hasCommonCore(left, right, min = 3) {
    const a = normalizeForOverlap(left);
    const b = normalizeForOverlap(right);
    if (a.length < min || b.length < min)
        return a.length > 0 && a === b;
    for (let size = Math.min(a.length, b.length); size >= min; size -= 1) {
        for (let start = 0; start + size <= b.length; start += 1) {
            if (a.includes(b.slice(start, start + size)))
                return true;
        }
    }
    return false;
}
/* ------------------------------------------------------------------ */
/* 映射输入与核对                                                      */
/* ------------------------------------------------------------------ */
function failure(code, reason, message, finding) {
    return { ok: false, code, reason, message, ...(finding === undefined ? {} : { finding }) };
}
function parseMapping(raw) {
    if (!isPlainRecord(raw) || !hasExactKeys(raw, MAPPING_KEYS))
        return undefined;
    const speechId = raw.speechId;
    if (!isCleanKey(speechId, 200))
        return undefined;
    if (!Array.isArray(raw.events) || raw.events.length > MAX_EVENTS)
        return undefined;
    const events = [];
    const seen = new Set();
    for (const row of raw.events) {
        if (!isPlainRecord(row) || !hasExactKeys(row, ['eventId', 'decision'], ['quotes']))
            return undefined;
        const eventId = row.eventId;
        const decision = row.decision;
        if (!isCleanKey(eventId, 80) || !isDialogueDecision(decision) || seen.has(eventId))
            return undefined;
        seen.add(eventId);
        let quotes;
        if (Object.hasOwn(row, 'quotes')) {
            if (!Array.isArray(row.quotes) || row.quotes.length > MAX_QUOTES_PER_EVENT)
                return undefined;
            const items = [];
            for (const item of row.quotes) {
                if (!isFreeText(item, MAX_TEXT))
                    return undefined;
                items.push(item);
            }
            quotes = items;
        }
        events.push({ eventId, decision, ...(quotes === undefined ? {} : { quotes }) });
    }
    return { speechId, events };
}
/**
 * 核一份正文与发言映射，产出随版本保存的最小说听。
 *
 * 规则摘要：
 * - 每个已选事件由主笔明示 keep/cancel/undecided（未列按 undecided，不产生正向记录）。
 * - 正文里每个最外层直接引语都必须由 keep 事件声明，且是该次实说的连续片段；
 *   多段须按发言原顺序出现，可省略中间内容；同一片段只对应一条事件。
 * - 紧邻引语有明确说话人时必须就是事件说话人；写了“对某人说”时，那个人必须是
 *   该次发言实际实听的收件人，不从在场/可达补听。
 * - 引用链按实际收件边复核：取消或未定的事件若已被后文说话人实听，后文不能
 *   静默作为独立发言保留；同字的不同事件也不能互相顶替。
 */
export function compileDialogueVersion(source, rawMapping, prose) {
    if (typeof prose !== 'string' || prose.length === 0) {
        return failure('invalid', 'empty_prose', '正文为空，不能核对引语');
    }
    const sourceEvents = [];
    const sourceIds = new Set();
    let lastOrder = 0;
    let sourceItems = 0;
    for (const raw of source.events) {
        const event = parseEvent(raw);
        if (event === undefined)
            return failure('invalid', 'bad_source', '本场发言记录形状不合法，未核对正文');
        if (sourceIds.has(event.eventId) || event.order <= lastOrder) {
            return failure('invalid', 'bad_source', '本场发言顺序或编号重复，未核对正文');
        }
        sourceIds.add(event.eventId);
        lastOrder = event.order;
        sourceItems += 1 + event.heard.length;
        if (sourceItems > MAX_ITEMS)
            return failure('limit', 'source_limit', '本场实说实听超过可保存上限，未核对正文');
        sourceEvents.push(event);
    }
    if (!isCleanKey(source.speechId, 200) || source.speechId.length === 0 || source.briefId.length === 0) {
        return failure('invalid', 'bad_source', '本场对白来源身份不完整，未核对正文');
    }
    const mapping = parseMapping(rawMapping);
    if (mapping === undefined)
        return failure('invalid', 'bad_mapping', '引语映射形状不合法；未核对正文，也未冻结版本');
    if (mapping.speechId !== source.speechId) {
        return failure('stale', 'speech_mismatch', '引语映射不是本场当前收场的来源；旧候选已失效，未核对正文');
    }
    const decisionOf = new Map();
    const quotesOf = new Map();
    for (const item of mapping.events) {
        if (!sourceIds.has(item.eventId)) {
            return failure('invalid', 'unknown_event', `引语映射指向不存在的已选发言 ${item.eventId}；未冻结版本`, {
                eventId: item.eventId, kind: 'unknown_event',
            });
        }
        decisionOf.set(item.eventId, item.decision);
        if (item.decision !== 'keep' && item.quotes !== undefined && item.quotes.length > 0) {
            return failure('unverified', 'cancelled_quote', `未核项：${item.eventId} 已标为“${item.decision === 'cancel' ? '取消' : '未定'}”，不能同时声明正文引语`, {
                eventId: item.eventId, kind: 'non_kept_quoted',
            });
        }
        if (item.decision === 'keep' && item.quotes !== undefined)
            quotesOf.set(item.eventId, item.quotes);
    }
    for (const event of sourceEvents)
        if (!decisionOf.has(event.eventId))
            decisionOf.set(event.eventId, 'undecided');
    const kept = sourceEvents.filter(event => decisionOf.get(event.eventId) === 'keep');
    const nonKept = sourceEvents.filter(event => decisionOf.get(event.eventId) !== 'keep');
    // 实听依赖按拍次核对：只有“听过以后才产出的后拍发言”才依赖被取消/未定发言；
    // 同一拍里乙在晚到实听之前已经产出的独立发言，不能倒算成听完甲之后的前因。
    // 同字展示另在归属核对之后按“是否明确具名”判定，见下方 same_text_substitution。
    for (const earlier of nonKept) {
        const earlierDecision = decisionOf.get(earlier.eventId);
        const label = earlierDecision === 'cancel' ? '明确取消' : '未定（或未列入保留）';
        for (const later of kept) {
            if (later.order <= earlier.order)
                continue;
            // 晚到实听（如第二拍才转送第一拍甲的原话给乙）只对严格更晚拍次产出的发言构成前因；
            // 同拍发言在实听发生前已产出，不受这条实收边影响。实际听到只来自事件 heard，
            // 可达、计划投递、失败或未收到均不在 heard 中，不能冒充这个检查。
            if (later.beat > earlier.beat && earlier.heard.some(item => item.holder === later.speaker)) {
                return failure('unverified', 'receipt_dependency', `未核项：后拍 ${later.eventId}（${later.speaker}）实际听过 ${earlier.eventId}，该发言已被${label}；后续引用这一实收不能作为独立已核走法`, {
                    eventId: later.eventId, kind: 'receipt_dependency',
                });
            }
        }
    }
    // 先逐条核声明片段都在本次实说内、按顺序且不重叠；展示裁剪不改写实说。
    for (const event of kept) {
        const fragments = quotesOf.get(event.eventId) ?? [];
        let cursor = 0;
        for (const fragment of fragments) {
            const at = event.text.indexOf(fragment, cursor);
            if (at < 0) {
                return failure('unverified', 'quote_not_in_speech', `未核项：${event.eventId} 的引语“${fragment}”不是该次实说的连续原话（或顺序/重复有误）；说话人 ${event.speaker} 的原话未被改写`, {
                    eventId: event.eventId, quote: fragment, kind: 'quote_not_in_speech',
                });
            }
            cursor = at + fragment.length;
        }
    }
    const spans = scanQuotedSpans(prose);
    const cover = new Array(spans.length);
    const spanByEvent = new Map();
    // 事件按发生顺序摆放；正文中的引语位置必须与之同序，禁止倒叙/同字互借。
    let proseCursor = 0;
    for (const event of kept) {
        const fragments = quotesOf.get(event.eventId) ?? [];
        if (fragments.length === 0)
            continue;
        let cursor = proseCursor;
        let first = -1;
        let last = -1;
        const indexes = [];
        for (const fragment of fragments) {
            let found = -1;
            for (let index = cursor; index < spans.length; index += 1) {
                if (spans[index].text === fragment) {
                    found = index;
                    break;
                }
            }
            if (found < 0) {
                const earlier = spans.findIndex(span => span.text === fragment);
                if (earlier >= 0) {
                    return failure('unverified', 'quote_order_conflict', `未核项：${event.eventId} 的引语在正文中早于更早发生的发言，不能倒序或借用同字位置`, {
                        eventId: event.eventId, quote: fragment, kind: 'quote_order_conflict',
                    });
                }
                return failure('unverified', 'quote_missing_in_prose', `未核项：正文没有按发言原序出现 ${event.eventId} 的引语“${fragment}”；不能靠搜索同字通过`, {
                    eventId: event.eventId, quote: fragment, kind: 'quote_missing_in_prose',
                });
            }
            const covered = cover[found];
            if (covered !== undefined) {
                return failure('unverified', 'ambiguous_quote', `未核项：正文引语“${fragment}”同时指向 ${covered} 与 ${event.eventId}，归属不明`, {
                    eventId: event.eventId, quote: fragment, kind: 'ambiguous_quote',
                });
            }
            cover[found] = event.eventId;
            indexes.push(found);
            if (first < 0)
                first = found;
            last = found;
            cursor = found + 1;
        }
        if (first < proseCursor) {
            return failure('unverified', 'quote_order_conflict', `未核项：${event.eventId} 的引语在正文中早于更早发生的发言，不能倒序或借用同字位置`, {
                eventId: event.eventId, kind: 'quote_order_conflict',
            });
        }
        proseCursor = last + 1;
        spanByEvent.set(event.eventId, { start: spans[first].start, end: spans[last].end, indexes });
    }
    const uncovered = spans.findIndex((_, index) => cover[index] === undefined);
    if (uncovered >= 0) {
        const span = spans[uncovered];
        const excerpt = span.text.length > 40 ? `${span.text.slice(0, 40)}…` : span.text;
        return failure('unverified', 'unmapped_quote', `未核项：正文第 ${String(uncovered + 1)} 处直接引语“${excerpt}”没有对应任何已选发言；可能是未演过的新话或被改写的句子`, {
            index: uncovered, quote: span.text, kind: 'unmapped_quote',
        });
    }
    const unquoted = unquotedSpeechHint(prose, spans);
    if (unquoted !== undefined) {
        return failure('unverified', 'unquoted_speech', `未核项：正文有未用引号标出的直接引语/说话提示“${unquoted}”；本版只核明确的带引号现场直接引语与正文省略，不能把它当已核对白`, {
            quote: unquoted, kind: 'unquoted_speech',
        });
    }
    const names = [...new Set([
            ...(source.cast ?? []), ...sourceEvents.map(event => event.speaker),
        ])].filter(name => isCleanKey(name, MAX_NAME)).sort((a, b) => b.length - a.length);
    const behavior = behaviorWordingHint(maskQuotedSpans(prose, spans), names);
    if (behavior !== undefined) {
        return failure('unverified', 'behavior_unverified', `未核项：正文叙述用“${behavior}”改写了言语行为（承诺/否认/承认等）；系统没有权威人物凭据，只核直接引语与省略，须退回该人物决定`, {
            quote: behavior, kind: 'behavior_unverified',
        });
    }
    const heardHolders = (event) => new Set(event.heard.map(item => item.holder));
    // 每个已展示的引语都必须有可核归属；无本地归属时仅允许两类“可靠位置/事件映射”借用：
    // 1) 同一事件的另一段引语已有可核归属（同一发言跨两个引用）；
    // 2) 两个相邻引语之间只有空白，且所属事件为同一说话人、相邻事件已有可核归属
    //    （同一说话人连续说出的两句独立事件，不必每句重复姓名和“道”）。
    // 不从动作、上一句姓名、在场名单、事件映射本身或同字推断；仍找不到归属就报未核。
    const spanMeta = [];
    const pendingSpans = [];
    const verifiedSpans = new Set();
    /** 只记“本处引语由正文明确写出本事件说话人”的 span；同字被取消事件不能用它处借用遮过去。 */
    const explicitlyAttributedEventIds = new Set();
    const eventBySpanIndex = new Map();
    for (const event of kept) {
        const found = spanByEvent.get(event.eventId);
        if (found === undefined)
            continue;
        for (const spanIndex of found.indexes)
            eventBySpanIndex.set(spanIndex, event);
    }
    for (const event of kept) {
        const found = spanByEvent.get(event.eventId);
        if (found === undefined)
            continue;
        const firstQuote = (quotesOf.get(event.eventId) ?? [])[0] ?? '';
        for (const spanIndex of found.indexes) {
            const span = spans[spanIndex];
            spanMeta.push({ spanIndex, eventId: event.eventId, speaker: event.speaker, start: span.start, end: span.end });
            const previousEnd = spanIndex === 0 ? 0 : spans[spanIndex - 1].end + 1;
            const nextStart = spanIndex + 1 >= spans.length ? prose.length : spans[spanIndex + 1].start - 1;
            // 右置标签交替对话：“A说，“B问。”里，第二句左窗的“A说，”其实是上一句的后置标签。
            // 仅当左窗到下一引号之间是单一“上句说话人+说/问/答…，”且上一引语属于另一事件/另一说话人时，
            // 才不把左窗算作本句归属；本句仍须靠自己的右置标签、同事件或相邻同说者借用得到可核归属。
            const previousEvent = spanIndex > 0 ? eventBySpanIndex.get(spanIndex - 1) : undefined;
            const previousSpan = spanIndex > 0 ? spans[spanIndex - 1] : undefined;
            const previousGap = previousSpan === undefined ? '' : prose.slice(previousSpan.end + 1, span.start - 1);
            const previousGapTrimmed = previousGap.trim();
            const previousGapAttribution = attributionStartingAt(previousGapTrimmed, 0, names, 'left', 0);
            const previousPostfixOnly = previousEvent !== undefined && previousEvent.speaker !== event.speaker
                && /^[^。！？!?\n\r：:，,；;]{1,24}[，,]$/u.test(previousGapTrimmed)
                && previousGapAttribution !== undefined && previousGapAttribution.name === previousEvent.speaker;
            const inspected = inspectAttribution(prose, spans, spanIndex, names, previousEnd, nextStart, previousPostfixOnly);
            if (inspected.conflict !== undefined) {
                return failure('unverified', 'attribution_unverified', `未核项：正文第 ${String(spanIndex + 1)} 处引语同时出现“${inspected.conflict.left}”与“${inspected.conflict.right}”两种说话人归属，彼此冲突或无法核明；不能以原事件冻结为已核，也不替作者改说者`, {
                    index: spanIndex, eventId: event.eventId, quote: firstQuote, kind: 'attribution_conflict',
                });
            }
            if (inspected.unknownTag !== undefined) {
                return failure('unverified', 'attribution_unverified', `未核项：正文第 ${String(spanIndex + 1)} 处引语旁的说话人提示“${inspected.unknownTag}”不在本场已选说话人中，或归属无法核明；不能靠同字推定说话人`, {
                    index: spanIndex, eventId: event.eventId, quote: firstQuote, kind: 'attribution_unverified',
                });
            }
            const attribution = inspected.attribution;
            if (attribution === undefined) {
                pendingSpans.push({ spanIndex, eventId: event.eventId, speaker: event.speaker, firstQuote });
                continue;
            }
            if (attribution.name !== event.speaker) {
                return failure('unverified', 'speaker_mismatch', `未核项：正文第 ${String(spanIndex + 1)} 处引语标注为“${attribution.name}${attribution.verb}”，但该次发言的说话人是 ${event.speaker}；不能靠同字改认说话人`, {
                    index: spanIndex, eventId: event.eventId, quote: firstQuote, kind: 'speaker_mismatch',
                });
            }
            if (attribution.target !== undefined) {
                const holders = heardHolders(event);
                if (!holders.has(attribution.target) || attribution.target === event.speaker) {
                    return failure('unverified', 'recipient_unverified', `未核项：正文写“${attribution.name}对${attribution.target}${attribution.verb}”，但 ${attribution.target} 没有该次发言的实际实听记录；不能从在场或可达补听`, {
                        index: spanIndex, eventId: event.eventId, kind: 'recipient_unverified',
                    });
                }
            }
            if (BEHAVIOR_VERBS.includes(attribution.verb)) {
                return failure('unverified', 'force_changed', `未核项：正文把 ${event.eventId} 的发言写成“${attribution.verb}”；系统没有该次发言的权威承诺/否认/承认凭据，不得由主笔改写言语行为，须退回该人物决定`, {
                    index: spanIndex, eventId: event.eventId, quote: firstQuote, kind: 'force_changed',
                });
            }
            verifiedSpans.add(spanIndex);
            explicitlyAttributedEventIds.add(event.eventId);
        }
    }
    // P2-2：只为“同拍、不同原说话人、且正文明确归属到保留原事件”的独立同字事件开例外；
    // 同一人跨拍重复同句时，姓名相同不能证明正文展示的是第几回，仍按同字顶替拒绝。
    // 裸引、否定、冲突、写给被取消者都在上面的归属核对被拒；后拍实听依赖已先拒。
    // 这里不解析“第一次/第二次”等自然语言，只凭事件拍次、原说话人和已核归属。
    for (const earlier of nonKept) {
        const earlierDecision = decisionOf.get(earlier.eventId);
        const label = earlierDecision === 'cancel' ? '明确取消' : '未定（或未列入保留）';
        for (const later of kept) {
            if (later.order <= earlier.order)
                continue;
            const laterShown = (quotesOf.get(later.eventId)?.length ?? 0) > 0;
            if (!laterShown || normalizeForOverlap(later.text) !== normalizeForOverlap(earlier.text))
                continue;
            const sameBeatDifferentSpeaker = later.beat === earlier.beat && later.speaker !== earlier.speaker;
            if (sameBeatDifferentSpeaker && explicitlyAttributedEventIds.has(later.eventId))
                continue;
            const reason = sameBeatDifferentSpeaker
                ? `若确为独立的同拍同字发言，须在正文明确写出保留事件 ${later.eventId} 的说话人 ${later.speaker}，不能只写裸引语`
                : `两件不是同拍且不同说者的独立事件（${earlier.eventId} beat=${String(earlier.beat)} ${earlier.speaker}；${later.eventId} beat=${String(later.beat)} ${later.speaker}），即使正文具名到 ${later.speaker} 也不能仅凭同人姓名冻结`;
            return failure('unverified', 'same_text_substitution', `未核项：后文 ${later.eventId} 与原发言 ${earlier.eventId} 同字，不能用同字顶替被${label}的发言；${reason}`, {
                eventId: later.eventId, kind: 'same_text_substitution',
            });
        }
    }
    spanMeta.sort((left, right) => left.spanIndex - right.spanIndex);
    const adjacentSameSpeaker = (a, b) => {
        if (a.speaker !== b.speaker)
            return false;
        const [left, right] = a.spanIndex < b.spanIndex ? [a, b] : [b, a];
        return /^\s*$/u.test(prose.slice(left.end + 1, right.start - 1));
    };
    let borrowed = true;
    while (borrowed) {
        borrowed = false;
        for (let index = 0; index < spanMeta.length; index += 1) {
            const current = spanMeta[index];
            if (verifiedSpans.has(current.spanIndex))
                continue;
            const sameEvent = spanMeta.some(item => item.eventId === current.eventId && verifiedSpans.has(item.spanIndex));
            const previous = index > 0 ? spanMeta[index - 1] : undefined;
            const next = index + 1 < spanMeta.length ? spanMeta[index + 1] : undefined;
            const previousOk = previous !== undefined && verifiedSpans.has(previous.spanIndex)
                && adjacentSameSpeaker(previous, current);
            const nextOk = next !== undefined && verifiedSpans.has(next.spanIndex)
                && adjacentSameSpeaker(current, next);
            if (sameEvent || previousOk || nextOk) {
                verifiedSpans.add(current.spanIndex);
                borrowed = true;
            }
        }
    }
    const missing = pendingSpans.find(item => !verifiedSpans.has(item.spanIndex));
    if (missing !== undefined) {
        const excerpt = missing.firstQuote.length > 40 ? `${missing.firstQuote.slice(0, 40)}…` : missing.firstQuote;
        return failure('unverified', 'attribution_unverified', `未核项：正文第 ${String(missing.spanIndex + 1)} 处引语“${excerpt}”旁没有可核的说话人归属；不能仅凭同字或引语映射把它记到 ${missing.speaker} 名下。请在本句或紧邻叙述写明本场发言人（姓名＋说/问/道/答等），或把该句从正文省略；动作或他人姓名不能代替说话人归属`, {
            index: missing.spanIndex, eventId: missing.eventId, quote: missing.firstQuote, kind: 'attribution_unverified',
        });
    }
    const quoteList = [];
    for (const event of kept) {
        const fragments = quotesOf.get(event.eventId);
        if (fragments !== undefined && fragments.length > 0)
            quoteList.push({ eventId: event.eventId, fragments: [...fragments] });
    }
    const value = cloneVersion({
        version: 1,
        speechId: source.speechId,
        briefId: source.briefId,
        events: kept.map(cloneEvent),
        quotes: quoteList,
    });
    if (parseDialogueVersion(value) === undefined) {
        return failure('invalid', 'bad_version', '生成的版本记录未通过复核，未冻结版本');
    }
    return { ok: true, value };
}
/** 失败时给普通工具回执的固定说明；不回显整段正文或未选演员内容。 */
export function dialogueFailureMessage(error) {
    return error.message;
}
