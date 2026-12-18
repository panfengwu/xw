/**
 * 并行 07 A1｜四板块组合测试（只组合，不补实现、不改旧断言）。
 *
 * 两组交叉：
 * - B+C：用真实 ActorStage 与既有确定性离线替身取得一拍真实形状 rows（一人说、一人沉默），
 *   由 B 核对演员外显片段在草稿里的原句位置，再独立由 C 核同一句是否属于某人的本人依据。
 *   一次并行里 P02 首拍请求没有 P01 的话，不能从原文顺序、成文同句或 C 的字面位置推出听见；
 *   只有显式 select + next 才把全句投给 P02。动作、私念、未选反应与行内错误文案不进入材料包或结果。
 *   C 的输入在调用 B 之前由同一组合成夹具独立构造，不取 B 的返回、偏移或状态来生成。
 * - D+E：用现有 parseStoryRecord 与 applyStoryChanges 产生合法 holding 事件，D 只按显式
 *   branchId + holdingId 沿 previousRecordId 接链并核对原文；E 在同批章节里分别找支持与反向线索。
 *   链上交接原句只出现一次而另章有同物名反证；再换同句不同修订号、同名异物、无交接与断链对照。
 *   原文有字不能修补断链；链有效、支持/反向字面都找得到，也不替审稿者裁定话意或真假。
 *
 * 全部材料为自造合成编号与短串；不读任务文件、源码、日志、磁盘、真实作品或外部服务，
 * 不调用真实模型、真实写手或真实演员；从 ../dist 调四线真实导出，不修改任何产品文件。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ActorStage, applyStoryChanges, parseStoryRecord } from '../dist/index.js';
import { traceBeatDraft } from '../dist/domain/beat-draft-trace.js';
import { auditPersonalBasis } from '../dist/domain/personal-basis.js';
import { traceHoldingTrail } from '../dist/domain/holding-trail.js';
import { locateClaimPassages } from '../dist/domain/claim-passages.js';
import { createFakeActorRuntime, createFakeMaterials, packetOf } from './support/fake-actor-runtime.mjs';

/* ------------------------------------------------------------------ */
/* 合成夹具：B+C 共用的一拍与草稿                                      */
/* ------------------------------------------------------------------ */

const P01 = 'P01';
const P02 = 'P02';
const SPEECH = 'Q81改放七号格';
const ACTION = 'P01把木牌翻面';
const P01_NOTE = 'P91私下另有打算';
const P02_NOTE = 'P92没有开口';
const DRAFT = 'D0\nP01把木牌翻面。\nP01说：“Q81改放七号格。”\nD9';
const PRIOR = 'P01曾在册子上写：Q81改放七号格。\nP02当时不在场。';
const PRIOR_QUOTE = 'P01曾在册子上写：Q81改放七号格。';
const P02_SILENT_QUOTE = 'P02当时不在场。';
const DRAFT_QUOTE = 'P01说：“Q81改放七号格。”';
const REV_PRIOR = `sha256:${'a'.repeat(64)}`;
const REV_DRAFT = `sha256:${'d'.repeat(64)}`;

/* ------------------------------------------------------------------ */
/* 合成夹具：D+E 的章节与合法事件链                                    */
/* ------------------------------------------------------------------ */

const H1_TEXT = 'P01取出W8。\nP01把W8交给P02。';
const H2_TEXT = 'P03说：“W8一直在库房。”\nW8没有离开。';
const H3_TEXT = 'X9锁在柜里。\nX9仍在柜里。';
const H4_TEXT = 'Y7在P05手里。\nY7被擦亮。';
const REV1 = `sha256:${'1'.repeat(64)}`;
const REV1B = `sha256:${'4'.repeat(64)}`;
const REV2 = `sha256:${'2'.repeat(64)}`;
const REV2B = `sha256:${'5'.repeat(64)}`;
const REV3 = `sha256:${'3'.repeat(64)}`;
const REV4 = `sha256:${'6'.repeat(64)}`;

const Q_TAKE = 'P01取出W8。';
const Q_HANDOFF = 'P01把W8交给P02。';
const Q_COUNTER = 'W8一直在库房。';
const Q_COUNTER_FULL = 'P03说：“W8一直在库房。”';
const Q_NO_HOLDER_1 = 'X9锁在柜里。';
const Q_NO_HOLDER_2 = 'X9仍在柜里。';
const Q_HELD_1 = 'Y7在P05手里。';
const Q_HELD_2 = 'Y7被擦亮。';

/** 深冻结输入；四线均应不改输入，冻结后还能直接暴露对输入对象的写入。 */
function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const key of Reflect.ownKeys(value)) {
    const child = value[key];
    if (child !== null && typeof child === 'object') deepFreeze(child);
  }
  return Object.freeze(value);
}

function rowOf(result, actor) {
  const row = result.rows.find(item => item.actor === actor);
  assert.ok(row, `结果里缺少 ${actor} 行`);
  return row;
}

