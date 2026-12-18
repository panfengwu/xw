/**
 * 并行 13｜K 本人所知。
 *
 * 只从 ../dist/domain/return-knowledge.js 导入真实 traceReturnKnowledge，从
 * ../dist/domain/project.js 导入真实 parseProjectIndex；所有夹具都是本文件自造的
 * 合成项目，先 JSON round-trip 再走真实解析，不读编号示例附件、不检查源码文本。
 *
 * 覆盖：反序数组、同章接续、同一持有人其它号、忘记与存疑、截止后变化、缺前驱、
 * 分叉、自环、孤环、多起点、跨号/跨支借前驱、跨章倒退、身份变更、重复 recordId、
 * 32/33 上限、错支、无范围 scope、非本人 scope、请求格式/访问器/符号键/隐藏键/
 * 显式 undefined/数组洞附键/数组 index、Unicode 与标签边界、冻结与不改输入。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseProjectIndex, revisionId } from '../dist/domain/project.js';
import { traceReturnKnowledge } from '../dist/domain/return-knowledge.js';

/** 合成章修订号：由章 id 稳定生成合法的 sha256:<64 位小写 hex>。 */
const revisionFor = id => {
  let hex = '';
  for (let index = 0; index < id.length; index += 1) hex += id.charCodeAt(index).toString(16).padStart(2, '0');
  return revisionId(hex.padEnd(64, '0').slice(0, 64));
};

const h = (id, order, branchId = 'M') => ({ id, order, branchId });
const hs = count => Array.from({ length: count }, (_, index) => h(`H${index + 1}`, index + 1));

/** 一条合成人物所知原始行；替换任何字段都通过 options 覆盖，revision 可传错号。 */
function krec(recordId, chapterId, options = {}) {
  const {
    knowledgeId = 'K-13',
    branchId = 'M',
    holder = 'P01',
    acquisition = 'told',
    belief = 'believes',
    memory = 'remembers',
    previousRecordId,
    revision = revisionFor(chapterId),
    content = `content-${recordId}`,
    quote = `quote-${chapterId}`,
  } = options;
  const record = {
    recordId,
    kind: 'knowledge',
    knowledgeId,
    holder,
    content,
    acquisition,
    belief,
    memory,
    perceivedText: `perceived-${recordId}`,
    source: `source-${recordId}`,
    topics: [`topic-${recordId}`],
    basis: { chapterId, revisionId: revision, quote },
  };
  // branchId: null 表示省略旧行 branchId（显式不写该字段）。
  if (branchId !== null) record.branchId = branchId;
  if (previousRecordId !== undefined) record.previousRecordId = previousRecordId;
  return record;
}

/** 合成原始索引 → JSON round-trip → 真实 parseProjectIndex。 */
function makeBook({ chapters, records = [], branches = ['M'], projectId = 'P13' }) {
  const branchIds = [...new Set([...branches, ...chapters.map(item => item.branchId ?? 'M')])];
  const raw = {
    version: 4,
    projectId,
    title: 'S13',
    branches: branchIds.map((id, index) => ({ id, title: id, dir: `book/${index}` })),
    chapters: chapters.map(item => {
      const branchId = item.branchId ?? 'M';
      return {
        id: item.id,
        branchId,
        order: item.order,
        title: item.id,
        file: `book/${branchIds.indexOf(branchId)}/${item.id}.md`,
        revisionId: item.revisionId ?? revisionFor(item.id),
        origin: 'existing',
        adoptedAt: '2026-01-01T00:00:00Z',
      };
    }),
    storyRecords: [],
    knowledgeRecords: records,
    relationshipRecords: [],
    storyState: [],
  };
  const roundTripped = JSON.parse(JSON.stringify(raw));
  const parsed = parseProjectIndex(roundTripped);
  assert.equal(parsed.ok, true, `合成索引必须通过真实 parseProjectIndex：${parsed.ok ? '' : parsed.errors.join('；')}`);
  return { raw: roundTripped, index: parsed.index };
}

/** 只含一个知识事件、便于构造标签/格式夹具的合成书。 */
function labelBook({ actor = 'P01', knowledgeId = 'K-13', branchId = 'M' } = {}) {
  const chapterId = 'H1';
  return makeBook({
    branches: [branchId],
    chapters: [h(chapterId, 1, branchId)],
    records: [krec('k0', chapterId, { branchId, knowledgeId, holder: actor, belief: 'doubts', memory: 'forgot' })],
  });
}

/** 精确五键请求；参数默认值只用于方便书写，各测试仍显式传 throughOrder。 */
function ask(index, overrides = {}) {
  return traceReturnKnowledge({
    index,
    branchId: 'M',
    throughOrder: 2,
    actor: 'P01',
    knowledgeId: 'K-13',
    ...overrides,
  });
}

function assertFailure(result, code) {
  assert.deepEqual(result, { ok: false, code });
  assert.deepEqual(Object.keys(result).sort(), ['code', 'ok']);
}

function recordAt(records, recordId) {
  const position = records.findIndex(record => record.recordId === recordId);
  assert.notEqual(position, -1, `夹具缺少记录 ${recordId}`);
  return position;
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Reflect.ownKeys(value)) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (descriptor !== undefined && 'value' in descriptor) deepFreeze(descriptor.value);
    }
  }
  return value;
}

