/**
 * 0.2.45｜E 写手侧：动作交接短段 renderActionReceipt 的独立单测。
 *
 * 只导入 ../dist/adapters/desktop/action-receipt-hint.js（分线自测把本组源码局部编译到
 * 专属临时区，不写共享 dist）；只用合成编号与确定性数据，不调用模型、真实文件、网络
 * 或任何其它项目模块。
 *
 * 口径：只在成功 next 的完整回包上渲染已核的 actionReceipt；任何结构、键、类型、数值、
 * 枚举、越界、重复、顺序或回包矛盾都只返回 undefined（省略新增部分），不改旧显示、
 * 不抛异常；输出只含固定文案与已校验的序号/数值，不回显人物名、动作原文、私念、
 * 未决内容、路径、账户或候选 ID，也不写成“没看到”“已回应”“事情办完”。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderActionReceipt } from '../dist/adapters/desktop/action-receipt-hint.js';

const TAIL = '只核对试演收件，不证明动作完成或人物感受。';

/** 合法回执的合成基线（与 编号示例.json 同形）：两项动作、已核/未核收件、非连续视图。 */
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

/** 合法 next 回包的合成基线（保留 044b 旧字段，便于核对旧显示不受影响）。 */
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

/** 从合法回包开始就地改一处，构造反例。 */
function responseWith(patch) {
  const value = baseResponse();
  patch(value);
  return value;
}

function without(object, ...keys) {
  const copy = { ...object };
  for (const key of keys) delete copy[key];
  return copy;
}

function expectOmitted(label, value) {
  assert.equal(renderActionReceipt(value), undefined, label);
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  Object.freeze(value);
  for (const key of Object.keys(value)) deepFreeze(value[key]);
  return value;
}

/* ------------------------------------------------------------------ */
/* E01 正确回执：编号示例形状逐字渲染                                   */
/* ------------------------------------------------------------------ */

test('E01 正确回执：混合单动作/同刻动作与已核/未核、非连续视图逐字渲染，无尾换行', () => {
  const expected = [
    '动作交接',
    '第1拍→第2拍 · 未决备注 1 项',
    '- 选用#1 · 单动作 · 来源已核 · 视图#2 已核实收',
    '- 选用#2 · 同刻动作 · 来源已核 · 视图#3 实收未核',
    '只核对试演收件，不证明动作完成或人物感受。',
  ].join('\n');
  const text = renderActionReceipt(baseResponse());
  assert.equal(typeof text, 'string');
  assert.equal(text, expected);
  assert.equal(text.includes('\r'), false, '行间只用 LF');
  assert.equal(text.endsWith('\n'), false, '无尾换行');
  assert.equal(text.split('\n').length, 5);
  assert.equal(text.startsWith('动作交接\n第1拍→第2拍'), true);
  assert.equal(text.endsWith(TAIL), true);
});

/* ------------------------------------------------------------------ */
/* E02 空 saw 文案与多条视图、拍号原值                                 */
/* ------------------------------------------------------------------ */

test('E02 空 saw 与多视图：无转送写“本次无可见转送”，多条视图按原序以“、”连接，拍号原值', () => {
  const value = baseResponse({
    beat: 4,
    epoch: 5,
    unresolved: [],
    actionReceipt: baseReceipt({
      fromBeat: 3,
      toBeat: 4,
      unresolvedCount: 0,
      items: [
        { selectedIndex: 0, form: 'act', origin: 'verified', saw: [] },
        {
          selectedIndex: 2,
          form: 'with_speech',
          origin: 'unknown',
          saw: [{ viewIndex: 0, receipt: 'verified' }, { viewIndex: 3, receipt: 'unknown' }],
        },
      ],
    }),
  });
  const expected = [
    '动作交接',
    '第3拍→第4拍 · 未决备注 0 项',
    '- 选用#1 · 单动作 · 来源已核 · 本次无可见转送',
    '- 选用#3 · 同刻动作 · 来源未核 · 视图#1 已核实收、视图#4 实收未核',
    TAIL,
  ].join('\n');
  assert.equal(renderActionReceipt(value), expected);
});

/* ------------------------------------------------------------------ */
/* E03 两类未知各自独立：来源未核 ≠ 收件未核                           */
/* ------------------------------------------------------------------ */

