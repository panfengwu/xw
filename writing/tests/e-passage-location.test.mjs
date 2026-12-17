/**
 * E｜原文核对：同一句话出现多次，怎样把上下文交还主笔（离线核证，不改产品）。
 *
 * 真实入口（只读 writing/dist）：
 * - domain/continuation.js 的 validateReview：普通审核，当前稿、pass、一条 advisory、非空 note；
 * - domain/continuation.js 的 parseTrialInflightInput：把同一引文当作试读在途候选原句；
 * - domain/plotlines.js 的 findPlotlineParagraphs：按词取回已采用正文段落（E02、E04 对照）。
 * 测试辅助：./support/e-passage-location.mjs 的 locatePassage。location/hits 是辅助自建的只读窗口，
 * 不声称普通审核做过唯一定位，也不认证真实文件；外层版本比较只限本测试给出的两个标识。
 *
 * 三层口径：
 * 1. 产品已有结果：validateReview / parseTrialInflightInput / findPlotlineParagraphs 的真实返回；
 * 2. 自建窗口增量：locatePassage 的 location、hits（偏移与前后各至多 160 个 UTF-16 单元，不拆代理对）；
 * 3. 仍需主笔判断：哪一处是原意、“它”是否同物、短引能否支撑判断、相邻段是否足以认定听闻/兑现。
 *
 * 全部材料为合成编号常量，不读取任务目录、不写盘、不联网、不引用机器路径、不改任何产品文件。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseTrialInflightInput, validateReview } from '../dist/domain/continuation.js';
import { findPlotlineParagraphs } from '../dist/domain/plotlines.js';
import { locatePassage } from './support/e-passage-location.mjs';

const LOCATIONS = ['unique', 'multiple', 'missing', 'version_mismatch'];
const RESULT_KEYS = ['hits', 'inflight', 'location', 'ordinary', 'versionId'];
const HIT_KEYS = ['after', 'before', 'offset', 'quote'];
const WINDOW_LIMIT = 160;

const lf = text => text.replace(/\r\n?/gu, '\n');

function hasLoneSurrogate(value) {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      index += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

/** 安全摘要：只含编号、真实入口、程序观察值、是否只能由人判定；不输出材料原文、不递归展开。 */
function obs(id, scope, entries, observed, humanOnly, humanJudgment) {
  console.log('OBS', JSON.stringify({ id, scope, entries, observed, humanOnly, humanJudgment }));
}

function assertResultShape(result) {
  assert.deepEqual(Object.keys(result).sort(), RESULT_KEYS);
  assert.equal(LOCATIONS.includes(result.location), true, `location 不在契约集合内：${result.location}`);
  assert.equal(Array.isArray(result.hits), true);
  for (const hit of result.hits) {
    assert.deepEqual(Object.keys(hit).sort(), HIT_KEYS);
    assert.equal(Number.isInteger(hit.offset) && hit.offset >= 0, true);
    assert.equal(typeof hit.before, 'string');
    assert.equal(typeof hit.quote, 'string');
    assert.equal(typeof hit.after, 'string');
  }
  assert.equal(result.ordinary === null || typeof result.ordinary === 'string', true);
  assert.equal(result.inflight === null || typeof result.inflight === 'string', true);
}

/** 单对象、await 调用；输入冻结后交给辅助，防止被改；结果形状固定，不含额外解释字段。 */
async function probe(input) {
  const snapshot = structuredClone(input);
  Object.freeze(input);
  const result = await locatePassage(input);
  assert.deepEqual(input, snapshot, 'locatePassage 不得修改输入对象');
  assertResultShape(result);
  return result;
}

function currentDraft(text) {
  return {
    draftId: 'e05-current-draft',
    continuationId: 'e05-continuation',
    version: 1,
    text: lf(text),
    textSha256: 'synthetic-draft-record-not-a-content-hash',
    frozenAt: '2000-01-01T00:00:00.000Z',
  };
}

/* ------------------------------------------------------------------ */
/* 合成编号夹具（本组自带的常量，不依赖任务目录）                       */
/* ------------------------------------------------------------------ */

// E01：同句两处，主语不同。
const TWICE_TEXT = 'P01取下了标牌。\nP02换班。\nP03取下了标牌。';
const TWICE_QUOTE = '取下了标牌';

// E02：同版相邻两段，后段以“它”回指 W8。
const IMPLICIT_TEXT = 'P01带走W8。\n\nP01又折回，把它放到桌角。';
const EXPLICIT_TEXT = 'P01带走W8。\n\nP01又折回，把W8放到桌角。';
const ITEM_TERM = 'W8';
const FIRST_MENTION = 'P01带走W8。';
const PRONOUN = '它';

// E03：同句同偏移，换版后后文不同。
const V1_TEXT = 'P01带走W8。\n\nP01把W8留在门后。';
const V2_TEXT = 'P01带走W8。\n\nP01把W8交给P02。';

// E04：CRLF、代理对、重叠命中与窗口边缘。
const OVERLAP_TEXT = 'A😀\r\n叠叠叠';
const OVERLAP_QUOTE = '叠叠';
const SPACED_TEXT = 'P04 取牌 \nP04 放牌。';
const SPACED_QUOTE = ' 取牌 ';
const CRLF_QUOTE_TEXT = 'P05取牌\r\nP05放牌';
const CRLF_SPAN_QUOTE = '取牌\r\nP05';
const EDGE_TEXT = `${'a'.repeat(159)}😀${'a'.repeat(159)}取牌${'a'.repeat(159)}😀${'a'.repeat(159)}`;
const EDGE_QUOTE = '取牌';

