/**
 * 0.2.51 入口兼容｜主控自测：普通注册入口的全字段声明与七类 life 兼容。
 *
 * 只经普通 apply 注册出的真实 writing_entry_scene execute 路径；材料全部合成、脱敏、
 * 非作品正文。重点核对事实之外的 saying / obligation / unknown 也能在同一 13 字段中性
 * 壳下与稀疏形状等价，且任何未声明键或错型空占位都不被静默吞掉。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ENTRY,
  makeStage,
  singleQuestion,
  labelsOf,
} from './support/entry-scene-r2-harness.mjs';

const A = '甲';
const B = '乙';
const NEUTRAL = Object.freeze({
  quote: '',
  heard: 'whole',
  origin: 'unknown',
  sourceKnown: false,
  meaningKnown: false,
  belief: 'unknown',
  debtKind: 'promise',
  role: 'promisor',
  counterparty: '',
  status: 'open',
});

const SPARSE_LIFE = [
  { kind: 'history', basis: 'fixed', text: '合成记录：甲在旧码头看了六年灯。' },
  { kind: 'feeling', basis: 'proposal', text: '合成心情：甲心里有些发紧。' },
  { kind: 'plan', basis: 'proposal', text: '合成打算：甲天亮后去修门。' },
  { kind: 'doing', basis: 'proposal', text: '合成手头事：甲正在拨灯芯。' },
  {
    kind: 'saying', basis: 'rumor', text: '合成说法：有人说今夜会起雾。',
    heard: 'whole', origin: 'in-world', sourceKnown: false, meaningKnown: false, belief: 'doubts',
  },
  {
    kind: 'obligation', basis: 'proposal', text: '合成约定：甲答应替乙守门。',
    debtKind: 'promise', role: 'promisor', counterparty: B, status: 'open',
  },
  { kind: 'unknown', basis: 'unknown', text: '合成疑点：钥匙放在哪里？' },
];

const FULL_LIFE = [
  { ...SPARSE_LIFE[0], ...NEUTRAL },
  { ...SPARSE_LIFE[1], ...NEUTRAL },
  { ...SPARSE_LIFE[2], ...NEUTRAL },
  { ...SPARSE_LIFE[3], ...NEUTRAL },
  {
    ...SPARSE_LIFE[4],
    quote: '',
    debtKind: 'promise', role: 'promisor', counterparty: '', status: 'open',
  },
  {
    ...SPARSE_LIFE[5],
    quote: '',
    heard: 'whole', origin: 'unknown', sourceKnown: false, meaningKnown: false, belief: 'unknown',
  },
  { ...SPARSE_LIFE[6], ...NEUTRAL },
];

function proposalArgs(fullLife) {
  return {
    owner: '作者口述·合成051',
    cutoff: '入场前·合成051',
    at: '合成时点·初更',
    place: '旧码头仓房',
    protagonist: A,
    locked: ['主角只能是甲'],
    reserved: ['暗格留给下一回再交代'],
    people: [
      { name: A, life: fullLife ? FULL_LIFE : SPARSE_LIFE },
      { name: B, life: [] },
    ],
  };
}

function questionShape(question) {
  return {
    id: question.id,
    question: question.question,
    detail: question.detail,
    options: labelsOf(question),
  };
}

async function runOralProposal(t, fullLife) {
  const stage = await makeStage(t);
  stage.actorReply = async packet => (packet.actor === A
    ? { outcome: 'act', text: '合成动作：把灯移到门边。' }
    : { outcome: 'silent', text: '' });
  stage.queueConfirm('entry-scene-brief');
  const proposed = await stage.entry('propose', proposalArgs(fullLife));
  assert.equal(proposed.ok, true, `${fullLife ? '全字段' : '稀疏'}七类 brief 应成功：${JSON.stringify(proposed).slice(0, 700)}`);
  const briefQuestion = questionShape(singleQuestion(stage.host.asks[0]));

  stage.queueConfirm('entry-scene-actors');
  const first = await stage.entry('rehearse');
  assert.equal(first.ok, true, `${fullLife ? '全字段' : '稀疏'}七类 brief 应能 rehearse：${JSON.stringify(first).slice(0, 700)}`);
  assert.equal(stage.starts.length, 2, '第一拍只应唤醒本场两人各一次');
  return { stage, proposed, briefQuestion, first };
}

test('051-O1 七类 life 的完整 13 字段中性壳与稀疏形状等价：事实/说法/欠付/未知不串桶', async t => {
  const sparse = await runOralProposal(t, false);
  const full = await runOralProposal(t, true);

  assert.deepEqual(full.proposed, sparse.proposed, '全字段与稀疏 propose 回执（含 briefId）应一致');
  assert.deepEqual(full.briefQuestion, sparse.briefQuestion, '作者提案确认题面/detail 应一致');
  assert.equal(full.briefQuestion.detail.includes('引文：「」'), false, '空 quote 不得展示成引文');
  assert.equal(sparse.proposed.source.kind, 'oral');

  for (let index = 0; index < 2; index += 1) {
    assert.deepEqual(full.stage.starts[index].packet, sparse.stage.starts[index].packet,
      `第 ${index + 1} 位演员的材料包应逐字段一致`);
    assert.equal(full.stage.starts[index].prompt, sparse.stage.starts[index].prompt,
      `第 ${index + 1} 位演员的完整 prompt 应逐字一致`);
  }

  const life = full.stage.starts[0].packet.entryLife;
  assert.equal(life.history.length, 1, 'history 只保留本类条目，不得把说法/欠付/未知并进来');
  assert.equal(life.feelings.length, 1);
  assert.equal(life.plans.length, 1);
  assert.equal(life.doing.length, 1);
  assert.equal(life.sayings.length, 1);
  assert.equal(life.obligations.length, 1);
  assert.equal(life.unknowns.length, 1);
  for (const bucket of ['history', 'feelings', 'plans', 'doing']) {
    for (const item of life[bucket]) {
      assert.deepEqual(Object.keys(item).sort(), ['basis', 'text'], '事实条目不得带跨类默认字段');
    }
  }
  assert.deepEqual(Object.keys(life.sayings[0]).sort(),
    ['basis', 'belief', 'heard', 'meaningKnown', 'origin', 'sourceKnown', 'text']);
  assert.deepEqual(Object.keys(life.obligations[0]).sort(),
    ['basis', 'counterparty', 'debtKind', 'role', 'status', 'text']);
  assert.equal(Object.hasOwn(life.sayings[0], 'debtKind'), false, '无实义的 promise 默认不得成为说法方向');
  assert.equal(Object.hasOwn(life.obligations[0], 'heard'), false, '无实义的 whole 默认不得成为欠付听闻');
  assert.equal(life.obligations[0].counterparty, B, '真实 obligation 的对手方不受默认空串覆盖');
  assert.deepEqual(life.unknowns, ['合成疑点：钥匙放在哪里？']);
});

test('051-O2 未声明的个人/life/reach 键与错型占位仍拒绝，且发生在提问/读取/派发之前', async t => {
  const stage = await makeStage(t);
  const base = proposalArgs(false);
  const badPeople = [
    ['人物多未知键', [{ ...base.people[0], mood: '加塞' }, base.people[1]]],
    ['life 多未知键', [{ name: A, life: [{ ...SPARSE_LIFE[0], ownerNote: '' }] }, base.people[1]]],
    ['reach 行多未知键', base.people, [{ from: A, to: B, sight: true, hearing: 'clear', basis: 'x' }]],
  ];

  for (const [name, people, reach] of badPeople) {
    const args = { ...base, people, ...(reach === undefined ? {} : { reach }) };
    await assert.rejects(
      () => stage.entry('propose', args),
      error => error?.name === 'ToolArgsError' && /未声明的额外字段/u.test(error.message),
      `${name} 应按参数错拒绝，不能静默丢弃`,
    );
  }

  for (const patch of [
    { selected: ' ' },
    { deliveries: {} },
    { changes: null },
    { selected: [A] },
    { owner: '' },
  ]) {
    const args = { ...base, ...patch };
    await assert.rejects(
      () => stage.entry('propose', args),
      error => error?.name === 'ToolArgsError',
      `错型/非空占位 ${JSON.stringify(patch)} 应拒绝`,
    );
  }

  await assert.rejects(
    () => stage.entry('respond', {
      selected: [],
      deliveries: [],
      changes: [{
        ref: 'entry-beat-合成', actor: A,
        reach: [{ from: A, to: B, sight: true, hearing: 'clear', basis: '加塞' }],
      }],
    }),
    error => error?.name === 'ToolArgsError' && /reach\[0\] 只接受/u.test(error.message),
    'changes.reach 行内未知键也必须按参数错拒绝，不能静默丢弃',
  );

  assert.equal(stage.host.asks.length, 0, '参数拒绝不得先提问作者');
  assert.equal(stage.starts.length, 0, '参数拒绝不得派发演员');
  assert.equal(stage.bookRows(), 0, '参数拒绝不得建书位');
  assert.deepEqual(await stage.files(), {}, '参数拒绝不得写盘');
});

test('051-O3 全字段同 callId 重放仍只问一次/不重复确认；同 callId 换形状不得冒充同一请求', async t => {
  const stage = await makeStage(t);
  const args = {
    action: 'propose',
    projectDir: '',
    ...proposalArgs(true),
    reach: [],
    selected: [],
    deliveries: [],
    changes: [],
  };
  stage.queueConfirm('entry-scene-brief');
  const first = await stage.raw(ENTRY, args, { callId: '051-O3-FULL-REPLAY' });
  assert.equal(first.ok, true, JSON.stringify(first).slice(0, 500));
  assert.equal(stage.host.asks.length, 1);

  const replay = await stage.raw(ENTRY, args, { callId: '051-O3-FULL-REPLAY' });
  assert.deepEqual(replay, first, '同 callId 同全字段请求应返回同一结果');
  assert.equal(stage.host.asks.length, 1, '重放不得重复提问');
  assert.equal(stage.starts.length, 0);

  const conflict = await stage.raw(ENTRY, { ...args, owner: '作者口述·另一版' }, { callId: '051-O3-FULL-REPLAY' });
  assert.equal(conflict.ok, false);
  assert.equal(conflict.code, 'entry_scene_conflict', '同 callId 换请求形状应为 conflict，不得静默当同一请求');
  assert.equal(stage.host.asks.length, 1);
});
