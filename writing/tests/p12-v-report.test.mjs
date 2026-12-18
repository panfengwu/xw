/**
 * 并行 12｜V 回看清单投影：projectRevisionReport 的真实行为测试。
 *
 * 只用本文件自造的短合成材料（短句、短人名、合成索引/台账）；不读取任务附件、
 * 真实作品、真实会话、凭据、其它工作树或验收材料。除模块直接测试外，至少三次
 * 使用真实 previewRevisionImpact（真实临时夹具、真实读取与 SHA-256、真实四线）
 * 的返回再交给 V 投影。
 *
 * 覆盖：编号示例向量、全同折叠、空清单、台账缺失、原因链接、移位、未核、
 * changed:false 限制、单项/合计/items 上限（折叠前全量计数）、漏登与多余字段、
 * 异支越界、坏行号/枚举、访问器不触发、冻结与空原型、数组空洞/附键/符号键、
 * 同文多人不合并、深拷贝新引用、五种失败码透传与坏失败结构、真实 preview 返回。
 */

import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { createFixture } from './support/fixtures.mjs';
import { projectRevisionReport } from '../dist/domain/revision-report.js';
import { previewRevisionImpact } from '../dist/application/revision-preview.js';

const INDEX_REL = '.writing/project.json';
const LEDGER_REL = '.writing/plotline-ledger.json';
const OLD_REV = `sha256:${'0'.repeat(64)}`;

const REPORT_KEYS = ['ok', 'order', 'throughOrder', 'editLine', 'changed', 'ledger', 'sameLineCount', 'items', 'reviewOrders'];
const ITEM_KEYS = ['kind', 'state', 'beforeLine', 'afterLine', 'laterOrders'];

function item(kind, state, beforeLine, afterLine, laterOrders = []) {
  return { kind, state, beforeLine, afterLine, laterOrders };
}

function successResult(overrides = {}) {
  return { ok: true, order: 2, changed: true, ledger: 'present', items: [], ...overrides };
}

function wrap(result, throughOrder = 9, editLine = 2) {
  return { result, throughOrder, editLine };
}

function assertInvalid(value) {
  assert.deepEqual(value, { ok: false, code: 'invalid' });
  assert.deepEqual(Object.keys(value), ['ok', 'code']);
}

function assertLimit(value) {
  assert.deepEqual(value, { ok: false, code: 'limit' });
  assert.deepEqual(Object.keys(value), ['ok', 'code']);
}

