/**
 * 0.2.45 同场下一拍的动作实收：A 线黑盒与组合回归。
 *
 * 只经真实工具注册（writing_begin / writing_actor_stage）与确定性演员替身；
 * 合成编号与临时工作区，不调用真实模型、演员或外部服务，不冒充原生模型回包。
 * 回执只核对试演里发出的材料与本次实际请求，不裁定动作完成、人物心理或正文采用。
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { ActorStage } from '../dist/index.js';
import { buildStageActionReceipt } from '../dist/application/stage-action-receipt.js';
import { actorPrompt } from '../dist/domain/actor-context.js';
import {
  advanceStageScene,
  openStageScene,
  recordStageBeat,
  selectStageCandidates,
  validateDeliveries,
} from '../dist/domain/actor-stage.js';
import { bindSingleProject, entriesA, snapshot } from './support/bound-beat-fixture.mjs';
import { createFakeActorRuntime, createFakeMaterials, packetOf } from './support/fake-actor-runtime.mjs';
import { openP03Scene, runtimeWithUnverified } from './support/p03-a-host.mjs';

const WORK_PATH = (s) => join(s.root, '.writing', 'work', `${s.continuationId}.json`);

function candidateOf(result, actor) {
  const row = result.rows.find(item => item.actor === actor);
  assert.ok(row?.candidate, `缺少 ${actor} 候选：${JSON.stringify(result.rows)}`);
  return row.candidate;
}

function assertNoReceipt(value, label = '') {
  assert.equal(Object.hasOwn(value, 'actionReceipt'), false, `${label} 不应带 actionReceipt`);
}

function assertReceiptShape(receipt) {
  assert.deepEqual(Object.keys(receipt).sort(), ['fromBeat', 'items', 'scope', 'toBeat', 'unresolvedCount']);
  for (const item of receipt.items) {
    assert.deepEqual(Object.keys(item).sort(), ['form', 'origin', 'saw', 'selectedIndex']);
    for (const view of item.saw) assert.deepEqual(Object.keys(view).sort(), ['receipt', 'viewIndex']);
  }
}

/** 从渲染末尾取出追加的动作交接段；旧显示保持在它之前。 */
function hintBlock(rendered) {
  const marker = '\n\n动作交接\n';
  const index = rendered.lastIndexOf(marker);
  assert.ok(index >= 0, `渲染中缺少动作交接段：${rendered}`);
  return rendered.slice(index + 2);
}

async function stageCall(s, args) {
  const value = await s.call('writing_actor_stage', args);
  const rendered = s.render('writing_actor_stage', value);
  return { value, rendered };
}

function promptText(runtime) {
  return runtime.calls.map(call => call.prompt).join('\n');
}

/* ------------------------------------------------------------------ */
/* 正向：编号示例、单动作、同刻说做、同字反序、多接收人、沉默        */
/* ------------------------------------------------------------------ */

test('0.2.45 A1 编号示例：反序选择、同刻说做、同字动作跨接收人与未唤醒 P04', async t => {
  const s = await openP03Scene(t, {
    participants: [
      { holder: 'P01', feedback: 'now' },
      { holder: 'P02', feedback: 'now' },
      { holder: 'P03', feedback: 'now' },
      { holder: 'P04', feedback: 'later' },
    ],
    scene: { unresolved: ['U01'] },
    responses: {
      P01: { outcome: 'speak', text: 'X11', actionText: 'M66' },
      P02: { outcome: 'act', text: 'M66' },
      P03: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
    },
  });
  const dispatched = await s.call('writing_actor_stage', { action: 'dispatch', sceneId: s.sceneId });
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const p01 = candidateOf(dispatched, 'P01');
  const p02 = candidateOf(dispatched, 'P02');
  const selected = await s.call('writing_actor_stage', {
    action: 'select', sceneId: s.sceneId, candidateIds: [p02.candidateId, p01.candidateId],
  });
  assert.equal(selected.ok, true, JSON.stringify(selected));
  assert.deepEqual(selected.selected.map(item => item.actor), ['P02', 'P01']);
  const next = await stageCall(s, {
    action: 'next', sceneId: s.sceneId,
    views: [
      { fromCandidateId: p01.candidateId, toHolder: 'P03', fragment: 'X11', basis: '听到话', channel: 'heard' },
      { fromCandidateId: p02.candidateId, toHolder: 'P03', fragment: 'M66', basis: '看见动作', channel: 'saw' },
      { fromCandidateId: p01.candidateId, toHolder: 'P04', fragment: 'M66', basis: '看见同刻动作', channel: 'saw' },
    ],
    wake: ['P03'],
  });
  assert.equal(next.value.ok, true, JSON.stringify(next.value));
  assert.deepEqual(next.value.actionReceipt, {
    scope: 'stage_next_only', fromBeat: 1, toBeat: 2, unresolvedCount: 1,
    items: [
      { selectedIndex: 0, form: 'act', origin: 'verified', saw: [{ viewIndex: 1, receipt: 'verified' }] },
      { selectedIndex: 1, form: 'with_speech', origin: 'verified', saw: [{ viewIndex: 2, receipt: 'unknown' }] },
    ],
  });
  assertReceiptShape(next.value.actionReceipt);
  // P03 收到 heard X11 + saw M66；P04 没有被唤醒，不得因同一动作也写给他而补收件。
  const p03Call = s.runtime.calls.at(-1);
  assert.equal(p03Call.actor, 'P03');
  assert.deepEqual(packetOf(p03Call).perceived, [
    { channel: 'heard', fragment: 'X11' },
    { channel: 'saw', fragment: 'M66' },
  ]);
  assert.equal(s.runtime.calls.some(call => call.actor === 'P04'), false, 'P04 未被唤醒');
  // 回执不含姓名、原文、候选 ID；渲染序号取原序 +1。
  const receiptText = JSON.stringify(next.value.actionReceipt);
  for (const forbidden of ['P01', 'P02', 'P03', 'P04', 'X11', 'M66', p01.candidateId, p02.candidateId]) {
    assert.equal(receiptText.includes(forbidden), false, `回执不得含 ${forbidden}`);
  }
  assert.equal(hintBlock(next.rendered), [
    '动作交接',
    '第1拍→第2拍 · 未决备注 1 项',
    '- 选用#1 · 单动作 · 来源已核 · 视图#2 已核实收',
    '- 选用#2 · 同刻动作 · 来源已核 · 视图#3 实收未核',
    '只核对试演收件，不证明动作完成或人物感受。',
  ].join('\n'));
  // 回执不进请求、工作记录、渲染旧段之外的新工具；P03 请求不含候选 ID。
  assert.equal(promptText(s.runtime).includes('actionReceipt'), false);
  assert.equal(promptText(s.runtime).includes('stage_next_only'), false);
  assert.equal(promptText(s.runtime).includes(p02.candidateId), false);
  assert.equal(JSON.stringify(next.value).includes('CANARY'), false);
});

