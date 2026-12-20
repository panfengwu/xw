/**
 * 全线 04B 主控黑盒夹具（只读复用既有 a1a 宿主替身；不改任何旧 support）。
 *
 * 与 entry-scene-r2-harness 的 makeStage 同源，但允许传入普通预设的 scenePrep 开关，
 * 并记录 `writing_scene_prep` 调用与作者问答。素材全为测试内合成短句。
 */
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { apply } from '../../dist/adapters/desktop/plugin.js';
import { markActorObserved } from '../../dist/adapters/desktop/actor-binding.js';
import { createA1aBackend, createA1aHost } from './a1a-host.mjs';
import { actorPresetDocument } from './fake-native-host.mjs';
import {
  CANCEL, confirmLabel, cancelLabel, labelsOf, singleQuestion,
} from './entry-scene-r2-harness.mjs';

export const PREP = 'writing_scene_prep';
export const ENTRY = 'writing_entry_scene';
export const OPEN = 'writing_opening_trial';
export const BOOK = 'writing_trial_progress';
export const CHAPTER = 'writing_trial_chapter';

export const PREP_READ_CONFIRM = '允许只读这份资料';
export const PREP_BRIEF_CONFIRM = '使用本场备料';
export const ENTRY_READ_CONFIRM = '允许只读这份资料';
export const ENTRY_BRIEF_CONFIRM = '使用本场开场提案';
export const ACTORS_CONFIRM = '允许本场试演';

/** 与 cordis.patch.yml 的普通 writing 预设一致（加 04B 的 scenePrep）。 */
export const CORE_CONFIG = Object.freeze({
  openingTrial: true, trialProgress: true, trialChapter: true,
  formalCard: true, entryScene: true, scenePrep: true,
  omitTools: ['writing_adopt'],
});

function normalizeReply(reply) {
  if (reply !== null && typeof reply === 'object' && reply.__result !== undefined) return reply.__result;
  if (reply !== null && typeof reply === 'object' && reply.__stopReason !== undefined) {
    return { stopReason: reply.__stopReason, structured: reply.__structured };
  }
  return { stopReason: 'completed', structured: reply };
}

