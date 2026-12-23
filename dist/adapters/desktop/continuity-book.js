/**
 * F02 A｜书位与授权：把 writing_trial_progress 的 books 表升级为「一条书位记录」。
 *
 * 同一个域（writing_trial_progress）、同一张 books 表、同一个安全键（bookId）与同一份
 * 许可身份（trialLine='opening' + consentVersion）。旧 v1 首章记录只读兼容，绝不改写或
 * 静默补字段；推进（advance）、绑定资料（attach）或从正式接点另起试读（fromFormal）后，
 * 在同一键上写 recordVersion=2 的连续记录。旧包只会解析 recordVersion=1 的严格结构，
 * 遇到 v2 会在打开存储域时按损坏拒绝（不可读、不可清）；这是为了不让旧包把续章当首章，
 * 本包不降级写回 v1 来迁就旧包，清除只能由本包的一次确认完成。
 *
 * v2 记录只保留：当前章完整快照（含 edition/稿审展示身份）、确切父版、正式锚（如有）、
 * 绑定修订 pin（如有）、当前章留下给下一章的最少逐人片段、原授权与代次、全记录校验和。
 * 不复制旧原文、弃稿、会话、人物档案或整套历史。
 *
 * 所有访问先核真实根会话、当前工作目录、规范目录与工作区身份；commit 在宿主队列内完成
 * expected 全量比较、stillValid 复核与代次 +1 的 CAS 替换；失败/不确定态不重试。
 */
