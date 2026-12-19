/**
 * 051｜writing_entry_scene 普通入口的独立黑盒边界测试（成员 boundary）。
 *
 * 只经过普通 apply（普通写作四开关 + entryScene:true）注册出的真实 writing_entry_scene，
 * 用普通 execute 入口走完 propose / rehearse / respond / discard；不 import 生产内部模块，
 * 不调用内部函数，不依赖 repro 的测试或辅助件。宿主/材料/回包全部在本文件内合成与脱敏，
 * 不联网、不调用真实模型、不写盘到工作区之外（临时目录由既有 support 夹具创建并清理）。
 *
 * 覆盖范围：
 *  A. 全字段（15 顶层键、life 13 字段中性默认组合、空的可选 quote）与稀疏合法路径的
 *     等价；中性默认不得进入作者确认、演员包或事实归桶。
 *  B. 未知顶层键（即使值空）、真实非空错动作顶层数据、错人、错误引文的拒绝边界。
 *  C. 跨类非默认值、部分跨类字段（旧拒绝）、空占位只在准确允许的位置被忽略。
 *  D. 原有拒绝/时序、两拍上限、逐人保留、匿名半句与认源边界不回退。
 *  E. 失败单次不自动重试/派发、不降级独写、不写盘不付费。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ENTRY,
  BRIEF_CONFIRM,
  READ_CONFIRM,
  ACTORS_CONFIRM,
  CANCEL,
  makeStage,
  singleQuestion,
  labelsOf,
} from './support/entry-scene-r2-harness.mjs';

/* -------------------------------------------------------------------------- */
/* 合成夹具（全部非作品材料）                                                  */
/* -------------------------------------------------------------------------- */

const CAST = Object.freeze({ a: '岑青', b: '顾遥', c: '陆迟' });
const AT = '霜降夜·二更';
const PLACE = '旧码头仓房';
const OWNER = '作者口述·旧码头灯下';
const CUTOFF = '二更前·仓房灯下';
const LOCKED = Object.freeze(['主角只能留在旧码头']);
const RESERVED = Object.freeze(['后舱暗格留给下一回再交代']);

const A_ACT = '把灯移到门边。';
const A_SPEAK = '门闩我来看一眼。';
const B_SPEAK = '灯芯别剪得太短，留到天亮再说。';
const B_HALF = '灯芯别剪得太短';
const C_LINE = '陆迟的第一拍话不该被选。';

const MD_PATH = '资料/旧码头灯下.md';
const MD_QUOTE = Object.freeze({
  aHistory: '岑青在旧码头仓房守了六年夜灯。',
  bHistory: '顾遥在仓房门口理着一卷旧绳。',
  aDoing: '岑青把灯芯拨亮了一分。',
  bDoing: '顾遥把旧绳绕在门闩上。',
});
const MD_TEXT = [
  '# 旧码头灯下',
  '',
  MD_QUOTE.aHistory,
  '',
  MD_QUOTE.bHistory,
  '',
  MD_QUOTE.aDoing,
  '',
  MD_QUOTE.bDoing,
  '',
].join('\n');
const MD_TEXT_CHANGED = `${MD_TEXT}后补一句：仓房的门被风吹开了。\n`;

/**
 * 复现单里 68 条事实条目额外填的 10 个跨类字段之中性默认组合（再加大字段 kind/text/basis
 * 与 quote 即构成完整 13 字段）。
 */
const NEUTRAL_PAYLOAD = Object.freeze({
  quote: '',
  heard: 'whole',
  origin: 'unknown',
  sourceKnown: false,
  meaningKnown: false,
  belief: 'unknown',
  debtKind: 'promise',
  role: 'promisor',
  counterparty: '',
  status: 'open',
});

/** 完整 13 字段的事实条目：kind/text/basis + 10 个默认载荷，extra 覆盖。 */
function fullFact(kind, text, basis, extra = {}) {
  return { kind, text, basis, ...NEUTRAL_PAYLOAD, ...extra };
}

/** 普通注册 schema 声明的 15 个顶层键；不适用项按空占位给出。 */
function fullEnvelope(action, fields = {}) {
  return {
    action,
    projectDir: '',
    sourcePath: '',
    owner: '',
    cutoff: '',
    at: '',
    place: '',
    protagonist: '',
    locked: [],
    reserved: [],
    people: [],
    reach: [],
    selected: [],
    deliveries: [],
    changes: [],
    ...fields,
  };
}

function baseLabels() {
  return {
    owner: OWNER,
    cutoff: CUTOFF,
    at: AT,
    place: PLACE,
    protagonist: CAST.a,
    locked: [...LOCKED],
    reserved: [...RESERVED],
  };
}

function briefOf(people, extra = {}) {
  return { ...baseLabels(), people, ...extra };
}

/** 口头最小两人场（稀疏形状）。 */
function oralPeopleSparse() {
  return [
    {
      name: CAST.a,
      life: [
        { kind: 'history', basis: 'proposal', text: '岑青守了六年夜灯。' },
        { kind: 'doing', basis: 'proposal', text: '岑青正把灯芯拨亮。' },
      ],
    },
    {
      name: CAST.b,
      life: [
        { kind: 'history', basis: 'proposal', text: '顾遥在仓房门口理绳。' },
      ],
    },
  ];
}

/** 口头三人场（稀疏形状），用于逐人保留/未选不回传。 */
function oralPeopleThree() {
  return [
    ...oralPeopleSparse(),
    {
      name: CAST.c,
      life: [
        { kind: 'history', basis: 'proposal', text: '陆迟在门外听雨。' },
      ],
    },
  ];
}

/** Markdown 两人场稀疏形状：fixed 带逐字 quote；proposal 不带 quote。 */
function mdPeopleSparse() {
  return [
    {
      name: CAST.a,
      life: [
        { kind: 'history', basis: 'fixed', text: '岑青守了六年夜灯。', quote: MD_QUOTE.aHistory },
        { kind: 'feeling', basis: 'proposal', text: '岑青心里有些发紧。' },
        { kind: 'doing', basis: 'fixed', text: '岑青正把灯芯拨亮。', quote: MD_QUOTE.aDoing },
      ],
    },
    {
      name: CAST.b,
      life: [
        { kind: 'history', basis: 'fixed', text: '顾遥在仓房门口理绳。', quote: MD_QUOTE.bHistory },
        { kind: 'plan', basis: 'proposal', text: '顾遥打算等天亮再走。' },
        { kind: 'doing', basis: 'fixed', text: '顾遥正把旧绳绕上门闩。', quote: MD_QUOTE.bDoing },
      ],
    },
  ];
}

/** Markdown 两人场全字段形状：同一内容，每条事实带齐 13 字段中性默认组合。 */
function mdPeopleFull() {
  return [
    {
      name: CAST.a,
      life: [
        fullFact('history', '岑青守了六年夜灯。', 'fixed', { quote: MD_QUOTE.aHistory }),
        fullFact('feeling', '岑青心里有些发紧。', 'proposal'),
        fullFact('doing', '岑青正把灯芯拨亮。', 'fixed', { quote: MD_QUOTE.aDoing }),
      ],
    },
    {
      name: CAST.b,
      life: [
        fullFact('history', '顾遥在仓房门口理绳。', 'fixed', { quote: MD_QUOTE.bHistory }),
        fullFact('plan', '顾遥打算等天亮再走。', 'proposal'),
        fullFact('doing', '顾遥正把旧绳绕上门闩。', 'fixed', { quote: MD_QUOTE.bDoing }),
      ],
    },
  ];
}

function mdBrief(people) {
  return { sourcePath: MD_PATH, ...briefOf(people) };
}

/**
 * 口头空 quote 用例：含 proposal/rumor/unknown 的省略或空串、口头 fixed + 空 quote、
 * saying/obligation 的合法方向字段；全字段孪生只多出 quote:'' 与事实条目的中性默认组合。
 */
function oralQuotePeopleSparse() {
  return [
    {
      name: CAST.a,
      life: [
        { kind: 'history', basis: 'proposal', text: '岑青守了六年夜灯。' },
        { kind: 'feeling', basis: 'proposal', text: '岑青心里有些发紧。' },
        { kind: 'doing', basis: 'fixed', text: '岑青正把灯芯拨亮。' },
        { kind: 'history', basis: 'unknown', text: '岑青不确定灯油还够不够。' },
        {
          kind: 'saying', basis: 'rumor', text: '听人说旧码头夜里会起雾。',
          heard: 'whole', origin: 'unknown', sourceKnown: false, meaningKnown: false, belief: 'unknown',
        },
        {
          kind: 'saying', basis: 'unknown', text: '不知谁提过灯芯的事。',
          heard: 'half', origin: 'unknown', sourceKnown: false, meaningKnown: false,
        },
        {
          kind: 'obligation', basis: 'proposal', text: '岑青答应顾遥天亮前守好灯。',
          debtKind: 'promise', role: 'promisor', counterparty: CAST.b, status: 'open',
        },
        {
          kind: 'obligation', basis: 'unknown', text: '不知欠着谁一份灯油钱。',
          debtKind: 'debt', role: 'debtor', counterparty: CAST.b, status: 'open',
        },
      ],
    },
    {
      name: CAST.b,
      life: [
        { kind: 'plan', basis: 'proposal', text: '顾遥打算等天亮再走。' },
        { kind: 'doing', basis: 'fixed', text: '顾遥正把旧绳绕上门闩。' },
      ],
    },
  ];
}

function oralQuotePeopleFull() {
  return [
    {
      name: CAST.a,
      life: [
        fullFact('history', '岑青守了六年夜灯。', 'proposal'),
        fullFact('feeling', '岑青心里有些发紧。', 'proposal'),
        fullFact('doing', '岑青正把灯芯拨亮。', 'fixed'),
        fullFact('history', '岑青不确定灯油还够不够。', 'unknown'),
        {
          kind: 'saying', basis: 'rumor', text: '听人说旧码头夜里会起雾。', quote: '',
          heard: 'whole', origin: 'unknown', sourceKnown: false, meaningKnown: false, belief: 'unknown',
        },
        {
          kind: 'saying', basis: 'unknown', text: '不知谁提过灯芯的事。', quote: '',
          heard: 'half', origin: 'unknown', sourceKnown: false, meaningKnown: false,
        },
        {
          kind: 'obligation', basis: 'proposal', text: '岑青答应顾遥天亮前守好灯。', quote: '',
          debtKind: 'promise', role: 'promisor', counterparty: CAST.b, status: 'open',
        },
        {
          kind: 'obligation', basis: 'unknown', text: '不知欠着谁一份灯油钱。', quote: '',
          debtKind: 'debt', role: 'debtor', counterparty: CAST.b, status: 'open',
        },
      ],
    },
    {
      name: CAST.b,
      life: [
        fullFact('plan', '顾遥打算等天亮再走。', 'proposal'),
        fullFact('doing', '顾遥正把旧绳绕上门闩。', 'fixed'),
      ],
    },
  ];
}

/* -------------------------------------------------------------------------- */
/* 通用探针与断言工具                                                          */
/* -------------------------------------------------------------------------- */

/** 记录宿主真正 readText 的来源读取次数；不改宿主行为。 */
function instrumentReads(stage) {
  const fsService = stage.host.services.get('fs');
  assert.ok(fsService !== undefined && typeof fsService.readText === 'function', '宿主应提供 fs.readText');
  const original = fsService.readText.bind(fsService);
  const reads = [];
  fsService.readText = async (target, signal) => {
    reads.push(typeof target?.targetKey === 'string' ? target.targetKey : String(target));
    return original(target, signal);
  };
  return reads;
}

async function markdownStage(t) {
  const stage = await makeStage(t);
  await mkdir(join(stage.root, '资料'), { recursive: true });
  await writeFile(join(stage.root, MD_PATH), MD_TEXT, 'utf8');
  return stage;
}

/** 一次性快照：作者提问、演员启动/回包/解析、读取、队列、书位、域、文件与账本位置。 */
async function snapshot(stage, reads) {
  return {
    asks: stage.host.asks.length,
    starts: stage.starts.length,
    prompts: stage.prompts.length,
    replies: stage.replies.length,
    resolves: stage.resolveCalls.length,
    reads: reads.length,
    queue: stage.host.answerQueue.length,
    bookRows: stage.bookRows(),
    files: JSON.stringify(await stage.files()),
    ledger: stage.ledger.length,
  };
}

function assertNoNewEffects(stage, before, after, label, ignore = []) {
  for (const key of ['asks', 'starts', 'prompts', 'replies', 'resolves', 'reads', 'queue', 'bookRows', 'files']) {
    if (ignore.includes(key)) continue;
    assert.equal(after[key], before[key],
      `${label}：失败单次不得改变 ${key}；before=${String(before[key]).slice(0, 160)} after=${String(after[key]).slice(0, 160)}`);
  }
  const newLedger = stage.ledger.slice(before.ledger);
  assert.deepEqual(newLedger.map(entry => entry.kind), ['tool'],
    `${label}：失败单次只应留下本次 writing_entry_scene 调用（不得另有作者问答/预读/派发/付费/写盘/其它工具）：${JSON.stringify(newLedger).slice(0, 500)}`);
  assert.equal(newLedger[0]?.name, ENTRY, `${label}：留下的工具记录应是 writing_entry_scene`);
}

async function attempt(call) {
  try {
    return { threw: false, value: await call() };
  } catch (error) {
    return { threw: true, error };
  }
}

