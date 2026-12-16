/**
 * 0.2.28：stage 只试读演员的上一接点近况（atCut）。
 * 全部通过实际桌面工具定义入口；演员运行时是确定性替身，不冒充模型实跑。
 */

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { apply } from '../dist/adapters/desktop/plugin.js';
import { createActorTool } from '../dist/adapters/desktop/actor-tools.js';
import { ACTOR_CUT_NOTE } from '../dist/domain/actor-cut.js';
import { createFakeActorRuntime, packetOf } from './support/fake-actor-runtime.mjs';
import { createFakeDshHost } from './support/fake-dsh-host.mjs';
import { createFixture } from './support/fixtures.mjs';
import { adoptNext, openNext } from './support/story-fixtures.mjs';

const CUT_NOTE = '这是你在上一处交接时的处境，眼下若有变化就以眼下为准，不必重提或表演出来';
const STAGE_HINT = '可以把有据、本人能感到的身体、心情、当下牵挂留在本人处境，发生变化后照眼下，不要编旁人心事或指定台词。';

function change(holder, perceived, topics, overrides = {}) {
  return {
    holder,
    content: `摘要：${perceived}`,
    acquisition: 'witnessed',
    belief: 'believes',
    memory: 'remembers',
    perceivedText: perceived,
    topics,
    basisQuote: `交接记录：${perceived}。`,
    ...overrides,
  };
}

async function cutFixture(t, changes, title = '交接') {
  const fixture = await createFixture({
    title: 'atCut 选材夹具',
    branches: [{ id: 'main', title: '正文', dir: '正文', chapters: { '第001章-起点.md': '起点。\n' } }],
  });
  t.after(fixture.cleanup);
  await adoptNext(fixture, {
    title,
    text: changes.map(item => item.basisQuote).join('\n\n'),
    knowledgeChanges: changes,
  });
  const begun = await openNext(fixture);
  return { fixture, continuationId: begun.continuationId };
}

function actorFor(host, runtime, stageTrialOnly, maxConcurrent = 3) {
  return createActorTool({
    ctx: host.ctx,
    actorPreset: 'writing-character-actor',
    ensurePreset: async () => ({ ok: true }),
    maxConcurrent,
    timeoutMs: 1000,
    maxBeats: 3,
    createRuntime: () => runtime,
    ...(stageTrialOnly === true ? { stageTrialOnly: true } : {}),
  });
}

function execFor(host, fixture) {
  return host.exec({ id: fixture.ctx.sessionId, session: { id: fixture.ctx.sessionId, header: { cwd: fixture.root } } });
}

function packets(runtime, actors) {
  return Object.fromEntries(actors.map(actor => {
    const call = runtime.calls.filter(item => item.actor === actor).at(-1);
    assert.ok(call, `缺少 ${actor} 的演员请求`);
    return [actor, packetOf(call)];
  }));
}

