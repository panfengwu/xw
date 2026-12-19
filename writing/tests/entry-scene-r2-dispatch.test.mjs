/**
 * 全线 03｜R2-2 低层专项：native 启动门/启动事件与 dispatchBeat 派发事实。
 *
 * 全部为合成材料与确定性宿主/运行端替身：不联网、不调用模型、不读真实资料。
 * 替身回包只用于核对代码路径，不代表已发送或已付费；以 Promise gate 与事件顺序断言，
 * 不靠时间睡眠（只有「超时」用例本身通过真实 timeout 到期触发）。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createNativeActorRuntime } from '../dist/adapters/desktop/actor-runtime.js';
import { resetActorBindingsForTests } from '../dist/adapters/desktop/actor-binding.js';
import { dispatchBeat } from '../dist/application/series-beat.js';
import { openBeat } from '../dist/application/continuity-actors.js';
import { buildActorPacket } from '../dist/domain/actor-context.js';
import { createNativeHost } from './support/fake-native-host.mjs';

const PROVIDER = 'fake-r2-dispatch';
const EDITION = Object.freeze({
  workspace: 'WS-R2D', book: 'BOOK-R2D', line: 'LINE-R2D', version: 'VER-R2D', world: 'WORLD-R2D', anchors: 'ANCHOR-R2D',
});
const THROUGH = 20;
const PLACE = '渡口';

const PACKET = buildActorPacket({
  actor: '冯老六',
  location: '渡口',
  present: ['巡检'],
  knowledge: [{ text: '他记得自己一早挑了两趟水。', acquisition: 'witnessed' }],
}).packet;
const PROMPT = '只反应眼前这一拍。仅使用下面的本角色材料：\n{"version":1,"actor":"冯老六"}';

/* ------------------------------------------------------------------ */
/* 通用小工具：Promise gate / 事件顺序，绝不用 sleep 猜时序             */
/* ------------------------------------------------------------------ */

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

/** 让出当前 microtask 队列（不是时间睡眠）。 */
function tick() {
  return new Promise(resolve => setImmediate(resolve));
}

function failure(result) {
  assert.equal(result?.ok, false, JSON.stringify(result));
  assert.deepEqual(Object.keys(result).sort(), ['code', 'ok']);
  return result.code;
}

function ok(result) {
  assert.equal(result?.ok, true, JSON.stringify(result));
  return result.value;
}

/**
 * 等待「运行端应进入的 gate」。若运行在到达该 gate 前已经结束（例如旧实现根本
 * 没 await canStart），立刻失败而不是挂到测试超时。
 */
async function mustHappen(gate, pending, label) {
  const winner = await Promise.race([
    gate.then(() => null),
    pending.then(result => ({ result })),
  ]);
  if (winner !== null) assert.fail(`${label}：运行已提前结束 ${JSON.stringify(winner.result)}`);
}

/* ------------------------------------------------------------------ */
/* 一、native actor runtime：配置解析后、startActivation 前的启动门      */
/* ------------------------------------------------------------------ */

function nativeRuntime(host, overrides = {}) {
  return createNativeActorRuntime({
    ctx: host.ctx,
    agent: host.agent,
    actorPreset: 'writing-character-actor',
    ensurePreset: async () => ({ ok: true }),
    timeoutMs: 1000,
    ...overrides,
  });
}

function nativeRun(runtime, overrides = {}) {
  return runtime.run({
    actor: '冯老六',
    packet: PACKET,
    prompt: PROMPT,
    signal: new AbortController().signal,
    timeoutMs: 1000,
    ...overrides,
  });
}

test('R2-2 native 正对照：配置解析完成后才 await canStart；true 才启动；start-attempted 先于 startActivation，started 随 activation resolve', { timeout: 8000 }, async () => {
  resetActorBindingsForTests();
  const host = createNativeHost();
  const configEntered = deferred();
  const configGate = deferred();
  const gateEntered = deferred();
  const startGate = deferred();
  const events = [];
  const order = [];
  host.llm.resolveCallConfig = async config => {
    order.push('config:begin');
    configEntered.resolve();
    await configGate.promise;
    order.push('config:end');
    return { ...config };
  };
  let starts = 0;
  let eventsAtStart = null;
  const originalStart = host.subagents.startActivation.bind(host.subagents);
  host.subagents.startActivation = async spec => {
    starts += 1;
    order.push('startActivation');
    eventsAtStart = [...events];
    return originalStart(spec);
  };
  const pending = nativeRun(nativeRuntime(host), {
    canStart: async () => {
      order.push('canStart:begin');
      gateEntered.resolve();
      const allowed = await startGate.promise;
      order.push('canStart:end');
      return allowed;
    },
    onHostStart: event => {
      events.push(event);
      order.push(`event:${event}`);
    },
  });
  await mustHappen(configEntered.promise, pending, 'resolveCallConfig 开始');
  assert.deepEqual(events, [], '配置解析完成前不得发启动事件');
  assert.equal(starts, 0);
  configGate.resolve();
  await mustHappen(gateEntered.promise, pending, 'canStart 被 await');
  assert.equal(starts, 0, 'canStart 未放行前不得 startActivation');
  assert.deepEqual(events, [], 'canStart 未放行前不得发 start-attempted');
  startGate.resolve(true);
  const result = await pending;
  assert.equal(result.status, 'candidate', JSON.stringify(result));
  assert.equal(starts, 1);
  assert.deepEqual(events, ['start-attempted', 'started']);
  assert.deepEqual(eventsAtStart, ['start-attempted'], 'startActivation 调用瞬间只应已有 start-attempted');
  const at = label => order.indexOf(label);
  assert.ok(at('config:end') >= 0 && at('canStart:begin') >= 0, `顺序：${order.join(' > ')}`);
  assert.ok(at('config:end') < at('canStart:begin'), 'canStart 必须在 resolveCallConfig 完成之后才 await');
  assert.ok(at('canStart:end') < at('event:start-attempted'), 'start-attempted 必须在 canStart 放行之后');
  assert.ok(at('event:start-attempted') < at('startActivation'), 'start-attempted 必须同步先于 startActivation');
  assert.ok(at('startActivation') < at('event:started'), 'started 必须等 activation promise resolve');
  assert.equal(host.calls.length, 1);
  assert.equal(host.activations[0].disposed, 1);
});

