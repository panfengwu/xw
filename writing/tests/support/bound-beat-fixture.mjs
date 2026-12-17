/**
 * 0.2.42 绑定版首拍（独立黑盒回归）测试夹具。
 *
 * 只使用合成编号、临时工作区、真实写作工具接口与确定性运行时替身；
 * 不读取真实作品/会话/凭据，不调用真实模型、演员或外部服务。
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { createActorTool } from '../../dist/adapters/desktop/actor-tools.js';
import { apply } from '../../dist/adapters/desktop/plugin.js';
import { TRIAL_PREVIEW_CANCEL_LABEL } from '../../dist/domain/continuation.js';
import { createFakeActorRuntime, packetOf } from './fake-actor-runtime.mjs';
import { createFakeDshHost } from './fake-dsh-host.mjs';
import { createFixture } from './fixtures.mjs';

export { createFakeActorRuntime, packetOf };

export const P01 = 'P01';
export const P02 = 'P02';
export const P03 = 'P03';
export const P04 = 'P04';
export const CHAPTER_ONE = '第001章-起点.md';
/** 甲版正文里刻意保留从未说出口的 X02；演员请求不应出现它。 */
export const RAW_BODY_A = '甲版试读正文：甲版已出口的旧话在前，未说出的 X02 只留在正文里，不应进入演员请求。\n';
/** 乙版正文与甲版不同；用来验证同源两版不串料。 */
export const RAW_BODY_B = '乙版独有开头：乙版正文同样提到 X02，但乙版旧话记录与甲版不同，不能串用。\n';

/** 验收 JSON 的 A 版说听事件：P01 说 X01、P02 说 Y01、P01 末拍 Z01（speech_only）。 */
export function entriesA() {
  return [
    {
      relation: 'keep',
      utterances: [
        {
          speaker: P01, text: 'X01',
          heard: [{ holder: P02, fragment: 'X01', channel: 'heard', recognizedFrom: P01 }],
          heardState: 'complete',
        },
        {
          speaker: P02, text: 'Y01',
          heard: [{ holder: P01, fragment: 'Y01', channel: 'heard', recognizedFrom: P02 }],
          heardState: 'complete',
        },
      ],
    },
    {
      relation: 'speech_only',
      utterances: [{ speaker: P01, text: 'Z01', heard: [], heardState: 'not_retained' }],
    },
  ];
}

/** 验收 JSON 的 B 版说听事件：P01 同上；P02 同拍项 not_kept；P01 末拍 undecided。 */
export function entriesB() {
  return [
    {
      relation: 'keep', groupRef: 'g-b1', beat: 1, defaultRelation: 'keep',
      utterances: [{
        utteranceRef: 'u-p01', speaker: P01, text: 'X01',
        heard: [{ holder: P02, fragment: 'X01', channel: 'heard', recognizedFrom: P01 }],
        heardState: 'complete',
      }],
      items: [{ utteranceRef: 'u-p02', speaker: P02, relation: 'not_kept' }],
    },
    { relation: 'undecided', utterances: [] },
  ];
}

/** 验收 JSON 的 A 版 expectedPriorScene（P03 无项 → null 表示整字段省略）。 */
export const EXPECTED_A = {
  [P01]: {
    said: [{ text: 'X01', times: 1 }, { text: 'Z01', times: 1 }],
    heard: [{ channel: 'heard', fragment: 'Y01', recognizedFrom: P02, times: 1 }],
  },
  [P02]: {
    said: [{ text: 'Y01', times: 1 }],
    heard: [{ channel: 'heard', fragment: 'X01', recognizedFrom: P01, times: 1 }],
  },
  [P03]: null,
};

/** 验收 JSON 的 B 版 expectedPriorScene。 */
export const EXPECTED_B = {
  [P01]: {
    said: [{ text: 'X01', times: 1 }],
    heard: [],
  },
  [P02]: {
    said: [],
    heard: [{ channel: 'heard', fragment: 'X01', recognizedFrom: P01, times: 1 }],
  },
  [P03]: null,
};

