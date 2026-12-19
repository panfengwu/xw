/**
 * 全线 03 R2-1 授权生命周期回归（普通入口）。
 *
 * 场景：甲（s1）在项目里完成第一拍候选后，乙（s2）在同一项目 remember 首章、
 * 或 remember 后再 forget（清除）；甲的旧 ref、旧提案/旧授权（含等待中的授权）
 * 都必须失效，第二拍零新增，不能因书位回到 missing 而复活。clear 后重新
 * propose + 作者重新确认的新场应照常两拍可用；别的项目不受同项目写代次影响。
 *
 * 只经生产 dist 的 apply（普通写作开关 + entryScene）注册出的普通工具：
 * writing_entry_scene / writing_opening_trial / writing_trial_progress。
 * 经 a1a 宿主替身（临时工作区、作者问答、存储与工作区登记）与 fake subagents
 * 走完整路线；不 import 生产内部模块，不读真实作品，不调真实模型，不联网。
 * 全部等待点用 Promise gate 确定性放行，不用时间睡眠。
 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { apply } from '../dist/adapters/desktop/plugin.js';
import { markActorObserved } from '../dist/adapters/desktop/actor-binding.js';
import { createA1aBackend, createA1aHost } from './support/a1a-host.mjs';
import { actorPresetDocument } from './support/fake-native-host.mjs';

const E = 'writing_entry_scene';
const O = 'writing_opening_trial';
const P = 'writing_trial_progress';

const Q_READ = 'entry-scene-read';
const Q_BRIEF = 'entry-scene-brief';
const Q_ACTORS = 'entry-scene-actors';
const Q_CONSENT = 'trial-progress-consent';
const Q_FORGET = 'trial-progress-forget';

const REMEMBER_LABEL = '记住这本书';
const CANCEL_LABEL = '取消';
const MD = '资料/开场.md';
const FIRST_TEXT = '乙写定的首章试稿：雨还没停。\n';

/** 甲的首拍提案：口头材料（无需读许可），两人都在内柜；赵四必有候选，钱六沉默。 */
const BRIEF = Object.freeze({
  action: 'propose',
  owner: '作者',
  cutoff: '第一拍之前',
  at: '傍晚掌灯前',
  place: '内柜',
  protagonist: '赵四',
  locked: [],
  reserved: [],
  people: [
    { name: '赵四', life: [{ kind: 'doing', basis: 'proposal', text: '正在内柜里算账。' }] },
    { name: '钱六', life: [{ kind: 'doing', basis: 'proposal', text: '在柜前拨算盘。' }] },
  ],
});

/** 只让赵四开口；其余人沉默。第一拍/第二拍都够用（不依赖随机与时间）。 */
function openingHandler(packet) {
  if (packet.actor === '赵四') return { outcome: 'speak', text: '这盏灯我来添油。' };
  return { outcome: 'silent', text: '' };
}

function labelsOf(question) {
  return (question.options ?? []).map(option => (typeof option === 'string' ? option : option?.label));
}

function oneQuestion(request) {
  const questions = request?.questions;
  assert.equal(Array.isArray(questions) && questions.length, 1, '每次应只问一道题');
  return questions[0];
}

/** 读/提案/演员/清除四类确认题都只有「唯一确认项 + 取消」。 */
function confirmLabelOf(question) {
  const labels = labelsOf(question).filter(label => label !== CANCEL_LABEL);
  assert.equal(labels.length, 1, `应恰有一个非取消项：${JSON.stringify(labelsOf(question))}`);
  return labels[0];
}

function candidateOf(rows, actor) {
  const row = (rows ?? []).find(item => item.actor === actor && item.state === 'candidate');
  assert.ok(row !== undefined, `${actor} 应有候选行：${JSON.stringify(rows)}`);
  assert.equal(typeof row.ref, 'string');
  assert.ok(row.ref.length > 0, '候选 ref 应非空');
  return row;
}

