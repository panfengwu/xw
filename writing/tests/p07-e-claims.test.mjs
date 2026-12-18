/**
 * 并行 07｜E 回读反证：locateClaimPassages 的独立单测（只用合成编号与合成短串）。
 *
 * 直接导入 ../dist/domain/claim-passages.js（分线自测局部编译到专属临时区，不写共享 dist）。
 * 本线只核对：按已拆分声称检索线索位置，保留支持与反向的分歧；不判真假、不计分、不裁决语义。
 *
 * 口径（《共用契约》与《E-回读反证》）：
 * - 根须为普通对象，versionId/expectedVersionId 逐字相同才继续，不同返回 version；
 * - 失败只有 {ok:false,code}；成功严格白名单，只有下标、方向、match、前 3 点与 more；
 * - chapters 至多 256、claims 至多 16、每项 cues 1–8；未给 basisAt 按章序逐章定位后合计；
 *   给了 basisAt 只核该版该章（缺失 unavailable、异版 stale），不按同文转移；
 * - 每条 cue 全域最多 3 点，第 4 个出现才 more:true；不跨章拼字、不缓存、不改输入、不抛异常。
 *
 * 所有 P01/P02、Q1/R1、H1、C1、W8 与短句均为合成夹具；不读任务附件、真实作品、源码、日志或网络。
 * preview-location 仅作旧模块对照（逐章 Spot 与限定模式一一对应），不替代本函数断言。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { locateClaimPassages } from '../dist/domain/claim-passages.js';
import { locatePreviewBasis } from '../dist/domain/preview-location.js';

const RESULT_KEYS = ['ok', 'rows'];
const ROW_KEYS = ['cues', 'index'];
const CUE_KEYS = ['index', 'match', 'more', 'points', 'side'];
const POINT_KEYS = ['chapterIndex', 'line', 'offset'];
const FAILURE_KEYS = ['code', 'ok'];
const MATCHES = ['unique', 'multiple', 'missing', 'unavailable', 'stale'];
const SIDES = ['support', 'counter'];

const VERSION = 'V1';
const LONG_VERSION = `V-${'x'.repeat(4096)}`;
const REV_A = `sha256:${'a'.repeat(64)}`;
const REV_B = `sha256:${'b'.repeat(64)}`;
const REV_C = `sha256:${'c'.repeat(64)}`;
const REV_D = `sha256:${'d'.repeat(64)}`;

/** 按序号造一个合法 sha256 身份串（只用于合成章节与限值测试）。 */
function revOf(index) {
  return `sha256:${index.toString(16).padStart(64, '0')}`;
}

const chapter = (chapterId, revisionId, text) => ({ chapterId, revisionId, text });
const claim = (id, cues) => ({ id, cues });
const at = (chapterId, revisionId) => ({ chapterId, revisionId });
const cue = (side, quote, basisAt) => (basisAt === undefined ? { side, quote } : { side, quote, basisAt });

function makeInput(chapters, claims, versionId = VERSION, expectedVersionId = versionId) {
  return { versionId, expectedVersionId, chapters, claims };
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

/* ------------------------------------------------------------------ */
/* 形状核对：两层下标、白名单键、每 cue 最多 3 点、more 只在第 4 个时   */
/* ------------------------------------------------------------------ */

function assertCueShape(entry, chaptersCount) {
  assert.deepEqual(Object.keys(entry).sort(), CUE_KEYS, 'cue 只能有 index/side/match/points/more');
  assert.equal(Number.isSafeInteger(entry.index) && entry.index >= 0, true, 'cue.index 须为 0 起整数');
  assert.equal(SIDES.includes(entry.side), true, `side 不合法：${String(entry.side)}`);
  assert.equal(MATCHES.includes(entry.match), true, `match 不合法：${String(entry.match)}`);
  assert.equal(Array.isArray(entry.points), true, 'points 须为数组');
  assert.equal(typeof entry.more, 'boolean', 'more 须为布尔');

  if (entry.match === 'unavailable' || entry.match === 'stale') {
    assert.equal(entry.points.length, 0, 'unavailable/stale 不得给点');
    assert.equal(entry.more, false, 'unavailable/stale 的 more 须为 false');
  } else {
    assert.equal(entry.points.length <= 3, true, '每条 cue 全域最多保留 3 个点');
    assert.equal(
      entry.match,
      entry.points.length === 0 ? 'missing' : entry.points.length === 1 ? 'unique' : 'multiple',
      '非限定状态须按点数给出 unique/multiple/missing',
    );
    assert.equal(entry.more && entry.points.length !== 3, false, 'more 为真时必须已给满前 3 点');
    if (entry.match !== 'multiple') assert.equal(entry.more, false, 'missing/unique 不得 more');
  }

  let lastChapter = -1;
  let lastOffset = -1;
  for (const point of entry.points) {
    assert.deepEqual(Object.keys(point).sort(), POINT_KEYS, 'point 只能有 chapterIndex/offset/line');
    assert.equal(
      Number.isSafeInteger(point.chapterIndex) && point.chapterIndex >= 0 && point.chapterIndex < chaptersCount,
      true,
      'chapterIndex 须为 chapters 原始下标',
    );
    assert.equal(Number.isSafeInteger(point.offset) && point.offset >= 0, true, 'offset 须为 0 起整数');
    assert.equal(Number.isSafeInteger(point.line) && point.line >= 1, true, 'line 须为 1 起整数');
    if (point.chapterIndex !== lastChapter) {
      assert.equal(point.chapterIndex > lastChapter, true, '点须按章序排列（同章内再按起点）');
      lastChapter = point.chapterIndex;
      lastOffset = -1;
    }
    assert.equal(point.offset > lastOffset, true, '同章起点须严格递增（重叠起点也各计）');
    lastOffset = point.offset;
  }
}

function assertOkShape(result, chaptersCount) {
  assert.notEqual(result, null, '成功结果不能是 null');
  assert.equal(typeof result, 'object');
  assert.deepEqual(Object.keys(result).sort(), RESULT_KEYS, '成功结果只能有 ok/rows');
  assert.equal(result.ok, true, '成功结果 ok 须为 true');
  assert.equal(Array.isArray(result.rows), true, 'rows 须为数组');
  for (const [rowIndex, row] of result.rows.entries()) {
    assert.deepEqual(Object.keys(row).sort(), ROW_KEYS, 'row 只能有 index/cues');
    assert.equal(row.index, rowIndex, 'row.index 须为 claims 下标并保序');
    assert.equal(Array.isArray(row.cues), true, 'cues 须为数组');
    for (const [cueIndex, entry] of row.cues.entries()) {
      assert.equal(entry.index, cueIndex, 'cue.index 须为该声称内 cues 下标并保序');
      assertCueShape(entry, chaptersCount);
    }
  }
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result, '结果须为普通 JSON 数据');
}

function expectOk(input, chaptersCount) {
  let result;
  assert.doesNotThrow(() => { result = locateClaimPassages(input); });
  assertOkShape(result, chaptersCount);
  return result;
}

function assertFailureShape(result) {
  assert.notEqual(result, null, '失败结果不能是 null');
  assert.equal(typeof result, 'object');
  assert.deepEqual(Object.keys(result).sort(), FAILURE_KEYS, '失败结果只能有 ok/code');
  assert.equal(result.ok, false);
  assert.equal(result.code === 'version' || result.code === 'invalid', true, `失败码不合法：${String(result.code)}`);
}

function expectFailure(input, code, label) {
  let result;
  assert.doesNotThrow(() => { result = locateClaimPassages(input); });
  assertFailureShape(result);
  assert.equal(result.code, code, `失败码应为 ${code}${label === undefined ? '' : `（${label}）`}`);
  return result;
}

/* ------------------------------------------------------------------ */
/* E01 编号示例与最小正例                                              */
/* ------------------------------------------------------------------ */

test('E01 编号示例与最小正例：同章重复引文报 multiple，两条线索各自给定位', () => {
  // 与并行 07 合成编号示例同一组自造短串（内联常量，不读任务附件）。
  const sample = expectOk(makeInput(
    [chapter('H1', REV_A, 'Q1\nQ2\nQ1')],
    [claim('I1', [cue('counter', 'Q1')])],
  ), 1);
  assert.deepEqual(sample, {
    ok: true,
    rows: [{
      index: 0,
      cues: [{
        index: 0,
        side: 'counter',
        match: 'multiple',
        points: [{ chapterIndex: 0, offset: 0, line: 1 }, { chapterIndex: 0, offset: 6, line: 3 }],
        more: false,
      }],
    }],
  });

  // 最小正例：同一声称一条支持、一条反向；字面命中各报自己的位置。
  const simple = expectOk(makeInput(
    [chapter('H1', REV_A, 'P01说：“Q1。”\nP02收起T1。')],
    [claim('C1', [cue('support', 'Q1'), cue('counter', 'T1')])],
  ), 1);
  assert.deepEqual(simple, {
    ok: true,
    rows: [{
      index: 0,
      cues: [
        { index: 0, side: 'support', match: 'unique', points: [{ chapterIndex: 0, offset: 6, line: 1 }], more: false },
        { index: 1, side: 'counter', match: 'unique', points: [{ chapterIndex: 0, offset: 16, line: 2 }], more: false },
      ],
    }],
  });
  assert.deepEqual(Object.keys(simple).sort(), RESULT_KEYS);
  assert.deepEqual(Object.keys(simple.rows[0]).sort(), ROW_KEYS);
  assert.deepEqual(Object.keys(simple.rows[0].cues[0]).sort(), CUE_KEYS);
  assert.deepEqual(Object.keys(simple.rows[0].cues[0].points[0]).sort(), POINT_KEYS);
});

/* ------------------------------------------------------------------ */
/* E02 同一质疑拆成两条：一条有反例、一条仍未定                        */
/* ------------------------------------------------------------------ */