test('R2-2 native 配置失败与预检失败：零 startActivation、只发 not-started、不调用 canStart、配置错误不外泄', { timeout: 8000 }, async () => {
  resetActorBindingsForTests();
  {
    const host = createNativeHost();
    host.llm.resolveCallConfig = async () => { throw new Error('CONFIG_SECRET_TOKEN'); };
    const events = [];
    let canStartCalls = 0;
    const result = await nativeRun(nativeRuntime(host), {
      canStart: async () => { canStartCalls += 1; return true; },
      onHostStart: event => events.push(event),
    });
    assert.equal(result.status, 'failed');
    assert.equal(result.code, 'actor_model_unselected');
    assert.equal(host.calls.length, 0, '配置解析失败不得 startActivation');
    assert.equal(canStartCalls, 0, '配置没解析成功不应进入启动复核');
    assert.deepEqual(events, ['not-started']);
    assert.equal(JSON.stringify(result).includes('CONFIG_SECRET_TOKEN'), false);
  }
  {
    const host = createNativeHost({
      provider: {
        name: 'spawn', inheritsParentContext: true,
        capabilities: { agentOptions: true, agentPreset: true, outputSchema: true, depthLimit: true },
      },
    });
    const events = [];
    const result = await nativeRun(nativeRuntime(host), {
      canStart: async () => true,
      onHostStart: event => events.push(event),
    });
    assert.equal(result.status, 'failed');
    assert.equal(result.code, 'actor_isolation_unverified');
    assert.equal(host.calls.length, 0, '预检失败不得 startActivation');
    assert.deepEqual(events, ['not-started']);
  }
});

test('R2-2 native 配置 resolve 等待期间已知失效：放行后 canStart 复核 false → 零启动、not-started、不冒发', { timeout: 8000 }, async () => {
  resetActorBindingsForTests();
  const host = createNativeHost();
  const configEntered = deferred();
  const configGate = deferred();
  host.llm.resolveCallConfig = async config => {
    configEntered.resolve();
    await configGate.promise;
    return { ...config };
  };
  const events = [];
  let canStartCalls = 0;
  let invalidated = false;
  const pending = nativeRun(nativeRuntime(host), {
    canStart: async () => {
      canStartCalls += 1;
      assert.equal(invalidated, true, 'canStart 必须在配置解析完成后才被调用；此时授权已失效');
      return invalidated === false;
    },
    onHostStart: event => events.push(event),
  });
  await configEntered.promise;
  invalidated = true; // 模拟另一根会话 remember 已提交，而配置解析刚开始等待
  assert.equal(host.calls.length, 0);
  assert.deepEqual(events, []);
  configGate.resolve();
  const result = await pending;
  assert.equal(canStartCalls, 1);
  assert.equal(host.calls.length, 0, '已知失效绝不得 startActivation');
  assert.deepEqual(events, ['not-started'], '未启动的早退只发 not-started，不得有 start-attempted/started');
  assert.equal(result.status, 'failed');
  assert.equal(result.code, 'actor_start_blocked');
});

test('R2-2 native canStart 非 true 或抛错：不启动、只报 not-started、异常文本不外泄', { timeout: 8000 }, async () => {
  const gates = [
    { label: 'false', canStart: async () => false },
    { label: 'throw', canStart: async () => { throw new Error('GATE_SECRET_TOKEN'); } },
    { label: '1', canStart: async () => 1 },
    { label: 'undefined', canStart: async () => undefined },
  ];
  for (const { label, canStart } of gates) {
    resetActorBindingsForTests();
    const host = createNativeHost();
    const events = [];
    const result = await nativeRun(nativeRuntime(host), {
      canStart,
      onHostStart: event => events.push(event),
    });
    assert.equal(result.status, 'failed', `${label}: ${JSON.stringify(result)}`);
    assert.equal(result.code, 'actor_start_blocked', label);
    assert.equal(host.calls.length, 0, `${label}: 不得 startActivation`);
    assert.deepEqual(events, ['not-started'], label);
    assert.equal(JSON.stringify(result).includes('GATE_SECRET_TOKEN'), false, `${label}: 异常文本不外泄`);
  }
});

test('R2-2 native 取消：配置等待期或 canStart 等待期 abort 均零启动且报 not-started；预取消同样', { timeout: 8000 }, async () => {
  resetActorBindingsForTests();
  {
    const host = createNativeHost();
    const entered = deferred();
    const gate = deferred();
    host.llm.resolveCallConfig = (config, signal) => new Promise((resolve, reject) => {
      entered.resolve();
      signal.addEventListener('abort', () => reject(new Error('host aborted config')), { once: true });
      gate.promise.then(() => resolve({ ...config }));
    });
    const ac = new AbortController();
    const events = [];
    const pending = nativeRun(nativeRuntime(host), {
      signal: ac.signal,
      canStart: async () => true,
      onHostStart: event => events.push(event),
    });
    await entered.promise;
    ac.abort(new Error('scene withdrawn'));
    gate.resolve();
    const result = await pending;
    assert.equal(result.status, 'cancelled');
    assert.equal(result.code, 'actor_cancelled');
    assert.equal(host.calls.length, 0);
    assert.deepEqual(events, ['not-started']);
  }
  {
    const host = createNativeHost();
    const gateEntered = deferred();
    const startGate = deferred();
    const ac = new AbortController();
    const events = [];
    const pending = nativeRun(nativeRuntime(host), {
      signal: ac.signal,
      canStart: async () => {
        gateEntered.resolve();
        return await startGate.promise;
      },
      onHostStart: event => events.push(event),
    });
    await mustHappen(gateEntered.promise, pending, 'canStart 被 await');
    ac.abort(new Error('scene withdrawn'));
    const result = await pending;
    assert.equal(result.status, 'cancelled');
    assert.equal(host.calls.length, 0, 'abort 后不得 startActivation');
    assert.deepEqual(events, ['not-started']);
    startGate.resolve(true);
    await tick();
    assert.equal(host.calls.length, 0, '迟到的 canStart=true 也不得补启动');
    assert.deepEqual(events, ['not-started']);
  }
  {
    const host = createNativeHost();
    const ac = new AbortController();
    ac.abort();
    const events = [];
    const result = await nativeRun(nativeRuntime(host), {
      signal: ac.signal,
      canStart: async () => true,
      onHostStart: event => events.push(event),
    });
    assert.equal(result.status, 'cancelled');
    assert.equal(host.calls.length, 0);
    assert.deepEqual(events, ['not-started']);
  }
});