test('stage atCut：本人多项并存、同项变更/解除、末条无效不复活、混标/未知/长文/跨人不投', async t => {
  const actors = ['AA', 'BB', 'CC', 'DD', 'EE', 'FF', 'GG', 'HH', 'II'];
  const changes = [
    change('AA', 'AA普通旧事', ['旧事']),
    change('AA', 'AA双手还在抖', ['@cut:body']),
    change('AA', 'AA心里发紧', ['@cut:mood']),
    change('AA', 'AA记挂着没送完的货', ['@cut:concern']),
    change('BB', 'BB双手发抖', ['@cut:body']),
    change('BB', 'BB双手已经稳了', ['@cut:body']),
    change('CC', 'CC双手发抖', ['@cut:body']),
    change('CC', 'CC心里发紧', ['@cut:mood']),
    change('CC', 'CC手放稳', ['@cut:end:body']),
    change('DD', 'DD双手发抖', ['@cut:body']),
    change('DD', 'DD忘了手抖', ['@cut:body'], { memory: 'forgot' }),
    change('DD', 'DD心里发紧', ['@cut:mood']),
    change('EE', 'EE双手发抖', ['@cut:body']),
    change('EE', 'EE混合标记', ['@cut:body', '@cut:mood']),
    change('EE', 'EE记挂着货物', ['@cut:concern']),
    change('FF', 'FF双手发抖', ['@cut:body']),
    change('FF', `FF${'长'.repeat(159)}`, ['@cut:body']),
    change('FF', 'FF心里发紧', ['@cut:mood']),
    change('GG', 'GG双手发抖', ['@cut:body']),
    change('GG', 'GG未知标记', ['@cut:future']),
    change('HH', 'HH普通旧事', ['旧事']),
    change('KK', 'KK双手发抖', ['@cut:body']),
  ];
  const { fixture, continuationId } = await cutFixture(t, changes);
  const host = createFakeDshHost({ root: fixture.root });
  t.after(() => host.dispose());
  const runtime = createFakeActorRuntime({
    responses: Object.fromEntries(actors.map(actor => [actor, { outcome: 'silent', text: '' }])),
  });
  const actor = actorFor(host, runtime, true, 20);
  t.after(() => actor.dispose());
  assert.match(actor.tool.description, /有据、本人能感到的身体、心情、当下牵挂/u);
  assert.equal(actor.tool.description.includes(STAGE_HINT), true, 'stage 专属说明应含简短提示');
  assert.equal(Object.hasOwn(actor.tool.parameters.properties, 'atCut'), false, '不新增模型参数');
  assert.equal(actor.tool.parameters.required.includes('position'), false, '不给 position 新增必填');

  const normalActor = actorFor(host, createFakeActorRuntime({ responses: {} }), false);
  t.after(() => normalActor.dispose());
  assert.equal(normalActor.tool.description.includes(STAGE_HINT), false, '普通工具说明不改');
  assert.equal(normalActor.tool.parameters.required.includes('position'), false);

  const exec = execFor(host, fixture);
  for (const group of [actors.slice(0, 6), actors.slice(6)]) {
    const opened = await actor.tool.execute({
      action: 'open', continuationId,
      scene: { location: '渡口', participants: group.map(holder => ({ holder, feedback: 'now' })) },
    }, exec);
    assert.equal(opened.ok, true, JSON.stringify(opened));
    const dispatched = await actor.tool.execute({ action: 'dispatch', sceneId: opened.scene.sceneId }, exec);
    assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  }
  const got = packets(runtime, actors);

  assert.deepEqual(got.AA.situation.atCut, {
    note: CUT_NOTE, items: ['AA双手还在抖', 'AA心里发紧', 'AA记挂着没送完的货'],
  });
  assert.equal(got.AA.memories.some(item => item.text === 'AA普通旧事'), true);
  assert.equal(got.AA.memories.some(item => item.text.startsWith('AA双手')), false, '保留记录不占普通 memories');
  assert.equal(got.AA.memories.some(item => item.text.startsWith('AA心里')), false);

  assert.deepEqual(got.BB.situation.atCut.items, ['BB双手已经稳了']);
  assert.deepEqual(got.CC.situation.atCut.items, ['CC心里发紧']);
  assert.deepEqual(got.DD.situation.atCut.items, ['DD心里发紧'], '末条无效不复活旧状态');
  assert.deepEqual(got.EE.situation.atCut.items, ['EE记挂着货物'], '混标不复活 body/mood');
  assert.deepEqual(got.FF.situation.atCut.items, ['FF心里发紧'], '长文本不投');
  assert.equal(Object.hasOwn(got.GG.situation, 'atCut'), false, '未知标记不投');
  assert.equal(Object.hasOwn(got.HH.situation, 'atCut'), false, '无标记旧包无 atCut');
  assert.equal(Object.hasOwn(got.II.situation, 'atCut'), false, '跨人记录不投');
  assert.equal(got.HH.memories.some(item => item.text === 'HH普通旧事'), true);
  for (const [name, packet] of Object.entries(got)) {
    for (const [actor, markerText] of [['CC', 'CC手放稳'], ['DD', 'DD忘了手抖'], ['EE', 'EE混合标记'], ['FF', 'FF' + '长'.repeat(159)], ['GG', 'GG未知标记']]) {
      if (actor === name) assert.equal(packet.memories.some(item => item.text === markerText), false, `${name} 的保留/无效记录不占普通 memories`);
    }
    if (packet.situation.atCut !== undefined) {
      assert.deepEqual(Object.keys(packet.situation.atCut).sort(), ['items', 'note']);
      for (const item of packet.situation.atCut.items) {
        assert.equal(typeof item, 'string');
        assert.equal(packet.memories.some(memory => memory.text === item), false, 'atCut 项不重复进入普通 memories');
      }
      assert.equal(JSON.stringify(packet.situation.atCut).includes('@cut:'), false);
    }
    assert.equal(JSON.stringify(packet).includes('@cut:'), false, `${name} 不得带内部标记`);
    if (packet.situation.atCut !== undefined) assert.equal(packet.situation.atCut.note, ACTOR_CUT_NOTE);
  }
  for (const item of got.AA.situation.atCut.items) assert.equal(item.length >= 1 && item.length <= 160, true);

  const normal = await fixture.service.queryKnowledge(fixture.ctx, {
    continuationId, view: 'character', holder: 'AA',
  });
  assert.equal(normal.ok, true);
  assert.equal(normal.knowledge.some(item => item.content === 'AA双手还在抖'), true, '普通 queryKnowledge 仍按原语义返回角色感知');
  assert.equal(Object.hasOwn(normal, 'atCut'), false);
  const queryHost = createFakeDshHost({ root: fixture.root });
  t.after(() => queryHost.dispose());
  apply(queryHost.ctx, { formalCard: false, openingTrial: false, segmentedWriting: true, allowGlobalTools: [], omitTools: [] });
  const queryTool = queryHost.registered.get('writing_knowledge_query');
  const queryResult = await queryTool.execute({ continuationId, view: 'character', holder: 'AA' }, execFor(queryHost, fixture));
  assert.deepEqual(queryResult, normal, '桌面普通查询工具逐字段不变');
});

