/**
 * 主控集成测试：只通过普通写作配置下注册的 `writing_entry_scene` / `writing_opening_trial`
 * 走真实 author question、native-shaped subagent stub 与文件/书位替身。
 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { apply } from '../dist/adapters/desktop/plugin.js';
import { markActorObserved } from '../dist/adapters/desktop/actor-binding.js';
import { createA1aBackend, createA1aHost } from './support/a1a-host.mjs';
import { actorPresetDocument } from './support/fake-native-host.mjs';

const E = 'writing_entry_scene';
const O = 'writing_opening_trial';
const READ = 'entry-scene-read';
const BRIEF = 'entry-scene-brief';
const ACTORS = 'entry-scene-actors';
const CONFIRM_READ = '允许只读这份资料';
const CONFIRM_BRIEF = '使用本场开场提案';
const CONFIRM_ACTORS = '允许本场试演';
const CANCEL = '取消';

const SOURCE = [
  '# 开场资料',
  '周岚跟父亲学过三年算盘。',
  '她正把湿伞靠在门边，手里还攥着半张借据。',
  '周岚欠陈伯三吊钱，约定月底还。',
  '陈伯在巷口卖了二十年豆腐。',
  '陈伯正收豆腐摊，手边放着一杆旧秤。',
  '周岚听人说过一句“借东风”，却不知道出处，也没读过原书。',
  '陈伯只听过《三国》里“借东风”半句，不懂其中意思。',
  '巷口人都说沈家姑爷欠着米铺三吊钱。',
  '',
].join('\n');

function installActors(host, agent, queues) {
  const calls = [];
  agent.session.requestHeader = () => ({ config: { provider: 'test', model: 'stub' } });
  agent.options = { provider: 'test', model: 'stub' };
  host.services.set('agentPresets', {
    resolve: async id => ({ id }),
    readDocument: async id => ({ agentPreset: id, content: actorPresetDocument() }),
    register: async () => async () => {},
  });
  host.services.set('llm', { resolveCallConfig: async config => ({ ...config }) });
  host.services.set('subagents', {
    getProvider: name => name === 'spawn' ? {
      name,
      inheritsParentContext: false,
      capabilities: { agentOptions: true, agentPreset: true, outputSchema: true, depthLimit: true },
    } : undefined,
    async startActivation(spec) {
      const prompt = spec.prompt[0].text;
      const packet = JSON.parse(prompt.slice(prompt.indexOf('{')));
      const queue = queues[packet.actor] ?? [];
      const structured = queue.shift() ?? { outcome: 'silent', text: '' };
      calls.push({ actor: packet.actor, packet, prompt, structured });
      markActorObserved(spec.childId, ['structured_output']);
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

async function fixture(t, queues) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-entry-scene-'));
  const backend = createA1aBackend();
  const host = createA1aHost({ root, backend });
  t.after(async () => {
    try { await host.dispose(); } catch { /* noop */ }
  });
  const agent = host.agent('s1');
  const calls = installActors(host, agent, queues);
  apply(host.ctx, {
    openingTrial: true, trialProgress: true, trialChapter: true, formalCard: true,
    entryScene: true, actorStage: { timeoutMs: 2_500 }, omitTools: ['writing_adopt'],
  });
  await writeFile(join(root, '开场资料.md'), SOURCE, 'utf8');
  return { root, backend, host, agent, calls };
}

