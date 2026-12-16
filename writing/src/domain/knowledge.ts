/**
 * 人物所知：谁在什么时候、以什么方式知道了什么，以及他信不信、现在记不记得。
 *
 * 和故事事实分开：
 * - `witnessed` 亲见、`heard` 亲耳听见、`told` 被告知、`guessed` 猜到、`misbelieved` 误信；
 * - `belief` 表示他现在信不信，`memory` 表示他现在记不记得；
 * - 三者都独立，正文没交代就保持 `unknown`，不从故事事实推断人物一定知道。
 *
 * 本模块是纯函数层；所有记录都必须带已采用正文的章节、版本和原句依据。
 */

import type { StoryBasis } from './story-records.js';

/** 获知方式；不能把猜中、误信或旁听半句记成亲历。 */
export type KnowledgeAcquisition = 'witnessed' | 'heard' | 'told' | 'guessed' | 'misbelieved' | 'unknown';

/** 人物现在信不信。 */
export type KnowledgeBelief = 'believes' | 'doubts' | 'rejects' | 'unknown';

/** 人物现在记不记得；正文没交代就留在 unknown。 */
export type KnowledgeMemory = 'remembers' | 'forgot' | 'uncertain' | 'unknown';

const ACQUISITIONS: readonly KnowledgeAcquisition[] = ['witnessed', 'heard', 'told', 'guessed', 'misbelieved', 'unknown'];
const BELIEFS: readonly KnowledgeBelief[] = ['believes', 'doubts', 'rejects', 'unknown'];
const MEMORIES: readonly KnowledgeMemory[] = ['remembers', 'forgot', 'uncertain', 'unknown'];
const REVISION_ID = /^sha256:[0-9a-f]{64}$/u;

/** 一条人物所知候选；采用时才写入正式索引。 */
export interface KnowledgeChangeProposal {
  /** 更新已有事件时传事件 recordId；新记录省略。 */
  readonly recordId?: string;
  /** 更新同一认知时传 knowledgeId；新记录省略。 */
  readonly knowledgeId?: string;
  /** 谁所知。新记录必填；更新时可省略，但给了必须一致。 */
  readonly holder?: string;
  /** 他知道了/相信了什么。新记录必填。 */
  readonly content?: string;
  /** 怎么知道的。新记录必填；更新时可省略。 */
  readonly acquisition?: KnowledgeAcquisition;
  /** 现在信不信；省略时沿用更新前的值，新记录默认 unknown。 */
  readonly belief?: KnowledgeBelief;
  /** 现在记不记得；省略时沿用更新前的值，新记录默认 unknown。 */
  readonly memory?: KnowledgeMemory;
  /**
   * 角色实际感知到的那一小段，供按人物查询使用。
   * 原句若同时写了别人的私念，不要整句放进这里。
   */
  readonly perceivedText?: string;
  /** 谁说的/谁告诉他的，可选。 */
  readonly source?: string;
  /** 查询用的话题、物件或人名；可选。 */
  readonly topics?: readonly string[];
  /** 必须原样出现在被采用正文里的原句。 */
  readonly basisQuote: string;
}

/** 一条正式人物所知事件；更新也是追加，不覆盖旧事件。 */
export interface KnowledgeEvent {
  readonly recordId: string;
  readonly kind: 'knowledge';
  readonly knowledgeId: string;
  /** 记录所属支线；旧索引迁移的记录可能没有。 */
  readonly branchId?: string;
  readonly holder: string;
  readonly content: string;
  readonly acquisition: KnowledgeAcquisition;
  readonly belief: KnowledgeBelief;
  readonly memory: KnowledgeMemory;
  readonly perceivedText?: string;
  readonly source?: string;
  /** 可选：本条记忆限制关联到哪一条旧任务显式发言；三项一起才形成可核对身份。 */
  readonly speechId?: string;
  /** 可选：发言事件 ID（与 speechId 一起定位，不能只靠 S01）。 */
  readonly speechEventId?: string;
  /** 可选：来源旧任务 ID（与作品、支线一起定位，不能把不同任务同名 S01 合并）。 */
  readonly speechContinuationId?: string;
  readonly topics: readonly string[];
  readonly basis: StoryBasis;
  readonly previousRecordId?: string;
}