test('stage atCut：同链混人、记忆更新不当新状态、失效原句不投', async t => {
  const { fixture, continuationId } = await cutFixture(t, [
    change('AA', 'AA最初手抖', ['@cut:body']),
    change('AA', 'AA当下发紧', ['@cut:mood']),
    change('BB', 'BB双手发抖', ['@cut:body']),
  ]);
  const indexFile = join(fixture.root, '.writing', 'project.json');
  const index = JSON.parse(await readFile(indexFile, 'utf8'));
  const body = index.knowledgeRecords.find(record => record.holder === 'AA' && record.perceivedText === 'AA最初手抖');
  const mood = index.knowledgeRecords.find(record => record.holder === 'AA' && record.perceivedText === 'AA当下发紧');
  const bb = index.knowledgeRecords.find(record => record.holder === 'BB' && record.perceivedText === 'BB双手发抖');
  assert.ok(body && mood && bb);
  // 同一认知的更新事件带新标记，不能成为新的 atCut 状态。
  index.knowledgeRecords.push({
    ...body, recordId: `${body.recordId}:update`, previousRecordId: body.recordId,
    topics: ['@cut:mood'], perceivedText: 'AA更新不是新状态',
  });
  // 同一条认知链混人：不能把最初感知投给后来的人。
  index.knowledgeRecords.push({
    ...bb, recordId: `${bb.recordId}:mixed-holder`, previousRecordId: bb.recordId,
    holder: 'CC',
  });
  // 最初原句失效（索引中的依据原句不再能在正文找到）。
  index.knowledgeRecords[index.knowledgeRecords.indexOf(mood)] = {
    ...mood, basis: { ...mood.basis, quote: '不存在的失效原句。' },
  };
  await writeFile(indexFile, JSON.stringify(index, null, 2) + '\n', 'utf8');

  const host = createFakeDshHost({ root: fixture.root });
  t.after(() => host.dispose());
  const runtime = createFakeActorRuntime({
    responses: { AA: { outcome: 'silent', text: '' }, BB: { outcome: 'silent', text: '' }, CC: { outcome: 'silent', text: '' } },
  });
  const actor = actorFor(host, runtime, true, 10);
  t.after(() => actor.dispose());
  const exec = execFor(host, fixture);
  const opened = await actor.tool.execute({
    action: 'open', continuationId,
    scene: { location: '渡口', participants: ['AA', 'BB', 'CC'].map(holder => ({ holder, feedback: 'now' })) },
  }, exec);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await actor.tool.execute({ action: 'dispatch', sceneId: opened.scene.sceneId }, exec);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const got = packets(runtime, ['AA', 'BB', 'CC']);
  assert.deepEqual(got.AA.situation.atCut.items, ['AA最初手抖'], '更新事件的标记不能成为新状态；失效 mood 不投');
  assert.equal(Object.hasOwn(got.BB.situation, 'atCut'), false, '混人链不能把最初感知投给 BB');
  assert.equal(Object.hasOwn(got.CC.situation, 'atCut'), false, '混人链不能把最初感知投给 CC');
});