// E05：同一短引搭配两种解释；另有完整原段、不存在引文与畸形输入。
const INTERPRET_TEXT = 'P01把纸条压在灯下。\n\nP05说：“Q52先放桌上。”\n\nP02把Q52收进抽屉。';
const INTERPRET_SHORT = 'Q52先放桌上';
const INTERPRET_FULL = 'P05说：“Q52先放桌上。”';
const INTERPRET_MISSING = 'Q52已经烧掉';
const INTERPRET_NOTES = ['理解为临时放置，稍后收回。', '理解为永久转交，不再收回。'];

// E06：C 的同一片段（及依据短句）在“不在场/当面听清”两个版本；D 的两种依据在 early/done 两版。
const C_FRAGMENT = 'Q71改放七号格';
const C_BASIS = 'P01说：“Q71改放七号格。”';
const C_TEXT_RANGE = 'P01说：“Q71改放七号格。”P02已在另一栋楼里。';
const C_TEXT_HEARD = 'P01说：“Q71改放七号格。”P02当面听清了。';
const C_QUALIFIER = 'P02其实戴着耳塞，只看见了P01的嘴在动。';
const C_FILLER = 'P03把灯芯剪短，又把门闩插好。'.repeat(12);
const C_TEXT_FAR = `${C_TEXT_HEARD}\n\n${C_FILLER}\n\n${C_QUALIFIER}`;

const D_OPEN_BASIS = '我把Z17样卡交给你。';
const D_DELIVERY_BASIS = 'P01递出了Z17样卡，P02接过。';
const D_TEXT_EARLY = 'P01答应P02：“我把Z17样卡交给你。”';
const D_TEXT_DONE = `${D_TEXT_EARLY}\n\n${D_DELIVERY_BASIS}`;

/* ------------------------------------------------------------------ */
/* E01 同句两处：普通审核与在途标注分别观察，两处上下文分别保留        */
/* ------------------------------------------------------------------ */

test('E01 同句两处：普通审核通过、在途标注判重，两处上下文与主语分别保留，不默认第一条或最后一条', async () => {
  const input = { versionId: 'V1', expectedVersionId: 'V1', text: TWICE_TEXT, quote: TWICE_QUOTE };
  const result = await probe(input);
  assert.equal(result.versionId, 'V1');
  assert.equal(result.location, 'multiple');
  // 两条真实产品检查分开：普通审核只验原句可找到；在途标注要求唯一，重叠/多处都判重。
  assert.equal(result.ordinary, 'pass');
  assert.equal(result.inflight, 'trial_inflight_ambiguous');
  assert.equal(result.hits.length, 2);
  const offsets = result.hits.map(hit => hit.offset);
  assert.deepEqual(offsets, [3, 20]);
  // 两处不同主语分别列在各自窗口里，两处都返回，没有默认取第一条或最后一条。
  assert.equal(result.hits[0].before, 'P01');
  assert.equal(result.hits[1].before.endsWith('P03'), true);
  assert.equal(result.hits[0].before.includes('P03'), false);
  assert.equal(result.hits[1].before.includes('P01'), true, '第二处窗口仍保留前文，未丢上下文');
  assert.equal(result.hits[0].after.includes('P03取下了标牌'), true, '第一处窗口也保留后一处出现，不做截断选择');
  assert.equal(result.hits.every(hit => hit.quote === TWICE_QUOTE), true);
  assert.notEqual(offsets[0], offsets[1]);

  // 把主语一起写进短引后各自唯一：在途标注分别在两处成功，各指自己的位置，不默认其一。
  const uniqueFirst = await probe({ versionId: 'V1', expectedVersionId: 'V1', text: TWICE_TEXT, quote: 'P01取下了标牌' });
  const uniqueLast = await probe({ versionId: 'V1', expectedVersionId: 'V1', text: TWICE_TEXT, quote: 'P03取下了标牌' });
  for (const result of [uniqueFirst, uniqueLast]) {
    assert.equal(result.location, 'unique');
    assert.equal(result.ordinary, 'pass');
    assert.equal(result.inflight, 'marked');
    assert.equal(result.hits.length, 1);
  }
  assert.equal(uniqueFirst.hits[0].offset, 0);
  assert.equal(uniqueLast.hits[0].offset, 17);
  assert.equal(uniqueFirst.hits[0].quote, 'P01取下了标牌');
  assert.equal(uniqueLast.hits[0].quote, 'P03取下了标牌');
  assert.notEqual(uniqueFirst.hits[0].offset, uniqueLast.hits[0].offset);

  // 无全局缓存：重复调用应重新计算；改动一次返回的数组不影响下一次。
  const again = await probe(input);
  assert.deepEqual(again, result);
  assert.notEqual(again.hits, result.hits);
  assert.notEqual(again.hits[0], result.hits[0]);
  result.hits.length = 0;
  const fresh = await probe(input);
  assert.equal(fresh.hits.length, 2, '前一次返回被改动后，新调用仍须重新定位，不得走全局缓存');

  obs('E01', 'same-sentence-twice',
    ['validateReview', 'parseTrialInflightInput', 'locatePassage(测试辅助)'],
    {
      versionId: 'V1',
      location: fresh.location,
      hitCount: fresh.hits.length,
      offsets,
      subjects: ['P01', 'P03'],
      subjectsDistinct: true,
      defaultedToFirstOrLast: false,
      ordinary: result.ordinary,
      inflight: result.inflight,
      uniqueExtendedMarks: { firstOffset: uniqueFirst.hits[0].offset, lastOffset: uniqueLast.hits[0].offset, bothMarked: true },
      cacheFree: true,
    },
    false,
    '程序能列出两处并分别给出两种检查结果；两处中哪一处是主笔本意，仍须主笔判断。');
});