function assertReportShape(report) {
  assert.deepEqual(Object.keys(report), REPORT_KEYS);
  for (const shown of report.items) {
    assert.deepEqual(Object.keys(shown), ITEM_KEYS);
    assert.equal('at' in shown, false, '显示项不得泄露 at');
  }
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

function toNullPrototype(value) {
  if (Array.isArray(value)) return value.map(toNullPrototype);
  if (value !== null && typeof value === 'object') {
    const copy = Object.create(null);
    for (const [key, child] of Object.entries(value)) copy[key] = toNullPrototype(child);
    return copy;
  }
  return value;
}

const range = count => Array.from({ length: count }, (_, index) => index + 2);

/* ------------------------------------------------------------------ */
/* V01 编号示例向量                                                     */
/* ------------------------------------------------------------------ */

test('V01 编号示例投影：同线唯一项折叠，保留项原序，并集只取显示项', () => {
  const result = successResult({
    items: [
      item('acquired', 'unique_again', 1, 1, [9]),
      item('holder', 'removed', 2, null, [6]),
      item('checkpoint', 'repeated', 3, null, [5, 6]),
      item('cause_link', 'linked', null, null, [4]),
    ],
  });
  const report = projectRevisionReport(wrap(result, 9, 2));
  assert.deepEqual(report, {
    ok: true,
    order: 2,
    throughOrder: 9,
    editLine: 2,
    changed: true,
    ledger: 'present',
    sameLineCount: 1,
    items: [
      item('holder', 'removed', 2, null, [6]),
      item('checkpoint', 'repeated', 3, null, [5, 6]),
      item('cause_link', 'linked', null, null, [4]),
    ],
    reviewOrders: [4, 5, 6],
  });
  assertReportShape(report);
  assert.equal(report.reviewOrders.includes(9), false, '被折叠项关联的第 9 章不得进入回看章序');
});

/* ------------------------------------------------------------------ */
/* V02 全同                                                             */
/* ------------------------------------------------------------------ */

test('V02 全同：同线 unique_again 全部折叠计数，不显示也不进 reviewOrders', () => {
  const result = successResult({
    order: 3,
    changed: false,
    items: [
      item('acquired', 'unique_again', 1, 1, [5]),
      item('knowledge_update', 'unique_again', 2, 2, [6]),
      item('holder', 'unique_again', 3, 3, [7]),
      item('checkpoint', 'unique_again', 4, 4, [8]),
    ],
  });
  const report = projectRevisionReport(wrap(result, 9, 2));
  assert.deepEqual(report, {
    ok: true,
    order: 3,
    throughOrder: 9,
    editLine: 2,
    changed: false,
    ledger: 'present',
    sameLineCount: 4,
    items: [],
    reviewOrders: [],
  });
  assertReportShape(report);
});

/* ------------------------------------------------------------------ */
/* V03 无记录/空清单                                                    */
/* ------------------------------------------------------------------ */

test('V03 无记录：空 items 仍给固定九键与空并集，order 可等于 throughOrder', () => {
  for (const changed of [true, false]) {
    for (const ledger of ['absent', 'present']) {
      const result = successResult({ order: 4, changed, ledger, items: [] });
      const report = projectRevisionReport(wrap(result, 4, 1));
      assert.deepEqual(report, {
        ok: true,
        order: 4,
        throughOrder: 4,
        editLine: 1,
        changed,
        ledger,
        sameLineCount: 0,
        items: [],
        reviewOrders: [],
      });
      assertReportShape(report);
    }
  }
});

/* ------------------------------------------------------------------ */
/* V04 台账缺失                                                         */
/* ------------------------------------------------------------------ */

test('V04 台账缺失：absent 禁 checkpoint；no-checkpoint 照常折叠，present 时 checkpoint 合法', () => {
  const absent = successResult({
    ledger: 'absent',
    items: [
      item('acquired', 'unique_again', 1, 1, [9]),
      item('holder', 'removed', 2, null, [6]),
      item('cause_link', 'linked', null, null, [4]),
    ],
  });
  const report = projectRevisionReport(wrap(absent));
  assert.deepEqual(report, {
    ok: true,
    order: 2,
    throughOrder: 9,
    editLine: 2,
    changed: true,
    ledger: 'absent',
    sameLineCount: 1,
    items: [
      item('holder', 'removed', 2, null, [6]),
      item('cause_link', 'linked', null, null, [4]),
    ],
    reviewOrders: [4, 6],
  });
  assertReportShape(report);

  for (const checkpoint of [
    item('checkpoint', 'unique_again', 1, 1, []),
    item('checkpoint', 'prior_unverified', null, null, []),
    item('checkpoint', 'removed', 2, null, []),
    item('checkpoint', 'repeated', 2, null, []),
  ]) {
    assertInvalid(projectRevisionReport(wrap(successResult({ ledger: 'absent', items: [checkpoint] }))));
  }

  const present = projectRevisionReport(wrap(successResult({
    ledger: 'present',
    items: [item('checkpoint', 'unique_again', 2, 2, [4])],
  })));
  assert.deepEqual(present, {
    ok: true,
    order: 2,
    throughOrder: 9,
    editLine: 2,
    changed: true,
    ledger: 'present',
    sameLineCount: 1,
    items: [],
    reviewOrders: [],
  });

  for (const ledger of ['unknown', 'absent ', 'Present', null, true]) {
    assertInvalid(projectRevisionReport(wrap(successResult({ ledger, items: [] }))));
  }
});

/* ------------------------------------------------------------------ */
/* V05 原因链接                                                         */
/* ------------------------------------------------------------------ */

test('V05 原因链接：cause_link 与 linked 互为必要，两行号皆 null，保留并计入并集', () => {
  const result = successResult({
    items: [
      item('cause_link', 'linked', null, null, [3, 7]),
      item('cause_link', 'linked', null, null, []),
    ],
  });
  const report = projectRevisionReport(wrap(result));
  assert.deepEqual(report, {
    ok: true,
    order: 2,
    throughOrder: 9,
    editLine: 2,
    changed: true,
    ledger: 'present',
    sameLineCount: 0,
    items: [
      item('cause_link', 'linked', null, null, [3, 7]),
      item('cause_link', 'linked', null, null, []),
    ],
    reviewOrders: [3, 7],
  });
  assertReportShape(report);

  const bad = [
    item('cause_link', 'unique_again', 1, 1, []),
    item('cause_link', 'removed', 2, null, []),
    item('cause_link', 'repeated', 2, null, []),
    item('cause_link', 'prior_unverified', null, null, []),
    item('cause_link', 'linked', 1, null, []),
    item('cause_link', 'linked', null, 2, []),
    item('cause_link', 'linked', 1, 2, []),
  ];
  for (const kind of ['acquired', 'knowledge_update', 'attitude', 'awareness_update', 'holder', 'holding_state', 'promise_start', 'promise_update', 'checkpoint']) {
    bad.push(item(kind, 'linked', null, null, []));
    bad.push(item(kind, 'linked', 1, 1, []));
  }
  for (const badItem of bad) {
    assertInvalid(projectRevisionReport(wrap(successResult({ items: [badItem] }))));
  }
});

/* ------------------------------------------------------------------ */
/* V06 移位、未核与 changed:false                                       */
/* ------------------------------------------------------------------ */

test('V06 移位与未核：不同行 unique_again、prior_unverified 保留；changed:false 只许 linked/未核/同线唯一', () => {
  const shift = item('acquired', 'unique_again', 1, 3, [4]);
  const prior = item('attitude', 'prior_unverified', null, null, [5]);
  const removed = item('holder', 'removed', 2, null, [6]);
  const repeated = item('checkpoint', 'repeated', 3, null, [7]);
  const linked = item('cause_link', 'linked', null, null, [8]);

  const changed = projectRevisionReport(wrap(successResult({
    items: [shift, prior, removed, repeated, linked],
  })));
  assert.deepEqual(changed, {
    ok: true,
    order: 2,
    throughOrder: 9,
    editLine: 2,
    changed: true,
    ledger: 'present',
    sameLineCount: 0,
    items: [shift, prior, removed, repeated, linked],
    reviewOrders: [4, 5, 6, 7, 8],
  });
  assertReportShape(changed);

  // changed:false 允许 linked、prior_unverified 与同线 unique_again（折叠）。
  const onlyAllowed = projectRevisionReport(wrap(successResult({
    changed: false,
    items: [
      linked,
      prior,
      item('acquired', 'unique_again', 2, 2, [9]),
      item('checkpoint', 'unique_again', 3, 3, [4]),
    ],
  })));
  assert.deepEqual(onlyAllowed, {
    ok: true,
    order: 2,
    throughOrder: 9,
    editLine: 2,
    changed: false,
    ledger: 'present',
    sameLineCount: 2,
    items: [linked, prior],
    reviewOrders: [5, 8],
  });

  // changed:false 时 removed/repeated/移位 unique_again 整份拒绝，不挑着显示。
  assertInvalid(projectRevisionReport(wrap(successResult({ changed: false, items: [shift] }))));
  assertInvalid(projectRevisionReport(wrap(successResult({ changed: false, items: [removed] }))));
  assertInvalid(projectRevisionReport(wrap(successResult({ changed: false, items: [repeated] }))));
  assertInvalid(projectRevisionReport(wrap(successResult({
    changed: false,
    items: [linked, prior, removed],
  }))));
  assertInvalid(projectRevisionReport(wrap(successResult({
    changed: false,
    items: [item('holder', 'unique_again', 1, 2, [])],
  }))));

  // changed:false 且仅 linked / prior_unverified：合法保留，仍计入并集。
  assert.deepEqual(projectRevisionReport(wrap(successResult({ changed: false, items: [linked] }), 9, 2)), {
    ok: true,
    order: 2,
    throughOrder: 9,
    editLine: 2,
    changed: false,
    ledger: 'present',
    sameLineCount: 0,
    items: [linked],
    reviewOrders: [8],
  });

  // prior_unverified 与 linked 的两行号必为 null。
  assertInvalid(projectRevisionReport(wrap(successResult({ items: [item('attitude', 'prior_unverified', 1, null, [])] }))));
  assertInvalid(projectRevisionReport(wrap(successResult({ items: [item('attitude', 'prior_unverified', null, 2, [])] }))));
  assertInvalid(projectRevisionReport(wrap(successResult({ items: [item('acquired', 'prior_unverified', 1, 2, [])] }))));
});

/* ------------------------------------------------------------------ */
/* V07 数量上限                                                         */
/* ------------------------------------------------------------------ */

test('V07 条数上限：单项 64、合计 1024、items 256；折叠前全量计数，超限一律 limit', () => {
  const exact64 = range(64);

  // 单项 64 合法，65 超限。
  const ok64 = projectRevisionReport(wrap(successResult({
    order: 1,
    items: [item('holder', 'removed', 2, null, exact64)],
  }), 100, 1));
  assert.equal(ok64.ok, true);
  assert.deepEqual(ok64.items[0].laterOrders, exact64);
  assert.deepEqual(ok64.reviewOrders, exact64);
  assertLimit(projectRevisionReport(wrap(successResult({
    order: 1,
    items: [item('holder', 'removed', 2, null, range(65))],
  }), 100, 1)));

  // 16 × 64 = 1024：全部同线 unique_again，折叠前仍逐项核满量，合法。
  const sixteen = Array.from({ length: 16 }, () => item('acquired', 'unique_again', 1, 1, exact64));
  const folded1024 = projectRevisionReport(wrap(successResult({ order: 1, items: sixteen }), 100, 1));
  assert.deepEqual(folded1024, {
    ok: true,
    order: 1,
    throughOrder: 100,
    editLine: 1,
    changed: true,
    ledger: 'present',
    sameLineCount: 16,
    items: [],
    reviewOrders: [],
  });
  // 17 条本都可折叠，但折叠前合计 1088：整份 limit，不能隐去后给出“全同”。
  assertLimit(projectRevisionReport(wrap(successResult({
    order: 1,
    items: [...sixteen, item('acquired', 'unique_again', 1, 1, exact64)],
  }), 100, 1)));

  // 保留项同样按全量累计：16 项各 64 合法；再加 1 个数字即超限。
  const retained = Array.from({ length: 16 }, () => item('holder', 'removed', 2, null, exact64));
  const okRetained = projectRevisionReport(wrap(successResult({ order: 1, items: retained }), 100, 1));
  assert.equal(okRetained.ok, true);
  assert.equal(okRetained.items.length, 16);
  assert.deepEqual(okRetained.reviewOrders, exact64);
  assertLimit(projectRevisionReport(wrap(successResult({
    order: 1,
    items: [...retained, item('holder', 'removed', 2, null, [66])],
  }), 100, 1)));

  // items 256 合法；257 整份 limit（这里全部是同线 unique_again，本可折叠）。
  const manyFolded = Array.from({ length: 256 }, () => item('acquired', 'unique_again', 1, 1, []));
  const ok256 = projectRevisionReport(wrap(successResult({ order: 1, items: manyFolded }), 1, 1));
  assert.equal(ok256.ok, true);
  assert.equal(ok256.sameLineCount, 256);
  assert.deepEqual(ok256.items, []);
  assert.deepEqual(ok256.reviewOrders, []);
  assertLimit(projectRevisionReport(wrap(successResult({
    order: 1,
    items: [...manyFolded, item('acquired', 'unique_again', 1, 1, [])],
  }), 1, 1)));

  // 保留项 256 合法。
  const manyShown = Array.from({ length: 256 }, () => item('holder', 'removed', 2, null, []));
  const okShown = projectRevisionReport(wrap(successResult({ order: 1, items: manyShown }), 1, 1));
  assert.equal(okShown.ok, true);
  assert.equal(okShown.items.length, 256);
  assert.equal(okShown.sameLineCount, 0);
});

/* ------------------------------------------------------------------ */
/* V08 漏登字段与多余键                                                 */
/* ------------------------------------------------------------------ */

test('V08 漏登字段与多余键：顶层/result/item 任缺一键或多一键都整份 invalid', () => {
  const goodItem = item('holder', 'removed', 2, null, [4]);
  const goodResult = successResult({ items: [goodItem] });
  const goodInput = wrap(goodResult);

  for (const key of ['result', 'throughOrder', 'editLine']) {
    const copy = { ...goodInput };
    delete copy[key];
    assertInvalid(projectRevisionReport(copy));
  }
  assertInvalid(projectRevisionReport({ ...goodInput, extra: true }));
  assertInvalid(projectRevisionReport({ ...goodInput, at: 0 }));
  assertInvalid(projectRevisionReport(null));
  assertInvalid(projectRevisionReport([]));
  assertInvalid(projectRevisionReport('x'));
  assertInvalid(projectRevisionReport(undefined));

  for (const key of ['ok', 'order', 'changed', 'ledger', 'items']) {
    const copy = { ...goodResult };
    delete copy[key];
    assertInvalid(projectRevisionReport(wrap(copy)));
    assertInvalid(projectRevisionReport(wrap({ ...copy, extra: 1 })));
  }
  assertInvalid(projectRevisionReport(wrap({ ...goodResult, message: 'dynamic' })));
  assertInvalid(projectRevisionReport(wrap({ ...goodResult, at: 1 })));
  assertInvalid(projectRevisionReport(wrap({ ...goodResult, order: undefined })));

  for (const key of ['kind', 'state', 'beforeLine', 'afterLine', 'laterOrders']) {
    const copy = { ...goodItem };
    delete copy[key];
    assertInvalid(projectRevisionReport(wrap(successResult({ items: [copy] }))));
  }
  assertInvalid(projectRevisionReport(wrap(successResult({ items: [{ ...goodItem, at: 1 }] }))));
  assertInvalid(projectRevisionReport(wrap(successResult({ items: [{ ...goodItem, message: 'x' }] }))));
});

/* ------------------------------------------------------------------ */
/* V09 异支越界与坏数字                                                 */
/* ------------------------------------------------------------------ */

test('V09 异支越界与坏数字：laterOrders 严格升序且落入 (order, throughOrder]，章序/行号为正安全整数', () => {
  // order=2、throughOrder=9：1 与 2 不 > order；10 越截止；重复/降序/非整/非数字都 invalid。
  for (const laterOrders of [
    [0], [-1], [1], [2], [3, 2], [4, 4], [5, 4], [2.5], ['4'], [null], [true], [4.5],
    [Number.MAX_SAFE_INTEGER + 1], [10], [4, 10],
  ]) {
    assertInvalid(projectRevisionReport(wrap(successResult({
      items: [item('holder', 'removed', 2, null, laterOrders)],
    }))));
  }
  assert.equal(projectRevisionReport(wrap(successResult({
    order: 2,
    items: [item('holder', 'removed', 2, null, [3, 9])],
  }))).ok, true);

  // order === throughOrder 时 laterOrders 必为空；order > throughOrder 整份拒绝。
  assert.equal(projectRevisionReport(wrap(successResult({
    order: 5,
    items: [item('holder', 'removed', 2, null, [])],
  }), 5, 1)).ok, true);
  assertInvalid(projectRevisionReport(wrap(successResult({
    order: 5,
    items: [item('holder', 'removed', 2, null, [5])],
  }), 5, 1)));
  assertInvalid(projectRevisionReport(wrap(successResult({ order: 3, items: [] }), 2, 1)));

  // 正安全整数口径：order / throughOrder / editLine 非正、非整、非有限或非数字都 invalid。
  for (const badNumber of [0, -1, 1.5, NaN, Infinity, -Infinity, '2', null, true, Number.MAX_SAFE_INTEGER + 1]) {
    assertInvalid(projectRevisionReport({ result: successResult({ order: 1, items: [] }), throughOrder: badNumber, editLine: 1 }));
    assertInvalid(projectRevisionReport({ result: successResult({ order: 1, items: [] }), throughOrder: 2, editLine: badNumber }));
    assertInvalid(projectRevisionReport(wrap(successResult({ order: badNumber, items: [] }), 2, 1)));
  }
  assertInvalid(projectRevisionReport({ result: successResult({ order: 1, items: [] }), throughOrder: undefined, editLine: 1 }));
  assertInvalid(projectRevisionReport({ result: successResult({ order: 1, items: [] }), throughOrder: 2, editLine: undefined }));

  // 边界合法：MAX_SAFE_INTEGER 可作通过值；最小正数 1。
  const maxOrder = Number.MAX_SAFE_INTEGER;
  assert.equal(projectRevisionReport(wrap(successResult({
    order: maxOrder - 1,
    items: [item('holder', 'removed', 1, null, [maxOrder])],
  }), maxOrder, 1)).ok, true);
  assert.equal(projectRevisionReport(wrap(successResult({ order: 1, items: [] }), 1, 1)).ok, true);
});

/* ------------------------------------------------------------------ */
/* V10 枚举与行号状态                                                   */
/* ------------------------------------------------------------------ */

test('V10 枚举与行号状态：十类 kind 合法通过；未知枚举、错配行号整份 invalid', () => {
  const nonLinkKinds = ['acquired', 'knowledge_update', 'attitude', 'awareness_update', 'holder', 'holding_state', 'promise_start', 'promise_update', 'checkpoint'];
  const shown = projectRevisionReport(wrap(successResult({
    order: 1,
    items: nonLinkKinds.map(kind => item(kind, 'removed', 2, null, [])),
  }), 2, 1));
  assert.equal(shown.ok, true);
  assert.equal(shown.items.length, 9);
  assert.deepEqual(shown.items.map(entry => entry.kind), nonLinkKinds);

  assert.equal(projectRevisionReport(wrap(successResult({
    order: 1,
    items: [item('cause_link', 'linked', null, null, [])],
  }), 2, 1)).ok, true);

  for (const [kind, state, beforeLine, afterLine] of [
    ['unknown', 'removed', 2, null],
    ['Acquired', 'removed', 2, null],
    ['acquired', 'unique', 1, 1],
    ['acquired', 'Linked', null, null],
    ['acquired', '', null, null],
    [1, 'removed', 2, null],
    ['acquired', 1, 2, null],
    ['acquired', null, 2, null],
  ]) {
    assertInvalid(projectRevisionReport(wrap(successResult({
      items: [{ kind, state, beforeLine, afterLine, laterOrders: [] }],
    }))));
  }

  // 行号：linked/prior_unverified 必为双 null；removed/repeated 只有旧行；unique_again 双正。
  for (const badItem of [
    item('holder', 'removed', null, null, []),
    item('holder', 'removed', 0, null, []),
    item('holder', 'removed', 2, 3, []),
    item('holder', 'removed', 2.5, null, []),
    item('holder', 'removed', '2', null, []),
    item('checkpoint', 'repeated', null, null, []),
    item('checkpoint', 'repeated', 0, null, []),
    item('checkpoint', 'repeated', 3, 3, []),
    item('checkpoint', 'repeated', 3.5, null, []),
    item('acquired', 'unique_again', null, 1, []),
    item('acquired', 'unique_again', 1, null, []),
    item('acquired', 'unique_again', 0, 1, []),
    item('acquired', 'unique_again', 1, 0, []),
    item('acquired', 'unique_again', 1.5, 2, []),
    item('acquired', 'unique_again', 1, '2', []),
  ]) {
    assertInvalid(projectRevisionReport(wrap(successResult({ items: [badItem] }))));
  }
});

/* ------------------------------------------------------------------ */
/* V11 访问器、冻结输入、空原型、符号/隐藏键                             */
/* ------------------------------------------------------------------ */

test('V11 访问器与冻结输入：不触发 getter，冻结与空原型可用，符号键与隐藏键拒绝', () => {
  const result = successResult({
    items: [
      item('acquired', 'unique_again', 1, 1, [9]),
      item('holder', 'removed', 2, null, [3]),
      item('cause_link', 'linked', null, null, [4]),
    ],
  });
  const input = wrap(result, 9, 2);
  const expected = {
    ok: true,
    order: 2,
    throughOrder: 9,
    editLine: 2,
    changed: true,
    ledger: 'present',
    sameLineCount: 1,
    items: [
      item('holder', 'removed', 2, null, [3]),
      item('cause_link', 'linked', null, null, [4]),
    ],
    reviewOrders: [3, 4],
  };

  // 深层冻结的合法输入照常成功，且不被改写。
  const frozen = deepFreeze(structuredClone(input));
  const frozenReport = projectRevisionReport(frozen);
  assert.deepEqual(frozenReport, expected);
  assertReportShape(frozenReport);

  // 空原型（顶层、result、item 与数组元素都是空原型对象）照常成功。
  assert.deepEqual(projectRevisionReport(toNullPrototype(input)), expected);

  // 访问器一律 invalid，且一个都不触发。
  let hits = 0;
  function boom() {
    hits += 1;
    throw new Error('getter 不应被触发');
  }
  const topGetter = { throughOrder: 9, editLine: 2 };
  Object.defineProperty(topGetter, 'result', { enumerable: true, configurable: true, get: boom });
  assertInvalid(projectRevisionReport(topGetter));

  const topOrderGetter = { result: structuredClone(result), editLine: 2 };
  Object.defineProperty(topOrderGetter, 'throughOrder', { enumerable: true, configurable: true, get: boom });
  assertInvalid(projectRevisionReport(topOrderGetter));

  const resultOkGetter = { order: 2, changed: true, ledger: 'present', items: [] };
  Object.defineProperty(resultOkGetter, 'ok', { enumerable: true, configurable: true, get: boom });
  assertInvalid(projectRevisionReport(wrap(resultOkGetter)));

  const resultItemsGetter = { ok: true, order: 2, changed: true, ledger: 'present' };
  Object.defineProperty(resultItemsGetter, 'items', { enumerable: true, configurable: true, get: boom });
  assertInvalid(projectRevisionReport(wrap(resultItemsGetter)));

  const itemKindGetter = { state: 'removed', beforeLine: 2, afterLine: null, laterOrders: [] };
  Object.defineProperty(itemKindGetter, 'kind', { enumerable: true, configurable: true, get: boom });
  assertInvalid(projectRevisionReport(wrap(successResult({ items: [itemKindGetter] }))));

  const accessorLaterItem = item('holder', 'removed', 2, null, []);
  const accessorLater = [3];
  Object.defineProperty(accessorLater, 0, { enumerable: true, configurable: true, get: boom });
  accessorLaterItem.laterOrders = accessorLater;
  assertInvalid(projectRevisionReport(wrap(successResult({ items: [accessorLaterItem] }))));

  const accessorItems = [];
  Object.defineProperty(accessorItems, 0, { enumerable: true, configurable: true, get: boom });
  accessorItems.length = 1;
  assertInvalid(projectRevisionReport(wrap(successResult({ items: accessorItems }))));
  assert.equal(hits, 0, '任何 getter 都不得被触发');

  // 符号键、隐藏键与不可枚举必需键都按坏结构拒绝。
  const symbolInput = { ...structuredClone(input) };
  symbolInput[Symbol('extra')] = 1;
  assertInvalid(projectRevisionReport(symbolInput));

  const hiddenInput = structuredClone(input);
  Object.defineProperty(hiddenInput, 'hidden', { value: 1, enumerable: false });
  assertInvalid(projectRevisionReport(hiddenInput));

  const hiddenResult = structuredClone(result);
  Object.defineProperty(hiddenResult, 'hidden', { value: 1, enumerable: false });
  assertInvalid(projectRevisionReport(wrap(hiddenResult)));

  const hiddenItem = { ...item('holder', 'removed', 2, null, []) };
  Object.defineProperty(hiddenItem, 'hidden', { value: 1, enumerable: false });
  assertInvalid(projectRevisionReport(wrap(successResult({ items: [hiddenItem] }))));

  const hiddenKind = { ...item('holder', 'removed', 2, null, []) };
  Object.defineProperty(hiddenKind, 'kind', { value: 'holder', enumerable: false });
  assertInvalid(projectRevisionReport(wrap(successResult({ items: [hiddenKind] }))));
});

/* ------------------------------------------------------------------ */
/* V12 数组严格性                                                      */
/* ------------------------------------------------------------------ */

test('V12 数组严格性：空洞、附键、符号键、访问器元素与隐藏索引都 invalid，不读取 getter', () => {
  const valid = item('holder', 'removed', 2, null, [4]);

  // items 稀疏：`new Array(2)` 与显式空洞。
  assertInvalid(projectRevisionReport(wrap(successResult({ items: new Array(2) }))));
  const sparse = [valid];
  sparse.length = 2;
  assertInvalid(projectRevisionReport(wrap(successResult({ items: sparse }))));

  // items 附键（可枚举、不可枚举、符号）。
  const enumExtra = [valid];
  enumExtra.extra = 1;
  assertInvalid(projectRevisionReport(wrap(successResult({ items: enumExtra }))));
  const hiddenExtra = [valid];
  Object.defineProperty(hiddenExtra, 'extra', { value: 1, enumerable: false });
  assertInvalid(projectRevisionReport(wrap(successResult({ items: hiddenExtra }))));
  const symbolExtra = [valid];
  symbolExtra[Symbol('extra')] = 1;
  assertInvalid(projectRevisionReport(wrap(successResult({ items: symbolExtra }))));

  // items 非数组、元素非普通对象。
  assertInvalid(projectRevisionReport(wrap(successResult({ items: { 0: valid, length: 1 } }))));
  assertInvalid(projectRevisionReport(wrap(successResult({ items: [null] }))));
  assertInvalid(projectRevisionReport(wrap(successResult({ items: [[valid]] }))));
  assertInvalid(projectRevisionReport(wrap(successResult({ items: [new Date()] }))));

  let itemsHits = 0;
  const accessorItems = [];
  Object.defineProperty(accessorItems, 0, { enumerable: true, configurable: true, get() { itemsHits += 1; return valid; } });
  accessorItems.length = 1;
  assertInvalid(projectRevisionReport(wrap(successResult({ items: accessorItems }))));

  // laterOrders 同样严格。
  const laterCases = [];
  const sparseLater = [4];
  sparseLater.length = 2;
  laterCases.push(sparseLater);
  const extraLater = [4];
  extraLater.extra = 1;
  laterCases.push(extraLater);
  const symbolLater = [4];
  symbolLater[Symbol('x')] = 1;
  laterCases.push(symbolLater);
  const hiddenLater = [4];
  Object.defineProperty(hiddenLater, 1, { value: 5, enumerable: false });
  laterCases.push(hiddenLater);
  for (const later of laterCases) {
    assertInvalid(projectRevisionReport(wrap(successResult({
      items: [item('holder', 'removed', 2, null, later)],
    }))));
  }
  assertInvalid(projectRevisionReport(wrap(successResult({ items: [item('holder', 'removed', 2, null, null)] }))));
  assertInvalid(projectRevisionReport(wrap(successResult({ items: [item('holder', 'removed', 2, null, '4')] }))));

  let laterHits = 0;
  const accessorLater = [4];
  Object.defineProperty(accessorLater, 0, { enumerable: true, configurable: true, get() { laterHits += 1; return 4; } });
  assertInvalid(projectRevisionReport(wrap(successResult({
    items: [item('holder', 'removed', 2, null, accessorLater)],
  }))));

  assert.equal(itemsHits + laterHits, 0, '数组访问器也不得触发');
});

/* ------------------------------------------------------------------ */
/* V13 同文多人                                                         */
/* ------------------------------------------------------------------ */

test('V13 同文多人：同句多个正式用途逐条保留、不合并、不排序；同线多项分别计数', () => {
  const result = successResult({
    items: [
      item('acquired', 'unique_again', 1, 2, [3]),
      item('holder', 'removed', 4, null, [6]),
      item('acquired', 'unique_again', 1, 2, [4]),
      item('cause_link', 'linked', null, null, [5]),
      item('acquired', 'unique_again', 1, 2, [3, 5]),
    ],
  });
  const report = projectRevisionReport(wrap(result));
  assert.deepEqual(report, {
    ok: true,
    order: 2,
    throughOrder: 9,
    editLine: 2,
    changed: true,
    ledger: 'present',
    sameLineCount: 0,
    items: [
      item('acquired', 'unique_again', 1, 2, [3]),
      item('holder', 'removed', 4, null, [6]),
      item('acquired', 'unique_again', 1, 2, [4]),
      item('cause_link', 'linked', null, null, [5]),
      item('acquired', 'unique_again', 1, 2, [3, 5]),
    ],
    reviewOrders: [3, 4, 5, 6],
  });
  assertReportShape(report);
  assert.equal(report.items.length, 5);

  // 同线 unique_again 即使 kind、行号与 laterOrders 完全相同，也逐条计数、不合并。
  const folded = projectRevisionReport(wrap(successResult({
    items: [
      item('acquired', 'unique_again', 1, 1, [7]),
      item('acquired', 'unique_again', 1, 1, [7]),
      item('attitude', 'unique_again', 1, 1, [8]),
    ],
  })));
  assert.deepEqual(folded, {
    ok: true,
    order: 2,
    throughOrder: 9,
    editLine: 2,
    changed: true,
    ledger: 'present',
    sameLineCount: 3,
    items: [],
    reviewOrders: [],
  });
});

/* ------------------------------------------------------------------ */
/* V14 深拷贝                                                           */
/* ------------------------------------------------------------------ */

test('V14 深拷贝：报告与全部子容器均为新引用，改报告或改输入互不影响', () => {
  const result = successResult({
    items: [
      item('acquired', 'unique_again', 1, 1, [9]),
      item('holder', 'removed', 2, null, [6]),
      item('cause_link', 'linked', null, null, [4, 5]),
    ],
  });
  const input = wrap(result);
  const snapshot = structuredClone(input);
  const report = projectRevisionReport(input);

  assert.notEqual(report, input);
  assert.notEqual(report, result);
  assert.notEqual(report.items, result.items);
  for (let index = 0; index < report.items.length; index += 1) {
    assert.notEqual(report.items[index], result.items[index + 1], '显示项必须是新对象');
    assert.notEqual(report.items[index].laterOrders, result.items[index + 1].laterOrders, 'laterOrders 必须是新数组');
  }
  assert.notEqual(report.reviewOrders, result.items[2].laterOrders, 'reviewOrders 必须是新数组');
  assertReportShape(report);
  assert.deepEqual(input, snapshot);

  // 改报告不得回写输入。
  report.items[0].laterOrders.push(99);
  report.items[0].kind = 'promise_start';
  report.reviewOrders.push(99);
  report.items.push(item('holder', 'removed', 7, null, []));
  report.sameLineCount = 99;
  assert.deepEqual(input, snapshot, '改报告不得回写输入');

  // 改输入不得影响已交报告。
  const reportAtThatPoint = structuredClone(report);
  result.items[1].laterOrders.push(88);
  result.items[1].kind = 'acquired';
  result.items[2].laterOrders.push(77);
  result.items[2].state = 'removed';
  assert.deepEqual(report, reportAtThatPoint, '改输入不得影响已交报告');
});

/* ------------------------------------------------------------------ */
/* V15 失败透传                                                         */
/* ------------------------------------------------------------------ */

test('V15 失败透传：固定五码各返新两键对象；动态消息、未知码与坏结构一律 invalid', () => {
  for (const code of ['invalid', 'scope', 'stale', 'read', 'limit']) {
    const result = { ok: false, code };
    const report = projectRevisionReport(wrap(result, 9, 2));
    assert.deepEqual(report, { ok: false, code });
    assert.deepEqual(Object.keys(report), ['ok', 'code']);
    assert.notEqual(report, result);
  }

  const once = projectRevisionReport(wrap({ ok: false, code: 'read' }));
  const twice = projectRevisionReport(wrap({ ok: false, code: 'read' }));
  assert.notEqual(once, twice, '每次失败都应是新对象');

  for (const badResult of [
    { ok: false, code: 'missing' },
    { ok: false, code: 'multiple' },
    { ok: false, code: 'unknown' },
    { ok: false, code: '' },
    { ok: false, code: 'INVALID' },
    { ok: false, code: 'stale', message: 'dynamic' },
    { ok: false, code: 'invalid', at: 1 },
    { ok: false },
    { ok: false, code: null },
    { ok: false, code: 1 },
    { ok: false, code: undefined },
    { ok: 0, code: 'invalid' },
    { ok: null, code: 'invalid' },
    { ok: 'false', code: 'invalid' },
    { ok: true, code: 'invalid' },
    { code: 'invalid' },
    null,
    undefined,
    [],
    'invalid',
    {},
    [1, 2, 3],
  ]) {
    assertInvalid(projectRevisionReport(wrap(badResult)));
  }

  // 失败对象里的访问器与符号键也 invalid，且不触发 getter。
  let hits = 0;
  const getterFailure = { ok: false };
  Object.defineProperty(getterFailure, 'code', {
    enumerable: true,
    configurable: true,
    get() {
      hits += 1;
      return 'invalid';
    },
  });
  assertInvalid(projectRevisionReport(wrap(getterFailure)));
  const symbolFailure = { ok: false, code: 'read' };
  symbolFailure[Symbol('x')] = 1;
  assertInvalid(projectRevisionReport(wrap(symbolFailure)));
  assert.equal(hits, 0);
});

/* ------------------------------------------------------------------ */
/* 真实 previewRevisionImpact 返回                                     */
/* ------------------------------------------------------------------ */

function pathIn(root, rel) {
  return join(root, ...rel.split('/'));
}

async function readJson(root, rel) {
  return JSON.parse(await readFile(pathIn(root, rel), 'utf8'));
}

async function writeText(root, rel, text) {
  const file = pathIn(root, rel);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text, 'utf8');
}

