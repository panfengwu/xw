/**
 * 跨章故事记录：只记两类正式事实。
 *
 * 1. `holding`：物件、能力、身份或权限的现状与变化。归属、持有人、可用性和条件
 *    分开记录；每一次变化追加一条事件，不覆盖旧事件。每件物件另有稳定的
 *    `holdingId`，同一支线可以有两件同名物件；`recordId` 是具体事件的身份。
 * 2. `promise`：人物许过的承诺，或别人交代的待办。`promise` / `assignment`
 *    分开；只有正文明确写了兑现、食言或免除，才追加结清事件，不按“后文没提”
 *    自动结清。
 *
 * 本模块是纯函数层：不读文件、不调模型、不感知宿主。所有依据都必须能回到
 * 已采用正文的章节、版本和原句。
 */
const SUBJECT_KINDS = ['item', 'ability', 'identity', 'permission', 'other'];
const USABLE_VALUES = ['yes', 'no', 'conditional', 'unknown'];
const PROMISE_KINDS = ['promise', 'assignment'];
const PROMISE_STATUSES = ['open', 'fulfilled', 'broken', 'waived'];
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
function isSubjectKind(value) {
    return typeof value === 'string' && SUBJECT_KINDS.includes(value);
}
function isUsable(value) {
    return typeof value === 'string' && USABLE_VALUES.includes(value);
}
function isPromiseKind(value) {
    return typeof value === 'string' && PROMISE_KINDS.includes(value);
}
function isPromiseStatus(value) {
    return typeof value === 'string' && PROMISE_STATUSES.includes(value);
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
    const chapterId = basis.chapterId;
    const revisionId = basis.revisionId;
    const quote = basis.quote;
    if (!nonEmpty(chapterId))
        errors.push(`${path}.chapterId 必须是非空字符串`);
    if (!isRevisionId(revisionId))
        errors.push(`${path}.revisionId 必须是 sha256:<hex>`);
    if (!nonEmpty(quote))
        errors.push(`${path}.quote 必须是非空字符串`);
    if (!nonEmpty(chapterId) || !isRevisionId(revisionId) || !nonEmpty(quote))
        return undefined;
    return { chapterId: chapterId, revisionId, quote: quote.trim() };
}
function parseHoldingEvent(raw, path, errors) {
    const recordId = nonEmpty(raw.recordId);
    const holdingId = raw.holdingId === undefined ? undefined : nonEmpty(raw.holdingId);
    const branchId = nonEmpty(raw.branchId);
    const subject = nonEmpty(raw.subject);
    const subjectKind = raw.subjectKind;
    const changes = asRecord(raw.changes);
    const basis = parseBasis(raw.basis, `${path}.basis`, errors);
    if (recordId === undefined)
        errors.push(`${path}.recordId 必须是非空字符串`);
    if (raw.holdingId !== undefined && holdingId === undefined)
        errors.push(`${path}.holdingId 必须是非空字符串`);
    if (raw.branchId !== undefined && branchId === undefined)
        errors.push(`${path}.branchId 必须是非空字符串`);
    if (subject === undefined)
        errors.push(`${path}.subject 必须是非空字符串`);
    if (!isSubjectKind(subjectKind))
        errors.push(`${path}.subjectKind 必须是 item/ability/identity/permission/other`);
    if (changes === undefined) {
        errors.push(`${path}.changes 必须是对象`);
    }
    else {
        const state = nonEmpty(changes.state);
        if (state === undefined)
            errors.push(`${path}.changes.state 必须是非空字符串`);
        if (changes.owner !== undefined && nonEmpty(changes.owner) === undefined)
            errors.push(`${path}.changes.owner 必须是非空字符串`);
        if (changes.holder !== undefined && nonEmpty(changes.holder) === undefined)
            errors.push(`${path}.changes.holder 必须是非空字符串`);
        if (changes.condition !== undefined && nonEmpty(changes.condition) === undefined)
            errors.push(`${path}.changes.condition 必须是非空字符串`);
        if (changes.usable !== undefined && !isUsable(changes.usable))
            errors.push(`${path}.changes.usable 必须是 yes/no/conditional/unknown`);
    }
    const previousRecordId = raw.previousRecordId === undefined ? undefined : nonEmpty(raw.previousRecordId);
    if (raw.previousRecordId !== undefined && previousRecordId === undefined)
        errors.push(`${path}.previousRecordId 必须是非空字符串`);
    if (recordId === undefined || subject === undefined || !isSubjectKind(subjectKind) || changes === undefined || basis === undefined)
        return undefined;
    const state = nonEmpty(changes.state);
    if (state === undefined)
        return undefined;
    return {
        recordId,
        kind: 'holding',
        ...(holdingId === undefined ? {} : { holdingId }),
        ...(branchId === undefined ? {} : { branchId }),
        subject,
        subjectKind,
        changes: {
            ...(nonEmpty(changes.owner) === undefined ? {} : { owner: nonEmpty(changes.owner) }),
            ...(nonEmpty(changes.holder) === undefined ? {} : { holder: nonEmpty(changes.holder) }),
            ...(changes.usable === undefined || !isUsable(changes.usable) ? {} : { usable: changes.usable }),
            ...(nonEmpty(changes.condition) === undefined ? {} : { condition: nonEmpty(changes.condition) }),
            state,
        },
        basis,
        ...(previousRecordId === undefined ? {} : { previousRecordId }),
    };
}
function parsePromiseEvent(raw, path, errors) {
    const recordId = nonEmpty(raw.recordId);
    const branchId = nonEmpty(raw.branchId);
    const promiseId = nonEmpty(raw.promiseId);
    const promiseKind = raw.promiseKind;
    const promisor = nonEmpty(raw.promisor);
    const promisee = nonEmpty(raw.promisee);
    const content = nonEmpty(raw.content);
    const status = raw.status;
    const basis = parseBasis(raw.basis, `${path}.basis`, errors);
    if (recordId === undefined)
        errors.push(`${path}.recordId 必须是非空字符串`);
    if (raw.branchId !== undefined && branchId === undefined)
        errors.push(`${path}.branchId 必须是非空字符串`);
    if (promiseId === undefined)
        errors.push(`${path}.promiseId 必须是非空字符串`);
    if (!isPromiseKind(promiseKind))
        errors.push(`${path}.promiseKind 必须是 promise/assignment`);
    if (promisor === undefined)
        errors.push(`${path}.promisor 必须是非空字符串`);
    if (promisee === undefined)
        errors.push(`${path}.promisee 必须是非空字符串`);
    if (content === undefined)
        errors.push(`${path}.content 必须是非空字符串`);
    if (!isPromiseStatus(status))
        errors.push(`${path}.status 必须是 open/fulfilled/broken/waived`);
    if (raw.terms !== undefined && nonEmpty(raw.terms) === undefined)
        errors.push(`${path}.terms 必须是非空字符串`);
    if (raw.note !== undefined && nonEmpty(raw.note) === undefined)
        errors.push(`${path}.note 必须是非空字符串`);
    if (raw.doneBy !== undefined && nonEmpty(raw.doneBy) === undefined)
        errors.push(`${path}.doneBy 必须是非空字符串`);
    const previousRecordId = raw.previousRecordId === undefined ? undefined : nonEmpty(raw.previousRecordId);
    if (raw.previousRecordId !== undefined && previousRecordId === undefined)
        errors.push(`${path}.previousRecordId 必须是非空字符串`);
    if (recordId === undefined || promiseId === undefined || !isPromiseKind(promiseKind) || promisor === undefined
        || promisee === undefined || content === undefined || !isPromiseStatus(status) || basis === undefined)
        return undefined;
    const terms = nonEmpty(raw.terms);
    const note = nonEmpty(raw.note);
    const doneBy = nonEmpty(raw.doneBy);
    return {
        recordId,
        kind: 'promise',
        ...(branchId === undefined ? {} : { branchId }),
        promiseId,
        promiseKind,
        promisor,
        promisee,
        content,
        ...(terms === undefined ? {} : { terms }),
        status,
        ...(note === undefined ? {} : { note }),
        ...(doneBy === undefined ? {} : { doneBy }),
        basis,
        ...(previousRecordId === undefined ? {} : { previousRecordId }),
    };
}
/** 校验一条正式记录；字段缺失或类型不符时返回错误路径。 */
export function parseStoryRecord(raw, path = 'storyRecords[]') {
    const errors = [];
    const record = asRecord(raw);
    if (record === undefined)
        return { ok: false, errors: [`${path} 必须是对象`] };
    const kind = record.kind;
    if (kind === 'holding') {
        const parsed = parseHoldingEvent(record, path, errors);
        return parsed === undefined ? { ok: false, errors } : { ok: true, record: parsed };
    }
    if (kind === 'promise') {
        const parsed = parsePromiseEvent(record, path, errors);
        return parsed === undefined ? { ok: false, errors } : { ok: true, record: parsed };
    }
    return { ok: false, errors: [`${path}.kind 必须是 holding 或 promise`] };
}
/**
 * 给缺少 holdingId 的旧记录补稳定身份：同一链沿用 previousRecordId 指向的身份，
 * 新链用该链第一条事件的 recordId。已有 holdingId 的记录原样保留。
 */
