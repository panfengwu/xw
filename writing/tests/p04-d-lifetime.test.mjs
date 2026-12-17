/**
 * 并行 04 · D 线（生命周期）：离线核对“拿的哪张卡和哪个版本、材料是否仍可冷读”。
 *
 * 只用合成编号、临时工作区、现有 dist、旧 support 与本组辅助 p04-d.mjs；
 * 不调用真实模型/演员/外部服务，不读真实作品、账号或工作树外数据。
 * 所有正例都先把读到的 work 解冻成只读原件；错配、损坏、重复号等异常只作用于
 * structuredClone 副本或临时项目内的可恢复文件，绝不改写旧件、dist 或任务附件。
 *
 * 本线只校对 work 内的原版/原卡与原有说听读口；磁盘上的原正式前章、作品索引当前版本、
 * 绑定文件快照与动作身份仍由 readStageTrialBind 等原入口重核，traceVersion 不替代它。
 */
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { WritingService } from '../dist/application/writing-service.js';
import { readStageTrialSpeechFromWork } from '../dist/domain/stage-speech.js';
import {
  CHAPTER_ONE,
  P01,
  P02,
  RAW_BODY_A,
  bindingPathOf,
  bindSingleProject,
  callerFor,
  createActorHost,
  createPreview,
  createProject,
  createVersion,
  digest,
  entriesA,
  entriesB,
  installSpeech,
  json,
  readWork,
  snapshot,
} from './support/bound-beat-fixture.mjs';
import { traceVersion } from './support/p04-d.mjs';

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

/** 结果必须是普通 JSON，且只有约定的两个字段；不得回显正文、路径、身份或版号。 */
function assertShape(result, expected, label, markers = []) {
  assert.deepEqual(result, expected, label);
  assert.equal(Object.getPrototypeOf(result), Object.prototype, `${label}: 应是普通对象`);
  assert.deepEqual(Object.keys(result).sort(), ['sameVersionCards', 'speechStatus'], `${label}: 只应有两字段`);
  assert.equal(Number.isSafeInteger(result.sameVersionCards), true, `${label}: 卡数应为安全整数`);
  assert.equal(typeof result.speechStatus, 'string', `${label}: 状态应为字符串`);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result, `${label}: 必须是普通 JSON`);
  const serialized = JSON.stringify(result);
  for (const marker of markers) {
    assert.equal(serialized.includes(marker), false, `${label}: 不得回显 ${marker}`);
  }
}

async function setup(t, responses = {}) {
  const fixture = await createProject(t);
  const { host, runtime } = createActorHost(t, fixture.root, { responses });
  const c = callerFor(host, fixture.root);
  return { fixture, host, runtime, c };
}

/** 冷启动一个只读服务，用真实磁盘重核绑定；与测试宿主分离，避免借用内存态。 */
function coldReader(fixture) {
  const service = new WritingService({
    author: fixture.author,
    clock: fixture.backend.clock,
    ids: fixture.backend.ids,
    hasher: fixture.backend.hasher,
  }, { stageTrialOnly: true });
  const ctx = { sessionId: 'p04-d-cold-read', workspace: fixture.backend.workspace };
  return trialTaskId => service.readStageTrialBind(ctx, { projectDir: '.', trialTaskId });
}

/* ------------------------------------------------------------------ */
/* 1. 同版双卡；合法无说听记录与有记录分开                             */
/* ------------------------------------------------------------------ */

test('0.2.45 D1 同版双卡与说听两态：只计合法同版卡，无记录与有记录分开', async t => {
  const { c } = await setup(t);
  const text = '同版双卡对照正文：甲把木牌放回原处，乙没有作声。\n';
  const version = await createPreview(c.call, text, { previews: 2 });
  const [A1, A2] = version.previewIds;
  const workNoSpeech = deepFreeze(await readWork(version.workPath));
  const previewA1 = workNoSpeech.previews.find(item => item.previewId === A1);
  const previewA2 = workNoSpeech.previews.find(item => item.previewId === A2);
  assert.ok(previewA1?.trialSource && previewA2?.trialSource, '两张卡都应带 trialSource');
  const V = previewA1.trialSource.versionId;
  assert.equal(previewA2.trialSource.versionId, V, '同稿同审的两张卡共用同一版本身份');
  const beforeNoSpeech = JSON.stringify(workNoSpeech);
  const markers = [text.trim(), '甲把木牌放回原处', 'P01', 'P02', version.workPath, V, A1, A2];

  const missingA1 = traceVersion({ work: workNoSpeech, previewId: A1, versionId: V });
  const missingA2 = traceVersion({ work: workNoSpeech, previewId: A2, versionId: V });
  assertShape(missingA1, { sameVersionCards: 2, speechStatus: 'missing' }, '无说听 A1', markers);
  assertShape(missingA2, { sameVersionCards: 2, speechStatus: 'missing' }, '无说听 A2', markers);
  assert.notEqual(missingA1, missingA2, '每次返回新对象，不共享缓存');
  const rawMissing = readStageTrialSpeechFromWork(workNoSpeech, V);
  assert.equal(rawMissing.status, 'missing', '合法无记录应沿用原读口 missing');
  assert.equal(rawMissing.reason, 'not_recorded');
  assert.equal(missingA1.speechStatus, rawMissing.status, 'speechStatus 沿用原读口');

  // 调用方改返回值或再次调用，都不能污染后续结果。
  missingA1.sameVersionCards = 99;
  missingA1.speechStatus = 'tampered';
  assertShape(traceVersion({ work: workNoSpeech, previewId: A1, versionId: V }), { sameVersionCards: 2, speechStatus: 'missing' }, '重复调用无缓存');
  assert.equal(JSON.stringify(workNoSpeech), beforeNoSpeech, '不可变原件不得被改写');

  // 只给同版一张卡装说听记录；原读口允许同版另一张卡共享该版本记录。
  await installSpeech(version.workPath, entriesA(), { recordPreviewId: A1 });
  const workWithSpeech = deepFreeze(await readWork(version.workPath));
  const beforeWithSpeech = JSON.stringify(workWithSpeech);
  assert.equal(workWithSpeech.previews.find(item => item.previewId === A1).trialSource.versionId, V);
  const rawRecorded = readStageTrialSpeechFromWork(workWithSpeech, V);
  assert.equal(rawRecorded.status, 'recorded', '原读口应返回有记录状态');
  assert.equal(rawRecorded.partial, true, '含 speech_only 项时原读口标 partial');
  for (const target of [A1, A2]) {
    const result = traceVersion({ work: workWithSpeech, previewId: target, versionId: V });
    assertShape(result, { sameVersionCards: 2, speechStatus: rawRecorded.status }, `有说听 ${target}`,
      [...markers, 'X01', 'Y01', 'Z01']);
  }

  // 磁盘里已写入说听，但只传入已读对象：冻结的原件仍按原件回答 missing，不读盘、不留缓存。
  assertShape(traceVersion({ work: workNoSpeech, previewId: A1, versionId: V }), { sameVersionCards: 2, speechStatus: 'missing' }, '只认传入 work');
  assert.equal(JSON.stringify(workNoSpeech), beforeNoSpeech);
  assert.equal(JSON.stringify(workWithSpeech), beforeWithSpeech);
});

