/**
 * R1-2 作者确认可辨内容单测：读权限 detail 与提案逐条 detail。
 * 只导入编译产物 ../dist/domain/entry-scene*.js；合成材料全部自造，不读作品文件、不调模型。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  entryBasisCounts,
  entryQuoteProblem,
  entryReservedConflict,
  validateEntryBrief,
} from '../dist/domain/entry-scene.js';
import {
  ENTRY_CONFIRM_DETAIL_MAX,
  entryProposalDetailFits,
  renderEntryProposalDetail,
  renderEntryReadPermissionDetail,
} from '../dist/domain/entry-scene-confirm.js';

const AT = '腊月初三申时';
const PLACE = '青石埠渡口茶棚';
const PROTAGONIST = '沈砚';
const OWNER = '作者·林';
const CUTOFF = '腊月初三申时之前';
const MD_PATH = '资料/渡口旧事.md';
const REV = 'sha256:' + 'a'.repeat(64);
const LOCKED = ['沈砚是主角', '不得改动换秤的日期'];
const RESERVED = ['换秤人的身份留到下一章'];
const OUTSIDE = 'SOURCE_ONLY_LINE_未入brief_7f3a';
const OUTSIDE_2 = 'OUTSIDE_BRIEF_SECRET_9';

const MARKDOWN_SOURCE = Object.freeze({
  kind: 'markdown', path: MD_PATH, revision: REV, owner: OWNER, cutoff: CUTOFF,
});
const ORAL_SOURCE = Object.freeze({
  kind: 'oral', revision: 'sha256:' + 'b'.repeat(64), owner: OWNER, cutoff: CUTOFF,
});

function expectOk(raw) {
  const result = validateEntryBrief(raw);
  assert.equal(result.ok, true, result.ok ? '' : `意外失败：${result.code} / ${result.message}`);
  return result.value;
}

/** 覆盖七类 life、四种 basis、两种 debtKind、四种 role、三种 status 与 saying 全属性的合成 brief。 */
function richRaw() {
  return {
    at: AT,
    place: PLACE,
    protagonist: PROTAGONIST,
    locked: [...LOCKED],
    reserved: [...RESERVED],
    people: [
      {
        name: '沈砚',
        life: [
          { kind: 'history', text: '在码头做过三年账房', basis: 'fixed', quote: '沈砚在码头做过三年账房。' },
          { kind: 'history', text: '记得柜上还压着旧当票', basis: 'proposal' },
          { kind: 'feeling', text: '近来一听秤砣响就心慌', basis: 'proposal' },
          { kind: 'plan', text: '打算把旧账本送去茶棚', basis: 'fixed', quote: '他想把旧账本送到茶棚' },
          { kind: 'doing', text: '手边摊着一本旧账', basis: 'fixed', quote: '正坐在茶棚角落里翻旧账本' },
          { kind: 'doing', text: '还在犹豫要不要起身', basis: 'unknown' },
          {
            kind: 'saying', text: '听人说新秤称得偏轻', basis: 'rumor', heard: 'whole',
            origin: 'in-world', sourceKnown: false, meaningKnown: false, belief: 'unknown',
          },
          {
            kind: 'saying', text: '“灯下有约”的半句旧话', basis: 'rumor', heard: 'half',
            origin: 'in-world', sourceKnown: false, meaningKnown: false, belief: 'doubts',
          },
          {
            kind: 'saying', text: '前朝相公在此系舟的掌故', basis: 'proposal', heard: 'whole',
            origin: 'real-world', sourceKnown: false, meaningKnown: false, belief: 'rejects',
          },
          {
            kind: 'obligation', text: '手头还欠着茶钱', basis: 'fixed', quote: '欠柳娘三日的茶钱',
            debtKind: 'debt', role: 'debtor', counterparty: '柳娘', status: 'open',
          },
          { kind: 'unknown', text: '不知道那张旧当票后来归了谁', basis: 'unknown' },
        ],
      },
      {
        name: '柳娘',
        life: [
          { kind: 'history', text: '守了这间茶棚十二年', basis: 'fixed', quote: '柳娘守着一间茶棚' },
          { kind: 'feeling', text: '今天心里发紧', basis: 'proposal' },
          { kind: 'doing', text: '正把炉火拨旺', basis: 'proposal' },
          {
            kind: 'saying', text: '听人讲，那杆秤来历不明', basis: 'rumor', heard: 'whole',
            origin: 'unknown', sourceKnown: false, meaningKnown: false, belief: 'unknown',
          },
          {
            kind: 'obligation', text: '阿禾还欠着她半吊钱', basis: 'proposal',
            debtKind: 'debt', role: 'creditor', counterparty: '阿禾', status: 'claimed',
          },
          {
            kind: 'obligation', text: '曾答应开春前不催沈砚的茶钱', basis: 'proposal',
            debtKind: 'promise', role: 'promisor', counterparty: '沈砚', status: 'claimed',
          },
          { kind: 'unknown', text: '不知道新砣是谁送来的', basis: 'unknown' },
        ],
      },
      {
        name: '阿禾',
        life: [
          { kind: 'history', text: '去年才来茶棚帮工', basis: 'proposal' },
          { kind: 'feeling', text: '说不清自己怕不怕那杆新秤', basis: 'unknown' },
          { kind: 'plan', text: '想攒钱给娘买块新布', basis: 'proposal' },
          { kind: 'doing', text: '正蹲在灶前添柴', basis: 'proposal' },
          {
            kind: 'saying', text: '听人念过一句老话', basis: 'fixed', quote: '秤平不欺人',
            heard: 'whole', origin: 'in-world', sourceKnown: true, meaningKnown: true, belief: 'believes',
          },
          {
            kind: 'saying', text: '赶车的说外乡客会来收旧秤', basis: 'rumor', heard: 'whole',
            origin: 'in-world', sourceKnown: true, meaningKnown: false, belief: 'unknown',
          },
          {
            kind: 'obligation', text: '柳娘答应过开春前不催茶钱', basis: 'proposal',
            debtKind: 'promise', role: 'promisee', counterparty: '柳娘', status: 'open',
          },
          {
            kind: 'obligation', text: '曾答应替柳娘看一夜炉子，已经做到', basis: 'proposal',
            debtKind: 'promise', role: 'promisor', counterparty: '柳娘', status: 'done',
          },
          { kind: 'unknown', text: '不知道新秤是谁送来的', basis: 'unknown' },
        ],
      },
    ],
  };
}