test('K01 反序数组与截止：acquisition 取链首，belief/memory 取链末，截止后变化不计，不泄露正文', () => {
  const records = [
    krec('k1', 'H4', { belief: 'doubts', memory: 'forgot', previousRecordId: 'k0' }),
    krec('k0', 'H2', { belief: 'believes', memory: 'remembers' }),
  ];
  const book = makeBook({ chapters: hs(4), records });
  assert.equal(recordAt(records, 'k0'), 1);
  assert.equal(recordAt(records, 'k1'), 0);

  // 截止到 H3：H4 的忘记与存疑先排除，只剩 H2 的起点。
  assert.deepEqual(ask(book.index, { throughOrder: 3 }), {
    ok: true,
    chain: [1],
    acquisition: 'told',
    belief: 'believes',
    memory: 'remembers',
  });
  // 截止到 H4：数组里先出现的是末项 k1，链仍是 k0→k1。
  const full = ask(book.index, { throughOrder: 4 });
  assert.deepEqual(full, {
    ok: true,
    chain: [1, 0],
    acquisition: 'told',
    belief: 'doubts',
    memory: 'forgot',
  });
  assert.deepEqual(Object.keys(full).sort(), ['acquisition', 'belief', 'chain', 'memory', 'ok']);
  const text = JSON.stringify(full);
  for (const secret of ['content-', 'perceived-', 'source-', 'topic-', 'quote-', 'holder', 'recordId']) {
    assert.equal(text.includes(secret), false, `结果不得包含 ${secret}`);
  }
});

test('K02 链序不由数组位置或末项决定：同一组记录换数组顺序仍按 previousRecordId 成链', () => {
  const rows = {
    k0: krec('k0', 'H1', { acquisition: 'witnessed', belief: 'believes', memory: 'remembers' }),
    k1: krec('k1', 'H2', { acquisition: 'witnessed', belief: 'doubts', memory: 'uncertain', previousRecordId: 'k0' }),
    k2: krec('k2', 'H3', { acquisition: 'witnessed', belief: 'rejects', memory: 'forgot', previousRecordId: 'k1' }),
  };

  const a = makeBook({ chapters: hs(3), records: [rows.k2, rows.k0, rows.k1] });
  // k2=0, k0=1, k1=2 ⇒ 链 k0→k1→k2 = [1,2,0]。
  assert.deepEqual(ask(a.index, { throughOrder: 3 }), {
    ok: true,
    chain: [1, 2, 0],
    acquisition: 'witnessed',
    belief: 'rejects',
    memory: 'forgot',
  });

  const b = makeBook({ chapters: hs(3), records: [rows.k1, rows.k2, rows.k0] });
  // k1=0, k2=1, k0=2 ⇒ 链 k0→k1→k2 = [2,0,1]。
  assert.deepEqual(ask(b.index, { throughOrder: 3 }), {
    ok: true,
    chain: [2, 0, 1],
    acquisition: 'witnessed',
    belief: 'rejects',
    memory: 'forgot',
  });
});

test('K03 同章多次更新允许：按链排序，不按章序严格递增或行号', () => {
  const records = [
    krec('k3', 'H3', { belief: 'rejects', memory: 'unknown', previousRecordId: 'k2' }),
    krec('k2', 'H2', { belief: 'doubts', memory: 'forgot', previousRecordId: 'k1' }),
    krec('k0', 'H1', { belief: 'believes', memory: 'remembers' }),
    krec('k1', 'H2', { belief: 'doubts', memory: 'remembers', previousRecordId: 'k0' }),
  ];
  const book = makeBook({ chapters: hs(3), records });

  // 截止 H2：H1 k0 → H2 k1 → H2 k2（同章接续）；H3 k3 被排除。
  assert.deepEqual(ask(book.index, { throughOrder: 2 }), {
    ok: true,
    chain: [2, 3, 1],
    acquisition: 'told',
    belief: 'doubts',
    memory: 'forgot',
  });
  // 截止 H3：同章两条都允许，末项是链上 k3（数组下标 0），不是数组末项 k1。
  assert.deepEqual(ask(book.index, { throughOrder: 3 }), {
    ok: true,
    chain: [2, 3, 1, 0],
    acquisition: 'told',
    belief: 'rejects',
    memory: 'unknown',
  });
});

test('K04 同一持有人其它号、无 branchId 旧行、他支同号行都不拼入链', () => {
  const records = [
    // 同一 holder、同一支线的另一个号，自带坏链与坏修订：与本请求无关，不得影响。
    krec('other-broken', 'H2', { knowledgeId: 'K-99', previousRecordId: 'ghost', revision: revisionFor('H9') }),
    // 没有 branchId 的旧行即使同号也不补入。
    krec('legacy-target', 'H2', { knowledgeId: 'K-13', branchId: null, previousRecordId: 'ghost' }),
    // 另一支线同号行不拼入。
    krec('b-target', 'B2', { knowledgeId: 'K-13', branchId: 'B', previousRecordId: 'ghost' }),
    krec('k1', 'H2', { belief: 'doubts', memory: 'uncertain', previousRecordId: 'k0' }),
    krec('k0', 'H1', { belief: 'believes', memory: 'remembers' }),
    krec('other-ok', 'H1', { knowledgeId: 'K-99' }),
  ];
  const book = makeBook({
    chapters: [h('H1', 1, 'M'), h('H2', 2, 'M'), h('B2', 2, 'B')],
    branches: ['M', 'B'],
    records,
  });
  assert.deepEqual(ask(book.index, { branchId: 'M', throughOrder: 2 }), {
    ok: true,
    chain: [4, 3],
    acquisition: 'told',
    belief: 'doubts',
    memory: 'uncertain',
  });
});