import { createHash, randomUUID } from 'node:crypto';
import { parseDialogueVersion } from '../../domain/full-cast-dialogue.js';
import { PROJECT_INDEX_PATH, joinPath, normalizeProjectDir, parseProjectIndex, tipOfBranch, } from '../../domain/project.js';
import { TRIAL_CONSENT_VERSION, TRIAL_ERROR_CONFLICT, TRIAL_ERROR_STALE, TRIAL_ERROR_UNAVAILABLE, TRIAL_LINE, TRIAL_RECORD_VERSION, TRIAL_REVISION_PATTERN, } from '../../application/trial-progress-contract.js';
import { callContext, requireRuntime } from './tools.js';
/* ------------------------------------------------------------------ */
/* 常量                                                                */
/* ------------------------------------------------------------------ */
/** 连续书位记录版本；与 v1 首章记录严格区分。 */
export const CONTINUITY_RECORD_VERSION = 2;
/** 未绑定资料的 edition.world / edition.anchors 哨兵（来自冻结契约）。 */
export const UNBOUND = 'unbound';
export const TRIAL_QUESTION_FORMAL = 'trial-chapter-formal';
export const FORMAL_FROM_HERE = '从这里试读';
export const FORMAL_CANCEL = '取消';
const MAX_KEY_LENGTH = 2048;
const MAX_TITLE_LENGTH = 200;
const MAX_TEXT_LENGTH = 1_000_000;
const MAX_PIN_LENGTH = 2048;
const CONTROL_PATTERN = /[\p{Cc}\u2028\u2029]/u;
const CARRY_KINDS = ['said', 'did', 'heard', 'half_heard', 'saw'];
const RECORD_KEYS = [
    'recordVersion', 'bookId', 'workspaceId', 'canonicalDirDigest', 'trialLine', 'consentVersion',
    'grantedAtIso', 'origin', 'formal', 'chapter', 'pin', 'carry', 'revisionCount', 'checksum',
];
const RECORD_OPTIONAL_KEYS = ['speech'];
const EDITION_KEYS = ['workspace', 'book', 'line', 'version', 'world', 'anchors'];
const CHAPTER_KEYS = ['edition', 'order', 'parent', 'title', 'text', 'revision', 'draft', 'review', 'card'];
const FORMAL_KEYS = [
    'projectId', 'branchId', 'chapterId', 'order', 'title', 'revisionId', 'file', 'parentRevision',
];
const PIN_KEYS = ['world', 'anchors'];
const CARRY_REQUIRED_KEYS = ['holder', 'kind', 'fragment', 'offset'];
const CARRY_OPTIONAL_KEYS = ['recognizedFrom'];
const RECORD_PAYLOAD_VERSION = 'writing-trial-book-record-v2';
const LEGACY_EDITION_PAYLOAD_VERSION = 'writing-trial-book-legacy-edition-v1';
const FORMAL_EDITION_PAYLOAD_VERSION = 'writing-trial-book-formal-edition-v1';
const FORMAL_IDENTITY_PAYLOAD_VERSION = 'writing-trial-book-formal-identity-v1';
/* ------------------------------------------------------------------ */
/* 基础判定                                                            */
/* ------------------------------------------------------------------ */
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
function hasExactKeys(value, keys, optional = []) {
    const actual = Object.keys(value);
    return keys.every(key => Object.hasOwn(value, key))
        && actual.every(key => keys.includes(key) || optional.includes(key));
}
function isNonEmptyString(value) {
    return typeof value === 'string' && value.length > 0;
}
function isRevision(value) {
    return typeof value === 'string' && TRIAL_REVISION_PATTERN.test(value);
}
/** 与 series-chapter 的键规则一致：非空、限长、首尾无空白、无控制/行分隔字符。 */
function isCleanKey(value) {
    if (typeof value !== 'string')
        return false;
    if (value.length === 0 || value.length > MAX_KEY_LENGTH)
        return false;
    if (value.trim() !== value)
        return false;
    return !CONTROL_PATTERN.test(value);
}
function sha256Hex(text) {
    return createHash('sha256').update(text, 'utf8').digest('hex');
}
function revisionOf(text) {
    return `sha256:${sha256Hex(text)}`;
}
function normalizeChapterText(text) {
    return text.replace(/\r\n?/gu, '\n');
}
function fail(code) {
    return { ok: false, code };
}
export function isContinuityRecord(value) {
    return isPlainRecord(value) && value.recordVersion === CONTINUITY_RECORD_VERSION;
}
export function isLegacyRecord(value) {
    return isPlainRecord(value) && value.recordVersion === TRIAL_RECORD_VERSION;
}
/* ------------------------------------------------------------------ */
/* 字段读取                                                            */
/* ------------------------------------------------------------------ */
function acceptEdition(value) {
    if (!isPlainRecord(value) || !hasExactKeys(value, EDITION_KEYS))
        return undefined;
    const workspace = value.workspace;
    const book = value.book;
    const line = value.line;
    const version = value.version;
    const world = value.world;
    const anchors = value.anchors;
    if (!isCleanKey(workspace) || !isCleanKey(book) || !isCleanKey(line)
        || !isCleanKey(version) || !isCleanKey(world) || !isCleanKey(anchors))
        return undefined;
    return { workspace, book, line, version, world, anchors };
}
function acceptChapter(value) {
    if (!isPlainRecord(value) || !hasExactKeys(value, CHAPTER_KEYS))
        return undefined;
    const edition = acceptEdition(value.edition);
    if (edition === undefined)
        return undefined;
    const order = value.order;
    if (typeof order !== 'number' || !Number.isSafeInteger(order) || order < 1)
        return undefined;
    const parentRaw = value.parent;
    let parent;
    if (order === 1) {
        if (parentRaw !== null)
            return undefined;
        parent = null;
    }
    else {
        if (!isCleanKey(parentRaw))
            return undefined;
        parent = parentRaw;
    }
    const title = value.title;
    if (typeof title !== 'string' || title.length === 0 || title.length > MAX_TITLE_LENGTH
        || title.trim().length === 0 || CONTROL_PATTERN.test(title))
        return undefined;
    const text = value.text;
    if (typeof text !== 'string' || text.length === 0 || text.length > MAX_TEXT_LENGTH
        || text.trim().length === 0)
        return undefined;
    const revision = value.revision;
    if (!isRevision(revision))
        return undefined;
    const draft = value.draft;
    const review = value.review;
    const card = value.card;
    if (!isCleanKey(draft) || !isCleanKey(review) || !isCleanKey(card))
        return undefined;
    if (order > 1 && (parent === edition.version || parent === revision))
        return undefined;
    return { edition, order, parent, title, text, revision, draft, review, card };
}
function isPinValue(value) {
    return isNonEmptyString(value) && value.length <= MAX_PIN_LENGTH
        && value.trim() === value && !CONTROL_PATTERN.test(value) && value !== UNBOUND;
}
function readPin(value) {
    if (value === null)
        return { ok: true, value: null };
    if (!isPlainRecord(value) || !hasExactKeys(value, PIN_KEYS))
        return { ok: false };
    const world = value.world;
    const anchors = value.anchors;
    if (!isPinValue(world) || !isPinValue(anchors))
        return { ok: false };
    return { ok: true, value: { world, anchors } };
}
function readFormal(value) {
    if (value === null)
        return { ok: true, value: null };
    if (!isPlainRecord(value) || !hasExactKeys(value, FORMAL_KEYS))
        return { ok: false };
    const projectId = value.projectId;
    const branchId = value.branchId;
    const chapterId = value.chapterId;
    const order = value.order;
    const title = value.title;
    const revisionId = value.revisionId;
    const file = value.file;
    const parentRevision = value.parentRevision;
    if (!isNonEmptyString(projectId) || !isNonEmptyString(branchId) || !isNonEmptyString(chapterId)
        || typeof order !== 'number' || !Number.isSafeInteger(order) || order < 1
        || typeof title !== 'string' || title.length === 0 || title.length > MAX_TITLE_LENGTH
        || title.trim().length === 0 || CONTROL_PATTERN.test(title)
        || !isRevision(revisionId) || !isCleanKey(file))
        return { ok: false };
    if (order === 1) {
        if (parentRevision !== null)
            return { ok: false };
    }
    else if (!isRevision(parentRevision)) {
        return { ok: false };
    }
    return { ok: true, value: { projectId, branchId, chapterId, order, title, revisionId, file, parentRevision } };
}
function acceptCarry(value) {
    if (!Array.isArray(value))
        return undefined;
    const out = [];
    for (const item of value) {
        if (!isPlainRecord(item))
            return undefined;
        const keys = Object.keys(item);
        if (!CARRY_REQUIRED_KEYS.every(key => Object.hasOwn(item, key)))
            return undefined;
        if (keys.some(key => !CARRY_REQUIRED_KEYS.includes(key)
            && !CARRY_OPTIONAL_KEYS.includes(key)))
            return undefined;
        const holder = item.holder;
        const kind = item.kind;
        const fragment = item.fragment;
        const offset = item.offset;
        if (typeof holder !== 'string' || holder.length === 0 || holder.length > MAX_KEY_LENGTH
            || CONTROL_PATTERN.test(holder))
            return undefined;
        if (typeof kind !== 'string' || !CARRY_KINDS.includes(kind))
            return undefined;
        if (typeof fragment !== 'string' || fragment.length === 0 || fragment.length > MAX_TEXT_LENGTH)
            return undefined;
        if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0)
            return undefined;
        if (Object.hasOwn(item, 'recognizedFrom')) {
            const recognizedFrom = item.recognizedFrom;
            if (typeof recognizedFrom !== 'string' || recognizedFrom.length === 0
                || recognizedFrom.length > MAX_KEY_LENGTH || CONTROL_PATTERN.test(recognizedFrom))
                return undefined;
            out.push({ holder, kind: kind, fragment, offset, recognizedFrom });
        }
        else {
            out.push({ holder, kind: kind, fragment, offset });
        }
    }
    return out;
}
function clonePin(pin) {
    return pin === null ? null : { world: pin.world, anchors: pin.anchors };
}
function cloneCarry(carry) {
    return carry.map(item => (item.recognizedFrom === undefined
        ? { holder: item.holder, kind: item.kind, fragment: item.fragment, offset: item.offset }
        : { holder: item.holder, kind: item.kind, fragment: item.fragment, offset: item.offset, recognizedFrom: item.recognizedFrom }));
}
function cloneSpeech(speech) {
    return speech === undefined ? undefined : parseDialogueVersion(speech);
}
function cloneFormal(formal) {
    return formal === null ? null : {
        projectId: formal.projectId,
        branchId: formal.branchId,
        chapterId: formal.chapterId,
        order: formal.order,
        title: formal.title,
        revisionId: formal.revisionId,
        file: formal.file,
        parentRevision: formal.parentRevision,
    };
}
function cloneChapter(chapter) {
    return {
        edition: {
            workspace: chapter.edition.workspace,
            book: chapter.edition.book,
            line: chapter.edition.line,
            version: chapter.edition.version,
            world: chapter.edition.world,
            anchors: chapter.edition.anchors,
        },
        order: chapter.order,
        parent: chapter.parent,
        title: chapter.title,
        text: chapter.text,
        revision: chapter.revision,
        draft: chapter.draft,
        review: chapter.review,
        card: chapter.card,
    };
}
/** carry 的逐条片段必须逐字落在冻结正文的 offset 上（不猜首处、不改写）。 */
function carryMatchesText(carry, text) {
    for (const item of carry) {
        if (item.offset + item.fragment.length > text.length)
            return false;
        if (text.slice(item.offset, item.offset + item.fragment.length) !== item.fragment)
            return false;
    }
    return true;
}
/* ------------------------------------------------------------------ */
/* 记录编解码与校验                                                    */
/* ------------------------------------------------------------------ */
function checksumPayload(record) {
    return JSON.stringify({
        v: RECORD_PAYLOAD_VERSION,
        recordVersion: record.recordVersion,
        bookId: record.bookId,
        workspaceId: record.workspaceId,
        canonicalDirDigest: record.canonicalDirDigest,
        trialLine: record.trialLine,
        consentVersion: record.consentVersion,
        grantedAtIso: record.grantedAtIso,
        origin: record.origin,
        formal: record.formal === null ? null : {
            projectId: record.formal.projectId,
            branchId: record.formal.branchId,
            chapterId: record.formal.chapterId,
            order: record.formal.order,
            title: record.formal.title,
            revisionId: record.formal.revisionId,
            file: record.formal.file,
            parentRevision: record.formal.parentRevision,
        },
        chapter: {
            edition: {
                workspace: record.chapter.edition.workspace,
                book: record.chapter.edition.book,
                line: record.chapter.edition.line,
                version: record.chapter.edition.version,
                world: record.chapter.edition.world,
                anchors: record.chapter.edition.anchors,
            },
            order: record.chapter.order,
            parent: record.chapter.parent,
            title: record.chapter.title,
            text: record.chapter.text,
            revision: record.chapter.revision,
            draft: record.chapter.draft,
            review: record.chapter.review,
            card: record.chapter.card,
        },
        pin: record.pin === null ? null : { world: record.pin.world, anchors: record.pin.anchors },
        carry: record.carry.map(item => ({
            holder: item.holder,
            kind: item.kind,
            fragment: item.fragment,
            offset: item.offset,
            ...(item.recognizedFrom === undefined ? {} : { recognizedFrom: item.recognizedFrom }),
        })),
        ...(record.speech === undefined ? {} : { speech: record.speech }),
        revisionCount: record.revisionCount,
    });
}
export function continuityChecksum(record) {
    return revisionOf(checksumPayload(record));
}
/** 存储打开时的 v2 严格结构解析；校验和只核形状，语义在 verifyContinuityBookRecord 核。 */
export function parseContinuityRecord(value) {
    const corrupt = () => { throw new Error('试读进度记录损坏'); };
    if (!isPlainRecord(value) || !hasExactKeys(value, RECORD_KEYS, RECORD_OPTIONAL_KEYS))
        return corrupt();
    if (value.recordVersion !== CONTINUITY_RECORD_VERSION)
        return corrupt();
    const bookId = value.bookId;
    const workspaceId = value.workspaceId;
    const canonicalDirDigest = value.canonicalDirDigest;
    const trialLine = value.trialLine;
    const consentVersion = value.consentVersion;
    const grantedAtIso = value.grantedAtIso;
    const origin = value.origin;
    const revisionCount = value.revisionCount;
    const checksum = value.checksum;
    if (!isNonEmptyString(bookId) || !isNonEmptyString(workspaceId) || !isNonEmptyString(canonicalDirDigest)
        || trialLine !== TRIAL_LINE || typeof consentVersion !== 'number' || !Number.isInteger(consentVersion)
        || consentVersion < 1 || !isNonEmptyString(grantedAtIso)
        || (origin !== 'opening' && origin !== 'formal')
        || typeof revisionCount !== 'number' || !Number.isSafeInteger(revisionCount) || revisionCount < 0
        || !isRevision(checksum))
        return corrupt();
    const formalResult = readFormal(value.formal);
    if (!formalResult.ok)
        return corrupt();
    const pinResult = readPin(value.pin);
    if (!pinResult.ok)
        return corrupt();
    const chapter = acceptChapter(value.chapter);
    if (chapter === undefined)
        return corrupt();
    const carry = acceptCarry(value.carry);
    if (carry === undefined)
        return corrupt();
    let speech;
    if (Object.hasOwn(value, 'speech')) {
        speech = parseDialogueVersion(value.speech);
        if (speech === undefined)
            return corrupt();
    }
    return {
        recordVersion: CONTINUITY_RECORD_VERSION,
        bookId,
        workspaceId,
        canonicalDirDigest,
        trialLine,
        consentVersion,
        grantedAtIso,
        origin,
        formal: formalResult.value,
        chapter,
        pin: pinResult.value,
        carry,
        ...(speech === undefined ? {} : { speech }),
        revisionCount,
        checksum,
    };
}
/** 只组装并封口新记录；调用方负责传入已核字段。 */
export function buildContinuityRecord(base) {
    const valid = parseContinuityRecord({ ...base, checksum: revisionOf('pending') });
    const baseValid = {
        recordVersion: CONTINUITY_RECORD_VERSION,
        bookId: valid.bookId,
        workspaceId: valid.workspaceId,
        canonicalDirDigest: valid.canonicalDirDigest,
        trialLine: valid.trialLine,
        consentVersion: valid.consentVersion,
        grantedAtIso: valid.grantedAtIso,
        origin: valid.origin,
        formal: valid.formal,
        chapter: valid.chapter,
        pin: valid.pin,
        carry: valid.carry,
        ...(valid.speech === undefined ? {} : { speech: valid.speech }),
        revisionCount: valid.revisionCount,
    };
    return { ...baseValid, checksum: continuityChecksum(baseValid) };
}
/** v1 记录的稳定版号：只由已核来源身份产生，不含 pin、代次或记录校验和。 */
function legacyEditionVersion(record) {
    const selected = record.selected;
    const payload = JSON.stringify([
        LEGACY_EDITION_PAYLOAD_VERSION,
        record.workspaceId,
        record.bookId,
        record.trialLine,
        selected.sessionId,
        selected.draftId,
        selected.reviewCallId,
        selected.previewCallId,
        selected.revision,
    ]);
    return revisionOf(payload);
}
function legacyChapter(record) {
    return {
        edition: {
            workspace: record.workspaceId,
            book: record.bookId,
            line: record.trialLine,
            version: legacyEditionVersion(record),
            world: UNBOUND,
            anchors: UNBOUND,
        },
        order: 1,
        parent: null,
        title: record.selected.chapterTitle,
        text: record.selected.text,
        revision: record.selected.revision,
        draft: record.selected.draftId,
        review: record.selected.reviewCallId,
        card: record.selected.previewCallId,
    };
}
/**
 * 旧 v1 首章 → CurrentBook（只读映射，不写回、不补字段）。
 * 保留实际稿审/展示身份：draftId/reviewCallId/previewCallId；稳定版号由已核来源确定性导出。
 */
