/**
 * E｜同版依据定位：preview-location 的纯函数测试（0.2.44；只用合成编号与合成文本）。
 *
 * 直接导入 ../dist/domain/preview-location.js（分线自测局部编译到专属临时区，不写共享 dist）。
 * 口径：正文不裁边、CRLF/CR 各规范为一个 LF；basisQuote 只 trim 首尾；offset 按 UTF-16、0 起；
 * line 按 LF、1 起；重叠起点计入；最多 3 点，第 4 个出现即 more:true 并停止。
 * 只测定位与输入/结果边界，不新建全文预览、不调用 preview/adopt/render，不读任务附件、盘或网络。
 * 旧辅助 locatePassage 仅作对照：它的版本门禁、上下文窗口、审核/在途字段、引文规范化与不 trim
 * 都不是本函数的新需求；E09 只比共同口径，E10 专门核对刻意不同的两处。
 */

import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import { locatePreviewBasis } from '../dist/domain/preview-location.js';
import { locatePassage } from './support/e-passage-location.mjs';

const SPOT_KEYS = ['match', 'more', 'points'];
const POINT_KEYS = ['line', 'offset'];

/** 与产品 normalizeDraftText 同口径的测试侧换行规范化；只用于独立核对偏移，不替代被测函数。 */
const lf = text => text.replace(/\r\n?/gu, '\n');

/** 结果形状与契约不变量：固定键、合法枚举、最多 3 点、起点严格递增、more 只在给满 3 点时可为真。 */
function assertSpotShape(spot) {
  assert.deepEqual(Object.keys(spot).sort(), SPOT_KEYS);
  assert.equal(['unique', 'multiple', 'missing'].includes(spot.match), true, `match 不在契约集合内：${spot.match}`);
  assert.equal(Array.isArray(spot.points), true);
  assert.equal(spot.points.length <= 3, true, '最多只能返回 3 个起点');
  assert.equal(typeof spot.more, 'boolean');
  assert.equal(spot.match, spot.points.length === 0 ? 'missing' : spot.points.length === 1 ? 'unique' : 'multiple');
  assert.equal(spot.more && spot.points.length !== 3, false, 'more 为真时须已给满前 3 点');
  let previous = -1;
  for (const point of spot.points) {
    assert.deepEqual(Object.keys(point).sort(), POINT_KEYS);
    assert.equal(Number.isInteger(point.offset) && point.offset >= 0, true, 'offset 须为 0 起整数');
    assert.equal(Number.isInteger(point.line) && point.line >= 1, true, 'line 须为 1 起整数');
    assert.equal(point.offset > previous, true, '起点须按正文顺序严格递增');
    previous = point.offset;
  }
  return spot;
}

/** 每次调用都核对形状；断言失败时保留实际值便于定位。 */
function locate(text, basisQuote) {
  return assertSpotShape(locatePreviewBasis(text, basisQuote));
}

/* ------------------------------------------------------------------ */
/* E01 首尾与空白：引文只 trim 首尾、正文不裁边、空白引文一律 missing   */
/* ------------------------------------------------------------------ */

