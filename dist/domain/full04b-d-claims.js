import { FULL04B_D_LIMITS, Full04bDReject, full04bDFailure, isFull04bDRecord, normalizeFull04bDLabel, rejectUnknownFull04bDKeys, takeFull04bDLabel, takeFull04bDText, } from './full04b-d-common.js';
export const FULL04B_CLAIM_ORIGINS = ['material', 'selected', 'consequence'];
const CLAIM_ORIGIN_SET = new Set(FULL04B_CLAIM_ORIGINS);
const CLAIM_KEYS = new Set(['key', 'value', 'at', 'origin', 'quote']);
/* -------------------------------------------------------------------------- */
/* at 的可数排序                                                               */
/* -------------------------------------------------------------------------- */
const CHINESE_DIGITS = {
    零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
};
const CHINESE_UNITS = { 十: 10, 百: 100, 千: 1000 };
const CN_NUM = '零〇一二两三四五六七八九十百千';
/** 解析中文计数（如 十八、二十、一百零八）；失败回 undefined。 */
function parseChineseNumber(text) {
    if (text.length === 0)
        return undefined;
    let section = 0;
    let digit;
    let sawAny = false;
    for (const ch of text) {
        const d = CHINESE_DIGITS[ch];
        if (d !== undefined) {
            digit = (digit ?? 0) * 10 + d;
            sawAny = true;
            continue;
        }
        const unit = CHINESE_UNITS[ch];
        if (unit !== undefined) {
            const base = digit === undefined ? 1 : digit;
            section += base * unit;
            digit = undefined;
            sawAny = true;
            continue;
        }
        return undefined;
    }
    if (!sawAny)
        return undefined;
    return section + (digit ?? 0);
}
/** 已归一的 at 串 → 可比较数值序号；不是可数时点回 undefined。 */
function atOrdinal(normalized) {
    if (/^\d+$/.test(normalized))
        return BigInt(normalized);
    let match = /^第(\d+)[日天]?$/.exec(normalized);
    if (match?.[1] !== undefined)
        return BigInt(match[1]);
    match = /^day(\d+)$/i.exec(normalized);
    if (match?.[1] !== undefined)
        return BigInt(match[1]);
    match = /^(\d+)[日号天]$/.exec(normalized);
    if (match?.[1] !== undefined)
        return BigInt(match[1]);
    match = new RegExp(`^第?([${CN_NUM}]+)[日天]$`).exec(normalized);
    if (match?.[1] !== undefined) {
        const value = parseChineseNumber(match[1]);
        if (value !== undefined)
            return BigInt(value);
    }
    match = new RegExp(`^([${CN_NUM}]+|\\d{1,2})月(?:初)?([${CN_NUM}]+|\\d{1,2})[日号]?$`).exec(normalized);
    if (match?.[1] !== undefined && match[2] !== undefined) {
        const month = /^\d+$/.test(match[1]) ? Number(match[1]) : parseChineseNumber(match[1]);
        const day = /^\d+$/.test(match[2]) ? Number(match[2]) : parseChineseNumber(match[2]);
        if (month !== undefined && day !== undefined)
            return BigInt(month) * 100n + BigInt(day);
    }
    match = /^(\d{4})年(\d{1,2})月(\d{1,2})[日号]?$/.exec(normalized);
    if (match?.[1] !== undefined && match[2] !== undefined && match[3] !== undefined) {
        return BigInt(match[1]) * 10000n + BigInt(match[2]) * 100n + BigInt(match[3]);
    }
    match = new RegExp(`^初([${CN_NUM}]+)$`).exec(normalized);
    if (match?.[1] !== undefined) {
        const value = parseChineseNumber(match[1]);
        if (value !== undefined)
            return BigInt(value);
    }
    return undefined;
}
/**
 * 比较两个 at：同归一或同序数 → 'same'；都可数且不等 → less/greater；否则 'unknown'。
 * 注意：'same' 包含“同一时点的不同写法”（如 "108000" 与 "第108000日"）。
 */
