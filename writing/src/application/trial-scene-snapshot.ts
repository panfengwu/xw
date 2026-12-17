/**
 * 0.2.42 绑定试读首拍：整场共用的只读快照、稳定摘要与复核比较。
 *
 * 快照只描述已由 WritingService 复核过的绑定/来源/选中卡/前章/稿审/版本身份，
 * 以及从同一份已核验说听中按人展开的本人材料；不含来源正文、完整请求或后台身份。
 * 摘要只用于同一绑定版本在复核点的稳定比较，不代替对原文件的重新校验。
 */
import type {
  DraftRecord,
  FrozenPredecessor,
  PreviewRecord,
  ReviewRecord,
  StageTrialPreviewSource,
  TrialInflightMark,
  WorkRecord,
} from '../domain/continuation.js';
import { normalizeTrialInflightText, TRIAL_INFLIGHT_MAX_LENGTH } from '../domain/continuation.js';
import type {
  StageTrialActorHeard,
  StageTrialActorSaid,
  StageTrialSpeechEntry,
  StageTrialSpeechHeard,
  StageTrialSpeechItem,
  StageTrialSpeechRead,
  StageTrialSpeechUtterance,
} from '../domain/stage-speech.js';
import type { StageTrialBindRecord } from '../domain/stage-trial-bind.js';

/** 绑定首拍中一人的不可变材料视图：只说本人实际说过的和实际听到的。 */
export type StageTrialSceneActorMaterial = {
  readonly actor: string;
  readonly said: readonly StageTrialActorSaid[];
  readonly heard: readonly StageTrialActorHeard[];
  /** 旧版同一条发言里该听者有两份收件记录；只停该人请求，不改整场状态。 */
  readonly duplicateHolder: boolean;
};

/** 一次读出、整场共用、复核时整份重新读取并比较的只读快照。 */
export type StageTrialSceneSnapshot = {
  readonly trialTaskId: string;
  readonly projectDir: string;
  readonly projectId: string;
  readonly branchId: string;
  readonly predecessor: {
    readonly chapterId: string;
    readonly revisionId: string;
    readonly order: number;
  };
  readonly sourceContinuationId: string;
  readonly versionId: string;
  readonly previewId: string;
  readonly draftId: string;
  readonly reviewId: string;
  readonly textSha256: string;
  /** 选中审核上的在途原文标注；旧审核/未标注为 null（未知）。 */
  readonly trialInflight: TrialInflightMark | null;
  /** 选中试读卡上的标注校验值；旧卡为 null。 */
  readonly trialInflightSha256: string | null;
  readonly bindingDigest: string;
  readonly speechDigest: string;
  readonly speechStatus: 'recorded' | 'cancelled';
  readonly speechPartial: boolean;
  readonly speechReason?: 'not_recorded' | 'invalid_metadata';
  readonly actors: Record<string, StageTrialSceneActorMaterial>;
};

