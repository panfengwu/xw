/**
 * 0.2.42b 组合返修 · 内部独立回归（R1–R4 与正向对照）。
 *
 * 只用合成编号、临时工作区、真实写作工具接口与确定性运行时替身；
 * 不调用真实模型、演员、外部服务，也不复制/导入外部验收附件。
 * 覆盖依据：task-6 共享契约、task-8 内部回归清单与《任务-042b-绑定版首拍返修/发给DSH.md》。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actorPrompt } from '../dist/domain/actor-context.js';
import {
  P01, P02, P03,
  assertJsonSafe,
  assertNoMarkers,
  assertNoPause,
  assertNoUndefined,
  bindSingleProject,
  callerFor,
  changedKeys,
  createActorHost,
  createEmptyRoot,
  createFakeActorRuntime,
  entriesA,
  installSpeech,
  packetOf,
  snapshot,
  wrapRuntime,
} from './support/bound-beat-fixture.mjs';

const ROOM = 'ROOM';
const OLD_MARKERS = ['X01', 'Y01', 'Z01', 'X02', '甲版试读正文', '乙版独有开头'];
const EMPTY = { said: [], heard: [] };

/** 通用安全标记：旧材料、正文、请求、路径与底层异常都不得进入绑定场回包/渲染。 */
function leakMarkers(root, extra = []) {
  return [
    ...OLD_MARKERS,
    ...extra,
    '只反应眼前这一拍',
    'finalMessage',
    'requestVerified',
    'promptSha256',
    '.writing',
    root,
    'SyntaxError',
  ];
}

async function openBound(s, scene) {
  return s.c.call('writing_actor_stage', { action: 'open', trialTaskId: s.binding.trialTaskId, scene });
}

async function dispatchBound(c, sceneId, extra = {}) {
  const call = typeof c === 'function' ? c : c.call;
  return call('writing_actor_stage', { action: 'dispatch', sceneId, ...extra });
}

function findRow(result, actor) {
  assert.equal(result.ok, true, JSON.stringify(result));
  const row = result.rows.find(item => item.actor === actor);
  assert.ok(row, `缺少 ${actor} 的结果行：${JSON.stringify(result.rows)}`);
  return row;
}

function passPreflight() {
  return { ok: true, provider: 'fake-spawn', isolation: 'declared-fresh', note: '测试替身，不代表原生已连' };
}

function candidateOutcome(request, text) {
  return {
    status: 'candidate',
    structured: { outcome: 'speak', text },
    evidence: {
      actor: request.actor,
      requestVerified: true,
      finalMessage: request.prompt,
      promptSha256: 'sha256:0000000000000000000000000000000000000000000000000000000000000000',
    },
  };
}

function alteredEntries() {
  return [{
    relation: 'keep',
    utterances: [{
      speaker: P01,
      text: 'ALTERED-新话',
      heard: [{ holder: P02, fragment: 'ALTERED-新话', channel: 'heard', recognizedFrom: P01 }],
      heardState: 'complete',
    }],
  }];
}

/** 供 R3 使用的绑定旧说听：P01 说三句；P02 有带名听闻与匿名整句/半听。 */
function reachEntries() {
  return [{
    relation: 'keep',
    utterances: [
      {
        speaker: P01, text: 'X01',
        heard: [{ holder: P02, fragment: 'X01', channel: 'heard', recognizedFrom: P01 }],
        heardState: 'complete',
      },
      {
        speaker: P01, text: '旧话整句回放',
        heard: [{ holder: P02, fragment: '旧话整句回放', channel: 'heard' }],
        heardState: 'complete',
      },
      {
        speaker: P01, text: '前半半句残片长后半',
        heard: [{ holder: P02, fragment: '半句残片长', channel: 'half_heard' }],
        heardState: 'partial',
      },
    ],
  }];
}

/** reachEntries 下 P02 的 priorScene（旧匿名 heard 不得被补名，半听不升级）。 */
const REACH_PRIOR_P02 = {
  said: [],
  heard: [
    { channel: 'heard', fragment: 'X01', recognizedFrom: P01, times: 1 },
    { channel: 'heard', fragment: '旧话整句回放', times: 1 },
    { channel: 'half_heard', fragment: '半句残片长', times: 1 },
  ],
};

/**
 * 在宿主 fs.readText 上装闸门：当源 work 的第 2 次读取（健康 dispatch 的
 * 最后发前复核）开始时执行 onSecond，再放行读取，从而把撤场/dispose 精确插进该异步窗口。
 */
function installSourceReadGate(s, { onSecond }) {
  const fsService = s.host.services.get('fs');
  assert.ok(fsService && typeof fsService.readText === 'function', '缺少宿主 fs 服务');
  const original = fsService.readText.bind(fsService);
  const suffix = `/${s.version.continuationId}.json`;
  const state = { count: 0, triggered: false };
  fsService.readText = async (target, signal) => {
    const key = String(target?.targetKey ?? target?.displayPath ?? '').replaceAll('\\', '/');
    if (key.endsWith(suffix)) {
      state.count += 1;
      if (state.count === 2 && !state.triggered) {
        state.triggered = true;
        await onSecond(key);
      }
    }
    return original(target, signal);
  };
  return { state, restore: () => { fsService.readText = original; } };
}

/** 绑定场公开场号：不得沿用普通场 stage-N 局部递增号，也不得夹带绑定/路径/版本等业务标识。 */
function assertTrialSceneId(id, { binding, root, label }) {
  assert.equal(typeof id, 'string', `${label}: 场号必须是字符串`);
  assert.equal(id.length > 0 && id.length <= 120, true, `${label}: 场号长度应合法`);
  assert.equal(/^stage-\d+$/u.test(id), false, `${label}: 绑定场不得沿用 stage-N 局部递增号`);
  const forbidden = [
    binding.trialTaskId,
    binding.source.sourceContinuationId,
    binding.source.versionId,
    binding.source.previewId,
    binding.source.draftId,
    binding.source.reviewId,
    binding.textSha256,
    root,
    '.writing',
    'stage-trial-bind',
  ];
  for (const value of forbidden) {
    if (typeof value === 'string' && value.length > 0) {
      assert.equal(id.includes(value), false, `${label}: 场号不得携带业务或路径标识（${value}）`);
    }
  }
  assertJsonSafe(id, `${label}: 场号`);
}

function assertLockedAgain(result, label) {
  assert.equal(result.ok, false, `${label}: 应拒绝：${JSON.stringify(result)}`);
  assert.equal(
    result.code === 'stage_beat_open' || /lock|closed/u.test(result.code ?? ''),
    true,
    `${label}: 应返回 beat_open/锁定类拒绝：${JSON.stringify(result)}`,
  );
  assert.equal(result.requestsSent, false, `${label}: 再次拒绝不得声称已发请求`);
  assert.equal(Object.hasOwn(result, 'evidence'), false, `${label}: 不得回传证据`);
}

/* ------------------------------------------------------------------ */
/* R1 · 最后发前复核交错（R1a/R1b）与反向语义（P06/P07）               */
/* ------------------------------------------------------------------ */

test('[R1a] 绑定 dispatch 最后发前复核读取源期间撤场：runtime.run 0 次、requestsSent:false、失败安全', async t => {
  const s = await bindSingleProject(t, {
    entries: entriesA(),
    responses: { [P01]: { outcome: 'speak', text: '不应发出的候选' } },
  });
  const { fixture, host, c, runtime } = s;
  const asksBefore = host.asks.length;
  const before = await snapshot(fixture.root);
  const opened = await openBound(s, { location: ROOM, participants: [{ holder: P01, feedback: 'now' }] });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const sceneId = opened.scene.sceneId;

  let withdrawResult;
  const gate = installSourceReadGate(s, {
    onSecond: async () => {
      withdrawResult = await c.call('writing_actor_stage', { action: 'withdraw', sceneId });
    },
  });
  let result;
  try {
    result = await dispatchBound(c, sceneId);
  } finally {
    gate.restore();
  }

  assert.equal(gate.state.triggered, true, '夹具必须在最后发前复核读取源时插入撤场');
  assert.equal(gate.state.count >= 2, true, '应至少读到第二次源 work（发前复核）');
  assert.equal(withdrawResult?.ok, true, `交错撤场应成功：${JSON.stringify(withdrawResult)}`);
  assert.equal(runtime.calls.length, 0, '最后复核期间撤场后不得进入 runtime.run');
  assert.equal(result.ok, false, `应安全失败：${JSON.stringify(result)}`);
  assert.equal(result.code, 'stage_scene_withdrawn');
  assert.equal(result.requestsSent, false, '未发出请求必须 requestsSent:false');
  assert.equal(Object.hasOwn(result, 'evidence'), false);
  assert.equal(Object.hasOwn(result, 'reason'), false);

  const markers = leakMarkers(fixture.root, ['不应发出的候选']);
  assertNoMarkers(result, markers, 'R1a 返回值');
  const render = c.render('writing_actor_stage', result);
  assert.ok(render.includes('stage_scene_withdrawn'));
  assert.ok(render.includes('未发出'), '发前失效渲染须标明本次未发出请求');
  assertNoMarkers(render, markers, 'R1a 渲染');
  assertNoPause(render, 'R1a 渲染');
  assertNoUndefined(render, 'R1a 渲染');

  // 原场已撤：再次 dispatch 仍拒绝、不再请求；evidence 仍固定拒绝。
  const again = await dispatchBound(c, sceneId);
  assert.equal(again.ok, false, JSON.stringify(again));
  assert.equal(again.code, 'stage_scene_withdrawn');
  assert.equal(again.requestsSent, false);
  const evidence = await c.call('writing_actor_stage', { action: 'evidence', sceneId });
  assert.equal(evidence.ok, false, JSON.stringify(evidence));
  assert.equal(evidence.code, 'stage_trial_evidence_unavailable');
  assert.equal(runtime.calls.length, 0, '撤场交错后的再次拒绝不得重新请求');
  assert.equal(host.asks.length, asksBefore);
  assert.deepEqual(await snapshot(fixture.root), before, '撤场交错不得写任何作品文件');
});

