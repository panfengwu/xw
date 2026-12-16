/**
 * 0.2.38：本版实说与实听的最小端到端链路。
 * 实际 select/next 产生的短引用驱动 freeze → read → review → preview，冷读只用工作记录。
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createActorTool } from '../dist/adapters/desktop/actor-tools.js';
import { createWritingToolDefinitions } from '../dist/adapters/desktop/tools.js';
import { createStageTrialRuntime } from '../dist/adapters/desktop/stage-trial.js';
import { StageSpeechEvidence } from '../dist/application/stage-speech.js';
import { WritingService } from '../dist/application/writing-service.js';
import { parseStageTrialSpeechDraft, parseStageTrialSpeechVersionRecord, readStageTrialSpeechFromWork } from '../dist/domain/stage-speech.js';
import { createFakeActorRuntime } from './support/fake-actor-runtime.mjs';
import { createFakeDshHost } from './support/fake-dsh-host.mjs';
import { createFixture } from './support/fixtures.mjs';

const emptyMaterials = {
  async load() { return { ok: true, knowledge: [], relationships: [] }; },
};

async function setup(t, {
  responses = {}, materials = emptyMaterials, maxConcurrent = 4, runtime: providedRuntime,
  participants = [{ holder: 'P01', feedback: 'now' }, { holder: 'P02', feedback: 'now' }],
} = {}) {
  const fixture = await createFixture({
    title: '实说实听·编号夹具',
    branches: [{ id: 'main', title: '主线', dir: '正文', chapters: { '第001章-起点.md': '（占位）前章原文。\n' } }],
  });
  t.after(() => fixture.cleanup());
  const host = createFakeDshHost({ root: fixture.root });
  t.after(() => host.dispose());
  const sessionId = fixture.ctx.sessionId;
  const exec = host.exec({ id: sessionId, session: { id: sessionId, header: { cwd: fixture.root } } });
  const runtime = providedRuntime ?? createFakeActorRuntime({ responses });
  const speech = new StageSpeechEvidence({ nextRef: (() => { let n = 0; return () => `speech-test-${String(++n)}`; })() });
  const stageRuntime = createStageTrialRuntime();
  for (const definition of createWritingToolDefinitions(
    host.ctx, undefined, false, undefined, false, undefined, true, stageRuntime, true, speech,
  )) host.ctx.tools.register(definition);
  const actor = createActorTool({
    ctx: host.ctx, actorPreset: 'writing-character-actor', ensurePreset: async () => ({ ok: true }),
    maxConcurrent, timeoutMs: 2000, maxBeats: 2, stageTrialOnly: true,
    speechEvidence: speech, materials,
    createRuntime: () => runtime,
  });
  t.after(() => actor.dispose());
  host.ctx.tools.register(actor.tool);
  const action = async (name, args = {}) => {
    const definition = host.registered.get(name);
    assert.ok(definition, `缺少工具 ${name}`);
    const value = await definition.execute(args, exec);
    const rendered = definition.output.render({}, value).filter(block => block.type === 'text')
      .map(block => block.text).join('');
    return { value, rendered };
  };
  const call = async (name, args = {}) => (await action(name, args)).value;
  const begun = await call('writing_begin', {});
  assert.equal(begun.ok, true, JSON.stringify(begun));
  const continuationId = begun.continuationId;
  const opened = await call('writing_actor_stage', {
    action: 'open', continuationId,
    scene: { location: '当铺', participants },
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const work = async () => JSON.parse(await readFile(join(fixture.root, '.writing', 'work', `${continuationId}.json`), 'utf8'));
  return { fixture, host, sessionId, exec, runtime, speech, actor, action, call, continuationId, opened, work };
}

async function freezeReviewPreviewMany(call, continuationId, draftText, speechRetentions) {
  const frozen = await call('writing_draft', {
    continuationId, text: draftText,
    ...(speechRetentions.length === 0 ? {} : { speechRetentions }),
  });
  assert.equal(frozen.ok, true, JSON.stringify(frozen));
  const read = await call('writing_read_draft', { continuationId, draftId: frozen.draftId });
  assert.equal(read.ok, true, JSON.stringify(read));
  assert.equal(read.text, draftText);
  const reviewed = await call('writing_review', {
    continuationId, draftId: frozen.draftId, verdict: 'pass', summary: '同版回读通过。', findings: [],
  });
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  const preview = await call('writing_preview', { continuationId, draftId: frozen.draftId });
  assert.equal(preview.ok, true, JSON.stringify(preview));
  return { frozen, read, reviewed, preview };
}

async function freezeReviewPreview(call, continuationId, draftText, speechRef, relation = 'keep') {
  return freezeReviewPreviewMany(call, continuationId, draftText, speechRef === undefined ? [] : [{ speechRef, relation }]);
}

function renderedSpeechRefs(rendered) {
  return [...new Set(rendered.match(/speech-test-\d+/gu) ?? [])];
}

function exactRenderedSpeechRef(rendered) {
  const refs = renderedSpeechRefs(rendered);
  assert.equal(refs.length, 1, `主笔渲染里应有唯一可用的短引用：${rendered}`);
  return refs[0];
}

async function coldReadFor(f, continuationId, versionId) {
  const cold = new WritingService({
    author: f.fixture.author, clock: f.fixture.backend.clock, ids: f.fixture.backend.ids, hasher: f.fixture.backend.hasher,
  }, { stageTrialOnly: true });
  return cold.readStageTrialSpeech({
    sessionId: f.sessionId, workspace: f.fixture.backend.workspace,
  }, { continuationId, versionId });
}

async function coldRead(f, versionId) {
  return coldReadFor(f, f.continuationId, versionId);
}

function coldReadFresh(workPath, versionId) {
  const helper = fileURLToPath(new URL('./support/fresh-cold-read.mjs', import.meta.url));
  const child = spawnSync(process.execPath, [helper, workPath, versionId], { encoding: 'utf8' });
  assert.equal(child.status, 0, `${child.stdout}\n${child.stderr}`);
  return JSON.parse(child.stdout);
}

function previewOf(work, previewId) {
  const preview = work.previews.find(item => item.previewId === previewId);
  assert.ok(preview, '预览记录应存在');
  return preview;
}

function runtimeWithVerification(responses, unverified) {
  const base = createFakeActorRuntime({ responses });
  return {
    calls: base.calls,
    preflight: input => base.preflight(input),
    async run(request) {
      const outcome = await base.run(request);
      if (outcome.status === 'candidate' && unverified(request)) {
        return { ...outcome, evidence: { ...outcome.evidence, requestVerified: false } };
      }
      return outcome;
    },
  };
}

async function dispatchSelectP01(f, actor = 'P01') {
  const dispatched = await f.call('writing_actor_stage', { action: 'dispatch', sceneId: f.opened.scene.sceneId });
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const candidate = dispatched.rows.find(row => row.actor === actor).candidate;
  assert.ok(candidate, JSON.stringify(dispatched));
  const selected = await f.call('writing_actor_stage', {
    action: 'select', sceneId: f.opened.scene.sceneId, candidateIds: [candidate.candidateId],
  });
  assert.equal(selected.ok, true, JSON.stringify(selected));
  return { dispatched, candidate, selected };
}

function speechItemsFromRender(rendered) {
  const line = rendered.split(/\r?\n/u).find(item => item.includes('逐人说听项引用'));
  assert.ok(line, `主笔渲染里应有逐人说听项引用：${rendered}`);
  const payload = line.slice(line.indexOf('：') + 1);
  const entries = payload.split('；').map(pair => {
    const parts = pair.split('→');
    assert.equal(parts.length, 2, `逐项引用格式应为说者→项引用：${pair}`);
    assert.equal(parts[1].startsWith('utt-'), true, `项引用应使用独立 utt- 前缀：${parts[1]}`);
    return [parts[0], parts[1]];
  });
  assert.equal(new Set(entries.map(entry => entry[0])).size, entries.length);
  assert.equal(new Set(entries.map(entry => entry[1])).size, entries.length);
  return new Map(entries);
}

async function dispatchSelectActors(f, actors) {
  const dispatched = await f.call('writing_actor_stage', { action: 'dispatch', sceneId: f.opened.scene.sceneId });
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const candidates = actors.map(actor => {
    const row = dispatched.rows.find(item => item.actor === actor);
    assert.ok(row?.candidate, JSON.stringify(dispatched));
    return row.candidate;
  });
  const selected = await f.action('writing_actor_stage', {
    action: 'select', sceneId: f.opened.scene.sceneId,
    candidateIds: candidates.map(candidate => candidate.candidateId),
  });
  assert.equal(selected.value.ok, true, JSON.stringify(selected.value));
  return { dispatched, candidates, selected: selected.value, rendered: selected.rendered };
}

function syntheticScene(f, sceneId) {
  return { ...f.opened.scene, sceneId, registered: true, opening: false, beat: 1, epoch: 1, withdrawn: false };
}

function syntheticSpeakGroup(f, scene, beat) {
  const candidateId = (actor) => `syn:${String(beat)}:${actor}`;
  const selected = ['P01', 'P02'].map(actor => ({
    candidateId: candidateId(actor), actor, outcome: 'speak', text: 'SAME-LINE',
  }));
  const selection = f.speech.select({
    scene, beat, epoch: beat, selected,
    verifiedCandidateIds: new Set(selected.map(candidate => candidate.candidateId)),
  });
  assert.ok(selection);
  return { scene, beat, selection, candidateIds: selected.map(candidate => candidate.candidateId) };
}

async function stageP01P03P02(t, mode) {
  const f = await setup(t, {
    participants: [
      { holder: 'P01', feedback: 'now' },
      { holder: 'P02', feedback: 'now' },
      { holder: 'P03', feedback: 'now' },
    ],
    responses: {
      P01: [{ outcome: 'speak', text: 'X01-X02-X03', actionText: 'M01' }],
      P02: [{ outcome: 'silent' }, { outcome: 'speak', text: 'Y02' }],
      P03: [{ outcome: 'speak', text: 'Q04' }],
    },
  });
  const first = await dispatchSelectActors(f, ['P01', 'P03']);
  const p01Candidate = first.candidates[0].candidateId;
  const views = [];
  let spokenCuts;
  if (mode === 'heard_saw') {
    views.push({ fromCandidateId: p01Candidate, toHolder: 'P02', fragment: 'X01-X02', basis: '听到了', channel: 'heard', recognizedFrom: 'P01' });
    views.push({ fromCandidateId: p01Candidate, toHolder: 'P02', fragment: 'M01', basis: '看见动作', channel: 'saw' });
    spokenCuts = [{ fromCandidateId: p01Candidate, spoken: 'X01-X02' }];
  } else if (mode === 'half_saw') {
    views.push({ fromCandidateId: p01Candidate, toHolder: 'P02', fragment: 'X01', basis: '只听清半句', channel: 'half_heard' });
    views.push({ fromCandidateId: p01Candidate, toHolder: 'P02', fragment: 'M01', basis: '看见动作', channel: 'saw' });
    spokenCuts = [{ fromCandidateId: p01Candidate, spoken: 'X01-X02' }];
  } else {
    views.push({ fromCandidateId: p01Candidate, toHolder: 'P02', fragment: 'M01', basis: '只看见动作', channel: 'saw' });
  }
  const next = await f.action('writing_actor_stage', {
    action: 'next', sceneId: f.opened.scene.sceneId, views,
    ...(spokenCuts === undefined ? {} : { spokenCuts }),
  });
  assert.equal(next.value.ok, true, JSON.stringify(next.value));
  const p02Row = next.value.rows.find(row => row.actor === 'P02');
  assert.ok(p02Row?.candidate, JSON.stringify(next.value));
  const second = await f.action('writing_actor_stage', {
    action: 'select', sceneId: f.opened.scene.sceneId, candidateIds: [p02Row.candidate.candidateId],
  });
  assert.equal(second.value.ok, true, JSON.stringify(second.value));
  const firstItems = speechItemsFromRender(next.rendered);
  const secondItems = speechItemsFromRender(second.rendered);
  return {
    f, mode, first, next, second,
    p01Group: next.value.speechRef,
    p02Group: second.value.speechRef,
    p01Item: firstItems.get('P01'),
    p03Item: firstItems.get('P03'),
    p02Item: secondItems.get('P02'),
  };
}

test('0.2.38 截话：只留实际前缀和听者片段，试读成功后才能在冷读核出版本', async t => {
  const privateNote = 'CANARY-私念-不能进入本版说听';
  const f = await setup(t, {
    responses: { P01: [{ outcome: 'speak', text: 'X01-X02-X03', privateNote }], P02: [{ outcome: 'silent' }, { outcome: 'silent' }] },
  });
  const dispatched = await f.call('writing_actor_stage', { action: 'dispatch', sceneId: f.opened.scene.sceneId });
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const p01 = dispatched.rows.find(row => row.actor === 'P01').candidate;
  assert.ok(p01);
  const selected = await f.call('writing_actor_stage', {
    action: 'select', sceneId: f.opened.scene.sceneId, candidateIds: [p01.candidateId],
  });
  assert.equal(selected.ok, true, JSON.stringify(selected));
  assert.equal(typeof selected.speechRef, 'string');
  const next = await f.call('writing_actor_stage', {
    action: 'next', sceneId: f.opened.scene.sceneId,
    views: [{ fromCandidateId: p01.candidateId, toHolder: 'P02', fragment: 'X01-X02', basis: '听见一半', channel: 'heard' }],
    spokenCuts: [{ fromCandidateId: p01.candidateId, spoken: 'X01-X02' }],
  });
  assert.equal(next.ok, true, JSON.stringify(next));
  assert.equal(next.speechRef, selected.speechRef);
  assert.ok(next.rows.some(row => row.actor === 'P02' && row.status === 'silent'));

  const beforeFreeze = await f.work();
  assert.equal(JSON.stringify(beforeFreeze).includes('X01-X02-X03'), false, 'freeze 前不把候选写进 work');
  const drafted = await freezeReviewPreview(f.call, f.continuationId, '周安只说了“X01-X02”。\n', selected.speechRef);
  assert.equal(drafted.preview.ok, true);
  const work = await f.work();
  const preview = work.previews.find(item => item.previewId === drafted.preview.previewId);
  assert.ok(preview.trialSource);
  assert.ok(preview.stageSpeech, '成功试读后才写入版本记录');
  assert.equal(preview.stageSpeech.versionId, preview.trialSource.versionId);
  assert.deepEqual(preview.stageSpeech.entries, [{
    relation: 'keep',
    utterances: [{
      speaker: 'P01',
      text: 'X01-X02',
      heard: [{ holder: 'P02', fragment: 'X01-X02', channel: 'heard' }],
      heardState: 'complete',
    }],
  }]);
  assert.equal(JSON.stringify(preview.stageSpeech).includes('X03'), false);
  assert.equal(JSON.stringify(preview.stageSpeech).includes(privateNote), false);
  const cold = new WritingService({
    author: f.fixture.author, clock: f.fixture.backend.clock, ids: f.fixture.backend.ids, hasher: f.fixture.backend.hasher,
  }, { stageTrialOnly: true });
  const read = await cold.readStageTrialSpeech({
    sessionId: f.sessionId, workspace: f.fixture.backend.workspace,
  }, { continuationId: f.continuationId, versionId: preview.trialSource.versionId });
  assert.equal(read.ok, true, JSON.stringify(read));
  assert.equal(read.status, 'recorded');
  assert.equal(read.partial, false);
  assert.deepEqual(read.entries, preview.stageSpeech.entries);
  assert.deepEqual(readStageTrialSpeechFromWork(work, preview.trialSource.versionId).entries, preview.stageSpeech.entries);
});

test('0.2.38 说全听半与只听动作：本人全句、听者实际片段和未听闻分别保留', async t => {
  const full = await setup(t, {
    responses: { P01: [{ outcome: 'speak', text: 'X01-X02-X03' }], P02: [{ outcome: 'silent' }, { outcome: 'silent' }] },
  });
  const dispatched = await full.call('writing_actor_stage', { action: 'dispatch', sceneId: full.opened.scene.sceneId });
  const p01 = dispatched.rows.find(row => row.actor === 'P01').candidate;
  const selected = await full.call('writing_actor_stage', {
    action: 'select', sceneId: full.opened.scene.sceneId, candidateIds: [p01.candidateId],
  });
  const next = await full.call('writing_actor_stage', {
    action: 'next', sceneId: full.opened.scene.sceneId,
    views: [{ fromCandidateId: p01.candidateId, toHolder: 'P02', fragment: 'X01', basis: '只听清开头', channel: 'half_heard' }],
  });
  assert.equal(next.ok, true, JSON.stringify(next));
  const fullDraft = await freezeReviewPreview(full.call, full.continuationId, '（占位）周安说了一整句，许棠只听见开头。\n', selected.speechRef);
  const fullPreview = previewOf(await full.work(), fullDraft.preview.previewId);
  assert.deepEqual(fullPreview.stageSpeech.entries[0].utterances[0], {
    speaker: 'P01', text: 'X01-X02-X03',
    heard: [{ holder: 'P02', fragment: 'X01', channel: 'half_heard' }], heardState: 'complete',
  });
  assert.equal(fullPreview.stageSpeech.entries[0].utterances[0].heard[0].fragment, 'X01', '听者片段不补成整句');

  const action = await setup(t, {
    responses: {
      P01: [{ outcome: 'speak', text: 'X01-X02-X03', actionText: 'M01' }],
      P02: [{ outcome: 'silent' }, { outcome: 'silent' }],
    },
  });
  const actionDispatch = await action.call('writing_actor_stage', { action: 'dispatch', sceneId: action.opened.scene.sceneId });
  const actionP01 = actionDispatch.rows.find(row => row.actor === 'P01').candidate;
  const actionSelected = await action.call('writing_actor_stage', {
    action: 'select', sceneId: action.opened.scene.sceneId, candidateIds: [actionP01.candidateId],
  });
  const actionNext = await action.call('writing_actor_stage', {
    action: 'next', sceneId: action.opened.scene.sceneId,
    views: [{ fromCandidateId: actionP01.candidateId, toHolder: 'P02', fragment: 'M01', basis: '只看见动作', channel: 'saw' }],
  });
  assert.equal(actionNext.ok, true, JSON.stringify(actionNext));
  const actionDraft = await freezeReviewPreview(action.call, action.continuationId, '（占位）周安只做了动作。\n', actionSelected.speechRef);
  const actionPreview = previewOf(await action.work(), actionDraft.preview.previewId);
  assert.deepEqual(actionPreview.stageSpeech.entries[0].utterances[0], {
    speaker: 'P01', text: 'X01-X02-X03', heard: [], heardState: 'none',
  });
  assert.equal(JSON.stringify(actionPreview.stageSpeech).includes('M01'), false);
  assert.equal((await coldRead(action, actionPreview.trialSource.versionId)).partial, true);
});

test('0.2.38 未唤醒、缺料与失败：不把安排、next.ok 或视图当成实际听取', async t => {
  const unawake = await setup(t, {
    responses: {
      P01: [{ outcome: 'speak', text: 'X01-X02-X03' }, { outcome: 'silent' }],
      P02: [{ outcome: 'silent' }, { outcome: 'silent' }],
    },
  });
  const unawakeSelected = await dispatchSelectP01(unawake);
  const unawakeNext = await unawake.call('writing_actor_stage', {
    action: 'next', sceneId: unawake.opened.scene.sceneId,
    views: [{ fromCandidateId: unawakeSelected.candidate.candidateId, toHolder: 'P02', fragment: 'X01-X02-X03', basis: '并非本次唤醒', channel: 'heard' }],
    wake: ['P01'],
  });
  assert.equal(unawakeNext.ok, true, JSON.stringify(unawakeNext));
  assert.equal(unawakeNext.rows.some(row => row.actor === 'P02'), false);
  const unawakeDraft = await freezeReviewPreview(unawake.call, unawake.continuationId, '（占位）周安说话，许棠这拍没有唤醒。\n', unawakeSelected.selected.speechRef);
  const unawakeUtterance = previewOf(await unawake.work(), unawakeDraft.preview.previewId).stageSpeech.entries[0].utterances[0];
  assert.deepEqual(unawakeUtterance.heard, []);
  assert.equal(unawakeUtterance.heardState, 'undecided');
  assert.equal(unawakeUtterance.speaker, 'P01');
  assert.equal(unawakeUtterance.text, 'X01-X02-X03');

  const missing = await setup(t, {
    responses: { P01: [{ outcome: 'speak', text: 'X01-X02-X03' }, { outcome: 'silent' }] },
    materials: {
      async load({ actor }) {
        if (actor === 'P02') return { ok: false, code: 'no_material', message: '缺料' };
        return { ok: true, knowledge: [], relationships: [] };
      },
    },
  });
  const missingDispatch = await missing.call('writing_actor_stage', { action: 'dispatch', sceneId: missing.opened.scene.sceneId });
  assert.equal(missingDispatch.rows.find(row => row.actor === 'P02').status, 'missing_material');
  const missingP01 = missingDispatch.rows.find(row => row.actor === 'P01').candidate;
  const missingSelected = await missing.call('writing_actor_stage', {
    action: 'select', sceneId: missing.opened.scene.sceneId, candidateIds: [missingP01.candidateId],
  });
  const missingNext = await missing.call('writing_actor_stage', {
    action: 'next', sceneId: missing.opened.scene.sceneId,
    views: [{ fromCandidateId: missingP01.candidateId, toHolder: 'P02', fragment: 'X01-X02-X03', basis: '缺料未发请求', channel: 'heard' }],
  });
  assert.equal(missingNext.ok, true, JSON.stringify(missingNext));
  const missingDraft = await freezeReviewPreview(missing.call, missing.continuationId, '（占位）周安说话，许棠缺料。\n', missingSelected.speechRef);
  const missingUtterance = previewOf(await missing.work(), missingDraft.preview.previewId).stageSpeech.entries[0].utterances[0];
  assert.deepEqual(missingUtterance.heard, []);
  assert.equal(missingUtterance.heardState, 'undecided');

  const failed = await setup(t, {
    responses: {
      P01: [{ outcome: 'speak', text: 'X01-X02-X03' }],
      P02: [{ outcome: 'silent' }, { kind: 'failed', code: 'actor_failed', message: '请求核验失败' }],
    },
  });
  const failedSelected = await dispatchSelectP01(failed);
  const failedNext = await failed.call('writing_actor_stage', {
    action: 'next', sceneId: failed.opened.scene.sceneId,
    views: [{ fromCandidateId: failedSelected.candidate.candidateId, toHolder: 'P02', fragment: 'X01-X02-X03', basis: '未核验请求', channel: 'heard' }],
  });
  assert.equal(failedNext.ok, true, JSON.stringify(failedNext));
  assert.equal(failedNext.rows.find(row => row.actor === 'P02').status, 'failed');
  const failedDraft = await freezeReviewPreview(failed.call, failed.continuationId, '（占位）周安说话，许棠请求失败。\n', failedSelected.selected.speechRef);
  const failedUtterance = previewOf(await failed.work(), failedDraft.preview.previewId).stageSpeech.entries[0].utterances[0];
  assert.deepEqual(failedUtterance.heard, []);
  assert.equal(failedUtterance.heardState, 'undecided');
});

test('0.2.38 建议、末拍与失败转送：propose 不进发言，末拍可只记本人，失败不带走旧听闻', async t => {
  const propose = await setup(t, {
    responses: { P01: [{ outcome: 'propose', text: 'X01-X02-X03' }], P02: [{ outcome: 'silent' }, { outcome: 'silent' }] },
  });
  const proposeDispatch = await propose.call('writing_actor_stage', { action: 'dispatch', sceneId: propose.opened.scene.sceneId });
  const proposeP01 = proposeDispatch.rows.find(row => row.actor === 'P01').candidate;
  const proposeSelected = await propose.call('writing_actor_stage', {
    action: 'select', sceneId: propose.opened.scene.sceneId, candidateIds: [proposeP01.candidateId],
  });
  assert.equal(proposeSelected.ok, true);
  assert.equal(Object.hasOwn(proposeSelected, 'speechRef'), false);
  const proposeNext = await propose.call('writing_actor_stage', {
    action: 'next', sceneId: propose.opened.scene.sceneId,
    views: [{ fromCandidateId: proposeP01.candidateId, toHolder: 'P02', fragment: 'X01-X02-X03', basis: '听到了建议', channel: 'heard' }],
  });
  assert.equal(proposeNext.ok, true, JSON.stringify(proposeNext));
  const proposeDraft = await freezeReviewPreview(propose.call, propose.continuationId, '（占位）周安只提出另一种走法。\n');
  assert.equal(previewOf(await propose.work(), proposeDraft.preview.previewId).stageSpeech, undefined);
  assert.equal((await coldRead(propose, previewOf(await propose.work(), proposeDraft.preview.previewId).trialSource.versionId)).status, 'missing');

  const last = await setup(t, {
    responses: { P01: [{ outcome: 'speak', text: 'X01-X02-X03' }], P02: [{ outcome: 'silent' }] },
  });
  const lastSelected = await dispatchSelectP01(last);
  const lastDraft = await freezeReviewPreview(last.call, last.continuationId, '（占位）末拍只记本人说过。\n', lastSelected.selected.speechRef);
  const lastPreview = previewOf(await last.work(), lastDraft.preview.previewId);
  assert.equal(JSON.stringify(lastPreview.stageSpeech).includes('P02'), false);
  assert.deepEqual(lastPreview.stageSpeech.entries[0].utterances[0], {
    speaker: 'P01', text: 'X01-X02-X03', heard: [], heardState: 'none',
  });
  const lastRead = await coldRead(last, lastPreview.trialSource.versionId);
  assert.equal(lastRead.status, 'recorded');
  assert.equal(lastRead.partial, true);

  const boundary = await setup(t, {
    responses: { P01: [{ outcome: 'speak', text: 'X01-X02-X03' }], P02: [{ outcome: 'silent' }, { outcome: 'silent' }] },
  });
  const boundarySelected = await dispatchSelectP01(boundary);
  const rejected = await boundary.call('writing_actor_stage', {
    action: 'next', sceneId: boundary.opened.scene.sceneId,
    views: [{ fromCandidateId: boundarySelected.candidate.candidateId, toHolder: 'P02', fragment: 'X03', basis: '越界片段', channel: 'heard' }],
    spokenCuts: [{ fromCandidateId: boundarySelected.candidate.candidateId, spoken: 'X01-X02' }],
  });
  assert.equal(rejected.ok, false, JSON.stringify(rejected));
  assert.equal(rejected.code, 'stage_delivery_fragment_invalid');
  const boundaryDraft = await freezeReviewPreview(boundary.call, boundary.continuationId, '（占位）失败转送不能进入新稿。\n', boundarySelected.selected.speechRef);
  const boundaryPreview = previewOf(await boundary.work(), boundaryDraft.preview.previewId);
  assert.deepEqual(boundaryPreview.stageSpeech.entries[0].utterances[0], {
    speaker: 'P01', text: 'X01-X02-X03', heard: [], heardState: 'none',
  });
  assert.equal((await coldRead(boundary, boundaryPreview.trialSource.versionId)).partial, true);
});

test('0.2.38 重选只收最终选用；撤场后旧引用明确拒绝，不静默丢掉', async t => {
  const reselect = await setup(t, {
    responses: {
      P01: [{ outcome: 'speak', text: 'X01-X02-X03' }],
      P02: [{ outcome: 'speak', text: 'Y01-Y02' }],
    },
  });
  const reselectDispatch = await reselect.call('writing_actor_stage', { action: 'dispatch', sceneId: reselect.opened.scene.sceneId });
  const p01 = reselectDispatch.rows.find(row => row.actor === 'P01').candidate;
  const p02 = reselectDispatch.rows.find(row => row.actor === 'P02').candidate;
  const first = await reselect.call('writing_actor_stage', {
    action: 'select', sceneId: reselect.opened.scene.sceneId, candidateIds: [p01.candidateId],
  });
  assert.equal(first.ok, true);
  const second = await reselect.call('writing_actor_stage', {
    action: 'select', sceneId: reselect.opened.scene.sceneId, candidateIds: [p02.candidateId],
  });
  assert.equal(second.ok, true);
  assert.equal(second.speechRef, first.speechRef, '同一拍重选仍引用最终选用');
  const draft = await freezeReviewPreview(reselect.call, reselect.continuationId, '（占位）最终选用第二人。\n', second.speechRef);
  const preview = previewOf(await reselect.work(), draft.preview.previewId);
  assert.deepEqual(preview.stageSpeech.entries[0].utterances, [{
    speaker: 'P02', text: 'Y01-Y02', heard: [], heardState: 'none',
  }]);
  assert.equal(JSON.stringify(preview.stageSpeech).includes('X01-X02-X03'), false);

  const withdraw = await setup(t, {
    responses: { P01: [{ outcome: 'speak', text: 'X01-X02-X03' }], P02: [{ outcome: 'silent' }] },
  });
  const withdrawSelected = await dispatchSelectP01(withdraw);
  const withdrawn = await withdraw.call('writing_actor_stage', { action: 'withdraw', sceneId: withdraw.opened.scene.sceneId });
  assert.equal(withdrawn.ok, true);
  const rejected = await withdraw.call('writing_draft', {
    continuationId: withdraw.continuationId, text: '（占位）撤场后的稿。\n',
    speechRetentions: [{ speechRef: withdrawSelected.selected.speechRef, relation: 'keep' }],
  });
  assert.equal(rejected.ok, false, JSON.stringify(rejected));
  assert.equal(rejected.code, 'stage_trial_speech_ref_invalid');
  const workAfter = await withdraw.work();
  assert.equal(workAfter.drafts.length, 0, '失效引用不落半份冻结稿');
  const noRef = await withdraw.call('writing_draft', { continuationId: withdraw.continuationId, text: '（占位）无引用照旧可写。\n' });
  assert.equal(noRef.ok, true, JSON.stringify(noRef));

  const toPropose = await setup(t, {
    responses: { P01: [{ outcome: 'speak', text: 'X01-X02-X03' }], P02: [{ outcome: 'propose', text: 'P02 的建议' }] },
  });
  const toProposeDispatch = await toPropose.call('writing_actor_stage', { action: 'dispatch', sceneId: toPropose.opened.scene.sceneId });
  const toProposeP01 = toProposeDispatch.rows.find(row => row.actor === 'P01').candidate;
  const toProposeP02 = toProposeDispatch.rows.find(row => row.actor === 'P02').candidate;
  const firstSpeak = await toPropose.call('writing_actor_stage', {
    action: 'select', sceneId: toPropose.opened.scene.sceneId, candidateIds: [toProposeP01.candidateId],
  });
  assert.equal(typeof firstSpeak.speechRef, 'string');
  const finallyPropose = await toPropose.call('writing_actor_stage', {
    action: 'select', sceneId: toPropose.opened.scene.sceneId, candidateIds: [toProposeP02.candidateId],
  });
  assert.equal(finallyPropose.ok, true);
  assert.equal(Object.hasOwn(finallyPropose, 'speechRef'), false);
  const stale = await toPropose.call('writing_draft', {
    continuationId: toPropose.continuationId, text: '（占位）最终重选成提议。\n',
    speechRetentions: [{ speechRef: firstSpeak.speechRef, relation: 'keep' }],
  });
  assert.equal(stale.ok, false);
  assert.equal(stale.code, 'stage_trial_speech_ref_invalid');
});

test('0.2.38 两名听者各自片段与认源：完整听闻保留来源，匿名半句不补人名', async t => {
  const f = await setup(t, {
    participants: [
      { holder: 'P01', feedback: 'now' },
      { holder: 'P02', feedback: 'now' },
      { holder: 'P03', feedback: 'now' },
    ],
    responses: {
      P01: [{ outcome: 'speak', text: 'X01-X02-X03' }],
      P02: [{ outcome: 'silent' }, { outcome: 'silent' }],
      P03: [{ outcome: 'silent' }, { outcome: 'silent' }],
    },
  });
  const dispatched = await f.call('writing_actor_stage', { action: 'dispatch', sceneId: f.opened.scene.sceneId });
  const p01 = dispatched.rows.find(row => row.actor === 'P01').candidate;
  const selected = await f.call('writing_actor_stage', {
    action: 'select', sceneId: f.opened.scene.sceneId, candidateIds: [p01.candidateId],
  });
  const next = await f.call('writing_actor_stage', {
    action: 'next', sceneId: f.opened.scene.sceneId,
    views: [
      { fromCandidateId: p01.candidateId, toHolder: 'P02', fragment: 'X01-X02', basis: '听清并认出', channel: 'heard', recognizedFrom: 'P01' },
      { fromCandidateId: p01.candidateId, toHolder: 'P03', fragment: 'X01', basis: '只听见半句', channel: 'half_heard' },
    ],
    spokenCuts: [{ fromCandidateId: p01.candidateId, spoken: 'X01-X02' }],
  });
  assert.equal(next.ok, true, JSON.stringify(next));
  const draft = await freezeReviewPreview(f.call, f.continuationId, '（占位）一人听全、一人只听半句。\n', selected.speechRef);
  const preview = previewOf(await f.work(), draft.preview.previewId);
  assert.deepEqual(preview.stageSpeech.entries[0].utterances[0], {
    speaker: 'P01',
    text: 'X01-X02',
    heard: [
      { holder: 'P02', fragment: 'X01-X02', channel: 'heard', recognizedFrom: 'P01' },
      { holder: 'P03', fragment: 'X01', channel: 'half_heard' },
    ],
    heardState: 'complete',
  });
  assert.equal('recognizedFrom' in preview.stageSpeech.entries[0].utterances[0].heard[1], false);
});

test('0.2.38 两拍末句分别保留：next 只更新上一拍，新拍选用另建引用', async t => {
  const f = await setup(t, {
    responses: {
      P01: [{ outcome: 'speak', text: 'X01-X02-X03' }],
      P02: [{ outcome: 'silent' }, { outcome: 'speak', text: 'Y01-Y02' }],
    },
  });
  const firstSelected = await dispatchSelectP01(f);
  const next = await f.call('writing_actor_stage', {
    action: 'next', sceneId: f.opened.scene.sceneId,
    views: [{ fromCandidateId: firstSelected.candidate.candidateId, toHolder: 'P02', fragment: 'X01-X02', basis: '听到了', channel: 'heard' }],
    spokenCuts: [{ fromCandidateId: firstSelected.candidate.candidateId, spoken: 'X01-X02' }],
  });
  assert.equal(next.ok, true, JSON.stringify(next));
  assert.equal(next.speechRef, firstSelected.selected.speechRef);
  const p02 = next.rows.find(row => row.actor === 'P02').candidate;
  assert.ok(p02);
  const second = await f.call('writing_actor_stage', {
    action: 'select', sceneId: f.opened.scene.sceneId, candidateIds: [p02.candidateId],
  });
  assert.equal(second.ok, true);
  assert.equal(second.speechRef !== next.speechRef, true, '新拍引用不与上一拍混用');
  const frozen = await f.call('writing_draft', {
    continuationId: f.continuationId, text: '（占位）两拍末尾句。\n',
    speechRetentions: [
      { speechRef: next.speechRef, relation: 'keep' },
      { speechRef: second.speechRef, relation: 'keep' },
    ],
  });
  assert.equal(frozen.ok, true, JSON.stringify(frozen));
  const reviewed = await f.call('writing_review', {
    continuationId: f.continuationId, draftId: frozen.draftId, verdict: 'pass', summary: '同版通过。', findings: [],
  });
  assert.equal(reviewed.ok, true);
  const shown = await f.call('writing_preview', { continuationId: f.continuationId, draftId: frozen.draftId });
  assert.equal(shown.ok, true, JSON.stringify(shown));
  const preview = previewOf(await f.work(), shown.previewId);
  assert.equal(preview.stageSpeech.entries.length, 2);
  assert.deepEqual(preview.stageSpeech.entries[0].utterances[0], {
    speaker: 'P01', text: 'X01-X02',
    heard: [{ holder: 'P02', fragment: 'X01-X02', channel: 'heard' }], heardState: 'complete',
  });
  assert.deepEqual(preview.stageSpeech.entries[1].utterances[0], {
    speaker: 'P02', text: 'Y01-Y02', heard: [], heardState: 'none',
  });
});

test('0.2.38 冻结后换场/清理内存不回头改写已冻结稿；待核资料仍随同版试读确认', async t => {
  const f = await setup(t, {
    responses: { P01: [{ outcome: 'speak', text: 'X01-X02-X03' }], P02: [{ outcome: 'silent' }] },
  });
  const selected = await dispatchSelectP01(f);
  const frozen = await f.call('writing_draft', {
    continuationId: f.continuationId, text: '（占位）冻结后换场不改稿。\n',
    speechRetentions: [{ speechRef: selected.selected.speechRef, relation: 'keep' }],
  });
  assert.equal(frozen.ok, true, JSON.stringify(frozen));
  const withdrawn = await f.call('writing_actor_stage', { action: 'withdraw', sceneId: f.opened.scene.sceneId });
  assert.equal(withdrawn.ok, true);
  const reviewed = await f.call('writing_review', {
    continuationId: f.continuationId, draftId: frozen.draftId, verdict: 'pass', summary: '同版通过。', findings: [],
  });
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  const shown = await f.call('writing_preview', { continuationId: f.continuationId, draftId: frozen.draftId });
  assert.equal(shown.ok, true, JSON.stringify(shown));
  const work = await f.work();
  const preview = previewOf(work, shown.previewId);
  assert.deepEqual(preview.stageSpeech.entries[0].utterances[0], {
    speaker: 'P01', text: 'X01-X02-X03', heard: [], heardState: 'none',
  });
  assert.equal(work.drafts[0].text, '（占位）冻结后换场不改稿。\n');
  assert.equal((await coldRead(f, preview.trialSource.versionId)).status, 'recorded');
});

test('0.2.38 有版本说听记录后，旧只读选源仍只读原文且 experiencesReady=false', async t => {
  const f = await setup(t, {
    responses: { P01: [{ outcome: 'speak', text: 'X01-X02-X03' }], P02: [{ outcome: 'silent' }] },
  });
  const selected = await dispatchSelectP01(f);
  const draft = await freezeReviewPreview(f.call, f.continuationId, '（占位）选源只读原文。\n', selected.selected.speechRef);
  const preview = previewOf(await f.work(), draft.preview.previewId);
  f.host.answerQueue.push(async request => {
    const question = request.questions[0];
    assert.equal(question.id, 'trial-preview-source');
    const option = question.options.find(item => item.label !== '取消');
    assert.ok(option, JSON.stringify(question.options));
    return { selected: [option.label] };
  });
  const source = await f.call('writing_trial_source', {});
  assert.equal(source.ok, true, JSON.stringify(source));
  assert.equal(source.text, '（占位）选源只读原文。\n');
  assert.equal(source.textReadable, true);
  assert.equal(source.experiencesReady, false);
  assert.equal(source.newContinuationCreated, false);
  assert.equal(source.newPreviewCreated, false);
  assert.equal(source.formalStateWritten, false);
  assert.equal(source.source.versionId, preview.trialSource.versionId);
});

test('0.2.38b R1 主笔实际渲染交付短引用，驱动末拍、next 和两拍各自选用', async t => {
  const last = await setup(t, {
    responses: { P01: [{ outcome: 'speak', text: 'X01-X02-X03', privateNote: 'CANARY-R1' }], P02: [{ outcome: 'silent' }] },
    participants: [{ holder: 'P01', feedback: 'now' }, { holder: 'P02', feedback: 'later' }],
  });
  const lastDispatch = await last.action('writing_actor_stage', { action: 'dispatch', sceneId: last.opened.scene.sceneId });
  const lastP01 = lastDispatch.value.rows.find(row => row.actor === 'P01').candidate;
  const lastSelected = await last.action('writing_actor_stage', {
    action: 'select', sceneId: last.opened.scene.sceneId, candidateIds: [lastP01.candidateId],
  });
  const lastRef = exactRenderedSpeechRef(lastSelected.rendered);
  assert.equal(lastRef, lastSelected.value.speechRef);
  assert.match(lastSelected.rendered, /本拍选用/u);
  const lastDraft = await freezeReviewPreview(last.call, last.continuationId, '（占位）只从渲染文字取引用。\n', lastRef);
  assert.equal((await coldRead(last, previewOf(await last.work(), lastDraft.preview.previewId).trialSource.versionId)).status, 'recorded');

  const two = await setup(t, {
    responses: { P01: [{ outcome: 'speak', text: 'X01-X02-X03' }], P02: [{ outcome: 'speak', text: 'Z01' }] },
    participants: [{ holder: 'P01', feedback: 'now' }, { holder: 'P02', feedback: 'later' }],
  });
  const firstDispatch = await two.action('writing_actor_stage', { action: 'dispatch', sceneId: two.opened.scene.sceneId });
  const p01 = firstDispatch.value.rows.find(row => row.actor === 'P01').candidate;
  const firstSelected = await two.action('writing_actor_stage', {
    action: 'select', sceneId: two.opened.scene.sceneId, candidateIds: [p01.candidateId],
  });
  assert.equal(typeof exactRenderedSpeechRef(firstSelected.rendered), 'string');
  const next = await two.action('writing_actor_stage', {
    action: 'next', sceneId: two.opened.scene.sceneId, wake: ['P02'],
    views: [{ fromCandidateId: p01.candidateId, toHolder: 'P02', fragment: 'X01-X02', basis: '听到了', channel: 'heard' }],
    spokenCuts: [{ fromCandidateId: p01.candidateId, spoken: 'X01-X02' }],
  });
  const nextRef = exactRenderedSpeechRef(next.rendered);
  assert.equal(nextRef, next.value.speechRef);
  assert.match(next.rendered, /上一拍/u);
  assert.equal(next.rendered.includes('X03'), false, 'next 渲染不补回未说尾句');
  const p02 = next.value.rows.find(row => row.actor === 'P02').candidate;
  const secondSelected = await two.action('writing_actor_stage', {
    action: 'select', sceneId: two.opened.scene.sceneId, candidateIds: [p02.candidateId],
  });
  const secondRef = exactRenderedSpeechRef(secondSelected.rendered);
  assert.notEqual(secondRef, nextRef, '新拍另选不能冒充上一拍引用');
  const twoDraft = await freezeReviewPreviewMany(two.call, two.continuationId, '（占位）两拍分别引用。\n', [
    { speechRef: nextRef, relation: 'keep' },
    { speechRef: secondRef, relation: 'keep' },
  ]);
  const twoPreview = previewOf(await two.work(), twoDraft.preview.previewId);
  assert.deepEqual(twoPreview.stageSpeech.entries.map(entry => entry.utterances[0].text), ['X01-X02', 'Z01']);
});

test('0.2.38b R2 有效转送进行中并发冻结被拒，成功后才取裁切与实听；失败恢复旧引用', async t => {
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  t.after(() => release.resolve());
  const runtime = createFakeActorRuntime({
    responses: {
      P01: [{ outcome: 'speak', text: 'X01-X02-X03' }],
      P02: async () => {
        entered.resolve();
        await release.promise;
        return { outcome: 'silent' };
      },
    },
  });
  const racing = await setup(t, {
    runtime,
    participants: [{ holder: 'P01', feedback: 'now' }, { holder: 'P02', feedback: 'later' }],
  });
  const raceDispatch = await racing.action('writing_actor_stage', { action: 'dispatch', sceneId: racing.opened.scene.sceneId });
  const raceP01 = raceDispatch.value.rows.find(row => row.actor === 'P01').candidate;
  const raceSelected = await racing.action('writing_actor_stage', {
    action: 'select', sceneId: racing.opened.scene.sceneId, candidateIds: [raceP01.candidateId],
  });
  const raceRef = exactRenderedSpeechRef(raceSelected.rendered);
  const nextAction = racing.action('writing_actor_stage', {
    action: 'next', sceneId: racing.opened.scene.sceneId, wake: ['P02'],
    views: [{ fromCandidateId: raceP01.candidateId, toHolder: 'P02', fragment: 'X01-X02', basis: '先收到前缀', channel: 'heard' }],
    spokenCuts: [{ fromCandidateId: raceP01.candidateId, spoken: 'X01-X02' }],
  });
  await Promise.race([entered.promise, nextAction.then(() => { throw new Error('未到达接收端'); })]);
  const before = JSON.stringify(await racing.work());
  const during = await racing.call('writing_draft', {
    continuationId: racing.continuationId, text: '（占位）并发冻结不能读旧全句。\n',
    speechRetentions: [{ speechRef: raceRef, relation: 'keep' }],
  });
  assert.equal(during.ok, false, JSON.stringify(during));
  assert.equal(during.code, 'stage_trial_speech_ref_invalid');
  assert.equal(JSON.stringify(await racing.work()), before, '被拒的并发冻结不落半稿');
  release.resolve();
  const next = await nextAction;
  assert.equal(next.value.ok, true, JSON.stringify(next.value));
  const cutRef = exactRenderedSpeechRef(next.rendered);
  const cutDraft = await freezeReviewPreview(racing.call, racing.continuationId, '（占位）定局后只取前缀。\n', cutRef);
  const cutPreview = previewOf(await racing.work(), cutDraft.preview.previewId);
  assert.equal(cutPreview.stageSpeech.entries[0].utterances[0].text, 'X01-X02');
  assert.deepEqual(cutPreview.stageSpeech.entries[0].utterances[0].heard.map(item => item.fragment), ['X01-X02']);

  const base = createFakeActorRuntime({
    responses: { P01: [{ outcome: 'speak', text: 'X01-X02-X03' }], P02: [{ outcome: 'silent' }] },
  });
  let preflightCalls = 0;
  const failNext = {
    calls: base.calls,
    async preflight(input) {
      preflightCalls += 1;
      if (preflightCalls === 1) return base.preflight(input);
      return { ok: false, code: 'test_preflight_failed', message: '下一拍预检失败' };
    },
    run: request => base.run(request),
  };
  const restore = await setup(t, {
    runtime: failNext,
    participants: [{ holder: 'P01', feedback: 'now' }, { holder: 'P02', feedback: 'later' }],
  });
  const restoreDispatch = await restore.action('writing_actor_stage', { action: 'dispatch', sceneId: restore.opened.scene.sceneId });
  const restoreP01 = restoreDispatch.value.rows.find(row => row.actor === 'P01').candidate;
  const restoreSelected = await restore.action('writing_actor_stage', {
    action: 'select', sceneId: restore.opened.scene.sceneId, candidateIds: [restoreP01.candidateId],
  });
  const restoreRef = exactRenderedSpeechRef(restoreSelected.rendered);
  const failedNext = await restore.action('writing_actor_stage', {
    action: 'next', sceneId: restore.opened.scene.sceneId, wake: ['P02'],
    views: [{ fromCandidateId: restoreP01.candidateId, toHolder: 'P02', fragment: 'X01-X02', basis: '未发出', channel: 'heard' }],
  });
  assert.equal(failedNext.value.ok, false, JSON.stringify(failedNext.value));
  const restoredDraft = await freezeReviewPreview(restore.call, restore.continuationId, '（占位）失败恢复后旧引用仍可用。\n', restoreRef);
  const restoredPreview = previewOf(await restore.work(), restoredDraft.preview.previewId);
  assert.deepEqual(restoredPreview.stageSpeech.entries[0].utterances[0], {
    speaker: 'P01', text: 'X01-X02-X03', heard: [], heardState: 'none',
  });
});

test('0.2.38b R3/R4 损坏卡片、实际哈希、审核、待核一致性及听闻越界均不交出正记录', async t => {
  const f = await setup(t, {
    responses: {
      P01: [{ outcome: 'speak', text: 'X01-X02-X03' }],
      P02: [{ outcome: 'silent' }, { outcome: 'silent' }],
    },
  });
  const selected = await dispatchSelectP01(f);
  const next = await f.call('writing_actor_stage', {
    action: 'next', sceneId: f.opened.scene.sceneId,
    views: [
      { fromCandidateId: selected.candidate.candidateId, toHolder: 'P02', fragment: 'X01-X02', basis: '听到了', channel: 'heard', recognizedFrom: 'P01' },
    ],
    spokenCuts: [{ fromCandidateId: selected.candidate.candidateId, spoken: 'X01-X02' }],
  });
  assert.equal(next.ok, true, JSON.stringify(next));
  const draft = await freezeReviewPreview(f.call, f.continuationId, '（占位）损坏记录对照。\n', selected.selected.speechRef);
  const baseline = await f.work();
  const preview = previewOf(baseline, draft.preview.previewId);
  const versionId = preview.trialSource.versionId;
  const workPath = join(f.fixture.root, '.writing', 'work', `${f.continuationId}.json`);
  const bothSpeech = work => {
    const pending = work.drafts[0].stageSpeechPending.entries[0].utterances[0];
    const shown = work.previews.find(item => item.previewId === draft.preview.previewId).stageSpeech.entries[0].utterances[0];
    return [pending, shown];
  };
  const mutations = [
    ['对应冻结稿缺失', work => { work.drafts = []; }],
    ['对应审核缺失', work => { work.reviews = []; }],
    ['目标冻结稿为 null', work => { work.drafts[0] = null; }],
    ['目标审核为 null', work => { work.reviews[0] = null; }],
    ['目标试读卡为 null', work => { work.previews[0] = null; }],
    ['审核 findings 含 null', work => { work.reviews[0].findings = [null]; }],
    ['审核 findings 有空对象', work => { work.reviews[0].findings = [{}]; }],
    ['审核 finding 缺 note', work => { work.reviews[0].findings = [{ severity: 'advisory', quote: '（占位）损坏记录对照。' }]; }],
    ['目标稿件重复身份', work => { work.drafts.push(structuredClone(work.drafts[0])); }],
    ['目标审核重复身份', work => { work.reviews.push(structuredClone(work.reviews[0])); }],
    ['目标卡片重复身份', work => { work.previews.push(structuredClone(work.previews[0])); }],
    ['冻结正文与卡片哈希不符', work => { work.drafts[0].text = 'DIFFERENT'; }],
    ['审核不再通过', work => { work.reviews[0].verdict = 'blocked'; }],
    ['待核与版本记录不一致', work => { work.previews.find(item => item.previewId === draft.preview.previewId).stageSpeech.entries[0].utterances[0].text = 'ALTERED'; }],
    ['听闻含已截掉尾句', work => { for (const utterance of bothSpeech(work)) utterance.heard[0].fragment = 'X03'; }],
    ['听闻认源与说者矛盾', work => { for (const utterance of bothSpeech(work)) utterance.heard[0].recognizedFrom = 'P99'; }],
  ];
  for (const [label, mutate] of mutations) {
    const changed = structuredClone(baseline);
    mutate(changed);
    await writeFile(workPath, `${JSON.stringify(changed, null, 2)}\n`, 'utf8');
    const serviceRead = await coldRead(f, versionId);
    const pureRead = readStageTrialSpeechFromWork(changed, versionId);
    for (const read of [serviceRead, pureRead]) {
      assert.notEqual(read.status, 'recorded', `${label} 不得交出 recorded：${JSON.stringify(read)}`);
      assert.equal((read.entries ?? []).length, 0, `${label} 不交出冲突条目`);
      assert.equal(JSON.stringify(read).includes('X03'), false, `${label} 不回显未说尾句`);
    }
  }
});






test('0.2.38 同版两张卡共用一份记录；只实说、取消、未定和无引用四态可分', async t => {
  const f = await setup(t, {
    responses: {
      P01: [{ outcome: 'speak', text: 'X01-X02-X03' }],
      P02: [{ outcome: 'silent' }, { outcome: 'silent' }],
    },
  });
  const selected = await dispatchSelectP01(f);
  const next = await f.call('writing_actor_stage', {
    action: 'next', sceneId: f.opened.scene.sceneId,
    views: [{ fromCandidateId: selected.candidate.candidateId, toHolder: 'P02', fragment: 'X01-X02', basis: '听到了', channel: 'heard' }],
    spokenCuts: [{ fromCandidateId: selected.candidate.candidateId, spoken: 'X01-X02' }],
  });
  assert.equal(next.ok, true);
  const keep = await freezeReviewPreview(f.call, f.continuationId, '（占位）第一次保留。\n', selected.selected.speechRef, 'keep');
  const keepWork = await f.work();
  const keepPreview = previewOf(keepWork, keep.preview.previewId);
  const keepVersion = keepPreview.trialSource.versionId;
  const secondCard = await f.call('writing_preview', { continuationId: f.continuationId, draftId: keep.frozen.draftId });
  assert.equal(secondCard.ok, true, JSON.stringify(secondCard));
  const afterSecond = await f.work();
  assert.equal(afterSecond.previews.filter(item => item.trialSource?.versionId === keepVersion).length, 2);
  assert.equal(afterSecond.previews.filter(item => item.stageSpeech !== undefined).length, 1, '同版两张卡共用一份');
  assert.deepEqual((await coldRead(f, keepVersion)).entries, keepPreview.stageSpeech.entries);

  const speechOnly = await freezeReviewPreview(f.call, f.continuationId, '（占位）只保留实说。\n', selected.selected.speechRef, 'speech_only');
  const speechOnlyPreview = previewOf(await f.work(), speechOnly.preview.previewId);
  assert.deepEqual(speechOnlyPreview.stageSpeech.entries[0].utterances[0], {
    speaker: 'P01', text: 'X01-X02', heard: [], heardState: 'not_retained',
  });
  const speechOnlyRead = await coldRead(f, speechOnlyPreview.trialSource.versionId);
  assert.equal(speechOnlyRead.status, 'recorded');
  assert.equal(speechOnlyRead.partial, true);

  const none = await freezeReviewPreview(f.call, f.continuationId, '（占位）这版明确没开口。\n', selected.selected.speechRef, 'not_kept');
  const nonePreview = previewOf(await f.work(), none.preview.previewId);
  assert.deepEqual(nonePreview.stageSpeech.entries, [{ relation: 'not_kept', utterances: [] }]);
  assert.equal((await coldRead(f, nonePreview.trialSource.versionId)).status, 'cancelled');

  const undecided = await freezeReviewPreview(f.call, f.continuationId, '（占位）这版仍不能确定。\n', selected.selected.speechRef, 'undecided');
  const undecidedPreview = previewOf(await f.work(), undecided.preview.previewId);
  assert.equal((await coldRead(f, undecidedPreview.trialSource.versionId)).status, 'undecided');

  const historical = await freezeReviewPreview(f.call, f.continuationId, '（占位）旧写法不提供取舍。\n');
  const historicalPreview = previewOf(await f.work(), historical.preview.previewId);
  assert.equal(historicalPreview.stageSpeech, undefined);
  assert.equal((await coldRead(f, historicalPreview.trialSource.versionId)).status, 'missing');
});

test('0.2.38 请求未核：候选不成为发言证据，听者也不冒称实听', async t => {
  const source = await setup(t, {
    runtime: runtimeWithVerification({
      P01: [{ outcome: 'speak', text: 'X01-X02-X03' }],
      P02: [{ outcome: 'silent' }],
    }, () => true),
  });
  const sourceDispatch = await source.call('writing_actor_stage', { action: 'dispatch', sceneId: source.opened.scene.sceneId });
  const sourceP01 = sourceDispatch.rows.find(row => row.actor === 'P01').candidate;
  const sourceSelected = await source.call('writing_actor_stage', {
    action: 'select', sceneId: source.opened.scene.sceneId, candidateIds: [sourceP01.candidateId],
  });
  assert.equal(sourceSelected.ok, true);
  assert.equal(Object.hasOwn(sourceSelected, 'speechRef'), false);

  const heard = await setup(t, {
    runtime: runtimeWithVerification({
      P01: [{ outcome: 'speak', text: 'X01-X02-X03' }],
      P02: [{ outcome: 'silent' }, { outcome: 'silent' }],
    }, request => request.actor === 'P02'),
  });
  const heardSelected = await dispatchSelectP01(heard);
  const heardNext = await heard.call('writing_actor_stage', {
    action: 'next', sceneId: heard.opened.scene.sceneId,
    views: [{ fromCandidateId: heardSelected.candidate.candidateId, toHolder: 'P02', fragment: 'X01-X02-X03', basis: '请求未核', channel: 'heard' }],
  });
  assert.equal(heardNext.ok, true, JSON.stringify(heardNext));
  const heardDraft = await freezeReviewPreview(heard.call, heard.continuationId, '（占位）请求未核不能写实听。\n', heardSelected.selected.speechRef);
  const heardPreview = previewOf(await heard.work(), heardDraft.preview.previewId);
  assert.deepEqual(heardPreview.stageSpeech.entries[0].utterances[0].heard, []);
  assert.equal(heardPreview.stageSpeech.entries[0].utterances[0].heardState, 'undecided');
});

test('0.2.38 自填说听被拒、跨会话引用失效；审核阻断或失败不提前产生版本记录', async t => {
  const f = await setup(t, {
    responses: { P01: [{ outcome: 'speak', text: 'X01-X02-X03' }], P02: [{ outcome: 'silent' }] },
  });
  const selected = await dispatchSelectP01(f);
  await assert.rejects(() => f.call('writing_draft', {
    continuationId: f.continuationId, text: '（占位）不允许自填。\n',
    speechRetentions: [{ speechRef: selected.selected.speechRef, relation: 'keep', speaker: 'P01' }],
  }), /不能自填|只能给/u);
  const duplicate = await f.call('writing_draft', {
    continuationId: f.continuationId, text: '（占位）重复引用。\n',
    speechRetentions: [
      { speechRef: selected.selected.speechRef, relation: 'keep' },
      { speechRef: selected.selected.speechRef, relation: 'keep' },
    ],
  });
  assert.equal(duplicate.ok, false);
  assert.equal(duplicate.code, 'stage_trial_speech_invalid');
  const otherExec = f.host.exec({ id: 'other-session', session: { id: 'other-session', header: { cwd: f.fixture.root } } });
  const crossSession = await f.host.registered.get('writing_draft').execute({
    continuationId: f.continuationId, text: '（占位）跨会话不能引用。\n',
    speechRetentions: [{ speechRef: selected.selected.speechRef, relation: 'keep' }],
  }, otherExec);
  assert.equal(crossSession.ok, false, JSON.stringify(crossSession));
  assert.equal(crossSession.code, 'stage_trial_speech_ref_invalid');

  const blocked = await f.call('writing_draft', {
    continuationId: f.continuationId, text: '（占位）这段话会被审核阻断。\n',
    speechRetentions: [{ speechRef: selected.selected.speechRef, relation: 'keep' }],
  });
  assert.equal(blocked.ok, true, JSON.stringify(blocked));
  const review = await f.call('writing_review', {
    continuationId: f.continuationId, draftId: blocked.draftId, verdict: 'blocked', summary: '需要阻断。',
    findings: [{ severity: 'blocking', quote: '这段话会被审核阻断', note: '测试阻断。' }],
  });
  assert.equal(review.ok, true, JSON.stringify(review));
  const preview = await f.call('writing_preview', { continuationId: f.continuationId, draftId: blocked.draftId });
  assert.equal(preview.ok, false, JSON.stringify(preview));
  const work = await f.work();
  assert.equal(work.previews.length, 0, '审核阻断或预览失败不落试读回执');
  assert.ok(work.drafts[0].stageSpeechPending, '只保留待核资料');
  assert.equal(Object.hasOwn(work.drafts[0], 'stageSpeech'), false);
});

test('0.2.38c R5 服务核对请求任务 ID；纯函数不凭文件名猜来源', async t => {
  const f = await setup(t, {
    responses: { P01: [{ outcome: 'speak', text: 'X01-X02-X03' }], P02: [{ outcome: 'silent' }] },
  });
  const selected = await dispatchSelectP01(f);
  const draft = await freezeReviewPreview(f.call, f.continuationId, '（占位）请求任务 ID 对照。\n', selected.selected.speechRef);
  const baseline = await f.work();
  const preview = previewOf(baseline, draft.preview.previewId);
  const versionId = preview.trialSource.versionId;
  const otherId = 'cont-bbbbbbbbbbbb';
  const workDir = join(f.fixture.root, '.writing', 'work');
  await writeFile(join(workDir, `${otherId}.json`), `${JSON.stringify(baseline, null, 2)}\n`, 'utf8');
  const wrong = await coldReadFor(f, otherId, versionId);
  assert.equal(wrong.ok, false, JSON.stringify(wrong));
  assert.equal(wrong.code, 'stage_trial_speech_work_mismatch');
  assert.equal(JSON.stringify(wrong).includes('U01'), false);
  assert.equal(readStageTrialSpeechFromWork(baseline, versionId).status, 'recorded', '纯函数没有文件名，完整甲记录按甲版本仍应可读');
  assert.equal((await coldRead(f, versionId)).status, 'recorded');
});

test('0.2.38c R6 目标缺损不抛不通过，无关空项不拦，合法 advisory/blocking 分明', async t => {
  const f = await setup(t, {
    responses: { P01: [{ outcome: 'speak', text: 'X01-X02-X03' }], P02: [{ outcome: 'silent' }] },
  });
  const selected = await dispatchSelectP01(f);
  const draftText = '（占位）R6 审核项对照。\n';
  const draft = await freezeReviewPreview(f.call, f.continuationId, draftText, selected.selected.speechRef);
  const baseline = await f.work();
  const preview = previewOf(baseline, draft.preview.previewId);
  const versionId = preview.trialSource.versionId;
  const workPath = join(f.fixture.root, '.writing', 'work', `${f.continuationId}.json`);
  const readChanged = async work => {
    await writeFile(workPath, `${JSON.stringify(work, null, 2)}\n`, 'utf8');
    return {
      service: await coldRead(f, versionId),
      pure: readStageTrialSpeechFromWork(work, versionId),
    };
  };
  const expectRecorded = (reads, label) => {
    for (const read of [reads.service, reads.pure]) assert.equal(read.status, 'recorded', `${label}: ${JSON.stringify(read)}`);
  };
  const expectDenied = (reads, label) => {
    for (const read of [reads.service, reads.pure]) {
      assert.notEqual(read.status, 'recorded', `${label}: ${JSON.stringify(read)}`);
      assert.equal((read.entries ?? []).length, 0, `${label} 不交出条目`);
    }
  };

  const unrelated = structuredClone(baseline);
  unrelated.drafts.unshift(null);
  unrelated.reviews.unshift(null);
  unrelated.previews.push({});
  expectRecorded(await readChanged(unrelated), '无关空项不应阻断');

  const advisory = structuredClone(baseline);
  advisory.reviews[0].findings = [{ severity: 'advisory', quote: 'R6 审核项对照', note: '仅建议。' }];
  expectRecorded(await readChanged(advisory), '合法 advisory 通过');

  const blocking = structuredClone(baseline);
  blocking.reviews[0].verdict = 'blocked';
  blocking.reviews[0].findings = [{ severity: 'blocking', quote: 'R6 审核项对照', note: '阻断。' }];
  expectDenied(await readChanged(blocking), '合法 blocking 阻断');

  const passWithBlocking = structuredClone(baseline);
  passWithBlocking.reviews[0].findings = [{ severity: 'blocking', quote: 'R6 审核项对照', note: '阻断。' }];
  expectDenied(await readChanged(passWithBlocking), 'pass 中有合法 blocking 仍不得通过');

  const missingNote = structuredClone(baseline);
  missingNote.reviews[0].findings = [{ severity: 'advisory', quote: 'R6 审核项对照' }];
  expectDenied(await readChanged(missingNote), '审核 finding 缺 note');

  const targetDraftNull = structuredClone(baseline);
  targetDraftNull.drafts[0] = null;
  expectDenied(await readChanged(targetDraftNull), '目标冻结稿为 null');

  const duplicateDrafts = structuredClone(baseline);
  duplicateDrafts.drafts.push(structuredClone(duplicateDrafts.drafts[0]));
  expectDenied(await readChanged(duplicateDrafts), '目标冻结稿重复身份');
});

test('0.2.39 同拍分人：工具文字取组/项引用，默认整组，确有差异才覆盖并持久化身份', async t => {
  const f = await setup(t, {
    participants: [
      { holder: 'P01', feedback: 'now' },
      { holder: 'P02', feedback: 'now' },
      { holder: 'P03', feedback: 'now' },
    ],
    responses: {
      P01: [{ outcome: 'speak', text: 'X01-X02-X03', actionText: 'M01' }],
      P02: [{ outcome: 'silent' }, { outcome: 'silent' }],
      P03: [{ outcome: 'speak', text: 'Q04' }],
    },
  });
  const first = await dispatchSelectActors(f, ['P01', 'P03']);
  const ref = first.selected.speechRef;
  assert.equal(typeof ref, 'string');
  const itemBySpeaker = speechItemsFromRender(first.rendered);
  assert.deepEqual([...itemBySpeaker.keys()], ['P01', 'P03']);
  const p01 = itemBySpeaker.get('P01');
  const p03 = itemBySpeaker.get('P03');
  assert.notEqual(p01, p03);
  assert.deepEqual(first.selected.speechItems, [
    { utteranceRef: p01, speaker: 'P01' },
    { utteranceRef: p03, speaker: 'P03' },
  ]);

  const next = await f.action('writing_actor_stage', {
    action: 'next', sceneId: f.opened.scene.sceneId,
    views: [{ fromCandidateId: first.candidates[0].candidateId, toHolder: 'P02', fragment: 'X01-X02', basis: '听到了', channel: 'heard', recognizedFrom: 'P01' }],
    spokenCuts: [{ fromCandidateId: first.candidates[0].candidateId, spoken: 'X01-X02' }],
  });
  assert.equal(next.value.ok, true, JSON.stringify(next.value));
  assert.equal(next.value.speechRef, ref);
  const nextItems = speechItemsFromRender(next.rendered);
  assert.equal(nextItems.get('P01'), p01, 'next 后同一说者项引用不变');
  assert.equal(nextItems.get('P03'), p03);
  assert.equal(next.rendered.includes('X03'), false, '渲染不复播已裁掉尾句');
  const actorText = f.runtime.calls.map(call => call.prompt).join('\n');
  assert.equal(actorText.includes(ref), false, '组引用不进入演员请求');
  assert.equal(actorText.includes(p01), false, '项引用不进入演员请求');
  assert.equal(actorText.includes(p03), false);

  const cases = [
    ['默认全留', [{ speechRef: ref, relation: 'keep' }], { kind: 'legacy' }],
    ['只取消乙', [{ speechRef: ref, relation: 'keep', overrides: [{ utteranceRef: p01, relation: 'not_kept' }] }], { kind: 'cancel' }],
    ['乙未定', [{ speechRef: ref, relation: 'keep', overrides: [{ utteranceRef: p01, relation: 'undecided' }] }], { kind: 'undecided' }],
    ['乙只留实说', [{ speechRef: ref, relation: 'keep', overrides: [{ utteranceRef: p01, relation: 'speech_only' }] }], { kind: 'speech_only' }],
    ['反向默认只留甲', [{ speechRef: ref, relation: 'not_kept', overrides: [{ utteranceRef: p03, relation: 'keep' }] }], { kind: 'cancel' }],
  ];
  let cancelPreview;
  let cancelRead;
  let cancelFrozen;
  for (const [label, speechRetentions, expected] of cases) {
    const frozen = await freezeReviewPreviewMany(f.call, f.continuationId, `（占位）同拍分人：${label}。\n`, speechRetentions);
    const work = await f.work();
    const preview = previewOf(work, frozen.preview.previewId);
    assert.equal(JSON.stringify(preview.stageSpeech).includes('X03'), false, `${label} 不得写出已裁掉尾句`);
    const entries = preview.stageSpeech.entries;
    const versionId = preview.trialSource.versionId;
    const serviceRead = await coldRead(f, versionId);
    assert.equal(serviceRead.status, 'recorded', `${label}: ${JSON.stringify(serviceRead)}`);
    assert.deepEqual(serviceRead.entries, entries);
    assert.deepEqual(readStageTrialSpeechFromWork(work, versionId).entries, entries);
    if (expected.kind === 'legacy') {
      assert.equal(entries.length, 1);
      assert.equal(entries[0].relation, 'keep');
      assert.deepEqual(entries[0].utterances.map(utterance => utterance.speaker), ['P01', 'P03']);
      assert.equal(Object.hasOwn(entries[0], 'items'), false, '无覆盖旧调用仍是一组一条');
      assert.equal(Object.hasOwn(entries[0], 'groupRef'), false);
      assert.equal(entries[0].utterances[0].text, 'X01-X02');
      assert.deepEqual(entries[0].utterances[0].heard, [{ holder: 'P02', fragment: 'X01-X02', channel: 'heard', recognizedFrom: 'P01' }]);
      assert.equal(entries[0].utterances[1].speaker, 'P03');
      continue;
    }
    assert.equal(entries.length, 1);
    const entry = entries[0];
    assert.equal(entry.groupRef, ref);
    assert.equal(entry.beat, 1);
    assert.equal(entry.relation, 'keep');
    assert.equal(entry.defaultRelation, expected.kind === 'cancel' && label === '反向默认只留甲' ? 'not_kept' : 'keep');
    assert.deepEqual(entry.utterances.map(utterance => utterance.speaker), ['P03']);
    assert.equal(entry.utterances[0].utteranceRef, p03);
    assert.equal(entry.items.length, 1);
    const item = entry.items[0];
    assert.equal(item.utteranceRef, p01);
    assert.equal(item.speaker, 'P01');
    if (expected.kind === 'cancel') {
      assert.equal(item.relation, 'not_kept');
      assert.equal(Object.hasOwn(item, 'utterance'), false);
    } else if (expected.kind === 'undecided') {
      assert.equal(item.relation, 'undecided');
      assert.equal(Object.hasOwn(item, 'utterance'), false);
    } else {
      assert.equal(item.relation, 'speech_only');
      assert.deepEqual(item.utterance, { speaker: 'P01', text: 'X01-X02', heard: [], heardState: 'not_retained' });
    }
    if (label === '只取消乙') {
      cancelPreview = preview;
      cancelRead = serviceRead;
      cancelFrozen = frozen;
    }
  }
  assert.ok(cancelPreview && cancelRead && cancelFrozen);
  assert.equal(JSON.stringify(cancelFrozen.preview).includes(p01), false, '读者试读卡不出现说听项引用');
  assert.equal(JSON.stringify(cancelFrozen.preview).includes(p03), false);
  const cancelWork = await f.work();
  const pendingDraft = cancelWork.drafts.find(draft => draft.draftId === cancelFrozen.frozen.draftId);
  assert.deepEqual(pendingDraft.stageSpeechPending.entries, cancelPreview.stageSpeech.entries, '冻结稿待核与版本回执保留同一逐项身份');
  const fresh = coldReadFresh(join(f.fixture.root, '.writing', 'work', `${f.continuationId}.json`), cancelPreview.trialSource.versionId);
  assert.equal(fresh.status, cancelRead.status, '新进程只从工作记录读取，得到相同冷读状态');
  assert.equal(fresh.partial, cancelRead.partial);
  assert.deepEqual(fresh.entries, cancelRead.entries);
});

test('0.2.39 相邻拍输入：听见/听半且看见要拦，只看见不拦，文件字节和演员调用不变', async t => {
  for (const [mode, blocked] of [['heard_saw', true], ['half_saw', true], ['saw_only', false]]) {
    const c = await stageP01P03P02(t, mode);
    const workPath = join(c.f.fixture.root, '.writing', 'work', `${c.f.continuationId}.json`);
    const before = await readFile(workPath, 'utf8');
    const callsBefore = c.f.runtime.calls.length;
    const result = await c.f.call('writing_draft', {
      continuationId: c.f.continuationId,
      text: `（占位）相邻拍输入：${mode}。\n`,
      speechRetentions: [
        { speechRef: c.p01Group, relation: 'keep', overrides: [{ utteranceRef: c.p01Item, relation: 'not_kept' }] },
        { speechRef: c.p02Group, relation: 'keep' },
      ],
    });
    if (blocked) {
      assert.equal(result.ok, false, `${mode}: ${JSON.stringify(result)}`);
      assert.equal(result.code, 'stage_trial_speech_dependency_pending');
      assert.match(result.message, new RegExp(c.p01Item, 'u'));
      assert.match(result.message, new RegExp(c.p02Item, 'u'));
      assert.match(result.message, /取消/u);
      for (const forbidden of ['X01', 'X02', 'M01', 'Y02', 'P01', 'P02', 'P03']) {
        assert.equal(result.message.includes(forbidden), false, `${mode} 错误消息不得回显内容/人物：${result.message}`);
      }
      assert.equal(await readFile(workPath, 'utf8'), before, `${mode} 冲突冻结不得改文件`);
    } else {
      assert.equal(result.ok, true, `${mode}: ${JSON.stringify(result)}`);
    }
    assert.equal(c.f.runtime.calls.length, callsBefore, `${mode} 不得新增演员轮次`);
  }
});

test('0.2.39 相邻拍输入：整组冲突、逆序、同解、无关同拍者、末拍单引和跨组错引', async t => {
  const c = await stageP01P03P02(t, 'heard_saw');
  const workPath = join(c.f.fixture.root, '.writing', 'work', `${c.f.continuationId}.json`);
  const callsBefore = c.f.runtime.calls.length;

  const reverse = await c.f.call('writing_draft', {
    continuationId: c.f.continuationId, text: '（占位）逆序冲突。\n',
    speechRetentions: [
      { speechRef: c.p02Group, relation: 'keep' },
      { speechRef: c.p01Group, relation: 'keep', overrides: [{ utteranceRef: c.p01Item, relation: 'not_kept' }] },
    ],
  });
  assert.equal(reverse.ok, false, JSON.stringify(reverse));
  assert.equal(reverse.code, 'stage_trial_speech_dependency_pending');

  const whole = await c.f.call('writing_draft', {
    continuationId: c.f.continuationId, text: '（占位）整组冲突。\n',
    speechRetentions: [
      { speechRef: c.p01Group, relation: 'not_kept' },
      { speechRef: c.p02Group, relation: 'keep' },
    ],
  });
  assert.equal(whole.ok, false, JSON.stringify(whole));
  assert.equal(whole.code, 'stage_trial_speech_dependency_pending');

  const cross = await c.f.call('writing_draft', {
    continuationId: c.f.continuationId, text: '（占位）跨组错引。\n',
    speechRetentions: [
      { speechRef: c.p01Group, relation: 'keep' },
      { speechRef: c.p02Group, relation: 'keep', overrides: [{ utteranceRef: c.p01Item, relation: 'not_kept' }] },
    ],
  });
  assert.equal(cross.ok, false, JSON.stringify(cross));
  assert.equal(cross.code, 'stage_trial_speech_override_invalid');

  const unrelated = await freezeReviewPreviewMany(c.f.call, c.f.continuationId, '（占位）只取消未被听到的丙。\n', [
    { speechRef: c.p01Group, relation: 'keep', overrides: [{ utteranceRef: c.p03Item, relation: 'not_kept' }] },
    { speechRef: c.p02Group, relation: 'keep' },
  ]);
  const unrelatedPreview = previewOf(await c.f.work(), unrelated.preview.previewId);
  const unrelatedEntry = unrelatedPreview.stageSpeech.entries.find(entry => entry.groupRef === c.p01Group);
  assert.ok(unrelatedEntry);
  assert.equal(unrelatedEntry.items.some(item => item.speaker === 'P03' && item.relation === 'not_kept'), true);
  assert.equal(unrelatedEntry.utterances.some(utterance => utterance.speaker === 'P01'), true);

  const lastOnly = await freezeReviewPreviewMany(c.f.call, c.f.continuationId, '（占位）末拍只引末句。\n', [
    { speechRef: c.p02Group, relation: 'keep' },
  ]);
  const lastPreview = previewOf(await c.f.work(), lastOnly.preview.previewId);
  assert.equal(lastPreview.stageSpeech.entries.length, 1);
  assert.equal(lastPreview.stageSpeech.entries[0].utterances.some(utterance => utterance.speaker === 'P02'), true);

  const resolved = await freezeReviewPreviewMany(c.f.call, c.f.continuationId, '（占位）同一次提交解决依赖。\n', [
    { speechRef: c.p01Group, relation: 'keep', overrides: [{ utteranceRef: c.p01Item, relation: 'not_kept' }] },
    { speechRef: c.p02Group, relation: 'undecided' },
  ]);
  const resolvedPreview = previewOf(await c.f.work(), resolved.preview.previewId);
  const upstream = resolvedPreview.stageSpeech.entries.find(entry => entry.groupRef === c.p01Group);
  assert.ok(upstream);
  assert.equal(upstream.utterances.some(utterance => utterance.speaker === 'P03'), true, '同拍无关者照常保留');
  assert.equal(upstream.items.some(item => item.speaker === 'P01' && item.relation === 'not_kept'), true);
  assert.equal(resolvedPreview.stageSpeech.entries.some(entry => entry.relation === 'undecided'), true);
  assert.equal(c.f.runtime.calls.length, callsBefore, '冲突与解决都不增演员轮次');
});

test('0.2.39 同文不同人：只按实际请求来源建依赖，不按同字连坐', async t => {
  const f = await setup(t, {
    participants: [
      { holder: 'P01', feedback: 'now' },
      { holder: 'P02', feedback: 'now' },
      { holder: 'P03', feedback: 'now' },
    ],
    responses: {
      P01: [{ outcome: 'speak', text: 'SAME-LINE' }],
      P02: [{ outcome: 'silent' }, { outcome: 'speak', text: 'RESPONSE-Y02' }],
      P03: [{ outcome: 'speak', text: 'SAME-LINE' }],
    },
  });
  const first = await dispatchSelectActors(f, ['P01', 'P03']);
  const p01Id = first.candidates[0].candidateId;
  const p03Id = first.candidates[1].candidateId;
  const next = await f.action('writing_actor_stage', {
    action: 'next', sceneId: f.opened.scene.sceneId,
    views: [{ fromCandidateId: p03Id, toHolder: 'P02', fragment: 'SAME-LINE', basis: '听到了同字的一句', channel: 'heard', recognizedFrom: 'P03' }],
  });
  assert.equal(next.value.ok, true, JSON.stringify(next.value));
  const p02Row = next.value.rows.find(row => row.actor === 'P02');
  assert.ok(p02Row?.candidate);
  const second = await f.action('writing_actor_stage', {
    action: 'select', sceneId: f.opened.scene.sceneId, candidateIds: [p02Row.candidate.candidateId],
  });
  assert.equal(second.value.ok, true, JSON.stringify(second.value));
  const firstItems = speechItemsFromRender(next.rendered);
  const p01 = firstItems.get('P01');
  const p03 = firstItems.get('P03');
  const p02 = speechItemsFromRender(second.rendered).get('P02');
  assert.notEqual(p01, p03);

  const notDelivered = await freezeReviewPreviewMany(f.call, f.continuationId, '（占位）只取消未被听到的同字者。\n', [
    { speechRef: next.value.speechRef, relation: 'keep', overrides: [{ utteranceRef: p01, relation: 'not_kept' }] },
    { speechRef: second.value.speechRef, relation: 'keep' },
  ]);
  assert.ok(previewOf(await f.work(), notDelivered.preview.previewId).stageSpeech.entries.some(entry => entry.groupRef === next.value.speechRef));

  const delivered = await f.call('writing_draft', {
    continuationId: f.continuationId, text: '（占位）取消真正被听到的同字者。\n',
    speechRetentions: [
      { speechRef: next.value.speechRef, relation: 'keep', overrides: [{ utteranceRef: p03, relation: 'not_kept' }] },
      { speechRef: second.value.speechRef, relation: 'keep' },
    ],
  });
  assert.equal(delivered.ok, false, JSON.stringify(delivered));
  assert.equal(delivered.code, 'stage_trial_speech_dependency_pending');
  assert.equal(delivered.message.includes('SAME-LINE'), false);
  assert.equal(delivered.message.includes('RESPONSE-Y02'), false);
});

test('0.2.39 重选/截话/撤场不串项；错组、重项、额外字段与入口 schema 均拒绝', async t => {
  const f = await setup(t, {
    participants: [{ holder: 'P01', feedback: 'now' }, { holder: 'P02', feedback: 'now' }],
    responses: {
      P01: [{ outcome: 'speak', text: 'X01-X02-X03' }],
      P02: [{ outcome: 'speak', text: 'S02' }, { outcome: 'silent' }],
    },
  });
  const first = await dispatchSelectActors(f, ['P01', 'P02']);
  const groupRef = first.selected.speechRef;
  const initial = speechItemsFromRender(first.rendered);
  const p01 = initial.get('P01');
  const p02 = initial.get('P02');
  const calls = f.runtime.calls.length;
  const draftSchema = f.host.registered.get('writing_draft').parameters.properties.speechRetentions.items.properties;
  assert.equal(Boolean(draftSchema.overrides), true, 'writing_draft schema 必须声明可选 overrides');

  const onlyP01 = await f.action('writing_actor_stage', {
    action: 'select', sceneId: f.opened.scene.sceneId, candidateIds: [first.candidates[0].candidateId],
  });
  assert.equal(onlyP01.value.ok, true, JSON.stringify(onlyP01.value));
  assert.equal(onlyP01.value.speechRef, groupRef, '重选同一拍仍用最终组引用');
  const onlyItems = speechItemsFromRender(onlyP01.rendered);
  assert.equal(onlyItems.get('P01'), p01, '幸存项重选后项引用不变');
  assert.equal(onlyItems.has('P02'), false);
  const staleP02 = await f.call('writing_draft', {
    continuationId: f.continuationId, text: '（占位）重选移除后的旧项不能复活。\n',
    speechRetentions: [{ speechRef: groupRef, relation: 'keep', overrides: [{ utteranceRef: p02, relation: 'not_kept' }] }],
  });
  assert.equal(staleP02.ok, false, JSON.stringify(staleP02));
  assert.equal(staleP02.code, 'stage_trial_speech_override_invalid');

  const bothAgain = await f.action('writing_actor_stage', {
    action: 'select', sceneId: f.opened.scene.sceneId,
    candidateIds: [first.candidates[0].candidateId, first.candidates[1].candidateId],
  });
  assert.equal(bothAgain.value.ok, true, JSON.stringify(bothAgain.value));
  assert.equal(bothAgain.value.speechRef, groupRef);
  const againItems = speechItemsFromRender(bothAgain.rendered);
  assert.equal(againItems.get('P01'), p01);
  const p02New = againItems.get('P02');
  assert.notEqual(p02New, p02, '移除后再选必须发新项引用');
  assert.equal(new Set(againItems.values()).size, 2);

  const staleAgain = await f.call('writing_draft', {
    continuationId: f.continuationId, text: '（占位）移除后再选不复活旧项。\n',
    speechRetentions: [{ speechRef: groupRef, relation: 'keep', overrides: [{ utteranceRef: p02, relation: 'not_kept' }] }],
  });
  assert.equal(staleAgain.ok, false, JSON.stringify(staleAgain));

  await assert.rejects(() => f.call('writing_draft', {
    continuationId: f.continuationId, text: '（占位）重复覆盖同一项。\n',
    speechRetentions: [{
      speechRef: groupRef, relation: 'keep',
      overrides: [
        { utteranceRef: p02New, relation: 'not_kept' },
        { utteranceRef: p02New, relation: 'speech_only' },
      ],
    }],
  }), /同一 utteranceRef 不能重复覆盖|不能重复覆盖/u);
  await assert.rejects(() => f.call('writing_draft', {
    continuationId: f.continuationId, text: '（占位）重复覆盖同值。\n',
    speechRetentions: [{
      speechRef: groupRef, relation: 'keep',
      overrides: [
        { utteranceRef: p02New, relation: 'not_kept' },
        { utteranceRef: p02New, relation: 'not_kept' },
      ],
    }],
  }), /同一 utteranceRef 不能重复覆盖|不能重复覆盖/u);
  await assert.rejects(() => f.call('writing_draft', {
    continuationId: f.continuationId, text: '（占位）覆盖项额外字段。\n',
    speechRetentions: [{
      speechRef: groupRef, relation: 'keep',
      overrides: [{ utteranceRef: p02New, relation: 'not_kept', text: 'X01' }],
    }],
  }), /只能给 utteranceRef|不能自填/u);

  assert.equal(f.runtime.calls.length, calls, '重选和拒绝都不增加演员调用');
  const callsBeforeNext = f.runtime.calls.length;
  const next = await f.action('writing_actor_stage', {
    action: 'next', sceneId: f.opened.scene.sceneId,
    views: [{ fromCandidateId: first.candidates[0].candidateId, toHolder: 'P02', fragment: 'X01-X02', basis: '听到了', channel: 'heard' }],
    spokenCuts: [{ fromCandidateId: first.candidates[0].candidateId, spoken: 'X01-X02' }],
  });
  assert.equal(next.value.ok, true, JSON.stringify(next.value));
  assert.equal(next.value.speechRef, groupRef);
  const cutItems = speechItemsFromRender(next.rendered);
  assert.equal(cutItems.get('P01'), p01);
  assert.equal(cutItems.get('P02'), p02New, '截话后项引用不变');
  assert.equal(next.rendered.includes('X03'), false, '渲染不出现被裁掉的尾句');
  assert.equal(f.runtime.calls.length, callsBeforeNext + 1, 'next 只为下一拍唤醒 P02 一次');
  assert.equal(f.runtime.calls.at(-1).actor, 'P02');

  const success = await freezeReviewPreviewMany(f.call, f.continuationId, '（占位）重选和截话后按新项冻结。\n', [{
    speechRef: groupRef, relation: 'keep',
    overrides: [{ utteranceRef: p02New, relation: 'not_kept' }],
  }]);
  assert.ok(previewOf(await f.work(), success.preview.previewId).stageSpeech.entries[0].items.some(item => item.utteranceRef === p02New));

  const withdrawn = await f.call('writing_actor_stage', { action: 'withdraw', sceneId: f.opened.scene.sceneId });
  assert.equal(withdrawn.ok, true, JSON.stringify(withdrawn));
  const afterWithdraw = await f.call('writing_draft', {
    continuationId: f.continuationId, text: '（占位）撤场后旧项失效。\n',
    speechRetentions: [{ speechRef: groupRef, relation: 'keep', overrides: [{ utteranceRef: p01, relation: 'not_kept' }] }],
  });
  assert.equal(afterWithdraw.ok, false, JSON.stringify(afterWithdraw));
  assert.equal(afterWithdraw.code, 'stage_trial_speech_ref_invalid');
});

test('0.2.39 八组含逐项拆分仍一组一条并完整读写；第九组和九条旧上限均拒绝', async t => {
  const f = await setup(t, { participants: [{ holder: 'P01', feedback: 'now' }, { holder: 'P02', feedback: 'now' }] });
  const groups = [];
  for (const sceneId of ['synth-a', 'synth-b']) {
    const scene = syntheticScene(f, sceneId);
    for (let beat = 1; beat <= 4; beat += 1) groups.push(syntheticSpeakGroup(f, scene, beat));
  }
  assert.equal(groups.length, 8);
  assert.deepEqual(groups[0].candidateIds, groups[4].candidateIds, '不同场的候选号故意相同');
  const entries = groups.map(group => ({
    speechRef: group.selection.ref, relation: 'keep',
    overrides: [{ utteranceRef: group.selection.items[1].utteranceRef, relation: 'not_kept' }],
  }));
  const frozen = await freezeReviewPreviewMany(f.call, f.continuationId, '（占位）八组合法拆分。\n', entries);
  const work = await f.work();
  const preview = previewOf(work, frozen.preview.previewId);
  assert.equal(preview.stageSpeech.entries.length, 8, '八组含拆分仍只有八条 entry');
  const groupRefs = preview.stageSpeech.entries.map(entry => entry.groupRef);
  const beats = preview.stageSpeech.entries.map(entry => entry.beat);
  assert.equal(new Set(groupRefs).size, 8);
  assert.deepEqual(beats, [1, 2, 3, 4, 1, 2, 3, 4]);
  const refs = preview.stageSpeech.entries.flatMap(entry => [
    ...entry.utterances.map(utterance => utterance.utteranceRef),
    ...entry.items.map(item => item.utteranceRef),
  ]);
  assert.equal(refs.length, 16);
  assert.equal(new Set(refs).size, 16, '八组拆出的每项恰好一次且项引用唯一');
  for (const entry of preview.stageSpeech.entries) {
    assert.equal(entry.defaultRelation, 'keep');
    assert.equal(entry.utterances.length, 1);
    assert.equal(entry.utterances[0].speaker, 'P01');
    assert.equal(entry.utterances[0].text, 'SAME-LINE');
    assert.equal(entry.items.length, 1);
    assert.equal(entry.items[0].speaker, 'P02');
    assert.equal(entry.items[0].relation, 'not_kept');
    assert.equal(Object.hasOwn(entry.items[0], 'utterance'), false);
  }
  const pending = work.drafts.find(draft => draft.draftId === frozen.frozen.draftId).stageSpeechPending;
  assert.equal(parseStageTrialSpeechDraft(pending) !== undefined, true, '八条新格式冻结稿可解析');
  const read = await coldRead(f, preview.trialSource.versionId);
  assert.equal(read.status, 'recorded');
  assert.deepEqual(read.entries, preview.stageSpeech.entries);
  assert.equal(parseStageTrialSpeechDraft({ version: 1, entries: [...pending.entries, structuredClone(pending.entries[0])] }), undefined, '九条 entry 仍按旧上限拒绝');

  const ninth = syntheticSpeakGroup(f, syntheticScene(f, 'synth-c'), 1);
  const refsBefore = await readFile(join(f.fixture.root, '.writing', 'work', `${f.continuationId}.json`), 'utf8');
  const callsBefore = f.runtime.calls.length;
  const nine = await f.call('writing_draft', {
    continuationId: f.continuationId, text: '（占位）第九组应拒绝。\n',
    speechRetentions: [
      ...entries,
      { speechRef: ninth.selection.ref, relation: 'keep', overrides: [{ utteranceRef: ninth.selection.items[1].utteranceRef, relation: 'not_kept' }] },
    ],
  });
  assert.equal(nine.ok, false, JSON.stringify(nine));
  assert.equal(nine.code, 'stage_trial_speech_invalid');
  assert.equal(await readFile(join(f.fixture.root, '.writing', 'work', `${f.continuationId}.json`), 'utf8'), refsBefore);
  assert.equal(f.runtime.calls.length, callsBefore);
});

test('0.2.39 新逐项字段错配、重号、单侧丢失和关系矛盾均不交出正记录', async t => {
  const f = await setup(t, {
    participants: [{ holder: 'P01', feedback: 'now' }, { holder: 'P02', feedback: 'now' }],
    responses: {
      P01: [{ outcome: 'speak', text: 'X01-X02-X03' }],
      P02: [{ outcome: 'speak', text: 'Q04' }],
    },
  });
  const first = await dispatchSelectActors(f, ['P01', 'P02']);
  const items = speechItemsFromRender(first.rendered);
  const p01 = items.get('P01');
  const p02 = items.get('P02');
  const frozen = await freezeReviewPreviewMany(f.call, f.continuationId, '（占位）逐项字段错配对照。\n', [{
    speechRef: first.selected.speechRef, relation: 'keep',
    overrides: [{ utteranceRef: p01, relation: 'not_kept' }],
  }]);
  const baseline = await f.work();
  const versionId = previewOf(baseline, frozen.preview.previewId).trialSource.versionId;
  assert.equal((await coldRead(f, versionId)).status, 'recorded');
  const workPath = join(f.fixture.root, '.writing', 'work', `${f.continuationId}.json`);
  const changed = async mutate => {
    const work = structuredClone(baseline);
    mutate(work);
    await writeFile(workPath, `${JSON.stringify(work, null, 2)}\n`, 'utf8');
    const service = await coldRead(f, versionId);
    const pure = readStageTrialSpeechFromWork(work, versionId);
    await writeFile(workPath, `${JSON.stringify(baseline, null, 2)}\n`, 'utf8');
    return { service, pure };
  };
  const expectDenied = (reads, label) => {
    for (const read of [reads.service, reads.pure]) {
      assert.notEqual(read.status, 'recorded', `${label}: ${JSON.stringify(read)}`);
      assert.equal((read.entries ?? []).length, 0, `${label} 不交出条目`);
    }
    assert.equal(JSON.stringify(reads.service).includes('U01'), false);
    assert.equal(JSON.stringify(reads.pure).includes('U01'), false);
  };
  const pendingEntry = work => work.drafts.find(draft => draft.draftId === frozen.frozen.draftId).stageSpeechPending.entries[0];
  const versionEntry = work => work.previews.find(preview => preview.previewId === frozen.preview.previewId).stageSpeech.entries[0];

  expectDenied(await changed(work => { delete pendingEntry(work).groupRef; delete versionEntry(work).groupRef; }), '缺组标识');
  expectDenied(await changed(work => { delete pendingEntry(work).items[0].speaker; delete versionEntry(work).items[0].speaker; }), '项缺说者');
  expectDenied(await changed(work => { pendingEntry(work).items[0].utteranceRef = pendingEntry(work).utterances[0].utteranceRef; versionEntry(work).items[0].utteranceRef = versionEntry(work).utterances[0].utteranceRef; }), '项引用重号');
  expectDenied(await changed(work => {
    pendingEntry(work).items[0].utterance = structuredClone(pendingEntry(work).utterances[0]);
    versionEntry(work).items[0].utterance = structuredClone(versionEntry(work).utterances[0]);
  }), '取消项带内容');
  expectDenied(await changed(work => {
    delete pendingEntry(work).utterances[0].utteranceRef;
    delete versionEntry(work).utterances[0].utteranceRef;
  }), '主项缺项引用');
  expectDenied(await changed(work => {
    pendingEntry(work).relation = 'speech_only';
    versionEntry(work).relation = 'speech_only';
  }), '组关系与主项内容矛盾');
  expectDenied(await changed(work => { versionEntry(work).items.pop(); }), '版本单侧丢项');
  expectDenied(await changed(work => { pendingEntry(work).items[0].relation = 'undecided'; }), '待核与版本关系不一致');
});

test('0.2.39 同时转送两段：两来源各自建立相邻依赖，不因同场或同字合并', async t => {
  const f = await setup(t, {
    participants: [
      { holder: 'P01', feedback: 'now' },
      { holder: 'P02', feedback: 'now' },
      { holder: 'P03', feedback: 'now' },
    ],
    responses: {
      P01: [{ outcome: 'speak', text: 'X01-X02' }],
      P02: [{ outcome: 'silent' }, { outcome: 'speak', text: 'Y02' }],
      P03: [{ outcome: 'speak', text: 'Q04' }],
    },
  });
  const first = await dispatchSelectActors(f, ['P01', 'P03']);
  const next = await f.action('writing_actor_stage', {
    action: 'next', sceneId: f.opened.scene.sceneId,
    views: [
      { fromCandidateId: first.candidates[0].candidateId, toHolder: 'P02', fragment: 'X01-X02', basis: '听到甲', channel: 'heard', recognizedFrom: 'P01' },
      { fromCandidateId: first.candidates[1].candidateId, toHolder: 'P02', fragment: 'Q04', basis: '听到乙', channel: 'heard', recognizedFrom: 'P03' },
    ],
  });
  assert.equal(next.value.ok, true, JSON.stringify(next.value));
  const p02Row = next.value.rows.find(row => row.actor === 'P02');
  assert.ok(p02Row?.candidate);
  const second = await f.action('writing_actor_stage', {
    action: 'select', sceneId: f.opened.scene.sceneId, candidateIds: [p02Row.candidate.candidateId],
  });
  assert.equal(second.value.ok, true, JSON.stringify(second.value));
  const firstItems = speechItemsFromRender(next.rendered);
  const p02 = speechItemsFromRender(second.rendered).get('P02');
  const upstreamRef = next.value.speechRef;
  const downstreamRef = second.value.speechRef;
  for (const speaker of ['P01', 'P03']) {
    const result = await f.call('writing_draft', {
      continuationId: f.continuationId, text: `（占位）同时转送后取消 ${speaker}。\n`,
      speechRetentions: [
        { speechRef: upstreamRef, relation: 'keep', overrides: [{ utteranceRef: firstItems.get(speaker), relation: 'not_kept' }] },
        { speechRef: downstreamRef, relation: 'keep' },
      ],
    });
    assert.equal(result.ok, false, `${speaker}: ${JSON.stringify(result)}`);
    assert.equal(result.code, 'stage_trial_speech_dependency_pending');
    assert.match(result.message, new RegExp(firstItems.get(speaker), 'u'));
    assert.match(result.message, new RegExp(p02, 'u'));
  }
  const resolved = await freezeReviewPreviewMany(f.call, f.continuationId, '（占位）同时取消两段并把下游置为未定。\n', [
    { speechRef: upstreamRef, relation: 'not_kept' },
    { speechRef: downstreamRef, relation: 'undecided' },
  ]);
  const read = await coldRead(f, previewOf(await f.work(), resolved.preview.previewId).trialSource.versionId);
  assert.equal(read.status, 'undecided');
});

test('0.2.39b R1 工作文件或目标稿错挂任务号：stage 四入口拒绝且不改甲乙文件', async t => {
  const f = await setup(t, {
    responses: {
      P01: [{ outcome: 'speak', text: 'X01-X02-X03' }],
      P02: [{ outcome: 'speak', text: 'Q04' }],
    },
  });
  const aId = f.continuationId;
  await freezeReviewPreviewMany(f.call, aId, '（占位）甲稿。\n', []);
  const second = await f.call('writing_begin', {});
  assert.equal(second.ok, true, JSON.stringify(second));
  const bId = second.continuationId;
  const workDir = join(f.fixture.root, '.writing', 'work');
  const aPath = join(workDir, `${aId}.json`);
  const bPath = join(workDir, `${bId}.json`);
  const aBytes = await readFile(aPath, 'utf8');
  await writeFile(bPath, aBytes, 'utf8');
  const beforeA = await readFile(aPath, 'utf8');
  const beforeB = await readFile(bPath, 'utf8');
  const four = [
    ['writing_draft', { continuationId: bId, text: '（占位）乙应该失败。\n' }],
    ['writing_read_draft', { continuationId: bId, draftId: 'draft-v1' }],
    ['writing_review', { continuationId: bId, draftId: 'draft-v1', verdict: 'pass', summary: 'REV', findings: [] }],
    ['writing_preview', { continuationId: bId, draftId: 'draft-v1' }],
  ];
  for (const [tool, args] of four) {
    const result = await f.call(tool, args);
    assert.equal(result.ok, false, `${tool}: ${JSON.stringify(result)}`);
    assert.equal(result.code, 'stage_trial_work_mismatch');
    assert.equal(JSON.stringify(result).includes('甲稿'), false, `${tool} 不得回显甲正文`);
    assert.equal(JSON.stringify(result).includes('X01'), false);
    assert.equal(await readFile(aPath, 'utf8'), beforeA, `${tool} 不得写甲文件`);
    assert.equal(await readFile(bPath, 'utf8'), beforeB, `${tool} 不得写乙文件`);
  }

  const aWork = JSON.parse(beforeA);
  aWork.drafts[0].continuationId = bId;
  const mutatedA = `${JSON.stringify(aWork, null, 2)}\n`;
  await writeFile(aPath, mutatedA, 'utf8');
  const beforeMutated = await readFile(aPath, 'utf8');
  const beforeCopyB = await readFile(bPath, 'utf8');
  for (const [tool, args] of [
    ['writing_read_draft', { continuationId: aId, draftId: 'draft-v1' }],
    ['writing_review', { continuationId: aId, draftId: 'draft-v1', verdict: 'pass', summary: 'REV', findings: [] }],
    ['writing_preview', { continuationId: aId, draftId: 'draft-v1' }],
  ]) {
    const result = await f.call(tool, args);
    assert.equal(result.ok, false, `${tool}: ${JSON.stringify(result)}`);
    assert.equal(result.code, 'stage_trial_draft_mismatch');
    assert.equal(JSON.stringify(result).includes('甲稿'), false, `${tool} 不得回显错挂稿正文`);
    assert.equal(JSON.stringify(result).includes('X01'), false);
    assert.equal(await readFile(aPath, 'utf8'), beforeMutated, `${tool} 不得改写甲文件`);
    assert.equal(await readFile(bPath, 'utf8'), beforeCopyB, `${tool} 不得改写乙文件`);
  }
});

test('0.2.39b R2 项号只在主项最外层和附加项自身；旧形和内层不得夹带', () => {
  const validEntry = {
    relation: 'keep',
    utterances: [{
      utteranceRef: 'utt-a1', speaker: 'P02', text: 'Q04', heard: [], heardState: 'none',
    }],
    groupRef: 'speech-g1',
    beat: 1,
    defaultRelation: 'keep',
    items: [{
      utteranceRef: 'utt-b1', speaker: 'P01', relation: 'speech_only',
      utterance: { speaker: 'P01', text: 'X01', heard: [], heardState: 'not_retained' },
    }],
  };
  const legacyValid = {
    relation: 'keep',
    utterances: [{ speaker: 'P03', text: 'Q04', heard: [], heardState: 'none' }],
  };
  const validDraft = { version: 1, entries: [validEntry, legacyValid] };
  assert.ok(parseStageTrialSpeechDraft(validDraft), '合法混合 old/new 与 speech_only 附加项仍应可读');
  assert.ok(parseStageTrialSpeechVersionRecord({ versionId: 'v1', ...validDraft }), '合法版本记录仍应可读');

  const innerRef = structuredClone(validDraft);
  innerRef.entries[0].items[0].utterance.utteranceRef = 'utt-cancel-other';
  assert.equal(parseStageTrialSpeechDraft(innerRef), undefined, '附加项内层 utterance 不得带项号');
  assert.equal(parseStageTrialSpeechVersionRecord({ versionId: 'v1', ...innerRef }), undefined);

  const legacyRef = {
    version: 1,
    entries: [{ relation: 'keep', utterances: [{ speaker: 'P03', text: 'Q04', heard: [], heardState: 'none', utteranceRef: 'utt-cancel-other' }] }],
  };
  assert.equal(parseStageTrialSpeechDraft(legacyRef), undefined, '无逐项结构的旧形发言不得带项号');
  assert.equal(parseStageTrialSpeechVersionRecord({ versionId: 'v1', ...legacyRef }), undefined);

  const sameOuterRef = structuredClone(validDraft);
  sameOuterRef.entries[0].items[0].utterance.utteranceRef = 'utt-b1';
  assert.equal(parseStageTrialSpeechDraft(sameOuterRef), undefined, '内层即使填回外层同号也不得忽略');
});

test('0.2.39c R3 无关空槽不阻断目标稿读写，错挂仍明确拒绝', async t => {
  const f = await setup(t, {
    responses: {
      P01: [{ outcome: 'speak', text: 'X01-X02-X03' }],
      P02: [{ outcome: 'speak', text: 'Q04' }],
    },
  });
  await freezeReviewPreviewMany(f.call, f.continuationId, '（占位）目标稿甲。\n', []);
  const base = await f.work();
  const workPath = join(f.fixture.root, '.writing', 'work', `${f.continuationId}.json`);
  const writeWork = async work => writeFile(workPath, `${JSON.stringify(work, null, 2)}\n`, 'utf8');
  const phases = [
    ['writing_read_draft', { continuationId: f.continuationId, draftId: 'draft-v1' }],
    ['writing_review', { continuationId: f.continuationId, draftId: 'draft-v1', verdict: 'pass', summary: 'REV', findings: [] }],
    ['writing_preview', { continuationId: f.continuationId, draftId: 'draft-v1' }],
  ];
  for (const side of ['push', 'unshift']) {
    const withNull = structuredClone(base);
    withNull.drafts[side](null);
    await writeWork(withNull);
    const beforeRead = await readFile(workPath, 'utf8');
    const read = await f.call('writing_read_draft', { continuationId: f.continuationId, draftId: 'draft-v1' });
    assert.equal(read.ok, true, `${side}: ${JSON.stringify(read)}`);
    assert.equal(read.text, '（占位）目标稿甲。\n');
    assert.equal(await readFile(workPath, 'utf8'), beforeRead, '只读目标不应清洗空槽');

    await writeWork(withNull);
    const review = await f.call('writing_review', {
      continuationId: f.continuationId, draftId: 'draft-v1', verdict: 'pass', summary: 'REV2', findings: [],
    });
    assert.equal(review.ok, true, `${side} review: ${JSON.stringify(review)}`);
    const afterReview = await f.work();
    assert.deepEqual(afterReview.drafts, withNull.drafts, '审核不得删除或改写空槽');
    assert.equal(afterReview.reviews.length, withNull.reviews.length + 1);

    await writeWork(withNull);
    const preview = await f.call('writing_preview', { continuationId: f.continuationId, draftId: 'draft-v1' });
    assert.equal(preview.ok, true, `${side} preview: ${JSON.stringify(preview)}`);
    const afterPreview = await f.work();
    assert.deepEqual(afterPreview.drafts, withNull.drafts, '预览不得删除或改写空槽');
    assert.equal(afterPreview.previews.length, withNull.previews.length + 1);
  }

  const second = await f.call('writing_begin', {});
  assert.equal(second.ok, true, JSON.stringify(second));
  const mismatched = structuredClone(base);
  mismatched.drafts[0].continuationId = second.continuationId;
  mismatched.drafts.push(null);
  await writeWork(mismatched);
  const beforeDeny = await readFile(workPath, 'utf8');
  for (const [tool, args] of phases) {
    const result = await f.call(tool, args);
    assert.equal(result.ok, false, `${tool}: ${JSON.stringify(result)}`);
    assert.equal(result.code, 'stage_trial_draft_mismatch');
    assert.equal(JSON.stringify(result).includes('目标稿甲'), false);
    assert.equal(await readFile(workPath, 'utf8'), beforeDeny, `${tool} 不得写文件`);
  }
});

test('0.2.39c R4 同任务同号目标稿不唯一时，读/审/预览均拒绝且不选第一份', async t => {
  const f = await setup(t, {
    responses: {
      P01: [{ outcome: 'speak', text: 'X01-X02-X03' }],
      P02: [{ outcome: 'speak', text: 'Q04' }],
    },
  });
  await freezeReviewPreviewMany(f.call, f.continuationId, '（占位）目标稿甲。\n', []);
  const second = await f.call('writing_draft', { continuationId: f.continuationId, text: '（占位）目标稿乙。\n' });
  assert.equal(second.ok, true, JSON.stringify(second));
  const work = await f.work();
  const original = work.drafts.find(draft => draft.draftId === 'draft-v1');
  const duplicateSource = work.drafts.find(draft => draft.draftId === 'draft-v2');
  assert.ok(original && duplicateSource);
  const different = { ...structuredClone(duplicateSource), draftId: 'draft-v1' };
  const same = structuredClone(original);
  const variants = [
    ['different-push', [original, different]],
    ['different-unshift', [different, original]],
    ['same-push', [original, same]],
    ['same-unshift', [same, original]],
  ];
  const workPath = join(f.fixture.root, '.writing', 'work', `${f.continuationId}.json`);
  const phases = [
    ['writing_read_draft', { continuationId: f.continuationId, draftId: 'draft-v1' }],
    ['writing_review', { continuationId: f.continuationId, draftId: 'draft-v1', verdict: 'pass', summary: 'REV', findings: [] }],
    ['writing_preview', { continuationId: f.continuationId, draftId: 'draft-v1' }],
  ];
  for (const [label, drafts] of variants) {
    const changed = structuredClone(work);
    changed.drafts = drafts;
    await writeFile(workPath, `${JSON.stringify(changed, null, 2)}\n`, 'utf8');
    const before = await readFile(workPath, 'utf8');
    for (const [tool, args] of phases) {
      const result = await f.call(tool, args);
      assert.equal(result.ok, false, `${label} ${tool}: ${JSON.stringify(result)}`);
      assert.equal(result.code, 'stage_trial_draft_not_unique');
      assert.equal(/TypeError|Cannot read properties/.test(JSON.stringify(result)), false);
      assert.equal(JSON.stringify(result).includes('目标稿甲'), false);
      assert.equal(JSON.stringify(result).includes('目标稿乙'), false);
      assert.equal(await readFile(workPath, 'utf8'), before, `${label} ${tool} 不得写文件`);
    }
  }
});







