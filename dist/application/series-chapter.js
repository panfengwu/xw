/**
 * 同书契约 1｜A1b：选定父版到第二、三章。
 *
 * 应用层接续：父版由受信端口 `ReadPort` 的当前书位给出，选稿、冻结、审核、展示与
 * 原子替换都经由端口，不由模型参数或调用方另传正文/版号，也不另建私有缓存。
 * 一次 `createChapterLine(port)` 只是在启动时锁定的那份父版之上开一组候选；
 * 真正推进书位只发生在 `choose` 的 `replaceIfCurrent` 成功后，之后必须重开新 line。
 */
import { normalizeDraftText, validateReview } from '../domain/continuation.js';
const HASH_PATTERN = /^sha256:[0-9a-f]{64}$/u;
const CONTROL_PATTERN = /[\p{Cc}\u2028\u2029]/u;
const MAX_TITLE_LENGTH = 200;
const MAX_KEY_LENGTH = 2048;
const MAX_TEXT_LENGTH = 1_000_000;
const MAX_RAW_TEXT_LENGTH = 2_000_000;
const EXCERPT_LENGTH = 160;
const EXCERPT_LEAD = 24;
const EDITION_FIELDS = ['workspace', 'book', 'line', 'version', 'world', 'anchors'];
function fail(code) {
    return { ok: false, code };
}
function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
/** 键：非空、限长、首尾无空白、无控制/行分隔字符。 */
function isCleanKey(value) {
    if (typeof value !== 'string')
        return false;
    if (value.length === 0 || value.length > MAX_KEY_LENGTH)
        return false;
    if (value.trim() !== value)
        return false;
    if (CONTROL_PATTERN.test(value))
        return false;
    return true;
}
function readEdition(value) {
    if (!isRecord(value))
        return undefined;
    const { workspace, book, line, version, world, anchors } = value;
    if (!isCleanKey(workspace) || !isCleanKey(book) || !isCleanKey(line)
        || !isCleanKey(version) || !isCleanKey(world) || !isCleanKey(anchors)) {
        return undefined;
    }
    return { workspace, book, line, version, world, anchors };
}
function cloneEdition(value) {
    return {
        workspace: value.workspace,
        book: value.book,
        line: value.line,
        version: value.version,
        world: value.world,
        anchors: value.anchors,
    };
}
function sameEdition(left, right) {
    for (const field of EDITION_FIELDS) {
        if (left[field] !== right[field])
            return false;
    }
    return true;
}
function cloneChapter(value) {
    return {
        edition: cloneEdition(value.edition),
        order: value.order,
        parent: value.parent,
        title: value.title,
        text: value.text,
        revision: value.revision,
        draft: value.draft,
        review: value.review,
        card: value.card,
    };
}
function sameChapter(left, right) {
    return sameEdition(left.edition, right.edition)
        && left.order === right.order
        && left.parent === right.parent
        && left.title === right.title
        && left.text === right.text
        && left.revision === right.revision
        && left.draft === right.draft
        && left.review === right.review
        && left.card === right.card;
}
function cloneSelected(value) {
    return { generation: value.generation, chapter: cloneChapter(value.chapter) };
}
function sameSelected(left, right) {
    return left.generation === right.generation && sameChapter(left.chapter, right.chapter);
}
/**
 * 只读端口当前书位并核对整份记录；空记录是 missing，失效不回退、不猜版。
 * 校验只调用 `port.current()` 与 `port.hash(text)`，不写任何东西、不推进进度。
 */
