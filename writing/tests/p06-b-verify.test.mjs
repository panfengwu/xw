/**
 * 并行 06 B 线：verifyBoundActionRecord 的独立单测。
 *
 * 只导入分线自测编译到专属临时 dist 的新模块 ../dist/application/verified-trial-actions.js
 * 与既有 046b 模块；只用合成编号、合成工作记录与临时项目，不读真实 profile、真实作品、
 * 凭据或外部服务，不调用真实模型。
 *
 * 口径：
 * - 输入是已通过绑定/来源检查的内存值：本函数不读盘、不重算正文哈希、不按人展开。
 * - source 精确匹配同一任务、接点、冻结稿、审核与那张真实卡；同版另一张卡不是这张卡。
 * - 双缺省且无同版冲突 -> unknown（不调 hasher）；单侧缺 / 坏结构 / 摘要不一致 / 同版冲突
 *   分别返回原 readTrialActionsForBind 的固定码与固定句；合法记录只调一次 hasher 且返回深副本。
 * - 失败只含 {ok:false, code, message}，不泄漏原文、姓名、路径或原生异常。
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { verifyBoundActionRecord } from '../dist/application/verified-trial-actions.js';
import { WritingService } from '../dist/application/writing-service.js';
import {
  stageTrialPreviewVersionId,
  TRIAL_PREVIEW_CANCEL_LABEL,
} from '../dist/domain/continuation.js';
import { projectTrialActions } from '../dist/domain/trial-actions.js';
import {
  P01, P03, P04, ROOM, createProject, readWorkFile,
} from './support/trial-inflight-fixture.mjs';
import {
  SILENT, begin, createManualStageHost, mixed, participants,
} from './support/p05-a-host.mjs';

/* ------------------------------------------------------------------ */
/* 独立期望计算与合成夹具                                              */
/* ------------------------------------------------------------------ */

const sha256Hex = text => createHash('sha256').update(text, 'utf8').digest('hex');
const shaText = text => `sha256:${sha256Hex(text)}`;

/** 按共用契约独立写出校验串公式，不复用被测模块的 payload 函数。 */
const actionsPayload = (versionId, record) => JSON.stringify([
  'stage-trial-actions-v1',
  versionId,
  record.entries.map(entry => [
    entry.actor,
    entry.text,
    entry.saw.map(seen => [seen.holder, seen.fragment, seen.recognizedFrom ?? null]),
  ]),
]);
const actionsDigest = (versionId, record) => shaText(actionsPayload(versionId, record));

const PROJECT_ID = 'p06-b-project';
const PROJECT_DIR = 'C:\\QA\\P06B\\synthetic-project';
const BRANCH_ID = 'main';
const PREDECESSOR = { chapterId: 'chapter-01', revisionId: 'revision-01', order: 1 };
const CONT_ID = 'p06-b-cont';
const DRAFT_TEXT = '甲推开木门，把伞放在门边。乙合上窗。';
const DRAFT_SHA = shaText(DRAFT_TEXT);

/** 两个动作、两个所见（一匿名一认源），用来证明整版摘要包含全部条目。 */
const RECORD_A = {
  version: 1,
  entries: [
    {
      actor: 'P01',
      text: '甲推开木门',
      saw: [
        { holder: 'P03', fragment: '推开木门' },
        { holder: 'P04', fragment: '推开木门', recognizedFrom: 'P01' },
      ],
    },
    { actor: 'P02', text: '乙合上窗', saw: [] },
  ],
};

/** 另一份动作记录：与 RECORD_A 不同，用于同文异审与异版增卡。 */
const RECORD_B = {
  version: 1,
  entries: [
    { actor: 'P01', text: '甲又敲了一下桌面', saw: [{ holder: 'P03', fragment: '敲了一下桌面' }] },
  ],
};

/** 同文两项保留两行，且含旁人的动作；验证整版记录原样返回、不按同字去重。 */
const RECORD_DUP = {
  version: 1,
  entries: [
    { actor: 'P01', text: '甲推开木门', saw: [] },
    { actor: 'P01', text: '甲推开木门', saw: [] },
    { actor: 'P02', text: '乙合上窗', saw: [{ holder: 'P01', fragment: '乙合上窗' }] },
  ],
};

/** 合成一份自洽的源工作记录与来源标识：任务、接点、冻结稿、审核、卡、trialSource、摘要齐全。 */
function baseFixture(record = RECORD_A, {
  draftId = 'draft-b1',
  reviewId = 'review-b1',
  previewId = 'preview-b1',
} = {}) {
  const recordCopy = structuredClone(record);
  const identity = {
    projectId: PROJECT_ID,
    projectDir: PROJECT_DIR,
    branchId: BRANCH_ID,
    predecessor: { ...PREDECESSOR },
    sourceContinuationId: CONT_ID,
    draftId,
    draftTextSha256: DRAFT_SHA,
    reviewId,
  };
  const versionId = stageTrialPreviewVersionId(identity);
  const trialSource = {
    kind: 'stage-trial-preview',
    version: 1,
    versionId,
    projectId: PROJECT_ID,
    projectDir: PROJECT_DIR,
    branchId: BRANCH_ID,
    predecessor: { ...PREDECESSOR },
    sourceContinuationId: CONT_ID,
    previewId,
    draftId,
    draftTextSha256: DRAFT_SHA,
    reviewId,
  };
  const digest = actionsDigest(versionId, recordCopy);
  const work = {
    version: 1,
    continuation: {
      continuationId: CONT_ID,
      projectId: PROJECT_ID,
      projectDir: PROJECT_DIR,
      branchId: BRANCH_ID,
      branchTitle: '主线',
      predecessor: {
        ...PREDECESSOR,
        title: '第一章',
        file: '正文/第1章.md',
        textSha256: shaText('第一章正文。'),
      },
      createdAt: '2026-01-01T00:00:00.000Z',
      status: 'open',
    },
    drafts: [{
      draftId,
      continuationId: CONT_ID,
      version: 1,
      text: DRAFT_TEXT,
      textSha256: DRAFT_SHA,
      frozenAt: '2026-01-01T00:00:01.000Z',
    }],
    reviews: [{
      reviewId,
      draftId,
      draftTextSha256: DRAFT_SHA,
      verdict: 'pass',
      summary: '同版通过。',
      findings: [],
      reviewedAt: '2026-01-01T00:00:02.000Z',
      trialActions: structuredClone(recordCopy),
    }],
    previews: [{
      previewId,
      draftId,
      draftTextSha256: DRAFT_SHA,
      reviewId,
      deliveredAt: '2026-01-01T00:00:03.000Z',
      sessionId: 'p06-b-session',
      trialSource: structuredClone(trialSource),
      trialActionsSha256: digest,
    }],
  };
  return {
    work,
    source: structuredClone(trialSource),
    versionId,
    digest,
    record: recordCopy,
    draftId,
    reviewId,
    previewId,
  };
}