/** 失败回执只能是 ok/code/message（+ 已真实发出时的 dispatched）；不得带候选。 */
function assertRefused(value, expectedCode = 'entry_scene_stale') {
  assert.equal(value?.ok, false, `应拒绝旧授权/旧 ref：${JSON.stringify(value)}`);
  assert.equal(value.code, expectedCode, JSON.stringify(value));
  const keys = Object.keys(value).sort();
  const allowed = value.dispatched === undefined
    ? ['code', 'message', 'ok']
    : ['code', 'dispatched', 'message', 'ok'];
  assert.deepEqual(keys, allowed, `失败回执字段异常：${JSON.stringify(value)}`);
  assert.equal(typeof value.message, 'string');
  assert.ok(value.message.trim().length > 0);
  assert.equal(Object.hasOwn(value, 'rows'), false, '失效拒绝不得返回候选');
  assert.equal(Object.hasOwn(value, 'retainable'), false);
}

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-entry-r2-lifecycle-'));
  const backend = createA1aBackend();
  const host = createA1aHost({ root, backend });
  t.after(async () => { try { await host.dispose(); } catch { /* 清理失败不掩盖断言 */ } });

  const calls = [];
  const answerErrors = [];
  const fx = { root, backend, host, calls, answerErrors, actorHandler: null };

  fx.installActors = handler => {
    fx.actorHandler = handler;
    host.services.set('agentPresets', {
      resolve: async id => ({ id }),
      readDocument: async id => ({ agentPreset: id, content: actorPresetDocument() }),
      register: async () => async () => {},
    });
    host.services.set('llm', { resolveCallConfig: async request => ({ ...request }) });
    host.services.set('subagents', {
      getProvider: name => name === 'spawn' ? {
        name,
        inheritsParentContext: false,
        capabilities: { agentOptions: true, agentPreset: true, outputSchema: true, depthLimit: true },
      } : undefined,
      async startActivation(spec) {
        const prompt = spec.prompt[0].text;
        let packet = {};
        try { packet = JSON.parse(prompt.slice(prompt.indexOf('{'))); } catch { /* 只取合成包 */ }
        const call = { n: calls.length + 1, actor: packet.actor, packet, prompt };
        calls.push(call);
        const reply = fx.actorHandler === null
          ? { outcome: 'silent', text: '' }
          : await fx.actorHandler(packet, call);
        markActorObserved(spec.childId, ['structured_output']);
        return {
          childId: spec.childId,
          name: 'actor-child',
          messageId: `M${call.n}`,
          result: Promise.resolve({ stopReason: 'completed', structured: reply }),
          async dispose() {},
        };
      },
    });
  };
  fx.installActors(() => ({ outcome: 'silent', text: '' }));

  apply(host.ctx, {
    openingTrial: true, trialProgress: true, trialChapter: true, formalCard: true,
    entryScene: true, actorStage: { timeoutMs: 3_000 }, omitTools: ['writing_adopt'],
  });

  fx.s1 = host.agent('s1');
  fx.s2 = host.agent('s2');
  fx.s3 = host.agent('s3');
  for (const agent of [fx.s1, fx.s2, fx.s3]) {
    agent.session.requestHeader = () => ({ config: { provider: 'test', model: 'stub' } });
    agent.options = { provider: 'test', model: 'stub' };
  }

  fx.call = async (name, args, agent = fx.s1) => {
    const result = await host.call(name, args, agent);
    if (answerErrors.length > 0) throw answerErrors.shift();
    return result;
  };

  /** 队列一个作者回答：id 必须匹配；pick 省略=唯一非取消项，也可给固定 label 或选择函数。 */
  fx.queue = (id, pick) => {
    host.answer(async request => {
      try {
        const question = oneQuestion(request);
        assert.equal(question.id, id, `题号应为 ${id}`);
        const labels = labelsOf(question);
        const label = pick === undefined
          ? confirmLabelOf(question)
          : typeof pick === 'function' ? pick(question, labels) : pick;
        assert.ok(labels.includes(label), `题面缺少选项 ${JSON.stringify(label)}；实际 ${JSON.stringify(labels)}`);
        return { selected: [label] };
      } catch (error) {
        answerErrors.push(error);
        throw error;
      }
    });
  };
  fx.queueConfirm = id => fx.queue(id);
  /** 挂起该题：先让 asked 放行（测试知道题已问到），等 release 后再答确认。 */
  fx.queuePending = (id, asked, release) => {
    host.answer(async request => {
      try {
        const question = oneQuestion(request);
        assert.equal(question.id, id, `题号应为 ${id}`);
        asked.resolve();
        await release.promise;
        return { selected: [confirmLabelOf(question)] };
      } catch (error) {
        answerErrors.push(error);
        throw error;
      }
    });
  };
  fx.ids = () => host.asks.map(request => oneQuestion(request).id);
  return fx;
}

