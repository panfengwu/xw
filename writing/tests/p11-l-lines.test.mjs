/**
 * 并行 11｜L 长篇情节线预检：collectLineTouches 的独立行为测试。
 *
 * 只导入 ../dist/domain/revision-lines.js（离线分线自编译的真实实现）、既有领域模块与
 * 原测试辅助；仓库索引与台账全部经真实 parseProjectIndex / parsePlotlineLedger 解析，
 * 使用本文件自造的合成编号、短文本、修订与服务对象，不读取任务附件、真实作品、真实会话、
 * 其它工作树或验收材料。
 *
 * 覆盖：最小正例与编号示例、ledger:null 仍先核章位范围、零命中与空台账、同标题异线不合并、
 * 台账原序与 at 原下标、接点乱序、目标章号/章位双向矛盾（含上限外与仅错位）、目标旧修订
 * 仍列出、分支隔离、截止与目标后范围、后续章序与章号对应、无直接命中线的后续缺章、
 * 64/65 后续边界、257 章无关章、128/129 Touch 上限、pending 不筛选不泄露、不改输入与
 * 结果独立、非法 scope/索引/台账结构、编号长度与保留标识、同支同章重复、异项目 scope。
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { collectLineTouches } from '../dist/domain/revision-lines.js';
import * as linesModule from '../dist/domain/revision-lines.js';
import { parseProjectIndex } from '../dist/domain/project.js';
import { parsePlotlineLedger } from '../dist/domain/plotline-ledger.js';

/* ------------------------------------------------------------------ */
/* 合成夹具与确定性工具                                                */
/* ------------------------------------------------------------------ */

const PROJECT = 'P11L';
const SUCCESS_KEYS = ['items', 'ok'];
const TOUCH_KEYS = ['at', 'kind', 'laterOrders'];
const FAILURE_CODES = ['invalid', 'scope', 'stale', 'limit'];

const sha = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
const currentRev = id => sha(`正文:${id}`);

/**
 * 用真实 parseProjectIndex 建一个合成作品索引。
 * specs 为 [chapterId, order, branchId?]；branches 默认含 M1 主线与 M2 副线。
 */
function makeIndex(specs, { projectId = PROJECT, branches } = {}) {
  const raw = {
    version: 4,
    projectId,
    title: '合成长篇',
    branches: branches ?? [
      { id: 'M1', title: '主线', dir: 'main' },
      { id: 'M2', title: '副线', dir: 'side' },
    ],
    chapters: specs.map(([id, order, branchId = 'M1']) => ({
      id,
      branchId,
      order,
      title: `第${order}章`,
      file: `chapters/${id}.md`,
      revisionId: currentRev(id),
      origin: 'existing',
      adoptedAt: '2026-01-01T00:00:00.000Z',
    })),
  };
  const parsed = parseProjectIndex(raw);
  assert.equal(parsed.ok, true, `夹具索引必须通过 parseProjectIndex：${parsed.ok ? '' : parsed.errors.join('；')}`);
  return parsed.index;
}

/** 默认 8 章：M1 的第 1..5 章，M2 的第 2、3、5 章。 */
function defaultSpecs() {
  return [
    ['H1', 1], ['H2', 2], ['H3', 3], ['H4', 4], ['H5', 5],
    ['S2', 2, 'M2'], ['S3', 3, 'M2'], ['S5', 5, 'M2'],
  ];
}

const baseIndex = makeIndex(defaultSpecs());

/** 一条原始接点；默认 M1、当前章修订、可读的合成引文与进度。 */
function cp(order, chapterId, {
  branchId = 'M1',
  revisionId = currentRev(chapterId),
  quote = `引文:${chapterId}`,
  progress = '进度',
  pending = null,
} = {}) {
  return {
    branchId,
    chapterOrder: order,
    basis: { chapterId, revisionId, quote },
    progress,
    pending,
  };
}

function line(id, title, checkpoints) {
  return { id, title, checkpoints };
}

/** 用真实 parsePlotlineLedger 建台账；解析失败直接让测试报出原因。 */
function parsedLedgerOf(lines, projectId = PROJECT, label = '') {
  const parsed = parsePlotlineLedger({ version: 1, projectId, lines });
  assert.equal(parsed.ok, true, `${label} 夹具台账必须通过 parsePlotlineLedger：${parsed.ok ? '' : parsed.reason}`);
  return parsed.ledger;
}

/** 按共用契约构造 scope；默认目标 H2（第 2 章），截止第 4 章。 */
function scopeOf({
  index = baseIndex,
  ledger = null,
  branchId = 'M1',
  chapterId = 'H2',
  throughOrder = 4,
} = {}) {
  return { index, ledger, branchId, chapterId, throughOrder };
}

function deepFreeze(value) {
  if (value === null || (typeof value !== 'object' && typeof value !== 'function')) return value;
  if (Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const key of Reflect.ownKeys(value)) deepFreeze(value[key]);
  return value;
}

/** 冻结输入并核对未被改写；只用于正常形状的调用。 */
function run(scope) {
  const snapshot = structuredClone(scope);
  deepFreeze(scope);
  const result = collectLineTouches(scope);
  assert.deepEqual(scope, snapshot, 'collectLineTouches 不得修改输入、索引或台账');
  return result;
}

function assertFailure(result, code, label = '') {
  assert.equal(result !== null && typeof result === 'object', true, `${label}：失败结果须为对象`);
  assert.deepEqual(Object.keys(result).sort(), ['code', 'ok'], `${label}：失败结果只能有 ok/code`);
  assert.equal(result.ok, false, `${label}：ok 须为 false`);
  assert.equal(FAILURE_CODES.includes(result.code), true, `${label}：失败码不在白名单`);
  assert.equal(result.code, code, `${label}：失败码应为 ${code}`);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result, `${label}：失败结果须为普通 JSON 数据`);
}

