/**
 * 0.2.46｜E 主笔取舍：action-retention 的独立单测（schema / parser / render）。
 *
 * 只导入 ../dist/adapters/desktop/action-retention.js 与本轮未改的旧 045 渲染器
 * ../dist/adapters/desktop/action-receipt-hint.js（分线自测把本组源码局部编译到专属临时区，
 * 不写共享 dist）；只用合成编号与确定性数据，不调用模型、真实文件、网络或其它新线模块。
 *
 * 口径：
 * - parseActionRetentions 只认字段值：{actionRef, sawRefs} 两键必有、不许夹带、引用为
 *   act-/saw- + 32 位小写十六进制、不 trim 修复、整批去重、总量 8、深拷贝、不做身份授权。
 * - renderActionChoices 只返回新增“本版可选动作”段：完整成功 stage next 的旧回执必须可被
 *   原 renderActionReceipt 照常展示；actionChoices 必须与回执可选集合（origin=verified 的项、
 *   receipt=verified 的视图，均按原序）严格一致，少/多/错序/错组/重名/夹带一律无新段。
 * - 新段只出现 选用#、视图#（0 起下标 +1）与可复制真实短引用，不出现姓名、原文、私念、
 *   路径、内部 0 起下标，也不声称动作完成或人物记住。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ACTION_RETENTIONS_SCHEMA,
  parseActionRetentions,
  renderActionChoices,
} from '../dist/adapters/desktop/action-retention.js';
import { renderActionReceipt } from '../dist/adapters/desktop/action-receipt-hint.js';

/* ------------------------------------------------------------------ */
/* 合成编号、固定文案与夹具                                            */
/* ------------------------------------------------------------------ */

const hex32 = n => n.toString(16).padStart(32, '0');
const act = n => `act-${hex32(n)}`;
const saw = n => `saw-${hex32(n)}`;

const OLD_TAIL = '只核对试演收件，不证明动作完成或人物感受。';
const TITLE = '本版可选动作（只供同稿审核取舍，不等于写进正文）';
const GUIDE = '在 writing_review.actionRetentions 里逐项填 {actionRef, sawRefs}：sawRefs:[] 只留本人动作；要留所见就填对应视图的引用，未列出的视图不可选。省略字段或空数组即不选；不选不自动记录，也不会自动全留。引用只是备选；同一会话的同一任务中，撤场前可再次明确选择，重审不自动继承；不证明动作完成或人物记得。';

function oldLines(...lines) {
  return ['动作交接', ...lines, OLD_TAIL].join('\n');
}

function newLines(...lines) {
  return [TITLE, ...lines, GUIDE].join('\n');
}

const OLD_BASE = oldLines(
  '第1拍→第2拍 · 未决备注 1 项',
  '- 选用#1 · 单动作 · 来源已核 · 视图#2 已核实收',
  '- 选用#2 · 同刻动作 · 来源已核 · 视图#3 实收未核',
);

function baseReceipt(overrides = {}) {
  return {
    scope: 'stage_next_only',
    fromBeat: 1,
    toBeat: 2,
    unresolvedCount: 1,
    items: [
      { selectedIndex: 0, form: 'act', origin: 'verified', saw: [{ viewIndex: 1, receipt: 'verified' }] },
      { selectedIndex: 1, form: 'with_speech', origin: 'verified', saw: [{ viewIndex: 2, receipt: 'unknown' }] },
    ],
    ...overrides,
  };
}

function baseResponse(overrides = {}) {
  return {
    ok: true,
    action: 'next',
    sceneId: 'SC01',
    beat: 2,
    epoch: 2,
    rows: [],
    inactive: [],
    evidence: [],
    unresolved: ['U01'],
    candidatesOnly: true,
    stateWritten: false,
    actionReceipt: baseReceipt(),
    ...overrides,
  };
}

/** 与 baseReceipt 对应的合法 actionChoices：选用#1 带视图#2，选用#2 无可选视图。 */
function baseChoices() {
  return [
    { selectedIndex: 0, actionRef: act(1), saw: [{ viewIndex: 1, sawRef: saw(2) }] },
    { selectedIndex: 1, actionRef: act(3), saw: [] },
  ];
}

function baseNew() {
  return newLines(
    `- 选用#1：${act(1)}；视图#2：${saw(2)}`,
    `- 选用#2：${act(3)}；无可选视图`,
  );
}

function baseNext(overrides = {}) {
  return { ...baseResponse(), actionChoices: baseChoices(), ...overrides };
}

function withChoices(choices, response = baseResponse()) {
  return { ...response, actionChoices: choices };
}

function without(object, ...keys) {
  const copy = { ...object };
  for (const key of keys) delete copy[key];
  return copy;
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  Object.freeze(value);
  for (const key of Object.keys(value)) deepFreeze(value[key]);
  return value;
}

/** 反例统一核对：不产生新段，且旧段仍逐字保留（A 保留的 renderActionReceipt 调用不受影响）。 */
function expectNoNewSection(label, value) {
  assert.equal(renderActionChoices(value), undefined, `${label}：不得产生新段`);
  assert.equal(renderActionReceipt(value), OLD_BASE, `${label}：旧段应逐字保留`);
}

/* ------------------------------------------------------------------ */
/* E01 正确多项 + 原序不连续 + 未知不可选                              */
/* ------------------------------------------------------------------ */

test('E01 正确多项与原序不连续：跳号按 +1 显示；来源未核项、实收未核视图不列可选', () => {
  const receipt = baseReceipt({
    fromBeat: 5,
    toBeat: 6,
    unresolvedCount: 0,
    items: [
      { selectedIndex: 0, form: 'act', origin: 'unknown', saw: [{ viewIndex: 0, receipt: 'verified' }] },
      {
        selectedIndex: 2,
        form: 'act',
        origin: 'verified',
        saw: [
          { viewIndex: 1, receipt: 'unknown' },
          { viewIndex: 3, receipt: 'verified' },
          { viewIndex: 5, receipt: 'verified' },
        ],
      },
      { selectedIndex: 4, form: 'with_speech', origin: 'verified', saw: [] },
    ],
  });
  const choices = [
    { selectedIndex: 2, actionRef: act(0x11), saw: [{ viewIndex: 3, sawRef: saw(0x21) }, { viewIndex: 5, sawRef: saw(0x22) }] },
    { selectedIndex: 4, actionRef: act(0x12), saw: [] },
  ];
  const value = baseResponse({ beat: 6, unresolved: [], actionReceipt: receipt, actionChoices: choices });

  const expectedOld = oldLines(
    '第5拍→第6拍 · 未决备注 0 项',
    '- 选用#1 · 单动作 · 来源未核 · 视图#1 已核实收',
    '- 选用#3 · 单动作 · 来源已核 · 视图#2 实收未核、视图#4 已核实收、视图#6 已核实收',
    '- 选用#5 · 同刻动作 · 来源已核 · 本次无可见转送',
  );
  const expectedNew = newLines(
    `- 选用#3：${act(0x11)}；视图#4：${saw(0x21)}；视图#6：${saw(0x22)}`,
    `- 选用#5：${act(0x12)}；无可选视图`,
  );

  assert.equal(renderActionChoices(value), expectedNew);
  assert.equal(renderActionReceipt(value), expectedOld, '旧段逐字保留');
  assert.equal(expectedNew.includes('动作交接'), false, '新段不包含旧段');
  assert.equal(expectedNew.includes(OLD_TAIL), false);
  assert.equal(expectedNew.includes('选用#1'), false, '来源未核项不列可选');
  assert.equal(expectedNew.includes('选用#4'), false);
  assert.equal(expectedNew.includes('视图#1'), false, '来源未核项下的视图不列可选');
  assert.equal(expectedNew.includes('视图#2'), false, '实收未核视图不列可选');
  assert.equal(expectedNew.split('\n').length, 4, '标题 + 2 项 + 说明');
});

/* ------------------------------------------------------------------ */
/* E02 正确单项 + 上限下标 + 空视图措辞                                */
/* ------------------------------------------------------------------ */

