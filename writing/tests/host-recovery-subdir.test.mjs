/**
 * 回归：子目录作品已正式提交、仅 Host 决定日志写失败时，重建插件实例后原卡
 * `recover_result` 恢复。
 *
 * 这里走电脑版 `DshFsWorkspace`（原缺陷所在适配器）与正式卡片 kind，不安装、不重启 DSH；
 * 文件服务来自 `createFakeDshHost`，不等于真实宿主真机验证。
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { NodeFsWorkspace, createNodeLocalBackend } from '../dist/adapters/node-local/workspace.js';
import { WritingService } from '../dist/application/writing-service.js';
import { createFormalAdoptKind, FORMAL_ACTION } from '../dist/adapters/desktop/formal-card.js';
import { createDshWorkspace } from '../dist/adapters/desktop/workspace.js';
import { createFakeDshHost } from './support/fake-dsh-host.mjs';

const hosts = [];
after(async () => {
  await Promise.all(hosts.map(host => host.dispose()));
});

const SESSION_ID = 'fixture-session';
const SEED_TEXT = '看守把木牌翻到背面。';
const sha256 = text => createHash('sha256').update(text, 'utf8').digest('hex');

function projectAbs(root, projectDir) {
  return projectDir === '.' ? root : join(root, ...projectDir.split('/'));
}

async function readJson(absolute) {
  return JSON.parse(await readFile(absolute, 'utf8'));
}

function indexAbs(root, projectDir) {
  return join(projectAbs(root, projectDir), '.writing', 'project.json');
}

function workAbs(root, projectDir, continuationId) {
  return join(projectAbs(root, projectDir), '.writing', 'work', `${continuationId}.json`);
}

/** 建一个虚构作品根目录与宿主替身。 */
async function createWorkspace() {
  const root = await mkdtemp(join(tmpdir(), 'dsh-writing-recovery-'));
  const host = createFakeDshHost({ root });
  hosts.push(host);
  const agent = { id: 'fixture-agent', session: { id: SESSION_ID, header: { cwd: root } } };
  return { root, host, agent };
}

/**
 * 建一个插件实例：每次重建都得到新的内存预览登记器，磁盘与 Host 决定由调用方保留。
 * @returns 实例的 root / service / ctx / kind / 预览表 / 已记录决定 / 待注入失败的原卡 callId
 */
async function createInstance(workspace, { idSeed = 0 } = {}) {
  const { root, host, agent } = workspace;
  const binding = await createDshWorkspace(
    host.ctx.get('fs'),
    agent,
    host.ctx.get('workingDirectory'),
    undefined,
    undefined,
  );
  const ctx = { sessionId: SESSION_ID, workspace: binding.workspace };
  const backend = createNodeLocalBackend({ root, now: () => '2026-01-01T00:00:00.000Z', idSeed });
  const service = new WritingService({
    author: {
      async choosePredecessor() { return { kind: 'declined', reason: 'unused' }; },
      async confirmAdoption() { return { kind: 'declined', reason: 'unused' }; },
    },
    clock: backend.clock,
    ids: backend.ids,
    hasher: backend.hasher,
  });
  const previews = new Map();
  const decisions = [];
  const dropRecordOnce = new Set();
  const kind = createFormalAdoptKind({
    adopt: input => service.adoptDraft(ctx, input),
    previewOf: previewId => previews.get(previewId),
    recover: input => service.recoverFormalAdoption(ctx, input),
    recoverPreview: async previewId => {
      const found = await service.findDurablePreview(ctx, previewId);
      if (found === undefined) return undefined;
      const preview = found.preview;
      return {
        previewId: preview.previewId,
        sessionId: preview.sessionId,
        continuationId: found.continuationId,
        draftId: preview.draftId,
        reviewId: preview.reviewId,
        textSha256: preview.draftTextSha256,
        projectDir: found.projectDir,
        ...(preview.plan === undefined ? {} : { plan: preview.plan }),
      };
    },
    decisionOf: (_agent, callId) => decisions.find(item => item.callId === callId),
    record: (_agent, decision) => {
      if (dropRecordOnce.delete(decision.callId)) throw new Error('注入的 Host 决定记录失败（只一次）');
      decisions.push(decision);
    },
  });
  return { root, ctx, service, kind, previews, decisions, dropRecordOnce, agent };
}