test('K05 只认 knowledgeId 业务号，不认 recordId 替代', () => {
  const records = [
    // 该行的 recordId 恰是请求号，但业务号是 K-77。
    krec('K-13', 'H1', { knowledgeId: 'K-77', belief: 'doubts', memory: 'forgot' }),
    // 该行的 recordId 不是请求号，但业务号是 K-13。
    krec('record-x', 'H2', { knowledgeId: 'K-13', belief: 'rejects', memory: 'uncertain' }),
  ];
  const book = makeBook({ chapters: hs(2), records });
  assert.deepEqual(ask(book.index, { knowledgeId: 'K-13', throughOrder: 2 }), {
    ok: true,
    chain: [1],
    acquisition: 'told',
    belief: 'rejects',
    memory: 'uncertain',
  });
  assert.deepEqual(ask(book.index, { knowledgeId: 'K-77', throughOrder: 2 }), {
    ok: true,
    chain: [0],
    acquisition: 'told',
    belief: 'doubts',
    memory: 'forgot',
  });
  assertFailure(ask(book.index, { knowledgeId: 'record-x', throughOrder: 2 }), 'scope');
});

test('K06 忘记与存疑取末项：unknown 不回退到更早的相信/记得', () => {
  const records = [
    krec('k0', 'H1', { belief: 'believes', memory: 'remembers' }),
    krec('k1', 'H2', { belief: 'doubts', memory: 'forgot', previousRecordId: 'k0' }),
    krec('k2', 'H3', { belief: 'unknown', memory: 'unknown', previousRecordId: 'k1' }),
  ];
  const book = makeBook({ chapters: hs(3), records });
  assert.deepEqual(ask(book.index, { throughOrder: 2 }), {
    ok: true,
    chain: [0, 1],
    acquisition: 'told',
    belief: 'doubts',
    memory: 'forgot',
  });
  assert.deepEqual(ask(book.index, { throughOrder: 3 }), {
    ok: true,
    chain: [0, 1, 2],
    acquisition: 'told',
    belief: 'unknown',
    memory: 'unknown',
  });
});

test('K07 枚举沿用原类型：6 种获知、4 种相信、4 种记忆全部原样透传', () => {
  const acquisitions = ['witnessed', 'heard', 'told', 'guessed', 'misbelieved', 'unknown'];
  const beliefs = ['believes', 'doubts', 'rejects', 'unknown'];
  const memories = ['remembers', 'forgot', 'uncertain', 'unknown'];
  const records = [];
  const expected = [];
  const add = (knowledgeId, first, last, result) => {
    const startAt = records.length;
    records.push(krec(`${knowledgeId}-0`, 'H1', { ...first, knowledgeId }));
    const endAt = records.length;
    records.push(krec(`${knowledgeId}-1`, 'H2', { ...last, knowledgeId, previousRecordId: `${knowledgeId}-0` }));
    expected.push({ knowledgeId, result: { ok: true, chain: [startAt, endAt], ...result } });
  };
  for (const acquisition of acquisitions) {
    add(
      `A-${acquisition}`,
      { acquisition, belief: 'believes', memory: 'remembers' },
      { acquisition, belief: 'doubts', memory: 'forgot' },
      { acquisition, belief: 'doubts', memory: 'forgot' },
    );
  }
  for (const belief of beliefs) {
    add(
      `B-${belief}`,
      { acquisition: 'told', belief: 'believes', memory: 'remembers' },
      { acquisition: 'told', belief, memory: 'remembers' },
      { acquisition: 'told', belief, memory: 'remembers' },
    );
  }
  for (const memory of memories) {
    add(
      `M-${memory}`,
      { acquisition: 'told', belief: 'believes', memory: 'remembers' },
      { acquisition: 'told', belief: 'doubts', memory },
      { acquisition: 'told', belief: 'doubts', memory },
    );
  }
  const book = makeBook({ chapters: hs(2), records });
  assert.equal(expected.length, 14);
  for (const item of expected) {
    assert.deepEqual(ask(book.index, { knowledgeId: item.knowledgeId, throughOrder: 2 }), item.result, item.knowledgeId);
  }
});

test('K08 先排除截止后可定位事件：其错修订、换人、换获知方式与断链均不影响范围内结果', () => {
  const records = [
    // 截止到 H2 时 H4 行在范围外；错修订、换人、换获知、断链都先不看。
    krec('late', 'H4', {
      holder: 'P02',
      acquisition: 'heard',
      belief: 'rejects',
      memory: 'forgot',
      previousRecordId: 'ghost',
      revision: revisionFor('H9'),
    }),
    krec('k0', 'H1', { holder: 'P01', acquisition: 'told', belief: 'believes', memory: 'remembers' }),
    // H3 行也在截止后，同样先排除（即使其 previous 指向范围内的 k0）。
    krec('late2', 'H3', {
      holder: 'P02',
      acquisition: 'guessed',
      belief: 'doubts',
      memory: 'uncertain',
      previousRecordId: 'k0',
    }),
  ];
  const book = makeBook({ chapters: hs(4), records });
  assert.deepEqual(ask(book.index, { throughOrder: 2 }), {
    ok: true,
    chain: [1],
    acquisition: 'told',
    belief: 'believes',
    memory: 'remembers',
  });
});