export function legacyToCurrentBook(record) {
    if (!Number.isSafeInteger(record.revisionCount) || record.revisionCount < 0)
        return undefined;
    const chapter = acceptChapter(legacyChapter(record));
    if (chapter === undefined)
        return undefined;
    let speech;
    if (Object.hasOwn(record, 'speech')) {
        speech = parseDialogueVersion(record.speech);
        if (speech === undefined)
            return undefined;
    }
    return {
        selected: { generation: record.revisionCount, chapter }, pin: null, carry: [],
        ...(speech === undefined ? {} : { speech }),
    };
}
/** v1 记录升级为 v2 基础字段（首绑 attach / 首次 advance 用；不写回 v1）。 */
function baseFromLegacy(record, chapter) {
    return {
        recordVersion: CONTINUITY_RECORD_VERSION,
        bookId: record.bookId,
        workspaceId: record.workspaceId,
        canonicalDirDigest: record.canonicalDirDigest,
        trialLine: record.trialLine,
        consentVersion: record.consentVersion,
        grantedAtIso: record.grantedAtIso,
        origin: 'opening',
        formal: null,
        chapter: cloneChapter(chapter),
        pin: null,
        carry: [],
        ...(record.speech === undefined ? {} : { speech: cloneSpeech(record.speech) }),
        revisionCount: record.revisionCount,
    };
}
export function toCurrentBook(record) {
    return {
        selected: { generation: record.revisionCount, chapter: cloneChapter(record.chapter) },
        pin: clonePin(record.pin),
        carry: cloneCarry(record.carry),
        ...(record.speech === undefined ? {} : { speech: cloneSpeech(record.speech) }),
    };
}
/**
 * v2 记录的语义校验：绑定、校验和、正文 revision、父版/章序、pin 与 edition 一致、
 * 正式锚记录自洽、逐人片段在正文内。正式锚对正式索引的复核是异步的，另行执行。
 */