/* ------------------------------------------------------------------ */
/* 2. 错卡、错位来源、重复号与畸形输入                                 */
/* ------------------------------------------------------------------ */

test('0.2.45 D2 错卡、错位来源与重复号：不能精确定位或身份不符都返回 null', async t => {
  const { c } = await setup(t);
  const version = await createPreview(c.call, '错卡与重复号对照正文：甲在门边停住。\n', { previews: 2 });
  const [A1, A2] = version.previewIds;
  const base = deepFreeze(await readWork(version.workPath));
  const baseJson = JSON.stringify(base);
  const V = base.previews.find(item => item.previewId === A1).trialSource.versionId;
  assertShape(traceVersion({ work: base, previewId: A1, versionId: V }), { sameVersionCards: 2, speechStatus: 'missing' }, '基线');
  const clone = () => structuredClone(base);

  // 错卡：卡本身与来源指向的卡/稿/审核对不上。
  {
    const w = clone();
    w.previews[1].draftId = 'draft-wrong';
    const before = JSON.stringify(w);
    assert.equal(traceVersion({ work: w, previewId: A2, versionId: V }), null, '错卡字段');
    assert.equal(JSON.stringify(w), before, '副本不应被改写');
  }
  {
    const w = clone();
    w.previews[1].trialSource = structuredClone(w.previews[0].trialSource);
    assert.equal(traceVersion({ work: w, previewId: A2, versionId: V }), null, '错接来源卡');
  }
  {
    const w = clone();
    delete w.previews[0].trialSource;
    assert.equal(traceVersion({ work: w, previewId: A1, versionId: V }), null, '目标缺 trialSource 属解析失败');
  }
  {
    const w = clone();
    w.previews[0].plan = {
      chapterTitle: '新章', predecessorChapterId: 'ch-x', predecessorRevisionId: `sha256:${'a'.repeat(64)}`,
      stateChanges: [], knowledgeChanges: [], relationshipChanges: [],
    };
    assert.equal(traceVersion({ work: w, previewId: A1, versionId: V }), null, '正式计划卡不能充当试读来源');
  }

  // 目标版本不符、目标缺失。
  assert.equal(traceVersion({ work: base, previewId: A1, versionId: `${V}x` }), null, '目标版本不符');
  assert.equal(traceVersion({ work: base, previewId: 'preview-missing', versionId: V }), null, '目标缺失');

  // 重复卡号：目标重号直接停止；同版另一张也因原读口发现同版重号而不报成功。
  {
    const w = clone();
    w.previews.push(structuredClone(w.previews[0]));
    assert.equal(traceVersion({ work: w, previewId: A1, versionId: V }), null, '目标卡号重复');
    assert.equal(traceVersion({ work: w, previewId: A2, versionId: V }), null, '同版重号由原读口拒绝');
  }
  // 重复稿号、重复审核号：无法唯一定位原稿/原审核。
  {
    const w = clone();
    w.drafts.push(structuredClone(w.drafts[0]));
    assert.equal(traceVersion({ work: w, previewId: A1, versionId: V }), null, '重复稿号');
  }
  // 只计合法同版卡：同版另一张卡记录形状损坏时不计入；目标自身损坏则不报成功。
  {
    const w = clone();
    w.previews[1].sessionId = null;
    assertShape(traceVersion({ work: w, previewId: A1, versionId: V }),
      { sameVersionCards: 1, speechStatus: 'missing' }, '同版另一张卡形状损坏不计');
    assert.equal(traceVersion({ work: w, previewId: A2, versionId: V }), null, '目标卡自身形状损坏');
  }
  {
    const w = clone();
    w.reviews.push(structuredClone(w.reviews[0]));
    assert.equal(traceVersion({ work: w, previewId: A1, versionId: V }), null, '重复审核号');
  }
  // 卡列表出现空槽或非对象：不跳过、不猜。
  for (const badPreview of [null, 'bad-preview', 7]) {
    const w = clone();
    w.previews.push(badPreview);
    assert.equal(traceVersion({ work: w, previewId: A1, versionId: V }), null, `坏卡槽 ${String(badPreview)}`);
  }

  // 畸形输入一律不抛异常并返回 null。
  const malformed = [
    ['无参数', undefined],
    ['null', null],
    ['数字', 42],
    ['空对象', {}],
    ['work 为 null', { work: null, previewId: A1, versionId: V }],
    ['work 为数组', { work: [], previewId: A1, versionId: V }],
    ['缺 previewId', { work: base, versionId: V }],
    ['缺 versionId', { work: base, previewId: A1 }],
    ['previewId 非字符串', { work: base, previewId: 7, versionId: V }],
    ['versionId 非字符串', { work: base, previewId: A1, versionId: { v: V } }],
    ['previews 非数组', { work: { ...base, previews: 'x' }, previewId: A1, versionId: V }],
    ['drafts 非数组', { work: { ...base, drafts: null }, previewId: A1, versionId: V }],
    ['reviews 非数组', { work: { ...base, reviews: {} }, previewId: A1, versionId: V }],
    ['continuation 缺失', { work: { ...base, continuation: null }, previewId: A1, versionId: V }],
  ];
  for (const [label, args] of malformed) {
    let result;
    assert.doesNotThrow(() => { result = traceVersion(args); }, label);
    assert.equal(result, null, label);
  }

  assert.equal(JSON.stringify(base), baseJson, '不可变原件不得被改写');
  assertShape(traceVersion({ work: base, previewId: A1, versionId: V }), { sameVersionCards: 2, speechStatus: 'missing' }, '异常后基线仍成立');
});

/* ------------------------------------------------------------------ */
/* 3. 原读口复核：四种合法状态；损坏/身份不符不报成功                   */
/* ------------------------------------------------------------------ */