test('stage atCut：早先标记不追投、后章不默认持续、切支线不取别支', async t => {
  // 后章不默认持续。
  const laterFixture = await createFixture({
    title: 'atCut 后章', branches: [{ id: 'main', title: '正文', dir: '正文', chapters: { '第001章-起点.md': '起点。\n' } }],
  });
  t.after(laterFixture.cleanup);
  await adoptNext(laterFixture, {
    title: '有标记', text: '交接记录：AA双手发抖。', knowledgeChanges: [change('AA', 'AA双手发抖', ['@cut:body'])],
  });
  await adoptNext(laterFixture, { title: '后章', text: '后章没有标记。\n' });
  const later = await openNext(laterFixture);
  const laterHost = createFakeDshHost({ root: laterFixture.root });
  t.after(() => laterHost.dispose());
  const laterRuntime = createFakeActorRuntime({ responses: { AA: { outcome: 'silent', text: '' } } });
  const laterActor = actorFor(laterHost, laterRuntime, true);
  t.after(() => laterActor.dispose());
  const laterExec = execFor(laterHost, laterFixture);
  const laterOpened = await laterActor.tool.execute({
    action: 'open', continuationId: later.continuationId,
    scene: { location: '渡口', participants: [{ holder: 'AA', feedback: 'now' }] },
  }, laterExec);
  assert.equal(laterOpened.ok, true, JSON.stringify(laterOpened));
  const laterDispatched = await laterActor.tool.execute({ action: 'dispatch', sceneId: laterOpened.scene.sceneId }, laterExec);
  assert.equal(laterDispatched.ok, true, JSON.stringify(laterDispatched));
  assert.equal(Object.hasOwn(packetOf(laterRuntime.calls[0]).situation, 'atCut'), false, '后章不默认继承');

  // 切支线：标记在 main，alt 续写不取 main。
  const branchFixture = await createFixture({
    title: 'atCut 支线',
    branches: [
      { id: 'main', title: '正文', dir: '正文', chapters: { '第001章-起点.md': '起点。\n' } },
      { id: 'alt', title: '另支', dir: '另支', chapters: { '第001章-另起.md': '另起。\n' } },
    ],
  });
  t.after(branchFixture.cleanup);
  branchFixture.author.branchOutcome = request => ({
    kind: 'chosen', chapterId: request.candidates.find(candidate => candidate.branchId === 'main')?.chapterId,
  });
  await adoptNext(branchFixture, {
    title: '标记章', text: '交接记录：AA双手发抖。', knowledgeChanges: [change('AA', 'AA双手发抖', ['@cut:body'])],
  });
  branchFixture.author.branchOutcome = request => ({
    kind: 'chosen', chapterId: request.candidates.find(candidate => candidate.branchId === 'alt')?.chapterId,
  });
  const branch = await branchFixture.service.begin(branchFixture.ctx, {});
  assert.equal(branch.ok, true, JSON.stringify(branch));
  const branchHost = createFakeDshHost({ root: branchFixture.root });
  t.after(() => branchHost.dispose());
  const branchRuntime = createFakeActorRuntime({ responses: { AA: { outcome: 'silent', text: '' } } });
  const branchActor = actorFor(branchHost, branchRuntime, true);
  t.after(() => branchActor.dispose());
  const branchExec = execFor(branchHost, branchFixture);
  const branchOpened = await branchActor.tool.execute({
    action: 'open', continuationId: branch.continuationId,
    scene: { location: '另支渡口', participants: [{ holder: 'AA', feedback: 'now' }] },
  }, branchExec);
  assert.equal(branchOpened.ok, true, JSON.stringify(branchOpened));
  const branchDispatched = await branchActor.tool.execute({ action: 'dispatch', sceneId: branchOpened.scene.sceneId }, branchExec);
  assert.equal(branchDispatched.ok, true, JSON.stringify(branchDispatched));
  assert.equal(Object.hasOwn(packetOf(branchRuntime.calls[0]).situation, 'atCut'), false, '支线范围外不投');
});