test('R2-2 native 取消后 activation 迟到 resolve：仍补发 started 并释放句柄，结果保持 cancelled', { timeout: 8000 }, async () => {
  resetActorBindingsForTests();
  const host = createNativeHost();
  const startEntered = deferred();
  const startGate = deferred();
  let disposed = 0;
  host.subagents.startActivation = async spec => {
    startEntered.resolve();
    await startGate.promise;
    return {
      childId: spec.childId,
      name: 'late-child',
      result: new Promise(() => undefined),
      async dispose() { disposed += 1; },
    };
  };
  const ac = new AbortController();
  const events = [];
  const pending = nativeRun(nativeRuntime(host), {
    signal: ac.signal,
    canStart: async () => true,
    onHostStart: event => events.push(event),
  });
  await mustHappen(startEntered.promise, pending, 'startActivation 已被调用');
  assert.deepEqual(events, ['start-attempted'], 'activation promise 未 resolve，还不能报 started');
  ac.abort(new Error('scene withdrawn'));
  const result = await pending;
  assert.equal(result.status, 'cancelled');
  assert.deepEqual(events, ['start-attempted'], '取消时尚未 resolve，不得提前报 started');
  startGate.resolve();
  await tick();
  assert.deepEqual(events, ['start-attempted', 'started'], '真正 resolve 的 activation 才算已启动');
  assert.equal(disposed, 1, '取消后迟到的激活句柄必须释放');
});

test('R2-2 native onHostStart 回调抛错：事件只增、运行结果不受影响、异常不外泄', { timeout: 8000 }, async () => {
  resetActorBindingsForTests();
  const host = createNativeHost();
  const seen = [];
  const result = await nativeRun(nativeRuntime(host), {
    canStart: async () => true,
    onHostStart: event => {
      seen.push(event);
      throw new Error('EVENT_CALLBACK_SECRET');
    },
  });
  assert.equal(result.status, 'candidate', JSON.stringify(result));
  assert.deepEqual(seen, ['start-attempted', 'started']);
  assert.equal(host.calls.length, 1);
  assert.equal(JSON.stringify(result).includes('EVENT_CALLBACK_SECRET'), false);
});

test('R2-2 native 启动前挂起超时：canStart 或配置解析永不返回时仍按时 timeout，零启动、只报 not-started', { timeout: 12000 }, async () => {
  resetActorBindingsForTests();
  {
    const host = createNativeHost();
    const events = [];
    const result = await nativeRun(nativeRuntime(host, { timeoutMs: 1000 }), {
      canStart: () => new Promise(() => undefined),
      onHostStart: event => events.push(event),
    });
    assert.equal(result.status, 'timeout');
    assert.equal(result.code, 'actor_timeout');
    assert.equal(host.calls.length, 0);
    assert.deepEqual(events, ['not-started']);
  }
  {
    const host = createNativeHost();
    host.llm.resolveCallConfig = () => new Promise(() => undefined); // 宿主连 signal 都不看
    const events = [];
    const result = await nativeRun(nativeRuntime(host, { timeoutMs: 1000 }), {
      canStart: async () => true,
      onHostStart: event => events.push(event),
    });
    assert.equal(result.status, 'timeout');
    assert.equal(result.code, 'actor_timeout');
    assert.equal(host.calls.length, 0, '配置解析挂起超时后也不得启动');
    assert.deepEqual(events, ['not-started']);
  }
});

test('R2-2 native startActivation 抛错：已发 start-attempted 则不补 not-started（启动情况未知）', { timeout: 8000 }, async () => {
  resetActorBindingsForTests();
  const host = createNativeHost();
  let attempts = 0;
  host.subagents.startActivation = async () => {
    attempts += 1;
    throw new Error('spawn rejected');
  };
  const events = [];
  const result = await nativeRun(nativeRuntime(host), {
    canStart: async () => true,
    onHostStart: event => events.push(event),
  });
  assert.equal(attempts, 1);
  assert.equal(result.status, 'failed');
  assert.equal(result.code, 'actor_runtime_failed');
  assert.deepEqual(events, ['start-attempted'], '已尝试启动但未确认/未否定，事实保持未知，不能再补 not-started');
});

/* ------------------------------------------------------------------ */
/* 二、dispatchBeat：逐 run 记录派发事实与 canStart 复核                 */
/* ------------------------------------------------------------------ */

function lifeOf(holder) {
  return { edition: { ...EDITION }, through: THROUGH, holder, place: PLACE, entries: [] };
}

function exchangeOf(people) {
  return {
    edition: { ...EDITION }, through: THROUGH, place: PLACE, people: [...people],
    reach: [], candidates: [], chosen: [], deliveries: [],
  };
}

