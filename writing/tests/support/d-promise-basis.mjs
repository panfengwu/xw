/**
 * D｜承诺履行测试辅助：只导出 probePromise，不注册测试。
 *
 * 每次调用都从独立的 v4 内存起点出发，真实调用 dist 的
 * planAdoption → projectPromises → WritingService.queryStoryRecords，
 * 不读写磁盘、不调用正式采用、不依赖 B/C/E 或任务目录。
 *
 * 只把计划返回的 nextIndex 与 chapterFile 交给只读内存工作区；drift 只改
 * 章文件的内存副本，索引里的版本号保持计划返回值不动。查询只定向本次事项，
 * 并确认 open 与 fulfilled 是否落在同一条承诺投影上。
 */

import { createHash } from 'node:crypto';
import {
  WritingService,
  finalizeChapterText,
  normalizeDraftText,
  planAdoption,
  projectPromises,
} from '../../dist/index.js';

const BRANCH_ID = 'main';
const BRANCH_TITLE = '主线';
const BRANCH_DIR = '正文';
const BASE_CHAPTER_ID = 'ch-d-001';
const BASE_CHAPTER_TITLE = '起点';
const BASE_CHAPTER_TEXT = 'P01在码头等P02。\nP02把货单收好。';
const NEW_CHAPTER_ID = 'ch-d-002';
const NEW_CHAPTER_TITLE = '许诺';
const PROMISOR = 'P01';
const PROMISEE = 'P02';
const BASE_ADOPTED_AT = '2026-01-01T00:00:00.000Z';
const NEW_ADOPTED_AT = '2026-01-02T00:00:00.000Z';
const SESSION_ID = 'd-promise-basis-readonly';

function sha256Revision(text) {
  return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}

function chapterRevisionOf(text) {
  return sha256Revision(finalizeChapterText(text));
}

/** 独立 v4 内存起点：只有一条已登记的前章，没有任何故事记录。 */
function createBaseIndex() {
  return {
    version: 4,
    projectId: 'd-promise-basis-fixture',
    title: 'D线合成作品',
    branches: [{ id: BRANCH_ID, title: BRANCH_TITLE, dir: BRANCH_DIR }],
    chapters: [{
      id: BASE_CHAPTER_ID,
      branchId: BRANCH_ID,
      order: 1,
      title: BASE_CHAPTER_TITLE,
      file: `${BRANCH_DIR}/第001章-${BASE_CHAPTER_TITLE}.md`,
      revisionId: chapterRevisionOf(BASE_CHAPTER_TEXT),
      origin: 'existing',
      adoptedAt: BASE_ADOPTED_AT,
    }],
    storyRecords: [],
    knowledgeRecords: [],
    relationshipRecords: [],
    storyState: [],
  };
}

/** 只读内存工作区：只实现读取；没有写入、删除或修改接口。 */
function createReadOnlyWorkspace(files) {
  const contents = new Map(Object.entries(files));
  return Object.freeze({
    rootDisplay: 'memory://d-promise-basis',
    async readText(relPath) {
      if (!contents.has(relPath)) {
        return { ok: false, code: 'not_found', message: `${relPath} 不存在` };
      }
      return { ok: true, text: contents.get(relPath), version: 'memory:1' };
    },
  });
}

/** 只读查询用服务；作者决定与编号生成在查询路径上不会被调用。 */
function createReadService() {
  const notUsed = async () => {
    throw new Error('只读查询不应请求作者决定');
  };
  return new WritingService({
    author: { choosePredecessor: notUsed, confirmAdoption: notUsed },
    clock: { nowIso: () => NEW_ADOPTED_AT },
    ids: { next: prefix => `${prefix}-d-readonly` },
    hasher: {
      async sha256(text) {
        return sha256Revision(text);
      },
    },
  });
}

/**
 * 同一计划里先提交 open；传入 settled 时再以同一事项的承诺身份提交 fulfilled，
 * 不预填内部生成的记录 ID，由产品自己判断是否追加到同一承诺。
 */
function promiseProposals({ content, opened, settled }) {
  const proposals = [{
    kind: 'promise',
    promiseKind: 'promise',
    promisor: PROMISOR,
    promisee: PROMISEE,
    content,
    basisQuote: opened,
  }];
  if (settled !== undefined) {
    proposals.push({
      kind: 'promise',
      promiseKind: 'promise',
      promisor: PROMISOR,
      promisee: PROMISEE,
      content,
      status: 'fulfilled',
      basisQuote: settled,
    });
  }
  return proposals;
}