export function verifyContinuityBookRecord(raw, binding, expectedKey) {
    let record;
    try {
        record = parseContinuityRecord(raw);
    }
    catch {
        return fail('invalid');
    }
    if (record.recordVersion !== CONTINUITY_RECORD_VERSION)
        return fail('invalid');
    if (!isNonEmptyString(record.bookId) || !isNonEmptyString(record.grantedAtIso))
        return fail('invalid');
    if (expectedKey !== undefined && record.bookId !== expectedKey)
        return fail('stale');
    if (record.workspaceId !== binding.workspaceId || record.canonicalDirDigest !== binding.canonicalDirDigest) {
        return fail('stale');
    }
    if (record.trialLine !== TRIAL_LINE || binding.trialLine !== TRIAL_LINE)
        return fail('stale');
    if (!Number.isSafeInteger(binding.consentVersion) || binding.consentVersion < 1
        || record.consentVersion !== binding.consentVersion || record.consentVersion !== TRIAL_CONSENT_VERSION) {
        return fail('stale');
    }
    const { checksum, ...base } = record;
    if (checksum !== continuityChecksum(base))
        return fail('invalid');
    if (revisionOf(record.chapter.text) !== record.chapter.revision)
        return fail('stale');
    // edition.world/anchors 必须与 pin 状态严格一致；未绑定用 unbound，已绑定用 pin 两项。
    const world = record.chapter.edition.world;
    const anchors = record.chapter.edition.anchors;
    if (record.pin === null) {
        if (world !== UNBOUND || anchors !== UNBOUND)
            return fail('invalid');
    }
    else {
        if (world !== record.pin.world || anchors !== record.pin.anchors
            || world === UNBOUND || anchors === UNBOUND)
            return fail('invalid');
    }
    // 来源与正式锚/章序必须自洽。
    const edition = record.chapter.edition;
    if (edition.workspace !== record.workspaceId || edition.book !== record.bookId
        || edition.line !== record.trialLine)
        return fail('invalid');
    if (edition.version === record.chapter.revision)
        return fail('invalid');
    if (record.origin === 'formal') {
        const formal = record.formal;
        if (formal === null || record.chapter.order < formal.order)
            return fail('invalid');
        if (formal.order === 1) {
            if (formal.parentRevision !== null)
                return fail('invalid');
        }
        else if (!isRevision(formal.parentRevision)) {
            return fail('invalid');
        }
        // 尚未推进时，当前章必须就是正式锚；推进后只核正式锚本身与当前章序不倒退。
        if (record.chapter.order === formal.order) {
            if (record.chapter.parent !== formal.parentRevision)
                return fail('invalid');
            if (record.chapter.title !== formal.title || record.chapter.revision !== formal.revisionId)
                return fail('invalid');
        }
    }
    else if (record.origin === 'opening') {
        if (record.formal !== null)
            return fail('invalid');
    }
    else {
        return fail('invalid');
    }
    if (record.origin === 'opening' && record.chapter.order === 1 && record.chapter.parent !== null)
        return fail('invalid');
    if (!carryMatchesText(record.carry, record.chapter.text))
        return fail('invalid');
    return { ok: true, value: toCurrentBook(record) };
}
/* ------------------------------------------------------------------ */
/* 正式索引与接点                                                      */
/* ------------------------------------------------------------------ */
async function readFormalIndex(workspace, projectDir) {
    let read;
    try {
        read = await workspace.readText(joinPath(projectDir, PROJECT_INDEX_PATH));
    }
    catch {
        return fail('unavailable');
    }
    if (!read.ok) {
        if (read.code === 'not_found')
            return fail('missing');
        if (read.code === 'io')
            return fail('unavailable');
        return fail('stale');
    }
    let raw;
    try {
        raw = JSON.parse(read.text);
    }
    catch {
        return fail('stale');
    }
    const parsed = parseProjectIndex(raw);
    if (!parsed.ok)
        return fail('stale');
    return { ok: true, value: parsed.index };
}
/**
 * 收集各支线当前接点（tipOfBranch）并通过原文校验的候选；没有可核原文的接点不提供。
 * 同一支线只有当前接点，不会把旧章当成“接点”。
 */
async function collectFormalCandidates(workspace, projectDir, index) {
    const candidates = [];
    let hadTip = false;
    for (const branch of index.branches) {
        const tip = tipOfBranch(index, branch.id);
        if (tip === undefined)
            continue;
        hadTip = true;
        if (tip.title.length > MAX_TITLE_LENGTH || tip.title.trim().length === 0
            || CONTROL_PATTERN.test(tip.title) || !isCleanKey(tip.file))
            continue;
        let parentRevision = null;
        if (tip.order > 1) {
            const previous = index.chapters.find(chapter => chapter.branchId === tip.branchId
                && chapter.order === tip.order - 1);
            if (previous === undefined)
                continue;
            parentRevision = previous.revisionId;
        }
        let read;
        try {
            read = await workspace.readText(joinPath(projectDir, tip.file));
        }
        catch {
            continue;
        }
        if (!read.ok)
            continue;
        const text = normalizeChapterText(read.text);
        if (revisionOf(text) !== tip.revisionId)
            continue;
        if (text.length === 0 || text.length > MAX_TEXT_LENGTH || text.trim().length === 0)
            continue;
        candidates.push({
            projectId: index.projectId,
            branchId: branch.id,
            branchTitle: branch.title,
            chapterId: tip.id,
            order: tip.order,
            title: tip.title,
            revisionId: tip.revisionId,
            file: tip.file,
            parentRevision,
            text,
        });
    }
    return { candidates, hadTip };
}
/**
 * 等待后/写入前重核：索引仍有效、接点仍是同支 tip、章序/标题/修订/文件与题面一致、
 * 原文已重新读回且逐字哈希仍等于 revisionId、确切父版（前章 revisionId）未变。
 */
async function reloadFormalCandidate(workspace, projectDir, chosen) {
    const indexResult = await readFormalIndex(workspace, projectDir);
    if (!indexResult.ok)
        return indexResult;
    const index = indexResult.value;
    if (index.projectId !== chosen.projectId)
        return fail('stale');
    const branch = index.branches.find(item => item.id === chosen.branchId);
    if (branch === undefined)
        return fail('stale');
    const chapter = index.chapters.find(item => item.id === chosen.chapterId);
    if (chapter === undefined || chapter.branchId !== chosen.branchId || chapter.order !== chosen.order
        || chapter.title !== chosen.title || chapter.revisionId !== chosen.revisionId
        || chapter.file !== chosen.file)
        return fail('stale');
    const tip = tipOfBranch(index, chosen.branchId);
    if (tip === undefined || tip.id !== chosen.chapterId)
        return fail('stale');
    let parentRevision = null;
    if (chosen.order > 1) {
        const previous = index.chapters.find(item => item.branchId === chosen.branchId
            && item.order === chosen.order - 1);
        if (previous === undefined || previous.revisionId !== chosen.parentRevision)
            return fail('stale');
        parentRevision = previous.revisionId;
    }
    else if (chosen.parentRevision !== null) {
        return fail('stale');
    }
    let read;
    try {
        read = await workspace.readText(joinPath(projectDir, chapter.file));
    }
    catch {
        return fail('unavailable');
    }
    if (!read.ok)
        return fail(read.code === 'io' ? 'unavailable' : 'stale');
    const text = normalizeChapterText(read.text);
    if (revisionOf(text) !== chapter.revisionId)
        return fail('stale');
    return {
        ok: true,
        value: {
            projectId: index.projectId,
            branchId: branch.id,
            branchTitle: branch.title,
            chapterId: chapter.id,
            order: chapter.order,
            title: chapter.title,
            revisionId: chapter.revisionId,
            file: chapter.file,
            parentRevision,
            text,
        },
    };
}
/**
 * 每条 current/commit 都重核已登记的正式锚：同项目同支、仍是接点、章序/身份/修订/文件
 * 未变、原文哈希仍等于 revisionId、确切父版未变。任何漂移一律拒绝，不改接、不篡改正式记录。
 */
