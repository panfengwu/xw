/**
 * 0.2.52 返修｜主控集成（lead）：真实复试四份提案形状 + 新/旧/稀疏三形状全链等价。
 *
 * 只在普通写作 apply（普通四开关 + entryScene:true）注册出的真实 writing_entry_scene
 * 执行入口上运行；材料、人名与回包全部是本文件自造的合成台账短句，不是作品正文，
 * 不含任何真实作品、真实资料或旧开发树样本。
 *
 * 覆盖：
 *  - 052-I1：真实复试 4 份提案形状（3 人 4/4/4、3 人 1/1/1、1 人 1、1 人 1；累计 17 条，
 *    13 键齐全，新组合 debtKind=debt; role=debtor）逐份经普通 Markdown 入口到读许可
 *    （资料选择）与提案确认；与同内容稀疏形状逐份等价，逐人提案只含本人材料。
 *  - 052-I2：七类 life + 空 life 的三形状（新全字段 / 旧全字段 / 稀疏）与混合形状同一
 *    提案，propose→rehearse→respond 两拍→discard 逐段等价；比对选择资料、逐人提案、
 *    每位演员实际收到的 packet/prompt 与两拍回执；无写盘、无自动重试。
 */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  ENTRY,
  makeStage,
  singleQuestion,
  labelsOf,
  READ_CONFIRM,
  BRIEF_CONFIRM,
  ACTORS_CONFIRM,
  CANCEL,
} from './support/entry-scene-r2-harness.mjs';

/* -------------------------------------------------------------------------- */
/* 合成材料与公共小工具                                                        */
/* -------------------------------------------------------------------------- */

const MD_PATH = '资料/合成复试台账-052.md';
const OWNER = '作者口述·合成复试052';
const CUTOFF = '入场前·合成复试';
const AT = '合成时点·初更';
const PLACE = '合成场地·北栈桥';
const LOCKED = Object.freeze(['主角只能是甲']);
const RESERVED = Object.freeze(['丁的旧号牌留到下一场再说明']);

const HEARING_NEUTRAL = Object.freeze({
  heard: 'whole',
  origin: 'unknown',
  sourceKnown: false,
  meaningKnown: false,
  belief: 'unknown',
});

/** 跨类欠付占位：旧形状 promise/promisor；本轮真实复试第二种形状 debt/debtor。 */
const OBLIGATION_NEUTRAL = Object.freeze({
  old: Object.freeze({ debtKind: 'promise', role: 'promisor', counterparty: '', status: 'open' }),
  new: Object.freeze({ debtKind: 'debt', role: 'debtor', counterparty: '', status: 'open' }),
});

const ENVELOPE_EMPTY = Object.freeze({
  projectDir: '', sourcePath: '', owner: '', cutoff: '', at: '', place: '', protagonist: '',
  locked: [], reserved: [], people: [], reach: [], selected: [], deliveries: [], changes: [],
});

/** 普通注册 schema 声明的 15 个顶层键：不适用项按精确空串/空数组占位。 */
function fullEnvelope(action, applicable = {}) {
  return { action, ...structuredClone(ENVELOPE_EMPTY), ...applicable };
}

function assertFullEnvelope(envelope, label, populated = []) {
  const expectedKeys = [
    'action', 'projectDir', 'sourcePath', 'owner', 'cutoff', 'at', 'place', 'protagonist',
    'locked', 'reserved', 'people', 'reach', 'selected', 'deliveries', 'changes',
  ];
  assert.deepEqual(Object.keys(envelope).sort(), [...expectedKeys].sort(),
    `${label} 全字段信封应恰 15 个顶层键`);
  assert.equal(envelope.projectDir, '', `${label} projectDir="" 表示工作区根`);
  for (const key of expectedKeys) {
    if (key === 'action' || key === 'projectDir' || populated.includes(key)) continue;
    assert.deepEqual(envelope[key], ENVELOPE_EMPTY[key], `${label} 不适用项 ${key} 必须是空占位`);
  }
  for (const key of populated) {
    const value = envelope[key];
    assert.ok(value !== '' && value !== undefined && value !== null
      && (!Array.isArray(value) || value.length > 0), `${label} 适用项 ${key} 应带真实值`);
  }
  return envelope;
}

function crossFields(shape) {
  assert.ok(shape === 'old' || shape === 'new', `未知的完整壳形状：${String(shape)}`);
  return { ...HEARING_NEUTRAL, ...OBLIGATION_NEUTRAL[shape] };
}

/** 台账式合成短句：fixed 的 quote 等于 text，并原样写入来源 Markdown。 */
function markdownFor(specs) {
  const lines = [
    '# 合成复试台账（离线测试自造，不是作品正文）',
    '',
    '本文件全部是测试自造的台账短句；不含真实作品、真实资料或旧开发树样本。',
    '',
  ];
  for (const person of specs) {
    for (const item of person.items) lines.push(`- ${item.text}`);
  }
  return `${lines.join('\n')}\n`;
}

