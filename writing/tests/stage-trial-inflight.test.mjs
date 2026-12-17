/**
 * 0.2.43 试读在途原文 · 独立黑盒回归（T）。
 *
 * 只用合成编号、临时工作区、真实 apply 注册的工具/真实 execute 与 output.render、
 * 离线 fake host、确定性演员替身和独立 Node 进程冷开；不读取真实作品/会话/配置/凭据，
 * 不调用真实写手、演员、外部 API 或网络，不导入实现内部校验 helper 反推期望。
 * 校验值全部按契约用 node:crypto 独立计算；当前 dist 是 042d 时本文件预期由主控在
 * 043 实现 build 后统一运行。
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { actorPrompt } from '../dist/domain/actor-context.js';
import { TRIAL_PREVIEW_CANCEL_LABEL } from '../dist/domain/continuation.js';
import {
  BODY_EDGE, BODY_HINT, BODY_MAIN, EMOJI_QUOTE, LONG_QUOTE, MAIN_LEAK_MARKERS, MARK_ALT, MARK_HINT,
  MARK_MAIN, MARK_MISSING, MARK_OVERLAP, MARK_REPEAT, P01, P02, P03, P04, ROOM, UNKNOWN_MARK_LINE,
  assertJsonSafe, assertMarkedOpen, assertNoMarkers, assertNoPause, assertNoUndefined, assertSafeFailure,
  assertUnchanged, assertUnknownOpen, begin, bindSelected, bindingFiles, bindingPath, callsDetails,
  changedKeys, coldActorSpeech, coldReadBind, coldSnapshot, coldStageService, countFsReads, createFakeActorRuntime,
  createVersion, dispatchScene, draftOf, entriesA, entriesB, evidenceOfScene, expectToolArgsError,
  freezeDraft, inflightChecksum, installSpeech, markFrom, markLine, mutateSpeechOneSide, mutateWorkFile,
  normalizeTrialText, openBinding, previewDraft, previewOf, readBindingFile, readTextAt, readWorkFile,
  renderOf, reviewDraft, reviewOf, roomScene, selectSource, setupFormalHost, setupNormalHost, setupStage,
  sha256Digest, snapshot, workPath, writeTextAt, writeWorkFile, withdrawScene, wrapRuntime,
} from './support/trial-inflight-fixture.mjs';

const COLD_HELPER = fileURLToPath(new URL('./support/trial-inflight-cold.mjs', import.meta.url));
const DRAFT_MARKERS = [MARK_MAIN, MARK_ALT, '甲把木牌', '灯芯', '试读开头', '窗外的雨'];

/** ToolArgsError 消息不得回显引文、路径或栈。 */
async function expectToolArgsErrorSafe(run, { label = '', root, markers = DRAFT_MARKERS } = {}) {
  await assert.rejects(run, error => {
    assert.equal(error?.name, 'ToolArgsError', `${label}: 期望 ToolArgsError，实际 ${error?.name ?? String(error)}`);
    const message = typeof error?.message === 'string' ? error.message : '';
    for (const marker of markers) {
      assert.equal(message.includes(marker), false, `${label}: 错误消息不得回显 ${marker}`);
    }
    assert.equal(message.includes(root), false, `${label}: 错误消息不得包含工作区路径`);
    assert.equal(message.includes('.writing'), false, `${label}: 错误消息不得包含内部路径`);
    assert.equal(/SyntaxError|Unexpected token| at Object\.| at [A-Za-z]:\\/u.test(message), false, `${label}: 错误消息不得包含栈`);
    return true;
  });
}

function assertNoInflightMeta(value, label) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  assert.equal(text.includes('trialInflightSha256'), false, `${label}: 不得出现 trialInflightSha256`);
  assert.equal(text.includes('trialInflight'), false, `${label}: 不得出现 trialInflight`);
}

function reviewResultOf(work, reviewId) {
  return reviewOf(work, reviewId);
}

function previewResultOf(work, previewId) {
  return previewOf(work, previewId);
}

/* ------------------------------------------------------------------ */
/* 1. 入口：schema、普通/正式拒绝                                       */
/* ------------------------------------------------------------------ */

test('[入口] stage 的 writing_review 暴露可选字符串 trialInflight 并写明用途；普通/正式模式不暴露', async t => {
  const stage = await setupStage(t);
  const stageReview = stage.host.registered.get('writing_review');
  assert.ok(stageReview, 'stage 必须注册 writing_review');
  const stageProps = stageReview.parameters.properties;
  assert.ok(Object.hasOwn(stageProps, 'trialInflight'), 'stage schema 应包含 trialInflight');
  assert.equal(stageProps.trialInflight.type, 'string');
  assert.equal(stageReview.parameters.required.includes('trialInflight'), false, 'trialInflight 必须是可选参数');
  const description = stageProps.trialInflight.description;
  assert.equal(typeof description, 'string');
  assert.ok(description.length > 0, '参数说明不得为空');
  assert.match(description, /唯一/u, '说明应写明摘一处唯一连续原文');
  assert.match(description, /省略/u, '说明应写明可省略');
  assert.match(description, /在途|仍在发生/u, '说明应写明在途/仍在发生');
  // writing_read_draft 保持只读，不新增该参数。
  const stageRead = stage.host.registered.get('writing_read_draft');
  assert.equal(Object.hasOwn(stageRead.parameters.properties, 'trialInflight'), false, 'writing_read_draft 不得新增 trialInflight');

  for (const [mode, makeHost] of [['普通模式', setupNormalHost], ['正式模式', setupFormalHost]]) {
    const host = await makeHost(t);
    const review = host.host.registered.get('writing_review');
    assert.ok(review, `${mode}: 应注册 writing_review`);
    assert.equal(Object.hasOwn(review.parameters.properties, 'trialInflight'), false, `${mode}: schema 不得暴露 trialInflight`);
    assert.equal(review.parameters.required.includes('trialInflight'), false, `${mode}: required 不得出现 trialInflight`);
  }
});

test('[入口] 普通/正式模式直接 execute 带 trialInflight（含空串/undefined/null/对象）抛 ToolArgsError；服务层 trial_inflight_not_allowed；不写审核', async t => {
  const cases = [
    ['空串', ''],
    ['undefined 键', undefined],
    ['null', null],
    ['字符串', MARK_MAIN],
    ['对象', { quote: MARK_MAIN, offset: 5 }],
    ['数组', [MARK_MAIN]],
  ];

  // ---- 普通模式 ----
  {
    const s = await setupNormalHost(t);
    const continuationId = await begin(s.call);
    const draft = await freezeDraft(s.call, { continuationId, text: BODY_MAIN });
    const rawPath = workPath(s.root, continuationId);
    const rawBefore = await readTextAt(rawPath);
    for (const [label, value] of cases) {
      await expectToolArgsErrorSafe(
        s.call('writing_review', {
          continuationId, draftId: draft.draftId, verdict: 'pass', summary: '同版审核说明。', findings: [],
          trialInflight: value,
        }),
        { label: `普通模式 ${label}`, root: s.root },
      );
      assert.equal(await readTextAt(rawPath), rawBefore, `普通模式 ${label}: 不得写半条审核`);
    }
    // 服务层同样拒绝，且任何取值都不吞参写审核。
    for (const value of ['', undefined, null, { quote: MARK_MAIN, offset: 5 }]) {
      const result = await s.fixture.service.reviewDraft(s.fixture.ctx, {
        continuationId, draftId: draft.draftId, verdict: 'pass', summary: '同版审核说明。', findings: [],
        trialInflight: value,
      });
      assert.equal(result.ok, false, `普通模式服务层 ${JSON.stringify(value)}: ${JSON.stringify(result)}`);
      assert.equal(result.code, 'trial_inflight_not_allowed');
      assert.equal(await readTextAt(rawPath), rawBefore, '服务层拒绝不得写审核');
    }
    // 普通模式正常审核/试读仍可用，卡与回执不带新字段。
    const normalReview = await reviewDraft(s.call, { continuationId, draftId: draft.draftId });
    assert.equal(normalReview.ok, true, JSON.stringify(normalReview));
    const preview = await previewDraft(s.call, { continuationId, draftId: draft.draftId });
    assert.equal(preview.ok, true, JSON.stringify(preview));
    assertNoInflightMeta(normalReview, '普通模式审核回执');
    assertNoInflightMeta(preview, '普通模式试读回执');
    const work = await readWorkFile(s.root, continuationId);
    assert.equal(Object.hasOwn(reviewResultOf(work, normalReview.reviewId), 'trialInflight'), false);
    const record = previewResultOf(work, preview.previewId);
    assert.equal(Object.hasOwn(record, 'trialInflightSha256'), false, '普通模式卡不得有校验值');
    assert.equal(Object.hasOwn(record, 'trialInflight'), false, '普通模式卡不得有标注');
    assert.equal(record.trialSource, undefined, '普通模式卡不得有 trialSource');
  }

  // ---- 正式模式（formalCard） ----
  {
    const s = await setupFormalHost(t);
    const continuationId = await begin(s.call);
    const draft = await freezeDraft(s.call, { continuationId, text: BODY_MAIN });
    const rawPath = workPath(s.root, continuationId);
    const rawBefore = await readTextAt(rawPath);
    for (const [label, value] of cases) {
      await expectToolArgsErrorSafe(
        s.call('writing_review', {
          continuationId, draftId: draft.draftId, verdict: 'pass', summary: '同版审核说明。', findings: [],
          trialInflight: value,
        }),
        { label: `正式模式 ${label}`, root: s.root },
      );
      assert.equal(await readTextAt(rawPath), rawBefore, `正式模式 ${label}: 不得写半条审核`);
    }
    const serviceRejected = await s.fixture.service.reviewDraft(s.fixture.ctx, {
      continuationId, draftId: draft.draftId, verdict: 'pass', summary: '同版审核说明。', findings: [],
      trialInflight: '',
    });
    assert.equal(serviceRejected.ok, false);
    assert.equal(serviceRejected.code, 'trial_inflight_not_allowed');
    const formalReview = await reviewDraft(s.call, { continuationId, draftId: draft.draftId });
    assert.equal(formalReview.ok, true, JSON.stringify(formalReview));
    const preview = await previewDraft(s.call, { continuationId, draftId: draft.draftId });
    assert.equal(preview.ok, true, JSON.stringify(preview));
    assertNoInflightMeta(formalReview, '正式模式审核回执');
    assertNoInflightMeta(preview, '正式模式试读回执');
    const work = await readWorkFile(s.root, continuationId);
    const record = previewResultOf(work, preview.previewId);
    assert.equal(Object.hasOwn(record, 'trialInflightSha256'), false, '正式模式卡不得有校验值');
    assert.equal(Object.hasOwn(record, 'trialInflight'), false, '正式模式卡不得有标注');
    assert.equal(record.trialSource, undefined, '正式模式卡不得有 trialSource');
  }
});

/* ------------------------------------------------------------------ */
/* 2. stage 工具层与内容级拒绝                                          */
/* ------------------------------------------------------------------ */

test('[入口] stage 工具层拒绝空白/类型/超长抛 ToolArgsError；非原文/重复/重叠/不修标点返回固定码；不写半条审核', async t => {
  const s = await setupStage(t);
  const continuationId = await begin(s.call);
  const draft = await freezeDraft(s.call, { continuationId, text: BODY_MAIN });
  const rawPath = workPath(s.root, continuationId);
  const rawBefore = await readTextAt(rawPath);
  const reviewCountBefore = (await readWorkFile(s.root, continuationId)).reviews.length;
  const toolReview = (trialInflight) => s.call('writing_review', {
    continuationId, draftId: draft.draftId, verdict: 'pass', summary: '同版审核说明。', findings: [], trialInflight,
  });

  // 工具层：空白、非字符串、超长（161 个 BMP 单元 / 81 个代理对 = 162 单元）。
  const toolErrors = [
    ['空白空格', '   '],
    ['空白换行', '\n\t'],
    ['空白 CRLF', ' \r\n '],
    ['null', null],
    ['数字', 42],
    ['布尔', true],
    ['空数组', []],
    ['嵌套数组', [MARK_MAIN]],
    ['空对象', {}],
    ['偏移对象', { quote: MARK_MAIN, offset: 5 }],
    ['161 长串', '长'.repeat(161)],
    ['81 个代理对', '😀'.repeat(81)],
  ];
  for (const [label, value] of toolErrors) {
    await expectToolArgsErrorSafe(toolReview(value), { label: `工具层 ${label}`, root: s.root });
    assert.equal(await readTextAt(rawPath), rawBefore, `工具层 ${label}: 不得写半条审核`);
    assert.equal((await readWorkFile(s.root, continuationId)).reviews.length, reviewCountBefore);
  }

  // 内容级：工具原样返回服务层固定码；提示可重试；不回显引文/路径/栈；不写审核。
  const contentErrors = [
    ['原文不存在', MARK_MISSING, 'trial_inflight_not_found', [MARK_MISSING, ...DRAFT_MARKERS]],
    ['普通重复', MARK_REPEAT, 'trial_inflight_ambiguous', [MARK_REPEAT, ...DRAFT_MARKERS]],
    ['重叠重复', MARK_OVERLAP, 'trial_inflight_ambiguous', [MARK_OVERLAP, ...DRAFT_MARKERS]],
    ['不 trim 匹配', ` ${MARK_MAIN} `, 'trial_inflight_not_found', [` ${MARK_MAIN} `, MARK_MAIN, '甲把木牌']],
    ['不修标点', '甲把木牌放在窗台！', 'trial_inflight_not_found', ['甲把木牌放在窗台！', MARK_MAIN, '甲把木牌']],
  ];
  for (const [label, value, expectedCode, markers] of contentErrors) {
    const result = await toolReview(value);
    const render = renderOf(s.render, 'writing_review', result);
    assertSafeFailure(result, render, {
      label: `内容级 ${label}`, codes: [expectedCode], markers: markers.filter(marker => marker !== '甲把木牌'), root: s.root,
    });
    // 缺失/重复必须提示“扩大引文或省略”，且不默认第一处。
    assert.match(result.message, /扩大引文|省略/u, `${label}: 应提示扩大引文或省略`);
    assert.equal(render.includes(expectedCode), true, `${label}: 渲染应含固定码`);
    assert.equal(result.message.includes(value), false, `${label}: 消息不得回显原引文`);
    assert.equal(await readTextAt(rawPath), rawBefore, `${label}: 不得写半条审核`);
    assert.equal((await readWorkFile(s.root, continuationId)).reviews.length, reviewCountBefore);
  }

  // 已有审核判据不受有效标注影响：结论/发现错误照旧拒绝，且不写审核。
  const validMark = MARK_MAIN;
  const criterionCases = [
    ['通过却带阻断项', {
      verdict: 'pass', summary: '同版审核说明。',
      findings: [{ severity: 'blocking', quote: MARK_ALT, note: '这里有阻断问题。' }],
    }, 'verdict_mismatch'],
    ['阻断却无阻断项', { verdict: 'blocked', summary: '同版审核说明。', findings: [] }, 'verdict_mismatch'],
    ['发现引用不在正文', {
      verdict: 'pass', summary: '同版审核说明。',
      findings: [{ severity: 'advisory', quote: '不存在的发现原句', note: '建议。' }],
    }, 'quote_not_found'],
  ];
  for (const [label, overrides, expectedCode] of criterionCases) {
    const result = await s.call('writing_review', {
      continuationId, draftId: draft.draftId, findings: [], ...overrides, trialInflight: validMark,
    });
    const render = renderOf(s.render, 'writing_review', result);
    assertSafeFailure(result, render, {
      label: `判据 ${label}`, codes: [expectedCode], markers: DRAFT_MARKERS, root: s.root,
    });
    assert.equal(await readTextAt(rawPath), rawBefore, `判据 ${label}: 不得写半条审核`);
    assert.equal((await readWorkFile(s.root, continuationId)).reviews.length, reviewCountBefore);
  }
  // 空白说明在工具层先被 requiredString 拒绝（服务层 empty_summary 另由直接 reviewDraft 覆盖）；有效标注不能绕过。
  await expectToolArgsErrorSafe(s.call('writing_review', {
    continuationId, draftId: draft.draftId, verdict: 'pass', summary: '   ', findings: [], trialInflight: validMark,
  }), { label: '空说明+有效标注', root: s.root });
  assert.equal(await readTextAt(rawPath), rawBefore, '空说明: 不得写半条审核');
  assert.equal((await readWorkFile(s.root, continuationId)).reviews.length, reviewCountBefore);

  // 有效标注不影响合法 findings 与 verdict；合法标注只保存到新审核，工具回执/渲染不含标注。
  const advisory = [{ severity: 'advisory', quote: MARK_ALT, note: '建议保留灯芯细节。' }];
  const okReview = await s.call('writing_review', {
    continuationId, draftId: draft.draftId, verdict: 'pass', summary: '同版审核说明。',
    findings: advisory, trialInflight: validMark,
  });
  assert.equal(okReview.ok, true, JSON.stringify(okReview));
  const okRender = renderOf(s.render, 'writing_review', okReview);
  assertNoInflightMeta(okReview, 'stage 审核回执');
  assert.equal(JSON.stringify(okReview).includes(validMark), false, '审核回执不得带出在途原文');
  assert.equal(okRender.includes(validMark), false, '审核渲染不得显示在途原文');
  assert.equal(okRender.includes('主笔在途原文'), false, '审核渲染不得出现主笔在途原文提示');
  const work = await readWorkFile(s.root, continuationId);
  const stored = reviewResultOf(work, okReview.reviewId);
  assert.deepEqual(stored.trialInflight, markFrom(BODY_MAIN, validMark));
  assert.deepEqual(stored.findings, [{ severity: 'advisory', quote: MARK_ALT, note: '建议保留灯芯细节。' }]);
  assert.equal(stored.summary, '同版审核说明。');
  assert.equal(work.reviews.length, reviewCountBefore + 1, '只应新增一条审核');
});