async function verifyFormalAnchor(workspace, projectDir, formal) {
    const indexResult = await readFormalIndex(workspace, projectDir);
    if (!indexResult.ok)
        return false;
    const index = indexResult.value;
    if (index.projectId !== formal.projectId)
        return false;
    if (!index.branches.some(branch => branch.id === formal.branchId))
        return false;
    const chapter = index.chapters.find(item => item.id === formal.chapterId);
    if (chapter === undefined || chapter.branchId !== formal.branchId || chapter.order !== formal.order
        || chapter.title !== formal.title || chapter.revisionId !== formal.revisionId
        || chapter.file !== formal.file)
        return false;
    const tip = tipOfBranch(index, formal.branchId);
    if (tip === undefined || tip.id !== formal.chapterId)
        return false;
    if (formal.order === 1) {
        if (formal.parentRevision !== null)
            return false;
    }
    else {
        const previous = index.chapters.find(item => item.branchId === formal.branchId
            && item.order === formal.order - 1);
        if (previous === undefined || previous.revisionId !== formal.parentRevision)
            return false;
    }
    let read;
    try {
        read = await workspace.readText(joinPath(projectDir, chapter.file));
    }
    catch {
        return false;
    }
    if (!read.ok)
        return false;
    return revisionOf(normalizeChapterText(read.text)) === formal.revisionId;
}
/* ------------------------------------------------------------------ */
/* 作用域与访问上下文                                                  */
/* ------------------------------------------------------------------ */
/**
 * 与 openingScope 相同的目录/作用域核验，但不因 `.writing/project.json` 存在而拒绝：
 * 书位访问需要同时覆盖未登记首章与已登记正式接点；是否允许某动作由调用方按 action 判。
 */
