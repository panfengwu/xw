/**
 * 全线 03 R1 独立黑盒回归（普通入口）：授权过期、确认可辨与读序、明确场面变化、
 * 未知/保留冲突、真首章。
 *
 * 只用生产 dist 的 apply（普通写作四开关 + entryScene）注册出的普通工具：
 * writing_entry_scene / writing_opening_trial / writing_trial_progress / writing_trial_chapter。
 * 经 a1a 宿主替身（临时工作区、作者问答、存储与工作区登记）与 fake subagents 走完整路线；
 * 不 import 任何生产内部模块；不预写许可、选版、进度或正文。
 * 所有场景、材料与演员回包都是本文件独立合成的数据，不是真实作品。
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readdir, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { test } from 'node:test';
import { apply } from '../dist/adapters/desktop/plugin.js';
import { markActorObserved } from '../dist/adapters/desktop/actor-binding.js';
import { createA1aBackend, createA1aHost } from './support/a1a-host.mjs';
import { actorPresetDocument } from './support/fake-native-host.mjs';

const ENTRY = 'writing_entry_scene';
const OPEN = 'writing_opening_trial';
const BOOK = 'writing_trial_progress';
const CHAPTER = 'writing_trial_chapter';

const ENTRY_CODES = Object.freeze([
  'entry_scene_invalid', 'entry_scene_stale', 'entry_scene_declined',
  'entry_scene_conflict', 'entry_scene_unavailable',
]);
const BRIEF_CONFIRM = '使用本场开场提案';
const READ_CONFIRM = '允许只读这份资料';
const ACTORS_CONFIRM = '允许本场试演';
const CANCEL = '取消';

/** 普通写作四开关 + entryScene；与 cordis.patch.yml 的写作预设一致（omitTools 去掉 writing_adopt）。 */
const CONFIG = Object.freeze({
  openingTrial: true, trialProgress: true, trialChapter: true,
  formalCard: true, entryScene: true, omitTools: ['writing_adopt'],
});

const sha = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;

/* -------------------------------------------------------------------------- */
/* 合成材料：开书组（R1-1/R1-5）                                               */
/* -------------------------------------------------------------------------- */

const O = Object.freeze({
  at: '惊蛰前夜·戌时二刻',
  place: '柳溪渡·茶肆',
  owner: '作者口述·柳溪旧事',
  cutoff: '惊蛰前一日·手稿初修',
  protagonist: '陆青禾',
  locked: ['主角只能是陆青禾', '茶肆只写一夜'],
  reserved: ['陆青禾父亲的下落留到后面', '不写顾长顺的旧名'],
  cast: ['陆青禾', '顾长顺', '柳婶'],
  luHist: '陆青禾的娘曾在柳溪渡口摆茶摊，留下一只旧铜壶。',
  luFeel: '陆青禾心里发紧，怕茶肆换了东家。',
  luPlan: '陆青禾打算明早去渡口问船期。',
  luDoing: '陆青禾正在灶间续一壶热水。',
  luRumor: '惊蛰后渡船不开夜航。',
  luDebt: '陆青禾欠顾长顺三斗米，说好入春前还清。',
  luUnknown: '柳溪旧钟是谁铸的。',
  guHist: '顾长顺去年在邻县收了半船旧书。',
  guDoing: '顾长顺正在灯下补一本破了线的册子。',
  guRumor: '镇上传言柳溪夜里有人提灯。',
  liuHist: '柳婶年轻时在河灯会上守过三年灯。',
  liuDoing: '柳婶正把最后一只河灯糊上纸。',
});

function openingPeople() {
  return [
    {
      name: '陆青禾',
      life: [
        { kind: 'history', basis: 'fixed', text: O.luHist },
        { kind: 'feeling', basis: 'fixed', text: O.luFeel },
        { kind: 'plan', basis: 'fixed', text: O.luPlan },
        { kind: 'doing', basis: 'fixed', text: O.luDoing },
        { kind: 'saying', basis: 'rumor', text: O.luRumor, heard: 'whole', origin: 'in-world', sourceKnown: true, meaningKnown: false, belief: 'doubts' },
        { kind: 'obligation', basis: 'fixed', text: O.luDebt, debtKind: 'debt', role: 'debtor', counterparty: '顾长顺', status: 'open' },
        { kind: 'unknown', basis: 'unknown', text: O.luUnknown },
      ],
    },
    {
      name: '顾长顺',
      life: [
        { kind: 'history', basis: 'fixed', text: O.guHist },
        { kind: 'doing', basis: 'fixed', text: O.guDoing },
        { kind: 'saying', basis: 'rumor', text: O.guRumor, heard: 'whole', origin: 'in-world', sourceKnown: false, meaningKnown: false, belief: 'unknown' },
      ],
    },
    {
      name: '柳婶',
      life: [
        { kind: 'history', basis: 'fixed', text: O.liuHist },
        { kind: 'doing', basis: 'fixed', text: O.liuDoing },
      ],
    },
  ];
}

function openingBrief(overrides = {}) {
  return {
    owner: O.owner,
    cutoff: O.cutoff,
    at: O.at,
    place: O.place,
    protagonist: O.protagonist,
    locked: [...O.locked],
    reserved: [...O.reserved],
    people: openingPeople(),
    ...overrides,
  };
}

const OPENING_FLOW = Object.freeze({
  aSpeak: '这壶茶我先续着，雾散了再走。',
  bAct: '把旧册子合上，起身挡在茶肆门口。',
  bResp: '那就再等一刻。',
  cResp: '把河灯往桌里推了推。',
});

function openingFlow(packet, call) {
  if (call.n <= 3) {
    if (packet.actor === '陆青禾') return { outcome: 'speak', text: OPENING_FLOW.aSpeak };
    if (packet.actor === '顾长顺') return { outcome: 'act', text: OPENING_FLOW.bAct };
    return { outcome: 'silent', text: '' };
  }
  if (packet.actor === '顾长顺') return { outcome: 'speak', text: OPENING_FLOW.bResp };
  if (packet.actor === '柳婶') return { outcome: 'act', text: OPENING_FLOW.cResp };
  return { outcome: 'silent', text: '' };
}

/* -------------------------------------------------------------------------- */
/* 合成材料：内柜三人组（R1-3）                                               */
/* -------------------------------------------------------------------------- */

const M1 = Object.freeze({
  at: '霜降夜·掌灯后',
  place: '内柜',
  owner: '作者口述·柜上旧账',
  cutoff: '掌灯之前·账页三',
  protagonist: '郑三',
  locked: ['主角只能是郑三'],
  reserved: ['郑三出门要办的私事留到下回'],
  cast: ['郑三', '阿荷', '小满'],
  oldDoing: '郑三在内柜摊着账册算账。',
  action: '从内柜出去，把门从外面关上。',
  newDoing: '郑三在门外廊下站着。',
  witnessDoing: '阿荷在柜前擦算盘。',
  otherDoing: '小满在门边数铜钱。',
});

function m1People() {
  return [
    {
      name: '郑三',
      life: [
        { kind: 'history', basis: 'fixed', text: '郑三在这间当铺做了十二年朝奉。' },
        { kind: 'doing', basis: 'fixed', text: M1.oldDoing },
        { kind: 'unknown', basis: 'unknown', text: '后院那口旧箱子是谁寄放的。' },
      ],
    },
    {
      name: '阿荷',
      life: [
        { kind: 'history', basis: 'fixed', text: '阿荷去年才到柜上帮工。' },
        { kind: 'doing', basis: 'fixed', text: M1.witnessDoing },
      ],
    },
    {
      name: '小满',
      life: [
        { kind: 'history', basis: 'fixed', text: '小满自小在巷口替人跑腿。' },
        { kind: 'doing', basis: 'fixed', text: M1.otherDoing },
      ],
    },
  ];
}

function m1Brief(overrides = {}) {
  return {
    owner: M1.owner,
    cutoff: M1.cutoff,
    at: M1.at,
    place: M1.place,
    protagonist: M1.protagonist,
    locked: [...M1.locked],
    reserved: [...M1.reserved],
    people: m1People(),
    ...overrides,
  };
}

const m1ActHandler = packet => (packet.actor === '郑三'
  ? { outcome: 'act', text: M1.action }
  : { outcome: 'silent', text: '' });
const m1ProposeHandler = packet => (packet.actor === '郑三'
  ? { outcome: 'propose', text: M1.action }
  : { outcome: 'silent', text: '' });

/* -------------------------------------------------------------------------- */
/* 合成材料：借据组（R1-2 Q1/Q2 与 Markdown 读序）                             */
/* -------------------------------------------------------------------------- */

const Q_MD_PATH = '资料/借据摘录.md';
const Q_SECRET = '后山的石匣里另有三十两，未写进借据。';
const Q_MD_TEXT = ['# 借据摘录', '', '赵四欠钱六五两。', '', Q_SECRET, ''].join('\n');
const Q_QUOTE = '赵四欠钱六五两。';
const Q_REVERSED_TEXT = '钱六欠赵四五两。';

function qPeople(variant = 'truth') {
  const reversed = variant === 'reversed';
  return [
    {
      name: '赵四',
      life: [
        { kind: 'history', basis: 'proposal', text: '赵四早年在柳溪渡口替人写账。' },
        { kind: 'doing', basis: 'proposal', text: '赵四正在账房里拨算盘。' },
        {
          kind: 'obligation', basis: 'fixed', quote: Q_QUOTE,
          text: reversed ? Q_REVERSED_TEXT : Q_QUOTE,
          debtKind: 'debt', role: reversed ? 'creditor' : 'debtor', counterparty: '钱六', status: 'open',
        },
        { kind: 'unknown', basis: 'unknown', text: '这笔旧账到底还欠多少，赵四心里没底。' },
      ],
    },
    {
      name: '钱六',
      life: [
        { kind: 'history', basis: 'proposal', text: '钱六在镇上开了一间米铺。' },
        { kind: 'doing', basis: 'proposal', text: '钱六正在柜后点铜钱。' },
      ],
    },
  ];
}

function qBrief(variant = 'truth') {
  return {
    sourcePath: Q_MD_PATH,
    owner: '作者口述·借据旧账',
    cutoff: '腊月廿三之前·旧账',
    at: '腊月廿三·掌灯后',
    place: '钱家账房',
    protagonist: '赵四',
    locked: ['主角只能是赵四'],
    reserved: ['不写钱六的旧名'],
    people: qPeople(variant),
  };
}

/* -------------------------------------------------------------------------- */
/* 合成材料：口头店组（R1-2 Q3/Q4）                                            */
/* -------------------------------------------------------------------------- */