/** 在同一 versionId 下追加另一张真实卡（previewId 不进 versionId；同版双卡共享摘要）。 */
function addSiblingCard(fixture, {
  previewId = 'preview-b2',
  sha = fixture.digest,
  omitSha = false,
  withActions = false,
} = {}) {
  const card = structuredClone(fixture.work.previews[0]);
  card.previewId = previewId;
  card.trialSource = { ...structuredClone(card.trialSource), previewId };
  if (withActions) {
    card.trialActions = structuredClone(fixture.record);
  }
  if (omitSha) {
    delete card.trialActionsSha256;
  } else {
    card.trialActionsSha256 = sha;
  }
  fixture.work.previews.push(card);
  return card;
}

/** 在同一冻结稿上追加另一版审核与卡（versionId 因 reviewId 不同而不同）。 */
function addOtherVersion(fixture, record = RECORD_B, {
  reviewId = 'review-b2',
  previewId = 'preview-b3',
} = {}) {
  const recordCopy = structuredClone(record);
  const identity = {
    projectId: PROJECT_ID,
    projectDir: PROJECT_DIR,
    branchId: BRANCH_ID,
    predecessor: { ...PREDECESSOR },
    sourceContinuationId: CONT_ID,
    draftId: fixture.draftId,
    draftTextSha256: DRAFT_SHA,
    reviewId,
  };
  const versionId = stageTrialPreviewVersionId(identity);
  const digest = actionsDigest(versionId, recordCopy);
  const trialSource = {
    kind: 'stage-trial-preview',
    version: 1,
    versionId,
    projectId: PROJECT_ID,
    projectDir: PROJECT_DIR,
    branchId: BRANCH_ID,
    predecessor: { ...PREDECESSOR },
    sourceContinuationId: CONT_ID,
    previewId,
    draftId: fixture.draftId,
    draftTextSha256: DRAFT_SHA,
    reviewId,
  };
  fixture.work.reviews.push({
    reviewId,
    draftId: fixture.draftId,
    draftTextSha256: DRAFT_SHA,
    verdict: 'pass',
    summary: '同文另审。',
    findings: [],
    reviewedAt: '2026-01-01T00:00:04.000Z',
    trialActions: structuredClone(recordCopy),
  });
  fixture.work.previews.push({
    previewId,
    draftId: fixture.draftId,
    draftTextSha256: DRAFT_SHA,
    reviewId,
    deliveredAt: '2026-01-01T00:00:05.000Z',
    sessionId: 'p06-b-session',
    trialSource: structuredClone(trialSource),
    trialActionsSha256: digest,
  });
  return {
    versionId,
    digest,
    trialSource: structuredClone(trialSource),
    record: recordCopy,
    reviewId,
    previewId,
  };
}

/** 记录调用次数与校验串的哈希替身；默认返回期望摘要，可注入异常行为。 */
function recordingHasher(digest) {
  const payloads = [];
  return {
    get calls() { return payloads.length; },
    payloads,
    async sha256(text) {
      payloads.push(text);
      return digest;
    },
  };
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  Object.freeze(value);
  for (const key of Object.keys(value)) deepFreeze(value[key]);
  return value;
}

const LEAK_MARKERS = [
  'P06B', 'synthetic-project', '甲推开木门', '推开木门', '甲又敲了一下桌面', '敲了一下桌面', '乙合上窗',
  'p06-b-cont', 'draft-b1', 'review-b1', 'preview-b1', 'other-', 'CANARY',
];

function assertNoLeak(result, label = '') {
  const text = JSON.stringify(result);
  for (const marker of LEAK_MARKERS) {
    assert.equal(text.includes(marker), false, `${label}: 不得回显 ${marker}`);
  }
  assert.equal(text.includes('C:\\\\'), false, `${label}: 不得含路径`);
}

function assertRecorded(result, expected, label = '') {
  assert.equal(result?.ok, true, `${label}: 应成功：${JSON.stringify(result)}`);
  assert.equal(result.kind, 'recorded', label);
  assert.deepEqual(Object.keys(result).sort(), ['digest', 'kind', 'ok', 'record'], `${label}: 成功形状`);
  assert.equal(result.digest, expected.digest, `${label}: 实际摘要`);
  assert.deepEqual(result.record, expected.record, `${label}: 记录值`);
}

function assertUnknown(result, label = '') {
  assert.equal(result?.ok, true, `${label}: 双缺省应成功：${JSON.stringify(result)}`);
  assert.equal(result.kind, 'unknown', label);
  assert.deepEqual(Object.keys(result).sort(), ['kind', 'ok'], `${label}: 成功形状`);
}

function assertFailure(result, code, label = '') {
  assert.equal(result?.ok, false, `${label}: 应失败：${JSON.stringify(result)}`);
  assert.equal(result.code, code, `${label}: 错误码`);
  assert.deepEqual(Object.keys(result).sort(), ['code', 'message', 'ok'], `${label}: 失败只含固定 code/message`);
  assert.equal(typeof result.message, 'string', `${label}: message 应为字符串`);
  assert.ok(result.message.length > 0, `${label}: message 不应为空`);
  return result;
}

