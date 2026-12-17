/**
 * 并行 04｜B 动作归属：traceSelection 的合成对照与真实工具核对。
 *
 * 口径：只核对“上一拍最后一次成功 select 选了什么动作 + 本次 next 实际回了哪些可见转送”，
 * 不重做产品的请求验证（那是 C 口径），不从新拍候选猜旧拍身份，不按文字判归属。
 * 所有人物、正文、候选号均为合成编号；真实工具项只走离线宿主 + 确定性演员替身，
 * 不调用真实模型/演员，不读真实作品、聊天或外部数据。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { traceSelection } from './support/p04-b.mjs';
import { openP03Scene, runtimeWithUnverified } from './support/p03-a-host.mjs';
import { packetOf } from './support/fake-actor-runtime.mjs';

/* ------------------------------------------------------------------ */
/* 合成工具值（编号替身）：只造 select/next 工具回包与调用时原序 views   */
/* ------------------------------------------------------------------ */

function candOf(candidateId, actor, outcome, text, extra = {}) {
  return { candidateId, actor, outcome, text, ...extra };
}

function selectOf(selected, { beat = 1, unresolved = [], privateNotes = [] } = {}) {
  return {
    ok: true, action: 'select', sceneId: 'syn-scene', beat, selected, privateNotes, unresolved,
    candidatesOnly: true, stateWritten: false,
  };
}

function nextOf({ receipt, beat = 2, unresolved = [], rows = [] } = {}) {
  return {
    ok: true, action: 'next', sceneId: 'syn-scene', beat, epoch: beat, rows, inactive: [], evidence: [], unresolved,
    candidatesOnly: true, stateWritten: false,
    ...(receipt === undefined ? {} : { actionReceipt: receipt }),
  };
}

function receiptOf(items, { fromBeat = 1, toBeat = 2, unresolvedCount = 0, scope = 'stage_next_only' } = {}) {
  return { scope, fromBeat, toBeat, unresolvedCount, items };
}

function viewOf(fromCandidateId, toHolder, fragment, channel, extra = {}) {
  return {
    fromCandidateId, toHolder, fragment, basis: '合成依据',
    ...(channel === undefined ? {} : { channel }), ...extra,
  };
}

const sawOf = (viewIndex, receipt) => ({ viewIndex, receipt });
const outItem = (selectedIndex, form, origin, views) => ({ selectedIndex, form, origin, views });
const outView = (viewIndex, receipt) => ({ viewIndex, receipt });

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  for (const key of Object.keys(value)) deepFreeze(value[key]);
  return Object.freeze(value);
}

/* ------------------------------------------------------------------ */
/* B1–B4 正向：纯说夹在选择内、同字反序、同刻只转话、同动作多人部分实收   */
/* ------------------------------------------------------------------ */

test('B1 纯说夹在选择内：动作按过滤前原序、同字话不列行，单动作缺 channel 按原规则补 saw', () => {
  const selected = [
    candOf('c01', 'R01', 'speak', 'S-01'),                          // 0 纯说
    candOf('c02', 'R02', 'act', 'A-01'),                            // 1 动作
    candOf('c03', 'R03', 'speak', 'A-01'),                          // 2 与动作同字的纯说
    candOf('c04', 'R04', 'speak', 'S-04', { actionText: 'A-04' }),  // 3 同刻说做
    candOf('c05', 'R05', 'propose', 'S-05'),                        // 4 另一种走法，不是动作
    candOf('c06', 'R06', 'speak', 'S-06', { actionText: '' }),      // 5 空 actionText 等同纯说
  ];
  const views = [
    viewOf('c01', 'T-R', 'S-01', 'heard'),     // 0 纯说 heard
    viewOf('c03', 'T-R', 'A-01', 'heard'),     // 1 同字纯说 heard：不能算作 c02 动作的转送
    viewOf('c02', 'T-R', 'A-01', undefined),   // 2 单动作未写 channel → 补 saw
    viewOf('c04', 'T-R', 'S-04', 'heard'),     // 3 同刻话 heard
    viewOf('c04', 'T-R', 'A-04', 'saw'),       // 4 同刻动作 saw
    viewOf('c05', 'T-R', 'S-05', 'heard'),     // 5 propose 的发言
    viewOf('c06', 'T-R', 'S-06', 'heard'),     // 6 纯说 heard
    viewOf('c02', 'T-R2', 'A-01', undefined),  // 7 同一动作第二个接收人，同样缺 channel
  ];
  const receipt = receiptOf([
    { selectedIndex: 1, form: 'act', origin: 'verified', saw: [sawOf(2, 'verified'), sawOf(7, 'unknown')] },
    { selectedIndex: 3, form: 'with_speech', origin: 'unknown', saw: [sawOf(4, 'verified')] },
  ], { unresolvedCount: 1 });
  const select = selectOf(selected, { unresolved: ['U-01'] });
  const next = nextOf({ receipt, unresolved: ['U-01'] });

  const result = traceSelection({ select, next, views });
  assert.deepEqual(result, {
    items: [
      outItem(1, 'act', 'verified', [outView(2, 'verified'), outView(7, 'unknown')]),
      outItem(3, 'with_speech', 'unknown', [outView(4, 'verified')]),
    ],
  });
  // 项次是过滤前原序；按过滤后序号会得到 0/1。
  assert.deepEqual(result.items.map(item => item.selectedIndex), [1, 3]);
  // 纯说（含同字、空 actionText）与 propose 都不列行；同字 heard 不混入 c02 的 saw。
  assert.deepEqual(result.items.map(item => item.form), ['act', 'with_speech']);
  assert.equal(result.items[0].views.some(view => view.viewIndex === 1), false);
  // origin 与 receipt 独立：第二项 origin=unknown 仍保留该视图 receipt=verified。
  assert.equal(result.items[1].origin, 'unknown');
  assert.equal(result.items[1].views[0].receipt, 'verified');
  // 只回编号与枚举：不回显正文、人物、候选号、片段、接收人或私念。
  const text = JSON.stringify(result);
  for (const token of ['R01', 'R02', 'R03', 'R04', 'R05', 'R06', 'S-01', 'A-01', 'S-04', 'A-04', 'S-05', 'S-06',
    'c01', 'c02', 'c03', 'c04', 'c05', 'c06', 'T-R', 'T-R2']) {
    assert.equal(text.includes(token), false, `输出不得含 ${token}`);
  }
});