test('0.2.45 A2 单动作省略 channel：请求逐人逐字等于材料包提示，回执不落盘、不进请求/工作记录/新工具', async t => {
  const s = await openP03Scene(t, {
    participants: [{ holder: 'P01', feedback: 'now' }, { holder: 'P02', feedback: 'now' }],
    responses: {
      P01: { outcome: 'act', text: 'M66' },
      P02: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
    },
  });
  const dispatched = await s.call('writing_actor_stage', { action: 'dispatch', sceneId: s.sceneId });
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  assertNoReceipt(dispatched, 'dispatch');
  const p01 = candidateOf(dispatched, 'P01');
  const selected = await s.call('writing_actor_stage', { action: 'select', sceneId: s.sceneId, candidateIds: [p01.candidateId] });
  assert.equal(selected.ok, true, JSON.stringify(selected));
  assertNoReceipt(selected, 'select');
  assert.equal(Object.hasOwn(selected, 'speechRef'), false, '未注入说听存储的旧 stage 配置不产生 speechRef');

  const workPath = WORK_PATH(s);
  const beforeRoot = await snapshot(s.root);
  const workBefore = await readFile(workPath, 'utf8');
  const callsBefore = s.runtime.calls.length;
  const toolsBefore = [...s.host.registered.keys()].sort();

  const next = await stageCall(s, {
    action: 'next', sceneId: s.sceneId,
    views: [{ fromCandidateId: p01.candidateId, toHolder: 'P02', fragment: 'M66', basis: '看见动作' }],
  });
  assert.equal(next.value.ok, true, JSON.stringify(next.value));
  assert.deepEqual(next.value.actionReceipt, {
    scope: 'stage_next_only', fromBeat: 1, toBeat: 2, unresolvedCount: 0,
    items: [{ selectedIndex: 0, form: 'act', origin: 'verified', saw: [{ viewIndex: 0, receipt: 'verified' }] }],
  });
  assertReceiptShape(next.value.actionReceipt);
  assert.equal(Object.hasOwn(next.value, 'speechRef'), false, '回执不依赖说听存储/speechRef');
  assert.equal(next.value.rows.find(row => row.actor === 'P02').status, 'silent');

  // 逐人最终请求：只有规定的材料包与提示，没有回执、候选 ID 或别人的内容。
  assert.equal(s.runtime.calls.length, callsBefore + 1, 'next 只为下一拍唤醒 P02 一次');
  const call = s.runtime.calls.at(-1);
  assert.equal(call.actor, 'P02');
  const packet = packetOf(call);
  assert.deepEqual(packet, {
    version: 1,
    actor: 'P02',
    situation: { location: '栈桥', present: ['P01'] },
    memories: [],
    relationships: [],
    perceived: [{ channel: 'saw', fragment: 'M66' }],
  });
  assert.equal(call.prompt, actorPrompt(packet), '同一预定编号请求：最终提示逐字等于材料包提示');
  for (const forbidden of ['actionReceipt', 'stage_next_only', p01.candidateId, 'selectedIndex', 'viewIndex']) {
    assert.equal(call.prompt.includes(forbidden), false, `请求不得含回执信息：${forbidden}`);
  }
  // 回执不落盘、不进工作记录、不新增工具；旧显示保持，新增段只在末尾。
  assert.deepEqual(await snapshot(s.root), beforeRoot, 'next 不得写工作区文件');
  assert.equal(await readFile(workPath, 'utf8'), workBefore, '回执不进工作记录');
  assert.deepEqual([...s.host.registered.keys()].sort(), toolsBefore, '不得新增工具');
  assert.equal(JSON.stringify(next.value.rows).includes('actionReceipt'), false);
  assert.equal(JSON.stringify(next.value.evidence).includes('actionReceipt'), false);
  assert.equal(hintBlock(next.rendered), [
    '动作交接',
    '第1拍→第2拍 · 未决备注 0 项',
    '- 选用#1 · 单动作 · 来源已核 · 视图#1 已核实收',
    '只核对试演收件，不证明动作完成或人物感受。',
  ].join('\n'));
  assert.equal(next.rendered.includes('动作交接') && next.rendered.indexOf('动作交接') > next.rendered.indexOf('人物候选与调用状态'), true, '动作交接段在旧显示之后');
});

test('0.2.45 A3 同刻说做仅转话：动作行保留、saw 为空、渲染写本次无可见转送', async t => {
  const s = await openP03Scene(t, {
    participants: [{ holder: 'P01', feedback: 'now' }, { holder: 'P02', feedback: 'now' }],
    responses: {
      P01: { outcome: 'speak', text: 'X11', actionText: 'M66' },
      P02: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
    },
  });
  const dispatched = await s.call('writing_actor_stage', { action: 'dispatch', sceneId: s.sceneId });
  const p01 = candidateOf(dispatched, 'P01');
  await s.call('writing_actor_stage', { action: 'select', sceneId: s.sceneId, candidateIds: [p01.candidateId] });
  const next = await stageCall(s, {
    action: 'next', sceneId: s.sceneId,
    views: [{ fromCandidateId: p01.candidateId, toHolder: 'P02', fragment: 'X11', basis: '只听见话', channel: 'heard' }],
  });
  assert.equal(next.value.ok, true, JSON.stringify(next.value));
  assert.deepEqual(next.value.actionReceipt, {
    scope: 'stage_next_only', fromBeat: 1, toBeat: 2, unresolvedCount: 0,
    items: [{ selectedIndex: 0, form: 'with_speech', origin: 'verified', saw: [] }],
  });
  const call = s.runtime.calls.at(-1);
  assert.equal(call.actor, 'P02');
  assert.deepEqual(packetOf(call).perceived, [{ channel: 'heard', fragment: 'X11' }]);
  assert.equal(call.prompt.includes('M66'), false, '同刻动作未转送，不得进入请求');
  assert.equal(hintBlock(next.rendered), [
    '动作交接',
    '第1拍→第2拍 · 未决备注 0 项',
    '- 选用#1 · 同刻动作 · 来源已核 · 本次无可见转送',
    '只核对试演收件，不证明动作完成或人物感受。',
  ].join('\n'));
});

test('0.2.45 A4 同一候选又听又看：同源 heard 不算重复，C 只按唯一 saw 核收件；本人 atCut 不当新感觉', async t => {
  const materials = {
    async load({ actor }) {
      if (actor === 'P02') return { ok: true, knowledge: [], relationships: [], atCut: ['CANARY-ATCUT-P02'] };
      return { ok: true, knowledge: [], relationships: [] };
    },
  };
  const s = await openP03Scene(t, {
    materials,
    participants: [{ holder: 'P01', feedback: 'now' }, { holder: 'P02', feedback: 'now' }],
    responses: {
      P01: { outcome: 'speak', text: 'X11', actionText: 'M66', privateNote: 'CANARY-PRIVATE-P01' },
      P02: [{ outcome: 'speak', text: 'Y11' }, { outcome: 'speak', text: 'Y11' }],
    },
  });
  const dispatched = await s.call('writing_actor_stage', { action: 'dispatch', sceneId: s.sceneId });
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const p01 = candidateOf(dispatched, 'P01');
  assert.equal(candidateOf(dispatched, 'P02').outcome, 'speak', 'P02 先交回一份未选候选');
  await s.call('writing_actor_stage', { action: 'select', sceneId: s.sceneId, candidateIds: [p01.candidateId] });
  const next = await stageCall(s, {
    action: 'next', sceneId: s.sceneId,
    views: [
      { fromCandidateId: p01.candidateId, toHolder: 'P02', fragment: 'X11', basis: '听见话', channel: 'heard', recognizedFrom: 'P01' },
      { fromCandidateId: p01.candidateId, toHolder: 'P02', fragment: 'M66', basis: '看见动作', channel: 'saw', recognizedFrom: 'P01' },
    ],
  });
  assert.equal(next.value.ok, true, JSON.stringify(next.value));
  assert.deepEqual(next.value.actionReceipt, {
    scope: 'stage_next_only', fromBeat: 1, toBeat: 2, unresolvedCount: 0,
    items: [{ selectedIndex: 0, form: 'with_speech', origin: 'verified', saw: [{ viewIndex: 1, receipt: 'verified' }] }],
  });
  // P02 本拍回的是候选（不是沉默），同一请求同时含 heard 与 saw；只按唯一 saw 核对。
  const row = next.value.rows.find(item => item.actor === 'P02');
  assert.equal(row.status, 'candidate');
  const call = s.runtime.calls.at(-1);
  assert.equal(call.actor, 'P02');
  const packet = packetOf(call);
  assert.deepEqual(packet.perceived, [
    { channel: 'heard', fragment: 'X11', recognizedFrom: 'P01' },
    { channel: 'saw', fragment: 'M66', recognizedFrom: 'P01' },
  ]);
  assert.deepEqual(packet.situation.atCut?.items, ['CANARY-ATCUT-P02'], '本人既有近况照旧只进本人材料');
  assert.equal(JSON.stringify(packet).includes('CANARY-PRIVATE-P01'), false, '私念不进演员请求');
  assert.equal(JSON.stringify(packet).includes('CANARY-ATCUT-P02'), true);
  assert.equal(JSON.stringify(next.value.actionReceipt).includes('CANARY'), false, '回执不把 atCut 当新感觉');
  assert.equal(hintBlock(next.rendered).includes('CANARY'), false, '渲染回执不回显近况/私念');
  assert.equal(next.rendered.includes('CANARY-ATCUT-P02'), false);
  assert.equal(hintBlock(next.rendered).includes('视图#2 已核实收'), true);
  // P01 的请求没有 P02 的近况；P02 的请求没有 P01 的私念。
  const p01Call = s.runtime.calls.find(item => item.actor === 'P01');
  assert.equal(JSON.stringify(packetOf(p01Call)).includes('CANARY-ATCUT-P02'), false);
  assert.equal(JSON.stringify(packetOf(p01Call)).includes('CANARY-PRIVATE-P01'), false);
});

