/**
 * D 线｜0.2.44 普通预览依据：兑现依据对照。
 *
 * 直接导入局部编译后的 dist 模块；全部使用合成编号（P01/P02/P03/P04）与自造句子，
 * 不读取附件、真实作品或工作区外路径。前半部分核对 compareFulfillment 的字面规则；
 * 最后两条通过既有 tests/support/d-promise-basis.mjs 的 probePromise 观察真实产品查询。
 * 对照只说明两条依据原句是否相同，不证明也不否定实际兑现。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as fulfillmentModule from '../dist/domain/preview-fulfillment.js';
import { probePromise } from './support/d-promise-basis.mjs';

const { compareFulfillment } = fulfillmentModule;

const OPEN_QUOTE = 'P01对P02说：“我把K7送来。”';
const DELIVERY_QUOTE = 'P02收下了K7。';
const OTHER_QUOTE = 'P02说：“K7先放你那里。”';

/** 四条身份字段（合成编号与内容）。 */
const IDENTITY = Object.freeze({
  kind: 'promise',
  promiseKind: 'promise',
  promisor: 'P01',
  promisee: 'P02',
  content: '交付K7',
});

/** 一条尚未结清的许诺/待办；默认不带 status（视为 open），不带 recordId。 */
function openPromise(overrides = {}) {
  return { ...IDENTITY, basisQuote: OPEN_QUOTE, ...overrides };
}

/** 一条已兑现提案；默认依据为交付句，不带 recordId。 */
function fulfilledPromise(overrides = {}) {
  return { ...IDENTITY, status: 'fulfilled', basisQuote: DELIVERY_QUOTE, ...overrides };
}

/** 复制并删掉指定键，用来构造真正“缺字段”的候选。 */
function without(proposal, ...keys) {
  const copy = { ...proposal };
  for (const key of keys) delete copy[key];
  return copy;
}

/** 递归冻结：纯函数若试图改写输入，在 ESM 严格模式下会直接抛错。 */
function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

// ---------------------------------------------------------------------------
// 字面对照规则
// ---------------------------------------------------------------------------

test('P02-D01 命名导出且无默认导出；同引对照只返回两项，冻结输入不被改写', () => {
  assert.deepEqual(Object.keys(fulfillmentModule).sort(), ['compareFulfillment']);
  assert.equal('default' in fulfillmentModule, false, '不得有默认导出');
  assert.equal(typeof compareFulfillment, 'function');

  const plan = deepFreeze([openPromise(), fulfilledPromise({ basisQuote: OPEN_QUOTE })]);
  const before = JSON.stringify(plan);
  const clone = structuredClone(plan);

  const result = compareFulfillment(plan, 1);
  assert.deepEqual(result, { comparison: 'same_quote', openIndex: 0 });
  assert.deepEqual(Object.keys(result).sort(), ['comparison', 'openIndex'], '只给字面对照，不附带兑现判定');
  assert.equal('fulfilled' in result, false);

  assert.equal(JSON.stringify(plan), before);
  assert.deepEqual(plan, clone);
});

test('P02-D02 异引对照；openIndex 是原数组下标，holding 与无关许诺不重排、不参与', () => {
  const plan = [
    { kind: 'holding', subject: 'K7', state: 'P01保管', basisQuote: OPEN_QUOTE },
    openPromise(),
    { kind: 'holding', subject: 'K7', state: '交接中', basisQuote: DELIVERY_QUOTE },
    fulfilledPromise(),
  ];
  // 下标 3 的兑现提案对应下标 1 的许诺；两条 holding 都不参与，也不改变原下标。
  assert.deepEqual(compareFulfillment(plan, 3), { comparison: 'different_quote', openIndex: 1 });
  assert.deepEqual(compareFulfillment(plan, 0), { comparison: 'unpaired', openIndex: null }, 'holding 不是对照目标');

  // 前面再加无关承诺与持有项：只按四字段匹配，openIndex 仍为原数组下标。
  const longer = [
    { kind: 'holding', subject: 'K8', state: '在码头', basisQuote: OTHER_QUOTE },
    openPromise({ promisor: 'P03', promisee: 'P04', content: '交付K8', basisQuote: OTHER_QUOTE }),
    openPromise(),
    { kind: 'holding', subject: 'K7', state: '已交出', basisQuote: DELIVERY_QUOTE },
    fulfilledPromise({ basisQuote: ` ${DELIVERY_QUOTE} ` }),
  ];
  assert.deepEqual(compareFulfillment(longer, 4), { comparison: 'different_quote', openIndex: 2 });
});

