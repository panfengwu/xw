/**
 * 0.2.38–0.2.39：本版实说与实听的最小持久化形状、解析与版本读取。
 *
 * 只保存最终版本认可的最小说听和必要状态；不保存私念、完整请求、位置、
 * 动作、未说尾句或被排除的听闻。0.2.39 仅增加可选逐项身份/关系：主关系项
 * 仍在 utterances 内，其他项在 items 内，取消/未定项不得携带说听内容。
 * 待核数据在冻结稿里，只有同版 pass 且 stage 试读成功后，才复制成带
 * versionId 的版本记录。
 */

import { parseStageTrialPreviewSource } from './continuation.js';
import type { WorkRecord } from './continuation.js';

export type StageTrialSpeechRelation = 'keep' | 'speech_only' | 'not_kept' | 'undecided';
export type StageTrialSpeechHeardChannel = 'heard' | 'half_heard';
export type StageTrialSpeechHeardState = 'complete' | 'partial' | 'undecided' | 'none' | 'not_retained';

export interface StageTrialSpeechHeard {
  readonly holder: string;
  readonly fragment: string;
  readonly channel: StageTrialSpeechHeardChannel;
  readonly recognizedFrom?: string;
}

export interface StageTrialSpeechUtterance {
  readonly speaker: string;
  readonly text: string;
  readonly heard: readonly StageTrialSpeechHeard[];
  readonly heardState: StageTrialSpeechHeardState;
  /** 仅 0.2.39 逐人取舍记录的主关系项使用；旧记录没有。 */
  readonly utteranceRef?: string;
}

export interface StageTrialSpeechItem {
  readonly utteranceRef: string;
  readonly speaker: string;
  readonly relation: StageTrialSpeechRelation;
  /** 保留实说/实听时出现；取消或未定不得携带。 */
  readonly utterance?: StageTrialSpeechUtterance;
}

export interface StageTrialSpeechEntry {
  readonly relation: StageTrialSpeechRelation;
  readonly utterances: readonly StageTrialSpeechUtterance[];
  /** 0.2.39 逐人取舍：同组/拍次与默认关系；旧记录没有。 */
  readonly groupRef?: string;
  readonly beat?: number;
  readonly defaultRelation?: StageTrialSpeechRelation;
  /** 主关系之外的逐项取舍；主关系项在 utterances 内，全部身份恰好出现一次。 */
  readonly items?: readonly StageTrialSpeechItem[];
}

/** 冻结稿上的待核资料；试读成功前不是有效版本记录。 */
export interface StageTrialSpeechDraft {
  readonly version: 1;
  readonly entries: readonly StageTrialSpeechEntry[];
}

/** 与试读回执一起提交的版本记录；versionId 必须对得上 trialSource。 */
export interface StageTrialSpeechVersionRecord extends StageTrialSpeechDraft {
  readonly versionId: string;
}

export interface StageTrialSpeechRead {
  readonly versionId: string;
  readonly status: 'recorded' | 'undecided' | 'cancelled' | 'missing';
  readonly partial: boolean;
  readonly entries: readonly StageTrialSpeechEntry[];
  readonly reason?: 'not_recorded' | 'invalid_metadata';
}

const RELATIONS = new Set<string>(['keep', 'speech_only', 'not_kept', 'undecided']);
const HEARD_CHANNELS = new Set<string>(['heard', 'half_heard']);
const HEARD_STATES = new Set<string>(['complete', 'partial', 'undecided', 'none', 'not_retained']);

/** 领域层不依赖 Node；用标准 SHA-256 复核冻结稿正文，不能只信已存哈希字段。 */
const SHA256_K: readonly number[] = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function utf8Bytes(value: string): Uint8Array {
  const bytes: number[] = [];
  for (let index = 0; index < value.length; index += 1) {
    let code = value.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = index + 1 < value.length ? value.charCodeAt(index + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        index += 1;
      } else {
        code = 0xfffd;
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      code = 0xfffd;
    }
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      bytes.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 0x3f), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
  }
  return Uint8Array.from(bytes);
}