/** 合成来源原文：6 条被引用的句子 + 2 段未入 brief 的正文（不得出现在 detail）。 */
const QUOTE_LINES = [
  '沈砚在码头做过三年账房。',
  '他想把旧账本送到茶棚',
  '正坐在茶棚角落里翻旧账本',
  '欠柳娘三日的茶钱',
  '柳娘守着一间茶棚',
  '秤平不欺人',
];
const SOURCE_TEXT = [
  '# 渡口旧事',
  ...QUOTE_LINES,
  `${OUTSIDE}：这一段没有进入任何条目或引文。`,
  `另一段未采用正文 ${OUTSIDE_2}：不得出现在 detail。`,
].join('\n');

function lifeItems(view) {
  return view.people.flatMap(person => [
    ...person.life.history,
    ...person.life.feelings,
    ...person.life.plans,
    ...person.life.doing,
    ...person.life.sayings,
    ...person.life.obligations,
    ...person.life.unknowns,
  ]);
}

function readInput(extra = {}) {
  return {
    path: MD_PATH,
    owner: OWNER,
    cutoff: CUTOFF,
    at: AT,
    protagonist: PROTAGONIST,
    people: ['沈砚', '柳娘', '阿禾'],
    ...extra,
  };
}

/* -------------------------------------------------------------------------- */
/* 1. 读权限 detail：只含允许的元数据；尚未读取；读在同意之后                  */
/* -------------------------------------------------------------------------- */

