/**
 * 全线 03 R1 主控集成回归：只走普通配置 apply 注册的真实工具与 a1a 宿主替身。
 * 覆盖 R1-1（等待/在途/登记身份）、R1-2（读权限先于读正文、内容可辨）、
 * R1-3（明确场面变化进入第二拍最终请求）、R1-4（保留冲突/未知不冒充现状）、
 * R1-5（普通入口无第0章）。
 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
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
const C = 'writing_trial_chapter';
const READ = 'entry-scene-read';
const BRIEF = 'entry-scene-brief';
const ACTORS = 'entry-scene-actors';
const CONFIRM_READ = '允许只读这份资料';
const CONFIRM_BRIEF = '使用本场开场提案';
const CONFIRM_ACTORS = '允许本场试演';
const CANCEL = '取消';
const MD = '资料/开场.md';

function labelsOf(question) {
  return (question.options ?? []).map(option => (typeof option === 'string' ? option : option?.label));
}

async function waitFor(predicate, label, timeoutMs = 8000) {
  const started = Date.now();
  for (;;) {
    if (await predicate()) return;
    if (Date.now() - started > timeoutMs) throw new Error(`超时等待：${label}`);
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-entry-r1-int-'));
  const backend = createA1aBackend();
  const host = createA1aHost({ root, backend });
  t.after(async () => { try { await host.dispose(); } catch { /* noop */ } });
  const calls = [];
  const fx = { root, backend, host, calls, actorHandler: null, agents: [] };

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
        try { packet = JSON.parse(prompt.slice(prompt.indexOf('{'))); } catch { /* 保底 */ }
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
  fx.installActors(null);
  apply(host.ctx, {
    openingTrial: true, trialProgress: true, trialChapter: true, formalCard: true,
    entryScene: true, actorStage: { timeoutMs: 3_000 }, omitTools: ['writing_adopt'],
  });
  fx.agent = host.agent('s1');
  fx.other = host.agent('s2');
  for (const agent of [fx.agent, fx.other]) {
    agent.session.requestHeader = () => ({ config: { provider: 'test', model: 'stub' } });
    agent.options = { provider: 'test', model: 'stub' };
  }
  return fx;
}

function simpleBrief(sourcePath = MD) {
  return {
    action: 'propose',
    sourcePath,
    owner: '作者',
    cutoff: '第一拍之前',
    at: '傍晚掌灯前',
    place: '内柜',
    protagonist: '赵四',
    locked: [],
    reserved: [],
    people: [
      { name: '赵四', life: [{ kind: 'doing', basis: 'proposal', text: '正在内柜里算账。' }] },
      { name: '钱六', life: [{ kind: 'history', basis: 'proposal', text: '常在柜前走动。' }] },
    ],
  };
}

async function writeSource(fx, text = '# 开场资料\n赵四欠钱六五两。\n未列入提案的整库秘密：SECRET_NOT_IN_BRIEF。\n') {
  await mkdir(join(fx.root, '资料'), { recursive: true });
  await writeFile(join(fx.root, MD), text, 'utf8');
}

/** 让乙（s2）在同一工作区走完旧首章 preview 并 remember 试读进度。 */
async function rememberFromOtherSession(fx, text = '乙先记住的首章试稿。\n') {
  const s2 = fx.other;
  const prepared = await fx.host.call(O, { action: 'prepare', chapterTitle: '首章', text }, s2);
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  const reviewed = await fx.host.call(O, {
    action: 'review', draftId: prepared.draftId, revision: prepared.revision,
    verdict: 'pass', summary: '已通读这一版。', findings: [],
  }, s2);
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  const shown = await fx.host.call(O, { action: 'preview', draftId: prepared.draftId, revision: prepared.revision }, s2);
  assert.equal(shown.ok, true, JSON.stringify(shown));
  fx.host.answer({ selected: ['记住这本书'] });
  const remembered = await fx.host.call(P, { action: 'remember' }, s2);
  assert.equal(remembered.ok, true, JSON.stringify(remembered));
  return remembered;
}

