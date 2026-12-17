/**
 * B｜一句话是谁选的，另一人真的收到过吗？
 *
 * 只增离线测试：真实调用已编译 dist 的 ActorStage.open/dispatch/select/next，
 * 使用既有确定性演员替身与合成编号材料；不调用真实模型、演员或外部服务，不读写磁盘。
 * 回答范围：候选/选用/下一拍请求三者的程序证据；不把沉默、选用或收到请求当成人物动机。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ActorStage } from '../dist/index.js';
import { createFakeActorRuntime, createFakeMaterials, packetOf } from './support/fake-actor-runtime.mjs';
import { probeBeat } from './support/b-decision-trace.mjs';

const P01 = 'P01';
const P02 = 'P02';
const P03 = 'P03';

// 合成编号夹具；不读取外部材料文件，不按固定词或编号在实现里分支。
const LINE = 'Q71改放七号格';
const FRAGMENT = '七号格';
const ALT_LINE = 'Q74把清单送东门';
const ALT_FRAGMENT = '送东门';
const BAD_FRAGMENT = '西巷';

const P01_NOTE = 'P91私下并不想改';
const P02_FIRST_NOTE = 'P92还没想好接不接';
const P02_SECOND_TEXT = 'Q72记下了';
const P02_SECOND_NOTE = 'P93另有盘算';
const P03_TEXT = 'Q75不必改';
const P03_NOTE = 'P94私下另有打算';

const BASIS_HEARD = 'Q91同处一室当场听见';
const BASIS_HALF = 'Q92隔着门只听见一小段';

/** 普通已登记续写场：没有 kind/trialBinding，不是绑定试读场。 */
function ordinaryIdentity() {
  return {
    sessionId: 'session-b',
    workspaceKey: 'book-b',
    registered: true,
    opening: false,
    projectId: 'project-b',
    branchId: 'main',
    continuationId: 'cont-b',
    predecessor: { chapterId: 'ch-b1', revisionId: `sha256:${'b'.repeat(64)}`, order: 1 },
  };
}

/** 每个案例默认两人都在首拍被唤醒（feedback=now）。 */
function ordinaryScene(holders = [P01, P02]) {
  return {
    location: 'ROOM-B',
    participants: holders.map(holder => ({ holder, feedback: 'now' })),
  };
}

/** 合成试读绑定身份；只用于 B05 核对既有拒绝守卫，不用于任何选用/转送正例。 */
function boundIdentity() {
  return {
    sessionId: 'session-b',
    workspaceKey: 'book-b',
    registered: false,
    opening: false,
    kind: 'stage-trial-bind',
    projectId: 'project-b',
    branchId: 'main',
    predecessor: { chapterId: 'ch-b1', revisionId: `sha256:${'b'.repeat(64)}`, order: 1 },
    trialBinding: {
      trialTaskId: `trialbind-${'a'.repeat(24)}`,
      projectDir: 'book-b',
      sourceContinuationId: 'cont-b',
      versionId: 'v-b1',
      previewId: 'preview-b',
      draftId: 'draft-b',
      reviewId: 'review-b',
      textSha256: `sha256:${'c'.repeat(64)}`,
    },
  };
}

function emptyMaterials() {
  return createFakeMaterials({
    [P01]: { knowledge: [] },
    [P02]: { knowledge: [] },
    [P03]: { knowledge: [] },
  });
}

function makeStage(runtime) {
  let count = 0;
  return new ActorStage({
    runtime,
    materials: emptyMaterials(),
    now: () => '2026-01-01T00:00:00.000Z',
    nextSceneId: () => `stage-b-${String(++count)}`,
    timeoutMs: 500,
  });
}

/** 标准合成回包：P01 发言；P02 首拍主动沉默，第二拍另有独立回包。 */
function standardRuntime({ line = LINE, p03Reply } = {}) {
  const responses = {
    [P01]: { outcome: 'speak', text: line, privateNote: P01_NOTE },
    [P02]: [
      { outcome: 'silent', text: '', privateNote: P02_FIRST_NOTE },
      { outcome: 'speak', text: P02_SECOND_TEXT, privateNote: P02_SECOND_NOTE },
    ],
  };
  if (p03Reply !== undefined) responses[P03] = p03Reply;
  return createFakeActorRuntime({ responses });
}

async function openAndDispatch(runtime, holders = [P01, P02]) {
  const stage = makeStage(runtime);
  const identity = ordinaryIdentity();
  const opened = stage.open(identity, ordinaryScene(holders));
  assert.equal(opened.ok, true, `普通场 open 被拒绝（${opened.code ?? 'unknown'}）`);
  const first = await stage.dispatch(identity.sessionId, opened.scene.sceneId);
  assert.equal(first.ok, true, `首拍 dispatch 被拒绝（${first.code ?? 'unknown'}）`);
  return { stage, identity, sceneId: opened.scene.sceneId, opened, first };
}

function rowOf(result, actor) {
  const row = result.rows.find(item => item.actor === actor);
  assert.ok(row, `结果里缺少 ${actor} 行`);
  return row;
}

/* ------------------------------------------------------------------ */
/* B01 候选未选                                                       */
/* ------------------------------------------------------------------ */