function briefArgs() {
  const life = (name, items) => ({ name, life: items });
  return {
    action: 'propose',
    sourcePath: '开场资料.md',
    owner: '作者',
    cutoff: '第一拍开始之前',
    at: '傍晚收摊前',
    place: '巷口豆腐摊',
    protagonist: '周岚',
    locked: ['周岚是主角', '周岚不能改姓'],
    reserved: ['沈家欠账的真假'],
    people: [
      life('周岚', [
        { kind: 'history', text: '周岚跟父亲学过三年算盘。', basis: 'fixed', quote: '周岚跟父亲学过三年算盘。' },
        { kind: 'feeling', text: '她还在为父亲的病发愁。', basis: 'proposal' },
        { kind: 'plan', text: '她打算今晚先去米铺问账。', basis: 'proposal' },
        { kind: 'doing', text: '她正把湿伞靠在门边，手里还攥着半张借据。', basis: 'fixed', quote: '她正把湿伞靠在门边，手里还攥着半张借据。' },
        { kind: 'saying', text: '周岚听人说过一句“借东风”，却不知道出处，也没读过原书。', basis: 'fixed', quote: '周岚听人说过一句“借东风”，却不知道出处，也没读过原书。', heard: 'whole', origin: 'in-world', sourceKnown: false, meaningKnown: false, belief: 'unknown' },
        { kind: 'obligation', text: '周岚欠陈伯三吊钱，约定月底还。', basis: 'fixed', quote: '周岚欠陈伯三吊钱，约定月底还。', debtKind: 'debt', role: 'debtor', counterparty: '陈伯', status: 'open' },
        { kind: 'unknown', text: '谁把借据塞进门缝，她不知道。', basis: 'unknown' },
      ]),
      life('陈伯', [
        { kind: 'history', text: '陈伯在巷口卖了二十年豆腐。', basis: 'fixed', quote: '陈伯在巷口卖了二十年豆腐。' },
        { kind: 'doing', text: '陈伯正收豆腐摊，手边放着一杆旧秤。', basis: 'fixed', quote: '陈伯正收豆腐摊，手边放着一杆旧秤。' },
        { kind: 'saying', text: '陈伯只听过《三国》里“借东风”半句，不懂其中意思。', basis: 'fixed', quote: '陈伯只听过《三国》里“借东风”半句，不懂其中意思。', heard: 'half', origin: 'real-world', sourceKnown: false, meaningKnown: false, belief: 'doubts' },
        { kind: 'saying', text: '巷口人都说沈家姑爷欠着米铺三吊钱。', basis: 'rumor', quote: '巷口人都说沈家姑爷欠着米铺三吊钱。', heard: 'whole', origin: 'in-world', sourceKnown: false, meaningKnown: false, belief: 'unknown' },
        { kind: 'obligation', text: '周岚欠陈伯三吊钱，约定月底还。', basis: 'fixed', quote: '周岚欠陈伯三吊钱，约定月底还。', debtKind: 'debt', role: 'creditor', counterparty: '周岚', status: 'open' },
      ]),
    ],
    reach: [
      { from: '周岚', to: '陈伯', sight: true, hearing: 'partial' },
      { from: '陈伯', to: '周岚', sight: true, hearing: 'clear' },
    ],
  };
}

