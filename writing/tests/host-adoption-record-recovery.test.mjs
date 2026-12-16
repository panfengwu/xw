/**
 * 回归：正文与索引已经提交，但采用工作记录没有保存时，Host 重启后的原卡
 * `recover_result` 只能凭原卡 + 持久化提交证据补工作记录；不重新采用、不重写正文。
 *
 * 这里不安装、不重启真实 DSH；用 Node 本地工作区和正式卡片 kind 驱动。
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createNodeLocalBackend } from '../dist/adapters/node-local/workspace.js';
import { WritingService, createCardActionAuthorization } from '../dist/index.js';
import { createFormalAdoptKind, FORMAL_ACTION } from '../dist/adapters/desktop/formal-card.js';

const sha = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
let tick = 0;
const now = () => new Date(Date.UTC(2026, 0, 1, 0, 0, tick++)).toISOString();
const author = {
  async choosePredecessor() { return { kind: 'declined', reason: 'unused' }; },
  async confirmAdoption() { return { kind: 'declined', reason: 'unused' }; },
};

function serviceFor(workspace) {
  return new WritingService({
    author,
    clock: { nowIso: now },
    ids: (() => { let n = 0; return { next: prefix => `${prefix}-${++n}` }; })(),
    hasher: { sha256: async text => sha(text) },
  });
}

async function setup(t, { stateChanges = [] } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-adoption-record-'));
  t.after(async () => { await rm(root, { recursive: true, force: true }); });
  await mkdir(join(root, '正文'), { recursive: true });
  await writeFile(join(root, '正文', '前章.md'), '他推开门，门外没有人。', 'utf8');
  const backend = createNodeLocalBackend({ root });
  const base = backend.workspace;
  const ctx = { sessionId: 'session-record', workspace: base };
  const service = serviceFor(base);
  const init = await service.initProject(ctx, {
    title: '缺采用记录', branches: [{ id: 'main', title: '主线', dir: '正文' }],
  });
  assert.equal(init.ok, true, JSON.stringify(init));
  const begun = await service.begin(ctx, {});
  assert.equal(begun.ok, true, JSON.stringify(begun));
  const draft = await service.freezeDraft(ctx, { continuationId: begun.continuationId, text: '他推开门，门外没有人。' });
  assert.equal(draft.ok, true, JSON.stringify(draft));
  const review = await service.reviewDraft(ctx, {
    continuationId: begun.continuationId, draftId: draft.draftId,
    verdict: 'pass', summary: '这一版接得上前章。', findings: [],
  });
  assert.equal(review.ok, true, JSON.stringify(review));
  const preview = await service.previewDraft(ctx, {
    continuationId: begun.continuationId, draftId: draft.draftId,
    chapterTitle: '门外的风', stateChanges,
  });
  assert.equal(preview.ok, true, JSON.stringify(preview));
  return { root, base, ctx, service, begun, draft, preview };
}

function fileSnapshot(root) {
  return (async () => {
    const indexPath = join(root, '.writing', 'project.json');
    const index = JSON.parse(await readFile(indexPath, 'utf8'));
    const chapter = index.chapters.at(-1);
    const chapterPath = join(root, ...chapter.file.split('/'));
    return {
      indexText: await readFile(indexPath, 'utf8'),
      chapterText: await readFile(chapterPath, 'utf8'),
      chapter,
      indexPath,
      chapterPath,
    };
  })();
}

async function commitWithMissingRecord(fixture) {
  const { root, base, ctx, begun, draft, preview } = fixture;
  const callId = 'original-card';
  const card = createCardActionAuthorization({ callId, previewId: preview.previewId });
  let failWork = true;
  const wrapped = Object.create(base);
  wrapped.replaceFile = async (path, text, version) => {
    if (failWork && path === `.writing/work/${begun.continuationId}.json`) {
      return { ok: false, code: 'io', message: 'simulated work-record write failure' };
    }
    return base.replaceFile(path, text, version);
  };
  const failing = serviceFor(wrapped);
  const commit = await failing.adoptDraft({ ...ctx, workspace: wrapped }, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    chapterTitle: '门外的风',
    stateChanges: preview.plan?.stateChanges ?? [],
    cardAuthorization: card,
  });
  failWork = false;
  assert.equal(commit.ok, false, JSON.stringify(commit));
  assert.equal(commit.code, 'commit_record_pending', JSON.stringify(commit));
  const workPath = join(root, '.writing', 'work', `${begun.continuationId}.json`);
  const work = JSON.parse(await readFile(workPath, 'utf8'));
  assert.equal(work.continuation.status, 'open');
  assert.equal(work.adoption, undefined);
  const before = await fileSnapshot(root);
  return { callId, card, before, workPath, continuationId: begun.continuationId };
}

async function setupAdopted(t) {
  const fixture = await setup(t);
  const callId = 'original-card';
  const card = createCardActionAuthorization({ callId, previewId: fixture.preview.previewId });
  const adopted = await fixture.service.adoptDraft(fixture.ctx, {
    continuationId: fixture.begun.continuationId,
    draftId: fixture.draft.draftId,
    chapterTitle: '门外的风',
    cardAuthorization: card,
  });
  assert.equal(adopted.ok, true, JSON.stringify(adopted));
  const before = await fileSnapshot(fixture.root);
  const workPath = join(fixture.root, '.writing', 'work', `${fixture.begun.continuationId}.json`);
  const workBefore = JSON.parse(await readFile(workPath, 'utf8'));
  return { ...fixture, callId, card, before, workPath, workBefore };
}

async function changeTrailingNewline(chapterPath, mode) {
  const original = await readFile(chapterPath, 'utf8');
  assert.ok(original.endsWith('\n'), '夹具正文应以单个换行结尾');
  const changed = mode === 'add' ? `${original}\n` : original.slice(0, -1);
  assert.notEqual(changed, original);
  await writeFile(chapterPath, changed, 'utf8');
  return changed;
}

function activeKind(service, ctx, preview) {
  let adoptCalls = 0;
  const decisions = [];
  const wirePreview = {
    previewId: preview.previewId,
    sessionId: ctx.sessionId,
    continuationId: preview.continuationId,
    draftId: preview.draftId,
    reviewId: preview.reviewId,
    textSha256: preview.draftTextSha256,
    text: preview.text,
    projectDir: '.',
    ...(preview.plan === undefined ? {} : { plan: preview.plan }),
  };
  const kind = createFormalAdoptKind({
    adopt: async input => {
      adoptCalls += 1;
      return service.adoptDraft({ ...ctx, workspace: ctx.workspace }, input);
    },
    previewOf: previewId => previewId === preview.previewId ? wirePreview : undefined,
    recover: input => service.recoverFormalAdoption({ ...ctx, workspace: ctx.workspace }, input),
    decisionOf: (_agent, callId) => decisions.find(item => item.callId === callId),
    record: (_agent, decision) => { decisions.push(decision); },
  });
  return {
    kind,
    decisions,
    get adoptCalls() { return adoptCalls; },
  };
}

function restartedKind(service, ctx) {
  let adoptCalls = 0;
  const decisions = [];
  const kind = createFormalAdoptKind({
    adopt: () => { adoptCalls += 1; throw new Error('recover_result must not re-adopt'); },
    // Host 重启后内存预览为空；只允许从持久化工作记录找回冻结计划。
    previewOf: () => undefined,
    recoverPreview: async previewId => {
      const found = await service.findDurablePreview({ ...ctx, workspace: ctx.workspace }, previewId);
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
    recover: input => service.recoverFormalAdoption({ ...ctx, workspace: ctx.workspace }, input),
    decisionOf: (_agent, callId) => decisions.find(item => item.callId === callId),
    record: (_agent, decision) => { decisions.push(decision); },
  });
  return {
    kind,
    decisions,
    get adoptCalls() { return adoptCalls; },
  };
}

function agentFor(ctx) {
  return { session: { id: ctx.sessionId } };
}

function proposalFor(callId, previewId) {
  return { callId, action: FORMAL_ACTION, details: { previewId } };
}

test('原卡提交只丢采用记录：Host 重启后 recover_result 只补记录，不重写正文/索引', async t => {
  const fixture = await setup(t);
  const committed = await commitWithMissingRecord(fixture);
  const restarted = serviceFor(fixture.base);
  const card = restartedKind(restarted, fixture.ctx);

  const verifyAfterRestart = await card.kind.act(agentFor(fixture.ctx), proposalFor(committed.callId, fixture.preview.previewId), 'verify_adopt');
  assert.equal(verifyAfterRestart.status, 'refused', '重启后的首次采用必须重新试稿，不能被当作新的采用');
  assert.equal(card.adoptCalls, 0);

  const result = await card.kind.act(agentFor(fixture.ctx), proposalFor(committed.callId, fixture.preview.previewId), 'recover_result');
  assert.equal(result.status, 'settled', JSON.stringify(result));
  assert.equal(result.decision.phase, 'author_adopted');
  assert.equal(result.decision.callId, committed.callId);
  assert.equal(card.adoptCalls, 0, 'recover_result 不能重新采用');
  assert.equal(card.decisions.length, 1);

  const after = await fileSnapshot(fixture.root);
  assert.equal(after.indexText, committed.before.indexText, '索引不能被重写');
  assert.equal(after.chapterText, committed.before.chapterText, '正文不能被重写');
  assert.equal(after.chapter.submissionId, committed.before.chapter.submissionId);

  const work = JSON.parse(await readFile(committed.workPath, 'utf8'));
  assert.equal(work.continuation.status, 'adopted');
  assert.notEqual(work.adoption, undefined);
  assert.equal(work.adoption.previewId, fixture.preview.previewId);
  assert.equal(work.adoption.authorization.callId, committed.callId);
  assert.equal(work.adoption.submissionId, committed.before.chapter.submissionId);
  assert.equal(work.adoption.chapterId, committed.before.chapter.id);

  const again = await card.kind.act(agentFor(fixture.ctx), proposalFor(committed.callId, fixture.preview.previewId), 'recover_result');
  assert.equal(again.status, 'settled', JSON.stringify(again));
  assert.equal(card.decisions.length, 1, '第二次恢复不能重复记决定');
  const workAgain = JSON.parse(await readFile(committed.workPath, 'utf8'));
  assert.equal(workAgain.adoption.adoptionId, work.adoption.adoptionId);
});

for (const mode of ['add', 'remove']) {
  test(`已有采用记录：提交后只${mode === 'add' ? '增加' : '删除'}末尾换行，原卡保持待核对`, async t => {
    const fixture = await setupAdopted(t);
    const changed = await changeTrailingNewline(fixture.before.chapterPath, mode);
    const indexBefore = await readFile(fixture.before.indexPath, 'utf8');
    const restarted = serviceFor(fixture.base);
    const card = restartedKind(restarted, fixture.ctx);

    const result = await card.kind.act(agentFor(fixture.ctx), proposalFor(fixture.callId, fixture.preview.previewId), 'recover_result');
    assert.equal(result.status, 'unconfirmed', JSON.stringify(result));
    assert.equal(card.adoptCalls, 0);
    assert.equal(card.decisions.length, 0, '证据不足不能补成功决定');
    assert.equal(await readFile(fixture.before.indexPath, 'utf8'), indexBefore, '恢复不能改写索引');
    assert.equal(await readFile(fixture.before.chapterPath, 'utf8'), changed, '恢复不能改写正文');
    const work = JSON.parse(await readFile(fixture.workPath, 'utf8'));
    assert.deepEqual(work.adoption, fixture.workBefore.adoption, '已有采用记录不能被改写');
    assert.equal(work.continuation.status, 'adopted');
  });
}

test('已有采用记录且正文未变：原卡仍正常恢复', async t => {
  const fixture = await setupAdopted(t);
  const restarted = serviceFor(fixture.base);
  const card = restartedKind(restarted, fixture.ctx);
  const result = await card.kind.act(agentFor(fixture.ctx), proposalFor(fixture.callId, fixture.preview.previewId), 'recover_result');
  assert.equal(result.status, 'settled', JSON.stringify(result));
  assert.equal(result.decision.phase, 'author_adopted');
  assert.equal(card.adoptCalls, 0);
  assert.equal(card.decisions.length, 1);
  const after = await fileSnapshot(fixture.root);
  assert.equal(after.indexText, fixture.before.indexText, '索引不能被重写');
  assert.equal(after.chapterText, fixture.before.chapterText, '正文不能被重写');
  const work = JSON.parse(await readFile(fixture.workPath, 'utf8'));
  assert.deepEqual(work.adoption, fixture.workBefore.adoption);
});

for (const mode of ['add', 'remove']) {
  test(`缺采用记录：提交后只${mode === 'add' ? '增加' : '删除'}末尾换行，原卡保持待核对`, async t => {
    const fixture = await setup(t);
    const committed = await commitWithMissingRecord(fixture);
    const changed = await changeTrailingNewline(committed.before.chapterPath, mode);
    const indexBefore = await readFile(committed.before.indexPath, 'utf8');
    const restarted = serviceFor(fixture.base);
    const card = restartedKind(restarted, fixture.ctx);

    const result = await card.kind.act(agentFor(fixture.ctx), proposalFor(committed.callId, fixture.preview.previewId), 'recover_result');
    assert.equal(result.status, 'unconfirmed', JSON.stringify(result));
    assert.equal(card.adoptCalls, 0);
    assert.equal(card.decisions.length, 0, '证据不足不能补成功决定');
    assert.equal(await readFile(committed.before.indexPath, 'utf8'), indexBefore, '恢复不能改写索引');
    assert.equal(await readFile(committed.before.chapterPath, 'utf8'), changed, '恢复不能改写正文');
    const work = JSON.parse(await readFile(committed.workPath, 'utf8'));
    assert.equal(work.continuation.status, 'open');
    assert.equal(work.adoption, undefined);
  });
}

test('正常首次采用：没有已提交章节时仍走正常采用并写入正文/索引', async t => {
  const fixture = await setup(t);
  const before = await fileSnapshot(fixture.root);
  const card = activeKind(fixture.service, fixture.ctx, fixture.preview);
  const result = await card.kind.act(agentFor(fixture.ctx), proposalFor('original-card', fixture.preview.previewId), 'verify_adopt');
  assert.equal(result.status, 'settled', JSON.stringify(result));
  assert.equal(result.decision.phase, 'author_adopted');
  assert.equal(card.adoptCalls, 1);
  assert.equal(card.decisions.length, 1);
  const after = await fileSnapshot(fixture.root);
  assert.equal(after.chapter.submissionId !== undefined, true);
  const index = JSON.parse(await readFile(after.indexPath, 'utf8'));
  assert.equal(index.chapters.length, 2);
  const chapterText = await readFile(after.chapterPath, 'utf8');
  assert.equal(chapterText, '他推开门，门外没有人。\n');
  const work = JSON.parse(await readFile(join(fixture.root, '.writing', 'work', `${fixture.begun.continuationId}.json`), 'utf8'));
  assert.equal(work.continuation.status, 'adopted');
  assert.notEqual(work.adoption, undefined);
});

test('原预览仍在时 verify_adopt 发现已提交：只补记录，正文和索引不动', async t => {
  const fixture = await setup(t);
  const committed = await commitWithMissingRecord(fixture);
  const card = activeKind(fixture.service, fixture.ctx, fixture.preview);
  const result = await card.kind.act(agentFor(fixture.ctx), proposalFor(committed.callId, fixture.preview.previewId), 'verify_adopt');
  assert.equal(result.status, 'settled', JSON.stringify(result));
  assert.equal(result.decision.phase, 'author_adopted');
  assert.equal(card.adoptCalls, 1);
  assert.equal(card.decisions.length, 1);
  const after = await fileSnapshot(fixture.root);
  assert.equal(after.indexText, committed.before.indexText, '索引不能被重写');
  assert.equal(after.chapterText, committed.before.chapterText, '正文不能被重写');
  const work = JSON.parse(await readFile(committed.workPath, 'utf8'));
  assert.equal(work.continuation.status, 'adopted');
  assert.equal(work.adoption.submissionId, committed.before.chapter.submissionId);
});

for (const mode of ['add', 'remove']) {
  test(`原预览仍在时 verify_adopt 发现已提交但只${mode === 'add' ? '增加' : '删除'}末尾换行：不得补记录或成功决定`, async t => {
    const fixture = await setup(t);
    const committed = await commitWithMissingRecord(fixture);
    const changed = await changeTrailingNewline(committed.before.chapterPath, mode);
    const indexBefore = await readFile(committed.before.indexPath, 'utf8');
    const card = activeKind(fixture.service, fixture.ctx, fixture.preview);
    const result = await card.kind.act(agentFor(fixture.ctx), proposalFor(committed.callId, fixture.preview.previewId), 'verify_adopt');
    assert.equal(result.status, 'refused', JSON.stringify(result));
    assert.match(String(result.reason), /版本不一致/u, '必须走严格证据核对，不能回落到重新写章');
    assert.equal(card.adoptCalls, 1);
    assert.equal(card.decisions.length, 0);
    assert.equal(await readFile(committed.before.indexPath, 'utf8'), indexBefore, '索引不能被改写');
    assert.equal(await readFile(committed.before.chapterPath, 'utf8'), changed, '正文不能被改写');
    const work = JSON.parse(await readFile(committed.workPath, 'utf8'));
    assert.equal(work.continuation.status, 'open');
    assert.equal(work.adoption, undefined);
  });
}

test('索引故事记录缺失时证据不足：recover_result 继续待核对，不补记录', async t => {
  const fixture = await setup(t, { stateChanges: [{ key: '门', value: '已打开', basisQuote: '他推开门' }] });
  const committed = await commitWithMissingRecord(fixture);
  const indexPath = join(fixture.root, '.writing', 'project.json');
  const tampered = JSON.parse(await readFile(indexPath, 'utf8'));
  tampered.storyRecords = [];
  tampered.storyState = [];
  await writeFile(indexPath, `${JSON.stringify(tampered, null, 2)}\n`, 'utf8');
  const tamperedText = await readFile(indexPath, 'utf8');

  const restarted = serviceFor(fixture.base);
  const card = restartedKind(restarted, fixture.ctx);
  const result = await card.kind.act(agentFor(fixture.ctx), proposalFor(committed.callId, fixture.preview.previewId), 'recover_result');
  assert.equal(result.status, 'unconfirmed', JSON.stringify(result));
  assert.equal(card.adoptCalls, 0);
  assert.equal(card.decisions.length, 0);
  assert.equal(await readFile(indexPath, 'utf8'), tamperedText, '恢复不能改写索引');
  const work = JSON.parse(await readFile(committed.workPath, 'utf8'));
  assert.equal(work.continuation.status, 'open');
  assert.equal(work.adoption, undefined);
});

test('索引章节版本被改过时证据不足：recover_result 继续待核对，不补记录', async t => {
  const fixture = await setup(t);
  const committed = await commitWithMissingRecord(fixture);
  const indexPath = join(fixture.root, '.writing', 'project.json');
  const tampered = JSON.parse(await readFile(indexPath, 'utf8'));
  tampered.chapters.at(-1).revisionId = `sha256:${'0'.repeat(64)}`;
  await writeFile(indexPath, `${JSON.stringify(tampered, null, 2)}\n`, 'utf8');
  const tamperedText = await readFile(indexPath, 'utf8');
  const chapterText = await readFile(committed.before.chapterPath, 'utf8');

  const restarted = serviceFor(fixture.base);
  const card = restartedKind(restarted, fixture.ctx);
  const result = await card.kind.act(agentFor(fixture.ctx), proposalFor(committed.callId, fixture.preview.previewId), 'recover_result');
  assert.equal(result.status, 'unconfirmed', JSON.stringify(result));
  assert.equal(card.adoptCalls, 0);
  assert.equal(card.decisions.length, 0);
  assert.equal(await readFile(indexPath, 'utf8'), tamperedText);
  assert.equal(await readFile(committed.before.chapterPath, 'utf8'), chapterText);
  const work = JSON.parse(await readFile(committed.workPath, 'utf8'));
  assert.equal(work.continuation.status, 'open');
  assert.equal(work.adoption, undefined);
});

test('换一张卡不能补记录：只认原卡 callId 匹配的提交证据', async t => {
  const fixture = await setup(t);
  const committed = await commitWithMissingRecord(fixture);
  const restarted = serviceFor(fixture.base);
  const card = restartedKind(restarted, fixture.ctx);
  const result = await card.kind.act(agentFor(fixture.ctx), proposalFor('different-card', fixture.preview.previewId), 'recover_result');
  assert.equal(result.status, 'unconfirmed', JSON.stringify(result));
  assert.equal(card.adoptCalls, 0);
  assert.equal(card.decisions.length, 0);
  const work = JSON.parse(await readFile(committed.workPath, 'utf8'));
  assert.equal(work.continuation.status, 'open');
  assert.equal(work.adoption, undefined);
});
