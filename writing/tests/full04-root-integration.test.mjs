// 全线 04 主控综合验收：全部走真实公开入口与离线合成替身，不读任务包或真实作品。
// 覆盖 A 的全字段 start、B 的缺句拒绝与放弃保留、C 的误送提议拒绝及一次性、综合续读单选路径。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { markActorObserved } from '../dist/adapters/desktop/actor-binding.js';
import { actorPresetDocument } from './support/fake-native-host.mjs';
import {
  ANSWERS, NORMAL, QUESTIONS, createBook, rememberFirst, serializeTable, sha,
} from './support/continuity-harness.mjs';

const ENTRY = 'writing_entry_scene';
const CHAPTER = 'writing_trial_chapter';
const PROGRESS = 'writing_trial_progress';
const ENTRY_BRIEF_ID = 'entry-scene-brief';
const ENTRY_ACTORS_ID = 'entry-scene-actors';
const CONFIRM_BRIEF = '使用本场开场提案';
const CONFIRM_ACTORS = '允许本场试演';
const CONFIG = { ...NORMAL, entryScene: true };
const REVIEW = { verdict: 'pass', summary: '已与这一版原文逐字核对。', findings: [] };
const MISSING_RETAIN_MESSAGE =
  '本稿找不到要保留的原句、同刻动作或已核实的实收片段（retain 引用的片段至少有一项未命中）；未冻结候选。'
  + '若主笔决定不再保留该项，可把对应 ref 从 retain 去掉后，用同一正文重新 freeze，不必改回原句；'
  + '系统不会自动删改 retain 或正文。';

const A1 = Object.freeze({
  action: 'start',
  chapterTitle: '',
  deliveries: [],
  draftId: '',
  findings: [],
  projectDir: '',
  retain: [],
  selected: [],
  summary: '',
  text: '',
  verdict: 'pass',
});

const C1 = '先把伞收了。';
const C2 = '今天不出摊了。';
const C3 = '车钱还没结。';
const PEOPLE = ['吉顺', '冬儿', '陆婶'];

function take(result, label = '结果') {
  assert.equal(result?.ok, true, `${label} 应成功：${JSON.stringify(result)}`);
  return result;
}

function fail(result, label = '结果') {
  assert.equal(result?.ok, false, `${label} 应失败：${JSON.stringify(result)}`);
  assert.equal(typeof result.code, 'string');
  assert.equal(typeof result.message, 'string');
  assert.ok(result.message.length > 0);
  return result;
}

function deepFreezeValue(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Reflect.ownKeys(value)) deepFreezeValue(value[key]);
  }
  return value;
}

/** 严格宿主形状：普通可枚举数据键、无 Symbol/不可枚举/访问器/toJSON/异常原型/共享引用，JSON 往返无损。 */
function assertLosslessResult(value, label = 'result') {
  const seen = new Set();
  const walk = (node, where) => {
    if (node === null || typeof node === 'string' || typeof node === 'boolean') return;
    if (typeof node === 'number') {
      assert.ok(Number.isFinite(node), `${label} ${where}: 非有限数字`);
      return;
    }
    assert.equal(typeof node, 'object', `${label} ${where}: 非 JSON 值 ${typeof node}`);
    assert.equal(seen.has(node), false, `${label} ${where}: 共享引用或循环`);
    seen.add(node);
    if (Array.isArray(node)) {
      assert.equal(Object.getPrototypeOf(node), Array.prototype, `${label} ${where}: 数组原型异常`);
      const keys = Reflect.ownKeys(node);
      const expected = new Set(['length', ...Array.from({ length: node.length }, (_, i) => String(i))]);
      assert.equal(keys.length, expected.size, `${label} ${where}: 数组键集合不无损`);
      for (const key of keys) {
        assert.equal(typeof key, 'string', `${label} ${where}: 数组不应有 Symbol 键`);
        assert.ok(expected.has(key), `${label} ${where}: 数组有多余键 ${key}`);
        const descriptor = Object.getOwnPropertyDescriptor(node, key);
        assert.ok(descriptor !== undefined && 'value' in descriptor, `${label} ${where}.${key}: 必须是数据属性`);
        if (key === 'length') {
          assert.equal(descriptor.enumerable, false, `${label} ${where}.length 应为数组内建非枚举`);
          assert.equal(descriptor.value, node.length);
        } else {
          assert.equal(descriptor.enumerable, true, `${label} ${where}[${key}]: 必须可枚举`);
          walk(descriptor.value, `${where}[${key}]`);
        }
      }
      return;
    }
    assert.equal(Object.getPrototypeOf(node), Object.prototype, `${label} ${where}: 非普通对象原型`);
    assert.equal(typeof node.toJSON, 'undefined', `${label} ${where}: 不得有 toJSON`);
    for (const key of Reflect.ownKeys(node)) {
      assert.equal(typeof key, 'string', `${label} ${where}: 不得有 Symbol 键 ${String(key)}`);
      const descriptor = Object.getOwnPropertyDescriptor(node, key);
      assert.ok(descriptor !== undefined && 'value' in descriptor
        && descriptor.get === undefined && descriptor.set === undefined,
      `${label} ${where}.${key}: 必须是可枚举数据属性，不得是访问器`);
      assert.equal(descriptor.enumerable, true, `${label} ${where}.${key}: 必须可枚举`);
      walk(descriptor.value, `${where}.${key}`);
    }
  };
  walk(value, label);
  const roundtrip = JSON.parse(JSON.stringify(value));
  assert.deepStrictEqual(roundtrip, value, `${label}: JSON 往返不无损`);
}

