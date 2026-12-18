/**
 * 并行 13｜R 关系方向：traceReturnRelation 的独立行为测试。
 *
 * 只从 ../dist/domain/return-relation.js 调真实实现；索引一律先 JSON round-trip，
 * 再由 ../dist/domain/project.js 的 parseProjectIndex 真实解析。章节、人物、原因、
 * 引文与事件号都是本文件自造的合成材料，不读取任务附件、真实作品、会话、日志、
 * 源码文本或别组文件，也不伪造函数回包。
 *
 * 覆盖：基本成功与精确键；相反方向另一条链；同一对人不同面向；对方后来获知；
 * 截止先排除（含修订/身份/链校验后置）；同章多次更新；乱序登记按链排序；错支、
 * 缺 branchId、不同支线独立；依据章缺失/错支/修订不符；缺前驱、跨号与跨支借前驱、
 * 分叉、多起点、自环、孤环、未连通、重复 recordId、跨章倒退、身份变更；32 成功与
 * 33 limit；只认 holder 为本人；recordId 不替代业务号；输入与索引形状非法、访问器
 * 不调用、显式 undefined、数组洞附键、符号/隐藏键、冻结与空原型；标识、章序、
 * 控制字符、U+2028/2029、孤立代理项与 200/201 单元边界；不改输入与结果独立；
 * 不读无关字段、不泄露；模块仅运行时导出 traceReturnRelation。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as relationModule from '../dist/domain/return-relation.js';
import { traceReturnRelation } from '../dist/domain/return-relation.js';
import { parseProjectIndex } from '../dist/domain/project.js';

const BRANCHES = [
  { id: 'main', title: '主线', dir: 'main' },
  { id: 'side', title: '副线', dir: 'side' },
];

/** 合成修订号：sha256: 加 64 位小写十六进制；每个章序一个确定值。 */
const revision = order => `sha256:${String(order).padStart(64, '0')}`;

function chapter(id, order, branchId = 'main') {
  return {
    id,
    branchId,
    order,
    title: `合成章-${id}`,
    file: `${branchId}/${id}.md`,
    revisionId: revision(order),
    origin: 'existing',
    adoptedAt: '2026-01-01T00:00:00.000Z',
  };
}

function defaultChapters() {
  return [
    chapter('m1', 1),
    chapter('m2', 2),
    chapter('m3', 3),
    chapter('m4', 4),
    chapter('m5', 5),
    chapter('s1', 1, 'side'),
    chapter('s2', 2, 'side'),
    chapter('s3', 3, 'side'),
    chapter('s4', 4, 'side'),
  ];
}

/** 造一个 chapterId 对应的合成依据；chapterId 的合法修订按章序给。 */
function basisOn(chapterId, order, quote = '合成依据') {
  return { chapterId, revisionId: revision(order), quote };
}

/** 一条可直接交给 parseProjectIndex 的关系记录；字段都可按需覆盖。 */
function relationship(overrides = {}) {
  return {
    branchId: 'main',
    recordId: 'r0',
    kind: 'relationship',
    relationshipId: 'R-1',
    holder: '甲',
    target: '乙',
    aspect: 'trust',
    change: '合成变化',
    cause: '合成原因',
    knownByTarget: 'unknown',
    basis: basisOn('m2', 2),
    ...overrides,
  };
}

/** 原始索引先 JSON round-trip，再经真实 parseProjectIndex 解析；失败立即报出，不静默。 */
function buildIndex(records, options = {}) {
  const raw = {
    version: 4,
    projectId: 'P13R',
    title: '并行13 R 线合成作品',
    branches: options.branches ?? BRANCHES,
    chapters: options.chapters ?? defaultChapters(),
    storyRecords: [],
    knowledgeRecords: [],
    relationshipRecords: records,
    storyState: [],
  };
  const roundTripped = JSON.parse(JSON.stringify(raw));
  const parsed = parseProjectIndex(roundTripped);
  assert.equal(parsed.ok, true, `夹具索引必须通过真实 parseProjectIndex：${parsed.ok ? '' : parsed.errors.join('；')}`);
  return parsed.index;
}

/** 五字段请求；默认请求主线 R-1、截止 4、本人为甲。 */
function request(index, overrides = {}) {
  return {
    index,
    branchId: 'main',
    throughOrder: 4,
    actor: '甲',
    relationshipId: 'R-1',
    ...overrides,
  };
}

function expectFailure(result, code, label = '') {
  assert.deepEqual(Object.keys(result).sort(), ['code', 'ok'], `${label}：失败结果只能有 code/ok`);
  assert.deepEqual(result, { ok: false, code }, `${label}：失败码应为 ${code}`);
}

function expectSuccess(result, chain, aspect, knownByTarget, label = '') {
  assert.deepEqual(Object.keys(result).sort(), ['aspect', 'chain', 'knownByTarget', 'ok'], `${label}：成功结果键必须精确`);
  assert.equal(result.ok, true, `${label}：ok 应为 true`);
  assert.equal(Array.isArray(result.chain), true, `${label}：chain 应为数组`);
  assert.deepEqual([...result.chain], chain, `${label}：chain 应为起点到末项的原表下标`);
  assert.equal(result.aspect, aspect, `${label}：aspect 应取起点`);
  assert.equal(result.knownByTarget, knownByTarget, `${label}：knownByTarget 应取末项`);
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const key of Reflect.ownKeys(value)) deepFreeze(value[key]);
  return value;
}

/** 把指定字段改成会抛错的可枚举访问器：若实现误读，调用会落到 invalid 而暴露。 */
function guardFields(target, keys, tag) {
  for (const key of keys) {
    Object.defineProperty(target, key, {
      enumerable: true,
      configurable: true,
      get() { throw new Error(`不应读取 ${tag}.${key}`); },
    });
  }
  return target;
}

/* ------------------------------------------------------------------ */
/* 正例：基本形状、方向、面向与获知                                     */
/* ------------------------------------------------------------------ */

test('基本正例：真实解析索引中的单条关系，chain 为原表 0 起下标且成功键精确', () => {
  const index = buildIndex([
    relationship({
      recordId: 'r0',
      relationshipId: 'R-13',
      holder: '甲',
      target: '乙',
      aspect: 'affection',
      change: '甲对乙生出亲近',
      cause: '合成原因',
      knownByTarget: 'unknown',
      basis: basisOn('m2', 2, 'RE'),
    }),
  ]);

  const at3 = traceReturnRelation(request(index, { relationshipId: 'R-13', throughOrder: 3 }));
  expectSuccess(at3, [0], 'affection', 'unknown', '截止 3');
  assert.deepEqual(Object.keys(at3).sort(), ['aspect', 'chain', 'knownByTarget', 'ok']);
  assert.equal(JSON.stringify(at3), '{"ok":true,"chain":[0],"aspect":"affection","knownByTarget":"unknown"}');

  const at4 = traceReturnRelation(request(index, { relationshipId: 'R-13', throughOrder: 4 }));
  expectSuccess(at4, [0], 'affection', 'unknown', '截止 4');
});

