/**
 * A 线（全线 04）测试支撑：只组合现有公开入口与旧合成替身。
 *
 * 不读任务包、不读真实作品、不联网、不调用真实模型；所有书、正文、目录与
 * 作者回答都由测试现场临时生成。这里不预写版本、不预选卡、不伪造回执。
 */
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { markActorObserved } from '../../dist/adapters/desktop/actor-binding.js';
import { actorPresetDocument } from './fake-native-host.mjs';
import {
  ANSWERS,
  QUESTIONS,
  createBook,
  rememberFirst,
  serializeTable,
  sha,
} from './continuity-harness.mjs';

export const FULL04_C = 'writing_trial_chapter';
export const FULL04_P = 'writing_trial_progress';
export const FULL04_O = 'writing_opening_trial';

/** 已观测的 A1 完整空模板（11 键）。顺序不参与兼容判定。 */
export const A1_TEMPLATE_04 = Object.freeze({
  action: 'start',
  chapterTitle: '',
  deliveries: [],
  draftId: '',
  findings: [],
  projectDir: '',
  retain: [],
  selected: [],
  summary: '',
  text: '',
  verdict: 'pass',
});

/** A1 的新副本；patch 覆盖，remove 删除（只用于负例）。 */
export function a1Template04(patch = {}, remove = []) {
  const copy = structuredClone(A1_TEMPLATE_04);
  Object.assign(copy, patch);
  for (const key of remove) delete copy[key];
  return copy;
}

export function sha04(value) {
  return `sha256:${createHash('sha256').update(value, 'utf8').digest('hex')}`;
}

/** 业务状态快照：只观察真实替身后端/公开投影，不触碰实现内部。 */
export function snapshot04(fx) {
  const table = JSON.stringify(serializeTable(fx.backend));
  return {
    opens: fx.backend.opens.count,
    asks: fx.host.asks.length,
    progressRows: fx.backend.rowsOf(FULL04_P).size,
    cards: fx.chapterCards().length,
    tableSha256: sha04(table),
  };
}

/** 拒绝/失败不得新增存储打开、作者提问、进度行、卡片，也不得改存储表。 */
export function assertNoBusinessChange04(before, after, label = '') {
  assert.equal(after.opens, before.opens, `${label}: 不应新增存储打开`);
  assert.equal(after.asks, before.asks, `${label}: 不应新增作者提问`);
  assert.equal(after.progressRows, before.progressRows, `${label}: 进度行数不应变化`);
  assert.equal(after.cards, before.cards, `${label}: 不应新增展示卡`);
  assert.equal(after.tableSha256, before.tableSha256, `${label}: 替身存储表不应变化`);
}

export async function attempt04(fn) {
  try {
    return { threw: false, value: await fn() };
  } catch (error) {
    return { threw: true, name: error?.name ?? 'Error', message: String(error?.message ?? error) };
  }
}

/** 非法参数可安全抛错，其余必须是只含 ok/code/message 的业务失败。 */
export function assertRejected04(outcome, label = '') {
  if (outcome.threw === true) return outcome;
  const value = outcome.value;
  assert.ok(value !== null && typeof value === 'object', `${label}: 应被拒绝，实际 ${JSON.stringify(value)}`);
  assert.equal(value.ok, false, `${label}: 应被拒绝，实际 ok=${JSON.stringify(value.ok)}`);
  assert.deepEqual(Object.keys(value).sort(), ['code', 'message', 'ok'], `${label}: 失败只应含 ok/code/message`);
  assert.equal(typeof value.code, 'string');
  assert.match(value.code, /^trial_progress_/u);
  assert.equal(typeof value.message, 'string');
  assert.ok(value.message.length > 0);
  return outcome;
}

export function assertThrowsToolArgs04(outcome, label = '') {
  assert.equal(outcome.threw, true, `${label}: 应抛 ToolArgsError，实际 ${JSON.stringify(outcome.value)}`);
  assert.equal(outcome.name, 'ToolArgsError', `${label}: 应为 ToolArgsError，实际 ${String(outcome.name)}`);
  assert.equal(typeof outcome.message, 'string');
  assert.ok(outcome.message.length > 0, `${label}: 拒绝说明不能为空`);
  return outcome;
}

