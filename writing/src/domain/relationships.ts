/**
 * 关系变化：单方向记录谁对谁的态度/做法变了、被哪件事改变、目标人物是否知道这一次变化。
 *
 * 三个边界：
 * - 一条记录只写一个方向；不因为甲帮了乙，就替双方各改一条。
 * - `knownByTarget` 只表示目标人物是否知道“对方对自己的这一次态度变化”，
 *   不表示他知道原因、全部想法或以后都一直知道。
 * - 获知是事件，追加在同一个 relationshipId 上；不改最初的态度变化。
 */

import type { StoryBasis } from './story-records.js';

/** 关系维度；只记方向与变化，不用共同好感度或数值分。 */
export type RelationshipAspect = 'trust' | 'respect' | 'affection' | 'fear' | 'resentment' | 'obligation' | 'other';

/** 目标人物是否知道这一次关系变化。 */
export type RelationshipTargetKnowledge = 'yes' | 'no' | 'unknown';

const ASPECTS: readonly RelationshipAspect[] = ['trust', 'respect', 'affection', 'fear', 'resentment', 'obligation', 'other'];
const TARGET_KNOWLEDGE: readonly RelationshipTargetKnowledge[] = ['yes', 'no', 'unknown'];
const REVISION_ID = /^sha256:[0-9a-f]{64}$/u;

/** 一条关系变化候选；正式采用时才写入。 */
export interface RelationshipChangeProposal {
  /** 更新同一条关系时传事件 recordId；新记录省略。 */
  readonly recordId?: string;
  /** 更新同一条关系时传 relationshipId；新记录省略。 */
  readonly relationshipId?: string;
  /** 谁的态度/做法变了；新记录必填，更新时若给必须一致。 */
  readonly holder?: string;
  /** 对谁；新记录必填，更新时若给必须一致。 */
  readonly target?: string;
  /** 关系维度；新记录必填，更新时若给必须一致。 */
  readonly aspect?: RelationshipAspect;
  /** 这次变化是什么，如“开始信任”；新记录必填。 */
  readonly change?: string;
  /** 被哪件事改变；新记录必填。 */
  readonly cause?: string;
  /** 引起变化的事件所在章，可选。 */
  readonly causeChapterId?: string;
  /** 目标人物是否知道这一次变化；新记录省略时是 unknown。 */
  readonly knownByTarget?: RelationshipTargetKnowledge;
  /** 目标人物实际知道的那一部分；knownByTarget=yes 时必填。 */
  readonly targetKnown?: string;
  /** 目标人物实际听见/看见的安全片段，必须原样出现在依据句里；可选。 */
  readonly targetPerception?: string;
  /** 必须原样出现在被采用正文里的原句。 */
  readonly basisQuote: string;
}

/** 一条正式关系事件；更新也追加，不覆盖旧事件。 */
export interface RelationshipEvent {
  readonly recordId: string;
  readonly kind: 'relationship';
  readonly relationshipId: string;
  readonly branchId?: string;
  readonly holder: string;
  readonly target: string;
  readonly aspect: RelationshipAspect;
  readonly change: string;
  readonly cause: string;
  readonly causeChapterId?: string;
  readonly knownByTarget: RelationshipTargetKnowledge;
  readonly targetKnown?: string;
  readonly targetPerception?: string;
  readonly basis: StoryBasis;
  readonly previousRecordId?: string;
}

/** 同一条关系的当前投影和历史。 */
export interface RelationshipState {
  readonly relationshipId: string;
  readonly holder: string;
  readonly target: string;
  readonly aspect: RelationshipAspect;
  readonly change: string;
  readonly cause: string;
  readonly causeChapterId?: string;
  readonly knownByTarget: RelationshipTargetKnowledge;
  readonly targetKnown?: string;
  readonly targetPerception?: string;
  readonly events: readonly RelationshipEvent[];
  /** 最初那条态度变化事件；后来的获知事件不能替代它的依据。 */
  readonly changeEvent: RelationshipEvent;
  readonly latest: {
    readonly recordId: string;
    readonly basis: StoryBasis;
  };
}

export interface AppliedRelationshipChanges {
  readonly ok: true;
  readonly records: readonly RelationshipEvent[];
  readonly events: readonly RelationshipEvent[];
  readonly touchedRelationshipIds: readonly string[];
}

export interface RelationshipChangeFailure {
  readonly ok: false;
  readonly code: string;
  readonly message: string;
}