/* ------------------------------------------------------------------ */
/* E02 同版相邻段以“它”回指：W8 检索只命中前句，窗口保留差异但不推定   */
/* ------------------------------------------------------------------ */

test('E02 同版相邻段以“它”回指：按 W8 检索只命中前句，本地窗口留住差异，不推定两处必为同物', async () => {
  // 真实按 W8 检索：只写带走（后段用“它”）vs 另段明写放回（后段再写 W8）。
  const implicitTerms = findPlotlineParagraphs(IMPLICIT_TEXT, [ITEM_TERM]);
  const explicitTerms = findPlotlineParagraphs(EXPLICIT_TEXT, [ITEM_TERM]);
  assert.equal(implicitTerms.length, 1);
  assert.equal(explicitTerms.length, 2);
  assert.deepEqual(implicitTerms.map(item => item.index), [0]);
  assert.deepEqual(explicitTerms.map(item => item.index), [0, 1]);
  assert.deepEqual(implicitTerms[0].matchedTerms, [ITEM_TERM]);
  assert.equal(implicitTerms[0].quote.includes(ITEM_TERM), true);
  assert.equal(implicitTerms.some(item => item.quote.includes(PRONOUN)), false, '按词检索不会把“它”当作 W8 命中');

  // 同版相邻段：两份文本各自同版；只命中前句不代表没有后文。
  const implicit = await probe({ versionId: 'V1', expectedVersionId: 'V1', text: IMPLICIT_TEXT, quote: FIRST_MENTION });
  const explicit = await probe({ versionId: 'V2', expectedVersionId: 'V2', text: EXPLICIT_TEXT, quote: FIRST_MENTION });
  for (const [label, result] of [['只写带走', implicit], ['明写放回', explicit]]) {
    assert.equal(result.location, 'unique', label);
    assert.equal(result.hits[0].offset, 0, label);
    assert.equal(result.ordinary, 'pass', label);
    assert.equal(result.inflight, 'marked', label);
  }
  // 本地窗口把第二段整段留在 after 里，留住“它”与“W8”的差异。
  assert.equal(implicit.hits[0].before, '');
  assert.equal(implicit.hits[0].after, '\n\nP01又折回，把它放到桌角。');
  assert.equal(explicit.hits[0].after, '\n\nP01又折回，把W8放到桌角。');
  assert.equal(implicit.hits[0].after.includes(PRONOUN), true);
  assert.equal(implicit.hits[0].after.includes(ITEM_TERM), false);
  assert.equal(explicit.hits[0].after.includes(ITEM_TERM), true);
  assert.notEqual(implicit.hits[0].after, explicit.hits[0].after);
  assert.equal(implicit.hits[0].after.length <= WINDOW_LIMIT, true);
  assert.equal(explicit.hits[0].after.length <= WINDOW_LIMIT, true);

  // 定位回指句本身：前后窗口同时保留两段，但输出里没有任何“它=W8”的解析字段。
  const pronoun = await probe({ versionId: 'V1', expectedVersionId: 'V1', text: IMPLICIT_TEXT, quote: PRONOUN });
  assert.equal(pronoun.location, 'unique');
  assert.equal(pronoun.hits[0].offset, 18);
  assert.equal(pronoun.hits[0].quote, PRONOUN);
  assert.equal(pronoun.hits[0].before.includes(FIRST_MENTION), true);
  assert.equal(pronoun.hits[0].after, '放到桌角。');
  assert.equal(pronoun.ordinary, 'pass');
  assert.equal(pronoun.inflight, 'marked');

  obs('E02', 'W8-back-reference',
    ['findPlotlineParagraphs', 'validateReview', 'parseTrialInflightInput', 'locatePassage(测试辅助)'],
    {
      term: ITEM_TERM,
      implicitSearchHits: implicitTerms.length,
      explicitSearchHits: explicitTerms.length,
      implicitSearchParagraphIndexes: implicitTerms.map(item => item.index),
      explicitSearchParagraphIndexes: explicitTerms.map(item => item.index),
      implicitWindowSeesNextParagraph: true,
      implicitWindowContainsTerm: false,
      explicitWindowContainsTerm: true,
      windowsDiffer: implicit.hits[0].after !== explicit.hits[0].after,
      pronounLocatable: pronoun.location,
      pronounOffset: pronoun.hits[0].offset,
      programResolvesPronoun: false,
      ordinary: implicit.ordinary,
      inflight: implicit.inflight,
    },
    true,
    '只命中前句不代表没有后文；窗口能留住差异，但“它”是否指 W8、两处是否同一物，只能由主笔判断。');
});

/* ------------------------------------------------------------------ */
/* E03 同句同偏移换版：错版不定位，正版各测，不按哈希或内容串版        */
/* ------------------------------------------------------------------ */

