/**
 * 0.2.51 入口兼容｜普通注册入口的真实复现（repro 线）。
 *
 * 只在普通写作 apply（普通四开关 + entryScene:true，见 entry-scene-r2-harness 的 CONFIG）注册出的
 * 真实 writing_entry_scene 工具上执行：不从生产内部函数取数，不 import dist 里的内部模块。
 * 材料、人名、回包全部是本文件自造的合成台账句，不是作品正文，不含用户原文或旧开发树样本。
 *
 * 本文件分两组：
 *  - 051-A*：未改动树上的“初始红”与稀疏对照（顶层 15 键；68 条 life 全字段形状）。
 *  - 051-B* / 051-C*：稀疏 vs 全字段的逐段对照、两拍可见/匿名半句/保留，以及失败边界。
 */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  makeStage,
  singleQuestion,
  labelsOf,
  tick,
  READ_CONFIRM,
  BRIEF_CONFIRM,
  ACTORS_CONFIRM,
  CANCEL,
} from './support/entry-scene-r2-harness.mjs';

/* -------------------------------------------------------------------------- */
/* 合成材料（全部自造；台账式短句，非小说正文）                                 */
/* -------------------------------------------------------------------------- */

const NAMES = Object.freeze(['甲', '乙', '丙', '丁']);
const KINDS = Object.freeze(['history', 'feeling', 'plan', 'doing']);
const KIND_LABEL = Object.freeze({
  history: '已核经历',
  feeling: '原先心情',
  plan: '原先打算',
  doing: '手头事项',
});

const MD_PATH = '资料/合成台账-051.md';
const OWNER = '作者口述·合成台账051';
const CUTOFF = '入场前·合成台账';
const AT = '合成时点·一更';
const PLACE = '合成场地·内厅';
const PROTAGONIST = '甲';
const LOCKED = Object.freeze(['主角只能是甲']);
const RESERVED = Object.freeze(['丁的旧号牌留到下一场再说明']);

/** 恰 15 条主笔提议（其余 53 条 fixed 带逐字引文；quote="" 只出现在 proposal 条目）。 */
const PROPOSAL_INDEXES = new Set([0, 4, 9, 13, 18, 22, 27, 31, 36, 40, 45, 49, 54, 58, 63]);

/** 68 条 = 4 人 × 17 条；每条只取 history/feeling/plan/doing 之一，fixed/proposal 各归其位。 */
function buildLife() {
  const byName = new Map();
  let serial = 0;
  for (const name of NAMES) {
    const entries = [];
    for (let index = 0; index < 17; index += 1) {
      const global = serial;
      serial += 1;
      const kind = KINDS[index % 4];
      const proposal = PROPOSAL_INDEXES.has(global);
      const text = `${name}在合成台账第${String(global + 1).padStart(2, '0')}行登记了${KIND_LABEL[kind]}。`;
      entries.push({ kind, text, basis: proposal ? 'proposal' : 'fixed', quote: proposal ? '' : text });
    }
    byName.set(name, entries);
  }
  return { byName, serial };
}

const LIFE = buildLife();
const ENTRIES = NAMES.flatMap(name => LIFE.byName.get(name));

const MD_TEXT = [
  '# 051 合成台账（离线测试自造材料）',
  '',
  '本文件全部是测试自造的台账句，不是作品正文，不含任何用户原文或旧开发树样本。',
  '',
  ...ENTRIES.map(entry => `- ${entry.text}`),
  '',
].join('\n');