function newFacts() {
  return { runtimeEntered: 0, hostStartAttempts: 0, hostStarted: 0, hostStartUnknown: 0 };
}

function evidenceOf(request) {
  return {
    actor: request.actor,
    provider: PROVIDER,
    model: { provider: 'fake-llm', model: 'fake-model' },
    isolation: 'declared-fresh',
    requestVerified: true,
    toolNames: ['structured_output'],
    finalMessage: request.prompt,
    promptSha256: 'sha256:r2-dispatch-fixture',
    startedAt: 'T0',
    endedAt: 'T1',
  };
}

function silentOf(request) {
  return { status: 'candidate', structured: { outcome: 'silent', text: '' }, evidence: evidenceOf(request) };
}

function speakOf(request, text) {
  return { status: 'candidate', structured: { outcome: 'speak', text }, evidence: evidenceOf(request) };
}

function blockedOutcome() {
  return { status: 'failed', code: 'actor_start_blocked', message: '启动前复核未通过；未发出请求' };
}

function beatRuntime(run, { preflight } = {}) {
  const calls = { preflight: [], run: [] };
  const runtime = {
    preflight(input) {
      calls.preflight.push(input);
      return Promise.resolve(preflight ? preflight(input, calls) : { ok: true, provider: PROVIDER, isolation: 'declared-fresh' });
    },
    run(request) {
      calls.run.push(request);
      try {
        return Promise.resolve(run(request, calls));
      } catch (error) {
        return Promise.reject(error);
      }
    },
  };
  return { runtime, calls };
}

function portOf({ verify, issue, timeoutMs = 500, controller } = {}) {
  const ac = controller ?? new AbortController();
  const calls = { verify: 0, issue: 0 };
  const port = {
    async verify() {
      calls.verify += 1;
      return verify ? await verify(calls.verify, ac) : true;
    },
    issue() {
      calls.issue += 1;
      return issue ? issue(calls.issue) : `R2D-${calls.issue}`;
    },
    signal: ac.signal,
    timeoutMs,
  };
  return { port, ac, calls };
}

test('R2-2 dispatchBeat 正对照：正常一人成功 → runtimeEntered=hostStartAttempts=hostStarted=1、unknown=0，行仍按 people 返回', { timeout: 8000 }, async () => {
  const facts = newFacts();
  const { runtime, calls } = beatRuntime(async request => {
    assert.equal(typeof request.canStart, 'function', 'dispatchBeat 必须把 canStart 复核交给运行端');
    assert.equal(typeof request.onHostStart, 'function', 'dispatchBeat 必须把 onHostStart 记录交给运行端');
    const allowed = await request.canStart();
    if (allowed !== true) return blockedOutcome();
    request.onHostStart('start-attempted');
    request.onHostStart('started');
    return speakOf(request, '“好。”');
  });
  const { port } = portOf();
  const rows = ok(await dispatchBeat(exchangeOf(['甲']), [lifeOf('甲')], runtime, port, [], undefined, undefined, facts));
  assert.deepEqual(rows.map(row => [row.holder, row.state]), [['甲', 'candidate']]);
  assert.equal(rows[0].candidate.text, '“好。”');
  assert.deepEqual(facts, { runtimeEntered: 1, hostStartAttempts: 1, hostStarted: 1, hostStartUnknown: 0 });
  assert.equal(calls.run.length, 1);
  assert.equal(calls.preflight.length, 1);
});

test('R2-2 dispatchBeat 配置解析失败：本地 entered=1 但宿主启动尝试/确认=0，not-started 消去 unknown', { timeout: 8000 }, async () => {
  const facts = newFacts();
  const { runtime, calls } = beatRuntime(async request => {
    await Promise.resolve(); // 配置解析失败发生在真正启动之前
    request.onHostStart?.('not-started');
    return { status: 'failed', code: 'actor_model_unselected', message: '没有可用的本次模型选择；未发出请求' };
  });
  const rows = ok(await dispatchBeat(exchangeOf(['甲']), [lifeOf('甲')], runtime, portOf().port, [], undefined, undefined, facts));
  assert.deepEqual(rows.map(row => [row.holder, row.state]), [['甲', 'failed']]);
  assert.deepEqual(facts, { runtimeEntered: 1, hostStartAttempts: 0, hostStarted: 0, hostStartUnknown: 0 });
  assert.equal(calls.run.length, 1, '本地运行端确实进入过一次（不能拿它当已启动/已发送）');
});

test('R2-2 dispatchBeat 配置 resolve 等待期间 known-invalid：canStart 复核 false → 零启动、整批 stale、unknown 归零', { timeout: 8000 }, async () => {
  const facts = newFacts();
  const configEntered = deferred();
  const configGate = deferred();
  let alive = true;
  let starts = 0;
  const { runtime, calls } = beatRuntime(async request => {
    configEntered.resolve();
    await configGate.promise;
    alive = false; // 配置解析等待期间，另一根会话 remember 已提交
    const allowed = (await request.canStart?.()) === true;
    if (allowed) {
      starts += 1;
      request.onHostStart?.('start-attempted');
      request.onHostStart?.('started');
      return speakOf(request, '不应启动');
    }
    request.onHostStart?.('not-started');
    return blockedOutcome();
  });
  const { port, calls: portCalls } = portOf({ verify: async () => alive });
  const pending = dispatchBeat(exchangeOf(['甲']), [lifeOf('甲')], runtime, port, [], undefined, undefined, facts);
  await mustHappen(configEntered.promise, pending, '运行端进入配置等待');
  assert.deepEqual(facts, { runtimeEntered: 1, hostStartAttempts: 0, hostStarted: 0, hostStartUnknown: 1 }, '进入运行端但尚未知道宿主是否启动 → unknown');
  configGate.resolve();
  const result = await pending;
  assert.equal(failure(result), 'stale', '复核失效后整批作废，不能交回候选');
  assert.equal(starts, 0, '已知失效绝不得启动');
  assert.equal(calls.run.length, 1);
  assert.equal(calls.preflight.length, 1);
  assert.equal(portCalls.verify, 3, '初次 + 发前 + canStart 重新核活');
  assert.deepEqual(facts, { runtimeEntered: 1, hostStartAttempts: 0, hostStarted: 0, hostStartUnknown: 0 });
});