function renderDetached(f, tool, args, result, label) {
  assertLosslessResult(result, label);
  const detached = deepFreezeValue(JSON.parse(JSON.stringify(result)));
  assert.equal(Object.isFrozen(detached), true, `${label}: 分离副本应深冻结`);
  const original = f.fx.render(tool, args, result);
  const fromFrozenCopy = f.fx.render(tool, args, detached);
  assert.equal(fromFrozenCopy, original, `${label}: 分离深冻结副本 render 应与原件一致`);
  return original;
}

function wrapped(fx, text) {
  const agent = fx.agent('s1', fx.root);
  agent.session.requestHeader = () => ({ config: { provider: 'test', model: 'stub' } });
  agent.options = { provider: 'test', model: 'stub' };
  const call = (name, args) => fx.host.call(name, args, agent);
  return {
    fx,
    agent,
    root: fx.root,
    first: text,
    call,
    chapter: (action, args = {}) => call(CHAPTER, { action, ...args }),
    progress: (action, args = {}) => call(PROGRESS, { action, ...args }),
    entry: (action, args = {}) => call(ENTRY, { action, ...args }),
    opening: (action, args = {}) => call('writing_opening_trial', { action, ...args }),
  };
}

async function newBook(t, text) {
  const fx = await createBook(t, { config: CONFIG });
  fx.first = text;
  const f = wrapped(fx, text);
  await rememberFirst(fx, { text, chapterTitle: '第一章 雨前' });
  return f;
}

function snapshot(f) {
  return {
    table: JSON.stringify(serializeTable(f.fx.backend)),
    progressRows: f.fx.backend.rowsOf(PROGRESS).size,
    asks: f.fx.host.asks.length,
    cards: f.fx.chapterCards().length,
  };
}

function assertHeld(before, after, label) {
  assert.equal(after.table, before.table, `${label}: 替身存储表不得变化`);
  assert.equal(after.progressRows, before.progressRows, `${label}: 进度行数不得变化`);
  assert.equal(after.asks, before.asks, `${label}: 不得新增作者提问`);
  assert.equal(after.cards, before.cards, `${label}: 不得生成展示卡`);
}

function oralBrief(at = '第二章开场前一刻') {
  return {
    owner: '合成作者',
    cutoff: '第一章之后、第二章之前',
    at,
    place: '旧码头',
    protagonist: '吉顺',
    locked: ['合成约束：只在旧码头'],
    reserved: ['合成保留：不揭晓'],
    people: PEOPLE.map(name => ({
      name,
      life: [{ kind: 'history', basis: 'proposal', text: `${name}的合成入场前经历。` }],
    })),
  };
}

