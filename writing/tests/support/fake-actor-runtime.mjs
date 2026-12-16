/**
 * F3–F5 测试替身：确定性演员运行时与材料端口。
 *
 * 这是离线夹具，不是原生子会话；用它验证请求边界、调度与投递，
 * 输出里一律标 `isolation: 'declared-fresh'` 且 `requestVerified: true`，
 * 但测试结论只写「夹具内通过」，不冒充真实模型回包。
 */

import { createHash, randomUUID } from 'node:crypto';

const sha = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;

/**
 * 按 actor 给出回包。
 * @param options.responses actor -> 回包对象/函数/队列
 * @param options.preflight 预检结果，默认通过
 * @param options.delay 每个请求的延迟（毫秒）
 * @param options.hang 永不返回；由调用方取消或时限结束
 */
export function createFakeActorRuntime({ responses = {}, preflight, delay = 0, hang = false } = {}) {
  const calls = [];
  const runtime = {
    calls,
    async preflight() {
      if (preflight !== undefined) return typeof preflight === 'function' ? preflight() : preflight;
      return { ok: true, provider: 'fake-spawn', isolation: 'declared-fresh', note: '测试替身，不代表原生已连' };
    },
    async run(request) {
      calls.push(request);
      const startedAt = new Date().toISOString();
      const base = {
        actor: request.actor,
        childSessionId: randomUUID(),
        provider: 'fake-spawn',
        model: { provider: 'fake', model: 'fake-model' },
        isolation: 'declared-fresh',
        requestVerified: true,
        toolNames: ['structured_output'],
        finalMessage: request.prompt,
        promptSha256: sha(request.prompt),
        startedAt,
        endedAt: startedAt,
      };
      if (hang) {
        return await new Promise(resolve => {
          request.signal.addEventListener('abort', () => resolve({
            status: 'cancelled', code: 'actor_cancelled', message: '取消', evidence: base,
          }), { once: true });
        });
      }
      if (delay > 0) {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(resolve, delay);
          request.signal.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(new Error('aborted'));
          }, { once: true });
        }).catch(() => undefined);
        if (request.signal.aborted) {
          return { status: 'cancelled', code: 'actor_cancelled', message: '取消', evidence: base };
        }
      }
      const plan = responses[request.actor];
      const value = typeof plan === 'function' ? await plan(request) : Array.isArray(plan) ? plan.shift() : plan;
      if (value === undefined) return { status: 'failed', code: 'actor_no_response', message: '替身没有准备回包', evidence: base };
      if (value.kind === 'failed') return { status: 'failed', code: value.code, message: value.message, evidence: base };
      if (value.kind === 'timeout') return { status: 'timeout', code: 'actor_timeout', message: '超时', evidence: base };
      return { status: 'candidate', structured: value, evidence: { ...base, endedAt: new Date().toISOString() } };
    },
  };
  return runtime;
}

/** 一位人物的材料；默认只有一条亲历。 */
export function createFakeMaterials(byActor = {}) {
  const loads = [];
  return {
    loads,
    async load({ actor }) {
      loads.push(actor);
      const value = byActor[actor];
      if (value === undefined) {
        return { ok: true, knowledge: [{ text: `${actor}记得自己当时在场。`, acquisition: 'witnessed', belief: 'believes', memory: 'remembers' }], relationships: [] };
      }
      if (value.kind === 'missing') return { ok: false, code: value.code ?? 'no_material', message: value.message ?? `${actor}没有可用材料` };
      return { ok: true, knowledge: value.knowledge ?? [], relationships: value.relationships ?? [] };
    },
  };
}

/** 从最终请求里取出材料包 JSON。 */
export function packetOf(call) {
  const marker = '仅使用下面的本角色材料：\n';
  const index = call.prompt.indexOf(marker);
  if (index < 0) throw new Error('请求里没有材料包标记');
  return JSON.parse(call.prompt.slice(index + marker.length));
}