test('K09 scope：缺支线、缺截止章、无候选、全部截至后或章序有缺口均只回 scope', () => {
  const book = makeBook({ chapters: hs(4), records: [krec('k0', 'H4')] });
  assertFailure(ask(book.index, { branchId: 'ZZ' }), 'scope');
  assertFailure(ask(book.index, { throughOrder: 5 }), 'scope');
  // 只有 H4 的候选，截止 H2 时先被排除，范围为空。
  assertFailure(ask(book.index, { throughOrder: 2 }), 'scope');
  assertFailure(ask(book.index, { knowledgeId: 'K-none' }), 'scope');
  assertFailure(ask(book.index, { throughOrder: 2, knowledgeId: 'K-none' }), 'scope');

  const empty = makeBook({ chapters: hs(2), records: [] });
  assertFailure(ask(empty.index, { throughOrder: 2 }), 'scope');

  // 支线有 H1 与 H3，但没有 order=2 的截止章：不是“取最近一章”。
  const gap = makeBook({ chapters: [h('H1', 1), h('H3', 3)], records: [krec('k0', 'H1')] });
  assertFailure(ask(gap.index, { throughOrder: 2 }), 'scope');
});

test('K10 不同支线独立：只取请求支线的行；他支同号坏链不拖累，本支无记录也不借他支', () => {
  const records = [
    krec('m0', 'M1', { branchId: 'M', belief: 'believes', memory: 'remembers' }),
    krec('m1', 'M2', { branchId: 'M', belief: 'doubts', memory: 'uncertain', previousRecordId: 'm0' }),
    krec('b0', 'B1', { branchId: 'B', belief: 'rejects', memory: 'forgot' }),
    krec('b1', 'B2', { branchId: 'B', belief: 'rejects', memory: 'forgot', previousRecordId: 'ghost', revision: revisionFor('B9') }),
  ];
  const book = makeBook({
    chapters: [
      h('M1', 1, 'M'), h('M2', 2, 'M'),
      h('B1', 1, 'B'), h('B2', 2, 'B'),
      h('C1', 1, 'C'), h('C2', 2, 'C'),
    ],
    branches: ['M', 'B', 'C'],
    records,
  });
  // B 支同号的坏链（缺前驱+错修订）不得影响 M 支结果。
  assert.deepEqual(ask(book.index, { branchId: 'M', throughOrder: 2 }), {
    ok: true,
    chain: [0, 1],
    acquisition: 'told',
    belief: 'doubts',
    memory: 'uncertain',
  });
  // 直接查 B 支的坏链才是 stale。
  assertFailure(ask(book.index, { branchId: 'B', throughOrder: 2 }), 'stale');
  // C 支存在且有截止章，但没有 K-13 行：scope，不能借 M 支的记录。
  assertFailure(ask(book.index, { branchId: 'C', throughOrder: 2 }), 'scope');
});

test('K11 缺前驱与借前驱：断链、跨号、跨支、借截止后被排除行均为 stale', () => {
  // 普通缺前驱：k1 的 previous 根本不存在。
  let book = makeBook({
    chapters: hs(2),
    records: [
      krec('k0', 'H1'),
      krec('k1', 'H2', { previousRecordId: 'ghost' }),
    ],
  });
  assertFailure(ask(book.index, { throughOrder: 2 }), 'stale');

  // 跨号借前驱：K-99 自己有完整链 o0→o1，K-13 的 k1 却把 previous 指向 o1。
  // 若错误地把不同业务号拼进来，三条会成一条看似完整的链；本实现只取 K-13 ⇒ stale。
  book = makeBook({
    chapters: hs(2),
    records: [
      krec('o0', 'H1', { knowledgeId: 'K-99' }),
      krec('o1', 'H2', { knowledgeId: 'K-99', previousRecordId: 'o0' }),
      krec('k1', 'H2', { previousRecordId: 'o1' }),
    ],
  });
  assertFailure(ask(book.index, { throughOrder: 2 }), 'stale');

  // 跨支借前驱：B 支有 K-13 的 b0，M 支的 m1 把 previous 指向 b0。
  // 若错误地跨支拼链，b0(B1 序 1)→m1(M2 序 2) 会看似成立；本实现只在 M 支内找 ⇒ stale。
  book = makeBook({
    chapters: [h('M1', 1, 'M'), h('M2', 2, 'M'), h('B1', 1, 'B')],
    branches: ['M', 'B'],
    records: [
      krec('b0', 'B1', { branchId: 'B' }),
      krec('m1', 'M2', { branchId: 'M', previousRecordId: 'b0' }),
    ],
  });
  assertFailure(ask(book.index, { branchId: 'M', throughOrder: 2 }), 'stale');

  // 借截止后被排除的前驱：k0→late(H3)→k1(H2)，截止 H2 时 late 不在范围内。
  book = makeBook({
    chapters: hs(3),
    records: [
      krec('k0', 'H1'),
      krec('late', 'H3', { previousRecordId: 'k0' }),
      krec('k1', 'H2', { previousRecordId: 'late' }),
    ],
  });
  assertFailure(ask(book.index, { throughOrder: 2 }), 'stale');
});

test('K12 分叉与多起点：同一前驱接出两条后继、或两个无 previous 起点均为 stale', () => {
  let book = makeBook({
    chapters: hs(3),
    records: [
      krec('k0', 'H1'),
      krec('k1', 'H2', { previousRecordId: 'k0' }),
      krec('k2', 'H3', { previousRecordId: 'k0' }),
    ],
  });
  assertFailure(ask(book.index, { throughOrder: 3 }), 'stale');

  book = makeBook({
    chapters: hs(3),
    records: [
      krec('k0', 'H1'),
      krec('k1', 'H2'),
      krec('k2', 'H3', { previousRecordId: 'k1' }),
    ],
  });
  assertFailure(ask(book.index, { throughOrder: 3 }), 'stale');
});

