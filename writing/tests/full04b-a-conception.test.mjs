/**
 * 全线 04B A 线：作者原意、长篇方向与可变构思（A1 整组正反例）。
 *
 * 只测本线纯函数入口（application/full04b-a-conception.js → domain 实现）：
 *  - 只聊方向 → 作者已定人、其余委托 → 主笔另换构思；
 *  - 已定身份不可被后一次方向/委托覆盖；写手暂想可换可撤；保留未定不被抢答；
 *  - 同一段内容分别放进 fixed / reserved / unrevealed 的成功与拒绝对照；
 *  - 无资料/无主角仍可只讨论；只写正文与换切入处不要求演员或本场名单。
 *
 * 全部人名、地名、事由与短句均见 tests/support/full04b-a-fixture.mjs，为本文自造合成材料，
 * 不取自任何真实作品，也不是任务包《合成输入.json》的样本答案。公开入口贯通由主控集成测试负责。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  applyFull04bConception,
  full04bConceptionMissing,
} from '../dist/application/full04b-a-conception.js';
import {
  S,
  STATE_KEYS,
  assertNoLeak,
  deepFreeze,
  fail,
  ok,
} from './support/full04b-a-fixture.mjs';

/** 只聊方向的开局：无主角、无资料，direction / tentative 都只是暂想。 */
function discussState(extra = {}) {
  return ok(applyFull04bConception(null, {
    intent: 'discuss',
    premise: S.premise,
    tentative: [S.tentativeA, S.tentativeB],
    direction: { text: S.directionText, whyNow: S.directionWhy, uncertain: S.directionUncertain },
    ...extra,
  }));
}

/** 作者定下主角、其余委托 / 保留 / 未揭 / 已定均给出的一版。 */
function authoredState() {
  return ok(applyFull04bConception(discussState(), {
    protagonist: { name: S.protagonist, basis: 'author' },
    fixed: [S.fixedA, S.fixedB],
    delegated: [S.delegatedA, S.delegatedB],
    reserved: [S.reservedA],
    unrevealed: [S.unrevealedA],
    focus: S.focusA,
  }));
}

test('A1-00 空起步：intent 默认 discuss，其余 null / []，首版 revision=1', () => {
  const state = ok(applyFull04bConception(null, {}));
  assert.deepEqual(state, {
    revision: 1,
    intent: 'discuss',
    premise: null,
    fixed: [],
    delegated: [],
    reserved: [],
    unrevealed: [],
    tentative: [],
    direction: null,
    focus: null,
    protagonist: null,
    protagonistBasis: null,
  });
  assert.deepEqual(Object.keys(state).sort(), [...STATE_KEYS]);
});

test('A1-01 只聊方向：无主角、无资料也成功；direction 缺省 origin=writer，且不落入五类', () => {
  const state = discussState();
  assert.equal(state.revision, 1);
  assert.equal(state.intent, 'discuss');
  assert.equal(state.premise, S.premise);
  assert.deepEqual(state.fixed, []);
  assert.deepEqual(state.delegated, []);
  assert.deepEqual(state.reserved, []);
  assert.deepEqual(state.unrevealed, []);
  assert.deepEqual(state.tentative, [S.tentativeA, S.tentativeB]);
  assert.deepEqual(state.direction, {
    text: S.directionText,
    whyNow: S.directionWhy,
    uncertain: S.directionUncertain,
    origin: 'writer',
  });
  assert.equal(state.focus, null);
  assert.equal(state.protagonist, null);
  assert.equal(state.protagonistBasis, null);
  assert.deepEqual(full04bConceptionMissing(state), []);
  // direction 是主笔暂想：不在任何一类里，也不被当成已定条件
  for (const category of ['fixed', 'delegated', 'reserved', 'unrevealed', 'tentative']) {
    assert.equal(state[category].includes(S.directionText), false);
  }
});