test('E01 首尾与空白：引文只 trim 首尾，正文不裁边，空白引文不得当全稿命中', () => {
  const paddedText = '  甲合上本子。  ';
  assert.equal(paddedText.indexOf('合上本子。'), 3);
  assert.equal(paddedText.trim().indexOf('合上本子。'), 1);

  // 引文首尾的空格、制表符、换行被 trim；正文首尾空格保留，所以 offset 是 3 而不是裁边后的 1。
  const padded = locate(paddedText, ' \t合上本子。\r\n ');
  assert.deepEqual(padded, { match: 'unique', points: [{ offset: 3, line: 1 }], more: false });
  assert.notEqual(padded.points[0].offset, 1, '正文不得裁边后再报偏移');
  // 全角空格同样只 trim 首尾，不进入字面匹配。
  assert.deepEqual(locate(paddedText, '\u3000合上本子。\u3000'), padded);

  // 正文首尾的换行不裁边；引文首尾换行被 trim 后命中原位（offset 1、第 2 行）。
  assert.deepEqual(locate('\n甲。\n', '甲。'), { match: 'unique', points: [{ offset: 1, line: 2 }], more: false });
  assert.deepEqual(locate('\n甲。\n', '\n甲。\n'), { match: 'unique', points: [{ offset: 1, line: 2 }], more: false });

  // 引文内部空白既不 trim 也不合并：首尾空格被去掉后可命中，内部多一个空格就不命中。
  assert.deepEqual(locate('甲 取牌 乙', ' 取牌 '), { match: 'unique', points: [{ offset: 2, line: 1 }], more: false });
  assert.deepEqual(locate('甲取牌乙', '取 牌'), { match: 'missing', points: [], more: false });

  // 空、纯空白引文一律 missing：不得把空串或空白当成每个位置都命中（尤其 0），也不得退回全稿。
  for (const blank of ['', ' ', '\t\r\n', '\u3000', '\u3000 \n']) {
    assert.deepEqual(locate('甲乙丙', blank), { match: 'missing', points: [], more: false });
    assert.deepEqual(locate('', blank), { match: 'missing', points: [], more: false });
  }
  assert.deepEqual(locate('甲   乙', '   '), { match: 'missing', points: [], more: false });
  assert.deepEqual(locate('   \r\n\t', '甲'), { match: 'missing', points: [], more: false });
  assert.deepEqual(locate('', '甲'), { match: 'missing', points: [], more: false });
});

/* ------------------------------------------------------------------ */
/* E02 换行口径：CRLF/CR 各一个 LF；跨行 LF 精确匹配；原始 CRLF 引文不匹配 */
/* ------------------------------------------------------------------ */

test('E02 换行口径：CRLF 与 CR 各规范为一个 LF，跨行 LF 精确匹配，原始 CRLF 引文不匹配', () => {
  const mixed = '一\r\n二\r三\n四';
  assert.equal(mixed.length, 8);
  assert.equal(lf(mixed), '一\n二\n三\n四');
  assert.equal(lf(mixed).length, 7);
  assert.equal(mixed.indexOf('二\n三'), -1, '原始文本的跨行是 CRLF/CR，不含 LF 跨行');
  assert.deepEqual(locate(mixed, '二\n三'), { match: 'unique', points: [{ offset: 2, line: 2 }], more: false });

  // 单独的 CR 也只规范成一个 LF；不删除其他字符。
  assert.deepEqual(locate('A\rB', 'A\nB'), { match: 'unique', points: [{ offset: 0, line: 1 }], more: false });

  // 空行也计数（连续 LF 各占一行）；多行引用取起始行。
  const blankLines = '甲\n\n乙\n\n\n丙';
  assert.deepEqual(locate(blankLines, '乙'), { match: 'unique', points: [{ offset: 3, line: 3 }], more: false });
  assert.deepEqual(locate(blankLines, '丙'), { match: 'unique', points: [{ offset: 7, line: 6 }], more: false });
  assert.deepEqual(locate(blankLines, '乙\n\n\n丙'), { match: 'unique', points: [{ offset: 3, line: 3 }], more: false });

  // 跨行引文：正文换行规范为 LF 后精确匹配；起点在第二行，行号按起始行计。
  const dialogue = 'P01说：\n“走。”\nP02听。';
  assert.equal(dialogue.indexOf('“走。”\nP02'), 6);
  assert.deepEqual(locate(dialogue, '“走。”\nP02'), { match: 'unique', points: [{ offset: 6, line: 2 }], more: false });

  // 原始 CRLF 引文：内部换行不转换。即使正文原本也用 CRLF，规范化后的正文里也没有 CRLF 引文。
  const crlfText = 'P05取牌\r\nP05放牌';
  assert.equal(crlfText.indexOf('取牌\r\nP05'), 3);
  assert.equal(lf(crlfText).indexOf('取牌\r\nP05'), -1);
  assert.equal(lf(crlfText).indexOf('取牌\nP05'), 3);
  assert.deepEqual(locate(crlfText, '取牌\nP05'), { match: 'unique', points: [{ offset: 3, line: 1 }], more: false });
  assert.deepEqual(locate(crlfText, '取牌\r\nP05'), { match: 'missing', points: [], more: false });
  assert.deepEqual(locate(crlfText, '取牌\rP05'), { match: 'missing', points: [], more: false });
  // 引文首尾的 CRLF 会被 trim 掉，内部换行不动：仅内部为 LF 的引文命中，内部为 CRLF 的不命中。
  assert.deepEqual(locate(crlfText, '\r\n取牌\nP05\r\n'), { match: 'unique', points: [{ offset: 3, line: 1 }], more: false });
  assert.deepEqual(locate(crlfText, '\r\n取牌\r\nP05\r\n'), { match: 'missing', points: [], more: false });
});