test('普通写作开场试演：来源确认、逐人入场生活、两拍后果与完整首章不写盘', async t => {
  const queues = {
    周岚: [
      { outcome: 'speak', text: '我今晚去问账。', privateNote: '别让陈伯看出我没底。' },
      { outcome: 'silent', text: '' },
    ],
    陈伯: [
      { outcome: 'act', text: '把旧秤压到豆腐板上。', privateNote: '我不问她为什么发抖。' },
      { outcome: 'speak', text: '你只说了今晚，没说要拿什么。' },
    ],
  };
  const f = await fixture(t, queues);
  const host = f.host;
  assert.ok(host.registered.has(E), '普通写作配置应注册入场试演');
  const beforeFiles = (await readdir(f.root)).sort();

  host.answer({ selected: [CONFIRM_READ] });
  host.answer({ selected: [CONFIRM_BRIEF] });
  const proposed = await host.call(E, briefArgs(), f.agent);
  assert.equal(proposed.ok, true, JSON.stringify(proposed));
  assert.equal(proposed.action, 'propose');
  assert.equal(proposed.mode, 'opening');
  assert.equal(proposed.source.kind, 'markdown');
  assert.equal(proposed.source.path, '开场资料.md');
  assert.match(proposed.source.revision, /^sha256:[0-9a-f]{64}$/u);
  assert.equal(proposed.source.owner, '作者');
  assert.equal(proposed.source.cutoff, '第一拍开始之前');
  assert.equal(proposed.at, '傍晚收摊前');
  assert.equal(proposed.protagonist, '周岚');
  assert.deepEqual(proposed.locked, ['周岚是主角', '周岚不能改姓']);
  assert.deepEqual(proposed.reserved, ['沈家欠账的真假']);
  assert.deepEqual(proposed.cast.map(item => item.name), ['周岚', '陈伯']);
  assert.equal(proposed.peopleCount, 2);
  assert.equal(proposed.maxBeats, 2);
  assert.equal(proposed.maxCalls, 4);
  assert.equal(proposed.formalStateWritten, false);
  assert.equal(host.asks.length, 2, 'Markdown 先读权限、再提案确认，两次独立提问');
  assert.equal(host.asks[0].questions[0].id, READ);
  assert.match(host.asks[0].questions[0].detail, /开场资料\.md/u);
  assert.match(host.asks[0].questions[0].detail, /尚未读取正文/u);
  assert.equal(host.asks[1].questions[0].id, BRIEF);
  assert.match(host.asks[1].questions[0].detail, /开场资料\.md/u);
  assert.match(host.asks[1].questions[0].detail, /第一拍开始之前/u);
  assert.deepEqual((await readdir(f.root)).sort(), beforeFiles);
  assert.equal(f.backend.rowsOf('writing_trial_progress').size, 0, '试演前不应有试读书位');

  host.answer({ selected: [CONFIRM_ACTORS] });
  const first = await host.call(E, { action: 'rehearse' }, f.agent);
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(first.action, 'rehearse');
  assert.equal(first.rows.length, 2);
  assert.equal(first.retainable.length, 0);
  assert.equal(host.asks.length, 3);
  assert.equal(host.asks[2].questions[0].id, ACTORS);
  assert.match(host.asks[2].questions[0].detail, /本场 2 人；最多 2 拍（第二拍可不发生）；额外模型调用上限 4 次/u);
  assert.equal(f.calls.length, 2, '第一拍应每人物各一次');
  assert.deepEqual(f.calls.map(call => call.actor).sort(), ['周岚', '陈伯'].sort());
  for (const call of f.calls) {
    const packet = call.packet;
    assert.equal(packet.situation.location, '巷口豆腐摊');
    assert.equal(packet.entryLife.asOf, '傍晚收摊前');
    assert.equal(packet.entryLife.note.includes('history'), true);
    assert.equal(Object.hasOwn(packet.entryLife, 'quote'), false);
    assert.equal(JSON.stringify(packet).includes('沈家欠账的真假'), false, 'reserved 不可投给演员');
  }
  const zhouFirst = f.calls.find(call => call.actor === '周岚');
  const chenFirst = f.calls.find(call => call.actor === '陈伯');
  assert.ok(zhouFirst && chenFirst);
  assert.equal(zhouFirst.packet.situation.doing.includes('湿伞'), true);
  assert.deepEqual(zhouFirst.packet.entryLife.history.map(item => item.text), ['周岚跟父亲学过三年算盘。']);
  assert.deepEqual(zhouFirst.packet.entryLife.feelings.map(item => item.text), ['她还在为父亲的病发愁。']);
  assert.deepEqual(zhouFirst.packet.entryLife.plans.map(item => item.text), ['她打算今晚先去米铺问账。']);
  assert.deepEqual(zhouFirst.packet.entryLife.obligations.map(item => [item.debtKind, item.role, item.counterparty]), [['debt', 'debtor', '陈伯']]);
  assert.equal(zhouFirst.packet.entryLife.sayings.length, 1);
  assert.equal(zhouFirst.packet.entryLife.sayings[0].sourceKnown, false);
  assert.equal(zhouFirst.packet.entryLife.sayings[0].meaningKnown, false);
  assert.equal(JSON.stringify(zhouFirst.packet).includes('陈伯在巷口'), false, '不得投别人的经历');
  assert.equal(JSON.stringify(zhouFirst.packet).includes('周岚欠陈伯'), true);
  assert.equal(JSON.stringify(chenFirst.packet).includes('周岚跟父亲'), false);
  assert.deepEqual(chenFirst.packet.entryLife.sayings.map(item => [item.heard, item.origin, item.sourceKnown, item.belief]), [
    ['half', 'real-world', false, 'doubts'],
    ['whole', 'in-world', false, 'unknown'],
  ]);
  assert.equal(zhouFirst.packet.entryLife.history[0].basis, 'fixed');
  assert.equal(zhouFirst.packet.entryLife.feelings[0].basis, 'proposal');
  assert.equal(zhouFirst.packet.entryLife.plans[0].basis, 'proposal');
  assert.equal(chenFirst.packet.entryLife.sayings[1].basis, 'rumor');
  assert.equal(zhouFirst.packet.entryLife.unknowns.length, 1);

  const zhouRow = first.rows.find(row => row.actor === '周岚');
  assert.equal(zhouRow.outcome, 'speak');
  assert.equal(first.rows.find(row => row.actor === '陈伯').outcome, 'act');
  assert.equal(JSON.stringify(first).includes('别让陈伯'), false, 'privateNote 不得回给主笔');
  assert.equal(JSON.stringify(first).includes('actionText'), false);

  host.answer({ selected: ['允许本场试演'] });
  const second = await host.call(E, {
    action: 'respond',
    selected: [zhouRow.ref],
    deliveries: [
      { ref: zhouRow.ref, to: '陈伯', channel: 'half_heard', fragment: '我今晚去' },
    ],
  }, f.agent);
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.equal(host.asks.length, 3, '第二拍不应再问作者一次');
  assert.equal(f.calls.length, 4, '两拍共最多 4 次调用');
  const secondCalls = f.calls.slice(2);
  const zhouSecond = secondCalls.find(call => call.actor === '周岚');
  const chenSecond = secondCalls.find(call => call.actor === '陈伯');
  assert.ok(zhouSecond && chenSecond);
  assert.deepEqual(zhouSecond.packet.perceived, [], '同拍未选反应不得泄漏');
  assert.deepEqual(chenSecond.packet.perceived.map(item => [item.channel, item.fragment]), [['half_heard', '我今晚去']]);
  assert.equal(chenSecond.packet.perceived.some(item => Object.hasOwn(item, 'recognizedFrom')), false, '半听不得补认源');
  assert.equal(zhouSecond.packet.entryLife.asOf, '傍晚收摊前');
  assert.equal(chenSecond.packet.situation.doing.includes('旧秤'), true);
  assert.equal(second.retainable.length, 1, '只有已选的第一拍外显可保留');
  assert.equal(second.retainable[0], zhouRow.ref);

  const againRehearse = await host.call(E, { action: 'rehearse' }, f.agent);
  assert.equal(againRehearse.ok, false);
  assert.equal(againRehearse.code, 'entry_scene_conflict');
  assert.equal(f.calls.length, 4, '重复 rehearse 不得多派');

  const text = '傍晚收摊前，巷口的豆腐摊已经收了一半。\n\n周岚把湿伞靠在门边，手里还攥着半张借据。她今晚要去米铺问账。陈伯把旧秤压到豆腐板上，只听见她说了“我今晚去”，没听清后半句。\n';
  const prepared = await host.call(O, { action: 'prepare', chapterTitle: '借据', text }, f.agent);
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  assert.equal(prepared.revision.startsWith('sha256:'), true);
  assert.equal(prepared.text, text);
  const reviewed = await host.call(O, { action: 'review', draftId: prepared.draftId, revision: prepared.revision, verdict: 'pass', summary: '通读这一版，前后是同一版。', findings: [] }, f.agent);
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  const shown = await host.call(O, { action: 'preview', draftId: prepared.draftId, revision: prepared.revision }, f.agent);
  assert.equal(shown.ok, true, JSON.stringify(shown));
  assert.equal(shown.text, text);
  assert.equal(host.asks.length, 3, '试演、提案不算保存；无保存授权不能新增提问或写盘');
  assert.deepEqual(await readdir(f.root), ['开场资料.md']);
  assert.equal(f.backend.rowsOf('writing_trial_progress').size, 0, '试演未创第二份书位');
  assert.equal(await readFile(join(f.root, '开场资料.md'), 'utf8'), SOURCE);
});