test('E03 同句同偏移换版：传错版 version_mismatch 且不返回命中；版本正确时两版分别测，不按哈希或内容串版', async () => {
  // 传错版：相同正文与相同偏移，仍按外层标识拒绝，且不调用任何产品检查。
  const mismatch = await probe({ versionId: 'V2', expectedVersionId: 'V1', text: V1_TEXT, quote: FIRST_MENTION });
  assert.equal(mismatch.versionId, 'V2');
  assert.equal(mismatch.location, 'version_mismatch');
  assert.deepEqual(mismatch.hits, []);
  assert.equal(mismatch.ordinary, null);
  assert.equal(mismatch.inflight, null);
  assert.equal('offset' in mismatch, false, '版本不符不返回偏移');
  assert.equal(JSON.stringify(mismatch).includes('门后'), false, '不返回本版片段');
  assert.equal(JSON.stringify(mismatch).includes('交给P02'), false, '不返回其他版本片段');

  // 版本正确时两版分别单独测：同一句、同一偏移，对应版本的后文不同。
  const v1 = await probe({ versionId: 'V1', expectedVersionId: 'V1', text: V1_TEXT, quote: FIRST_MENTION });
  const v2 = await probe({ versionId: 'V2', expectedVersionId: 'V2', text: V2_TEXT, quote: FIRST_MENTION });
  for (const [versionId, result] of [['V1', v1], ['V2', v2]]) {
    assert.equal(result.versionId, versionId);
    assert.equal(result.location, 'unique');
    assert.equal(result.hits.length, 1);
    assert.equal(result.hits[0].offset, 0);
    assert.equal(result.ordinary, 'pass');
    assert.equal(result.inflight, 'marked');
  }
  assert.equal(v1.hits[0].after.includes('门后'), true);
  assert.equal(v2.hits[0].after.includes('交给P02'), true);
  assert.notEqual(v1.hits[0].after, v2.hits[0].after);

  // 外层只比较调用方给出的两个标识：同标识下不校验正文是否与版本文件相符，也不做内容哈希。
  const identifierOnly = await probe({ versionId: 'V2', expectedVersionId: 'V2', text: V1_TEXT, quote: FIRST_MENTION });
  assert.equal(identifierOnly.versionId, 'V2');
  assert.equal(identifierOnly.location, 'unique');
  assert.equal(identifierOnly.hits[0].after.includes('门后'), true);

  obs('E03', 'version_mismatch',
    ['locatePassage(测试辅助) 的版本门禁'],
    {
      versionId: mismatch.versionId,
      expectedVersionId: 'V1',
      location: mismatch.location,
      hitCount: mismatch.hits.length,
      returnedOffset: false,
      returnedOtherVersionFragment: false,
      ordinary: mismatch.ordinary,
      inflight: mismatch.inflight,
      productEntriesCalled: 0,
    },
    false,
    '版本标识是否一致由程序比较；真实文件归属须由调用方保证。');
  obs('E03', 'correct-versions',
    ['validateReview', 'parseTrialInflightInput', 'locatePassage(测试辅助)'],
    {
      v1: { location: v1.location, offset: v1.hits[0].offset, ordinary: v1.ordinary, inflight: v1.inflight },
      v2: { location: v2.location, offset: v2.hits[0].offset, ordinary: v2.ordinary, inflight: v2.inflight },
      sameOffsetDifferentContext: v1.hits[0].offset === v2.hits[0].offset && v1.hits[0].after !== v2.hits[0].after,
      identifierOnlyComparison: { acceptedIdentifiers: ['V2', 'V2'], contentHashChecked: false, authenticatesFiles: false },
    },
    false,
    '辅助只比较传入的两个标识，不是对真实文件的认证；不按正文哈希或内容串版，同文同偏移也能凭标识区分。');
});

/* ------------------------------------------------------------------ */
/* E04 CRLF、代理对与重叠命中合测：起点 4、5，不 trim、不跳重叠、不切坏   */
/* ------------------------------------------------------------------ */

