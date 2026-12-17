/**
 * 0.2.44 A｜正式卡普通预览“依据回指”组合测试。
 *
 * 真实 apply 注册 + 临时合成工程 + fake-dsh-host + execute/render；
 * 合成提案只做纯投影，不调用 propose_action / adopt，不真实提卡、不调用真实演员或模型。
 * 所有编号与短句均为合成夹具，不代表真实创作意见。
 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { apply } from '../dist/adapters/desktop/plugin.js';
import { FORMAL_ACTION, selectFormalSlot as hostSelectFormalSlot } from '../dist/adapters/desktop/formal-card.js';
import { buildPreviewBasisCheck, renderPreviewBasisHint } from '../dist/adapters/desktop/preview-basis.js';
import { selectPreviewClaims } from '../dist/domain/preview-claims.js';
import { classifyHeardFragment } from '../dist/domain/preview-hearing.js';
import { compareFulfillment } from '../dist/domain/preview-fulfillment.js';
import { locatePreviewBasis } from '../dist/domain/preview-location.js';
import { createFakeDshHost } from './support/fake-dsh-host.mjs';
import { createFixture } from './support/fixtures.mjs';
import { FORMAL_CONFIG, draftAndReview, setup } from './support/p02-a-host.mjs';

const TEXT_LINES = ['序😀', 'P01想说：“Q7换柜”，但没有开口。', 'P01答应：“把K7送去。”', 'P02接过K7。'];
const MAIN_TEXT = TEXT_LINES.join('\n');
const HEARD_QUOTE = 'P01想说：“Q7换柜”，但没有开口。';
const OPEN_QUOTE = 'P01答应：“把K7送去。”';
const SETTLE_QUOTE = 'P02接过K7。';

const heardChange = (over = {}) => ({
  holder: 'P02', acquisition: 'heard', source: 'P01', content: 'Q7改换容器', perceivedText: 'Q7换柜', basisQuote: HEARD_QUOTE, ...over,
});
const openPromise = (over = {}) => ({
  kind: 'promise', promiseKind: 'promise', promisor: 'P01', promisee: 'P02', content: '交付K7', basisQuote: OPEN_QUOTE, ...over,
});
const fulfilledPromise = (over = {}) => ({
  kind: 'promise', promiseKind: 'promise', promisor: 'P01', promisee: 'P02', content: '交付K7', status: 'fulfilled', basisQuote: SETTLE_QUOTE, ...over,
});
const holdingChange = (over = {}) => ({ kind: 'holding', subject: 'K7', state: '在P02手里', basisQuote: SETTLE_QUOTE, ...over });
const witnessedChange = (over = {}) => ({ holder: 'P01', acquisition: 'witnessed', content: 'K7', basisQuote: SETTLE_QUOTE, ...over });

const mainPlanArgs = (continuationId, draftId) => ({
  continuationId,
  draftId,
  chapterTitle: '示例',
  stateChanges: [holdingChange(), openPromise(), fulfilledPromise()],
  knowledgeChanges: [witnessedChange(), heardChange()],
});

const uniqueSpot = (offset, line) => ({ match: 'unique', points: [{ offset, line }], more: false });
const MAIN_CHECK = {
  scope: 'plan_only',
  heard: [{ index: 1, fragment: 'part', at: uniqueSpot(4, 2) }],
  fulfilled: [{ index: 2, comparison: 'different_quote', openIndex: 1, at: uniqueSpot(39, 4), openAt: uniqueSpot(24, 3) }],
  omittedHeard: 0,
  omittedFulfilled: 0,
};
const MAIN_HINT = [
  '依据核对（仅核对提案，不证明听见或兑现；下列位置是正文内线索，不是作者要输入的偏移）：',
  '- 听闻#2：片段在引文内；依据第2行。',
  '- 兑现#3：依据第4行；许诺#2 第3行；异引。',
  '请用 writing_read_draft 回读同一版冻结正文，核对实际收件或兑现动作；这只是回读线索，不要求作者填表或确认，不新增工具调用，不改正式采用。',
].join('\n');

let clientLoads = 0;
async function loadClient() {
  const captured = { spec: undefined };
  globalThis.window = { __ModuleLoader__: { load: spec => { captured.spec = spec; } } };
  try {
    const url = new URL('../client.js', import.meta.url);
    url.searchParams.set('p02-a', String(++clientLoads));
    await import(url);
  } finally {
    delete globalThis.window;
  }
  assert.ok(captured.spec, 'client.js 必须向模块加载器注册工厂');
  const react = {
    Fragment: Symbol('Fragment'),
    createElement: (type, props, ...children) => ({ type, props: { ...(props ?? {}), children: children.flat(Infinity) } }),
    useState: initial => [initial, () => {}],
    useRef: initial => ({ current: initial }),
    useEffect: () => undefined,
  };
  return captured.spec.factory(name => name === 'react' ? react : undefined);
}

function proposalCards(entries) {
  const proposals = {};
  for (const { callId, previewId, details = {} } of entries) {
    proposals[callId] = { callId, action: FORMAL_ACTION, details: { previewId, ...details } };
  }
  return { proposals, decisions: {} };
}

function assertNoHint(text, label = '') {
  assert.ok(!text.includes('依据核对'), `${label}不应出现依据核对`);
}

/* ------------------------------------------------------------------ */
/* 正例                                                                */
/* ------------------------------------------------------------------ */

test('正例：正式卡普通预览保留原下标与隐藏全文；提示只给定位线索与固定回读问句', async t => {
  const f = await setup(t);
  const { draft } = await draftAndReview(f.call, f.continuationId, MAIN_TEXT);
  const args = mainPlanArgs(f.continuationId, draft.draftId);
  const argsSnapshot = JSON.stringify(args);
  const beforeIndex = JSON.stringify(await f.projectIndex());
  const beforeChapter = await f.readChapter();
  const beforeWork = await f.work();

  const result = await f.call('writing_preview', args);
  assert.equal(result.ok, true, JSON.stringify(result));
  // 服务结果/计划：原数组与顺序保留，审核与隐藏全文条件不变
  assert.equal(result.formalStateWritten, false);
  assert.equal(result.reviewVerdict, 'pass');
  assert.equal(result.charCount, 47);
  assert.equal(result.plan.chapterTitle, '示例');
  assert.deepEqual(result.plan.stateChanges, args.stateChanges);
  assert.deepEqual(result.plan.knowledgeChanges, args.knowledgeChanges);
  assert.deepEqual(result.plan.relationshipChanges, []);
  assert.equal(JSON.stringify(args), argsSnapshot, '输入不得被改写');
  assert.equal(Object.hasOwn(result, 'text'), false, '正式卡模式下模型工具返回不带全文');
  assert.deepEqual(result.basisCheck, MAIN_CHECK);

  // 工作记录/投影：保留同一次成功的冻结结果，未写回派生字段
  const afterWork = await f.work();
  assert.equal(afterWork.previews.length, beforeWork.previews.length + 1);
  const saved = afterWork.previews.at(-1);
  assert.deepEqual(saved.plan, result.plan);
  assert.equal(Object.hasOwn(saved, 'basisCheck'), false);
  assert.equal(JSON.stringify(await f.projectIndex()), beforeIndex);
  assert.equal(await f.readChapter(), beforeChapter);
  const wire = f.view();
  assert.equal(wire.previews.length, 1);
  assert.equal(wire.previews[0].text, MAIN_TEXT);
  assert.equal(JSON.stringify(wire).includes('basisCheck'), false);

  // 渲染：原版本提示原样保留，新段追加在其后
  const blocks = f.tool('writing_preview').output.render(args, result).map(block => block.text);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0], [
    `试稿已生成：previewId=${result.previewId} · 草稿 ${result.draftId}（${result.charCount} 字）`,
    `正文版本：${result.draftTextSha256}`,
    `同版审核：${result.reviewId}（pass）`,
    '',
    '正文由 Host 预览卡片/slot 直接展示，不要转述、不要重抄全文。',
  ].join('\n'));
  const hint = blocks[1];
  assert.equal(hint, MAIN_HINT);
  assert.equal(blocks.join('\n').includes(MAIN_TEXT), false, '正式卡预览不把全文送给模型');
  assert.equal(hint.includes('依据核对'), true);
  assert.equal(hint.includes('仅核对提案，不证明听见或兑现'), true);
  assert.equal(hint.includes('writing_read_draft'), true);
  assert.equal(hint.includes('第2行'), true);
  assert.equal(hint.includes('第3行'), true);
  assert.equal(hint.includes('第4行'), true);
  // 只含固定短语与整数：不增印姓名、引文、内容、路径、私念
  for (const forbidden of ['P01', 'P02', 'Q7', 'K7', '换柜', '把K7送去', '已证实', '已听见', '已兑现', '确认收到']) {
    assert.equal(hint.includes(forbidden), false, `提示不应含 ${forbidden}`);
  }

  // presentCall 仍是输入原样呈现的历史设计；不新增派生字段
  const present = f.tool('writing_preview').presentCall(args);
  assert.equal(present.card, 'generic');
  assert.equal(present.title, '展示试稿');
  assert.deepEqual(present.rawInput, args);
  assert.equal(Object.hasOwn(present.rawInput, 'basisCheck'), false);
});

