/**
 * 并行 12｜R 线：renderRevisionReport 的独立行为测试。
 *
 * 只从 ../dist/adapters/desktop/revision-render.js 调真实实现；输入全部为本文件
 * 自造的合成短串与合成编号，不读取任务附件、真实作品、会话、凭据、日志或别的组文件。
 *
 * 覆盖：仅一个运行时导出与单 text 块、固定中文模板、十个业务类别与五个状态、
 * 七类失败各不相同的固定短句、再核建议、未核与无台账、空清单风险限定、重叠后续
 * 去重与 reviewOrders 并集、未折叠同句 unique_again、矛盾状态/坏行号、最大安全整数、
 * laterOrders 规则、条数与合计上限、危险额外内容不回显、未授权字段/symbol/非枚举/
 * 继承/数组附键/稀疏数组、异常 getter 不触发、代理陷阱不抛出、冻结输入与结果独立。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as renderModule from '../dist/adapters/desktop/revision-render.js';

const { renderRevisionReport } = renderModule;
const CANNOT = '试改结果无法确认，未写入。';

const FAILURE_EXPECTED = {
  invalid: '试改输入或预检结果不合法，未写入。',
  scope: '本次试改不在可核对范围内，未写入。',
  stale: '已核对的依据或上下文发生变化，未写入。',
  read: '读取旧章或旧依据时发生异常，未写入。',
  limit: '影响项或后续章位超出可显示上限，未写入。',
  missing: '旧章中找不到原句，未写入。\n请缩小到本章或带上足够上下文再核，不提供自动替换。',
  multiple: '旧章中原句不唯一，未写入。\n请缩小到本章或带上足够上下文再核，不提供自动替换。',
};

const KIND_NAMES = [
  'acquired', 'knowledge_update', 'attitude', 'awareness_update', 'cause_link',
  'holder', 'holding_state', 'promise_start', 'promise_update', 'checkpoint',
];

const ENDING = '说明：以上仅限已登记的显式记录，只供回看，不判断语义是否改变，也不是必须改后文；没有关联登记不等于没有文学影响，搜索未命中不代表事情没有发生，同句仍在也不证明原意相同。';

/* ------------------------------------------------------------------ */
/* 合成夹具与断言助手                                                  */
/* ------------------------------------------------------------------ */

const defaultItems = () => [
  { kind: 'holder', state: 'removed', beforeLine: 4, afterLine: null, laterOrders: [6] },
  { kind: 'checkpoint', state: 'repeated', beforeLine: 7, afterLine: null, laterOrders: [8, 9] },
  { kind: 'cause_link', state: 'linked', beforeLine: null, afterLine: null, laterOrders: [8] },
];

/** 造一份默认合法的 V 成功报告；reviewOrders 默认按显示项 laterOrders 求并集。 */
function makeReport(overrides = {}) {
  const { items = defaultItems(), reviewOrders: explicitReviewOrders, ...rest } = overrides;
  const collected = [];
  if (Array.isArray(items)) {
    for (const item of items) {
      if (item === null || typeof item !== 'object') continue;
      if (!Array.isArray(item.laterOrders)) continue;
      for (const value of item.laterOrders) {
        if (Number.isSafeInteger(value) && value >= 1) collected.push(value);
      }
    }
  }
  return {
    ok: true,
    order: 3,
    throughOrder: 9,
    editLine: 5,
    changed: true,
    ledger: 'present',
    sameLineCount: 1,
    items,
    reviewOrders: explicitReviewOrders === undefined
      ? [...new Set(collected)].sort((left, right) => left - right)
      : explicitReviewOrders,
    ...rest,
  };
}

function textOf(value) {
  const blocks = renderRevisionReport(value);
  assert.equal(Array.isArray(blocks), true, '回包必须是数组');
  assert.equal(blocks.length, 1, '回包只能有一个内容块');
  const [only] = blocks;
  assert.deepEqual(Object.keys(only).sort(), ['text', 'type'], '内容块只能有 type/text');
  assert.equal(only.type, 'text');
  assert.equal(typeof only.text, 'string');
  assert.ok(only.text.length > 0);
  return only.text;
}

function assertCannot(value, label = '') {
  let blocks;
  assert.doesNotThrow(() => { blocks = renderRevisionReport(value); }, `${label}：不得抛出`);
  assert.deepEqual(blocks, [{ type: 'text', text: CANNOT }], `${label}：必须统一无法确认`);
}

const itemLines = text => text.split('\n').filter(line => line.startsWith('- '));
const reviewLineOf = text => text.split('\n').find(line => line.startsWith('去重回看章序：'));

function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const key of Reflect.ownKeys(value)) deepFreeze(value[key]);
  return value;
}

function range(start, count) {
  return Array.from({ length: count }, (_, offset) => start + offset);
}

/* ------------------------------------------------------------------ */
/* 导出、形状与固定模板                                                */
/* ------------------------------------------------------------------ */