async function writeJson(root, rel, value) {
  await writeText(root, rel, JSON.stringify(value));
}

function chapterOf(index, branchId, order) {
  const chapter = index.chapters.find(entry => entry.branchId === branchId && entry.order === order);
  assert.ok(chapter, `缺少合成章节 ${branchId}#${order}`);
  return chapter;
}

function basisOf(chapter, quote, revisionId = chapter.revisionId) {
  return { chapterId: chapter.id, revisionId, quote };
}

function knowledgeRecord({ recordId, knowledgeId = recordId, basis, branchId = 'M', holder = 'P1', content = 'c',
  acquisition = 'heard', belief = 'unknown', memory = 'remembers', previousRecordId }) {
  return {
    branchId,
    kind: 'knowledge',
    recordId,
    knowledgeId,
    holder,
    content,
    acquisition,
    belief,
    memory,
    topics: [],
    basis,
    ...(previousRecordId === undefined ? {} : { previousRecordId }),
  };
}

function relationshipRecord({ recordId, relationshipId = recordId, basis, branchId = 'M', holder = 'P1', target = 'P2',
  aspect = 'trust', change = 'c', cause = 'x', knownByTarget = 'unknown', causeChapterId, previousRecordId }) {
  return {
    branchId,
    kind: 'relationship',
    recordId,
    relationshipId,
    holder,
    target,
    aspect,
    change,
    cause,
    ...(causeChapterId === undefined ? {} : { causeChapterId }),
    knownByTarget,
    basis,
    ...(previousRecordId === undefined ? {} : { previousRecordId }),
  };
}