function bookRows(fx) {
  return fx.backend.rowsOf(P).size;
}

/** 乙走旧首章路 prepare→review→preview→remember；可指定 projectDir。 */
async function rememberAs(fx, agent, text = FIRST_TEXT, options = {}) {
  const extra = options.projectDir === undefined ? {} : { projectDir: options.projectDir };
  const prepared = await fx.call(O, { action: 'prepare', chapterTitle: '首章', text, ...extra }, agent);
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  const ref = { draftId: prepared.draftId, revision: prepared.revision };
  const reviewed = await fx.call(O, {
    action: 'review', ...ref, verdict: 'pass', summary: '已通读这一版。', findings: [], ...extra,
  }, agent);
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  const previewed = await fx.call(O, { action: 'preview', ...ref, ...extra }, agent);
  assert.equal(previewed.ok, true, JSON.stringify(previewed));
  fx.queue(Q_CONSENT, REMEMBER_LABEL);
  const remembered = await fx.call(P, { action: 'remember', ...extra }, agent);
  assert.equal(remembered.ok, true, JSON.stringify(remembered));
  return remembered;
}

/** 乙经作者确认后 clear 本书试读进度。 */
async function forgetAs(fx, agent, options = {}) {
  const extra = options.projectDir === undefined ? {} : { projectDir: options.projectDir };
  fx.queueConfirm(Q_FORGET);
  const forgotten = await fx.call(P, { action: 'forget', ...extra }, agent);
  assert.equal(forgotten.ok, true, JSON.stringify(forgotten));
  return forgotten;
}

/** 甲完成 propose（brief 确认）→ rehearse（演员确认）第一拍；返回候选行。 */
async function firstBeat(fx, agent, options = {}) {
  const extra = options.projectDir === undefined ? {} : { projectDir: options.projectDir };
  const brief = options.brief ?? BRIEF;
  fx.queueConfirm(Q_BRIEF);
  const proposed = await fx.call(E, { ...brief, ...extra }, agent);
  assert.equal(proposed.ok, true, JSON.stringify(proposed));
  assert.equal(proposed.mode, 'opening', '未登记项目的首场应为 opening');
  fx.queueConfirm(Q_ACTORS);
  const rehearsed = await fx.call(E, { action: 'rehearse', ...extra }, agent);
  assert.equal(rehearsed.ok, true, JSON.stringify(rehearsed));
  const row = candidateOf(rehearsed.rows, '赵四');
  return { proposed, rehearsed, row };
}

/* -------------------------------------------------------------------------- */
/* 未 clear：乙 remember 后，甲的旧 ref / 旧授权立即不可用                      */
/* -------------------------------------------------------------------------- */

