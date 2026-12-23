/**
 * 作品索引：作者可见的正式状态（章节登记、旧版故事状态投影、跨章故事记录）的结构、
 * 校验与提交计划。
 *
 * 本模块是纯函数层：不读文件、不调模型、不感知宿主。所有路径都是相对工作区的
 * POSIX 路径；工作区根与项目目录的解析由适配器完成。
 */
import { applyStoryChanges, deriveStoryState, migrateLegacyStoryState, parseStoryRecords, storyRecordsOf, } from './story-records.js';
import { applyKnowledgeChanges, parseKnowledgeRecords, } from './knowledge.js';
import { applyRelationshipChanges, parseRelationshipRecords, } from './relationships.js';
/** 索引固定位置；索引只随正式采用或项目初始化写入。 */
export const PROJECT_INDEX_PATH = '.writing/project.json';
/** 插件工作记录目录；草稿、审核、试稿回执和采用记录都在这里，不是正式状态。 */
export const WORK_DIR = '.writing/work';
/** 当前索引格式版本；版本 1/2/3 的旧索引会在读取时迁移，不以旧格式写回。 */
export const PROJECT_INDEX_VERSION = 4;
const WINDOWS_DRIVE = /^[A-Za-z]:/;
const UNSAFE_PATH_SEGMENT = new Set(['', '.', '..']);
/**
 * 校验并规范化一条工作区相对路径。
 * @param input 作者或模型给出的相对路径。
 * @returns 以 `/` 分隔的规范相对路径，或拒绝原因。
 */
export function normalizeRelativePath(input) {
    if (typeof input !== 'string' || input.trim().length === 0) {
        return { ok: false, reason: '路径为空' };
    }
    if (input.includes('\\'))
        return { ok: false, reason: '路径必须使用 / 分隔' };
    if (input.startsWith('/') || WINDOWS_DRIVE.test(input))
        return { ok: false, reason: '路径必须是工作区相对路径' };
    const segments = input.split('/');
    for (const segment of segments) {
        if (UNSAFE_PATH_SEGMENT.has(segment))
            return { ok: false, reason: `路径片段不合法：${JSON.stringify(segment)}` };
    }
    return { ok: true, path: segments.join('/') };
}
/**
 * 规范化项目目录；空串与 `.` 都表示工作区根。
 * @param input 项目目录（工作区相对）。
 * @returns 规范目录（工作区根为 `.`），或拒绝原因。
 */
export function normalizeProjectDir(input) {
    if (input === undefined || input === '' || input === '.')
        return { ok: true, path: '.' };
    return normalizeRelativePath(input);
}
/**
 * 把项目目录与项目内相对路径拼成工作区相对路径。
 * @param projectDir 已规范化的项目目录（`.` 表示工作区根）。
 * @param relPath 已规范化的项目内路径。
 * @returns 工作区相对路径。
 */
export function joinPath(projectDir, relPath) {
    return projectDir === '.' ? relPath : `${projectDir}/${relPath}`;
}
/** 章节正文文件的路径（项目内相对）。 */
export function indexPath() {
    return PROJECT_INDEX_PATH;
}
/**
 * 工作记录文件路径（项目内相对）。
 * @param continuationId 续写任务 id。
 * @returns 工作区相对路径。
 */
export function workPath(continuationId) {
    return `${WORK_DIR}/${continuationId}.json`;
}
/** 把 `revisionId` 格式化为 `sha256:<hex>`；调用方保证 `hex` 已是小写十六进制。 */
export function revisionId(hex) {
    return `sha256:${hex}`;
}
const REVISION_ID = /^sha256:[0-9a-f]{64}$/;
/**
 * 判断字符串是否是合法的正文版本号。
 * @param value 待检查的值。
 * @returns 是否形如 `sha256:<64 位小写十六进制>`。
 */
export function isRevisionId(value) {
    return typeof value === 'string' && REVISION_ID.test(value);
}
/**
 * 把工作区相对路径换算成项目内相对路径。
 * @param projectDir 已规范化的项目目录（`.` 表示工作区根）。
 * @param workspaceRelPath 工作区相对路径。
 * @returns 项目内相对路径。
 */