test('E03 两类未知：来源未核与实收未核各有固定措辞，互不冒称', () => {
  const cases = [
    {
      label: '来源未核 + 收件已核',
      form: 'act',
      origin: 'unknown',
      viewIndex: 0,
      receipt: 'verified',
      line: '- 选用#1 · 单动作 · 来源未核 · 视图#1 已核实收',
      absent: ['来源已核'],
    },
    {
      label: '来源已核 + 收件未核',
      form: 'with_speech',
      origin: 'verified',
      viewIndex: 1,
      receipt: 'unknown',
      line: '- 选用#1 · 同刻动作 · 来源已核 · 视图#2 实收未核',
      absent: ['来源未核', '已核实收'],
    },
    {
      label: '两侧都未核',
      form: 'act',
      origin: 'unknown',
      viewIndex: 2,
      receipt: 'unknown',
      line: '- 选用#1 · 单动作 · 来源未核 · 视图#3 实收未核',
      absent: ['来源已核', '已核实收'],
    },
  ];
  for (const item of cases) {
    const value = baseResponse({
      unresolved: [],
      actionReceipt: baseReceipt({
        unresolvedCount: 0,
        items: [{
          selectedIndex: 0,
          form: item.form,
          origin: item.origin,
          saw: [{ viewIndex: item.viewIndex, receipt: item.receipt }],
        }],
      }),
    });
    const text = renderActionReceipt(value);
    assert.equal(typeof text, 'string', item.label);
    const lines = text.split('\n');
    assert.equal(lines.length, 4, item.label);
    assert.equal(lines[2], item.line, item.label);
    for (const word of item.absent) {
      assert.equal(lines[2].includes(word), false, `${item.label}：该行不应出现“${word}”`);
    }
    assert.equal(lines[3], TAIL, item.label);
  }
});

/* ------------------------------------------------------------------ */
/* E04 混合且视图非连续：selectedIndex/viewIndex 均可跳号              */
/* ------------------------------------------------------------------ */

test('E04 混合且视图非连续：selectedIndex 与 viewIndex 可跳号，跨行 viewIndex 只需不重复', () => {
  const value = baseResponse({
    beat: 10,
    unresolved: ['U01', 'U02'],
    actionReceipt: baseReceipt({
      fromBeat: 9,
      toBeat: 10,
      unresolvedCount: 2,
      items: [
        { selectedIndex: 1, form: 'act', origin: 'verified', saw: [{ viewIndex: 4, receipt: 'verified' }] },
        {
          selectedIndex: 4,
          form: 'with_speech',
          origin: 'unknown',
          saw: [{ viewIndex: 1, receipt: 'unknown' }, { viewIndex: 2, receipt: 'verified' }],
        },
        { selectedIndex: 5, form: 'act', origin: 'verified', saw: [] },
      ],
    }),
  });
  const expected = [
    '动作交接',
    '第9拍→第10拍 · 未决备注 2 项',
    '- 选用#2 · 单动作 · 来源已核 · 视图#5 已核实收',
    '- 选用#5 · 同刻动作 · 来源未核 · 视图#2 实收未核、视图#3 已核实收',
    '- 选用#6 · 单动作 · 来源已核 · 本次无可见转送',
    TAIL,
  ].join('\n');
  assert.equal(renderActionReceipt(value), expected);
});

/* ------------------------------------------------------------------ */
/* E05 合法边界：1 项 selectedIndex=5；6 项动作 + 8 条视图              */
/* ------------------------------------------------------------------ */

test('E05 合法边界：单项 selectedIndex=5 可渲染；6 项动作、合计 8 条视图为上限', () => {
  const single = baseResponse({
    unresolved: [],
    actionReceipt: baseReceipt({
      unresolvedCount: 0,
      items: [{ selectedIndex: 5, form: 'act', origin: 'unknown', saw: [] }],
    }),
  });
  assert.equal(renderActionReceipt(single), [
    '动作交接',
    '第1拍→第2拍 · 未决备注 0 项',
    '- 选用#6 · 单动作 · 来源未核 · 本次无可见转送',
    TAIL,
  ].join('\n'));

  const max = baseResponse({
    unresolved: ['U01', 'U02', 'U03'],
    actionReceipt: baseReceipt({
      unresolvedCount: 3,
      items: [
        {
          selectedIndex: 0,
          form: 'act',
          origin: 'verified',
          saw: [
            { viewIndex: 0, receipt: 'verified' },
            { viewIndex: 2, receipt: 'unknown' },
            { viewIndex: 4, receipt: 'verified' },
            { viewIndex: 6, receipt: 'unknown' },
          ],
        },
        {
          selectedIndex: 1,
          form: 'with_speech',
          origin: 'unknown',
          saw: [{ viewIndex: 1, receipt: 'verified' }, { viewIndex: 3, receipt: 'unknown' }],
        },
        { selectedIndex: 2, form: 'act', origin: 'verified', saw: [{ viewIndex: 5, receipt: 'verified' }] },
        { selectedIndex: 3, form: 'with_speech', origin: 'verified', saw: [{ viewIndex: 7, receipt: 'unknown' }] },
        { selectedIndex: 4, form: 'act', origin: 'unknown', saw: [] },
        { selectedIndex: 5, form: 'with_speech', origin: 'verified', saw: [] },
      ],
    }),
  });
  assert.equal(renderActionReceipt(max), [
    '动作交接',
    '第1拍→第2拍 · 未决备注 3 项',
    '- 选用#1 · 单动作 · 来源已核 · 视图#1 已核实收、视图#3 实收未核、视图#5 已核实收、视图#7 实收未核',
    '- 选用#2 · 同刻动作 · 来源未核 · 视图#2 已核实收、视图#4 实收未核',
    '- 选用#3 · 单动作 · 来源已核 · 视图#6 已核实收',
    '- 选用#4 · 同刻动作 · 来源已核 · 视图#8 实收未核',
    '- 选用#5 · 单动作 · 来源未核 · 本次无可见转送',
    '- 选用#6 · 同刻动作 · 来源已核 · 本次无可见转送',
    TAIL,
  ].join('\n'));
});