test('renderEntryReadPermissionDetail：只用 path/owner/cutoff/at/protagonist/people；未读取、同意后才读、选读≠采用≠试演≠保存', () => {
  const detail = renderEntryReadPermissionDetail(readInput());
  assert.equal(typeof detail, 'string');
  for (const token of [MD_PATH, OWNER, CUTOFF, AT, PROTAGONIST, '沈砚', '柳娘', '阿禾']) {
    assert.ok(detail.includes(token), `读权限 detail 应含 ${token}`);
  }
  assert.match(detail, /尚未读取正文/);
  assert.match(detail, /同意后才会读取所选这一份文件并核对引文/);
  assert.match(detail, /只读范围/);
  assert.match(detail, /不搜索全库/);
  assert.match(detail, /不读其他文件/);
  assert.ok(detail.includes('选读 ≠ 采用提案 ≠ 演员试演 ≠ 保存'));
  assert.match(detail, /取消：不读取这份文件、不采用提案、不派发演员/);
  assert.match(detail, /Markdown/);
  assert.equal(detail.includes('已读取正文'), false, '不得写成已经读取');
  assert.equal(detail.includes('已经读取'), false, '不得写成已经读取');
  assert.equal(detail.includes('已完成读取'), false, '不得写成已经读取');
  // 只允许六个字段：place/locked/reserved 不在这问里。
  assert.equal(detail.includes(PLACE), false, '读权限一问不使用 place');
  assert.equal(detail.includes(LOCKED[0]), false, '读权限一问不使用 locked');
  assert.equal(detail.includes(RESERVED[0]), false, '读权限一问不使用 reserved');
  assert.equal(detail.includes('undefined'), false);

  // 即使调用方误把 revision/正文/引文对象字段塞进来，helper 也不读取、不输出。
  const dirty = renderEntryReadPermissionDetail(readInput({
    revision: REV, text: SOURCE_TEXT, quote: 'QUOTE_SECRET_9f3a', body: 'BODY_SECRET_9f3a',
  }));
  for (const leak of [REV, 'sha256:', OUTSIDE, OUTSIDE_2, 'QUOTE_SECRET_9f3a', 'BODY_SECRET_9f3a', '修订']) {
    assert.equal(dirty.includes(leak), false, `读权限 detail 不得含 ${leak}`);
  }
  // 固定输入 → 固定输出。
  assert.equal(detail, renderEntryReadPermissionDetail(readInput()));
});

/* -------------------------------------------------------------------------- */
/* 2. Markdown 提案 detail：逐人逐条、全文/引文/方向/属性、提醒与不 dump       */
/* -------------------------------------------------------------------------- */