/** 绑定摘要的输入：只取与选中版身份、来源、前章、稿审相关的已核验部分。 */
export interface StageTrialSceneBindingDigestInput {
  readonly binding: StageTrialBindRecord;
  readonly continuation: WorkRecord['continuation'];
  readonly source: StageTrialPreviewSource;
  readonly preview: PreviewRecord;
  readonly draft: DraftRecord;
  readonly review: ReviewRecord;
  readonly reviews: readonly ReviewRecord[];
  readonly predecessor: FrozenPredecessor;
  readonly projectTitle: string;
  readonly branchTitle: string;
  readonly predecessorTitle: string;
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/** 安全定义自有键：人物名可以恰好是 __proto__ 之类的保留名，不污染原型也不丢键。 */
function defineOwn<T>(record: Record<string, T>, key: string, value: T): void {
  Object.defineProperty(record, key, { value, enumerable: true, writable: true, configurable: true });
}

/**
 * 稳定序列化：对象键按字典序、省略 undefined；数组顺序原样保留（说听条目的先后会影响
 * 逐人材料与旧闻的首次出现顺序，不能在这里被排序抹掉）。
 */
function canonicalJson(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') return Number.isFinite(value) ? JSON.stringify(value) : 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (Array.isArray(value)) {
    return `[${value.map(item => (item === undefined ? 'null' : canonicalJson(item))).join(',')}]`;
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).filter(key => record[key] !== undefined).sort();
    return `{${keys.map(key => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
  }
  return 'null';
}

function bindingShape(binding: StageTrialBindRecord): Record<string, unknown> {
  // 快照原文不进入摘要输入；正文身份已由已复核的 textSha256 覆盖。
  return {
    kind: binding.kind,
    version: binding.version,
    trialTaskId: binding.trialTaskId,
    createdAt: binding.createdAt,
    action: binding.action,
    project: binding.project,
    source: binding.source,
    card: binding.card,
    textSha256: binding.textSha256,
    charCount: binding.charCount,
    experiencesReady: binding.experiencesReady,
    experiencesStatus: binding.experiencesStatus,
    note: binding.note,
  };
}

function reviewShape(review: ReviewRecord): Record<string, unknown> {
  return {
    reviewId: review.reviewId,
    draftId: review.draftId,
    draftTextSha256: review.draftTextSha256,
    verdict: review.verdict,
    summary: review.summary,
    findings: review.findings.map(finding => ({
      severity: finding.severity,
      quote: finding.quote,
      note: finding.note,
    })),
    reviewedAt: review.reviewedAt,
  };
}

function previewShape(preview: PreviewRecord): Record<string, unknown> {
  return {
    previewId: preview.previewId,
    draftId: preview.draftId,
    draftTextSha256: preview.draftTextSha256,
    reviewId: preview.reviewId,
    deliveredAt: preview.deliveredAt,
    sessionId: preview.sessionId,
    plan: preview.plan ?? null,
    trialSource: preview.trialSource ?? null,
    trialInflightSha256: preview.trialInflightSha256 ?? null,
  };
}

function draftShape(draft: DraftRecord): Record<string, unknown> {
  // 待核说听不属于版本身份；有效说听由 speechDigest 覆盖，两侧不一致时读取会直接失败。
  return {
    draftId: draft.draftId,
    continuationId: draft.continuationId,
    version: draft.version,
    textSha256: draft.textSha256,
    frozenAt: draft.frozenAt,
  };
}

/**
 * 绑定/来源/选中卡/前章/稿审/版号/哈希的稳定摘要载荷。
 * 只包含本次选中版本相关内容：新增无关版本、无关卡或无关审核不会改变它。
 */
export function trialSceneSnapshotBindingDigestPayload(input: StageTrialSceneBindingDigestInput): string {
  return canonicalJson({
    v: 1,
    kind: 'stage-trial-scene-binding',
    binding: bindingShape(input.binding),
    continuation: {
      continuationId: input.continuation.continuationId,
      projectId: input.continuation.projectId,
      projectDir: input.continuation.projectDir,
      branchId: input.continuation.branchId,
      branchTitle: input.continuation.branchTitle,
      predecessor: input.continuation.predecessor,
      createdAt: input.continuation.createdAt,
      status: input.continuation.status,
      suspended: input.continuation.suspended ?? null,
    },
    predecessor: {
      chapterId: input.predecessor.chapterId,
      revisionId: input.predecessor.revisionId,
      title: input.predecessor.title,
      file: input.predecessor.file,
      order: input.predecessor.order,
      textSha256: input.predecessor.textSha256,
    },
    selection: {
      source: input.source,
      preview: previewShape(input.preview),
      draft: draftShape(input.draft),
      // 旧审核链仍核对全部原有字段；在途标注随 reviewId 分版，只核对本次所选审核。
      review: { ...reviewShape(input.review), trialInflight: input.review.trialInflight ?? null },
      reviews: input.reviews.map(reviewShape),
    },
    view: {
      projectTitle: input.projectTitle,
      branchTitle: input.branchTitle,
      predecessorTitle: input.predecessorTitle,
    },
  });
}

function heardShape(heard: StageTrialSpeechHeard): Record<string, unknown> {
  return {
    holder: heard.holder,
    fragment: heard.fragment,
    channel: heard.channel,
    ...(heard.recognizedFrom === undefined ? {} : { recognizedFrom: heard.recognizedFrom }),
  };
}

function utteranceShape(utterance: StageTrialSpeechUtterance): Record<string, unknown> {
  return {
    ...(utterance.utteranceRef === undefined ? {} : { utteranceRef: utterance.utteranceRef }),
    speaker: utterance.speaker,
    text: utterance.text,
    heard: utterance.heard.map(heardShape),
    heardState: utterance.heardState,
  };
}

function itemShape(item: StageTrialSpeechItem): Record<string, unknown> {
  return {
    utteranceRef: item.utteranceRef,
    speaker: item.speaker,
    relation: item.relation,
    ...(item.utterance === undefined ? {} : { utterance: utteranceShape(item.utterance) }),
  };
}

function entryShape(entry: StageTrialSpeechEntry): Record<string, unknown> {
  return {
    relation: entry.relation,
    utterances: entry.utterances.map(utteranceShape),
    ...(entry.groupRef === undefined ? {} : { groupRef: entry.groupRef }),
    ...(entry.beat === undefined ? {} : { beat: entry.beat }),
    ...(entry.defaultRelation === undefined ? {} : { defaultRelation: entry.defaultRelation }),
    ...(entry.items === undefined ? {} : { items: entry.items.map(itemShape) }),
  };
}

/**
 * 整版说听摘要：版号、状态、是否部分、原因与全部条目（含顺序）。
 * recognizedFrom 缺省时省略该键，与解析后的对象形状一致，避免空值/缺失两种写法漂移；
 * 条目顺序保留，因为逐人材料的展开顺序和旧闻首次出现顺序都取决于它。
 */
export function trialSceneSnapshotSpeechDigestPayload(speech: StageTrialSpeechRead): string {
  return canonicalJson({
    v: 1,
    kind: 'stage-trial-scene-speech',
    versionId: speech.versionId,
    status: speech.status,
    partial: speech.partial,
    reason: speech.reason ?? null,
    entries: speech.entries.map(entryShape),
  });
}

/** 把已按人物顺序展开的材料收成普通对象；键为人物精确名，保留首次出现顺序。 */
export function trialSceneActorMap(
  materials: readonly StageTrialSceneActorMaterial[],
): Record<string, StageTrialSceneActorMaterial> {
  const actors: Record<string, StageTrialSceneActorMaterial> = {};
  for (const material of materials) defineOwn(actors, material.actor, material);
  return actors;
}

function sameHeard(left: StageTrialActorHeard, right: StageTrialActorHeard): boolean {
  return left.channel === right.channel
    && left.fragment === right.fragment
    && left.recognizedFrom === right.recognizedFrom;
}

function sameSnapshotTrialInflight(
  left: TrialInflightMark | null | undefined,
  right: TrialInflightMark | null | undefined,
): boolean {
  const leftMark = left ?? null;
  const rightMark = right ?? null;
  if (leftMark === null || rightMark === null) return leftMark === rightMark;
  return leftMark.quote === rightMark.quote && leftMark.offset === rightMark.offset;
}

function sameActorMaterial(left: StageTrialSceneActorMaterial, right: StageTrialSceneActorMaterial): boolean {
  if (left.actor !== right.actor || left.duplicateHolder !== right.duplicateHolder) return false;
  if (left.said.length !== right.said.length || left.heard.length !== right.heard.length) return false;
  for (let index = 0; index < left.said.length; index += 1) {
    const leftItem = left.said[index];
    const rightItem = right.said[index];
    if (leftItem === undefined || rightItem === undefined || leftItem.text !== rightItem.text) return false;
  }
  for (let index = 0; index < left.heard.length; index += 1) {
    const leftItem = left.heard[index];
    const rightItem = right.heard[index];
    if (leftItem === undefined || rightItem === undefined || !sameHeard(leftItem, rightItem)) return false;
  }
  return true;
}

/**
 * 两份完整快照是否描述同一相关状态：绑定/来源/选中卡/前章/稿审/版号/哈希/说听摘要/逐人材料全部一致。
 * 只比较快照公开的内容；调用方传进来的额外字段不参与判断。
 */
export function sameStageTrialSceneSnapshot(
  expected: StageTrialSceneSnapshot,
  actual: StageTrialSceneSnapshot,
): boolean {
  if (expected.trialTaskId !== actual.trialTaskId
    || expected.projectDir !== actual.projectDir
    || expected.projectId !== actual.projectId
    || expected.branchId !== actual.branchId
    || expected.sourceContinuationId !== actual.sourceContinuationId
    || expected.versionId !== actual.versionId
    || expected.previewId !== actual.previewId
    || expected.draftId !== actual.draftId
    || expected.reviewId !== actual.reviewId
    || expected.textSha256 !== actual.textSha256
    || !sameSnapshotTrialInflight(expected.trialInflight, actual.trialInflight)
    || (expected.trialInflightSha256 ?? null) !== (actual.trialInflightSha256 ?? null)
    || expected.bindingDigest !== actual.bindingDigest
    || expected.speechDigest !== actual.speechDigest
    || expected.speechStatus !== actual.speechStatus
    || expected.speechPartial !== actual.speechPartial
    || expected.speechReason !== actual.speechReason
    || expected.predecessor.chapterId !== actual.predecessor.chapterId
    || expected.predecessor.revisionId !== actual.predecessor.revisionId
    || expected.predecessor.order !== actual.predecessor.order) {
    return false;
  }
  const expectedKeys = Object.keys(expected.actors).sort();
  const actualKeys = Object.keys(actual.actors).sort();
  if (expectedKeys.length !== actualKeys.length) return false;
  for (let index = 0; index < expectedKeys.length; index += 1) {
    const key = expectedKeys[index];
    if (key === undefined || key !== actualKeys[index]) return false;
    const left = expected.actors[key];
    const right = actual.actors[key];
    if (left === undefined || right === undefined || !sameActorMaterial(left, right)) return false;
  }
  return true;
}

/**
 * 把调用方保存的快照收成已知形状的副本供复核比较；只做结构与类型校验，不在这里读盘。
 * 类型合法而取值不同的字段留给比较阶段判为“已变化”，不会被误当成坏输入。
 */
export function parseStageTrialSceneSnapshotExpected(raw: unknown): StageTrialSceneSnapshot | undefined {
  const value = objectValue(raw);
  if (value === undefined) return undefined;
  const trialTaskId = stringValue(value.trialTaskId);
  const projectDir = stringValue(value.projectDir);
  const projectId = stringValue(value.projectId);
  const branchId = stringValue(value.branchId);
  const sourceContinuationId = stringValue(value.sourceContinuationId);
  const versionId = stringValue(value.versionId);
  const previewId = stringValue(value.previewId);
  const draftId = stringValue(value.draftId);
  const reviewId = stringValue(value.reviewId);
  const textSha256 = stringValue(value.textSha256);
  const bindingDigest = stringValue(value.bindingDigest);
  const speechDigest = stringValue(value.speechDigest);
  const speechStatus = stringValue(value.speechStatus);
  const speechPartialRaw: unknown = value.speechPartial;
  const speechPartial = typeof speechPartialRaw === 'boolean' ? speechPartialRaw : undefined;
  if (trialTaskId === undefined || projectDir === undefined || projectId === undefined || branchId === undefined
    || sourceContinuationId === undefined || versionId === undefined || previewId === undefined
    || draftId === undefined || reviewId === undefined || textSha256 === undefined
    || bindingDigest === undefined || speechDigest === undefined || speechStatus === undefined
    || speechPartial === undefined) {
    return undefined;
  }
  const predecessorRaw = objectValue(value.predecessor);
  if (predecessorRaw === undefined) return undefined;
  const chapterId = stringValue(predecessorRaw.chapterId);
  const revisionId = stringValue(predecessorRaw.revisionId);
  const orderRaw: unknown = predecessorRaw.order;
  const order = typeof orderRaw === 'number' && Number.isSafeInteger(orderRaw) ? orderRaw : undefined;
  if (chapterId === undefined || revisionId === undefined || order === undefined) return undefined;
  let speechReason: NonNullable<StageTrialSceneSnapshot['speechReason']> | undefined = undefined;
  if (Object.hasOwn(value, 'speechReason') && value.speechReason !== undefined) {
    const reasonRaw = stringValue(value.speechReason);
    if (reasonRaw === undefined) return undefined;
    speechReason = reasonRaw as NonNullable<StageTrialSceneSnapshot['speechReason']>;
  }
  let trialInflight: TrialInflightMark | null = null;
  if (Object.hasOwn(value, 'trialInflight') && value.trialInflight !== undefined && value.trialInflight !== null) {
    const markRaw = objectValue(value.trialInflight);
    if (markRaw === undefined) return undefined;
    const markKeys = Object.keys(markRaw).sort();
    if (markKeys.length !== 2 || markKeys[0] !== 'offset' || markKeys[1] !== 'quote') return undefined;
    const quoteRaw = stringValue(markRaw.quote);
    const offsetRaw: unknown = markRaw.offset;
    const offset = typeof offsetRaw === 'number' && Number.isSafeInteger(offsetRaw) && offsetRaw >= 0 ? offsetRaw : undefined;
    if (quoteRaw === undefined || offset === undefined) return undefined;
    const quote = normalizeTrialInflightText(quoteRaw);
    if (quote.trim().length === 0 || quote.length > TRIAL_INFLIGHT_MAX_LENGTH) return undefined;
    trialInflight = { quote, offset };
  }
  let trialInflightSha256: string | null = null;
  if (Object.hasOwn(value, 'trialInflightSha256') && value.trialInflightSha256 !== undefined && value.trialInflightSha256 !== null) {
    const checksum = stringValue(value.trialInflightSha256);
    if (checksum === undefined || !/^sha256:[0-9a-f]{64}$/u.test(checksum)) return undefined;
    trialInflightSha256 = checksum;
  }
  const actorsRaw = objectValue(value.actors);
  if (actorsRaw === undefined) return undefined;
  const actorKeys = Object.keys(actorsRaw);
  if (actorKeys.length === 0) return undefined;
  const actors: Record<string, StageTrialSceneActorMaterial> = {};
  for (const key of actorKeys) {
    if (key.length === 0 || key.length > 80 || key.trim().length === 0) return undefined;
    const materialRaw = objectValue(actorsRaw[key]);
    if (materialRaw === undefined) return undefined;
    const actor = stringValue(materialRaw.actor);
    const duplicateRaw: unknown = materialRaw.duplicateHolder;
    const duplicateHolder = typeof duplicateRaw === 'boolean' ? duplicateRaw : undefined;
    const saidRaw: unknown = materialRaw.said;
    const heardRaw: unknown = materialRaw.heard;
    if (actor === undefined || duplicateHolder === undefined
      || !Array.isArray(saidRaw) || !Array.isArray(heardRaw)) {
      return undefined;
    }
    const said: StageTrialActorSaid[] = [];
    for (const item of saidRaw) {
      const entry = objectValue(item);
      const text = entry === undefined ? undefined : stringValue(entry.text);
      if (text === undefined) return undefined;
      said.push({ text });
    }
    const heard: StageTrialActorHeard[] = [];
    for (const item of heardRaw) {
      const entry = objectValue(item);
      if (entry === undefined) return undefined;
      const channelRaw = stringValue(entry.channel);
      const fragment = stringValue(entry.fragment);
      if (channelRaw === undefined || fragment === undefined) return undefined;
      let recognizedFrom: string | undefined = undefined;
      if (Object.hasOwn(entry, 'recognizedFrom') && entry.recognizedFrom !== undefined) {
        recognizedFrom = stringValue(entry.recognizedFrom);
        if (recognizedFrom === undefined) return undefined;
      }
      heard.push({
        channel: channelRaw as StageTrialActorHeard['channel'],
        fragment,
        ...(recognizedFrom === undefined ? {} : { recognizedFrom }),
      });
    }
    defineOwn(actors, key, { actor, said, heard, duplicateHolder });
  }
  return {
    trialTaskId,
    projectDir,
    projectId,
    branchId,
    predecessor: { chapterId, revisionId, order },
    sourceContinuationId,
    versionId,
    previewId,
    draftId,
    reviewId,
    textSha256,
    trialInflight,
    trialInflightSha256,
    bindingDigest,
    speechDigest,
    speechStatus: speechStatus as StageTrialSceneSnapshot['speechStatus'],
    speechPartial,
    ...(speechReason === undefined ? {} : { speechReason }),
    actors,
  };
}