test('A1-02 作者定人、其余委托：主角依据记 author，未提供项沿用上一版', () => {
  const before = discussState();
  const after = ok(applyFull04bConception(before, {
    protagonist: { name: S.protagonist, basis: 'author' },
    fixed: [S.fixedA, S.fixedB],
    delegated: [S.delegatedA, S.delegatedB],
    reserved: [S.reservedA],
    unrevealed: [S.unrevealedA],
  }));
  assert.equal(after.revision, 2);
  assert.equal(after.protagonist, S.protagonist);
  assert.equal(after.protagonistBasis, 'author');
  assert.deepEqual(after.fixed, [S.fixedA, S.fixedB]);
  assert.deepEqual(after.delegated, [S.delegatedA, S.delegatedB]);
  assert.deepEqual(after.reserved, [S.reservedA]);
  assert.deepEqual(after.unrevealed, [S.unrevealedA]);
  // 未提供：intent / premise / tentative / direction 沿用上一版
  assert.equal(after.intent, before.intent);
  assert.equal(after.premise, before.premise);
  assert.deepEqual(after.tentative, before.tentative);
  assert.deepEqual(after.direction, before.direction);
  assert.equal(after.focus, null);
  // 入参未被改写
  assert.equal(before.protagonist, null);
  assert.equal(before.protagonistBasis, null);
  assert.deepEqual(before.fixed, []);
  assert.deepEqual(full04bConceptionMissing(after), []);
});

test('A1-03 主笔另换构思：换方向/切入/暂想，作者已定身份与各类边界原样保留', () => {
  const before = authoredState();
  assert.equal(before.revision, 2);
  const after = ok(applyFull04bConception(before, {
    direction: {
      text: S.directionText2,
      whyNow: S.directionWhy2,
      uncertain: S.directionUncertain2,
      origin: 'writer',
    },
    focus: S.focusB,
    tentative: [S.tentativeC],
  }));
  assert.equal(after.revision, 3);
  assert.deepEqual(after.direction, {
    text: S.directionText2,
    whyNow: S.directionWhy2,
    uncertain: S.directionUncertain2,
    origin: 'writer',
  });
  assert.equal(after.focus, S.focusB);
  assert.deepEqual(after.tentative, [S.tentativeC]);
  assert.deepEqual(after.fixed, before.fixed);
  assert.deepEqual(after.delegated, before.delegated);
  assert.deepEqual(after.reserved, before.reserved);
  assert.deepEqual(after.unrevealed, before.unrevealed);
  assert.equal(after.protagonist, S.protagonist);
  assert.equal(after.protagonistBasis, 'author');
  assert.equal(after.intent, before.intent);
  assert.equal(after.premise, before.premise);
  // 新方向只是暂想，没有被写成已定情节或结论
  assert.equal(after.fixed.includes(S.directionText2), false);
  assert.equal(after.tentative.includes(S.directionText2), false);
});

test('A1-04 暂想与方向可换可撤：tentative 整表替换，direction/focus 显式 null 清空', () => {
  const s2 = authoredState();
  const s3 = ok(applyFull04bConception(s2, { tentative: [S.tentativeA] }));
  assert.deepEqual(s3.tentative, [S.tentativeA]);
  assert.equal(s3.revision, 3);

  const s4 = ok(applyFull04bConception(s3, { direction: null }));
  assert.equal(s4.direction, null);
  assert.deepEqual(s4.fixed, s2.fixed);
  assert.equal(s4.protagonist, S.protagonist);
  assert.equal(s4.protagonistBasis, 'author');

  const s5 = ok(applyFull04bConception(s4, { direction: { text: S.directionText3 } }));
  assert.deepEqual(s5.direction, { text: S.directionText3, origin: 'writer' });

  const s6 = ok(applyFull04bConception(s5, { direction: { text: S.directionText3, origin: 'author' } }));
  assert.deepEqual(s6.direction, { text: S.directionText3, origin: 'author' });

  // 未动 direction 的更新原样保留作者来路
  const s7 = ok(applyFull04bConception(s6, { focus: S.focusB }));
  assert.deepEqual(s7.direction, s6.direction);

  // direction 不是硬边界：作者来路的方向也可被主笔另换，来路记回 writer
  const s8 = ok(applyFull04bConception(s7, { direction: { text: S.directionText2 } }));
  assert.equal(s8.direction.origin, 'writer');

  // 撤 tentative（整表替换为 []）
  const s9 = ok(applyFull04bConception(s8, { tentative: [] }));
  assert.deepEqual(s9.tentative, []);
  // 撤 focus
  const s10 = ok(applyFull04bConception(s9, { focus: null }));
  assert.equal(s10.focus, null);

  assert.deepEqual(
    [s2.revision, s3.revision, s4.revision, s5.revision, s6.revision, s7.revision, s8.revision, s9.revision, s10.revision],
    [2, 3, 4, 5, 6, 7, 8, 9, 10],
  );

  // 失败不消耗修订号：下一版仍是从上一版 +1
  fail(applyFull04bConception(s10, { protagonist: { name: S.otherName, basis: 'delegated' } }), 'conflict');
  const s11 = ok(applyFull04bConception(s10, {}));
  assert.equal(s11.revision, 11);
});