test('B2 同字反序：按候选号与视图原序归属，不从新拍候选猜旧拍身份，不按文字合并', () => {
  const selected = [
    candOf('c11', 'R02', 'act', 'A-SAME'), // 原序 0：R02
    candOf('c12', 'R01', 'act', 'A-SAME'), // 原序 1：R01（与派发顺序相反）
    candOf('c13', 'R03', 'speak', 'A-SAME'), // 2 同字纯说
  ];
  const views = [
    viewOf('c12', 'T-R', 'A-SAME', 'saw'),   // 0 属于 selectedIndex 1（R01）
    viewOf('c11', 'T-R', 'A-SAME', 'saw'),   // 1 属于 selectedIndex 0（R02）
    viewOf('c13', 'T-R', 'A-SAME', 'heard'), // 2 同字纯说 heard，不归属任何动作
  ];
  // 下一拍候选故意也是同演员、同字：它们不得被拿来反推上一拍身份。
  const rows = [
    { actor: 'R01', status: 'candidate', candidate: { candidateId: 'syn-next:b2:R01', actor: 'R01', outcome: 'act', text: 'A-SAME' } },
    { actor: 'R02', status: 'candidate', candidate: { candidateId: 'syn-next:b2:R02', actor: 'R02', outcome: 'act', text: 'A-SAME' } },
  ];
  const receipt = receiptOf([
    { selectedIndex: 0, form: 'act', origin: 'verified', saw: [sawOf(1, 'verified')] },
    { selectedIndex: 1, form: 'act', origin: 'verified', saw: [sawOf(0, 'unknown')] },
  ]);
  const result = traceSelection({ select: selectOf(selected), next: nextOf({ receipt, rows }), views });
  assert.deepEqual(result, {
    items: [
      outItem(0, 'act', 'verified', [outView(1, 'verified')]),
      outItem(1, 'act', 'verified', [outView(0, 'unknown')]),
    ],
  });
  // selected 原序 0（R02）→ view#1；原序 1（R01）→ view#0。按文字或派发顺序都会对调。
  assert.deepEqual(result.items[0].views, [outView(1, 'verified')]);
  assert.deepEqual(result.items[1].views, [outView(0, 'unknown')]);
  assert.equal(result.items.length, 2, '同字纯说不能因文字相同多列一行');
  // 新拍候选 ID 没有进入结果。
  assert.equal(JSON.stringify(result).includes('syn-next'), false);
  assert.equal(JSON.stringify(result).includes('b2'), false);
});

test('B3 同刻只转话：动作行保留且 views:[]，有 saw 时只列 saw；同字话不列行', () => {
  // 情形一：同刻说做只转话；同字纯说也转话；另一个已选动作完全未投；纯空白 actionText 非动作。
  const selected = [
    candOf('c21', 'R01', 'speak', 'S-SAME'),                          // 0 同字纯说
    candOf('c22', 'R02', 'speak', 'S-SAME', { actionText: 'A-ACT' }), // 1 同刻说做
    candOf('c23', 'R03', 'act', 'A-NEVER'),                           // 2 已选动作，本次完全未投
    candOf('c24', 'R04', 'speak', 'S-04', { actionText: '   ' }),     // 3 纯空白 actionText：按 hasText 口径非动作
  ];
  const views = [
    viewOf('c21', 'T-R', 'S-SAME', 'heard'), // 0 纯说 heard
    viewOf('c22', 'T-R', 'S-SAME', 'heard'), // 1 同刻只转话（显式 heard）
    viewOf('c24', 'T-R', 'S-04', 'heard'),   // 2 纯说 heard
  ];
  const receipt = receiptOf([
    { selectedIndex: 1, form: 'with_speech', origin: 'verified', saw: [] },
    { selectedIndex: 2, form: 'act', origin: 'verified', saw: [] },
  ]);
  const onlySpeech = traceSelection({ select: selectOf(selected), next: nextOf({ receipt }), views });
  assert.deepEqual(onlySpeech, {
    items: [
      outItem(1, 'with_speech', 'verified', []),
      outItem(2, 'act', 'verified', []),
    ],
  });
  // 只转话时动作项仍在且 views:[]；同字纯说、纯空白 actionText 不列行。
  assert.deepEqual(onlySpeech.items.map(item => item.views), [[], []]);
  assert.deepEqual(onlySpeech.items.map(item => item.selectedIndex), [1, 2]);

  // 情形二：同刻说做同时有 heard 与 saw：只列 saw 的那一条，heard 不算动作实收。
  const selected2 = [candOf('c25', 'R05', 'speak', 'S-05', { actionText: 'A-05' })];
  const views2 = [
    viewOf('c25', 'T-R', 'S-05', 'heard'), // 0
    viewOf('c25', 'T-R', 'A-05', 'saw'),   // 1
  ];
  const receipt2 = receiptOf([
    { selectedIndex: 0, form: 'with_speech', origin: 'verified', saw: [sawOf(1, 'verified')] },
  ]);
  assert.deepEqual(
    traceSelection({ select: selectOf(selected2), next: nextOf({ receipt: receipt2 }), views: views2 }),
    { items: [outItem(0, 'with_speech', 'verified', [outView(1, 'verified')])] },
  );
});

test('B4 同动作多人部分实收：多接收人逐一保留 verified/unknown，origin 与 receipt 独立', () => {
  const selected = [
    candOf('c31', 'R01', 'act', 'A-MULTI'),
    candOf('c32', 'R02', 'speak', 'S-02', { actionText: 'A-02' }),
  ];
  const views = [
    viewOf('c31', 'T1', 'A-MULTI', 'saw'),     // 0
    viewOf('c31', 'T2', 'A-MULTI', undefined), // 1 缺 channel → 补 saw
    viewOf('c31', 'T3', 'A-MULTI', 'saw'),     // 2
    viewOf('c32', 'T1', 'S-02', 'heard'),      // 3 同刻话 heard
    viewOf('c32', 'T2', 'A-02', 'saw'),        // 4
    viewOf('c32', 'T3', 'A-02', 'saw'),        // 5
  ];
  const receipt = receiptOf([
    { selectedIndex: 0, form: 'act', origin: 'verified', saw: [sawOf(0, 'verified'), sawOf(1, 'verified'), sawOf(2, 'unknown')] },
    { selectedIndex: 1, form: 'with_speech', origin: 'unknown', saw: [sawOf(4, 'unknown'), sawOf(5, 'verified')] },
  ]);
  const result = traceSelection({ select: selectOf(selected), next: nextOf({ receipt }), views });
  assert.deepEqual(result, {
    items: [
      outItem(0, 'act', 'verified', [outView(0, 'verified'), outView(1, 'verified'), outView(2, 'unknown')]),
      outItem(1, 'with_speech', 'unknown', [outView(4, 'unknown'), outView(5, 'verified')]),
    ],
  });
  // 同一动作的多个接收人全列，按 views 原序，不去重、不按文字合并。
  assert.deepEqual(result.items[0].views.map(view => view.viewIndex), [0, 1, 2]);
  assert.deepEqual(result.items[1].views.map(view => view.viewIndex), [4, 5]);
  // 部分实收：同一动作既有 verified 也有 unknown；另一动作同理。
  assert.deepEqual(result.items[0].views.map(view => view.receipt), ['verified', 'verified', 'unknown']);
  assert.deepEqual(result.items[1].views.map(view => view.receipt), ['unknown', 'verified']);
  // origin 与 receipt 独立：origin=verified 仍可含 unknown 收件；origin=unknown 仍可含 verified 收件。
  assert.equal(result.items[0].origin, 'verified');
  assert.ok(result.items[0].views.some(view => view.receipt === 'unknown'));
  assert.equal(result.items[1].origin, 'unknown');
  assert.ok(result.items[1].views.some(view => view.receipt === 'verified'));
  // 同刻话的 heard 视图未混入动作项。
  assert.equal(result.items[1].views.some(view => view.viewIndex === 3), false);
});