test('[R1b] 绑定 dispatch 最后发前复核读取源期间 dispose：runtime.run 0 次、requestsSent:false、失败安全', async t => {
  const s = await bindSingleProject(t, {
    entries: entriesA(),
    responses: { [P01]: { outcome: 'speak', text: '不应发出的候选' } },
  });
  const { fixture, c, runtime } = s;
  const before = await snapshot(fixture.root);
  const opened = await openBound(s, { location: ROOM, participants: [{ holder: P01, feedback: 'now' }] });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const sceneId = opened.scene.sceneId;

  let disposed = false;
  const gate = installSourceReadGate(s, {
    onSecond: async () => {
      s.actor.dispose();
      disposed = true;
    },
  });
  let result;
  try {
    result = await dispatchBound(c, sceneId);
  } finally {
    gate.restore();
  }

  assert.equal(disposed, true);
  assert.equal(gate.state.triggered, true, '夹具必须在最后发前复核读取源时插入 dispose');
  assert.equal(runtime.calls.length, 0, '最后复核期间 dispose 后不得进入 runtime.run');
  assert.equal(result.ok, false, `应安全失败：${JSON.stringify(result)}`);
  assert.equal(result.code, 'stage_scene_withdrawn');
  assert.equal(result.requestsSent, false, '未发出请求必须 requestsSent:false');
  assert.equal(Object.hasOwn(result, 'evidence'), false);

  const markers = leakMarkers(fixture.root, ['不应发出的候选']);
  assertNoMarkers(result, markers, 'R1b 返回值');
  const render = c.render('writing_actor_stage', result);
  assert.ok(render.includes('stage_scene_withdrawn'));
  assert.ok(render.includes('未发出'), '发前失效渲染须标明本次未发出请求');
  assertNoMarkers(render, markers, 'R1b 渲染');
  assertNoPause(render, 'R1b 渲染');
  assertNoUndefined(render, 'R1b 渲染');

  // dispose 清表后旧场号不可复活；再次调用只得到未知/已撤拒绝，零请求。
  const again = await dispatchBound(c, sceneId);
  assert.equal(again.ok, false, JSON.stringify(again));
  assert.equal(['stage_scene_unknown', 'stage_scene_withdrawn'].includes(again.code), true, JSON.stringify(again));
  assert.notEqual(again.requestsSent, true);
  assert.equal(runtime.calls.length, 0, 'dispose 后旧场号不得重新触发运行端');
  assert.deepEqual(await snapshot(fixture.root), before, 'dispose 交错不得写任何作品文件');
});

test('[R1-P06] 已进入 runtime 后撤场：迟到回包丢弃、requestsSent:true、calls 1、不重发', async t => {
  const started = Promise.withResolvers();
  const runtime = wrapRuntime(createFakeActorRuntime({
    responses: { [P01]: { outcome: 'speak', text: '迟到候选·不应交付' } },
    delay: 100,
  }), { onStart: () => started.resolve() });
  const s = await bindSingleProject(t, { entries: entriesA(), runtime });
  const { fixture, host, c, runtime: rt } = s;
  const asksBefore = host.asks.length;
  const before = await snapshot(fixture.root);
  const opened = await openBound(s, { location: ROOM, participants: [{ holder: P01, feedback: 'now' }] });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const sceneId = opened.scene.sceneId;

  const pending = dispatchBound(c, sceneId);
  await started.promise;
  assert.equal(rt.calls.length, 1, '撤场前请求必须已进入运行端');
  assert.equal(rt.calls[0].actor, P01);

  const withdrawn = await c.call('writing_actor_stage', { action: 'withdraw', sceneId });
  assert.equal(withdrawn.ok, true, JSON.stringify(withdrawn));
  const late = await pending;

  assert.equal(late.ok, false, `迟到回执不得采用：${JSON.stringify(late)}`);
  assert.equal(late.code, 'stage_late_receipt');
  assert.equal(late.requestsSent, true, '已进入运行端后撤场必须标明 requestsSent:true');
  assert.equal(Object.hasOwn(late, 'evidence'), false);
  assert.equal(Object.hasOwn(late, 'reason'), false);
  assert.equal(rt.calls.length, 1, '已发请求不得被重复调用');
  assert.equal(JSON.stringify(late).includes('"silent"'), false, '迟到不得当成沉默');

  const markers = leakMarkers(fixture.root, ['迟到候选·不应交付']);
  assertNoMarkers(late, markers, 'P06 迟到回执');
  const lateRender = c.render('writing_actor_stage', late);
  assert.ok(lateRender.includes('stage_late_receipt'));
  assert.ok(lateRender.includes('已经发出'), '已发后失效渲染不得冒称未发出');
  assertNoMarkers(lateRender, markers, 'P06 迟到渲染');
  assertNoPause(lateRender, 'P06 迟到渲染');
  assertNoUndefined(lateRender, 'P06 迟到渲染');

  // 撤场后再次 dispatch：已撤拒绝且不重发；evidence 仍拒绝。
  const again = await dispatchBound(c, sceneId);
  assert.equal(again.ok, false, JSON.stringify(again));
  assert.equal(again.code, 'stage_scene_withdrawn');
  assert.equal(again.requestsSent, false);
  const evidence = await c.call('writing_actor_stage', { action: 'evidence', sceneId });
  assert.equal(evidence.ok, false, JSON.stringify(evidence));
  assert.equal(evidence.code, 'stage_trial_evidence_unavailable');
  assert.equal(rt.calls.length, 1, '撤场后拒绝不得重新请求');
  assert.equal(host.asks.length, asksBefore);
  assert.deepEqual(await snapshot(fixture.root), before, '迟到/撤场/拒绝不得写文件');
});

test('[R1-P07] 回包后材料变更：丢弃候选、requestsSent:true、已调用 1 次、不重发', async t => {
  let target;
  const runtime = wrapRuntime(createFakeActorRuntime({
    responses: { [P01]: { outcome: 'speak', text: '漂移前候选·不应交付' } },
  }), {
    afterRun: async outcome => {
      // 回包已产生、落回包前复核之前：两侧自洽改掉整版说听，触发 recheck 失效。
      await installSpeech(target.workPath, alteredEntries(), { recordPreviewId: target.previewId });
      return outcome;
    },
  });
  const s = await bindSingleProject(t, { entries: entriesA(), runtime });
  target = { workPath: s.workPath, previewId: s.version.previewIds[0] };
  const { fixture, host, c, runtime: rt } = s;
  const asksBefore = host.asks.length;
  const before = await snapshot(fixture.root);
  const opened = await openBound(s, { location: ROOM, participants: [{ holder: P01, feedback: 'now' }] });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const sceneId = opened.scene.sceneId;

  const result = await dispatchBound(c, sceneId);
  assert.equal(result.ok, false, `回包后材料变更必须丢弃候选：${JSON.stringify(result)}`);
  assert.equal(result.code, 'stage_trial_bind_stale');
  assert.equal(result.requestsSent, true, '已进入运行端后失效必须 requestsSent:true');
  assert.equal(Object.hasOwn(result, 'evidence'), false);
  assert.equal(Object.hasOwn(result, 'reason'), false);
  assert.equal(rt.calls.length, 1, '运行端确实只被调用一次，不能冒称从未发出');
  assert.equal(rt.calls[0].actor, P01);
  assert.equal(JSON.stringify(result).includes('"silent"'), false, '回包后失效不得当成沉默');

  const markers = leakMarkers(fixture.root, ['漂移前候选·不应交付', 'ALTERED-新话']);
  assertNoMarkers(result, markers, 'P07 返回值');
  const render = c.render('writing_actor_stage', result);
  assert.ok(render.includes('stage_trial_bind_stale'));
  assert.ok(render.includes('已经发出'), '已发后失效渲染不得冒称未发出');
  assertNoMarkers(render, markers, 'P07 渲染');
  assertNoPause(render, 'P07 渲染');
  assertNoUndefined(render, 'P07 渲染');

  // 仅夹具的漂移改动了源 work；dispatch 自身不写文件。
  const after = await snapshot(fixture.root);
  const diff = changedKeys(before, after);
  assert.equal(diff.length, 1, `dispatch 自身不得写文件，仅漂移改动源 work：${diff.join(',')}`);
  assert.ok(diff[0].endsWith(`${s.version.continuationId}.json`), `改动应仅为源 work：${diff[0]}`);

  // 不重发：再次 dispatch 被拒，运行端调用数保持 1。
  const again = await dispatchBound(c, sceneId);
  assert.equal(again.ok, false, JSON.stringify(again));
  assert.equal(again.code, 'stage_scene_withdrawn');
  assert.equal(again.requestsSent, false);
  assert.equal(rt.calls.length, 1, '再次 dispatch 不得重新请求运行时');
  assert.equal(host.asks.length, asksBefore);
  assert.deepEqual(await snapshot(fixture.root), after, '再次拒绝不得写文件');
});

/* ------------------------------------------------------------------ */
/* R2 · 运行端异常、锁定与 P05/P11 正例                                */
/* ------------------------------------------------------------------ */

/**
 * 两名 now 角色：P01 的运行端抛错（同步 throw 或异步 reject），P02 延迟 30ms 后正常回包。
 * 30ms 只用于让“同伴在途”的时序可复现，不作为通过条件；断言只看调用数/行状态/请求语义。
 */
