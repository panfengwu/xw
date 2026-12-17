import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { bindSingleProject, entriesA, P01, P02, P03 } from './support/bound-beat-fixture.mjs';

const invoke = (s, action, sceneId) => s.call('writing_actor_stage', { action, sceneId });
async function open(s, ...actors) {
  const result = await s.call('writing_actor_stage', {
    action: 'open', trialTaskId: s.binding.trialTaskId,
    scene: { location: 'R', participants: actors.map(holder => ({ holder, feedback: 'now' })) },
  });
  assert.equal(result.ok, true, result.code);
  return result.scene.sceneId;
}

function assertDiscarded(result) {
  assert.equal(result.ok, false);
  assert.equal(result.code, 'stage_late_receipt');
  assert.equal(result.requestsSent, true);
  assert.equal(result.rows, undefined);
  assert.equal(result.evidence, undefined);
}

// 运行端返回 Promise 之前可以同步触发场景清理。已经启动的和仍在等启动的要分开处理。
for (const [label, stopAt, mode, expected] of [
  ['首人同步撤场', P01, 'withdraw', [P01]],
  ['第二人同步关闭', P02, 'dispose', [P01, P02]],
  ['微任务撤场时三人已启动', P01, 'microtask', [P01, P02, P03]],
]) {
  test(`绑定首拍：${label}，不向已撤场的运行端续发，也不交出迟到候选`, async t => {
    const s = await bindSingleProject(t, {
      entries: entriesA(), responses: { [P01]: { outcome: 'speak', text: 'LATE' } },
    });
    const id = await open(s, P01, P02, P03);
    const run = s.runtime.run.bind(s.runtime);
    let withdrawn;
    const stop = () => {
      if (mode === 'dispose') s.actor.dispose();
      else withdrawn = invoke(s, 'withdraw', id);
    };
    s.runtime.run = request => {
      const response = run(request);
      if (request.actor === stopAt) {
        if (mode === 'microtask') queueMicrotask(stop);
        else stop();
      }
      return response;
    };
    assertDiscarded(await invoke(s, 'dispatch', id));
    if (withdrawn) assert.equal((await withdrawn).ok, true);
    assert.equal((await invoke(s, 'dispatch', id)).ok, false);
    assert.deepEqual(s.runtime.calls.map(request => request.actor), expected);
    assert.ok(s.runtime.calls.every(request => request.signal.aborted));
  });
}

test('绑定首拍：同步撤场不等待慢回包，另一场可使用唯一的并发名额', async t => {
  const late = Promise.withResolvers();
  const withdrawn = Promise.withResolvers();
  const s = await bindSingleProject(t, {
    entries: entriesA(), maxConcurrent: 1,
    responses: {
      [P01]: () => {
        withdrawn.resolve(invoke(s, 'withdraw', first));
        return late.promise;
      },
      [P03]: { outcome: 'silent' },
    },
  });
  const first = await open(s, P01);
  const other = await open(s, P03);
  const pending = invoke(s, 'dispatch', first);
  let next;
  try {
    assert.equal((await withdrawn.promise).ok, true);
    await setImmediate(); // 只让已排队的取消与 finally 收尾；不等待运行端主动返回。
    next = await invoke(s, 'dispatch', other);
  } finally {
    late.resolve({ outcome: 'speak', text: 'LATE' });
  }
  assertDiscarded(await pending);
  assert.equal(next.ok, true, next.code);
  assert.equal(next.rows[0].status, 'silent');
  assert.deepEqual(s.runtime.calls.map(request => request.actor), [P01, P03]);
});
