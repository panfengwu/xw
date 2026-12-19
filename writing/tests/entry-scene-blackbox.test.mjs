/**
 * D 线独立黑盒验收：普通写作「人物入场试演」writing_entry_scene。
 *
 * 只用生产 dist 的 apply（普通写作四开关 + entryScene）注册出的工具
 * schema / execute / render，经 a1a 宿主替身（临时工作区、作者问答、存储与
 * 工作区登记）与 fake subagents 服务走完整路线。
 *
 * 不 import 任何本次新增的内部模块；不预写许可、选版、进度或正文。
 * 所有场景、材料与演员回包都是本文件独立合成的数据，不是真实作品。
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readdir, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { apply } from '../dist/adapters/desktop/plugin.js';
import { markActorObserved } from '../dist/adapters/desktop/actor-binding.js';
import { createA1aBackend, createA1aHost } from './support/a1a-host.mjs';
import { actorPresetDocument } from './support/fake-native-host.mjs';

const ENTRY = 'writing_entry_scene';
const OPEN = 'writing_opening_trial';
const BOOK = 'writing_trial_progress';
const CHAPTER = 'writing_trial_chapter';

const ENTRY_ACTIONS = Object.freeze(['propose', 'rehearse', 'respond', 'discard']);
const ENTRY_CODES = Object.freeze([
  'entry_scene_invalid', 'entry_scene_stale', 'entry_scene_declined',
  'entry_scene_conflict', 'entry_scene_unavailable',
]);
const BRIEF_CONFIRM = '使用本场开场提案';
const READ_CONFIRM = '允许只读这份资料';
const ACTORS_CONFIRM = '允许本场试演';
const CANCEL = '取消';

/** 普通写作四开关 + 新开关；与 cordis.patch.yml 的写作预设一致（omitTools 去掉 writing_adopt）。 */
const CONFIG = Object.freeze({
  openingTrial: true, trialProgress: true, trialChapter: true,
  formalCard: true, entryScene: true, omitTools: ['writing_adopt'],
});
/** 旧配置：没有 entryScene 时注册表必须一字不差地保持旧样。 */
const NORMAL_CONFIG = Object.freeze({
  openingTrial: true, trialProgress: true, trialChapter: true,
  formalCard: true, omitTools: ['writing_adopt'],
});

const sha = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;

/* -------------------------------------------------------------------------- */
/* 合成材料                                                                   */
/* -------------------------------------------------------------------------- */

const AT = '霜降前夜·戌时三刻';
const PLACE = '潮镇·渡口茶棚';
const OWNER = '作者口述·渡口旧事';
// 截止点必须与 AT 不重叠：AT 本来就是演员包里的 asOf；若 CUTOFF 是 AT 的子串，
// “来源 cutoff 不进演员包”会被 asOf 误伤，无法分辨。
const CUTOFF = '霜降前一日·手稿二修';
const LOCKED = ['主角只能是阿箬', '灯会只写一夜'];
const RESERVED = ['阿箬父亲的下落留到以后', '不写沈砚的旧名'];
const CAST = Object.freeze(['阿箬', '沈砚', '灯婆']);

/** 每人独有的合成文本；断言“别人的私事没有进这个人的包”时按整句比对。 */
const T = Object.freeze({
  aHist: '阿箬的爹曾在渡口撑船，留下一支旧桨。',
  aFeel: '阿箬心里发紧，怕渡口换了掌灯的人。',
  aPlan: '阿箬打算明早去渡口问船期。',
  aDoing1: '阿箬正在灶间翻晒一篮干鱼。',
  aDoing2: '她手边还搁着半盏凉茶。',
  aSaidRumor: '霜降后渡船不开夜航。',
  aSaidHalf: '“灯下有约”的半句旧话',
  aSaidReal: '前朝相公曾在此系舟的掌故。',
  aDebt: '阿箬欠沈砚三斗米，说好入冬前还清。',
  aUnknown: '渡口旧钟是谁铸的。',

  bHist: '沈砚去年在邻县收了半船旧书。',
  bFeel: '沈砚近来总睡不安稳。',
  bPlan: '沈砚打算把旧书转卖给镇上的私塾。',
  bDoing: '沈砚正在灯下补一本破了线的册子。',
  bSaid: '镇上传言渡口夜里有人提灯。',
  bDebt: '沈砚借给阿箬三斗米，尚未收回。',
  bPromise: '沈砚答应替灯婆写一封家书。',
  bUnknown: '渡口那口旧钟的来历。',

  cHist: '灯婆年轻时在河灯会上守过三年灯。',
  cDoing: '灯婆正把最后一只河灯糊上纸。',
  cSaid: '灯婆听老辈人说过“灯下有约”这一句。',
  cPromise: '灯婆答应沈砚，家书写好后替他收着。',
  cUnknown: '阿箬明早会不会来。',
});

function fullPeople() {
  return [
    {
      name: '阿箬',
      life: [
        { kind: 'history', basis: 'fixed', text: T.aHist },
        { kind: 'feeling', basis: 'fixed', text: T.aFeel },
        { kind: 'plan', basis: 'fixed', text: T.aPlan },
        { kind: 'doing', basis: 'fixed', text: T.aDoing1 },
        { kind: 'doing', basis: 'proposal', text: T.aDoing2 },
        { kind: 'saying', basis: 'rumor', text: T.aSaidRumor, heard: 'whole', origin: 'in-world', sourceKnown: true, meaningKnown: false, belief: 'doubts' },
        { kind: 'saying', basis: 'fixed', text: T.aSaidHalf, heard: 'half', origin: 'in-world', sourceKnown: false, meaningKnown: false, belief: 'unknown' },
        { kind: 'saying', basis: 'rumor', text: T.aSaidReal, heard: 'whole', origin: 'real-world', sourceKnown: false, meaningKnown: false, belief: 'rejects' },
        { kind: 'obligation', basis: 'fixed', text: T.aDebt, debtKind: 'debt', role: 'debtor', counterparty: '沈砚', status: 'open' },
        { kind: 'unknown', basis: 'unknown', text: T.aUnknown },
      ],
    },
    {
      name: '沈砚',
      life: [
        { kind: 'history', basis: 'fixed', text: T.bHist },
        { kind: 'feeling', basis: 'fixed', text: T.bFeel },
        { kind: 'plan', basis: 'fixed', text: T.bPlan },
        { kind: 'doing', basis: 'fixed', text: T.bDoing },
        { kind: 'saying', basis: 'rumor', text: T.bSaid, heard: 'whole', origin: 'in-world', sourceKnown: false, meaningKnown: false, belief: 'unknown' },
        { kind: 'obligation', basis: 'fixed', text: T.bDebt, debtKind: 'debt', role: 'creditor', counterparty: '阿箬', status: 'open' },
        { kind: 'obligation', basis: 'fixed', text: T.bPromise, debtKind: 'promise', role: 'promisor', counterparty: '灯婆', status: 'open' },
        { kind: 'unknown', basis: 'unknown', text: T.bUnknown },
      ],
    },
    {
      name: '灯婆',
      life: [
        { kind: 'history', basis: 'fixed', text: T.cHist },
        { kind: 'doing', basis: 'fixed', text: T.cDoing },
        { kind: 'saying', basis: 'fixed', text: T.cSaid, heard: 'whole', origin: 'in-world', sourceKnown: false, meaningKnown: false, belief: 'believes' },
        { kind: 'obligation', basis: 'fixed', text: T.cPromise, debtKind: 'promise', role: 'promisee', counterparty: '沈砚', status: 'claimed' },
        { kind: 'unknown', basis: 'unknown', text: T.cUnknown },
      ],
    },
  ];
}

function oralBrief(overrides = {}) {
  return {
    owner: OWNER,
    cutoff: CUTOFF,
    at: AT,
    place: PLACE,
    protagonist: '阿箬',
    locked: [...LOCKED],
    reserved: [...RESERVED],
    people: fullPeople(),
    ...overrides,
  };
}

/** 读取 Markdown 正例的合成原文；写成 CRLF 时引文仍用 LF，检验按 LF 归一。 */
const MD_PATH = '资料/渡口旧事.md';
const MD_TEXT = [
  '# 渡口旧事',
  '',
  '潮镇临水，秋末多雾。阿箬的爹曾在渡口撑船，留下一支旧桨。',
  '阿箬正在灶间翻晒一篮干鱼，心里惦记着明早去渡口问船期。',
  '她之前在灯市上只听过半句“灯下有约”，不知后文，也不认得是谁说的。',
  '跑码头的客人讲过一个书外掌故：前朝有位相公曾在此系舟。',
  '阿箬的舅舅借过她家三斗米，至今未还；阿箬也答应过邻家孩子，要带一只纸灯回来。',
  '',
].join('\n');

const MD_QUOTES = Object.freeze({
  hist: '潮镇临水，秋末多雾。阿箬的爹曾在渡口撑船，留下一支旧桨。',
  doing: '阿箬正在灶间翻晒一篮干鱼，心里惦记着明早去渡口问船期。',
  half: '她之前在灯市上只听过半句“灯下有约”，不知后文，也不认得是谁说的。',
  real: '跑码头的客人讲过一个书外掌故：前朝有位相公曾在此系舟。',
  debt: '阿箬的舅舅借过她家三斗米，至今未还',
});

function mdPeople() {
  return [
    {
      name: '阿箬',
      life: [
        { kind: 'history', basis: 'fixed', quote: MD_QUOTES.hist, text: '阿箬的爹曾在渡口撑船，留下一支旧桨。' },
        { kind: 'doing', basis: 'fixed', quote: MD_QUOTES.doing, text: '阿箬正在灶间翻晒一篮干鱼。' },
        { kind: 'feeling', basis: 'proposal', text: T.aFeel },
        { kind: 'plan', basis: 'proposal', text: T.aPlan },
        { kind: 'saying', basis: 'fixed', quote: MD_QUOTES.half, text: '“灯下有约”的半句旧话', heard: 'half', origin: 'in-world', sourceKnown: false, meaningKnown: false, belief: 'unknown' },
        { kind: 'saying', basis: 'fixed', quote: MD_QUOTES.real, text: '前朝相公在此系舟的掌故。', heard: 'whole', origin: 'real-world', sourceKnown: false, meaningKnown: false, belief: 'rejects' },
        { kind: 'obligation', basis: 'fixed', quote: MD_QUOTES.debt, text: '阿箬的舅舅借过她家三斗米，至今未还。', debtKind: 'debt', role: 'debtor', counterparty: '舅舅', status: 'open' },
        { kind: 'unknown', basis: 'unknown', text: T.aUnknown },
      ],
    },
    {
      name: '沈砚',
      life: [
        { kind: 'history', basis: 'proposal', text: T.bHist },
        { kind: 'feeling', basis: 'proposal', text: T.bFeel },
        { kind: 'plan', basis: 'proposal', text: T.bPlan },
        { kind: 'doing', basis: 'proposal', text: T.bDoing },
        { kind: 'saying', basis: 'rumor', text: T.bSaid, heard: 'whole', origin: 'in-world', sourceKnown: false, meaningKnown: false, belief: 'unknown' },
        { kind: 'obligation', basis: 'proposal', text: T.bDebt, debtKind: 'debt', role: 'creditor', counterparty: '阿箬', status: 'open' },
        { kind: 'unknown', basis: 'unknown', text: T.bUnknown },
      ],
    },
    {
      name: '灯婆',
      life: [
        { kind: 'history', basis: 'proposal', text: T.cHist },
        { kind: 'doing', basis: 'proposal', text: T.cDoing },
        { kind: 'saying', basis: 'proposal', text: T.cSaid, heard: 'whole', origin: 'in-world', sourceKnown: false, meaningKnown: false, belief: 'believes' },
        { kind: 'obligation', basis: 'proposal', text: T.cPromise, debtKind: 'promise', role: 'promisee', counterparty: '沈砚', status: 'claimed' },
        { kind: 'unknown', basis: 'unknown', text: T.cUnknown },
      ],
    },
  ];
}

function mdBrief(sourcePath = MD_PATH) {
  return {
    sourcePath,
    owner: OWNER,
    cutoff: CUTOFF,
    at: AT,
    place: PLACE,
    protagonist: '阿箬',
    locked: [...LOCKED],
    reserved: [...RESERVED],
    people: mdPeople(),
  };
}

/** 主流程中合成演员在第一拍/第二拍各自的外显。 */
const S = Object.freeze({
  aSpeak: '这灯我先提着，雾散了再走。',
  bAct: '把旧册子合上，起身挡在茶棚门口。',
  bResp: '那就再等一刻。',
  cResp: '把河灯往桌里推了推。',
  half: '这灯我先提着',
});

/* -------------------------------------------------------------------------- */
/* 断言与问答小工具                                                           */
/* -------------------------------------------------------------------------- */

function singleQuestion(request) {
  assert.ok(request !== null && typeof request === 'object', '宿主提问请求应为对象');
  assert.ok(Array.isArray(request.questions), '宿主提问请求应有 questions');
  assert.equal(request.questions.length, 1, '一次宿主提问只应有一题');
  return request.questions[0];
}

function labelsOf(question) {
  return (question.options ?? []).map(option => (typeof option === 'string' ? option : option?.label));
}

function cancelLabel(question) {
  const hits = labelsOf(question).filter(label => typeof label === 'string' && label.includes(CANCEL));
  assert.equal(hits.length, 1, `应恰好一个取消选项：${JSON.stringify(labelsOf(question))}`);
  return hits[0];
}

function confirmLabel(question) {
  const hits = labelsOf(question).filter(label => typeof label === 'string' && !label.includes(CANCEL));
  assert.equal(hits.length, 1, `应恰好一个确认选项：${JSON.stringify(labelsOf(question))}`);
  return hits[0];
}

/**
 * 业务失败只准回 {ok:false,code,message}；R1-1 已在途/已发调用失效时允许加 dispatched（正整数 >0）。
 * 不得回显原文/路径/异常栈。
 */
function assertEntryFailure(value, options = {}) {
  assert.ok(value !== null && typeof value === 'object' && !Array.isArray(value), `应为对象回执：${String(value)}`);
  assert.equal(value.ok, false, `应为业务失败：${JSON.stringify(value).slice(0, 600)}`);
  const keys = Object.keys(value).sort();
  for (const key of keys) {
    assert.ok(['code', 'message', 'ok', 'dispatched'].includes(key),
      `业务失败只准有 ok/code/message 三键（R1-1 已发调用失效可带 dispatched>0）：多出 ${key}`);
  }
  if (Object.hasOwn(value, 'dispatched')) {
    assert.ok(Number.isSafeInteger(value.dispatched) && value.dispatched > 0,
      `dispatched 只允许为正整数（已发 run 计数）：${JSON.stringify(value.dispatched)}`);
  }
  assert.ok(ENTRY_CODES.includes(value.code), `业务失败 code 不合法：${String(value.code)}`);
  if (options.code !== undefined) assert.equal(value.code, options.code, `code 应为 ${options.code}：${JSON.stringify(value)}`);
  if (options.codes !== undefined) assert.ok(options.codes.includes(value.code), `code 应在 ${options.codes.join('/')}：${value.code}`);
  assert.equal(typeof value.message, 'string');
  assert.ok(value.message.trim().length > 0, '失败 message 不得为空');
  const raw = JSON.stringify(value);
  for (const token of options.forbidden ?? []) {
    assert.equal(raw.includes(token), false, `失败回执不得回显敏感内容：${token}`);
  }
  for (const token of options.required ?? []) {
    assert.ok(raw.includes(token), `失败 message 应提示：${token}`);
  }
  return value;
}

function basisCountsOf(people) {
  const counts = { fixed: 0, proposal: 0, rumor: 0, unknown: 0 };
  for (const person of people) for (const item of person.life) counts[item.basis] += 1;
  return counts;
}

function doingSummaryOf(person) {
  const doing = person.life.filter(item => item.kind === 'doing').map(item => item.text).join('；');
  return doing.length === 0 ? undefined : doing.slice(0, 600);
}

function assertProposeReceipt(result, options) {
  const { brief, mode = 'opening', kind = 'oral', sourcePath, expectedRevision } = options;
  assert.equal(result.ok, true, `propose 应成功：${JSON.stringify(result).slice(0, 600)}`);
  assert.equal(result.action, 'propose');
  assert.equal(result.formalStateWritten, false);
  assert.equal(result.mode, mode, '开书路/续章路模式应对');
  assert.equal(typeof result.briefId, 'string');
  assert.ok(result.briefId.length > 0, 'briefId 不得为空');
  const source = result.source;
  assert.ok(source !== null && typeof source === 'object', 'source 应为对象');
  assert.equal(source.kind, kind);
  if (kind === 'markdown') {
    assert.equal(source.path, sourcePath, 'markdown 回执应回工作区相对 POSIX 路径');
    assert.equal(source.revision, expectedRevision ?? sha(MD_TEXT), 'markdown revision 应为原文 UTF-8 的 sha256');
  } else {
    assert.equal(Object.hasOwn(source, 'path'), false, '口头提案回执不得带 path');
    assert.match(source.revision, /^sha256:[0-9a-f]{64}$/u);
  }
  assert.equal(source.owner, brief.owner);
  assert.equal(source.cutoff, brief.cutoff);
  assert.equal(result.at, brief.at);
  assert.equal(result.protagonist, brief.protagonist);
  assert.deepEqual(result.locked, brief.locked);
  assert.deepEqual(result.reserved, brief.reserved);
  assert.deepEqual(result.cast.map(item => item.name), brief.people.map(person => person.name));
  for (const [index, person] of brief.people.entries()) {
    const doing = doingSummaryOf(person);
    if (doing === undefined) assert.equal(Object.hasOwn(result.cast[index], 'doing'), false);
    else assert.equal(result.cast[index].doing, doing, 'cast 的 doing 摘要应与本人手头事一致');
  }
  assert.deepEqual(result.basisCounts, basisCountsOf(brief.people));
  assert.equal(result.peopleCount, brief.people.length);
  assert.equal(result.maxBeats, 2);
  assert.equal(result.maxCalls, brief.people.length * 2);
  return result;
}

function assertRowsPublic(rows) {
  assert.ok(Array.isArray(rows), 'rows 应为数组');
  const allowed = new Set(['actor', 'state', 'ref', 'outcome', 'text', 'actionText']);
  const json = JSON.stringify(rows);
  for (const key of ['privateNote', 'entryLife', 'packet', 'prompt', 'perceived', 'ownOutward']) {
    assert.equal(json.includes(key), false, `公开 rows 不得带 ${key}`);
  }
  for (const row of rows) {
    for (const key of Object.keys(row)) assert.ok(allowed.has(key), `公开 rows 出现多余字段：${key}`);
  }
}

/* -------------------------------------------------------------------------- */
/* 宿主夹具：真实 apply + a1a 宿主 + fake subagents                           */
/* -------------------------------------------------------------------------- */