/** 成功结果严格白名单与结构不变量（不检查具体值）。 */
function assertShape(result, label = '') {
  assert.equal(result !== null && typeof result === 'object', true, `${label}：成功结果不能是 null`);
  assert.equal(result.ok, true, `${label}：ok 须为 true`);
  assert.deepEqual(Object.keys(result).sort(), SUCCESS_KEYS, `${label}：成功结果只能有 ok/items`);
  assert.equal(Array.isArray(result.items), true, `${label}：items 须为数组`);
  assert.equal(result.items.length <= 128, true, `${label}：items 最多 128 条`);
  let previousAt = -1;
  for (const item of result.items) {
    assert.deepEqual(Object.keys(item).sort(), TOUCH_KEYS, `${label}：Touch 键白名单`);
    assert.equal(item.kind, 'checkpoint', `${label}：kind 固定为 checkpoint`);
    assert.equal(Number.isSafeInteger(item.at) && item.at >= 0, true, `${label}：at 须为非负整数`);
    assert.equal(item.at > previousAt, true, `${label}：items 须按 ledger.lines 原下标升序且不重复`);
    previousAt = item.at;
    assert.equal(Array.isArray(item.laterOrders), true, `${label}：laterOrders 须为数组`);
    assert.equal(item.laterOrders.length <= 64, true, `${label}：laterOrders 最多 64 个`);
    let previousOrder = 0;
    for (const order of item.laterOrders) {
      assert.equal(Number.isSafeInteger(order) && order >= 1, true, `${label}：laterOrders 须为正整数`);
      assert.equal(order > previousOrder, true, `${label}：laterOrders 须去重升序`);
      previousOrder = order;
    }
  }
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result, `${label}：结果须为普通 JSON 数据`);
}

function expectOk(scope, label = '') {
  const result = run(scope);
  assertShape(result, label);
  return result;
}

function assertNoEcho(result, tokens, label = '') {
  const serialized = JSON.stringify(result);
  for (const token of tokens) {
    assert.equal(serialized.includes(token), false, `${label}：结果不应回显 ${JSON.stringify(token)}`);
  }
}

/* ------------------------------------------------------------------ */
/* L01 最小正例与编号示例                                              */
/* ------------------------------------------------------------------ */

test('L01 编号示例与最小正例：目标章接点选线，at 为台账原下标，laterOrders 收目标后截止内接点，只导出一个同步函数', () => {
  assert.deepEqual(Object.keys(linesModule), ['collectLineTouches'], '只允许一个运行时导出');

  // 目标 H2（第 2 章），截止第 4 章；索引章数组与台账接点都乱序存储，
  // 章序必须取索引里的真实 order，不能按数组位置或接点存储顺序猜。
  const index = makeIndex([['H4', 4], ['H2', 2]]);
  const ledger = parsedLedgerOf([
    line('L1', 'Topic', [cp(4, 'H4'), cp(2, 'H2')]),
  ], PROJECT, 'L01');
  const result = run(scopeOf({ index, ledger, chapterId: 'H2', throughOrder: 4 }));

  assertShape(result, 'L01');
  assert.deepEqual(result, {
    ok: true,
    items: [{ kind: 'checkpoint', at: 0, laterOrders: [4] }],
  });
  assert.equal(result instanceof Promise, false, '必须是同步返回值');
  assertNoEcho(result, ['Topic', 'L1', 'H2', 'H4', 'M1', 'P11L', '进度', '引文', 'sha256'], 'L01');
});

/* ------------------------------------------------------------------ */
/* L02 无台账：仍先校验章位范围                                        */
/* ------------------------------------------------------------------ */

test('L02 无台账：ledger:null 先校验支线/目标章/截止章序范围，再正常返回空列表', () => {
  // 正常与边界（截止等于目标）都返回空列表。
  assert.deepEqual(run(scopeOf({ ledger: null, chapterId: 'H2', throughOrder: 4 })), { ok: true, items: [] });
  assert.deepEqual(run(scopeOf({ ledger: null, chapterId: 'H2', throughOrder: 2 })), { ok: true, items: [] });
  // 目标在本支，但换到 M2 的另一组合法章位。
  assert.deepEqual(
    run(scopeOf({ ledger: null, branchId: 'M2', chapterId: 'S3', throughOrder: 5 })),
    { ok: true, items: [] },
  );

  // 未配置台账也要先报范围错误：支线、目标章、目标支线、截止存在性、截止不早于目标。
  const cases = [
    ['支线不存在', { ledger: null, branchId: 'MX' }],
    ['目标章不存在', { ledger: null, chapterId: 'HX' }],
    ['目标章在别支', { ledger: null, chapterId: 'S3' }],
    ['截止章序在本支不存在', { ledger: null, throughOrder: 6 }],
    ['截止章序只在别支存在', { ledger: null, branchId: 'M2', chapterId: 'S3', throughOrder: 4 }],
    ['截止早于目标', { ledger: null, throughOrder: 1 }],
  ];
  for (const [label, scope] of cases) {
    assertFailure(run(scopeOf(scope)), 'scope', `L02-${label}`);
  }
});

/* ------------------------------------------------------------------ */
/* L03 零命中与空台账                                                  */
/* ------------------------------------------------------------------ */

test('L03 零命中：无目标章序接点、仅别支同序、仅未来接点或空台账都正常返回空 items', () => {
  const ledger = parsedLedgerOf([
    line('A', '甲', [cp(3, 'H3'), cp(1, 'H1')]), // 本支但没有目标章序 2
    line('B', '乙', [cp(2, 'S2', { branchId: 'M2' })]), // 别支同序，不选
    line('C', '丙', [cp(5, 'H5')]), // 只有未来章序，不选
  ], PROJECT, 'L03');
  const result = expectOk(scopeOf({ ledger, chapterId: 'H2', throughOrder: 4 }), 'L03');
  assert.deepEqual(result, { ok: true, items: [] });

  const empty = parsedLedgerOf([], PROJECT, 'L03-empty');
  assert.deepEqual(run(scopeOf({ ledger: empty })), { ok: true, items: [] });
});

/* ------------------------------------------------------------------ */
/* L04 同标题不同线、原序、乱序接点                                    */
/* ------------------------------------------------------------------ */