test('A1-05 已定身份不可被后一次构思覆盖：冒改/清空皆 conflict，只有作者明确改定才可换/清', () => {
  const s = authoredState();

  // (a) 委托/主笔换名 → conflict，且 message 不回显人名
  const a = fail(applyFull04bConception(s, { protagonist: { name: S.otherName, basis: 'delegated' } }), 'conflict');
  assertNoLeak(a, [S.otherName, S.protagonist]);

  // (b) 自称 author 但没有 authorChanged → 仍 conflict
  fail(applyFull04bConception(s, { protagonist: { name: S.otherName, basis: 'author' } }), 'conflict');

  // (c) 有 authorChanged 但 basis 仍是 delegated → conflict
  fail(
    applyFull04bConception(s, {
      protagonist: { name: S.otherName, basis: 'delegated' },
      authorChanged: true,
    }),
    'conflict',
  );

  // (d) 只改 direction / focus：不碰身份
  const moved = ok(applyFull04bConception(s, { direction: { text: S.directionText2 }, focus: S.focusB }));
  assert.equal(moved.protagonist, S.protagonist);
  assert.equal(moved.protagonistBasis, 'author');
  assert.deepEqual(moved.fixed, s.fixed);

  // (e) 同名 + delegated：成功但保留 author 依据，不降格
  const same = ok(applyFull04bConception(moved, { protagonist: { name: S.protagonist, basis: 'delegated' } }));
  assert.equal(same.protagonist, S.protagonist);
  assert.equal(same.protagonistBasis, 'author');

  // (f) 作者明确改定：authorChanged===true 且 basis==='author'
  const changed = ok(applyFull04bConception(same, {
    protagonist: { name: S.otherName, basis: 'author' },
    authorChanged: true,
  }));
  assert.equal(changed.protagonist, S.otherName);
  assert.equal(changed.protagonistBasis, 'author');

  // (g) 作者已定后，主笔不能清空；作者明确改定时才可清空
  fail(applyFull04bConception(changed, { protagonist: null }), 'conflict');
  const cleared = ok(applyFull04bConception(changed, { protagonist: null, authorChanged: true }));
  assert.equal(cleared.protagonist, null);
  assert.equal(cleared.protagonistBasis, null);

  // (h) 清空后主笔重新受托起名 → delegated
  const re = ok(applyFull04bConception(cleared, { protagonist: { name: S.thirdName, basis: 'delegated' } }));
  assert.equal(re.protagonist, S.thirdName);
  assert.equal(re.protagonistBasis, 'delegated');

  // (i) 只给 authorChanged 不碰 protagonist：不会改人，也不会清空
  const flagOnly = ok(applyFull04bConception(changed, { authorChanged: true }));
  assert.equal(flagOnly.protagonist, S.otherName);
  assert.equal(flagOnly.protagonistBasis, 'author');
});