test('stage atCut：同人两拍/重开仍保留上一接点，且不混入普通 memories/perceived', async t => {
  const { fixture, continuationId } = await cutFixture(t, [
    change('AA', 'AA双手还在抖', ['@cut:body']),
    change('AA', 'AA心里发紧', ['@cut:mood']),
  ]);
  const host = createFakeDshHost({ root: fixture.root });
  t.after(() => host.dispose());
  const runtime = createFakeActorRuntime({
    responses: { AA: [{ outcome: 'speak', text: 'AA这一拍' }, { outcome: 'silent', text: '' }] },
  });
  const actor = actorFor(host, runtime, true, 3);
  t.after(() => actor.dispose());
  const exec = execFor(host, fixture);
  const opened = await actor.tool.execute({
    action: 'open', continuationId,
    scene: { location: '渡口', participants: [{ holder: 'AA', feedback: 'now' }, { holder: 'BB', feedback: 'none' }] },
  }, exec);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await actor.tool.execute({ action: 'dispatch', sceneId: opened.scene.sceneId }, exec);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const first = packetOf(runtime.calls[0]);
  assert.deepEqual(first.situation.atCut.items, ['AA双手还在抖', 'AA心里发紧']);
  assert.equal(JSON.stringify(first.perceived).includes('AA双手还在抖'), false);
  const candidate = dispatched.rows.find(row => row.actor === 'AA')?.candidate;
  assert.ok(candidate, JSON.stringify(dispatched));
  const selected = await actor.tool.execute({
    action: 'select', sceneId: opened.scene.sceneId, candidateIds: [candidate.candidateId],
  }, exec);
  assert.equal(selected.ok, true, JSON.stringify(selected));
  const next = await actor.tool.execute({
    action: 'next', sceneId: opened.scene.sceneId,
    views: [{ fromCandidateId: candidate.candidateId, toHolder: 'BB', fragment: 'AA这一拍', basis: 'BB 在场听见', channel: 'heard' }],
    wake: ['AA'],
  }, exec);
  assert.equal(next.ok, true, JSON.stringify(next));
  const second = packetOf(runtime.calls.filter(call => call.actor === 'AA').at(-1));
  assert.deepEqual(second.situation.atCut, first.situation.atCut, '同人第二拍仍见同一上一接点');
  assert.equal(JSON.stringify(second.perceived).includes('AA双手还在抖'), false, '本拍变化与上一接点分开');
  assert.equal(JSON.stringify(second.memories).includes('AA双手还在抖'), false);

  // 重开：新演员工具/新运行时、新场景，仍只从同一受核接点取上一接点。
  const reopenRuntime = createFakeActorRuntime({ responses: { AA: { outcome: 'silent', text: '' } } });
  const reopenActor = actorFor(host, reopenRuntime, true, 3);
  t.after(() => reopenActor.dispose());
  const reopened = await reopenActor.tool.execute({
    action: 'open', continuationId,
    scene: { location: '渡口', participants: [{ holder: 'AA', feedback: 'now' }] },
  }, exec);
  assert.equal(reopened.ok, true, JSON.stringify(reopened));
  const reopenedDispatch = await reopenActor.tool.execute({ action: 'dispatch', sceneId: reopened.scene.sceneId }, exec);
  assert.equal(reopenedDispatch.ok, true, JSON.stringify(reopenedDispatch));
  const reopenedPacket = packetOf(reopenRuntime.calls[0]);
  assert.deepEqual(reopenedPacket.situation.atCut, first.situation.atCut, '重开仍读同一核验接点');
});

