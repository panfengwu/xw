/**
 * 全线 04 R2 C 线｜启动闸口与历史/当次计数断言辅助（仅 full04-r2-c-* 与 R1 inflight 修正用）。
 * 纯测试夹具：不改 production、不读内部实现，只通过宿主服务上的可控 Promise gate 定位
 * “进入本地运行端之后、最后一次启动复核之前”的关口（不靠 sleep、不编码读源次数）。
 */
import assert from 'node:assert/strict';

/**
 * 包装 `agentPresets.resolve`（每次 preflight 的必经点）：
 *  - 第二拍 dispatch 先做 3 次预检（resolve #1-3）；
 *  - 随后每个 runtime.run 内再 preflight（resolve #4-6）。
 * onCall(n) 返回 Promise 时挂起该次 resolve；返回 undefined 即放行。
 */
export function interceptPresetResolve(stage, onCall) {
  const presets = stage.host.services.get('agentPresets');
  assert.ok(presets !== undefined && typeof presets.resolve === 'function', '宿主应有 agentPresets.resolve');
  const original = presets.resolve.bind(presets);
  const control = { calls: 0 };
  presets.resolve = async id => {
    control.calls += 1;
    await onCall(control.calls);
    return original(id);
  };
  return control;
}

/** 造一个“第二拍在 run-preflight 处挂起/放行”的闸口：blockedCount 达到时回调。 */
export function makeRunPreflightGate({ allow = 0, block = 3 } = {}) {
  const allBlocked = Promise.withResolvers();
  const release = Promise.withResolvers();
  let blocked = 0;
  return {
    allBlocked: allBlocked.promise,
    release: () => release.resolve(),
    onCall: async n => {
      if (n <= 3 + allow) return;
      blocked += 1;
      if (blocked === block) allBlocked.resolve();
      await release.promise;
    },
  };
}

/**
 * 两拍成功后的历史/当次分列断言（R1 已知格式）：
 * 本场累计 X；第一拍 X1；此前第二拍 X2；本次新增 0 次。
 * 只用于确认“前次归历史、此次0”，绝不把总量当第一拍。
 */
export function assertHistorySplit(message, expected, label = '') {
  const {
    totalEntered, totalStarted, firstEntered, firstStarted, prevEntered, prevStarted,
  } = expected;
  for (const token of [
    `本场累计：进入本地运行端 ${totalEntered} 次；宿主演员启动 ${totalStarted} 次`,
    `第一拍：进入本地运行端 ${firstEntered} 次；宿主演员启动 ${firstStarted} 次`,
    `此前第二拍：进入本地运行端 ${prevEntered} 次；宿主演员启动 ${prevStarted} 次`,
    '本次新增 0 次',
    '实际计费未知',
  ]) {
    assert.ok(message.includes(token), `${label}：应含历史/当次分列「${token}」：${message}`);
  }
  assert.equal(message.includes('本次第二拍新增'), false,
    `${label}：此次未尝试第二拍，前次不得仍写“本次第二拍新增”：${message}`);
  assert.equal(message.includes('本场第一拍累计'), false,
    `${label}：不得把本场累计当第一拍累计：${message}`);
  assert.equal(new RegExp(`第一拍[^。！\\n]*${totalEntered}`, 'u').test(message), false,
    `${label}：第一拍同句不得出现更大累计数：${message}`);
}

/** 真实在途首个失败回执的当次增量：只核对“本次第二拍新增”这一档。 */
export function assertCurrentSecondIncrement(message, { entered, started }, label = '') {
  const startedText = started > 0
    ? `宿主演员启动 ${started} 次`
    : '宿主演员启动 0 次（未发送）';
  assert.ok(message.includes(`本次第二拍新增：进入本地运行端 ${entered} 次；${startedText}`),
    `${label}：首个失败应如实报本次第二拍新增 ${entered}/${started}：${message}`);
  assert.equal(message.includes('本场第一拍累计：进入本地运行端 6 次'), false,
    `${label}：不得把本次/累计写成第一拍累计：${message}`);
}

/** 首个失败后，同 callId 重放必须原样返回旧回执；新 callId 不得获得旧回执。 */
export function assertReplayIsFrozen(firstReceipt, replayReceipt, label = '') {
  assert.deepEqual(replayReceipt, firstReceipt, `${label}：同 callId 重放应原样返回旧回执`);
}