/* ------------------------------------------------------------------ */
/* E06 拍次与未决数：同拍次/跳拍/回包 beat 不符/越界/非安全整数         */
/* ------------------------------------------------------------------ */

test('E06 拍次与未决数：同拍次、跳拍、逆序、回包 beat 不符、越界、非安全整数与数量不符一律省略', () => {
  const invalid = [
    ['fromBeat 为 0（低于 1）', responseWith(v => { v.actionReceipt.fromBeat = 0; v.actionReceipt.toBeat = 1; v.beat = 1; })],
    ['fromBeat 为负数', responseWith(v => { v.actionReceipt.fromBeat = -2; v.actionReceipt.toBeat = -1; v.beat = -1; })],
    ['同拍次：toBeat === fromBeat', responseWith(v => { v.actionReceipt.fromBeat = 2; v.actionReceipt.toBeat = 2; v.beat = 2; })],
    ['跳拍：toBeat === fromBeat + 2', responseWith(v => { v.actionReceipt.fromBeat = 1; v.actionReceipt.toBeat = 3; v.beat = 3; })],
    ['逆序：toBeat < fromBeat', responseWith(v => { v.actionReceipt.fromBeat = 5; v.actionReceipt.toBeat = 4; v.beat = 4; })],
    ['回包 beat 与 toBeat 不符', responseWith(v => { v.beat = 3; })],
    ['回包 beat 为浮点', responseWith(v => { v.beat = 2.5; })],
    ['回包 beat 为字符串 "2"', responseWith(v => { v.beat = '2'; })],
    ['回包 beat 为 NaN', responseWith(v => { v.beat = Number.NaN; })],
    ['回包 beat 缺失', responseWith(v => { delete v.beat; })],
    ['fromBeat 为浮点', responseWith(v => { v.actionReceipt.fromBeat = 1.5; v.actionReceipt.toBeat = 2.5; v.beat = 2.5; })],
    ['toBeat 为字符串 "2"', responseWith(v => { v.actionReceipt.toBeat = '2'; v.beat = '2'; })],
    ['fromBeat 超出安全整数', responseWith(v => {
      v.actionReceipt.fromBeat = Number.MAX_SAFE_INTEGER + 1;
      v.actionReceipt.toBeat = Number.MAX_SAFE_INTEGER + 2;
      v.beat = v.actionReceipt.toBeat;
    })],
    ['fromBeat=MAX_SAFE_INTEGER 时 toBeat 落到非安全整数', responseWith(v => {
      v.actionReceipt.fromBeat = Number.MAX_SAFE_INTEGER;
      v.actionReceipt.toBeat = Number.MAX_SAFE_INTEGER + 1;
      v.beat = v.actionReceipt.toBeat;
    })],
    ['fromBeat 为字符串 "1"', responseWith(v => { v.actionReceipt.fromBeat = '1'; })],
    ['unresolvedCount 少报（数组 2 项）', responseWith(v => { v.unresolved = ['U01', 'U02']; })],
    ['unresolvedCount 多报（数组 1 项）', responseWith(v => { v.actionReceipt.unresolvedCount = 2; })],
    ['unresolvedCount 为负', responseWith(v => { v.actionReceipt.unresolvedCount = -1; v.unresolved = []; })],
    ['unresolvedCount 为浮点', responseWith(v => { v.actionReceipt.unresolvedCount = 1.5; })],
    ['unresolvedCount 为字符串 "1"', responseWith(v => { v.actionReceipt.unresolvedCount = '1'; })],
    ['unresolvedCount 缺失', responseWith(v => { delete v.actionReceipt.unresolvedCount; })],
    ['unresolved 为字符串', responseWith(v => { v.unresolved = 'U01'; })],
    ['unresolved 为类数组对象', responseWith(v => { v.unresolved = { 0: 'U01', length: 1 }; })],
    ['unresolved 缺失', responseWith(v => { delete v.unresolved; })],
    ['scope 为其它字符串', responseWith(v => { v.actionReceipt.scope = 'stage_all'; })],
    ['scope 缺失', responseWith(v => { delete v.actionReceipt.scope; })],
    ['fromBeat 缺失', responseWith(v => { delete v.actionReceipt.fromBeat; })],
    ['toBeat 缺失', responseWith(v => { delete v.actionReceipt.toBeat; })],
  ];
  for (const [label, value] of invalid) expectOmitted(label, value);

  // 对照：同拍次只改回正确值即可渲染，证明上面的省略确实由该条件触发。
  const fixed = responseWith(v => {
    v.actionReceipt.fromBeat = 2;
    v.actionReceipt.toBeat = 3;
    v.beat = 3;
  });
  assert.equal(typeof renderActionReceipt(fixed), 'string');
});