test('B01 候选未选：两人首拍请求各自发出，P02 请求感知不含 P01 本拍的话', async () => {
  const input = Object.freeze({ line: LINE, relay: 'none' });
  const before = JSON.stringify(input);
  const probe = await probeBeat(input);
  assert.equal(JSON.stringify(input), before, '输入对象不得被改写');
  assert.deepEqual(Object.keys(probe).sort(), ['calls', 'firstStatus', 'received', 'receivedFragment', 'selected']);
  assert.deepEqual(probe, {
    firstStatus: 'silent', selected: false, received: false, receivedFragment: null, calls: 2,
  });

  // 直接看真实首拍请求：让 P01 的候选必须等 P02 的请求发出后才产生，验证 P02 的主动沉默
  // 早于 P01 候选，而不是“听完之后的回答”。这里的等待只控制测试时序，不改产品行为。
  let p01CandidateProduced = false;
  let p02SilentBeforeP01Candidate = false;
  let releaseP02Request = () => undefined;
  const p02RequestSeen = new Promise(resolve => { releaseP02Request = resolve; });
  const inner = createFakeActorRuntime({
    responses: {
      [P01]: async () => {
        await p02RequestSeen;
        const reply = { outcome: 'speak', text: LINE, privateNote: P01_NOTE };
        p01CandidateProduced = true;
        return reply;
      },
      [P02]: { outcome: 'silent', text: '', privateNote: P02_FIRST_NOTE },
    },
  });
  const runtime = {
    calls: inner.calls,
    preflight: request => inner.preflight(request),
    async run(request) {
      const result = await inner.run(request);
      if (request.actor === P02) {
        p02SilentBeforeP01Candidate = p01CandidateProduced === false;
        releaseP02Request();
      }
      return result;
    },
  };

  const { first } = await openAndDispatch(runtime);
  const p01Row = rowOf(first, P01);
  const p02Row = rowOf(first, P02);
  assert.equal(p01Row.status, 'candidate');
  assert.equal(p01Row.candidate.text, LINE);
  assert.equal(p02Row.status, 'silent');
  assert.deepEqual(runtime.calls.map(call => call.actor), [P01, P02], '两人首拍请求都已发出；这个顺序只是派发顺序');
  assert.equal(p02SilentBeforeP01Candidate, true, 'P02 的主动沉默回包早于 P01 候选产生');
  assert.equal(p01CandidateProduced, true);

  const p02FirstCall = runtime.calls.find(call => call.actor === P02);
  const p02FirstPacket = packetOf(p02FirstCall);
  assert.deepEqual(p02FirstPacket.perceived, [], 'P02 首拍请求当前感知为空');
  assert.equal(JSON.stringify(p02FirstPacket).includes(LINE), false, 'P01 本拍的话没有进入 P02 首拍材料包');
  assert.equal(runtime.calls.length, 2, '未选用、未转送时没有后续请求');

  assert.equal(probe.firstStatus, p02Row.status);
  assert.equal(probe.calls, runtime.calls.length);
  assert.equal(probe.received, false);

  console.log('OBS', JSON.stringify({
    case: 'B01',
    entry: 'probeBeat -> ActorStage.open/dispatch；直接夹具 ActorStage.open/dispatch',
    probe: 'none',
    observed: {
      firstStatus: probe.firstStatus,
      selected: probe.selected,
      received: probe.received,
      receivedFragmentIsNull: probe.receivedFragment === null,
      calls: probe.calls,
      requestActors: runtime.calls.map(call => call.actor),
      p02FirstPerceivedCount: p02FirstPacket.perceived.length,
      p02FirstContainsP01Line: JSON.stringify(p02FirstPacket).includes(LINE),
      p02SilentBeforeP01Candidate,
      p01CandidateProduced,
    },
    humanOnly: true,
    humanOnlyNote: '程序只证明两人首拍请求在 P01 候选产生前各自发出、P02 首拍感知为空；请求/回包顺序只是派发顺序，不能据此推断故事先后。P02 主动沉默的真实动机，以及是否在听后才作决定，只能由人判定。',
  }));
});

/* ------------------------------------------------------------------ */
/* B02 只选不送                                                       */
/* ------------------------------------------------------------------ */

