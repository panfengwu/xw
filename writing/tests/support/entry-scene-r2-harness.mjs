/**
 * 全线 03 R2 独立黑盒宿主夹具（仅本线新增文件；不改既有 support）。
 *
 * 只经生产 dist 的 apply（普通写作四开关 + entryScene:true）注册出的普通工具：
 *   writing_entry_scene / writing_opening_trial / writing_trial_progress / writing_trial_chapter
 * 并复用既有 a1a 宿主替身（临时工作区、作者问答、存储与工作区登记）。
 *
 * 本夹具额外记录：
 *  - 作者授权（stage.answers：题号 + 实际选中的 label；host.asks 为原始请求）；
 *  - 进度 remember/forget 等工具提交（stage.ledger 里的 tool/progress 记录 + 书位行数变化）；
 *  - 原生宿主 startActivation 调用与完整 prompt（stage.starts / stage.prompts）；
 *  - llm.resolveCallConfig 调用（stage.resolveCalls）与可控挂起（Promise gate，不用 sleep）；
 *  - 演员回包（stage.replies）与公开 rows（由测试从回执读取）；
 *  - output.render 文本（stage.renderEntry(args, result)）。
 *
 * 场景/材料/回包全部是测试内合成的数据，不联网、不调真实模型。
 */
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { apply } from '../../dist/adapters/desktop/plugin.js';
import { markActorObserved } from '../../dist/adapters/desktop/actor-binding.js';
import { createA1aBackend, createA1aHost } from './a1a-host.mjs';
import { actorPresetDocument } from './fake-native-host.mjs';

export const ENTRY = 'writing_entry_scene';
export const OPEN = 'writing_opening_trial';
export const BOOK = 'writing_trial_progress';
export const CHAPTER = 'writing_trial_chapter';

/** 普通写作四开关 + entryScene；与 cordis.patch.yml 的写作预设一致（omitTools 去掉 writing_adopt）。 */
export const CONFIG = Object.freeze({
  openingTrial: true, trialProgress: true, trialChapter: true,
  formalCard: true, entryScene: true, omitTools: ['writing_adopt'],
});

export const BRIEF_CONFIRM = '使用本场开场提案';
export const READ_CONFIRM = '允许只读这份资料';
export const ACTORS_CONFIRM = '允许本场试演';
export const CANCEL = '取消';

export function singleQuestion(request) {
  assert.ok(request !== null && typeof request === 'object', '宿主提问请求应为对象');
  assert.ok(Array.isArray(request.questions), '宿主提问请求应有 questions');
  assert.equal(request.questions.length, 1, '一次宿主提问只应有一题');
  return request.questions[0];
}

export function labelsOf(question) {
  return (question.options ?? []).map(option => (typeof option === 'string' ? option : option?.label));
}

export function cancelLabel(question) {
  const hits = labelsOf(question).filter(label => typeof label === 'string' && label.includes(CANCEL));
  assert.equal(hits.length, 1, `应恰好一个取消选项：${JSON.stringify(labelsOf(question))}`);
  return hits[0];
}

export function confirmLabel(question) {
  const hits = labelsOf(question).filter(label => typeof label === 'string' && !label.includes(CANCEL));
  assert.equal(hits.length, 1, `应恰好一个确认选项：${JSON.stringify(labelsOf(question))}`);
  return hits[0];
}

function normalizeReply(reply) {
  if (reply !== null && typeof reply === 'object' && reply.__result !== undefined) {
    return reply.__result;
  }
  if (reply !== null && typeof reply === 'object' && reply.__stopReason !== undefined) {
    return { stopReason: reply.__stopReason, structured: reply.__structured };
  }
  return { stopReason: 'completed', structured: reply };
}

/**
 * 建一个“普通写作入口 + a1a 宿主替身”的场景。
 * @param {{ after?: (stage: object) => Promise<void>|void }} [options]
 */