test('P02-D03 同文换人或互换双方不配对：内容相同不代替四字段一致', () => {
  // 同一内容、同一句依据，只换承诺人。
  assert.deepEqual(compareFulfillment([
    openPromise(),
    fulfilledPromise({ promisor: 'P03', basisQuote: OPEN_QUOTE }),
  ], 1), { comparison: 'unpaired', openIndex: null });

  // 只换受诺人。
  assert.deepEqual(compareFulfillment([
    openPromise(),
    fulfilledPromise({ promisee: 'P03', basisQuote: OPEN_QUOTE }),
  ], 1), { comparison: 'unpaired', openIndex: null });

  // 双方对调。
  assert.deepEqual(compareFulfillment([
    openPromise({ promisor: 'P01', promisee: 'P02' }),
    fulfilledPromise({ promisor: 'P02', promisee: 'P01', basisQuote: OPEN_QUOTE }),
  ], 1), { comparison: 'unpaired', openIndex: null });

  // 对照：四字段一致（仅留白不同）时同引可配对，说明上面确实由身份不同导致。
  assert.deepEqual(compareFulfillment([
    openPromise({ promisor: 'P03', promisee: 'P04', content: '交付K8', basisQuote: OTHER_QUOTE }),
    fulfilledPromise({ promisor: ' P03 ', promisee: 'P04 ', content: ' 交付K8 ', basisQuote: OTHER_QUOTE }),
  ], 1), { comparison: 'same_quote', openIndex: 0 });
});

test('P02-D04 assignment 与 promise 分开匹配；目标类型枚举严格', () => {
  // assignment 对 assignment，异引。
  assert.deepEqual(compareFulfillment([
    openPromise({ promiseKind: 'assignment' }),
    fulfilledPromise({ promiseKind: 'assignment' }),
  ], 1), { comparison: 'different_quote', openIndex: 0 });

  // assignment 对 assignment，同引。
  assert.deepEqual(compareFulfillment([
    openPromise({ promiseKind: 'assignment' }),
    fulfilledPromise({ promiseKind: 'assignment', basisQuote: OPEN_QUOTE }),
  ], 1), { comparison: 'same_quote', openIndex: 0 });

  // promise 与 assignment 互不配对，即使双方、内容、引文相同。
  assert.deepEqual(compareFulfillment([
    openPromise(),
    fulfilledPromise({ promiseKind: 'assignment', basisQuote: OPEN_QUOTE }),
  ], 1), { comparison: 'unpaired', openIndex: null });
  assert.deepEqual(compareFulfillment([
    openPromise({ promiseKind: 'assignment' }),
    fulfilledPromise({ basisQuote: OPEN_QUOTE }),
  ], 1), { comparison: 'unpaired', openIndex: null });

  // 目标缺 promiseKind、取非法值或带空白都不算合法枚举（不 trim 目标类型）。
  assert.deepEqual(compareFulfillment([
    openPromise(),
    without(fulfilledPromise({ basisQuote: OPEN_QUOTE }), 'promiseKind'),
  ], 1), { comparison: 'unpaired', openIndex: null });
  assert.deepEqual(compareFulfillment([
    openPromise(),
    fulfilledPromise({ promiseKind: 'vow', basisQuote: OPEN_QUOTE }),
  ], 1), { comparison: 'unpaired', openIndex: null });
  assert.deepEqual(compareFulfillment([
    openPromise(),
    fulfilledPromise({ promiseKind: ' promise ', basisQuote: OPEN_QUOTE }),
  ], 1), { comparison: 'unpaired', openIndex: null });

  // 前项缺 promiseKind 时不构成候选；即使目标合法也不配对。
  assert.deepEqual(compareFulfillment([
    without(openPromise(), 'promiseKind'),
    fulfilledPromise({ basisQuote: OPEN_QUOTE }),
  ], 1), { comparison: 'unpaired', openIndex: null });
});