test('0.2.45 A5 截断与同刻动作：spokenCutsNote 保留，回执不因裁切分支丢失', async t => {
  const s = await openP03Scene(t, {
    participants: [{ holder: 'P01', feedback: 'now' }, { holder: 'P02', feedback: 'now' }],
    responses: {
      P01: { outcome: 'speak', text: 'X01-X02-X03', actionText: 'M01' },
      P02: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
    },
  });
  const dispatched = await s.call('writing_actor_stage', { action: 'dispatch', sceneId: s.sceneId });
  const p01 = candidateOf(dispatched, 'P01');
  await s.call('writing_actor_stage', { action: 'select', sceneId: s.sceneId, candidateIds: [p01.candidateId] });
  const next = await stageCall(s, {
    action: 'next', sceneId: s.sceneId,
    views: [
      { fromCandidateId: p01.candidateId, toHolder: 'P02', fragment: 'X01-X02', basis: '只听见半句', channel: 'heard', recognizedFrom: 'P01' },
      { fromCandidateId: p01.candidateId, toHolder: 'P02', fragment: 'M01', basis: '看见同刻动作', channel: 'saw' },
    ],
    spokenCuts: [{ fromCandidateId: p01.candidateId, spoken: 'X01-X02' }],
  });
  assert.equal(next.value.ok, true, JSON.stringify(next.value));
  assert.equal(typeof next.value.spokenCutsNote, 'string', '裁切提示仍是旧行为');
  assert.deepEqual(next.value.actionReceipt, {
    scope: 'stage_next_only', fromBeat: 1, toBeat: 2, unresolvedCount: 0,
    items: [{ selectedIndex: 0, form: 'with_speech', origin: 'verified', saw: [{ viewIndex: 1, receipt: 'verified' }] }],
  });
  const call = s.runtime.calls.at(-1);
  assert.equal(call.actor, 'P02');
  const packet = packetOf(call);
  assert.deepEqual(packet.perceived, [
    { channel: 'heard', fragment: 'X01-X02', recognizedFrom: 'P01' },
    { channel: 'saw', fragment: 'M01' },
  ]);
  assert.equal(call.prompt.includes('X03'), false, '未说出的尾巴不得透传');
  assert.equal(hintBlock(next.rendered).includes('同刻动作'), true);
  assert.equal(next.rendered.includes('spokenCuts 只是试演中当前选取的发言截断可能'), true);
});

test('0.2.45 A6 两人同字动作反序选择：按 sourceId 与原序索引，不按文字匹配', async t => {
  const s = await openP03Scene(t, {
    participants: [
      { holder: 'P01', feedback: 'now' },
      { holder: 'P02', feedback: 'now' },
      { holder: 'P03', feedback: 'now' },
    ],
    responses: {
      P01: { outcome: 'act', text: 'M66' },
      P02: { outcome: 'act', text: 'M66' },
      P03: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
    },
  });
  const dispatched = await s.call('writing_actor_stage', { action: 'dispatch', sceneId: s.sceneId });
  const p01 = candidateOf(dispatched, 'P01');
  const p02 = candidateOf(dispatched, 'P02');
  const selected = await s.call('writing_actor_stage', {
    action: 'select', sceneId: s.sceneId, candidateIds: [p02.candidateId, p01.candidateId],
  });
  assert.deepEqual(selected.selected.map(item => item.actor), ['P02', 'P01']);
  const next = await stageCall(s, {
    action: 'next', sceneId: s.sceneId,
    views: [
      { fromCandidateId: p02.candidateId, toHolder: 'P03', fragment: 'M66', basis: '看见前者动作', channel: 'saw' },
      { fromCandidateId: p01.candidateId, toHolder: 'P03', fragment: 'M66', basis: '看见后者动作', channel: 'saw' },
    ],
  });
  assert.equal(next.value.ok, true, JSON.stringify(next.value));
  assert.deepEqual(next.value.actionReceipt, {
    scope: 'stage_next_only', fromBeat: 1, toBeat: 2, unresolvedCount: 0,
    items: [
      { selectedIndex: 0, form: 'act', origin: 'verified', saw: [{ viewIndex: 0, receipt: 'verified' }] },
      { selectedIndex: 1, form: 'act', origin: 'verified', saw: [{ viewIndex: 1, receipt: 'verified' }] },
    ],
  });
  // 同一请求里两条同字 saw 的来源不同；C 按 sourceId 一一对应，不把同字并成一条。
  const call = s.runtime.calls.at(-1);
  assert.equal(call.actor, 'P03');
  assert.deepEqual(packetOf(call).perceived, [
    { channel: 'saw', fragment: 'M66' },
    { channel: 'saw', fragment: 'M66' },
  ]);
  assert.equal(s.runtime.calls.length, 4, 'dispatch 三人 + next 只唤醒 P03 一次');
});

test('0.2.45 A7 同一动作多接收人：逐一按本人请求核对，不替未收到的人补故事', async t => {
  const s = await openP03Scene(t, {
    participants: [
      { holder: 'P01', feedback: 'now' },
      { holder: 'P02', feedback: 'now' },
      { holder: 'P03', feedback: 'now' },
      { holder: 'P04', feedback: 'later' },
    ],
    responses: {
      P01: { outcome: 'act', text: 'M66' },
      P02: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
      P03: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
    },
  });
  const dispatched = await s.call('writing_actor_stage', { action: 'dispatch', sceneId: s.sceneId });
  const p01 = candidateOf(dispatched, 'P01');
  await s.call('writing_actor_stage', { action: 'select', sceneId: s.sceneId, candidateIds: [p01.candidateId] });
  const next = await stageCall(s, {
    action: 'next', sceneId: s.sceneId,
    views: [
      { fromCandidateId: p01.candidateId, toHolder: 'P02', fragment: 'M66', basis: '看见动作', channel: 'saw' },
      { fromCandidateId: p01.candidateId, toHolder: 'P03', fragment: 'M66', basis: '看见动作', channel: 'saw' },
    ],
  });
  assert.equal(next.value.ok, true, JSON.stringify(next.value));
  assert.deepEqual(next.value.actionReceipt, {
    scope: 'stage_next_only', fromBeat: 1, toBeat: 2, unresolvedCount: 0,
    items: [{
      selectedIndex: 0, form: 'act', origin: 'verified',
      saw: [{ viewIndex: 0, receipt: 'verified' }, { viewIndex: 1, receipt: 'verified' }],
    }],
  });
  assert.equal(hintBlock(next.rendered).includes('视图#1 已核实收、视图#2 已核实收'), true);
  assert.equal(s.runtime.calls.some(call => call.actor === 'P04'), false, 'P04 既未收到也未唤醒，不得补成已收');
  assert.equal(hintBlock(next.rendered).includes('视图#3'), false);
  assert.equal(JSON.stringify(next.value.actionReceipt).includes('P04'), false);
});

test('0.2.45 A8 沉默收件：主动沉默可核材料实收，不推断为何沉默，不泄漏私念', async t => {
  const s = await openP03Scene(t, {
    participants: [{ holder: 'P01', feedback: 'now' }, { holder: 'P02', feedback: 'now' }],
    responses: {
      P01: { outcome: 'act', text: 'M66', privateNote: 'CANARY-PRIVATE-P01' },
      P02: [
        { outcome: 'silent', text: '', privateNote: 'CANARY-SILENT-A' },
        { outcome: 'silent', text: '', privateNote: 'CANARY-SILENT-B' },
      ],
    },
  });
  const dispatched = await s.call('writing_actor_stage', { action: 'dispatch', sceneId: s.sceneId });
  const p01 = candidateOf(dispatched, 'P01');
  await s.call('writing_actor_stage', { action: 'select', sceneId: s.sceneId, candidateIds: [p01.candidateId] });
  const next = await stageCall(s, {
    action: 'next', sceneId: s.sceneId,
    views: [{ fromCandidateId: p01.candidateId, toHolder: 'P02', fragment: 'M66', basis: '看见动作', channel: 'saw' }],
  });
  assert.equal(next.value.ok, true, JSON.stringify(next.value));
  assert.equal(next.value.rows.find(row => row.actor === 'P02').status, 'silent');
  assert.deepEqual(next.value.actionReceipt, {
    scope: 'stage_next_only', fromBeat: 1, toBeat: 2, unresolvedCount: 0,
    items: [{ selectedIndex: 0, form: 'act', origin: 'verified', saw: [{ viewIndex: 0, receipt: 'verified' }] }],
  });
  assert.equal(hintBlock(next.rendered), [
    '动作交接',
    '第1拍→第2拍 · 未决备注 0 项',
    '- 选用#1 · 单动作 · 来源已核 · 视图#1 已核实收',
    '只核对试演收件，不证明动作完成或人物感受。',
  ].join('\n'));
  const call = s.runtime.calls.at(-1);
  assert.equal(call.actor, 'P02');
  assert.equal(JSON.stringify(packetOf(call)).includes('CANARY'), false, '私念不进请求');
  assert.equal(JSON.stringify(next.value.actionReceipt).includes('CANARY'), false, '回执不含私念');
  assert.equal(hintBlock(next.rendered).includes('CANARY'), false, '回执不回显私念');
  assert.equal(hintBlock(next.rendered).includes('沉默'), false, '回执不解释沉默原因');
  assert.equal(JSON.stringify(next.value.actionReceipt).includes('沉默'), false);
});

