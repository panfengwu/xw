/**
 * 关系变化：单方向记录谁对谁的态度/做法变了、被哪件事改变、目标人物是否知道这一次变化。
 *
 * 三个边界：
 * - 一条记录只写一个方向；不因为甲帮了乙，就替双方各改一条。
 * - `knownByTarget` 只表示目标人物是否知道“对方对自己的这一次态度变化”，
 *   不表示他知道原因、全部想法或以后都一直知道。
 * - 获知是事件，追加在同一个 relationshipId 上；不改最初的态度变化。
 */
const ASPECTS = ['trust', 'respect', 'affection', 'fear', 'resentment', 'obligation', 'other'];
const TARGET_KNOWLEDGE = ['yes', 'no', 'unknown'];
const REVISION_ID = /^sha256:[0-9a-f]{64}$/u;
function asRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? value
        : undefined;
}
function nonEmpty(value) {
    if (typeof value !== 'string')
        return undefined;
    const trimmed = value.trim();
    return trimmed.length === 0 ? undefined : trimmed;
}
function isAspect(value) {
    return typeof value === 'string' && ASPECTS.includes(value);
}
function isTargetKnowledge(value) {
    return typeof value === 'string' && TARGET_KNOWLEDGE.includes(value);
}
function isRevisionId(value) {
    return typeof value === 'string' && REVISION_ID.test(value);
}
function parseBasis(raw, path, errors) {
    const basis = asRecord(raw);
    if (basis === undefined) {
        errors.push(`${path} 必须是对象`);
        return undefined;
    }
    const chapterId = nonEmpty(basis.chapterId);
    const revisionId = basis.revisionId;
    const quote = nonEmpty(basis.quote);
    if (chapterId === undefined)
        errors.push(`${path}.chapterId 必须是非空字符串`);
    if (!isRevisionId(revisionId))
        errors.push(`${path}.revisionId 必须是 sha256:<hex>`);
    if (quote === undefined)
        errors.push(`${path}.quote 必须是非空字符串`);
    if (chapterId === undefined || !isRevisionId(revisionId) || quote === undefined)
        return undefined;
    return { chapterId, revisionId, quote };
}
/** 校验索引里的单条关系记录。 */
export function parseRelationshipRecord(raw, path = 'relationshipRecords[]') {
    const errors = [];
    const record = asRecord(raw);
    if (record === undefined)
        return { ok: false, errors: [`${path} 必须是对象`] };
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
    if (record.kind !== 'relationship')
        errors.push(`${path}.kind 必须是 relationship`);
    if (recordId === undefined)
        errors.push(`${path}.recordId 必须是非空字符串`);
    if (relationshipId === undefined)
        errors.push(`${path}.relationshipId 必须是非空字符串`);
    if (record.branchId !== undefined && branchId === undefined)
        errors.push(`${path}.branchId 必须是非空字符串`);
    if (holder === undefined)
        errors.push(`${path}.holder 必须是非空字符串`);
    if (target === undefined)
        errors.push(`${path}.target 必须是非空字符串`);
    if (!isAspect(aspect))
        errors.push(`${path}.aspect 不合法`);
    if (change === undefined)
        errors.push(`${path}.change 必须是非空字符串`);
    if (cause === undefined)
        errors.push(`${path}.cause 必须是非空字符串`);
    if (record.causeChapterId !== undefined && causeChapterId === undefined)
        errors.push(`${path}.causeChapterId 必须是非空字符串`);
    if (!isTargetKnowledge(knownByTarget))
        errors.push(`${path}.knownByTarget 不合法`);
    if (knownByTarget === 'yes' && targetKnown === undefined)
        errors.push(`${path}.targetKnown 在 knownByTarget=yes 时必填`);
    if (record.targetPerception !== undefined && targetPerception === undefined)
        errors.push(`${path}.targetPerception 必须是非空字符串`);
    const previousRecordId = record.previousRecordId === undefined ? undefined : nonEmpty(record.previousRecordId);
    if (record.previousRecordId !== undefined && previousRecordId === undefined)
        errors.push(`${path}.previousRecordId 必须是非空字符串`);
    if (errors.length > 0)
        return { ok: false, errors };
    return {
        ok: true,
        record: {
            recordId: recordId,
            kind: 'relationship',
            relationshipId: relationshipId,
            ...(branchId === undefined ? {} : { branchId }),
            holder: holder,
            target: target,
            aspect: aspect,
            change: change,
            cause: cause,
            ...(causeChapterId === undefined ? {} : { causeChapterId }),
            knownByTarget: knownByTarget,
            ...(targetKnown === undefined ? {} : { targetKnown }),
            ...(targetPerception === undefined ? {} : { targetPerception }),
            basis: basis,
            ...(previousRecordId === undefined ? {} : { previousRecordId }),
        },
    };
}
export function parseRelationshipRecords(raw) {
    if (raw === undefined)
        return { ok: true, records: [] };
    if (!Array.isArray(raw))
        return { ok: false, errors: ['relationshipRecords 必须是数组'] };
    const errors = [];
    const records = [];
    const ids = new Set();
    raw.forEach((item, index) => {
        const parsed = parseRelationshipRecord(item, `relationshipRecords[${String(index)}]`);
        if (!parsed.ok) {
            errors.push(...parsed.errors);
            return;
        }
        if (ids.has(parsed.record.recordId))
            errors.push(`relationshipRecords[${String(index)}].recordId 重复：${parsed.record.recordId}`);
        ids.add(parsed.record.recordId);
        records.push(parsed.record);
    });
    return errors.length === 0 ? { ok: true, records } : { ok: false, errors };
}
export function relationshipRecordsOf(index) {
    return index.relationshipRecords ?? [];
}
export function projectRelationships(records) {
    const grouped = new Map();
    for (const record of records) {
        const list = grouped.get(record.relationshipId);
        if (list === undefined)
            grouped.set(record.relationshipId, [record]);
        else
            list.push(record);
    }
    const states = [];
    for (const [relationshipId, events] of grouped) {
        const changeEvent = events[0];
        const latest = events.at(-1);
        if (changeEvent === undefined || latest === undefined)
            continue;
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
export function applyRelationshipChanges(baseRecords, proposals, basis, branchId, nextRecordId) {
    const records = baseRecords.slice();
    const events = [];
    const touched = [];
    const seenIds = new Set(records.map(record => record.recordId));
    const add = (record) => {
        if (seenIds.has(record.recordId))
            return { ok: false, code: 'invalid_relationship_change', message: `关系记录 id 重复：${record.recordId}` };
        seenIds.add(record.recordId);
        records.push(record);
        events.push(record);
    };
    for (const rawChange of proposals) {
        const quote = typeof rawChange.basisQuote === 'string' ? rawChange.basisQuote.trim() : '';
        if (quote.length === 0)
            return { ok: false, code: 'state_basis_missing', message: '关系变化必须给出正文依据原句' };
        const targetPerception = nonEmpty(rawChange.targetPerception);
        if (targetPerception !== undefined && !quote.includes(targetPerception)) {
            return { ok: false, code: 'invalid_relationship_change', message: 'targetPerception 必须原样出现在依据原句里' };
        }
        const reference = nonEmpty(rawChange.recordId) ?? nonEmpty(rawChange.relationshipId);
        let current;
        if (reference !== undefined) {
            const scoped = records.filter(record => record.branchId === undefined || record.branchId === branchId);
            current = projectRelationships(scoped).find(state => state.relationshipId === reference || state.events.some(event => event.recordId === reference));
            if (current === undefined)
                return { ok: false, code: 'relationship_record_not_found', message: `找不到要更新的关系：${reference}` };
        }
        const holder = nonEmpty(rawChange.holder);
        const target = nonEmpty(rawChange.target);
        const aspect = rawChange.aspect;
        const change = nonEmpty(rawChange.change);
        const cause = nonEmpty(rawChange.cause);
        const causeChapterId = nonEmpty(rawChange.causeChapterId);
        if (aspect !== undefined && !isAspect(aspect))
            return { ok: false, code: 'invalid_relationship_change', message: 'aspect 不合法' };
        const known = rawChange.knownByTarget;
        if (known !== undefined && !isTargetKnowledge(known))
            return { ok: false, code: 'invalid_relationship_change', message: 'knownByTarget 不合法' };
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
            const record = {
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
            if (added !== undefined)
                return added;
            if (!touched.includes(record.relationshipId))
                touched.push(record.relationshipId);
            continue;
        }
        if (holder !== undefined && holder !== current.holder)
            return { ok: false, code: 'relationship_identity_mismatch', message: `关系方向是 ${current.holder} → ${current.target}，与候选不一致` };
        if (target !== undefined && target !== current.target)
            return { ok: false, code: 'relationship_identity_mismatch', message: `关系方向是 ${current.holder} → ${current.target}，与候选不一致` };
        if (aspect !== undefined && aspect !== current.aspect)
            return { ok: false, code: 'relationship_identity_mismatch', message: '关系维度与已有记录不一致' };
        if (change !== undefined && change !== current.change)
            return { ok: false, code: 'relationship_identity_mismatch', message: '更新获知不能改写最初的态度变化；另记一条变化' };
        if (cause !== undefined && cause !== current.cause)
            return { ok: false, code: 'relationship_identity_mismatch', message: '更新获知不能改写最初的原因；另记一条变化' };
        const nextKnown = known ?? current.knownByTarget;
        const nextTargetKnown = nextKnown === 'yes' ? (targetKnown ?? current.targetKnown) : undefined;
        if (nextKnown === 'yes' && nextTargetKnown === undefined) {
            return { ok: false, code: 'invalid_relationship_change', message: 'knownByTarget=yes 时必须写 targetKnown，说明目标人物实际知道的那一部分' };
        }
        const record = {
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
            previousRecordId: current.events.at(-1)?.recordId,
        };
        const added = add(record);
        if (added !== undefined)
            return added;
        if (!touched.includes(current.relationshipId))
            touched.push(current.relationshipId);
    }
    return { ok: true, records, events, touchedRelationshipIds: touched };
}