/** 同一认知的当前投影和历史。 */
export interface KnowledgeState {
  readonly knowledgeId: string;
  readonly holder: string;
  readonly content: string;
  readonly acquisition: KnowledgeAcquisition;
  readonly belief: KnowledgeBelief;
  readonly memory: KnowledgeMemory;
  readonly perceivedText?: string;
  readonly source?: string;
  readonly topics: readonly string[];
  readonly events: readonly KnowledgeEvent[];
  /** 最初获知的那条事件；后续信念/记忆更新不能替代它的依据。 */
  readonly acquired: KnowledgeEvent;
  readonly latest: {
    readonly recordId: string;
    readonly basis: StoryBasis;
  };
}

export interface AppliedKnowledgeChanges {
  readonly ok: true;
  readonly records: readonly KnowledgeEvent[];
  readonly events: readonly KnowledgeEvent[];
  readonly touchedKnowledgeIds: readonly string[];
}

export interface KnowledgeChangeFailure {
  readonly ok: false;
  readonly code: string;
  readonly message: string;
}

export type ApplyKnowledgeChangesResult = AppliedKnowledgeChanges | KnowledgeChangeFailure;

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function nonEmpty(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed;
}

function stableId(value: unknown, max: number): string | undefined {
  const text = nonEmpty(value);
  return text !== undefined && text.length <= max && !/[\s\u0000-\u001F]/u.test(text) ? text : undefined;
}

/** 只读核对用：限制记录是否带了指向旧任务本人发言的关联。 */
export function speechBindingOf(record: KnowledgeEvent): {
  readonly present: boolean;
  readonly complete: boolean;
  readonly speechId?: string;
  readonly eventId?: string;
  readonly continuationId?: string;
} {
  const present = record.speechId !== undefined || record.speechEventId !== undefined || record.speechContinuationId !== undefined;
  return {
    present,
    complete: record.speechId !== undefined && record.speechEventId !== undefined && record.speechContinuationId !== undefined,
    ...(record.speechId === undefined ? {} : { speechId: record.speechId }),
    ...(record.speechEventId === undefined ? {} : { eventId: record.speechEventId }),
    ...(record.speechContinuationId === undefined ? {} : { continuationId: record.speechContinuationId }),
  };
}

function isAcquisition(value: unknown): value is KnowledgeAcquisition {
  return typeof value === 'string' && (ACQUISITIONS as readonly string[]).includes(value);
}

function isBelief(value: unknown): value is KnowledgeBelief {
  return typeof value === 'string' && (BELIEFS as readonly string[]).includes(value);
}

function isMemory(value: unknown): value is KnowledgeMemory {
  return typeof value === 'string' && (MEMORIES as readonly string[]).includes(value);
}

function isRevisionId(value: unknown): value is string {
  return typeof value === 'string' && REVISION_ID.test(value);
}

function parseBasis(raw: unknown, path: string, errors: string[]): StoryBasis | undefined {
  const basis = asRecord(raw);
  if (basis === undefined) {
    errors.push(`${path} 必须是对象`);
    return undefined;
  }
  const chapterId = basis.chapterId;
  const revisionId = basis.revisionId;
  const quote = basis.quote;
  if (!nonEmpty(chapterId)) errors.push(`${path}.chapterId 必须是非空字符串`);
  if (!isRevisionId(revisionId)) errors.push(`${path}.revisionId 必须是 sha256:<hex>`);
  if (!nonEmpty(quote)) errors.push(`${path}.quote 必须是非空字符串`);
  if (!nonEmpty(chapterId) || !isRevisionId(revisionId) || !nonEmpty(quote)) return undefined;
  return { chapterId: chapterId as string, revisionId, quote: (quote as string).trim() };
}