/**
 * 真实 ActorStage + 既有确定性离线替身：首拍两人同时被唤醒，P01 带动作发言，P02 主动沉默。
 * 返回的 rows 就是真实 ActorStage 落拍后的 ActorBeat.rows 形状（含规范化候选 ID 与私念占位）。
 */
async function runSpeakingSilentBeat() {
  const runtime = createFakeActorRuntime({
    responses: {
      [P01]: { outcome: 'speak', text: SPEECH, actionText: ACTION, privateNote: P01_NOTE },
      [P02]: [
        { outcome: 'silent', text: '', privateNote: P02_NOTE },
        { outcome: 'silent', text: '' },
      ],
    },
  });
  const materials = createFakeMaterials({
    [P01]: { knowledge: [] },
    [P02]: { knowledge: [] },
  });
  let sceneCount = 0;
  const stage = new ActorStage({
    runtime,
    materials,
    now: () => '2026-01-01T00:00:00.000Z',
    nextSceneId: () => `stage-p07-${String(++sceneCount)}`,
    timeoutMs: 500,
  });
  const identity = {
    sessionId: 'session-p07',
    workspaceKey: 'book-p07',
    registered: true,
    opening: false,
    projectId: 'project-p07',
    branchId: 'main',
    continuationId: 'cont-p07',
    predecessor: { chapterId: 'ch-p07-0', revisionId: REV_PRIOR, order: 1 },
  };
  const opened = stage.open(identity, {
    location: 'ROOM-P07',
    participants: [
      { holder: P01, feedback: 'now' },
      { holder: P02, feedback: 'now' },
    ],
  });
  assert.equal(opened.ok, true, `普通场 open 被拒绝（${opened.code ?? 'unknown'}）`);
  const first = await stage.dispatch(identity.sessionId, opened.scene.sceneId);
  assert.equal(first.ok, true, `首拍 dispatch 被拒绝（${first.code ?? 'unknown'}）`);
  assert.deepEqual(first.rows.map(row => row.actor), [P01, P02], '真实落拍 rows 应与唤醒顺序一致');
  return { runtime, stage, identity, sceneId: opened.scene.sceneId, first };
}

/** 由真实首拍 rows 构造 B 的输入；selected 省略表示没有可用选用回执。 */
function beatInputFrom(first, selected) {
  const beat = {
    sceneId: first.sceneId,
    beat: first.beat,
    epoch: first.epoch,
    withdrawn: false,
    rows: structuredClone(first.rows),
    ...(selected === undefined ? {} : { selected: [...selected] }),
  };
  return deepFreeze({
    versionId: 'V1',
    expectedVersionId: 'V1',
    text: DRAFT,
    expected: { sceneId: first.sceneId, beat: first.beat, epoch: first.epoch },
    beat,
  });
}

/** C 的章节切片；C 的输入独立于 B 输出，直接取自同一组合成材料。 */
function cChapters() {
  return deepFreeze([
    { chapterId: 'H0', revisionId: REV_PRIOR, text: PRIOR },
    { chapterId: 'H1', revisionId: REV_DRAFT, text: DRAFT },
  ]);
}

function cInput(actor, items) {
  return deepFreeze({
    versionId: 'V1',
    expectedVersionId: 'V1',
    chapters: cChapters(),
    actor,
    items,
  });
}

const P01_PRIOR_ITEM = Object.freeze({
  holder: P01,
  kind: 'experience',
  memory: 'remembers',
  basis: { chapterId: 'H0', revisionId: REV_PRIOR, quote: PRIOR_QUOTE },
  fragment: SPEECH,
});

const P02_HELD_ITEM = Object.freeze({
  holder: P02,
  kind: 'heard',
  memory: 'remembers',
  basis: { chapterId: 'H0', revisionId: REV_PRIOR, quote: P02_SILENT_QUOTE },
  fragment: SPEECH,
});

const P02_DRAFT_ONLY_ITEM = Object.freeze({
  holder: P02,
  kind: 'heard',
  memory: 'remembers',
  basis: { chapterId: 'H1', revisionId: REV_DRAFT, quote: DRAFT_QUOTE },
  fragment: SPEECH,
});

/* ------------------------------------------------------------------ */
/* D+E 证据夹具：全部来自 applyStoryChanges 并由 parseStoryRecord 复核   */
/* ------------------------------------------------------------------ */

function parsedRecords(records) {
  return records.map((record, index) => {
    const parsed = parseStoryRecord(record, `records[${index}]`);
    assert.equal(parsed.ok, true, `applyStoryChanges 产出的记录应通过 parseStoryRecord（下标 ${String(index)}）`);
    return parsed.record;
  });
}

/**
 * 主链：W8 在 H1 被 P01 取出，再交给 P02（交接原句在 H1 只出现一次）。
 * 另加同名异物：同一支线另一件 W8，由 newIdentity 另起一链；其依据在 H2，含同物名反证线索。
 */