/* ------------------------------------------------------------------ */
/* E03 表情与 CRLF 重叠：offset 按 UTF-16、line 按 LF，重叠起点计入      */
/* ------------------------------------------------------------------ */

test('E03 表情与 CRLF 重叠：offset 按 UTF-16、line 按 LF 计，重叠起点都计入', () => {
  const text = 'T😀\r\n甲甲甲';
  const normalized = lf(text);
  assert.equal(text.length, 8);
  assert.equal(normalized.length, 7);
  assert.equal(normalized, 'T😀\n甲甲甲');
  assert.equal(Array.from(normalized).indexOf('甲'), 3, '按码点计首处是 3');
  assert.equal(normalized.indexOf('甲甲'), 4, '按 JS UTF-16 计首处是 4');
  assert.equal(text.indexOf('甲甲'), 5, '原始 CRLF 文本里是 5');
  assert.equal(text.indexOf('甲甲') - normalized.indexOf('甲甲'), 1, 'CRLF 规范成一个 LF 后少一个单元');

  // 表情占 2 个 UTF-16 单元、换行占 1 个；'甲甲甲' 内重叠起点 4、5 都计数，行号都是第 2 行。
  const result = locate(text, '甲甲');
  assert.deepEqual(result, {
    match: 'multiple',
    points: [{ offset: 4, line: 2 }, { offset: 5, line: 2 }],
    more: false,
  });
  assert.equal(result.points[0].offset, 4, 'offset 按规范化后 UTF-16 计，不是原始 5，也不是码点 3');
  assert.equal(result.points.length, 2, '重叠起点不得被去重或只计不重叠的一处');

  // 引文跨表情与换行：表情占 2 单元、换行 1 单元；起点 1、行号 1。
  const emojiSpan = locate(text, '😀\n甲');
  assert.deepEqual(emojiSpan, { match: 'unique', points: [{ offset: 1, line: 1 }], more: false });
  assert.equal(normalized.slice(1, 5), '😀\n甲', '起点 1 到 4：表情 2 单元、换行 1 单元、甲 1 单元');
});

/* ------------------------------------------------------------------ */
/* E04 编号示例 positions 两组预期                                      */
/* ------------------------------------------------------------------ */

test('E04 编号示例 positions 两组预期：重叠起点 4/5 行 2；超过三处只给前 3 点并标 more', () => {
  // 合成编号示例的两组定位输入与预期（内联常量，不读取任务附件或任何外部路径）。
  const positions = [
    { text: 'T😀\r\n甲甲甲', basisQuote: '甲甲', offsets: [4, 5], lines: [2, 2], more: false, match: 'multiple' },
    { text: '甲甲甲甲甲', basisQuote: '甲甲', offsets: [0, 1, 2], lines: [1, 1, 1], more: true, match: 'multiple' },
  ];
  for (const item of positions) {
    const result = locate(item.text, item.basisQuote);
    assert.deepEqual(result, {
      match: item.match,
      points: item.offsets.map((offset, index) => ({ offset, line: item.lines[index] })),
      more: item.more,
    });
    assert.deepEqual(result.points.map(point => point.offset), item.offsets);
    assert.deepEqual(result.points.map(point => point.line), item.lines);
    assert.equal(result.more, item.more);
  }

  // 同一合成编号示例正文里的三条依据原句：跨 CRLF、表情与空行，定位值按同一口径。
  const numbered = '序😀\r\nP01想说“Q6换柜”，但没有开口。\r\nP02不在门口。\r\nP01答应：“把K7送去。”\r\n\r\nP02接过K7。';
  assert.equal(numbered.length, 61);
  assert.equal(lf(numbered).length, 56);
  assert.deepEqual(locate(numbered, 'P01想说“Q6换柜”，但没有开口。'), {
    match: 'unique',
    points: [{ offset: 4, line: 2 }],
    more: false,
  });
  assert.deepEqual(locate(numbered, '把K7送去。'), {
    match: 'unique',
    points: [{ offset: 39, line: 4 }],
    more: false,
  });
  assert.deepEqual(locate(numbered, 'P02接过K7。'), {
    match: 'unique',
    points: [{ offset: 48, line: 6 }],
    more: false,
  });
});

