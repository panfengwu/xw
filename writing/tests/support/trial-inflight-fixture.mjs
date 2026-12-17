/**
 * 0.2.43 试读在途原文 · 独立黑盒回归夹具。
 *
 * 只用合成编号、临时工作区、真实工具定义/执行/渲染、离线宿主和确定性演员替身；
 * 不读取真实作品/会话/配置/凭据，不调用真实写手、演员或外部服务。
 * 期望全部按任务书与 `.tmp-043/接口锁定.md` 的外部契约独立计算，不导入实现内部校验 helper。
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { apply } from '../../dist/adapters/desktop/plugin.js';
import { WritingService } from '../../dist/application/writing-service.js';
import { TRIAL_PREVIEW_CANCEL_LABEL } from '../../dist/domain/continuation.js';
import {
  P01, P02, P03, P04, entriesA, entriesB, bindTrial, byCardTail, byText,
  callerFor, changedKeys, countFsReads, createActorHost, createFakeActorRuntime,
  createProject, expectToolArgsError, installSpeech, mutateSpeechOneSide, packetOf,
  snapshot, wrapRuntime,
  assertJsonSafe, assertNoMarkers, assertNoPause, assertNoUndefined,
} from './bound-beat-fixture.mjs';
import { createFakeDshHost } from './fake-dsh-host.mjs';

export {
  P01, P02, P03, P04, entriesA, entriesB, bindTrial, byCardTail, byText,
  callerFor, changedKeys, countFsReads, createActorHost, createFakeActorRuntime,
  createProject, expectToolArgsError, installSpeech, mutateSpeechOneSide, packetOf,
  snapshot, wrapRuntime,
  assertJsonSafe, assertNoMarkers, assertNoPause, assertNoUndefined,
};

export const ROOM = 'ROOM';
export const SESSION_ID = 'inflight-session';
/** 标准合成正文：含唯一主句、唯一替换句、重复句与重叠串；不含渲染提示原文。 */
export const BODY_MAIN = '试读开头：甲把木牌放在窗台。\n重复句甲。\n乙没有回头，只把灯芯剪短。\n重复句甲。\n重叠甲甲甲。\n窗外的雨还在下。\n';
export const MARK_MAIN = '甲把木牌放在窗台';
export const MARK_ALT = '只把灯芯剪短';
export const MARK_REPEAT = '重复句甲';
export const MARK_OVERLAP = '甲甲';
export const MARK_MISSING = '不存在的在途句';
/** 正文里本来就含“主笔在途原文”字样，用来证明原文照旧展示、不被删改。 */
export const BODY_HINT = '前文一行。\n他在纸上写：主笔在途原文只是他抄的字。\n收尾一行。\n';
export const MARK_HINT = '主笔在途原文只是他抄的字';
/** 含 CRLF、单独 CR、代理对与 160 单元长串的边界正文。 */
export const EMOJI_QUOTE = '😀'.repeat(80);
export const LONG_QUOTE = '长'.repeat(160);
export const BODY_EDGE = `第一行。\r\n第二行。\r第三行。\n前😀字${EMOJI_QUOTE}后\r\n${LONG_QUOTE}尾巴\r\n结束。\r\n`;

export const MAIN_LEAK_MARKERS = [MARK_MAIN, MARK_ALT, '甲把木牌', '灯芯', '试读开头', '窗外的雨'];

/** 工作区相对文件绝对路径。 */
export function workPath(root, continuationId) {
  return join(root, '.writing', 'work', `${continuationId}.json`);
}

export function normalizeTrialText(text) {
  return text.replace(/\r\n?/gu, '\n');
}

/** 只按契约用 node:crypto 独立计算摘要。 */
export function sha256Digest(text) {
  return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}

/**
 * 契约校验值：sha256: + UTF-8 JSON.stringify(['trial-inflight-v1', versionId, mark===undefined?null:[mark.offset,mark.quote]])。
 * mark 允许传入不完整/错类型的测试对象，调用方自己决定 [offset, quote] 的取值。
 */