test('E02 同一质疑拆成两条：一条找到反例，一条仍未定，不判真假', () => {
  const chapters = [
    chapter('H1', REV_A, 'P01说：“Q1。”\nP01收起T1。'),
    chapter('H2', REV_B, 'P02在门边。\n' + 'X1'.repeat(10) + '\nP02说：“R1。”'),
  ];
  const claims = [
    claim('C1', [cue('support', 'Q1'), cue('counter', 'R1')]),
    claim('C2', [cue('support', 'Q2')]),
  ];
  const result = expectOk(makeInput(chapters, claims), 2);
  assert.deepEqual(result, {
    ok: true,
    rows: [
      {
        index: 0,
        cues: [
          { index: 0, side: 'support', match: 'unique', points: [{ chapterIndex: 0, offset: 6, line: 1 }], more: false },
          { index: 1, side: 'counter', match: 'unique', points: [{ chapterIndex: 1, offset: 35, line: 3 }], more: false },
        ],
      },
      {
        index: 1,
        cues: [{ index: 0, side: 'support', match: 'missing', points: [], more: false }],
      },
    ],
  });
  // 第一条找到反向线索只是“有反例可回读”；第二条未找到只是 missing，不产出真假、得分或结论字段。
  for (const key of ['verdict', 'score', 'truth', 'disproved', 'confirmed', 'claimId', 'quote', 'note', 'status']) {
    assert.equal(key in result.rows[0], false, `row 不应含 ${key}`);
    assert.equal(key in result.rows[0].cues[0], false, `cue 不应含 ${key}`);
  }
  const serialized = JSON.stringify(result);
  for (const forbidden of ['C1', 'C2', 'H1', 'H2', 'Q1', 'Q2', 'R1', 'P01', 'P02']) {
    assert.equal(serialized.includes(forbidden), false, `结果不应回显 ${JSON.stringify(forbidden)}`);
  }
});

/* ------------------------------------------------------------------ */
/* E03 反向线索离支持很远                                              */
/* ------------------------------------------------------------------ */

test('E03 反向线索离支持很远：跨章远端位置照样给出，不做邻近假设', () => {
  const chapters = [
    chapter('H1', REV_A, 'S1在开头。\n' + 'X1'.repeat(8)),
    chapter('H2', REV_B, 'Y1'.repeat(30)),
    chapter('H3', REV_C, 'Z1'.repeat(20) + '\n' + 'Z1'.repeat(20) + '\n' + 'Z1'.repeat(20) + '\n' + 'P02说：“R1。”'),
  ];
  const result = expectOk(makeInput(chapters, [claim('C1', [cue('support', 'S1'), cue('counter', 'R1')])]), 3);
  assert.deepEqual(result, {
    ok: true,
    rows: [{
      index: 0,
      cues: [
        { index: 0, side: 'support', match: 'unique', points: [{ chapterIndex: 0, offset: 0, line: 1 }], more: false },
        { index: 1, side: 'counter', match: 'unique', points: [{ chapterIndex: 2, offset: 129, line: 4 }], more: false },
      ],
    }],
  });
  // 支持在第一章开头；反向线索在隔了一章的 H3 第 4 行、该章内 offset 129。位置照实给出，不因远而忽略、不因近而补值。
  const [support, counter] = result.rows[0].cues;
  assert.equal(support.points[0].chapterIndex, 0);
  assert.equal(counter.points[0].chapterIndex, 2);
  assert.equal(counter.points[0].offset, 129);
  assert.equal(counter.points[0].line, 4);
  const serialized = JSON.stringify(result);
  for (const forbidden of ['S1', 'R1', 'P02', 'Z1']) assert.equal(serialized.includes(forbidden), false);
});

/* ------------------------------------------------------------------ */
/* E04 同句异章各有位置与全局合计                                      */
/* ------------------------------------------------------------------ */

test('E04 同句异章各有位置：chapterIndex 保留原始下标，跨章合计 unique/multiple/missing', () => {
  const chapters = [
    chapter('H0', REV_A, 'P01在门口。\n'),
    chapter('H1', REV_B, 'P02说：“Q1。”\n补一句。'),
    chapter('H2', REV_C, '开头。\nQ1\n结尾。Q2'),
    chapter('H3', REV_D, 'Q1'),
  ];
  const claims = [
    claim('C1', [cue('support', 'Q1')]),
    claim('C2', [cue('counter', 'Q2')]),
    claim('C3', [cue('support', 'Q9')]),
  ];
  const result = expectOk(makeInput(chapters, claims), 4);
  assert.deepEqual(result, {
    ok: true,
    rows: [
      {
        index: 0,
        cues: [{
          index: 0,
          side: 'support',
          match: 'multiple',
          points: [
            { chapterIndex: 1, offset: 6, line: 1 },
            { chapterIndex: 2, offset: 4, line: 2 },
            { chapterIndex: 3, offset: 0, line: 1 },
          ],
          more: false,
        }],
      },
      {
        index: 1,
        cues: [{
          index: 0,
          side: 'counter',
          match: 'unique',
          points: [{ chapterIndex: 2, offset: 10, line: 3 }],
          more: false,
        }],
      },
      {
        index: 2,
        cues: [{ index: 0, side: 'support', match: 'missing', points: [], more: false }],
      },
    ],
  });
  // Q1 在 H1/H2/H3 各一处：合计 3 点报 multiple，more 仍为 false（未出现第 4 个）。
  // Q2 只在 H2 出现一次：全局 unique，不因“搜了四章”就算多处。
  // H3 的 Q1 是该章内 offset 0（不是前面章节累加的偏移），行号按各自章节从 1 起。
  assert.equal(result.rows[0].cues[0].points[0].chapterIndex, 1, 'chapterIndex 是原始下标，不因 H0 无命中而压缩');
  assert.equal(result.rows[0].cues[0].points[2].offset, 0, 'offset 按该章正文单独计');
});

/* ------------------------------------------------------------------ */
/* E05 同一命中支持与反向同时标注                                      */
/* ------------------------------------------------------------------ */

test('E05 同一命中支持与反向同时标注：同一处可同时被两侧引用，不合并、不裁决', () => {
  const chapters = [chapter('H1', REV_A, 'P01说：“Q1。”\nP02记下Q1。')];
  const claims = [
    claim('C1', [cue('support', 'Q1'), cue('counter', 'Q1')]),
    claim('C2', [cue('support', 'Q1')]),
    claim('C3', [cue('counter', 'Q1')]),
  ];
  const result = expectOk(makeInput(chapters, claims), 1);
  const hit = {
    match: 'multiple',
    points: [{ chapterIndex: 0, offset: 6, line: 1 }, { chapterIndex: 0, offset: 16, line: 2 }],
    more: false,
  };
  assert.deepEqual(result, {
    ok: true,
    rows: [
      {
        index: 0,
        cues: [
          { index: 0, side: 'support', ...hit },
          { index: 1, side: 'counter', ...hit },
        ],
      },
      { index: 1, cues: [{ index: 0, side: 'support', ...hit }] },
      { index: 2, cues: [{ index: 0, side: 'counter', ...hit }] },
    ],
  });
  // 同一命中被支持与反向同时引用：两侧各得一份独立结果，不互相覆盖、不选哪一侧成立。
  assert.notEqual(result.rows[0].cues[0].points, result.rows[0].cues[1].points);
  assert.equal(result.rows[0].cues[0].side, 'support');
  assert.equal(result.rows[0].cues[1].side, 'counter');
});

/* ------------------------------------------------------------------ */
/* E06 重复线索不合并、保序、两层 index                                */
/* ------------------------------------------------------------------ */

test('E06 重复线索不合并、保序、两层 index：claim 与 cue 各自按输入位置编号', () => {
  const chapters = [chapter('H1', REV_A, 'Q1\nQ2\nQ1')];
  const claims = [
    claim('C1', [cue('support', 'Q1'), cue('counter', 'Q1'), cue('support', 'Q2')]),
    claim('C2', [cue('counter', 'Q1'), cue('support', 'Q1')]),
    claim('C3', [cue('support', 'Q9')]),
  ];
  const result = expectOk(makeInput(chapters, claims), 1);
  const q1 = {
    match: 'multiple',
    points: [{ chapterIndex: 0, offset: 0, line: 1 }, { chapterIndex: 0, offset: 6, line: 3 }],
    more: false,
  };
  assert.deepEqual(result, {
    ok: true,
    rows: [
      {
        index: 0,
        cues: [
          { index: 0, side: 'support', ...q1 },
          { index: 1, side: 'counter', ...q1 },
          { index: 2, side: 'support', match: 'unique', points: [{ chapterIndex: 0, offset: 3, line: 2 }], more: false },
        ],
      },
      {
        index: 1,
        cues: [
          { index: 0, side: 'counter', ...q1 },
          { index: 1, side: 'support', ...q1 },
        ],
      },
      {
        index: 2,
        cues: [{ index: 0, side: 'support', match: 'missing', points: [], more: false }],
      },
    ],
  });
  // 三条完全相同的 Q1 线索各自保留；第二条声称的 cue.index 重新从 0 起；声称与线索顺序都不重排。
  assert.equal(result.rows.length, 3);
  assert.deepEqual(result.rows.map(row => row.index), [0, 1, 2]);
  assert.deepEqual(result.rows.map(row => row.cues.length), [3, 2, 1]);
  assert.deepEqual(result.rows[0].cues.map(entry => entry.index), [0, 1, 2]);
  assert.deepEqual(result.rows[1].cues.map(entry => entry.index), [0, 1]);
  assert.notEqual(result.rows[0].cues[0].points, result.rows[0].cues[1].points);
  assert.notEqual(result.rows[0].cues[0].points, result.rows[1].cues[0].points);
});

/* ------------------------------------------------------------------ */
/* E07 三条恰满与第四条跨章                                            */
/* ------------------------------------------------------------------ */