test('E04 CRLF、代理对与重叠命中：规范化后起点 4、5；不 trim 偏移、不跳过重叠、不切坏窗口边缘字符', async () => {
  // 1) 编号 overlap：CRLF 规范化后两处重叠命中起点为 4、5；分段检索只有一段，不能当唯一位置。
  const overlap = await probe({ versionId: 'V3', expectedVersionId: 'V3', text: OVERLAP_TEXT, quote: OVERLAP_QUOTE });
  assert.equal(overlap.location, 'multiple');
  assert.equal(overlap.ordinary, 'pass');
  assert.equal(overlap.inflight, 'trial_inflight_ambiguous');
  assert.deepEqual(overlap.hits.map(hit => hit.offset), [4, 5]);
  assert.equal(overlap.hits.every(hit => hit.quote === OVERLAP_QUOTE), true);
  assert.equal(overlap.hits[0].before, 'A😀\n');
  assert.equal(overlap.hits[0].after, '叠');
  assert.equal(overlap.hits[1].before, 'A😀\n叠');
  assert.equal(overlap.hits[1].after, '');
  assert.equal(overlap.hits[0].before.includes('😀'), true, '窗口内的代理对必须完整保留');
  assert.equal(hasLoneSurrogate(overlap.hits[0].before), false);
  assert.equal(OVERLAP_TEXT.indexOf(OVERLAP_QUOTE), 5, '原始 CRLF 文本中首处从 5 起；规范化后才是 4');
  assert.equal(OVERLAP_TEXT.length, 8);
  assert.equal(lf(OVERLAP_TEXT).length, 7);
  // 真实分段检索：同段内重叠两次只回报一个段落；定位辅助仍必须回报两处、判为 multiple。
  const overlapParagraphs = findPlotlineParagraphs(OVERLAP_TEXT, [OVERLAP_QUOTE]);
  assert.equal(overlapParagraphs.length, 1);
  assert.equal(overlapParagraphs[0].index, 1);
  assert.equal(overlapParagraphs[0].matchedTerms.includes(OVERLAP_QUOTE), true);

  // 2) 不 trim 改偏移：精确短引带首尾空格，若 trim 会把偏移从 3 改成 4。
  const spaced = await probe({ versionId: 'V4', expectedVersionId: 'V4', text: SPACED_TEXT, quote: SPACED_QUOTE });
  assert.equal(spaced.location, 'unique');
  assert.equal(spaced.ordinary, 'pass');
  assert.equal(spaced.inflight, 'marked');
  assert.equal(spaced.hits[0].offset, 3);
  assert.equal(spaced.hits[0].quote, SPACED_QUOTE);
  assert.equal(spaced.hits[0].before, 'P04');
  assert.equal(spaced.hits[0].after, '\nP04 放牌。');
  assert.notEqual(spaced.hits[0].offset, SPACED_TEXT.indexOf('取牌'), 'trim 引文会把偏移挪到 4');

  // 3) 跨 CRLF 的精确短引：按 LF 规范化文本定位，偏移按规范化后的下标计。
  const spanned = await probe({ versionId: 'V5', expectedVersionId: 'V5', text: CRLF_QUOTE_TEXT, quote: CRLF_SPAN_QUOTE });
  assert.equal(spanned.location, 'unique');
  assert.equal(spanned.ordinary, 'pass');
  assert.equal(spanned.inflight, 'marked');
  assert.equal(spanned.hits[0].offset, 3);
  assert.equal(spanned.hits[0].quote, '取牌\nP05');
  assert.equal(spanned.hits[0].before, 'P05');
  assert.equal(spanned.hits[0].after, '放牌');

  // 4) 窗口边缘代理对：命中前后各 160 单元处各有一个 emoji，不能只切一半。
  const edge = await probe({ versionId: 'V6', expectedVersionId: 'V6', text: EDGE_TEXT, quote: EDGE_QUOTE });
  assert.equal(edge.location, 'unique');
  assert.equal(edge.ordinary, 'pass');
  assert.equal(edge.inflight, 'marked');
  assert.equal(edge.hits[0].offset, 320);
  const { before, after } = edge.hits[0];
  assert.equal(edge.hits[0].quote, EDGE_QUOTE);
  assert.equal(before, 'a'.repeat(159), '前窗原始 160 单元起点落在代理对中间，向内收一格后为 159 个 a');
  assert.equal(after, 'a'.repeat(159), '后窗原始 160 单元终点落在代理对中间，向内收一格后为 159 个 a');
  assert.equal(before.length <= WINDOW_LIMIT && after.length <= WINDOW_LIMIT, true);
  assert.equal(hasLoneSurrogate(before), false, '前窗不得留下半个代理对');
  assert.equal(hasLoneSurrogate(after), false, '后窗不得留下半个代理对');
  assert.equal(before.includes('😀') || after.includes('😀'), false, '边缘整对 emoji 被排除，而非切半');
  assert.equal(EDGE_TEXT.split('😀').length - 1, 2);
  assert.equal(hasLoneSurrogate(EDGE_TEXT), false);

  obs('E04', 'overlap-crlf',
    ['findPlotlineParagraphs', 'validateReview', 'parseTrialInflightInput', 'locatePassage(测试辅助)'],
    {
      normalizedOffsets: overlap.hits.map(hit => hit.offset),
      rawFirstOffset: OVERLAP_TEXT.indexOf(OVERLAP_QUOTE),
      rawLength: OVERLAP_TEXT.length,
      normalizedLength: lf(OVERLAP_TEXT).length,
      paragraphSearchHits: overlapParagraphs.length,
      paragraphSearchIndex: overlapParagraphs[0].index,
      positionLocation: overlap.location,
      ordinary: overlap.ordinary,
      inflight: overlap.inflight,
      segmentHitNotTreatedAsUniquePosition: overlap.hits.length === 2 && overlap.location === 'multiple',
    },
    false,
    '偏移、重叠计数与分段/定位差异由程序观察；同一段内两次出现是否同义，不由此判断。');
  obs('E04', 'window-boundaries',
    ['validateReview', 'parseTrialInflightInput', 'locatePassage(测试辅助)'],
    {
      noTrimOffset: spaced.hits[0].offset,
      trimmedWouldBeOffset: SPACED_TEXT.indexOf('取牌'),
      crlfSpanOffset: spanned.hits[0].offset,
      crlfSpanQuoteNormalized: spanned.hits[0].quote === '取牌\nP05',
      edgeOffset: edge.hits[0].offset,
      edgeWindowLengths: [before.length, after.length],
      windowLimit: WINDOW_LIMIT,
      edgeWindowsWellFormed: !hasLoneSurrogate(before) && !hasLoneSurrogate(after),
      edgeEmojiExcludedWhole: before.includes('😀') === false && after.includes('😀') === false,
    },
    false,
    '精确短引、窗口上限与代理对完整性由程序观察；未引入任何语义判断。');
});

/* ------------------------------------------------------------------ */
/* E05 真实短引搭配两种解释：短引与完整原段各测；不存在引文分清两层    */
/* ------------------------------------------------------------------ */