test('P02-D05 跨章 recordId：带有效 ID 的目标不算新许诺，带 ID 前项只计数不作对照', () => {
  // 目标带有效 recordId：这是更新旧记录，不是本计划里的新许诺；即使前面有同四字段项也不配。
  assert.deepEqual(compareFulfillment([
    openPromise(),
    fulfilledPromise({ recordId: 'promise-ch-001', basisQuote: OPEN_QUOTE }),
  ], 1), { comparison: 'unpaired', openIndex: null });
  assert.deepEqual(compareFulfillment([
    fulfilledPromise({ recordId: 'promise-ch-001' }),
  ], 0), { comparison: 'unpaired', openIndex: null });
  // 前后带空白的非空字符串仍是有效 ID。
  assert.deepEqual(compareFulfillment([
    openPromise(),
    fulfilledPromise({ recordId: '  promise-ch-001  ', basisQuote: OPEN_QUOTE }),
  ], 1), { comparison: 'unpaired', openIndex: null });

  // 纯空白、空字符串、非字符串 recordId 都视为没有有效 ID，可正常对照。
  assert.deepEqual(compareFulfillment([
    openPromise(),
    fulfilledPromise({ recordId: '   ', basisQuote: OPEN_QUOTE }),
  ], 1), { comparison: 'same_quote', openIndex: 0 });
  assert.deepEqual(compareFulfillment([
    openPromise({ recordId: '\t\n ' }),
    fulfilledPromise({ recordId: '', basisQuote: DELIVERY_QUOTE }),
  ], 1), { comparison: 'different_quote', openIndex: 0 });
  assert.deepEqual(compareFulfillment([
    openPromise(),
    fulfilledPromise({ recordId: 0, basisQuote: OPEN_QUOTE }),
  ], 1), { comparison: 'same_quote', openIndex: 0 });

  // 前项带有效 recordId：只计入同四字段前项数，自己不能作为对照对象。
  assert.deepEqual(compareFulfillment([
    openPromise({ recordId: 'promise-ch-000' }),
    fulfilledPromise({ basisQuote: OPEN_QUOTE }),
  ], 1), { comparison: 'unpaired', openIndex: null });

  // 带 ID 的前项与另一条无 ID 的 open 同时存在：两条都计数，歧义不配。
  assert.deepEqual(compareFulfillment([
    openPromise({ recordId: 'promise-ch-000' }),
    openPromise(),
    fulfilledPromise({ basisQuote: OPEN_QUOTE }),
  ], 2), { comparison: 'unpaired', openIndex: null });
});

test('P02-D06 歧义多项与顺序：先前结清也计数，不按最后一个猜，只看 index 之前', () => {
  // 两条 open：歧义。
  assert.deepEqual(compareFulfillment([
    openPromise(),
    openPromise(),
    fulfilledPromise({ basisQuote: OPEN_QUOTE }),
  ], 2), { comparison: 'unpaired', openIndex: null });

  // 先前结清项也计入同四字段前项数目；即使后面还有一条 open，也不按最后一条猜。
  assert.deepEqual(compareFulfillment([
    fulfilledPromise({ basisQuote: OPEN_QUOTE }),
    openPromise(),
    fulfilledPromise({ basisQuote: OPEN_QUOTE }),
  ], 2), { comparison: 'unpaired', openIndex: null });

  // 顺序相反也歧义。
  assert.deepEqual(compareFulfillment([
    openPromise(),
    fulfilledPromise({ basisQuote: OPEN_QUOTE }),
    fulfilledPromise({ basisQuote: OPEN_QUOTE }),
  ], 2), { comparison: 'unpaired', openIndex: null });

  // 只有后项、没有前项：不配；前项之后多出的同字段项不影响已唯一的前项。
  assert.deepEqual(compareFulfillment([
    fulfilledPromise({ basisQuote: OPEN_QUOTE }),
    openPromise(),
  ], 0), { comparison: 'unpaired', openIndex: null });
  assert.deepEqual(compareFulfillment([
    openPromise(),
    fulfilledPromise({ basisQuote: OPEN_QUOTE }),
    openPromise(),
  ], 1), { comparison: 'same_quote', openIndex: 0 });

  // 不匹配的前项不计数：唯一匹配前项仍在原下标。
  assert.deepEqual(compareFulfillment([
    openPromise({ content: '交付K8', basisQuote: OTHER_QUOTE }),
    openPromise({ promisor: 'P03', basisQuote: OTHER_QUOTE }),
    openPromise(),
    fulfilledPromise(),
  ], 3), { comparison: 'different_quote', openIndex: 2 });

  // 两条不匹配前项加两条匹配前项：仍然歧义。
  assert.deepEqual(compareFulfillment([
    openPromise(),
    openPromise({ content: '交付K8' }),
    openPromise({ promisee: 'P03' }),
    openPromise(),
    fulfilledPromise(),
  ], 4), { comparison: 'unpaired', openIndex: null });
});