async function rememberOpening(f, text = '第一章原稿。\n') {
  const prepared = await f.host.call(O, { action: 'prepare', chapterTitle: '第一章', text }, f.agent);
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  const reviewed = await f.host.call(O, {
    action: 'review', draftId: prepared.draftId, revision: prepared.revision,
    verdict: 'pass', summary: '通读这一版。', findings: [],
  }, f.agent);
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  const shown = await f.host.call(O, { action: 'preview', draftId: prepared.draftId, revision: prepared.revision }, f.agent);
  assert.equal(shown.ok, true, JSON.stringify(shown));
  f.host.answer({ selected: ['记住这本书'] });
  const remembered = await f.host.call('writing_trial_progress', { action: 'remember' }, f.agent);
  assert.equal(remembered.ok, true, JSON.stringify(remembered));
  const started = await f.host.call('writing_trial_chapter', { action: 'start' }, f.agent);
  assert.equal(started.ok, true, JSON.stringify(started));
  return started;
}

test('试读续章：新入场 brief 的 retain 可核进下一章，再下一场按人带前场说听；不重派', async t => {
  const queues = {
    周岚: [
      { outcome: 'speak', text: '这借据我先收着。' },
      { outcome: 'silent', text: '' },
      { outcome: 'silent', text: '' },
    ],
    陈伯: [
      { outcome: 'act', text: '把旧秤推到一边。' },
      { outcome: 'speak', text: '你方才说的话，我听见了。' },
      { outcome: 'silent', text: '' },
    ],
  };
  const f = await fixture(t, queues);
  const host = f.host;
  const first = await rememberOpening(f);
  assert.equal(first.order, 1);
  assert.equal(first.nextOrder, 2);
  assert.equal(f.backend.rowsOf('writing_trial_progress').size, 1);

  host.answer({ selected: [CONFIRM_READ] });
  host.answer({ selected: [CONFIRM_BRIEF] });
  const proposed = await host.call(E, briefArgs(), f.agent);
  assert.equal(proposed.ok, true, JSON.stringify(proposed));
  assert.equal(proposed.mode, 'continuation');
  assert.equal(f.backend.rowsOf('writing_trial_progress').size, 1, '新工具不新增第二份书位');
  assert.equal(f.calls.length, 0);

  host.answer({ selected: [CONFIRM_ACTORS] });
  const beat1 = await host.call(E, { action: 'rehearse' }, f.agent);
  assert.equal(beat1.ok, true, JSON.stringify(beat1));
  assert.equal(f.calls.length, 2);
  const zhouRef = beat1.rows.find(row => row.actor === '周岚').ref;
  assert.ok(zhouRef);
  const beat2 = await host.call(E, {
    action: 'respond',
    selected: [zhouRef],
    deliveries: [{ ref: zhouRef, to: '陈伯', channel: 'half_heard', fragment: '这借据' }],
  }, f.agent);
  assert.equal(beat2.ok, true, JSON.stringify(beat2));
  assert.deepEqual(beat2.retainable, [zhouRef]);
  assert.equal(f.calls.length, 4);
  const chenSecond = f.calls.slice(2).find(call => call.actor === '陈伯');
  assert.deepEqual(chenSecond.packet.perceived.map(item => [item.channel, item.fragment]), [['half_heard', '这借据']]);

  const draftText = '她把借据按在掌下，低声说：这借据我先收着。陈伯听见了半句，手上把旧秤推到一边。\n';
  const frozen = await host.call('writing_trial_chapter', {
    action: 'freeze', chapterTitle: '第二章', text: draftText, retain: beat2.retainable,
  }, f.agent);
  assert.equal(frozen.ok, true, JSON.stringify(frozen));
  assert.equal(frozen.text, draftText);
  assert.equal(f.calls.length, 4, 'freeze 不派演员');
  const read = await host.call('writing_trial_chapter', { action: 'read', draftId: frozen.draftId }, f.agent);
  assert.equal(read.ok, true, JSON.stringify(read));
  assert.equal(read.text, draftText);
  const reviewed = await host.call('writing_trial_chapter', {
    action: 'review', draftId: frozen.draftId, verdict: 'pass', summary: '读完这一版。', findings: [],
  }, f.agent);
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  const shown = await host.call('writing_trial_chapter', { action: 'preview', draftId: frozen.draftId }, f.agent);
  assert.equal(shown.ok, true, JSON.stringify(shown));
  assert.equal(shown.revision, frozen.revision);

  host.answer(request => {
    const q = request.questions[0];
    const labels = q.options.map(option => typeof option === 'string' ? option : option.label);
    const hit = labels.find(label => label.includes('第二章'));
    assert.ok(hit, JSON.stringify(labels));
    return { selected: [hit] };
  });
  const chosen = await host.call('writing_trial_chapter', { action: 'choose' }, f.agent);
  assert.equal(chosen.ok, true, JSON.stringify(chosen));
  assert.equal(chosen.order, 2);
  assert.equal(chosen.revision, frozen.revision);
  assert.equal(f.calls.length, 4);

  // 下一章还在同一书位；旧 entrance state 应随书位推进失效，旧授权不能重放。
  const staleAfterChoose = await host.call(E, { action: 'respond', selected: [], deliveries: [] }, f.agent);
  assert.equal(staleAfterChoose.ok, false);
  assert.equal(f.calls.length, 4);
  const start3 = await host.call('writing_trial_chapter', { action: 'start' }, f.agent);
  assert.equal(start3.ok, true, JSON.stringify(start3));
  assert.equal(start3.order, 2);
  assert.equal(start3.nextOrder, 3);

  host.answer({ selected: [CONFIRM_READ] });
  host.answer({ selected: [CONFIRM_BRIEF] });
  const nextProposal = await host.call(E, briefArgs(), f.agent);
  assert.equal(nextProposal.ok, true, JSON.stringify(nextProposal));
  assert.equal(f.backend.rowsOf('writing_trial_progress').size, 1, '仍只有一份书位');
  host.answer({ selected: [CONFIRM_ACTORS] });
  const nextBeat = await host.call(E, { action: 'rehearse' }, f.agent);
  assert.equal(nextBeat.ok, true, JSON.stringify(nextBeat));
  assert.equal(f.calls.length, 6);
  const zhouNext = f.calls.slice(4).find(call => call.actor === '周岚');
  const chenNext = f.calls.slice(4).find(call => call.actor === '陈伯');
  assert.deepEqual(zhouNext.packet.priorScene.said, [{ text: '这借据我先收着。', times: 1 }]);
  assert.deepEqual(chenNext.packet.priorScene.heard, [{ channel: 'half_heard', fragment: '这借据', times: 1 }]);
  assert.equal(JSON.stringify(chenNext.packet.priorScene).includes('这借据我先收着。'), false, '半听不能补全给陈伯');
  assert.equal(zhouNext.packet.entryLife.asOf, '傍晚收摊前');
  assert.equal(chenNext.packet.entryLife.asOf, '傍晚收摊前');
});