/** 9 个“跨类中性默认”字段（非适用 kind 也必须原样、不得变成角色已知事实）。 */
const FULL_NEUTRAL = Object.freeze({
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
const FULL_FIELDS = Object.freeze(['kind', 'text', 'basis', 'quote', ...Object.keys(FULL_NEUTRAL)]);

function sparseLife(name) {
  return LIFE.byName.get(name).map(entry => ({
    kind: entry.kind,
    text: entry.text,
    basis: entry.basis,
    ...(entry.basis === 'fixed' ? { quote: entry.quote } : {}),
  }));
}

function fullLife(name) {
  return LIFE.byName.get(name).map(entry => ({
    kind: entry.kind,
    text: entry.text,
    basis: entry.basis,
    quote: entry.basis === 'fixed' ? entry.quote : '',
    ...FULL_NEUTRAL,
  }));
}

/** 普通 Markdown propose：fullTop=true 时恰为 15 个顶层键（含 3 个不适用但为空的键）。 */
function proposeArgs({ fullTop = false, fullLifeFields = false } = {}) {
  const people = NAMES.map(name => ({
    name,
    life: fullLifeFields ? fullLife(name) : sparseLife(name),
  }));
  const base = {
    action: 'propose',
    sourcePath: MD_PATH,
    owner: OWNER,
    cutoff: CUTOFF,
    at: AT,
    place: PLACE,
    protagonist: PROTAGONIST,
    locked: [...LOCKED],
    reserved: [...RESERVED],
    people,
  };
  if (!fullTop) return base;
  return {
    action: base.action,
    projectDir: '',
    sourcePath: base.sourcePath,
    owner: base.owner,
    cutoff: base.cutoff,
    at: base.at,
    place: base.place,
    protagonist: base.protagonist,
    locked: base.locked,
    reserved: base.reserved,
    people: base.people,
    reach: [],
    changes: [],
    deliveries: [],
    selected: [],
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

/** 记录宿主 fs.readText 调用（最外层只读入口），用来证明失败前没有先读源。 */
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

/** 文件与持久存储行的黑盒快照（不把工作区登记当写盘）。 */
async function snapshotState(stage) {
  let domainRows = 0;
  for (const table of stage.backend.domains.values()) domainRows += table.size;
  return {
    files: await stage.files(),
    domainRows,
    bookRows: stage.bookRows(),
  };
}

function askedQuestions(stage) {
  return stage.host.asks.map(request => {
    const question = singleQuestion(request);
    return {
      id: question.id,
      question: question.question,
      detail: question.detail,
      options: labelsOf(question),
    };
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
    : JSON.stringify(outcome.result).slice(0, 1200);
}

function assertRejected(outcome, label) {
  if (outcome.threw) return outcome;
  assert.ok(outcome.result !== null && typeof outcome.result === 'object',
    `${label} 应被拒绝，实际返回：${rejectionText(outcome)}`);
  assert.equal(outcome.result.ok, false, `${label} 应被拒绝（抛错或 ok:false），实际：${rejectionText(outcome)}`);
  return outcome;
}

/* -------------------------------------------------------------------------- */
/* 051-A0 合成材料自检（初始即绿）                                              */
/* -------------------------------------------------------------------------- */

test('051-A0 合成材料自检：68 条 = 4×17，仅 history/feeling/plan/doing，全字段每条 13 键，15 条 quote=""', () => {
  assert.equal(NAMES.length * 17, 68);
  assert.equal(ENTRIES.length, 68);
  const kinds = new Set(ENTRIES.map(entry => entry.kind));
  assert.deepEqual([...kinds].sort(), [...KINDS].sort());
  assert.deepEqual([...new Set(ENTRIES.map(entry => entry.basis))].sort(), ['fixed', 'proposal']);
  assert.equal(ENTRIES.filter(entry => entry.basis === 'fixed').length, 53);
  assert.equal(ENTRIES.filter(entry => entry.basis === 'proposal').length, 15);
  assert.equal(ENTRIES.filter(entry => entry.quote === '').length, 15, '恰 15 条 quote=""（均 proposal）');
  assert.equal(ENTRIES.filter(entry => entry.basis === 'proposal' && entry.quote !== '').length, 0);
  assert.equal(ENTRIES.filter(entry => entry.basis === 'fixed' && entry.quote !== entry.text).length, 0);
  for (const entry of ENTRIES) {
    assert.ok(MD_TEXT.includes(entry.quote === '' ? entry.text : entry.quote), `Markdown 应含合成句：${entry.text}`);
  }
  for (const name of NAMES) {
    const entries = LIFE.byName.get(name);
    assert.equal(entries.length, 17);
    assert.equal(entries.filter(entry => entry.kind === 'history').length, 5);
    assert.equal(entries.filter(entry => entry.kind === 'feeling').length, 4);
    assert.equal(entries.filter(entry => entry.kind === 'plan').length, 4);
    assert.equal(entries.filter(entry => entry.kind === 'doing').length, 4);
  }
  // 全字段形状：每条 13 个键，中性默认组合逐字一致；不适用值绝不非空。
  for (const name of NAMES) {
    for (const entry of fullLife(name)) {
      assert.deepEqual(Object.keys(entry), FULL_FIELDS);
      for (const [key, value] of Object.entries(FULL_NEUTRAL)) assert.deepEqual(entry[key], value, `中性默认 ${key}`);
    }
  }
  // 顶层两形态：稀疏 10 键；全顶层恰 15 键（多 projectDir/reach/changes/deliveries/selected）。
  assert.equal(Object.keys(proposeArgs()).length, 10);
  const fullTop = proposeArgs({ fullTop: true });
  assert.equal(Object.keys(fullTop).length, 15);
  assert.deepEqual(Object.keys(fullTop).sort(), [
    'action', 'at', 'changes', 'cutoff', 'deliveries', 'locked', 'owner', 'people',
    'place', 'projectDir', 'protagonist', 'reach', 'reserved', 'selected', 'sourcePath',
  ].sort());
  // 作者保留事项不得与任何 life 文本重叠（否则 brief 会被 reserved 冲突拒绝）。
  for (const entry of ENTRIES) assert.equal(entry.text.includes('旧号牌'), false);
});

/* -------------------------------------------------------------------------- */
/* 051-A1 初始红①：顶层 15 键齐全的普通 Markdown propose                        */
/* -------------------------------------------------------------------------- */

test('051-A1 初始红①：普通 Markdown propose 顶层 15 键齐全（projectDir=""、reach=[]、changes/deliveries/selected=[]）应成功到资料确认', async t => {
  const stage = await makeMarkdownStage(t);
  const before = await snapshotState(stage);
  const reads = instrumentReads(stage);
  const args = proposeArgs({ fullTop: true });
  assert.equal(Object.keys(args).length, 15, '顶层应为 15 个键');
  assert.equal(args.projectDir, '');
  assert.deepEqual(args.reach, []);
  assert.deepEqual(args.changes, []);
  assert.deepEqual(args.deliveries, []);
  assert.deepEqual(args.selected, []);
  stage.queueReadConfirm();
  stage.queueConfirm('entry-scene-brief');

  const outcome = await attempt(() => stage.entry('propose', args));
  const text = rejectionText(outcome);
  t.diagnostic(`[051-A1] 15 键普通 Markdown propose 实际返回：${text}`);

  assert.equal(outcome.threw, false,
    `顶层 15 键齐全的普通 Markdown propose 不应因“额外参数”抛错；实际：${text}`);
  assert.equal(outcome.result.ok, true,
    `顶层 15 键齐全的普通 Markdown propose 应成功到资料确认；实际：${text}`);
  const proposed = outcome.result;
  assert.match(proposed.briefId, /^entry-brief-[0-9a-f]{24}$/);
  assert.equal(proposed.source.kind, 'markdown');
  assert.equal(proposed.source.path, MD_PATH);
  assert.equal(proposed.peopleCount, 4);
  assert.deepEqual(proposed.basisCounts, { fixed: 53, proposal: 15, rumor: 0, unknown: 0 });

  // 真失败了也必须留下行为证据：它必须是在“读源/提问”之前被拒的，而非隐式重试或降级。
  assert.equal(reads.length > 0, outcome.result.ok === true, 'only a successful propose may read the source');
  assert.deepEqual(stage.asksIds(), ['entry-scene-read', 'entry-scene-brief'],
    '成功时必须实际经过读许可与提案确认两问');
  assert.equal(stage.starts.length, 0, 'propose 不派发演员');
  assert.equal(stage.resolveCalls.length, 0, 'propose 不进入运行端');
  assert.deepEqual(await snapshotState(stage), before, 'propose 确认资料不得写盘、不得建书位/稳定行');
});

/* -------------------------------------------------------------------------- */
/* 051-A2 初始红②：68 条 life 全字段形状                                       */
/* -------------------------------------------------------------------------- */

test('051-A2 初始红②：68 条 life 全字段形状（每条 13 字段、15 条 quote=""、跨类中性默认）应经普通 Markdown propose 被接受', async t => {
  const stage = await makeMarkdownStage(t);
  const args = proposeArgs({ fullLifeFields: true });
  assert.equal(Object.keys(args).length, 10, '本件只带普通顶层键，先把失败定位到 life 全字段');
  const entries = args.people.flatMap(person => person.life);
  assert.equal(entries.length, 68);
  for (const entry of entries) assert.equal(Object.keys(entry).length, 13);
  assert.equal(entries.filter(entry => entry.quote === '').length, 15);

  stage.queueReadConfirm();
  stage.queueConfirm('entry-scene-brief');
  const outcome = await attempt(() => stage.entry('propose', args));
  const text = rejectionText(outcome);
  t.diagnostic(`[051-A2] 68 条全字段 life 实际返回：${text}`);

  assert.equal(outcome.threw, false, `68 条全字段 life 不应因参数形状抛错；实际：${text}`);
  assert.equal(outcome.result.ok, true,
    `68 条全字段 life 应被接受并走到读许可+提案确认；实际：${text}`);
  const proposed = outcome.result;
  assert.match(proposed.briefId, /^entry-brief-[0-9a-f]{24}$/);
  assert.deepEqual(proposed.basisCounts, { fixed: 53, proposal: 15, rumor: 0, unknown: 0 });
  assert.deepEqual(stage.asksIds(), ['entry-scene-read', 'entry-scene-brief'],
    '全字段 life 同内容应到达读许可与提案确认');
  assert.equal(stage.starts.length, 0);
  assert.equal(stage.resolveCalls.length, 0);
  assert.equal(stage.bookRows(), 0);
});

/* -------------------------------------------------------------------------- */
/* 051-A3 稀疏对照（初始绿）                                                    */
/* -------------------------------------------------------------------------- */

test('051-A3 稀疏对照：同内容只带 kind/text/basis（fixed 另带 quote）应成功，并实际经过读许可→提案确认', async t => {
  const stage = await makeMarkdownStage(t);
  const before = await snapshotState(stage);
  const reads = instrumentReads(stage);
  stage.queueReadConfirm();
  stage.queueConfirm('entry-scene-brief');

  const proposed = await stage.entry('propose', proposeArgs());
  assert.equal(proposed.ok, true, `稀疏 Markdown propose 应成功：${JSON.stringify(proposed).slice(0, 800)}`);
  assert.equal(proposed.action, 'propose');
  assert.equal(proposed.formalStateWritten, false);
  assert.equal(proposed.mode, 'opening');
  assert.match(proposed.briefId, /^entry-brief-[0-9a-f]{24}$/);
  assert.equal(proposed.source.kind, 'markdown');
  assert.equal(proposed.source.path, MD_PATH);
  assert.match(proposed.source.revision, /^sha256:[0-9a-f]{64}$/);
  assert.equal(proposed.source.owner, OWNER);
  assert.equal(proposed.source.cutoff, CUTOFF);
  assert.equal(proposed.at, AT);
  assert.equal(proposed.protagonist, PROTAGONIST);
  assert.deepEqual(proposed.locked, [...LOCKED]);
  assert.deepEqual(proposed.reserved, [...RESERVED]);
  assert.deepEqual(proposed.cast.map(item => item.name), [...NAMES]);
  assert.deepEqual(proposed.basisCounts, { fixed: 53, proposal: 15, rumor: 0, unknown: 0 });
  assert.equal(proposed.peopleCount, 4);
  assert.equal(proposed.maxBeats, 2);
  assert.equal(proposed.maxCalls, 8);
  assert.ok(reads.length > 0, '同意读许可后确实读了这一份 Markdown');

  // 两问都真实经过宿主 userQuestions，不是测试直接调内部确认函数。
  assert.deepEqual(stage.asksIds(), ['entry-scene-read', 'entry-scene-brief']);
  assert.deepEqual(stage.answers.map(item => `${item.questionId}:${item.selected}`), [
    'entry-scene-read:允许只读这份资料',
    'entry-scene-brief:使用本场开场提案',
  ]);
  const [readQuestion, briefQuestion] = askedQuestions(stage);
  assert.deepEqual(readQuestion.options, [READ_CONFIRM, CANCEL]);
  assert.deepEqual(briefQuestion.options, [BRIEF_CONFIRM, CANCEL]);

  // 只读确认 detail：只有路径/所属人/截止点/时点/主角/人名，不含正文、引文、修订。
  assert.ok(readQuestion.detail.includes('【只读权限 · 尚未读取这份 Markdown】'));
  for (const token of [MD_PATH, OWNER, CUTOFF, AT, PROTAGONIST, '本场人物（4 位）：甲、乙、丙、丁']) {
    assert.ok(readQuestion.detail.includes(token), `读许可 detail 应含：${token}`);
  }
  assert.equal(readQuestion.detail.includes(ENTRIES[0].text), false, '读许可 detail 不得先泄露正文');
  assert.equal(readQuestion.detail.includes('修订：'), false, '读许可 detail 不得含修订值');
  assert.equal(readQuestion.detail.includes('sha256:'), false, '读许可 detail 不得含 revision');

  // 提案确认 detail：逐人逐条完整展示实际采用的内容、引文与计数，作者才能核对。
  assert.ok(briefQuestion.detail.includes('【本场开场提案 · 作者确认前请逐人逐条核对】'));
  assert.ok(briefQuestion.detail.includes(`来源（工作区相对路径）：${MD_PATH}`));
  assert.ok(briefQuestion.detail.includes(`修订：${proposed.source.revision}`));
  assert.ok(briefQuestion.detail.includes('材料区分：已定 53 / 主笔提议 15 / 传闻 0 / 未知 0'));
  assert.ok(briefQuestion.detail.includes(`作者保留事项（reserved）：${RESERVED[0]}`));
  assert.equal((briefQuestion.detail.match(/文本：/g) ?? []).length, 68, '68 条逐条展示，不截断');
  assert.equal((briefQuestion.detail.match(/引文：「/g) ?? []).length, 53, '53 条 fixed 引文逐字展示');
  assert.equal(briefQuestion.detail.includes('引文：「」'), false, '空引文不得作为引文展示');
  for (const entry of [ENTRIES[0], ENTRIES[37], ENTRIES[67]]) {
    assert.ok(briefQuestion.detail.includes(entry.text), `提案 detail 应含合成文本：${entry.text}`);
  }

  // 未试演：0 派发、0 运行端、0 问题（只有上述两问）、0 写盘。
  assert.equal(stage.starts.length, 0);
  assert.equal(stage.prompts.length, 0);
  assert.equal(stage.replies.length, 0);
  assert.equal(stage.resolveCalls.length, 0);
  assert.equal(stage.host.asks.length, 2);
  assert.equal(stage.bookRows(), 0);
  assert.deepEqual(await snapshotState(stage), before, 'propose 确认后文件与稳定行应原样');
});

/* -------------------------------------------------------------------------- */
/* 051-B / C 共用：全字段信封、合成回包与逐人材料断言                            */
/* -------------------------------------------------------------------------- */

/** 普通注册 schema 的 15 个顶层参数键（四个动作 declared 字段的并集）。 */
const ENVELOPE_KEYS = Object.freeze([
  'action', 'projectDir', 'sourcePath', 'owner', 'cutoff', 'at', 'place', 'protagonist',
  'locked', 'reserved', 'people', 'reach', 'selected', 'deliveries', 'changes',
]);
const ENVELOPE_EMPTY = Object.freeze({
  projectDir: '', sourcePath: '', owner: '', cutoff: '', at: '', place: '', protagonist: '',
  locked: [], reserved: [], people: [], reach: [], selected: [], deliveries: [], changes: [],
});

/** 全字段信封：15 键齐全；不适用项精确为空串/空数组；适用项由 applicable 给真实值。 */
function fullEnvelope(action, applicable = {}) {
  return { action, ...structuredClone(ENVELOPE_EMPTY), ...applicable };
}

/** 口头全字段信封：与 Markdown 同形，但按旧契约不带 sourcePath 键。 */
function oralFullEnvelope(applicable = {}) {
  const envelope = fullEnvelope('propose', applicable);
  delete envelope.sourcePath;
  return envelope;
}

/** 防测试自己“假送全字段”：确认 15 键齐全、未适用项都是空占位、适用项不是空值。 */
function assertFullEnvelopeShape(envelope, label, populated = []) {
  assert.deepEqual(Object.keys(envelope).sort(), [...ENVELOPE_KEYS].sort(), `${label} 全字段信封应恰 15 个顶层键`);
  assert.equal(envelope.projectDir, '', `${label} projectDir 空串=工作区根`);
  for (const key of ENVELOPE_KEYS) {
    if (key === 'action' || key === 'projectDir' || populated.includes(key)) continue;
    assert.deepEqual(envelope[key], ENVELOPE_EMPTY[key], `${label} 不适用项 ${key} 必须是空串/空数组占位`);
  }
  for (const key of populated) {
    const value = envelope[key];
    assert.ok(value !== '' && value !== undefined && value !== null
      && (!Array.isArray(value) || value.length > 0), `${label} 适用项 ${key} 应带真实值`);
  }
  return envelope;
}

/* 第一拍 / 第二拍的合成回包（全为本文件自造，非作品正文）。 */
const ACTION_MAIN = '把合成台账合上，起身走到内厅门口。';
const SPEECH_B = '这页合成台账先放进柜里，明日再核。';
const SPEECH_C = '窗下那盏灯该添油了，别让它灭了。';
const HALF_B = '这页合成台账先放进柜里';
const HALF_C = '窗下那盏灯该添油了';
const NEW_PLACE = '合成场地·内厅门口';
const NEW_DOING = '在门口核对合成台账';
const SECOND_ACT = '把账签夹回合成台账，退半步站定。';
const SECOND_SPEAK_B = '明日先核这一页。';
const SECOND_SPEAK_D = '我先守着灯。';

const FIRST_REPLIES = Object.freeze({
  甲: { outcome: 'act', text: ACTION_MAIN },
  乙: { outcome: 'speak', text: SPEECH_B },
  丙: { outcome: 'speak', text: SPEECH_C },
  丁: { outcome: 'silent', text: '' },
});
const SECOND_REPLIES = Object.freeze({
  甲: { outcome: 'act', text: SECOND_ACT },
  乙: { outcome: 'speak', text: SECOND_SPEAK_B },
  丙: { outcome: 'silent', text: '' },
  丁: { outcome: 'speak', text: SECOND_SPEAK_D },
});

/** 同一 actor 第一次被唤醒按第一拍回包，第二次按第二拍回包。 */
function syntheticReplies() {
  const seen = new Map();
  return packet => {
    const n = (seen.get(packet.actor) ?? 0) + 1;
    seen.set(packet.actor, n);
    const table = n === 1 ? FIRST_REPLIES : SECOND_REPLIES;
    return table[packet.actor] ?? { outcome: 'silent', text: '' };
  };
}

/**
 * 第二拍的 selected/deliveries/changes。
 * fullFields=true 时每一条都带齐声明字段（deliveries.recognized、changes.reach=[]），
 * 与稀疏的省略版本语义相同，用来验证“全字段带 fields”不改结果。
 */
function secondBeatArgs(first, { fullFields = false } = {}) {
  const row = actor => {
    const found = first.rows.find(item => item.actor === actor);
    assert.ok(found !== undefined && typeof found.ref === 'string', `${actor} 第一拍应有候选 ref`);
    return found;
  };
  const jia = row('甲');
  const yi = row('乙');
  const bing = row('丙');
  const half = (ref, to, fragment) => ({
    ref, to, channel: 'half_heard', fragment,
    ...(fullFields ? { recognized: false } : {}),
  });
  return {
    selected: [jia.ref, yi.ref, bing.ref],
    deliveries: [
      { ref: jia.ref, to: '乙', channel: 'saw', fragment: ACTION_MAIN, recognized: true },
      { ref: jia.ref, to: '丁', channel: 'saw', fragment: ACTION_MAIN, recognized: true },
      { ref: yi.ref, to: '甲', channel: 'heard', fragment: SPEECH_B, recognized: true },
      half(yi.ref, '丁', HALF_B),
      { ref: bing.ref, to: '甲', channel: 'heard', fragment: SPEECH_C, recognized: true },
      half(bing.ref, '乙', HALF_C),
    ],
    changes: [{
      ref: jia.ref, actor: '甲', location: NEW_PLACE, doing: NEW_DOING, noticedBy: ['乙'],
      ...(fullFields ? { reach: [] } : {}),
    }],
  };
}

function expectedDoing(name) {
  return LIFE.byName.get(name)
    .filter(entry => entry.kind === 'doing')
    .map(entry => entry.text)
    .join('；')
    .slice(0, 600);
}

function expectedEntryLife(name) {
  const own = LIFE.byName.get(name);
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

/** 普通注册对象上的 execute 计数：确认每次请求只进一次 execute（无自动重试/隐藏补发）。 */
function instrumentExecute(stage) {
  const tool = stage.host.registered.get('writing_entry_scene');
  assert.ok(tool !== undefined && typeof tool.execute === 'function', '普通 apply 应注册带 execute 的 writing_entry_scene');
  const original = tool.execute;
  let count = 0;
  tool.execute = async function countedExecute(...args) {
    count += 1;
    return original.apply(this, args);
  };
  return { get count() { return count; } };
}

function callsOf(stage, actor) {
  return stage.starts.filter(call => call.actor === actor);
}

function firstCallOf(stage, actor) {
  const call = callsOf(stage, actor)[0];
  assert.ok(call !== undefined, `${actor} 应有第一拍 startActivation`);
  return call;
}

function secondCallOf(stage, actor) {
  const calls = callsOf(stage, actor);
  assert.equal(calls.length, 2, `${actor} 应恰有两拍各一次 startActivation`);
  return calls[1];
}

function assertNoReserved(packet, prompt, label = '') {
  assert.equal(JSON.stringify(packet).includes(RESERVED[0]), false, `${label} packet 不得投出作者保留事项`);
  assert.equal(prompt.includes(RESERVED[0]), false, `${label} prompt 不得投出作者保留事项`);
}

/** 本人只拿到自己的 life：其他三人的任何台账句都不得进 packet/prompt。 */
function assertOnlyOwnLife(packet, actor, prompt) {
  for (const name of NAMES) {
    if (name === actor) continue;
    for (const entry of LIFE.byName.get(name)) {
      assert.equal(JSON.stringify(packet).includes(entry.text), false,
        `${actor} 的 packet 不得含 ${name} 的生活条目：${entry.text}`);
      assert.equal(prompt.includes(entry.text), false,
        `${actor} 的 prompt 不得含 ${name} 的生活条目：${entry.text}`);
    }
  }
  for (const entry of LIFE.byName.get(actor)) {
    assert.ok(prompt.includes(entry.text), `${actor} 的 prompt 应含本人的生活条目：${entry.text}`);
  }
}

/** 第一拍：逐人只拿本人 68 条里属于自己的 17 条；互不可见；没有 perceived/noticedChanges/audible。 */
function assertFirstBeatPacket(stage, actor) {
  const call = firstCallOf(stage, actor);
  const { packet, prompt } = call;
  assert.equal(packet.version, 1);
  assert.equal(packet.actor, actor);
  assert.deepEqual(packet.memories, []);
  assert.deepEqual(packet.relationships, []);
  assert.equal(packet.situation.location, PLACE);
  assert.deepEqual(packet.situation.present, NAMES.filter(name => name !== actor));
  assert.equal(packet.situation.doing, expectedDoing(actor));
  assert.deepEqual(packet.perceived, []);
  assert.equal(Object.hasOwn(packet.situation, 'noticedChanges'), false);
  assert.equal(Object.hasOwn(packet.situation, 'audible'), false);
  assert.equal(Object.hasOwn(packet, 'ownOutward'), false);
  assert.equal(Object.hasOwn(packet, 'priorHeard'), false);
  assert.equal(Object.hasOwn(packet, 'priorSaid'), false);
  assert.equal(Object.hasOwn(packet, 'priorScene'), false);
  assert.equal(Object.hasOwn(packet, 'priorActions'), false);
  const { note, ...entryLife } = packet.entryLife;
  assert.deepEqual(entryLife, expectedEntryLife(actor),
    `第一拍 ${actor} 的 entryLife 只能是本人入场前生活（无 quote/跨类中性默认等额外字段）`);
  assert.equal(typeof note, 'string');
  assert.ok(note.includes('这是你本人的入场前生活'));
  assert.ok(prompt.startsWith('只反应眼前这一拍。仅使用下面的本角色材料：'));
  assert.ok(prompt.includes(`"actor": "${actor}"`));
  assert.ok(prompt.includes('"entryLife"'));
  assertOnlyOwnLife(packet, actor, prompt);
  assertNoReserved(packet, prompt, `第一拍 ${actor}`);
  return call;
}

/** 第二拍逐人可见细节：乙/丁看到甲的动作、甲听清乙丙、乙与丁各收匿名半句、丙没收到任何转送。 */
function assertSecondBeatPackets(stage) {
  const jia = secondCallOf(stage, '甲');
  const yi = secondCallOf(stage, '乙');
  const bing = secondCallOf(stage, '丙');
  const ding = secondCallOf(stage, '丁');

  // 甲：自己移动 + 明确 doing；自己知道自己的变化；听清乙、丙；仍只见自己的 life。
  assert.equal(jia.packet.situation.location, NEW_PLACE);
  assert.equal(jia.packet.situation.doing, NEW_DOING);
  assert.deepEqual(jia.packet.situation.present, []);
  assert.deepEqual(jia.packet.situation.noticedChanges, [{ actor: '甲', from: PLACE, to: NEW_PLACE }]);
  assert.deepEqual(jia.packet.situation.audible, ['乙', '丙', '丁']);
  assert.deepEqual(jia.packet.perceived, [
    { channel: 'heard', fragment: SPEECH_B, recognizedFrom: '乙' },
    { channel: 'heard', fragment: SPEECH_C, recognizedFrom: '丙' },
  ]);
  assert.deepEqual(jia.packet.ownOutward.items, [{ kind: 'did', text: ACTION_MAIN }]);

  // 乙：看全并认出甲 → 被列 noticedBy：收到 noticedChanges、present 移除甲；对丙只半听，不补来源。
  assert.equal(yi.packet.situation.location, PLACE);
  assert.equal(yi.packet.situation.doing, expectedDoing('乙'));
  assert.deepEqual(yi.packet.situation.present, ['丙', '丁']);
  assert.deepEqual(yi.packet.situation.noticedChanges, [{ actor: '甲', from: PLACE, to: NEW_PLACE }]);
  assert.deepEqual(yi.packet.perceived[0], { channel: 'saw', fragment: ACTION_MAIN, recognizedFrom: '甲' });
  assert.deepEqual(yi.packet.perceived[1], { channel: 'half_heard', fragment: HALF_C });
  assert.equal(Object.hasOwn(yi.packet.perceived[1], 'recognizedFrom'), false, '半听匿名，不补来源');
  assert.deepEqual(yi.packet.ownOutward.items, [{ kind: 'said', text: SPEECH_B }]);
  assert.equal(yi.prompt.includes(HALF_C), true);
  assert.equal(yi.prompt.includes(SPEECH_C), false, '半听不得补成整句');

  // 丙：无人向丙转送 → perceived 为空；未被列 noticedBy → 无 noticedChanges/present 不动；自己仍知自己的外显。
  assert.equal(bing.packet.situation.location, PLACE);
  assert.equal(bing.packet.situation.doing, expectedDoing('丙'));
  assert.deepEqual(bing.packet.situation.present, ['甲', '乙', '丁']);
  assert.equal(Object.hasOwn(bing.packet.situation, 'noticedChanges'), false);
  assert.deepEqual(bing.packet.perceived, []);
  assert.deepEqual(bing.packet.ownOutward.items, [{ kind: 'said', text: SPEECH_C }]);
  assert.equal(bing.prompt.includes(ACTION_MAIN), false, '丙没收到甲的动作，不得看到整句');
  assert.equal(bing.prompt.includes(SPEECH_B), false, '丙没收到乙的话，不得看到整句');

  // 丁：看全认出甲但未被列 noticedBy → 不收 noticedChanges、present 仍含甲；对乙只半听，匿名。
  assert.equal(ding.packet.situation.location, PLACE);
  assert.equal(ding.packet.situation.doing, expectedDoing('丁'));
  assert.deepEqual(ding.packet.situation.present, ['甲', '乙', '丙']);
  assert.equal(Object.hasOwn(ding.packet.situation, 'noticedChanges'), false);
  assert.deepEqual(ding.packet.perceived, [
    { channel: 'saw', fragment: ACTION_MAIN, recognizedFrom: '甲' },
    { channel: 'half_heard', fragment: HALF_B },
  ]);
  assert.equal(Object.hasOwn(ding.packet.perceived[1], 'recognizedFrom'), false, '丁的半句必须匿名');
  assert.equal(Object.hasOwn(ding.packet, 'ownOutward'), false, '丁未被选，不得出现自己的外显');
  assert.equal(ding.prompt.includes(HALF_B), true);
  assert.equal(ding.prompt.includes(SPEECH_B), false, '丁不得由半听补成整句');
  assert.equal(JSON.stringify(ding.packet).includes(NEW_DOING), false, '丁没被通知变化，不得知道甲的新 doing');
  assert.equal(JSON.stringify(ding.packet).includes(NEW_PLACE), false, '丁未被列 noticedBy，不得知道甲的新位置');

  for (const [name, call] of [['甲', jia], ['乙', yi], ['丙', bing], ['丁', ding]]) {
    assert.deepEqual(call.packet.memories, []);
    assert.deepEqual(call.packet.relationships, []);
    const { note, ...entryLife } = call.packet.entryLife;
    assert.deepEqual(entryLife, expectedEntryLife(name),
      `第二拍 ${name} 的 entryLife 仍只能是本人生活（无跨类中性默认等额外字段）`);
    assert.equal(typeof note, 'string');
    assertOnlyOwnLife(call.packet, name, call.prompt);
    assertNoReserved(call.packet, call.prompt, `第二拍 ${name}`);
  }
}

async function proposeExpect(stage, full, label = full ? 'full' : 'sparse') {
  stage.queueReadConfirm();
  stage.queueConfirm('entry-scene-brief');
  const args = full ? proposeArgs({ fullTop: true, fullLifeFields: true }) : proposeArgs();
  const proposed = await stage.entry('propose', args);
  assert.equal(proposed.ok, true, `[${label}] propose 应成功：${JSON.stringify(proposed).slice(0, 1600)}`);
  return { args, proposed };
}

async function rehearseExpect(stage, full, label = full ? 'full' : 'sparse') {
  stage.queueConfirm('entry-scene-actors');
  const args = full ? fullEnvelope('rehearse') : {};
  if (full) assertFullEnvelopeShape(args, `${label} rehearse 全字段信封`);
  const rehearsed = await stage.entry('rehearse', args);
  assert.equal(rehearsed.ok, true, `[${label}] rehearse 应成功：${JSON.stringify(rehearsed).slice(0, 1600)}`);
  return rehearsed;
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

function assertSameText(label, expected, actual) {
  if (expected === actual) return;
  if (typeof expected !== 'string' || typeof actual !== 'string') {
    assert.fail(`${label} 应均为字符串：sparse=${typeof expected}, full=${typeof actual}`);
  }
  const limit = Math.min(expected.length, actual.length);
  let at = 0;
  while (at < limit && expected[at] === actual[at]) at += 1;
  assert.fail(`${label} 应在第 ${at} 个字符起不同（稀疏长度 ${expected.length}，全量长度 ${actual.length}）：\n`
    + `  稀疏=${JSON.stringify(expected.slice(Math.max(0, at - 80), at + 160))}\n`
    + `  全量=${JSON.stringify(actual.slice(Math.max(0, at - 80), at + 160))}`);
}

function assertSameQuestions(label, sparseQuestions, fullQuestions) {
  assert.equal(fullQuestions.length, sparseQuestions.length, `${label} 作者问题数量应一致`);
  for (let index = 0; index < sparseQuestions.length; index += 1) {
    const sparse = sparseQuestions[index];
    const full = fullQuestions[index];
    assert.equal(full.id, sparse.id, `${label} 第 ${index + 1} 问 id`);
    assert.equal(full.question, sparse.question, `${label} 第 ${index + 1} 问 question`);
    assert.deepEqual(full.options, sparse.options, `${label} 第 ${index + 1} 问 options`);
    assertSameText(`${label} 第 ${index + 1} 问（${sparse.id}）detail`, sparse.detail, full.detail);
  }
}

/* -------------------------------------------------------------------------- */
/* 051-B1 稀疏 vs 全字段 propose 对照                                           */
/* -------------------------------------------------------------------------- */

test('051-B1 稀疏 vs 全字段 propose：read/brief 两问 detail、briefId、回执、render 逐字一致；全字段信封 15 键', async t => {
  const sparseStage = await makeMarkdownStage(t);
  const fullStage = await makeMarkdownStage(t);
  const sparseBefore = await snapshotState(sparseStage);
  const fullBefore = await snapshotState(fullStage);

  assertFullEnvelopeShape(proposeArgs({ fullTop: true, fullLifeFields: true }), 'propose 全字段信封',
    ['sourcePath', 'owner', 'cutoff', 'at', 'place', 'protagonist', 'locked', 'reserved', 'people']);

  const sparse = await proposeExpect(sparseStage, false, 'B1-sparse');
  const full = await proposeExpect(fullStage, true, 'B1-full');
  const sparseAsks = askedQuestions(sparseStage);
  const fullAsks = askedQuestions(fullStage);
  assert.deepEqual(sparseAsks.map(question => question.id), ['entry-scene-read', 'entry-scene-brief']);
  assertSameQuestions('propose', sparseAsks, fullAsks);

  assert.deepEqual(full.proposed, sparse.proposed,
    '两形态 propose 回执（briefId / source.revision / basisCounts / cast…）应逐字段一致');
  t.diagnostic(`[051-B1] sparse briefId=${sparse.proposed.briefId}；full briefId=${full.proposed.briefId}`);
  assert.match(sparse.proposed.briefId, /^entry-brief-[0-9a-f]{24}$/);
  assert.equal(full.proposed.briefId, sparse.proposed.briefId, '同内容两形态 briefId 必须逐字相同');

  // 全字段的 9 个中性默认只作空模板，绝不能作为“人物已知属性”出现在提案确认里。
  const fullDetail = fullAsks[1].detail;
  for (const token of ['heard=', 'origin=', 'sourceKnown=', 'meaningKnown=', 'belief=', 'debtKind=', 'role=', 'counterparty=', 'status=']) {
    assert.equal(fullDetail.includes(token), false, `中性默认不得进入提案确认：${token}`);
  }
  assert.equal(fullAsks[0].detail.includes(ENTRIES[0].text), false, '读许可 detail 仍不得先出现正文');

  assertSameText('propose 作者可见 render',
    sparseStage.renderEntry(sparse.args, sparse.proposed),
    fullStage.renderEntry(full.args, full.proposed));

  for (const [label, stage, before] of [['sparse', sparseStage, sparseBefore], ['full', fullStage, fullBefore]]) {
    assert.equal(stage.starts.length, 0, `${label} propose 不派发`);
    assert.equal(stage.resolveCalls.length, 0);
    assert.deepEqual(await snapshotState(stage), before, `${label} propose 不写盘`);
  }
});

/* -------------------------------------------------------------------------- */
/* 051-B2 稀疏 vs 全字段 rehearse 对照（全字段信封）                             */
/* -------------------------------------------------------------------------- */

test('051-B2 稀疏 vs 全字段 rehearse（全字段信封）：actors 费用确认 detail、逐人 packet/prompt、rows/retainable/dispatch 一致', async t => {
  async function prepare(full) {
    const label = full ? 'B2-full' : 'B2-sparse';
    const stage = await makeMarkdownStage(t);
    const before = await snapshotState(stage);
    stage.actorReply = syntheticReplies();
    const { args: proposeUsed, proposed } = await proposeExpect(stage, full, label);
    const rehearsed = await rehearseExpect(stage, full, label);
    return { stage, before, proposed, rehearsed, proposeUsed };
  }

  const sparse = await prepare(false);
  const full = await prepare(true);

  const sparseAsks = askedQuestions(sparse.stage);
  const fullAsks = askedQuestions(full.stage);
  assert.deepEqual(sparseAsks.map(question => question.id), ['entry-scene-read', 'entry-scene-brief', 'entry-scene-actors']);
  assertSameQuestions('propose→rehearse', sparseAsks, fullAsks);

  // 单场费用确认：人数、两拍上限、额外调用上限与取消语义必须在 detail 里写清。
  const cost = sparseAsks[2];
  assert.equal(cost.id, 'entry-scene-actors');
  assert.deepEqual(cost.options, [ACTORS_CONFIRM, CANCEL]);
  assert.ok(cost.detail.startsWith('本场 4 人；最多 2 拍（第二拍可不发生）；额外模型调用上限 8 次（每人每拍最多一次）。'));
  for (const token of [
    '会为每个人物单独唤醒演员并产生额外模型调用和费用',
    '不写入正文、正式状态、账本或试读进度',
    '取消则不派发、不创建演员预设',
    '本场不能为得到不同回答反复重抽',
  ]) {
    assert.ok(cost.detail.includes(token), `actors 确认 detail 应含：${token}`);
  }
  assert.deepEqual(full.proposed, sparse.proposed);

  const sparseMap = refMaps(sparse.rehearsed.rows, []);
  const fullMap = refMaps(full.rehearsed.rows, []);
  assert.deepEqual(normalizeOutcome(full.rehearsed, fullMap), normalizeOutcome(sparse.rehearsed, sparseMap),
    '首拍回执（rows / retainable / dispatch / briefId）应一致');

  for (const [label, item] of [['sparse', sparse], ['full', full]]) {
    const { stage, rehearsed } = item;
    assert.equal(rehearsed.action, 'rehearse');
    assert.equal(rehearsed.formalStateWritten, false);
    assert.equal(rehearsed.briefId, item.proposed.briefId);
    assert.equal(rehearsed.briefId, sparse.proposed.briefId);
    assert.equal(rehearsed.dispatched, 4);
    assert.deepEqual(rehearsed.dispatch, {
      runtimeEntered: 4, hostStartAttempts: 4, hostStarted: 4, hostStartUnknown: 0,
      hostSend: 'unknown', billed: 'unknown',
    });
    assert.deepEqual(rehearsed.retainable, []);
    assert.equal(rehearsed.peopleCount, 4);
    assert.equal(rehearsed.maxBeats, 2);
    assert.equal(rehearsed.maxCalls, 8);
    assert.equal(stage.starts.length, 4, `${label} 第一拍 4 人各一次 startActivation`);
    assert.equal(stage.prompts.length, 4);
    assert.equal(stage.replies.length, 4);
    assert.ok(stage.resolveCalls.length >= 1, `${label} 第一拍应确实进入过模型配置解析`);
    assert.deepEqual(stage.starts.map(call => call.actor), [...NAMES]);
    assert.equal(stage.host.asks.length, 3);
    assert.equal(stage.answers.length, 3);
    assert.equal(stage.answers[2].questionId, 'entry-scene-actors');
    assert.equal(stage.answers[2].selected, ACTORS_CONFIRM);

    assert.deepEqual(rehearsed.rows.map(row => row.actor), [...NAMES]);
    const row = actor => rehearsed.rows.find(item => item.actor === actor);
    assert.equal(row('甲').state, 'candidate');
    assert.equal(row('甲').outcome, 'act');
    assert.equal(row('甲').text, ACTION_MAIN);
    assert.equal(row('乙').state, 'candidate');
    assert.equal(row('乙').outcome, 'speak');
    assert.equal(row('乙').text, SPEECH_B);
    assert.equal(row('丙').state, 'candidate');
    assert.equal(row('丙').outcome, 'speak');
    assert.equal(row('丙').text, SPEECH_C);
    assert.deepEqual(row('丁'), { actor: '丁', state: 'silent' });
    for (const actor of ['甲', '乙', '丙']) assert.equal(typeof row(actor).ref, 'string');

    for (const actor of NAMES) assertFirstBeatPacket(stage, actor);
    assert.deepEqual(await snapshotState(stage), item.before, `${label} rehearse 不得写盘/建书位`);
  }

  for (const actor of NAMES) {
    const sparseCall = firstCallOf(sparse.stage, actor);
    const fullCall = firstCallOf(full.stage, actor);
    assert.deepEqual(fullCall.packet, sparseCall.packet, `第一拍 ${actor} 整份 packet 应逐字段一致`);
    assertSameText(`第一拍 ${actor} 完整 prompt`, sparseCall.prompt, fullCall.prompt);
  }
  assertSameText('rehearse 作者可见 render',
    replaceRefs(sparse.stage.renderEntry({ action: 'rehearse' }, sparse.rehearsed), sparseMap),
    replaceRefs(full.stage.renderEntry({ action: 'rehearse' }, full.rehearsed), fullMap));
});

/* -------------------------------------------------------------------------- */
/* 051-B3 稀疏 vs 全字段 full chain：respond 两拍 → discard                     */
/* -------------------------------------------------------------------------- */

async function playFullFlow(t, full) {
  const label = full ? 'full' : 'sparse';
  const stage = await makeMarkdownStage(t);
  const before = await snapshotState(stage);
  const executeProbe = instrumentExecute(stage);
  stage.actorReply = syntheticReplies();

  const { args: proposeUsed, proposed } = await proposeExpect(stage, full, `B3-${label}`);
  const first = await rehearseExpect(stage, full, `B3-${label}`);
  assert.equal(stage.starts.length, 4, `[${label}] 第一拍应 4 次启动`);

  const secondFields = secondBeatArgs(first, { fullFields: full });
  if (full) {
    assert.equal(JSON.stringify(secondFields.deliveries).includes('"recognized":false'), true,
      '全字段 deliveries 的半听条目应显式带 recognized:false');
    assert.deepEqual(secondFields.changes[0].reach, [], '全字段 changes 条目应带 reach:[]');
  }
  const respondPayload = full ? fullEnvelope('respond', secondFields) : secondFields;
  if (full) assertFullEnvelopeShape(respondPayload, 'respond 全字段信封', ['selected', 'deliveries', 'changes']);

  const second = await stage.entry('respond', respondPayload);
  assert.equal(second.ok, true, `[${label}] 第二拍 respond 应成功：${JSON.stringify(second).slice(0, 1800)}`);
  assert.equal(second.action, 'respond');
  assert.equal(second.formalStateWritten, false);
  assert.equal(second.briefId, proposed.briefId);
  assert.equal(second.briefId, first.briefId);
  assert.equal(stage.starts.length, 8, `[${label}] 两拍共 8 次 startActivation`);
  assert.equal(stage.prompts.length, 8);
  assert.equal(stage.replies.length, 8);
  assert.ok(stage.resolveCalls.length >= 1, `[${label}] 全链应确实进入过模型配置解析`);
  const resolvesAfterRespond = stage.resolveCalls.length;
  assert.equal(stage.host.asks.length, 3, `[${label}] 第二拍不新增作者问答`);
  assert.equal(second.dispatched, 8);
  assert.deepEqual(second.dispatch, {
    runtimeEntered: 8, hostStartAttempts: 8, hostStarted: 8, hostStartUnknown: 0,
    hostSend: 'unknown', billed: 'unknown',
  });
  assert.deepEqual(stage.starts.map(call => call.actor), [...NAMES, ...NAMES], '两拍各按 people 顺序各派一次');
  assert.deepEqual(second.rows.map(row => row.actor), [...NAMES]);
  assert.deepEqual(second.retainable, secondFields.selected,
    '第二拍 retainable 应是本次明选的第一拍 ref（按选择顺序）');
  assert.equal(second.peopleCount, 4);
  assert.equal(second.maxBeats, 2);
  assert.equal(second.maxCalls, 8);

  const secondRow = actor => second.rows.find(row => row.actor === actor);
  assert.equal(secondRow('甲').state, 'candidate');
  assert.equal(secondRow('甲').outcome, 'act');
  assert.equal(secondRow('甲').text, SECOND_ACT);
  assert.equal(secondRow('乙').state, 'candidate');
  assert.equal(secondRow('乙').outcome, 'speak');
  assert.equal(secondRow('乙').text, SECOND_SPEAK_B);
  assert.deepEqual(secondRow('丙'), { actor: '丙', state: 'silent' });
  assert.equal(secondRow('丁').state, 'candidate');
  assert.equal(secondRow('丁').outcome, 'speak');
  assert.equal(secondRow('丁').text, SECOND_SPEAK_D);
  assertSecondBeatPackets(stage);

  const asked = askedQuestions(stage);
  assert.deepEqual(asked.map(question => question.id), ['entry-scene-read', 'entry-scene-brief', 'entry-scene-actors']);
  assert.equal(stage.answers.length, 3);

  // 双拍上限：第三拍与重复 rehearse 均被拒，0 新增派发/问题/运行端。
  const retryRespond = await stage.entry('respond', respondPayload);
  assert.equal(retryRespond.ok, false, `[${label}] 第三拍应被拒：${JSON.stringify(retryRespond)}`);
  assert.ok(['entry_scene_conflict', 'entry_scene_stale'].includes(retryRespond.code));
  assert.equal(retryRespond.dispatched, 8);
  assert.equal(Object.hasOwn(retryRespond, 'rows'), false);
  assert.ok(retryRespond.message.includes('不能重抽'), `第三拍拒绝信息应说明不能重抽：${retryRespond.message}`);
  const retryRehearse = await stage.entry('rehearse', full ? fullEnvelope('rehearse') : {});
  assert.equal(retryRehearse.ok, false);
  assert.ok(['entry_scene_conflict', 'entry_scene_stale'].includes(retryRehearse.code));
  assert.equal(retryRehearse.dispatched, 8);
  assert.equal(Object.hasOwn(retryRehearse, 'rows'), false);
  await tick();
  await tick();
  assert.equal(stage.starts.length, 8, `[${label}] 重复/失败不得新增派发`);
  assert.equal(stage.prompts.length, 8);
  assert.equal(stage.resolveCalls.length, resolvesAfterRespond, `[${label}] 重复/失败不得新增模型配置解析`);
  assert.equal(stage.host.asks.length, 3, `[${label}] 重复/失败不新增作者问答`);

  // discard（全字段信封在 full 形态）；之后旧 ref 的 rehearse/respond 均 stale，不能复活。
  const discard = await stage.entry('discard', full ? fullEnvelope('discard') : {});
  assert.deepEqual(discard, { ok: true, action: 'discard', formalStateWritten: false, discarded: true });
  const afterDiscardRehearse = await stage.entry('rehearse', full ? fullEnvelope('rehearse') : {});
  assert.equal(afterDiscardRehearse.ok, false);
  assert.equal(afterDiscardRehearse.code, 'entry_scene_stale');
  assert.equal(Object.hasOwn(afterDiscardRehearse, 'dispatched'), false);
  const afterDiscardRespond = await stage.entry('respond', respondPayload);
  assert.equal(afterDiscardRespond.ok, false);
  assert.equal(afterDiscardRespond.code, 'entry_scene_stale');
  assert.equal(Object.hasOwn(afterDiscardRespond, 'dispatched'), false);
  await tick();
  await tick();
  assert.equal(stage.starts.length, 8, `[${label}] discard 后不得再派发`);
  assert.equal(stage.prompts.length, 8);
  assert.equal(stage.resolveCalls.length, resolvesAfterRespond, `[${label}] discard 后不得新增模型配置解析`);
  assert.equal(stage.host.asks.length, 3);

  // 全链 8 次普通工具调用 = 8 次 execute：没有自动重试/隐藏补发；全程不写盘、不建书位。
  assert.equal(executeProbe.count, 8, `[${label}] 8 次调用应对应 8 次 execute，无自动重试`);
  assert.deepEqual(await snapshotState(stage), before, `[${label}] 全链不写盘、不建书位/稳定行`);
  const renderedDiscard = stage.renderEntry({ action: 'discard' }, discard);

  return {
    stage,
    proposed,
    first,
    second,
    asked,
    answers: [...stage.answers],
    retryRespond,
    retryRehearse,
    discard,
    afterDiscardRehearse,
    afterDiscardRespond,
    firstPackets: Object.fromEntries(NAMES.map(actor => [actor, firstCallOf(stage, actor).packet])),
    firstPrompts: Object.fromEntries(NAMES.map(actor => [actor, firstCallOf(stage, actor).prompt])),
    secondPackets: Object.fromEntries(NAMES.map(actor => [actor, secondCallOf(stage, actor).packet])),
    secondPrompts: Object.fromEntries(NAMES.map(actor => [actor, secondCallOf(stage, actor).prompt])),
    renders: {
      propose: stage.renderEntry(proposeUsed, proposed),
      rehearse: stage.renderEntry({ action: 'rehearse' }, first),
      respond: stage.renderEntry({ action: 'respond' }, second),
      retryRespond: stage.renderEntry({ action: 'respond' }, retryRespond),
      retryRehearse: stage.renderEntry({ action: 'rehearse' }, retryRehearse),
      discard: renderedDiscard,
      afterDiscardRehearse: stage.renderEntry({ action: 'rehearse' }, afterDiscardRehearse),
      afterDiscardRespond: stage.renderEntry({ action: 'respond' }, afterDiscardRespond),
    },
  };
}

test('051-B3 稀疏 vs 全字段全链：propose→rehearse→respond 两拍（逐人可见/匿名半句/保留）→discard 逐段一致、0 写盘', async t => {
  const sparseFlow = await playFullFlow(t, false);
  const fullFlow = await playFullFlow(t, true);
  const sparseMap = refMaps(sparseFlow.first.rows, sparseFlow.second.rows);
  const fullMap = refMaps(fullFlow.first.rows, fullFlow.second.rows);

  assertSameQuestions('full flow', sparseFlow.asked, fullFlow.asked);
  assert.deepEqual(fullFlow.answers, sparseFlow.answers);
  assert.deepEqual(fullFlow.proposed, sparseFlow.proposed);
  assert.deepEqual(normalizeOutcome(fullFlow.first, fullMap), normalizeOutcome(sparseFlow.first, sparseMap),
    '首拍回执应一致');
  assert.deepEqual(normalizeOutcome(fullFlow.second, fullMap), normalizeOutcome(sparseFlow.second, sparseMap),
    '第二拍回执应一致');
  for (const key of ['retryRespond', 'retryRehearse', 'discard', 'afterDiscardRehearse', 'afterDiscardRespond']) {
    assert.deepEqual(fullFlow[key], sparseFlow[key], `${key} 应一致`);
  }
  assert.equal(sparseFlow.discard.discarded, true);
  assert.equal(fullFlow.discard.discarded, true);

  for (const actor of NAMES) {
    assert.deepEqual(fullFlow.firstPackets[actor], sparseFlow.firstPackets[actor], `首拍 ${actor} packet 一致`);
    assertSameText(`首拍 ${actor} prompt`, sparseFlow.firstPrompts[actor], fullFlow.firstPrompts[actor]);
    assert.deepEqual(fullFlow.secondPackets[actor], sparseFlow.secondPackets[actor], `第二拍 ${actor} packet 一致`);
    assertSameText(`第二拍 ${actor} prompt`, sparseFlow.secondPrompts[actor], fullFlow.secondPrompts[actor]);
  }
  for (const key of Object.keys(sparseFlow.renders)) {
    assertSameText(`render ${key}`,
      replaceRefs(sparseFlow.renders[key], sparseMap),
      replaceRefs(fullFlow.renders[key], fullMap));
  }
  t.diagnostic(`[051-B3] 稀疏/全量 briefId=${sparseFlow.proposed.briefId}/${fullFlow.proposed.briefId}；`
    + `starts=${sparseFlow.stage.starts.length}/${fullFlow.stage.starts.length}；`
    + `asks=${sparseFlow.asked.length}/${fullFlow.asked.length}；`
    + `dispatched=${sparseFlow.second.dispatched}/${fullFlow.second.dispatched}`);
});

/* -------------------------------------------------------------------------- */
/* 051-B4 口头全字段信封 + propose 的 sourcePath="" 旧契约                       */
/* -------------------------------------------------------------------------- */

test('051-B4 全字段信封覆盖口头 propose（无 sourcePath 键）与 discard；propose 的 sourcePath="" 仍按旧契约拒绝', async t => {
  const stage = await makeStage(t);
  const before = await snapshotState(stage);
  const probe = instrumentExecute(stage);
  const reads = instrumentReads(stage);

  // 旧契约：propose 的 sourcePath 一旦出现就必须是非空相对路径；sourcePath="" 仍拒，不能静默改走口头。
  const emptyPath = fullEnvelope('propose', {
    sourcePath: '', owner: OWNER, cutoff: CUTOFF, at: AT, place: PLACE, protagonist: PROTAGONIST,
    locked: [...LOCKED], reserved: [...RESERVED],
    people: NAMES.map(name => ({ name, life: fullLife(name) })),
  });
  assertFullEnvelopeShape(emptyPath, '带 sourcePath="" 的 propose 全字段信封',
    ['owner', 'cutoff', 'at', 'place', 'protagonist', 'locked', 'reserved', 'people']);
  assert.equal(emptyPath.sourcePath, '');
  const rejected = await attempt(() => stage.entry('propose', emptyPath));
  t.diagnostic(`[051-B4] propose sourcePath="" 实际返回：${rejectionText(rejected)}`);
  assertRejected(rejected, 'propose 全字段但 sourcePath=""');
  if (!rejected.threw) {
    assert.equal(rejected.result.code, 'entry_scene_invalid');
    assert.ok(rejected.result.message.includes('sourcePath'), '旧契约 sourcePath="" 的拒绝说明应点名 sourcePath');
  }
  assert.equal(stage.host.asks.length, 0, 'sourcePath="" 仍须在提问/读源前被拒');
  assert.equal(reads.length, 0, 'sourcePath="" 不得读源');
  assert.equal(stage.starts.length, 0);
  assert.deepEqual(await snapshotState(stage), before, 'sourcePath="" 拒绝不写盘');

  // 口头全字段：与 Markdown 全字段同形，但没有 sourcePath 键（口头没有文件）。
  const oral = oralFullEnvelope({
    owner: OWNER, cutoff: CUTOFF, at: AT, place: PLACE, protagonist: PROTAGONIST,
    locked: [...LOCKED], reserved: [...RESERVED],
    people: NAMES.map(name => ({ name, life: fullLife(name) })),
  });
  assert.equal(Object.hasOwn(oral, 'sourcePath'), false, '口头全字段无非 sourcePath 键');
  assert.equal(Object.keys(oral).length, 14);
  assert.equal(oral.projectDir, '');
  assert.deepEqual(oral.reach, []);
  assert.deepEqual(oral.selected, []);
  assert.deepEqual(oral.deliveries, []);
  assert.deepEqual(oral.changes, []);

  stage.queueConfirm('entry-scene-brief');
  const proposed = await stage.entry('propose', oral);
  assert.equal(proposed.ok, true, `口头全字段 propose 应成功：${JSON.stringify(proposed).slice(0, 1500)}`);
  assert.equal(proposed.action, 'propose');
  assert.equal(proposed.formalStateWritten, false);
  assert.equal(proposed.mode, 'opening');
  assert.equal(proposed.source.kind, 'oral');
  assert.equal(Object.hasOwn(proposed.source, 'path'), false, '口头来源不得带文件路径');
  assert.match(proposed.source.revision, /^sha256:[0-9a-f]{64}$/);
  assert.match(proposed.briefId, /^entry-brief-[0-9a-f]{24}$/);
  assert.deepEqual(proposed.basisCounts, { fixed: 53, proposal: 15, rumor: 0, unknown: 0 });
  assert.equal(proposed.peopleCount, 4);
  assert.equal(proposed.maxCalls, 8);

  // 口头只问提案确认，没有“只读这份 Markdown”一问，也没有读源。
  assert.deepEqual(stage.asksIds(), ['entry-scene-brief'], '口头全字段只应问一次提案确认，不出现读许可');
  assert.equal(stage.host.asks.length, 1);
  assert.equal(reads.length, 0, '口头提案不得读任何 Markdown');
  const oralQuestion = askedQuestions(stage)[0];
  assert.deepEqual(oralQuestion.options, [BRIEF_CONFIRM, CANCEL]);
  assert.ok(oralQuestion.detail.includes('来源：没有文件；主笔根据作者口头约束整理成简短开场提案（口头提案）。'));
  assert.ok(oralQuestion.detail.includes('口头说明：这是口头整理的开场提案，不是既有史实，仅限本场使用；未在 Markdown 原文中核实。'));
  assert.equal(oralQuestion.detail.includes('来源（工作区相对路径）'), false, '口头 detail 不得伪称有 Markdown 路径');
  assert.ok(oralQuestion.detail.includes('材料区分：已定 53 / 主笔提议 15 / 传闻 0 / 未知 0'));
  assert.equal((oralQuestion.detail.match(/文本：/g) ?? []).length, 68);
  assert.equal((oralQuestion.detail.match(/引文：「/g) ?? []).length, 53);
  for (const token of ['heard=', 'origin=', 'sourceKnown=', 'meaningKnown=', 'belief=', 'debtKind=', 'role=', 'counterparty=', 'status=']) {
    assert.equal(oralQuestion.detail.includes(token), false, `口头全字段提案确认也不得展示跨类中性默认：${token}`);
  }

  assert.equal(stage.starts.length, 0);
  assert.equal(stage.resolveCalls.length, 0);
  assert.equal(stage.bookRows(), 0);

  // 全字段 discard 信封（不适用项全空占位）。
  const discardArgs = fullEnvelope('discard');
  assertFullEnvelopeShape(discardArgs, 'discard 全字段信封');
  const discarded = await stage.entry('discard', discardArgs);
  assert.deepEqual(discarded, { ok: true, action: 'discard', formalStateWritten: false, discarded: true });
  const afterDiscard = await stage.entry('rehearse', fullEnvelope('rehearse'));
  assert.equal(afterDiscard.ok, false);
  assert.equal(afterDiscard.code, 'entry_scene_stale');
  await tick();
  assert.equal(probe.count, 4, '被拒 propose + 口头 propose + discard + 事后 rehearse 各一次 execute');
  assert.equal(stage.starts.length, 0);
  assert.equal(stage.host.asks.length, 1);
  assert.deepEqual(await snapshotState(stage), before, '口头全字段到 discard 全链不写盘');
});

/* -------------------------------------------------------------------------- */
/* 051-C 失败边界与零副作用                                                      */
/* -------------------------------------------------------------------------- */

test('051-C1 未知顶层键与非空跨动作参数仍拒绝：0 提问、0 派发、0 写盘，无自动重试；随后稀疏入口仍可用', async t => {
  const stage = await makeMarkdownStage(t);
  const before = await snapshotState(stage);
  const probe = instrumentExecute(stage);
  const base = proposeArgs();
  const cases = [
    ['未知顶层键', { ...base, mysteryField: '未知键' }],
    ['propose 带非空 changes', { ...base, changes: [{ ref: 'entry-beat-guess', actor: '甲', location: '合成场地·内厅门口' }] }],
    ['propose 带非空 deliveries', { ...base, deliveries: [{ ref: 'entry-beat-guess', to: '乙', channel: 'saw', fragment: '猜测片段' }] }],
    ['propose 带非空 selected', { ...base, selected: ['entry-beat-guess'] }],
    ['rehearse 带非空 sourcePath', { action: 'rehearse', sourcePath: MD_PATH }],
    ['discard 带非空 selected', { action: 'discard', selected: ['entry-beat-guess'] }],
  ];
  for (const [label, args] of cases) {
    const outcome = await attempt(() => stage.entry(args.action, args));
    assert.equal(stage.host.asks.length, 0, `${label} 必须作为参数错被拒，不得先问作者`);
    assertRejected(outcome, label);
    t.diagnostic(`[051-C1] ${label} → ${rejectionText(outcome).slice(0, 300)}`);
  }
  assert.equal(probe.count, cases.length, '每个错形状只经一次 execute，无自动重试');
  assert.equal(stage.host.asks.length, 0, '所有形状拒绝都不得先问作者');
  assert.equal(stage.starts.length, 0);
  assert.equal(stage.prompts.length, 0);
  assert.equal(stage.resolveCalls.length, 0);
  assert.equal(stage.bookRows(), 0);
  assert.deepEqual(await snapshotState(stage), before, '形状拒绝全链 0 写盘');
  await tick();
  await tick();
  assert.equal(stage.host.asks.length, 0);
  assert.equal(probe.count, cases.length);

  // 拒绝没有污染正常入口：随后稀疏 Markdown propose 仍成功，再正常 discard。
  stage.queueReadConfirm();
  stage.queueConfirm('entry-scene-brief');
  const ok = await stage.entry('propose', base);
  assert.equal(ok.ok, true, `拒绝后稀疏入口仍应可用：${JSON.stringify(ok).slice(0, 1000)}`);
  assert.deepEqual(stage.asksIds(), ['entry-scene-read', 'entry-scene-brief']);
  const discarded = await stage.entry('discard');
  assert.equal(discarded.ok, true);
  assert.equal(probe.count, cases.length + 2);
  assert.equal(stage.starts.length, 0);
  assert.deepEqual(await snapshotState(stage), before, '有效 propose+discard 也不写盘');
});

/* C2 的合成小 brief：甲一人的 history(fixed) + feeling(proposal)；文本/引文均取自同一合成台账。 */
const C2_HISTORY = Object.freeze({
  kind: 'history', text: ENTRIES[8].text, basis: 'fixed', quote: ENTRIES[8].quote, ...FULL_NEUTRAL,
});
const C2_FEELING = Object.freeze({
  kind: 'feeling', text: ENTRIES[9].text, basis: 'proposal', quote: '', ...FULL_NEUTRAL,
});
const C2_OBLIGATION = Object.freeze({
  kind: 'obligation', text: ENTRIES[3].text, basis: 'proposal', quote: '', ...FULL_NEUTRAL,
});

function c2Args(life) {
  return {
    action: 'propose', sourcePath: MD_PATH, owner: OWNER, cutoff: CUTOFF, at: AT, place: PLACE,
    protagonist: '甲', locked: [...LOCKED], reserved: [...RESERVED],
    people: [{ name: '甲', life }],
  };
}

test('051-C2 跨类含实义/错人/歧义占位仍拒绝；合法中性全字段可过；拒绝 0 提问（除读许可旧流程）0 派发 0 写盘', async t => {
  const stage = await makeMarkdownStage(t);
  const before = await snapshotState(stage);
  const probe = instrumentExecute(stage);

  const partialScaffold = (() => {
    const { debtKind: _debtKind, ...rest } = C2_FEELING;
    return rest;
  })();
  // 跨类实义值既放在“全字段形状”里测，也只单独带一个字段测（避免被 heard 的拒绝掩盖）。
  const bare = extra => [{ kind: 'feeling', text: ENTRIES[9].text, basis: 'proposal', ...extra }];
  const variations = [
    ['feeling 带 heard="half"', [{ ...C2_FEELING, heard: 'half' }]],
    ['feeling 带 origin="in-world"', [{ ...C2_FEELING, origin: 'in-world' }]],
    ['feeling 带 sourceKnown=true', [{ ...C2_FEELING, sourceKnown: true }]],
    ['feeling 带 meaningKnown=true', [{ ...C2_FEELING, meaningKnown: true }]],
    ['feeling 带 belief="believes"', [{ ...C2_FEELING, belief: 'believes' }]],
    ['feeling 带 debtKind="debt"', [{ ...C2_FEELING, debtKind: 'debt' }]],
    ['feeling 带 role="debtor"', [{ ...C2_FEELING, role: 'debtor' }]],
    ['feeling 带 counterparty="乙"（错人）', [{ ...C2_FEELING, counterparty: '乙' }]],
    ['feeling 带 status="done"', [{ ...C2_FEELING, status: 'done' }]],
    ['单带跨类 heard="half"', bare({ heard: 'half' })],
    ['单带跨类 origin="in-world"', bare({ origin: 'in-world' })],
    ['单带跨类 sourceKnown=true', bare({ sourceKnown: true })],
    ['单带跨类 meaningKnown=true', bare({ meaningKnown: true })],
    ['单带跨类 belief="believes"', bare({ belief: 'believes' })],
    ['单带跨类 debtKind="debt"', bare({ debtKind: 'debt' })],
    ['单带跨类 role="debtor"', bare({ role: 'debtor' })],
    ['单带跨类 counterparty="乙"（错人）', bare({ counterparty: '乙' })],
    ['单带跨类 status="done"', bare({ status: 'done' })],
    ['history 带 heard="half"（固定引文）', [{ ...C2_HISTORY, heard: 'half' }]],
    ['仅缺一个中性字段（未成中性全模板）', [partialScaffold]],
    ['obligation 的 counterparty 为空占位', [C2_OBLIGATION]],
    ['life 条目含未声明的额外字段', [{ ...C2_FEELING, extraField: '未知' }]],
  ];

  for (const [label, life] of variations) {
    const outcome = await attempt(() => stage.entry('propose', c2Args(life)));
    assert.equal(stage.host.asks.length, 0, `${label} 必须在校验阶段被拒（不得先问作者）`);
    assertRejected(outcome, label);
    if (!outcome.threw) {
      assert.equal(outcome.result.code, 'entry_scene_invalid',
        `${label} 应为 entry_scene_invalid：${rejectionText(outcome)}`);
    }
    t.diagnostic(`[051-C2] ${label} → ${rejectionText(outcome).slice(0, 260)}`);
  }
  assert.equal(probe.count, variations.length, '每个跨类实义形状只经一次 execute，无自动重试');
  assert.equal(stage.starts.length, 0, '跨类拒绝 0 派发');
  assert.equal(stage.resolveCalls.length, 0);
  assert.equal(stage.bookRows(), 0);

  // 歧义占位：fixed 的 quote='' 仍要在读源后按“缺逐字引文”拒绝；允许读许可，但绝不进入提案确认。
  stage.queueReadConfirm();
  const missingQuote = await attempt(() => stage.entry('propose', c2Args([{ ...C2_HISTORY, quote: '' }])));
  assertRejected(missingQuote, 'fixed 的 quote=""');
  if (!missingQuote.threw) {
    assert.equal(missingQuote.result.code, 'entry_scene_invalid');
    assert.ok(missingQuote.result.message.includes('引文') || missingQuote.result.message.includes('quote'),
      `缺引文拒绝说明应可辨：${missingQuote.result.message}`);
  }
  assert.deepEqual(stage.asksIds(), ['entry-scene-read'], '缺引文只到读许可，不得再问提案确认');
  assert.equal(stage.starts.length, 0);
  assert.equal(stage.bookRows(), 0);

  // 合法中性全字段（同样 13 字段形状）必须仍能通过；证明不是把全字段一律拒绝。
  stage.queueReadConfirm();
  stage.queueConfirm('entry-scene-brief');
  const valid = await stage.entry('propose', c2Args([C2_HISTORY, C2_FEELING]));
  assert.equal(valid.ok, true, `合法中性全字段小 brief 应通过：${JSON.stringify(valid).slice(0, 1200)}`);
  assert.deepEqual(valid.basisCounts, { fixed: 1, proposal: 1, rumor: 0, unknown: 0 });
  assert.deepEqual(stage.asksIds(), ['entry-scene-read', 'entry-scene-read', 'entry-scene-brief'],
    '缺引文只问过读许可；合法重提再问读许可+提案确认，不得多问');
  const validDetail = askedQuestions(stage)[2].detail;
  assert.equal((validDetail.match(/文本：/g) ?? []).length, 2);
  assert.equal(validDetail.includes('heard='), false);
  const discarded = await stage.entry('discard');
  assert.equal(discarded.ok, true);

  assert.equal(probe.count, variations.length + 3, '跨类拒绝 + 缺引文 + 合法小 brief + discard 各一次 execute');
  await tick();
  await tick();
  assert.equal(stage.starts.length, 0, '本测试全程 0 派发');
  assert.equal(stage.prompts.length, 0);
  assert.deepEqual(await snapshotState(stage), before, '失败与合法提案全链 0 写盘');
});

test('051-C3 过期：propose 后来源 Markdown 变动 → rehearse/respond stale、0 派发 0 提问 0 写盘；改回原文旧确认也不复活', async t => {
  const stage = await makeMarkdownStage(t);
  const before = await snapshotState(stage);
  const probe = instrumentExecute(stage);
  const { proposed } = await proposeExpect(stage, false, 'C3');
  assert.equal(proposed.ok, true);
  assert.equal(stage.host.asks.length, 2);

  // 来源在作者确认后被测试改动（模拟外部编辑/替换）。
  await writeFile(join(stage.root, MD_PATH), `${MD_TEXT}\n- 来源在作者确认后被改动的一行。\n`, 'utf8');
  const afterTamper = await snapshotState(stage);
  assert.notDeepEqual(afterTamper.files, before.files, '前提：来源文件确实发生了变化');

  const rehearse = await stage.entry('rehearse');
  assert.equal(rehearse.ok, false, `来源改动后 rehearse 应 stale：${JSON.stringify(rehearse)}`);
  assert.equal(rehearse.code, 'entry_scene_stale');
  assert.equal(Object.hasOwn(rehearse, 'dispatched'), false);
  assert.equal(Object.hasOwn(rehearse, 'rows'), false);
  const respond = await stage.entry('respond', { selected: ['entry-beat-old'], deliveries: [] });
  assert.equal(respond.ok, false);
  assert.equal(respond.code, 'entry_scene_stale');

  await tick();
  await tick();
  assert.equal(stage.starts.length, 0, '过期后 0 派发');
  assert.equal(stage.prompts.length, 0);
  assert.equal(stage.resolveCalls.length, 0);
  assert.equal(stage.host.asks.length, 2, '过期后不追加作者问答（未问 actors）');
  assert.equal(probe.count, 3, 'propose + rehearse + respond 各一次 execute，无自动重试');
  assert.deepEqual(await snapshotState(stage), afterTamper, '过期失败不写盘（只有测试改动的来源）');
  assert.equal(stage.bookRows(), 0);
  assert.deepEqual([...new Set(stage.ledger.filter(entry => entry.kind === 'tool').map(entry => entry.name))],
    ['writing_entry_scene'], '过期失败不得隐式降级调用其他写稿工具');

  // 把来源改回原样：旧确认也不能复活，必须重新 propose。
  await writeFile(join(stage.root, MD_PATH), MD_TEXT, 'utf8');
  const again = await stage.entry('rehearse');
  assert.equal(again.ok, false);
  assert.equal(again.code, 'entry_scene_stale');
  assert.equal(stage.starts.length, 0);
  assert.equal(stage.host.asks.length, 2);
  assert.equal(probe.count, 4);
  assert.deepEqual(await snapshotState(stage), before, '改回原样后仍无写盘/书位/稳定行');
});

test('051-C4 第二拍失败不自动重试、不重复派发、不独写降级：无独立依据的 noticedBy 被拒后手动重试仍拒，0 写盘', async t => {
  const stage = await makeMarkdownStage(t);
  const before = await snapshotState(stage);
  const probe = instrumentExecute(stage);
  stage.actorReply = syntheticReplies();
  const { proposed } = await proposeExpect(stage, false, 'C4');
  const first = await rehearseExpect(stage, false, 'C4');
  assert.equal(proposed.ok, true, '前提：propose 成功');
  assert.equal(first.ok, true, '前提：第一拍成功');
  assert.equal(stage.starts.length, 4);
  assert.equal(stage.host.asks.length, 3);
  const resolvesAfterFirst = stage.resolveCalls.length;
  assert.ok(resolvesAfterFirst >= 1, '第一拍应确实进入过模型配置解析');

  const goodFields = secondBeatArgs(first);
  const badFields = { ...goodFields, changes: [{ ...goodFields.changes[0], noticedBy: ['丙'] }] };
  assert.equal(badFields.deliveries.some(delivery => delivery.to === '丙'), false,
    '设计前提：丙没收到任何 delivery，不能作为注意到甲变化的独立依据');

  const bad = await stage.entry('respond', badFields);
  assert.equal(bad.ok, false, `无依据 noticedBy 应被拒：${JSON.stringify(bad)}`);
  assert.ok(['entry_scene_stale', 'entry_scene_conflict', 'entry_scene_invalid'].includes(bad.code),
    `失败 code 应为 fail-closed：${String(bad.code)}`);
  assert.equal(bad.dispatched, 4, '只保留第一拍已确认的 4 次，无第二拍新增');
  assert.equal(Object.hasOwn(bad, 'rows'), false);
  assert.ok(bad.message.includes('不重抽'), `失败信息应写明不重抽：${bad.message}`);
  await tick();
  await tick();
  assert.equal(stage.starts.length, 4, '失败后 0 新增派发（没有自动重试）');
  assert.equal(stage.prompts.length, 4);
  assert.equal(stage.replies.length, 4);
  assert.equal(stage.resolveCalls.length, resolvesAfterFirst, '失败不得新增模型配置解析');
  assert.equal(stage.host.asks.length, 3, '失败不新增作者问答');

  // 手动重试：即使换回合法输入也不得重抽/补发；rehearse 也不得再开。
  const retry = await stage.entry('respond', goodFields);
  assert.equal(retry.ok, false);
  assert.ok(['entry_scene_conflict', 'entry_scene_stale'].includes(retry.code));
  assert.equal(Object.hasOwn(retry, 'rows'), false);
  const reRehearse = await stage.entry('rehearse');
  assert.equal(reRehearse.ok, false);
  assert.ok(['entry_scene_conflict', 'entry_scene_stale'].includes(reRehearse.code));
  await tick();
  await tick();
  assert.equal(stage.starts.length, 4, '手动重试也不得派第二拍');
  assert.equal(stage.prompts.length, 4);
  assert.equal(stage.resolveCalls.length, resolvesAfterFirst);
  assert.equal(stage.host.asks.length, 3, '重试不新增作者问答');
  assert.equal(probe.count, 5, 'propose/rehearse/respond/retry/rehearse 各一次 execute，无自动重试');

  // 不独写降级：没有造稿/进度/稳定行/额外文件；只有本工具被调用。
  assert.equal(stage.bookRows(), 0);
  assert.deepEqual(await snapshotState(stage), before, '失败全链 0 写盘');
  const calledTools = [...new Set(stage.ledger.filter(entry => entry.kind === 'tool').map(entry => entry.name))];
  assert.deepEqual(calledTools, ['writing_entry_scene'], '除本工具外没有隐式调用其他写稿工具');
  const rendered = stage.renderEntry({ action: 'respond' }, bad);
  assert.equal(typeof rendered, 'string');
  assert.ok(rendered.length > 0);
});

/* C5：逐人保留（作者 reserved 地点）— 没有本人独立依据的被列观察者不得获得 X。 */
const RES_NAMES = Object.freeze(['甲', '乙', '丙']);
const RES_PLACE = '合成场地·内厅';
const RES_SECRET = '合成场地·后廊暗格';
const RES_ACTION = '把合成台账合上，走到内厅门口。';
const RES_SPEECH = '那本合订本收在合成场地·后廊暗格，你一人知道就好。';

function reservedMiniBrief() {
  const life = {
    甲: [
      { kind: 'history', basis: 'proposal', text: '甲在合成台账里记着例行核对。' },
      { kind: 'doing', basis: 'proposal', text: '甲正在合上合成台账。' },
    ],
    乙: [
      { kind: 'history', basis: 'proposal', text: '乙在合成台账里记着例行复核。' },
      { kind: 'doing', basis: 'proposal', text: '乙正在门边等候。' },
    ],
    丙: [
      { kind: 'history', basis: 'proposal', text: '丙在合成台账里记着例行登记。' },
      { kind: 'doing', basis: 'proposal', text: '丙正在窗下看灯。' },
    ],
  };
  return {
    action: 'propose',
    owner: OWNER, cutoff: CUTOFF, at: AT, place: RES_PLACE, protagonist: '甲',
    locked: [...LOCKED], reserved: [RES_SECRET],
    people: RES_NAMES.map(name => ({ name, life: life[name] })),
  };
}

test('051-C5 逐人保留：甲有独立 heard 依据可说自己位置，乙仅被列 noticedBy 却无 X 独立依据 → conflict、0 第二拍派发/不回显、不可重抽', async t => {
  const stage = await makeStage(t);
  const before = await snapshotState(stage);
  const probe = instrumentExecute(stage);
  stage.actorReply = packet => {
    if (packet.actor === '甲') return { outcome: 'act', text: RES_ACTION };
    if (packet.actor === '丙') return { outcome: 'speak', text: RES_SPEECH };
    return { outcome: 'silent', text: '' };
  };
  stage.queueConfirm('entry-scene-brief');
  const proposed = await stage.entry('propose', reservedMiniBrief());
  assert.equal(proposed.ok, true, `口头保留场 propose 应成功：${JSON.stringify(proposed).slice(0, 1200)}`);
  stage.queueConfirm('entry-scene-actors');
  const first = await stage.entry('rehearse');
  assert.equal(first.ok, true, `第一拍应成功：${JSON.stringify(first).slice(0, 1200)}`);
  assert.deepEqual(stage.asksIds(), ['entry-scene-brief', 'entry-scene-actors']);
  assert.equal(stage.starts.length, 3);
  assert.equal(stage.prompts.length, 3);
  const resolvesAfterFirst = stage.resolveCalls.length;
  assert.ok(resolvesAfterFirst >= 1, '第一拍应确实进入过模型配置解析');
  for (const prompt of stage.prompts) {
    assert.equal(prompt.includes(RES_SECRET), false, '第一拍任何 prompt 不得含未公开的保留地点');
  }
  const row = actor => first.rows.find(item => item.actor === actor);
  const jia = row('甲');
  const bing = row('丙');
  assert.ok(jia !== undefined && typeof jia.ref === 'string', '甲应有候选 ref');
  assert.ok(bing !== undefined && typeof bing.ref === 'string', '丙应有候选 ref');
  assert.equal(jia.outcome, 'act');
  assert.equal(jia.text, RES_ACTION);
  assert.equal(bing.outcome, 'speak');
  assert.equal(bing.text, RES_SPEECH);
  assert.deepEqual(row('乙'), { actor: '乙', state: 'silent' });

  // 丙对甲说清 X（甲有独立依据）；乙只看到甲的动作（没有 X 依据），却被列进 noticedBy。
  const badFields = {
    selected: [jia.ref, bing.ref],
    deliveries: [
      { ref: bing.ref, to: '甲', channel: 'heard', fragment: RES_SPEECH, recognized: true },
      { ref: jia.ref, to: '乙', channel: 'saw', fragment: RES_ACTION, recognized: true },
    ],
    changes: [{ ref: jia.ref, actor: '甲', location: RES_SECRET, noticedBy: ['乙'] }],
  };
  const bad = await stage.entry('respond', badFields);
  assert.equal(bad.ok, false, `乙缺 X 独立依据时应 conflict 拒绝：${JSON.stringify(bad)}`);
  assert.equal(bad.code, 'entry_scene_conflict', `应 fail-closed conflict：${String(bad.code)}`);
  assert.equal(bad.dispatched, 3, '只保留第一拍已确认的 3 次，无第二拍新增');
  assert.equal(Object.hasOwn(bad, 'rows'), false, '拒绝不得返回第二拍候选');
  assert.ok(bad.message.includes('不重抽'));
  for (const surface of [JSON.stringify(bad), stage.renderEntry({ action: 'respond' }, bad)]) {
    for (const token of [RES_SECRET, '后廊暗格', '暗格']) {
      assert.equal(surface.includes(token), false, `拒绝回执/render 不得回显保留地点：${token}`);
    }
  }
  await tick();
  await tick();
  assert.equal(stage.starts.length, 3, '逐人保留拒绝必须 0 新增派发');
  assert.equal(stage.prompts.length, 3, '逐人保留拒绝必须 0 新增 prompt（不得把 X 送进乙）');
  assert.equal(stage.resolveCalls.length, resolvesAfterFirst, '逐人保留拒绝不得新增模型配置解析');
  assert.equal(stage.host.asks.length, 2, '逐人保留拒绝不新增作者问答');
  for (const prompt of stage.prompts) assert.equal(prompt.includes(RES_SECRET), false);

  // 被拒后不能换名单重抽：即便去掉 noticedBy 或换回合法变化也不得再派第二拍。
  const retry = await stage.entry('respond', {
    ...badFields,
    changes: [{ ref: jia.ref, actor: '甲', location: RES_SECRET, noticedBy: [] }],
  });
  assert.equal(retry.ok, false);
  assert.ok(['entry_scene_conflict', 'entry_scene_stale'].includes(retry.code));
  assert.equal(Object.hasOwn(retry, 'rows'), false);
  const reRehearse = await stage.entry('rehearse');
  assert.equal(reRehearse.ok, false);
  await tick();
  await tick();
  assert.equal(stage.starts.length, 3, '重试仍 0 新增派发');
  assert.equal(stage.prompts.length, 3);
  assert.equal(stage.host.asks.length, 2);
  assert.equal(probe.count, 5, 'propose/rehearse/respond/retry/rehearse 各一次 execute，无自动重试');
  assert.equal(stage.bookRows(), 0);
  assert.deepEqual(await snapshotState(stage), before, '逐人保留拒绝全链 0 写盘');
});

test('051-C6 逐人保留正例：乙也有自己的 heard(X) 独立依据 → 允许第二拍，乙 packet/prompt 可见 X、noticedChanges 与 present 更新', async t => {
  const stage = await makeStage(t);
  const before = await snapshotState(stage);
  const probe = instrumentExecute(stage);
  stage.actorReply = packet => {
    if (packet.actor === '甲') return { outcome: 'act', text: RES_ACTION };
    if (packet.actor === '丙') return { outcome: 'speak', text: RES_SPEECH };
    return { outcome: 'silent', text: '' };
  };
  stage.queueConfirm('entry-scene-brief');
  const proposed = await stage.entry('propose', reservedMiniBrief());
  assert.equal(proposed.ok, true, `口头保留场 propose 应成功：${JSON.stringify(proposed).slice(0, 1200)}`);
  stage.queueConfirm('entry-scene-actors');
  const first = await stage.entry('rehearse');
  assert.equal(first.ok, true, `第一拍应成功：${JSON.stringify(first).slice(0, 1200)}`);
  const row = actor => first.rows.find(item => item.actor === actor);
  const jia = row('甲');
  const bing = row('丙');
  assert.ok(jia !== undefined && typeof jia.ref === 'string');
  assert.ok(bing !== undefined && typeof bing.ref === 'string');
  assert.equal(stage.starts.length, 3);
  for (const prompt of stage.prompts) assert.equal(prompt.includes(RES_SECRET), false);

  // 乙自己也收到丙 heard 的完整 X 发言：按收件人各有独立依据，这次允许。
  const goodFields = {
    selected: [jia.ref, bing.ref],
    deliveries: [
      { ref: bing.ref, to: '甲', channel: 'heard', fragment: RES_SPEECH, recognized: true },
      { ref: bing.ref, to: '乙', channel: 'heard', fragment: RES_SPEECH, recognized: true },
      { ref: jia.ref, to: '乙', channel: 'saw', fragment: RES_ACTION, recognized: true },
    ],
    changes: [{ ref: jia.ref, actor: '甲', location: RES_SECRET, noticedBy: ['乙'] }],
  };
  const second = await stage.entry('respond', goodFields);
  assert.equal(second.ok, true, `乙另有独立 X 依据时应允许第二拍：${JSON.stringify(second).slice(0, 1400)}`);
  assert.equal(second.dispatched, 6);
  assert.equal(stage.starts.length, 6, '第二拍三人各一次 startActivation');
  assert.equal(stage.prompts.length, 6);
  assert.equal(stage.host.asks.length, 2, '第二拍不再新增作者问答');

  const yiCalls = stage.starts.filter(call => call.actor === '乙');
  assert.equal(yiCalls.length, 2);
  const yi = yiCalls[1];
  assert.deepEqual(yi.packet.situation.noticedChanges, [{ actor: '甲', from: RES_PLACE, to: RES_SECRET }],
    '乙有独立 X 依据时收到完整 noticedChanges');
  assert.deepEqual(yi.packet.situation.present, ['丙'], '乙知道甲离开：present 移除甲，丙仍在');
  assert.deepEqual(yi.packet.perceived, [
    { channel: 'heard', fragment: RES_SPEECH, recognizedFrom: '丙' },
    { channel: 'saw', fragment: RES_ACTION, recognizedFrom: '甲' },
  ]);
  assert.ok(yi.prompt.includes(RES_SECRET), '乙完整 prompt 应可见 X（自己的 heard delivery + noticedChanges）');
  assert.equal(JSON.stringify(yi.packet).includes(RES_SECRET), true, '乙整份 packet 应可见 X');
  assert.ok(yi.prompt.includes('"noticedChanges"'), '乙完整 prompt 应带 noticedChanges');

  // 甲自己的变化照常；丙未被通知（无 noticedChanges），也不能凭被列名单获得 X 之外的补全。
  const jiaSecond = stage.starts.filter(call => call.actor === '甲')[1];
  assert.equal(jiaSecond.packet.situation.location, RES_SECRET);
  assert.deepEqual(jiaSecond.packet.situation.noticedChanges, [{ actor: '甲', from: RES_PLACE, to: RES_SECRET }]);
  const bingSecond = stage.starts.filter(call => call.actor === '丙')[1];
  assert.equal(Object.hasOwn(bingSecond.packet.situation, 'noticedChanges'), false, '丙未被列 noticedBy，不收 noticedChanges');

  await tick();
  assert.equal(stage.starts.length, 6);
  assert.equal(stage.host.asks.length, 2);
  assert.equal(probe.count, 3, 'propose/rehearse/respond 各一次 execute');
  assert.equal(stage.bookRows(), 0);
  assert.deepEqual(await snapshotState(stage), before, '逐人保留正例全链不写盘');
});