/**
 * 查询端漂移只改内存章文件副本：优先去掉本次结清引用的原句，其次去掉许诺
 * 原句，都不存在时只在末尾多留一个换行。索引对象与 revisionId 不随之改动。
 */
function driftChapterCopy(text, { opened, settled }) {
  const candidates = [settled, opened]
    .filter(value => typeof value === 'string' && value.trim().length > 0)
    .map(value => value.trim());
  for (const quote of candidates) {
    if (text.includes(quote)) return text.split(quote).join('');
  }
  return `${text}\n`;
}

/**
 * 走一次承诺计划与只读查询。
 *
 * @param {{ text: string, content: string, opened: string, settled?: string, drift?: boolean }} input
 * @returns {Promise<{ planOk: boolean, code: string | null, status: string | null,
 *   latestBasis: string | null, sourceStatus: string | null,
 *   statusReview: string | null, pending: number | null }>}
 */
export async function probePromise(input) {
  const { text, content, opened, settled, drift } = input ?? {};
  // 与普通冻结稿一致，版本和计划都基于同一份 LF 正文，引文仍按原样提交。
  const draft = normalizeDraftText(text);
  const plan = draft.ok ? planAdoption(createBaseIndex(), {
    branchId: BRANCH_ID,
    predecessorChapterId: BASE_CHAPTER_ID,
    chapterId: NEW_CHAPTER_ID,
    chapterTitle: NEW_CHAPTER_TITLE,
    draftText: draft.text,
    chapterRevisionId: chapterRevisionOf(draft.text),
    nowIso: NEW_ADOPTED_AT,
    stateChanges: promiseProposals({ content, opened, settled }),
  }) : draft;
  if (!plan.ok) {
    return {
      planOk: false,
      code: plan.code,
      status: null,
      latestBasis: null,
      sourceStatus: null,
      statusReview: null,
      pending: null,
    };
  }

  const matter = typeof content === 'string' ? content.trim() : content;
  const projected = projectPromises(plan.nextIndex.storyRecords)
    .filter(promise => promise.content === matter);
  if (projected.length !== 1) {
    throw new Error(`本事项应只有一条承诺投影，实际 ${String(projected.length)} 条；无法确认两次更新属于同一承诺`);
  }
  const target = projected[0];
  const expectedEvents = settled === undefined ? 1 : 2;
  if (target.events.length !== expectedEvents) {
    throw new Error(`同一承诺应记录 ${String(expectedEvents)} 次更新，实际 ${String(target.events.length)} 次；不能把不同承诺按同一事项汇总`);
  }

  // 只把计划返回的 nextIndex 与 chapterFile 交给内存读接口；drift 仅作用于章文件副本。
  const chapterText = drift === true
    ? driftChapterCopy(plan.chapterFile.text, { opened, settled })
    : plan.chapterFile.text;
  const files = {
    '.writing/project.json': JSON.stringify(plan.nextIndex),
    [plan.chapterFile.path]: chapterText,
  };
  const service = createReadService();
  const ctx = { sessionId: SESSION_ID, workspace: createReadOnlyWorkspace(files) };

  const history = await service.queryStoryRecords(ctx, { scope: 'history', matters: [matter] });
  if (!history.ok) {
    throw new Error(`history 查询失败：${history.code}`);
  }
  const targetHistory = history.promises.find(promise => promise.promiseId === target.promiseId);
  if (targetHistory === undefined) {
    throw new Error('history 查询没有返回计划产生的同一条承诺');
  }
  if (targetHistory.historyCount !== expectedEvents) {
    throw new Error(`history 投影的更新次数与计划不一致：${String(targetHistory.historyCount)} ≠ ${String(expectedEvents)}`);
  }

  const pendingQuery = await service.queryStoryRecords(ctx, { scope: 'pending', matters: [matter] });
  if (!pendingQuery.ok) {
    throw new Error(`pending 查询失败：${pendingQuery.code}`);
  }
  const pending = pendingQuery.promises
    .filter(promise => promise.promiseId === target.promiseId)
    .length;

  return {
    planOk: true,
    code: null,
    // 以下均取查询投影字段，不把传入参数或计划中间值直接当结果。
    status: targetHistory.status,
    latestBasis: targetHistory.statusSince.quote,
    sourceStatus: targetHistory.statusSince.sourceStatus,
    statusReview: targetHistory.statusReview,
    pending,
  };
}
