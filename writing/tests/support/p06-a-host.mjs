/**
 * 并行 06 A 线测试夹具：只用于合成项目、真实工具与确定性编号运行端，不是生产适配器。
 *
 * 复用既有 046b 测试替身；不 import E 的测试、不读真实作品/聊天/凭据，不调用真实模型。
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { actorPrompt } from '../../dist/domain/actor-context.js';
import { TRIAL_PREVIEW_CANCEL_LABEL } from '../../dist/domain/continuation.js';
import { packetOf, createProject } from './trial-inflight-fixture.mjs';
import { createPluginStageHost } from './p05-a-host.mjs';

export { createProject, packetOf };

export const P01 = 'P01';
export const P02 = 'P02';
export const P03 = 'P03';
export const P04 = 'P04';
export const ROOM = '栈桥';
export const X11 = 'X11';
export const A32 = 'A32-A33';
export const A32_HALF = 'A32';
export const B42 = 'B42-B43';
export const B42_HALF = 'B42';
export const SAME = 'SAME';
export const QUOTE = 'P01伸手去够柜台上的纸包';
export const DRAFT = 'P01说：“X11。”\nP01伸手去够柜台上的纸包。\n';
export const DRAFT_ACTION = 'P01伸手去够 A32-A33。\n';
export const DRAFT_SAME = '有人做了一次 SAME。\n';

export const shaText = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;

export function digestOfActions(versionId, record, payload) {
  return shaText(payload(versionId, record));
}

export function candidateOf(result, actor) {
  const row = result.rows?.find(item => item.actor === actor);
  assert.ok(row?.candidate, `缺少 ${actor} 候选：${JSON.stringify(result.rows)}`);
  return row.candidate;
}

export function actionChoiceFor(next, selectedIndex = 0) {
  assert.equal(Array.isArray(next.actionChoices), true, `next 应有 actionChoices：${JSON.stringify(next)}`);
  const choice = next.actionChoices.find(item => item.selectedIndex === selectedIndex);
  assert.ok(choice, `缺少 selectedIndex=${String(selectedIndex)} 的动作引用：${JSON.stringify(next.actionChoices)}`);
  assert.match(choice.actionRef, /^act-[0-9a-f]{32}$/u);
  for (const saw of choice.saw) assert.match(saw.sawRef, /^saw-[0-9a-f]{32}$/u);
  return choice;
}

export function choiceView(choice, viewIndex) {
  const view = choice.saw.find(item => item.viewIndex === viewIndex);
  assert.ok(view, `动作引用缺少 viewIndex=${String(viewIndex)}：${JSON.stringify(choice.saw)}`);
  return view;
}

export function assertPlainFailure(result, code, label = '') {
  assert.equal(result?.ok, false, `${label}: 应失败：${JSON.stringify(result)}`);
  assert.equal(result.code, code, `${label}: 错误码不符：${JSON.stringify(result)}`);
  assert.deepEqual(Object.keys(result).sort(), ['code', 'message', 'ok'], `${label}: 私有错误只能有固定 code/message`);
  assert.equal(typeof result.message, 'string');
  assert.ok(result.message.length > 0);
}

export function actorCallsOf(host) {
  if (Array.isArray(host.actorCalls)) return host.actorCalls.map(call => ({ actor: call.actor, prompt: call.prompt }));
  return host.runtime.calls.map(call => ({ actor: call.actor, prompt: call.prompt }));
}

export function actorPacket(call) {
  const packet = packetOf(call);
  assert.equal(call.prompt, actorPrompt(packet), '最终请求必须逐字等于该材料包提示');
  return packet;
}

export async function openScene(call, continuationId, holders, extra = {}) {
  const opened = await call('writing_actor_stage', {
    action: 'open',
    continuationId,
    scene: { location: ROOM, participants: holders.map(holder => ({ holder, feedback: 'now' })), ...extra },
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  return { opened, sceneId: opened.scene.sceneId };
}

export async function dispatchAndSelect(call, sceneId, wake, actors) {
  const dispatched = await call('writing_actor_stage', { action: 'dispatch', sceneId, wake });
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const candidateIds = actors.map(actor => candidateOf(dispatched, actor).candidateId);
  const selected = await call('writing_actor_stage', { action: 'select', sceneId, candidateIds });
  assert.equal(selected.ok, true, JSON.stringify(selected));
  assert.deepEqual(selected.selected.map(item => item.actor), actors);
  return { dispatched, selected, candidateIds };
}

export async function nextBeat(call, sceneId, views, wake) {
  const next = await call('writing_actor_stage', { action: 'next', sceneId, views, wake });
  assert.equal(next.ok, true, JSON.stringify(next));
  return next;
}

export async function freeze(call, continuationId, text, speechRef, relation = 'keep') {
  const args = {
    continuationId,
    text,
    ...(speechRef === undefined ? {} : { speechRetentions: [{ speechRef, relation }] }),
  };
  const draft = await call('writing_draft', args);
  assert.equal(draft.ok, true, JSON.stringify(draft));
  return draft;
}

export async function review(call, request) {
  return call('writing_review', {
    continuationId: request.continuationId,
    draftId: request.draftId,
    verdict: request.verdict ?? 'pass',
    summary: request.summary ?? '同版回读通过。',
    findings: request.findings ?? [],
    ...(request.trialInflight === undefined ? {} : { trialInflight: request.trialInflight }),
    ...(request.actionRetentions === undefined ? {} : { actionRetentions: request.actionRetentions }),
    ...(request.projectDir === undefined ? {} : { projectDir: request.projectDir }),
  }, request.options);
}

export async function passReview(call, continuationId, draftId, actionRetentions, extra = {}) {
  const reviewed = await review(call, { continuationId, draftId, actionRetentions, ...extra });
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  return reviewed;
}

export async function preview(call, continuationId, draftId) {
  const result = await call('writing_preview', { continuationId, draftId });
  assert.equal(result.ok, true, JSON.stringify(result));
  return result;
}

function chooseBindOption(options, { previewId, hint }) {
  const usable = options.filter(option => option.label !== TRIAL_PREVIEW_CANCEL_LABEL);
  const tail6 = previewId.slice(-6);
  const byTail = usable.find(option => option.label.includes(`卡尾${tail6}`));
  if (byTail !== undefined) return byTail;
  if (usable.length === 1) return usable[0];
  if (hint !== undefined) {
    const byHint = usable.filter(option => option.label.includes(hint));
    if (byHint.length === 1) return byHint[0];
  }
  return undefined;
}

/** 通过真实宿主作者问答选择指定试读卡并创建绑定任务。 */
export async function bindCard(call, host, previewId, callId, { hint } = {}) {
  host.answerQueue.push(request => {
    const question = request.questions[0];
    assert.equal(question.id, 'trial-preview-bind');
    const option = chooseBindOption(question.options, { previewId, hint });
    assert.ok(option, `没有匹配的绑定选项：${JSON.stringify(question.options)}`);
    return { selected: [option.label] };
  });
  const binding = await call('writing_trial_bind', {}, { callId });
  assert.equal(binding.ok, true, `绑定失败：${JSON.stringify(binding)}`);
  return binding;
}

