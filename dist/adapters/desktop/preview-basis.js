import { selectPreviewClaims } from '../../domain/preview-claims.js';
import { classifyHeardFragment } from '../../domain/preview-hearing.js';
import { compareFulfillment } from '../../domain/preview-fulfillment.js';
import { locatePreviewBasis } from '../../domain/preview-location.js';
/**
 * 从本次响应的冻结正文与计划生成提示数据。
 * 无听闻、无兑现目标项时返回 undefined（调用方完全省略字段）。
 * 计划形状不符（旧回包/缺字段）时同样返回 undefined；子模块异常由调用方兜底。
 */
export function buildPreviewBasisCheck(text, plan) {
    if (typeof text !== 'string' || plan === null || typeof plan !== 'object')
        return undefined;
    const knowledgeChanges = plan.knowledgeChanges;
    const stateChanges = plan.stateChanges;
    if (!Array.isArray(knowledgeChanges) || !Array.isArray(stateChanges))
        return undefined;
    const claims = selectPreviewClaims(plan);
    if (claims.heard.length === 0 && claims.fulfilled.length === 0)
        return undefined;
    const heard = claims.heard.map(index => {
        const change = knowledgeChanges[index];
        if (change === undefined)
            throw new Error(`听闻下标越界：${String(index)}`);
        return {
            index,
            fragment: classifyHeardFragment(change),
            at: locatePreviewBasis(text, change.basisQuote),
        };
    });
    const fulfilled = claims.fulfilled.map(index => {
        const change = stateChanges[index];
        if (change === undefined)
            throw new Error(`兑现下标越界：${String(index)}`);
        const compared = compareFulfillment(stateChanges, index);
        const at = locatePreviewBasis(text, change.basisQuote);
        if (compared.openIndex === null) {
            return { index, comparison: compared.comparison, openIndex: null, at, openAt: null };
        }
        const open = stateChanges[compared.openIndex];
        if (open === undefined)
            throw new Error(`许诺下标越界：${String(compared.openIndex)}`);
        return {
            index,
            comparison: compared.comparison,
            openIndex: compared.openIndex,
            at,
            openAt: locatePreviewBasis(text, open.basisQuote),
        };
    });
    return {
        scope: claims.scope,
        heard,
        fulfilled,
        omittedHeard: claims.omittedHeard,
        omittedFulfilled: claims.omittedFulfilled,
    };
}
/* ------------------------------------------------------------------ */
/* 渲染：只接受结构合法的本次响应字段，输出固定短语与整数              */
/* ------------------------------------------------------------------ */
const FRAGMENT_LABELS = {
    absent: '未附片段',
    whole_basis: '片段同引文',
    part: '片段在引文内',
    unmatched: '片段未匹配',
};
const PAIRED_LABELS = {
    same_quote: '同引',
    different_quote: '异引',
};
function asRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? value
        : undefined;
}
function onlyKeys(record, allowed) {
    return Object.keys(record).every(key => allowed.includes(key));
}
function isSafeInteger(value) {
    return typeof value === 'number' && Number.isSafeInteger(value);
}
function isIndex(value, length) {
    return isSafeInteger(value) && value >= 0 && value < length;
}
function isCount(value) {
    return isSafeInteger(value) && value >= 0;
}
function validSpot(value) {
    const record = asRecord(value);
    if (record === undefined || !onlyKeys(record, ['match', 'points', 'more']))
        return undefined;
    const match = record.match;
    if (match !== 'unique' && match !== 'multiple' && match !== 'missing')
        return undefined;
    if (!Array.isArray(record.points) || record.points.length > 3)
        return undefined;
    if (typeof record.more !== 'boolean')
        return undefined;
    const points = [];
    for (const raw of record.points) {
        const point = asRecord(raw);
        if (point === undefined || !onlyKeys(point, ['offset', 'line']))
            return undefined;
        const { offset, line } = point;
        if (!isSafeInteger(offset) || offset < 0)
            return undefined;
        if (!isSafeInteger(line) || line < 1)
            return undefined;
        const previous = points.at(-1);
        if (previous && (offset <= previous.offset || line < previous.line
            || line - previous.line > offset - previous.offset))
            return undefined;
        points.push({ offset, line });
    }
    if (match === 'missing' && points.length !== 0)
        return undefined;
    if (match === 'unique' && points.length !== 1)
        return undefined;
    if (match === 'multiple' && points.length < 2)
        return undefined;
    if (record.more && points.length !== 3)
        return undefined;
    return { match, points, more: record.more };
}
function validHeardItem(value, knowledgeCount) {
    const record = asRecord(value);
    if (record === undefined || !onlyKeys(record, ['index', 'fragment', 'at']))
        return undefined;
    if (!isIndex(record.index, knowledgeCount))
        return undefined;
    const fragment = record.fragment;
    if (typeof fragment !== 'string' || !Object.hasOwn(FRAGMENT_LABELS, fragment))
        return undefined;
    const at = validSpot(record.at);
    if (at === undefined)
        return undefined;
    return { index: record.index, fragment: fragment, at };
}
function validFulfilledItem(value, stateCount) {
    const record = asRecord(value);
    if (record === undefined || !onlyKeys(record, ['index', 'comparison', 'openIndex', 'at', 'openAt']))
        return undefined;
    if (!isIndex(record.index, stateCount))
        return undefined;
    const comparison = record.comparison;
    if (comparison !== 'same_quote' && comparison !== 'different_quote' && comparison !== 'unpaired')
        return undefined;
    const at = validSpot(record.at);
    if (at === undefined)
        return undefined;
    if (comparison === 'unpaired') {
        if (record.openIndex !== null || record.openAt !== null)
            return undefined;
        return { index: record.index, comparison, openIndex: null, at, openAt: null };
    }
    if (!isIndex(record.openIndex, stateCount) || record.openIndex >= record.index)
        return undefined;
    const openAt = validSpot(record.openAt);
    if (openAt === undefined)
        return undefined;
    return { index: record.index, comparison, openIndex: record.openIndex, at, openAt };
}
function validCheck(value, knowledgeCount, stateCount) {
    const record = asRecord(value);
    if (record === undefined
        || !onlyKeys(record, ['scope', 'heard', 'fulfilled', 'omittedHeard', 'omittedFulfilled']))
        return undefined;
    if (record.scope !== 'plan_only')
        return undefined;
    if (!Array.isArray(record.heard) || !Array.isArray(record.fulfilled))
        return undefined;
    if (record.heard.length > 4 || record.fulfilled.length > 4)
        return undefined;
    if (record.heard.length === 0 && record.fulfilled.length === 0)
        return undefined;
    if (!isCount(record.omittedHeard) || !isCount(record.omittedFulfilled))
        return undefined;
    const heard = [];
    for (const raw of record.heard) {
        const item = validHeardItem(raw, knowledgeCount);
        if (item === undefined)
            return undefined;
        heard.push(item);
    }
    const fulfilled = [];
    for (const raw of record.fulfilled) {
        const item = validFulfilledItem(raw, stateCount);
        if (item === undefined)
            return undefined;
        fulfilled.push(item);
    }
    return {
        scope: 'plan_only',
        heard,
        fulfilled,
        omittedHeard: record.omittedHeard,
        omittedFulfilled: record.omittedFulfilled,
    };
}
function formatSpot(spot) {
    if (spot.match === 'missing')
        return '未定位';
    const lines = spot.points.map(point => `第${String(point.line)}行`);
    if (spot.match === 'unique')
        return `${lines[0] ?? '未定位'}${spot.more ? '，还有位置' : ''}`;
    return `多处（${lines.join('、')}${spot.more ? '，还有位置' : ''}）`;
}
function formatHeard(item) {
    return `- 听闻#${String(item.index + 1)}：${FRAGMENT_LABELS[item.fragment]}；依据${formatSpot(item.at)}。`;
}
function formatFulfilled(item) {
    const basis = `依据${formatSpot(item.at)}`;
    if (item.comparison === 'unpaired' || item.openIndex === null || item.openAt === null) {
        return `- 兑现#${String(item.index + 1)}：${basis}；本计划未配对。`;
    }
    return `- 兑现#${String(item.index + 1)}：${basis}；许诺#${String(item.openIndex + 1)} ${formatSpot(item.openAt)}；${PAIRED_LABELS[item.comparison]}。`;
}
/** 仅查回执里能验证的约束。没有正文，不猜具体命中，也不读盘补查。 */
function matchesReceipt(response, plan, check) {
    const count = response.charCount;
    if (!isCount(count) || count === 0 || response.reviewVerdict !== 'pass'
        || response.formalStateWritten !== false || !Array.isArray(plan.relationshipChanges))
        return false;
    const ids = [response.continuationId, response.previewId, response.draftId, response.reviewId,
        response.draftTextSha256, plan.chapterTitle, plan.predecessorChapterId, plan.predecessorRevisionId];
    if (ids.some(id => typeof id !== 'string' || !id.trim()))
        return false;
    const fits = (spot, quote) => {
        const length = quote.trim().length;
        return length > 0 && length <= count && spot.points.every(point => point.offset <= count - length && point.line <= point.offset + 1);
    };
    const claims = selectPreviewClaims(plan);
    if (claims.omittedHeard !== check.omittedHeard || claims.omittedFulfilled !== check.omittedFulfilled
        || claims.heard.length !== check.heard.length || claims.fulfilled.length !== check.fulfilled.length)
        return false;
    for (const [position, item] of check.heard.entries()) {
        const change = plan.knowledgeChanges[item.index];
        if (claims.heard[position] !== item.index || !change || !fits(item.at, change.basisQuote)
            || classifyHeardFragment(change) !== item.fragment)
            return false;
    }
    for (const [position, item] of check.fulfilled.entries()) {
        const change = plan.stateChanges[item.index];
        if (claims.fulfilled[position] !== item.index || !change || !fits(item.at, change.basisQuote))
            return false;
        const pair = compareFulfillment(plan.stateChanges, item.index);
        if (pair.comparison !== item.comparison || pair.openIndex !== item.openIndex)
            return false;
        if (item.openIndex !== null) {
            const open = plan.stateChanges[item.openIndex];
            if (!open || !item.openAt || !fits(item.openAt, open.basisQuote))
                return false;
            if (pair.comparison === 'same_quote' && JSON.stringify(item.at) !== JSON.stringify(item.openAt))
                return false;
        }
    }
    return true;
}
/** 纯格式化只查字段形状。正式工具渲染还必须核对响应元数据及本次计划。 */
export function renderPreviewBasisHint(value, mode = 'format') {
    try {
        const response = asRecord(value);
        if (response === undefined || response.ok !== true)
            return undefined;
        const plan = asRecord(response.plan);
        if (plan === undefined || !Array.isArray(plan.knowledgeChanges) || !Array.isArray(plan.stateChanges))
            return undefined;
        const check = validCheck(response.basisCheck, plan.knowledgeChanges.length, plan.stateChanges.length);
        if (check === undefined)
            return undefined;
        if (mode === 'receipt' && !matchesReceipt(response, plan, check))
            return undefined;
        const lines = [
            '依据核对（仅核对提案，不证明听见或兑现；下列位置是正文内线索，不是作者要输入的偏移）：',
        ];
        for (const item of check.heard)
            lines.push(formatHeard(item));
        for (const item of check.fulfilled)
            lines.push(formatFulfilled(item));
        if (check.omittedHeard > 0)
            lines.push(`- 另有听闻 ${String(check.omittedHeard)} 项未列出。`);
        if (check.omittedFulfilled > 0)
            lines.push(`- 另有兑现 ${String(check.omittedFulfilled)} 项未列出。`);
        lines.push('请用 writing_read_draft 回读同一版冻结正文，核对实际收件或兑现动作；这只是回读线索，不要求作者填表或确认，不新增工具调用，不改正式采用。');
        return lines.join('\n');
    }
    catch {
        return undefined;
    }
}