/** 原卡提交：写正文/索引/采用记录都成功，只让决定日志写失败一次。 */
async function submitViaCard(instance, projectDir, { callId, text, chapterTitle, basisQuote }) {
  const { root } = instance;
  await mkdir(join(projectAbs(root, projectDir), '正文'), { recursive: true });
  await writeFile(join(projectAbs(root, projectDir), '正文', '起头.md'), SEED_TEXT, 'utf8');
  const init = await instance.service.initProject(instance.ctx, {
    projectDir,
    title: '纸船',
    branches: [{ id: 'main', title: '主线', dir: '正文' }],
  });
  assert.equal(init.ok, true, JSON.stringify(init));
  const begun = await instance.service.begin(instance.ctx, { projectDir });
  assert.equal(begun.ok, true, JSON.stringify(begun));
  assert.equal(begun.predecessor.text, SEED_TEXT);
  const drafts = await instance.service.freezeDraft(instance.ctx, {
    projectDir,
    continuationId: begun.continuationId,
    text,
  });
  assert.equal(drafts.ok, true, JSON.stringify(drafts));
  const reviewed = await instance.service.reviewDraft(instance.ctx, {
    projectDir,
    continuationId: begun.continuationId,
    draftId: drafts.draftId,
    verdict: 'pass',
    summary: '这一版接上了前章的木牌。',
    findings: [],
  });
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  const preview = await instance.service.previewDraft(instance.ctx, {
    projectDir,
    continuationId: begun.continuationId,
    draftId: drafts.draftId,
    chapterTitle,
    stateChanges: [{ key: '匣', value: '已归还', basisQuote }],
  });
  assert.equal(preview.ok, true, JSON.stringify(preview));
  instance.previews.set(preview.previewId, {
    previewId: preview.previewId,
    sessionId: SESSION_ID,
    continuationId: begun.continuationId,
    draftId: drafts.draftId,
    reviewId: preview.reviewId,
    textSha256: preview.draftTextSha256,
    projectDir,
    plan: preview.plan,
  });
  const proposal = { callId, action: FORMAL_ACTION, details: { previewId: preview.previewId } };
  instance.dropRecordOnce.add(callId);
  const act = await instance.kind.act(instance.agent, proposal, 'verify_adopt');
  return { continuationId: begun.continuationId, preview, proposal, act };
}

/** 恢复前后要逐字节核对的索引、正文与工作记录快照。 */
async function fileSnapshot(root, projectDir, continuationId) {
  const indexText = await readFile(indexAbs(root, projectDir), 'utf8');
  const parsed = JSON.parse(indexText);
  const chapter = parsed.chapters.at(-1);
  const chapterText = await readFile(join(projectAbs(root, projectDir), ...chapter.file.split('/')), 'utf8');
  const workText = await readFile(workAbs(root, projectDir, continuationId), 'utf8');
  return {
    indexSha256: sha256(indexText),
    chapterSha256: sha256(chapterText),
    workSha256: sha256(workText),
    chapterCount: parsed.chapters.length,
    submissionId: chapter.submissionId,
    adoption: JSON.parse(workText).adoption,
  };
}

test('工作区根目录两种写法与一层子目录的条目相对路径', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-writing-paths-'));
  const host = createFakeDshHost({ root });
  hosts.push(host);
  const agent = { id: 'fixture-agent', session: { id: SESSION_ID, header: { cwd: root } } };
  await mkdir(join(root, '一', '二'), { recursive: true });

  const desktop = await createDshWorkspace(
    host.ctx.get('fs'),
    agent,
    host.ctx.get('workingDirectory'),
    undefined,
    undefined,
  );
  const desktopEmpty = await desktop.workspace.list('');
  const desktopDot = await desktop.workspace.list('.');
  const desktopOne = await desktop.workspace.list('一');
  assert.equal(desktopEmpty.ok, true);
  assert.equal(desktopDot.ok, true);
  assert.equal(desktopOne.ok, true);
  assert.deepEqual(desktopEmpty.entries.map(entry => entry.relPath), ['一']);
  assert.deepEqual(desktopDot.entries.map(entry => entry.relPath), ['一']);
  assert.deepEqual(desktopOne.entries.map(entry => entry.relPath), ['一/二']);

  // 同一契约在离线适配器上保持一致，避免两套适配器对根目录的写法分叉。
  const nodeLocal = new NodeFsWorkspace(root);
  const nodeEmpty = await nodeLocal.list('');
  const nodeDot = await nodeLocal.list('.');
  assert.equal(nodeEmpty.ok, true);
  assert.equal(nodeDot.ok, true);
  assert.deepEqual(nodeEmpty.entries.map(entry => entry.relPath), ['一']);
  assert.deepEqual(nodeDot.entries.map(entry => entry.relPath), ['一']);
});