test('R2-2 dispatchBeat 在途失效：已启动者计数保真；其余经 canStart 不启动、在途 guard 被 abort、当前不补 not-started 以外事件、整批 stale', { timeout: 8000 }, async () => {
  const facts = newFacts();
  const people = ['甲', '乙', '丙'];
  const scene = exchangeOf(people);
  const lives = people.map(lifeOf);
  let alive = true;
  let verifyCalls = 0;
  const confirmedStarts = [];
  const notStarted = [];
  const aStarted = deferred();
  const bEntered = deferred();
  const bConfig = deferred();
  const bNotStated = deferred();
  const cGate = deferred();
  let aSignal;
  let bSignal;
  let cSignal;
  let bSignalAbortedWhenBlocked = null;
  const { runtime, calls } = beatRuntime(request => {
    if (request.actor === '甲') {
      return (async () => {
        aSignal = request.signal;
        const allowed = await request.canStart?.();
        assert.equal(allowed, true);
        request.onHostStart?.('start-attempted');
        request.onHostStart?.('started');
        confirmedStarts.push('甲');
        aStarted.resolve();
        // 已真正启动的演员在途等待；失效后只应丢弃它的迟到回包。
        return await new Promise(resolve => request.signal.addEventListener('abort', () => {
          resolve(speakOf(request, 'LATE_AFTER_STALE'));
        }, { once: true }));
      })();
    }
    if (request.actor === '乙') {
      return (async () => {
        bSignal = request.signal;
        bEntered.resolve();
        await bConfig.promise;
        alive = false; // 配置等待期间已知失效
        const allowed = (await request.canStart?.()) === true;
        bSignalAbortedWhenBlocked = request.signal.aborted;
        request.onHostStart?.('not-started');
        notStarted.push('乙');
        bNotStated.resolve();
        return allowed ? speakOf(request, '不应启动') : blockedOutcome();
      })();
    }
    return (async () => {
      cSignal = request.signal;
      await cGate.promise;
      const allowed = (await request.canStart?.()) === true;
      request.onHostStart?.('not-started');
      notStarted.push('丙');
      return allowed ? speakOf(request, '不应启动') : blockedOutcome();
    })();
  });
  const { port } = portOf({ verify: async () => { verifyCalls += 1; return alive; }, timeoutMs: 300 });
  const pending = dispatchBeat(scene, lives, runtime, port, [], undefined, undefined, facts);
  await mustHappen(aStarted.promise, pending, '甲 已确认启动并等待');
  assert.deepEqual(facts, { runtimeEntered: 3, hostStartAttempts: 1, hostStarted: 1, hostStartUnknown: 2 }, '三人已进入运行端；只有甲确认启动');
  bConfig.resolve();
  await mustHappen(bNotStated.promise, pending, '乙 的 canStart 复核返回 false 并报 not-started');
  assert.equal(bSignalAbortedWhenBlocked, false, '当前触发失效的 run 不得被自己 abort');
  assert.equal(aSignal.aborted, true, '其它在途 guard 应被 abort');
  assert.equal(cSignal.aborted, true, '其余在途 guard 也应被 abort');
  cGate.resolve();
  const result = await pending;
  assert.equal(failure(result), 'stale', '整批 stale，不返回任何部分候选');
  await tick();
  assert.deepEqual(confirmedStarts, ['甲'], '甲 已真实启动，计数保真');
  assert.deepEqual(notStarted.sort(), ['乙', '丙'].sort(), '只有尚未启动且已复核者报 not-started');
  assert.equal(calls.run.length, 3);
  assert.equal(verifyCalls, 6, '初次 + 三人发前 + 甲 canStart + 乙 canStart');
  assert.deepEqual(facts, { runtimeEntered: 3, hostStartAttempts: 1, hostStarted: 1, hostStartUnknown: 0 });
  assert.equal(JSON.stringify(result).includes('LATE_AFTER_STALE'), false, '迟到回包不得采用');
});