test('相反方向是另一条 relationshipId 的链：请求谁只取谁，target 不是反方向 holder', () => {
  const index = buildIndex([
    relationship({ recordId: 'f0', relationshipId: 'R-甲乙', holder: '甲', target: '乙', aspect: 'trust', knownByTarget: 'no', basis: basisOn('m2', 2) }),
    relationship({ recordId: 'b0', relationshipId: 'R-乙甲', holder: '乙', target: '甲', aspect: 'resentment', change: '乙开始怨甲', knownByTarget: 'no', basis: basisOn('m3', 3) }),
    relationship({ recordId: 'f1', relationshipId: 'R-甲乙', holder: '甲', target: '乙', aspect: 'trust', knownByTarget: 'yes', targetKnown: '乙得知了一部分', previousRecordId: 'f0', basis: basisOn('m4', 4) }),
    relationship({ recordId: 'b1', relationshipId: 'R-乙甲', holder: '乙', target: '甲', aspect: 'resentment', knownByTarget: 'unknown', previousRecordId: 'b0', basis: basisOn('m4', 4) }),
  ]);

  expectSuccess(
    traceReturnRelation(request(index, { actor: '甲', relationshipId: 'R-甲乙' })),
    [0, 2], 'trust', 'yes', '甲→乙链不拼入反向行',
  );
  expectSuccess(
    traceReturnRelation(request(index, { actor: '乙', relationshipId: 'R-乙甲' })),
    [1, 3], 'resentment', 'unknown', '乙→甲自己的链',
  );
  // 请求反向关系的号，但 actor 是甲（只是 target）→ 不是本人。
  expectFailure(
    traceReturnRelation(request(index, { actor: '甲', relationshipId: 'R-乙甲' })),
    'scope', '反向链的 target 不是本人',
  );
});

test('同一对人不同面向各是一条链：aspect 取各自起点，不跨号拼接', () => {
  const index = buildIndex([
    relationship({ recordId: 'a0', relationshipId: 'R-trust', holder: '甲', target: '乙', aspect: 'trust', knownByTarget: 'unknown', basis: basisOn('m2', 2) }),
    relationship({ recordId: 'a1', relationshipId: 'R-trust', holder: '甲', target: '乙', aspect: 'trust', knownByTarget: 'no', previousRecordId: 'a0', basis: basisOn('m3', 3) }),
    relationship({ recordId: 'b0', relationshipId: 'R-affection', holder: '甲', target: '乙', aspect: 'affection', knownByTarget: 'no', basis: basisOn('m2', 2) }),
    relationship({ recordId: 'b1', relationshipId: 'R-affection', holder: '甲', target: '乙', aspect: 'affection', knownByTarget: 'yes', targetKnown: '乙后来知道', previousRecordId: 'b0', basis: basisOn('m4', 4) }),
  ]);

  expectSuccess(
    traceReturnRelation(request(index, { relationshipId: 'R-trust' })),
    [0, 1], 'trust', 'no', 'trust 链',
  );
  expectSuccess(
    traceReturnRelation(request(index, { relationshipId: 'R-affection' })),
    [2, 3], 'affection', 'yes', 'affection 链',
  );
});

test('对方后来获知：aspect 仍取起点，knownByTarget 取链末项；截止后获知不计', () => {
  const index = buildIndex([
    relationship({ recordId: 'r0', relationshipId: 'R-1', holder: '甲', target: '乙', aspect: 'affection', change: '起初只是亲近', cause: '起初原因', knownByTarget: 'no', basis: basisOn('m2', 2) }),
    relationship({ recordId: 'r1', relationshipId: 'R-1', holder: '甲', target: '乙', aspect: 'affection', change: '起初只是亲近', cause: '起初原因', knownByTarget: 'yes', targetKnown: '乙知道甲亲近自己', previousRecordId: 'r0', basis: basisOn('m4', 4) }),
  ]);

  expectSuccess(
    traceReturnRelation(request(index, { throughOrder: 4 })),
    [0, 1], 'affection', 'yes', '截止 4 含获知',
  );
  expectSuccess(
    traceReturnRelation(request(index, { throughOrder: 3 })),
    [0], 'affection', 'no', '截止 3 只见起点',
  );
  expectSuccess(
    traceReturnRelation(request(index, { throughOrder: 2 })),
    [0], 'affection', 'no', '截止 2 等于起点章',
  );
});

test('同章多次更新与乱序登记：按 previous 链排序，不按数组先后或行号判故事先后', () => {
  // 四条全在同章 m2；数组顺序为 r1、r0、r3、r2，链顺序为 r0→r1→r2→r3。
  const index = buildIndex([
    relationship({ recordId: 'r1', relationshipId: 'R-1', aspect: 'affection', knownByTarget: 'unknown', previousRecordId: 'r0', basis: basisOn('m2', 2) }),
    relationship({ recordId: 'r0', relationshipId: 'R-1', aspect: 'affection', knownByTarget: 'no', basis: basisOn('m2', 2) }),
    relationship({ recordId: 'r3', relationshipId: 'R-1', aspect: 'affection', knownByTarget: 'yes', targetKnown: '末项获知', previousRecordId: 'r2', basis: basisOn('m2', 2) }),
    relationship({ recordId: 'r2', relationshipId: 'R-1', aspect: 'affection', knownByTarget: 'unknown', previousRecordId: 'r1', basis: basisOn('m2', 2) }),
  ]);
  expectSuccess(
    traceReturnRelation(request(index, { throughOrder: 2 })),
    [1, 0, 3, 2], 'affection', 'yes', '同章四次',
  );
});

test('乱序登记跨章：链按 previous 串接且章序非递减，返回链上各项的原表下标', () => {
  // 数组顺序 r3(H4)、r1(H2)、r2(H3)、r0(H2)；链 r0→r1→r2→r3，章序 2,2,3,4。
  const index = buildIndex([
    relationship({ recordId: 'r3', relationshipId: 'R-1', knownByTarget: 'yes', targetKnown: '末项获知', previousRecordId: 'r2', basis: basisOn('m4', 4) }),
    relationship({ recordId: 'r1', relationshipId: 'R-1', knownByTarget: 'no', previousRecordId: 'r0', basis: basisOn('m2', 2) }),
    relationship({ recordId: 'r2', relationshipId: 'R-1', knownByTarget: 'unknown', previousRecordId: 'r1', basis: basisOn('m3', 3) }),
    relationship({ recordId: 'r0', relationshipId: 'R-1', knownByTarget: 'no', basis: basisOn('m2', 2) }),
  ]);
  expectSuccess(
    traceReturnRelation(request(index, { throughOrder: 4 })),
    [3, 1, 2, 0], 'trust', 'yes', '乱序链',
  );
});

/* ------------------------------------------------------------------ */
/* 截止、支线与依据                                                     */
/* ------------------------------------------------------------------ */