test('R2-1① 未 clear：乙 remember 后甲旧 ref/旧授权第二拍零新增，旧状态不复活', async t => {
  const fx = await fixture(t);
  fx.installActors(openingHandler);
  const { row } = await firstBeat(fx, fx.s1);
  assert.equal(fx.calls.length, 2, '甲第一拍 2 名人物各 1 次');
  assert.equal(bookRows(fx), 0, '试演本身不建书位');

  await rememberAs(fx, fx.s2);
  assert.equal(bookRows(fx), 1, '乙 remember 建唯一书位');

  const callsBefore = fx.calls.length;
  const asksBefore = fx.host.asks.length;
  const refused = await fx.call(E, { action: 'respond', selected: [row.ref], deliveries: [] }, fx.s1);
  assertRefused(refused);
  assert.equal(fx.calls.length, callsBefore, '乙 remember 后甲旧 ref 第二拍零新增');
  assert.equal(fx.host.asks.length, asksBefore, '旧状态失效后不得静默重问或重派');
  assert.equal(bookRows(fx), 1, '拒绝旧授权不改乙的进度');

  const again = await fx.call(E, { action: 'respond', selected: [row.ref], deliveries: [] }, fx.s1);
  assertRefused(again);
  const rehearseAgain = await fx.call(E, { action: 'rehearse' }, fx.s1);
  assertRefused(rehearseAgain);
  assert.equal(fx.calls.length, callsBefore, '旧 ref/旧授权不得借重复调用复活');
  assert.equal(bookRows(fx), 1);

  const resumed = await fx.call(P, { action: 'resume' }, fx.s2);
  assert.equal(resumed.ok, true, JSON.stringify(resumed));
  assert.equal(resumed.text, FIRST_TEXT, '乙的进度完整保留');
});

/* -------------------------------------------------------------------------- */
/* clear 后：书位回到 missing，旧许可也不得复活（R1 只查当前 missing，必红）     */
/* -------------------------------------------------------------------------- */

test('R2-1② clear 后：乙 remember→forget 后甲旧 ref 第二拍零新增，旧授权不因 missing 复活', async t => {
  const fx = await fixture(t);
  fx.installActors(openingHandler);
  const { row } = await firstBeat(fx, fx.s1);
  assert.equal(fx.calls.length, 2);

  await rememberAs(fx, fx.s2);
  assert.equal(bookRows(fx), 1, '乙 remember 建唯一书位');
  await forgetAs(fx, fx.s2);
  assert.equal(bookRows(fx), 0, '乙已 clear 书位，回到“没有书位”');

  const callsBefore = fx.calls.length;
  const asksBefore = fx.host.asks.length;
  const refused = await fx.call(E, { action: 'respond', selected: [row.ref], deliveries: [] }, fx.s1);
  assertRefused(refused);
  assert.equal(fx.calls.length, callsBefore, 'remember→forget 后甲旧 ref 第二拍不得新增任何调用');
  assert.equal(fx.host.asks.length, asksBefore, '旧授权失效不得静默重问作者或重派演员');
  assert.equal(
    fx.host.asks.slice(asksBefore).some(request => oneQuestion(request).id === Q_ACTORS),
    false,
    '失效后不得重新问演员授权',
  );
  assert.equal(bookRows(fx), 0, '拒绝旧授权不得新建书位');

  const again = await fx.call(E, { action: 'respond', selected: [row.ref], deliveries: [] }, fx.s1);
  assertRefused(again);
  const rehearseAgain = await fx.call(E, { action: 'rehearse' }, fx.s1);
  assertRefused(rehearseAgain);
  assert.equal(fx.calls.length, callsBefore, '旧 ref/旧授权不得借重试复活');
  assert.equal(bookRows(fx), 0, '全程未新增书位或候选');
});

/* -------------------------------------------------------------------------- */
/* 等待期：remember→forget 也必须让范围复核失效（不能只靠当前 missing 判断）     */
/* -------------------------------------------------------------------------- */

