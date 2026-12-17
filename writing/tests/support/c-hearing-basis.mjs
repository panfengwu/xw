/**
 * C 线人物听闻探针：只做内存计划与只读角色查询。这是测试辅助，不是产品接口。
 *
 * 回答的问题：一段文字出现在原文里，是否足以成为某人的听闻？
 *
 * 真实入口（只使用已编译 dist，不构建、不安装）：
 * - domain/project.js planAdoption：内存中的提交计划。它先核对依据原句是否原样出现在
 *   拟采用正文里，再调用 domain/knowledge.js applyKnowledgeChanges 核对
 *   perceivedText 是否原样出现在依据原句里。本辅助不绕开计划、不重复自判这两条规则，
 *   拒绝码一律取计划实际返回的产品业务码。
 * - application/writing-service.js WritingService.queryKnowledge：按 holder 只读查询角色视图。
 * 不调用 adoptDraft，不写正式文件，不提供写接口。
 *
 * 契约：probeHearing({text, basisQuote, content, perceivedText?, drift?:boolean})
 *   => {planOk, code, returned, sourceStatus, withheld, otherCount}
 * - 默认 holder=P02、source=P01，额外只查 P03；候选固定 acquisition:'heard'，不按固定词或编号分支。
 * - 缺 perceivedText 时不代填，也不从 content 回退。
 * - planOk 只表示计划接受了主笔提交的候选记录；returned 只表示目标人查询实际拿到无扣留的
 *   正内容。两者都不是“程序判断确实听见”：sourceStatus='verified' 只说明依据句在当章原文里
 *   且版本匹配，不说明叙述上下文真的成立。
 * - 计划拒绝：code 保留产品业务码；下游未跑，returned/sourceStatus/withheld/otherCount 为 null。
 * - drift:true 只在查询端内存副本上给章末多一个换行，不改索引版本号。
 * - 每次调用新建 v4 内存索引、工作记录、只读内存工作区与查询服务；不修改输入，不用全局缓存。
 */

import { createHash } from 'node:crypto';
import { normalizeDraftText } from '../../dist/domain/continuation.js';
import {
  PROJECT_INDEX_PATH,
  PROJECT_INDEX_VERSION,
  finalizeChapterText,
  planAdoption,
  revisionId,
  workPath,
} from '../../dist/domain/project.js';
import { WritingService } from '../../dist/application/writing-service.js';

const TARGET_HOLDER = 'P02';
const SOURCE_HOLDER = 'P01';
const OTHER_HOLDER = 'P03';

const PROJECT_ID = 'c-hearing-memory-project';
const PROJECT_TITLE = 'C线听闻内存试件';
const BRANCH = Object.freeze({ id: 'main', title: '主线', dir: '正文' });
const BASE_CHAPTER_ID = 'ch-main-001';
const NEW_CHAPTER_ID = 'ch-main-002';
const NEW_CHAPTER_TITLE = '听闻';
const NOW_ISO = '2026-01-02T00:00:00.000Z';
const CONTINUATION_ID = 'c-hearing-cont-1';
const CONTINUATION_CREATED_AT = '2026-01-02T00:00:01.000Z';
const SESSION_ID = 'c-hearing-basis-probe';