test('[服务层] 内部 stage reviewDraft 独立守住 invalid/too_long/not_found/ambiguous 与审核判据；失败不写审核，成功才追加', async t => {
  const s = await setupStage(t);
  const continuationId = await begin(s.call);
  const draft = await freezeDraft(s.call, { continuationId, text: BODY_MAIN });
  const { service, ctx } = coldStageService(s.fixture);
  const rawPath = workPath(s.root, continuationId);
  const rawBefore = await readTextAt(rawPath);
  const base = { continuationId, draftId: draft.draftId, verdict: 'pass', summary: '同版审核说明。', findings: [] };
  const review = input => service.reviewDraft(ctx, { ...base, ...input });
  const assertNoWrite = async label => {
    assert.equal(await readTextAt(rawPath), rawBefore, `${label}: 不得写半条审核`);
    assert.equal((await readWorkFile(s.root, continuationId)).reviews.length, 0, `${label}: 不得追加审核`);
  };

  // 工具层之外，服务层对每个非法值返回对应固定码，消息不回显引文/路径/栈，不写审核。
  const invalidCases = [
    ['空白空格', '   ', 'trial_inflight_invalid'],
    ['空白换行', '\n\t', 'trial_inflight_invalid'],
    ['null', null, 'trial_inflight_invalid'],
    ['数字', 42, 'trial_inflight_invalid'],
    ['布尔', true, 'trial_inflight_invalid'],
    ['数组', [], 'trial_inflight_invalid'],
    ['对象', {}, 'trial_inflight_invalid'],
    ['偏移对象', { quote: MARK_MAIN, offset: 5 }, 'trial_inflight_invalid'],
    ['161 单元', LONG_QUOTE + '长', 'trial_inflight_too_long'],
    ['81 代理对', '😀'.repeat(81), 'trial_inflight_too_long'],
    ['不存在', MARK_MISSING, 'trial_inflight_not_found'],
    ['不 trim', ` ${MARK_MAIN} `, 'trial_inflight_not_found'],
    ['改标点', '甲把木牌放在窗台！', 'trial_inflight_not_found'],
    ['重复', MARK_REPEAT, 'trial_inflight_ambiguous'],
    ['重叠', MARK_OVERLAP, 'trial_inflight_ambiguous'],
  ];
  for (const [label, value, expected] of invalidCases) {
    const result = await review({ trialInflight: value });
    assertSafeFailure(result, undefined, {
      label: `服务层 ${label}`, codes: [expected],
      markers: typeof value === 'string' ? [value, ...DRAFT_MARKERS] : DRAFT_MARKERS,
      root: s.root,
    });
    if (typeof value === 'string') {
      assert.equal(result.message.includes(value), false, `${label}: 消息不得回显引文`);
    }
    assert.match(result.message, /省略|缩短|扩大引文|持续|连续原文/u, `${label}: 应给出可重试提示`);
    await assertNoWrite(`服务层 ${label}`);
  }

  // 已有审核判据不被有效标注影响。
  const criterionCases = [
    ['通过带阻断项', { verdict: 'pass', findings: [{ severity: 'blocking', quote: MARK_ALT, note: '阻断。' }] }, 'verdict_mismatch'],
    ['阻断无阻断项', { verdict: 'blocked' }, 'verdict_mismatch'],
    ['发现引用不在正文', { findings: [{ severity: 'advisory', quote: '不存在的发现原句', note: '建议。' }] }, 'quote_not_found'],
    ['发现类型非法', { findings: [{ severity: 'critical', quote: MARK_ALT, note: '建议。' }] }, 'invalid_finding'],
    ['说明为空', { summary: '   ' }, 'empty_summary'],
  ];
  for (const [label, overrides, expected] of criterionCases) {
    const result = await review({ ...overrides, trialInflight: MARK_MAIN });
    assertSafeFailure(result, undefined, {
      label: `服务层判据 ${label}`, codes: [expected], markers: DRAFT_MARKERS, root: s.root,
    });
    await assertNoWrite(`服务层判据 ${label}`);
  }

  // 缺省 / 精确空串 / undefined 键 / 有效标注：只有成功才追加，且结果不带新元数据。
  const unmarkedSpecs = [
    ['缺省', {}],
    ['精确空串', { trialInflight: '' }],
    ['undefined 键', { trialInflight: undefined }],
  ];
  let expectedCount = 0;
  for (const [label, input] of unmarkedSpecs) {
    const result = await review(input);
    assert.equal(result.ok, true, `${label}: ${JSON.stringify(result)}`);
    assert.equal(Object.hasOwn(result, 'trialInflight'), false, `${label}: 服务结果不得带标注`);
    expectedCount += 1;
    const work = await readWorkFile(s.root, continuationId);
    assert.equal(work.reviews.length, expectedCount);
    const stored = reviewOf(work, result.reviewId);
    assert.equal(Object.hasOwn(stored, 'trialInflight'), false, `${label}: 未标注不得保存 trialInflight 键`);
  }
  const marked = await review({ trialInflight: MARK_MAIN });
  assert.equal(marked.ok, true, JSON.stringify(marked));
  expectedCount += 1;
  assert.equal(Object.hasOwn(marked, 'trialInflight'), false, '服务结果不得带标注');
  assert.equal(Object.hasOwn(marked, 'trialInflightSha256'), false);
  const workAfter = await readWorkFile(s.root, continuationId);
  assert.equal(workAfter.reviews.length, expectedCount);
  assert.deepEqual(reviewOf(workAfter, marked.reviewId).trialInflight, markFrom(BODY_MAIN, MARK_MAIN));
  assert.equal(JSON.stringify(marked).includes(MARK_MAIN), false, '服务结果不得回显标注原文');
});

/* ------------------------------------------------------------------ */
/* 3. 缺省 / undefined / 精确空串 → 未标注；校验值独立计算；旧卡不回填     */
/* ------------------------------------------------------------------ */

test('[回执] 缺省/undefined/精确空串按未标注；新卡校验值按契约独立计算；回执不带校验值；旧卡不回填', async t => {
  const s = await setupStage(t);
  const continuationId = await begin(s.call);
  const draft = await freezeDraft(s.call, { continuationId, text: BODY_MAIN });

  const r1 = await reviewDraft(s.call, { continuationId, draftId: draft.draftId });
  assert.equal(r1.ok, true, JSON.stringify(r1));
  const p1 = await previewDraft(s.call, { continuationId, draftId: draft.draftId });
  assert.equal(p1.ok, true, JSON.stringify(p1));
  const r2 = await reviewDraft(s.call, { continuationId, draftId: draft.draftId, trialInflight: '' });
  assert.equal(r2.ok, true, JSON.stringify(r2));
  const p2 = await previewDraft(s.call, { continuationId, draftId: draft.draftId });
  assert.equal(p2.ok, true, JSON.stringify(p2));
  const r3 = await reviewDraft(s.call, {
    continuationId, draftId: draft.draftId, withTrialInflight: true, trialInflight: undefined,
  });
  assert.equal(r3.ok, true, JSON.stringify(r3));
  const p3 = await previewDraft(s.call, { continuationId, draftId: draft.draftId });
  assert.equal(p3.ok, true, JSON.stringify(p3));

  let work = await readWorkFile(s.root, continuationId);
  for (const [label, reviewId] of [['缺省', r1.reviewId], ['精确空串', r2.reviewId], ['undefined 键', r3.reviewId]]) {
    const stored = reviewResultOf(work, reviewId);
    assert.equal(Object.hasOwn(stored, 'trialInflight'), false, `${label}: 未标注审核不得保存 trialInflight 键`);
  }
  assert.equal(work.reviews.length, 3);
  const versionIds = [];
  for (const [label, previewId] of [['缺省', p1.previewId], ['精确空串', p2.previewId], ['undefined 键', p3.previewId]]) {
    const record = previewResultOf(work, previewId);
    assert.equal(Object.hasOwn(record, 'trialInflight'), false, `${label}: 卡不得存标注`);
    assert.equal(Object.hasOwn(record, 'trialInflightSha256'), true, `${label}: 新卡必须有校验值（无标注也算）`);
    assert.equal(typeof record.trialInflightSha256, 'string', `${label}: 新卡必须有校验值（无标注也算）`);
    assert.match(record.trialInflightSha256, /^sha256:[0-9a-f]{64}$/u, `${label}: 校验值格式必须为 sha256:<64 小写 hex>`);
    assert.ok(record.trialSource, `${label}: 必须带 trialSource`);
    const versionId = record.trialSource.versionId;
    versionIds.push(versionId);
    assert.equal(record.trialSource.versionId.startsWith('stage-trial-v1:'), true);
    assert.equal(record.trialSource.versionId.includes(MARK_MAIN), false, 'versionId 不得包含标注引文');
    assert.equal(record.trialInflightSha256, inflightChecksum(versionId, undefined),
      `${label}: 校验值必须按 ['trial-inflight-v1', versionId, null] 独立计算`);
    for (const key of ['trialInflight', 'trialInflightSha256']) {
      assert.equal(Object.hasOwn(record.trialSource, key), false, `${label}: trialSource 不得混入 ${key}`);
    }
  }
  assert.equal(new Set(versionIds).size, 3, '同稿重审是新版本，versionId 不得相同');
  for (const [label, result] of [['缺省', p1], ['精确空串', p2], ['undefined 键', p3]]) {
    assertNoInflightMeta(result, `试读回执 ${label}`);
    assert.equal(Object.hasOwn(result, 'trialSource'), false, `${label}: PreviewResult 不带 trialSource`);
    assert.equal(renderOf(s.render, 'writing_preview', result).includes('主笔在途原文'), false, `${label}: 预览渲染不得出现主笔标注`);
  }

  // 三版各装同一份合成说听，供绑定开场使用（说听记录按 versionId 分版）。
  const wp4 = workPath(s.root, continuationId);
  for (const previewId of [p1.previewId, p2.previewId, p3.previewId]) {
    await installSpeech(wp4, entriesA(), { recordPreviewId: previewId });
  }
  // 旧卡：把 P1 的校验值删掉（模拟 042d 旧卡）；旧审核无标注 + 旧卡无校验 → 未知有效，且不得回填。
  await mutateWorkFile(s.root, continuationId, w => {
    delete previewOf(w, p1.previewId).trialInflightSha256;
  });
  const p1VersionId = versionIds[0];
  const binding1 = await bindSelected(s.call, s.host, { callId: 'inflight-old-card', select: option => option.label.includes('卡尾' + p1.previewId.slice(-6)) });
  const binding3 = await bindSelected(s.call, s.host, { callId: 'inflight-new-card', select: option => option.label.includes('卡尾' + p3.previewId.slice(-6)) });
  assert.equal(binding1.source.previewId, p1.previewId);
  assert.equal(binding3.source.previewId, p3.previewId);
  assert.equal(binding1.source.versionId, p1VersionId);
  const before = await snapshot(s.root);
  const asksBefore = s.host.asks.length;
  const openedOld = await openBinding(s.call, binding1);
  const renderOld = renderOf(s.render, 'writing_actor_stage', openedOld);
  assertUnknownOpen(openedOld, renderOld, { label: '旧审核+旧卡' });
  const openedNew = await openBinding(s.call, binding3);
  const renderNew = renderOf(s.render, 'writing_actor_stage', openedNew);
  assertUnknownOpen(openedNew, renderNew, { label: '无标注新卡' });
  assert.equal(s.runtime.calls.length, 0, '开场不得调用演员');
  assert.equal(s.host.asks.length, asksBefore, '开场不得追加读者问题');
  await assertUnchanged(s.root, before, '旧卡/新卡开场');
  work = await readWorkFile(s.root, continuationId);
  assert.equal(Object.hasOwn(previewResultOf(work, p1.previewId), 'trialInflightSha256'), false, '旧卡不得被回填校验值');
  assert.equal(Object.hasOwn(reviewResultOf(work, r1.reviewId), 'trialInflight'), false, '旧审核不得被回填标注');
  for (const binding of [binding1, binding3]) {
    const bindingJson = JSON.stringify(await readBindingFile(s.root, binding));
    assert.equal(bindingJson.includes('trialInflight'), false, '绑定文件不得新增标注/校验字段');
  }
});

/* ------------------------------------------------------------------ */
/* 4. 换行、代理对、160 边界、不 trim、不修标点                           */
/* ------------------------------------------------------------------ */

test('[引文] CRLF/CR 规范化、代理对 UTF-16 偏移、160 单元边界与过长拒绝；不 trim 不修标点；保存 LF 引文并可用', async t => {
  const s = await setupStage(t);
  const continuationId = await begin(s.call);
  const draft = await freezeDraft(s.call, { continuationId, text: BODY_EDGE });
  const rawPath = workPath(s.root, continuationId);

  const crlfInput = '第一行。\r\n第二行。';
  const crInput = '第二行。\r第三行。';
  const surrogateInput = '😀后';
  const cases = [
    ['CRLF 规范化', crlfInput],
    ['单独 CR 规范化', crInput],
    ['代理对偏移', surrogateInput],
    ['80 个代理对 = 160 单元', EMOJI_QUOTE],
  ];
  const reviewIds = [];
  for (const [label, input] of cases) {
    const result = await reviewDraft(s.call, { continuationId, draftId: draft.draftId, trialInflight: input });
    assert.equal(result.ok, true, `${label}: ${JSON.stringify(result)}`);
    reviewIds.push(result.reviewId);
    const work = await readWorkFile(s.root, continuationId);
    const stored = reviewResultOf(work, result.reviewId).trialInflight;
    const expected = markFrom(BODY_EDGE, input);
    assert.deepEqual(stored, expected, `${label}: 保存的 quote 必须为 LF 规范化原文，offset 为规范化正文 0 起 JS UTF-16 偏移`);
    assert.equal(expected.quote.includes('\r'), false, `${label}: 保存的 quote 不得含 CR`);
    assert.equal(expected.offset, normalizeTrialText(BODY_EDGE).indexOf(expected.quote));
    assert.equal(stored.offset, expected.offset);
  }
  const workAfterSuccess = await readWorkFile(s.root, continuationId);
  assert.equal(workAfterSuccess.reviews.length, cases.length, '成功标注各落一条审核');
  // 代理对偏移必须是 UTF-16 单元：'😀后' 前面含代理对，不能按码点计。
  const surrogateMark = reviewResultOf(workAfterSuccess, reviewIds[2]).trialInflight;
  assert.equal(surrogateMark.quote, '😀后');
  const beforeSurrogate = normalizeTrialText(BODY_EDGE).slice(0, surrogateMark.offset);
  assert.equal(beforeSurrogate.endsWith('😀'), true, 'offset 应正好指向由“😀后”组成的唯一位置');
  assert.equal(normalizeTrialText(BODY_EDGE).slice(surrogateMark.offset, surrogateMark.offset + '😀后'.length), '😀后');

  // 161 个 BMP 单元 / 81 个代理对（162 单元）在工具层抛 ToolArgsError。
  const rawBefore = await readTextAt(rawPath);
  await expectToolArgsErrorSafe(
    reviewDraft(s.call, { continuationId, draftId: draft.draftId, trialInflight: LONG_QUOTE + '长' }),
    { label: '161 单元', root: s.root, markers: [LONG_QUOTE.slice(0, 12)] },
  );
  await expectToolArgsErrorSafe(
    reviewDraft(s.call, { continuationId, draftId: draft.draftId, trialInflight: '😀'.repeat(81) }),
    { label: '81 个代理对', root: s.root, markers: ['😀'] },
  );
  assert.equal(await readTextAt(rawPath), rawBefore, '过长拒绝不得写审核');

  // 不 trim / 不修标点：工具返回 not_found，消息不回显引文，不写审核。
  for (const [label, input] of [['不 trim', ` ${'第一行。'} `], ['改标点', '第一行！']]) {
    const result = await reviewDraft(s.call, { continuationId, draftId: draft.draftId, trialInflight: input });
    const render = renderOf(s.render, 'writing_review', result);
    assertSafeFailure(result, render, {
      label, codes: ['trial_inflight_not_found'], markers: [input, '第一行'], root: s.root,
    });
    assert.equal(result.message.includes(input), false, `${label}: 消息不得回显引文`);
    assert.equal(await readTextAt(rawPath), rawBefore, `${label}: 不得写审核`);
  }

  // 最新成功审核（80 代理对 = 160 单元）用于出卡/绑定/开场：校验值、渲染和偏移都按契约。
  const latestReviewId = reviewIds[reviewIds.length - 1];
  const mark = { quote: EMOJI_QUOTE, offset: markFrom(BODY_EDGE, EMOJI_QUOTE).offset };
  const preview = await previewDraft(s.call, { continuationId, draftId: draft.draftId });
  assert.equal(preview.ok, true, JSON.stringify(preview));
  let work = await readWorkFile(s.root, continuationId);
  const record = previewResultOf(work, preview.previewId);
  assert.equal(record.reviewId, latestReviewId, '新卡按最新同稿通过审核生成');
  assert.equal(record.trialInflightSha256, inflightChecksum(record.trialSource.versionId, mark));
  await installSpeech(rawPath, entriesA(), { recordPreviewId: preview.previewId });
  const binding = await bindSelected(s.call, s.host, { callId: 'inflight-edge-bind' });
  const opened = await openBinding(s.call, binding);
  const render = renderOf(s.render, 'writing_actor_stage', opened);
  assertMarkedOpen(opened, render, mark, { label: '160 单元代理对标注' });
  assert.equal(s.runtime.calls.length, 0);
  assert.equal(s.host.asks.length, 1, '只有绑定询问了读者一次');
});