test('0.2.45 D3 说听复核：沿用原读口四种状态，记录损坏或身份不符不报成功', async t => {
  const { c } = await setup(t);
  const version = await createPreview(c.call, '说听复核对照正文：甲把灯留在窗台。\n', { previews: 2 });
  const [A1, A2] = version.previewIds;
  const workBase = deepFreeze(await readWork(version.workPath));
  const V = workBase.previews.find(item => item.previewId === A1).trialSource.versionId;
  const markers = ['甲把灯留在窗台', 'X01', 'Y01', 'Z01', P01, P02, V, A1, A2];

  const withEntries = entries => {
    const w = structuredClone(workBase);
    w.drafts.find(item => item.draftId === version.draftId).stageSpeechPending = {
      version: 1, entries: structuredClone(entries),
    };
    w.previews.find(item => item.previewId === A1).stageSpeech = {
      version: 1, versionId: V, entries: structuredClone(entries),
    };
    return w;
  };

  // 合法无记录与有记录分开；有记录仍按原读口区分 recorded / undecided / cancelled。
  const cases = [
    ['保留说话与动作交接句', entriesA(), 'recorded'],
    ['仅未定项', [{ relation: 'undecided', utterances: [] }], 'undecided'],
    ['仅不保留', [{ relation: 'not_kept', utterances: [] }], 'cancelled'],
    ['仅保留纯说话', [{
      relation: 'keep',
      utterances: [{
        speaker: P01, text: 'X01',
        heard: [{ holder: P02, fragment: 'X01', channel: 'heard', recognizedFrom: P01 }],
        heardState: 'complete',
      }],
    }], 'recorded'],
  ];
  for (const [label, entries, expected] of cases) {
    const w = withEntries(entries);
    const raw = readStageTrialSpeechFromWork(w, V);
    assert.equal(raw.status, expected, `${label}: 原读口状态`);
    for (const target of [A1, A2]) {
      assertShape(traceVersion({ work: w, previewId: target, versionId: V }),
        { sameVersionCards: 2, speechStatus: expected }, `${label} ${target}`, markers);
    }
  }

  const expectInvalid = (w, label) => {
    const raw = readStageTrialSpeechFromWork(w, V);
    assert.equal(raw.status, 'missing', `${label}: 原读口状态`);
    assert.equal(raw.reason, 'invalid_metadata', `${label}: 原读口应判损坏/身份不符`);
    for (const target of [A1, A2]) {
      assert.equal(traceVersion({ work: w, previewId: target, versionId: V }), null, `${label} ${target}`);
    }
  };

  // 记录侧与待核区不一致：记录损坏。
  {
    const w = withEntries(entriesA());
    w.previews.find(item => item.previewId === A1).stageSpeech.entries = structuredClone(entriesB());
    expectInvalid(w, '记录与待核不一致');
  }
  // 版本记录结构损坏。
  {
    const w = withEntries(entriesA());
    w.previews.find(item => item.previewId === A1).stageSpeech = { version: 1, versionId: V, entries: [] };
    expectInvalid(w, '记录结构损坏');
  }
  // 待核区结构损坏。
  {
    const w = withEntries(entriesA());
    w.drafts.find(item => item.draftId === version.draftId).stageSpeechPending = { version: 1, entries: [] };
    expectInvalid(w, '待核区损坏');
  }
  // 记录身份不符：卡上的记录版本号与目标版本不同。
  {
    const w = withEntries(entriesA());
    w.previews.find(item => item.previewId === A1).stageSpeech.versionId = 'stage-trial-v1:other';
    expectInvalid(w, '记录版本身份不符');
  }
  // 记录挂在没有 trialSource 的卡上却声称本版本：原读口按身份不符拒绝。
  {
    const w = withEntries(entriesA());
    w.previews.push({ previewId: 'preview-orphan', stageSpeech: { version: 1, versionId: V, entries: entriesA() } });
    expectInvalid(w, '无来源卡冒认版本记录');
  }

  assertShape(traceVersion({ work: workBase, previewId: A1, versionId: V }), { sameVersionCards: 2, speechStatus: 'missing' }, '原件仍为无记录');
});

/* ------------------------------------------------------------------ */
/* 4. 同文异审 / 同文异稿：不按正文或哈希合并版本                       */
/* ------------------------------------------------------------------ */