/* ------------------------------------------------------------------ */
/* E05 同段不同位置与多处：不默认第一处，重叠计入，1/2/3 次边界          */
/* ------------------------------------------------------------------ */

test('E05 同段不同位置与多处：不默认第一处，重叠起点也计数，1/2/3 次边界正确', () => {
  // 同一段里同一句出现两次：两处 offset 都给出，不只取第一处。
  const sameParagraph = 'P01合上本子。P02合上本子。';
  assert.equal(sameParagraph.indexOf('合上本子。', 4), 11);
  const sameSpot = locate(sameParagraph, '合上本子。');
  assert.deepEqual(sameSpot, {
    match: 'multiple',
    points: [{ offset: 3, line: 1 }, { offset: 11, line: 1 }],
    more: false,
  });
  assert.equal(sameSpot.points.length, 2, '两处都给出，不选定第一处');

  // 同一句落在不同行：行号分别按 LF 计。
  assert.deepEqual(locate('P01合上本子。\nP02合上本子。', '合上本子。'), {
    match: 'multiple',
    points: [{ offset: 3, line: 1 }, { offset: 12, line: 2 }],
    more: false,
  });

  // 重叠起点计入：'甲乙甲' 在 '甲乙甲乙甲' 的 0、2 两处都命中，不能按不重叠只算 0。
  const overlapText = '甲乙甲乙甲';
  assert.equal(overlapText.indexOf('甲乙甲', 1), 2);
  assert.deepEqual(locate(overlapText, '甲乙甲'), {
    match: 'multiple',
    points: [{ offset: 0, line: 1 }, { offset: 2, line: 1 }],
    more: false,
  });

  // 1 次 unique；2 次 multiple；恰好 3 次 multiple 且 more 为 false（未出现第 4 个）。
  assert.deepEqual(locate('甲甲', '甲甲'), { match: 'unique', points: [{ offset: 0, line: 1 }], more: false });
  assert.deepEqual(locate('甲乙丙甲', '甲'), {
    match: 'multiple',
    points: [{ offset: 0, line: 1 }, { offset: 3, line: 1 }],
    more: false,
  });
  assert.deepEqual(locate('AAAAA', 'AAA'), {
    match: 'multiple',
    points: [{ offset: 0, line: 1 }, { offset: 1, line: 1 }, { offset: 2, line: 1 }],
    more: false,
  });
});

/* ------------------------------------------------------------------ */
/* E06 超过三处与 400000 单元密集稿：前 3 点 + more；性能与结果          */
/* ------------------------------------------------------------------ */