function sha256Text(value: string): string {
  const bytes = utf8Bytes(value);
  const bitLength = bytes.length * 8;
  const paddedLength = Math.ceil((bytes.length + 9) / 64) * 64;
  const data = new Uint8Array(paddedLength);
  data.set(bytes);
  data[bytes.length] = 0x80;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  view.setUint32(paddedLength - 8, Math.floor(bitLength / 0x100000000), false);
  view.setUint32(paddedLength - 4, bitLength >>> 0, false);
  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const rotate = (right: number, shift: number): number => (right >>> shift) | (right << (32 - shift));
  for (let offset = 0; offset < paddedLength; offset += 64) {
    const schedule = new Uint32Array(64);
    for (let index = 0; index < 16; index += 1) schedule[index] = view.getUint32(offset + index * 4, false);
    for (let index = 16; index < 64; index += 1) {
      const x = schedule[index - 15] as number;
      const y = schedule[index - 2] as number;
      const s0 = rotate(x, 7) ^ rotate(x, 18) ^ (x >>> 3);
      const s1 = rotate(y, 17) ^ rotate(y, 19) ^ (y >>> 10);
      schedule[index] = ((schedule[index - 16] as number) + s0 + (schedule[index - 7] as number) + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let index = 0; index < 64; index += 1) {
      const s1 = rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + (SHA256_K[index] as number) + (schedule[index] as number)) >>> 0;
      const s0 = rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }
  const hex = [h0, h1, h2, h3, h4, h5, h6, h7].map(part => part.toString(16).padStart(8, '0')).join('');
  return `sha256:${hex}`;
}

function object(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function text(value: unknown, max = 600): string | undefined {
  return typeof value === 'string' && value.length > 0 && value.length <= max && value.trim().length > 0 ? value : undefined;
}

function relation(value: unknown): StageTrialSpeechRelation | undefined {
  return typeof value === 'string' && RELATIONS.has(value) ? value as StageTrialSpeechRelation : undefined;
}

function parseHeard(raw: unknown): StageTrialSpeechHeard | undefined {
  const value = object(raw);
  if (value === undefined) return undefined;
  const holder = text(value.holder, 80);
  const fragment = text(value.fragment, 600);
  const channel = typeof value.channel === 'string' && HEARD_CHANNELS.has(value.channel)
    ? value.channel as StageTrialSpeechHeardChannel
    : undefined;
  if (holder === undefined || fragment === undefined || channel === undefined) return undefined;
  const source = value.recognizedFrom;
  // 半句不得补来源；完整听闻的来源只能是明确给出的现场来源。
  if (source !== undefined) {
    if (channel !== 'heard' || typeof source !== 'string' || source.length === 0 || source.length > 80 || source.trim().length === 0) {
      return undefined;
    }
  }
  return {
    holder,
    fragment,
    channel,
    ...(source === undefined ? {} : { recognizedFrom: source as string }),
  };
}

function parseUtterance(raw: unknown, rel: StageTrialSpeechRelation, allowUtteranceRef = false): StageTrialSpeechUtterance | undefined {
  const value = object(raw);
  if (value === undefined) return undefined;
  // 项号只允许出现在新形主项的最外层或附加项的自身；旧形发言和附加项内层 utterance 不得夹带项号。
  if (!allowUtteranceRef && Object.hasOwn(value, 'utteranceRef')) return undefined;
  const speaker = text(value.speaker, 80);
  const spoken = text(value.text, 600);
  if (speaker === undefined || spoken === undefined) return undefined;
  if (!Array.isArray(value.heard) || value.heard.length > 8) return undefined;
  const heard: StageTrialSpeechHeard[] = [];
  for (const item of value.heard) {
    const parsed = parseHeard(item);
    if (parsed === undefined) return undefined;
    // 直接听闻只能是本句实际说出的连续片段，不能从旧话或未说尾句补来。
    if (!spoken.includes(parsed.fragment)) return undefined;
    // 有认源时必须是实际说者；匿名半句在 parseHeard 已禁止带来源。
    if (parsed.recognizedFrom !== undefined && parsed.recognizedFrom !== speaker) return undefined;
    heard.push(parsed);
  }
  if (typeof value.heardState !== 'string' || !HEARD_STATES.has(value.heardState)) return undefined;
  const heardState = value.heardState as StageTrialSpeechHeardState;
  if (rel === 'speech_only') {
    if (heard.length !== 0 || heardState !== 'not_retained') return undefined;
  } else {
    if (heardState === 'not_retained') return undefined;
    if ((heardState === 'complete' || heardState === 'partial') && heard.length === 0) return undefined;
    if ((heardState === 'none' || heardState === 'undecided') && heard.length !== 0) return undefined;
  }
  return { speaker, text: spoken, heard, heardState };
}

function parseRefedUtterance(raw: unknown, rel: StageTrialSpeechRelation): StageTrialSpeechUtterance | undefined {
  const value = object(raw);
  if (value === undefined) return undefined;
  const utteranceRef = text(value.utteranceRef, 200);
  if (utteranceRef === undefined) return undefined;
  const parsed = parseUtterance(value, rel, true);
  if (parsed === undefined) return undefined;
  return { utteranceRef, speaker: parsed.speaker, text: parsed.text, heard: parsed.heard, heardState: parsed.heardState };
}

function parseEntryItem(raw: unknown): StageTrialSpeechItem | undefined {
  const value = object(raw);
  if (value === undefined) return undefined;
  if (Object.keys(value).some(key => key !== 'utteranceRef' && key !== 'speaker' && key !== 'relation' && key !== 'utterance')) return undefined;
  const utteranceRef = text(value.utteranceRef, 200);
  const speaker = text(value.speaker, 80);
  const rel = relation(value.relation);
  if (utteranceRef === undefined || speaker === undefined || rel === undefined) return undefined;
  if (rel === 'keep' || rel === 'speech_only') {
    if (!Object.hasOwn(value, 'utterance')) return undefined;
    const utterance = parseUtterance(value.utterance, rel);
    if (utterance === undefined || utterance.speaker !== speaker) return undefined;
    return { utteranceRef, speaker, relation: rel, utterance };
  }
  if (Object.hasOwn(value, 'utterance')) return undefined;
  return { utteranceRef, speaker, relation: rel };
}

function canonicalRelation(items: readonly { readonly relation: StageTrialSpeechRelation }[]): StageTrialSpeechRelation | undefined {
  if (items.length === 0) return undefined;
  if (items.some(item => item.relation === 'keep')) return 'keep';
  if (items.some(item => item.relation === 'speech_only')) return 'speech_only';
  if (items.some(item => item.relation === 'undecided')) return 'undecided';
  return 'not_kept';
}

function parseEntry(raw: unknown): StageTrialSpeechEntry | undefined {
  const value = object(raw);
  if (value === undefined) return undefined;
  const rel = relation(value.relation);
  if (rel === undefined) return undefined;
  if (!Array.isArray(value.utterances) || value.utterances.length > 8) return undefined;
  const extended = Object.hasOwn(value, 'groupRef') || Object.hasOwn(value, 'beat')
    || Object.hasOwn(value, 'defaultRelation') || Object.hasOwn(value, 'items');
  if (!extended) {
    const utterances: StageTrialSpeechUtterance[] = [];
    for (const item of value.utterances) {
      const parsed = parseUtterance(item, rel);
      if (parsed === undefined) return undefined;
      utterances.push(parsed);
    }
    if (rel === 'keep' || rel === 'speech_only') {
      if (utterances.length === 0) return undefined;
    } else if (utterances.length !== 0) {
      return undefined;
    }
    return { relation: rel, utterances };
  }
  const groupRef = text(value.groupRef, 200);
  const beat = value.beat;
  const defaultRelation = relation(value.defaultRelation);
  if (groupRef === undefined || typeof beat !== 'number' || !Number.isSafeInteger(beat) || beat < 1
    || defaultRelation === undefined || !Array.isArray(value.items) || value.items.length > 8) return undefined;
  if (value.utterances.length + value.items.length > 8) return undefined;
  const utterances: StageTrialSpeechUtterance[] = [];
  for (const item of value.utterances) {
    const parsed = parseRefedUtterance(item, rel);
    if (parsed === undefined) return undefined;
    utterances.push(parsed);
  }
  if (rel === 'keep' || rel === 'speech_only') {
    if (utterances.length === 0) return undefined;
  } else if (utterances.length !== 0) {
    return undefined;
  }
  const items: StageTrialSpeechItem[] = [];
  for (const rawItem of value.items) {
    const parsed = parseEntryItem(rawItem);
    if (parsed === undefined) return undefined;
    items.push(parsed);
  }
  const refs = new Set<string>();
  const speakers = new Set<string>();
  for (const utterance of utterances) {
    const ref = utterance.utteranceRef as string;
    if (refs.has(ref) || speakers.has(utterance.speaker)) return undefined;
    refs.add(ref);
    speakers.add(utterance.speaker);
  }
  for (const item of items) {
    if (refs.has(item.utteranceRef) || speakers.has(item.speaker)) return undefined;
    refs.add(item.utteranceRef);
    speakers.add(item.speaker);
  }
  const all = [
    ...utterances.map(utterance => ({ relation: rel, speaker: utterance.speaker })),
    ...items.map(item => ({ relation: item.relation, speaker: item.speaker })),
  ];
  if (all.length === 0 || canonicalRelation(all) !== rel) return undefined;
  if (rel === 'keep' || rel === 'speech_only') {
    if (items.some(item => item.relation === rel)) return undefined;
  }
  return { relation: rel, utterances, groupRef, beat, defaultRelation, items };
}

function parseEntries(raw: unknown): readonly StageTrialSpeechEntry[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 8) return undefined;
  const entries: StageTrialSpeechEntry[] = [];
  const groupRefs = new Set<string>();
  const utteranceRefs = new Set<string>();
  for (const item of raw) {
    const parsed = parseEntry(item);
    if (parsed === undefined) return undefined;
    if (parsed.groupRef !== undefined) {
      if (groupRefs.has(parsed.groupRef)) return undefined;
      groupRefs.add(parsed.groupRef);
    }
    for (const utterance of parsed.utterances) {
      if (utterance.utteranceRef === undefined) continue;
      if (utteranceRefs.has(utterance.utteranceRef)) return undefined;
      utteranceRefs.add(utterance.utteranceRef);
    }
    for (const entryItem of parsed.items ?? []) {
      if (utteranceRefs.has(entryItem.utteranceRef)) return undefined;
      utteranceRefs.add(entryItem.utteranceRef);
    }
    entries.push(parsed);
  }
  return entries;
}

export function parseStageTrialSpeechDraft(raw: unknown): StageTrialSpeechDraft | undefined {
  const value = object(raw);
  if (value === undefined || value.version !== 1) return undefined;
  const entries = parseEntries(value.entries);
  return entries === undefined ? undefined : { version: 1, entries };
}

export function parseStageTrialSpeechVersionRecord(raw: unknown): StageTrialSpeechVersionRecord | undefined {
  const value = object(raw);
  if (value === undefined || value.version !== 1) return undefined;
  const versionId = text(value.versionId, 4096);
  const entries = parseEntries(value.entries);
  if (versionId === undefined || entries === undefined) return undefined;
  return { version: 1, versionId, entries };
}

function invalidRead(versionId: string): StageTrialSpeechRead {
  return { versionId, status: 'missing', partial: false, entries: [], reason: 'invalid_metadata' };
}

function missingRead(versionId: string): StageTrialSpeechRead {
  return { versionId, status: 'missing', partial: false, entries: [], reason: 'not_recorded' };
}

function isReviewFinding(value: unknown): boolean {
  const finding = object(value);
  return finding !== undefined
    && (finding.severity === 'blocking' || finding.severity === 'advisory')
    && typeof finding.quote === 'string' && finding.quote.trim().length > 0
    && typeof finding.note === 'string' && finding.note.trim().length > 0;
}

function entrySpeechDecisions(entry: StageTrialSpeechEntry): readonly {
  readonly relation: StageTrialSpeechRelation;
  readonly utterance?: StageTrialSpeechUtterance;
}[] {
  if (entry.items !== undefined) {
    return [
      ...entry.utterances.map(utterance => ({ relation: entry.relation, utterance })),
      ...entry.items.map(item => item.utterance === undefined
        ? { relation: item.relation }
        : { relation: item.relation, utterance: item.utterance }),
    ];
  }
  if (entry.utterances.length > 0) {
    return entry.utterances.map(utterance => ({ relation: entry.relation, utterance }));
  }
  return [{ relation: entry.relation }];
}

/** 只给本人看的一句实说；不带项号、来源身份或别人的听闻。 */
export interface StageTrialActorSaid {
  readonly text: string;
}

/** 只给本人看的实际听闻；认出来源时才带 recognizedFrom，半句仍保留半句频道。 */
export interface StageTrialActorHeard {
  readonly channel: StageTrialSpeechHeardChannel;
  readonly fragment: string;
  readonly recognizedFrom?: string;
}

/** 从一份已复核的版本说听中展开某个人的本人实说和实听。 */
export interface StageTrialActorSpeechMaterial {
  readonly said: readonly StageTrialActorSaid[];
  readonly heard: readonly StageTrialActorHeard[];
}

/**
 * 按人展开主项与 items，保留重复发生，不按文字合并，不补后台 speaker。
 * 只有最终 keep / speech_only 的本人发言，和最终 keep 的本人 heard 进入材料。
 */
export function stageTrialActorSpeechMaterial(
  read: StageTrialSpeechRead,
  actor: string,
): StageTrialActorSpeechMaterial {
  const said: StageTrialActorSaid[] = [];
  const heard: StageTrialActorHeard[] = [];
  for (const entry of read.entries) {
    for (const decision of entrySpeechDecisions(entry)) {
      if (decision.utterance === undefined) continue;
      if (decision.relation !== 'keep' && decision.relation !== 'speech_only') continue;
      const utterance = decision.utterance;
      if (utterance.speaker === actor) said.push({ text: utterance.text });
      if (decision.relation !== 'keep') continue;
      for (const item of utterance.heard) {
        if (item.holder !== actor) continue;
        heard.push({
          channel: item.channel,
          fragment: item.fragment,
          ...(item.recognizedFrom === undefined ? {} : { recognizedFrom: item.recognizedFrom }),
        });
      }
    }
  }
  return { said, heard };
}

/**
 * 041 按人提取的边界核对：同一条发言的 heard 里，同一个 holder 只能出现一次。
 * 只按单条 utterance 计数，不做全文去重，也不改旧解析/转送入口。
 */
export function stageTrialActorSpeechHasDuplicateHolder(
  read: StageTrialSpeechRead,
  actor: string,
): boolean {
  for (const entry of read.entries) {
    for (const decision of entrySpeechDecisions(entry)) {
      if (decision.utterance === undefined || decision.relation !== 'keep') continue;
      let count = 0;
      for (const item of decision.utterance.heard) {
        if (item.holder === actor) count += 1;
        if (count > 1) return true;
      }
    }
  }
  return false;
}

function isStageSourceFor(
  source: NonNullable<WorkRecord['previews'][number]['trialSource']>,
  continuation: WorkRecord['continuation'],
): boolean {
  return source.sourceContinuationId === continuation.continuationId
    && source.projectId === continuation.projectId
    && source.projectDir === continuation.projectDir
    && source.branchId === continuation.branchId
    && source.predecessor.chapterId === continuation.predecessor.chapterId
    && source.predecessor.revisionId === continuation.predecessor.revisionId
    && source.predecessor.order === continuation.predecessor.order;
}

/**
 * 只从持久化工作记录读取精确版本，不读内存、当前全局 handoff 或“最新”文件。
 * 必须重核任务、作品/支线/前章、目标卡、同任务唯一冻结稿/审核、正文实际哈希、
 * 审核通过与待核/版本记录一致。异常一律不交出正记录。
 */
export function readStageTrialSpeechFromWork(work: WorkRecord, versionId: string): StageTrialSpeechRead {
  const record = object(work);
  const continuation = record === undefined ? undefined : object(record.continuation);
  if (record === undefined || continuation === undefined) return invalidRead(versionId);
  const previews = Array.isArray(record.previews)
    ? record.previews.filter((item): item is WorkRecord['previews'][number] => object(item) !== undefined)
    : [];
  const matching: { readonly preview: WorkRecord['previews'][number]; readonly source: NonNullable<WorkRecord['previews'][number]['trialSource']> }[] = [];
  const previewIdCounts = new Map<string, number>();
  for (const preview of previews) {
    if (typeof preview.previewId === 'string') {
      previewIdCounts.set(preview.previewId, (previewIdCounts.get(preview.previewId) ?? 0) + 1);
    }
  }
  for (const preview of previews) {
    if (preview.trialSource === undefined) {
      if (preview.stageSpeech !== undefined) {
        const claimed = object(preview.stageSpeech)?.versionId;
        if (claimed === versionId) return invalidRead(versionId);
      }
      continue;
    }
    const source = parseStageTrialPreviewSource(preview.trialSource);
    if (source === undefined) {
      if (preview.stageSpeech !== undefined && object(preview.stageSpeech)?.versionId === versionId) {
        return invalidRead(versionId);
      }
      continue;
    }
    if (source.versionId !== versionId) continue;
    matching.push({ preview, source });
  }
  if (matching.length === 0) return missingRead(versionId);

  const target = matching[0] as { preview: WorkRecord['previews'][number]; source: NonNullable<WorkRecord['previews'][number]['trialSource']> };
  const source = target.source;
  const currentContinuation = continuation as unknown as WorkRecord['continuation'];
  for (const item of matching) {
    if (item.preview.previewId !== item.source.previewId
      || item.preview.draftId !== item.source.draftId
      || item.preview.draftTextSha256 !== item.source.draftTextSha256
      || item.preview.reviewId !== item.source.reviewId
      || item.preview.plan !== undefined
      || previewIdCounts.get(item.preview.previewId) !== 1
      || !isStageSourceFor(item.source, currentContinuation)) {
      return invalidRead(versionId);
    }
  }

  const drafts = (Array.isArray(record.drafts)
    ? record.drafts.filter((item): item is WorkRecord['drafts'][number] => object(item) !== undefined)
    : []).filter(draft => draft.draftId === source.draftId);
  const reviews = (Array.isArray(record.reviews)
    ? record.reviews.filter((item): item is WorkRecord['reviews'][number] => object(item) !== undefined)
    : []).filter(review => review.reviewId === source.reviewId);
  if (drafts.length !== 1 || reviews.length !== 1) return invalidRead(versionId);
  const draft = drafts[0] as WorkRecord['drafts'][number];
  const review = reviews[0] as WorkRecord['reviews'][number];
  if (typeof draft.text !== 'string' || draft.continuationId !== currentContinuation.continuationId
    || draft.textSha256 !== source.draftTextSha256 || sha256Text(draft.text) !== source.draftTextSha256
    || review.draftId !== source.draftId || review.draftTextSha256 !== source.draftTextSha256
    || review.verdict !== 'pass' || !Array.isArray(review.findings)
    || !review.findings.every(isReviewFinding)
    || review.findings.some(finding => finding.severity === 'blocking')) {
    return invalidRead(versionId);
  }

  let pending: StageTrialSpeechDraft | undefined;
  if (draft.stageSpeechPending !== undefined) {
    pending = parseStageTrialSpeechDraft(draft.stageSpeechPending);
    if (pending === undefined) return invalidRead(versionId);
  }
  let selected: readonly StageTrialSpeechEntry[] | undefined;
  for (const item of matching) {
    if (item.preview.stageSpeech === undefined) continue;
    const record = parseStageTrialSpeechVersionRecord(item.preview.stageSpeech);
    if (record === undefined || record.versionId !== versionId) return invalidRead(versionId);
    if (pending === undefined || JSON.stringify(pending.entries) !== JSON.stringify(record.entries)) {
      return invalidRead(versionId);
    }
    if (selected !== undefined && JSON.stringify(selected) !== JSON.stringify(record.entries)) {
      return invalidRead(versionId);
    }
    selected = record.entries;
  }
  if (selected === undefined) return missingRead(versionId);
  const decisions = selected.flatMap(entrySpeechDecisions);
  const positive = decisions.filter(decision => (decision.relation === 'keep' || decision.relation === 'speech_only')
    && decision.utterance !== undefined);
  if (positive.length > 0) {
    const partial = decisions.some(decision => decision.relation === 'not_kept' || decision.relation === 'undecided')
      || positive.some(decision => decision.relation === 'speech_only'
        || decision.utterance?.heardState !== 'complete');
    return { versionId, status: 'recorded', partial, entries: selected };
  }
  if (decisions.some(decision => decision.relation === 'undecided')) {
    return { versionId, status: 'undecided', partial: false, entries: selected };
  }
  return { versionId, status: 'cancelled', partial: false, entries: selected };
}