test('先排除可定位的截止后事件：其后修订不符、身份变更、previous 悬空都不参与截止内链', () => {
  const index = buildIndex([
    relationship({ recordId: 'r0', relationshipId: 'R-1', holder: '甲', target: '乙', aspect: 'trust', knownByTarget: 'no', basis: basisOn('m2', 2) }),
    // H4 在截止 3 之后：修订故意不符、holder 也变了。
    relationship({ recordId: 'r1', relationshipId: 'R-1', holder: '丙', target: '丁', aspect: 'fear', knownByTarget: 'yes', targetKnown: '别处获知', previousRecordId: 'r0', basis: { chapterId: 'm4', revisionId: revision(99), quote: '晚章依据' } }),
    // H5 在截止 3 与 4 之后：previous 悬空、身份任意。
    relationship({ recordId: 'r2', relationshipId: 'R-1', holder: '戊', target: '己', aspect: 'respect', knownByTarget: 'unknown', previousRecordId: 'ghost', basis: basisOn('m5', 5) }),
  ]);

  expectSuccess(
    traceReturnRelation(request(index, { throughOrder: 3 })),
    [0], 'trust', 'no', '截止后全部先排除',
  );
  // 到 4 时 H4 进入范围，修订不符立即 stale（不会因为更后面的 H5 而改变）。
  expectFailure(
    traceReturnRelation(request(index, { throughOrder: 4 })),
    'stale', '截止 4 纳入修订不符的 H4',
  );
});

test('截止后的事件不能充当前驱：范围内只剩后续行时没有起点，stale', () => {
  const index = buildIndex([
    relationship({ recordId: 'r0', relationshipId: 'R-1', knownByTarget: 'no', basis: basisOn('m4', 4) }),
    relationship({ recordId: 'r1', relationshipId: 'R-1', knownByTarget: 'unknown', previousRecordId: 'r0', basis: basisOn('m2', 2) }),
  ]);
  // 截止 3：H4 的起点被排除，只剩 H2 的 r1，其 previous 不在范围内。
  expectFailure(
    traceReturnRelation(request(index, { throughOrder: 3 })),
    'stale', '截止后起点不可借',
  );
});

test('错支、缺 branchId 与不同支线独立：只取精确支线，别支同号互不拼接', () => {
  const oldRow = relationship({ recordId: 'n0', relationshipId: 'R-1', holder: '甲', target: '乙', aspect: 'respect', knownByTarget: 'no', basis: basisOn('m2', 2) });
  delete oldRow.branchId;
  const index = buildIndex([
    relationship({ recordId: 'r0', relationshipId: 'R-1', holder: '甲', target: '乙', aspect: 'trust', knownByTarget: 'unknown', basis: basisOn('m2', 2) }),
    relationship({ branchId: 'side', recordId: 's0', relationshipId: 'R-1', holder: '甲', target: '乙', aspect: 'fear', knownByTarget: 'no', basis: basisOn('s2', 2) }),
    relationship({ branchId: 'side', recordId: 's1', relationshipId: 'R-1', holder: '甲', target: '乙', aspect: 'fear', knownByTarget: 'yes', targetKnown: '别支获知', previousRecordId: 's0', basis: basisOn('s3', 3) }),
    relationship({ recordId: 'r1', relationshipId: 'R-1', holder: '甲', target: '乙', aspect: 'trust', knownByTarget: 'unknown', previousRecordId: 'r0', basis: basisOn('m3', 3) }),
    oldRow,
  ]);

  // 主线只取 r0、r1；别支 s0/s1 与缺 branchId 的 n0 都不参与。
  expectSuccess(
    traceReturnRelation(request(index, { branchId: 'main', throughOrder: 3 })),
    [0, 3], 'trust', 'unknown', '主线链',
  );
  expectSuccess(
    traceReturnRelation(request(index, { branchId: 'side', throughOrder: 3 })),
    [1, 2], 'fear', 'yes', '副线链',
  );
  // 只有缺 branchId 的旧行时，主线请求无候选行 → scope。
  const onlyOld = buildIndex([oldRow]);
  expectFailure(
    traceReturnRelation(request(onlyOld, { throughOrder: 4 })),
    'scope', '无 branchId 旧行不补',
  );
});

test('依据章缺失、属别支、修订不符都 stale；错支的晚章不能被当成截止后事件排除', () => {
  let index = buildIndex([
    relationship({ recordId: 'r0', basis: { chapterId: 'ghost', revisionId: revision(2), quote: '合成依据' } }),
  ]);
  expectFailure(traceReturnRelation(request(index, { throughOrder: 4 })), 'stale', '依据章缺失');

  index = buildIndex([
    relationship({ recordId: 'r0', basis: basisOn('s2', 2) }),
  ]);
  expectFailure(traceReturnRelation(request(index, { throughOrder: 4 })), 'stale', '依据章属别支');

  index = buildIndex([
    relationship({ recordId: 'r0', basis: { chapterId: 'm2', revisionId: revision(99), quote: '合成依据' } }),
  ]);
  expectFailure(traceReturnRelation(request(index, { throughOrder: 4 })), 'stale', '修订不符');

  // s4 章序 4 > 截止 3，但属别支：不能算“可定位到该支线截止之后”，进入范围后 stale。
  index = buildIndex([
    relationship({ recordId: 'r0', basis: basisOn('s4', 4) }),
  ]);
  expectFailure(traceReturnRelation(request(index, { throughOrder: 3 })), 'stale', '错支晚章不排除');
});

/* ------------------------------------------------------------------ */
/* 链异常                                                               */
/* ------------------------------------------------------------------ */

test('链异常：缺前驱 stale；跨业务号借前驱 stale，且别号自己的链不受影响', () => {
  let index = buildIndex([
    relationship({ recordId: 'r0', basis: basisOn('m2', 2) }),
    relationship({ recordId: 'r1', previousRecordId: 'ghost', basis: basisOn('m3', 3) }),
  ]);
  expectFailure(traceReturnRelation(request(index, { throughOrder: 4 })), 'stale', '缺前驱');

  index = buildIndex([
    relationship({ recordId: 'a0', relationshipId: 'R-A', aspect: 'trust', basis: basisOn('m2', 2) }),
    relationship({ recordId: 'b0', relationshipId: 'R-B', aspect: 'respect', basis: basisOn('m2', 2) }),
    relationship({ recordId: 'b1', relationshipId: 'R-B', aspect: 'respect', previousRecordId: 'a0', basis: basisOn('m3', 3) }),
  ]);
  expectFailure(traceReturnRelation(request(index, { relationshipId: 'R-B', throughOrder: 4 })), 'stale', '跨号借前驱');
  expectSuccess(traceReturnRelation(request(index, { relationshipId: 'R-A', throughOrder: 4 })), [0], 'trust', 'unknown', '别号 A 不受牵连');
});

test('链异常：跨支线借前驱 stale，别支线自己的链照常成立', () => {
  const index = buildIndex([
    relationship({ recordId: 'r0', relationshipId: 'R-1', aspect: 'trust', basis: basisOn('m2', 2) }),
    relationship({ recordId: 'r1', relationshipId: 'R-1', aspect: 'trust', previousRecordId: 'side0', basis: basisOn('m3', 3) }),
    relationship({ branchId: 'side', recordId: 'side0', relationshipId: 'R-1', aspect: 'fear', knownByTarget: 'no', basis: basisOn('s2', 2) }),
  ]);
  expectFailure(traceReturnRelation(request(index, { throughOrder: 3 })), 'stale', '主支跨支借前驱');
  expectSuccess(
    traceReturnRelation(request(index, { branchId: 'side', throughOrder: 3 })),
    [2], 'fear', 'no', '别支独立',
  );
});