test('模块仅导出 renderRevisionReport，返回独立可改写的单个 text 块', () => {
  assert.deepEqual(Object.keys(renderModule), ['renderRevisionReport']);
  assert.equal(typeof renderRevisionReport, 'function');
  assert.equal('default' in renderModule, false);

  const report = makeReport();
  const first = renderRevisionReport(report);
  const second = renderRevisionReport(report);
  assert.equal(Array.isArray(first), true);
  assert.equal(first.length, 1);
  assert.deepEqual(Object.keys(first[0]), ['type', 'text']);
  assert.equal(first[0].type, 'text');
  assert.equal(typeof first[0].text, 'string');
  assert.notStrictEqual(first, second);
  assert.notStrictEqual(first[0], second[0]);
  assert.deepEqual(first, second);

  // 调用方改动上一次回包，不得污染下一次或输入。
  first[0].text = '调用方改写';
  first.push({ type: 'text', text: '调用方追加' });
  const third = renderRevisionReport(report);
  assert.equal(third.length, 1);
  assert.equal(third[0].text, second[0].text);
});

test('首行、LF 比较、台账、逐项行、去重章序、同一行唯一与末尾限定均为固定中文', () => {
  const text = textOf(makeReport());
  assert.equal(text, [
    '旧章试改预检：第3章，第5行，截至第9章，未写入。',
    '原拟稿按 LF 比较：有变化。',
    '旧依据台账已配置。',
    '逐项回看：',
    '- 持有者变更（holder）：未命中，旧第4行；后续章序：第6章。',
    '- 情节线接点（checkpoint）：多处，旧第7行；后续章序：第8章、第9章。',
    '- 关系原因链接（cause_link）：仅章关联；后续章序：第8章。',
    '去重回看章序：第6章、第8章、第9章。',
    '同一行仍唯一（已折叠，未逐条展示）：1处。',
    ENDING,
  ].join('\n'));
  const lines = text.split('\n');
  assert.ok(lines[0].includes('第3章') && lines[0].includes('第5行')
    && lines[0].includes('截至第9章') && lines[0].includes('未写入'));
  assert.equal(lines.at(-1), ENDING);
  assert.ok(lines.at(-1).includes('仅限已登记的显式记录'));
  assert.ok(lines.at(-1).includes('不是必须改后文'));
  assert.ok(lines.at(-1).includes('同句仍在也不证明原意相同'));
  assert.ok(text.includes('原依据待核') === false);
});

test('十个业务类别与五个状态逐条分开：移位写原/拟行、未命中/多处写旧行、待核与仅章关联不填行号', () => {
  const items = [
    { kind: 'acquired', state: 'unique_again', beforeLine: 2, afterLine: 5, laterOrders: [7, 11] },
    { kind: 'knowledge_update', state: 'unique_again', beforeLine: 4, afterLine: 9, laterOrders: [] },
    { kind: 'attitude', state: 'removed', beforeLine: 5, afterLine: null, laterOrders: [8] },
    { kind: 'awareness_update', state: 'repeated', beforeLine: 7, afterLine: null, laterOrders: [10, 12] },
    { kind: 'cause_link', state: 'linked', beforeLine: null, afterLine: null, laterOrders: [9] },
    { kind: 'holder', state: 'prior_unverified', beforeLine: null, afterLine: null, laterOrders: [8, 13] },
    { kind: 'holding_state', state: 'unique_again', beforeLine: 10, afterLine: 12, laterOrders: [14] },
    { kind: 'promise_start', state: 'removed', beforeLine: 11, afterLine: null, laterOrders: [] },
    { kind: 'promise_update', state: 'repeated', beforeLine: 12, afterLine: null, laterOrders: [20] },
    { kind: 'checkpoint', state: 'unique_again', beforeLine: 20, afterLine: 3, laterOrders: [15, 16] },
  ];
  const text = textOf(makeReport({ order: 3, throughOrder: 20, editLine: 6, items, sameLineCount: 4 }));
  assert.equal(text.split('\n')[0], '旧章试改预检：第3章，第6行，截至第20章，未写入。');
  assert.equal(text.split('\n')[1], '原拟稿按 LF 比较：有变化。');
  assert.deepEqual(itemLines(text), [
    '- 初次获知（acquired）：移位，原第2行，拟第5行；后续章序：第7章、第11章。',
    '- 获知更新（knowledge_update）：移位，原第4行，拟第9行。',
    '- 关系态度（attitude）：未命中，旧第5行；后续章序：第8章。',
    '- 关系后来获知（awareness_update）：多处，旧第7行；后续章序：第10章、第12章。',
    '- 关系原因链接（cause_link）：仅章关联；后续章序：第9章。',
    '- 持有者变更（holder）：原依据待核；后续章序：第8章、第13章。',
    '- 物件状态变化（holding_state）：移位，原第10行，拟第12行；后续章序：第14章。',
    '- 承诺开始（promise_start）：未命中，旧第11行。',
    '- 承诺更新（promise_update）：多处，旧第12行；后续章序：第20章。',
    '- 情节线接点（checkpoint）：移位，原第20行，拟第3行；后续章序：第15章、第16章。',
  ]);
  for (const kind of KIND_NAMES) assert.ok(text.includes(`（${kind}）`), `缺少类别 ${kind}`);
  // 同类条目不得合并：十个类别各有独立一行。
  assert.equal(itemLines(text).length, 10);
  // 只有仅章关联的两类不填行号；其余各自给出正确行号。
  assert.equal(itemLines(text).filter(line => line.includes('仅章关联') || line.includes('原依据待核')).some(line => /第\d+行/u.test(line)), false);
  assert.ok(text.includes('去重回看章序：第7章、第8章、第9章、第10章、第11章、第12章、第13章、第14章、第15章、第16章、第20章。'));
  assert.ok(text.includes('同一行仍唯一（已折叠，未逐条展示）：4处。'));
  // 第N章、第M行 等数字中间不加空格。
  assert.equal(/第\s/u.test(text), false, '“第”与数字之间不得有空格');
  assert.equal(/\d\s+(?:章|行)/u.test(text), false, '数字与“章/行”之间不得有空格');
});