function sha256Hex(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function revisionOf(text) {
  return revisionId(sha256Hex(text));
}

/** 与 WritingService.readChapterFile / loadStorySourceChecks 相同的换行规范化。 */
function normalizeNewlines(text) {
  return text.replace(/\r\n?/gu, '\n');
}

const BASE_TEXT = finalizeChapterText('第一章：P01把旧样卡收进抽屉，P02在门边。');
const BASE_CHAPTER = Object.freeze({
  id: BASE_CHAPTER_ID,
  branchId: BRANCH.id,
  order: 1,
  title: '起点',
  file: `${BRANCH.dir}/第001章-起点.md`,
  revisionId: revisionOf(BASE_TEXT),
  origin: 'existing',
  adoptedAt: '2026-01-01T00:00:00.000Z',
});

/** 每次调用都新建 v4 索引，不复用上一个用例的对象或缓存。 */
function createBaseIndex() {
  return {
    version: PROJECT_INDEX_VERSION,
    projectId: PROJECT_ID,
    title: PROJECT_TITLE,
    branches: [{ ...BRANCH }],
    chapters: [{ ...BASE_CHAPTER }],
    storyRecords: [],
    knowledgeRecords: [],
    relationshipRecords: [],
    storyState: [],
  };
}

/**
 * 主笔候选：固定 P02 从 P01 处 heard，只传文本字段。
 * 缺 perceivedText 时保持字段缺省，绝不从 content 代填。
 */
function buildCandidate(input) {
  const { basisQuote, content, perceivedText } = input;
  return {
    holder: TARGET_HOLDER,
    source: SOURCE_HOLDER,
    acquisition: 'heard',
    content,
    ...(perceivedText === undefined ? {} : { perceivedText }),
    basisQuote,
  };
}

/**
 * 只读内存工作区：读接口足够 queryKnowledge 使用；任何写入都会抛错并留下记录。
 * 不暴露真实文件系统，也不提供正式写入或采用能力。
 */
function createReadOnlyWorkspace(files) {
  const store = new Map(Object.entries(files));
  const state = { reads: [], writeAttempts: [], store };
  const refuseWrite = (method, relPath) => {
    state.writeAttempts.push(`${method}:${relPath}`);
    const error = new Error(`只读内存工作区拒绝写入：${method} ${relPath}`);
    error.code = 'read_only_probe_workspace';
    throw error;
  };
  const workspace = {
    rootDisplay: 'memory://c-hearing-basis',
    async identityOf(relPath) {
      if (!store.has(relPath)) return { ok: false, code: 'io', message: `内存工作区没有 ${relPath}` };
      return { ok: true, identity: `memory:${relPath}`, canonicalPath: relPath };
    },
    async readText(relPath) {
      const text = store.get(relPath);
      if (text === undefined) return { ok: false, code: 'not_found', message: `内存工作区没有 ${relPath}` };
      state.reads.push(relPath);
      return { ok: true, text };
    },
    async stat(relPath) {
      if (!store.has(relPath)) return { ok: true, exists: false };
      return { ok: true, exists: true, kind: 'file' };
    },
    async list(relDir) {
      const prefix = relDir === '.' || relDir === '' ? '' : `${relDir}/`;
      const entries = [];
      for (const path of store.keys()) {
        if (!path.startsWith(prefix)) continue;
        const rest = path.slice(prefix.length);
        if (rest.length === 0 || rest.includes('/')) continue;
        entries.push({ name: rest, relPath: path, kind: 'file' });
      }
      return { ok: true, entries };
    },
    async createFile(relPath) {
      return refuseWrite('createFile', relPath);
    },
    async replaceFile(relPath) {
      return refuseWrite('replaceFile', relPath);
    },
    async deleteFile(relPath) {
      return refuseWrite('deleteFile', relPath);
    },
  };
  return { workspace, state };
}

/**
 * 用计划实际返回的 nextIndex、chapterFile 和指向新章的临时普通 continuation 组装工作记录。
 * 不写正式采用记录，drafts/reviews/previews 为空。
 */
function buildWorkRecord(plan) {
  const { chapter, chapterFile, nextIndex } = plan;
  const branch = nextIndex.branches.find(item => item.id === chapter.branchId);
  return {
    version: 1,
    continuation: {
      continuationId: CONTINUATION_ID,
      projectId: nextIndex.projectId,
      projectDir: '.',
      branchId: chapter.branchId,
      branchTitle: branch === undefined ? chapter.branchId : branch.title,
      predecessor: {
        chapterId: chapter.id,
        revisionId: chapter.revisionId,
        title: chapter.title,
        file: chapter.file,
        order: chapter.order,
        textSha256: revisionOf(normalizeNewlines(chapterFile.text)),
      },
      createdAt: CONTINUATION_CREATED_AT,
      status: 'open',
    },
    drafts: [],
    reviews: [],
    previews: [],
  };
}

function failureCodeOf(result) {
  return result !== null && typeof result === 'object' && typeof result.code === 'string' && result.code.length > 0
    ? result.code
    : null;
}

/**
 * 内存计划 + 只读角色查询。
 * @param {{text: string, basisQuote: string, content: string, perceivedText?: string, drift?: boolean}} input
 * @returns {Promise<{planOk: boolean, code: string | null, returned: boolean | null, sourceStatus: string | null, withheld: string | null, otherCount: number | null}>}
 */
export async function probeHearing(input) {
  const { text, basisQuote, content, perceivedText, drift } = input ?? {};
  const candidate = buildCandidate({ basisQuote, content, perceivedText });

  // 服务先冻结正文，再对提交的原句作精确核对。只规范化正文，不调整候选。
  const draft = normalizeDraftText(text);
  // planAdoption 内部会调用 domain/knowledge.js 的 applyKnowledgeChanges：
  // 依据原句必须出现在 draftText 里，perceivedText 必须原样出现在依据原句里。
  const plan = draft.ok ? planAdoption(createBaseIndex(), {
    branchId: BRANCH.id,
    predecessorChapterId: BASE_CHAPTER_ID,
    chapterId: NEW_CHAPTER_ID,
    chapterTitle: NEW_CHAPTER_TITLE,
    draftText: draft.text,
    chapterRevisionId: revisionOf(finalizeChapterText(draft.text)),
    nowIso: NOW_ISO,
    stateChanges: [],
    knowledgeChanges: [candidate],
  }) : draft;

  if (plan.ok !== true) {
    // 计划拒绝：保留产品业务码；下游未跑，不能编造成功、0 条或已听见。
    return {
      planOk: false,
      code: failureCodeOf(plan),
      returned: null,
      sourceStatus: null,
      withheld: null,
      otherCount: null,
    };
  }

  // 漂移只在查询端副本上给章末多一个换行；索引里的 revisionId 仍是原版本。
  const queryChapterText = drift === true ? `${plan.chapterFile.text}\n` : plan.chapterFile.text;
  const work = buildWorkRecord(plan);
  const files = {
    [PROJECT_INDEX_PATH]: `${JSON.stringify(plan.nextIndex, null, 2)}\n`,
    [BASE_CHAPTER.file]: BASE_TEXT,
    [plan.chapterFile.path]: queryChapterText,
    [workPath(CONTINUATION_ID)]: `${JSON.stringify(work, null, 2)}\n`,
  };

  const { workspace, state } = createReadOnlyWorkspace(files);
  // 作者端口保持不可用：本探针绝不调用正式采用；时钟/编号用固定值，哈希用真实 SHA-256。
  const service = new WritingService({
    author: {
      async choosePredecessor() {
        throw new Error('只读探针不提供作者选择');
      },
      async confirmAdoption() {
        throw new Error('只读探针不调用正式采用');
      },
    },
    clock: { nowIso: () => NOW_ISO },
    ids: { next: prefix => `${prefix}-readonly` },
    hasher: { sha256: async value => revisionOf(value) },
  });
  const ctx = { sessionId: SESSION_ID, workspace };

  const targetQuery = await service.queryKnowledge(ctx, {
    continuationId: CONTINUATION_ID,
    view: 'character',
    holder: TARGET_HOLDER,
  });
  const otherQuery = await service.queryKnowledge(ctx, {
    continuationId: CONTINUATION_ID,
    view: 'character',
    holder: OTHER_HOLDER,
  });

  // 只读不变量：查询期间不允许任何写入，内存文件也不能被改动。
  if (state.writeAttempts.length > 0) {
    throw new Error(`只读查询尝试写入：${state.writeAttempts.join('; ')}`);
  }
  for (const [path, value] of Object.entries(files)) {
    if (state.store.get(path) !== value) throw new Error(`只读查询改动了内存文件：${path}`);
  }
  if (state.store.size !== Object.keys(files).length) throw new Error('只读查询增删了内存文件');

  const targetOk = targetQuery !== null && typeof targetQuery === 'object' && targetQuery.ok === true;
  const otherOk = otherQuery !== null && typeof otherQuery === 'object' && otherQuery.ok === true;
  const targetItems = targetOk && Array.isArray(targetQuery.knowledge) ? targetQuery.knowledge : [];
  const otherItems = otherOk && Array.isArray(otherQuery.knowledge) ? otherQuery.knowledge : [];
  const targetItem = targetItems.find(item => item?.holder === TARGET_HOLDER) ?? targetItems[0];

  // returned 只认“没有 withheld 且有非空 content 的正内容”。
  // 缺 perceivedText 时 content/perceivedText 都没有，不能用空值相等或写手摘要充数。
  const returned = targetOk && targetItems.some(item =>
    item !== null && typeof item === 'object'
    && item.withheld === undefined
    && typeof item.content === 'string' && item.content.trim().length > 0);

  const sourceStatus = targetItem !== undefined && typeof targetItem.acquiredAt?.sourceStatus === 'string'
    ? targetItem.acquiredAt.sourceStatus
    : null;
  const withheld = targetItem !== undefined && typeof targetItem.withheld === 'string'
    ? targetItem.withheld
    : null;
  const otherCount = otherOk ? otherItems.length : null;

  // code 成功为 null；计划成功但任一查询失败时保留该查询的产品业务码，不编造成功。
  const targetFailure = targetOk ? null : failureCodeOf(targetQuery);
  const otherFailure = otherOk ? null : failureCodeOf(otherQuery);

  return {
    planOk: true,
    code: targetFailure ?? otherFailure,
    returned,
    sourceStatus,
    withheld,
    otherCount,
  };
}