test('R1-1 等待演员授权时另一根会话 remember 首章：旧首章提案失效、零派发', async t => {
  const f = await fixture(t);
  await writeSource(f);
  f.host.answer({ selected: [CONFIRM_READ] });
  f.host.answer({ selected: [CONFIRM_BRIEF] });
  const proposed = await f.host.call(E, simpleBrief(), f.agent);
  assert.equal(proposed.ok, true, JSON.stringify(proposed));
  assert.equal(proposed.mode, 'opening');

  const asked = Promise.withResolvers();
  const release = Promise.withResolvers();
  f.host.answer(async request => {
    const question = request.questions[0];
    assert.equal(question.id, ACTORS);
    asked.resolve();
    await release.promise;
    return { selected: [CONFIRM_ACTORS] };
  });
  const pending = f.host.call(E, { action: 'rehearse' }, f.agent);
  await asked.promise;

  assert.equal(f.calls.length, 0, '演员授权未回前不得派发');
  await rememberFromOtherSession(f);
  assert.equal(f.backend.rowsOf(P).size, 1, '乙已在同一工作区建立试读进度');
  release.resolve();
  const result = await pending;
  assert.equal(result.ok, false, JSON.stringify(result));
  assert.equal(result.code, 'entry_scene_stale');
  assert.equal(f.calls.length, 0, '等待期间出现试读进度后，旧首章授权不得再派演员');
  assert.equal(Object.hasOwn(result, 'dispatched'), false, '零派发时不虚报计数');
  assert.equal(f.backend.rowsOf(P).size, 1, '拒绝旧授权不删除乙的进度');
  assertEntryFailureShape(result);

  const again = await f.host.call(E, { action: 'rehearse' }, f.agent);
  assert.equal(again.ok, false, JSON.stringify(again));
  assert.equal(f.calls.length, 0, '旧提案失效后重试也不得派发');
  const respond = await f.host.call(E, { action: 'respond', selected: [], deliveries: [] }, f.agent);
  assert.equal(respond.ok, false);
  assert.equal(f.calls.length, 0);
});

function assertEntryFailureShape(value) {
  assert.equal(value.ok, false);
  const keys = Object.keys(value).sort();
  const allowed = value.dispatched === undefined
    ? ['code', 'message', 'ok']
    : ['code', 'dispatched', 'message', 'ok'];
  assert.deepEqual(keys, allowed, `失败回执字段异常：${JSON.stringify(value)}`);
  if (value.dispatched !== undefined) {
    assert.equal(Number.isSafeInteger(value.dispatched) && value.dispatched > 0, true);
  }
  assert.equal(typeof value.message, 'string');
  assert.ok(value.message.trim().length > 0);
}

test('R1-1 第一拍在途另一根会话 remember 首章：整批作废、已发如实计数、无第二拍', async t => {
  const f = await fixture(t);
  await writeSource(f);
  const started = [];
  let releaseActors;
  const gate = new Promise(resolve => { releaseActors = resolve; });
  f.installActors(async packet => {
    started.push(packet.actor);
    await gate;
    return { outcome: 'speak', text: '迟到的候选不得返回或转送' };
  });

  f.host.answer({ selected: [CONFIRM_READ] });
  f.host.answer({ selected: [CONFIRM_BRIEF] });
  assert.equal((await f.host.call(E, simpleBrief(), f.agent)).ok, true);
  f.host.answer({ selected: [CONFIRM_ACTORS] });
  const pending = f.host.call(E, { action: 'rehearse' }, f.agent);
  await waitFor(() => started.length === 2, '两名人物的真实 run 已发出');

  assert.equal(f.calls.length, 2);
  await rememberFromOtherSession(f);
  releaseActors();
  const result = await pending;

  assert.equal(result.ok, false, JSON.stringify(result));
  assert.equal(result.code, 'entry_scene_stale');
  assert.equal(result.dispatched, 2, '已真实发出 2 次调用，不能虚报零次');
  assert.equal(f.calls.length, 2, '作废后不得再发后续人或第二拍');
  assert.equal(JSON.stringify(result).includes('迟到的候选不得返回或转送'), false, '迟到结果不得展示/转送/留用');
  assert.equal(Object.hasOwn(result, 'rows'), false);
  assert.equal(Object.hasOwn(result, 'retainable'), false);
  assertEntryFailureShape(result);

  const respond = await f.host.call(E, { action: 'respond', selected: [], deliveries: [] }, f.agent);
  assert.equal(respond.ok, false);
  assert.equal(f.calls.length, 2, '旧结果作废后不能借 respond 再开第二拍');
  const again = await f.host.call(E, { action: 'rehearse' }, f.agent);
  assert.equal(again.ok, false);
  assert.equal(f.calls.length, 2);
});