/* ------------------------------------------------------------------ */
/* 七类失败与再核建议                                                  */
/* ------------------------------------------------------------------ */

test('七类失败各用不同固定短句且都含未写入；键序与空原型不影响已知失败', () => {
  const outputs = new Map();
  for (const [code, expected] of Object.entries(FAILURE_EXPECTED)) {
    const text = textOf({ ok: false, code });
    assert.equal(text, expected, code);
    assert.ok(text.includes('未写入'), `${code} 必须含未写入`);
    outputs.set(code, text);
  }
  assert.deepEqual(Object.keys(FAILURE_EXPECTED).sort(), ['invalid', 'limit', 'missing', 'multiple', 'read', 'scope', 'stale']);
  assert.equal(new Set(outputs.values()).size, 7, '七类失败必须各不相同');
  assert.equal(textOf({ code: 'scope', ok: false }), FAILURE_EXPECTED.scope);
  const nullProto = Object.assign(Object.create(null), { ok: false, code: 'read' });
  assert.equal(textOf(nullProto), FAILURE_EXPECTED.read);
});

test('原句未命中或重复时只给固定再核建议，不提供自动替换', () => {
  const missing = textOf({ ok: false, code: 'missing' });
  const multiple = textOf({ ok: false, code: 'multiple' });
  for (const [code, text] of [['missing', missing], ['multiple', multiple]]) {
    assert.ok(text.includes('缩小到本章'), code);
    assert.ok(text.includes('带上足够上下文再核'), code);
    assert.ok(text.includes('不提供自动替换'), code);
    assert.ok(text.includes('未写入'), code);
  }
  assert.notEqual(missing, multiple);
  for (const code of ['invalid', 'scope', 'stale', 'read', 'limit']) {
    const text = textOf({ ok: false, code });
    assert.equal(text.includes('缩小到本章'), false, `${code} 不应冒充未命中/重复`);
    assert.equal(text.includes('自动替换'), false, code);
  }
});

/* ------------------------------------------------------------------ */
/* 未核、无台账、空清单                                                */
/* ------------------------------------------------------------------ */

test('未核与无台账：原依据待核、未配置、无变化，且不给出任何行号', () => {
  const items = [
    { kind: 'attitude', state: 'prior_unverified', beforeLine: null, afterLine: null, laterOrders: [6, 8] },
    { kind: 'cause_link', state: 'linked', beforeLine: null, afterLine: null, laterOrders: [7] },
  ];
  const text = textOf(makeReport({ items, changed: false, ledger: 'absent', sameLineCount: 2 }));
  assert.ok(text.includes('原拟稿按 LF 比较：无变化。'));
  assert.ok(text.includes('旧依据台账未配置。'));
  assert.equal(text.includes('旧依据台账已配置。'), false);
  assert.deepEqual(itemLines(text), [
    '- 关系态度（attitude）：原依据待核；后续章序：第6章、第8章。',
    '- 关系原因链接（cause_link）：仅章关联；后续章序：第7章。',
  ]);
  for (const line of itemLines(text)) {
    assert.equal(/第\d+行/u.test(line), false, `未核/仅章关联不得填行号：${line}`);
  }
  assert.ok(text.includes('去重回看章序：第6章、第7章、第8章。'));
  assert.ok(text.includes('同一行仍唯一（已折叠，未逐条展示）：2处。'));
  assert.ok(text.includes(ENDING));
});

test('台账未配置不得出现情节线接点；台账存在时接点才可逐项显示', () => {
  const checkpoint = { kind: 'checkpoint', state: 'prior_unverified', beforeLine: null, afterLine: null, laterOrders: [] };
  assertCannot(makeReport({ ledger: 'absent', items: [checkpoint], sameLineCount: 0 }), '无台账不得显示接点');
  assertCannot(makeReport({ ledger: 'absent', items: defaultItems(), sameLineCount: 0 }), '无台账默认夹带接点');
  assertCannot(makeReport({ ledger: 'none', items: [], sameLineCount: 0 }), '坏台账枚举');
  assertCannot(makeReport({ ledger: 1, items: [], sameLineCount: 0 }), '台账非文本');

  const text = textOf(makeReport({ ledger: 'present', items: [checkpoint], sameLineCount: 0 }));
  assert.ok(text.includes('旧依据台账已配置。'));
  assert.ok(text.includes('- 情节线接点（checkpoint）：原依据待核。'));
});