test('P02-D07 未提案或目标不合资格：无 fulfilled、错 kind/status、缺字段/缺依据', () => {
  // 空计划、只有 open 许诺、只有 fulfilled 而无前项。
  assert.deepEqual(compareFulfillment(Object.freeze([]), 0), { comparison: 'unpaired', openIndex: null });
  assert.deepEqual(compareFulfillment([openPromise()], 0), { comparison: 'unpaired', openIndex: null });
  assert.deepEqual(compareFulfillment([fulfilledPromise()], 0), { comparison: 'unpaired', openIndex: null });

  // 目标不是 fulfilled：open/broken/waived 均不配。
  for (const status of ['open', 'broken', 'waived']) {
    assert.deepEqual(compareFulfillment([
      openPromise(),
      openPromise({ status, basisQuote: OPEN_QUOTE }),
    ], 1), { comparison: 'unpaired', openIndex: null }, `目标 status=${status}`);
  }

  // 目标不是 promise：holding 或 kind 缺省。
  assert.deepEqual(compareFulfillment([
    openPromise(),
    { kind: 'holding', subject: 'K7', state: '已交付', status: 'fulfilled', basisQuote: OPEN_QUOTE },
  ], 1), { comparison: 'unpaired', openIndex: null });
  assert.deepEqual(compareFulfillment([
    openPromise(),
    without(fulfilledPromise({ basisQuote: OPEN_QUOTE }), 'kind'),
  ], 1), { comparison: 'unpaired', openIndex: null });

  // 目标四字段缺项 / 纯空白 / 非字符串：逐项失败。
  const missingFieldCases = [
    ['promisor 缺失', without(fulfilledPromise({ basisQuote: OPEN_QUOTE }), 'promisor')],
    ['promisor 空白', fulfilledPromise({ promisor: '  \t', basisQuote: OPEN_QUOTE })],
    ['promisee 缺失', without(fulfilledPromise({ basisQuote: OPEN_QUOTE }), 'promisee')],
    ['promisee 空串', fulfilledPromise({ promisee: '', basisQuote: OPEN_QUOTE })],
    ['content 缺失', without(fulfilledPromise({ basisQuote: OPEN_QUOTE }), 'content')],
    ['content 纯空白', fulfilledPromise({ content: ' \n ', basisQuote: OPEN_QUOTE })],
    ['content 非字符串', fulfilledPromise({ content: 42, basisQuote: OPEN_QUOTE })],
  ];
  for (const [label, target] of missingFieldCases) {
    assert.deepEqual(compareFulfillment([openPromise(), target], 1), { comparison: 'unpaired', openIndex: null }, label);
  }

  // 目标 basisQuote 缺失 / 纯空白 / 非字符串。
  const missingBasisCases = [
    ['basisQuote 缺失', without(fulfilledPromise(), 'basisQuote')],
    ['basisQuote 空白', fulfilledPromise({ basisQuote: ' \t ' })],
    ['basisQuote 非字符串', fulfilledPromise({ basisQuote: null })],
  ];
  for (const [label, target] of missingBasisCases) {
    assert.deepEqual(compareFulfillment([openPromise(), target], 1), { comparison: 'unpaired', openIndex: null }, label);
  }
});