export async function openBound(call, trialTaskId, participants, {
  perceptions = [], callId = 'p06-bound-open', location = ROOM,
} = {}) {
  return call('writing_actor_stage', {
    action: 'open',
    trialTaskId,
    scene: {
      location,
      participants,
      ...(perceptions.length === 0 ? {} : { perceptions }),
    },
  }, { callId });
}

export async function dispatchBound(call, sceneId, wake, callId = 'p06-bound-dispatch') {
  return call('writing_actor_stage', { action: 'dispatch', sceneId, wake }, { callId });
}

/** 绑定首拍：逐人取自最终请求；没有实际请求的人不生成条目。 */
export function packetsByActor(host) {
  const packets = {};
  for (const call of actorCallsOf(host)) {
    packets[call.actor] = { call, packet: actorPacket(call) };
  }
  return packets;
}

/* ------------------------------------------------------------------ */
/* 独立子进程：从磁盘冷开绑定首拍并用插件正式注册路径 dispatch。         */
/* ------------------------------------------------------------------ */
const CHILD_SCRIPT = String.raw`
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const input = JSON.parse(process.argv[1] ?? '{}');
const load = async path => import(pathToFileURL(join(input.repoRoot, path)).href);
const { createPluginStageHost } = await load('tests/support/p05-a-host.mjs');
const { packetOf } = await load('tests/support/fake-actor-runtime.mjs');
const h = createPluginStageHost({ after() {} }, {
  root: input.root,
  responses: input.responses ?? {},
  sessionId: input.sessionId,
});
const participants = input.actors.map(holder => ({ holder, feedback: input.feedback?.[holder] ?? 'now' }));
const opened = await h.call('writing_actor_stage', {
  action: 'open',
  trialTaskId: input.trialTaskId,
  scene: { location: input.location, participants },
}, { callId: input.openCallId });
const dispatched = opened.ok === true
  ? await h.call('writing_actor_stage', {
    action: 'dispatch',
    sceneId: opened.scene.sceneId,
    wake: input.wake ?? input.actors,
  }, { callId: input.dispatchCallId })
  : null;
const packets = opened.ok === true
  ? h.actorCalls.map(call => ({ actor: call.actor, prompt: call.prompt, packet: packetOf(call) }))
  : [];
const summary = {
  open: opened.ok === true
    ? { ok: true, sceneId: opened.scene.sceneId, wake: opened.wake }
    : { ok: false, code: typeof opened.code === 'string' ? opened.code : null },
  dispatch: dispatched === null
    ? null
    : dispatched.ok === true
      ? { ok: true, requestsSent: dispatched.requestsSent, rows: dispatched.rows.map(row => row.actor) }
      : { ok: false, code: typeof dispatched.code === 'string' ? dispatched.code : null, requestsSent: dispatched.requestsSent },
  packets,
};
for (const dispose of h.host.disposers.splice(0).reverse()) {
  try { dispose(); } catch { /* 子进程收尾；不调用 host.dispose()，避免删除父进程仍用的临时目录 */ }
}
console.log('P06_CHILD_JSON:' + JSON.stringify(summary));
`;