test('L04 同标题不同线分开与原序：一条线一项，at 用 ledger.lines 原下标，接点乱序仍升序给 laterOrders', () => {
  const ledger = parsedLedgerOf([
    // 0：同名线，接点乱序存储；目标 2 后收 3、4。
    line('L1', '同名', [cp(4, 'H4'), cp(3, 'H3'), cp(2, 'H2')]),
    // 1：同名线；第 5 章超过截止 4，只收第 3 章。
    line('L2', '同名', [cp(2, 'H2'), cp(3, 'H3'), cp(5, 'H5')]),
    // 2：同名但没有目标章序接点，不列。
    line('L3', '同名', [cp(1, 'H1'), cp(3, 'H3')]),
    // 3：异题但有目标章序接点，单独一项，laterOrders 为空。
    line('L4', '异题', [cp(2, 'H2')]),
    // 4：同名但只有别支接点，不列。
    line('L5', '同名', [cp(2, 'S2', { branchId: 'M2' }), cp(3, 'S3', { branchId: 'M2' })]),
  ], PROJECT, 'L04');

  const result = expectOk(scopeOf({ ledger, chapterId: 'H2', throughOrder: 4 }), 'L04');
  assert.deepEqual(result, {
    ok: true,
    items: [
      { kind: 'checkpoint', at: 0, laterOrders: [3, 4] },
      { kind: 'checkpoint', at: 1, laterOrders: [3] },
      { kind: 'checkpoint', at: 3, laterOrders: [] },
    ],
  });
  assert.equal(result.items.length, 3, '同标题的两条命中线必须分开，一条线只出一项');
  assertNoEcho(result, ['同名', '异题', 'L1', 'L2', 'L3', 'L4', 'L5', 'H2', 'H3', 'H4', 'H5', 'S2', 'S3', 'M1', 'M2', 'P11L', '进度', '引文'], 'L04');
});

/* ------------------------------------------------------------------ */
/* L05 目标章序与章号双向矛盾                                          */
/* ------------------------------------------------------------------ */

test('L05 错章号与错章位：声明目标章序却引别章、引目标章却声明别的章序（含上限外/仅错位/更早）均 stale', () => {
  const cases = [
    ['目标章序引别章', [cp(2, 'H3'), cp(3, 'H3')]],
    ['上限外接点引目标章', [cp(2, 'H2'), cp(5, 'H2')]],
    ['仅错位接点引目标章', [cp(4, 'H2')]],
    ['更早错位接点引目标章', [cp(1, 'H2'), cp(2, 'H2')]],
    ['目标章序引不存在的章', [cp(2, 'HX')]],
  ];
  for (const [label, checkpoints] of cases) {
    const ledger = parsedLedgerOf([line('L1', '线', checkpoints)], PROJECT, `L05-${label}`);
    const result = run(scopeOf({ ledger, chapterId: 'H2', throughOrder: 4 }));
    assertFailure(result, 'stale', `L05-${label}`);
    assertNoEcho(result, ['H2', 'H3', 'HX', 'L1', 'P11L'], `L05-${label}`);
  }
});

/* ------------------------------------------------------------------ */
/* L06 目标旧修订仍交 A 比较                                           */
/* ------------------------------------------------------------------ */

test('L06 目标旧修订不判 stale：L 只核对章序与章号，旧修订与旧引文仍交 A 比较', () => {
  const oldTargetRev = sha('目标旧修订');
  const oldLaterRev = sha('后续旧修订');
  const ledger = parsedLedgerOf([
    line('L1', '线', [
      cp(2, 'H2', { revisionId: oldTargetRev, quote: '旧引文-目标' }),
      cp(3, 'H3', { revisionId: oldLaterRev, quote: '旧引文-后续' }),
    ]),
  ], PROJECT, 'L06');

  const result = expectOk(scopeOf({ ledger, chapterId: 'H2', throughOrder: 4 }), 'L06');
  assert.deepEqual(result, { ok: true, items: [{ kind: 'checkpoint', at: 0, laterOrders: [3] }] });

  // 对照：修订与当前章相同也得到同样清单，说明 L 不按修订筛选。
  const current = parsedLedgerOf([
    line('L1', '线', [cp(2, 'H2'), cp(3, 'H3')]),
  ], PROJECT, 'L06b');
  assert.deepEqual(expectOk(scopeOf({ ledger: current, chapterId: 'H2', throughOrder: 4 }), 'L06b'), result);
});

/* ------------------------------------------------------------------ */
/* L07 分支隔离                                                        */
/* ------------------------------------------------------------------ */

test('L07 分支隔离：别支接点不选线、不读不列，别支同序或异序引目标章也不参与矛盾判定', () => {
  const ledger = parsedLedgerOf([
    // 0：M1 目标接点 + M1 后续接点；其余为 M2 的同序、缺章未来、错序引目标章接点，全部忽略。
    line('A', '甲', [
      cp(2, 'H2'),
      cp(4, 'H4'),
      cp(2, 'H2', { branchId: 'M2' }),
      cp(3, 'MISSING', { branchId: 'M2' }),
      cp(5, 'H2', { branchId: 'M2' }),
    ]),
    line('B', '乙', [cp(2, 'H2', { branchId: 'M2' })]), // 只有别支目标章序接点，不选
    line('C', '丙', [cp(3, 'H3'), cp(2, 'H2', { branchId: 'M2' })]), // M1 无目标；M2 目标不借
  ], PROJECT, 'L07');
  const result = expectOk(scopeOf({ ledger, chapterId: 'H2', throughOrder: 4 }), 'L07');
  assert.deepEqual(result, { ok: true, items: [{ kind: 'checkpoint', at: 0, laterOrders: [4] }] });
  assertNoEcho(result, ['甲', '乙', '丙', 'M2', 'MISSING', 'H4', 'H2', 'P11L'], 'L07');

  // 反过来：scope 在 M2，目标 S3；M1 接点（即使章序在截止内）不读不列。
  const ledger2 = parsedLedgerOf([
    line('D', '丁', [cp(3, 'S3', { branchId: 'M2' }), cp(4, 'H4'), cp(5, 'S5', { branchId: 'M2' })]),
    line('E', '戊', [cp(3, 'H3')]),
  ], PROJECT, 'L07-M2');
  const result2 = expectOk(
    scopeOf({ ledger: ledger2, branchId: 'M2', chapterId: 'S3', throughOrder: 5 }),
    'L07-M2',
  );
  assert.deepEqual(result2, { ok: true, items: [{ kind: 'checkpoint', at: 0, laterOrders: [5] }] });
  assertNoEcho(result2, ['丁', '戊', 'M1', 'H4', 'S3', 'S5'], 'L07-M2');
});