test('P02-D08 唯一前项不合资格：已结清、食言、免除、缺依据；缺依据仍计入歧义数', () => {
  // 唯一前项已结清。
  assert.deepEqual(compareFulfillment([
    fulfilledPromise({ basisQuote: OPEN_QUOTE }),
    fulfilledPromise({ basisQuote: OPEN_QUOTE }),
  ], 1), { comparison: 'unpaired', openIndex: null });

  // 唯一前项 broken / waived：既不是缺省，也不是 open。
  for (const status of ['broken', 'waived']) {
    assert.deepEqual(compareFulfillment([
      openPromise({ status }),
      fulfilledPromise({ basisQuote: OPEN_QUOTE }),
    ], 1), { comparison: 'unpaired', openIndex: null }, `前项 status=${status}`);
  }

  // 唯一前项缺依据 / 纯空白 / 非字符串：不配。
  for (const [label, basisQuote] of [['缺失', undefined], ['空白', '  \n '], ['非字符串', 7]]) {
    const candidate = basisQuote === undefined
      ? without(openPromise(), 'basisQuote')
      : openPromise({ basisQuote });
    assert.deepEqual(compareFulfillment([candidate, fulfilledPromise()], 1), {
      comparison: 'unpaired', openIndex: null,
    }, label);
  }

  // 缺依据的前项仍计入同四字段前项数：它与另一条 open 并列时是歧义，不配后一条。
  assert.deepEqual(compareFulfillment([
    without(openPromise(), 'basisQuote'),
    openPromise(),
    fulfilledPromise({ basisQuote: OPEN_QUOTE }),
  ], 2), { comparison: 'unpaired', openIndex: null });
  assert.deepEqual(compareFulfillment([
    openPromise({ basisQuote: '   ' }),
    openPromise(),
    fulfilledPromise(),
  ], 2), { comparison: 'unpaired', openIndex: null });
});

test('P02-D09 越界、非整数与非法 index 一律 unpaired，且不改写输入', () => {
  const plan = deepFreeze([openPromise(), fulfilledPromise({ basisQuote: OPEN_QUOTE })]);
  const before = JSON.stringify(plan);
  const invalidIndexes = [
    -1, -0.5, 0.5, 1.5, 2, 3, 99, 2 ** 53,
    NaN, Infinity, -Infinity,
    '1', null, undefined, {}, [1], true, 1n,
  ];
  for (const index of invalidIndexes) {
    assert.deepEqual(
      compareFulfillment(plan, index),
      { comparison: 'unpaired', openIndex: null },
      `非法 index=${String(index)}`,
    );
  }
  // 合法 0/1 正常；-0 等同 0，但下标 0 是 open 许诺而非 fulfilled 目标，仍不配。
  assert.deepEqual(compareFulfillment(plan, 1), { comparison: 'same_quote', openIndex: 0 });
  assert.deepEqual(compareFulfillment(plan, -0), { comparison: 'unpaired', openIndex: null });
  assert.equal(JSON.stringify(plan), before);
});

