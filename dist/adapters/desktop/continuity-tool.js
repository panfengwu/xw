/**
 * F02｜普通“写作”的续章试读入口。
 *
 * This adapter is deliberately a thin composition layer: persistence and
 * permission live in A's `BookAccess`, world/material selection lives in B,
 * and actor dispatch lives in C.  The model can supply only the text of a
 * candidate and a short draft handle; the current book position, selected
 * parent, review/card and all author decisions come from the host.
 */
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { dialogueChoiceHint } from '../../domain/full-cast-dialogue.js';
import { normalizeDraftText } from '../../domain/continuation.js';
import { joinPath, normalizeProjectDir } from '../../domain/project.js';
import { TRIAL_ERROR_CONFLICT, TRIAL_ERROR_DECLINED, TRIAL_ERROR_INVALID, TRIAL_ERROR_MISSING, TRIAL_ERROR_NO_CANDIDATES, TRIAL_ERROR_STALE, TRIAL_ERROR_UNAVAILABLE, } from '../../application/trial-progress-contract.js';
import { openBeat } from '../../application/continuity-actors.js';
import { inspectSource, loadScene } from '../../application/continuity-material.js';
import { createChapterLine } from '../../application/series-chapter.js';
import { createActorPresetManager, DEFAULT_ACTOR_PRESET } from './actor-preset.js';
import { createNativeActorRuntime } from './actor-runtime.js';
import { CHAPTER_TRIAL_TOOL, chapterPreviewMeta, installChapterTrialProjection } from './continuity-preview.js';
import { normalizeContinuityStartArgs04, stripCandidatePadding } from './continuity-args-04.js';
import { PROJECT_DIR_PROPERTY, ToolArgsError, argsRecord, callContext, genericCard, optionalString, requiredString, renderFailure, requireRuntime, textBlock, toJson, } from './tools.js';
export { CHAPTER_TRIAL_TOOL };
export const CONTINUITY_ACTIONS = [
    'start',
    'freeze',
    'read',
    'review',
    'preview',
    'choose',
    'from_formal',
    'attach',
    'rehearse',
    'respond',
];
export const CHAPTER_QUESTION_PICK = 'trial-chapter-pick';
export const CHAPTER_QUESTION_FORMAL = 'trial-chapter-formal';
export const CHAPTER_QUESTION_SOURCE = 'trial-chapter-source';
export const CHAPTER_QUESTION_ACTORS = 'trial-chapter-actors';
const PICK_CANCEL = '取消';
const SOURCE_CONFIRM = '绑定本书资料';
const SOURCE_CANCEL = '取消';
const ACTORS_CONFIRM = '允许本场试演';
const ACTORS_CANCEL = '取消';
const MATERIAL_FILE = '试读场景.json';
const DEFAULT_ACTOR_TIMEOUT_MS = 90_000;
const MAX_ACTIVE_STATES = 12;
const MAX_ACTION_RECORDS = 512;
const MAX_EXCERPT_LABEL = 72;
const MAX_TITLE_LENGTH = 200;
const MAX_TEXT_LENGTH = 1_000_000;
const HASH_PATTERN = /^sha256:[0-9a-f]{64}$/u;
const CONTROL_PATTERN = /[\p{Cc}\u2028\u2029]/u;
const ACTION_KEYS = {
    start: new Set(['action', 'projectDir']),
    freeze: new Set(['action', 'projectDir', 'chapterTitle', 'text', 'retain']),
    read: new Set(['action', 'projectDir', 'draftId']),
    review: new Set(['action', 'projectDir', 'draftId', 'verdict', 'summary', 'findings']),
    preview: new Set(['action', 'projectDir', 'draftId']),
    choose: new Set(['action', 'projectDir']),
    from_formal: new Set(['action', 'projectDir']),
    attach: new Set(['action', 'projectDir']),
    rehearse: new Set(['action', 'projectDir']),
    respond: new Set(['action', 'projectDir', 'selected', 'deliveries']),
};
const CODE_MESSAGES = {
    [TRIAL_ERROR_MISSING]: '没有这本书的试读进度记录',
    [TRIAL_ERROR_DECLINED]: '作者未确认，本次未写入或未继续',
    [TRIAL_ERROR_UNAVAILABLE]: '试读进度暂不可用，未变更任何进度',
    [TRIAL_ERROR_INVALID]: '请求或当前书位无效，未变更任何进度',
    [TRIAL_ERROR_STALE]: '当前稿、书位或资料已变化，请重新读取当前稿',
    [TRIAL_ERROR_CONFLICT]: '当前试读进度已变化，未写入；请重新读取当前稿',
    [TRIAL_ERROR_NO_CANDIDATES]: '当前没有已交付且通过同版回读的续章候选；请先 freeze → read → review pass → preview',
};
const failure = (code, message = CODE_MESSAGES[code]) => ({
    ok: false,
    code,
    message,
});
/**
 * freeze(retain) 的失败原因直接写在普通、可枚举的 message 字符串里：宿主会要求
 * 所有自有键都是可枚举字符串数据键，再对独立 JSON 副本深冻结后 render；不能靠
 * Symbol、不可枚举属性或对象身份把原因带到 render。
 */
const CARRY_MISSING_MESSAGE = '本稿找不到要保留的原句、同刻动作或已核实的实收片段（retain 引用的片段至少有一项未命中）；未冻结候选。'
    + '若主笔决定不再保留该项，可把对应 ref 从 retain 去掉后，用同一正文重新 freeze，不必改回原句；'
    + '系统不会自动删改 retain 或正文。';
const CARRY_MULTIPLE_MESSAGE = '同句或同刻动作在本稿出现多处，无法唯一确定位置；未冻结候选。'
    + '若主笔决定不再保留该项，可把对应 ref 从 retain 去掉后，用同一正文重新 freeze，或先让该片段在本稿只出现一次；'
    + '系统不会自动挑任一处，也不会删改 retain。';
const CARRY_STALE_MESSAGE = '本场保留依据已真实过期：当前稿、书位或资料已变化；未冻结候选。'
    + '请重新 start 读取当前稿，再决定是否保留；不要沿用旧 ref。';
const CARRY_UNAVAILABLE_MESSAGE = '无权或无来源：retain 引用了当前不能保留的 ref（未选、非本场、旧场或伪造编号，或本场第二拍尚未完成）；未冻结候选。'
    + '请只引用本场 respond 回执 retainable 中的 ref。';
const CARRY_AMBIGUOUS_MESSAGE = '本场存在多个或歧义的试演保留来源，无法唯一核对；未冻结候选。请重新 start 并只按当前一场 respond 后的 retainable 引用。';
const CARRY_SLICE_MESSAGE = '可保留片段不在本稿唯一位置；未冻结候选';
/** entry-scene 桥的失败可能带普通数据 reason；只在有证据时细分，不能把所有 conflict 当重句。 */
function carryFailureFromBridge(code, reason) {
    // 这些旧安全码的语义不属于 retain 原因分类；无论桥是否附 reason 都保持旧映射，
    // 不能把 invalid/unavailable 等改成 stale 或丢失原码。
    if (code === 'invalid' || code === 'limit' || code === 'scope'
        || code === 'declined' || code === 'unavailable') {
        return lineFailure('freeze', code);
    }
    switch (reason) {
        case 'quote_missing':
        case 'missing':
            return failure(TRIAL_ERROR_STALE, CARRY_MISSING_MESSAGE);
        case 'quote_multiple':
            return failure(TRIAL_ERROR_CONFLICT, CARRY_MULTIPLE_MESSAGE);
        case 'ref_unavailable':
        case 'no_source':
            return failure(TRIAL_ERROR_STALE, CARRY_UNAVAILABLE_MESSAGE);
        case 'stale':
            return failure(TRIAL_ERROR_STALE, CARRY_STALE_MESSAGE);
        case 'ambiguous_state':
            return failure(TRIAL_ERROR_CONFLICT, CARRY_AMBIGUOUS_MESSAGE);
        case 'slice_mismatch':
            return failure(TRIAL_ERROR_STALE, CARRY_SLICE_MESSAGE);
        default:
            break;
    }
    switch (code) {
        case 'missing':
            return failure(TRIAL_ERROR_STALE, CARRY_MISSING_MESSAGE);
        case 'conflict':
            return failure(TRIAL_ERROR_CONFLICT, CARRY_AMBIGUOUS_MESSAGE);
        case 'blocked':
            return failure(TRIAL_ERROR_STALE, CARRY_UNAVAILABLE_MESSAGE);
        case 'stale':
            return failure(TRIAL_ERROR_STALE, CARRY_STALE_MESSAGE);
        default:
            return lineFailure('freeze', code);
    }
}
/** 旧绑定 beat 的 carryFor 只有“多处命中”才会返回 conflict，可据此细分。 */
function carryFailureFromLegacyBeat(code) {
    switch (code) {
        case 'missing': return failure(TRIAL_ERROR_STALE, CARRY_MISSING_MESSAGE);
        case 'conflict': return failure(TRIAL_ERROR_CONFLICT, CARRY_MULTIPLE_MESSAGE);
        case 'blocked': return failure(TRIAL_ERROR_STALE, CARRY_UNAVAILABLE_MESSAGE);
        case 'stale': return failure(TRIAL_ERROR_STALE, CARRY_STALE_MESSAGE);
        default: return lineFailure('freeze', code);
    }
}
function asRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? value
        : undefined;
}
function nonemptyString(value, max = MAX_TITLE_LENGTH) {
    return typeof value === 'string' && value.length > 0 && value.length <= max && value.trim().length > 0;
}
function sha256(text) {
    return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}