test('空清单不得声称没有风险，仍给出章程、台账、去重章序、同一行唯一与末尾限定', () => {
  const text = textOf(makeReport({ items: [], changed: false, ledger: 'absent', sameLineCount: 0 }));
  const lines = text.split('\n');
  assert.equal(lines[0], '旧章试改预检：第3章，第5行，截至第9章，未写入。');
  assert.equal(lines[1], '原拟稿按 LF 比较：无变化。');
  assert.equal(lines[2], '旧依据台账未配置。');
  assert.ok(text.includes('逐项回看：本次没有可列出的显式记录（不等于没有风险）。'));
  assert.ok(text.includes('去重回看章序：无。'));
  assert.ok(text.includes('同一行仍唯一（已折叠，未逐条展示）：0处。'));
  assert.equal(itemLines(text).length, 0);
  assert.ok(text.includes('不等于没有风险'));
  assert.ok(text.includes('没有关联登记不等于没有文学影响'));
  assert.ok(text.includes('搜索未命中不代表事情没有发生'));
  assert.ok(text.includes('同句仍在也不证明原意相同'));
  assert.equal(text.includes('没有风险。'), false, '不得声称没有风险');
  for (const forbidden of ['无风险', '未发现风险', '无需回看', '可以放心', '可以不改']) {
    assert.equal(text.includes(forbidden), false, forbidden);
  }
  assert.equal(lines.at(-1), ENDING);
});

/* ------------------------------------------------------------------ */
/* 重叠后续、未折叠与 reviewOrders                                      */
/* ------------------------------------------------------------------ */

test('重叠后续只去重并集：逐项仍列全各条后续章序，去重章序中每章只出现一次', () => {
  const items = [
    { kind: 'attitude', state: 'removed', beforeLine: 2, afterLine: null, laterOrders: [5, 7] },
    { kind: 'holder', state: 'removed', beforeLine: 3, afterLine: null, laterOrders: [7, 9] },
    { kind: 'promise_start', state: 'removed', beforeLine: 4, afterLine: null, laterOrders: [] },
  ];
  const text = textOf(makeReport({ items, sameLineCount: 0 }));
  assert.deepEqual(itemLines(text), [
    '- 关系态度（attitude）：未命中，旧第2行；后续章序：第5章、第7章。',
    '- 持有者变更（holder）：未命中，旧第3行；后续章序：第7章、第9章。',
    '- 承诺开始（promise_start）：未命中，旧第4行。',
  ]);
  const reviewLine = reviewLineOf(text);
  assert.equal(reviewLine, '去重回看章序：第5章、第7章、第9章。');
  assert.equal((reviewLine.match(/第7章/gu) ?? []).length, 1, '去重章序中第7章只能出现一次');
  assert.equal((reviewLine.match(/第\d+章/gu) ?? []).length, 3);

  // reviewOrders 必须恰好是显示项 laterOrders 的去重升序并集。
  for (const [label, reviewOrders] of [
    ['漏掉重叠章', [5, 9]],
    ['多出未见章', [5, 7, 8, 9]],
    ['未按升序', [7, 5, 9]],
    ['重复项', [5, 7, 7, 9]],
    ['字符串元素', [5, 7, '9']],
    ['null 元素', [5, 7, null]],
    ['不是数组', '5,7,9'],
    ['空数组', []],
  ]) {
    assertCannot(makeReport({ items, sameLineCount: 0, reviewOrders }), label);
  }
});

test('同一行 unique_again 未折叠整份拒绝，真正移位与同句折叠才可显示', () => {
  const good = { kind: 'holder', state: 'removed', beforeLine: 4, afterLine: null, laterOrders: [6] };
  const same = { kind: 'acquired', state: 'unique_again', beforeLine: 5, afterLine: 5, laterOrders: [8] };
  const moved = { kind: 'acquired', state: 'unique_again', beforeLine: 5, afterLine: 6, laterOrders: [8] };
  for (const sameLineCount of [0, 1, 2]) {
    const value = makeReport({ items: [good, same], sameLineCount });
    assertCannot(value, `sameLineCount=${sameLineCount} 时不得隐藏未折叠项`);
    const blocks = renderRevisionReport(value);
    assert.equal(blocks[0].text.includes('持有者变更'), false, '不得只显示其余合法项');
    assert.equal(blocks[0].text.includes('旧章试改预检'), false, '不得显示部分成功模板');
  }
  const text = textOf(makeReport({ items: [good, moved], sameLineCount: 1 }));
  assert.ok(text.includes('- 初次获知（acquired）：移位，原第5行，拟第6行；后续章序：第8章。'));
  assert.ok(text.includes('同一行仍唯一（已折叠，未逐条展示）：1处。'));
});

/* ------------------------------------------------------------------ */
/* 矛盾状态、坏枚举、数值与边界                                        */
/* ------------------------------------------------------------------ */