test('无文件口头提案：须单独明确确认；拒答不派发，确认后才可进入演员授权', async t => {
  const f = await fixture(t, {});
  const host = f.host;
  const args = briefArgs();
  delete args.sourcePath;
  delete args.people[0].life.at(-1).quote;
  // 无文件：fixed 不再要求 quote；保留一条 quote 也无害。
  host.answer({ selected: [CANCEL] });
  const declined = await host.call(E, args, f.agent);
  assert.equal(declined.ok, false);
  assert.deepEqual(Object.keys(declined).sort(), ['code', 'message', 'ok']);
  assert.equal(declined.code, 'entry_scene_declined');
  assert.equal(host.asks.length, 1);
  assert.equal(host.asks[0].questions[0].id, BRIEF);
  assert.equal(host.asks[0].questions[0].question.includes('口头'), true);
  assert.equal(host.asks[0].questions[0].detail.includes('不是既有史实'), true);
  assert.equal(f.calls.length, 0);
  assert.equal(f.backend.rowsOf('writing_trial_progress').size, 0);

  host.answer({ selected: [CONFIRM_BRIEF] });
  const proposed = await host.call(E, args, f.agent);
  assert.equal(proposed.ok, true, JSON.stringify(proposed));
  assert.equal(proposed.source.kind, 'oral');
  assert.equal(Object.hasOwn(proposed.source, 'path'), false);
  assert.match(proposed.source.revision, /^sha256:[0-9a-f]{64}$/u);
  assert.equal(host.asks.length, 2);

  host.answer({ selected: [CANCEL] });
  const actorDeclined = await host.call(E, { action: 'rehearse' }, f.agent);
  assert.equal(actorDeclined.ok, false);
  assert.equal(actorDeclined.code, 'entry_scene_declined');
  assert.equal(host.asks.length, 3);
  assert.equal(f.calls.length, 0, '拒绝本场试演不得派发演员');

  host.answer({ selected: [CONFIRM_ACTORS] });
  const rehearsed = await host.call(E, { action: 'rehearse' }, f.agent);
  assert.equal(rehearsed.ok, true, JSON.stringify(rehearsed));
  assert.equal(f.calls.length, 2);
  assert.equal(host.asks.length, 4);
  assert.equal(f.backend.rowsOf('writing_trial_progress').size, 0);
});