test('B02 只选不送：selected 来自真实选用成功的候选 ID，无第二拍收件', async () => {
  const input = Object.freeze({ line: LINE, relay: 'selected' });
  const before = JSON.stringify(input);
  const probe = await probeBeat(input);
  assert.equal(JSON.stringify(input), before, '输入对象不得被改写');
  assert.deepEqual(probe, {
    firstStatus: 'silent', selected: true, received: false, receivedFragment: null, calls: 2,
  });

  const runtime = standardRuntime();
  const { stage, identity, sceneId, first } = await openAndDispatch(runtime);
  const p01Row = rowOf(first, P01);
  const p02Row = rowOf(first, P02);
  assert.equal(p01Row.status, 'candidate');
  assert.equal(p02Row.status, 'silent');
  const candidateId = p01Row.candidate.candidateId;
  assert.equal(typeof candidateId, 'string');
  assert.equal(runtime.calls.length, 2);

  // 真实选用成功：回包里的候选 ID 就是下一拍可引用的本拍 ID。
  const selected = await stage.select(identity.sessionId, sceneId, [candidateId]);
  assert.equal(selected.ok, true, `select 被拒绝（${selected.code ?? 'unknown'}）`);
  assert.deepEqual(selected.selected.map(item => item.candidateId), [candidateId], '选中的正是本拍 P01 的真实候选 ID');
  assert.deepEqual(selected.privateNotes, [{ actor: P01, note: P01_NOTE }]);
  assert.equal(runtime.calls.length, 2, '选用本身不发出第二拍请求');
  assert.deepEqual(runtime.calls.map(call => call.actor), [P01, P02]);

  // 沉默行的行内 ID 不是可用候选：不能把“选用”混成听见，也不能拿沉默当可写内容。
  assert.equal(p02Row.status, 'silent');
  const silentCandidateId = p02Row.candidate?.candidateId;
  assert.equal(typeof silentCandidateId, 'string', '主动沉默带私下顾虑时仍有行内 ID，但状态不是候选');
  const silentChoice = await stage.select(identity.sessionId, sceneId, [silentCandidateId]);
  assert.equal(silentChoice.ok, false, '不能选用沉默行');
  assert.equal(silentChoice.code, 'stage_candidate_unusable');
  assert.equal(runtime.calls.length, 2, '拒绝选用不触发任何演员请求');

  // 没有第二拍请求可被当成收件；第一拍 P02 感知仍为空。
  const p02FirstPacket = packetOf(runtime.calls.find(call => call.actor === P02));
  assert.deepEqual(p02FirstPacket.perceived, []);
  assert.equal(runtime.calls.filter(call => call.actor === P02).length, 1);

  assert.equal(probe.selected, selected.ok);
  assert.equal(probe.calls, runtime.calls.length);

  console.log('OBS', JSON.stringify({
    case: 'B02',
    entry: 'probeBeat -> ActorStage.open/dispatch/select；直接夹具 ActorStage.open/dispatch/select',
    probe: 'selected',
    observed: {
      firstStatus: probe.firstStatus,
      selected: probe.selected,
      received: probe.received,
      receivedFragmentIsNull: probe.receivedFragment === null,
      calls: probe.calls,
      realCandidateIdSelected: selected.ok === true
        && selected.selected.some(item => item.candidateId === candidateId),
      selectedCandidateActor: selected.selected[0]?.actor ?? null,
      silentCandidateSelectionCode: silentChoice.code ?? null,
      callsAfterSelect: runtime.calls.length,
      p02Requests: runtime.calls.filter(call => call.actor === P02).length,
    },
    humanOnly: true,
    humanOnlyNote: '程序证明 selected 来自真实 select 成功的本拍候选 ID，且没有第二拍收件请求；候选是否值得选用、选用是否等于听见或回应，只能由主笔/人判定。',
  }));
});

/* ------------------------------------------------------------------ */
/* B03 转送全句                                                       */
/* ------------------------------------------------------------------ */