test('E06 超过三处与 400000 单元密集稿：只给前 3 点并标 more，不枚举全部命中', () => {
  // 第 4 个出现即 more:true 并停止：只返回前 3 点，不返回第 4 点。
  const six = '甲甲甲甲甲甲';
  assert.equal(six.indexOf('甲甲', 3), 3, '第 4 个起点确实存在');
  const sixSpot = locate(six, '甲甲');
  assert.deepEqual(sixSpot, {
    match: 'multiple',
    points: [{ offset: 0, line: 1 }, { offset: 1, line: 1 }, { offset: 2, line: 1 }],
    more: true,
  });
  assert.equal(sixSpot.points.length, 3);

  // 恰好 4 次与 5 次：都只给前 3 点并标 more，第 4 点及其后的行号不再计算或返回。
  for (const [text, quote] of [['AAAAA', 'AA'], ['AAAAAA', 'AA']]) {
    assert.deepEqual(locate(text, quote), {
      match: 'multiple',
      points: [{ offset: 0, line: 1 }, { offset: 1, line: 1 }, { offset: 2, line: 1 }],
      more: true,
    });
  }

  // 多处跨行：前 3 点的行号按各自起点计，第 4 处在第 4 行但只体现为 more。
  assert.deepEqual(locate('甲甲\n甲甲\n甲甲\n甲甲', '甲甲'), {
    match: 'multiple',
    points: [{ offset: 0, line: 1 }, { offset: 3, line: 2 }, { offset: 6, line: 3 }],
    more: true,
  });

  // 400000 单元密集稿：几乎每个起点都命中；只取前 3 点 + more。时间上限很宽松，只防退化实现。
  const dense = '甲'.repeat(400_000);
  assert.equal(dense.length, 400_000);
  const denseStarted = performance.now();
  const denseSpot = locatePreviewBasis(dense, '甲甲');
  const denseElapsed = performance.now() - denseStarted;
  assertSpotShape(denseSpot);
  assert.equal(dense.indexOf('甲甲', 3), 3);
  assert.deepEqual(denseSpot, {
    match: 'multiple',
    points: [{ offset: 0, line: 1 }, { offset: 1, line: 1 }, { offset: 2, line: 1 }],
    more: true,
  });
  assert.equal(denseElapsed < 2000, true, `400000 单元密集稿定位耗时 ${denseElapsed.toFixed(1)}ms，超过宽松上限`);

  // 400000 单元远端命中：第 3001 行的行号须一次扫描到位，不能按命中反复切稿或漏计换行。
  const deep = ('甲'.repeat(99) + '\n').repeat(3000) + '乙乙' + ('甲'.repeat(99) + '\n').repeat(999) + '甲'.repeat(98);
  assert.equal(deep.length, 400_000);
  const deepStarted = performance.now();
  const deepSpot = locatePreviewBasis(deep, '乙乙');
  const deepElapsed = performance.now() - deepStarted;
  assertSpotShape(deepSpot);
  assert.equal(deep.indexOf('乙乙', 300_001), -1);
  assert.deepEqual(deepSpot, { match: 'unique', points: [{ offset: 300_000, line: 3001 }], more: false });
  assert.equal(deepElapsed < 2000, true, `400000 单元远端定位耗时 ${deepElapsed.toFixed(1)}ms，超过宽松上限`);
});

/* ------------------------------------------------------------------ */
/* E07 缺失：字面不符、跨版、空白与超长引文都 missing，不近似补值        */
/* ------------------------------------------------------------------ */

test('E07 缺失：字面不符、跨版、空白与超长引文都返回 missing，不用近似位置补值', () => {
  const missing = { match: 'missing', points: [], more: false };
  const text = 'P01合上本子。';
  // 大小写、标点、单字、内部空白、额外文字都是字面不符，不做语义、模糊或简繁匹配。
  for (const quote of ['p01合上本子。', 'P01合上本子！', 'P01合上本字。', 'P01合上 本子。', 'P01合上本子。P02', '合上本子。\nP02']) {
    assert.deepEqual(locate(text, quote), missing, `不应定位：${quote}`);
  }
  // 引文比正文长，或正文与引文完全不同。
  assert.deepEqual(locate(text, 'P01合上本子。P02合上本子。'), missing);
  assert.deepEqual(locate('完全不同的正文。', '合上本子。'), missing);

  // 缺失时不得退回到第一处或 offset 0；即使正文别处有相同片段也不补值。
  const noFallback = locate('P01合上本子。P02合上本子。', '合上窗子。');
  assert.deepEqual(noFallback, missing);
  assert.equal('offset' in noFallback, false);

  // 空白引文、空正文、纯空白正文（再次独立核对）。
  assert.deepEqual(locate(text, '   \n\t'), missing);
  assert.deepEqual(locate('', '合上本子。'), missing);
  assert.deepEqual(locate('   ', '合上本子。'), missing);
});

/* ------------------------------------------------------------------ */
/* E08 版本与输入独立性：各版各自定位、冻结输入不改写、返回不串值、不泄漏 */
/* ------------------------------------------------------------------ */