test('A1-06 委托起名可再改；作者确认同名后升为 author 并受保护', () => {
  const s0 = ok(applyFull04bConception(null, { premise: S.premise }));
  const s1 = ok(applyFull04bConception(s0, { protagonist: { name: S.thirdName, basis: 'delegated' } }));
  assert.equal(s1.protagonist, S.thirdName);
  assert.equal(s1.protagonistBasis, 'delegated');

  // 委托期间主笔可再改名字，依据仍是 delegated
  const s2 = ok(applyFull04bConception(s1, { protagonist: { name: S.protagonist, basis: 'delegated' } }));
  assert.equal(s2.protagonist, S.protagonist);
  assert.equal(s2.protagonistBasis, 'delegated');

  // 作者确认这个名字：升为 author
  const s3 = ok(applyFull04bConception(s2, { protagonist: { name: S.protagonist, basis: 'author' } }));
  assert.equal(s3.protagonist, S.protagonist);
  assert.equal(s3.protagonistBasis, 'author');

  // 升级后主笔不能再用 delegated 换掉
  fail(applyFull04bConception(s3, { protagonist: { name: S.thirdName, basis: 'delegated' } }), 'conflict');

  // 作者本人可改定
  const s4 = ok(applyFull04bConception(s3, {
    protagonist: { name: S.thirdName, basis: 'author' },
    authorChanged: true,
  }));
  assert.equal(s4.protagonist, S.thirdName);
  assert.equal(s4.protagonistBasis, 'author');

  // 委托阶段同名 delegated 重述不改变依据
  const s5 = ok(applyFull04bConception(s1, { protagonist: { name: S.thirdName, basis: 'delegated' } }));
  assert.equal(s5.protagonist, S.thirdName);
  assert.equal(s5.protagonistBasis, 'delegated');

  // 委托阶段，作者可直接另定一个名字（此前不是 author-fixed，无需 authorChanged）
  const s6 = ok(applyFull04bConception(s1, { protagonist: { name: S.otherName, basis: 'author' } }));
  assert.equal(s6.protagonist, S.otherName);
  assert.equal(s6.protagonistBasis, 'author');
  fail(applyFull04bConception(s6, { protagonist: { name: S.thirdName, basis: 'delegated' } }), 'conflict');
});

test('A1-07 保留未定不被抢答：tentative 与 direction 三处不得包含/覆盖 reserved；reserved 不改写为已定', () => {
  const s = authoredState();

  // 同句（标点不同也不算）、整句包含、只截取保留项的一段（≥4 码点）→ conflict
  fail(applyFull04bConception(s, { tentative: ['知微最后会不会离开窑上。'] }), 'conflict');
  fail(applyFull04bConception(s, { tentative: ['我想写知微最后会不会离开窑上这场摊牌'] }), 'conflict');
  fail(applyFull04bConception(s, { tentative: ['最后会不会离开窑上'] }), 'conflict');

  // direction 的 text / whyNow / uncertain 都查
  fail(applyFull04bConception(s, { direction: { text: '顺着知微最后会不会离开窑上往下写' } }), 'conflict');
  fail(
    applyFull04bConception(s, { direction: { text: '先写开窑', whyNow: '知微最后会不会离开窑上还没定' } }),
    'conflict',
  );
  fail(
    applyFull04bConception(s, { direction: { text: '先写开窑', uncertain: '知微最后会不会离开窑上' } }),
    'conflict',
  );

  // 反向：已有暂想/方向，后补的 reserved 撞上也要拒
  fail(applyFull04bConception(s, { reserved: [S.tentativeA] }), 'conflict');
  fail(applyFull04bConception(s, { reserved: [S.directionText] }), 'conflict');

  // 不擦边的暂想/方向可以成功，reserved 原样留在 reserved，未变成 fixed / unrevealed
  const next = ok(applyFull04bConception(s, {
    direction: { text: '先写开窑前夜她替人验货', uncertain: '她为什么不肯报自己的名字' },
    tentative: ['想先写她替宋掌柜验货'],
  }));
  assert.deepEqual(next.reserved, [S.reservedA]);
  assert.deepEqual(next.fixed, s.fixed);
  assert.equal(next.unrevealed.includes(S.reservedA), false);
  assert.equal(next.tentative.includes(S.reservedA), false);
  assert.equal(next.direction.text, '先写开窑前夜她替人验货');

  // 失败不改上一版
  assert.deepEqual(s.reserved, [S.reservedA]);
  assert.deepEqual(s.tentative, [S.tentativeA, S.tentativeB]);
  assert.deepEqual(s.direction, {
    text: S.directionText,
    whyNow: S.directionWhy,
    uncertain: S.directionUncertain,
    origin: 'writer',
  });

  // 对照：作者撤回保留（reserved:[]）之后，同一句话才可作为主笔暂想
  const lifted = ok(applyFull04bConception(s, { reserved: [] }));
  const free = ok(applyFull04bConception(lifted, { tentative: ['知微最后会不会离开窑上'] }));
  assert.deepEqual(free.reserved, []);
  assert.deepEqual(free.tentative, ['知微最后会不会离开窑上']);
});