test('E07 三条恰满与第四条跨章：恰 3 点不报 more，出现第 4 个（含同章更多）才报并停在 3 点', () => {
  const two = chapter('H0', REV_A, 'Q1。Q1。');
  const one = chapter('H1', REV_B, 'Q1');
  const extra = chapter('H2', REV_C, '前Q1后');
  const support = [claim('C1', [cue('support', 'Q1')])];

  // 恰 3 点跨两章（2+1）：more 必须为 false。
  const exact = expectOk(makeInput([two, one], support), 2);
  assert.deepEqual(exact, {
    ok: true,
    rows: [{
      index: 0,
      cues: [{
        index: 0,
        side: 'support',
        match: 'multiple',
        points: [
          { chapterIndex: 0, offset: 0, line: 1 },
          { chapterIndex: 0, offset: 3, line: 1 },
          { chapterIndex: 1, offset: 0, line: 1 },
        ],
        more: false,
      }],
    }],
  });

  // 后章再有一处：第 4 个出现，只保留前 3 点并 more:true，第 4 点不返回。
  const fourth = expectOk(makeInput([two, one, extra], support), 3);
  assert.deepEqual(fourth, {
    ok: true,
    rows: [{
      index: 0,
      cues: [{
        index: 0,
        side: 'support',
        match: 'multiple',
        points: [
          { chapterIndex: 0, offset: 0, line: 1 },
          { chapterIndex: 0, offset: 3, line: 1 },
          { chapterIndex: 1, offset: 0, line: 1 },
        ],
        more: true,
      }],
    }],
  });

  // 2+2：第 3 点是后章第一处；后章第二处只把 more 置真，不进入 points。
  const doubleTwo = expectOk(makeInput([two, chapter('H1', REV_B, 'Q1。Q1。')], support), 2);
  assert.deepEqual(doubleTwo, {
    ok: true,
    rows: [{
      index: 0,
      cues: [{
        index: 0,
        side: 'support',
        match: 'multiple',
        points: [
          { chapterIndex: 0, offset: 0, line: 1 },
          { chapterIndex: 0, offset: 3, line: 1 },
          { chapterIndex: 1, offset: 0, line: 1 },
        ],
        more: true,
      }],
    }],
  });

  // 同章恰 3 处：more:false；同章 4 处：more:true 且只给前 3 点。
  const threeInOne = expectOk(makeInput([chapter('H0', REV_A, 'Q1。Q1。Q1。')], support), 1);
  assert.deepEqual(threeInOne.rows[0].cues[0], {
    index: 0,
    side: 'support',
    match: 'multiple',
    points: [
      { chapterIndex: 0, offset: 0, line: 1 },
      { chapterIndex: 0, offset: 3, line: 1 },
      { chapterIndex: 0, offset: 6, line: 1 },
    ],
    more: false,
  });
  const fourInOne = expectOk(makeInput([chapter('H0', REV_A, 'Q1。Q1。Q1。Q1。')], support), 1);
  assert.deepEqual(fourInOne.rows[0].cues[0], {
    index: 0,
    side: 'support',
    match: 'multiple',
    points: [
      { chapterIndex: 0, offset: 0, line: 1 },
      { chapterIndex: 0, offset: 3, line: 1 },
      { chapterIndex: 0, offset: 6, line: 1 },
    ],
    more: true,
  });

  // 1+1+1 跨三章恰 3 点不报 more；再加第 4 章才报 more。
  const oneEach = [chapter('H0', REV_A, 'Q1'), chapter('H1', REV_B, 'Q1'), chapter('H2', REV_C, 'Q1')];
  const threeAcross = expectOk(makeInput(oneEach, support), 3);
  assert.deepEqual(threeAcross.rows[0].cues[0], {
    index: 0,
    side: 'support',
    match: 'multiple',
    points: [
      { chapterIndex: 0, offset: 0, line: 1 },
      { chapterIndex: 1, offset: 0, line: 1 },
      { chapterIndex: 2, offset: 0, line: 1 },
    ],
    more: false,
  });
  const fourAcross = expectOk(makeInput([...oneEach, chapter('H3', REV_D, 'Q1')], support), 4);
  assert.deepEqual(fourAcross.rows[0].cues[0].points, threeAcross.rows[0].cues[0].points);
  assert.equal(fourAcross.rows[0].cues[0].more, true);
});

/* ------------------------------------------------------------------ */
/* E08 重叠起点、跨章重叠与不跨章拼字                                  */
/* ------------------------------------------------------------------ */

test('E08 重叠起点、跨章重叠与不跨章拼字：重叠各自计数，正文从不拼接', () => {
  const overlap = expectOk(makeInput([chapter('H1', REV_A, '甲乙甲乙甲')], [claim('C1', [cue('support', '甲乙甲')])]), 1);
  assert.deepEqual(overlap.rows[0].cues[0], {
    index: 0,
    side: 'support',
    match: 'multiple',
    points: [{ chapterIndex: 0, offset: 0, line: 1 }, { chapterIndex: 0, offset: 2, line: 1 }],
    more: false,
  });

  // 五连甲里的“甲甲”有 0、1、2、3 四个重叠起点：只给前 3 个并标 more。
  const dense = expectOk(makeInput([chapter('H1', REV_A, '甲甲甲甲甲')], [claim('C1', [cue('support', '甲甲')])]), 1);
  assert.deepEqual(dense.rows[0].cues[0], {
    index: 0,
    side: 'support',
    match: 'multiple',
    points: [
      { chapterIndex: 0, offset: 0, line: 1 },
      { chapterIndex: 0, offset: 1, line: 1 },
      { chapterIndex: 0, offset: 2, line: 1 },
    ],
    more: true,
  });

  // 两章各三连甲：每章各有 0、1 两个重叠起点；全域第 4 个在第二章 offset 1，只保留前 3 点（第三章点取第二章 offset 0）。
  const crossOverlap = expectOk(makeInput(
    [chapter('H0', REV_A, '甲甲甲'), chapter('H1', REV_B, '甲甲甲')],
    [claim('C1', [cue('support', '甲甲')])],
  ), 2);
  assert.deepEqual(crossOverlap.rows[0].cues[0], {
    index: 0,
    side: 'support',
    match: 'multiple',
    points: [
      { chapterIndex: 0, offset: 0, line: 1 },
      { chapterIndex: 0, offset: 1, line: 1 },
      { chapterIndex: 1, offset: 0, line: 1 },
    ],
    more: true,
  });

  // 不跨章拼字：H0 以“甲”结尾、H1 以“乙”开头，拼起来虽有“甲乙”，仍各自 missing。
  const stitched = expectOk(makeInput(
    [chapter('H0', REV_A, '前甲'), chapter('H1', REV_B, '乙后')],
    [claim('C1', [cue('support', '甲乙')])],
  ), 2);
  assert.deepEqual(stitched.rows[0].cues[0], {
    index: 0,
    side: 'support',
    match: 'missing',
    points: [],
    more: false,
  });
  assert.equal('前甲乙后'.includes('甲乙'), true, '若拼接正文本可命中；本函数明确不得跨章拼字');
});

/* ------------------------------------------------------------------ */
/* E09 UTF-16 代理对、CRLF/CR 与引文 trim                              */
/* ------------------------------------------------------------------ */

test('E09 UTF-16 代理对、CRLF/CR 与引文 trim：偏移按规范化正文的 UTF-16 单元计，行号按 LF 计', () => {
  const emoji = 'T😀\r\n甲甲甲';
  const emojiResult = expectOk(makeInput([chapter('H1', REV_A, emoji)], [
    claim('C1', [cue('support', '甲甲'), cue('counter', '😀\n甲')]),
  ]), 1);
  assert.deepEqual(emojiResult, {
    ok: true,
    rows: [{
      index: 0,
      cues: [
        {
          index: 0,
          side: 'support',
          match: 'multiple',
          points: [{ chapterIndex: 0, offset: 4, line: 2 }, { chapterIndex: 0, offset: 5, line: 2 }],
          more: false,
        },
        {
          index: 1,
          side: 'counter',
          match: 'unique',
          points: [{ chapterIndex: 0, offset: 1, line: 1 }],
          more: false,
        },
      ],
    }],
  });
  // 表情占 2 个 UTF-16 单元、原稿 CRLF 规范成 1 个 LF：“甲甲”的起点是 4、5，不是按码点算的 3。
  assert.equal(emoji.length, 8);
  assert.equal('T😀\n甲甲甲'.indexOf('甲甲'), 4);

  // CRLF 与单独的 CR 各规范成一个 LF；跨行引文只在规范化后的 LF 正文里匹配。
  const mixedResult = expectOk(makeInput([chapter('H1', REV_A, '一\r\n二\r三\n四')], [
    claim('C1', [cue('support', '二\n三')]),
  ]), 1);
  assert.deepEqual(mixedResult.rows[0].cues[0], {
    index: 0,
    side: 'support',
    match: 'unique',
    points: [{ chapterIndex: 0, offset: 2, line: 2 }],
    more: false,
  });

  // 引文只按既有口径 trim 首尾；内部换行不转：CRLF 引文 missing，LF 引文命中，带首尾空白的 LF 引文也命中。
  const crlfResult = expectOk(makeInput([chapter('H1', REV_A, 'P05取牌\r\nP05放牌')], [
    claim('C1', [
      cue('support', '\t取牌\nP05\n'),
      cue('counter', '取牌\r\nP05'),
    ]),
  ]), 1);
  assert.deepEqual(crlfResult.rows[0].cues, [
    { index: 0, side: 'support', match: 'unique', points: [{ chapterIndex: 0, offset: 3, line: 1 }], more: false },
    { index: 1, side: 'counter', match: 'missing', points: [], more: false },
  ]);

  // 引文首尾空白被 trim，正文不裁边：' 取牌 ' 命中 offset 4。
  const spaced = expectOk(makeInput([chapter('H1', REV_A, 'P04 取牌 \nP04 放牌。')], [
    claim('C1', [cue('support', ' 取牌 ')]),
  ]), 1);
  assert.deepEqual(spaced.rows[0].cues[0], {
    index: 0,
    side: 'support',
    match: 'unique',
    points: [{ chapterIndex: 0, offset: 4, line: 1 }],
    more: false,
  });
});

/* ------------------------------------------------------------------ */
/* E10 限定章成功：只核该版该章                                        */
/* ------------------------------------------------------------------ */

test('E10 限定章只核该版该章：chapterIndex 为原始下标，不因别章命中补值', () => {
  const chapters = [
    chapter('H0', REV_A, 'Q1'),
    chapter('H1', REV_B, '开头Q1结尾Q1'),
    chapter('H2', REV_C, 'Q2。Q2。Q2。Q2。'),
    chapter('H3', REV_D, 'P03在柜边。'),
  ];
  const claims = [
    claim('C1', [cue('support', 'Q1', at('H1', REV_B))]),
    claim('C2', [cue('counter', 'Q2', at('H2', REV_C))]),
    claim('C3', [cue('support', 'Q1', at('H3', REV_D))]),
    claim('C4', [cue('support', 'Q1', at('H0', REV_A))]),
  ];
  const result = expectOk(makeInput(chapters, claims), 4);
  assert.deepEqual(result, {
    ok: true,
    rows: [
      {
        index: 0,
        cues: [{
          index: 0,
          side: 'support',
          match: 'multiple',
          points: [{ chapterIndex: 1, offset: 2, line: 1 }, { chapterIndex: 1, offset: 6, line: 1 }],
          more: false,
        }],
      },
      {
        index: 1,
        cues: [{
          index: 0,
          side: 'counter',
          match: 'multiple',
          points: [
            { chapterIndex: 2, offset: 0, line: 1 },
            { chapterIndex: 2, offset: 3, line: 1 },
            { chapterIndex: 2, offset: 6, line: 1 },
          ],
          more: true,
        }],
      },
      {
        index: 2,
        cues: [{ index: 0, side: 'support', match: 'missing', points: [], more: false }],
      },
      {
        index: 3,
        cues: [{
          index: 0,
          side: 'support',
          match: 'unique',
          points: [{ chapterIndex: 0, offset: 0, line: 1 }],
          more: false,
        }],
      },
    ],
  });
  // C1 只核 H1（chapterIndex=1），不把 H0/H3 的同句算进来；C2 同章 4 处只留前 3 点并标 more；
  // C3 的 H3 存在且修订相符，但该章没有 Q1，只能 missing，不能回退到 H0/H1；
  // C4 的 chapterIndex=0 说明没有按“检索顺序”重新编号。
  assert.equal(result.rows[0].cues[0].points.every(point => point.chapterIndex === 1), true);
  assert.equal(result.rows[3].cues[0].points[0].chapterIndex, 0);
});