test('renderEntryProposalDetail：逐人逐条展示全部 life 文本、basis、quote、obligation 方向、saying 属性与 unknown', () => {
  const view = expectOk(richRaw());
  assert.equal(entryReservedConflict(view), undefined);
  assert.equal(entryQuoteProblem(view, SOURCE_TEXT), undefined, '夹具引文应都能在合成原文里逐字找到');
  const counts = entryBasisCounts(view);
  assert.deepEqual(counts, { fixed: 6, proposal: 12, rumor: 4, unknown: 5 });

  const detail = renderEntryProposalDetail({
    brief: view,
    source: { ...MARKDOWN_SOURCE, text: SOURCE_TEXT, quote: 'SOURCE_QUOTE_SECRET' },
    counts,
  });
  assert.equal(typeof detail, 'string');
  assert.equal(entryProposalDetailFits(detail), true);

  // 旧断言兼容的 common token。
  for (const token of [MD_PATH, REV, OWNER, CUTOFF, AT, PLACE, PROTAGONIST, ...LOCKED, ...RESERVED,
    '沈砚', '柳娘', '阿禾', '本场人物（3 位）', '修订：' + REV, '只读', 'Markdown']) {
    assert.ok(detail.includes(token), `提案 detail 应含 ${token}`);
  }
  const countsLine = '材料区分：已定 6 / 主笔提议 12 / 传闻 4 / 未知 5';
  assert.ok(detail.includes(countsLine), '材料区分计数应按四类原样给出');
  for (const re of [/已定 \d+/u, /主笔提议 \d+/u, /传闻 \d+/u, /未知 \d+/u]) {
    assert.match(detail, re, '兼容旧的计数正则');
  }
  assert.equal(detail.includes('undefined'), false);

  // 逐人：三人都有独立段落；七类桶每人都各出现一次（即使该桶为空也列出）。
  for (const [index, name] of ['沈砚', '柳娘', '阿禾'].entries()) {
    assert.ok(detail.includes(`第 ${index + 1} 位人物：${name}`), `应有第 ${index + 1} 位人物 ${name} 的逐条段落`);
  }
  assert.ok(detail.includes('第 1 位人物：沈砚（本场主角）'));
  for (const heading of [
    '【history｜本人经历（history）】',
    '【feelings｜先前心情（feeling）】',
    '【plans｜先前打算（plan）】',
    '【doing｜入场时手头正在做的事（doing）】',
    '【sayings｜听过的说法或典故（saying）】',
    '【obligations｜欠付或承诺（obligation）】',
    '【unknowns｜未决问题或疑惑（unknown）】',
  ]) {
    assert.equal(detail.split(heading).length - 1, view.people.length, `${heading} 应逐人各列一次`);
  }

  // 每一条 life 的 text 都要原样出现；basis 中文+英文都要出现。
  const items = lifeItems(view);
  assert.equal(items.length, 27);
  for (const item of items) {
    assert.ok(detail.includes(item.text), `提案 detail 缺少条目文本：${item.text}`);
  }
  for (const label of ['已定（fixed）', '主笔提议（proposal）', '传闻（rumor）', '未知（unknown）']) {
    assert.ok(detail.includes(label), `basis 中英标签缺失：${label}`);
  }

  // 每条 quote 原文 + 逐字核对提醒；提醒次数应等于带 quote 的条目数（6）。
  const quotes = items.filter(item => item.quote !== undefined).map(item => item.quote);
  assert.equal(quotes.length, 6);
  for (const quote of quotes) assert.ok(detail.includes(quote), `提案 detail 缺少 quote：${quote}`);
  const quoteNote = '引文已在所选 Markdown 逐字找到（只证明引字在原文出现，不证明据此概括/关系/结论成立）。';
  assert.equal(detail.split(quoteNote).length - 1, quotes.length, '每条 quote 都应紧跟核对提醒，不多不少');

  // obligation：debtKind / role（中英）/ counterparty / status 全部明列。
  for (const token of [
    'debtKind=debt（欠付）', 'debtKind=promise（承诺）',
    'role=debtor（欠款人 debtor）', 'role=creditor（债权人 creditor）',
    'role=promisor（承诺人 promisor）', 'role=promisee（受诺人 promisee）',
    'counterparty=柳娘', 'counterparty=阿禾', 'counterparty=沈砚',
    'status=open（未结）', 'status=done（已了结）', 'status=claimed（已提出）',
    '债权人 creditor', '方向字段已定，不得说反或换人',
  ]) {
    assert.ok(detail.includes(token), `obligation 方向/状态缺失：${token}`);
  }

  // saying：heard / origin / sourceKnown / meaningKnown / belief 逐个明列。
  for (const token of [
    'heard=whole（整句听见）', 'heard=half（只听见半句）',
    'origin=in-world（本世界说法）', 'origin=real-world（书外掌故，不是本世界已发生的历史）',
    'origin=unknown（出处不明）',
    'sourceKnown=true（知道出处）', 'sourceKnown=false（不知道出处）',
    'meaningKnown=true（懂得含义）', 'meaningKnown=false（不懂含义）',
    'belief=believes（相信）', 'belief=doubts（存疑）', 'belief=rejects（不信）',
    'belief=unknown（信否不明）',
  ]) {
    assert.ok(detail.includes(token), `saying 属性缺失：${token}`);
  }

  // unknown 文本原样列出，并说明不是答案。
  for (const unknown of ['不知道那张旧当票后来归了谁', '不知道新砣是谁送来的', '不知道新秤是谁送来的']) {
    assert.ok(detail.includes(unknown), `unknown 文本缺失：${unknown}`);
  }
  assert.ok(detail.includes('这是未决问题或疑惑，不是答案'));

  // 明确提醒：引文存在≠推断成立；发现不符取消重提；取消不采用不派发。
  for (const token of ['引文存在≠推断成立', '让主笔改正后重提', '取消不采用、不派发演员',
    '不证明据此概括、关系方向或结论成立']) {
    assert.ok(detail.includes(token), `提醒缺失：${token}`);
  }

  // 不得 dump 整份 Markdown 原文或 brief 之外内容。
  for (const leak of [OUTSIDE, OUTSIDE_2, 'SOURCE_QUOTE_SECRET', '# 渡口旧事']) {
    assert.equal(detail.includes(leak), false, `提案 detail 不得含来源原文/未入 brief 内容：${leak}`);
  }
  assert.equal(detail.includes('SOURCE_TEXT'), false);
});