function oralShopBrief(kind) {
  const text = kind === 'open' ? '汤阿六准备开店。' : '汤阿六准备收店。';
  return {
    owner: '作者口述·汤家铺面',
    cutoff: '开张前夜·口述',
    at: '正月十五·灯会前',
    place: '柳溪街·汤家铺面',
    protagonist: '汤阿六',
    locked: ['主角只能是汤阿六'],
    reserved: ['不写汤家旧账'],
    people: [
      {
        name: '汤阿六',
        life: [
          { kind: 'doing', basis: 'proposal', text },
          { kind: 'unknown', basis: 'unknown', text: '铺面到底能不能撑过这一春？' },
        ],
      },
      {
        name: '孙婶',
        life: [
          { kind: 'doing', basis: 'proposal', text: '孙婶正在擦柜台。' },
        ],
      },
    ],
  };
}

/* -------------------------------------------------------------------------- */
/* 合成材料：染坊组（R1-4）                                                    */
/* -------------------------------------------------------------------------- */

const K_SECRET = '当票藏在夹墙里·未告知37';

function kPeople({ leak = false } = {}) {
  return [
    {
      name: '石生',
      life: [
        { kind: 'history', basis: 'fixed', text: '石生十二岁起就在染坊里搅靛缸。' },
        { kind: 'doing', basis: 'fixed', text: '石生正在灶间烧水。' },
        { kind: 'doing', basis: 'unknown', text: '石生也许正在后院找钥匙。' },
        { kind: 'saying', basis: 'rumor', text: '听跑船的讲，北港夜里不点灯。', heard: 'whole', origin: 'in-world', sourceKnown: false, meaningKnown: false, belief: 'unknown' },
        { kind: 'saying', basis: 'rumor', text: '只听邻人说了半句“柳下有人等”', heard: 'half', origin: 'in-world', sourceKnown: false, meaningKnown: false, belief: 'unknown' },
        { kind: 'saying', basis: 'rumor', text: '前朝有位相公在渡口系过舟的掌故。', heard: 'whole', origin: 'real-world', sourceKnown: false, meaningKnown: false, belief: 'rejects' },
        { kind: 'saying', basis: 'fixed', text: '石生他娘生前总说，染缸边上不许晾衣裳。', heard: 'whole', origin: 'in-world', sourceKnown: true, meaningKnown: true, belief: 'believes' },
        { kind: 'unknown', basis: 'unknown', text: leak ? K_SECRET : '父亲走前有没有留下话？' },
      ],
    },
    {
      name: '阿禾',
      life: [
        { kind: 'history', basis: 'fixed', text: '阿禾是从邻村来染坊帮工的。' },
        { kind: 'doing', basis: 'fixed', text: '阿禾正在院里晾蓝布。' },
        { kind: 'saying', basis: 'rumor', text: '阿禾听人说，染坊后墙的砖是新换的。', heard: 'whole', origin: 'in-world', sourceKnown: false, meaningKnown: false, belief: 'doubts' },
        { kind: 'unknown', basis: 'unknown', text: '新换的砖是谁砌的？' },
      ],
    },
  ];
}

function kBrief(options = {}) {
  return {
    owner: '作者口述·染坊旧事',
    cutoff: '腊八前一日·口述整理',
    at: '腊八前夜·灯下',
    place: '染坊前院',
    protagonist: '石生',
    locked: ['主角只能是石生'],
    reserved: options.reserved ?? [K_SECRET],
    people: kPeople({ leak: options.leak === true }),
  };
}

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
 * 业务失败只准回 {ok:false, code, message}；R1-1 在途/已发失效例外允许加 dispatched（且只能 >0）。
 * 失败 message 不得回显原文/路径/引文。
 */
function assertEntryFailure(value, options = {}) {
  assert.ok(value !== null && typeof value === 'object' && !Array.isArray(value), `应为对象回执：${String(value)}`);
  assert.equal(value.ok, false, `应为业务失败：${JSON.stringify(value).slice(0, 600)}`);
  const keys = Object.keys(value);
  for (const key of keys) {
    assert.ok(['ok', 'code', 'message', 'dispatched'].includes(key), `业务失败出现多余字段：${key}`);
  }
  assert.ok(ENTRY_CODES.includes(value.code), `业务失败 code 不合法：${String(value.code)}`);
  if (options.code !== undefined) assert.equal(value.code, options.code, `code 应为 ${options.code}：${JSON.stringify(value)}`);
  if (options.codes !== undefined) assert.ok(options.codes.includes(value.code), `code 应在 ${options.codes.join('/')}：${value.code}`);
  assert.equal(typeof value.message, 'string');
  assert.ok(value.message.trim().length > 0, '失败 message 不得为空');
  if (options.dispatched !== undefined) {
    assert.equal(value.dispatched, options.dispatched, `dispatched 应为 ${options.dispatched}：${JSON.stringify(value)}`);
  }
  if (options.noDispatchField === true) {
    assert.equal(Object.hasOwn(value, 'dispatched'), false, `未派发时不得带 dispatched：${JSON.stringify(value)}`);
  }
  if (Object.hasOwn(value, 'dispatched')) {
    assert.ok(Number.isSafeInteger(value.dispatched) && value.dispatched > 0,
      `dispatched 只允许为正整数：${JSON.stringify(value.dispatched)}`);
  }
  const raw = JSON.stringify(value);
  for (const token of options.forbidden ?? []) {
    assert.equal(raw.includes(token), false, `失败回执不得回显敏感内容：${token}`);
  }
  for (const token of options.required ?? []) {
    assert.ok(raw.includes(token), `失败 message 应提示：${token}`);
  }
  return value;
}

