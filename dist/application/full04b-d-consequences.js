import { FULL04B_D_LIMITS, Full04bDReject, full04bDFailure, isFull04bDRecord, rejectUnknownFull04bDKeys, takeFull04bDLabel, takeFull04bDName, takeFull04bDSafeInt, takeFull04bDText, } from '../domain/full04b-d-common.js';
import { analyzeFull04bClaimSet, full04bClaimSetPublic, validateFull04bClaimSet, } from '../domain/full04b-d-claims.js';
export { FULL04B_D_LIMITS, validateFull04bClaimSet };
/* -------------------------------------------------------------------------- */
/* 常量与类型                                                                  */
/* -------------------------------------------------------------------------- */
export const FULL04B_D_REVISION_PATTERN = /^sha256:[0-9a-f]{64}$/u;
const DERIVE_INPUT_KEYS = new Set([
    'selected', 'materialText', 'consequences', 'claims', 'day', 'people', 'bookProtagonist',
]);
const SELECTED_KEYS = new Set(['order', 'title', 'text', 'revision', 'generation']);
const LIFE_KINDS = ['history', 'feeling', 'plan', 'doing', 'saying', 'obligation', 'unknown'];
const LIFE_KIND_SET = new Set(LIFE_KINDS);
const CONSEQUENCE_STATUSES = ['effective', 'plan', 'judgment'];
const CONSEQUENCE_STATUS_SET = new Set(CONSEQUENCE_STATUSES);
const EFFECTIVE_KINDS = ['history', 'doing', 'obligation'];
const PLAN_KINDS = ['plan'];
const JUDGMENT_KINDS = ['feeling', 'saying', 'unknown'];
const EFFECTIVE_KIND_SET = new Set(EFFECTIVE_KINDS);
const PLAN_KIND_SET = new Set(PLAN_KINDS);
const JUDGMENT_KIND_SET = new Set(JUDGMENT_KINDS);
const SAYING_FIELDS = ['heard', 'origin', 'sourceKnown', 'meaningKnown', 'belief'];
const OBLIGATION_FIELDS = ['debtKind', 'role', 'counterparty', 'obligationStatus'];
const CONSEQUENCE_KEYS = new Set([
    'id', 'holder', 'kind', 'text', 'quote', 'status', 'source',
    ...SAYING_FIELDS,
    ...OBLIGATION_FIELDS,
]);
const SAYING_HEARDS = ['whole', 'half'];
const SAYING_ORIGINS = ['in-world', 'real-world', 'unknown'];
const SAYING_BELIEFS = ['believes', 'doubts', 'rejects', 'unknown'];
const OBLIGATION_KINDS = ['debt', 'promise'];
const OBLIGATION_ROLES = ['debtor', 'creditor', 'promisor', 'promisee'];
const OBLIGATION_STATUSES = ['open', 'done', 'claimed'];
/* -------------------------------------------------------------------------- */
/* 通用小校验                                                                  */
/* -------------------------------------------------------------------------- */
function takeEnum(value, allowed, what, allowedText) {
    if (typeof value !== 'string' || !allowed.includes(value)) {
        throw new Full04bDReject('invalid', `${what}只能是 ${allowedText}`);
    }
    return value;
}
/* -------------------------------------------------------------------------- */
/* 输入段：selected / materialText / day / people / bookProtagonist            */
/* -------------------------------------------------------------------------- */
function readSelected(value, hash) {
    if (value === undefined || value === null)
        return null;
    if (!isFull04bDRecord(value)) {
        throw new Full04bDReject('invalid', 'selected 必须是对象或 null（精确 order/title/text/revision/generation）');
    }
    rejectUnknownFull04bDKeys(value, SELECTED_KEYS, 'selected ');
    const order = takeFull04bDSafeInt(value.order, 'selected.order');
    const generation = takeFull04bDSafeInt(value.generation, 'selected.generation');
    const title = takeFull04bDLabel(value.title, 'selected.title', FULL04B_D_LIMITS.chapterTitle);
    const text = takeFull04bDText(value.text, 'selected.text', FULL04B_D_LIMITS.chapterText);
    const revision = value.revision;
    if (typeof revision !== 'string' || !FULL04B_D_REVISION_PATTERN.test(revision)) {
        throw new Full04bDReject('invalid', 'selected.revision 必须是 sha256:<64 位小写十六进制>（宿主当前已选章的 revision）');
    }
    if (hash(text) !== revision) {
        throw new Full04bDReject('stale', 'selected.revision 与 selected.text 的 sha256 不一致；请重新读取宿主当前已选章');
    }
    return { order, title, text, revision, generation };
}
function readMaterialText(value) {
    if (value === undefined)
        return undefined;
    if (typeof value !== 'string')
        throw new Full04bDReject('invalid', 'materialText 必须是字符串');
    if (value.length > FULL04B_D_LIMITS.materialText) {
        throw new Full04bDReject('limit', `materialText 超过长度上限（${FULL04B_D_LIMITS.materialText}）`);
    }
    return value.trim().length === 0 ? undefined : value;
}
function readPeople(value) {
    if (!Array.isArray(value))
        throw new Full04bDReject('invalid', 'people 必须是数组');
    if (value.length === 0)
        throw new Full04bDReject('invalid', 'people 至少需要一位本场人物');
    if (value.length > FULL04B_D_LIMITS.people) {
        throw new Full04bDReject('limit', `people 最多 ${FULL04B_D_LIMITS.people} 位`);
    }
    const seen = new Set();
    const out = [];
    for (let index = 0; index < value.length; index += 1) {
        const name = takeFull04bDName(value[index], `people 第 ${index + 1} 位`);
        if (seen.has(name))
            throw new Full04bDReject('conflict', `people 不能有重复人物（第 ${index + 1} 位）`);
        seen.add(name);
        out.push(name);
    }
    return out;
}
/* -------------------------------------------------------------------------- */
/* 后果条目                                                                    */
/* -------------------------------------------------------------------------- */
function readSayingPayload(raw, where) {
    if (raw.heard === undefined || raw.origin === undefined
        || raw.sourceKnown === undefined || raw.meaningKnown === undefined) {
        throw new Full04bDReject('invalid', `${where}的 kind 为 saying，须给 heard、origin、sourceKnown、meaningKnown（不代填听到多少/是否知源）`);
    }
    const heard = takeEnum(raw.heard, SAYING_HEARDS, `${where}的 heard`, 'whole 或 half');
    const origin = takeEnum(raw.origin, SAYING_ORIGINS, `${where}的 origin`, 'in-world、real-world 或 unknown');
    const sourceKnown = raw.sourceKnown;
    if (typeof sourceKnown !== 'boolean') {
        throw new Full04bDReject('invalid', `${where}的 sourceKnown 必须是布尔值`);
    }
    const meaningKnown = raw.meaningKnown;
    if (typeof meaningKnown !== 'boolean') {
        throw new Full04bDReject('invalid', `${where}的 meaningKnown 必须是布尔值`);
    }
    if (heard === 'half' && sourceKnown !== false) {
        throw new Full04bDReject('invalid', `${where}：heard 为 half 时 sourceKnown 必须为 false（只听半句不能认源）`);
    }
    let belief;
    if (raw.belief !== undefined) {
        belief = takeEnum(raw.belief, SAYING_BELIEFS, `${where}的 belief`, 'believes、doubts、rejects 或 unknown');
    }
    return {
        heard,
        origin,
        sourceKnown,
        meaningKnown,
        ...(belief === undefined ? {} : { belief }),
    };
}
function readObligationPayload(raw, where) {
    if (raw.debtKind === undefined || raw.role === undefined
        || raw.counterparty === undefined || raw.obligationStatus === undefined) {
        throw new Full04bDReject('invalid', `${where}的 kind 为 obligation，须给 debtKind、role、counterparty、obligationStatus`
            + '（life 的 status 由 obligationStatus 映射；不代填）');
    }
    const debtKind = takeEnum(raw.debtKind, OBLIGATION_KINDS, `${where}的 debtKind`, 'debt 或 promise');
    const role = takeEnum(raw.role, OBLIGATION_ROLES, `${where}的 role`, 'debtor、creditor、promisor 或 promisee');
    const roleMatches = debtKind === 'debt'
        ? role === 'debtor' || role === 'creditor'
        : role === 'promisor' || role === 'promisee';
    if (!roleMatches) {
        throw new Full04bDReject('invalid', `${where}：debtKind 为 ${debtKind} 时 role 只能是 ${debtKind === 'debt' ? 'debtor 或 creditor' : 'promisor 或 promisee'}`);
    }
    const counterparty = takeFull04bDName(raw.counterparty, `${where}的 counterparty`);
    const status = takeEnum(raw.obligationStatus, OBLIGATION_STATUSES, `${where}的 obligationStatus`, 'open、done 或 claimed');
    return { debtKind, role, counterparty, status };
}
function verifyQuoteSource(where, quote, source, ctx) {
    if (source === 'selected') {
        if (ctx.selected === null) {
            throw new Full04bDReject('invalid', `${where}的 source 为 selected，但当前没有已选章（无前章首稿不得引用已选稿）；未采用`);
        }
        if (!ctx.selected.text.includes(quote)) {
            throw new Full04bDReject('invalid', `${where}的 quote 未能在当前已选章原文中逐字找到（未选稿、演员回包、读者解读不能成为历史）；未采用`);
        }
        return;
    }
    if (ctx.materialText === undefined) {
        throw new Full04bDReject('invalid', `${where}的 source 为 material，但未提供可核对的 materialText；未采用`);
    }
    if (!ctx.materialText.includes(quote)) {
        throw new Full04bDReject('invalid', `${where}的 quote 未能在 materialText 中逐字找到；未采用`);
    }
}
function readConsequence(raw, index, ctx) {
    const where = `第 ${index + 1} 条后果`;
    if (!isFull04bDRecord(raw))
        throw new Full04bDReject('invalid', `${where}必须是对象`);
    rejectUnknownFull04bDKeys(raw, CONSEQUENCE_KEYS, where);
    const id = takeFull04bDLabel(raw.id, `${where}的 id`, FULL04B_D_LIMITS.id);
    const holder = raw.holder;
    if (typeof holder !== 'string')
        throw new Full04bDReject('invalid', `${where}的 holder 必须是字符串`);
    if (!ctx.holders.has(holder)) {
        throw new Full04bDReject('scope', `${where}的 holder 不在本场 people 或全书主角中`);
    }
    const kind = takeEnum(raw.kind, LIFE_KINDS, `${where}的 kind`, 'history、feeling、plan、doing、saying、obligation 或 unknown');
    const status = takeEnum(raw.status, CONSEQUENCE_STATUSES, `${where}的 status`, 'effective、plan 或 judgment');
    const text = takeFull04bDText(raw.text, `${where}的 text`, FULL04B_D_LIMITS.text);
    const quote = takeFull04bDText(raw.quote, `${where}的 quote`, FULL04B_D_LIMITS.quote);
    let source;
    if (raw.source === undefined)
        source = 'selected';
    else if (raw.source === 'selected' || raw.source === 'material')
        source = raw.source;
    else
        throw new Full04bDReject('invalid', `${where}的 source 只能是 selected 或 material`);
    // 明示类别一致性（机器只验明示类别，不判语义）：
    //   effective → history/doing/obligation；plan → plan；judgment → feeling/saying/unknown。
    const allowedKinds = status === 'effective'
        ? EFFECTIVE_KINDS
        : status === 'plan' ? PLAN_KINDS : JUDGMENT_KINDS;
    const allowedSet = status === 'effective'
        ? EFFECTIVE_KIND_SET
        : status === 'plan' ? PLAN_KIND_SET : JUDGMENT_KIND_SET;
    if (!allowedSet.has(kind)) {
        throw new Full04bDReject('invalid', `${where}的 status 为 ${status} 时 kind 只能是 ${allowedKinds.join('、')}（明示类别不匹配，未采用）`);
    }
    // 跨类载荷字段直接拒绝（与 entry-scene 同一口径）。
    if (kind !== 'saying' && SAYING_FIELDS.some(field => raw[field] !== undefined)) {
        throw new Full04bDReject('invalid', `${where}的 kind 为 ${kind} 时不允许 heard/origin/sourceKnown/meaningKnown/belief 字段`);
    }
    if (kind !== 'obligation' && OBLIGATION_FIELDS.some(field => raw[field] !== undefined)) {
        throw new Full04bDReject('invalid', `${where}的 kind 为 ${kind} 时不允许 debtKind/role/counterparty/obligationStatus 字段`);
    }
    let saying;
    let obligation;
    if (kind === 'saying')
        saying = readSayingPayload(raw, where);
    if (kind === 'obligation')
        obligation = readObligationPayload(raw, where);
    verifyQuoteSource(where, quote, source, ctx);
    return {
        id,
        holder,
        kind,
        text,
        quote,
        status,
        source,
        ...(saying === undefined ? {} : { saying }),
        ...(obligation === undefined ? {} : { obligation }),
    };
}
/** 后果 → B 线 life 条目：只带 entry-scene 认可的字段（不含 consequence 的 status）。 */
function lifeEntryOf(consequence, day) {
    if (consequence.kind === 'unknown') {
        // entry-scene：unknown 的 basis 必须是 unknown，且不允许 quote（引文仍已在本函数外核对过）。
        return {
            holder: consequence.holder,
            at: day,
            kind: 'unknown',
            text: consequence.text,
            basis: 'unknown',
        };
    }
    if (consequence.saying !== undefined) {
        const { heard, origin, sourceKnown, meaningKnown, belief } = consequence.saying;
        return {
            holder: consequence.holder,
            at: day,
            kind: 'saying',
            text: consequence.text,
            basis: 'fixed',
            quote: consequence.quote,
            heard,
            origin,
            sourceKnown,
            meaningKnown,
            ...(belief === undefined ? {} : { belief }),
        };
    }
    if (consequence.obligation !== undefined) {
        const { debtKind, role, counterparty, status } = consequence.obligation;
        return {
            holder: consequence.holder,
            at: day,
            kind: 'obligation',
            text: consequence.text,
            basis: 'fixed',
            quote: consequence.quote,
            debtKind,
            role,
            counterparty,
            status,
        };
    }
    return {
        holder: consequence.holder,
        at: day,
        kind: consequence.kind,
        text: consequence.text,
        basis: 'fixed',
        quote: consequence.quote,
    };
}
/* -------------------------------------------------------------------------- */
/* claims 的引文核对（集合比较由 domain/full04b-d-claims 负责）                 */
/* -------------------------------------------------------------------------- */
function verifyClaimQuotes(analysis, selected, materialText) {
    for (const claim of [...analysis.claims, ...analysis.olderClaims]) {
        const where = `第 ${claim.index + 1} 条主张`;
        if (claim.origin === 'selected') {
            if (selected === null) {
                throw new Full04bDReject('invalid', `${where}的 origin 为 selected，但当前没有已选章；未采用`);
            }
            if (claim.quote !== undefined && !selected.text.includes(claim.quote)) {
                throw new Full04bDReject('invalid', `${where}的 quote 未能在当前已选章原文中逐字找到；未采用`);
            }
            continue;
        }
        if (claim.quote === undefined)
            continue;
        if (claim.origin === 'material') {
            if (materialText === undefined || !materialText.includes(claim.quote)) {
                throw new Full04bDReject('invalid', `${where}的 quote 未能在 materialText 中逐字找到；未采用`);
            }
            continue;
        }
        // origin === 'consequence'：引文可来自已选章原文或本场资料原文。
        const inSelected = selected !== null && selected.text.includes(claim.quote);
        const inMaterial = materialText !== undefined && materialText.includes(claim.quote);
        if (!inSelected && !inMaterial) {
            throw new Full04bDReject('invalid', `${where}的 quote 未能在已选章原文或 materialText 中逐字找到；未采用`);
        }
    }
}
/* -------------------------------------------------------------------------- */
/* 主函数                                                                      */
/* -------------------------------------------------------------------------- */
function derive(input, hash) {
    if (!isFull04bDRecord(input))
        throw new Full04bDReject('invalid', '后果输入必须是对象');
    rejectUnknownFull04bDKeys(input, DERIVE_INPUT_KEYS, '后果输入');
    const selected = readSelected(input.selected, hash);
    const materialText = readMaterialText(input.materialText);
    const day = takeFull04bDSafeInt(input.day, 'day');
    const people = readPeople(input.people);
    const bookProtagonist = takeFull04bDName(input.bookProtagonist, 'bookProtagonist');
    const holders = new Set(people);
    holders.add(bookProtagonist);
    let rawConsequences;
    if (input.consequences === undefined)
        rawConsequences = [];
    else if (Array.isArray(input.consequences))
        rawConsequences = input.consequences;
    else
        throw new Full04bDReject('invalid', 'consequences 必须是数组');
    if (rawConsequences.length > FULL04B_D_LIMITS.consequences) {
        throw new Full04bDReject('limit', `consequences 最多 ${FULL04B_D_LIMITS.consequences} 条`);
    }
    const ctx = { holders, selected, materialText };
    const consequences = [];
    const idSeen = new Set();
    const tupleSeen = new Set();
    for (let index = 0; index < rawConsequences.length; index += 1) {
        const consequence = readConsequence(rawConsequences[index], index, ctx);
        if (idSeen.has(consequence.id)) {
            throw new Full04bDReject('conflict', `第 ${index + 1} 条后果的 id 与前面的后果重复；未采用`);
        }
        idSeen.add(consequence.id);
        const tuple = JSON.stringify([consequence.holder, consequence.kind, consequence.text]);
        if (tupleSeen.has(tuple)) {
            throw new Full04bDReject('conflict', `第 ${index + 1} 条后果与前面的后果 holder、kind、text 相同；同一后果不能重复入账`);
        }
        tupleSeen.add(tuple);
        consequences.push(consequence);
    }
    const claimAnalysis = analyzeFull04bClaimSet(input.claims);
    verifyClaimQuotes(claimAnalysis, selected, materialText);
    const claimSet = full04bClaimSetPublic(claimAnalysis);
    const changes = [];
    const plans = [];
    const judgments = [];
    const life = [];
    for (const consequence of consequences) {
        if (consequence.status === 'effective') {
            changes.push({
                id: consequence.id,
                holder: consequence.holder,
                kind: consequence.kind,
                text: consequence.text,
                quote: consequence.quote,
            });
        }
        else if (consequence.status === 'plan') {
            plans.push({
                id: consequence.id,
                holder: consequence.holder,
                text: consequence.text,
                quote: consequence.quote,
            });
        }
        else {
            judgments.push({
                id: consequence.id,
                holder: consequence.holder,
                text: consequence.text,
                quote: consequence.quote,
            });
        }
        life.push(lifeEntryOf(consequence, day));
    }
    return {
        selected: selected === null
            ? null
            : {
                order: selected.order,
                title: selected.title,
                revision: selected.revision,
                generation: selected.generation,
            },
        life,
        changes,
        plans,
        judgments,
        claims: claimSet.claims,
        olderClaims: claimSet.olderClaims,
    };
}
/**
 * 已选稿 → 本场后果。输入必须是对象：
 * `{selected: 精确5键|null, materialText?: string, consequences: 数组, claims: 数组, day: 非负安全整数,
 *   people: string[], bookProtagonist: string}`。
 * 返回纯新对象；不改入参。失败只回机器码与安全短说明（不回显 quote/text/人名）。
 */
export function deriveFull04bConsequences(input, hash) {
    try {
        return { ok: true, value: derive(input, hash) };
    }
    catch (error) {
        if (error instanceof Full04bDReject)
            return full04bDFailure(error.code, error.message);
        return full04bDFailure('unavailable', '后果无法核对；未采用任何后果或主张');
    }
}