test('R2-2 dispatchBeat 在途取消：已启动计数保真；未启动者迟报 not-started 后 unknown 归零；阻止后续且重放零新增', { timeout: 12000 }, async () => {
  const facts = newFacts();
  const people = ['甲', '乙', '丙', '丁'];
  const scene = exchangeOf(people);
  const lives = people.map(lifeOf);
  const ac = new AbortController();
  const aStarted = deferred();
  const bGate = deferred();
  const cGate = deferred();
  const bDone = deferred();
  const cDone = deferred();
  const confirmedStarts = [];
  let aSignal;
  let lateCandidates = 0;
  const { runtime, calls } = beatRuntime(async request => {
    if (request.actor === '甲') {
      aSignal = request.signal;
      const allowed = await request.canStart?.();
      if (allowed !== true) return blockedOutcome();
      request.onHostStart?.('start-attempted');
      request.onHostStart?.('started');
      confirmedStarts.push('甲');
      aStarted.resolve();
      return await new Promise(resolve => request.signal.addEventListener('abort', () => {
        lateCandidates += 1;
        resolve(speakOf(request, 'LATE_AFTER_CANCEL'));
      }, { once: true }));
    }
    const gate = request.actor === '乙' ? bGate : cGate;
    const done = request.actor === '乙' ? bDone : cDone;
    await gate.promise;
    try { await request.canStart?.(); } catch { /* 旧实现无此门；只为修前也能快速失败 */ }
    request.onHostStart?.('not-started');
    done.resolve();
    return blockedOutcome();
  });
  const { port } = portOf({ controller: ac, timeoutMs: 200 });
  const pending = dispatchBeat(scene, lives, runtime, port, [], undefined, undefined, facts);
  await mustHappen(aStarted.promise, pending, '甲 已确认启动');
  await tick();
  assert.deepEqual(facts, { runtimeEntered: 3, hostStartAttempts: 1, hostStarted: 1, hostStartUnknown: 2 }, '甲、乙、丙 进入运行端；丁 尚未进入');
  assert.equal(calls.run.length, 3, '丁 仍在队列，不得进入运行端');
  ac.abort(new Error('scene withdrawn'));
  const rows = ok(await pending);
  assert.deepEqual(rows.map(row => row.holder), people);
  assert.deepEqual(rows.map(row => row.state), ['cancelled', 'cancelled', 'cancelled', 'cancelled']);
  assert.equal(JSON.stringify(rows).includes('LATE_AFTER_CANCEL'), false, '取消后的迟到候选不采用');
  assert.equal(aSignal.aborted, true);
  assert.equal(lateCandidates, 1, '甲 的迟到回包确实落地但被丢弃');
  assert.deepEqual(facts, { runtimeEntered: 3, hostStartAttempts: 1, hostStarted: 1, hostStartUnknown: 2 }, '取消瞬间乙/丙尚未回报 not-started → 仍记未知');
  bGate.resolve();
  await bDone.promise;
  cGate.resolve();
  await cDone.promise;
  await tick();
  assert.deepEqual(facts, { runtimeEntered: 3, hostStartAttempts: 1, hostStarted: 1, hostStartUnknown: 0 }, '迟到的 not-started 只消去相应未知槽');
  assert.deepEqual(confirmedStarts, ['甲']);
  assert.equal(calls.run.length, 3, '取消后丁不得进入运行端');
  // 重放：同一已取消端口再派一次 → 零新增、零运行端进入。
  const replayFacts = newFacts();
  const replay = ok(await dispatchBeat(scene, lives, runtime, port, [], undefined, undefined, replayFacts));
  assert.deepEqual(replay.map(row => row.state), ['cancelled', 'cancelled', 'cancelled', 'cancelled']);
  assert.equal(calls.run.length, 3);
  assert.deepEqual(replayFacts, { runtimeEntered: 0, hostStartAttempts: 0, hostStarted: 0, hostStartUnknown: 0 });
});

test('R2-2 dispatchBeat 在途超时（已 started）：行 timeout、hostStarted 如实保留、迟到回包不用', { timeout: 8000 }, async () => {
  const facts = newFacts();
  const { runtime, calls } = beatRuntime(async request => {
    const allowed = await request.canStart?.();
    if (allowed !== true) return blockedOutcome();
    request.onHostStart?.('start-attempted');
    request.onHostStart?.('started');
    return await new Promise(resolve => request.signal.addEventListener('abort', () => {
      resolve(speakOf(request, 'LATE_AFTER_TIMEOUT'));
    }, { once: true }));
  });
  const { port } = portOf({ timeoutMs: 30 });
  const rows = ok(await dispatchBeat(exchangeOf(['甲']), [lifeOf('甲')], runtime, port, [], undefined, undefined, facts));
  assert.deepEqual(rows.map(row => [row.holder, row.state]), [['甲', 'timeout']]);
  assert.equal(JSON.stringify(rows).includes('LATE_AFTER_TIMEOUT'), false);
  assert.deepEqual(facts, { runtimeEntered: 1, hostStartAttempts: 1, hostStarted: 1, hostStartUnknown: 0 });
  assert.equal(calls.run.length, 1);
});

test('R2-2 dispatchBeat 超时前只发 start-attempted：attempts=1、started=0、unknown=1（不得写成已启动）', { timeout: 8000 }, async () => {
  const facts = newFacts();
  const { runtime } = beatRuntime(async request => {
    const allowed = await request.canStart?.();
    if (allowed !== true) return blockedOutcome();
    request.onHostStart?.('start-attempted');
    return await new Promise(resolve => request.signal.addEventListener('abort', () => resolve(blockedOutcome()), { once: true }));
  });
  const { port } = portOf({ timeoutMs: 30 });
  const rows = ok(await dispatchBeat(exchangeOf(['甲']), [lifeOf('甲')], runtime, port, [], undefined, undefined, facts));
  assert.deepEqual(rows.map(row => row.state), ['timeout']);
  assert.deepEqual(facts, { runtimeEntered: 1, hostStartAttempts: 1, hostStarted: 0, hostStartUnknown: 1 });
});

test('R2-2 dispatchBeat 超时时配置解析尚未回来：本地 entered 但宿主启动未知；迟到 not-started 后 unknown 归零、零启动', { timeout: 8000 }, async () => {
  const facts = newFacts();
  const entered = deferred();
  const configGate = deferred();
  const done = deferred();
  let starts = 0;
  const { runtime, calls } = beatRuntime(async request => {
    entered.resolve();
    await configGate.promise;
    let allowed = false;
    try { allowed = (await request.canStart?.()) === true; } catch { allowed = false; }
    request.onHostStart?.('not-started');
    done.resolve();
    if (allowed) {
      starts += 1;
      return speakOf(request, '不应启动');
    }
    return blockedOutcome();
  });
  const { port } = portOf({ timeoutMs: 30 });
  const pending = dispatchBeat(exchangeOf(['甲']), [lifeOf('甲')], runtime, port, [], undefined, undefined, facts);
  await mustHappen(entered.promise, pending, '进入运行端并等待配置解析');
  const rows = ok(await pending);
  assert.deepEqual(rows.map(row => row.state), ['timeout']);
  assert.deepEqual(facts, { runtimeEntered: 1, hostStartAttempts: 0, hostStarted: 0, hostStartUnknown: 1 }, '配置未回、未确认也未否定启动 → 未知');
  configGate.resolve();
  await done.promise;
  await tick();
  assert.deepEqual(facts, { runtimeEntered: 1, hostStartAttempts: 0, hostStarted: 0, hostStartUnknown: 0 });
  assert.equal(starts, 0);
  assert.equal(calls.run.length, 1);
  assert.equal(JSON.stringify(rows).includes('不应启动'), false);
});