test('K13 自环、孤环与未连通：previous 指回自身、纯环、起点链外另有环均为 stale', () => {
  let book = makeBook({ chapters: hs(2), records: [krec('k0', 'H1', { previousRecordId: 'k0' })] });
  assertFailure(ask(book.index, { throughOrder: 2 }), 'stale');

  // 两行纯环：没有无 previous 的起点。
  let records = [
    krec('a', 'H1', { previousRecordId: 'b' }),
    krec('b', 'H2', { previousRecordId: 'a' }),
  ];
  book = makeBook({ chapters: hs(2), records });
  assertFailure(ask(book.index, { throughOrder: 2 }), 'stale');

  // 起点 a→b 之外另有 c↔d 孤环：从唯一走过的起点走不到全部行。
  records = [
    krec('a', 'H1'),
    krec('b', 'H2', { previousRecordId: 'a' }),
    krec('c', 'H1', { previousRecordId: 'd' }),
    krec('d', 'H2', { previousRecordId: 'c' }),
  ];
  book = makeBook({ chapters: hs(2), records });
  assertFailure(ask(book.index, { throughOrder: 2 }), 'stale');
});

test('K14 跨章倒退：沿链章序下降为 stale（同章允许、数组反序但链序上升的成功见 K02/K03）', () => {
  const records = [
    krec('k0', 'H3'),
    krec('k1', 'H2', { previousRecordId: 'k0' }),
  ];
  const book = makeBook({ chapters: hs(3), records });
  assertFailure(ask(book.index, { throughOrder: 3 }), 'stale');
});

test('K15 身份变更：链内 holder 或 acquisition 变化为 stale，不按请求人先筛', () => {
  // 链上换了 holder：即使请求人匹配链首（P01）或链末（P02），都是身份不稳定 ⇒ stale。
  let book = makeBook({
    chapters: hs(2),
    records: [
      krec('k0', 'H1', { holder: 'P01', acquisition: 'told' }),
      krec('k1', 'H2', { holder: 'P02', acquisition: 'told', previousRecordId: 'k0' }),
    ],
  });
  assertFailure(ask(book.index, { throughOrder: 2, actor: 'P01' }), 'stale');
  assertFailure(ask(book.index, { throughOrder: 2, actor: 'P02' }), 'stale');

  // 链上换了 acquisition：holder 始终是 P01，仍为 stale。
  book = makeBook({
    chapters: hs(2),
    records: [
      krec('k0', 'H1', { holder: 'P01', acquisition: 'told' }),
      krec('k1', 'H2', { holder: 'P01', acquisition: 'heard', previousRecordId: 'k0' }),
    ],
  });
  assertFailure(ask(book.index, { throughOrder: 2, actor: 'P01' }), 'stale');

  // 链首 holder 是 P02、链末才是请求人 P01：若先按人筛会误得成功；必须先看整链 ⇒ stale。
  book = makeBook({
    chapters: hs(2),
    records: [
      krec('k0', 'H1', { holder: 'P02', acquisition: 'told' }),
      krec('k1', 'H2', { holder: 'P01', acquisition: 'told', previousRecordId: 'k0' }),
    ],
  });
  assertFailure(ask(book.index, { throughOrder: 2, actor: 'P01' }), 'stale');
});

test('K16 范围内 recordId 重复为 stale（旧解析器禁止重复，故在已通过真实解析的副本上做重复对抗）', () => {
  const records = [
    krec('a', 'H1'),
    krec('b', 'H2', { previousRecordId: 'a' }),
    krec('c', 'H3', { previousRecordId: 'b' }),
  ];
  const book = makeBook({ chapters: hs(3), records });
  // 先证明原夹具确实经过真实 parseProjectIndex 且记录数正确。
  assert.equal(book.index.knowledgeRecords.length, 3);
  assert.equal(book.index.knowledgeRecords[2].recordId, 'c');

  const mutated = JSON.parse(JSON.stringify(book.index));
  mutated.knowledgeRecords[2].recordId = 'a';
  assert.equal(mutated.knowledgeRecords.filter(record => record.recordId === 'a').length, 2);
  assertFailure(ask(mutated, { throughOrder: 3 }), 'stale');
});

test('K17 范围内依据陈旧：缺章、指错支、修订不符或链中任一行不符为 stale；指错支的截止后章不先排除', () => {
  // 依据章根本不存在：进入范围后缺章 ⇒ stale（不是 scope）。
  let book = makeBook({ chapters: hs(2), records: [krec('k0', 'H9')] });
  assertFailure(ask(book.index, { throughOrder: 2 }), 'stale');

  // 依据章属于另一支线：在范围内指错支 ⇒ stale。
  book = makeBook({
    chapters: [h('H1', 1, 'M'), h('B1', 1, 'B')],
    branches: ['M', 'B'],
    records: [krec('k0', 'B1', { branchId: 'M' })],
  });
  assertFailure(ask(book.index, { throughOrder: 1 }), 'stale');

  // 修订号格式合法但与章不符：stale。
  book = makeBook({ chapters: hs(2), records: [krec('k0', 'H1', { revision: revisionFor('wrong') })] });
  assertFailure(ask(book.index, { throughOrder: 2 }), 'stale');

  // 链中只有后一行修订不符：整条线 stale，不能只核起点。
  book = makeBook({
    chapters: hs(2),
    records: [
      krec('k0', 'H1'),
      krec('k1', 'H2', { previousRecordId: 'k0', revision: revisionFor('wrong') }),
    ],
  });
  assertFailure(ask(book.index, { throughOrder: 2 }), 'stale');

  // 指向另一支线的 H4 章（order 4 > throughOrder 2）：不“属于该支线”，不能先按截止后排除；
  // 进入范围后因指错支 ⇒ stale（若错误地先排除，会得到 scope）。
  book = makeBook({
    chapters: [h('H1', 1, 'M'), h('H2', 2, 'M'), h('B4', 4, 'B')],
    branches: ['M', 'B'],
    records: [krec('k0', 'B4', { branchId: 'M' })],
  });
  assertFailure(ask(book.index, { throughOrder: 2 }), 'stale');
});