function safeId(prefix) {
    return `${prefix}-${randomUUID().replace(/-/gu, '').slice(0, 16)}`;
}
function mapBookCode(code, missing = TRIAL_ERROR_MISSING) {
    switch (code) {
        case 'missing': return missing;
        case 'declined': return TRIAL_ERROR_DECLINED;
        case 'conflict': return TRIAL_ERROR_CONFLICT;
        case 'stale': return TRIAL_ERROR_STALE;
        case 'invalid': return TRIAL_ERROR_INVALID;
        case 'scope': return TRIAL_ERROR_INVALID;
        case 'blocked': return TRIAL_ERROR_STALE;
        case 'limit': return TRIAL_ERROR_INVALID;
        case 'unavailable': return TRIAL_ERROR_UNAVAILABLE;
        default: return TRIAL_ERROR_UNAVAILABLE;
    }
}
function mapLineCode(action, code, hasCommittedProjection) {
    if (action === 'choose') {
        if (code === 'missing' || code === 'blocked') {
            return hasCommittedProjection ? TRIAL_ERROR_NO_CANDIDATES : TRIAL_ERROR_STALE;
        }
        if (code === 'declined')
            return TRIAL_ERROR_DECLINED;
        if (code === 'stale')
            return TRIAL_ERROR_STALE;
        if (code === 'conflict')
            return TRIAL_ERROR_CONFLICT;
        if (code === 'invalid' || code === 'scope' || code === 'limit')
            return TRIAL_ERROR_INVALID;
        if (code === 'unavailable')
            return TRIAL_ERROR_UNAVAILABLE;
        return TRIAL_ERROR_STALE;
    }
    switch (code) {
        case 'missing':
        case 'blocked':
            return TRIAL_ERROR_STALE;
        case 'declined':
            return TRIAL_ERROR_DECLINED;
        case 'conflict':
            return TRIAL_ERROR_CONFLICT;
        case 'stale':
            return TRIAL_ERROR_STALE;
        case 'invalid':
        case 'scope':
        case 'limit':
            return TRIAL_ERROR_INVALID;
        case 'unavailable':
            return TRIAL_ERROR_UNAVAILABLE;
        default:
            return TRIAL_ERROR_UNAVAILABLE;
    }
}
function lineFailure(action, code, hasCommittedProjection = false, message) {
    const mapped = mapLineCode(action, code, hasCommittedProjection);
    return failure(mapped, message ?? CODE_MESSAGES[mapped]);
}
function cloneSelected(selected) {
    return structuredClone(selected);
}
function sameSelected(left, right) {
    return isDeepStrictEqual(left, right);
}
function rowOfSelected(selected) {
    return {
        action: 'choose',
        ok: true,
        formalStateWritten: false,
        order: selected.chapter.order,
        chapterTitle: selected.chapter.title,
        revision: selected.chapter.revision,
    };
}
function pickOptionLabel(index, title, text, others, hint) {
    const cleanTitle = [...title.replace(/\s+/gu, ' ').trim()].slice(0, 36).join('');
    const current = text.replace(/\s+/gu, ' ').trim();
    let furthest = 0;
    // Distinguish even siblings that share a longer prefix than a third candidate.
    for (const peer of others) {
        if (peer === current)
            continue;
        let offset = 0;
        const size = Math.min(current.length, peer.length);
        while (offset < size && current[offset] === peer[offset])
            offset++;
        furthest = Math.max(furthest, offset);
    }
    let start = Math.max(0, furthest - 20);
    if (start > 0 && /[\uDC00-\uDFFF]/u.test(current[start] ?? ''))
        start--;
    const shown = [...current.slice(start, start + MAX_EXCERPT_LABEL * 2)].slice(0, MAX_EXCERPT_LABEL).join('');
    return `第${index + 1}份 · ${cleanTitle} · “${start ? '…' : ''}${shown}${start + shown.length < current.length ? '…' : ''}”${hint === undefined ? '' : ` · ${hint}`}`;
}
function publicRows(rows) {
    const out = [];
    for (const row of rows) {
        if (asRecord(row) === undefined || typeof row.actor !== 'string' || typeof row.state !== 'string')
            continue;
        out.push({
            actor: row.actor,
            state: row.state,
            ...(row.ref === undefined ? {} : { ref: row.ref }),
            ...(row.outcome === undefined ? {} : { outcome: row.outcome }),
            ...(row.text === undefined ? {} : { text: row.text }),
            ...(row.actionText === undefined ? {} : { actionText: row.actionText }),
        });
    }
    return out;
}
function cleanRetainable(value) {
    const seen = new Set();
    const out = [];
    for (const item of value) {
        if (typeof item !== 'string' || item.length === 0 || seen.has(item))
            continue;
        seen.add(item);
        out.push(item);
    }
    return out;
}
function renderMaterialLines(material) {
    const writer = asRecord(material);
    if (writer === undefined)
        return ['资料：未绑定（仍可续读）。'];
    const lines = ['资料：已按本书当前书位绑定。'];
    if (typeof writer.protagonist === 'string')
        lines.push(`主角：${writer.protagonist}`);
    for (const [label, key] of [['已定', 'locked'], ['委托', 'delegated'], ['保留', 'reserved']]) {
        const items = Array.isArray(writer[key]) ? writer[key].filter((item) => typeof item === 'string') : [];
        if (items.length > 0)
            lines.push(`${label}：${items.join('、')}`);
    }
    const local = Array.isArray(writer.local) ? writer.local : [];
    if (local.length > 0) {
        lines.push('有限本地事实（至多 8 条，按时间正序）：');
        for (const item of local) {
            const fact = asRecord(item);
            if (fact === undefined || typeof fact.text !== 'string')
                continue;
            lines.push(`- [${String(fact.at ?? '')}] ${fact.text}`);
        }
    }
    if (writer.partial === true)
        lines.push('资料预算有缺口：以上只是已取到的本地片段，不把没取到当没有。');
    return lines;
}
function renderRows(rows, retainable) {
    const lines = [];
    if (Array.isArray(rows)) {
        for (const value of rows) {
            const row = asRecord(value);
            if (row === undefined)
                continue;
            const parts = [`- ${String(row.actor ?? '')} · ${String(row.state ?? '')}`];
            if (typeof row.ref === 'string')
                parts.push(`ref=${row.ref}`);
            if (typeof row.outcome === 'string')
                parts.push(row.outcome);
            if (typeof row.text === 'string' && row.text.length > 0)
                parts.push(`“${row.text}”`);
            if (typeof row.actionText === 'string' && row.actionText.length > 0)
                parts.push(`动作：${row.actionText}`);
            lines.push(parts.join(' · '));
        }
    }
    const refs = Array.isArray(retainable) ? retainable.filter((item) => typeof item === 'string') : [];
    if (refs.length > 0)
        lines.push(`本场可保留的 ref：${refs.join('、')}`);
    if (lines.length === 0)
        lines.push('本拍没有可展示的候选。');
    return lines;
}
function renderContinuity(value, hasPanel) {
    const result = asRecord(value);
    if (result === undefined)
        return [textBlock('续章试读结果无法识别。')];
    if (result.ok !== true)
        return renderFailure(result);
    const action = result.action;
    if (action === 'start') {
        const nextOrder = typeof result.nextOrder === 'number' ? result.nextOrder : '?';
        return [textBlock([
                `继续试读：《${String(result.chapterTitle ?? '')}》· 第${String(result.order ?? '')}章；下一章号 ${String(nextOrder)}。`,
                `当前版本：${String(result.revision ?? '')}`,
                ...renderMaterialLines(result.material),
                '===== 当前已选原文开始 =====',
                String(result.text ?? ''),
                '===== 当前已选原文结束 =====',
                '只供主笔读回；未登记、未采用。若没有资料，照常续写。',
            ].join('\n'))];
    }
    if (action === 'freeze' || action === 'read') {
        return [textBlock([
                action === 'freeze'
                    ? `已冻结续章候选《${String(result.chapterTitle ?? '')}》· ${String(result.draftId ?? '')} · ${String(result.revision ?? '')}`
                    : `已读回续章候选 ${String(result.draftId ?? '')} · ${String(result.revision ?? '')}`,
                '===== 候选原文开始 =====',
                String(result.text ?? ''),
                '===== 候选原文结束 =====',
                action === 'freeze'
                    ? '候选未推进书位。下一步用同一 draftId 的 read 回读，再 review；改了正文须重新 freeze。'
                    : '下一步用同一 draftId 提交 review；通过才可 preview。',
            ].join('\n'))];
    }
    if (action === 'review') {
        return [textBlock([
                `已记录续章同版审核：${String(result.verdict ?? '')} · ${String(result.draftId ?? '')}`,
                result.verdict === 'pass'
                    ? '通过只对这份冻结全文有效。下一步 preview；通过不代表作者已选择或已推进书位。'
                    : '有阻断，当前候选不能展示；按授权修改后重新 freeze、read、review。',
            ].join('\n'))];
    }
    if (action === 'preview') {
        const lines = [
            `已展示第${String(result.order ?? '')}章《${String(result.chapterTitle ?? '')}》续章候选：${String(result.draftId ?? '')} · ${String(result.revision ?? '')}。`,
            '候选未推进书位，仍以当前已选稿为准。作者要明确从这一版继续时，再用 choose 发起单选；不要代选。',
        ];
        if (!hasPanel && typeof result.text === 'string')
            lines.push(result.text);
        return [textBlock(lines.join('\n'))];
    }
    if (action === 'choose') {
        return [textBlock([
                `已选定续章《${String(result.chapterTitle ?? '')}》· 第${String(result.order ?? '')}章 · ${String(result.revision ?? '')}。`,
                '当前试读进度已推进；正文不在本回包重复，下一步用 start 或 resume 读回当前已选全文。未登记、未采用。',
            ].join('\n'))];
    }
    if (action === 'from_formal') {
        return [textBlock([
                `已从正式接点建立试读起点：《${String(result.chapterTitle ?? '')}》· 第${String(result.order ?? '')}章 · ${String(result.revision ?? '')}。`,
                '只另起试读进度，不登记、不采用，也不改写正式接点。下一步用 start 读回全文。',
            ].join('\n'))];
    }
    if (action === 'attach') {
        return [textBlock('已绑定本书当前的场景资料修订；原文未改，未登记、未采用。资料之后变化会停止续读，须作者再次明确绑定。')];
    }
    if (action === 'rehearse' || action === 'respond') {
        return [textBlock([
                action === 'rehearse' ? '已记录本场人物试演第一拍（独立请求，候选不是已发生）。' : '已记录本场人物试演第二拍（至多两拍；候选不是已发生）。',
                ...renderRows(result.rows, result.retainable),
                '候选不写入正文或正式状态；若要保留有据片段，在 freeze 的 retain 中只引用本场 retainable 的 ref。',
            ].join('\n'))];
    }
    return [textBlock('已完成续章试读动作。')];
}
function parseReviewFindings(value) {
    if (!Array.isArray(value))
        throw new ToolArgsError('review 的 findings 必须是数组');
    return value.map((item, index) => {
        const finding = asRecord(item);
        if (finding === undefined)
            throw new ToolArgsError(`findings[${String(index)}] 必须是对象`);
        const allowed = new Set(['severity', 'quote', 'note']);
        if (Object.keys(finding).some(key => !allowed.has(key))) {
            throw new ToolArgsError(`findings[${String(index)}] 只接受 severity、quote、note`);
        }
        const severity = requiredString(finding, 'severity');
        if (severity !== 'blocking' && severity !== 'advisory') {
            throw new ToolArgsError(`findings[${String(index)}].severity 只能是 blocking 或 advisory`);
        }
        return {
            severity,
            quote: requiredString(finding, 'quote'),
            note: requiredString(finding, 'note'),
        };
    });
}
function parseRetain(value) {
    if (value === undefined)
        return [];
    if (!Array.isArray(value))
        throw new ToolArgsError('retain 必须是字符串数组');
    for (const [index, item] of value.entries()) {
        if (typeof item !== 'string' || item.length === 0 || item.length > 200 || item.trim() !== item) {
            throw new ToolArgsError(`retain[${String(index)}] 必须是本场 retainable 的 ref`);
        }
    }
    return [...value];
}
function parseSelectedRefs(value) {
    if (!Array.isArray(value))
        throw new ToolArgsError('respond 的 selected 必须是字符串数组');
    for (const [index, item] of value.entries()) {
        if (typeof item !== 'string' || item.length === 0 || item.length > 200) {
            throw new ToolArgsError(`selected[${String(index)}] 必须是本拍候选 ref`);
        }
    }
    return [...value];
}
function parseDeliveries(value) {
    if (!Array.isArray(value))
        throw new ToolArgsError('respond 的 deliveries 必须是数组');
    const allowed = new Set(['ref', 'to', 'channel', 'fragment', 'recognized']);
    return value.map((item, index) => {
        const raw = asRecord(item);
        if (raw === undefined)
            throw new ToolArgsError(`deliveries[${String(index)}] 必须是对象`);
        if (Object.keys(raw).some(key => !allowed.has(key))) {
            throw new ToolArgsError(`deliveries[${String(index)}] 只接受 ref、to、channel、fragment、recognized`);
        }
        const ref = requiredString(raw, 'ref');
        const to = requiredString(raw, 'to');
        const channel = requiredString(raw, 'channel');
        if (channel !== 'heard' && channel !== 'half_heard' && channel !== 'saw') {
            throw new ToolArgsError(`deliveries[${String(index)}].channel 只能是 heard、half_heard 或 saw`);
        }
        const fragment = requiredString(raw, 'fragment');
        if (raw.recognized !== undefined && typeof raw.recognized !== 'boolean') {
            throw new ToolArgsError(`deliveries[${String(index)}].recognized 必须是布尔值`);
        }
        return {
            ref,
            to,
            channel,
            fragment,
            ...(raw.recognized === undefined ? {} : { recognized: raw.recognized }),
        };
    });
}
export function createContinuityTool(ctx, options) {
    // Only a real book access owned by the existing trial-progress runtime is usable.
    if (options?.books === undefined)
        throw new Error('续章试读缺少同书书位入口');
    const books = options.books;
    const hasPanel = installChapterTrialProjection(ctx);
    const states = new Map();
    const actions = new Map();
    const inFlight = new Map();
    const pendingDecisions = new Set();
    let presetManager;
    let disposed = false;
    const materialPort = (workspace, projectDir) => ({
        async read() {
            const relative = joinPath(projectDir, MATERIAL_FILE);
            const folder = await workspace.identityOf(projectDir);
            const file = await workspace.identityOf(relative);
            if (!folder.ok || !file.ok || file.identity !== `${folder.identity.replace(/\/+$/u, '')}/${MATERIAL_FILE}`) {
                throw new Error('material_scope_changed');
            }
            const stat = await workspace.stat(relative);
            if (!stat.ok)
                throw new Error('material_unavailable');
            if (!stat.exists)
                return undefined;
            if (stat.kind !== 'file')
                throw new Error('material_not_file');
            const got = await workspace.readText(relative);
            const after = await workspace.identityOf(relative);
            if (!after.ok || after.identity !== file.identity)
                throw new Error('material_scope_changed');
            if (got.ok)
                return got.text;
            if (got.code === 'not_found')
                return undefined;
            throw new Error('material_read_unavailable');
        },
        hash: sha256,
    });
    const closeBeat = (beat) => {
        try {
            beat.detach();
        }
        catch { /* noop */ }
        try {
            beat.controller.abort();
        }
        catch { /* noop */ }
        try {
            beat.session.close();
        }
        catch { /* noop */ }
    };
    const releaseState = (state) => {
        if (state.beat !== null) {
            closeBeat(state.beat);
            state.beat = null;
        }
        state.scene = null;
    };
    const dropState = (key) => {
        const state = states.get(key);
        if (state === undefined)
            return;
        releaseState(state);
        states.delete(key);
    };
    const touchState = (state) => {
        if (states.get(state.scopeKey) === state) {
            states.delete(state.scopeKey);
            states.set(state.scopeKey, state);
        }
    };
    const rememberState = (state) => {
        states.set(state.scopeKey, state);
        touchState(state);
        while (states.size > MAX_ACTIVE_STATES) {
            const oldest = states.keys().next().value;
            if (oldest === undefined || oldest === state.scopeKey)
                break;
            dropState(oldest);
        }
    };
    const closeAll = () => {
        for (const key of [...states.keys()])
            dropState(key);
    };
    const scopeOf = async (callCtx, runtime, projectDir) => {
        const workspace = callCtx.workspace;
        let cwd;
        try {
            cwd = runtime.workingDirectory.get(runtime.agent.session);
        }
        catch {
            return failure(TRIAL_ERROR_UNAVAILABLE, '无法确认当前会话工作区；未读写试读进度');
        }
        const root = await workspace.identityOf('.');
        const target = await workspace.identityOf(projectDir);
        if (!root.ok || !target.ok) {
            return failure(TRIAL_ERROR_UNAVAILABLE, '无法确认当前工作区内的项目目录；未读写试读进度');
        }
        const rootBase = root.identity.replace(/\/+$/u, '');
        if (target.identity !== root.identity && !target.identity.startsWith(`${rootBase}/`)) {
            return failure(TRIAL_ERROR_INVALID, '项目目录不在当前工作区内');
        }
        if (target.identity.slice(rootBase.length).split('/').some(part => part.toLowerCase() === '.writing')) {
            return failure(TRIAL_ERROR_INVALID, '项目目录不能指向 .writing');
        }
        const stat = await workspace.stat(projectDir);
        if (!stat.ok || !stat.exists || stat.kind !== 'directory') {
            return failure(TRIAL_ERROR_INVALID, '项目目录必须是当前工作区内已存在的目录');
        }
        return {
            key: JSON.stringify([callCtx.sessionId, root.identity, target.identity]),
            sessionId: callCtx.sessionId,
            cwd,
            projectDir,
            projectIdentity: target.identity,
            rootIdentity: root.identity,
            workspace,
        };
    };
    const readCurrent = async (exec, projectDir) => {
        try {
            return await books.current(exec, projectDir);
        }
        catch {
            return { ok: false, code: 'unavailable' };
        }
    };
    const workspaceStillCurrent = async (state) => {
        try {
            const root = await state.workspace.identityOf('.');
            const target = await state.workspace.identityOf(state.projectDir);
            return root.ok && target.ok
                && root.identity === state.rootIdentity
                && target.identity === state.projectIdentity;
        }
        catch {
            return false;
        }
    };
    const workspaceStillCurrentAt = async (workspace, projectDir, rootIdentity, projectIdentity) => {
        try {
            const root = await workspace.identityOf('.');
            const target = await workspace.identityOf(projectDir);
            return root.ok && target.ok
                && root.identity === rootIdentity
                && target.identity === projectIdentity;
        }
        catch {
            return false;
        }
    };
    const materialStillPinned = async (state) => {
        if (state.current.pin === null)
            return true;
        try {
            const inspected = await inspectSource(state.material);
            return inspected.ok && isDeepStrictEqual(inspected.value.pin, state.current.pin);
        }
        catch {
            return false;
        }
    };
    const aliveNoBook = async (state, exec, runtime) => {
        if (disposed || exec.signal.aborted || states.get(state.scopeKey) !== state)
            return false;
        try {
            if (runtime.workingDirectory.get(runtime.agent.session) !== state.cwd)
                return false;
        }
        catch {
            return false;
        }
        if (!(await workspaceStillCurrent(state)))
            return false;
        return materialStillPinned(state);
    };
    /**
     * A waiting question observes the current action's signal and, if it was not
     * already aborted when the action began, the start signal that owns the group.
     * Some hosts use one signal per session, others one per call; both a late
     * cancel of the ongoing action and an abort of the originating start cancel.
     */
    const questionSignal = (state, current) => {
        if (state === undefined)
            return current;
        const signals = [current];
        if (state.originSignal !== current && !state.originSignal.aborted)
            signals.push(state.originSignal);
        return signals.length === 1 ? current : AbortSignal.any(signals);
    };
    const aliveWithBook = async (state, exec, runtime, projectDir) => {
        if (!(await aliveNoBook(state, exec, runtime)))
            return false;
        const now = await readCurrent(exec, projectDir);
        return now.ok && isDeepStrictEqual(now.value, state.current);
    };
    const activeState = async (exec, runtime, scope, action) => {
        const now = await readCurrent(exec, scope.projectDir);
        if (!now.ok) {
            if (now.code === 'missing')
                dropState(scope.key);
            return { ok: false, value: failure(mapBookCode(now.code)) };
        }
        const state = states.get(scope.key);
        if (state === undefined) {
            return {
                ok: false,
                value: failure(TRIAL_ERROR_STALE, '当前会话还没有用 start 读取当前稿；请先 start，再继续候选操作'),
            };
        }
        if (!isDeepStrictEqual(state.current, now.value)) {
            dropState(scope.key);
            return { ok: false, value: failure(TRIAL_ERROR_STALE, '当前书位已变化，请重新 start 读取当前已选稿') };
        }
        state.workspace = scope.workspace;
        state.material = materialPort(scope.workspace, scope.projectDir);
        if (!(await aliveNoBook(state, exec, runtime))) {
            return { ok: false, value: failure(TRIAL_ERROR_STALE, '当前书位、工作区或资料已变化，请重新 start 读取当前稿') };
        }
        // A concurrent re-review must be able to invalidate the offered card, but may
        // not replace the signal or identity of a pending author decision.
        if (!pendingDecisions.has(scope.key) || action === 'choose' || action === 'rehearse' || action === 'respond') {
            state.exec = exec;
            state.selectFailure = undefined;
        }
        touchState(state);
        return { ok: true, state };
    };
    const askSingle = async (spec, agent, signal) => {
        if (disposed)
            return { kind: 'unavailable' };
        if (signal.aborted)
            return { kind: 'declined' };
        const service = asRecord(ctx.get('userQuestions'));
        const ask = service?.ask;
        if (typeof ask !== 'function')
            return { kind: 'unavailable' };
        let raw;
        try {
            raw = await ask.call(service, {
                questions: [{
                        id: spec.id,
                        question: spec.question,
                        detail: spec.detail,
                        options: spec.options.map(label => ({ label })),
                        multiSelect: false,
                    }],
                agent,
                signal,
            });
        }
        catch (error) {
            if (signal.aborted)
                return { kind: 'declined' };
            const text = error instanceof Error ? `${error.name} ${error.message}`.toLowerCase() : '';
            if (/(cancel|abort|dismiss|close|reject|refuse|deny|decline|busy)/u.test(text))
                return { kind: 'declined' };
            return { kind: 'unavailable' };
        }
        if (disposed || signal.aborted)
            return { kind: 'declined' };
        const answers = asRecord(raw)?.answers;
        if (!Array.isArray(answers) || answers.length !== 1)
            return { kind: 'declined' };
        const answer = asRecord(answers[0]);
        if (answer === undefined || answer.id !== spec.id)
            return { kind: 'declined' };
        const selected = answer.selected;
        if (!Array.isArray(selected) || selected.length !== 1 || typeof selected[0] !== 'string') {
            return { kind: 'declined' };
        }
        if (answer.custom !== undefined && answer.custom !== '')
            return { kind: 'declined' };
        if (!spec.options.includes(selected[0]))
            return { kind: 'declined' };
        return { kind: 'answered', label: selected[0] };
    };
    const committedPreviewRows = (agent) => {
        const service = asRecord(ctx.get('sessionProjections'));
        const getProjections = service?.getProjections;
        if (typeof getProjections !== 'function')
            return [];
        let raw;
        try {
            raw = getProjections.call(service, agent.session, ['writingChapterTrial']);
        }
        catch {
            return [];
        }
        const root = asRecord(raw);
        if (root === undefined || root.error != null)
            return [];
        const inner = asRecord(root.snapshot);
        if (inner?.error != null)
            return [];
        const values = asRecord(root.values ?? inner?.values);
        const projection = asRecord(values?.writingChapterTrial);
        const byTurn = asRecord(projection?.byTurn);
        if (byTurn === undefined)
            return [];
        const rows = [];
        const seen = new Set();
        const duplicate = new Set();
        for (const [turn, list] of Object.entries(byTurn)) {
            if (!/^\d+$/u.test(turn) || !Array.isArray(list))
                continue;
            for (const value of list) {
                const row = asRecord(value);
                if (row === undefined)
                    continue;
                const callId = row.callId;
                if (typeof callId === 'string') {
                    if (seen.has(callId))
                        duplicate.add(callId);
                    seen.add(callId);
                }
                const draftId = row.draftId;
                const chapterTitle = row.chapterTitle;
                const order = row.order;
                const text = row.text;
                const revision = row.revision;
                if (typeof callId !== 'string' || typeof draftId !== 'string' || typeof chapterTitle !== 'string'
                    || typeof order !== 'number' || typeof text !== 'string' || typeof revision !== 'string')
                    continue;
                if (!HASH_PATTERN.test(revision) || sha256(text) !== revision)
                    continue;
                rows.push({ callId, cardId: '', draftId, order, chapterTitle, text, revision });
            }
        }
        return rows.filter(row => !duplicate.has(row.callId));
    };
    const projected = (agent, info) => {
        const matches = committedPreviewRows(agent).filter(row => row.callId === info.callId && row.draftId === info.draftId
            && row.order === info.order && row.chapterTitle === info.chapterTitle
            && row.text === info.text && row.revision === info.revision);
        return matches.length === 1;
    };
    const askPick = async (state, agent, signal, options) => {
        const committed = committedPreviewRows(agent);
        const offered = [];
        for (const option of options) {
            const info = state.previews.get(option.card);
            if (info === undefined || info.draftId !== state.drafts.get(info.draftId)?.draftId)
                continue;
            const row = committed.find(item => item.callId === info.callId && item.draftId === info.draftId
                && item.order === info.order && item.chapterTitle === info.chapterTitle
                && item.text === info.text && item.revision === info.revision);
            if (row === undefined)
                continue;
            if (option.title !== info.chapterTitle)
                continue;
            offered.push({ card: option.card, info, label: '' });
        }
        if (offered.length === 0) {
            state.selectFailure = 'unverified';
            return null;
        }
        const texts = offered.map(item => item.info.text.replace(/\s+/gu, ' ').trim());
        const labels = offered.map((item, index) => {
            item.label = pickOptionLabel(index, item.info.chapterTitle, item.info.text, texts, dialogueChoiceHint(item.info.speech));
            return item.label;
        });
        const detail = [
            '仅在本机明文改用选中的续章作为当前进度；只保留当前稿、必要来源与选用的有据片段，直至清除；不登记、不采用、不删聊天；取消不写。',
            '',
            ...offered.map(item => {
                const hint = dialogueChoiceHint(item.info.speech);
                return `〔${item.label}〕\n${item.info.chapterTitle} · 第${String(item.info.order)}章${hint === undefined ? '' : `\n${hint}`}`;
            }),
        ].join('\n');
        const outcome = await askSingle({
            id: CHAPTER_QUESTION_PICK,
            question: '从哪一份续章试稿继续下一章？',
            detail,
            options: [...labels, PICK_CANCEL],
        }, agent, signal);
        if (outcome.kind === 'unavailable')
            throw new Error('question_unavailable');
        if (outcome.kind === 'declined' || outcome.label === PICK_CANCEL)
            return null;
        const chosen = offered.filter(item => item.label === outcome.label);
        if (chosen.length !== 1)
            return null;
        state.choiceSequence += 1;
        state.chosen = { card: chosen[0].card, callId: chosen[0].info.callId };
        return chosen[0].card;
    };
    const advanceStillValid = async (state, exec, agent, runtime, card, sequence) => {
        if (disposed || exec.signal.aborted || states.get(state.scopeKey) !== state)
            return false;
        try {
            if (runtime.workingDirectory.get(agent.session) !== state.cwd)
                return false;
        }
        catch {
            return false;
        }
        if (state.choiceSequence !== sequence || state.chosen?.card !== card)
            return false;
        if (!(await workspaceStillCurrent(state)))
            return false;
        if (!(await materialStillPinned(state)))
            return false;
        const info = state.previews.get(card);
        return !disposed && !exec.signal.aborted && states.get(state.scopeKey) === state
            && state.choiceSequence === sequence && state.chosen?.card === card && info !== undefined
            && info.callId === state.chosen.callId && projected(agent, info);
    };
    const performCommit = async (state, exec, agent, runtime, expected, child) => {
        if (!sameSelected(expected, state.current.selected))
            return false;
        const draftInfo = state.drafts.get(child.draft);
        const carry = draftInfo?.carry ?? [];
        const speech = draftInfo?.speech;
        // Recheck the fragments against the selected frozen text before asking A to store them.
        for (const item of carry) {
            if (item.offset < 0 || item.offset + item.fragment.length > child.text.length
                || child.text.slice(item.offset, item.offset + item.fragment.length) !== item.fragment)
                return false;
        }
        const sequence = state.choiceSequence;
        const chosenCard = state.chosen?.card;
        if (chosenCard === undefined || chosenCard !== child.card)
            return false;
        const expectedBook = structuredClone(state.current);
        const stillValid = async () => advanceStillValid(state, exec, agent, runtime, chosenCard, sequence);
        try {
            const committed = await books.commit(exec, state.projectDir, expectedBook, {
                kind: 'advance', child: structuredClone(child), carry: carry.map(item => ({ ...item })),
                ...(speech === undefined ? {} : { speech }),
            }, stillValid);
            if (!committed.ok)
                return false;
            state.advanced = committed.value;
            return true;
        }
        catch {
            return false;
        }
    };
    const createState = (scope, book, exec) => {
        let state;
        const port = {
            hash: sha256,
            issue: () => safeId('trial-card'),
            async current() {
                const now = await readCurrent(state.exec, scope.projectDir);
                if (!now.ok)
                    return undefined;
                return cloneSelected(now.value.selected);
            },
            select: async (options) => {
                if (state.current.pin !== null && !(await materialStillPinned(state))) {
                    throw new Error('material_changed');
                }
                if (!(await workspaceStillCurrent(state)))
                    throw new Error('scope_changed');
                return askPick(state, requireRuntime(ctx, state.exec).agent, questionSignal(state, state.exec.signal), options);
            },
            replaceIfCurrent: async (expected, child) => {
                if (state === undefined)
                    return false;
                const liveRuntime = requireRuntime(ctx, state.exec);
                const done = await performCommit(state, state.exec, liveRuntime.agent, liveRuntime, expected, child);
                return done;
            },
        };
        const line = createChapterLine(port);
        state = {
            scopeKey: scope.key,
            sessionId: scope.sessionId,
            cwd: scope.cwd,
            projectDir: scope.projectDir,
            projectIdentity: scope.projectIdentity,
            rootIdentity: scope.rootIdentity,
            workspace: scope.workspace,
            material: materialPort(scope.workspace, scope.projectDir),
            exec,
            originSignal: exec.signal,
            current: structuredClone(book),
            line,
            drafts: new Map(),
            previews: new Map(),
            scene: null,
            beat: null,
            selectFailure: undefined,
            choiceSequence: 0,
            chosen: undefined,
            advanced: undefined,
        };
        return state;
    };
    const createBeat = async (state, exec, agent, projectDir) => {
        const runtime = requireRuntime(ctx, exec);
        let actorRuntime;
        if (options.actorRuntimeFactory !== undefined) {
            actorRuntime = await options.actorRuntimeFactory(agent);
        }
        else {
            if (presetManager === undefined) {
                presetManager = createActorPresetManager(ctx, options.actorPreset ?? DEFAULT_ACTOR_PRESET);
            }
            const manager = presetManager;
            actorRuntime = createNativeActorRuntime({
                ctx,
                agent,
                actorPreset: options.actorPreset ?? DEFAULT_ACTOR_PRESET,
                ensurePreset: async () => {
                    const ensured = await manager.ensure();
                    return ensured.ok
                        ? { ok: true }
                        : { ok: false, code: ensured.code, message: ensured.message };
                },
                timeoutMs: options.actorTimeoutMs ?? DEFAULT_ACTOR_TIMEOUT_MS,
            });
        }
        const controller = new AbortController();
        const onAbort = () => { controller.abort(); };
        if (exec.signal.aborted)
            controller.abort();
        else
            exec.signal.addEventListener('abort', onAbort, { once: true });
        const detach = () => { exec.signal.removeEventListener('abort', onAbort); };
        const beatAccess = {
            book: structuredClone(state.current),
            scene: structuredClone(state.scene),
            runtime: actorRuntime,
            issue: () => safeId('trial-beat'),
            verify: async () => aliveWithBook(state, state.exec, runtime, projectDir),
            signal: controller.signal,
            timeoutMs: options.actorTimeoutMs ?? DEFAULT_ACTOR_TIMEOUT_MS,
        };
        let opened;
        try {
            opened = openBeat(beatAccess);
        }
        catch {
            detach();
            controller.abort();
            throw new Error('beat_open_failed');
        }
        if (!opened.ok) {
            detach();
            controller.abort();
            throw new Error(`beat_open_${opened.code}`);
        }
        const beat = {
            session: opened.value,
            controller,
            detach,
            phase: 'first',
            rows: [],
            retainable: [],
        };
        state.beat = beat;
        return beat;
    };
    const finishBeatFailure = (state) => {
        if (state.beat !== null) {
            closeBeat(state.beat);
            state.beat = null;
        }
    };
    const startAction = async (parsed, exec, runtime, scope) => {
        const currentResult = await readCurrent(exec, scope.projectDir);
        if (!currentResult.ok) {
            dropState(scope.key);
            return failure(mapBookCode(currentResult.code));
        }
        const book = currentResult.value;
        let state = states.get(scope.key);
        if (state !== undefined && !isDeepStrictEqual(state.current, book)) {
            dropState(scope.key);
            state = undefined;
        }
        if (state === undefined) {
            state = createState(scope, book, exec);
            rememberState(state);
        }
        else {
            state.exec = exec;
            state.originSignal = exec.signal;
            state.workspace = scope.workspace;
            state.material = materialPort(scope.workspace, scope.projectDir);
        }
        let started;
        try {
            started = await state.line.start();
        }
        catch {
            return failure(TRIAL_ERROR_UNAVAILABLE);
        }
        if (!started.ok)
            return lineFailure('start', started.code);
        const after = await readCurrent(exec, scope.projectDir);
        if (!after.ok)
            return failure(mapBookCode(after.code));
        if (!isDeepStrictEqual(after.value, book) || !sameSelected(after.value.selected, started.value)) {
            dropState(scope.key);
            return failure(TRIAL_ERROR_STALE, '读取当前稿时书位发生变化；请重新 start');
        }
        let scene = null;
        if (after.value.pin !== null) {
            let loaded;
            try {
                loaded = await loadScene(state.material, after.value, async () => aliveWithBook(state, exec, runtime, scope.projectDir), 'separate');
            }
            catch {
                finishBeatFailure(state);
                state.scene = null;
                return failure(TRIAL_ERROR_UNAVAILABLE, '场景资料暂不可读；未交付正文');
            }
            if (!loaded.ok) {
                finishBeatFailure(state);
                state.scene = null;
                return lineFailure('start', loaded.code, false, '当前场景资料无法核对或已变化；请先核对原资料，进度仍保留');
            }
            if (loaded.value === null) {
                return failure(TRIAL_ERROR_UNAVAILABLE, '场景资料不可用；未交付正文');
            }
            scene = loaded.value;
        }
        state.current = after.value;
        state.scene = scene;
        const chapter = after.value.selected.chapter;
        const material = scene === null ? null : {
            protagonist: scene.writer.protagonist,
            locked: [...scene.writer.locked],
            delegated: [...scene.writer.delegated],
            reserved: [...scene.writer.reserved],
            local: scene.writer.local.map(item => ({
                at: item.at,
                text: item.text,
            })),
            partial: scene.writer.partial,
        };
        return {
            ok: true,
            action: 'start',
            formalStateWritten: false,
            order: chapter.order,
            nextOrder: chapter.order + 1,
            chapterTitle: chapter.title,
            text: chapter.text,
            revision: chapter.revision,
            material,
        };
    };
    const freezeAction = async (parsed, exec, runtime, scope) => {
        const active = await activeState(exec, runtime, scope, 'freeze');
        if (!active.ok)
            return active.value;
        const state = active.state;
        const chapterTitle = requiredString(parsed, 'chapterTitle');
        const text = parsed.text;
        if (typeof text !== 'string')
            throw new ToolArgsError('参数 text 必须是字符串');
        if (text.length > 2_000_000)
            return failure(TRIAL_ERROR_INVALID, '候选正文过长，未冻结');
        const retain = parseRetain(parsed.retain);
        let speech;
        if (options.resolveDialogue !== undefined) {
            const normalizedSpeech = normalizeDraftText(text);
            const body = normalizedSpeech.ok ? normalizedSpeech.text : text;
            let resolved;
            try {
                resolved = await options.resolveDialogue(exec, state.projectDir, structuredClone(state.current), parsed.speech, body);
            }
            catch {
                return failure(TRIAL_ERROR_UNAVAILABLE, '无法核对本场对白来源；未冻结候选');
            }
            if (resolved !== undefined) {
                if (!resolved.ok) {
                    return failure(resolved.code === 'speech_stale' ? TRIAL_ERROR_STALE : TRIAL_ERROR_INVALID, `${resolved.message}；未冻结候选`);
                }
                speech = resolved.value;
            }
        }
        else if (parsed.speech !== undefined) {
            return failure(TRIAL_ERROR_INVALID, '当前普通预设未开启全人物对白版本记录；不接受 speech；未冻结候选');
        }
        if (speech !== undefined && retain.length > 0) {
            return failure(TRIAL_ERROR_INVALID, '全人物对白版本用 speech 记录实说实听，不能再同时用旧 retain 另建 carry（会与取消/未定决定冲突）；请只用 speech，未冻结候选');
        }
        let carry = [];
        if (retain.length > 0) {
            const normalized = normalizeDraftText(text);
            if (!normalized.ok)
                return failure(TRIAL_ERROR_INVALID, '草稿正文为空，不能冻结版本');
            const beat = state.beat;
            if (beat !== null) {
                // Old F02 trial path: unchanged.
                if (beat.phase !== 'responded') {
                    return failure(TRIAL_ERROR_STALE, 'retain 只能引用本场第二拍可保留的真实 ref；请先完成本场试演');
                }
                if (retain.some(ref => !beat.retainable.includes(ref))) {
                    return failure(TRIAL_ERROR_STALE, CARRY_UNAVAILABLE_MESSAGE);
                }
                let result;
                try {
                    result = beat.session.carryFor(normalized.text, retain);
                }
                catch {
                    return failure(TRIAL_ERROR_UNAVAILABLE, '无法核对本场可保留片段；未冻结候选');
                }
                if (!result.ok)
                    return carryFailureFromLegacyBeat(result.code);
                carry = result.value.map(item => ({ ...item }));
            }
            else {
                // New entry-scene path: only a live, already-responded entry rehearsal
                // may supply carry. Anything else (including undefined) keeps old stale.
                let external;
                if (options.externalCarry !== undefined) {
                    try {
                        external = await options.externalCarry(exec, state.projectDir, structuredClone(state.current), normalized.text, retain);
                    }
                    catch {
                        return failure(TRIAL_ERROR_UNAVAILABLE, '无法核对本场可保留片段；未冻结候选');
                    }
                }
                if (external === undefined) {
                    return failure(TRIAL_ERROR_STALE, 'retain 只能引用本场第二拍可保留的真实 ref；请先完成本场试演');
                }
                if (!external.ok) {
                    const reason = asRecord(external)?.reason;
                    return carryFailureFromBridge(external.code, typeof reason === 'string' ? reason : undefined);
                }
                carry = external.value.map(item => ({ ...item }));
            }
            for (const item of carry) {
                if (item.offset < 0 || item.offset + item.fragment.length > normalized.text.length
                    || normalized.text.slice(item.offset, item.offset + item.fragment.length) !== item.fragment) {
                    return failure(TRIAL_ERROR_STALE, CARRY_SLICE_MESSAGE);
                }
            }
        }
        let frozen;
        try {
            frozen = await state.line.freeze(chapterTitle, text);
        }
        catch {
            return failure(TRIAL_ERROR_UNAVAILABLE);
        }
        if (!frozen.ok)
            return lineFailure('freeze', frozen.code);
        state.drafts.set(frozen.value.draft, {
            draftId: frozen.value.draft,
            chapterTitle: frozen.value.title,
            text: frozen.value.text,
            revision: frozen.value.revision,
            carry,
            retain,
            ...(speech === undefined ? {} : { speech }),
        });
        return {
            ok: true,
            action: 'freeze',
            formalStateWritten: false,
            draftId: frozen.value.draft,
            chapterTitle: frozen.value.title,
            text: frozen.value.text,
            revision: frozen.value.revision,
            ...(speech === undefined ? {} : { speech: structuredClone(speech), speechHint: dialogueChoiceHint(speech) }),
        };
    };
    const readAction = async (parsed, exec, runtime, scope) => {
        const active = await activeState(exec, runtime, scope, 'read');
        if (!active.ok)
            return active.value;
        const draftId = requiredString(parsed, 'draftId');
        let read;
        try {
            read = await active.state.line.read(draftId);
        }
        catch {
            return failure(TRIAL_ERROR_UNAVAILABLE);
        }
        if (!read.ok)
            return lineFailure('read', read.code);
        return {
            ok: true,
            action: 'read',
            formalStateWritten: false,
            draftId: read.value.draft,
            chapterTitle: read.value.title,
            revision: read.value.revision,
            text: read.value.text,
        };
    };
    const reviewAction = async (parsed, exec, runtime, scope) => {
        const active = await activeState(exec, runtime, scope, 'review');
        if (!active.ok)
            return active.value;
        const draftId = requiredString(parsed, 'draftId');
        const verdict = requiredString(parsed, 'verdict');
        if (verdict !== 'pass' && verdict !== 'blocked')
            throw new ToolArgsError('verdict 只能是 pass 或 blocked');
        const summary = requiredString(parsed, 'summary');
        const findings = parseReviewFindings(parsed.findings);
        const request = { draftId, verdict, summary, findings };
        let reviewed;
        try {
            reviewed = await active.state.line.review(request);
        }
        catch {
            return failure(TRIAL_ERROR_UNAVAILABLE);
        }
        if (!reviewed.ok)
            return lineFailure('review', reviewed.code);
        // A new review retracts the old card for this draft; keep no stale mapping.
        for (const [card, info] of active.state.previews) {
            if (info.draftId === draftId)
                active.state.previews.delete(card);
        }
        return { ok: true, action: 'review', formalStateWritten: false, draftId, verdict };
    };
    const previewAction = async (parsed, exec, runtime, scope, agent) => {
        const active = await activeState(exec, runtime, scope, 'preview');
        if (!active.ok)
            return active.value;
        const draftId = requiredString(parsed, 'draftId');
        let shown;
        try {
            shown = await active.state.line.preview(draftId);
        }
        catch {
            return failure(TRIAL_ERROR_UNAVAILABLE);
        }
        if (!shown.ok)
            return lineFailure('preview', shown.code);
        const chapter = shown.value;
        const draftInfo = active.state.drafts.get(draftId);
        for (const [card, info] of active.state.previews) {
            if (info.draftId === draftId)
                active.state.previews.delete(card);
        }
        active.state.previews.set(chapter.card, {
            callId: exec.callId,
            cardId: chapter.card,
            draftId: chapter.draft,
            order: chapter.order,
            chapterTitle: chapter.title,
            text: chapter.text,
            revision: chapter.revision,
            ...(draftInfo?.speech === undefined ? {} : { speech: draftInfo.speech }),
        });
        void agent;
        return {
            ok: true,
            action: 'preview',
            formalStateWritten: false,
            draftId: chapter.draft,
            order: chapter.order,
            chapterTitle: chapter.title,
            text: chapter.text,
            revision: chapter.revision,
            ...(draftInfo?.speech === undefined ? {} : {
                speech: structuredClone(draftInfo.speech),
                speechHint: dialogueChoiceHint(draftInfo.speech),
            }),
        };
    };
    const chooseAction = async (exec, runtime, scope, agent) => {
        const active = await activeState(exec, runtime, scope, 'choose');
        if (!active.ok)
            return active.value;
        const state = active.state;
        state.selectFailure = undefined;
        state.chosen = undefined;
        state.advanced = undefined;
        try {
            state.line.newAction();
        }
        catch {
            return failure(TRIAL_ERROR_UNAVAILABLE);
        }
        let chosen;
        try {
            chosen = await state.line.choose();
        }
        catch {
            return failure(TRIAL_ERROR_UNAVAILABLE);
        }
        if (chosen.ok) {
            const advanced = state.advanced;
            if (advanced !== undefined && !sameSelected(advanced.selected, chosen.value)) {
                return failure(TRIAL_ERROR_CONFLICT, '书位推进结果与回读不一致；未继续任何自动操作');
            }
            dropState(scope.key);
            return rowOfSelected(chosen.value);
        }
        const advancedAfter = state.advanced;
        if (advancedAfter !== undefined) {
            // The write was confirmed by A but ChapterLine's readback could not verify it.
            // Re-read once, never retry the write or the author question.
            const back = await readCurrent(exec, scope.projectDir);
            if (back.ok && sameSelected(back.value.selected, advancedAfter.selected)) {
                dropState(scope.key);
                return rowOfSelected(back.value.selected);
            }
            dropState(scope.key);
            return failure(TRIAL_ERROR_CONFLICT, '书位写入结果待核；未重试，请重新 start 核对当前稿');
        }
        if (state.selectFailure === 'unverified' && (chosen.code === 'missing' || chosen.code === 'declined' || chosen.code === 'blocked')) {
            return lineFailure('choose', chosen.code, false, '当前展示卡未被宿主提交核验，不能作为作者选择；请重新 preview 后再选');
        }
        return lineFailure('choose', chosen.code, committedPreviewRows(agent).length > 0);
    };
    const fromFormalAction = async (exec, scope) => {
        let formal;
        try {
            formal = await books.fromFormal(exec, scope.projectDir);
        }
        catch {
            return failure(TRIAL_ERROR_UNAVAILABLE);
        }
        if (!formal.ok) {
            return failure(mapBookCode(formal.code === 'missing' ? 'missing' : formal.code));
        }
        dropState(scope.key);
        const chapter = formal.value.selected.chapter;
        return {
            ok: true,
            action: 'from_formal',
            formalStateWritten: false,
            order: chapter.order,
            chapterTitle: chapter.title,
            revision: chapter.revision,
        };
    };
    const attachAction = async (exec, runtime, scope, agent) => {
        const currentResult = await readCurrent(exec, scope.projectDir);
        if (!currentResult.ok)
            return failure(mapBookCode(currentResult.code));
        const book = currentResult.value;
        if (book.pin !== null) {
            return failure(TRIAL_ERROR_CONFLICT, '本书已经绑定一份资料；不会自动重绑，请先明确清除试读进度后再另起');
        }
        const port = materialPort(scope.workspace, scope.projectDir);
        let inspected;
        try {
            inspected = await inspectSource(port);
        }
        catch {
            return failure(TRIAL_ERROR_UNAVAILABLE, '场景资料暂不可读；未绑定、未改稿');
        }
        if (!inspected.ok) {
            return lineFailure('attach', inspected.code, false, '场景资料缺失、越界或格式不符；未绑定、未改稿');
        }
        const source = inspected.value;
        const chapter = book.selected.chapter;
        const detail = [
            `本书：当前第${String(chapter.order)}章《${chapter.title}》`,
            `资料来源：本工作区已准备的《${MATERIAL_FILE}》`,
            `主角：${source.protagonist}`,
            `固定设定：${source.locked.length > 0 ? source.locked.join('、') : '（无）'}`,
            '仅在本机记录这份资料的修订指纹与必要依据；不改写已选原文，不登记、不采用；资料改变后将停止续读，可恢复原资料；改绑需另行清除并重建进度。取消不写。',
        ].join('\n');
        const answer = await askSingle({
            id: CHAPTER_QUESTION_SOURCE,
            question: '要把本书此后的续章试读绑定到这份场景资料吗？',
            detail,
            options: [SOURCE_CONFIRM, SOURCE_CANCEL],
        }, agent, questionSignal(states.get(scope.key), exec.signal));
        if (answer.kind === 'unavailable')
            return failure(TRIAL_ERROR_UNAVAILABLE, '作者问答不可用；未绑定');
        if (answer.kind === 'declined' || answer.label !== SOURCE_CONFIRM) {
            return failure(TRIAL_ERROR_DECLINED, '作者未确认绑定；未绑定、未改稿');
        }
        let recheck;
        try {
            recheck = await inspectSource(port);
        }
        catch {
            return failure(TRIAL_ERROR_UNAVAILABLE, '场景资料等待期间不可读；未绑定');
        }
        if (!recheck.ok || !isDeepStrictEqual(recheck.value.pin, source.pin)) {
            return failure(TRIAL_ERROR_STALE, '场景资料在确认期间发生变化；未绑定');
        }
        const expected = structuredClone(book);
        const pin = { world: source.pin.world, anchors: source.pin.anchors };
        const stillValid = async () => {
            if (disposed || exec.signal.aborted || states.get(scope.key) !== undefined && !isDeepStrictEqual(states.get(scope.key)?.current, expected)) {
                return false;
            }
            try {
                if (runtime.workingDirectory.get(agent.session) !== scope.cwd)
                    return false;
            }
            catch {
                return false;
            }
            if (!(await workspaceStillCurrentAt(scope.workspace, scope.projectDir, scope.rootIdentity, scope.projectIdentity)))
                return false;
            try {
                const again = await inspectSource(port);
                return again.ok && isDeepStrictEqual(again.value.pin, pin);
            }
            catch {
                return false;
            }
        };
        let committed;
        try {
            committed = await books.commit(exec, scope.projectDir, expected, { kind: 'attach', pin }, stillValid);
        }
        catch {
            return failure(TRIAL_ERROR_UNAVAILABLE);
        }
        if (!committed.ok)
            return failure(mapBookCode(committed.code));
        dropState(scope.key);
        return { ok: true, action: 'attach', formalStateWritten: false, attached: true };
    };
    const rehearseAction = async (exec, runtime, scope, agent) => {
        const active = await activeState(exec, runtime, scope, 'rehearse');
        if (!active.ok)
            return active.value;
        const state = active.state;
        if (state.current.pin === null || state.scene === null) {
            return failure(TRIAL_ERROR_UNAVAILABLE, '本书还没有绑定并成功读取场景资料；不能开始本场人物试演');
        }
        if (state.beat !== null) {
            return failure(TRIAL_ERROR_CONFLICT, '本场人物试演已在进行或完成；不会自动重复激活演员');
        }
        const people = state.scene.request.exchange.people.length;
        const answer = await askSingle({
            id: CHAPTER_QUESTION_ACTORS,
            question: '允许本场人物试演吗？',
            detail: `本场 ${String(people)} 人，最多两拍；会单独唤醒人物演员并产生额外模型调用和费用。只返回本场候选，不写入正文或正式状态；不因同意试演就同意保存或采用。取消则不创建演员预设、不调用运行端。`,
            options: [ACTORS_CONFIRM, ACTORS_CANCEL],
        }, agent, questionSignal(state, exec.signal));
        if (answer.kind === 'unavailable')
            return failure(TRIAL_ERROR_UNAVAILABLE, '作者问答不可用；未调用演员');
        if (answer.kind === 'declined' || answer.label !== ACTORS_CONFIRM) {
            return failure(TRIAL_ERROR_DECLINED, '作者未允许本场试演；未创建演员预设、未调用运行端');
        }
        if (!(await aliveWithBook(state, exec, runtime, scope.projectDir))) {
            return failure(TRIAL_ERROR_STALE, '授权后书位、工作区或资料已变化；未调用演员');
        }
        let beat;
        try {
            beat = await createBeat(state, exec, agent, scope.projectDir);
        }
        catch {
            return failure(TRIAL_ERROR_UNAVAILABLE, '无法启动本场人物试演；未调用运行端');
        }
        let rehearsal;
        try {
            rehearsal = await beat.session.first();
        }
        catch {
            finishBeatFailure(state);
            return failure(TRIAL_ERROR_UNAVAILABLE, '本场人物试演未得到可核结果；未写入任何候选');
        }
        if (!rehearsal.ok) {
            finishBeatFailure(state);
            return lineFailure('rehearse', rehearsal.code, false, '本场人物试演未能成立；未写入任何候选');
        }
        beat.detach();
        if (disposed || exec.signal.aborted || states.get(scope.key)?.beat !== beat) {
            closeBeat(beat);
            if (state.beat === beat)
                state.beat = null;
            return failure(TRIAL_ERROR_DECLINED);
        }
        beat.rows = publicRows(rehearsal.value.rows);
        beat.retainable = cleanRetainable(rehearsal.value.retainable);
        beat.phase = 'first';
        return {
            ok: true,
            action: 'rehearse',
            formalStateWritten: false,
            rows: beat.rows,
            retainable: beat.retainable,
        };
    };
    const respondAction = async (parsed, exec, runtime, scope) => {
        const selected = parseSelectedRefs(parsed.selected);
        const deliveries = parseDeliveries(parsed.deliveries);
        const active = await activeState(exec, runtime, scope, 'respond');
        if (!active.ok)
            return active.value;
        const state = active.state;
        const beat = state.beat;
        if (beat === null) {
            return failure(TRIAL_ERROR_STALE, '本场没有仍可继续的人物试演；不能凭空开启第二拍');
        }
        if (beat.phase !== 'first') {
            return failure(TRIAL_ERROR_CONFLICT, '本场人物试演最多两拍；不会重抽或重复派发');
        }
        beat.phase = 'responding';
        // The second beat has its own invocation. A completed first call must not
        // own the lifetime of all following runs.
        const stop = () => { beat.controller.abort(); };
        if (exec.signal.aborted)
            stop();
        else
            exec.signal.addEventListener('abort', stop, { once: true });
        let next;
        try {
            next = await beat.session.next(selected, deliveries);
        }
        catch {
            finishBeatFailure(state);
            return failure(TRIAL_ERROR_UNAVAILABLE, '第二拍未得到可核结果；不重抽、不冒充实收');
        }
        finally {
            exec.signal.removeEventListener('abort', stop);
        }
        if (exec.signal.aborted || disposed || states.get(scope.key) !== state || state.beat !== beat) {
            closeBeat(beat);
            if (state.beat === beat)
                state.beat = null;
            return failure(TRIAL_ERROR_DECLINED);
        }
        if (!next.ok) {
            finishBeatFailure(state);
            return lineFailure('respond', next.code, false, '第二拍没有被人物运行端核实；未写入任何候选或实收');
        }
        beat.rows = publicRows(next.value.rows);
        beat.retainable = cleanRetainable(next.value.retainable);
        beat.phase = 'responded';
        return {
            ok: true,
            action: 'respond',
            formalStateWritten: false,
            rows: beat.rows,
            retainable: beat.retainable,
        };
    };
    const dispatch = async (action, parsed, exec, scope, runtime, agent) => {
        switch (action) {
            case 'start': return startAction(parsed, exec, runtime, scope);
            case 'freeze': return freezeAction(parsed, exec, runtime, scope);
            case 'read': return readAction(parsed, exec, runtime, scope);
            case 'review': return reviewAction(parsed, exec, runtime, scope);
            case 'preview': return previewAction(parsed, exec, runtime, scope, agent);
            case 'choose': return chooseAction(exec, runtime, scope, agent);
            case 'from_formal': return fromFormalAction(exec, scope);
            case 'attach': return attachAction(exec, runtime, scope, agent);
            case 'rehearse': return rehearseAction(exec, runtime, scope, agent);
            case 'respond': return respondAction(parsed, exec, runtime, scope);
        }
    };
    const tool = {
        name: CHAPTER_TRIAL_TOOL,
        description: '普通写作的续章试读入口（仅试读；不登记、不采用、不写正式正文）。start 读回当前已选稿与下一章号；freeze/read/review/preview 同稿冻结并展示候选；choose 在作者明确单选后把所选稿作为下一章接点；from_formal 由作者从已登记正式接点另起试读；只在作者要求时 attach 已有场景资料，rehearse/respond 另需作者明确许可本场演员。未绑定资料仍可续读；候选不自动推进。'
            + (options.resolveDialogue === undefined ? '' : '若本场已显式开启全人物对白并用 writing_entry_scene.conclude 收场，freeze 必须附 speech{speechId, events:[{eventId,decision,quotes?}]}：逐次发言声明保留/取消/未定及正文引语映射；只有作者 choose 选定的那一版才把该版最小说听交给下一章，选甲不会带乙。'),
        parameters: {
            type: 'object',
            additionalProperties: false,
            required: ['action'],
            properties: {
                action: {
                    type: 'string',
                    enum: [...CONTINUITY_ACTIONS],
                    description: '续章试读动作；每次只做一行所述的一件事。',
                },
                projectDir: PROJECT_DIR_PROPERTY,
                chapterTitle: { type: 'string', description: 'freeze：本章标题，不带“第N章-”前缀。' },
                text: { type: 'string', description: 'freeze：本次完整候选正文。只在这里提交正文；不得夹带父版、资料、角色信息或授权。' },
                retain: {
                    type: 'array',
                    items: { type: 'string' },
                    description: 'freeze 可选：本场最近一次成功 respond 返回的 retainable 真实 ref；只保留这些有据短片段，不能不引用或从正文猜。',
                },
                ...(options.resolveDialogue === undefined ? {} : {
                    speech: {
                        type: 'object', additionalProperties: false, required: ['speechId', 'events'],
                        description: 'freeze 可选（仅全人物对白收场后必填）：把正文直接引语映射到本场已选发言。events 每条 {eventId, decision: keep|cancel|undecided, quotes?: string[]}；quotes 为按原话顺序的正文引语片段（不含引号/叙述），[] 或省略=正文省略但保留完整实说实听；未列事件按 undecided。错说话人、未实听收件人、未演新话、改称呼/否定/承诺或取消后仍引用实收都会作为未核项拒绝冻结。',
                        properties: {
                            speechId: { type: 'string', description: 'writing_entry_scene.conclude 返回的对白来源号。' },
                            events: {
                                type: 'array', maxItems: 64,
                                items: {
                                    type: 'object', additionalProperties: false, required: ['eventId', 'decision'],
                                    properties: {
                                        eventId: { type: 'string', description: '收场回执 events 中的稳定事件号。' },
                                        decision: { type: 'string', enum: ['keep', 'cancel', 'undecided'], description: 'keep=本版保留该次实说实听（正文可直引、插叙、部分展示或省略）；cancel=明确取消；undecided=未定。后两者不产生正向经历；若后文说话人实听了它，后续不能独立保留。' },
                                        quotes: { type: 'array', items: { type: 'string' }, maxItems: 16, description: '本版正文中来自该次发言的直接引语片段（不含引号/叙述），按原话顺序；可多段插叙，可只展示一部分。' },
                                    },
                                },
                            },
                        },
                    },
                }),
                draftId: { type: 'string', description: 'read / review / preview：本次续章候选的短期句柄；不能用来选版。' },
                verdict: { type: 'string', enum: ['pass', 'blocked'], description: 'review：同版回读结论；有 blocking 才能 blocked。' },
                summary: { type: 'string', description: 'review：本次读完这一版的判断说明。' },
                findings: {
                    type: 'array',
                    items: {
                        type: 'object',
                        additionalProperties: false,
                        required: ['severity', 'quote', 'note'],
                        properties: {
                            severity: { type: 'string', enum: ['blocking', 'advisory'] },
                            quote: { type: 'string' },
                            note: { type: 'string' },
                        },
                    },
                    description: 'review：同版问题；无则空数组。每条引用必须原样出现在本版正文。',
                },
                selected: {
                    type: 'array',
                    items: { type: 'string' },
                    description: 'respond：本场第一拍中由作者/主笔明选要转到下一拍的真实 ref。',
                },
                deliveries: {
                    type: 'array',
                    items: {
                        type: 'object',
                        additionalProperties: false,
                        required: ['ref', 'to', 'channel', 'fragment'],
                        properties: {
                            ref: { type: 'string' },
                            to: { type: 'string' },
                            channel: { type: 'string', enum: ['heard', 'half_heard', 'saw'] },
                            fragment: { type: 'string' },
                            recognized: { type: 'boolean' },
                        },
                    },
                    description: 'respond：只把本拍已选本人外显按可达方向转给实际接收者；不证明同意、收货或世界后果。',
                },
            },
        },
        output: {
            schema: { type: 'object', additionalProperties: true },
            presentationMeta: (_args, value) => chapterPreviewMeta(value),
            render: (_args, value) => renderContinuity(value, hasPanel),
        },
        async execute(args, exec) {
            // Keep the exact caller payload for callId identity: normalizing the complete
            // template is an execution convenience, not permission to replay a
            // different request under the same id.
            const rawParsed = structuredClone(argsRecord(args));
            const actionRaw = requiredString(rawParsed, 'action');
            if (!CONTINUITY_ACTIONS.includes(actionRaw)) {
                throw new ToolArgsError('action 只能是 start、freeze、read、review、preview、choose、from_formal、attach、rehearse 或 respond');
            }
            const action = actionRaw;
            const prepared = normalizeContinuityStartArgs04(rawParsed);
            if (!prepared.ok)
                throw new ToolArgsError(prepared.message);
            const allowed = action === 'freeze' && options.resolveDialogue !== undefined
                ? new Set([...ACTION_KEYS[action], 'speech'])
                : ACTION_KEYS[action];
            // 完整旧 11 键空模板 + 05A 的 speech：先按旧模板归一其余空占位，再把有义的 speech 接回。
            const speechArg = action === 'freeze' && options.resolveDialogue !== undefined
                && Object.hasOwn(prepared.args, 'speech') ? prepared.args.speech : undefined;
            const paddingSource = speechArg === undefined
                ? prepared.args
                : Object.fromEntries(Object.entries(prepared.args).filter(([key]) => key !== 'speech'));
            const parsed = stripCandidatePadding(paddingSource, allowed);
            if (speechArg !== undefined)
                parsed.speech = speechArg;
            const extra = Object.keys(parsed).filter(key => !allowed.has(key));
            if (extra.length > 0) {
                throw new ToolArgsError(`${action} 不接受额外参数；父版、书号、选择、授权、资料、正文与版本由宿主流程决定`);
            }
            const projectInput = optionalString(parsed, 'projectDir');
            const normalized = normalizeProjectDir(projectInput);
            if (!normalized.ok)
                return toJson(failure(TRIAL_ERROR_INVALID, '项目目录不合法'));
            const projectDir = normalized.path;
            const runtime = requireRuntime(ctx, exec);
            const agent = runtime.agent;
            if (agent.session.header?.origin === 'subagent') {
                return toJson(failure(TRIAL_ERROR_DECLINED, '续章试读只在根会话操作；子会话不能读写书位'));
            }
            if (disposed || exec.signal.aborted)
                return toJson(failure(TRIAL_ERROR_DECLINED));
            if (!nonemptyString(exec.callId, 512))
                return toJson(failure(TRIAL_ERROR_INVALID));
            // An invocation must be claimed before the first asynchronous read, not after a prompt or a paid run.
            const actionKey = JSON.stringify([agent.session.id, exec.callId]);
            const fingerprint = sha256(JSON.stringify([runtime.workingDirectory.get(agent.session), rawParsed]));
            const pending = inFlight.get(actionKey);
            if (pending !== undefined) {
                if (pending.fingerprint !== fingerprint)
                    return toJson(failure(TRIAL_ERROR_CONFLICT));
                const result = await pending.result;
                return toJson(disposed || exec.signal.aborted ? failure(TRIAL_ERROR_DECLINED) : result);
            }
            const previous = actions.get(actionKey);
            if (previous) {
                if (previous.action !== action || previous.fingerprint !== fingerprint)
                    return toJson(failure(TRIAL_ERROR_CONFLICT));
                if (previous.refusal)
                    return toJson(previous.refusal);
                // Reads must go through the live book and material checks. Do not repeat a side effect.
                if (action !== 'read' && action !== 'start')
                    return toJson(failure(TRIAL_ERROR_STALE, '这个动作已处理，请读回当前进度。'));
            }
            const process = async () => {
                try {
                    const callCtx = await callContext(runtime);
                    const checked = await scopeOf(callCtx, runtime, projectDir);
                    if ('ok' in checked)
                        return checked;
                    if (disposed || exec.signal.aborted)
                        return failure(TRIAL_ERROR_DECLINED);
                    const decision = action === 'choose' || action === 'attach' || action === 'from_formal'
                        || action === 'rehearse' || action === 'respond';
                    if (pendingDecisions.has(checked.key) && action !== 'review') {
                        return failure(TRIAL_ERROR_CONFLICT, '本场尚有作者决定或试演未完成，请稍后再试。');
                    }
                    if (decision)
                        pendingDecisions.add(checked.key);
                    try {
                        const value = await dispatch(action, parsed, exec, checked, runtime, agent);
                        if (disposed || exec.signal.aborted)
                            return failure(TRIAL_ERROR_DECLINED);
                        return value;
                    }
                    finally {
                        if (decision)
                            pendingDecisions.delete(checked.key);
                    }
                }
                catch (error) {
                    if (error instanceof ToolArgsError)
                        throw error;
                    return failure(TRIAL_ERROR_UNAVAILABLE);
                }
            };
            const result = Promise.resolve().then(process);
            inFlight.set(actionKey, { fingerprint, result });
            try {
                const value = await result;
                if (!disposed) {
                    actions.set(actionKey, value.ok === false
                        ? { action, fingerprint, refusal: value }
                        : { action, fingerprint });
                    while (actions.size > MAX_ACTION_RECORDS) {
                        const oldest = actions.keys().next().value;
                        if (oldest === undefined)
                            break;
                        actions.delete(oldest);
                    }
                }
                return toJson(value);
            }
            finally {
                inFlight.delete(actionKey);
            }
        },
        presentCall: args => {
            const action = asRecord(args)?.action;
            const titles = {
                start: '续章试读：读当前已选稿',
                freeze: '续章试读：冻结候选',
                read: '续章试读：读回候选',
                review: '续章试读：同版审核',
                preview: '续章试读：展示候选',
                choose: '续章试读：选定下一章',
                from_formal: '续章试读：从正式接点开始',
                attach: '续章试读：绑定资料',
                rehearse: '续章试读：本场人物试演',
                respond: '续章试读：第二拍',
            };
            return genericCard(typeof action === 'string' ? titles[action] ?? '续章试读' : '续章试读', args);
        },
    };
    return {
        tool,
        dispose() {
            disposed = true;
            closeAll();
            actions.clear();
            if (presetManager !== undefined) {
                const manager = presetManager;
                presetManager = undefined;
                void manager.dispose();
            }
        },
    };
}