test('A1-13 作者原话 premise 可以复述保留句：reserved 只约束暂想与方向，不罚 premise', () => {
  const quoted = ok(applyFull04bConception(null, {
    intent: 'discuss',
    premise: '先写陶坊。她最后会不会离开窑上先别定。',
    reserved: [S.reservedA],
    fixed: [S.fixedA],
  }));
  assert.equal(quoted.premise, '先写陶坊。她最后会不会离开窑上先别定。');
  assert.deepEqual(quoted.reserved, [S.reservedA]);
  assert.deepEqual(quoted.fixed, [S.fixedA]);
  // 但同一句一旦放进 tentative / direction，就成了抢答 → conflict
  fail(applyFull04bConception(quoted, { tentative: [S.reservedA] }), 'conflict');
  fail(applyFull04bConception(quoted, { direction: { text: S.reservedA } }), 'conflict');
});

test('A1-08 同一段内容分放 fixed / reserved / unrevealed：各自单独成功，跨类同置即 conflict', () => {
  const T = '知微最后没有离开窑上。';
  const base = ok(applyFull04bConception(null, { intent: 'discuss', premise: S.premise }));

  // 同一段话，分别由三次独立调用放进三类：都成功，各归其类
  const asFixed = ok(applyFull04bConception(base, { fixed: [T] }));
  assert.deepEqual(asFixed.fixed, [T]);
  assert.deepEqual(asFixed.reserved, []);
  assert.deepEqual(asFixed.unrevealed, []);

  const asReserved = ok(applyFull04bConception(base, { reserved: [T] }));
  assert.deepEqual(asReserved.reserved, [T]);
  assert.deepEqual(asReserved.fixed, []);
  assert.deepEqual(asReserved.unrevealed, []);

  const asUnrevealed = ok(applyFull04bConception(base, { unrevealed: [T] }));
  assert.deepEqual(asUnrevealed.unrevealed, [T]);
  assert.deepEqual(asUnrevealed.fixed, []);
  assert.deepEqual(asUnrevealed.delegated, []);
  assert.deepEqual(asUnrevealed.tentative, []);
  // unrevealed 仍是作者已定但不是已揭：不碰它时保持原样
  const movedFocus = ok(applyFull04bConception(asUnrevealed, { focus: S.focusA }));
  assert.deepEqual(movedFocus.unrevealed, [T]);
  assert.equal(movedFocus.focus, S.focusA);

  // 跨类同置（即使空白/标点不同，归一后相同）→ conflict
  fail(applyFull04bConception(base, { fixed: [' 知微最后没有离开窑上 '], reserved: [T] }), 'conflict');
  fail(applyFull04bConception(base, { fixed: [T], unrevealed: ['知微最后没有离开窑上！'] }), 'conflict');
  fail(applyFull04bConception(base, { delegated: ['知微，最后没有离开窑上。'], unrevealed: [T] }), 'conflict');
  fail(applyFull04bConception(base, { fixed: [T], tentative: [T] }), 'conflict');
  fail(applyFull04bConception(base, { unrevealed: [T], delegated: [T] }), 'conflict');

  // 先放 fixed，后续调用再把同一段话放 reserved → conflict（上一版仍在）
  const fixedState = ok(applyFull04bConception(base, { fixed: [T] }));
  fail(applyFull04bConception(fixedState, { reserved: [T] }), 'conflict');

  // 作为 reserved 时，暂想/方向不能抢答（同句或包含都拒）
  fail(applyFull04bConception(asReserved, { tentative: ['知微最后没有离开窑上'] }), 'conflict');
  fail(applyFull04bConception(asReserved, { direction: { text: '就写知微最后没有离开窑上' } }), 'conflict');

  // 作为 unrevealed 时仍属作者已定：不能再同时委托给主笔
  fail(applyFull04bConception(asUnrevealed, { delegated: [T] }), 'conflict');

  // 三者互不相同：unrevealed 不等于 fixed，reserved 不等于 delegated
  assert.equal(JSON.stringify(asFixed), JSON.stringify(ok(applyFull04bConception(base, { fixed: [T] }))));
  assert.notEqual(JSON.stringify(asFixed), JSON.stringify(asReserved));
  assert.notEqual(JSON.stringify(asReserved), JSON.stringify(asUnrevealed));
});