async function assertRuntimeThrowCase(t, { mode, raw, label }) {
  const runtime = {
    calls: [],
    async preflight() { return passPreflight(); },
    run(request) {
      runtime.calls.push(request);
      const index = runtime.calls.length;
      // 正常修复下不会出现第 3、4 次调用；若回归重发，则立即返回，避免测试悬挂并把调用数暴露出来。
      if (index > 2) return Promise.resolve(candidateOutcome(request, '意外的重复调用'));
      if (request.actor === P01) {
        if (mode === 'sync') throw new Error(raw);
        return Promise.reject(new Error(raw));
      }
      return new Promise(resolve => {
        setTimeout(() => resolve(candidateOutcome(request, '同伴候选·乙')), 30);
      });
    },
  };
  const s = await bindSingleProject(t, { entries: entriesA(), runtime });
  const { fixture, host, c } = s;
  const asksBefore = host.asks.length;
  const before = await snapshot(fixture.root);
  const opened = await openBound(s, {
    location: ROOM,
    participants: [{ holder: P01, feedback: 'now' }, { holder: P02, feedback: 'now' }],
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const sceneId = opened.scene.sceneId;

  const first = await dispatchBound(c, sceneId);
  assert.equal(first.ok, true, `${label}: 一人抛错仍应按行返回：${JSON.stringify(first)}`);
  assert.equal(first.beat, 1);
  assert.equal(first.requestsSent, true);
  assert.equal(Object.hasOwn(first, 'evidence'), false);
  assert.equal(runtime.calls.length, 2, `${label}: 两名 now 各进入运行端一次`);
  assert.deepEqual(runtime.calls.map(call => call.actor).sort(), [P01, P02].sort());

  const failed = findRow(first, P01);
  assert.equal(failed.status, 'failed', `${label}: 运行端异常必须是 failed，不得 silent/candidate`);
  assert.equal(failed.code, 'actor_failed');
  assert.equal(Object.hasOwn(failed, 'candidate'), false, `${label}: 失败不得交候选`);
  assert.equal(typeof failed.message, 'string');
  assert.equal(failed.message.length > 0 && failed.message.length <= 120, true, `${label}: 失败消息应是安全短句`);
  assertNoMarkers(failed.message, ['RAW-', '/secret/', 'X01', '甲版试读正文', '只反应眼前这一拍', '.writing'], `${label} 失败行消息`);

  const companion = findRow(first, P02);
  assert.equal(companion.status, 'candidate', `${label}: 同伴仍应完成`);
  assert.equal(companion.candidate.text, '同伴候选·乙');
  assert.equal(companion.candidate.candidateId, `${sceneId}:b1:${P02}`);
  assert.equal(first.rows.some(row => row.status === 'silent'), false, `${label}: 异常不得冒充沉默`);
  assert.equal(JSON.stringify(first).includes('"silent"'), false, `${label}: 异常结果不得含 silent`);
  assert.equal(first.rows.some(row => row.status === 'candidate' && row.actor === P01), false);

  const markers = leakMarkers(fixture.root, ['RAW-SYNC-EXC', 'RAW-ASYNC-EXC', '/secret/sync/path', '/secret/async/path']);
  assertNoMarkers(first, markers, `${label} dispatch`);
  assertJsonSafe(first, `${label} dispatch`);
  const render = c.render('writing_actor_stage', first);
  assert.ok(render.includes('同伴候选·乙'), `${label}: 渲染应保留同伴候选`);
  assert.ok(render.includes('actor_failed') || render.includes('失败'), `${label}: 渲染应显示失败状态`);
  assert.equal(render.includes('主动沉默'), false, `${label}: 失败不得渲染成主动沉默`);
  assertNoMarkers(render, markers, `${label} 渲染`);
  assertNoPause(render, `${label} 渲染`);
  assertNoUndefined(render, `${label} 渲染`);

  // 首次 dispatch 后再次 dispatch 必须拒绝，runtime.run 不增。
  const again = await dispatchBound(c, sceneId);
  assertLockedAgain(again, `${label} 再次 dispatch`);
  assert.equal(again.code, 'stage_beat_open');
  const againRender = c.render('writing_actor_stage', again);
  assertNoPause(againRender, `${label} 再次拒绝渲染`);
  assertNoUndefined(againRender, `${label} 再次拒绝渲染`);
  assert.equal(runtime.calls.length, 2, `${label}: 再次 dispatch 不得再进入运行端`);
  assert.equal(host.asks.length, asksBefore);
  assert.deepEqual(await snapshot(fixture.root), before, `${label}: 异常处理与锁定不得写文件`);
}

test('[R2a] 运行端同步 throw：失败行安全、同伴完成、requestsSent:true、再次 dispatch 拒绝且不增调用', async t => {
  await assertRuntimeThrowCase(t, {
    mode: 'sync',
    raw: 'RAW-SYNC-EXC /secret/sync/path X01 甲版试读正文 只反应眼前这一拍',
    label: 'R2a',
  });
});

test('[R2b] 运行端异步 reject：失败行安全、同伴完成、requestsSent:true、再次 dispatch 拒绝且不增调用', async t => {
  await assertRuntimeThrowCase(t, {
    mode: 'async',
    raw: 'RAW-ASYNC-EXC /secret/async/path X01 甲版试读正文 只反应眼前这一拍',
    label: 'R2b',
  });
});

test('[R2c] 一人异步 reject 而同伴在途：重复 dispatch 保持忙碌、总调用不增（不产生四次）', async t => {
  const raw = 'RAW-BUSY-REJECT /secret/busy/path X01 甲版试读正文 只反应眼前这一拍';
  const calls = [];
  const bothStarted = Promise.withResolvers();
  const p01Rejected = Promise.withResolvers();
  let releaseP01Error;
  let releaseP02;
  const runtime = {
    calls,
    async preflight() { return passPreflight(); },
    run(request) {
      calls.push(request);
      // 正常修复下不会出现第 3、4 次调用；若回归重发则立即返回，避免测试悬挂。
      if (calls.length > 2) return Promise.resolve(candidateOutcome(request, '不应发生的重复调用'));
      if (calls.length === 2) bothStarted.resolve();
      if (request.actor === P01) {
        return new Promise((_, reject) => {
          releaseP01Error = () => { p01Rejected.resolve(); reject(new Error(raw)); };
        });
      }
      return new Promise(resolve => {
        releaseP02 = () => resolve(candidateOutcome(request, '在途同伴候选'));
      });
    },
  };
  const s = await bindSingleProject(t, { entries: entriesA(), runtime });
  const { fixture, host, c } = s;
  const asksBefore = host.asks.length;
  const before = await snapshot(fixture.root);
  const opened = await openBound(s, {
    location: ROOM,
    participants: [{ holder: P01, feedback: 'now' }, { holder: P02, feedback: 'now' }],
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const sceneId = opened.scene.sceneId;

  const pending = dispatchBound(c, sceneId);
  await bothStarted.promise;
  assert.equal(calls.length, 2, '两名 now 均已进入运行端');
  assert.equal(typeof releaseP01Error, 'function');
  assert.equal(typeof releaseP02, 'function');

  // 让 P01 异步拒绝，但 P02 仍在途；此时重复 dispatch 不得释放忙碌，更不得再发请求。
  releaseP01Error();
  await p01Rejected.promise;
  await new Promise(resolve => setImmediate(resolve));
  const during = await dispatchBound(c, sceneId);
  assert.equal(during.ok, false, `一人抛错但同伴在途时重复 dispatch 应拒绝：${JSON.stringify(during)}`);
  assert.equal(during.code, 'stage_dispatch_busy', '忙碌必须保持到全部在途项收尾');
  assert.equal(during.requestsSent, false);
  assert.equal(calls.length, 2, '在途重试不得再发请求（否则总调用会变成四次）');
  const duringRender = c.render('writing_actor_stage', during);
  assert.ok(duringRender.includes('stage_dispatch_busy'));
  assertNoPause(duringRender, 'R2c 忙碌渲染');
  assertNoUndefined(duringRender, 'R2c 忙碌渲染');

  // 放行 P02：首个 dispatch 在同伴收尾后按正常行返回，P01 失败、P02 候选。
  releaseP02();
  const first = await pending;
  assert.equal(first.ok, true, `同伴在途收尾后应按行返回：${JSON.stringify(first)}`);
  assert.equal(first.requestsSent, true);
  assert.equal(calls.length, 2);
  const failed = findRow(first, P01);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.code, 'actor_failed');
  assert.equal(Object.hasOwn(failed, 'candidate'), false);
  const companion = findRow(first, P02);
  assert.equal(companion.status, 'candidate');
  assert.equal(companion.candidate.text, '在途同伴候选');
  assert.equal(companion.candidate.candidateId, `${sceneId}:b1:${P02}`);
  assert.equal(first.rows.some(row => row.status === 'silent'), false);
  assert.equal(JSON.stringify(first).includes('"silent"'), false);

  const markers = leakMarkers(fixture.root, ['RAW-BUSY-REJECT', '/secret/busy/path', '不应发生的重复调用']);
  assertNoMarkers(first, markers, 'R2c dispatch');
  const render = c.render('writing_actor_stage', first);
  assert.ok(render.includes('在途同伴候选'));
  assert.ok(render.includes('actor_failed') || render.includes('失败'));
  assert.equal(render.includes('主动沉默'), false);
  assertNoMarkers(render, markers, 'R2c 渲染');
  assertNoPause(render, 'R2c 渲染');
  assertNoUndefined(render, 'R2c 渲染');

  // 收尾后再次 dispatch：beat_open/locked 拒绝，总调用仍为 2。
  const after = await dispatchBound(c, sceneId);
  assertLockedAgain(after, 'R2c 收尾后再次 dispatch');
  assert.equal(after.code, 'stage_beat_open');
  assert.equal(calls.length, 2, '收尾后再次 dispatch 不得再进入运行端');
  assert.equal(host.asks.length, asksBefore);
  assert.deepEqual(await snapshot(fixture.root), before, 'R2c 全过程不得写文件');
});

test('[R2-P05] 发前预检失败不锁拍：零请求、requestsSent:false，修正后重试一次成功并锁定', async t => {
  const raw = 'RAW-PREFLIGHT /secret/preflight/path X01 甲版试读正文 只反应眼前这一拍';
  const calls = [];
  let preflightCalls = 0;
  const runtime = {
    calls,
    async preflight() {
      preflightCalls += 1;
      if (preflightCalls === 1) {
        return { ok: false, code: 'actor_isolation_unavailable', message: raw };
      }
      return passPreflight();
    },
    async run(request) {
      calls.push(request);
      return candidateOutcome(request, '预检重试候选');
    },
  };
  const s = await bindSingleProject(t, { entries: entriesA(), runtime });
  const { fixture, host, c } = s;
  const asksBefore = host.asks.length;
  const before = await snapshot(fixture.root);
  const opened = await openBound(s, { location: ROOM, participants: [{ holder: P01, feedback: 'now' }] });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const sceneId = opened.scene.sceneId;

  // 第一次：预检失败发生在发前，不进入运行端、不写拍、不锁定。
  const first = await dispatchBound(c, sceneId);
  assert.equal(first.ok, false, JSON.stringify(first));
  assert.equal(first.code, 'actor_isolation_unavailable');
  assert.equal(first.requestsSent, false, '预检失败必须 requestsSent:false');
  assert.equal(Object.hasOwn(first, 'evidence'), false);
  assert.equal(calls.length, 0, '预检失败不得进入 runtime.run');
  assert.equal(preflightCalls, 1);

  const markers = leakMarkers(fixture.root, ['RAW-PREFLIGHT', '/secret/preflight/path']);
  assertNoMarkers(first, markers, 'P05 预检失败');
  const firstRender = c.render('writing_actor_stage', first);
  assert.ok(firstRender.includes('actor_isolation_unavailable'));
  assert.ok(firstRender.includes('未发出'), '预检失败渲染须标明未发出请求');
  assertNoMarkers(firstRender, markers, 'P05 预检失败渲染');
  assertNoPause(firstRender, 'P05 预检失败渲染');
  assertNoUndefined(firstRender, 'P05 预检失败渲染');

  // 修正后重试：只请求一次并锁定。
  const second = await dispatchBound(c, sceneId);
  assert.equal(second.ok, true, `预检恢复后应可重试：${JSON.stringify(second)}`);
  assert.equal(second.beat, 1);
  assert.equal(second.requestsSent, true);
  assert.equal(calls.length, 1, '重试只请求一次');
  assert.equal(calls[0].actor, P01);
  assert.equal(preflightCalls, 2);
  const row = findRow(second, P01);
  assert.equal(row.status, 'candidate');
  assert.equal(row.candidate.text, '预检重试候选');
  assert.equal(row.candidate.candidateId, `${sceneId}:b1:${P01}`);

  // 成功后锁定，不再重发。
  const third = await dispatchBound(c, sceneId);
  assertLockedAgain(third, 'P05 成功后再次 dispatch');
  assert.equal(third.code, 'stage_beat_open');
  assert.equal(calls.length, 1, '锁定后不得再请求');
  assert.equal(preflightCalls, 2, '锁定后不应再走预检');
  assert.equal(host.asks.length, asksBefore);
  assert.deepEqual(await snapshot(fixture.root), before, 'P05 预检失败/重试/锁定不得写文件');
});

test('[R2-P11] 全缺料不假沉默：零调用、requestsSent:false；沿用 042 第二次 dispatch 被 beat_open 拒绝', async t => {
  // P11 口径（主控确认 A）：单条重复听者使全部 now 者缺料，无实际 run → 不触发 R2 启动锁；
  // 首次仍按 042 语义返回 missing_material 行，beat 收束，第二次 dispatch 被 stage_beat_open 拒绝。
  // 只有 P05 那种发前预检失败（不写 beat）才允许修正后重试成功。
  const duplicated = () => [{
    relation: 'keep',
    utterances: [{
      speaker: P01,
      text: 'DUP-公开句',
      heard: [
        { holder: P02, fragment: 'DUP-公开句', channel: 'heard', recognizedFrom: P01 },
        { holder: P02, fragment: 'DUP-公开句', channel: 'heard', recognizedFrom: P01 },
      ],
      heardState: 'complete',
    }],
  }];
  const s = await bindSingleProject(t, { entries: duplicated(), responses: {} });
  const { fixture, host, c, runtime } = s;
  const asksBefore = host.asks.length;
  const before = await snapshot(fixture.root);
  const opened = await openBound(s, { location: ROOM, participants: [{ holder: P02, feedback: 'now' }] });
  assert.equal(opened.ok, true, `仅缺料不得让 open 失败：${JSON.stringify(opened)}`);
  const sceneId = opened.scene.sceneId;

  const first = await dispatchBound(c, sceneId);
  assert.equal(first.ok, true, `全缺料仍按行返回：${JSON.stringify(first)}`);
  assert.equal(first.beat, 1);
  assert.equal(first.requestsSent, false, '无实际 run 必须 requestsSent:false');
  assert.equal(Object.hasOwn(first, 'evidence'), false);
  assert.equal(runtime.calls.length, 0, '全部不可派时不得调用运行端');

  const row = findRow(first, P02);
  assert.equal(row.status, 'missing_material');
  assert.equal(row.code, 'stage_material_missing');
  assert.equal(row.materialCode, 'stage_trial_actor_speech_conflict', '重复听者缺料应保留安全 materialCode');
  assert.equal(Object.hasOwn(row, 'candidate'), false, '缺料不得交候选');
  assert.equal(typeof row.message, 'string');
  assertNoMarkers(row.message, ['DUP-公开句', '.writing', fixture.root, 'SyntaxError'], 'P11 缺料行');
  assert.equal(first.rows.some(item => item.status === 'silent'), false, '缺料不得冒充沉默');
  assert.equal(JSON.stringify(first).includes('"silent"'), false, '全缺料返回值不得含 silent');

  const markers = leakMarkers(fixture.root, ['DUP-公开句']);
  assertNoMarkers(first, markers, 'P11 dispatch');
  const render = c.render('writing_actor_stage', first);
  assert.ok(render.includes('missing_material') || render.includes('缺料'), '渲染应显示缺料状态');
  assert.equal(render.includes('主动沉默'), false, '全缺料不得渲染成主动沉默');
  assertNoMarkers(render, markers, 'P11 渲染');
  assertNoPause(render, 'P11 渲染');
  assertNoUndefined(render, 'P11 渲染');

  const second = await dispatchBound(c, sceneId);
  assert.equal(second.ok, false, JSON.stringify(second));
  assert.equal(second.code, 'stage_beat_open', '沿用 042：全缺料收束后第二次 dispatch 被拒绝');
  assert.equal(second.requestsSent, false);
  assert.equal(runtime.calls.length, 0, '第二次 dispatch 仍不得调用运行端');
  assert.equal(host.asks.length, asksBefore);
  assert.deepEqual(await snapshot(fixture.root), before, 'P11 全缺料与再次拒绝不得写文件');
});

/* ------------------------------------------------------------------ */
/* R3 · 绑定场开场认源与有向 reach                                     */
/* ------------------------------------------------------------------ */

test('[R3a] 绑定 reach 负例：heard none/仅反向/partial、saw sight=false/visibleTo 与带名 reheard 均在 open 拒绝、零请求、错误安全', async t => {
  const s = await bindSingleProject(t, {
    entries: reachEntries(),
    responses: { [P02]: { outcome: 'speak', text: 'R3 候选' } },
  });
  const { fixture, host, c, runtime } = s;
  const asksBefore = host.asks.length;
  const before = await snapshot(fixture.root);
  const participants = [
    { holder: P01, feedback: 'none' },
    { holder: P02, feedback: 'now' },
    { holder: P03, feedback: 'none' },
  ];
  const newHeard = { holder: P02, channel: 'heard', fragment: 'NOW-03', basis: 'P03 当面问', recognizedFrom: P03 };
  const newSaw = { holder: P02, channel: 'saw', fragment: '抬手', basis: 'P03 抬手', recognizedFrom: P03 };
  const namedReheard = {
    holder: P02, channel: 'heard', fragment: 'X01', basis: '本场又听见', recognizedFrom: P01, reheard: true,
  };
  const cases = [
    {
      label: 'heard：P03→P02 hearing=none',
      reach: [{ from: P03, to: P02, sight: true, hearing: 'none' }],
      perception: newHeard,
    },
    {
      label: 'heard：P03→P02 hearing=partial',
      reach: [{ from: P03, to: P02, sight: false, hearing: 'partial' }],
      perception: newHeard,
    },
    {
      label: 'heard：只有反向 P02→P03 clear',
      reach: [{ from: P02, to: P03, sight: true, hearing: 'clear' }],
      perception: newHeard,
    },
    {
      label: 'saw：P03→P02 sight=false',
      reach: [{ from: P03, to: P02, sight: false, hearing: 'clear' }],
      perception: newSaw,
    },
    {
      label: 'saw：reach sight=true 但 visibleTo 遮住来源',
      participants: [
        { holder: P01, feedback: 'none' },
        { holder: P02, feedback: 'now' },
        { holder: P03, feedback: 'none', visibleTo: [] },
      ],
      reach: [{ from: P03, to: P02, sight: true, hearing: 'clear' }],
      perception: newSaw,
    },
    {
      label: '带名 reheard：P01→P02 hearing=none',
      reach: [{ from: P01, to: P02, sight: false, hearing: 'none' }],
      perception: namedReheard,
    },
    {
      label: '带名 reheard：P01→P02 方向缺失（只有反向）',
      reach: [{ from: P02, to: P01, sight: true, hearing: 'clear' }],
      perception: namedReheard,
    },
  ];

  const markers = leakMarkers(fixture.root, ['旧话整句回放', '半句残片长']);
  for (const item of cases) {
    const opened = await openBound(s, {
      location: ROOM,
      participants: item.participants ?? participants,
      reach: item.reach,
      perceptions: [item.perception],
    });
    assert.equal(opened.ok, false, `${item.label}: 应在 open 拒绝：${JSON.stringify(opened)}`);
    assert.equal(opened.code, 'stage_perception_invalid', `${item.label}: ${JSON.stringify(opened)}`);
    for (const key of ['scene', 'wake', 'rows', 'evidence', 'trialBinding', 'reason', 'text']) {
      assert.equal(Object.hasOwn(opened, key), false, `${item.label}: 失败对象不得带 ${key}`);
    }
    assert.equal(typeof opened.message, 'string');
    assert.equal(opened.message.length > 0, true);
    assertNoMarkers(opened, markers, `${item.label} 返回值`);
    assertNoMarkers(opened.message, markers, `${item.label} 安全消息`);
    const render = c.render('writing_actor_stage', opened);
    assert.ok(render.includes('stage_perception_invalid'), `${item.label}: 渲染应包含拒绝码`);
    assertNoMarkers(render, markers, `${item.label} 渲染`);
    assertNoPause(render, `${item.label} 渲染`);
    assertNoUndefined(render, `${item.label} 渲染`);
    assert.equal(runtime.calls.length, 0, `${item.label}: 拒绝发生在 open，零请求`);
  }

  assert.equal(host.asks.length, asksBefore, 'reach 拒绝不得发起选版问答');
  assert.deepEqual(await snapshot(fixture.root), before, 'reach 拒绝不得写任何作品文件');
});

test('[R3b] 绑定 reach 正例：heard clear/saw sight=true 新来源、匿名 heard/half_heard 不补名、无/空 reach 与 P12 无来源重听保持', async t => {
  const s = await bindSingleProject(t, {
    entries: reachEntries(),
    responses: { [P02]: { outcome: 'speak', text: 'R3 候选' } },
  });
  const { fixture, host, c, runtime } = s;
  const asksBefore = host.asks.length;
  const before = await snapshot(fixture.root);
  const participants = [
    { holder: P01, feedback: 'none' },
    { holder: P02, feedback: 'now' },
    { holder: P03, feedback: 'none' },
  ];
  const cases = [
    {
      label: 'heard clear 合法新来源',
      reach: [{ from: P03, to: P02, sight: false, hearing: 'clear' }],
      perceptions: [{ holder: P02, channel: 'heard', fragment: 'NOW-03', basis: 'P03 当面问', recognizedFrom: P03 }],
      present: [],
      perceived: [{ channel: 'heard', fragment: 'NOW-03', recognizedFrom: P03 }],
    },
    {
      label: 'saw sight=true 合法新动作',
      reach: [{ from: P03, to: P02, sight: true, hearing: 'none' }],
      perceptions: [{ holder: P02, channel: 'saw', fragment: '抬手', basis: 'P03 抬手', recognizedFrom: P03 }],
      present: [P03],
      perceived: [{ channel: 'saw', fragment: '抬手', recognizedFrom: P03 }],
    },
    {
      label: '带名 reheard + clear 放行（由 reach 而不是 reheard 决定）',
      reach: [{ from: P01, to: P02, sight: false, hearing: 'clear' }],
      perceptions: [{ holder: P02, channel: 'heard', fragment: 'X01', basis: '本场又听见', recognizedFrom: P01, reheard: true }],
      present: [],
      perceived: [{ channel: 'heard', fragment: 'X01', recognizedFrom: P01 }],
    },
    {
      label: '匿名 heard/half_heard 不补名；P12 无明确来源重听在有 reach 时仍放行',
      reach: [
        { from: P03, to: P02, sight: false, hearing: 'none' },
        { from: P01, to: P02, sight: false, hearing: 'none' },
      ],
      anonymous: true,
      perceptions: [
        { holder: P02, channel: 'heard', fragment: '无名新话', basis: '只听见声音' },
        { holder: P02, channel: 'half_heard', fragment: '无名半句', basis: '只听见半句' },
        { holder: P02, channel: 'heard', fragment: '旧话整句回放', basis: '本场又听见，来源不明', reheard: true },
      ],
      present: [],
      perceived: [
        { channel: 'heard', fragment: '无名新话' },
        { channel: 'half_heard', fragment: '无名半句' },
        { channel: 'heard', fragment: '旧话整句回放' },
      ],
    },
    {
      label: '缺省 reach 沿用旧行为：带名来源放行',
      perceptions: [{ holder: P02, channel: 'heard', fragment: 'NOW-03', basis: 'P03 当面问', recognizedFrom: P03 }],
      present: [P01, P03],
      perceived: [{ channel: 'heard', fragment: 'NOW-03', recognizedFrom: P03 }],
    },
    {
      label: '空 reach 沿用旧行为：带名来源放行',
      reach: [],
      perceptions: [{ holder: P02, channel: 'heard', fragment: 'NOW-03', basis: 'P03 当面问', recognizedFrom: P03 }],
      present: [P01, P03],
      perceived: [{ channel: 'heard', fragment: 'NOW-03', recognizedFrom: P03 }],
    },
    {
      label: 'P12 无明确来源重听（无 reach）保持放行且不补名',
      anonymous: true,
      perceptions: [{ holder: P02, channel: 'heard', fragment: '旧话整句回放', basis: '本场又听见，来源不明', reheard: true }],
      present: [P01, P03],
      perceived: [{ channel: 'heard', fragment: '旧话整句回放' }],
    },
  ];

  let expectedCalls = 0;
  const renderMarkers = leakMarkers(fixture.root, ['旧话整句回放', '半句残片长', '无名新话', '无名半句', 'NOW-03', '抬手']);
  for (const item of cases) {
    const opened = await openBound(s, {
      location: ROOM,
      participants,
      ...(item.reach === undefined ? {} : { reach: item.reach }),
      perceptions: item.perceptions,
    });
    assert.equal(opened.ok, true, `${item.label}: 应放行：${JSON.stringify(opened)}`);
    assert.equal(runtime.calls.length, expectedCalls, `${item.label}: open 不请求演员`);
    const dispatched = await dispatchBound(c, opened.scene.sceneId);
    assert.equal(dispatched.ok, true, `${item.label}: ${JSON.stringify(dispatched)}`);
    expectedCalls += 1;
    assert.equal(runtime.calls.length, expectedCalls, `${item.label}: 只应请求 P02 一次`);
    const request = runtime.calls.at(-1);
    assert.equal(request.actor, P02);
    const packet = packetOf(request);
    assert.equal(request.prompt, actorPrompt(packet), `${item.label}: 最终请求必须正好是 actorPrompt(packet)`);
    assert.deepEqual(Object.keys(packet).sort(),
      ['actor', 'memories', 'perceived', 'priorScene', 'relationships', 'situation', 'version'].sort(),
      `${item.label}: 绑定首拍材料包字段`);
    assert.equal(Object.hasOwn(packet, 'ownOutward'), false);
    assert.equal(Object.hasOwn(packet, 'priorHeard'), false);
    assert.equal(Object.hasOwn(packet, 'priorSaid'), false);
    assert.equal(packet.version, 1);
    assert.equal(packet.actor, P02);
    assert.equal(packet.situation.location, ROOM);
    assert.deepEqual(packet.situation.present, item.present, `${item.label}: present 按眼下 reach/visibleTo`);
    assert.deepEqual(packet.perceived, item.perceived, `${item.label}: 当前感知`);
    assert.deepEqual(packet.priorScene, REACH_PRIOR_P02, `${item.label}: 旧匿名 heard 不补名、半听不升级`);
    assert.deepEqual(packet.memories, []);
    assert.deepEqual(packet.relationships, []);
    const text = JSON.stringify(packet);
    assert.equal(text.includes('X02'), false, `${item.label}: 不得收到未说出的 X02`);
    assert.equal(text.includes('甲版试读正文'), false, `${item.label}: 不得收到整段正文`);
    assert.equal(text.includes('reach'), false, `${item.label}: reach 表不发给演员`);
    assert.equal(text.includes('reheard'), false, `${item.label}: reheard 标记不进材料包`);
    if (item.anonymous === true) {
      assert.equal(JSON.stringify(item.perceived).includes('recognizedFrom'), false, `${item.label}: 匿名不得被补名`);
    }
    assert.equal(Object.hasOwn(dispatched, 'evidence'), false);
    assertNoMarkers(dispatched, renderMarkers, `${item.label} dispatch`);
    const render = c.render('writing_actor_stage', dispatched);
    assertNoMarkers(render, renderMarkers, `${item.label} 渲染`);
    assertNoPause(render, `${item.label} 渲染`);
    assertNoUndefined(render, `${item.label} 渲染`);
  }

  assert.equal(host.asks.length, asksBefore, 'reach 放行不得发起选版问答');
  assert.deepEqual(await snapshot(fixture.root), before, 'reach 放行不得写任何作品文件');
});

test('[R3c] 旧非绑定 stage opening 前情 recognizedFrom 不按眼下 reach 倒推', async t => {
  const root = await createEmptyRoot(t, 'bound-beat-b-old-opening-');
  const runtime = createFakeActorRuntime({
    responses: { [P02]: { outcome: 'speak', text: '旧前情候选' } },
  });
  const actorHost = createActorHost(t, root, { mode: 'stage', runtime });
  const c = callerFor(actorHost.host, root);
  const opened = await c.call('writing_actor_stage', {
    action: 'open',
    opening: true,
    scene: {
      location: ROOM,
      participants: [
        { holder: P01, feedback: 'none' },
        { holder: P02, feedback: 'now' },
      ],
      // 眼下 reach 说 P01 对 P02 既看不见也听不见，但 perceptions 是上一场已经发生的前情。
      reach: [{ from: P01, to: P02, sight: false, hearing: 'none' }],
      perceptions: [{ holder: P02, channel: 'heard', fragment: '旧前情话', basis: '上一场发生', recognizedFrom: P01 }],
    },
  });
  assert.equal(opened.ok, true, `非绑定 stage opening 不得按眼下 reach 倒推旧前情：${JSON.stringify(opened)}`);
  assert.equal(opened.scene.opening, true);
  assert.equal(opened.scene.registered, false);
  for (const key of ['kind', 'trialTaskId', 'trialBinding']) {
    assert.equal(Object.hasOwn(opened.scene, key), false, `普通 stage opening 保持旧形状，不得出现 ${key}`);
  }
  assert.equal(runtime.calls.length, 0, 'open 不派人');

  const dispatched = await dispatchBound(c, opened.scene.sceneId);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  assert.equal(runtime.calls.length, 1);
  const request = runtime.calls[0];
  assert.equal(request.actor, P02);
  const packet = packetOf(request);
  assert.equal(request.prompt, actorPrompt(packet));
  assert.deepEqual(packet.situation.present, [], '眼下 present 仍按 reach sight 裁剪');
  assert.deepEqual(
    packet.perceived,
    [{ channel: 'heard', fragment: '旧前情话', recognizedFrom: P01 }],
    '已发生的旧前情 recognizedFrom 不得被眼下 reach 倒推改写',
  );
  assert.equal(JSON.stringify(packet).includes('reach'), false, 'reach 表不发演员');
  const render = c.render('writing_actor_stage', dispatched);
  assertNoPause(render, '旧 stage opening 渲染');
  assertNoUndefined(render, '旧 stage opening 渲染');
});

/* ------------------------------------------------------------------ */
/* R4 · 绑定场公开 sceneId 跨作用域唯一                                */
/* ------------------------------------------------------------------ */

test('[R4a] 跨会话绑定场号唯一：旧号在新会话 dispatch/withdraw 被拒，原场与新场仍可用', async t => {
  const s = await bindSingleProject(t, {
    entries: entriesA(),
    responses: { [P01]: { outcome: 'speak', text: '跨会话候选' } },
    callId: 'bind-cross-session',
  });
  const { fixture, host, c, runtime, binding } = s;
  const sessionTwo = callerFor(host, fixture.root, { sessionId: 'writer-session-two', callId: 'session-two-call' });
  const asksBefore = host.asks.length;
  const before = await snapshot(fixture.root);
  const scene = { location: ROOM, participants: [{ holder: P01, feedback: 'now' }] };

  const openedA = await c.call('writing_actor_stage', { action: 'open', trialTaskId: binding.trialTaskId, scene });
  const openedB = await sessionTwo.call('writing_actor_stage', { action: 'open', trialTaskId: binding.trialTaskId, scene });
  assert.equal(openedA.ok, true, JSON.stringify(openedA));
  assert.equal(openedB.ok, true, JSON.stringify(openedB));
  const idA = openedA.scene.sceneId;
  const idB = openedB.scene.sceneId;
  assert.equal(openedA.scene.sessionId, 'bound-beat-session');
  assert.equal(openedB.scene.sessionId, 'writer-session-two');
  assert.notEqual(idA, idB, '跨会话各自第一场不得同号');
  assertTrialSceneId(idA, { binding, root: fixture.root, label: '会话一场号' });
  assertTrialSceneId(idB, { binding, root: fixture.root, label: '会话二场号' });

  // 旧号 A 交到会话二：dispatch 与 withdraw 都应拒绝，且不得触发/撤换会话二的新场。
  const oldDispatch = await sessionTwo.call('writing_actor_stage', { action: 'dispatch', sceneId: idA });
  assert.equal(oldDispatch.ok, false, JSON.stringify(oldDispatch));
  assert.equal(['stage_scene_unknown', 'stage_scene_foreign'].includes(oldDispatch.code), true, JSON.stringify(oldDispatch));
  assert.notEqual(oldDispatch.requestsSent, true);
  const oldWithdraw = await sessionTwo.call('writing_actor_stage', { action: 'withdraw', sceneId: idA });
  assert.equal(oldWithdraw.ok, false, JSON.stringify(oldWithdraw));
  assert.equal(['stage_scene_unknown', 'stage_scene_foreign'].includes(oldWithdraw.code), true, JSON.stringify(oldWithdraw));
  assert.equal(runtime.calls.length, 0, '旧号 A 不得触发任何演员');

  // 旧号 B 交到会话一：同样拒绝，不得误派/误撤原场 A。
  const oldDispatchB = await c.call('writing_actor_stage', { action: 'dispatch', sceneId: idB });
  assert.equal(oldDispatchB.ok, false, JSON.stringify(oldDispatchB));
  assert.equal(['stage_scene_unknown', 'stage_scene_foreign'].includes(oldDispatchB.code), true, JSON.stringify(oldDispatchB));
  const oldWithdrawB = await c.call('writing_actor_stage', { action: 'withdraw', sceneId: idB });
  assert.equal(oldWithdrawB.ok, false, JSON.stringify(oldWithdrawB));
  assert.equal(['stage_scene_unknown', 'stage_scene_foreign'].includes(oldWithdrawB.code), true, JSON.stringify(oldWithdrawB));
  assert.equal(runtime.calls.length, 0, '旧号 B 不得触发原场 A 的演员');
  for (const rejected of [oldDispatch, oldWithdraw, oldDispatchB, oldWithdrawB]) {
    const render = c.render('writing_actor_stage', rejected);
    assert.ok(render.includes(rejected.code));
    assertNoPause(render, 'R4a 旧号拒绝渲染');
    assertNoUndefined(render, 'R4a 旧号拒绝渲染');
  }

  // 新号各自正常：B 会话用 B 号成功（也证明旧 A 号没有撤掉 B 场），A 会话用 A 号成功（证明旧 B 号没有误撤 A 场）。
  const dispatchedB = await sessionTwo.call('writing_actor_stage', { action: 'dispatch', sceneId: idB });
  assert.equal(dispatchedB.ok, true, JSON.stringify(dispatchedB));
  assert.equal(runtime.calls.length, 1);
  assert.equal(runtime.calls[0].actor, P01);
  assert.equal(findRow(dispatchedB, P01).candidate.candidateId, `${idB}:b1:${P01}`);
  const dispatchedA = await c.call('writing_actor_stage', { action: 'dispatch', sceneId: idA });
  assert.equal(dispatchedA.ok, true, JSON.stringify(dispatchedA));
  assert.equal(runtime.calls.length, 2);
  assert.equal(runtime.calls[1].actor, P01);
  assert.equal(findRow(dispatchedA, P01).candidate.candidateId, `${idA}:b1:${P01}`, '候选 ID 仍按返回场号推导');

  assert.equal(host.asks.length, asksBefore);
  assert.deepEqual(await snapshot(fixture.root), before, 'R4a 跨会话开/派/拒绝不得写文件');
});

test('[R4b] 跨工作区/跨实例/dispose 重建：绑定场号唯一，旧号不误派不误撤，新号正常', async t => {
  const a = await bindSingleProject(t, {
    entries: entriesA(),
    responses: { [P01]: { outcome: 'speak', text: 'A 场候选' } },
    callId: 'bind-workspace-a',
  });
  const b = await bindSingleProject(t, {
    entries: entriesA(),
    responses: { [P01]: { outcome: 'speak', text: 'B 场候选' } },
    callId: 'bind-workspace-b',
  });
  const scene = { location: ROOM, participants: [{ holder: P01, feedback: 'now' }] };
  const beforeA = await snapshot(a.fixture.root);
  const beforeB = await snapshot(b.fixture.root);

  // 1) 两个独立工作区/项目，同一会话号：各自第一场不得同号。
  const openA = await a.c.call('writing_actor_stage', { action: 'open', trialTaskId: a.binding.trialTaskId, scene });
  const openB = await b.c.call('writing_actor_stage', { action: 'open', trialTaskId: b.binding.trialTaskId, scene });
  assert.equal(openA.ok, true, JSON.stringify(openA));
  assert.equal(openB.ok, true, JSON.stringify(openB));
  const idA = openA.scene.sceneId;
  const idB = openB.scene.sceneId;
  assert.notEqual(idA, idB, '跨工作区各自第一场不得同号');
  assertTrialSceneId(idA, { binding: a.binding, root: a.fixture.root, label: '工作区 A 场号' });
  assertTrialSceneId(idB, { binding: b.binding, root: b.fixture.root, label: '工作区 B 场号' });

  // 旧号 A 交到工作区 B：拒绝，不得误派/误撤 B 场。
  const crossOldA = await b.c.call('writing_actor_stage', { action: 'dispatch', sceneId: idA });
  assert.equal(crossOldA.ok, false, JSON.stringify(crossOldA));
  assert.equal(['stage_scene_unknown', 'stage_scene_foreign'].includes(crossOldA.code), true, JSON.stringify(crossOldA));
  const crossOldWithdrawA = await b.c.call('writing_actor_stage', { action: 'withdraw', sceneId: idA });
  assert.equal(crossOldWithdrawA.ok, false, JSON.stringify(crossOldWithdrawA));
  assert.equal(['stage_scene_unknown', 'stage_scene_foreign'].includes(crossOldWithdrawA.code), true, JSON.stringify(crossOldWithdrawA));
  assert.equal(b.runtime.calls.length, 0, '旧号 A 不得触发工作区 B 的运行端');

  const dispatchB = await b.c.call('writing_actor_stage', { action: 'dispatch', sceneId: idB });
  assert.equal(dispatchB.ok, true, JSON.stringify(dispatchB));
  assert.equal(b.runtime.calls.length, 1);
  assert.equal(findRow(dispatchB, P01).candidate.candidateId, `${idB}:b1:${P01}`);
  const dispatchA = await a.c.call('writing_actor_stage', { action: 'dispatch', sceneId: idA });
  assert.equal(dispatchA.ok, true, JSON.stringify(dispatchA));
  assert.equal(a.runtime.calls.length, 1);
  assert.equal(findRow(dispatchA, P01).candidate.candidateId, `${idA}:b1:${P01}`);

  // 2) 跨 ActorStage 实例：同一工作区根、同一会话号、两个独立工具实例。
  const second = createActorHost(t, a.fixture.root, {
    responses: { [P01]: { outcome: 'speak', text: '实例二候选' } },
  });
  const c2 = callerFor(second.host, a.fixture.root);
  const openC = await c2.call('writing_actor_stage', { action: 'open', trialTaskId: a.binding.trialTaskId, scene });
  assert.equal(openC.ok, true, JSON.stringify(openC));
  const idC = openC.scene.sceneId;
  assert.notEqual(idC, idA, '跨 ActorStage 实例不得与实例一碰号');
  assert.notEqual(idC, idB, '跨 ActorStage 实例不得与另一工作区碰号');
  assertTrialSceneId(idC, { binding: a.binding, root: a.fixture.root, label: '实例二场号' });

  // 旧号 A/B 交到实例二：拒绝，且实例二新场不被触发/撤换。
  const oldAInC = await c2.call('writing_actor_stage', { action: 'dispatch', sceneId: idA });
  assert.equal(oldAInC.ok, false, JSON.stringify(oldAInC));
  assert.equal(['stage_scene_unknown', 'stage_scene_foreign'].includes(oldAInC.code), true, JSON.stringify(oldAInC));
  const oldAWithdrawInC = await c2.call('writing_actor_stage', { action: 'withdraw', sceneId: idA });
  assert.equal(oldAWithdrawInC.ok, false, JSON.stringify(oldAWithdrawInC));
  assert.equal(['stage_scene_unknown', 'stage_scene_foreign'].includes(oldAWithdrawInC.code), true, JSON.stringify(oldAWithdrawInC));
  const oldBInC = await c2.call('writing_actor_stage', { action: 'dispatch', sceneId: idB });
  assert.equal(oldBInC.ok, false, JSON.stringify(oldBInC));
  assert.equal(['stage_scene_unknown', 'stage_scene_foreign'].includes(oldBInC.code), true, JSON.stringify(oldBInC));
  assert.equal(second.runtime.calls.length, 0, '实例二不得被旧号触发');

  const dispatchC = await c2.call('writing_actor_stage', { action: 'dispatch', sceneId: idC });
  assert.equal(dispatchC.ok, true, JSON.stringify(dispatchC));
  assert.equal(second.runtime.calls.length, 1);
  assert.equal(findRow(dispatchC, P01).candidate.candidateId, `${idC}:b1:${P01}`);

  // 实例二的新号 C 交回实例一：拒绝，不得误伤原场 A；原场 A 仍由自己的号可撤。
  const oldCInA = await a.c.call('writing_actor_stage', { action: 'dispatch', sceneId: idC });
  assert.equal(oldCInA.ok, false, JSON.stringify(oldCInA));
  assert.equal(['stage_scene_unknown', 'stage_scene_foreign'].includes(oldCInA.code), true, JSON.stringify(oldCInA));
  const oldCWithdrawInA = await a.c.call('writing_actor_stage', { action: 'withdraw', sceneId: idC });
  assert.equal(oldCWithdrawInA.ok, false, JSON.stringify(oldCWithdrawInA));
  assert.equal(['stage_scene_unknown', 'stage_scene_foreign'].includes(oldCWithdrawInA.code), true, JSON.stringify(oldCWithdrawInA));
  assert.equal(a.runtime.calls.length, 1, '旧 C 号不得触发原场 A 的演员');
  const withdrawA = await a.c.call('writing_actor_stage', { action: 'withdraw', sceneId: idA });
  assert.equal(withdrawA.ok, true, `原场 A 仍应由自己的号可撤：${JSON.stringify(withdrawA)}`);
  assert.equal(withdrawA.scene.withdrawn, true);

  // 3) dispose/重建：销毁旧工具实例后，同一工作区根重建新实例，旧号全部失效、新号唯一且可用。
  second.actor.dispose();
  a.actor.dispose();
  const third = createActorHost(t, a.fixture.root, {
    responses: { [P01]: { outcome: 'speak', text: '重建候选' } },
  });
  const c3 = callerFor(third.host, a.fixture.root);
  const openD = await c3.call('writing_actor_stage', { action: 'open', trialTaskId: a.binding.trialTaskId, scene });
  assert.equal(openD.ok, true, JSON.stringify(openD));
  const idD = openD.scene.sceneId;
  for (const oldId of [idA, idB, idC]) {
    assert.notEqual(idD, oldId, 'dispose/重建后的场号不得复用旧号');
  }
  assertTrialSceneId(idD, { binding: a.binding, root: a.fixture.root, label: '重建场号' });

  for (const oldId of [idA, idB, idC]) {
    const oldDispatch = await c3.call('writing_actor_stage', { action: 'dispatch', sceneId: oldId });
    assert.equal(oldDispatch.ok, false, JSON.stringify(oldDispatch));
    assert.equal(['stage_scene_unknown', 'stage_scene_foreign'].includes(oldDispatch.code), true, JSON.stringify(oldDispatch));
    const oldWithdraw = await c3.call('writing_actor_stage', { action: 'withdraw', sceneId: oldId });
    assert.equal(oldWithdraw.ok, false, JSON.stringify(oldWithdraw));
    assert.equal(['stage_scene_unknown', 'stage_scene_foreign'].includes(oldWithdraw.code), true, JSON.stringify(oldWithdraw));
  }
  assert.equal(third.runtime.calls.length, 0, '重建实例不得被旧号触发或撤换');
  const dispatchD = await c3.call('writing_actor_stage', { action: 'dispatch', sceneId: idD });
  assert.equal(dispatchD.ok, true, JSON.stringify(dispatchD));
  assert.equal(third.runtime.calls.length, 1);
  assert.equal(findRow(dispatchD, P01).candidate.candidateId, `${idD}:b1:${P01}`, '重建后候选 ID 仍按新场号推导');

  assert.deepEqual(await snapshot(a.fixture.root), beforeA, 'R4b 工作区 A 开/派/拒绝/重建不得写文件');
  assert.deepEqual(await snapshot(b.fixture.root), beforeB, 'R4b 工作区 B 开/派/拒绝不得写文件');
});

test('[R4c] 普通场仍 stage-N；绑定场号非旧递增号且互不重复；候选 ID 按返回场号推导', async t => {
  // 普通场：opening 场仍按实例局部递增 stage-1、stage-2；不得出现绑定场字段。
  const emptyRoot = await createEmptyRoot(t, 'bound-beat-b-normal-stage-');
  const normal = createActorHost(t, emptyRoot, {
    mode: 'stage',
    responses: { [P01]: { outcome: 'speak', text: '普通场候选' } },
  });
  const nc = callerFor(normal.host, emptyRoot);
  const normalScene = { location: ROOM, participants: [{ holder: P01, feedback: 'now' }] };
  const firstNormal = await nc.call('writing_actor_stage', { action: 'open', opening: true, scene: normalScene });
  const secondNormal = await nc.call('writing_actor_stage', { action: 'open', opening: true, scene: normalScene });
  assert.equal(firstNormal.ok, true, JSON.stringify(firstNormal));
  assert.equal(secondNormal.ok, true, JSON.stringify(secondNormal));
  assert.equal(firstNormal.scene.sceneId, 'stage-1', '普通场第一场仍为 stage-1');
  assert.equal(secondNormal.scene.sceneId, 'stage-2', '普通场第二场仍为 stage-2');
  for (const opened of [firstNormal, secondNormal]) {
    for (const key of ['kind', 'trialTaskId', 'trialBinding']) {
      assert.equal(Object.hasOwn(opened.scene, key), false, `普通场 sceneView 不得新增 ${key}`);
    }
  }
  assert.equal(normal.runtime.calls.length, 0, '普通场 open 不派人');

  // 绑定场：同实例连续开三场，公开场号互不重复，且都不占用/沿用 stage-N。
  const s = await bindSingleProject(t, {
    entries: entriesA(),
    responses: { [P01]: { outcome: 'speak', text: '绑定场候选' } },
    callId: 'bind-id-shape',
  });
  const scene = { location: ROOM, participants: [{ holder: P01, feedback: 'now' }] };
  const openedList = [];
  for (let index = 0; index < 3; index += 1) {
    const opened = await openBound(s, scene);
    assert.equal(opened.ok, true, JSON.stringify(opened));
    assertTrialSceneId(opened.scene.sceneId, {
      binding: s.binding, root: s.fixture.root, label: `绑定场 ${String(index + 1)} 场号`,
    });
    openedList.push(opened);
  }
  const ids = openedList.map(opened => opened.scene.sceneId);
  assert.equal(new Set(ids).size, 3, '同实例连续绑定场号不得重复');
  assert.equal(ids.includes('stage-1') || ids.includes('stage-2'), false, '绑定场号不得与普通场 stage-N 混淆');

  // 候选 ID 仍按返回的 sceneId 拼接：sceneId:拍次:人物。
  const dispatched = await dispatchBound(s.c, ids[0]);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  assert.equal(findRow(dispatched, P01).candidate.candidateId, `${ids[0]}:b1:${P01}`);
  assert.equal(s.runtime.calls.length, 1);

  // 绑定场号交到普通场工具也不得误派普通场演员。
  const crossNormal = await nc.call('writing_actor_stage', { action: 'dispatch', sceneId: ids[0] });
  assert.equal(crossNormal.ok, false, JSON.stringify(crossNormal));
  assert.equal(crossNormal.code, 'stage_scene_unknown');
  assert.equal(normal.runtime.calls.length, 0, '绑定场号不得触发普通场演员');
});

/* ------------------------------------------------------------------ */
/* R5 · 正向回归（042 已验边界）                                       */
/* ------------------------------------------------------------------ */

test('[R5a] 正向回归：2 人 dispatch、wake 限制、select/next/evidence/二次 dispatch 拒绝、撤场后拒绝与零落盘', async t => {
  const s = await bindSingleProject(t, {
    entries: entriesA(),
    responses: {
      [P01]: { outcome: 'speak', text: '候选·甲一' },
      [P02]: { outcome: 'speak', text: '候选·乙一' },
    },
  });
  const { fixture, host, c, runtime, binding } = s;
  const asksBefore = host.asks.length;
  const before = await snapshot(fixture.root);
  const scene = {
    location: ROOM,
    participants: [
      { holder: P01, feedback: 'now' },
      { holder: P02, feedback: 'now' },
      { holder: P03, feedback: 'none' },
    ],
  };

  const opened = await openBound(s, scene);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  assert.equal(opened.action, 'open');
  assert.equal(opened.scene.kind, 'stage-trial-bind');
  assert.equal(opened.scene.trialTaskId, binding.trialTaskId);
  assert.equal(opened.scene.registered, false);
  assert.equal(opened.scene.opening, false);
  assert.equal(Object.hasOwn(opened.scene, 'continuationId'), false, '绑定场 sceneView 不得显示 continuationId');
  assert.equal(Object.hasOwn(opened.scene, 'projectDir'), false);
  assert.deepEqual(opened.scene.trialBinding, {
    trialTaskId: binding.trialTaskId,
    sourceContinuationId: binding.source.sourceContinuationId,
    versionId: binding.source.versionId,
    previewId: binding.source.previewId,
    draftId: binding.source.draftId,
    reviewId: binding.source.reviewId,
    textSha256: binding.textSha256,
  });
  assert.deepEqual(opened.wake, [P01, P02], '默认只唤醒 now；P03 none 不唤醒');
  assert.deepEqual(opened.limits, { maxConcurrent: 3, maxBeats: 1 }, '绑定场 maxBeats=1');
  assert.equal(runtime.calls.length, 0, 'open 不派发');
  assertJsonSafe(opened.scene, 'R5a 绑定 sceneView');
  const openRender = c.render('writing_actor_stage', opened);
  assert.ok(openRender.includes('绑定试读'), '绑定 open 渲染应明确“绑定试读”');
  assert.ok(openRender.includes('仅一拍'), '绑定 open 渲染应明确“仅一拍”');
  assert.equal(openRender.includes('继续下一拍'), false, '不得给出继续下一拍的提示');
  assertNoPause(openRender, 'R5a open 渲染');
  assertNoUndefined(openRender, 'R5a open 渲染');

  // 显式 wake：只能取本场 now；非 now / 场外都零请求拒绝，且不锁拍。
  for (const [label, wake, expectedCode] of [
    ['非 now', [P03], 'stage_wake_not_now'],
    ['场外', ['OUT'], 'stage_unknown_actor'],
  ]) {
    const rejected = await dispatchBound(c, opened.scene.sceneId, { wake });
    assert.equal(rejected.ok, false, `${label}: ${JSON.stringify(rejected)}`);
    assert.equal(rejected.code, expectedCode, `${label}: ${JSON.stringify(rejected)}`);
    assert.equal(rejected.requestsSent, false, `${label}: 零请求必须 requestsSent:false`);
    assert.equal(Object.hasOwn(rejected, 'evidence'), false);
    assert.equal(runtime.calls.length, 0, `${label}: 非法 wake 不得请求演员`);
    const render = c.render('writing_actor_stage', rejected);
    assert.ok(render.includes(expectedCode));
    assertNoPause(render, `R5a ${label} wake 拒绝渲染`);
    assertNoUndefined(render, `R5a ${label} wake 拒绝渲染`);
  }

  // 正常 2 人 dispatch：请求一次、候选行、无 evidence/无 speechRef、最终请求逐字为 actorPrompt(packet)。
  const dispatched = await dispatchBound(c, opened.scene.sceneId);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  assert.equal(dispatched.beat, 1);
  assert.equal(dispatched.candidatesOnly, true);
  assert.equal(dispatched.stateWritten, false);
  assert.equal(dispatched.requestsSent, true);
  assert.equal(Object.hasOwn(dispatched, 'evidence'), false);
  assert.equal(Object.hasOwn(dispatched, 'speechRef'), false);
  assert.equal(Object.hasOwn(dispatched, 'speechItems'), false);
  assert.deepEqual(dispatched.inactive, [{ actor: P03, feedback: 'none' }]);
  assert.deepEqual(dispatched.rows.map(row => [row.actor, row.status]), [[P01, 'candidate'], [P02, 'candidate']]);
  assert.equal(runtime.calls.length, 2, '只请求 P01/P02，P03 不调用');
  assert.deepEqual(runtime.calls.map(call => call.actor), [P01, P02]);

  const expectedPrior = {
    [P01]: {
      said: [{ text: 'X01', times: 1 }, { text: 'Z01', times: 1 }],
      heard: [{ channel: 'heard', fragment: 'Y01', recognizedFrom: P02, times: 1 }],
    },
    [P02]: {
      said: [{ text: 'Y01', times: 1 }],
      heard: [{ channel: 'heard', fragment: 'X01', recognizedFrom: P01, times: 1 }],
    },
  };
  for (const [actor, expected] of [[P01, expectedPrior[P01]], [P02, expectedPrior[P02]]]) {
    const request = runtime.calls.find(call => call.actor === actor);
    assert.ok(request);
    const packet = packetOf(request);
    assert.equal(request.prompt, actorPrompt(packet));
    assert.equal(packet.version, 1);
    assert.equal(packet.actor, actor);
    assert.equal(packet.situation.location, ROOM);
    assert.deepEqual(packet.situation.present, actor === P01 ? [P02, P03] : [P01, P03]);
    assert.deepEqual(packet.perceived, []);
    assert.deepEqual(packet.priorScene, expected);
    assert.deepEqual(packet.memories, []);
    assert.deepEqual(packet.relationships, []);
    assert.equal(Object.hasOwn(packet, 'ownOutward'), false);
    assert.equal(Object.hasOwn(packet, 'priorHeard'), false);
    assert.equal(Object.hasOwn(packet, 'priorSaid'), false);
    const text = JSON.stringify(packet);
    assert.equal(text.includes('X02'), false, `${actor}: 不得收到未说出的 X02`);
    assert.equal(text.includes('甲版试读正文'), false, `${actor}: 不得收到整段正文`);
    assert.equal(text.includes('乙版独有开头'), false, `${actor}: 不得串入另一版正文`);
  }
  const p01PacketText = JSON.stringify(packetOf(runtime.calls.find(call => call.actor === P01)));
  const p02PacketText = JSON.stringify(packetOf(runtime.calls.find(call => call.actor === P02)));
  assert.equal(p01PacketText.includes('Z01'), true, 'Z01 只应给说者 P01');
  assert.equal(p02PacketText.includes('Z01'), false, 'Z01 不应给 P02');

  const p01Id = findRow(dispatched, P01).candidate.candidateId;
  const p02Id = findRow(dispatched, P02).candidate.candidateId;
  assert.equal(p01Id, `${opened.scene.sceneId}:b1:${P01}`, '候选 ID 仍按返回场号推导');
  assert.equal(p02Id, `${opened.scene.sceneId}:b1:${P02}`, '候选 ID 仍按返回场号推导');

  const dispatchMarkers = leakMarkers(fixture.root);
  assertNoMarkers(dispatched, dispatchMarkers, 'R5a dispatch');
  const dispatchRender = c.render('writing_actor_stage', dispatched);
  assert.ok(dispatchRender.includes('候选·甲一'));
  assert.ok(dispatchRender.includes('候选·乙一'));
  for (const hidden of ['实际调用证据', '请求已核对', '最终消息', '最终材料', 'finalMessage', 'promptSha256', 'requestVerified', '只反应眼前这一拍']) {
    assert.equal(dispatchRender.includes(hidden), false, `绑定 dispatch 渲染不得出现 ${hidden}`);
  }
  assert.equal(dispatchRender.includes('.writing'), false, '渲染不得出现路径');
  assertNoMarkers(dispatchRender, dispatchMarkers, 'R5a dispatch 渲染');
  assertNoPause(dispatchRender, 'R5a dispatch 渲染');
  assertNoUndefined(dispatchRender, 'R5a dispatch 渲染');

  // 绑定场固定拒绝 select/next/evidence；二次 dispatch 拒绝；全部不再请求。
  const selectRejected = await c.call('writing_actor_stage', {
    action: 'select', sceneId: opened.scene.sceneId, candidateIds: [p01Id],
  });
  assert.equal(selectRejected.ok, false, JSON.stringify(selectRejected));
  assert.equal(selectRejected.code, 'stage_trial_selection_unavailable');
  assert.equal(Object.hasOwn(selectRejected, 'speechRef'), false);
  const nextRejected = await c.call('writing_actor_stage', {
    action: 'next', sceneId: opened.scene.sceneId,
    views: [{ fromCandidateId: p01Id, toHolder: P02, fragment: '候选·甲一', basis: '当面对话' }],
  });
  assert.equal(nextRejected.ok, false, JSON.stringify(nextRejected));
  assert.equal(nextRejected.code, 'stage_trial_next_unavailable');
  assert.equal(Object.hasOwn(nextRejected, 'speechRef'), false);
  const evidenceRejected = await c.call('writing_actor_stage', { action: 'evidence', sceneId: opened.scene.sceneId });
  assert.equal(evidenceRejected.ok, false, JSON.stringify(evidenceRejected));
  assert.equal(evidenceRejected.code, 'stage_trial_evidence_unavailable');
  assert.equal(Object.hasOwn(evidenceRejected, 'evidence'), false);
  const secondDispatch = await dispatchBound(c, opened.scene.sceneId);
  assertLockedAgain(secondDispatch, 'R5a 二次 dispatch');
  assert.equal(secondDispatch.code, 'stage_beat_open');
  assert.equal(runtime.calls.length, 2, 'select/next/evidence/二次 dispatch 都不得再请求');
  for (const rejected of [selectRejected, nextRejected, evidenceRejected, secondDispatch]) {
    const render = c.render('writing_actor_stage', rejected);
    assert.ok(render.includes(rejected.code));
    assertNoPause(render, 'R5a 拒绝渲染');
    assertNoUndefined(render, 'R5a 拒绝渲染');
  }
  assert.equal(c.render('writing_actor_stage', evidenceRejected).includes('最终消息开始'), false);
  for (const value of [opened, dispatched, selectRejected, nextRejected, evidenceRejected, secondDispatch]) {
    const text = JSON.stringify(value);
    assert.equal(text.includes('speechRef'), false, '绑定场任何回包不得产生 speechRef');
    assert.equal(text.includes('speechItems'), false, '绑定场任何回包不得产生 speechItems');
  }

  // 撤场后可撤；撤场后 dispatch/evidence 固定拒绝，不再请求；全程零落盘。
  const withdrawn = await c.call('writing_actor_stage', { action: 'withdraw', sceneId: opened.scene.sceneId });
  assert.equal(withdrawn.ok, true, JSON.stringify(withdrawn));
  assert.equal(withdrawn.action, 'withdraw');
  assert.equal(withdrawn.scene.withdrawn, true);
  assert.equal(withdrawn.stateWritten, false);
  assert.ok(c.render('writing_actor_stage', withdrawn).includes('撤换'));
  const afterWithdraw = await dispatchBound(c, opened.scene.sceneId);
  assert.equal(afterWithdraw.ok, false, JSON.stringify(afterWithdraw));
  assert.equal(afterWithdraw.code, 'stage_scene_withdrawn');
  assert.equal(afterWithdraw.requestsSent, false);
  const evidenceAfter = await c.call('writing_actor_stage', { action: 'evidence', sceneId: opened.scene.sceneId });
  assert.equal(evidenceAfter.ok, false, JSON.stringify(evidenceAfter));
  assert.equal(evidenceAfter.code, 'stage_trial_evidence_unavailable');
  assert.equal(runtime.calls.length, 2, '撤场/拒绝不得再请求');
  assert.equal(host.asks.length, asksBefore, '绑定后全流程不得发起选版问答');
  assert.deepEqual(await snapshot(fixture.root), before, 'open/dispatch/拒绝/撤场不得写任何作品文件');
});

test('[R5b] 正向回归：仅缺料者不请求并带 materialCode，同伴完成并锁拍', async t => {
  const raw = 'RAW-MATERIAL /secret/mat/path X01 甲版试读正文 只反应眼前这一拍';
  const materials = {
    async load({ actor }) {
      if (actor === P02) return { ok: false, code: 'test_missing_material', message: raw };
      return { ok: true, knowledge: [], relationships: [] };
    },
  };
  const s = await bindSingleProject(t, {
    entries: entriesA(),
    materials,
    responses: {
      [P01]: { outcome: 'speak', text: '缺料同伴候选' },
      [P02]: { outcome: 'speak', text: '不应请求的候选' },
    },
  });
  const { fixture, host, c, runtime } = s;
  const asksBefore = host.asks.length;
  const before = await snapshot(fixture.root);
  const opened = await openBound(s, {
    location: ROOM,
    participants: [{ holder: P01, feedback: 'now' }, { holder: P02, feedback: 'now' }],
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));

  const dispatched = await dispatchBound(c, opened.scene.sceneId);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  assert.equal(dispatched.beat, 1);
  assert.equal(dispatched.requestsSent, true, '同伴实际运行，requestsSent 应为 true');
  assert.equal(Object.hasOwn(dispatched, 'evidence'), false);
  assert.equal(runtime.calls.length, 1, '只缺料者不发请求');
  assert.deepEqual(runtime.calls.map(call => call.actor), [P01]);

  const p01 = findRow(dispatched, P01);
  assert.equal(p01.status, 'candidate');
  assert.equal(p01.candidate.text, '缺料同伴候选');
  assert.equal(p01.candidate.candidateId, `${opened.scene.sceneId}:b1:${P01}`);
  const p02 = findRow(dispatched, P02);
  assert.equal(p02.status, 'missing_material', '缺料行不得是 silent/candidate');
  assert.equal(p02.code, 'stage_material_missing');
  assert.equal(p02.materialCode, 'test_missing_material', '缺料行保留安全 materialCode');
  assert.equal(Object.hasOwn(p02, 'candidate'), false);
  assert.equal(typeof p02.message, 'string');
  assert.equal(dispatched.rows.some(row => row.status === 'silent'), false, '缺料不得冒充沉默');
  assert.equal(JSON.stringify(dispatched).includes('"silent"'), false);

  const markers = leakMarkers(fixture.root, ['RAW-MATERIAL', '/secret/mat/path', '不应请求的候选']);
  assertNoMarkers(dispatched, markers, 'R5b dispatch');
  assertNoMarkers(p02.message, markers, 'R5b 缺料行消息');
  const render = c.render('writing_actor_stage', dispatched);
  assert.ok(render.includes('missing_material') || render.includes('缺料'), '渲染应显示缺料状态');
  assert.ok(render.includes('缺料同伴候选'), '渲染应保留同伴候选');
  assert.equal(render.includes('主动沉默'), false, '缺料不得渲染成主动沉默');
  assertNoMarkers(render, markers, 'R5b 渲染');
  assertNoPause(render, 'R5b 渲染');
  assertNoUndefined(render, 'R5b 渲染');

  // 已有实际 run → 锁拍；第二次 dispatch 拒绝且不再请求。
  const second = await dispatchBound(c, opened.scene.sceneId);
  assertLockedAgain(second, 'R5b 再次 dispatch');
  assert.equal(second.code, 'stage_beat_open');
  assert.equal(runtime.calls.length, 1, '锁定后不得再请求');
  assert.equal(host.asks.length, asksBefore);
  assert.deepEqual(await snapshot(fixture.root), before, 'R5b 缺料/派发/锁定不得写文件');
});

test('[R5c] 正向回归：未核回包不交候选不冒充沉默，同伴完成并锁拍', async t => {
  const base = createFakeActorRuntime({
    responses: {
      [P01]: { outcome: 'speak', text: '未核候选甲' },
      [P02]: { outcome: 'speak', text: '正常候选乙' },
    },
  });
  const runtime = wrapRuntime(base, {
    afterRun: (outcome, request) => request.actor === P01
      ? { ...outcome, evidence: { ...outcome.evidence, requestVerified: false } }
      : outcome,
  });
  const s = await bindSingleProject(t, { entries: entriesA(), runtime });
  const { fixture, host, c, runtime: rt } = s;
  const asksBefore = host.asks.length;
  const before = await snapshot(fixture.root);
  const opened = await openBound(s, {
    location: ROOM,
    participants: [{ holder: P01, feedback: 'now' }, { holder: P02, feedback: 'now' }],
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));

  const dispatched = await dispatchBound(c, opened.scene.sceneId);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  assert.equal(dispatched.beat, 1);
  assert.equal(dispatched.requestsSent, true);
  assert.equal(Object.hasOwn(dispatched, 'evidence'), false);
  assert.equal(rt.calls.length, 2);

  const p01 = findRow(dispatched, P01);
  assert.equal(p01.status, 'unverified', '未核回包不得交候选，也不得冒充沉默');
  assert.equal(p01.code, 'actor_request_unverified');
  assert.equal(Object.hasOwn(p01, 'candidate'), false, '未核不得交候选/沉默内容');
  assert.equal(typeof p01.message, 'string');
  const p02 = findRow(dispatched, P02);
  assert.equal(p02.status, 'candidate', '同伴正常候选不受影响');
  assert.equal(p02.candidate.text, '正常候选乙');
  assert.equal(p02.candidate.candidateId, `${opened.scene.sceneId}:b1:${P02}`);
  assert.equal(dispatched.rows.some(row => row.status === 'silent'), false);
  assert.equal(JSON.stringify(dispatched).includes('"silent"'), false);

  const markers = leakMarkers(fixture.root, ['未核候选甲']);
  assertNoMarkers(dispatched, markers, 'R5c dispatch');
  const render = c.render('writing_actor_stage', dispatched);
  assert.ok(render.includes('正常候选乙'), '渲染应保留同伴候选');
  assert.ok(render.includes('unverified') || render.includes('未核'), '渲染应显示未核状态');
  assert.equal(render.includes('未核候选甲'), false, '未核候选内容不得渲染');
  assert.equal(render.includes('主动沉默'), false, '未核不得渲染成主动沉默');
  assertNoMarkers(render, markers, 'R5c 渲染');
  assertNoPause(render, 'R5c 渲染');
  assertNoUndefined(render, 'R5c 渲染');

  const second = await dispatchBound(c, opened.scene.sceneId);
  assertLockedAgain(second, 'R5c 再次 dispatch');
  assert.equal(second.code, 'stage_beat_open');
  assert.equal(rt.calls.length, 2, '锁定后不得再请求');
  assert.equal(host.asks.length, asksBefore);
  assert.deepEqual(await snapshot(fixture.root), before, 'R5c 未核/派发/锁定不得写文件');
});