test('K18 非本人 scope：唯一完整链、依据与身份稳定后，holder!==actor 才返回 scope', () => {
  const records = [
    krec('k0', 'H1', { holder: 'P02', belief: 'believes', memory: 'remembers' }),
    krec('k1', 'H2', { holder: 'P02', belief: 'doubts', memory: 'forgot', previousRecordId: 'k0' }),
  ];
  const book = makeBook({ chapters: hs(2), records });
  assertFailure(ask(book.index, { throughOrder: 2, actor: 'P01' }), 'scope');
  assert.deepEqual(ask(book.index, { throughOrder: 2, actor: 'P02' }), {
    ok: true,
    chain: [0, 1],
    acquisition: 'told',
    belief: 'doubts',
    memory: 'forgot',
  });
});

test('K19 上限 32：32 行完整链成功；33 行 limit 不截断；33 个候选中 1 个在截止后时仍按 32 行成功', () => {
  const chapters = hs(33);
  const records = [];
  for (let index = 0; index < 33; index += 1) {
    records.push(krec(`k${index}`, `H${index + 1}`, {
      previousRecordId: index === 0 ? undefined : `k${index - 1}`,
      belief: index === 31 ? 'doubts' : index === 32 ? 'rejects' : 'believes',
      memory: index === 31 ? 'uncertain' : index === 32 ? 'forgot' : 'remembers',
    }));
  }
  // 数组反序：k32 在 0，k31 在 1，…，k0 在 32。
  const reversed = [...records].reverse();
  const book = makeBook({ chapters, records: reversed });
  const expectedChain = Array.from({ length: 32 }, (_, index) => 32 - index);

  // 截止 H32：k0..k31 共 32 行成链，k32（H33）先排除；末项 k31 在数组下标 1。
  assert.deepEqual(ask(book.index, { throughOrder: 32 }), {
    ok: true,
    chain: expectedChain,
    acquisition: 'told',
    belief: 'doubts',
    memory: 'uncertain',
  });
  // 截止 H33：33 行全部在范围内，超上限直接 limit，不截断成 32 项。
  assertFailure(ask(book.index, { throughOrder: 33 }), 'limit');
});