/* -------------------------------------------------------------------------- */
/* 3. R1-2 的两个实测反例：Q1/Q2 同引文相反方向；Q3/Q4 口头 开店/收店         */
/* -------------------------------------------------------------------------- */

function debtQuestionRaw(text, role) {
  return {
    at: AT,
    place: PLACE,
    protagonist: '赵四',
    locked: [],
    reserved: [],
    people: [
      {
        name: '赵四',
        life: [{
          kind: 'obligation', text, basis: 'fixed', quote: '赵四欠钱六五两。',
          debtKind: 'debt', role, counterparty: '钱六', status: 'open',
        }],
      },
      { name: '钱六', life: [] },
    ],
  };
}

test('Q1/Q2（同引文、文本与债权方向相反）：两份 detail 必须不同，且各自能一眼看见 text 与 role', () => {
  const q1 = expectOk(debtQuestionRaw('赵四欠钱六五两。', 'debtor'));
  const q2 = expectOk(debtQuestionRaw('钱六欠赵四五两。', 'creditor'));
  assert.equal(entryQuoteProblem(q1, '赵四欠钱六五两。'), undefined);
  assert.equal(entryQuoteProblem(q2, '赵四欠钱六五两。'), undefined, '两份引文逐字相同');

  const source = { kind: 'markdown', path: '手记.md', revision: REV, owner: OWNER, cutoff: CUTOFF };
  const d1 = renderEntryProposalDetail({ brief: q1, source, counts: entryBasisCounts(q1) });
  const d2 = renderEntryProposalDetail({ brief: q2, source, counts: entryBasisCounts(q2) });

  assert.notEqual(d1, d2, 'Q1/Q2 detail 不得逐字相同');
  // 引文相同——两份都有同一句，且都带“引文存在≠推断成立”的提醒。
  assert.ok(d1.includes('赵四欠钱六五两。'));
  assert.ok(d2.includes('赵四欠钱六五两。'));
  assert.ok(d1.includes('引文已在所选 Markdown 逐字找到'));
  assert.ok(d2.includes('引文已在所选 Markdown 逐字找到'));
  // 文本不同：各自只含自己的那条；
  assert.ok(d1.includes('文本：赵四欠钱六五两。'));
  assert.ok(d2.includes('文本：钱六欠赵四五两。'));
  assert.equal(d1.includes('文本：钱六欠赵四五两。'), false, 'Q1 detail 不得出现 Q2 的文本');
  assert.equal(d2.includes('文本：赵四欠钱六五两。'), false, 'Q2 detail 不得出现 Q1 的文本');
  // 方向不同：Q1 欠款人、Q2 债权人，各自显式可见且互不混淆。
  assert.ok(d1.includes('role=debtor（欠款人 debtor）'));
  assert.ok(d1.includes('counterparty=钱六'));
  assert.equal(d1.includes('债权人 creditor'), false, 'Q1 detail 不应出现债权人标签');
  assert.ok(d2.includes('role=creditor（债权人 creditor）'));
  assert.ok(d2.includes('counterparty=钱六'));
  assert.equal(d2.includes('欠款人 debtor'), false, 'Q2 detail 不应出现欠款人标签');
  // 计数一致也一样能辨：两份计数行相同，差异来自逐条内容。
  assert.ok(d1.includes('材料区分：已定 1 / 主笔提议 0 / 传闻 0 / 未知 0'));
  assert.ok(d2.includes('材料区分：已定 1 / 主笔提议 0 / 传闻 0 / 未知 0'));
});

function oralPlanRaw(text) {
  return {
    at: AT,
    place: PLACE,
    protagonist: '甲',
    locked: [],
    reserved: [],
    people: [{ name: '甲', life: [{ kind: 'plan', text, basis: 'proposal' }] }],
  };
}

