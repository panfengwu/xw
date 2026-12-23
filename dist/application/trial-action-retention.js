/**
 * 0.2.46 A 组合层：动作按版留证的严格参数入口、校验串与卡/审核核对。
 *
 * 只做纯值核对与组合，不读盘、不调模型、不持有登记器；持久化与写入仍由 WritingService 负责。
 * 这里复用 C 的严格解析、校验串与逐人投影；哈希由应用层既有 hasher 计算。
 * 动作取舍只是主笔在本版审核里显式保留的内容，不证明动作完成、人物感受或世界后果。
 */
import { parseTrialActions, projectTrialActions, trialActionsSha256Payload, } from '../domain/trial-actions.js';
export { parseTrialActions, projectTrialActions, trialActionsSha256Payload };
const MAX_ACTIONS = 8;
const MAX_SAW_PER_ACTION = 8;
const MAX_SAW_TOTAL = 8;
const ACTION_REF_PATTERN = /^act-[0-9a-f]{32}$/u;
const SAW_REF_PATTERN = /^saw-[0-9a-f]{32}$/u;
const SHA256_PATTERN = /^sha256:[0-9a-f]{64}$/u;
const REF_LENGTH = 36;
const SHA256_LENGTH = 71;
function isPlainRecord(value) {
    if (typeof value !== 'object' || value === null || Array.isArray(value))
        return false;
    try {
        const prototype = Object.getPrototypeOf(value);
        return prototype === Object.prototype || prototype === null;
    }
    catch {
        return false;
    }
}
function hasExactKeys(record, expected) {
    const keys = Reflect.ownKeys(record);
    if (keys.length !== expected.length)
        return false;
    return keys.every(key => typeof key === 'string' && expected.includes(key));
}
function isStrictArray(value) {
    if (!Array.isArray(value))
        return false;
    try {
        for (const key of Reflect.ownKeys(value)) {
            if (key === 'length')
                continue;
            if (typeof key !== 'string')
                return false;
            const index = Number(key);
            if (!Number.isInteger(index) || index < 0 || index >= value.length || String(index) !== key)
                return false;
        }
        return true;
    }
    catch {
        return false;
    }
}
function isRef(value, pattern) {
    // `$` 在 JS 中会放行末尾换行；必须同时锁长度，避免引用/摘要带换行被当成合法。
    return typeof value === 'string' && value.length === REF_LENGTH && pattern.test(value);
}
/**
 * 服务侧独立校验 `actionRetentions` 字段值；与 E 的桌面执行层 parser 同口径，但不 import 桌面层。
 * 只认数组 0..8 项、每项只含 `{ actionRef, sawRefs }`、引用格式与总量/去重限制；不 trim 修复。
 * 返回深拷贝；任何非法输入返回 undefined（合法空数组返回 []）。
 */