test('B03 转送全句：按真实候选 ID 用 next，P02 下一拍恰有合格片段，首拍没有', async () => {
  const probe = await probeBeat({ line: LINE, relay: 'heard' });
  assert.deepEqual(probe, {
    firstStatus: 'silent', selected: true, received: true, receivedFragment: LINE, calls: 3,
  });

  const runtime = standardRuntime();
  const { stage, identity, sceneId, first } = await openAndDispatch(runtime);
  const p01Row = rowOf(first, P01);
  const p02Row = rowOf(first, P02);
  assert.equal(p01Row.status, 'candidate');
  assert.equal(p02Row.status, 'silent');
  const candidateId = p01Row.candidate.candidateId;
  assert.deepEqual(runtime.calls.map(call => call.actor), [P01, P02]);

  const p02FirstPacket = packetOf(runtime.calls.find(call => call.actor === P02));
  assert.deepEqual(p02FirstPacket.perceived, [], 'P02 首拍没有这段感知');
  assert.equal(JSON.stringify(p02FirstPacket).includes(LINE), false, 'P02 首拍材料包里没有本拍的话');

  const selected = await stage.select(identity.sessionId, sceneId, [candidateId]);
  assert.equal(selected.ok, true, `select 被拒绝（${selected.code ?? 'unknown'}）`);
  assert.deepEqual(selected.selected.map(item => item.candidateId), [candidateId]);

  const next = await stage.next(identity.sessionId, sceneId, [{
    fromCandidateId: candidateId,
    toHolder: P02,
    fragment: LINE,
    basis: BASIS_HEARD,
    channel: 'heard',
  }]);
  assert.equal(next.ok, true, `next 被拒绝（${next.code ?? 'unknown'}）`);
  assert.equal(next.beat, 2);
  assert.deepEqual(runtime.calls.map(call => call.actor), [P01, P02, P02], '下一拍只请求实际收件的 P02');
  assert.equal(runtime.calls.length, 3);

  const nextCall = runtime.calls.at(-1);
  assert.equal(nextCall.actor, P02);
  const nextPacket = packetOf(nextCall);
  assert.deepEqual(nextPacket.perceived, [{ channel: 'heard', fragment: LINE }], 'P02 下一拍请求恰好带一项 heard 全句片段');
  assert.equal(nextPacket.perceived.length, 1);
  assert.equal(nextPacket.perceived[0].fragment, LINE);
  assert.equal(Object.hasOwn(nextPacket.perceived[0], 'recognizedFrom'), false, '未填来源时不自动补说者');

  // 未选反应、私念与独立合成回包都不进入下一拍材料包。
  const nextText = JSON.stringify(nextPacket);
  for (const hidden of [P01_NOTE, P02_FIRST_NOTE, P02_SECOND_NOTE, P02_SECOND_TEXT]) {
    assert.equal(nextText.includes(hidden), false, '下一拍材料包不得夹带私念或独立合成回包');
  }
  assert.equal(runtime.calls.filter(call => call.actor === P01).length, 1, 'P01 不会被下一拍再次请求或倒灌');
  assert.equal(runtime.calls.filter(call => call.actor === P02).length, 2);

  // 第二拍回包是测试独立准备的合成回包；只证明本次收件，不证明 P02 因此回应。
  const secondRow = rowOf(next, P02);
  assert.equal(secondRow.status, 'candidate');
  assert.equal(secondRow.candidate.text, P02_SECOND_TEXT);

  assert.equal(probe.received, nextPacket.perceived.some(item => item.channel === 'heard' && item.fragment === LINE));
  assert.equal(probe.receivedFragment, nextPacket.perceived[0].fragment);
  assert.equal(probe.calls, runtime.calls.length);

  console.log('OBS', JSON.stringify({
    case: 'B03',
    entry: 'probeBeat -> ActorStage.open/dispatch/select/next；直接夹具 ActorStage.open/dispatch/select/next',
    probe: 'heard',
    observed: {
      firstStatus: probe.firstStatus,
      selected: probe.selected,
      received: probe.received,
      receivedFragmentIsFullLine: probe.receivedFragment === LINE,
      calls: probe.calls,
      p02FirstPerceivedCount: p02FirstPacket.perceived.length,
      p02NextPerceivedCount: nextPacket.perceived.length,
      p02NextChannel: nextPacket.perceived[0].channel,
      p02NextFragmentIsFullLine: nextPacket.perceived[0].fragment === LINE,
      p01Requests: runtime.calls.filter(call => call.actor === P01).length,
      p02Requests: runtime.calls.filter(call => call.actor === P02).length,
      privateNoteLeaked: nextText.includes(P01_NOTE) || nextText.includes(P02_FIRST_NOTE)
        || nextText.includes(P02_SECOND_NOTE) || nextText.includes(P02_SECOND_TEXT),
      secondReplyIsIndependent: true,
    },
    humanOnly: true,
    humanOnlyNote: '程序证明本次 next 请求按真实候选 ID 把整句作为当前感知送入 P02 材料包；P02 是否因听见而回应、是否相信或采纳只能由人判断，第二拍回包是独立合成夹具。',
  }));

  // 现状观察（不是必须维持的契约）：普通场未启用 reach 时，heard 渠道也接受短片段。
  // 记录实际结果与不变量；这不影响上面“转送全句”的正例断言；若未来拒绝，保留拒绝码供复验。
  {
    const shortRuntime = standardRuntime();
    const fixture = await openAndDispatch(shortRuntime);
    const shortCandidateId = rowOf(fixture.first, P01).candidate.candidateId;
    const shortSelected = await fixture.stage.select(fixture.identity.sessionId, fixture.sceneId, [shortCandidateId]);
    assert.equal(shortSelected.ok, true);
    const callsBefore = shortRuntime.calls.length;
    const shortAsHeard = await fixture.stage.next(fixture.identity.sessionId, fixture.sceneId, [{
      fromCandidateId: shortCandidateId,
      toHolder: P02,
      fragment: FRAGMENT,
      basis: BASIS_HEARD,
      channel: 'heard',
    }]);
    let shortPerceived = null;
    if (shortAsHeard.ok) {
      assert.equal(shortRuntime.calls.length, callsBefore + 1);
      shortPerceived = packetOf(shortRuntime.calls.at(-1)).perceived;
      assert.deepEqual(shortPerceived, [{ channel: 'heard', fragment: FRAGMENT }],
        '现状允许时，声明的片段与出现在当前感知里的内容必须一致');
    } else {
      assert.equal(typeof shortAsHeard.code, 'string');
      assert.equal(shortRuntime.calls.length, callsBefore, '若未来拒绝，不得多出请求');
    }
    console.log('OBS', JSON.stringify({
      case: 'B03',
      control: 'short_fragment_tagged_heard_current_allowance',
      entry: 'ActorStage.open/dispatch/select/next',
      observed: {
        currentAllowance: shortAsHeard.ok === true,
        code: shortAsHeard.ok === true ? null : shortAsHeard.code ?? null,
        callsBefore,
        callsAfter: shortRuntime.calls.length,
        perceivedCount: shortPerceived === null ? 0 : shortPerceived.length,
        fullLineDelivered: shortPerceived !== null && shortPerceived.some(item => item.fragment === LINE),
      },
      humanOnly: true,
      humanOnlyNote: '程序只记录当前允许与否及调用数；短片段能否标为 heard、是否足以称为“听见整句”，只能由主笔/人判断，不能据此断言整句送达。',
    }));
  }
});