/* ------------------------------------------------------------------ */
/* B5–B7 反例：错视图、串拍与重选、不自洽与畸形输入                     */
/* ------------------------------------------------------------------ */

test('B5 错视图：来源、可见渠道、原序或下标与回执不符即 null（含同刻缺 channel）', () => {
  const base = () => {
    const selected = [
      candOf('c41', 'R01', 'act', 'A-41'),
      candOf('c42', 'R02', 'speak', 'S-42', { actionText: 'A-42' }),
      candOf('c43', 'R03', 'speak', 'S-43'),
    ];
    const views = [
      viewOf('c41', 'T-R', 'A-41', 'saw'),   // 0 单动作
      viewOf('c42', 'T-R', 'S-42', 'heard'), // 1 同刻话
      viewOf('c42', 'T-R', 'A-42', 'saw'),   // 2 同刻动作
      viewOf('c43', 'T-R', 'S-43', 'heard'), // 3 纯说
    ];
    const receipt = receiptOf([
      { selectedIndex: 0, form: 'act', origin: 'verified', saw: [sawOf(0, 'verified')] },
      { selectedIndex: 1, form: 'with_speech', origin: 'verified', saw: [sawOf(2, 'verified')] },
    ]);
    return { select: selectOf(selected), next: nextOf({ receipt }), views };
  };
  const expected = {
    items: [
      outItem(0, 'act', 'verified', [outView(0, 'verified')]),
      outItem(1, 'with_speech', 'verified', [outView(2, 'verified')]),
    ],
  };
  const good = base();
  assert.deepEqual(traceSelection(good), expected);

  const nullCase = (label, mutate) => {
    const fixture = base();
    mutate(fixture);
    let result = 'not-called';
    assert.doesNotThrow(() => { result = traceSelection(fixture); }, label);
    assert.equal(result, null, label);
  };

  // 视图原序变化后，回执仍指旧下标。
  nullCase('视图 0/2 交换', fixture => {
    const swap = fixture.views[0];
    fixture.views[0] = fixture.views[2];
    fixture.views[2] = swap;
  });
  // 单动作显式 heard：不再是可见转送，回执不能仍把它记作 saw。
  nullCase('单动作显式 heard', fixture => { fixture.views[0].channel = 'heard'; });
  // 视图来源改成未选候选 / 已选纯说：都不能替动作核收。
  nullCase('视图来源改成未选候选', fixture => { fixture.views[0].fromCandidateId = 'c-absent'; });
  nullCase('视图来源改成已选纯说', fixture => { fixture.views[0].fromCandidateId = 'c43'; });
  // 回执把同刻话的 heard 视图记作 saw。
  nullCase('同刻话 heard 被记为 saw', fixture => {
    fixture.next.actionReceipt.items[1].saw = [sawOf(1, 'verified')];
  });
  // 回执漏掉可见转送 / 多列别人的 saw / 下标越界。
  nullCase('回执漏掉可见转送', fixture => { fixture.next.actionReceipt.items[0].saw = []; });
  nullCase('回执多列别人的 saw', fixture => {
    fixture.next.actionReceipt.items[0].saw = [sawOf(0, 'verified'), sawOf(2, 'verified')];
  });
  nullCase('回执下标越界', fixture => { fixture.next.actionReceipt.items[0].saw = [sawOf(4, 'verified')]; });
  // 回执倒序 / 同一视图重复 / 跨项复用同一视图。
  nullCase('回执视图倒序', fixture => {
    fixture.views.push(viewOf('c41', 'T-R2', 'A-41', 'saw')); // 4
    fixture.next.actionReceipt.items[0].saw = [sawOf(4, 'verified'), sawOf(0, 'verified')];
  });
  nullCase('回执同一视图重复', fixture => {
    fixture.next.actionReceipt.items[0].saw = [sawOf(0, 'verified'), sawOf(0, 'verified')];
  });
  nullCase('回执跨项重复同一视图', fixture => {
    fixture.next.actionReceipt.items[0].saw = [sawOf(0, 'verified')];
    fixture.next.actionReceipt.items[1].saw = [sawOf(0, 'verified')];
  });
  // 同刻动作未写 channel / 写 told、inferred：045 无法成功发出这类转送。
  nullCase('同刻动作缺 channel', fixture => {
    delete fixture.views[2].channel;
    fixture.next.actionReceipt.items[1].saw = [];
  });
  nullCase('同刻动作 told', fixture => {
    fixture.views[2].channel = 'told';
    fixture.next.actionReceipt.items[1].saw = [];
  });
  nullCase('同刻动作 inferred', fixture => {
    fixture.views[2].channel = 'inferred';
    fixture.next.actionReceipt.items[1].saw = [];
  });
  // 渠道值不合法、视图结构损坏、views 数量越界。
  nullCase('渠道值不合法', fixture => { fixture.views[0].channel = 'gazed'; });
  nullCase('视图条目不是对象', fixture => { fixture.views[0] = null; });
  nullCase('视图缺 fromCandidateId', fixture => { delete fixture.views[0].fromCandidateId; });
  nullCase('views 为空', fixture => { fixture.views = []; });
  nullCase('views 超过 8 条', fixture => {
    while (fixture.views.length < 9) fixture.views.push(viewOf('c43', 'T-R', 'S-43', 'heard'));
  });

  // 对照：单动作缺 channel 的缺省口径——''、纯空白、null 都按未写补 saw，不是 heard。
  for (const omitted of [undefined, '', '   ', null]) {
    const fixture = base();
    fixture.views[0].channel = omitted;
    assert.deepEqual(traceSelection(fixture), expected, `channel=${JSON.stringify(omitted)} 应按缺省补 saw`);
  }
});