test('R1-1 同路径换宿主工作区登记身份：旧确认失效，新登记重新确认后可派发', async t => {
  const f = await fixture(t);
  await writeSource(f);
  f.host.answer({ selected: [CONFIRM_READ] });
  f.host.answer({ selected: [CONFIRM_BRIEF] });
  assert.equal((await f.host.call(E, simpleBrief(), f.agent)).ok, true);
  const oldId = await f.backend.workspaceIdOf(f.root);
  assert.equal(typeof oldId, 'string');
  const asksBefore = f.host.asks.length;

  await f.backend.dropWorkspaceAt(f.root);
  assert.equal(await f.backend.workspaceIdOf(f.root), undefined);
  const lost = await f.host.call(E, { action: 'rehearse' }, f.agent);
  assert.equal(lost.ok, false, JSON.stringify(lost));
  assert.equal(lost.code, 'entry_scene_stale');
  assert.equal(f.calls.length, 0, '宿工作区登记身份换了，旧确认不得派演员');
  assert.equal(f.host.asks.length, asksBefore, '旧确认失效时不得静默重问或改派');
  const newId = await f.backend.workspaceIdOf(f.root);
  assert.equal(typeof newId, 'string');
  assert.notEqual(newId, oldId, '同路径、同一物理目录但登记 ID 已换');

  // 新登记身份下重新取得作者确认，正常派发（不是一刀切关闭正常开书）。
  f.host.answer({ selected: [CONFIRM_READ] });
  f.host.answer({ selected: [CONFIRM_BRIEF] });
  const reproposed = await f.host.call(E, simpleBrief(), f.agent);
  assert.equal(reproposed.ok, true, JSON.stringify(reproposed));
  f.host.answer({ selected: [CONFIRM_ACTORS] });
  const rehearsed = await f.host.call(E, { action: 'rehearse' }, f.agent);
  assert.equal(rehearsed.ok, true, JSON.stringify(rehearsed));
  assert.equal(f.calls.length, 2);
});