/* ------------------------------------------------------------------ */
/* 未知：未唤醒/缺料、超时/失败、来源/收件未核                       */
/* ------------------------------------------------------------------ */

test('0.2.45 A9 未唤醒与缺料：未发请求的人收件一律 unknown，不靠视图或旧材料补签', async t => {
  // 未唤醒：P03 收到 views 条目但不在 wake 名单，本拍没有实际请求。
  const unawake = await openP03Scene(t, {
    participants: [
      { holder: 'P01', feedback: 'now' },
      { holder: 'P02', feedback: 'now' },
      { holder: 'P03', feedback: 'now' },
    ],
    responses: {
      P01: { outcome: 'act', text: 'M66' },
      P02: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
      P03: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
    },
  });
  const d1 = await unawake.call('writing_actor_stage', { action: 'dispatch', sceneId: unawake.sceneId });
  const p01u = candidateOf(d1, 'P01');
  await unawake.call('writing_actor_stage', { action: 'select', sceneId: unawake.sceneId, candidateIds: [p01u.candidateId] });
  const callsBefore = unawake.runtime.calls.length;
  const n1 = await unawake.call('writing_actor_stage', {
    action: 'next', sceneId: unawake.sceneId,
    views: [
      { fromCandidateId: p01u.candidateId, toHolder: 'P02', fragment: 'M66', basis: '看见动作', channel: 'saw' },
      { fromCandidateId: p01u.candidateId, toHolder: 'P03', fragment: 'M66', basis: '看见动作', channel: 'saw' },
    ],
    wake: ['P02'],
  });
  assert.equal(n1.ok, true, JSON.stringify(n1));
  assert.deepEqual(n1.actionReceipt, {
    scope: 'stage_next_only', fromBeat: 1, toBeat: 2, unresolvedCount: 0,
    items: [{
      selectedIndex: 0, form: 'act', origin: 'verified',
      saw: [{ viewIndex: 0, receipt: 'verified' }, { viewIndex: 1, receipt: 'unknown' }],
    }],
  });
  assert.deepEqual(unawake.runtime.calls.slice(callsBefore).map(call => call.actor), ['P02'], 'P03 未唤醒不补请求');
  assert.equal(n1.rows.some(row => row.actor === 'P03'), false);

  // 缺料：P02 被唤醒但材料端口失败，没有实际请求，也没有本次 fact。
  const missing = await openP03Scene(t, {
    materials: {
      async load({ actor }) {
        if (actor === 'P02') return { ok: false, code: 'no_material', message: '缺料' };
        return { ok: true, knowledge: [], relationships: [] };
      },
    },
    participants: [{ holder: 'P01', feedback: 'now' }, { holder: 'P02', feedback: 'later' }],
    responses: { P01: { outcome: 'act', text: 'M66' } },
  });
  const d2 = await missing.call('writing_actor_stage', { action: 'dispatch', sceneId: missing.sceneId });
  const p01m = candidateOf(d2, 'P01');
  await missing.call('writing_actor_stage', { action: 'select', sceneId: missing.sceneId, candidateIds: [p01m.candidateId] });
  const callsBeforeMissing = missing.runtime.calls.length;
  const n2 = await missing.call('writing_actor_stage', {
    action: 'next', sceneId: missing.sceneId,
    views: [{ fromCandidateId: p01m.candidateId, toHolder: 'P02', fragment: 'M66', basis: '看见动作', channel: 'saw' }],
  });
  assert.equal(n2.ok, true, JSON.stringify(n2));
  assert.equal(n2.rows.find(row => row.actor === 'P02').status, 'missing_material');
  assert.deepEqual(n2.actionReceipt, {
    scope: 'stage_next_only', fromBeat: 1, toBeat: 2, unresolvedCount: 0,
    items: [{ selectedIndex: 0, form: 'act', origin: 'verified', saw: [{ viewIndex: 0, receipt: 'unknown' }] }],
  });
  assert.equal(missing.runtime.calls.length, callsBeforeMissing, '缺料不发出演员请求');
  assert.equal(hintBlock(missing.render('writing_actor_stage', n2)).includes('视图#1 实收未核'), true);
});

test('0.2.45 A10 超时或失败：调度失败不当作沉默，收件仍为 unknown', async t => {
  for (const [label, plan] of [
    ['超时', { kind: 'timeout' }],
    ['失败', { kind: 'failed', code: 'actor_failed', message: '演员请求失败；没有交回可用候选' }],
  ]) {
    const s = await openP03Scene(t, {
      participants: [{ holder: 'P01', feedback: 'now' }, { holder: 'P02', feedback: 'later' }],
      responses: { P01: { outcome: 'act', text: 'M66' }, P02: plan },
    });
    const dispatched = await s.call('writing_actor_stage', { action: 'dispatch', sceneId: s.sceneId });
    const p01 = candidateOf(dispatched, 'P01');
    await s.call('writing_actor_stage', { action: 'select', sceneId: s.sceneId, candidateIds: [p01.candidateId] });
    const next = await stageCall(s, {
      action: 'next', sceneId: s.sceneId,
      views: [{ fromCandidateId: p01.candidateId, toHolder: 'P02', fragment: 'M66', basis: '看见动作', channel: 'saw' }],
    });
    assert.equal(next.value.ok, true, `${label}: ${JSON.stringify(next.value)}`);
    assert.equal(next.value.rows.find(row => row.actor === 'P02').status, label === '超时' ? 'timeout' : 'failed');
    assert.deepEqual(next.value.actionReceipt, {
      scope: 'stage_next_only', fromBeat: 1, toBeat: 2, unresolvedCount: 0,
      items: [{ selectedIndex: 0, form: 'act', origin: 'verified', saw: [{ viewIndex: 0, receipt: 'unknown' }] }],
    }, label);
    assert.equal(hintBlock(next.rendered).includes('视图#1 实收未核'), true, label);
    assert.equal(hintBlock(next.rendered).includes('已核实收'), false, label);
  }
});

test('0.2.45 A11 来源未核与收件未核各自独立：一边未知不冒称另一边，也不互相代签', async t => {
  // 来源未核：P01 上一拍候选的请求证据 requestVerified=false；P02 本拍收件正常。
  const sourceResponses = {
    P01: { outcome: 'act', text: 'M66' },
    P02: { outcome: 'silent', text: '' },
  };
  const source = await openP03Scene(t, {
    participants: [{ holder: 'P01', feedback: 'now' }, { holder: 'P02', feedback: 'later' }],
    runtime: runtimeWithUnverified(sourceResponses, request => request.actor === 'P01'),
  });
  const d1 = await source.call('writing_actor_stage', { action: 'dispatch', sceneId: source.sceneId });
  const p01s = candidateOf(d1, 'P01');
  await source.call('writing_actor_stage', { action: 'select', sceneId: source.sceneId, candidateIds: [p01s.candidateId] });
  const n1 = await source.call('writing_actor_stage', {
    action: 'next', sceneId: source.sceneId,
    views: [{ fromCandidateId: p01s.candidateId, toHolder: 'P02', fragment: 'M66', basis: '看见动作', channel: 'saw' }],
  });
  assert.equal(n1.ok, true, JSON.stringify(n1));
  assert.deepEqual(n1.actionReceipt, {
    scope: 'stage_next_only', fromBeat: 1, toBeat: 2, unresolvedCount: 0,
    items: [{ selectedIndex: 0, form: 'act', origin: 'unknown', saw: [{ viewIndex: 0, receipt: 'verified' }] }],
  });

  // 收件未核：P01 上一拍已核；P02 本拍回包证据 requestVerified=false。
  const receiptResponses = {
    P01: { outcome: 'act', text: 'M66' },
    P02: { outcome: 'silent', text: '' },
  };
  const receipt = await openP03Scene(t, {
    participants: [{ holder: 'P01', feedback: 'now' }, { holder: 'P02', feedback: 'later' }],
    runtime: runtimeWithUnverified(receiptResponses, request => request.actor === 'P02'),
  });
  const d2 = await receipt.call('writing_actor_stage', { action: 'dispatch', sceneId: receipt.sceneId });
  const p01r = candidateOf(d2, 'P01');
  await receipt.call('writing_actor_stage', { action: 'select', sceneId: receipt.sceneId, candidateIds: [p01r.candidateId] });
  const n2 = await receipt.call('writing_actor_stage', {
    action: 'next', sceneId: receipt.sceneId,
    views: [{ fromCandidateId: p01r.candidateId, toHolder: 'P02', fragment: 'M66', basis: '看见动作', channel: 'saw' }],
  });
  assert.equal(n2.ok, true, JSON.stringify(n2));
  assert.deepEqual(n2.actionReceipt, {
    scope: 'stage_next_only', fromBeat: 1, toBeat: 2, unresolvedCount: 0,
    items: [{ selectedIndex: 0, form: 'act', origin: 'verified', saw: [{ viewIndex: 0, receipt: 'unknown' }] }],
  });
});