for (const projectDir of ['.', '一']) {
  test(`${projectDir === '.' ? '根目录' : '一层子目录'}作品：原卡提交仅决定日志失败，重启后只补一条 author_adopted`, async () => {
    const workspace = await createWorkspace();
    const first = await createInstance(workspace, { idSeed: 10 });
    const callId = `call-${projectDir === '.' ? 'root' : 'one'}`;
    const submitted = await submitViaCard(first, projectDir, {
      callId,
      text: '门房把空匣还给他。',
      chapterTitle: '空匣',
      basisQuote: '空匣',
    });
    assert.equal(submitted.act.status, 'unconfirmed', JSON.stringify(submitted.act));
    assert.equal(first.decisions.length, 0);
    const before = await fileSnapshot(workspace.root, projectDir, submitted.continuationId);
    assert.equal(before.chapterCount, 2);
    assert.equal(before.adoption !== undefined, true);
    assert.equal(before.adoption.submissionId, before.submissionId);

    // 重建插件实例：内存预览清空，磁盘与决定存储保留。
    const restarted = await createInstance(workspace, { idSeed: 20 });
    const verify = await restarted.kind.act(restarted.agent, submitted.proposal, 'verify_adopt');
    assert.equal(verify.status, 'refused', JSON.stringify(verify));
    const recovered = await restarted.kind.act(restarted.agent, submitted.proposal, 'recover_result');
    assert.equal(recovered.status, 'settled', JSON.stringify(recovered));
    assert.equal(recovered.decision.phase, 'author_adopted');
    assert.equal(recovered.decision.callId, callId);
    assert.equal(restarted.decisions.length, 1);
    const again = await restarted.kind.act(restarted.agent, submitted.proposal, 'recover_result');
    assert.equal(again.status, 'settled', JSON.stringify(again));
    assert.equal(again.decision.callId, callId);
    assert.equal(again.decision.phase, 'author_adopted');
    assert.equal(restarted.decisions.length, 1);

    const after = await fileSnapshot(workspace.root, projectDir, submitted.continuationId);
    assert.deepEqual(after, before);
  });
}

test('负向：换会话或换卡不能补成功决定', async () => {
  const workspace = await createWorkspace();
  const first = await createInstance(workspace, { idSeed: 30 });
  const submitted = await submitViaCard(first, '一', {
    callId: 'call-negative',
    text: '他把空匣放在门槛上。',
    chapterTitle: '门槛',
    basisQuote: '空匣',
  });
  assert.equal(submitted.act.status, 'unconfirmed');

  const restarted = await createInstance(workspace, { idSeed: 31 });
  const otherSession = { id: 'other-agent', session: { id: 'another-session', header: { cwd: workspace.root } } };
  const swappedSession = await restarted.kind.act(otherSession, submitted.proposal, 'recover_result');
  assert.equal(swappedSession.status, 'refused', JSON.stringify(swappedSession));
  assert.equal(restarted.decisions.length, 0);

  const otherCard = { callId: 'call-other', action: FORMAL_ACTION, details: { previewId: submitted.preview.previewId } };
  const swappedCard = await restarted.kind.act(restarted.agent, otherCard, 'recover_result');
  assert.equal(swappedCard.status, 'unconfirmed', JSON.stringify(swappedCard));
  assert.equal(restarted.decisions.length, 0);
});

test('负向：正文被改动后不能补成功决定', async () => {
  const workspace = await createWorkspace();
  const first = await createInstance(workspace, { idSeed: 40 });
  const submitted = await submitViaCard(first, '一', {
    callId: 'call-tampered',
    text: '屋檐下多了一只纸船。',
    chapterTitle: '纸船',
    basisQuote: '纸船',
  });
  assert.equal(submitted.act.status, 'unconfirmed');
  const index = await readJson(indexAbs(workspace.root, '一'));
  const chapterFile = join(projectAbs(workspace.root, '一'), ...index.chapters.at(-1).file.split('/'));
  await writeFile(chapterFile, `${await readFile(chapterFile, 'utf8')}多出来的一句。`, 'utf8');

  const restarted = await createInstance(workspace, { idSeed: 41 });
  const recovered = await restarted.kind.act(restarted.agent, submitted.proposal, 'recover_result');
  assert.equal(recovered.status, 'unconfirmed', JSON.stringify(recovered));
  assert.equal(restarted.decisions.length, 0);
});

test('五层目录：证据齐全仍受既有扫描预算限制，不补决定', async () => {
  const projectDir = '一/二/三/四/五';
  const workspace = await createWorkspace();
  const first = await createInstance(workspace, { idSeed: 50 });
  const submitted = await submitViaCard(first, projectDir, {
    callId: 'call-five',
    text: '五层门后没有回声。',
    chapterTitle: '五层',
    basisQuote: '五层',
  });
  assert.equal(submitted.act.status, 'unconfirmed');
  const index = await readJson(indexAbs(workspace.root, projectDir));
  assert.equal(index.chapters.length, 2);
  const work = await readJson(workAbs(workspace.root, projectDir, submitted.continuationId));
  assert.equal(work.continuation.status, 'adopted');
  assert.equal(typeof work.adoption.submissionId, 'string');

  const restarted = await createInstance(workspace, { idSeed: 51 });
  const recovered = await restarted.kind.act(restarted.agent, submitted.proposal, 'recover_result');
  assert.equal(recovered.status, 'refused', JSON.stringify(recovered));
  assert.equal(restarted.decisions.length, 0);
});