function buildNameChains() {
  let n = 0;
  const nextId = () => `rec-${String(++n)}`;
  const first = applyStoryChanges(
    [],
    [
      { kind: 'holding', subject: 'W8', subjectKind: 'item', holder: P01, state: 'W8在P01手里', basisQuote: Q_TAKE },
      { kind: 'holding', subject: 'W8', holder: P02, state: 'W8交给P02', basisQuote: Q_HANDOFF },
    ],
    { chapterId: 'H1', revisionId: REV1, quote: Q_TAKE },
    'S1',
    nextId,
  );
  assert.equal(first.ok, true, `applyStoryChanges 主链失败（${first.ok ? '' : first.code}）`);
  const second = applyStoryChanges(
    first.records,
    [{
      kind: 'holding',
      subject: 'W8',
      subjectKind: 'item',
      newIdentity: true,
      holder: 'P03',
      state: '另一件W8在P03手里',
      basisQuote: Q_COUNTER_FULL,
    }],
    { chapterId: 'H2', revisionId: REV2, quote: Q_COUNTER_FULL },
    'S1',
    nextId,
  );
  assert.equal(second.ok, true, `applyStoryChanges 同名异物链失败（${second.ok ? '' : second.code}）`);
  const chain1Records = parsedRecords(first.records);
  const allRecords = parsedRecords(second.records);
  const chain1HoldingId = chain1Records[0].holdingId;
  const chain2HoldingId = allRecords[2].holdingId;
  assert.equal(typeof chain1HoldingId, 'string');
  assert.equal(typeof chain2HoldingId, 'string');
  assert.notEqual(chain1HoldingId, chain2HoldingId, '同名两件应有不同 holdingId');
  assert.equal(chain1Records[1].previousRecordId, chain1Records[0].recordId);
  return { chain1Records, allRecords, chain1HoldingId, chain2HoldingId };
}

/** 无交接链：只有 owner 与后续 state 变化，没有任何一条明确 changes.holder。 */
function buildNoHolderChain() {
  let n = 0;
  const applied = applyStoryChanges(
    [],
    [
      { kind: 'holding', subject: 'X9', subjectKind: 'item', owner: 'P04', state: 'X9归P04所有', basisQuote: Q_NO_HOLDER_1 },
      { kind: 'holding', subject: 'X9', state: 'X9仍在柜里', basisQuote: Q_NO_HOLDER_2 },
    ],
    { chapterId: 'H3', revisionId: REV3, quote: Q_NO_HOLDER_1 },
    'S1',
    () => `nf-${String(++n)}`,
  );
  assert.equal(applied.ok, true, `applyStoryChanges 无持有人链失败（${applied.ok ? '' : applied.code}）`);
  const records = parsedRecords(applied.records);
  assert.equal(typeof records[0].holdingId, 'string');
  assert.equal(records[0].changes.holder, undefined);
  assert.equal(records[1].changes.holder, undefined);
  return { records, holdingId: records[0].holdingId };
}

/** 持有人未变但后续状态改变：根明确 holder，后一条仅改 state。 */
function buildHeldThenStateChain() {
  let n = 0;
  const applied = applyStoryChanges(
    [],
    [
      { kind: 'holding', subject: 'Y7', subjectKind: 'item', holder: 'P05', state: 'Y7在P05手里', basisQuote: Q_HELD_1 },
      { kind: 'holding', subject: 'Y7', state: 'Y7被擦亮', basisQuote: Q_HELD_2 },
    ],
    { chapterId: 'H4', revisionId: REV4, quote: Q_HELD_1 },
    'S1',
    () => `hs-${String(++n)}`,
  );
  assert.equal(applied.ok, true, `applyStoryChanges 持有人未变链失败（${applied.ok ? '' : applied.code}）`);
  const records = parsedRecords(applied.records);
  assert.equal(typeof records[0].holdingId, 'string');
  return { records, holdingId: records[0].holdingId };
}

const mainChapters = () => deepFreeze([
  { chapterId: 'H1', revisionId: REV1, text: H1_TEXT },
  { chapterId: 'H2', revisionId: REV2, text: H2_TEXT },
]);

function holdingInput(chapters, holdingId, records) {
  return deepFreeze({
    versionId: 'V1',
    expectedVersionId: 'V1',
    chapters,
    branchId: 'S1',
    holdingId,
    records,
  });
}

function claimInput(chapters, claims) {
  return deepFreeze({
    versionId: 'V1',
    expectedVersionId: 'V1',
    chapters,
    claims,
  });
}

/* ------------------------------------------------------------------ */
/* BC1 一说一默：B 只定位成文痕迹，C 独立核本人依据，首拍不因顺序听见  */
/* ------------------------------------------------------------------ */