/* ------------------------------------------------------------------ */
/* E07 旧回包/失败/其它动作/旧开关字段/非普通对象                      */
/* ------------------------------------------------------------------ */

test('E07 旧回包与失败/非 next：缺 actionReceipt、失败、其它动作、candidatesOnly/stateWritten 不符一律省略', () => {
  const valid = baseResponse();
  expectOmitted('旧 next 回包（无 actionReceipt）', without(valid, 'actionReceipt'));
  expectOmitted('更旧回包（无 actionReceipt/candidatesOnly/stateWritten）', without(valid, 'actionReceipt', 'candidatesOnly', 'stateWritten'));

  for (const [label, bad] of [
    ['actionReceipt 为 null', null],
    ['actionReceipt 为数组', []],
    ['actionReceipt 为字符串', 'stage_next_only'],
    ['actionReceipt 为布尔', true],
    ['actionReceipt 为函数', () => ({})],
  ]) {
    expectOmitted(label, { ...valid, actionReceipt: bad });
  }

  expectOmitted('失败回包 ok:false（即使塞入完整回执）', { ...valid, ok: false, code: 'stage_dispatch_failed', message: '合成失败' });
  expectOmitted('旧失败形状（无 next 字段）', { ok: false, code: 'stage_no_beat', message: '合成失败' });
  expectOmitted('ok 缺失', without(valid, 'ok'));
  expectOmitted('ok 为 "true"', { ...valid, ok: 'true' });

  for (const action of ['select', 'dispatch', 'open', 'withdraw', 'evidence', 'next ', 'NEXT', '', null]) {
    expectOmitted(`action=${JSON.stringify(action)}`, { ...valid, action });
  }
  const missingAction = without(valid, 'action');
  expectOmitted('action 缺失', missingAction);

  expectOmitted('candidatesOnly 缺失', without(valid, 'candidatesOnly'));
  expectOmitted('candidatesOnly 为 false', { ...valid, candidatesOnly: false });
  expectOmitted('candidatesOnly 为 "true"', { ...valid, candidatesOnly: 'true' });
  expectOmitted('stateWritten 缺失', without(valid, 'stateWritten'));
  expectOmitted('stateWritten 为 true', { ...valid, stateWritten: true });
  expectOmitted('stateWritten 为 0', { ...valid, stateWritten: 0 });
  expectOmitted('stateWritten 为 "false"', { ...valid, stateWritten: 'false' });

  class FakeNext {
    constructor() {
      Object.assign(this, baseResponse());
    }
  }
  for (const [label, value] of [
    ['null', null],
    ['undefined', undefined],
    ['数字', 1],
    ['字符串', 'next'],
    ['数组', [valid]],
    ['函数', () => valid],
    ['Date', new Date()],
    ['Map', new Map()],
    ['类实例', new FakeNext()],
    ['以回包为原型的对象', Object.create(valid)],
  ]) {
    expectOmitted(`回包为 ${label}`, value);
  }
});

/* ------------------------------------------------------------------ */
/* E08 严格键与夹带字段：actionReceipt/items/saw 多键、缺键、换键        */
/* ------------------------------------------------------------------ */