test('E05 真实短引搭配两种解释：短引与完整原段各测；不存在引文分清“验得到原句”与“验得出判断”', async () => {
  const draft = currentDraft(INTERPRET_TEXT);
  const noteReview = (quote, note) => validateReview(draft, {
    draftId: draft.draftId,
    verdict: 'pass',
    summary: 'E05 合成同版审核说明。',
    findings: [{ severity: 'advisory', quote, note }],
  });

  // 同一短引搭配两种互斥解释：两条普通审核都通过，说明程序只核对原句与非空说明，不裁定解释。
  const shortInterpretations = INTERPRET_NOTES.map(note => noteReview(INTERPRET_SHORT, note));
  assert.equal(shortInterpretations.every(result => result.ok === true && result.verdict === 'pass'), true);
  assert.equal(shortInterpretations.every(result => result.findings[0].quote === INTERPRET_SHORT), true);
  // 完整原段同样搭配两种解释：仍都通过。
  const fullInterpretations = INTERPRET_NOTES.map(note => noteReview(INTERPRET_FULL, note));
  assert.equal(fullInterpretations.every(result => result.ok === true && result.verdict === 'pass'), true);
  assert.equal(fullInterpretations.every(result => result.findings[0].quote === INTERPRET_FULL), true);

  // 同一短引的在途标注：两种解释下得到相同的 kind 与偏移（程序不因解释改变定位结果）。
  const marks = INTERPRET_NOTES.map(() => parseTrialInflightInput(lf(INTERPRET_TEXT), INTERPRET_SHORT));
  assert.equal(marks.every(mark => mark.kind === 'marked' && mark.mark.offset === 19), true);
  assert.deepEqual(marks[0], marks[1]);

  // 短引与完整原段分别定位：都能找到原句，但都不产生解释。
  const short = await probe({ versionId: 'V7', expectedVersionId: 'V7', text: INTERPRET_TEXT, quote: INTERPRET_SHORT });
  const full = await probe({ versionId: 'V7', expectedVersionId: 'V7', text: INTERPRET_TEXT, quote: INTERPRET_FULL });
  assert.equal(short.location, 'unique');
  assert.equal(full.location, 'unique');
  assert.equal(short.hits[0].offset, 19);
  assert.equal(full.hits[0].offset, 13);
  assert.equal(short.ordinary, 'pass');
  assert.equal(full.ordinary, 'pass');
  assert.equal(short.inflight, 'marked');
  assert.equal(full.inflight, 'marked');
  assert.equal(short.hits[0].quote, INTERPRET_SHORT);
  assert.equal(full.hits[0].quote, INTERPRET_FULL);
  assert.equal(short.hits[0].before.endsWith('P05说：“'), true);
  assert.equal(full.hits[0].before, 'P01把纸条压在灯下。\n\n');
  assert.equal(short.hits[0].after.includes('P02把Q52收进抽屉'), true);
  assert.equal(full.hits[0].after.includes('P02把Q52收进抽屉'), true);

  // 不存在的引文：两条检查都拒绝；定位为 missing、无命中。
  const missing = await probe({ versionId: 'V7', expectedVersionId: 'V7', text: INTERPRET_TEXT, quote: INTERPRET_MISSING });
  assert.equal(missing.location, 'missing');
  assert.deepEqual(missing.hits, []);
  assert.equal(missing.ordinary, 'quote_not_found');
  assert.equal(missing.inflight, 'trial_inflight_not_found');

  // 畸形另测：空/非字符串引文、空版本、非字符串正文由辅助拒绝，不默认选全稿、不猜偏移、不伪造产品码。
  for (const badQuote of ['', undefined, null, 42]) {
    await assert.rejects(
      () => locatePassage(Object.freeze({ versionId: 'V7', expectedVersionId: 'V7', text: INTERPRET_TEXT, quote: badQuote })),
      error => error instanceof TypeError && /非空/u.test(error.message),
    );
  }
  for (const badVersion of ['', undefined, 7]) {
    await assert.rejects(
      () => locatePassage(Object.freeze({ versionId: badVersion, expectedVersionId: 'V7', text: INTERPRET_TEXT, quote: INTERPRET_SHORT })),
      error => error instanceof TypeError && /非空/u.test(error.message),
    );
  }
  await assert.rejects(
    () => locatePassage(Object.freeze({ versionId: 'V7', expectedVersionId: 'V7', text: null, quote: INTERPRET_SHORT })),
    error => error instanceof TypeError && /字符串/u.test(error.message),
  );

  const bothPass = shortInterpretations.every(result => result.ok === true)
    && fullInterpretations.every(result => result.ok === true);
  obs('E05', 'interpretations',
    ['validateReview', 'parseTrialInflightInput', 'locatePassage(测试辅助)'],
    {
      shortQuote: { location: short.location, offset: short.hits[0].offset, ordinary: short.ordinary, inflight: short.inflight },
      fullParagraph: { location: full.location, offset: full.hits[0].offset, ordinary: full.ordinary, inflight: full.inflight },
      interpretationsTried: INTERPRET_NOTES.length,
      shortQuoteBothInterpretationsPassReview: shortInterpretations.every(result => result.ok === true),
      fullParagraphBothInterpretationsPassReview: fullInterpretations.every(result => result.ok === true),
      markKind: marks[0].kind,
      markOffsetSameUnderBothInterpretations: marks[0].mark.offset === marks[1].mark.offset,
      programJudgesInterpretation: false,
    },
    true,
    '原句存在可以核对；两种解释哪种成立、这条短引是否足以支撑判断，只能由主笔判断。');
  obs('E05', 'missing-and-malformed',
    ['validateReview', 'parseTrialInflightInput', 'locatePassage(测试辅助) 的输入门禁'],
    {
      missing: {
        location: missing.location,
        hitCount: missing.hits.length,
        ordinary: missing.ordinary,
        inflight: missing.inflight,
      },
      emptyOrNonStringQuoteRejectedByHelper: true,
      emptyVersionRejectedByHelper: true,
      nonStringTextRejectedByHelper: true,
      fellBackToWholeText: false,
      calledProductForMalformed: false,
    },
    false,
    '原句不存在时两条产品检查都能给出拒绝码；存在时程序只确认“验得到原句”，不能推出“验得出判断”。');
});

