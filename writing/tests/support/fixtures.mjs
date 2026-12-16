/**
 * 离线端到端夹具：真实临时目录 + Node 本地工作区 + 脚本化作者。
 *
 * 这些辅助只用于测试，不是生产适配器：作者授权在夹具里被显式脚本化，
 * 用来证明“没有作者确认就不能采用”，而不是模拟真实界面。
 */

import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createNodeLocalBackend } from '../../dist/adapters/node-local/workspace.js';
import { WritingService } from '../../dist/application/writing-service.js';

/** 递增到毫秒的确定性时钟。 */
export function createFixedClock(startIso = '2026-01-01T00:00:00.000Z') {
  let tick = 0;
  const start = Date.parse(startIso);
  return {
    nowIso() {
      tick += 1;
      return new Date(start + tick * 1000).toISOString();
    },
  };
}

/** 脚本化的作者：记录被问到的问题，按脚本回答。 */
export class ScriptedAuthor {
  constructor() {
    this.branchQuestions = [];
    this.adoptionQuestions = [];
    this.trialPreviewQuestions = [];
    /** @type {unknown} */
    this.branchOutcome = { kind: 'declined', reason: 'no_answer' };
    /** @type {unknown | ((request: unknown) => unknown)} */
    this.adoptionOutcome = { kind: 'declined', reason: 'skipped' };
    /** @type {unknown | ((request: unknown) => unknown)} */
    this.trialPreviewOutcome = { kind: 'declined', reason: 'no_answer' };
  }

  async choosePredecessor(request) {
    this.branchQuestions.push(request);
    return typeof this.branchOutcome === 'function' ? this.branchOutcome(request) : this.branchOutcome;
  }

  async chooseTrialPreview(request) {
    this.trialPreviewQuestions.push(request);
    return typeof this.trialPreviewOutcome === 'function'
      ? this.trialPreviewOutcome(request)
      : this.trialPreviewOutcome;
  }

  async confirmAdoption(request) {
    this.adoptionQuestions.push(request);
    return typeof this.adoptionOutcome === 'function'
      ? this.adoptionOutcome(request)
      : this.adoptionOutcome;
  }
}

/** 一条支线目录下的章节原稿。 */
export async function writeChapters(root, dir, chapters) {
  await mkdir(join(root, ...dir.split('/')), { recursive: true });
  for (const [fileName, text] of Object.entries(chapters)) {
    const file = join(root, ...`${dir}/${fileName}`.split('/'));
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text, 'utf8');
  }
}

/**
 * 建一个隔离测试作品：临时目录 + 原稿 + 应用服务 + 脚本作者。
 * @param {object} options 支线与章节内容。
 */
export async function createFixture(options) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-writing-'));
  for (const branch of options.branches) {
    await writeChapters(root, branch.dir, branch.chapters ?? {});
  }
  const backend = createNodeLocalBackend({ root, now: createFixedClock().nowIso, idSeed: 0 });
  const author = new ScriptedAuthor();
  const service = new WritingService({
    author,
    clock: backend.clock,
    ids: backend.ids,
    hasher: backend.hasher,
  });
  const ctx = { sessionId: 'session-test-1', workspace: backend.workspace };
  const init = await service.initProject(ctx, {
    title: options.title ?? '测试作品',
    branches: options.branches.map(branch => ({ id: branch.id, title: branch.title, dir: branch.dir })),
  });
  if (init.ok !== true) throw new Error(`夹具初始化失败：${JSON.stringify(init)}`);
  return {
    root,
    backend,
    author,
    service,
    ctx,
    init,
    index: init,
    readText: relPath => readFile(join(root, ...relPath.split('/')), 'utf8'),
    cleanup: () => rm(root, { recursive: true, force: true }),
  };
}

/** 读取工作区相对文件；不存在返回 undefined。 */
export async function readRel(root, relPath) {
  try {
    return await readFile(join(root, ...relPath.split('/')), 'utf8');
  } catch (error) {
    if (error && error.code === 'ENOENT') return undefined;
    throw error;
  }
}

/** 列出工作区相对目录；不存在返回空数组。 */
export async function listRel(root, relDir) {
  try {
    const { readdir } = await import('node:fs/promises');
    return await readdir(join(root, ...relDir.split('/')), { recursive: false });
  } catch (error) {
    if (error && error.code === 'ENOENT') return [];
    throw error;
  }
}