export function parseActionRetentionsForService(raw) {
    try {
        if (!isStrictArray(raw) || raw.length > MAX_ACTIONS)
            return undefined;
        const picks = [];
        const usedRefs = new Set();
        let sawTotal = 0;
        for (const itemRaw of raw) {
            if (!isPlainRecord(itemRaw) || !hasExactKeys(itemRaw, ['actionRef', 'sawRefs']))
                return undefined;
            const actionRef = itemRaw.actionRef;
            if (!isRef(actionRef, ACTION_REF_PATTERN) || usedRefs.has(actionRef))
                return undefined;
            usedRefs.add(actionRef);
            const sawRaw = itemRaw.sawRefs;
            if (!isStrictArray(sawRaw) || sawRaw.length > MAX_SAW_PER_ACTION)
                return undefined;
            const sawRefs = [];
            for (const sawRawItem of sawRaw) {
                if (!isRef(sawRawItem, SAW_REF_PATTERN) || usedRefs.has(sawRawItem))
                    return undefined;
                usedRefs.add(sawRawItem);
                sawRefs.push(sawRawItem);
            }
            sawTotal += sawRefs.length;
            if (sawTotal > MAX_SAW_TOTAL)
                return undefined;
            picks.push({ actionRef, sawRefs });
        }
        return picks;
    }
    catch {
        return undefined;
    }
}
/** 组装动作取舍作用域；与 review 侧共用同一个已规范项目目录，不使用当次可变 args。 */
export function actionRetentionScopeOf(ctx, record, projectDir) {
    return {
        workspaceKey: ctx.workspace.rootDisplay,
        sessionId: ctx.sessionId,
        projectId: record.continuation.projectId,
        branchId: record.continuation.branchId,
        continuationId: record.continuation.continuationId,
        predecessor: {
            chapterId: record.continuation.predecessor.chapterId,
            revisionId: record.continuation.predecessor.revisionId,
            order: record.continuation.predecessor.order,
        },
        projectDir,
    };
}
/** 读取审核侧的动作字段：缺字段、坏结构、额外跨字段都分别返回，不把坏记录当作无记录。 */
export function readReviewTrialActions(review) {
    const raw = isPlainRecord(review) ? review : undefined;
    if (raw === undefined)
        return { kind: 'invalid' };
    // 校验值只能出现在试读卡上；审核记录若夹带该字段，按坏结构拒绝。
    if (Object.hasOwn(raw, 'trialActionsSha256'))
        return { kind: 'invalid' };
    if (!Object.hasOwn(raw, 'trialActions'))
        return { kind: 'none' };
    try {
        const record = parseTrialActions(raw.trialActions);
        if (record === undefined)
            return { kind: 'invalid' };
        return { kind: 'recorded', record };
    }
    catch {
        return { kind: 'invalid' };
    }
}
/**
 * 读取“选中审核 + 选中卡”的动作字段。只做结构与单侧核对；摘要是否匹配、同版其他卡是否冲突
 * 由调用方在拿到现有 hasher 后另行核对，避免在这里引入时间或异步。
 */
export function readStoredTrialActions(review, preview) {
    const rawReview = isPlainRecord(review) ? review : undefined;
    const rawPreview = isPlainRecord(preview) ? preview : undefined;
    if (rawReview === undefined || rawPreview === undefined)
        return { kind: 'invalid' };
    // 两类字段不得错位：审核只存 trialActions，试读卡只存 trialActionsSha256。
    if (Object.hasOwn(rawReview, 'trialActionsSha256') || Object.hasOwn(rawPreview, 'trialActions')) {
        return { kind: 'invalid' };
    }
    const reviewHas = Object.hasOwn(rawReview, 'trialActions');
    const previewHas = Object.hasOwn(rawPreview, 'trialActionsSha256');
    if (!reviewHas && !previewHas)
        return { kind: 'unknown' };
    if (reviewHas !== previewHas)
        return { kind: 'partial' };
    const checked = readReviewTrialActions(rawReview);
    if (checked.kind !== 'recorded')
        return { kind: 'invalid' };
    const sha256 = rawPreview.trialActionsSha256;
    if (typeof sha256 !== 'string' || sha256.length !== SHA256_LENGTH || !SHA256_PATTERN.test(sha256)) {
        return { kind: 'invalid' };
    }
    return { kind: 'recorded', record: checked.record, sha256 };
}
/**
 * 同一 versionId 的所有试读卡必须共享同一动作摘要：旧卡无字段而当前有正选、或任一张卡
 * 摘要不同/错类型/直接夹带 trialActions，都视为已知冲突；不能让新卡或新读口洗白。
 */
export function sameVersionTrialActionsConflict(previews, versionId, expectedSha256) {
    for (const preview of previews) {
        const raw = isPlainRecord(preview) ? preview : undefined;
        if (raw === undefined)
            continue;
        const source = isPlainRecord(raw.trialSource) ? raw.trialSource : undefined;
        if (source === undefined || source.versionId !== versionId)
            continue;
        if (Object.hasOwn(raw, 'trialActions'))
            return true;
        const has = Object.hasOwn(raw, 'trialActionsSha256');
        if (expectedSha256 === undefined) {
            if (has)
                return true;
        }
        else if (!has || raw.trialActionsSha256 !== expectedSha256) {
            return true;
        }
    }
    return false;
}