test('E08 严格键与夹带字段：actionReceipt/items/saw 多键、换键、缺键一律不渲染', () => {
  assert.equal(typeof renderActionReceipt(baseResponse()), 'string', '基线应可渲染');

  // actionReceipt 顶层夹带
  for (const [key, value] of [
    ['viewIndexes', [1, 2]],
    ['sourceId', 'CANARY_SOURCE_ID'],
    ['actor', 'CANARY_ACTOR'],
    ['candidateId', 'CANARY_CANDIDATE_ID'],
    ['text', 'CANARY_ACTION_TEXT'],
    ['privateNote', 'CANARY_PRIVATE_NOTE'],
    ['summary', 'CANARY_SUMMARY'],
    ['fromBeatText', '第1拍'],
  ]) {
    expectOmitted(`actionReceipt 夹带 ${key}`, responseWith(v => { v.actionReceipt[key] = value; }));
  }
  expectOmitted('actionReceipt 用 viewIndexes 冒充 items', responseWith(v => {
    v.actionReceipt.viewIndexes = [1, 2];
    delete v.actionReceipt.items;
  }));
  expectOmitted('actionReceipt 用 origin 冒充 scope', responseWith(v => {
    delete v.actionReceipt.scope;
    v.actionReceipt.origin = 'verified';
  }));
  for (const key of ['scope', 'fromBeat', 'toBeat', 'unresolvedCount', 'items']) {
    expectOmitted(`actionReceipt 缺 ${key}`, responseWith(v => { delete v.actionReceipt[key]; }));
  }

  // 单个动作项夹带/缺键/换键
  for (const [key, value] of [
    ['actor', 'CANARY_ACTOR'],
    ['text', 'CANARY_ACTION_TEXT'],
    ['candidateId', 'CANARY_CANDIDATE_ID'],
    ['sourceId', 'CANARY_SOURCE_ID'],
    ['viewIndexes', [1]],
    ['sawNote', 'CANARY_NOTE'],
    ['receipt', 'verified'],
  ]) {
    expectOmitted(`items[0] 夹带 ${key}`, responseWith(v => { v.actionReceipt.items[0][key] = value; }));
  }
  for (const key of ['selectedIndex', 'form', 'origin', 'saw']) {
    expectOmitted(`items[0] 缺 ${key}`, responseWith(v => { delete v.actionReceipt.items[0][key]; }));
  }
  expectOmitted('items[0] 用 viewIndexes 冒充 saw', responseWith(v => {
    v.actionReceipt.items[0].viewIndexes = [1];
    delete v.actionReceipt.items[0].saw;
  }));
  expectOmitted('items[0] 用 formText 冒充 form', responseWith(v => {
    v.actionReceipt.items[0].formText = '单动作';
    delete v.actionReceipt.items[0].form;
  }));

  // saw 项夹带/缺键/换键
  for (const [key, value] of [
    ['sourceId', 'CANARY_SOURCE_ID'],
    ['fragment', 'CANARY_FRAGMENT'],
    ['recognizedFrom', 'CANARY_RECOGNIZED'],
    ['actor', 'CANARY_ACTOR'],
    ['viewIndexes', [1]],
    ['origin', 'verified'],
    ['channel', 'saw'],
  ]) {
    expectOmitted(`saw[0] 夹带 ${key}`, responseWith(v => { v.actionReceipt.items[0].saw[0][key] = value; }));
  }
  for (const key of ['viewIndex', 'receipt']) {
    expectOmitted(`saw[0] 缺 ${key}`, responseWith(v => { delete v.actionReceipt.items[0].saw[0][key]; }));
  }
  expectOmitted('saw[0] 用 origin 冒充 receipt', responseWith(v => {
    delete v.actionReceipt.items[0].saw[0].receipt;
    v.actionReceipt.items[0].saw[0].origin = 'verified';
  }));

  // 不可枚举键与符号键同样算夹带字段（键必须严格只有契约列出的可枚举字符串键）
  expectOmitted('actionReceipt 夹带不可枚举键', responseWith(v => {
    Object.defineProperty(v.actionReceipt, 'hidden', { value: 'CANARY_HIDDEN', enumerable: false, configurable: true });
  }));
  expectOmitted('actionReceipt 夹带符号键', responseWith(v => {
    v.actionReceipt[Symbol('CANARY_SYMBOL')] = 'CANARY_SYMBOL';
  }));
  expectOmitted('items[0] 夹带不可枚举键', responseWith(v => {
    Object.defineProperty(v.actionReceipt.items[0], 'hidden', { value: 1, enumerable: false, configurable: true });
  }));
  expectOmitted('saw[0] 夹带符号键', responseWith(v => {
    v.actionReceipt.items[0].saw[0][Symbol('CANARY_SYMBOL')] = 1;
  }));

  // 嵌套非普通对象/非数组
  expectOmitted('items[0] 为数组', responseWith(v => { v.actionReceipt.items[0] = [v.actionReceipt.items[0]]; }));
  expectOmitted('items[0] 为 null', responseWith(v => { v.actionReceipt.items[1] = null; }));
  expectOmitted('saw 为对象而非数组', responseWith(v => { v.actionReceipt.items[0].saw = { 0: { viewIndex: 1, receipt: 'verified' } }; }));
  expectOmitted('saw 为 null', responseWith(v => { v.actionReceipt.items[0].saw = null; }));
  expectOmitted('saw[0] 为字符串', responseWith(v => { v.actionReceipt.items[0].saw[0] = 'x'; }));
  expectOmitted('items 为对象而非数组', responseWith(v => { v.actionReceipt.items = { 0: v.actionReceipt.items[0] }; }));
});

/* ------------------------------------------------------------------ */
/* E09 枚举/范围/长度/顺序/重复                                        */
/* ------------------------------------------------------------------ */