/* ------------------------------------------------------------------ */
/* L08 截止与目标后范围                                                */
/* ------------------------------------------------------------------ */

test('L08 截止：只收目标后且截止内的同支接点；未来不读不列；截止须在本支存在且不早于目标', () => {
  // 截止等于目标：第 3、4 章接点都在未来，即使依据在索引中不存在也不读不列。
  const atTarget = parsedLedgerOf([
    line('L1', '线', [cp(2, 'H2'), cp(3, 'MISSING-ORDER3'), cp(4, 'HX')]),
  ], PROJECT, 'L08-target');
  assert.deepEqual(
    expectOk(scopeOf({ ledger: atTarget, chapterId: 'H2', throughOrder: 2 }), 'L08-target'),
    { ok: true, items: [{ kind: 'checkpoint', at: 0, laterOrders: [] }] },
  );

  // 截止 4：收 3、4；第 5 章接点在未来，即使引用缺章也不读不列。
  const throughFour = parsedLedgerOf([
    line('L1', '线', [cp(2, 'H2'), cp(5, 'HX'), cp(4, 'H4'), cp(3, 'H3')]),
  ], PROJECT, 'L08-four');
  assert.deepEqual(
    expectOk(scopeOf({ ledger: throughFour, chapterId: 'H2', throughOrder: 4 }), 'L08-four'),
    { ok: true, items: [{ kind: 'checkpoint', at: 0, laterOrders: [3, 4] }] },
  );

  // 截止 5：第 5 章则在范围内，必须与索引对应。
  const throughFive = parsedLedgerOf([
    line('L1', '线', [cp(2, 'H2'), cp(5, 'H5')]),
  ], PROJECT, 'L08-five');
  assert.deepEqual(
    expectOk(scopeOf({ ledger: throughFive, chapterId: 'H2', throughOrder: 5 }), 'L08-five'),
    { ok: true, items: [{ kind: 'checkpoint', at: 0, laterOrders: [5] }] },
  );

  // 非空台账下同样先报范围错误。
  assertFailure(run(scopeOf({ ledger: throughFive, chapterId: 'H2', throughOrder: 6 })), 'scope', 'L08-截止不存在');
  assertFailure(run(scopeOf({ ledger: throughFive, chapterId: 'H2', throughOrder: 1 })), 'scope', 'L08-截止早于目标');
  assertFailure(run(scopeOf({ ledger: throughFive, chapterId: 'HX', throughOrder: 4 })), 'scope', 'L08-目标缺失');
});

/* ------------------------------------------------------------------ */
/* L09 后续章序与章号对应、无直接命中线的后续缺章                      */
/* ------------------------------------------------------------------ */

test('L09 后续对应与无关缺章：目标后截止内章序/章号对不上整份 stale；无直接命中线的后续缺章不影响', () => {
  const staleCases = [
    ['后续引缺章', [cp(2, 'H2'), cp(3, 'HX')]],
    ['后续错位引章', [cp(2, 'H2'), cp(3, 'H4')]],
    ['后续引目标章', [cp(2, 'H2'), cp(4, 'H2')]],
  ];
  for (const [label, checkpoints] of staleCases) {
    const ledger = parsedLedgerOf([line('L1', '线', checkpoints)], PROJECT, `L09-${label}`);
    assertFailure(run(scopeOf({ ledger, chapterId: 'H2', throughOrder: 4 })), 'stale', `L09-${label}`);
  }

  // 索引本身缺第 4 章：本支章序 4 的接点无法在索引里对应，即使它引用的 H5 在索引中存在。
  const gapIndex = makeIndex([['H1', 1], ['H2', 2], ['H3', 3], ['H5', 5]]);
  const gapLedger = parsedLedgerOf([line('L1', '线', [cp(2, 'H2'), cp(4, 'H5')])], PROJECT, 'L09-gap');
  assertFailure(
    run(scopeOf({ index: gapIndex, ledger: gapLedger, chapterId: 'H2', throughOrder: 5 })),
    'stale',
    'L09-索引缺该章序',
  );

  // 无直接命中的线：后续接点引缺章（HX）不影响；只有第 1 章、第 3 章的线不因缺章报错。
  const ledger = parsedLedgerOf([
    line('A', '甲', [cp(1, 'H1'), cp(3, 'HX')]),
    line('B', '乙', [cp(2, 'H2'), cp(3, 'H3')]),
  ], PROJECT, 'L09-unselected');
  const result = expectOk(scopeOf({ ledger, chapterId: 'H2', throughOrder: 4 }), 'L09-unselected');
  assert.deepEqual(result, { ok: true, items: [{ kind: 'checkpoint', at: 1, laterOrders: [3] }] });
});

/* ------------------------------------------------------------------ */
/* L10 64/65 后续边界                                                  */
/* ------------------------------------------------------------------ */

test('L10 后续边界：64 个后续接点正常；65 个整份 limit，不静默截取', () => {
  const bigIndex = makeIndex(Array.from({ length: 66 }, (_, index) => [`H${index + 1}`, index + 1]));

  // 目标第 1 章、截止第 65 章，目标后 64 个接点（第 2..65 章）：正常，恰好 64 个 laterOrders。
  const cps64 = [cp(1, 'H1'), ...Array.from({ length: 64 }, (_, index) => cp(index + 2, `H${index + 2}`))];
  const ledger64 = parsedLedgerOf([line('L1', '线', cps64)], PROJECT, 'L10-64');
  const result64 = expectOk(
    scopeOf({ index: bigIndex, ledger: ledger64, chapterId: 'H1', throughOrder: 65 }),
    'L10-64',
  );
  assert.equal(result64.items.length, 1);
  assert.equal(result64.items[0].at, 0);
  assert.equal(result64.items[0].kind, 'checkpoint');
  assert.equal(result64.items[0].laterOrders.length, 64);
  assert.deepEqual(result64.items[0].laterOrders, Array.from({ length: 64 }, (_, index) => index + 2));

  // 目标后 65 个接点（第 2..66 章），截止第 66 章：整份 limit，不输出半份或截到 64。
  const cps65 = [cp(1, 'H1'), ...Array.from({ length: 65 }, (_, index) => cp(index + 2, `H${index + 2}`))];
  const ledger65 = parsedLedgerOf([line('L1', '线', cps65)], PROJECT, 'L10-65');
  const result65 = run(scopeOf({ index: bigIndex, ledger: ledger65, chapterId: 'H1', throughOrder: 66 }));
  assertFailure(result65, 'limit', 'L10-65');
  assert.equal(JSON.stringify(result65).includes('items'), false, 'limit 失败不得带部分 items');
});