test('A1-09 未提供类别沿用旧值；分类数组整表替换；{} 也成功并只加修订号', () => {
  const s = authoredState();

  const same = ok(applyFull04bConception(s, {}));
  assert.equal(same.revision, s.revision + 1);
  assert.deepEqual({ ...same, revision: s.revision }, s);

  // 只改 premise：其余原样沿用
  const s2 = ok(applyFull04bConception(s, { premise: S.premise2 }));
  assert.equal(s2.premise, S.premise2);
  assert.deepEqual(s2.fixed, s.fixed);
  assert.deepEqual(s2.delegated, s.delegated);
  assert.deepEqual(s2.reserved, s.reserved);
  assert.deepEqual(s2.unrevealed, s.unrevealed);
  assert.deepEqual(s2.tentative, s.tentative);
  assert.deepEqual(s2.direction, s.direction);
  assert.equal(s2.focus, s.focus);
  assert.equal(s2.protagonist, s.protagonist);
  assert.equal(s2.protagonistBasis, s.protagonistBasis);

  // 数组是整表替换（不是追加）
  const s3 = ok(applyFull04bConception(s, { fixed: [S.fixedB] }));
  assert.deepEqual(s3.fixed, [S.fixedB]);
  assert.deepEqual(s3.delegated, s.delegated);

  // 未提供 direction/focus/protagonist 沿用；显式 null 才清空
  const s4 = ok(applyFull04bConception(s, { focus: null, direction: null }));
  assert.equal(s4.focus, null);
  assert.equal(s4.direction, null);
  assert.equal(s4.protagonist, S.protagonist);
  assert.equal(s4.protagonistBasis, 'author');
  assert.deepEqual(s4.fixed, s.fixed);
  assert.deepEqual(s4.tentative, s.tentative);

  // premise 显式 null 清空
  const s5 = ok(applyFull04bConception(s4, { premise: null }));
  assert.equal(s5.premise, null);
  assert.equal(s5.protagonist, S.protagonist);
});