test('BC1 一说一默：B 定位草稿原句，C 独立核本人依据；P02 首拍未听见且只由显式转送收到全句', async () => {
  const { runtime, stage, identity, sceneId, first } = await runSpeakingSilentBeat();
  const p01Row = rowOf(first, P01);
  const p02Row = rowOf(first, P02);
  assert.equal(p01Row.status, 'candidate');
  assert.equal(p01Row.candidate?.text, SPEECH);
  assert.equal(p01Row.candidate?.actionText, ACTION);
  assert.equal(p01Row.candidate?.privateNote, P01_NOTE);
  assert.equal(p02Row.status, 'silent');
  assert.equal(p02Row.candidate?.outcome, 'silent', '真实 ActorStage 沉默行可带 047 原生私念占位');
  assert.equal(p02Row.candidate?.text, '');
  assert.equal(p02Row.candidate?.privateNote, P02_NOTE);

  // 首拍 P02 的请求是在 P01 的话尚未进入任何感知时发出的：没有原文、动作或私念。
  const p02FirstCall = runtime.calls.find(call => call.actor === P02);
  assert.ok(p02FirstCall, '首拍应有 P02 的请求');
  const p02FirstPacket = packetOf(p02FirstCall);
  assert.deepEqual(p02FirstPacket.perceived, [], 'P02 首拍当前感知为空');
  for (const hidden of [SPEECH, ACTION, P01_NOTE, P02_NOTE]) {
    assert.equal(JSON.stringify(p02FirstPacket).includes(hidden), false, `P02 首拍请求不得包含 ${hidden}`);
  }

  // B：直接吃真实 ActorStage rows；没有选用回执时选用的候选是 unknown，不是“没选”或“已采纳”。
  const bBefore = traceBeatDraft(beatInputFrom(first));
  assert.deepEqual(bBefore, {
    ok: true,
    rows: [
      {
        index: 0,
        status: 'candidate',
        pick: 'unknown',
        speech: { match: 'unique', points: [{ offset: 19, line: 3 }], more: false },
        action: { match: 'unique', points: [{ offset: 3, line: 2 }], more: false },
      },
      { index: 1, status: 'silent', pick: 'na', speech: null, action: null },
    ],
  });
  const bBeforeJson = JSON.stringify(bBefore);
  for (const hidden of [SPEECH, ACTION, P01_NOTE, P02_NOTE, P01, P02]) {
    assert.equal(bBeforeJson.includes(hidden), false, `B 结果不得回显 ${hidden}`);
  }

  // C：输入只由同一组合成夹具构造，不取 B 的返回、谓词或偏移；P01 的较早章节有独立依据，P02 没有。
  const cItems = [P01_PRIOR_ITEM, P02_HELD_ITEM];
  const p01Audit = auditPersonalBasis(cInput(P01, cItems));
  assert.deepEqual(p01Audit, {
    ok: true,
    rows: [{ index: 0, state: 'located', point: { offset: 0, line: 1 } }],
  });
  const p02Audit = auditPersonalBasis(cInput(P02, cItems));
  assert.deepEqual(p02Audit, {
    ok: true,
    rows: [{ index: 1, state: 'held', point: null }],
  });
  for (const result of [p01Audit, p02Audit]) {
    const text = JSON.stringify(result);
    for (const hidden of [P01, P02, SPEECH, PRIOR_QUOTE, P02_SILENT_QUOTE, PRIOR, DRAFT]) {
      assert.equal(text.includes(hidden), false, `C 结果不得回显 ${hidden}`);
    }
  }

  // 显式选用 + 显式转送后才把全句投给 P02；未选反应、动作与私念不随之进入下一拍材料包。
  const candidateId = p01Row.candidate.candidateId;
  const selected = await stage.select(identity.sessionId, sceneId, [candidateId]);
  assert.equal(selected.ok, true, `select 被拒绝（${selected.code ?? 'unknown'}）`);
  assert.deepEqual(selected.selected.map(item => item.candidateId), [candidateId]);
  assert.deepEqual(selected.privateNotes, [{ actor: P01, note: P01_NOTE }], '私念只给主笔，不随选用进入下一步');
  assert.equal(JSON.stringify(selected).includes(P02_NOTE), false, '未选沉默行的私念不混入选用回执');

  const callsBeforeNext = runtime.calls.length;
  const next = await stage.next(identity.sessionId, sceneId, [{
    fromCandidateId: candidateId,
    toHolder: P02,
    fragment: SPEECH,
    basis: 'P02当面听见这一句',
    channel: 'heard',
  }]);
  assert.equal(next.ok, true, `next 被拒绝（${next.code ?? 'unknown'}）`);
  assert.equal(next.beat, 2);
  assert.equal(runtime.calls.length, callsBeforeNext + 1, '下一拍只向实际收件的 P02 发请求');
  const p02NextCall = runtime.calls.at(-1);
  assert.equal(p02NextCall.actor, P02);
  const p02NextPacket = packetOf(p02NextCall);
  assert.deepEqual(p02NextPacket.perceived, [{ channel: 'heard', fragment: SPEECH }], 'P02 第二拍才恰好收到整句');
  assert.equal(Object.hasOwn(p02NextPacket.perceived[0], 'recognizedFrom'), false, '未填来源时不补说者');
  const p02NextJson = JSON.stringify(p02NextPacket);
  for (const hidden of [ACTION, P01_NOTE, P02_NOTE]) {
    assert.equal(p02NextJson.includes(hidden), false, `P02 第二拍材料包不得夹带 ${hidden}`);
  }
  assert.equal(runtime.calls.filter(call => call.actor === P01).length, 1, 'P01 不因下一拍再次被请求');
  assert.equal(runtime.calls.filter(call => call.actor === P02).length, 2);

  // 有真实选用回执后，B 才把 P01 标为 selected；P02 仍不是候选。
  const bAfter = traceBeatDraft(beatInputFrom(first, selected.selected.map(item => item.candidateId)));
  assert.equal(bAfter.ok, true);
  assert.equal(bAfter.rows[0].pick, 'selected');
  assert.equal(bAfter.rows[1].pick, 'na');
  assert.deepEqual(bAfter.rows[0].speech, bBefore.rows[0].speech);
  assert.deepEqual(bAfter.rows[1], bBefore.rows[1]);
});