/** 接受两种等价拒绝：参数错误抛出，或安全失败对象（code 在允许集内）。 */
function assertRejected(outcome, label, allowedCodes = ['entry_scene_invalid']) {
  if (outcome.threw) {
    const message = String(outcome.error?.message ?? '');
    assert.ok(outcome.error !== null && typeof outcome.error === 'object', `${label}：应抛出参数错误对象`);
    assert.ok(message.length > 0, `${label}：抛出拒绝应有可读原因`);
    return { thrown: true, code: 'threw', message };
  }
  const value = outcome.value;
  assert.ok(value !== null && typeof value === 'object' && !Array.isArray(value),
    `${label}：应返回拒绝对象或抛出参数错误，实得 ${JSON.stringify(value)}`);
  assert.equal(value.ok, false, `${label}：必须拒绝，实得 ${JSON.stringify(value).slice(0, 700)}`);
  assert.ok(allowedCodes.includes(value.code),
    `${label}：拒绝码应在 ${allowedCodes.join('/')}，实为 ${String(value.code)}：${JSON.stringify(value).slice(0, 700)}`);
  assert.equal(typeof value.message, 'string', `${label}：拒绝须有 message`);
  assert.ok(value.message.length > 0, `${label}：拒绝 message 不得为空`);
  return { thrown: false, code: value.code, message: value.message, value };
}

/** 失败调用必须发生在任何提问/读源/派发/写盘之前或之外（按参数/领域校验现有契约）。 */
async function expectRejectedWithoutEffects(stage, reads, label, call, codes) {
  const before = await snapshot(stage, reads);
  const outcome = await attempt(call);
  const after = await snapshot(stage, reads);
  assertRejected(outcome, label, codes);
  assertNoNewEffects(stage, before, after, label);
  return { outcome, before, after };
}

/**
 * 普通入口走 propose→作者确认→rehearse→作者确认，并断言第一拍已由宿主启动。
 * replies 可给函数或 {actor: reply} 映射；未列演员默认 silent。
 */
async function firstBeatStage(t, options = {}) {
  const stage = await makeStage(t);
  const reads = instrumentReads(stage);
  const people = options.people ?? oralPeopleSparse();
  const brief = options.brief ?? briefOf(people);
  const replies = options.replies ?? { [CAST.a]: { outcome: 'act', text: A_ACT } };
  stage.actorReply = async packet => (typeof replies === 'function'
    ? replies(packet)
    : (replies[packet.actor] ?? { outcome: 'silent', text: '' }));
  stage.queueConfirm('entry-scene-brief');
  const proposed = await stage.entry('propose', brief);
  assert.equal(proposed.ok, true, `夹具 propose 应成功：${JSON.stringify(proposed).slice(0, 500)}`);
  stage.queueConfirm('entry-scene-actors');
  const first = await stage.entry('rehearse');
  assert.equal(first.ok, true, `夹具 rehearse 应成功：${JSON.stringify(first).slice(0, 500)}`);
  return { stage, reads, proposed, first };
}

function rowShape(rows) {
  return rows.map(row => {
    const { ref, ...rest } = row;
    return { ...rest, hasRef: typeof ref === 'string' && ref.length > 0 };
  });
}

function refActors(receipt, rows) {
  const byRef = new Map(rows.map(row => [row.ref, row.actor]));
  return (Array.isArray(receipt.retainable) ? receipt.retainable : [])
    .map(ref => byRef.get(ref) ?? 'unknown-ref')
    .sort();
}

/* -------------------------------------------------------------------------- */
/* 1. 全字段合法路径：与稀疏等价，中性默认不成为事实                              */
/* -------------------------------------------------------------------------- */

async function runMarkdownChain(t, full) {
  const stage = await markdownStage(t);
  const reads = instrumentReads(stage);
  const brief = mdBrief(full ? mdPeopleFull() : mdPeopleSparse());
  stage.actorReply = async packet => (packet.actor === CAST.a
    ? { outcome: 'act', text: A_ACT }
    : { outcome: 'silent', text: '' });

  stage.queueReadConfirm();
  stage.queueConfirm('entry-scene-brief');
  const proposed = await stage.call(ENTRY, full ? fullEnvelope('propose', brief) : { action: 'propose', ...brief });
  assert.equal(proposed.ok, true, `${full ? '全字段' : '稀疏'} propose 应成功：${JSON.stringify(proposed).slice(0, 700)}`);
  assert.equal(proposed.formalStateWritten, false, 'propose 不得写正式状态');
  assert.equal(proposed.source.kind, 'markdown', 'Markdown 路径来源应为 markdown');

  stage.queueConfirm('entry-scene-actors');
  const first = await stage.call(ENTRY, full ? fullEnvelope('rehearse') : { action: 'rehearse' });
  assert.equal(first.ok, true, `${full ? '全字段' : '稀疏'} rehearse 应成功：${JSON.stringify(first).slice(0, 700)}`);
  const rowA = first.rows.find(row => row.actor === CAST.a);
  assert.ok(rowA !== undefined && typeof rowA.ref === 'string', '第一拍应有岑青候选 ref');
  assert.equal(rowA.state, 'candidate');

  const respondArgs = { selected: [rowA.ref], deliveries: [] };
  const second = await stage.call(ENTRY, full ? fullEnvelope('respond', respondArgs) : { action: 'respond', ...respondArgs });
  assert.equal(second.ok, true, `${full ? '全字段' : '稀疏'} respond 应成功：${JSON.stringify(second).slice(0, 700)}`);

  // 两拍封顶：第三拍不得再派（同一 stage 再验一次上限）。
  const retryArgs = { selected: [rowA.ref], deliveries: [] };
  const again = await stage.call(ENTRY, full ? fullEnvelope('respond', retryArgs) : { action: 'respond', ...retryArgs });
  assert.equal(again.ok, false, '第三拍必须拒绝');
  assert.equal(again.code, 'entry_scene_conflict', `第三拍应为 conflict：${JSON.stringify(again).slice(0, 300)}`);
  assert.equal(stage.starts.length, 4, '两拍上限：全员最多 4 次 startActivation');

  const discarded = await stage.call(ENTRY, full ? fullEnvelope('discard') : { action: 'discard' });
  assert.equal(discarded.ok, true, `${full ? '全字段' : '稀疏'} discard 应成功：${JSON.stringify(discarded).slice(0, 300)}`);

  const files = await stage.files();
  assert.deepEqual(Object.keys(files), [MD_PATH], '全流程只应有作者选定 Markdown，不得写新文件');
  assert.equal(files[MD_PATH], MD_TEXT, '来源 Markdown 不得被改动');
  assert.equal(stage.bookRows(), 0, '入场试演不得建书位');
  assert.equal(stage.host.asks.length, 3, '应恰有读许可、提案确认、演员确认三问');

  return {
    stage, reads, proposed, first, second, again, discarded,
    askRead: singleQuestion(stage.host.asks[0]),
    askBrief: singleQuestion(stage.host.asks[1]),
    askActors: singleQuestion(stage.host.asks[2]),
  };
}

test('051 全字段合法路径：15 顶层键与 13 字段中性默认不改变 briefId/作者确认/演员包/两拍结果', async t => {
  const sparse = await runMarkdownChain(t, false);
  const full = await runMarkdownChain(t, true);

  // 普通注册声明本身就是 15 顶键 / 13 字段；兼容的是被复现的声明形状，不是缩小 schema。
  const tool = full.stage.host.registered.get(ENTRY);
  assert.ok(tool !== undefined, '普通 apply 应注册 writing_entry_scene');
  const schema = tool.parameters;
  assert.equal(schema.additionalProperties, false, '顶层 schema 仍 additionalProperties:false');
  assert.deepEqual(Object.keys(schema.properties).sort(), [
    'action', 'at', 'changes', 'cutoff', 'deliveries', 'locked', 'owner', 'people', 'place',
    'projectDir', 'protagonist', 'reach', 'reserved', 'selected', 'sourcePath',
  ], '普通注册的顶层参数应为 15 个');
  const lifeItem = schema.properties.people.items.properties.life.items;
  assert.equal(lifeItem.additionalProperties, false, 'life 条目 schema 仍 additionalProperties:false');
  assert.deepEqual(Object.keys(lifeItem.properties).sort(), [
    'basis', 'belief', 'counterparty', 'debtKind', 'heard', 'kind', 'meaningKnown', 'origin',
    'quote', 'role', 'sourceKnown', 'status', 'text',
  ], '普通注册的 life 条目应为 13 个字段');

  // 全字段与稀疏的 propose 回执应逐字段一致（含 briefId）。
  assert.deepEqual(full.proposed, sparse.proposed, '全字段与稀疏 propose 回执应一致（含 briefId/basisCounts/cast）');
  assert.equal(full.proposed.briefId, sparse.proposed.briefId, '全字段与稀疏必须得到同一 briefId');
  assert.deepEqual(Object.keys(full.proposed.source).sort(), ['cutoff', 'kind', 'owner', 'path', 'revision']);

  // 读许可、提案确认、演员费用确认的题面逐字段一致。
  assert.deepEqual(full.askRead, sparse.askRead, '读许可题面/细节应一致');
  assert.deepEqual(full.askBrief, sparse.askBrief, '提案确认题面/逐人逐条 detail 应一致');
  assert.deepEqual(full.askActors, sparse.askActors, '演员费用确认题面应一致');
  assert.deepEqual(labelsOf(full.askRead), [READ_CONFIRM, CANCEL]);
  assert.deepEqual(labelsOf(full.askBrief), [BRIEF_CONFIRM, CANCEL]);
  assert.deepEqual(labelsOf(full.askActors), [ACTORS_CONFIRM, CANCEL]);

  // 中性默认不得进入作者确认 detail（成为承诺/听闻/方向/引文空壳）。
  for (const detail of [full.askBrief.detail, sparse.askBrief.detail]) {
    for (const token of [
      '说法属性：', '方向与状态：', 'heard=', 'debtKind=', 'role=', 'counterparty=', 'status=',
      'belief=', 'origin=', 'sourceKnown=', 'meaningKnown=', '引文：「」',
    ]) {
      assert.equal(detail.includes(token), false, `只含事实的 brief 确认 detail 不得出现中性跨类字段（${token}）`);
    }
  }

  // 全字段与稀疏的两拍结果与派发材料应一致（ref 随机值单独归一比较）。
  assert.equal(full.stage.starts.length, 4, '两拍共 4 次 startActivation（2 人 × 2 拍）');
  assert.deepEqual(full.stage.starts.map(call => call.actor), sparse.stage.starts.map(call => call.actor));
  for (let index = 0; index < full.stage.starts.length; index += 1) {
    assert.deepEqual(full.stage.starts[index].packet, sparse.stage.starts[index].packet,
      `第 ${index + 1} 次 startActivation 的 packet 应一致`);
    assert.equal(full.stage.starts[index].prompt, sparse.stage.starts[index].prompt,
      `第 ${index + 1} 次 startActivation 的完整 prompt 应一致`);
  }
  for (const key of ['ok', 'action', 'formalStateWritten', 'briefId', 'peopleCount', 'maxBeats', 'maxCalls', 'dispatched', 'dispatch']) {
    assert.deepEqual(full.first[key], sparse.first[key], `第一拍回执 ${key} 应一致`);
    assert.deepEqual(full.second[key], sparse.second[key], `第二拍回执 ${key} 应一致`);
  }
  assert.deepEqual(rowShape(full.first.rows), rowShape(sparse.first.rows), '第一拍 rows（除随机 ref 外）应一致');
  assert.deepEqual(rowShape(full.second.rows), rowShape(sparse.second.rows), '第二拍 rows（除随机 ref 外）应一致');
  assert.deepEqual(full.first.retainable, sparse.first.retainable, '第一拍 retainable 应一致（均为空）');
  assert.deepEqual(refActors(full.second, full.first.rows), refActors(sparse.second, sparse.first.rows),
    '第二拍 retainable 指向的演员应一致');
  assert.deepEqual(full.again, sparse.again, '第三拍 conflict 回执应一致');
  assert.deepEqual(full.discarded, sparse.discarded, 'discard 回执应一致');

  // 逐包核对：中性默认没有被分桶成 saying/obligation，也没有变成承诺/听闻/方向。
  const firstA = full.stage.starts[0].packet;
  const firstB = full.stage.starts[1].packet;
  assert.deepEqual(firstA.entryLife.history, [{ text: '岑青守了六年夜灯。', basis: 'fixed' }],
    '岑青 history 应只有一条经历，不得夹带听闻/承诺');
  assert.deepEqual(firstA.entryLife.feelings, [{ text: '岑青心里有些发紧。', basis: 'proposal' }]);
  assert.deepEqual(firstA.entryLife.plans, []);
  assert.deepEqual(firstA.entryLife.doing, [{ text: '岑青正把灯芯拨亮。', basis: 'fixed' }]);
  assert.deepEqual(firstA.entryLife.sayings, [], '事实条目不得被归成 saying');
  assert.deepEqual(firstA.entryLife.obligations, [], '事实条目不得被归成 obligation');
  assert.deepEqual(firstA.entryLife.unknowns, []);
  assert.deepEqual(firstB.entryLife.history, [{ text: '顾遥在仓房门口理绳。', basis: 'fixed' }]);
  assert.deepEqual(firstB.entryLife.plans, [{ text: '顾遥打算等天亮再走。', basis: 'proposal' }]);
  assert.deepEqual(firstB.entryLife.doing, [{ text: '顾遥正把旧绳绕上门闩。', basis: 'fixed' }]);
  assert.deepEqual(firstB.entryLife.sayings, []);
  assert.deepEqual(firstB.entryLife.obligations, []);
  for (const call of [full.stage.starts[0], full.stage.starts[1]]) {
    for (const bucket of ['history', 'feelings', 'plans', 'doing']) {
      for (const item of call.packet.entryLife[bucket]) {
        assert.deepEqual(Object.keys(item).sort(), ['basis', 'text'],
          `事实条目进入演员包时只能有 text/basis，不得带中性默认字段：${JSON.stringify(item)}`);
      }
    }
    assert.equal(call.packet.entryLife.note.includes('debtKind'), true, '说明文字仍保留原有说明（不是事实字段泄漏）');
  }
  assert.equal(full.stage.starts[0].prompt.includes('"debtKind"'), false, 'prompt 中不得出现 debtKind 事实字段（note 只有无引号的说明文字）');
  assert.equal(full.stage.starts[0].prompt.includes('debtKind'), true, 'note 本身仍包含说明文字');
  assert.equal(full.stage.starts[0].prompt.includes('岑青心里有些发紧。'), true, '本人的 feeling 仍在自己的包内');
  assert.equal(full.stage.starts[0].prompt.includes('顾遥打算等天亮再走。'), false, '他人私事不得进本人包');
  assert.equal(full.second.prompt, undefined, '公开回执不应带 prompt');
  assert.equal(full.stage.starts[0].packet.situation.doing, '岑青正把灯芯拨亮。', '中性默认不得改写此刻 doing');
});