/* ------------------------------------------------------------------ */
/* 边界：重选、跨拍、撤场迟到、首章/非试读/绑定、无动作、权限/伪造  */
/* ------------------------------------------------------------------ */

test('0.2.45 A12 重选与混合选择：只认最终 selected 原序，纯说跳过但 selectedIndex 不回退', async t => {
  const s = await openP03Scene(t, {
    participants: [
      { holder: 'P01', feedback: 'now' },
      { holder: 'P02', feedback: 'now' },
      { holder: 'P03', feedback: 'now' },
      { holder: 'P04', feedback: 'later' },
    ],
    responses: {
      P01: { outcome: 'act', text: 'M01' },
      P02: { outcome: 'act', text: 'M02' },
      P03: { outcome: 'speak', text: 'X03' },
      P04: { outcome: 'silent', text: '' },
    },
  });
  const dispatched = await s.call('writing_actor_stage', { action: 'dispatch', sceneId: s.sceneId });
  const p01 = candidateOf(dispatched, 'P01');
  const p02 = candidateOf(dispatched, 'P02');
  const p03 = candidateOf(dispatched, 'P03');
  // 先选 P01，再重选为 [P03 纯说, P02 动作]；最终只按后一次。
  await s.call('writing_actor_stage', { action: 'select', sceneId: s.sceneId, candidateIds: [p01.candidateId] });
  const selected = await s.call('writing_actor_stage', {
    action: 'select', sceneId: s.sceneId, candidateIds: [p03.candidateId, p02.candidateId],
  });
  assert.deepEqual(selected.selected.map(item => item.actor), ['P03', 'P02']);
  const next = await stageCall(s, {
    action: 'next', sceneId: s.sceneId,
    views: [{ fromCandidateId: p02.candidateId, toHolder: 'P04', fragment: 'M02', basis: '看见动作', channel: 'saw' }],
  });
  assert.equal(next.value.ok, true, JSON.stringify(next.value));
  assert.deepEqual(next.value.actionReceipt, {
    scope: 'stage_next_only', fromBeat: 1, toBeat: 2, unresolvedCount: 0,
    items: [{ selectedIndex: 1, form: 'act', origin: 'verified', saw: [{ viewIndex: 0, receipt: 'verified' }] }],
  });
  assert.equal(hintBlock(next.rendered).includes('选用#2'), true, 'selectedIndex=1 取原序 +1 显示为 #2');
  const call = s.runtime.calls.at(-1);
  assert.equal(call.actor, 'P04');
  const packetText = JSON.stringify(packetOf(call));
  assert.equal(packetText.includes('M02'), true);
  assert.equal(packetText.includes('M01'), false, '被重选掉的 P01 动作不得转送');
  assert.equal(packetText.includes('X03'), false, '未选的纯说不得转送');
  assert.deepEqual(s.runtime.calls.map(item => item.actor), ['P01', 'P02', 'P03', 'P04']);
});

test('0.2.45 A13 跨拍与未决备注：只数本次视图原序，不累计上一拍；未决不因换拍变完成', async t => {
  const s = await openP03Scene(t, {
    maxBeats: 4,
    scene: { unresolved: ['U01', 'U02', 'U02'] },
    participants: [{ holder: 'P01', feedback: 'now' }, { holder: 'P02', feedback: 'now' }],
    responses: {
      P01: [{ outcome: 'act', text: 'M01' }, { outcome: 'silent', text: '' }],
      P02: [{ outcome: 'silent', text: '' }, { outcome: 'act', text: 'M02' }],
    },
  });
  const d1 = await s.call('writing_actor_stage', { action: 'dispatch', sceneId: s.sceneId });
  assert.equal(d1.ok, true, JSON.stringify(d1));
  const p01 = candidateOf(d1, 'P01');
  await s.call('writing_actor_stage', { action: 'select', sceneId: s.sceneId, candidateIds: [p01.candidateId] });
  const n1 = await stageCall(s, {
    action: 'next', sceneId: s.sceneId,
    views: [{ fromCandidateId: p01.candidateId, toHolder: 'P02', fragment: 'M01', basis: '看见动作', channel: 'saw' }],
  });
  assert.equal(n1.value.ok, true, JSON.stringify(n1.value));
  assert.equal(n1.value.beat, 2);
  assert.deepEqual(n1.value.unresolved, ['U01', 'U02', 'U02'], '未决备注原样保留、重复不去重、不推断解决');
  assert.deepEqual(n1.value.actionReceipt, {
    scope: 'stage_next_only', fromBeat: 1, toBeat: 2, unresolvedCount: 3,
    items: [{ selectedIndex: 0, form: 'act', origin: 'verified', saw: [{ viewIndex: 0, receipt: 'verified' }] }],
  });
  const p02 = candidateOf(n1.value, 'P02');

  await s.call('writing_actor_stage', { action: 'select', sceneId: s.sceneId, candidateIds: [p02.candidateId] });
  const n2 = await stageCall(s, {
    action: 'next', sceneId: s.sceneId,
    views: [{ fromCandidateId: p02.candidateId, toHolder: 'P01', fragment: 'M02', basis: '看见动作', channel: 'saw' }],
  });
  assert.equal(n2.value.ok, true, JSON.stringify(n2.value));
  assert.equal(n2.value.beat, 3);
  assert.deepEqual(n2.value.unresolved, ['U01', 'U02', 'U02']);
  assert.deepEqual(n2.value.actionReceipt, {
    scope: 'stage_next_only', fromBeat: 2, toBeat: 3, unresolvedCount: 3,
    items: [{ selectedIndex: 0, form: 'act', origin: 'verified', saw: [{ viewIndex: 0, receipt: 'verified' }] }],
  }, '第二拍 views 原序是 0，不是累计 perceptions 的 1');
  assert.equal(n2.value.actionReceipt.items[0].saw[0].viewIndex, 0);
  assert.equal(hintBlock(n1.rendered).includes('第1拍→第2拍 · 未决备注 3 项'), true);
  assert.equal(hintBlock(n2.rendered).includes('第2拍→第3拍 · 未决备注 3 项'), true);
  // P01 本人材料保留自己先前的外显（旧 ownOutward），但 M02 只是本拍看见，不是自己做的。
  const p01Call = s.runtime.calls.at(-1);
  assert.equal(p01Call.actor, 'P01');
  const p01Packet = packetOf(p01Call);
  assert.deepEqual(p01Packet.ownOutward, { note: p01Packet.ownOutward.note, items: [{ kind: 'did', text: 'M01' }] });
  assert.deepEqual(p01Packet.perceived, [{ channel: 'saw', fragment: 'M02' }]);
  assert.deepEqual(s.runtime.calls.map(call => call.actor), ['P01', 'P02', 'P02', 'P01']);
});