test('K20 请求格式 invalid：非普通对象、键不精确、访问器/符号/隐藏键、显式 undefined、数组洞与附键', () => {
  const book = makeBook({
    chapters: hs(2),
    records: [krec('k0', 'H1', { holder: 'P01', belief: 'doubts', memory: 'forgot' })],
  });
  const base = { index: book.index, branchId: 'M', throughOrder: 2, actor: 'P01', knowledgeId: 'K-13' };
  const invalid = (label, input) => {
    let result;
    assert.doesNotThrow(() => { result = traceReturnKnowledge(input); }, `${label} 不应抛异常`);
    assert.deepEqual(result, { ok: false, code: 'invalid' }, label);
    assert.deepEqual(Object.keys(result).sort(), ['code', 'ok'], label);
  };

  // 非普通/空原型对象：原始值、函数、类实例、数组、继承对象。
  for (const [label, input] of [
    ['null', null], ['undefined', undefined], ['number', 13], ['string', 'input'],
    ['boolean', true], ['bigint', 13n], ['symbol', Symbol('input')],
    ['function', () => base], ['date', new Date(0)], ['plain array', []],
  ]) invalid(label, input);
  class FakeInput { constructor() { Object.assign(this, base); } }
  invalid('class instance', new FakeInput());
  invalid('inherited only', Object.create(base));
  invalid('prototype set to another object', Object.assign(Object.create({ inherited: 1 }), base));

  // 缺键、多键、符号键、隐藏键。
  const { knowledgeId: omittedKnowledgeId, ...missingKnowledge } = base;
  assert.equal(omittedKnowledgeId, 'K-13');
  invalid('missing knowledgeId', missingKnowledge);
  invalid('only index', { index: book.index });
  invalid('missing all but four', { index: book.index, branchId: 'M', throughOrder: 2, actor: 'P01' });
  invalid('extra enumerable key', { ...base, extra: 1 });
  invalid('extra enumerable key first', { extra: 1, ...base });
  invalid('symbol key', { ...base, [Symbol('extra')]: 1 });
  const hiddenExtra = { ...base };
  Object.defineProperty(hiddenExtra, 'hidden', { value: 1, enumerable: false });
  invalid('non-enumerable extra key', hiddenExtra);
  const hiddenExpected = {};
  for (const [key, value] of Object.entries(base)) {
    Object.defineProperty(hiddenExpected, key, { value, enumerable: key !== 'knowledgeId', writable: true, configurable: true });
  }
  invalid('non-enumerable expected key', hiddenExpected);

  // 访问器：拒绝但不调用 getter（包括额外键上的 getter）。
  let getterCalls = 0;
  for (const key of ['index', 'branchId', 'throughOrder', 'actor', 'knowledgeId']) {
    const accessorInput = { ...base };
    Object.defineProperty(accessorInput, key, {
      enumerable: true,
      get() { getterCalls += 1; throw new Error('getter must not be called'); },
    });
    invalid(`accessor on ${key}`, accessorInput);
  }
  assert.equal(getterCalls, 0, '请求对象上的 getter 一次也不得调用');
  let extraGetterCalls = 0;
  const extraGetter = { ...base };
  Object.defineProperty(extraGetter, 'trap', {
    enumerable: true,
    get() { extraGetterCalls += 1; return 1; },
  });
  invalid('getter on extra key', extraGetter);
  assert.equal(extraGetterCalls, 0, '额外键上的 getter 也不得调用');

  // 显式 undefined：五个键各自出现 undefined 都算格式错，不是“没传”。
  for (const key of ['index', 'branchId', 'throughOrder', 'actor', 'knowledgeId']) {
    invalid(`explicit undefined ${key}`, { ...base, [key]: undefined });
  }

  // 类型与范围。
  invalid('index null', { ...base, index: null });
  invalid('index array', { ...base, index: [] });
  invalid('index empty object', { ...base, index: {} });
  invalid('index null chapters', { ...base, index: { ...book.index, chapters: null } });
  invalid('index undefined knowledgeRecords', { ...base, index: { ...book.index, knowledgeRecords: undefined } });
  invalid('branchId number', { ...base, branchId: 7 });
  invalid('branchId empty', { ...base, branchId: '' });
  invalid('actor empty', { ...base, actor: '' });
  invalid('actor null', { ...base, actor: null });
  invalid('knowledgeId empty', { ...base, knowledgeId: '' });
  invalid('knowledgeId number', { ...base, knowledgeId: 13 });
  for (const bad of [0, -1, 1.5, NaN, Infinity, -Infinity, '2', null, true, Number.MAX_SAFE_INTEGER + 1]) {
    invalid(`throughOrder ${String(bad)}`, { ...base, throughOrder: bad });
  }

  // 数组洞与附键：数组本体、数组 index、带洞的 knowledgeRecords 都不是受信解析产物。
  const holey = [];
  holey[2] = 'x';
  Object.assign(holey, base);
  invalid('array with holes and attached keys', holey);
  const arrayIndex = [];
  Object.assign(arrayIndex, book.index);
  invalid('array-as-index with attached keys', { ...base, index: arrayIndex });
  const holeyRecords = [];
  holeyRecords[1] = book.index.knowledgeRecords[0];
  holeyRecords.extra = 1;
  invalid('holey knowledgeRecords with attached key', { ...base, index: { ...book.index, knowledgeRecords: holeyRecords } });

  // 代理陷阱抛错也一律收敛为 invalid，不外抛。
  invalid('proxy ownKeys throws', new Proxy(base, { ownKeys() { throw new Error('ownKeys'); } }));
  invalid('proxy getPrototypeOf throws', new Proxy(base, { getPrototypeOf() { throw new Error('prototype'); } }));
  invalid('proxy getOwnPropertyDescriptor throws', new Proxy(base, { getOwnPropertyDescriptor() { throw new Error('descriptor'); } }));
});