test('资料来路与恢复：引文不符、改源、同路径替换、目录替换、已写试稿后均拒绝不派发', async t => {
  const f = await fixture(t, { 周岚: [], 陈伯: [] });
  const host = f.host;
  const bad = briefArgs();
  bad.people[0].life[0].quote = '资料里没有这一句。';
  host.answer({ selected: [CONFIRM_READ] });
  const rejected = await host.call(E, bad, f.agent);
  assert.equal(rejected.ok, false);
  assert.equal(rejected.code, 'entry_scene_invalid');
  assert.equal(host.asks.length, 1, '引文核对必须先获只读许可：问过读题，但不再问提案确认');
  assert.equal(host.asks[0].questions[0].id, READ);
  assert.equal(f.calls.length, 0);

  host.answer({ selected: [CONFIRM_READ] });
  host.answer({ selected: [CONFIRM_BRIEF] });
  assert.equal((await host.call(E, briefArgs(), f.agent)).ok, true);
  await writeFile(join(f.root, '开场资料.md'), `${SOURCE}\n后来添了一句。\n`, 'utf8');
  const changed = await host.call(E, { action: 'rehearse' }, f.agent);
  assert.equal(changed.ok, false);
  assert.equal(changed.code, 'entry_scene_stale');
  assert.equal(host.asks.length, 3, '资料变化后不得再次向作者询问演员授权');
  assert.equal(f.calls.length, 0);

  host.answer({ selected: [CONFIRM_READ] });
  host.answer({ selected: [CONFIRM_BRIEF] });
  assert.equal((await host.call(E, briefArgs(), f.agent)).ok, true);
  assert.equal(host.asks.length, 5);
  const samePath = await readFile(join(f.root, '开场资料.md'), 'utf8');
  await unlink(join(f.root, '开场资料.md'));
  await writeFile(join(f.root, '开场资料.md'), samePath, 'utf8');
  const replaced = await host.call(E, { action: 'rehearse' }, f.agent);
  assert.equal(replaced.ok, false, JSON.stringify(replaced));
  assert.equal(replaced.code, 'entry_scene_stale');
  assert.equal(host.asks.length, 5);
  assert.equal(f.calls.length, 0);

  // 首章试稿出现之后不能再开新 brief 让演员照演。
  const draft = await host.call(O, { action: 'prepare', chapterTitle: '已有稿', text: '已经写好的首章。\n' }, f.agent);
  assert.equal(draft.ok, true, JSON.stringify(draft));
  const afterDraft = await host.call(E, briefArgs(), f.agent);
  assert.equal(afterDraft.ok, false);
  assert.equal(afterDraft.code, 'entry_scene_conflict');
  assert.equal(host.asks.length, 5, '有试稿时无需再问作者（读权限与提案都不问）');
  assert.equal(f.calls.length, 0);
});