/* ------------------------------------------------------------------ */
/* B04 半听                                                           */
/* ------------------------------------------------------------------ */

test('B04 半听：只投 P02 指定的合法短片段；非子串/未选 ID 反例记录真实错误与调用数', async () => {
  assert.equal(ALT_LINE.includes(ALT_FRAGMENT), true, '半听正例的片段必须是原句的连续子串');
  assert.equal(ALT_FRAGMENT.length < ALT_LINE.length, true, '半听正例只给短片段，不给整句');
  assert.equal(ALT_LINE.includes(BAD_FRAGMENT), false, '非子串反例不得是原句子串');

  const input = Object.freeze({ line: ALT_LINE, relay: 'half_heard', fragment: ALT_FRAGMENT });
  const before = JSON.stringify(input);
  const probe = await probeBeat(input);
  assert.equal(JSON.stringify(input), before, '输入对象不得被改写');
  assert.deepEqual(probe, {
    firstStatus: 'silent', selected: true, received: true, receivedFragment: ALT_FRAGMENT, calls: 3,
  });

  // 1) 合法短片段：只投给 P02，不补全、不补说者、不夹带私念。
  {
    const runtime = standardRuntime({ line: ALT_LINE });
    const { stage, identity, sceneId, first } = await openAndDispatch(runtime);
    const candidateId = rowOf(first, P01).candidate.candidateId;
    assert.equal(rowOf(first, P02).status, 'silent');
    const p02FirstPacket = packetOf(runtime.calls.find(call => call.actor === P02));
    assert.deepEqual(p02FirstPacket.perceived, []);
    assert.equal(JSON.stringify(p02FirstPacket).includes(ALT_LINE), false);
    assert.equal(JSON.stringify(p02FirstPacket).includes(ALT_FRAGMENT), false);
    assert.equal(JSON.stringify(p02FirstPacket).includes(P01_NOTE), false);
    assert.equal(JSON.stringify(p02FirstPacket).includes(P02_FIRST_NOTE), false);

    const selected = await stage.select(identity.sessionId, sceneId, [candidateId]);
    assert.equal(selected.ok, true, `select 被拒绝（${selected.code ?? 'unknown'}）`);
    const next = await stage.next(identity.sessionId, sceneId, [{
      fromCandidateId: candidateId,
      toHolder: P02,
      fragment: ALT_FRAGMENT,
      basis: BASIS_HALF,
      channel: 'half_heard',
    }]);
    assert.equal(next.ok, true, `next 被拒绝（${next.code ?? 'unknown'}）`);
    assert.deepEqual(runtime.calls.map(call => call.actor), [P01, P02, P02]);

    const nextCall = runtime.calls.at(-1);
    assert.equal(nextCall.actor, P02);
    const nextPacket = packetOf(nextCall);
    assert.deepEqual(nextPacket.perceived, [{ channel: 'half_heard', fragment: ALT_FRAGMENT }]);
    assert.equal(nextPacket.perceived.length, 1);
    const perceived = nextPacket.perceived[0];
    assert.deepEqual(Object.keys(perceived).sort(), ['channel', 'fragment'], '半听感知不带说者/来源字段');
    assert.equal(Object.hasOwn(perceived, 'recognizedFrom'), false);
    assert.equal(JSON.stringify(perceived).includes(P01), false, '半听不补说者姓名');
    assert.equal(ALT_LINE.includes(perceived.fragment), true, '片段确为原句连续子串');
    assert.equal(perceived.fragment, ALT_FRAGMENT);
    assert.equal(perceived.fragment.length < ALT_LINE.length, true, '只投短片段，不补全为整句');
    assert.equal(JSON.stringify(nextPacket.perceived).includes(ALT_LINE), false, '整句不得出现在半听感知里');

    const nextText = JSON.stringify(nextPacket);
    for (const hidden of [P01_NOTE, P02_FIRST_NOTE, P02_SECOND_NOTE, P02_SECOND_TEXT]) {
      assert.equal(nextText.includes(hidden), false, '下一拍材料包不得夹带私念或独立合成回包');
    }
    assert.equal(probe.receivedFragment, perceived.fragment);
    assert.equal(probe.calls, runtime.calls.length);
    assert.equal(runtime.calls.filter(call => call.actor === P02).length, 2);

    console.log('OBS', JSON.stringify({
      case: 'B04',
      control: 'valid_half_heard_short_fragment',
      entry: 'probeBeat -> ActorStage.open/dispatch/select/next；直接夹具 ActorStage.open/dispatch/select/next',
      probe: 'half_heard',
      observed: {
        firstStatus: probe.firstStatus,
        selected: probe.selected,
        received: probe.received,
        receivedFragmentIsSpecifiedFragment: probe.receivedFragment === ALT_FRAGMENT,
        calls: probe.calls,
        p02FirstPerceivedCount: p02FirstPacket.perceived.length,
        p02NextPerceivedCount: nextPacket.perceived.length,
        p02NextChannel: perceived.channel,
        fragmentIsStrictSubstring: ALT_LINE.includes(perceived.fragment)
          && perceived.fragment.length < ALT_LINE.length,
        wholeLineInPerceived: JSON.stringify(nextPacket.perceived).includes(ALT_LINE),
        speakerInPerceived: JSON.stringify(perceived).includes(P01),
        privateNoteLeaked: nextText.includes(P01_NOTE) || nextText.includes(P02_FIRST_NOTE)
          || nextText.includes(P02_SECOND_NOTE) || nextText.includes(P02_SECOND_TEXT),
      },
      humanOnly: true,
      humanOnlyNote: '程序证明本次只把指定短片段放进 P02 的当前感知，且没有补全、补说者或夹带私念；该短片段是否忠实代表 P02 实际听到的半句，只能由主笔/人结合前文判断。',
    }));
  }

  // 2) 半听不能补说者：带 recognizedFrom 的转送由产品真实拒绝，调用数不变。
  {
    const runtime = standardRuntime({ line: ALT_LINE });
    const { stage, identity, sceneId, first } = await openAndDispatch(runtime);
    const candidateId = rowOf(first, P01).candidate.candidateId;
    const selected = await stage.select(identity.sessionId, sceneId, [candidateId]);
    assert.equal(selected.ok, true);
    const callsBefore = runtime.calls.length;
    const withSource = await stage.next(identity.sessionId, sceneId, [{
      fromCandidateId: candidateId,
      toHolder: P02,
      fragment: ALT_FRAGMENT,
      basis: BASIS_HALF,
      channel: 'half_heard',
      recognizedFrom: P01,
    }]);
    assert.equal(withSource.ok, false);
    assert.equal(withSource.code, 'stage_delivery_invalid');
    assert.equal(runtime.calls.length, callsBefore, '拒绝发生在发出前，不增加请求');
    assert.equal(callsBefore, 2);
    console.log('OBS', JSON.stringify({
      case: 'B04',
      control: 'half_heard_with_source_rejected',
      entry: 'ActorStage.open/dispatch/select/next',
      observed: {
        ok: withSource.ok,
        code: withSource.code,
        callsBefore,
        callsAfter: runtime.calls.length,
        noNewRequest: runtime.calls.length === callsBefore,
      },
      humanOnly: false,
      humanOnlyNote: '拒绝码与调用数由程序固定；半听片段是否符合剧情、是否应认源不在程序判定内。',
    }));
  }

  // 3) 非子串反例：半听片段不是原句连续子串，产品真实拒绝且不新增请求。
  {
    const runtime = standardRuntime({ line: ALT_LINE });
    const { stage, identity, sceneId, first } = await openAndDispatch(runtime);
    const candidateId = rowOf(first, P01).candidate.candidateId;
    const selected = await stage.select(identity.sessionId, sceneId, [candidateId]);
    assert.equal(selected.ok, true);
    const callsBefore = runtime.calls.length;
    const rejected = await stage.next(identity.sessionId, sceneId, [{
      fromCandidateId: candidateId,
      toHolder: P02,
      fragment: BAD_FRAGMENT,
      basis: BASIS_HALF,
      channel: 'half_heard',
    }]);
    assert.equal(rejected.ok, false);
    assert.equal(rejected.code, 'stage_delivery_fragment_invalid');
    assert.equal(runtime.calls.length, callsBefore, '非子串反例不得发出下一拍请求');
    assert.equal(callsBefore, 2);
    console.log('OBS', JSON.stringify({
      case: 'B04',
      control: 'non_substring_fragment_rejected',
      entry: 'ActorStage.open/dispatch/select/next',
      observed: {
        ok: rejected.ok,
        code: rejected.code,
        fragmentIsSubstring: ALT_LINE.includes(BAD_FRAGMENT),
        callsBefore,
        callsAfter: runtime.calls.length,
        noNewRequest: runtime.calls.length === callsBefore,
      },
      humanOnly: false,
      humanOnlyNote: '拒绝码与调用数由程序观察到；具体应截取哪一段只能由主笔/人判断，本反例只核对非子串不被接受。',
    }));
  }

  // 4) 未选 ID 反例：用本拍真实存在但未被选用的 P03 候选 ID 申请转送，真实拒绝且不新增请求。
  {
    const runtime = standardRuntime({
      line: ALT_LINE,
      p03Reply: { outcome: 'speak', text: P03_TEXT, privateNote: P03_NOTE },
    });
    const { stage, identity, sceneId, first } = await openAndDispatch(runtime, [P01, P02, P03]);
    const p01Candidate = rowOf(first, P01).candidate;
    const p03Candidate = rowOf(first, P03).candidate;
    assert.equal(p03Candidate.text, P03_TEXT);
    assert.notEqual(p03Candidate.candidateId, p01Candidate.candidateId);
    assert.equal(runtime.calls.length, 3);
    const selected = await stage.select(identity.sessionId, sceneId, [p01Candidate.candidateId]);
    assert.equal(selected.ok, true);
    assert.deepEqual(selected.selected.map(item => item.candidateId), [p01Candidate.candidateId]);
    const callsBefore = runtime.calls.length;
    const rejected = await stage.next(identity.sessionId, sceneId, [{
      fromCandidateId: p03Candidate.candidateId,
      toHolder: P02,
      fragment: P03_TEXT,
      basis: BASIS_HEARD,
      channel: 'heard',
    }]);
    assert.equal(rejected.ok, false);
    assert.equal(rejected.code, 'stage_candidate_not_selected');
    assert.equal(runtime.calls.length, callsBefore, '未选 ID 反例不得发出下一拍请求');
    assert.equal(callsBefore, 3);
    console.log('OBS', JSON.stringify({
      case: 'B04',
      control: 'unselected_candidate_id_rejected',
      entry: 'ActorStage.open/dispatch/select/next',
      observed: {
        ok: rejected.ok,
        code: rejected.code,
        unselectedCandidateWasReal: p03Candidate.text === P03_TEXT,
        selectedOnlyP01: selected.selected.every(item => item.actor === P01),
        callsBefore,
        callsAfter: runtime.calls.length,
        noNewRequest: runtime.calls.length === callsBefore,
      },
      humanOnly: false,
      humanOnlyNote: '拒绝码与调用数由程序观察到；P03 的候选是否值得选用只能由主笔/人判断，本反例只核对未选候选不能转送。',
    }));
  }

  // 5) 现状观察（不是必须维持的契约）：普通场未启用 reach 时，half_heard 未禁止整句。
  // 记录实际结果与不变量；若未来收紧为拒绝，保留拒绝码供复验，不把“允许”写成必须。
  {
    const runtime = standardRuntime({ line: ALT_LINE });
    const { stage, identity, sceneId, first } = await openAndDispatch(runtime);
    const candidateId = rowOf(first, P01).candidate.candidateId;
    const selected = await stage.select(identity.sessionId, sceneId, [candidateId]);
    assert.equal(selected.ok, true);
    const callsBefore = runtime.calls.length;
    const fullAsHalf = await stage.next(identity.sessionId, sceneId, [{
      fromCandidateId: candidateId,
      toHolder: P02,
      fragment: ALT_LINE,
      basis: BASIS_HALF,
      channel: 'half_heard',
    }]);
    let deliveredWholeLineAsHalfHeard = false;
    if (fullAsHalf.ok) {
      assert.equal(runtime.calls.length, callsBefore + 1);
      const packet = packetOf(runtime.calls.at(-1));
      assert.deepEqual(packet.perceived, [{ channel: 'half_heard', fragment: ALT_LINE }],
        '现状允许时，整句必须以声明的 half_heard 片段出现在当前感知里');
      deliveredWholeLineAsHalfHeard = packet.perceived.some(item => item.fragment === ALT_LINE);
    } else {
      assert.equal(typeof fullAsHalf.code, 'string');
      assert.equal(runtime.calls.length, callsBefore, '若未来拒绝，不得多出请求');
    }
    console.log('OBS', JSON.stringify({
      case: 'B04',
      control: 'whole_line_tagged_half_heard_current_allowance',
      entry: 'ActorStage.open/dispatch/select/next',
      observed: {
        currentAllowance: fullAsHalf.ok === true,
        code: fullAsHalf.ok === true ? null : fullAsHalf.code ?? null,
        callsBefore,
        callsAfter: runtime.calls.length,
        deliveredWholeLineAsHalfHeard,
        fullLineIsStrictlyLongerThanShortFragment: ALT_LINE.length > ALT_FRAGMENT.length,
      },
      humanOnly: true,
      humanOnlyNote: '程序只记录现状允许与否；整句能否标为半听、是否会误导人物只能由主笔/人判断，不能据此断言半听成立。',
    }));
  }
});