test('链异常：同一前驱出现两个后继（分叉）stale', () => {
  const index = buildIndex([
    relationship({ recordId: 'r0', basis: basisOn('m2', 2) }),
    relationship({ recordId: 'r1', previousRecordId: 'r0', basis: basisOn('m2', 2) }),
    relationship({ recordId: 'r2', previousRecordId: 'r0', basis: basisOn('m3', 3) }),
  ]);
  expectFailure(traceReturnRelation(request(index, { throughOrder: 4 })), 'stale', '分叉');
});

test('链异常：两个无 previous 起点（多起点）stale', () => {
  const index = buildIndex([
    relationship({ recordId: 'r0', basis: basisOn('m2', 2) }),
    relationship({ recordId: 'r1', basis: basisOn('m3', 3) }),
  ]);
  expectFailure(traceReturnRelation(request(index, { throughOrder: 4 })), 'stale', '多起点');
});

test('链异常：自环、孤环、未连通都 stale', () => {
  let index = buildIndex([
    relationship({ recordId: 'r0', previousRecordId: 'r0', basis: basisOn('m2', 2) }),
  ]);
  expectFailure(traceReturnRelation(request(index, { throughOrder: 4 })), 'stale', '仅自环（无起点）');

  index = buildIndex([
    relationship({ recordId: 'r0', basis: basisOn('m2', 2) }),
    relationship({ recordId: 'r1', previousRecordId: 'r1', basis: basisOn('m3', 3) }),
  ]);
  expectFailure(traceReturnRelation(request(index, { throughOrder: 4 })), 'stale', '起点之外一条自环');

  index = buildIndex([
    relationship({ recordId: 'r0', basis: basisOn('m2', 2) }),
    relationship({ recordId: 'r1', previousRecordId: 'r2', basis: basisOn('m3', 3) }),
    relationship({ recordId: 'r2', previousRecordId: 'r1', basis: basisOn('m3', 3) }),
  ]);
  expectFailure(traceReturnRelation(request(index, { throughOrder: 4 })), 'stale', '起点之外一个两行孤环');

  index = buildIndex([
    relationship({ recordId: 'r0', previousRecordId: 'r2', basis: basisOn('m2', 2) }),
    relationship({ recordId: 'r1', previousRecordId: 'r0', basis: basisOn('m2', 2) }),
    relationship({ recordId: 'r2', previousRecordId: 'r1', basis: basisOn('m3', 3) }),
  ]);
  expectFailure(traceReturnRelation(request(index, { throughOrder: 4 })), 'stale', '纯三行环');

  index = buildIndex([
    relationship({ recordId: 'r2', previousRecordId: 'r1', basis: basisOn('m3', 3) }),
    relationship({ recordId: 'r0', basis: basisOn('m2', 2) }),
    relationship({ recordId: 'r1', previousRecordId: 'r2', basis: basisOn('m3', 3) }),
  ]);
  expectFailure(traceReturnRelation(request(index, { throughOrder: 4 })), 'stale', '乱序登记孤环');
});

test('链异常：范围内 recordId 重复 stale；范围外别号/别支的重复不连累本链', () => {
  const base = buildIndex([
    relationship({ recordId: 'r0', relationshipId: 'R-1', basis: basisOn('m2', 2) }),
    relationship({ recordId: 'r1', relationshipId: 'R-1', previousRecordId: 'r0', basis: basisOn('m3', 3) }),
  ]);
  // parseRelationshipRecords 会拒绝全表重复 recordId，因此本异常只能在已真实解析的索引上破坏该不变量。
  const duplicated = {
    ...base,
    relationshipRecords: base.relationshipRecords.map(row => ({ ...row, recordId: 'dup' })),
  };
  expectFailure(traceReturnRelation(request(duplicated, { throughOrder: 4 })), 'stale', '范围内重复 recordId');

  const mixed = buildIndex([
    relationship({ recordId: 'r0', relationshipId: 'R-1', basis: basisOn('m2', 2) }),
    relationship({ recordId: 'o0', relationshipId: 'R-OTHER', basis: basisOn('m2', 2) }),
    relationship({ branchId: 'side', recordId: 's0', relationshipId: 'R-1', basis: basisOn('s2', 2) }),
  ]);
  // 范围外的其他关系号与别支记录被改成同一个 recordId，不应影响主线的唯一链。
  const outsideDup = {
    ...mixed,
    relationshipRecords: mixed.relationshipRecords.map((row, at) => at === 1 || at === 2 ? { ...row, recordId: 'r0' } : row),
  };
  expectSuccess(
    traceReturnRelation(request(outsideDup, { throughOrder: 4 })),
    [0], 'trust', 'unknown', '范围外重复不影响',
  );
});

test('链异常：沿链章序倒退 stale，登记顺序不决定方向', () => {
  let index = buildIndex([
    relationship({ recordId: 'r1', previousRecordId: 'r0', basis: basisOn('m2', 2) }),
    relationship({ recordId: 'r0', basis: basisOn('m3', 3) }),
  ]);
  expectFailure(traceReturnRelation(request(index, { throughOrder: 3 })), 'stale', 'H3→H2 倒退');

  index = buildIndex([
    relationship({ recordId: 'r0', basis: basisOn('m3', 3) }),
    relationship({ recordId: 'r1', previousRecordId: 'r0', basis: basisOn('m2', 2) }),
  ]);
  expectFailure(traceReturnRelation(request(index, { throughOrder: 3 })), 'stale', 'H3→H2 倒退（登记顺序二）');

  // 同章与递增是允许的，即使数组乱序。
  index = buildIndex([
    relationship({ recordId: 'r3', previousRecordId: 'r2', basis: basisOn('m4', 4) }),
    relationship({ recordId: 'r1', previousRecordId: 'r0', basis: basisOn('m2', 2) }),
    relationship({ recordId: 'r2', previousRecordId: 'r1', basis: basisOn('m3', 3) }),
    relationship({ recordId: 'r0', basis: basisOn('m2', 2) }),
  ]);
  expectSuccess(traceReturnRelation(request(index, { throughOrder: 4 })), [3, 1, 2, 0], 'trust', 'unknown', '非递减链');
});

test('身份变更：链中 holder、target、aspect 任一改变都 stale；Unicode 逐字比较不规范化', () => {
  const variants = [
    ['holder', row => ({ ...row, holder: '丙' })],
    ['target', row => ({ ...row, target: '丙' })],
    ['aspect', row => ({ ...row, aspect: 'fear' })],
  ];
  for (const [label, mutate] of variants) {
    const index = buildIndex([
      relationship({ recordId: 'r0', holder: '甲', target: '乙', aspect: 'trust', basis: basisOn('m2', 2) }),
      mutate(relationship({ recordId: 'r1', holder: '甲', target: '乙', aspect: 'trust', previousRecordId: 'r0', basis: basisOn('m3', 3) })),
    ]);
    expectFailure(traceReturnRelation(request(index, { throughOrder: 4 })), 'stale', `${label} 变更`);
  }

  // 不按人先筛：同一 relationshipId 中途换人，后行仍是范围内记录，整链 stale 而不是只剩后行。
  let index = buildIndex([
    relationship({ recordId: 'r0', holder: '乙', target: '甲', aspect: 'trust', basis: basisOn('m2', 2) }),
    relationship({ recordId: 'r1', holder: '甲', target: '甲', aspect: 'trust', previousRecordId: 'r0', basis: basisOn('m3', 3) }),
  ]);
  expectFailure(traceReturnRelation(request(index, { throughOrder: 4, actor: '甲' })), 'stale', '换人不能靠预筛掩盖');

  // Unicode 逐字：é（U+00E9）与 e + combining acute 不算同一人名。
  index = buildIndex([
    relationship({ recordId: 'r0', holder: '\u00e9', target: '乙', aspect: 'trust', basis: basisOn('m2', 2) }),
    relationship({ recordId: 'r1', holder: 'e\u0301', target: '乙', aspect: 'trust', previousRecordId: 'r0', basis: basisOn('m3', 3) }),
  ]);
  expectFailure(traceReturnRelation(request(index, { throughOrder: 4, actor: '\u00e9' })), 'stale', 'Unicode 不规范化');
});