/* ------------------------------------------------------------------ */
/* BC2 同句分配给两人：仅一人有草稿外的独立依据；C 输入不由 B 生成      */
/* ------------------------------------------------------------------ */

test('BC2 同句分配给两人：仅 P01 有草稿外的独立本人依据；C 输入独立构造，字面定位不等于听见', async () => {
  const { runtime, first } = await runSpeakingSilentBeat();
  const p02Row = rowOf(first, P02);
  assert.equal(p02Row.status, 'silent');

  // 先由合成夹具独立构造 C 输入（三行都声称同一句为本人片段），再调用 B；C 输入不来自 B 输出。
  const sharedFragment = SPEECH;
  const cItems = [P01_PRIOR_ITEM, P02_HELD_ITEM, P02_DRAFT_ONLY_ITEM];
  assert.deepEqual(cItems.map(item => item.fragment), [sharedFragment, sharedFragment, sharedFragment]);
  assert.deepEqual(
    cItems
      .filter(item => item.basis.chapterId !== 'H1' && item.basis.quote.includes(sharedFragment))
      .map(item => item.holder),
    [P01],
    '三行里只有 P01 在草稿之外的较早章节 H0 有含这一句的本人依据；P02 的 H0 行引句不含这句，H1 行就是当前草稿',
  );
  assert.equal(PRIOR_QUOTE.includes(sharedFragment), true);
  assert.equal(P02_SILENT_QUOTE.includes(sharedFragment), false);
  assert.equal(DRAFT_QUOTE.includes(sharedFragment), true);
  assert.equal(DRAFT.slice(13, 13 + DRAFT_QUOTE.length), DRAFT_QUOTE);

  // B 只回答同一句话在草稿哪里原样出现；不因 P02 的沉默或原文顺序推断采纳/听见。
  const bTrace = traceBeatDraft(beatInputFrom(first));
  assert.equal(bTrace.ok, true);
  assert.deepEqual(bTrace.rows[0].speech, {
    match: 'unique',
    points: [{ offset: 19, line: 3 }],
    more: false,
  });
  assert.equal(bTrace.rows[1].status, 'silent');
  assert.equal(bTrace.rows[1].speech, null);

  // C 按人核对：P01 的同一句在较早的 H0 有独立依据；P02 一行因片段不在本人 basis 引句内 held，
  // 另一行虽在 H1 找得到，但 H1 就是当前草稿本身，不是“此前独立依据”，更不证明 P02 听见。
  const p01Audit = auditPersonalBasis(cInput(P01, cItems));
  const p02Audit = auditPersonalBasis(cInput(P02, cItems));
  assert.deepEqual(p01Audit, {
    ok: true,
    rows: [{ index: 0, state: 'located', point: { offset: 0, line: 1 } }],
  });
  assert.deepEqual(p02Audit, {
    ok: true,
    rows: [
      { index: 1, state: 'held', point: null },
      { index: 2, state: 'located', point: { offset: 13, line: 3 } },
    ],
  });
  assert.equal(p01Audit.rows.length, 1, 'C 只列 holder 精确等于 actor 的行');
  assert.equal(p02Audit.rows.some(row => row.index === 0), false, 'P01 的行不出现在 P02 的结果里');

  // 首拍 P02 的请求没有这句话；C 在草稿里定位到这句，不等于 P02 收到过。
  const p02FirstPacket = packetOf(runtime.calls.find(call => call.actor === P02));
  assert.deepEqual(p02FirstPacket.perceived, []);
  assert.equal(JSON.stringify(p02FirstPacket).includes(SPEECH), false);
  assert.equal(JSON.stringify(p01Audit).includes('hearing'), false);
  assert.equal(JSON.stringify(p01Audit).includes('heard'), false);
  assert.equal(JSON.stringify(p02Audit).includes('heard'), false);
  for (const result of [p01Audit, p02Audit]) {
    const text = JSON.stringify(result);
    for (const hidden of [P01, P02, SPEECH, PRIOR_QUOTE, P02_SILENT_QUOTE, DRAFT]) {
      assert.equal(text.includes(hidden), false, `C 结果不得回显 ${hidden}`);
    }
  }
});