function installActors(f, table) {
  const calls = [];
  const counts = new Map();
  f.fx.host.services.set('agentPresets', {
    resolve: async id => ({ id }),
    readDocument: async id => ({ agentPreset: id, content: actorPresetDocument() }),
    register: async () => async () => {},
  });
  f.fx.host.services.set('llm', { resolveCallConfig: async config => ({ ...config }) });
  f.fx.host.services.set('subagents', {
    getProvider: name => name === 'spawn' ? {
      name,
      inheritsParentContext: false,
      capabilities: { agentOptions: true, agentPreset: true, outputSchema: true, depthLimit: true },
    } : undefined,
    async startActivation(spec) {
      const prompt = spec.prompt[0].text;
      let packet = {};
      try { packet = JSON.parse(prompt.slice(prompt.indexOf('{'))); } catch { /* 只读诊断 */ }
      const beat = (counts.get(packet.actor) ?? 0) + 1;
      counts.set(packet.actor, beat);
      const record = { actor: packet.actor, beat, packet, prompt };
      calls.push(record);
      markActorObserved(spec.childId, ['structured_output']);
      const slots = table[record.actor];
      const slot = (Array.isArray(slots) ? slots[beat - 1] : slots) ?? { outcome: 'silent', text: '' };
      const structured = slot.silent === true
        ? { outcome: 'silent', text: '' }
        : {
          outcome: slot.outcome,
          text: slot.text ?? '',
          ...(slot.actionText === undefined ? {} : { actionText: slot.actionText }),
          ...(slot.privateNote === undefined ? {} : { privateNote: slot.privateNote }),
        };
      return {
        childId: spec.childId,
        name: 'actor-child',
        messageId: `M${calls.length}`,
        result: Promise.resolve({ stopReason: 'completed', structured }),
        async dispose() {},
      };
    },
  });
  return calls;
}

async function proposeAndRehearse(f, actors, brief) {
  f.fx.answer(ENTRY_BRIEF_ID, CONFIRM_BRIEF);
  const proposed = take(await f.entry('propose', brief), 'propose');
  assert.equal(proposed.mode, 'continuation');
  assert.equal(proposed.peopleCount, PEOPLE.length);
  f.fx.answer(ENTRY_ACTORS_ID, CONFIRM_ACTORS);
  const first = take(await f.entry('rehearse', {}), 'rehearse');
  assert.equal(actors.length, 3, '第一拍每人恰一次');
  return { proposed, first };
}

function refOf(rows, actor) {
  const row = rows.find(item => item.actor === actor);
  assert.ok(row, `应有 ${actor} 的公开行`);
  assert.equal(row.state, 'candidate');
  assert.equal(typeof row.ref, 'string');
  return row.ref;
}

/* -------------------------------------------------------------------------- */
/* R04-01 A 全字段 start 与最小请求同接点等效；A2 严格拒绝无副作用             */
/* -------------------------------------------------------------------------- */

test('R04-01 A1 全字段 start 与 minimal 同接点等效；A2 拒绝无副作用且不污染书位', async t => {
  const first = `首章_A04_${randomUUID()}。\n\n完整首章。\n`;
  const f = await newBook(t, first);
  const before = snapshot(f);
  assert.equal(before.progressRows, 1);
  assert.equal(before.cards, 0);

  const minimal = take(await f.chapter('start'), 'minimal start');
  assert.equal(minimal.order, 1);
  assert.equal(minimal.nextOrder, 2);
  assert.equal(minimal.text, first);
  assert.equal(minimal.revision, sha(first));
  assertHeld(before, snapshot(f), 'minimal start');

  const full = take(await f.call(CHAPTER, structuredClone(A1)), 'A1 start');
  assert.deepEqual(full, minimal, 'A1 完整空模板与 minimal 必须读回相同正文、版本、章号');
  assertHeld(before, snapshot(f), 'A1 start');
  assert.equal(f.fx.chapterCards().length, 0, '两次 start 都不得生成候选或展示卡');
  assert.equal(f.fx.host.asks.length, before.asks, '两次 start 都不得发问');
  const rendered = f.fx.render(CHAPTER, { action: 'start' }, full);
  assert.ok(rendered.includes(first), 'start 真实渲染必须带当前已选原文');
  assert.ok(rendered.includes('下一章号 2'), 'start 真实渲染必须带下一章号');

  // 同 callId：同 A1 重放读回；换成 minimal 必须 conflict，不能冒充同一请求。
  const definition = f.fx.host.registered.get(CHAPTER);
  const exec = callId => ({
    agent: f.agent, signal: new AbortController().signal, callId, log: { turn: 1, step: 1 },
  });
  const replay = take(await definition.execute(structuredClone(A1), exec('root-A1-replay')), 'A1 重放');
  assert.deepEqual(replay, full);
  const swapped = fail(await definition.execute({ action: 'start' }, exec('root-A1-replay')), '同 ID 换 minimal');
  assert.equal(swapped.code, 'trial_progress_conflict');

  // A2：所有被拒形状在打开存储、提问、派发前失败，且无一条被当空占位。
  const rejectedShapes = [
    { action: 'start', verdict: 'pass' },
    { ...structuredClone(A1), text: '替换上一章' },
    { ...structuredClone(A1), verdict: 'blocked' },
    { ...structuredClone(A1), retain: null },
    { ...structuredClone(A1), summary: ' ' },
    { ...structuredClone(A1), findings: undefined },
    { ...structuredClone(A1), draftId: 'not-a-host-id' },
    { ...structuredClone(A1), confirmed: true },
    { ...structuredClone(A1), selected: ['not-a-host-id'] },
    { ...structuredClone(A1), projectDir: '../other' },
    { action: 'freeze', chapterTitle: '旁页', text: '合成稿。', verdict: 'pass' },
    { action: 'choose', draftId: 'not-a-choice' },
  ];
  for (const args of rejectedShapes) {
    const beforeReject = snapshot(f);
    let threw = false;
    let value;
    try { value = await f.call(CHAPTER, args); } catch (error) {
      threw = error?.name === 'ToolArgsError';
    }
    assert.ok(threw || value?.ok === false, `A2 形状必须拒绝：${JSON.stringify(args)}`);
    assertHeld(beforeReject, snapshot(f), 'A2 拒绝');
    assert.equal(f.fx.chapterCards().length, 0);
  }

  // 拒绝不污染：随后 minimal 与 A1 仍读回同一首章。
  const again = take(await f.chapter('start'), '拒绝后 minimal');
  assert.equal(again.text, first);
  assert.equal(again.revision, sha(first));
  assert.deepEqual(again, minimal);
  assert.deepEqual(take(await f.call(CHAPTER, structuredClone(A1)), '拒绝后 A1'), minimal);
});