/* ------------------------------------------------------------------ */
/* 5. 同稿两审、R2 不继承、同演员同现场 prompt 逐字相同                   */
/* ------------------------------------------------------------------ */

test('[同稿两审] R1 无标注、R2 有标注：不同版本各自校验；同演员同现场两组 actorPrompt(packet) 逐字相同；开场 0 调用', async t => {
  const s = await setupStage(t, {
    responses: {
      [P01]: { outcome: 'speak', text: '候选·甲一' },
      [P02]: { outcome: 'speak', text: '候选·乙一' },
    },
  });
  const continuationId = await begin(s.call);
  const draft = await freezeDraft(s.call, { continuationId, text: BODY_MAIN });
  const r1 = await reviewDraft(s.call, { continuationId, draftId: draft.draftId });
  assert.equal(r1.ok, true, JSON.stringify(r1));
  const p1 = await previewDraft(s.call, { continuationId, draftId: draft.draftId });
  assert.equal(p1.ok, true, JSON.stringify(p1));
  const workAfterP1 = await readWorkFile(s.root, continuationId);
  const r1Frozen = JSON.stringify(reviewOf(workAfterP1, r1.reviewId));
  const p1Frozen = JSON.stringify(previewOf(workAfterP1, p1.previewId));

  const r2 = await reviewDraft(s.call, { continuationId, draftId: draft.draftId, trialInflight: MARK_MAIN });
  assert.equal(r2.ok, true, JSON.stringify(r2));
  const p2 = await previewDraft(s.call, { continuationId, draftId: draft.draftId });
  assert.equal(p2.ok, true, JSON.stringify(p2));
  const work = await readWorkFile(s.root, continuationId);
  const mark = markFrom(BODY_MAIN, MARK_MAIN);
  const r1Record = reviewOf(work, r1.reviewId);
  const r2Record = reviewOf(work, r2.reviewId);
  const p1Record = previewOf(work, p1.previewId);
  const p2Record = previewOf(work, p2.previewId);
  assert.equal(JSON.stringify(r1Record), r1Frozen, '旧审核不得被修改');
  assert.equal(JSON.stringify(p1Record), p1Frozen, '旧卡不得被回填');
  assert.equal(r1Record.draftId, draft.draftId);
  assert.equal(r2Record.draftId, draft.draftId, '同稿两审针对同一冻结稿');
  assert.equal(Object.hasOwn(r1Record, 'trialInflight'), false, 'R1 未提供不得被回填标注');
  assert.deepEqual(r2Record.trialInflight, mark);
  assert.equal(r2Record.summary, '同版审核说明。');
  assert.deepEqual(r2Record.findings, []);
  const v1 = p1Record.trialSource.versionId;
  const v2 = p2Record.trialSource.versionId;
  assert.notEqual(v1, v2, 'R2 同稿重审必须是另一版');
  assert.equal(p1Record.trialInflightSha256, inflightChecksum(v1, undefined), 'R1 无标注按 null 计算');
  assert.equal(p2Record.trialInflightSha256, inflightChecksum(v2, mark), 'R2 有标注按 [offset,quote] 计算');
  assert.equal(p2Record.trialInflightSha256 === inflightChecksum(v2, undefined), false, 'R2 不得继承 R1 的无标注校验值');

  const wp = workPath(s.root, continuationId);
  await installSpeech(wp, entriesA(), { recordPreviewId: p1.previewId });
  await installSpeech(wp, entriesA(), { recordPreviewId: p2.previewId });

  const binding1 = await bindSelected(s.call, s.host, { callId: 'inflight-twin-1', select: option => option.label.includes('卡尾' + p1.previewId.slice(-6)) });
  const binding2 = await bindSelected(s.call, s.host, { callId: 'inflight-twin-2', select: option => option.label.includes('卡尾' + p2.previewId.slice(-6)) });
  assert.equal(binding1.source.versionId, v1);
  assert.equal(binding2.source.versionId, v2);
  assert.equal(binding1.source.previewId, p1.previewId);
  assert.equal(binding2.source.previewId, p2.previewId);

  const before = await snapshot(s.root);
  const asksBefore = s.host.asks.length;
  const opened1 = await openBinding(s.call, binding1, roomScene([P01, P02]));
  const render1 = renderOf(s.render, 'writing_actor_stage', opened1);
  assertUnknownOpen(opened1, render1, { label: 'R1 无标注' });
  const opened2 = await openBinding(s.call, binding2, roomScene([P01, P02]));
  const render2 = renderOf(s.render, 'writing_actor_stage', opened2);
  assertMarkedOpen(opened2, render2, mark, { label: 'R2 有标注' });
  assert.equal(s.runtime.calls.length, 0, '两次 open 均不得调用演员');
  assert.equal(s.host.asks.length, asksBefore, 'open 不得向读者追加问题');
  assert.equal(JSON.stringify(opened1).includes('trialInflightSha256'), false);
  assert.equal(JSON.stringify(opened2).includes(p2Record.trialInflightSha256), false, '主笔返回不得带校验值');
  assert.equal(JSON.stringify(opened2.scene.trialBinding).includes('trialInflight'), false, 'trialBinding 不得带标注');

  const d1 = await dispatchScene(s.call, opened1.scene.sceneId);
  assert.equal(d1.ok, true, JSON.stringify(d1));
  assert.equal(s.runtime.calls.length, 2);
  const d2 = await dispatchScene(s.call, opened2.scene.sceneId);
  assert.equal(d2.ok, true, JSON.stringify(d2));
  assert.equal(s.runtime.calls.length, 4);
  assert.equal(Object.hasOwn(d1, 'trialInflight'), false, '无标注 dispatch 不得带标注');
  assert.equal(Object.hasOwn(d2, 'trialInflight'), false, '有标注 dispatch 也不得带标注');
  for (const [label, dispatched] of [['R1', d1], ['R2', d2]]) {
    const render = renderOf(s.render, 'writing_actor_stage', dispatched);
    assertNoMarkers(dispatched, [MARK_MAIN, MARK_ALT, '甲把木牌', '灯芯'], `${label} dispatch 返回值`);
    assertNoMarkers(render, [MARK_MAIN, MARK_ALT, '甲把木牌', '灯芯'], `${label} dispatch 渲染`);
    assert.equal(render.includes('主笔在途原文'), false, `${label} dispatch 渲染不得出现主笔标注`);
    assert.equal(render.includes('候选·甲一'), true);
    assert.equal(render.includes('候选·乙一'), true);
    assertNoPause(render, `${label} dispatch 渲染`);
    assertNoUndefined(render, `${label} dispatch 渲染`);
  }

  // 同演员、同现场：R1（无标注）与 R2（有标注）的最终 actorPrompt(packet) 逐字相同。
  const details = callsDetails(s.runtime, actorPrompt);
  assert.equal(details.length, 4);
  assert.equal(details.every(item => item.isActorPrompt), true, '最终请求必须正好是 actorPrompt(packet)');
  const group1 = details.slice(0, 2);
  const group2 = details.slice(2, 4);
  for (const actor of [P01, P02]) {
    const a = group1.find(item => item.actor === actor);
    const b = group2.find(item => item.actor === actor);
    assert.ok(a && b, `两组都应有 ${actor} 的请求`);
    assert.equal(a.prompt, b.prompt, `${actor}: 有无标注两组 actorPrompt(packet) 必须逐字相同`);
    assert.deepEqual(a.packet, b.packet, `${actor}: 两组材料包必须完全相同`);
    assert.deepEqual(Object.keys(a.packet).sort(),
      ['actor', 'memories', 'perceived', 'priorScene', 'relationships', 'situation', 'version']);
    assert.equal(a.prompt.includes(MARK_MAIN), false, `${actor}: 演员 prompt 不得含在途原文`);
    assert.equal(JSON.stringify(a.packet).includes('trialInflight'), false);
  }
  assert.equal(s.host.asks.length, asksBefore, 'open/dispatch 全程不得追加读者问题');
  await assertUnchanged(s.root, before, '同稿两审 open/dispatch');
});

test('[R2] 同稿重审改为无标注：不继承旧标注、生成不同版；旧卡仍按原审核开、旧审核不改', async t => {
  const s = await setupStage(t);
  const continuationId = await begin(s.call);
  const draft = await freezeDraft(s.call, { continuationId, text: BODY_MAIN });
  const r1 = await reviewDraft(s.call, { continuationId, draftId: draft.draftId, trialInflight: MARK_MAIN });
  assert.equal(r1.ok, true, JSON.stringify(r1));
  const p1 = await previewDraft(s.call, { continuationId, draftId: draft.draftId });
  const workAfterP1 = await readWorkFile(s.root, continuationId);
  const r1Frozen = JSON.stringify(reviewOf(workAfterP1, r1.reviewId));
  const p1Frozen = JSON.stringify(previewOf(workAfterP1, p1.previewId));
  const v1 = previewOf(workAfterP1, p1.previewId).trialSource.versionId;

  const r2 = await reviewDraft(s.call, { continuationId, draftId: draft.draftId });
  const p2 = await previewDraft(s.call, { continuationId, draftId: draft.draftId });
  const work = await readWorkFile(s.root, continuationId);
  const r2Record = reviewOf(work, r2.reviewId);
  const p1Record = previewOf(work, p1.previewId);
  const p2Record = previewOf(work, p2.previewId);
  assert.equal(JSON.stringify(reviewOf(work, r1.reviewId)), r1Frozen, '旧审核不得被修改');
  assert.equal(JSON.stringify(p1Record), p1Frozen, '旧卡不回填/不改写');
  assert.equal(Object.hasOwn(r2Record, 'trialInflight'), false, 'R2 未提供不得继承 R1 标注');
  const v2 = p2Record.trialSource.versionId;
  assert.notEqual(v1, v2, '同稿重审是另一版');
  assert.equal(p2Record.trialInflightSha256, inflightChecksum(v2, undefined), 'R2 无标注必须按 null 独立计算，不得继承旧标注');
  assert.equal(Object.hasOwn(p2Record, 'trialInflight'), false);
  assert.equal(p1Record.trialInflightSha256, inflightChecksum(v1, markFrom(BODY_MAIN, MARK_MAIN)));

  const wp = workPath(s.root, continuationId);
  await installSpeech(wp, entriesA(), { recordPreviewId: p1.previewId });
  await installSpeech(wp, entriesA(), { recordPreviewId: p2.previewId });
  // 夹具装说听会合法追加 stageSpeech；此后旧卡应保持不变的是标注/校验与既有字段。
  const p1WithSpeech = JSON.stringify(previewOf(await readWorkFile(s.root, continuationId), p1.previewId));
  const binding1 = await bindSelected(s.call, s.host, { callId: 'inflight-r2-old', select: option => option.label.includes('卡尾' + p1.previewId.slice(-6)) });
  const binding2 = await bindSelected(s.call, s.host, { callId: 'inflight-r2-new', select: option => option.label.includes('卡尾' + p2.previewId.slice(-6)) });
  const before = await snapshot(s.root);
  const opened1 = await openBinding(s.call, binding1);
  assertMarkedOpen(opened1, renderOf(s.render, 'writing_actor_stage', opened1), markFrom(BODY_MAIN, MARK_MAIN), { label: '旧卡按原审核' });
  const opened2 = await openBinding(s.call, binding2);
  assertUnknownOpen(opened2, renderOf(s.render, 'writing_actor_stage', opened2), { label: 'R2 无标注' });
  assert.equal(s.runtime.calls.length, 0);
  await assertUnchanged(s.root, before, 'R2 两版开场');
  const after = await readWorkFile(s.root, continuationId);
  assert.equal(JSON.stringify(reviewOf(after, r1.reviewId)), r1Frozen, '开场后旧审核仍不改');
  assert.equal(JSON.stringify(previewOf(after, p1.previewId)), p1WithSpeech, '开场后旧卡仍不回填/不改写');
});

/* ------------------------------------------------------------------ */
/* 6. 阻断后再通过、无说听仍拒绝                                         */
/* ------------------------------------------------------------------ */

test('[阻断] 阻断审核带有效标注也保存但不可用；阻断后再通过不继承；通过带标注可用；同稿最新阻断保护仍生效', async t => {
  const s = await setupStage(t);
  const continuationId = await begin(s.call);
  const draft = await freezeDraft(s.call, { continuationId, text: BODY_MAIN });
  const wp = workPath(s.root, continuationId);
  const mark = markFrom(BODY_MAIN, MARK_MAIN);

  // R1 阻断 + 有效标注：正常追加保存，但不可用于出卡/绑定；不显示引文。
  const r1 = await s.call('writing_review', {
    continuationId, draftId: draft.draftId, verdict: 'blocked', summary: '这一版有阻断问题。',
    findings: [{ severity: 'blocking', quote: MARK_ALT, note: '需要重写灯芯这一段。' }],
    trialInflight: MARK_MAIN,
  });
  assert.equal(r1.ok, true, JSON.stringify(r1));
  assertNoInflightMeta(r1, '阻断审核回执');
  const afterR1 = await readWorkFile(s.root, continuationId);
  assert.deepEqual(reviewOf(afterR1, r1.reviewId).trialInflight, mark, '阻断审核若带有效标注也按正常追加保存');
  assert.equal(reviewOf(afterR1, r1.reviewId).verdict, 'blocked');
  const r1Frozen = JSON.stringify(reviewOf(afterR1, r1.reviewId));
  const beforePreview = await snapshot(s.root);
  const blockedPreview = await previewDraft(s.call, { continuationId, draftId: draft.draftId });
  assertSafeFailure(blockedPreview, renderOf(s.render, 'writing_preview', blockedPreview), {
    label: '阻断稿试读', codes: ['review_blocked'], markers: DRAFT_MARKERS, root: s.root,
  });
  await assertUnchanged(s.root, beforePreview, '阻断稿试读失败');
  assert.equal((await readWorkFile(s.root, continuationId)).previews.length, 0, '阻断审核不是可用版本，不生成半张卡');

  // R2 通过但未提供：不继承 R1 的标注；新卡校验按 null。
  const r2 = await reviewDraft(s.call, { continuationId, draftId: draft.draftId });
  assert.equal(r2.ok, true, JSON.stringify(r2));
  const p2 = await previewDraft(s.call, { continuationId, draftId: draft.draftId });
  assert.equal(p2.ok, true, JSON.stringify(p2));
  const afterR2 = await readWorkFile(s.root, continuationId);
  assert.equal(JSON.stringify(reviewOf(afterR2, r1.reviewId)), r1Frozen, '旧阻断审核不得被改');
  assert.equal(Object.hasOwn(reviewOf(afterR2, r2.reviewId), 'trialInflight'), false, 'R2 未提供不得继承');
  const p2Record = previewOf(afterR2, p2.previewId);
  assert.equal(p2Record.trialInflightSha256, inflightChecksum(p2Record.trialSource.versionId, undefined));
  assert.equal(p2Record.trialInflightSha256 === inflightChecksum(p2Record.trialSource.versionId, mark), false);

  // R3 通过且提供有效标注：新版本可用，校验值按新标注；旧审核不变。
  const r3 = await reviewDraft(s.call, { continuationId, draftId: draft.draftId, trialInflight: MARK_MAIN });
  assert.equal(r3.ok, true, JSON.stringify(r3));
  const p3 = await previewDraft(s.call, { continuationId, draftId: draft.draftId });
  assert.equal(p3.ok, true, JSON.stringify(p3));
  const afterR3 = await readWorkFile(s.root, continuationId);
  assert.equal(JSON.stringify(reviewOf(afterR3, r1.reviewId)), r1Frozen, '阻断审核仍不改');
  const r3Record = reviewOf(afterR3, r3.reviewId);
  const p3Record = previewOf(afterR3, p3.previewId);
  assert.deepEqual(r3Record.trialInflight, mark);
  assert.equal(p3Record.trialInflightSha256, inflightChecksum(p3Record.trialSource.versionId, mark));

  await installSpeech(wp, entriesA(), { recordPreviewId: p2.previewId });
  await installSpeech(wp, entriesA(), { recordPreviewId: p3.previewId });
  const binding2 = await bindSelected(s.call, s.host, { callId: 'inflight-blocked-r2', select: option => option.label.includes('卡尾' + p2.previewId.slice(-6)) });
  const binding3 = await bindSelected(s.call, s.host, { callId: 'inflight-blocked-r3', select: option => option.label.includes('卡尾' + p3.previewId.slice(-6)) });
  assert.equal(s.runtime.calls.length, 0);
  const opened2 = await openBinding(s.call, binding2);
  assertUnknownOpen(opened2, renderOf(s.render, 'writing_actor_stage', opened2), { label: '阻断后再通过未提供' });
  const opened3 = await openBinding(s.call, binding3);
  assertMarkedOpen(opened3, renderOf(s.render, 'writing_actor_stage', opened3), mark, { label: '阻断后再通过带标注' });

  // 同稿最新审核阻断保护保留：追加 R4 阻断（带有效标注）后，旧通过卡绑定读回/首开都拒绝。
  const rawBeforeR4 = await readTextAt(wp);
  const r4 = await s.call('writing_review', {
    continuationId, draftId: draft.draftId, verdict: 'blocked', summary: '又发现阻断。',
    findings: [{ severity: 'blocking', quote: MARK_MAIN, note: '仍要重写。' }],
    trialInflight: MARK_ALT,
  });
  assert.equal(r4.ok, true, JSON.stringify(r4));
  const afterR4 = await readTextAt(wp);
  const readsBefore = s.runtime.calls.length;
  const coldBlocked = await coldReadBind(s.fixture, binding3.trialTaskId);
  assertSafeFailure(coldBlocked, undefined, { label: '后续阻断冷读', codes: [], markers: DRAFT_MARKERS, root: s.root });
  const openBlocked = await openBinding(s.call, binding3);
  assertSafeFailure(openBlocked, renderOf(s.render, 'writing_actor_stage', openBlocked), {
    label: '后续阻断首开', codes: [], markers: DRAFT_MARKERS, root: s.root,
  });
  assert.equal(s.runtime.calls.length, readsBefore, '阻断拒绝不得调用演员');
  assert.equal(await readTextAt(wp), afterR4, '阻断拒绝不得改写工作记录');
  // 移除 R4 恢复后，绑定重新可用。
  await writeTextAt(wp, rawBeforeR4);
  const coldRestored = await coldReadBind(s.fixture, binding3.trialTaskId);
  assert.equal(coldRestored.ok, true, JSON.stringify(coldRestored));
  const opened3Again = await openBinding(s.call, binding3);
  assertMarkedOpen(opened3Again, renderOf(s.render, 'writing_actor_stage', opened3Again), mark, { label: '移除后续阻断后重开' });
});