test('Q3/Q4（口头只换“准备开店/准备收店”）：detail 必须不同且可辨；口头三词与“仅确认这份提案”齐全', () => {
  const q3 = expectOk(oralPlanRaw('准备开店'));
  const q4 = expectOk(oralPlanRaw('准备收店'));
  const d3 = renderEntryProposalDetail({ brief: q3, source: ORAL_SOURCE, counts: entryBasisCounts(q3) });
  const d4 = renderEntryProposalDetail({ brief: q4, source: ORAL_SOURCE, counts: entryBasisCounts(q4) });

  assert.notEqual(d3, d4, 'Q3/Q4 detail 不得逐字相同');
  assert.ok(d3.includes('文本：准备开店'));
  assert.equal(d3.includes('准备收店'), false, 'Q3 detail 不得出现 Q4 的“准备收店”');
  assert.ok(d4.includes('文本：准备收店'));
  assert.equal(d4.includes('准备开店'), false, 'Q4 detail 不得出现 Q3 的“准备开店”');
  for (const detail of [d3, d4]) {
    for (const token of ['口头', '不是既有史实', '仅限本场',
      '这不是既有史实/未核实；作者确认的仅是这份提案']) {
      assert.ok(detail.includes(token), `口头提案 detail 缺少：${token}`);
    }
    assert.ok(detail.includes('材料区分：已定 0 / 主笔提议 1 / 传闻 0 / 未知 0'));
    assert.ok(detail.includes('basis：主笔提议（proposal）'));
    assert.equal(detail.includes('undefined'), false);
    assert.equal(detail.includes('引文已在所选 Markdown 逐字找到'), false, '口头提案没有所选 Markdown，不得声称逐字找到');
    assert.equal(detail.includes('修订：'), false, '口头提案没有文件修订');
  }
  assert.ok(d3.includes('【plans｜先前打算（plan）】共 1 条'));
  assert.ok(d3.includes('不附整份来源原文'));
});

test('口头提案带 quote 时如实写“未在 Markdown 原文核对”，不得冒充已在所选 Markdown 找到', () => {
  const raw = {
    at: AT,
    place: PLACE,
    protagonist: '甲',
    locked: [],
    reserved: [],
    people: [{
      name: '甲',
      life: [{ kind: 'history', text: '听他提过一句旧话', basis: 'proposal', quote: '口头引文X' }],
    }],
  };
  const view = expectOk(raw);
  const detail = renderEntryProposalDetail({ brief: view, source: ORAL_SOURCE, counts: entryBasisCounts(view) });
  assert.ok(detail.includes('引文：「口头引文X」'));
  assert.ok(detail.includes('口头提案的引文没有所选 Markdown 原文可核，只是主笔转述'));
  assert.equal(detail.includes('引文已在所选 Markdown 逐字找到'), false);
  assert.ok(detail.includes('引文存在≠推断成立'));
});

/* -------------------------------------------------------------------------- */
/* 4. 口头/ Markdown 共用同一逐条内容；来源来路不同                           */
/* -------------------------------------------------------------------------- */

test('口头提案也用同一份逐人逐条 detail：全部 life 文本仍在；无 path/revision；有“口头/不是既有史实/仅限本场”', () => {
  const view = expectOk(richRaw());
  const detail = renderEntryProposalDetail({
    brief: view,
    source: { ...ORAL_SOURCE, text: SOURCE_TEXT, path: '不应该被读取的路径.md' },
    counts: entryBasisCounts(view),
  });
  for (const item of lifeItems(view)) {
    assert.ok(detail.includes(item.text), `口头提案 detail 缺少条目文本：${item.text}`);
  }
  for (const token of ['口头', '不是既有史实', '仅限本场',
    '这不是既有史实/未核实；作者确认的仅是这份提案', '材料区分：已定 6 / 主笔提议 12 / 传闻 4 / 未知 5']) {
    assert.ok(detail.includes(token), `口头提案 detail 缺少：${token}`);
  }
  assert.ok(detail.includes('role=creditor（债权人 creditor）'));
  assert.ok(detail.includes('heard=half（只听见半句）'));
  assert.ok(detail.includes('不知道那张旧当票后来归了谁'));
  // 口头来源不展示 revision / path（即使调用方对象里有多余字段）。
  for (const leak of [REV, ORAL_SOURCE.revision, '不应该被读取的路径.md', '修订：', '所选 Markdown 逐字找到',
    OUTSIDE, OUTSIDE_2]) {
    assert.equal(detail.includes(leak), false, `口头提案 detail 不得含 ${leak}`);
  }
  // quote 仍逐条列出（若有），但注明口头提案没有 Markdown 原文可核。
  assert.ok(detail.includes('口头提案的引文没有所选 Markdown 原文可核，只是主笔转述'));
  assert.ok(detail.includes('引文：「沈砚在码头做过三年账房。」'));
});