test('正例：同引、跨行、表情与重复多处；超过三处标记还有位置', async t => {
  const f = await setup(t);
  const lines = [
    'P01答应：“把K7送去。”',
    'P02站在门边。',
    'P01低声说：',
    '“Q7换柜”。',
    'P02没有回头。',
    'P02点头。',
    'P02点头。',
    'P02点头。',
    'P02点头。',
  ];
  const text = lines.join('\n');
  const { draft } = await draftAndReview(f.call, f.continuationId, text);
  const crossQuote = 'P01低声说：\n“Q7换柜”。';
  const knowledgeChanges = [
    { holder: 'P02', acquisition: 'heard', source: 'P01', content: 'Q7有变', perceivedText: 'Q7换柜', basisQuote: crossQuote },
    { holder: 'P02', acquisition: 'heard', source: 'P01', content: 'Q7有变', perceivedText: crossQuote, basisQuote: crossQuote },
    { holder: 'P02', acquisition: 'heard', source: 'P01', content: '点头示意', basisQuote: 'P02点头。' },
  ];
  const stateChanges = [
    { kind: 'promise', promiseKind: 'promise', promisor: 'P01', promisee: 'P02', content: '交付K7', basisQuote: lines[0] },
    { kind: 'promise', promiseKind: 'promise', promisor: 'P01', promisee: 'P02', content: '交付K7', status: 'fulfilled', basisQuote: lines[0] },
  ];
  const result = await f.call('writing_preview', {
    continuationId: f.continuationId, draftId: draft.draftId, chapterTitle: '同引与多处', knowledgeChanges, stateChanges,
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(text.indexOf(crossQuote), 24, '跨行引文按 LF 正文的 UTF-16 偏移');
  assert.equal(text.indexOf('P02点头。'), 49);
  assert.deepEqual(result.basisCheck, {
    scope: 'plan_only',
    heard: [
      { index: 0, fragment: 'part', at: uniqueSpot(24, 3) },
      { index: 1, fragment: 'whole_basis', at: uniqueSpot(24, 3) },
      { index: 2, fragment: 'absent', at: { match: 'multiple', points: [{ offset: 49, line: 6 }, { offset: 56, line: 7 }, { offset: 63, line: 8 }], more: true } },
    ],
    fulfilled: [
      { index: 1, comparison: 'same_quote', openIndex: 0, at: uniqueSpot(0, 1), openAt: uniqueSpot(0, 1) },
    ],
    omittedHeard: 0,
    omittedFulfilled: 0,
  });
  const hint = renderPreviewBasisHint(result);
  assert.ok(hint !== undefined);
  assert.deepEqual(hint.split('\n'), [
    '依据核对（仅核对提案，不证明听见或兑现；下列位置是正文内线索，不是作者要输入的偏移）：',
    '- 听闻#1：片段在引文内；依据第3行。',
    '- 听闻#2：片段同引文；依据第3行。',
    '- 听闻#3：未附片段；依据多处（第6行、第7行、第8行，还有位置）。',
    '- 兑现#2：依据第1行；许诺#1 第1行；同引。',
    '请用 writing_read_draft 回读同一版冻结正文，核对实际收件或兑现动作；这只是回读线索，不要求作者填表或确认，不新增工具调用，不改正式采用。',
  ]);
});

test('正例：两类各超 4 项只列前 4 个原下标并明确省略数', async t => {
  const f = await setup(t);
  const lines = ['序。', 'P01看见K0。'];
  for (let i = 0; i < 5; i += 1) lines.push(`P02听见Q${i}号短引。`);
  for (let i = 0; i < 5; i += 1) {
    lines.push(`P01答应交付K${i}。`);
    lines.push(`P02收下K${i}。`);
  }
  const text = lines.join('\n');
  const { draft } = await draftAndReview(f.call, f.continuationId, text);
  const knowledgeChanges = [
    { holder: 'P01', acquisition: 'witnessed', content: 'K0', basisQuote: 'P01看见K0。' },
    ...Array.from({ length: 5 }, (_, i) => ({
      holder: 'P02', acquisition: 'heard', source: 'P01', content: `Q${i}号容器有变`, perceivedText: `Q${i}号短引`, basisQuote: `P02听见Q${i}号短引。`,
    })),
  ];
  const stateChanges = [];
  for (let i = 0; i < 5; i += 1) {
    stateChanges.push({ kind: 'promise', promiseKind: 'promise', promisor: 'P01', promisee: 'P02', content: `交付K${i}`, basisQuote: `P01答应交付K${i}。` });
    stateChanges.push({ kind: 'promise', promiseKind: 'promise', promisor: 'P01', promisee: 'P02', content: `交付K${i}`, status: 'fulfilled', basisQuote: `P02收下K${i}。` });
  }
  const result = await f.call('writing_preview', {
    continuationId: f.continuationId, draftId: draft.draftId, chapterTitle: '超限', knowledgeChanges, stateChanges,
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  const check = result.basisCheck;
  assert.equal(check.scope, 'plan_only');
  assert.deepEqual(check.heard.map(item => item.index), [1, 2, 3, 4]);
  assert.deepEqual(check.heard.map(item => item.fragment), ['part', 'part', 'part', 'part']);
  assert.deepEqual(check.heard.map(item => item.at.points[0].line), [3, 4, 5, 6]);
  assert.ok(check.heard.every(item => item.at.match === 'unique' && item.at.more === false));
  assert.deepEqual(check.fulfilled.map(item => item.index), [1, 3, 5, 7]);
  assert.deepEqual(check.fulfilled.map(item => item.openIndex), [0, 2, 4, 6]);
  assert.ok(check.fulfilled.every(item => item.comparison === 'different_quote'));
  assert.deepEqual(check.fulfilled.map(item => item.at.points[0].line), [9, 11, 13, 15]);
  assert.deepEqual(check.fulfilled.map(item => item.openAt.points[0].line), [8, 10, 12, 14]);
  assert.equal(check.omittedHeard, 1);
  assert.equal(check.omittedFulfilled, 1);

  const hint = renderPreviewBasisHint(result);
  assert.ok(hint !== undefined);
  for (const expected of [
    '- 听闻#2：片段在引文内；依据第3行。',
    '- 听闻#3：片段在引文内；依据第4行。',
    '- 听闻#4：片段在引文内；依据第5行。',
    '- 听闻#5：片段在引文内；依据第6行。',
    '- 兑现#2：依据第9行；许诺#1 第8行；异引。',
    '- 兑现#4：依据第11行；许诺#3 第10行；异引。',
    '- 兑现#6：依据第13行；许诺#5 第12行；异引。',
    '- 兑现#8：依据第15行；许诺#7 第14行；异引。',
    '另有听闻 1 项未列出。',
    '另有兑现 1 项未列出。',
  ]) assert.ok(hint.includes(expected), `缺少 ${expected}`);
  assert.ok(!hint.includes('听闻#6'), '第 5 个听闻应被省略');
  assert.ok(!hint.includes('兑现#10'), '第 5 个兑现应被省略');
  assert.equal(hint.split('\n').filter(line => line.startsWith('- 听闻#')).length, 4);
  assert.equal(hint.split('\n').filter(line => line.startsWith('- 兑现#')).length, 4);
  // 原计划未被截断或改写
  assert.equal(result.plan.knowledgeChanges.length, 6);
  assert.equal(result.plan.stateChanges.length, 10);
  assert.deepEqual(result.plan.stateChanges, stateChanges);
  assert.deepEqual(result.plan.knowledgeChanges, knowledgeChanges);
});

test('正例：同一听闻短引在两份不同处境中的位置分别计算', async t => {
  const f1 = await setup(t);
  const f2 = await setup(t);
  const quote = 'P01说：“Q7换柜。”';
  const textA = ['起始。', quote, '收束。'].join('\n');
  const textB = ['第一行。', '第二行。', '第三行。', quote].join('\n');
  const plan = () => ({
    chapterTitle: '处境',
    knowledgeChanges: [{ holder: 'P02', acquisition: 'heard', source: 'P01', content: 'Q7改换容器', perceivedText: 'Q7换柜', basisQuote: quote }],
  });
  const a = await draftAndReview(f1.call, f1.continuationId, textA);
  const b = await draftAndReview(f2.call, f2.continuationId, textB);
  const ra = await f1.call('writing_preview', { ...plan(), continuationId: f1.continuationId, draftId: a.draftId });
  const rb = await f2.call('writing_preview', { ...plan(), continuationId: f2.continuationId, draftId: b.draftId });
  assert.equal(ra.ok, true, JSON.stringify(ra));
  assert.equal(rb.ok, true, JSON.stringify(rb));
  assert.deepEqual(ra.basisCheck.heard, [{ index: 0, fragment: 'part', at: uniqueSpot(4, 2) }]);
  assert.deepEqual(rb.basisCheck.heard, [{ index: 0, fragment: 'part', at: uniqueSpot(15, 4) }]);
  assert.notEqual(ra.basisCheck.heard[0].at.points[0].offset, rb.basisCheck.heard[0].at.points[0].offset);
  assert.notEqual(ra.previewId, rb.previewId);
  assert.notEqual(ra.continuationId, rb.continuationId);
  assert.ok(renderPreviewBasisHint(ra).includes('依据第2行'));
  assert.ok(renderPreviewBasisHint(rb).includes('依据第4行'));
});

test('重算：换稿、换审、同稿新计划与同文同点不同任务都从本次响应重算', async t => {
  const f = await setup(t);
  const quote7 = 'P01说：“Q7换柜。”';
  const quote8 = 'P01又说：“Q8换柜。”';
  const v1 = ['开头。', quote7, quote8, '结尾。'].join('\n');
  const v1Draft = await draftAndReview(f.call, f.continuationId, v1);
  const planFor = (quote, perceivedText, content) => ({
    chapterTitle: '重算',
    knowledgeChanges: [{ holder: 'P02', acquisition: 'heard', source: 'P01', content, perceivedText, basisQuote: quote }],
  });

  const p1 = await f.call('writing_preview', { continuationId: f.continuationId, draftId: v1Draft.draftId, ...planFor(quote7, 'Q7换柜', 'Q7改换容器') });
  assert.equal(p1.ok, true, JSON.stringify(p1));
  assert.deepEqual(p1.basisCheck.heard, [{ index: 0, fragment: 'part', at: uniqueSpot(4, 2) }]);

  // 同一稿、同一审：换一份计划也要重新定位，不从上一张卡取字段
  const p2 = await f.call('writing_preview', { continuationId: f.continuationId, draftId: v1Draft.draftId, ...planFor(quote8, 'Q8换柜', 'Q8改换容器') });
  assert.equal(p2.ok, true, JSON.stringify(p2));
  assert.notEqual(p2.previewId, p1.previewId);
  assert.deepEqual(p2.basisCheck.heard, [{ index: 0, fragment: 'part', at: uniqueSpot(17, 3) }]);

  // 换稿并换审：同一引文移到第 3 行，旧预览位置不能沿用
  const v2Draft = await draftAndReview(f.call, f.continuationId, ['新开头。', '新第二行。', quote7, '新结尾。'].join('\n'), '新版同版回读。');
  assert.notEqual(v2Draft.draftId, v1Draft.draftId);
  const p3 = await f.call('writing_preview', { continuationId: f.continuationId, draftId: v2Draft.draftId, ...planFor(quote7, 'Q7换柜', 'Q7改换容器') });
  assert.equal(p3.ok, true, JSON.stringify(p3));
  assert.deepEqual(p3.basisCheck.heard, [{ index: 0, fragment: 'part', at: uniqueSpot(11, 3) }]);
  assert.notEqual(p3.previewId, p1.previewId);

  // 工作记录只增预览，不共享上一张卡字段
  const work = await f.work();
  assert.equal(work.previews.length, 3);
  for (const saved of work.previews) assert.equal(Object.hasOwn(saved, 'basisCheck'), false);
  const wire = f.view();
  assert.equal(wire.previews.length, 3);
  assert.equal(wire.previews.at(-1).previewId, p3.previewId);
  assert.equal(wire.previews.at(-1).text, ['新开头。', '新第二行。', quote7, '新结尾。'].join('\n'));

  // 客户端 slot：合成提案指向新卡为待确认，旧卡已过期；全程无 basisCheck
  const client = await loadClient();
  const cards = proposalCards([
    { callId: 'call-new', previewId: p3.previewId },
    { callId: 'call-old', previewId: p1.previewId },
  ]);
  const hostSlots = hostSelectFormalSlot(cards, wire, {});
  const slots = client.selectFormalSlot(cards, wire, {});
  // 只核对两端的判定与身份；过期卡的旧计划字段沿用既有 host/client 投影差异，不属本轮改动。
  const identity = items => items.map(item => ({ callId: item.callId, previewId: item.previewId, status: item.status }));
  assert.deepEqual(identity(slots), identity(hostSlots));
  const newer = slots.find(item => item.callId === 'call-new');
  const older = slots.find(item => item.callId === 'call-old');
  assert.equal(newer.status, 'pending');
  assert.equal(newer.text, wire.previews.at(-1).text);
  assert.equal(older.status, 'none');
  assert.equal(identity(hostSlots).find(item => item.callId === 'call-old').status, 'none');
  assert.equal(JSON.stringify(slots).includes('basisCheck'), false);

  // 同文同点、不同任务：各自重算，位置一致但身份独立
  const f2 = await setup(t);
  const f2Draft = await draftAndReview(f2.call, f2.continuationId, v1);
  const other = await f2.call('writing_preview', { continuationId: f2.continuationId, draftId: f2Draft.draftId, ...planFor(quote7, 'Q7换柜', 'Q7改换容器') });
  assert.equal(other.ok, true, JSON.stringify(other));
  assert.deepEqual(other.basisCheck, p1.basisCheck);
  assert.notEqual(other.previewId, p1.previewId);
  assert.notEqual(other.continuationId, p1.continuationId);
  assert.equal((await f2.work()).previews.length, 1);
});

/* ------------------------------------------------------------------ */
/* 负例                                                                */
/* ------------------------------------------------------------------ */

test('负例：普通无计划与未传章名都不生成计划或提示，不从 args 补造', async t => {
  const f = await setup(t);
  const { draft } = await draftAndReview(f.call, f.continuationId, MAIN_TEXT);
  const plain = await f.call('writing_preview', { continuationId: f.continuationId, draftId: draft.draftId });
  assert.equal(plain.ok, true, JSON.stringify(plain));
  assert.equal(plain.plan, undefined);
  assert.equal(Object.hasOwn(plain, 'basisCheck'), false);
  assertNoHint(f.render('writing_preview', plain), '普通无计划');

  const args = mainPlanArgs(f.continuationId, draft.draftId);
  delete args.chapterTitle;
  const withArrays = await f.call('writing_preview', args);
  assert.equal(withArrays.ok, true, JSON.stringify(withArrays));
  assert.equal(withArrays.plan, undefined, '未带章名，即使传数组也不生成计划');
  assert.equal(Object.hasOwn(withArrays, 'basisCheck'), false);
  // 即便 render 的 args 带计划，也不能从 args 补造
  const forgedArgs = mainPlanArgs(f.continuationId, draft.draftId);
  const blocks = f.tool('writing_preview').output.render(forgedArgs, withArrays).map(block => block.text);
  assert.equal(blocks.length, 1);
  assertNoHint(blocks[0], '未传章名');
  assert.equal(blocks[0].includes(MAIN_TEXT), false);

  const work = await f.work();
  assert.equal(work.previews.length, 2);
  for (const saved of work.previews) {
    assert.equal(saved.plan, undefined);
    assert.equal(Object.hasOwn(saved, 'basisCheck'), false);
  }
});

test('负例：有计划但无听闻/兑现目标项时完全省略 basisCheck，渲染保持旧样', async t => {
  const f = await setup(t);
  const { draft } = await draftAndReview(f.call, f.continuationId, MAIN_TEXT);
  const result = await f.call('writing_preview', {
    continuationId: f.continuationId,
    draftId: draft.draftId,
    chapterTitle: '无目标',
    knowledgeChanges: [witnessedChange()],
    stateChanges: [holdingChange(), openPromise()],
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.ok(result.plan !== undefined);
  assert.equal(result.plan.knowledgeChanges.length, 1);
  assert.equal(result.plan.stateChanges.length, 2);
  assert.equal(Object.hasOwn(result, 'basisCheck'), false);
  assert.equal(JSON.stringify(result).includes('basisCheck'), false);
  assert.equal(renderPreviewBasisHint(result), undefined);
  const blocks = f.tool('writing_preview').output.render({}, result);
  assert.equal(blocks.length, 1);
  assertNoHint(blocks[0].text, '无目标项');
  assert.equal(Object.hasOwn((await f.work()).previews.at(-1), 'basisCheck'), false);
});

test('负例：失败预览保持原业务码，不生成新稿或预览，也不附加提示', async t => {
  const f = await setup(t);
  const { draft } = await draftAndReview(f.call, f.continuationId, MAIN_TEXT);
  const beforeWork = await f.work();
  const beforeIndex = JSON.stringify(await f.projectIndex());
  const beforeChapter = await f.readChapter();

  const missingQuote = await f.call('writing_preview', {
    continuationId: f.continuationId,
    draftId: draft.draftId,
    chapterTitle: '缺依据',
    knowledgeChanges: [{ holder: 'P02', acquisition: 'heard', source: 'P01', content: 'Q7改换容器', basisQuote: '不存在的原句。' }],
  });
  assert.equal(missingQuote.ok, false);
  assert.equal(missingQuote.code, 'state_basis_missing');
  assert.equal(Object.hasOwn(missingQuote, 'basisCheck'), false);
  assert.ok(f.render('writing_preview', missingQuote).startsWith('[state_basis_missing]'));

  const badFragment = await f.call('writing_preview', {
    continuationId: f.continuationId,
    draftId: draft.draftId,
    chapterTitle: '片段不符',
    knowledgeChanges: [{ holder: 'P02', acquisition: 'heard', source: 'P01', content: 'Q7改换容器', perceivedText: 'Q9换柜', basisQuote: HEARD_QUOTE }],
  });
  assert.equal(badFragment.ok, false);
  assert.equal(badFragment.code, 'invalid_knowledge_change');
  assert.equal(Object.hasOwn(badFragment, 'basisCheck'), false);
  assert.ok(f.render('writing_preview', badFragment).startsWith('[invalid_knowledge_change]'));

  // 原本失败时保持原码；无新试稿/审核/预览
  assert.deepEqual(await f.work(), beforeWork);
  assert.equal(JSON.stringify(await f.projectIndex()), beforeIndex);
  assert.equal(await f.readChapter(), beforeChapter);
});

test('负例：分段组稿只试读，无计划不提示；带计划仍按原码拒绝', async t => {
  const f = await setup(t);
  const read = await f.call('writing_segments', { continuationId: f.continuationId, action: 'read' });
  const text = 'P01说：“Q7换柜”。';
  const save = await f.call('writing_segments', {
    continuationId: f.continuationId, action: 'save', expectedRevision: read.revision, readToken: read.readToken, text,
  });
  assert.equal(save.ok, true, JSON.stringify(save));
  const whole = await f.call('writing_segments', { continuationId: f.continuationId, action: 'assemble', expectedRevision: save.revision });
  assert.equal(whole.ok, true, JSON.stringify(whole));
  assert.equal(whole.text, text);
  const review = await f.call('writing_review', { continuationId: f.continuationId, draftId: whole.draftId, verdict: 'pass', summary: '同版回读。', findings: [] });
  assert.equal(review.ok, true, JSON.stringify(review));

  const before = await f.work();
  const withPlan = await f.call('writing_preview', {
    continuationId: f.continuationId,
    draftId: whole.draftId,
    chapterTitle: '分段',
    knowledgeChanges: [heardChange({ basisQuote: 'P01说：“Q7换柜”。' })],
    stateChanges: [openPromise()],
  });
  assert.equal(withPlan.ok, false);
  assert.equal(withPlan.code, 'segments_preview_only');
  assert.equal(Object.hasOwn(withPlan, 'basisCheck'), false);
  assert.equal((await f.work()).previews.length, before.previews.length);

  const plain = await f.call('writing_preview', { continuationId: f.continuationId, draftId: whole.draftId });
  assert.equal(plain.ok, true, JSON.stringify(plain));
  assert.equal(plain.plan, undefined);
  assert.equal(Object.hasOwn(plain, 'basisCheck'), false);
  assert.equal(Object.hasOwn(plain, 'text'), false);
  assertNoHint(f.render('writing_preview', plain), '分段只试读');
  const wire = f.view();
  assert.equal(wire.previews.at(-1).text, text);
  const work = await f.work();
  assert.equal(work.previews.length, before.previews.length + 1);
  assert.equal(Object.hasOwn(work.previews.at(-1), 'basisCheck'), false);
});

async function stagePreview(t, config) {
  const fixture = await createFixture({
    title: '接戏续章', branches: [{ id: 'main', title: '正文', dir: '正文', chapters: { '第001章-起点.md': '起点。\n' } }],
  });
  t.after(() => fixture.cleanup());
  const host = createFakeDshHost({ root: fixture.root });
  t.after(() => host.dispose());
  const sink = { actionKinds: [], projections: [] };
  host.services.set('actionCards', {
    register(kind) { sink.actionKinds.push(kind); return () => undefined; },
    record() {},
    view() { return { decisions: {} }; },
  });
  host.services.set('sessionProjections', { register(definition) { sink.projections.push(definition); return () => undefined; } });
  apply(host.ctx, config);
  const exec = host.exec({ id: fixture.ctx.sessionId, session: { id: fixture.ctx.sessionId, header: { cwd: fixture.root } } });
  const call = (name, args) => host.registered.get(name).execute(args, exec);
  const begin = await call('writing_begin', {});
  assert.equal(begin.ok, true, JSON.stringify(begin));
  const draft = await call('writing_draft', { continuationId: begin.continuationId, text: '续章正文第一版。' });
  assert.equal(draft.ok, true, JSON.stringify(draft));
  const review = await call('writing_review', { continuationId: begin.continuationId, draftId: draft.draftId, verdict: 'pass', summary: '同版回读。', findings: [] });
  assert.equal(review.ok, true, JSON.stringify(review));
  await assert.rejects(
    () => call('writing_preview', { continuationId: begin.continuationId, draftId: draft.draftId, chapterTitle: '不能建计划' }),
    /只做同版已审核试读|不接受/u,
  );
  const shown = await call('writing_preview', { continuationId: begin.continuationId, draftId: draft.draftId });
  assert.equal(shown.ok, true, JSON.stringify(shown));
  return { host, sink, shown, projections: sink.projections.map(item => item.key), actionKinds: sink.actionKinds.length };
}

test('负例：stage 只试读与错配 formal+stage 都不产生依据回指', async t => {
  for (const config of [
    { stageTrialOnly: true, allowGlobalTools: ['skill', 'propose_action'], omitTools: [] },
    { stageTrialOnly: true, formalCard: true, probeChain: true, allowGlobalTools: ['skill', 'propose_action'], omitTools: [] },
  ]) {
    const s = await stagePreview(t, config);
    assert.equal(s.actionKinds, 0, 'stage 硬关正式卡');
    assert.ok(s.projections.includes('writingStageTrial'));
    assert.ok(!s.projections.includes('writingPreviewChain'));
    assert.equal(Object.hasOwn(s.shown, 'basisCheck'), false);
    assert.equal(Object.hasOwn(s.shown, 'text'), false);
    const def = s.host.registered.get('writing_preview');
    const rendered = def.output.render({}, s.shown).map(block => block.text).join('\n');
    assert.ok(rendered.includes('独立只读试读通道'));
    assertNoHint(rendered, 'stage 预览');
    // 即便值里塞入伪造 basisCheck 与 plan，stage 旧渲染也不采纳
    const forged = {
      ...s.shown,
      plan: { stateChanges: [{}], knowledgeChanges: [{}] },
      basisCheck: { scope: 'plan_only', heard: [{ index: 0, fragment: 'part', at: uniqueSpot(0, 1) }], fulfilled: [], omittedHeard: 0, omittedFulfilled: 0 },
    };
    const forgedRender = def.output.render({ basisCheck: forged.basisCheck }, forged).map(block => block.text).join('\n');
    assertNoHint(forgedRender, 'stage 伪造值');
    assert.equal(def.output.presentationMeta({}, s.shown)?.kind, 'writing-stage-preview-v1');
  }
});

test('负例：老式无卡、纯探针与双开探针都不附加 basisCheck 或提示', async t => {
  const cases = [
    { label: '老式无卡', config: {}, modelGetsText: true, projections: [] },
    { label: '纯探针', config: { probeChain: true }, modelGetsText: false, projections: ['writingPreviewChain'] },
    { label: '双开探针', config: { formalCard: true, probeChain: true }, modelGetsText: false, projections: ['writingPreviewChain'] },
  ];
  for (const item of cases) {
    const f = await setup(t, { config: item.config });
    const { draft } = await draftAndReview(f.call, f.continuationId, MAIN_TEXT);
    const args = mainPlanArgs(f.continuationId, draft.draftId);
    const result = await f.call('writing_preview', args);
    assert.equal(result.ok, true, `${item.label}: ${JSON.stringify(result)}`);
    assert.equal(Object.hasOwn(result, 'basisCheck'), false, item.label);
    assert.equal(Object.hasOwn(result, 'text'), item.modelGetsText, item.label);
    assert.equal(result.plan.chapterTitle, '示例', item.label);
    const rendered = f.render('writing_preview', result, args);
    assertNoHint(rendered, item.label);
    assert.equal(rendered.includes(MAIN_TEXT), item.modelGetsText, item.label);
    if (item.modelGetsText) {
      assert.ok(rendered.includes('请把上面“试稿正文开始/结束”之间的内容原样写进你的回复消息里'));
    } else {
      assert.ok(rendered.includes('正文由 Host 预览卡片/slot 直接展示，不要转述、不要重抄全文。'));
    }
    for (const key of item.projections) assert.ok(f.projection(key) !== undefined, `${item.label} 缺少投影 ${key}`);
    if (item.projections.length > 0) {
      const wire = f.view();
      assert.equal(JSON.stringify(wire).includes('basisCheck'), false, item.label);
      assert.ok(wire.previews[0].plan !== undefined, item.label);
    }
    const present = f.tool('writing_preview').presentCall(args);
    assert.deepEqual(present.rawInput, args, item.label);
    assert.equal(Object.hasOwn(present.rawInput, 'basisCheck'), false, item.label);
    const saved = (await f.work()).previews.at(-1);
    assert.equal(saved.plan.chapterTitle, '示例', item.label);
    assert.equal(Object.hasOwn(saved, 'basisCheck'), false, item.label);
  }
});

test('负例：首章试稿通道不受影响，不附加提示', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-p02-opening-'));
  const host = createFakeDshHost({ root });
  t.after(() => host.dispose());
  const sink = { projections: [] };
  host.services.set('sessionProjections', { register(definition) { sink.projections.push(definition); return () => undefined; } });
  host.services.set('actionCards', { register() { return () => undefined; }, record() {}, view() { return { decisions: {} }; } });
  apply(host.ctx, { ...FORMAL_CONFIG, openingTrial: true });
  const exec = host.exec();
  const call = (name, args) => host.registered.get(name).execute(args, exec);

  const prepare = await call('writing_opening_trial', { action: 'prepare', chapterTitle: '回窑', text: '她打开窑门。\n' });
  assert.equal(prepare.ok, true, JSON.stringify(prepare));
  const review = await call('writing_opening_trial', {
    action: 'review', draftId: prepare.draftId, revision: prepare.revision, verdict: 'pass', summary: '同版回读。', findings: [],
  });
  assert.equal(review.ok, true, JSON.stringify(review));
  const preview = await call('writing_opening_trial', { action: 'preview', draftId: prepare.draftId, revision: prepare.revision });
  assert.equal(preview.ok, true, JSON.stringify(preview));
  assert.equal(preview.action, 'preview');
  assert.equal(Object.hasOwn(preview, 'basisCheck'), false);

  const def = host.registered.get('writing_opening_trial');
  const rendered = def.output.render({ action: 'preview' }, preview).map(block => block.text).join('\n');
  assert.ok(rendered.includes('已交付首章试稿'));
  assert.ok(rendered.includes('不要重抄'));
  assertNoHint(rendered, '首章预览');
  // 即便旧值夹带 basisCheck，首章渲染也不采纳
  const forged = {
    ...preview,
    plan: { stateChanges: [{}], knowledgeChanges: [{}] },
    basisCheck: { scope: 'plan_only', heard: [{ index: 0, fragment: 'part', at: uniqueSpot(0, 1) }], fulfilled: [], omittedHeard: 0, omittedFulfilled: 0 },
  };
  const forgedRender = def.output.render({ action: 'preview' }, forged).map(block => block.text).join('\n');
  assertNoHint(forgedRender, '首章伪造值');
  // 首章只在宿主暂存/展示，不写正式文件或工作记录
  assert.deepEqual(await readdir(root), []);
});

test('负例：旧回包与无效新增结构按旧渲染兜底，不插入任意文本', async t => {
  const f = await setup(t);
  const { draft } = await draftAndReview(f.call, f.continuationId, MAIN_TEXT);
  const result = await f.call('writing_preview', mainPlanArgs(f.continuationId, draft.draftId));
  assert.equal(result.ok, true, JSON.stringify(result));

  const oldValue = { ...result };
  delete oldValue.basisCheck;
  delete oldValue.plan;
  const oldBlocks = f.tool('writing_preview').output.render({}, oldValue).map(block => block.text);
  assert.equal(oldBlocks.length, 1);
  assertNoHint(oldBlocks[0], '旧回包');
  assert.equal(renderPreviewBasisHint({ ...oldValue, basisCheck: result.basisCheck }), undefined, '无计划的旧回包不采纳 basisCheck');

  const malformed = [
    { ...result, plan: undefined, basisCheck: result.basisCheck },
    { ...result, plan: { stateChanges: result.plan.stateChanges }, basisCheck: result.basisCheck },
    { ...result, basisCheck: { ...result.basisCheck, scope: 'other' } },
    { ...result, basisCheck: { ...result.basisCheck, heard: [{ ...result.basisCheck.heard[0], fragment: 'heard' }] } },
    { ...result, basisCheck: { ...result.basisCheck, heard: [{ ...result.basisCheck.heard[0], index: 99 }] } },
    { ...result, basisCheck: { ...result.basisCheck, heard: [{ ...result.basisCheck.heard[0], at: { match: 'unique', points: [], more: false } }] } },
    { ...result, basisCheck: { ...result.basisCheck, heard: [{ ...result.basisCheck.heard[0], at: { match: 'unique', points: [{ offset: 0, line: '第1行' }], more: false } }] } },
    { ...result, basisCheck: { ...result.basisCheck, heard: [{ ...result.basisCheck.heard[0], content: 'P01' }] } },
    { ...result, basisCheck: { ...result.basisCheck, fulfilled: [{ ...result.basisCheck.fulfilled[0], comparison: 'unpaired', openIndex: 1, openAt: null }] } },
    { ...result, basisCheck: { ...result.basisCheck, omittedHeard: -1 } },
    { ...result, basisCheck: { ...result.basisCheck, heard: [], fulfilled: [], omittedHeard: 0, omittedFulfilled: 0 } },
    { ...result, ok: false },
  ];
  for (const value of malformed) {
    assert.equal(renderPreviewBasisHint(value), undefined, JSON.stringify(value.basisCheck));
    const blocks = f.tool('writing_preview').output.render({}, value).map(block => block.text);
    assert.ok(blocks.every(text => !text.includes('依据核对')));
  }
});

/* ------------------------------------------------------------------ */
/* 渲染固定文案与单测                                                   */
/* ------------------------------------------------------------------ */

test('正例：渲染固定短语覆盖未匹配/未定位/多处/本计划未配对与省略数', () => {
  const value = {
    ok: true,
    plan: { knowledgeChanges: [{}, {}, {}], stateChanges: [{}, {}, {}, {}] },
    basisCheck: {
      scope: 'plan_only',
      heard: [
        { index: 0, fragment: 'unmatched', at: { match: 'missing', points: [], more: false } },
        { index: 1, fragment: 'absent', at: { match: 'multiple', points: [{ offset: 5, line: 3 }, { offset: 9, line: 5 }], more: false } },
        { index: 2, fragment: 'whole_basis', at: uniqueSpot(1, 1) },
      ],
      fulfilled: [
        {
          index: 1, comparison: 'different_quote', openIndex: 0,
          at: uniqueSpot(7, 9),
          openAt: { match: 'multiple', points: [{ offset: 2, line: 7 }, { offset: 4, line: 8 }], more: false },
        },
        { index: 2, comparison: 'unpaired', openIndex: null, at: { match: 'missing', points: [], more: false }, openAt: null },
        { index: 3, comparison: 'same_quote', openIndex: 0, at: uniqueSpot(3, 2), openAt: uniqueSpot(6, 4) },
      ],
      omittedHeard: 2,
      omittedFulfilled: 3,
    },
  };
  const hint = renderPreviewBasisHint(value);
  assert.ok(hint !== undefined);
  assert.deepEqual(hint.split('\n'), [
    '依据核对（仅核对提案，不证明听见或兑现；下列位置是正文内线索，不是作者要输入的偏移）：',
    '- 听闻#1：片段未匹配；依据未定位。',
    '- 听闻#2：未附片段；依据多处（第3行、第5行）。',
    '- 听闻#3：片段同引文；依据第1行。',
    '- 兑现#2：依据第9行；许诺#1 多处（第7行、第8行）；异引。',
    '- 兑现#3：依据未定位；本计划未配对。',
    '- 兑现#4：依据第2行；许诺#1 第4行；同引。',
    '- 另有听闻 2 项未列出。',
    '- 另有兑现 3 项未列出。',
    '请用 writing_read_draft 回读同一版冻结正文，核对实际收件或兑现动作；这只是回读线索，不要求作者填表或确认，不新增工具调用，不改正式采用。',
  ]);
});

test('单测：buildPreviewBasisCheck 消费四个真实导出，冻结输入无改写，且对齐编号示例', () => {
  // 合成口径与 编号示例.json 相同；正文经冻结规范为 LF 后作为 result.text 传入。
  const text = ['序😀', 'P01想说“Q6换柜”，但没有开口。', 'P02不在门口。', 'P01答应：“把K7送去。”', '', 'P02接过K7。'].join('\n');
  const plan = {
    chapterTitle: '示例',
    predecessorChapterId: 'ch-synthetic-1',
    predecessorRevisionId: `sha256:${'a'.repeat(64)}`,
    stateChanges: [
      { kind: 'holding', subjectKind: 'item', subject: 'K7', state: '已接过', basisQuote: 'P02接过K7。' },
      { kind: 'promise', promiseKind: 'promise', promisor: 'P01', promisee: 'P02', content: '交付K7', basisQuote: '把K7送去。' },
      { kind: 'promise', promiseKind: 'promise', promisor: 'P01', promisee: 'P02', content: '交付K7', basisQuote: 'P02接过K7。', status: 'fulfilled' },
    ],
    knowledgeChanges: [
      { holder: 'P01', acquisition: 'witnessed', content: 'K7', basisQuote: 'P02接过K7。' },
      { holder: 'P02', acquisition: 'heard', source: 'P01', content: 'Q6改换容器', basisQuote: 'P01想说“Q6换柜”，但没有开口。', perceivedText: 'Q6换柜' },
    ],
    relationshipChanges: [],
  };
  const freeze = value => {
    if (value !== null && typeof value === 'object') {
      for (const child of Object.values(value)) freeze(child);
      Object.freeze(value);
    }
    return value;
  };
  freeze(plan);
  const snapshot = JSON.stringify(plan);
  const check = buildPreviewBasisCheck(text, plan);
  assert.deepEqual(check, {
    scope: 'plan_only',
    heard: [{ index: 1, fragment: 'part', at: uniqueSpot(4, 2) }],
    fulfilled: [{ index: 2, comparison: 'different_quote', openIndex: 1, at: uniqueSpot(48, 6), openAt: uniqueSpot(39, 4) }],
    omittedHeard: 0,
    omittedFulfilled: 0,
  });
  assert.equal(JSON.stringify(plan), snapshot, '冻结计划不得被改写');

  // 组合层逐项复用四个真实导出，不另写平行判断
  assert.deepEqual(selectPreviewClaims(plan), { scope: 'plan_only', heard: [1], fulfilled: [2], omittedHeard: 0, omittedFulfilled: 0 });
  assert.equal(classifyHeardFragment(plan.knowledgeChanges[1]), 'part');
  assert.deepEqual(compareFulfillment(plan.stateChanges, 2), { comparison: 'different_quote', openIndex: 1 });
  assert.deepEqual(locatePreviewBasis(text, plan.knowledgeChanges[1].basisQuote), uniqueSpot(4, 2));
  assert.deepEqual(locatePreviewBasis(text, plan.stateChanges[2].basisQuote), uniqueSpot(48, 6));
  assert.deepEqual(locatePreviewBasis(text, plan.stateChanges[1].basisQuote), uniqueSpot(39, 4));

  // 无目标、缺字段/旧计划形状：不生成
  assert.equal(buildPreviewBasisCheck(text, { ...plan, knowledgeChanges: [], stateChanges: [] }), undefined);
  assert.equal(buildPreviewBasisCheck(text, { chapterTitle: '旧形状', stateChanges: plan.stateChanges }), undefined);
  assert.equal(buildPreviewBasisCheck(text, {}), undefined);
});

/* ------------------------------------------------------------------ */
/* 核实例                                                              */
/* ------------------------------------------------------------------ */

test('核实例：工作记录只增预期预览，投影与卡无 basisCheck，正式索引与章节不变，零作者问答', async t => {
  const f = await setup(t);
  const { draft } = await draftAndReview(f.call, f.continuationId, MAIN_TEXT);
  const beforeWork = await f.work();
  const beforeIndex = JSON.stringify(await f.projectIndex());
  const beforeChapter = await f.readChapter();
  const beforeTools = [...f.host.registered.keys()].sort();
  const args = mainPlanArgs(f.continuationId, draft.draftId);

  const result = await f.call('writing_preview', args);
  assert.equal(result.ok, true, JSON.stringify(result));

  // 工作记录：只多一条预期预览，其余原样；预览记录不带派生字段
  const afterWork = await f.work();
  assert.equal(afterWork.previews.length, beforeWork.previews.length + 1);
  const saved = afterWork.previews.at(-1);
  assert.deepEqual(Object.keys(saved).sort(), ['deliveredAt', 'draftId', 'draftTextSha256', 'plan', 'previewId', 'reviewId', 'sessionId']);
  assert.equal(Object.hasOwn(saved, 'basisCheck'), false);
  assert.deepEqual(saved.plan, result.plan);
  assert.deepEqual({ ...afterWork, previews: afterWork.previews.slice(0, -1) }, beforeWork);
  assert.equal(afterWork.adoption, undefined);

  // 正式索引与章节文件不变；没有新稿/审核
  assert.equal(JSON.stringify(await f.projectIndex()), beforeIndex);
  assert.equal(await f.readChapter(), beforeChapter);
  assert.equal(afterWork.drafts.length, beforeWork.drafts.length);
  assert.equal(afterWork.reviews.length, beforeWork.reviews.length);

  // 零作者问答、零额外工具/角色
  assert.equal(f.host.asks.length, 0);
  assert.deepEqual([...f.host.registered.keys()].sort(), beforeTools);
  assert.equal(f.host.registered.has('writing_actor_stage'), false);
  assert.equal(f.host.registered.has('writing_world_sandbox'), false);

  // Host 投影与 client slot 均无 basisCheck；client 只用合成提案做纯投影
  const wire = f.view();
  assert.equal(JSON.stringify(wire).includes('basisCheck'), false);
  assert.equal(wire.previews.length, 1);
  const client = await loadClient();
  const cards = proposalCards([{ callId: 'call-synthetic', previewId: result.previewId }]);
  const hostSlot = hostSelectFormalSlot(cards, wire, {});
  const clientSlot = client.selectFormalSlot(cards, wire, {});
  assert.deepEqual(clientSlot, hostSlot);
  const item = clientSlot.find(entry => entry.callId === 'call-synthetic');
  assert.equal(item.status, 'pending');
  assert.equal(item.text, MAIN_TEXT);
  assert.equal(Object.hasOwn(item, 'basisCheck'), false);
  assert.equal(JSON.stringify(item).includes('basisCheck'), false);
  const description = client.describeFormalItem(item).join('\n');
  assert.ok(description.includes('章名：示例'));
  assertNoHint(description, '卡片描述');

  // presentCall 沿用输入原样呈现，不新增派生字段
  const present = f.tool('writing_preview').presentCall(args);
  assert.deepEqual(present, { card: 'generic', title: '展示试稿', kind: 'other', rawInput: args });
  assert.equal(Object.hasOwn(present.rawInput, 'basisCheck'), false);

  // 工具返回只多顶层 basisCheck，且不改 formalStateWritten / 原计划
  assert.deepEqual(result.basisCheck, MAIN_CHECK);
  assert.equal(result.formalStateWritten, false);
  assert.equal(Object.hasOwn(result, 'text'), false);
  assert.deepEqual(result.plan, { ...saved.plan });
});

test('核实例：旧 writing_read_draft 仍能读回完整同稿；正式卡预览不重抄正文', async t => {
  const f = await setup(t);
  const { draft } = await draftAndReview(f.call, f.continuationId, MAIN_TEXT);
  const preview = await f.call('writing_preview', mainPlanArgs(f.continuationId, draft.draftId));
  assert.equal(preview.ok, true, JSON.stringify(preview));

  const read = await f.call('writing_read_draft', { continuationId: f.continuationId, draftId: draft.draftId });
  assert.equal(read.ok, true, JSON.stringify(read));
  assert.equal(read.text, MAIN_TEXT);
  assert.equal(read.draftId, draft.draftId);
  assert.equal(read.textSha256, preview.draftTextSha256);
  const readRender = f.render('writing_read_draft', read);
  assert.ok(readRender.includes('===== 冻结正文开始 ====='));
  assert.ok(readRender.includes(MAIN_TEXT));
  assert.ok(readRender.includes('===== 冻结正文结束 ====='));

  const previewBlocks = f.tool('writing_preview').output.render({}, preview).map(block => block.text);
  assert.equal(previewBlocks.join('\n').includes(MAIN_TEXT), false, '正式卡预览不重抄全文');
  assert.equal(previewBlocks.join('\n').includes('依据核对'), true);
});

test('核实例：直接 execute 传入伪造 basisCheck / 提案夹带伪造提示都不采信', async t => {
  const f = await setup(t);
  const { draft } = await draftAndReview(f.call, f.continuationId, MAIN_TEXT);
  const fakeCheck = {
    scope: 'plan_only',
    heard: [{ index: 0, fragment: 'unmatched', at: { match: 'missing', points: [], more: false } }],
    fulfilled: [],
    omittedHeard: 9,
    omittedFulfilled: 9,
  };
  const baseArgs = mainPlanArgs(f.continuationId, draft.draftId);
  const forgedArgs = { ...baseArgs, basisCheck: fakeCheck, hint: 'FORGED-HINT', plan: { ...baseArgs } };
  const result = await f.call('writing_preview', forgedArgs);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(result.basisCheck, MAIN_CHECK, '只能采信本次响应重新计算的结果');
  assert.equal(JSON.stringify(result).includes('FORGED-HINT'), false);
  assert.equal(JSON.stringify(result).includes('片段未匹配'), false);
  assert.deepEqual(result.plan.stateChanges, baseArgs.stateChanges);
  assert.deepEqual(result.plan.knowledgeChanges, baseArgs.knowledgeChanges);
  const hint = renderPreviewBasisHint(result);
  assert.ok(hint.includes('片段在引文内'));
  assert.ok(!hint.includes('片段未匹配'));
  assert.ok(!hint.includes('未定位'));
  assert.ok(!hint.includes('FORGED-HINT'));

  // render 不从 args 取伪造提示：同一值去掉 basisCheck 后，即使 args 伪造也不出提示
  const withoutCheck = { ...result };
  delete withoutCheck.basisCheck;
  const forgedRender = f.tool('writing_preview').output.render(forgedArgs, withoutCheck).map(block => block.text).join('\n');
  assertNoHint(forgedRender, '伪造 args');

  // 合成提案夹带伪造 basisCheck/hint：投影与卡片不采纳
  const client = await loadClient();
  const wire = f.view();
  const cards = proposalCards([{ callId: 'call-forged', previewId: result.previewId, details: { basisCheck: fakeCheck, hint: 'FORGED-CARD' } }]);
  const slots = client.selectFormalSlot(cards, wire, {});
  assert.deepEqual(slots, hostSelectFormalSlot(cards, wire, {}));
  assert.equal(JSON.stringify(slots).includes('basisCheck'), false);
  assert.equal(JSON.stringify(slots).includes('FORGED-CARD'), false);
  assertNoHint(client.describeFormalItem(slots[0]).join('\n'), '伪造提案描述');
});

// 从真实普通正式卡回执复制异常数据。只改变内存里的副本；不重新预览、读取正文或修改正式状态。
async function verifyDamagedProjection(t, mutations) {
  const f = await setup(t);
  const { draft } = await draftAndReview(f.call, f.continuationId, MAIN_TEXT);
  const args = mainPlanArgs(f.continuationId, draft.draftId);
  const result = await f.call('writing_preview', args);
  assert.deepEqual(result.basisCheck, MAIN_CHECK);
  const before = await f.work();
  const show = value => f.tool('writing_preview').output.render(args, value);
  const { basisCheck, ...legacy } = result;
  const prior = show(legacy);
  assert.equal(prior.length, 1);
  assert.equal(show(result).length, 2);
  for (const [name, edit] of Object.entries(mutations)) {
    const copy = structuredClone(result);
    edit(copy.basisCheck, copy);
    const legacyCopy = structuredClone(copy);
    delete legacyCopy.basisCheck;
    assert.deepEqual(show(copy), show(legacyCopy), name);
  }
  assert.deepEqual(await f.work(), before);
  assert.deepEqual(result.basisCheck, basisCheck);
}

test('依据核对：单点不称多处，唯一或未定位不允许有更多命中', async t => {
  await verifyDamagedProjection(t, {
    singleAsMany: q => { q.heard[0].at.match = 'multiple'; },
    uniqueAndMore: q => { q.heard[0].at.more = true; },
    emptyAndMore: q => { q.heard[0].at = { match: 'missing', points: [], more: true }; },
    twoAndMore: q => { q.heard[0].at = { match: 'multiple', points: [{offset:1,line:1},{offset:3,line:1}], more:true }; },
  });
});

test('依据核对：不展示倒序、重复、反向行号或超过本稿长度的位置', async t => {
  await verifyDamagedProjection(t, {
    reversed: q => { q.heard[0].at = { match:'multiple', points:[{offset:5,line:1},{offset:3,line:1}], more:false }; },
    duplicate: q => { q.heard[0].at = { match:'multiple', points:[{offset:2,line:1},{offset:2,line:1}], more:false }; },
    decreasing: q => { q.heard[0].at = { match:'multiple', points:[{offset:4,line:2},{offset:8,line:1}], more:false }; },
    lineOutside: q => { q.heard[0].at = uniqueSpot(1, 30); },
    offsetOutside: (q, v) => { q.fulfilled[0].at = uniqueSpot(v.charCount, 2); },
  });
});

test('依据核对：仅响应中的有效原计划可供核对，不能借错误下标或片段标签误指人物', async t => {
  await verifyDamagedProjection(t, {
    witnessIsNotHeard: q => { q.heard[0].index = 0; },
    wrongLabel: q => { q.heard[0].fragment = 'absent'; },
    oldKnowledge: (_, v) => { v.plan.knowledgeChanges[1].recordId = 'rec-previous'; },
    noTitle: (_, v) => { delete v.plan.chapterTitle; },
    missingEntry: (_, v) => { v.plan.knowledgeChanges[1] = {}; },
    failedReview: (_, v) => { v.reviewVerdict = 'blocked'; },
  });
});

test('依据核对：同引异引、许诺配对和兑现项必须与本次计划相符', async t => {
  await verifyDamagedProjection(t, {
    self: q => { q.fulfilled[0].openIndex = q.fulfilled[0].index; },
    holding: q => { q.fulfilled[0].openIndex = 0; },
    differentParties: (_, v) => { v.plan.stateChanges[1].promisee = 'P09'; },
    wrongComparison: q => { q.fulfilled[0].comparison = 'same_quote'; },
    wrongPair: q => { Object.assign(q.fulfilled[0], {comparison:'unpaired', openAt:null, openIndex:null}); },
  });
});

test('依据核对：不得多列、漏列或虚报省略数；原始计划和旧版提示不变', async t => {
  await verifyDamagedProjection(t, {
    omitted: q => { q.omittedHeard = 8; },
    duplicate: q => { q.fulfilled.push(q.fulfilled[0]); },
    dropped: q => { q.heard = []; },
    shifted: (_, v) => { v.plan.knowledgeChanges.unshift(witnessedChange()); },
  });
});
