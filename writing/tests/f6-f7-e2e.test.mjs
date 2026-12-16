/**
 * F6/F7 端到端：从虚构接点走到现有试稿流程；演员只给候选，正式索引与正文不被它改。
 *
 * 使用真实临时工作区 + 现有 WritingService（冻结/审核/试稿/采用）+ 确定性演员替身。
 * 文本是测试占位，不是小说；不调用模型。
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { apply } from '../dist/adapters/desktop/plugin.js';
import { createActorTool } from '../dist/adapters/desktop/actor-tools.js';
import { createFakeActorRuntime } from './support/fake-actor-runtime.mjs';
import { createFakeDshHost } from './support/fake-dsh-host.mjs';
import { createFixture, listRel, readRel } from './support/fixtures.mjs';

const sha = async path => createHash('sha256').update(await readFile(path)).digest('hex');
const APPROVE = request => ({
  kind: 'confirmed',
  askedDraftId: request.draft.draftId,
  askedTextSha256: request.draft.textSha256,
  question: { questionId: 'adoption', selected: ['采用该版'] },
});

const SPEAK = { outcome: 'speak', text: '“我那鞋是新的。”', privateNote: 'CANARY-私念-他其实惦记挑水' };
const PROPOSE = { outcome: 'propose', text: '“不如先回去问村正。”' };
const SECOND = { outcome: 'speak', text: '“你先去。”' };

function actorToolFor(host, runtime, extra = {}) {
  return createActorTool({
    ctx: host.ctx,
    actorPreset: 'writing-character-actor',
    ensurePreset: async () => ({ ok: true }),
    maxConcurrent: 3,
    timeoutMs: 200,
    maxBeats: 2,
    createRuntime: () => runtime,
    ...extra,
  });
}

const scene = {
  location: '渡口',
  participants: [
    { holder: '冯老六', feedback: 'now', position: '两只空桶搁在脚边' },
    { holder: '阿满', feedback: 'now' },
    { holder: '青舟', feedback: 'later' },
  ],
  unresolved: ['巡检的话什么时候传到村正'],
};

test('F6 已登记续章：候选 → 选用 → 下一拍 → 现有冻结/审核/试稿；正式索引与章文不动', async t => {
  const fixture = await createFixture({
    title: '渡口接戏·测试占位',
    branches: [{
      id: 'main', title: '正文', dir: '正文',
      chapters: {
        '第001章-起点.md': '（测试占位）渡口起了风。\n（测试占位）巡检站在岸边。',
      },
    }],
  });
  t.after(() => fixture.cleanup());
  const host = createFakeDshHost({ root: fixture.root });
  t.after(() => host.dispose());
  const exec = host.exec({ id: fixture.ctx.sessionId, session: { id: fixture.ctx.sessionId, header: { cwd: fixture.root } } });
  const runtime = createFakeActorRuntime({
    responses: { 冯老六: [SPEAK, SECOND], 阿满: [PROPOSE] },
  });
  const actor = actorToolFor(host, runtime);
  t.after(() => actor.dispose());
  const begun = await fixture.service.begin(fixture.ctx, {});
  assert.equal(begun.ok, true, JSON.stringify(begun));

  const indexBefore = await sha(join(fixture.root, '.writing', 'project.json'));
  const chapterBefore = await sha(join(fixture.root, '正文', '第001章-起点.md'));
  const filesBefore = await listRel(fixture.root, '正文');

  const opened = await actor.tool.execute({
    action: 'open', continuationId: begun.continuationId, scene,
  }, exec);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  assert.equal(opened.scene.registered, true);
  assert.equal(opened.scene.continuationId, begun.continuationId);
  assert.equal(opened.scene.predecessor.chapterId, begun.predecessor.chapterId);

  const dispatched = await actor.tool.execute({ action: 'dispatch', sceneId: opened.scene.sceneId }, exec);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  assert.deepEqual(dispatched.rows.map(row => [row.actor, row.status]), [['冯老六', 'candidate'], ['阿满', 'candidate']]);
  assert.deepEqual(dispatched.inactive, [{ actor: '青舟', feedback: 'later' }]);
  const feng = dispatched.rows.find(row => row.actor === '冯老六').candidate;
  const aman = dispatched.rows.find(row => row.actor === '阿满').candidate;

  const selected = await actor.tool.execute({ action: 'select', sceneId: opened.scene.sceneId, candidateIds: [feng.candidateId] }, exec);
  assert.equal(selected.ok, true, JSON.stringify(selected));
  assert.deepEqual(selected.selected.map(item => item.actor), ['冯老六']);
  assert.deepEqual(selected.privateNotes, [{ actor: '冯老六', note: 'CANARY-私念-他其实惦记挑水' }]);

  const next = await actor.tool.execute({
    action: 'next', sceneId: opened.scene.sceneId,
    views: [{ fromCandidateId: feng.candidateId, toHolder: '阿满', fragment: '鞋是新的', basis: '就在旁边，只听见后半句', channel: 'half_heard' }],
  }, exec);
  assert.equal(next.ok, true, JSON.stringify(next));
  assert.equal(next.beat, 2);
  const nextRuntimeCall = runtime.calls.at(-1);
  assert.equal(nextRuntimeCall.actor, '阿满');
  assert.match(nextRuntimeCall.prompt, /鞋是新的/u);
  assert.doesNotMatch(nextRuntimeCall.prompt, /不如先回去问村正|CANARY-私念/u);

  // 演员环节不改正式索引/正文/作者资料。
  assert.equal(await sha(join(fixture.root, '.writing', 'project.json')), indexBefore);
  assert.equal(await sha(join(fixture.root, '正文', '第001章-起点.md')), chapterBefore);
  assert.deepEqual(await listRel(fixture.root, '正文'), filesBefore);

  // 主写手按选用结果写稿（测试占位，不是小说正文）；走原有冻结→同版审核→试稿。
  const draftText = '（测试占位·主写手稿）他把空桶往脚边一放。\n（测试占位·下一段）';
  const frozen = await fixture.service.freezeDraft(fixture.ctx, { continuationId: begun.continuationId, text: draftText });
  assert.equal(frozen.ok, true, JSON.stringify(frozen));
  const reviewed = await fixture.service.reviewDraft(fixture.ctx, {
    continuationId: begun.continuationId, draftId: frozen.draftId, verdict: 'pass', summary: '测试占位回读。', findings: [],
  });
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  const preview = await fixture.service.previewDraft(fixture.ctx, {
    continuationId: begun.continuationId, draftId: frozen.draftId, chapterTitle: '接戏',
  });
  assert.equal(preview.ok, true, JSON.stringify(preview));
  assert.equal(preview.text, draftText, '试读只有正文');
  assert.equal(preview.formalStateWritten, false);
  for (const canary of ['CANARY-私念', '不如先回去问村正', '我那鞋是新的', '巡检的话什么时候传到村正']) {
    assert.equal(preview.text.includes(canary), false, `试读正文混入了后台内容：${canary}`);
  }
  assert.equal(await sha(join(fixture.root, '.writing', 'project.json')), indexBefore, '试读不改正式索引');
  assert.deepEqual(await listRel(fixture.root, '正文'), filesBefore, '试读不写正文文件');

  // 作者先拒绝采用：正式状态仍不变，场景证据仍可复查。
  fixture.author.adoptionOutcome = { kind: 'declined', reason: 'selected_decline' };
  const refused = await fixture.service.adoptDraft(fixture.ctx, {
    continuationId: begun.continuationId, draftId: frozen.draftId, chapterTitle: '接戏',
  });
  assert.equal(refused.ok, false, JSON.stringify(refused));
  assert.equal(await sha(join(fixture.root, '.writing', 'project.json')), indexBefore);
  const evidenceAfterRefusal = await actor.tool.execute({ action: 'evidence', sceneId: opened.scene.sceneId }, exec);
  assert.equal(evidenceAfterRefusal.ok, true, JSON.stringify(evidenceAfterRefusal));
  assert.ok(evidenceAfterRefusal.evidence.every(item => item.requestVerified === true));

  // 作者确认采用：只有正式流程写索引与正文。
  fixture.author.adoptionOutcome = APPROVE;
  const adopted = await fixture.service.adoptDraft(fixture.ctx, {
    continuationId: begun.continuationId, draftId: frozen.draftId, chapterTitle: '接戏',
  });
  assert.equal(adopted.ok, true, JSON.stringify(adopted));
  assert.notEqual(await sha(join(fixture.root, '.writing', 'project.json')), indexBefore);
  const indexText = await readRel(fixture.root, '.writing/project.json');
  for (const canary of ['CANARY-私念', '我那鞋是新的', '不如先回去问村正']) {
    assert.equal(indexText.includes(canary), false, `正式索引混入演员材料：${canary}`);
  }

  // 采用后前章/任务状态变化：旧场景与候选失效，不静默续用；证据仍可只读复查。
  const stale = await actor.tool.execute({ action: 'select', sceneId: opened.scene.sceneId, candidateIds: [aman.candidateId] }, exec);
  assert.equal(stale.ok, false, JSON.stringify(stale));
  assert.match(stale.code, /predecessor|withdrawn|unknown/u);
  const evidenceAfter = await actor.tool.execute({ action: 'evidence', sceneId: opened.scene.sceneId }, exec);
  assert.equal(evidenceAfter.ok, true, JSON.stringify(evidenceAfter));
  assert.equal(evidenceAfter.scene.withdrawn, true);
});

test('F6 未登记首章：同一套演员调度，试稿不写盘；作者确认保存后才有正式索引', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-writing-opening-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const material = '设定资料.md';
  await writeFile(join(root, material), '（测试占位）作者约定：渡口天黑封渡。\n', 'utf8');
  const host = createFakeDshHost({ root });
  t.after(() => host.dispose());
  apply(host.ctx, { openingTrial: true });
  const exec = host.exec();
  const runtime = createFakeActorRuntime({ responses: { 冯老六: [SPEAK], 阿满: [PROPOSE] } });
  const actor = actorToolFor(host, runtime);
  t.after(() => actor.dispose());
  const materialHash = await sha(join(root, material));

  const opened = await actor.tool.execute({
    action: 'open', opening: true,
    scene: {
      location: '渡口',
      participants: [{ holder: '冯老六', feedback: 'now' }, { holder: '阿满', feedback: 'now' }],
      unresolved: ['村正什么时候知道'],
    },
  }, exec);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  assert.equal(opened.scene.opening, true);
  assert.equal(opened.scene.registered, false);
  assert.equal(opened.scene.projectId, undefined);
  const dispatched = await actor.tool.execute({ action: 'dispatch', sceneId: opened.scene.sceneId }, exec);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const feng = dispatched.rows.find(row => row.actor === '冯老六').candidate;
  await actor.tool.execute({ action: 'select', sceneId: opened.scene.sceneId, candidateIds: [feng.candidateId] }, exec);

  // 首章仍走原 writing_opening_trial：暂存、同版审核、宿主试读，不写盘。
  const packet = await host.registered.get('writing_opening_trial').execute({
    action: 'prepare', chapterTitle: '首章', text: '（测试占位）第一段。\n（测试占位）第二段。',
  }, exec);
  assert.equal(packet.ok, true, JSON.stringify(packet));
  const reviewed = await host.registered.get('writing_opening_trial').execute({
    action: 'review', draftId: packet.draftId, revision: packet.revision,
    verdict: 'pass', summary: '测试占位回读。', findings: [],
  }, exec);
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  const preview = await host.registered.get('writing_opening_trial').execute({
    action: 'preview', draftId: packet.draftId, revision: packet.revision,
  }, exec);
  assert.equal(preview.ok, true, JSON.stringify(preview));
  assert.equal(preview.text, '（测试占位）第一段。\n（测试占位）第二段。');
  assert.equal(await sha(join(root, material)), materialHash);
  assert.deepEqual((await readdir(root)).sort(), [material].sort(), '首章试稿不写盘、不建索引');

  host.answerQueue.push({ selected: ['保存首章并登记'] });
  const saved = await host.registered.get('writing_opening_trial').execute({
    action: 'save', draftId: packet.draftId, revision: packet.revision, projectTitle: '渡口首章·测试占位',
  }, exec);
  assert.equal(saved.ok, true, JSON.stringify(saved));
  assert.ok((await readdir(root)).includes('.writing'), '只有作者确认保存后才建正式状态');
  const index = await readRel(root, '.writing/project.json');
  for (const canary of ['CANARY-私念', '我那鞋是新的', '不如先回去问村正']) {
    assert.equal(index.includes(canary), false, `正式索引混入演员材料：${canary}`);
  }
  assert.equal(await sha(join(root, material)), materialHash, '作者资料不被演员环节改动');
});

test('F7 前章变化/换工作区/插件卸载：依赖的试演与回执失效，不静默续用', async t => {
  const fixture = await createFixture({
    title: '失效测试·测试占位',
    branches: [{ id: 'main', title: '正文', dir: '正文', chapters: { '第001章-起点.md': '（测试占位）起点。' } }],
  });
  t.after(() => fixture.cleanup());
  const host = createFakeDshHost({ root: fixture.root });
  t.after(() => host.dispose());
  const exec = host.exec({ id: fixture.ctx.sessionId, session: { id: fixture.ctx.sessionId, header: { cwd: fixture.root } } });
  const runtime = createFakeActorRuntime({ responses: { 冯老六: [SPEAK] } });
  const actor = actorToolFor(host, runtime);
  t.after(() => actor.dispose());
  const begun = await fixture.service.begin(fixture.ctx, {});
  const opened = await actor.tool.execute({
    action: 'open', continuationId: begun.continuationId,
    scene: { location: '渡口', participants: [{ holder: '冯老六', feedback: 'now' }] },
  }, exec);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await actor.tool.execute({ action: 'dispatch', sceneId: opened.scene.sceneId }, exec);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const feng = dispatched.rows[0].candidate;

  // 前章正文被改动：依赖的候选与下一拍失效。
  await writeFile(join(fixture.root, '正文', '第001章-起点.md'), '（测试占位）起点被改了。', 'utf8');
  const staleSelect = await actor.tool.execute({ action: 'select', sceneId: opened.scene.sceneId, candidateIds: [feng.candidateId] }, exec);
  assert.equal(staleSelect.ok, false, JSON.stringify(staleSelect));
  assert.equal(staleSelect.code, 'stage_predecessor_changed');
  const staleNext = await actor.tool.execute({
    action: 'next', sceneId: opened.scene.sceneId,
    views: [{ fromCandidateId: feng.candidateId, toHolder: '冯老六', fragment: '鞋是新的', basis: '同场' }],
  }, exec);
  assert.equal(staleNext.ok, false);

  // 换工作区：同会话在别的工作区里没有这场调度记录。
  const otherRoot = await mkdtemp(join(tmpdir(), 'dsh-writing-other-'));
  t.after(() => rm(otherRoot, { recursive: true, force: true }));
  const otherHost = createFakeDshHost({ root: otherRoot });
  t.after(() => otherHost.dispose());
  const otherExec = otherHost.exec({ id: fixture.ctx.sessionId, session: { id: fixture.ctx.sessionId, header: { cwd: otherRoot } } });
  const otherActor = actorToolFor(otherHost, runtime);
  t.after(() => otherActor.dispose());
  const foreign = await otherActor.tool.execute({ action: 'evidence', sceneId: opened.scene.sceneId }, otherExec);
  assert.equal(foreign.ok, false, JSON.stringify(foreign));
  assert.equal(foreign.code, 'stage_scene_unknown');

  // 插件卸载：在途请求被取消，句柄清理，迟到结果不采用。
  const hanging = createFakeActorRuntime({ hang: true });
  const hangingActor = actorToolFor(otherHost, hanging);
  const secondScene = await hangingActor.tool.execute({
    action: 'open', opening: true,
    scene: { location: '渡口', participants: [{ holder: '冯老六', feedback: 'now' }] },
  }, otherExec);
  assert.equal(secondScene.ok, true, JSON.stringify(secondScene));
  const pending = hangingActor.tool.execute({ action: 'dispatch', sceneId: secondScene.scene.sceneId }, otherExec);
  await new Promise(resolve => setTimeout(resolve, 20));
  hangingActor.dispose();
  const late = await pending;
  assert.equal(late.ok, false, JSON.stringify(late));
  assert.match(late.code, /late|withdrawn|cancelled|unknown/u);
});

test('F6 分段读写与组稿：演员可在这条流程前按需唤醒；分段存读/组稿不额外触发演员', async t => {
  const fixture = await createFixture({
    title: '分段接戏·测试占位',
    branches: [{ id: 'main', title: '正文', dir: '正文', chapters: { '第001章-起点.md': '（测试占位）渡口起了风。' } }],
  });
  t.after(() => fixture.cleanup());
  const host = createFakeDshHost({ root: fixture.root });
  apply(host.ctx, { segmentedWriting: true });
  const exec = host.exec({ id: fixture.ctx.sessionId, session: { id: fixture.ctx.sessionId, header: { cwd: fixture.root } } });
  const runtime = createFakeActorRuntime({ responses: { 冯老六: [SPEAK], 阿满: [PROPOSE] } });
  const actor = actorToolFor(host, runtime);
  const begun = await fixture.service.begin(fixture.ctx, {});
  assert.equal(begun.ok, true, JSON.stringify(begun));
  const indexBefore = await sha(join(fixture.root, '.writing', 'project.json'));
  const filesBefore = await listRel(fixture.root, '正文');

  const opened = await actor.tool.execute({
    action: 'open', continuationId: begun.continuationId,
    scene: { location: '渡口', participants: [{ holder: '冯老六', feedback: 'now' }] },
  }, exec);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await actor.tool.execute({ action: 'dispatch', sceneId: opened.scene.sceneId }, exec);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const callsAfterDispatch = runtime.calls.length;
  assert.ok(callsAfterDispatch > 0);

  const call = (name, args) => host.registered.get(name).execute(args, exec);
  const start = await call('writing_segments', { action: 'read', continuationId: begun.continuationId });
  assert.equal(start.ok, true, JSON.stringify(start));
  assert.equal(start.revision, 0);
  const first = await call('writing_segments', {
    action: 'save', continuationId: begun.continuationId,
    expectedRevision: start.revision, readToken: start.readToken, text: '（测试占位·第一段）他把空桶放下。',
  });
  assert.equal(first.ok, true, JSON.stringify(first));
  const assembled = await call('writing_segments', { action: 'assemble', continuationId: begun.continuationId, expectedRevision: first.revision });
  assert.equal(assembled.ok, true, JSON.stringify(assembled));
  assert.ok(typeof assembled.draftId === 'string' && assembled.draftId.length > 0);
  assert.equal(runtime.calls.length, callsAfterDispatch, '分段存读与组稿不再唤醒演员');
  assert.equal(await sha(join(fixture.root, '.writing', 'project.json')), indexBefore);
  assert.deepEqual(await listRel(fixture.root, '正文'), filesBefore);
  actor.dispose();
});