function holdingRecord({ recordId, holdingId = recordId, basis, branchId = 'M', subject = 'T', holder, owner, usable,
  state = 'S', previousRecordId }) {
  const changes = { state };
  if (owner !== undefined) changes.owner = owner;
  if (holder !== undefined) changes.holder = holder;
  if (usable !== undefined) changes.usable = usable;
  return {
    branchId,
    kind: 'holding',
    recordId,
    holdingId,
    subject,
    subjectKind: 'item',
    changes,
    basis,
    ...(previousRecordId === undefined ? {} : { previousRecordId }),
  };
}

function promiseRecord({ recordId, promiseId = recordId, basis, branchId = 'M', promiseKind = 'promise', promisor = 'P1',
  promisee = 'P2', content = 'q', status = 'open', previousRecordId, doneBy }) {
  return {
    branchId,
    kind: 'promise',
    recordId,
    promiseId,
    promiseKind,
    promisor,
    promisee,
    content,
    status,
    basis,
    ...(previousRecordId === undefined ? {} : { previousRecordId }),
    ...(doneBy === undefined ? {} : { doneBy }),
  };
}

async function bookWith(t, chapters) {
  const f = await createFixture({
    title: 'P12-V 合成作品',
    branches: [{ id: 'M', title: 'Main', dir: 'book', chapters }],
  });
  t.after(() => f.cleanup());
  const index = await readJson(f.root, INDEX_REL);
  return { f, index, deps: { hasher: f.backend.hasher } };
}