test('A1-10 只写正文 / 换切入处不要求本场名单：prose 无主角可存，缺主角由 missing 提醒', () => {
  // discuss 无主角 → 不缺什么，可以继续聊
  const d = ok(applyFull04bConception(null, { intent: 'discuss', premise: S.premise }));
  assert.deepEqual(full04bConceptionMissing(d), []);

  // 只写正文：对话中可以先没有主角；不要求 people，apply 本身成功
  const p = ok(applyFull04bConception(d, { intent: 'prose' }));
  assert.equal(p.intent, 'prose');
  assert.equal(p.protagonist, null);
  assert.deepEqual(full04bConceptionMissing(p), ['protagonist']);

  // 只写正文 / 只取景，连 protagonist 都可以先缺着（missing 是提醒，不是失败）
  const bareScene = ok(applyFull04bConception(d, { intent: 'scene' }));
  assert.equal(bareScene.intent, 'scene');
  assert.deepEqual(full04bConceptionMissing(bareScene), ['protagonist']);

  // focus 可改切入处而不动已定
  const a = authoredState();
  const moved = ok(applyFull04bConception(a, { focus: S.focusB }));
  assert.equal(moved.focus, S.focusB);
  assert.deepEqual(moved.fixed, a.fixed);
  assert.deepEqual(moved.reserved, a.reserved);
  assert.deepEqual(moved.unrevealed, a.unrevealed);
  assert.equal(moved.protagonist, a.protagonist);
  assert.equal(moved.protagonistBasis, 'author');

  // 补上主角后 missing 为空；scene 同样只要主角即可（不要求本场 people）
  const named = ok(applyFull04bConception(p, {
    protagonist: { name: S.protagonist, basis: 'author' },
    focus: S.focusB,
  }));
  assert.deepEqual(full04bConceptionMissing(named), []);
  const scene = ok(applyFull04bConception(named, { intent: 'scene' }));
  assert.equal(scene.intent, 'scene');
  assert.deepEqual(full04bConceptionMissing(scene), []);

  // 尚未构思（null/undefined）按默认 discuss 处理：不拦着人开口
  assert.deepEqual(full04bConceptionMissing(null), []);
  assert.deepEqual(full04bConceptionMissing(undefined), []);
});

test('A1-11 纯函数：不改入参、返回新对象与新数组；深冻结的上一版仍可读', () => {
  const s = authoredState();
  const before = structuredClone(s);
  const next = ok(applyFull04bConception(s, { focus: S.focusB }));
  assert.deepEqual(s, before);
  assert.notEqual(next, s);
  assert.notEqual(next.fixed, s.fixed);
  assert.notEqual(next.delegated, s.delegated);
  assert.notEqual(next.reserved, s.reserved);
  assert.notEqual(next.unrevealed, s.unrevealed);
  assert.notEqual(next.tentative, s.tentative);
  assert.notEqual(next.direction, s.direction);
  assert.equal(next.revision, s.revision + 1);

  // 改返回对象不影响上一版
  next.fixed.push('新加的一句');
  assert.equal(s.fixed.includes('新加的一句'), false);

  // 深冻结的上一版照常可读
  const frozen = deepFreeze(structuredClone(s));
  const after = ok(applyFull04bConception(frozen, { focus: S.focusB }));
  assert.equal(after.focus, S.focusB);
  assert.equal(frozen.focus, s.focus);
  assert.equal(after.protagonistBasis, 'author');

  // 失败的调用同样不改入参
  const snapshot = structuredClone(s);
  fail(applyFull04bConception(s, { protagonist: { name: S.otherName, basis: 'delegated' } }), 'conflict');
  assert.deepEqual(s, snapshot);
  assert.deepEqual(s, before);
});

test('A1-12 无资料起步：仅凭口述也能讨论；状态只含契约字段，不依赖路径或资料', () => {
  const state = ok(applyFull04bConception(null, { intent: 'discuss', premise: S.premise }));
  assert.deepEqual(Object.keys(state).sort(), [...STATE_KEYS]);
  const json = JSON.stringify(state);
  assert.equal(json.includes('\\'), false);
  assert.equal(json.includes('projectDir'), false);
  assert.equal(json.includes('sourcePath'), false);

  // 只有一句 premise 也能继续推进：暂想、方向都是可改可撤的
  const more = ok(applyFull04bConception(state, {
    tentative: [S.tentativeA],
    direction: { text: S.directionText },
  }));
  assert.equal(more.premise, S.premise);
  assert.deepEqual(more.fixed, []);
  assert.deepEqual(more.delegated, []);
  assert.deepEqual(more.tentative, [S.tentativeA]);
  assert.deepEqual(full04bConceptionMissing(more), []);
});