test('E09 枚举、范围、长度、顺序与重复：items 0/7 项、selectedIndex/viewIndex 越界与倒序重复、枚举错误', () => {
  expectOmitted('items 为空数组', responseWith(v => { v.actionReceipt.items = []; }));
  expectOmitted('items 为 7 项', responseWith(v => {
    v.actionReceipt.items = Array.from({ length: 7 }, (_, index) => ({
      selectedIndex: index, form: 'act', origin: 'verified', saw: [],
    }));
  }));

  for (const [label, selectedIndex] of [
    ['-1', -1], ['6', 6], ['1.5', 1.5], ['"0"', '0'], ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY], ['null', null], ['undefined', undefined],
  ]) {
    expectOmitted(`selectedIndex=${label}`, responseWith(v => {
      v.actionReceipt.items = [{ selectedIndex, form: 'act', origin: 'verified', saw: [] }];
    }));
  }
  expectOmitted('selectedIndex 倒序 [1, 0]', responseWith(v => {
    v.actionReceipt.items = [
      { selectedIndex: 1, form: 'act', origin: 'verified', saw: [] },
      { selectedIndex: 0, form: 'act', origin: 'verified', saw: [] },
    ];
  }));
  expectOmitted('selectedIndex 重复 [0, 0]', responseWith(v => {
    v.actionReceipt.items = [
      { selectedIndex: 0, form: 'act', origin: 'verified', saw: [] },
      { selectedIndex: 0, form: 'act', origin: 'verified', saw: [] },
    ];
  }));

  for (const form of ['speak', 'ACT', 'withSpeech', 'with_speech ', '', null, undefined, 1, true]) {
    expectOmitted(`form=${JSON.stringify(form)}`, responseWith(v => { v.actionReceipt.items[0].form = form; }));
  }
  for (const origin of ['unverified', 'VERIFIED', 'unknown ', '', null, undefined, 1, true, 'saw']) {
    expectOmitted(`origin=${JSON.stringify(origin)}`, responseWith(v => { v.actionReceipt.items[0].origin = origin; }));
  }
  for (const receipt of ['ok', 'seen', 'VERIFIED', 'verified ', '', null, undefined, 1, true]) {
    expectOmitted(`receipt=${JSON.stringify(receipt)}`, responseWith(v => { v.actionReceipt.items[0].saw[0].receipt = receipt; }));
  }

  for (const [label, viewIndex] of [
    ['-1', -1], ['8', 8], ['1.5', 1.5], ['"1"', '1'], ['NaN', Number.NaN], ['null', null], ['undefined', undefined],
  ]) {
    expectOmitted(`viewIndex=${label}`, responseWith(v => {
      v.actionReceipt.items[0].saw = [{ viewIndex, receipt: 'verified' }];
    }));
  }
  expectOmitted('行内 viewIndex 倒序 [2, 1]', responseWith(v => {
    v.actionReceipt.items[0].saw = [{ viewIndex: 2, receipt: 'verified' }, { viewIndex: 1, receipt: 'verified' }];
  }));
  expectOmitted('行内 viewIndex 重复 [1, 1]', responseWith(v => {
    v.actionReceipt.items[0].saw = [{ viewIndex: 1, receipt: 'verified' }, { viewIndex: 1, receipt: 'verified' }];
  }));
  expectOmitted('跨行 viewIndex 重复（0 与 1 都含 2）', responseWith(v => {
    v.actionReceipt.items = [
      { selectedIndex: 0, form: 'act', origin: 'verified', saw: [{ viewIndex: 2, receipt: 'verified' }] },
      { selectedIndex: 1, form: 'act', origin: 'verified', saw: [{ viewIndex: 2, receipt: 'verified' }] },
    ];
  }));
  expectOmitted('跨行 viewIndex 重复（行内也升序仍拒绝）', responseWith(v => {
    v.actionReceipt.items = [
      { selectedIndex: 0, form: 'act', origin: 'verified', saw: [{ viewIndex: 0, receipt: 'verified' }, { viewIndex: 3, receipt: 'unknown' }] },
      { selectedIndex: 1, form: 'act', origin: 'verified', saw: [{ viewIndex: 3, receipt: 'verified' }] },
    ];
  }));
  expectOmitted('第二项 selectedIndex=6', responseWith(v => { v.actionReceipt.items[1].selectedIndex = 6; }));
});

/* ------------------------------------------------------------------ */
/* E10 未决数量与不回显：未决内容、姓名、动作、私念、路径、候选 ID      */
/* ------------------------------------------------------------------ */

