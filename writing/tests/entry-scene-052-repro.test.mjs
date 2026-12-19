/**
 * 0.2.52 入口兼容返修｜合成复现（repro-052）。
 *
 * 只经普通写作 apply（普通四开关 + entryScene:true；见 support/entry-scene-r2-harness 的 CONFIG）
 * 注册出的真实 writing_entry_scene 执行；不 import dist 内部模块，不直接取领域/工具内部函数。
 * 材料、人名、回句全部是本文件自造的合成渡口台账短句，不是小说正文，也不含真实作品、资料、
 * 账户、模型输出或旧开发树样本。
 *
 * 本轮真实复试的形状：0.2.52 只认 debtKind=promise/role=promisor 的中性全字段壳；含人物材料的
 * 13 键 life 实参却是 debtKind=debt/role=debtor，同组合在普通 Markdown propose 首条 history 被
 * 「第 1 位人物第 1 条 life：history 条目不允许 heard 字段」拒绝。
 * 本文件：
 *  - 052-A1/B1/B2/C2/C3：在未改动 dist 上保留该红；新组合（debt/debtor）与旧组合
 *    （promise/promisor）、稀疏形状三路对照，比对读许可/提案确认问题与 detail、逐人提案、
 *    briefId 等回执、每位演员实际 packet/prompt、rehearse→respond 两拍的候选/转述/回执。
 *  - 052-A0/A2/C1：材料自检、旧组合与稀疏对照、非中性跨类值仍拒绝（当前即绿）。
 * 修好后整份应转绿。
 */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  makeStage,
  singleQuestion,
  labelsOf,
  READ_CONFIRM,
  BRIEF_CONFIRM,
  ACTORS_CONFIRM,
  CANCEL,
} from './support/entry-scene-r2-harness.mjs';

/* -------------------------------------------------------------------------- */
/* 合成材料：合成渡口台账（全部自造、台账式短句，非小说正文）                   */
/* -------------------------------------------------------------------------- */

const NAMES = Object.freeze(['甲', '乙', '丙']);
const MD_PATH = '资料/合成渡口-052.md';
const OWNER = '作者口述·合成渡口052';
const CUTOFF = '入场前·合成渡口';
const AT = '合成时点·头更';
const PLACE = '合成渡口·候船棚';
const PROTAGONIST = '甲';
const LOCKED = Object.freeze(['主角只能是甲']);
const RESERVED = Object.freeze(['丙的旧船票留到下一场再核对']);

/** 每人 8 条：history×2（fixed）、feeling×2（1 fixed/1 proposal）、plan×2、doing×2。 */
const SLOT_SPECS = Object.freeze([
  { kind: 'history', basis: 'fixed' },
  { kind: 'history', basis: 'fixed' },
  { kind: 'feeling', basis: 'fixed' },
  { kind: 'feeling', basis: 'proposal' },
  { kind: 'plan', basis: 'fixed' },
  { kind: 'plan', basis: 'proposal' },
  { kind: 'doing', basis: 'fixed' },
  { kind: 'doing', basis: 'proposal' },
]);

function ledgerText(name, kind, ordinal) {
  switch (kind) {
    case 'history':
      return ordinal === 0
        ? `${name}在合成渡口候船棚核对过第 1 栏潮汐牌。`
        : `${name}在合成渡口缆桩旁点过第 2 捆缆绳。`;
    case 'feeling':
      return ordinal === 0
        ? `${name}对头更这趟渡船的安排有些拿不准。`
        : `${name}想起上一回候船时留下的潮渍，心里发闷。`;
    case 'plan':
      return ordinal === 0
        ? `${name}打算头更后把渡口台账重抄一页。`
        : `${name}打算天亮前再去缆桩旁确认水位线。`;
    case 'doing':
      return ordinal === 0
        ? `${name}正在把渡口台账摊在候船棚的木台上。`
        : `${name}正在给候船棚的号灯添油。`;
    default:
      throw new Error(`未知 kind：${String(kind)}`);
  }
}

function buildLedger() {
  const byName = new Map();
  const all = [];
  for (const name of NAMES) {
    const entries = [];
    const seen = new Map();
    for (const spec of SLOT_SPECS) {
      const ordinal = seen.get(spec.kind) ?? 0;
      seen.set(spec.kind, ordinal + 1);
      const text = ledgerText(name, spec.kind, ordinal);
      const entry = { kind: spec.kind, text, basis: spec.basis };
      if (spec.basis === 'fixed') entry.quote = text;
      entries.push(entry);
      all.push({ name, ...entry });
    }
    byName.set(name, entries);
  }
  return { byName, all };
}

const LEDGER = buildLedger();
const LIFE = LEDGER.byName;
const ALL_ENTRIES = LEDGER.all;

const MD_TEXT = [
  '# 052 合成渡口台账（离线测试自造材料）',
  '',
  '本文件是测试自造的台账式短句，不是小说正文，不含真实作品、资料、账户或模型输出。',
  '',
  ...ALL_ENTRIES.map(entry => `- ${entry.text}`),
  '',
].join('\n');