test('0.2.45 A14 撤场与迟到：在途 next 被撤场后失败且无回执，迟到回包不采用', async t => {
  const base = createFakeActorRuntime({
    responses: { P01: { outcome: 'act', text: 'M01' }, P02: { outcome: 'silent', text: '' } },
  });
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let startedResolve;
  const started = new Promise(resolve => { startedResolve = resolve; });
  const runtime = {
    calls: base.calls,
    preflight: input => base.preflight(input),
    async run(request) {
      if (request.actor === 'P02') {
        startedResolve();
        await gate;
      }
      return base.run(request);
    },
  };
  const s = await openP03Scene(t, {
    runtime,
    participants: [{ holder: 'P01', feedback: 'now' }, { holder: 'P02', feedback: 'later' }],
  });
  const dispatched = await s.call('writing_actor_stage', { action: 'dispatch', sceneId: s.sceneId });
  const p01 = candidateOf(dispatched, 'P01');
  await s.call('writing_actor_stage', { action: 'select', sceneId: s.sceneId, candidateIds: [p01.candidateId] });
  const pending = s.call('writing_actor_stage', {
    action: 'next', sceneId: s.sceneId,
    views: [{ fromCandidateId: p01.candidateId, toHolder: 'P02', fragment: 'M01', basis: '看见动作', channel: 'saw' }],
  });
  await started;
  const withdrawn = await s.call('writing_actor_stage', { action: 'withdraw', sceneId: s.sceneId });
  assert.equal(withdrawn.ok, true, JSON.stringify(withdrawn));
  release();
  const late = await pending;
  assert.equal(late.ok, false, '在途 next 被撤场后不得成功');
  assert.equal(late.code, 'stage_late_receipt');
  assertNoReceipt(late, '迟到失败');

  const after = await s.call('writing_actor_stage', {
    action: 'next', sceneId: s.sceneId,
    views: [{ fromCandidateId: p01.candidateId, toHolder: 'P02', fragment: 'M01', basis: '看见动作', channel: 'saw' }],
  });
  assert.equal(after.ok, false, '撤场后不能再开下一拍');
  assert.equal(after.code, 'stage_scene_withdrawn');
  assertNoReceipt(after, '撤场后 next');
  const evidence = await s.call('writing_actor_stage', { action: 'evidence', sceneId: s.sceneId });
  assert.equal(evidence.ok, true, JSON.stringify(evidence));
  assert.equal(evidence.beat, undefined, '迟到回包不得被收成一拍');
  assertNoReceipt(evidence, 'evidence');
  assert.deepEqual(s.runtime.calls.map(call => call.actor), ['P01', 'P02'], '没有额外请求，迟到回包不新增轮次');
});

test('0.2.45 A15 首章/非试读/绑定首拍：不产生动作交接回执，也不追加新渲染', async t => {
  const openResponses = () => ({
    P01: { outcome: 'act', text: 'M66' },
    P02: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
  });

  // 首章：stageTrialOnly 普通首章，即使成功 next 也没有回执（D 拒绝未登记/opening）。
  const opening = await openP03Scene(t, {
    opening: true,
    participants: [{ holder: 'P01', feedback: 'now' }, { holder: 'P02', feedback: 'now' }],
    responses: openResponses(),
  });
  const od = await opening.call('writing_actor_stage', { action: 'dispatch', sceneId: opening.sceneId });
  const op01 = candidateOf(od, 'P01');
  await opening.call('writing_actor_stage', { action: 'select', sceneId: opening.sceneId, candidateIds: [op01.candidateId] });
  const on = await stageCall(opening, {
    action: 'next', sceneId: opening.sceneId,
    views: [{ fromCandidateId: op01.candidateId, toHolder: 'P02', fragment: 'M66', basis: '看见动作', channel: 'saw' }],
  });
  assert.equal(on.value.ok, true, JSON.stringify(on.value));
  assertNoReceipt(on.value, '首章 next');
  assert.equal(on.rendered.includes('动作交接'), false, '首章不追加动作交接段');

  // 非试读：普通模式即使成功 next 也不产生字段或新渲染。
  const normal = await openP03Scene(t, {
    mode: 'normal',
    opening: true,
    participants: [{ holder: 'P01', feedback: 'now' }, { holder: 'P02', feedback: 'now' }],
    responses: openResponses(),
  });
  const nd = await normal.call('writing_actor_stage', { action: 'dispatch', sceneId: normal.sceneId });
  const np01 = candidateOf(nd, 'P01');
  await normal.call('writing_actor_stage', { action: 'select', sceneId: normal.sceneId, candidateIds: [np01.candidateId] });
  const nn = await stageCall(normal, {
    action: 'next', sceneId: normal.sceneId,
    views: [{ fromCandidateId: np01.candidateId, toHolder: 'P02', fragment: 'M66', basis: '看见动作', channel: 'saw' }],
  });
  assert.equal(nn.value.ok, true, JSON.stringify(nn.value));
  assertNoReceipt(nn.value, '非试读 next');
  assert.equal(nn.rendered.includes('动作交接'), false, '非试读模式禁用新增渲染');

  // 绑定首拍：只准 open/dispatch，select/next 明确拒绝；任何成功/失败回包都无回执。
  const bound = await bindSingleProject(t, { entries: entriesA(), responses: { P01: { outcome: 'act', text: 'M66' } } });
  const bopen = await bound.c.call('writing_actor_stage', {
    action: 'open', trialTaskId: bound.binding.trialTaskId,
    scene: { location: '站点', participants: [{ holder: 'P01', feedback: 'now' }] },
  });
  assert.equal(bopen.ok, true, JSON.stringify(bopen));
  assertNoReceipt(bopen, '绑定 open');
  const bd = await bound.c.call('writing_actor_stage', { action: 'dispatch', sceneId: bopen.scene.sceneId });
  assert.equal(bd.ok, true, JSON.stringify(bd));
  assertNoReceipt(bd, '绑定 dispatch');
  const bp01 = candidateOf(bd, 'P01');
  const bsel = await bound.c.call('writing_actor_stage', {
    action: 'select', sceneId: bopen.scene.sceneId, candidateIds: [bp01.candidateId],
  });
  assert.equal(bsel.ok, false);
  assert.equal(bsel.code, 'stage_trial_selection_unavailable');
  assertNoReceipt(bsel, '绑定 select');
  const bn = await bound.c.call('writing_actor_stage', {
    action: 'next', sceneId: bopen.scene.sceneId,
    views: [{ fromCandidateId: bp01.candidateId, toHolder: 'P01', fragment: 'M66', basis: '看见动作', channel: 'saw' }],
  });
  assert.equal(bn.ok, false);
  assert.equal(bn.code, 'stage_trial_next_unavailable');
  assertNoReceipt(bn, '绑定 next');
  assert.equal(bound.runtime.calls.length, 1, '绑定首拍只 dispatch 了一次');
});

test('0.2.45 A16 无动作或未选动作：整字段省略，旧显示与请求不变', async t => {
  const s = await openP03Scene(t, {
    participants: [{ holder: 'P01', feedback: 'now' }, { holder: 'P02', feedback: 'now' }],
    responses: {
      P01: { outcome: 'speak', text: 'X11' },
      P02: [{ outcome: 'act', text: 'M02' }, { outcome: 'silent', text: '' }],
    },
  });
  const dispatched = await s.call('writing_actor_stage', { action: 'dispatch', sceneId: s.sceneId });
  const p01 = candidateOf(dispatched, 'P01');
  assert.equal(candidateOf(dispatched, 'P02').outcome, 'act', 'P02 的动作候选未被选用');
  await s.call('writing_actor_stage', { action: 'select', sceneId: s.sceneId, candidateIds: [p01.candidateId] });
  const next = await stageCall(s, {
    action: 'next', sceneId: s.sceneId,
    views: [{ fromCandidateId: p01.candidateId, toHolder: 'P02', fragment: 'X11', basis: '听见话', channel: 'heard' }],
  });
  assert.equal(next.value.ok, true, JSON.stringify(next.value));
  assertNoReceipt(next.value, '纯说 next');
  assert.equal(next.rendered.includes('动作交接'), false);
  assert.equal(next.rendered.includes('动作交接') || next.rendered.includes('视图#'), false);
  const call = s.runtime.calls.at(-1);
  assert.equal(call.actor, 'P02');
  assert.deepEqual(packetOf(call).perceived, [{ channel: 'heard', fragment: 'X11' }]);
  assert.equal(call.prompt.includes('M02'), false, '未选动作不得进入请求');
  assert.equal(promptText(s.runtime).includes('actionReceipt'), false);
});