test('E10 未决数量与不回显：只按长度核对；未决内容、姓名、动作、私念、路径与候选 ID 不进入输出', () => {
  const canaries = [
    'CANARY_UNRESOLVED_甲',
    'CANARY_UNRESOLVED_乙',
    'CANARY_UNRESOLVED_丙',
  ];
  const value = baseResponse({
    unresolved: canaries,
    rows: [{
      actor: 'CANARY_ROW_ACTOR',
      status: 'candidate',
      candidate: {
        candidateId: 'CANARY_CANDIDATE_ID',
        outcome: 'act',
        text: 'CANARY_ACTION_TEXT',
        actionText: 'CANARY_ACTION_TEXT_2',
        privateNote: 'CANARY_PRIVATE_NOTE',
      },
    }],
    scene: {
      sceneId: 'CANARY_SCENE_ID',
      location: 'CANARY_LOCATION',
      unresolved: [...canaries],
    },
    privateNotes: [{ actor: 'CANARY_PN_ACTOR', note: 'CANARY_PN_NOTE' }],
    evidence: [{ actor: 'CANARY_EVIDENCE_ACTOR', finalMessage: 'CANARY_FINAL_MESSAGE', finalMaterialSha256: 'CANARY_HASH' }],
    selected: [{ actor: 'CANARY_SELECTED_ACTOR', text: 'CANARY_SELECTED_TEXT', actionText: 'CANARY_SELECTED_ACTION' }],
    speechRef: 'CANARY_SPEECH_REF',
    speechItems: [{ speaker: 'CANARY_SPEAKER', utteranceRef: 'CANARY_UTTERANCE' }],
    actionReceipt: baseReceipt({ unresolvedCount: canaries.length }),
  });
  const expected = [
    '动作交接',
    '第1拍→第2拍 · 未决备注 3 项',
    '- 选用#1 · 单动作 · 来源已核 · 视图#2 已核实收',
    '- 选用#2 · 同刻动作 · 来源已核 · 视图#3 实收未核',
    TAIL,
  ].join('\n');
  const text = renderActionReceipt(value);
  assert.equal(text, expected);
  for (const canary of [
    ...canaries,
    'CANARY_ROW_ACTOR', 'CANARY_CANDIDATE_ID', 'CANARY_ACTION_TEXT', 'CANARY_PRIVATE_NOTE',
    'CANARY_SCENE_ID', 'CANARY_LOCATION', 'CANARY_PN_ACTOR', 'CANARY_PN_NOTE',
    'CANARY_EVIDENCE_ACTOR', 'CANARY_FINAL_MESSAGE', 'CANARY_HASH',
    'CANARY_SELECTED_ACTOR', 'CANARY_SELECTED_TEXT', 'CANARY_SELECTED_ACTION',
    'CANARY_SPEECH_REF', 'CANARY_SPEAKER', 'CANARY_UTTERANCE',
  ]) {
    assert.equal(text.includes(canary), false, `不得回显：${canary}`);
  }
  assert.equal(text.includes('C:\\'), false, '不得回显路径');

  // 数量不符：少报、多报、空数组配非零、非数组
  expectOmitted('未决数组 5 项但 unresolvedCount=4', responseWith(v => {
    v.unresolved = ['U01', 'U02', 'U03', 'U04', 'U05'];
    v.actionReceipt.unresolvedCount = 4;
  }));
  expectOmitted('未决数组 1 项但 unresolvedCount=2', responseWith(v => { v.actionReceipt.unresolvedCount = 2; }));
  expectOmitted('未决为空数组但 unresolvedCount=1', responseWith(v => { v.unresolved = []; }));
  expectOmitted('未决为非数组对象', responseWith(v => { v.unresolved = { 0: 'U01', length: 1 }; }));
  expectOmitted('未决为字符串', responseWith(v => { v.unresolved = 'U01'; }));
});

/* ------------------------------------------------------------------ */
/* E11 固定文案完整与禁用措辞                                          */
/* ------------------------------------------------------------------ */

test('E11 固定文案与边界措辞：含标题/拍次/未决备注/选用/边界句，不写成没看到、已回应、事情办完', () => {
  const value = baseResponse({
    actionReceipt: baseReceipt({
      items: [
        { selectedIndex: 0, form: 'act', origin: 'unknown', saw: [] },
        { selectedIndex: 3, form: 'with_speech', origin: 'verified', saw: [{ viewIndex: 5, receipt: 'unknown' }] },
      ],
    }),
  });
  const text = renderActionReceipt(value);
  assert.deepEqual(text.split('\n'), [
    '动作交接',
    '第1拍→第2拍 · 未决备注 1 项',
    '- 选用#1 · 单动作 · 来源未核 · 本次无可见转送',
    '- 选用#4 · 同刻动作 · 来源已核 · 视图#6 实收未核',
    '只核对试演收件，不证明动作完成或人物感受。',
  ]);
  for (const phrase of ['没看到', '已回应', '事情办完', '已经完成', '已解决', '成功']) {
    assert.equal(text.includes(phrase), false, `不得写成“${phrase}”`);
  }
  assert.equal(text.endsWith('只核对试演收件，不证明动作完成或人物感受。'), true);
});

/* ------------------------------------------------------------------ */
/* E12 输入冻结与无修改                                                */
/* ------------------------------------------------------------------ */