export type ApplyRelationshipChangesResult = AppliedRelationshipChanges | RelationshipChangeFailure;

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

function isAspect(value: unknown): value is RelationshipAspect {
  return typeof value === 'string' && (ASPECTS as readonly string[]).includes(value);
}

function isTargetKnowledge(value: unknown): value is RelationshipTargetKnowledge {
  return typeof value === 'string' && (TARGET_KNOWLEDGE as readonly string[]).includes(value);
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
  const chapterId = nonEmpty(basis.chapterId);
  const revisionId = basis.revisionId;
  const quote = nonEmpty(basis.quote);
  if (chapterId === undefined) errors.push(`${path}.chapterId 必须是非空字符串`);
  if (!isRevisionId(revisionId)) errors.push(`${path}.revisionId 必须是 sha256:<hex>`);
  if (quote === undefined) errors.push(`${path}.quote 必须是非空字符串`);
  if (chapterId === undefined || !isRevisionId(revisionId) || quote === undefined) return undefined;
  return { chapterId, revisionId, quote };
}

/** 校验索引里的单条关系记录。 */
export function parseRelationshipRecord(raw: unknown, path = 'relationshipRecords[]'): { readonly ok: true; readonly record: RelationshipEvent } | { readonly ok: false; readonly errors: readonly string[] } {
  const errors: string[] = [];
  const record = asRecord(raw);
  if (record === undefined) return { ok: false, errors: [`${path} 必须是对象`] };
  const recordId = nonEmpty(record.recordId);
  const relationshipId = nonEmpty(record.relationshipId);
  const branchId = nonEmpty(record.branchId);
  const holder = nonEmpty(record.holder);
  const target = nonEmpty(record.target);
  const aspect = record.aspect;
  const change = nonEmpty(record.change);
  const cause = nonEmpty(record.cause);
  const causeChapterId = nonEmpty(record.causeChapterId);
  const knownByTarget = record.knownByTarget;
  const targetKnown = nonEmpty(record.targetKnown);
  const targetPerception = nonEmpty(record.targetPerception);
  const basis = parseBasis(record.basis, `${path}.basis`, errors);
  if (record.kind !== 'relationship') errors.push(`${path}.kind 必须是 relationship`);
  if (recordId === undefined) errors.push(`${path}.recordId 必须是非空字符串`);
  if (relationshipId === undefined) errors.push(`${path}.relationshipId 必须是非空字符串`);
  if (record.branchId !== undefined && branchId === undefined) errors.push(`${path}.branchId 必须是非空字符串`);
  if (holder === undefined) errors.push(`${path}.holder 必须是非空字符串`);
  if (target === undefined) errors.push(`${path}.target 必须是非空字符串`);
  if (!isAspect(aspect)) errors.push(`${path}.aspect 不合法`);
  if (change === undefined) errors.push(`${path}.change 必须是非空字符串`);
  if (cause === undefined) errors.push(`${path}.cause 必须是非空字符串`);
  if (record.causeChapterId !== undefined && causeChapterId === undefined) errors.push(`${path}.causeChapterId 必须是非空字符串`);
  if (!isTargetKnowledge(knownByTarget)) errors.push(`${path}.knownByTarget 不合法`);
  if (knownByTarget === 'yes' && targetKnown === undefined) errors.push(`${path}.targetKnown 在 knownByTarget=yes 时必填`);
  if (record.targetPerception !== undefined && targetPerception === undefined) errors.push(`${path}.targetPerception 必须是非空字符串`);
  const previousRecordId = record.previousRecordId === undefined ? undefined : nonEmpty(record.previousRecordId);
  if (record.previousRecordId !== undefined && previousRecordId === undefined) errors.push(`${path}.previousRecordId 必须是非空字符串`);
  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    record: {
      recordId: recordId as string,
      kind: 'relationship',
      relationshipId: relationshipId as string,
      ...(branchId === undefined ? {} : { branchId }),
      holder: holder as string,
      target: target as string,
      aspect: aspect as RelationshipAspect,
      change: change as string,
      cause: cause as string,
      ...(causeChapterId === undefined ? {} : { causeChapterId }),
      knownByTarget: knownByTarget as RelationshipTargetKnowledge,
      ...(targetKnown === undefined ? {} : { targetKnown }),
      ...(targetPerception === undefined ? {} : { targetPerception }),
      basis: basis as StoryBasis,
      ...(previousRecordId === undefined ? {} : { previousRecordId }),
    },
  };
}