test('[无说听] 无说听/未定/损坏仍拒绝，标注不能开场；补齐说听后可开且主笔看到标注', async t => {
  const s = await setupStage(t);
  const continuationId = await begin(s.call);
  const draft = await freezeDraft(s.call, { continuationId, text: BODY_MAIN });
  await createVersionFromDraft(s.call, { continuationId, draftId: draft.draftId, mark: MARK_MAIN });
  const work0 = await readWorkFile(s.root, continuationId);
  const previewId = work0.previews[0].previewId;
  const binding = await bindSelected(s.call, s.host, { callId: 'inflight-speech-bind' });
  const wp = workPath(s.root, continuationId);
  const asksBefore = s.host.asks.length;

  // 1) 无说听：标注不能开场。
  let before = await snapshot(s.root);
  let opened = await openBinding(s.call, binding);
  assertSafeFailure(opened, renderOf(s.render, 'writing_actor_stage', opened), {
    label: '无说听', codes: ['stage_trial_speech_missing'], markers: DRAFT_MARKERS, root: s.root,
  });
  assert.equal(s.runtime.calls.length, 0);
  assert.equal(s.host.asks.length, asksBefore);
  await assertUnchanged(s.root, before, '无说听拒绝');

  // 2) 未定：仍拒绝。
  await installSpeech(wp, [{ relation: 'undecided', utterances: [] }], { recordPreviewId: previewId });
  before = await snapshot(s.root);
  opened = await openBinding(s.call, binding);
  assertSafeFailure(opened, renderOf(s.render, 'writing_actor_stage', opened), {
    label: '未定', codes: ['stage_trial_speech_undecided'], markers: DRAFT_MARKERS, root: s.root,
  });
  assert.equal(s.runtime.calls.length, 0);
  await assertUnchanged(s.root, before, '未定拒绝');

  // 3) 补齐说听：可以开，主笔看到标注；仍零演员调用。
  await installSpeech(wp, entriesA(), { recordPreviewId: previewId });
  before = await snapshot(s.root);
  opened = await openBinding(s.call, binding);
  assertMarkedOpen(opened, renderOf(s.render, 'writing_actor_stage', opened), markFrom(BODY_MAIN, MARK_MAIN), { label: '补齐说听后' });
  assert.equal(s.runtime.calls.length, 0);
  await assertUnchanged(s.root, before, '补齐说听后 open');

  // 4) 损坏：单侧说听记录不一致 → 仍拒绝，不把损坏当没有旧话；不显示标注。
  await mutateSpeechOneSide(wp, { recordPreviewId: previewId, entries: entriesB() });
  before = await snapshot(s.root);
  opened = await openBinding(s.call, binding);
  assertSafeFailure(opened, renderOf(s.render, 'writing_actor_stage', opened), {
    label: '说听损坏', codes: ['stage_trial_speech_invalid'], markers: DRAFT_MARKERS, root: s.root,
  });
  assert.equal(s.runtime.calls.length, 0);
  assert.equal(s.host.asks.length, asksBefore);
  await assertUnchanged(s.root, before, '说听损坏拒绝');
});

/** 同一 draft 追加一条通过审核并出一张卡（供失败场景复用）。 */
async function createVersionFromDraft(call, { continuationId, draftId, mark }) {
  const review = await reviewDraft(call, { continuationId, draftId, trialInflight: mark });
  assert.equal(review.ok, true, `审核失败：${JSON.stringify(review)}`);
  const preview = await previewDraft(call, { continuationId, draftId });
  assert.equal(preview.ok, true, `试读失败：${JSON.stringify(preview)}`);
  return { reviewId: review.reviewId, previewId: preview.previewId };
}

/* ------------------------------------------------------------------ */
/* 7. R1 同版双卡共享；选中卡丢失不借另一卡；异稿同句同偏移；冷开         */
/* ------------------------------------------------------------------ */

test('[R1] 同版双卡共享 versionId 与校验值；分别绑定；选中卡丢失时同版另一卡不得顶替', async t => {
  const s = await setupStage(t);
  const continuationId = await begin(s.call);
  const draft = await freezeDraft(s.call, { continuationId, text: BODY_MAIN });
  const r1 = await reviewDraft(s.call, { continuationId, draftId: draft.draftId, trialInflight: MARK_MAIN });
  assert.equal(r1.ok, true, JSON.stringify(r1));
  const p1 = await previewDraft(s.call, { continuationId, draftId: draft.draftId });
  const p2 = await previewDraft(s.call, { continuationId, draftId: draft.draftId });
  assert.equal(p1.ok, true, JSON.stringify(p1));
  assert.equal(p2.ok, true, JSON.stringify(p2));
  const mark = markFrom(BODY_MAIN, MARK_MAIN);
  let work = await readWorkFile(s.root, continuationId);
  const c1 = previewOf(work, p1.previewId);
  const c2 = previewOf(work, p2.previewId);
  const versionId = c1.trialSource.versionId;
  assert.equal(c2.trialSource.versionId, versionId, '同版双卡必须共享 versionId');
  assert.equal(c1.trialInflightSha256, inflightChecksum(versionId, mark));
  assert.equal(c2.trialInflightSha256, inflightChecksum(versionId, mark));
  assert.equal(c1.trialInflightSha256, c2.trialInflightSha256);
  for (const card of [c1, c2]) {
    assert.equal(Object.hasOwn(card, 'trialInflight'), false);
    assert.equal(Object.hasOwn(card.trialSource, 'trialInflight'), false);
    assert.equal(Object.hasOwn(card.trialSource, 'trialInflightSha256'), false);
  }

  // 说听记录放在同版第二卡（版本共享）：绑定第一卡仍能读到同版说听。
  await installSpeech(workPath(s.root, continuationId), entriesA(), { recordPreviewId: p2.previewId });
  const binding1 = await bindSelected(s.call, s.host, { callId: 'inflight-r1-first', select: option => option.label.includes('卡尾' + p1.previewId.slice(-6)) });
  const binding2 = await bindSelected(s.call, s.host, { callId: 'inflight-r1-second', select: option => option.label.includes('卡尾' + p2.previewId.slice(-6)) });
  assert.equal(binding1.source.previewId, p1.previewId);
  assert.equal(binding2.source.previewId, p2.previewId);
  assert.equal(binding1.source.versionId, versionId);
  assert.equal(binding2.source.versionId, versionId);

  const before = await snapshot(s.root);
  const asksBefore = s.host.asks.length;
  const opened1 = await openBinding(s.call, binding1);
  assertMarkedOpen(opened1, renderOf(s.render, 'writing_actor_stage', opened1), mark, { label: '同版第一卡' });
  const opened2 = await openBinding(s.call, binding2);
  assertMarkedOpen(opened2, renderOf(s.render, 'writing_actor_stage', opened2), mark, { label: '同版第二卡' });
  assert.equal(s.runtime.calls.length, 0);
  assert.equal(s.host.asks.length, asksBefore);
  await assertUnchanged(s.root, before, 'R1 两卡开场');

  // 选中卡丢失：删掉绑定目标 P1；同版 P2 仍健康，但不得顶替 binding1。
  await mutateWorkFile(s.root, continuationId, w => {
    w.previews = w.previews.filter(item => item.previewId !== p1.previewId);
  });
  const afterLoss = await snapshot(s.root);
  const coldLost = await coldReadBind(s.fixture, binding1.trialTaskId);
  assertSafeFailure(coldLost, undefined, { label: '选中卡丢失冷读', codes: [], markers: DRAFT_MARKERS, root: s.root });
  const openLost = await openBinding(s.call, binding1);
  assertSafeFailure(openLost, renderOf(s.render, 'writing_actor_stage', openLost), {
    label: '选中卡丢失首开', codes: [], markers: DRAFT_MARKERS, root: s.root,
  });
  assert.equal(s.runtime.calls.length, 0, '选中卡丢失不得调用演员');
  assert.equal(s.host.asks.length, asksBefore, '选中卡丢失不得要求重选');
  // 绑定目标 P2 仍可正常开；P1 的绑定文件仍保留原样。
  const opened2Again = await openBinding(s.call, binding2);
  assertMarkedOpen(opened2Again, renderOf(s.render, 'writing_actor_stage', opened2Again), mark, { label: '同版另一卡显式绑定' });
  assert.equal(s.runtime.calls.length, 0);
  await assertUnchanged(s.root, afterLoss, '选中卡丢失后只读拒绝');
  work = await readWorkFile(s.root, continuationId);
  assert.equal(work.previews.some(item => item.previewId === p1.previewId), false);
  assert.equal(work.previews.some(item => item.previewId === p2.previewId), true);
});

test('[异稿] 异稿同句同偏移：各自审核/校验随版本；跨版校验值不能互用；各开各的标注', async t => {
  const s = await setupStage(t);
  const continuationId = await begin(s.call);
  const textA = '甲版开头：在途同一句抬起手。\n';
  const textB = '乙版开头：在途同一句转过脸。\n';
  const quote = '在途同一句';
  const mark = markFrom(textA, quote);
  assert.equal(mark.offset, 5);
  assert.deepEqual(markFrom(textB, quote), mark, '异稿同句必须同偏移');
  const draftA = await freezeDraft(s.call, { continuationId, text: textA });
  const rA = await reviewDraft(s.call, { continuationId, draftId: draftA.draftId, trialInflight: quote });
  assert.equal(rA.ok, true, JSON.stringify(rA));
  const pA = await previewDraft(s.call, { continuationId, draftId: draftA.draftId });
  const draftB = await freezeDraft(s.call, { continuationId, text: textB });
  const rB = await reviewDraft(s.call, { continuationId, draftId: draftB.draftId, trialInflight: quote });
  assert.equal(rB.ok, true, JSON.stringify(rB));
  const pB = await previewDraft(s.call, { continuationId, draftId: draftB.draftId });
  const wp = workPath(s.root, continuationId);
  await installSpeech(wp, entriesA(), { recordPreviewId: pA.previewId });
  await installSpeech(wp, entriesA(), { recordPreviewId: pB.previewId });

  const work = await readWorkFile(s.root, continuationId);
  const cardA = previewOf(work, pA.previewId);
  const cardB = previewOf(work, pB.previewId);
  const vA = cardA.trialSource.versionId;
  const vB = cardB.trialSource.versionId;
  assert.notEqual(vA, vB, '异稿必须是不同版本');
  assert.deepEqual(reviewOf(work, rA.reviewId).trialInflight, mark);
  assert.deepEqual(reviewOf(work, rB.reviewId).trialInflight, mark);
  assert.equal(cardA.trialInflightSha256, inflightChecksum(vA, mark));
  assert.equal(cardB.trialInflightSha256, inflightChecksum(vB, mark));
  assert.notEqual(cardA.trialInflightSha256, cardB.trialInflightSha256, '同句同偏移但版本不同，校验值必须随 versionId 不同');
  assert.equal(cardA.draftId, draftA.draftId);
  assert.equal(cardB.draftId, draftB.draftId);

  const bindingA = await bindSelected(s.call, s.host, { callId: 'inflight-diff-a', select: option => option.label.includes('甲版开头') });
  const bindingB = await bindSelected(s.call, s.host, { callId: 'inflight-diff-b', select: option => option.label.includes('乙版开头') });
  assert.equal(bindingA.source.versionId, vA);
  assert.equal(bindingB.source.versionId, vB);
  const before = await snapshot(s.root);
  const openedA = await openBinding(s.call, bindingA);
  const openedB = await openBinding(s.call, bindingB);
  assertMarkedOpen(openedA, renderOf(s.render, 'writing_actor_stage', openedA), mark, { label: '甲版同句' });
  assertMarkedOpen(openedB, renderOf(s.render, 'writing_actor_stage', openedB), mark, { label: '乙版同句' });
  assert.equal(s.runtime.calls.length, 0);

  // 把 B 的校验值（同句同偏移但另一 versionId）放进 A 的卡：必须拒绝，不能按引文/位置互认。
  await mutateWorkFile(s.root, continuationId, w => {
    previewOf(w, pA.previewId).trialInflightSha256 = cardB.trialInflightSha256;
  });
  const tampered = await snapshot(s.root);
  const coldA = await coldReadBind(s.fixture, bindingA.trialTaskId);
  assertSafeFailure(coldA, undefined, {
    label: '跨版校验值冷读', codes: ['trial_inflight_checksum_mismatch'], markers: ['在途同一句', '甲版开头', '乙版开头'], root: s.root,
  });
  const openA = await openBinding(s.call, bindingA);
  assertSafeFailure(openA, renderOf(s.render, 'writing_actor_stage', openA), {
    label: '跨版校验值首开', codes: [], markers: ['在途同一句', '甲版开头', '乙版开头'], root: s.root,
  });
  const openedB2 = await openBinding(s.call, bindingB);
  assertMarkedOpen(openedB2, renderOf(s.render, 'writing_actor_stage', openedB2), mark, { label: '乙版不受甲版篡改影响' });
  assert.equal(s.runtime.calls.length, 0);
  await assertUnchanged(s.root, tampered, '跨版篡改后只读拒绝');
});

