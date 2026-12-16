import { createHash } from 'node:crypto';
import type { DshHostContext, DshJsonValue } from './dsh-types.js';
import { isStageTrialPreviewText } from '../../domain/continuation.js';

/** 独立的续章只读试读投影；不复用正式卡/探针的 writingPreviewChain。 */
export const STAGE_TRIAL_PROJECTION = 'writingStageTrial';
export const STAGE_TRIAL_META = 'writing-stage-preview-v1';

export interface StageTrialRecord {
  readonly sessionId: string;
  readonly previewId: string;
  readonly continuationId: string;
  readonly draftId: string;
  readonly reviewId: string;
  readonly textSha256: string;
  readonly text: string;
}

/** 每个插件实例自己的预览登记器；正文只留 Host 内存与工具结果 meta。 */
export interface StageTrialRuntime {
  record(value: StageTrialRecord): void;
  get(previewId: string): StageTrialRecord | undefined;
}

export function createStageTrialRuntime(): StageTrialRuntime {
  const records = new Map<string, StageTrialRecord>();
  return {
    record(value) {
      if (typeof value.previewId === 'string' && value.previewId.length > 0) records.set(value.previewId, value);
    },
    get(previewId) {
      return records.get(previewId);
    },
  };
}

function object(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function positiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function nonempty(value: unknown, max = 200): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max;
}

function revision(value: unknown): value is string {
  return typeof value === 'string' && /^sha256:[0-9a-f]{64}$/u.test(value);
}

function planPresent(value: Record<string, unknown>): boolean {
  return Object.hasOwn(value, 'chapterTitle') || Object.hasOwn(value, 'stateChanges')
    || Object.hasOwn(value, 'knowledgeChanges') || Object.hasOwn(value, 'relationshipChanges');
}

/**
 * 从工具返回值生成 Host 侧只读展示 meta；正文只从这里进入 slot，模型返回值不带正文。
 * @param value writing_preview 的返回值（已去掉 text）。
 * @param runtime 本插件实例的预览登记器。
 */
export function stageTrialMeta(value: DshJsonValue, runtime: StageTrialRuntime | undefined): DshJsonValue | null {
  const result = object(value);
  if (runtime === undefined || result?.ok !== true || result.plan !== undefined || result.reviewVerdict !== 'pass') return null;
  const previewId = result.previewId;
  if (!nonempty(previewId, 128)) return null;
  const record = runtime.get(previewId);
  if (record === undefined) return null;
  if (!isStageTrialPreviewText(record.text)) return null;
  if (result.continuationId !== record.continuationId || result.draftId !== record.draftId
    || result.draftTextSha256 !== record.textSha256 || result.reviewId !== record.reviewId) return null;
  return {
    kind: STAGE_TRIAL_META,
    sessionId: record.sessionId,
    previewId: record.previewId,
    continuationId: record.continuationId,
    draftId: record.draftId,
    revision: record.textSha256,
    reviewId: record.reviewId,
    reviewVerdict: result.reviewVerdict,
    text: record.text,
  };
}

interface StageTrialCall {
  readonly turn: number;
  readonly step: number;
  readonly continuationId: string;
  readonly draftId: string;
}

interface StageTrialRow {
  readonly callId: string;
  readonly previewId: string;
  readonly continuationId: string;
  readonly draftId: string;
  readonly revision: string;
  readonly reviewId: string;
  readonly text: string;
}

interface StageTrialView {
  readonly byTurn: Readonly<Record<string, readonly StageTrialRow[]>>;
}

interface StageTrialState {
  readonly sessionId: string;
  readonly pending: Readonly<Record<string, StageTrialCall>>;
  readonly view: StageTrialView;
}

function parseCall(value: unknown): StageTrialCall | undefined {
  const call = object(value);
  if (call === undefined || !positiveInteger(call.turn) || !positiveInteger(call.step)
    || !nonempty(call.continuationId, 80) || !nonempty(call.draftId, 128)) return undefined;
  return {
    turn: call.turn,
    step: call.step,
    continuationId: call.continuationId,
    draftId: call.draftId,
  };
}

function parseRow(value: unknown): StageTrialRow | undefined {
  const row = object(value);
  if (row === undefined || !nonempty(row.callId, 128) || !nonempty(row.previewId, 128)
    || !nonempty(row.continuationId, 80) || !nonempty(row.draftId, 128)
    || !revision(row.revision) || !nonempty(row.reviewId, 128) || !isStageTrialPreviewText(row.text)) return undefined;
  const digest = 'sha256:' + createHash('sha256').update(row.text, 'utf8').digest('hex');
  if (digest !== row.revision) return undefined;
  return {
    callId: row.callId,
    previewId: row.previewId,
    continuationId: row.continuationId,
    draftId: row.draftId,
    revision: row.revision,
    reviewId: row.reviewId,
    text: row.text,
  };
}