test('0.2.45 A17 先验权限/视线与 visibleTo、伪造输入：越权或伪造不产生回执，合法可见才核收', async t => {
  // P01 按 visibleTo 与 reach 只能被 P03 看见/听见；P02 看不见 P01。
  const s = await openP03Scene(t, {
    participants: [
      { holder: 'P01', feedback: 'now', visibleTo: ['P01', 'P03'] },
      { holder: 'P02', feedback: 'now' },
      { holder: 'P03', feedback: 'now' },
    ],
    scene: {
      reach: [
        { from: 'P01', to: 'P02', sight: false, hearing: 'none' },
        { from: 'P01', to: 'P03', sight: true, hearing: 'clear' },
      ],
    },
    responses: {
      P01: { outcome: 'act', text: 'M66' },
      P02: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
      P03: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
    },
  });
  const dispatched = await s.call('writing_actor_stage', { action: 'dispatch', sceneId: s.sceneId });
  const p01 = candidateOf(dispatched, 'P01');
  await s.call('writing_actor_stage', { action: 'select', sceneId: s.sceneId, candidateIds: [p01.candidateId] });
  const callsBefore = s.runtime.calls.length;
  const blocked = await s.call('writing_actor_stage', {
    action: 'next', sceneId: s.sceneId,
    views: [{ fromCandidateId: p01.candidateId, toHolder: 'P02', fragment: 'M66', basis: '看不见却要写看见', channel: 'saw' }],
  });
  assert.equal(blocked.ok, false, JSON.stringify(blocked));
  assert.equal(blocked.code, 'stage_delivery_reach_invalid');
  assertNoReceipt(blocked, '视线不符的 next');
  assert.equal(s.runtime.calls.length, callsBefore, '越权转送不得发出演员请求');
  const allowed = await stageCall(s, {
    action: 'next', sceneId: s.sceneId,
    views: [{ fromCandidateId: p01.candidateId, toHolder: 'P03', fragment: 'M66', basis: '看得见动作', channel: 'saw' }],
  });
  assert.equal(allowed.value.ok, true, JSON.stringify(allowed.value));
  assert.deepEqual(allowed.value.actionReceipt, {
    scope: 'stage_next_only', fromBeat: 1, toBeat: 2, unresolvedCount: 0,
    items: [{ selectedIndex: 0, form: 'act', origin: 'verified', saw: [{ viewIndex: 0, receipt: 'verified' }] }],
  });
  assert.equal(s.runtime.calls.at(-1).actor, 'P03');
  assert.equal(s.runtime.calls.length, callsBefore + 1, '合法 next 只多唤醒 P03 一次');

  // 伪造转送片段：候选里没有这个片段，整次 next 被拒绝且无回执、无新请求。
  const forged = await openP03Scene(t, {
    participants: [{ holder: 'P01', feedback: 'now' }, { holder: 'P02', feedback: 'now' }],
    responses: {
      P01: { outcome: 'act', text: 'M66' },
      P02: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
    },
  });
  const fd = await forged.call('writing_actor_stage', { action: 'dispatch', sceneId: forged.sceneId });
  const fp01 = candidateOf(fd, 'P01');
  await forged.call('writing_actor_stage', { action: 'select', sceneId: forged.sceneId, candidateIds: [fp01.candidateId] });
  const forgedCalls = forged.runtime.calls.length;
  const rejected = await forged.call('writing_actor_stage', {
    action: 'next', sceneId: forged.sceneId,
    views: [{ fromCandidateId: fp01.candidateId, toHolder: 'P02', fragment: 'NOT-IN-CANDIDATE', basis: '伪造片段', channel: 'saw' }],
  });
  assert.equal(rejected.ok, false, JSON.stringify(rejected));
  assert.equal(rejected.code, 'stage_delivery_fragment_invalid');
  assertNoReceipt(rejected, '伪造片段 next');
  assert.equal(forged.runtime.calls.length, forgedCalls, '伪造输入不得改变调用数');

  // 伪造顶层 actionReceipt 参数：回执只从本次实际请求计算；P02 未被唤醒，不能冒称已核实收。
  const faked = await openP03Scene(t, {
    participants: [{ holder: 'P01', feedback: 'now' }, { holder: 'P02', feedback: 'later' }],
    responses: { P01: [{ outcome: 'act', text: 'M66' }, { outcome: 'silent', text: '' }] },
  });
  const fakedDispatch = await faked.call('writing_actor_stage', { action: 'dispatch', sceneId: faked.sceneId });
  const fakedP01 = candidateOf(fakedDispatch, 'P01');
  await faked.call('writing_actor_stage', { action: 'select', sceneId: faked.sceneId, candidateIds: [fakedP01.candidateId] });
  const forgedReceipt = {
    scope: 'stage_next_only', fromBeat: 1, toBeat: 2, unresolvedCount: 0,
    items: [{ selectedIndex: 0, form: 'act', origin: 'verified', saw: [{ viewIndex: 0, receipt: 'verified' }] }],
  };
  const fakedNext = await stageCall(faked, {
    action: 'next', sceneId: faked.sceneId,
    views: [{ fromCandidateId: fakedP01.candidateId, toHolder: 'P02', fragment: 'M66', basis: '看见动作', channel: 'saw' }],
    wake: ['P01'],
    actionReceipt: forgedReceipt,
  });
  assert.equal(fakedNext.value.ok, true, JSON.stringify(fakedNext.value));
  assert.deepEqual(fakedNext.value.actionReceipt, {
    scope: 'stage_next_only', fromBeat: 1, toBeat: 2, unresolvedCount: 0,
    items: [{ selectedIndex: 0, form: 'act', origin: 'verified', saw: [{ viewIndex: 0, receipt: 'unknown' }] }],
  }, '伪造回执参数不得被采纳；P02 未被唤醒只能 unknown');
  assert.equal(Object.hasOwn(fakedNext.value.actionReceipt, 'saw'), false);
});

test('0.2.45 A18 说听/证据/旧显示保留：speechRef、speechItems、evidence 与回执并存，互不挤占', async t => {
  const s = await openP03Scene(t, {
    speech: true,
    participants: [{ holder: 'P01', feedback: 'now' }, { holder: 'P02', feedback: 'now' }],
    responses: {
      P01: { outcome: 'speak', text: 'X11', actionText: 'M66' },
      P02: [{ outcome: 'speak', text: 'Y11' }, { outcome: 'speak', text: 'Y11' }],
    },
  });
  const dispatched = await s.call('writing_actor_stage', { action: 'dispatch', sceneId: s.sceneId });
  const p01 = candidateOf(dispatched, 'P01');
  const selected = await s.call('writing_actor_stage', { action: 'select', sceneId: s.sceneId, candidateIds: [p01.candidateId] });
  assert.equal(selected.ok, true, JSON.stringify(selected));
  assert.equal(typeof selected.speechRef, 'string');
  assert.deepEqual(selected.speechItems, [{ utteranceRef: selected.speechItems[0].utteranceRef, speaker: 'P01' }]);
  const workPath = WORK_PATH(s);
  const beforeRoot = await snapshot(s.root);
  const workBefore = await readFile(workPath, 'utf8');
  const toolsBefore = [...s.host.registered.keys()].sort();
  const next = await stageCall(s, {
    action: 'next', sceneId: s.sceneId,
    views: [
      { fromCandidateId: p01.candidateId, toHolder: 'P02', fragment: 'X11', basis: '听见话', channel: 'heard' },
      { fromCandidateId: p01.candidateId, toHolder: 'P02', fragment: 'M66', basis: '看见动作', channel: 'saw' },
    ],
  });
  assert.equal(next.value.ok, true, JSON.stringify(next.value));
  assert.deepEqual(next.value.actionReceipt, {
    scope: 'stage_next_only', fromBeat: 1, toBeat: 2, unresolvedCount: 0,
    items: [{ selectedIndex: 0, form: 'with_speech', origin: 'verified', saw: [{ viewIndex: 1, receipt: 'verified' }] }],
  });
  assert.equal(next.value.speechRef, selected.speechRef, '既有说听引用照旧');
  assert.deepEqual(next.value.speechItems, selected.speechItems, '既有逐项引用照旧');
  assert.equal(Object.hasOwn(next.value, 'spokenCutsNote'), false);
  assert.equal(Array.isArray(next.value.evidence), true);
  assert.equal(next.value.evidence.length, 1);
  assert.equal(next.value.evidence[0].actor, 'P02');
  assert.equal(JSON.stringify(next.value.evidence).includes('actionReceipt'), false);
  // 旧说听登记器仍按本次实际请求更新；回执不进入说听。
  const scene = s.opened.scene;
  const resolved = s.speech.resolve(selected.speechRef, {
    workspaceKey: scene.workspaceKey,
    sessionId: scene.sessionId,
    projectId: scene.projectId,
    branchId: scene.branchId,
    continuationId: scene.continuationId,
    predecessor: scene.predecessor,
  });
  assert.ok(resolved, '说听引用应可解析');
  assert.deepEqual(resolved.items[0].utterance.heard, [{ holder: 'P02', fragment: 'X11', channel: 'heard' }]);
  assert.equal(resolved.items[0].utterance.text, 'X11');
  assert.equal(JSON.stringify(resolved).includes('actionReceipt'), false, '回执不进说听');
  assert.equal(JSON.stringify(next.value.speechItems).includes('actionReceipt'), false);
  // 不落盘、不进工作记录、不新增工具；提示仍是纯材料包提示。
  assert.deepEqual(await snapshot(s.root), beforeRoot);
  assert.equal(await readFile(workPath, 'utf8'), workBefore);
  assert.equal(workBefore.includes('actionReceipt'), false);
  assert.deepEqual([...s.host.registered.keys()].sort(), toolsBefore);
  for (const call of s.runtime.calls) {
    assert.equal(call.prompt, actorPrompt(packetOf(call)), '每个最终请求逐字等于对应材料包提示');
    for (const forbidden of ['actionReceipt', 'stage_next_only', p01.candidateId, selected.speechRef, selected.speechItems[0].utteranceRef]) {
      assert.equal(call.prompt.includes(forbidden), false, `请求不得含 ${forbidden}`);
    }
  }
  // 旧显示中的仅主笔信息仍在，新增段只在末尾。
  assert.equal(next.rendered.includes('上一拍已更新说听短引用'), true);
  assert.equal(next.rendered.includes('逐人说听项引用'), true);
  assert.equal(hintBlock(next.rendered).includes('动作交接'), true);
});