test('R2-2 dispatchBeat 事件重复/迟到/逆序：不重复累计、不回退；返回后重放 started/not-started 不再变', { timeout: 8000 }, async () => {
  const facts = newFacts();
  let captured;
  const { runtime } = beatRuntime(async request => {
    captured = request;
    const allowed = await request.canStart?.();
    if (allowed !== true) return blockedOutcome();
    request.onHostStart?.('start-attempted');
    request.onHostStart?.('start-attempted');
    request.onHostStart?.('started');
    request.onHostStart?.('started');
    request.onHostStart?.('not-started'); // 逆序：已 started 后不得回退成未启动
    return silentOf(request);
  });
  const rows = ok(await dispatchBeat(exchangeOf(['甲']), [lifeOf('甲')], runtime, portOf().port, [], undefined, undefined, facts));
  assert.deepEqual(rows.map(row => row.state), ['silent']);
  assert.deepEqual(facts, { runtimeEntered: 1, hostStartAttempts: 1, hostStarted: 1, hostStartUnknown: 0 });
  captured.onHostStart?.('started');
  captured.onHostStart?.('start-attempted');
  captured.onHostStart?.('not-started');
  await tick();
  assert.deepEqual(facts, { runtimeEntered: 1, hostStartAttempts: 1, hostStarted: 1, hostStartUnknown: 0 }, '重复/迟到/逆序事件不得回退或重复计数');
});

test('R2-2 dispatchBeat 旧替身不发任何事件 → unknown=1（不冒称已启动/未启动）；不传 facts 的旧 7 参调用 request 形状与行结果不变', { timeout: 8000 }, async () => {
  const facts = newFacts();
  const { runtime, calls } = beatRuntime(async request => silentOf(request));
  const rows = ok(await dispatchBeat(exchangeOf(['甲']), [lifeOf('甲')], runtime, portOf().port, [], undefined, undefined, facts));
  assert.deepEqual(rows.map(row => row.state), ['silent']);
  assert.deepEqual(facts, { runtimeEntered: 1, hostStartAttempts: 0, hostStarted: 0, hostStartUnknown: 1 }, '旧替身完全不发事件 → 本地无法证明启动情况');
  assert.deepEqual(Object.keys(calls.run[0]).sort(), ['actor', 'canStart', 'onHostStart', 'packet', 'prompt', 'signal', 'timeoutMs'], '带 facts 的新调用才附带 canStart/onHostStart');
  const legacy = ok(await dispatchBeat(exchangeOf(['甲']), [lifeOf('甲')], runtime, portOf().port));
  assert.deepEqual(legacy.map(row => [row.holder, row.state]), [['甲', 'silent']], '旧 7 参调用仍按原样返回行');
  assert.deepEqual(Object.keys(calls.run[1]).sort(), ['actor', 'packet', 'prompt', 'signal', 'timeoutMs'], '旧 7 参调用的 request 形状逐字不变');
  assert.equal(calls.run.length, 2);
});

test('R2-2 dispatchBeat 同一 facts 连续两批累计（openBeat 两拍语义）：追加不清零、每次 run 各占一槽', { timeout: 8000 }, async () => {
  const facts = newFacts();
  let starts = 0;
  const { runtime, calls } = beatRuntime(async request => {
    const allowed = await request.canStart?.();
    if (allowed !== true) return blockedOutcome();
    starts += 1;
    request.onHostStart?.('start-attempted');
    request.onHostStart?.('started');
    return silentOf(request);
  });
  ok(await dispatchBeat(exchangeOf(['甲']), [lifeOf('甲')], runtime, portOf().port, [], undefined, undefined, facts));
  assert.deepEqual(facts, { runtimeEntered: 1, hostStartAttempts: 1, hostStarted: 1, hostStartUnknown: 0 });
  ok(await dispatchBeat(exchangeOf(['甲']), [lifeOf('甲')], runtime, portOf().port, [], undefined, undefined, facts));
  assert.deepEqual(facts, { runtimeEntered: 2, hostStartAttempts: 2, hostStarted: 2, hostStartUnknown: 0 }, '第二批必须追加，不能覆盖第一批');
  assert.equal(starts, 2);
  assert.equal(calls.run.length, 2);
});

test('R2-2 dispatchBeat 运行端异常且无事件：行 failed，宿主启动仍在未知、不冒称未启动；错误文本不外传', { timeout: 8000 }, async () => {
  const facts = newFacts();
  const { runtime } = beatRuntime(async () => { throw new Error('RUNTIME_SECRET'); });
  const rows = ok(await dispatchBeat(exchangeOf(['甲']), [lifeOf('甲')], runtime, portOf().port, [], undefined, undefined, facts));
  assert.deepEqual(rows.map(row => [row.holder, row.state]), [['甲', 'failed']]);
  assert.deepEqual(facts, { runtimeEntered: 1, hostStartAttempts: 0, hostStarted: 0, hostStartUnknown: 1 });
  assert.equal(JSON.stringify(rows).includes('RUNTIME_SECRET'), false);
});

