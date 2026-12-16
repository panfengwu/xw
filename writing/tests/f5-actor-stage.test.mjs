/**
 * F5 同场接戏：候选 → 选用 → 下一拍，含一位迟些才反应的人、两句候选走法只走一条。
 * F4 的请求边界在这里用确定性替身核对；真实子会话另见 native 清单。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ActorStage } from '../dist/index.js';
import { packetOf, createFakeActorRuntime, createFakeMaterials } from './support/fake-actor-runtime.mjs';

const identity = {
  sessionId: 'session-writer-1',
  workspaceKey: 'C:/work/book-a',
  registered: true,
  opening: false,
  projectId: 'project-1',
  branchId: 'main',
  continuationId: 'cont-1',
  predecessor: { chapterId: 'ch-8', revisionId: `sha256:${'a'.repeat(64)}`, order: 8 },
};

const sceneInput = {
  location: '渡口',
  participants: [
    { holder: '冯老六', feedback: 'now', position: '两只空桶搁在脚边，鞋丢了一只' },
    { holder: '阿满', feedback: 'now' },
    { holder: '青舟', feedback: 'later' },
  ],
  unresolved: ['巡检的话什么时候传到村正'],
};

const materials = createFakeMaterials({
  冯老六: { knowledge: [{ text: '冯老六记得自己一早挑了两趟水。', acquisition: 'witnessed', belief: 'believes', memory: 'remembers' }] },
  阿满: { knowledge: [{ text: '阿满听说渡口封了。', acquisition: 'told', belief: 'doubts', memory: 'uncertain' }] },
  青舟: { knowledge: [{ text: '青舟不该在首拍被唤醒。', acquisition: 'heard' }] },
});

function makeStage(runtime, overrides = {}) {
  let count = 0;
  return new ActorStage({
    runtime,
    materials,
    now: () => '2026-01-01T00:00:00.000Z',
    nextSceneId: () => `stage-${String(++count)}`,
    timeoutMs: 50,
    ...overrides,
  });
}

const sevenSixSpeaks = { outcome: 'speak', text: '“我那鞋是新的。”', privateNote: '其实他更惦记明早还让不让挑水' };
const amanSpeaks = { outcome: 'speak', text: '“你先把桶放下。”', privateNote: '她不想当着巡检问鞋的事' };

test('F5 两人和一位未发言旁听者：只唤醒 now，每人单独一份请求，迟些的人不启动', async () => {
  const runtime = createFakeActorRuntime({ responses: { 冯老六: sevenSixSpeaks, 阿满: amanSpeaks } });
  const stage = makeStage(runtime);
  const opened = stage.open(identity, sceneInput);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  assert.deepEqual(opened.wake, ['冯老六', '阿满']);
  assert.deepEqual(opened.scene.unresolved, ['巡检的话什么时候传到村正']);

  const dispatched = await stage.dispatch(identity.sessionId, opened.scene.sceneId);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  assert.equal(runtime.calls.length, 2);
  assert.deepEqual(runtime.calls.map(call => call.actor), ['冯老六', '阿满']);
  assert.deepEqual(dispatched.rows.map(row => [row.actor, row.status]), [['冯老六', 'candidate'], ['阿满', 'candidate']]);
  assert.deepEqual(materials.loads, ['冯老六', '阿满']);
  assert.deepEqual(dispatched.inactive, [{ actor: '青舟', feedback: 'later' }]);
  assert.equal(dispatched.stateWritten, false);
  assert.deepEqual(dispatched.unresolved, ['巡检的话什么时候传到村正']);

  for (const call of runtime.calls) {
    assert.equal(call.toolNames, undefined, '应用层只交材料与提示，不自己编工具面');
    const packet = packetOf(call);
    assert.equal(packet.actor, call.actor);
    assert.deepEqual(packet.memories.map(item => item.text), call.actor === '冯老六'
      ? ['冯老六记得自己一早挑了两趟水。']
      : ['阿满听说渡口封了。']);
    assert.equal(JSON.stringify(packet).includes('青舟不该在首拍被唤醒'), false);
    assert.equal(JSON.stringify(packet).includes('我不想当着巡检问鞋的事'), false);
    assert.equal(JSON.stringify(packet).includes('巡检的话什么时候传到村正'), false, '写手未决事项不进演员请求');
  }
  assert.doesNotMatch(runtime.calls[0].prompt, /阿满听说渡口封了/u);
  assert.doesNotMatch(runtime.calls[1].prompt, /冯老六记得自己/u);
});

test('F5 一句只听见半句：只选一条候选走下一拍，未选反应与私念不传', async () => {
  const runtime = createFakeActorRuntime({
    responses: {
      冯老六: { outcome: 'speak', text: '“你回去告诉村正，明日不许擅自过河。”', privateNote: '他其实惦记的是明天挑水' },
      阿满: { outcome: 'propose', text: '“不如让我先回去问村正。”' },
    },
  });
  const stage = makeStage(runtime);
  const opened = stage.open(identity, sceneInput);
  const first = await stage.dispatch(identity.sessionId, opened.scene.sceneId);
  assert.equal(first.ok, true, JSON.stringify(first));
  const feng = first.rows.find(row => row.actor === '冯老六').candidate;
  const aman = first.rows.find(row => row.actor === '阿满').candidate;
  assert.equal(feng.outcome, 'speak');
  assert.equal(aman.outcome, 'propose');

  const selected = await stage.select(identity.sessionId, opened.scene.sceneId, [feng.candidateId]);
  assert.equal(selected.ok, true, JSON.stringify(selected));
  assert.deepEqual(selected.selected.map(item => item.candidateId), [feng.candidateId]);
  assert.deepEqual(selected.privateNotes, [{ actor: '冯老六', note: '他其实惦记的是明天挑水' }]);
  assert.equal(selected.stateWritten, false);

  const next = await stage.next(identity.sessionId, opened.scene.sceneId, [{
    fromCandidateId: feng.candidateId,
    toHolder: '阿满',
    fragment: '明日不许擅自过河',
    basis: '隔着雨声，只听见后半句',
    channel: 'half_heard',
  }]);
  assert.equal(next.ok, true, JSON.stringify(next));
  assert.equal(next.beat, 2);
  assert.equal(runtime.calls.length, 3, '只多出阿满这一份下一拍请求');
  const secondCall = runtime.calls.at(-1);
  assert.equal(secondCall.actor, '阿满');
  const packet = packetOf(secondCall);
  assert.deepEqual(packet.perceived, [{ channel: 'half_heard', fragment: '明日不许擅自过河' }]);
  const text = JSON.stringify(packet);
  assert.equal(text.includes('不如让我先回去问村正'), false, '未选反应不传');
  assert.equal(text.includes('他其实惦记的是明天挑水'), false, '私下顾虑不传');
  assert.equal(text.includes('你回去告诉村正'), false, '未听清的前半句不传');
  assert.doesNotMatch(secondCall.prompt, /他把门推开了|事情已经办成/u);

  const evidence = await stage.evidence(identity.sessionId, opened.scene.sceneId);
  assert.equal(evidence.ok, true, JSON.stringify(evidence));
  assert.deepEqual(evidence.evidence.map(item => item.actor), ['冯老六', '阿满', '阿满'], '两拍各留本人的实际请求证据');
  assert.ok(evidence.evidence.every(item => item.requestVerified === true));
  assert.ok(evidence.evidence.every(item => item.toolNames.join() === 'structured_output'));
  assert.ok(evidence.evidence.every(item => runtime.calls.some(call => call.prompt === item.finalMessage)));
});

test('F5 转送边界：未选用、失败、沉默、非片段、非本拍都不许转送', async () => {
  const runtime = createFakeActorRuntime({
    responses: {
      冯老六: [
        { outcome: 'speak', text: '“鞋是新的。”' },
      ],
      阿满: { outcome: 'silent', text: '', privateNote: '她不想接话' },
    },
  });
  const stage = makeStage(runtime);
  const opened = stage.open(identity, sceneInput);
  const first = await stage.dispatch(identity.sessionId, opened.scene.sceneId);
  const feng = first.rows.find(row => row.actor === '冯老六').candidate;
  const amanRow = first.rows.find(row => row.actor === '阿满');
  assert.equal(amanRow.status, 'silent');
  assert.equal(amanRow.candidate.privateNote, '她不想接话');

  const notSelected = await stage.next(identity.sessionId, opened.scene.sceneId, [{
    fromCandidateId: feng.candidateId, toHolder: '阿满', fragment: '鞋是新的', basis: '就在旁边',
  }]);
  assert.equal(notSelected.ok, false);
  assert.equal(notSelected.code, 'stage_not_selected');

  await stage.select(identity.sessionId, opened.scene.sceneId, [feng.candidateId]);
  const silentSelect = await stage.select(identity.sessionId, opened.scene.sceneId, [amanRow.candidate.candidateId]);
  assert.equal(silentSelect.ok, false);
  assert.equal(silentSelect.code, 'stage_candidate_unusable');
  const silent = await stage.next(identity.sessionId, opened.scene.sceneId, [{
    fromCandidateId: amanRow.candidate.candidateId, toHolder: '冯老六', fragment: '她不想接话', basis: '同在渡口',
  }]);
  assert.equal(silent.ok, false);
  assert.equal(silent.code, 'stage_candidate_not_selected');

  const badFragment = await stage.next(identity.sessionId, opened.scene.sceneId, [{
    fromCandidateId: feng.candidateId, toHolder: '阿满', fragment: '鞋是旧的', basis: '同在渡口',
  }]);
  assert.equal(badFragment.ok, false);
  assert.equal(badFragment.code, 'stage_delivery_fragment_invalid');

  const outsider = await stage.next(identity.sessionId, opened.scene.sceneId, [{
    fromCandidateId: feng.candidateId, toHolder: '巡检', fragment: '鞋是新的', basis: '不在本场',
  }]);
  assert.equal(outsider.ok, false);
  assert.equal(outsider.code, 'stage_delivery_unrelated', '不能把片段投给不在本场的人');

  const good = await stage.next(identity.sessionId, opened.scene.sceneId, [{
    fromCandidateId: feng.candidateId, toHolder: '青舟', fragment: '鞋是新的', basis: '青舟刚走上渡口，只赶上这一句',
  }]);
  assert.equal(good.ok, true, '没出声的旁听者仍可能听见；他这一拍不必回话');
  assert.deepEqual(good.rows.map(row => row.actor), ['青舟']);
});

test('F5 失败、超时、取消不当沉默；候选不可被拿来写', async () => {
  const failedRuntime = createFakeActorRuntime({
    responses: { 冯老六: { kind: 'failed', code: 'actor_crash', message: '演员进程退出' }, 阿满: { kind: 'timeout' } },
  });
  const failed = makeStage(failedRuntime);
  const opened = failed.open(identity, sceneInput);
  const result = await failed.dispatch(identity.sessionId, opened.scene.sceneId);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(result.rows.map(row => [row.actor, row.status, row.code]), [
    ['冯老六', 'failed', 'actor_crash'], ['阿满', 'timeout', 'actor_timeout'],
  ]);
  const selectFailed = await failed.select(identity.sessionId, opened.scene.sceneId, ['stage-1:b1:冯老六']);
  assert.equal(selectFailed.ok, false);
  assert.equal(selectFailed.code, 'stage_candidate_unknown');

  const hang = createFakeActorRuntime({ hang: true });
  const hanging = makeStage(hang, { timeoutMs: 60 });
  const hangScene = hanging.open(identity, sceneInput);
  const timed = await hanging.dispatch(identity.sessionId, hangScene.scene.sceneId);
  assert.equal(timed.ok, true, JSON.stringify(timed));
  assert.ok(timed.rows.every(row => row.status === 'timeout'));
  assert.ok(timed.rows.every(row => row.status !== 'silent'));
});

test('F4 预检拒绝、并发上限与缺材料：都在发出前处理，不拿父上下文补救', async () => {
  const refused = createFakeActorRuntime({
    preflight: { ok: false, code: 'actor_isolation_unavailable', message: '无法确认子会话隔离' },
  });
  const stage = makeStage(refused);
  const opened = stage.open(identity, sceneInput);
  const blocked = await stage.dispatch(identity.sessionId, opened.scene.sceneId);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, 'actor_isolation_unavailable');
  assert.equal(refused.calls.length, 0);

  const four = {
    ...sceneInput,
    participants: [
      { holder: '甲', feedback: 'now' }, { holder: '乙', feedback: 'now' },
      { holder: '丙', feedback: 'now' }, { holder: '丁', feedback: 'now' },
    ],
  };
  const limited = createFakeActorRuntime({});
  const limitedStage = makeStage(limited, { maxConcurrent: 3 });
  const scene = limitedStage.open(identity, four);
  const over = await limitedStage.dispatch(identity.sessionId, scene.scene.sceneId);
  assert.equal(over.ok, false);
  assert.equal(over.code, 'stage_concurrency_limit');
  assert.equal(limited.calls.length, 0);

  const partialMaterials = createFakeMaterials({ 阿满: { kind: 'missing', code: 'profile_missing', message: '没有阿满的本场材料' } });
  const runtime = createFakeActorRuntime({ responses: { 冯老六: sevenSixSpeaks } });
  const partial = new ActorStage({
    runtime, materials: partialMaterials, now: () => '2026-01-01T00:00:00.000Z', timeoutMs: 50, nextSceneId: () => 'stage-1',
  });
  const partialScene = partial.open(identity, sceneInput);
  const dispatched = await partial.dispatch(identity.sessionId, partialScene.scene.sceneId);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const missing = dispatched.rows.find(row => row.actor === '阿满');
  assert.equal(missing.status, 'missing_material');
  assert.equal(missing.code, 'stage_material_missing');
  assert.deepEqual(runtime.calls.map(call => call.actor), ['冯老六']);
});

test('F5 撤换：旧候选与旧后续无效，迟到回执不采用也不当沉默', async () => {
  const runtime = createFakeActorRuntime({ responses: { 冯老六: sevenSixSpeaks, 阿满: amanSpeaks }, delay: 80 });
  const stage = makeStage(runtime, { timeoutMs: 1000 });
  const opened = stage.open(identity, sceneInput);
  const pending = stage.dispatch(identity.sessionId, opened.scene.sceneId);
  await new Promise(resolve => setTimeout(resolve, 10));
  const withdrawn = await stage.withdraw(identity.sessionId, opened.scene.sceneId);
  assert.equal(withdrawn.ok, true, JSON.stringify(withdrawn));
  assert.equal(withdrawn.scene.withdrawn, true);
  const late = await pending;
  assert.equal(late.ok, false);
  assert.ok(['stage_late_receipt', 'stage_scene_withdrawn'].includes(late.code), JSON.stringify(late));

  const oldCandidate = await stage.select(identity.sessionId, opened.scene.sceneId, ['stage-1:b1:冯老六']);
  assert.equal(oldCandidate.ok, false);
  assert.equal(oldCandidate.code, 'stage_scene_withdrawn');
  const evidence = await stage.evidence(identity.sessionId, opened.scene.sceneId);
  assert.equal(evidence.ok, true, '撤换后仍可复查当时发了什么');
  assert.equal(evidence.scene.withdrawn, true);
});

test('F3/F5 会话与场景绑定：别会话不能接戏，重开会话后旧场景不自动接上', async () => {
  const runtime = createFakeActorRuntime({ responses: { 冯老六: sevenSixSpeaks, 阿满: amanSpeaks } });
  const stage = makeStage(runtime);
  const opened = stage.open(identity, sceneInput);
  const foreign = await stage.dispatch('session-other', opened.scene.sceneId);
  assert.equal(foreign.ok, false);
  assert.equal(foreign.code, 'stage_scene_foreign');

  const restarted = makeStage(createFakeActorRuntime({}));
  const unknown = await restarted.dispatch(identity.sessionId, opened.scene.sceneId);
  assert.equal(unknown.ok, false);
  assert.equal(unknown.code, 'stage_scene_unknown');
  assert.match(unknown.message, /重新开一场/u);
});

test('F3 未登记首章用独立临时身份：不绑作品/前章，也能走同一套调度', async () => {
  const runtime = createFakeActorRuntime({ responses: { 冯老六: sevenSixSpeaks, 阿满: amanSpeaks } });
  const stage = makeStage(runtime);
  const opened = stage.open({
    sessionId: 'session-writer-1', workspaceKey: 'C:/work/new-book', registered: false, opening: true,
  }, sceneInput);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  assert.equal(opened.scene.opening, true);
  assert.equal(opened.scene.continuationId, undefined);
  const dispatched = await stage.dispatch(identity.sessionId, opened.scene.sceneId);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const packet = packetOf(runtime.calls[0]);
  assert.equal(JSON.stringify(packet).includes('cont-1'), false);
  assert.equal(JSON.stringify(packet).includes('ch-8'), false);
});

test('F5 每次前进都换纪元；旧拍候选 ID 不能在新拍再选', async () => {
  const runtime = createFakeActorRuntime({
    responses: {
      冯老六: [{ outcome: 'speak', text: '“鞋是新的。”' }, { outcome: 'speak', text: '“我先走了。”' }],
      阿满: [{ outcome: 'speak', text: '“等一下。”' }, { outcome: 'speak', text: '“你去吧。”' }],
    },
  });
  const stage = makeStage(runtime, { maxBeats: 3 });
  const opened = stage.open(identity, sceneInput);
  const first = await stage.dispatch(identity.sessionId, opened.scene.sceneId);
  const feng = first.rows.find(row => row.actor === '冯老六').candidate;
  await stage.select(identity.sessionId, opened.scene.sceneId, [feng.candidateId]);
  const second = await stage.next(identity.sessionId, opened.scene.sceneId, [{
    fromCandidateId: feng.candidateId, toHolder: '阿满', fragment: '鞋是新的', basis: '听见',
  }]);
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.equal(second.epoch, 2);
  const oldId = feng.candidateId;
  const stale = await stage.select(identity.sessionId, opened.scene.sceneId, [oldId]);
  assert.equal(stale.ok, false);
  assert.equal(stale.code, 'stage_candidate_unknown');
  const nextBeat = second.rows.find(row => row.actor === '阿满').candidate;
  const chosen = await stage.select(identity.sessionId, opened.scene.sceneId, [nextBeat.candidateId]);
  assert.equal(chosen.ok, true, JSON.stringify(chosen));
});