test('矛盾状态与坏行号整份拒绝；无变化时不得出现未命中、多处或移位', () => {
  const badItems = [
    ['removed 带拟行', { kind: 'holder', state: 'removed', beforeLine: 4, afterLine: 5, laterOrders: [] }],
    ['repeated 带拟行', { kind: 'attitude', state: 'repeated', beforeLine: 4, afterLine: 5, laterOrders: [] }],
    ['removed 缺旧行', { kind: 'holder', state: 'removed', beforeLine: null, afterLine: null, laterOrders: [] }],
    ['removed 旧行为 0', { kind: 'holder', state: 'removed', beforeLine: 0, afterLine: null, laterOrders: [] }],
    ['removed 旧行为负数', { kind: 'holder', state: 'removed', beforeLine: -2, afterLine: null, laterOrders: [] }],
    ['removed 旧行为小数', { kind: 'holder', state: 'removed', beforeLine: 4.5, afterLine: null, laterOrders: [] }],
    ['removed 旧行为文本', { kind: 'holder', state: 'removed', beforeLine: '4', afterLine: null, laterOrders: [] }],
    ['unique_again 缺拟行', { kind: 'acquired', state: 'unique_again', beforeLine: 4, afterLine: null, laterOrders: [] }],
    ['unique_again 缺原行', { kind: 'acquired', state: 'unique_again', beforeLine: null, afterLine: 4, laterOrders: [] }],
    ['unique_again 两行皆空', { kind: 'acquired', state: 'unique_again', beforeLine: null, afterLine: null, laterOrders: [] }],
    ['unique_again 等行未折叠', { kind: 'holding_state', state: 'unique_again', beforeLine: 6, afterLine: 6, laterOrders: [] }],
    ['prior_unverified 带旧行', { kind: 'attitude', state: 'prior_unverified', beforeLine: 4, afterLine: null, laterOrders: [] }],
    ['prior_unverified 带拟行', { kind: 'attitude', state: 'prior_unverified', beforeLine: null, afterLine: 4, laterOrders: [] }],
    ['linked 带旧行', { kind: 'cause_link', state: 'linked', beforeLine: 4, afterLine: null, laterOrders: [] }],
    ['linked 带拟行', { kind: 'cause_link', state: 'linked', beforeLine: null, afterLine: 4, laterOrders: [] }],
    ['cause_link 却非 linked', { kind: 'cause_link', state: 'removed', beforeLine: 4, afterLine: null, laterOrders: [] }],
    ['cause_link 却 prior_unverified', { kind: 'cause_link', state: 'prior_unverified', beforeLine: null, afterLine: null, laterOrders: [] }],
    ['非 cause_link 却 linked', { kind: 'attitude', state: 'linked', beforeLine: null, afterLine: null, laterOrders: [] }],
  ];
  for (const [label, item] of badItems) {
    assertCannot(makeReport({ items: [item], sameLineCount: 0 }), label);
  }

  const removed = { kind: 'holder', state: 'removed', beforeLine: 4, afterLine: null, laterOrders: [] };
  const moved = { kind: 'acquired', state: 'unique_again', beforeLine: 4, afterLine: 5, laterOrders: [] };
  const repeated = { kind: 'attitude', state: 'repeated', beforeLine: 4, afterLine: null, laterOrders: [] };
  for (const [label, item] of [['无变化却有未命中', removed], ['无变化却有移位', moved], ['无变化却有多处', repeated]]) {
    assertCannot(makeReport({ items: [item], changed: false, sameLineCount: 0 }), label);
  }
  // 无变化 + 仅 linked / prior_unverified 已在上方正例通过。
});

test('坏枚举整份拒绝，深层末尾一项损坏也不显示任何部分行', () => {
  const good = { kind: 'holder', state: 'removed', beforeLine: 4, afterLine: null, laterOrders: [6] };
  const badItems = [
    ['未知类别', { ...good, kind: 'unknown_kind' }],
    ['类别大小写不符', { ...good, kind: 'Holder' }],
    ['未知状态', { ...good, state: 'still_here' }],
    ['状态大小写不符', { ...good, state: 'Removed' }],
    ['类别非文本', { ...good, kind: 7 }],
    ['状态非文本', { ...good, state: null }],
    ['类别为空串', { ...good, kind: '' }],
  ];
  for (const [label, item] of badItems) {
    assertCannot(makeReport({ items: [item], sameLineCount: 0 }), label);
  }
  const first = { kind: 'attitude', state: 'removed', beforeLine: 2, afterLine: null, laterOrders: [5] };
  const deep = makeReport({ items: [first, { ...good, laterOrders: [8, 7] }], sameLineCount: 0 });
  assertCannot(deep, '末尾一项 laterOrders 未升序');
  const blocks = renderRevisionReport(deep);
  assert.equal(blocks[0].text, CANNOT);
  assert.equal(blocks[0].text.includes('旧章试改预检'), false);
  assert.equal(blocks[0].text.includes('关系态度'), false);
  assert.equal(blocks[0].text.includes('持有者变更'), false);
});

test('数字与行号只接受正安全整数，最大安全整数也按十进制完整显示', () => {
  const MAX = Number.MAX_SAFE_INTEGER;
  const good = makeReport({
    order: MAX - 2,
    throughOrder: MAX,
    editLine: MAX,
    sameLineCount: 0,
    items: [{ kind: 'acquired', state: 'unique_again', beforeLine: MAX, afterLine: 1, laterOrders: [MAX - 1, MAX] }],
  });
  const text = textOf(good);
  assert.ok(text.includes(`旧章试改预检：第${MAX - 2}章，第${MAX}行，截至第${MAX}章，未写入。`));
  assert.ok(text.includes(`- 初次获知（acquired）：移位，原第${MAX}行，拟第1行；后续章序：第${MAX - 1}章、第${MAX}章。`));
  assert.ok(text.includes(`去重回看章序：第${MAX - 1}章、第${MAX}章。`));
  assert.ok(text.includes('同一行仍唯一（已折叠，未逐条展示）：0处。'));

  for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '3', null, MAX + 1]) {
    assertCannot(makeReport({ order: bad }), `order=${String(bad)}`);
    assertCannot(makeReport({ throughOrder: bad }), `throughOrder=${String(bad)}`);
    assertCannot(makeReport({ editLine: bad }), `editLine=${String(bad)}`);
  }
  assertCannot(makeReport({ order: 5, throughOrder: 4, items: [], sameLineCount: 0 }), '截止早于目标章');
  for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '1', null, MAX + 1]) {
    assertCannot(makeReport({ items: [], reviewOrders: [], sameLineCount: bad }), `sameLineCount=${String(bad)}`);
  }
});