/** 校验索引里的单条人物所知记录。 */
export function parseKnowledgeRecord(raw: unknown, path = 'knowledgeRecords[]'): { readonly ok: true; readonly record: KnowledgeEvent } | { readonly ok: false; readonly errors: readonly string[] } {
  const errors: string[] = [];
  const record = asRecord(raw);
  if (record === undefined) return { ok: false, errors: [`${path} 必须是对象`] };
  const recordId = nonEmpty(record.recordId);
  const knowledgeId = nonEmpty(record.knowledgeId);
  const branchId = nonEmpty(record.branchId);
  const holder = nonEmpty(record.holder);
  const content = nonEmpty(record.content);
  const acquisition = record.acquisition;
  const belief = record.belief;
  const memory = record.memory;
  const basis = parseBasis(record.basis, `${path}.basis`, errors);
  if (record.kind !== 'knowledge') errors.push(`${path}.kind 必须是 knowledge`);
  if (recordId === undefined) errors.push(`${path}.recordId 必须是非空字符串`);
  if (knowledgeId === undefined) errors.push(`${path}.knowledgeId 必须是非空字符串`);
  if (raw && typeof raw === 'object' && 'branchId' in raw && branchId === undefined) errors.push(`${path}.branchId 必须是非空字符串`);
  if (holder === undefined) errors.push(`${path}.holder 必须是非空字符串`);
  if (content === undefined) errors.push(`${path}.content 必须是非空字符串`);
  if (!isAcquisition(acquisition)) errors.push(`${path}.acquisition 不合法`);
  if (!isBelief(belief)) errors.push(`${path}.belief 不合法`);
  if (!isMemory(memory)) errors.push(`${path}.memory 不合法`);
  if (record.perceivedText !== undefined && nonEmpty(record.perceivedText) === undefined) errors.push(`${path}.perceivedText 必须是非空字符串`);
  if (record.source !== undefined && nonEmpty(record.source) === undefined) errors.push(`${path}.source 必须是非空字符串`);
  const speechId = record.speechId === undefined ? undefined : stableId(record.speechId, 80);
  const speechEventId = record.speechEventId === undefined ? undefined : stableId(record.speechEventId, 80);
  const speechContinuationId = record.speechContinuationId === undefined
    ? undefined
    : typeof record.speechContinuationId === 'string' && /^[A-Za-z0-9_-]{1,80}$/u.test(record.speechContinuationId)
      ? record.speechContinuationId
      : undefined;
  if (record.speechId !== undefined && speechId === undefined) errors.push(`${path}.speechId 必须是不含空白的非空字符串`);
  if (record.speechEventId !== undefined && speechEventId === undefined) errors.push(`${path}.speechEventId 必须是不含空白的非空字符串`);
  if (record.speechContinuationId !== undefined && speechContinuationId === undefined) {
    errors.push(`${path}.speechContinuationId 必须是非空的旧任务 ID`);
  }
  const topics = Array.isArray(record.topics)
    ? record.topics.map(item => nonEmpty(item))
    : [];
  if (record.topics !== undefined && (!Array.isArray(record.topics) || topics.some(item => item === undefined))) {
    errors.push(`${path}.topics 必须是非空字符串数组`);
  }
  const previousRecordId = record.previousRecordId === undefined ? undefined : nonEmpty(record.previousRecordId);
  if (record.previousRecordId !== undefined && previousRecordId === undefined) errors.push(`${path}.previousRecordId 必须是非空字符串`);
  if (errors.length > 0) return { ok: false, errors };
  const perceivedText = nonEmpty(record.perceivedText);
  const source = nonEmpty(record.source);
  return {
    ok: true,
    record: {
      recordId: recordId as string,
      kind: 'knowledge',
      knowledgeId: knowledgeId as string,
      ...(branchId === undefined ? {} : { branchId }),
      holder: holder as string,
      content: content as string,
      acquisition: acquisition as KnowledgeAcquisition,
      belief: belief as KnowledgeBelief,
      memory: memory as KnowledgeMemory,
      ...(perceivedText === undefined ? {} : { perceivedText }),
      ...(source === undefined ? {} : { source }),
      ...(speechId === undefined ? {} : { speechId }),
      ...(speechEventId === undefined ? {} : { speechEventId }),
      ...(speechContinuationId === undefined ? {} : { speechContinuationId }),
      topics: (topics as string[]).filter((item): item is string => item !== undefined),
      basis: basis as StoryBasis,
      ...(previousRecordId === undefined ? {} : { previousRecordId }),
    },
  };
}