test('R1-2 Markdown 先问只读、拒答零读取、同意后才读；同引文不同 role 与口头相反提案可辨', async t => {
  const f = await fixture(t);
  await writeSource(f);
  const reads = [];
  const timeline = [];
  const fsService = f.host.services.get('fs');
  const originalReadText = fsService.readText.bind(fsService);
  fsService.readText = async (target, signal) => { reads.push(target.targetKey); timeline.push('read'); return originalReadText(target, signal); };
  const originalAnswer = f.host.answer.bind(f.host);
  f.host.answer = (value) => originalAnswer(value !== null && typeof value === 'object' && typeof value !== 'function' && value.selected?.[0] === CONFIRM_READ
    ? { selected: [CONFIRM_READ] }
    : value);

  // 1) 拒答只读权限：从未 readText，也未问提案。
  f.host.answer({ selected: [CANCEL] });
  const declined = await f.host.call(E, simpleBrief(), f.agent);
  assert.equal(declined.ok, false);
  assert.equal(declined.code, 'entry_scene_declined');
  assert.equal(reads.length, 0, '未获读取许可不得先取正文');
  assert.equal(f.host.asks.length, 1);
  const readAsk = f.host.asks[0].questions[0];
  assert.equal(readAsk.id, READ);
  assert.equal(readAsk.question.includes('只读'), true);
  assert.deepEqual(labelsOf(readAsk), [CONFIRM_READ, CANCEL]);
  const readText = `${readAsk.question}\n${readAsk.detail ?? ''}`;
  assert.equal(readText.includes('赵四欠钱六五两。'), false, '读权限题不得含正文/引文');
  assert.equal(readText.includes('SECRET_NOT_IN_BRIEF'), false);
  assert.equal(readText.includes('sha256:'), false, '读前未知 revision，不得伪造');
  assert.match(readText, /尚未读取/u);
  assert.match(readText, /选读.*采用.*演员试演.*保存|选读.*不等于/su);

  // 2) Q1：fixed obligation role=debtor；顺序必须是 ask-read → read → ask-brief。
  const q1 = mdQuoteBrief('debtor', '赵四欠钱六五两。');
  f.host.answer(request => { timeline.push(`ask:${request.questions[0].id}`); return { selected: [CONFIRM_READ] }; });
  f.host.answer(request => { timeline.push(`ask:${request.questions[0].id}`); return { selected: [CONFIRM_BRIEF] }; });
  const first = await f.host.call(E, q1, f.agent);
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.deepEqual(timeline.slice(0, 4), ['ask:entry-scene-read', 'read', 'ask:entry-scene-brief', 'read']);
  assert.equal(f.host.asks.length, 3);
  const briefQ1 = f.host.asks[2].questions[0];
  assert.equal(briefQ1.id, BRIEF);
  const detail1 = briefQ1.detail ?? '';
  for (const token of [MD, '赵四欠钱六五两。', 'debtor', 'debtor（欠款人', 'debt（欠付）', '钱六', 'open', '已定 1', '主笔提议 1', '未知 1']) {
    assert.ok(detail1.includes(token), `Q1 detail 应含 ${token}`);
  }
  assert.match(detail1, /引文存在≠推断成立/u);
  assert.equal(detail1.includes('SECRET_NOT_IN_BRIEF'), false, '不得把整个来源/未列入资料塞进确认题');
  assert.equal(f.calls.length, 0);

  // 3) Q2：同一句逐字引文，但 text 与 role 被盗改为 creditor——详情必须不同、看得见差异。
  const q2 = mdQuoteBrief('creditor', '钱六欠赵四五两。');
  f.host.answer({ selected: [CONFIRM_READ] });
  f.host.answer({ selected: [CONFIRM_BRIEF] });
  const second = await f.host.call(E, q2, f.agent);
  assert.equal(second.ok, true, JSON.stringify(second));
  const briefQ2 = f.host.asks.at(-1).questions[0];
  const detail2 = briefQ2.detail ?? '';
  assert.notEqual(detail1, detail2, '同引文不同 role 的两次确认详情必须可辨');
  assert.ok(detail2.includes('钱六欠赵四五两。'), 'Q2 必须展示实际要采用 text');
  assert.ok(detail2.includes('creditor'), 'Q2 必须展示实际 role=creditor');
  assert.ok(detail2.includes('欠款人') === false, 'Q2 不应把 debtor 的中文标签显示出来');
  assert.ok(detail1.includes('钱六欠赵四五两。') === false);
  assert.ok(detail1.includes('creditor') === false);

  // 4) Q3/Q4 口头提案仅 开店→收店：两次 brief detail 必须不同且都能看清拟采用说法。
  const oral = doing => ({
    action: 'propose',
    owner: '作者', cutoff: '第一拍之前', at: '傍晚', place: '街口', protagonist: '赵四',
    locked: [], reserved: [],
    people: [{ name: '赵四', life: [{ kind: 'doing', basis: 'proposal', text: doing }] }],
  });
  f.host.answer({ selected: [CONFIRM_BRIEF] });
  const shopA = await f.host.call(E, oral('准备开店。'), f.agent);
  assert.equal(shopA.ok, true, JSON.stringify(shopA));
  const qA = f.host.asks.at(-1).questions[0];
  f.host.answer({ selected: [CONFIRM_BRIEF] });
  const shopB = await f.host.call(E, oral('准备收店。'), f.agent);
  assert.equal(shopB.ok, true, JSON.stringify(shopB));
  const qB = f.host.asks.at(-1).questions[0];
  assert.notEqual(qA.detail, qB.detail, '口头 准备开店/准备收店 两次确认详情必须可辨');
  assert.ok(qA.detail.includes('准备开店。'));
  assert.ok(qB.detail.includes('准备收店。'));
  assert.equal(qA.detail.includes('准备收店。'), false);
  assert.equal(qB.detail.includes('准备开店。'), false);
  assert.ok(qA.detail.includes('口头'));
  assert.ok(qA.detail.includes('不是既有史实'));
  assert.ok(qA.detail.includes('仅限本场'));
});