/* ------------------------------------------------------------------ */
/* L11 至少 257 章：无关章不影响                                       */
/* ------------------------------------------------------------------ */

test('L11 257 章项目：大量无关章不影响结果，也不按 256 章截断；目标可在末尾', () => {
  const bigIndex = makeIndex(Array.from({ length: 257 }, (_, index) => [`H${index + 1}`, index + 1]));
  const ledger = parsedLedgerOf([
    line('L1', '线', [cp(2, 'H2'), cp(257, 'H257'), cp(256, 'H256')]),
    line('L2', '线', [cp(2, 'H2'), cp(3, 'H3')]),
  ], PROJECT, 'L11');
  const result = expectOk(
    scopeOf({ index: bigIndex, ledger, chapterId: 'H2', throughOrder: 257 }),
    'L11',
  );
  assert.deepEqual(result, {
    ok: true,
    items: [
      { kind: 'checkpoint', at: 0, laterOrders: [256, 257] },
      { kind: 'checkpoint', at: 1, laterOrders: [3] },
    ],
  });

  // 目标在第 257 章也正常，且不把“第 256 章之后”当成不存在。
  const tailLedger = parsedLedgerOf([line('L1', '线', [cp(257, 'H257')])], PROJECT, 'L11-tail');
  assert.deepEqual(
    expectOk(scopeOf({ index: bigIndex, ledger: tailLedger, chapterId: 'H257', throughOrder: 257 }), 'L11-tail'),
    { ok: true, items: [{ kind: 'checkpoint', at: 0, laterOrders: [] }] },
  );

  // 小窗口时，远处的 250+ 章仍是无关章，不影响目标与截止内结果。
  const smallLedger = parsedLedgerOf([line('L1', '线', [cp(2, 'H2'), cp(3, 'H3')])], PROJECT, 'L11-small');
  assert.deepEqual(
    expectOk(scopeOf({ index: bigIndex, ledger: smallLedger, chapterId: 'H2', throughOrder: 3 }), 'L11-small'),
    { ok: true, items: [{ kind: 'checkpoint', at: 0, laterOrders: [3] }] },
  );
});

/* ------------------------------------------------------------------ */
/* L12 128/129 Touch 上限                                              */
/* ------------------------------------------------------------------ */

test('L12 Touch 上限：128 条正常，129 条整份 limit；原解析器最多 40 条线，此边界按可信台账形状构造', () => {
  // 原解析器最多 40 条线，128/129 边界只能在已解析形状上构造（防后续替换或手改的台账）。
  const raw129 = { version: 1, projectId: PROJECT, lines: Array.from({ length: 129 }, (_, index) => ({
    id: `L${index + 1}`, title: '线', checkpoints: [cp(2, 'H2')],
  })) };
  assert.equal(parsePlotlineLedger(raw129).ok, false, '原解析器应拒绝 129 条线，故边界按可信形状构造');

  const one = parsedLedgerOf([line('L1', '线', [cp(2, 'H2')])], PROJECT, 'L12-base');
  const shape = count => ({
    version: 1,
    projectId: PROJECT,
    lines: Array.from({ length: count }, (_, index) => ({
      id: `L${index + 1}`,
      title: '线',
      checkpoints: one.lines[0].checkpoints.map(checkpoint => structuredClone(checkpoint)),
    })),
  });

  const result128 = expectOk(scopeOf({ ledger: shape(128) }), 'L12-128');
  assert.equal(result128.items.length, 128);
  assert.deepEqual(result128.items.map(item => item.at), Array.from({ length: 128 }, (_, index) => index));
  assert.equal(result128.items.every(item => item.kind === 'checkpoint' && item.laterOrders.length === 0), true);

  const result129 = run(scopeOf({ ledger: shape(129) }));
  assertFailure(result129, 'limit', 'L12-129');
  assert.equal(JSON.stringify(result129).includes('items'), false, 'limit 失败不得带部分 items');
});

/* ------------------------------------------------------------------ */
/* L13 pending 不筛选、不泄露                                          */
/* ------------------------------------------------------------------ */

test('L13 不泄露：pending null/[]/有内容都不筛选、不输出；标题、线 id、进度、引文与编号均不回显', () => {
  const makeLine = pending => line('SECRET-LINE', 'SECRET-TITLE', [
    cp(2, 'H2', { pending, progress: 'SECRET-PROGRESS', quote: 'SECRET-QUOTE' }),
    cp(3, 'H3', { pending, progress: 'SECRET-PROGRESS', quote: 'SECRET-QUOTE' }),
  ]);
  const results = [null, [], ['SECRET-PENDING']].map((pending, index) => {
    const ledger = parsedLedgerOf([makeLine(pending)], PROJECT, `L13-${index}`);
    return expectOk(scopeOf({ ledger, chapterId: 'H2', throughOrder: 4 }), `L13-${index}`);
  });
  for (const [index, result] of results.entries()) {
    assert.deepEqual(result, {
      ok: true,
      items: [{ kind: 'checkpoint', at: 0, laterOrders: [3] }],
    }, `L13-${index}：pending 三态不得改变筛选或输出`);
  }
  assertNoEcho(results[0], ['SECRET-TITLE', 'SECRET-LINE', 'SECRET-PROGRESS', 'SECRET-QUOTE', 'SECRET-PENDING', 'P11L', 'M1', 'H2', 'H3', 'sha256'], 'L13');
  assertNoEcho(results[2], ['SECRET-PENDING'], 'L13-待办有内容');

  // 失败同样只含 ok/code，不回显标题、编号或异常文本。
  const badLedger = parsedLedgerOf([
    line('X', 'SECRET-TITLE', [cp(2, 'H3', { progress: 'SECRET-PROGRESS', quote: 'SECRET-QUOTE' })]),
  ], PROJECT, 'L13-bad');
  const failure = run(scopeOf({ ledger: badLedger, chapterId: 'H2', throughOrder: 4 }));
  assertFailure(failure, 'stale', 'L13-bad');
  assertNoEcho(failure, ['SECRET', 'P11L', 'H2', 'H3', 'X', 'sha256'], 'L13-bad');
});