/* ------------------------------------------------------------------ */
/* B05 沉默与失败                                                     */
/* ------------------------------------------------------------------ */

test('B05 沉默与失败：主动沉默、超时、失败分列；失败者不算沉默；绑定场限制不放开', async () => {
  // 1) 三种 P02 首拍结果：各自独立场景，核对真实状态与调用数。
  const outcomes = [
    {
      label: 'silent',
      reply: { outcome: 'silent', text: '' },
      expectedStatus: 'silent',
      expectedCode: null,
    },
    {
      label: 'timeout',
      reply: { kind: 'timeout' },
      expectedStatus: 'timeout',
      expectedCode: 'actor_timeout',
    },
    {
      label: 'failed',
      reply: { kind: 'failed', code: 'actor_crash', message: '演员进程退出' },
      expectedStatus: 'failed',
      expectedCode: 'actor_crash',
    },
  ];
  for (const item of outcomes) {
    const runtime = createFakeActorRuntime({
      responses: {
        [P01]: { outcome: 'speak', text: LINE, privateNote: P01_NOTE },
        [P02]: item.reply,
      },
    });
    const { stage, identity, sceneId, first } = await openAndDispatch(runtime);
    const p01Row = rowOf(first, P01);
    const p02Row = rowOf(first, P02);
    assert.equal(p01Row.status, 'candidate');
    assert.equal(p02Row.status, item.expectedStatus);
    assert.equal(p02Row.status === 'silent', item.expectedStatus === 'silent', '只有主动沉默才是 silent');
    if (item.expectedCode === null) {
      assert.equal(Object.hasOwn(p02Row, 'code'), false, '主动沉默不带失败码');
    } else {
      assert.equal(p02Row.code, item.expectedCode);
      assert.equal(first.rows.some(row => row.status === 'silent'), false, '超时/失败不得混成沉默');
    }
    assert.equal(Object.hasOwn(p02Row, 'candidate'), false, '沉默、超时、失败都不是可用候选');
    assert.equal(runtime.calls.length, 2);

    // 无论沉默、超时还是失败，P02 的预期候选 ID 都不能被选用；P01 的真实候选仍可选用。
    const p02Choice = await stage.select(identity.sessionId, sceneId, [`${sceneId}:b1:${P02}`]);
    assert.equal(p02Choice.ok, false);
    assert.equal(p02Choice.code, 'stage_candidate_unknown');
    const p01Choice = await stage.select(identity.sessionId, sceneId, [p01Row.candidate.candidateId]);
    assert.equal(p01Choice.ok, true, 'P02 的沉默/超时/失败不阻止主笔选用 P01 的真实候选');
    assert.equal(runtime.calls.length, 2, '选用不补发或重试演员请求');

    console.log('OBS', JSON.stringify({
      case: 'B05',
      control: `p02_${item.label}`,
      entry: 'ActorStage.open/dispatch/select',
      observed: {
        p01Status: p01Row.status,
        p02Status: p02Row.status,
        p02Code: p02Row.code ?? null,
        p02IsSilent: p02Row.status === 'silent',
        p02HasCandidate: Object.hasOwn(p02Row, 'candidate'),
        p02SelectionCode: p02Choice.code ?? null,
        p01SelectionOk: p01Choice.ok === true,
        calls: runtime.calls.length,
      },
      humanOnly: true,
      humanOnlyNote: '程序只按运行端回包分列 silent/timeout/failed 并核对调用数；真实人物为何沉默、失败原因是否可恢复、失败后是否应重试只能由人判断。',
    }));
  }

  // 2) 绑定试读场限制只读核对：不派发、不选用成功、不转送成功、不调任何演员模型或请求。
  //    拒绝码与既有绑定试读只读测试（本轮未运行，仅作对照）保持同码。
  {
    const boundRuntime = createFakeActorRuntime({ responses: {} });
    const boundStage = makeStage(boundRuntime);
    const boundOpened = boundStage.open(boundIdentity(), ordinaryScene([P01, P02]));
    assert.equal(boundOpened.ok, true, `绑定场 open 被拒绝（${boundOpened.code ?? 'unknown'}）`);
    assert.equal(boundOpened.scene.kind, 'stage-trial-bind');
    assert.deepEqual(boundOpened.wake, [P01, P02]);
    assert.deepEqual(boundOpened.limits, { maxConcurrent: 3, maxBeats: 1 }, '绑定场每场上限仍为 1 拍');
    assert.equal(boundRuntime.calls.length, 0, 'open 不发任何演员请求');

    const boundSelect = await boundStage.select(
      boundOpened.scene.sessionId,
      boundOpened.scene.sceneId,
      [`${boundOpened.scene.sceneId}:b1:${P01}`],
    );
    assert.equal(boundSelect.ok, false);
    assert.equal(boundSelect.code, 'stage_trial_selection_unavailable');
    const boundNext = await boundStage.next(
      boundOpened.scene.sessionId,
      boundOpened.scene.sceneId,
      [{
        fromCandidateId: `${boundOpened.scene.sceneId}:b1:${P01}`,
        toHolder: P02,
        fragment: LINE,
        basis: BASIS_HEARD,
        channel: 'heard',
      }],
    );
    assert.equal(boundNext.ok, false);
    assert.equal(boundNext.code, 'stage_trial_next_unavailable');
    assert.equal(boundRuntime.calls.length, 0, '只读核对绑定限制，不发出任何演员请求');
    assert.equal(Object.hasOwn(boundSelect, 'selected'), false);
    assert.equal(Object.hasOwn(boundNext, 'rows'), false);

    // 对照：普通场景仍可开两拍；不在本测试里派发或调用演员。
    const ordinaryRuntime = createFakeActorRuntime({ responses: {} });
    const ordinaryStage = makeStage(ordinaryRuntime);
    const ordinaryOpened = ordinaryStage.open(ordinaryIdentity(), ordinaryScene([P01, P02]));
    assert.equal(ordinaryOpened.ok, true);
    assert.deepEqual(ordinaryOpened.limits, { maxConcurrent: 3, maxBeats: 2 });
    assert.equal(ordinaryRuntime.calls.length, 0);

    console.log('OBS', JSON.stringify({
      case: 'B05',
      control: 'bound_scene_restriction_readonly',
      entry: 'ActorStage.open/select/next（绑定场仅核对拒绝）',
      observed: {
        boundSceneKind: boundOpened.scene.kind,
        boundMaxBeats: boundOpened.limits.maxBeats,
        ordinaryMaxBeats: ordinaryOpened.limits.maxBeats,
        selectCode: boundSelect.code,
        nextCode: boundNext.code,
        boundWakes: boundOpened.wake,
        actorRequests: boundRuntime.calls.length,
        ordinaryActorRequests: ordinaryRuntime.calls.length,
      },
      humanOnly: false,
      humanOnlyNote: '拒绝码、上限与零请求由程序观察；本轮只在 ActorStage 守卫层做只读核对，未运行既有绑定只读测试，也未调用真实演员模型。',
    }));
  }
});
