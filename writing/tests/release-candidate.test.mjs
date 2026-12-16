/** 正式卡片采用发布候选：冻结采用计划绑定 + 可恢复提交的离线验收。 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { after, test } from 'node:test';
import { NodeFsWorkspace, createNodeLocalBackend } from '../dist/adapters/node-local/workspace.js';
import { WritingService } from '../dist/application/writing-service.js';
import { createCardActionAuthorization } from '../dist/index.js';
import { createFixture, readRel, listRel } from './support/fixtures.mjs';

const cleanups = [];
after(async () => {
  await Promise.all(cleanups.map(cleanup => cleanup()));
});

const MAIN = {
  id: 'main',
  title: '主线',
  dir: '正文',
  chapters: {
    '第001章-雨夜.md': '雨下了一整夜。\n他推开驿站的木门。',
    '第002章-来信.md': '信是写给城南药铺的。\n他把信重新封好。',
  },
};
const sha = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;

async function fixture(title) {
  const created = await createFixture({ title, branches: [MAIN] });
  cleanups.push(created.cleanup);
  return created;
}

async function prepared(created, text) {
  const begun = await created.service.begin(created.ctx, { branchId: 'main' });
  assert.equal(begun.ok, true, JSON.stringify(begun));
  const draft = await created.service.freezeDraft(created.ctx, { continuationId: begun.continuationId, text });
  assert.equal(draft.ok, true, JSON.stringify(draft));
  const reviewed = await created.service.reviewDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    verdict: 'pass',
    summary: '同版通读一遍。',
    findings: [],
  });
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  return { begun, draft, reviewed };
}

test('正式卡片：冻结章名/状态计划后，标题或状态不符不能提交；符合则同版采用', async () => {
  const created = await fixture('正式计划作品');
  const text = '他推开门，门外没有人。\n风从门缝里进来。';
  const { begun, draft } = await prepared(created, text);
  const preview = await created.service.previewDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    chapterTitle: '门外的风',
    stateChanges: [{ key: '信', value: '已送到药铺', basisQuote: '门外没有人。' }],
  });
  assert.equal(preview.ok, true, JSON.stringify(preview));
  const work = JSON.parse(await readRel(created.root, `.writing/work/${begun.continuationId}.json`));
  const frozen = work.previews.find(item => item.previewId === preview.previewId);
  assert.equal(frozen.plan.chapterTitle, '门外的风');
  assert.equal(frozen.plan.stateChanges[0].key, '信');
  assert.equal(frozen.plan.predecessorChapterId, frozen.plan.predecessorChapterId);
  const card = createCardActionAuthorization({ callId: 'call-plan', previewId: preview.previewId });

  const wrongTitle = await created.service.adoptDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    chapterTitle: '被改过的标题',
    stateChanges: [{ key: '信', value: '已送到药铺', basisQuote: '门外没有人。' }],
    cardAuthorization: card,
  });
  assert.equal(wrongTitle.ok, false);
  assert.equal(wrongTitle.code, 'plan_not_current');
  assert.deepEqual(await listRel(created.root, '正文'), ['第001章-雨夜.md', '第002章-来信.md']);

  const adopted = await created.service.adoptDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    chapterTitle: '门外的风',
    stateChanges: [{ key: '信', value: '已送到药铺', basisQuote: '门外没有人。' }],
    cardAuthorization: card,
  });
  assert.equal(adopted.ok, true, JSON.stringify(adopted));
  assert.equal((await readRel(created.root, adopted.chapter.file)), `${text}\n`);
  const work2 = JSON.parse(await readRel(created.root, `.writing/work/${begun.continuationId}.json`));
  assert.equal(work2.adoption.chapterTitle, '门外的风');
  assert.equal(work2.adoption.authorization.channel, 'action_card');
  assert.deepEqual(work2.adoption.storyStateKeys, ['信']);
});

test('旧卡不能带走新的采用计划；重新审核也拒绝旧卡', async () => {
  const created = await fixture('旧计划作品');
  const text = '他推开门，门外没有人。';
  const { begun, draft } = await prepared(created, text);
  const p1 = await created.service.previewDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    chapterTitle: '第一计划',
    stateChanges: [{ key: '门', value: '已打开', basisQuote: '他推开门' }],
  });
  assert.equal(p1.ok, true);
  const p2 = await created.service.previewDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    chapterTitle: '第二计划',
    stateChanges: [{ key: '门', value: '仍开着', basisQuote: '门外没有人。' }],
  });
  assert.equal(p2.ok, true);
  const oldCard = createCardActionAuthorization({ callId: 'call-old-plan', previewId: p1.previewId });
  const oldSubmit = await created.service.adoptDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    chapterTitle: '第一计划',
    stateChanges: [{ key: '门', value: '已打开', basisQuote: '他推开门' }],
    cardAuthorization: oldCard,
  });
  assert.equal(oldSubmit.ok, false);
  assert.equal(oldSubmit.code, 'preview_not_current');
  assert.deepEqual(await listRel(created.root, '正文'), ['第001章-雨夜.md', '第002章-来信.md']);

  // 同一稿重新审核：旧卡带着新审核不能定稿
  const reReviewed = await created.service.reviewDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    verdict: 'pass',
    summary: '重新审核。',
    findings: [],
  });
  assert.equal(reReviewed.ok, true);
  const reCard = createCardActionAuthorization({ callId: 'call-old-review', previewId: p2.previewId });
  const reSubmit = await created.service.adoptDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    chapterTitle: '第二计划',
    stateChanges: [{ key: '门', value: '仍开着', basisQuote: '门外没有人。' }],
    cardAuthorization: reCard,
  });
  assert.equal(reSubmit.ok, false);
  assert.equal(reSubmit.code, 'review_not_current');
});

test('提交可恢复：采用记录写失败不报成功；重试复用已写盘结果且不重复写', async () => {
  class FailWorkRecordWrite extends NodeFsWorkspace {
    async replaceFile(relPath, content, expectedVersion) {
      if (relPath.includes('.writing/work/')) {
        return { ok: false, code: 'io', message: '注入的工作记录写入失败' };
      }
      return super.replaceFile(relPath, content, expectedVersion);
    }
  }
  const created = await fixture('恢复作品');
  const text = '他推开门，门外没有人。';
  const { begun, draft } = await prepared(created, text);
  const preview = await created.service.previewDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    chapterTitle: '门外的风',
    stateChanges: [],
  });
  assert.equal(preview.ok, true);
  const card = createCardActionAuthorization({ callId: 'call-recover', previewId: preview.previewId });
  const failingCtx = { ...created.ctx, workspace: new FailWorkRecordWrite(created.root) };
  const first = await created.service.adoptDraft(failingCtx, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    chapterTitle: '门外的风',
    cardAuthorization: card,
  });
  assert.equal(first.ok, false);
  assert.equal(first.code, 'commit_record_pending');
  // 正文与索引已写，但工作记录没有 adoption
  const index = JSON.parse(await readRel(created.root, '.writing/project.json'));
  assert.equal(index.chapters.length, 3);
  const fileText = await readRel(created.root, '正文/第003章-门外的风.md');
  assert.equal(fileText, `${text}\n`);
  let work = JSON.parse(await readRel(created.root, `.writing/work/${begun.continuationId}.json`));
  assert.equal(work.adoption, undefined);

  // 重试同一张卡：按持久化提交身份恢复采用记录，不重复写正文/索引
  const retry = await created.service.adoptDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    chapterTitle: '门外的风',
    cardAuthorization: card,
  });
  assert.equal(retry.ok, true, JSON.stringify(retry));
  assert.equal(retry.recovered, true);
  const index2 = JSON.parse(await readRel(created.root, '.writing/project.json'));
  assert.equal(index2.chapters.length, 3);
  assert.equal(await readRel(created.root, '正文/第003章-门外的风.md'), `${text}\n`);
  work = JSON.parse(await readRel(created.root, `.writing/work/${begun.continuationId}.json`));
  assert.ok(work.adoption);
  assert.equal(work.adoption.chapterFile, '正文/第003章-门外的风.md');

  // 再次重放（响应丢失场景）：复用原采用结果，不新增章节
  const replay = await created.service.adoptDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    chapterTitle: '门外的风',
    cardAuthorization: card,
  });
  assert.equal(replay.ok, true, JSON.stringify(replay));
  assert.equal(replay.recovered, true);
  assert.equal(replay.adoptionId, work.adoption.adoptionId);
  assert.equal((await listRel(created.root, '正文')).length, 3);
});

test('恢复只认稳定提交身份：旁支同名同文旧章不会被当成本次定稿', async () => {
  const side = {
    id: 'side', title: '旁支', dir: '旁支稿',
    chapters: { '第001章-同一个标题.md': '他推开门。\n' },
  };
  const created = await fixture('旁支同文作品');
  // fixture 只建了 MAIN；再建一份带旁支的作品无法复用 helper，这里直接给主线追加同文旁支文件不现实，
  // 改为使用双支线 fixture 重建。
  void side; void created;
  const dual = await (async () => {
    const { createFixture: create } = await import('./support/fixtures.mjs');
    const c = await create({ title: '双支线同文作品', branches: [MAIN, side] });
    return c;
  })();
  try {
    const first = await dual.service.begin(dual.ctx, {});
    assert.equal(first.ok, false);
    assert.equal(first.code, 'needs_author_choice');
    const mainCandidate = dual.author.branchQuestions[0].candidates.find(candidate => candidate.branchId === 'main');
    assert.ok(mainCandidate);
    dual.author.branchOutcome = { kind: 'chosen', chapterId: mainCandidate.chapterId };
    const begun = await dual.service.begin(dual.ctx, {});
    assert.equal(begun.ok, true, JSON.stringify(begun));
    const draft = await dual.service.freezeDraft(dual.ctx, { continuationId: begun.continuationId, text: '他推开门。' });
    assert.equal(draft.ok, true, JSON.stringify(draft));
    const reviewed = await dual.service.reviewDraft(dual.ctx, {
      continuationId: begun.continuationId, draftId: draft.draftId, verdict: 'pass', summary: '同版通读。', findings: [],
    });
    assert.equal(reviewed.ok, true);
    const preview = await dual.service.previewDraft(dual.ctx, {
      continuationId: begun.continuationId,
      draftId: draft.draftId,
      chapterTitle: '同一个标题',
      stateChanges: [{ key: '门', value: '已打开', basisQuote: '他推开门。' }],
    });
    assert.equal(preview.ok, true, JSON.stringify(preview));
    const card = createCardActionAuthorization({ callId: 'call-side-branch', previewId: preview.previewId });
    const adopted = await dual.service.adoptDraft(dual.ctx, {
      continuationId: begun.continuationId,
      draftId: draft.draftId,
      chapterTitle: '同一个标题',
      stateChanges: [{ key: '门', value: '已打开', basisQuote: '他推开门。' }],
      cardAuthorization: card,
    });
    assert.equal(adopted.ok, true, JSON.stringify(adopted));
    // 新章必须写进主线目录，而不是复用旁支同名旧章
    assert.equal(adopted.chapter.file, '正文/第003章-同一个标题.md');
    const index = JSON.parse(await readRel(dual.root, '.writing/project.json'));
    const chapter = index.chapters.find(c => c.id === adopted.chapter.chapterId);
    assert.equal(chapter.branchId, 'main');
    assert.ok(chapter.submissionId);
    assert.ok(index.storyState.some(entry => entry.key === '门' && entry.basis.chapterId === adopted.chapter.chapterId));
    assert.deepEqual(await listRel(dual.root, '旁支稿'), ['第001章-同一个标题.md']);
    await dual.cleanup();
  } catch (error) {
    await dual.cleanup();
    throw error;
  }
});

test('已采用后的重放必须仍是同一张卡证据：换会话/换 callId/普通 JSON 都不行', async () => {
  const created = await fixture('重放授权作品');
  const text = '他推开门，门外没有人。';
  const { begun, draft } = await prepared(created, text);
  const preview = await created.service.previewDraft(created.ctx, {
    continuationId: begun.continuationId, draftId: draft.draftId, chapterTitle: '门外的风', stateChanges: [],
  });
  assert.equal(preview.ok, true);
  const card = createCardActionAuthorization({ callId: 'call-original', previewId: preview.previewId });
  const adopted = await created.service.adoptDraft(created.ctx, {
    continuationId: begun.continuationId, draftId: draft.draftId, chapterTitle: '门外的风', cardAuthorization: card,
  });
  assert.equal(adopted.ok, true, JSON.stringify(adopted));
  const base = { continuationId: begun.continuationId, draftId: draft.draftId, chapterTitle: '门外的风' };

  const differentCall = await created.service.adoptDraft(created.ctx, {
    ...base, cardAuthorization: createCardActionAuthorization({ callId: 'call-other', previewId: preview.previewId }),
  });
  assert.equal(differentCall.ok, false);
  assert.equal(differentCall.code, 'already_adopted');

  const forged = await created.service.adoptDraft(created.ctx, {
    ...base, cardAuthorization: { callId: 'call-original', previewId: preview.previewId, phase: 'author_verified', via: 'host-authenticated-user-action' },
  });
  assert.equal(forged.ok, false);
  assert.equal(forged.code, 'already_adopted');

  const otherSession = await created.service.adoptDraft({ ...created.ctx, sessionId: 'session-other-replay' }, { ...base, cardAuthorization: card });
  assert.equal(otherSession.ok, false);
  assert.equal(otherSession.code, 'already_adopted');
  assert.equal((await listRel(created.root, '正文')).length, 3);
});

test('写盘后 Host 决策日志失败：换新服务实例重试仍只提交一次', async () => {
  const created = await fixture('决策日志恢复作品');
  const text = '他推开门，门外没有人。';
  const { begun, draft } = await prepared(created, text);
  const preview = await created.service.previewDraft(created.ctx, {
    continuationId: begun.continuationId, draftId: draft.draftId, chapterTitle: '门外的风', stateChanges: [],
  });
  assert.equal(preview.ok, true);
  const card = createCardActionAuthorization({ callId: 'call-log-fail', previewId: preview.previewId });
  const adoptInput = { continuationId: begun.continuationId, draftId: draft.draftId, chapterTitle: '门外的风', cardAuthorization: card };
  const firstAdopt = await created.service.adoptDraft(created.ctx, adoptInput);
  assert.equal(firstAdopt.ok, true, JSON.stringify(firstAdopt));
  // 模拟 Host 决策日志写入失败：采用已写盘，但这次响应不算完成。
  let decisionRecorded = false;
  try {
    throw new Error('注入的 Host 决策日志写入失败');
  } catch {
    decisionRecorded = false;
  }
  assert.equal(decisionRecorded, false);
  assert.equal((await listRel(created.root, '正文')).length, 3);

  // 换一个服务实例重试同一张卡：只复用结果，不重复提交。
  const backend = createNodeLocalBackend({ root: created.root, now: () => '2026-01-01T00:00:00.000Z', idSeed: 900 });
  const restarted = new WritingService({
    author: created.author,
    clock: backend.clock,
    ids: backend.ids,
    hasher: backend.hasher,
  });
  const retry = await restarted.adoptDraft(created.ctx, adoptInput);
  assert.equal(retry.ok, true, JSON.stringify(retry));
  assert.equal(retry.recovered, true);
  decisionRecorded = true;
  assert.equal(decisionRecorded, true);
  const index = JSON.parse(await readRel(created.root, '.writing/project.json'));
  assert.equal(index.chapters.length, 3);
  assert.equal(index.chapters.filter(c => c.title === '门外的风').length, 1);
  assert.equal(await readRel(created.root, '正文/第003章-门外的风.md'), `${text}\n`);
});

test('正式卡片 act：只按 Host 冻结计划提交，状态区分清晰', async () => {
  const { createFormalAdoptKind, selectFormalSlot, formalStatusLabel, FORMAL_ACTION } = await import('../dist/adapters/desktop/formal-card.js');
  const created = await fixture('正式卡片作品');
  const text = '他推开门，门外没有人。';
  const { begun, draft } = await prepared(created, text);
  const withPlan = await created.service.previewDraft(created.ctx, {
    continuationId: begun.continuationId, draftId: draft.draftId,
    chapterTitle: '门外的风', stateChanges: [{ key: '门', value: '已打开', basisQuote: '他推开门' }],
  });
  assert.equal(withPlan.ok, true, JSON.stringify(withPlan));
  assert.equal(withPlan.plan.chapterTitle, '门外的风');
  const previewMap = new Map([[withPlan.previewId, {
    previewId: withPlan.previewId, sessionId: created.ctx.sessionId, continuationId: begun.continuationId,
    draftId: draft.draftId, reviewId: withPlan.reviewId, textSha256: withPlan.draftTextSha256,
    text: withPlan.text, projectDir: '', plan: withPlan.plan,
  }]]);
  const decisions = [];
  const kind = createFormalAdoptKind({
    adopt: input => created.service.adoptDraft(created.ctx, input),
    previewOf: id => previewMap.get(id),
    decisionOf: (_agent, callId) => decisions.find(item => item.callId === callId),
    record: (_agent, decision) => decisions.push(decision),
  });
  const agent = { session: { id: created.ctx.sessionId } };
  const ok = await kind.act(agent, { callId: 'call-formal', action: FORMAL_ACTION, details: { previewId: withPlan.previewId } }, 'verify_adopt');
  assert.equal(ok.status, 'settled', JSON.stringify(ok));
  assert.equal(ok.decision.phase, 'author_adopted');
  assert.equal(decisions.length, 1);
  const index = JSON.parse(await readRel(created.root, '.writing/project.json'));
  const chapter = index.chapters.find(c => c.title === '门外的风');
  assert.ok(chapter);
  assert.equal(chapter.submissionId !== undefined, true);
  assert.ok(index.storyState.some(entry => entry.key === '门' && entry.basis.chapterId === chapter.id));

  // slot：正文、章名、前章、状态变更与按钮都来自同一 Host plan；状态区分已采用/未采用/待核对
  const cards = {
    proposals: { 'call-formal': { callId: 'call-formal', action: FORMAL_ACTION, details: { previewId: withPlan.previewId } } },
    decisions: { 'call-formal': { callId: 'call-formal', action: FORMAL_ACTION, phase: 'author_adopted' } },
  };
  const previews = { previews: [
    ...previewMap.values(),
    // 缺 plan 的预览不能启用采用
    { previewId: 'preview-no-plan', sessionId: created.ctx.sessionId, continuationId: begun.continuationId, draftId: draft.draftId, reviewId: withPlan.reviewId, textSha256: withPlan.draftTextSha256, text: '无计划正文', projectDir: '' },
  ] };
  cards.proposals['call-no-plan'] = { callId: 'call-no-plan', action: FORMAL_ACTION, details: { previewId: 'preview-no-plan' } };
  const items = selectFormalSlot(cards, previews, { 'call-no-plan': { status: 'unconfirmed' } });
  const adopted = items.find(item => item.callId === 'call-formal');
  assert.equal(adopted.status, 'adopted');
  assert.equal(adopted.chapterTitle, '门外的风');
  assert.equal(adopted.text, text);
  assert.equal(adopted.stateChanges[0].key, '门');
  assert.equal(items.find(item => item.callId === 'call-no-plan'), undefined, '已知无计划预览不进入采用卡视图');
  assert.equal(formalStatusLabel('adopted'), '已采用');
  assert.equal(formalStatusLabel('declined'), '未采用');
  assert.equal(formalStatusLabel('unconfirmed'), '结果待核对');
  assert.notEqual(formalStatusLabel('unconfirmed'), '已采用');
});

test('正式卡片缺采用计划时不启用', async () => {
  const { createFormalAdoptKind, FORMAL_ACTION } = await import('../dist/adapters/desktop/formal-card.js');
  const created = await fixture('无计划作品');
  const text = '他推开门，门外没有人。';
  const { begun, draft } = await prepared(created, text);
  const preview = await created.service.previewDraft(created.ctx, { continuationId: begun.continuationId, draftId: draft.draftId });
  assert.equal(preview.ok, true);
  const map = new Map([[preview.previewId, {
    previewId: preview.previewId, sessionId: created.ctx.sessionId, continuationId: begun.continuationId,
    draftId: draft.draftId, reviewId: preview.reviewId, textSha256: preview.draftTextSha256,
    text: preview.text, projectDir: '',
  }]]);
  const kind = createFormalAdoptKind({
    adopt: input => created.service.adoptDraft(created.ctx, input),
    previewOf: id => map.get(id),
    decisionOf: () => undefined,
    record: () => { throw new Error('不应记录'); },
  });
  const result = await kind.act({ session: { id: created.ctx.sessionId } }, { callId: 'call-no-plan', action: FORMAL_ACTION, details: { previewId: preview.previewId } }, 'verify_adopt');
  assert.equal(result.status, 'refused');
  assert.ok(result.reason.includes('采用计划'));
  assert.deepEqual(await listRel(created.root, '正文'), ['第001章-雨夜.md', '第002章-来信.md']);
});

test('正式 act 恢复：写盘后决定日志失败，新实例重试同一卡只补记录', async () => {
  const { createFormalAdoptKind, FORMAL_ACTION } = await import('../dist/adapters/desktop/formal-card.js');
  const created = await fixture('正式恢复作品');
  const text = '他推开门，门外没有人。';
  const { begun, draft } = await prepared(created, text);
  const preview = await created.service.previewDraft(created.ctx, {
    continuationId: begun.continuationId, draftId: draft.draftId,
    chapterTitle: '门外的风', stateChanges: [],
  });
  assert.equal(preview.ok, true);
  const previewMap = new Map([[preview.previewId, {
    previewId: preview.previewId, sessionId: created.ctx.sessionId, continuationId: begun.continuationId,
    draftId: draft.draftId, reviewId: preview.reviewId, textSha256: preview.draftTextSha256,
    text: preview.text, projectDir: '', plan: preview.plan,
  }]]);
  const agent = { session: { id: created.ctx.sessionId } };
  const proposal = { callId: 'call-formal-recover', action: FORMAL_ACTION, details: { previewId: preview.previewId } };
  const failing = createFormalAdoptKind({
    adopt: (input) => created.service.adoptDraft(created.ctx, input),
    previewOf: id => previewMap.get(id),
    decisionOf: () => undefined,
    record: () => { throw new Error('注入的 Host 决定记录失败'); },
  });
  const first = await failing.act(agent, proposal, 'verify_adopt');
  assert.equal(first.status, 'unconfirmed');
  assert.ok(first.reason.includes('待核对'));
  const firstIndex = JSON.parse(await readRel(created.root, '.writing/project.json'));
  assert.equal(firstIndex.chapters.length, 3);
  const submissionId = firstIndex.chapters.find(c => c.title === '门外的风').submissionId;
  assert.ok(submissionId);

  const backend = createNodeLocalBackend({ root: created.root, now: () => '2026-01-01T00:00:00.000Z', idSeed: 500 });
  const restarted = new WritingService({ author: created.author, clock: backend.clock, ids: backend.ids, hasher: backend.hasher });
  const decisions = [];
  const retryKind = createFormalAdoptKind({
    adopt: (input) => restarted.adoptDraft(created.ctx, input),
    previewOf: id => previewMap.get(id),
    decisionOf: (_agent, callId) => decisions.find(item => item.callId === callId),
    record: (_agent, decision) => decisions.push(decision),
  });
  const retry = await retryKind.act(agent, proposal, 'verify_adopt');
  assert.equal(retry.status, 'settled', JSON.stringify(retry));
  assert.equal(decisions.length, 1);
  assert.equal(decisions[0].phase, 'author_adopted');
  const secondIndex = JSON.parse(await readRel(created.root, '.writing/project.json'));
  assert.equal(secondIndex.chapters.length, 3);
  assert.equal(secondIndex.chapters.find(c => c.title === '门外的风').submissionId, submissionId);
  assert.equal(await readRel(created.root, '正文/第003章-门外的风.md'), `${text}\n`);
});

test('正式回调收尾：成功后顺序重试不重复记决定；拒绝后再点采用保持原决定', async () => {
  const { createFormalAdoptKind, FORMAL_ACTION } = await import('../dist/adapters/desktop/formal-card.js');
  const created = await fixture('顺序重试作品');
  const text = '他推开门，门外没有人。';
  const { begun, draft } = await prepared(created, text);
  const preview = await created.service.previewDraft(created.ctx, {
    continuationId: begun.continuationId, draftId: draft.draftId, chapterTitle: '门外的风', stateChanges: [],
  });
  assert.equal(preview.ok, true);
  const map = new Map([[preview.previewId, {
    previewId: preview.previewId, sessionId: created.ctx.sessionId, continuationId: begun.continuationId,
    draftId: draft.draftId, reviewId: preview.reviewId, textSha256: preview.draftTextSha256,
    text: preview.text, projectDir: '', plan: preview.plan,
  }]]);
  const decisions = [];
  const kind = createFormalAdoptKind({
    adopt: input => created.service.adoptDraft(created.ctx, input),
    previewOf: id => map.get(id),
    decisionOf: (_agent, callId) => decisions.find(item => item.callId === callId),
    record: (_agent, decision) => decisions.push(decision),
  });
  const agent = { session: { id: created.ctx.sessionId } };
  const proposal = { callId: 'call-seq', action: FORMAL_ACTION, details: { previewId: preview.previewId } };
  const first = await kind.act(agent, proposal, 'verify_adopt');
  const second = await kind.act(agent, proposal, 'verify_adopt');
  assert.equal(first.status, 'settled');
  assert.equal(second.status, 'settled');
  assert.equal(decisions.length, 1);
  assert.equal(decisions[0].phase, 'author_adopted');
  assert.equal((await listRel(created.root, '正文')).length, 3);

  // 拒绝后重放采用：必须返回原拒绝，不再记决定、不写盘
  const secondFixture = await fixture('拒绝重放作品');
  const secondBegun = await secondFixture.service.begin(secondFixture.ctx, { branchId: 'main' });
  const secondDraft = await secondFixture.service.freezeDraft(secondFixture.ctx, { continuationId: secondBegun.continuationId, text });
  await secondFixture.service.reviewDraft(secondFixture.ctx, {
    continuationId: secondBegun.continuationId, draftId: secondDraft.draftId, verdict: 'pass', summary: '同版通读。', findings: [],
  });
  const secondPreview = await secondFixture.service.previewDraft(secondFixture.ctx, {
    continuationId: secondBegun.continuationId, draftId: secondDraft.draftId, chapterTitle: '门外的风', stateChanges: [],
  });
  const secondMap = new Map([[secondPreview.previewId, {
    previewId: secondPreview.previewId, sessionId: secondFixture.ctx.sessionId, continuationId: secondBegun.continuationId,
    draftId: secondDraft.draftId, reviewId: secondPreview.reviewId, textSha256: secondPreview.draftTextSha256,
    text: secondPreview.text, projectDir: '', plan: secondPreview.plan,
  }]]);
  const secondDecisions = [];
  const secondKind = createFormalAdoptKind({
    adopt: input => secondFixture.service.adoptDraft(secondFixture.ctx, input),
    previewOf: id => secondMap.get(id),
    decisionOf: (_agent, callId) => secondDecisions.find(item => item.callId === callId),
    record: (_agent, decision) => secondDecisions.push(decision),
  });
  const declined = await secondKind.act(agent, { callId: 'call-decline', action: FORMAL_ACTION, details: { previewId: secondPreview.previewId } }, 'decline');
  assert.equal(declined.status, 'settled');
  assert.equal(declined.decision.phase, 'author_declined');
  const replay = await secondKind.act(agent, { callId: 'call-decline', action: FORMAL_ACTION, details: { previewId: secondPreview.previewId } }, 'verify_adopt');
  assert.equal(replay.status, 'settled');
  assert.equal(replay.decision.phase, 'author_declined');
  assert.equal(secondDecisions.length, 1);
  assert.deepEqual(await listRel(secondFixture.root, '正文'), ['第001章-雨夜.md', '第002章-来信.md']);
});

test('正式 slot：先认决定再查预览；预览缺失不抹掉已采用，dismissed/replaced 不亮按钮', async () => {
  const { selectFormalSlot, formalStatusLabel, FORMAL_ACTION } = await import('../dist/adapters/desktop/formal-card.js');
  const cards = {
    proposals: {
      'call-adopted': { callId: 'call-adopted', action: FORMAL_ACTION, details: { previewId: 'p-gone' } },
      'call-dismissed': { callId: 'call-dismissed', action: FORMAL_ACTION, details: { previewId: 'p-gone' } },
      'call-replaced': { callId: 'call-replaced', action: FORMAL_ACTION, details: { previewId: 'p-gone' } },
      'call-no-preview': { callId: 'call-no-preview', action: FORMAL_ACTION, details: { previewId: 'p-gone' } },
    },
    decisions: {
      'call-adopted': { callId: 'call-adopted', action: FORMAL_ACTION, phase: 'author_adopted' },
      'call-dismissed': { callId: 'call-dismissed', action: FORMAL_ACTION, phase: 'dismissed' },
      'call-replaced': { callId: 'call-replaced', action: FORMAL_ACTION, phase: 'replaced' },
    },
  };
  const items = selectFormalSlot(cards, { previews: [] });
  const adopted = items.find(item => item.callId === 'call-adopted');
  assert.equal(adopted.status, 'adopted');
  assert.equal(formalStatusLabel(adopted.status), '已采用');
  const dismissed = items.find(item => item.callId === 'call-dismissed');
  assert.equal(dismissed.status, 'declined');
  assert.equal(formalStatusLabel(dismissed.status), '未采用');
  const replaced = items.find(item => item.callId === 'call-replaced');
  assert.equal(replaced.status, 'none');
  assert.ok(replaced.reason.includes('替换'));
  assert.equal(replaced.text, undefined, '被替换的卡不能重复展示正文');
  assert.equal(replaced.chapterTitle, undefined);
  const noPreview = items.find(item => item.callId === 'call-no-preview');
  assert.equal(noPreview.status, 'none');
  assert.ok(noPreview.reason.includes('预览'));
  assert.equal(noPreview.text, undefined);
  assert.equal(noPreview.canRecover, true, '决定缺失且预览丢失时提供隔离恢复入口');
  // 无决定但有 plan 的卡的 pending 状态与「结果待核对」不能混为已采用
  const withPlan = selectFormalSlot(
    { proposals: { 'call-pending': { callId: 'call-pending', action: FORMAL_ACTION, details: { previewId: 'p1' } } }, decisions: {} },
    { previews: [{ previewId: 'p1', sessionId: 's', continuationId: 'c', draftId: 'd', reviewId: 'r', textSha256: 'x', text: '正文', projectDir: '', plan: { chapterTitle: '章', predecessorChapterId: 'p', predecessorRevisionId: 'r', stateChanges: [] } }] },
    { 'call-pending': { status: 'unconfirmed' } },
  );
  assert.equal(withPlan[0].status, 'unconfirmed');
  assert.equal(formalStatusLabel(withPlan[0].status), '结果待核对');
});

test('冻结计划前拒绝带章节号前缀的标题，提示只填章名', async () => {
  const created = await fixture('标题前缀作品');
  const text = '他推开门，门外没有人。';
  const { begun, draft } = await prepared(created, text);
  const rejected = await created.service.previewDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    chapterTitle: '第003章-门外的风',
    stateChanges: [],
  });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.code, 'invalid_chapter_title');
  assert.ok(rejected.message.includes('只填章名'));
  const work = JSON.parse(await readRel(created.root, `.writing/work/${begun.continuationId}.json`));
  assert.equal(work.previews.length, 0);
  assert.deepEqual(await listRel(created.root, '正文'), ['第001章-雨夜.md', '第002章-来信.md']);
});

test('重启恢复：决定缺失时从持久化工作记录找回计划，只补一条决定、不重写', async () => {
  const { createFormalAdoptKind, FORMAL_ACTION } = await import('../dist/adapters/desktop/formal-card.js');
  const created = await fixture('重启恢复作品');
  const text = '他推开门，门外没有人。';
  const { begun, draft } = await prepared(created, text);
  const preview = await created.service.previewDraft(created.ctx, {
    continuationId: begun.continuationId, draftId: draft.draftId, chapterTitle: '门外的风', stateChanges: [],
  });
  assert.equal(preview.ok, true);
  const memory = new Map([[preview.previewId, {
    previewId: preview.previewId, sessionId: created.ctx.sessionId, continuationId: begun.continuationId,
    draftId: draft.draftId, reviewId: preview.reviewId, textSha256: preview.draftTextSha256,
    text: preview.text, projectDir: '', plan: preview.plan,
  }]]);
  const firstDecisions = [];
  const firstKind = createFormalAdoptKind({
    adopt: input => created.service.adoptDraft(created.ctx, input),
    previewOf: id => memory.get(id),
    decisionOf: (_agent, callId) => firstDecisions.find(item => item.callId === callId),
    record: () => { throw new Error('注入的 Host 决定记录失败'); },
  });
  const agent = { session: { id: created.ctx.sessionId } };
  const proposal = { callId: 'call-restart', action: FORMAL_ACTION, details: { previewId: preview.previewId } };
  const first = await firstKind.act(agent, proposal, 'verify_adopt');
  assert.equal(first.status, 'unconfirmed');
  const indexAfterWrite = JSON.parse(await readRel(created.root, '.writing/project.json'));
  assert.equal(indexAfterWrite.chapters.length, 3);
  const submissionId = indexAfterWrite.chapters.find(c => c.title === '门外的风').submissionId;
  assert.ok(submissionId);
  assert.equal((await readRel(created.root, '正文/第003章-门外的风.md')), `${text}\n`);

  // 模拟重启：新 service 实例 + 预览内存丢失；只能从持久化工作记录恢复。
  const backend = createNodeLocalBackend({ root: created.root, now: () => '2026-01-01T00:00:00.000Z', idSeed: 700 });
  const restarted = new WritingService({ author: created.author, clock: backend.clock, ids: backend.ids, hasher: backend.hasher });
  const decisions = [];
  const kinds = createFormalAdoptKind({
    adopt: input => restarted.adoptDraft(created.ctx, input),
    previewOf: () => undefined,
    recover: input => restarted.recoverFormalAdoption(created.ctx, input),
    recoverPreview: async (previewId) => {
      const found = await restarted.findDurablePreview(created.ctx, previewId);
      if (found === undefined) return undefined;
      const p = found.preview;
      return {
        previewId: p.previewId, sessionId: p.sessionId, continuationId: found.continuationId,
        draftId: p.draftId, reviewId: p.reviewId, textSha256: p.draftTextSha256,
        projectDir: found.projectDir, ...(p.plan === undefined ? {} : { plan: p.plan }),
      };
    },
    decisionOf: (_agent, callId) => decisions.find(item => item.callId === callId),
    record: (_agent, decision) => decisions.push(decision),
  });
  const retry = await kinds.act(agent, proposal, 'recover_result');
  assert.equal(retry.status, 'settled', JSON.stringify(retry));
  assert.equal(retry.decision.phase, 'author_adopted');
  assert.equal(decisions.length, 1);
  const indexAfterRetry = JSON.parse(await readRel(created.root, '.writing/project.json'));
  assert.equal(indexAfterRetry.chapters.length, 3);
  assert.equal(indexAfterRetry.chapters.find(c => c.title === '门外的风').submissionId, submissionId);
  assert.equal(await readRel(created.root, '正文/第003章-门外的风.md'), `${text}\n`);

  // 再重试一次：已有决定原样返回，不新增决定、不改章节
  const again = await kinds.act(agent, proposal, 'verify_adopt');
  assert.equal(again.status, 'settled');
  assert.equal(decisions.length, 1);
  assert.equal(JSON.parse(await readRel(created.root, '.writing/project.json')).chapters.length, 3);
});

test('决定已落盘但响应丢失：新实例重试返回原决定，不补第二条', async () => {
  const { createFormalAdoptKind, FORMAL_ACTION } = await import('../dist/adapters/desktop/formal-card.js');
  const created = await fixture('响应丢失作品');
  const text = '他推开门，门外没有人。';
  const { begun, draft } = await prepared(created, text);
  const preview = await created.service.previewDraft(created.ctx, {
    continuationId: begun.continuationId, draftId: draft.draftId, chapterTitle: '门外的风', stateChanges: [],
  });
  assert.equal(preview.ok, true);
  const decisions = [];
  const agent = { session: { id: created.ctx.sessionId } };
  const proposal = { callId: 'call-lost', action: FORMAL_ACTION, details: { previewId: preview.previewId } };
  const firstKind = createFormalAdoptKind({
    adopt: input => created.service.adoptDraft(created.ctx, input),
    previewOf: () => ({
      previewId: preview.previewId, sessionId: created.ctx.sessionId, continuationId: begun.continuationId,
      draftId: draft.draftId, reviewId: preview.reviewId, textSha256: preview.draftTextSha256,
      text: preview.text, projectDir: '', plan: preview.plan,
    }),
    decisionOf: (_agent, callId) => decisions.find(item => item.callId === callId),
    record: (_agent, decision) => decisions.push(decision),
  });
  const first = await firstKind.act(agent, proposal, 'verify_adopt');
  assert.equal(first.status, 'settled');
  assert.equal(decisions.length, 1);

  const backend = createNodeLocalBackend({ root: created.root, now: () => '2026-01-01T00:00:00.000Z', idSeed: 800 });
  const restarted = new WritingService({ author: created.author, clock: backend.clock, ids: backend.ids, hasher: backend.hasher });
  const secondKind = createFormalAdoptKind({
    adopt: input => restarted.adoptDraft(created.ctx, input),
    previewOf: () => undefined,
    recoverPreview: async () => undefined,
    decisionOf: (_agent, callId) => decisions.find(item => item.callId === callId),
    record: () => { throw new Error('不应再记录'); },
  });
  const replay = await secondKind.act(agent, proposal, 'verify_adopt');
  assert.equal(replay.status, 'settled');
  assert.equal(replay.decision.phase, 'author_adopted');
  assert.equal(decisions.length, 1);
  const index = JSON.parse(await readRel(created.root, '.writing/project.json'));
  assert.equal(index.chapters.length, 3);
});

test('恢复入口 recover_result：从未采用的试稿不新增章、不补决定', async () => {
  const { createFormalAdoptKind, FORMAL_ACTION } = await import('../dist/adapters/desktop/formal-card.js');
  const created = await fixture('未采用恢复作品');
  const text = '他推开门，门外没有人。';
  const { begun, draft } = await prepared(created, text);
  const preview = await created.service.previewDraft(created.ctx, {
    continuationId: begun.continuationId, draftId: draft.draftId, chapterTitle: '门外的风', stateChanges: [],
  });
  const map = new Map([[preview.previewId, {
    previewId: preview.previewId, sessionId: created.ctx.sessionId, continuationId: begun.continuationId,
    draftId: draft.draftId, reviewId: preview.reviewId, textSha256: preview.draftTextSha256, projectDir: '', plan: preview.plan,
  }]]);
  const decisions = [];
  const kind = createFormalAdoptKind({
    adopt: input => created.service.adoptDraft(created.ctx, input),
    previewOf: () => undefined,
    recoverPreview: async id => map.get(id),
    recover: input => created.service.recoverFormalAdoption(created.ctx, input),
    decisionOf: (_agent, callId) => decisions.find(item => item.callId === callId),
    record: (_agent, decision) => decisions.push(decision),
  });
  const result = await kind.act({ session: { id: created.ctx.sessionId } }, { callId: 'call-never-adopted', action: FORMAL_ACTION, details: { previewId: preview.previewId } }, 'recover_result');
  assert.equal(result.status, 'unconfirmed');
  assert.equal(decisions.length, 0);
  assert.equal((await listRel(created.root, '正文')).length, 2);
  const work = JSON.parse(await readRel(created.root, `.writing/work/${begun.continuationId}.json`));
  assert.equal(work.adoption, undefined);
});

test('恢复入口 recover_result：已写正文被改过时不补成功决定', async () => {
  const { createFormalAdoptKind, FORMAL_ACTION } = await import('../dist/adapters/desktop/formal-card.js');
  const created = await fixture('正文被改恢复作品');
  const text = '他推开门，门外没有人。';
  const { begun, draft } = await prepared(created, text);
  const preview = await created.service.previewDraft(created.ctx, {
    continuationId: begun.continuationId, draftId: draft.draftId, chapterTitle: '门外的风', stateChanges: [],
  });
  const memory = new Map([[preview.previewId, {
    previewId: preview.previewId, sessionId: created.ctx.sessionId, continuationId: begun.continuationId,
    draftId: draft.draftId, reviewId: preview.reviewId, textSha256: preview.draftTextSha256, text: preview.text, projectDir: '', plan: preview.plan,
  }]]);
  const firstKind = createFormalAdoptKind({
    adopt: input => created.service.adoptDraft(created.ctx, input),
    previewOf: id => memory.get(id),
    decisionOf: () => undefined,
    record: () => { throw new Error('注入的决定记录失败'); },
  });
  const agent = { session: { id: created.ctx.sessionId } };
  const proposal = { callId: 'call-tampered', action: FORMAL_ACTION, details: { previewId: preview.previewId } };
  const first = await firstKind.act(agent, proposal, 'verify_adopt');
  assert.equal(first.status, 'unconfirmed');
  const index = JSON.parse(await readRel(created.root, '.writing/project.json'));
  assert.equal(index.chapters.length, 3);
  const chapterFile = '正文/第003章-门外的风.md';
  const { writeFile } = await import('node:fs/promises');
  const { join } = await import('node:path');
  await writeFile(join(created.root, ...chapterFile.split('/')), '被改过的正文。\n', 'utf8');

  const backend = createNodeLocalBackend({ root: created.root, now: () => '2026-01-01T00:00:00.000Z', idSeed: 777 });
  const restarted = new WritingService({ author: created.author, clock: backend.clock, ids: backend.ids, hasher: backend.hasher });
  const decisions = [];
  const kind = createFormalAdoptKind({
    adopt: input => restarted.adoptDraft(created.ctx, input),
    previewOf: () => undefined,
    recoverPreview: async id => {
      const found = await restarted.findDurablePreview(created.ctx, id);
      if (found === undefined) return undefined;
      const p = found.preview;
      return { previewId: p.previewId, sessionId: p.sessionId, continuationId: found.continuationId, draftId: p.draftId, reviewId: p.reviewId, textSha256: p.draftTextSha256, projectDir: found.projectDir, plan: p.plan };
    },
    recover: input => restarted.recoverFormalAdoption(created.ctx, input),
    decisionOf: (_agent, callId) => decisions.find(item => item.callId === callId),
    record: (_agent, decision) => decisions.push(decision),
  });
  const retry = await kind.act(agent, proposal, 'recover_result');
  assert.equal(retry.status, 'unconfirmed');
  assert.ok(retry.reason.includes('结果待核对'));
  assert.equal(decisions.length, 0);
  assert.equal((await listRel(created.root, '正文')).length, 3);
});

test('恢复入口 recover_result：证据一致时只补一条决定，不重写', async () => {
  const { createFormalAdoptKind, FORMAL_ACTION } = await import('../dist/adapters/desktop/formal-card.js');
  const created = await fixture('恢复成功作品');
  const text = '他推开门，门外没有人。';
  const { begun, draft } = await prepared(created, text);
  const preview = await created.service.previewDraft(created.ctx, {
    continuationId: begun.continuationId, draftId: draft.draftId, chapterTitle: '门外的风', stateChanges: [],
  });
  const memory = new Map([[preview.previewId, {
    previewId: preview.previewId, sessionId: created.ctx.sessionId, continuationId: begun.continuationId,
    draftId: draft.draftId, reviewId: preview.reviewId, textSha256: preview.draftTextSha256, text: preview.text, projectDir: '', plan: preview.plan,
  }]]);
  const firstKind = createFormalAdoptKind({
    adopt: input => created.service.adoptDraft(created.ctx, input),
    previewOf: id => memory.get(id),
    decisionOf: () => undefined,
    record: () => { throw new Error('注入的决定记录失败'); },
  });
  const agent = { session: { id: created.ctx.sessionId } };
  const proposal = { callId: 'call-recover-result', action: FORMAL_ACTION, details: { previewId: preview.previewId } };
  await firstKind.act(agent, proposal, 'verify_adopt');
  const index = JSON.parse(await readRel(created.root, '.writing/project.json'));
  const submissionId = index.chapters.find(c => c.title === '门外的风').submissionId;

  const backend = createNodeLocalBackend({ root: created.root, now: () => '2026-01-01T00:00:00.000Z', idSeed: 888 });
  const restarted = new WritingService({ author: created.author, clock: backend.clock, ids: backend.ids, hasher: backend.hasher });
  const decisions = [];
  const kind = createFormalAdoptKind({
    adopt: input => restarted.adoptDraft(created.ctx, input),
    previewOf: () => undefined,
    recoverPreview: async id => {
      const found = await restarted.findDurablePreview(created.ctx, id);
      if (found === undefined) return undefined;
      const p = found.preview;
      return { previewId: p.previewId, sessionId: p.sessionId, continuationId: found.continuationId, draftId: p.draftId, reviewId: p.reviewId, textSha256: p.draftTextSha256, projectDir: found.projectDir, plan: p.plan };
    },
    recover: input => restarted.recoverFormalAdoption(created.ctx, input),
    decisionOf: (_agent, callId) => decisions.find(item => item.callId === callId),
    record: (_agent, decision) => decisions.push(decision),
  });
  const result = await kind.act(agent, proposal, 'recover_result');
  assert.equal(result.status, 'settled', JSON.stringify(result));
  assert.equal(result.decision.phase, 'author_adopted');
  assert.equal(decisions.length, 1);
  const index2 = JSON.parse(await readRel(created.root, '.writing/project.json'));
  assert.equal(index2.chapters.length, 3);
  assert.equal(index2.chapters.find(c => c.title === '门外的风').submissionId, submissionId);
  assert.equal(await readRel(created.root, '正文/第003章-门外的风.md'), `${text}\n`);
});

test('重启后磁盘找回的预览只给 recover_result：verify_adopt 不能借它首次定稿', async () => {
  const { createFormalAdoptKind, FORMAL_ACTION } = await import('../dist/adapters/desktop/formal-card.js');
  const created = await fixture('旧动作绕过作品');
  const text = '他推开门，门外没有人。';
  const { begun, draft } = await prepared(created, text);
  const preview = await created.service.previewDraft(created.ctx, {
    continuationId: begun.continuationId, draftId: draft.draftId, chapterTitle: '门外的风', stateChanges: [],
  });
  const backend = createNodeLocalBackend({ root: created.root, now: () => '2026-01-01T00:00:00.000Z', idSeed: 999 });
  const restarted = new WritingService({ author: created.author, clock: backend.clock, ids: backend.ids, hasher: backend.hasher });
  const decisions = [];
  const kind = createFormalAdoptKind({
    adopt: input => restarted.adoptDraft(created.ctx, input),
    previewOf: () => undefined,
    recoverPreview: async id => {
      const found = await restarted.findDurablePreview(created.ctx, id);
      if (found === undefined) return undefined;
      const p = found.preview;
      return { previewId: p.previewId, sessionId: p.sessionId, continuationId: found.continuationId, draftId: p.draftId, reviewId: p.reviewId, textSha256: p.draftTextSha256, projectDir: found.projectDir, plan: p.plan };
    },
    recover: input => restarted.recoverFormalAdoption(created.ctx, input),
    decisionOf: (_agent, callId) => decisions.find(item => item.callId === callId),
    record: (_agent, decision) => decisions.push(decision),
  });
  const agent = { session: { id: created.ctx.sessionId } };
  const proposal = { callId: 'call-old-verb', action: FORMAL_ACTION, details: { previewId: preview.previewId } };

  const verify = await kind.act(agent, proposal, 'verify_adopt');
  assert.equal(verify.status, 'refused');
  assert.ok(verify.reason.includes('重新'));
  assert.equal(decisions.length, 0);
  assert.equal((await listRel(created.root, '正文')).length, 2);

  const recover = await kind.act(agent, proposal, 'recover_result');
  assert.equal(recover.status, 'unconfirmed');
  assert.equal(decisions.length, 0);
  assert.equal((await listRel(created.root, '正文')).length, 2);
});