async function makeBook(t, options = {}) {
  const root = await mkdtemp(join(tmpdir(), 'entry-scene-bb-'));
  const backend = createA1aBackend();
  const config = options.config ?? CONFIG;
  const hosts = [];
  const EVENTS = 'entry.blackbox.events.v1';

  const fx = {
    root, backend, config, hosts,
    host: null, agent: null,
    calls: [], prompts: [], actorHandler: null,
    answerErrors: [],
  };

  function installActorServices(host, agent) {
    agent.session.requestHeader = () => ({ config: { provider: 'test', model: 'stub' } });
    agent.options = { provider: 'test', model: 'stub' };
    host.services.set('agentPresets', {
      resolve: async id => ({ id }),
      readDocument: async id => ({ agentPreset: id, content: actorPresetDocument() }),
      register: async () => async () => {},
    });
    host.services.set('llm', { resolveCallConfig: async request => ({ ...request }) });
    host.services.set('subagents', {
      getProvider: name => (name === 'spawn' ? {
        name,
        inheritsParentContext: false,
        capabilities: { agentOptions: true, agentPreset: true, outputSchema: true, depthLimit: true },
      } : undefined),
      async startActivation(spec) {
        const prompt = spec.prompt[0].text;
        let packet = {};
        try { packet = JSON.parse(prompt.slice(prompt.indexOf('{'))); } catch { /* 保底：包解析失败仍记原文 */ }
        const call = { n: fx.calls.length + 1, actor: packet.actor, packet, prompt, childId: spec.childId };
        fx.calls.push(call);
        fx.prompts.push(prompt);
        const handler = fx.actorHandler;
        const reply = handler === null ? { outcome: 'silent', text: '' } : await handler(packet, call);
        if (!(reply !== null && typeof reply === 'object' && reply.__unobserved === true)) {
          markActorObserved(spec.childId, ['structured_output']);
        }
        let result;
        if (reply !== null && typeof reply === 'object' && reply.__result !== undefined) {
          result = Promise.resolve(reply.__result);
        } else if (reply !== null && typeof reply === 'object' && reply.__stopReason !== undefined) {
          result = Promise.resolve({ stopReason: reply.__stopReason, structured: reply.__structured });
        } else {
          result = Promise.resolve({ stopReason: 'completed', structured: reply });
        }
        return { childId: spec.childId, name: 'actor-child', messageId: `M${call.n}`, result, async dispose() {} };
      },
    });
  }

  function attachHost() {
    const host = createA1aHost({ root, backend });
    apply(host.ctx, config);
    host.services.get('sessionProjections').register({
      key: EVENTS,
      init: () => ({ events: [] }),
      apply: (state, event) => ({ events: [...state.events, event] }),
      wire: { view: state => state.events },
    });
    hosts.push(host);
    fx.host = host;
    fx.agent = host.agent('s1');
    if (fx.actorHandler !== null) installActorServices(host, fx.agent);
    return host;
  }

  fx.installActors = handler => {
    fx.actorHandler = handler ?? (() => ({ outcome: 'silent', text: '' }));
    installActorServices(fx.host, fx.agent);
    return fx;
  };
  fx.newHost = () => attachHost();

  fx.throwAnswerErrors = () => {
    if (fx.answerErrors.length > 0) {
      const error = fx.answerErrors.shift();
      throw error;
    }
  };
  fx.call = async (name, args, agent = fx.agent) => {
    const result = await fx.host.call(name, args, agent);
    fx.throwAnswerErrors();
    return result;
  };
  fx.entry = (action, args = {}, agent) => fx.call(ENTRY, { action, ...args }, agent);
  fx.opening = (action, args = {}) => fx.call(OPEN, { action, ...args });
  fx.progress = (action, args = {}) => fx.call(BOOK, { action, ...args });
  fx.chapter = (action, args = {}, agent) => fx.call(CHAPTER, { action, ...args }, agent);

  fx.definition = () => {
    const definition = fx.host.registered.get(ENTRY);
    assert.ok(definition !== undefined, `${ENTRY} 应已注册`);
    return definition;
  };
  let rawSeq = 0;
  fx.raw = async (action, args = {}, rawOptions = {}) => {
    const definition = fx.definition();
    const exec = {
      callId: rawOptions.callId ?? `raw-${++rawSeq}`,
      agent: rawOptions.agent ?? fx.agent,
      signal: rawOptions.signal ?? new AbortController().signal,
      log: { turn: 1, step: 1 },
    };
    const result = await definition.execute({ action, ...args }, exec);
    fx.throwAnswerErrors();
    return result;
  };

  /** 队列一个作者回答；selector 是准确 label、函数，或省略=选唯一非取消项。 */
  fx.queue = (questionId, selector) => {
    fx.host.answer(async request => {
      try {
        const question = singleQuestion(request);
        assert.equal(question.id, questionId, `问题 id 应为 ${questionId}`);
        const labels = labelsOf(question);
        let label;
        if (typeof selector === 'function') label = selector(question, labels);
        else if (selector === undefined) label = confirmLabel(question);
        else label = selector;
        assert.ok(labels.includes(label), `题面没有选项 ${JSON.stringify(label)}；实际 ${JSON.stringify(labels)}`);
        return { selected: [label] };
      } catch (error) {
        fx.answerErrors.push(error);
        throw error;
      }
    });
  };
  fx.queueConfirm = questionId => fx.queue(questionId, question => confirmLabel(question));
  fx.queueCancel = questionId => fx.queue(questionId, question => cancelLabel(question));
  fx.queueReadConfirm = () => fx.queue('entry-scene-read', question => confirmLabel(question));
  fx.queueReadCancel = () => fx.queue('entry-scene-read', question => cancelLabel(question));

  fx.render = (name, args, value) => {
    const definition = fx.host.registered.get(name);
    assert.ok(definition !== undefined, `工具应已注册：${name}`);
    const blocks = definition.output.render(args, value);
    assert.ok(Array.isArray(blocks), 'output.render 应返回内容块数组');
    return blocks.map(block => (block !== null && typeof block === 'object' && typeof block.text === 'string' ? block.text : '')).join('');
  };

  fx.files = async () => {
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

  fx.bookRows = () => backend.domains.get(BOOK)?.size ?? 0;
  fx.domainNames = () => [...backend.domains.keys()].sort();
  fx.events = (sessionId = 's1') => {
    const registry = fx.host.services.get('sessionProjections');
    return registry.getProjections({ id: sessionId }, [EVENTS]).snapshot.values[EVENTS] ?? [];
  };

  attachHost();
  t.after(async () => {
    for (const host of [...hosts].reverse()) {
      try { await host.dispose(); } catch { /* 清理失败不掩盖测试断言 */ }
    }
  });
  return fx;
}

/** 仅执行插件注册的 effect 清理（模拟卸载），不改根目录、不删文件。 */
function disposePlugin(fx) {
  for (const dispose of [...fx.host.disposers].reverse()) {
    try { dispose(); } catch { /* 清理失败不掩盖断言 */ }
  }
  fx.host.disposers.length = 0;
}

async function rememberFirst(fx, text = '首章试稿：渡口的雾还没有散。\n', chapterTitle = '雾渡一') {
  const prepared = await fx.opening('prepare', { chapterTitle, text });
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  assert.equal(prepared.revision, sha(text));
  const ref = { draftId: prepared.draftId, revision: prepared.revision };
  const reviewed = await fx.opening('review', { ...ref, verdict: 'pass', summary: '已读完这一版。', findings: [] });
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  const shown = await fx.opening('preview', ref);
  assert.equal(shown.ok, true, JSON.stringify(shown));
  fx.queue('trial-progress-consent', '记住这本书');
  const remembered = await fx.progress('remember');
  assert.equal(remembered.ok, true, JSON.stringify(remembered));
  return { prepared, ref, text };
}

/** 走完旧续章路：freeze→read→review→preview；不 choose。 */
async function previewReadyChapter(fx, chapterTitle, text) {
  const frozen = await fx.chapter('freeze', { chapterTitle, text });
  assert.equal(frozen.ok, true, JSON.stringify(frozen));
  const key = { draftId: frozen.draftId };
  const read = await fx.chapter('read', key);
  assert.equal(read.ok, true, JSON.stringify(read));
  assert.equal(read.text, frozen.text);
  const reviewed = await fx.chapter('review', { ...key, verdict: 'pass', summary: '已读完这一版。', findings: [] });
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  const shown = await fx.chapter('preview', key);
  assert.equal(shown.ok, true, JSON.stringify(shown));
  assert.equal(shown.revision, frozen.revision);
  assert.equal(shown.text, frozen.text);
  return frozen;
}

/* -------------------------------------------------------------------------- */
/* 第一组：入口、开书两条路、来源与授权                                        */
/* -------------------------------------------------------------------------- */

function flowHandler(packet, call) {
  if (call.n <= 3) {
    if (packet.actor === '阿箬') return { outcome: 'speak', text: S.aSpeak, privateNote: 'PRIVATE_A_NOTE' };
    if (packet.actor === '沈砚') return { outcome: 'act', text: S.bAct };
    return { outcome: 'silent', text: '', privateNote: 'PRIVATE_C_NOTE' };
  }
  if (packet.actor === '沈砚') return { outcome: 'speak', text: S.bResp };
  if (packet.actor === '灯婆') return { outcome: 'act', text: S.cResp };
  return { outcome: 'silent', text: '' };
}

test('[入口] cordis 普通预设开 entryScene；唯一新工具四动作，旧注册表逐字不变', async t => {
  const cordis = await readFile(fileURLToPath(new URL('../cordis.patch.yml', import.meta.url)), 'utf8');
  const core = cordis.slice(cordis.indexOf('id: writing-core'));
  assert.match(core, /entryScene:\s*true/u, 'cordis.patch.yml 的 writing-core 应开启 entryScene');
  assert.match(core, /openingTrial:\s*true/u);
  assert.match(core, /trialProgress:\s*true/u);
  assert.match(core, /trialChapter:\s*true/u);

  const withEntry = await makeBook(t);
  const plain = await makeBook(t, { config: NORMAL_CONFIG });
  const newKeys = [...withEntry.host.registered.keys()].sort();
  const oldKeys = [...plain.host.registered.keys()].sort();
  assert.equal(oldKeys.includes(ENTRY), false, '未开 entryScene 的旧配置不得注册新工具');
  assert.equal(newKeys.includes(ENTRY), true, '开了 entryScene 的普通配置应注册新工具');
  assert.deepEqual(newKeys.filter(key => key !== ENTRY), oldKeys, '新开关只能多出唯一 writing_entry_scene');
  assert.equal(withEntry.host.registered.has(CHAPTER), true, '旧续章工具应保留');
  assert.equal(withEntry.host.registered.has(OPEN), true, '旧首章工具应保留');
  assert.equal(withEntry.host.registered.has(BOOK), true, '旧进度工具应保留');

  const definition = withEntry.host.registered.get(ENTRY);
  const schema = definition.parameters;
  assert.equal(schema.type, 'object');
  assert.equal(schema.additionalProperties, false);
  assert.equal(schema.required?.includes('action'), true);
  assert.deepEqual(schema.properties.action.enum, [...ENTRY_ACTIONS], '新工具只给四个动作');
  for (const key of ['projectDir', 'sourcePath', 'owner', 'cutoff', 'at', 'place', 'protagonist',
    'locked', 'reserved', 'people', 'reach', 'selected', 'deliveries']) {
    assert.ok(schema.properties[key] !== undefined, `schema 应声明 ${key}`);
  }
  assert.equal(schema.properties.people.items.additionalProperties, false);
  assert.deepEqual(schema.properties.people.items.properties.life.items.properties.kind.enum,
    ['history', 'feeling', 'plan', 'doing', 'saying', 'obligation', 'unknown']);
  assert.equal(schema.properties.people.items.properties.life.items.additionalProperties, false);
  assert.equal(typeof definition.execute, 'function');
  assert.equal(typeof definition.output.render, 'function');
  assert.equal(typeof definition.presentCall, 'function');
  const card = definition.presentCall({ action: 'propose' });
  assert.equal(card.card, 'generic', 'presentCall 用 genericCard');
  assert.match(card.title, /入场试演/u);

  // 缺任一旧开关都不注册（不是独立特殊入口）。
  for (const [name, config] of [
    ['缺 trialChapter', { ...CONFIG, trialChapter: false }],
    ['缺 trialProgress', { ...CONFIG, trialProgress: false }],
    ['缺 openingTrial', { ...CONFIG, openingTrial: false }],
  ]) {
    const gated = await makeBook(t, { config });
    assert.equal(gated.host.registered.has(ENTRY), false, `${name}时不得注册 writing_entry_scene`);
  }

  // 未知动作属参数错（ToolArgsError），不是业务失败。
  await assert.rejects(
    () => definition.execute({ action: 'inspect' }, { callId: 'bb-bad-action', agent: withEntry.agent, signal: new AbortController().signal }),
    error => {
      assert.match(String(error?.message), /action 只能是/u);
      return true;
    },
  );
});

test('[开书·旧路] entryScene 开着时原 opening prepare→review→preview→save 仍能开书', async t => {
  const fx = await makeBook(t);
  fx.installActors(() => { throw new Error('旧开书路不应调用演员'); });
  const before = await fx.files();
  assert.deepEqual(before, {});
  const text = '首章·旧路试稿。\n渡口的雾还没有散。\n';
  const prepared = await fx.opening('prepare', { chapterTitle: '雾渡', text });
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  assert.equal(prepared.revision, sha(text));
  assert.equal(prepared.text, text);
  const ref = { draftId: prepared.draftId, revision: prepared.revision };
  const reviewed = await fx.opening('review', { ...ref, verdict: 'pass', summary: '已读完这一版。', findings: [] });
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  const previewed = await fx.opening('preview', ref);
  assert.equal(previewed.ok, true, JSON.stringify(previewed));
  assert.equal(previewed.text, text);
  assert.equal(fx.host.asks.length, 0, 'prepare/review/preview 不得问作者');
  assert.deepEqual(await fx.files(), before, '预览前不得写盘');
  assert.equal(fx.bookRows(), 0, '首章试稿不能建书位');

  fx.queue('unregistered-write');
  const saved = await fx.opening('save', { ...ref, projectTitle: '雾渡记' });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  assert.equal(fx.host.asks.length, 1, '保存必须有独立的作者确认');
  assert.equal(singleQuestion(fx.host.asks[0]).id, 'unregistered-write');
  const after = await fx.files();
  assert.equal(after['正文/第001章-雾渡.md'], text, '保存后应写入与预览同版的首章');
  const index = JSON.parse(after['.writing/project.json']);
  assert.equal(Array.isArray(index.chapters), true);
  assert.equal(index.chapters.length, 1);
  assert.equal(index.chapters[0].order, 1);
  assert.equal(index.chapters[0].revisionId, sha(text));
  assert.equal(Object.keys(after).some(path => path.includes('第000章')), false, '不得造第零章');
  assert.equal(fx.bookRows(), 0, '旧首章开书不建试读书位');
  assert.equal(fx.calls.length, 0);
});

test('[开书·新路] propose→确认→rehearse→respond→同版完整首章 prepare/review/preview；不写盘不登记不建书位', async t => {
  const fx = await makeBook(t);
  fx.installActors(flowHandler);
  const before = await fx.files();
  const brief = oralBrief();

  // 1) 资料/口头提案授权：独立第一问。
  fx.queueConfirm('entry-scene-brief');
  const proposed = await fx.entry('propose', brief);
  assertProposeReceipt(proposed, { brief });
  assert.equal(fx.host.asks.length, 1);
  const briefQuestion = singleQuestion(fx.host.asks[0]);
  const briefText = `${briefQuestion.question}\n${briefQuestion.detail ?? ''}`;
  assert.match(briefText, /口头/u);
  assert.match(briefText, /不是既有史实/u, '口头提案须说明不是既有史实');
  assert.match(briefText, /仅限本场/u, '口头提案须说明仅限本场');
  for (const token of [OWNER, CUTOFF, AT, '阿箬', '沈砚', '灯婆', ...LOCKED, ...RESERVED]) {
    assert.ok(briefText.includes(token), `brief 问题 detail 应含 ${token}`);
  }
  assert.ok(briefText.includes(T.aDoing1.slice(0, 10)), 'brief 问题 detail 应含 doing 摘要，作者才能判断手头事');
  assert.deepEqual(labelsOf(briefQuestion), [BRIEF_CONFIRM, CANCEL], '确认/取消文案应稳定');
  assert.equal(fx.calls.length, 0, '作者确认资料前不得派演员');
  assert.deepEqual(await fx.files(), before, 'propose 不得写盘');
  assert.equal(fx.bookRows(), 0, 'propose 不得建书位');
  const proposeText = fx.render(ENTRY, { action: 'propose' }, proposed);
  assert.match(proposeText, /不写盘/u);
  assert.match(proposeText, /不登记/u);
  assert.ok(proposeText.includes(OWNER));
  assert.ok(proposeText.includes(AT));
  assert.ok(proposeText.includes(proposed.source.revision), 'propose render 应显示修订');

  // 2) 演员授权：独立第二问，明示人数/两拍/上限。
  fx.queueConfirm('entry-scene-actors');
  const rehearsed = await fx.entry('rehearse');
  assert.equal(rehearsed.ok, true, JSON.stringify(rehearsed));
  assert.equal(rehearsed.action, 'rehearse');
  assert.equal(rehearsed.formalStateWritten, false);
  assert.equal(rehearsed.briefId, proposed.briefId);
  assert.equal(rehearsed.peopleCount, 3);
  assert.equal(rehearsed.maxBeats, 2);
  assert.equal(rehearsed.maxCalls, 6);
  assert.equal(fx.calls.length, 3, '第一拍每人一次、共 3 次');
  assert.equal(fx.host.asks.length, 2);
  const actorsQuestion = singleQuestion(fx.host.asks[1]);
  const actorsText = `${actorsQuestion.question}\n${actorsQuestion.detail ?? ''}`;
  assert.match(actorsQuestion.question, /允许本场人物试演吗/u);
  assert.ok(actorsText.includes('本场 3 人；最多 2 拍（第二拍可不发生）；额外模型调用上限 6 次（每人每拍最多一次）。'), actorsText);
  assert.match(actorsText, /费用/u);
  assert.deepEqual(labelsOf(actorsQuestion), [ACTORS_CONFIRM, CANCEL]);
  assertRowsPublic(rehearsed.rows);
  assert.equal(rehearsed.rows.length, 3);
  assert.deepEqual(rehearsed.rows.map(row => row.actor), [...CAST]);
  const rowA = rehearsed.rows.find(row => row.actor === '阿箬');
  const rowB = rehearsed.rows.find(row => row.actor === '沈砚');
  const rowC = rehearsed.rows.find(row => row.actor === '灯婆');
  assert.equal(rowA.state, 'candidate');
  assert.equal(rowA.outcome, 'speak');
  assert.equal(rowA.text, S.aSpeak);
  assert.equal(typeof rowA.ref, 'string');
  assert.equal(rowB.state, 'candidate');
  assert.equal(rowB.outcome, 'act');
  assert.equal(rowB.text, S.bAct);
  assert.equal(rowC.state, 'silent');
  assert.equal(rowC.ref, undefined);
  assert.equal(rowC.text, undefined);
  assert.deepEqual(rehearsed.retainable, [], 'rehearse 后 retainable 还应为空（只有 respond 后可有）');
  const rehearseText = fx.render(ENTRY, { action: 'rehearse' }, rehearsed);
  assert.match(rehearseText, /候选/u);
  assert.match(rehearseText, /不是已发生/u);
  assert.match(rehearseText, /不写入正文/u);
  assert.ok(rehearseText.includes('最多 2 拍'));
  assert.ok(rehearseText.includes('6 次'));
  assert.ok(rehearseText.includes(S.aSpeak));
  assert.equal(rehearseText.includes('PRIVATE_A_NOTE'), false, 'render 不得漏出演员私念');
  assert.equal(fx.prompts.some(prompt => prompt.includes('PRIVATE_A_NOTE')), false);

  // 3) 第二拍：主笔明选阿箬的话，转给沈砚（听清、认源）；不再问作者。
  const responded = await fx.entry('respond', {
    selected: [rowA.ref],
    deliveries: [{ ref: rowA.ref, to: '沈砚', channel: 'heard', fragment: S.aSpeak, recognized: true }],
  });
  assert.equal(responded.ok, true, JSON.stringify(responded));
  assert.equal(responded.action, 'respond');
  assert.equal(responded.formalStateWritten, false);
  assert.equal(responded.briefId, proposed.briefId);
  assert.equal(responded.maxBeats, 2);
  assert.equal(responded.maxCalls, 6);
  assert.equal(fx.host.asks.length, 2, '第二拍不得再向作者提授权问题');
  assert.equal(fx.calls.length, 6, '两拍每人一次恰好 6 次，等于上限');
  assert.deepEqual([...responded.retainable].sort(), [rowA.ref].sort(), 'retainable 只能来自第一拍已选外显');
  assert.equal(responded.rows.find(row => row.actor === '沈砚').text, S.bResp);
  assert.equal(responded.rows.find(row => row.actor === '灯婆').text, S.cResp);
  const respondText = fx.render(ENTRY, { action: 'respond' }, responded);
  assert.match(respondText, /第二拍/u);
  assert.match(respondText, /至多两拍|不再派发演员/u);
  assert.match(respondText, /候选不是已发生/u);
  assert.ok(respondText.includes('6 次'));
  assert.deepEqual(await fx.files(), before, '试演全程不得写文件');
  assert.equal(fx.bookRows(), 0, '试演不得建书位');
  assert.equal(fx.domainNames().every(name => name === BOOK), true, '不得新开别的持久化域');

  // 4) 主笔自行取舍，写成完整首章，同版 prepare→review→preview。
  const full = [
    '# 第一章 雾渡',
    '',
    `阿箬没有立刻动身。她说：“${S.aSpeak}”`,
    `沈砚没有照她说的做，只是${S.bAct}`,
    '',
    '茶棚外的雾还没散。主笔把两段候选改成了自己的叙述。',
    '',
  ].join('\n');
  const prepared = await fx.opening('prepare', { chapterTitle: '雾渡', text: full });
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  assert.equal(prepared.revision, sha(full));
  const ref = { draftId: prepared.draftId, revision: prepared.revision };
  const reviewed = await fx.opening('review', { ...ref, verdict: 'pass', summary: '已读完这一版。', findings: [] });
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  const previewed = await fx.opening('preview', ref);
  assert.equal(previewed.ok, true, JSON.stringify(previewed));
  assert.equal(previewed.draftId, prepared.draftId);
  assert.equal(previewed.revision, sha(full));
  assert.equal(previewed.text, full);
  assert.equal(fx.host.asks.length, 2, '首章 prepare/review/preview 不额外问作者');
  assert.deepEqual(await fx.files(), before, '预览完也尚未保存');
  assert.equal(fx.bookRows(), 0, '试演+预览都不建书位');

  // 5) 保存是第三次独立确认。
  fx.queue('unregistered-write');
  const saved = await fx.opening('save', { ...ref, projectTitle: '雾渡记' });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  assert.equal(fx.host.asks.length, 3, '保存必须单独确认');
  const after = await fx.files();
  assert.equal(after['正文/第001章-雾渡.md'], full);
  const index = JSON.parse(after['.writing/project.json']);
  assert.equal(index.chapters.length, 1);
  assert.equal(index.chapters[0].order, 1);
  assert.equal(index.chapters[0].revisionId, sha(full));
  assert.equal(Object.keys(after).some(path => path.includes('第000章')), false);
  assert.equal(fx.bookRows(), 0, '保存首章仍不应建试读书位');
});

test('[来源·Markdown] 只读所选一份 .md；fixed 引文按 LF 归一；路径/修订/owner/cutoff 进回执不进演员包', async t => {
  const fx = await makeBook(t);
  await mkdir(join(fx.root, '资料'), { recursive: true });
  const mdText = MD_TEXT.replace(/\n/gu, '\r\n'); // 原文 CRLF，引文 LF：按 LF 归一后应找到
  await writeFile(join(fx.root, MD_PATH), mdText, 'utf8');
  await writeFile(join(fx.root, '资料/另一份.md'), '另一份材料：OTHER_FILE_SECRET 不得进入本场。\n', 'utf8');
  const reads = [];
  const listings = [];
  const fsService = fx.host.services.get('fs');
  const originalReadText = fsService.readText.bind(fsService);
  const originalListDir = fsService.listDir.bind(fsService);
  fsService.readText = async (target, signal) => {
    reads.push({ target: target.targetKey, askCount: fx.host.asks.length, askIds: fx.host.asks.map(r => singleQuestion(r).id) });
    return originalReadText(target, signal);
  };
  fsService.listDir = async (target, signal) => { listings.push(target.targetKey); return originalListDir(target, signal); };
  fx.installActors(() => ({ outcome: 'silent', text: '' }));

  // R1-2：Markdown 先问只读许可 entry-scene-read，同意后才 readText，读完才问 entry-scene-brief。
  fx.queueReadConfirm();
  let readsWhenBriefAsked = -1;
  fx.host.answer(async request => {
    const q = singleQuestion(request);
    assert.equal(q.id, 'entry-scene-brief');
    readsWhenBriefAsked = reads.length;
    return { selected: [confirmLabel(q)] };
  });
  const brief = mdBrief();
  const proposed = await fx.entry('propose', brief);
  assertProposeReceipt(proposed, { brief, kind: 'markdown', sourcePath: MD_PATH, expectedRevision: sha(mdText) });
  assert.equal(fx.host.asks.length, 2, '一次只读许可 + 一次提案确认');
  assert.deepEqual(fx.host.asks.map(r => singleQuestion(r).id), ['entry-scene-read', 'entry-scene-brief']);

  // 第一问：只读这份文件；detail 不得含正文/引文/revision。
  const readQuestion = singleQuestion(fx.host.asks[0]);
  const readQuestionText = `${readQuestion.question}\n${readQuestion.detail ?? ''}`;
  assert.equal(readQuestion.id, 'entry-scene-read');
  assert.match(readQuestion.question, /只读/u);
  assert.match(readQuestion.question, /Markdown/u);
  assert.match(readQuestionText, /尚未读取/u);
  assert.match(readQuestionText, /同意后才会读取/u);
  assert.match(readQuestionText, /本场/u);
  for (const token of [MD_PATH, OWNER, CUTOFF, AT, '阿箬', '沈砚', '灯婆']) {
    assert.ok(readQuestionText.includes(token), `只读权限 detail 应含 ${token}`);
  }
  assert.match(readQuestionText, /选读 ≠ 采用提案 ≠ 演员试演 ≠ 保存/u);
  for (const forbidden of [sha(mdText), '潮镇临水，秋末多雾。', '灯下有约', '跑码头的客人讲过一个书外掌故']) {
    assert.equal(readQuestionText.includes(forbidden), false, `只读权限 detail 不得含 ${forbidden}`);
  }
  assert.deepEqual(labelsOf(readQuestion), [READ_CONFIRM, CANCEL]);

  // 同意后才 readText；brief 提问时正文已经读完一次。
  assert.ok(reads.length > 0, '同意后应读取所选 Markdown');
  assert.equal(reads[0].askCount, 1, '第一次 readText 时只问过只读权限题');
  assert.deepEqual(reads[0].askIds, ['entry-scene-read']);
  assert.equal(readsWhenBriefAsked, 1, 'entry-scene-brief 提问时正文已经读完一次');

  // 第二问：提案确认 detail 含逐条内容/引文/role，也仍保留来源/修订/owner/cutoff/at/计数等旧 token。
  const question = singleQuestion(fx.host.asks[1]);
  assert.equal(question.id, 'entry-scene-brief');
  const questionText = `${question.question}\n${question.detail ?? ''}`;
  assert.match(question.question, /提案/u);
  assert.match(questionText, /Markdown/u);
  assert.match(questionText, /本场/u);
  for (const token of [MD_PATH, sha(mdText), OWNER, CUTOFF, AT, '阿箬']) {
    assert.ok(questionText.includes(token), `Markdown brief 提问 detail 应含 ${token}`);
  }
  assert.match(questionText, /已定 \d+/u, '应给出已定条数');
  assert.match(questionText, /主笔提议 \d+/u, '应给出提议条数');
  assert.match(questionText, /传闻 \d+/u);
  assert.match(questionText, /未知 \d+/u);
  // R1-2 新增：逐条 text、quote、role 中英文与方向字段必须真的在确认 detail 里。
  assert.ok(questionText.includes('文本：阿箬的爹曾在渡口撑船，留下一支旧桨。'), 'brief detail 应逐条显示 text 原文');
  assert.ok(questionText.includes(`引文：「${MD_QUOTES.hist}」`), 'brief detail 应显示逐字引文原文');
  assert.ok(questionText.includes('引文已在所选 Markdown 逐字找到'), '应说明引文已逐字找到');
  assert.ok(questionText.includes('引文存在≠推断成立'), '应说明引文存在不等于推断成立');
  assert.ok(questionText.includes('debtor（欠款人 debtor）'), '应显示 debtor 中英文 role');
  assert.ok(questionText.includes('creditor（债权人 creditor）'), '应显示 creditor 中英文 role');
  assert.ok(questionText.includes('debtKind=debt（欠付）') && questionText.includes('counterparty=舅舅')
    && questionText.includes('status=open（未结）'), '应显示 obligation 的 debtKind/counterparty/status');
  assert.ok(questionText.includes('heard=half（只听见半句）'), '应显示 saying 的 heard 属性');
  assert.ok(questionText.includes('origin=real-world（书外掌故，不是本世界已发生的历史）'), '应显示 saying 的 origin 属性');
  assert.deepEqual(labelsOf(question), [BRIEF_CONFIRM, CANCEL]);

  // 只读了作者选定的这一份；没有搜其他文件/整个目录。
  assert.ok(reads.length > 0);
  assert.equal(reads.every(item => item.target.endsWith('渡口旧事.md')), true,
    `只应读取所选 Markdown：${reads.map(item => item.target).join(', ')}`);
  assert.equal(reads.some(item => item.target.includes('另一份')), false, '不得读取同目录未选的另一份文件');
  assert.equal(reads.every(item => item.askIds.length >= 1 && item.askIds[0] === 'entry-scene-read'), true,
    '所有 readText 都发生在读权限题之后');
  assert.equal(listings.some(path => path.replaceAll('\\', '/').endsWith('/资料') || path === fx.root), false,
    `不得列举工作区/资料目录搜全库：${listings.join(', ')}`);

  fx.queueConfirm('entry-scene-actors');
  const rehearsed = await fx.entry('rehearse');
  assert.equal(rehearsed.ok, true, JSON.stringify(rehearsed));
  assert.equal(fx.calls.length, 3);
  const callOf = actor => fx.calls.find(call => call.actor === actor);
  for (const actor of CAST) {
    const prompt = callOf(actor).prompt;
    assert.equal(prompt.includes('OTHER_FILE_SECRET'), false, '未选文件不得进材料');
    for (const forbidden of [OWNER, CUTOFF, MD_PATH, sha(mdText), '"quote"', '潮镇临水，秋末多雾。',
      '跑码头的客人讲过一个书外掌故', '不知后文']) {
      assert.equal(prompt.includes(forbidden), false, `${actor} 的演员包不得含 ${forbidden}`);
    }
    assert.equal(callOf(actor).packet.entryLife.asOf, AT);
  }
  const a = callOf('阿箬');
  const aLife = a.packet.entryLife;
  assert.equal(aLife.asOf, AT);
  assert.equal(a.packet.situation.location, PLACE);
  assert.equal(a.packet.situation.doing, '阿箬正在灶间翻晒一篮干鱼。');
  assert.deepEqual(aLife.history.find(item => item.text.includes('旧桨')),
    { text: '阿箬的爹曾在渡口撑船，留下一支旧桨。', basis: 'fixed' });
  assert.deepEqual(aLife.doing.find(item => item.text.includes('干鱼')),
    { text: '阿箬正在灶间翻晒一篮干鱼。', basis: 'fixed' });
  assert.deepEqual(aLife.sayings.find(item => item.text.includes('灯下有约')), {
    text: '“灯下有约”的半句旧话', basis: 'fixed', heard: 'half', origin: 'in-world',
    sourceKnown: false, meaningKnown: false, belief: 'unknown',
  });
  assert.deepEqual(aLife.sayings.find(item => item.text.includes('系舟')), {
    text: '前朝相公在此系舟的掌故。', basis: 'fixed', heard: 'whole', origin: 'real-world',
    sourceKnown: false, meaningKnown: false, belief: 'rejects',
  });
  assert.deepEqual(aLife.obligations.find(item => item.text.includes('三斗米')), {
    text: '阿箬的舅舅借过她家三斗米，至今未还。', basis: 'fixed', debtKind: 'debt',
    role: 'debtor', counterparty: '舅舅', status: 'open',
  });
  assert.equal(aLife.unknowns.includes(T.aUnknown), true);
  // 他人只有 proposal 材料：仍是 proposal，不冒充 fixed（没有 quote 也可）。
  const b = callOf('沈砚');
  assert.equal(b.packet.entryLife.history.find(item => item.text === T.bHist).basis, 'proposal');
  assert.equal(JSON.stringify(a.packet).includes('"quote"'), false, '演员包不得带 quote 字段');
  // 生活说明必须把关键区别说给演员。
  const note = aLife.note;
  for (const word of ['history', 'feelings', 'plans', 'doing', 'sayings', 'real-world', 'obligations',
    'unknowns', 'basis=fixed', 'proposal', 'rumor', 'perceived']) {
    assert.ok(note.includes(word), `ENTRY_LIFE_NOTE 应说明 ${word}`);
  }
  assert.match(note, /不等于.*做成/u);
  assert.match(note, /听过不等于读过原书/u);
  assert.match(note, /不得说反/u);
  assert.match(note, /不是本世界已发生的历史/u);
  assert.equal(b.packet.entryLife.note, note, '所有人拿到同一份生活说明');
});

test('[来源·Markdown 反例] fixed 缺 quote / 假 quote / 提议带假 quote / 引文只在别的文件：拒绝、不问、不派', async t => {
  const fx = await makeBook(t);
  await mkdir(join(fx.root, '资料'), { recursive: true });
  await writeFile(join(fx.root, MD_PATH), MD_TEXT, 'utf8');
  await writeFile(join(fx.root, '资料/另一份.md'), 'OTHER_FILE_ONLY：这段原文不在被选文件里。\n', 'utf8');
  fx.installActors(() => { throw new Error('校验失败不应派演员'); });

  const reads = [];
  const fsService = fx.host.services.get('fs');
  const originalReadText = fsService.readText.bind(fsService);
  fsService.readText = async (target, signal) => {
    reads.push(target.targetKey);
    return originalReadText(target, signal);
  };

  // R1-2：读后引文核对失败 → 先问过 entry-scene-read（同意后 readText），随后 invalid，不再问 brief。
  // “quote 只有空白”是读前形状校验，仍在问/读之前就被拒：0 问 0 读。
  const cases = [];
  {
    const people = mdPeople();
    delete people[0].life[0].quote;
    cases.push({ name: 'fixed 缺 quote', brief: { ...mdBrief(), people }, forbidden: [], readFirst: true });
  }
  {
    const people = mdPeople();
    people[0].life[0].quote = '潮镇临水，秋末多雾。这一段原文根本不存在 XYZZY_QUOTE。';
    cases.push({ name: 'fixed 假 quote', brief: { ...mdBrief(), people }, forbidden: ['XYZZY_QUOTE'], readFirst: true });
  }
  {
    const people = mdPeople();
    const proposal = people[0].life.find(item => item.basis === 'proposal');
    proposal.quote = '主笔临时写下的假引文 QQ_FAKE_QUOTE。';
    cases.push({ name: '提议带假 quote', brief: { ...mdBrief(), people }, forbidden: ['QQ_FAKE_QUOTE'], readFirst: true });
  }
  {
    const people = mdPeople();
    people[0].life[0].quote = 'OTHER_FILE_ONLY：这段原文不在被选文件里。';
    cases.push({ name: '引文只在别的文件', brief: { ...mdBrief(), people }, forbidden: ['OTHER_FILE_ONLY'], readFirst: true });
  }
  {
    const people = mdPeople();
    people[0].life[0].quote = '   ';
    cases.push({ name: 'quote 只有空白', brief: { ...mdBrief(), people }, forbidden: [], readFirst: false });
  }

  for (const { name, brief, forbidden, readFirst } of cases) {
    const asksBefore = fx.host.asks.length;
    const readsBefore = reads.length;
    if (readFirst) fx.queueReadConfirm();
    const result = await fx.entry('propose', brief);
    assertEntryFailure(result, { forbidden: [...forbidden, 'XYZZY_QUOTE'] });
    assert.equal(result.code, 'entry_scene_invalid', `${name} 属材料不合法`);
    if (readFirst) {
      // 读后引文核对失败：只多问过读权限题，同意后确实读了原文，但不再问 brief、不派发。
      assert.equal(fx.host.asks.length, asksBefore + 1, `${name}：读后校验失败只应多问一次读权限题`);
      const lastQuestion = singleQuestion(fx.host.asks.at(-1));
      assert.equal(lastQuestion.id, 'entry-scene-read', `${name}：引文非法不得再问提案确认`);
      assert.deepEqual(labelsOf(lastQuestion), [READ_CONFIRM, CANCEL]);
      assert.equal(reads.length, readsBefore + 1, `${name}：同意读后确实读过原文一次（引文核对发生在读之后）`);
      assert.equal(reads.at(-1).endsWith('渡口旧事.md'), true, `${name}：只读所选这一份`);
      assert.equal(fx.host.asks.slice(asksBefore).some(request => singleQuestion(request).id === 'entry-scene-brief'), false,
        `${name}：引文非法不得再问 entry-scene-brief`);
    } else {
      // 读前形状校验（quote 只有空白）在问与读之前就被拒：0 问 0 读。
      assert.equal(fx.host.asks.length, asksBefore, `${name}：读前校验失败不得问作者`);
      assert.equal(reads.length, readsBefore, `${name}：读前校验失败不得读取正文`);
    }
    assert.equal(fx.calls.length, 0, `${name}：不得派演员`);
  }
  assertEntryFailure(await fx.entry('rehearse'), { code: 'entry_scene_stale' });
  assert.equal(fx.calls.length, 0);
});

test('[来源·口头] 无文件提案须确认且非既有史实仅本场；拒答不派；同提案修订可复现；proposal 不冒充 fixed', async t => {
  const fx = await makeBook(t);
  fx.installActors(() => ({ outcome: 'silent', text: '' }));
  const brief = oralBrief();

  // 拒答：不记录、不派发。
  fx.queueCancel('entry-scene-brief');
  const declined = await fx.entry('propose', brief);
  assertEntryFailure(declined, { code: 'entry_scene_declined' });
  assert.equal(fx.host.asks.length, 1);
  const q = singleQuestion(fx.host.asks[0]);
  const qText = `${q.question}\n${q.detail ?? ''}`;
  assert.match(qText, /口头/u);
  assert.match(qText, /不是既有史实/u);
  assert.match(qText, /仅限本场/u);
  for (const token of [OWNER, CUTOFF, AT, '阿箬', '沈砚', '灯婆', ...LOCKED, ...RESERVED]) {
    assert.ok(qText.includes(token), `口头提案 detail 应含 ${token}`);
  }
  assert.deepEqual(labelsOf(q), [BRIEF_CONFIRM, CANCEL]);
  assert.equal(fx.calls.length, 0);
  assertEntryFailure(await fx.entry('rehearse'), { code: 'entry_scene_stale' });
  assert.equal(fx.calls.length, 0);
  assert.equal(fx.host.asks.length, 1, '没有 brief 时 rehearse 不应再问');

  // 再提案并确认。
  fx.queueConfirm('entry-scene-brief');
  const ok = await fx.entry('propose', brief);
  assertProposeReceipt(ok, { brief, kind: 'oral' });
  assert.equal(ok.source.kind, 'oral');
  assert.equal(Object.hasOwn(ok.source, 'path'), false);

  // 同一口头提案：规范化修订/简报号应稳定可复现。
  fx.queueConfirm('entry-scene-brief');
  const again = await fx.entry('propose', brief);
  assert.equal(again.ok, true, JSON.stringify(again));
  assert.equal(again.source.revision, ok.source.revision, '同一口头提案的规范化修订应稳定');
  assert.equal(again.briefId, ok.briefId, '同一口头提案的简报号应稳定');

  // 演员第一拍：proposal 保持 proposal、不是史实。
  fx.queueConfirm('entry-scene-actors');
  const rehearsed = await fx.entry('rehearse');
  assert.equal(rehearsed.ok, true, JSON.stringify(rehearsed));
  assert.equal(fx.calls.length, 3);
  const a = fx.calls.find(call => call.actor === '阿箬');
  const proposalDoing = a.packet.entryLife.doing.find(item => item.text === T.aDoing2);
  assert.deepEqual(proposalDoing, { text: T.aDoing2, basis: 'proposal' });
  assert.match(a.packet.entryLife.note, /proposal 是经作者本场确认的提议、不是既有史实/u);
  assert.equal(a.packet.entryLife.asOf, AT);
  // 口头提案不把历史项标成 fixed 的造假：fixed 项保持 fixed，但演员包不出现来源元数据。
  assert.equal(JSON.stringify(a.packet).includes('sourcePath'), false);
  assert.equal(JSON.stringify(a.packet).includes(OWNER), false);
});

test('[来源·越界] ..、.writing、非 md、绝对路径、目录、缺失文件都被拒：不问、不读、不派', async t => {
  const fx = await makeBook(t);
  await mkdir(join(fx.root, '资料'), { recursive: true });
  await mkdir(join(fx.root, '.writing'), { recursive: true });
  await writeFile(join(fx.root, MD_PATH), MD_TEXT, 'utf8');
  await writeFile(join(fx.root, '资料/说明.txt'), 'TXT_ONLY', 'utf8');
  await writeFile(join(fx.root, '.writing/private.md'), 'HIDDEN_SECRET', 'utf8');
  const reads = [];
  const fsService = fx.host.services.get('fs');
  const originalReadText = fsService.readText.bind(fsService);
  fsService.readText = async (target, signal) => { reads.push(target.targetKey); return originalReadText(target, signal); };
  fx.installActors(() => { throw new Error('非法来源不应派演员'); });

  const cases = [
    ['..', '../outside.md'],
    ['.writing', '.writing/private.md'],
    ['非 md', '资料/说明.txt'],
    ['绝对路径', join(fx.root, MD_PATH)],
    ['目录', '资料'],
    ['缺失文件', '资料/没有这份.md'],
    ['反斜杠', '资料\\渡口旧事.md'],
    ['空串', ''],
  ];
  for (const [name, sourcePath] of cases) {
    const result = await fx.entry('propose', mdBrief(sourcePath));
    assertEntryFailure(result, { forbidden: ['HIDDEN_SECRET', 'TXT_ONLY'] });
    assert.equal(result.code, 'entry_scene_invalid', `${name} 应判材料不合法`);
    if (sourcePath.length > 0) {
      assert.equal(result.message.includes(sourcePath), false, `${name}：失败 message 不得回显路径`);
    }
    assert.equal(fx.host.asks.length, 0, `${name}：非法来源不得问作者`);
    assert.equal(fx.calls.length, 0, `${name}：不得派演员`);
  }
  assert.equal(reads.some(path => path.includes('private.md') || path.includes('说明.txt')), false,
    '非法来源不得读取文件内容');
  assert.equal(reads.some(path => path.endsWith('渡口旧事.md')), false, '路径不合法时不应读源');
});

/* -------------------------------------------------------------------------- */
/* 第二组：来源失效、身份与作用域                                              */
/* -------------------------------------------------------------------------- */

async function mdBook(t, mdText = MD_TEXT) {
  const fx = await makeBook(t);
  await mkdir(join(fx.root, '资料'), { recursive: true });
  await writeFile(join(fx.root, MD_PATH), mdText, 'utf8');
  return fx;
}

test('[来源·失效] 确认后资料内容变更：rehearse 判 stale、零派发；重试也不派', async t => {
  const fx = await mdBook(t);
  fx.installActors(() => { throw new Error('资料失效不应派演员'); });
  fx.queueReadConfirm();
  fx.queueConfirm('entry-scene-brief');
  assert.equal((await fx.entry('propose', mdBrief())).ok, true);
  await writeFile(join(fx.root, MD_PATH), `${MD_TEXT}\n后补一句：阿箬其实已经离开潮镇。\n`, 'utf8');
  const result = await fx.entry('rehearse');
  assertEntryFailure(result, { code: 'entry_scene_stale', forbidden: ['阿箬其实已经离开潮镇', MD_PATH] });
  assert.equal(fx.calls.length, 0);
  assert.equal(fx.host.asks.length, 2, '只问过 read + brief 两问；资料已变不得再问演员授权');
  assertEntryFailure(await fx.entry('rehearse'));
  assert.equal(fx.calls.length, 0);
});

test('[来源·失效] 同路径换文件（同字节、不同 inode/指纹）也判 stale，不派', async t => {
  const fx = await mdBook(t);
  fx.installActors(() => { throw new Error('资料失效不应派演员'); });
  fx.queueReadConfirm();
  fx.queueConfirm('entry-scene-brief');
  assert.equal((await fx.entry('propose', mdBrief())).ok, true);
  await unlink(join(fx.root, MD_PATH));
  await writeFile(join(fx.root, MD_PATH), MD_TEXT, 'utf8'); // 同路径、同字节，inode 变了
  const result = await fx.entry('rehearse');
  assertEntryFailure(result, { code: 'entry_scene_stale' });
  assert.equal(fx.calls.length, 0);
  assert.equal(fx.host.asks.length, 2, '只问过 read + brief 两问');
});

test('[来源·失效] brief 授权等待期间资料被改：确认后 stale、不派', async t => {
  // R1-2 新增：read 权限等待期间资料被改 → 同意后 stale，不读正文、不问 brief、不派。
  {
    const fx = await mdBook(t);
    fx.installActors(() => { throw new Error('资料已变不应派演员'); });
    const reads = [];
    const fsService = fx.host.services.get('fs');
    const originalReadText = fsService.readText.bind(fsService);
    fsService.readText = async (target, signal) => { reads.push(target.targetKey); return originalReadText(target, signal); };
    const asked = Promise.withResolvers();
    const release = Promise.withResolvers();
    fx.host.answer(async request => {
      const question = singleQuestion(request);
      assert.equal(question.id, 'entry-scene-read');
      asked.resolve();
      await release.promise;
      return { selected: [confirmLabel(question)] };
    });
    const pending = fx.entry('propose', mdBrief());
    await asked.promise;
    await writeFile(join(fx.root, MD_PATH), `${MD_TEXT}\n读权限等待期间追加。\n`, 'utf8');
    release.resolve();
    const result = await pending;
    assertEntryFailure(result, { code: 'entry_scene_stale', forbidden: ['读权限等待期间追加'] });
    assert.equal(reads.length, 0, '读权限等待期间资料变了：同意后也不得 readText');
    assert.equal(fx.calls.length, 0);
    assert.equal(fx.host.asks.length, 1, '不得再问 brief');
    assertEntryFailure(await fx.entry('rehearse'));
    assert.equal(fx.calls.length, 0);
  }

  // 原场景：brief 授权等待期间资料被改 → 确认后 stale、不派。
  {
    const fx = await mdBook(t);
    fx.installActors(() => { throw new Error('资料失效不应派演员'); });
    fx.queueReadConfirm();
    const asked = Promise.withResolvers();
    const release = Promise.withResolvers();
    fx.host.answer(async request => {
      const question = singleQuestion(request);
      assert.equal(question.id, 'entry-scene-brief');
      asked.resolve();
      await release.promise;
      return { selected: [confirmLabel(question)] };
    });
    const pending = fx.entry('propose', mdBrief());
    await asked.promise;
    await writeFile(join(fx.root, MD_PATH), `${MD_TEXT}\n等待期间追加。\n`, 'utf8');
    release.resolve();
    const result = await pending;
    assertEntryFailure(result, { code: 'entry_scene_stale' });
    assert.equal(fx.calls.length, 0);
    assert.equal(fx.host.asks.length, 2, 'read + brief 两问；资料变更后不再问');
    assertEntryFailure(await fx.entry('rehearse'));
    assert.equal(fx.calls.length, 0);
  }

  // R1-2 新增：read 权限等待期间所选文件被删 → 同意后 stale 或 invalid，不读不派、不问 brief。
  {
    const fx = await mdBook(t);
    fx.installActors(() => { throw new Error('资料已删不应派演员'); });
    const reads = [];
    const fsService = fx.host.services.get('fs');
    const originalReadText = fsService.readText.bind(fsService);
    fsService.readText = async (target, signal) => { reads.push(target.targetKey); return originalReadText(target, signal); };
    const asked = Promise.withResolvers();
    const release = Promise.withResolvers();
    fx.host.answer(async request => {
      const question = singleQuestion(request);
      assert.equal(question.id, 'entry-scene-read');
      asked.resolve();
      await release.promise;
      return { selected: [confirmLabel(question)] };
    });
    const pending = fx.entry('propose', mdBrief());
    await asked.promise;
    await unlink(join(fx.root, MD_PATH));
    release.resolve();
    const result = await pending;
    assertEntryFailure(result, { codes: ['entry_scene_stale', 'entry_scene_invalid'] });
    assert.equal(reads.length, 0, '读权限等待期间文件被删：同意后也不得 readText');
    assert.equal(fx.calls.length, 0);
    assert.equal(fx.host.asks.length, 1, '不得再问 brief');
    assertEntryFailure(await fx.entry('rehearse'));
    assert.equal(fx.calls.length, 0);
  }
});

test('[来源·失效] actors 授权等待期间资料被改：确认后 stale、零调用', async t => {
  const fx = await mdBook(t);
  fx.installActors(() => { throw new Error('资料失效不应派演员'); });
  fx.queueReadConfirm();
  fx.queueConfirm('entry-scene-brief');
  assert.equal((await fx.entry('propose', mdBrief())).ok, true);
  const asked = Promise.withResolvers();
  const release = Promise.withResolvers();
  fx.host.answer(async request => {
    const question = singleQuestion(request);
    assert.equal(question.id, 'entry-scene-actors');
    asked.resolve();
    await release.promise;
    return { selected: [confirmLabel(question)] };
  });
  const pending = fx.entry('rehearse');
  await asked.promise;
  await writeFile(join(fx.root, MD_PATH), `${MD_TEXT}\n等待演员授权时被改。\n`, 'utf8');
  release.resolve();
  const result = await pending;
  assertEntryFailure(result, { code: 'entry_scene_stale' });
  assert.equal(fx.calls.length, 0);
  assertEntryFailure(await fx.entry('rehearse'));
  assert.equal(fx.calls.length, 0);
});

test('[来源·失效] 首拍后资料变更：respond 不派第二拍，旧候选全失效', async t => {
  const fx = await mdBook(t);
  fx.installActors(packet => (packet.actor === '阿箬'
    ? { outcome: 'speak', text: '首拍只有这一句。' }
    : { outcome: 'silent', text: '' }));
  fx.queueReadConfirm();
  fx.queueConfirm('entry-scene-brief');
  assert.equal((await fx.entry('propose', mdBrief())).ok, true);
  fx.queueConfirm('entry-scene-actors');
  const first = await fx.entry('rehearse');
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(fx.calls.length, 3);
  const rowA = first.rows.find(row => row.state === 'candidate');
  assert.ok(rowA?.ref);
  await writeFile(join(fx.root, MD_PATH), `${MD_TEXT}\n首拍之后资料被改。\n`, 'utf8');
  const result = await fx.entry('respond', { selected: [rowA.ref], deliveries: [] });
  assertEntryFailure(result, { code: 'entry_scene_stale', dispatched: 3 });
  assert.equal(fx.calls.length, 3, '资料失效后不得派第二拍');
  assertEntryFailure(await fx.entry('respond', { selected: [rowA.ref], deliveries: [] }));
  assert.equal(fx.calls.length, 3);
});

test('[身份] 工作区根同路径重建（同路径、不同 inode）后旧 brief 失效，不派演员', async t => {
  const fx = await makeBook(t);
  fx.installActors(() => { throw new Error('身份改变不应派演员'); });
  fx.queueConfirm('entry-scene-brief');
  assert.equal((await fx.entry('propose', oralBrief())).ok, true);
  await rm(fx.root, { recursive: true, force: true });
  await mkdir(fx.root, { recursive: true });
  const result = await fx.entry('rehearse');
  assertEntryFailure(result, { codes: ['entry_scene_stale', 'entry_scene_unavailable', 'entry_scene_conflict'] });
  assert.equal(fx.calls.length, 0);
});

test('[身份] 项目子目录同路径重建后旧 brief 失效，不派演员', async t => {
  const fx = await makeBook(t);
  await mkdir(join(fx.root, '书'), { recursive: true });
  fx.installActors(() => { throw new Error('身份改变不应派演员'); });
  fx.queueConfirm('entry-scene-brief');
  const proposed = await fx.entry('propose', { ...oralBrief(), projectDir: '书' });
  assert.equal(proposed.ok, true, JSON.stringify(proposed));
  await rm(join(fx.root, '书'), { recursive: true, force: true });
  await mkdir(join(fx.root, '书'), { recursive: true });
  const result = await fx.entry('rehearse', { projectDir: '书' });
  assertEntryFailure(result, { codes: ['entry_scene_stale', 'entry_scene_unavailable', 'entry_scene_conflict'] });
  assert.equal(fx.calls.length, 0);
});

test('[身份] 换会话不能使用旧 brief；原会话的 brief 不被串走', async t => {
  const fx = await makeBook(t);
  fx.installActors(() => ({ outcome: 'silent', text: '' }));
  fx.queueConfirm('entry-scene-brief');
  assert.equal((await fx.entry('propose', oralBrief())).ok, true);
  const other = await fx.call(ENTRY, { action: 'rehearse' }, fx.host.agent('s2'));
  assertEntryFailure(other, { code: 'entry_scene_stale' });
  assert.equal(fx.calls.length, 0, '别的会话不得触发演员');
  assert.equal(fx.host.asks.length, 1, '别的会话不得复用旧授权提问');
  // 原会话仍能按自己的 brief 走。
  fx.queueConfirm('entry-scene-actors');
  const own = await fx.entry('rehearse');
  assert.equal(own.ok, true, JSON.stringify(own));
  assert.equal(fx.calls.length, 3);
});

test('[身份] 换工作目录旧 brief 失效；换回原目录也不能复活旧授权', async t => {
  const fx = await makeBook(t);
  await mkdir(join(fx.root, '别处'), { recursive: true });
  fx.installActors(() => { throw new Error('换目录不应派演员'); });
  fx.queueConfirm('entry-scene-brief');
  assert.equal((await fx.entry('propose', oralBrief())).ok, true);

  const away = fx.host.agent('s1', join(fx.root, '别处'));
  const awayResult = await fx.call(ENTRY, { action: 'rehearse' }, away);
  assertEntryFailure(awayResult, { code: 'entry_scene_stale' });
  assert.equal(fx.calls.length, 0);

  // 回到原 cwd：旧 brief 的授权已经改变过作用域，不得复活。
  // 先排一个确认回答：如果旧授权真的复活，它会拿到授权并真的派发，测试即可抓到。
  fx.host.agent('s1', fx.root);
  fx.queueConfirm('entry-scene-actors');
  const back = await fx.entry('rehearse');
  fx.host.answerQueue.length = 0;
  assertEntryFailure(back, { codes: ['entry_scene_stale', 'entry_scene_declined', 'entry_scene_conflict'] });
  assert.equal(fx.calls.length, 0, '换回原目录后旧授权仍不得派演员');

  // 重新 propose 并确认后可以正常开始。
  fx.queueConfirm('entry-scene-brief');
  assert.equal((await fx.entry('propose', oralBrief())).ok, true);
  fx.queueConfirm('entry-scene-actors');
  const fresh = await fx.entry('rehearse');
  assert.equal(fresh.ok, true, JSON.stringify(fresh));
  assert.equal(fx.calls.length, 3);
});

/* -------------------------------------------------------------------------- */
/* 第三组：重启、dispose、discard、授权与重放                                  */
/* -------------------------------------------------------------------------- */

test('[恢复·重启] 新 host 丢内存 brief：旧授权/旧候选不复活；持久书位照常恢复', async t => {
  const fx = await makeBook(t);
  fx.installActors(() => ({ outcome: 'silent', text: '' }));
  const first = '首章试稿：渡口的雾还没有散。\n';
  await rememberFirst(fx, first);
  assert.equal(fx.bookRows(), 1);
  const started = await fx.chapter('start');
  assert.equal(started.ok, true, JSON.stringify(started));
  assert.equal(started.order, 1, 'start 返回当前选中章的 order（刚记住的首章）');
  assert.equal(started.nextOrder, 2);
  fx.queueConfirm('entry-scene-brief');
  assert.equal((await fx.entry('propose', oralBrief())).ok, true);
  assert.equal(fx.calls.length, 0);
  const asksBeforeRestart = fx.host.asks.length;

  fx.newHost(); // 同一 root/backend 新宿主：内存态清空，持久行仍在
  assert.equal(fx.host.registered.has(ENTRY), true);
  assert.equal(fx.host.registered.has(CHAPTER), true);
  const asksOnNewHost = fx.host.asks.length;
  const revived = await fx.entry('rehearse');
  assertEntryFailure(revived, { code: 'entry_scene_stale' });
  assert.equal(fx.calls.length, 0, '重启后旧 brief 不得复活派发');
  assert.equal(fx.host.asks.length, asksOnNewHost, '重启后不得复用旧提问');

  const resumed = await fx.progress('resume');
  assert.equal(resumed.ok, true, JSON.stringify(resumed));
  assert.equal(resumed.text, first);
  assert.equal(resumed.revision, sha(first));
  const restarted = await fx.chapter('start');
  assert.equal(restarted.ok, true, JSON.stringify(restarted));
  assert.equal(restarted.order, 1);
  assert.equal(restarted.nextOrder, 2);

  // 同一个 session 在新 host 重新 propose 后可用。
  fx.queueConfirm('entry-scene-brief');
  assert.equal((await fx.entry('propose', oralBrief())).ok, true);
  fx.queueConfirm('entry-scene-actors');
  const again = await fx.entry('rehearse');
  assert.equal(again.ok, true, JSON.stringify(again));
  assert.equal(fx.calls.length, 3);
  assert.equal(fx.bookRows(), 1, '重启与重提案都不新增书位行');
});

test('[恢复·dispose] 卸载后工具注销且旧 brief 不生效；授权等待中卸载后确认也不派发', async t => {
  // 1) 已有 brief，卸载后直接执行旧定义。
  const fx = await makeBook(t);
  fx.installActors(() => ({ outcome: 'silent', text: '' }));
  fx.queueConfirm('entry-scene-brief');
  assert.equal((await fx.entry('propose', oralBrief())).ok, true);
  const definition = fx.definition();
  disposePlugin(fx);
  assert.equal(fx.host.registered.has(ENTRY), false, 'dispose 后应注销新工具');
  const after = await definition.execute({ action: 'rehearse' }, {
    callId: 'after-dispose', agent: fx.agent, signal: new AbortController().signal,
  });
  assertEntryFailure(after, { code: 'entry_scene_declined' });
  assert.equal(fx.calls.length, 0);
  assert.equal(fx.bookRows(), 0);

  // 2) brief 授权等待中 dispose：确认后也不得留下状态/派发。
  const fx2 = await makeBook(t);
  fx2.installActors(() => ({ outcome: 'silent', text: '' }));
  const asked = Promise.withResolvers();
  const release = Promise.withResolvers();
  fx2.host.answer(async request => {
    const question = singleQuestion(request);
    assert.equal(question.id, 'entry-scene-brief');
    asked.resolve();
    await release.promise;
    return { selected: [confirmLabel(question)] };
  });
  const pending = fx2.entry('propose', oralBrief());
  await asked.promise;
  disposePlugin(fx2);
  release.resolve();
  const result = await pending;
  assertEntryFailure(result, { code: 'entry_scene_declined' });
  assert.equal(fx2.calls.length, 0);
  assert.equal(fx2.bookRows(), 0);
  assert.equal(fx2.host.registered.has(ENTRY), false);
});

test('[操作] discard 清掉当前 brief、可重复；首拍后 discard 使 respond 失效；不写盘不问作者', async t => {
  const fx = await makeBook(t);
  fx.installActors(packet => (packet.actor === '阿箬'
    ? { outcome: 'speak', text: '阿箬第一拍的话。' }
    : { outcome: 'silent', text: '' }));
  const before = await fx.files();
  fx.queueConfirm('entry-scene-brief');
  assert.equal((await fx.entry('propose', oralBrief())).ok, true);
  const firstDiscard = await fx.entry('discard');
  assert.equal(firstDiscard.ok, true, JSON.stringify(firstDiscard));
  assert.equal(firstDiscard.action, 'discard');
  assert.equal(firstDiscard.formalStateWritten, false);
  assert.equal(firstDiscard.discarded, true);
  assert.equal(fx.host.asks.length, 1, 'discard 不应提问');
  assert.match(fx.render(ENTRY, { action: 'discard' }, firstDiscard), /丢弃/u);
  const secondDiscard = await fx.entry('discard');
  assert.equal(secondDiscard.ok, true, JSON.stringify(secondDiscard), '重复 discard 应幂等成功');
  assert.equal(fx.host.asks.length, 1);
  assertEntryFailure(await fx.entry('rehearse'), { code: 'entry_scene_stale' });
  assert.equal(fx.calls.length, 0);
  assert.deepEqual(await fx.files(), before);
  assert.equal(fx.bookRows(), 0);

  // 首拍之后 discard：respond 失效，不再派第二拍。
  fx.queueConfirm('entry-scene-brief');
  assert.equal((await fx.entry('propose', oralBrief())).ok, true);
  fx.queueConfirm('entry-scene-actors');
  const first = await fx.entry('rehearse');
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(fx.calls.length, 3);
  const rowA = first.rows.find(row => row.state === 'candidate');
  assert.ok(rowA?.ref);
  const thirdDiscard = await fx.entry('discard');
  assert.equal(thirdDiscard.ok, true, JSON.stringify(thirdDiscard));
  assertEntryFailure(await fx.entry('respond', { selected: [rowA.ref], deliveries: [] }));
  assert.equal(fx.calls.length, 3, 'discard 后不得再派第二拍');
  assert.deepEqual(await fx.files(), before);
  assert.equal(fx.bookRows(), 0);

  // 重新 propose 可用。
  fx.queueConfirm('entry-scene-brief');
  assert.equal((await fx.entry('propose', oralBrief())).ok, true);
  assert.equal(fx.host.asks.length, 4);
});

test('[授权·拒答] 演员授权拒答不派发；再次 rehearse 必须重新问、重新确认，不能静默派发', async t => {
  const fx = await makeBook(t);
  fx.installActors(() => { throw new Error('拒答后不得派演员'); });
  fx.queueConfirm('entry-scene-brief');
  assert.equal((await fx.entry('propose', oralBrief())).ok, true);
  assert.equal(fx.host.asks.length, 1);
  fx.queueCancel('entry-scene-actors');
  const declined = await fx.entry('rehearse');
  assertEntryFailure(declined, { code: 'entry_scene_declined' });
  assert.equal(fx.calls.length, 0, '拒答不得派发演员');
  assert.equal(fx.host.asks.length, 2, '演员授权是独立一问');
  const aq = singleQuestion(fx.host.asks[1]);
  assert.deepEqual(labelsOf(aq), [ACTORS_CONFIRM, CANCEL]);

  // 拒答没有消耗第一拍；再 rehearse 必须重新问、重新得到确认。
  fx.queueConfirm('entry-scene-actors');
  const retried = await fx.entry('rehearse');
  assert.equal(retried.ok, true, JSON.stringify(retried));
  assert.equal(fx.host.asks.length, 3, '每次 rehearse 都须重新取得演员授权');
  assert.equal(fx.calls.length, 3);
});

test('[授权·重放] 同 callId 同指纹返回同一结果且不重复提问/派发；不同指纹冲突；两拍封顶', async t => {
  const fx = await makeBook(t);
  fx.installActors(flowHandler); // 第一拍要有真实的 speak/act 候选，才能进入第二拍
  fx.queueConfirm('entry-scene-brief');
  assert.equal((await fx.entry('propose', oralBrief())).ok, true);

  fx.queueConfirm('entry-scene-actors');
  const first = await fx.raw('rehearse', {}, { callId: 'REH-1' });
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(fx.calls.length, 3);
  assert.equal(fx.host.asks.length, 2);
  const replay = await fx.raw('rehearse', {}, { callId: 'REH-1' });
  assert.deepEqual(replay, first, '同 callId 重放应返回同一结果');
  assert.equal(fx.calls.length, 3, '重放不得再派');
  assert.equal(fx.host.asks.length, 2, '重放不得再问');
  const conflict = await fx.raw('respond', { selected: [], deliveries: [] }, { callId: 'REH-1' });
  assertEntryFailure(conflict, { code: 'entry_scene_conflict' });
  assert.equal(fx.calls.length, 3);

  // 有候选可明选，才值得做第二拍。
  const rowA = first.rows.find(row => row.state === 'candidate');
  const respondArgs = { selected: [rowA.ref], deliveries: [] };
  const responded = await fx.raw('respond', respondArgs, { callId: 'RES-1' });
  assert.equal(responded.ok, true, JSON.stringify(responded));
  assert.equal(fx.calls.length, 6, '第二拍再派 3 次，总数等于上限 6');
  assert.equal(fx.host.asks.length, 2);
  const respondReplay = await fx.raw('respond', respondArgs, { callId: 'RES-1' });
  assert.deepEqual(respondReplay, responded, 'respond 同 callId 重放应返回同一结果');
  assert.equal(fx.calls.length, 6);
  assert.equal(fx.host.asks.length, 2);

  // 两拍封顶：新 callId 的 rehearse/respond 不得再多派。
  assertEntryFailure(await fx.raw('rehearse', {}, { callId: 'REH-2' }), { code: 'entry_scene_conflict' });
  assertEntryFailure(await fx.raw('respond', respondArgs, { callId: 'RES-2' }), { code: 'entry_scene_conflict' });
  assert.equal(fx.calls.length, 6, '两拍封顶：人数×2=6，不得超出');
  assert.equal(fx.host.asks.length, 2);
});

test('[授权·重入] 同 callId 在途重入共享结果、不同 callId 冲突；只问一次、只派一轮', async t => {
  const fx = await makeBook(t);
  fx.installActors(() => ({ outcome: 'silent', text: '' }));
  fx.queueConfirm('entry-scene-brief');
  assert.equal((await fx.entry('propose', oralBrief())).ok, true);
  const asked = Promise.withResolvers();
  const release = Promise.withResolvers();
  fx.host.answer(async request => {
    const question = singleQuestion(request);
    assert.equal(question.id, 'entry-scene-actors');
    asked.resolve();
    await release.promise;
    return { selected: [confirmLabel(question)] };
  });
  const asksBefore = fx.host.asks.length;
  const one = fx.raw('rehearse', {}, { callId: 'DUP-1' });
  await asked.promise;
  const same = fx.raw('rehearse', {}, { callId: 'DUP-1' });
  const other = fx.raw('rehearse', {}, { callId: 'DUP-2' });
  // 给不同 callId 的并发请求一点时间再放行；无论立即拒绝或晚回，都必须是安全失败。
  await new Promise(resolve => setTimeout(resolve, 60));
  release.resolve();
  const [a, b, c] = await Promise.all([one, same, other]);
  assert.equal(a.ok, true, JSON.stringify(a));
  assert.deepEqual(a, b, '同 callId 在途重入应共享首个结果');
  assertEntryFailure(c, { codes: ['entry_scene_conflict', 'entry_scene_stale'] });
  assert.equal(fx.host.asks.length, asksBefore + 1, '在途重入不得重复提问');
  assert.equal(fx.calls.length, 3, '在途重入不得重复派发');
});

test('[授权·失败] 错误/空回包/坏结构化不是 silent；不自动重抽（每人恰一次）', async t => {
  const fx = await makeBook(t);
  fx.installActors(packet => {
    if (packet.actor === '阿箬') return { __stopReason: 'error', __structured: undefined };
    if (packet.actor === '沈砚') return { __stopReason: 'completed', __structured: undefined };
    return { outcome: 'speak', text: '' };
  });
  fx.queueConfirm('entry-scene-brief');
  assert.equal((await fx.entry('propose', oralBrief())).ok, true);
  fx.queueConfirm('entry-scene-actors');
  const result = await fx.entry('rehearse');
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(fx.calls.length, 3, '失败不重抽：恰每人一次');
  assert.equal(result.rows.length, 3);
  for (const row of result.rows) {
    assert.equal(row.state, 'failed', `${row.actor} 应为 failed 而不是 silent：${JSON.stringify(row)}`);
    assert.equal(Object.hasOwn(row, 'ref'), false);
    assert.equal(Object.hasOwn(row, 'text'), false);
  }
  assert.deepEqual(result.retainable, []);
  const rendered = fx.render(ENTRY, { action: 'rehearse' }, result);
  for (const row of result.rows) assert.ok(rendered.includes(`${row.actor}：failed`), `失败行应明示 failed：${rendered}`);
  assertEntryFailure(await fx.entry('rehearse'), { code: 'entry_scene_conflict' });
  assert.equal(fx.calls.length, 3, '失败后不能重抽');
});

test('[授权·超时] 单人超时记 timeout，不重抽不补位；其余候选与沉默照常返回', async t => {
  const fx = await makeBook(t, { config: { ...CONFIG, actorStage: { timeoutMs: 1000 } } });
  fx.installActors(packet => {
    if (packet.actor === '沈砚') return new Promise(() => {}); // 永不安回
    if (packet.actor === '阿箬') return { outcome: 'speak', text: '阿箬先开口。' };
    return { outcome: 'silent', text: '' };
  });
  fx.queueConfirm('entry-scene-brief');
  assert.equal((await fx.entry('propose', oralBrief())).ok, true);
  fx.queueConfirm('entry-scene-actors');
  const startedAt = Date.now();
  const result = await fx.entry('rehearse');
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.ok(Date.now() - startedAt >= 900, '应等满单演员时限');
  assert.equal(fx.calls.length, 3, '超时也不重试');
  const rowB = result.rows.find(row => row.actor === '沈砚');
  assert.equal(rowB.state, 'timeout', JSON.stringify(rowB));
  assert.equal(Object.hasOwn(rowB, 'ref'), false);
  assert.equal(Object.hasOwn(rowB, 'text'), false);
  const rowA = result.rows.find(row => row.actor === '阿箬');
  assert.equal(rowA.state, 'candidate');
  assert.equal(rowA.outcome, 'speak');
  const rowC = result.rows.find(row => row.actor === '灯婆');
  assert.equal(rowC.state, 'silent');
  assertEntryFailure(await fx.entry('rehearse'), { code: 'entry_scene_conflict' });
  assert.equal(fx.calls.length, 3);
});

test('[授权·取消] 首拍在途中止：不返回可用候选、不重抽、respond 不可用', async t => {
  const fx = await makeBook(t);
  const gate = Promise.withResolvers();
  let started = 0;
  fx.installActors(() => { started += 1; if (started >= 3) gate.resolve(); return new Promise(() => {}); });
  fx.queueConfirm('entry-scene-brief');
  assert.equal((await fx.entry('propose', oralBrief())).ok, true);
  fx.queueConfirm('entry-scene-actors');
  const controller = new AbortController();
  const pending = fx.raw('rehearse', {}, { callId: 'ABORT-1', signal: controller.signal });
  await gate.promise;
  controller.abort();
  const result = await pending;
  if (result.ok === true) {
    assert.equal(result.rows.every(row => row.state === 'cancelled' && row.ref === undefined), true,
      `中止后不得留下候选或沉默：${JSON.stringify(result.rows)}`);
    assert.equal(result.retainable.length, 0);
  } else {
    assertEntryFailure(result, { codes: ['entry_scene_declined', 'entry_scene_stale'] });
  }
  assert.equal(fx.calls.length, 3, '中止后不得再派');
  const rowWithRef = result.ok === true ? result.rows.find(row => row.ref !== undefined) : undefined;
  assertEntryFailure(await fx.entry('respond', { selected: rowWithRef ? [rowWithRef.ref] : [], deliveries: [] }));
  assert.equal(fx.calls.length, 3, '中止后旧候选不得开启第二拍');
  assertEntryFailure(await fx.entry('rehearse'));
  assert.equal(fx.calls.length, 3, '取消后不重抽');
});

test('[授权·取消] 已中止的调用不提问不派发', async t => {
  const fx = await makeBook(t);
  fx.installActors(() => { throw new Error('已中止的调用不得派演员'); });
  fx.queueConfirm('entry-scene-brief');
  assert.equal((await fx.entry('propose', oralBrief())).ok, true);
  const before = fx.host.asks.length;
  const controller = new AbortController();
  controller.abort();
  const result = await fx.raw('rehearse', {}, { callId: 'ABORT-0', signal: controller.signal });
  assertEntryFailure(result, { code: 'entry_scene_declined' });
  assert.equal(fx.calls.length, 0);
  assert.equal(fx.host.asks.length, before, '已中止不得再问作者');
});

/* -------------------------------------------------------------------------- */
/* 第四组：同场变化——逐人投递、只选实收、半听、动作与提议                       */
/* -------------------------------------------------------------------------- */

test('[同场·首拍] 逐人只收本人入场前生活与同一 asOf；同拍互不可见；候选不是事实', async t => {
  const fx = await makeBook(t);
  fx.installActors(packet => {
    if (packet.actor === '阿箬') return { outcome: 'speak', text: '阿箬首拍台词', privateNote: 'PRIVATE_A_NOTE' };
    if (packet.actor === '沈砚') return { outcome: 'act', text: '沈砚首拍动作' };
    return { outcome: 'silent', text: '', privateNote: 'PRIVATE_C_NOTE' };
  });
  const before = await fx.files();
  fx.queueConfirm('entry-scene-brief');
  assert.equal((await fx.entry('propose', oralBrief())).ok, true);
  fx.queueConfirm('entry-scene-actors');
  const first = await fx.entry('rehearse');
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(fx.calls.length, 3);
  assert.deepEqual(await fx.files(), before, '首拍后仍不得写盘');
  assert.equal(fx.bookRows(), 0);
  const callOf = actor => fx.calls.find(call => call.actor === actor);

  for (const actor of CAST) {
    const packet = callOf(actor).packet;
    const prompt = callOf(actor).prompt;
    assert.equal(packet.version, 1);
    assert.equal(packet.actor, actor);
    assert.equal(packet.entryLife.asOf, AT, '所有人的入场时点必须完全相同');
    assert.equal(packet.situation.location, PLACE);
    assert.deepEqual(packet.situation.present, CAST.filter(name => name !== actor), '默认全员可见，按 people 顺序');
    assert.deepEqual(packet.perceived, [], '首拍前没有现场 perceived');
    assert.equal(packet.ownOutward, undefined, '首拍没有本人已发生外显');
    assert.deepEqual(packet.memories, [], '新入场路不得把旧 Life 再塞回 memories');
    assert.equal(packet.situation.atCut, undefined, '新入场路不得再走旧 atCut');
    assert.equal(packet.relationships.length, 0);
    for (const forbidden of [OWNER, CUTOFF, ...LOCKED, ...RESERVED, 'PRIVATE_A_NOTE', 'PRIVATE_C_NOTE',
      '阿箬首拍台词', '沈砚首拍动作', '"quote"', 'sourcePath']) {
      assert.equal(prompt.includes(forbidden), false, `${actor} 的首拍包不得含 ${forbidden}`);
    }
  }
  const a = callOf('阿箬').packet;
  const b = callOf('沈砚').packet;
  const c = callOf('灯婆').packet;
  assert.equal(a.entryLife.note, b.entryLife.note);
  assert.equal(a.entryLife.note, c.entryLife.note);
  assert.equal(a.situation.doing, `${T.aDoing1}；${T.aDoing2}`, 'doing 只取本人手头事，用“；”连接');
  assert.equal(b.situation.doing, T.bDoing);
  assert.equal(c.situation.doing, T.cDoing);
  assert.deepEqual(a.entryLife.doing, [
    { text: T.aDoing1, basis: 'fixed' },
    { text: T.aDoing2, basis: 'proposal' },
  ]);
  assert.deepEqual(a.entryLife.history, [{ text: T.aHist, basis: 'fixed' }]);
  assert.deepEqual(a.entryLife.feelings, [{ text: T.aFeel, basis: 'fixed' }]);
  assert.deepEqual(a.entryLife.plans, [{ text: T.aPlan, basis: 'fixed' }]);
  assert.deepEqual(b.entryLife.history, [{ text: T.bHist, basis: 'fixed' }]);
  assert.equal(a.entryLife.unknowns.includes(T.aUnknown), true);
  assert.equal(b.entryLife.unknowns.includes(T.bUnknown), true);
  assert.equal(c.entryLife.unknowns.includes(T.cUnknown), true);

  const ownA = [T.aHist, T.aFeel, T.aPlan, T.aDoing1, T.aDoing2, T.aSaidRumor, T.aSaidHalf, T.aSaidReal, T.aDebt, T.aUnknown];
  const ownB = [T.bHist, T.bFeel, T.bPlan, T.bDoing, T.bSaid, T.bDebt, T.bPromise, T.bUnknown];
  const ownC = [T.cHist, T.cDoing, T.cSaid, T.cPromise, T.cUnknown];
  for (const token of ownB) assert.equal(callOf('阿箬').prompt.includes(token), false, `阿箬的包串进沈砚的私事：${token}`);
  for (const token of ownC) assert.equal(callOf('阿箬').prompt.includes(token), false, `阿箬的包串进灯婆的私事：${token}`);
  for (const token of ownA) assert.equal(callOf('沈砚').prompt.includes(token), false, `沈砚的包串进阿箬的私事：${token}`);
  for (const token of ownC) assert.equal(callOf('沈砚').prompt.includes(token), false, `沈砚的包串进灯婆的私事：${token}`);
  for (const token of ownA) assert.equal(callOf('灯婆').prompt.includes(token), false, `灯婆的包串进阿箬的私事：${token}`);
  for (const token of ownB) assert.equal(callOf('灯婆').prompt.includes(token), false, `灯婆的包串进沈砚的私事：${token}`);

  assertRowsPublic(first.rows);
  const byActor = Object.fromEntries(first.rows.map(row => [row.actor, row]));
  assert.equal(byActor['阿箬'].state, 'candidate');
  assert.equal(byActor['阿箬'].outcome, 'speak');
  assert.equal(byActor['阿箬'].text, '阿箬首拍台词');
  assert.equal(byActor['沈砚'].state, 'candidate');
  assert.equal(byActor['沈砚'].outcome, 'act');
  assert.equal(byActor['灯婆'].state, 'silent');
  assert.equal(byActor['灯婆'].ref, undefined);
  assert.equal(byActor['灯婆'].outcome, undefined);
  assert.equal(byActor['灯婆'].text, undefined);
  const rowsJson = JSON.stringify(first.rows);
  for (const forbidden of ['PRIVATE_A_NOTE', 'PRIVATE_C_NOTE', 'entryLife', 'situation', '"prompt"', '"packet"']) {
    assert.equal(rowsJson.includes(forbidden), false, `公开 rows 不得含 ${forbidden}`);
  }
  // 同拍候选互不可见：任何一份首拍 prompt 都没出现同拍回包。
  for (const prompt of fx.prompts) {
    assert.equal(prompt.includes('阿箬首拍台词'), false);
    assert.equal(prompt.includes('沈砚首拍动作'), false);
  }
  for (const row of first.rows) {
    if (row.state === 'candidate') assert.equal(typeof row.ref, 'string');
  }
  assert.deepEqual(first.retainable, [], '首拍后还没有可保留 ref');
});

const HALF_FULL = '河灯的事先不要声张，等天亮再说。';
const HALF_PART = '河灯的事先不要声张';
const B_ACT = '把灯芯拨暗了一点。';
const REACH = Object.freeze([
  { from: '阿箬', to: '灯婆', sight: false, hearing: 'partial' },
  { from: '沈砚', to: '灯婆', sight: false, hearing: 'clear' },
]);

/** 一个带 reach 覆盖的三人生成夹具：阿箬→灯婆 半听不可见；沈砚→灯婆 不可见。 */
async function reachBook(t) {
  const fx = await makeBook(t);
  fx.installActors(packet => {
    if (packet.actor === '阿箬') return { outcome: 'speak', text: HALF_FULL };
    if (packet.actor === '沈砚') return { outcome: 'act', text: B_ACT };
    return { outcome: 'silent', text: '' };
  });
  fx.queueConfirm('entry-scene-brief');
  const proposed = await fx.entry('propose', { ...oralBrief(), reach: [...REACH] });
  assert.equal(proposed.ok, true, JSON.stringify(proposed));
  fx.queueConfirm('entry-scene-actors');
  const first = await fx.entry('rehearse');
  assert.equal(first.ok, true, JSON.stringify(first));
  return { fx, first };
}

test('[同场·半听与reach] 半听匿名不补全不认源；sight=false 不进 present、不能 saw；heard clear 可认源', async t => {
  const { fx, first } = await reachBook(t);
  assert.equal(fx.calls.length, 3);
  const firstCallOf = actor => fx.calls.find(call => call.actor === actor);
  assert.deepEqual(firstCallOf('阿箬').packet.situation.present, ['沈砚', '灯婆']);
  assert.deepEqual(firstCallOf('沈砚').packet.situation.present, ['阿箬', '灯婆']);
  assert.deepEqual(firstCallOf('灯婆').packet.situation.present, [], 'sight=false 的两人都不在灯婆的 present');
  // 看不到阿箬，但她的半句仍可按 partial 传进 perceived（频道是听，不是看）。
  const rowA = first.rows.find(row => row.actor === '阿箬');
  const second = await fx.entry('respond', {
    selected: [rowA.ref],
    deliveries: [
      { ref: rowA.ref, to: '沈砚', channel: 'heard', fragment: HALF_FULL, recognized: true },
      { ref: rowA.ref, to: '灯婆', channel: 'half_heard', fragment: HALF_PART },
    ],
  });
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.equal(fx.calls.length, 6);
  const secondCallOf = actor => fx.calls.filter(call => call.n > 3).find(call => call.actor === actor);
  const b = secondCallOf('沈砚');
  const c = secondCallOf('灯婆');
  assert.deepEqual(b.packet.perceived, [{ channel: 'heard', fragment: HALF_FULL, recognizedFrom: '阿箬' }]);
  assert.deepEqual(c.packet.perceived, [{ channel: 'half_heard', fragment: HALF_PART }]);
  assert.equal(Object.hasOwn(c.packet.perceived[0], 'recognizedFrom'), false, '半听不得认源');
  assert.equal(c.prompt.includes('等天亮再说'), false, '半听不得被补全');
  assert.equal(c.prompt.includes(HALF_FULL), false);
  // 灯婆自己的入场前生活里本来就可以提到阿箬（unknown 写着“阿箬明早会不会来”）；
  // “半听不认源”只能看这条 perceived 是否被补出来源，不能整包禁用名字。
  assert.equal(c.packet.perceived.some(item => 'recognizedFrom' in item), false);
  assert.equal(second.retainable.includes(rowA.ref), true);
});

const invalidDeliveries = [
  ['半听却认源', ({ rowA }) => ({
    selected: [rowA.ref],
    deliveries: [{ ref: rowA.ref, to: '灯婆', channel: 'half_heard', fragment: HALF_PART, recognized: true }],
  })],
  ['sight=false 却被 saw', ({ rowB }) => ({
    selected: [rowB.ref],
    deliveries: [{ ref: rowB.ref, to: '灯婆', channel: 'saw', fragment: B_ACT }],
  })],
  ['未选就转送', ({ rowA }) => ({
    selected: [],
    deliveries: [{ ref: rowA.ref, to: '沈砚', channel: 'heard', fragment: HALF_FULL, recognized: true }],
  })],
  ['半听补成整句', ({ rowA }) => ({
    selected: [rowA.ref],
    deliveries: [{ ref: rowA.ref, to: '灯婆', channel: 'half_heard', fragment: HALF_FULL }],
  })],
  ['heard 片段不是原话', ({ rowA }) => ({
    selected: [rowA.ref],
    deliveries: [{ ref: rowA.ref, to: '沈砚', channel: 'heard', fragment: '河灯的事先不要声张。' }],
  })],
];
for (const [name, buildArgs] of invalidDeliveries) {
  test(`[同场·非法转送] ${name}：业务失败、不派第二拍、状态作废`, async t => {
    const { fx, first } = await reachBook(t);
    const rowA = first.rows.find(row => row.actor === '阿箬');
    const rowB = first.rows.find(row => row.actor === '沈砚');
    const args = buildArgs({ rowA, rowB });
    const result = await fx.entry('respond', args);
    assertEntryFailure(result, { dispatched: 3 });
    assert.equal(fx.calls.length, 3, '非法转送不得开启第二拍');
    assertEntryFailure(await fx.entry('respond', args), { code: 'entry_scene_conflict' });
    assert.equal(fx.calls.length, 3, '失败后不能靠重来多派');
  });
}

test('[同场·转送] 只选并实际转送才入 perceived；未选候选与只选未送不进下一拍；未选不进 retainable', async t => {
  const fx = await makeBook(t);
  const firstReplies = {
    '阿箬': { outcome: 'speak', text: '阿箬第一拍的话。' },
    '沈砚': { outcome: 'act', text: '沈砚第一拍的动作。' },
    '灯婆': { outcome: 'speak', text: '灯婆第一拍的话（不会被选）。' },
  };
  fx.installActors((packet, call) => (call.n <= 3 ? firstReplies[packet.actor] : { outcome: 'silent', text: '' }));
  fx.queueConfirm('entry-scene-brief');
  assert.equal((await fx.entry('propose', oralBrief())).ok, true);
  fx.queueConfirm('entry-scene-actors');
  const first = await fx.entry('rehearse');
  assert.equal(first.ok, true, JSON.stringify(first));
  const rowA = first.rows.find(row => row.actor === '阿箬');
  const rowB = first.rows.find(row => row.actor === '沈砚');
  const rowC = first.rows.find(row => row.actor === '灯婆');
  assert.equal(rowA.outcome, 'speak');
  assert.equal(rowB.outcome, 'act');
  assert.equal(rowC.outcome, 'speak');

  const second = await fx.entry('respond', {
    selected: [rowA.ref, rowB.ref], // 不选灯婆
    deliveries: [{ ref: rowA.ref, to: '灯婆', channel: 'heard', fragment: '阿箬第一拍的话。', recognized: true }],
  });
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.equal(fx.calls.length, 6);
  assert.deepEqual([...second.retainable].sort(), [rowA.ref, rowB.ref].sort(), 'retainable 只来自明选的第一拍外显');
  assert.equal(second.retainable.includes(rowC.ref), false, '未选候选不得进 retainable');
  const secondCallOf = actor => fx.calls.filter(call => call.n > 3).find(call => call.actor === actor);
  const aCall = secondCallOf('阿箬');
  const bCall = secondCallOf('沈砚');
  const cCall = secondCallOf('灯婆');
  // 灯婆只收到阿箬的话（认源）；未选自己的候选不得成为自己已发生外显。
  assert.deepEqual(cCall.packet.perceived, [{ channel: 'heard', fragment: '阿箬第一拍的话。', recognizedFrom: '阿箬' }]);
  assert.equal(cCall.packet.ownOutward, undefined);
  // 沈砚选了动作，但没转送；不算自己被看见，也没有听见阿箬。
  assert.deepEqual(bCall.packet.ownOutward.items, [{ kind: 'did', text: '沈砚第一拍的动作。' }]);
  assert.deepEqual(bCall.packet.perceived, [], '没有转送就不能以为听见');
  // 阿箬：自己说过（ownOutward）；没收到任何东西。
  assert.deepEqual(aCall.packet.ownOutward.items, [{ kind: 'said', text: '阿箬第一拍的话。' }]);
  assert.deepEqual(aCall.packet.perceived, []);
  for (const call of fx.calls.filter(item => item.n > 3)) {
    assert.equal(call.prompt.includes('灯婆第一拍的话（不会被选）。'), false, '未选候选不得进第二拍');
    assert.equal(call.prompt.includes('阿箬第一拍的话。') && call.actor === '沈砚', false, '只选未送不得当作听见');
    assert.equal(call.prompt.includes('沈砚第一拍的动作。') && call.actor !== '沈砚', false, '未转送的已选动作不得被其他人看见');
  }
  // 沈砚的动作未被看见：除沈砚自己的 ownOutward 外，不在任何第二拍包里。
  assert.equal(JSON.stringify(cCall.packet).includes('沈砚第一拍的动作。'), false);
  assert.equal(JSON.stringify(aCall.packet).includes('沈砚第一拍的动作。'), false);
});

test('[同场·动作] act 可改变下一拍并被 saw；propose 不算已离开、不进 ownOutward 或他人 perceived', async t => {
  const fx = await makeBook(t);
  const firstReplies = {
    '阿箬': { outcome: 'act', text: '把渡口灯笼摘下来。' },
    '沈砚': { outcome: 'propose', text: '提议先去渡口看看。' },
    '灯婆': { outcome: 'speak', text: '我在这儿等。' },
  };
  fx.installActors((packet, call) => (call.n <= 3 ? firstReplies[packet.actor] : { outcome: 'silent', text: '' }));
  fx.queueConfirm('entry-scene-brief');
  assert.equal((await fx.entry('propose', oralBrief())).ok, true);
  fx.queueConfirm('entry-scene-actors');
  const first = await fx.entry('rehearse');
  assert.equal(first.ok, true, JSON.stringify(first));
  const rowA = first.rows.find(row => row.actor === '阿箬');
  const rowB = first.rows.find(row => row.actor === '沈砚');
  assert.equal(rowA.outcome, 'act');
  assert.equal(rowA.text, '把渡口灯笼摘下来。');
  assert.equal(rowB.outcome, 'propose');
  assert.equal(rowB.text, '提议先去渡口看看。');

  // 明选 A 的动作 + B 的提议；只转送动作（看见），提议不能被转送也不等于已离开。
  const second = await fx.entry('respond', {
    selected: [rowA.ref, rowB.ref],
    deliveries: [
      { ref: rowA.ref, to: '沈砚', channel: 'saw', fragment: '把渡口灯笼摘下来。', recognized: true },
      { ref: rowA.ref, to: '灯婆', channel: 'saw', fragment: '把渡口灯笼摘下来。' },
    ],
  });
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.equal(fx.calls.length, 6);
  const secondCallOf = actor => fx.calls.filter(call => call.n > 3).find(call => call.actor === actor);
  const a = secondCallOf('阿箬');
  const b = secondCallOf('沈砚');
  const c = secondCallOf('灯婆');
  assert.deepEqual(b.packet.perceived, [{ channel: 'saw', fragment: '把渡口灯笼摘下来。', recognizedFrom: '阿箬' }]);
  assert.deepEqual(c.packet.perceived, [{ channel: 'saw', fragment: '把渡口灯笼摘下来。' }]);
  assert.equal(Object.hasOwn(c.packet.perceived[0], 'recognizedFrom'), false, '未认源不得补来源');
  assert.deepEqual(a.packet.ownOutward.items, [{ kind: 'did', text: '把渡口灯笼摘下来。' }]);
  assert.deepEqual(a.packet.perceived, [], '自己的动作不是自己看见的片段');
  assert.equal(b.packet.ownOutward, undefined, 'propose 不得进入 ownOutward，好像已经发生');
  for (const call of fx.calls.filter(item => item.n > 3)) {
    assert.equal(call.prompt.includes('提议先去渡口看看。'), false, 'propose 不得作为已发生外显进入下一拍');
  }
  assert.equal(c.packet.ownOutward, undefined, '未选的灯婆第一拍发言不得成为 ownOutward');
  assert.equal(JSON.stringify(c.packet).includes('我在这儿等。'), false, '未选候选不得串进别人的包');
});

/* -------------------------------------------------------------------------- */
/* 第五组：主笔取舍、首章同版交付、续章 carry 与下一章继承                      */
/* -------------------------------------------------------------------------- */

test('[主笔取舍] 试演后主笔自写完整首章：prepare→review→preview 同版；改稿须重新 prepare/review，旧通过失效', async t => {
  const fx = await makeBook(t);
  fx.installActors(flowHandler);
  fx.queueConfirm('entry-scene-brief');
  assert.equal((await fx.entry('propose', oralBrief())).ok, true);
  fx.queueConfirm('entry-scene-actors');
  const first = await fx.entry('rehearse');
  assert.equal(first.ok, true, JSON.stringify(first));
  const rowA = first.rows.find(row => row.state === 'candidate');
  const responded = await fx.entry('respond', { selected: [rowA.ref], deliveries: [] });
  assert.equal(responded.ok, true, JSON.stringify(responded));
  const before = await fx.files();
  const asksBefore = fx.host.asks.length; // brief + actors = 2

  const v1 = [
    '# 雾渡',
    '',
    `阿箬把灯往身前挪了挪。她说：“${S.aSpeak}”`,
    `沈砚看了她一眼，${S.bAct}`,
    '',
    '这一次，主笔没有照演员的句子往下写，而是让两个人都停了一息。',
    '',
  ].join('\n');
  const prepared = await fx.opening('prepare', { chapterTitle: '雾渡', text: v1 });
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  assert.equal(prepared.chapterTitle, '雾渡');
  assert.equal(prepared.revision, sha(v1));
  assert.equal(prepared.text, v1);
  const ref1 = { draftId: prepared.draftId, revision: prepared.revision };
  const reviewed = await fx.opening('review', { ...ref1, verdict: 'pass', summary: '已读完这一版。', findings: [] });
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  const shown = await fx.opening('preview', ref1);
  assert.equal(shown.ok, true, JSON.stringify(shown));
  assert.equal(shown.draftId, prepared.draftId);
  assert.equal(shown.chapterTitle, '雾渡');
  assert.equal(shown.revision, sha(v1));
  assert.equal(shown.text, v1);
  const shownText = fx.render(OPEN, { action: 'preview' }, shown);
  assert.match(shownText, /未保存/u);
  assert.match(shownText, /未登记/u);

  // 改稿 v2：旧通过、旧预览都不得沿用；新稿必须先重新 review 才能 preview。
  const v2 = v1.replace('没有照演员的句子往下写', '只写两个人各退半步');
  assert.notEqual(v2, v1);
  const prepared2 = await fx.opening('prepare', { chapterTitle: '雾渡', text: v2 });
  assert.equal(prepared2.ok, true, JSON.stringify(prepared2));
  assert.equal(prepared2.revision, sha(v2));
  assert.notEqual(prepared2.draftId, prepared.draftId, '新稿应换一个新稿号');
  const ref2 = { draftId: prepared2.draftId, revision: prepared2.revision };
  const early = await fx.opening('preview', ref2);
  assert.equal(early.ok, false, '新稿未复审不得 preview');
  assert.equal(early.code, 'opening_review_required');
  const stalePreview = await fx.opening('preview', ref1);
  assert.equal(stalePreview.ok, false, '旧版通过不得沿用到新稿');
  assert.equal(stalePreview.code, 'opening_version_mismatch');
  const reviewed2 = await fx.opening('review', { ...ref2, verdict: 'pass', summary: '已读完改后的这一版。', findings: [] });
  assert.equal(reviewed2.ok, true, JSON.stringify(reviewed2));
  const shown2 = await fx.opening('preview', ref2);
  assert.equal(shown2.ok, true, JSON.stringify(shown2));
  assert.equal(shown2.revision, sha(v2));
  assert.equal(shown2.text, v2);
  assert.equal(fx.host.asks.length, asksBefore, '试演、首章预览和改稿复审都不再向作者提授权问题');
  assert.deepEqual(await fx.files(), before, '试演与首章预览/复审不写盘');
  assert.equal(fx.bookRows(), 0, '试演不建试读书位');
});

const CONT_OPENING = '首章试稿：渡口的雾还没有散。\n';
const CONT_SECOND = [
  '# 第二章 灯下',
  '',
  `阿箬说：“${S.aSpeak}”`,
  `沈砚${S.bAct}`,
  '茶棚里一时安静下来。',
  '',
].join('\n');
const CONT_SECOND_V2 = CONT_SECOND.replace('茶棚里一时安静下来。', '茶棚里安静了一息。');

test('[续章·取舍与继承] retainable 只收明选第一拍外显；freeze(retain) 两次不重派；choose 后下一章按人继承 said/heard/did/saw', async t => {
  const fx = await makeBook(t);
  fx.installActors(flowHandler);
  await rememberFirst(fx, CONT_OPENING);
  assert.equal(fx.bookRows(), 1);
  const started = await fx.chapter('start');
  assert.equal(started.ok, true, JSON.stringify(started));
  assert.equal(started.order, 1, 'start 返回当前选中章（刚记住的首章）的 order');
  assert.equal(started.nextOrder, 2);
  assert.equal(started.material, null);
  assert.equal(started.text, CONT_OPENING);
  const before = await fx.files();
  assert.deepEqual(before, {}, '试读进度只在存储行里，不应出现在工作区文件');

  // 续章模式：复用唯一书位（不新增行），不是 opening 路。
  fx.queueConfirm('entry-scene-brief');
  const proposed = await fx.entry('propose', oralBrief());
  assertProposeReceipt(proposed, { brief: oralBrief(), mode: 'continuation' });
  assert.equal(fx.bookRows(), 1, '续章试演复用唯一书位');
  assert.equal(fx.domainNames().includes(BOOK), true);
  assert.equal(fx.host.asks.length, 2, '目前只有 remember 同意 + brief 确认两次提问');

  fx.queueConfirm('entry-scene-actors');
  const first = await fx.entry('rehearse');
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(fx.calls.length, 3);
  // 续章首拍同样实际投递按人入场前生活与同一时点（不只是首章路才有）。
  const contFirstCallOf = actor => fx.calls.find(call => call.actor === actor);
  assert.equal(contFirstCallOf('阿箬').packet.entryLife.asOf, AT);
  assert.equal(contFirstCallOf('沈砚').packet.entryLife.asOf, AT);
  assert.equal(contFirstCallOf('灯婆').packet.entryLife.asOf, AT);
  assert.equal(contFirstCallOf('阿箬').packet.situation.doing, `${T.aDoing1}；${T.aDoing2}`);
  assert.deepEqual(contFirstCallOf('阿箬').packet.entryLife.history, [{ text: T.aHist, basis: 'fixed' }]);
  assert.equal(contFirstCallOf('阿箬').prompt.includes(T.bHist), false, '续章首拍也不得串入他人私事');
  const rowA = first.rows.find(row => row.actor === '阿箬');
  const rowB = first.rows.find(row => row.actor === '沈砚');
  assert.equal(rowA.state, 'candidate');
  assert.equal(rowA.outcome, 'speak');
  assert.equal(rowA.text, S.aSpeak);
  assert.equal(rowB.state, 'candidate');
  assert.equal(rowB.outcome, 'act');
  assert.equal(rowB.text, S.bAct);

  const second = await fx.entry('respond', {
    selected: [rowA.ref, rowB.ref],
    deliveries: [
      { ref: rowA.ref, to: '沈砚', channel: 'heard', fragment: S.aSpeak, recognized: true },
      { ref: rowB.ref, to: '灯婆', channel: 'saw', fragment: S.bAct, recognized: true },
    ],
  });
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.equal(fx.calls.length, 6);
  assert.equal(fx.bookRows(), 1, '两拍试演不新增书位行');
  assert.deepEqual(await fx.files(), before, '两拍试演不写文件');
  assert.deepEqual([...second.retainable].sort(), [rowA.ref, rowB.ref].sort(),
    'retainable 只含第一拍明选且已真实派第二拍的 speak/act');
  const allRefs = [...second.rows.map(row => row.ref).filter(Boolean)];
  assert.equal(second.retainable.every(ref => [rowA.ref, rowB.ref].includes(ref)), true);

  // 非法 retain：正文不含片段、伪造/未公开 ref 都必须拒绝冻结，且不得重派。
  const missingFragment = await fx.chapter('freeze', {
    chapterTitle: '第二章 灯下', text: '没有任何候选片段的稿子。\n', retain: [rowA.ref],
  });
  assert.equal(missingFragment.ok, false, 'retain 片段不在正文时须拒绝冻结');
  const fakeRef = await fx.chapter('freeze', {
    chapterTitle: '第二章 灯下', text: `${S.aSpeak}\n${S.bAct}\n`, retain: ['retain-ref-not-real'],
  });
  assert.equal(fakeRef.ok, false, '伪造/未公开的 ref 不得 retain');
  assert.equal(fx.calls.length, 6, 'freeze 的 verify 不得重派演员');

  // 第一版 freeze→read→review→preview。
  const freeze1 = await fx.chapter('freeze', { chapterTitle: '第二章 灯下', text: CONT_SECOND, retain: [...second.retainable] });
  assert.equal(freeze1.ok, true, JSON.stringify(freeze1));
  assert.equal(freeze1.revision, sha(CONT_SECOND));
  assert.equal(fx.calls.length, 6, 'freeze(retain) 不得重派演员');
  const key1 = { draftId: freeze1.draftId };
  const read1 = await fx.chapter('read', key1);
  assert.equal(read1.ok, true, JSON.stringify(read1));
  assert.equal(read1.text, CONT_SECOND);
  assert.equal((await fx.chapter('review', { ...key1, verdict: 'pass', summary: '读完这一版。', findings: [] })).ok, true);
  assert.equal((await fx.chapter('preview', key1)).ok, true);

  // 同一 beat 改稿重冻：同一 retain 仍可，且不重派。
  const freeze2 = await fx.chapter('freeze', { chapterTitle: '第二章 灯下·改', text: CONT_SECOND_V2, retain: [...second.retainable] });
  assert.equal(freeze2.ok, true, JSON.stringify(freeze2));
  assert.equal(freeze2.revision, sha(CONT_SECOND_V2));
  assert.equal(fx.calls.length, 6, '同一 beat 第二次 freeze 不得重派');
  const key2 = { draftId: freeze2.draftId };
  const read2 = await fx.chapter('read', key2);
  assert.equal(read2.ok, true, JSON.stringify(read2));
  assert.equal(read2.text, CONT_SECOND_V2);
  assert.equal((await fx.chapter('review', { ...key2, verdict: 'pass', summary: '读完改后的这一版。', findings: [] })).ok, true);
  assert.equal((await fx.chapter('preview', key2)).ok, true);

  // 作者单选改后的这一版。
  fx.queue('trial-chapter-pick', (question, labels) => {
    const hits = labels.filter(label => label.includes('第二章 灯下·改') && !label.includes(CANCEL));
    assert.equal(hits.length, 1, `应能辨认改后版本：${JSON.stringify(labels)}`);
    return hits[0];
  });
  const chosen = await fx.chapter('choose');
  assert.equal(chosen.ok, true, JSON.stringify(chosen));
  assert.equal(chosen.order, 2);
  assert.equal(fx.bookRows(), 1);
  const afterChoose = await fx.progress('resume');
  assert.equal(afterChoose.ok, true, JSON.stringify(afterChoose));
  assert.equal(afterChoose.text, CONT_SECOND_V2);
  assert.equal(afterChoose.revision, sha(CONT_SECOND_V2));
  const thirdStart = await fx.chapter('start');
  assert.equal(thirdStart.ok, true, JSON.stringify(thirdStart));
  assert.equal(thirdStart.order, 2);
  assert.equal(thirdStart.nextOrder, 3);
  assert.equal(thirdStart.text, CONT_SECOND_V2);

  // 下一章首拍：只继承上一章实际保留的 carry，并且逐人分开。
  fx.actorHandler = () => ({ outcome: 'silent', text: '' });
  fx.queueConfirm('entry-scene-brief');
  const proposed2 = await fx.entry('propose', oralBrief());
  assert.equal(proposed2.ok, true, JSON.stringify(proposed2));
  assert.equal(proposed2.mode, 'continuation');
  fx.queueConfirm('entry-scene-actors');
  const nextFirst = await fx.entry('rehearse');
  assert.equal(nextFirst.ok, true, JSON.stringify(nextFirst));
  assert.equal(fx.calls.length, 9, '下一章首拍再各派一次（3+3+3）');
  const nextCallOf = actor => fx.calls.filter(call => call.n > 6).find(call => call.actor === actor);
  const a = nextCallOf('阿箬').packet;
  const b = nextCallOf('沈砚').packet;
  const c = nextCallOf('灯婆').packet;
  // 阿箬：自己说过；没有听到别人的，也没有动作 carry。
  assert.deepEqual(a.priorScene?.said, [{ text: S.aSpeak, times: 1 }]);
  assert.equal(a.priorScene?.heard?.length ?? 0, 0);
  assert.equal(a.priorActions, undefined);
  // 沈砚：听见阿箬（认源）；自己做过动作。
  assert.deepEqual(b.priorScene?.heard, [{ channel: 'heard', fragment: S.aSpeak, recognizedFrom: '阿箬', times: 1 }]);
  assert.equal(b.priorScene?.said?.length ?? 0, 0);
  assert.deepEqual(b.priorActions?.did, [{ text: S.bAct }]);
  assert.equal(b.priorActions?.saw?.length ?? 0, 0);
  // 灯婆：看见沈砚的动作（认源）；没有听过阿箬。
  assert.deepEqual(c.priorActions?.saw, [{ fragment: S.bAct, recognizedFrom: '沈砚' }]);
  assert.equal(c.priorActions?.did?.length ?? 0, 0);
  assert.equal(c.priorScene, undefined);
  // 不串人：阿箬拿不到沈砚的动作；灯婆拿不到阿箬的话。
  assert.equal(JSON.stringify(a).includes(S.bAct), false, '阿箬不应拿到沈砚的动作');
  assert.equal(JSON.stringify(c).includes(S.aSpeak), false, '灯婆不应拿到未转送的阿箬原话');
  // 第二拍候选未被选，不得成为 carry。
  for (const token of [S.bResp, S.cResp]) {
    assert.equal(JSON.stringify([a, b, c]).includes(token), false, `未选的第二拍候选不得进下一章：${token}`);
  }
  // 新一场仍带本人入场前生活，且时点不变。
  assert.equal(a.entryLife.asOf, AT);
  assert.deepEqual(a.entryLife.history, [{ text: T.aHist, basis: 'fixed' }]);
  assert.equal(c.entryLife.asOf, AT);
});

test('[续章·舍弃] 不 retain 的 freeze→choose 后，下一章不自动带旧候选/依赖后果', async t => {
  const fx = await makeBook(t);
  fx.installActors(flowHandler);
  await rememberFirst(fx, CONT_OPENING);
  await fx.chapter('start');
  fx.queueConfirm('entry-scene-brief');
  assert.equal((await fx.entry('propose', oralBrief())).ok, true);
  fx.queueConfirm('entry-scene-actors');
  const first = await fx.entry('rehearse');
  assert.equal(first.ok, true, JSON.stringify(first));
  const rowA = first.rows.find(row => row.actor === '阿箬');
  const rowB = first.rows.find(row => row.actor === '沈砚');
  const second = await fx.entry('respond', {
    selected: [rowA.ref, rowB.ref],
    deliveries: [{ ref: rowA.ref, to: '沈砚', channel: 'heard', fragment: S.aSpeak, recognized: true }],
  });
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.equal(fx.calls.length, 6);
  assert.equal(second.retainable.length, 2);

  // 主笔舍弃这一路：freeze 不带 retain，照旧 freeze→read→review→preview→choose。
  const useless = [
    '# 第二章 灯下', '',
    '主笔没有采用试演里的任何一句候选。',
    '茶棚里只剩灯芯的噼啪声。', '',
  ].join('\n');
  const frozen = await fx.chapter('freeze', { chapterTitle: '第二章 灯下', text: useless });
  assert.equal(frozen.ok, true, JSON.stringify(frozen));
  assert.equal(fx.calls.length, 6, '不 retain 的 freeze 也不得重派演员');
  const key = { draftId: frozen.draftId };
  assert.equal((await fx.chapter('read', key)).ok, true);
  assert.equal((await fx.chapter('review', { ...key, verdict: 'pass', summary: '读完。', findings: [] })).ok, true);
  assert.equal((await fx.chapter('preview', key)).ok, true);
  fx.queue('trial-chapter-pick', (question, labels) => labels.find(label => !label.includes(CANCEL)));
  const chosen = await fx.chapter('choose');
  assert.equal(chosen.ok, true, JSON.stringify(chosen));
  const nextStart = await fx.chapter('start');
  assert.equal(nextStart.ok, true, JSON.stringify(nextStart));
  assert.equal(nextStart.text, useless);

  // 下一章新一场：不得自动带上被舍弃的候选或依赖它的后果。
  fx.actorHandler = () => ({ outcome: 'silent', text: '' });
  fx.queueConfirm('entry-scene-brief');
  assert.equal((await fx.entry('propose', oralBrief())).ok, true);
  fx.queueConfirm('entry-scene-actors');
  const nextFirst = await fx.entry('rehearse');
  assert.equal(nextFirst.ok, true, JSON.stringify(nextFirst));
  assert.equal(fx.calls.length, 9);
  const lastThree = fx.calls.filter(call => call.n > 6);
  for (const call of lastThree) {
    assert.equal(call.packet.priorScene, undefined, '未 retain 的旧说不得自动进下一章');
    assert.equal(call.packet.priorActions, undefined, '未 retain 的旧动作不得自动进下一章');
    for (const token of [S.aSpeak, S.bAct, S.bResp, S.cResp]) {
      assert.equal(call.prompt.includes(token), false, `舍弃的旧候选不得出现在下一章：${token}`);
    }
  }
});

/* -------------------------------------------------------------------------- */
/* 第六组：恢复、版本变化、旧路径不回退                                        */
/* -------------------------------------------------------------------------- */

/** 旧《试读场景.json》路线的一份合成场景（只供旧 attach/rehearse 回归用）。 */
function oldSceneMaterial() {
  return {
    format: 1,
    atlas: { places: ['Z'], roads: [] },
    past: { through: 7, initial: {}, rules: [], facts: [], notices: [] },
    author: { protagonist: 'P1', locked: ['K'], delegated: [], reserved: [] },
    cast: ['P1', 'P2', 'P3'].map(id => ({
      id,
      born: 0,
      stays: [{ place: 'Z', start: 0, end: 9 }],
      details: id === 'P3' ? [{ id: 'E', at: 2, kind: 'private', text: 'FIRST' }] : [],
    })),
    exchange: {
      place: 'Z',
      through: 7,
      people: ['P1', 'P2', 'P3'],
      reach: [
        { from: 'P1', to: 'P2', sight: true, hearing: 'clear' },
        { from: 'P1', to: 'P3', sight: false, hearing: 'partial' },
      ],
    },
  };
}

test('[恢复·续章] choose 推进书位后旧 entry brief 失效不派；新书位重新 propose 可用', async t => {
  const fx = await makeBook(t);
  fx.installActors(flowHandler);
  await rememberFirst(fx, CONT_OPENING);
  await fx.chapter('start');
  fx.queueConfirm('entry-scene-brief');
  assert.equal((await fx.entry('propose', oralBrief())).ok, true);
  assert.equal(fx.host.asks.length, 2); // consent + brief

  // 走旧路推进一章（书位 generation/revision 变化）。
  const frozen = await previewReadyChapter(fx, '第二章 灯下', '新一章正文，不含任何试演候选。\n');
  assert.equal(frozen.ok, true);
  fx.queue('trial-chapter-pick', (question, labels) => labels.find(label => !label.includes(CANCEL)));
  const chosen = await fx.chapter('choose');
  assert.equal(chosen.ok, true, JSON.stringify(chosen));
  assert.equal(chosen.order, 2);
  const asksAfterChoose = fx.host.asks.length;

  const stale = await fx.entry('rehearse');
  assertEntryFailure(stale, { code: 'entry_scene_stale' });
  assert.equal(fx.calls.length, 0, '书位推进后旧 brief 不得派演员');
  assert.equal(fx.host.asks.length, asksAfterChoose, '失效后不得再为旧 brief 问演员授权');

  // 新书位上的新 brief 仍可正常走。
  fx.queueConfirm('entry-scene-brief');
  const proposed = await fx.entry('propose', oralBrief());
  assertProposeReceipt(proposed, { brief: oralBrief(), mode: 'continuation' });
  assert.equal(fx.bookRows(), 1, '新 brief 不新建书位行');
  fx.queueConfirm('entry-scene-actors');
  const rehearsed = await fx.entry('rehearse');
  assert.equal(rehearsed.ok, true, JSON.stringify(rehearsed));
  assert.equal(fx.calls.length, 3);
});

test('[恢复·续章] forget 清除书位后旧 entry brief 失效不派', async t => {
  const fx = await makeBook(t);
  fx.installActors(() => { throw new Error('书位清除后不应派演员'); });
  await rememberFirst(fx, CONT_OPENING);
  await fx.chapter('start');
  fx.queueConfirm('entry-scene-brief');
  assert.equal((await fx.entry('propose', oralBrief())).ok, true);
  fx.queue('trial-progress-forget');
  const forgotten = await fx.progress('forget');
  assert.equal(forgotten.ok, true, JSON.stringify(forgotten));
  assert.equal(fx.bookRows(), 0);
  const stale = await fx.entry('rehearse');
  assertEntryFailure(stale, { code: 'entry_scene_stale' });
  assert.equal(fx.calls.length, 0);
  assert.equal(fx.host.asks.length, 3, '只有 remember 同意、brief 确认、forget 确认三次提问；清除后不得再问演员授权');
});

test('[旧路] 已有 试读场景.json pin 时新 entry 拒绝；旧 attach→rehearse→respond 仍照常', async t => {
  const fx = await makeBook(t);
  await rememberFirst(fx, CONT_OPENING);
  // 旧路绑定：写 试读场景.json → 作者确认 → attach → start。
  await writeFile(join(fx.root, '试读场景.json'), `${JSON.stringify(oldSceneMaterial())}\n`, 'utf8');
  fx.queue('trial-chapter-source');
  const attached = await fx.chapter('attach');
  assert.equal(attached.ok, true, JSON.stringify(attached));
  assert.equal(attached.attached, true);
  const started = await fx.chapter('start');
  assert.equal(started.ok, true, JSON.stringify(started));
  assert.notEqual(started.material, null, '旧路 start 应带回试读资料');
  assert.equal(fx.bookRows(), 1, '旧 attach 仍用同一书位行');
  const asksAfterAttach = fx.host.asks.length;

  // 已有旧 pin：新 entry propose 必须拒绝，也不能偷偷另建书位。
  const rejected = await fx.entry('propose', oralBrief());
  assertEntryFailure(rejected, { code: 'entry_scene_conflict' });
  assert.equal(fx.host.asks.length, asksAfterAttach, '旧 pin 下不得再问新 brief');
  assert.equal(fx.calls.length, 0);
  assert.equal(fx.bookRows(), 1);

  // 旧 rehearse/respond 继续可用。
  fx.installActors(packet => {
    if (packet.actor === 'P1') return { outcome: 'speak', text: '旧路演员 P1 的话。' };
    if (packet.actor === 'P3') return { outcome: 'speak', text: '旧路演员 P3 的话。' };
    return { outcome: 'silent', text: '' };
  });
  fx.queue('trial-chapter-actors');
  const rehearsal = await fx.chapter('rehearse');
  assert.equal(rehearsal.ok, true, JSON.stringify(rehearsal));
  assert.equal(fx.calls.length, 3);
  const p1 = rehearsal.rows.find(row => row.actor === 'P1');
  assert.equal(p1.state, 'candidate');
  const responded = await fx.chapter('respond', {
    selected: [p1.ref],
    deliveries: [{ ref: p1.ref, to: 'P2', channel: 'heard', fragment: '旧路演员 P1 的话。', recognized: true }],
  });
  assert.equal(responded.ok, true, JSON.stringify(responded));
  assert.equal(fx.calls.length, 6);
  assert.equal(fx.bookRows(), 1, '旧试演不新增书位行');
});

test('[旧路] 无资料续章试读 start→freeze→read→review→preview→choose→start 与 remember/resume/forget 照旧', async t => {
  const fx = await makeBook(t);
  fx.installActors(() => { throw new Error('无资料旧路不应派演员'); });
  await rememberFirst(fx, CONT_OPENING);
  const resumed = await fx.progress('resume');
  assert.equal(resumed.ok, true, JSON.stringify(resumed));
  assert.equal(resumed.text, CONT_OPENING);
  assert.equal(resumed.revision, sha(CONT_OPENING));
  const started = await fx.chapter('start');
  assert.equal(started.ok, true, JSON.stringify(started));
  assert.equal(started.order, 1);
  assert.equal(started.nextOrder, 2);
  assert.equal(started.material, null);
  assert.equal(started.text, CONT_OPENING);
  const text = '第二章 旧路无资料。\n茶棚外又起了雾。\n';
  const frozen = await previewReadyChapter(fx, '第二章 旧路', text);
  assert.equal(frozen.ok, true);
  fx.queue('trial-chapter-pick', (question, labels) => labels.find(label => !label.includes(CANCEL)));
  const chosen = await fx.chapter('choose');
  assert.equal(chosen.ok, true, JSON.stringify(chosen));
  assert.equal(chosen.order, 2);
  const next = await fx.chapter('start');
  assert.equal(next.ok, true, JSON.stringify(next));
  assert.equal(next.order, 2);
  assert.equal(next.nextOrder, 3);
  assert.equal(next.text, text);
  assert.equal(fx.bookRows(), 1);
  assert.equal(fx.calls.length, 0, '无资料旧路不得调用演员');
  assert.equal(fx.host.asks.length, 2, '只问过 remember 同意与 choose 选版');

  fx.queue('trial-progress-forget');
  const forgotten = await fx.progress('forget');
  assert.equal(forgotten.ok, true, JSON.stringify(forgotten));
  assert.equal(fx.bookRows(), 0);
  const afterForget = await fx.progress('resume');
  assert.equal(afterForget.ok, false);
  assert.equal(afterForget.code, 'trial_progress_missing');
});

test('[恢复·登记] 已登记无进度时 entry propose 明确失败；from_formal 建书位后可走新路', async t => {
  const fx = await makeBook(t);
  fx.installActors(flowHandler);
  // 先用旧首章路登记一本已登记作品（保存另问）。
  const text = '登记首章：渡口旧事。\n';
  const prepared = await fx.opening('prepare', { chapterTitle: '雾渡', text });
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  const ref = { draftId: prepared.draftId, revision: prepared.revision };
  assert.equal((await fx.opening('review', { ...ref, verdict: 'pass', summary: '读完。', findings: [] })).ok, true);
  assert.equal((await fx.opening('preview', ref)).ok, true);
  fx.queue('unregistered-write');
  const saved = await fx.opening('save', { ...ref, projectTitle: '雾渡记' });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  assert.equal(fx.bookRows(), 0, '登记首章本身不建试读书位');
  const asksAfterSave = fx.host.asks.length;

  // 已登记却没有试读进度：明确失败并指向 writing_trial_chapter / from_formal。
  const rejected = await fx.entry('propose', oralBrief());
  assertEntryFailure(rejected, { code: 'entry_scene_conflict', required: ['writing_trial_chapter'] });
  assert.equal(fx.host.asks.length, asksAfterSave, '已登记无进度时不得问 brief');
  assert.equal(fx.calls.length, 0);

  // 作者从正式接点另起试读（旧 from_formal，会问作者选哪一处正式接点）。
  fx.queue('trial-chapter-formal');
  const formal = await fx.chapter('from_formal');
  assert.equal(formal.ok, true, JSON.stringify(formal));
  assert.equal(formal.order, 1);
  assert.equal(fx.bookRows(), 1);
  assert.equal(fx.calls.length, 0);
  const asksAfterFormal = fx.host.asks.length;

  // 新路接到这个唯一书位（续章模式），不得再造第二个书位。
  fx.queueConfirm('entry-scene-brief');
  const proposed = await fx.entry('propose', oralBrief());
  assertProposeReceipt(proposed, { brief: oralBrief(), mode: 'continuation' });
  assert.equal(fx.bookRows(), 1, '不得再建第二份书位');
  assert.equal(fx.host.asks.length, asksAfterFormal + 1);
  fx.queueConfirm('entry-scene-actors');
  const rehearsed = await fx.entry('rehearse');
  assert.equal(rehearsed.ok, true, JSON.stringify(rehearsed));
  assert.equal(fx.calls.length, 3);

  // 旧正式续写入口仍可接上刚登记的首章（正式续写不回退）。
  const begun = await fx.call('writing_begin', {});
  assert.equal(begun.ok, true, JSON.stringify(begun));
  assert.equal(begun.predecessor?.title, '雾渡');
});

test('[恢复·开书] 已有首章试稿时 propose 拒绝，防“读完试稿再让演员照演”', async t => {
  const fx = await makeBook(t);
  fx.installActors(() => { throw new Error('已有试稿不应派演员'); });
  const text = '已经写出来的首章试稿。\n';
  const prepared = await fx.opening('prepare', { chapterTitle: '雾渡', text });
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  const result = await fx.entry('propose', oralBrief());
  assertEntryFailure(result, { code: 'entry_scene_conflict' });
  assert.equal(fx.host.asks.length, 0, '已有试稿时不得问 brief');
  assert.equal(fx.calls.length, 0);
  assert.deepEqual(await fx.files(), {}, '不得写盘');
});

test('[恢复·开书] propose 后索引出现：rehearse 不派，旧确认不得复活', async t => {
  const fx = await makeBook(t);
  fx.installActors(() => { throw new Error('登记后不应派演员'); });
  fx.queueConfirm('entry-scene-brief');
  assert.equal((await fx.entry('propose', oralBrief())).ok, true);
  await mkdir(join(fx.root, '.writing'), { recursive: true });
  await writeFile(join(fx.root, '.writing/project.json'), '{"version":4,"chapters":[]}\n', 'utf8');
  const result = await fx.entry('rehearse');
  assertEntryFailure(result, { codes: ['entry_scene_conflict', 'entry_scene_stale'] });
  assert.equal(fx.calls.length, 0);
  assert.equal(fx.host.asks.length, 1, '索引出现后不得再问演员授权');
});

test('[恢复·迟到] 首拍进行中资料变更：迟到的演员回包也作废，不返回候选', async t => {
  const fx = await mdBook(t);
  const release = Promise.withResolvers();
  let arrived = 0;
  fx.installActors(async packet => {
    arrived += 1;
    await release.promise;
    return { outcome: 'speak', text: `${packet.actor} 迟到的话。` };
  });
  fx.queueReadConfirm();
  fx.queueConfirm('entry-scene-brief');
  assert.equal((await fx.entry('propose', mdBrief())).ok, true);
  fx.queueConfirm('entry-scene-actors');
  const pending = fx.entry('rehearse');
  while (arrived < 3) await new Promise(resolve => setTimeout(resolve, 10));
  await writeFile(join(fx.root, MD_PATH), `${MD_TEXT}\n首拍进行中改了资料。\n`, 'utf8');
  release.resolve();
  const result = await pending;
  assertEntryFailure(result, { code: 'entry_scene_stale', dispatched: 3 });
  assert.equal(fx.calls.length, 3, '迟到回包已发生调用，但不得留下候选');
  assert.equal(JSON.stringify(result).includes('迟到的话'), false, '迟到候选不得回给主笔');
  assertEntryFailure(await fx.entry('respond', { selected: [], deliveries: [] }));
  assert.equal(fx.calls.length, 3);
});

/* -------------------------------------------------------------------------- */
/* 证据快照：仅当 ENTRY_SCENE_BLACKBOX_EVIDENCE=1 时写 .tmp-03-blackbox/        */
/* -------------------------------------------------------------------------- */

test('[证据] 正例/过期反例快照：调用次数、授权问题原文、逐人投递字段', async t => {
  if (process.env.ENTRY_SCENE_BLACKBOX_EVIDENCE !== '1') return;
  const qOf = request => {
    const question = singleQuestion(request);
    return { id: question.id, question: question.question, detail: question.detail, options: labelsOf(question) };
  };
  const cordis = await readFile(fileURLToPath(new URL('../cordis.patch.yml', import.meta.url)), 'utf8');
  const evidence = {
    note: 'D 线独立黑盒证据快照。全部为合成材料；离线；仅生产 apply + a1a 宿主替身 + fake subagents，无真实模型调用、无真实作品、无真实付费。',
    generatedAt: new Date().toISOString(),
    cordisEntrySceneTrue: /entryScene:\s*true/u.test(cordis.slice(cordis.indexOf('id: writing-core'))),
    positive: {},
    negative: {},
  };

  // ---- 正例：开书前一场试演 → 主笔取舍 → 同版完整首章 → 单独确认保存 ----
  {
    const fx = await makeBook(t);
    fx.installActors(flowHandler);
    const brief = oralBrief();
    fx.queueConfirm('entry-scene-brief');
    const proposed = await fx.entry('propose', brief);
    const briefQuestion = qOf(fx.host.asks[0]);
    fx.queueConfirm('entry-scene-actors');
    const rehearsed = await fx.entry('rehearse');
    const actorsQuestion = qOf(fx.host.asks[1]);
    const callsAfterFirstBeat = fx.calls.length;
    const rowA = rehearsed.rows.find(row => row.actor === '阿箬');
    const rowB = rehearsed.rows.find(row => row.actor === '沈砚');
    const respondArgs = {
      selected: [rowA.ref, rowB.ref],
      deliveries: [
        { ref: rowA.ref, to: '沈砚', channel: 'heard', fragment: S.aSpeak, recognized: true },
        { ref: rowB.ref, to: '灯婆', channel: 'saw', fragment: S.bAct, recognized: true },
      ],
    };
    const responded = await fx.entry('respond', respondArgs);
    const callsAfterRespond = fx.calls.length;
    const filesAfterTrial = await fx.files();
    const bookRowsAfterTrial = fx.bookRows();
    const domainsAfterTrial = fx.domainNames();

    const full = [
      '# 第一章 雾渡',
      '',
      `阿箬没有立刻动身。她说：“${S.aSpeak}”`,
      `沈砚没有照她说的做，只是${S.bAct}`,
      '',
      '茶棚外的雾还没散。主笔把两段候选改成了自己的叙述。',
      '',
    ].join('\n');
    const prepared = await fx.opening('prepare', { chapterTitle: '雾渡', text: full });
    const ref = { draftId: prepared.draftId, revision: prepared.revision };
    const reviewed = await fx.opening('review', { ...ref, verdict: 'pass', summary: '已读完这一版。', findings: [] });
    const previewed = await fx.opening('preview', ref);
    const asksBeforeSave = fx.host.asks.length;
    fx.queue('unregistered-write');
    const saved = await fx.opening('save', { ...ref, projectTitle: '雾渡记' });
    const saveQuestion = qOf(fx.host.asks[2]);
    const filesAfterSave = await fx.files();

    evidence.positive = {
      brief: {
        owner: brief.owner, cutoff: brief.cutoff, at: brief.at, place: brief.place,
        protagonist: brief.protagonist, locked: brief.locked, reserved: brief.reserved,
        people: brief.people.map(person => ({ name: person.name, life: person.life })),
      },
      questions: [briefQuestion, actorsQuestion, saveQuestion],
      asksBeforeSave,
      propose: proposed,
      rehearse: rehearsed,
      respondArgs,
      respond: responded,
      calls: {
        afterFirstBeat: callsAfterFirstBeat,
        afterRespond: callsAfterRespond,
        maxCalls: proposed.maxCalls,
        totalAfterAllOpening: fx.calls.length,
      },
      firstBeat: fx.calls.slice(0, 3).map(call => ({ actor: call.actor, prompt: call.prompt, packet: call.packet })),
      secondBeat: fx.calls.slice(3, 6).map(call => ({ actor: call.actor, prompt: call.prompt, packet: call.packet })),
      filesAfterTrial,
      bookRowsAfterTrial,
      domainsAfterTrial,
      opening: {
        prepare: prepared, review: reviewed, preview: previewed, save: saved,
        filesAfterSave: Object.keys(filesAfterSave),
        index: JSON.parse(filesAfterSave['.writing/project.json']),
      },
      render: {
        propose: fx.render(ENTRY, { action: 'propose' }, proposed),
        rehearse: fx.render(ENTRY, { action: 'rehearse' }, rehearsed),
        respond: fx.render(ENTRY, { action: 'respond' }, responded),
      },
    };
  }

  // ---- 反例 1：确认后资料被改 → stale、零调用、不重试 ----
  {
    const fx = await mdBook(t);
    fx.installActors(() => { throw new Error('过期后不应派演员'); });
    fx.queueReadConfirm();
    fx.queueConfirm('entry-scene-brief');
    const proposed = await fx.entry('propose', mdBrief());
    const readQuestion = qOf(fx.host.asks[0]);
    const briefQuestion = qOf(fx.host.asks[1]);
    const filesBefore = await fx.files();
    await writeFile(join(fx.root, MD_PATH), `${MD_TEXT}\n后补一句：阿箬已经离开潮镇。\n`, 'utf8');
    const stale = await fx.entry('rehearse');
    const staleAgain = await fx.entry('rehearse');
    evidence.negative.sourceChanged = {
      scenario: 'Markdown 原文在 brief 确认后被改；随后 rehearse 与再次 rehearse',
      readQuestion,
      question: briefQuestion,
      proposeReceipt: proposed,
      filesBefore,
      change: '追加原文没有的“阿箬已经离开潮镇。”',
      stale,
      staleAgain,
      calls: fx.calls.length,
      asks: fx.host.asks.length,
      bookRows: fx.bookRows(),
    };
  }

  // ---- 反例 2：资料授权拒答 → declined、零提问后续、零调用 ----
  {
    const fx = await makeBook(t);
    fx.installActors(() => { throw new Error('拒答后不应派演员'); });
    fx.queueCancel('entry-scene-brief');
    const declined = await fx.entry('propose', oralBrief());
    const rehearseAfter = await fx.entry('rehearse');
    evidence.negative.declined = {
      scenario: '口头提案 brief 授权被作者取消；随后 rehearse',
      question: qOf(fx.host.asks[0]),
      declined,
      rehearseAfter,
      calls: fx.calls.length,
      asks: fx.host.asks.length,
      bookRows: fx.bookRows(),
    };
  }

  const dir = fileURLToPath(new URL('../../.tmp-03-blackbox/', import.meta.url));
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');

  const pos = evidence.positive;
  const lines = [];
  lines.push('# D 线独立黑盒证据快照（合成材料，离线替身）', '');
  lines.push(`- generatedAt: ${evidence.generatedAt}`);
  lines.push(`- cordis writing-core entryScene:true: ${String(evidence.cordisEntrySceneTrue)}`);
  lines.push('- 证据 JSON（含完整 prompt/packet/回执）：evidence.json');
  lines.push('');
  lines.push('## 正例：开书前试演 → 主笔取舍 → 同版完整首章 → 单独确认保存', '');
  lines.push(`- propose：ok=${pos.propose.ok} mode=${pos.propose.mode} source.kind=${pos.propose.source.kind} owner=${pos.propose.source.owner} cutoff=${pos.propose.source.cutoff} revision=${pos.propose.source.revision}`);
  lines.push(`- briefId=${pos.propose.briefId}；peopleCount=${pos.propose.peopleCount}；maxBeats=${pos.propose.maxBeats}；maxCalls=${pos.propose.maxCalls}；basisCounts=${JSON.stringify(pos.propose.basisCounts)}`);
  lines.push(`- 实际调用：第一拍 ${pos.calls.afterFirstBeat} 次；respond 后 ${pos.calls.afterRespond} 次；上限 ${pos.calls.maxCalls}；提问数 ${pos.questions.length}（brief、actors、save；respond 不再问）`);
  lines.push(`- 试演后：files=${JSON.stringify(Object.keys(pos.filesAfterTrial))} bookRows=${pos.bookRowsAfterTrial} domains=${JSON.stringify(pos.domainsAfterTrial)}`);
  lines.push(`- 首章：prepare revision=${pos.opening.prepare.revision}；review verdict=${pos.opening.review.verdict}；preview revision=${pos.opening.preview.revision} text===full:${pos.opening.preview.text === pos.opening.prepare.text}；save ok=${pos.opening.save.ok}`);
  lines.push(`- 保存后文件：${JSON.stringify(pos.opening.filesAfterSave)}；索引 chapters=${pos.opening.index.chapters.map(c => `order ${c.order} ${c.title}`).join(', ')}`);
  lines.push('');
  lines.push('### 宿主授权问题（原文）', '');
  for (const item of pos.questions) {
    lines.push(`#### id=${item.id}  options=${JSON.stringify(item.options)}`, '', `question: ${item.question}`, '', 'detail:', '', '```text', String(item.detail ?? ''), '```', '');
  }
  lines.push('### 第一拍 rows（公开字段）', '', '```json', JSON.stringify(pos.rehearse.rows, null, 2), '```', '');
  lines.push('### 第一拍逐人投递（fake actors 实际收到）', '');
  for (const c of pos.firstBeat) {
    const life = c.packet.entryLife;
    lines.push(`- ${c.actor}: asOf=${life.asOf}；situation.doing=${JSON.stringify(c.packet.situation.doing)}；present=${JSON.stringify(c.packet.situation.present)}`);
    lines.push(`  history=${JSON.stringify(life.history)}；feelings=${JSON.stringify(life.feelings)}；plans=${JSON.stringify(life.plans)}；doing=${JSON.stringify(life.doing)}`);
    lines.push(`  sayings=${JSON.stringify(life.sayings)}；obligations=${JSON.stringify(life.obligations)}；unknowns=${JSON.stringify(life.unknowns)}`);
    lines.push(`  perceived=${JSON.stringify(c.packet.perceived)}；ownOutward=${JSON.stringify(c.packet.ownOutward ?? null)}`);
  }
  lines.push('');
  lines.push('### 第二拍（只承接明选且实际转送的部分）', '');
  lines.push(`- selected=${JSON.stringify(pos.respondArgs.selected)}`);
  lines.push(`- deliveries=${JSON.stringify(pos.respondArgs.deliveries)}`);
  for (const c of pos.secondBeat) {
    lines.push(`- ${c.actor}: perceived=${JSON.stringify(c.packet.perceived)}；ownOutward=${JSON.stringify(c.packet.ownOutward ?? null)}`);
  }
  lines.push('');
  lines.push(`- 第二拍 rows：${JSON.stringify(pos.respond.rows)}`);
  lines.push(`- retainable=${JSON.stringify(pos.respond.retainable)}`);
  lines.push('');
  lines.push('### 试演 render 要点（候选不是事实、未写盘未登记）', '');
  lines.push('```text', pos.render.rehearse, '```', '');
  lines.push('## 反例：资料变更 → stale、0 调用', '');
  {
    const neg = evidence.negative.sourceChanged;
    lines.push(`- 场景：${neg.scenario}`);
    lines.push(`- 变更：${neg.change}`);
    lines.push(`- 提问 id=${neg.question.id}；options=${JSON.stringify(neg.question.options)}`);
    lines.push(`- 首次 stale：${JSON.stringify(neg.stale)}`);
    lines.push(`- 再次 stale：${JSON.stringify(neg.staleAgain)}`);
    lines.push(`- calls=${neg.calls}；asks=${neg.asks}；bookRows=${neg.bookRows}`);
    lines.push('');
  }
  lines.push('## 反例：brief 拒答 → declined、0 调用', '');
  {
    const neg = evidence.negative.declined;
    lines.push(`- 场景：${neg.scenario}`);
    lines.push(`- 提问 id=${neg.question.id}；options=${JSON.stringify(neg.question.options)}`);
    lines.push(`- declined：${JSON.stringify(neg.declined)}`);
    lines.push(`- 随后 rehearse：${JSON.stringify(neg.rehearseAfter)}`);
    lines.push(`- calls=${neg.calls}；asks=${neg.asks}；bookRows=${neg.bookRows}`);
  }
  await writeFile(join(dir, 'evidence.md'), `${lines.join('\n')}\n`, 'utf8');
});
