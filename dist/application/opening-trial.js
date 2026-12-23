import { chapterFileName, joinPath, normalizeProjectDir, PROJECT_INDEX_PATH, PROJECT_INDEX_VERSION } from '../domain/project.js';
import { applyOpeningLocalEdits, OPENING_TEXT_MAX_BYTES } from './opening-local-edit.js';
export const openingFailure = (code, message) => ({ ok: false, code, message });
/** An absent index is the only admission; an unreadable or malformed index is not an unregistered work. */
export async function openingScope(ctx, dir) {
    const project = normalizeProjectDir(dir);
    if (!project.ok || project.path.split('/').some(part => part.toLowerCase() === '.writing')) {
        return openingFailure('invalid_project_dir', '项目目录不合法');
    }
    const root = await ctx.workspace.identityOf('.');
    const target = await ctx.workspace.identityOf(project.path);
    if (!root.ok || !target.ok || (target.identity !== root.identity && !target.identity.startsWith(`${root.identity.replace(/\/+$/u, '')}/`))) {
        return openingFailure('invalid_project_dir', '无法定位当前工作区内的项目目录');
    }
    const canonicalRelative = target.identity.slice(root.identity.length).split('/');
    if (canonicalRelative.some(part => part.toLowerCase() === '.writing')) {
        return openingFailure('invalid_project_dir', '项目目录不能指向 .writing');
    }
    const projectStat = await ctx.workspace.stat(project.path);
    if (!projectStat.ok || !projectStat.exists || projectStat.kind !== 'directory') {
        return openingFailure('invalid_project_dir', '首章试稿需要一个已存在的项目目录');
    }
    const index = await ctx.workspace.stat(joinPath(project.path, PROJECT_INDEX_PATH));
    if (!index.ok)
        return openingFailure('io_error', `检查作品索引失败：${index.message}`);
    if (index.exists)
        return openingFailure('opening_already_registered', '作品已登记；续章走原续写流程，不走首章试稿');
    return { key: JSON.stringify([ctx.sessionId, root.identity, target.identity]),
        projectDir: project.path, projectIdentity: target.identity };
}
/** Separate from continuation/adoption: one volatile draft per session and canonical project. */
export class OpeningTrials {
    ports;
    entries = new Map();
    constructor(ports) {
        this.ports = ports;
    }
    expire() {
        const cutoff = this.ports.now() - 2 * 60 * 60 * 1000;
        for (const [key, value] of this.entries)
            if (!value.saving && value.touchedAt < cutoff)
                this.entries.delete(key);
    }
    view(entry) {
        return {
            draftId: entry.draftId, revision: entry.revision, chapterTitle: entry.chapterTitle, text: entry.text,
            ...(entry.speech === undefined ? {} : { speech: entry.speech }),
        };
    }
    prepare(scope, chapterTitle, text, expectedRevision, speech) {
        this.expire();
        if (this.entries.get(scope.key)?.saving)
            return openingFailure('opening_busy', '当前试稿正在等待保存决定');
        if (!text.trim() || new TextEncoder().encode(text).byteLength > OPENING_TEXT_MAX_BYTES)
            return openingFailure('invalid_opening_text', '请提交非空完整正文（最多 128 KB）');
        if (!chapterTitle.trim() || chapterTitle.length > 160)
            return openingFailure('invalid_chapter_title', '首章标题必须为 1–160 个字符');
        const revision = this.ports.hash(text);
        if (expectedRevision !== undefined && expectedRevision !== revision) {
            return openingFailure('opening_source_mismatch', '暂存全文与指定的原稿哈希不符，当前稿未替换。请核对原文、空行和标点，不要提交错版审核。');
        }
        this.entries.delete(scope.key);
        if (this.entries.size >= 24) {
            const evictable = [...this.entries].find(([, value]) => !value.saving)?.[0];
            if (evictable === undefined)
                return openingFailure('opening_busy', '首章试稿暂存空间已满');
            this.entries.delete(evictable);
        }
        const entry = { draftId: this.ports.nextId('opening'), revision, chapterTitle: chapterTitle.trim(),
            text, touchedAt: this.ports.now(), previewed: false, saving: false,
            ...(speech === undefined ? {} : { speech }) };
        this.entries.set(scope.key, entry);
        return this.view(entry);
    }
    read(scope) {
        this.expire();
        const entry = this.entries.get(scope.key);
        if (entry === undefined)
            return openingFailure('opening_missing', '本会话没有暂存的首章，请重新提交完整试稿');
        entry.touchedAt = this.ports.now();
        if (entry.localRepair !== undefined)
            entry.localRepair.read = true;
        return this.view(entry);
    }
    repairBlocker(entry) {
        if (entry.speech !== undefined)
            return openingFailure('opening_repair_actor', '本版有演员对白凭据，不走独写小修；原稿未改。');
        if (entry.localRepair !== undefined)
            return openingFailure('opening_repair_exhausted', '本章已做过一次小修；保留当前稿和阻断，不自动再改。');
        if (entry.review?.verdict !== 'blocked')
            return openingFailure('opening_repair_not_blocked', '只有已记录同版阻断的独写首章可小修；原稿未改。');
        return undefined;
    }
    canRepair(scope) {
        const entry = this.entries.get(scope.key);
        return entry !== undefined && !entry.saving && this.repairBlocker(entry) === undefined;
    }
    repair(scope, draftId, revision, edits) {
        const entry = this.current(scope, draftId, revision);
        if ('ok' in entry)
            return entry;
        const blocked = this.repairBlocker(entry);
        if (blocked !== undefined)
            return blocked;
        const result = applyOpeningLocalEdits(entry.text, edits);
        if (!result.ok)
            return openingFailure('opening_repair_invalid', result.message);
        const next = {
            draftId: this.ports.nextId('opening'), revision: this.ports.hash(result.text), chapterTitle: entry.chapterTitle,
            text: result.text, touchedAt: this.ports.now(), previewed: false, saving: false, localRepair: { read: false },
        };
        this.entries.delete(scope.key);
        this.entries.set(scope.key, next);
        return { draftId: next.draftId, revision: next.revision, chapterTitle: next.chapterTitle };
    }
    /** 只读判断：本会话当前是否已有暂存首章；不暴露正文，也不改稿。 */
    hasDraft(scope) {
        this.expire();
        return this.entries.has(scope.key);
    }
    current(scope, draftId, revision, expectedText) {
        this.expire();
        const entry = this.entries.get(scope.key);
        if (entry === undefined || entry.draftId !== draftId || entry.revision !== revision) {
            return openingFailure('opening_version_mismatch', '只可操作当前会话、当前作品的当版首章；请读回当前版');
        }
        if (entry.saving)
            return openingFailure('opening_busy', '当前试稿正在等待保存决定');
        if (expectedText !== undefined && expectedText !== entry.text) {
            return openingFailure('opening_delivery_mismatch', '所附全文与这个稿号不一致。合稿改后待复审，请把实际交付全文重新 prepare、review；不能沿用旧稿结论。');
        }
        entry.touchedAt = this.ports.now();
        return entry;
    }
    review(scope, draftId, revision, review, expectedText) {
        const entry = this.current(scope, draftId, revision, expectedText);
        if ('ok' in entry)
            return entry;
        if (entry.localRepair?.read === false)
            return openingFailure('opening_repair_read_required', '请先 read 取回小修后的完整正文，再用新稿号回读审核。');
        if (entry.localRepair !== undefined && entry.review?.verdict === 'blocked' && review.verdict === 'pass') {
            return openingFailure('opening_repair_exhausted', '小修后的本版仍有阻断，不能原样改判放行；保留当前版。');
        }
        if (!review.summary.trim() || review.summary.length > 4000 || review.findings.length > 32) {
            return openingFailure('invalid_opening_review', '请给出简洁的同版回读判断及有依据的问题');
        }
        if (review.findings.some(item => !item.quote.trim() || !entry.text.includes(item.quote) || !item.note.trim())) {
            return openingFailure('opening_review_quote_missing', '回读依据必须原样出现在这一版试稿');
        }
        const hasBlocker = review.findings.some(item => item.severity === 'blocking');
        if (review.verdict === 'pass' && hasBlocker) {
            return openingFailure('opening_review_conflict', '还有阻断项，不能记为通过');
        }
        if (review.verdict === 'blocked' && !hasBlocker) {
            return openingFailure('opening_review_conflict', '阻断需要至少一条有同版原文依据的 blocking。若只有建议，请保留 advisory 并将结论改为 pass。请重新核对本版，不要为凑阻断而改稿。');
        }
        entry.review = review;
        entry.previewed = false;
        return {
            draftId: entry.draftId, revision: entry.revision, chapterTitle: entry.chapterTitle,
            ...(entry.speech === undefined ? {} : { speech: entry.speech }),
        };
    }
    preview(scope, draftId, revision, expectedText) {
        const entry = this.current(scope, draftId, revision, expectedText);
        if ('ok' in entry)
            return entry;
        if (entry.review?.verdict !== 'pass')
            return openingFailure('opening_review_required', '当前版还没有通过同版回读，不能交付');
        entry.previewed = true;
        return this.view(entry);
    }
    async save(scope, draftId, revision, write, expectedText) {
        const entry = this.current(scope, draftId, revision, expectedText);
        if ('ok' in entry)
            return entry;
        if (!entry.previewed || entry.review?.verdict !== 'pass') {
            return openingFailure('opening_preview_required', '先交付已回读的这一版，才可请作者确认保存');
        }
        entry.saving = true;
        try {
            return await write(this.view(entry));
        }
        finally {
            entry.saving = false;
            entry.touchedAt = this.ports.now();
        }
    }
    saveAndRegister(ctx, scope, draftId, revision, projectTitle, expectedText) {
        return this.save(scope, draftId, revision, draft => saveOpening(ctx, scope, draft, projectTitle, this.ports), expectedText);
    }
}
const savingProjects = new Set();
/** Single author decision, exact previewed text, two create-only writes. No adoption record. */
async function saveOpening(ctx, scope, draft, projectTitle, ports) {
    const title = projectTitle.trim();
    const filename = chapterFileName(1, draft.chapterTitle);
    if (!title || title.length > 160)
        return openingFailure('invalid_project', '作品标题必须为 1–160 个字符');
    if (!filename.ok)
        return openingFailure('invalid_chapter_title', filename.reason);
    if (ctx.confirmUnregisteredWrite === undefined)
        return openingFailure('unregistered_write_unavailable', '没有作者确认渠道，未写入');
    const dir = '正文';
    const file = `${dir}/${filename.name}`;
    const target = joinPath(scope.projectDir, file);
    const indexPath = joinPath(scope.projectDir, PROJECT_INDEX_PATH);
    const base = scope.projectIdentity.replace(/\/+$/u, '');
    const identityFor = (path) => `${base}/${ports.normalizePathCase(path)}`;
    const check = async () => {
        const fresh = await openingScope(ctx, scope.projectDir);
        if ('ok' in fresh)
            return fresh;
        const chapter = await ctx.workspace.identityOf(target);
        const index = await ctx.workspace.identityOf(indexPath);
        if (fresh.key !== scope.key || !chapter.ok || !index.ok || chapter.identity !== identityFor(file)
            || index.identity !== identityFor(PROJECT_INDEX_PATH)) {
            return openingFailure('opening_target_changed', '项目、首章或索引目标已变化，未保存');
        }
        const exists = await ctx.workspace.stat(target);
        if (!exists.ok)
            return openingFailure('io_error', exists.message);
        if (exists.exists)
            return openingFailure('chapter_file_conflict', '首章文件已存在，不覆盖');
        const listing = await ctx.workspace.list(joinPath(scope.projectDir, dir));
        if (listing.ok ? listing.entries.some(entry => entry.kind === 'file' && /\.md$/iu.test(entry.name)) : listing.code !== 'not_found') {
            return openingFailure('opening_chapter_dir_not_empty', '正文目录已有 Markdown 或无法列举；请核对原稿，不当作新首章保存');
        }
        return undefined;
    };
    if (savingProjects.has(scope.projectIdentity))
        return openingFailure('opening_busy', '此作品已有首章保存正在进行');
    savingProjects.add(scope.projectIdentity);
    try {
        const before = await check();
        if (before !== undefined)
            return before;
        const answer = await ctx.confirmUnregisteredWrite({ kind: 'save_opening', projectDir: scope.projectDir,
            path: target, summary: `保存《${title}》首章《${draft.chapterTitle}》并登记作品？`,
            detail: `刚才展示的首章版本：${draft.revision}\n同时创建：${indexPath}\n不会生成续章采用记录。` });
        if (answer === 'declined')
            return openingFailure('unregistered_write_declined', '作者未确认，未写入');
        if (answer !== 'confirmed')
            return openingFailure('unregistered_write_unavailable', '无法取得作者确认，未写入');
        const after = await check();
        if (after !== undefined)
            return after;
        const projectId = ports.nextId('project');
        const index = {
            version: PROJECT_INDEX_VERSION, projectId, title,
            branches: [{ id: 'main', title: '主线', dir }],
            chapters: [{ id: 'ch-main-001', branchId: 'main', order: 1, title: draft.chapterTitle, file,
                    revisionId: ports.hash(draft.text.replace(/\r\n?/gu, '\n')),
                    origin: 'existing', adoptedAt: new Date(ports.now()).toISOString() }],
            storyRecords: [], knowledgeRecords: [], relationshipRecords: [], storyState: [],
        };
        const saved = await ctx.workspace.createFile(target, draft.text);
        if (!saved.ok)
            return openingFailure(saved.code === 'already_exists' ? 'chapter_file_conflict' : 'opening_save_failed', saved.message);
        const registration = await ctx.workspace.createFile(indexPath, `${JSON.stringify(index, null, 2)}\n`);
        if (!registration.ok) {
            const current = await ctx.workspace.stat(indexPath);
            const currentText = await ctx.workspace.identityOf(target);
            // Compensate only our exact file version; an external edit or an independently created index is never deleted.
            if (current.ok && !current.exists && saved.version !== undefined && currentText.ok && currentText.identity === identityFor(file)) {
                const removed = await ctx.workspace.deleteFile(target, saved.version);
                if (removed.ok)
                    return openingFailure('opening_registration_failed', '登记写入失败，已撤回本次创建的首章文件');
            }
            return openingFailure('opening_save_incomplete', `首章已写入，索引结果待核；请检查 ${target} 和 ${indexPath}，不要自动重试`);
        }
        return { ok: true, projectId, path: target, indexPath, revision: draft.revision };
    }
    finally {
        savingProjects.delete(scope.projectIdentity);
    }
}