export function parseRelationshipRecords(raw: unknown): { readonly ok: true; readonly records: readonly RelationshipEvent[] } | { readonly ok: false; readonly errors: readonly string[] } {
  if (raw === undefined) return { ok: true, records: [] };
  if (!Array.isArray(raw)) return { ok: false, errors: ['relationshipRecords 必须是数组'] };
  const errors: string[] = [];
  const records: RelationshipEvent[] = [];
  const ids = new Set<string>();
  raw.forEach((item, index) => {
    const parsed = parseRelationshipRecord(item, `relationshipRecords[${String(index)}]`);
    if (!parsed.ok) {
      errors.push(...parsed.errors);
      return;
    }
    if (ids.has(parsed.record.recordId)) errors.push(`relationshipRecords[${String(index)}].recordId 重复：${parsed.record.recordId}`);
    ids.add(parsed.record.recordId);
    records.push(parsed.record);
  });
  return errors.length === 0 ? { ok: true, records } : { ok: false, errors };
}

export function relationshipRecordsOf(index: { readonly relationshipRecords?: readonly RelationshipEvent[] }): readonly RelationshipEvent[] {
  return index.relationshipRecords ?? [];
}

export function projectRelationships(records: readonly RelationshipEvent[]): readonly RelationshipState[] {
  const grouped = new Map<string, RelationshipEvent[]>();
  for (const record of records) {
    const list = grouped.get(record.relationshipId);
    if (list === undefined) grouped.set(record.relationshipId, [record]);
    else list.push(record);
  }
  const states: RelationshipState[] = [];
  for (const [relationshipId, events] of grouped) {
    const changeEvent = events[0];
    const latest = events.at(-1);
    if (changeEvent === undefined || latest === undefined) continue;
    states.push({
      relationshipId,
      holder: changeEvent.holder,
      target: changeEvent.target,
      aspect: changeEvent.aspect,
      change: changeEvent.change,
      cause: changeEvent.cause,
      ...(changeEvent.causeChapterId === undefined ? {} : { causeChapterId: changeEvent.causeChapterId }),
      knownByTarget: latest.knownByTarget,
      ...(latest.targetKnown === undefined ? {} : { targetKnown: latest.targetKnown }),
      ...(latest.targetPerception === undefined ? {} : { targetPerception: latest.targetPerception }),
      events,
      changeEvent,
      latest: { recordId: latest.recordId, basis: latest.basis },
    });
  }
  return states;
}