/* -------------------------------------------------------------------------- */
/* 2. 空 quote 只当可选缺省；口头全字段中性组合同样可用                           */
/* -------------------------------------------------------------------------- */

async function runOralQuoteChain(t, full) {
  const stage = await makeStage(t);
  const reads = instrumentReads(stage);
  const people = full ? oralQuotePeopleFull() : oralQuotePeopleSparse();
  stage.actorReply = async packet => (packet.actor === CAST.a
    ? { outcome: 'act', text: A_ACT }
    : { outcome: 'silent', text: '' });
  stage.queueConfirm('entry-scene-brief');
  const proposed = await stage.entry('propose', briefOf(people));
  assert.equal(proposed.ok, true, `${full ? '空 quote 全字段' : '空 quote 稀疏'} propose 应成功：${JSON.stringify(proposed).slice(0, 700)}`);
  assert.equal(proposed.source.kind, 'oral');
  stage.queueConfirm('entry-scene-actors');
  const first = await stage.entry('rehearse');
  assert.equal(first.ok, true, `${full ? '空 quote 全字段' : '空 quote 稀疏'} rehearse 应成功：${JSON.stringify(first).slice(0, 700)}`);
  const askBrief = singleQuestion(stage.host.asks[0]);
  return { stage, reads, proposed, first, askBrief };
}

test('051 空 quote 只作可选缺省：proposal/rumor/unknown 与口头 fixed 全字段中性组合同稀疏一致', async t => {
  const sparse = await runOralQuoteChain(t, false);
  const full = await runOralQuoteChain(t, true);

  assert.deepEqual(full.proposed, sparse.proposed, '空 quote 全字段与稀疏的 propose 回执（含 briefId）应一致');
  assert.equal(full.proposed.briefId, sparse.proposed.briefId);
  assert.deepEqual(full.askBrief, sparse.askBrief, '提案确认 detail 应一致：空 quote 不应被画成「引文：「」」');
  assert.equal(full.askBrief.detail.includes('引文：「」'), false, '空 quote 不得作为一条引文展示');
  const countOf = (text, token) => text.split(token).length - 1;
  assert.equal(countOf(full.askBrief.detail, '说法属性：'), 2, 'full：仅两条 saying 带说法属性');
  assert.equal(countOf(full.askBrief.detail, '方向与状态：'), 2, 'full：仅两条 obligation 带方向与状态');
  assert.equal(countOf(sparse.askBrief.detail, '方向与状态：'), 2, 'sparse：仅两条 obligation 带方向与状态');
  // 空 quote 的条目（含口头 fixed）必须仍按原 basis 计入，不得变成别的桶。
  assert.deepEqual(full.proposed.basisCounts, sparse.proposed.basisCounts);

  // 逐包：事实/说法/方向字段仍在各自正确的桶内；basis=unknown 与口头 fixed 均按原义保留。
  const a = full.stage.starts[0].packet.entryLife;
  const b = full.stage.starts[1].packet.entryLife;
  assert.deepEqual(a.history, [
    { text: '岑青守了六年夜灯。', basis: 'proposal' },
    { text: '岑青不确定灯油还够不够。', basis: 'unknown' },
  ], 'history 两条（proposal/unknown）应原样保留，不因空 quote 或中性默认改桶');
  assert.deepEqual(a.feelings, [{ text: '岑青心里有些发紧。', basis: 'proposal' }]);
  assert.deepEqual(a.doing, [{ text: '岑青正把灯芯拨亮。', basis: 'fixed' }], '口头 fixed + 空 quote 仍按 fixed 的 doing 保留');
  assert.equal(a.sayings.length, 2, '两条 saying 应保留');
  assert.equal(a.sayings[0].text, '听人说旧码头夜里会起雾。');
  assert.equal(a.sayings[0].heard, 'whole');
  assert.equal(a.sayings[0].origin, 'unknown');
  assert.equal(a.sayings[0].sourceKnown, false);
  assert.equal(a.sayings[0].meaningKnown, false);
  assert.equal(a.sayings[0].belief, 'unknown');
  assert.equal(Object.hasOwn(a.sayings[0], 'debtKind'), false, 'saying 不得带中性欠付字段');
  assert.equal(a.sayings[1].text, '不知谁提过灯芯的事。');
  assert.equal(a.sayings[1].heard, 'half', 'saying 的 half 是合法内容，不得被当作跨类默认吞掉');
  assert.equal(a.sayings[1].basis, 'unknown');
  assert.equal(a.obligations.length, 2, '两条 obligation 应保留');
  assert.equal(a.obligations[0].debtKind, 'promise');
  assert.equal(a.obligations[0].role, 'promisor');
  assert.equal(a.obligations[0].counterparty, CAST.b);
  assert.equal(a.obligations[0].status, 'open');
  assert.equal(Object.hasOwn(a.obligations[0], 'heard'), false, 'obligation 不得带中性听闻字段');
  assert.equal(a.obligations[1].basis, 'unknown');
  assert.equal(a.obligations[1].debtKind, 'debt');
  assert.equal(a.obligations[1].role, 'debtor');
  assert.deepEqual(b.plans, [{ text: '顾遥打算等天亮再走。', basis: 'proposal' }]);
  assert.deepEqual(b.doing, [{ text: '顾遥正把旧绳绕上门闩。', basis: 'fixed' }]);

  // 演员包/prompt 也应一致，且空 quote 不得以字段形式吐出。
  assert.equal(full.stage.starts.length, sparse.stage.starts.length);
  for (let index = 0; index < full.stage.starts.length; index += 1) {
    assert.deepEqual(full.stage.starts[index].packet, sparse.stage.starts[index].packet);
    assert.equal(full.stage.starts[index].prompt, sparse.stage.starts[index].prompt);
  }
  assert.equal(full.stage.starts[0].prompt.includes('"quote"'), false, 'quote 不进演员包');
  assert.equal(full.stage.starts[0].prompt.includes('引文：「」'), false, '空引文不得进入任何 prompt');
  assert.equal(full.stage.bookRows(), 0);
  assert.deepEqual(await full.stage.files(), {}, '口头全程不得写盘');
});

/* -------------------------------------------------------------------------- */
/* 2b. 空 quote 单独出现也按缺省（不依赖中性全字段壳）；中性壳可省 quote 键        */
/* -------------------------------------------------------------------------- */

function oralEmptyQuoteOnlyPeople(withEmptyQuote) {
  const base = [
    { kind: 'history', basis: 'proposal', text: '岑青守了六年夜灯。' },
    { kind: 'feeling', basis: 'fixed', text: '岑青心里有些发紧。' },
    {
      kind: 'saying', basis: 'rumor', text: '听人说旧码头夜里会起雾。',
      heard: 'whole', origin: 'unknown', sourceKnown: false, meaningKnown: false, belief: 'unknown',
    },
    {
      kind: 'obligation', basis: 'proposal', text: '岑青答应顾遥天亮前守好灯。',
      debtKind: 'promise', role: 'promisor', counterparty: CAST.b, status: 'open',
    },
    { kind: 'unknown', basis: 'unknown', text: '岑青不知道灯油还够不够。' },
  ];
  return [
    { name: CAST.a, life: base.map(item => (withEmptyQuote ? { ...item, quote: '' } : item)) },
    { name: CAST.b, life: [{ kind: 'history', basis: 'proposal', text: '顾遥在仓房门口理绳。' }] },
  ];
}

test('051 空 quote 单独出现可缺省（不依赖中性全字段壳）；中性壳省略可选 quote 键亦可', async t => {
  // A. 稀疏与“只在各条加 quote:''”的孪生应完全等价（没有中性壳也要认空 quote 为缺省）。
  const run = async withEmptyQuote => {
    const stage = await makeStage(t);
    stage.queueConfirm('entry-scene-brief');
    const proposed = await stage.entry('propose', briefOf(oralEmptyQuoteOnlyPeople(withEmptyQuote)));
    assert.equal(proposed.ok, true,
      `${withEmptyQuote ? '仅空 quote' : '无 quote'} propose 应成功：${JSON.stringify(proposed).slice(0, 500)}`);
    return { stage, proposed, askBrief: singleQuestion(stage.host.asks[0]) };
  };
  const sparse = await run(false);
  const empty = await run(true);
  assert.deepEqual(empty.proposed, sparse.proposed, '只多 quote:"" 的稀疏形状应与无 quote 完全等价（briefId 同）');
  assert.deepEqual(empty.askBrief, sparse.askBrief, '空 quote 不得改变提案确认 detail');
  assert.equal(empty.askBrief.detail.includes('引文：「」'), false, '空 quote 不得显示成引文');

  // B. 12 字段中性壳（9 个中性跨类字段齐 + 省略可选 quote 键）：quote 可省，应能兼容。
  const noQuote = fullFact('feeling', '岑青心里有些发紧。', 'proposal');
  delete noQuote.quote;
  assert.equal(Object.keys(noQuote).length, 12, '夹具：这是省略 quote 键的 12 字段中性壳');
  const stage = await makeStage(t);
  stage.queueConfirm('entry-scene-brief');
  const twelve = await stage.entry('propose', briefOf([
    { name: CAST.a, life: [noQuote] },
    { name: CAST.b, life: [{ kind: 'history', basis: 'proposal', text: '顾遥在仓房门口理绳。' }] },
  ]));
  assert.equal(twelve.ok, true, `中性壳省略可选 quote 键应能兼容：${JSON.stringify(twelve).slice(0, 500)}`);
  assert.equal(singleQuestion(stage.host.asks[0]).detail.includes('引文：「」'), false, '省略 quote 也不得显示空引文');
});

/* -------------------------------------------------------------------------- */
/* 3. Markdown fixed 引文边界                                                  */
/* -------------------------------------------------------------------------- */

test('051 Markdown fixed 引文边界：空/空白/非逐字/只在 text 出现均拒绝，空 fixed quote 不当有效', async t => {
  const stage = await markdownStage(t);
  const reads = instrumentReads(stage);
  const filesBefore = await stage.files();

  const quoteCases = [
    ['fixed 省略 quote', { kind: 'history', basis: 'fixed', text: '岑青守了六年夜灯。' }],
    ['fixed 空串 quote', { kind: 'history', basis: 'fixed', text: '岑青守了六年夜灯。', quote: '' }],
    ['fixed 空格 quote', { kind: 'history', basis: 'fixed', text: '岑青守了六年夜灯。', quote: '   ' }],
    ['fixed 换行制表 quote', { kind: 'history', basis: 'fixed', text: '岑青守了六年夜灯。', quote: '\n\t' }],
    ['fixed 尾随空白 quote', { kind: 'history', basis: 'fixed', text: '岑青守了六年夜灯。', quote: `${MD_QUOTE.aHistory} ` }],
    ['fixed 添字 quote（非逐字）', { kind: 'history', basis: 'fixed', text: '岑青守了六年夜灯。', quote: '岑青在旧码头仓房守了六年的夜灯。' }],
    ['fixed 原文没有的 quote', { kind: 'history', basis: 'fixed', text: '岑青守了六年夜灯。', quote: '完全不在原文的一句。' }],
    ['fixed 用改写 text 当 quote', { kind: 'history', basis: 'fixed', text: '岑青守了六年夜灯。', quote: '岑青守了六年夜灯。' }],
    ['全字段 fixed 空串 quote', fullFact('history', '岑青守了六年夜灯。', 'fixed')],
    ['全字段 fixed 非逐字 quote', fullFact('history', '岑青守了六年夜灯。', 'fixed', { quote: '完全不在原文的一句。' })],
    ['全字段 fixed 省略 quote 键', (() => {
      const item = fullFact('history', '岑青守了六年夜灯。', 'fixed');
      delete item.quote;
      return item;
    })()],
    ['全字段 fixed 空白 quote', fullFact('history', '岑青守了六年夜灯。', 'fixed', { quote: '   ' })],
    ['proposal 带原文没有的 quote', { kind: 'feeling', basis: 'proposal', text: '岑青心里有些发紧。', quote: '原文没有这一句。' }],
    ['proposal 带空白 quote', { kind: 'feeling', basis: 'proposal', text: '岑青心里有些发紧。', quote: '   ' }],
  ];

  for (const [name, badItem] of quoteCases) {
    const people = mdPeopleSparse();
    people[0].life = [badItem];
    stage.queueReadConfirm();
    const before = await snapshot(stage, reads);
    const outcome = await attempt(() => stage.entry('propose', mdBrief(people)));
    const after = await snapshot(stage, reads);
    stage.host.answerQueue.length = 0;
    const rejected = assertRejected(outcome, `引文边界：${name}`, ['entry_scene_invalid']);

    // 引文核对天然发生在作者同意只读之后（现有契约）；但绝不得再问提案确认、更不得派演员。
    const newAsks = stage.host.asks.slice(before.asks).map(request => singleQuestion(request).id);
    assert.ok(newAsks.every(id => id === 'entry-scene-read'), `${name}：不得新增 entry-scene-brief/entry-scene-actors 提问，实为 ${JSON.stringify(newAsks)}`);
    assert.ok(newAsks.length <= 1, `${name}：一次 propose 至多问一次只读许可，实为 ${newAsks.length}`);
    assert.equal(after.starts, before.starts, `${name}：不得派发演员`);
    assert.equal(after.prompts, before.prompts, `${name}：不得有演员 prompt`);
    assert.equal(after.replies, before.replies, `${name}：不得有演员回包`);
    assert.equal(after.resolves, before.resolves, `${name}：不得产生模型调用配置（付费）`);
    assert.equal(after.bookRows, before.bookRows, `${name}：不得建书位`);
    assert.equal(after.files, before.files, `${name}：不得写盘或改动来源 Markdown`);
    const newLedger = stage.ledger.slice(before.ledger);
    assert.equal(newLedger.some(entry => ['resolveCallConfig', 'startActivation', 'actorReply', 'progressCommit'].includes(entry.kind)), false,
      `${name}：不得出现派发/付费/进度记录：${JSON.stringify(newLedger).slice(0, 400)}`);
    assert.deepEqual(newLedger.filter(entry => entry.kind === 'tool').map(entry => entry.name), [ENTRY],
      `${name}：不得降级调用其他工具`);

    // 失败回执与作者可见 render 不得回显引文/原文；安全 code/message 保留。
    if (badItem.quote !== undefined && badItem.quote.trim().length > 0) {
      assert.equal(JSON.stringify(rejected.value ?? { message: rejected.message }).includes(badItem.quote.trim()), false,
        `${name}：失败回执不得回显错误引文`);
      const rendered = stage.renderEntry({ action: 'propose' }, rejected.value ?? { ok: false, code: 'entry_scene_invalid', message: rejected.message });
      assert.equal(rendered.includes(badItem.quote.trim()), false, `${name}：render 不得回显错误引文`);
    }
    assert.equal(JSON.stringify(rejected.value ?? {}).includes(MD_QUOTE.aHistory), false, `${name}：回执不得 dump 原文`);
  }

  // 引文失败不得留下可 rehearse 的脏状态。
  assert.equal(reads.length >= 1, true, '读许可同意后应至少读源一次以核对引文');
  assert.deepEqual(await stage.files(), filesBefore, '多次引文失败均不得写盘');
  const stale = await stage.entry('rehearse');
  assert.equal(stale.ok, false, '引文失败后不得留下可 rehearse 的场');
  assert.equal(stale.code, 'entry_scene_stale');
  assert.equal(stage.starts.length, 0, '引文失败后重试入口也不得派发');
  assert.equal(stage.asksIds().every(id => id === 'entry-scene-read'), true,
    `所有引文反例若走到提问，也只应是读许可：${JSON.stringify(stage.asksIds())}`);
  const asksBeforeGood = stage.host.asks.length;

  // 正例对照：同一 stage 仍能正常走通一条不空、逐字的 fixed 提案（全字段正例另见 T1/T2）。
  stage.queueReadConfirm();
  stage.queueConfirm('entry-scene-brief');
  const good = await stage.entry('propose', mdBrief(mdPeopleSparse()));
  assert.equal(good.ok, true, `引文失败后合法提案仍应成功：${JSON.stringify(good).slice(0, 500)}`);
  assert.equal(good.source.kind, 'markdown');
  assert.equal(stage.host.asks.length, asksBeforeGood + 2, '合法提案应另问读许可与提案确认各一次');
  assert.deepEqual(stage.asksIds().slice(-2), ['entry-scene-read', 'entry-scene-brief']);
});