export async function makeStage(t, options = {}) {
  const root = await mkdtemp(join(tmpdir(), 'entry-scene-r2-bb-'));
  const backend = createA1aBackend();
  const host = createA1aHost({ root, backend });
  apply(host.ctx, CONFIG);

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
    resolveBehavior: async config => ({ ...config }),
    startGate: null,
    startWaiters: [],
    rawSeq: 0,
    agents: new Map(),
  };

  /** 等“已记录 N 次 startActivation”的确定性 gate（不是 sleep）。 */
  stage.waitForStarts = count => (stage.starts.length >= count
    ? Promise.resolve()
    : new Promise(resolve => { stage.startWaiters.push({ count, resolve }); }));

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
    async resolveCallConfig(config, signal) {
      const call = { n: stage.resolveCalls.length + 1, config: { ...config } };
      stage.resolveCalls.push(call);
      stage.ledger.push({ kind: 'resolveCallConfig', n: call.n });
      return stage.resolveBehavior(config, signal);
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
      for (const waiter of [...stage.startWaiters]) {
        if (stage.starts.length >= waiter.count) {
          stage.startWaiters.splice(stage.startWaiters.indexOf(waiter), 1);
          waiter.resolve();
        }
      }
      if (stage.startGate !== null) await stage.startGate;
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

  /** 队列一个作者回答；selector 是准确 label、函数，或省略=选唯一非取消项。 */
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
  stage.queueReadConfirm = () => stage.queue('entry-scene-read', question => confirmLabel(question));
  stage.queueReadCancel = () => stage.queue('entry-scene-read', question => cancelLabel(question));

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
  stage.entry = (action, args = {}, agent) => stage.call(ENTRY, { action, ...args }, agent);
  stage.opening = (action, args = {}, agent) => stage.call(OPEN, { action, ...args }, agent);
  stage.progress = async (action, args = {}, agent) => {
    const before = stage.bookRows();
    const result = await stage.call(BOOK, { action, ...args }, agent);
    stage.ledger.push({
      kind: 'progressCommit', action, agentId: agent?.session?.id ?? 's1',
      ok: result?.ok === true, rowsBefore: before, rowsAfter: stage.bookRows(),
    });
    return result;
  };
  stage.chapter = (action, args = {}, agent) => stage.call(CHAPTER, { action, ...args }, agent);

  /** 直接以自定义 exec（可带 AbortSignal）调用已注册工具，用于在途取消；与宿主 call 同源 execute。 */
  stage.raw = async (name, args, rawOptions = {}) => {
    const definition = host.registered.get(name);
    assert.ok(definition !== undefined, `${name} 应已注册`);
    const agent = rawOptions.agent ?? stage.agent('s1');
    const result = await definition.execute(args, {
      callId: rawOptions.callId ?? `r2-raw-${++stage.rawSeq}`,
      agent,
      signal: rawOptions.signal ?? new AbortController().signal,
      log: { turn: 1, step: 1 },
    });
    stage.throwAnswerErrors();
    return result;
  };

  stage.asksIds = () => host.asks.map(request => singleQuestion(request).id);
  stage.bookRows = () => backend.domains.get(BOOK)?.size ?? 0;

  /** output.render 的作者可见文本（只经公开 output.render，不读内部字段）。 */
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
  stage.renderEntry = (args, result) => stage.render(ENTRY, args, result);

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
  if (typeof options.after === 'function') await options.after(stage);
  return stage;
}

/** 由指定根会话走旧首章路：prepare→review→preview→remember；用于“乙”建试读进度。 */
export async function rememberOpeningAs(stage, agent, text = '乙写定的首章试稿：雾还没有散。\n') {
  const prepared = await stage.opening('prepare', { chapterTitle: '雾渡', text }, agent);
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  const ref = { draftId: prepared.draftId, revision: prepared.revision };
  const reviewed = await stage.opening('review', { ...ref, verdict: 'pass', summary: '读完这一版。', findings: [] }, agent);
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  const previewed = await stage.opening('preview', ref, agent);
  assert.equal(previewed.ok, true, JSON.stringify(previewed));
  assert.equal(previewed.text, text);
  stage.queue('trial-progress-consent', '记住这本书');
  const remembered = await stage.progress('remember', {}, agent);
  assert.equal(remembered.ok, true, JSON.stringify(remembered));
  return { prepared, ref, text };
}

/** 由指定根会话经作者确认 forget 清掉试读进度。 */
export async function forgetOpeningAs(stage, agent) {
  stage.queue('trial-progress-forget');
  const forgotten = await stage.progress('forget', {}, agent);
  assert.equal(forgotten.ok, true, JSON.stringify(forgotten));
  return forgotten;
}

/** 等待所有已排队微任务/回调落定（事件循环 barrier，不是 sleep）。 */
export function tick() {
  return new Promise(resolve => setImmediate(resolve));
}