/* ------------------------------------------------------------------ */
/* DE1 同物链交接 + 另章同物名反证：D 只给 holderAt，E 保留两侧分歧     */
/* ------------------------------------------------------------------ */

test('DE1 同物链交接与跨章反证：D 按链给最后有据 holderAt，E 保留支持与反向但不裁定真假', () => {
  const { chain1Records, chain1HoldingId } = buildNameChains();
  const chapters = mainChapters();
  assert.equal(H1_TEXT.indexOf(Q_HANDOFF), H1_TEXT.lastIndexOf(Q_HANDOFF), '交接原句在 H1 只出现一次');
  assert.equal(H1_TEXT.includes(Q_HANDOFF), true);
  assert.equal(H2_TEXT.includes(Q_COUNTER), true, '另章有相同物名 W8 的反证线索');
  assert.equal(H2_TEXT.includes(Q_HANDOFF), false);

  const dResult = traceHoldingTrail(holdingInput(chapters, chain1HoldingId, chain1Records));
  assert.deepEqual(dResult, {
    ok: true,
    state: 'located',
    steps: [
      { index: 0, check: 'unique', point: { offset: 0, line: 1 } },
      { index: 1, check: 'unique', point: { offset: 9, line: 2 } },
    ],
    holderAt: 1,
  }, '链上最后一条明确 changes.holder 是 rec-2，原始下标 1');

  const eResult = locateClaimPassages(claimInput(chapters, [
    {
      id: 'claim-handoff',
      cues: [
        { side: 'support', quote: Q_HANDOFF },
        { side: 'counter', quote: Q_COUNTER },
      ],
    },
    {
      id: 'claim-object-name',
      cues: [{ side: 'support', quote: 'W8' }],
    },
  ]));
  assert.deepEqual(eResult, {
    ok: true,
    rows: [
      {
        index: 0,
        cues: [
          { index: 0, side: 'support', match: 'unique', points: [{ chapterIndex: 0, offset: 9, line: 2 }], more: false },
          { index: 1, side: 'counter', match: 'unique', points: [{ chapterIndex: 1, offset: 6, line: 1 }], more: false },
        ],
      },
      {
        index: 1,
        cues: [{
          index: 0,
          side: 'support',
          match: 'multiple',
          points: [
            { chapterIndex: 0, offset: 5, line: 1 },
            { chapterIndex: 0, offset: 13, line: 2 },
            { chapterIndex: 1, offset: 6, line: 1 },
          ],
          more: true,
        }],
      },
    ],
  }, 'W8 全域共 4 点：保留前 3 点并因出现第 4 点才 more:true');

  // 只给定位与下标：不回显物件名、人名、原文或引句，也没有真假/得分/改单/已听/完成字段。
  for (const [name, result] of [['D', dResult], ['E', eResult]]) {
    const text = JSON.stringify(result);
    for (const hidden of ['W8', P01, P02, 'P03', Q_TAKE, Q_HANDOFF, Q_COUNTER, '库房']) {
      assert.equal(text.includes(hidden), false, `${name} 结果不得回显 ${hidden}`);
    }
    for (const forbidden of ['verdict', 'truth', 'score', 'adopted', 'heard', 'fulfilled', 'completed']) {
      assert.equal(text.includes(forbidden), false, `${name} 结果不得包含 ${forbidden}`);
    }
  }
  assert.deepEqual(Object.keys(dResult).sort(), ['holderAt', 'ok', 'state', 'steps']);
  assert.deepEqual(Object.keys(dResult.steps[0]).sort(), ['check', 'index', 'point']);
  assert.deepEqual(Object.keys(eResult.rows[0].cues[0]).sort(), ['index', 'match', 'more', 'points', 'side']);
});

/* ------------------------------------------------------------------ */
/* DE2 对照：同句换版、同名异物（乱序）、无交接与持有人未变            */
/* ------------------------------------------------------------------ */