function mdQuoteBrief(role, text) {
  return {
    action: 'propose',
    sourcePath: MD,
    owner: '作者',
    cutoff: '第一拍之前',
    at: '傍晚掌灯前',
    place: '内柜',
    protagonist: '赵四',
    locked: [],
    reserved: [],
    people: [
      {
        name: '赵四',
        life: [
          {
            kind: 'obligation', basis: 'fixed', quote: '赵四欠钱六五两。', text,
            debtKind: 'debt', role, counterparty: '钱六', status: 'open',
          },
          { kind: 'unknown', basis: 'unknown', text: '钱六为何来讨债。' },
        ],
      },
      { name: '钱六', life: [{ kind: 'history', basis: 'proposal', text: '在巷口做小买卖。' }] },
    ],
  };
}

function m1Brief() {
  return {
    action: 'propose',
    owner: '作者', cutoff: '第一拍之前', at: '掌灯前', place: '内柜', protagonist: '赵四',
    locked: [], reserved: [],
    people: [
      { name: '赵四', life: [{ kind: 'doing', basis: 'fixed', text: '在内柜里摊着账册算账。' }] },
      { name: '钱六', life: [{ kind: 'doing', basis: 'fixed', text: '在柜前拨算盘。' }] },
      { name: '孙八', life: [{ kind: 'doing', basis: 'fixed', text: '在门边歇脚。' }] },
    ],
    reach: [
      { from: '赵四', to: '孙八', sight: false, hearing: 'none' },
    ],
  };
}

const M1_ACTION = '从内柜出去，把门从外面关上。';