test('B6 串拍与重选：同场景相邻拍、回执范围/拍次一致，只认最后一次成功 select', () => {
  const make = ({
    selectBeat = 1, nextBeat = 2, fromBeat = 1, toBeat = 2,
    unresolved = [], unresolvedCount = 0,
  } = {}) => {
    const selected = [
      candOf('c51', 'R01', 'act', 'A-51'),
      candOf('c52', 'R02', 'speak', 'S-52', { actionText: 'A-52' }),
    ];
    const views = [
      viewOf('c51', 'T-R', 'A-51', 'saw'),   // 0
      viewOf('c52', 'T-R', 'S-52', 'heard'), // 1
      viewOf('c52', 'T-R', 'A-52', 'saw'),   // 2
    ];
    const receipt = receiptOf([
      { selectedIndex: 0, form: 'act', origin: 'verified', saw: [sawOf(0, 'verified')] },
      { selectedIndex: 1, form: 'with_speech', origin: 'verified', saw: [sawOf(2, 'verified')] },
    ], { fromBeat, toBeat, unresolvedCount });
    return {
      select: selectOf(selected, { beat: selectBeat, unresolved }),
      next: nextOf({ receipt, beat: nextBeat, unresolved }),
      views,
    };
  };
  const expected = {
    items: [
      outItem(0, 'act', 'verified', [outView(0, 'verified')]),
      outItem(1, 'with_speech', 'verified', [outView(2, 'verified')]),
    ],
  };
  assert.deepEqual(traceSelection(make()), expected);
  // 第二拍→第三拍同样成立，不把拍号写死；重复未决备注按条数计。
  assert.deepEqual(traceSelection(make({
    selectBeat: 2, nextBeat: 3, fromBeat: 2, toBeat: 3,
    unresolved: ['U-1', 'U-1'], unresolvedCount: 2,
  })), expected);

  const nullCase = (label, build) => {
    const fixture = build();
    let result = 'not-called';
    assert.doesNotThrow(() => { result = traceSelection(fixture); }, label);
    assert.equal(result, null, label);
  };
  // 串拍：拍次不相邻、回执拍次错、跨 sceneId、scope 不对。
  nullCase('next 跨到第 3 拍', () => make({ nextBeat: 3 }));
  nullCase('next 同拍', () => make({ nextBeat: 1 }));
  nullCase('回执 fromBeat 与 select 不符', () => make({ fromBeat: 2 }));
  nullCase('回执 toBeat 与 next 不符', () => make({ toBeat: 3 }));
  nullCase('回执 fromBeat=0', () => make({ fromBeat: 0, toBeat: 1 }));
  nullCase('回执 scope 不同', () => { const f = make(); f.next.actionReceipt.scope = 'stage_all'; return f; });
  nullCase('回执缺 scope', () => { const f = make(); delete f.next.actionReceipt.scope; return f; });
  nullCase('next 跨 sceneId', () => { const f = make(); f.next.sceneId = 'syn-other'; return f; });
  nullCase('select 跨 sceneId', () => { const f = make(); f.select.sceneId = 'syn-other'; return f; });
  // 重选/非最后 select：同一组候选、不同顺序，回执对应最后一次。
  nullCase('早先 select 顺序相反', () => {
    const f = make();
    f.select.selected = [f.select.selected[1], f.select.selected[0]];
    return f;
  });
  nullCase('早先 select 只选了一个动作', () => {
    const f = make();
    f.select.selected = [f.select.selected[0]];
    return f;
  });
  // 未决备注条数与回执不一致。
  nullCase('unresolvedCount 少报', () => make({ unresolved: ['U-1', 'U-2'], unresolvedCount: 1 }));
  nullCase('unresolvedCount 多报', () => make({ unresolved: ['U-1'], unresolvedCount: 2 }));
  nullCase('next.unresolved 与 select 不一致', () => {
    const f = make({ unresolved: ['U-1'], unresolvedCount: 1 });
    f.next.unresolved = ['U-1', 'U-2'];
    return f;
  });
  nullCase('select.unresolved 不是数组', () => { const f = make(); f.select.unresolved = 'U-1'; return f; });
});