/* ------------------------------------------------------------------ */
/* E06 C 的同一片段与 D 的两种依据；相邻段可见不等于充分，超窗限定语    */
/* ------------------------------------------------------------------ */

test('E06 C 的同一片段与 D 的两种依据各在对应版本核位置；相邻段可见不等于充分，超窗限定语须回全文', async () => {
  // --- C：同一片段（以及同一依据短句）在“不在场”和“当面听清”两个对应版本核位置 ---
  const cRange = await probe({ versionId: 'CV1', expectedVersionId: 'CV1', text: C_TEXT_RANGE, quote: C_FRAGMENT });
  const cHeard = await probe({ versionId: 'CV2', expectedVersionId: 'CV2', text: C_TEXT_HEARD, quote: C_FRAGMENT });
  assert.equal(cRange.versionId, 'CV1');
  assert.equal(cHeard.versionId, 'CV2');
  for (const result of [cRange, cHeard]) {
    assert.equal(result.location, 'unique');
    assert.equal(result.ordinary, 'pass');
    assert.equal(result.inflight, 'marked');
    assert.equal(result.hits.length, 1);
  }
  assert.equal(cRange.hits[0].offset, 6);
  assert.equal(cHeard.hits[0].offset, 6);
  assert.deepEqual(cRange.hits[0].before, cHeard.hits[0].before);
  assert.equal(cRange.hits[0].after.includes('另一栋楼'), true);
  assert.equal(cHeard.hits[0].after.includes('当面听清'), true);
  assert.notEqual(cRange.hits[0].after, cHeard.hits[0].after);

  const cBasisRange = await probe({ versionId: 'CV1', expectedVersionId: 'CV1', text: C_TEXT_RANGE, quote: C_BASIS });
  const cBasisHeard = await probe({ versionId: 'CV2', expectedVersionId: 'CV2', text: C_TEXT_HEARD, quote: C_BASIS });
  for (const result of [cBasisRange, cBasisHeard]) {
    assert.equal(result.location, 'unique');
    assert.equal(result.hits[0].offset, 0);
    assert.equal(result.ordinary, 'pass');
    assert.equal(result.inflight, 'marked');
  }
  assert.equal(cBasisRange.hits[0].after.includes('另一栋楼'), true);
  assert.equal(cBasisHeard.hits[0].after.includes('当面听清'), true);
  assert.notEqual(cBasisRange.hits[0].after, cBasisHeard.hits[0].after);

  // --- D：early 版只有许诺句；done 版多了交付句；两种依据各在对应版本核位置 ---
  const dEarlyOpen = await probe({ versionId: 'DV1', expectedVersionId: 'DV1', text: D_TEXT_EARLY, quote: D_OPEN_BASIS });
  const dEarlyDelivery = await probe({ versionId: 'DV1', expectedVersionId: 'DV1', text: D_TEXT_EARLY, quote: D_DELIVERY_BASIS });
  const dDoneOpen = await probe({ versionId: 'DV2', expectedVersionId: 'DV2', text: D_TEXT_DONE, quote: D_OPEN_BASIS });
  const dDoneDelivery = await probe({ versionId: 'DV2', expectedVersionId: 'DV2', text: D_TEXT_DONE, quote: D_DELIVERY_BASIS });
  assert.equal(dEarlyOpen.location, 'unique');
  assert.equal(dEarlyOpen.hits[0].offset, 10);
  assert.equal(dEarlyOpen.ordinary, 'pass');
  assert.equal(dEarlyOpen.inflight, 'marked');
  assert.equal(dEarlyDelivery.location, 'missing');
  assert.deepEqual(dEarlyDelivery.hits, []);
  assert.equal(dEarlyDelivery.ordinary, 'quote_not_found');
  assert.equal(dEarlyDelivery.inflight, 'trial_inflight_not_found');
  assert.equal(dDoneOpen.location, 'unique');
  assert.equal(dDoneOpen.hits[0].offset, 10);
  assert.equal(dDoneOpen.hits[0].after.includes(D_DELIVERY_BASIS), true);
  assert.equal(dDoneDelivery.location, 'unique');
  assert.equal(dDoneDelivery.hits[0].offset, 24);
  assert.equal(dDoneDelivery.ordinary, 'pass');
  assert.equal(dDoneDelivery.inflight, 'marked');
  // 相邻段能看见：交付依据的前窗里同时看到许诺句；但程序不判定“已兑现”。
  assert.equal(dDoneDelivery.hits[0].before.includes(D_TEXT_EARLY), true);
  assert.equal(dDoneDelivery.hits[0].before.includes(D_OPEN_BASIS), true);
  assert.equal('fulfilled' in dDoneDelivery, false);

  // --- 超窗限定语：相邻句仍看得见，但限定语在窗口外；必须回全文 ---
  const fragmentStart = C_TEXT_FAR.indexOf(C_FRAGMENT);
  const adjacentStart = C_TEXT_FAR.indexOf('P02当面听清了');
  const qualifierStart = C_TEXT_FAR.indexOf(C_QUALIFIER);
  assert.equal(fragmentStart, 6);
  assert.equal(adjacentStart, 16);
  assert.equal(qualifierStart, 221);
  const gapFromFragmentEnd = qualifierStart - (fragmentStart + C_FRAGMENT.length);
  assert.equal(gapFromFragmentEnd, 207);
  assert.equal(gapFromFragmentEnd > WINDOW_LIMIT, true);
  assert.equal(qualifierStart - fragmentStart > WINDOW_LIMIT, true);

  const cFar = await probe({ versionId: 'CV3', expectedVersionId: 'CV3', text: C_TEXT_FAR, quote: C_FRAGMENT });
  assert.equal(cFar.location, 'unique');
  assert.equal(cFar.ordinary, 'pass');
  assert.equal(cFar.inflight, 'marked');
  assert.equal(cFar.hits[0].offset, fragmentStart);
  assert.equal(cFar.hits[0].after.includes('P02当面听清了'), true, '相邻句仍在窗口内');
  assert.equal(cFar.hits[0].after.includes(C_QUALIFIER), false, '超窗限定语不在定位窗口内');
  assert.equal(cFar.hits[0].after.length, WINDOW_LIMIT);

  const cQualifier = await probe({ versionId: 'CV3', expectedVersionId: 'CV3', text: C_TEXT_FAR, quote: C_QUALIFIER });
  assert.equal(cQualifier.location, 'unique');
  assert.equal(cQualifier.ordinary, 'pass');
  assert.equal(cQualifier.inflight, 'marked');
  assert.equal(cQualifier.hits[0].offset, qualifierStart);
  assert.equal(cQualifier.hits[0].before.includes(C_FRAGMENT), false, '限定语前窗看不到原片段');
  assert.equal(cQualifier.hits[0].before.includes('P02当面听清了'), false, '限定语前窗看不到相邻句');
  assert.equal(cQualifier.hits[0].after, '');
  assert.equal(C_TEXT_FAR.includes(C_FRAGMENT), true);
  assert.equal(C_TEXT_FAR.includes(C_QUALIFIER), true);
  assert.equal(C_TEXT_FAR.includes('P02当面听清了'), true);

  obs('E06', 'C-same-fragment',
    ['validateReview', 'parseTrialInflightInput', 'locatePassage(测试辅助)'],
    {
      versions: ['CV1', 'CV2'],
      fragmentOffsets: [cRange.hits[0].offset, cHeard.hits[0].offset],
      basisOffsets: [cBasisRange.hits[0].offset, cBasisHeard.hits[0].offset],
      beforeEqual: cRange.hits[0].before === cHeard.hits[0].before,
      afterDiffers: cRange.hits[0].after !== cHeard.hits[0].after,
      adjacentOutOfRangeVisible: cRange.hits[0].after.includes('另一栋楼'),
      adjacentHeardVisible: cHeard.hits[0].after.includes('当面听清'),
      ordinary: [cRange.ordinary, cHeard.ordinary],
      inflight: [cRange.inflight, cHeard.inflight],
      programDecidesHeard: false,
    },
    true,
    '同一片段在对应版本都能定位并看见相邻句；是否构成“听闻”仍须主笔判断，位置对不等于听见。');
  obs('E06', 'D-two-bases',
    ['validateReview', 'parseTrialInflightInput', 'locatePassage(测试辅助)'],
    {
      early: {
        versionId: 'DV1',
        openOffset: dEarlyOpen.hits[0].offset,
        deliveryLocation: dEarlyDelivery.location,
        deliveryOrdinary: dEarlyDelivery.ordinary,
        deliveryInflight: dEarlyDelivery.inflight,
        ordinary: dEarlyOpen.ordinary,
        inflight: dEarlyOpen.inflight,
      },
      done: {
        versionId: 'DV2',
        openOffset: dDoneOpen.hits[0].offset,
        deliveryOffset: dDoneDelivery.hits[0].offset,
        deliveryWindowSeesPromise: dDoneDelivery.hits[0].before.includes(D_OPEN_BASIS),
        ordinary: dDoneDelivery.ordinary,
        inflight: dDoneDelivery.inflight,
      },
      programDecidesFulfilled: false,
    },
    true,
    '两种依据在对应版本都能定位，相邻的许诺句也能看见；是否算“已兑现”仍须主笔判断，待办或状态不由本测试改。');
  obs('E06', 'far-qualifier',
    ['validateReview', 'parseTrialInflightInput', 'locatePassage(测试辅助)'],
    {
      versions: ['CV3'],
      fragmentOffset: fragmentStart,
      qualifierOffset: qualifierStart,
      gapFromFragmentEnd,
      windowLimit: WINDOW_LIMIT,
      fragmentWindowLengths: [cFar.hits[0].before.length, cFar.hits[0].after.length],
      fragmentWindowSeesQualifier: cFar.hits[0].after.includes(C_QUALIFIER),
      fragmentWindowSeesAdjacentSentence: cFar.hits[0].after.includes('P02当面听清了'),
      qualifierWindowSeesFragment: cQualifier.hits[0].before.includes(C_FRAGMENT),
      fullTextContainsBoth: C_TEXT_FAR.includes(C_FRAGMENT) && C_TEXT_FAR.includes(C_QUALIFIER),
      mustReadFullTextForFarQualifier: true,
    },
    true,
    '相邻句看得见不代表必然充分；限定语在全文里但超出 160 单元窗口，看不见就必须回全文，是否改变判断只能由主笔决定。');
});