export function normalizeHoldingIds(records) {
    const chainByRecord = new Map();
    let changed = false;
    const normalized = records.map(record => {
        if (record.kind !== 'holding')
            return record;
        let holdingId = record.holdingId;
        if (holdingId === undefined) {
            const previous = record.previousRecordId === undefined ? undefined : chainByRecord.get(record.previousRecordId);
            holdingId = previous ?? record.recordId;
            changed = true;
        }
        chainByRecord.set(record.recordId, holdingId);
        return holdingId === record.holdingId ? record : { ...record, holdingId };
    });
    return changed ? normalized : records;
}
/** 校验正式索引里的全部故事记录，并拒绝重复 recordId。 */
export function parseStoryRecords(raw) {
    if (raw === undefined)
        return { ok: true, records: [] };
    if (!Array.isArray(raw))
        return { ok: false, errors: ['storyRecords 必须是数组'] };
    const errors = [];
    const records = [];
    const ids = new Set();
    raw.forEach((item, index) => {
        const parsed = parseStoryRecord(item, `storyRecords[${String(index)}]`);
        if (!parsed.ok) {
            errors.push(...parsed.errors);
            return;
        }
        if (ids.has(parsed.record.recordId))
            errors.push(`storyRecords[${String(index)}].recordId 重复：${parsed.record.recordId}`);
        ids.add(parsed.record.recordId);
        records.push(parsed.record);
    });
    return errors.length === 0 ? { ok: true, records: normalizeHoldingIds(records) } : { ok: false, errors };
}
/** 把旧版 `storyState` 迁移成追加式 holding 事件；不丢旧值。 */
export function migrateLegacyStoryState(entries, branchOfChapter) {
    const records = [];
    const lastBySubject = new Map();
    const holdingBySubject = new Map();
    entries.forEach((entry, index) => {
        const subject = entry.key.trim();
        if (subject.length === 0)
            return;
        const previousRecordId = lastBySubject.get(subject);
        const recordId = `legacy-${String(index + 1)}`;
        const holdingId = holdingBySubject.get(subject) ?? recordId;
        const branchId = branchOfChapter?.(entry.basis.chapterId);
        records.push({
            recordId,
            kind: 'holding',
            holdingId,
            ...(branchId === undefined ? {} : { branchId }),
            subject,
            subjectKind: 'other',
            changes: { state: entry.value },
            basis: entry.basis,
            ...(previousRecordId === undefined ? {} : { previousRecordId }),
        });
        lastBySubject.set(subject, recordId);
        holdingBySubject.set(subject, holdingId);
    });
    return records;
}
/** 取索引里的记录；旧索引没有 storyRecords 时从 storyState 迁移。 */
export function storyRecordsOf(index, branchOfChapter) {
    return index.storyRecords ?? migrateLegacyStoryState(index.storyState ?? [], branchOfChapter);
}
/** 按 holdingId 汇总当前状态；同名物件各有独立身份，每次变化都留在 events 里。 */
export function projectHoldings(records) {
    const grouped = new Map();
    for (const record of records) {
        if (record.kind !== 'holding')
            continue;
        // 正常路径在读取时已补齐 holdingId；直接传入未规范化记录时退回旧的分组键。
        const key = record.holdingId === undefined
            ? `legacy\u0000${record.branchId ?? ''}\u0000${record.subject}`
            : `id\u0000${record.branchId ?? ''}\u0000${record.holdingId}`;
        const list = grouped.get(key);
        if (list === undefined)
            grouped.set(key, [record]);
        else
            list.push(record);
    }
    const states = [];
    for (const events of grouped.values()) {
        const first = events[0];
        if (first === undefined)
            continue;
        const holdingId = first.holdingId ?? first.recordId;
        const subject = first.subject;
        let subjectKind = 'other';
        let owner;
        let holder;
        let usable;
        let condition;
        let state;
        for (const event of events) {
            subjectKind = event.subjectKind;
            if (event.changes.owner !== undefined)
                owner = { value: event.changes.owner, recordId: event.recordId, basis: event.basis };
            if (event.changes.holder !== undefined)
                holder = { value: event.changes.holder, recordId: event.recordId, basis: event.basis };
            if (event.changes.usable !== undefined)
                usable = { value: event.changes.usable, recordId: event.recordId, basis: event.basis };
            if (event.changes.condition !== undefined)
                condition = { value: event.changes.condition, recordId: event.recordId, basis: event.basis };
            state = { value: event.changes.state, recordId: event.recordId, basis: event.basis };
        }
        if (state === undefined)
            continue;
        states.push({
            holdingId,
            subject,
            subjectKind,
            ...(owner === undefined ? {} : { owner }),
            ...(holder === undefined ? {} : { holder }),
            ...(usable === undefined ? {} : { usable }),
            ...(condition === undefined ? {} : { condition }),
            state,
            events,
        });
    }
    return states;
}
/** 按 promiseId 汇总当前状态；结清事件追加在 history 里。 */
export function projectPromises(records) {
    const grouped = new Map();
    for (const record of records) {
        if (record.kind !== 'promise')
            continue;
        const list = grouped.get(record.promiseId);
        if (list === undefined)
            grouped.set(record.promiseId, [record]);
        else
            list.push(record);
    }
    const states = [];
    for (const [promiseId, events] of grouped) {
        const latest = events.at(-1);
        if (latest === undefined)
            continue;
        states.push({
            promiseId,
            promiseKind: latest.promiseKind,
            promisor: latest.promisor,
            promisee: latest.promisee,
            content: latest.content,
            ...(latest.terms === undefined ? {} : { terms: latest.terms }),
            status: latest.status,
            statusSince: { value: latest.status, recordId: latest.recordId, basis: latest.basis },
            ...(latest.note === undefined ? {} : { note: latest.note }),
            ...(latest.doneBy === undefined ? {} : { doneBy: latest.doneBy }),
            events,
        });
    }
    return states;
}
/** 由 holding 投影生成旧版 `storyState` 形状；只读视图用，同名条目按出现顺序取最后一条。 */
export function deriveStoryState(records) {
    const bySubject = new Map();
    for (const holding of projectHoldings(records))
        bySubject.set(holding.subject, holding);
    return [...bySubject.values()].map(holding => ({
        key: holding.subject,
        value: holding.state.value,
        basis: holding.state.basis,
    }));
}
function proposalBasis(basis, change) {
    return { chapterId: basis.chapterId, revisionId: basis.revisionId, quote: change.basisQuote.trim() };
}
function holdingUpdateTarget(records, recordId) {
    return projectHoldings(records).find(holding => holding.events.some(event => event.recordId === recordId));
}
function promiseUpdateTarget(records, recordId) {
    return projectPromises(records).find(promise => promise.promiseId === recordId || promise.events.some(event => event.recordId === recordId));
}
function fail(code, message) {
    return { ok: false, code, message };
}
function copyProposal(change) {
    return { ...change };
}
/**
 * 把一批模型候选追加到正式记录后面。
 *
 * 规则：
 * - 更新已有 holding 时按 recordId 找链；没给 recordId 但 subject 完全相同时接到同一链上。
 * - 更新已有 promise 必须给 recordId 和新的 status；同章新写下的结清事件也允许。
 * - 旧版 `{key,value,basisQuote}` 原样迁移为 holding 的一次现状变化。
 * - 任何缺少依据、身份对不上、找不到记录或状态非法的候选都拒绝，不猜。
 */