export async function makeCoreStage(t, configOverride = {}) {
  const root = await mkdtemp(join(tmpdir(), 'full04b-core-'));
  const backend = createA1aBackend();
  const host = createA1aHost({ root, backend });
  apply(host.ctx, { ...CORE_CONFIG, ...configOverride });

  const stage = {
    root, backend, host,
    answers: [],
    answerErrors: [],
    ledger: [],
    starts: [],
    prompts: [],
    resolveCalls: [],
    replies: [],
    actorReply: async () => ({ outcome: 'silent', text: '' }),
    rawSeq: 0,
    agents: new Map(),
  };

  stage.agent = (id = 's1') => {
    let agent = stage.agents.get(id);
    if (agent === undefined) {
      agent = host.agent(id);
      agent.session.requestHeader = () => ({ config: { provider: 'test', model: 'stub' } });
      agent.options = { provider: 'test', model: 'stub' };
      stage.agents.set(id, agent);
    }
    return agent;
  };

  host.services.set('agentPresets', {
    resolve: async id => ({ id }),
    readDocument: async id => ({ agentPreset: id, content: actorPresetDocument() }),
    register: async () => async () => {},
  });
  host.services.set('llm', {
    async resolveCallConfig(config) {
      const call = { n: stage.resolveCalls.length + 1, config: { ...config } };
      stage.resolveCalls.push(call);
      return { ...config };
    },
  });
  host.services.set('subagents', {
    getProvider: name => (name === 'spawn' ? {
      name,
      inheritsParentContext: false,
      capabilities: { agentOptions: true, agentPreset: true, outputSchema: true, depthLimit: true },
    } : undefined),
    async startActivation(spec) {
      const prompt = spec.prompt[0].text;
      let packet = {};
      try { packet = JSON.parse(prompt.slice(prompt.indexOf('{'))); } catch { /* 包解析失败仍记原文 */ }
      const call = { n: stage.starts.length + 1, actor: packet.actor, packet, prompt, childId: spec.childId };
      stage.starts.push(call);
      stage.prompts.push(prompt);
      stage.ledger.push({ kind: 'startActivation', n: call.n, actor: call.actor });
      const reply = stage.actorReply(packet, call);
      if (!(reply !== null && typeof reply === 'object' && reply.__unobserved === true)) {
        markActorObserved(spec.childId, ['structured_output']);
      }
      const result = Promise.resolve(reply).then(raw => {
        stage.replies.push({ n: call.n, actor: call.actor, reply: raw });
        stage.ledger.push({ kind: 'actorReply', n: call.n, actor: call.actor });
        return normalizeReply(raw);
      });
      return { childId: spec.childId, name: 'actor-child', messageId: `M${call.n}`, result, async dispose() {} };
    },
  });

  stage.throwAnswerErrors = () => {
    if (stage.answerErrors.length > 0) throw stage.answerErrors.shift();
  };

  stage.queue = (questionId, selector) => {
    host.answer(async request => {
      try {
        const question = singleQuestion(request);
        assert.equal(question.id, questionId, `问题 id 应为 ${questionId}`);
        const labels = labelsOf(question);
        let label;
        if (typeof selector === 'function') label = selector(question, labels);
        else if (selector === undefined) label = confirmLabel(question);
        else label = selector;
        assert.ok(labels.includes(label), `题面没有选项 ${JSON.stringify(label)}；实际 ${JSON.stringify(labels)}`);
        stage.answers.push({ questionId, selected: label });
        stage.ledger.push({ kind: 'authorAnswer', questionId, selected: label });
        return { selected: [label] };
      } catch (error) {
        stage.answerErrors.push(error);
        throw error;
      }
    });
  };
  stage.queueConfirm = questionId => stage.queue(questionId, question => confirmLabel(question));
  stage.queueCancel = questionId => stage.queue(questionId, question => cancelLabel(question));

  stage.call = async (name, args, agent = stage.agent('s1')) => {
    const record = {
      kind: 'tool', name, action: args?.action,
      agentId: agent?.session?.id, rowsBefore: stage.bookRows(),
    };
    stage.ledger.push(record);
    const result = await host.call(name, args, agent);
    record.ok = result?.ok === true;
    record.rowsAfter = stage.bookRows();
    stage.throwAnswerErrors();
    return result;
  };
  stage.prep = (action, args = {}, agent) => stage.call(PREP, { action, ...args }, agent);
  stage.entry = (action, args = {}, agent) => stage.call(ENTRY, { action, ...args }, agent);
  stage.opening = (action, args = {}, agent) => stage.call(OPEN, { action, ...args }, agent);
  stage.chapter = (action, args = {}, agent) => stage.call(CHAPTER, { action, ...args }, agent);
  stage.progress = async (action, args = {}, agent) => {
    const before = stage.bookRows();
    const result = await stage.call(BOOK, { action, ...args }, agent);
    stage.ledger.push({
      kind: 'progressCommit', action, agentId: agent?.session?.id ?? 's1',
      ok: result?.ok === true, rowsBefore: before, rowsAfter: stage.bookRows(),
    });
    return result;
  };

  /** 直接以自定义 exec 调用已注册工具（可带 AbortSignal / callId），与宿主同源 execute。 */
  stage.raw = async (name, args, rawOptions = {}) => {
    const definition = host.registered.get(name);
    assert.ok(definition !== undefined, `${name} 应已注册`);
    const agent = rawOptions.agent ?? stage.agent('s1');
    const result = await definition.execute(args, {
      callId: rawOptions.callId ?? `core-raw-${++stage.rawSeq}`,
      agent,
      signal: rawOptions.signal ?? new AbortController().signal,
      log: { turn: 1, step: 1 },
    });
    stage.throwAnswerErrors();
    return result;
  };

  stage.asksIds = () => host.asks.map(request => singleQuestion(request).id);
  stage.bookRows = () => backend.domains.get(BOOK)?.size ?? 0;
  stage.render = (name, args, result) => {
    const definition = host.registered.get(name);
    assert.ok(definition !== undefined, `${name} 应已注册`);
    const blocks = definition.output.render(args, result);
    return (Array.isArray(blocks) ? blocks : [blocks])
      .map(block => (block !== null && typeof block === 'object' && typeof block.text === 'string')
        ? block.text
        : JSON.stringify(block))
      .join('\n');
  };
  stage.renderPrep = (args, result) => stage.render(PREP, args, result);

  stage.files = async () => {
    const out = {};
    const walk = async dir => {
      let entries;
      try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
      entries.sort((left, right) => left.name.localeCompare(right.name));
      for (const entry of entries) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) await walk(full);
        else if (entry.isFile()) out[relative(root, full).split(sep).join('/')] = await readFile(full, 'utf8');
      }
    };
    await walk(root);
    return out;
  };
  stage.domainNames = () => [...backend.domains.keys()].sort();

  t.after(async () => {
    try { await host.dispose(); } catch { /* 清理失败不掩盖测试断言 */ }
    try { await rm(root, { recursive: true, force: true }); } catch { /* 已由 host.dispose 清理 */ }
  });
  return stage;
}

/** 由根会话走既有首章路：prepare→review→preview→remember；返回 draft 引用。 */
export async function rememberOpening(stage, text, chapterTitle = '第一章 接据', agent) {
  const prepared = await stage.opening('prepare', { chapterTitle, text }, agent);
  assert.equal(prepared.ok, true, `首章 prepare 应成功：${JSON.stringify(prepared)}`);
  const ref = { draftId: prepared.draftId, revision: prepared.revision };
  const reviewed = await stage.opening('review', {
    ...ref, verdict: 'pass', summary: '读完这一版，与原文逐字核对。', findings: [],
  }, agent);
  assert.equal(reviewed.ok, true, `首章 review 应成功：${JSON.stringify(reviewed)}`);
  const previewed = await stage.opening('preview', ref, agent);
  assert.equal(previewed.ok, true, `首章 preview 应成功：${JSON.stringify(previewed)}`);
  stage.queue('trial-progress-consent', '记住这本书');
  const remembered = await stage.progress('remember', {}, agent);
  assert.equal(remembered.ok, true, `remember 应成功：${JSON.stringify(remembered)}`);
  return { prepared, ref, previewed };
}

export { CANCEL, confirmLabel, cancelLabel, labelsOf, singleQuestion };