test('laterOrders 必须严格升序、去重、在目标之后且不超截止', () => {
  const item = laterOrders => ({ kind: 'attitude', state: 'prior_unverified', beforeLine: null, afterLine: null, laterOrders });
  const text = textOf(makeReport({ items: [item([4, 6, 9])], sameLineCount: 0 }));
  assert.ok(text.includes('- 关系态度（attitude）：原依据待核；后续章序：第4章、第6章、第9章。'));
  assert.ok(text.includes('去重回看章序：第4章、第6章、第9章。'));

  for (const [label, laterOrders] of [
    ['未升序', [8, 6]],
    ['重复', [6, 6]],
    ['等于目标章', [3, 6]],
    ['早于目标章', [2, 6]],
    ['超过截止', [6, 10]],
    ['零', [0]],
    ['负数', [-1]],
    ['小数', [6.5]],
    ['字符串', ['6']],
    ['null', [null]],
    ['不安全整数', [Number.MAX_SAFE_INTEGER + 1]],
  ]) {
    assertCannot(makeReport({ items: [item(laterOrders)], sameLineCount: 0 }), label);
  }
});

test('条数与合计上限：显示项+折叠≤256、每项≤64、合计≤1024，超限不截取', () => {
  const many = count => Array.from({ length: count }, (_, index) => ({
    kind: 'attitude', state: 'removed', beforeLine: index + 1, afterLine: null, laterOrders: [],
  }));
  const full = textOf(makeReport({ items: many(256), sameLineCount: 0 }));
  assert.equal(itemLines(full).length, 256);
  assertCannot(makeReport({ items: many(257), sameLineCount: 0 }), '257 个显示项');

  const one = { kind: 'attitude', state: 'prior_unverified', beforeLine: null, afterLine: null, laterOrders: [] };
  const boundary = textOf(makeReport({ items: [one], sameLineCount: 255 }));
  assert.ok(boundary.includes('同一行仍唯一（已折叠，未逐条展示）：255处。'));
  assertCannot(makeReport({ items: [one], sameLineCount: 256 }), '显示项 1 + 折叠 256');

  const laterItems = counts => counts.map((count, index) => ({
    kind: 'attitude',
    state: 'prior_unverified',
    beforeLine: null,
    afterLine: null,
    laterOrders: range(2 + index * 64, count),
  }));
  const at1024 = laterItems(Array.from({ length: 16 }, () => 64));
  const atText = textOf(makeReport({ order: 1, throughOrder: 2000, editLine: 1, items: at1024, sameLineCount: 0 }));
  assert.equal(itemLines(atText).length, 16);
  assert.ok(atText.includes('去重回看章序：第2章、第3章、'));
  assert.ok(atText.includes('第1025章。'));
  assertCannot(makeReport({
    order: 1,
    throughOrder: 2000,
    editLine: 1,
    items: [...at1024, { kind: 'attitude', state: 'prior_unverified', beforeLine: null, afterLine: null, laterOrders: [1026] }],
    sameLineCount: 0,
  }), 'laterOrders 合计 1025');
  assertCannot(makeReport({
    order: 1,
    throughOrder: 2000,
    editLine: 1,
    items: [{ kind: 'attitude', state: 'prior_unverified', beforeLine: null, afterLine: null, laterOrders: range(2, 65) }],
    sameLineCount: 0,
  }), '单项 65 个 laterOrders');
});

/* ------------------------------------------------------------------ */
/* 危险额外内容、未授权字段、getter、只读与独立性                      */
/* ------------------------------------------------------------------ */