function parseView(value: unknown): StageTrialView {
  const view = object(value);
  const byTurn = object(view?.byTurn);
  if (byTurn === undefined) throw new Error('missing stage trial history');
  for (const [turn, rows] of Object.entries(byTurn)) {
    if (!/^\d+$/u.test(turn) || !positiveInteger(Number(turn)) || String(Number(turn)) !== turn || !Array.isArray(rows)) {
      throw new Error('invalid stage trial turn');
    }
    for (const row of rows) if (parseRow(row) === undefined) throw new Error('invalid stage trial payload');
  }
  return value as StageTrialView;
}

function parseState(value: unknown): StageTrialState {
  const state = object(value);
  if (!nonempty(state?.sessionId, 200)) throw new Error('invalid stage trial session');
  const pending = object(state?.pending);
  if (pending === undefined || Object.values(pending).some(call => parseCall(call) === undefined)) {
    throw new Error('invalid stage trial calls');
  }
  parseView(state?.view);
  return value as StageTrialState;
}

function fold(state: StageTrialState, event: { readonly type?: string; readonly data?: unknown }): StageTrialState {
  if (event.type === 'turn/start' || event.type === 'turn/end') {
    return Object.keys(state.pending).length === 0 ? state : { ...state, pending: {} };
  }
  const data = object(event.data);
  if (data === undefined) return state;
  if (event.type === 'tool/call') {
    if (data.name !== 'writing_preview' || !nonempty(data.callId, 128) || typeof data.arguments !== 'string') return state;
    let args: Record<string, unknown> | undefined;
    try { args = object(JSON.parse(data.arguments)); } catch { return state; }
    if (args === undefined || planPresent(args)) return state;
    const call = parseCall({
      turn: data.turn,
      step: data.step,
      continuationId: args.continuationId,
      draftId: args.draftId,
    });
    return call === undefined ? state : { ...state, pending: { ...state.pending, [data.callId]: call } };
  }
  if (event.type !== 'tool/result') return state;
  const message = object(data.message);
  const callId = message?.toolCallId;
  if (!nonempty(callId, 128) || !Object.hasOwn(state.pending, callId)) return state;
  const { [callId]: call, ...pending } = state.pending;
  const settled = { ...state, pending };
  if (call === undefined || message?.isError !== false || data.turn !== call.turn || data.step !== call.step) return settled;
  const meta = object(data.meta);
  if (meta?.kind !== STAGE_TRIAL_META || meta.sessionId !== state.sessionId
    || meta.continuationId !== call.continuationId || meta.draftId !== call.draftId) return settled;
  const row = parseRow({
    callId,
    previewId: meta.previewId,
    continuationId: meta.continuationId,
    draftId: meta.draftId,
    revision: meta.revision,
    reviewId: meta.reviewId,
    text: meta.text,
  });
  if (row === undefined) return settled;
  const key = String(call.turn);
  const previous = state.view.byTurn[key] ?? [];
  if (previous.some(item => item.previewId === row.previewId)) return settled;
  return { sessionId: state.sessionId, pending, view: { byTurn: { ...state.view.byTurn, [key]: [...previous, row] } } };
}

/** 纯事件投影：只从真实 tool/call + tool/result meta 建立只读展示历史。 */
export function createStageTrialProjection() {
  return {
    key: STAGE_TRIAL_PROJECTION,
    stateSchema: { parse: parseState },
    init: (header: { readonly id: string }): StageTrialState => ({
      sessionId: String(header.id),
      pending: {},
      view: { byTurn: {} },
    }),
    apply: fold,
    wire: {
      viewSchema: { parse: parseView },
      view: (state: StageTrialState): StageTrialView => state.view,
      summary: false,
    },
    stateVersion: 1,
  };
}

/** 只注册独立投影；没有 sessionProjections 时返回 false，不降级为正式卡。 */
export function installStageTrialProjection(ctx: DshHostContext): boolean {
  const registry = ctx.get('sessionProjections') as { register?: (definition: unknown) => () => void } | undefined;
  if (typeof registry?.register !== 'function') return false;
  const install = (): (() => void) => registry.register!(createStageTrialProjection());
  if (typeof ctx.effect === 'function') ctx.effect(install, 'writing-core: stage trial projection');
  else install();
  return true;
}