export async function readSelected(port) {
    if (!isRecord(port) || typeof port.current !== 'function' || typeof port.hash !== 'function') {
        return fail('invalid');
    }
    let raw;
    try {
        raw = await port.current();
    }
    catch {
        return fail('unavailable');
    }
    if (raw === undefined)
        return fail('missing');
    if (!isRecord(raw))
        return fail('invalid');
    const generation = raw.generation;
    if (typeof generation !== 'number' || !Number.isSafeInteger(generation) || generation < 0) {
        return fail('invalid');
    }
    const chapterRaw = raw.chapter;
    if (!isRecord(chapterRaw))
        return fail('invalid');
    const edition = readEdition(chapterRaw.edition);
    if (edition === undefined)
        return fail('invalid');
    const order = chapterRaw.order;
    if (typeof order !== 'number' || !Number.isSafeInteger(order) || order < 1)
        return fail('invalid');
    const parentRaw = chapterRaw.parent;
    let parent;
    if (order === 1) {
        if (parentRaw !== null)
            return fail('invalid');
        parent = null;
    }
    else {
        if (!isCleanKey(parentRaw))
            return fail('invalid');
        parent = parentRaw;
    }
    const title = chapterRaw.title;
    if (typeof title !== 'string' || title.length === 0 || title.length > MAX_TITLE_LENGTH
        || title.trim().length === 0 || CONTROL_PATTERN.test(title)) {
        return fail('invalid');
    }
    const text = chapterRaw.text;
    if (typeof text !== 'string' || text.length === 0 || text.length > MAX_TEXT_LENGTH
        || text.trim().length === 0) {
        return fail('invalid');
    }
    const revision = chapterRaw.revision;
    if (typeof revision !== 'string' || !HASH_PATTERN.test(revision))
        return fail('invalid');
    const draft = chapterRaw.draft;
    const review = chapterRaw.review;
    const card = chapterRaw.card;
    if (!isCleanKey(draft) || !isCleanKey(review) || !isCleanKey(card))
        return fail('invalid');
    // 后章 parent 指向前版，不能自指（不能等于本版版号或本版正文哈希）。
    if (order > 1 && (parent === edition.version || parent === revision))
        return fail('invalid');
    let digest;
    try {
        digest = port.hash(text);
    }
    catch {
        return fail('unavailable');
    }
    if (typeof digest !== 'string' || !HASH_PATTERN.test(digest))
        return fail('unavailable');
    if (digest !== revision)
        return fail('stale');
    return {
        ok: true,
        value: {
            generation,
            chapter: { edition, order, parent, title, text, revision, draft, review, card },
        },
    };
}
function toDraftRecord(draft) {
    return {
        draftId: draft.draftId,
        continuationId: 'series-chapter',
        version: draft.version,
        text: draft.text,
        textSha256: draft.revision,
        frozenAt: draft.frozenAt,
    };
}
function makeExcerpt(text, others) {
    if (text.length <= EXCERPT_LENGTH)
        return text;
    let firstDifference = -1;
    for (const other of others) {
        if (other === text)
            continue;
        const shared = Math.min(text.length, other.length);
        let index = 0;
        while (index < shared && text[index] === other[index])
            index += 1;
        if (index < shared || text.length !== other.length) {
            if (firstDifference < 0 || index < firstDifference)
                firstDifference = index;
        }
    }
    if (firstDifference < 0)
        return text.slice(0, EXCERPT_LENGTH);
    const start = Math.max(0, firstDifference - EXCERPT_LEAD);
    return text.slice(start, start + EXCERPT_LENGTH);
}
export const createChapterLine = (port) => {
    const drafts = new Map();
    const cards = new Map();
    /** 每份稿当前合格的那张卡（重审或重展示后旧卡被换下）。 */
    const currentCardByDraft = new Map();
    /** (稿, 审核) → 子版号；同稿同审核重展示共享版号。 */
    const versionByPair = new Map();
    const issued = new Set();
    let locked = null;
    let choosePromise = null;
    let committed;
    let offered = false;
    function portCallable() {
        return isRecord(port)
            && typeof port.current === 'function'
            && typeof port.hash === 'function'
            && typeof port.issue === 'function'
            && typeof port.select === 'function'
            && typeof port.replaceIfCurrent === 'function';
    }
    function issue() {
        let value;
        try {
            value = port.issue();
        }
        catch {
            return null;
        }
        if (!isCleanKey(value) || issued.has(value))
            return null;
        issued.add(value);
        return value;
    }
    /** 校验父版仍是启动时锁定的同一份；只读不改进度。 */
    async function checkParent() {
        if (locked === null)
            return fail('blocked');
        const now = await readSelected(port);
        if (!now.ok)
            return fail(now.code === 'missing' ? 'stale' : now.code);
        if (!sameSelected(now.value, locked))
            return fail('stale');
        return { ok: true, value: cloneSelected(locked) };
    }
    function revokeCardOfDraft(draftId) {
        const cardId = currentCardByDraft.get(draftId);
        if (cardId !== undefined) {
            cards.delete(cardId);
            currentCardByDraft.delete(draftId);
        }
    }
    const line = {
        async start() {
            if (!portCallable())
                return fail('invalid');
            if (locked !== null) {
                const check = await checkParent();
                if (!check.ok)
                    return check;
                return { ok: true, value: cloneSelected(locked) };
            }
            const now = await readSelected(port);
            if (!now.ok)
                return now;
            if (now.value.generation >= Number.MAX_SAFE_INTEGER)
                return fail('limit');
            if (locked !== null)
                return sameSelected(locked, now.value)
                    ? { ok: true, value: cloneSelected(locked) } : fail('stale');
            locked = cloneSelected(now.value);
            return { ok: true, value: cloneSelected(locked) };
        },
        async freeze(title, text) {
            if (!portCallable())
                return fail('invalid');
            const check = await checkParent();
            if (!check.ok)
                return check;
            if (typeof title !== 'string' || title.length === 0 || title.length > MAX_TITLE_LENGTH
                || title.trim().length === 0 || CONTROL_PATTERN.test(title)) {
                return fail('invalid');
            }
            if (typeof text !== 'string' || text.length > MAX_RAW_TEXT_LENGTH)
                return fail('invalid');
            const normalized = normalizeDraftText(text);
            if (!normalized.ok)
                return fail('invalid');
            const frozenText = normalized.text;
            if (frozenText.length > MAX_TEXT_LENGTH)
                return fail('limit');
            let revision;
            try {
                revision = port.hash(frozenText);
            }
            catch {
                return fail('unavailable');
            }
            if (typeof revision !== 'string' || !HASH_PATTERN.test(revision))
                return fail('unavailable');
            const draftId = issue();
            if (draftId === null)
                return fail('unavailable');
            const record = {
                draftId,
                title,
                text: frozenText,
                revision,
                version: drafts.size + 1,
                frozenAt: new Date().toISOString(),
                read: false,
            };
            drafts.set(draftId, record);
            return { ok: true, value: { draft: draftId, title, text: frozenText, revision } };
        },
        async read(draft) {
            if (!portCallable())
                return fail('invalid');
            const check = await checkParent();
            if (!check.ok)
                return check;
            if (typeof draft !== 'string')
                return fail('invalid');
            const record = drafts.get(draft);
            if (record === undefined)
                return fail('missing');
            record.read = true;
            return {
                ok: true,
                value: { draft: record.draftId, title: record.title, text: record.text, revision: record.revision },
            };
        },
        async review(input) {
            if (!portCallable())
                return fail('invalid');
            const check = await checkParent();
            if (!check.ok)
                return check;
            if (!isRecord(input))
                return fail('invalid');
            const draftId = input.draftId;
            if (typeof draftId !== 'string')
                return fail('invalid');
            const record = drafts.get(draftId);
            if (record === undefined)
                return fail('missing');
            if (!record.read)
                return fail('blocked');
            if (input.verdict !== 'pass' && input.verdict !== 'blocked')
                return fail('invalid');
            if (typeof input.summary !== 'string' || !Array.isArray(input.findings))
                return fail('invalid');
            let validation;
            try {
                validation = validateReview(toDraftRecord(record), input);
            }
            catch {
                return fail('invalid');
            }
            if (!validation.ok)
                return fail('invalid');
            const reviewId = issue();
            if (reviewId === null)
                return fail('unavailable');
            revokeCardOfDraft(draftId);
            record.reviewId = reviewId;
            record.verdict = validation.verdict;
            return { ok: true, value: reviewId };
        },
        async preview(draft) {
            if (!portCallable())
                return fail('invalid');
            const check = await checkParent();
            if (!check.ok)
                return check;
            if (typeof draft !== 'string')
                return fail('invalid');
            const record = drafts.get(draft);
            if (record === undefined)
                return fail('missing');
            if (record.reviewId === undefined || record.verdict === undefined)
                return fail('missing');
            if (record.verdict !== 'pass')
                return fail('blocked');
            const parentChapter = locked;
            if (parentChapter === null)
                return fail('blocked');
            if (parentChapter.chapter.order >= Number.MAX_SAFE_INTEGER)
                return fail('limit');
            const pairKey = `${draft}\u0000${record.reviewId}`;
            let versionKey = versionByPair.get(pairKey);
            if (versionKey === undefined) {
                const issuedVersion = issue();
                if (issuedVersion === null)
                    return fail('unavailable');
                if (issuedVersion === parentChapter.chapter.edition.version || issuedVersion === record.revision)
                    return fail('conflict');
                versionKey = issuedVersion;
                versionByPair.set(pairKey, versionKey);
            }
            const cardId = issue();
            if (cardId === null)
                return fail('unavailable');
            const chapter = {
                edition: { ...cloneEdition(parentChapter.chapter.edition), version: versionKey },
                order: parentChapter.chapter.order + 1,
                parent: parentChapter.chapter.edition.version,
                title: record.title,
                text: record.text,
                revision: record.revision,
                draft: record.draftId,
                review: record.reviewId,
                card: cardId,
            };
            const previousCard = currentCardByDraft.get(draft);
            if (previousCard !== undefined)
                cards.delete(previousCard);
            cards.set(cardId, {
                card: cardId,
                draftId: record.draftId,
                reviewId: record.reviewId,
                versionKey,
                chapter,
            });
            currentCardByDraft.set(draft, cardId);
            return { ok: true, value: cloneChapter(chapter) };
        },
        async choose() {
            // A receipt is not authority to hand out a chapter after withdrawal.
            if (committed !== undefined) {
                const live = await readSelected(port);
                if (!live.ok || !sameSelected(live.value, committed))
                    return fail('stale');
                return { ok: true, value: cloneSelected(live.value) };
            }
            if (choosePromise !== null) {
                const shared = await choosePromise;
                return shared.ok ? { ok: true, value: cloneSelected(shared.value) } : { ...shared };
            }
            choosePromise = (async () => {
                if (!portCallable())
                    return fail('invalid');
                const check = await checkParent();
                if (!check.ok)
                    return check;
                const parent = locked;
                if (parent === null)
                    return fail('blocked');
                const qualified = [];
                for (const record of drafts.values()) {
                    if (record.reviewId === undefined || record.verdict !== 'pass')
                        continue;
                    const cardId = currentCardByDraft.get(record.draftId);
                    if (cardId === undefined)
                        continue;
                    const info = cards.get(cardId);
                    if (info === undefined || info.reviewId !== record.reviewId)
                        continue;
                    qualified.push({ record, cardId, chapter: info.chapter });
                }
                if (qualified.length === 0) {
                    let blocked = false;
                    for (const record of drafts.values()) {
                        if (record.verdict === 'blocked')
                            blocked = true;
                    }
                    return fail(blocked ? 'blocked' : 'missing');
                }
                const texts = qualified.map(item => item.record.text);
                const options = qualified.map((item, index) => ({
                    card: item.cardId,
                    title: item.record.title,
                    excerpt: makeExcerpt(item.record.text, texts.filter((_, other) => other !== index)),
                }));
                offered = true;
                const issuedCards = new Set(options.map(option => option.card));
                let answer;
                try {
                    answer = await port.select(options);
                }
                catch {
                    return fail('unavailable');
                }
                if (answer === null || answer === undefined)
                    return fail('declined');
                if (typeof answer !== 'string')
                    return fail('invalid');
                const after = await checkParent();
                if (!after.ok)
                    return after;
                if (!issuedCards.has(answer))
                    return fail('stale');
                const info = cards.get(answer);
                if (info === undefined)
                    return fail('stale');
                const record = drafts.get(info.draftId);
                if (record === undefined || record.reviewId !== info.reviewId || record.verdict !== 'pass') {
                    return fail('stale');
                }
                if (currentCardByDraft.get(info.draftId) !== answer)
                    return fail('stale');
                if (answer !== info.chapter.card || info.chapter.order !== parent.chapter.order + 1
                    || info.chapter.parent !== parent.chapter.edition.version
                    || !sameEdition({ ...info.chapter.edition, version: parent.chapter.edition.version }, parent.chapter.edition)) {
                    return fail('stale');
                }
                const child = cloneChapter(info.chapter);
                let replaced;
                try {
                    replaced = await port.replaceIfCurrent(cloneSelected(parent), cloneChapter(child));
                }
                catch {
                    return fail('unavailable');
                }
                if (replaced !== true)
                    return fail('stale');
                const back = await readSelected(port);
                if (!back.ok)
                    return fail('stale');
                if (back.value.generation !== parent.generation + 1 || !sameChapter(back.value.chapter, child)) {
                    return fail('conflict');
                }
                committed = cloneSelected(back.value);
                return { ok: true, value: cloneSelected(back.value) };
            })();
            const result = await choosePromise;
            // A premature check with no card is not an author decision. Never retry an
            // actual question, failed CAS or cancellation automatically.
            if (!offered || result.ok)
                choosePromise = null;
            return result.ok ? { ok: true, value: cloneSelected(result.value) } : { ...result };
        },
        newAction() {
            if (committed !== undefined)
                return;
            choosePromise = null;
            offered = false;
        },
    };
    return line;
};