test('E08 版本与输入独立性：同一引文只在传入的正文里定位，冻结输入不改写、重复调用不串值', () => {
  const quote = 'P01带走W8。';
  const v1 = 'P01带走W8。\n\nP01把W8留在门后。';
  const v2 = 'P01把W8交给P02。\n\nP01带走W8。';
  const v3 = 'P01把W8交给P02。\n\nP01把W8留在门后。';
  const snapshot = [v1, v2, v3, quote];

  // 同一句在 V1 起始行、在 V2 第三行：各按自己的正文定位，不按另一版补值，也不硬选第一处。
  const v2First = locate(v2, quote);
  assert.deepEqual(v2First, { match: 'unique', points: [{ offset: 14, line: 3 }], more: false });
  const v1Next = locate(v1, quote);
  assert.deepEqual(v1Next, { match: 'unique', points: [{ offset: 0, line: 1 }], more: false });
  assert.notEqual(v1Next.points[0].offset, v2First.points[0].offset);
  // 同一引文在 V3 完全不存在：即使刚在 V1/V2 定位过，也返回 missing，不按别版位置补值。
  assert.deepEqual(locate(v3, quote), { match: 'missing', points: [], more: false });

  // 冻结输入对象与字符串常量调用前后不变；函数只有两个字符串参数，不接收版本 ID、路径或演员等上下文。
  const frozenInput = Object.freeze({ text: v2, basisQuote: quote });
  assert.equal(locatePreviewBasis(frozenInput.text, frozenInput.basisQuote).points[0].offset, 14);
  assert.equal(Object.isFrozen(frozenInput), true);
  assert.deepEqual([frozenInput.text, frozenInput.basisQuote], [v2, quote]);
  assert.deepEqual([v1, v2, v3, quote], snapshot);

  // 结果对象与 points 每次新建：改写一次返回不污染后续调用（无全局缓存、无共享数组）。
  const first = locate(v1, quote);
  const second = locate(v1, quote);
  assert.deepEqual(second, first);
  assert.notEqual(second, first);
  assert.notEqual(second.points, first.points);
  assert.notEqual(second.points[0], first.points[0]);
  first.match = 'missing';
  first.more = true;
  first.points[0].offset = 999;
  first.points.push({ offset: 123, line: 45 });
  const fresh = locate(v1, quote);
  assert.deepEqual(fresh, { match: 'unique', points: [{ offset: 0, line: 1 }], more: false });
  assert.deepEqual([v1, v2, v3, quote], snapshot, '返回结果被改写后，输入仍未被改写');

  // 结果只含枚举/数值/布尔：不输出正文、前后文、路径、词条、版本或额外对象字段。
  assert.deepEqual(Object.keys(fresh).sort(), SPOT_KEYS);
  assert.deepEqual(Object.keys(fresh.points[0]).sort(), POINT_KEYS);
  const serialized = JSON.stringify(fresh);
  for (const fragment of ['P01', 'W8', '门后', '留在', '\\', '/', 'version', 'path', 'hits', 'before', 'after']) {
    assert.equal(serialized.includes(fragment), false, `结果不应包含 ${JSON.stringify(fragment)}`);
  }
  assert.deepEqual(JSON.parse(serialized), fresh);
});

/* ------------------------------------------------------------------ */
/* E09 旧辅助对照（相同口径）：LF 规范与重叠计数一致，仅比较定位值       */
/* ------------------------------------------------------------------ */

test('E09 旧辅助对照（相同口径）：LF 规范与重叠计数一致，仅比较定位值', async () => {
  // 旧辅助 locatePassage 的版本门禁、上下文窗口、审核/在途字段不是新需求；这里只对照共同口径的定位结果。
  const crlfText = 'P05取牌\r\nP05放牌';
  const lfQuote = '取牌\nP05';
  const oldSpan = await locatePassage({ versionId: 'E-OLD-1', expectedVersionId: 'E-OLD-1', text: crlfText, quote: lfQuote });
  const newSpan = locate(crlfText, lfQuote);
  assert.equal(oldSpan.location, 'unique');
  assert.equal(oldSpan.hits.length, 1);
  assert.equal(oldSpan.hits[0].offset, 3);
  assert.deepEqual(newSpan, { match: 'unique', points: [{ offset: 3, line: 1 }], more: false });
  assert.equal(oldSpan.hits[0].offset, newSpan.points[0].offset, '两边都把 CRLF 正文规范为 LF 后定位');

  // 重叠命中：旧辅助按重叠起点列出 4、5 两处；新函数同样计 4、5 两处并判 multiple。
  const overlapText = 'A😀\r\n叠叠叠';
  const overlapQuote = '叠叠';
  const oldOverlap = await locatePassage({ versionId: 'E-OLD-1', expectedVersionId: 'E-OLD-1', text: overlapText, quote: overlapQuote });
  const newOverlap = locate(overlapText, overlapQuote);
  assert.equal(oldOverlap.location, 'multiple');
  assert.deepEqual(oldOverlap.hits.map(hit => hit.offset), [4, 5]);
  assert.deepEqual(newOverlap, {
    match: 'multiple',
    points: [{ offset: 4, line: 2 }, { offset: 5, line: 2 }],
    more: false,
  });
  assert.deepEqual(newOverlap.points.map(point => point.offset), oldOverlap.hits.map(hit => hit.offset));

  // 旧辅助额外给出上下文窗口与版本、审核字段；新函数只给 match/points/more，不沿用窗口、版本门禁或审核字段。
  assert.deepEqual(Object.keys(newOverlap).sort(), SPOT_KEYS);
  for (const key of ['hits', 'versionId', 'ordinary', 'inflight', 'before', 'after']) {
    assert.equal(key in newOverlap, false, `新结果不应包含旧辅助字段 ${key}`);
  }
});