test('stage atCut：无标记旧包与普通演员均无 atCut，普通查询工具保持原样', async t => {
  const { fixture, continuationId } = await cutFixture(t, [change('AA', 'AA普通旧事', ['旧事'])]);
  const host = createFakeDshHost({ root: fixture.root });
  t.after(() => host.dispose());
  const stageRuntime = createFakeActorRuntime({ responses: { AA: { outcome: 'silent', text: '' } } });
  const stageActor = actorFor(host, stageRuntime, true);
  t.after(() => stageActor.dispose());
  const normalRuntime = createFakeActorRuntime({ responses: { AA: { outcome: 'silent', text: '' } } });
  const normalActor = actorFor(host, normalRuntime, false);
  t.after(() => normalActor.dispose());
  assert.equal(normalActor.tool.description.includes('有据、本人能感到的身体'), false);
  const exec = execFor(host, fixture);
  for (const [actorTool, runtime] of [[stageActor, stageRuntime], [normalActor, normalRuntime]]) {
    const opened = await actorTool.tool.execute({
      action: 'open', continuationId,
      scene: { location: '渡口', participants: [{ holder: 'AA', feedback: 'now' }] },
    }, exec);
    assert.equal(opened.ok, true, JSON.stringify(opened));
    const dispatched = await actorTool.tool.execute({ action: 'dispatch', sceneId: opened.scene.sceneId }, exec);
    assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
    const packet = packetOf(runtime.calls[0]);
    assert.equal(Object.hasOwn(packet.situation, 'atCut'), false, '没有标记时不出现 atCut');
    assert.equal(packet.memories.some(item => item.text === 'AA普通旧事'), true);
  }
  assert.deepEqual(packetOf(stageRuntime.calls[0]).memories, packetOf(normalRuntime.calls[0]).memories);

  // 首章临时身份没有登记知识：不补造任何 atCut。
  const root = await mkdtemp(join(tmpdir(), 'dsh-atcut-opening-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const openingHost = createFakeDshHost({ root });
  t.after(() => openingHost.dispose());
  const openingRuntime = createFakeActorRuntime({ responses: { AA: { outcome: 'silent', text: '' } } });
  const openingActor = actorFor(openingHost, openingRuntime, true);
  t.after(() => openingActor.dispose());
  const openingExec = openingHost.exec({ id: 'atcut-opening', session: { id: 'atcut-opening', header: { cwd: root } } });
  const opened = await openingActor.tool.execute({
    action: 'open', opening: true,
    scene: { location: '渡口', participants: [{ holder: 'AA', feedback: 'now' }] },
  }, openingExec);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await openingActor.tool.execute({ action: 'dispatch', sceneId: opened.scene.sceneId }, openingExec);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const openingPacket = packetOf(openingRuntime.calls[0]);
  assert.equal(Object.hasOwn(openingPacket.situation, 'atCut'), false, '首章无数据不补造');
  assert.deepEqual(openingPacket.memories, []);
});