test('P02-D10 身份按四字段逐项比较：不按子串、不拼复合键，note/doneBy/terms 与 basisQuote 不作身份', () => {
  // 内容只是前缀 / 子串：不配。
  assert.deepEqual(compareFulfillment([
    openPromise(),
    fulfilledPromise({ content: '交付K7并附清单', basisQuote: OPEN_QUOTE }),
  ], 1), { comparison: 'unpaired', openIndex: null });
  assert.deepEqual(compareFulfillment([
    openPromise({ content: '交付K7' }),
    fulfilledPromise({ content: '交付', basisQuote: OPEN_QUOTE }),
  ], 1), { comparison: 'unpaired', openIndex: null });

  // 人物编号相近或加后缀：不配。
  assert.deepEqual(compareFulfillment([
    openPromise(),
    fulfilledPromise({ promisor: 'P010', basisQuote: OPEN_QUOTE }),
  ], 1), { comparison: 'unpaired', openIndex: null });
  assert.deepEqual(compareFulfillment([
    openPromise(),
    fulfilledPromise({ promisee: 'P02（代收）', basisQuote: OPEN_QUOTE }),
  ], 1), { comparison: 'unpaired', openIndex: null });

  // 若把四字段拼成 'promise|promisor|promisee|content'，下面两条会碰撞；逐项比较则双方都不同。
  assert.deepEqual(compareFulfillment([
    openPromise({ promisor: 'P01', promisee: 'P02|P03', content: '交付K7' }),
    fulfilledPromise({ promisor: 'P01|P02', promisee: 'P03', content: '交付K7', basisQuote: OPEN_QUOTE }),
  ], 1), { comparison: 'unpaired', openIndex: null });

  // 若直接拼接字段（无分隔符）也会碰撞：'P0'+'1P02' 与 'P01'+'P02' 同为 'P01P02'。
  assert.deepEqual(compareFulfillment([
    openPromise({ promisor: 'P0', promisee: '1P02', content: '交付K7' }),
    fulfilledPromise({ promisor: 'P01', promisee: 'P02', content: '交付K7', basisQuote: OPEN_QUOTE }),
  ], 1), { comparison: 'unpaired', openIndex: null });

  // note/doneBy/terms 不是匹配键：这些字段不同仍按四字段配对。
  assert.deepEqual(compareFulfillment([
    openPromise({ terms: '明天', note: '旧备注', doneBy: 'P03' }),
    fulfilledPromise({ terms: '后天', note: '新备注', doneBy: 'P04' }),
  ], 1), { comparison: 'different_quote', openIndex: 0 });

  // basisQuote 不作身份：前项依据句子与目标不同仍能配对，差异只体现为 different_quote。
  assert.deepEqual(compareFulfillment([
    openPromise({ basisQuote: 'P01在心里盘算K7。' }),
    fulfilledPromise(),
  ], 1), { comparison: 'different_quote', openIndex: 0 });

  // 四字段首尾空白（含 promiseKind）不影响身份；依据只 trim 后严格比较。
  assert.deepEqual(compareFulfillment([
    openPromise({
      promiseKind: ' assignment ',
      promisor: '  P01  ',
      promisee: 'P02\t',
      content: ' 交付K7 ',
      basisQuote: ` ${OPEN_QUOTE} `,
    }),
    fulfilledPromise({
      promiseKind: 'assignment',
      promisor: 'P01',
      promisee: ' P02',
      content: '交付K7',
      basisQuote: OPEN_QUOTE,
    }),
  ], 1), { comparison: 'same_quote', openIndex: 0 });

  // 依据严格比较：仅差句末标点也不算同一句（不是子串匹配）。
  assert.deepEqual(compareFulfillment([
    openPromise({ basisQuote: 'P02收下了K7' }),
    fulfilledPromise({ basisQuote: 'P02收下了K7。' }),
  ], 1), { comparison: 'different_quote', openIndex: 0 });
});

test('P02-D11 冻结输入不被改写；重复调用结果稳定且返回独立结果对象', () => {
  const plan = deepFreeze([
    { kind: 'holding', subject: 'K7', state: '在码头', basisQuote: OPEN_QUOTE },
    openPromise({ promisor: '  P01  ', promisee: ' P02', content: ' 交付K7 ' }),
    openPromise({ content: '交付K8', basisQuote: OTHER_QUOTE }),
    fulfilledPromise({ promisor: 'P01', promisee: 'P02', content: '交付K7', basisQuote: ` ${DELIVERY_QUOTE} ` }),
    fulfilledPromise({ recordId: 'promise-ch-001', basisQuote: OPEN_QUOTE }),
  ]);
  const before = JSON.stringify(plan);
  const clone = structuredClone(plan);

  const first = compareFulfillment(plan, 3);
  assert.deepEqual(first, { comparison: 'different_quote', openIndex: 1 });
  const second = compareFulfillment(plan, 3);
  assert.deepEqual(second, first);
  assert.notEqual(second, first, '每次调用返回独立结果对象，调用方改写不会污染后续结果');

  assert.deepEqual(compareFulfillment(plan, 0), { comparison: 'unpaired', openIndex: null });
  assert.deepEqual(compareFulfillment(plan, 2), { comparison: 'unpaired', openIndex: null });
  assert.deepEqual(compareFulfillment(plan, 4), { comparison: 'unpaired', openIndex: null });

  assert.equal(JSON.stringify(plan), before);
  assert.deepEqual(plan, clone);
  assert.equal(plan[1].promisor, '  P01  ', '不得就地 trim 输入');
  assert.equal(plan[3].basisQuote, ` ${DELIVERY_QUOTE} `, '不得就地 trim 依据');
});

// ---------------------------------------------------------------------------
// 与既有 promise 依据追踪辅助的真实观察
// ---------------------------------------------------------------------------

const PROBE_CONTENT = IDENTITY.content;
const PROBE_OPEN_TEXT = `P01在码头等P02。\n${OPEN_QUOTE}`;
const PROBE_DONE_TEXT = `P01在码头等P02。\n${OPEN_QUOTE}\n\n${DELIVERY_QUOTE}`;