function itemCount(specs) {
  return specs.reduce((sum, person) => sum + person.items.length, 0);
}

function basisCounts(specs) {
  const counts = { fixed: 0, proposal: 0, rumor: 0, unknown: 0 };
  for (const person of specs) for (const item of person.items) counts[item.basis] += 1;
  return counts;
}

function fixedCount(specs) {
  return specs.reduce((sum, person) => sum + person.items.filter(item => item.basis === 'fixed').length, 0);
}

/** 只含事实类（history/feeling/plan/doing）的 brief：新/旧/稀疏三种 life 形状。 */
function factPeople(specs, shape) {
  return specs.map(person => ({
    name: person.name,
    life: person.items.map(item => {
      const base = { kind: item.kind, text: item.text, basis: item.basis };
      if (shape === 'sparse') {
        return { ...base, ...(item.basis === 'fixed' ? { quote: item.text } : {}) };
      }
      return {
        ...base,
        quote: item.basis === 'fixed' ? item.text : '',
        ...crossFields(shape),
      };
    }),
  }));
}

async function makeMarkdownStage(t, mdText) {
  const stage = await makeStage(t);
  await mkdir(join(stage.root, '资料'), { recursive: true });
  await writeFile(join(stage.root, MD_PATH), mdText, 'utf8');
  return stage;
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

async function snapshotState(stage) {
  let domainRows = 0;
  for (const table of stage.backend.domains.values()) domainRows += table.size;
  return { files: await stage.files(), domainRows, bookRows: stage.bookRows() };
}

/** 最外层只读入口的调用计数：用于证明读许可前不读源、成功路径确实读过所选一份。 */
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

/** 普通注册对象上的 execute 次数：每次公开调用只进一次 execute（无自动重试/隐藏补发）。 */
function instrumentExecute(stage) {
  const tool = stage.host.registered.get(ENTRY);
  assert.ok(tool !== undefined && typeof tool.execute === 'function', '普通 apply 应注册 writing_entry_scene');
  const original = tool.execute;
  let count = 0;
  tool.execute = async (...args) => {
    count += 1;
    return original(...args);
  };
  return { get count() { return count; } };
}

/** 按“━━ 第 N 位人物：名”切出逐人提案段（末段含收尾提醒，不影响只查本人/他人文本）。 */
function personSections(detail) {
  const pieces = detail.split(/\n(?=━━ 第 \d+ 位人物：)/u);
  return pieces.slice(1).map(piece => {
    const match = /^━━ 第 \d+ 位人物：([^（\n]+?)(?:（本场主角）)? ━━/u.exec(piece);
    assert.ok(match !== null, '逐人提案段应有“━━ 第 N 位人物：名”标题');
    return { name: match[1], body: piece };
  });
}

/** 逐人提案：每位人物段落只出现本人的文本，不夹带其他人物材料。 */
function assertPerPersonProposal(detail, specs, label) {
  const sections = personSections(detail);
  assert.equal(sections.length, specs.length, `${label} 逐人提案段数应等于本场人数`);
  for (const [index, person] of specs.entries()) {
    assert.equal(sections[index].name, person.name, `${label} 第 ${index + 1} 段应为 ${person.name}`);
    for (const item of person.items) {
      assert.ok(sections[index].body.includes(item.text),
        `${label} ${person.name} 段应含本人材料：${item.text}`);
    }
    for (const [otherIndex, other] of specs.entries()) {
      if (otherIndex === index) continue;
      for (const item of other.items) {
        assert.equal(sections[index].body.includes(item.text), false,
          `${label} ${person.name} 段不得夹带 ${other.name} 的材料`);
      }
    }
  }
}

function assertNoNeutralTokens(detail, label) {
  for (const token of ['heard=', 'origin=', 'sourceKnown=', 'meaningKnown=', 'belief=',
    'debtKind=', 'role=', 'counterparty=', 'status=']) {
    assert.equal(detail.includes(token), false, `${label} 提案确认不得展示中性占位：${token}`);
  }
}

/* -------------------------------------------------------------------------- */
/* 真实复试四份提案形状（3 人 4/4/4、3 人 1/1/1、1 人 1 条、1 人 1 条）         */
/* -------------------------------------------------------------------------- */

/** 第一份：3 人 × 4 条 = 12 条；9 fixed 逐字引文 + 3 proposal 空 quote。 */
const P1_SPECS = Object.freeze([
  {
    name: '甲',
    items: [
      { kind: 'history', basis: 'fixed', text: '甲在合成复试台账第01行记下北栈桥旧灯座的裂纹。' },
      { kind: 'plan', basis: 'fixed', text: '甲原打算头更后把北栈桥的六盏灯逐一验过。' },
      { kind: 'feeling', basis: 'proposal', text: '甲入场前惦记着那盏还没添油的旧号灯。' },
      { kind: 'doing', basis: 'fixed', text: '甲正把合成复试台账摊在北栈桥的木案上。' },
    ],
  },
  {
    name: '乙',
    items: [
      { kind: 'history', basis: 'fixed', text: '乙在合成复试台账第05行记下头更前后的潮位。' },
      { kind: 'plan', basis: 'fixed', text: '乙原打算头更前把渡口那卷旧缆绳重新盘好。' },
      { kind: 'feeling', basis: 'proposal', text: '乙入场前对那盏号灯该不该换心里拿不准。' },
      { kind: 'doing', basis: 'fixed', text: '乙正把一截合成复试用的麻绳绕在栏杆上。' },
    ],
  },
  {
    name: '丙',
    items: [
      { kind: 'history', basis: 'fixed', text: '丙在合成复试台账第09行记下北栈桥二更的雾。' },
      { kind: 'plan', basis: 'fixed', text: '丙原打算天亮前把栈桥东头的路牌扶正。' },
      { kind: 'feeling', basis: 'proposal', text: '丙入场前觉得今夜的风向和往常不太一样。' },
      { kind: 'doing', basis: 'fixed', text: '丙正用袖口擦着北栈桥栏杆上的水汽。' },
    ],
  },
]);

/** 第二份：3 人各 1 条。 */
const P2_SPECS = Object.freeze([
  { name: '甲', items: [{ kind: 'history', basis: 'fixed', text: '甲在合成复试台账第13行记下夜雾最重的一更。' }] },
  { name: '乙', items: [{ kind: 'plan', basis: 'fixed', text: '乙原打算在头更前把渡口的号灯换一盏。' }] },
  { name: '丙', items: [{ kind: 'doing', basis: 'proposal', text: '丙正把合成复试用的麻绳绕在栈桥栏杆上。' }] },
]);

/** 第三份：1 人 1 条（fixed 逐字引文）。 */
const P3_SPECS = Object.freeze([
  { name: '甲', items: [{ kind: 'history', basis: 'fixed', text: '甲在合成复试台账第16行记下旧灯座的裂纹。' }] },
]);

/** 第四份：1 人 1 条（proposal 的 quote 为空串）。 */
const P4_SPECS = Object.freeze([
  { name: '乙', items: [{ kind: 'feeling', basis: 'proposal', text: '乙入场前对旧号灯的去向有些拿不准。' }] },
]);

const FOUR_SHAPES = Object.freeze([
  { id: 'P1', specs: P1_SPECS },
  { id: 'P2', specs: P2_SPECS },
  { id: 'P3', specs: P3_SPECS },
  { id: 'P4', specs: P4_SPECS },
]);

function proposeArgs(specs, shape) {
  const first = specs[0];
  assert.ok(first !== undefined, '本场至少一位人物');
  return fullEnvelope('propose', {
    sourcePath: MD_PATH,
    owner: OWNER,
    cutoff: CUTOFF,
    at: AT,
    place: PLACE,
    protagonist: first.name,
    locked: [...LOCKED],
    reserved: [...RESERVED],
    people: factPeople(specs, shape),
  });
}

test('052-I1 真实复试四份提案形状（3人4/4/4、3人1/1/1、1人1、1人1；累计17条全字段新组合）逐份到读许可→提案确认；与稀疏逐份等价', async t => {
  let totalItems = 0;
  for (const { id, specs } of FOUR_SHAPES) {
    totalItems += itemCount(specs);
    const mdText = markdownFor(specs);
    const runs = {};
    for (const shape of (id === 'P1' ? ['new', 'old', 'sparse'] : ['new', 'sparse'])) {
      const stage = await makeMarkdownStage(t, mdText);
      const before = await snapshotState(stage);
      const reads = instrumentReads(stage);
      const probe = instrumentExecute(stage);
      stage.queueReadConfirm();
      stage.queueConfirm('entry-scene-brief');
      const args = assertFullEnvelope(proposeArgs(specs, shape), `${id}/${shape} propose`,
        ['sourcePath', 'owner', 'cutoff', 'at', 'place', 'protagonist', 'locked', 'reserved', 'people']);
      const proposed = await stage.entry('propose', args);
      const asked = askedQuestions(stage);
      const after = await snapshotState(stage);
      assert.equal(proposed.ok, true,
        `[${id}/${shape}] 普通 Markdown propose 应成功到读许可与提案确认：${JSON.stringify(proposed).slice(0, 1800)}`);
      assert.equal(proposed.action, 'propose');
      assert.equal(proposed.formalStateWritten, false);
      assert.equal(proposed.source.kind, 'markdown');
      assert.equal(proposed.source.path, MD_PATH);
      assert.equal(proposed.peopleCount, specs.length);
      assert.deepEqual(proposed.basisCounts, basisCounts(specs), `[${id}/${shape}] basisCounts`);
      assert.match(proposed.briefId, /^entry-brief-[0-9a-f]{24}$/u);

      // 资料选择（读许可）→ 逐人逐条提案确认：只问这两题，选项为既有确认/取消。
      assert.deepEqual(asked.map(question => question.id), ['entry-scene-read', 'entry-scene-brief'],
        `[${id}/${shape}] 应如实经过资料选择与提案确认`);
      assert.deepEqual(asked[0].options, [READ_CONFIRM, CANCEL], `[${id}/${shape}] 读许可选项`);
      assert.deepEqual(asked[1].options, [BRIEF_CONFIRM, CANCEL], `[${id}/${shape}] 提案确认选项`);
      assert.equal(asked[0].detail.includes(specs[0].items[0].text), false,
        `[${id}/${shape}] 读许可 detail 不得先出现人物材料`);
      assert.ok(reads.length >= 1, `[${id}/${shape}] 读许可后确实读过所选一份来源`);
      assert.equal((asked[1].detail.match(/文本：/g) ?? []).length, itemCount(specs),
        `[${id}/${shape}] 提案确认应逐条展示全部 ${itemCount(specs)} 条`);
      assert.equal((asked[1].detail.match(/引文：「/g) ?? []).length, fixedCount(specs),
        `[${id}/${shape}] 提案确认应只给 fixed 条目展示 ${fixedCount(specs)} 条引文`);
      assertNoNeutralTokens(asked[1].detail, `[${id}/${shape}]`);
      assertPerPersonProposal(asked[1].detail, specs, `[${id}/${shape}]`);

      // propose 本身不派发、不写盘、不建书位；每次调用只进一次 execute。
      assert.equal(stage.starts.length, 0, `[${id}/${shape}] propose 不派发`);
      assert.equal(stage.resolveCalls.length, 0, `[${id}/${shape}] propose 不解析模型`);
      assert.deepEqual(after, before, `[${id}/${shape}] propose 不写盘、不建书位/稳定行`);

      const render = stage.renderEntry(args, proposed);
      const discard = await stage.entry('discard', assertFullEnvelope(fullEnvelope('discard'), `${id}/${shape} discard`));
      assert.deepEqual(discard, { ok: true, action: 'discard', formalStateWritten: false, discarded: true });
      assert.equal(probe.count, 2, `[${id}/${shape}] propose + discard 各一次 execute，无自动重试`);
      runs[shape] = { proposed, asked, render };
    }

    assert.deepEqual(runs.new.proposed, runs.sparse.proposed,
      `[${id}] 新组合与稀疏 propose 回执（含 briefId/cast/basisCounts）应逐字段一致`);
    assert.deepEqual(runs.new.asked, runs.sparse.asked,
      `[${id}] 新组合与稀疏的资料选择/逐人提案确认题面与 detail 应逐字一致`);
    assert.equal(runs.new.render, runs.sparse.render, `[${id}] 新组合与稀疏作者可见 render 应逐字一致`);
    if (runs.old !== undefined) {
      assert.deepEqual(runs.new, runs.old, `[${id}] 新/旧/稀疏三形状 propose 全对照应一致`);
    }
  }
  assert.equal(totalItems, 17, '四份提案累加应为 17 条（12+3+1+1）');
});

/* -------------------------------------------------------------------------- */
/* 七类 life + 空 life：新/旧/稀疏/混合四路全链两拍等价                          */
/* -------------------------------------------------------------------------- */

const SEVEN_CONTENT = Object.freeze({
  甲: [
    {
      kind: 'history', basis: 'fixed', text: '甲在合成复试台账第21行记下北栈桥旧灯座的裂纹。',
    },
    {
      kind: 'feeling', basis: 'proposal', text: '甲入场前对旧号灯该不该换心里拿不准。',
    },
    {
      kind: 'plan', basis: 'proposal', text: '甲原打算头更后把栈桥的麻绳重新盘好。',
    },
    {
      kind: 'doing', basis: 'fixed', text: '甲正把合成复试台账摊在北栈桥的木案上。',
    },
    {
      kind: 'saying', basis: 'rumor', text: '甲听人说过北栈桥的号灯今夜要换一盏。',
      hearing: { heard: 'whole', origin: 'in-world', sourceKnown: false, meaningKnown: false, belief: 'doubts' },
    },
    {
      kind: 'obligation', basis: 'proposal', text: '甲答应替丙把北栈桥的旧缆绳收好。',
      obligation: { debtKind: 'debt', role: 'debtor', counterparty: '丙', status: 'open' },
    },
    {
      kind: 'unknown', basis: 'unknown', text: '甲不知道北栈桥旧号灯最后交给了谁。',
    },
  ],
  乙: [
    {
      kind: 'history', basis: 'fixed', text: '乙在合成复试台账第29行记下头更前后的潮位。',
    },
    {
      kind: 'saying', basis: 'proposal', text: '乙说北栈桥的灯油只够燃到二更。',
      hearing: { heard: 'half', origin: 'in-world', sourceKnown: false, meaningKnown: false, belief: 'doubts' },
    },
    {
      kind: 'obligation', basis: 'proposal', text: '乙答应替甲在二更前把号灯添满。',
      obligation: { debtKind: 'promise', role: 'promisor', counterparty: '甲', status: 'open' },
    },
  ],
  丙: [],
});

const SEVEN_CAST = Object.freeze(['甲', '乙', '丙']);

/** 七类 life 的完整形状：事实类带 quote 与 9 个中性字段；saying/obligation/unknown 各带本类字段。 */
function sevenLife(name, shape) {
  const items = SEVEN_CONTENT[name];
  if (shape === 'sparse') {
    return items.map(item => {
      if (item.kind === 'saying') return { kind: 'saying', text: item.text, basis: item.basis, ...item.hearing };
      if (item.kind === 'obligation') {
        return { kind: 'obligation', text: item.text, basis: item.basis, ...item.obligation };
      }
      if (item.kind === 'unknown') return { kind: 'unknown', text: item.text, basis: item.basis };
      return {
        kind: item.kind, text: item.text, basis: item.basis,
        ...(item.basis === 'fixed' ? { quote: item.text } : {}),
      };
    });
  }
  const neutral = crossFields(shape);
  return items.map(item => {
    if (item.kind === 'saying') {
      return {
        kind: 'saying', text: item.text, basis: item.basis, quote: '',
        ...item.hearing,
        debtKind: neutral.debtKind, role: neutral.role, counterparty: neutral.counterparty, status: neutral.status,
      };
    }
    if (item.kind === 'obligation') {
      return {
        kind: 'obligation', text: item.text, basis: item.basis, quote: '',
        ...item.obligation,
        heard: neutral.heard, origin: neutral.origin, sourceKnown: neutral.sourceKnown,
        meaningKnown: neutral.meaningKnown, belief: neutral.belief,
      };
    }
    if (item.kind === 'unknown') {
      return { kind: 'unknown', text: item.text, basis: item.basis, quote: '', ...neutral };
    }
    return {
      kind: item.kind, text: item.text, basis: item.basis,
      quote: item.basis === 'fixed' ? item.text : '', ...neutral,
    };
  });
}

/** 四路形状：全旧、全新、全稀疏、以及同一提案内 甲=新 / 乙=旧 / 丙=空 life 的混合形状。 */
function sevenPeople(shape) {
  return SEVEN_CAST.map(name => ({
    name,
    life: shape === 'sparse'
      ? sevenLife(name, 'sparse')
      : shape === 'old'
        ? sevenLife(name, 'old')
        : shape === 'new'
          ? sevenLife(name, 'new')
          : name === '甲' ? sevenLife(name, 'new') : name === '乙' ? sevenLife(name, 'old') : [],
  }));
}

const SEVEN_MD_TEXT = (() => {
  const lines = ['# 合成复试台账（七类 life，离线测试自造）', ''];
  for (const name of SEVEN_CAST) {
    for (const item of SEVEN_CONTENT[name]) lines.push(`- ${item.text}`);
  }
  return `${lines.join('\n')}\n`;
})();

const FIRST_REPLIES = Object.freeze({
  甲: { outcome: 'act', text: '把北栈桥的号灯移到门边。' },
  乙: { outcome: 'speak', text: '这盏灯留到二更再添油。' },
  丙: { outcome: 'silent', text: '' },
});
const SECOND_REPLIES = Object.freeze({
  甲: { outcome: 'act', text: '把合成复试台账合上，退半步站定。' },
  乙: { outcome: 'speak', text: '二更前我会把灯添满。' },
  丙: { outcome: 'silent', text: '' },
});

function syntheticReplies() {
  const seen = new Map();
  return packet => {
    const n = (seen.get(packet.actor) ?? 0) + 1;
    seen.set(packet.actor, n);
    return (n === 1 ? FIRST_REPLIES : SECOND_REPLIES)[packet.actor] ?? { outcome: 'silent', text: '' };
  };
}

function rowOf(result, actor) {
  const found = result.rows.find(row => row.actor === actor);
  assert.ok(found !== undefined, `回执 rows 应含 ${actor}`);
  return found;
}

function secondBeatFields(first) {
  const jia = rowOf(first, '甲');
  const yi = rowOf(first, '乙');
  assert.equal(typeof jia.ref, 'string', '甲第一拍应有候选 ref');
  assert.equal(typeof yi.ref, 'string', '乙第一拍应有候选 ref');
  return {
    selected: [jia.ref, yi.ref],
    deliveries: [
      { ref: jia.ref, to: '乙', channel: 'saw', fragment: FIRST_REPLIES.甲.text, recognized: true },
      { ref: yi.ref, to: '甲', channel: 'heard', fragment: FIRST_REPLIES.乙.text, recognized: true },
    ],
    changes: [{
      ref: jia.ref, actor: '甲', location: '合成场地·北栈桥门口', doing: '在门口核对合成复试台账',
      noticedBy: ['乙'],
    }],
  };
}

function callsOf(stage, actor, beat) {
  return stage.starts.filter(call => call.actor === actor)[beat - 1];
}

function refMap(firstRows, secondRows) {
  const map = new Map();
  for (const row of firstRows ?? []) {
    if (typeof row.ref === 'string') map.set(row.ref, `<ref:first:${row.actor}>`);
  }
  for (const row of secondRows ?? []) {
    if (typeof row.ref === 'string') map.set(row.ref, `<ref:second:${row.actor}>`);
  }
  return map;
}

function normalizeOutcome(result, map) {
  const out = { ...result };
  if (Array.isArray(out.rows)) {
    out.rows = out.rows.map(row => (typeof row?.ref === 'string'
      ? { ...row, ref: map.get(row.ref) ?? `<unmapped:${row.ref}>` }
      : row));
  }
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

async function runSevenChain(t, shape) {
  const label = `七类/${shape}`;
  const stage = await makeMarkdownStage(t, SEVEN_MD_TEXT);
  const before = await snapshotState(stage);
  const reads = instrumentReads(stage);
  const probe = instrumentExecute(stage);
  stage.actorReply = syntheticReplies();

  stage.queueReadConfirm();
  stage.queueConfirm('entry-scene-brief');
  const proposeUsed = assertFullEnvelope(fullEnvelope('propose', {
    sourcePath: MD_PATH, owner: OWNER, cutoff: CUTOFF, at: AT, place: PLACE,
    protagonist: '甲', locked: [...LOCKED], reserved: [...RESERVED], people: sevenPeople(shape),
  }), `${label} propose`, ['sourcePath', 'owner', 'cutoff', 'at', 'place', 'protagonist', 'locked', 'reserved', 'people']);
  const proposed = await stage.entry('propose', proposeUsed);
  assert.equal(proposed.ok, true, `[${label}] propose 应成功：${JSON.stringify(proposed).slice(0, 1800)}`);

  stage.queueConfirm('entry-scene-actors');
  const rehearseUsed = assertFullEnvelope(fullEnvelope('rehearse'), `${label} rehearse`);
  const first = await stage.entry('rehearse', rehearseUsed);
  assert.equal(first.ok, true, `[${label}] 第一拍 rehearse 应成功：${JSON.stringify(first).slice(0, 1800)}`);

  const secondFields = secondBeatFields(first);
  const respondUsed = assertFullEnvelope(fullEnvelope('respond', secondFields), `${label} respond`,
    ['selected', 'deliveries', 'changes']);
  const second = await stage.entry('respond', respondUsed);
  assert.equal(second.ok, true, `[${label}] 第二拍 respond 应成功：${JSON.stringify(second).slice(0, 1800)}`);

  const asked = askedQuestions(stage);
  assert.deepEqual(asked.map(question => question.id),
    ['entry-scene-read', 'entry-scene-brief', 'entry-scene-actors'], `[${label}] 问题序列`);
  assert.deepEqual(asked[0].options, [READ_CONFIRM, CANCEL]);
  assert.deepEqual(asked[1].options, [BRIEF_CONFIRM, CANCEL]);
  assert.deepEqual(asked[2].options, [ACTORS_CONFIRM, CANCEL]);
  assert.equal((asked[1].detail.match(/文本：/g) ?? []).length, 10, `[${label}] 提案确认应逐条展示 10 条`);
  assert.equal((asked[1].detail.match(/引文：「/g) ?? []).length, 3, `[${label}] 应只给 3 条 fixed 展示引文`);
  assert.equal((asked[1].detail.match(/说法属性：/g) ?? []).length, 2, `[${label}] 两条 saying 应显示说法属性`);
  assert.equal((asked[1].detail.match(/方向与状态：/g) ?? []).length, 2, `[${label}] 两条真实 obligation 应显示方向与状态`);
  assert.equal(asked[1].detail.includes('debtKind=debt（欠付）；role=debtor（欠款人 debtor）；counterparty=丙；status=open（未结）'), true,
    `[${label}] 真实 debt/debtor 应保留并显示对手方`);
  assert.equal(asked[1].detail.includes('debtKind=promise（承诺）；role=promisor（承诺人 promisor）；counterparty=甲；status=open（未结）'), true,
    `[${label}] 真实 promise/promisor 应保留并显示对手方`);
  assert.equal((asked[1].detail.match(/counterparty=；/g) ?? []).length, 0,
    `[${label}] 不得展示空 counterparty 占位`);
  assert.equal((asked[1].detail.match(/debtKind=debt（欠付）/g) ?? []).length, 1,
    `[${label}] 只有甲的真实债务，不得由中性壳补造伪债务`);
  assert.equal((asked[1].detail.match(/debtKind=promise（承诺）/g) ?? []).length, 1,
    `[${label}] 只有乙的真实承诺，不得由中性壳补造伪承诺`);
  assert.equal(asked[2].detail.startsWith('本场 3 人；最多 2 拍（第二拍可不发生）；额外模型调用上限 6 次（每人每拍最多一次）。'), true,
    `[${label}] actors 费用确认应如实写 3 人/2 拍/6 次上限`);

  const firstCalls = SEVEN_CAST.map(actor => callsOf(stage, actor, 1));
  const secondCalls = SEVEN_CAST.map(actor => callsOf(stage, actor, 2));
  for (const call of [...firstCalls, ...secondCalls]) {
    assert.ok(call !== undefined, `[${label}] 每拍每位人物都应被唤醒一次`);
  }
  assert.equal(stage.starts.length, 6, `[${label}] 两拍共 6 次 startActivation（3 人 × 2 拍）`);
  assert.equal(stage.prompts.length, 6, `[${label}] 两拍共 6 份 prompt`);
  assert.deepEqual(stage.starts.map(call => call.actor), [...SEVEN_CAST, ...SEVEN_CAST],
    `[${label}] 两拍各按人物顺序各派一次`);

  // 逐人收到的本人材料：甲=新全字段、乙=旧全字段、丙=空 life；中性壳不得进入任何一人 packet/prompt。
  const jiaLife = firstCalls[0].packet.entryLife;
  assert.equal(jiaLife.history.length, 1);
  assert.equal(jiaLife.feelings.length, 1);
  assert.equal(jiaLife.plans.length, 1);
  assert.equal(jiaLife.doing.length, 1);
  assert.equal(jiaLife.sayings.length, 1);
  assert.equal(jiaLife.obligations.length, 1);
  assert.equal(jiaLife.unknowns.length, 1);
  for (const bucket of ['history', 'feelings', 'plans', 'doing']) {
    for (const item of jiaLife[bucket]) {
      assert.deepEqual(Object.keys(item).sort(), ['basis', 'text'], `[${label}] 甲事实条目不得带跨类中性字段`);
    }
  }
  const jiaSaying = { ...jiaLife.sayings[0] };
  delete jiaSaying.note;
  assert.deepEqual(jiaSaying, {
    text: SEVEN_CONTENT['甲'][4].text, basis: 'rumor', heard: 'whole', origin: 'in-world',
    sourceKnown: false, meaningKnown: false, belief: 'doubts',
  }, `[${label}] 甲真实 saying 应保留听闻/出处/信否，且不带债务占位`);
  const jiaObligation = { ...jiaLife.obligations[0] };
  delete jiaObligation.note;
  assert.deepEqual(jiaObligation, {
    text: SEVEN_CONTENT['甲'][5].text, basis: 'proposal', debtKind: 'debt', role: 'debtor',
    counterparty: '丙', status: 'open',
  }, `[${label}] 甲真实 debt/debtor 应保留方向与对手方`);
  // unknown 在演员包里按既有投影只交文本（不带 basis 对象）。
  assert.deepEqual(jiaLife.unknowns, [SEVEN_CONTENT['甲'][6].text]);

  const yiLife = firstCalls[1].packet.entryLife;
  assert.equal(yiLife.history.length, 1);
  assert.equal(yiLife.sayings.length, 1);
  assert.equal(yiLife.obligations.length, 1);
  assert.deepEqual(yiLife.obligations, [{
    text: SEVEN_CONTENT['乙'][2].text, basis: 'proposal', debtKind: 'promise', role: 'promisor',
    counterparty: '甲', status: 'open',
  }], `[${label}] 乙真实 promise/promisor 应保留方向与对手方`);
  assert.deepEqual(yiLife.sayings, [{
    text: SEVEN_CONTENT['乙'][1].text, basis: 'proposal', heard: 'half', origin: 'in-world',
    sourceKnown: false, meaningKnown: false, belief: 'doubts',
  }], `[${label}] 乙真实 half saying 应保留半听属性`);

  for (const call of [firstCalls[2], secondCalls[2]]) {
    const life = call.packet.entryLife;
    for (const bucket of ['history', 'feelings', 'plans', 'doing', 'sayings', 'obligations', 'unknowns']) {
      assert.deepEqual(life[bucket], [], `[${label}] 空 life 的丙不得凭空多出 ${bucket}`);
    }
  }

  // 逐人只拿本人材料：甲/乙/丙材料互不串入对方 packet/prompt。
  const ownTexts = { 甲: SEVEN_CONTENT['甲'].map(item => item.text), 乙: SEVEN_CONTENT['乙'].map(item => item.text), 丙: [] };
  for (const [index, actor] of SEVEN_CAST.entries()) {
    for (const beat of [0, 1]) {
      const call = beat === 0 ? firstCalls[index] : secondCalls[index];
      for (const [other, texts] of Object.entries(ownTexts)) {
        for (const text of texts) {
          const shouldHave = other === actor;
          assert.equal(call.prompt.includes(text), shouldHave,
            `[${label}] 第 ${beat + 1} 拍 ${actor} prompt ${shouldHave ? '应含' : '不得含'} ${other} 的材料`);
          assert.equal(JSON.stringify(call.packet).includes(text), shouldHave,
            `[${label}] 第 ${beat + 1} 拍 ${actor} packet ${shouldHave ? '应含' : '不得含'} ${other} 的材料`);
        }
      }
    }
  }

  const discard = await stage.entry('discard', assertFullEnvelope(fullEnvelope('discard'), `${label} discard`));
  assert.deepEqual(discard, { ok: true, action: 'discard', formalStateWritten: false, discarded: true });

  assert.equal(probe.count, 4, `[${label}] propose/rehearse/respond/discard 各一次 execute，无自动重试`);
  assert.equal(stage.host.asks.length, 3, `[${label}] 仅资料选择、提案确认、演员确认三问`);
  assert.equal(stage.answers.length, 3, `[${label}] 三问全部由作者确认`);
  assert.equal(stage.bookRows(), 0, `[${label}] 不建书位`);
  assert.deepEqual(await snapshotState(stage), before, `[${label}] 全链零写盘`);
  assert.ok(reads.length >= 1, `[${label}] 应读过所选来源`);
  assert.equal(stage.resolveCalls.length >= 1, true, `[${label}] 两拍应确实进入过模型配置解析`);

  const firstMap = refMap(first.rows, []);
  const bothMap = refMap(first.rows, second.rows);
  return {
    shape, stage, proposed, first, second, asked, firstCalls, secondCalls, proposeUsed, rehearseUsed, respondUsed,
    firstNormalized: normalizeOutcome(first, firstMap),
    secondNormalized: normalizeOutcome(second, bothMap),
    firstRender: replaceRefs(stage.renderEntry(rehearseUsed, first), firstMap),
    secondRender: replaceRefs(stage.renderEntry(respondUsed, second), bothMap),
    proposeRender: stage.renderEntry(proposeUsed, proposed),
  };
}

test('052-I2 七类 life + 空 life 的旧/新/稀疏与混合形状同一提案：选资料→逐人提案→两拍→discard 逐段等价，无写盘', async t => {
  const flows = {};
  for (const shape of ['sparse', 'old', 'new', 'mixed']) flows[shape] = await runSevenChain(t, shape);
  const base = flows.sparse;

  assert.equal(base.proposed.peopleCount, 3);
  assert.deepEqual(base.proposed.basisCounts, { fixed: 3, proposal: 5, rumor: 1, unknown: 1 });
  assert.equal(base.first.dispatched, 3);
  assert.equal(base.second.dispatched, 6);
  assert.deepEqual(base.second.retainable, [rowOf(base.first, '甲').ref, rowOf(base.first, '乙').ref],
    '第二拍 retainable 应按选择顺序只留明选的第一拍 ref');
  assert.deepEqual(base.second.rows.map(row => row.actor), [...SEVEN_CAST]);
  assert.equal(base.second.rows.find(row => row.actor === '甲').text, SECOND_REPLIES.甲.text);
  assert.equal(base.second.rows.find(row => row.actor === '乙').text, SECOND_REPLIES.乙.text);
  assert.deepEqual(base.second.rows.find(row => row.actor === '丙'), { actor: '丙', state: 'silent' });

  for (const shape of ['old', 'new', 'mixed']) {
    const flow = flows[shape];
    assert.deepEqual(flow.proposed, base.proposed,
      `[${shape}] propose 回执（含 briefId/source.revision/basisCounts/cast）应与稀疏逐字段一致`);
    assert.deepEqual(flow.asked, base.asked,
      `[${shape}] 资料选择/逐人提案/演员确认的题面与 detail 应与稀疏逐字一致`);
    assert.equal(flow.proposeRender, base.proposeRender, `[${shape}] propose 作者可见 render 应逐字一致`);
    assert.deepEqual(flow.firstNormalized, base.firstNormalized,
      `[${shape}] 第一拍回执（rows/retainable/dispatch）应与稀疏一致`);
    assert.deepEqual(flow.secondNormalized, base.secondNormalized,
      `[${shape}] 第二拍回执（rows/retainable/dispatch）应与稀疏一致`);
    assert.equal(flow.firstRender, base.firstRender, `[${shape}] rehearse 作者可见 render 应逐字一致`);
    assert.equal(flow.secondRender, base.secondRender, `[${shape}] respond 作者可见 render 应逐字一致`);
    for (let index = 0; index < SEVEN_CAST.length; index += 1) {
      const actor = SEVEN_CAST[index];
      for (const beat of ['firstCalls', 'secondCalls']) {
        assert.deepEqual(flow[beat][index].packet, base[beat][index].packet,
          `[${shape}] ${beat === 'firstCalls' ? '第一' : '第二'}拍 ${actor} 收到的个人材料 packet 应逐字段一致`);
        assert.equal(flow[beat][index].prompt, base[beat][index].prompt,
          `[${shape}] ${beat === 'firstCalls' ? '第一' : '第二'}拍 ${actor} 完整 prompt 应逐字一致`);
      }
    }
  }
});