test('E02 正确单项与边界下标：selectedIndex=5/viewIndex=7 显示为 选用#6/视图#8；无视图写“无可选视图”', () => {
  const receiptA = baseReceipt({
    unresolvedCount: 0,
    items: [{
      selectedIndex: 5,
      form: 'act',
      origin: 'verified',
      saw: [{ viewIndex: 0, receipt: 'unknown' }, { viewIndex: 7, receipt: 'verified' }],
    }],
  });
  const valueA = baseResponse({
    unresolved: [],
    actionReceipt: receiptA,
    actionChoices: [{ selectedIndex: 5, actionRef: act(0x31), saw: [{ viewIndex: 7, sawRef: saw(0x41) }] }],
  });
  assert.equal(renderActionChoices(valueA), newLines(`- 选用#6：${act(0x31)}；视图#8：${saw(0x41)}`));
  assert.equal(renderActionReceipt(valueA), oldLines(
    '第1拍→第2拍 · 未决备注 0 项',
    '- 选用#6 · 单动作 · 来源已核 · 视图#1 实收未核、视图#8 已核实收',
  ));

  const receiptB = baseReceipt({
    unresolvedCount: 0,
    items: [{ selectedIndex: 5, form: 'act', origin: 'verified', saw: [] }],
  });
  const valueB = baseResponse({
    unresolved: [],
    actionReceipt: receiptB,
    actionChoices: [{ selectedIndex: 5, actionRef: act(0x32), saw: [] }],
  });
  const textB = renderActionChoices(valueB);
  assert.equal(textB, newLines(`- 选用#6：${act(0x32)}；无可选视图`));
  assert.equal(textB.split('\n').length, 3, '标题 + 1 项 + 说明');
  assert.equal(textB.includes('视图#'), false, '没有可选视图时不出现视图#');
});

/* ------------------------------------------------------------------ */
/* E03 两类未知不可列作可选                                            */
/* ------------------------------------------------------------------ */

test('E03 来源未核整项不可选、实收未核视图不可选；不得靠另一侧已核混入', () => {
  // A) 回执只有来源未核项（即使实收已核）：不产生新段；列它即不安全降级。
  const unknownReceipt = baseReceipt({
    unresolvedCount: 0,
    items: [{ selectedIndex: 0, form: 'act', origin: 'unknown', saw: [{ viewIndex: 0, receipt: 'verified' }] }],
  });
  const unknownBase = baseResponse({ unresolved: [], actionReceipt: unknownReceipt });
  const unknownOld = oldLines('第1拍→第2拍 · 未决备注 0 项', '- 选用#1 · 单动作 · 来源未核 · 视图#1 已核实收');
  assert.equal(renderActionChoices(unknownBase), undefined, '旧的合法回执无新段');
  assert.equal(renderActionReceipt(unknownBase), unknownOld);
  assert.equal(renderActionChoices({ ...unknownBase, actionChoices: [] }), undefined, '无合格项时 [] 也不产生新段');
  const listedUnknown = {
    ...unknownBase,
    actionChoices: [{ selectedIndex: 0, actionRef: act(0x51), saw: [{ viewIndex: 0, sawRef: saw(0x52) }] }],
  };
  assert.equal(renderActionChoices(listedUnknown), undefined, '来源未核项不得列作可选');
  assert.equal(renderActionReceipt(listedUnknown), unknownOld, '旧段仍可展示');

  // B) 同一动作下已核/未核视图混合：只列已核视图；列未核视图或只列未核视图都拒绝。
  const mixedReceipt = baseReceipt({
    items: [
      { selectedIndex: 0, form: 'act', origin: 'verified', saw: [{ viewIndex: 0, receipt: 'verified' }, { viewIndex: 1, receipt: 'unknown' }] },
      { selectedIndex: 1, form: 'with_speech', origin: 'verified', saw: [] },
    ],
  });
  const mixedBase = baseResponse({ actionReceipt: mixedReceipt });
  const mixedOld = oldLines(
    '第1拍→第2拍 · 未决备注 1 项',
    '- 选用#1 · 单动作 · 来源已核 · 视图#1 已核实收、视图#2 实收未核',
    '- 选用#2 · 同刻动作 · 来源已核 · 本次无可见转送',
  );
  const goodMixed = withChoices([
    { selectedIndex: 0, actionRef: act(0x53), saw: [{ viewIndex: 0, sawRef: saw(0x54) }] },
    { selectedIndex: 1, actionRef: act(0x55), saw: [] },
  ], mixedBase);
  assert.equal(renderActionChoices(goodMixed), newLines(
    `- 选用#1：${act(0x53)}；视图#1：${saw(0x54)}`,
    `- 选用#2：${act(0x55)}；无可选视图`,
  ));
  assert.equal(renderActionChoices(goodMixed).includes('视图#2'), false, '实收未核视图不列可选');
  const withUnknownView = withChoices([
    { selectedIndex: 0, actionRef: act(0x53), saw: [{ viewIndex: 0, sawRef: saw(0x54) }, { viewIndex: 1, sawRef: saw(0x56) }] },
    { selectedIndex: 1, actionRef: act(0x55), saw: [] },
  ], mixedBase);
  assert.equal(renderActionChoices(withUnknownView), undefined, '实收未核视图混入即拒绝');
  assert.equal(renderActionReceipt(withUnknownView), mixedOld);
  const onlyUnknownView = withChoices([
    { selectedIndex: 0, actionRef: act(0x53), saw: [{ viewIndex: 1, sawRef: saw(0x56) }] },
    { selectedIndex: 1, actionRef: act(0x55), saw: [] },
  ], mixedBase);
  assert.equal(renderActionChoices(onlyUnknownView), undefined, '只选实收未核视图即拒绝');
  assert.equal(renderActionReceipt(onlyUnknownView), mixedOld);

  // C) 来源已核但所有视图实收未核：可只留本人（sawRefs 空），不列任何视图。
  const unknownViewsReceipt = baseReceipt({
    unresolvedCount: 0,
    items: [{ selectedIndex: 0, form: 'act', origin: 'verified', saw: [{ viewIndex: 2, receipt: 'unknown' }] }],
  });
  const onlySelf = baseResponse({
    unresolved: [],
    actionReceipt: unknownViewsReceipt,
    actionChoices: [{ selectedIndex: 0, actionRef: act(0x57), saw: [] }],
  });
  const onlySelfText = renderActionChoices(onlySelf);
  assert.equal(onlySelfText, newLines(`- 选用#1：${act(0x57)}；无可选视图`));
  assert.equal(onlySelfText.includes('saw-'), false, '没有可选视图时不出现所见引用');

  // D) 来源未核项排在前面、来源已核项排在后面：只列后者且原序不错位。
  const twoItemsReceipt = baseReceipt({
    items: [
      { selectedIndex: 0, form: 'act', origin: 'unknown', saw: [{ viewIndex: 0, receipt: 'verified' }] },
      { selectedIndex: 2, form: 'act', origin: 'verified', saw: [{ viewIndex: 1, receipt: 'verified' }] },
    ],
  });
  const twoItemsBase = baseResponse({ actionReceipt: twoItemsReceipt });
  const goodTwo = withChoices([
    { selectedIndex: 2, actionRef: act(0x58), saw: [{ viewIndex: 1, sawRef: saw(0x59) }] },
  ], twoItemsBase);
  assert.equal(renderActionChoices(goodTwo), newLines(`- 选用#3：${act(0x58)}；视图#2：${saw(0x59)}`));
  assert.equal(renderActionChoices(withChoices([
    { selectedIndex: 0, actionRef: act(0x5a), saw: [{ viewIndex: 0, sawRef: saw(0x5b) }] },
    { selectedIndex: 2, actionRef: act(0x58), saw: [{ viewIndex: 1, sawRef: saw(0x59) }] },
  ], twoItemsBase)), undefined, '来源未核项混入整批拒绝');
  assert.equal(renderActionChoices(withChoices([
    { selectedIndex: 0, actionRef: act(0x5a), saw: [{ viewIndex: 0, sawRef: saw(0x5b) }] },
  ], twoItemsBase)), undefined, '只列来源未核项拒绝');
});

/* ------------------------------------------------------------------ */
/* E04 旧值、普通失败、缺字段、空数组                                  */
/* ------------------------------------------------------------------ */