function previewInput(index, chapter, throughOrder, proposedText) {
  return {
    projectId: index.projectId,
    branchId: chapter.branchId,
    chapterId: chapter.id,
    revisionId: chapter.revisionId,
    throughOrder,
    proposedText,
  };
}

/** 合成四章项目：四线各造一条直接依据，另含台账接点。全部短串。 */
async function mainProject(t) {
  const { f, index, deps } = await bookWith(t, {
    '1.md': 'OPEN\n',
    '2.md': 'ALPHA\nBRAVO\nCHARLIE\nDELTA\n',
    '3.md': 'ECHO\n',
    '4.md': 'FOXTROT\n',
  });
  const c1 = chapterOf(index, 'M', 1);
  const c2 = chapterOf(index, 'M', 2);
  const c3 = chapterOf(index, 'M', 3);
  const c4 = chapterOf(index, 'M', 4);

  index.knowledgeRecords = [
    knowledgeRecord({ recordId: 'k1', knowledgeId: 'k1', basis: basisOf(c2, 'ALPHA') }),
    knowledgeRecord({ recordId: 'k2', knowledgeId: 'k1', basis: basisOf(c4, 'FOXTROT'), previousRecordId: 'k1' }),
  ];
  index.relationshipRecords = [
    relationshipRecord({ recordId: 'r1', relationshipId: 'r1', basis: basisOf(c2, 'ALPHA') }),
    relationshipRecord({
      recordId: 'r3',
      relationshipId: 'r3',
      holder: 'P3',
      target: 'P4',
      aspect: 'fear',
      causeChapterId: c2.id,
      basis: basisOf(c3, 'ECHO'),
    }),
  ];
  index.storyRecords = [
    holdingRecord({ recordId: 'd1', holdingId: 'd1', holder: 'P1', basis: basisOf(c2, 'ALPHA') }),
    holdingRecord({
      recordId: 'd2',
      holdingId: 'd1',
      holder: 'P2',
      basis: basisOf(c3, 'ECHO'),
      previousRecordId: 'd1',
    }),
    promiseRecord({ recordId: 'w1', promiseId: 'w1', basis: basisOf(c2, 'CHARLIE') }),
    holdingRecord({ recordId: 'd3', holdingId: 'd3', subject: 'U', basis: basisOf(c2, 'DELTA') }),
  ];
  index.storyState = [];
  await writeJson(f.root, INDEX_REL, index);
  await writeJson(f.root, LEDGER_REL, {
    version: 1,
    projectId: index.projectId,
    lines: [{
      id: 'L1',
      title: 'Line',
      checkpoints: [
        { branchId: 'M', chapterOrder: 2, basis: basisOf(c2, 'ALPHA'), progress: 'p', pending: null },
        { branchId: 'M', chapterOrder: 4, basis: basisOf(c4, 'FOXTROT'), progress: 'p', pending: null },
      ],
    }],
  });
  return { f, index, deps, c1, c2, c3, c4 };
}