/* ------------------------------------------------------------------ */
/* 上限、本人、业务号                                                   */
/* ------------------------------------------------------------------ */

function longChain(count) {
  const rows = [];
  for (let at = 0; at < count; at += 1) {
    rows.push(relationship({
      recordId: `c${String(at)}`,
      relationshipId: 'R-long',
      knownByTarget: at === count - 1 ? 'yes' : 'unknown',
      ...(at === count - 1 ? { targetKnown: '末项获知片段' } : {}),
      basis: basisOn('m2', 2),
      ...(at === 0 ? {} : { previousRecordId: `c${String(at - 1)}` }),
    }));
  }
  return rows;
}

test('上限：范围内恰 32 行成功；33 行 limit 且不截断返回部分链', () => {
  const okIndex = buildIndex(longChain(32));
  const ok = traceReturnRelation(request(okIndex, { relationshipId: 'R-long', throughOrder: 2 }));
  expectSuccess(ok, Array.from({ length: 32 }, (_, at) => at), 'trust', 'yes', '32 行');
  assert.equal(ok.chain.length, 32);

  const overIndex = buildIndex(longChain(33));
  const over = traceReturnRelation(request(overIndex, { relationshipId: 'R-long', throughOrder: 2 }));
  expectFailure(over, 'limit', '33 行');
  assert.equal('chain' in over, false, 'limit 不得截断返回部分链');
  assert.equal('aspect' in over, false, 'limit 不返回部分内容');
  assert.equal('knownByTarget' in over, false, 'limit 不返回部分内容');
});

test('只认 holder 为本人：target 不是本人；链校验通过后才判 scope', () => {
  let index = buildIndex([
    relationship({ recordId: 'r0', holder: '乙', target: '甲', aspect: 'trust', basis: basisOn('m2', 2) }),
    relationship({ recordId: 'r1', holder: '乙', target: '甲', aspect: 'trust', previousRecordId: 'r0', basis: basisOn('m3', 3) }),
  ]);
  expectFailure(traceReturnRelation(request(index, { throughOrder: 4, actor: '甲' })), 'scope', 'actor 是 target');
  expectFailure(traceReturnRelation(request(index, { throughOrder: 4, actor: '丙' })), 'scope', 'actor 是第三人');

  // 链本身身份已变时先 stale，不因 actor 恰好是末项 holder 就认。
  index = buildIndex([
    relationship({ recordId: 'r0', holder: '乙', target: '甲', aspect: 'trust', basis: basisOn('m2', 2) }),
    relationship({ recordId: 'r1', holder: '甲', target: '甲', aspect: 'trust', previousRecordId: 'r0', basis: basisOn('m3', 3) }),
  ]);
  expectFailure(traceReturnRelation(request(index, { throughOrder: 4, actor: '甲' })), 'stale', '链坏先于本人判断');

  // 缺前驱且 actor 不符：仍拒绝（stale；不规定多错优先级，但绝不能成功）。
  index = buildIndex([
    relationship({ recordId: 'r0', holder: '乙', target: '甲', aspect: 'trust', basis: basisOn('m3', 3) }),
    relationship({ recordId: 'r1', holder: '乙', target: '甲', aspect: 'trust', previousRecordId: 'ghost', basis: basisOn('m3', 3) }),
  ]);
  expectFailure(traceReturnRelation(request(index, { throughOrder: 4, actor: '甲' })), 'stale', '链坏且非本人');
});

test('不认 recordId 替代业务号；无候选行或请求号只等于 recordId 都是 scope', () => {
  const index = buildIndex([
    relationship({ recordId: 'R-1', relationshipId: 'R-OTHER', holder: '甲', target: '乙', aspect: 'trust', basis: basisOn('m2', 2) }),
    relationship({ recordId: 'x0', relationshipId: 'R-1', holder: '甲', target: '乙', aspect: 'respect', basis: basisOn('m2', 2) }),
  ]);
  // 请求 R-1：recordId 恰为 R-1 的行(relationshipId R-OTHER)不许冒充，只取 x0 行。
  expectSuccess(
    traceReturnRelation(request(index, { relationshipId: 'R-1' })),
    [1], 'respect', 'unknown', '只按 relationshipId 选行',
  );
  expectSuccess(
    traceReturnRelation(request(index, { relationshipId: 'R-OTHER' })),
    [0], 'trust', 'unknown', '另一业务号只看自己的行',
  );
  // 把 recordId 当请求号查不到候选行 → scope。
  expectFailure(traceReturnRelation(request(index, { relationshipId: 'x0' })), 'scope', 'recordId 不是业务号');
  // 只有一条 recordId 等于请求号、relationshipId 不同的行时，请求该号 → scope。
  const onlyRecordId = buildIndex([
    relationship({ recordId: 'R-1', relationshipId: 'R-OTHER', holder: '甲', target: '乙', aspect: 'trust', basis: basisOn('m2', 2) }),
  ]);
  expectFailure(traceReturnRelation(request(onlyRecordId, { relationshipId: 'R-1' })), 'scope', '仅 recordId 相等不算命中');
});

test('scope：支线不存在、截止章不存在/只在别支、候选全在截止后或无候选行', () => {
  const index = buildIndex([relationship({ recordId: 'r0', basis: basisOn('m2', 2) })]);
  const base = request(index, { throughOrder: 4 });
  expectSuccess(traceReturnRelation(base), [0], 'trust', 'unknown', '基线');

  expectFailure(traceReturnRelation({ ...base, branchId: 'nope' }), 'scope', '支线不存在');
  expectFailure(traceReturnRelation({ ...base, throughOrder: 99 }), 'scope', '截止章序不存在');
  // 截止 1 存在（m1），但候选 r0 在 m2 截止后 → 范围内为空。
  expectFailure(traceReturnRelation({ ...base, throughOrder: 1 }), 'scope', '候选全在截止后');
  // side 支线有截止 3，但没有 side 的 R-1 行。
  expectFailure(traceReturnRelation({ ...base, branchId: 'side', throughOrder: 3 }), 'scope', '支线存在但无候选');

  // 截止章序 3 只在别支存在：主线有 1、2、4，没有 3。
  const gapIndex = buildIndex([
    relationship({ recordId: 'g0', relationshipId: 'R-1', basis: basisOn('g2', 2) }),
  ], {
    chapters: [chapter('g1', 1), chapter('g2', 2), chapter('g4', 4), chapter('s3', 3, 'side')],
  });
  expectFailure(traceReturnRelation(request(gapIndex, { throughOrder: 3 })), 'scope', '截止章序只在别支');
  expectSuccess(traceReturnRelation(request(gapIndex, { throughOrder: 2 })), [0], 'trust', 'unknown', '缺口前的截止章可用');
});