test('E04 旧值或普通失败：旧 045 回执仍可合法展示但无新段；失败/非 next/缺字段/空数组一律无新段', () => {
  const legacy = baseResponse();
  assert.equal(renderActionChoices(legacy), undefined, '旧 045 回执（无 actionChoices）无新段');
  assert.equal(renderActionReceipt(legacy), OLD_BASE, '旧 045 回执本身仍可合法展示');

  const next = baseNext();
  const invalidNext = [
    ['失败回包 ok:false', { ...next, ok: false, code: 'stage_dispatch_failed', message: '合成失败' }],
    ['ok 为字符串 "true"', { ...next, ok: 'true' }],
    ['其它动作 select', { ...next, action: 'select' }],
    ['action 缺失', without(next, 'action')],
    ['candidatesOnly 为 false', { ...next, candidatesOnly: false }],
    ['stateWritten 为 true', { ...next, stateWritten: true }],
    ['回包 beat 与 toBeat 不符', { ...next, beat: 3 }],
    ['unresolved 数量与 unresolvedCount 不符', { ...next, unresolved: [] }],
    ['actionReceipt 缺失', without(next, 'actionReceipt')],
    ['回执 scope 错', { ...next, actionReceipt: baseReceipt({ scope: 'stage_all' }) }],
    ['回执 unresolvedCount 不符', { ...next, actionReceipt: baseReceipt({ unresolvedCount: 2 }) }],
  ];
  for (const [label, value] of invalidNext) {
    assert.equal(renderActionChoices(value), undefined, label);
    assert.equal(renderActionReceipt(value), undefined, `${label}：旧段也不显示`);
  }

  assert.equal(renderActionChoices(without(next, 'actionChoices')), undefined, '缺 actionChoices 字段');
  assert.equal(renderActionReceipt(without(next, 'actionChoices')), OLD_BASE);
  assert.equal(renderActionChoices(without(next, 'actionChoices', 'actionReceipt')), undefined);
  assert.equal(renderActionChoices(without(legacy, 'candidatesOnly', 'stateWritten')), undefined);

  // 回执有合格项时，空数组是“少一项”，不产生新段；旧段仍在。
  assert.equal(renderActionChoices({ ...next, actionChoices: [] }), undefined, '有合格项但 actionChoices 为空');
  assert.equal(renderActionReceipt({ ...next, actionChoices: [] }), OLD_BASE);

  // 回执没有合格项时，空数组也不产生空段。
  const noEligibleReceipt = baseReceipt({
    items: [{ selectedIndex: 0, form: 'act', origin: 'unknown', saw: [{ viewIndex: 0, receipt: 'verified' }] }],
  });
  const noEligible = baseResponse({ actionReceipt: noEligibleReceipt });
  assert.equal(renderActionChoices({ ...noEligible, actionChoices: [] }), undefined);
  assert.equal(renderActionChoices(noEligible), undefined);

  for (const [label, bad] of [
    ['null', null], ['undefined', undefined], ['字符串', '[]'], ['对象', {}],
    ['数字', 1], ['布尔', true], ['函数', () => []],
  ]) {
    assert.equal(renderActionChoices({ ...next, actionChoices: bad }), undefined, `actionChoices=${label}`);
    assert.equal(renderActionReceipt({ ...next, actionChoices: bad }), OLD_BASE, `actionChoices=${label}：旧段仍在`);
  }
});

/* ------------------------------------------------------------------ */
/* E05 错序、错组、跨项重号、少/多一项                                 */
/* ------------------------------------------------------------------ */

test('E05 错序错组与少多一项：动作/视图顺序、归属、跨项重号任一不符都不产生新段', () => {
  const receipt = baseReceipt({
    items: [
      { selectedIndex: 0, form: 'act', origin: 'verified', saw: [{ viewIndex: 1, receipt: 'verified' }, { viewIndex: 2, receipt: 'verified' }] },
      { selectedIndex: 3, form: 'with_speech', origin: 'verified', saw: [{ viewIndex: 4, receipt: 'verified' }] },
    ],
  });
  const base = baseResponse({ actionReceipt: receipt });
  const oldExpected = oldLines(
    '第1拍→第2拍 · 未决备注 1 项',
    '- 选用#1 · 单动作 · 来源已核 · 视图#2 已核实收、视图#3 已核实收',
    '- 选用#4 · 同刻动作 · 来源已核 · 视图#5 已核实收',
  );
  const valid = withChoices([
    { selectedIndex: 0, actionRef: act(0x61), saw: [{ viewIndex: 1, sawRef: saw(0x71) }, { viewIndex: 2, sawRef: saw(0x72) }] },
    { selectedIndex: 3, actionRef: act(0x62), saw: [{ viewIndex: 4, sawRef: saw(0x73) }] },
  ], base);
  assert.equal(renderActionChoices(valid), newLines(
    `- 选用#1：${act(0x61)}；视图#2：${saw(0x71)}；视图#3：${saw(0x72)}`,
    `- 选用#4：${act(0x62)}；视图#5：${saw(0x73)}`,
  ));
  assert.equal(renderActionReceipt(valid), oldExpected);

  const first = { selectedIndex: 0, actionRef: act(0x61), saw: [{ viewIndex: 1, sawRef: saw(0x71) }, { viewIndex: 2, sawRef: saw(0x72) }] };
  const second = { selectedIndex: 3, actionRef: act(0x62), saw: [{ viewIndex: 4, sawRef: saw(0x73) }] };
  const cases = [
    ['动作错序：两项颠倒', [second, first]],
    ['视图错序：同一动作内倒序', [{ ...first, saw: [first.saw[1], first.saw[0]] }, second]],
    ['选用号错位', [{ ...first, selectedIndex: 3 }, second]],
    ['视图归属错组：把视图#5 挂到选用#1', [{ ...first, saw: [first.saw[0], { viewIndex: 4, sawRef: saw(0x74) }] }, second]],
    ['视图归属错组：第二项改用视图#2', [first, { ...second, saw: [{ viewIndex: 2, sawRef: saw(0x75) }] }]],
    ['跨项重号：动作引用重复', [{ ...first, actionRef: act(0x61) }, { ...second, actionRef: act(0x61) }]],
    ['跨项重号：所见引用重复', [first, { ...second, saw: [{ viewIndex: 4, sawRef: saw(0x71) }] }]],
    ['项内重号：同一所见引用两次', [{ ...first, saw: [{ viewIndex: 1, sawRef: saw(0x71) }, { viewIndex: 2, sawRef: saw(0x71) }] }, second]],
    ['少一项动作', [first]],
    ['多一项动作', [first, second, { selectedIndex: 5, actionRef: act(0x63), saw: [] }]],
    ['少一个视图', [{ ...first, saw: [first.saw[0]] }, second]],
    ['多一个视图', [{ ...first, saw: [...first.saw, { viewIndex: 4, sawRef: saw(0x76) }] }, second]],
  ];
  for (const [label, choices] of cases) {
    const value = withChoices(choices, base);
    assert.equal(renderActionChoices(value), undefined, label);
    assert.equal(renderActionReceipt(value), oldExpected, `${label}：旧段逐字保留`);
  }
});

/* ------------------------------------------------------------------ */
/* E06 夹带字段、缺键、换键、非普通对象                                */
/* ------------------------------------------------------------------ */

