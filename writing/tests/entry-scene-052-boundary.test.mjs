/**
 * 0.2.52 返修｜writing_entry_scene 普通入口的拒绝边界与后续动作（成员 boundary-052）。
 *
 * 只经普通 apply（普通写作四开关 + entryScene:true）注册出的真实 writing_entry_scene
 * execute 入口；不 import 生产内部模块，不调用内部函数。宿主、材料、回包全部在本文件内
 * 合成与脱敏，非作品正文，不联网、不调用真实模型；临时工作区由既有 support 夹具创建并清理。
 *
 * 本文件只覆盖「拒绝边界与后续动作」：
 *  R1  初始红：新 13 键全字段组合（debt/debtor）经 Markdown 普通 propose 应过读许可与提案
 *      确认，并走完 rehearse→respond 两拍与 discard（当前未改动树在 heard 处被拒即本次红）。
 *  B1  两项单改反例（debt+promisor / promise+debtor）、缺一个字段、局部跨类块、旧错配
 *      （debt/creditor、promise/promisee）、未声明键仍拒，且 0 提问/0 读/0 派发/0 写盘。
 *  B2  非空 counterparty、status=done/claimed（即使 debt/debtor 配对）、实义听闻/债务/承诺
 *      整块、history basis=rumor、obligation 空 counterparty 等仍拒且零副作用。
 *  B3  真实 obligation（promise/promisor、debt/debtor、debt/creditor、promise/promisee 带
 *      非空对手方）与真实 saying（rumor + 实义听闻）仍生效并如实投给对应演员；拒绝不污染。
 *  B4  权限边界：新组合下拒读许可 / 拒提案确认 / 拒演员确认均不越权、不派发、不写盘、
 *      无自动重试/无降级独写；拒绝后普通入口仍可用。
 *  F1  新组合 propose 成功后与旧组合、稀疏的七类 life 全链逐段一致（含 packet/prompt/两拍）。
 *  F2  新组合同 callId 重放只问一次、不同指纹/换动作 conflict、不污染状态；拒绝不阻断入口。
 *  F3  空 life 条目保持合法（不全局禁空）。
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
/* 合成夹具（全部非作品材料）                                                   */
/* -------------------------------------------------------------------------- */

const CAST = Object.freeze({ a: '阿岚', b: '阿砚' });
const AT = '合成夜·初更';
const PLACE = '旧仓房灯下';
const OWNER = '作者口述·合成052';
const CUTOFF = '初更前·合成052';
const LOCKED = Object.freeze(['主角只能留在旧仓房']);
const RESERVED = Object.freeze(['后舱暗格留给下一回再交代']);

const A_ACT = '把灯移到门边。';

const HIST = '阿岚在旧仓房守了六年夜灯。';
const FEEL = '阿岚心里有些发紧。';
const PLAN = '阿岚打算天亮后去修门。';
const DOING = '阿岚正在拨灯芯。';
const SAY_WHOLE = '阿岚听人说今夜会起雾。';
const SAY_HALF = '阿岚只听到半句：灯油怕是见底了。';
const PROMISE_TEXT = '阿岚答应替阿砚守门。';
const DEBT_TEXT = '阿岚欠阿砚一笔修灯钱。';
const UNKNOWN_TEXT = '阿岚不确定灯油还够不够。';