/* -------------------------------------------------------------------------- */
/* R04-02 主控综合单一路径                                                      */
/* -------------------------------------------------------------------------- */

test('R04-02 综合单一路径：首稿同版展示→选版→A1 start→试演→第二拍→保留/舍弃→续章展示→作者单选→再读', async t => {
  const stamp = randomUUID();
  const first = `第一章 雨前_${stamp}。\n\n旧码头还没有钟声。\n`;
  const f = await newBook(t, first);
  const beforeStart = snapshot(f);
  const opened = f.fx.trace().filter(row => row.name === 'writing_opening_trial');
  assert.ok(
    opened.some(row => row.args?.action === 'review' && row.isError === false),
    '首稿须真实审读',
  );
  assert.ok(opened.some(row => row.args?.action === 'preview' && row.isError === false), '首稿须同版展示');
  assert.equal(f.fx.host.asks.length, 1, '首章只问过一次作者是否记住');

  const start1 = take(await f.call(CHAPTER, structuredClone(A1)), 'A1 start');
  assert.equal(start1.order, 1);
  assert.equal(start1.nextOrder, 2);
  assert.equal(start1.text, first);
  assert.equal(start1.revision, sha(first));
  assertHeld(beforeStart, snapshot(f), 'A1 start');

  const actors = installActors(f, {
    吉顺: [
      { outcome: 'speak', text: C1, privateNote: 'ROOT_PRIVATE_吉顺' },
      { outcome: 'silent', text: '' },
    ],
    冬儿: [
      { outcome: 'propose', text: C2, privateNote: 'ROOT_PRIVATE_冬儿' },
      { outcome: 'silent', text: '' },
    ],
    陆婶: [
      { outcome: 'speak', text: C3, privateNote: 'ROOT_PRIVATE_陆婶' },
      { outcome: 'silent', text: '' },
    ],
  });
  const { first: firstBeat } = await proposeAndRehearse(f, actors, oralBrief());
  assert.equal(actors.length, 3);
  assert.deepEqual(firstBeat.rows.map(row => row.outcome), ['speak', 'propose', 'speak']);
  assert.equal(firstBeat.retainable.length, 0, '第一拍不存在可保留 ref');
  assert.deepEqual(firstBeat.retainable, []);
  const firstRender = f.fx.render(ENTRY, { action: 'rehearse' }, firstBeat);
  assert.match(firstRender, /第二拍转送参考/u);
  assert.match(firstRender, /仅提议/u);
  assert.match(firstRender, /不能按 heard/u);
  const seenJson = JSON.stringify(firstBeat);
  for (const secret of ['ROOT_PRIVATE_吉顺', 'ROOT_PRIVATE_冬儿', 'ROOT_PRIVATE_陆婶']) {
    assert.equal(seenJson.includes(secret), false, `第一拍回执不得泄漏 ${secret}`);
    assert.equal(firstRender.includes(secret), false, `第一拍渲染不得泄漏 ${secret}`);
  }
  const hintOf = actor => firstBeat.forwarding.find(item => item.actor === actor);
  assert.deepEqual(hintOf('吉顺').channels.heard.slice().sort(), ['冬儿', '陆婶'].sort());
  assert.deepEqual(hintOf('吉顺').channels.saw, [], '没有同刻动作不能 saw');
  assert.equal(hintOf('吉顺').canRetainAfterRespond, true);
  assert.equal(hintOf('冬儿').outcome, 'propose');
  assert.equal(hintOf('冬儿').canSelect, true);
  assert.equal(hintOf('冬儿').canRetainAfterRespond, false);
  assert.deepEqual(hintOf('冬儿').channels, { heard: [], halfHeard: [], saw: [] });
  assert.deepEqual(hintOf('陆婶').channels.heard.slice().sort(), ['吉顺', '冬儿'].sort());

  const rJ = refOf(firstBeat.rows, '吉顺');
  const rD = refOf(firstBeat.rows, '冬儿');
  const rL = refOf(firstBeat.rows, '陆婶');
  const selected = [rJ, rL];
  const deliveries = [
    { ref: rJ, to: '冬儿', channel: 'heard', fragment: C1 },
    { ref: rJ, to: '陆婶', channel: 'heard', fragment: C1 },
    { ref: rL, to: '吉顺', channel: 'heard', fragment: C3 },
    { ref: rL, to: '冬儿', channel: 'heard', fragment: C3 },
  ];
  const beforeRespond = snapshot(f);
  const second = take(await f.entry('respond', { selected, deliveries }), 'respond');
  assert.deepEqual(second.retainable, selected, 'retainable 只含明选且合规的 speak/act，按选择顺序');
  assert.equal(second.retainable.includes(rD), false, 'propose 即使在场也不进入可保留范围');
  assert.equal(actors.length, 6, '第二拍每人恰一次');
  assert.equal(second.dispatch.runtimeEntered, 6);
  assert.equal(second.dispatch.billed, 'unknown');
  for (const call of actors.slice(3)) {
    assert.equal(JSON.stringify(call.packet).includes(C2), false, '未转送的提议不得进入第二拍材料');
    assert.equal(JSON.stringify(call.packet).includes('ROOT_PRIVATE'), false);
  }
  assert.equal(JSON.stringify(second).includes(C2), false, '第二拍回执不得把未转送提议写成实收');
  assert.equal(JSON.stringify(second).includes('ROOT_PRIVATE'), false);
  assert.equal(snapshot(f).table, beforeRespond.table, 'respond 不写书位');
  assert.equal(take(await f.progress('resume'), 'respond 后 resume').text, first);

  // 第二拍已核；draft 暂不写进 C3 原话：带两个 retain 应整次以“本稿找不到”拒绝且不自动删项。
  const retainedText = `第二章 雨未歇_${stamp}\n\n吉顺把伞往门边一靠：“${C1}”\n\n陆婶没再提车钱，只把账本合上。\n\n雨声还没停。\n`;
  const missingAttempt = fail(await f.chapter('freeze', {
    chapterTitle: '雨未歇', text: retainedText, retain: [rJ, rL],
  }), '缺句 freeze');
  assert.equal(missingAttempt.code, 'trial_progress_stale');
  assert.equal(missingAttempt.message, MISSING_RETAIN_MESSAGE, 'raw message 本身必须精确分因且可无损 JSON');
  assert.deepEqual(Object.keys(missingAttempt).sort(), ['code', 'message', 'ok'], '失败仅三键');
  const missingRender = renderDetached(f, CHAPTER, { action: 'freeze' }, missingAttempt, '缺句失败');
  assert.equal(missingRender, `[trial_progress_stale] ${MISSING_RETAIN_MESSAGE}`);
  assert.match(missingRender, /找不到/u);
  assert.match(missingRender, /原句/u);
  assert.match(missingRender, /去掉/u);
  assert.doesNotMatch(missingRender, /书位|资料已变化|已过期/u);
  for (const secret of [C1, C3, 'ROOT_PRIVATE']) {
    assert.equal(missingRender.includes(secret), false, `缺句渲染不得回显 ${secret}`);
  }
  assert.equal(actors.length, 6, '缺句拒绝不得重派演员');
  assert.equal(take(await f.progress('resume'), '缺句后 resume').text, first);
  assert.equal(f.fx.chapterCards().length, 0, '缺句拒绝不生成候选卡');

  // 主笔主动舍弃 C3 的保留：同一正文去掉 rL 后成功，不要求改回原句。
  const beforeFreeze = snapshot(f);
  const frozen = take(await f.chapter('freeze', {
    chapterTitle: '雨未歇', text: retainedText, retain: [rJ],
  }), '只保留 rJ');
  assert.equal(frozen.text, retainedText);
  assert.equal(frozen.revision, sha(retainedText));
  assertHeld(beforeFreeze, snapshot(f), 'freeze 只冻结候选');

  const read = take(await f.chapter('read', { draftId: frozen.draftId }), 'read');
  assert.equal(read.text, retainedText);
  assert.equal(read.revision, frozen.revision);
  const reviewed = take(await f.chapter('review', {
    draftId: frozen.draftId, ...REVIEW,
  }), 'review');
  assert.equal(reviewed.verdict, 'pass');
  assert.equal(take(await f.progress('resume'), 'review 后 resume').text, first, '审核不推进书位');
  const preview = take(await f.chapter('preview', { draftId: frozen.draftId }), 'preview');
  assert.equal(preview.text, retainedText);
  assert.equal(preview.revision, frozen.revision);
  assert.equal(preview.order, 2);
  assert.equal(take(await f.progress('resume'), 'preview 后 resume').text, first, '展示不推进书位');
  assert.equal(f.fx.chapterCards().length, 1, '同版审核后应恰有一张展示卡');
  assert.equal(actors.length, 6, 'freeze/read/review/preview 不重派');

  f.fx.answer(QUESTIONS.pick, label => label.includes('雨未歇'));
  const chosen = take(await f.chapter('choose'), '作者单选');
  assert.equal(chosen.order, 2);
  assert.equal(chosen.revision, frozen.revision);
  assert.equal(take(await f.progress('resume'), 'choose 后 resume').text, retainedText);
  assert.equal(actors.length, 6, 'choose 不再派发演员');
  const [record] = [...f.fx.backend.rowsOf(PROGRESS).values()];
  assert.ok(Array.isArray(record.carry), '推进记录应带逐人 carry');
  const c1At = retainedText.indexOf(C1);
  const c3At = retainedText.indexOf(C3);
  assert.equal(c3At, -1);
  assert.deepEqual(record.carry, [
    { holder: '吉顺', kind: 'said', fragment: C1, offset: c1At },
    { holder: '冬儿', kind: 'heard', fragment: C1, offset: c1At },
    { holder: '陆婶', kind: 'heard', fragment: C1, offset: c1At },
  ], 'carry 只留 rJ 的原话与两名实收者，不留已舍弃的 rL/C3 或任何失效引用');

  const start2 = take(await f.call(CHAPTER, structuredClone(A1)), '续章后再 start');
  assert.equal(start2.order, 2);
  assert.equal(start2.nextOrder, 3);
  assert.equal(start2.text, retainedText);
  assert.equal(start2.revision, frozen.revision);
  const finalRender = f.fx.render(CHAPTER, { action: 'start' }, start2);
  assert.ok(finalRender.includes(retainedText), '再读当前版应返回同版原文');
  assert.equal(finalRender.includes(first), false, '再读不得退回上一章');
  assert.equal(f.fx.host.asks.length, 4, '记住首章、提案确认、演员确认、作者单选各一次');
});