test('E06 夹带字段与严格键：parser 与 render 都拒绝额外键、缺键、换键、符号键、不可枚举键与数组自有键', () => {
  const pickBase = { actionRef: act(0x101), sawRefs: [saw(0x102), saw(0x103)] };
  assert.deepEqual(parseActionRetentions([{ ...pickBase }]), [{ ...pickBase }], '基线合法');

  for (const [key, value] of [
    ['actor', 'CANARY_ACTOR'], ['text', 'CANARY_TEXT'], ['privateNote', 'CANARY_NOTE'],
    ['selectedIndex', 0], ['origin', 'verified'], ['relation', 'keep'], ['hash', 'a'.repeat(64)],
    ['confirm', true], ['sawRef', saw(0x104)], ['views', []], ['name', 'CANARY_NAME'], ['note', 'CANARY'],
  ]) {
    assert.equal(parseActionRetentions([{ ...pickBase, [key]: value }]), undefined, `pick 夹带 ${key}`);
  }
  assert.equal(parseActionRetentions([{ sawRefs: pickBase.sawRefs }]), undefined, 'pick 缺 actionRef');
  assert.equal(parseActionRetentions([{ actionRef: pickBase.actionRef }]), undefined, 'pick 缺 sawRefs');
  assert.equal(parseActionRetentions([{ ref: pickBase.actionRef, sawRefs: pickBase.sawRefs }]), undefined, '换键 ref');
  assert.equal(parseActionRetentions([{ actionRef: pickBase.actionRef, views: pickBase.sawRefs }]), undefined, '换键 views');
  assert.equal(parseActionRetentions([{}]), undefined, '空对象');

  const withSymbol = { ...pickBase };
  withSymbol[Symbol('CANARY_SYMBOL')] = 1;
  assert.equal(parseActionRetentions([withSymbol]), undefined, 'pick 符号键');
  const withHidden = { ...pickBase };
  Object.defineProperty(withHidden, 'hidden', { value: 1, enumerable: false });
  assert.equal(parseActionRetentions([withHidden]), undefined, 'pick 不可枚举键');

  const picksWithProp = [{ ...pickBase }];
  picksWithProp.extra = 'x';
  assert.equal(parseActionRetentions(picksWithProp), undefined, '顶层数组夹带自有键');
  const picksHidden = [{ ...pickBase }];
  Object.defineProperty(picksHidden, 'hidden', { value: 1, enumerable: false });
  assert.equal(parseActionRetentions(picksHidden), undefined, '顶层数组不可枚举键');
  const picksSymbol = [{ ...pickBase }];
  picksSymbol[Symbol('CANARY')] = 1;
  assert.equal(parseActionRetentions(picksSymbol), undefined, '顶层数组符号键');

  const sawWithProp = [saw(0x102)];
  sawWithProp.extra = 'x';
  assert.equal(parseActionRetentions([{ actionRef: pickBase.actionRef, sawRefs: sawWithProp }]), undefined, 'sawRefs 数组夹带自有键');
  const sawSymbol = [saw(0x102)];
  sawSymbol[Symbol('CANARY')] = 1;
  assert.equal(parseActionRetentions([{ actionRef: pickBase.actionRef, sawRefs: sawSymbol }]), undefined, 'sawRefs 数组符号键');

  class FakePick {
    constructor() {
      Object.assign(this, pickBase);
    }
  }
  for (const [label, bad] of [
    ['类实例', new FakePick()], ['Date', new Date()], ['Map', new Map()],
    ['数组', [pickBase]], ['字符串', 'x'], ['数字', 1], ['null', null],
  ]) {
    assert.equal(parseActionRetentions([bad]), undefined, `pick 为${label}`);
  }
  // 045 约定允许 null 原型的普通记录；返回仍是普通对象副本。
  const nullProto = Object.assign(Object.create(null), { actionRef: act(0x105), sawRefs: [saw(0x106)] });
  assert.deepEqual(parseActionRetentions([nullProto]), [{ actionRef: act(0x105), sawRefs: [saw(0x106)] }]);

  // render：actionChoices 项、saw 项、数组自身的夹带字段都必须拒绝。
  const choiceWith = (index, patch) => {
    const choices = baseChoices();
    choices[index] = { ...choices[index], ...patch };
    return choices;
  };
  for (const [key, value] of [
    ['actor', 'CANARY_ACTOR'], ['text', 'CANARY_TEXT'], ['privateNote', 'CANARY_NOTE'], ['name', 'CANARY_NAME'],
    ['origin', 'verified'], ['form', 'act'], ['sawRefs', []], ['hash', 'x'], ['confirm', true],
  ]) {
    expectNoNewSection(`choice 夹带 ${key}`, withChoices(choiceWith(0, { [key]: value })));
  }
  const missingChoice = key => {
    const choices = baseChoices();
    delete choices[0][key];
    return withChoices(choices);
  };
  for (const key of ['selectedIndex', 'actionRef', 'saw']) {
    expectNoNewSection(`choice 缺 ${key}`, missingChoice(key));
  }
  const renamedChoice = baseChoices();
  renamedChoice[0] = { selectedIndex: 0, ref: act(0x111), views: [] };
  expectNoNewSection('choice 换键 ref/views', withChoices(renamedChoice));

  const sawWith = patch => {
    const choices = baseChoices();
    choices[0].saw[0] = { ...choices[0].saw[0], ...patch };
    return withChoices(choices);
  };
  for (const [key, value] of [
    ['fragment', 'CANARY_FRAGMENT'], ['holder', 'CANARY_HOLDER'], ['actor', 'CANARY_ACTOR'],
    ['receipt', 'verified'], ['recognizedFrom', 'CANARY_FROM'], ['text', 'CANARY_TEXT'],
  ]) {
    expectNoNewSection(`saw 夹带 ${key}`, sawWith({ [key]: value }));
  }
  const missingSaw = key => {
    const choices = baseChoices();
    delete choices[0].saw[0][key];
    return withChoices(choices);
  };
  for (const key of ['viewIndex', 'sawRef']) {
    expectNoNewSection(`saw 缺 ${key}`, missingSaw(key));
  }

  const symbolChoice = baseChoices();
  symbolChoice[0][Symbol('CANARY')] = 1;
  expectNoNewSection('choice 符号键', withChoices(symbolChoice));
  const hiddenChoice = baseChoices();
  Object.defineProperty(hiddenChoice[0], 'hidden', { value: 1, enumerable: false });
  expectNoNewSection('choice 不可枚举键', withChoices(hiddenChoice));
  const symbolSaw = baseChoices();
  symbolSaw[0].saw[0][Symbol('CANARY')] = 1;
  expectNoNewSection('saw 符号键', withChoices(symbolSaw));
  const hiddenSaw = baseChoices();
  Object.defineProperty(hiddenSaw[0].saw[0], 'hidden', { value: 1, enumerable: false });
  expectNoNewSection('saw 不可枚举键', withChoices(hiddenSaw));

  const choicesWithProp = baseChoices();
  choicesWithProp.extra = 'x';
  expectNoNewSection('actionChoices 数组夹带自有键', withChoices(choicesWithProp));
  const choicesHidden = baseChoices();
  Object.defineProperty(choicesHidden, 'hidden', { value: 1, enumerable: false });
  expectNoNewSection('actionChoices 数组不可枚举键', withChoices(choicesHidden));
  const choicesSymbol = baseChoices();
  choicesSymbol[Symbol('CANARY')] = 1;
  expectNoNewSection('actionChoices 数组符号键', withChoices(choicesSymbol));
  const sawArrayWithProp = baseChoices();
  sawArrayWithProp[0].saw.extra = 'x';
  expectNoNewSection('saw 数组夹带自有键', withChoices(sawArrayWithProp));

  class FakeChoice {
    constructor() {
      Object.assign(this, baseChoices()[0]);
    }
  }
  const nonPlain = [
    ['choice 为 null', choices => { choices[0] = null; }],
    ['choice 为数组', choices => { choices[0] = [choices[0]]; }],
    ['choice 为类实例', choices => { choices[0] = new FakeChoice(); }],
    ['saw 为字符串', choices => { choices[0].saw[0] = 'x'; }],
    ['saw 为 null', choices => { choices[0].saw[0] = null; }],
    ['saw 为数组', choices => { choices[0].saw[0] = [choices[0].saw[0]]; }],
    ['saw 为非数组', choices => { choices[0].saw = { 0: choices[0].saw[0] }; }],
  ];
  for (const [label, mutate] of nonPlain) {
    const choices = baseChoices();
    mutate(choices);
    expectNoNewSection(label, withChoices(choices));
  }
});

/* ------------------------------------------------------------------ */
/* E07 引用格式与输入类型                                              */
/* ------------------------------------------------------------------ */