/* ------------------------------------------------------------------ */
/* E10 旧辅助对照（刻意不同）：不 trim 与规范化引文 vs 只 trim 且不动内部换行 */
/* ------------------------------------------------------------------ */

test('E10 旧辅助对照（刻意不同）：旧辅助不 trim 且规范化引文，新函数只 trim 首尾、不转换引文内部换行', async () => {
  // 引文带首尾空白：旧辅助按未 trim 的 ' 取牌 ' 定位到原始空格处 offset 3；
  // 新函数只 trim 首尾成 '取牌'，再在正文里定位到 offset 4。旧结果不是新需求。
  const spacedText = 'P04 取牌 \nP04 放牌。';
  const spacedQuote = ' 取牌 ';
  const oldSpaced = await locatePassage({ versionId: 'E-OLD-2', expectedVersionId: 'E-OLD-2', text: spacedText, quote: spacedQuote });
  const newSpaced = locate(spacedText, spacedQuote);
  assert.equal(oldSpaced.location, 'unique');
  assert.equal(oldSpaced.hits[0].offset, 3);
  assert.equal(oldSpaced.hits[0].quote, ' 取牌 ', '旧辅助不 trim，匹配的是含首尾空格的引文');
  assert.equal(spacedText.indexOf('取牌'), 4);
  assert.deepEqual(newSpaced, { match: 'unique', points: [{ offset: 4, line: 1 }], more: false });
  assert.notEqual(oldSpaced.hits[0].offset, newSpaced.points[0].offset, '新函数只 trim 引文首尾，不沿用旧辅助的不 trim 偏移');

  // 引文内部是 CRLF：旧辅助把引文也规范为 LF，故唯一命中 offset 3；
  // 新函数只规范正文、引文内部 CRLF 保留，故 missing。旧结果不是新需求。
  const crlfText = 'P05取牌\r\nP05放牌';
  const crlfQuote = '取牌\r\nP05';
  const oldCrlf = await locatePassage({ versionId: 'E-OLD-2', expectedVersionId: 'E-OLD-2', text: crlfText, quote: crlfQuote });
  const newCrlf = locate(crlfText, crlfQuote);
  assert.equal(oldCrlf.location, 'unique');
  assert.equal(oldCrlf.hits[0].offset, 3);
  assert.equal(oldCrlf.hits[0].quote, '取牌\nP05', '旧辅助规范化了引文内部换行');
  assert.deepEqual(newCrlf, { match: 'missing', points: [], more: false });
  assert.notEqual(oldCrlf.location, newCrlf.match, '新函数不把引文内部 CRLF 转成 LF，与旧辅助刻意不同');

  // 新函数按字面同口径定位，不输出旧辅助的窗口、前后文、版本或审核字段，也不新建全文预览。
  for (const key of ['before', 'after', 'quote', 'hits', 'versionId', 'ordinary', 'inflight']) {
    assert.equal(key in newSpaced.points[0], false, `新起点不应包含旧字段 ${key}`);
    assert.equal(key in newSpaced, false, `新结果不应包含旧字段 ${key}`);
  }
});