test('0.2.45 D4 同文异审与异稿：版本身份不按正文合并，后续阻断使旧通过卡失效', async t => {
  const { c } = await setup(t);
  const text = '同文异审与异稿对照：甲把灯芯拨亮，乙没有抬头。\n';
  const begun = await c.call('writing_begin', {});
  assert.equal(begun.ok, true, JSON.stringify(begun));
  const continuationId = begun.continuationId;
  const workPath = join(c.call.root, '.writing', 'work', `${continuationId}.json`);

  // 同稿两审：同为 pass，但 R1 无标注、R2 带在途标注，审核号不同即不同版本。
  const d1 = await c.call('writing_draft', { continuationId, text });
  assert.equal(d1.ok, true, JSON.stringify(d1));
  const r1 = await c.call('writing_review', {
    continuationId, draftId: d1.draftId, verdict: 'pass', summary: '同版通过（未标注）。', findings: [],
  });
  assert.equal(r1.ok, true, JSON.stringify(r1));
  const p1 = await c.call('writing_preview', { continuationId, draftId: d1.draftId });
  assert.equal(p1.ok, true, JSON.stringify(p1));
  const r2 = await c.call('writing_review', {
    continuationId, draftId: d1.draftId, verdict: 'pass', summary: '同文异审（带标注）。', findings: [],
    trialInflight: '甲把灯芯拨亮',
  });
  assert.equal(r2.ok, true, JSON.stringify(r2));
  const p2 = await c.call('writing_preview', { continuationId, draftId: d1.draftId });
  assert.equal(p2.ok, true, JSON.stringify(p2));
  assert.notEqual(r1.reviewId, r2.reviewId);

  const workA = deepFreeze(await readWork(workPath));
  const recordA1 = workA.previews.find(item => item.previewId === p1.previewId);
  const recordA2 = workA.previews.find(item => item.previewId === p2.previewId);
  const V1 = recordA1.trialSource.versionId;
  const V2 = recordA2.trialSource.versionId;
  assert.notEqual(V1, V2, '同文异审也必须是不同版本身份');
  assert.equal(recordA1.draftId, d1.draftId);
  assert.equal(recordA2.draftId, d1.draftId);
  assert.equal(recordA1.draftTextSha256, recordA2.draftTextSha256, '正文哈希相同不能合并版本');
  assert.equal(workA.previews.length, 2);
  assert.ok(workA.reviews.find(item => item.reviewId === r2.reviewId).trialInflight, 'R2 应保存在途标注');
  assert.ok(recordA2.trialInflightSha256, '带标注的卡应有校验值');
  const markers = [text.trim(), '甲把灯芯拨亮', 'P01', 'P02', V1, V2, p1.previewId, p2.previewId];

  assertShape(traceVersion({ work: workA, previewId: p1.previewId, versionId: V1 }), { sameVersionCards: 1, speechStatus: 'missing' }, '同文异审旧版', markers);
  assertShape(traceVersion({ work: workA, previewId: p2.previewId, versionId: V2 }), { sameVersionCards: 1, speechStatus: 'missing' }, '同文异审新版', markers);
  assert.equal(traceVersion({ work: workA, previewId: p1.previewId, versionId: V2 }), null, '旧卡配新版号');
  assert.equal(traceVersion({ work: workA, previewId: p2.previewId, versionId: V1 }), null, '新卡配旧版号');

  // 同稿后续阻断：原读口只看选中审核仍返回 missing/not_recorded；原来源规则要求同稿最新审核仍通过。
  const r4 = await c.call('writing_review', {
    continuationId, draftId: d1.draftId, verdict: 'blocked', summary: '同稿后续阻断。',
    findings: [{ severity: 'blocking', quote: '甲把灯芯拨亮', note: '后续阻断。' }],
  });
  assert.equal(r4.ok, true, JSON.stringify(r4));
  const workB = deepFreeze(await readWork(workPath));
  const rawB = readStageTrialSpeechFromWork(workB, V1);
  assert.equal(rawB.status, 'missing');
  assert.equal(rawB.reason, 'not_recorded', '原读口本身只核选中审核');
  assert.equal(traceVersion({ work: workB, previewId: p1.previewId, versionId: V1 }), null, '后续阻断后旧通过卡不合法');
  assert.equal(traceVersion({ work: workB, previewId: p2.previewId, versionId: V2 }), null, '后续阻断后另一张同稿卡也不合法');
  assertShape(traceVersion({ work: workA, previewId: p1.previewId, versionId: V1 }), { sameVersionCards: 1, speechStatus: 'missing' }, '旧原件不受磁盘阻断影响', markers);

  // 同文异稿：再冻结一份同正文的新稿（新稿号、新审核）→ 新版本；旧稿因后续阻断仍不合法。
  const d2 = await c.call('writing_draft', { continuationId, text });
  assert.equal(d2.ok, true, JSON.stringify(d2));
  assert.notEqual(d2.draftId, d1.draftId);
  const r3 = await c.call('writing_review', {
    continuationId, draftId: d2.draftId, verdict: 'pass', summary: '同文异稿通过。', findings: [],
  });
  assert.equal(r3.ok, true, JSON.stringify(r3));
  const p3 = await c.call('writing_preview', { continuationId, draftId: d2.draftId });
  assert.equal(p3.ok, true, JSON.stringify(p3));
  const workC = deepFreeze(await readWork(workPath));
  const recordC = workC.previews.find(item => item.previewId === p3.previewId);
  const V3 = recordC.trialSource.versionId;
  assert.notEqual(V3, V1);
  assert.notEqual(V3, V2);
  assert.equal(recordC.draftId, d2.draftId, '同文异稿由稿号区分');
  assert.equal(workC.drafts.find(item => item.draftId === d1.draftId).text, workC.drafts.find(item => item.draftId === d2.draftId).text);
  assertShape(traceVersion({ work: workC, previewId: p3.previewId, versionId: V3 }), { sameVersionCards: 1, speechStatus: 'missing' }, '同文异稿新版', markers);
  assert.equal(traceVersion({ work: workC, previewId: p3.previewId, versionId: V1 }), null, '异稿卡配旧版号');
  assert.equal(traceVersion({ work: workC, previewId: p1.previewId, versionId: V1 }), null, '旧稿仍因后续阻断不合法');
  assert.equal(traceVersion({ work: workC, previewId: p2.previewId, versionId: V2 }), null, '旧稿另一张仍因后续阻断不合法');
});

/* ------------------------------------------------------------------ */
/* 5. 源任务不同；项目/支线/前章/任务身份必须一致                       */
/* ------------------------------------------------------------------ */

test('0.2.45 D5 源任务不同：同文另任务不并入，项目/支线/前章/任务不符即拒绝', async t => {
  const { c } = await setup(t);
  const text = '同文不同来源任务：甲在渡口等了一夜。\n';
  const A = await createPreview(c.call, text);
  const B = await createPreview(c.call, text);
  const [PA] = A.previewIds;
  const [PB] = B.previewIds;
  const workA = deepFreeze(await readWork(A.workPath));
  const workB = deepFreeze(await readWork(B.workPath));
  const sourceA = workA.previews.find(item => item.previewId === PA).trialSource;
  const sourceB = workB.previews.find(item => item.previewId === PB).trialSource;
  const VA = sourceA.versionId;
  const VB = sourceB.versionId;
  assert.notEqual(A.continuationId, B.continuationId, '应是两个独立来源任务');
  assert.notEqual(VA, VB, '同文不同来源任务不能合并成同一版本');
  assert.equal(sourceA.draftId, sourceB.draftId, '两侧都可能是 draft-v1');
  assert.equal(sourceA.draftTextSha256, sourceB.draftTextSha256, '正文相同也不合并');
  assert.equal(sourceA.projectId, sourceB.projectId);
  assert.equal(sourceA.branchId, sourceB.branchId);
  assert.equal(sourceA.predecessor.chapterId, sourceB.predecessor.chapterId);
  const markers = [text.trim(), '甲在渡口等了一夜', PA, PB, VA, VB];

  assertShape(traceVersion({ work: workA, previewId: PA, versionId: VA }), { sameVersionCards: 1, speechStatus: 'missing' }, '来源任务 A', markers);
  assertShape(traceVersion({ work: workB, previewId: PB, versionId: VB }), { sameVersionCards: 1, speechStatus: 'missing' }, '来源任务 B', markers);
  assert.equal(traceVersion({ work: workA, previewId: PB, versionId: VB }), null, 'A 的 work 里没有 B 的卡');
  assert.equal(traceVersion({ work: workA, previewId: PA, versionId: VB }), null, 'A 的卡配 B 的版号');
  assert.equal(traceVersion({ work: workB, previewId: PB, versionId: VA }), null, 'B 的卡配 A 的版号');

  // 把 B 的合法来源卡抄进 A 的 work：来源任务号与当前任务不符，必须拒绝；不得顺带破坏 A 自己的卡。
  {
    const w = structuredClone(workA);
    w.previews.push(structuredClone(workB.previews.find(item => item.previewId === PB)));
    const before = JSON.stringify(w);
    assert.equal(traceVersion({ work: w, previewId: PB, versionId: VB }), null, '错接另一来源任务');
    assertShape(traceVersion({ work: w, previewId: PA, versionId: VA }), { sameVersionCards: 1, speechStatus: 'missing' }, '抄入别任务后 A 自己的卡', markers);
    assert.equal(JSON.stringify(w), before);
  }

  const mismatches = [
    ['项目不一致', w => { w.continuation.projectId = 'project-other'; }],
    ['目录不一致', w => { w.continuation.projectDir = 'other-dir'; }],
    ['支线不一致', w => { w.continuation.branchId = 'side-line'; }],
    ['来源任务号不一致', w => { w.continuation.continuationId = 'cont-other'; }],
    ['前章不一致', w => { w.continuation.predecessor.chapterId = 'ch-other'; }],
    ['前章版本不一致', w => { w.continuation.predecessor.revisionId = `sha256:${'f'.repeat(64)}`; }],
    ['前章序号不一致', w => { w.continuation.predecessor.order = 2; }],
    ['来源身份字段被改（解析失败）', w => { w.previews[0].trialSource.branchId = 'side-line'; }],
    ['来源卡号被改（错卡）', w => { w.previews[0].trialSource.previewId = 'preview-other'; }],
  ];
  for (const [label, mutate] of mismatches) {
    const w = structuredClone(workA);
    mutate(w);
    const before = JSON.stringify(w);
    assert.equal(traceVersion({ work: w, previewId: PA, versionId: VA }), null, label);
    assert.equal(JSON.stringify(w), before, `${label}: 副本不应被改写`);
  }

  // 来源任务被暂停/结束：原读口本身不检查任务状态，但原来源规则拒绝。
  {
    const w = structuredClone(workA);
    w.continuation.status = 'suspended';
    assert.equal(readStageTrialSpeechFromWork(w, VA).status, 'missing', '原读口只按选中版记录判断');
    assert.equal(traceVersion({ work: w, previewId: PA, versionId: VA }), null, '来源任务结束');
  }

  assertShape(traceVersion({ work: workA, previewId: PA, versionId: VA }), { sameVersionCards: 1, speechStatus: 'missing' }, '原件基线仍成立', markers);
});