test('E07 错误格式与不 trim：前缀/大小写/长度/空白/换行/类型不符都不接受；schema pattern 同口径', () => {
  const basePick = { actionRef: act(0x201), sawRefs: [saw(0x202)] };
  assert.deepEqual(parseActionRetentions([basePick]), [basePick], '基线合法');

  for (const [label, value] of [
    ['空串', ''], ['只有前缀', 'act-'], ['31 位', `act-${'0'.repeat(31)}`], ['33 位', `act-${'0'.repeat(33)}`],
    ['大写十六进制', `act-${'A'.repeat(32)}`], ['大写前缀', `ACT-${'0'.repeat(32)}`],
    ['saw 前缀', `saw-${'0'.repeat(32)}`], ['下划线前缀', `act_${'0'.repeat(32)}`],
    ['尾随换行', `${act(0x201)}\n`], ['前导空格', ` ${act(0x201)}`], ['尾随空格', `${act(0x201)} `],
    ['内部空格', `act-${'0'.repeat(16)} ${'0'.repeat(15)}`], ['非十六进制 g', `act-${'0'.repeat(31)}g`],
    ['全角数字', `act-${'０'.repeat(32)}`], ['String 对象', new String(act(0x201))],
    ['数字', 1], ['null', null], ['undefined', undefined], ['布尔', true],
    ['数组', [act(0x201)]], ['对象', { ref: act(0x201) }],
  ]) {
    assert.equal(parseActionRetentions([{ actionRef: value, sawRefs: [] }]), undefined, `actionRef ${label}`);
  }

  for (const [label, value] of [
    ['空串', ''], ['只有前缀', 'saw-'], ['31 位', `saw-${'0'.repeat(31)}`], ['33 位', `saw-${'0'.repeat(33)}`],
    ['大写十六进制', `saw-${'F'.repeat(32)}`], ['act 前缀', `act-${'0'.repeat(32)}`],
    ['尾随换行', `${saw(0x202)}\n`], ['前导空格', ` ${saw(0x202)}`], ['尾随空格', `${saw(0x202)} `],
    ['String 对象', new String(saw(0x202))], ['数字', 2], ['null', null], ['undefined', undefined],
    ['布尔', false], ['数组', [saw(0x202)]], ['对象', { ref: saw(0x202) }],
  ]) {
    assert.equal(parseActionRetentions([{ actionRef: act(0x201), sawRefs: [value] }]), undefined, `sawRef ${label}`);
  }

  for (const [label, bad] of [
    ['null', null], ['undefined', undefined], ['字符串', '[]'], ['对象', {}],
    ['类数组对象', { 0: basePick, length: 1 }], ['Set', new Set([basePick])], ['Map', new Map()],
    ['TypedArray', new Uint8Array(2)], ['数字', 1], ['布尔', true],
    ['函数', () => [basePick]], ['Date', new Date()],
  ]) {
    assert.equal(parseActionRetentions(bad), undefined, `raw 为${label}`);
  }
  for (const [label, bad] of [
    ['null', null], ['undefined', undefined], ['字符串', 'saw'], ['对象', {}],
    ['类数组对象', { 0: saw(0x202), length: 1 }], ['Set', new Set([saw(0x202)])],
  ]) {
    assert.equal(parseActionRetentions([{ actionRef: act(0x201), sawRefs: bad }]), undefined, `sawRefs 为${label}`);
  }

  // render 引用格式错误（含尾随换行与首尾空白）都不产生新段，旧段仍在。
  const base = baseNext();
  for (const [label, value] of [
    ['大写十六进制', `act-${'A'.repeat(32)}`], ['错前缀', `saw-${'0'.repeat(32)}`],
    ['短一位', act(1).slice(0, -1)], ['长一位', `${act(1)}0`],
    ['尾随换行', `${act(1)}\n`], ['尾随空格', `${act(1)} `], ['前导空格', ` ${act(1)}`],
    ['非字符串', 1], ['null', null],
  ]) {
    const choices = baseChoices();
    choices[0] = { ...choices[0], actionRef: value };
    expectNoNewSection(`render actionRef ${label}`, { ...base, actionChoices: choices });
  }
  for (const [label, value] of [
    ['大写十六进制', `saw-${'F'.repeat(32)}`], ['错前缀', `act-${'0'.repeat(32)}`],
    ['短一位', saw(2).slice(0, -1)], ['长一位', `${saw(2)}0`],
    ['尾随换行', `${saw(2)}\n`], ['尾随空格', `${saw(2)} `], ['前导空格', ` ${saw(2)}`],
    ['非字符串', 2], ['null', null],
  ]) {
    const choices = baseChoices();
    choices[0].saw[0] = { ...choices[0].saw[0], sawRef: value };
    expectNoNewSection(`render sawRef ${label}`, { ...base, actionChoices: choices });
  }
  for (const [label, value] of [
    ['字符串 "1"', '1'], ['浮点 1.5', 1.5], ['负数', -1], ['越界 8', 8], ['NaN', Number.NaN], ['null', null], ['undefined', undefined],
  ]) {
    const choices = baseChoices();
    choices[0].saw[0] = { ...choices[0].saw[0], viewIndex: value };
    expectNoNewSection(`render viewIndex ${label}`, { ...base, actionChoices: choices });
  }
  for (const [label, value] of [
    ['字符串 "0"', '0'], ['浮点 0.5', 0.5], ['错位 2', 2], ['null', null], ['undefined', undefined],
  ]) {
    const choices = baseChoices();
    choices[0] = { ...choices[0], selectedIndex: value };
    expectNoNewSection(`render selectedIndex ${label}`, { ...base, actionChoices: choices });
  }

  // schema 的 pattern 与本 parser 同口径（尾部换行由 parser 的定长检查单独兜住）。
  const actionPattern = new RegExp(ACTION_RETENTIONS_SCHEMA.items.properties.actionRef.pattern);
  const sawPattern = new RegExp(ACTION_RETENTIONS_SCHEMA.items.properties.sawRefs.items.pattern);
  assert.equal(actionPattern.test(act(0x201)), true);
  assert.equal(sawPattern.test(saw(0x202)), true);
  for (const bad of [
    `ACT-${'0'.repeat(32)}`, `act-${'A'.repeat(32)}`, `act-${'0'.repeat(31)}`, `act-${'0'.repeat(33)}`,
    `saw-${'0'.repeat(32)}`, `act-${'0'.repeat(31)}g`, ` ${act(0x201)}`, `${act(0x201)} `,
  ]) {
    assert.equal(actionPattern.test(bad), false, `schema actionRef 不应匹配 ${JSON.stringify(bad)}`);
  }
  for (const bad of [
    `SAW-${'0'.repeat(32)}`, `saw-${'F'.repeat(32)}`, `saw-${'0'.repeat(31)}`, `saw-${'0'.repeat(33)}`,
    `act-${'0'.repeat(32)}`, `${saw(0x202)}\n`, ` ${saw(0x202)}`,
  ]) {
    assert.equal(sawPattern.test(bad), false, `schema sawRef 不应匹配 ${JSON.stringify(bad)}`);
  }
});

/* ------------------------------------------------------------------ */
/* E08 空与超限                                                        */
/* ------------------------------------------------------------------ */

