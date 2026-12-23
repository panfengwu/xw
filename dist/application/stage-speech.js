/**
 * 0.2.38–0.2.39：试演场内的临时说听证据登记器。
 *
 * 只活在插件进程里；dispatch/select/next 不写正文工作记录。候选用
 * 程序核验过的现场身份和实际请求逐人关联，不靠正文、旁白或 next.ok。
 * 冻结稿时由主写手用 speechRef 选取关系、用 utteranceRef 覆盖个别项；
 * 真正的版本记录在成功试读时才提交。下一拍依赖只按已核请求与实收片段连接。
 */
function copyHeard(item) {
    return {
        holder: item.holder,
        fragment: item.fragment,
        ...(item.channel === 'heard' ? { channel: 'heard' } : { channel: 'half_heard' }),
        ...(item.recognizedFrom === undefined ? {} : { recognizedFrom: item.recognizedFrom }),
    };
}
function copyUtterance(item) {
    return {
        speaker: item.speaker,
        text: item.text,
        heard: item.heard.map(copyHeard),
        heardState: item.heardState,
    };
}
/** 只把已登记、已核验、仍有效的一场说听留在内存。 */
export class StageSpeechEvidence {
    options;
    groups = new Map();
    usedItemRefs = new Set();
    fallbackSeq = 0;
    itemFallbackSeq = 0;
    constructor(options) {
        this.options = options;
    }
    ref() {
        for (let attempt = 0; attempt < 8; attempt += 1) {
            const candidate = this.options.nextRef();
            if (typeof candidate === 'string' && candidate.length > 0 && candidate.length <= 200 && !this.groups.has(candidate))
                return candidate;
        }
        let candidate = `speech-${String(++this.fallbackSeq)}`;
        while (this.groups.has(candidate))
            candidate = `speech-${String(++this.fallbackSeq)}`;
        return candidate;
    }
    /** 项引用独立 `utt-` 前缀；从同一生成器取随机段，不复用组号，也不重发已失效项。 */
    itemRef() {
        for (let attempt = 0; attempt < 8; attempt += 1) {
            const generated = this.options.nextRef();
            if (typeof generated !== 'string' || generated.length === 0)
                continue;
            const token = generated.startsWith('speech-') ? generated.slice('speech-'.length) : generated;
            const candidate = `utt-${token}`;
            if (token.length > 0 && candidate.length <= 200 && !this.usedItemRefs.has(candidate) && !this.groups.has(candidate)) {
                this.usedItemRefs.add(candidate);
                return candidate;
            }
        }
        let candidate = `utt-fallback-${String(++this.itemFallbackSeq)}`;
        while (this.usedItemRefs.has(candidate) || this.groups.has(candidate)) {
            candidate = `utt-fallback-${String(++this.itemFallbackSeq)}`;
        }
        this.usedItemRefs.add(candidate);
        return candidate;
    }
    selectionOf(group) {
        return {
            ref: group.ref,
            items: group.utterances.map(utterance => ({ utteranceRef: utterance.utteranceRef, speaker: utterance.speaker })),
        };
    }
    static scopeOf(scene) {
        if (!scene.registered || scene.opening || scene.projectId === undefined || scene.branchId === undefined
            || scene.continuationId === undefined || scene.predecessor === undefined)
            return undefined;
        return {
            workspaceKey: scene.workspaceKey,
            sessionId: scene.sessionId,
            projectId: scene.projectId,
            branchId: scene.branchId,
            continuationId: scene.continuationId,
            predecessor: {
                chapterId: scene.predecessor.chapterId,
                revisionId: scene.predecessor.revisionId,
                order: scene.predecessor.order,
            },
        };
    }
    static sameScope(left, right) {
        return left.workspaceKey === right.workspaceKey && left.sessionId === right.sessionId
            && left.projectId === right.projectId && left.branchId === right.branchId
            && left.continuationId === right.continuationId
            && left.predecessor.chapterId === right.predecessor.chapterId
            && left.predecessor.revisionId === right.predecessor.revisionId
            && left.predecessor.order === right.predecessor.order;
    }
    /**
     * 选用结果确定后登记本拍；重选会更新同一拍，只保留最终有效且已核验的 speak。
     * 未登记首章、propose/act/silent、未核验来源和异常来源都不进入。
     */
    select(input) {
        const scope = StageSpeechEvidence.scopeOf(input.scene);
        const selected = input.selected.filter(candidate => candidate.outcome === 'speak'
            && input.verifiedCandidateIds.has(candidate.candidateId));
        if (scope === undefined || selected.length === 0) {
            if (input.ref !== undefined)
                this.drop(input.ref);
            return undefined;
        }
        let ref = input.ref;
        let previous;
        if (ref !== undefined) {
            const existing = this.groups.get(ref);
            if (existing === undefined || existing.sceneId !== input.scene.sceneId
                || existing.beat !== input.beat || existing.epoch !== input.epoch
                || !StageSpeechEvidence.sameScope(existing.scope, scope)) {
                this.drop(ref);
                ref = undefined;
            }
            else {
                previous = existing;
            }
        }
        if (ref === undefined)
            ref = this.ref();
        const refsByCandidate = new Map((previous?.utterances ?? []).map(utterance => [utterance.candidateId, utterance.utteranceRef]));
        const utterances = selected.map((candidate) => {
            const prior = refsByCandidate.get(candidate.candidateId);
            return {
                candidateId: candidate.candidateId,
                utteranceRef: prior ?? this.itemRef(),
                speaker: candidate.actor,
                text: candidate.text,
                heard: [],
                heardState: 'none',
            };
        });
        const group = {
            ref,
            scope,
            sceneId: input.scene.sceneId,
            beat: input.beat,
            epoch: input.epoch,
            utterances,
            downstream: [],
            inFlight: false,
        };
        this.groups.set(ref, group);
        return this.selectionOf(group);
    }
    /**
     * next 已通过校验、有效转送开始前立即封住上一拍的旧快照；并发冻结不得
     * 读到裁切前全句。next 成功或失败回滚后由调用方结束该状态。
     */
    beginNext(ref) {
        const group = this.groups.get(ref);
        if (group === undefined || group.inFlight)
            return false;
        group.inFlight = true;
        return true;
    }
    /** 本次 next 失败且原场景恢复；旧选用和旧引用重新可用。 */
    abortNext(ref) {
        const group = this.groups.get(ref);
        if (group !== undefined)
            group.inFlight = false;
    }
    /**
     * 下一拍成功后才更新上一拍：本人上限取有效 spokenCuts；听者逐个对本次
     * 已核验且确实包含该片段的实际请求。未唤醒、缺料、请求未核、失败或
     * 不确定都只留缺失/未定，不伪造成实听。
     */
    next(input) {
        const group = this.groups.get(input.ref);
        if (group === undefined)
            return undefined;
        const cuts = new Map(input.spokenCuts.map(cut => [cut.fromCandidateId, cut.spoken]));
        const downstream = [];
        const downstreamKeys = new Set();
        for (const utterance of group.utterances) {
            const cut = cuts.get(utterance.candidateId);
            if (cut !== undefined)
                utterance.text = cut;
            const deliveries = input.perceptions.filter(item => item.sourceId === utterance.candidateId
                && (item.channel === 'heard' || item.channel === 'half_heard'));
            const heard = [];
            let unresolved = 0;
            for (const delivery of deliveries) {
                const channel = delivery.channel;
                if (channel !== 'heard' && channel !== 'half_heard')
                    continue;
                const request = input.requests.find(item => item.actor === delivery.holder);
                const included = request !== undefined
                    && request.requestVerified
                    && (request.status === 'candidate' || request.status === 'silent')
                    && request.perceived.some(item => item.channel === channel
                        && item.fragment === delivery.fragment
                        && (item.recognizedFrom ?? undefined) === (delivery.recognizedFrom ?? undefined)
                        && (item.sourceId === undefined || delivery.sourceId === undefined || item.sourceId === delivery.sourceId));
                if (!included) {
                    unresolved += 1;
                    continue;
                }
                heard.push({
                    holder: delivery.holder,
                    fragment: delivery.fragment,
                    channel,
                    ...(delivery.recognizedFrom === undefined ? {} : { recognizedFrom: delivery.recognizedFrom }),
                });
                if (request.candidateId !== undefined && request.status === 'candidate') {
                    const key = `${utterance.utteranceRef}\u0000${delivery.holder}\u0000${request.candidateId}\u0000${input.next.sceneId}\u0000${String(input.next.beat)}\u0000${String(input.next.epoch)}`;
                    if (!downstreamKeys.has(key)) {
                        downstreamKeys.add(key);
                        downstream.push({
                            utteranceRef: utterance.utteranceRef,
                            holder: delivery.holder,
                            candidateId: request.candidateId,
                            sceneId: input.next.sceneId,
                            beat: input.next.beat,
                            epoch: input.next.epoch,
                        });
                    }
                }
            }
            utterance.heard = heard;
            utterance.heardState = deliveries.length === 0
                ? 'none'
                : unresolved === 0
                    ? 'complete'
                    : heard.length > 0
                        ? 'partial'
                        : 'undecided';
        }
        group.downstream = downstream;
        group.inFlight = false;
        return this.selectionOf(group);
    }
    /** 冻结时按当前工作区/会话/任务/接点/前章核验，只回传最少字段。 */
    resolve(ref, scope) {
        const group = this.groups.get(ref);
        if (group === undefined || group.inFlight || !StageSpeechEvidence.sameScope(group.scope, scope))
            return undefined;
        return {
            ref,
            sceneId: group.sceneId,
            beat: group.beat,
            epoch: group.epoch,
            items: group.utterances.map(utterance => ({
                utteranceRef: utterance.utteranceRef,
                candidateId: utterance.candidateId,
                speaker: utterance.speaker,
                utterance: copyUtterance(utterance),
            })),
        };
    }
    /**
     * 只查本稿已提交取舍之间“上一拍直接听闻 -> 下一拍实际回包并被选为 speak”的相邻输入边。
     * 不验证人物动机；不在本稿的一侧不参与，也不追未提交的更长链。
     */
    findDependencyConflicts(selection, scope) {
        const selected = new Map();
        for (const groupSelection of selection) {
            const group = this.groups.get(groupSelection.ref);
            if (group === undefined || group.inFlight || !StageSpeechEvidence.sameScope(group.scope, scope))
                continue;
            const relations = new Map();
            for (const item of groupSelection.items)
                relations.set(item.utteranceRef, item.relation);
            selected.set(groupSelection.ref, relations);
        }
        const conflicts = [];
        const seen = new Set();
        for (const [upstreamRef, relations] of selected) {
            const upstream = this.groups.get(upstreamRef);
            if (upstream === undefined)
                continue;
            for (const upstreamItem of upstream.utterances) {
                const upstreamRelation = relations.get(upstreamItem.utteranceRef);
                if (upstreamRelation === undefined || upstreamRelation === 'keep')
                    continue;
                for (const link of upstream.downstream) {
                    if (link.utteranceRef !== upstreamItem.utteranceRef)
                        continue;
                    for (const [downstreamRef, downstreamRelations] of selected) {
                        const downstream = this.groups.get(downstreamRef);
                        if (downstream === undefined || !StageSpeechEvidence.sameScope(downstream.scope, scope))
                            continue;
                        if (downstream.sceneId !== link.sceneId || downstream.beat !== link.beat || downstream.epoch !== link.epoch)
                            continue;
                        for (const downstreamItem of downstream.utterances) {
                            if (downstreamItem.candidateId !== link.candidateId)
                                continue;
                            const downstreamRelation = downstreamRelations.get(downstreamItem.utteranceRef);
                            if (downstreamRelation !== 'keep' && downstreamRelation !== 'speech_only')
                                continue;
                            const key = `${upstreamRef}\u0000${upstreamItem.utteranceRef}\u0000${downstreamRef}\u0000${downstreamItem.utteranceRef}`;
                            if (seen.has(key))
                                continue;
                            seen.add(key);
                            conflicts.push({
                                upstreamRef,
                                upstreamUtteranceRef: upstreamItem.utteranceRef,
                                upstreamRelation,
                                downstreamRef,
                                downstreamUtteranceRef: downstreamItem.utteranceRef,
                            });
                        }
                    }
                }
            }
        }
        return conflicts;
    }
    /** 重选为不含 speak 或最终未选时，旧引用随旧选用一起失效。 */
    drop(ref) {
        this.groups.delete(ref);
    }
    /** 撤场、接点失效、卸载或失败拍作废时清掉该场所有待核引用；按完整场身份防串场。 */
    invalidateScene(scene) {
        const scope = StageSpeechEvidence.scopeOf(scene);
        for (const [ref, group] of this.groups) {
            if (group.sceneId !== scene.sceneId)
                continue;
            if (scope === undefined || !StageSpeechEvidence.sameScope(group.scope, scope))
                continue;
            this.groups.delete(ref);
        }
    }
    dispose() {
        this.groups.clear();
    }
}