test('[冷开] 新 Node 进程分别冷开同版双卡与未标注版：各自标注/未知行正确、零演员调用、不共享内存', async t => {
  const s = await setupStage(t);
  const continuationId = await begin(s.call);
  const draft = await freezeDraft(s.call, { continuationId, text: BODY_MAIN });
  const mark = markFrom(BODY_MAIN, MARK_MAIN);
  const r1 = await reviewDraft(s.call, { continuationId, draftId: draft.draftId, trialInflight: MARK_MAIN });
  assert.equal(r1.ok, true, JSON.stringify(r1));
  const p1 = await previewDraft(s.call, { continuationId, draftId: draft.draftId });
  const p2 = await previewDraft(s.call, { continuationId, draftId: draft.draftId });
  const r2 = await reviewDraft(s.call, { continuationId, draftId: draft.draftId });
  assert.equal(r2.ok, true, JSON.stringify(r2));
  const p3 = await previewDraft(s.call, { continuationId, draftId: draft.draftId });
  const wp = workPath(s.root, continuationId);
  await installSpeech(wp, entriesA(), { recordPreviewId: p1.previewId });
  await installSpeech(wp, entriesA(), { recordPreviewId: p3.previewId });
  const work = await readWorkFile(s.root, continuationId);
  const v1 = previewOf(work, p1.previewId).trialSource.versionId;
  const v3 = previewOf(work, p3.previewId).trialSource.versionId;
  assert.equal(previewOf(work, p2.previewId).trialSource.versionId, v1);
  assert.notEqual(v1, v3);

  const binding1 = await bindSelected(s.call, s.host, { callId: 'inflight-cold-1', select: option => option.label.includes('卡尾' + p1.previewId.slice(-6)) });
  const binding2 = await bindSelected(s.call, s.host, { callId: 'inflight-cold-2', select: option => option.label.includes('卡尾' + p2.previewId.slice(-6)) });
  const binding3 = await bindSelected(s.call, s.host, { callId: 'inflight-cold-3', select: option => option.label.includes('卡尾' + p3.previewId.slice(-6)) });
  const before = await snapshot(s.root);
  const scene = roomScene([P01, P02]);
  const coldOpen = binding => {
    const child = spawnSync(process.execPath, [COLD_HELPER, s.root, binding.trialTaskId, JSON.stringify(scene)], {
      cwd: process.cwd(), encoding: 'utf8', timeout: 20000, windowsHide: true,
    });
    assert.equal(child.status, 0, `冷开子进程失败：${child.stdout}\n${child.stderr}`);
    return JSON.parse(child.stdout);
  };
  const child1 = coldOpen(binding1);
  const child2 = coldOpen(binding2);
  const child3 = coldOpen(binding3);

  for (const [label, child, versionId] of [['同版第一卡', child1, v1], ['同版第二卡', child2, v1]]) {
    assert.equal(child.ok, true, `${label}: ${JSON.stringify(child)}`);
    assert.equal(child.action, 'open');
    assert.equal(child.hasTrialInflight, true);
    assert.deepEqual(child.trialInflight, mark, `${label}: 冷进程应读到同一标注`);
    assert.equal(child.versionId, versionId, `${label}: 应打开本卡所属版本`);
    assert.equal(child.actorCalls, 0, `${label}: 冷开不得调用演员`);
    assert.equal(child.render.includes(markLine(mark)), true, `${label}: 冷进程 render 应显示有标注行`);
    assert.equal(child.render.includes(UNKNOWN_MARK_LINE), false);
    assert.equal(child.render.includes('trialInflightSha256'), false);
  }
  assert.equal(child3.ok, true, JSON.stringify(child3));
  assert.equal(child3.hasTrialInflight, false, '未标注版冷开应省略顶层标注');
  assert.equal(child3.versionId, v3);
  assert.equal(child3.actorCalls, 0);
  assert.equal(child3.render.includes(UNKNOWN_MARK_LINE), true);
  assert.equal(child3.render.includes('主笔在途原文（非世界确证，不投演员）'), false);
  await assertUnchanged(s.root, before, '独立进程冷开');
});

/* ------------------------------------------------------------------ */
/* 8. 选中卡损坏：选源固定码、冷读/首开安全拒绝；首开前单侧变化           */
/* ------------------------------------------------------------------ */

test('[选中卡损坏] 错校验/错类型/额外字段/错位/伪造偏移/重复引文/一致校验不代替定位/原标注丢失/缺校验：选源固定码、冷读与首开拒绝', async t => {
  const s = await setupStage(t);
  const continuationId = await begin(s.call);
  const draft = await freezeDraft(s.call, { continuationId, text: BODY_MAIN });
  const r1 = await reviewDraft(s.call, { continuationId, draftId: draft.draftId, trialInflight: MARK_MAIN });
  assert.equal(r1.ok, true, JSON.stringify(r1));
  const p1 = await previewDraft(s.call, { continuationId, draftId: draft.draftId });
  const wp = workPath(s.root, continuationId);
  await installSpeech(wp, entriesA(), { recordPreviewId: p1.previewId });
  const binding = await bindSelected(s.call, s.host, { callId: 'inflight-corrupt-bind' });
  const rawHealthy = await readTextAt(wp);
  const healthyWork = JSON.parse(rawHealthy);
  const reviewId = r1.reviewId;
  const previewId = p1.previewId;
  const versionId = previewOf(healthyWork, previewId).trialSource.versionId;
  const offset = markFrom(BODY_MAIN, MARK_MAIN).offset;
  const ctx = { reviewId, previewId, versionId, offset };
  const TOO_LONG_STORED = '长'.repeat(161);
  const pair = (quote, at) => ({ quote, offset: at });
  const cases = [
    {
      label: '错校验（合法格式但值不对）', codes: ['trial_inflight_checksum_mismatch'],
      mutate(w) { previewOf(w, previewId).trialInflightSha256 = `sha256:${'0'.repeat(64)}`; },
    },
    {
      label: '校验格式非法', codes: ['trial_inflight_invalid'],
      mutate(w) { previewOf(w, previewId).trialInflightSha256 = 'sha256:abc'; },
    },
    {
      label: '校验类型错误', codes: ['trial_inflight_invalid'],
      mutate(w) { previewOf(w, previewId).trialInflightSha256 = 123; },
    },
    {
      label: '审核有标注而卡缺校验', codes: ['trial_inflight_checksum_missing'],
      mutate(w) { delete previewOf(w, previewId).trialInflightSha256; },
    },
    {
      label: '原标注丢失但卡仍锚定有标注', codes: ['trial_inflight_checksum_mismatch'],
      mutate(w) { delete reviewOf(w, reviewId).trialInflight; },
    },
    {
      label: '原标注被换成另一句（卡校验未改）', codes: ['trial_inflight_checksum_mismatch'],
      mutate(w) { reviewOf(w, reviewId).trialInflight = markFrom(BODY_MAIN, MARK_ALT); },
    },
    {
      label: '标注额外字段（校验值按 quote/offset 一致）', codes: ['trial_inflight_invalid'],
      mutate(w) {
        reviewOf(w, reviewId).trialInflight = { quote: MARK_MAIN, offset, note: '备注不该被接受' };
        previewOf(w, previewId).trialInflightSha256 = inflightChecksum(versionId, pair(MARK_MAIN, offset));
      },
    },
    {
      label: '标注为数组', codes: ['trial_inflight_invalid'],
      mutate(w) { reviewOf(w, reviewId).trialInflight = [MARK_MAIN, offset]; },
    },
    {
      label: '标注为 null', codes: ['trial_inflight_invalid'],
      mutate(w) { reviewOf(w, reviewId).trialInflight = null; },
    },
    {
      label: '标注缺少 offset', codes: ['trial_inflight_invalid'],
      mutate(w) {
        reviewOf(w, reviewId).trialInflight = { quote: MARK_MAIN };
        previewOf(w, previewId).trialInflightSha256 = inflightChecksum(versionId, { quote: MARK_MAIN, offset: undefined });
      },
    },
    {
      label: '标注 offset 类型错误（字符串，校验值一致）', codes: ['trial_inflight_invalid'],
      mutate(w) {
        const mark = { quote: MARK_MAIN, offset: String(offset) };
        reviewOf(w, reviewId).trialInflight = mark;
        previewOf(w, previewId).trialInflightSha256 = inflightChecksum(versionId, mark);
      },
    },
    {
      label: '伪造偏移（校验值与伪造偏移一致）', codes: ['trial_inflight_invalid'],
      mutate(w) {
        const mark = pair(MARK_MAIN, offset + 1);
        reviewOf(w, reviewId).trialInflight = mark;
        previewOf(w, previewId).trialInflightSha256 = inflightChecksum(versionId, mark);
      },
    },
    {
      label: '重复引文（校验值一致）', codes: ['trial_inflight_ambiguous'], markers: [MARK_REPEAT],
      mutate(w) {
        const mark = markFrom(BODY_MAIN, MARK_REPEAT);
        reviewOf(w, reviewId).trialInflight = mark;
        previewOf(w, previewId).trialInflightSha256 = inflightChecksum(versionId, mark);
      },
    },
    {
      label: '重叠引文（校验值一致）', codes: ['trial_inflight_ambiguous'], markers: [MARK_OVERLAP],
      mutate(w) {
        const mark = markFrom(BODY_MAIN, MARK_OVERLAP);
        reviewOf(w, reviewId).trialInflight = mark;
        previewOf(w, previewId).trialInflightSha256 = inflightChecksum(versionId, mark);
      },
    },
    {
      label: '引文不在原文（校验值一致）', codes: ['trial_inflight_not_found'], markers: [MARK_MISSING],
      mutate(w) {
        const mark = pair(MARK_MISSING, 0);
        reviewOf(w, reviewId).trialInflight = mark;
        previewOf(w, previewId).trialInflightSha256 = inflightChecksum(versionId, mark);
      },
    },
    {
      label: '空白引文（校验值一致）', codes: ['trial_inflight_invalid'],
      mutate(w) {
        const mark = pair('   ', 0);
        reviewOf(w, reviewId).trialInflight = mark;
        previewOf(w, previewId).trialInflightSha256 = inflightChecksum(versionId, mark);
      },
    },
    {
      label: '超长引文（校验值一致）', codes: ['trial_inflight_too_long'], markers: [TOO_LONG_STORED.slice(0, 20)],
      mutate(w) {
        const mark = pair(TOO_LONG_STORED, 0);
        reviewOf(w, reviewId).trialInflight = mark;
        previewOf(w, previewId).trialInflightSha256 = inflightChecksum(versionId, mark);
      },
    },
    {
      label: '卡上错位带标注', codes: ['trial_inflight_invalid'],
      mutate(w) { previewOf(w, previewId).trialInflight = pair(MARK_MAIN, offset); },
    },
    {
      label: '审核上错位带校验值', codes: ['trial_inflight_invalid'],
      mutate(w) { reviewOf(w, reviewId).trialInflightSha256 = previewOf(w, previewId).trialInflightSha256; },
    },
  ];
  const asksBefore = s.host.asks.length;
  for (const item of cases) {
    await writeTextAt(wp, rawHealthy);
    const markers = [...DRAFT_MARKERS, ...(item.markers ?? [])];
    const applyMutation = async () => {
      await mutateWorkFile(s.root, continuationId, w => item.mutate(w, ctx));
    };
    // 1) 选源：读者选定后、复核前损坏。共享校验直接返回固定码，不显示/不借任何材料。
    let snapAfterSelection;
    const selected = await selectSource(s.call, s.host, {
      pick: option => option.label.includes('试读开头') || option.label.includes('甲把木牌'),
      mutate: async () => {
        await applyMutation();
        snapAfterSelection = await snapshot(s.root);
      },
    });
    assertSafeFailure(selected, renderOf(s.render, 'writing_trial_source', selected), {
      label: `${item.label} 选源`, codes: item.codes, markers, root: s.root,
    });
    await assertUnchanged(s.root, snapAfterSelection, `${item.label} 选源`);

    // 2) 冷读 + 首开：绑定已存在；损坏不修写、不显示引文/材料、零演员调用。
    await writeTextAt(wp, rawHealthy);
    await applyMutation();
    const snapBeforeReads = await snapshot(s.root);
    const cold = await coldReadBind(s.fixture, binding.trialTaskId);
    assertSafeFailure(cold, undefined, { label: `${item.label} 冷读`, codes: item.codes, markers, root: s.root });
    const opened = await openBinding(s.call, binding);
    assertSafeFailure(opened, renderOf(s.render, 'writing_actor_stage', opened), {
      label: `${item.label} 首开`, codes: item.codes, markers, root: s.root,
    });
    assert.equal(s.runtime.calls.length, 0, `${item.label}: 损坏不得调用演员`);
    await assertUnchanged(s.root, snapBeforeReads, `${item.label} 冷读/首开`);
  }
  assert.equal(s.host.asks.length, asksBefore + cases.length, '每次选源各询问读者一次，首开/冷读不追加问题');
  // 恢复健康后仍可正常开：证明损坏期间没有修写数据，也不是全局失效。
  await writeTextAt(wp, rawHealthy);
  const beforeHealth = await snapshot(s.root);
  const opened = await openBinding(s.call, binding);
  assertMarkedOpen(opened, renderOf(s.render, 'writing_actor_stage', opened), markFrom(BODY_MAIN, MARK_MAIN), { label: '损坏恢复后' });
  assert.equal(s.runtime.calls.length, 0);
  await assertUnchanged(s.root, beforeHealth, '恢复后健康首开');
});

test('[绑前损坏] 损坏卡不进入候选、不询问读者、不写绑定、不显示卡内容；另一张健康卡可被显式选中', async t => {
  // 1) 只有一张损坏卡：绑定与选源都没有候选，不询问、不写绑定、不显示引文/正文。
  {
    const s = await setupStage(t);
    const continuationId = await begin(s.call);
    const draft = await freezeDraft(s.call, { continuationId, text: BODY_MAIN });
    const r1 = await reviewDraft(s.call, { continuationId, draftId: draft.draftId, trialInflight: MARK_MAIN });
    const p1 = await previewDraft(s.call, { continuationId, draftId: draft.draftId });
    const work = await readWorkFile(s.root, continuationId);
    const versionId = previewOf(work, p1.previewId).trialSource.versionId;
    const badMark = { quote: MARK_MAIN, offset: markFrom(BODY_MAIN, MARK_MAIN).offset, note: '额外字段' };
    await mutateWorkFile(s.root, continuationId, w => {
      reviewOf(w, r1.reviewId).trialInflight = badMark;
      previewOf(w, p1.previewId).trialInflightSha256 = inflightChecksum(versionId, badMark);
    });
    const before = await snapshot(s.root);
    const asksBefore = s.host.asks.length;
    const bound = await s.call('writing_trial_bind', {}, { callId: 'inflight-prebind-bad' });
    assertSafeFailure(bound, renderOf(s.render, 'writing_trial_bind', bound), {
      label: '单张损坏卡绑定', codes: ['stage_trial_bind_none'], markers: DRAFT_MARKERS, root: s.root,
    });
    const source = await s.call('writing_trial_source', {});
    assertSafeFailure(source, renderOf(s.render, 'writing_trial_source', source), {
      label: '单张损坏卡选源', codes: ['stage_trial_source_none'], markers: DRAFT_MARKERS, root: s.root,
    });
    assert.equal(s.host.asks.length, asksBefore, '无健康候选不得询问读者');
    assert.deepEqual(await bindingFiles(s.root), [], '不得写出半份绑定文件');
    await assertUnchanged(s.root, before, '损坏卡绑定/选源失败');
    assert.equal(s.runtime.calls.length, 0);
  }

  // 2) 一张健康卡 + 一张损坏卡：损坏卡不进入候选、不展示其内容；读者显式选健康卡后正常绑定。
  {
    const s = await setupStage(t);
    const continuationId = await begin(s.call);
    const textA = '甲版健康开头：健康在途句放下杯子。\n';
    const textB = '乙版损坏卡开头：损坏在途句转过脸。\n';
    const draftA = await freezeDraft(s.call, { continuationId, text: textA });
    const rA = await reviewDraft(s.call, { continuationId, draftId: draftA.draftId, trialInflight: '健康在途句' });
    assert.equal(rA.ok, true, JSON.stringify(rA));
    const pA = await previewDraft(s.call, { continuationId, draftId: draftA.draftId });
    const draftB = await freezeDraft(s.call, { continuationId, text: textB });
    const rB = await reviewDraft(s.call, { continuationId, draftId: draftB.draftId, trialInflight: '损坏在途句' });
    assert.equal(rB.ok, true, JSON.stringify(rB));
    const pB = await previewDraft(s.call, { continuationId, draftId: draftB.draftId });
    const wp = workPath(s.root, continuationId);
    const work = await readWorkFile(s.root, continuationId);
    const vB = previewOf(work, pB.previewId).trialSource.versionId;
    const badMark = { quote: '损坏在途句', offset: markFrom(textB, '损坏在途句').offset, note: '额外字段' };
    await mutateWorkFile(s.root, continuationId, w => {
      reviewOf(w, rB.reviewId).trialInflight = badMark;
      previewOf(w, pB.previewId).trialInflightSha256 = inflightChecksum(vB, badMark);
    });
    const workRawBeforeBind = await readTextAt(wp);
    const before = await snapshot(s.root);
    const asksBefore = s.host.asks.length;
    let labels = [];
    s.host.answerQueue.push(request => {
      const question = request.questions[0];
      assert.equal(question.id, 'trial-preview-bind');
      const options = question.options.filter(option => option.label !== TRIAL_PREVIEW_CANCEL_LABEL);
      labels = options.map(option => option.label);
      assert.equal(options.length, 1, `候选只应剩健康卡：${JSON.stringify(labels)}`);
      assert.equal(options[0].label.includes('甲版健康开头'), true, '健康卡应展示');
      for (const label of labels) {
        assert.equal(label.includes('乙版损坏卡开头'), false, '损坏卡正文不得出现在候选中');
        assert.equal(label.includes('损坏在途句'), false, '损坏卡内容/标注不得出现在候选中');
      }
      return { selected: [options[0].label] };
    });
    const bound = await s.call('writing_trial_bind', {});
    assert.equal(bound.ok, true, JSON.stringify(bound));
    assert.equal(bound.source.previewId, pA.previewId);
    assert.equal(bound.text, textA, '绑定必须只读回健康卡原文');
    assert.equal(bound.textSha256, sha256Digest(textA));
    assert.equal(JSON.stringify(bound).includes('乙版损坏卡开头'), false, '绑定回执不得带损坏卡内容');
    assert.equal(JSON.stringify(bound).includes('损坏在途句'), false, '绑定回执不得带损坏卡标注');
    assert.equal(JSON.stringify(bound).includes('trialInflight'), false, '绑定回执不得带标注/校验值');
    assert.equal(s.host.asks.length, asksBefore + 1, '只询问一次');
    assert.equal(s.runtime.calls.length, 0);
    assert.equal(await readTextAt(wp), workRawBeforeBind, '损坏卡与工作记录不得被改写/修复');
    const diff = changedKeys(before, await snapshot(s.root));
    assert.equal(diff.length, 1, `只应新增一份绑定文件：${diff.join(',')}`);
    assert.equal(diff[0].endsWith(`${bound.trialTaskId}.trial.json`), true);
  }
});