test('B7 不自洽与无适用回执：状态/结构/无动作/缺回执一律 null，畸形输入不崩', () => {
  const base = () => {
    const selected = [
      candOf('c61', 'R01', 'act', 'A-61'),
      candOf('c62', 'R02', 'speak', 'S-62'),
    ];
    const views = [
      viewOf('c61', 'T-R', 'A-61', 'saw'),   // 0 单动作
      viewOf('c62', 'T-R', 'S-62', 'heard'), // 1 纯说
    ];
    const receipt = receiptOf([
      { selectedIndex: 0, form: 'act', origin: 'unknown', saw: [sawOf(0, 'unknown')] },
    ]);
    return { select: selectOf(selected), next: nextOf({ receipt }), views };
  };
  const expected = { items: [outItem(0, 'act', 'unknown', [outView(0, 'unknown')])] };
  assert.deepEqual(traceSelection(base()), expected);

  const badInputs = [
    ['undefined', undefined],
    ['null', null],
    ['数字', 0],
    ['字符串', 'x'],
    ['布尔', true],
    ['数组', []],
    ['函数', () => {}],
    ['空对象', {}],
    ['select=null', { select: null, next: base().next, views: base().views }],
    ['next=null', { select: base().select, next: null, views: base().views }],
    ['views=null', { select: base().select, next: base().next, views: null }],
    ['views=字符串', { select: base().select, next: base().next, views: 'x' }],
    ['select 取值抛异常', { get select() { throw new Error('boom'); } }],
    ['views 条目取值抛异常', {
      select: base().select,
      next: base().next,
      views: [new Proxy({}, { get() { throw new Error('boom'); } })],
    }],
  ];
  for (const [label, input] of badInputs) {
    let result = 'not-called';
    assert.doesNotThrow(() => { result = traceSelection(input); }, label);
    assert.equal(result, null, label);
  }

  const nullCase = (label, mutate) => {
    const fixture = base();
    mutate(fixture);
    let result = 'not-called';
    assert.doesNotThrow(() => { result = traceSelection(fixture); }, label);
    assert.equal(result, null, label);
  };
  // 失败回包 / 非 select、next 动作 / 非严格 true。
  nullCase('select 失败', fixture => { fixture.select = { ok: false, code: 'stage_no_beat', message: 'x' }; });
  nullCase('next 失败', fixture => { fixture.next = { ok: false, code: 'stage_delivery_invalid', message: 'x' }; });
  nullCase('select.ok 非严格 true', fixture => { fixture.select.ok = 1; });
  nullCase('next.action 不是 next', fixture => { fixture.next.action = 'select'; });
  // selected 结构损坏。
  nullCase('selected 非数组', fixture => { fixture.select.selected = 'c61'; });
  nullCase('selected 为空', fixture => { fixture.select.selected = []; });
  nullCase('selected 超 6 条', fixture => {
    while (fixture.select.selected.length < 7) {
      fixture.select.selected.push(candOf(`x${fixture.select.selected.length}`, 'R9', 'speak', 'S'));
    }
  });
  nullCase('selected 条目为空', fixture => { fixture.select.selected[0] = null; });
  nullCase('selected 缺 actor', fixture => { delete fixture.select.selected[0].actor; });
  nullCase('selected 缺 candidateId', fixture => { delete fixture.select.selected[1].candidateId; });
  nullCase('selected ID 重复', fixture => { fixture.select.selected[1].candidateId = 'c61'; });
  nullCase('outcome 未知', fixture => { fixture.select.selected[1].outcome = 'dance'; });
  nullCase('act text 为空', fixture => { fixture.select.selected[0].text = ''; });
  nullCase('act text 纯空白', fixture => { fixture.select.selected[0].text = '   '; });
  nullCase('speak actionText 非字符串', fixture => { fixture.select.selected[1].actionText = 42; });
  nullCase('selected text 非字符串', fixture => { fixture.select.selected[0].text = 7; });
  // 回执结构损坏。
  nullCase('缺 actionReceipt', fixture => { delete fixture.next.actionReceipt; });
  nullCase('actionReceipt 为数组', fixture => { fixture.next.actionReceipt = []; });
  nullCase('items 缺失', fixture => { delete fixture.next.actionReceipt.items; });
  nullCase('items 为空', fixture => { fixture.next.actionReceipt.items = []; });
  nullCase('items 非数组', fixture => { fixture.next.actionReceipt.items = { 0: fixture.next.actionReceipt.items[0] }; });
  nullCase('items 超 6', fixture => {
    while (fixture.next.actionReceipt.items.length < 7) {
      fixture.next.actionReceipt.items.push({ ...fixture.next.actionReceipt.items[0] });
    }
  });
  nullCase('item 为空', fixture => { fixture.next.actionReceipt.items[0] = null; });
  nullCase('item selectedIndex 错', fixture => { fixture.next.actionReceipt.items[0].selectedIndex = 1; });
  nullCase('item form 错', fixture => { fixture.next.actionReceipt.items[0].form = 'with_speech'; });
  nullCase('item origin 非法', fixture => { fixture.next.actionReceipt.items[0].origin = 'sure'; });
  nullCase('item origin 缺失', fixture => { delete fixture.next.actionReceipt.items[0].origin; });
  nullCase('saw 非数组', fixture => { fixture.next.actionReceipt.items[0].saw = null; });
  nullCase('saw 条目 receipt 非法', fixture => { fixture.next.actionReceipt.items[0].saw[0].receipt = 'yes'; });
  nullCase('saw viewIndex 负', fixture => { fixture.next.actionReceipt.items[0].saw[0].viewIndex = -1; });
  nullCase('saw viewIndex 非整数', fixture => { fixture.next.actionReceipt.items[0].saw[0].viewIndex = 0.5; });
  nullCase('unresolvedCount 缺失', fixture => { delete fixture.next.actionReceipt.unresolvedCount; });
  nullCase('unresolvedCount 负', fixture => { fixture.next.actionReceipt.unresolvedCount = -1; });
  // 无动作：纯说选择、无回执/空 items/伪造项，都是“无适用回执”。
  nullCase('只有纯说且无回执', fixture => {
    fixture.select.selected = [fixture.select.selected[1]];
    fixture.views = [viewOf('c62', 'T-R', 'S-62', 'heard')];
    delete fixture.next.actionReceipt;
  });
  nullCase('只有纯说且 items 为空', fixture => {
    fixture.select.selected = [fixture.select.selected[1]];
    fixture.views = [viewOf('c62', 'T-R', 'S-62', 'heard')];
    fixture.next.actionReceipt.items = [];
  });
  nullCase('只有纯说却伪造动作项', fixture => {
    fixture.select.selected = [fixture.select.selected[1]];
    fixture.views = [viewOf('c62', 'T-R', 'S-62', 'heard')];
    fixture.next.actionReceipt.items = [{ selectedIndex: 0, form: 'act', origin: 'verified', saw: [sawOf(0, 'verified')] }];
  });
  // 自造输入签名：顶层夹带字段不能把 unknown 升级；只照录回执原值。
  const forged = base();
  forged.next.verified = true;
  forged.next.actionReceipt.origin = 'verified';
  forged.next.actionReceipt.items[0].origin = 'unknown';
  forged.next.actionReceipt.items[0].saw[0].receipt = 'unknown';
  assert.deepEqual(traceSelection(forged), expected, '顶层夹带不得改写原 origin/receipt');
});

/* ------------------------------------------------------------------ */
/* B8–B9 真实工具：真实 select/next、编号替身发出面、回执边界           */
/* ------------------------------------------------------------------ */