test('P02-D12 probePromise 只承诺（无 settled）：查询取到 open 与待办 1，未提案 fulfilled 时不产生对照', async () => {
  const input = Object.freeze({ text: PROBE_OPEN_TEXT, content: PROBE_CONTENT, opened: OPEN_QUOTE });
  const before = JSON.stringify(input);
  const observed = await probePromise(input);
  assert.equal(JSON.stringify(input), before, 'probePromise 不得改写冻结输入');
  assert.equal(PROBE_OPEN_TEXT.includes(DELIVERY_QUOTE), false, '夹具前提：只承诺稿里没有交付句');

  // 真实查询投影观察到：状态仍 open、待办 1，来源与处理都只核到依据原句。
  assert.deepEqual(observed, {
    planOk: true,
    code: null,
    status: 'open',
    latestBasis: OPEN_QUOTE,
    sourceStatus: 'verified',
    statusReview: 'verified',
    pending: 1,
  });
  assert.equal(observed.pending, 1, '只承诺时待办未清零');
  assert.equal(observed.latestBasis, OPEN_QUOTE);

  // 同一计划的 stateChanges 只有一条 open 许诺，没有 fulfilled 目标可对照。
  assert.deepEqual(compareFulfillment([openPromise()], 0), { comparison: 'unpaired', openIndex: null });
});

test('P02-D13 probePromise 有实际交付（settled）：fulfilled 与待办 0；同引结清同样 fulfilled/待办 0，待办清零不是证明', async () => {
  assert.equal(PROBE_DONE_TEXT.includes(DELIVERY_QUOTE), true, '夹具前提：交付稿含交付句');
  assert.equal(PROBE_DONE_TEXT.includes(OPEN_QUOTE), true);

  // 1) 后文确有交付动作，再以交付句申请结清。
  const actualInput = Object.freeze({
    text: PROBE_DONE_TEXT,
    content: PROBE_CONTENT,
    opened: OPEN_QUOTE,
    settled: DELIVERY_QUOTE,
  });
  const actualBefore = JSON.stringify(actualInput);
  const actual = await probePromise(actualInput);
  assert.equal(JSON.stringify(actualInput), actualBefore, 'probePromise 不得改写冻结输入');
  assert.deepEqual(actual, {
    planOk: true,
    code: null,
    status: 'fulfilled',
    latestBasis: DELIVERY_QUOTE,
    sourceStatus: 'verified',
    statusReview: 'verified',
    pending: 0,
  });

  // 2) 对照：把许诺原句本身当作结清依据（同引），当前产品同样记为 fulfilled、待办清零。
  const sameQuoteInput = Object.freeze({
    text: PROBE_OPEN_TEXT,
    content: PROBE_CONTENT,
    opened: OPEN_QUOTE,
    settled: OPEN_QUOTE,
  });
  const sameQuoteBefore = JSON.stringify(sameQuoteInput);
  const sameQuote = await probePromise(sameQuoteInput);
  assert.equal(JSON.stringify(sameQuoteInput), sameQuoteBefore, 'probePromise 不得改写冻结输入');
  assert.deepEqual(sameQuote, {
    planOk: true,
    code: null,
    status: 'fulfilled',
    latestBasis: OPEN_QUOTE,
    sourceStatus: 'verified',
    statusReview: 'verified',
    pending: 0,
  });

  // 两次结清在状态、待办、来源核验上完全相同，只有依据原句不同；
  // 所以 status='fulfilled' / pending=0 不能当作“实际交付已发生”的证明。
  assert.equal(actual.status, sameQuote.status);
  assert.equal(actual.pending, 0);
  assert.equal(sameQuote.pending, 0);
  assert.equal(actual.sourceStatus, sameQuote.sourceStatus);
  assert.equal(actual.statusReview, sameQuote.statusReview);
  assert.notEqual(actual.latestBasis, sameQuote.latestBasis);

  // 对照函数只区分两条依据原句是否相同；两种情况下可比的都是下标 0 的 open 许诺。
  assert.deepEqual(compareFulfillment([
    openPromise(),
    fulfilledPromise({ basisQuote: DELIVERY_QUOTE }),
  ], 1), { comparison: 'different_quote', openIndex: 0 });
  assert.deepEqual(compareFulfillment([
    openPromise(),
    fulfilledPromise({ basisQuote: OPEN_QUOTE }),
  ], 1), { comparison: 'same_quote', openIndex: 0 });
});