test('[首开前单侧变化] 绑定后只改审核标注或只改卡校验（含删除/替换）：首开拒绝；恢复后成功', async t => {
  const s = await setupStage(t);
  const continuationId = await begin(s.call);
  const draft = await freezeDraft(s.call, { continuationId, text: BODY_MAIN });
  const r1 = await reviewDraft(s.call, { continuationId, draftId: draft.draftId, trialInflight: MARK_MAIN });
  assert.equal(r1.ok, true, JSON.stringify(r1));
  const p1 = await previewDraft(s.call, { continuationId, draftId: draft.draftId });
  const wp = workPath(s.root, continuationId);
  await installSpeech(wp, entriesA(), { recordPreviewId: p1.previewId });
  const binding = await bindSelected(s.call, s.host, { callId: 'inflight-oneside-bind' });
  const rawHealthy = await readTextAt(wp);
  const work = JSON.parse(rawHealthy);
  const versionId = previewOf(work, p1.previewId).trialSource.versionId;
  const alt = markFrom(BODY_MAIN, MARK_ALT);
  const altChecksum = inflightChecksum(versionId, alt);
  const cases = [
    {
      label: '只改审核标注为另一句', codes: ['trial_inflight_checksum_mismatch'],
      mutate(w) { reviewOf(w, r1.reviewId).trialInflight = alt; },
    },
    {
      label: '只改卡校验为另一组值', codes: ['trial_inflight_checksum_mismatch'],
      mutate(w) { previewOf(w, p1.previewId).trialInflightSha256 = altChecksum; },
    },
    {
      label: '只删审核标注', codes: ['trial_inflight_checksum_mismatch'],
      mutate(w) { delete reviewOf(w, r1.reviewId).trialInflight; },
    },
    {
      label: '只删卡校验', codes: ['trial_inflight_checksum_missing'],
      mutate(w) { delete previewOf(w, p1.previewId).trialInflightSha256; },
    },
  ];
  for (const item of cases) {
    await writeTextAt(wp, rawHealthy);
    await mutateWorkFile(s.root, continuationId, w => item.mutate(w));
    const snap = await snapshot(s.root);
    const cold = await coldReadBind(s.fixture, binding.trialTaskId);
    assertSafeFailure(cold, undefined, { label: `${item.label} 冷读`, codes: item.codes, markers: DRAFT_MARKERS, root: s.root });
    const opened = await openBinding(s.call, binding);
    assertSafeFailure(opened, renderOf(s.render, 'writing_actor_stage', opened), {
      label: `${item.label} 首开`, codes: item.codes, markers: DRAFT_MARKERS, root: s.root,
    });
    assert.equal(s.runtime.calls.length, 0, `${item.label}: 不得调用演员`);
    await assertUnchanged(s.root, snap, `${item.label} 读/开`);
  }
  await writeTextAt(wp, rawHealthy);
  const opened = await openBinding(s.call, binding);
  assertMarkedOpen(opened, renderOf(s.render, 'writing_actor_stage', opened), markFrom(BODY_MAIN, MARK_MAIN), { label: '恢复健康后' });
  assert.equal(s.runtime.calls.length, 0);
});

test('[诚实边界] 首次打开前两侧一起改成另一组自洽数据、或同时删掉两侧新字段：绑定本身无独立证据，不承诺发现（文档化）', async t => {
  const s = await setupStage(t);
  const continuationId = await begin(s.call);
  const draft = await freezeDraft(s.call, { continuationId, text: BODY_MAIN });
  const r1 = await reviewDraft(s.call, { continuationId, draftId: draft.draftId, trialInflight: MARK_MAIN });
  assert.equal(r1.ok, true, JSON.stringify(r1));
  const p1 = await previewDraft(s.call, { continuationId, draftId: draft.draftId });
  const wp = workPath(s.root, continuationId);
  await installSpeech(wp, entriesA(), { recordPreviewId: p1.previewId });
  const binding = await bindSelected(s.call, s.host, { callId: 'inflight-boundary-bind' });
  // 绑定文件只保存选中版全文与来源/卡指针，不保存“哪一句被标成在途”或校验值（没有独立证据）；
  // 这是诚实边界的前提，不是缺陷掩盖。
  const bindingRecord = await readBindingFile(s.root, binding);
  const bindingText = JSON.stringify(bindingRecord);
  assert.equal(bindingText.includes('trialInflight'), false, '绑定文件不得保存标注或校验值');
  assert.equal(Object.hasOwn(bindingRecord, 'trialInflight'), false);
  assert.equal(Object.hasOwn(bindingRecord, 'trialInflightSha256'), false);
  assert.equal(Object.hasOwn(bindingRecord, 'quote'), false, '绑定文件不得单独保存标注引文/偏移');
  assert.equal(Object.hasOwn(bindingRecord, 'offset'), false);
  assert.equal(bindingRecord.text, BODY_MAIN, '绑定文件只保存选中版全文');
  const rawHealthy = await readTextAt(wp);
  const work = JSON.parse(rawHealthy);
  const versionId = previewOf(work, p1.previewId).trialSource.versionId;
  const alt = markFrom(BODY_MAIN, MARK_ALT);

  // A) 首次打开前把两侧一起换成另一组自洽数据：同源一致性校验没有独立证据可发现。
  await mutateWorkFile(s.root, continuationId, w => {
    reviewOf(w, r1.reviewId).trialInflight = alt;
    previewOf(w, p1.previewId).trialInflightSha256 = inflightChecksum(versionId, alt);
  });
  const snapA = await snapshot(s.root);
  const openedA = await openBinding(s.call, binding);
  const renderA = renderOf(s.render, 'writing_actor_stage', openedA);
  // 按契约，这里不要求发现；记录实际行为：自洽替换后按新值展示，旧值不再出现，且零调用、零写入。
  assertMarkedOpen(openedA, renderA, alt, { label: '两侧自洽改写' });
  assert.equal(renderA.includes(markLine(markFrom(BODY_MAIN, MARK_MAIN))), false, '旧标注不得再出现');
  assert.equal(s.runtime.calls.length, 0);
  await assertUnchanged(s.root, snapA, '自洽改写后首开');

  // B) 首次打开前同时删掉两侧新字段，冒充旧审核+旧卡：按未知处理，不承诺发现。
  await writeTextAt(wp, rawHealthy);
  await mutateWorkFile(s.root, continuationId, w => {
    delete reviewOf(w, r1.reviewId).trialInflight;
    delete previewOf(w, p1.previewId).trialInflightSha256;
  });
  const snapB = await snapshot(s.root);
  const openedB = await openBinding(s.call, binding);
  assertUnknownOpen(openedB, renderOf(s.render, 'writing_actor_stage', openedB), { label: '两侧同时删除冒充旧版' });
  assert.equal(s.runtime.calls.length, 0);
  await assertUnchanged(s.root, snapB, '两侧删除后首开');
  assert.equal(JSON.stringify(await readBindingFile(s.root, binding)), bindingText, '两种边界操作都不得改绑定文件');
});

/* ------------------------------------------------------------------ */
/* 9. 派发前后成对变化；重新出同版卡不能洗冲突                            */
/* ------------------------------------------------------------------ */

test('[派发] 发前成对变化零调用 requestsSent:false；发后成对变化丢回包 requestsSent:true；不泄候选/引文', async t => {
  let drift = null;
  const runtime = wrapRuntime(createFakeActorRuntime({
    responses: { [P01]: { outcome: 'speak', text: '候选漂移' } },
  }), {
    afterRun: async outcome => {
      if (drift !== null) {
        const action = drift;
        drift = null;
        await action();
      }
      return outcome;
    },
  });
  const s = await setupStage(t, { runtime, responses: {} });
  const continuationId = await begin(s.call);
  const draft = await freezeDraft(s.call, { continuationId, text: BODY_MAIN });
  const r1 = await reviewDraft(s.call, { continuationId, draftId: draft.draftId, trialInflight: MARK_MAIN });
  assert.equal(r1.ok, true, JSON.stringify(r1));
  const p1 = await previewDraft(s.call, { continuationId, draftId: draft.draftId });
  const wp = workPath(s.root, continuationId);
  await installSpeech(wp, entriesA(), { recordPreviewId: p1.previewId });
  const binding = await bindSelected(s.call, s.host, { callId: 'inflight-drift-bind' });
  const rawHealthy = await readTextAt(wp);
  const work = JSON.parse(rawHealthy);
  const versionId = previewOf(work, p1.previewId).trialSource.versionId;
  const alt = markFrom(BODY_MAIN, MARK_ALT);
  const altChecksum = inflightChecksum(versionId, alt);
  const markers = [...DRAFT_MARKERS, '候选漂移'];
  const asksBefore = s.host.asks.length;
  const pairToAlt = async () => {
    await mutateWorkFile(s.root, continuationId, w => {
      reviewOf(w, r1.reviewId).trialInflight = alt;
      previewOf(w, p1.previewId).trialInflightSha256 = altChecksum;
    });
  };
  const pairDelete = async () => {
    await mutateWorkFile(s.root, continuationId, w => {
      delete reviewOf(w, r1.reviewId).trialInflight;
      delete previewOf(w, p1.previewId).trialInflightSha256;
    });
  };
  const openFresh = async () => {
    const opened = await openBinding(s.call, binding, roomScene([P01]));
    assertMarkedOpen(opened, renderOf(s.render, 'writing_actor_stage', opened), markFrom(BODY_MAIN, MARK_MAIN), { label: '漂移前开场' });
    return opened;
  };

  // 1) 发前成对替换为另一组自洽数据：零调用、requestsSent:false。
  {
    const opened = await openFresh();
    await pairToAlt();
    const snap = await snapshot(s.root);
    const before = s.runtime.calls.length;
    const result = await dispatchScene(s.call, opened.scene.sceneId);
    assertSafeFailure(result, renderOf(s.render, 'writing_actor_stage', result), {
      label: '发前成对替换', codes: [], markers, root: s.root,
    });
    assert.equal(result.requestsSent, false, '发前变化必须 requestsSent:false');
    assert.equal(s.runtime.calls.length, before, '发前变化零演员调用');
    assert.equal(JSON.stringify(result).includes('"silent"'), false, '发前失效不得当沉默');
    await assertUnchanged(s.root, snap, '发前成对替换');
  }

  // 2) 发前成对删除两侧新字段：同样被复核识别（开场已有快照），零调用。
  {
    await writeTextAt(wp, rawHealthy);
    const opened = await openFresh();
    await pairDelete();
    const snap = await snapshot(s.root);
    const result = await dispatchScene(s.call, opened.scene.sceneId);
    assertSafeFailure(result, renderOf(s.render, 'writing_actor_stage', result), {
      label: '发前成对删除', codes: [], markers, root: s.root,
    });
    assert.equal(result.requestsSent, false);
    assert.equal(s.runtime.calls.length, 0, '发前成对删除零演员调用');
    await assertUnchanged(s.root, snap, '发前成对删除');
  }

  // 3) 发后成对替换：运行时确实已调用；回包丢弃；requestsSent:true；无候选/证据。
  {
    await writeTextAt(wp, rawHealthy);
    const opened = await openFresh();
    const beforeOpen = await snapshot(s.root);
    drift = pairToAlt;
    const result = await dispatchScene(s.call, opened.scene.sceneId);
    assertSafeFailure(result, renderOf(s.render, 'writing_actor_stage', result), {
      label: '发后成对替换', codes: [], markers, root: s.root,
    });
    assert.equal(result.requestsSent, true, '发后变化必须 requestsSent:true');
    assert.equal(s.runtime.calls.length, 1, '运行时确实已被调用一次，不能冒称从未发出');
    assert.equal(s.runtime.calls[0].actor, P01);
    assert.equal(JSON.stringify(result).includes('"silent"'), false, '发后失效不得当沉默');
    assert.equal(Object.hasOwn(result, 'evidence'), false);
    const after = await snapshot(s.root);
    const diff = changedKeys(beforeOpen, after);
    assert.deepEqual(diff, [`.writing/work/${continuationId}.json`], '发后变化只应有夹具改动的源 work，dispatch 自身不得写文件');
    const again = await dispatchScene(s.call, opened.scene.sceneId);
    assert.equal(again.ok, false, '发后失效再次 dispatch 仍应拒绝');
    assert.equal(s.runtime.calls.length, 1, '再次 dispatch 不得重新请求运行时');
  }
  assert.equal(s.host.asks.length, asksBefore, '开场/派发不得追加读者问题');
  assert.equal(JSON.stringify(await readBindingFile(s.root, binding)).includes('trialInflight'), false, '绑定文件不得被改动');
});

test('[重新出卡] 同版既有卡与当前审核标注冲突时返回 trial_inflight_card_conflict 且不生成新卡；一致时 R1 第二卡可生成；旧卡无校验+无标注可生成', async t => {
  const s = await setupStage(t);
  const continuationId = await begin(s.call);
  const draft = await freezeDraft(s.call, { continuationId, text: BODY_MAIN });
  const r1 = await reviewDraft(s.call, { continuationId, draftId: draft.draftId, trialInflight: MARK_MAIN });
  assert.equal(r1.ok, true, JSON.stringify(r1));
  const p1 = await previewDraft(s.call, { continuationId, draftId: draft.draftId });
  assert.equal(p1.ok, true, JSON.stringify(p1));
  const wp = workPath(s.root, continuationId);
  const rawHealthy = await readTextAt(wp);
  const healthy = JSON.parse(rawHealthy);
  const versionId = previewOf(healthy, p1.previewId).trialSource.versionId;
  const card1 = JSON.stringify(previewOf(healthy, p1.previewId));
  const offset = markFrom(BODY_MAIN, MARK_MAIN).offset;
  const alt = markFrom(BODY_MAIN, MARK_ALT);
  const cases = [
    {
      label: '审核标注改成另一句，旧卡校验未改', codes: ['trial_inflight_card_conflict'],
      mutate(w) { reviewOf(w, r1.reviewId).trialInflight = alt; },
    },
    {
      label: '旧卡无校验而审核有标注', codes: ['trial_inflight_card_conflict'],
      mutate(w) { delete previewOf(w, p1.previewId).trialInflightSha256; },
    },
    {
      label: '旧卡校验类型错误', codes: ['trial_inflight_card_conflict'],
      mutate(w) { previewOf(w, p1.previewId).trialInflightSha256 = 123; },
    },
    {
      label: '旧卡错校验（合法格式）', codes: ['trial_inflight_card_conflict'],
      mutate(w) { previewOf(w, p1.previewId).trialInflightSha256 = `sha256:${'0'.repeat(64)}`; },
    },
    {
      label: '旧卡错位带标注字段', codes: ['trial_inflight_card_conflict'],
      mutate(w) { previewOf(w, p1.previewId).trialInflight = { quote: MARK_MAIN, offset }; },
    },
    {
      label: '审核标注损坏（不在原文，校验值一致）', codes: ['trial_inflight_not_found'], markers: [MARK_MISSING],
      mutate(w) {
        const mark = { quote: MARK_MISSING, offset: 0 };
        reviewOf(w, r1.reviewId).trialInflight = mark;
        previewOf(w, p1.previewId).trialInflightSha256 = inflightChecksum(versionId, mark);
      },
    },
    {
      label: '审核标注损坏（额外字段，校验值一致）', codes: ['trial_inflight_invalid'],
      mutate(w) {
        reviewOf(w, r1.reviewId).trialInflight = { quote: MARK_MAIN, offset, note: 'x' };
        previewOf(w, p1.previewId).trialInflightSha256 = inflightChecksum(versionId, { quote: MARK_MAIN, offset });
      },
    },
    {
      label: '审核错位带校验值字段', codes: ['trial_inflight_invalid'],
      mutate(w) { reviewOf(w, r1.reviewId).trialInflightSha256 = previewOf(w, p1.previewId).trialInflightSha256; },
    },
  ];
  for (const item of cases) {
    await writeTextAt(wp, rawHealthy);
    await mutateWorkFile(s.root, continuationId, w => item.mutate(w));
    const before = await snapshot(s.root);
    const result = await previewDraft(s.call, { continuationId, draftId: draft.draftId });
    const render = renderOf(s.render, 'writing_preview', result);
    assertSafeFailure(result, render, {
      label: `重新出卡 ${item.label}`, codes: item.codes, markers: [...DRAFT_MARKERS, ...(item.markers ?? [])], root: s.root,
    });
    await assertUnchanged(s.root, before, `重新出卡 ${item.label}`);
    const work = await readWorkFile(s.root, continuationId);
    assert.equal(work.previews.length, 1, `${item.label}: 不得生成半张/第二张卡`);
  }

  // 冲突消除后（恢复原样），同版第二张卡可以正常生成并共享同一校验值。
  await writeTextAt(wp, rawHealthy);
  const beforeSecond = await snapshot(s.root);
  const second = await previewDraft(s.call, { continuationId, draftId: draft.draftId });
  assert.equal(second.ok, true, JSON.stringify(second));
  const workAfter = await readWorkFile(s.root, continuationId);
  assert.equal(workAfter.previews.length, 2);
  const card2 = previewOf(workAfter, second.previewId);
  assert.notEqual(card2.trialSource.versionId, undefined);
  assert.equal(card2.trialSource.versionId, versionId, '同版第二卡共享 versionId');
  assert.equal(card2.trialInflightSha256, inflightChecksum(versionId, markFrom(BODY_MAIN, MARK_MAIN)));
  assert.equal(JSON.stringify(previewOf(workAfter, p1.previewId)), card1, '生成第二卡不得改动第一卡');
  assert.equal(renderOf(s.render, 'writing_preview', second).includes('主笔在途原文'), false);
  assert.deepEqual(changedKeys(beforeSecond, await snapshot(s.root)), [`.writing/work/${continuationId}.json`]);

  // 旧卡无校验 + 审核无标注：允许重新出同版卡；旧卡不回填。
  const continuation2 = await begin(s.call);
  const draft2 = await freezeDraft(s.call, { continuationId: continuation2, text: '第二任务开头：旧卡无校验。\n' });
  const r2 = await reviewDraft(s.call, { continuationId: continuation2, draftId: draft2.draftId });
  assert.equal(r2.ok, true, JSON.stringify(r2));
  const q1 = await previewDraft(s.call, { continuationId: continuation2, draftId: draft2.draftId });
  assert.equal(q1.ok, true, JSON.stringify(q1));
  await mutateWorkFile(s.root, continuation2, w => {
    delete previewOf(w, q1.previewId).trialInflightSha256;
  });
  const q1Old = JSON.stringify(previewOf(await readWorkFile(s.root, continuation2), q1.previewId));
  const q2 = await previewDraft(s.call, { continuationId: continuation2, draftId: draft2.draftId });
  assert.equal(q2.ok, true, JSON.stringify(q2));
  const work2 = await readWorkFile(s.root, continuation2);
  const q1After = previewOf(work2, q1.previewId);
  const q2Record = previewOf(work2, q2.previewId);
  assert.equal(JSON.stringify(q1After), q1Old, '旧卡（无校验）不得被回填');
  assert.equal(Object.hasOwn(q1After, 'trialInflightSha256'), false);
  assert.equal(q2Record.trialInflightSha256, inflightChecksum(q2Record.trialSource.versionId, undefined), '无标注新卡按 null 计算校验值');
  await writeTextAt(wp, rawHealthy);
});