export function applyStoryChanges(baseRecords, proposals, basis, branchId, nextRecordId) {
    const records = baseRecords.slice();
    // 只在同支线（或旧索引没有 branchId）的记录里找“当前状态”，
    // 不同支线即使同名物件也不互相接链。
    const scopedRecords = () => records.filter(record => record.branchId === undefined || record.branchId === branchId);
    const events = [];
    const touchedHoldingKeys = [];
    const touchedPromiseIds = [];
    const seenIds = new Set(records.map(record => record.recordId));
    const add = (record) => {
        if (seenIds.has(record.recordId))
            return fail('invalid_state_change', `故事记录 id 重复：${record.recordId}`);
        seenIds.add(record.recordId);
        records.push(record);
        events.push(record);
    };
    for (const rawChange of proposals) {
        const change = copyProposal(rawChange);
        if (typeof change.basisQuote !== 'string' || change.basisQuote.trim().length === 0) {
            return fail('state_basis_missing', '故事记录必须给出正文依据原句');
        }
        if (change.kind !== undefined && change.kind !== 'holding' && change.kind !== 'promise') {
            return fail('invalid_state_change', '故事记录 kind 只能是 holding 或 promise');
        }
        const kind = change.kind ?? 'holding';
        if (change.newIdentity === true && kind !== 'holding') {
            return fail('invalid_state_change', 'newIdentity 只用于 holding；承诺/待办不需要新建同名身份');
        }
        if (kind === 'holding') {
            const requestedRecordId = nonEmpty(change.recordId);
            const requestedSubject = nonEmpty(change.subject) ?? nonEmpty(change.key);
            const state = nonEmpty(change.state) ?? nonEmpty(change.value);
            if (state === undefined)
                return fail('invalid_state_change', '物件/能力/身份/权限记录缺少现状说明（state）');
            if (change.newIdentity === true && requestedRecordId !== undefined) {
                return fail('invalid_state_change', '新建独立物件（newIdentity）时不能再给 recordId；更新已有物件请用 recordId');
            }
            let current;
            if (requestedRecordId !== undefined) {
                current = holdingUpdateTarget(scopedRecords(), requestedRecordId);
                if (current === undefined)
                    return fail('story_record_not_found', `找不到要更新的故事记录：${requestedRecordId}`);
            }
            else if (change.newIdentity !== true && requestedSubject !== undefined) {
                const candidates = projectHoldings(scopedRecords()).filter(holding => holding.subject === requestedSubject);
                if (candidates.length > 1) {
                    return fail('story_record_ambiguous', `同一支线有多件“${requestedSubject}”（holdingId：${candidates.map(holding => holding.holdingId).join('、')}）；`
                        + '请用查询返回的 recordId 指定要更新哪一件，或用 newIdentity=true 明确新建一件');
                }
                current = candidates[0];
            }
            if (current === undefined && requestedSubject === undefined) {
                return fail('invalid_state_change', '新的物件/能力/身份/权限记录必须给出 subject');
            }
            if (current !== undefined && requestedSubject !== undefined && current.subject !== requestedSubject) {
                return fail('story_record_identity_mismatch', `记录 ${requestedRecordId ?? current.events.at(-1)?.recordId ?? ''} 的主体是“${current.subject}”，与候选“${requestedSubject}”不一致`);
            }
            const subjectKind = change.subjectKind ?? current?.subjectKind ?? 'other';
            if (!isSubjectKind(subjectKind))
                return fail('invalid_state_change', 'subjectKind 必须是 item/ability/identity/permission/other');
            if (change.usable !== undefined && !isUsable(change.usable)) {
                return fail('invalid_state_change', 'usable 必须是 yes/no/conditional/unknown');
            }
            const owner = nonEmpty(change.owner);
            const holder = nonEmpty(change.holder);
            const condition = nonEmpty(change.condition);
            const subject = current?.subject ?? requestedSubject;
            if (subject === undefined)
                return fail('invalid_state_change', '新的物件/能力/身份/权限记录必须给出 subject');
            const previousRecordId = current?.events.at(-1)?.recordId;
            const recordId = nextRecordId('holding');
            const record = {
                recordId,
                kind: 'holding',
                holdingId: current?.holdingId ?? recordId,
                branchId,
                subject,
                subjectKind,
                changes: {
                    ...(owner === undefined ? {} : { owner }),
                    ...(holder === undefined ? {} : { holder }),
                    ...(change.usable === undefined ? {} : { usable: change.usable }),
                    ...(condition === undefined ? {} : { condition }),
                    state,
                },
                basis: proposalBasis(basis, change),
                ...(previousRecordId === undefined ? {} : { previousRecordId }),
            };
            const added = add(record);
            if (added !== undefined)
                return added;
            if (!touchedHoldingKeys.includes(record.subject))
                touchedHoldingKeys.push(record.subject);
            continue;
        }
        const requestedRecordId = nonEmpty(change.recordId);
        let current;
        if (requestedRecordId !== undefined) {
            current = promiseUpdateTarget(scopedRecords(), requestedRecordId);
            if (current === undefined)
                return fail('story_record_not_found', `找不到要更新的承诺/待办：${requestedRecordId}`);
        }
        const status = change.status;
        if (status !== undefined && !isPromiseStatus(status)) {
            return fail('invalid_state_change', 'status 必须是 open/fulfilled/broken/waived');
        }
        if (current === undefined) {
            const promiseKind = change.promiseKind;
            const promisor = nonEmpty(change.promisor);
            const promisee = nonEmpty(change.promisee);
            const content = nonEmpty(change.content);
            if (!isPromiseKind(promiseKind))
                return fail('invalid_state_change', '新的承诺/待办必须给出 promiseKind（promise 或 assignment）');
            if (promisor === undefined || promisee === undefined || content === undefined) {
                return fail('invalid_state_change', '新的承诺/待办必须给出 promisor、promisee 和 content');
            }
            const nextStatus = status ?? 'open';
            // 同一章里补记“已经兑现/食言”时，如果内容、双方和类型都唯一对得上，
            // 接到那条未了结记录上，而不是另起一条已结清的重复记录。
            if (nextStatus !== 'open') {
                const candidates = projectPromises(scopedRecords()).filter(promise => promise.status === 'open'
                    && promise.promiseKind === promiseKind
                    && promise.promisor === promisor
                    && promise.promisee === promisee
                    && promise.content === content);
                if (candidates.length > 1) {
                    return fail('story_record_ambiguous', '有多条内容相同的未了结承诺/待办；请用写作记录查询返回的 recordId 明确要结清哪一条');
                }
                const only = candidates[0];
                if (only !== undefined)
                    current = only;
            }
            if (current === undefined) {
                const terms = nonEmpty(change.terms);
                const note = nonEmpty(change.note);
                const doneBy = nonEmpty(change.doneBy);
                const recordId = nextRecordId('promise');
                const record = {
                    recordId,
                    kind: 'promise',
                    branchId,
                    promiseId: recordId,
                    promiseKind,
                    promisor,
                    promisee,
                    content,
                    ...(terms === undefined ? {} : { terms }),
                    status: nextStatus,
                    ...(note === undefined ? {} : { note }),
                    ...(doneBy === undefined ? {} : { doneBy }),
                    basis: proposalBasis(basis, change),
                };
                const added = add(record);
                if (added !== undefined)
                    return added;
                if (!touchedPromiseIds.includes(record.promiseId))
                    touchedPromiseIds.push(record.promiseId);
                continue;
            }
        }
        if (status === undefined) {
            return fail('invalid_state_change', `更新承诺/待办 ${current.promiseId} 时必须给出新的 status`);
        }
        const promisedKind = change.promiseKind;
        if (promisedKind !== undefined && promisedKind !== current.promiseKind) {
            return fail('story_record_identity_mismatch', '承诺/待办的 promiseKind 与已有记录不一致');
        }
        const promisor = nonEmpty(change.promisor);
        const promisee = nonEmpty(change.promisee);
        const content = nonEmpty(change.content);
        const terms = nonEmpty(change.terms);
        if (promisor !== undefined && promisor !== current.promisor) {
            return fail('story_record_identity_mismatch', `承诺/待办的 promisor 是“${current.promisor}”，与候选“${promisor}”不一致`);
        }
        if (promisee !== undefined && promisee !== current.promisee) {
            return fail('story_record_identity_mismatch', `承诺/待办的 promisee 是“${current.promisee}”，与候选“${promisee}”不一致`);
        }
        if (content !== undefined && content !== current.content) {
            return fail('story_record_identity_mismatch', `承诺/待办的内容是“${current.content}”，与候选“${content}”不一致`);
        }
        if (terms !== undefined && terms !== (current.terms ?? '')) {
            return fail('story_record_identity_mismatch', '承诺/待办的期限或条件与已有记录不一致');
        }
        const note = nonEmpty(change.note);
        const doneBy = nonEmpty(change.doneBy);
        const record = {
            recordId: nextRecordId('promise'),
            kind: 'promise',
            branchId,
            promiseId: current.promiseId,
            promiseKind: current.promiseKind,
            promisor: current.promisor,
            promisee: current.promisee,
            content: current.content,
            ...(current.terms === undefined ? {} : { terms: current.terms }),
            status,
            ...(note === undefined ? {} : { note }),
            ...(doneBy === undefined ? {} : { doneBy }),
            basis: proposalBasis(basis, change),
            previousRecordId: current.events.at(-1)?.recordId,
        };
        const added = add(record);
        if (added !== undefined)
            return added;
        if (!touchedPromiseIds.includes(current.promiseId))
            touchedPromiseIds.push(current.promiseId);
    }
    return { ok: true, records, events, touchedHoldingKeys, touchedPromiseIds };
}