/* ------------------------------------------------------------------ */
/* L14 不改输入、结果不共享                                            */
/* ------------------------------------------------------------------ */

test('L14 不改输入、结果独立：冻结输入可调用，多次调用返回新对象与新数组，改写结果不影响下次与输入', () => {
  const ledger = parsedLedgerOf([
    line('L1', '线', [cp(2, 'H2'), cp(3, 'H3'), cp(4, 'H4')]),
  ], PROJECT, 'L14');
  const scope = scopeOf({ ledger, chapterId: 'H2', throughOrder: 4 });
  const snapshot = structuredClone(scope);
  deepFreeze(scope);

  const first = collectLineTouches(scope);
  assertShape(first, 'L14-first');
  assert.deepEqual(first, {
    ok: true,
    items: [{ kind: 'checkpoint', at: 0, laterOrders: [3, 4] }],
  });
  assert.deepEqual(scope, snapshot, '冻结输入不得被改写');

  const second = collectLineTouches(scope);
  assert.deepEqual(second, first);
  assert.notEqual(first.items, second.items, '两次调用的 items 不得共享数组');
  assert.notEqual(first.items[0], second.items[0], '两次调用的 Touch 不得共享对象');
  assert.notEqual(first.items[0].laterOrders, second.items[0].laterOrders, '两次调用的 laterOrders 不得共享数组');

  // 改写第一次结果，不应影响输入、第二次结果或之后的新调用。
  first.items[0].laterOrders.push(99);
  first.items[0].laterOrders[0] = 0;
  first.items.push({ kind: 'checkpoint', at: 9, laterOrders: [] });
  assert.deepEqual(second, { ok: true, items: [{ kind: 'checkpoint', at: 0, laterOrders: [3, 4] }] }, '第二次结果不应被第一次结果的改写影响');
  const third = collectLineTouches(scope);
  assert.deepEqual(third, { ok: true, items: [{ kind: 'checkpoint', at: 0, laterOrders: [3, 4] }] });
  assert.deepEqual(scope, snapshot, '改写返回结果不得改到输入');
});

/* ------------------------------------------------------------------ */
/* L15 非法输入与异常安全                                              */
/* ------------------------------------------------------------------ */