export function applyRelationshipChanges(
  baseRecords: readonly RelationshipEvent[],
  proposals: readonly RelationshipChangeProposal[],
  basis: StoryBasis,
  branchId: string,
  nextRecordId: () => string,
): ApplyRelationshipChangesResult {
  const records: RelationshipEvent[] = baseRecords.slice();
  const events: RelationshipEvent[] = [];
  const touched: string[] = [];
  const seenIds = new Set(records.map(record => record.recordId));
  const add = (record: RelationshipEvent): RelationshipChangeFailure | undefined => {
    if (seenIds.has(record.recordId)) return { ok: false, code: 'invalid_relationship_change', message: `关系记录 id 重复：${record.recordId}` };
    seenIds.add(record.recordId);
    records.push(record);
    events.push(record);
  };

  for (const rawChange of proposals) {
    const quote = typeof rawChange.basisQuote === 'string' ? rawChange.basisQuote.trim() : '';
    if (quote.length === 0) return { ok: false, code: 'state_basis_missing', message: '关系变化必须给出正文依据原句' };
    const targetPerception = nonEmpty(rawChange.targetPerception);
    if (targetPerception !== undefined && !quote.includes(targetPerception)) {
      return { ok: false, code: 'invalid_relationship_change', message: 'targetPerception 必须原样出现在依据原句里' };
    }
    const reference = nonEmpty(rawChange.recordId) ?? nonEmpty(rawChange.relationshipId);
    let current: RelationshipState | undefined;
    if (reference !== undefined) {
      const scoped = records.filter(record => record.branchId === undefined || record.branchId === branchId);
      current = projectRelationships(scoped).find(state =>
        state.relationshipId === reference || state.events.some(event => event.recordId === reference));
      if (current === undefined) return { ok: false, code: 'relationship_record_not_found', message: `找不到要更新的关系：${reference}` };
    }

    const holder = nonEmpty(rawChange.holder);
    const target = nonEmpty(rawChange.target);
    const aspect = rawChange.aspect;
    const change = nonEmpty(rawChange.change);
    const cause = nonEmpty(rawChange.cause);
    const causeChapterId = nonEmpty(rawChange.causeChapterId);
    if (aspect !== undefined && !isAspect(aspect)) return { ok: false, code: 'invalid_relationship_change', message: 'aspect 不合法' };
    const known = rawChange.knownByTarget;
    if (known !== undefined && !isTargetKnowledge(known)) return { ok: false, code: 'invalid_relationship_change', message: 'knownByTarget 不合法' };
    const targetKnown = nonEmpty(rawChange.targetKnown);

    if (current === undefined) {
      if (holder === undefined || target === undefined || aspect === undefined || change === undefined || cause === undefined) {
        return { ok: false, code: 'invalid_relationship_change', message: '新的关系变化必须给出 holder、target、aspect、change 和 cause' };
      }
      const knowledge = known ?? 'unknown';
      if (knowledge === 'yes' && targetKnown === undefined) {
        return { ok: false, code: 'invalid_relationship_change', message: 'knownByTarget=yes 时必须写 targetKnown，说明目标人物实际知道的那一部分' };
      }
      const recordId = nextRecordId();
      const record: RelationshipEvent = {
        recordId,
        kind: 'relationship',
        relationshipId: recordId,
        branchId,
        holder,
        target,
        aspect,
        change,
        cause,
        ...(causeChapterId === undefined ? {} : { causeChapterId }),
        knownByTarget: knowledge,
        ...(knowledge === 'yes' && targetKnown !== undefined ? { targetKnown } : {}),
        ...(targetPerception === undefined ? {} : { targetPerception }),
        basis: { chapterId: basis.chapterId, revisionId: basis.revisionId, quote },
      };
      const added = add(record);
      if (added !== undefined) return added;
      if (!touched.includes(record.relationshipId)) touched.push(record.relationshipId);
      continue;
    }

    if (holder !== undefined && holder !== current.holder) return { ok: false, code: 'relationship_identity_mismatch', message: `关系方向是 ${current.holder} → ${current.target}，与候选不一致` };
    if (target !== undefined && target !== current.target) return { ok: false, code: 'relationship_identity_mismatch', message: `关系方向是 ${current.holder} → ${current.target}，与候选不一致` };
    if (aspect !== undefined && aspect !== current.aspect) return { ok: false, code: 'relationship_identity_mismatch', message: '关系维度与已有记录不一致' };
    if (change !== undefined && change !== current.change) return { ok: false, code: 'relationship_identity_mismatch', message: '更新获知不能改写最初的态度变化；另记一条变化' };
    if (cause !== undefined && cause !== current.cause) return { ok: false, code: 'relationship_identity_mismatch', message: '更新获知不能改写最初的原因；另记一条变化' };

    const nextKnown = known ?? current.knownByTarget;
    const nextTargetKnown = nextKnown === 'yes' ? (targetKnown ?? current.targetKnown) : undefined;
    if (nextKnown === 'yes' && nextTargetKnown === undefined) {
      return { ok: false, code: 'invalid_relationship_change', message: 'knownByTarget=yes 时必须写 targetKnown，说明目标人物实际知道的那一部分' };
    }
    const record: RelationshipEvent = {
      recordId: nextRecordId(),
      kind: 'relationship',
      relationshipId: current.relationshipId,
      branchId,
      holder: current.holder,
      target: current.target,
      aspect: current.aspect,
      change: current.change,
      cause: current.cause,
      ...(current.causeChapterId === undefined ? {} : { causeChapterId: current.causeChapterId }),
      knownByTarget: nextKnown,
      ...(nextKnown === 'yes' && nextTargetKnown !== undefined ? { targetKnown: nextTargetKnown } : {}),
      ...(targetPerception === undefined ? {} : { targetPerception }),
      basis: { chapterId: basis.chapterId, revisionId: basis.revisionId, quote },
      previousRecordId: current.events.at(-1)?.recordId as string,
    };
    const added = add(record);
    if (added !== undefined) return added;
    if (!touched.includes(current.relationshipId)) touched.push(current.relationshipId);
  }

  return { ok: true, records, events, touchedRelationshipIds: touched };
}