/* -------------------------------------------------------------------------- */
/* 4. 空占位只在准确允许的位置被忽略                                             */
/* -------------------------------------------------------------------------- */

test('051 空占位只在允许处忽略：sourcePath 空串不得变口头提案，people 空数组不得成场', async t => {
  // 顶层 sourcePath:'' 不是“没有文件”：即使全字段形状也不得当作口头提案而绕过读许可。
  {
    const stage = await markdownStage(t);
    const reads = instrumentReads(stage);
    stage.host.answer({ selected: [READ_CONFIRM] });
    stage.host.answer({ selected: [BRIEF_CONFIRM] });
    const args = fullEnvelope('propose', { ...mdBrief(mdPeopleFull()), sourcePath: '' });
    const before = await snapshot(stage, reads);
    const outcome = await attempt(() => stage.call(ENTRY, args));
    const after = await snapshot(stage, reads);
    assertRejected(outcome, 'propose sourcePath 空串', ['entry_scene_invalid']);
    assertNoNewEffects(stage, before, after, 'propose sourcePath 空串');
    stage.host.answerQueue.length = 0;
  }

  // people:[] 不是空占位，必须拒。
  {
    const stage = await makeStage(t);
    const reads = instrumentReads(stage);
    stage.host.answer({ selected: [BRIEF_CONFIRM] });
    const args = fullEnvelope('propose', { ...briefOf(oralPeopleSparse()), people: [] });
    const before = await snapshot(stage, reads);
    const outcome = await attempt(() => stage.call(ENTRY, args));
    const after = await snapshot(stage, reads);
    assertRejected(outcome, 'propose people 空数组', ['entry_scene_invalid']);
    assertNoNewEffects(stage, before, after, 'propose people 空数组');
    stage.host.answerQueue.length = 0;
  }

  // 对照：口头提案没有 sourcePath 键（不能拿空串代替省略）；projectDir:''、reach:[]、
  // locked:[]、reserved:[] 与三项不适用空数组才是允许的空占位。
  {
    const stage = await makeStage(t);
    stage.queueConfirm('entry-scene-brief');
    const args = {
      action: 'propose',
      projectDir: '',
      owner: OWNER,
      cutoff: CUTOFF,
      at: AT,
      place: PLACE,
      protagonist: CAST.a,
      locked: [],
      reserved: [],
      people: oralPeopleSparse(),
      reach: [],
      selected: [],
      deliveries: [],
      changes: [],
    };
    const proposed = await stage.call(ENTRY, args);
    assert.equal(proposed.ok, true, `允许的空占位应被忽略：${JSON.stringify(proposed).slice(0, 400)}`);
    assert.equal(stage.host.asks.length, 1, '仅应问提案确认');
    assert.equal(Object.hasOwn(args, 'sourcePath'), false, '口头提案必须省略 sourcePath 键（空串不是省略）');
  }

  // 空占位必须精确：错型/空白/非空占位不能当空占位；rehearse 的状态不得被脏改。
  {
    const stage = await makeStage(t);
    const reads = instrumentReads(stage);
    for (const [name, patch] of [
      ['selected 空对象', { selected: {} }],
      ['selected 空串', { selected: '' }],
      ['deliveries 空对象', { deliveries: {} }],
      ['changes null', { changes: null }],
      ['people 字符串', { people: CAST.a }],
    ]) {
      stage.host.answer({ selected: [BRIEF_CONFIRM] });
      await expectRejectedWithoutEffects(stage, reads, `propose 错型占位：${name}`,
        () => stage.entry('propose', { ...briefOf(oralPeopleSparse()), ...patch }), ['entry_scene_invalid']);
      stage.host.answerQueue.length = 0;
    }
    stage.queueConfirm('entry-scene-brief');
    const proposed = await stage.entry('propose', briefOf(oralPeopleSparse()));
    assert.equal(proposed.ok, true, `错型占位夹具 propose 应成功：${JSON.stringify(proposed).slice(0, 300)}`);
    for (const [name, patch] of [
      ['selected 空对象', { selected: {} }],
      ['deliveries 空串', { deliveries: '' }],
      ['changes null', { changes: null }],
      ['people 字符串', { people: 'x' }],
      ['owner 空白', { owner: '   ' }],
      ['reach 含空对象', { reach: [{}] }],
      ['locked 空串', { locked: '' }],
      ['reserved null', { reserved: null }],
    ]) {
      stage.host.answer({ selected: [ACTORS_CONFIRM] });
      await expectRejectedWithoutEffects(stage, reads, `rehearse 错型占位：${name}`,
        () => stage.entry('rehearse', patch), ['entry_scene_invalid']);
      stage.host.answerQueue.length = 0;
    }
    assert.equal(stage.host.asks.length, 1, '错型占位均应在演员授权前被拒绝');
    // 状态仍可用：正常确认后仍能完成第一拍。
    stage.actorReply = async packet => (packet.actor === CAST.a
      ? { outcome: 'act', text: A_ACT }
      : { outcome: 'silent', text: '' });
    stage.queueConfirm('entry-scene-actors');
    const first = await stage.entry('rehearse');
    assert.equal(first.ok, true, `错型占位被拒后原场仍应可用：${JSON.stringify(first).slice(0, 400)}`);
    assert.equal(stage.starts.length, 2);
  }
});

/* -------------------------------------------------------------------------- */
/* 5. 未知顶层键（即使空值）仍拒绝                                                */
/* -------------------------------------------------------------------------- */

test('051 未知顶层键即使空值也拒绝：稀疏/全字段/其它动作都不吞', async t => {
  // 稀疏口头 propose：未知键给空串/空白/空数组都不得被当作可忽略占位。
  {
    const stage = await makeStage(t);
    const reads = instrumentReads(stage);
    for (const [name, extra] of [
      ['空串未知键', { privateMemo: '' }],
      ['空白未知键', { privateMemo: '   ' }],
      ['空数组未知键', { notes: [] }],
      ['空 actor 未知键', { actor: '' }],
    ]) {
      stage.host.answer({ selected: [BRIEF_CONFIRM] });
      await expectRejectedWithoutEffects(stage, reads, `稀疏 propose 未知顶层键（${name}）`,
        () => stage.entry('propose', { ...briefOf(oralPeopleSparse()), ...extra }), ['entry_scene_invalid']);
      stage.host.answerQueue.length = 0;
    }
    assert.equal(stage.host.asks.length, 0, '未知键应在任何作者提问前被拒绝');
  }

  // 全字段 propose：其余 15 键全部合法，仅多一个空值未知键也必须拒。
  {
    const stage = await markdownStage(t);
    const reads = instrumentReads(stage);
    for (const extra of [{ privateMemo: '' }, { actor: '' }]) {
      stage.host.answer({ selected: [READ_CONFIRM] });
      stage.host.answer({ selected: [BRIEF_CONFIRM] });
      const args = { ...fullEnvelope('propose', mdBrief(mdPeopleFull())), ...extra };
      await expectRejectedWithoutEffects(stage, reads, `全字段 propose 未知顶层键（${JSON.stringify(extra)}）`,
        () => stage.call(ENTRY, args), ['entry_scene_invalid']);
      stage.host.answerQueue.length = 0;
    }
    assert.equal(stage.host.asks.length, 0, '全字段未知键也不得先问作者/读源');
    assert.equal(reads.length, 0, '全字段未知键拒绝前不得读源');
  }

  // 其它动作：rehearse / respond 的未知顶层键（值为空）也不得吞。
  {
    const { stage, reads, first } = await firstBeatStage(t);
    const row = first.rows.find(item => item.actor === CAST.a);
    const rehearseReject = await expectRejectedWithoutEffects(stage, reads, 'rehearse 未知顶层键（空串）',
      () => stage.entry('rehearse', { privateMemo: '' }), ['entry_scene_invalid']);
    assert.equal(rehearseReject.before.starts, 2);
    const respondReject = await expectRejectedWithoutEffects(stage, reads, 'respond 未知顶层键（空串）',
      () => stage.entry('respond', { selected: [row.ref], deliveries: [], privateMemo: '' }), ['entry_scene_invalid']);
    assert.equal(respondReject.before.starts, 2, '未知键 respond 不得派第二拍');
  }
});

/* -------------------------------------------------------------------------- */
/* 6. 真实非空错动作顶层数据（propose）                                          */
/* -------------------------------------------------------------------------- */

test('051 真实非空错动作顶层数据：propose 的 selected/deliveries/changes 非空即拒（含全字段）', async t => {
  const wrongs = [
    ['selected 非空', { selected: ['entry-beat-代选'] }],
    ['deliveries 非空', { deliveries: [{ ref: 'entry-beat-代选', to: CAST.b, channel: 'heard', fragment: '一句' }] }],
    ['changes 非空', { changes: [{ ref: 'entry-beat-代选', actor: CAST.a, location: '门外' }] }],
  ];

  // 稀疏口头 propose
  {
    const stage = await makeStage(t);
    const reads = instrumentReads(stage);
    for (const [name, patch] of wrongs) {
      stage.host.answer({ selected: [BRIEF_CONFIRM] });
      await expectRejectedWithoutEffects(stage, reads, `稀疏 propose ${name}`,
        () => stage.entry('propose', { ...briefOf(oralPeopleSparse()), ...patch }), ['entry_scene_invalid']);
      stage.host.answerQueue.length = 0;
    }
    assert.equal(stage.host.asks.length, 0);
  }

  // 全字段 Markdown propose：其余 15 键合法，错动作数组非空不得被当成空占位吞掉。
  {
    const stage = await markdownStage(t);
    const reads = instrumentReads(stage);
    const base = fullEnvelope('propose', mdBrief(mdPeopleFull()));
    for (const [name, patch] of wrongs) {
      stage.host.answer({ selected: [READ_CONFIRM] });
      stage.host.answer({ selected: [BRIEF_CONFIRM] });
      await expectRejectedWithoutEffects(stage, reads, `全字段 propose ${name}`,
        () => stage.call(ENTRY, { ...base, ...patch }), ['entry_scene_invalid']);
      stage.host.answerQueue.length = 0;
    }
    assert.equal(stage.host.asks.length, 0, '错动作数据应在读许可/作者确认之前拒绝');
    assert.equal(reads.length, 0, '错动作数据不得触发读源');
  }
});

/* -------------------------------------------------------------------------- */
/* 7. 真实非空错动作顶层数据（rehearse）                                         */
/* -------------------------------------------------------------------------- */