/** 校验全部人物所知记录，并拒绝重复 recordId。 */
export function parseKnowledgeRecords(raw: unknown): { readonly ok: true; readonly records: readonly KnowledgeEvent[] } | { readonly ok: false; readonly errors: readonly string[] } {
  if (raw === undefined) return { ok: true, records: [] };
  if (!Array.isArray(raw)) return { ok: false, errors: ['knowledgeRecords 必须是数组'] };
  const errors: string[] = [];
  const records: KnowledgeEvent[] = [];
  const ids = new Set<string>();
  raw.forEach((item, index) => {
    const parsed = parseKnowledgeRecord(item, `knowledgeRecords[${String(index)}]`);
    if (!parsed.ok) {
      errors.push(...parsed.errors);
      return;
    }
    if (ids.has(parsed.record.recordId)) errors.push(`knowledgeRecords[${String(index)}].recordId 重复：${parsed.record.recordId}`);
    ids.add(parsed.record.recordId);
    records.push(parsed.record);
  });
  return errors.length === 0 ? { ok: true, records } : { ok: false, errors };
}

/** 取索引里的人物所知；旧索引没有该字段时为空。 */
export function knowledgeRecordsOf(index: { readonly knowledgeRecords?: readonly KnowledgeEvent[] }): readonly KnowledgeEvent[] {
  return index.knowledgeRecords ?? [];
}

/** 按 knowledgeId 汇总当前认知；每次更新都留在 events 里。 */
export function projectKnowledge(records: readonly KnowledgeEvent[]): readonly KnowledgeState[] {
  const grouped = new Map<string, KnowledgeEvent[]>();
  for (const record of records) {
    const list = grouped.get(record.knowledgeId);
    if (list === undefined) grouped.set(record.knowledgeId, [record]);
    else list.push(record);
  }
  const states: KnowledgeState[] = [];
  for (const [knowledgeId, events] of grouped) {
    const acquired = events[0];
    const latest = events.at(-1);
    if (acquired === undefined || latest === undefined) continue;
    states.push({
      knowledgeId,
      holder: latest.holder,
      content: latest.content,
      acquisition: latest.acquisition,
      belief: latest.belief,
      memory: latest.memory,
      ...(latest.perceivedText === undefined ? {} : { perceivedText: latest.perceivedText }),
      ...(latest.source === undefined ? {} : { source: latest.source }),
      topics: latest.topics,
      events,
      acquired,
      latest: { recordId: latest.recordId, basis: latest.basis },
    });
  }
  return states;
}

function normalizeTopics(topics: readonly string[] | undefined): readonly string[] {
  if (topics === undefined) return [];
  const result: string[] = [];
  for (const topic of topics) {
    const trimmed = topic.trim();
    if (trimmed.length > 0 && !result.includes(trimmed)) result.push(trimmed);
  }
  return result;
}

/**
 * 把一批人物所知候选追加到正式记录后面。
 * - 新记录必须说清谁、知道了什么、怎么知道；信不信和记不记得可留 unknown。
 * - 更新已有认知时用 recordId 或 knowledgeId 接同一条 knowledgeId，追加事件，不覆盖历史。
 * - 所有候选都必须有正文原句依据。
 */