/* ------------------------------------------------------------------ */
/* E11 限定章缺失 unavailable、换版 stale                              */
/* ------------------------------------------------------------------ */

test('E11 限定章缺失 unavailable、换版 stale：不按同文转到别的章或修订', () => {
  const chapters = [
    chapter('H0', REV_A, 'P01说：“Q1。”'),
    chapter('H1', REV_B, 'P01说：“Q1。”'),
    chapter('H2', REV_C, 'P02说：“R1。”'),
  ];
  const claims = [
    claim('C1', [cue('support', 'Q1', at('H1', REV_A))]),
    claim('C2', [cue('support', 'Q1', at('H9', REV_A))]),
    claim('C3', [cue('counter', 'R1', at('H2', REV_B))]),
    claim('C4', [cue('support', 'Q1', at('H1', REV_B))]),
    claim('C5', [cue('support', 'Q9', at('H2', REV_C))]),
    claim('C6', [
      cue('support', 'Q1', at('H9', REV_C)),
      cue('counter', 'R1', at('H1', REV_A)),
      cue('support', 'Q1', at('H0', REV_A)),
    ]),
  ];
  const result = expectOk(makeInput(chapters, claims), 3);
  assert.deepEqual(result, {
    ok: true,
    rows: [
      {
        index: 0,
        cues: [{ index: 0, side: 'support', match: 'stale', points: [], more: false }],
      },
      {
        index: 1,
        cues: [{ index: 0, side: 'support', match: 'unavailable', points: [], more: false }],
      },
      {
        index: 2,
        cues: [{ index: 0, side: 'counter', match: 'stale', points: [], more: false }],
      },
      {
        index: 3,
        cues: [{
          index: 0,
          side: 'support',
          match: 'unique',
          points: [{ chapterIndex: 1, offset: 6, line: 1 }],
          more: false,
        }],
      },
      {
        index: 4,
        cues: [{ index: 0, side: 'support', match: 'missing', points: [], more: false }],
      },
      {
        index: 5,
        cues: [
          { index: 0, side: 'support', match: 'unavailable', points: [], more: false },
          { index: 1, side: 'counter', match: 'stale', points: [], more: false },
          {
            index: 2,
            side: 'support',
            match: 'unique',
            points: [{ chapterIndex: 0, offset: 6, line: 1 }],
            more: false,
          },
        ],
      },
    ],
  });
  // C1：H1 存在但修订是 REV_B；请求的 REV_A 属于同文的 H0，仍只报 stale，不挪到 H0。
  // C2：H9 不存在；即使 H0 有同文同修订，也只报 unavailable。
  // C3：H2 当前修订 REV_C，请求 REV_B；即使当前正文含 R1 也只报 stale。
  // C5：章与修订都相符，但该章无此引文，报 missing。
  // C6：同一声称内 unavailable、stale、unique 各自独立，不互相顶替。
  for (const rowIndex of [0, 1, 2]) {
    const entry = result.rows[rowIndex].cues[0];
    assert.deepEqual(entry.points, []);
    assert.equal(entry.more, false);
  }

  // 空 chapters：未限定一律 missing，限定一律 unavailable；不抛错、不编造位置。
  const emptyResult = expectOk(makeInput([], [
    claim('C1', [cue('support', 'Q1')]),
    claim('C2', [cue('support', 'Q1', at('H1', REV_A))]),
  ]), 0);
  assert.deepEqual(emptyResult, {
    ok: true,
    rows: [
      { index: 0, cues: [{ index: 0, side: 'support', match: 'missing', points: [], more: false }] },
      { index: 1, cues: [{ index: 0, side: 'support', match: 'unavailable', points: [], more: false }] },
    ],
  });
});

/* ------------------------------------------------------------------ */
/* E12 一个声称可以只有一侧                                            */
/* ------------------------------------------------------------------ */

test('E12 一个声称可以只有一侧：缺反向线索不等于“没有反证”，也不补造另一侧', () => {
  const chapters = [chapter('H1', REV_A, 'P01说：“Q1。”\nP02记下R1。')];
  const claims = [
    claim('C1', [cue('support', 'Q1')]),
    claim('C2', [cue('counter', 'R1')]),
    claim('C3', [cue('support', 'Q1'), cue('counter', 'Q9')]),
    claim('C4', [cue('support', 'Q9'), cue('counter', 'R1')]),
    claim('C5', [cue('support', 'Q9'), cue('counter', 'R9')]),
  ];
  const result = expectOk(makeInput(chapters, claims), 1);
  assert.deepEqual(result, {
    ok: true,
    rows: [
      {
        index: 0,
        cues: [{ index: 0, side: 'support', match: 'unique', points: [{ chapterIndex: 0, offset: 6, line: 1 }], more: false }],
      },
      {
        index: 1,
        cues: [{ index: 0, side: 'counter', match: 'unique', points: [{ chapterIndex: 0, offset: 16, line: 2 }], more: false }],
      },
      {
        index: 2,
        cues: [
          { index: 0, side: 'support', match: 'unique', points: [{ chapterIndex: 0, offset: 6, line: 1 }], more: false },
          { index: 1, side: 'counter', match: 'missing', points: [], more: false },
        ],
      },
      {
        index: 3,
        cues: [
          { index: 0, side: 'support', match: 'missing', points: [], more: false },
          { index: 1, side: 'counter', match: 'unique', points: [{ chapterIndex: 0, offset: 16, line: 2 }], more: false },
        ],
      },
      {
        index: 4,
        cues: [
          { index: 0, side: 'support', match: 'missing', points: [], more: false },
          { index: 1, side: 'counter', match: 'missing', points: [], more: false },
        ],
      },
    ],
  });
  // 每条声称的 cue 数严格等于输入：没有为任何一侧补造线索；missing 只是“没找到”，不是“没有反证”或“已证伪”。
  assert.deepEqual(result.rows.map(row => row.cues.length), [1, 1, 2, 2, 2]);
  for (const row of result.rows) {
    for (const key of ['verdict', 'truth', 'status', 'score', 'counterCue', 'supportCue']) {
      assert.equal(key in row, false, `row 不应含 ${key}`);
    }
  }
});

/* ------------------------------------------------------------------ */
/* E13 字面命中与找不到不判假                                          */
/* ------------------------------------------------------------------ */

test('E13 字面命中与找不到不判假：大小写、标点、内部空白均不近似匹配；missing 不产生真假结论', () => {
  const chapters = [chapter('H1', REV_A, 'P01合上本子。\nQ1在桌上。')];
  const claims = [
    claim('C1', [cue('counter', 'P01合上本子！')]),
    claim('C2', [cue('support', 'Q1在桌上。')]),
    claim('C3', [cue('support', '合上本子。')]),
    claim('C4', [cue('counter', '合上 本子。')]),
    claim('C5', [cue('support', 'Q1 在桌上。')]),
    claim('C6', [cue('counter', 'q1在桌上。')]),
    claim('C7', [cue('support', 'P01合上本子。\nQ1')]),
    claim('C8', [cue('support', 'Q1'), cue('counter', 'Q9')]),
  ];
  const result = expectOk(makeInput(chapters, claims), 1);
  assert.deepEqual(result, {
    ok: true,
    rows: [
      { index: 0, cues: [{ index: 0, side: 'counter', match: 'missing', points: [], more: false }] },
      { index: 1, cues: [{ index: 0, side: 'support', match: 'unique', points: [{ chapterIndex: 0, offset: 9, line: 2 }], more: false }] },
      { index: 2, cues: [{ index: 0, side: 'support', match: 'unique', points: [{ chapterIndex: 0, offset: 3, line: 1 }], more: false }] },
      { index: 3, cues: [{ index: 0, side: 'counter', match: 'missing', points: [], more: false }] },
      { index: 4, cues: [{ index: 0, side: 'support', match: 'missing', points: [], more: false }] },
      { index: 5, cues: [{ index: 0, side: 'counter', match: 'missing', points: [], more: false }] },
      { index: 6, cues: [{ index: 0, side: 'support', match: 'unique', points: [{ chapterIndex: 0, offset: 0, line: 1 }], more: false }] },
      {
        index: 7,
        cues: [
          { index: 0, side: 'support', match: 'unique', points: [{ chapterIndex: 0, offset: 9, line: 2 }], more: false },
          { index: 1, side: 'counter', match: 'missing', points: [], more: false },
        ],
      },
    ],
  });
  // 逐条核对缺失不判假：结果仍是 ok:true；missing 的 points 为空、more 为 false，没有被替换成 false/证伪/得分。
  for (const row of result.rows) {
    for (const entry of row.cues) {
      assert.deepEqual(Object.keys(entry).sort(), CUE_KEYS);
      if (entry.match === 'missing') {
        assert.deepEqual(entry.points, []);
        assert.equal(entry.more, false);
      }
    }
  }
  const serialized = JSON.stringify(result);
  for (const forbidden of ['verdict', 'score', 'truth', 'disproved', 'confirmed', 'claimId', 'quote', 'P01', 'Q1', '合上', '桌上']) {
    assert.equal(serialized.includes(forbidden), false, `结果不应包含 ${JSON.stringify(forbidden)}`);
  }
});

/* ------------------------------------------------------------------ */
/* E14 版本门禁与失败形状                                              */
/* ------------------------------------------------------------------ */