test('V16 真实 preview 返回（改写）：七项依原序投影，移位/重复/未命中保留，reviewOrders 为去重并集', async (t) => {
  const { f, index, deps, c2 } = await mainProject(t);
  const previewResult = await previewRevisionImpact(deps, f.ctx, previewInput(index, c2, 4, 'HEAD\nALPHA\nECHO\nECHO\nCHARLIE\nCHARLIE\n'));
  assert.deepEqual(previewResult, {
    ok: true,
    order: 2,
    changed: true,
    ledger: 'present',
    items: [
      { kind: 'acquired', state: 'unique_again', beforeLine: 1, afterLine: 2, laterOrders: [4] },
      { kind: 'attitude', state: 'unique_again', beforeLine: 1, afterLine: 2, laterOrders: [] },
      { kind: 'cause_link', state: 'linked', beforeLine: null, afterLine: null, laterOrders: [3] },
      { kind: 'holder', state: 'unique_again', beforeLine: 1, afterLine: 2, laterOrders: [3] },
      { kind: 'promise_start', state: 'repeated', beforeLine: 3, afterLine: null, laterOrders: [] },
      { kind: 'holding_state', state: 'removed', beforeLine: 4, afterLine: null, laterOrders: [] },
      { kind: 'checkpoint', state: 'unique_again', beforeLine: 1, afterLine: 2, laterOrders: [4] },
    ],
  });

  const report = projectRevisionReport({ result: previewResult, throughOrder: 4, editLine: 2 });
  assert.deepEqual(report, {
    ok: true,
    order: 2,
    throughOrder: 4,
    editLine: 2,
    changed: true,
    ledger: 'present',
    sameLineCount: 0,
    items: [
      item('acquired', 'unique_again', 1, 2, [4]),
      item('attitude', 'unique_again', 1, 2, []),
      item('cause_link', 'linked', null, null, [3]),
      item('holder', 'unique_again', 1, 2, [3]),
      item('promise_start', 'repeated', 3, null, []),
      item('holding_state', 'removed', 4, null, []),
      item('checkpoint', 'unique_again', 1, 2, [4]),
    ],
    reviewOrders: [3, 4],
  });
  assertReportShape(report);
});