/* ------------------------------------------------------------------ */
/* B01 · 真实临时项目：真实审核/预览对照 + 同文异审 unknown 不漂移      */
/* ------------------------------------------------------------------ */

test('B01 真实临时项目：真实审核/预览生成的动作记录按版核对，摘要一次且与 046b 冷读逐字一致', async t => {
  const fixture = await createProject(t, { title: '并行06-B1' });
  const root = fixture.root;
  const h = createManualStageHost(t, {
    root,
    responses: { [P01]: mixed('X11', 'A32-A33'), [P03]: SILENT, [P04]: SILENT },
  });

  const continuationId = await begin(h.call);
  const opened = await h.call('writing_actor_stage', {
    action: 'open',
    continuationId,
    scene: { location: ROOM, participants: participants([P01, P03, P04]) },
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const sceneId = opened.scene.sceneId;

  const dispatched = await h.call('writing_actor_stage', { action: 'dispatch', sceneId, wake: [P01] });
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const candidate = dispatched.rows.find(row => row.actor === P01)?.candidate;
  assert.ok(candidate, `缺少 P01 候选：${JSON.stringify(dispatched.rows)}`);
  const selected = await h.call('writing_actor_stage', {
    action: 'select', sceneId, candidateIds: [candidate.candidateId],
  });
  assert.equal(selected.ok, true, JSON.stringify(selected));

  const next = await h.call('writing_actor_stage', {
    action: 'next',
    sceneId,
    views: [
      {
        fromCandidateId: candidate.candidateId,
        toHolder: P03,
        fragment: 'X11',
        basis: 'P03 听见 P01 发言',
        channel: 'heard',
        recognizedFrom: P01,
      },
      {
        fromCandidateId: candidate.candidateId,
        toHolder: P04,
        fragment: 'A32',
        basis: 'P04 看见 P01 伸手',
        channel: 'saw',
        recognizedFrom: P01,
      },
    ],
    wake: [P03, P04],
  });
  assert.equal(next.ok, true, JSON.stringify(next));
  assert.equal(Array.isArray(next.actionChoices), true, `next 应给出动作引用：${JSON.stringify(next)}`);
  const choice = next.actionChoices.find(item => item.selectedIndex === 0);
  assert.ok(choice, `缺少动作引用：${JSON.stringify(next.actionChoices)}`);
  const viewChoice = choice.saw.find(item => item.viewIndex === 1);
  assert.ok(viewChoice, `缺少所见引用：${JSON.stringify(choice.saw)}`);

  const draft = await h.call('writing_draft', {
    continuationId,
    text: 'P01说：“X11。”\nP01伸手去够 A32-A33。\n',
    speechRetentions: [{ speechRef: next.speechRef, relation: 'keep' }],
  });
  assert.equal(draft.ok, true, JSON.stringify(draft));
  const reviewed = await h.call('writing_review', {
    continuationId,
    draftId: draft.draftId,
    verdict: 'pass',
    summary: '同版回读通过。',
    findings: [],
    actionRetentions: [{ actionRef: choice.actionRef, sawRefs: [viewChoice.sawRef] }],
  });
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  const first = await h.call('writing_preview', { continuationId, draftId: draft.draftId });
  assert.equal(first.ok, true, JSON.stringify(first));

  // 真实绑定指定这张卡，之后用 046b 冷读与本次按版核对对照。
  h.host.answerQueue.push(request => {
    const question = request.questions[0];
    assert.equal(question.id, 'trial-preview-bind');
    const usable = question.options.filter(option => option.label !== TRIAL_PREVIEW_CANCEL_LABEL);
    const option = usable.find(item => item.label.includes(`卡尾${first.previewId.slice(-6)}`)) ?? usable[0];
    assert.ok(option, `没有可用的绑定选项：${JSON.stringify(question.options)}`);
    return { selected: [option.label] };
  });
  const binding = await h.call('writing_trial_bind', {}, { callId: 'p06-b-real-bind' });
  assert.equal(binding.ok, true, JSON.stringify(binding));

  const work = await readWorkFile(root, continuationId);
  const storedPreview = work.previews.find(item => item.previewId === first.previewId);
  assert.ok(storedPreview?.trialSource, '真实试读卡应带 trialSource');
  assert.equal(Object.hasOwn(storedPreview, 'trialActions'), false, '试读卡只存摘要，不存整表');
  const source = storedPreview.trialSource;
  const storedReview = work.reviews.find(item => item.reviewId === reviewed.reviewId);
  assert.ok(storedReview?.trialActions, '真实审核应带动作记录');
  const recorded = storedReview.trialActions;
  assert.equal(storedPreview.trialActionsSha256, actionsDigest(source.versionId, recorded));

  const expectedDigest = actionsDigest(source.versionId, recorded);
  const hasher = recordingHasher(expectedDigest);
  const result = await verifyBoundActionRecord(work, source, hasher);
  assertRecorded(result, { digest: expectedDigest, record: recorded }, 'B01-recorded');
  assert.equal(hasher.calls, 1, '合法记录只算一次');
  assert.equal(hasher.payloads[0], actionsPayload(source.versionId, recorded), '校验串按契约公式');

  // 与 046b 原冷读逐字对照：did/saw 必须完全一致。
  const service = new WritingService({
    author: {},
    clock: fixture.backend.clock,
    ids: fixture.backend.ids,
    hasher: fixture.backend.hasher,
  }, { stageTrialOnly: true });
  const ctx = { sessionId: 'p06-b-cold-reader', workspace: fixture.backend.workspace };
  assert.deepEqual(projectTrialActions(result.record, P01), { did: [{ text: 'A32-A33' }], saw: [] });
  assert.deepEqual(projectTrialActions(result.record, P04), {
    did: [],
    saw: [{ fragment: 'A32', recognizedFrom: P01 }],
  });
  for (const actor of [P01, P03, P04]) {
    const cold = await service.readStageTrialActorActions(ctx, { trialTaskId: binding.trialTaskId, actor });
    assert.equal(cold.ok, true, `${actor}: 046b 冷读应成功：${JSON.stringify(cold)}`);
    assert.equal(cold.actionStatus, 'recorded', actor);
    const projection = projectTrialActions(result.record, actor);
    assert.deepEqual(cold.did, projection.did, `${actor}: did 与 046b 冷读逐字一致`);
    assert.deepEqual(cold.saw, projection.saw, `${actor}: saw 与 046b 冷读逐字一致`);
  }

  // 同稿重审但不选动作：新审核/新版本无记录；本函数必须 unknown 且不调 hasher，旧版不漂移。
  const reviewed2 = await h.call('writing_review', {
    continuationId,
    draftId: draft.draftId,
    verdict: 'pass',
    summary: '同文重审不选动作。',
    findings: [],
  });
  assert.equal(reviewed2.ok, true, JSON.stringify(reviewed2));
  const second = await h.call('writing_preview', { continuationId, draftId: draft.draftId });
  assert.equal(second.ok, true, JSON.stringify(second));
  const work2 = await readWorkFile(root, continuationId);
  const secondReview = work2.reviews.find(item => item.reviewId === reviewed2.reviewId);
  const secondPreview = work2.previews.find(item => item.previewId === second.previewId);
  assert.ok(secondReview && secondPreview?.trialSource, '第二版应有审核与带来源的卡');
  assert.equal(Object.hasOwn(secondReview, 'trialActions'), false);
  assert.equal(Object.hasOwn(secondPreview, 'trialActionsSha256'), false);

  const unknownHasher = recordingHasher(`sha256:${'0'.repeat(64)}`);
  const unknown = await verifyBoundActionRecord(work2, secondPreview.trialSource, unknownHasher);
  assertUnknown(unknown, 'B01-同文异审-unknown');
  assert.equal(unknownHasher.calls, 0, '双缺省不额外算摘要');

  const oldHasher = recordingHasher(expectedDigest);
  const still = await verifyBoundActionRecord(work2, source, oldHasher);
  assertRecorded(still, { digest: expectedDigest, record: recorded }, 'B01-旧版不漂移');
  assert.equal(oldHasher.calls, 1, '旧版仍只算一次');

  // 旧绑定仍按原审核读，不跟新审漂移。
  const coldAfter = await service.readStageTrialActorActions(ctx, { trialTaskId: binding.trialTaskId, actor: P04 });
  assert.equal(coldAfter.ok, true, JSON.stringify(coldAfter));
  assert.deepEqual(coldAfter.saw, [{ fragment: 'A32', recognizedFrom: P01 }]);
});

/* ------------------------------------------------------------------ */
/* B02 · 同版双卡共享摘要；异版增卡不漂移                              */
/* ------------------------------------------------------------------ */

test('B02 同版双卡共享摘要；异版新增审核与卡不漂移，各版只取自己的记录与摘要', async () => {
  const fixture = baseFixture();
  addSiblingCard(fixture, { previewId: 'preview-b2' });
  const other = addOtherVersion(fixture, RECORD_B, { reviewId: 'review-b2', previewId: 'preview-b3' });
  assert.equal(fixture.work.previews.length, 3);
  assert.equal(fixture.work.reviews.length, 2);
  assert.notEqual(other.versionId, fixture.versionId, '同文异审必须得到不同 versionId');
  assert.notDeepEqual(other.record, fixture.record);

  const hasher = recordingHasher(fixture.digest);
  const result = await verifyBoundActionRecord(fixture.work, fixture.source, hasher);
  assertRecorded(result, fixture, 'B02-选中版');
  assert.equal(hasher.calls, 1, '同版双卡与异版增卡不增加摘要次数');
  assert.equal(hasher.payloads[0], actionsPayload(fixture.versionId, fixture.record));

  // 抽选另一版本：只取它自己的审核记录与它自己的 versionId 摘要，不受选中版影响。
  const hasherB = recordingHasher(other.digest);
  const resultB = await verifyBoundActionRecord(fixture.work, other.trialSource, hasherB);
  assertRecorded(resultB, { digest: other.digest, record: other.record }, 'B02-另一版');
  assert.equal(hasherB.calls, 1);
  assert.equal(hasherB.payloads[0], actionsPayload(other.versionId, other.record));
});

/* ------------------------------------------------------------------ */
/* B03 · 同版另卡摘要冲突、缺摘要或夹带动作字段：整场拒绝              */
/* ------------------------------------------------------------------ */

test('B03 同版另卡摘要冲突、缺摘要或夹带动作字段：选中卡本身正确也整场拒绝', async () => {
  const cases = [
    ['另一张同版卡摘要不同', f => addSiblingCard(f, { previewId: 'preview-b2', sha: `sha256:${'b'.repeat(64)}` })],
    ['另一张同版卡缺摘要', f => addSiblingCard(f, { previewId: 'preview-b2', omitSha: true })],
    ['另一张同版卡夹带 trialActions', f => addSiblingCard(f, { previewId: 'preview-b2', withActions: true })],
    ['另一张同版卡摘要不是合法 sha', f => addSiblingCard(f, { previewId: 'preview-b2', sha: 'sha256:not-hex' })],
  ];
  for (const [label, setup] of cases) {
    const fixture = baseFixture();
    setup(fixture);
    const snapshot = structuredClone(fixture.work);
    const hasher = recordingHasher(fixture.digest);
    const result = await verifyBoundActionRecord(fixture.work, fixture.source, hasher);
    assertFailure(result, 'stage_trial_actor_actions_card_conflict', label);
    assertNoLeak(result, label);
    assert.equal(hasher.calls, 1, `${label}: 与原实现一致，先算一次摘要再核同版卡`);
    assert.deepEqual(fixture.work, snapshot, `${label}: 不改入参`);
  }
});

/* ------------------------------------------------------------------ */
/* B04 · 同文异审：只取 source 指定审核，旧版不漂移                    */
/* ------------------------------------------------------------------ */

test('B04 同文异审：source 指定的审核决定动作记录；旧版绑定不随新审漂移', async () => {
  const fixture = baseFixture(RECORD_A);
  const other = addOtherVersion(fixture, RECORD_B, { reviewId: 'review-b2', previewId: 'preview-b2' });
  assert.equal(fixture.work.reviews.length, 2);
  assert.equal(fixture.work.previews.length, 2);
  assert.equal(
    fixture.work.reviews[0].draftTextSha256,
    fixture.work.reviews[1].draftTextSha256,
    '两审必须同文',
  );
  assert.notEqual(other.versionId, fixture.versionId);

  const hasherV1 = recordingHasher(fixture.digest);
  const v1 = await verifyBoundActionRecord(fixture.work, fixture.source, hasherV1);
  assertRecorded(v1, fixture, 'B04-v1');
  assert.equal(hasherV1.calls, 1);

  const hasherV2 = recordingHasher(other.digest);
  const v2 = await verifyBoundActionRecord(fixture.work, other.trialSource, hasherV2);
  assertRecorded(v2, { digest: other.digest, record: other.record }, 'B04-v2');
  assert.equal(hasherV2.calls, 1);

  // source 仍指向旧版：另一版后加的卡与摘要都不应影响旧版。
  const stable = await verifyBoundActionRecord(fixture.work, fixture.source, recordingHasher(fixture.digest));
  assertRecorded(stable, fixture, 'B04-v1-稳定');

  // 卡上的 trialSource 若被改成另一审，身份不符直接拒绝，不换用另一版记录。
  const tampered = structuredClone(fixture.work);
  const card = tampered.previews.find(item => item.previewId === 'preview-b1');
  assert.ok(card, '应存在原卡');
  card.trialSource.reviewId = 'review-b2';
  const hasherBad = recordingHasher(fixture.digest);
  const bad = await verifyBoundActionRecord(tampered, fixture.source, hasherBad);
  assertFailure(bad, 'stage_trial_actor_actions_card_conflict', 'B04-卡上审号与目标不符');
  assertNoLeak(bad);
  assert.equal(hasherBad.calls, 0, '身份不符在算摘要前拒绝');
});

/* ------------------------------------------------------------------ */
/* B05 · 同号冲突与原卡缺失：不取第一条、不换同版另一张卡              */
/* ------------------------------------------------------------------ */

test('B05 同号冲突与原卡缺失：选中稿/审核/卡必须唯一，且绝不换用同版另一张卡', async () => {
  const cases = [
    ['同号稿：两份 draftId 相同', f => { f.work.drafts.push(structuredClone(f.work.drafts[0])); }],
    ['同号审：两份 reviewId 相同', f => { f.work.reviews.push(structuredClone(f.work.reviews[0])); }],
    ['同号卡：两份 previewId 相同', f => { f.work.previews.push(structuredClone(f.work.previews[0])); }],
    ['原稿缺失', f => { f.work.drafts = []; }],
    ['原审核缺失', f => { f.work.reviews = []; }],
    ['原卡缺失', f => { f.work.previews = []; }],
    ['原卡缺失但同版另一张卡仍在：不得换卡沿用', f => {
      addSiblingCard(f, { previewId: 'preview-b2' });
      f.work.previews = f.work.previews.filter(item => item.previewId !== 'preview-b1');
      assert.equal(f.work.previews.length, 1);
      assert.equal(f.work.previews[0].previewId, 'preview-b2');
    }],
    ['source.previewId 指向不存在的卡', f => { f.source.previewId = 'preview-missing'; }],
  ];
  for (const [label, mutate] of cases) {
    const fixture = baseFixture();
    mutate(fixture);
    const hasher = recordingHasher(fixture.digest);
    const result = await verifyBoundActionRecord(fixture.work, fixture.source, hasher);
    assertFailure(result, 'stage_trial_actor_actions_card_conflict', label);
    assertNoLeak(result, label);
    assert.equal(hasher.calls, 0, `${label}: 定位失败不散列`);
  }
});

/* ------------------------------------------------------------------ */
/* B06 · 双缺省 unknown、单侧缺、错摘要、坏摘要格式                    */
/* ------------------------------------------------------------------ */

test('B06 双缺省为 unknown；单侧缺、错摘要与坏摘要格式各自固定失败', async () => {
  // 双缺省且无同版冲突 -> unknown，不触哈希。
  {
    const fixture = baseFixture();
    delete fixture.work.reviews[0].trialActions;
    delete fixture.work.previews[0].trialActionsSha256;
    const hasher = recordingHasher(`sha256:${'0'.repeat(64)}`);
    const result = await verifyBoundActionRecord(fixture.work, fixture.source, hasher);
    assertUnknown(result, '双缺省');
    assert.equal(hasher.calls, 0, '双缺省不额外算摘要');
  }

  // 双缺省但同版另一张卡有动作 -> 同版冲突，不当作没有记录；仍不触哈希。
  {
    const fixture = baseFixture();
    delete fixture.work.reviews[0].trialActions;
    delete fixture.work.previews[0].trialActionsSha256;
    addSiblingCard(fixture, { previewId: 'preview-b2', sha: fixture.digest });
    const hasher = recordingHasher(fixture.digest);
    const result = await verifyBoundActionRecord(fixture.work, fixture.source, hasher);
    assertFailure(result, 'stage_trial_actor_actions_card_conflict', '双缺省但同版卡有摘要');
    assertNoLeak(result);
    assert.equal(hasher.calls, 0, '双缺省冲突也不额外算摘要');
  }

  // 单侧缺两个方向 -> partial，不散列。
  for (const [label, mutate] of [
    ['审核无记录、卡有摘要', f => { delete f.work.reviews[0].trialActions; }],
    ['审核有记录、卡无摘要', f => { delete f.work.previews[0].trialActionsSha256; }],
  ]) {
    const fixture = baseFixture();
    mutate(fixture);
    const hasher = recordingHasher(fixture.digest);
    const result = await verifyBoundActionRecord(fixture.work, fixture.source, hasher);
    assertFailure(result, 'stage_trial_actor_actions_partial', label);
    assertNoLeak(result, label);
    assert.equal(hasher.calls, 0, `${label}: 单侧缺不散列`);
  }

  // 选中卡保存的摘要与真实计算不一致 -> checksum_mismatch，仍只算一次。
  {
    const fixture = baseFixture();
    fixture.work.previews[0].trialActionsSha256 = `sha256:${'c'.repeat(64)}`;
    const hasher = recordingHasher(fixture.digest);
    const result = await verifyBoundActionRecord(fixture.work, fixture.source, hasher);
    assertFailure(result, 'stage_trial_actor_actions_checksum_mismatch', '错摘要');
    assertNoLeak(result);
    assert.equal(hasher.calls, 1);
    assert.equal(hasher.payloads[0], actionsPayload(fixture.versionId, fixture.record));
  }

  // 摘要格式不合法 -> invalid，不散列。
  {
    const fixture = baseFixture();
    fixture.work.previews[0].trialActionsSha256 = 'sha256:not-hex';
    const hasher = recordingHasher(fixture.digest);
    const result = await verifyBoundActionRecord(fixture.work, fixture.source, hasher);
    assertFailure(result, 'stage_trial_actor_actions_invalid', '摘要格式坏');
    assertNoLeak(result);
    assert.equal(hasher.calls, 0);
  }

  // 审核夹带校验值 / 试读卡夹带动作字段 -> invalid。
  for (const [label, mutate] of [
    ['审核夹带 trialActionsSha256', f => { f.work.reviews[0].trialActionsSha256 = f.digest; }],
    ['试读卡夹带 trialActions', f => { f.work.previews[0].trialActions = structuredClone(f.record); }],
  ]) {
    const fixture = baseFixture();
    mutate(fixture);
    const hasher = recordingHasher(fixture.digest);
    const result = await verifyBoundActionRecord(fixture.work, fixture.source, hasher);
    assertFailure(result, 'stage_trial_actor_actions_invalid', label);
    assertNoLeak(result, label);
    assert.equal(hasher.calls, 0, `${label}: 坏字段不散列`);
  }
});

/* ------------------------------------------------------------------ */
/* B07 · 坏动作记录整份拒绝，不跳过坏行                                */
/* ------------------------------------------------------------------ */

test('B07 坏动作记录整份拒绝：额外字段、空条目、非连续片段、错认源与超限都不降级成无项', async () => {
  const cases = [
    ['记录整体换成数组', f => { f.work.reviews[0].trialActions = []; }],
    ['记录夹带额外顶层字段', f => { f.work.reviews[0].trialActions.extra = true; }],
    ['版本号不是 1', f => { f.work.reviews[0].trialActions.version = 2; }],
    ['条目为空数组', f => { f.work.reviews[0].trialActions.entries = []; }],
    ['条目不是数组', f => { f.work.reviews[0].trialActions.entries = {}; }],
    ['条目超过 8 项', f => {
      f.work.reviews[0].trialActions.entries = Array.from(
        { length: 9 },
        () => ({ actor: 'P01', text: '甲推开木门', saw: [] }),
      );
    }],
    ['条目夹带额外字段', f => { f.work.reviews[0].trialActions.entries[0].extra = 1; }],
    ['条目不是对象', f => { f.work.reviews[0].trialActions.entries[0] = 'x'; }],
    ['姓名带首尾空白', f => { f.work.reviews[0].trialActions.entries[0].actor = ' P01'; }],
    ['动作文本只有空白', f => { f.work.reviews[0].trialActions.entries[0].text = '   '; }],
    ['动作文本超过 600 单元', f => { f.work.reviews[0].trialActions.entries[1].text = '乙'.repeat(601); }],
    ['所见片段不是原动作连续子串', f => { f.work.reviews[0].trialActions.entries[0].saw[0].fragment = '不存在片段'; }],
    ['认源写成错人', f => { f.work.reviews[0].trialActions.entries[0].saw[1].recognizedFrom = 'P02'; }],
    ['所见持有人是本动作本人', f => { f.work.reviews[0].trialActions.entries[0].saw[0].holder = 'P01'; }],
    ['同一动作内重复持有人', f => { f.work.reviews[0].trialActions.entries[0].saw[1].holder = 'P03'; }],
    ['所见夹带额外字段', f => { f.work.reviews[0].trialActions.entries[0].saw[0].extra = 1; }],
    ['所见不是数组', f => { f.work.reviews[0].trialActions.entries[0].saw = null; }],
    ['单条动作所见超过 8 项', f => {
      f.work.reviews[0].trialActions.entries = [{
        actor: 'P01',
        text: '甲推开木门',
        saw: Array.from({ length: 9 }, (_, index) => ({ holder: `H${String(index)}`, fragment: '推开木门' })),
      }];
    }],
    ['全记录所见合计超过 8 项', f => {
      f.work.reviews[0].trialActions.entries = [
        {
          actor: 'P01',
          text: '甲推开木门',
          saw: Array.from({ length: 5 }, (_, index) => ({ holder: `A${String(index)}`, fragment: '推开木门' })),
        },
        {
          actor: 'P02',
          text: '乙合上窗',
          saw: Array.from({ length: 4 }, (_, index) => ({ holder: `B${String(index)}`, fragment: '乙合上窗' })),
        },
      ];
    }],
  ];
  for (const [label, mutate] of cases) {
    const fixture = baseFixture();
    mutate(fixture);
    const hasher = recordingHasher(fixture.digest);
    const result = await verifyBoundActionRecord(fixture.work, fixture.source, hasher);
    assertFailure(result, 'stage_trial_actor_actions_invalid', label);
    assertNoLeak(result, label);
    assert.equal(hasher.calls, 0, `${label}: 坏记录不散列`);
  }
});

/* ------------------------------------------------------------------ */
/* B08 · 任务、接点、稿、审核、卡与 trialSource 身份不符               */
/* ------------------------------------------------------------------ */

test('B08 任务、接点、稿、审核、卡与 trialSource 不符：身份不唯一一律固定失败', async () => {
  const conflict = 'stage_trial_actor_actions_card_conflict';
  const invalid = 'stage_trial_actor_actions_invalid';
  const cases = [
    ['任务号不符', conflict, f => { f.work.continuation.continuationId = 'other-cont'; }],
    ['作品号不符', conflict, f => { f.work.continuation.projectId = 'other-project'; }],
    ['项目目录不符', conflict, f => { f.work.continuation.projectDir = 'C:\\QA\\other-dir'; }],
    ['支线不符', conflict, f => { f.work.continuation.branchId = 'other-branch'; }],
    ['前章号不符', conflict, f => { f.work.continuation.predecessor.chapterId = 'other-chapter'; }],
    ['前章版本不符', conflict, f => { f.work.continuation.predecessor.revisionId = 'other-revision'; }],
    ['前章次序不符', conflict, f => { f.work.continuation.predecessor.order = 2; }],
    ['原稿接续任务不符', conflict, f => { f.work.drafts[0].continuationId = 'other-cont'; }],
    ['原稿哈希不符', conflict, f => { f.work.drafts[0].textSha256 = shaText('other-draft'); }],
    ['审核稿号不符', conflict, f => { f.work.reviews[0].draftId = 'other-draft'; }],
    ['审核稿哈希不符', conflict, f => { f.work.reviews[0].draftTextSha256 = shaText('other-draft'); }],
    ['卡稿号不符', conflict, f => { f.work.previews[0].draftId = 'other-draft'; }],
    ['卡稿哈希不符', conflict, f => { f.work.previews[0].draftTextSha256 = shaText('other-draft'); }],
    ['卡审号不符', conflict, f => { f.work.previews[0].reviewId = 'other-review'; }],
    ['卡 trialSource 缺失', conflict, f => { delete f.work.previews[0].trialSource; }],
    ['卡 trialSource 不是对象', conflict, f => { f.work.previews[0].trialSource = 'x'; }],
    ['卡 trialSource 版本号不符', conflict, f => { f.work.previews[0].trialSource.versionId = 'stage-trial-v1:other'; }],
    ['卡 trialSource 卡号不符', conflict, f => { f.work.previews[0].trialSource.previewId = 'preview-other'; }],
    ['卡 trialSource 稿号不符', conflict, f => { f.work.previews[0].trialSource.draftId = 'draft-other'; }],
    ['卡 trialSource 稿哈希不符', conflict, f => { f.work.previews[0].trialSource.draftTextSha256 = shaText('other-draft'); }],
    ['卡 trialSource 审号不符', conflict, f => { f.work.previews[0].trialSource.reviewId = 'review-other'; }],
    ['卡 trialSource 任务号不符', conflict, f => { f.work.previews[0].trialSource.sourceContinuationId = 'other-cont'; }],
    ['卡 trialSource 前章接点不符', conflict, f => { f.work.previews[0].trialSource.predecessor.order = 2; }],
    ['目标版本号与卡不符', conflict, f => { f.source.versionId = 'stage-trial-v1:other'; }],
    ['目标审号不存在', conflict, f => { f.source.reviewId = 'review-missing'; }],
    ['目标稿号不存在', conflict, f => { f.source.draftId = 'draft-missing'; }],
    ['工作记录为 null', invalid, f => { f.work = null; }],
    ['来源为 null', invalid, f => { f.source = null; }],
    ['工作记录缺接续任务', invalid, f => { f.work.continuation = null; }],
    ['工作记录卡列表不是数组', invalid, f => { f.work.previews = {}; }],
    ['来源缺前章接点', invalid, f => { delete f.source.predecessor; }],
    ['来源版本号为空', invalid, f => { f.source.versionId = ''; }],
    ['来源前章次序类型错', invalid, f => { f.source.predecessor.order = '1'; }],
  ];
  for (const [label, code, mutate] of cases) {
    const fixture = baseFixture();
    mutate(fixture);
    const hasher = recordingHasher(fixture.digest);
    const result = await verifyBoundActionRecord(fixture.work, fixture.source, hasher);
    assertFailure(result, code, label);
    assertNoLeak(result, label);
    assert.equal(hasher.calls, 0, `${label}: 身份/结构失败不散列`);
  }
});

/* ------------------------------------------------------------------ */
/* B09 · 哈希端口异常：固定安全失败，只调用一次                        */
/* ------------------------------------------------------------------ */

test('B09 哈希端口异常：抛错、拒绝、非字符串与缺端口都固定安全失败；未知不触端口', async () => {
  let syncCalls = 0;
  const syncHasher = { sha256() { syncCalls += 1; throw new Error('CANARY_SYNC'); } };
  let rejectCalls = 0;
  const rejectHasher = { async sha256() { rejectCalls += 1; throw new Error('CANARY_ASYNC'); } };
  let objectCalls = 0;
  const objectHasher = { async sha256() { objectCalls += 1; return { hash: 'CANARY_OBJECT' }; } };
  let wrongCalls = 0;
  const wrongHasher = { async sha256() { wrongCalls += 1; return shaText('CANARY_WRONG'); } };
  const cases = [
    ['同步抛错', syncHasher, 'stage_trial_actor_actions_source_unavailable', () => syncCalls, 1],
    ['异步拒绝', rejectHasher, 'stage_trial_actor_actions_source_unavailable', () => rejectCalls, 1],
    ['返回非字符串', objectHasher, 'stage_trial_actor_actions_source_unavailable', () => objectCalls, 1],
    ['缺少哈希方法', {}, 'stage_trial_actor_actions_source_unavailable', () => 0, 0],
    ['返回另一个合法摘要', wrongHasher, 'stage_trial_actor_actions_checksum_mismatch', () => wrongCalls, 1],
  ];
  for (const [label, hasher, expectedCode, calls, expectedCalls] of cases) {
    const fixture = baseFixture();
    const result = await verifyBoundActionRecord(fixture.work, fixture.source, hasher);
    assertFailure(result, expectedCode, label);
    const text = JSON.stringify(result);
    assert.equal(text.includes('CANARY'), false, `${label}: 不得回显原生异常或端口返回值`);
    assert.equal(text.includes('Error'), false, `${label}: 不得含异常名`);
    assert.equal(text.includes('C:\\\\'), false, `${label}: 不得含路径`);
    assert.equal(calls(), expectedCalls, `${label}: 不重试、不额外调用`);
  }

  // 未知双缺省不触哈希端口：端口即使会抛错也应原样返回 unknown。
  const fixture = baseFixture();
  delete fixture.work.reviews[0].trialActions;
  delete fixture.work.previews[0].trialActionsSha256;
  let untouched = 0;
  const result = await verifyBoundActionRecord(fixture.work, fixture.source, {
    sha256() { untouched += 1; throw new Error('CANARY_NEVER'); },
  });
  assertUnknown(result, '未知不触哈希端口');
  assert.equal(untouched, 0);
});

/* ------------------------------------------------------------------ */
/* B10 · 冻结输入与副本隔离                                            */
/* ------------------------------------------------------------------ */

test('B10 冻结输入与副本隔离：深冻结可核对，返回值独立可改且不影响记录，重复调用稳定', async () => {
  const fixture = baseFixture();
  const snapshot = structuredClone(fixture.work);
  deepFreeze(fixture.work);
  deepFreeze(fixture.source);
  assert.equal(Object.isFrozen(fixture.work), true);
  assert.equal(Object.isFrozen(fixture.work.reviews[0].trialActions), true);

  const hasher = recordingHasher(fixture.digest);
  const first = await verifyBoundActionRecord(fixture.work, fixture.source, hasher);
  assertRecorded(first, fixture, 'B10-冻结输入');
  assert.equal(hasher.calls, 1);
  assert.deepEqual(fixture.work, snapshot, '冻结输入不被改写');

  // 返回记录必须是独立深副本：每一层都不与工作记录共享引用。
  const stored = fixture.work.reviews[0].trialActions;
  assert.notEqual(first.record, stored);
  assert.notEqual(first.record.entries, stored.entries);
  assert.notEqual(first.record.entries[0], stored.entries[0]);
  assert.notEqual(first.record.entries[0].saw, stored.entries[0].saw);
  assert.notEqual(first.record.entries[0].saw[0], stored.entries[0].saw[0]);

  first.record.entries[0].text = 'CANARY_MUTATED_TEXT';
  first.record.entries[0].saw[0].fragment = 'CANARY_MUTATED_FRAGMENT';
  first.record.entries.push({ actor: 'P09', text: 'CANARY_EXTRA', saw: [] });
  assert.deepEqual(fixture.work, snapshot, '改返回值不影响工作记录');

  const second = await verifyBoundActionRecord(fixture.work, fixture.source, recordingHasher(fixture.digest));
  assertRecorded(second, fixture, 'B10-再次调用');
  assert.notEqual(second.record, first.record, '每次返回新副本');
  assert.deepEqual(second.record, fixture.record, '重复调用稳定');

  // 冻结的坏输入也安全失败，不抛异常、不散列。
  const badFixture = baseFixture();
  badFixture.work.previews[0].trialActionsSha256 = shaText('other-digest');
  deepFreeze(badFixture.work);
  deepFreeze(badFixture.source);
  const badHasher = recordingHasher(badFixture.digest);
  const bad = await verifyBoundActionRecord(badFixture.work, badFixture.source, badHasher);
  assertFailure(bad, 'stage_trial_actor_actions_checksum_mismatch', '冻结的错摘要');
  assertNoLeak(bad, '冻结的错摘要');
  assert.equal(badHasher.calls, 1);
});

/* ------------------------------------------------------------------ */
/* B11 · 整版原样保留：同文两项两行、顺序不变、不按人展开              */
/* ------------------------------------------------------------------ */

test('B11 整版原样保留：同文两项保留两行、原序不变，不按人投影或去重', async () => {
  const fixture = baseFixture(RECORD_DUP);
  const hasher = recordingHasher(fixture.digest);
  const result = await verifyBoundActionRecord(fixture.work, fixture.source, hasher);
  assertRecorded(result, fixture, 'B11-整版');
  assert.equal(hasher.calls, 1);
  assert.equal(hasher.payloads[0], actionsPayload(fixture.versionId, RECORD_DUP), '摘要覆盖整版条目');
  assert.equal(result.record.entries.length, 3, '整版条目都在，不按人裁掉');
  assert.deepEqual(result.record.entries.map(entry => entry.actor), ['P01', 'P01', 'P02'], '原序保留');
  assert.deepEqual(
    result.record.entries.filter(entry => entry.actor === 'P01').map(entry => entry.text),
    ['甲推开木门', '甲推开木门'],
    '同文两项保留两行，不按同字去重',
  );
  // 记录按整版返回；按人投影由调用方另行进行，不是本函数的职责。
  assert.deepEqual(projectTrialActions(result.record, P04), { did: [], saw: [] });
  assert.deepEqual(projectTrialActions(result.record, 'P01').did, [{ text: '甲推开木门' }, { text: '甲推开木门' }]);
  assert.equal(result.record.entries.length, 3, '投影不改变返回记录');
});