function assertProposeReceipt(result, options = {}) {
  const { kind = 'oral', mode = 'opening' } = options;
  assert.equal(result.ok, true, `propose 应成功：${JSON.stringify(result).slice(0, 600)}`);
  assert.equal(result.action, 'propose');
  assert.equal(result.formalStateWritten, false);
  assert.equal(result.mode, mode, '开书路/续章路模式应对');
  assert.equal(typeof result.briefId, 'string');
  assert.ok(result.briefId.length > 0, 'briefId 不得为空');
  assert.ok(result.source !== null && typeof result.source === 'object', 'source 应为对象');
  assert.equal(result.source.kind, kind);
  if (kind === 'markdown') assert.equal(result.source.path, options.sourcePath);
  else assert.equal(Object.hasOwn(result.source, 'path'), false, '口头提案回执不得带 path');
  assert.match(result.source.revision, /^sha256:[0-9a-f]{64}$/u);
  assert.equal(result.source.owner, options.brief.owner);
  assert.equal(result.source.cutoff, options.brief.cutoff);
  assert.equal(result.at, options.brief.at);
  assert.equal(result.protagonist, options.brief.protagonist);
  assert.deepEqual(result.locked, options.brief.locked);
  assert.deepEqual(result.reserved, options.brief.reserved);
  assert.deepEqual(result.cast.map(item => item.name), options.brief.people.map(person => person.name));
  assert.equal(result.peopleCount, options.brief.people.length);
  assert.equal(result.maxBeats, 2);
  assert.equal(result.maxCalls, options.brief.people.length * 2);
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

async function makeBook(t) {
  const root = await mkdtemp(join(tmpdir(), 'entry-scene-r1-bb-'));
  const backend = createA1aBackend();
  const hosts = [];
  const EVENTS = 'entry.r1.blackbox.events.v1';

  const fx = {
    root, backend, hosts,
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
    apply(host.ctx, CONFIG);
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
  fx.opening = (action, args = {}, agent) => fx.call(OPEN, { action, ...args }, agent);
  fx.progress = (action, args = {}, agent) => fx.call(BOOK, { action, ...args }, agent);
  fx.chapter = (action, args = {}, agent) => fx.call(CHAPTER, { action, ...args }, agent);

  let rawSeq = 0;
  fx.raw = async (action, args = {}, rawOptions = {}) => {
    const definition = fx.host.registered.get(ENTRY);
    assert.ok(definition !== undefined, `${ENTRY} 应已注册`);
    const exec = {
      callId: rawOptions.callId ?? `r1-raw-${++rawSeq}`,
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

  fx.asksIds = () => fx.host.asks.map(request => singleQuestion(request).id);
  fx.callsOf = actor => fx.calls.filter(call => call.actor === actor);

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

  attachHost();
  t.after(async () => {
    for (const host of [...hosts].reverse()) {
      try { await host.dispose(); } catch { /* 清理失败不掩盖测试断言 */ }
    }
  });
  return fx;
}

/** 由指定根会话走旧首章路：prepare→review→preview→remember；用于 R1-1 的乙会话。 */
async function rememberOpeningAs(fx, agent, text) {
  const prepared = await fx.opening('prepare', { chapterTitle: '雾渡', text }, agent);
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  assert.equal(prepared.revision, sha(text));
  const ref = { draftId: prepared.draftId, revision: prepared.revision };
  const reviewed = await fx.opening('review', { ...ref, verdict: 'pass', summary: '读完这一版。', findings: [] }, agent);
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  const previewed = await fx.opening('preview', ref, agent);
  assert.equal(previewed.ok, true, JSON.stringify(previewed));
  assert.equal(previewed.text, text);
  fx.queue('trial-progress-consent', '记住这本书');
  const remembered = await fx.progress('remember', {}, agent);
  assert.equal(remembered.ok, true, JSON.stringify(remembered));
  return { prepared, ref, text };
}

/** 内柜 M1 第一拍：郑三候选（act 或 propose），阿荷/小满沉默。返回 rowA 供 respond 用。 */
async function m1FirstBeat(t, handler = m1ActHandler) {
  const fx = await makeBook(t);
  fx.installActors(handler);
  fx.queueConfirm('entry-scene-brief');
  const proposed = await fx.entry('propose', m1Brief());
  assert.equal(proposed.ok, true, JSON.stringify(proposed));
  fx.queueConfirm('entry-scene-actors');
  const first = await fx.entry('rehearse');
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(fx.calls.length, 3, '第一拍应恰有 3 次调用');
  const rowA = first.rows.find(row => row.actor === '郑三');
  assert.ok(rowA !== undefined && typeof rowA.ref === 'string', '郑三应有候选 ref');
  return { fx, proposed, first, rowA };
}

/* -------------------------------------------------------------------------- */
/* R1-1：开场授权随试读状态 / 工作区登记变化而失效                             */
/* -------------------------------------------------------------------------- */

test('R1-1① 甲等演员授权时乙 remember 首章：甲确认后 0 派发、旧提案失效、无候选', async t => {
  const fx = await makeBook(t);
  fx.installActors(() => { throw new Error('授权等待期间已出现试读进度，不得调用演员'); });
  const s2 = fx.host.agent('s2');

  fx.queueConfirm('entry-scene-brief');
  const proposed = await fx.entry('propose', openingBrief());
  assertProposeReceipt(proposed, { brief: openingBrief(), kind: 'oral', mode: 'opening' });
  assert.equal(fx.calls.length, 0);
  assert.equal(fx.bookRows(), 0);

  // 甲进入 rehearse：演员费用确认被挂起，作者尚未回答。
  const actorsAsked = Promise.withResolvers();
  const releaseActors = Promise.withResolvers();
  fx.host.answer(async request => {
    const question = singleQuestion(request);
    assert.equal(question.id, 'entry-scene-actors');
    actorsAsked.resolve();
    await releaseActors.promise;
    return { selected: [confirmLabel(question)] };
  });
  const pending = fx.entry('rehearse');
  await actorsAsked.promise;
  assert.equal(fx.calls.length, 0, '演员授权尚未确认，不得派发');

  // 乙在另一个根会话：prepare→review→preview→remember，建出试读进度。
  const seeded = await rememberOpeningAs(fx, s2, '乙写定的首章试稿：柳溪的雾还没有散。\n');
  assert.equal(fx.bookRows(), 1, '乙的 remember 应建出一条试读进度');
  assert.deepEqual(fx.asksIds(), ['entry-scene-brief', 'entry-scene-actors', 'trial-progress-consent']);

  // 甲此时才同意演员授权：旧授权必须失效，零派发。
  releaseActors.resolve();
  const result = await pending;
  assertEntryFailure(result, {
    codes: ['entry_scene_stale', 'entry_scene_conflict', 'entry_scene_declined'],
    noDispatchField: true,
  });
  assert.equal(fx.calls.length, 0, '等待期间出现试读进度后旧授权不得再派演员');
  assert.equal(result.rows, undefined, '不得返回候选');
  assert.equal(JSON.stringify(result).includes('candidate'), false);
  assert.equal(fx.prompts.length, 0, '没有 prompt，就不会有谜底或候选被送达');
  assert.equal(fx.host.asks.length, 3, '只有 brief、actors、remember 同意三次提问，没有额外重问');

  // 旧提案与旧授权失效：重复 rehearse 不得复活，也不能凭旧状态 respond。
  assertEntryFailure(await fx.entry('rehearse'), { code: 'entry_scene_stale' });
  assertEntryFailure(await fx.entry('respond', { selected: ['ref-guess'], deliveries: [] }),
    { codes: ['entry_scene_stale', 'entry_scene_conflict', 'entry_scene_declined'] });
  assert.equal(fx.calls.length, 0, '旧提案已被进度变化作废，不得再派发');
  assert.equal(fx.bookRows(), 1, '乙的进度仍在');

  // 乙的进度是真的：能按会话读回刚才那一版。
  const resumed = await fx.progress('resume', {}, s2);
  assert.equal(resumed.ok, true, JSON.stringify(resumed));
  assert.equal(resumed.text, seeded.text);
});

test('R1-1② 第一拍在途时乙 remember：整批候选作废、无第二拍、dispatched 如实为 3', async t => {
  const fx = await makeBook(t);
  const s2 = fx.host.agent('s2');
  let started = 0;
  const allStarted = Promise.withResolvers();
  const release = Promise.withResolvers();
  fx.installActors(async packet => {
    started += 1;
    if (started === 3) allStarted.resolve();
    await release.promise;
    return { outcome: 'speak', text: `${packet.actor} 的迟到候选。` };
  });

  fx.queueConfirm('entry-scene-brief');
  assert.equal((await fx.entry('propose', openingBrief())).ok, true);
  fx.queueConfirm('entry-scene-actors');
  const pending = fx.entry('rehearse');
  await allStarted.promise;
  assert.equal(fx.calls.length, 3, '三名演员都已真实在途（回包前）');

  // 回包之前，乙把已预览首章记为试读进度。
  await rememberOpeningAs(fx, s2, '乙在演员回包前写下的首章：柳溪起雾。\n');
  assert.equal(fx.bookRows(), 1);
  assert.doesNotThrow(() => fx.throwAnswerErrors());

  // 放行迟到回包：整批作废，已发 3 次必须如实计数。
  release.resolve();
  const result = await pending;
  assertEntryFailure(result, {
    codes: ['entry_scene_stale', 'entry_scene_conflict', 'entry_scene_declined'],
    dispatched: 3,
  });
  assert.equal(typeof result.dispatched, 'number');
  assert.ok(result.dispatched > 0, '实际 run 数必须 >0，不得虚报 0 或省略');
  assert.match(result.message, /进入本地运行端 3 次/u, '失败 message 应区分本地运行端进入次数');
  assert.match(result.message, /宿主演员启动 3 次/u, '失败 message 应如实说明已确认启动的宿主演员次数');
  assert.match(result.message, /实际发送回执与计费未知/u, '失败 message 不得把本地进入数当已发送/已计费');
  assert.equal(fx.calls.length, 3, '在途失效后不得再派第二拍或重抽');
  assert.equal(result.rows, undefined, '迟到回包不得作为候选返回');
  assert.equal(JSON.stringify(result).includes('迟到候选'), false, '迟到候选内容不得回给主笔');
  assert.equal(fx.host.asks.length, 3, '没有额外提问');

  // 无第二拍、无旧 ref 可用。
  assertEntryFailure(await fx.entry('respond', { selected: ['ref-guess'], deliveries: [] }),
    { codes: ['entry_scene_stale', 'entry_scene_conflict', 'entry_scene_declined'] });
  assert.equal(fx.calls.length, 3, '旧候选不得开启第二拍');
  assertEntryFailure(await fx.entry('rehearse'),
    { codes: ['entry_scene_stale', 'entry_scene_conflict', 'entry_scene_declined'] });
  assert.equal(fx.calls.length, 3, '在途作废后不得重抽');
});

test('R1-1③ 同路径换工作区登记 ID：旧确认失效、0 派发；新登记重新确认可用', async t => {
  const fx = await makeBook(t);
  fx.installActors(() => { throw new Error('登记身份已换，旧确认不得派演员'); });
  fx.queueConfirm('entry-scene-brief');
  const proposed = await fx.entry('propose', openingBrief());
  assertProposeReceipt(proposed, { brief: openingBrief(), kind: 'oral', mode: 'opening' });
  const beforeId = await fx.backend.workspaceIdOf(fx.root);
  assert.equal(typeof beforeId, 'string');
  assert.ok(beforeId.length > 0, '提议后应有可核的工作区登记 ID');

  const actorsAsked = Promise.withResolvers();
  const release = Promise.withResolvers();
  fx.host.answer(async request => {
    const question = singleQuestion(request);
    assert.equal(question.id, 'entry-scene-actors');
    actorsAsked.resolve();
    await release.promise;
    return { selected: [confirmLabel(question)] };
  });
  const pending = fx.entry('rehearse');
  await actorsAsked.promise;

  // 物理目录完全不变，只把宿主的工作区登记换掉（同路径新 ID）。
  await fx.backend.dropWorkspaceAt(fx.root);
  assert.equal(await fx.backend.workspaceIdOf(fx.root), undefined);
  release.resolve();
  const result = await pending;
  assertEntryFailure(result, {
    codes: ['entry_scene_stale', 'entry_scene_conflict', 'entry_scene_declined'],
    noDispatchField: true,
  });
  assert.equal(fx.calls.length, 0, '同路径换登记 ID 后旧确认不得派发');
  const afterId = await fx.backend.workspaceIdOf(fx.root);
  assert.equal(typeof afterId, 'string', '下次解析会为新登记生成 ID');
  assert.notEqual(afterId, beforeId, '同路径的工作区登记 ID 已换，物理目录未变');
  assert.equal(fx.host.asks.length, 2, 'brief + actors，没有额外提问');

  // 旧 brief 不能再用。
  assertEntryFailure(await fx.entry('rehearse'), { code: 'entry_scene_stale' });
  assert.equal(fx.calls.length, 0, '旧 brief 在新登记身份下不得失效后复活');

  // 正对照：在新登记身份下重新 propose/确认，仍能正常开演。
  fx.installActors(() => ({ outcome: 'silent', text: '' }));
  fx.queueConfirm('entry-scene-brief');
  const reproposed = await fx.entry('propose', openingBrief());
  assertProposeReceipt(reproposed, { brief: openingBrief(), kind: 'oral', mode: 'opening' });
  fx.queueConfirm('entry-scene-actors');
  const reh = await fx.entry('rehearse');
  assert.equal(reh.ok, true, JSON.stringify(reh));
  assert.equal(reh.dispatched, 3);
  assert.equal(fx.calls.length, 3, '新登记身份下的新确认应正常派 3 人');
});

test('R1-1④ 正例与既有边界：无进度两拍成功、拒答后重问、同 callId 重放不重复派发', async t => {
  const fx = await makeBook(t);
  fx.installActors(openingFlow);
  fx.queueConfirm('entry-scene-brief');
  const proposed = await fx.entry('propose', openingBrief());
  assertProposeReceipt(proposed, { brief: openingBrief(), kind: 'oral', mode: 'opening' });
  assert.equal(fx.bookRows(), 0, '无进度时正常开书路');

  // 拒绝演员授权：0 派发、不消耗场次，可以重新问。
  fx.queueCancel('entry-scene-actors');
  const declined = await fx.entry('rehearse');
  assertEntryFailure(declined, { code: 'entry_scene_declined', noDispatchField: true });
  assert.equal(fx.calls.length, 0, '拒答不得派演员');
  assert.equal(fx.bookRows(), 0);

  // 重新取得演员授权：第一拍成功，dispatched 如实为 3。
  fx.queueConfirm('entry-scene-actors');
  const first = await fx.raw('rehearse', {}, { callId: 'R1-1-REH-1' });
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(first.dispatched, 3);
  assert.equal(fx.calls.length, 3, '三名演员各一次');
  assert.equal(fx.host.asks.length, 3, 'brief + 拒答 actors + 重问 actors');
  assertRowsPublic(first.rows);
  assert.equal(first.rows.length, 3);
  const rowA = first.rows.find(row => row.actor === '陆青禾');
  assert.equal(rowA.state, 'candidate');
  assert.equal(rowA.outcome, 'speak');
  assert.equal(rowA.text, OPENING_FLOW.aSpeak);
  assert.equal(typeof rowA.ref, 'string');

  // 同 callId 重放：同一结果、不重复提问、不重复派发。
  const replay = await fx.raw('rehearse', {}, { callId: 'R1-1-REH-1' });
  assert.deepEqual(replay, first, '同 callId 重放应返回同一结果');
  assert.equal(fx.calls.length, 3, '重放不得再派');
  assert.equal(fx.host.asks.length, 3, '重放不得再问');

  // 正常第二拍：明选陆青禾的话，转给顾长顺。
  const second = await fx.entry('respond', {
    selected: [rowA.ref],
    deliveries: [{ ref: rowA.ref, to: '顾长顺', channel: 'heard', fragment: OPENING_FLOW.aSpeak, recognized: true }],
  });
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.equal(second.dispatched, 6);
  assert.equal(fx.calls.length, 6, '两拍每人一次，共 6 次');
  assert.equal(second.retainable.includes(rowA.ref), true);
  assert.equal(fx.host.asks.length, 3, '第二拍不再问作者');
  assert.equal(fx.bookRows(), 0, '正例全程无试读进度');
  assert.deepEqual(await fx.files(), {}, '正例全程不写盘');
  assert.equal(fx.domainNames().every(name => name === BOOK), true, '不得新开别的持久化域');
  const secondGu = fx.callsOf('顾长顺')[1];
  assert.ok(secondGu.packet.perceived.some(item => item.channel === 'heard' && item.recognizedFrom === '陆青禾'),
    '第二拍顾长顺应实际收到陆青禾的话并认源');
  assert.equal(secondGu.prompt.includes(OPENING_FLOW.aSpeak), true);
});

test('R1-1④ 续章正例：已有试读进度时 propose→rehearse→respond 正常，书位仍只有一条', async t => {
  const fx = await makeBook(t);
  fx.installActors(openingFlow);
  const firstText = '# 第一章 雾渡\n\n雾还没有散。\n';
  await rememberOpeningAs(fx, fx.agent, firstText);
  assert.equal(fx.bookRows(), 1);
  const before = await fx.files();

  fx.queueConfirm('entry-scene-brief');
  const proposed = await fx.entry('propose', openingBrief());
  assertProposeReceipt(proposed, { brief: openingBrief(), kind: 'oral', mode: 'continuation' });
  assert.equal(proposed.mode, 'continuation', '已有试读进度时应接续章模式');
  assert.equal(fx.bookRows(), 1, '续章模式复用唯一书位，不新增');
  assert.equal(fx.host.asks.length, 2, 'remember 同意 + brief 确认');

  fx.queueConfirm('entry-scene-actors');
  const first = await fx.entry('rehearse');
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(first.dispatched, 3);
  assert.equal(fx.calls.length, 3);
  const rowA = first.rows.find(row => row.actor === '陆青禾' && row.state === 'candidate');
  assert.ok(rowA?.ref);
  assert.equal(fx.callsOf('陆青禾')[0].packet.entryLife.asOf, O.at);

  const second = await fx.entry('respond', {
    selected: [rowA.ref],
    deliveries: [{ ref: rowA.ref, to: '顾长顺', channel: 'heard', fragment: OPENING_FLOW.aSpeak, recognized: true }],
  });
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.equal(second.dispatched, 6);
  assert.equal(fx.calls.length, 6);
  assert.equal(fx.bookRows(), 1, '两拍试演不新增书位');
  assert.deepEqual(await fx.files(), before, '续章试演不写盘');
  assert.equal(fx.domainNames().every(name => name === BOOK), true);
});

/* -------------------------------------------------------------------------- */
/* R1-2：确认可辨内容与 Markdown 读序                                         */
/* -------------------------------------------------------------------------- */

test('R1-2① Markdown 先问 entry-scene-read 再 readText；同意后才读，读完才问 entry-scene-brief', async t => {
  const fx = await makeBook(t);
  await mkdir(join(fx.root, '资料'), { recursive: true });
  await writeFile(join(fx.root, Q_MD_PATH), Q_MD_TEXT, 'utf8');
  await writeFile(join(fx.root, '资料/未选.md'), 'UNSELECTED_R1_SECRET：不得读取。\n', 'utf8');
  const fsService = fx.host.services.get('fs');
  const originalReadText = fsService.readText.bind(fsService);
  const originalListDir = fsService.listDir.bind(fsService);
  const reads = [];
  const listings = [];
  fsService.readText = async (target, signal) => {
    reads.push({ target: target.targetKey, askCount: fx.host.asks.length, askIds: fx.asksIds() });
    return originalReadText(target, signal);
  };
  fsService.listDir = async (target, signal) => {
    listings.push(target.targetKey);
    return originalListDir(target, signal);
  };
  fx.installActors(() => { throw new Error('propose 不得派发演员'); });

  let readsWhenBriefAsked = -1;
  fx.queueReadConfirm();
  fx.host.answer(async request => {
    const question = singleQuestion(request);
    assert.equal(question.id, 'entry-scene-brief');
    readsWhenBriefAsked = reads.length;
    return { selected: [confirmLabel(question)] };
  });
  const proposed = await fx.entry('propose', qBrief('truth'));
  assertProposeReceipt(proposed, { brief: qBrief('truth'), kind: 'markdown', sourcePath: Q_MD_PATH });
  assert.equal(proposed.source.revision, sha(Q_MD_TEXT));
  assert.equal(fx.host.asks.length, 2, '一次只读许可、一次提案确认');
  assert.deepEqual(fx.asksIds(), ['entry-scene-read', 'entry-scene-brief']);

  // 先问 entry-scene-read：detail 不含正文/引文/revision/秘密句，只说明只读范围与先后。
  const readQuestion = singleQuestion(fx.host.asks[0]);
  assert.equal(readQuestion.id, 'entry-scene-read');
  assert.deepEqual(labelsOf(readQuestion), [READ_CONFIRM, CANCEL], '只读许可确认/取消文案');
  const readDetail = `${readQuestion.question}\n${readQuestion.detail ?? ''}`;
  assert.ok(readDetail.includes('尚未读取'), '读前必须说明尚未读取正文');
  assert.ok(readDetail.includes('同意后才会读取'), '必须说明同意后才读取这份文件');
  assert.ok(readDetail.includes('只读'), '必须说明只读范围');
  assert.ok(readDetail.includes('不搜索全库'), '必须说明不搜全库');
  assert.ok(readDetail.includes('选读 ≠ 采用提案 ≠ 演员试演 ≠ 保存'),
    '必须分清选读与采用提案、试演、保存');
  for (const token of [Q_MD_PATH, '作者口述·借据旧账', '腊月廿三之前·旧账', '腊月廿三·掌灯后', '赵四', '钱六']) {
    assert.ok(readDetail.includes(token), `只读权限 detail 应含 ${token}`);
  }
  for (const forbidden of [Q_QUOTE, Q_SECRET, sha(Q_MD_TEXT), 'UNSELECTED_R1_SECRET']) {
    assert.equal(readDetail.includes(forbidden), false, `只读权限 detail 不得含 ${forbidden}`);
  }

  // 同意后才 readText：第一次读取时只问过 entry-scene-read 题；brief 提问时正文已经读完。
  assert.ok(reads.length >= 1, '同意后应读取所选这一份 Markdown');
  assert.equal(reads[0].askCount, 1, '第一次 readText 发生时只问过只读权限题');
  assert.deepEqual(reads[0].askIds, ['entry-scene-read']);
  assert.equal(reads[0].target.replaceAll('\\', '/').endsWith('借据摘录.md'), true, '只读作者选定的这一份');
  assert.equal(readsWhenBriefAsked, 1, 'entry-scene-brief 提问时，正文已经读完一次');
  assert.ok(reads.every(item => item.target.replaceAll('\\', '/').endsWith('借据摘录.md')), '所有读取都只针对所选这一份');
  assert.ok(reads.every(item => item.askIds[0] === 'entry-scene-read'), '所有 readText 都发生在读权限题之后');
  assert.equal(reads.some(item => item.target.includes('未选')), false, '不得读取同目录未选文件');
  assert.equal(listings.some(path => path.replaceAll('\\', '/').endsWith('/资料') || path === fx.root), false,
    `不得列举工作区/资料目录搜全库：${listings.join(', ')}`);

  // 读完才问 entry-scene-brief：detail 含来源/修订/逐条内容与计数。
  const briefQuestion = singleQuestion(fx.host.asks[1]);
  assert.equal(briefQuestion.id, 'entry-scene-brief');
  assert.deepEqual(labelsOf(briefQuestion), [BRIEF_CONFIRM, CANCEL], '提案确认/取消文案应稳定');
  const briefDetail = `${briefQuestion.question}\n${briefQuestion.detail ?? ''}`;
  for (const token of [Q_MD_PATH, sha(Q_MD_TEXT), '作者口述·借据旧账', '腊月廿三之前·旧账',
    '腊月廿三·掌灯后', '赵四', '钱六', Q_QUOTE, '引文已在所选 Markdown 逐字找到', '引文存在≠推断成立',
    '已定 1', '主笔提议', '未知']) {
    assert.ok(briefDetail.includes(token), `brief detail 应含 ${token}`);
  }
  for (const forbidden of [Q_SECRET, '后山的石匣', 'UNSELECTED_R1_SECRET']) {
    assert.equal(briefDetail.includes(forbidden), false, `brief detail 不得含未列入 brief 的 ${forbidden}`);
  }
  assert.equal(fx.calls.length, 0, 'propose 全程不得派发演员');
  assert.equal(fx.bookRows(), 0);
  assert.deepEqual(await fx.files(), {
    [Q_MD_PATH]: Q_MD_TEXT,
    '资料/未选.md': 'UNSELECTED_R1_SECRET：不得读取。\n',
  }, 'propose 不得写盘');
});

test('R1-2① 拒答只读：readText 从未发生、不问 brief、0 派发、无旧授权可复活', async t => {
  const fx = await makeBook(t);
  await mkdir(join(fx.root, '资料'), { recursive: true });
  await writeFile(join(fx.root, Q_MD_PATH), Q_MD_TEXT, 'utf8');
  const fsService = fx.host.services.get('fs');
  const originalReadText = fsService.readText.bind(fsService);
  const reads = [];
  fsService.readText = async (target, signal) => {
    reads.push(target.targetKey);
    return originalReadText(target, signal);
  };
  fx.installActors(() => { throw new Error('拒答后不得派发演员'); });

  fx.queueReadCancel();
  const result = await fx.entry('propose', qBrief('truth'));
  assertEntryFailure(result, { code: 'entry_scene_declined' });
  assert.equal(reads.length, 0, '未同意只读前 readText 一次都不能发生');
  assert.equal(fx.host.asks.length, 1, '只问过只读许可，不再问 brief');
  const q = singleQuestion(fx.host.asks[0]);
  assert.equal(q.id, 'entry-scene-read');
  assert.deepEqual(labelsOf(q), [READ_CONFIRM, CANCEL]);
  assert.equal(fx.calls.length, 0);
  assert.equal(fx.prompts.length, 0);
  assert.equal(fx.bookRows(), 0);
  assert.deepEqual(await fx.files(), { [Q_MD_PATH]: Q_MD_TEXT }, '拒答不写盘、不改资料');

  assertEntryFailure(await fx.entry('rehearse'), { code: 'entry_scene_stale' });
  assert.equal(fx.host.asks.length, 1, '没有 brief 状态，rehearse 不应再问');
  assert.equal(fx.calls.length, 0);
  assert.equal(reads.length, 0, 'rehearse 也不得补读正文');
});

test('R1-2② Q1/Q2 同引文而 role 相反：两次 brief detail 必须不同且可见 text/quote/role 中英文', async t => {
  const fx = await makeBook(t);
  await mkdir(join(fx.root, '资料'), { recursive: true });
  await writeFile(join(fx.root, Q_MD_PATH), Q_MD_TEXT, 'utf8');
  fx.installActors(() => ({ outcome: 'silent', text: '' }));

  // Q1：赵四 debtor；text 与引文一致，同为“赵四欠钱六五两。”。
  fx.queueReadConfirm();
  fx.queueConfirm('entry-scene-brief');
  const q1 = await fx.entry('propose', qBrief('truth'));
  assert.equal(q1.ok, true, JSON.stringify(q1));
  fx.queueConfirm('entry-scene-actors');
  const reh1 = await fx.entry('rehearse');
  assert.equal(reh1.ok, true, JSON.stringify(reh1));
  const zhao1 = fx.callsOf('赵四')[0];
  const ob1 = zhao1.packet.entryLife.obligations.find(item => item.debtKind === 'debt');
  assert.equal(ob1.role, 'debtor');
  assert.equal(ob1.counterparty, '钱六');
  assert.equal(ob1.text, Q_QUOTE);
  assert.equal(zhao1.prompt.includes('"role": "debtor"'), true, 'Q1 实际投递 role=debtor');
  assert.equal(zhao1.prompt.includes('"text": "赵四欠钱六五两。"'), true);

  // Q2：同一逐字引文、同一 counterparty；text 反写且 role=creditor。
  fx.queueReadConfirm();
  fx.queueConfirm('entry-scene-brief');
  const q2 = await fx.entry('propose', qBrief('reversed'));
  assert.equal(q2.ok, true, JSON.stringify(q2));
  fx.queueConfirm('entry-scene-actors');
  const reh2 = await fx.entry('rehearse');
  assert.equal(reh2.ok, true, JSON.stringify(reh2));
  assert.equal(fx.calls.length, 4, '借据组两人：两拍共 4 次调用（Q1 两人 + Q2 两人）');
  const zhao2 = fx.callsOf('赵四')[1];
  const ob2 = zhao2.packet.entryLife.obligations.find(item => item.debtKind === 'debt');
  assert.equal(ob2.role, 'creditor');
  assert.equal(ob2.counterparty, '钱六');
  assert.equal(ob2.text, Q_REVERSED_TEXT);
  assert.equal(zhao2.prompt.includes('"role": "creditor"'), true, 'Q2 实际投递 role=creditor');
  assert.equal(zhao2.prompt.includes('"text": "钱六欠赵四五两。"'), true);

  assert.deepEqual(fx.asksIds(), [
    'entry-scene-read', 'entry-scene-brief', 'entry-scene-actors',
    'entry-scene-read', 'entry-scene-brief', 'entry-scene-actors',
  ], '两次确认都应各问 read 与 brief，之后才问 actors');
  const briefQs = fx.host.asks.map(request => singleQuestion(request)).filter(q => q.id === 'entry-scene-brief');
  assert.equal(briefQs.length, 2);
  const [b1, b2] = briefQs;
  const d1 = b1.detail ?? '';
  const d2 = b2.detail ?? '';
  assert.notEqual(d1, d2, 'Q1/Q2 的 brief detail 不得逐字相同');
  assert.deepEqual(labelsOf(b1), [BRIEF_CONFIRM, CANCEL]);
  assert.deepEqual(labelsOf(b2), [BRIEF_CONFIRM, CANCEL]);

  // Q1 可辨：实际 text 原文、逐字 quote、role=debtor（欠款人）与方向字段都在 detail 里。
  assert.ok(d1.includes(`文本：${Q_QUOTE}`), 'Q1 detail 应显示实际 text 原文');
  assert.ok(d1.includes(`引文：「${Q_QUOTE}」`), 'Q1 detail 应显示 quote 原文');
  assert.ok(d1.includes('role=debtor') && d1.includes('欠款人'), 'Q1 detail 应显示 role 中英文 debtor/欠款人');
  assert.ok(d1.includes('debtor（欠款人 debtor）'), 'Q1 detail 应显示完整 role 标签');
  assert.equal(d1.includes('creditor'), false, 'Q1 detail 不得显示相反的 creditor');
  assert.equal(d1.includes(Q_REVERSED_TEXT), false, 'Q1 detail 不得出现 Q2 反写的 text');
  assert.ok(d1.includes('debtKind=debt（欠付）') && d1.includes('counterparty=钱六') && d1.includes('status=open（未结）'),
    'Q1 detail 应显示 debtKind、counterparty、status');
  assert.ok(d1.includes('basis：已定（fixed）'), 'Q1 detail 应显示 basis 中文+英文');

  // Q2 可辨：写反的 text、同一逐字 quote、role=creditor（债权人）都在 detail 里。
  assert.ok(d2.includes(`文本：${Q_REVERSED_TEXT}`), 'Q2 detail 应显示被反写的 text 原文');
  assert.ok(d2.includes(`引文：「${Q_QUOTE}」`), 'Q2 detail 仍显示同一逐字引文');
  assert.ok(d2.includes('role=creditor') && d2.includes('债权人'), 'Q2 detail 应显示 role 中英文 creditor/债权人');
  assert.ok(d2.includes('creditor（债权人 creditor）'), 'Q2 detail 应显示完整 role 标签');
  assert.equal(d2.includes('debtor（'), false, 'Q2 detail 不得把 role 显示为 debtor');
  assert.ok(d2.includes('debtKind=debt（欠付）') && d2.includes('counterparty=钱六') && d2.includes('status=open（未结）'));

  // 两处都提醒：引文存在≠推断成立。
  for (const detail of [d1, d2]) {
    assert.ok(detail.includes('引文存在≠推断成立'), 'detail 必须提醒引文存在不等于推断成立');
    assert.ok(detail.includes('引文已在所选 Markdown 逐字找到'), '应说明引文已逐字找到');
    assert.equal(detail.includes(Q_SECRET), false, 'detail 不得 dump 未列入 brief 的秘密句');
  }
});

test('R1-2③ Q3/Q4 口头提案 开店/收店：两次 brief detail 不同且可见各自文本', async t => {
  const fx = await makeBook(t);
  fx.installActors(() => ({ outcome: 'silent', text: '' }));
  fx.queueConfirm('entry-scene-brief');
  const q3 = await fx.entry('propose', oralShopBrief('open'));
  assert.equal(q3.ok, true, JSON.stringify(q3));
  fx.queueConfirm('entry-scene-brief');
  const q4 = await fx.entry('propose', oralShopBrief('close'));
  assert.equal(q4.ok, true, JSON.stringify(q4));
  assert.equal(fx.host.asks.length, 2, '口头提案一问 brief 即够');
  assert.deepEqual(fx.asksIds(), ['entry-scene-brief', 'entry-scene-brief']);
  const [b3, b4] = fx.host.asks.map(request => singleQuestion(request));
  assert.equal(b3.id, 'entry-scene-brief');
  assert.equal(b4.id, 'entry-scene-brief');
  const d3 = b3.detail ?? '';
  const d4 = b4.detail ?? '';
  assert.notEqual(d3, d4, 'Q3/Q4 的 brief detail 不得逐字相同');
  for (const detail of [d3, d4]) {
    assert.ok(detail.includes('口头'), 'detail 应标明口头提案');
    assert.ok(detail.includes('不是既有史实'), 'detail 应说明不是既有史实');
    assert.ok(detail.includes('仅限本场'), 'detail 应说明仅限本场');
    assert.ok(detail.includes('主笔提议') && detail.includes('proposal'), 'detail 应显示 proposal 中英文');
    assert.ok(detail.includes('未在 Markdown 原文中核实'), 'detail 应说明未核实');
  }
  assert.ok(d3.includes('文本：汤阿六准备开店。'), 'Q3 detail 应显示 开店 文本');
  assert.ok(d3.includes('汤阿六准备开店。'));
  assert.equal(d3.includes('准备收店'), false, 'Q3 detail 不得出现 收店');
  assert.ok(d4.includes('文本：汤阿六准备收店。'), 'Q4 detail 应显示 收店 文本');
  assert.ok(d4.includes('汤阿六准备收店。'));
  assert.equal(d4.includes('准备开店'), false, 'Q4 detail 不得出现 开店');

  // 实际投递与最后一次确认一致：确认 Q4 后 rehearse，汤阿六 的包是收店。
  fx.queueConfirm('entry-scene-actors');
  const reh = await fx.entry('rehearse');
  assert.equal(reh.ok, true, JSON.stringify(reh));
  assert.equal(fx.calls.length, 2, '口头店组两人：第一拍 2 次调用');
  const tang = fx.callsOf('汤阿六')[0];
  assert.deepEqual(tang.packet.entryLife.doing, [
    { text: '汤阿六准备收店。', basis: 'proposal' },
  ]);
  assert.equal(tang.packet.situation.doing, '汤阿六准备收店。', 'proposal doing 仍在此刻 doing（不是 unknown）');
  assert.equal(tang.prompt.includes('汤阿六准备收店。'), true);
  assert.equal(tang.prompt.includes('汤阿六准备开店。'), false);
  assert.equal(fx.callsOf('孙婶')[0].prompt.includes('汤阿六准备收店。'), false, '他人 doing 不串包');
});

test('R1-2④⑤ 引文存在≠推断成立；detail 只列 brief 条目，不 dump 未列入原文的秘密句', async t => {
  const fx = await makeBook(t);
  await mkdir(join(fx.root, '资料'), { recursive: true });
  await writeFile(join(fx.root, Q_MD_PATH), Q_MD_TEXT, 'utf8');
  fx.installActors(() => ({ outcome: 'silent', text: '' }));
  fx.queueReadConfirm();
  fx.queueConfirm('entry-scene-brief');
  const proposed = await fx.entry('propose', qBrief('truth'));
  assert.equal(proposed.ok, true, JSON.stringify(proposed));
  const [readQuestion, briefQuestion] = fx.host.asks.map(request => singleQuestion(request));
  assert.equal(readQuestion.id, 'entry-scene-read');
  assert.equal(briefQuestion.id, 'entry-scene-brief');
  const readDetail = readQuestion.detail ?? '';
  const briefDetail = briefQuestion.detail ?? '';
  for (const [name, detail] of [['read', readDetail], ['brief', briefDetail]]) {
    assert.equal(detail.includes(Q_SECRET), false, `${name} detail 不得 dump 未列入 brief 的原文秘密句`);
    assert.equal(detail.includes('后山的石匣'), false, `${name} detail 不得含秘密句片段`);
  }
  assert.equal(readDetail.includes(Q_QUOTE), false, '读权限 detail 不得含引文');
  assert.equal(readDetail.includes(sha(Q_MD_TEXT)), false, '读权限 detail 不得含 revision');
  assert.ok(briefDetail.includes('引文存在≠推断成立'), 'brief detail 必须明确“引文存在≠推断成立”');
  assert.ok(briefDetail.includes('只证明引字在原文出现'), '应说明引文只证明字在原文出现');
  assert.ok(briefDetail.includes('不证明据此概括、关系方向或结论成立'), '应说明不证明概括/关系/结论');
  assert.ok(briefDetail.includes('若你发现文本、关系方向或结论与原文不符，请取消'), '应指导作者取消并让主笔改正');

  // 实际派发的完整 prompt 也不得含未列入 brief 的秘密句。
  fx.queueConfirm('entry-scene-actors');
  const reh = await fx.entry('rehearse');
  assert.equal(reh.ok, true, JSON.stringify(reh));
  assert.equal(fx.calls.length, 2);
  for (const call of fx.calls) {
    assert.equal(call.prompt.includes(Q_SECRET), false, `${call.actor} 的 prompt 不得含未列入 brief 的秘密句`);
    assert.equal(call.prompt.includes('后山的石匣'), false);
  }
});

/* -------------------------------------------------------------------------- */
/* R1-3：明确场面变化 changes 在第二拍按人成立                                 */
/* -------------------------------------------------------------------------- */

test('R1-3 M1 三人两拍：changes 后第二拍三份 packet/prompt 各自承接（位置/此刻/当初/在场/注意/可听）', async t => {
  const { fx, first, rowA } = await m1FirstBeat(t);
  assert.equal(rowA.outcome, 'act');
  assert.equal(rowA.text, M1.action);

  // 第一拍（变化前）：全都在内柜、当初 doing 都在，没有变化后的新字段。
  const firstZheng = fx.callsOf('郑三')[0];
  const firstHe = fx.callsOf('阿荷')[0];
  const firstMan = fx.callsOf('小满')[0];
  assert.equal(firstZheng.packet.situation.location, '内柜');
  assert.equal(firstZheng.packet.situation.doing, M1.oldDoing);
  assert.deepEqual(firstZheng.packet.situation.present, ['阿荷', '小满']);
  assert.deepEqual(firstHe.packet.situation.present, ['郑三', '小满']);
  assert.deepEqual(firstMan.packet.situation.present, ['郑三', '阿荷']);
  for (const call of [firstZheng, firstHe, firstMan]) {
    assert.equal(Object.hasOwn(call.packet.situation, 'noticedChanges'), false);
    assert.equal(Object.hasOwn(call.packet.situation, 'audible'), false);
  }

  const respondArgs = {
    selected: [rowA.ref],
    deliveries: [{ ref: rowA.ref, to: '阿荷', channel: 'saw', fragment: M1.action, recognized: true }],
    changes: [{
      ref: rowA.ref, actor: '郑三', location: '门外', doing: M1.newDoing, noticedBy: ['阿荷'],
      reach: [
        { from: '郑三', to: '阿荷', sight: false, hearing: 'partial' },
        { from: '郑三', to: '小满', sight: false, hearing: 'none' },
        { from: '阿荷', to: '郑三', sight: false, hearing: 'clear' },
        { from: '小满', to: '郑三', sight: false, hearing: 'none' },
      ],
    }],
  };
  const second = await fx.entry('respond', respondArgs);
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.equal(second.dispatched, 6);
  assert.equal(fx.calls.length, 6, '第二拍仍按 3 人各一次，共 6 次');
  assert.equal(second.retainable.includes(rowA.ref), true);
  assertRowsPublic(second.rows);

  const zheng = fx.callsOf('郑三')[1];
  const he = fx.callsOf('阿荷')[1];
  const man = fx.callsOf('小满')[1];

  // 甲（郑三）：位置、此刻 doing 变了；当初 doing 仍在 entryLife；ownOutward 有动作。
  assert.equal(zheng.packet.situation.location, '门外');
  assert.equal(zheng.packet.situation.doing, M1.newDoing, 'situation.doing 应为变化后的新 doing');
  assert.equal(zheng.packet.situation.doing.includes('账册'), false, 'situation.doing 不得再含旧账册事');
  assert.deepEqual(zheng.packet.entryLife.doing, [{ text: M1.oldDoing, basis: 'fixed' }],
    'entryLife.doing 仍保留入场当初正在做的事');
  assert.deepEqual(zheng.packet.ownOutward.items, [{ kind: 'did', text: M1.action }], 'ownOutward 有自己做的动作');
  assert.deepEqual(zheng.packet.situation.present, [], '门外重算所见：内柜的两人都看不见');
  assert.deepEqual(zheng.packet.situation.noticedChanges, [{ actor: '郑三', from: '内柜', to: '门外' }],
    '甲自己知道这次变化');
  assert.deepEqual(zheng.packet.situation.audible, ['阿荷'], '变化后 reach：甲只听得见乙（丙→甲 none）');
  assert.ok(zheng.prompt.includes('门外') && zheng.prompt.includes(M1.newDoing) && zheng.prompt.includes(M1.action),
    '甲的第二拍完整 prompt 应含新位置、新 doing 与 ownOutward 动作');

  // 乙（阿荷）：亲见，present 不再列甲，saw/perceived 仍在；注意到变化，门外的 partial 可听。
  assert.equal(he.packet.situation.location, '内柜');
  assert.equal(he.packet.situation.doing, M1.witnessDoing);
  assert.deepEqual(he.packet.situation.present, ['小满'], '乙的 present 不再列甲');
  assert.deepEqual(he.packet.perceived, [{ channel: 'saw', fragment: M1.action, recognizedFrom: '郑三' }],
    '乙的 saw/perceived 保留且认源');
  assert.deepEqual(he.packet.situation.noticedChanges, [{ actor: '郑三', from: '内柜', to: '门外' }],
    '乙真正注意到，看到变化记录');
  assert.deepEqual(he.packet.situation.audible, ['郑三', '小满'],
    '变化后 reach：乙能听见门外的甲（partial）也能听见丙');
  assert.equal(he.packet.ownOutward, undefined);
  assert.ok(he.prompt.includes(M1.action) && he.prompt.includes('门外'));

  // 丙（小满）：没收到 saw、无 perceived；present 保持原值不被补全；无变化记录；门外的甲听不见。
  assert.equal(man.packet.situation.location, '内柜');
  assert.equal(man.packet.situation.doing, M1.otherDoing);
  assert.deepEqual(man.packet.situation.present, ['郑三', '阿荷'], '丙的 present 保持原值（未注意者不更新、不补全）');
  assert.deepEqual(man.packet.perceived, [], '丙没有收到任何转送');
  assert.equal(Object.hasOwn(man.packet.situation, 'noticedChanges'), false, '未注意者不得出现 noticedChanges');
  assert.deepEqual(man.packet.situation.audible, ['阿荷'], '变化后 reach：丙听不见门外甲（none），只听见乙');
  assert.equal(man.packet.ownOutward, undefined);
  for (const token of [M1.action, M1.newDoing, '出去', '关门', '门外']) {
    assert.equal(man.prompt.includes(token), false, `丙的完整 prompt 不得含离开信息：${token}`);
  }
  assert.equal(man.prompt.includes('郑三'), true, '丙仍按原 present 看到郑三（但不是被变化补全）');
  assert.equal(JSON.stringify(man.packet.situation).includes('noticedChanges'), false);
});

test('R1-3 位置变且省略 doing：无 situation.doing；未声明 reach 不自动失聪', async t => {
  const { fx, rowA } = await m1FirstBeat(t);
  const second = await fx.entry('respond', {
    selected: [rowA.ref],
    deliveries: [{ ref: rowA.ref, to: '阿荷', channel: 'saw', fragment: M1.action, recognized: true }],
    changes: [{ ref: rowA.ref, actor: '郑三', location: '门外', noticedBy: ['阿荷'] }],
  });
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.equal(fx.calls.length, 6);
  const zheng = fx.callsOf('郑三')[1];
  const he = fx.callsOf('阿荷')[1];
  const man = fx.callsOf('小满')[1];

  assert.equal(zheng.packet.situation.location, '门外');
  assert.equal(Object.hasOwn(zheng.packet.situation, 'doing'), false, '位置改变且省略 doing → 无当前 doing 字段');
  assert.equal(zheng.packet.situation.doing, undefined);
  assert.deepEqual(zheng.packet.entryLife.doing, [{ text: M1.oldDoing, basis: 'fixed' }],
    'entryLife.doing 仍保留当初');
  assert.deepEqual(zheng.packet.situation.present, []);
  assert.deepEqual(zheng.packet.situation.audible, ['阿荷', '小满'],
    '未声明 reach 则沿用 propose 时的原 reach，不自动失聪');
  assert.deepEqual(he.packet.situation.present, ['小满']);
  assert.deepEqual(he.packet.situation.audible, ['郑三', '小满'], '未声明 reach：乙仍听得见门外的郑三');
  assert.ok(he.packet.situation.audible.includes('郑三'));
  assert.equal(he.packet.situation.doing, M1.witnessDoing, '未变者 doing 照旧');
  assert.deepEqual(he.packet.situation.noticedChanges, [{ actor: '郑三', from: '内柜', to: '门外' }]);
  assert.deepEqual(man.packet.situation.present, ['郑三', '阿荷'], '丙仍未被补全');
  assert.equal(Object.hasOwn(man.packet.situation, 'noticedChanges'), false);
  assert.deepEqual(man.packet.situation.audible, ['郑三', '阿荷'], '未声明 reach：丙照旧听得见两人');
  for (const token of [M1.action, M1.newDoing, '出去', '关门', '门外']) {
    assert.equal(man.prompt.includes(token), false, `丙的 prompt 不得含离开信息：${token}`);
  }
});

test('R1-3 无 changes 旧行为不回归：位置/doing/present 照旧，无 noticedChanges/audible，recognized:false 不认源', async t => {
  const { fx, rowA } = await m1FirstBeat(t);
  const second = await fx.entry('respond', {
    selected: [rowA.ref],
    deliveries: [{ ref: rowA.ref, to: '阿荷', channel: 'saw', fragment: M1.action }],
  });
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.equal(fx.calls.length, 6);
  const zheng = fx.callsOf('郑三')[1];
  const he = fx.callsOf('阿荷')[1];
  const man = fx.callsOf('小满')[1];

  assert.equal(zheng.packet.situation.location, '内柜', '未声明 changes 不得因动作文本猜出“门外”');
  assert.equal(zheng.packet.situation.doing, M1.oldDoing);
  assert.deepEqual(zheng.packet.situation.present, ['阿荷', '小满']);
  assert.deepEqual(he.packet.situation.present, ['郑三', '小满'], '未声明变化：乙的 present 仍列甲');
  assert.deepEqual(man.packet.situation.present, ['郑三', '阿荷']);
  for (const call of [zheng, he, man]) {
    assert.equal(Object.hasOwn(call.packet.situation, 'noticedChanges'), false);
    assert.equal(Object.hasOwn(call.packet.situation, 'audible'), false);
  }
  assert.deepEqual(he.packet.perceived, [{ channel: 'saw', fragment: M1.action }]);
  assert.equal(Object.hasOwn(he.packet.perceived[0], 'recognizedFrom'), false,
    'recognized:false/未给时不得出现 recognizedFrom');
  assert.deepEqual(zheng.packet.ownOutward.items, [{ kind: 'did', text: M1.action }]);
  assert.equal(he.prompt.includes(M1.action), true);
  assert.equal(man.prompt.includes(M1.action), false);
  assert.equal(man.prompt.includes('门外'), false);
});

test('R1-3 仅 propose 不能借 changes 当已发生；非法 changes 不派第二拍、不能重抽', async t => {
  // 1) 只 propose 的候选不能声明“已经成立”的场面变化：不派第二拍，本场不能重抽。
  {
    const { fx, rowA } = await m1FirstBeat(t, m1ProposeHandler);
    assert.equal(rowA.outcome, 'propose');
    const attempt = await fx.entry('respond', {
      selected: [rowA.ref],
      deliveries: [],
      changes: [{ ref: rowA.ref, actor: '郑三', location: '门外', noticedBy: [] }],
    });
    assertEntryFailure(attempt, { codes: ['entry_scene_invalid', 'entry_scene_conflict', 'entry_scene_stale'] });
    assert.equal(fx.calls.length, 3, 'propose 候选不能借 changes 变得已发生：不得派第二拍');
    assert.equal(attempt.rows, undefined);
    assertEntryFailure(await fx.entry('respond', { selected: [rowA.ref], deliveries: [] }),
      { codes: ['entry_scene_conflict', 'entry_scene_stale', 'entry_scene_declined'] });
    assert.equal(fx.calls.length, 3, '非法 changes 已消耗本场 respond，不得重抽');
  }

  // 2) 仅 propose、无 changes：旧行为照旧，propose 文本不得进 ownOutward 或任何第二拍 prompt。
  {
    const { fx, rowA } = await m1FirstBeat(t, m1ProposeHandler);
    const second = await fx.entry('respond', { selected: [rowA.ref], deliveries: [] });
    assert.equal(second.ok, true, JSON.stringify(second));
    assert.equal(fx.calls.length, 6);
    const zheng = fx.callsOf('郑三')[1];
    const man = fx.callsOf('小满')[1];
    assert.equal(zheng.packet.situation.location, '内柜', '只 propose 不当成“已经出门”');
    assert.equal(zheng.packet.situation.doing, M1.oldDoing);
    assert.equal(zheng.packet.ownOutward, undefined, 'propose 不进 ownOutward');
    for (const call of fx.calls.filter(item => item.n > 3)) {
      assert.equal(call.prompt.includes(M1.action), false, 'propose 文本不得作为已发生外显进入第二拍');
    }
    assert.equal(man.packet.situation.present.includes('郑三'), true);
  }

  // 3) noticedBy 必须是同次 deliveries 里对该 ref 有 saw 的接收者（小满没收到 saw，不能算注意到）。
  {
    const { fx, rowA } = await m1FirstBeat(t);
    const attempt = await fx.entry('respond', {
      selected: [rowA.ref],
      deliveries: [{ ref: rowA.ref, to: '阿荷', channel: 'saw', fragment: M1.action, recognized: true }],
      changes: [{ ref: rowA.ref, actor: '郑三', location: '门外', noticedBy: ['小满'] }],
    });
    assertEntryFailure(attempt, { codes: ['entry_scene_invalid', 'entry_scene_conflict', 'entry_scene_stale'] });
    assert.equal(fx.calls.length, 3, 'noticedBy 不是 saw 接收者：不得派第二拍');
    assertEntryFailure(await fx.entry('respond', { selected: [rowA.ref], deliveries: [] }),
      { codes: ['entry_scene_conflict', 'entry_scene_stale', 'entry_scene_declined'] });
    assert.equal(fx.calls.length, 3);
  }

  // 4) change 只能引用本次 selected 的候选；actor 必须与候选一致。
  {
    const { fx, rowA } = await m1FirstBeat(t);
    const unselected = await fx.entry('respond', {
      selected: [],
      deliveries: [],
      changes: [{ ref: rowA.ref, actor: '郑三', location: '门外' }],
    });
    assertEntryFailure(unselected, { codes: ['entry_scene_invalid', 'entry_scene_conflict', 'entry_scene_stale'] });
    assert.equal(fx.calls.length, 3, '未选候选不能作为 change.ref');
  }
  {
    const { fx, rowA } = await m1FirstBeat(t);
    const wrongActor = await fx.entry('respond', {
      selected: [rowA.ref],
      deliveries: [],
      changes: [{ ref: rowA.ref, actor: '阿荷', location: '门外' }],
    });
    assertEntryFailure(wrongActor, { codes: ['entry_scene_invalid', 'entry_scene_conflict', 'entry_scene_stale'] });
    assert.equal(fx.calls.length, 3, 'change.actor 必须等于候选 actor');
  }
});

/* -------------------------------------------------------------------------- */
/* R1-4：未知不等于知晓答案 / reserved 冲突 / 未知 doing                      */
/* -------------------------------------------------------------------------- */

test('R1-4 K1 反例：reserved 与本人 unknown 相同/包含 → 提案被拒、0 提问 0 派发、无 prompt 泄底', async t => {
  const fx = await makeBook(t);
  fx.installActors(() => { throw new Error('保留事项冲突的提案不得派演员'); });
  const before = await fx.files();

  // 完全相同：reserved 文本原样出现在本人 unknown 条目 → 冲突，读/问之前就被拒。
  const exact = await fx.entry('propose', kBrief({ leak: true }));
  assertEntryFailure(exact, { code: 'entry_scene_conflict', forbidden: [K_SECRET] });
  assert.equal(exact.message.includes(K_SECRET), false, '失败 message 不得回显保留答案原文');
  assert.equal(fx.host.asks.length, 0, '冲突校验在读/问之前：0 提问');
  assert.equal(fx.calls.length, 0);
  assert.equal(fx.prompts.length, 0, '没有 prompt，谜底无从泄出');
  assert.equal(fx.bookRows(), 0);
  assert.deepEqual(await fx.files(), before, '冲突提案不得写盘');
  assertEntryFailure(await fx.entry('rehearse'), { code: 'entry_scene_stale' });
  assert.equal(fx.calls.length, 0);

  // 包含关系（较短一方 ≥4 字）：reserved 的“当票藏在夹墙里”被 unknown 完整包含 → 冲突。
  const contained = await fx.entry('propose', kBrief({ leak: true, reserved: ['当票藏在夹墙里'] }));
  assertEntryFailure(contained, { code: 'entry_scene_conflict', forbidden: ['当票藏在夹墙里'] });
  assert.equal(fx.host.asks.length, 0, '包含冲突同样在问之前被拒');
  assert.equal(fx.calls.length, 0);

  // 别人 life 里的 unknown 命中 reserved 也属冲突（不是只看“本人”）。
  const otherPerson = await fx.entry('propose', kBrief({ reserved: ['新换的砖是谁砌的？'] }));
  assertEntryFailure(otherPerson, { code: 'entry_scene_conflict', forbidden: ['新换的砖是谁砌的？'] });
  assert.equal(fx.host.asks.length, 0);
  assert.equal(fx.calls.length, 0);

  // 对照：保留事项与任何 unknown 不重叠时，同一份材料可以通过校验进入作者确认。
  fx.queueConfirm('entry-scene-brief');
  const accepted = await fx.entry('propose', kBrief());
  assert.equal(accepted.ok, true, JSON.stringify(accepted));
  assert.equal(fx.host.asks.length, 1);
  assert.equal(fx.calls.length, 0, 'propose 仍不得派发');
});

test('R1-4 正例：未决问题/正当听闻只给本人且 attributes 不丢；unknown doing 不进 situation.doing 但留在 entryLife.doing', async t => {
  const fx = await makeBook(t);
  fx.installActors(() => ({ outcome: 'silent', text: '' }));
  fx.queueConfirm('entry-scene-brief');
  const proposed = await fx.entry('propose', kBrief());
  assert.equal(proposed.ok, true, JSON.stringify(proposed));
  assert.equal(fx.host.asks.length, 1);

  // brief detail 逐条列出 unknown 文本，并说明“未决问题或疑惑，不是答案”。
  const briefQuestion = singleQuestion(fx.host.asks[0]);
  const briefDetail = briefQuestion.detail ?? '';
  assert.ok(briefDetail.includes('父亲走前有没有留下话？'), 'author 确认 detail 应逐条显示未知问题文本');
  assert.ok(briefDetail.includes('未决问题或疑惑'), 'detail 应说明 unknown 是未决问题或疑惑');
  assert.ok(briefDetail.includes('不是答案'), 'detail 应说明 unknown 不是答案');
  assert.ok(briefDetail.includes('作者保留事项（reserved）：') && briefDetail.includes(K_SECRET),
    'author 确认 detail 应把 reserved 原文列给作者核对（只给作者，不给演员）');

  fx.queueConfirm('entry-scene-actors');
  const reh = await fx.entry('rehearse');
  assert.equal(reh.ok, true, JSON.stringify(reh));
  assert.equal(fx.calls.length, 2);
  assert.equal(fx.bookRows(), 0);
  const shi = fx.callsOf('石生')[0];
  const he = fx.callsOf('阿禾')[0];

  // 未决问题原样只给本人。
  assert.deepEqual(shi.packet.entryLife.unknowns, ['父亲走前有没有留下话？'],
    '演员包 unknowns 原样只列本人未决问题文本');
  assert.deepEqual(he.packet.entryLife.unknowns, ['新换的砖是谁砌的？']);
  assert.equal(JSON.stringify(he.packet).includes('父亲走前有没有留下话？'), false, '其他人的 unknown 不在阿禾包里');
  assert.equal(JSON.stringify(shi.packet).includes('新换的砖是谁砌的？'), false, '其他人的 unknown 不在石生包里');
  assert.equal(JSON.stringify(shi.packet).includes(K_SECRET), false, 'reserved 答案不在任何演员包');
  assert.equal(JSON.stringify(he.packet).includes(K_SECRET), false);

  // 正当听闻 / 家里话原样保留：七项 attributes 一个不丢，只给本人。
  assert.deepEqual(shi.packet.entryLife.sayings, [
    { text: '听跑船的讲，北港夜里不点灯。', basis: 'rumor', heard: 'whole', origin: 'in-world', sourceKnown: false, meaningKnown: false, belief: 'unknown' },
    { text: '只听邻人说了半句“柳下有人等”', basis: 'rumor', heard: 'half', origin: 'in-world', sourceKnown: false, meaningKnown: false, belief: 'unknown' },
    { text: '前朝有位相公在渡口系过舟的掌故。', basis: 'rumor', heard: 'whole', origin: 'real-world', sourceKnown: false, meaningKnown: false, belief: 'rejects' },
    { text: '石生他娘生前总说，染缸边上不许晾衣裳。', basis: 'fixed', heard: 'whole', origin: 'in-world', sourceKnown: true, meaningKnown: true, belief: 'believes' },
  ], 'sayings 的 heard/origin/sourceKnown/meaningKnown/belief 须原样保留');
  assert.deepEqual(he.packet.entryLife.sayings, [
    { text: '阿禾听人说，染坊后墙的砖是新换的。', basis: 'rumor', heard: 'whole', origin: 'in-world', sourceKnown: false, meaningKnown: false, belief: 'doubts' },
  ]);
  assert.equal(JSON.stringify(he.packet).includes('听跑船的讲'), false, '石生的传闻不进阿禾包');
  assert.equal(JSON.stringify(shi.packet).includes('染坊后墙的砖是新换的'), false, '阿禾的传闻不进石生包');

  // basis=unknown 的 doing 不进 situation.doing，但完整留在 entryLife.doing（带 basis）。
  assert.equal(shi.packet.situation.doing, '石生正在灶间烧水。');
  assert.equal(shi.packet.situation.doing.includes('后院找钥匙'), false, '未知 doing 不得冒充当前正在做');
  assert.deepEqual(shi.packet.entryLife.doing, [
    { text: '石生正在灶间烧水。', basis: 'fixed' },
    { text: '石生也许正在后院找钥匙。', basis: 'unknown' },
  ], '未知 doing 仍完整留在 entryLife.doing，并带 basis=unknown');
  assert.equal(he.packet.situation.doing, '阿禾正在院里晾蓝布。');

  // 完整最终 prompt 证据（不是只查字段）：应有的在、不该有的不在。
  assert.ok(shi.prompt.includes('父亲走前有没有留下话？'), '石生 prompt 应含本人未决问题');
  assert.ok(shi.prompt.includes('听跑船的讲，北港夜里不点灯。'), '石生 prompt 应含本人听闻');
  assert.ok(shi.prompt.includes('"heard": "half"'), '半听属性应进 prompt');
  assert.ok(shi.prompt.includes('"origin": "real-world"'), '书外掌故 origin 应进 prompt');
  assert.ok(shi.prompt.includes('"belief": "rejects"'), '信否属性应进 prompt');
  assert.ok(shi.prompt.includes('石生他娘生前总说，染缸边上不许晾衣裳。'), '家里话应进 prompt');
  assert.equal(he.prompt.includes('父亲走前有没有留下话？'), false);
  assert.equal(he.prompt.includes('听跑船的讲'), false);
  assert.equal(he.prompt.includes('石生也许正在后院找钥匙。'), false, '未知 doing 不得串进别人 prompt');
  for (const prompt of fx.prompts) assert.equal(prompt.includes(K_SECRET), false, 'reserved 原答案不得进任何 prompt');
});

/* -------------------------------------------------------------------------- */
/* R1-5：真首章（无前章路径、无假凭据、旧路照常）                              */
/* -------------------------------------------------------------------------- */

function keyNames(value, out = new Set()) {
  if (Array.isArray(value)) {
    for (const item of value) keyNames(item, out);
  } else if (value !== null && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      out.add(key);
      keyNames(item, out);
    }
  }
  return out;
}

/** 普通入口回执/packet 不得携带 selected/chapter/draft/review/card/order 这类首章凭据。 */
function assertNoFakeCredentials(label, ...values) {
  const forbiddenKeys = ['order', 'selected', 'chapter', 'draft', 'review', 'card', 'chapterId', 'draftId', 'reviewId'];
  for (const value of values) {
    const keys = keyNames(value);
    for (const key of forbiddenKeys) {
      assert.equal(keys.has(key), false, `${label} 不得出现假凭据字段：${key}`);
    }
  }
}

test('R1-5 普通入口 propose/rehearse/respond 全程无书位/第零章/假凭据；随后 opening 同版 prepare/review/preview/save 正常', async t => {
  const fx = await makeBook(t);
  fx.installActors(openingFlow);
  const before = await fx.files();
  assert.deepEqual(before, {}, '开局空工作区');
  assert.equal(fx.bookRows(), 0);

  fx.queueConfirm('entry-scene-brief');
  const proposed = await fx.entry('propose', openingBrief());
  assertProposeReceipt(proposed, { brief: openingBrief(), kind: 'oral', mode: 'opening' });
  assert.equal(fx.bookRows(), 0, 'propose 后仍无书位');
  assert.deepEqual(await fx.files(), before, 'propose 不写盘');
  assertNoFakeCredentials('propose 回执', proposed);

  fx.queueConfirm('entry-scene-actors');
  const first = await fx.entry('rehearse');
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(first.dispatched, 3);
  const rowA = first.rows.find(row => row.actor === '陆青禾' && row.state === 'candidate');
  assert.ok(rowA?.ref);
  assert.equal(fx.bookRows(), 0, '首拍后仍无书位');
  assert.deepEqual(await fx.files(), before, '首拍不写盘');
  assertNoFakeCredentials('rehearse 回执', first);
  assertNoFakeCredentials('首拍 packet', ...fx.calls.map(call => call.packet));

  const second = await fx.entry('respond', {
    selected: [rowA.ref],
    deliveries: [{ ref: rowA.ref, to: '顾长顺', channel: 'heard', fragment: OPENING_FLOW.aSpeak, recognized: true }],
  });
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.equal(second.dispatched, 6);
  assert.equal(fx.bookRows(), 0, 'respond 后仍无书位');
  assert.deepEqual(await fx.files(), before, 'respond 不写盘');
  assertNoFakeCredentials('respond 回执', second);
  assertNoFakeCredentials('第二拍 packet', ...fx.calls.slice(3).map(call => call.packet));

  // prompt 是最终送出的完整请求：不得出现 order:0/第000章/假 chapter/draft/review/card/selected 凭据。
  const promptForbidden = ['"order": 0', '"order":0', '第000章', '第零章', 'entry-opening',
    '"chapter"', '"draft"', '"review"', '"card"', '"selected"'];
  for (const prompt of fx.prompts) {
    for (const token of promptForbidden) {
      assert.equal(prompt.includes(token), false, `prompt 不得含假凭据标记：${token}`);
    }
  }
  assert.equal(fx.calls.length, 6);
  assert.equal(fx.domainNames().every(name => name === BOOK), true, '不得新开别的持久化域');
  assert.equal(fx.bookRows(), 0, '两拍试演全程 0 书位');

  // 试演之后，原首章路同版 prepare→review→preview→save 仍正常。
  const text = '# 第一章 雾渡\n\n雾还没有散。\n';
  const prepared = await fx.opening('prepare', { chapterTitle: '雾渡', text });
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  assert.equal(prepared.revision, sha(text));
  const ref = { draftId: prepared.draftId, revision: prepared.revision };
  const reviewed = await fx.opening('review', { ...ref, verdict: 'pass', summary: '读完这一版。', findings: [] });
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  const previewed = await fx.opening('preview', ref);
  assert.equal(previewed.ok, true, JSON.stringify(previewed));
  assert.equal(previewed.revision, sha(text));
  assert.equal(previewed.text, text);
  assert.equal(fx.host.asks.length, 2, 'prepare/review/preview 不额外问作者');
  assert.deepEqual(await fx.files(), before, '预览前不写盘');

  fx.queue('unregistered-write');
  const saved = await fx.opening('save', { ...ref, projectTitle: '雾渡记' });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  assert.equal(fx.host.asks.length, 3, '保存必须单独确认');
  const after = await fx.files();
  assert.equal(after['正文/第001章-雾渡.md'], text, '保存后应写入与预览同版的首章');
  const index = JSON.parse(after['.writing/project.json']);
  assert.equal(index.chapters.length, 1);
  assert.equal(index.chapters[0].order, 1);
  assert.equal(index.chapters[0].revisionId, sha(text));
  assert.equal(Object.keys(after).some(path => path.includes('第000章')), false, '不得造第零章');
  assert.equal(fx.bookRows(), 0, '保存首章不建试读书位');
});

test('R1-5 之后 writing_trial_progress remember/choose/forget 与旧续章路径 smoke 正常', async t => {
  const fx = await makeBook(t);
  fx.installActors(openingFlow);

  // 先走普通入口两拍试演：仍 0 书位。
  fx.queueConfirm('entry-scene-brief');
  assert.equal((await fx.entry('propose', openingBrief())).ok, true);
  fx.queueConfirm('entry-scene-actors');
  const first = await fx.entry('rehearse');
  assert.equal(first.ok, true, JSON.stringify(first));
  const rowA = first.rows.find(row => row.actor === '陆青禾' && row.state === 'candidate');
  assert.ok(rowA?.ref);
  const second = await fx.entry('respond', { selected: [rowA.ref], deliveries: [] });
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.equal(fx.calls.length, 6);
  assert.equal(fx.bookRows(), 0, '试演不吃试读进度');

  // 原首章路：prepare→review→preview→remember。
  const firstText = '# 第一章 雾渡\n\n雾还没有散。\n';
  await rememberOpeningAs(fx, fx.agent, firstText);
  assert.equal(fx.bookRows(), 1, 'remember 建唯一书位');

  // 旧续章路径：start → freeze → read → review → preview → choose。
  const started = await fx.chapter('start');
  assert.equal(started.ok, true, JSON.stringify(started));
  assert.equal(started.order, 1);
  assert.equal(started.nextOrder, 2);
  assert.equal(started.text, firstText);

  const secondText = '# 第二章 灯下\n\n茶肆的灯亮了一夜。\n';
  const frozen = await fx.chapter('freeze', { chapterTitle: '第二章 灯下', text: secondText });
  assert.equal(frozen.ok, true, JSON.stringify(frozen));
  const key = { draftId: frozen.draftId };
  const readBack = await fx.chapter('read', key);
  assert.equal(readBack.ok, true, JSON.stringify(readBack));
  assert.equal(readBack.text, secondText);
  assert.equal((await fx.chapter('review', { ...key, verdict: 'pass', summary: '读完这一版。', findings: [] })).ok, true);
  assert.equal((await fx.chapter('preview', key)).ok, true);
  fx.queue('trial-chapter-pick', (question, labels) => {
    const hits = labels.filter(label => label.includes('第二章 灯下') && !label.includes(CANCEL));
    assert.equal(hits.length, 1, `应能辨认版本：${JSON.stringify(labels)}`);
    return hits[0];
  });
  const chosen = await fx.chapter('choose');
  assert.equal(chosen.ok, true, JSON.stringify(chosen));
  assert.equal(chosen.order, 2);
  assert.equal(fx.bookRows(), 1, 'choose 推进同一书位，不新增');
  const resumed = await fx.progress('resume');
  assert.equal(resumed.ok, true, JSON.stringify(resumed));
  assert.equal(resumed.text, secondText);
  assert.equal(resumed.revision, sha(secondText));
  const nextStarted = await fx.chapter('start');
  assert.equal(nextStarted.ok, true, JSON.stringify(nextStarted));
  assert.equal(nextStarted.order, 2);
  assert.equal(nextStarted.nextOrder, 3);

  // forget：清除书位后读回缺失。
  fx.queue('trial-progress-forget');
  const forgotten = await fx.progress('forget');
  assert.equal(forgotten.ok, true, JSON.stringify(forgotten));
  assert.equal(fx.bookRows(), 0);
  const afterForget = await fx.progress('resume');
  assert.equal(afterForget.ok, false);
  assert.equal(afterForget.code, 'trial_progress_missing');
});