test('V17 真实 preview 返回（原稿）：changed:false 全同折叠六项，只留 linked，折叠项的 4 不进并集', async (t) => {
  const { f, index, deps, c2 } = await mainProject(t);
  const previewResult = await previewRevisionImpact(deps, f.ctx, previewInput(index, c2, 4, 'ALPHA\nBRAVO\nCHARLIE\nDELTA\n'));
  assert.deepEqual(previewResult, {
    ok: true,
    order: 2,
    changed: false,
    ledger: 'present',
    items: [
      { kind: 'acquired', state: 'unique_again', beforeLine: 1, afterLine: 1, laterOrders: [4] },
      { kind: 'attitude', state: 'unique_again', beforeLine: 1, afterLine: 1, laterOrders: [] },
      { kind: 'cause_link', state: 'linked', beforeLine: null, afterLine: null, laterOrders: [3] },
      { kind: 'holder', state: 'unique_again', beforeLine: 1, afterLine: 1, laterOrders: [3] },
      { kind: 'promise_start', state: 'unique_again', beforeLine: 3, afterLine: 3, laterOrders: [] },
      { kind: 'holding_state', state: 'unique_again', beforeLine: 4, afterLine: 4, laterOrders: [] },
      { kind: 'checkpoint', state: 'unique_again', beforeLine: 1, afterLine: 1, laterOrders: [4] },
    ],
  });

  const report = projectRevisionReport({ result: previewResult, throughOrder: 4, editLine: 2 });
  assert.deepEqual(report, {
    ok: true,
    order: 2,
    throughOrder: 4,
    editLine: 2,
    changed: false,
    ledger: 'present',
    sameLineCount: 6,
    items: [item('cause_link', 'linked', null, null, [3])],
    reviewOrders: [3],
  });
  assertReportShape(report);
  assert.equal(report.reviewOrders.includes(4), false, '折叠项 acquired/checkpoint 的 laterOrders 4 不进并集');
});