/* ------------------------------------------------------------------ */
/* 6. 绑定后改动：旧卡随 work 变化失效；磁盘重核边界                   */
/* ------------------------------------------------------------------ */

test('0.2.45 D6 绑定后改动：旧卡随稿审/任务/卡与磁盘前章失效，traceVersion 不替代绑定核对', async t => {
  const bound = await bindSingleProject(t, {
    entries: entriesA(),
    previews: 2,
    responses: {
      [P01]: [{ outcome: 'act', text: 'M66' }],
      [P02]: [{ outcome: 'silent', text: '' }],
    },
  });
  const { fixture, host, binding, version, workPath, c } = bound;
  const [A1, A2] = version.previewIds;
  const work0 = deepFreeze(await readWork(workPath));
  const V = work0.previews.find(item => item.previewId === A1).trialSource.versionId;
  assert.equal(work0.previews.find(item => item.previewId === A2).trialSource.versionId, V);
  assertShape(traceVersion({ work: work0, previewId: A1, versionId: V }), { sameVersionCards: 2, speechStatus: 'recorded' }, '绑定后基线');

  const readBind = coldReader(fixture);
  const initialRead = await readBind(binding.trialTaskId);
  assert.equal(initialRead.ok, true, JSON.stringify(initialRead));
  assert.equal(initialRead.text, RAW_BODY_A);
  assert.equal(initialRead.source.previewId, A1);
  assert.equal(initialRead.source.versionId, V);
  assert.equal(initialRead.textSha256, digest(RAW_BODY_A));

  const workOriginal = await readFile(workPath, 'utf8');
  const bindingPath = bindingPathOf(fixture.root, binding);
  const bindingOriginal = await readFile(bindingPath, 'utf8');
  const chapterPath = join(fixture.root, '正文', CHAPTER_ONE);
  const chapterOriginal = await readFile(chapterPath, 'utf8');
  const before = await snapshot(fixture.root);
  const asksBefore = host.asks.length;

  // 1) 绑定后另冻结一份新稿：旧卡与旧绑定仍按原版本有效，不因“有更新稿”自动改接。
  {
    const d2 = await c.call('writing_draft', { continuationId: version.continuationId, text: '绑定后另冻结的稿，不替代原绑定。\n' });
    assert.equal(d2.ok, true, JSON.stringify(d2));
    const workNewDraft = deepFreeze(await readWork(workPath));
    assertShape(traceVersion({ work: workNewDraft, previewId: A1, versionId: V }),
      { sameVersionCards: 2, speechStatus: 'recorded' }, '新增另一稿后旧版');
    const read = await readBind(binding.trialTaskId);
    assert.equal(read.ok, true, '新增稿不使旧绑定失效');
    assert.equal(read.text, RAW_BODY_A);
    await writeFile(workPath, workOriginal, 'utf8');
  }

  // 2) 绑定稿正文被改：实际哈希不再同版，traceVersion 与原读口均不报成功。
  {
    const raw = JSON.parse(workOriginal);
    raw.drafts.find(item => item.draftId === version.draftId).text = '绑定后被改掉的正文。\n';
    await writeFile(workPath, json(raw), 'utf8');
    const workChanged = deepFreeze(await readWork(workPath));
    assert.equal(traceVersion({ work: workChanged, previewId: A1, versionId: V }), null, '改稿后旧卡');
    const read = await readBind(binding.trialTaskId);
    assert.equal(read.ok, false);
    assert.equal(read.text, undefined);
    assert.equal(await readFile(bindingPath, 'utf8'), bindingOriginal);
    await writeFile(workPath, workOriginal, 'utf8');
  }

  // 3) 后续审核阻断：原读口只看选中审核，仍能返回 recorded；原来源规则与绑定都必须拒绝。
  {
    const blocked = await c.call('writing_review', {
      continuationId: version.continuationId, draftId: version.draftId, verdict: 'blocked', summary: '绑定后的后续阻断。',
      findings: [{ severity: 'blocking', quote: '甲版试读正文', note: '后续阻断。' }],
    });
    assert.equal(blocked.ok, true, JSON.stringify(blocked));
    const workBlocked = deepFreeze(await readWork(workPath));
    const rawRead = readStageTrialSpeechFromWork(workBlocked, V);
    assert.equal(rawRead.status, 'recorded', '原读口本身不检查后追加的审核');
    assert.equal(traceVersion({ work: workBlocked, previewId: A1, versionId: V }), null, '后续阻断后旧卡');
    const read = await readBind(binding.trialTaskId);
    assert.equal(read.ok, false, '绑定读回必须拒绝');
    assert.equal(read.text, undefined);
    assert.equal(JSON.stringify(read).includes('甲版试读正文'), false);
    assert.equal(await readFile(bindingPath, 'utf8'), bindingOriginal);
    await writeFile(workPath, workOriginal, 'utf8');
  }

  // 4) 来源任务被暂停/结束：原读口仍取到记录，但原来源规则与绑定都拒绝。
  {
    const raw = JSON.parse(workOriginal);
    raw.continuation.status = 'suspended';
    await writeFile(workPath, json(raw), 'utf8');
    const workSuspended = deepFreeze(await readWork(workPath));
    assert.equal(readStageTrialSpeechFromWork(workSuspended, V).status, 'recorded');
    assert.equal(traceVersion({ work: workSuspended, previewId: A1, versionId: V }), null, '任务结束后的卡');
    const read = await readBind(binding.trialTaskId);
    assert.equal(read.ok, false);
    assert.equal(read.text, undefined);
    await writeFile(workPath, workOriginal, 'utf8');
  }

  // 5) 只改卡展示时间：work 内版本/卡仍合法，但绑定快照已对不上；traceVersion 不替代绑定核对。
  {
    const raw = JSON.parse(workOriginal);
    raw.previews.find(item => item.previewId === A1).deliveredAt = '2020-01-01T00:00:00.000Z';
    await writeFile(workPath, json(raw), 'utf8');
    const workDelivered = deepFreeze(await readWork(workPath));
    assertShape(traceVersion({ work: workDelivered, previewId: A1, versionId: V }),
      { sameVersionCards: 2, speechStatus: 'recorded' }, '只改展示时间后 work 内');
    const read = await readBind(binding.trialTaskId);
    assert.equal(read.ok, false, '绑定快照应拒绝');
    assert.equal(read.text, undefined);
    assert.equal(await readFile(bindingPath, 'utf8'), bindingOriginal, '绑定文件不得被改写');
    await writeFile(workPath, workOriginal, 'utf8');
  }

  // 6) 磁盘上的原正式前章变化：work 未变，traceVersion 看不到；绑定/磁盘重核必须拒绝。
  {
    await writeFile(chapterPath, '第001章在绑定后被改写。\n', 'utf8');
    assertShape(traceVersion({ work: work0, previewId: A1, versionId: V }),
      { sameVersionCards: 2, speechStatus: 'recorded' }, '只改磁盘前章时 work 内仍合法');
    const read = await readBind(binding.trialTaskId);
    assert.equal(read.ok, false, '磁盘前章变化后绑定必须拒绝');
    assert.equal(read.text, undefined);
    assert.equal(JSON.stringify(read).includes('甲版试读正文'), false);
    await writeFile(chapterPath, chapterOriginal, 'utf8');
    const restored = await readBind(binding.trialTaskId);
    assert.equal(restored.ok, true, '恢复前章后绑定可再读');
    assert.equal(restored.text, RAW_BODY_A);
  }

  assert.deepEqual(await snapshot(fixture.root), before, '临时原件应恢复且不留额外改动');
  assert.equal(await readFile(bindingPath, 'utf8'), bindingOriginal);
  assert.equal(host.asks.length, asksBefore, '绑定后改动核对不得追加读者问题');
  assertShape(traceVersion({ work: work0, previewId: A1, versionId: V }), { sameVersionCards: 2, speechStatus: 'recorded' }, '收尾基线');
});