/** 真实公开入口：prepare → review(pass) → preview → remember；只有一支合成首章。 */
export async function preparedBook04(t, options = {}) {
  const fx = await createBook(t);
  fx.first = options.first ?? `合成首章_${randomUUID()}。\n`;
  await rememberFirst(fx);
  return fx;
}

/** 在同一工作区的子目录里，经公开入口再建一本独立的合成书。 */
export async function rememberSubBook04(fx, directory, text) {
  await mkdir(join(fx.root, directory));
  const prepared = await fx.opening('prepare', {
    projectDir: directory,
    chapterTitle: '分卷首章',
    text,
  });
  assert.equal(prepared.ok, true, `子目录 prepare 失败：${JSON.stringify(prepared)}`);
  const ref = { projectDir: directory, draftId: prepared.draftId, revision: prepared.revision };
  const reviewed = await fx.opening('review', {
    ...ref,
    verdict: 'pass',
    summary: '合成核读：与这一版全文逐字核对。',
    findings: [],
  });
  assert.equal(reviewed.ok, true, `子目录 review 失败：${JSON.stringify(reviewed)}`);
  const shown = await fx.opening('preview', ref);
  assert.equal(shown.ok, true, `子目录 preview 失败：${JSON.stringify(shown)}`);
  fx.answer(QUESTIONS.consent, ANSWERS.remember);
  const remembered = await fx.progress('remember', { projectDir: directory });
  assert.equal(remembered.ok, true, `子目录 remember 失败：${JSON.stringify(remembered)}`);
  return { directory, text, revision: prepared.revision };
}

/** 由题面选择唯一符合条件的选项（不使用序号/隐藏来源）。 */
export function chooseByTitle04(fx, title) {
  fx.answer(QUESTIONS.pick, label => label.includes(title));
}

export function chapterTrace04(fx) {
  return fx.trace()
    .filter(row => row.name === FULL04_C)
    .map(row => ({ action: row.args?.action, isError: row.isError === true }));
}

export function progressResumeText04(fx, text) {
  assert.equal(text, fx.first);
  return fx.progress('resume');
}

/**
 * 给普通续章入口装现有离线演员替身（与旧 continuity-live 测试同形）：
 * 只有 P01 发言，另两人沉默；不接真实模型、不联网。
 */
export function installFakeActors04(fx, agent) {
  const packets = [];
  agent.session.requestHeader = () => ({ config: { provider: 'test', model: 'stub' } });
  agent.options = { provider: 'test', model: 'stub' };
  fx.host.services.set('agentPresets', {
    resolve: async id => ({ id }),
    readDocument: async id => ({ agentPreset: id, content: actorPresetDocument() }),
    register: async () => async () => {},
  });
  fx.host.services.set('llm', { resolveCallConfig: async config => ({ ...config }) });
  fx.host.services.set('subagents', {
    getProvider: name => name === 'spawn' ? {
      name,
      inheritsParentContext: false,
      capabilities: { agentOptions: true, agentPreset: true, outputSchema: true, depthLimit: true },
    } : undefined,
    async startActivation(spec) {
      const prompt = spec.prompt[0].text;
      const packet = JSON.parse(prompt.slice(prompt.indexOf('{')));
      packets.push(packet);
      markActorObserved(spec.childId, ['structured_output']);
      const structured = packet.actor === 'P01'
        ? { outcome: 'speak', text: 'P01_A04_SYNTH_LINE', privateNote: 'A04_PRIVATE_NOTE' }
        : { outcome: 'silent', text: '' };
      return {
        childId: spec.childId,
        name: 'actor-child',
        messageId: `M${packets.length}`,
        result: Promise.resolve({ stopReason: 'completed', structured }),
        async dispose() {},
      };
    },
  });
  return packets;
}

export { ANSWERS, QUESTIONS, sha, serializeTable };
