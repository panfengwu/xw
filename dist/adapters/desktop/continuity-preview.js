import { createHash } from 'node:crypto';
/** 独立续章试读投影；不复用首章、stage 或正式采用卡。 */
export const CHAPTER_TRIAL_PROJECTION = 'writingChapterTrial';
export const CHAPTER_TRIAL_META = 'writing-chapter-trial-preview-v1';
export const CHAPTER_TRIAL_TOOL = 'writing_trial_chapter';
const MAX_TITLE_LENGTH = 200;
const MAX_TEXT_LENGTH = 1_000_000;
const REVISION = /^sha256:[0-9a-f]{64}$/u;
function object(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? value
        : undefined;
}
function positiveInteger(value) {
    return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}
function nonempty(value, max) {
    return typeof value === 'string' && value.trim().length > 0 && value.length <= max;
}
function revision(value) {
    return typeof value === 'string' && REVISION.test(value);
}
function textDigest(text) {
    return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}
/**
 * A committed preview result is the only source for this read-only card.
 * The native event fold adds the actual tool call id; the result meta carries
 * the exact text and all identity fields needed to display one card.
 */
export function chapterPreviewMeta(value) {
    const result = object(value);
    if (result?.ok !== true || result.action !== 'preview' || result.formalStateWritten !== false)
        return null;
    const { draftId, chapterTitle, order, text, revision: digest } = result;
    if (!nonempty(draftId, 128) || !nonempty(chapterTitle, MAX_TITLE_LENGTH)
        || !positiveInteger(order) || !nonempty(text, MAX_TEXT_LENGTH) || !revision(digest))
        return null;
    if (textDigest(text) !== digest)
        return null;
    return { kind: CHAPTER_TRIAL_META, draftId, chapterTitle, order, text, revision: digest };
}
function parsePending(value) {
    const call = object(value);
    if (call === undefined || !positiveInteger(call.turn) || !positiveInteger(call.step)
        || !nonempty(call.draftId, 128))
        return undefined;
    return { turn: call.turn, step: call.step, draftId: call.draftId };
}
function parseRow(value) {
    const row = object(value);
    if (row === undefined || !nonempty(row.callId, 128) || !nonempty(row.draftId, 128)
        || !nonempty(row.chapterTitle, MAX_TITLE_LENGTH) || !positiveInteger(row.order)
        || !nonempty(row.text, MAX_TEXT_LENGTH) || !revision(row.revision))
        return undefined;
    if (textDigest(row.text) !== row.revision)
        return undefined;
    return {
        callId: row.callId,
        draftId: row.draftId,
        chapterTitle: row.chapterTitle,
        order: row.order,
        text: row.text,
        revision: row.revision,
    };
}
function parseView(value) {
    const view = object(value);
    const byTurn = object(view?.byTurn);
    if (byTurn === undefined)
        throw new Error('missing chapter preview history');
    for (const [turn, rows] of Object.entries(byTurn)) {
        if (!/^\d+$/u.test(turn) || !positiveInteger(Number(turn)) || String(Number(turn)) !== turn
            || !Array.isArray(rows))
            throw new Error('invalid chapter preview turn');
        for (const row of rows)
            if (parseRow(row) === undefined)
                throw new Error('invalid chapter preview payload');
    }
    return value;
}
function parseState(value) {
    const state = object(value);
    const pending = object(state?.pending);
    if (pending === undefined || Object.values(pending).some(call => parsePending(call) === undefined)) {
        throw new Error('invalid chapter preview calls');
    }
    parseView(state?.view);
    return value;
}
function fold(state, event) {
    if (event.type === 'turn/start' || event.type === 'turn/end') {
        return Object.keys(state.pending).length === 0 ? state : { ...state, pending: {} };
    }
    const data = object(event.data);
    if (data === undefined)
        return state;
    if (event.type === 'tool/call') {
        if (data.name !== CHAPTER_TRIAL_TOOL || !nonempty(data.callId, 128)
            || typeof data.arguments !== 'string')
            return state;
        let args;
        try {
            args = object(JSON.parse(data.arguments));
        }
        catch {
            return state;
        }
        if (args?.action !== 'preview' || !nonempty(args.draftId, 128))
            return state;
        const call = parsePending({ turn: data.turn, step: data.step, draftId: args.draftId });
        return call === undefined ? state : { ...state, pending: { ...state.pending, [data.callId]: call } };
    }
    if (event.type !== 'tool/result')
        return state;
    const message = object(data.message);
    const callId = message?.toolCallId;
    if (!nonempty(callId, 128) || !Object.hasOwn(state.pending, callId))
        return state;
    const { [callId]: call, ...pending } = state.pending;
    const settled = { ...state, pending };
    if (call === undefined || message?.isError !== false
        || data.turn !== call.turn || data.step !== call.step)
        return settled;
    const meta = object(data.meta);
    if (meta?.kind !== CHAPTER_TRIAL_META || meta.draftId !== call.draftId)
        return settled;
    const row = parseRow({
        callId,
        draftId: meta.draftId,
        chapterTitle: meta.chapterTitle,
        order: meta.order,
        text: meta.text,
        revision: meta.revision,
    });
    if (row === undefined)
        return settled;
    const key = String(call.turn);
    const previous = state.view.byTurn[key] ?? [];
    return {
        pending,
        view: { byTurn: { ...state.view.byTurn, [key]: [...previous, row] } },
    };
}
/** Pure history over committed native tool results; never reads the preview store. */
export function createChapterTrialProjection() {
    return {
        key: CHAPTER_TRIAL_PROJECTION,
        stateSchema: { parse: parseState },
        init: () => ({ pending: {}, view: { byTurn: {} } }),
        apply: fold,
        wire: {
            viewSchema: { parse: parseView },
            view: (state) => state.view,
            summary: false,
        },
        stateVersion: 1,
    };
}
export function installChapterTrialProjection(ctx) {
    const registry = ctx.get('sessionProjections');
    if (typeof registry?.register !== 'function')
        return false;
    const install = () => registry.register(createChapterTrialProjection());
    if (typeof ctx.effect === 'function')
        ctx.effect(install, 'writing-core: chapter trial projection');
    else
        install();
    return true;
}