test('DE2 对照：同句换版不借正文，同名异物不乱串链，无交接不填 holderAt，持有人未变保留根', () => {
  const { chain1Records, allRecords, chain1HoldingId, chain2HoldingId } = buildNameChains();

  // 1) 同句换修订号：正文完全相同，但章身份是另一版；D 逐项 stale、holderAt 不填，
  //    E 的 basisAt 指向旧版时 stale、章缺失时 unavailable，不能按同文转移。
  const staleChapters = deepFreeze([
    { chapterId: 'H1', revisionId: REV1B, text: H1_TEXT },
    { chapterId: 'H2', revisionId: REV2B, text: H2_TEXT },
  ]);
  const dStale = traceHoldingTrail(holdingInput(staleChapters, chain1HoldingId, chain1Records));
  assert.deepEqual(dStale, {
    ok: true,
    state: 'pending',
    steps: [
      { index: 0, check: 'stale', point: null },
      { index: 1, check: 'stale', point: null },
    ],
    holderAt: null,
  }, '同句同内容但修订不同，不能定位或给出 holderAt');
  const eStale = locateClaimPassages(claimInput(staleChapters, [{
    id: 'claim-stale',
    cues: [
      { side: 'support', quote: Q_HANDOFF, basisAt: { chapterId: 'H1', revisionId: REV1 } },
      { side: 'counter', quote: Q_COUNTER, basisAt: { chapterId: 'H2', revisionId: REV2 } },
      { side: 'support', quote: Q_HANDOFF, basisAt: { chapterId: 'H9', revisionId: REV1 } },
    ],
  }]));
  assert.deepEqual(eStale, {
    ok: true,
    rows: [{
      index: 0,
      cues: [
        { index: 0, side: 'support', match: 'stale', points: [], more: false },
        { index: 1, side: 'counter', match: 'stale', points: [], more: false },
        { index: 2, side: 'support', match: 'unavailable', points: [], more: false },
      ],
    }],
  }, '限定章只核该版该章；同文不能转移到别的章或修订');

  // 2) 同名异物 + 乱序给入：两件 W8 各有 holdingId，各自成链；D 只跟目标 holding 的链，
  //    steps 按 previousRecordId 从根到末，index 保持 records 原下标，不受数组倒序影响。
  const chapters = mainChapters();
  const reordered = deepFreeze([...allRecords].reverse());
  const dFirst = traceHoldingTrail(holdingInput(chapters, chain1HoldingId, reordered));
  assert.deepEqual(dFirst, {
    ok: true,
    state: 'located',
    steps: [
      { index: 2, check: 'unique', point: { offset: 0, line: 1 } },
      { index: 1, check: 'unique', point: { offset: 9, line: 2 } },
    ],
    holderAt: 1,
  }, '第一件 W8 只取自己的两事件，倒序后仍从根给出；holderAt 为末条改变 holder 的原始下标');
  const dSecond = traceHoldingTrail(holdingInput(chapters, chain2HoldingId, reordered));
  assert.deepEqual(dSecond, {
    ok: true,
    state: 'located',
    steps: [{ index: 0, check: 'unique', point: { offset: 0, line: 1 } }],
    holderAt: 0,
  }, '第二件同名 W8 另起一链，只取 H2 那一事件');
  assert.notEqual(dFirst.holderAt, dSecond.holderAt, '同名两件的持有人下标不得混淆');

  // E 只按字面找 W8：它把两件同名物的出现都列出，无法也不应替代 D 的 holdingId 归属。
  const eNameOnly = locateClaimPassages(claimInput(chapters, [{
    id: 'claim-same-name',
    cues: [{ side: 'support', quote: 'W8' }],
  }]));
  assert.deepEqual(eNameOnly, {
    ok: true,
    rows: [{
      index: 0,
      cues: [{
        index: 0,
        side: 'support',
        match: 'multiple',
        points: [
          { chapterIndex: 0, offset: 5, line: 1 },
          { chapterIndex: 0, offset: 13, line: 2 },
          { chapterIndex: 1, offset: 6, line: 1 },
        ],
        more: true,
      }],
    }],
  }, 'E 的线索没有 holdingId，只回报全章节字面命中');

  // 3) 无交接：只有 owner 与 state 变化，没有明确 changes.holder；D located 但 holderAt 为 null。
  //    E 在同样材料里看到支持/反向两种字面线索，也不推定为已交接或改判真假。
  const noHolder = buildNoHolderChain();
  const h3Chapters = deepFreeze([{ chapterId: 'H3', revisionId: REV3, text: H3_TEXT }]);
  const dNoHolder = traceHoldingTrail(holdingInput(h3Chapters, noHolder.holdingId, noHolder.records));
  assert.deepEqual(dNoHolder, {
    ok: true,
    state: 'located',
    steps: [
      { index: 0, check: 'unique', point: { offset: 0, line: 1 } },
      { index: 1, check: 'unique', point: { offset: 8, line: 2 } },
    ],
    holderAt: null,
  }, 'owner/state 与原文都能核对，但不能代填持有人');
  const eNoHolder = locateClaimPassages(claimInput(h3Chapters, [{
    id: 'claim-no-holder',
    cues: [
      { side: 'support', quote: Q_NO_HOLDER_1 },
      { side: 'counter', quote: Q_NO_HOLDER_2 },
    ],
  }]));
  assert.deepEqual(eNoHolder, {
    ok: true,
    rows: [{
      index: 0,
      cues: [
        { index: 0, side: 'support', match: 'unique', points: [{ chapterIndex: 0, offset: 0, line: 1 }], more: false },
        { index: 1, side: 'counter', match: 'unique', points: [{ chapterIndex: 0, offset: 8, line: 2 }], more: false },
      ],
    }],
  });

  // 4) 持有人未变但状态改变：根明确 holder，后一条只改 state；holderAt 仍指根，不因后文状态空掉。
  const held = buildHeldThenStateChain();
  const h4Chapters = deepFreeze([{ chapterId: 'H4', revisionId: REV4, text: H4_TEXT }]);
  const dHeld = traceHoldingTrail(holdingInput(h4Chapters, held.holdingId, held.records));
  assert.deepEqual(dHeld, {
    ok: true,
    state: 'located',
    steps: [
      { index: 0, check: 'unique', point: { offset: 0, line: 1 } },
      { index: 1, check: 'unique', point: { offset: 10, line: 2 } },
    ],
    holderAt: 0,
  }, '后一条没有 changes.holder 时，最后有据持有人仍是根事件');
});