test('同 callId 重放不重复询问、不重复派发；另一调用号在同一 pending 时被拒', async t => {
  const queues = {
    周岚: [{ outcome: 'silent', text: '' }],
    陈伯: [{ outcome: 'silent', text: '' }],
  };
  const f = await fixture(t, queues);
  const host = f.host;
  host.answer({ selected: [CONFIRM_READ] });
  host.answer({ selected: [CONFIRM_BRIEF] });
  assert.equal((await host.call(E, briefArgs(), f.agent)).ok, true);
  host.answer({ selected: [CONFIRM_ACTORS] });
  const definition = host.registered.get(E);
  const exec = { agent: f.agent, signal: new AbortController().signal, callId: 'same-call-rehearse' };
  const one = await definition.execute({ action: 'rehearse' }, exec);
  const callsAfterOne = f.calls.length;
  const asksAfterOne = host.asks.length;
  const two = await definition.execute({ action: 'rehearse' }, exec);
  assert.deepEqual(two, one);
  assert.equal(f.calls.length, callsAfterOne, '同 callId 重放不得再次派发');
  assert.equal(host.asks.length, asksAfterOne, '同 callId 重放不得再次询问');
  assert.equal(one.ok, true, JSON.stringify(one));
});

test('并发：同一项目有入场动作等待作者时，另一调用号被拒；同 callId 只等同一结果', async t => {
  const f = await fixture(t, {});
  const host = f.host;
  const definition = host.registered.get(E);
  const firstNamed = Promise.withResolvers();
  const answer = Promise.withResolvers();
  host.answer(async request => {
    firstNamed.resolve(request);
    await answer.promise;
    return { selected: [request.questions[0].id === READ ? CONFIRM_READ : CONFIRM_BRIEF] };
  });
  host.answer({ selected: [CONFIRM_BRIEF] });
  const execOne = { agent: f.agent, signal: new AbortController().signal, callId: 'pending-propose-1' };
  const execTwo = { agent: f.agent, signal: new AbortController().signal, callId: 'pending-propose-2' };
  const one = definition.execute(briefArgs(), execOne);
  await firstNamed.promise;
  const two = await definition.execute({ action: 'discard' }, execTwo);
  assert.equal(two.ok, false);
  assert.equal(two.code, 'entry_scene_conflict');
  assert.equal(host.asks.length, 1);
  answer.resolve();
  const oneResult = await one;
  assert.equal(oneResult.ok, true, JSON.stringify(oneResult));
  assert.equal(f.calls.length, 0);
});