export function compareFull04bClaimAt(left, right) {
    const a = normalizeFull04bDLabel(left);
    const b = normalizeFull04bDLabel(right);
    if (a === b)
        return 'same';
    const oa = atOrdinal(a);
    const ob = atOrdinal(b);
    if (oa !== undefined && ob !== undefined) {
        if (oa === ob)
            return 'same';
        return oa < ob ? 'less' : 'greater';
    }
    return 'unknown';
}
/* -------------------------------------------------------------------------- */
/* 读取单条 claim                                                              */
/* -------------------------------------------------------------------------- */
function readClaim(raw, index) {
    const where = `第 ${index + 1} 条主张`;
    if (!isFull04bDRecord(raw))
        throw new Full04bDReject('invalid', `${where}必须是对象`);
    rejectUnknownFull04bDKeys(raw, CLAIM_KEYS, where);
    const key = takeFull04bDLabel(raw.key, `${where}的 key`, FULL04B_D_LIMITS.claimKey);
    const value = takeFull04bDText(raw.value, `${where}的 value`, FULL04B_D_LIMITS.claimValue);
    const at = takeFull04bDLabel(raw.at, `${where}的 at`, FULL04B_D_LIMITS.claimAt);
    const origin = raw.origin;
    if (typeof origin !== 'string' || !CLAIM_ORIGIN_SET.has(origin)) {
        throw new Full04bDReject('invalid', `${where}的 origin 只能是 material、selected 或 consequence`);
    }
    let quote;
    if (raw.quote !== undefined) {
        quote = takeFull04bDText(raw.quote, `${where}的 quote`, FULL04B_D_LIMITS.quote);
    }
    const normKey = normalizeFull04bDLabel(key);
    if (normKey.length === 0) {
        throw new Full04bDReject('invalid', `${where}的 key 去掉空白标点后不能为空`);
    }
    if (normalizeFull04bDLabel(at).length === 0) {
        throw new Full04bDReject('invalid', `${where}的 at 去掉空白标点后不能为空`);
    }
    return {
        key,
        value,
        at,
        origin,
        ...(quote === undefined ? {} : { quote }),
        index,
        normKey,
    };
}
/* -------------------------------------------------------------------------- */
/* 分组、冲突、较早/较新                                                       */
/* -------------------------------------------------------------------------- */
function conflictBetween(left, right, reason) {
    throw new Full04bDReject('conflict', `第 ${left.index + 1} 条与第 ${right.index + 1} 条主张${reason}；未默选，请人工确认`);
}
/**
 * 拆一个同 key（归一）的组：
 * - 同序数（含同一时点的不同写法）且 value 不同 → conflict；
 * - 不可比较的 at 且 value 不同 → conflict；
 * - 可比较的 at 按序数取最大的一类为 claims，其余为 olderClaims；
 * - 同值但 at 不可比较 → 视为同时点（都进最新类，不替调用方选边）。
 */