test('R2-1③ 等待演员授权时乙 remember→forget：旧授权复核失效、零派发、无候选', async t => {
  const fx = await fixture(t);
  fx.installActors(openingHandler);
  fx.queueConfirm(Q_BRIEF);
  const proposed = await fx.call(E, BRIEF, fx.s1);
  assert.equal(proposed.ok, true, JSON.stringify(proposed));
  assert.equal(fx.calls.length, 0);

  const asked = Promise.withResolvers();
  const release = Promise.withResolvers();
  fx.queuePending(Q_ACTORS, asked, release);
  const pending = fx.call(E, { action: 'rehearse' }, fx.s1);
  await asked.promise;
  assert.equal(fx.calls.length, 0, '演员授权未回前不得派发');

  await rememberAs(fx, fx.s2);
  assert.equal(bookRows(fx), 1);
  await forgetAs(fx, fx.s2);
  assert.equal(bookRows(fx), 0, '等待期间乙已完成 remember→forget');

  release.resolve();
  const result = await pending;
  assertRefused(result);
  assert.equal(fx.calls.length, 0, '等待期 remember→forget 后旧演员授权不得再派发');
  assert.equal(result.rows, undefined);
  assert.equal(JSON.stringify(result).includes('这盏灯我来添油'), false, '迟到候选不得回显');
  assert.deepEqual(fx.ids(), [Q_BRIEF, Q_ACTORS, Q_CONSENT, Q_FORGET], '不得再静默重问或重派');

  const respond = await fx.call(E, { action: 'respond', selected: ['ref-guess'], deliveries: [] }, fx.s1);
  assertRefused(respond);
  const again = await fx.call(E, { action: 'rehearse' }, fx.s1);
  assertRefused(again);
  assert.equal(fx.calls.length, 0, '旧授权失效后重试也不得派发');
  assert.equal(bookRows(fx), 0);
});

test('R2-1④ 等待读许可时乙 remember→forget：旧读许可失效、不读正文、不进入提案确认', async t => {
  const fx = await fixture(t);
  fx.installActors(openingHandler);
  await mkdir(join(fx.root, '资料'), { recursive: true });
  await writeFile(join(fx.root, '资料', '开场.md'), '# 开场资料\n赵四在柜后算账。\n', 'utf8');
  const fsService = fx.host.services.get('fs');
  const readTexts = [];
  const originalReadText = fsService.readText.bind(fsService);
  fsService.readText = async (target, signal) => {
    readTexts.push(target.targetKey);
    return originalReadText(target, signal);
  };

  const asked = Promise.withResolvers();
  const release = Promise.withResolvers();
  fx.queuePending(Q_READ, asked, release);
  const pending = fx.call(E, { ...BRIEF, sourcePath: MD }, fx.s1);
  await asked.promise;

  await rememberAs(fx, fx.s2);
  await forgetAs(fx, fx.s2);
  assert.equal(bookRows(fx), 0, '等待期间乙已完成 remember→forget');

  release.resolve();
  const result = await pending;
  assertRefused(result);
  assert.equal(readTexts.length, 0, '旧读许可失效后不得读取任何正文');
  assert.deepEqual(fx.ids(), [Q_READ, Q_CONSENT, Q_FORGET], '不得继续问 brief 确认');
  assert.equal(fx.calls.length, 0);

  const rehearse = await fx.call(E, { action: 'rehearse' }, fx.s1);
  assertRefused(rehearse);
  assert.equal(fx.calls.length, 0);
  assert.equal(bookRows(fx), 0);
});

test('R2-1⑤ 等待提案确认时乙 remember→forget：旧确认失效、不建场、不能 rehearse', async t => {
  const fx = await fixture(t);
  fx.installActors(openingHandler);
  const asked = Promise.withResolvers();
  const release = Promise.withResolvers();
  fx.queuePending(Q_BRIEF, asked, release);
  const pending = fx.call(E, BRIEF, fx.s1);
  await asked.promise;

  await rememberAs(fx, fx.s2);
  await forgetAs(fx, fx.s2);
  assert.equal(bookRows(fx), 0, '等待期间乙已完成 remember→forget');

  release.resolve();
  const result = await pending;
  assertRefused(result);
  assert.deepEqual(fx.ids(), [Q_BRIEF, Q_CONSENT, Q_FORGET]);
  assert.equal(fx.calls.length, 0, '未保留提案，未派发演员');

  const rehearse = await fx.call(E, { action: 'rehearse' }, fx.s1);
  assertRefused(rehearse);
  assert.equal(fx.calls.length, 0, '旧确认失效后不能凭旧 state 开演');
  assert.equal(bookRows(fx), 0);
});