export function applyKnowledgeChanges(
  baseRecords: readonly KnowledgeEvent[],
  proposals: readonly KnowledgeChangeProposal[],
  basis: StoryBasis,
  branchId: string,
  nextRecordId: () => string,
): ApplyKnowledgeChangesResult {
  const records: KnowledgeEvent[] = baseRecords.slice();
  const events: KnowledgeEvent[] = [];
  const touchedKnowledgeIds: string[] = [];
  const seenIds = new Set(records.map(record => record.recordId));
  const add = (record: KnowledgeEvent): KnowledgeChangeFailure | undefined => {
    if (seenIds.has(record.recordId)) return { ok: false, code: 'invalid_knowledge_change', message: `人物所知 id 重复：${record.recordId}` };
    seenIds.add(record.recordId);
    records.push(record);
    events.push(record);
  };

  for (const rawChange of proposals) {
    const quote = typeof rawChange.basisQuote === 'string' ? rawChange.basisQuote.trim() : '';
    if (quote.length === 0) return { ok: false, code: 'state_basis_missing', message: '人物所知必须给出正文依据原句' };
    const perceived = nonEmpty(rawChange.perceivedText);
    if (perceived !== undefined && !quote.includes(perceived)) {
      return { ok: false, code: 'invalid_knowledge_change', message: 'perceivedText 必须原样出现在依据原句里；不能把写手摘要当成角色感知片段' };
    }
    const change: KnowledgeChangeProposal = { ...rawChange };
    const reference = nonEmpty(change.recordId) ?? nonEmpty(change.knowledgeId);
    let current: KnowledgeState | undefined;
    if (reference !== undefined) {
      // 只在同支线（或旧记录没有 branchId）里找要更新的认知，避免把旁支人物的所知接到本支线。
      const scoped = records.filter(record => record.branchId === undefined || record.branchId === branchId);
      current = projectKnowledge(scoped).find(state =>
        state.knowledgeId === reference || state.events.some(event => event.recordId === reference));
      if (current === undefined) return { ok: false, code: 'knowledge_record_not_found', message: `找不到要更新的人物所知：${reference}` };
    }

    const requestedHolder = nonEmpty(change.holder);
    const requestedContent = nonEmpty(change.content);
    const acquisition = change.acquisition;
    if (acquisition !== undefined && !isAcquisition(acquisition)) {
      return { ok: false, code: 'invalid_knowledge_change', message: 'acquisition 不合法' };
    }
    if (change.belief !== undefined && !isBelief(change.belief)) {
      return { ok: false, code: 'invalid_knowledge_change', message: 'belief 不合法' };
    }
    if (change.memory !== undefined && !isMemory(change.memory)) {
      return { ok: false, code: 'invalid_knowledge_change', message: 'memory 不合法' };
    }

    if (current === undefined) {
      if (requestedHolder === undefined || requestedContent === undefined || acquisition === undefined) {
        return { ok: false, code: 'invalid_knowledge_change', message: '新的人物所知必须给出 holder、content 和 acquisition' };
      }
      const perceivedText = nonEmpty(change.perceivedText);
      const source = nonEmpty(change.source);
      const recordId = nextRecordId();
      const record: KnowledgeEvent = {
        recordId,
        kind: 'knowledge',
        knowledgeId: recordId,
        branchId,
        holder: requestedHolder,
        content: requestedContent,
        acquisition,
        belief: change.belief ?? 'unknown',
        memory: change.memory ?? 'unknown',
        ...(perceivedText === undefined ? {} : { perceivedText }),
        ...(source === undefined ? {} : { source }),
        topics: normalizeTopics(change.topics),
        basis: { chapterId: basis.chapterId, revisionId: basis.revisionId, quote },
      };
      const added = add(record);
      if (added !== undefined) return added;
      if (!touchedKnowledgeIds.includes(record.knowledgeId)) touchedKnowledgeIds.push(record.knowledgeId);
      continue;
    }

    if (requestedHolder !== undefined && requestedHolder !== current.holder) {
      return { ok: false, code: 'knowledge_identity_mismatch', message: `人物所知的 holder 是“${current.holder}”，与候选“${requestedHolder}”不一致` };
    }
    if (acquisition !== undefined && acquisition !== current.acquisition) {
      return { ok: false, code: 'knowledge_identity_mismatch', message: '获知方式与已有认知不一致；如果确实是另一条获知，另行新增记录' };
    }
    if (requestedContent !== undefined && requestedContent !== current.content) {
      return { ok: false, code: 'knowledge_identity_mismatch', message: '更新信念/记忆不能改写原先知道的内容；如果确实是另一条认知，新增记录而不是替换最初依据' };
    }
    const content = current.content;
    const perceivedText = nonEmpty(change.perceivedText) ?? current.perceivedText;
    const source = nonEmpty(change.source) ?? current.source;
    const topics = change.topics === undefined ? current.topics : normalizeTopics(change.topics);
    const record: KnowledgeEvent = {
      recordId: nextRecordId(),
      kind: 'knowledge',
      knowledgeId: current.knowledgeId,
      branchId,
      holder: current.holder,
      content,
      acquisition: current.acquisition,
      belief: change.belief ?? current.belief,
      memory: change.memory ?? current.memory,
      ...(perceivedText === undefined ? {} : { perceivedText }),
      ...(source === undefined ? {} : { source }),
      topics,
      basis: { chapterId: basis.chapterId, revisionId: basis.revisionId, quote },
      previousRecordId: current.events.at(-1)?.recordId as string,
    };
    const added = add(record);
    if (added !== undefined) return added;
    if (!touchedKnowledgeIds.includes(current.knowledgeId)) touchedKnowledgeIds.push(current.knowledgeId);
  }

  return { ok: true, records, events, touchedKnowledgeIds };
}