test('R1-3 明确场面变化改变第二拍各人最终请求：位置/此刻/当初/在场/注意/听见/认出分开', async t => {
  const f = await fixture(t);
  f.installActors((packet, call) => {
    if (call.n <= 3) {
      if (packet.actor === '赵四') return { outcome: 'act', text: M1_ACTION };
      return { outcome: 'silent', text: '' };
    }
    return { outcome: 'silent', text: '' };
  });
  f.host.answer({ selected: [CONFIRM_BRIEF] });
  assert.equal((await f.host.call(E, m1Brief(), f.agent)).ok, true);
  f.host.answer({ selected: [CONFIRM_ACTORS] });
  const first = await f.host.call(E, { action: 'rehearse' }, f.agent);
  assert.equal(first.ok, true, JSON.stringify(first));
  const zhaoRow = first.rows.find(row => row.actor === '赵四');
  assert.equal(zhaoRow.outcome, 'act');
  assert.equal(f.calls.length, 3);

  const second = await f.host.call(E, {
    action: 'respond',
    selected: [zhaoRow.ref],
    deliveries: [
      { ref: zhaoRow.ref, to: '钱六', channel: 'saw', fragment: M1_ACTION, recognized: true },
    ],
    changes: [{
      ref: zhaoRow.ref, actor: '赵四', location: '门外', doing: null,
      noticedBy: ['钱六'],
      reach: [
        { from: '赵四', to: '钱六', sight: false, hearing: 'partial' },
        { from: '钱六', to: '赵四', sight: false, hearing: 'partial' },
        { from: '赵四', to: '孙八', sight: false, hearing: 'none' },
        { from: '孙八', to: '赵四', sight: false, hearing: 'none' },
      ],
    }],
  }, f.agent);
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.equal(second.dispatched, 6, '两拍共 6 次真实调用要如实计数');
  assert.equal(f.calls.length, 6);

  const secondCalls = f.calls.slice(3);
  assert.deepEqual(secondCalls.map(call => call.actor), ['赵四', '钱六', '孙八']);
  const byName = new Map(secondCalls.map(call => [call.actor, call]));
  const z2 = byName.get('赵四').packet;
  const q2 = byName.get('钱六').packet;
  const s2 = byName.get('孙八').packet;

  // 甲：位置已到门外；此刻不再是在内柜算账；当初仍留在 entryLife.doing；自己的动作 is did。
  assert.equal(z2.situation.location, '门外');
  assert.equal(Object.hasOwn(z2.situation, 'doing'), false, '位置改变且 doing=null，不得继续用旧算账当此刻');
  assert.equal(JSON.stringify(z2.entryLife.doing).includes('摊着账册算账'), true, '当初在做什么仍可保留');
  assert.deepEqual(z2.ownOutward.items.find(item => item.kind === 'did'), { kind: 'did', text: M1_ACTION });
  assert.ok(z2.situation.noticedChanges.some(item => item.actor === '赵四' && item.from === '内柜' && item.to === '门外'));
  assert.ok(z2.situation.audible.includes('钱六'), '钱六→赵四 hearing=partial，门外仍听得见');
  assert.equal(z2.situation.audible.includes('孙八'), false);

  // 乙亲见：perceived saw 保留并认出赵四；present 不再列赵四；注意到变化；门外仍可听见赵四。
  assert.deepEqual(q2.perceived, [{ channel: 'saw', fragment: M1_ACTION, recognizedFrom: '赵四' }]);
  assert.equal(q2.situation.present.includes('赵四'), false, '乙亲见甲离开，不得再把甲列在眼前');
  assert.ok(q2.situation.noticedChanges.some(item => item.actor === '赵四' && item.from === '内柜' && item.to === '门外'));
  assert.ok(q2.situation.audible.includes('赵四'));
  assert.equal(q2.situation.location, '内柜');

  // 丙没注意：没有任何 saw/离开信息，不补全、不更新 present；仍按原 reach 可听见钱六。
  assert.deepEqual(s2.perceived, []);
  assert.equal(s2.situation.present.includes('赵四'), false);
  assert.equal(Object.hasOwn(s2.situation, 'noticedChanges'), false);
  assert.equal(byName.get('孙八').prompt.includes(M1_ACTION), false, '没注意的丙不得得到离开动作');
  assert.equal(byName.get('孙八').prompt.includes('门外'), false, '不得替丙补全甲已到门外');
  assert.ok(s2.situation.audible.includes('钱六'));
  assert.equal(s2.situation.audible.includes('赵四'), false);

  // 两拍已满，不能再派。
  const again = await f.host.call(E, { action: 'respond', selected: [], deliveries: [] }, f.agent);
  assert.equal(again.ok, false);
  assert.equal(f.calls.length, 6);
});