test('051 真实非空错动作顶层数据：rehearse 不吞 people/reach/锁定项/owner/选择/投递/变化等', async t => {
  const stage = await makeStage(t);
  const reads = instrumentReads(stage);
  stage.queueConfirm('entry-scene-brief');
  const proposed = await stage.entry('propose', briefOf(oralPeopleSparse()));
  assert.equal(proposed.ok, true, `rehearse 错动作夹具 propose 应成功：${JSON.stringify(proposed).slice(0, 400)}`);

  const person = oralPeopleSparse()[0];
  const cases = [
    ['people', { people: [person] }],
    ['reach', { reach: [{ from: CAST.a, to: CAST.b, sight: false, hearing: 'none' }] }],
    ['locked', { locked: ['不能改的条件'] }],
    ['reserved', { reserved: ['作者保留的事'] }],
    ['owner', { owner: OWNER }],
    ['cutoff', { cutoff: CUTOFF }],
    ['at', { at: AT }],
    ['place', { place: PLACE }],
    ['protagonist', { protagonist: CAST.a }],
    ['sourcePath', { sourcePath: MD_PATH }],
    ['selected', { selected: ['entry-beat-代选'] }],
    ['deliveries', { deliveries: [{ ref: 'entry-beat-代选', to: CAST.b, channel: 'heard', fragment: '一句' }] }],
    ['changes', { changes: [{ ref: 'entry-beat-代选', actor: CAST.a, location: '门外' }] }],
  ];

  for (const [name, patch] of cases) {
    // 排一个会被消耗的演员确认：若错动作字段被静默吞掉，就会真的提问并派发，测试立刻抓到。
    stage.host.answer({ selected: [ACTORS_CONFIRM] });
    await expectRejectedWithoutEffects(stage, reads, `稀疏 rehearse 非空 ${name}`,
      () => stage.entry('rehearse', patch), ['entry_scene_invalid']);
    stage.host.answerQueue.length = 0;

    stage.host.answer({ selected: [ACTORS_CONFIRM] });
    await expectRejectedWithoutEffects(stage, reads, `全字段 rehearse 非空 ${name}`,
      () => stage.call(ENTRY, fullEnvelope('rehearse', patch)), ['entry_scene_invalid']);
    stage.host.answerQueue.length = 0;
  }

  assert.equal(stage.host.asks.length, 1, '所有错动作 rehearse 都不得新增作者提问');
  assert.equal(stage.starts.length, 0, '所有错动作 rehearse 都不得派发');
  assert.equal(stage.bookRows(), 0);

  // 状态未被脏改：清掉探测队列后正常确认仍能完成第一拍。
  stage.queueConfirm('entry-scene-actors');
  const first = await stage.entry('rehearse');
  assert.equal(first.ok, true, `错动作被拒后原场仍应可用：${JSON.stringify(first).slice(0, 400)}`);
  assert.equal(stage.starts.length, 2);
});

/* -------------------------------------------------------------------------- */
/* 8. 真实非空错动作顶层数据（respond）                                          */
/* -------------------------------------------------------------------------- */

test('051 真实非空错动作顶层数据：respond 不吞 propose 专属字段（全字段稀疏同拒）', async t => {
  const { stage, reads, first } = await firstBeatStage(t);
  const row = first.rows.find(item => item.actor === CAST.a);
  assert.ok(row !== undefined && typeof row.ref === 'string');
  const valid = { selected: [row.ref], deliveries: [] };

  const cases = [
    ['people', { people: oralPeopleSparse() }],
    ['reach', { reach: [{ from: CAST.a, to: CAST.b, sight: false, hearing: 'none' }] }],
    ['locked', { locked: ['不能改的条件'] }],
    ['reserved', { reserved: ['作者保留的事'] }],
    ['owner', { owner: OWNER }],
    ['cutoff', { cutoff: CUTOFF }],
    ['at', { at: AT }],
    ['place', { place: PLACE }],
    ['protagonist', { protagonist: CAST.a }],
    ['sourcePath', { sourcePath: MD_PATH }],
  ];

  for (const [name, patch] of cases) {
    await expectRejectedWithoutEffects(stage, reads, `稀疏 respond 非空 ${name}`,
      () => stage.entry('respond', { ...valid, ...patch }), ['entry_scene_invalid']);
    await expectRejectedWithoutEffects(stage, reads, `全字段 respond 非空 ${name}`,
      () => stage.call(ENTRY, fullEnvelope('respond', { ...valid, ...patch })), ['entry_scene_invalid']);
  }

  assert.equal(stage.starts.length, 2, '所有错动作 respond 都不得派第二拍');
  assert.equal(stage.host.asks.length, 2, 'respond 本就不问作者；错动作也不得新增提问');
  assert.equal(stage.bookRows(), 0);

  // 状态未被脏改：清掉探测状态后，正常 respond 仍能进入第二拍。
  const second = await stage.entry('respond', valid);
  assert.equal(second.ok, true, `错动作被拒后原场仍应可用：${JSON.stringify(second).slice(0, 400)}`);
  assert.equal(stage.starts.length, 4);
});

/* -------------------------------------------------------------------------- */
/* 9. 真实非空错动作顶层数据（discard）                                          */
/* -------------------------------------------------------------------------- */

test('051 真实非空错动作顶层数据：discard 不吞任何非空错动作字段', async t => {
  const stage = await makeStage(t);
  const reads = instrumentReads(stage);
  stage.queueConfirm('entry-scene-brief');
  const proposed = await stage.entry('propose', briefOf(oralPeopleSparse()));
  assert.equal(proposed.ok, true, `discard 错动作夹具 propose 应成功：${JSON.stringify(proposed).slice(0, 400)}`);

  const person = oralPeopleSparse()[0];
  const cases = [
    ['people', { people: [person] }],
    ['reach', { reach: [{ from: CAST.a, to: CAST.b, sight: false, hearing: 'none' }] }],
    ['locked', { locked: ['不能改的条件'] }],
    ['reserved', { reserved: ['作者保留的事'] }],
    ['owner', { owner: OWNER }],
    ['cutoff', { cutoff: CUTOFF }],
    ['at', { at: AT }],
    ['place', { place: PLACE }],
    ['protagonist', { protagonist: CAST.a }],
    ['sourcePath', { sourcePath: MD_PATH }],
    ['selected', { selected: ['entry-beat-代选'] }],
    ['deliveries', { deliveries: [{ ref: 'entry-beat-代选', to: CAST.b, channel: 'heard', fragment: '一句' }] }],
    ['changes', { changes: [{ ref: 'entry-beat-代选', actor: CAST.a, location: '门外' }] }],
  ];

  for (const [name, patch] of cases) {
    await expectRejectedWithoutEffects(stage, reads, `稀疏 discard 非空 ${name}`,
      () => stage.entry('discard', patch), ['entry_scene_invalid']);
    await expectRejectedWithoutEffects(stage, reads, `全字段 discard 非空 ${name}`,
      () => stage.call(ENTRY, fullEnvelope('discard', patch)), ['entry_scene_invalid']);
  }

  // 状态未被错动作 discard 清掉：正常 discard 仍能成功。
  const discarded = await stage.entry('discard', {});
  assert.equal(discarded.ok, true, `错动作被拒后正常 discard 应成功：${JSON.stringify(discarded).slice(0, 300)}`);
  const rehearse = await stage.entry('rehearse');
  assert.equal(rehearse.ok, false, 'discard 后不得还能 rehearse');
  assert.equal(rehearse.code, 'entry_scene_stale');
});

/* -------------------------------------------------------------------------- */
/* 10. 跨类非默认 / 含实义值：即使出现在完整 13 字段中也不得被静默吞掉             */
/* -------------------------------------------------------------------------- */

test('051 跨类非默认值即使出现在完整 13 字段中也不得被静默吞掉（事实/说法/欠付/未知）', async t => {
  const factCases = [
    ['history heard=half（半听组合）', 'history', '岑青守了六年夜灯。', { heard: 'half', sourceKnown: false }],
    ['history sourceKnown=true', 'history', '岑青守了六年夜灯。', { sourceKnown: true }],
    ['history meaningKnown=true', 'history', '岑青守了六年夜灯。', { meaningKnown: true }],
    ['history origin=in-world', 'history', '岑青守了六年夜灯。', { origin: 'in-world' }],
    ['history origin=real-world', 'history', '岑青守了六年夜灯。', { origin: 'real-world' }],
    ['history belief=believes', 'history', '岑青守了六年夜灯。', { belief: 'believes' }],
    ['history belief=doubts', 'history', '岑青守了六年夜灯。', { belief: 'doubts' }],
    ['history belief=rejects', 'history', '岑青守了六年夜灯。', { belief: 'rejects' }],
    ['history debtKind=debt', 'history', '岑青守了六年夜灯。', { debtKind: 'debt' }],
    ['history role=debtor', 'history', '岑青守了六年夜灯。', { role: 'debtor' }],
    ['history counterparty=顾遥', 'history', '岑青守了六年夜灯。', { counterparty: CAST.b }],
    ['history status=done', 'history', '岑青守了六年夜灯。', { status: 'done' }],
    ['history status=claimed', 'history', '岑青守了六年夜灯。', { status: 'claimed' }],
    ['history 实义方向整块', 'history', '岑青守了六年夜灯。', { debtKind: 'debt', role: 'debtor', counterparty: CAST.b, status: 'done' }],
    ['history 实义听闻整块', 'history', '岑青守了六年夜灯。', { heard: 'half', sourceKnown: false, origin: 'in-world', meaningKnown: true, belief: 'rejects' }],
    ['feeling heard=half', 'feeling', '岑青心里有些发紧。', { heard: 'half', sourceKnown: false }],
    ['feeling origin=in-world', 'feeling', '岑青心里有些发紧。', { origin: 'in-world' }],
    ['feeling belief=doubts', 'feeling', '岑青心里有些发紧。', { belief: 'doubts' }],
    ['feeling 实义方向整块', 'feeling', '岑青心里有些发紧。', { debtKind: 'debt', role: 'debtor', counterparty: CAST.b, status: 'done' }],
    ['plan sourceKnown=true', 'plan', '顾遥打算等天亮再走。', { sourceKnown: true }],
    ['plan meaningKnown=true', 'plan', '顾遥打算等天亮再走。', { meaningKnown: true }],
    ['plan debtKind=debt', 'plan', '顾遥打算等天亮再走。', { debtKind: 'debt' }],
    ['plan status=done', 'plan', '顾遥打算等天亮再走。', { status: 'done' }],
    ['plan 实义听闻整块', 'plan', '顾遥打算等天亮再走。', { heard: 'half', sourceKnown: false, origin: 'real-world', meaningKnown: true, belief: 'rejects' }],
    ['doing origin=real-world', 'doing', '顾遥正把旧绳绕上门闩。', { origin: 'real-world' }],
    ['doing belief=believes', 'doing', '顾遥正把旧绳绕上门闩。', { belief: 'believes' }],
    ['doing counterparty=顾遥', 'doing', '顾遥正把旧绳绕上门闩。', { counterparty: CAST.b }],
    ['doing status=claimed', 'doing', '顾遥正把旧绳绕上门闩。', { status: 'claimed' }],
    ['doing role=debtor', 'doing', '顾遥正把旧绳绕上门闩。', { role: 'debtor' }],
    ['doing heard=half', 'doing', '顾遥正把旧绳绕上门闩。', { heard: 'half', sourceKnown: false }],
  ];

  const sayingBase = {
    kind: 'saying', basis: 'rumor', text: '顾遥听人说过一句旧话。',
    heard: 'whole', origin: 'unknown', sourceKnown: false, meaningKnown: false, belief: 'unknown',
  };
  const obligationBase = {
    kind: 'obligation', basis: 'proposal', text: '岑青答应顾遥天亮前守好灯。',
    debtKind: 'promise', role: 'promisor', counterparty: CAST.b, status: 'open',
  };
  const crossCases = [
    // saying 夹带非默认欠付字段
    ['saying debtKind=debt', { ...sayingBase, debtKind: 'debt' }],
    ['saying role=debtor', { ...sayingBase, role: 'debtor' }],
    ['saying counterparty=岑青', { ...sayingBase, counterparty: CAST.a }],
    ['saying status=done', { ...sayingBase, status: 'done' }],
    ['saying status=claimed', { ...sayingBase, status: 'claimed' }],
    ['saying 实义欠付整块', { ...sayingBase, debtKind: 'debt', role: 'debtor', counterparty: CAST.a, status: 'done' }],
    // obligation 夹带非默认说法字段
    ['obligation heard=half', { ...obligationBase, heard: 'half', sourceKnown: false }],
    ['obligation sourceKnown=true', { ...obligationBase, sourceKnown: true }],
    ['obligation meaningKnown=true', { ...obligationBase, meaningKnown: true }],
    ['obligation origin=in-world', { ...obligationBase, origin: 'in-world' }],
    ['obligation origin=real-world', { ...obligationBase, origin: 'real-world' }],
    ['obligation belief=believes', { ...obligationBase, belief: 'believes' }],
    ['obligation belief=doubts', { ...obligationBase, belief: 'doubts' }],
    ['obligation 实义听闻整块', { ...obligationBase, heard: 'half', sourceKnown: false, origin: 'in-world', belief: 'rejects' }],
    // unknown 条目夹带非中性跨类载荷 / 非空 quote
    ['unknown heard=half', { kind: 'unknown', basis: 'unknown', text: '岑青不知道灯油还够不够。', heard: 'half' }],
    ['unknown role=debtor', { kind: 'unknown', basis: 'unknown', text: '岑青不知道灯油还够不够。', role: 'debtor' }],
    ['unknown status=done', { kind: 'unknown', basis: 'unknown', text: '岑青不知道灯油还够不够。', status: 'done' }],
    ['unknown counterparty=顾遥', { kind: 'unknown', basis: 'unknown', text: '岑青不知道灯油还够不够。', counterparty: CAST.b }],
    ['unknown origin=in-world', { kind: 'unknown', basis: 'unknown', text: '岑青不知道灯油还够不够。', origin: 'in-world' }],
    ['unknown 非空 quote', { kind: 'unknown', basis: 'unknown', text: '岑青不知道灯油还够不够。', quote: '原文里的一句话' }],
    // 完整中性壳不得放宽原有的 basis / kind 约束。
    ['全中性壳 history 但 basis=rumor', fullFact('history', '岑青守了六年夜灯。', 'rumor')],
    ['全中性壳 history 但 basis=tradition（非枚举）', fullFact('history', '岑青守了六年夜灯。', 'tradition')],
    ['全中性壳 unknown kind 但 basis=proposal', fullFact('unknown', '岑青不知道灯油还够不够。', 'proposal')],
  ];

  const stage = await makeStage(t);
  const reads = instrumentReads(stage);
  const items = [
    ...factCases.map(([name, kind, text, extra]) => [name, fullFact(kind, text, 'proposal', extra)]),
    ...crossCases,
  ];
  for (const [name, item] of items) {
    // 若值被吞掉，排队的提案确认会让错误实现直接成功——测试可立即抓到。
    stage.host.answer({ selected: [BRIEF_CONFIRM] });
    await expectRejectedWithoutEffects(stage, reads, `完整形状跨类非默认：${name}`,
      () => stage.entry('propose', briefOf([
        { name: CAST.a, life: [item] },
        { name: CAST.b, life: [{ kind: 'history', basis: 'proposal', text: '顾遥在仓房门口理绳。' }] },
      ])), ['entry_scene_invalid']);
    stage.host.answerQueue.length = 0;
  }
  assert.equal(stage.host.asks.length, 0, '跨类非默认值应在问作者前被拒绝');
  assert.equal(stage.starts.length, 0);
  assert.equal(stage.bookRows(), 0);
  assert.deepEqual(await stage.files(), {});
});