/* ------------------------------------------------------------------ */
/* 10. 旧开场撤回重开；读次数与原件哈希；无关变化不误拒；隔离；原文照旧    */
/* ------------------------------------------------------------------ */

test('[撤回重开] 旧开场 withdraw 后沿用原绑定重新 open：无需读者重选、零写入、零新增演员调用，标注仍可见', async t => {
  const s = await setupStage(t, {
    responses: {
      [P01]: { outcome: 'speak', text: '候选·甲一' },
      [P02]: { outcome: 'speak', text: '候选·乙一' },
    },
  });
  const continuationId = await begin(s.call);
  const draft = await freezeDraft(s.call, { continuationId, text: BODY_MAIN });
  const r1 = await reviewDraft(s.call, { continuationId, draftId: draft.draftId, trialInflight: MARK_MAIN });
  assert.equal(r1.ok, true, JSON.stringify(r1));
  const p1 = await previewDraft(s.call, { continuationId, draftId: draft.draftId });
  const wp = workPath(s.root, continuationId);
  await installSpeech(wp, entriesA(), { recordPreviewId: p1.previewId });
  const binding = await bindSelected(s.call, s.host, { callId: 'inflight-reopen-bind' });
  const mark = markFrom(BODY_MAIN, MARK_MAIN);
  const before = await snapshot(s.root);
  const asksBefore = s.host.asks.length;

  const opened1 = await openBinding(s.call, binding);
  assertMarkedOpen(opened1, renderOf(s.render, 'writing_actor_stage', opened1), mark, { label: '旧开场' });
  assert.equal(s.runtime.calls.length, 0);
  const withdrawn = await withdrawScene(s.call, opened1.scene.sceneId);
  assert.equal(withdrawn.ok, true, JSON.stringify(withdrawn));
  assert.equal(withdrawn.action, 'withdraw');
  assert.equal(withdrawn.scene.withdrawn, true);
  assert.equal(Object.hasOwn(withdrawn, 'trialInflight'), false, '撤场结果不得带标注');
  const withdrawRender = renderOf(s.render, 'writing_actor_stage', withdrawn);
  assert.equal(withdrawRender.includes('主笔在途原文'), false, '撤场渲染不得出现主笔标注');
  assertNoMarkers(withdrawn, [MARK_MAIN, MARK_ALT, '甲把木牌', '灯芯'], '撤场结果');
  assertNoMarkers(withdrawRender, [MARK_MAIN, MARK_ALT, '甲把木牌', '灯芯'], '撤场渲染');
  assert.equal(withdrawn.stateWritten, false);
  assert.equal(s.runtime.calls.length, 0, '撤场不得调用演员');
  assert.equal(s.host.asks.length, asksBefore, '撤场不得追加读者问题');
  await assertUnchanged(s.root, before, '旧开场 open/withdraw');

  // 沿用原绑定直接重开：不重新选卡、不新增写入、不新增演员调用。
  const opened2 = await openBinding(s.call, binding, roomScene([P01, P02]));
  assert.notEqual(opened2.scene.sceneId, opened1.scene.sceneId, '重开应是新场景');
  assertMarkedOpen(opened2, renderOf(s.render, 'writing_actor_stage', opened2), mark, { label: '撤回后重开' });
  assert.equal(s.runtime.calls.length, 0, '撤回重开本身不得调用演员');
  assert.equal(s.host.asks.length, asksBefore, '撤回重开无需读者重选');
  await assertUnchanged(s.root, before, '撤回重开');
  assert.deepEqual(opened2.scene.trialBinding, opened1.scene.trialBinding, '重开沿用同一绑定/来源/版本');

  // 重开后的新场可以正常派发；旧场撤场后不再可用。
  const dispatched = await dispatchScene(s.call, opened2.scene.sceneId);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  assert.equal(s.runtime.calls.length, 2);
  assert.equal(Object.hasOwn(dispatched, 'trialInflight'), false);
  const oldAgain = await dispatchScene(s.call, opened1.scene.sceneId);
  assert.equal(oldAgain.ok, false, '已撤场旧场不得再派发');
  assert.equal(s.runtime.calls.length, 2, '旧场拒绝不得再请求演员');
  assert.equal(s.host.asks.length, asksBefore, '派发不得追加读者问题');
  await assertUnchanged(s.root, before, '撤回重开与派发');
});

test('[读次数/原件] 健康开场 1 绑定 + 1 源 work；dispatch 另 3+3 不随 4 人放大；开场 0 调用；原件前后哈希不变', async t => {
  const s = await setupStage(t, {
    maxConcurrent: 4,
    responses: {
      [P01]: { outcome: 'speak', text: '候选·甲一' },
      [P02]: { outcome: 'speak', text: '候选·乙一' },
      [P03]: { outcome: 'silent', text: '' },
      [P04]: { outcome: 'silent', text: '' },
    },
  });
  const continuationId = await begin(s.call);
  const draft = await freezeDraft(s.call, { continuationId, text: BODY_MAIN });
  const r1 = await reviewDraft(s.call, { continuationId, draftId: draft.draftId, trialInflight: MARK_MAIN });
  assert.equal(r1.ok, true, JSON.stringify(r1));
  const p1 = await previewDraft(s.call, { continuationId, draftId: draft.draftId });
  const wp = workPath(s.root, continuationId);
  await installSpeech(wp, entriesA(), { recordPreviewId: p1.previewId });
  const binding = await bindSelected(s.call, s.host, { callId: 'inflight-counts-bind' });
  const mark = markFrom(BODY_MAIN, MARK_MAIN);
  const chapterPath = join(s.root, '正文', '第001章-起点.md');
  const hashesBefore = {
    work: sha256Digest(await readTextAt(wp)),
    binding: sha256Digest(await readTextAt(bindingPath(s.root, binding))),
    chapter: sha256Digest(await readTextAt(chapterPath)),
  };
  const before = await snapshot(s.root);
  const asksBefore = s.host.asks.length;
  const spy = countFsReads(s.host, key => key.endsWith(`/${binding.trialTaskId}.trial.json`) ? 'binding'
    : key.endsWith(`/${continuationId}.json`) ? 'source' : undefined);
  t.after(() => spy.restore());

  const opened = await openBinding(s.call, binding, roomScene([P01, P02, P03, P04]));
  assertMarkedOpen(opened, renderOf(s.render, 'writing_actor_stage', opened), mark, { label: '4 人开场' });
  assert.deepEqual(opened.wake, [P01, P02, P03, P04]);
  assert.deepEqual(opened.limits, { maxConcurrent: 4, maxBeats: 1 });
  assert.equal(s.runtime.calls.length, 0, '开场不得调用演员');
  assert.deepEqual(spy.snapshot(), { binding: 1, source: 1 }, '健康开场只读 1 份绑定 + 1 份源 work，不按人数放大');
  assert.equal(s.host.asks.length, asksBefore, '开场不得追加读者问题');

  const dispatched = await dispatchScene(s.call, opened.scene.sceneId);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  assert.equal(s.runtime.calls.length, 4, '4 人各一次请求');
  const total = spy.snapshot();
  assert.equal(total.binding - 1, 3, 'dispatch 复核固定 3 个点各读一批绑定，不随 4 人放大');
  assert.equal(total.source - 1, 3, 'dispatch 复核固定 3 个点各读一批源 work，不随 4 人放大');
  assert.equal(Object.hasOwn(dispatched, 'evidence'), false);
  assert.equal(Object.hasOwn(dispatched, 'trialInflight'), false);
  const details = callsDetails(s.runtime, actorPrompt);
  assert.equal(details.length, 4);
  assert.equal(details.every(item => item.isActorPrompt), true);
  for (const item of details) {
    assert.equal(item.prompt.includes(MARK_MAIN), false, `演员 prompt 不得含在途原文：${item.actor}`);
    assert.equal(JSON.stringify(item.packet).includes('trialInflight'), false);
    assert.equal(JSON.stringify(item.packet).includes(MARK_MAIN), false);
  }
  assert.equal(details.find(item => item.actor === P01).packet.priorScene !== undefined, true, 'P01 应收到本版说听');
  assert.equal(details.find(item => item.actor === P03).packet.priorScene, undefined, 'P03 无项省略 priorScene');

  assert.equal(s.host.asks.length, asksBefore, '派发不得追加读者问题');
  await assertUnchanged(s.root, before, '4 人开场/派发');
  const hashesAfter = {
    work: sha256Digest(await readTextAt(wp)),
    binding: sha256Digest(await readTextAt(bindingPath(s.root, binding))),
    chapter: sha256Digest(await readTextAt(chapterPath)),
  };
  assert.deepEqual(hashesAfter, hashesBefore, '原件（源 work/绑定/正文章节）前后哈希必须一致');
});

test('[无关变化] 无关版本/审核/卡/任务/世界与材料文件变化不误拒健康目标；绑定文件与健康卡不被全局失效', async t => {
  const s = await setupStage(t, {
    responses: {
      [P01]: { outcome: 'speak', text: '候选·甲一' },
      [P02]: { outcome: 'speak', text: '候选·乙一' },
    },
  });
  const continuationId = await begin(s.call);
  const draft = await freezeDraft(s.call, { continuationId, text: BODY_MAIN });
  const r1 = await reviewDraft(s.call, { continuationId, draftId: draft.draftId, trialInflight: MARK_MAIN });
  assert.equal(r1.ok, true, JSON.stringify(r1));
  const p1 = await previewDraft(s.call, { continuationId, draftId: draft.draftId });
  const wp = workPath(s.root, continuationId);
  await installSpeech(wp, entriesA(), { recordPreviewId: p1.previewId });
  const binding = await bindSelected(s.call, s.host, { callId: 'inflight-unrelated-bind' });
  const bindingRaw = await readTextAt(bindingPath(s.root, binding));
  const mark = markFrom(BODY_MAIN, MARK_MAIN);

  // 同一任务里新增无关版本（新冻结稿）与无关阻断审核；不触碰旧稿的审核。
  const unrelatedDraft = await freezeDraft(s.call, { continuationId, text: '无关新版：这一段不应影响旧绑定。\n' });
  const unrelatedReview = await s.call('writing_review', {
    continuationId, draftId: unrelatedDraft.draftId, verdict: 'blocked', summary: '无关新版的阻断，不应连坐旧绑定。',
    findings: [{ severity: 'blocking', quote: '这一段不应影响旧绑定', note: '无关阻断。' }],
  });
  assert.equal(unrelatedReview.ok, true, JSON.stringify(unrelatedReview));
  // 另一个无关续写任务与其试读卡。
  const otherContinuation = await begin(s.call);
  const otherDraft = await freezeDraft(s.call, { continuationId: otherContinuation, text: '无关任务正文：不影响本绑定。\n' });
  const otherReview = await reviewDraft(s.call, { continuationId: otherContinuation, draftId: otherDraft.draftId });
  assert.equal(otherReview.ok, true, JSON.stringify(otherReview));
  const otherPreview = await previewDraft(s.call, { continuationId: otherContinuation, draftId: otherDraft.draftId });
  assert.equal(otherPreview.ok, true, JSON.stringify(otherPreview));
  // 无关世界文件与作者材料文件变化。
  await writeTextAt(join(s.root, '.writing', 'work', 'world-cont-unrelated-task.json'), jsonText({ kind: 'unrelated-world', rev: 1 }));
  await mkdir(join(s.root, '资料'), { recursive: true });
  await writeTextAt(join(s.root, '资料', '世界.md'), '无关世界资料，不应进入试读校验。\n');

  const beforeOpen = await snapshot(s.root);
  const asksBefore = s.host.asks.length;
  const cold = await coldReadBind(s.fixture, binding.trialTaskId);
  assert.equal(cold.ok, true, `无关变化不得让健康绑定失效：${JSON.stringify(cold)}`);
  assert.equal(cold.source.previewId, p1.previewId);
  const opened = await openBinding(s.call, binding);
  assertMarkedOpen(opened, renderOf(s.render, 'writing_actor_stage', opened), mark, { label: '无关变化后' });
  assert.equal(s.runtime.calls.length, 0);
  const dispatched = await dispatchScene(s.call, opened.scene.sceneId);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  assert.equal(s.runtime.calls.length, 2);
  for (const item of callsDetails(s.runtime, actorPrompt)) {
    assert.equal(item.prompt.includes(MARK_MAIN), false);
    assert.equal(JSON.stringify(item.packet).includes('无关新版'), false);
    assert.equal(JSON.stringify(item.packet).includes('无关任务正文'), false);
  }
  assert.equal(s.host.asks.length, asksBefore, '无关变化后开场/派发不得追加读者问题');
  await assertUnchanged(s.root, beforeOpen, '无关变化后的健康开场/派发');
  assert.equal(await readTextAt(bindingPath(s.root, binding)), bindingRaw, '绑定文件不得被改写');
});