export function projectRelativePath(projectDir, workspaceRelPath) {
    if (projectDir === '.')
        return workspaceRelPath;
    const prefix = `${projectDir}/`;
    return workspaceRelPath.startsWith(prefix) ? workspaceRelPath.slice(prefix.length) : workspaceRelPath;
}
/** 自然序比较：数字段按数值比较，便于 `第2章` 排在 `第10章` 之前。 */
export function naturalCompare(left, right) {
    const leftParts = left.split(/(\d+)/);
    const rightParts = right.split(/(\d+)/);
    const length = Math.max(leftParts.length, rightParts.length);
    for (let index = 0; index < length; index += 1) {
        const a = leftParts[index];
        const b = rightParts[index];
        if (a === undefined)
            return -1;
        if (b === undefined)
            return 1;
        const aNumber = Number(a);
        const bNumber = Number(b);
        const aIsNumber = a !== '' && Number.isFinite(aNumber) && /^\d+$/.test(a);
        const bIsNumber = b !== '' && Number.isFinite(bNumber) && /^\d+$/.test(b);
        if (aIsNumber && bIsNumber) {
            if (aNumber !== bNumber)
                return aNumber < bNumber ? -1 : 1;
            continue;
        }
        if (a === b)
            continue;
        return a < b ? -1 : 1;
    }
    return 0;
}
/**
 * 生成新章正文文件名（项目内相对，调用方再拼上支线目录）。
 * @param order 章序号（从 1 开始）。
 * @param title 作者给出的章节标题。
 * @returns 文件名，或拒绝原因。
 */
export function chapterFileName(order, title) {
    const trimmed = title.trim();
    if (trimmed.length === 0)
        return { ok: false, reason: '章节标题为空' };
    const safe = trimmed
        .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-')
        .replace(/\s+/g, ' ')
        .replace(/[. ]+$/g, '')
        .slice(0, 80)
        .trim();
    if (safe.length === 0)
        return { ok: false, reason: '章节标题清洗后为空' };
    return { ok: true, name: `第${String(order).padStart(3, '0')}章-${safe}.md` };
}
/**
 * 取某支线当前接点（order 最大的一章）。
 * @param index 作品索引。
 * @param branchId 支线 id。
 * @returns 接点章节，或 `undefined`。
 */
export function tipOfBranch(index, branchId) {
    let tip;
    for (const chapter of index.chapters) {
        if (chapter.branchId !== branchId)
            continue;
        if (tip === undefined || chapter.order > tip.order)
            tip = chapter;
    }
    return tip;
}
/**
 * 列出某支线的章节，按 order 升序。
 * @param index 作品索引。
 * @param branchId 支线 id。
 * @returns 章节数组。
 */
export function chaptersOfBranch(index, branchId) {
    return index.chapters
        .filter(chapter => chapter.branchId === branchId)
        .slice()
        .sort((left, right) => left.order - right.order);
}
/** 保证正文以单个换行结尾，避免文件末尾的空白差异反复产生新版本。 */
export function finalizeChapterText(text) {
    return `${text.replace(/\n+$/u, '')}\n`;
}
/**
 * 规划一次正式采用：校验前章仍是支线接点、标题可用、文件不冲突、故事记录有原文依据，
 * 并返回写盘后的完整索引与新正文。
 * @param index 当前作品索引。
 * @param input 采用输入（已通过审核与授权检查）。
 * @returns 提交计划，或失败原因。
 */