export const digest = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
export const json = value => `${JSON.stringify(value, null, 2)}\n`;

/** 建一个隔离的合成作品（临时目录 + 已登记项目 + 第一章原文）。 */
export async function createProject(t, { title = '绑定首拍', chapterText = '第001章原文。\n' } = {}) {
  const fixture = await createFixture({
    title,
    branches: [{ id: 'main', title: '主线', dir: '正文', chapters: { [CHAPTER_ONE]: chapterText } }],
  });
  t.after(() => fixture.cleanup());
  return fixture;
}

/** 一个尚未登记作品的空目录（首章临时身份/换工作区测试用）。 */
export async function createEmptyRoot(t, prefix = 'bound-beat-empty-') {
  const root = await mkdtemp(join(tmpdir(), prefix));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

/**
 * 通过真实 apply 注册写作工具，再挂一个可注入确定性运行时的 writing_actor_stage。
 * mode='stage' 对应 stageTrialOnly；mode='normal' 对应普通模式（仅 characterStage）。
 */
export function createActorHost(t, root, {
  mode = 'stage', responses = {}, runtime, materials,
  maxConcurrent = 3, timeoutMs = 2000, maxBeats = 2,
} = {}) {
  const stage = mode === 'stage';
  const host = createFakeDshHost({ root });
  t.after(() => host.dispose());
  // stage 试读的 writing_preview 需要宿主的只读展示通道（既有 stage-trial-bind 测试同做法）。
  host.services.set('sessionProjections', { register() { return () => undefined; } });
  if (stage) apply(host.ctx, { stageTrialOnly: true, omitTools: ['writing_actor_stage'] });
  else apply(host.ctx, { characterStage: true, omitTools: ['writing_actor_stage'] });
  const runtimePort = runtime ?? createFakeActorRuntime({ responses });
  const actor = createActorTool({
    ctx: host.ctx,
    actorPreset: 'writing-character-actor',
    ensurePreset: async () => ({ ok: true }),
    maxConcurrent,
    timeoutMs,
    maxBeats,
    stageTrialOnly: stage,
    ...(materials === undefined ? {} : { materials }),
    createRuntime: () => runtimePort,
  });
  t.after(() => actor.dispose());
  host.ctx.tools.register(actor.tool);
  return { host, actor, runtime: runtimePort };
}

/** 构造一次工具调用上下文（会话 ID + 工作目录 + callId）。 */
export function makeExec(host, root, { sessionId = 'bound-beat-session', callId = 'bound-beat-call' } = {}) {
  return {
    ...host.exec({ id: sessionId, session: { id: sessionId, header: { cwd: root } } }),
    callId,
  };
}

/** 工具调用/渲染小助手；call(name,args,{callId}) 可换调用号，{exec} 可换会话。 */
export function callerFor(host, root, { sessionId = 'bound-beat-session', callId = 'bound-beat-call' } = {}) {
  const exec = makeExec(host, root, { sessionId, callId });
  const call = (name, args = {}, options = {}) => {
    const definition = host.registered.get(name);
    assert.ok(definition, `缺少工具 ${name}`);
    const useExec = options.exec ?? makeExec(host, root, {
      sessionId: options.sessionId ?? sessionId,
      callId: options.callId ?? callId,
    });
    return definition.execute(args, useExec);
  };
  call.root = root;
  const render = (name, value) => {
    const definition = host.registered.get(name);
    assert.ok(definition, `缺少工具 ${name}`);
    return definition.output.render({}, value).map(block => block.text ?? '').join('\n');
  };
  return { exec, call, render, execFor: extra => makeExec(host, root, { sessionId, callId, ...extra }) };
}

/** 在同一续写任务里再冻结一个版本（草稿 → 同版通过 → 1..n 张试读卡）。 */
export async function createVersion(call, { continuationId, text, previews = 1 }) {
  const draft = await call('writing_draft', { continuationId, text });
  assert.equal(draft.ok, true, JSON.stringify(draft));
  const review = await call('writing_review', {
    continuationId, draftId: draft.draftId, verdict: 'pass', summary: '同版通过。', findings: [],
  });
  assert.equal(review.ok, true, JSON.stringify(review));
  const previewIds = [];
  for (let index = 0; index < previews; index += 1) {
    const preview = await call('writing_preview', { continuationId, draftId: draft.draftId });
    assert.equal(preview.ok, true, JSON.stringify(preview));
    previewIds.push(preview.previewId);
  }
  return {
    continuationId,
    draftId: draft.draftId,
    reviewId: review.reviewId,
    previewIds,
    workPath: join(call.root, '.writing', 'work', `${continuationId}.json`),
  };
}

/** 新开续写任务并冻结一个版本。 */
export async function createPreview(call, text, { continuationId, previews = 1 } = {}) {
  const begun = continuationId === undefined ? await call('writing_begin', {}) : { ok: true, continuationId };
  assert.equal(begun.ok, true, JSON.stringify(begun));
  return createVersion(call, { continuationId: begun.continuationId, text, previews });
}

export async function readWork(workPath) {
  return JSON.parse(await readFile(workPath, 'utf8'));
}

/**
 * 按 041 合法造源方式，把一份说听同时写入冻结稿待核区与记录卡；
 * 记录卡必须是带 trialSource 的试读卡。
 */
export async function installSpeech(workPath, entries, { recordPreviewId } = {}) {
  const work = await readWork(workPath);
  const candidates = work.previews.filter(item => item.trialSource !== undefined);
  assert.ok(candidates.length > 0, '需要带 trialSource 的试读卡');
  const record = recordPreviewId === undefined
    ? candidates[0]
    : work.previews.find(item => item.previewId === recordPreviewId);
  assert.ok(record?.trialSource, '记录卡应存在且带 trialSource');
  const draft = work.drafts.find(item => item.draftId === record.draftId);
  assert.ok(draft, '记录稿应存在');
  draft.stageSpeechPending = { version: 1, entries: structuredClone(entries) };
  record.stageSpeech = { version: 1, versionId: record.trialSource.versionId, entries: structuredClone(entries) };
  await writeFile(workPath, json(work), 'utf8');
  return work;
}

/** 只改一侧说听（记录卡），使待核区与版本记录不一致或元数据损坏。 */
export async function mutateSpeechOneSide(workPath, { recordPreviewId, entries }) {
  const work = await readWork(workPath);
  const record = recordPreviewId === undefined
    ? work.previews.find(item => item.stageSpeech !== undefined)
    : work.previews.find(item => item.previewId === recordPreviewId);
  assert.ok(record?.stageSpeech, '说听记录卡应存在');
  record.stageSpeech = {
    version: 1,
    versionId: record.stageSpeech.versionId,
    entries: structuredClone(entries),
  };
  await writeFile(workPath, json(work), 'utf8');
  return work;
}

/** 把绑定文件换成另一张绑定里的来源/卡/原文（动作身份与任务号保持原样，自洽换件）。 */
export async function swapBindingSource(bindingPath, otherBindingPath) {
  const record = JSON.parse(await readFile(bindingPath, 'utf8'));
  const other = JSON.parse(await readFile(otherBindingPath, 'utf8'));
  const swapped = {
    ...record,
    source: other.source,
    card: other.card,
    text: other.text,
    textSha256: other.textSha256,
    charCount: other.charCount,
  };
  await writeFile(bindingPath, json(swapped), 'utf8');
  return swapped;
}

/** 绑定文件绝对路径（来自 writing_trial_bind 返回值 bindingFile）。 */
export function bindingPathOf(root, binding) {
  return join(root, ...binding.bindingFile.split('/'));
}

export const byText = substring => option =>
  option.label.includes(substring) || (option.description ?? '').includes(substring);
export const byCardTail = previewId => option => option.label.includes(`卡尾${String(previewId).slice(-6)}`);

/** 通过宿主作者问答选一张卡并调用真实 writing_trial_bind。 */
export async function bindTrial(call, host, { callId, select = () => true } = {}) {
  host.answerQueue.push(request => {
    const question = request.questions[0];
    assert.equal(question.id, 'trial-preview-bind');
    const options = question.options.filter(option => option.label !== TRIAL_PREVIEW_CANCEL_LABEL);
    const option = options.find(select);
    assert.ok(option, `没有匹配的绑定选项：${JSON.stringify(options)}`);
    return { selected: [option.label] };
  });
  return call('writing_trial_bind', {}, { callId });
}

/**
 * 单版本绑定夹具：一个作品、一张试读卡绑定、可选装一份说听。
 * 返回真实宿主、运行时替身、调用助手与绑定结果。
 */
export async function bindSingleProject(t, {
  text = RAW_BODY_A, entries, previews = 1, previewIndex = 0, callId = 'bind-call-1',
  responses = {}, runtime, materials, maxConcurrent = 3, timeoutMs = 2000, maxBeats = 2,
  projectOptions, selection,
} = {}) {
  const fixture = await createProject(t, projectOptions);
  const actorHost = createActorHost(t, fixture.root, {
    responses, runtime, materials, maxConcurrent, timeoutMs, maxBeats,
  });
  const c = callerFor(actorHost.host, fixture.root);
  const version = await createPreview(c.call, text, { previews });
  if (entries !== undefined) await installSpeech(version.workPath, entries, { recordPreviewId: version.previewIds[0] });
  const choose = selection ?? (previews > 1 ? byCardTail(version.previewIds[previewIndex]) : () => true);
  const binding = await bindTrial(c.call, actorHost.host, { callId, select: choose });
  assert.equal(binding.ok, true, `绑定失败：${JSON.stringify(binding)}`);
  return {
    fixture,
    host: actorHost.host,
    actor: actorHost.actor,
    runtime: actorHost.runtime,
    c,
    call: c.call,
    render: c.render,
    version,
    workPath: version.workPath,
    binding,
  };
}

/**
 * 同源两版 + 同版第二卡夹具：
 * 同一源 work 里先冻结 A 版（两张试读卡）再冻结 B 版（一张卡）；
 * 说听记录在 A 首卡与 B 卡上；绑定 A→同版第二卡、绑定 B→B 卡。
 */
export async function setupAB(t, { responses = {}, runtime, materials, maxConcurrent = 3, timeoutMs = 2000, maxBeats = 2 } = {}) {
  const fixture = await createProject(t);
  const actorHost = createActorHost(t, fixture.root, {
    responses, runtime, materials, maxConcurrent, timeoutMs, maxBeats,
  });
  const c = callerFor(actorHost.host, fixture.root);
  const begun = await c.call('writing_begin', {});
  assert.equal(begun.ok, true, JSON.stringify(begun));
  const continuationId = begun.continuationId;
  const versionA = await createVersion(c.call, { continuationId, text: RAW_BODY_A, previews: 2 });
  const versionB = await createVersion(c.call, { continuationId, text: RAW_BODY_B, previews: 1 });
  assert.equal(versionA.previewIds.length, 2);
  assert.equal(versionB.previewIds.length, 1);
  await installSpeech(versionA.workPath, entriesA(), { recordPreviewId: versionA.previewIds[0] });
  await installSpeech(versionB.workPath, entriesB(), { recordPreviewId: versionB.previewIds[0] });
  const bindingA = await bindTrial(c.call, actorHost.host, {
    callId: 'bind-call-a', select: byCardTail(versionA.previewIds[1]),
  });
  assert.equal(bindingA.ok, true, `A 绑定失败：${JSON.stringify(bindingA)}`);
  const bindingB = await bindTrial(c.call, actorHost.host, {
    callId: 'bind-call-b', select: byText('乙版独有开头'),
  });
  assert.equal(bindingB.ok, true, `B 绑定失败：${JSON.stringify(bindingB)}`);
  return {
    fixture,
    host: actorHost.host,
    actor: actorHost.actor,
    runtime: actorHost.runtime,
    c,
    call: c.call,
    render: c.render,
    continuationId,
    versionA,
    versionB,
    bindingA,
    bindingB,
  };
}

/** 整个临时工作区相对路径 → sha256 快照（用于“前后文件哈希不变”）。 */
export async function snapshot(root) {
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

export function changedKeys(before, after) {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].filter(key => before[key] !== after[key]).sort();
}

/**
 * 统计真实工具调用期间宿主 fs 读取次数。
 * classify(绝对路径) 返回桶名；返回 snapshot() 取当前计数，restore() 恢复。
 */
export function countFsReads(host, classify) {
  const fsService = host.services.get('fs');
  assert.ok(fsService && typeof fsService.readText === 'function', '缺少宿主 fs 服务');
  const original = fsService.readText.bind(fsService);
  const counts = {};
  let active = true;
  fsService.readText = async (target, signal) => {
    const key = String(target?.targetKey ?? target?.displayPath ?? '').replaceAll('\\', '/');
    if (active) {
      const bucket = classify(key);
      if (bucket !== undefined) counts[bucket] = (counts[bucket] ?? 0) + 1;
    }
    return original(target, signal);
  };
  return {
    counts,
    snapshot: () => ({ ...counts }),
    restore: () => { active = false; fsService.readText = original; },
  };
}

/** 只注入 knowledge/relationships/atCut（及故意夹带的旧 priorHeard/priorSaid，绑定场应忽略旧字段）。 */
export function injectionMaterials(byActor = {}) {
  const loads = [];
  return {
    loads,
    async load({ actor }) {
      loads.push(actor);
      const value = byActor[actor] ?? {};
      return {
        ok: true,
        knowledge: value.knowledge ?? [],
        relationships: value.relationships ?? [],
        ...(value.atCut === undefined ? {} : { atCut: value.atCut }),
        ...(value.priorHeard === undefined ? {} : { priorHeard: value.priorHeard }),
        ...(value.priorSaid === undefined ? {} : { priorSaid: value.priorSaid }),
      };
    },
  };
}

/** 包装确定性运行时替身：可发前钩子、启动钩子、回包后变换（用于漂移/未核/取消）。 */
export function wrapRuntime(base, { beforeRun, onStart, afterRun } = {}) {
  return {
    calls: base.calls,
    preflight: input => base.preflight(input),
    async run(request) {
      if (beforeRun !== undefined) await beforeRun(request);
      const outcomePromise = base.run(request);
      if (onStart !== undefined) onStart(request);
      const outcome = await outcomePromise;
      if (afterRun !== undefined) return await afterRun(outcome, request);
      return outcome;
    },
  };
}

export async function expectToolArgsError(run, label = '') {
  await assert.rejects(run, error => {
    assert.equal(error?.name, 'ToolArgsError', `${label}: 期望 ToolArgsError，实际 ${error?.name ?? String(error)}`);
    return true;
  });
}

export function assertNoMarkers(value, markers, label = '') {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  for (const marker of markers) {
    assert.equal(text.includes(marker), false, `${label}: 不得包含 ${marker}`);
  }
}

export function assertNoPause(render, label = '') {
  assert.equal(render.includes('任务状态：已暂停'), false, `${label}: 不得误报暂停`);
}

export function assertNoUndefined(render, label = '') {
  assert.equal(render.includes('undefined'), false, `${label}: 渲染不得显示 undefined`);
}

/** 原始返回值必须是纯 JSON（没有 undefined 键/函数/NaN 等隐藏值）。 */
export function assertJsonSafe(value, label = '') {
  assert.deepEqual(JSON.parse(JSON.stringify(value)), value, `${label}: 返回值含非 JSON 值（如 undefined）`);
  assert.equal(JSON.stringify(value).includes('"undefined"'), false, `${label}: 返回值含字符串 undefined`);
}
