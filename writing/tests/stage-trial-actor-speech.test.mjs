/**
 * 0.2.41：绑定版按人只读提取说听。
 * 只验证编号夹具、换进程读取、真实组包离线对照和来源边界；不唤醒演员、不写作品。
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createActorTool } from '../dist/adapters/desktop/actor-tools.js';
import { apply } from '../dist/adapters/desktop/plugin.js';
import { WritingService } from '../dist/application/writing-service.js';
import { actorPrompt, buildActorPacket } from '../dist/domain/actor-context.js';
import { TRIAL_PREVIEW_CANCEL_LABEL } from '../dist/domain/continuation.js';
import { createFakeActorRuntime } from './support/fake-actor-runtime.mjs';
import { createFakeDshHost } from './support/fake-dsh-host.mjs';
import { createFixture } from './support/fixtures.mjs';

const digest = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
const json = value => `${JSON.stringify(value, null, 2)}\n`;
const READ_ACTOR_SPEECH = fileURLToPath(new URL('./support/read-actor-speech.mjs', import.meta.url));

const A_TEXT = '甲员整理分到一半的卡片，抬眼问她：“今日是蓝签——”\n\n乙员核对左边台上的标签发现颜色不对，立刻停了下来。她按下蓝键，说道：“重新核对！”\n\n甲员把手里卡片放了回去：“哪一张？”他转头望向她。乙员拿起登记表，往前走一步。';
const B_TEXT = '甲员整理分到一半的卡片，抬眼问她：“今日是蓝签——”\n\n乙员核对左边台上的标签发现颜色不对，立刻停了下来。她按下蓝色按钮。\n\n甲员把手里卡片放了回去，转头望向她。乙员拿起登记表，往前走一步。';

const A_ENTRIES = () => [
  {
    relation: 'keep',
    utterances: [
      {
        speaker: '甲员', text: '今日是蓝签',
        heard: [{ holder: '乙员', fragment: '今日是蓝签', channel: 'heard', recognizedFrom: '甲员' }],
        heardState: 'complete',
      },
      {
        speaker: '乙员', text: '重新核对！',
        heard: [{ holder: '甲员', fragment: '重新核对！', channel: 'heard', recognizedFrom: '乙员' }],
        heardState: 'complete',
      },
    ],
  },
  {
    relation: 'speech_only',
    utterances: [{ speaker: '甲员', text: '哪一张？', heard: [], heardState: 'not_retained' }],
  },
];

const B_ENTRIES = () => [
  {
    relation: 'keep',
    groupRef: 'g-b1', beat: 1, defaultRelation: 'keep',
    utterances: [{
      utteranceRef: 'u-b1', speaker: '甲员', text: '今日是蓝签',
      heard: [{ holder: '乙员', fragment: '今日是蓝签', channel: 'heard', recognizedFrom: '甲员' }],
      heardState: 'complete',
    }],
    items: [{ utteranceRef: 'u-b2', speaker: '乙员', relation: 'not_kept' }],
  },
  { relation: 'undecided', utterances: [] },
];

const MIXED_ENTRIES = () => [
  {
    relation: 'keep', groupRef: 'g-m1', beat: 1, defaultRelation: 'keep',
    utterances: [{
      utteranceRef: 'u-main', speaker: 'P01', text: 'X01-X02-X03',
      heard: [
        { holder: 'P02', fragment: 'X02', channel: 'heard' },
        { holder: 'P03', fragment: 'X02', channel: 'half_heard' },
      ],
      heardState: 'complete',
    }],
    items: [{
      utteranceRef: 'u-p02', speaker: 'P02', relation: 'speech_only',
      utterance: { speaker: 'P02', text: 'S02-NOT-IN-BODY', heard: [], heardState: 'not_retained' },
    }],
  },
  {
    relation: 'keep', groupRef: 'g-m2', beat: 2, defaultRelation: 'keep',
    utterances: [{
      utteranceRef: 'u-p04', speaker: 'P01', text: 'PARTIAL-LINE',
      heard: [{ holder: 'P04', fragment: 'PART', channel: 'heard', recognizedFrom: 'P01' }],
      heardState: 'partial',
    }],
    items: [],
  },
];

const GRID_ENTRIES = () => [
  {
    relation: 'keep',
    utterances: [{
      speaker: 'P01', text: 'X01-X02-X03',
      heard: [
        { holder: 'P02', fragment: 'X01-X02-X03', channel: 'heard' },
        { holder: 'P03', fragment: 'X02', channel: 'heard' },
        { holder: 'P04', fragment: 'X02', channel: 'heard', recognizedFrom: 'P01' },
        { holder: 'P05', fragment: 'X01-X02-X03', channel: 'heard', recognizedFrom: 'P01' },
        { holder: 'P06', fragment: 'X02', channel: 'half_heard' },
      ],
      heardState: 'complete',
    }],
  },
  {
    relation: 'keep',
    utterances: [
      {
        speaker: 'P01', text: 'X01-X02-X03',
        heard: [{ holder: 'P04', fragment: 'X02', channel: 'heard', recognizedFrom: 'P01' }],
        heardState: 'complete',
      },
      {
        speaker: 'P01', text: 'X-LIE',
        heard: [{ holder: 'P02', fragment: 'X-LIE', channel: 'heard', recognizedFrom: 'P01' }],
        heardState: 'complete',
      },
    ],
  },
];

function makeHost(t, root) {
  const host = createFakeDshHost({ root });
  t.after(() => host.dispose());
  host.services.set('sessionProjections', { register() { return () => undefined; } });
  apply(host.ctx, { stageTrialOnly: true });
  return host;
}

function caller(host, root, { sessionId = 'actor-speech-session', callId = 'actor-speech-call-1' } = {}) {
  const exec = host.exec({ id: sessionId, session: { id: sessionId, header: { cwd: root } } });
  const call = (name, args = {}, useExec = { ...exec, callId }) => {
    const definition = host.registered.get(name);
    assert.ok(definition, `缺少工具 ${name}`);
    return definition.execute(args, useExec);
  };
  call.root = root;
  return { exec, call };
}

async function projectOf(t) {
  const fixture = await createFixture({
    title: '站点·041',
    branches: [{ id: 'main', title: '主线', dir: '正文', chapters: { '第001章.md': '第001章原文。\n' } }],
  });
  t.after(fixture.cleanup);
  return fixture;
}

async function createPreview(call, text, { continuationId, previews = 1 } = {}) {
  const begun = continuationId === undefined ? await call('writing_begin', {}) : { ok: true, continuationId };
  assert.equal(begun.ok, true, JSON.stringify(begun));
  const draft = await call('writing_draft', { continuationId: begun.continuationId, text });
  assert.equal(draft.ok, true, JSON.stringify(draft));
  const review = await call('writing_review', {
    continuationId: begun.continuationId, draftId: draft.draftId, verdict: 'pass', summary: '同版通过。', findings: [],
  });
  assert.equal(review.ok, true, JSON.stringify(review));
  const previewIds = [];
  for (let index = 0; index < previews; index += 1) {
    const preview = await call('writing_preview', { continuationId: begun.continuationId, draftId: draft.draftId });
    assert.equal(preview.ok, true, JSON.stringify(preview));
    previewIds.push(preview.previewId);
  }
  const workPath = join(call.root, '.writing', 'work', `${begun.continuationId}.json`);
  return {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    reviewId: review.reviewId,
    previewIds,
    workPath,
    work: JSON.parse(await readFile(workPath, 'utf8')),
  };
}

async function installSpeech(workPath, entries, { recordPreviewId } = {}) {
  const work = JSON.parse(await readFile(workPath, 'utf8'));
  const candidates = work.previews.filter(item => item.trialSource !== undefined);
  assert.ok(candidates.length > 0, '需要带 trialSource 的试读卡');
  const recordPreview = recordPreviewId === undefined
    ? candidates[0]
    : work.previews.find(item => item.previewId === recordPreviewId);
  assert.ok(recordPreview?.trialSource, '记录卡应存在');
  const draft = work.drafts.find(item => item.draftId === recordPreview.draftId);
  assert.ok(draft, '记录稿应存在');
  draft.stageSpeechPending = { version: 1, entries: structuredClone(entries) };
  recordPreview.stageSpeech = {
    version: 1,
    versionId: recordPreview.trialSource.versionId,
    entries: structuredClone(entries),
  };
  await writeFile(workPath, json(work), 'utf8');
  return work;
}

function selectLabel(host, predicate) {
  host.answerQueue.push(request => {
    const question = request.questions[0];
    assert.equal(question.id, 'trial-preview-bind');
    const options = question.options.filter(option => option.label !== TRIAL_PREVIEW_CANCEL_LABEL);
    const option = options.find(predicate);
    assert.ok(option, JSON.stringify(options));
    return { selected: [option.label] };
  });
}

function selectOnly(host) {
  selectLabel(host, () => true);
}

function selectText(host, substring) {
  selectLabel(host, option => option.label.includes(substring) || (option.description ?? '').includes(substring));
}

function selectCardTail(host, previewId) {
  selectLabel(host, option => option.label.includes(`卡尾${previewId.slice(-6)}`));
}

async function bindProject(t, { texts = [A_TEXT], select = host => selectOnly(host), afterPreview } = {}) {
  const fixture = await projectOf(t);
  const host = makeHost(t, fixture.root);
  const c = caller(host, fixture.root);
  c.root = fixture.root;
  const previews = [];
  for (const text of texts) previews.push(await createPreview(c.call, text));
  if (afterPreview !== undefined) await afterPreview({ fixture, host, c, previews });
  select(host);
  const binding = await c.call('writing_trial_bind', {});
  assert.equal(binding.ok, true, JSON.stringify(binding));
  return { fixture, host, c, previews, binding };
}

function sourceRead(service, fixture, trialTaskId, actor) {
  return service.readStageTrialActorSpeech(
    { sessionId: 'actor-speech-read', workspace: fixture.backend.workspace },
    { trialTaskId, actor },
  );
}

function stageService(fixture, options = { stageTrialOnly: true }) {
  return new WritingService({
    author: fixture.author, clock: fixture.backend.clock, ids: fixture.backend.ids, hasher: fixture.backend.hasher,
  }, options);
}

function readChild(root, trialTaskId, actor) {
  const child = spawnSync(process.execPath, [READ_ACTOR_SPEECH, root, trialTaskId, actor], {
    cwd: process.cwd(), encoding: 'utf8', timeout: 15000, windowsHide: true,
  });
  assert.equal(child.status, 0, `${child.stdout}\n${child.stderr}`);
  return JSON.parse(child.stdout);
}

async function snapshot(root) {
  const result = {};
  async function walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) { await walk(full); continue; }
      result[relative(root, full).replaceAll('\\', '/')] = digest(await readFile(full, 'utf8'));
    }
  }
  await walk(root);
  return result;
}

function projectLegacyHeard(heard) {
  return heard.flatMap(item => {
    if (item.channel === 'half_heard') return [{ channel: 'half_heard', timing: '前一场', fragment: item.fragment }];
    if (item.recognizedFrom === undefined) return [];
    return [{ from: item.recognizedFrom, timing: '前一场', fragment: item.fragment }];
  });
}

function projectLegacySaid(said) {
  return said.map(item => ({ timing: '前一场', text: item.text }));
}

function assertNoMaterial(result, text) {
  assert.equal(result.ok, false, JSON.stringify(result));
  assert.equal(result.said, undefined);
  assert.equal(result.heard, undefined);
  if (text !== undefined) assert.equal(JSON.stringify(result).includes(text), false);
}

test('0.2.41 A/B 三人：工具造源、脚本选版后换进程只凭绑定号和角色提取；提取不改判为接戏', async t => {
  const fa = await bindProject(t, {
    texts: [A_TEXT, B_TEXT],
    select: host => selectText(host, '她按下蓝键'),
    afterPreview: async ({ previews }) => {
      await installSpeech(previews[0].workPath, A_ENTRIES());
      await installSpeech(previews[1].workPath, B_ENTRIES());
    },
  });
  const beforeA = await snapshot(fa.fixture.root);
  const asksA = fa.host.asks.length;
  const a = {};
  for (const actor of ['甲员', '乙员', '丙员']) a[actor] = readChild(fa.fixture.root, fa.binding.trialTaskId, actor);

  const fb = await bindProject(t, {
    texts: [B_TEXT],
    select: host => selectOnly(host),
    afterPreview: async ({ previews }) => { await installSpeech(previews[0].workPath, B_ENTRIES()); },
  });
  const beforeB = await snapshot(fb.fixture.root);
  const asksB = fb.host.asks.length;
  const b = {};
  for (const actor of ['甲员', '乙员', '丙员']) b[actor] = readChild(fb.fixture.root, fb.binding.trialTaskId, actor);

  assert.deepEqual(a['甲员'].said.map(item => item.text), ['今日是蓝签', '哪一张？']);
  assert.deepEqual(a['甲员'].heard, [{ channel: 'heard', fragment: '重新核对！', recognizedFrom: '乙员' }]);
  assert.deepEqual(a['乙员'].said.map(item => item.text), ['重新核对！']);
  assert.deepEqual(a['乙员'].heard, [{ channel: 'heard', fragment: '今日是蓝签', recognizedFrom: '甲员' }]);
  assert.deepEqual(a['丙员'].said, []);
  assert.deepEqual(a['丙员'].heard, []);
  assert.deepEqual(b['甲员'].said.map(item => item.text), ['今日是蓝签']);
  assert.deepEqual(b['甲员'].heard, []);
  assert.deepEqual(b['乙员'].said, []);
  assert.deepEqual(b['乙员'].heard, [{ channel: 'heard', fragment: '今日是蓝签', recognizedFrom: '甲员' }]);
  assert.deepEqual(b['丙员'].said, []);
  assert.deepEqual(b['丙员'].heard, []);

  for (const result of [a['甲员'], a['乙员'], a['丙员'], b['甲员'], b['乙员'], b['丙员']]) {
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.experiencesReady, false);
    assert.equal(result.speechPinnedAtBind, false);
    assert.equal(result.speechStatus, 'recorded');
    assert.equal(result.speechPartial, true);
    assert.equal(Object.hasOwn(result, 'text'), false);
    assert.equal(Object.hasOwn(result, 'entries'), false);
    assert.equal(result.said.some(item => item.text.includes('存根')), false);
  }

  const noOld = actorPrompt(buildActorPacket({ actor: '丙员', location: '站点', present: ['甲员', '乙员'] }).packet);
  for (const result of [a['丙员'], b['丙员']]) {
    const packet = buildActorPacket({
      actor: '丙员', location: '站点', present: ['甲员', '乙员'],
      priorSaid: projectLegacySaid(result.said), priorHeard: projectLegacyHeard(result.heard),
    }).packet;
    assert.equal(actorPrompt(packet), noOld, '丙员 A/B 与无旧话组包必须逐字相同');
    assert.equal(Object.hasOwn(packet, 'priorSaid'), false);
    assert.equal(Object.hasOwn(packet, 'priorHeard'), false);
  }
  const aZhou = buildActorPacket({
    actor: '甲员', location: '站点', present: ['乙员', '丙员'],
    priorSaid: projectLegacySaid(a['甲员'].said), priorHeard: projectLegacyHeard(a['甲员'].heard),
  }).packet;
  assert.deepEqual(aZhou.priorSaid, [
    { timing: '前一场', text: '今日是蓝签' },
    { timing: '前一场', text: '哪一张？' },
  ]);
  assert.deepEqual(aZhou.priorHeard, [{ from: '乙员', timing: '前一场', fragment: '重新核对！' }]);
  assert.deepEqual(await snapshot(fa.fixture.root), beforeA, '提取不得写文件');
  assert.deepEqual(await snapshot(fb.fixture.root), beforeB, '提取不得写文件');
  assert.equal(fa.host.asks.length, asksA, '提取不得再问读者');
  assert.equal(fb.host.asks.length, asksB, '提取不得再问读者');
});

test('0.2.41 同版第二张卡、混合 items、未知来源、半句与部分实收；不借另一张卡补丢失原卡', async t => {
  const fixture = await projectOf(t);
  const host = makeHost(t, fixture.root);
  const c = caller(host, fixture.root);
  c.root = fixture.root;
  const A = await createPreview(c.call, '正文只写动作，没有引用台词。\n', { previews: 2 });
  assert.ok(A.previewIds[0] && A.previewIds[1]);
  assert.equal(A.work.previews.find(item => item.previewId === A.previewIds[1]).stageSpeech, undefined, '第二张卡本身不应带记录');
  selectCardTail(host, A.previewIds[1]);
  const binding = await c.call('writing_trial_bind', {});
  assert.equal(binding.ok, true, JSON.stringify(binding));
  assert.equal(binding.source.previewId, A.previewIds[1]);
  const workAfterSpeech = await installSpeech(A.workPath, MIXED_ENTRIES(), { recordPreviewId: A.previewIds[0] });
  assert.ok(workAfterSpeech.previews.find(item => item.previewId === A.previewIds[0]).stageSpeech);
  assert.equal(workAfterSpeech.previews.find(item => item.previewId === A.previewIds[1]).stageSpeech, undefined);

  const service = stageService(fixture);
  const p01 = await sourceRead(service, fixture, binding.trialTaskId, 'P01');
  const p02 = await sourceRead(service, fixture, binding.trialTaskId, 'P02');
  const p03 = await sourceRead(service, fixture, binding.trialTaskId, 'P03');
  const p04 = await sourceRead(service, fixture, binding.trialTaskId, 'P04');
  assert.equal(p01.ok, true, JSON.stringify(p01));
  assert.deepEqual(p01.said.map(item => item.text), ['X01-X02-X03', 'PARTIAL-LINE'], '正文省略不能自动取消');
  assert.deepEqual(p01.heard, []);
  assert.deepEqual(p02.said, [{ text: 'S02-NOT-IN-BODY' }], 'items 中的 speech_only 必须进入本人实说');
  assert.deepEqual(p02.heard, [{ channel: 'heard', fragment: 'X02' }], '仅保留本人原片段，不按后台 speaker 补认源');
  assert.equal(JSON.stringify(p02).includes('P01'), false, '不得把实际说者或后台字段交给 P02');
  assert.deepEqual(p03.heard, [{ channel: 'half_heard', fragment: 'X02' }], '匿名半句仍是半句');
  assert.deepEqual(p04.heard, [{ channel: 'heard', fragment: 'PART', recognizedFrom: 'P01' }]);
  assert.equal(p01.speechPartial, true);
  assert.equal(p02.speechStatus, 'recorded');
  assert.equal(p02.speechPartial, true);
  assert.equal(p03.speechPartial, true);
  assert.equal(p04.speechPartial, true);
  assert.equal(p02.checks.legacyPriorHeard.unrepresentable.includes('unidentified_source'), true);
  assert.equal(p02.checks.legacyPriorHeard.representable, false);
  assert.equal(p04.checks.legacyPriorHeard.representable, true);

  const C = await createPreview(c.call, '正文只写动作，没有引用台词。\n');
  await installSpeech(C.workPath, [{
    relation: 'keep',
    utterances: [{ speaker: 'P01', text: 'FROM-OTHER-TASK', heard: [], heardState: 'none' }],
  }]);
  const p01Again = await sourceRead(service, fixture, binding.trialTaskId, 'P01');
  assert.deepEqual(p01Again.said.map(item => item.text), ['X01-X02-X03', 'PARTIAL-LINE'], '同文不同任务不得串入');

  const current = JSON.parse(await readFile(A.workPath, 'utf8'));
  current.previews = current.previews.filter(item => item.previewId !== binding.source.previewId);
  await writeFile(A.workPath, json(current), 'utf8');
  const missingOriginal = await sourceRead(service, fixture, binding.trialTaskId, 'P01');
  assertNoMaterial(missingOriginal, 'X01-X02-X03');
  assert.equal(missingOriginal.code, 'stage_trial_bind_stale', '原卡丢失时不能借同版另一张卡');
});

test('0.2.41 四格听闻、半句、同文两次与说谎；不可表达的差异明确留在检查状态', async t => {
  const { fixture, previews, binding } = await bindProject(t, {
    texts: ['X01-X02-X03'],
    afterPreview: async ({ previews }) => { await installSpeech(previews[0].workPath, GRID_ENTRIES()); },
  });
  const service = stageService(fixture);
  const results = {};
  for (const actor of ['P01', 'P02', 'P03', 'P04', 'P05', 'P06']) {
    results[actor] = await sourceRead(service, fixture, binding.trialTaskId, actor);
    assert.equal(results[actor].ok, true, JSON.stringify(results[actor]));
    assert.equal(results[actor].speechStatus, 'recorded');
    assert.equal(results[actor].speechPartial, false);
  }
  assert.deepEqual(results.P01.said.map(item => item.text), ['X01-X02-X03', 'X01-X02-X03', 'X-LIE']);
  assert.deepEqual(results.P02.heard, [
    { channel: 'heard', fragment: 'X01-X02-X03' },
    { channel: 'heard', fragment: 'X-LIE', recognizedFrom: 'P01' },
  ]);
  assert.deepEqual(results.P03.heard, [{ channel: 'heard', fragment: 'X02' }], '完整听闻状态不能把片段补成整句');
  assert.equal(JSON.stringify(results.P03).includes('P01'), false);
  assert.deepEqual(results.P04.heard, [
    { channel: 'heard', fragment: 'X02', recognizedFrom: 'P01' },
    { channel: 'heard', fragment: 'X02', recognizedFrom: 'P01' },
  ], '真实两次收听不按文字合并');
  assert.deepEqual(results.P05.heard, [{ channel: 'heard', fragment: 'X01-X02-X03', recognizedFrom: 'P01' }]);
  assert.deepEqual(results.P06.heard, [{ channel: 'half_heard', fragment: 'X02' }]);
  assert.equal(results.P02.checks.legacyPriorHeard.unrepresentable.includes('unidentified_source'), true);
  assert.equal(results.P03.checks.legacyPriorHeard.unrepresentable.includes('unidentified_source'), true);
  assert.equal(results.P04.checks.legacyPriorHeard.unrepresentable.includes('duplicate_occurrence'), true);
  assert.equal(results.P05.checks.legacyPriorHeard.representable, true);
  assert.equal(results.P06.checks.legacyPriorHeard.representable, true);

  const p03Legacy = buildActorPacket({
    actor: 'P03', location: '站点', present: ['P01'], priorHeard: projectLegacyHeard(results.P03.heard),
  }).packet;
  assert.equal(p03Legacy.priorHeard, undefined, '旧组包装不下未认源整句；041 结果仍保留它');
  assert.deepEqual(results.P03.heard, [{ channel: 'heard', fragment: 'X02' }]);

  const p04Legacy = buildActorPacket({
    actor: 'P04', location: '站点', present: ['P01'], priorHeard: projectLegacyHeard(results.P04.heard),
  }).packet;
  assert.equal(p04Legacy.priorHeard?.length, 1, '旧 priorHeard 会按相同 from/timing/fragment 合并');
  assert.equal(projectLegacyHeard(results.P04.heard).length, 2);

  const p05Legacy = buildActorPacket({
    actor: 'P05', location: '站点', present: ['P01'], priorHeard: projectLegacyHeard(results.P05.heard),
  }).packet;
  assert.equal(p05Legacy.priorHeard?.length, 1);
  const p05WithSameMemory = buildActorPacket({
    actor: 'P05', location: '站点', present: ['P01'],
    knowledge: [{ text: 'X01-X02-X03', acquisition: 'heard', belief: 'believes', memory: 'remembers' }],
    priorHeard: projectLegacyHeard(results.P05.heard),
  }).packet;
  assert.equal(p05WithSameMemory.priorHeard, undefined, '旧组包遇到同字记忆会抑制；041 结果仍保留本人听到了');
  assert.deepEqual(results.P05.heard, [{ channel: 'heard', fragment: 'X01-X02-X03', recognizedFrom: 'P01' }]);

  const p06Legacy = buildActorPacket({
    actor: 'P06', location: '站点', present: ['P01'], priorHeard: projectLegacyHeard(results.P06.heard),
  }).packet;
  assert.deepEqual(p06Legacy.priorHeard, [{ channel: 'half_heard', timing: '前一场', fragment: 'X02' }]);

  const liarPacket = buildActorPacket({
    actor: 'P01', location: '站点', present: ['P02'], priorSaid: projectLegacySaid(results.P01.said),
  }).packet;
  assert.equal(liarPacket.priorSaid.some(item => item.text === 'X-LIE'), true, '说谎仍是本人说过的原话，不是事实');
});

test('0.2.41 整版记录状态：有记录无个人项、全取消、未定、缺失、损坏、源失效可区分', async t => {
  const cases = [
    {
      label: '有记录无个人项',
      entries: [{
        relation: 'keep',
        utterances: [{
          speaker: 'P01', text: 'NOT-IN-TEXT',
          heard: [{ holder: 'P02', fragment: 'NOT-IN-TEXT', channel: 'heard' }],
          heardState: 'complete',
        }],
      }],
      actor: 'OUT',
      status: 'recorded', reason: undefined, said: [], heard: [],
    },
    {
      label: '全取消',
      entries: [{ relation: 'not_kept', utterances: [] }],
      actor: 'P01', status: 'cancelled', reason: undefined, said: [], heard: [],
    },
    {
      label: '未定',
      entries: [{ relation: 'undecided', utterances: [] }],
      actor: 'P01', status: 'undecided', reason: undefined, said: [], heard: [],
    },
    {
      label: '历史缺失',
      entries: undefined,
      actor: 'P01', status: 'missing', reason: 'not_recorded', said: [], heard: [],
    },
  ];
  for (const item of cases) {
    const fixture = await projectOf(t);
    const host = makeHost(t, fixture.root);
    const c = caller(host, fixture.root);
    c.root = fixture.root;
    const pre = await createPreview(c.call, '正文没有台词，只有动作。\n');
    selectOnly(host);
    const binding = await c.call('writing_trial_bind', {});
    assert.equal(binding.ok, true, JSON.stringify(binding));
    if (item.entries !== undefined) await installSpeech(pre.workPath, item.entries);
    const result = await sourceRead(stageService(fixture), fixture, binding.trialTaskId, item.actor);
    assert.equal(result.ok, true, `${item.label}: ${JSON.stringify(result)}`);
    assert.equal(result.speechStatus, item.status, item.label);
    assert.equal(result.speechReason, item.reason, item.label);
    assert.deepEqual(result.said, item.said, item.label);
    assert.deepEqual(result.heard, item.heard, item.label);
    if (item.label === '有记录无个人项') {
      assert.equal(result.speechPartial, false);
      const p01 = await sourceRead(stageService(fixture), fixture, binding.trialTaskId, 'P01');
      assert.deepEqual(p01.said, [{ text: 'NOT-IN-TEXT' }], '正文省略不能自动取消');
    }
  }

  const corrupt = await bindProject(t, {
    texts: ['CORRUPT-SPEECH'],
    afterPreview: async ({ previews }) => { await installSpeech(previews[0].workPath, A_ENTRIES()); },
  });
  const corruptWork = JSON.parse(await readFile(corrupt.previews[0].workPath, 'utf8'));
  const corruptSpeech = corruptWork.previews.find(item => item.previewId === corrupt.previews[0].previewIds[0]).stageSpeech;
  corruptSpeech.entries[0].utterances[0].text = 'BROKEN';
  corruptSpeech.entries[0].utterances[0].heard[0].fragment = 'BROKEN';
  await writeFile(corrupt.previews[0].workPath, json(corruptWork), 'utf8');
  const corruptResult = await sourceRead(stageService(corrupt.fixture), corrupt.fixture, corrupt.binding.trialTaskId, '甲员');
  assert.equal(corruptResult.ok, true, JSON.stringify(corruptResult));
  assert.equal(corruptResult.speechStatus, 'missing');
  assert.equal(corruptResult.speechReason, 'invalid_metadata');
  assert.deepEqual(corruptResult.said, []);
  assert.deepEqual(corruptResult.heard, []);

  const corruptWorkSource = await bindProject(t, { texts: ['CORRUPT-WORK'] });
  await writeFile(corruptWorkSource.previews[0].workPath, '{"broken":', 'utf8');
  const corruptSourceResult = await sourceRead(stageService(corruptWorkSource.fixture), corruptWorkSource.fixture, corruptWorkSource.binding.trialTaskId, '甲员');
  assertNoMaterial(corruptSourceResult, 'CORRUPT-WORK');
});

test('0.2.41 一次提取只读一份源 work 正文快照；替换件不会在第二次读取时接入', async t => {
  const { fixture, previews, binding } = await bindProject(t, {
    texts: ['READ-COUNT'],
    afterPreview: async ({ previews }) => { await installSpeech(previews[0].workPath, A_ENTRIES()); },
  });
  const original = JSON.parse(await readFile(previews[0].workPath, 'utf8'));
  const alternate = structuredClone(original);
  const alternateEntries = [{
    relation: 'keep',
    utterances: [{ speaker: '甲员', text: 'SECOND-SNAPSHOT', heard: [], heardState: 'none' }],
  }];
  alternate.drafts.find(item => item.draftId === previews[0].draftId).stageSpeechPending = { version: 1, entries: alternateEntries };
  alternate.previews.find(item => item.previewId === previews[0].previewIds[0]).stageSpeech = {
    version: 1,
    versionId: previews[0].work.previews.find(item => item.previewId === previews[0].previewIds[0]).trialSource.versionId,
    entries: alternateEntries,
  };
  const sourceSuffix = `.writing/work/${previews[0].continuationId}.json`.replaceAll('\\', '/');
  const originalReadText = fixture.backend.workspace.readText.bind(fixture.backend.workspace);
  let sourceReads = 0;
  let bindingReads = 0;
  fixture.backend.workspace.readText = async path => {
    const normalized = path.replaceAll('\\', '/');
    if (normalized.endsWith(sourceSuffix)) {
      sourceReads += 1;
      if (sourceReads === 2) return { ok: true, text: json(alternate), version: 'replaceable-second-snapshot' };
    }
    if (normalized.endsWith(`${binding.trialTaskId}.trial.json`)) bindingReads += 1;
    return originalReadText(path);
  };
  const result = await sourceRead(stageService(fixture), fixture, binding.trialTaskId, '甲员');
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.speechStatus, 'recorded');
  assert.deepEqual(result.said.map(item => item.text), ['今日是蓝签', '哪一张？']);
  assert.equal(result.said.some(item => item.text === 'SECOND-SNAPSHOT'), false);
  assert.equal(sourceReads, 1, '一次提取只能读一份源 work');
  assert.equal(bindingReads, 1, '一次提取读取一份绑定');
});

test('0.2.41 绑定错位、源暂停、后审阻断、前章改变、源标识错位均不交内容', async t => {
  const mutations = [
    ['源暂停', async ({ previews }) => {
      const work = JSON.parse(await readFile(previews[0].workPath, 'utf8'));
      work.continuation.status = 'suspended';
      await writeFile(previews[0].workPath, json(work), 'utf8');
    }],
    ['后审阻断', async ({ previews }) => {
      const work = JSON.parse(await readFile(previews[0].workPath, 'utf8'));
      work.reviews.push({
        reviewId: 'review-later-blocked-041',
        draftId: previews[0].draftId,
        draftTextSha256: previews[0].work.previews.find(item => item.previewId === previews[0].previewIds[0]).draftTextSha256,
        verdict: 'blocked',
        summary: '后审阻断。',
        findings: [],
        reviewedAt: '2026-12-16T00:00:00.000Z',
      });
      await writeFile(previews[0].workPath, json(work), 'utf8');
    }],
    ['前章改变', async ({ fixture }) => {
      await writeFile(join(fixture.root, '正文', '第001章.md'), '前章内容已改变。\n', 'utf8');
    }],
    ['源内部任务号错位', async ({ previews }) => {
      const work = JSON.parse(await readFile(previews[0].workPath, 'utf8'));
      work.continuation.continuationId = 'cont-other-041';
      await writeFile(previews[0].workPath, json(work), 'utf8');
    }],
  ];
  for (const [label, mutate] of mutations) {
    const { fixture, previews, binding } = await bindProject(t, {
      texts: ['MUTATE-SOURCE'],
      afterPreview: async ({ previews }) => { await installSpeech(previews[0].workPath, A_ENTRIES()); },
    });
    await mutate({ fixture, previews });
    const before = await snapshot(fixture.root);
    const result = await sourceRead(stageService(fixture), fixture, binding.trialTaskId, '甲员');
    assertNoMaterial(result, '今日是蓝签');
    assert.deepEqual(await snapshot(fixture.root), before, `${label} 不得写文件`);
  }

  const boundWrong = await bindProject(t, {
    texts: ['BIND-WRONG-SOURCE'],
    afterPreview: async ({ previews }) => { await installSpeech(previews[0].workPath, A_ENTRIES()); },
  });
  const other = await createPreview(boundWrong.c.call, 'OTHER-SOURCE');
  const bindingFile = join(boundWrong.fixture.root, ...boundWrong.binding.bindingFile.split('/'));
  const bindingRaw = JSON.parse(await readFile(bindingFile, 'utf8'));
  bindingRaw.source.sourceContinuationId = other.continuationId;
  await writeFile(bindingFile, json(bindingRaw), 'utf8');
  const wrongResult = await sourceRead(stageService(boundWrong.fixture), boundWrong.fixture, boundWrong.binding.trialTaskId, '甲员');
  assertNoMaterial(wrongResult, '今日是蓝签');
  assert.equal(wrongResult.code, 'stage_trial_bind_invalid');
});

test('0.2.41 说听单侧改坏不交材料；两侧同改只报当前自洽、仍报告选版时未固定', async t => {
  const { fixture, previews, binding } = await bindProject(t, {
    texts: ['SPEECH-DRIFT'],
    afterPreview: async ({ previews }) => { await installSpeech(previews[0].workPath, A_ENTRIES()); },
  });
  const bindingPath = join(fixture.root, ...binding.bindingFile.split('/'));
  const bindingBytes = await readFile(bindingPath, 'utf8');
  const original = JSON.parse(await readFile(previews[0].workPath, 'utf8'));
  const service = stageService(fixture);
  const originalPreview = original.previews.find(item => item.previewId === previews[0].previewIds[0]);
  originalPreview.stageSpeech.entries[0].utterances[0].text = 'ONE-SIDE-ALTERED';
  originalPreview.stageSpeech.entries[0].utterances[0].heard[0].fragment = 'ONE-SIDE-ALTERED';
  await writeFile(previews[0].workPath, json(original), 'utf8');

  const oneSide = await sourceRead(service, fixture, binding.trialTaskId, '乙员');
  assert.equal(oneSide.ok, true, JSON.stringify(oneSide));
  assert.equal(oneSide.speechStatus, 'missing');
  assert.equal(oneSide.speechReason, 'invalid_metadata');
  assert.deepEqual(oneSide.said, []);
  assert.deepEqual(oneSide.heard, []);
  assert.equal(await readFile(bindingPath, 'utf8'), bindingBytes);

  const live = JSON.parse(await readFile(previews[0].workPath, 'utf8'));
  const altered = [{
    relation: 'keep',
    utterances: [{
      speaker: '甲员', text: '两侧共同改动',
      heard: [{ holder: '乙员', fragment: '两侧共同改动', channel: 'heard', recognizedFrom: '甲员' }],
      heardState: 'complete',
    }],
  }];
  live.drafts.find(item => item.draftId === previews[0].draftId).stageSpeechPending = { version: 1, entries: altered };
  live.previews.find(item => item.previewId === previews[0].previewIds[0]).stageSpeech = {
    version: 1,
    versionId: live.previews.find(item => item.previewId === previews[0].previewIds[0]).trialSource.versionId,
    entries: altered,
  };
  await writeFile(previews[0].workPath, json(live), 'utf8');
  const both = await sourceRead(service, fixture, binding.trialTaskId, '乙员');
  assert.equal(both.ok, true, JSON.stringify(both));
  assert.equal(both.speechStatus, 'recorded');
  assert.deepEqual(both.heard, [{ channel: 'heard', fragment: '两侧共同改动', recognizedFrom: '甲员' }]);
  assert.equal(both.speechPinnedAtBind, false, '040b 绑定没有固定说听，两侧同改也不能报已固定');
  assert.equal(await readFile(bindingPath, 'utf8'), bindingBytes);
  const bindingRecord = JSON.parse(bindingBytes);
  assert.equal(JSON.stringify(bindingRecord).includes('stageSpeech'), false);
});

test('0.2.41 入口只凭绑定号和角色名；额外字段、空名、通配、普通模式与演员入口均不交材料', async t => {
  const { fixture, host, c, previews, binding } = await bindProject(t, {
    texts: [A_TEXT],
    afterPreview: async ({ previews }) => { await installSpeech(previews[0].workPath, A_ENTRIES()); },
  });
  const service = stageService(fixture);
  const ctx = { sessionId: 'actor-speech-read', workspace: fixture.backend.workspace };
  const read = (input) => service.readStageTrialActorSpeech(ctx, input);
  assertNoMaterial(await read(null), '今日是蓝签');
  assertNoMaterial(await read({ trialTaskId: binding.trialTaskId, actor: '', }), '今日是蓝签');
  assertNoMaterial(await read({ trialTaskId: binding.trialTaskId, actor: '   ', }), '今日是蓝签');
  assertNoMaterial(await read({ trialTaskId: binding.trialTaskId, actor: '甲员', versionId: 'version:any' }), '今日是蓝签');
  assertNoMaterial(await read({ trialTaskId: binding.trialTaskId, actor: '甲员', sourceContinuationId: previews[0].continuationId }), '今日是蓝签');
  assertNoMaterial(await read({ trialTaskId: binding.trialTaskId, actor: '甲员', listeners: [] }), '今日是蓝签');
  const wildcard = await read({ trialTaskId: binding.trialTaskId, actor: '*' });
  assert.equal(wildcard.ok, true, JSON.stringify(wildcard));
  assert.deepEqual(wildcard.said, []);
  assert.deepEqual(wildcard.heard, []);
  const spaced = await read({ trialTaskId: binding.trialTaskId, actor: '甲员 ' });
  assert.equal(spaced.ok, true, JSON.stringify(spaced));
  assert.deepEqual(spaced.said, []);

  const normal = stageService(fixture, {});
  const normalResult = await normal.readStageTrialActorSpeech(ctx, { trialTaskId: binding.trialTaskId, actor: '甲员' });
  assertNoMaterial(normalResult, '今日是蓝签');
  assert.equal(normalResult.code, 'stage_trial_actor_speech_unavailable');

  assert.equal(host.registered.has('writing_read_trial_actor_speech'), false, '041 不新增模型工具');
  const runtime = createFakeActorRuntime({ responses: { 甲员: { outcome: 'silent', text: '' } } });
  const handle = createActorTool({
    ctx: host.ctx, actorPreset: 'writing-character-actor', ensurePreset: async () => ({ ok: true }),
    maxConcurrent: 2, timeoutMs: 2000, maxBeats: 2, stageTrialOnly: true, createRuntime: () => runtime,
  });
  t.after(() => handle.dispose());
  const exec = { ...c.exec, callId: 'actor-open-with-041' };
  const actorResult = await handle.tool.execute({
    action: 'open', continuationId: binding.trialTaskId,
    scene: { location: '站点', participants: [{ holder: '甲员', feedback: 'now' }] },
  }, exec);
  assert.equal(actorResult.ok, false, JSON.stringify(actorResult));
  assert.equal(actorResult.code, 'stage_trial_bind_actor_unavailable');
  assert.equal(runtime.calls.length, 0, '不得在查知识、旧交接或派演员前被绕过');
});

test('0.2.41b R1 绑定/来源/索引失败统一投影，完整错误不携带正文、他人片段或底层诊断', async t => {
  const secretBody = 'SECRET-BODY-041B';
  const secretEntries = [{
    relation: 'keep',
    utterances: [{
      speaker: 'P01', text: 'SECRET-SPEECH-041B',
      heard: [{ holder: 'P02', fragment: 'SECRET-SPEECH-041B', channel: 'heard' }],
      heardState: 'complete',
    }],
  }];
  const ioCases = [
    { field: 'bind', code: 'stage_trial_bind_io' },
    { field: 'source', code: 'stage_trial_bind_stale' },
    { field: 'index', code: 'stage_trial_bind_stale' },
  ];
  for (const item of ioCases) {
    const { fixture, previews, binding } = await bindProject(t, {
      texts: [secretBody],
      afterPreview: async ({ previews }) => { await installSpeech(previews[0].workPath, secretEntries); },
    });
    const workspace = fixture.backend.workspace;
    const originalReadText = workspace.readText.bind(workspace);
    let touched = false;
    workspace.readText = async path => {
      const normalized = path.replaceAll('\\', '/');
      const target = item.field === 'bind'
        ? normalized.endsWith(`${binding.trialTaskId}.trial.json`)
        : item.field === 'source'
          ? normalized.endsWith(`${previews[0].continuationId}.json`)
          : normalized.endsWith('.writing/project.json');
      if (target) {
        touched = true;
        return {
          ok: false,
          code: 'io',
          message: 'HIDDEN-7 SECRET-SPEECH-041B X01-X02-X03',
          cause: 'HIDDEN-CAUSE',
          details: { text: secretBody },
        };
      }
      return originalReadText(path);
    };
    const before = await snapshot(fixture.root);
    let result;
    try {
      result = await sourceRead(stageService(fixture), fixture, binding.trialTaskId, 'P04');
    } finally {
      workspace.readText = originalReadText;
    }
    assert.equal(touched, true, item.field);
    assertNoMaterial(result, secretBody);
    assert.equal(result.code, item.code, item.field);
    assert.deepEqual(Object.keys(result).sort(), ['code', 'message', 'ok']);
    for (const marker of ['HIDDEN', 'SECRET-SPEECH', 'X01-X02', 'SyntaxError', 'Unexpected token', 'Cannot read properties']) {
      assert.equal(JSON.stringify(result).includes(marker), false, `${item.field}: ${marker}`);
    }
    assert.equal(result.speechStatus, undefined, '失败不能返回有效但无个人项');
    assert.deepEqual(await snapshot(fixture.root), before, '失败读取不得写文件');
  }

  const corrupt = await bindProject(t, {
    texts: [secretBody],
    afterPreview: async ({ previews }) => { await installSpeech(previews[0].workPath, secretEntries); },
  });
  await writeFile(corrupt.previews[0].workPath, `{"text": ${secretBody}`, 'utf8');
  const beforeCorruptRead = await snapshot(corrupt.fixture.root);
  const corruptResult = await sourceRead(stageService(corrupt.fixture), corrupt.fixture, corrupt.binding.trialTaskId, 'P04');
  assertNoMaterial(corruptResult, secretBody);
  assert.equal(corruptResult.code, 'stage_trial_bind_stale');
  assert.deepEqual(Object.keys(corruptResult).sort(), ['code', 'message', 'ok']);
  assert.equal(JSON.stringify(corruptResult).includes('SyntaxError'), false);
  assert.equal(JSON.stringify(corruptResult).includes(secretBody), false);
  assert.deepEqual(await snapshot(corrupt.fixture.root), beforeCorruptRead);
});

test('0.2.41b R2 单条发言同一听者重复拒绝；不同听者与独立发言保持', async t => {
  const baseHeard = [
    { holder: 'P02', fragment: 'X02', channel: 'heard' },
    { holder: 'P03', fragment: 'X02', channel: 'half_heard' },
    { holder: 'P04', fragment: 'X01-X02-X03', channel: 'heard', recognizedFrom: 'P01' },
  ];
  const duplicateCases = [
    { label: '增加全文', extra: { holder: 'P02', fragment: 'X01-X02-X03', channel: 'heard' } },
    { label: '同一听者两个频道', extra: { holder: 'P02', fragment: 'X02', channel: 'half_heard' } },
    { label: '完全一样的重复行', extra: { holder: 'P02', fragment: 'X02', channel: 'heard' } },
  ];
  for (const item of duplicateCases) {
    const entries = [{
      relation: 'keep',
      utterances: [{
        speaker: 'P01', text: 'X01-X02-X03',
        heard: [...baseHeard, item.extra],
        heardState: 'complete',
      }],
    }];
    const { fixture, binding } = await bindProject(t, {
      texts: ['X01-X02-X03'],
      afterPreview: async ({ previews }) => { await installSpeech(previews[0].workPath, entries); },
    });
    const service = stageService(fixture);
    const bad = await sourceRead(service, fixture, binding.trialTaskId, 'P02');
    assertNoMaterial(bad, 'X01-X02-X03');
    assert.equal(bad.code, 'stage_trial_actor_speech_conflict', item.label);
    assert.deepEqual(Object.keys(bad).sort(), ['code', 'message', 'ok']);
    assert.equal(JSON.stringify(bad).includes('X01-X02'), false, item.label);
    const p03 = await sourceRead(service, fixture, binding.trialTaskId, 'P03');
    assert.equal(p03.ok, true, item.label);
    assert.deepEqual(p03.heard, [{ channel: 'half_heard', fragment: 'X02' }], item.label);
    const p04 = await sourceRead(service, fixture, binding.trialTaskId, 'P04');
    assert.equal(p04.ok, true, item.label);
    assert.deepEqual(p04.heard, [{ channel: 'heard', fragment: 'X01-X02-X03', recognizedFrom: 'P01' }], item.label);
  }

  const independentEntries = [
    {
      relation: 'keep',
      utterances: [{ speaker: 'P01', text: 'X01-X02-X03', heard: baseHeard, heardState: 'complete' }],
    },
    {
      relation: 'keep',
      utterances: [{ speaker: 'P01', text: 'X01-X02-X03', heard: baseHeard, heardState: 'complete' }],
    },
  ];
  const independent = await bindProject(t, {
    texts: ['X01-X02-X03'],
    afterPreview: async ({ previews }) => { await installSpeech(previews[0].workPath, independentEntries); },
  });
  const service = stageService(independent.fixture);
  const p02 = await sourceRead(service, independent.fixture, independent.binding.trialTaskId, 'P02');
  assert.equal(p02.ok, true, JSON.stringify(p02));
  assert.deepEqual(p02.heard, [
    { channel: 'heard', fragment: 'X02' },
    { channel: 'heard', fragment: 'X02' },
  ]);
  const p03 = await sourceRead(service, independent.fixture, independent.binding.trialTaskId, 'P03');
  assert.deepEqual(p03.heard, [
    { channel: 'half_heard', fragment: 'X02' },
    { channel: 'half_heard', fragment: 'X02' },
  ]);
  const p04 = await sourceRead(service, independent.fixture, independent.binding.trialTaskId, 'P04');
  assert.deepEqual(p04.heard, [
    { channel: 'heard', fragment: 'X01-X02-X03', recognizedFrom: 'P01' },
    { channel: 'heard', fragment: 'X01-X02-X03', recognizedFrom: 'P01' },
  ]);
});