/* ------------------------------------------------------------------ */
/* 7. 真实选版 + 试读开场 → 撤场；旧卡失效不能借同版另一张            */
/* ------------------------------------------------------------------ */

test('0.2.45 D7 开场后撤场：撤场只作废场内，不改预览/绑定；旧卡失效不借同版另一张', async t => {
  const bound = await bindSingleProject(t, {
    entries: entriesA(),
    previews: 2,
    responses: {
      [P01]: [{ outcome: 'act', text: 'M66' }, { outcome: 'act', text: 'M66' }],
      [P02]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
    },
  });
  const { fixture, host, runtime, binding, version, workPath, c } = bound;
  const [A1, A2] = version.previewIds;
  const work0 = deepFreeze(await readWork(workPath));
  const V = work0.previews.find(item => item.previewId === A1).trialSource.versionId;
  const readBind = coldReader(fixture);
  const workOriginal = await readFile(workPath, 'utf8');
  const bindingPath = bindingPathOf(fixture.root, binding);
  const bindingOriginal = await readFile(bindingPath, 'utf8');
  const before = await snapshot(fixture.root);
  const asksBefore = host.asks.length;
  assert.equal(runtime.calls.length, 0);
  assertShape(traceVersion({ work: work0, previewId: A1, versionId: V }), { sameVersionCards: 2, speechStatus: 'recorded' }, '开场前基线');
  assert.equal((await readBind(binding.trialTaskId)).ok, true);

  /*
   * 三者的区别（由本用例与 D8 实测）：
   * 1) 撤场：只撤回内存中的场次（withdrawn、旧场拒绝、在途/临时回执作废），不写 work、不动绑定文件；
   *    同一绑定可重新 open；它既不使已生成预览失效，也不使预览更有效。
   * 2) 已生成预览的有效性：由 work 里的卡、trialSource 身份、原稿、同版通过且最新的审核、来源任务与
   *    前章共同决定；后续改稿/阻断/删原卡/来源结束或磁盘前章变化才会使它失效（见 D6）。
   * 3) 尚未冻结的临时动作回执（actionReceipt）：普通试演 next 回包里的内存字段，不写入 work、冻结稿
   *    或绑定文件；撤场/推进即作废，不能用来认证版本或替代原卡/原版（见 D8）。绑定首拍只 open/dispatch，
   *    不产生 select/next，因此也不产生动作交接回执。
   */

  // 真实绑定试读开场：只读绑定 + 源 work，不请求演员、不写文件。
  const opened = await c.call('writing_actor_stage', {
    action: 'open', trialTaskId: binding.trialTaskId,
    scene: { location: '站点', participants: [{ holder: P01, feedback: 'now' }, { holder: P02, feedback: 'now' }] },
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  assert.equal(opened.action, 'open');
  assert.equal(opened.scene.kind, 'stage-trial-bind');
  assert.equal(opened.scene.withdrawn, false);
  assert.equal(opened.scene.beat, 1);
  assert.equal(opened.scene.trialBinding.trialTaskId, binding.trialTaskId);
  assert.equal(opened.scene.trialBinding.previewId, A1);
  assert.equal(opened.scene.trialBinding.versionId, V);
  assert.equal(Object.hasOwn(opened, 'actionReceipt'), false, '绑定首拍不产生动作交接回执');
  assert.equal(Object.hasOwn(opened, 'speechRef'), false);
  assert.equal(runtime.calls.length, 0, '开场不得请求演员');
  assert.equal(host.asks.length, asksBefore, '开场不得追加读者问题');
  assert.deepEqual(await snapshot(fixture.root), before, '开场不得写文件');
  assertShape(traceVersion({ work: work0, previewId: A1, versionId: V }), { sameVersionCards: 2, speechStatus: 'recorded' }, '开场后预览仍有效');

  const dispatched = await c.call('writing_actor_stage', { action: 'dispatch', sceneId: opened.scene.sceneId });
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  assert.equal(runtime.calls.length, 2);
  assert.equal(dispatched.requestsSent, true);
  assert.equal(Object.hasOwn(dispatched, 'actionReceipt'), false, '绑定首拍 dispatch 无动作交接回执');
  assert.deepEqual(await snapshot(fixture.root), before, '绑定首拍 dispatch 不得写文件');
  assertShape(traceVersion({ work: work0, previewId: A1, versionId: V }), { sameVersionCards: 2, speechStatus: 'recorded' }, '派发后预览仍有效');
  assert.equal((await readBind(binding.trialTaskId)).ok, true);

  // 撤场：只作废场内，不改 work/绑定；已生成预览仍合法。
  const withdrawn = await c.call('writing_actor_stage', { action: 'withdraw', sceneId: opened.scene.sceneId });
  assert.equal(withdrawn.ok, true, JSON.stringify(withdrawn));
  assert.equal(withdrawn.action, 'withdraw');
  assert.equal(withdrawn.scene.withdrawn, true);
  assert.equal(withdrawn.stateWritten, false);
  assert.equal(Object.hasOwn(withdrawn, 'actionReceipt'), false);
  assert.equal(Object.hasOwn(withdrawn, 'trialInflight'), false);
  assert.equal(runtime.calls.length, 2, '撤场不得再请求演员');
  assert.equal(host.asks.length, asksBefore);
  assert.deepEqual(await snapshot(fixture.root), before, '撤场不得写文件');
  assertShape(traceVersion({ work: work0, previewId: A1, versionId: V }), { sameVersionCards: 2, speechStatus: 'recorded' }, '撤场后预览仍有效');
  assert.equal((await readBind(binding.trialTaskId)).ok, true, '撤场不使绑定失效');

  // 已撤场的旧场不能继续派发，且不产生回执、不新增请求。
  const oldAgain = await c.call('writing_actor_stage', { action: 'dispatch', sceneId: opened.scene.sceneId });
  assert.equal(oldAgain.ok, false, JSON.stringify(oldAgain));
  assert.equal(oldAgain.code, 'stage_scene_withdrawn');
  assert.equal(Object.hasOwn(oldAgain, 'actionReceipt'), false);
  assert.equal(runtime.calls.length, 2);
  assert.deepEqual(await snapshot(fixture.root), before);

  // 沿用原绑定重开：无需重选，旧场与新场互不顶替。
  const reopened = await c.call('writing_actor_stage', {
    action: 'open', trialTaskId: binding.trialTaskId,
    scene: { location: '站点', participants: [{ holder: P01, feedback: 'now' }] },
  });
  assert.equal(reopened.ok, true, JSON.stringify(reopened));
  assert.notEqual(reopened.scene.sceneId, opened.scene.sceneId, '重开应是新场');
  assert.deepEqual(reopened.scene.trialBinding, opened.scene.trialBinding, '重开沿用同一绑定/来源/版本');
  assert.equal(runtime.calls.length, 2);
  assert.equal(host.asks.length, asksBefore, '重开无需读者重选');
  assert.deepEqual(await snapshot(fixture.root), before, '重开不得写文件');
  const reopenedWithdraw = await c.call('writing_actor_stage', { action: 'withdraw', sceneId: reopened.scene.sceneId });
  assert.equal(reopenedWithdraw.ok, true, JSON.stringify(reopenedWithdraw));

  // 旧卡失效：删除绑定的原卡 A1，同版另一张 A2 仍在且 work 内合法；
  // 绑定读回与试读开场都必须拒绝，不能借 A2 交原文；traceVersion 只认精确目标卡。
  {
    const raw = JSON.parse(workOriginal);
    raw.previews = raw.previews.filter(item => item.previewId !== A1);
    await writeFile(workPath, json(raw), 'utf8');
    const workNoA1 = deepFreeze(await readWork(workPath));
    assert.equal(traceVersion({ work: workNoA1, previewId: A1, versionId: V }), null, '原卡已删');
    assertShape(traceVersion({ work: workNoA1, previewId: A2, versionId: V }),
      { sameVersionCards: 1, speechStatus: 'missing' }, '同版另一张单独仍在');
    assert.equal(readStageTrialSpeechFromWork(workNoA1, V).status, 'missing');
    assert.equal(readStageTrialSpeechFromWork(workNoA1, V).reason, 'not_recorded');

    const read = await readBind(binding.trialTaskId);
    assert.equal(read.ok, false, '旧卡失效不能借同版另一张');
    assert.equal(read.text, undefined, '不得交出任何正文');
    assert.match(read.message, /不会借同版另一张卡替代/u);
    assert.equal(JSON.stringify(read).includes(RAW_BODY_A), false);
    assert.equal(await readFile(bindingPath, 'utf8'), bindingOriginal, '绑定文件保持原样，不改接');

    const openFail = await c.call('writing_actor_stage', {
      action: 'open', trialTaskId: binding.trialTaskId,
      scene: { location: '站点', participants: [{ holder: P01, feedback: 'now' }] },
    });
    assert.equal(openFail.ok, false, '绑定开场同样不能借另一张卡');
    assert.equal(Object.hasOwn(openFail, 'actionReceipt'), false);
    assert.equal(runtime.calls.length, 2, '开不了场不得请求演员');
    assert.equal(JSON.stringify(openFail).includes(RAW_BODY_A), false);
    assert.equal(await readFile(bindingPath, 'utf8'), bindingOriginal);
  }

  // 恢复临时原件后，原卡、绑定与预览重新可用。
  await writeFile(workPath, workOriginal, 'utf8');
  assertShape(traceVersion({ work: work0, previewId: A1, versionId: V }), { sameVersionCards: 2, speechStatus: 'recorded' }, '恢复后基线');
  const restoredRead = await readBind(binding.trialTaskId);
  assert.equal(restoredRead.ok, true, JSON.stringify(restoredRead));
  assert.equal(restoredRead.text, RAW_BODY_A);
  const restoredOpen = await c.call('writing_actor_stage', {
    action: 'open', trialTaskId: binding.trialTaskId,
    scene: { location: '站点', participants: [{ holder: P01, feedback: 'now' }] },
  });
  assert.equal(restoredOpen.ok, true, JSON.stringify(restoredOpen));
  const restoredWithdraw = await c.call('writing_actor_stage', { action: 'withdraw', sceneId: restoredOpen.scene.sceneId });
  assert.equal(restoredWithdraw.ok, true, JSON.stringify(restoredWithdraw));

  assert.deepEqual(await snapshot(fixture.root), before, '全程不留下额外文件改动');
  assert.equal(await readFile(bindingPath, 'utf8'), bindingOriginal);
  assert.equal(host.asks.length, asksBefore, '旧卡失效/恢复也不得追加读者问题');
});

/* ------------------------------------------------------------------ */
/* 8. 尚未冻结的临时动作回执：只在内存回包，不落盘、不认证版本         */
/* ------------------------------------------------------------------ */

test('0.2.45 D8 尚未冻结的临时动作回执：不落 work/绑定，撤场作废，不能认证版本', async t => {
  const { fixture, host, runtime, c } = await setup(t, {
    [P01]: [{ outcome: 'act', text: 'M66' }, { outcome: 'act', text: 'M66' }],
    [P02]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
  });
  const begun = await c.call('writing_begin', {});
  assert.equal(begun.ok, true, JSON.stringify(begun));
  const version = await createVersion(c.call, { continuationId: begun.continuationId, text: RAW_BODY_A, previews: 2 });
  const [A1, A2] = version.previewIds;
  await installSpeech(version.workPath, entriesA(), { recordPreviewId: A1 });
  const work0 = deepFreeze(await readWork(version.workPath));
  const V = work0.previews.find(item => item.previewId === A1).trialSource.versionId;
  const workBytes = await readFile(version.workPath, 'utf8');
  const before = await snapshot(fixture.root);
  const asksBefore = host.asks.length;
  assertShape(traceVersion({ work: work0, previewId: A1, versionId: V }), { sameVersionCards: 2, speechStatus: 'recorded' }, '基线');

  // 普通（非绑定、非首章）试读场：actionReceipt 只可能在成功 next 的内存回包里出现。
  const opened = await c.call('writing_actor_stage', {
    action: 'open', continuationId: begun.continuationId,
    scene: { location: '栈桥', participants: [{ holder: P01, feedback: 'now' }, { holder: P02, feedback: 'now' }] },
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  assert.equal(Object.hasOwn(opened, 'actionReceipt'), false);
  assert.equal(runtime.calls.length, 0);
  assert.equal(await readFile(version.workPath, 'utf8'), workBytes, 'open 不写 work');

  const dispatched = await c.call('writing_actor_stage', { action: 'dispatch', sceneId: opened.scene.sceneId });
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const p01 = dispatched.rows.find(item => item.actor === P01)?.candidate;
  assert.ok(p01, '应有 P01 候选');
  assert.equal(Object.hasOwn(dispatched, 'actionReceipt'), false, 'dispatch 尚无动作交接回执');
  assert.equal(runtime.calls.length, 2);
  assert.equal(await readFile(version.workPath, 'utf8'), workBytes, 'dispatch 不写 work');

  const selected = await c.call('writing_actor_stage', {
    action: 'select', sceneId: opened.scene.sceneId, candidateIds: [p01.candidateId],
  });
  assert.equal(selected.ok, true, JSON.stringify(selected));
  assert.deepEqual(selected.selected.map(item => item.actor), [P01]);
  assert.equal(Object.hasOwn(selected, 'actionReceipt'), false);
  assert.equal(await readFile(version.workPath, 'utf8'), workBytes, 'select 不写 work');

  const next = await c.call('writing_actor_stage', {
    action: 'next', sceneId: opened.scene.sceneId,
    views: [{ fromCandidateId: p01.candidateId, toHolder: P02, fragment: 'M66', basis: '看见动作', channel: 'saw' }],
  });
  assert.equal(next.ok, true, JSON.stringify(next));
  assert.equal(next.beat, 2);
  assert.equal(next.stateWritten, false);
  assert.deepEqual(next.actionReceipt, {
    scope: 'stage_next_only', fromBeat: 1, toBeat: 2, unresolvedCount: 0,
    items: [{ selectedIndex: 0, form: 'act', origin: 'verified', saw: [{ viewIndex: 0, receipt: 'verified' }] }],
  });
  assert.equal(Object.hasOwn(next, 'trialInflight'), false);
  assert.equal(runtime.calls.length, 3);
  // 回执只在本次回包：不写 work、不写冻结稿、不写绑定；traceVersion 仍只看已生成预览。
  assert.equal(await readFile(version.workPath, 'utf8'), workBytes, 'next 回执不得落 work');
  assert.equal(workBytes.includes('M66'), false, '动作回执文本不得进入冻结稿');
  assert.equal(JSON.stringify(work0).includes('actionReceipt'), false, 'work 内不存在动作交接回执');
  assert.deepEqual(await snapshot(fixture.root), before, 'open/dispatch/select/next 全流程不写文件');
  assertShape(traceVersion({ work: work0, previewId: A1, versionId: V }), { sameVersionCards: 2, speechStatus: 'recorded' }, 'next 后预览基线');
  assertShape(traceVersion({ work: work0, previewId: A2, versionId: V }), { sameVersionCards: 2, speechStatus: 'recorded' }, 'next 后同版另一张');

  // 撤场：内存回执随场景作废；撤场回包不带回执，也不能再继续下一拍。
  const withdrawn = await c.call('writing_actor_stage', { action: 'withdraw', sceneId: opened.scene.sceneId });
  assert.equal(withdrawn.ok, true, JSON.stringify(withdrawn));
  assert.equal(withdrawn.scene.withdrawn, true);
  assert.equal(withdrawn.stateWritten, false);
  assert.equal(Object.hasOwn(withdrawn, 'actionReceipt'), false);
  assert.equal(runtime.calls.length, 3);
  assert.equal(await readFile(version.workPath, 'utf8'), workBytes, '撤场不写 work');
  assert.deepEqual(await snapshot(fixture.root), before);
  assertShape(traceVersion({ work: work0, previewId: A1, versionId: V }), { sameVersionCards: 2, speechStatus: 'recorded' }, '撤场后预览仍有效');

  const oldNext = await c.call('writing_actor_stage', {
    action: 'next', sceneId: opened.scene.sceneId,
    views: [{ fromCandidateId: p01.candidateId, toHolder: P02, fragment: 'M66', basis: '看见动作', channel: 'saw' }],
  });
  assert.equal(oldNext.ok, false, JSON.stringify(oldNext));
  assert.equal(oldNext.code, 'stage_scene_withdrawn');
  assert.equal(Object.hasOwn(oldNext, 'actionReceipt'), false, '撤场后的失败不得交出回执');
  assert.equal(runtime.calls.length, 3, '撤场后拒绝不得再请求演员');
  assert.equal(await readFile(version.workPath, 'utf8'), workBytes);

  // 临时回执不能替代原卡/原版：刚见过回执，删掉原卡目标仍立刻不成立。
  {
    const noCard = structuredClone(work0);
    noCard.previews = noCard.previews.filter(item => item.previewId !== A1);
    assert.equal(traceVersion({ work: noCard, previewId: A1, versionId: V }), null, '有回执也不能认证已删原卡');
    assertShape(traceVersion({ work: noCard, previewId: A2, versionId: V }), { sameVersionCards: 1, speechStatus: 'missing' }, '失去原卡后同版另一张');
  }

  assert.equal(host.asks.length, asksBefore, '全程不得追加读者问题');
  assert.equal(await readFile(version.workPath, 'utf8'), workBytes);
  assertShape(traceVersion({ work: work0, previewId: A1, versionId: V }), { sameVersionCards: 2, speechStatus: 'recorded' }, '收尾基线');
});