test('R1-4 保留谜底与 unknown 同文被拒；未决问题、传闻留在本人完整请求；unknown doing 不冒充此刻', async t => {
  const f = await fixture(t);
  f.installActors(() => ({ outcome: 'silent', text: '' }));
  const secret = '当票藏在夹墙里·未告知37';
  const leak = {
    action: 'propose',
    owner: '作者', cutoff: '第一拍前', at: '傍晚', place: '当铺', protagonist: '赵四',
    locked: [], reserved: [secret],
    people: [
      { name: '赵四', life: [{ kind: 'unknown', basis: 'unknown', text: secret }] },
      { name: '钱六', life: [{ kind: 'history', basis: 'proposal', text: '在柜台后站着。' }] },
    ],
  };
  const rejected = await f.host.call(E, leak, f.agent);
  assert.equal(rejected.ok, false, JSON.stringify(rejected));
  assert.ok(['entry_scene_conflict', 'entry_scene_invalid'].includes(rejected.code), rejected.code);
  assert.equal(f.host.asks.length, 0, '明示冲突应在向作者提问前被拒');
  assert.equal(f.calls.length, 0);
  assert.equal(JSON.stringify(rejected).includes(secret), false, '失败回执不得回显保留谜底');

  const fixed = {
    action: 'propose',
    owner: '作者', cutoff: '第一拍前', at: '傍晚', place: '当铺', protagonist: '赵四',
    locked: [], reserved: [secret],
    people: [
      {
        name: '赵四',
        life: [
          { kind: 'doing', basis: 'unknown', text: '尚不确定的取物动作19' },
          { kind: 'unknown', basis: 'unknown', text: '当票到底藏在哪，他也说不清。' },
          { kind: 'saying', basis: 'rumor', heard: 'half', origin: 'in-world', sourceKnown: false, meaningKnown: false, belief: 'unknown', text: '只闻街坊半句“夹墙”。' },
        ],
      },
      { name: '钱六', life: [{ kind: 'history', basis: 'proposal', text: '在柜台后站着。' }] },
    ],
  };
  f.host.answer({ selected: [CONFIRM_BRIEF] });
  const proposed = await f.host.call(E, fixed, f.agent);
  assert.equal(proposed.ok, true, JSON.stringify(proposed));
  f.host.answer({ selected: [CONFIRM_ACTORS] });
  const first = await f.host.call(E, { action: 'rehearse' }, f.agent);
  assert.equal(first.ok, true, JSON.stringify(first));
  const byName = new Map(f.calls.map(call => [call.actor, call]));
  const zhao = byName.get('赵四');
  const qian = byName.get('钱六');

  assert.equal(zhao.packet.situation.doing, undefined, 'basis=unknown 的 doing 不能进入无条件的 situation.doing');
  assert.deepEqual(zhao.packet.entryLife.doing, [{ text: '尚不确定的取物动作19', basis: 'unknown' }]);
  assert.ok(zhao.packet.entryLife.unknowns.includes('当票到底藏在哪，他也说不清。'), '未决问题保留给本人');
  assert.ok(zhao.packet.entryLife.sayings.some(item => item.text.includes('夹墙') && item.heard === 'half'), '正当听闻/家里话保留');
  assert.ok(zhao.prompt.includes('当票到底藏在哪'), '完整请求含本人可知问题');
  assert.equal(JSON.stringify(zhao.packet).includes(secret), false);
  assert.equal(JSON.stringify(qian.packet).includes('当票到底藏在哪'), false, '持有人范围：别人的疑惑不得进本包');
  assert.equal(JSON.stringify(qian.packet).includes('夹墙'), false);
  assert.equal(JSON.stringify(zhao.packet).includes('在柜台后站着'), false, '不得投别人的私事');
});