/* ------------------------------------------------------------------ */
/* 输入与索引形状                                                       */
/* ------------------------------------------------------------------ */

test('输入结构 invalid：非普通对象、缺键/多键、符号/隐藏键、访问器不调用、显式 undefined、数组洞与附键', () => {
  const index = buildIndex([relationship({ recordId: 'r0', basis: basisOn('m2', 2) })]);
  const base = request(index, { throughOrder: 4 });
  expectSuccess(traceReturnRelation(base), [0], 'trust', 'unknown', '基线');
  const bad = (value, label) => expectFailure(traceReturnRelation(value), 'invalid', label);

  bad(null, 'null');
  bad(undefined, 'undefined');
  bad('request', '字符串');
  bad(4, '数字');
  bad(true, '布尔');
  bad(Symbol('request'), '符号');
  bad(() => {}, '函数');
  bad(new Date(), '日期');
  bad(new Map(), 'Map');
  bad([], '空数组');
  bad(Object.assign([], base), '数组附键');
  const sparseInput = [];
  sparseInput.length = 5;
  bad(sparseInput, '数组洞');
  bad(Object.assign(Object.create(Array.prototype), base), '数组原型对象');
  class RequestLike {
    constructor() { Object.assign(this, base); }
  }
  bad(new RequestLike(), '类实例');
  bad(Object.create(base), '继承自请求对象');

  for (const key of ['index', 'branchId', 'throughOrder', 'actor', 'relationshipId']) {
    const missing = { ...base };
    delete missing[key];
    bad(missing, `缺键 ${key}`);
  }
  bad({ ...base, extra: 1 }, '额外可枚举键');
  bad({ ...base, [Symbol('extra')]: 1 }, 'symbol 键');
  const hidden = { ...base };
  Object.defineProperty(hidden, 'hidden', { value: 1, enumerable: false, configurable: true });
  bad(hidden, '隐藏键');
  const nonEnumerableActor = { ...base };
  Object.defineProperty(nonEnumerableActor, 'actor', { value: '甲', enumerable: false, configurable: true });
  bad(nonEnumerableActor, '非枚举 actor');

  let getterCalls = 0;
  for (const key of ['index', 'branchId', 'throughOrder', 'actor', 'relationshipId']) {
    const accessor = { ...base };
    Object.defineProperty(accessor, key, {
      enumerable: true,
      configurable: true,
      get() { getterCalls += 1; return base[key]; },
    });
    bad(accessor, `访问器 ${key}`);
  }
  assert.equal(getterCalls, 0, '请求对象上的访问器一次都不能被调用');

  for (const key of ['index', 'branchId', 'throughOrder', 'actor', 'relationshipId']) {
    bad({ ...base, [key]: undefined }, `显式 undefined ${key}`);
  }

  // 恶意代理抛错：不向外抛，归为 invalid。
  bad(new Proxy({}, { ownKeys() { throw new Error('宿主陷阱抛错'); } }), '代理 ownKeys 抛错');
});

test('index 形状 invalid：不是对象、三张表缺失/带洞/附键/非数组、支线与章节字段不合规', () => {
  const index = buildIndex([relationship({ recordId: 'r0', basis: basisOn('m2', 2) })]);
  const base = request(index, { throughOrder: 4 });
  expectSuccess(traceReturnRelation(base), [0], 'trust', 'unknown', '基线');
  const bad = (value, label) => expectFailure(traceReturnRelation(value), 'invalid', label);

  for (const value of [null, undefined, [], 'index', 3, true]) {
    bad({ ...base, index: value }, `index 非法：${String(value)}`);
  }
  bad({ ...base, index: { ...index, branches: undefined } }, '缺 branches');
  bad({ ...base, index: { ...index, chapters: undefined } }, '缺 chapters');
  bad({ ...base, index: { ...index, relationshipRecords: undefined } }, '缺 relationshipRecords');
  bad({ ...base, index: { ...index, relationshipRecords: {} } }, '关系记录表不是数组');
  bad({ ...base, index: { ...index, chapters: 'x' } }, '章节表不是数组');
  bad({ ...base, index: { ...index, branches: 'x' } }, '支线表不是数组');

  const sparseChapters = [...index.chapters];
  delete sparseChapters[0];
  bad({ ...base, index: { ...index, chapters: sparseChapters } }, '章节数组带洞');
  const sparseRecords = [...index.relationshipRecords];
  delete sparseRecords[0];
  bad({ ...base, index: { ...index, relationshipRecords: sparseRecords } }, '关系记录数组带洞');
  const extraBranches = [...index.branches];
  extraBranches.extra = 'x';
  bad({ ...base, index: { ...index, branches: extraBranches } }, '支线数组附键');
  const extraRecords = [...index.relationshipRecords];
  extraRecords.extra = 'x';
  bad({ ...base, index: { ...index, relationshipRecords: extraRecords } }, '关系记录数组附键');

  const mutateChapter = (at, patch) => ({
    ...base,
    index: { ...index, chapters: index.chapters.map((item, position) => position === at ? { ...item, ...patch } : item) },
  });
  bad(mutateChapter(0, { order: 0 }), '章节 order 0');
  bad(mutateChapter(0, { order: '1' }), '章节 order 字符串');
  bad(mutateChapter(0, { order: 1.5 }), '章节 order 非整数');
  bad(mutateChapter(0, { revisionId: 'sha256:xyz' }), '章节 revisionId 非法');
  bad(mutateChapter(0, { id: ' m1' }), '章节 id 首空白');
  bad(mutateChapter(0, { branchId: 'main ' }), '章节 branchId 尾空白');
  bad({ ...base, index: { ...index, branches: index.branches.map((item, at) => at === 0 ? { ...item, id: 'main ' } : item) } }, '支线 id 尾空白');
  bad({ ...base, index: { ...index, branches: [null, ...index.branches.slice(1)] } }, '支线元素不是对象');
  bad({ ...base, index: { ...index, relationshipRecords: [null] } }, '关系记录元素 null');

  // 空原型 index 本身仍可用（只不要求业务键封闭，不表示拒绝空原型索引对象）。
  const nullProtoIndex = Object.assign(Object.create(null), index);
  expectSuccess(traceReturnRelation({ ...base, index: nullProtoIndex }), [0], 'trust', 'unknown', '空原型 index');
});

/* ------------------------------------------------------------------ */
/* 标识与标签边界                                                       */
/* ------------------------------------------------------------------ */

test('章序 invalid：0、负数、小数、NaN、无穷、超安全整数、字符串、null', () => {
  const index = buildIndex([relationship({ recordId: 'r0', basis: basisOn('m2', 2) })]);
  const base = request(index, { throughOrder: 4 });
  expectSuccess(traceReturnRelation(base), [0], 'trust', 'unknown', '基线');
  for (const value of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1, '4', null]) {
    expectFailure(traceReturnRelation({ ...base, throughOrder: value }), 'invalid', `throughOrder ${String(value)}`);
  }
});