test('E08 空与超限：parser 的 8 项/8 视图/合计 8 边界；render 的空段、少多一项与回执上限', () => {
  const picks = (count, sawPer = 0) => Array.from({ length: count }, (_, i) => ({
    actionRef: act(0x200 + i),
    sawRefs: Array.from({ length: sawPer }, (_, j) => saw(0x400 + i * 16 + j)),
  }));

  assert.deepEqual(parseActionRetentions([]), [], '合法 [] 返回 []');
  assert.deepEqual(parseActionRetentions(picks(1, 0)), picks(1, 0), '单动作无视图');
  assert.deepEqual(parseActionRetentions(picks(8, 0)), picks(8, 0), '8 个动作、0 个所见');
  assert.deepEqual(parseActionRetentions(picks(1, 8)), picks(1, 8), '1 个动作、8 个所见');
  assert.deepEqual(parseActionRetentions(picks(4, 2)), picks(4, 2), '4 个动作、合计 8 个所见');
  assert.deepEqual(parseActionRetentions(picks(8, 1)), picks(8, 1), '8 个动作各 1 个所见，合计 8');

  const eightWithOneFull = picks(8, 0);
  eightWithOneFull[0].sawRefs = Array.from({ length: 8 }, (_, j) => saw(0x500 + j));
  assert.deepEqual(parseActionRetentions(eightWithOneFull), eightWithOneFull, '8 个动作其中一项 8 个所见，合计 8');

  assert.equal(parseActionRetentions(picks(9, 0)), undefined, '9 个动作超限');
  assert.equal(parseActionRetentions(picks(1, 9)), undefined, '单动作 9 个所见超限');
  const totalNine = picks(2, 0);
  totalNine[0].sawRefs = Array.from({ length: 5 }, (_, j) => saw(0x520 + j));
  totalNine[1].sawRefs = Array.from({ length: 4 }, (_, j) => saw(0x530 + j));
  assert.equal(parseActionRetentions(totalNine), undefined, '合计 9 个所见超限');
  const eightWithNine = picks(8, 1);
  eightWithNine[0].sawRefs = [saw(0x540), saw(0x541)];
  assert.equal(parseActionRetentions(eightWithNine), undefined, '8 个动作合计 9 个所见超限');
  const eightWithOneFullPlus = picks(8, 0);
  eightWithOneFullPlus[0].sawRefs = Array.from({ length: 8 }, (_, j) => saw(0x550 + j));
  eightWithOneFullPlus[1].sawRefs = [saw(0x560)];
  assert.equal(parseActionRetentions(eightWithOneFullPlus), undefined, '8+1 合计 9 超限');

  // render 上限：回执 6 项、合计 8 个已核实收视图，刚好可列全。
  const maxReceipt = baseReceipt({
    items: [
      { selectedIndex: 0, form: 'act', origin: 'verified', saw: [{ viewIndex: 0, receipt: 'verified' }, { viewIndex: 1, receipt: 'verified' }] },
      { selectedIndex: 1, form: 'act', origin: 'verified', saw: [{ viewIndex: 2, receipt: 'verified' }, { viewIndex: 3, receipt: 'verified' }] },
      { selectedIndex: 2, form: 'act', origin: 'verified', saw: [{ viewIndex: 4, receipt: 'verified' }, { viewIndex: 5, receipt: 'verified' }] },
      { selectedIndex: 3, form: 'act', origin: 'verified', saw: [{ viewIndex: 6, receipt: 'verified' }, { viewIndex: 7, receipt: 'verified' }] },
      { selectedIndex: 4, form: 'act', origin: 'verified', saw: [] },
      { selectedIndex: 5, form: 'act', origin: 'verified', saw: [] },
    ],
  });
  const maxChoices = [
    { selectedIndex: 0, actionRef: act(0x81), saw: [{ viewIndex: 0, sawRef: saw(0x91) }, { viewIndex: 1, sawRef: saw(0x92) }] },
    { selectedIndex: 1, actionRef: act(0x82), saw: [{ viewIndex: 2, sawRef: saw(0x93) }, { viewIndex: 3, sawRef: saw(0x94) }] },
    { selectedIndex: 2, actionRef: act(0x83), saw: [{ viewIndex: 4, sawRef: saw(0x95) }, { viewIndex: 5, sawRef: saw(0x96) }] },
    { selectedIndex: 3, actionRef: act(0x84), saw: [{ viewIndex: 6, sawRef: saw(0x97) }, { viewIndex: 7, sawRef: saw(0x98) }] },
    { selectedIndex: 4, actionRef: act(0x85), saw: [] },
    { selectedIndex: 5, actionRef: act(0x86), saw: [] },
  ];
  const maxValue = baseResponse({ actionReceipt: maxReceipt, actionChoices: maxChoices });
  const maxText = renderActionChoices(maxValue);
  assert.equal(maxText, newLines(
    `- 选用#1：${act(0x81)}；视图#1：${saw(0x91)}；视图#2：${saw(0x92)}`,
    `- 选用#2：${act(0x82)}；视图#3：${saw(0x93)}；视图#4：${saw(0x94)}`,
    `- 选用#3：${act(0x83)}；视图#5：${saw(0x95)}；视图#6：${saw(0x96)}`,
    `- 选用#4：${act(0x84)}；视图#7：${saw(0x97)}；视图#8：${saw(0x98)}`,
    `- 选用#5：${act(0x85)}；无可选视图`,
    `- 选用#6：${act(0x86)}；无可选视图`,
  ));
  assert.equal(maxText.split('\n').length, 8, '标题 + 6 项 + 说明');
  assert.equal(renderActionReceipt(maxValue), oldLines(
    '第1拍→第2拍 · 未决备注 1 项',
    '- 选用#1 · 单动作 · 来源已核 · 视图#1 已核实收、视图#2 已核实收',
    '- 选用#2 · 单动作 · 来源已核 · 视图#3 已核实收、视图#4 已核实收',
    '- 选用#3 · 单动作 · 来源已核 · 视图#5 已核实收、视图#6 已核实收',
    '- 选用#4 · 单动作 · 来源已核 · 视图#7 已核实收、视图#8 已核实收',
    '- 选用#5 · 单动作 · 来源已核 · 本次无可见转送',
    '- 选用#6 · 单动作 · 来源已核 · 本次无可见转送',
  ));

  // render 的少一项/多一项：动作数与单项视图数都必须精确匹配。
  const oneReceipt = baseReceipt({
    unresolvedCount: 0,
    items: [{ selectedIndex: 0, form: 'act', origin: 'verified', saw: [{ viewIndex: 0, receipt: 'verified' }] }],
  });
  const oneBase = baseResponse({ unresolved: [], actionReceipt: oneReceipt });
  const oneOld = oldLines('第1拍→第2拍 · 未决备注 0 项', '- 选用#1 · 单动作 · 来源已核 · 视图#1 已核实收');
  const oneGood = withChoices([{ selectedIndex: 0, actionRef: act(0xa1), saw: [{ viewIndex: 0, sawRef: saw(0xb1) }] }], oneBase);
  assert.equal(renderActionChoices(oneGood), newLines(`- 选用#1：${act(0xa1)}；视图#1：${saw(0xb1)}`));
  const oneFewer = withChoices([], oneBase);
  assert.equal(renderActionChoices(oneFewer), undefined, '回执 1 项、choices 0 项');
  assert.equal(renderActionReceipt(oneFewer), oneOld);
  const oneMore = withChoices([
    { selectedIndex: 0, actionRef: act(0xa1), saw: [{ viewIndex: 0, sawRef: saw(0xb1) }] },
    { selectedIndex: 1, actionRef: act(0xa2), saw: [] },
  ], oneBase);
  assert.equal(renderActionChoices(oneMore), undefined, '回执 1 项、choices 2 项');
  assert.equal(renderActionReceipt(oneMore), oneOld);

  const base = baseNext();
  const fewerSaw = baseChoices();
  fewerSaw[0].saw = [];
  expectNoNewSection('该动作少一个可选视图', { ...base, actionChoices: fewerSaw });
  const moreSaw = baseChoices();
  moreSaw[0].saw = [...moreSaw[0].saw, { viewIndex: 5, sawRef: saw(0xc1) }];
  expectNoNewSection('该动作多一个可选视图', { ...base, actionChoices: moreSaw });
  const baseTwoFewer = baseChoices().slice(0, 1);
  expectNoNewSection('回执 2 项、choices 1 项', { ...base, actionChoices: baseTwoFewer });

  // 回执自身超过 045 上限（7 项 / 视图号越界）时旧段本就不可显示，新段也不能出现。
  const sevenItems = baseReceipt({
    items: Array.from({ length: 7 }, (_, index) => ({ selectedIndex: index, form: 'act', origin: 'verified', saw: [] })),
  });
  const sevenValue = baseResponse({ actionReceipt: sevenItems, actionChoices: [] });
  assert.equal(renderActionChoices(sevenValue), undefined, '回执 7 项');
  assert.equal(renderActionReceipt(sevenValue), undefined);
  const badViewReceipt = baseReceipt({
    items: [{ selectedIndex: 0, form: 'act', origin: 'verified', saw: [{ viewIndex: 8, receipt: 'verified' }] }],
  });
  const badViewValue = baseResponse({ actionReceipt: badViewReceipt, actionChoices: [] });
  assert.equal(renderActionChoices(badViewValue), undefined, '回执视图号越界');
  assert.equal(renderActionReceipt(badViewValue), undefined);
});

/* ------------------------------------------------------------------ */
/* E09 整批去重、深拷贝、冻结输入、不做身份授权                        */
/* ------------------------------------------------------------------ */