test('R1-5 普通入口首章试演全程无书位/第0章，同一首章仍能走原 prepare/review/preview', async t => {
  const f = await fixture(t);
  await writeSource(f);
  const before = await readdir(f.root);
  f.host.answer({ selected: [CONFIRM_READ] });
  f.host.answer({ selected: [CONFIRM_BRIEF] });
  const proposed = await f.host.call(E, simpleBrief(), f.agent);
  assert.equal(proposed.ok, true, JSON.stringify(proposed));
  assert.equal(proposed.mode, 'opening');
  assert.equal(f.backend.rowsOf(P).size, 0, 'propose 不得建书位');
  f.host.answer({ selected: [CONFIRM_ACTORS] });
  const first = await f.host.call(E, { action: 'rehearse' }, f.agent);
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(f.backend.rowsOf(P).size, 0, 'rehearse 不得建书位');
  assert.equal((await readdir(f.root)).sort().join('|'), before.sort().join('|'), '试演不得写任何文件');
  // 演员包不包含任何伪造章节/审阅/卡片/selected 凭据。
  for (const call of f.calls) {
    const raw = JSON.stringify(call.packet);
    assert.equal(raw.includes('"selected"'), false, '不得把假 selected 凭据投给演员');
    assert.equal(raw.includes('"draft"'), false);
    assert.equal(raw.includes('"review"'), false);
    assert.equal(raw.includes('"order":0'), false);
    assert.equal(raw.includes('第000章'), false);
  }
  const row = first.rows.find(item => item.state === 'candidate');
  if (row !== undefined) {
    const second = await f.host.call(E, { action: 'respond', selected: [row.ref], deliveries: [] }, f.agent);
    assert.equal(second.ok, true, JSON.stringify(second));
  }
  assert.equal(f.backend.rowsOf(P).size, 0, '两拍试演后仍不建书位');

  // 同版完整首章仍走原 prepare/review/preview；不额外问作者。
  const asksBefore = f.host.asks.length;
  const text = '首章：他没有照候选写，只是收好了账册。\n';
  const prepared = await f.host.call(O, { action: 'prepare', chapterTitle: '算账', text }, f.agent);
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  const reviewed = await f.host.call(O, {
    action: 'review', draftId: prepared.draftId, revision: prepared.revision,
    verdict: 'pass', summary: '已读这一版。', findings: [],
  }, f.agent);
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  const previewed = await f.host.call(O, { action: 'preview', draftId: prepared.draftId, revision: prepared.revision }, f.agent);
  assert.equal(previewed.ok, true, JSON.stringify(previewed));
  assert.equal(previewed.text, text);
  assert.equal(f.host.asks.length, asksBefore, '首章 prepare/review/preview 不额外问作者');
  assert.equal(f.backend.rowsOf(P).size, 0, '预览完仍不建书位');
});

// 确保未使用的导入不误导读者：这里只读文件核对普通首章交付仍不写盘。
test('R1-5 首章 preview 后仍只读：来源文件未变、没有新增章节文件', async t => {
  const f = await fixture(t);
  await writeSource(f);
  f.host.answer({ selected: [CONFIRM_READ] });
  f.host.answer({ selected: [CONFIRM_BRIEF] });
  assert.equal((await f.host.call(E, simpleBrief(), f.agent)).ok, true);
  const before = (await readdir(f.root)).sort();
  const text = '未保存的首章文本。\n';
  const prepared = await f.host.call(O, { action: 'prepare', chapterTitle: '雨夜', text }, f.agent);
  assert.equal(prepared.ok, true);
  await f.host.call(O, { action: 'review', draftId: prepared.draftId, revision: prepared.revision, verdict: 'pass', summary: '已读。', findings: [] }, f.agent);
  assert.equal((await f.host.call(O, { action: 'preview', draftId: prepared.draftId, revision: prepared.revision }, f.agent)).ok, true);
  assert.deepEqual((await readdir(f.root)).sort(), before);
  assert.equal(await readFile(join(f.root, MD), 'utf8').then(t => t.includes('SECRET_NOT_IN_BRIEF')), true);
});