test('0.2.45 A19 旧构造默认关：不传内部开关无回执；显式开才附，且开关不改变任何演员请求', async t => {
  const identity = {
    sessionId: 'session-writer-p03',
    workspaceKey: 'C:/work/book-p03',
    registered: true,
    opening: false,
    projectId: 'project-p03',
    branchId: 'main',
    continuationId: 'cont-p03',
    predecessor: { chapterId: 'ch-1', revisionId: `sha256:${'b'.repeat(64)}`, order: 1 },
  };
  const run = async withReceipt => {
    const runtime = createFakeActorRuntime({
      responses: { P01: { outcome: 'act', text: 'M66' }, P02: { outcome: 'silent', text: '' } },
    });
    const materials = createFakeMaterials({});
    let count = 0;
    const stage = new ActorStage({
      runtime,
      materials,
      now: () => '2026-01-01T00:00:00.000Z',
      nextSceneId: () => `stage-${String(++count)}`,
      timeoutMs: 2000,
      maxBeats: 3,
      ...(withReceipt ? { stageActionReceipt: true } : {}),
    });
    const opened = stage.open(identity, {
      location: '栈桥',
      participants: [{ holder: 'P01', feedback: 'now' }, { holder: 'P02', feedback: 'later' }],
      unresolved: ['U01', 'U01'],
    });
    assert.equal(opened.ok, true, JSON.stringify(opened));
    const dispatched = await stage.dispatch(identity.sessionId, opened.scene.sceneId);
    assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
    const p01 = candidateOf(dispatched, 'P01');
    const selected = await stage.select(identity.sessionId, opened.scene.sceneId, [p01.candidateId]);
    assert.equal(selected.ok, true, JSON.stringify(selected));
    const next = await stage.next(identity.sessionId, opened.scene.sceneId, [{
      fromCandidateId: p01.candidateId, toHolder: 'P02', fragment: 'M66', basis: '看见动作', channel: 'saw',
    }]);
    assert.equal(next.ok, true, JSON.stringify(next));
    return { next, prompts: runtime.calls.map(call => call.prompt) };
  };
  const off = await run(false);
  const on = await run(true);
  assertNoReceipt(off.next, '旧构造默认关');
  assert.deepEqual(on.next.actionReceipt, {
    scope: 'stage_next_only', fromBeat: 1, toBeat: 2, unresolvedCount: 2,
    items: [{ selectedIndex: 0, form: 'act', origin: 'verified', saw: [{ viewIndex: 0, receipt: 'verified' }] }],
  });
  assertReceiptShape(on.next.actionReceipt);
  assert.deepEqual(on.prompts, off.prompts, '内部开关只影响新增回执，不改变任何演员请求正文');
  assert.equal(off.prompts.length, 2, 'P01 首拍、P02 下一拍，各一次');
});

test('0.2.45 A20 组合异常只省略：畸形视图/身份/异常取值返回 undefined，不抛给调度；缺凭据保持 unknown', async t => {
  const now = '2026-01-01T00:00:00.000Z';
  const identity = {
    sceneId: 'stage-compose',
    sessionId: 'session-compose',
    workspaceKey: 'C:/work/book-compose',
    registered: true,
    opening: false,
    projectId: 'project-compose',
    branchId: 'main',
    continuationId: 'cont-compose',
    predecessor: { chapterId: 'ch-1', revisionId: `sha256:${'c'.repeat(64)}`, order: 1 },
  };
  const opened = openStageScene(identity, {
    location: '栈桥',
    participants: [{ holder: 'P01', feedback: 'now' }, { holder: 'P02', feedback: 'later' }],
    unresolved: ['U01'],
  }, now);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const recorded = recordStageBeat(opened.scene, [
    { actor: 'P01', status: 'candidate', candidate: { candidateId: 'pending', actor: 'P01', outcome: 'act', text: 'M66' } },
    { actor: 'P02', status: 'silent' },
  ], now);
  assert.equal(recorded.ok, true, JSON.stringify(recorded));
  const selected = selectStageCandidates(recorded.beat, ['stage-compose:b1:P01']);
  assert.equal(selected.ok, true, JSON.stringify(selected));
  const validated = validateDeliveries(opened.scene, selected.beat, [{
    fromCandidateId: 'stage-compose:b1:P01', toHolder: 'P02', fragment: 'M66', basis: '看见动作', channel: 'saw',
  }]);
  assert.equal(validated.ok, true, JSON.stringify(validated));
  const advanced = advanceStageScene(opened.scene, validated.perceptions, undefined, now);
  assert.equal(advanced.ok, true, JSON.stringify(advanced));
  const prior = [
    { actor: 'P01', status: 'candidate', requestVerified: true, candidateId: 'stage-compose:b1:P01', perceived: [] },
    { actor: 'P02', status: 'silent', requestVerified: true, perceived: [] },
  ];
  const current = [{
    actor: 'P02', status: 'silent', requestVerified: true,
    perceived: [{ channel: 'saw', fragment: 'M66', sourceId: 'stage-compose:b1:P01' }],
  }];
  const input = {
    before: opened.scene, beat: selected.beat, after: advanced.scene,
    prior, views: validated.perceptions, current,
  };
  assert.deepEqual(buildStageActionReceipt(input), {
    scope: 'stage_next_only', fromBeat: 1, toBeat: 2, unresolvedCount: 1,
    items: [{ selectedIndex: 0, form: 'act', origin: 'verified', saw: [{ viewIndex: 0, receipt: 'verified' }] }],
  });

  // 两拍身份不合、拍已撤、视图缺失、异常 proxy 视图、全空对象：只省略回执，不抛异常。
  const throwingView = new Proxy({}, { get() { throw new Error('boom'); } });
  const omitted = [
    { ...input, after: opened.scene },
    { ...input, beat: { ...selected.beat, withdrawn: true } },
    { ...input, views: null },
    { ...input, views: [throwingView] },
    { before: {}, beat: {}, after: {}, prior: [], views: [], current: [] },
    { before: null, beat: null, after: null, prior: null, views: null, current: null },
  ];
  for (const bad of omitted) {
    let result = 'not-called';
    assert.doesNotThrow(() => { result = buildStageActionReceipt(bad); }, '组合异常不得抛出');
    assert.equal(result, undefined, `畸形输入应只省略回执：${JSON.stringify(Object.keys(bad))}`);
  }

  // 缺来源/收件凭据时仍返回回执，但对应侧必须是 unknown，不冒称已核。
  const noPrior = buildStageActionReceipt({ ...input, prior: null });
  assert.equal(noPrior.items[0].origin, 'unknown');
  assert.equal(noPrior.items[0].saw[0].receipt, 'verified');
  const noCurrent = buildStageActionReceipt({ ...input, current: null });
  assert.equal(noCurrent.items[0].origin, 'verified');
  assert.equal(noCurrent.items[0].saw[0].receipt, 'unknown');
});