test('E09 整批去重与深拷贝：批内/跨动作重复引用拒绝；返回值与入参互不影响；冻结入参可用；不做成员身份授权', () => {
  const a = act(0x701);
  const b = act(0x702);
  const s1 = saw(0x711);
  const s2 = saw(0x712);
  const s3 = saw(0x713);

  assert.equal(parseActionRetentions([{ actionRef: a, sawRefs: [s1] }, { actionRef: a, sawRefs: [s2] }]), undefined, '同一动作引用重复（所见不同）');
  assert.equal(parseActionRetentions([{ actionRef: a, sawRefs: [s1] }, { actionRef: a, sawRefs: [s1] }]), undefined, '完全重复项');
  assert.equal(parseActionRetentions([{ actionRef: a, sawRefs: [s1, s1] }]), undefined, '项内所见引用重复');
  assert.equal(parseActionRetentions([{ actionRef: a, sawRefs: [s1] }, { actionRef: b, sawRefs: [s1] }]), undefined, '跨动作所见引用重复');
  assert.equal(parseActionRetentions([{ actionRef: a, sawRefs: [s1, s2] }, { actionRef: b, sawRefs: [s2] }]), undefined, '跨动作重复（前项多视图）');
  assert.deepEqual(
    parseActionRetentions([{ actionRef: a, sawRefs: [s1, s2] }, { actionRef: b, sawRefs: [s3] }]),
    [{ actionRef: a, sawRefs: [s1, s2] }, { actionRef: b, sawRefs: [s3] }],
    '全部唯一时合法',
  );

  const raw = [
    { actionRef: act(0x709), sawRefs: [saw(0x70a), saw(0x70b)] },
    { actionRef: act(0x702), sawRefs: [] },
    { actionRef: act(0x705), sawRefs: [saw(0x70c)] },
  ];
  const snapshot = structuredClone(raw);
  const parsed = parseActionRetentions(raw);
  assert.deepEqual(parsed, snapshot);
  assert.equal(parsed === raw, false, '返回新数组');
  assert.equal(parsed[0] === raw[0], false, '返回新对象');
  assert.equal(parsed[0].sawRefs === raw[0].sawRefs, false, '返回新 sawRefs 数组');
  assert.equal(Object.getPrototypeOf(parsed[0]), Object.prototype);
  assert.deepEqual(parsed.map(pick => pick.actionRef), [act(0x709), act(0x702), act(0x705)], '原序保留、不排序');

  parsed[0].sawRefs.push(saw(0x70d));
  parsed[1].actionRef = act(0x70e);
  parsed.push({ actionRef: act(0x70f), sawRefs: [] });
  assert.deepEqual(raw, snapshot, '改返回值不影响入参');

  const fresh = parseActionRetentions(raw);
  fresh[0].sawRefs.push(saw(0x710));
  assert.deepEqual(raw, snapshot, '改另一次返回值不影响入参');

  raw[0].actionRef = act(0x700);
  const afterRawChange = parseActionRetentions(raw);
  assert.equal(afterRawChange[0].actionRef, act(0x700), '入参修改后重新解析反映新值');
  assert.equal(parsed[0].actionRef, act(0x709), '入参后改不影响先前返回');

  const stableA = parseActionRetentions(snapshot);
  const stableB = parseActionRetentions(snapshot);
  assert.deepEqual(stableA, stableB, '重复调用结果稳定');
  assert.equal(stableA === stableB, false);
  assert.equal(stableA[0] === stableB[0], false);

  const frozenRaw = deepFreeze(structuredClone(snapshot));
  const frozenParsed = parseActionRetentions(frozenRaw);
  assert.deepEqual(frozenParsed, snapshot, '冻结入参可解析');
  assert.equal(Object.isFrozen(frozenRaw), true);
  assert.equal(Object.isFrozen(frozenRaw[0]), true);
  assert.equal(parseActionRetentions(deepFreeze([{ actionRef: act(0x720), sawRefs: [saw(0x721), saw(0x721)] }])), undefined, '冻结的非法入参也返回 undefined');

  // 不做成员身份授权：任意符合格式的引用都收；是否属于本场、本稿、谁做的由 D 在审核时核对。
  const arbitrary = [{
    actionRef: 'act-deadbeefdeadbeefdeadbeefdeadbeef',
    sawRefs: ['saw-feedfacefeedfacefeedfacefeedface'],
  }];
  assert.deepEqual(parseActionRetentions(arbitrary), arbitrary, '不校验引用是否已登记');
  assert.match(arbitrary[0].actionRef, /^act-[0-9a-f]{32}$/);
  assert.match(arbitrary[0].sawRefs[0], /^saw-[0-9a-f]{32}$/);
});

/* ------------------------------------------------------------------ */
/* E10 不回显、固定措辞、旧段保留                                      */
/* ------------------------------------------------------------------ */

test('E10 不回显与措辞：只显示选用#/视图#/真实引用；姓名、原文、私念、路径不出现；不声称完成或记住', () => {
  const canaryActor = '甲角色';
  const canaryText = '乙动作正文';
  const canaryNote = '丙私下顾虑';
  const canaryPath = 'C:\\QA\\CANARY\\project';
  const canaryUnresolved = '丁未决备注';
  const value = baseNext({
    projectDir: canaryPath,
    rows: [{ actor: canaryActor, status: 'candidate', candidate: { candidateId: 'CANARY_CANDIDATE', outcome: 'act', text: canaryText, privateNote: canaryNote } }],
    scene: { sceneId: 'CANARY_SCENE', location: 'CANARY_LOCATION', unresolved: [canaryUnresolved] },
    privateNotes: [{ actor: canaryActor, note: canaryNote }],
    evidence: [{ actor: canaryActor, finalMessage: 'CANARY_FINAL_MESSAGE', finalMaterialSha256: 'CANARY_HASH' }],
    selected: [{ actor: canaryActor, text: canaryText, actionText: 'CANARY_ACTION_TEXT' }],
    speechRef: 'CANARY_SPEECH_REF',
    speechItems: [{ speaker: canaryActor, utteranceRef: 'CANARY_UTTERANCE' }],
    unresolved: [canaryUnresolved],
  });

  const text = renderActionChoices(value);
  assert.equal(text, baseNew());
  assert.equal(renderActionReceipt(value), OLD_BASE, '旧段逐字保留且不含未决正文');

  for (const canary of [
    canaryActor, canaryText, canaryNote, canaryPath, canaryUnresolved,
    'CANARY', 'CANARY_CANDIDATE', 'CANARY_SCENE', 'CANARY_LOCATION', 'CANARY_FINAL_MESSAGE',
    'CANARY_HASH', 'CANARY_SPEECH_REF', 'CANARY_UTTERANCE', 'CANARY_ACTION_TEXT',
  ]) {
    assert.equal(text.includes(canary), false, `新段不得回显：${canary}`);
  }
  assert.equal(text.includes('C:\\'), false, '新段不得出现路径');

  for (const phrase of ['动作交接', OLD_TAIL, '已完成', '已记住', '已经完成', '已经记住', '成功', '已发生', '已入稿', '已采用', '已经入稿', '已经采用', '已回应', '事情办完', '没看到']) {
    assert.equal(text.includes(phrase), false, `新段不得写成或包含“${phrase}”`);
  }
  for (const phrase of [
    '本版可选动作',
    'writing_review.actionRetentions',
    '{actionRef, sawRefs}',
    'sawRefs:[]',
    '只留本人',
    '不选',
    '不选不自动记',
    '不自动记录',
    '不会自动全留',
    '引用只是备选',
    '同一会话的同一任务中，撤场前可再次明确选择',
    '重审不自动继承',
    '不证明动作完成或人物记得',
  ]) {
    assert.equal(text.includes(phrase), true, `新段应包含固定说明“${phrase}”`);
  }
  assert.equal(text.includes(act(1)), true);
  assert.equal(text.includes(saw(2)), true);
  assert.equal(text.includes('选用#1'), true);
  assert.equal(text.includes('视图#2'), true);
  assert.equal(text.includes('选用#0'), false, '不显示 0 起内部下标');
  assert.equal(text.includes('视图#1：'), false, '视图显示为 +1 后的编号');

  // 夹带字段的伪造输入即使带 canary 也不得产生新段或泄漏。
  const choices = baseChoices();
  choices[0].text = 'CANARY_LEAK_TEXT';
  const bad = { ...value, actionChoices: choices };
  assert.equal(renderActionChoices(bad), undefined);
  assert.equal(renderActionReceipt(bad), OLD_BASE);
});

/* ------------------------------------------------------------------ */
/* E11 冻结输入与异常输入不抛异常                                      */
/* ------------------------------------------------------------------ */