test('K21 标签边界与 Unicode：200 单元可读，201/首尾空白/Cc/U+2028/2029/孤立代理项 invalid', () => {
  const ok200 = { actor: '甲'.repeat(200), knowledgeId: '号'.repeat(200), branchId: '支'.repeat(200) };
  const validBook = labelBook(ok200);
  assert.deepEqual(ask(validBook.index, {
    branchId: ok200.branchId,
    actor: ok200.actor,
    knowledgeId: ok200.knowledgeId,
    throughOrder: 1,
  }), {
    ok: true,
    chain: [0],
    acquisition: 'told',
    belief: 'doubts',
    memory: 'forgot',
  });

  // 成对代理项（emoji）按 2 个 JS 单元计：100 个恰为 200 单元，三个标签都可读。
  const emoji200 = '😀'.repeat(100);
  assert.equal(emoji200.length, 200);
  const emojiBook = labelBook({ actor: emoji200, knowledgeId: emoji200, branchId: emoji200 });
  assert.deepEqual(ask(emojiBook.index, {
    branchId: emoji200,
    actor: emoji200,
    knowledgeId: emoji200,
    throughOrder: 1,
  }), {
    ok: true,
    chain: [0],
    acquisition: 'told',
    belief: 'doubts',
    memory: 'forgot',
  });

  // 198 个 a + 一个 emoji = 200 单元，边界仍可读。
  const mixed = `${'a'.repeat(198)}😀`;
  assert.equal(mixed.length, 200);
  const mixedBook = labelBook({ actor: mixed, knowledgeId: 'K-13', branchId: 'M' });
  assert.deepEqual(ask(mixedBook.index, { actor: mixed, throughOrder: 1 }), {
    ok: true,
    chain: [0],
    acquisition: 'told',
    belief: 'doubts',
    memory: 'forgot',
  });

  // 内部普通空白不折叠、不裁掉：仍按精确字符串匹配；不删改输入。
  const spacedBook = labelBook({ actor: 'P 01', knowledgeId: 'K 13', branchId: 'M 1' });
  assert.deepEqual(ask(spacedBook.index, {
    branchId: 'M 1',
    actor: 'P 01',
    knowledgeId: 'K 13',
    throughOrder: 1,
  }), {
    ok: true,
    chain: [0],
    acquisition: 'told',
    belief: 'doubts',
    memory: 'forgot',
  });

  // 以下都用普通书加坏请求标签：若未做格式校验，它们多数会落成 scope 而非 invalid。
  const baseBook = makeBook({
    chapters: hs(1),
    records: [krec('k0', 'H1', { holder: 'P01', belief: 'doubts', memory: 'forgot' })],
  });
  const base = { index: baseBook.index, branchId: 'M', throughOrder: 1, actor: 'P01', knowledgeId: 'K-13' };
  const reject = (label, input) => {
    let result;
    assert.doesNotThrow(() => { result = traceReturnKnowledge(input); }, `${label} 不应抛异常`);
    assert.deepEqual(result, { ok: false, code: 'invalid' }, label);
  };

  // 201 个 BMP 字符 / 101 个 emoji（202 单元）都超上限。
  for (const key of ['actor', 'knowledgeId', 'branchId']) {
    reject(`${key} 201 units`, { ...base, [key]: '甲'.repeat(201) });
    reject(`${key} 101 emoji = 202 units`, { ...base, [key]: '😀'.repeat(101) });
  }

  // 首尾空白（普通空格、制表符、换行、全角空格、NBSP、LS）：不裁边、不静默接受。
  for (const key of ['actor', 'knowledgeId', 'branchId']) {
    const value = base[key];
    for (const bad of [` ${value}`, `${value} `, `\t${value}`, `${value}\n`, `\u3000${value}`, `${value}\u00a0`, `\u2028${value}`]) {
      reject(`${key} edge whitespace`, { ...base, [key]: bad });
    }
  }

  // 内部 Cc（NUL/BEL/TAB/LF/CR/DEL/C1-NEL）、U+2028/U+2029、孤立代理项。
  const badMiddles = [
    ['NUL', 'A\u0000B'],
    ['BEL', 'A\u0007B'],
    ['TAB', 'A\tB'],
    ['LF', 'A\nB'],
    ['CR', 'A\rB'],
    ['DEL', 'A\u007fB'],
    ['C1 NEL', 'A\u0085B'],
    ['U+2028', 'A\u2028B'],
    ['U+2029', 'A\u2029B'],
    ['high surrogate', 'A\uD800B'],
    ['low surrogate', 'A\uDC00B'],
    ['trailing high surrogate', 'A\uD83D'],
    ['leading low surrogate', '\uDE00A'],
  ];
  for (const key of ['actor', 'knowledgeId', 'branchId']) {
    for (const [label, bad] of badMiddles) reject(`${key} with ${label}`, { ...base, [key]: bad });
  }
});

test('K22 冻结输入、空原型请求、不改输入、不共享可变结果', () => {
  const records = [
    krec('k0', 'H1', { belief: 'believes', memory: 'remembers' }),
    krec('k1', 'H2', { belief: 'doubts', memory: 'forgot', previousRecordId: 'k0' }),
  ];
  const book = makeBook({ chapters: hs(2), records });
  const expected = { ok: true, chain: [0, 1], acquisition: 'told', belief: 'doubts', memory: 'forgot' };

  const input = { index: book.index, branchId: 'M', throughOrder: 2, actor: 'P01', knowledgeId: 'K-13' };
  deepFreeze(input);
  const before = JSON.stringify(input);

  const first = traceReturnKnowledge(input);
  const second = traceReturnKnowledge(input);
  assert.deepEqual(first, expected);
  assert.deepEqual(second, expected);
  assert.equal(JSON.stringify(input), before, '调用前后输入必须逐字相同');
  assert.notEqual(first, second, '每次返回的顶层对象必须独立');
  assert.notEqual(first.chain, second.chain, '每次返回的 chain 数组必须独立');
  assert.equal(Object.isFrozen(first), false);

  // 改坏第一次结果不得影响输入、第二次结果或下次调用。
  first.chain.push(99);
  first.chain[0] = -1;
  first.belief = 'unknown';
  assert.deepEqual(second, expected);
  assert.deepEqual(traceReturnKnowledge(input), expected);
  assert.equal(JSON.stringify(input), before);

  // 空原型请求（Object.create(null)）同样接受，仍是精确五键、可枚举数据键。
  const nullPrototype = Object.create(null);
  for (const key of ['index', 'branchId', 'throughOrder', 'actor', 'knowledgeId']) nullPrototype[key] = input[key];
  assert.equal(Object.getPrototypeOf(nullPrototype), null);
  assert.deepEqual(traceReturnKnowledge(nullPrototype), expected);
});

test('K23 已解析的记录号仍需校验；同号的后文不影响此前截止点', () => {
  for (const id of ['K\t0', 'K\ud800', 'x'.repeat(201)]) {
    const { index } = makeBook({ chapters: hs(2), records: [
      krec('K0', 'H1'), krec(id, 'H2', { previousRecordId: 'K0' }),
    ] });
    assert.equal(ask(index, { throughOrder: 1 }).ok, true);
    assertFailure(ask(index), 'invalid');
  }
});

test('K24 依据章号过长不当成合格的来路', () => {
  const id = 'H'.repeat(201);
  const { index } = makeBook({ chapters: [h(id, 1), h('H2', 2)], records: [krec('E', id)] });
  assertFailure(ask(index), 'invalid');
});