export function planAdoption(index, input) {
    const branch = index.branches.find(item => item.id === input.branchId);
    if (branch === undefined) {
        return { ok: false, code: 'branch_not_found', message: `作品没有支线 ${JSON.stringify(input.branchId)}` };
    }
    const predecessor = index.chapters.find(chapter => chapter.id === input.predecessorChapterId);
    if (predecessor === undefined) {
        return { ok: false, code: 'predecessor_not_tip', message: '所选前章已不在作品索引里' };
    }
    const tip = tipOfBranch(index, branch.id);
    if (tip === undefined || tip.id !== predecessor.id) {
        return { ok: false, code: 'predecessor_not_tip', message: '所选前章不再是该支线的接点，不能静默改接' };
    }
    if (index.chapters.some(chapter => chapter.id === input.chapterId)) {
        return { ok: false, code: 'chapter_id_conflict', message: `章节 id 已存在：${input.chapterId}` };
    }
    const order = predecessor.order + 1;
    const fileName = chapterFileName(order, input.chapterTitle);
    if (!fileName.ok)
        return { ok: false, code: 'invalid_chapter_title', message: fileName.reason };
    const file = normalizeRelativePath(`${branch.dir}/${fileName.name}`);
    if (!file.ok)
        return { ok: false, code: 'invalid_chapter_title', message: file.reason };
    if (index.chapters.some(chapter => chapter.file === file.path)) {
        return { ok: false, code: 'chapter_file_conflict', message: `正文文件已存在：${file.path}` };
    }
    const currentRecords = storyRecordsOf(index, chapterId => index.chapters.find(chapter => chapter.id === chapterId)?.branchId);
    for (const change of input.stateChanges) {
        const quote = typeof change.basisQuote === 'string' ? change.basisQuote.trim() : '';
        if (quote.length === 0 || !input.draftText.includes(quote)) {
            const label = change.subject ?? change.key ?? change.content ?? change.recordId ?? '故事记录';
            return {
                ok: false,
                code: 'state_basis_missing',
                message: `故事记录 ${JSON.stringify(label)} 的依据句没有原样出现在被采用正文里`,
            };
        }
    }
    const usedIds = new Set(currentRecords.map(record => record.recordId));
    let sequence = 0;
    const nextRecordId = (kind) => {
        let id;
        do {
            sequence += 1;
            id = `${input.chapterId}:${kind === 'holding' ? 'h' : 'p'}${String(sequence)}`;
        } while (usedIds.has(id));
        usedIds.add(id);
        return id;
    };
    const applied = applyStoryChanges(currentRecords, input.stateChanges, { chapterId: input.chapterId, revisionId: input.chapterRevisionId, quote: '' }, branch.id, nextRecordId);
    if (!applied.ok) {
        return { ok: false, code: applied.code, message: applied.message };
    }
    const knowledgeChanges = input.knowledgeChanges ?? [];
    for (const change of knowledgeChanges) {
        const quote = typeof change.basisQuote === 'string' ? change.basisQuote.trim() : '';
        if (quote.length === 0 || !input.draftText.includes(quote)) {
            return {
                ok: false,
                code: 'state_basis_missing',
                message: `人物所知 ${JSON.stringify(change.holder ?? change.recordId ?? '记录')} 的依据句没有原样出现在被采用正文里`,
            };
        }
    }
    const currentKnowledge = index.knowledgeRecords ?? [];
    const usedKnowledgeIds = new Set(currentKnowledge.map(record => record.recordId));
    let knowledgeSequence = 0;
    const nextKnowledgeRecordId = () => {
        let id;
        do {
            knowledgeSequence += 1;
            id = `${input.chapterId}:k${String(knowledgeSequence)}`;
        } while (usedKnowledgeIds.has(id));
        usedKnowledgeIds.add(id);
        return id;
    };
    const appliedKnowledge = applyKnowledgeChanges(currentKnowledge, knowledgeChanges, { chapterId: input.chapterId, revisionId: input.chapterRevisionId, quote: '' }, branch.id, nextKnowledgeRecordId);
    if (!appliedKnowledge.ok) {
        return {
            ok: false,
            code: appliedKnowledge.code,
            message: appliedKnowledge.message,
        };
    }
    const relationshipChanges = input.relationshipChanges ?? [];
    for (const change of relationshipChanges) {
        const quote = typeof change.basisQuote === 'string' ? change.basisQuote.trim() : '';
        if (quote.length === 0 || !input.draftText.includes(quote)) {
            return {
                ok: false,
                code: 'state_basis_missing',
                message: `关系变化 ${JSON.stringify(change.holder ?? change.recordId ?? '记录')} 的依据句没有原样出现在被采用正文里`,
            };
        }
    }
    const currentRelationships = index.relationshipRecords ?? [];
    const usedRelationshipIds = new Set(currentRelationships.map(record => record.recordId));
    let relationshipSequence = 0;
    const nextRelationshipRecordId = () => {
        let id;
        do {
            relationshipSequence += 1;
            id = `${input.chapterId}:r${String(relationshipSequence)}`;
        } while (usedRelationshipIds.has(id));
        usedRelationshipIds.add(id);
        return id;
    };
    const appliedRelationships = applyRelationshipChanges(currentRelationships, relationshipChanges, { chapterId: input.chapterId, revisionId: input.chapterRevisionId, quote: '' }, branch.id, nextRelationshipRecordId);
    if (!appliedRelationships.ok) {
        return {
            ok: false,
            code: appliedRelationships.code,
            message: appliedRelationships.message,
        };
    }
    const chapter = {
        id: input.chapterId,
        branchId: branch.id,
        order,
        title: input.chapterTitle.trim(),
        file: file.path,
        revisionId: input.chapterRevisionId,
        origin: 'writing-tool',
        ...(input.submissionId === undefined ? {} : { submissionId: input.submissionId }),
        adoptedAt: input.nowIso,
    };
    const nextIndex = {
        ...index,
        version: PROJECT_INDEX_VERSION,
        chapters: [...index.chapters, chapter],
        storyRecords: applied.records,
        knowledgeRecords: appliedKnowledge.records,
        relationshipRecords: appliedRelationships.records,
        storyState: deriveStoryState(applied.records),
    };
    return {
        ok: true,
        nextIndex,
        chapter,
        chapterFile: { path: file.path, text: finalizeChapterText(input.draftText) },
        storyStateKeys: applied.touchedHoldingKeys,
        storyRecordIds: applied.events.map(event => event.recordId),
        knowledgeRecordIds: appliedKnowledge.events.map(event => event.recordId),
        relationshipRecordIds: appliedRelationships.events.map(event => event.recordId),
    };
}
function asRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? value
        : undefined;
}
function isNonEmptyString(value) {
    return typeof value === 'string' && value.trim().length > 0;
}
/**
 * 校验并规范化作品索引。字段缺失、类型不符、id 重复、order 不递增、路径越界都会报错。
 * @param raw 从 `project.json` 解析出的值。
 * @returns 规范化索引或全部错误。
 */