/* -------------------------------------------------------------------------- */
/* 正例：clear 后重新 propose/重新确认的新场正常；别的项目不受影响               */
/* -------------------------------------------------------------------------- */

test('R2-1⑥ clear 后重新 propose 并经作者重新确认：新场照常两拍可用', async t => {
  const fx = await fixture(t);
  fx.installActors(openingHandler);
  const old = await firstBeat(fx, fx.s1);
  assert.equal(fx.calls.length, 2);

  await rememberAs(fx, fx.s2);
  await forgetAs(fx, fx.s2);
  assert.equal(bookRows(fx), 0);

  const refused = await fx.call(E, { action: 'respond', selected: [old.row.ref], deliveries: [] }, fx.s1);
  assertRefused(refused);
  assert.equal(fx.calls.length, 2, '旧场没有新增候选或调用');

  const fresh = await firstBeat(fx, fx.s1);
  assert.equal(fresh.proposed.mode, 'opening', 'clear 后重新落到无书位首场');
  assert.equal(fx.calls.length, 4, '新场第一拍正常派发 2 人');
  assert.notEqual(fresh.row.ref, old.row.ref, '新场候选 ref 由新拍生成');

  const second = await fx.call(E, { action: 'respond', selected: [fresh.row.ref], deliveries: [] }, fx.s1);
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.equal(fx.calls.length, 6, '新场第二拍正常派发 2 人');
  assert.equal(candidateOf(second.rows, '赵四').state, 'candidate');
  assert.equal(second.formalStateWritten, false);
  assert.equal(bookRows(fx), 0, '试演仍不建书位');
});

test('R2-1⑦ 别项目不受影响：项目甲的 remember→forget 不废项目乙的旧确认与第二拍', async t => {
  const fx = await fixture(t);
  fx.installActors(openingHandler);
  await mkdir(join(fx.root, '项目甲'), { recursive: true });
  await mkdir(join(fx.root, '项目乙'), { recursive: true });

  const a = await firstBeat(fx, fx.s1, { projectDir: '项目甲' });
  const b = await firstBeat(fx, fx.s3, { projectDir: '项目乙' });
  assert.equal(fx.calls.length, 4, '两个项目各完成第一拍 2 次');

  await rememberAs(fx, fx.s2, FIRST_TEXT, { projectDir: '项目甲' });
  assert.equal(bookRows(fx), 1, '乙只写项目甲书位');
  await forgetAs(fx, fx.s2, { projectDir: '项目甲' });
  assert.equal(bookRows(fx), 0);

  const refused = await fx.call(E, { action: 'respond', selected: [a.row.ref], deliveries: [], projectDir: '项目甲' }, fx.s1);
  assertRefused(refused);
  assert.equal(fx.calls.length, 4, '项目甲的旧场没有新增');

  const second = await fx.call(E, { action: 'respond', selected: [b.row.ref], deliveries: [], projectDir: '项目乙' }, fx.s3);
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.equal(fx.calls.length, 6, '项目乙的第二拍不受项目甲写代次影响');
  assert.equal(candidateOf(second.rows, '赵四').state, 'candidate');
  assert.equal(bookRows(fx), 0, '两项目都未建书位');

  // 项目乙这一场的第二拍已用完 → conflict（不是被项目甲写代次打成 stale）。
  const bAgain = await fx.call(E, { action: 'respond', selected: [b.row.ref], deliveries: [], projectDir: '项目乙' }, fx.s3);
  assertRefused(bAgain, 'entry_scene_conflict');
  assert.equal(fx.calls.length, 6, '同一场第二拍已用完，不再派发');
});
