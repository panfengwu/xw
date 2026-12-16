import { createHash } from 'node:crypto';
import type { OpeningDraftView } from '../../application/opening-trial.js';
import type { DshHostContext, DshJsonValue } from './dsh-types.js';

export const OPENING_TRIAL_TOOL = 'writing_opening_trial';
const PREVIEW_KIND = 'writing-opening-preview-v1';

interface PreviewCall {
  readonly turn: number;
  readonly step: number;
  readonly draftId: string;
  readonly revision: string;
}

interface DeliveredPreview extends OpeningDraftView {
  readonly callId: string;
}

interface OpeningTrialView {
  readonly byTurn: Readonly<Record<string, readonly DeliveredPreview[]>>;
}

interface OpeningTrialState {
  readonly pending: Readonly<Record<string, PreviewCall>>;
  readonly view: OpeningTrialView;
}

function object(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function positiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function draftReference(value: Record<string, unknown>): Pick<OpeningDraftView, 'draftId' | 'revision'> | undefined {
  const { draftId, revision } = value;
  if (typeof draftId !== 'string' || draftId.trim().length === 0 || draftId.length > 128
    || typeof revision !== 'string' || !/^sha256:[0-9a-f]{64}$/u.test(revision)) return undefined;
  return { draftId, revision };
}

function draftPayload(value: Record<string, unknown>): OpeningDraftView | undefined {
  const ref = draftReference(value);
  const { chapterTitle, text } = value;
  if (ref === undefined || typeof chapterTitle !== 'string' || !chapterTitle.trim() || chapterTitle.length > 160
    || typeof text !== 'string' || !text.trim() || text.length > 128_000) return undefined;
  return { ...ref, chapterTitle, text };
}

/** DSH saves this alongside the native tool result, not in the model's reply or a work file. */
export function openingPreviewMeta(value: DshJsonValue): DshJsonValue {
  const result = object(value);
  if (result?.ok !== true || result.action !== 'preview') return null;
  const draft = draftPayload(result);
  return draft === undefined ? null : { kind: PREVIEW_KIND, ...draft };
}

function parsePreviewCall(value: unknown): PreviewCall | undefined {
  const call = object(value);
  if (call === undefined || !positiveInteger(call.turn) || !positiveInteger(call.step)) return undefined;
  const ref = draftReference(call);
  return ref === undefined ? undefined : { ...ref, turn: call.turn, step: call.step };
}

function parseView(value: unknown): OpeningTrialView {
  const view = object(value);
  const byTurn = object(view?.byTurn);
  if (byTurn === undefined) throw new Error('missing opening preview history');
  for (const [turn, rows] of Object.entries(byTurn)) {
    if (!/^\d+$/u.test(turn) || !positiveInteger(Number(turn)) || String(Number(turn)) !== turn || !Array.isArray(rows)) {
      throw new Error('invalid opening preview turn');
    }
    for (const row of rows) {
      const data = object(row);
      if (data === undefined || typeof data.callId !== 'string' || !data.callId || draftPayload(data) === undefined) {
        throw new Error('invalid opening preview payload');
      }
    }
  }
  return value as OpeningTrialView;
}

function parseState(value: unknown): OpeningTrialState {
  const state = object(value);
  const pending = object(state?.pending);
  if (pending === undefined || Object.values(pending).some(call => parsePreviewCall(call) === undefined)) {
    throw new Error('invalid opening preview calls');
  }
  parseView(state?.view);
  return value as OpeningTrialState;
}

function fold(state: OpeningTrialState, event: { readonly type?: string; readonly data?: unknown }): OpeningTrialState {
  if (event.type === 'turn/start' || event.type === 'turn/end') {
    return Object.keys(state.pending).length === 0 ? state : { ...state, pending: {} };
  }
  const data = object(event.data);
  if (data === undefined) return state;
  if (event.type === 'tool/call') {
    if (data.name !== OPENING_TRIAL_TOOL || typeof data.callId !== 'string' || !data.callId || typeof data.arguments !== 'string') return state;
    let args: Record<string, unknown> | undefined;
    try { args = object(JSON.parse(data.arguments)); } catch { return state; }
    if (args?.action !== 'preview') return state;
    const call = parsePreviewCall({ turn: data.turn, step: data.step, draftId: args.draftId, revision: args.revision });
    return call === undefined ? state : { ...state, pending: { ...state.pending, [data.callId]: call } };
  }
  if (event.type !== 'tool/result') return state;
  const message = object(data.message);
  const callId = message?.toolCallId;
  if (typeof callId !== 'string' || !Object.hasOwn(state.pending, callId)) return state;
  const { [callId]: call, ...pending } = state.pending;
  const settled = { ...state, pending };
  const meta = object(data.meta);
  if (call === undefined || message?.isError !== false || meta?.kind !== PREVIEW_KIND
    || data.turn !== call.turn || data.step !== call.step) return settled;
  const draft = draftPayload(meta);
  if (draft === undefined || draft.draftId !== call.draftId || draft.revision !== call.revision) return settled;
  if (draft.revision !== 'sha256:' + createHash('sha256').update(draft.text, 'utf8').digest('hex')) return settled;
  const key = String(call.turn);
  const previous = state.view.byTurn[key] ?? [];
  if (previous.some(row => row.draftId === draft.draftId && row.revision === draft.revision)) return settled;
  return { pending, view: { byTurn: { ...state.view.byTurn, [key]: [...previous, { callId, ...draft }] } } };
}

/** Pure history over committed native tool results. The current draft store is not consulted. */
export function createOpeningTrialProjection() {
  return {
    key: 'writingOpeningTrial',
    stateSchema: { parse: parseState },
    init: (): OpeningTrialState => ({ pending: {}, view: { byTurn: {} } }),
    apply: fold,
    wire: {
      viewSchema: { parse: parseView },
      view: (state: OpeningTrialState): OpeningTrialView => state.view,
      summary: false,
    },
    stateVersion: 2,
  };
}

export function installOpeningTrialProjection(ctx: DshHostContext): boolean {
  const registry = ctx.get('sessionProjections') as { register?: (definition: unknown) => () => void } | undefined;
  if (typeof registry?.register !== 'function') return false;
  const install = (): (() => void) => registry.register!(createOpeningTrialProjection());
  if (typeof ctx.effect === 'function') ctx.effect(install, 'writing-core: opening trial projection');
  else install();
  return true;
}