test('E11 冻结输入与异常输入：深冻结可渲染且不改入参；Proxy/getter 抛错只省略，不抛异常', () => {
  const value = baseNext();
  const snapshot = structuredClone(value);
  deepFreeze(value);
  assert.equal(renderActionChoices(value), baseNew());
  assert.equal(renderActionChoices(value), baseNew(), '重复调用稳定');
  assert.equal(renderActionReceipt(value), OLD_BASE);
  assert.deepEqual(value, snapshot, '输入未被修改');
  assert.equal(Object.isFrozen(value), true);
  assert.equal(Object.isFrozen(value.actionReceipt), true);
  assert.equal(Object.isFrozen(value.actionChoices), true);
  assert.equal(Object.isFrozen(value.actionChoices[0].saw[0]), true);

  const frozenBad = deepFreeze({ ...baseNext(), actionChoices: [{ ...baseChoices()[0], actor: 'CANARY' }, baseChoices()[1]] });
  assert.equal(renderActionChoices(frozenBad), undefined, '冻结的非法 actionChoices 只省略');
  assert.equal(renderActionReceipt(frozenBad), OLD_BASE, '旧段仍可展示');
  const frozenLegacy = deepFreeze(baseResponse());
  assert.equal(renderActionChoices(frozenLegacy), undefined, '冻结旧回执无新段');
  assert.equal(renderActionReceipt(frozenLegacy), OLD_BASE);
  const frozenFailure = deepFreeze({ ...baseNext(), ok: false, code: 'stage_dispatch_failed', message: '合成失败' });
  assert.equal(renderActionChoices(frozenFailure), undefined);

  // 整个回包 / 关键字段为抛错 Proxy 或 getter：不抛异常，只返回 undefined。
  const throwingProto = new Proxy({}, { getPrototypeOf() { throw new Error('CANARY_PROXY_PROTO'); } });
  assert.equal(renderActionChoices(throwingProto), undefined);
  const throwingGet = new Proxy(baseNext(), {
    get(target, key, receiver) {
      if (key === 'beat') throw new Error('CANARY_PROXY_GET');
      return Reflect.get(target, key, receiver);
    },
  });
  assert.equal(renderActionChoices(throwingGet), undefined);
  const throwingReceipt = baseNext();
  Object.defineProperty(throwingReceipt, 'actionReceipt', {
    enumerable: true,
    configurable: true,
    get() { throw new Error('CANARY_RECEIPT_GET'); },
  });
  assert.equal(renderActionChoices(throwingReceipt), undefined);
  assert.equal(renderActionReceipt(throwingReceipt), undefined);

  // 只有新字段抛错：新段省略，旧回执与旧段不受影响。
  const throwingChoices = baseResponse();
  Object.defineProperty(throwingChoices, 'actionChoices', {
    enumerable: true,
    configurable: true,
    get() { throw new Error('CANARY_CHOICES_GET'); },
  });
  assert.equal(renderActionChoices(throwingChoices), undefined);
  assert.equal(renderActionReceipt(throwingChoices), OLD_BASE);

  const hostileChoices = new Proxy([], { ownKeys() { throw new Error('CANARY_OWNKEYS'); } });
  assert.equal(renderActionChoices({ ...baseNext(), actionChoices: hostileChoices }), undefined);

  const throwingChoiceField = baseChoices();
  Object.defineProperty(throwingChoiceField[0], 'actionRef', {
    enumerable: true,
    configurable: true,
    get() { throw new Error('CANARY_CHOICE_FIELD'); },
  });
  assert.equal(renderActionChoices({ ...baseNext(), actionChoices: throwingChoiceField }), undefined);
  const throwingSawField = baseChoices();
  Object.defineProperty(throwingSawField[0].saw[0], 'sawRef', {
    enumerable: true,
    configurable: true,
    get() { throw new Error('CANARY_SAW_FIELD'); },
  });
  assert.equal(renderActionChoices({ ...baseNext(), actionChoices: throwingSawField }), undefined);

  // 不读取旧字段：这些字段访问即抛错也不影响渲染；未决数组只读长度，不读条目。
  const guarded = baseNext();
  for (const key of ['rows', 'scene', 'evidence', 'privateNotes', 'selected', 'speechRef', 'speechItems', 'inactive', 'projectDir']) {
    Object.defineProperty(guarded, key, {
      enumerable: true,
      configurable: true,
      get() { throw new Error(`不应读取 ${key}`); },
    });
  }
  assert.equal(renderActionChoices(guarded), baseNew(), '不读取旧字段');
  assert.equal(renderActionReceipt(guarded), OLD_BASE);
  const unresolvedGuarded = baseNext();
  Object.defineProperty(unresolvedGuarded.unresolved, 0, {
    enumerable: true,
    configurable: true,
    get() { throw new Error('不应读取未决内容'); },
  });
  assert.equal(renderActionChoices(unresolvedGuarded), baseNew(), '未决只核长度');
  const circular = baseNext();
  circular.self = circular;
  circular.scene = circular;
  assert.equal(renderActionChoices(circular), baseNew(), '不回显的旧字段循环引用不受影响');
});

/* ------------------------------------------------------------------ */
/* E12 ACTION_RETENTIONS_SCHEMA                                        */
/* ------------------------------------------------------------------ */

test('E12 schema：可选数组属性、两键必有、additionalProperties:false、限额 8 与引用格式', () => {
  const schema = ACTION_RETENTIONS_SCHEMA;
  assert.equal(typeof schema, 'object');
  assert.equal(Array.isArray(schema), false);
  assert.equal(schema.type, 'array');
  assert.equal(schema.maxItems, 8);
  assert.equal(Object.hasOwn(schema, 'required'), false, '属性本身是可选数组，不设顶层 required');
  assert.equal(Object.hasOwn(schema, 'properties'), false, '不是对象 schema');
  assert.equal(Object.hasOwn(schema, 'minItems'), false, '允许空数组');
  assert.equal(typeof schema.description, 'string');
  for (const word of ['actionRetentions', '本版可选动作', 'sawRefs', 'saw-', 'act-']) {
    assert.equal(schema.description.includes(word), true, `schema 说明应提及 ${word}`);
  }

  const items = schema.items;
  assert.equal(items.type, 'object');
  assert.equal(items.additionalProperties, false);
  assert.deepEqual(items.required, ['actionRef', 'sawRefs'], '两键必有');
  assert.deepEqual(Object.keys(items.properties).sort(), ['actionRef', 'sawRefs'], '只认两键');

  const actionRef = items.properties.actionRef;
  assert.equal(actionRef.type, 'string');
  assert.equal(actionRef.pattern, '^act-[0-9a-f]{32}$');
  assert.equal(typeof actionRef.description, 'string');
  assert.equal(actionRef.description.includes('act-'), true);

  const sawRefs = items.properties.sawRefs;
  assert.equal(sawRefs.type, 'array');
  assert.equal(sawRefs.maxItems, 8);
  assert.equal(sawRefs.uniqueItems, true);
  assert.equal(sawRefs.items.type, 'string');
  assert.equal(sawRefs.items.pattern, '^saw-[0-9a-f]{32}$');
  assert.equal(typeof sawRefs.description, 'string');
  assert.equal(sawRefs.description.includes('sawRefs'), true);
  assert.equal(sawRefs.description.includes('只留本人'), true);

  // schema 可 JSON 序列化且无函数/符号等非 JSON 值；包含空数组与合法单/多项。
  assert.deepEqual(JSON.parse(JSON.stringify(schema)), schema);
  const actionPattern = new RegExp(actionRef.pattern);
  const sawPattern = new RegExp(sawRefs.items.pattern);
  const sample = [{ actionRef: act(0x901), sawRefs: [saw(0x902), saw(0x903)] }, { actionRef: act(0x904), sawRefs: [] }];
  assert.equal(Array.isArray(sample), true);
  assert.equal(sample.length <= schema.maxItems, true);
  for (const pick of sample) {
    assert.deepEqual(Object.keys(pick).sort(), [...items.required].sort());
    assert.equal(actionPattern.test(pick.actionRef), true);
    assert.equal(pick.sawRefs.length <= sawRefs.maxItems, true);
    for (const ref of pick.sawRefs) assert.equal(sawPattern.test(ref), true);
  }
  assert.deepEqual([], [], '空数组满足本 schema（无 minItems）');
});