test('E12 输入冻结与无修改：深冻结回包可渲染、前后快照一致、重复调用稳定', () => {
  const value = baseResponse({
    unresolved: ['U01', 'U02'],
    actionReceipt: baseReceipt({
      unresolvedCount: 2,
      items: [
        {
          selectedIndex: 0,
          form: 'act',
          origin: 'verified',
          saw: [{ viewIndex: 0, receipt: 'verified' }, { viewIndex: 2, receipt: 'unknown' }],
        },
        { selectedIndex: 2, form: 'with_speech', origin: 'unknown', saw: [] },
      ],
    }),
  });
  const snapshot = structuredClone(value);
  deepFreeze(value);
  const first = renderActionReceipt(value);
  const second = renderActionReceipt(value);
  assert.equal(typeof first, 'string');
  assert.equal(first, second, '重复调用结果稳定');
  assert.deepEqual(first.split('\n'), [
    '动作交接',
    '第1拍→第2拍 · 未决备注 2 项',
    '- 选用#1 · 单动作 · 来源已核 · 视图#1 已核实收、视图#3 实收未核',
    '- 选用#3 · 同刻动作 · 来源未核 · 本次无可见转送',
    TAIL,
  ]);
  assert.deepEqual(value, snapshot, '输入未被修改');
  assert.equal(Object.isFrozen(value), true);
  assert.equal(Object.isFrozen(value.actionReceipt), true);
  assert.equal(Object.isFrozen(value.actionReceipt.items[0]), true);
  assert.equal(Object.isFrozen(value.actionReceipt.items[0].saw[0]), true);
  assert.equal(Object.isFrozen(value.unresolved), true);

  // 冻结的非法输入同样只省略、不抛异常。
  const frozenBad = Object.freeze({ ...baseResponse(), beat: 99 });
  assert.equal(renderActionReceipt(frozenBad), undefined);
});

/* ------------------------------------------------------------------ */
/* E13 异常输入不抛异常；不读取 rows/scene/evidence 重建旧选择          */
/* ------------------------------------------------------------------ */

test('E13 异常输入不抛异常：Proxy/getter 抛错只省略；不读取 rows/scene/evidence 来重建上一拍选择', () => {
  // 访问原型即抛错的 Proxy
  const throwingProto = new Proxy({}, {
    getPrototypeOf() { throw new Error('CANARY_PROXY_PROTO'); },
  });
  assert.equal(renderActionReceipt(throwingProto), undefined);

  // 读取某个必需字段即抛错的 Proxy
  const throwingGet = new Proxy(baseResponse(), {
    get(target, key, receiver) {
      if (key === 'beat') throw new Error('CANARY_PROXY_GET');
      return Reflect.get(target, key, receiver);
    },
  });
  assert.equal(renderActionReceipt(throwingGet), undefined);

  // 列举回执键即抛错的 Proxy
  const hostileReceipt = new Proxy({}, {
    getPrototypeOf: () => Object.prototype,
    ownKeys() { throw new Error('CANARY_PROXY_KEYS'); },
    get: () => true,
  });
  assert.equal(renderActionReceipt({ ...baseResponse(), actionReceipt: hostileReceipt }), undefined);

  // 必需字段是抛错 getter
  const throwingGetter = baseResponse();
  Object.defineProperty(throwingGetter, 'unresolved', {
    enumerable: true,
    configurable: true,
    get() { throw new Error('CANARY_GETTER'); },
  });
  assert.equal(renderActionReceipt(throwingGetter), undefined);

  const throwingItems = baseResponse();
  Object.defineProperty(throwingItems.actionReceipt, 'items', {
    enumerable: true,
    configurable: true,
    get() { throw new Error('CANARY_ITEMS'); },
  });
  assert.equal(renderActionReceipt(throwingItems), undefined);

  // 旧字段只存在于回包、从不参与渲染：即使访问即抛错也不影响输出。
  const guarded = baseResponse();
  Object.defineProperty(guarded, 'rows', {
    enumerable: true,
    configurable: true,
    get() { throw new Error('不应读取 rows'); },
  });
  Object.defineProperty(guarded, 'scene', {
    enumerable: true,
    configurable: true,
    get() { throw new Error('不应读取 scene'); },
  });
  Object.defineProperty(guarded, 'evidence', {
    enumerable: true,
    configurable: true,
    get() { throw new Error('不应读取 evidence'); },
  });
  const baseline = renderActionReceipt(baseResponse());
  assert.equal(typeof baseline, 'string');
  assert.equal(renderActionReceipt(guarded), baseline, '不读取 rows/scene/evidence，也不改固定文案');

  // 未决只核对长度：条目即使访问即抛错也不读取，未决内容不进入输出。
  const unresolvedGuard = baseResponse();
  Object.defineProperty(unresolvedGuard.unresolved, 0, {
    enumerable: true,
    configurable: true,
    get() { throw new Error('不应读取未决内容'); },
  });
  assert.equal(renderActionReceipt(unresolvedGuard), baseline, '只读 unresolved.length，不读未决条目');

  // 循环引用只出现在不回显的旧字段里：不递归遍历，照常渲染。
  const circular = baseResponse();
  circular.self = circular;
  circular.scene = circular;
  assert.equal(renderActionReceipt(circular), baseline);
});