/* -------------------------------------------------------------------------- */
/* 11. 部分跨类字段（未构成完整 13 键中性组合）仍保留旧拒绝                       */
/* -------------------------------------------------------------------------- */

test('051 部分跨类字段（未构成完整 13 键中性组合）仍保留旧拒绝，不得按字段逐个放过', async t => {
  const partial = [
    ['history 仅 heard=whole', { kind: 'history', basis: 'proposal', text: '岑青守了六年夜灯。', heard: 'whole' }],
    ['history 仅 sourceKnown=false', { kind: 'history', basis: 'proposal', text: '岑青守了六年夜灯。', sourceKnown: false }],
    ['history 仅 meaningKnown=false', { kind: 'history', basis: 'proposal', text: '岑青守了六年夜灯。', meaningKnown: false }],
    ['history 仅 origin=unknown', { kind: 'history', basis: 'proposal', text: '岑青守了六年夜灯。', origin: 'unknown' }],
    ['history 仅 belief=unknown', { kind: 'history', basis: 'proposal', text: '岑青守了六年夜灯。', belief: 'unknown' }],
    ['history 仅 counterparty=""', { kind: 'history', basis: 'proposal', text: '岑青守了六年夜灯。', counterparty: '' }],
    ['history 仅 status=open', { kind: 'history', basis: 'proposal', text: '岑青守了六年夜灯。', status: 'open' }],
    ['history 仅 debtKind=promise,role=promisor', { kind: 'history', basis: 'proposal', text: '岑青守了六年夜灯。', debtKind: 'promise', role: 'promisor' }],
    ['history 仅中性听闻块（缺欠付块）', {
      kind: 'history', basis: 'proposal', text: '岑青守了六年夜灯。',
      heard: 'whole', origin: 'unknown', sourceKnown: false, meaningKnown: false, belief: 'unknown',
    }],
    ['history 仅中性欠付块（缺听闻块）', {
      kind: 'history', basis: 'proposal', text: '岑青守了六年夜灯。',
      debtKind: 'promise', role: 'promisor', counterparty: '', status: 'open',
    }],
    ['feeling 仅 debtKind=promise', { kind: 'feeling', basis: 'proposal', text: '岑青心里有些发紧。', debtKind: 'promise' }],
    ['plan 仅 heard=whole', { kind: 'plan', basis: 'proposal', text: '顾遥打算等天亮再走。', heard: 'whole' }],
    ['doing 仅 origin=unknown', { kind: 'doing', basis: 'proposal', text: '顾遥正把旧绳绕上门闩。', origin: 'unknown' }],
    ['history 全中性但少一个 status（12 键）', (() => {
      const item = fullFact('history', '岑青守了六年夜灯。', 'proposal');
      delete item.status;
      return item;
    })()],
    ['history 全中性但少一个 counterparty（12 键）', (() => {
      const item = fullFact('history', '岑青守了六年夜灯。', 'proposal');
      delete item.counterparty;
      return item;
    })()],
    ['history 中性块但 role=promisee（含实义方向）', fullFact('history', '岑青守了六年夜灯。', 'proposal', { role: 'promisee' })],
    ['history 中性块但 debtKind=debt,role=creditor（含实义方向）', fullFact('history', '岑青守了六年夜灯。', 'proposal', { debtKind: 'debt', role: 'creditor' })],
  ];

  const stage = await makeStage(t);
  const reads = instrumentReads(stage);
  for (const [name, item] of partial) {
    stage.host.answer({ selected: [BRIEF_CONFIRM] });
    await expectRejectedWithoutEffects(stage, reads, `部分跨类字段：${name}`,
      () => stage.entry('propose', briefOf([
        { name: CAST.a, life: [item] },
        { name: CAST.b, life: [{ kind: 'history', basis: 'proposal', text: '顾遥在仓房门口理绳。' }] },
      ])), ['entry_scene_invalid']);
    stage.host.answerQueue.length = 0;
  }
  assert.equal(stage.host.asks.length, 0);
  assert.equal(stage.starts.length, 0);
});

/* -------------------------------------------------------------------------- */
/* 11b. 无效 kind 的旧拒绝码：Object 原型同名 kind 不得变成 unavailable          */
/* -------------------------------------------------------------------------- */

test('051 无效 kind 的原拒绝码不回退：constructor/toString/__proto__ 等仍是 entry_scene_invalid 且零副作用', async t => {
  const stage = await makeStage(t);
  const reads = instrumentReads(stage);
  for (const kind of ['constructor', 'toString', 'valueOf', 'hasOwnProperty', 'isPrototypeOf', '__proto__']) {
    stage.host.answer({ selected: [BRIEF_CONFIRM] });
    await expectRejectedWithoutEffects(stage, reads, `无效 kind=${kind}（原拒绝码）`,
      () => stage.entry('propose', briefOf([
        { name: CAST.a, life: [{ kind, text: '无效分类的合成文本。', basis: 'proposal' }] },
        { name: CAST.b, life: [{ kind: 'history', basis: 'proposal', text: '顾遥在仓房门口理绳。' }] },
      ])), ['entry_scene_invalid']);
    stage.host.answerQueue.length = 0;
  }
  // 对照：普通未知 kind 一直就是 entry_scene_invalid。
  stage.host.answer({ selected: [BRIEF_CONFIRM] });
  await expectRejectedWithoutEffects(stage, reads, '无效 kind=memory（对照）',
    () => stage.entry('propose', briefOf([
      { name: CAST.a, life: [{ kind: 'memory', text: '无效分类的合成文本。', basis: 'proposal' }] },
      { name: CAST.b, life: [{ kind: 'history', basis: 'proposal', text: '顾遥在仓房门口理绳。' }] },
    ])), ['entry_scene_invalid']);
  stage.host.answerQueue.length = 0;
  assert.equal(stage.host.asks.length, 0, '无效 kind 应在问作者前按旧码拒绝');
});

/* -------------------------------------------------------------------------- */
/* 12. 错人边界                                                                 */
/* -------------------------------------------------------------------------- */

test('051 错人边界：protagonist/reach/actor/deliveries/noticedBy/changes.reach 与 people 不符均拒', async t => {
  // 1) propose：protagonist 不在 people。
  {
    const stage = await makeStage(t);
    const reads = instrumentReads(stage);
    stage.host.answer({ selected: [BRIEF_CONFIRM] });
    await expectRejectedWithoutEffects(stage, reads, 'propose protagonist 不在 people',
      () => stage.entry('propose', briefOf(oralPeopleSparse(), { protagonist: CAST.c })), ['entry_scene_invalid']);
    stage.host.answerQueue.length = 0;
  }
  // 2) propose：reach 指到本场外的人（from 与 to 各一）。
  {
    const stage = await makeStage(t);
    const reads = instrumentReads(stage);
    stage.host.answer({ selected: [BRIEF_CONFIRM] });
    await expectRejectedWithoutEffects(stage, reads, 'propose reach 外人与 to',
      () => stage.entry('propose', briefOf(oralPeopleSparse(), {
        reach: [{ from: CAST.a, to: CAST.c, sight: true, hearing: 'clear' }],
      })), ['entry_scene_invalid']);
    stage.host.answerQueue.length = 0;
    stage.host.answer({ selected: [BRIEF_CONFIRM] });
    await expectRejectedWithoutEffects(stage, reads, 'propose reach 外人与 from',
      () => stage.entry('propose', briefOf(oralPeopleSparse(), {
        reach: [{ from: CAST.c, to: CAST.a, sight: true, hearing: 'clear' }],
      })), ['entry_scene_invalid']);
    stage.host.answerQueue.length = 0;
  }
  // 3) propose：人物姓名重复。
  {
    const stage = await makeStage(t);
    const reads = instrumentReads(stage);
    stage.host.answer({ selected: [BRIEF_CONFIRM] });
    const dup = [{ name: CAST.a, life: [{ kind: 'history', basis: 'proposal', text: '岑青守了六年夜灯。' }] },
      { name: CAST.a, life: [{ kind: 'history', basis: 'proposal', text: '另一个同名的人。' }] }];
    await expectRejectedWithoutEffects(stage, reads, 'propose 人物姓名重复',
      () => stage.entry('propose', briefOf(dup)), ['entry_scene_invalid', 'entry_scene_conflict']);
    stage.host.answerQueue.length = 0;
  }

  // 4a) respond：changes.actor 与候选 actor 不符（稀疏）→ 拒且零第二拍；一次失败即不可重抽。
  {
    const { stage, reads, first } = await firstBeatStage(t);
    const row = first.rows.find(item => item.actor === CAST.a);
    await expectRejectedWithoutEffects(stage, reads, 'respond changes.actor 错人（稀疏）',
      () => stage.entry('respond', {
        selected: [row.ref], deliveries: [],
        changes: [{ ref: row.ref, actor: CAST.b, location: '门外' }],
      }), ['entry_scene_invalid', 'entry_scene_stale', 'entry_scene_conflict']);

    const beforeRetry = await snapshot(stage, reads);
    const retry = await stage.entry('respond', {
      selected: [row.ref], deliveries: [],
      changes: [{ ref: row.ref, actor: CAST.a, location: '门外' }],
    });
    const afterRetry = await snapshot(stage, reads);
    assert.equal(retry.ok, false, '被拒后不得换正确 actor 重抽');
    assert.equal(retry.code, 'entry_scene_conflict', `应保持一次失败即不可重抽：${JSON.stringify(retry).slice(0, 300)}`);
    assertNoNewEffects(stage, beforeRetry, afterRetry, '错人失败后重抽');
  }

  // 4b) 全字段形状下同样不得放宽 changes.actor 校验 → 拒且零第二拍。
  {
    const { stage, reads, first } = await firstBeatStage(t);
    const row = first.rows.find(item => item.actor === CAST.a);
    const badArgs = fullEnvelope('respond', {
      selected: [row.ref], deliveries: [],
      changes: [{ ref: row.ref, actor: CAST.b, location: '门外' }],
    });
    const before = await snapshot(stage, reads);
    const outcome = await attempt(() => stage.call(ENTRY, badArgs));
    const after = await snapshot(stage, reads);
    assertRejected(outcome, 'respond changes.actor 错人（全字段）', ['entry_scene_invalid', 'entry_scene_stale', 'entry_scene_conflict']);
    assertNoNewEffects(stage, before, after, 'respond changes.actor 错人（全字段）');
    assert.equal(stage.starts.length, 2, '全字段错人同样不得派第二拍');
  }

  // 5) respond：deliveries.to 不是本场人。
  {
    const { stage, reads, first } = await firstBeatStage(t);
    const row = first.rows.find(item => item.actor === CAST.a);
    await expectRejectedWithoutEffects(stage, reads, 'respond deliveries.to 错人',
      () => stage.entry('respond', {
        selected: [row.ref],
        deliveries: [{ ref: row.ref, to: CAST.c, channel: 'saw', fragment: A_ACT, recognized: true }],
      }), ['entry_scene_invalid', 'entry_scene_stale', 'entry_scene_conflict']);
    assert.equal(stage.starts.length, 2, 'deliveries 错人不得派第二拍');
  }

  // 6) respond：noticedBy 含变化者本人（不允许自我通知）。
  {
    const { stage, reads, first } = await firstBeatStage(t);
    const row = first.rows.find(item => item.actor === CAST.a);
    await expectRejectedWithoutEffects(stage, reads, 'respond noticedBy 含本人',
      () => stage.entry('respond', {
        selected: [row.ref],
        deliveries: [{ ref: row.ref, to: CAST.b, channel: 'saw', fragment: A_ACT, recognized: true }],
        changes: [{ ref: row.ref, actor: CAST.a, location: '门外', noticedBy: [CAST.a] }],
      }), ['entry_scene_invalid', 'entry_scene_stale', 'entry_scene_conflict']);
    assert.equal(stage.starts.length, 2);
  }

  // 7) respond：noticedBy 含本场外的人。
  {
    const { stage, reads, first } = await firstBeatStage(t);
    const row = first.rows.find(item => item.actor === CAST.a);
    await expectRejectedWithoutEffects(stage, reads, 'respond noticedBy 含外人',
      () => stage.entry('respond', {
        selected: [row.ref],
        deliveries: [{ ref: row.ref, to: CAST.b, channel: 'saw', fragment: A_ACT, recognized: true }],
        changes: [{ ref: row.ref, actor: CAST.a, location: '门外', noticedBy: [CAST.c] }],
      }), ['entry_scene_invalid', 'entry_scene_stale', 'entry_scene_conflict']);
    assert.equal(stage.starts.length, 2);
  }

  // 8) respond：changes.reach 指到本场外的人 → 拒且零第二拍。
  {
    const { stage, reads, first } = await firstBeatStage(t);
    const row = first.rows.find(item => item.actor === CAST.a);
    await expectRejectedWithoutEffects(stage, reads, 'respond changes.reach 错人',
      () => stage.entry('respond', {
        selected: [row.ref], deliveries: [],
        changes: [{ ref: row.ref, actor: CAST.a, reach: [{ from: CAST.a, to: CAST.c, sight: true, hearing: 'clear' }] }],
      }), ['entry_scene_invalid', 'entry_scene_stale', 'entry_scene_conflict']);
    assert.equal(stage.starts.length, 2);
  }
});