function jsonText(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

test('[隔离] 新增标注只进成功 open 的顶层与 render；审核/预览/绑定/选源/读稿/状态/按人提取/证据/撤场/世界均不携带', async t => {
  const s = await setupStage(t, {
    responses: {
      [P01]: { outcome: 'speak', text: '候选·甲一' },
      [P02]: { outcome: 'speak', text: '候选·乙一' },
    },
  });
  const continuationId = await begin(s.call);
  const draft = await freezeDraft(s.call, { continuationId, text: BODY_MAIN });
  const r1 = await reviewDraft(s.call, { continuationId, draftId: draft.draftId, trialInflight: MARK_MAIN });
  assert.equal(r1.ok, true, JSON.stringify(r1));
  assertNoInflightMeta(r1, '审核回执');
  const r1Render = renderOf(s.render, 'writing_review', r1);
  assert.equal(r1Render.includes(MARK_MAIN), false, '审核渲染不得显示标注');
  assert.equal(r1Render.includes('主笔在途原文'), false, '审核渲染不得出现主笔标注');
  const p1 = await previewDraft(s.call, { continuationId, draftId: draft.draftId });
  assert.equal(p1.ok, true, JSON.stringify(p1));
  assertNoInflightMeta(p1, '试读回执');
  const p1Render = renderOf(s.render, 'writing_preview', p1);
  assert.equal(p1Render.includes(MARK_MAIN), false, '预览渲染不得显示标注');
  assert.equal(p1Render.includes('主笔在途原文'), false, '预览渲染不得出现主笔标注');
  const wp = workPath(s.root, continuationId);
  await installSpeech(wp, entriesA(), { recordPreviewId: p1.previewId });
  const binding = await bindSelected(s.call, s.host, { callId: 'inflight-isolation-bind' });
  const mark = markFrom(BODY_MAIN, MARK_MAIN);
  const work = await readWorkFile(s.root, continuationId);
  const versionId = previewOf(work, p1.previewId).trialSource.versionId;
  assert.equal(previewOf(work, p1.previewId).trialInflightSha256, inflightChecksum(versionId, mark));

  const bindRender = renderOf(s.render, 'writing_trial_bind', binding);
  assert.equal(binding.text, BODY_MAIN, '绑定原文照旧完整');
  assert.equal(bindRender.includes(BODY_MAIN), true, '绑定渲染应照旧展示完整原文');
  assert.equal(bindRender.includes('主笔在途原文'), false, '绑定渲染不得出现主笔标注');
  for (const value of [binding, binding.source, binding.card]) {
    assert.equal(JSON.stringify(value).includes('trialInflight'), false, '绑定结果不得携带标注/校验值');
  }
  for (const key of ['trialInflightSha256', 'trialInflight']) {
    assert.equal(Object.hasOwn(binding.source, key), false);
    assert.equal(Object.hasOwn(binding.card, key), false);
  }

  const asksBeforeActor = s.host.asks.length;
  const before = await snapshot(s.root);
  const opened = await openBinding(s.call, binding);
  assertMarkedOpen(opened, renderOf(s.render, 'writing_actor_stage', opened), mark, { label: '隔离开场' });
  assert.equal(Object.hasOwn(opened, 'trialInflightSha256'), false);
  assert.equal(JSON.stringify(opened.scene).includes('trialInflight'), false);
  assert.equal(JSON.stringify(opened.scene).includes(MARK_MAIN), false);
  assert.equal(s.runtime.calls.length, 0, '开场零调用');

  const dispatched = await dispatchScene(s.call, opened.scene.sceneId);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  assert.equal(s.runtime.calls.length, 2);
  assertNoInflightMeta(dispatched, 'dispatch 回执');
  assert.equal(Object.hasOwn(dispatched, 'trialInflight'), false);
  assert.equal(Object.hasOwn(dispatched, 'evidence'), false);
  const dispatchRender = renderOf(s.render, 'writing_actor_stage', dispatched);
  assert.equal(dispatchRender.includes(MARK_MAIN), false, 'dispatch 渲染不得显示标注');
  assert.equal(dispatchRender.includes('主笔在途原文'), false, 'dispatch 渲染不得出现主笔标注');
  for (const item of callsDetails(s.runtime, actorPrompt)) {
    assert.equal(item.prompt.includes(MARK_MAIN), false, '演员 prompt 不得含标注');
    assert.equal(item.prompt.includes('主笔在途原文'), false, '演员 prompt 不得含主笔提示');
    assert.equal(JSON.stringify(item.packet).includes('trialInflight'), false);
    assert.equal(JSON.stringify(item.packet).includes(MARK_MAIN), false);
    assert.equal(item.isActorPrompt, true);
  }

  const evidence = await evidenceOfScene(s.call, opened.scene.sceneId);
  assert.equal(evidence.ok, false, JSON.stringify(evidence));
  assert.equal(evidence.code, 'stage_trial_evidence_unavailable');
  assertSafeFailure(evidence, renderOf(s.render, 'writing_actor_stage', evidence), {
    label: '绑定场 evidence', codes: ['stage_trial_evidence_unavailable'], markers: [MARK_MAIN, MARK_ALT, '甲把木牌'], root: s.root,
  });

  const withdrawn = await withdrawScene(s.call, opened.scene.sceneId);
  assert.equal(withdrawn.ok, true, JSON.stringify(withdrawn));
  assert.equal(Object.hasOwn(withdrawn, 'trialInflight'), false);
  assert.equal(JSON.stringify(withdrawn).includes(MARK_MAIN), false, '撤场结果不得带标注');
  const withdrawRender = renderOf(s.render, 'writing_actor_stage', withdrawn);
  assert.equal(withdrawRender.includes('主笔在途原文'), false, '撤场渲染不得出现主笔标注');
  assert.equal(s.host.asks.length, asksBeforeActor, 'open/dispatch/evidence/withdraw 不得追加读者问题');
  await assertUnchanged(s.root, before, '隔离 actor 流程');

  // 按人提取 / 绑定读回 / 内部快照：标注只进入快照（供复核），不进入按人材料与读回工具缺省字段。
  const speech = await coldActorSpeech(s.fixture, binding.trialTaskId, P01);
  assert.equal(speech.ok, true, JSON.stringify(speech));
  assert.equal(JSON.stringify(speech).includes('trialInflight'), false, '按人提取不得携带标注');
  assert.equal(JSON.stringify(speech).includes(MARK_MAIN), false, '按人提取不得回显标注原文');
  const coldBind = await coldReadBind(s.fixture, binding.trialTaskId);
  assert.equal(coldBind.ok, true, JSON.stringify(coldBind));
  assert.equal(coldBind.text, BODY_MAIN, '绑定读回原文照旧');
  assert.equal(JSON.stringify(coldBind).includes('trialInflight'), false, '绑定读回不得携带标注/校验值');
  assert.equal(JSON.stringify(coldBind).includes('主笔在途原文'), false, '绑定读回不得出现主笔标注');
  const snapshotRead = await coldSnapshot(s.fixture, binding.trialTaskId, [P01]);
  assert.equal(snapshotRead.ok, true, JSON.stringify(snapshotRead));
  assert.deepEqual(snapshotRead.snapshot.trialInflight, mark, '内部快照应携带选中标注供复核');
  assert.equal(snapshotRead.snapshot.trialInflightSha256, inflightChecksum(versionId, mark), '内部快照应携带校验值供复核');
  assert.equal(JSON.stringify(snapshotRead.snapshot.actors).includes(MARK_MAIN), false, '按人材料不得含标注原文');

  // 选源、读稿、状态：原文照旧完整展示，但不带标注/校验值，也不显示主笔提示。
  const source = await selectSource(s.call, s.host, {
    pick: option => option.label.includes('试读开头') || option.label.includes('甲把木牌'),
  });
  assert.equal(source.ok, true, JSON.stringify(source));
  assert.equal(source.text, BODY_MAIN, '选源原文照旧完整');
  assert.equal(JSON.stringify(source).includes('trialInflight'), false, '选源返回不得携带标注/校验值');
  assert.equal(JSON.stringify(source.source).includes('trialInflight'), false);
  const sourceRender = renderOf(s.render, 'writing_trial_source', source);
  assert.equal(sourceRender.includes(BODY_MAIN), true, '选源渲染应照旧展示原文');
  assert.equal(sourceRender.includes('主笔在途原文（非世界确证'), false, '选源渲染不得显示主笔标注行');
  assert.equal(sourceRender.includes(UNKNOWN_MARK_LINE), false);

  const readDraft = await s.call('writing_read_draft', { continuationId, draftId: draft.draftId });
  assert.equal(readDraft.ok, true, JSON.stringify(readDraft));
  assert.equal(readDraft.text, BODY_MAIN, '读回冻结正文照旧');
  assert.equal(JSON.stringify(readDraft).includes('trialInflight'), false);
  const readDraftRender = renderOf(s.render, 'writing_read_draft', readDraft);
  assert.equal(readDraftRender.includes(BODY_MAIN), true);
  assert.equal(readDraftRender.includes('主笔在途原文（非世界确证'), false);
  assert.equal(readDraftRender.includes(UNKNOWN_MARK_LINE), false);

  const status = await s.call('writing_project_status', { continuationId });
  assert.equal(status.ok, true, JSON.stringify(status));
  assert.equal(JSON.stringify(status).includes('trialInflight'), false, '状态不得携带标注/校验值');
  assert.equal(JSON.stringify(status).includes(MARK_MAIN), false, '状态不得显示标注原文');
  const statusRender = renderOf(s.render, 'writing_project_status', status);
  assert.equal(statusRender.includes(MARK_MAIN), false);
  assert.equal(statusRender.includes('主笔在途原文'), false);
  // 上述选源/读稿/状态均为只读，且不写世界或其它文件。
  await assertUnchanged(s.root, before, '隔离其他工具返回');
});

test('[原文照旧] 正文里本来就含“主笔在途原文”字样时照旧完整展示，不删改正文来通过隔离；标注另行显示', async t => {
  const s = await setupStage(t);
  const continuationId = await begin(s.call);
  const draft = await freezeDraft(s.call, { continuationId, text: BODY_HINT });
  const r1 = await reviewDraft(s.call, { continuationId, draftId: draft.draftId, trialInflight: MARK_HINT });
  assert.equal(r1.ok, true, JSON.stringify(r1));
  const p1 = await previewDraft(s.call, { continuationId, draftId: draft.draftId });
  assert.equal(p1.ok, true, JSON.stringify(p1));
  assert.equal(p1.charCount, BODY_HINT.length, '试读回执字数必须按原正文计算');
  assert.equal(p1.draftTextSha256, sha256Digest(BODY_HINT));
  assert.equal(renderOf(s.render, 'writing_preview', p1).includes('主笔在途原文（非世界确证'), false);
  const wp = workPath(s.root, continuationId);
  await installSpeech(wp, entriesA(), { recordPreviewId: p1.previewId });
  const binding = await bindSelected(s.call, s.host, { callId: 'inflight-verbatim-bind' });
  const mark = markFrom(BODY_HINT, MARK_HINT);

  const readDraft = await s.call('writing_read_draft', { continuationId, draftId: draft.draftId });
  assert.equal(readDraft.ok, true, JSON.stringify(readDraft));
  assert.equal(readDraft.text, BODY_HINT, '读回冻结正文必须逐字完整');
  const readRender = renderOf(s.render, 'writing_read_draft', readDraft);
  assert.equal(readRender.includes(BODY_HINT), true, '读回渲染必须照旧展示完整正文');
  assert.equal(readRender.includes('主笔在途原文只是他抄的字'), true, '原文里的字不得被删改');
  assert.equal(readRender.includes('主笔在途原文（非世界确证'), false, '未到开场不得显示主笔标注行');

  assert.equal(binding.text, BODY_HINT, '绑定快照必须逐字完整');
  assert.equal(binding.textSha256, sha256Digest(BODY_HINT));
  const bindRender = renderOf(s.render, 'writing_trial_bind', binding);
  assert.equal(bindRender.includes(BODY_HINT), true, '绑定渲染必须照旧展示完整正文');
  assert.equal(bindRender.includes('主笔在途原文只是他抄的字'), true);
  assert.equal(bindRender.includes('主笔在途原文（非世界确证'), false);
  assert.equal(bindRender.includes(UNKNOWN_MARK_LINE), false);

  const source = await selectSource(s.call, s.host, { pick: option => option.label.includes('前文一行') || option.label.includes('他抄的字') });
  assert.equal(source.ok, true, JSON.stringify(source));
  assert.equal(source.text, BODY_HINT, '选源原文必须逐字完整');
  const sourceRender = renderOf(s.render, 'writing_trial_source', source);
  assert.equal(sourceRender.includes(BODY_HINT), true);
  assert.equal(sourceRender.includes('主笔在途原文只是他抄的字'), true);
  assert.equal(sourceRender.includes('主笔在途原文（非世界确证'), false);

  const work = await readWorkFile(s.root, continuationId);
  assert.equal(draftOf(work, draft.draftId).text, BODY_HINT, '工作记录里的冻结正文不得被删改');
  const opened = await openBinding(s.call, binding);
  const openRender = renderOf(s.render, 'writing_actor_stage', opened);
  assertMarkedOpen(opened, openRender, mark, { label: '原文含提示字样时开场' });
  assert.equal(openRender.includes(markLine(mark)), true, '主笔标注行另行逐字显示');
  assert.equal(s.runtime.calls.length, 0);
});

test('[调用卡] writing_review.presentCall 只在浅拷贝投影移除 trialInflight：不改原 args、保留其余键与值；成功/失败同处理', async t => {
  const s = await setupStage(t);
  const def = s.host.registered.get('writing_review');
  assert.equal(typeof def.presentCall, 'function', 'writing_review 必须提供 presentCall');
  const base = { continuationId: 'cont-demo', draftId: 'draft-v1', verdict: 'pass', summary: '同版审核说明。', findings: [{ severity: 'advisory', quote: MARK_ALT, note: '建议。' }] };
  const shapes = [
    ['成功调用有标注', { ...base, trialInflight: MARK_MAIN }, MARK_MAIN],
    ['失败调用不可定位', { ...base, trialInflight: MARK_MISSING }, MARK_MISSING],
    ['失败调用空白', { ...base, trialInflight: '   ' }, '   '],
    ['精确空串', { ...base, trialInflight: '' }, ''],
    ['undefined 键', { ...base, trialInflight: undefined }, undefined],
  ];
  for (const [label, rawArgs, markValue] of shapes) {
    const args = Object.freeze({ ...rawArgs });
    const card = def.presentCall(args);
    assert.equal(card.card, 'generic', `${label}: 仍应是通用调用卡`);
    assert.ok(card.rawInput && typeof card.rawInput === 'object', `${label}: 应保留 rawInput`);
    assert.notEqual(card.rawInput, args, `${label}: 带 trialInflight 时必须交浅拷贝投影，不能直接交原对象`);
    assert.equal(Object.hasOwn(card.rawInput, 'trialInflight'), false, `${label}: 投影不得带 trialInflight 键`);
    const expected = { ...base };
    assert.deepEqual(card.rawInput, expected, `${label}: 其余键与值必须保留`);
    assert.deepEqual(Object.keys(card.rawInput).sort(), ['continuationId', 'draftId', 'findings', 'summary', 'verdict']);
    assert.equal(Object.hasOwn(args, 'trialInflight'), true, `${label}: 原 args 必须保留该键`);
    assert.equal(args.trialInflight, markValue, `${label}: 原 args 的值不得被改动`);
    assert.equal(card.rawInput.findings, args.findings, `${label}: 浅拷贝其余键应保留`);
    const cardText = JSON.stringify(card);
    if (typeof markValue === 'string' && markValue.trim().length > 0) {
      assert.equal(cardText.includes(markValue), false, `${label}: 调用卡不得外带引文`);
    }
    assert.equal(cardText.includes('trialInflight'), false, `${label}: 调用卡不得外带标注键`);
  }
  // 无该键时保持原行为：不新增/不删除任何键。
  const plain = Object.freeze({ ...base });
  const plainCard = def.presentCall(plain);
  assert.deepEqual(plainCard.rawInput, base);
  assert.equal(Object.hasOwn(plainCard.rawInput, 'trialInflight'), false);
});

test('[043b] 未标注的绑定开场不能宣称上一版留下了在途原文', async t => {
  const s = await setupStage(t);
  const continuationId = await begin(s.call);
  const v = await createVersion(s.call, { continuationId, text: BODY_MAIN });
  await installSpeech(v.workPath, entriesA());
  const binding = await bindSelected(s.call, s.host);
  const opened = await openBinding(s.call, binding);
  const render = renderOf(s.render, 'writing_actor_stage', opened);
  assertUnknownOpen(opened, render);
  assert.doesNotMatch(render, /这是上一版主笔留下的在途原文/u);
  assert.equal(s.runtime.calls.length, 0);
});

for (const phase of ['发前', '发后']) {
  test(`[043b] 同稿两审：${phase}只改另一版标注不影响所选版，历史审核变更仍须复核`, async t => {
    let changeAfterRun;
    const runtime = wrapRuntime(createFakeActorRuntime({ responses: { [P01]: { outcome: 'speak', text: 'A01' } } }), {
      afterRun: async outcome => {
        await changeAfterRun?.();
        return outcome;
      },
    });
    const s = await setupStage(t, { runtime });
    const continuationId = await begin(s.call);
    const other = await createVersion(s.call, { continuationId, text: BODY_MAIN, trialInflight: MARK_ALT });
    await installSpeech(other.workPath, entriesA());
    const ref = { continuationId, draftId: other.draftId };
    const review = await reviewDraft(s.call, { ...ref, trialInflight: MARK_MAIN });
    const card = await previewDraft(s.call, ref);
    const chosen = await bindSelected(s.call, s.host, {
      select: option => option.label.includes('卡尾' + card.previewId.slice(-6)),
    });
    assert.equal(chosen.source.reviewId, review.reviewId);
    const open = async () => {
      const r = await openBinding(s.call, chosen, roomScene([P01]));
      assertMarkedOpen(r, renderOf(s.render, 'writing_actor_stage', r), markFrom(BODY_MAIN, MARK_MAIN));
      return r.scene.sceneId;
    };
    const sceneId = await open();
    const clearOther = () => mutateWorkFile(s.root, continuationId, work => {
      delete reviewOf(work, other.reviewId).trialInflight;
      const oldCard = previewOf(work, other.previewIds[0]);
      oldCard.trialInflightSha256 = inflightChecksum(oldCard.trialSource.versionId, undefined);
    });
    if (phase === '发前') await clearOther();
    else changeAfterRun = clearOther;
    const sent = await dispatchScene(s.call, sceneId);
    assert.equal(sent.ok, true, sent.code);
    assert.equal(sent.rows[0].candidate.text, 'A01');
    assert.equal(s.runtime.calls.length, 1);
    assertNoMarkers(s.runtime.calls[0].prompt, [MARK_MAIN, MARK_ALT]);

    const next = await open();
    await mutateWorkFile(s.root, continuationId, work => { reviewOf(work, other.reviewId).summary = 'S02'; });
    const stale = await dispatchScene(s.call, next);
    assert.equal(stale.code, 'stage_trial_bind_stale');
    assert.equal(stale.requestsSent, false);
    assert.equal(s.runtime.calls.length, 1);
  });
}