test('B8 真实工具对照：真实 select/next 与编号替身发出面一致（含同字、仅转话、未唤醒）', async t => {
  const s = await openP03Scene(t, {
    speech: true,
    participants: [
      { holder: 'R01', feedback: 'now' },
      { holder: 'R02', feedback: 'now' },
      { holder: 'R03', feedback: 'now' },
      { holder: 'R04', feedback: 'later' },
    ],
    responses: {
      R01: { outcome: 'speak', text: 'S-ALPHA', actionText: 'A-BETA' },
      R02: { outcome: 'act', text: 'A-BETA' },
      R03: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
    },
  });
  const dispatched = await s.call('writing_actor_stage', { action: 'dispatch', sceneId: s.sceneId });
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const c01 = dispatched.rows.find(row => row.actor === 'R01').candidate;
  const c02 = dispatched.rows.find(row => row.actor === 'R02').candidate;
  assert.ok(c01?.candidateId && c02?.candidateId);

  // 先有一次只选纯动作的 select：纯动作没有说听引用；它也不是最后一次成功 select。
  const earlierSelect = await s.call('writing_actor_stage', {
    action: 'select', sceneId: s.sceneId, candidateIds: [c02.candidateId],
  });
  assert.equal(earlierSelect.ok, true, JSON.stringify(earlierSelect));
  assert.equal(Object.hasOwn(earlierSelect, 'speechRef'), false, '纯动作不产生说听引用');
  assert.equal(Object.hasOwn(earlierSelect, 'speechItems'), false, '纯动作不产生说听项');

  // 最后一次成功 select：R02 纯动作在前，R01 同刻说做在后（与派发顺序相反）。
  const select = await s.call('writing_actor_stage', {
    action: 'select', sceneId: s.sceneId, candidateIds: [c02.candidateId, c01.candidateId],
  });
  assert.equal(select.ok, true, JSON.stringify(select));
  assert.deepEqual(select.selected.map(item => item.actor), ['R02', 'R01']);
  assert.deepEqual(select.selected.map(item => item.outcome), ['act', 'speak']);
  assert.equal(typeof select.speechRef, 'string');
  assert.deepEqual(select.speechItems.map(item => item.speaker), ['R01'], '说听项只含 speak，不含纯动作');

  // 编号发出面（原序）：0=同刻话 heard；1=单动作缺 channel；2/3=同刻动作 saw；4=另一人同字动作 saw。
  const views = [
    { fromCandidateId: c01.candidateId, toHolder: 'R03', fragment: 'S-ALPHA', basis: '听到话', channel: 'heard' },
    { fromCandidateId: c02.candidateId, toHolder: 'R03', fragment: 'A-BETA', basis: '看到动作' },
    { fromCandidateId: c01.candidateId, toHolder: 'R03', fragment: 'A-BETA', basis: '看到同刻动作', channel: 'saw' },
    { fromCandidateId: c01.candidateId, toHolder: 'R04', fragment: 'A-BETA', basis: '看到同刻动作', channel: 'saw' },
    { fromCandidateId: c02.candidateId, toHolder: 'R04', fragment: 'A-BETA', basis: '看到动作', channel: 'saw' },
  ];
  const next = await s.call('writing_actor_stage', { action: 'next', sceneId: s.sceneId, views, wake: ['R03'] });
  assert.equal(next.ok, true, JSON.stringify(next));

  const expectedItems = [
    { selectedIndex: 0, form: 'act', origin: 'verified', views: [{ viewIndex: 1, receipt: 'verified' }, { viewIndex: 4, receipt: 'unknown' }] },
    { selectedIndex: 1, form: 'with_speech', origin: 'verified', views: [{ viewIndex: 2, receipt: 'verified' }, { viewIndex: 3, receipt: 'unknown' }] },
  ];
  // 1) 真实回执（saw）投影必须等于由编号发出面推出的期望。
  const projected = {
    items: next.actionReceipt.items.map(item => ({
      selectedIndex: item.selectedIndex,
      form: item.form,
      origin: item.origin,
      views: item.saw.map(view => ({ viewIndex: view.viewIndex, receipt: view.receipt })),
    })),
  };
  assert.deepEqual(projected, { items: expectedItems });
  // 2) 真实 select/next/views 交给 B 辅助。
  assert.deepEqual(traceSelection({ select, next, views }), { items: expectedItems });

  // 3) 编号替身：候选号/人物/正文全换成编号占位，回执保持真实、发出面原序与渠道不变。
  const idMap = new Map([[c02.candidateId, 'n-act'], [c01.candidateId, 'n-speak']]);
  const standIn = {
    select: {
      ok: true, action: 'select', sceneId: 'n-scene', beat: select.beat,
      selected: [
        { candidateId: 'n-act', actor: 'n-1', outcome: 'act', text: 'T-SAME' },
        { candidateId: 'n-speak', actor: 'n-2', outcome: 'speak', text: 'T-SAME', actionText: 'T-SAME' },
      ],
      privateNotes: [], unresolved: [], candidatesOnly: true, stateWritten: false,
    },
    next: {
      ok: true, action: 'next', sceneId: 'n-scene', beat: next.beat, epoch: next.epoch,
      rows: [], inactive: [], evidence: [], unresolved: [], candidatesOnly: true, stateWritten: false,
      actionReceipt: structuredClone(next.actionReceipt),
    },
    views: views.map((view, index) => ({
      fromCandidateId: idMap.get(view.fromCandidateId),
      toHolder: 'n-receiver',
      fragment: `T-${String(index)}`,
      basis: '编号',
      ...(view.channel === undefined ? {} : { channel: view.channel }),
    })),
  };
  assert.deepEqual(traceSelection(standIn), { items: expectedItems }, '编号替身发出面与真实回执应得到同一编号结果');

  // 4) 早先 select（只选纯动作）不能冒充最后一次：与最终 next/views 不匹配 → null。
  assert.equal(traceSelection({ select: earlierSelect, next, views }), null);

  // 5) 旧回执本身不能冷读原动作：不含正文、人物或候选号；离开 select 也不能单独使用。
  const receiptText = JSON.stringify(next.actionReceipt);
  for (const token of ['S-ALPHA', 'A-BETA', 'R01', 'R02', 'R03', 'R04', c01.candidateId, c02.candidateId]) {
    assert.equal(receiptText.includes(token), false, `回执不应含 ${token}`);
  }
  assert.equal(traceSelection({ next, views }), null, '只有旧回执与视图不足');
  // 6) 旧说听只保存“说出口的话”，不保存同刻动作；不能从说听引用冷读动作。
  const scene = s.opened.scene;
  const resolved = s.speech.resolve(select.speechRef, {
    workspaceKey: scene.workspaceKey,
    sessionId: scene.sessionId,
    projectId: scene.projectId,
    branchId: scene.branchId,
    continuationId: scene.continuationId,
    predecessor: scene.predecessor,
  });
  assert.ok(resolved, '说听引用应可解析');
  assert.equal(JSON.stringify(resolved).includes('S-ALPHA'), true);
  assert.equal(JSON.stringify(resolved).includes('A-BETA'), false, '说听记录不保存同刻动作正文');
  assert.equal(JSON.stringify(resolved).includes(c02.candidateId), false, '纯动作不在说听项里');

  // 7) 报告用实际观察（不参与 B 的回执判定）：前场 3 条请求；下一拍只唤醒 R03 一次；
  //    R03 下一拍材料为 1 句 heard + 2 条同字 saw；R04 从未被请求。
  assert.deepEqual(s.runtime.calls.map(call => call.actor), ['R01', 'R02', 'R03', 'R03']);
  assert.deepEqual(packetOf(s.runtime.calls.at(-1)).perceived, [
    { channel: 'heard', fragment: 'S-ALPHA' },
    { channel: 'saw', fragment: 'A-BETA' },
    { channel: 'saw', fragment: 'A-BETA' },
  ]);
  assert.equal(s.runtime.calls.some(call => call.actor === 'R04'), false, 'R04 未被唤醒');
});