export async function resolveBookScope(callCtx, dir) {
    const project = normalizeProjectDir(dir);
    if (!project.ok || project.path.split('/').some(part => part.toLowerCase() === '.writing')) {
        return fail('invalid');
    }
    let root;
    let target;
    try {
        root = await callCtx.workspace.identityOf('.');
        target = await callCtx.workspace.identityOf(project.path);
    }
    catch {
        return fail('unavailable');
    }
    if (!root.ok || !target.ok
        || (target.identity !== root.identity
            && !target.identity.startsWith(`${root.identity.replace(/\/+$/u, '')}/`))) {
        return fail('invalid');
    }
    const canonicalRelative = target.identity.slice(root.identity.length).split('/');
    if (canonicalRelative.some(part => part.toLowerCase() === '.writing'))
        return fail('invalid');
    let projectStat;
    try {
        projectStat = await callCtx.workspace.stat(project.path);
    }
    catch {
        return fail('unavailable');
    }
    if (!projectStat.ok || !projectStat.exists || projectStat.kind !== 'directory')
        return fail('invalid');
    return {
        ok: true,
        value: {
            key: JSON.stringify([callCtx.sessionId, root.identity, target.identity]),
            projectDir: project.path,
            projectIdentity: target.identity,
        },
    };
}
function matchingRows(books, scope, selection) {
    const found = [];
    for (const [key, record] of books.entries()) {
        const raw = record;
        if (!isPlainRecord(raw))
            continue;
        const workspaceId = raw.workspaceId;
        const digest = raw.canonicalDirDigest;
        if (typeof workspaceId !== 'string' || typeof digest !== 'string')
            continue;
        if (digest === selection.dirDigest(workspaceId, scope.projectIdentity))
            found.push({ key, record: raw });
    }
    return found;
}
function storageCode(error) {
    if (error === null || error === undefined || typeof error !== 'object')
        return 'unavailable';
    const code = error.code;
    if (code === TRIAL_ERROR_CONFLICT)
        return 'conflict';
    if (code === TRIAL_ERROR_STALE)
        return 'stale';
    if (code === TRIAL_ERROR_UNAVAILABLE)
        return 'unavailable';
    return 'unavailable';
}
function acceptSourcePin(value) {
    if (!isPlainRecord(value) || !hasExactKeys(value, PIN_KEYS))
        return { ok: false };
    const world = value.world;
    const anchors = value.anchors;
    if (!isPinValue(world) || !isPinValue(anchors))
        return { ok: false };
    return { ok: true, value: { world, anchors } };
}
/** expected 必须原样来自本模块返回的 CurrentBook；先严格认形再全量深比。 */
function acceptCurrentBook(value) {
    if (!isPlainRecord(value) || !hasExactKeys(value, ['selected', 'pin', 'carry'], ['speech']))
        return undefined;
    const selected = value.selected;
    if (!isPlainRecord(selected) || !hasExactKeys(selected, ['generation', 'chapter']))
        return undefined;
    const generation = selected.generation;
    if (typeof generation !== 'number' || !Number.isSafeInteger(generation) || generation < 0)
        return undefined;
    const chapter = acceptChapter(selected.chapter);
    if (chapter === undefined)
        return undefined;
    const pinResult = readPin(value.pin);
    if (!pinResult.ok)
        return undefined;
    const carry = acceptCarry(value.carry);
    if (carry === undefined)
        return undefined;
    if (!carryMatchesText(carry, chapter.text))
        return undefined;
    let speech;
    if (Object.hasOwn(value, 'speech')) {
        speech = parseDialogueVersion(value.speech);
        if (speech === undefined)
            return undefined;
    }
    return {
        selected: { generation, chapter }, pin: pinResult.value, carry,
        ...(speech === undefined ? {} : { speech }),
    };
}
function canonicalJson(value) {
    if (value === null || typeof value !== 'object')
        return JSON.stringify(value) ?? 'undefined';
    if (Array.isArray(value))
        return `[${value.map(item => canonicalJson(item)).join(',')}]`;
    const record = value;
    const keys = Object.keys(record).sort();
    return `{${keys.map(key => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
}
function sameCurrentBook(left, right) {
    return canonicalJson(left) === canonicalJson(right);
}
export function sameStoredRecord(left, right) {
    return canonicalJson(left) === canonicalJson(right);
}
function acceptBookChange(value) {
    if (!isPlainRecord(value))
        return undefined;
    const kind = value.kind;
    if (kind === 'attach') {
        if (!hasExactKeys(value, ['kind', 'pin']))
            return undefined;
        const pin = acceptSourcePin(value.pin);
        if (!pin.ok)
            return undefined;
        return { kind: 'attach', pin: pin.value };
    }
    if (kind === 'advance') {
        if (!hasExactKeys(value, ['kind', 'child', 'carry'], ['speech']))
            return undefined;
        const child = acceptChapter(value.child);
        if (child === undefined)
            return undefined;
        const carry = acceptCarry(value.carry);
        if (carry === undefined)
            return undefined;
        if (!carryMatchesText(carry, child.text))
            return undefined;
        let speech;
        if (Object.hasOwn(value, 'speech')) {
            speech = parseDialogueVersion(value.speech);
            if (speech === undefined)
                return undefined;
        }
        return { kind: 'advance', child, carry, ...(speech === undefined ? {} : { speech }) };
    }
    return undefined;
}
function childIdentityValid(parent, child) {
    if (child.order !== parent.order + 1)
        return false;
    if (child.parent !== parent.edition.version)
        return false;
    if (child.edition.workspace !== parent.edition.workspace)
        return false;
    if (child.edition.book !== parent.edition.book)
        return false;
    if (child.edition.line !== parent.edition.line)
        return false;
    if (child.edition.world !== parent.edition.world)
        return false;
    if (child.edition.anchors !== parent.edition.anchors)
        return false;
    if (child.edition.version === parent.edition.version)
        return false;
    if (child.edition.version === child.revision)
        return false;
    if (child.draft === parent.draft || child.review === parent.review || child.card === parent.card)
        return false;
    if (child.draft === child.review || child.draft === child.card || child.review === child.card)
        return false;
    return revisionOf(child.text) === child.revision;
}
function formalEditionVersion(candidate) {
    return revisionOf(JSON.stringify([
        FORMAL_EDITION_PAYLOAD_VERSION,
        candidate.projectId,
        candidate.branchId,
        candidate.chapterId,
        candidate.order,
        candidate.revisionId,
    ]));
}
function formalKey(prefix, candidate) {
    const digest = sha256Hex(JSON.stringify([
        FORMAL_IDENTITY_PAYLOAD_VERSION,
        prefix,
        candidate.projectId,
        candidate.branchId,
        candidate.chapterId,
        candidate.order,
        candidate.revisionId,
    ]));
    return `${prefix}-${digest.slice(0, 32)}`;
}
function formalRecord(candidate, bookId, workspaceId, digest) {
    const edition = {
        workspace: workspaceId,
        book: bookId,
        line: TRIAL_LINE,
        version: formalEditionVersion(candidate),
        world: UNBOUND,
        anchors: UNBOUND,
    };
    const chapter = {
        edition,
        order: candidate.order,
        parent: candidate.order === 1 ? null : candidate.parentRevision,
        title: candidate.title,
        text: candidate.text,
        revision: candidate.revisionId,
        draft: formalKey('formal-draft', candidate),
        review: formalKey('formal-review', candidate),
        card: formalKey('formal-card', candidate),
    };
    return {
        recordVersion: CONTINUITY_RECORD_VERSION,
        bookId,
        workspaceId,
        canonicalDirDigest: digest,
        trialLine: TRIAL_LINE,
        consentVersion: TRIAL_CONSENT_VERSION,
        grantedAtIso: new Date().toISOString(),
        origin: 'formal',
        formal: {
            projectId: candidate.projectId,
            branchId: candidate.branchId,
            chapterId: candidate.chapterId,
            order: candidate.order,
            title: candidate.title,
            revisionId: candidate.revisionId,
            file: candidate.file,
            parentRevision: candidate.parentRevision,
        },
        chapter,
        pin: null,
        carry: [],
        revisionCount: 1,
    };
}
function formalChoices(candidates) {
    if (candidates.length === 1) {
        const single = candidates[0];
        return single === undefined ? [] : [{ candidate: single, label: FORMAL_FROM_HERE }];
    }
    const bases = candidates.map(candidate => `从《${candidate.branchTitle}》第${candidate.order}章《${candidate.title}》试读`);
    const counts = new Map();
    for (const base of bases)
        counts.set(base, (counts.get(base) ?? 0) + 1);
    return candidates.map((candidate, index) => {
        const base = bases[index] ?? '';
        const label = (counts.get(base) ?? 0) > 1 ? `第${index + 1}处 · ${base}` : base;
        return { candidate, label };
    });
}
function formalQuestion(choices) {
    if (choices.length === 1) {
        const only = choices[0]?.candidate;
        const where = only === undefined ? '' : `正式支线《${only.branchTitle}》的接点：第${only.order}章《${only.title}》。\n`;
        return {
            id: TRIAL_QUESTION_FORMAL,
            question: '要从这个已登记正式接点另起试读吗？',
            detail: `${where}只在本机试读进度里保留以该章原文为起点的当前试读；不采用、不改写正式稿与索引，不删聊天；直至清除。\n取消不写入。`,
            options: [FORMAL_FROM_HERE, FORMAL_CANCEL],
        };
    }
    const listed = choices.map(choice => `〔${choice.label}〕《${choice.candidate.branchTitle}》第${choice.candidate.order}章《${choice.candidate.title}》`).join('\n');
    return {
        id: TRIAL_QUESTION_FORMAL,
        question: '要从哪一处已登记正式接点另起试读？',
        detail: `${listed}\n\n只在本书试读进度里保留所选接点原文为当前试读；不采用、不改写正式稿与索引，不删聊天；直至清除。\n取消不写入。`,
        options: [...choices.map(choice => choice.label), FORMAL_CANCEL],
    };
}
/** 构造 BookAccess；A 的工具运行时把同一个 host/selection/epochs 交给它。 */
export function createContinuityBookAccess(deps) {
    const { ctx, host, selection } = deps;
    const resolveAccess = async (exec, projectDir) => {
        if (deps.isDisposed())
            return { ok: false, code: 'unavailable' };
        if (exec === null || typeof exec !== 'object')
            return { ok: false, code: 'invalid' };
        const agent = exec.agent;
        if (agent === undefined || agent === null || typeof agent !== 'object'
            || agent.session === null || typeof agent.session !== 'object'
            || typeof agent.session.id !== 'string' || agent.session.id.length === 0) {
            return { ok: false, code: 'invalid' };
        }
        if (typeof exec.callId !== 'string' || exec.callId.length === 0 || exec.signal === undefined
            || typeof exec.signal.aborted !== 'boolean')
            return { ok: false, code: 'invalid' };
        if (agent.session.header?.origin === 'subagent')
            return { ok: false, code: 'scope' };
        if (exec.signal.aborted)
            return { ok: false, code: 'declined' };
        let runtime;
        try {
            runtime = requireRuntime(ctx, exec);
        }
        catch {
            return { ok: false, code: 'unavailable' };
        }
        let cwd;
        try {
            cwd = runtime.workingDirectory.get(agent.session);
        }
        catch {
            return { ok: false, code: 'scope' };
        }
        if (typeof cwd !== 'string' || cwd.length === 0)
            return { ok: false, code: 'scope' };
        let callCtx;
        try {
            callCtx = await callContext(runtime);
        }
        catch {
            return { ok: false, code: 'unavailable' };
        }
        if (callCtx.sessionId !== agent.session.id)
            return { ok: false, code: 'scope' };
        if (exec.signal.aborted)
            return { ok: false, code: 'declined' };
        if (!deps.active(agent, cwd, exec.signal))
            return { ok: false, code: 'stale' };
        let cwdAfter;
        try {
            cwdAfter = runtime.workingDirectory.get(agent.session);
        }
        catch {
            return { ok: false, code: 'scope' };
        }
        if (cwdAfter !== cwd)
            return { ok: false, code: 'stale' };
        const scoped = await resolveBookScope(callCtx, projectDir);
        if (!scoped.ok)
            return { ok: false, code: scoped.code };
        let binding;
        try {
            binding = await host.resolveWorkspace(cwd);
        }
        catch {
            return { ok: false, code: 'unavailable' };
        }
        if (binding === undefined)
            return { ok: false, code: 'unavailable' };
        if (binding.status !== 'ok')
            return { ok: false, code: 'stale' };
        if (exec.signal.aborted)
            return { ok: false, code: 'declined' };
        if (!deps.active(agent, cwd, exec.signal))
            return { ok: false, code: 'stale' };
        return { ok: true, value: { agent, cwd, callCtx, scope: scoped.value, binding } };
    };
    const bindingFor = (binding, scope) => ({
        workspaceId: binding.workspaceId,
        canonicalDirDigest: selection.dirDigest(binding.workspaceId, scope.projectIdentity),
        trialLine: TRIAL_LINE,
        consentVersion: TRIAL_CONSENT_VERSION,
    });
    /** 仅比较当前 scope/工作区/active/epoch，不触碰存储队列。 */
    const stillInScope = async (access, startedEpoch, signal) => {
        if (deps.isDisposed())
            return 'unavailable';
        if (signal.aborted)
            return 'declined';
        if (!deps.active(access.agent, access.cwd, signal))
            return 'stale';
        if (deps.epochOf(access.scope.projectIdentity) !== startedEpoch)
            return 'conflict';
        const scoped = await resolveBookScope(access.callCtx, access.scope.projectDir);
        if (!scoped.ok)
            return 'stale';
        if (scoped.value.key !== access.scope.key || scoped.value.projectIdentity !== access.scope.projectIdentity)
            return 'stale';
        let binding;
        try {
            binding = await host.resolveWorkspace(access.cwd);
        }
        catch {
            return 'unavailable';
        }
        if (binding === undefined)
            return 'unavailable';
        if (binding.workspaceId !== access.binding.workspaceId || binding.canonicalPath !== access.binding.canonicalPath
            || binding.status !== 'ok')
            return 'stale';
        if (signal.aborted || deps.isDisposed() || !deps.active(access.agent, access.cwd, signal))
            return 'declined';
        if (deps.epochOf(access.scope.projectIdentity) !== startedEpoch)
            return 'conflict';
        return undefined;
    };
    /** 从一条已匹配的原始存储行还原 CurrentBook 与可写基础字段；不读材料内容。 */
    const decodeRow = async (key, raw, binding, access) => {
        const recordBinding = bindingFor(binding, access.scope);
        if (isContinuityRecord(raw)) {
            const verified = verifyContinuityBookRecord(raw, recordBinding, key);
            if (!verified.ok)
                return verified;
            if (raw.formal !== null) {
                const ok = await verifyFormalAnchor(access.callCtx.workspace, access.scope.projectDir, raw.formal);
                if (!ok)
                    return fail('stale');
            }
            const { checksum: _checksum, ...base } = raw;
            return { ok: true, value: { current: verified.value, base } };
        }
        if (isLegacyRecord(raw)) {
            if (key !== raw.bookId)
                return fail('stale');
            const verified = selection.verifyRecord(raw, recordBinding);
            if ('ok' in verified)
                return fail('stale');
            const legacy = legacyToCurrentBook(raw);
            if (legacy === undefined)
                return fail('invalid');
            return {
                ok: true,
                value: {
                    current: legacy,
                    base: baseFromLegacy(raw, legacy.selected.chapter),
                },
            };
        }
        return fail('invalid');
    };
    const current = async (exec, projectDir) => {
        const accessResult = await resolveAccess(exec, projectDir);
        if (!accessResult.ok)
            return fail(accessResult.code);
        const access = accessResult.value;
        const started = deps.epochOf(access.scope.projectIdentity);
        let rows;
        try {
            rows = await host.withBooks(async (books) => matchingRows(books, access.scope, selection));
        }
        catch (error) {
            return fail(storageCode(error));
        }
        if (rows.length === 0)
            return fail('missing');
        if (rows.length > 1)
            return fail('conflict');
        const found = rows[0];
        if (found === undefined)
            return fail('missing');
        const decoded = await decodeRow(found.key, found.record, access.binding, access);
        if (!decoded.ok)
            return decoded;
        const after = await stillInScope(access, started, exec.signal);
        if (after !== undefined)
            return fail(after);
        return { ok: true, value: decoded.value.current };
    };
    const fromFormal = async (exec, projectDir) => {
        const accessResult = await resolveAccess(exec, projectDir);
        if (!accessResult.ok)
            return fail(accessResult.code);
        const access = accessResult.value;
        const started = deps.epochOf(access.scope.projectIdentity);
        let existing;
        try {
            existing = await host.withBooks(async (books) => matchingRows(books, access.scope, selection));
        }
        catch (error) {
            return fail(storageCode(error));
        }
        if (existing.length > 0)
            return fail('conflict');
        const indexResult = await readFormalIndex(access.callCtx.workspace, access.scope.projectDir);
        if (!indexResult.ok)
            return indexResult;
        const collected = await collectFormalCandidates(access.callCtx.workspace, access.scope.projectDir, indexResult.value);
        if (collected.candidates.length === 0)
            return fail(collected.hadTip ? 'stale' : 'missing');
        const choices = formalChoices(collected.candidates);
        const first = choices[0];
        if (first === undefined)
            return fail('missing');
        const spec = formalQuestion(choices);
        const outcome = await host.askBlocking(spec, access.agent, exec.signal);
        if (outcome.kind === 'unavailable')
            return fail('unavailable');
        if (outcome.kind === 'declined')
            return fail('declined');
        const answer = outcome.answers[0];
        if (answer === undefined)
            return fail('declined');
        if (answer.id !== spec.id || answer.selected.length !== 1)
            return fail('declined');
        const label = answer.selected[0];
        if (label === undefined || label === FORMAL_CANCEL)
            return fail('declined');
        const picked = choices.find(choice => choice.label === label);
        if (picked === undefined)
            return fail('declined');
        const chosen = picked.candidate;
        if (exec.signal.aborted)
            return fail('declined');
        const beforeQueue = await stillInScope(access, started, exec.signal);
        if (beforeQueue !== undefined)
            return fail(beforeQueue);
        let created;
        try {
            const refused = await host.withBooks(async (books) => {
                if (deps.isDisposed())
                    return fail('unavailable');
                if (exec.signal.aborted)
                    return fail('declined');
                if (!deps.active(access.agent, access.cwd, exec.signal))
                    return fail('stale');
                if (deps.epochOf(access.scope.projectIdentity) !== started)
                    return fail('conflict');
                const scoped = await resolveBookScope(access.callCtx, access.scope.projectDir);
                if (!scoped.ok || scoped.value.key !== access.scope.key
                    || scoped.value.projectIdentity !== access.scope.projectIdentity)
                    return fail('stale');
                let bindingNow;
                try {
                    bindingNow = await host.resolveWorkspace(access.cwd);
                }
                catch {
                    return fail('unavailable');
                }
                if (bindingNow === undefined)
                    return fail('unavailable');
                if (bindingNow.workspaceId !== access.binding.workspaceId
                    || bindingNow.canonicalPath !== access.binding.canonicalPath || bindingNow.status !== 'ok') {
                    return fail('stale');
                }
                if (matchingRows(books, access.scope, selection).length > 0)
                    return fail('conflict');
                const refreshed = await reloadFormalCandidate(access.callCtx.workspace, access.scope.projectDir, chosen);
                if (!refreshed.ok)
                    return refreshed;
                const bookId = `trial-${randomUUID()}`;
                const digest = selection.dirDigest(bindingNow.workspaceId, access.scope.projectIdentity);
                if (exec.signal.aborted || deps.isDisposed() || !deps.active(access.agent, access.cwd, exec.signal))
                    return fail('declined');
                const record = buildContinuityRecord(formalRecord(refreshed.value, bookId, bindingNow.workspaceId, digest));
                await books.create(bookId, record);
                created = record;
                deps.advanceEpoch(access.scope.projectIdentity);
                return undefined;
            });
            if (refused !== undefined)
                return refused;
        }
        catch (error) {
            return fail(storageCode(error));
        }
        if (created === undefined)
            return fail('unavailable');
        return { ok: true, value: toCurrentBook(created) };
    };
    const commit = async (exec, projectDir, expected, change, stillValid) => {
        const accessResult = await resolveAccess(exec, projectDir);
        if (!accessResult.ok)
            return fail(accessResult.code);
        const access = accessResult.value;
        const expectedBook = acceptCurrentBook(expected);
        if (expectedBook === undefined)
            return fail('invalid');
        const parsedChange = acceptBookChange(change);
        if (parsedChange === undefined)
            return fail('invalid');
        if (typeof stillValid !== 'function')
            return fail('invalid');
        const started = deps.epochOf(access.scope.projectIdentity);
        let nextBook;
        try {
            const refused = await host.withBooks(async (books) => {
                if (deps.isDisposed())
                    return fail('unavailable');
                if (exec.signal.aborted)
                    return fail('declined');
                if (!deps.active(access.agent, access.cwd, exec.signal))
                    return fail('stale');
                const scoped = await resolveBookScope(access.callCtx, access.scope.projectDir);
                if (!scoped.ok || scoped.value.key !== access.scope.key
                    || scoped.value.projectIdentity !== access.scope.projectIdentity)
                    return fail('stale');
                let bindingNow;
                try {
                    bindingNow = await host.resolveWorkspace(access.cwd);
                }
                catch {
                    return fail('unavailable');
                }
                if (bindingNow === undefined)
                    return fail('unavailable');
                if (bindingNow.workspaceId !== access.binding.workspaceId
                    || bindingNow.canonicalPath !== access.binding.canonicalPath || bindingNow.status !== 'ok') {
                    return fail('stale');
                }
                const rows = matchingRows(books, access.scope, selection);
                if (rows.length === 0)
                    return fail('missing');
                if (rows.length > 1)
                    return fail('conflict');
                const found = rows[0];
                if (found === undefined)
                    return fail('missing');
                const decoded = await decodeRow(found.key, found.record, bindingNow, access);
                if (!decoded.ok)
                    return fail(decoded.code === 'missing' ? 'stale' : decoded.code);
                if (!sameCurrentBook(decoded.value.current, expectedBook))
                    return fail('conflict');
                const base = decoded.value.base;
                let next;
                if (parsedChange.kind === 'attach') {
                    if (decoded.value.current.pin !== null)
                        return fail('conflict');
                    const pin = parsedChange.pin;
                    next = {
                        ...base,
                        chapter: {
                            ...cloneChapter(base.chapter),
                            edition: { ...cloneChapter(base.chapter).edition, world: pin.world, anchors: pin.anchors },
                        },
                        pin: { world: pin.world, anchors: pin.anchors },
                        revisionCount: base.revisionCount + 1,
                    };
                }
                else {
                    const child = parsedChange.child;
                    if (!childIdentityValid(base.chapter, child))
                        return fail('invalid');
                    const { speech: _oldSpeech, ...baseWithoutSpeech } = base;
                    next = {
                        ...baseWithoutSpeech,
                        chapter: cloneChapter(child),
                        carry: cloneCarry(parsedChange.carry),
                        ...(parsedChange.speech === undefined ? {} : { speech: cloneSpeech(parsedChange.speech) }),
                        revisionCount: base.revisionCount + 1,
                    };
                }
                let valid;
                try {
                    valid = await stillValid();
                }
                catch {
                    valid = false;
                }
                if (valid !== true)
                    return fail('conflict');
                if (deps.isDisposed())
                    return fail('unavailable');
                if (exec.signal.aborted)
                    return fail('declined');
                if (!deps.active(access.agent, access.cwd, exec.signal))
                    return fail('stale');
                if (deps.epochOf(access.scope.projectIdentity) !== started)
                    return fail('conflict');
                const scopedAfter = await resolveBookScope(access.callCtx, access.scope.projectDir);
                if (!scopedAfter.ok || scopedAfter.value.key !== access.scope.key
                    || scopedAfter.value.projectIdentity !== access.scope.projectIdentity)
                    return fail('stale');
                let bindingAfter;
                try {
                    bindingAfter = await host.resolveWorkspace(access.cwd);
                }
                catch {
                    return fail('unavailable');
                }
                if (bindingAfter === undefined)
                    return fail('unavailable');
                if (bindingAfter.workspaceId !== access.binding.workspaceId
                    || bindingAfter.canonicalPath !== access.binding.canonicalPath || bindingAfter.status !== 'ok') {
                    return fail('stale');
                }
                // Recheck cancellation and the formal predecessor after the last awaited validation.
                if (next.formal !== null && !(await verifyFormalAnchor(access.callCtx.workspace, access.scope.projectDir, next.formal))) {
                    return fail('stale');
                }
                if (exec.signal.aborted || deps.isDisposed() || !deps.active(access.agent, access.cwd, exec.signal))
                    return fail('declined');
                if (deps.epochOf(access.scope.projectIdentity) !== started)
                    return fail('conflict');
                const currentRow = books.get(found.key);
                if (currentRow === undefined)
                    return fail('missing');
                if (!sameStoredRecord(currentRow, found.record))
                    return fail('conflict');
                const record = buildContinuityRecord(next);
                await books.replace(found.key, record, base.revisionCount);
                deps.advanceEpoch(access.scope.projectIdentity);
                nextBook = toCurrentBook(record);
                return undefined;
            });
            if (refused !== undefined)
                return refused;
        }
        catch (error) {
            return fail(storageCode(error));
        }
        if (nextBook === undefined)
            return fail('unavailable');
        return { ok: true, value: nextBook };
    };
    /**
     * 只读的写代次：与 remember/forget/commit/fromFormal 用的是同一份 epochs（deps.epochOf），
     * 同一 projectIdentity 的每次写入后递增；不触碰存储队列，不推进代次，别的项目互不影响。
     * 调用方（入场试演）用它发现“写入后又删回 missing”或跨会话旧授权复活并作废旧候选。
     */
    const epoch = (projectIdentity) => deps.epochOf(projectIdentity);
    return { current, fromFormal, commit, epoch };
}