test('Markdown detail 显示 path/revision 且逐条 quote 注明“已在所选 Markdown 逐字找到”；与读权限 detail 分工清楚', () => {
  const view = expectOk(richRaw());
  const proposal = renderEntryProposalDetail({
    brief: view, source: MARKDOWN_SOURCE, counts: entryBasisCounts(view),
  });
  assert.ok(proposal.includes(`来源（工作区相对路径）：${MD_PATH}`));
  assert.ok(proposal.includes(`修订：${REV}`));
  assert.ok(proposal.includes('所选 Markdown 开场资料（只读这一份；不搜索全库，不读其他文件）'));

  // 读权限 detail 只有元数据：不含任一 life 文本、任一 quote、revision。
  const read = renderEntryReadPermissionDetail(readInput());
  for (const item of lifeItems(view)) {
    assert.equal(read.includes(item.text), false, `读权限 detail 不得含正文条目：${item.text}`);
  }
  for (const quote of QUOTE_LINES) {
    assert.equal(read.includes(quote), false, `读权限 detail 不得含引文：${quote}`);
  }
  assert.equal(read.includes(REV), false);
  // 提案 detail 才包含它们。
  assert.ok(proposal.includes('在码头做过三年账房'));
  assert.ok(proposal.includes('沈砚在码头做过三年账房。'));
  assert.notEqual(read, proposal);
});

/* -------------------------------------------------------------------------- */
/* 5. 上限：80000；helper 不截断，由调用方判 invalid                            */
/* -------------------------------------------------------------------------- */

test('ENTRY_CONFIRM_DETAIL_MAX=80000；entryProposalDetailFits 含等号边界；超限 detail 不截断', () => {
  assert.equal(ENTRY_CONFIRM_DETAIL_MAX, 80000);
  assert.equal(entryProposalDetailFits('x'.repeat(ENTRY_CONFIRM_DETAIL_MAX)), true);
  assert.equal(entryProposalDetailFits('x'.repeat(ENTRY_CONFIRM_DETAIL_MAX + 1)), false);
  assert.equal(entryProposalDetailFits(''), true);

  const LONG_COUNT = 30;
  const longItems = Array.from({ length: LONG_COUNT }, (_, index) => {
    const marker = index === 0 ? '首条终点·A'
      : index === LONG_COUNT - 1 ? '末条终点·Z' : `中段${index + 1}`;
    return {
      kind: 'history',
      text: `长文第${index + 1}条：${'字'.repeat(2900)}。【${marker}】`,
      basis: 'proposal',
    };
  });
  const raw = {
    at: AT,
    place: PLACE,
    protagonist: '甲',
    locked: [],
    reserved: [],
    people: [{ name: '甲', life: longItems }],
  };
  const view = expectOk(raw);
  const detail = renderEntryProposalDetail({
    brief: view, source: MARKDOWN_SOURCE, counts: entryBasisCounts(view),
  });
  assert.ok(detail.length > ENTRY_CONFIRM_DETAIL_MAX, `超限夹具应 > 80000，实际 ${detail.length}`);
  assert.equal(entryProposalDetailFits(detail), false, '超限 detail 应判 false，由 lead 在发问前判 invalid');
  // helper 本身不截断：首尾条目都在，长度如实给出。
  assert.ok(detail.includes('【首条终点·A】'));
  assert.ok(detail.includes('【末条终点·Z】'), '超限时 helper 仍返回全文，不悄悄截断');
  assert.equal(detail.includes('…（已截断'), false);
});