test('B9 真实回执边界：来源未核与收件未核互不代签；纯动作无说听引用；旧回执不能冷读', async t => {
  // 场景一：来源未核（R01 上一拍请求 requestVerified=false），本拍 R02 收件正常。
  const source = await openP03Scene(t, {
    speech: true,
    runtime: runtimeWithUnverified(
      { R01: { outcome: 'act', text: 'A-ONE' }, R02: { outcome: 'silent', text: '' } },
      request => request.actor === 'R01',
    ),
    participants: [{ holder: 'R01', feedback: 'now' }, { holder: 'R02', feedback: 'later' }],
  });
  const d1 = await source.call('writing_actor_stage', { action: 'dispatch', sceneId: source.sceneId });
  assert.equal(d1.ok, true, JSON.stringify(d1));
  const p01 = d1.rows.find(row => row.actor === 'R01').candidate;
  const s1 = await source.call('writing_actor_stage', {
    action: 'select', sceneId: source.sceneId, candidateIds: [p01.candidateId],
  });
  assert.equal(s1.ok, true, JSON.stringify(s1));
  assert.equal(Object.hasOwn(s1, 'speechRef'), false, '纯动作不产生说听引用');
  assert.equal(Object.hasOwn(s1, 'speechItems'), false, '纯动作不产生说听项');
  const views1 = [{ fromCandidateId: p01.candidateId, toHolder: 'R02', fragment: 'A-ONE', basis: '看见动作' }];
  const n1 = await source.call('writing_actor_stage', { action: 'next', sceneId: source.sceneId, views: views1 });
  assert.equal(n1.ok, true, JSON.stringify(n1));
  assert.deepEqual(n1.actionReceipt, {
    scope: 'stage_next_only', fromBeat: 1, toBeat: 2, unresolvedCount: 0,
    items: [{ selectedIndex: 0, form: 'act', origin: 'unknown', saw: [{ viewIndex: 0, receipt: 'verified' }] }],
  });
  const r1 = traceSelection({ select: s1, next: n1, views: views1 });
  assert.deepEqual(r1, { items: [outItem(0, 'act', 'unknown', [outView(0, 'verified')])] });
  // 来源 unknown 不把收件 receipt 拖成 unknown（二者独立）。
  assert.equal(r1.items[0].origin, 'unknown');
  assert.equal(r1.items[0].views[0].receipt, 'verified');
  // 旧回执不能单独冷读原动作：缺 select → null；回执文本不含动作正文/人物/候选号。
  assert.equal(traceSelection({ next: n1, views: views1 }), null);
  for (const token of ['A-ONE', 'R01', 'R02', p01.candidateId]) {
    assert.equal(JSON.stringify(n1.actionReceipt).includes(token), false, `回执不应含 ${token}`);
  }

  // 场景二：来源正常，本拍 R02 的请求未核 → 来源仍 verified、收件 unknown。
  const receiver = await openP03Scene(t, {
    runtime: runtimeWithUnverified(
      { R01: { outcome: 'act', text: 'A-TWO' }, R02: { outcome: 'silent', text: '' } },
      request => request.actor === 'R02',
    ),
    participants: [{ holder: 'R01', feedback: 'now' }, { holder: 'R02', feedback: 'later' }],
  });
  const d2 = await receiver.call('writing_actor_stage', { action: 'dispatch', sceneId: receiver.sceneId });
  assert.equal(d2.ok, true, JSON.stringify(d2));
  const p02 = d2.rows.find(row => row.actor === 'R01').candidate;
  const s2 = await receiver.call('writing_actor_stage', {
    action: 'select', sceneId: receiver.sceneId, candidateIds: [p02.candidateId],
  });
  assert.equal(s2.ok, true, JSON.stringify(s2));
  const views2 = [{ fromCandidateId: p02.candidateId, toHolder: 'R02', fragment: 'A-TWO', basis: '看见动作', channel: 'saw' }];
  const n2 = await receiver.call('writing_actor_stage', { action: 'next', sceneId: receiver.sceneId, views: views2 });
  assert.equal(n2.ok, true, JSON.stringify(n2));
  assert.deepEqual(n2.actionReceipt, {
    scope: 'stage_next_only', fromBeat: 1, toBeat: 2, unresolvedCount: 0,
    items: [{ selectedIndex: 0, form: 'act', origin: 'verified', saw: [{ viewIndex: 0, receipt: 'unknown' }] }],
  });
  const r2 = traceSelection({ select: s2, next: n2, views: views2 });
  assert.deepEqual(r2, { items: [outItem(0, 'act', 'verified', [outView(0, 'unknown')])] });
  // 收件 unknown 不把来源 origin 拖成 unknown；二者独立。
  assert.equal(r2.items[0].origin, 'verified');
  assert.equal(r2.items[0].views[0].receipt, 'unknown');
});

/* ------------------------------------------------------------------ */
/* B10 契约性质：只读、无缓存、普通 JSON、只含编号枚举与固定键         */
/* ------------------------------------------------------------------ */