test('工作区同路径被替换：旧授权和旧临时状态不跨新目录生效', async t => {
  const f = await fixture(t, { 周岚: [], 陈伯: [] });
  const host = f.host;
  host.answer({ selected: [CONFIRM_READ] });
  host.answer({ selected: [CONFIRM_BRIEF] });
  assert.equal((await host.call(E, briefArgs(), f.agent)).ok, true);
  const moved = `${f.root}-replaced-old`;
  await rename(f.root, moved);
  t.after(async () => { await rm(moved, { recursive: true, force: true }); });
  await mkdir(f.root, { recursive: true });
  await writeFile(join(f.root, '开场资料.md'), SOURCE, 'utf8');
  const after = await host.call(E, { action: 'rehearse' }, f.agent);
  assert.equal(after.ok, false, JSON.stringify(after));
  assert.equal(after.code, 'entry_scene_stale');
  assert.equal(host.asks.length, 2, '同路径替换后旧资料确认不得复用为演员授权');
  assert.equal(f.calls.length, 0);
});

test('卸载后旧工具定义不能再派发或复用旧授权', async t => {
  const f = await fixture(t, { 周岚: [], 陈伯: [] });
  const host = f.host;
  host.answer({ selected: [CONFIRM_READ] });
  host.answer({ selected: [CONFIRM_BRIEF] });
  assert.equal((await host.call(E, briefArgs(), f.agent)).ok, true);
  const definition = host.registered.get(E);
  for (const dispose of [...host.disposers].reverse()) {
    try { dispose(); } catch { /* 清理失败不掩盖断言 */ }
  }
  const after = await definition.execute(
    { action: 'rehearse' },
    { agent: f.agent, signal: new AbortController().signal, callId: 'after-dispose' },
  );
  assert.equal(after.ok, false);
  assert.equal(after.code, 'entry_scene_declined');
  assert.equal(host.asks.length, 2);
  assert.equal(f.calls.length, 0);
});