/* -------------------------------------------------------------------------- */
/* 13. 时序 / 换会话语境                                                        */
/* -------------------------------------------------------------------------- */

test('051 时序与会话语境：换会话旧 brief 失效原会话仍可用；来源变更后 rehearse stale 零派发', async t => {
  // A. 换会话：旧 brief 不得被另一会话使用，也不得消耗原会话授权；原会话仍能派发。
  {
    const stage = await makeStage(t);
    const reads = instrumentReads(stage);
    stage.actorReply = async packet => (packet.actor === CAST.a ? { outcome: 'act', text: A_ACT } : { outcome: 'silent', text: '' });
    stage.queueConfirm('entry-scene-brief');
    const proposed = await stage.entry('propose', briefOf(oralPeopleSparse()));
    assert.equal(proposed.ok, true, JSON.stringify(proposed));

    const before = await snapshot(stage, reads);
    const otherAgent = stage.agent('s2');
    const other = await stage.entry('rehearse', {}, otherAgent);
    const after = await snapshot(stage, reads);
    assert.equal(other.ok, false, '另一会话不得使用旧 brief');
    assert.equal(other.code, 'entry_scene_stale', `换会话应 stale：${JSON.stringify(other).slice(0, 300)}`);
    assertNoNewEffects(stage, before, after, '换会话 rehearse');
    assert.equal(stage.host.asks.length, 1, '另一会话不得复用/新增作者授权提问');

    stage.queueConfirm('entry-scene-actors');
    const own = await stage.entry('rehearse');
    assert.equal(own.ok, true, `原会话仍应按自己的 brief 成功：${JSON.stringify(own).slice(0, 400)}`);
    assert.equal(stage.starts.length, 2);
    assert.equal(stage.host.asks.length, 2);
  }

  // B. 来源 Markdown 被改：rehearse 判 stale，零派发；重试也不派、不再问演员授权。
  {
    const stage = await markdownStage(t);
    const reads = instrumentReads(stage);
    stage.actorReply = async () => { throw new Error('来源失效不应派演员'); };
    stage.queueReadConfirm();
    stage.queueConfirm('entry-scene-brief');
    const proposed = await stage.entry('propose', mdBrief(mdPeopleSparse()));
    assert.equal(proposed.ok, true, JSON.stringify(proposed));
    assert.equal(stage.host.asks.length, 2);

    await writeFile(join(stage.root, MD_PATH), MD_TEXT_CHANGED, 'utf8');
    const before = await snapshot(stage, reads);
    const stale = await stage.entry('rehearse');
    const after = await snapshot(stage, reads);
    assert.equal(stale.ok, false, '来源变更后 rehearse 必须失败');
    assert.equal(stale.code, 'entry_scene_stale', `应判 stale：${JSON.stringify(stale).slice(0, 300)}`);
    // 复核来源是否已变本就会重读该文件；读取次数不是副作用，其余一概不得新增。
    assertNoNewEffects(stage, before, after, '来源变更 rehearse', ['reads']);
    assert.equal(stage.host.asks.length, 2, '来源变更不得新增演员授权提问');
    assert.equal(stage.starts.length, 0, '来源变更不得派演员');

    const retry = await stage.entry('rehearse');
    assert.equal(retry.ok, false, '重试也不得派发');
    assert.equal(retry.code, 'entry_scene_stale');
    assert.equal(stage.starts.length, 0);
    assert.equal(stage.host.asks.length, 2);
  }
});

/* -------------------------------------------------------------------------- */
/* 14. 两拍上限                                                                 */
/* -------------------------------------------------------------------------- */

test('051 两拍上限：第一拍后重抽与第二拍后新增动作均 conflict，上限 4 次不越界', async t => {
  const { stage, reads, first } = await firstBeatStage(t);
  assert.equal(first.peopleCount, 2);
  assert.equal(first.maxBeats, 2);
  assert.equal(first.maxCalls, 4, '2 人 × 2 拍 = 4 次额外调用上限');
  const rowA = first.rows.find(item => item.actor === CAST.a);
  assert.ok(rowA !== undefined && typeof rowA.ref === 'string');

  // 第一拍后立刻 rehearse = 重抽：conflict，不得新增任何派发。
  {
    const before = await snapshot(stage, reads);
    const reBeats = await stage.entry('rehearse');
    const after = await snapshot(stage, reads);
    assert.equal(reBeats.ok, false, '第一拍后不得再 rehearse 重抽');
    assert.equal(reBeats.code, 'entry_scene_conflict', JSON.stringify(reBeats).slice(0, 300));
    assertNoNewEffects(stage, before, after, '第一拍后重抽');
  }

  const second = await stage.entry('respond', { selected: [rowA.ref], deliveries: [] });
  assert.equal(second.ok, true, `第二拍应成功：${JSON.stringify(second).slice(0, 400)}`);
  assert.equal(stage.starts.length, 4, '第二拍后累计应恰为上限 4 次');
  assert.equal(second.retainable.includes(rowA.ref), true);

  // 第二拍后，新 callId 的 respond 与 rehearse 均不得再派。
  {
    const before = await snapshot(stage, reads);
    const third = await stage.entry('respond', { selected: [rowA.ref], deliveries: [] });
    const after = await snapshot(stage, reads);
    assert.equal(third.ok, false, '第二拍后不得再 respond');
    assert.equal(third.code, 'entry_scene_conflict', JSON.stringify(third).slice(0, 300));
    assertNoNewEffects(stage, before, after, '第三拍 respond');
  }
  {
    const before = await snapshot(stage, reads);
    const extra = await stage.entry('rehearse');
    const after = await snapshot(stage, reads);
    assert.equal(extra.ok, false, '第二拍后不得再 rehearse');
    assert.equal(extra.code, 'entry_scene_conflict', JSON.stringify(extra).slice(0, 300));
    assertNoNewEffects(stage, before, after, '两拍后 rehearse');
  }
  assert.equal(stage.starts.length, 4, '两拍封顶：不得超出 2 人 × 2 拍 = 4 次');
  assert.equal(stage.bookRows(), 0);
  assert.deepEqual(await stage.files(), {}, '两拍全程不得写盘');
});

/* -------------------------------------------------------------------------- */
/* 15. 逐人保留：retainable 只来自明选第一拍外显                                 */
/* -------------------------------------------------------------------------- */

test('051 逐人保留：retainable 只来自明选第一拍外显，未选候选不入 retainable 与后续请求', async t => {
  const { stage, reads, first } = await firstBeatStage(t, {
    people: oralPeopleThree(),
    replies: {
      [CAST.a]: { outcome: 'speak', text: A_SPEAK },
      [CAST.b]: { outcome: 'act', text: A_ACT },
      [CAST.c]: { outcome: 'speak', text: C_LINE },
    },
  });
  assert.equal(stage.starts.length, 3, '第一拍三人各一次');
  assert.deepEqual(first.retainable, [], '第一拍后还没有可保留 ref');

  const rowA = first.rows.find(item => item.actor === CAST.a);
  const rowB = first.rows.find(item => item.actor === CAST.b);
  const rowC = first.rows.find(item => item.actor === CAST.c);
  for (const row of [rowA, rowB, rowC]) assert.ok(row !== undefined && typeof row.ref === 'string');

  const second = await stage.entry('respond', {
    selected: [rowA.ref, rowB.ref], // 不选陆迟（丙）的候选
    deliveries: [{ ref: rowA.ref, to: CAST.c, channel: 'heard', fragment: A_SPEAK, recognized: true }],
  });
  assert.equal(second.ok, true, `三人第二拍应成功：${JSON.stringify(second).slice(0, 500)}`);
  assert.equal(stage.starts.length, 6, '第二拍三人各一次，累计 6 次');

  const retained = [...second.retainable].sort();
  assert.deepEqual(retained, [rowA.ref, rowB.ref].sort(),
    'retainable 只应来自明选的第一拍外显（甲的话与乙的动作），不得混入未选候选或第二拍新行');
  assert.equal(second.retainable.includes(rowC.ref), false, '未选候选（丙的话）不得进入 retainable');
  const secondRefs = new Set(second.rows.map(row => row.ref).filter(ref => typeof ref === 'string'));
  assert.equal(second.retainable.some(ref => secondRefs.has(ref)), false, '第二拍新候选不得进入 retainable');
  assert.equal(second.retainable.every(ref => [rowA.ref, rowB.ref].includes(ref)), true);
  assert.equal(second.retainable.includes(rowB.ref), true, '明选但未转送的乙动作仍属明选外显，应保留');

  // 未选候选不得进入任何人的第二拍请求；只把明选并实际转送的部分给实际接收者。
  const cCall = stage.starts.filter(call => call.actor === CAST.c)[1];
  assert.deepEqual(cCall.packet.perceived, [{ channel: 'heard', fragment: A_SPEAK, recognizedFrom: CAST.a }],
    '丙只应实际收到甲的话并认源');
  assert.equal(cCall.packet.ownOutward, undefined, '丙未选的候选不得成为自己的已发生外显');
  assert.equal(cCall.prompt.includes(C_LINE), false, '未选候选（丙自己的话）不得进入第二拍 prompt');
  assert.equal(cCall.prompt.includes(A_ACT), false, '乙已选但未转送的动作不得被丙看见');
  assert.equal(cCall.perceived, undefined, '公开回执不应泄漏内部 packet');
  for (const call of stage.starts.slice(3)) {
    assert.equal(call.prompt.includes(C_LINE), false, '任何第二拍 prompt 都不得包含未选候选');
  }
  // 乙选了动作但未转送：只在自己的 ownOutward 里，不算被他人看见。
  const bCall = stage.starts.filter(call => call.actor === CAST.b)[1];
  assert.deepEqual(bCall.packet.ownOutward.items, [{ kind: 'did', text: A_ACT }]);
  assert.deepEqual(bCall.packet.perceived, []);
  assert.equal(stage.bookRows(), 0);
  assert.deepEqual(await stage.files(), {});
});

/* -------------------------------------------------------------------------- */
/* 16. 匿名半句与认源边界                                                        */
/* -------------------------------------------------------------------------- */

test('051 匿名半句与认源边界：半听不补全不认源，听清认源才带 recognizedFrom；非法半听/认源拒且不派第二拍', async t => {
  // A. 半听：只保留片段，不补全、不认源（无 recognizedFrom）。
  {
    const { stage, first } = await firstBeatStage(t, { replies: { [CAST.a]: { outcome: 'speak', text: B_SPEAK } } });
    const row = first.rows.find(item => item.actor === CAST.a);
    assert.equal(row.outcome, 'speak');
    const second = await stage.entry('respond', {
      selected: [row.ref],
      deliveries: [{ ref: row.ref, to: CAST.b, channel: 'half_heard', fragment: B_HALF }],
    });
    assert.equal(second.ok, true, `半听转送应允许第二拍：${JSON.stringify(second).slice(0, 400)}`);
    assert.equal(stage.starts.length, 4);
    const bCall = stage.starts.filter(call => call.actor === CAST.b)[1];
    assert.deepEqual(bCall.packet.perceived, [{ channel: 'half_heard', fragment: B_HALF }],
      '半听只留片段，不得补全、不得带来源');
    assert.equal(Object.hasOwn(bCall.packet.perceived[0], 'recognizedFrom'), false, '半听不得认源');
    assert.equal(bCall.prompt.includes('等天亮再说'), false, '半听不得被补成整句');
    assert.equal(bCall.prompt.includes(B_SPEAK), false, '半听请求不得含整句');
    assert.equal(bCall.prompt.includes('recognizedFrom'), false, '半听请求不得出现认源字段');
    assert.equal(second.retainable.includes(row.ref), true, '明选的第一拍外显仍可保留');
  }

  // B. 听清并认源：只有带 recognized:true 的 heard 才带 recognizedFrom。
  {
    const { stage, first } = await firstBeatStage(t, { replies: { [CAST.a]: { outcome: 'speak', text: B_SPEAK } } });
    const row = first.rows.find(item => item.actor === CAST.a);
    const second = await stage.entry('respond', {
      selected: [row.ref],
      deliveries: [{ ref: row.ref, to: CAST.b, channel: 'heard', fragment: B_SPEAK, recognized: true }],
    });
    assert.equal(second.ok, true, `听清认源应允许第二拍：${JSON.stringify(second).slice(0, 400)}`);
    assert.equal(stage.starts.length, 4);
    const bCall = stage.starts.filter(call => call.actor === CAST.b)[1];
    assert.deepEqual(bCall.packet.perceived, [{ channel: 'heard', fragment: B_SPEAK, recognizedFrom: CAST.a }],
      '听清并认源才带 recognizedFrom');
    assert.equal(bCall.prompt.includes(B_SPEAK), true, '完整 heard 片段应进入请求');
    assert.equal(bCall.prompt.includes('recognizedFrom'), true, '认源字段应进入请求');
  }

  // C. 非法：半听却认源；半听补成整句；heard 片段不是原话。均 fail-closed、零第二拍、不能重抽、不写盘。
  const badDeliveries = [
    ['半听却认源', { channel: 'half_heard', fragment: B_HALF, recognized: true }],
    ['半听补成整句', { channel: 'half_heard', fragment: B_SPEAK }],
    ['heard 片段不是原话', { channel: 'heard', fragment: '灯芯别剪得太短。' }],
  ];
  for (const [name, delivery] of badDeliveries) {
    const { stage, reads, first } = await firstBeatStage(t, { replies: { [CAST.a]: { outcome: 'speak', text: B_SPEAK } } });
    const row = first.rows.find(item => item.actor === CAST.a);
    const rejected = await expectRejectedWithoutEffects(stage, reads, `非法转送：${name}`,
      () => stage.entry('respond', {
        selected: [row.ref],
        deliveries: [{ ref: row.ref, to: CAST.b, ...delivery }],
      }), ['entry_scene_invalid', 'entry_scene_stale', 'entry_scene_conflict']);
    assert.equal(stage.starts.length, 2, `${name}：不得派第二拍`);
    assert.equal(stage.prompts.length, 2, `${name}：不得新增 prompt`);
    assert.equal(stage.resolveCalls.length, rejected.before.resolves, `${name}：不得新增模型调用配置（付费）`);
    assert.equal(stage.bookRows(), 0, `${name}：不得建书位`);
    assert.deepEqual(await stage.files(), {}, `${name}：不得写盘`);

    // 被拒后不能换一份合法名单重抽。
    const retry = await stage.entry('respond', {
      selected: [row.ref],
      deliveries: [{ ref: row.ref, to: CAST.b, channel: 'heard', fragment: B_SPEAK }],
    });
    assert.equal(retry.ok, false, `${name}：被拒后不能重抽`);
    assert.equal(stage.starts.length, 2, `${name}：重抽仍零新增派发`);
  }
});