/* ------------------------------------------------------------------ */
/* DE3 断链 vs 有字：原文命中不修补断链；链有效也不替审稿者裁定话意    */
/* ------------------------------------------------------------------ */

test('DE3 原文有字不能修补断链，链有效也不能替审稿者裁定话意', () => {
  const { chain1Records, chain1HoldingId } = buildNameChains();
  const chapters = mainChapters();

  // 结构合法、依据原句都在 H1 且可唯一定位，但第二条事件的前驱不存在：D 必须整链失败，不给半截链。
  const brokenRecords = deepFreeze([
    {
      recordId: 'br-1',
      kind: 'holding',
      holdingId: 'HB',
      branchId: 'S1',
      subject: 'W8',
      subjectKind: 'item',
      changes: { holder: P01, state: 'W8在P01手里' },
      basis: { chapterId: 'H1', revisionId: REV1, quote: Q_TAKE },
    },
    {
      recordId: 'br-2',
      kind: 'holding',
      holdingId: 'HB',
      branchId: 'S1',
      subject: 'W8',
      subjectKind: 'item',
      changes: { holder: P02, state: 'W8交给P02' },
      basis: { chapterId: 'H1', revisionId: REV1, quote: Q_HANDOFF },
      previousRecordId: 'br-ghost',
    },
  ]);
  for (const record of brokenRecords) {
    assert.equal(parseStoryRecord(record).ok, true, '断链夹具本身必须是结构合法的 047 记录');
  }
  const dBroken = traceHoldingTrail(holdingInput(chapters, 'HB', brokenRecords));
  assert.deepEqual(dBroken, { ok: false, code: 'chain' }, '前驱缺失即断链，不能因原文有字输出半截链');
  assert.deepEqual(Object.keys(dBroken).sort(), ['code', 'ok'], '失败只给 ok/code 两键');

  // 同一批章节与同一批原句，E 能分别找到支持与反向的字面位置；它既不能修补 D 的链，也不裁定哪边为真。
  const eForBroken = locateClaimPassages(claimInput(chapters, [{
    id: 'claim-broken-chain',
    cues: [
      { side: 'support', quote: Q_HANDOFF },
      { side: 'counter', quote: Q_TAKE },
    ],
  }]));
  assert.deepEqual(eForBroken, {
    ok: true,
    rows: [{
      index: 0,
      cues: [
        { index: 0, side: 'support', match: 'unique', points: [{ chapterIndex: 0, offset: 9, line: 2 }], more: false },
        { index: 1, side: 'counter', match: 'unique', points: [{ chapterIndex: 0, offset: 0, line: 1 }], more: false },
      ],
    }],
  }, '原文命中只证明字面位置，不修补断链');

  // 链完全有效时，D 只给逐项位置与 holderAt；E 支持/反向都找得到，但两者都不输出真假或叙事完成判断。
  const dValid = traceHoldingTrail(holdingInput(chapters, chain1HoldingId, chain1Records));
  assert.equal(dValid.ok, true);
  assert.equal(dValid.state, 'located');
  assert.equal(dValid.holderAt, 1);
  const eValid = locateClaimPassages(claimInput(chapters, [{
    id: 'claim-valid-chain',
    cues: [
      { side: 'support', quote: Q_HANDOFF },
      { side: 'counter', quote: Q_COUNTER },
    ],
  }]));
  assert.equal(eValid.ok, true);
  assert.equal(eValid.rows[0].cues[0].match, 'unique');
  assert.equal(eValid.rows[0].cues[1].match, 'unique');
  for (const [name, result] of [['D', dValid], ['E', eValid]]) {
    const text = JSON.stringify(result);
    for (const forbidden of ['verdict', 'truth', 'score', 'adopted', 'heard', 'fulfilled', 'completed', 'narrative', 'W8', P01, P02]) {
      assert.equal(text.includes(forbidden), false, `${name} 结果不得包含 ${forbidden}`);
    }
  }
  assert.deepEqual(Object.keys(dValid).sort(), ['holderAt', 'ok', 'state', 'steps']);
});