test('标识 invalid：空串、首尾空白、Cc、U+2028/2029、孤立代理项、201 单元；内部控制字符同样拒绝', () => {
  const index = buildIndex([relationship({ recordId: 'r0', relationshipId: 'R-1', holder: '甲', target: '乙', basis: basisOn('m2', 2) })]);
  const base = request(index, { throughOrder: 4 });
  expectSuccess(traceReturnRelation(base), [0], 'trust', 'unknown', '基线');
  const bad = (value, label) => expectFailure(traceReturnRelation(value), 'invalid', label);

  const badIds = [
    '', ' 甲', '甲 ', '\t甲', '甲\n', '甲\r',
    '甲\u0000', '甲\u0007', '甲\u007f', '甲\u0085',
    '甲\u2028', '甲\u2029',
    '\uD800', '\uDC00', '甲\uD800', '\uDC00甲',
    '甲'.repeat(201),
  ];
  for (const key of ['branchId', 'actor', 'relationshipId']) {
    for (const value of badIds) bad({ ...base, [key]: value }, `${key} 非法：${JSON.stringify(value)}`);
  }
  // 201 单元的 branchId 先按格式 invalid，而不是因为支线不存在给 scope。
  bad({ ...base, branchId: 'b'.repeat(201) }, 'branchId 201 单元 invalid');

  // 200 单元边界合法：actor/holder 与 relationshipId 都是 200 单元。
  const actor200 = '甲'.repeat(200);
  const relId200 = 'r'.repeat(200);
  const boundaryIndex = buildIndex([
    relationship({ recordId: 'r0', relationshipId: relId200, holder: actor200, target: '乙', aspect: 'trust', basis: basisOn('m2', 2) }),
  ]);
  expectSuccess(
    traceReturnRelation(request(boundaryIndex, { actor: actor200, relationshipId: relId200 })),
    [0], 'trust', 'unknown', '200 单元边界',
  );

  // 200 单元的支线 id 也能作为请求支线成立。
  const branch200 = 'b'.repeat(200);
  const longBranchIndex = buildIndex([
    relationship({ branchId: branch200, recordId: 'r0', relationshipId: 'R-1', holder: '甲', target: '乙', aspect: 'trust', basis: basisOn('lb2', 2) }),
  ], {
    branches: [{ id: branch200, title: '长支', dir: 'longbranch' }, ...BRANCHES],
    chapters: [chapter('lb1', 1, branch200), chapter('lb2', 2, branch200), ...defaultChapters()],
  });
  expectSuccess(
    traceReturnRelation(request(longBranchIndex, { branchId: branch200, throughOrder: 2 })),
    [0], 'trust', 'unknown', '200 单元 branchId',
  );
});

test('人名与 Unicode 边界：200/202 单元（含代理对计 2）、内部空白允许、孤立代理项与换行在记录里 invalid', () => {
  const bad = (value, label) => expectFailure(traceReturnRelation(value), 'invalid', label);
  const holder200 = '甲'.repeat(200);
  const okIndex = buildIndex([relationship({ recordId: 'r0', holder: holder200, target: '乙', basis: basisOn('m2', 2) })]);
  expectSuccess(traceReturnRelation(request(okIndex, { actor: holder200 })), [0], 'trust', 'unknown', 'holder 200 单元');

  const tooLong = buildIndex([relationship({ recordId: 'r0', holder: '甲'.repeat(201), target: '乙', basis: basisOn('m2', 2) })]);
  bad(traceReturnRelation(request(tooLong, { actor: '甲' })), 'holder 201 单元');

  // 内部空白允许（不是首尾空白）；首尾全角空白拒绝。
  const spaced = buildIndex([relationship({ recordId: 'r0', holder: '甲 乙', target: '丙', basis: basisOn('m2', 2) })]);
  expectSuccess(traceReturnRelation(request(spaced, { actor: '甲 乙' })), [0], 'trust', 'unknown', '内部空格');
  bad(traceReturnRelation({ ...request(spaced, { actor: '甲 乙' }), actor: '\u3000甲 乙' }), 'actor 首全角空白');

  // 代理对按 JS 单元计：astral 字符每字 2 单元，100 个恰 200 合法，101 个 202 非法。
  const astral = String.fromCodePoint(0x20000);
  assert.equal(astral.length, 2, 'astral 字符应按 2 个 JS 单元计');
  const name200 = astral.repeat(100);
  const name202 = astral.repeat(101);
  const astralIndex = buildIndex([relationship({ recordId: 'r0', holder: name200, target: '乙\u{1F600}', basis: basisOn('m2', 2) })]);
  expectSuccess(traceReturnRelation(request(astralIndex, { actor: name200 })), [0], 'trust', 'unknown', 'astral 200 单元');
  const astralTooLong = buildIndex([relationship({ recordId: 'r0', holder: name202, target: '乙', basis: basisOn('m2', 2) })]);
  bad(traceReturnRelation(request(astralTooLong, { actor: '甲' })), 'astral 202 单元');

  // 记录中的人名含孤立代理项、换行或 U+2028：不是干净人名，invalid。
  const loneHolder = buildIndex([relationship({ recordId: 'r0', holder: '甲\uD800', target: '乙', basis: basisOn('m2', 2) })]);
  bad(traceReturnRelation(request(loneHolder, { actor: '甲' })), '记录 holder 孤立代理项');
  const newlineHolder = buildIndex([relationship({ recordId: 'r0', holder: '甲\n乙', target: '乙', basis: basisOn('m2', 2) })]);
  bad(traceReturnRelation(request(newlineHolder, { actor: '甲' })), '记录 holder 换行');
  const sepTarget = buildIndex([relationship({ recordId: 'r0', holder: '甲', target: '乙\u2028丙', basis: basisOn('m2', 2) })]);
  bad(traceReturnRelation(request(sepTarget, { actor: '甲' })), '记录 target 行分隔符');
});

/* ------------------------------------------------------------------ */
/* 只读、独立、不泄露                                                   */
/* ------------------------------------------------------------------ */

test('冻结输入仍可读、不修改输入；链数组每次独立；空原型请求对象合法', () => {
  const index = buildIndex([
    relationship({ recordId: 'r0', relationshipId: 'R-1', holder: '甲', target: '乙', aspect: 'affection', knownByTarget: 'no', basis: basisOn('m2', 2) }),
    relationship({ recordId: 'r1', relationshipId: 'R-1', holder: '甲', target: '乙', aspect: 'affection', knownByTarget: 'yes', targetKnown: '后来知道', previousRecordId: 'r0', basis: basisOn('m4', 4) }),
  ]);
  const req = request(index, { throughOrder: 4 });
  const snapshot = structuredClone(req);
  deepFreeze(req);

  const first = traceReturnRelation(req);
  expectSuccess(first, [0, 1], 'affection', 'yes', '冻结输入');
  assert.deepEqual(req, snapshot, '不得修改输入');

  first.chain.push(99);
  first.chain[0] = 5;
  const second = traceReturnRelation(req);
  expectSuccess(second, [0, 1], 'affection', 'yes', '结果被改后再次调用');
  assert.notStrictEqual(first.chain, second.chain, '两次返回不得共享链数组');
  assert.deepEqual(req, snapshot, '修改返回值不得污染输入');

  const nullProto = Object.assign(Object.create(null), snapshot);
  expectSuccess(traceReturnRelation(nullProto), [0, 1], 'affection', 'yes', '空原型请求对象');
});

