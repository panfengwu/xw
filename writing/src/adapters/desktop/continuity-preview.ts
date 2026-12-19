import { createHash } from 'node:crypto';
import type { DshHostContext, DshJsonValue } from './dsh-types.js';

/** 独立续章试读投影；不复用首章、stage 或正式采用卡。 */
export const CHAPTER_TRIAL_PROJECTION = 'writingChapterTrial';
export const CHAPTER_TRIAL_META = 'writing-chapter-trial-preview-v1';
export const CHAPTER_TRIAL_TOOL = 'writing_trial_chapter';

const MAX_TITLE_LENGTH = 200;
const MAX_TEXT_LENGTH = 1_000_000;
const REVISION = /^sha256:[0-9a-f]{64}$/u;

export interface ChapterTrialRow {
  readonly callId: string;
  readonly draftId: string;
  readonly chapterTitle: string;
  readonly order: number;
  readonly text: string;
  readonly revision: string;
}

interface ChapterTrialView {
  readonly byTurn: Readonly<Record<string, readonly ChapterTrialRow[]>>;
}

interface PendingPreview {
  readonly turn: number;
  readonly step: number;
  readonly draftId: string;
}

interface ChapterTrialState {
  readonly pending: Readonly<Record<string, PendingPreview>>;
  readonly view: ChapterTrialView;
}

function object(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function positiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function nonempty(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max;
}

function revision(value: unknown): value is string {
  return typeof value === 'string' && REVISION.test(value);
}

function textDigest(text: string): string {
  return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}

/**
 * A committed preview result is the only source for this read-only card.
 * The native event fold adds the actual tool call id; the result meta carries
 * the exact text and all identity fields needed to display one card.
 */
export function chapterPreviewMeta(value: DshJsonValue): DshJsonValue {
  const result = object(value);
  if (result?.ok !== true || result.action !== 'preview' || result.formalStateWritten !== false) return null;
  const { draftId, chapterTitle, order, text, revision: digest } = result;
  if (!nonempty(draftId, 128) || !nonempty(chapterTitle, MAX_TITLE_LENGTH)
    || !positiveInteger(order) || !nonempty(text, MAX_TEXT_LENGTH) || !revision(digest)) return null;
  if (textDigest(text) !== digest) return null;
  return { kind: CHAPTER_TRIAL_META, draftId, chapterTitle, order, text, revision: digest };
}

function parsePending(value: unknown): PendingPreview | undefined {
  const call = object(value);
  if (call === undefined || !positiveInteger(call.turn) || !positiveInteger(call.step)
    || !nonempty(call.draftId, 128)) return undefined;
  return { turn: call.turn, step: call.step, draftId: call.draftId };
}

function parseRow(value: unknown): ChapterTrialRow | undefined {
  const row = object(value);
  if (row === undefined || !nonempty(row.callId, 128) || !nonempty(row.draftId, 128)
    || !nonempty(row.chapterTitle, MAX_TITLE_LENGTH) || !positiveInteger(row.order)
    || !nonempty(row.text, MAX_TEXT_LENGTH) || !revision(row.revision)) return undefined;
  if (textDigest(row.text) !== row.revision) return undefined;
  return {
    callId: row.callId,
    draftId: row.draftId,
    chapterTitle: row.chapterTitle,
    order: row.order,
    text: row.text,
    revision: row.revision,
  };
}

function parseView(value: unknown): ChapterTrialView {
  const view = object(value);
  const byTurn = object(view?.byTurn);
  if (byTurn === undefined) throw new Error('missing chapter preview history');
  for (const [turn, rows] of Object.entries(byTurn)) {
    if (!/^\d+$/u.test(turn) || !positiveInteger(Number(turn)) || String(Number(turn)) !== turn
      || !Array.isArray(rows)) throw new Error('invalid chapter preview turn');
    for (const row of rows) if (parseRow(row) === undefined) throw new Error('invalid chapter preview payload');
  }
  return value as ChapterTrialView;
}

function parseState(value: unknown): ChapterTrialState {
  const state = object(value);
  const pending = object(state?.pending);
  if (pending === undefined || Object.values(pending).some(call => parsePending(call) === undefined)) {
    throw new Error('invalid chapter preview calls');
  }
  parseView(state?.view);
  return value as ChapterTrialState;
}

function fold(
  state: ChapterTrialState,
  event: { readonly type?: string; readonly data?: unknown },
): ChapterTrialState {
  if (event.type === 'turn/start' || event.type === 'turn/end') {
    return Object.keys(state.pending).length === 0 ? state : { ...state, pending: {} };
  }
  const data = object(event.data);
  if (data === undefined) return state;
  if (event.type === 'tool/call') {
    if (data.name !== CHAPTER_TRIAL_TOOL || !nonempty(data.callId, 128)
      || typeof data.arguments !== 'string') return state;
    let args: Record<string, unknown> | undefined;
    try { args = object(JSON.parse(data.arguments)); } catch { return state; }
    if (args?.action !== 'preview' || !nonempty(args.draftId, 128)) return state;
    const call = parsePending({ turn: data.turn, step: data.step, draftId: args.draftId });
    return call === undefined ? state : { ...state, pending: { ...state.pending, [data.callId]: call } };
  }
  if (event.type !== 'tool/result') return state;
  const message = object(data.message);
  const callId = message?.toolCallId;
  if (!nonempty(callId, 128) || !Object.hasOwn(state.pending, callId)) return state;
  const { [callId]: call, ...pending } = state.pending;
  const settled: ChapterTrialState = { ...state, pending };
  if (call === undefined || message?.isError !== false
    || data.turn !== call.turn || data.step !== call.step) return settled;
  const meta = object(data.meta);
  if (meta?.kind !== CHAPTER_TRIAL_META || meta.draftId !== call.draftId) return settled;
  const row = parseRow({
    callId,
    draftId: meta.draftId,
    chapterTitle: meta.chapterTitle,
    order: meta.order,
    text: meta.text,
    revision: meta.revision,
  });
  if (row === undefined) return settled;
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
    init: (): ChapterTrialState => ({ pending: {}, view: { byTurn: {} } }),
    apply: fold,
    wire: {
      viewSchema: { parse: parseView },
      view: (state: ChapterTrialState): ChapterTrialView => state.view,
      summary: false,
    },
    stateVersion: 1,
  };
}

export function installChapterTrialProjection(ctx: DshHostContext): boolean {
  const registry = ctx.get('sessionProjections') as { register?: (definition: unknown) => () => void } | undefined;
  if (typeof registry?.register !== 'function') return false;
  const install = (): (() => void) => registry.register!(createChapterTrialProjection());
  if (typeof ctx.effect === 'function') ctx.effect(install, 'writing-core: chapter trial projection');
  else install();
  return true;
}