test('E14 版本门禁与失败形状：仅 {ok:false,code}，错版报 version，缺/空白/非字符串报 invalid', () => {
  const validChapters = [chapter('H1', REV_A, 'Q1')];
  const validClaims = [claim('C1', [cue('support', 'Q1')])];
  const okBody = () => ({ chapters: validChapters, claims: validClaims });

  // 两个合法版本键逐字不同（内部空格、大小写、超长串）→ version；不继续定位。
  for (const [label, versionId, expectedVersionId] of [
    ['V2 对 V1', 'V2', 'V1'],
    ['V1 对 V2', 'V1', 'V2'],
    ['内部空格不同', 'V 1', 'V1'],
    ['内部空格不折叠', 'V  1', 'V 1'],
    ['大小写不同', 'v1', 'V1'],
    ['长串只差一位', `${LONG_VERSION}a`, LONG_VERSION],
  ]) {
    const result = expectFailure({ versionId, expectedVersionId, ...okBody() }, 'version', label);
    assert.equal(Object.keys(result).length, 2);
    assert.deepEqual(result, { ok: false, code: 'version' });
  }

  // 版本不同优先于其余结构错误：仍只报 version。
  expectFailure({ versionId: 'V2', expectedVersionId: 'V1', chapters: 'bad', claims: null }, 'version', '错版且结构坏');
  expectFailure({ versionId: 'V2', expectedVersionId: 'V1' }, 'version', '错版且缺 chapters/claims');

  // 逐字相同的合法长串照常继续；坏键不因两侧相同而放行。
  const longOk = expectOk({ versionId: LONG_VERSION, expectedVersionId: LONG_VERSION, ...okBody() }, 1);
  assert.equal(longOk.rows[0].cues[0].match, 'unique');
  expectFailure({ versionId: ' V1 ', expectedVersionId: ' V1 ', ...okBody() }, 'invalid', '两侧首尾空格');
  expectFailure({ versionId: 'V1 ', expectedVersionId: 'V1', ...okBody() }, 'invalid', '单侧尾空格');
  expectFailure({ versionId: 'V1', expectedVersionId: 'V1 ', ...okBody() }, 'invalid', '另一侧尾空格');

  // 缺键、空白、非字符串版本键 → invalid（即使另一键相同或不同）。
  const badVersions = [
    ['缺 versionId', { expectedVersionId: 'V1', ...okBody() }],
    ['缺 expectedVersionId', { versionId: 'V1', ...okBody() }],
    ['两键都缺', { ...okBody() }],
    ['versionId 空串', { versionId: '', expectedVersionId: '', ...okBody() }],
    ['versionId 纯空白', { versionId: ' \t\r\n', expectedVersionId: ' \t\r\n', ...okBody() }],
    ['expectedVersionId 全角空白', { versionId: 'V1', expectedVersionId: '\u3000', ...okBody() }],
    ['versionId null', { versionId: null, expectedVersionId: 'V1', ...okBody() }],
    ['versionId 数字', { versionId: 1, expectedVersionId: 1, ...okBody() }],
    ['versionId 对象', { versionId: {}, expectedVersionId: {}, ...okBody() }],
    ['versionId 数组', { versionId: ['V1'], expectedVersionId: ['V1'], ...okBody() }],
    ['versionId 布尔', { versionId: true, expectedVersionId: true, ...okBody() }],
    ['versionId String 对象', { versionId: new String('V1'), expectedVersionId: new String('V1'), ...okBody() }],
    ['versionId Symbol', { versionId: Symbol('V1'), expectedVersionId: Symbol('V1'), ...okBody() }],
    ['versionId BigInt', { versionId: 1n, expectedVersionId: 1n, ...okBody() }],
    ['空串对 V1', { versionId: '', expectedVersionId: 'V1', ...okBody() }],
  ];
  for (const [label, input] of badVersions) expectFailure(input, 'invalid', label);

  // 根不是普通对象：一律 invalid，不抛异常。
  class NotPlain {
    constructor() {
      this.versionId = 'V1';
      this.expectedVersionId = 'V1';
      this.chapters = validChapters;
      this.claims = validClaims;
    }
  }
  const arrayRoot = [];
  arrayRoot.versionId = 'V1';
  arrayRoot.expectedVersionId = 'V1';
  arrayRoot.chapters = validChapters;
  arrayRoot.claims = validClaims;
  const inheritedRoot = Object.create({ versionId: 'V1', expectedVersionId: 'V1', chapters: validChapters, claims: validClaims });
  for (const [label, input] of [
    ['undefined', undefined],
    ['null', null],
    ['数组', [validChapters]],
    ['带字段的数组', arrayRoot],
    ['字符串', 'V1'],
    ['数字', 1],
    ['布尔', false],
    ['函数', () => ({})],
    ['日期', new Date(0)],
    ['Map', new Map()],
    ['类实例', new NotPlain()],
    ['继承版本键的对象', inheritedRoot],
  ]) {
    expectFailure(input, 'invalid', label);
  }

  // null 原型的普通对象可以：按自身键读取并正常定位。
  const nullProto = Object.create(null);
  nullProto.versionId = 'V1';
  nullProto.expectedVersionId = 'V1';
  nullProto.chapters = validChapters;
  nullProto.claims = validClaims;
  const nullProtoOk = expectOk(nullProto, 1);
  assert.equal(nullProtoOk.rows[0].cues[0].match, 'unique');

  // 失败结果是新建的普通对象：改一次失败结果不污染后续调用。
  const firstBad = expectFailure({ versionId: 'V2', expectedVersionId: 'V1', ...okBody() }, 'version');
  const secondBad = expectFailure({ versionId: 'V2', expectedVersionId: 'V1', ...okBody() }, 'version');
  assert.notEqual(firstBad, secondBad);
  firstBad.code = 'invalid';
  assert.equal(secondBad.code, 'version');
  assert.deepEqual(
    locateClaimPassages({ versionId: 'V2', expectedVersionId: 'V1', ...okBody() }),
    { ok: false, code: 'version' },
  );
});

/* ------------------------------------------------------------------ */
/* E15 chapters 结构与上限                                             */
/* ------------------------------------------------------------------ */

test('E15 chapters 结构与上限：必填、稠密、唯一 chapterId、sha256 修订、text 可空、至多 256 章', () => {
  const okClaims = [claim('C1', [cue('support', 'Q1')])];
  const valid = chapters => ({ versionId: VERSION, expectedVersionId: VERSION, chapters, claims: okClaims });

  // 合法边界：空章与空 claims；空 text；额外字段忽略；十六进制数字齐全的修订号。
  assert.deepEqual(expectOk(valid([]), 0), {
    ok: true,
    rows: [{ index: 0, cues: [{ index: 0, side: 'support', match: 'missing', points: [], more: false }] }],
  });
  assert.deepEqual(expectOk({ versionId: VERSION, expectedVersionId: VERSION, chapters: [], claims: [] }, 0), { ok: true, rows: [] });
  const emptyText = expectOk(valid([{ chapterId: 'H1', revisionId: REV_A, text: '', note: 'IGNORED-EXTRA' }]), 1);
  assert.equal(emptyText.rows[0].cues[0].match, 'missing');
  assert.equal(JSON.stringify(emptyText).includes('IGNORED-EXTRA'), false);
  const hexRev = `sha256:${'0123456789abcdef'.repeat(4)}`;
  const hexOk = expectOk({
    versionId: VERSION,
    expectedVersionId: VERSION,
    chapters: [{ chapterId: 'H1', revisionId: hexRev, text: 'Q1' }],
    claims: okClaims,
  }, 1);
  assert.equal(hexOk.rows[0].cues[0].points[0].offset, 0);

  const badChapters = [
    ['缺 chapters', { versionId: VERSION, expectedVersionId: VERSION, claims: okClaims }],
    ['chapters 为 null', valid(null)],
    ['chapters 为对象', valid({})],
    ['chapters 为字符串', valid('H1')],
    ['章为 null', valid([null])],
    ['章为字符串', valid(['H1'])],
    ['章为数组', valid([[]])],
    ['缺 chapterId', valid([{ revisionId: REV_A, text: 'Q1' }])],
    ['缺 revisionId', valid([{ chapterId: 'H1', text: 'Q1' }])],
    ['缺 text', valid([{ chapterId: 'H1', revisionId: REV_A }])],
    ['chapterId 空串', valid([{ chapterId: '', revisionId: REV_A, text: 'Q1' }])],
    ['chapterId 前空格', valid([{ chapterId: ' H1', revisionId: REV_A, text: 'Q1' }])],
    ['chapterId 尾空格', valid([{ chapterId: 'H1 ', revisionId: REV_A, text: 'Q1' }])],
    ['chapterId 尾换行', valid([{ chapterId: 'H1\n', revisionId: REV_A, text: 'Q1' }])],
    ['chapterId 控制字符', valid([{ chapterId: 'H\u00001', revisionId: REV_A, text: 'Q1' }])],
    ['chapterId 行分隔符', valid([{ chapterId: 'H\u20281', revisionId: REV_A, text: 'Q1' }])],
    ['chapterId 数字', valid([{ chapterId: 1, revisionId: REV_A, text: 'Q1' }])],
    ['chapterId 全角空白', valid([{ chapterId: '\u3000H1', revisionId: REV_A, text: 'Q1' }])],
    ['revisionId 空串', valid([{ chapterId: 'H1', revisionId: '', text: 'Q1' }])],
    ['revisionId 缺前缀', valid([{ chapterId: 'H1', revisionId: 'a'.repeat(64), text: 'Q1' }])],
    ['revisionId 前缀大写', valid([{ chapterId: 'H1', revisionId: `SHA256:${'a'.repeat(64)}`, text: 'Q1' }])],
    ['revisionId 仅 63 位', valid([{ chapterId: 'H1', revisionId: `sha256:${'a'.repeat(63)}`, text: 'Q1' }])],
    ['revisionId 65 位', valid([{ chapterId: 'H1', revisionId: `sha256:${'a'.repeat(65)}`, text: 'Q1' }])],
    ['revisionId 大写十六进制', valid([{ chapterId: 'H1', revisionId: `sha256:${'A'.repeat(64)}`, text: 'Q1' }])],
    ['revisionId 非十六进制', valid([{ chapterId: 'H1', revisionId: `sha256:${'g'.repeat(64)}`, text: 'Q1' }])],
    ['revisionId 尾换行', valid([{ chapterId: 'H1', revisionId: `${REV_A}\n`, text: 'Q1' }])],
    ['revisionId 尾空格', valid([{ chapterId: 'H1', revisionId: `${REV_A} `, text: 'Q1' }])],
    ['revisionId 数字', valid([{ chapterId: 'H1', revisionId: 1, text: 'Q1' }])],
    ['text 为 null', valid([{ chapterId: 'H1', revisionId: REV_A, text: null }])],
    ['text 为数字', valid([{ chapterId: 'H1', revisionId: REV_A, text: 1 }])],
    ['text 为对象', valid([{ chapterId: 'H1', revisionId: REV_A, text: {} }])],
    ['重复 chapterId', valid([chapter('H1', REV_A, 'Q1'), chapter('H1', REV_B, 'Q2')])],
    ['重复 chapterId 同修订', valid([chapter('H1', REV_A, 'Q1'), chapter('H1', REV_A, 'Q1')])],
  ];
  for (const [label, input] of badChapters) expectFailure(input, 'invalid', label);

  // 超限：257 章 invalid；256 章边界在 E21 完整通过。
  const tooMany = Array.from({ length: 257 }, (_, index) => chapter(`H${index}`, revOf(index), '无'));
  expectFailure(valid(tooMany), 'invalid', '257 章');
});