export function readBoundInChild({
  root, trialTaskId, actors, wake, responses = {}, feedback = {},
  sessionId = 'p06-child-session', location = ROOM,
  openCallId = 'p06-child-open', dispatchCallId = 'p06-child-dispatch',
}) {
  const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
  const env = {};
  for (const key of ['PATH', 'SystemRoot', 'windir', 'PATHEXT', 'ComSpec', 'SystemDrive', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS', 'TEMP', 'TMP', 'TMPDIR']) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  env.NO_COLOR = '1';
  const child = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', CHILD_SCRIPT, JSON.stringify({
      repoRoot, root, trialTaskId, actors, wake, responses, feedback, sessionId, location, openCallId, dispatchCallId,
    })],
    { cwd: root, env, encoding: 'utf8', timeout: 120000, maxBuffer: 16 * 1024 * 1024, windowsHide: true },
  );
  assert.equal(child.status, 0, `子进程冷开失败：${child.stdout}\n${child.stderr}`);
  const marker = 'P06_CHILD_JSON:';
  const line = child.stdout.split(/\r?\n/u).find(item => item.startsWith(marker));
  assert.ok(line, `子进程缺少结果标记：${child.stdout}\n${child.stderr}`);
  return JSON.parse(line.slice(marker.length));
}

export { createPluginStageHost };