/* -------------------------------------------------------------------------- */
/* R04-03 提案误送：类型错误不是版本失效，整拍拒绝且一次性机会不恢复            */
/* -------------------------------------------------------------------------- */

test('R04-03 误送提议：类型原因、整拍拒绝、第二拍新增 0、机会已耗不重抽、不写书位', async t => {
  const first = `第一章 雨前_${randomUUID()}。\n\n旧码头还没有钟声。\n`;
  const f = await newBook(t, first);
  take(await f.call(CHAPTER, structuredClone(A1)), 'start');
  const actors = installActors(f, {
    吉顺: [{ outcome: 'speak', text: C1 }],
    冬儿: [{ outcome: 'propose', text: C2 }],
    陆婶: [{ outcome: 'speak', text: C3 }],
  });
  const { first: firstBeat } = await proposeAndRehearse(f, actors, oralBrief());
  assert.equal(actors.length, 3);
  const rJ = refOf(firstBeat.rows, '吉顺');
  const rD = refOf(firstBeat.rows, '冬儿');
  const rL = refOf(firstBeat.rows, '陆婶');
  const selected = [rJ, rD, rL];
  const six = [];
  for (const [ref, text] of [[rJ, C1], [rD, C2], [rL, C3]]) {
    for (const to of PEOPLE.filter(name => name !== (ref === rJ ? '吉顺' : ref === rD ? '冬儿' : '陆婶'))) {
      six.push({ ref, to, channel: 'heard', fragment: text });
    }
  }
  assert.equal(six.length, 6);
  const before = snapshot(f);
  const rejected = fail(await f.entry('respond', { selected, deliveries: six }), '误送提议');
  assert.equal(rejected.code, 'entry_scene_invalid', '候选类型不可转送应报请求无效，而非版本 stale');
  assert.equal(rejected.dispatched, 3, 'dispatched 只报已确认启动的第一拍累计 3 次');
  assert.equal(Object.hasOwn(rejected, 'rows'), false, '拒绝回执不得伪报候选或实收');
  assert.equal(Object.hasOwn(rejected, 'retainable'), false);
  assert.match(rejected.message, /propose|提议/u);
  assert.match(rejected.message, /不可转送|不能.*转送/u);
  assert.match(rejected.message, /整拍拒绝/u);
  assert.match(rejected.message, /本次第二拍新增 0 次/u);
  assert.match(rejected.message, /计费未知/u);
  assert.doesNotMatch(rejected.message, /资料、书位或资料已变化|当前稿、书位或资料已变化/u);
  for (const secret of [C1, C2, C3, 'ROOT_PRIVATE']) {
    assert.equal(JSON.stringify(rejected).includes(secret), false, `拒绝不得泄漏 ${secret}`);
  }
  const render = renderDetached(f, ENTRY, { action: 'respond' }, rejected, '误送提议失败');
  assert.match(render, /候选类型不可转送/u);
  assert.match(render, /propose/u);
  assert.match(render, /本次第二拍新增 0 次/u);
  assert.match(render, /不重抽/u);
  for (const secret of [C1, C2, C3]) assert.equal(render.includes(secret), false);
  assert.equal(actors.length, 3, '整拍拒绝不得新增第二拍启动');
  assertHeld(before, snapshot(f), '误送拒绝');
  assert.equal(take(await f.progress('resume'), '拒绝后 resume').text, first);

  // 机会已耗：换合法子集再次 respond 不得偷送，也不是“主动不用第二拍”。
  const retry = fail(await f.entry('respond', {
    selected: [rJ, rL],
    deliveries: six.filter(item => item.ref !== rD),
  }), '被拒后重提');
  assert.equal(retry.code, 'entry_scene_conflict');
  assert.match(retry.message, /已经尝试|已尝试/u);
  assert.match(retry.message, /不能重抽/u);
  assert.match(retry.message, /被拒也消耗/u);
  assert.equal(Object.hasOwn(retry, 'rows'), false);
  assertLosslessResult(retry, '被拒后重提失败');
  const retryDetached = deepFreezeValue(JSON.parse(JSON.stringify(retry)));
  assert.equal(f.fx.render(ENTRY, { action: 'respond' }, retryDetached),
    f.fx.render(ENTRY, { action: 'respond' }, retry), '重提失败分离深冻结副本 render 应与原件一致');
  assert.equal(actors.length, 3, '被拒后合法子集也不得派发');
  assertHeld(before, snapshot(f), '重提仍拒绝');

  const reRehearse = fail(await f.entry('rehearse'), '被拒后 rehearse');
  assert.equal(reRehearse.code, 'entry_scene_conflict');
  assertLosslessResult(reRehearse, '被拒后 rehearse');
  assert.equal(actors.length, 3);
  assertHeld(before, snapshot(f), '重抽仍拒绝');
  assert.equal(take(await f.progress('resume'), '最终 resume').text, first);
  assert.equal(f.fx.chapterCards().length, 0, '整场未产生跨章记录或展示卡');
});