/* ------------------------------------------------------------------ */
/* E16 claims/cues/basisAt 结构与上限                                  */
/* ------------------------------------------------------------------ */

test('E16 claims/cues/basisAt 结构与上限：id 唯一、side 只认两侧、quote 非空白、每项 1–8 线索、至多 16 项', () => {
  const chapters = [chapter('H1', REV_A, 'Q1')];
  const inputWith = claims => ({ versionId: VERSION, expectedVersionId: VERSION, chapters, claims });

  // 合法：空 claims；额外字段忽略；显式 basisAt: undefined 视作未给。
  assert.deepEqual(expectOk(inputWith([]), 1), { ok: true, rows: [] });
  const extra = expectOk(inputWith([
    { id: 'C1', cues: [{ side: 'support', quote: 'Q1', note: 'IGNORED-CUE' }], note: 'IGNORED-CLAIM' },
  ]), 1);
  assert.equal(extra.rows[0].cues[0].match, 'unique');
  assert.equal(JSON.stringify(extra).includes('IGNORED'), false);
  const undefinedBasis = expectOk(inputWith([
    { id: 'C1', cues: [{ side: 'support', quote: 'Q1', basisAt: undefined }] },
  ]), 1);
  assert.equal(undefinedBasis.rows[0].cues[0].match, 'unique');

  // 合法 basisAt：章与修订相符；basisAt 额外字段忽略。
  const basisOk = expectOk(inputWith([
    { id: 'C1', cues: [{ side: 'counter', quote: 'Q1', basisAt: { chapterId: 'H1', revisionId: REV_A, note: 'IGNORED' } }] },
  ]), 1);
  assert.deepEqual(basisOk.rows[0].cues[0], {
    index: 0,
    side: 'counter',
    match: 'unique',
    points: [{ chapterIndex: 0, offset: 0, line: 1 }],
    more: false,
  });

  const badClaims = [
    ['缺 claims', { versionId: VERSION, expectedVersionId: VERSION, chapters }],
    ['claims 为 null', inputWith(null)],
    ['claims 为对象', inputWith({})],
    ['claims 为字符串', inputWith('C1')],
    ['声称为 null', inputWith([null])],
    ['声称为字符串', inputWith(['C1'])],
    ['声称缺 id', inputWith([{ cues: [cue('support', 'Q1')] }])],
    ['声称缺 cues', inputWith([{ id: 'C1' }])],
    ['声称 id 空串', inputWith([claim('', [cue('support', 'Q1')])])],
    ['声称 id 前空格', inputWith([claim(' C1', [cue('support', 'Q1')])])],
    ['声称 id 尾空格', inputWith([claim('C1 ', [cue('support', 'Q1')])])],
    ['声称 id 控制字符', inputWith([claim('C\u00001', [cue('support', 'Q1')])])],
    ['声称 id 行分隔符', inputWith([claim('C\u20281', [cue('support', 'Q1')])])],
    ['声称 id 数字', inputWith([claim(1, [cue('support', 'Q1')])])],
    ['声称 id 重复', inputWith([claim('C1', [cue('support', 'Q1')]), claim('C1', [cue('counter', 'Q1')])])],
    ['cues 为 null', inputWith([claim('C1', null)])],
    ['cues 为对象', inputWith([claim('C1', {})])],
    ['cues 为空', inputWith([claim('C1', [])])],
    ['cue 为 null', inputWith([claim('C1', [null])])],
    ['cue 为字符串', inputWith([claim('C1', ['Q1'])])],
    ['cue 缺 side', inputWith([claim('C1', [{ quote: 'Q1' }])])],
    ['cue 缺 quote', inputWith([claim('C1', [{ side: 'support' }])])],
    ['side 大写', inputWith([claim('C1', [cue('SUPPORT', 'Q1')])])],
    ['side 反义', inputWith([claim('C1', [cue('against', 'Q1')])])],
    ['side 带尾空格', inputWith([claim('C1', [cue('support ', 'Q1')])])],
    ['side 为 null', inputWith([claim('C1', [cue(null, 'Q1')])])],
    ['side 为数字', inputWith([claim('C1', [cue(1, 'Q1')])])],
    ['quote 为 null', inputWith([claim('C1', [cue('support', null)])])],
    ['quote 为数字', inputWith([claim('C1', [cue('support', 1)])])],
    ['quote 为数组', inputWith([claim('C1', [cue('support', ['Q1'])])])],
    ['quote 空串', inputWith([claim('C1', [cue('support', '')])])],
    ['quote 纯空格', inputWith([claim('C1', [cue('support', '   ')])])],
    ['quote 纯换行制表', inputWith([claim('C1', [cue('support', '\t\r\n')])])],
    ['quote 全角空白', inputWith([claim('C1', [cue('support', '\u3000')])])],
    ['basisAt 为 null', inputWith([claim('C1', [{ side: 'support', quote: 'Q1', basisAt: null }])])],
    ['basisAt 为字符串', inputWith([claim('C1', [{ side: 'support', quote: 'Q1', basisAt: 'H1' }])])],
    ['basisAt 为数组', inputWith([claim('C1', [{ side: 'support', quote: 'Q1', basisAt: [] }])])],
    ['basisAt 为数字', inputWith([claim('C1', [{ side: 'support', quote: 'Q1', basisAt: 1 }])])],
    ['basisAt 缺 chapterId', inputWith([claim('C1', [{ side: 'support', quote: 'Q1', basisAt: { revisionId: REV_A } }])])],
    ['basisAt 缺 revisionId', inputWith([claim('C1', [{ side: 'support', quote: 'Q1', basisAt: { chapterId: 'H1' } }])])],
    ['basisAt chapterId 非法', inputWith([claim('C1', [{ side: 'support', quote: 'Q1', basisAt: { chapterId: ' H1', revisionId: REV_A } }])])],
    ['basisAt revisionId 非法', inputWith([claim('C1', [{ side: 'support', quote: 'Q1', basisAt: { chapterId: 'H1', revisionId: 'sha256:bad' } }])])],
    ['basisAt revisionId 大写', inputWith([claim('C1', [{ side: 'support', quote: 'Q1', basisAt: { chapterId: 'H1', revisionId: `sha256:${'A'.repeat(64)}` } }])])],
    ['basisAt 显式 undefined 修订', inputWith([claim('C1', [{ side: 'support', quote: 'Q1', basisAt: { chapterId: 'H1', revisionId: undefined } }])])],
  ];
  for (const [label, input] of badClaims) expectFailure(input, 'invalid', label);

  // 每项 1–8 条线索：0、9 条 invalid；8 条合法且各线索独立（index 0..7）。
  expectFailure(inputWith([claim('C1', [])]), 'invalid', '0 线索');
  const nineCues = Array.from({ length: 9 }, () => cue('support', 'Q1'));
  expectFailure(inputWith([claim('C1', nineCues)]), 'invalid', '9 线索');
  const eightCues = Array.from({ length: 8 }, (_, cueIndex) => cue('support', cueIndex % 2 === 0 ? 'Q1' : 'Q9'));
  const eightOk = expectOk(inputWith([claim('C1', eightCues)]), 1);
  assert.equal(eightOk.rows[0].cues.length, 8);
  assert.deepEqual(eightOk.rows[0].cues.map(entry => entry.index), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(
    eightOk.rows[0].cues.map(entry => entry.match),
    ['unique', 'missing', 'unique', 'missing', 'unique', 'missing', 'unique', 'missing'],
  );

  // 至多 16 项声称：16 项合法；17 项 invalid。
  const claims16 = Array.from({ length: 16 }, (_, claimIndex) => claim(
    `C${claimIndex}`,
    [cue('support', claimIndex === 15 ? 'Q1' : 'Q9')],
  ));
  const claims16Ok = expectOk(inputWith(claims16), 1);
  assert.equal(claims16Ok.rows.length, 16);
  assert.deepEqual(claims16Ok.rows.map(row => row.index), Array.from({ length: 16 }, (_, index) => index));
  assert.equal(claims16Ok.rows[15].cues[0].match, 'unique');
  expectFailure(inputWith([...claims16, claim('C16', [cue('support', 'Q1')])]), 'invalid', '17 声称');
});

/* ------------------------------------------------------------------ */
/* E17 稀疏数组、原型键与畸形输入                                      */
/* ------------------------------------------------------------------ */

test('E17 稀疏数组、原型键、畸形输入不抛异常：稠密与普通对象要求，__proto__ 等按普通编号处理', () => {
  // __proto__/constructor/toString 等只作普通编号值：可作 chapterId、claim id、basisAt，且按精确字符串查表。
  const chapters = [
    chapter('__proto__', REV_A, 'Q1'),
    chapter('constructor', REV_B, 'Q1。Q1。'),
    chapter('hasOwnProperty', REV_C, '无'),
  ];
  const claims = [
    claim('__proto__', [
      cue('support', 'Q1'),
      cue('counter', 'Q1', at('constructor', REV_B)),
      cue('support', 'Q1', at('__proto__', REV_A)),
    ]),
    claim('constructor', [cue('counter', 'Q1', at('hasOwnProperty', REV_C))]),
    claim('toString', [cue('support', 'Q1', at('__proto__', REV_B))]),
  ];
  const result = expectOk(makeInput(chapters, claims), 3);
  assert.deepEqual(result, {
    ok: true,
    rows: [
      {
        index: 0,
        cues: [
          {
            index: 0,
            side: 'support',
            match: 'multiple',
            points: [
              { chapterIndex: 0, offset: 0, line: 1 },
              { chapterIndex: 1, offset: 0, line: 1 },
              { chapterIndex: 1, offset: 3, line: 1 },
            ],
            more: false,
          },
          {
            index: 1,
            side: 'counter',
            match: 'multiple',
            points: [{ chapterIndex: 1, offset: 0, line: 1 }, { chapterIndex: 1, offset: 3, line: 1 }],
            more: false,
          },
          {
            index: 2,
            side: 'support',
            match: 'unique',
            points: [{ chapterIndex: 0, offset: 0, line: 1 }],
            more: false,
          },
        ],
      },
      {
        index: 1,
        cues: [{ index: 0, side: 'counter', match: 'missing', points: [], more: false }],
      },
      {
        index: 2,
        cues: [{ index: 0, side: 'support', match: 'stale', points: [], more: false }],
      },
    ],
  });
  // C1 的未限定线索在 __proto__ 与 constructor 两章合计 3 点；限定 constructor 只给该章两点；
  // C2 限定 hasOwnProperty（该章存在、修订相符但无 Q1）报 missing；C3 限定 __proto__ 但修订不符报 stale。

  // 重复的 __proto__ 编号同样按重复身份 invalid，不因为特殊键名而放行。
  expectFailure(makeInput(
    [chapter('__proto__', REV_A, 'Q1'), chapter('__proto__', REV_B, 'Q2')],
    [claim('C1', [cue('support', 'Q1')])],
  ), 'invalid', '重复 __proto__ 章节');
  expectFailure(makeInput(
    [chapter('H1', REV_A, 'Q1')],
    [claim('__proto__', [cue('support', 'Q1')]), claim('__proto__', [cue('counter', 'Q1')])],
  ), 'invalid', '重复 __proto__ 声称');

  // 稀疏数组：空槽/显式 undefined 都 invalid（chapters/claims/cues 三处）。
  const sparseChapters = [chapter('H1', REV_A, 'Q1')];
  sparseChapters.length = 2;
  expectFailure(makeInput(sparseChapters, [claim('C1', [cue('support', 'Q1')])]), 'invalid', '章节尾部空槽');
  expectFailure(makeInput([, chapter('H1', REV_A, 'Q1')], [claim('C1', [cue('support', 'Q1')])]), 'invalid', '章节前部空槽');
  expectFailure(makeInput(Array(2), [claim('C1', [cue('support', 'Q1')])]), 'invalid', '章节全空槽');
  const sparseClaims = [claim('C1', [cue('support', 'Q1')])];
  sparseClaims.length = 2;
  expectFailure(makeInput([chapter('H1', REV_A, 'Q1')], sparseClaims), 'invalid', '声称空槽');
  const sparseCues = [cue('support', 'Q1')];
  sparseCues.length = 2;
  expectFailure(makeInput([chapter('H1', REV_A, 'Q1')], [claim('C1', sparseCues)]), 'invalid', '线索空槽');
  expectFailure(makeInput([chapter('H1', REV_A, 'Q1')], [claim('C1', [, cue('support', 'Q1')])]), 'invalid', '线索前部空槽');
  expectFailure(makeInput([undefined], []), 'invalid', '章节元素 undefined');
  expectFailure(makeInput([], [undefined]), 'invalid', '声称元素 undefined');
  expectFailure(makeInput([chapter('H1', REV_A, 'Q1')], [claim('C1', [undefined])]), 'invalid', '线索元素 undefined');

  // 数组自身额外属性不在输入契约内：不解读、不影响定位。
  const chaptersWithExtra = [chapter('H1', REV_A, 'Q1')];
  chaptersWithExtra.extra = 'IGNORED-ARRAY-EXTRA';
  const extraArrayOk = expectOk(makeInput(chaptersWithExtra, [claim('C1', [cue('support', 'Q1')])]), 1);
  assert.equal(extraArrayOk.rows[0].cues[0].match, 'unique');

  // 恶意 Proxy、撤销代理、抛错 getter：不抛原生异常，整份 invalid。
  expectFailure(new Proxy({}, { get() { throw new Error('CANARY_GET'); } }), 'invalid', '抛错 Proxy');
  expectFailure(new Proxy({}, { getPrototypeOf() { throw new Error('CANARY_PROTO'); } }), 'invalid', 'getPrototypeOf 抛错 Proxy');
  const { proxy: revoked, revoke } = Proxy.revocable({}, {});
  revoke();
  expectFailure(revoked, 'invalid', '撤销代理');
  expectFailure({ versionId: VERSION, expectedVersionId: VERSION, claims: [], get chapters() { throw new Error('CANARY_CHAPTERS'); } }, 'invalid', 'chapters getter 抛错');
  expectFailure({
    versionId: VERSION,
    expectedVersionId: VERSION,
    chapters: [{ chapterId: 'H1', revisionId: REV_A, get text() { throw new Error('CANARY_TEXT'); } }],
    claims: [],
  }, 'invalid', 'chapter.text getter 抛错');
  expectFailure({
    versionId: VERSION,
    expectedVersionId: VERSION,
    chapters: [chapter('H1', REV_A, 'Q1')],
    claims: [{ id: 'C1', cues: [{ side: 'support', get quote() { throw new Error('CANARY_QUOTE'); } }] }],
  }, 'invalid', 'cue.quote getter 抛错');
  expectFailure({ expectedVersionId: VERSION, chapters: [], claims: [], get versionId() { throw new Error('CANARY_VERSION'); } }, 'invalid', 'versionId getter 抛错');
  expectFailure({
    versionId: VERSION,
    expectedVersionId: VERSION,
    chapters: [chapter('H1', REV_A, 'Q1')],
    claims: [{ id: 'C1', cues: [{ side: 'support', quote: 'Q1', get basisAt() { throw new Error('CANARY_BASIS'); } }] }],
  }, 'invalid', 'basisAt getter 抛错');

  // 未规定的额外字段一律不解读：额外 getter 不应被触发，也不影响成功结果。
  let extraReads = 0;
  const extraInput = {
    versionId: VERSION,
    expectedVersionId: VERSION,
    chapters: [chapter('H1', REV_A, 'Q1')],
    claims: [claim('C1', [cue('support', 'Q1')])],
    get untouched() {
      extraReads += 1;
      throw new Error('CANARY_EXTRA');
    },
  };
  const extraResult = expectOk(extraInput, 1);
  assert.equal(extraResult.rows[0].cues[0].match, 'unique');
  assert.equal(extraReads, 0, '未规定的额外字段不得被解读');
});

/* ------------------------------------------------------------------ */
/* E18 冻结输入、不变性、无缓存与结果独立                              */
/* ------------------------------------------------------------------ */

test('E18 冻结输入、不变性、无缓存、结果独立：不改输入、不串调用、返回新对象', () => {
  const input = makeInput(
    [
      chapter('H1', REV_A, 'P01说：“Q1。”\nP01记下Q1。'),
      chapter('H2', REV_B, 'Q1'),
    ],
    [claim('C1', [cue('support', 'Q1'), cue('counter', 'Q1', at('H2', REV_B))])],
  );
  deepFreeze(input);
  const snapshot = structuredClone(input);

  const expected = {
    ok: true,
    rows: [{
      index: 0,
      cues: [
        {
          index: 0,
          side: 'support',
          match: 'multiple',
          points: [
            { chapterIndex: 0, offset: 6, line: 1 },
            { chapterIndex: 0, offset: 16, line: 2 },
            { chapterIndex: 1, offset: 0, line: 1 },
          ],
          more: false,
        },
        {
          index: 1,
          side: 'counter',
          match: 'unique',
          points: [{ chapterIndex: 1, offset: 0, line: 1 }],
          more: false,
        },
      ],
    }],
  };

  const first = expectOk(input, 2);
  const second = expectOk(input, 2);
  assert.deepEqual(first, expected);
  assert.deepEqual(second, expected);
  assert.deepEqual(input, snapshot, '调用前后输入不得改变');
  assert.equal(Object.isFrozen(input), true);
  assert.equal(Object.isFrozen(input.chapters[0]), true);
  assert.equal(Object.isFrozen(input.claims[0].cues[0]), true);

  // 每次调用返回新结果；结果、行、线索、points 与点对象都不是共享引用。
  assert.notEqual(first, second);
  assert.notEqual(first.rows, second.rows);
  assert.notEqual(first.rows[0], second.rows[0]);
  assert.notEqual(first.rows[0].cues, second.rows[0].cues);
  assert.notEqual(first.rows[0].cues[0], second.rows[0].cues[0]);
  assert.notEqual(first.rows[0].cues[0].points, second.rows[0].cues[0].points);
  assert.notEqual(first.rows[0].cues[0].points[0], second.rows[0].cues[0].points[0]);

  // 改写一次返回不影响输入或后续调用。
  first.rows[0].cues[0].match = 'missing';
  first.rows[0].cues[0].points[0].offset = 999;
  first.rows[0].cues[0].points.push({ chapterIndex: 0, offset: 123, line: 45 });
  first.rows[0].cues.push({ index: 9, side: 'support', match: 'missing', points: [], more: false });
  first.rows.push({ index: 9, cues: [] });
  assert.deepEqual(input, snapshot);
  const third = expectOk(input, 2);
  assert.deepEqual(third, expected);
  assert.deepEqual(second, expected);

  // 不缓存、不跨调用记忆：同一对象改正文后再调，结果随输入变化；恢复后又回到原结果。
  const live = makeInput(
    [chapter('H1', REV_A, 'Q1')],
    [claim('C1', [cue('support', 'Q1')])],
  );
  assert.equal(expectOk(live, 1).rows[0].cues[0].match, 'unique');
  live.chapters[0].text = 'Q2';
  assert.equal(expectOk(live, 1).rows[0].cues[0].match, 'missing');
  live.chapters[0].text = 'Q1';
  assert.equal(expectOk(live, 1).rows[0].cues[0].match, 'unique');

  // 另一份输入不会读到上一份的位置：同引文换偏移，各报各的。
  const other = expectOk(makeInput(
    [chapter('H1', REV_A, '前前Q1')],
    [claim('C1', [cue('support', 'Q1')])],
  ), 1);
  assert.deepEqual(other.rows[0].cues[0].points, [{ chapterIndex: 0, offset: 2, line: 1 }]);
});

/* ------------------------------------------------------------------ */
/* E19 输出白名单与无回显                                              */
/* ------------------------------------------------------------------ */

test('E19 输出白名单与无回显：只回下标/方向/类别/点/more；不回引文、正文、ID、修订、路径或判断', () => {
  const chapters = [
    chapter('SECRET-CHAPTER-1', REV_A, '密文甲：P01把W8交给P02。\n密文乙：Q1出现在这里。'),
  ];
  const claims = [
    claim('CLAIM-SECRET-1', [
      cue('support', 'P01把W8交给P02。'),
      cue('counter', 'Q1出现在这里。'),
      cue('support', '不存在的秘密句S9'),
    ]),
  ];
  const input = {
    versionId: 'VERSION-SECRET-1',
    expectedVersionId: 'VERSION-SECRET-1',
    chapters,
    claims,
  };
  const result = expectOk(input, 1);
  assert.deepEqual(result, {
    ok: true,
    rows: [{
      index: 0,
      cues: [
        { index: 0, side: 'support', match: 'unique', points: [{ chapterIndex: 0, offset: 4, line: 1 }], more: false },
        { index: 1, side: 'counter', match: 'unique', points: [{ chapterIndex: 0, offset: 21, line: 2 }], more: false },
        { index: 2, side: 'support', match: 'missing', points: [], more: false },
      ],
    }],
  });

  // 逐层严格白名单：不出现任何额外键（含 id/claimId/chapterId/revisionId/quote/text/verdict/score/heard 等）。
  const allKeys = new Set();
  const walk = node => {
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    if (node === null || typeof node !== 'object') return;
    for (const key of Object.keys(node)) {
      allKeys.add(key);
      walk(node[key]);
    }
  };
  walk(result);
  assert.deepEqual(
    [...allKeys].sort(),
    ['chapterIndex', 'cues', 'index', 'line', 'match', 'more', 'offset', 'ok', 'points', 'rows', 'side'],
    '成功结果只允许契约列出的键',
  );
  for (const key of ['id', 'claimId', 'chapterId', 'revisionId', 'quote', 'text', 'body', 'verdict', 'score', 'truth', 'heard', 'completed', 'status', 'path', 'message', 'error']) {
    assert.equal(allKeys.has(key), false, `结果不应含键 ${key}`);
  }
  for (const entry of result.rows[0].cues) {
    assert.deepEqual(Object.keys(entry).sort(), CUE_KEYS);
    assert.equal(MATCHES.includes(entry.match), true);
    assert.equal(SIDES.includes(entry.side), true);
    for (const point of entry.points) assert.deepEqual(Object.keys(point).sort(), POINT_KEYS);
  }

  // 无回显：引文、正文、编号、修订号、版本键、路径与判断词都不出现在序列化结果里。
  const serialized = JSON.stringify(result);
  for (const forbidden of [
    'SECRET', 'CLAIM', 'CHAPTER', 'VERSION', 'sha256', 'P01', 'W8', 'P02', 'Q1', 'S9',
    '密文', '交给', '出现', '不存在', 'verdict', 'score', 'truth', 'heard', 'completed', '\\', '/',
  ]) {
    assert.equal(serialized.includes(forbidden), false, `结果不应包含 ${JSON.stringify(forbidden)}`);
  }
  assert.deepEqual(JSON.parse(serialized), result);

  // 结果不引用输入里的任何容器或对象。
  assert.notEqual(result.rows, claims);
  assert.notEqual(result.rows[0], claims[0]);
  assert.notEqual(result.rows[0].cues[0], claims[0].cues[0]);
});

/* ------------------------------------------------------------------ */
/* E20 逐章对照 locatePreviewBasis                                     */
/* ------------------------------------------------------------------ */

test('E20 逐章对照 locatePreviewBasis：限定模式等于该章 Spot 映射，未限定不跨章拼字', () => {
  const chapters = [
    chapter('H0', REV_A, 'T😀\r\n甲甲甲'),
    chapter('H1', REV_B, '一\r\n二\r三\n四'),
    chapter('H2', REV_C, 'Q1。Q1。Q1。Q1。'),
  ];
  const probes = [
    [0, '甲甲'],
    [0, '😀\n甲'],
    [1, '二\n三'],
    [2, 'Q1'],
    [2, 'Q9'],
  ];
  for (const [chapterIndex, quote] of probes) {
    const ch = chapters[chapterIndex];
    const direct = locatePreviewBasis(ch.text, quote);
    const located = expectOk(makeInput(chapters, [
      claim('C1', [cue('support', quote, at(ch.chapterId, ch.revisionId))]),
    ]), chapters.length);
    const expectedPoints = direct.points.map(point => ({ chapterIndex, offset: point.offset, line: point.line }));
    const expectedMatch = direct.points.length === 0 ? 'missing' : direct.points.length === 1 ? 'unique' : 'multiple';
    assert.deepEqual(located.rows[0].cues[0], {
      index: 0,
      side: 'support',
      match: expectedMatch,
      points: expectedPoints,
      more: direct.more,
    }, `限定章 ${ch.chapterId} 的引文 ${JSON.stringify(quote)} 应与原函数 Spot 映射一致`);
  }

  // 未限定：逐章分别定位后按章序合计，与“把正文拼起来”不同。
  const split = [chapter('H0', REV_A, '甲'), chapter('H1', REV_B, '乙'), chapter('H2', REV_C, '甲')];
  const splitResult = expectOk(makeInput(split, [
    claim('C1', [cue('support', '甲'), cue('counter', '甲乙')]),
  ]), 3);
  assert.deepEqual(splitResult, {
    ok: true,
    rows: [{
      index: 0,
      cues: [
        {
          index: 0,
          side: 'support',
          match: 'multiple',
          points: [{ chapterIndex: 0, offset: 0, line: 1 }, { chapterIndex: 2, offset: 0, line: 1 }],
          more: false,
        },
        { index: 1, side: 'counter', match: 'missing', points: [], more: false },
      ],
    }],
  });
  assert.equal('甲乙甲'.includes('甲乙'), true, '拼接正文本可命中；本函数不得跨章拼字');

  // 未限定也逐章对照原函数：两章各 2 个重叠起点（原函数每章都 more:false）；
  // 全域合计 4 个，只留前 3 点（第二章取 offset 0）并标 more。
  const eachTwo = [chapter('H0', REV_A, '甲甲甲'), chapter('H1', REV_B, '甲甲甲')];
  const direct0 = locatePreviewBasis(eachTwo[0].text, '甲甲');
  const direct1 = locatePreviewBasis(eachTwo[1].text, '甲甲');
  assert.deepEqual(direct0, { match: 'multiple', points: [{ offset: 0, line: 1 }, { offset: 1, line: 1 }], more: false });
  assert.deepEqual(direct1, { match: 'multiple', points: [{ offset: 0, line: 1 }, { offset: 1, line: 1 }], more: false });
  const aggregate = expectOk(makeInput(eachTwo, [claim('C1', [cue('support', '甲甲')])]), 2);
  assert.deepEqual(aggregate.rows[0].cues[0], {
    index: 0,
    side: 'support',
    match: 'multiple',
    points: [
      { chapterIndex: 0, offset: 0, line: 1 },
      { chapterIndex: 0, offset: 1, line: 1 },
      { chapterIndex: 1, offset: 0, line: 1 },
    ],
    more: true,
  });
});

/* ------------------------------------------------------------------ */
/* E21 限值边界                                                        */
/* ------------------------------------------------------------------ */

test('E21 限值边界：256 章、16 声称×8 线索可接受；257 章、17 声称、9 线索拒绝', () => {
  // 256 章：仅 H255 含 Q1；16 条声称各 8 条线索（共 128 条 cue）。
  const manyChapters = Array.from({ length: 256 }, (_, index) => chapter(`H${index}`, revOf(index), index === 255 ? 'Q1' : '无'));
  const boundaryClaims = Array.from({ length: 16 }, (_, claimIndex) => claim(
    `C${claimIndex}`,
    Array.from({ length: 8 }, (_, cueIndex) => {
      if (claimIndex === 0 && cueIndex === 7) return cue('support', 'Q1', at('H255', revOf(255)));
      return cue(cueIndex % 2 === 0 ? 'support' : 'counter', cueIndex === 0 ? 'Q1' : `Q9-${claimIndex}-${cueIndex}`);
    }),
  ));
  const boundary = expectOk(makeInput(manyChapters, boundaryClaims), 256);
  assert.equal(boundary.rows.length, 16);
  for (const [rowIndex, row] of boundary.rows.entries()) {
    assert.equal(row.cues.length, 8);
    assert.equal(row.cues[0].match, 'unique');
    assert.deepEqual(row.cues[0].points, [{ chapterIndex: 255, offset: 0, line: 1 }]);
    assert.equal(row.cues[0].more, false);
    for (let cueIndex = 1; cueIndex < 7; cueIndex += 1) {
      assert.equal(row.cues[cueIndex].match, 'missing', `行 ${rowIndex} 线索 ${cueIndex} 应为 missing`);
    }
    if (rowIndex === 0) {
      assert.equal(row.cues[7].match, 'unique');
      assert.equal(row.cues[7].side, 'support');
      assert.deepEqual(row.cues[7].points, [{ chapterIndex: 255, offset: 0, line: 1 }]);
    } else {
      assert.equal(row.cues[7].match, 'missing');
    }
  }

  // 超限一律 invalid：257 章、17 声称、9 线索。
  const tooManyChapters = Array.from({ length: 257 }, (_, index) => chapter(`H${index}`, revOf(index), '无'));
  expectFailure(makeInput(tooManyChapters, [claim('C1', [cue('support', 'Q1')])]), 'invalid', '257 章');
  const seventeenClaims = Array.from({ length: 17 }, (_, claimIndex) => claim(`C${claimIndex}`, [cue('support', 'Q1')]));
  expectFailure(makeInput([chapter('H1', REV_A, 'Q1')], seventeenClaims), 'invalid', '17 声称');
  const nineCues = Array.from({ length: 9 }, () => cue('support', 'Q1'));
  expectFailure(makeInput([chapter('H1', REV_A, 'Q1')], [claim('C1', nineCues)]), 'invalid', '9 线索');
});

test('E22 不解析版本内容，拒绝跨行标识，不能因此交付位置', () => {
  const docs = [chapter('H1', REV_A, 'Q1')];
  const list = [claim('I1', [cue('counter', 'Q1')])];
  for (const key of ['V\t1', 'V\u20281', 'V\u20291', '\u3000V1']) {
    expectFailure(makeInput(docs, list, key), 'invalid', '同一坏键');
    expectFailure(makeInput(docs, list, key, VERSION), 'invalid', '一侧坏键');
  }
  const v = `V-["P 1","D-${'X'.repeat(4096)}"]`;
  const result = expectOk(makeInput(docs, list, v), 1);
  assert.deepEqual(result.rows[0].cues[0].points, [{ chapterIndex: 0, offset: 0, line: 1 }]);
});