test('L15 非法输入与异常安全：非普通根、缺/多/符号/访问器/继承键、坏字段、坏索引与坏台账形状一律 invalid 且不抛异常', () => {
  const goodLedger = parsedLedgerOf([line('L1', '线', [cp(2, 'H2')])], PROJECT, 'L15');
  const good = scopeOf({ ledger: goodLedger });
  const validResult = { ok: true, items: [{ kind: 'checkpoint', at: 0, laterOrders: [] }] };

  // 非普通根：原始值、数组、日期、映射、类实例、继承根、函数。
  class ScopeClass {
    constructor() {
      Object.assign(this, good);
    }
  }
  const weirdRoots = [
    undefined, null, 0, 1, 'x', true, false, Symbol('s'), 1n, [], [null],
    new Date(0), new Map(), new Set(), /x/u, () => good, Object.create({ ...good }), new ScopeClass(),
  ];
  for (const [index, value] of weirdRoots.entries()) {
    let result;
    assert.doesNotThrow(() => { result = collectLineTouches(value); }, `weird-${index} 不得抛原生异常`);
    assertFailure(result, 'invalid', `weird-${index}`);
  }

  // 控制键精准：缺键、多键、符号键、非枚举多余键、继承根、访问器、抛错 getter、异常代理。
  const missingLedger = { ...good };
  delete missingLedger.ledger;
  const extraKey = { ...good, extra: 1 };
  const symbolKey = { ...good, [Symbol('extra')]: 1 };
  const nonEnumerableExtra = { ...good };
  Object.defineProperty(nonEnumerableExtra, 'hidden', { enumerable: false, value: 1 });
  const inheritedRoot = Object.create(good);
  const throwingGetter = { ...good };
  Object.defineProperty(throwingGetter, 'throughOrder', {
    enumerable: true,
    configurable: true,
    get() { throw new Error('BOOM-GETTER'); },
  });
  const accessorLedger = { ...good };
  Object.defineProperty(accessorLedger, 'ledger', {
    enumerable: true,
    configurable: true,
    get() { return goodLedger; },
  });
  const throwingProxy = new Proxy(good, { ownKeys() { throw new Error('BOOM-PROXY'); } });
  const revoked = Proxy.revocable(good, {});
  revoked.revoke();
  const keyCases = [
    ['缺 ledger 键', missingLedger],
    ['多余键', extraKey],
    ['符号键', symbolKey],
    ['非枚举多余键', nonEnumerableExtra],
    ['继承根无自身键', inheritedRoot],
    ['抛错 getter', throwingGetter],
    ['ledger 访问器', accessorLedger],
    ['ownKeys 抛错 Proxy', throwingProxy],
    ['撤销 Proxy', revoked.proxy],
  ];
  for (const [label, value] of keyCases) {
    let result;
    assert.doesNotThrow(() => { result = collectLineTouches(value); }, `${label} 不得抛原生异常`);
    assertFailure(result, 'invalid', label);
  }

  // 空原型（普通对象）可用。
  const nullRoot = Object.create(null);
  Object.assign(nullRoot, good);
  assert.deepEqual(collectLineTouches(nullRoot), validResult);

  // 字段形状：编号/章序/索引类型。
  const badFields = [
    ['branchId 空', { branchId: '' }],
    ['branchId 前空白', { branchId: ' M1' }],
    ['branchId 尾空白', { branchId: 'M1 ' }],
    ['branchId 换行', { branchId: 'M1\n' }],
    ['branchId U+2028', { branchId: 'M\u20281' }],
    ['branchId U+2029', { branchId: 'M\u20291' }],
    ['branchId U+0000', { branchId: 'M\u00001' }],
    ['branchId 非字符串', { branchId: 1 }],
    ['chapterId 空', { chapterId: '' }],
    ['chapterId 尾空白', { chapterId: 'H2 ' }],
    ['chapterId 非字符串', { chapterId: 2 }],
    ['throughOrder 0', { throughOrder: 0 }],
    ['throughOrder 负', { throughOrder: -1 }],
    ['throughOrder 小数', { throughOrder: 1.5 }],
    ['throughOrder NaN', { throughOrder: NaN }],
    ['throughOrder Infinity', { throughOrder: Infinity }],
    ['throughOrder 超安全整数', { throughOrder: Number.MAX_SAFE_INTEGER + 1 }],
    ['throughOrder 字符串', { throughOrder: '2' }],
    ['throughOrder null', { throughOrder: null }],
    ['index null', { index: null }],
    ['index 数组', { index: [] }],
    ['index 非普通对象', { index: new Date(0) }],
    ['index projectId 空', { index: { ...baseIndex, projectId: '' } }],
    ['index projectId 前空白', { index: { ...baseIndex, projectId: ' P11L' } }],
  ];
  for (const [label, patch] of badFields) {
    let result;
    assert.doesNotThrow(() => { result = collectLineTouches({ ...good, ...patch }); }, `${label} 不得抛原生异常`);
    assertFailure(result, 'invalid', label);
  }

  // 索引里本模块用到的字段：稀疏数组、坏章序、继承字段。
  const sparseChapters = new Array(2);
  sparseChapters[0] = { id: 'H1', branchId: 'M1', order: 1 };
  const sparseBranches = new Array(1);
  const badIndexCases = [
    ['索引 branches 稀疏', { ...baseIndex, branches: sparseBranches }],
    ['索引 chapters 稀疏', { ...baseIndex, chapters: sparseChapters }],
    ['索引章序 0', { ...baseIndex, chapters: [{ id: 'H1', branchId: 'M1', order: 0 }] }],
    ['索引章缺 branchId', { ...baseIndex, chapters: [{ id: 'H1', order: 1 }] }],
    ['索引章继承字段', { ...baseIndex, chapters: [Object.create({ id: 'H1', branchId: 'M1', order: 1 })] }],
    ['索引支线缺 id', { ...baseIndex, branches: [{ title: '支线', dir: 'main' }] }],
  ];
  for (const [label, index] of badIndexCases) {
    let result;
    assert.doesNotThrow(() => { result = collectLineTouches({ ...good, index }); }, `${label} 不得抛原生异常`);
    assertFailure(result, 'invalid', label);
  }

  // 台账只校验本模块用到的形状：外层、lines/checkpoints 稠密与用到的接点字段。
  const sparseLines = new Array(2);
  sparseLines[0] = { id: 'L1', title: '线', checkpoints: [cp(2, 'H2')] };
  const sparseCheckpoints = new Array(1);
  const badLedgers = [
    ['台账数组', []],
    ['台账字符串', 'x'],
    ['台账 version 2', { version: 2, projectId: PROJECT, lines: [] }],
    ['台账缺 version', { projectId: PROJECT, lines: [] }],
    ['台账 projectId 空白', { version: 1, projectId: ' P11L', lines: [] }],
    ['台账 lines 非数组', { version: 1, projectId: PROJECT, lines: {} }],
    ['台账 lines 稀疏', { version: 1, projectId: PROJECT, lines: sparseLines }],
    ['line 非对象', { version: 1, projectId: PROJECT, lines: [null] }],
    ['line 缺 checkpoints', { version: 1, projectId: PROJECT, lines: [{ id: 'L1', title: '线' }] }],
    ['line checkpoints 空', { version: 1, projectId: PROJECT, lines: [{ id: 'L1', title: '线', checkpoints: [] }] }],
    ['line checkpoints 稀疏', { version: 1, projectId: PROJECT, lines: [{ id: 'L1', title: '线', checkpoints: sparseCheckpoints }] }],
    ['checkpoint 非对象', { version: 1, projectId: PROJECT, lines: [{ id: 'L1', title: '线', checkpoints: [null] }] }],
    ['接点 branchId 空', { version: 1, projectId: PROJECT, lines: [{ id: 'L1', title: '线', checkpoints: [{ ...cp(2, 'H2'), branchId: '' }] }] }],
    ['接点 chapterOrder 0', { version: 1, projectId: PROJECT, lines: [{ id: 'L1', title: '线', checkpoints: [{ ...cp(2, 'H2'), chapterOrder: 0 }] }] }],
    ['接点 chapterOrder 字符串', { version: 1, projectId: PROJECT, lines: [{ id: 'L1', title: '线', checkpoints: [{ ...cp(2, 'H2'), chapterOrder: '2' }] }] }],
    ['接点缺 basis', { version: 1, projectId: PROJECT, lines: [{ id: 'L1', title: '线', checkpoints: [{ branchId: 'M1', chapterOrder: 2, progress: 'x', pending: null }] }] }],
    ['basis 非对象', { version: 1, projectId: PROJECT, lines: [{ id: 'L1', title: '线', checkpoints: [{ ...cp(2, 'H2'), basis: [] }] }] }],
    ['basis 缺 chapterId', { version: 1, projectId: PROJECT, lines: [{ id: 'L1', title: '线', checkpoints: [{ ...cp(2, 'H2'), basis: { revisionId: sha('x'), quote: 'x' } }] }] }],
    ['basis chapterId 空白', { version: 1, projectId: PROJECT, lines: [{ id: 'L1', title: '线', checkpoints: [{ ...cp(2, 'H2'), basis: { ...cp(2, 'H2').basis, chapterId: ' H2' } }] }] }],
  ];
  for (const [label, ledgerValue] of badLedgers) {
    let result;
    assert.doesNotThrow(() => { result = collectLineTouches({ ...good, ledger: ledgerValue }); }, `${label} 不得抛原生异常`);
    assertFailure(result, 'invalid', label);
  }

  // 结构坏优先于范围错：坏台账 + 目标缺失仍是 invalid。
  assertFailure(
    collectLineTouches({ ...good, index: { ...baseIndex, chapters: 'bad' }, ledger: [] }),
    'invalid',
    '坏索引+坏台账+范围错',
  );
});

/* ------------------------------------------------------------------ */
/* L16 编号边界与保留标识                                              */
/* ------------------------------------------------------------------ */