/** 9 个跨类默认字段：新组合即本轮真实复试的 debt/debtor；旧组合是 0.2.52 已认的 promise/promisor。 */
const NEUTRAL_OLD = Object.freeze({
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
const NEUTRAL_NEW = Object.freeze({ ...NEUTRAL_OLD, debtKind: 'debt', role: 'debtor' });
const FULL_FIELDS = Object.freeze(['kind', 'text', 'basis', 'quote', ...Object.keys(NEUTRAL_OLD)]);
const NEUTRAL_PAIRS = Object.freeze([
  Object.freeze({ debtKind: 'debt', role: 'debtor' }),
  Object.freeze({ debtKind: 'promise', role: 'promisor' }),
]);

const SHAPE_LABEL = Object.freeze({
  sparse: '稀疏形状',
  old: '旧组合(promise/promisor)',
  new: '新组合(debt/debtor)',
});

/** 稀疏形状只带 kind/text/basis（fixed 另带 quote）；全字段形状每条恰 13 键。 */
function lifeFor(shape, name) {
  return LIFE.get(name).map(entry => {
    const base = { kind: entry.kind, text: entry.text, basis: entry.basis };
    if (shape === 'sparse') {
      return entry.basis === 'fixed' ? { ...base, quote: entry.quote } : base;
    }
    const neutral = shape === 'old' ? NEUTRAL_OLD : NEUTRAL_NEW;
    return { ...base, quote: entry.basis === 'fixed' ? entry.quote : '', ...neutral };
  });
}

/* -------------------------------------------------------------------------- */
/* 15 键全信封（四动作声明并集）与每拍合成回包                                */
/* -------------------------------------------------------------------------- */

const ENVELOPE_KEYS = Object.freeze([
  'action', 'projectDir', 'sourcePath', 'owner', 'cutoff', 'at', 'place', 'protagonist',
  'locked', 'reserved', 'people', 'reach', 'selected', 'deliveries', 'changes',
]);
const EMPTY_PLACEHOLDER = Object.freeze({
  projectDir: '', sourcePath: '', owner: '', cutoff: '', at: '', place: '', protagonist: '',
  locked: [], reserved: [], people: [], reach: [], selected: [], deliveries: [], changes: [],
});
const PROPOSE_POPULATED = Object.freeze([
  'sourcePath', 'owner', 'cutoff', 'at', 'place', 'protagonist', 'locked', 'reserved', 'people',
]);

function fullEnvelope(action, applicable = {}) {
  return { action, ...structuredClone(EMPTY_PLACEHOLDER), ...applicable };
}

function proposeArgs(shape) {
  return fullEnvelope('propose', {
    sourcePath: MD_PATH,
    owner: OWNER,
    cutoff: CUTOFF,
    at: AT,
    place: PLACE,
    protagonist: PROTAGONIST,
    locked: [...LOCKED],
    reserved: [...RESERVED],
    people: NAMES.map(name => ({ name, life: lifeFor(shape, name) })),
  });
}

function miniProposeArgs(life, names = ['甲']) {
  return fullEnvelope('propose', {
    sourcePath: MD_PATH,
    owner: OWNER,
    cutoff: CUTOFF,
    at: AT,
    place: PLACE,
    protagonist: names[0],
    locked: [...LOCKED],
    reserved: [...RESERVED],
    people: names.map(name => ({ name, life: name === names[0] ? life : [] })),
  });
}

/** 防测试自己“假送全字段”：恰 15 键、未适用项为精确空占位、适用项非空。 */
function assertFullEnvelope(envelope, label, populated = []) {
  assert.deepEqual(Object.keys(envelope).sort(), [...ENVELOPE_KEYS].sort(),
    `${label} 应恰 15 个顶层键`);
  assert.equal(envelope.projectDir, '', `${label} projectDir 应为空串（工作区根）`);
  const used = new Set(populated);
  for (const key of ENVELOPE_KEYS) {
    if (key === 'action' || used.has(key)) continue;
    assert.deepEqual(envelope[key], EMPTY_PLACEHOLDER[key],
      `${label} 不适用项 ${key} 必须是精确空串/空数组占位`);
  }
  for (const key of populated) {
    const value = envelope[key];
    const populatedOk = Array.isArray(value) ? value.length > 0 : typeof value === 'string' && value.length > 0;
    assert.ok(populatedOk, `${label} 适用项 ${key} 应带真实值`);
  }
  return envelope;
}

/* 第一拍 / 第二拍的合成回包（全为本文件自造，非作品正文）。 */
const ACTION_1 = '把合成渡口台账合上，起身走到候船棚门口。';
const SPEECH_1 = '潮汐牌先别收，等头更的船过了再核。';
const SPEECH_2 = '窗下那盏号灯该添油了，别让它灭了。';
const HALF_1 = '潮汐牌先别收';
const NEW_PLACE = '合成渡口·候船棚门口';
const NEW_DOING = '在候船棚门口核对潮汐牌';
const SECOND_ACT = '把合成渡口台账夹回木架，退回候船棚里。';
const SECOND_SPEECH = '缆绳先按台账点一遍。';

const FIRST_REPLIES = Object.freeze({
  甲: { outcome: 'act', text: ACTION_1 },
  乙: { outcome: 'speak', text: SPEECH_1 },
  丙: { outcome: 'speak', text: SPEECH_2 },
});
const SECOND_REPLIES = Object.freeze({
  甲: { outcome: 'act', text: SECOND_ACT },
  乙: { outcome: 'speak', text: SECOND_SPEECH },
  丙: { outcome: 'silent', text: '' },
});

/** 同一 actor 第一次被唤醒按第一拍回包，第二次按第二拍回包（Map 必须真的写入计数）。 */
function syntheticReplies() {
  const seen = new Map();
  return packet => {
    const n = (seen.get(packet.actor) ?? 0) + 1;
    seen.set(packet.actor, n);
    return (n === 1 ? FIRST_REPLIES : SECOND_REPLIES)[packet.actor] ?? { outcome: 'silent', text: '' };
  };
}

function secondBeatArgs(first) {
  const rows = new Map(first.rows.map(row => [row.actor, row]));
  const rowOf = actor => {
    const row = rows.get(actor);
    assert.ok(row !== undefined && typeof row.ref === 'string', `${actor} 第一拍应有候选 ref`);
    return row;
  };
  const jia = rowOf('甲');
  const yi = rowOf('乙');
  const bing = rowOf('丙');
  return {
    selected: [jia.ref, yi.ref, bing.ref],
    deliveries: [
      { ref: jia.ref, to: '乙', channel: 'saw', fragment: ACTION_1, recognized: true },
      { ref: jia.ref, to: '丙', channel: 'saw', fragment: ACTION_1, recognized: true },
      { ref: yi.ref, to: '甲', channel: 'heard', fragment: SPEECH_1, recognized: true },
      { ref: yi.ref, to: '丙', channel: 'half_heard', fragment: HALF_1, recognized: false },
      { ref: bing.ref, to: '甲', channel: 'heard', fragment: SPEECH_2, recognized: true },
    ],
    changes: [{
      ref: jia.ref,
      actor: '甲',
      location: NEW_PLACE,
      doing: NEW_DOING,
      noticedBy: ['乙'],
      reach: [],
    }],
  };
}

/* -------------------------------------------------------------------------- */
/* 小工具                                                                      */
/* -------------------------------------------------------------------------- */

async function makeMarkdownStage(t) {
  const stage = await makeStage(t);
  await mkdir(join(stage.root, '资料'), { recursive: true });
  await writeFile(join(stage.root, MD_PATH), MD_TEXT, 'utf8');
  return stage;
}

/** 记录宿主 fs.readText（最外层只读入口），证明拒绝前没有先读源。 */
function instrumentReads(stage) {
  const fsService = stage.host.services.get('fs');
  const original = fsService.readText.bind(fsService);
  const log = [];
  fsService.readText = async (target, signal) => {
    log.push(typeof target?.displayPath === 'string' ? target.displayPath : String(target));
    return original(target, signal);
  };
  return log;
}

/** 普通注册对象上的 execute 计数：确认每次调用只进一次 execute（无自动重试/隐藏补发）。 */
function instrumentExecute(stage) {
  const tool = stage.host.registered.get('writing_entry_scene');
  assert.ok(tool !== undefined && typeof tool.execute === 'function',
    '普通 apply 应注册带 execute 的 writing_entry_scene');
  const original = tool.execute;
  let count = 0;
  tool.execute = async function countedExecute(...args) {
    count += 1;
    return original.apply(this, args);
  };
  return { get count() { return count; } };
}

/** 文件、持久存储行、书位的黑盒快照。 */
async function snapshotState(stage) {
  let domainRows = 0;
  for (const table of stage.backend.domains.values()) domainRows += table.size;
  return { files: await stage.files(), domainRows, bookRows: stage.bookRows() };
}

function askedQuestions(stage) {
  return stage.host.asks.map(request => {
    const question = singleQuestion(request);
    return { id: question.id, question: question.question, detail: question.detail, options: labelsOf(question) };
  });
}

/** 捕获抛出型 ToolArgsError 与业务失败回执，两者都算“被拒绝”。 */
async function attempt(call) {
  try {
    return { threw: false, result: await call() };
  } catch (error) {
    return { threw: true, error: { name: error?.name ?? 'Error', message: error?.message ?? String(error) } };
  }
}

function rejectionText(outcome) {
  return outcome.threw
    ? `抛出 ${outcome.error.name}: ${outcome.error.message}`
    : JSON.stringify(outcome.result).slice(0, 1600);
}

function assertSameText(label, expected, actual) {
  if (expected === actual) return;
  if (typeof expected !== 'string' || typeof actual !== 'string') {
    assert.fail(`${label} 应均为字符串：expected=${typeof expected}, actual=${typeof actual}`);
  }
  const limit = Math.min(expected.length, actual.length);
  let at = 0;
  while (at < limit && expected[at] === actual[at]) at += 1;
  assert.fail(`${label} 应在第 ${at} 个字符起不同（长度 ${expected.length}/${actual.length}）：\n`
    + `  A=${JSON.stringify(expected.slice(Math.max(0, at - 80), at + 160))}\n`
    + `  B=${JSON.stringify(actual.slice(Math.max(0, at - 80), at + 160))}`);
}

function assertSameQuestions(label, expected, actual) {
  assert.equal(actual.length, expected.length, `${label} 作者问题数量应一致`);
  for (let index = 0; index < expected.length; index += 1) {
    const left = expected[index];
    const right = actual[index];
    assert.equal(right.id, left.id, `${label} 第 ${index + 1} 问 id`);
    assert.equal(right.question, left.question, `${label} 第 ${index + 1} 问 question`);
    assert.deepEqual(right.options, left.options, `${label} 第 ${index + 1} 问 options`);
    assertSameText(`${label} 第 ${index + 1} 问（${left.id}）detail`, left.detail, right.detail);
  }
}

function refMaps(firstRows, secondRows) {
  const map = new Map();
  for (const row of firstRows ?? []) {
    if (typeof row.ref === 'string') map.set(row.ref, `<ref:first:${row.actor}>`);
  }
  for (const row of secondRows ?? []) {
    if (typeof row.ref === 'string') map.set(row.ref, `<ref:second:${row.actor}>`);
  }
  return map;
}

function normalizedRows(rows, map) {
  return (rows ?? []).map(row => (typeof row?.ref === 'string'
    ? { ...row, ref: map.get(row.ref) ?? `<unmapped:${row.ref}>` }
    : row));
}

function normalizeOutcome(result, map) {
  const out = { ...result };
  if (Array.isArray(out.rows)) out.rows = normalizedRows(out.rows, map);
  if (Array.isArray(out.retainable)) {
    out.retainable = out.retainable.map(ref => map.get(ref) ?? `<unmapped:${String(ref)}>`);
  }
  return out;
}

function replaceRefs(text, map) {
  let out = text;
  for (const [ref, token] of map) out = out.split(ref).join(token);
  return out;
}

/* -------------------------------------------------------------------------- */
/* 逐人材料期望与 packet/prompt 断言                                            */
/* -------------------------------------------------------------------------- */

function expectedDoing(name) {
  return LIFE.get(name)
    .filter(entry => entry.kind === 'doing')
    .map(entry => entry.text)
    .join('；')
    .slice(0, 600);
}

function expectedEntryLife(name) {
  const own = LIFE.get(name);
  const pick = kind => own.filter(entry => entry.kind === kind).map(entry => ({ text: entry.text, basis: entry.basis }));
  return {
    asOf: AT,
    history: pick('history'),
    feelings: pick('feeling'),
    plans: pick('plan'),
    doing: pick('doing'),
    sayings: [],
    obligations: [],
    unknowns: [],
  };
}

function callOf(stage, actor, round) {
  const calls = stage.starts.filter(call => call.actor === actor);
  assert.ok(calls[round - 1] !== undefined,
    `${actor} 应有第 ${round} 次 startActivation（实际 ${calls.length} 次）`);
  return calls[round - 1];
}

function assertNoReserved(packet, prompt, label) {
  assert.equal(JSON.stringify(packet).includes(RESERVED[0]), false, `${label} packet 不得投出作者保留事项`);
  assert.equal(prompt.includes(RESERVED[0]), false, `${label} prompt 不得投出作者保留事项`);
}

/** 本人只拿到自己的 life：其他两人的任何台账句都不得进 packet/prompt。 */
function assertOnlyOwnLife(packet, actor, prompt) {
  for (const name of NAMES) {
    if (name === actor) continue;
    for (const entry of LIFE.get(name)) {
      assert.equal(JSON.stringify(packet).includes(entry.text), false,
        `${actor} 的 packet 不得含 ${name} 的生活条目：${entry.text}`);
      assert.equal(prompt.includes(entry.text), false,
        `${actor} 的 prompt 不得含 ${name} 的生活条目：${entry.text}`);
    }
  }
  for (const entry of LIFE.get(actor)) {
    assert.ok(prompt.includes(entry.text), `${actor} 的 prompt 应含本人的生活条目：${entry.text}`);
  }
}

/** entryLife 只能投本人四类事实：不带 quote、不带任何跨类中性默认字段。 */
function assertEntryLife(packet, actor) {
  const { note, ...entryLife } = packet.entryLife;
  assert.equal(typeof note, 'string', `${actor} entryLife.note 应为字符串`);
  assert.ok(note.includes('这是你本人的入场前生活'), `${actor} entryLife.note 应说明是本人入场前生活`);
  assert.deepEqual(entryLife, expectedEntryLife(actor),
    `${actor} entryLife 只能是本人 history/feelings/plans/doing，不得夹带跨类中性默认或 quote`);
}

function assertFirstBeat(stage, actor) {
  const call = callOf(stage, actor, 1);
  const { packet, prompt } = call;
  assert.equal(packet.version, 1);
  assert.equal(packet.actor, actor);
  assert.deepEqual(packet.memories, []);
  assert.deepEqual(packet.relationships, []);
  assert.deepEqual(packet.situation, {
    location: PLACE,
    present: NAMES.filter(name => name !== actor),
    doing: expectedDoing(actor),
  }, `${actor} 第一拍 situation 应只含初始位置、在场与 doing`);
  assert.deepEqual(packet.perceived, []);
  for (const key of ['ownOutward', 'priorHeard', 'priorSaid', 'priorScene', 'priorActions']) {
    assert.equal(Object.hasOwn(packet, key), false, `第一拍 ${actor} 不得带 ${key}`);
  }
  assertEntryLife(packet, actor);
  assert.ok(prompt.startsWith('只反应眼前这一拍。仅使用下面的本角色材料：'),
    `${actor} 第一拍 prompt 应以既有角色提示开头`);
  assert.ok(prompt.includes(`"actor": "${actor}"`), `${actor} prompt 应标识本人 actor`);
  assert.ok(prompt.includes('"entryLife"'), `${actor} prompt 应带 entryLife`);
  assertOnlyOwnLife(packet, actor, prompt);
  assertNoReserved(packet, prompt, `第一拍 ${actor}`);
  return call;
}

/** 第二拍逐人可见细节：甲移位并自见变化；乙看见甲且被列 noticedBy；丙只收到匿名半句、未被通知变化。 */
function assertSecondBeat(stage) {
  const jia = callOf(stage, '甲', 2);
  const yi = callOf(stage, '乙', 2);
  const bing = callOf(stage, '丙', 2);

  // 甲：自己移动 + 明确 doing；自己知道自己的变化；听清乙丙；仍只见自己的 life。
  assert.equal(jia.packet.situation.location, NEW_PLACE);
  assert.equal(jia.packet.situation.doing, NEW_DOING);
  assert.deepEqual(jia.packet.situation.present, []);
  assert.deepEqual(jia.packet.situation.noticedChanges, [{ actor: '甲', from: PLACE, to: NEW_PLACE }]);
  assert.deepEqual(jia.packet.situation.audible, ['乙', '丙']);
  assert.deepEqual(jia.packet.perceived, [
    { channel: 'heard', fragment: SPEECH_1, recognizedFrom: '乙' },
    { channel: 'heard', fragment: SPEECH_2, recognizedFrom: '丙' },
  ]);
  assert.deepEqual(jia.packet.ownOutward.items, [{ kind: 'did', text: ACTION_1 }]);
  assert.ok(jia.prompt.includes(SPEECH_1), '甲 prompt 应含听清的乙整句');
  assert.ok(jia.prompt.includes(SPEECH_2), '甲 prompt 应含听清的丙整句');
  assert.ok(jia.prompt.includes(NEW_PLACE), '甲 prompt 应含自己的新位置');
  assert.ok(jia.prompt.includes(NEW_DOING), '甲 prompt 应含自己的新 doing');
  assert.ok(jia.prompt.includes('"noticedChanges"'), '甲 prompt 应带 noticedChanges');

  // 乙：看全并认出甲 → 被列 noticedBy：收到 noticedChanges、present 移除甲；只看到甲，不收到丙的半句。
  assert.equal(yi.packet.situation.location, PLACE);
  assert.equal(yi.packet.situation.doing, expectedDoing('乙'));
  assert.deepEqual(yi.packet.situation.present, ['丙']);
  assert.deepEqual(yi.packet.situation.noticedChanges, [{ actor: '甲', from: PLACE, to: NEW_PLACE }]);
  assert.deepEqual(yi.packet.situation.audible, ['甲', '丙']);
  assert.deepEqual(yi.packet.perceived, [{ channel: 'saw', fragment: ACTION_1, recognizedFrom: '甲' }]);
  assert.deepEqual(yi.packet.ownOutward.items, [{ kind: 'said', text: SPEECH_1 }]);
  assert.ok(yi.prompt.includes(ACTION_1), '乙 prompt 应含看见的甲动作');
  assert.ok(yi.prompt.includes(NEW_PLACE), '乙 prompt 应经 noticedChanges 知道甲的新位置');
  assert.ok(yi.prompt.includes('"noticedChanges"'), '乙 prompt 应带 noticedChanges');

  // 丙：无人向丙转送 → 未被列 noticedBy；对乙只半听且匿名，不补来源/整句；同时看见甲的动作。
  assert.equal(bing.packet.situation.location, PLACE);
  assert.equal(bing.packet.situation.doing, expectedDoing('丙'));
  assert.deepEqual(bing.packet.situation.present, ['甲', '乙']);
  assert.equal(Object.hasOwn(bing.packet.situation, 'noticedChanges'), false, '丙未被列 noticedBy，不得收 noticedChanges');
  assert.deepEqual(bing.packet.situation.audible, ['甲', '乙']);
  assert.deepEqual(bing.packet.perceived, [
    { channel: 'saw', fragment: ACTION_1, recognizedFrom: '甲' },
    { channel: 'half_heard', fragment: HALF_1 },
  ]);
  assert.equal(Object.hasOwn(bing.packet.perceived[1], 'recognizedFrom'), false, '半听匿名，不补来源');
  assert.deepEqual(bing.packet.ownOutward.items, [{ kind: 'said', text: SPEECH_2 }]);
  assert.ok(bing.prompt.includes(HALF_1), '丙 prompt 应含半句片段');
  assert.equal(bing.prompt.includes(SPEECH_1), false, '丙只看半句，不得补成整句');
  assert.equal(JSON.stringify(bing.packet).includes(SPEECH_1), false, '丙 packet 不得含乙的整句');
  assert.equal(JSON.stringify(bing.packet).includes(NEW_PLACE), false, '丙未被通知变化，不得知道甲的新位置');
  assert.equal(JSON.stringify(bing.packet).includes(NEW_DOING), false, '丙未被通知变化，不得知道甲的新 doing');

  for (const [actor, call] of [['甲', jia], ['乙', yi], ['丙', bing]]) {
    assert.deepEqual(call.packet.memories, []);
    assert.deepEqual(call.packet.relationships, []);
    assertEntryLife(call.packet, actor);
    assertOnlyOwnLife(call.packet, actor, call.prompt);
    assertNoReserved(call.packet, call.prompt, `第二拍 ${actor}`);
  }
}

/* -------------------------------------------------------------------------- */
/* propose 回执 / 问题 / detail / render 的共用断言                             */
/* -------------------------------------------------------------------------- */

function assertProposeReceipt(proposed, label) {
  assert.equal(proposed.ok, true, `${label} propose 回执 ok 应为 true`);
  assert.equal(proposed.action, 'propose');
  assert.equal(proposed.formalStateWritten, false);
  assert.equal(proposed.mode, 'opening');
  assert.match(proposed.briefId, /^entry-brief-[0-9a-f]{24}$/, `${label} briefId 形状`);
  assert.equal(proposed.source.kind, 'markdown');
  assert.equal(proposed.source.path, MD_PATH);
  assert.match(proposed.source.revision, /^sha256:[0-9a-f]{64}$/);
  assert.equal(proposed.source.owner, OWNER);
  assert.equal(proposed.source.cutoff, CUTOFF);
  assert.equal(proposed.at, AT);
  assert.equal(proposed.protagonist, PROTAGONIST);
  assert.deepEqual(proposed.locked, [...LOCKED]);
  assert.deepEqual(proposed.reserved, [...RESERVED]);
  assert.deepEqual(proposed.cast, NAMES.map(name => ({ name, doing: expectedDoing(name) })),
    `${label} 逐人提案 cast 应逐人给出 name 与 doing`);
  assert.deepEqual(proposed.basisCounts, { fixed: 15, proposal: 9, rumor: 0, unknown: 0 });
  assert.equal(proposed.peopleCount, NAMES.length);
  assert.equal(proposed.maxBeats, 2);
  assert.equal(proposed.maxCalls, 6);
  return proposed;
}

function assertProposeQuestions(questions, answers, proposed, label) {
  assert.deepEqual(questions.map(question => question.id), ['entry-scene-read', 'entry-scene-brief'],
    `${label} propose 只应问读许可与提案确认`);
  assert.deepEqual(answers.map(item => `${item.questionId}:${item.selected}`), [
    `entry-scene-read:${READ_CONFIRM}`,
    `entry-scene-brief:${BRIEF_CONFIRM}`,
  ], `${label} 作者实际选择应为只读许可 + 采用本场提案`);
  const [read, brief] = questions;
  assert.deepEqual(read.options, [READ_CONFIRM, CANCEL]);
  assert.deepEqual(brief.options, [BRIEF_CONFIRM, CANCEL]);

  // 读许可 detail：只有路径/所属人/截止点/时点/主角/人名，不含正文、引文或 revision。
  assert.ok(read.detail.includes('【只读权限 · 尚未读取这份 Markdown】'), `${label} 读许可 detail 标题`);
  for (const token of [MD_PATH, OWNER, CUTOFF, AT, PROTAGONIST, '本场人物（3 位）：甲、乙、丙']) {
    assert.ok(read.detail.includes(token), `${label} 读许可 detail 应含：${token}`);
  }
  for (const entry of ALL_ENTRIES) {
    assert.equal(read.detail.includes(entry.text), false, `${label} 读许可 detail 不得先泄露正文：${entry.text}`);
  }
  assert.equal(read.detail.includes('修订：'), false, `${label} 读许可 detail 不得含修订值`);
  assert.equal(read.detail.includes('sha256:'), false, `${label} 读许可 detail 不得含 revision`);

  // 提案确认 detail：逐人逐条完整展示，作者可核对；跨类中性默认不得变成人物属性。
  const detail = brief.detail;
  assert.ok(detail.includes('【本场开场提案 · 作者确认前请逐人逐条核对】'));
  assert.ok(detail.includes(`来源（工作区相对路径）：${MD_PATH}`));
  assert.ok(detail.includes(`修订：${proposed.source.revision}`));
  assert.ok(detail.includes(`所属人：${OWNER}`));
  assert.ok(detail.includes(`截止点：${CUTOFF}`));
  assert.ok(detail.includes(`同一入场时点：${AT}`));
  assert.ok(detail.includes(`地方：${PLACE}`));
  assert.ok(detail.includes(`主角：${PROTAGONIST}`));
  assert.ok(detail.includes(`已定条件（locked）：${LOCKED[0]}`));
  assert.ok(detail.includes(`作者保留事项（reserved）：${RESERVED[0]}`));
  assert.ok(detail.includes('本场人物（3 位）：甲、乙、丙'));
  assert.ok(detail.includes('材料区分：已定 15 / 主笔提议 9 / 传闻 0 / 未知 0'));
  assert.equal((detail.match(/文本：/g) ?? []).length, 24, `${label} 24 条逐条展示，不截断`);
  assert.equal((detail.match(/引文：「/g) ?? []).length, 15, `${label} 15 条 fixed 引文逐字展示`);
  assert.equal((detail.match(/引文：（无）/g) ?? []).length, 9, `${label} 9 条 proposal 无引文`);
  assert.equal(detail.includes('引文：「」'), false, `${label} 空 quote 不得展示成引文`);
  for (const token of ['heard=', 'origin=', 'sourceKnown=', 'meaningKnown=', 'belief=',
    'debtKind=', 'role=', 'counterparty=', 'status=']) {
    assert.equal(detail.includes(token), false, `${label} 跨类中性默认不得进入提案确认：${token}`);
  }
  let cursor = -1;
  for (const entry of ALL_ENTRIES) {
    const at = detail.indexOf(entry.text, cursor + 1);
    assert.ok(at > cursor, `${label} 逐人逐条顺序展示：${entry.text}`);
    cursor = at;
  }
  for (const header of [
    '【history｜本人经历（history）】共 2 条',
    '【feelings｜先前心情（feeling）】共 2 条',
    '【plans｜先前打算（plan）】共 2 条',
    '【doing｜入场时手头正在做的事（doing）】共 2 条',
    '【sayings｜听过的说法或典故（saying）】共 0 条',
    '【obligations｜欠付或承诺（obligation）】共 0 条',
    '【unknowns｜未决问题或疑惑（unknown）】共 0 条',
  ]) {
    assert.equal(detail.split(header).length - 1, 3, `${label} 逐人分类头应各出现 3 次：${header}`);
  }
  const blocks = detail.split(/\n━━ 第 \d+ 位人物：/u).slice(1);
  assert.equal(blocks.length, 3, `${label} 提案 detail 应逐人分 3 段`);
  for (let index = 0; index < NAMES.length; index += 1) {
    const name = NAMES[index];
    const head = `${name}${name === PROTAGONIST ? '（本场主角）' : ''} ━━`;
    assert.ok(blocks[index].startsWith(head), `${label} 第 ${index + 1} 段应以「${head}」开头`);
    assert.equal((blocks[index].match(/文本：/g) ?? []).length, 8, `${label} ${name} 应逐条展示 8 条`);
    assert.equal((blocks[index].match(/引文：「/g) ?? []).length, 5, `${label} ${name} 应有 5 条引文`);
    for (const entry of LIFE.get(name)) {
      assert.ok(blocks[index].includes(entry.text), `${label} 第 ${index + 1} 位 ${name} 的提案应含：${entry.text}`);
    }
  }
}

function assertProposeRender(stage, args, proposed, label) {
  const rendered = stage.renderEntry(args, proposed);
  assert.equal(typeof rendered, 'string', `${label} propose render 应为字符串`);
  assert.ok(rendered.includes('本场入场提案已由作者确认'), `${label} propose render 应说明已确认`);
  assert.ok(rendered.includes(MD_PATH), `${label} propose render 应含来源路径`);
  assert.ok(rendered.includes(proposed.source.revision), `${label} propose render 应含修订`);
  assert.ok(rendered.includes('本场人物：甲、乙、丙'), `${label} propose render 应含本场人物`);
  assert.ok(rendered.includes('材料计数：已定 15 / 提议 9 / 传闻 0 / 未知 0'), `${label} propose render 应含材料计数`);
  return rendered;
}

/* -------------------------------------------------------------------------- */
/* 普通 propose-only 流程与断言                                                */
/* -------------------------------------------------------------------------- */

async function runPropose(t, shape) {
  const stage = await makeMarkdownStage(t);
  const before = await snapshotState(stage);
  const reads = instrumentReads(stage);
  const probe = instrumentExecute(stage);
  stage.queueReadConfirm();
  stage.queueConfirm('entry-scene-brief');
  const args = proposeArgs(shape);
  assertFullEnvelope(args, `${SHAPE_LABEL[shape]} propose`, PROPOSE_POPULATED);
  const outcome = await attempt(() => stage.entry('propose', args));
  return { shape, stage, before, reads, probe, args, outcome };
}

/**
 * 记录原始返回与“拒绝前是否有副作用”，再把“应成功”的完整断言跑完。
 * 未修复时这里会失败，失败消息里保留 raw 失败原文与 0 提问/0 读/0 派发/0 写盘 观察。
 */
async function assertProposeOnlyFlow(flow, t) {
  const label = SHAPE_LABEL[flow.shape];
  const { stage, before, reads, probe, args } = flow;
  const text = rejectionText(flow.outcome);
  const after = await snapshotState(stage);
  const observed = {
    asks: stage.asksIds(),
    reads: reads.length,
    starts: stage.starts.length,
    prompts: stage.prompts.length,
    replies: stage.replies.length,
    resolves: stage.resolveCalls.length,
    bookRows: stage.bookRows(),
    domainRows: after.domainRows,
    filesUnchanged: JSON.stringify(after.files) === JSON.stringify(before.files),
    executeCount: probe.count,
  };
  t.diagnostic(`[052] ${label} propose 原始返回：${text.slice(0, 1000)}`);
  t.diagnostic(`[052] ${label} propose 观察：${JSON.stringify(observed)}`);
  assert.equal(flow.outcome.threw, false,
    `[${label}] propose 不应因参数形状抛错；实际：${text}；观察：${JSON.stringify(observed)}`);
  assert.equal(flow.outcome.result?.ok, true,
    `[${label}] 应经普通 Markdown propose 成功到读许可与提案确认；实际：${text}；观察：${JSON.stringify(observed)}`);
  const proposed = assertProposeReceipt(flow.outcome.result, label);
  const questions = askedQuestions(stage);
  const answers = [...stage.answers];
  assertProposeQuestions(questions, answers, proposed, label);
  const rendered = assertProposeRender(stage, args, proposed, label);
  assert.ok(reads.length > 0, `${label} 同意读许可后应确实读了这份 Markdown`);
  assert.equal(stage.starts.length, 0, `${label} propose 不派发演员`);
  assert.equal(stage.prompts.length, 0, `${label} propose 不产生 prompt`);
  assert.equal(stage.replies.length, 0, `${label} propose 不产生演员回包`);
  assert.equal(stage.resolveCalls.length, 0, `${label} propose 不进入运行端`);
  assert.equal(stage.host.asks.length, 2, `${label} propose 恰问两问`);
  assert.equal(probe.count, 1, `${label} propose 只经一次 execute（无自动重试）`);
  assert.equal(stage.bookRows(), 0, `${label} propose 不建书位`);
  assert.deepEqual(await snapshotState(stage), before, `${label} propose 确认资料不写盘、不建稳定行`);
  return { proposed, questions, answers, rendered };
}

/* -------------------------------------------------------------------------- */
/* 全链（propose→rehearse→respond 两拍）流程与断言                              */
/* -------------------------------------------------------------------------- */

async function runFullFlow(t, shape) {
  const label = SHAPE_LABEL[shape];
  const stage = await makeMarkdownStage(t);
  const before = await snapshotState(stage);
  const reads = instrumentReads(stage);
  const probe = instrumentExecute(stage);
  stage.actorReply = syntheticReplies();

  stage.queueReadConfirm();
  stage.queueConfirm('entry-scene-brief');
  const proposeUsed = proposeArgs(shape);
  assertFullEnvelope(proposeUsed, `${label} propose`, PROPOSE_POPULATED);
  const proposed = await stage.entry('propose', proposeUsed);
  assert.equal(proposed.ok, true,
    `[${label}] propose 应成功：${JSON.stringify(proposed).slice(0, 1600)}`);
  const askedAfterPropose = askedQuestions(stage);
  const answersAfterPropose = [...stage.answers];

  stage.queueConfirm('entry-scene-actors');
  const rehearseUsed = fullEnvelope('rehearse');
  assertFullEnvelope(rehearseUsed, `${label} rehearse`);
  const first = await stage.entry('rehearse', rehearseUsed);
  assert.equal(first.ok, true,
    `[${label}] rehearse 应成功：${JSON.stringify(first).slice(0, 1600)}`);
  const askedAfterRehearse = askedQuestions(stage);
  const answersAfterRehearse = [...stage.answers];

  const respondPayload = secondBeatArgs(first);
  const respondUsed = fullEnvelope('respond', respondPayload);
  assertFullEnvelope(respondUsed, `${label} respond`, ['selected', 'deliveries', 'changes']);
  const second = await stage.entry('respond', respondUsed);
  assert.equal(second.ok, true,
    `[${label}] respond 应成功：${JSON.stringify(second).slice(0, 1800)}`);
  const asked = askedQuestions(stage);
  const answers = [...stage.answers];

  const firstPackets = {};
  const firstPrompts = {};
  const secondPackets = {};
  const secondPrompts = {};
  for (const actor of NAMES) {
    firstPackets[actor] = callOf(stage, actor, 1).packet;
    firstPrompts[actor] = callOf(stage, actor, 1).prompt;
    secondPackets[actor] = callOf(stage, actor, 2).packet;
    secondPrompts[actor] = callOf(stage, actor, 2).prompt;
  }
  return {
    shape, stage, before, reads, probe, proposeUsed, proposed, askedAfterPropose, answersAfterPropose,
    rehearseUsed, first, askedAfterRehearse, answersAfterRehearse, respondPayload, respondUsed, second,
    asked, answers, firstPackets, firstPrompts, secondPackets, secondPrompts,
  };
}

/** 对一份全链 flow 做“实际内容”断言（不只看 ok / isError），并返回带 renders 的 flow。 */
async function assertFullFlow(flow) {
  const label = SHAPE_LABEL[flow.shape];
  const { stage, before, reads, probe, proposed, first, second, respondPayload } = flow;

  assertProposeReceipt(proposed, label);
  assertProposeQuestions(flow.askedAfterPropose, flow.answersAfterPropose, proposed, label);
  const proposeRendered = assertProposeRender(stage, flow.proposeUsed, proposed, label);

  // 三问：读许可 → 提案确认 → 单场演员费用确认；respond 不再新增作者问答。
  assert.deepEqual(flow.asked.map(question => question.id),
    ['entry-scene-read', 'entry-scene-brief', 'entry-scene-actors'], `${label} 全链问题序列`);
  assert.deepEqual(flow.answers.map(item => `${item.questionId}:${item.selected}`), [
    `entry-scene-read:${READ_CONFIRM}`,
    `entry-scene-brief:${BRIEF_CONFIRM}`,
    `entry-scene-actors:${ACTORS_CONFIRM}`,
  ], `${label} 全链作者实际选择`);
  const actorsQuestion = flow.asked[2];
  assert.deepEqual(actorsQuestion.options, [ACTORS_CONFIRM, CANCEL]);
  assert.ok(actorsQuestion.detail.startsWith(
    '本场 3 人；最多 2 拍（第二拍可不发生）；额外模型调用上限 6 次（每人每拍最多一次）。'),
  `${label} 演员费用确认 detail 应写清人数/拍数/调用上限`);
  for (const token of [
    '会为每个人物单独唤醒演员并产生额外模型调用和费用',
    '不写入正文、正式状态、账本或试读进度',
    '取消则不派发、不创建演员预设',
    '本场不能为得到不同回答反复重抽',
  ]) {
    assert.ok(actorsQuestion.detail.includes(token), `${label} actors detail 应含：${token}`);
  }

  // 第一拍回执与候选。
  assert.equal(first.action, 'rehearse');
  assert.equal(first.formalStateWritten, false);
  assert.equal(first.briefId, proposed.briefId);
  assert.equal(first.dispatched, 3);
  assert.deepEqual(first.dispatch, {
    runtimeEntered: 3, hostStartAttempts: 3, hostStarted: 3, hostStartUnknown: 0,
    hostSend: 'unknown', billed: 'unknown',
  });
  assert.deepEqual(first.retainable, []);
  assert.equal(first.peopleCount, 3);
  assert.equal(first.maxBeats, 2);
  assert.equal(first.maxCalls, 6);
  assert.deepEqual(first.rows.map(row => row.actor), [...NAMES]);
  const firstRows = new Map(first.rows.map(row => [row.actor, row]));
  const expectedFirst = new Map([
    ['甲', ['act', ACTION_1]],
    ['乙', ['speak', SPEECH_1]],
    ['丙', ['speak', SPEECH_2]],
  ]);
  for (const actor of NAMES) {
    const row = firstRows.get(actor);
    assert.equal(row.state, 'candidate', `${label} ${actor} 第一拍应为候选`);
    assert.equal(row.outcome, expectedFirst.get(actor)[0], `${label} ${actor} 第一拍 outcome`);
    assert.equal(row.text, expectedFirst.get(actor)[1], `${label} ${actor} 第一拍候选文本`);
    assert.match(row.ref, /^entry-beat-[0-9a-f]{16}$/, `${label} ${actor} 第一拍 ref 形状`);
  }

  // 第二拍回执与候选（含匿名半句、未被通知者）。
  assert.equal(second.action, 'respond');
  assert.equal(second.formalStateWritten, false);
  assert.equal(second.briefId, proposed.briefId);
  assert.equal(second.briefId, first.briefId);
  assert.equal(second.dispatched, 6);
  assert.deepEqual(second.dispatch, {
    runtimeEntered: 6, hostStartAttempts: 6, hostStarted: 6, hostStartUnknown: 0,
    hostSend: 'unknown', billed: 'unknown',
  });
  assert.deepEqual(second.retainable, respondPayload.selected,
    `${label} 第二拍 retainable 应是本次明选的第一拍 ref（按选择顺序）`);
  assert.equal(second.peopleCount, 3);
  assert.equal(second.maxBeats, 2);
  assert.equal(second.maxCalls, 6);
  assert.deepEqual(second.rows.map(row => row.actor), [...NAMES]);
  const secondRows = new Map(second.rows.map(row => [row.actor, row]));
  assert.equal(secondRows.get('甲').state, 'candidate');
  assert.equal(secondRows.get('甲').outcome, 'act');
  assert.equal(secondRows.get('甲').text, SECOND_ACT);
  assert.match(secondRows.get('甲').ref, /^entry-beat-[0-9a-f]{16}$/);
  assert.equal(secondRows.get('乙').state, 'candidate');
  assert.equal(secondRows.get('乙').outcome, 'speak');
  assert.equal(secondRows.get('乙').text, SECOND_SPEECH);
  assert.match(secondRows.get('乙').ref, /^entry-beat-[0-9a-f]{16}$/);
  assert.deepEqual(secondRows.get('丙'), { actor: '丙', state: 'silent' });

  // 两拍逐人实际收到的 packet/prompt。
  for (const actor of NAMES) assertFirstBeat(stage, actor);
  assertSecondBeat(stage);

  // 派发、问答、读源与零写盘的客观计数。
  assert.equal(stage.starts.length, 6, `${label} 两拍共 6 次 startActivation`);
  assert.equal(stage.prompts.length, 6);
  assert.equal(stage.replies.length, 6);
  assert.deepEqual(stage.starts.map(call => call.actor), [...NAMES, ...NAMES],
    `${label} 两拍各按 people 顺序各派一次`);
  assert.equal(stage.host.asks.length, 3, `${label} 第二拍不新增作者问答`);
  assert.equal(flow.asked.length, 3);
  assert.equal(flow.answersAfterRehearse.length, 3);
  assert.ok(reads.length > 0, `${label} 应确实读过来源`);
  assert.ok(stage.resolveCalls.length >= 1, `${label} 应确实进入过模型配置解析`);
  assert.equal(probe.count, 3, `${label} propose/rehearse/respond 各一次 execute，无自动重试`);
  assert.deepEqual(
    [...new Set(stage.ledger.filter(entry => entry.kind === 'tool').map(entry => entry.name))],
    ['writing_entry_scene'], `${label} 不得隐式降级调用其他写稿工具`,
  );
  assert.equal(stage.bookRows(), 0, `${label} 全链不建书位`);
  assert.deepEqual(await snapshotState(stage), before, `${label} 全链不写盘、不建稳定行`);

  const rehearseRendered = stage.renderEntry(flow.rehearseUsed, first);
  const respondRendered = stage.renderEntry(flow.respondUsed, second);
  assert.ok(rehearseRendered.includes('第一拍已返回候选'), `${label} rehearse render 应说明第一拍候选`);
  assert.ok(rehearseRendered.includes(ACTION_1) && rehearseRendered.includes(SPEECH_1)
    && rehearseRendered.includes(SPEECH_2), `${label} rehearse render 应展示候选文本`);
  assert.ok(respondRendered.includes('第二拍已返回候选'), `${label} respond render 应说明第二拍候选`);
  assert.ok(respondRendered.includes(SECOND_ACT) && respondRendered.includes(SECOND_SPEECH),
    `${label} respond render 应展示第二拍候选文本`);

  flow.renders = { propose: proposeRendered, rehearse: rehearseRendered, respond: respondRendered };
  return flow;
}

/* ========================================================================== */
/* 052-A0 合成材料自检（初始即绿）                                             */
/* ========================================================================== */

test('052-A0 合成材料自检：3 人×8 条、fixed 逐字引文/proposal quote=""、新组合 13 键且仅 debtKind/role 异于旧组合、15 键信封', () => {
  assert.equal(NAMES.length, 3, '至少 3 位人物');
  assert.equal(ALL_ENTRIES.length, 24);
  assert.equal(ALL_ENTRIES.filter(entry => entry.basis === 'fixed').length, 15);
  assert.equal(ALL_ENTRIES.filter(entry => entry.basis === 'proposal').length, 9);
  assert.equal(ALL_ENTRIES.filter(entry => entry.basis === 'proposal' && entry.quote !== undefined).length, 0,
    '稀疏形状的 proposal 不带 quote（全字段里才显式 quote=""）');
  for (const entry of ALL_ENTRIES) {
    assert.deepEqual([...entry.text].length > 0, true);
    assert.ok(MD_TEXT.includes(entry.text), `Markdown 应含合成台账句：${entry.text}`);
    if (entry.basis === 'fixed') assert.equal(entry.quote, entry.text, 'fixed 的 quote 应逐字等于台账句');
  }
  assert.deepEqual([...new Set(ALL_ENTRIES.map(entry => entry.kind))].sort(),
    ['doing', 'feeling', 'history', 'plan']);
  for (const name of NAMES) {
    const entries = LIFE.get(name);
    assert.equal(entries.length, 8);
    assert.equal(entries.filter(entry => entry.kind === 'history').length, 2);
    assert.equal(entries.filter(entry => entry.kind === 'feeling').length, 2);
    assert.equal(entries.filter(entry => entry.kind === 'plan').length, 2);
    assert.equal(entries.filter(entry => entry.kind === 'doing').length, 2);
  }
  for (const name of NAMES) {
    for (const entry of lifeFor('new', name)) {
      assert.deepEqual(Object.keys(entry), FULL_FIELDS, '新组合每条应恰 13 键（按声明顺序）');
      assert.deepEqual(Object.keys(entry).sort(), [...FULL_FIELDS].sort());
      assert.equal(entry.heard, 'whole');
      assert.equal(entry.origin, 'unknown');
      assert.equal(entry.sourceKnown, false);
      assert.equal(entry.meaningKnown, false);
      assert.equal(entry.belief, 'unknown');
      assert.equal(entry.debtKind, 'debt');
      assert.equal(entry.role, 'debtor');
      assert.equal(entry.counterparty, '');
      assert.equal(entry.status, 'open');
      assert.equal(entry.quote, entry.basis === 'fixed' ? entry.text : '');
    }
    for (let index = 0; index < LIFE.get(name).length; index += 1) {
      const fresh = lifeFor('new', name)[index];
      const old = lifeFor('old', name)[index];
      assert.deepEqual({ ...fresh, debtKind: 'promise', role: 'promisor' }, old,
        '旧组合应只在新组合基础上把 debtKind/role 改成 promise/promisor');
      const { debtKind, role, ...freshRest } = fresh;
      const { debtKind: oldKind, role: oldRole, ...oldRest } = old;
      assert.deepEqual(freshRest, oldRest, '除这一对外其余 11 键应逐值相同');
      assert.deepEqual({ debtKind, role }, { debtKind: 'debt', role: 'debtor' });
      assert.deepEqual({ debtKind: oldKind, role: oldRole }, { debtKind: 'promise', role: 'promisor' });
    }
  }
  for (const pair of NEUTRAL_PAIRS) {
    assert.ok(NAMES.length > 0);
    assert.deepEqual(Object.keys(pair).sort(), ['debtKind', 'role']);
  }
  for (const shape of ['sparse', 'old', 'new']) {
    const args = proposeArgs(shape);
    assertFullEnvelope(args, `${shape} propose`, PROPOSE_POPULATED);
    assert.equal(args.projectDir, '');
    assert.deepEqual(args.reach, []);
    assert.deepEqual(args.changes, []);
    assert.deepEqual(args.deliveries, []);
    assert.deepEqual(args.selected, []);
    assert.deepEqual(args.people.map(person => person.name), [...NAMES]);
  }
  assert.equal(Object.keys(proposeArgs('sparse').people[0].life[0]).length, 4,
    '稀疏 fixed 条目只带 kind/text/basis/quote');
  assert.equal(Object.keys(proposeArgs('sparse').people[0].life[3]).length, 3,
    '稀疏 proposal 条目只带 kind/text/basis');
  assert.equal(Object.keys(proposeArgs('old').people[0].life[0]).length, 13);
  assert.equal(Object.keys(proposeArgs('new').people[0].life[0]).length, 13);
  for (const entry of ALL_ENTRIES) {
    assert.equal(entry.text.includes('船票'), false, '保留事项不得与任何 life 文本重叠');
  }
  assert.ok(RESERVED[0].length >= 4);
  assert.equal(ALL_ENTRIES[0].kind, 'history');
  assert.equal(ALL_ENTRIES[0].basis, 'fixed');
  assert.equal(lifeFor('new', '甲')[0].kind, 'history');
  assert.equal(lifeFor('new', '甲')[0].heard, 'whole');
});

/* ========================================================================== */
/* 052-A1 初始红：新组合全 15 键信封经普通 Markdown propose                     */
/* ========================================================================== */

test('052-A1 初始红：新组合(debt/debtor) 13 键 life + 15 键信封经普通 Markdown propose 应到读许可与提案确认（未修复时保留原始失败）', async t => {
  const flow = await runPropose(t, 'new');
  assert.equal(Object.keys(flow.args).length, 15, 'propose 实参应恰 15 键');
  assert.equal(flow.args.projectDir, '');
  assert.deepEqual(flow.args.reach, []);
  assert.deepEqual(flow.args.changes, []);
  assert.deepEqual(flow.args.deliveries, []);
  assert.deepEqual(flow.args.selected, []);
  const first = flow.args.people[0].life[0];
  assert.equal(first.kind, 'history');
  assert.equal(Object.keys(first).length, 13, '第 1 位人物第 1 条 life 应恰 13 键');
  assert.equal(first.debtKind, 'debt');
  assert.equal(first.role, 'debtor');
  assert.equal(first.heard, 'whole');
  const evidence = await assertProposeOnlyFlow(flow, t);
  t.diagnostic(`[052-A1] 新组合 briefId=${evidence.proposed.briefId}；`
    + `asks=${evidence.questions.map(question => question.id).join(',')}；version=${evidence.proposed.source.revision}`);
});

/* ========================================================================== */
/* 052-A2 旧组合(promise/promisor) 与稀疏形状对照（当前即绿）                   */
/* ========================================================================== */

test('052-A2 旧组合(promise/promisor) 与稀疏形状同内容：读许可/提案确认、briefId、回执、render 逐字一致', async t => {
  const oldFlow = await runPropose(t, 'old');
  const sparseFlow = await runPropose(t, 'sparse');
  const oldEv = await assertProposeOnlyFlow(oldFlow, t);
  const sparseEv = await assertProposeOnlyFlow(sparseFlow, t);

  assert.deepEqual(oldEv.proposed, sparseEv.proposed,
    '旧组合与稀疏 propose 回执（briefId / revision / basisCounts / cast…）应逐字段一致');
  assert.equal(oldEv.proposed.briefId, sparseEv.proposed.briefId);
  assertSameQuestions('旧组合 vs 稀疏 propose', sparseEv.questions, oldEv.questions);
  assert.deepEqual(oldEv.answers, sparseEv.answers);
  assertSameText('旧组合 vs 稀疏 propose render', sparseEv.rendered, oldEv.rendered);
  t.diagnostic(`[052-A2] 旧组合/稀疏 briefId=${oldEv.proposed.briefId}/${sparseEv.proposed.briefId}；`
    + `asks=${sparseEv.questions.length}/${oldEv.questions.length}`);
});

/* ========================================================================== */
/* 052-B1 三路 propose 对照                                                     */
/* ========================================================================== */

test('052-B1 三路 propose 对照：新组合 vs 旧组合 vs 稀疏 的读许可/提案确认问题与 detail、逐人提案、briefId 等回执、render 逐字一致', async t => {
  const flows = {};
  for (const shape of ['sparse', 'old', 'new']) flows[shape] = await runPropose(t, shape);

  const evidence = {};
  for (const shape of ['sparse', 'old', 'new']) {
    evidence[shape] = await assertProposeOnlyFlow(flows[shape], t);
  }
  const sparse = evidence.sparse;

  for (const shape of ['old', 'new']) {
    const other = evidence[shape];
    const tag = SHAPE_LABEL[shape];
    assert.equal(other.proposed.briefId, sparse.proposed.briefId, `${tag} 与稀疏 briefId 应逐字相同`);
    assert.deepEqual(other.proposed, sparse.proposed, `${tag} 与稀疏 propose 回执应逐字段一致`);
    assertSameQuestions(`三路 propose（${tag} vs 稀疏）`, sparse.questions, other.questions);
    assert.deepEqual(other.answers, sparse.answers, `${tag} 与稀疏实际作者选择应一致`);
    assertSameText(`三路 propose render（${tag} vs 稀疏）`, sparse.rendered, other.rendered);
  }
  t.diagnostic(`[052-B1] 三路 briefId=${sparse.proposed.briefId}/${evidence.old.proposed.briefId}/${evidence.new.proposed.briefId}；`
    + `questions=${sparse.questions.length}/${evidence.old.questions.length}/${evidence.new.questions.length}；`
    + `cast=${sparse.proposed.cast.map(item => item.name).join('')}`);
});

/* ========================================================================== */
/* 052-B2 三路全链 rehearse→respond 对照                                        */
/* ========================================================================== */

test('052-B2 三路全链 rehearse→respond：两拍候选/转述/回执、逐人 packet/prompt、匿名半句与 render 逐段一致、0 写盘', async t => {
  const flows = {};
  for (const shape of ['sparse', 'old', 'new']) {
    flows[shape] = await runFullFlow(t, shape);
    flows[shape] = await assertFullFlow(flows[shape]);
  }
  const sparse = flows.sparse;

  const maps = {
    sparse: refMaps(sparse.first.rows, sparse.second.rows),
    old: refMaps(flows.old.first.rows, flows.old.second.rows),
    new: refMaps(flows.new.first.rows, flows.new.second.rows),
  };

  for (const shape of ['old', 'new']) {
    const other = flows[shape];
    const tag = SHAPE_LABEL[shape];
    assert.deepEqual(other.proposed, sparse.proposed, `${tag} 与稀疏 propose 回执应一致`);
    assert.equal(other.proposed.briefId, sparse.proposed.briefId, `${tag} 与稀疏 briefId 应相同`);
    assertSameQuestions(`全链三路（${tag} vs 稀疏）`, sparse.asked, other.asked);
    assert.deepEqual(other.answers, sparse.answers, `${tag} 与稀疏作者实际选择应一致`);
    assert.deepEqual(normalizeOutcome(other.first, maps[shape]),
      normalizeOutcome(sparse.first, maps.sparse), `${tag} 与稀疏第一拍回执（rows/retainable/dispatch）应一致`);
    assert.deepEqual(normalizeOutcome(other.second, maps[shape]),
      normalizeOutcome(sparse.second, maps.sparse), `${tag} 与稀疏第二拍回执（rows/retainable/dispatch）应一致`);
    for (const actor of NAMES) {
      assert.deepEqual(other.firstPackets[actor], sparse.firstPackets[actor],
        `第一拍 ${actor} 整份 packet 应逐字段一致（${tag}）`);
      assertSameText(`第一拍 ${actor} 完整 prompt（${tag}）`, sparse.firstPrompts[actor], other.firstPrompts[actor]);
      assert.deepEqual(other.secondPackets[actor], sparse.secondPackets[actor],
        `第二拍 ${actor} 整份 packet 应逐字段一致（${tag}）`);
      assertSameText(`第二拍 ${actor} 完整 prompt（${tag}）`, sparse.secondPrompts[actor], other.secondPrompts[actor]);
    }
    for (const key of ['propose', 'rehearse', 'respond']) {
      assertSameText(`render ${key}（${tag} vs 稀疏）`,
        replaceRefs(sparse.renders[key], maps.sparse),
        replaceRefs(other.renders[key], maps[shape]));
    }
  }

  t.diagnostic(`[052-B2] 三路 briefId=${sparse.proposed.briefId}/${flows.old.proposed.briefId}/${flows.new.proposed.briefId}；`
    + `starts=${sparse.stage.starts.length}/${flows.old.stage.starts.length}/${flows.new.stage.starts.length}；`
    + `asks=${sparse.asked.length}/${flows.old.asked.length}/${flows.new.asked.length}；`
    + `dispatched=${sparse.second.dispatched}/${flows.old.second.dispatched}/${flows.new.second.dispatched}；`
    + `retainable=${sparse.second.retainable.length}/${flows.old.second.retainable.length}/${flows.new.second.retainable.length}`);
});

/* ========================================================================== */
/* 052-C1 非中性边界：原来的拒绝仍拒绝（当前即绿）                              */
/* ========================================================================== */

const withoutKey = (value, key) => {
  const { [key]: _omitted, ...rest } = value;
  return rest;
};

test('052-C1 非中性跨类值/混合方向/部分填充/未知键仍拒绝：0 提问 0 读 0 派发 0 写盘；随后稀疏入口仍可用', async t => {
  const stage = await makeMarkdownStage(t);
  const before = await snapshotState(stage);
  const reads = instrumentReads(stage);
  const probe = instrumentExecute(stage);
  const base = structuredClone(lifeFor('new', '甲')[0]);
  assert.equal(base.kind, 'history');
  assert.equal(Object.keys(base).length, 13);
  assert.equal(base.debtKind, 'debt');
  assert.equal(base.role, 'debtor');

  const cases = [
    ['新壳+真实有对方 counterparty="乙"', [{ ...base, counterparty: '乙' }], 'result'],
    ['新壳+已了 status="done"', [{ ...base, status: 'done' }], 'result'],
    ['新壳+来源有实义 origin="in-world"', [{ ...base, origin: 'in-world' }], 'result'],
    ['新壳+非中性 heard="half"', [{ ...base, heard: 'half' }], 'result'],
    ['新壳仅换 role="promisor"（方向错配）', [{ ...base, role: 'promisor' }], 'result'],
    ['新壳仅换 debtKind="promise"（方向错配）', [{ ...base, debtKind: 'promise' }], 'result'],
    ['新壳缺 status（部分填充）', [withoutKey(base, 'status')], 'result'],
    ['history 只补 debtKind/role 中性对（部分填充）', [{
      kind: base.kind, text: base.text, basis: base.basis, quote: base.quote, debtKind: 'debt', role: 'debtor',
    }], 'result'],
    ['history 只带 heard="whole"（部分填充）', [{
      kind: base.kind, text: base.text, basis: base.basis, quote: base.quote, heard: 'whole',
    }], 'result'],
    ['新壳+未声明字段 ownerNote', [{ ...base, ownerNote: '' }], 'threw'],
  ];

  for (const [label, life, kind] of cases) {
    const outcome = await attempt(() => stage.entry('propose', miniProposeArgs(life)));
    const text = rejectionText(outcome);
    t.diagnostic(`[052-C1] ${label} → ${text.slice(0, 320)}`);
    assert.equal(stage.host.asks.length, 0, `${label} 必须在校验阶段被拒（不得先问作者）`);
    if (kind === 'threw') {
      assert.equal(outcome.threw, true, `${label} 应抛 ToolArgsError；实际：${text}`);
      assert.equal(outcome.error.name, 'ToolArgsError', `${label} 应抛 ToolArgsError；实际：${text}`);
    } else {
      assert.equal(outcome.threw, false, `${label} 不应抛参数错；实际：${text}`);
      assert.equal(outcome.result.ok, false, `${label} 应被拒绝；实际：${text}`);
      assert.equal(outcome.result.code, 'entry_scene_invalid', `${label} 应为 entry_scene_invalid；实际：${text}`);
    }
  }

  assert.equal(probe.count, cases.length, '每个坏形状只经一次 execute，无自动重试');
  assert.equal(stage.host.asks.length, 0, '非中性拒绝全程不得先问作者');
  assert.equal(reads.length, 0, '非中性拒绝不得读源');
  assert.equal(stage.starts.length, 0, '非中性拒绝 0 派发');
  assert.equal(stage.prompts.length, 0);
  assert.equal(stage.resolveCalls.length, 0);
  assert.equal(stage.bookRows(), 0);
  assert.deepEqual(await snapshotState(stage), before, '非中性拒绝全链 0 写盘');

  // 拒绝没有污染正常入口：随后稀疏 Markdown propose 仍成功，再正常 discard。
  stage.queueReadConfirm();
  stage.queueConfirm('entry-scene-brief');
  const valid = await stage.entry('propose', proposeArgs('sparse'));
  assert.equal(valid.ok, true, `拒绝后稀疏入口仍应可用：${JSON.stringify(valid).slice(0, 1200)}`);
  assert.deepEqual(stage.asksIds(), ['entry-scene-read', 'entry-scene-brief']);
  assert.ok(reads.length > 0, '合法稀疏 propose 才读源');
  const discarded = await stage.entry('discard');
  assert.equal(discarded.ok, true, `discard 应成功：${JSON.stringify(discarded).slice(0, 500)}`);
  assert.equal(probe.count, cases.length + 2);
  assert.equal(stage.starts.length, 0, '拒绝与 discard 全程 0 派发');
  assert.deepEqual(await snapshotState(stage), before, '有效 propose + discard 也不写盘');
});

/* ========================================================================== */
/* 052-C2 真实 saying / obligation 在全新中性壳下不被吞掉                       */
/* ========================================================================== */

const MIXED_SAY_TEXT = '合成说法：头更前后渡口的号灯会换一盏。';
const MIXED_DEBT_TEXT = '合成约定：乙答应替丙把缆绳点清。';
const MIXED_PROMISE_TEXT = '合成约定：丙答应替甲守好潮汐牌。';

/** 甲=saying(half/in-world/doubts) + 新中性对；乙=真实 debt/debtor；丙=真实 promise/promisor。 */
function mixedLife(shape, name) {
  if (name === '甲') {
    const base = { kind: 'saying', text: MIXED_SAY_TEXT, basis: 'rumor' };
    if (shape === 'sparse') {
      return [{ ...base, heard: 'half', origin: 'in-world', sourceKnown: false, meaningKnown: false, belief: 'doubts' }];
    }
    return [{
      ...base, quote: '', heard: 'half', origin: 'in-world', sourceKnown: false, meaningKnown: false, belief: 'doubts',
      debtKind: 'debt', role: 'debtor', counterparty: '', status: 'open',
    }];
  }
  if (name === '乙') {
    const base = { kind: 'obligation', text: MIXED_DEBT_TEXT, basis: 'proposal' };
    if (shape === 'sparse') return [{ ...base, debtKind: 'debt', role: 'debtor', counterparty: '丙', status: 'open' }];
    return [{
      ...base, quote: '', heard: 'whole', origin: 'unknown', sourceKnown: false, meaningKnown: false, belief: 'unknown',
      debtKind: 'debt', role: 'debtor', counterparty: '丙', status: 'open',
    }];
  }
  const base = { kind: 'obligation', text: MIXED_PROMISE_TEXT, basis: 'proposal' };
  if (shape === 'sparse') return [{ ...base, debtKind: 'promise', role: 'promisor', counterparty: '甲', status: 'open' }];
  return [{
    ...base, quote: '', heard: 'whole', origin: 'unknown', sourceKnown: false, meaningKnown: false, belief: 'unknown',
    debtKind: 'promise', role: 'promisor', counterparty: '甲', status: 'open',
  }];
}

function mixedProposeArgs(shape) {
  return fullEnvelope('propose', {
    sourcePath: MD_PATH,
    owner: OWNER,
    cutoff: CUTOFF,
    at: AT,
    place: PLACE,
    protagonist: PROTAGONIST,
    locked: [...LOCKED],
    reserved: [...RESERVED],
    people: NAMES.map(name => ({ name, life: mixedLife(shape, name) })),
  });
}

async function runMixedFlow(t, shape) {
  const label = shape === 'full' ? '全新中性壳(debt/debtor) saying/obligation' : '稀疏 saying/obligation 对照';
  const stage = await makeMarkdownStage(t);
  const before = await snapshotState(stage);
  const reads = instrumentReads(stage);
  const probe = instrumentExecute(stage);

  stage.queueReadConfirm();
  stage.queueConfirm('entry-scene-brief');
  const proposeUsed = mixedProposeArgs(shape);
  assertFullEnvelope(proposeUsed, `${label} propose`, PROPOSE_POPULATED);
  const proposed = await stage.entry('propose', proposeUsed);
  assert.equal(proposed.ok, true, `[${label}] propose 应成功：${JSON.stringify(proposed).slice(0, 1600)}`);
  const askedAfterPropose = askedQuestions(stage);

  stage.queueConfirm('entry-scene-actors');
  const rehearseUsed = fullEnvelope('rehearse');
  assertFullEnvelope(rehearseUsed, `${label} rehearse`);
  const first = await stage.entry('rehearse', rehearseUsed);
  assert.equal(first.ok, true, `[${label}] rehearse 应成功：${JSON.stringify(first).slice(0, 1600)}`);
  const asked = askedQuestions(stage);
  const packets = {};
  const prompts = {};
  for (const actor of NAMES) {
    packets[actor] = callOf(stage, actor, 1).packet;
    prompts[actor] = callOf(stage, actor, 1).prompt;
  }
  const renders = {
    propose: stage.renderEntry(proposeUsed, proposed),
    rehearse: stage.renderEntry(rehearseUsed, first),
  };
  return {
    shape, stage, before, reads, probe, proposeUsed, proposed, askedAfterPropose, rehearseUsed, first,
    asked, packets, prompts, renders,
  };
}

function assertMixedFlow(flow) {
  const label = flow.shape === 'full' ? '全新中性壳' : '稀疏对照';
  const { stage, proposed, first, asked, packets, prompts } = flow;

  assert.equal(proposed.source.kind, 'markdown');
  assert.equal(proposed.peopleCount, 3);
  assert.deepEqual(proposed.basisCounts, { fixed: 0, proposal: 2, rumor: 1, unknown: 0 });
  assert.deepEqual(proposed.cast.map(item => item.name), [...NAMES]);
  assert.equal(proposed.maxBeats, 2);
  assert.equal(proposed.maxCalls, 6);

  assert.deepEqual(asked.map(question => question.id),
    ['entry-scene-read', 'entry-scene-brief', 'entry-scene-actors'], `${label} 问题序列`);
  const detail = asked[1].detail;
  assert.equal((detail.match(/文本：/g) ?? []).length, 3, `${label} 应逐条展示 3 条`);
  assert.equal((detail.match(/引文：「/g) ?? []).length, 0, `${label} 三条都无实引文`);
  assert.equal((detail.match(/引文：（无）/g) ?? []).length, 3);
  assert.equal((detail.match(/说法属性：/g) ?? []).length, 1, `${label} 应只有 saying 一条显示说法属性`);
  assert.equal((detail.match(/方向与状态：/g) ?? []).length, 2, `${label} 应只有两条 obligation 显示方向与状态`);
  assert.ok(detail.includes('说法属性：heard=half（只听见半句）；origin=in-world（本世界说法）；'
    + 'sourceKnown=false（不知道出处）；meaningKnown=false（不懂含义）；belief=doubts（存疑）'),
  `${label} saying 的听闻/出处/信否应保留，不被中性壳覆盖`);
  assert.ok(detail.includes('方向与状态：debtKind=debt（欠付）；role=debtor（欠款人 debtor）；counterparty=丙；status=open（未结）'),
    `${label} 真实 debt/debtor 的方向与对方应保留`);
  assert.ok(detail.includes('方向与状态：debtKind=promise（承诺）；role=promisor（承诺人 promisor）；counterparty=甲；status=open（未结）'),
    `${label} 真实 promise/promisor 的方向与对方应保留`);
  assert.equal(detail.includes('heard=whole'), false, `${label} obligation 的中性 heard=whole 不得显示成属性`);
  assert.equal(detail.includes('counterparty=；'), false, `${label} 不得出现空的 counterparty`);
  assert.equal((detail.match(/debtKind=debt（欠付）/g) ?? []).length, 1,
    `${label} debt 只属于乙的真实 obligation，不得由甲 saying 的中性壳生成伪债务`);
  assert.equal((detail.match(/debtKind=promise（承诺）/g) ?? []).length, 1,
    `${label} promise 只属于丙的真实 obligation，不得由中性壳生成伪承诺`);

  // 甲：saying 保留；跨类 debt/debtor 中性壳必须被剥掉，不产生伪债务。
  const sayings = packets['甲'].entryLife.sayings;
  assert.deepEqual(sayings, [{
    text: MIXED_SAY_TEXT, basis: 'rumor', heard: 'half', origin: 'in-world',
    sourceKnown: false, meaningKnown: false, belief: 'doubts',
  }], `${label} 甲 saying 的听闻/出处/信否与文本应原样保留`);
  assert.equal(Object.hasOwn(sayings[0], 'debtKind'), false, 'saying 不得带中性 debtKind 壳');
  assert.equal(Object.hasOwn(sayings[0], 'role'), false, 'saying 不得带中性 role 壳');
  assert.equal(Object.hasOwn(sayings[0], 'counterparty'), false, 'saying 不得带中性 counterparty 壳');
  assert.equal(Object.hasOwn(sayings[0], 'status'), false, 'saying 不得带中性 status 壳');
  assert.deepEqual(packets['甲'].entryLife.obligations, []);
  assert.deepEqual(packets['甲'].entryLife.history, []);

  // 乙：真实 debt/debtor 应保留；heard 等 saying 中性壳必须被剥掉。
  const debts = packets['乙'].entryLife.obligations;
  assert.deepEqual(debts, [{
    text: MIXED_DEBT_TEXT, basis: 'proposal', debtKind: 'debt', role: 'debtor', counterparty: '丙', status: 'open',
  }], `${label} 乙真实 debt/debtor 应原样保留`);
  assert.equal(Object.hasOwn(debts[0], 'heard'), false, 'obligation 不得带中性 heard 壳');
  assert.equal(Object.hasOwn(debts[0], 'origin'), false);
  assert.equal(Object.hasOwn(debts[0], 'belief'), false);

  // 丙：真实 promise/promisor 应保留。
  const promises = packets['丙'].entryLife.obligations;
  assert.deepEqual(promises, [{
    text: MIXED_PROMISE_TEXT, basis: 'proposal', debtKind: 'promise', role: 'promisor', counterparty: '甲', status: 'open',
  }], `${label} 丙真实 promise/promisor 应原样保留`);
  assert.equal(Object.hasOwn(promises[0], 'heard'), false);
  assert.equal(packets['丙'].entryLife.sayings.length, 0);
  assert.equal(packets['甲'].entryLife.sayings.length, 1);
  assert.equal(packets['乙'].entryLife.sayings.length, 0);

  // 各自只拿到自己的材料；对方的说法/约定不得泄漏。
  const allMixedTexts = [
    ['甲', MIXED_SAY_TEXT], ['乙', MIXED_DEBT_TEXT], ['丙', MIXED_PROMISE_TEXT],
  ];
  for (const actor of NAMES) {
    assert.ok(prompts[actor].includes(allMixedTexts.find(([name]) => name === actor)[1]),
      `${label} ${actor} prompt 应含本人材料`);
    for (const [name, text] of allMixedTexts) {
      if (name === actor) continue;
      assert.equal(prompts[actor].includes(text), false, `${label} ${actor} prompt 不得含 ${name} 的材料`);
      assert.equal(JSON.stringify(packets[actor]).includes(text), false,
        `${label} ${actor} packet 不得含 ${name} 的材料`);
    }
    assertNoReserved(packets[actor], prompts[actor], `${label} ${actor}`);
    assert.deepEqual(packets[actor].memories, []);
    assert.deepEqual(packets[actor].relationships, []);
    assert.deepEqual(packets[actor].perceived, []);
  }
  const jiaLife = { ...packets['甲'].entryLife };
  delete jiaLife.note;
  assert.deepEqual(jiaLife, {
    asOf: AT, history: [], feelings: [], plans: [], doing: [],
    sayings: [{
      text: MIXED_SAY_TEXT, basis: 'rumor', heard: 'half', origin: 'in-world',
      sourceKnown: false, meaningKnown: false, belief: 'doubts',
    }],
    obligations: [], unknowns: [],
  });

  assert.equal(first.action, 'rehearse');
  assert.equal(first.briefId, proposed.briefId);
  assert.equal(first.dispatched, 3);
  assert.deepEqual(first.rows.map(row => row.actor), [...NAMES]);
  assert.equal(stage.starts.length, 3, `${label} 三人各派一次`);
  assert.equal(flow.probe.count, 2, `${label} propose + rehearse 各一次 execute`);
  assert.equal(stage.host.asks.length, 3);
  assert.ok(flow.reads.length > 0, `${label} 应读过来源`);
  assert.equal(stage.bookRows(), 0);
}

test('052-C2 真实 saying/obligation 在全新 debt/debtor 中性壳下照常生效：听闻/匿名/方向保留，不生成伪债务或伪承诺；与稀疏一致', async t => {
  const sparse = await runMixedFlow(t, 'sparse');
  assertMixedFlow(sparse);
  const full = await runMixedFlow(t, 'full');
  assertMixedFlow(full);

  assert.deepEqual(full.proposed, sparse.proposed, '全新中性壳与稀疏的 propose 回执应一致');
  assert.equal(full.proposed.briefId, sparse.proposed.briefId);
  assertSameQuestions('saying/obligation 新中性壳 vs 稀疏', sparse.asked, full.asked);
  assert.deepEqual(full.asked.map(question => question.id), sparse.asked.map(question => question.id));
  for (const actor of NAMES) {
    assert.deepEqual(full.packets[actor], sparse.packets[actor], `${actor} packet 应逐字段一致`);
    assertSameText(`${actor} 完整 prompt`, sparse.prompts[actor], full.prompts[actor]);
  }
  assertSameText('propose render', sparse.renders.propose, full.renders.propose);
  assertSameText('rehearse render', sparse.renders.rehearse, full.renders.rehearse);
  t.diagnostic(`[052-C2] 新中性壳/稀疏 briefId=${full.proposed.briefId}/${sparse.proposed.briefId}；`
    + `starts=${full.stage.starts.length}/${sparse.stage.starts.length}`);
});

/* ========================================================================== */
/* 052-C3 新组合下 fixed 引文仍逐字核对（当前红，修好后绿）                      */
/* ========================================================================== */

test('052-C3 新组合下 fixed 引文仍逐字核对：改写 quote 后在读源阶段拒绝、只问读许可、0 派发 0 写盘', async t => {
  const stage = await makeMarkdownStage(t);
  const before = await snapshotState(stage);
  const reads = instrumentReads(stage);
  const probe = instrumentExecute(stage);
  stage.queueReadConfirm();

  const args = proposeArgs('new');
  const first = args.people[0].life[0];
  assert.equal(first.basis, 'fixed');
  const tamperedQuote = `${first.quote}（合成改写）`;
  assert.equal(MD_TEXT.includes(tamperedQuote), false, '前提：改写后的引文不在 Markdown 原文中');
  first.quote = tamperedQuote;

  const outcome = await attempt(() => stage.entry('propose', args));
  const text = rejectionText(outcome);
  t.diagnostic(`[052-C3] 改写 fixed quote → ${text.slice(0, 800)}`);
  assert.equal(outcome.threw, false, `引文未命中不应抛参数错；实际：${text}`);
  assert.equal(outcome.result?.ok, false, `新组合下 fixed 引文被改写不应通过：${text}`);
  assert.equal(outcome.result.code, 'entry_scene_invalid', `引文未命中应 entry_scene_invalid：${text}`);
  assert.ok(outcome.result.message.includes('引文') && outcome.result.message.includes('逐字'),
    `引文未命中说明应点名逐字核对：${text}`);
  assert.deepEqual(stage.asksIds(), ['entry-scene-read'],
    '只应经过读许可；读源核对引文失败后不得再问提案确认');
  assert.ok(reads.length > 0, '同意读许可后应确实读源以逐字核对');
  assert.equal(stage.starts.length, 0, '引文失败 0 派发');
  assert.equal(stage.host.asks.length, 1);
  assert.equal(probe.count, 1, '引文失败只经一次 execute，无自动重试');
  assert.equal(stage.bookRows(), 0);
  assert.deepEqual(await snapshotState(stage), before, '引文失败不写盘');
});