/* -------------------------------------------------------------------------- */
/* 17. 演员失败不自动重试 / 不补位                                               */
/* -------------------------------------------------------------------------- */

test('051 演员失败单次不重试不补位：每人恰一次 startActivation，failed 行不冒充沉默，重抽 conflict', async t => {
  const stage = await makeStage(t);
  const reads = instrumentReads(stage);
  stage.actorReply = async packet => (packet.actor === CAST.a
    ? { __stopReason: 'error', __structured: undefined }
    : { outcome: 'silent', text: '' });
  stage.queueConfirm('entry-scene-brief');
  const proposed = await stage.entry('propose', briefOf(oralPeopleSparse()));
  assert.equal(proposed.ok, true, JSON.stringify(proposed));
  stage.queueConfirm('entry-scene-actors');

  const resolvesBeforeFirst = stage.resolveCalls.length;
  const first = await stage.entry('rehearse');
  assert.equal(first.ok, true, `部分演员失败仍应返回可核第一拍：${JSON.stringify(first).slice(0, 500)}`);
  assert.equal(stage.starts.length, 2, '失败不重试：两人各恰一次 startActivation');
  assert.equal(stage.starts.filter(call => call.actor === CAST.a).length, 1);
  assert.equal(stage.starts.filter(call => call.actor === CAST.b).length, 1);
  assert.equal(stage.resolveCalls.length >= resolvesBeforeFirst + 1, true, '第一拍应确实进行过模型配置解析');
  const rowA = first.rows.find(item => item.actor === CAST.a);
  assert.ok(rowA !== undefined, '应有岑青的回执行');
  assert.equal(rowA.state, 'failed', `错误回包应记 failed 而不是 silent：${JSON.stringify(rowA)}`);
  assert.equal(Object.hasOwn(rowA, 'ref'), false, '失败行不得有候选 ref');
  assert.equal(Object.hasOwn(rowA, 'text'), false, '失败行不得有文本');
  assert.equal(first.rows.find(item => item.actor === CAST.b).state, 'silent', '正常沉默者应仍为 silent');
  assert.deepEqual(first.retainable, [], '失败不得冒充可保留外显');

  // 重抽不得补发/重试；不写盘不建书位。
  const before = await snapshot(stage, reads);
  const again = await stage.entry('rehearse');
  const after = await snapshot(stage, reads);
  assert.equal(again.ok, false, '失败后不能重抽');
  assert.equal(again.code, 'entry_scene_conflict', JSON.stringify(again).slice(0, 300));
  assertNoNewEffects(stage, before, after, '演员失败后重抽');
  assert.equal(stage.starts.length, 2);
  assert.equal(stage.bookRows(), 0);
  assert.deepEqual(await stage.files(), {}, '演员失败也不得写盘');
});

/* -------------------------------------------------------------------------- */
/* 18. 许可 / 确认 / 派发边界                                                    */
/* -------------------------------------------------------------------------- */

test('051 许可/确认边界：读许可拒绝不读源、提案确认拒绝不建场、演员确认拒绝不派发（稀疏/全字段）', async t => {
  async function readDeclined(full) {
    const stage = await markdownStage(t);
    const reads = instrumentReads(stage);
    stage.queueReadCancel();
    const args = full ? fullEnvelope('propose', mdBrief(mdPeopleFull())) : { action: 'propose', ...mdBrief(mdPeopleSparse()) };
    const proposed = await stage.call(ENTRY, args);
    assert.equal(proposed.ok, false, `${full ? '全字段' : '稀疏'}读许可拒答应失败：${JSON.stringify(proposed).slice(0, 400)}`);
    assert.equal(proposed.code, 'entry_scene_declined', JSON.stringify(proposed).slice(0, 300));
    assert.deepEqual(stage.asksIds(), ['entry-scene-read'], '只应问过读许可一次');
    assert.equal(reads.length, 0, '拒绝读许可后绝不得 readText');
    assert.equal(stage.starts.length, 0);
    assert.equal(stage.bookRows(), 0);
    assert.deepEqual(await stage.files(), { [MD_PATH]: MD_TEXT }, '不得写盘');
    const rehearse = await stage.entry('rehearse');
    assert.equal(rehearse.ok, false, '拒答后不得留下可 rehearse 的场');
    assert.equal(rehearse.code, 'entry_scene_stale');
    assert.equal(stage.starts.length, 0);
  }

  async function briefDeclined(full) {
    const stage = await markdownStage(t);
    const reads = instrumentReads(stage);
    stage.queueReadConfirm();
    stage.queueCancel('entry-scene-brief');
    const args = full ? fullEnvelope('propose', mdBrief(mdPeopleFull())) : { action: 'propose', ...mdBrief(mdPeopleSparse()) };
    const proposed = await stage.call(ENTRY, args);
    assert.equal(proposed.ok, false, `${full ? '全字段' : '稀疏'}提案确认拒答应失败：${JSON.stringify(proposed).slice(0, 400)}`);
    assert.equal(proposed.code, 'entry_scene_declined', JSON.stringify(proposed).slice(0, 300));
    assert.deepEqual(stage.asksIds(), ['entry-scene-read', 'entry-scene-brief'], '应有读许可+提案确认两问');
    assert.equal(reads.length >= 1, true, '同意只读后才读源');
    assert.equal(stage.starts.length, 0, '提案确认拒答不得派演员');
    assert.equal(stage.bookRows(), 0);
    const rehearse = await stage.entry('rehearse');
    assert.equal(rehearse.ok, false, '拒答不得留下可 rehearse 的场');
    assert.equal(rehearse.code, 'entry_scene_stale');
    assert.equal(stage.starts.length, 0);
  }

  async function actorsDeclined(full) {
    const stage = await markdownStage(t);
    stage.queueReadConfirm();
    stage.queueConfirm('entry-scene-brief');
    const args = full ? fullEnvelope('propose', mdBrief(mdPeopleFull())) : { action: 'propose', ...mdBrief(mdPeopleSparse()) };
    const proposed = await stage.call(ENTRY, args);
    assert.equal(proposed.ok, true, `${full ? '全字段' : '稀疏'}提案应成功：${JSON.stringify(proposed).slice(0, 400)}`);
    stage.queueCancel('entry-scene-actors');
    const declined = await stage.call(ENTRY, full ? fullEnvelope('rehearse') : { action: 'rehearse' });
    assert.equal(declined.ok, false, '拒答演员确认不得派发');
    assert.equal(declined.code, 'entry_scene_declined', JSON.stringify(declined).slice(0, 300));
    assert.equal(stage.starts.length, 0, '拒答演员确认后零 startActivation');
    assert.equal(stage.host.asks.length, 3, '应问过读许可/提案确认/演员确认');
    assert.deepEqual(await stage.files(), { [MD_PATH]: MD_TEXT }, '拒答不得写盘');
    // 拒答不消耗第一拍：重新取得演员确认后仍应可以派发一次。
    stage.queueConfirm('entry-scene-actors');
    const retried = await stage.call(ENTRY, full ? fullEnvelope('rehearse') : { action: 'rehearse' });
    assert.equal(retried.ok, true, `${full ? '全字段' : '稀疏'}拒答后重试应成功：${JSON.stringify(retried).slice(0, 400)}`);
    assert.equal(stage.starts.length, 2);
    assert.equal(stage.host.asks.length, 4);
  }

  for (const full of [false, true]) {
    await readDeclined(full);
    await briefDeclined(full);
    await actorsDeclined(full);
  }
});

/* -------------------------------------------------------------------------- */
/* 19. 失败单次不得自动重试/派发/降级独写/写盘                                    */
/* -------------------------------------------------------------------------- */

test('051 失败单次不自动重试/派发/降级独写：引文失败零派发零写盘零脏状态，render 不回显坏引文', async t => {
  const stage = await markdownStage(t);
  const reads = instrumentReads(stage);
  const before = await snapshot(stage, reads);
  const badQuote = '这不是原文里的一句话。';
  const badPeople = mdPeopleSparse();
  badPeople[0].life[0] = { kind: 'history', basis: 'fixed', text: '岑青守了六年夜灯。', quote: badQuote };

  stage.queueReadConfirm();
  const proposed = await stage.entry('propose', mdBrief(badPeople));
  const after = await snapshot(stage, reads);
  assert.equal(proposed.ok, false, `坏引文必须拒绝：${JSON.stringify(proposed).slice(0, 400)}`);
  assert.equal(proposed.code, 'entry_scene_invalid', JSON.stringify(proposed).slice(0, 300));
  assert.equal(after.asks, before.asks + 1, '只应新增一次读许可提问（按现有契约，引文核对在读许可之后）');
  assert.deepEqual(stage.asksIds(), ['entry-scene-read'], '绝不得进入提案确认问题');
  assert.equal(reads.length >= 1, true, '同意只读后会读源并核对引文');
  assert.equal(after.starts, before.starts, '引文失败不得派发演员');
  assert.equal(after.prompts, before.prompts, '引文失败不得产生 prompt');
  assert.equal(after.replies, before.replies, '引文失败不得产生演员回包');
  assert.equal(after.resolves, before.resolves, '引文失败不得产生模型配置解析（不付费）');
  assert.equal(after.queue, before.queue, '读许可答案已按契约消耗；不得再排队任何自动重试');
  assert.equal(after.bookRows, before.bookRows, '不得建书位');
  assert.equal(after.files, before.files, '不得写盘或改动来源 Markdown');

  // 失败单次留下的账本：本次工具调用 + 已答的读许可；不得有自动重试/派发/付费/其他工具。
  const newLedger = stage.ledger.slice(before.ledger);
  const kinds = newLedger.map(entry => entry.kind).sort();
  assert.deepEqual(kinds, ['authorAnswer', 'tool'], `失败单次只应留下本次调用与既有读许可应答：${JSON.stringify(newLedger)}`);
  assert.deepEqual(newLedger.filter(entry => entry.kind === 'tool').map(entry => entry.name), [ENTRY],
    '失败后不得自动降级调用旧首章/续章/进度/独写工具');
  assert.equal(newLedger.some(entry => ['resolveCallConfig', 'startActivation', 'actorReply', 'progressCommit'].includes(entry.kind)), false,
    '失败不得自动重试、派发、付费或写进度');
  assert.equal(stage.ledger.filter(entry => entry.kind === 'tool').every(entry => entry.name === ENTRY), true,
    '全程只应调用 writing_entry_scene，不得自动改走独写');

  // 失败后不得留下可继续/可重试的脏状态：即便排好演员授权，rehearse 也只会 stale 且不消耗该答案。
  stage.host.answer({ selected: [ACTORS_CONFIRM] });
  const beforeRehearse = await snapshot(stage, reads);
  const rehearse = await stage.entry('rehearse');
  const afterRehearse = await snapshot(stage, reads);
  assert.equal(rehearse.ok, false, '引文失败后不得有可 rehearse 的场');
  assert.equal(rehearse.code, 'entry_scene_stale', JSON.stringify(rehearse).slice(0, 300));
  assertNoNewEffects(stage, beforeRehearse, afterRehearse, '引文失败后 rehearse');
  assert.equal(stage.host.answerQueue.length, 1, '不得消费任何本应为自动重试准备的授权');
  stage.host.answerQueue.length = 0;

  // 失败回执与 render 不得回显坏引文或原文；不得暗示已进入确认/派发。
  const rendered = stage.renderEntry({ action: 'propose' }, proposed);
  assert.equal(JSON.stringify(proposed).includes(badQuote), false, '失败回执不得回显坏引文');
  assert.equal(rendered.includes(badQuote), false, '作者可见 render 不得回显坏引文');
  assert.equal(JSON.stringify(proposed).includes(MD_QUOTE.aHistory), false, '失败回执不得 dump 原文');
  assert.equal(rendered.includes(MD_QUOTE.aHistory), false, 'render 不得 dump 原文');
  assert.equal(stage.host.asks.length, 1, '全程不得出现提案确认/演员确认');
});