test('不读取无关字段、不泄露：私有字段用访问器守卫；只读链必需字段与末项 knownByTarget', () => {
  const CH1 = 'SECRET_CHANGE_1';
  const CA1 = 'SECRET_CAUSE_1';
  const TK1 = 'SECRET_TARGETKNOWN_1';
  const TP1 = 'SECRET_PERCEPTION_1';
  const Q1 = 'SECRET_QUOTE_1';
  const CH2 = 'SECRET_CHANGE_2';
  const CA2 = 'SECRET_CAUSE_2';
  const TK2 = 'SECRET_TARGETKNOWN_2';
  const TP2 = 'SECRET_PERCEPTION_2';
  const Q2 = 'SECRET_QUOTE_2';
  const CH5 = 'SECRET_CHANGE_5';
  const CA5 = 'SECRET_CAUSE_5';
  const Q5 = 'SECRET_QUOTE_5';

  const raw = [
    relationship({ recordId: 'r0', relationshipId: 'R-1', holder: '私甲', target: '私乙', aspect: 'trust', change: CH1, cause: CA1, knownByTarget: 'no', targetKnown: TK1, targetPerception: TP1, causeChapterId: 'm1', basis: { chapterId: 'm2', revisionId: revision(2), quote: Q1 } }),
    relationship({ recordId: 'r1', relationshipId: 'R-1', holder: '私甲', target: '私乙', aspect: 'trust', change: CH2, cause: CA2, knownByTarget: 'yes', targetKnown: TK2, targetPerception: TP2, causeChapterId: 'm3', previousRecordId: 'r0', basis: { chapterId: 'm4', revisionId: revision(4), quote: Q2 } }),
    relationship({ recordId: 'other', relationshipId: 'R-OTHER', holder: '丙', target: '丁', aspect: 'fear', change: 'SECRET_CHANGE_3', cause: 'SECRET_CAUSE_3', knownByTarget: 'unknown', basis: basisOn('m2', 2) }),
    relationship({ branchId: 'side', recordId: 'side', relationshipId: 'R-1', holder: '私甲', target: '私乙', aspect: 'respect', change: 'SECRET_CHANGE_4', cause: 'SECRET_CAUSE_4', knownByTarget: 'unknown', basis: basisOn('s2', 2) }),
  ];
  const base = buildIndex(raw);
  const guardedIndex = { ...base };
  guardFields(guardedIndex, ['projectId', 'title', 'version', 'storyRecords', 'knowledgeRecords', 'storyState'], 'index');
  guardedIndex.branches = base.branches.map(branch => guardFields({ ...branch }, ['title', 'dir'], 'branch'));
  guardedIndex.chapters = base.chapters.map(item => guardFields({ ...item }, ['title', 'file', 'origin', 'adoptedAt', 'submissionId'], 'chapter'));

  const guardedRecords = [];

  // 起点（非末项）：knownByTarget 也不该被读；私有字段全都不可读。
  {
    const row = { ...base.relationshipRecords[0] };
    const basis = guardFields({ ...row.basis }, ['quote'], 'r0.basis');
    row.basis = basis;
    guardFields(row, ['knownByTarget', 'targetKnown', 'targetPerception', 'change', 'cause', 'causeChapterId'], 'r0');
    guardedRecords.push(row);
  }
  // 末项：knownByTarget 是唯一允许读的获知字段；targetKnown 等仍不许读。
  {
    const row = { ...base.relationshipRecords[1] };
    const basis = guardFields({ ...row.basis }, ['quote'], 'r1.basis');
    row.basis = basis;
    guardFields(row, ['targetKnown', 'targetPerception', 'change', 'cause', 'causeChapterId'], 'r1');
    guardedRecords.push(row);
  }
  // 同支另一个业务号：除筛选三键外全不可读。
  {
    const row = { ...base.relationshipRecords[2] };
    guardFields(row, ['recordId', 'holder', 'target', 'aspect', 'change', 'cause', 'knownByTarget', 'targetKnown', 'targetPerception', 'basis', 'previousRecordId'], 'other');
    guardedRecords.push(row);
  }
  // 别支同号：读到 kind 与 branchId 后就该跳过，连 relationshipId 也不该读。
  {
    const row = { ...base.relationshipRecords[3] };
    guardFields(row, ['relationshipId', 'recordId', 'holder', 'target', 'aspect', 'change', 'cause', 'knownByTarget', 'targetKnown', 'targetPerception', 'basis', 'previousRecordId'], 'side');
    guardedRecords.push(row);
  }
  // 截止后候选（H5 在截止 4 之后）：只许读 basis.chapterId，revisionId 与一切身份字段都不该读。
  {
    const row = relationship({ recordId: 'late', relationshipId: 'R-1', holder: '私甲', target: '私乙', aspect: 'trust', change: CH5, cause: CA5, knownByTarget: 'unknown', previousRecordId: 'r1', basis: { chapterId: 'm5', revisionId: revision(5), quote: Q5 } });
    const basis = guardFields({ ...row.basis }, ['revisionId', 'quote'], 'late.basis');
    row.basis = basis;
    guardFields(row, ['recordId', 'holder', 'target', 'aspect', 'change', 'cause', 'knownByTarget', 'targetKnown', 'targetPerception', 'previousRecordId'], 'late');
    guardedRecords.push(row);
  }
  // 关系表中的非 relationship 行（只有被篡改的索引才可能有）：除 kind 外一个字段都不该读。
  {
    const row = { branchId: 'main', recordId: 'k0', kind: 'knowledge', relationshipId: 'R-1', holder: '私甲', target: '私乙', aspect: 'trust', basis: basisOn('m2', 2) };
    guardFields(row, ['relationshipId', 'recordId', 'holder', 'target', 'aspect', 'change', 'cause', 'knownByTarget', 'targetKnown', 'targetPerception', 'basis', 'previousRecordId'], 'knowledge-row');
    guardedRecords.push(row);
  }
  guardedIndex.relationshipRecords = guardedRecords;

  const result = traceReturnRelation({ index: guardedIndex, branchId: 'main', throughOrder: 4, actor: '私甲', relationshipId: 'R-1' });
  expectSuccess(result, [0, 1], 'trust', 'yes', '守卫输入');

  const text = JSON.stringify(result);
  for (const secret of ['私甲', '私乙', CH1, CA1, TK1, TP1, Q1, CH2, CA2, TK2, TP2, Q2, CH5, CA5, Q5, 'SECRET_CHANGE_3', 'SECRET_CAUSE_3', 'SECRET_CHANGE_4', 'SECRET_CAUSE_4', 'R-1', 'R-OTHER', 'm2', 'm4', 'm5', 'r0', 'r1', 'other', 'side', 'late']) {
    assert.equal(text.includes(secret), false, `输出不得包含 ${secret}`);
  }
});

test('模块仅运行时导出 traceReturnRelation；可导出类型在运行时被擦除', () => {
  assert.deepEqual(Object.keys(relationModule), ['traceReturnRelation']);
  assert.equal(typeof relationModule.traceReturnRelation, 'function');
  assert.equal(relationModule.traceReturnRelation, traceReturnRelation);
});