test('L16 编号边界与保留标识：200 单元编号可用、201 拒绝；__proto__/constructor 按普通字符串处理', () => {
  const longBranch = 'b'.repeat(200);
  const longChapter = 'c'.repeat(200);
  const longProject = 'p'.repeat(200);
  const longIndex = makeIndex([[longChapter, 1, longBranch]], {
    projectId: longProject,
    branches: [{ id: longBranch, title: '长支线', dir: 'long' }],
  });
  assert.deepEqual(
    run({
      index: longIndex,
      ledger: null,
      branchId: longBranch,
      chapterId: longChapter,
      throughOrder: 1,
    }),
    { ok: true, items: [] },
    '200 单元的支线、目标章与作品号可用',
  );

  // 201 单元在任何位置都 invalid（200 单元作品号已在上面通过 ledger:null 用例验证）。
  const project201Index = makeIndex([['H1', 1]], { projectId: 'p'.repeat(201) });
  const badLong = [
    ['branchId 201 单元', { ...scopeOf({ ledger: null }), branchId: 'b'.repeat(201) }],
    ['chapterId 201 单元', { ...scopeOf({ ledger: null }), chapterId: 'c'.repeat(201) }],
    ['作品号 201 单元', { index: project201Index, ledger: null, branchId: 'M1', chapterId: 'H1', throughOrder: 1 }],
  ];
  for (const [label, scope] of badLong) {
    assertFailure(collectLineTouches(scope), 'invalid', label);
  }

  // 保留标识：__proto__ 作章 id、constructor 作支线 id、__proto__ 作作品号，按普通字符串匹配。
  const protoIndex = makeIndex([['__proto__', 1, 'constructor']], {
    projectId: '__proto__',
    branches: [{ id: 'constructor', title: '构造支线', dir: 'proto' }],
  });
  const protoLedger = parsedLedgerOf([
    line('L1', '线', [cp(1, '__proto__', { branchId: 'constructor' })]),
  ], '__proto__', 'L16-proto');
  const protoScope = {
    index: protoIndex,
    ledger: protoLedger,
    branchId: 'constructor',
    chapterId: '__proto__',
    throughOrder: 1,
  };
  assert.deepEqual(run(protoScope), {
    ok: true,
    items: [{ kind: 'checkpoint', at: 0, laterOrders: [] }],
  });
  assert.equal(Object.prototype.polluted, undefined, '不得污染原型');
});

/* ------------------------------------------------------------------ */
/* L17 同支同章重复                                                    */
/* ------------------------------------------------------------------ */

test('L17 同一线同支同章重复：原解析器拒绝重复；可信形状中目标/后续/未来章序重复均 stale', () => {
  const rawDuplicate = {
    version: 1,
    projectId: PROJECT,
    lines: [line('L1', '线', [cp(2, 'H2'), cp(2, 'H2')])],
  };
  assert.equal(parsePlotlineLedger(rawDuplicate).ok, false, '原解析器拒绝同支同章重复接点');

  const base = parsedLedgerOf([line('L1', '线', [cp(2, 'H2'), cp(3, 'H3')])], PROJECT, 'L17-base');
  const withDuplicate = (insertAt, extra) => {
    const checkpoints = base.lines[0].checkpoints.map(checkpoint => structuredClone(checkpoint));
    checkpoints.splice(insertAt, 0, structuredClone(extra));
    return { version: 1, projectId: PROJECT, lines: [{ id: 'L1', title: '线', checkpoints }] };
  };
  assertFailure(run(scopeOf({ ledger: withDuplicate(1, cp(2, 'H2')) })), 'stale', 'L17-目标章重复');
  assertFailure(run(scopeOf({ ledger: withDuplicate(1, cp(3, 'H3')) })), 'stale', 'L17-后续章重复');

  // 未来章序（第 5 章，超过截止 4）重复同样 stale，不因未来就不查重。
  const futureBase = parsedLedgerOf([line('L1', '线', [cp(2, 'H2'), cp(5, 'H5')])], PROJECT, 'L17-future');
  const futureCheckpoints = futureBase.lines[0].checkpoints.map(checkpoint => structuredClone(checkpoint));
  futureCheckpoints.push(structuredClone(futureBase.lines[0].checkpoints[1]));
  const futureDuplicate = {
    version: 1,
    projectId: PROJECT,
    lines: [{ id: 'L1', title: '线', checkpoints: futureCheckpoints }],
  };
  assertFailure(run(scopeOf({ ledger: futureDuplicate })), 'stale', 'L17-未来章重复');

  // 对照：不重复的同一台账正常。
  assert.deepEqual(
    expectOk(scopeOf({ ledger: base, chapterId: 'H2', throughOrder: 4 }), 'L17-base'),
    { ok: true, items: [{ kind: 'checkpoint', at: 0, laterOrders: [3] }] },
  );
});

/* ------------------------------------------------------------------ */
/* L18 异项目台账 scope                                                */
/* ------------------------------------------------------------------ */

test('L18 异项目台账 scope：结构合法但作品号不符为 scope；台账结构坏先 invalid', () => {
  const otherLedger = parsedLedgerOf([
    line('L1', '线', [cp(2, 'H2')]),
  ], 'OTHER-PROJECT', 'L18');
  assertFailure(run(scopeOf({ ledger: otherLedger })), 'scope', 'L18-异项目');
  assertFailure(run(scopeOf({ ledger: otherLedger, chapterId: 'HX' })), 'scope', 'L18-异项目+目标缺失');

  // 结构坏优先 invalid：即使目标也缺失。
  const badShapes = [
    ['台账数组', []],
    ['台账字符串', 'x'],
    ['version 错误', { version: 2, projectId: PROJECT, lines: [] }],
    ['缺 version', { projectId: PROJECT, lines: [] }],
    ['projectId 空白', { version: 1, projectId: ' P11L', lines: [] }],
    ['lines 非数组', { version: 1, projectId: PROJECT, lines: {} }],
  ];
  for (const [label, ledger] of badShapes) {
    assertFailure(
      run(scopeOf({ ledger, chapterId: 'HX', throughOrder: 4 })),
      'invalid',
      `L18-${label}`,
    );
  }
});