export function inflightChecksum(versionId, mark) {
  const payload = JSON.stringify([
    'trial-inflight-v1',
    versionId,
    mark === undefined ? null : [mark.offset, mark.quote],
  ]);
  return sha256Digest(payload);
}

/** 按规范化正文计算唯一引文位置；不 trim、不改标点。 */
export function markFrom(body, quote) {
  const normalizedQuote = normalizeTrialText(quote);
  const offset = normalizeTrialText(body).indexOf(normalizedQuote);
  return { quote: normalizedQuote, offset };
}

export function json(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

export async function readTextAt(path) {
  return readFile(path, 'utf8');
}

export async function writeTextAt(path, text) {
  await writeFile(path, text, 'utf8');
}

export async function readWorkFile(root, continuationId) {
  return JSON.parse(await readFile(workPath(root, continuationId), 'utf8'));
}

export async function writeWorkFile(root, continuationId, work) {
  await writeFile(workPath(root, continuationId), json(work), 'utf8');
}

export async function mutateWorkFile(root, continuationId, mutate) {
  const work = await readWorkFile(root, continuationId);
  const result = await mutate(work);
  await writeWorkFile(root, continuationId, work);
  return result ?? work;
}

export function reviewOf(work, reviewId) {
  const review = work.reviews.find(item => item.reviewId === reviewId);
  assert.ok(review, `工作记录缺少审核 ${reviewId}`);
  return review;
}

export function previewOf(work, previewId) {
  const preview = work.previews.find(item => item.previewId === previewId);
  assert.ok(preview, `工作记录缺少试读卡 ${previewId}`);
  return preview;
}

export function draftOf(work, draftId) {
  const draft = work.drafts.find(item => item.draftId === draftId);
  assert.ok(draft, `工作记录缺少冻结稿 ${draftId}`);
  return draft;
}

export async function bindingFiles(root) {
  try {
    return (await readdir(join(root, '.writing', 'work'))).filter(name => name.endsWith('.trial.json')).sort();
  } catch {
    return [];
  }
}

export function bindingPath(root, binding) {
  return join(root, ...binding.bindingFile.split('/'));
}

export async function readBindingFile(root, binding) {
  return JSON.parse(await readFile(bindingPath(root, binding), 'utf8'));
}

/** 挂一个可注入确定性运行时、注册真实工具定义并带调用助手的测试场。 */
function makeCaller(c, root) {
  const call = (name, args = {}, options = {}) => c.call(name, args, options);
  call.root = root;
  const render = (name, value) => c.render(name, value);
  return { call, render };
}

/**
 * stage 试读环境：真实 apply({stageTrialOnly:true}) + 可注入运行时的 writing_actor_stage。
 * @param options.responses 演员回包；options.runtime 直接指定替身；options.maxConcurrent 等
 */
export async function setupStage(t, {
  project, responses = {}, runtime, materials, maxConcurrent = 3, timeoutMs = 2000, maxBeats = 2,
  sessionId = SESSION_ID,
} = {}) {
  const fixture = await createProject(t, project ?? {});
  const actorHost = createActorHost(t, fixture.root, {
    mode: 'stage', responses, runtime, materials, maxConcurrent, timeoutMs, maxBeats,
  });
  const c = callerFor(actorHost.host, fixture.root, { sessionId });
  const { call, render } = makeCaller(c, fixture.root);
  return {
    fixture,
    root: fixture.root,
    host: actorHost.host,
    actor: actorHost.actor,
    runtime: actorHost.runtime,
    c,
    call,
    render,
  };
}

/** 普通模式（非 stage）宿主与真实工具。 */
export async function setupNormalHost(t, { project, sessionId = 'inflight-normal-session' } = {}) {
  const fixture = await createProject(t, project ?? {});
  const host = createFakeDshHost({ root: fixture.root });
  t.after(() => host.dispose());
  apply(host.ctx, {});
  const c = callerFor(host, fixture.root, { sessionId });
  const { call, render } = makeCaller(c, fixture.root);
  return { fixture, root: fixture.root, host, c, call, render };
}

/** 正式卡片模式宿主与真实工具（非 stage；带正式采用卡与探针投影）。 */
export async function setupFormalHost(t, { project, sessionId = 'inflight-formal-session' } = {}) {
  const fixture = await createProject(t, project ?? {});
  const host = createFakeDshHost({ root: fixture.root });
  t.after(() => host.dispose());
  host.services.set('sessionProjections', { register() { return () => undefined; } });
  apply(host.ctx, { formalCard: true });
  const c = callerFor(host, fixture.root, { sessionId });
  const { call, render } = makeCaller(c, fixture.root);
  return { fixture, root: fixture.root, host, c, call, render };
}

export async function begin(call) {
  const begun = await call('writing_begin', {});
  assert.equal(begun.ok, true, `writing_begin 失败：${JSON.stringify(begun)}`);
  return begun.continuationId;
}

export async function freezeDraft(call, { continuationId, text }) {
  const draft = await call('writing_draft', { continuationId, text });
  assert.equal(draft.ok, true, `冻结失败：${JSON.stringify(draft)}`);
  return draft;
}

function withInflightKey(trialInflight, withTrialInflight) {
  const include = withTrialInflight ?? (trialInflight !== undefined);
  return include ? { trialInflight } : {};
}

/** 调用真实 writing_review；缺省/undefined/精确空串按调用方 withTrialInflight 控制是否带键。 */
export async function reviewDraft(call, {
  continuationId, draftId, verdict = 'pass', summary = '同版审核说明。', findings = [],
  trialInflight, withTrialInflight,
} = {}) {
  return call('writing_review', {
    continuationId, draftId, verdict, summary, findings,
    ...withInflightKey(trialInflight, withTrialInflight),
  });
}

export async function previewDraft(call, { continuationId, draftId }) {
  return call('writing_preview', { continuationId, draftId });
}

/** 冻结一版 → 审核通过 → 1..n 张试读卡（同稿两审需要复用同一 draft，另行组合）。 */
export async function createVersion(call, {
  continuationId, text, trialInflight, withTrialInflight, verdict = 'pass',
  findings = [], summary = '同版审核说明。', previews = 1,
} = {}) {
  const draft = await freezeDraft(call, { continuationId, text });
  const review = await reviewDraft(call, {
    continuationId, draftId: draft.draftId, verdict, findings, summary, trialInflight, withTrialInflight,
  });
  assert.equal(review.ok, true, `审核失败：${JSON.stringify(review)}`);
  const previewIds = [];
  for (let index = 0; index < previews; index += 1) {
    const preview = await previewDraft(call, { continuationId, draftId: draft.draftId });
    assert.equal(preview.ok, true, `试读失败：${JSON.stringify(preview)}`);
    previewIds.push(preview.previewId);
  }
  return {
    continuationId,
    draftId: draft.draftId,
    reviewId: review.reviewId,
    review,
    previewIds,
    workPath: workPath(call.root, continuationId),
  };
}

/** 绑定选中卡（真实 writing_trial_bind + 宿主作者问答）。 */
export async function bindSelected(call, host, { select = () => true, callId } = {}) {
  const binding = await bindTrial(call, host, { callId, select });
  assert.equal(binding.ok, true, `绑定失败：${JSON.stringify(binding)}`);
  return binding;
}

export function roomScene(holders = [P01, P02], extra = {}) {
  return {
    location: ROOM,
    participants: holders.map(holder => ({ holder, feedback: 'now' })),
    ...extra,
  };
}

export async function openBinding(call, binding, scene = roomScene(), extra = {}) {
  return call('writing_actor_stage', { action: 'open', trialTaskId: binding.trialTaskId, ...extra, scene });
}

export async function dispatchScene(call, sceneId, extra = {}) {
  return call('writing_actor_stage', { action: 'dispatch', sceneId, ...extra });
}

export async function withdrawScene(call, sceneId) {
  return call('writing_actor_stage', { action: 'withdraw', sceneId });
}

export async function evidenceOfScene(call, sceneId) {
  return call('writing_actor_stage', { action: 'evidence', sceneId });
}

/** 选源（真实 writing_trial_source）；mutate 在读者选定后、服务复核前执行，用来覆盖固定码。 */
export async function selectSource(call, host, { pick = () => true, mutate } = {}) {
  host.answerQueue.push(async request => {
    const question = request.questions[0];
    assert.equal(question.id, 'trial-preview-source', '选源问题 ID 应为 trial-preview-source');
    const options = question.options.filter(option => option.label !== TRIAL_PREVIEW_CANCEL_LABEL);
    const option = options.find(pick);
    assert.ok(option, `没有匹配的试读来源选项：${JSON.stringify(options)}`);
    if (mutate !== undefined) await mutate();
    return { selected: [option.label] };
  });
  return call('writing_trial_source', {});
}

/** 只读冷服务：直接对同一工作区目录构造 stage 服务，不共享宿主内存状态。 */
export function coldStageService(fixture, { sessionId = 'inflight-cold-service' } = {}) {
  const service = new WritingService({
    author: fixture.author,
    clock: fixture.backend.clock,
    ids: fixture.backend.ids,
    hasher: fixture.backend.hasher,
  }, { stageTrialOnly: true });
  return {
    service,
    ctx: { sessionId, workspace: fixture.backend.workspace },
  };
}

export async function coldReadBind(fixture, trialTaskId) {
  const { service, ctx } = coldStageService(fixture);
  return service.readStageTrialBind(ctx, { trialTaskId });
}

export async function coldActorSpeech(fixture, trialTaskId, actor) {
  const { service, ctx } = coldStageService(fixture);
  return service.readStageTrialActorSpeech(ctx, { trialTaskId, actor });
}

export async function coldSnapshot(fixture, trialTaskId, actors = [P01]) {
  const { service, ctx } = coldStageService(fixture);
  return service.readStageTrialSceneSnapshot(ctx, { trialTaskId, actors });
}

/**
 * 取工具渲染文本。
 * bound-beat 的 callerFor.render 已把内容块 join 成字符串；真实 Dsh 定义则返回内容块数组。
 * 两种形态都接受：数组按块取 text 再 join，字符串原样返回；其它形态视为夹具/渲染异常。
 */
export function renderOf(render, name, value) {
  const rendered = render(name, value);
  if (typeof rendered === 'string') return rendered;
  assert.ok(Array.isArray(rendered), `render(${name}) 应返回字符串或内容块数组，实际 ${typeof rendered}`);
  return rendered.map(block => (block && typeof block.text === 'string' ? block.text : '')).join('\n');
}

export function markLine(mark) {
  return `主笔在途原文（非世界确证，不投演员）：「${mark.quote}」`;
}

export const UNKNOWN_MARK_LINE = '主笔在途原文：未标注（未知）';

/** 成功 open 的主笔可见断言：有标注。 */
export function assertMarkedOpen(result, render, mark, { label = '' } = {}) {
  assert.equal(result.ok, true, `${label}: open 应成功：${JSON.stringify(result)}`);
  assert.equal(result.action, 'open');
  assert.deepEqual(result.trialInflight, mark, `${label}: open 顶层应只带 {quote, offset}`);
  assert.deepEqual(Object.keys(result.trialInflight).sort(), ['offset', 'quote'], `${label}: 标注只能有 quote/offset`);
  assert.equal(Object.hasOwn(result, 'trialInflightSha256'), false, `${label}: 主笔返回不得带校验值`);
  assert.equal(render.includes(markLine(mark)), true, `${label}: render 应逐字显示有标注行`);
  assert.equal(render.includes(UNKNOWN_MARK_LINE), false, `${label}: 有标注时不应显示未知行`);
  assert.equal(JSON.stringify(result.scene ?? {}).includes('trialInflight'), false, `${label}: 标注不得进入 scene`);
  assert.equal(JSON.stringify(result.scene ?? {}).includes(mark.quote), false, `${label}: 标注原文不得进入 scene`);
}

/** 成功 open 的主笔可见断言：未知/未标注。 */
export function assertUnknownOpen(result, render, { label = '' } = {}) {
  assert.equal(result.ok, true, `${label}: open 应成功：${JSON.stringify(result)}`);
  assert.equal(result.action, 'open');
  assert.equal(Object.hasOwn(result, 'trialInflight'), false, `${label}: 未知时顶层应省略 trialInflight`);
  assert.equal(render.includes(UNKNOWN_MARK_LINE), true, `${label}: render 应逐字显示未知行`);
  assert.equal(render.includes('主笔在途原文（非世界确证，不投演员）'), false, `${label}: 未知时不得显示有标注行`);
}

function rootForms(root) {
  if (root === undefined) return [];
  return [root, root.replaceAll('\\', '/'), root.replaceAll('\\', '\\\\')];
}

/**
 * 安全拒绝断言：固定码或既有安全投影（可带/不带 cause），不泄露引文、正文、路径、栈或任何材料。
 * codes 为空数组时只要求是安全失败，不锁逐字错误码（选卡损坏的首开/读回允许安全投影）。
 */
export function assertSafeFailure(result, render, {
  label = '', codes = [], staleCodes = [
    'stage_trial_bind_stale', 'stage_trial_source_stale', 'stage_trial_bind_invalid',
    'stage_trial_source_invalid', 'stage_trial_bind_snapshot_mismatch',
    'stage_trial_actor_speech_source_unavailable', 'stage_trial_bind_none', 'stage_trial_source_none',
  ], markers = [], root, requireCode = true,
} = {}) {
  assert.equal(result?.ok, false, `${label}: 应明确拒绝：${JSON.stringify(result)}`);
  assert.equal(typeof result.code, 'string', `${label}: 失败应带安全错误码`);
  assert.ok(result.code.length > 0, `${label}: 失败应带安全错误码`);
  if (requireCode && codes.length > 0) {
    const direct = codes.includes(result.code);
    const viaCause = staleCodes.includes(result.code)
      && (result.cause === undefined || codes.includes(result.cause));
    assert.ok(direct || viaCause,
      `${label}: 期望固定码 ${codes.join('/')}（或安全投影，cause 缺失/命中），实际 code=${result.code} cause=${result.cause}`);
  }
  for (const key of ['trialInflight', 'trialInflightSha256', 'text', 'evidence', 'rows', 'candidates']) {
    assert.equal(Object.hasOwn(result, key), false, `${label}: 失败不得带 ${key}`);
  }
  const text = typeof render === 'string' ? render : '';
  const serialized = `${JSON.stringify(result)}\n${text}`;
  for (const marker of markers) {
    assert.equal(serialized.includes(marker), false, `${label}: 不得回显/显示 ${marker}`);
  }
  for (const form of rootForms(root)) {
    assert.equal(serialized.includes(form), false, `${label}: 不得回显工作区路径`);
  }
  for (const forbidden of ['.writing', 'SyntaxError', 'Unexpected token', ' at Object.', 'finalMessage', 'requestVerified']) {
    assert.equal(serialized.includes(forbidden), false, `${label}: 不得包含 ${forbidden}`);
  }
  if (typeof render === 'string') {
    assert.equal(render.includes('主笔在途原文（非世界确证，不投演员）'), false, `${label}: 失败不得显示有标注行`);
    assert.equal(render.includes(UNKNOWN_MARK_LINE), false, `${label}: 失败不得显示未知标注行`);
    assertNoPause(render, `${label} 渲染`);
    assertNoUndefined(render, `${label} 渲染`);
  }
  return result.code;
}

/** 断言工作区严格未变（只读操作、失败不落盘）。 */
export async function assertUnchanged(root, before, label = '') {
  assert.deepEqual(await snapshot(root), before, `${label}: 不得写入或改动任何文件`);
}

/** 取全部演员调用对应的最终 prompt 与材料包；断言请求正好是 actorPrompt(packet)。 */
export function callsDetails(runtime, actorPrompt) {
  return runtime.calls.map(request => {
    const packet = packetOf(request);
    return {
      actor: request.actor,
      prompt: request.prompt,
      packet,
      isActorPrompt: request.prompt === actorPrompt(packet),
    };
  });
}