test('V18 真实 preview 返回（无记录/无台账）与真实失败透传', async (t) => {
  const { f, index, deps } = await bookWith(t, { '1.md': 'A\n' });
  const c1 = chapterOf(index, 'M', 1);

  // 无记录、无台账：11 真实返回空清单，V 仍给固定九键。
  const empty = await previewRevisionImpact(deps, f.ctx, previewInput(index, c1, 1, 'B\nA\n'));
  assert.deepEqual(empty, { ok: true, order: 1, changed: true, ledger: 'absent', items: [] });
  assert.deepEqual(projectRevisionReport({ result: empty, throughOrder: 1, editLine: 1 }), {
    ok: true,
    order: 1,
    throughOrder: 1,
    editLine: 1,
    changed: true,
    ledger: 'absent',
    sameLineCount: 0,
    items: [],
    reviewOrders: [],
  });

  // 真实 stale 与 scope 失败：原码透传为新的两键对象。
  const stale = await previewRevisionImpact(deps, f.ctx, {
    ...previewInput(index, c1, 1, 'B\nA\n'),
    revisionId: OLD_REV,
  });
  assert.deepEqual(stale, { ok: false, code: 'stale' });
  const passedStale = projectRevisionReport({ result: stale, throughOrder: 1, editLine: 1 });
  assert.deepEqual(passedStale, { ok: false, code: 'stale' });
  assert.deepEqual(Object.keys(passedStale), ['ok', 'code']);
  assert.notEqual(passedStale, stale);

  const scope = await previewRevisionImpact(deps, f.ctx, previewInput(index, c1, 9, 'B\nA\n'));
  assert.deepEqual(scope, { ok: false, code: 'scope' });
  assert.deepEqual(projectRevisionReport({ result: scope, throughOrder: 9, editLine: 1 }), { ok: false, code: 'scope' });
});