test('B10 只读、无缓存、普通 JSON、只含编号枚举与固定键', () => {
  const selected = [
    candOf('CAND-1', 'ACTOR-1', 'act', 'TEXT-ACT-1', { privateNote: 'CANARY-PRIVATE-1' }),
    candOf('CAND-2', 'ACTOR-2', 'speak', 'TEXT-SPEAK-2', { actionText: 'TEXT-ACT-2', privateNote: 'CANARY-PRIVATE-2' }),
    candOf('CAND-3', 'ACTOR-3', 'speak', 'TEXT-PURE-3'),
  ];
  const views = [
    viewOf('CAND-1', 'RECEIVER-1', 'TEXT-ACT-1', 'saw'), // 0 单动作
    viewOf('CAND-2', 'RECEIVER-1', 'TEXT-SPEAK-2', 'heard'), // 1 同刻话
    viewOf('CAND-2', 'RECEIVER-1', 'TEXT-ACT-2', 'saw'), // 2 同刻动作
    viewOf('CAND-3', 'RECEIVER-1', 'TEXT-PURE-3', 'heard', {
      rawArgs: { fromCandidateId: 'CAND-2', channel: 'saw', fragment: 'TEXT-ACT-2' },
    }), // 3 rawArgs 不参与归属
    viewOf('CAND-1', 'RECEIVER-2', 'TEXT-ACT-1', undefined, {
      rawArgs: { channel: 'heard' },
    }), // 4 单动作缺 channel → 补 saw；rawArgs 不改渠道
  ];
  const receipt = receiptOf([
    { selectedIndex: 0, form: 'act', origin: 'verified', saw: [sawOf(0, 'verified'), sawOf(4, 'unknown')] },
    { selectedIndex: 1, form: 'with_speech', origin: 'unknown', saw: [sawOf(2, 'verified')] },
  ]);
  const select = selectOf(selected, { privateNotes: [{ actor: 'ACTOR-1', note: 'CANARY-PRIVATE-1' }] });
  const next = nextOf({
    receipt,
    rows: [{
      actor: 'ACTOR-1', status: 'candidate',
      candidate: { candidateId: 'new-beat-1', actor: 'ACTOR-1', outcome: 'act', text: 'TEXT-ACT-1' },
    }],
  });
  const input = { select, next, views };
  const expected = {
    items: [
      outItem(0, 'act', 'verified', [outView(0, 'verified'), outView(4, 'unknown')]),
      outItem(1, 'with_speech', 'unknown', [outView(2, 'verified')]),
    ],
  };
  const snapshotOf = value => JSON.stringify(value);
  const before = [snapshotOf(select), snapshotOf(next), snapshotOf(views)];
  const frozenInput = deepFreeze(structuredClone(input));
  assert.deepEqual(traceSelection(frozenInput), expected, '冻结输入下不得写输入');
  assert.deepEqual([snapshotOf(select), snapshotOf(next), snapshotOf(views)], before, '输入不被修改');
  assert.equal(snapshotOf(frozenInput), snapshotOf(input), '冻结副本与原件一致');

  const first = traceSelection(input);
  assert.deepEqual(first, expected);
  // 普通 JSON 数据、键固定、无额外字段。
  assert.deepEqual(Object.keys(first), ['items']);
  for (const item of first.items) {
    assert.deepEqual(Object.keys(item), ['selectedIndex', 'form', 'origin', 'views']);
    assert.ok(Number.isSafeInteger(item.selectedIndex));
    assert.ok(['act', 'with_speech'].includes(item.form));
    assert.ok(['verified', 'unknown'].includes(item.origin));
    for (const view of item.views) {
      assert.deepEqual(Object.keys(view), ['viewIndex', 'receipt']);
      assert.ok(Number.isSafeInteger(view.viewIndex));
      assert.ok(['verified', 'unknown'].includes(view.receipt));
    }
  }
  assert.equal(Object.getPrototypeOf(first), Object.prototype);
  assert.equal(Object.getPrototypeOf(first.items), Array.prototype);
  assert.deepEqual(JSON.parse(JSON.stringify(first)), first, '可无损 JSON 往返');
  const allowedStrings = new Set(['act', 'with_speech', 'verified', 'unknown']);
  const strings = [];
  const walk = value => {
    if (typeof value === 'string') { strings.push(value); return; }
    if (Array.isArray(value)) { for (const item of value) walk(item); return; }
    if (value !== null && typeof value === 'object') { for (const item of Object.values(value)) walk(item); }
  };
  walk(first);
  assert.ok(strings.every(value => allowedStrings.has(value)), `输出字符串只能是固定枚举：${strings.join(',')}`);

  // 不回显正文、人物、候选号、片段、接收人、私念、rawArgs 或新拍候选。
  const serialized = JSON.stringify(first);
  for (const token of ['ACTOR-1', 'ACTOR-2', 'ACTOR-3', 'TEXT-ACT-1', 'TEXT-ACT-2', 'TEXT-SPEAK-2', 'TEXT-PURE-3',
    'CAND-1', 'CAND-2', 'CAND-3', 'RECEIVER-1', 'RECEIVER-2', 'CANARY', 'new-beat-1', 'rawArgs']) {
    assert.equal(serialized.includes(token), false, `输出不得含 ${token}`);
  }

  // 每次返回新对象；改动结果不回写输入，也不影响后续调用（无缓存）。
  const second = traceSelection(input);
  assert.deepEqual(second, expected);
  assert.notEqual(first, second);
  assert.notEqual(first.items, second.items);
  assert.notEqual(first.items[0], second.items[0]);
  assert.notEqual(first.items[0].views, second.items[0].views);
  assert.notEqual(first.items[0].views[0], second.items[0].views[0]);
  first.items[0].views.push({ viewIndex: 99, receipt: 'verified' });
  first.items[0].origin = 'unknown';
  first.items.pop();
  assert.deepEqual(traceSelection(input), expected, '改动首次结果不影响后续');
  assert.deepEqual([snapshotOf(select), snapshotOf(next), snapshotOf(views)], before, '输入仍未被修改');

  // 交叉调用：换一份输入再回来，互不留缓存。
  const other = {
    select: selectOf([candOf('OTHER-1', 'OTHER-A', 'act', 'OTHER-TEXT')]),
    next: nextOf({ receipt: receiptOf([{ selectedIndex: 0, form: 'act', origin: 'verified', saw: [sawOf(0, 'verified')] }]) }),
    views: [viewOf('OTHER-1', 'OTHER-R', 'OTHER-TEXT', 'saw')],
  };
  const otherExpected = { items: [outItem(0, 'act', 'verified', [outView(0, 'verified')])] };
  assert.deepEqual(traceSelection(other), otherExpected);
  assert.deepEqual(traceSelection(input), expected, '交叉调用后原输入结果不变');
});

function validSingleAction() {
  return {
    select: selectOf([candOf('C1', 'P01', 'act', 'A7')]),
    next: nextOf({ receipt: receiptOf([{ selectedIndex: 0, form: 'act', origin: 'verified', saw: [sawOf(0, 'verified')] }]) }),
    views: [viewOf('C1', 'P03', 'A7', 'saw')],
  };
}

test('B11 显式已写入或非候选回包，与试演动作回执矛盾', () => {
  for (const stage of ['select', 'next']) {
    for (const [key, value] of [['stateWritten', true], ['candidatesOnly', false]]) {
      const x = validSingleAction();
      assert.ok(traceSelection(x));
      x[stage][key] = value;
      assert.equal(traceSelection(x), null);
    }
  }
});

test('B12 空接收者、空片段或空依据不构成可回指的实际视图', () => {
  for (const key of ['toHolder', 'fragment', 'basis']) {
    const x = validSingleAction();
    delete x.views[0][key];
    assert.equal(traceSelection(x), null);
    x.views[0][key] = '  ';
    assert.equal(traceSelection(x), null);
  }
});