function splitClaimGroup(list) {
    if (list.length <= 1)
        return { newer: list, older: [] };
    const parent = list.map((_, index) => index);
    const find = (start) => {
        let cursor = start;
        for (;;) {
            const next = parent[cursor];
            if (next === undefined || next === cursor)
                break;
            cursor = next;
        }
        let current = start;
        while (current !== cursor) {
            const next = parent[current];
            if (next === undefined)
                break;
            parent[current] = cursor;
            current = next;
        }
        return cursor;
    };
    const union = (a, b) => {
        const ra = find(a);
        const rb = find(b);
        if (ra !== rb)
            parent[rb] = ra;
    };
    for (let i = 0; i < list.length; i += 1) {
        const left = list[i];
        for (let j = i + 1; j < list.length; j += 1) {
            const right = list[j];
            const cmp = compareFull04bClaimAt(left.at, right.at);
            if (cmp === 'same') {
                if (left.value !== right.value)
                    conflictBetween(left, right, '同名同时点却值不同');
                union(i, j);
            }
            else if (cmp === 'unknown') {
                if (left.value !== right.value)
                    conflictBetween(left, right, '时点无法判定先后且值不同');
                union(i, j);
            }
        }
    }
    const classes = new Map();
    for (let index = 0; index < list.length; index += 1) {
        const root = find(index);
        const members = classes.get(root);
        if (members === undefined)
            classes.set(root, [index]);
        else
            members.push(index);
    }
    const classList = [...classes.values()];
    if (classList.length === 1) {
        return { newer: list, older: [] };
    }
    const dominated = classList.map(() => false);
    for (let i = 0; i < classList.length; i += 1) {
        const left = list[classList[i][0]];
        for (let j = 0; j < classList.length; j += 1) {
            if (i === j)
                continue;
            const right = list[classList[j][0]];
            const cmp = compareFull04bClaimAt(left.at, right.at);
            if (cmp === 'less')
                dominated[i] = true;
            else if (cmp === 'unknown')
                conflictBetween(left, right, '时点无法判定先后');
            else if (cmp === 'same')
                conflictBetween(left, right, '同名同时点却值不同');
        }
    }
    const maxIndexes = [];
    for (let i = 0; i < dominated.length; i += 1) {
        if (dominated[i] !== true)
            maxIndexes.push(i);
    }
    if (maxIndexes.length !== 1) {
        const first = list[0];
        const second = list[1];
        conflictBetween(first, second, '时点无法判定先后');
    }
    const maxClass = maxIndexes[0];
    const newerIndexes = new Set(classList[maxClass]);
    const newer = [];
    const older = [];
    for (let index = 0; index < list.length; index += 1) {
        if (newerIndexes.has(index))
            newer.push(list[index]);
        else
            older.push(list[index]);
    }
    return { newer, older };
}
function dedupeClaims(list) {
    const seen = new Set();
    const out = [];
    for (const record of list) {
        const id = JSON.stringify([record.key, record.value, record.at, record.origin, record.quote ?? null]);
        if (seen.has(id))
            continue;
        seen.add(id);
        out.push(record);
    }
    return out;
}
/**
 * 纯集合比较：校验 claims 形状/上限，按 key 分组做同名同时点冲突检测与较早/较新分流。
 * 不核 quote；不改入参。`claims === undefined` 视为空集合（derive 的缺省）。
 */
export function analyzeFull04bClaimSet(claims) {
    if (claims === undefined)
        return { claims: [], olderClaims: [] };
    if (!Array.isArray(claims))
        throw new Full04bDReject('invalid', 'claims 必须是数组');
    if (claims.length > FULL04B_D_LIMITS.claims) {
        throw new Full04bDReject('limit', `claims 最多 ${FULL04B_D_LIMITS.claims} 条`);
    }
    const records = [];
    for (let index = 0; index < claims.length; index += 1) {
        records.push(readClaim(claims[index], index));
    }
    const groups = new Map();
    for (const record of records) {
        const group = groups.get(record.normKey);
        if (group === undefined)
            groups.set(record.normKey, [record]);
        else
            group.push(record);
    }
    const newer = [];
    const older = [];
    for (const group of groups.values()) {
        const split = splitClaimGroup(group);
        newer.push(...split.newer);
        older.push(...split.older);
    }
    newer.sort((left, right) => left.index - right.index);
    older.sort((left, right) => left.index - right.index);
    return { claims: dedupeClaims(newer), olderClaims: dedupeClaims(older) };
}
/** 公开视图：只留 {key,value,at,origin}（quote 只供核对，不外露）。 */
export function full04bClaimSetPublic(analysis) {
    const pick = (record) => ({
        key: record.key,
        value: record.value,
        at: record.at,
        origin: record.origin,
    });
    return {
        claims: analysis.claims.map(pick),
        olderClaims: analysis.olderClaims.map(pick),
    };
}
/**
 * 公开导出（由 application/full04b-d-consequences.ts 再导出）：
 * 只做集合比较；quote 若给由调用方负责核（derive 里会核）。
 */
export function validateFull04bClaimSet(claims) {
    try {
        return { ok: true, value: full04bClaimSetPublic(analyzeFull04bClaimSet(claims)) };
    }
    catch (error) {
        if (error instanceof Full04bDReject)
            return full04bDFailure(error.code, error.message);
        return full04bDFailure('unavailable', '主张集合无法核对；未采用任何主张');
    }
}
/** 供测试/调用方判断：某条 claims 输入错误码常量以外的稳定说明用。 */
export function full04bClaimFailureCode(error) {
    return error instanceof Full04bDReject ? error.code : 'unavailable';
}