test('R2-2 dispatchBeat 预检失败不进入运行端：facts 保持全零（本地 entered 也不得虚报）', { timeout: 8000 }, async () => {
  const facts = newFacts();
  const { runtime, calls } = beatRuntime(async request => silentOf(request), {
    preflight: () => ({ ok: false, code: 'actor_isolation_unverified', message: '未核' }),
  });
  const rows = ok(await dispatchBeat(exchangeOf(['甲']), [lifeOf('甲')], runtime, portOf().port, [], undefined, undefined, facts));
  assert.deepEqual(rows.map(row => [row.holder, row.state]), [['甲', 'unverified']]);
  assert.deepEqual(facts, { runtimeEntered: 0, hostStartAttempts: 0, hostStarted: 0, hostStartUnknown: 0 });
  assert.equal(calls.run.length, 0);
  assert.equal(calls.preflight.length, 1);
});

/* ------------------------------------------------------------------ */
/* 三、openBeat 会话接线：第 8 参 facts 累计 + dispatched/dispatchFacts  */
/*     （接线代码属 r2-actor；本线只验证自己产出的计数被如实读出）       */
/* ------------------------------------------------------------------ */

function sessionAccess(people, runtime) {
  const ac = new AbortController();
  let issued = 0;
  return {
    book: { opening: 'entry-no-chapter', carry: [] },
    scene: {
      request: {
        atlas: { edition: { ...EDITION }, places: [PLACE], roads: [] },
        past: { edition: { ...EDITION }, through: THROUGH, initial: {}, rules: [], facts: [], notices: [] },
        cast: people.map(id => ({ id, born: 1, stays: [{ place: PLACE, start: 1, end: THROUGH + 50 }], details: [] })),
        author: { edition: { ...EDITION }, protagonist: people[0], locked: [], delegated: [], reserved: [] },
        exchange: exchangeOf(people),
      },
      lives: people.map(lifeOf),
      writer: { protagonist: people[0], locked: [], delegated: [], reserved: [], local: [], partial: false },
    },
    runtime,
    issue: () => `S-${++issued}`,
    verify: async () => true,
    signal: ac.signal,
    timeoutMs: 500,
  };
}

test('R2-2 openBeat 会话接线：配置失败 dispatched=0、hostSend=not-sent；成功 dispatched=hostStarted；dispatchFacts 只读不可枚举；first 重放/close 零新增', { timeout: 8000 }, async () => {
  // 配置失败：本地进入 1 次，但宿主启动尝试/确认 0 次 → 已知未启动即未发送；计费仍 unknown。
  {
    const runtime = {
      async preflight() { return { ok: true, provider: PROVIDER, isolation: 'declared-fresh' }; },
      async run(request) {
        await Promise.resolve();
        request.onHostStart?.('not-started');
        return { status: 'failed', code: 'actor_model_unselected', message: '没有可用的本次模型选择；未发出请求' };
      },
    };
    const beat = ok(openBeat(sessionAccess(['甲'], runtime)));
    assert.deepEqual(Object.keys(beat).sort(), ['carryFor', 'close', 'first', 'next'], '旧四方法枚举语义不变（新方法不可枚举）');
    assert.equal(Object.isFrozen(beat), true);
    assert.equal(Object.hasOwn(beat, 'dispatchFacts'), true);
    assert.equal(Object.hasOwn(beat, 'dispatched'), true);
    assert.equal(beat.dispatched(), 0);
    assert.deepEqual(
      { ...beat.dispatchFacts() },
      { runtimeEntered: 0, hostStartAttempts: 0, hostStarted: 0, hostStartUnknown: 0, hostSend: 'not-sent', billed: 'unknown' },
    );
    const first = ok(await beat.first());
    assert.deepEqual(first.rows.map(row => [row.actor, row.state]), [['甲', 'failed']]);
    assert.equal(beat.dispatched(), 0, 'dispatched = 已确认启动的宿主次数，不是本地 run 次数');
    assert.deepEqual(
      { ...beat.dispatchFacts() },
      { runtimeEntered: 1, hostStartAttempts: 0, hostStarted: 0, hostStartUnknown: 0, hostSend: 'not-sent', billed: 'unknown' },
      '本地进入 1 次、宿主启动/发送证据均为 0，计费未知',
    );
    assert.equal(Object.isFrozen(beat.dispatchFacts()), true);
    const before = JSON.stringify(beat.dispatchFacts());
    assert.equal(failure(await beat.first()), 'blocked', 'first 重放被 blocked，不再派发');
    beat.close();
    assert.equal(JSON.stringify(beat.dispatchFacts()), before, '重放/close 不新增、不清零');
  }
  // 正常一人成功：dispatched = hostStarted；hostSend 只到 unknown（本地不能证明实际发送/计费）。
  {
    let runCount = 0;
    const runtime = {
      async preflight() { return { ok: true, provider: PROVIDER, isolation: 'declared-fresh' }; },
      async run(request) {
        runCount += 1;
        const allowed = await request.canStart?.();
        if (allowed !== true) return blockedOutcome();
        request.onHostStart?.('start-attempted');
        request.onHostStart?.('started');
        return silentOf(request);
      },
    };
    const beat = ok(openBeat(sessionAccess(['甲'], runtime)));
    const first = ok(await beat.first());
    assert.deepEqual(first.rows.map(row => [row.actor, row.state]), [['甲', 'silent']]);
    assert.equal(runCount, 1);
    assert.equal(beat.dispatched(), 1);
    assert.deepEqual(
      { ...beat.dispatchFacts() },
      { runtimeEntered: 1, hostStartAttempts: 1, hostStarted: 1, hostStartUnknown: 0, hostSend: 'unknown', billed: 'unknown' },
    );
    assert.equal(failure(await beat.first()), 'blocked');
    assert.equal(runCount, 1, '重放不新增 runtime.run');
    beat.close();
    assert.equal(beat.dispatched(), 1, 'close 不清零');
    assert.equal(runCount, 1);
    assert.deepEqual(
      { ...beat.dispatchFacts() },
      { runtimeEntered: 1, hostStartAttempts: 1, hostStarted: 1, hostStartUnknown: 0, hostSend: 'unknown', billed: 'unknown' },
    );
  }
});