test('危险额外内容不回显，成功回包也不是 HTML/JSON 转储', () => {
  const secrets = [
    '<script>alert(1)</script>',
    '{"ok":true,"text":"SECRET-BODY"}',
    'C:\\合成目录\\旧章.md',
    'trialbind-777777777777777777777777',
    'SECRET-QUOTE-8',
    'SECRET-REPLACEMENT-9',
    '=== 模型给的标题 ===',
    '角色甲的秘密私念',
    'trialTaskId',
  ];
  const blob = secrets.join(' | ');
  assertCannot({ ok: false, code: 'invalid', message: blob, text: blob, path: blob, title: blob }, '失败附动态消息');
  assertCannot({ ok: false, code: blob }, '未知失败码回显');
  assertCannot({ ok: false, code: 'missing', text: blob }, 'missing 多键');
  assertCannot(makeReport({ note: blob, title: blob, raw: blob, body: blob }), '成功顶层附注');
  const goodItem = { kind: 'holder', state: 'removed', beforeLine: 4, afterLine: null, laterOrders: [6] };
  assertCannot(makeReport({ items: [{ ...goodItem, quote: blob, title: blob }], sameLineCount: 0 }), '项附正文');
  assertCannot(makeReport({ items: [{ ...goodItem, kind: blob }], sameLineCount: 0 }), '类别位塞文字');
  assertCannot(makeReport({ items: [{ ...goodItem, state: blob }], sameLineCount: 0 }), '状态位塞文字');
  assertCannot(makeReport({ ledger: blob, items: [], reviewOrders: [], sameLineCount: 0 }), '台账位塞文字');
  assertCannot(makeReport({ changed: blob }), '变化位塞文字');
  assertCannot(makeReport({ editLine: blob, items: [], reviewOrders: [], sameLineCount: 0 }), '行号位塞文字');
  for (const secret of secrets) {
    assert.equal(CANNOT.includes(secret), false, `无法确认文字不得含 ${secret}`);
  }

  const text = textOf(makeReport());
  for (const token of ['<', '>', '{', '}', '[', ']', '"', '\\', 'SECRET']) {
    assert.equal(text.includes(token), false, `成功回包不得是 HTML/JSON 或含 ${token}`);
  }
  assert.equal(/^\s*[{[]/u.test(text), false);
});

test('未授权字段、symbol、非枚举、继承原型、类实例、数组附键与稀疏数组整份拒绝', () => {
  const base = makeReport();
  assertCannot({ ...base, extra: 1 }, '顶层多键');
  assertCannot({ ...base, extra: undefined }, '顶层显式 undefined');
  assertCannot({ ...base, [Symbol('extra')]: 1 }, '顶层 symbol');
  const nonEnumRequired = makeReport();
  Object.defineProperty(nonEnumRequired, 'editLine', { value: 5, enumerable: false });
  assertCannot(nonEnumRequired, '必需键非枚举');
  const nonEnumExtra = makeReport();
  Object.defineProperty(nonEnumExtra, 'note', { value: 'x', enumerable: false });
  assertCannot(nonEnumExtra, '额外键非枚举');
  assertCannot(Object.create(base), '继承原型');
  assertCannot(Object.assign(Object.create({}), base), '自定义原型');
  class ReportLike {
    constructor() { Object.assign(this, base); }
  }
  assertCannot(new ReportLike(), '类实例');
  for (const primitive of [undefined, null, 0, '报告', true, Symbol('x'), () => {}]) {
    assertCannot(primitive, `原始值 ${String(primitive)}`);
  }
  assertCannot(new Date(), 'Date 实例');
  assertCannot([base], '顶层数组');

  assertCannot({ ok: false, code: 'invalid', extra: 1 }, '失败多键');
  assertCannot({ ok: false, code: 'invalid', [Symbol('x')]: 1 }, '失败 symbol');
  assertCannot({ ok: false, code: 'invalid', extra: undefined }, '失败显式 undefined');
  const nullProtoFailure = Object.assign(Object.create(null), { ok: false, code: 'scope' });
  assert.equal(textOf(nullProtoFailure), FAILURE_EXPECTED.scope);
  const nullProtoReport = Object.assign(Object.create(null), makeReport());
  assert.equal(textOf(nullProtoReport), textOf(makeReport()));

  const good = { kind: 'holder', state: 'removed', beforeLine: 4, afterLine: null, laterOrders: [] };
  assertCannot(makeReport({ items: [{ ...good, extra: 1 }], sameLineCount: 0 }), '项多键');
  assertCannot(makeReport({ items: [{ ...good, [Symbol('x')]: 1 }], sameLineCount: 0 }), '项 symbol');
  const nonEnumItem = { ...good };
  Object.defineProperty(nonEnumItem, 'kind', { value: 'holder', enumerable: false, configurable: true, writable: true });
  assertCannot(makeReport({ items: [nonEnumItem], sameLineCount: 0 }), '项必需键非枚举');
  assertCannot(makeReport({ items: [Object.create(good)], sameLineCount: 0 }), '项继承原型');
  const nonEnumItemExtra = { ...good };
  Object.defineProperty(nonEnumItemExtra, 'note', { value: 'x', enumerable: false });
  assertCannot(makeReport({ items: [nonEnumItemExtra], sameLineCount: 0 }), '项额外键非枚举');

  // 数组：只能有连续下标与 length；附键、symbol、空洞、访问器都拒绝。
  const itemsExtra = [{ ...good }];
  itemsExtra.note = 'x';
  assertCannot(makeReport({ items: itemsExtra, sameLineCount: 0 }), 'items 附键');
  const itemsSymbol = [{ ...good }];
  itemsSymbol[Symbol('x')] = 1;
  assertCannot(makeReport({ items: itemsSymbol, sameLineCount: 0 }), 'items symbol');
  const sparseItems = [];
  sparseItems.length = 1;
  assertCannot(makeReport({ items: sparseItems, sameLineCount: 0 }), 'items 空洞');

  const laterExtra = [6];
  laterExtra.note = 'x';
  assertCannot(makeReport({ items: [{ ...good, laterOrders: laterExtra }], sameLineCount: 0 }), 'laterOrders 附键');
  const laterSparse = [6, , 8];
  assertCannot(makeReport({ items: [{ ...good, laterOrders: laterSparse }], sameLineCount: 0 }), 'laterOrders 空洞');
  const laterSymbol = [6];
  laterSymbol[Symbol('x')] = 1;
  assertCannot(makeReport({ items: [{ ...good, laterOrders: laterSymbol }], sameLineCount: 0 }), 'laterOrders symbol');

  const reviewExtra = makeReport();
  reviewExtra.reviewOrders.note = 'x';
  assertCannot(reviewExtra, 'reviewOrders 附键');
  assertCannot(makeReport({ reviewOrders: [6, , 8, 9] }), 'reviewOrders 空洞');
  const reviewSymbol = makeReport();
  reviewSymbol.reviewOrders[Symbol('x')] = 1;
  assertCannot(reviewSymbol, 'reviewOrders symbol');
});

test('异常 getter 与访问器不触发、不抛出，结果统一无法确认', () => {
  let topReads = 0;
  const top = makeReport();
  Object.defineProperty(top, 'changed', {
    enumerable: true, configurable: true,
    get() { topReads += 1; throw new Error('SECRET-GETTER-1'); },
  });
  assertCannot(top, '顶层抛错 getter');
  assert.equal(topReads, 0, '读取描述符不得触发顶层 getter');

  let okReads = 0;
  const topOk = makeReport();
  Object.defineProperty(topOk, 'ok', {
    enumerable: true, configurable: true,
    get() { okReads += 1; return true; },
  });
  assertCannot(topOk, '顶层返回合法值的 getter');
  assert.equal(okReads, 0);

  let itemReads = 0;
  const itemGetter = makeReport();
  Object.defineProperty(itemGetter.items[0], 'beforeLine', {
    enumerable: true, configurable: true,
    get() { itemReads += 1; return 4; },
  });
  assertCannot(itemGetter, '项 getter');
  assert.equal(itemReads, 0);

  let elementReads = 0;
  const elementGetter = makeReport();
  Object.defineProperty(elementGetter.items, '0', {
    enumerable: true, configurable: true,
    get() { elementReads += 1; return defaultItems()[0]; },
  });
  assertCannot(elementGetter, 'items 元素 getter');
  assert.equal(elementReads, 0);

  let laterReads = 0;
  const laterGetter = makeReport();
  Object.defineProperty(laterGetter.items[0].laterOrders, '0', {
    enumerable: true, configurable: true,
    get() { laterReads += 1; return 6; },
  });
  assertCannot(laterGetter, 'laterOrders 元素 getter');
  assert.equal(laterReads, 0);

  let reviewReads = 0;
  const reviewGetter = makeReport();
  Object.defineProperty(reviewGetter.reviewOrders, '0', {
    enumerable: true, configurable: true,
    get() { reviewReads += 1; return 6; },
  });
  assertCannot(reviewGetter, 'reviewOrders 元素 getter');
  assert.equal(reviewReads, 0);

  let failureReads = 0;
  const failureGetter = { ok: false, code: 'invalid' };
  Object.defineProperty(failureGetter, 'code', {
    enumerable: true, configurable: true,
    get() { failureReads += 1; return 'invalid'; },
  });
  assertCannot(failureGetter, '失败码 getter');
  assert.equal(failureReads, 0);

  let extraReads = 0;
  const failureExtra = { ok: false, code: 'invalid' };
  Object.defineProperty(failureExtra, 'message', {
    enumerable: true, configurable: true,
    get() { extraReads += 1; throw new Error('SECRET-GETTER-2'); },
  });
  assertCannot(failureExtra, '失败附带 getter');
  assert.equal(extraReads, 0);

  // 代理：只经描述符读取，不触发 get 陷阱；描述符陷阱抛错时统一无法确认且不抛出。
  let proxyGets = 0;
  const gettingProxy = new Proxy(makeReport(), {
    get() { proxyGets += 1; throw new Error('SECRET-PROXY-GET'); },
  });
  assert.deepEqual(renderRevisionReport(gettingProxy), renderRevisionReport(makeReport()), '描述符有效时按数据渲染，不调用 get');
  assert.equal(proxyGets, 0, '不得触发代理 get 陷阱');
  assertCannot(new Proxy(makeReport(), {
    ownKeys() { throw new Error('SECRET-PROXY-KEYS'); },
  }), 'ownKeys 抛错的代理');
  assertCannot(new Proxy(makeReport(), {
    getOwnPropertyDescriptor() { throw new Error('SECRET-PROXY-DESC'); },
  }), 'getOwnPropertyDescriptor 抛错的代理');
});

test('输入只读且可冻结、空原型与任意键序也可用，重复调用结果一致', () => {
  const value = makeReport({
    sameLineCount: 1,
    items: [
      { kind: 'acquired', state: 'unique_again', beforeLine: 2, afterLine: 5, laterOrders: [7, 9] },
      { kind: 'holder', state: 'removed', beforeLine: 4, afterLine: null, laterOrders: [6] },
      { kind: 'cause_link', state: 'linked', beforeLine: null, afterLine: null, laterOrders: [8] },
    ],
  });
  const snapshot = structuredClone(value);
  deepFreeze(value);
  const first = renderRevisionReport(value);
  assert.equal(first.length, 1);
  assert.deepEqual(value, snapshot, '不得修改输入');
  const expectedText = first[0].text;
  first[0].text = '被改写';
  first.push({ type: 'text', text: '被追加' });
  const second = renderRevisionReport(value);
  assert.equal(second.length, 1);
  assert.equal(second[0].text, expectedText);
  assert.deepEqual(value, snapshot);
  const again = renderRevisionReport(value);
  assert.equal(again[0].text, second[0].text);
  assert.notStrictEqual(again, second);

  const reordered = Object.fromEntries(Object.entries(makeReport()).reverse());
  assert.equal(textOf(reordered), textOf(makeReport()));
  const nullProto = Object.assign(Object.create(null), makeReport());
  assert.equal(textOf(nullProto), textOf(makeReport()));
  assert.equal(textOf(Object.freeze({ ok: false, code: 'limit' })), FAILURE_EXPECTED.limit);
});