export function parseProjectIndex(raw) {
    const errors = [];
    const record = asRecord(raw);
    if (record === undefined)
        return { ok: false, errors: ['作品索引必须是 JSON 对象'] };
    // 版本 1/2/3 仍可读取：旧 storyState 迁移成 holding 事件，旧索引没有人物所知/关系则留空。
    if (record.version !== 1 && record.version !== 2 && record.version !== 3 && record.version !== PROJECT_INDEX_VERSION) {
        errors.push(`version 必须是 1、2、3 或 ${PROJECT_INDEX_VERSION}`);
    }
    const projectId = record.projectId;
    const title = record.title;
    if (!isNonEmptyString(projectId))
        errors.push('projectId 必须是非空字符串');
    if (!isNonEmptyString(title))
        errors.push('title 必须是非空字符串');
    const rawBranches = record.branches;
    const branches = [];
    if (!Array.isArray(rawBranches) || rawBranches.length === 0) {
        errors.push('branches 必须是非空数组');
    }
    else {
        const ids = new Set();
        const dirs = new Set();
        rawBranches.forEach((item, index) => {
            const branch = asRecord(item);
            if (branch === undefined) {
                errors.push(`branches[${String(index)}] 必须是对象`);
                return;
            }
            const id = branch.id;
            const branchTitle = branch.title;
            const dir = branch.dir;
            if (!isNonEmptyString(id))
                errors.push(`branches[${String(index)}].id 必须是非空字符串`);
            if (!isNonEmptyString(branchTitle))
                errors.push(`branches[${String(index)}].title 必须是非空字符串`);
            if (!isNonEmptyString(dir))
                errors.push(`branches[${String(index)}].dir 必须是非空字符串`);
            if (!isNonEmptyString(id) || !isNonEmptyString(branchTitle) || !isNonEmptyString(dir))
                return;
            const normalized = normalizeRelativePath(dir);
            if (!normalized.ok) {
                errors.push(`branches[${String(index)}].dir 不合法：${normalized.reason}`);
                return;
            }
            if (ids.has(id))
                errors.push(`支线 id 重复：${id}`);
            if (dirs.has(normalized.path))
                errors.push(`支线目录重复：${normalized.path}`);
            ids.add(id);
            dirs.add(normalized.path);
            branches.push({ id, title: branchTitle.trim(), dir: normalized.path });
        });
    }
    const rawChapters = record.chapters;
    const chapters = [];
    if (!Array.isArray(rawChapters)) {
        errors.push('chapters 必须是数组');
    }
    else {
        const ids = new Set();
        const files = new Set();
        const orders = new Set();
        rawChapters.forEach((item, index) => {
            const chapter = asRecord(item);
            if (chapter === undefined) {
                errors.push(`chapters[${String(index)}] 必须是对象`);
                return;
            }
            const id = chapter.id;
            const branchId = chapter.branchId;
            const order = chapter.order;
            const chapterTitle = chapter.title;
            const file = chapter.file;
            const chapterRevision = chapter.revisionId;
            const origin = chapter.origin;
            const adoptedAt = chapter.adoptedAt;
            const submissionId = chapter.submissionId;
            const problems = errors.length;
            if (!isNonEmptyString(id))
                errors.push(`chapters[${String(index)}].id 必须是非空字符串`);
            if (!isNonEmptyString(branchId))
                errors.push(`chapters[${String(index)}].branchId 必须是非空字符串`);
            if (typeof order !== 'number' || !Number.isSafeInteger(order) || order < 1) {
                errors.push(`chapters[${String(index)}].order 必须是正整数`);
            }
            if (!isNonEmptyString(chapterTitle))
                errors.push(`chapters[${String(index)}].title 必须是非空字符串`);
            if (!isNonEmptyString(file))
                errors.push(`chapters[${String(index)}].file 必须是非空字符串`);
            if (!isRevisionId(chapterRevision))
                errors.push(`chapters[${String(index)}].revisionId 必须是 sha256:<hex>`);
            if (origin !== 'existing' && origin !== 'writing-tool') {
                errors.push(`chapters[${String(index)}].origin 必须是 existing 或 writing-tool`);
            }
            if (!isNonEmptyString(adoptedAt))
                errors.push(`chapters[${String(index)}].adoptedAt 必须是非空字符串`);
            if (submissionId !== undefined && !isNonEmptyString(submissionId)) {
                errors.push(`chapters[${String(index)}].submissionId 必须是非空字符串`);
            }
            if (errors.length !== problems)
                return;
            const normalizedFile = normalizeRelativePath(file);
            if (!normalizedFile.ok) {
                errors.push(`chapters[${String(index)}].file 不合法：${normalizedFile.reason}`);
                return;
            }
            if (!branches.some(branch => branch.id === branchId)) {
                errors.push(`chapters[${String(index)}].branchId 指向不存在的支线：${String(branchId)}`);
                return;
            }
            const numericOrder = order;
            if (ids.has(id))
                errors.push(`章节 id 重复：${String(id)}`);
            if (files.has(normalizedFile.path))
                errors.push(`章节文件重复：${normalizedFile.path}`);
            const orderKey = `${String(branchId)}#${String(numericOrder)}`;
            if (orders.has(orderKey))
                errors.push(`支线 ${String(branchId)} 的章序号 ${String(numericOrder)} 重复`);
            ids.add(id);
            files.add(normalizedFile.path);
            orders.add(orderKey);
            chapters.push({
                id: id,
                branchId: branchId,
                order: numericOrder,
                title: chapterTitle.trim(),
                file: normalizedFile.path,
                revisionId: chapterRevision,
                origin: origin,
                ...(submissionId === undefined ? {} : { submissionId: submissionId }),
                adoptedAt: adoptedAt,
            });
        });
    }
    const rawStory = record.storyState;
    const storyState = [];
    if (rawStory !== undefined) {
        if (!Array.isArray(rawStory)) {
            errors.push('storyState 必须是数组');
        }
        else {
            rawStory.forEach((item, index) => {
                const entry = asRecord(item);
                if (entry === undefined) {
                    errors.push(`storyState[${String(index)}] 必须是对象`);
                    return;
                }
                const key = entry.key;
                const value = entry.value;
                const basis = asRecord(entry.basis);
                if (!isNonEmptyString(key))
                    errors.push(`storyState[${String(index)}].key 必须是非空字符串`);
                if (typeof value !== 'string')
                    errors.push(`storyState[${String(index)}].value 必须是字符串`);
                if (basis === undefined) {
                    errors.push(`storyState[${String(index)}].basis 必须是对象`);
                    return;
                }
                if (!isNonEmptyString(basis.chapterId))
                    errors.push(`storyState[${String(index)}].basis.chapterId 必须是非空字符串`);
                if (!isRevisionId(basis.revisionId))
                    errors.push(`storyState[${String(index)}].basis.revisionId 必须是 sha256:<hex>`);
                if (!isNonEmptyString(basis.quote))
                    errors.push(`storyState[${String(index)}].basis.quote 必须是非空字符串`);
                if (!isNonEmptyString(key) || typeof value !== 'string')
                    return;
                if (!isNonEmptyString(basis.chapterId) || !isRevisionId(basis.revisionId) || !isNonEmptyString(basis.quote))
                    return;
                storyState.push({
                    key,
                    value,
                    basis: { chapterId: basis.chapterId, revisionId: basis.revisionId, quote: basis.quote },
                });
            });
        }
    }
    const rawRecords = record.storyRecords;
    const parsedRecords = rawRecords === undefined ? undefined : parseStoryRecords(rawRecords);
    if (parsedRecords !== undefined && !parsedRecords.ok)
        errors.push(...parsedRecords.errors);
    const rawKnowledge = record.knowledgeRecords;
    const parsedKnowledge = rawKnowledge === undefined ? undefined : parseKnowledgeRecords(rawKnowledge);
    if (parsedKnowledge !== undefined && !parsedKnowledge.ok)
        errors.push(...parsedKnowledge.errors);
    const rawRelationships = record.relationshipRecords;
    const parsedRelationships = rawRelationships === undefined ? undefined : parseRelationshipRecords(rawRelationships);
    if (parsedRelationships !== undefined && !parsedRelationships.ok)
        errors.push(...parsedRelationships.errors);
    if (errors.length > 0)
        return { ok: false, errors };
    // 新索引以 storyRecords 为权威；没有 storyRecords 的旧索引把 storyState 迁进来。
    const storyRecords = parsedRecords === undefined
        ? migrateLegacyStoryState(storyState, chapterId => chapters.find(chapter => chapter.id === chapterId)?.branchId)
        : parsedRecords.ok
            ? parsedRecords.records
            : [];
    const index = {
        version: PROJECT_INDEX_VERSION,
        projectId: projectId,
        title: title.trim(),
        branches,
        chapters,
        storyRecords,
        knowledgeRecords: parsedKnowledge === undefined
            ? []
            : parsedKnowledge.ok
                ? parsedKnowledge.records
                : [],
        relationshipRecords: parsedRelationships === undefined
            ? []
            : parsedRelationships.ok
                ? parsedRelationships.records
                : [],
        storyState: deriveStoryState(storyRecords),
    };
    const tips = new Set();
    for (const chapter of index.chapters) {
        const tip = tipOfBranch(index, chapter.branchId);
        if (tip !== undefined)
            tips.add(tip.id);
    }
    return { ok: true, index };
}