const MD_PATH = '资料/旧仓房灯下.md';
const MD_QUOTE = Object.freeze({
  aHistory: '阿岚在旧仓房守了六年夜灯。',
  bHistory: '阿砚在仓房门口整理旧绳。',
  aDoing: '阿岚把灯芯拨亮了一分。',
  bDoing: '阿砚把旧绳绕在门闩上。',
});
const MD_TEXT = [
  '# 旧仓房灯下',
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

/**
 * 13 个已声明 life 字段（kind/text/basis/quote + 9 个跨类字段）。
 * 旧中性组合：heard=whole; origin=unknown; sourceKnown=false; meaningKnown=false;
 * belief=unknown; debtKind=promise; role=promisor; counterparty=""; status=open。
 * 新中性组合只把 debtKind/role 换成 debt/debtor，其余 7 个取值相同。
 */
const LIFE_FIELDS_13 = Object.freeze([
  'kind', 'text', 'basis', 'quote', 'heard', 'origin', 'sourceKnown', 'meaningKnown',
  'belief', 'debtKind', 'role', 'counterparty', 'status',
].sort());
const NEUTRAL_VALUES = Object.freeze({
  heard: 'whole',
  origin: 'unknown',
  sourceKnown: false,
  meaningKnown: false,
  belief: 'unknown',
  counterparty: '',
  status: 'open',
});
const OLD_PAIR = Object.freeze({ debtKind: 'promise', role: 'promisor' });
const NEW_PAIR = Object.freeze({ debtKind: 'debt', role: 'debtor' });

const TOP_MD_15 = Object.freeze([
  'action', 'projectDir', 'sourcePath', 'owner', 'cutoff', 'at', 'place', 'protagonist',
  'locked', 'reserved', 'people', 'reach', 'selected', 'deliveries', 'changes',
].sort());
const TOP_ORAL_14 = Object.freeze(TOP_MD_15.filter(key => key !== 'sourcePath'));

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

function oralBriefOf(people) {
  return { ...baseLabels(), people };
}

function mdBrief(people) {
  return { sourcePath: MD_PATH, ...baseLabels(), people };
}

/** 普通注册 schema 的 15 个顶层键：不适用项按空占位给出（sourcePath 空串只用于非 propose）。 */
function mdEnvelope(action, fields = {}) {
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

/** 口头全字段信封：14 个顶层键，故意不带 sourcePath（sourcePath="" 仍是旧契约拒绝）。 */
function oralEnvelope(action, fields = {}) {
  const { sourcePath: _sourcePath, ...rest } = mdEnvelope(action, fields);
  return rest;
}

/** 事实条目的完整 13 键新中性壳（debt/debtor）；extra 可覆盖成反例或实义块。 */
function fullFactNew(kind, text, basis, extra = {}) {
  return { kind, text, basis, quote: '', ...NEUTRAL_VALUES, ...NEW_PAIR, ...extra };
}

/** 事实条目的完整 13 键旧中性壳（promise/promisor）。 */
function fullFactOld(kind, text, basis, extra = {}) {
  return { kind, text, basis, quote: '', ...NEUTRAL_VALUES, ...OLD_PAIR, ...extra };
}

/** saying 的完整 13 键壳：实义听闻保留，跨类欠付块按给定配对填中性占位。 */
function sayingFull(pair, extra = {}) {
  return {
    kind: 'saying',
    basis: 'rumor',
    text: SAY_WHOLE,
    heard: 'whole',
    origin: 'in-world',
    sourceKnown: false,
    meaningKnown: false,
    belief: 'doubts',
    quote: '',
    debtKind: pair.debtKind,
    role: pair.role,
    counterparty: '',
    status: 'open',
    ...extra,
  };
}

/** obligation 的完整 13 键壳：真实债务/承诺字段保留，听闻块按中性占位。 */
function obligationFull(debtKind, role, extra = {}) {
  return {
    kind: 'obligation',
    basis: 'proposal',
    text: PROMISE_TEXT,
    quote: '',
    heard: 'whole',
    origin: 'unknown',
    sourceKnown: false,
    meaningKnown: false,
    belief: 'unknown',
    debtKind,
    role,
    counterparty: CAST.b,
    status: 'open',
    ...extra,
  };
}

function unknownFullNew(extra = {}) {
  return {
    kind: 'unknown',
    basis: 'unknown',
    text: UNKNOWN_TEXT,
    quote: '',
    ...NEUTRAL_VALUES,
    ...NEW_PAIR,
    ...extra,
  };
}

function unknownFullOld(extra = {}) {
  return {
    kind: 'unknown',
    basis: 'unknown',
    text: UNKNOWN_TEXT,
    quote: '',
    ...NEUTRAL_VALUES,
    ...OLD_PAIR,
    ...extra,
  };
}

/** 把稀疏条目补成完整 13 键全字段壳（新/旧配对）；用于三形状等价对照。 */
function toFull13(item, pair) {
  const quote = Object.hasOwn(item, 'quote') ? item.quote : '';
  if (item.kind === 'saying') {
    return {
      kind: 'saying',
      text: item.text,
      basis: item.basis,
      quote,
      heard: item.heard,
      origin: item.origin,
      sourceKnown: item.sourceKnown,
      meaningKnown: item.meaningKnown,
      belief: item.belief ?? 'unknown',
      debtKind: pair.debtKind,
      role: pair.role,
      counterparty: '',
      status: 'open',
    };
  }
  if (item.kind === 'obligation') {
    return {
      ...item,
      quote,
      heard: 'whole',
      origin: 'unknown',
      sourceKnown: false,
      meaningKnown: false,
      belief: 'unknown',
    };
  }
  // history / feeling / plan / doing / unknown：事实与未知的跨类块全为中性占位。
  return { ...item, quote, ...NEUTRAL_VALUES, ...pair };
}

function assertFull13(item, label) {
  assert.deepEqual(Object.keys(item).sort(), [...LIFE_FIELDS_13],
    `${label}：完整全字段形状应恰为 13 个已声明键，实得 ${JSON.stringify(Object.keys(item).sort())}`);
}

function without(item, key) {
  const copy = { ...item };
  delete copy[key];
  return copy;
}

/** Markdown 两人场：每条事实均为完整 13 键新中性组合（debt/debtor），fixed 带逐字引文。 */
function mdPeopleNew() {
  return [
    {
      name: CAST.a,
      life: [
        fullFactNew('history', MD_QUOTE.aHistory, 'fixed', { quote: MD_QUOTE.aHistory }),
        fullFactNew('feeling', FEEL, 'proposal'),
        fullFactNew('doing', MD_QUOTE.aDoing, 'fixed', { quote: MD_QUOTE.aDoing }),
      ],
    },
    {
      name: CAST.b,
      life: [
        fullFactNew('history', MD_QUOTE.bHistory, 'fixed', { quote: MD_QUOTE.bHistory }),
        fullFactNew('plan', '阿砚打算等天亮再走。', 'proposal'),
        fullFactNew('doing', MD_QUOTE.bDoing, 'fixed', { quote: MD_QUOTE.bDoing }),
      ],
    },
  ];
}

/** 两人口头场的 7 类稀疏生活：4 事实 + 2 说法（whole/half）+ 2 真实 obligation + 1 未知。 */
const SEVEN_SPARSE_A = Object.freeze([
  { kind: 'history', basis: 'proposal', text: HIST },
  { kind: 'feeling', basis: 'proposal', text: FEEL },
  { kind: 'plan', basis: 'proposal', text: PLAN },
  { kind: 'doing', basis: 'proposal', text: DOING },
  {
    kind: 'saying', basis: 'rumor', text: SAY_WHOLE,
    heard: 'whole', origin: 'in-world', sourceKnown: false, meaningKnown: false, belief: 'doubts',
  },
  {
    kind: 'saying', basis: 'rumor', text: SAY_HALF,
    heard: 'half', origin: 'unknown', sourceKnown: false, meaningKnown: false,
  },
  {
    kind: 'obligation', basis: 'proposal', text: PROMISE_TEXT,
    debtKind: 'promise', role: 'promisor', counterparty: CAST.b, status: 'open',
  },
  {
    kind: 'obligation', basis: 'proposal', text: DEBT_TEXT,
    debtKind: 'debt', role: 'debtor', counterparty: CAST.b, status: 'open',
  },
  { kind: 'unknown', basis: 'unknown', text: UNKNOWN_TEXT },
]);

/* -------------------------------------------------------------------------- */
/* 通用探针与断言工具（与 051 boundary 同口径，不依赖其内部测试或辅助函数）        */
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

/**
 * 失败单次不得新增提问/读取/派发/回包/解析/书位/写盘。
 * tool=true 时只允许留下本次 writing_entry_scene 的工具账本；raw 直调时账本不得变化。
 */
function assertNoNewEffects(stage, before, after, label, options = {}) {
  const { ignore = [], tool = true } = options;
  for (const key of ['asks', 'starts', 'prompts', 'replies', 'resolves', 'reads', 'queue', 'bookRows', 'files']) {
    if (ignore.includes(key)) continue;
    assert.equal(after[key], before[key],
      `${label}：失败单次不得改变 ${key}；before=${String(before[key]).slice(0, 160)} after=${String(after[key]).slice(0, 160)}`);
  }
  const newLedger = stage.ledger.slice(before.ledger);
  if (tool) {
    assert.deepEqual(newLedger.map(entry => entry.kind), ['tool'],
      `${label}：失败单次只应留下本次 writing_entry_scene 调用：${JSON.stringify(newLedger).slice(0, 500)}`);
    assert.equal(newLedger[0]?.name, ENTRY, `${label}：留下的工具记录应是 writing_entry_scene`);
  } else {
    assert.equal(after.ledger, before.ledger,
      `${label}：raw 调用失败不得留下额外工具/授权/派发账本；before=${before.ledger} after=${after.ledger}`);
  }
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

function rejectionText(outcome) {
  if (outcome.threw) {
    return `threw ${String(outcome.error?.name ?? 'Error')}: ${String(outcome.error?.message ?? '')}`;
  }
  return `${String(outcome.value?.code ?? '')}: ${String(outcome.value?.message ?? '')}`;
}

/** 失败调用必须发生在任何提问/读源/派发/写盘之外。 */
async function expectRejectedWithoutEffects(stage, reads, label, call, codes) {
  const before = await snapshot(stage, reads);
  const outcome = await attempt(call);
  const after = await snapshot(stage, reads);
  assertRejected(outcome, label, codes);
  assertNoNewEffects(stage, before, after, label);
  return { outcome, before, after };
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
/* R1. 初始红：新 13 键全字段组合（debt/debtor）Markdown 普通入口                 */
/* -------------------------------------------------------------------------- */

test('052-R1 初始红｜新 13 键全字段组合（debt/debtor）的 Markdown 普通 propose 应过读许可与提案确认，并走完两拍与 discard', async t => {
  const stage = await markdownStage(t);
  const reads = instrumentReads(stage);
  stage.actorReply = async packet => (packet.actor === CAST.a
    ? { outcome: 'act', text: A_ACT }
    : { outcome: 'silent', text: '' });

  const peopleNew = mdPeopleNew();
  for (const [personIndex, person] of peopleNew.entries()) {
    for (const [itemIndex, item] of person.life.entries()) {
      assertFull13(item, `052-R1 人物 ${personIndex + 1} 第 ${itemIndex + 1} 条 life`);
    }
  }
  const args = mdEnvelope('propose', mdBrief(peopleNew));
  assert.deepEqual(Object.keys(args).sort(), [...TOP_MD_15], 'propose 顶层应为 15 键全信封');

  stage.queueReadConfirm();
  stage.queueConfirm('entry-scene-brief');
  const before = await snapshot(stage, reads);
  const proposed = await stage.entry('propose', args);
  const after = await snapshot(stage, reads);
  // 红证据：未改动树在 heard 处先拒。原始回执与「0 提问/0 读取/0 派发/0 写盘」事实一并留存。
  t.diagnostic(`[052-R1] raw propose = ${JSON.stringify(proposed)}`);
  t.diagnostic(`[052-R1] effects before=${JSON.stringify(before)} after=${JSON.stringify(after)}`);
  assert.equal(proposed.ok, true,
    `新全字段 debt/debtor 组合应被普通入口接纳；raw=${JSON.stringify(proposed)}；effects=${JSON.stringify({ before, after })}`);

  // 实际进入读许可与提案确认（不是只看 isError）：确有读源、恰两问、尚未派发/写盘。
  assert.equal(proposed.formalStateWritten, false, 'propose 不得写正式状态');
  assert.equal(proposed.source.kind, 'markdown', 'Markdown 路径来源应为 markdown');
  assert.equal(proposed.source.path, MD_PATH);
  assert.equal(proposed.peopleCount, 2);
  assert.equal(proposed.maxBeats, 2);
  assert.equal(proposed.maxCalls, 4);
  assert.deepEqual(proposed.basisCounts, { fixed: 4, proposal: 2, rumor: 0, unknown: 0 });
  assert.deepEqual(proposed.cast, [
    { name: CAST.a, doing: '阿岚把灯芯拨亮了一分。' },
    { name: CAST.b, doing: '阿砚把旧绳绕在门闩上。' },
  ]);
  assert.deepEqual(stage.asksIds(), ['entry-scene-read', 'entry-scene-brief'], '应恰有读许可与提案确认两问');
  assert.equal(reads.length >= 1, true, '同意只读后必须真实 readText 来源');
  assert.equal(stage.starts.length, 0, '提案确认完成时仍未派发演员');
  assert.equal(stage.prompts.length, 0);
  assert.equal(stage.bookRows(), 0);
  assert.deepEqual(await stage.files(), { [MD_PATH]: MD_TEXT }, '只应有来源 Markdown，propose 不写盘不改源');
  assert.deepEqual(stage.answers, [
    { questionId: 'entry-scene-read', selected: READ_CONFIRM },
    { questionId: 'entry-scene-brief', selected: BRIEF_CONFIRM },
  ], '两问都应有真实作者确认授权');

  const askRead = singleQuestion(stage.host.asks[0]);
  const askBrief = singleQuestion(stage.host.asks[1]);
  assert.deepEqual(labelsOf(askRead), [READ_CONFIRM, CANCEL]);
  assert.deepEqual(labelsOf(askBrief), [BRIEF_CONFIRM, CANCEL]);
  for (const text of [MD_QUOTE.aHistory, MD_QUOTE.bHistory, MD_QUOTE.aDoing, MD_QUOTE.bDoing, FEEL, '阿砚打算等天亮再走。']) {
    assert.equal(askBrief.detail.includes(text), true, `提案确认 detail 应展示逐条内容：${text}`);
  }
  for (const token of [
    '说法属性：', '方向与状态：', 'heard=', 'debtKind=', 'role=', 'counterparty=', 'status=',
    'belief=', 'origin=', 'sourceKnown=', 'meaningKnown=', '引文：「」',
  ]) {
    assert.equal(askBrief.detail.includes(token), false, `中性跨类默认不得进入提案确认 detail（${token}）`);
  }

  // 第一拍：作者另一次演员确认后才派发；逐人只拿到自己的材料。
  stage.queueConfirm('entry-scene-actors');
  const first = await stage.entry('rehearse', mdEnvelope('rehearse'));
  assert.equal(first.ok, true, `新组合第一拍应成功：${JSON.stringify(first).slice(0, 700)}`);
  assert.equal(first.briefId, proposed.briefId, '第一拍应沿用本场 briefId');
  assert.equal(stage.starts.length, 2, '第一拍只应唤醒本场两人各一次');
  assert.deepEqual(stage.starts.map(call => call.actor), [CAST.a, CAST.b]);
  assert.equal(first.dispatched, 2);
  assert.deepEqual(first.dispatch, {
    runtimeEntered: 2, hostStartAttempts: 2, hostStarted: 2, hostStartUnknown: 0,
    hostSend: 'unknown', billed: 'unknown',
  });
  assert.deepEqual(first.retainable, []);
  const rowA = first.rows.find(row => row.actor === CAST.a);
  assert.ok(rowA !== undefined && typeof rowA.ref === 'string', '第一拍应有阿岚候选 ref');
  assert.equal(rowA.state, 'candidate');
  assert.equal(rowA.outcome, 'act');
  assert.equal(first.rows.find(row => row.actor === CAST.b)?.state, 'silent', '正常沉默者应仍为 silent');

  const lifeA = stage.starts[0].packet.entryLife;
  assert.deepEqual(lifeA.history, [{ text: MD_QUOTE.aHistory, basis: 'fixed' }], 'history 不得被 heard 壳吞掉或混入跨类字段');
  assert.deepEqual(lifeA.feelings, [{ text: FEEL, basis: 'proposal' }]);
  assert.deepEqual(lifeA.plans, []);
  assert.deepEqual(lifeA.doing, [{ text: MD_QUOTE.aDoing, basis: 'fixed' }]);
  assert.deepEqual(lifeA.sayings, [], '事实条目不得被归成 saying');
  assert.deepEqual(lifeA.obligations, [], '事实条目不得被归成 obligation（不得产生伪债务/伪承诺）');
  assert.deepEqual(lifeA.unknowns, []);
  for (const bucket of ['history', 'feelings', 'plans', 'doing']) {
    for (const item of lifeA[bucket]) {
      assert.deepEqual(Object.keys(item).sort(), ['basis', 'text'],
        `事实条目进入演员包时只能有 text/basis：${JSON.stringify(item)}`);
    }
  }
  const lifeB = stage.starts[1].packet.entryLife;
  assert.deepEqual(lifeB.history, [{ text: MD_QUOTE.bHistory, basis: 'fixed' }]);
  assert.deepEqual(lifeB.feelings, []);
  assert.deepEqual(lifeB.plans, [{ text: '阿砚打算等天亮再走。', basis: 'proposal' }]);
  assert.deepEqual(lifeB.doing, [{ text: MD_QUOTE.bDoing, basis: 'fixed' }]);
  assert.deepEqual(lifeB.sayings, []);
  assert.deepEqual(lifeB.obligations, []);
  assert.deepEqual(lifeB.unknowns, []);
  assert.equal(stage.starts[0].prompt.includes('"debtKind"'), false, '中性默认不得作为事实字段进入 prompt');
  assert.equal(stage.starts[0].prompt.includes('debtKind'), true, 'note 说明文字仍保留原有说明');
  assert.equal(stage.starts[0].prompt.includes(FEEL), true, '本人的 feeling 仍在自己的包内');
  assert.equal(stage.starts[0].prompt.includes('阿砚打算等天亮再走。'), false, '他人私事不得进本人包');

  // 第二拍：明选第一拍外显 + 实际转送后派发；之后第三拍 conflict，不新增派发。
  const second = await stage.entry('respond', mdEnvelope('respond', { selected: [rowA.ref], deliveries: [] }));
  assert.equal(second.ok, true, `新组合第二拍应成功：${JSON.stringify(second).slice(0, 700)}`);
  assert.equal(second.briefId, proposed.briefId);
  assert.equal(stage.starts.length, 4, '两拍共 4 次 startActivation（2 人 × 2 拍）');
  assert.equal(second.dispatched, 4);
  assert.deepEqual(second.dispatch, {
    runtimeEntered: 4, hostStartAttempts: 4, hostStarted: 4, hostStartUnknown: 0,
    hostSend: 'unknown', billed: 'unknown',
  });
  assert.equal(second.retainable.includes(rowA.ref), true, '明选的第一拍外显应进入 retainable');
  const third = await stage.entry('respond', mdEnvelope('respond', { selected: [rowA.ref], deliveries: [] }));
  assert.equal(third.ok, false, '第三拍必须拒绝');
  assert.equal(third.code, 'entry_scene_conflict', JSON.stringify(third).slice(0, 300));
  assert.equal(stage.starts.length, 4, '第三拍不得新增派发');

  const discarded = await stage.entry('discard', mdEnvelope('discard'));
  assert.equal(discarded.ok, true, `discard 应成功：${JSON.stringify(discarded).slice(0, 300)}`);
  assert.equal(discarded.action, 'discard');
  assert.equal(discarded.formalStateWritten, false);
  assert.equal(discarded.discarded, true);
  assert.equal(stage.host.asks.length, 3, '全程应恰有读许可、提案确认、演员确认三问');
  assert.deepEqual(stage.answers.map(answer => answer.questionId),
    ['entry-scene-read', 'entry-scene-brief', 'entry-scene-actors']);
  assert.deepEqual(await stage.files(), { [MD_PATH]: MD_TEXT }, '全流程只应有作者选定 Markdown，不得写新文件或改源');
  assert.equal(stage.bookRows(), 0, '入场试演不得建书位');
  assert.equal(stage.ledger.filter(entry => entry.kind === 'tool').every(entry => entry.name === ENTRY), true,
    '全程只应调用 writing_entry_scene，不得降级独写或调用其它工具');
  assert.equal(stage.ledger.some(entry => entry.kind === 'progressCommit'), false, '不得写进度/账本');
});

/* -------------------------------------------------------------------------- */
/* B1. 拒绝边界：单改反例 / 缺字段 / 局部跨类块 / 旧错配 / 未声明键               */
/* -------------------------------------------------------------------------- */

test('052-B1 拒绝边界｜新配对下只改一项的完整 13 键、缺字段、局部跨类块、旧错配与未声明键仍拒，0 提问/0 读/0 派发/0 写盘', async t => {
  const stage = await makeStage(t);
  const reads = instrumentReads(stage);
  const newHist = fullFactNew('history', HIST, 'proposal');
  const oldHist = fullFactOld('history', HIST, 'proposal');

  const cases = [
    // 两项单改反例：完整 13 键，只在旧中性壳上换一项。
    ['完整 13 键仅 debtKind=debt（role 仍 promisor）', { ...oldHist, debtKind: 'debt' }],
    ['完整 13 键仅 role=debtor（debtKind 仍 promise）', { ...oldHist, role: 'debtor' }],
    // 同一对混配扩大到其它事实类。
    ['feeling 完整 13 键仅 debtKind=debt（role 仍 promisor）', { ...fullFactOld('feeling', FEEL, 'proposal'), debtKind: 'debt' }],
    ['plan 完整 13 键仅 role=debtor（debtKind 仍 promise）', { ...fullFactOld('plan', PLAN, 'proposal'), role: 'debtor' }],
    ['doing 完整 13 键仅 debtKind=debt（role 仍 promisor）', { ...fullFactOld('doing', DOING, 'proposal'), debtKind: 'debt' }],
    ['saying 实义听闻 + 混配 debt/promisor', { ...sayingFull(OLD_PAIR), debtKind: 'debt' }],
    ['unknown 混配 promise/debtor', { ...unknownFullOld({ role: 'debtor' }) }],

    // 旧测试已拒的方向/角色组合（即使 13 键齐全）。
    ['旧拒：history 全中性但 debtKind=debt, role=creditor', { ...oldHist, debtKind: 'debt', role: 'creditor' }],
    ['旧拒：history 全中性但 role=promisee', { ...oldHist, role: 'promisee' }],
    ['旧拒：history 全中性但 debtKind=debt, role=promisee', { ...newHist, role: 'promisee' }],
    ['旧拒：history 全中性但 debtKind=promise, role=creditor', { ...newHist, debtKind: 'promise', role: 'creditor' }],

    // 仅单字段 / 局部跨类字段（不得按字段逐个放过）。
    ['仅单字段：history 仅 heard=whole', { kind: 'history', basis: 'proposal', text: HIST, heard: 'whole' }],
    ['仅单字段：history 仅 sourceKnown=false', { kind: 'history', basis: 'proposal', text: HIST, sourceKnown: false }],
    ['仅单字段：history 仅 meaningKnown=false', { kind: 'history', basis: 'proposal', text: HIST, meaningKnown: false }],
    ['仅单字段：history 仅 origin=unknown', { kind: 'history', basis: 'proposal', text: HIST, origin: 'unknown' }],
    ['仅单字段：history 仅 belief=unknown', { kind: 'history', basis: 'proposal', text: HIST, belief: 'unknown' }],
    ['仅单字段：history 仅 counterparty=""', { kind: 'history', basis: 'proposal', text: HIST, counterparty: '' }],
    ['仅单字段：history 仅 status=open', { kind: 'history', basis: 'proposal', text: HIST, status: 'open' }],
    ['仅单字段：history 仅 debtKind=debt', { kind: 'history', basis: 'proposal', text: HIST, debtKind: 'debt' }],
    ['仅单字段：history 仅 role=debtor', { kind: 'history', basis: 'proposal', text: HIST, role: 'debtor' }],
    ['仅单字段：history 仅 debtKind=promise,role=promisor', {
      kind: 'history', basis: 'proposal', text: HIST, debtKind: 'promise', role: 'promisor',
    }],
    ['局部块：history 仅新配对 debtKind=debt,role=debtor', {
      kind: 'history', basis: 'proposal', text: HIST, debtKind: 'debt', role: 'debtor',
    }],
    ['局部块：history 仅中性听闻 5 字段（缺欠付块）', {
      kind: 'history', basis: 'proposal', text: HIST,
      heard: 'whole', origin: 'unknown', sourceKnown: false, meaningKnown: false, belief: 'unknown',
    }],
    ['局部块：history 仅旧中性欠付 4 字段（缺听闻块）', {
      kind: 'history', basis: 'proposal', text: HIST,
      debtKind: 'promise', role: 'promisor', counterparty: '', status: 'open',
    }],
    ['局部块：history 仅新中性欠付 4 字段（缺听闻块）', {
      kind: 'history', basis: 'proposal', text: HIST,
      debtKind: 'debt', role: 'debtor', counterparty: '', status: 'open',
    }],
    ['feeling 仅 debtKind=promise', { kind: 'feeling', basis: 'proposal', text: FEEL, debtKind: 'promise' }],
    ['plan 仅 heard=whole', { kind: 'plan', basis: 'proposal', text: PLAN, heard: 'whole' }],
    ['doing 仅 origin=unknown', { kind: 'doing', basis: 'proposal', text: DOING, origin: 'unknown' }],

    // 完整 13 键缺任意一个跨类字段（缺一个字段即拒）。
    ...['heard', 'origin', 'sourceKnown', 'meaningKnown', 'belief', 'debtKind', 'role', 'counterparty', 'status']
      .map(field => [`完整 13 键缺 ${field}`, without(newHist, field)]),

    // 未声明的额外键：即使空值也不得吞掉。
    ['完整 13 键另加未声明 ownerNote', { ...newHist, ownerNote: '合成附注' }],
    ['完整 13 键另加未声明 mood（空串）', { ...newHist, mood: '' }],
  ];

  for (const [name, item] of cases) {
    // 若错误实现把跨类值吞掉，排队的提案确认会让它直接成功——测试可立即抓到。
    stage.host.answer({ selected: [BRIEF_CONFIRM] });
    const rejected = await expectRejectedWithoutEffects(stage, reads, `052-B1：${name}`,
      () => stage.entry('propose', oralBriefOf([
        { name: CAST.a, life: [item] },
        { name: CAST.b, life: [] },
      ])), ['entry_scene_invalid']);
    t.diagnostic(`[052-B1] ${name} → ${rejectionText(rejected.outcome)}`);
    stage.host.answerQueue.length = 0;
  }

  // 顶层未声明键同样拒绝（未声明键不得因本轮兼容被吞）。
  stage.host.answer({ selected: [BRIEF_CONFIRM] });
  const topRejected = await expectRejectedWithoutEffects(stage, reads, '052-B1：propose 顶层未声明键 mood',
    () => stage.entry('propose', {
      ...oralBriefOf([{ name: CAST.a, life: [newHist] }, { name: CAST.b, life: [] }]),
      mood: '',
    }), ['entry_scene_invalid']);
  t.diagnostic(`[052-B1] propose 顶层未声明键 mood → ${rejectionText(topRejected.outcome)}`);
  stage.host.answerQueue.length = 0;

  assert.equal(stage.host.asks.length, 0, '全部拒绝应发生在问作者之前');
  assert.equal(stage.answers.length, 0, '不得消耗或记录任何作者授权');
  assert.equal(reads.length, 0, '口头提案及拒绝不得 readText');
  assert.equal(stage.starts.length, 0, '拒绝不得派发演员');
  assert.equal(stage.prompts.length, 0);
  assert.equal(stage.replies.length, 0);
  assert.equal(stage.resolveCalls.length, 0, '拒绝不得解析模型配置（不付费）');
  assert.equal(stage.bookRows(), 0, '拒绝不得建书位');
  assert.deepEqual(await stage.files(), {}, '拒绝不得写盘');
  assert.equal(stage.ledger.filter(entry => entry.kind === 'tool').every(entry => entry.name === ENTRY), true,
    '拒绝不得自动降级调用其它工具');
  assert.equal(stage.ledger.some(entry => entry.kind === 'progressCommit'), false, '拒绝不得写进度');
});

/* -------------------------------------------------------------------------- */
/* B2. 拒绝边界：非空对象 / 非 open 状态 / 实义整块 / basis=rumor / 空对象        */
/* -------------------------------------------------------------------------- */

test('052-B2 拒绝边界｜新配对下非空 counterparty、status 非 open、实义听闻/债务/承诺整块、history basis=rumor、obligation 空 counterparty 仍拒', async t => {
  const stage = await makeStage(t);
  const reads = instrumentReads(stage);
  const histNew = fullFactNew('history', HIST, 'proposal');
  const feelNew = fullFactNew('feeling', FEEL, 'proposal');
  const planNew = fullFactNew('plan', PLAN, 'proposal');
  const doingNew = fullFactNew('doing', DOING, 'proposal');
  const sayNew = sayingFull(NEW_PAIR);
  const sayOld = sayingFull(OLD_PAIR);
  const unkNew = unknownFullNew();

  const cases = [
    // 非空 counterparty / 非 open 状态：即使 debt/debtor 配对也拒。
    ['history 新配对 + counterparty=乙', { ...histNew, counterparty: CAST.b }],
    ['history 新配对 + counterparty=甲（本人）', { ...histNew, counterparty: CAST.a }],
    ['history 新配对 + status=done', { ...histNew, status: 'done' }],
    ['history 新配对 + status=claimed', { ...histNew, status: 'claimed' }],

    // 实义听闻块 / 单个实义听闻字段。
    ['history 新配对 + heard=half', { ...histNew, heard: 'half' }],
    ['history 新配对 + origin=in-world', { ...histNew, origin: 'in-world' }],
    ['history 新配对 + origin=real-world', { ...histNew, origin: 'real-world' }],
    ['history 新配对 + sourceKnown=true', { ...histNew, sourceKnown: true }],
    ['history 新配对 + meaningKnown=true', { ...histNew, meaningKnown: true }],
    ['history 新配对 + belief=believes', { ...histNew, belief: 'believes' }],
    ['history 新配对 + belief=doubts', { ...histNew, belief: 'doubts' }],
    ['history 新配对 + belief=rejects', { ...histNew, belief: 'rejects' }],
    ['history 新配对 + 实义听闻整块', {
      ...histNew, heard: 'half', sourceKnown: false, origin: 'in-world', meaningKnown: true, belief: 'rejects',
    }],

    // 实义债务/承诺整块：即使 debt/debtor 配对，只要带对象/非 open 仍是实义负担，不得当占位剥掉。
    ['history 新配对 + 实义债务整块（debt/debtor/乙/done）', {
      ...histNew, debtKind: 'debt', role: 'debtor', counterparty: CAST.b, status: 'done',
    }],
    ['history 新配对 + 实义承诺整块（promise/promisor/乙/open）', {
      ...histNew, debtKind: 'promise', role: 'promisor', counterparty: CAST.b, status: 'open',
    }],

    // 全中性壳不放宽 basis 约束。
    ['history 新配对但 basis=rumor', { ...histNew, basis: 'rumor' }],
    ['history 新配对但 basis=tradition（非枚举）', { ...histNew, basis: 'tradition' }],

    // 其它事实类同样拒绝实义跨类值。
    ['feeling 新配对 + counterparty=乙', { ...feelNew, counterparty: CAST.b }],
    ['feeling 新配对 + status=done', { ...feelNew, status: 'done' }],
    ['feeling 新配对 + heard=half', { ...feelNew, heard: 'half' }],
    ['plan 新配对 + origin=in-world', { ...planNew, origin: 'in-world' }],
    ['plan 新配对 + status=claimed', { ...planNew, status: 'claimed' }],
    ['doing 新配对 + belief=believes', { ...doingNew, belief: 'believes' }],
    ['doing 新配对 + counterparty=乙', { ...doingNew, counterparty: CAST.b }],

    // saying：实义听闻合法，但夹带实义欠付块（对象非空/状态非 open）仍拒。
    ['saying 新配对 + counterparty=乙', { ...sayNew, counterparty: CAST.b }],
    ['saying 新配对 + status=claimed', { ...sayNew, status: 'claimed' }],
    ['saying 新配对 + status=done', { ...sayNew, status: 'done' }],
    ['saying 旧配对 + counterparty=乙', { ...sayOld, counterparty: CAST.b }],
    ['saying 实义债务整块（debt/debtor/乙/done）', { ...sayNew, counterparty: CAST.b, status: 'done' }],
    ['saying 实义承诺整块（promise/promisor/乙/open）', {
      ...sayNew, debtKind: 'promise', role: 'promisor', counterparty: CAST.b, status: 'open',
    }],
    ['saying heard=half 却 sourceKnown=true（旧规则不回退）', {
      ...sayNew, heard: 'half', sourceKnown: true,
    }],

    // obligation：真实义务必须有非空对手方；听闻块夹带实义值仍拒。
    ['obligation debt/debtor 空 counterparty', obligationFull('debt', 'debtor', { counterparty: '' })],
    ['obligation promise/promisor 空 counterparty', obligationFull('promise', 'promisor', { counterparty: '' })],
    ['obligation debt/debtor 空白 counterparty', obligationFull('debt', 'debtor', { counterparty: '   ' })],
    ['obligation debt/debtor 实义 + heard=half', obligationFull('debt', 'debtor', { heard: 'half' })],
    ['obligation debt/debtor 实义 + origin=in-world', obligationFull('debt', 'debtor', { origin: 'in-world' })],
    ['obligation debt/debtor 实义 + sourceKnown=true', obligationFull('debt', 'debtor', { sourceKnown: true })],
    ['obligation debt/debtor 实义 + meaningKnown=true', obligationFull('debt', 'debtor', { meaningKnown: true })],
    ['obligation debt/debtor 实义 + belief=believes', obligationFull('debt', 'debtor', { belief: 'believes' })],

    // unknown：只允许空 quote + 全中性跨类块（或完全不带跨类字段）；任何实义/未声明都不吞。
    ['unknown 新配对 + heard=half', { ...unkNew, heard: 'half' }],
    ['unknown 新配对 + counterparty=乙', { ...unkNew, counterparty: CAST.b }],
    ['unknown 新配对 + status=done', { ...unkNew, status: 'done' }],
    ['unknown 新配对 + 非空 quote', { ...unkNew, quote: '合成原文里的一句' }],
  ];

  for (const [name, item] of cases) {
    stage.host.answer({ selected: [BRIEF_CONFIRM] });
    const rejected = await expectRejectedWithoutEffects(stage, reads, `052-B2：${name}`,
      () => stage.entry('propose', oralBriefOf([
        { name: CAST.a, life: [item] },
        { name: CAST.b, life: [] },
      ])), ['entry_scene_invalid']);
    t.diagnostic(`[052-B2] ${name} → ${rejectionText(rejected.outcome)}`);
    stage.host.answerQueue.length = 0;
  }

  assert.equal(stage.host.asks.length, 0, '全部拒绝应发生在问作者之前');
  assert.equal(stage.answers.length, 0, '不得消耗或记录任何作者授权');
  assert.equal(reads.length, 0, '口头提案及拒绝不得 readText');
  assert.equal(stage.starts.length, 0, '拒绝不得派发演员');
  assert.equal(stage.prompts.length, 0);
  assert.equal(stage.replies.length, 0);
  assert.equal(stage.resolveCalls.length, 0);
  assert.equal(stage.bookRows(), 0);
  assert.deepEqual(await stage.files(), {}, '拒绝不得写盘');
  assert.equal(stage.ledger.filter(entry => entry.kind === 'tool').every(entry => entry.name === ENTRY), true,
    '拒绝不得自动降级调用其它工具');
});

/* -------------------------------------------------------------------------- */
/* B3. 对照：真实 obligation / saying 仍生效；拒绝不污染状态                     */
/* -------------------------------------------------------------------------- */

test('052-B3 对照｜真实 obligation（四种方向/角色，带非空对手方）与真实 saying（rumor 实义听闻）仍生效并如实投递；拒绝不污染状态', async t => {
  const stage = await makeStage(t);
  const reads = instrumentReads(stage);
  stage.actorReply = async () => ({ outcome: 'silent', text: '' });

  // 先行两次必拒的新组合反例：拒绝发生在校验阶段，且不污染随后正常入口/状态。
  const singleChanged = { ...fullFactNew('history', HIST, 'proposal'), role: 'promisor' };
  stage.host.answer({ selected: [BRIEF_CONFIRM] });
  await expectRejectedWithoutEffects(stage, reads, '052-B3：先行反例（新配对单改）',
    () => stage.entry('propose', oralBriefOf([{ name: CAST.a, life: [singleChanged] }, { name: CAST.b, life: [] }])),
    ['entry_scene_invalid']);
  stage.host.answerQueue.length = 0;
  stage.host.answer({ selected: [BRIEF_CONFIRM] });
  await expectRejectedWithoutEffects(stage, reads, '052-B3：先行反例（新配对非空 counterparty）',
    () => stage.entry('propose', oralBriefOf([{
      name: CAST.a,
      life: [{ ...fullFactNew('history', HIST, 'proposal'), counterparty: CAST.b }],
    }, { name: CAST.b, life: [] }])), ['entry_scene_invalid']);
  stage.host.answerQueue.length = 0;
  assert.equal(stage.host.asks.length, 0, '先行反例不得先提问或留下授权记录');
  assert.equal(stage.answers.length, 0);

  const lifeA = [
    { kind: 'history', basis: 'proposal', text: HIST },
    // 真实 saying：rumor + 实义听闻（whole / in-world / doubts）；旧中性欠付块作全字段壳。
    sayingFull(OLD_PAIR),
    // 真实 saying：rumor + 半听（half / sourceKnown=false）；稀疏形状，belief 缺省归一为 unknown。
    {
      kind: 'saying', basis: 'rumor', text: SAY_HALF,
      heard: 'half', origin: 'unknown', sourceKnown: false, meaningKnown: false,
    },
    // 真实 obligation：四种方向/角色都带非空对手方；听闻块为中性占位。
    obligationFull('debt', 'debtor', { text: DEBT_TEXT }),
    obligationFull('promise', 'promisor', { text: PROMISE_TEXT }),
    obligationFull('debt', 'creditor', { text: '阿砚欠阿岚一笔灯油钱，阿岚是债主。' }),
    obligationFull('promise', 'promisee', { text: '阿砚答应替阿岚修门，阿岚是受诺人。' }),
  ];
  assertFull13(lifeA[1], '052-B3 saying 旧配对全字段');
  for (let index = 3; index < 7; index += 1) assertFull13(lifeA[index], `052-B3 obligation[${index}]`);

  stage.queueConfirm('entry-scene-brief');
  const proposed = await stage.entry('propose', oralBriefOf([
    { name: CAST.a, life: lifeA },
    { name: CAST.b, life: [] },
  ]));
  assert.equal(proposed.ok, true, `真实 obligation/saying 不应被新配对边界误伤：${JSON.stringify(proposed).slice(0, 800)}`);
  assert.equal(proposed.source.kind, 'oral');
  assert.deepEqual(proposed.basisCounts, { fixed: 0, proposal: 5, rumor: 2, unknown: 0 });
  assert.deepEqual(proposed.cast, [{ name: CAST.a }, { name: CAST.b }], '甲无 doing、乙空 life 时 cast 只列姓名');

  stage.queueConfirm('entry-scene-actors');
  const first = await stage.entry('rehearse');
  assert.equal(first.ok, true, `真实 obligation/saying 的第一拍应成功：${JSON.stringify(first).slice(0, 700)}`);
  assert.equal(stage.starts.length, 2, '两人应各被唤醒一次（含 life 为空的乙）');
  assert.deepEqual(stage.starts.map(call => call.actor), [CAST.a, CAST.b]);

  const actorLife = stage.starts[0].packet.entryLife;
  assert.deepEqual(actorLife.history, [{ text: HIST, basis: 'proposal' }]);
  assert.deepEqual(actorLife.feelings, []);
  assert.deepEqual(actorLife.plans, []);
  assert.deepEqual(actorLife.doing, []);
  assert.deepEqual(actorLife.unknowns, []);
  assert.deepEqual(actorLife.sayings, [
    {
      text: SAY_WHOLE, basis: 'rumor', heard: 'whole', origin: 'in-world',
      sourceKnown: false, meaningKnown: false, belief: 'doubts',
    },
    {
      text: SAY_HALF, basis: 'rumor', heard: 'half', origin: 'unknown',
      sourceKnown: false, meaningKnown: false, belief: 'unknown',
    },
  ], '真实 saying 的 heard/origin/sourceKnown/meaningKnown/belief 必须原样投给演员');
  assert.deepEqual(actorLife.obligations, [
    { text: DEBT_TEXT, basis: 'proposal', debtKind: 'debt', role: 'debtor', counterparty: CAST.b, status: 'open' },
    { text: PROMISE_TEXT, basis: 'proposal', debtKind: 'promise', role: 'promisor', counterparty: CAST.b, status: 'open' },
    {
      text: '阿砚欠阿岚一笔灯油钱，阿岚是债主。', basis: 'proposal',
      debtKind: 'debt', role: 'creditor', counterparty: CAST.b, status: 'open',
    },
    {
      text: '阿砚答应替阿岚修门，阿岚是受诺人。', basis: 'proposal',
      debtKind: 'promise', role: 'promisee', counterparty: CAST.b, status: 'open',
    },
  ], '真实 obligation 的债务/承诺方向、角色与对手方必须原样投给演员');
  assert.equal(Object.hasOwn(actorLife.sayings[0], 'debtKind'), false, '说法不得被旧中性欠付壳混入债务字段');
  assert.equal(Object.hasOwn(actorLife.obligations[0], 'heard'), false, '欠付不得被中性听闻壳混入听闻字段');
  for (const bucket of ['history', 'feelings', 'plans', 'doing']) {
    for (const item of actorLife[bucket]) {
      assert.deepEqual(Object.keys(item).sort(), ['basis', 'text'], `事实条目只应带 text/basis：${JSON.stringify(item)}`);
    }
  }
  assert.equal(actorLife.history.length, 1, '真实 obligation/saying 不得混进 history');
  const emptyLifeB = stage.starts[1].packet.entryLife;
  for (const bucket of ['history', 'feelings', 'plans', 'doing', 'sayings', 'obligations', 'unknowns']) {
    assert.deepEqual(emptyLifeB[bucket], [], `乙的 life 为空时 ${bucket} 应为空，仍应正常投递`);
  }

  // 真实 obligation/saying 的模板行不得被改写为别类；确认 detail 也不得把中性占位当实义展示。
  const briefDetail = singleQuestion(stage.host.asks[0]).detail;
  assert.equal(briefDetail.includes('阿岚是债主。'), true, '提案确认 detail 应展示真实 debt/creditor 条目');
  assert.equal(briefDetail.includes('阿岚是受诺人。'), true, '提案确认 detail 应展示真实 promise/promisee 条目');

  const discarded = await stage.entry('discard');
  assert.equal(discarded.ok, true);
  assert.equal(stage.bookRows(), 0);
  assert.deepEqual(await stage.files(), {}, '全流程不得写盘');
  assert.equal(stage.host.asks.length, 2, '应恰为提案确认与演员确认两问，无自动重试');
  assert.equal(stage.ledger.filter(entry => entry.kind === 'tool').every(entry => entry.name === ENTRY), true,
    '全程只应调用 writing_entry_scene，不得降级独写');
});

/* -------------------------------------------------------------------------- */
/* B4. 权限边界（新组合）                                                       */
/* -------------------------------------------------------------------------- */

test('052-B4a 权限边界｜新组合下拒绝读许可：0 readText、0 派发、0 写盘；无自动重试，拒绝后普通入口仍可用', async t => {
  const stage = await markdownStage(t);
  const reads = instrumentReads(stage);
  const args = mdEnvelope('propose', mdBrief(mdPeopleNew()));

  stage.queueReadCancel();
  const before = await snapshot(stage, reads);
  const proposed = await stage.entry('propose', args);
  const after = await snapshot(stage, reads);
  t.diagnostic(`[052-B4a] raw propose = ${JSON.stringify(proposed)}`);
  assert.equal(proposed.ok, false, `读许可拒答应为失败（不是越权成功）：${JSON.stringify(proposed).slice(0, 600)}`);
  assert.equal(proposed.code, 'entry_scene_declined', JSON.stringify(proposed).slice(0, 500));
  assert.equal(stage.host.asks.length, 1, '只应问读许可一次，不得自动重试/追加提问');
  assert.deepEqual(stage.asksIds(), ['entry-scene-read'], '只应出现读许可这一问，不得先读后问或进入提案确认');
  assert.equal(reads.length, 0, '拒绝读许可后绝不得 readText 来源');
  assert.equal(stage.starts.length, 0, '不得派发演员');
  assert.equal(stage.prompts.length, 0);
  assert.equal(stage.replies.length, 0);
  assert.equal(stage.resolveCalls.length, 0, '不得解析模型配置（不付费）');
  assert.equal(stage.bookRows(), 0);
  assert.deepEqual(await stage.files(), { [MD_PATH]: MD_TEXT }, '不得写盘或改动来源 Markdown');
  assert.deepEqual(stage.answers, [{ questionId: 'entry-scene-read', selected: CANCEL }], '必须有真实作者取消授权');
  {
    const newLedger = stage.ledger.slice(before.ledger);
    assert.deepEqual(newLedger.map(entry => entry.kind).sort(), ['authorAnswer', 'tool'],
      `拒读许可只应留下本次工具与既有读许可应答：${JSON.stringify(newLedger).slice(0, 500)}`);
    assert.deepEqual(newLedger.filter(entry => entry.kind === 'tool').map(entry => entry.name), [ENTRY]);
    assert.equal(newLedger.some(entry => ['resolveCallConfig', 'startActivation', 'actorReply', 'progressCommit'].includes(entry.kind)),
      false, '拒读许可不得派发/付费/写进度');
  }
  assert.equal(after.starts, before.starts);
  assert.equal(after.bookRows, before.bookRows);

  // 拒答不留可 rehearse 的场，也不能借 rehearse 自动补派或补问。
  {
    const pre = await snapshot(stage, reads);
    const stale = await stage.entry('rehearse');
    const post = await snapshot(stage, reads);
    assert.equal(stale.ok, false, '读许可拒答后不得留下可 rehearse 的场');
    assert.equal(stale.code, 'entry_scene_stale', JSON.stringify(stale).slice(0, 300));
    assertNoNewEffects(stage, pre, post, '052-B4a 拒答后 rehearse', { ignore: ['reads'] });
    assert.equal(stage.starts.length, 0, '拒答后 rehearse 也不得派发');
    assert.equal(stage.host.asks.length, 1, 'rehearse 不得补问/重试');
  }

  // 拒绝后普通入口仍可用：重新取得读许可与提案确认后，新组合可正常 propose；无自动重试痕迹。
  stage.queueReadConfirm();
  stage.queueConfirm('entry-scene-brief');
  const retried = await stage.entry('propose', args);
  assert.equal(retried.ok, true, `拒答后重新走普通入口应可用：${JSON.stringify(retried).slice(0, 700)}`);
  assert.deepEqual(stage.asksIds(), ['entry-scene-read', 'entry-scene-read', 'entry-scene-brief'],
    '仅新增一次读许可与提案确认，无自动重复问');
  assert.equal(reads.length >= 1, true, '新授权后才读取来源');
  assert.equal(stage.starts.length, 0, 'propose 成功仍未派发');
  assert.equal(stage.bookRows(), 0);
  assert.deepEqual(await stage.files(), { [MD_PATH]: MD_TEXT }, '全流程不得写盘');
  const discarded = await stage.entry('discard');
  assert.equal(discarded.ok, true);
  assert.equal(stage.ledger.filter(entry => entry.kind === 'tool').every(entry => entry.name === ENTRY), true,
    '拒绝与重走全程只应调用 writing_entry_scene，无降级独写');
});

test('052-B4b 权限边界｜新组合下拒绝提案确认：只到读许可、0 派发、0 写盘；无自动重试，拒绝后普通入口仍可用', async t => {
  const stage = await markdownStage(t);
  const reads = instrumentReads(stage);
  const args = mdEnvelope('propose', mdBrief(mdPeopleNew()));

  stage.queueReadConfirm();
  stage.queueCancel('entry-scene-brief');
  const before = await snapshot(stage, reads);
  const proposed = await stage.entry('propose', args);
  const after = await snapshot(stage, reads);
  t.diagnostic(`[052-B4b] raw propose = ${JSON.stringify(proposed)}`);
  assert.equal(proposed.ok, false, `提案确认拒答应为失败：${JSON.stringify(proposed).slice(0, 600)}`);
  assert.equal(proposed.code, 'entry_scene_declined', JSON.stringify(proposed).slice(0, 500));
  assert.equal(stage.host.asks.length, 2, '应恰有读许可与提案确认两问，不得进入演员确认');
  assert.deepEqual(stage.asksIds(), ['entry-scene-read', 'entry-scene-brief']);
  assert.equal(reads.length >= 1, true, '同意只读后才读源并核对引文');
  assert.equal(stage.starts.length, 0, '提案确认拒答不得派演员');
  assert.equal(stage.prompts.length, 0);
  assert.equal(stage.replies.length, 0);
  assert.equal(stage.resolveCalls.length, 0, '不得解析模型配置（不付费）');
  assert.equal(stage.bookRows(), 0);
  assert.deepEqual(await stage.files(), { [MD_PATH]: MD_TEXT }, '不得写盘或改动来源 Markdown');
  assert.deepEqual(stage.answers, [
    { questionId: 'entry-scene-read', selected: READ_CONFIRM },
    { questionId: 'entry-scene-brief', selected: CANCEL },
  ], '必须有真实读许可与提案取消授权');
  {
    const newLedger = stage.ledger.slice(before.ledger);
    assert.deepEqual(newLedger.map(entry => entry.kind).sort(), ['authorAnswer', 'authorAnswer', 'tool'],
      `拒提案确认只应留下本次工具与既有两次作者应答：${JSON.stringify(newLedger).slice(0, 500)}`);
    assert.deepEqual(newLedger.filter(entry => entry.kind === 'tool').map(entry => entry.name), [ENTRY]);
    assert.equal(newLedger.some(entry => ['resolveCallConfig', 'startActivation', 'actorReply', 'progressCommit'].includes(entry.kind)),
      false, '拒提案确认不得派发/付费/写进度');
  }
  assert.equal(after.asks, before.asks + 2);
  assert.equal(after.starts, before.starts);

  // 拒答不得留下可 rehearse 的场。
  {
    const pre = await snapshot(stage, reads);
    const stale = await stage.entry('rehearse');
    const post = await snapshot(stage, reads);
    assert.equal(stale.ok, false, '拒提案确认后不得留下可 rehearse 的场');
    assert.equal(stale.code, 'entry_scene_stale', JSON.stringify(stale).slice(0, 300));
    assertNoNewEffects(stage, pre, post, '052-B4b 拒答后 rehearse', { ignore: ['reads'] });
    assert.equal(stage.starts.length, 0, '拒答后 rehearse 也不得派发');
    assert.equal(stage.host.asks.length, 2, 'rehearse 不得补问/重试');
  }

  // 拒绝后普通入口仍可用：重新走读许可与提案确认，新组合可正常 propose，且无自动重试。
  stage.queueReadConfirm();
  stage.queueConfirm('entry-scene-brief');
  const retried = await stage.entry('propose', args);
  assert.equal(retried.ok, true, `拒答后重新走普通入口应可用：${JSON.stringify(retried).slice(0, 700)}`);
  assert.deepEqual(stage.asksIds(),
    ['entry-scene-read', 'entry-scene-brief', 'entry-scene-read', 'entry-scene-brief'],
    '仅新增一次读许可与提案确认，无自动重复问');
  assert.equal(stage.starts.length, 0, 'propose 成功仍未派发');
  assert.equal(stage.bookRows(), 0);
  assert.deepEqual(await stage.files(), { [MD_PATH]: MD_TEXT }, '全流程不得写盘');
  const discarded = await stage.entry('discard');
  assert.equal(discarded.ok, true);
  assert.equal(stage.ledger.filter(entry => entry.kind === 'tool').every(entry => entry.name === ENTRY), true,
    '拒绝与重走全程只应调用 writing_entry_scene，无降级独写');
});

test('052-B4c 权限边界｜新组合下拒绝演员确认：0 startActivation/0 付费/0 写盘；无自动重试，手动重确认后可派发', async t => {
  const stage = await markdownStage(t);
  const reads = instrumentReads(stage);
  stage.actorReply = async () => { throw new Error('未获演员确认不得派发'); };
  const args = mdEnvelope('propose', mdBrief(mdPeopleNew()));

  stage.queueReadConfirm();
  stage.queueConfirm('entry-scene-brief');
  const proposed = await stage.entry('propose', args);
  t.diagnostic(`[052-B4c] raw propose = ${JSON.stringify(proposed)}`);
  assert.equal(proposed.ok, true, `新组合提案应成功到演员确认：${JSON.stringify(proposed).slice(0, 700)}`);
  assert.deepEqual(stage.asksIds(), ['entry-scene-read', 'entry-scene-brief']);

  stage.queueCancel('entry-scene-actors');
  const declined = await stage.entry('rehearse', mdEnvelope('rehearse'));
  t.diagnostic(`[052-B4c] raw declined rehearse = ${JSON.stringify(declined)}`);
  assert.equal(declined.ok, false, `拒答演员确认不得派发：${JSON.stringify(declined).slice(0, 600)}`);
  assert.equal(declined.code, 'entry_scene_declined', JSON.stringify(declined).slice(0, 500));
  assert.deepEqual(stage.asksIds(), ['entry-scene-read', 'entry-scene-brief', 'entry-scene-actors']);
  assert.equal(stage.starts.length, 0, '拒答演员确认后零 startActivation');
  assert.equal(stage.prompts.length, 0);
  assert.equal(stage.replies.length, 0);
  assert.equal(stage.resolveCalls.length, 0, '拒绝后不得解析模型配置（不付费）');
  assert.equal(stage.bookRows(), 0);
  assert.deepEqual(await stage.files(), { [MD_PATH]: MD_TEXT }, '不得写盘或改动来源 Markdown');
  assert.deepEqual(stage.answers, [
    { questionId: 'entry-scene-read', selected: READ_CONFIRM },
    { questionId: 'entry-scene-brief', selected: BRIEF_CONFIRM },
    { questionId: 'entry-scene-actors', selected: CANCEL },
  ], '必须有真实读许可、提案确认与演员取消授权');
  {
    const tools = stage.ledger.filter(entry => entry.kind === 'tool');
    assert.equal(tools.length, 2, 'propose 与本次 rehearse 各一次；拒答后不得自动重试');
    assert.equal(tools.every(entry => entry.name === ENTRY), true, '不得自动降级调用其它工具');
    assert.equal(stage.ledger.some(entry => ['resolveCallConfig', 'startActivation', 'actorReply', 'progressCommit'].includes(entry.kind)),
      false, '拒答后不得派发/付费/写进度');
  }

  // 拒答不消耗第一拍：手动重新取得演员确认后才可派发一次，且不重复提问。
  stage.actorReply = async packet => (packet.actor === CAST.a
    ? { outcome: 'act', text: A_ACT }
    : { outcome: 'silent', text: '' });
  stage.queueConfirm('entry-scene-actors');
  const retried = await stage.entry('rehearse', mdEnvelope('rehearse'));
  assert.equal(retried.ok, true, `手动重确认后应可派发：${JSON.stringify(retried).slice(0, 700)}`);
  assert.equal(stage.starts.length, 2, '重新确认后两人各派发一次');
  assert.equal(stage.host.asks.length, 4, '仅新增一次演员确认，无自动重复');
  assert.equal(stage.ledger.filter(entry => entry.kind === 'tool').length, 3, 'propose + 拒答 rehearse + 重试 rehearse');
  const discarded = await stage.entry('discard');
  assert.equal(discarded.ok, true);
  assert.equal(stage.bookRows(), 0);
  assert.deepEqual(await stage.files(), { [MD_PATH]: MD_TEXT });
  assert.equal(stage.ledger.filter(entry => entry.kind === 'tool').every(entry => entry.name === ENTRY), true,
    '全程只应调用 writing_entry_scene，无降级独写');
});

/* -------------------------------------------------------------------------- */
/* F1. 后续动作：新组合 vs 旧组合 vs 稀疏的七类 life 全链等价                      */
/* -------------------------------------------------------------------------- */

async function runSevenChain(t, mode) {
  const stage = await makeStage(t);
  const reads = instrumentReads(stage);
  stage.actorReply = async packet => (packet.actor === CAST.a
    ? { outcome: 'act', text: A_ACT }
    : { outcome: 'silent', text: '' });

  const pair = mode === 'old' ? OLD_PAIR : NEW_PAIR;
  const lifeA = mode === 'sparse'
    ? SEVEN_SPARSE_A.map(item => ({ ...item }))
    : SEVEN_SPARSE_A.map(item => toFull13(item, pair));
  if (mode !== 'sparse') {
    for (const [index, item] of lifeA.entries()) assertFull13(item, `052-F1 ${mode} A 第 ${index + 1} 条 life`);
  }
  const brief = oralBriefOf([{ name: CAST.a, life: lifeA }, { name: CAST.b, life: [] }]);
  const proposeArgs = mode === 'sparse' ? brief : oralEnvelope('propose', brief);
  if (mode !== 'sparse') assert.deepEqual(Object.keys(proposeArgs).sort(), [...TOP_ORAL_14], '口头全字段信封应为 14 键（无 sourcePath）');

  stage.queueConfirm('entry-scene-brief');
  const proposed = await stage.entry('propose', proposeArgs);
  if (proposed.ok !== true) {
    t.diagnostic(`[052-F1] ${mode} propose raw = ${JSON.stringify(proposed)}`);
  }
  assert.equal(proposed.ok, true, `${mode} 七类 life 的 propose 应成功：${JSON.stringify(proposed).slice(0, 700)}`);
  const briefQuestion = singleQuestion(stage.host.asks[0]);

  stage.queueConfirm('entry-scene-actors');
  const first = mode === 'sparse'
    ? await stage.entry('rehearse')
    : await stage.entry('rehearse', oralEnvelope('rehearse'));
  assert.equal(first.ok, true, `${mode} 七类 life 的第一拍应成功：${JSON.stringify(first).slice(0, 700)}`);
  const rowA = first.rows.find(row => row.actor === CAST.a);
  assert.ok(rowA !== undefined && typeof rowA.ref === 'string' && rowA.state === 'candidate',
    `${mode}：第一拍应有阿岚候选 ref`);

  const respondArgs = { selected: [rowA.ref], deliveries: [] };
  const second = mode === 'sparse'
    ? await stage.entry('respond', respondArgs)
    : await stage.entry('respond', oralEnvelope('respond', respondArgs));
  assert.equal(second.ok, true, `${mode} 七类 life 的第二拍应成功：${JSON.stringify(second).slice(0, 700)}`);

  const thirdArgs = { selected: [rowA.ref], deliveries: [] };
  const again = mode === 'sparse'
    ? await stage.entry('respond', thirdArgs)
    : await stage.entry('respond', oralEnvelope('respond', thirdArgs));
  assert.equal(again.ok, false, `${mode}：第三拍必须拒绝`);
  assert.equal(again.code, 'entry_scene_conflict', `${mode}：第三拍应为 conflict：${JSON.stringify(again).slice(0, 300)}`);

  const discarded = mode === 'sparse'
    ? await stage.entry('discard')
    : await stage.entry('discard', oralEnvelope('discard'));
  assert.equal(discarded.ok, true, `${mode}：discard 应成功：${JSON.stringify(discarded).slice(0, 300)}`);

  const actorQuestion = singleQuestion(stage.host.asks[1]);
  return { stage, reads, proposed, briefQuestion, actorQuestion, first, second, again, discarded, rowA };
}

test('052-F1 等价｜新组合（debt/debtor 全字段）与旧组合、稀疏的七类 life 全链：提案/确认/逐人 packet/prompt/两拍/discard 一致', async t => {
  const sparse = await runSevenChain(t, 'sparse');
  const old = await runSevenChain(t, 'old');
  const fresh = await runSevenChain(t, 'new');

  for (const [label, item] of [['sparse', sparse], ['old', old], ['new', fresh]]) {
    const { stage } = item;
    assert.equal(stage.starts.length, 4, `${label}：两拍共 4 次 startActivation（2 人 × 2 拍）`);
    assert.deepEqual(stage.starts.map(call => call.actor), [CAST.a, CAST.b, CAST.a, CAST.b], `${label}：派发顺序`);
    assert.equal(stage.host.asks.length, 2, `${label}：口头路径只有提案确认与演员确认两问`);
    assert.deepEqual(stage.answers.map(answer => answer.questionId),
      ['entry-scene-brief', 'entry-scene-actors'], `${label}：两问授权真实记入`);
    assert.equal(stage.bookRows(), 0, `${label}：不得建书位`);
    assert.deepEqual(await stage.files(), {}, `${label}：不得写盘`);
    assert.equal(item.reads.length, 0, `${label}：口头路径不得 readText`);
    assert.equal(stage.ledger.filter(entry => entry.kind === 'tool').every(entry => entry.name === ENTRY), true,
      `${label}：只应调用 writing_entry_scene，无降级独写`);
    assert.equal(stage.ledger.some(entry => entry.kind === 'progressCommit'), false, `${label}：不得写进度`);
  }

  // propose 回执（含 briefId / basisCounts / cast）与两问题面逐字段一致。
  assert.equal(fresh.proposed.briefId, sparse.proposed.briefId, '新组合与稀疏必须得到同一 briefId');
  assert.equal(old.proposed.briefId, sparse.proposed.briefId, '旧组合与稀疏必须得到同一 briefId');
  assert.deepEqual(fresh.proposed, old.proposed, '新组合与旧组合的 propose 回执应一致');
  assert.deepEqual(fresh.proposed, sparse.proposed, '新组合与稀疏的 propose 回执应一致');
  assert.deepEqual(fresh.proposed.basisCounts, { fixed: 0, proposal: 6, rumor: 2, unknown: 1 });
  assert.deepEqual(fresh.briefQuestion, old.briefQuestion, '新/旧组合的提案确认题面/detail 应一致');
  assert.deepEqual(fresh.briefQuestion, sparse.briefQuestion, '新组合与稀疏的提案确认题面/detail 应一致');
  assert.deepEqual(fresh.actorQuestion, old.actorQuestion, '新/旧组合的演员确认题面/detail 应一致');
  assert.deepEqual(fresh.actorQuestion, sparse.actorQuestion, '新组合与稀疏的演员确认题面/detail 应一致');
  assert.equal(singleQuestion(fresh.stage.host.asks[1]).detail.startsWith('本场 2 人；最多 2 拍（第二拍可不发生）；额外模型调用上限 4 次'),
    true, '演员确认 detail 应写明人数/两拍/调用上限');

  // 逐人材料包 packet 与完整 prompt 逐字一致（缺席演员只拿自己的空 life，不拿别人材料）。
  for (let index = 0; index < 4; index += 1) {
    assert.deepEqual(fresh.stage.starts[index].packet, old.stage.starts[index].packet,
      `新/旧组合第 ${index + 1} 次 startActivation 的 packet 应一致`);
    assert.deepEqual(fresh.stage.starts[index].packet, sparse.stage.starts[index].packet,
      `新组合/稀疏第 ${index + 1} 次 startActivation 的 packet 应一致`);
    assert.equal(fresh.stage.starts[index].prompt, old.stage.starts[index].prompt,
      `新/旧组合第 ${index + 1} 次 startActivation 的 prompt 应逐字一致`);
    assert.equal(fresh.stage.starts[index].prompt, sparse.stage.starts[index].prompt,
      `新组合/稀疏第 ${index + 1} 次 startActivation 的 prompt 应逐字一致`);
  }

  // 两拍回执、rows（随机 ref 归一）、retainable 指向的演员、第三拍与 discard 逐段一致。
  for (const key of ['ok', 'action', 'formalStateWritten', 'briefId', 'peopleCount', 'maxBeats', 'maxCalls', 'dispatched', 'dispatch']) {
    assert.deepEqual(fresh.first[key], old.first[key], `第一拍回执 ${key} 新/旧应一致`);
    assert.deepEqual(fresh.first[key], sparse.first[key], `第一拍回执 ${key} 新/稀疏应一致`);
    assert.deepEqual(fresh.second[key], old.second[key], `第二拍回执 ${key} 新/旧应一致`);
    assert.deepEqual(fresh.second[key], sparse.second[key], `第二拍回执 ${key} 新/稀疏应一致`);
  }
  assert.equal(fresh.first.dispatched, 2);
  assert.equal(fresh.second.dispatched, 4);
  assert.deepEqual(rowShape(fresh.first.rows), rowShape(old.first.rows), '第一拍 rows 新/旧应一致（除随机 ref 外）');
  assert.deepEqual(rowShape(fresh.first.rows), rowShape(sparse.first.rows), '第一拍 rows 新/稀疏应一致（除随机 ref 外）');
  assert.deepEqual(rowShape(fresh.second.rows), rowShape(old.second.rows), '第二拍 rows 新/旧应一致（除随机 ref 外）');
  assert.deepEqual(rowShape(fresh.second.rows), rowShape(sparse.second.rows), '第二拍 rows 新/稀疏应一致（除随机 ref 外）');
  assert.deepEqual(fresh.first.retainable, [], '第一拍后还没有可保留 ref');
  assert.equal(fresh.second.retainable.includes(fresh.rowA.ref), true, '明选的第一拍外显应进入 retainable');
  assert.deepEqual(refActors(fresh.second, fresh.first.rows), [CAST.a], 'retainable 应只指向明选外显的演员');
  assert.deepEqual(refActors(fresh.second, fresh.first.rows), refActors(old.second, old.first.rows), '第二拍 retainable 演员 新/旧应一致');
  assert.deepEqual(refActors(fresh.second, fresh.first.rows), refActors(sparse.second, sparse.first.rows), '第二拍 retainable 演员 新/稀疏应一致');
  assert.deepEqual(fresh.again, old.again, '第三拍 conflict 回执新/旧应一致');
  assert.deepEqual(fresh.again, sparse.again, '第三拍 conflict 回执新/稀疏应一致');
  assert.deepEqual(fresh.discarded, old.discarded, 'discard 回执新/旧应一致');
  assert.deepEqual(fresh.discarded, sparse.discarded, 'discard 回执新/稀疏应一致');

  // 新组合逐包核对：七类归桶正确，中性壳不变成说法/债务/听闻，真实 saying/obligation 原样可见。
  const actorLife = fresh.stage.starts[0].packet.entryLife;
  for (const bucket of ['history', 'feelings', 'plans', 'doing']) {
    assert.equal(actorLife[bucket].length, 1, `阿岚的 ${bucket} 应恰 1 条`);
    assert.deepEqual(Object.keys(actorLife[bucket][0]).sort(), ['basis', 'text'],
      `事实条目进入演员包时只能有 text/basis：${JSON.stringify(actorLife[bucket][0])}`);
  }
  assert.deepEqual(actorLife.history, [{ text: HIST, basis: 'proposal' }]);
  assert.deepEqual(actorLife.feelings, [{ text: FEEL, basis: 'proposal' }]);
  assert.deepEqual(actorLife.plans, [{ text: PLAN, basis: 'proposal' }]);
  assert.deepEqual(actorLife.doing, [{ text: DOING, basis: 'proposal' }]);
  assert.deepEqual(actorLife.sayings, [
    {
      text: SAY_WHOLE, basis: 'rumor', heard: 'whole', origin: 'in-world',
      sourceKnown: false, meaningKnown: false, belief: 'doubts',
    },
    {
      text: SAY_HALF, basis: 'rumor', heard: 'half', origin: 'unknown',
      sourceKnown: false, meaningKnown: false, belief: 'unknown',
    },
  ], '新组合下真实 saying（含 half）应原样生效');
  assert.deepEqual(actorLife.obligations, [
    { text: PROMISE_TEXT, basis: 'proposal', debtKind: 'promise', role: 'promisor', counterparty: CAST.b, status: 'open' },
    { text: DEBT_TEXT, basis: 'proposal', debtKind: 'debt', role: 'debtor', counterparty: CAST.b, status: 'open' },
  ], '新组合下真实 promise 与 debt obligation 均应原样生效');
  assert.deepEqual(actorLife.unknowns, [UNKNOWN_TEXT]);
  assert.equal(Object.hasOwn(actorLife.sayings[0], 'debtKind'), false, '无实义的 debt/debtor 中性占位不得成为说法方向');
  assert.equal(Object.hasOwn(actorLife.obligations[0], 'heard'), false, '无实义的 whole 中性占位不得成为欠付听闻');
  assert.equal(fresh.stage.starts[0].prompt.includes(DEBT_TEXT), true, '真实债务应在本人 prompt 内');

  // 乙的 life 为空：仍被正常派发，但不带任何人的材料，也没有伪条目。
  const actorLifeB = fresh.stage.starts[1].packet.entryLife;
  for (const bucket of ['history', 'feelings', 'plans', 'doing', 'sayings', 'obligations', 'unknowns']) {
    assert.deepEqual(actorLifeB[bucket], [], `life 为空的乙 ${bucket} 应为空，不得被塞入伪事实/伪债务/伪说法`);
  }
  assert.equal(fresh.stage.starts[1].prompt.includes(HIST), false, '甲的私事不得进入乙的 prompt');
  assert.equal(fresh.stage.starts[1].prompt.includes(DEBT_TEXT), false, '甲的债务不得进入乙的 prompt');
});

/* -------------------------------------------------------------------------- */
/* F2. 后续动作：同 callId 重放 / 不同指纹 conflict / 拒绝不污染状态               */
/* -------------------------------------------------------------------------- */

test('052-F2 后续动作｜新组合同 callId 重放只问一次、不同指纹/换动作 conflict；拒绝与冲突不污染状态，两拍与 discard 照常', async t => {
  const stage = await makeStage(t);
  const reads = instrumentReads(stage);
  stage.actorReply = async packet => (packet.actor === CAST.a
    ? { outcome: 'act', text: A_ACT }
    : { outcome: 'silent', text: '' });

  const goodPeople = [
    {
      name: CAST.a,
      life: [
        fullFactNew('history', HIST, 'proposal'),
        fullFactNew('feeling', FEEL, 'proposal'),
      ],
    },
    { name: CAST.b, life: [] },
  ];

  // 1) 拒绝不污染状态：先提交新组合单改反例，入口仍应可继续正常走。
  stage.host.answer({ selected: [BRIEF_CONFIRM] });
  const preRejected = await expectRejectedWithoutEffects(stage, reads, '052-F2：先行新配对单改反例',
    () => stage.entry('propose', oralBriefOf([
      { name: CAST.a, life: [{ ...fullFactNew('history', HIST, 'proposal'), role: 'promisor' }] },
      { name: CAST.b, life: [] },
    ])), ['entry_scene_invalid']);
  t.diagnostic(`[052-F2] preflight rejected → ${rejectionText(preRejected.outcome)}`);
  stage.host.answerQueue.length = 0;
  assert.equal(stage.host.asks.length, 0, '先行反例不得先提问');
  assert.equal(stage.answers.length, 0);
  assert.equal(stage.starts.length, 0);

  // 2) 新组合完整口头信封的普通 propose（显式 callId，走真实 execute）。
  const args = oralEnvelope('propose', oralBriefOf(goodPeople));
  assert.deepEqual(Object.keys(args).sort(), [...TOP_ORAL_14], '口头全字段信封应为 14 键（无 sourcePath）');
  for (const item of goodPeople[0].life) assertFull13(item, '052-F2 阿岚 life');
  stage.queueConfirm('entry-scene-brief');
  const first = await stage.raw(ENTRY, args, { callId: '052-F2-PROPOSE' });
  t.diagnostic(`[052-F2] raw propose = ${JSON.stringify(first)}`);
  assert.equal(first.ok, true, `新组合 propose 应成功：${JSON.stringify(first).slice(0, 700)}`);
  assert.equal(stage.host.asks.length, 1, 'propose 只应问提案确认一次');
  assert.equal(stage.asksIds()[0], 'entry-scene-brief');
  assert.equal(stage.starts.length, 0);
  assert.equal(stage.bookRows(), 0);
  assert.deepEqual(await stage.files(), {});
  assert.equal(stage.host.answerQueue.length, 0, '作者确认已按契约消耗');

  // 3) 同 callId 同参数重放：同一回执，不重复提问/读/派发/写盘。
  {
    const before = await snapshot(stage, reads);
    const replay = await stage.raw(ENTRY, args, { callId: '052-F2-PROPOSE' });
    const after = await snapshot(stage, reads);
    assert.deepEqual(replay, first, '同 callId 同请求应返回同一回执');
    assertNoNewEffects(stage, before, after, '052-F2 propose 同 callId 重放', { tool: false });
    assert.equal(stage.asksIds().length, 1, '重放不得重复提问');
  }
  // 4) 同 callId 不同指纹（换 owner）：conflict；原提案仍有效、授权不消耗。
  {
    const before = await snapshot(stage, reads);
    const conflict = await stage.raw(ENTRY, { ...args, owner: '作者口述·合成052·另一版' }, { callId: '052-F2-PROPOSE' });
    const after = await snapshot(stage, reads);
    assert.equal(conflict.ok, false, '同 callId 换请求不得冒充同一请求');
    assert.equal(conflict.code, 'entry_scene_conflict', JSON.stringify(conflict).slice(0, 400));
    assertNoNewEffects(stage, before, after, '052-F2 propose 不同指纹 conflict', { tool: false });
  }
  // 4b) 同 callId 换动作：同样 conflict，不消耗原提案。
  {
    const before = await snapshot(stage, reads);
    const conflict = await stage.raw(ENTRY, oralEnvelope('rehearse'), { callId: '052-F2-PROPOSE' });
    const after = await snapshot(stage, reads);
    assert.equal(conflict.ok, false, '同 callId 换动作不得静默通过');
    assert.equal(conflict.code, 'entry_scene_conflict', JSON.stringify(conflict).slice(0, 400));
    assertNoNewEffects(stage, before, after, '052-F2 propose 同 callId 换动作 conflict', { tool: false });
  }
  assert.equal(stage.host.asks.length, 1, '重放与冲突不得追加提问');
  assert.equal(stage.answers.length, 1, '重放与冲突不得消耗或追加授权');
  assert.equal(stage.starts.length, 0, '重放与冲突不得派发');

  // 5) 冲突不污染：原会话用新 callId 正常 rehearse；拒绝/冲突后的提案仍可用。
  stage.queueConfirm('entry-scene-actors');
  const firstBeat = await stage.entry('rehearse', oralEnvelope('rehearse'));
  assert.equal(firstBeat.ok, true, `冲突后原提案仍应可 rehearse：${JSON.stringify(firstBeat).slice(0, 700)}`);
  assert.equal(stage.starts.length, 2, '第一拍应派发两人各一次');
  assert.equal(stage.host.asks.length, 2, '仅新增一次演员确认');
  const rowA = firstBeat.rows.find(row => row.actor === CAST.a);
  assert.ok(rowA !== undefined && typeof rowA.ref === 'string' && rowA.state === 'candidate');

  // 6) respond 的同 callId 重放与不同指纹 conflict，同样不新增派发/提问。
  const respondArgs = oralEnvelope('respond', { selected: [rowA.ref], deliveries: [] });
  const second = await stage.raw(ENTRY, respondArgs, { callId: '052-F2-RESPOND' });
  t.diagnostic(`[052-F2] raw respond = ${JSON.stringify(second).slice(0, 500)}`);
  assert.equal(second.ok, true, `新组合第二拍应成功：${JSON.stringify(second).slice(0, 700)}`);
  assert.equal(stage.starts.length, 4, '两拍共 4 次 startActivation');
  {
    const before = await snapshot(stage, reads);
    const replay = await stage.raw(ENTRY, respondArgs, { callId: '052-F2-RESPOND' });
    const after = await snapshot(stage, reads);
    assert.deepEqual(replay, second, 'respond 同 callId 同请求应返回同一回执');
    assertNoNewEffects(stage, before, after, '052-F2 respond 同 callId 重放', { tool: false });
  }
  {
    const before = await snapshot(stage, reads);
    const conflict = await stage.raw(ENTRY, { ...respondArgs, selected: [] }, { callId: '052-F2-RESPOND' });
    const after = await snapshot(stage, reads);
    assert.equal(conflict.ok, false, 'respond 同 callId 换请求应为 conflict');
    assert.equal(conflict.code, 'entry_scene_conflict', JSON.stringify(conflict).slice(0, 400));
    assertNoNewEffects(stage, before, after, '052-F2 respond 不同指纹 conflict', { tool: false });
  }
  assert.equal(stage.starts.length, 4, '重放/冲突不得新增派发');
  assert.equal(stage.host.asks.length, 2, '重放/冲突不得新增提问');

  // 7) 第三拍仍 conflict（上限不回退）；discard 后无脏状态残留。
  const third = await stage.entry('respond', { selected: [rowA.ref], deliveries: [] });
  assert.equal(third.ok, false, '第三拍必须拒绝');
  assert.equal(third.code, 'entry_scene_conflict', JSON.stringify(third).slice(0, 300));
  assert.equal(stage.starts.length, 4, '第三拍不得新增派发');
  const discarded = await stage.entry('discard');
  assert.equal(discarded.ok, true);
  assert.equal(stage.bookRows(), 0);
  assert.deepEqual(await stage.files(), {}, '全流程不得写盘');
  assert.equal(stage.host.asks.length, 2, '全程只有提案确认与演员确认两问，无自动重试');
  assert.deepEqual(stage.answers.map(answer => answer.questionId), ['entry-scene-brief', 'entry-scene-actors']);
  assert.equal(stage.ledger.filter(entry => entry.kind === 'tool').every(entry => entry.name === ENTRY), true,
    '全程只应调用 writing_entry_scene，无降级独写');
});

/* -------------------------------------------------------------------------- */
/* F3. 空 life 条目保持合法（不全局禁空）                                         */
/* -------------------------------------------------------------------------- */

test('052-F3 空 life｜全员空 life 的普通口头提案仍到提案确认并可 discard；空 life 与正常材料可并存', async t => {
  const stage = await makeStage(t);
  const reads = instrumentReads(stage);

  stage.queueConfirm('entry-scene-brief');
  const empty = await stage.entry('propose', oralBriefOf([
    { name: CAST.a, life: [] },
    { name: CAST.b, life: [] },
  ]));
  assert.equal(empty.ok, true, `全员空 life 应保持合法：${JSON.stringify(empty).slice(0, 600)}`);
  assert.equal(empty.source.kind, 'oral');
  assert.deepEqual(empty.basisCounts, { fixed: 0, proposal: 0, rumor: 0, unknown: 0 });
  assert.deepEqual(stage.asksIds(), ['entry-scene-brief'], '空 life 仍应进入提案确认');
  assert.equal(stage.starts.length, 0);
  assert.equal(reads.length, 0);
  assert.equal(stage.bookRows(), 0);
  assert.deepEqual(await stage.files(), {});
  const discardedEmpty = await stage.entry('discard');
  assert.equal(discardedEmpty.ok, true);

  // 空 life 与带材料的人可以并存（不得因新组合边界而全局禁空/强制每人有材料）。
  stage.queueConfirm('entry-scene-brief');
  const mixed = await stage.entry('propose', oralBriefOf([
    { name: CAST.a, life: [{ kind: 'history', basis: 'proposal', text: HIST }] },
    { name: CAST.b, life: [] },
  ]));
  assert.equal(mixed.ok, true, `甲有材料、乙空 life 的提案应合法：${JSON.stringify(mixed).slice(0, 600)}`);
  assert.equal(mixed.peopleCount, 2);
  assert.equal(mixed.basisCounts.proposal, 1);
  const discardedMixed = await stage.entry('discard');
  assert.equal(discardedMixed.ok, true);
  assert.equal(stage.host.asks.length, 2, '两次提案各只问一次提案确认');
  assert.equal(stage.starts.length, 0);
  assert.equal(stage.bookRows(), 0);
  assert.deepEqual(await stage.files(), {});
  assert.equal(stage.ledger.filter(entry => entry.kind === 'tool').every(entry => entry.name === ENTRY), true);
});
