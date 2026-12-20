// C 线（consequences）：全线 03 续章 carry 桥与「同场后果」回归。
//
// 只走生产 `apply`（普通配置 NORMAL + entryScene:true）、a1a 黑盒宿主替身与 fake subagents；
// 材料、人物、回包与正文全部合成，不读任务附件、不联网、不写真实作品。
// 覆盖：候选非事实、未选/未实收不进 next、只 selected speak/act 可 retain、半听匿名不补、
// 无对白动作可后续、propose/act/saw 分开、失败/超时/取消不成为 carry、freeze(retain) 后
// choose 的下一章按人继承、同一 beat 多次冻结不重派、discard 不自动带后果、无 retain 与旧
// attach/无资料路径照旧，以及 C 的 externalCarry 桥契约（Result 采用 / undefined 回落 /
// 空 retain 不调用 / 坏片段逐片 slice 核对 / 错误与抛错）。
import assert from 'node:assert/strict';
import { mkdtemp, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { apply } from '../dist/adapters/desktop/plugin.js';
import { createContinuityTool } from '../dist/adapters/desktop/continuity-tool.js';
import { markActorObserved } from '../dist/adapters/desktop/actor-binding.js';
import { createA1aBackend, createA1aHost } from './support/a1a-host.mjs';
import { actorPresetDocument } from './support/fake-native-host.mjs';
import {
  ANSWERS, NORMAL, QUESTIONS, SAMPLE_SCENE, createBook, sha,
} from './support/continuity-harness.mjs';

const ENTRY = 'writing_entry_scene';
const CHAPTER = 'writing_trial_chapter';
const OPENING = 'writing_opening_trial';
const PROGRESS = 'writing_trial_progress';
const ENTRY_BRIEF_ID = 'entry-scene-brief';
const ENTRY_ACTORS_ID = 'entry-scene-actors';
const CONFIRM_BRIEF = '使用本场开场提案';
const CONFIRM_ACTORS = '允许本场试演';
const CANCEL = '取消';

const P1 = '阿澄';
const P2 = '老周';
const P3 = '阿芦';
const P4 = '阿灯';
const FIRST = '首章原文。\n\n风从旧码头吹过。\n';
const REVIEW = { verdict: 'pass', summary: '已与这一版原文逐字核对。', findings: [] };
// 只覆盖 P1→P3 为「看得见、只听得清一半」；其余人对保持默认的全见全清。
const PARTIAL_REACH = [{ from: P1, to: P3, sight: true, hearing: 'partial' }];
const ENTRY_CONFIG = { ...NORMAL, entryScene: true };
// 旧 `continuity-tool.ts` 在本场没有旧 beat 时的原 stale 文案，必须逐字保留。
const OLD_STALE_MESSAGE = 'retain 只能引用本场第二拍可保留的真实 ref；请先完成本场试演';
const SLICE_STALE_MESSAGE = '可保留片段不在本稿唯一位置；未冻结候选';
// externalCarry 的失败现在直接回分因后的 raw message（不靠非枚举字段传原因）：
// 不可保留/无来源与缺句各有精确断言；无本场来源时仍保留上面的旧文案。
const UNRETURNABLE_RETAIN_MESSAGE =
  '无权或无来源：retain 引用了当前不能保留的 ref（未选、非本场、旧场或伪造编号，或本场第二拍尚未完成）；未冻结候选。'
  + '请只引用本场 respond 回执 retainable 中的 ref。';
const MISSING_RETAIN_MESSAGE =
  '本稿找不到要保留的原句、同刻动作或已核实的实收片段（retain 引用的片段至少有一项未命中）；未冻结候选。'
  + '若主笔决定不再保留该项，可把对应 ref 从 retain 去掉后，用同一正文重新 freeze，不必改回原句；'
  + '系统不会自动删改 retain 或正文。';

const LIFE = {
  [P1]: [
    { kind: 'history', text: '阿澄在旧码头长大。', basis: 'fixed' },
    { kind: 'doing', text: '阿澄正在补渔网。', basis: 'proposal' },
    { kind: 'plan', text: '阿澄打算天亮前交网。', basis: 'proposal' },
  ],
  [P2]: [
    { kind: 'history', text: '老周守了二十年货栈。', basis: 'fixed' },
    { kind: 'feeling', text: '老周心里发愁。', basis: 'proposal' },
    {
      kind: 'obligation', text: '老周欠阿澄三枚铜钱。', basis: 'proposal',
      debtKind: 'debt', role: 'debtor', counterparty: P1, status: 'open',
    },
  ],
  [P3]: [
    { kind: 'doing', text: '阿芦在岸边拾贝。', basis: 'proposal' },
    {
      kind: 'saying', text: '听说货栈夜里有灯。', basis: 'rumor',
      heard: 'half', origin: 'in-world', sourceKnown: false, meaningKnown: false, belief: 'unknown',
    },
  ],
  [P4]: [
    { kind: 'doing', text: '阿灯在船头打盹。', basis: 'proposal' },
  ],
};

function take(result, label = '结果') {
  assert.equal(result?.ok, true, `${label} 应成功：${JSON.stringify(result)}`);
  return result;
}

function failed(result, label = '结果') {
  assert.equal(result?.ok, false, `${label} 应失败：${JSON.stringify(result)}`);
  // R1-1：在途失效/取消等失败若本场已真实发出 run，可如实带可选 dispatched（>0 才出现）；
  // 其余键一律不允许，仍只允许 code/message/ok 三字段。
  assert.deepEqual(
    Object.keys(result).sort().filter(key => key !== 'dispatched'),
    ['code', 'message', 'ok'],
    `${label} 失败必须是安全三字段（可另带 dispatched）`,
  );
  if (Object.hasOwn(result, 'dispatched')) {
    assert.equal(typeof result.dispatched, 'number', `${label} dispatched 必须是数字`);
    assert.ok(Number.isSafeInteger(result.dispatched) && result.dispatched > 0,
      `${label} dispatched 应为 >0 的安全整数（0 次不得出现）`);
  }
  assert.equal(typeof result.code, 'string');
  assert.equal(typeof result.message, 'string');
  assert.ok(result.message.length > 0, `${label} 失败应有说明`);
  return result;
}

function entryFailed(result, label = '结果') {
  const bad = failed(result, label);
  assert.match(bad.code, /^entry_scene_(invalid|stale|declined|conflict|unavailable)$/u, `${label} 应使用 entry_scene_* 安全码`);
  assert.equal(/[\\/]|\.md|\.writing/u.test(bad.message), false, `${label} 失败文案不应泄漏路径`);
  return bad;
}

function trialFailed(result, label = '结果') {
  const bad = failed(result, label);
  assert.match(bad.code, /^trial_progress_(invalid|stale|declined|conflict|unavailable|missing)$/u, `${label} 应使用 trial_progress_* 安全码`);
  return bad;
}

/** 合成口头开场提案：没有文件，只有作者确认过的提议，不冒充既有史实。 */
function oralBrief(options = {}) {
  const people = options.people ?? [P1, P2, P3];
  return {
    owner: '合成作者',
    cutoff: '第一章之后、第二章之前',
    at: options.at ?? '第二章开场前一刻',
    place: options.place ?? '旧码头',
    protagonist: P1,
    locked: ['镇上没有钟楼'],
    reserved: ['幕后主使是谁'],
    people: people.map(name => ({ name, life: structuredClone(LIFE[name]) })),
    ...(options.reach === undefined ? {} : { reach: options.reach }),
  };
}

/** 普通配置 + entryScene 的真实 apply 书位；agent 带模型路由，供原生演员运行时使用。 */
async function entryBook(t, extra = {}) {
  const fx = await createBook(t, { config: { ...ENTRY_CONFIG, ...extra } });
  const agent = fx.agent('s1', fx.root);
  agent.session.requestHeader = () => ({ config: { provider: 'test', model: 'stub' } });
  agent.options = { provider: 'test', model: 'stub' };
  const call = (name, args) => fx.call(name, args, agent);
  return {
    fx,
    agent,
    root: fx.root,
    call,
    entry: (action, args = {}) => call(ENTRY, { action, ...args }),
    chapter: (action, args = {}) => call(CHAPTER, { action, ...args }),
    opening: (action, args = {}) => call(OPENING, { action, ...args }),
    progress: (action, args = {}) => call(PROGRESS, { action, ...args }),
  };
}

/** 真实走完首章 prepare → review → preview → 作者 remember → start（续章当前选第 1 章）。 */
async function startBook(f, first = FIRST) {
  const prepared = take(await f.opening('prepare', { chapterTitle: '首章', text: first }), '首章 prepare');
  const ref = { draftId: prepared.draftId, revision: prepared.revision };
  take(await f.opening('review', { ...ref, ...REVIEW }), '首章 review');
  take(await f.opening('preview', ref), '首章 preview');
  f.fx.answer(QUESTIONS.consent, ANSWERS.remember);
  take(await f.progress('remember'), 'remember');
  const started = take(await f.chapter('start'), 'start');
  assert.equal(started.text, first);
  assert.equal(started.order, 1);
  return started;
}

/** fake subagents：只做独立子会话替身与结构化回包；不读父上下文、不联网、不调用真实模型。 */
function installActors(f, reply) {
  const calls = [];
  const counts = new Map();
  const fakes = {
    getProvider: name => name === 'spawn' ? {
      name,
      inheritsParentContext: false,
      capabilities: { agentOptions: true, agentPreset: true, outputSchema: true, depthLimit: true },
    } : undefined,
    async startActivation(spec) {
      const prompt = spec.prompt[0].text;
      const packet = JSON.parse(prompt.slice(prompt.indexOf('{')));
      const beat = (counts.get(packet.actor) ?? 0) + 1;
      counts.set(packet.actor, beat);
      const record = { actor: packet.actor, beat, packet, prompt };
      calls.push(record);
      markActorObserved(spec.childId, ['structured_output']);
      const choice = reply(record) ?? { silent: true };
      let result;
      if (choice.hang === true) {
        result = new Promise(() => {});
      } else if (choice.fail === true) {
        result = Promise.resolve({ stopReason: 'error' });
      } else {
        const structured = choice.silent === true
          ? { outcome: 'silent', text: '' }
          : {
            outcome: choice.outcome,
            text: choice.text ?? '',
            ...(choice.actionText === undefined ? {} : { actionText: choice.actionText }),
            ...(choice.privateNote === undefined ? {} : { privateNote: choice.privateNote }),
          };
        result = Promise.resolve({ stopReason: 'completed', structured });
      }
      return {
        childId: spec.childId,
        name: 'actor-child',
        messageId: `M${calls.length}`,
        result,
        async dispose() {},
      };
    },
  };
  f.fx.host.services.set('agentPresets', {
    resolve: async id => ({ id }),
    readDocument: async id => ({ agentPreset: id, content: actorPresetDocument() }),
    register: async () => async () => {},
  });
  f.fx.host.services.set('llm', { resolveCallConfig: async config => ({ ...config }) });
  f.fx.host.services.set('subagents', fakes);
  return { calls, counts };
}

/** 按「人物 × 第几拍」脚本化回包；`beat` 是该人物被调用的第几次（1 起算）。 */
function scripted(table) {
  return record => {
    const list = table[record.actor];
    const slot = Array.isArray(list) ? list[record.beat - 1] : undefined;
    return (typeof slot === 'function' ? slot(record) : slot) ?? { silent: true };
  };
}

function rowOf(rows, actor) {
  const row = rows.find(item => item.actor === actor);
  assert.ok(row, `应有 ${actor} 的公开行`);
  return row;
}

function refOf(rows, actor) {
  const row = rowOf(rows, actor);
  assert.equal(row.state, 'candidate', `${actor} 应是候选`);
  assert.equal(typeof row.ref, 'string');
  assert.ok(row.ref.length > 0);
  return row.ref;
}

/** 走完 freeze → read → review pass → preview，返回可 choose 的冻结结果。 */
async function offerDraft(f, { title, text, retain }) {
  const frozen = take(await f.chapter('freeze', {
    chapterTitle: title,
    text,
    ...(retain === undefined ? {} : { retain }),
  }), `freeze ${title}`);
  take(await f.chapter('read', { draftId: frozen.draftId }), `read ${title}`);
  take(await f.chapter('review', { draftId: frozen.draftId, ...REVIEW }), `review ${title}`);
  take(await f.chapter('preview', { draftId: frozen.draftId }), `preview ${title}`);
  return frozen;
}

/** 作者在单选卡上按标题明确选中这一份候选。 */
async function pickDraft(f, title) {
  f.fx.answer(QUESTIONS.pick, label => label.includes(title));
  return take(await f.chapter('choose'), `choose ${title}`);
}

/** 下一章：start → 新 propose（确认）→ rehearse（确认）；返回新一场首拍的 packets。 */
async function rehearseNext(f, actors, brief) {
  take(await f.chapter('start'), '下一章 start');
  const mark = actors.calls.length;
  f.fx.answer(ENTRY_BRIEF_ID, CONFIRM_BRIEF);
  take(await f.entry('propose', brief), '下一场 propose');
  f.fx.answer(ENTRY_ACTORS_ID, CONFIRM_ACTORS);
  take(await f.entry('rehearse'), '下一场 rehearse');
  const calls = actors.calls.slice(mark);
  assert.equal(calls.length, brief.people.length, '下一场首拍每人恰一次');
  return {
    calls,
    packetOf: actor => {
      const call = calls.find(item => item.actor === actor);
      assert.ok(call, `应有 ${actor} 的下一场请求`);
      return call.packet;
    },
  };
}

/** 现成的一拍：真实 propose → 确认 → rehearse → 确认；返回 ref 取用器。 */
async function playFirst(t, table, options = {}) {
  const f = await entryBook(t, options.extra);
  await startBook(f);
  const actors = installActors(f, scripted(table));
  const brief = oralBrief({ reach: options.reach });
  f.fx.answer(ENTRY_BRIEF_ID, CONFIRM_BRIEF);
  take(await f.entry('propose', brief), 'propose');
  f.fx.answer(ENTRY_ACTORS_ID, CONFIRM_ACTORS);
  const first = take(await f.entry('rehearse'), 'rehearse');
  return {
    f,
    actors,
    brief,
    first,
    ref: actor => refOf(first.rows, actor),
  };
}

// ---------------------------------------------------------------------------
// 1. 主链：只保留明选且实收；下一章按人继承 said/did/heard/saw，未选与第二拍新话不进 prior
// ---------------------------------------------------------------------------
test('续章后果：只保留明选且实收的片段；下一章按人继承说/做/听/见，未选候选与第二拍新话不进 prior', async t => {
  const f = await entryBook(t);
  await startBook(f);
  const actors = installActors(f, scripted({
    [P1]: [
      { outcome: 'speak', text: '把灯点上。', actionText: '抬手去点灯', privateNote: '只给主写手的顾虑' },
      { outcome: 'act', text: '走到门边' },
      { silent: true },
    ],
    [P2]: [
      { outcome: 'act', text: '把门闩上' },
      { outcome: 'speak', text: '灯不能点。' },
      { silent: true },
    ],
    [P3]: [
      { outcome: 'propose', text: '不如先问船老大' },
      { outcome: 'speak', text: '我听见灯了。' },
      { silent: true },
    ],
  }));

  // 资料/提案确认在派发之前；未确认之前一个演员都不唤醒。
  const brief = oralBrief({ reach: PARTIAL_REACH });
  f.fx.answer(ENTRY_BRIEF_ID, CONFIRM_BRIEF);
  const proposed = take(await f.entry('propose', brief), 'propose');
  assert.equal(proposed.action, 'propose');
  assert.equal(proposed.mode, 'continuation');
  assert.equal(proposed.source.kind, 'oral');
  assert.equal(proposed.source.owner, '合成作者');
  assert.equal(proposed.source.cutoff, '第一章之后、第二章之前');
  assert.equal(proposed.source.path, undefined);
  assert.equal(typeof proposed.briefId, 'string');
  assert.deepEqual(proposed.cast.map(item => item.name), [P1, P2, P3]);
  assert.equal(proposed.peopleCount, 3);
  assert.equal(proposed.maxBeats, 2);
  assert.equal(proposed.maxCalls, 6);
  assert.deepEqual(proposed.basisCounts, { fixed: 2, proposal: 5, rumor: 1, unknown: 0 });
  assert.equal(actors.calls.length, 0, '资料确认前不应派发演员');
  const briefQuestion = f.fx.host.asks.at(-1).questions[0];
  assert.equal(briefQuestion.id, ENTRY_BRIEF_ID);
  assert.match(briefQuestion.detail, /口头/);
  assert.deepEqual(briefQuestion.options.map(item => item.label), [CONFIRM_BRIEF, CANCEL]);

  // 本场演员调用要单独授权；detail 必须明示人数、最多两拍与额外调用上限。
  f.fx.answer(ENTRY_ACTORS_ID, CONFIRM_ACTORS);
  const first = take(await f.entry('rehearse'), 'rehearse');
  const actorsQuestion = f.fx.host.asks.at(-1).questions[0];
  assert.equal(actorsQuestion.id, ENTRY_ACTORS_ID);
  assert.match(actorsQuestion.detail, /3 人/);
  assert.match(actorsQuestion.detail, /最多 2 拍/);
  assert.match(actorsQuestion.detail, /6 次/);
  assert.equal(first.action, 'rehearse');
  assert.deepEqual(first.retainable, [], '第一拍不产 retainable');
  assert.equal(actors.calls.length, 3, '首拍每人恰一次');

  // 公开 rows 只有白名单字段：私有顾虑与内部依据不得回给主笔。
  const firstRow = actor => rowOf(first.rows, actor);
  for (const actor of [P1, P2, P3]) {
    assert.equal(firstRow(actor).state, 'candidate');
    assert.equal(Object.hasOwn(firstRow(actor), 'privateNote'), false);
  }
  assert.equal(firstRow(P1).outcome, 'speak');
  assert.equal(firstRow(P1).text, '把灯点上。');
  assert.equal(firstRow(P1).actionText, '抬手去点灯');
  assert.equal(firstRow(P2).outcome, 'act');
  assert.equal(firstRow(P3).outcome, 'propose');
  assert.equal(JSON.stringify(first).includes('只给主写手的顾虑'), false);
  assert.equal(JSON.stringify(first).includes('privateNote'), false);

  // 首拍每人的包只有本人入场前生活、同一 asOf；reserved/locked/owner/别人的私事一律不进。
  const firstCalls = actors.calls.slice(0, 3);
  assert.deepEqual(firstCalls.map(call => call.actor).sort(), [P1, P2, P3].sort());
  for (const call of firstCalls) {
    assert.equal(call.packet.version, 1);
    assert.equal(call.packet.actor, call.actor);
    assert.equal(call.packet.entryLife.asOf, brief.at);
    assert.equal(typeof call.packet.entryLife.note, 'string');
    assert.ok(call.packet.entryLife.note.length > 0);
    assert.deepEqual(call.packet.perceived, []);
    assert.equal(call.packet.ownOutward, undefined);
    const raw = JSON.stringify(call.packet);
    assert.equal(raw.includes('只给主写手的顾虑'), false);
    assert.equal(raw.includes('幕后主使是谁'), false, 'reserved 不进演员包');
    assert.equal(raw.includes('镇上没有钟楼'), false, 'locked 不进演员包');
    assert.equal(raw.includes('合成作者'), false, 'owner 不进演员包');
  }
  const p1First = firstCalls.find(call => call.actor === P1).packet;
  const p2First = firstCalls.find(call => call.actor === P2).packet;
  const p3First = firstCalls.find(call => call.actor === P3).packet;
  assert.match(JSON.stringify(p1First.entryLife), /阿澄在旧码头长大。/);
  assert.equal(p1First.situation.doing, '阿澄正在补渔网。');
  assert.doesNotMatch(JSON.stringify(p1First), /老周守了二十年货栈。|阿芦在岸边拾贝。|听说货栈夜里有灯。|老周心里发愁。|老周欠阿澄三枚铜钱。/);
  assert.match(JSON.stringify(p2First.entryLife), /老周守了二十年货栈。/);
  assert.doesNotMatch(JSON.stringify(p2First), /阿澄在旧码头长大。|阿芦在岸边拾贝。|听说货栈夜里有灯。/);
  assert.match(JSON.stringify(p3First.entryLife), /听说货栈夜里有灯。/);
  assert.doesNotMatch(JSON.stringify(p3First), /阿澄在旧码头长大。|老周守了二十年货栈。|老周心里发愁。/);

  // 第一拍候选不是事实：书位与已选正文一点没变，盘上也没有文件。
  assert.equal(take(await f.progress('resume'), 'resume').text, FIRST);
  assert.equal(actors.calls.length, 3, 'rehearse 后不得自行续派第二拍');
  assert.deepEqual(await readdir(f.root), []);

  // 明选：只选 P1 的 speak；P2 的 act、P3 的 propose 都不选。
  const p1Ref = firstRow(P1).ref;
  const p2Ref = firstRow(P2).ref;
  const p3Ref = firstRow(P3).ref;
  assert.notEqual(p1Ref, p2Ref);
  assert.notEqual(p1Ref, p3Ref);
  const deliveries = [
    { ref: p1Ref, to: P2, channel: 'heard', fragment: '把灯点上。', recognized: true },
    { ref: p1Ref, to: P3, channel: 'half_heard', fragment: '把灯' },
    { ref: p1Ref, to: P3, channel: 'saw', fragment: '抬手去点灯', recognized: true },
  ];
  const second = take(await f.entry('respond', { selected: [p1Ref], deliveries }), 'respond');
  assert.equal(second.action, 'respond');
  assert.deepEqual(second.retainable, [p1Ref], 'retainable 只含已选且为 speak/act 的第一拍 ref');
  assert.equal(second.retainable.includes(p2Ref), false);
  assert.equal(second.retainable.includes(p3Ref), false);
  assert.equal(actors.calls.length, 6, '第二拍每人恰好一次');
  assert.equal(JSON.stringify(second).includes('只给主写手的顾虑'), false);

  const secondRow = actor => rowOf(second.rows, actor);
  assert.equal(secondRow(P1).state, 'candidate');
  assert.equal(secondRow(P1).text, '走到门边');
  assert.equal(secondRow(P2).state, 'candidate');
  assert.equal(secondRow(P2).text, '灯不能点。');
  assert.equal(secondRow(P3).state, 'candidate');
  assert.equal(secondRow(P3).text, '我听见灯了。');

  // 第二拍只看到「明选 + 实际转送」的片段：不补半听、不把未选候选塞进来。
  const secondCalls = actors.calls.slice(3, 6);
  const callOf = (list, actor) => list.find(call => call.actor === actor);
  const p1Second = callOf(secondCalls, P1).packet;
  const p2Second = callOf(secondCalls, P2).packet;
  const p3Second = callOf(secondCalls, P3).packet;
  assert.deepEqual(p1Second.perceived, [], '没有人转送东西给阿澄');
  assert.deepEqual(p1Second.ownOutward.items.map(item => [item.kind, item.text]), [['said', '把灯点上。'], ['did', '抬手去点灯']]);
  assert.deepEqual(p2Second.perceived, [{ channel: 'heard', fragment: '把灯点上。', recognizedFrom: P1 }]);
  assert.equal(p2Second.ownOutward, undefined);
  assert.deepEqual(p3Second.perceived, [
    { channel: 'half_heard', fragment: '把灯' },
    { channel: 'saw', fragment: '抬手去点灯', recognizedFrom: P1 },
  ]);
  assert.equal(Object.hasOwn(p3Second.perceived[0], 'recognizedFrom'), false, '半听匿名不得补源');
  assert.equal(JSON.stringify(p3Second).includes('把灯点上。'), false, '半听不得补全整句');
  assert.equal(JSON.stringify(p2Second).includes('抬手去点灯'), false, '老周没看见阿澄的动作');
  for (const call of secondCalls) {
    const raw = JSON.stringify(call.packet);
    assert.equal(raw.includes('把门闩上'), false, `未选 act 不进 ${call.actor} 的第二拍包`);
    assert.equal(raw.includes('不如先问船老大'), false, `未选 propose 不进 ${call.actor} 的第二拍包`);
  }

  // freeze(retain)：只保留已选 ref 的原句/同刻动作/实收片段，逐片段落在本稿唯一位置。
  const chapterText = '第二章 · 灯\n\n阿澄压低声音：“把灯点上。”\n\n阿澄抬手去点灯。\n';
  const frozen = take(await f.chapter('freeze', { chapterTitle: '灯', text: chapterText, retain: [p1Ref] }), 'freeze(retain)');
  assert.equal(frozen.text, chapterText);
  assert.equal(frozen.revision, sha(chapterText));
  take(await f.chapter('read', { draftId: frozen.draftId }), 'read');
  take(await f.chapter('review', { draftId: frozen.draftId, ...REVIEW }), 'review');
  take(await f.chapter('preview', { draftId: frozen.draftId }), 'preview');
  assert.equal(take(await f.progress('resume'), 'resume before choose').text, FIRST, '冻结/展示不等于推进书位');
  const chosen = await pickDraft(f, '灯');
  assert.equal(chosen.order, 2);
  assert.equal(take(await f.progress('resume'), 'resume after choose').text, chapterText);
  assert.equal(actors.calls.length, 6, 'freeze/read/review/preview/choose 不重派演员');

  // 书位推进后旧场的 retain ref 不得跨章复活：新 start 后拿旧 ref retain 仍被拒且不写 carry。
  take(await f.chapter('start'), 'start chapter 2 before cross-chapter retain');
  const across = trialFailed(await f.chapter('freeze', {
    chapterTitle: '跨章', text: chapterText, retain: [p1Ref],
  }), '跨章旧 ref retain');
  assert.equal(across.code, 'trial_progress_stale');
  assert.equal(actors.calls.length, 6);

  // 下一章：按人继承本人 said/did/heard/saw，不串人；第二拍新话与未选候选都不入 prior。
  const nextBrief = oralBrief({ at: '第三章开场前一刻', place: '旧码头货栈', reach: PARTIAL_REACH });
  const next = await rehearseNext(f, actors, nextBrief);
  const nextP1 = next.packetOf(P1);
  const nextP2 = next.packetOf(P2);
  const nextP3 = next.packetOf(P3);
  assert.equal(nextP1.entryLife.asOf, nextBrief.at);
  assert.deepEqual(nextP1.priorScene, { said: [{ text: '把灯点上。', times: 1 }], heard: [] });
  assert.deepEqual(nextP1.priorActions, { did: [{ text: '抬手去点灯' }], saw: [] });
  assert.deepEqual(nextP2.priorScene, {
    said: [],
    heard: [{ channel: 'heard', fragment: '把灯点上。', recognizedFrom: P1, times: 1 }],
  });
  assert.equal(nextP2.priorActions, undefined);
  assert.deepEqual(nextP3.priorScene, {
    said: [],
    heard: [{ channel: 'half_heard', fragment: '把灯', times: 1 }],
  });
  assert.deepEqual(nextP3.priorActions, {
    did: [],
    saw: [{ fragment: '抬手去点灯', recognizedFrom: P1 }],
  });
  assert.equal(Object.hasOwn(nextP3.priorScene.heard[0], 'recognizedFrom'), false, '跨章半听仍匿名不补源');
  assert.equal(JSON.stringify(nextP2).includes('抬手去点灯'), false, 'prior 不串人：老周没有看见阿澄的动作');
  assert.equal(JSON.stringify(nextP3).includes('把灯点上。'), false, '跨章半听仍不补全整句');
  for (const [actor, packet] of [[P1, nextP1], [P2, nextP2], [P3, nextP3]]) {
    const raw = JSON.stringify(packet);
    assert.equal(raw.includes('灯不能点。'), false, `${actor} 的 prior 不应带第二拍新话`);
    assert.equal(raw.includes('我听见灯了。'), false, `${actor} 的 prior 不应带第二拍候选`);
    assert.equal(raw.includes('走到门边'), false, `${actor} 的 prior 不应带第二拍候选`);
    assert.equal(raw.includes('把门闩上'), false, `${actor} 的 prior 不应带未选 act`);
    assert.equal(raw.includes('不如先问船老大'), false, `${actor} 的 prior 不应带未选 propose`);
  }
  assert.equal(actors.calls.length, 9);
  assert.deepEqual(await readdir(f.root), [], '全程不写盘');
  take(await f.entry('discard'), 'discard');
});

// ---------------------------------------------------------------------------
// 2. 只选 speak：未选 act/propose/silent 不入后续；未实际转送无听闻；只 selected 可 retain
// ---------------------------------------------------------------------------
test('只选 speak：未选 act/propose/silent 不进后续，未转送无听闻；retainable 只含已选 speak/act，propose 不能 retain', async t => {
  const f = await entryBook(t);
  await startBook(f);
  const actors = installActors(f, scripted({
    [P1]: [{ outcome: 'speak', text: '甲句。' }, { outcome: 'speak', text: '甲后话。' }, { silent: true }],
    [P2]: [{ outcome: 'act', text: '乙动作' }, { silent: true }, { silent: true }],
    [P3]: [{ outcome: 'propose', text: '丙提议' }, { outcome: 'speak', text: '丙后话。' }, { silent: true }],
    [P4]: [{ silent: true }, { silent: true }, { silent: true }],
  }));

  // 四人：P4 沉默没有 ref；P2 的 act、P3 的 propose 都不明选。
  f.fx.answer(ENTRY_BRIEF_ID, CONFIRM_BRIEF);
  take(await f.entry('propose', oralBrief({ people: [P1, P2, P3, P4] })), 'propose');
  f.fx.answer(ENTRY_ACTORS_ID, CONFIRM_ACTORS);
  const first = take(await f.entry('rehearse'), 'rehearse');
  assert.equal(actors.calls.length, 4);
  assert.equal(rowOf(first.rows, P4).state, 'silent');
  assert.equal(Object.hasOwn(rowOf(first.rows, P4), 'ref'), false, '沉默没有可明选 ref');
  assert.equal(first.rows.some(row => row.state === 'silent'), true);
  const p1Ref = refOf(first.rows, P1);
  const p2Ref = refOf(first.rows, P2);
  const p3Ref = refOf(first.rows, P3);

  // 明选 P1 的 speak 和 P3 的 propose，但一条转送都不发；第二拍只能靠本人已选外显。
  const second = take(await f.entry('respond', { selected: [p1Ref, p3Ref], deliveries: [] }), 'respond');
  assert.deepEqual(second.retainable, [p1Ref], 'propose 即使被明选也不是可 retain 的外显');
  assert.equal(second.retainable.includes(p2Ref), false);
  assert.equal(second.retainable.includes(p3Ref), false);
  assert.equal(actors.calls.length, 8, '第一拍 4 人 + 第二拍 4 人');

  const secondCalls = actors.calls.slice(4, 8);
  const secondPacket = actor => secondCalls.find(call => call.actor === actor).packet;
  for (const call of secondCalls) {
    assert.deepEqual(call.packet.perceived, [], '没有实际转送就没有现场感知');
    const raw = JSON.stringify(call.packet);
    assert.equal(raw.includes('乙动作'), false, '未选 act 不进任何人的第二拍包');
    assert.equal(raw.includes('丙提议'), false, 'propose 不进 perceived/ownOutward');
  }
  assert.deepEqual(secondPacket(P1).ownOutward.items, [{ kind: 'said', text: '甲句。' }]);
  assert.equal(secondPacket(P2).ownOutward, undefined);
  assert.equal(secondPacket(P3).ownOutward, undefined, 'propose 不是外显，不产生 ownOutward');
  assert.equal(secondPacket(P4).ownOutward, undefined);
  for (const actor of [P2, P3, P4]) {
    assert.equal(JSON.stringify(secondPacket(actor)).includes('甲句。'), false, `${actor} 没有收到，不得凭空听到`);
  }
  assert.equal(take(await f.progress('resume'), 'resume').text, FIRST, '候选与明选未写稿前都不是事实');

  // 不实片段/非 retainable ref 都不能保留。
  const late = trialFailed(await f.chapter('freeze', { chapterTitle: '丙稿', text: '第二章\n\n丙提议。\n', retain: [p3Ref] }), 'retain propose');
  assert.equal(late.code, 'trial_progress_stale');
  assert.equal(late.message, UNRETURNABLE_RETAIN_MESSAGE);
  const missing = trialFailed(await f.chapter('freeze', { chapterTitle: '缺句稿', text: '这一版里没有那句。\n', retain: [p1Ref] }), 'retain missing');
  assert.equal(missing.code, 'trial_progress_stale');
  assert.equal(missing.message, MISSING_RETAIN_MESSAGE);
  assert.equal(actors.calls.length, 8, '被拒的 retain 不能重派演员');

  // 只有已选 P1 的 speak 真的写进正文，才可按同 ref 保留。
  const chapterText = '第二章 · 甲\n\n她只说了一句：“甲句。”\n';
  await offerDraft(f, { title: '甲', text: chapterText, retain: [p1Ref] });
  const chosen = await pickDraft(f, '甲');
  assert.equal(chosen.order, 2);
  assert.equal(take(await f.progress('resume'), 'resume after choose').text, chapterText);

  const next = await rehearseNext(f, actors, oralBrief({
    at: '第三章开场前一刻', people: [P1, P2, P3, P4], reach: PARTIAL_REACH,
  }));
  const nextP1 = next.packetOf(P1);
  const nextP2 = next.packetOf(P2);
  const nextP3 = next.packetOf(P3);
  const nextP4 = next.packetOf(P4);
  assert.deepEqual(nextP1.priorScene, { said: [{ text: '甲句。', times: 1 }], heard: [] });
  assert.equal(nextP1.priorActions, undefined);
  for (const packet of [nextP2, nextP3, nextP4]) {
    assert.equal(packet.priorScene, undefined, '未实际转送就不能进别人的 prior');
    assert.equal(packet.priorActions, undefined);
  }
  for (const [actor, packet] of [[P2, nextP2], [P3, nextP3], [P4, nextP4]]) {
    const raw = JSON.stringify(packet);
    assert.equal(raw.includes('甲句。'), false, `${actor} 的下一场 prior 不得凭空多出听闻`);
    assert.equal(raw.includes('乙动作'), false, `${actor} 的下一场 prior 不得带入未选 act`);
    assert.equal(raw.includes('丙提议'), false, `${actor} 的下一场 prior 不得带入 propose`);
  }
  assert.equal(JSON.stringify(nextP2).includes('甲后话。'), false);
  assert.equal(JSON.stringify(nextP4).includes('丙后话。'), false);
  assert.equal(actors.calls.length, 12);
  take(await f.entry('discard'), 'discard');
});

// ---------------------------------------------------------------------------
// 3. 无对白动作可后续：act 以 did/saw 进下一章，不冒充说/听
// ---------------------------------------------------------------------------
test('无对白动作可后续：act 以 did/saw 进下一章，不冒充说听', async t => {
  const f = await entryBook(t);
  await startBook(f);
  const actors = installActors(f, scripted({
    [P1]: [{ outcome: 'act', text: '推开了门' }, { outcome: 'speak', text: '门开了。' }, { silent: true }],
    [P2]: [{ silent: true }, { silent: true }, { silent: true }],
    [P3]: [{ outcome: 'speak', text: '我看见了。' }, { outcome: 'speak', text: '门真的开了。' }, { silent: true }],
  }));
  f.fx.answer(ENTRY_BRIEF_ID, CONFIRM_BRIEF);
  take(await f.entry('propose', oralBrief({ reach: PARTIAL_REACH })), 'propose');
  f.fx.answer(ENTRY_ACTORS_ID, CONFIRM_ACTORS);
  const first = take(await f.entry('rehearse'), 'rehearse');
  const p1Ref = refOf(first.rows, P1);
  assert.equal(rowOf(first.rows, P1).outcome, 'act');
  assert.equal(rowOf(first.rows, P1).text, '推开了门');

  // 只选 P1 的 act，并按 sight 把动作给 P3 看见（认源）；没有对白可选。
  const second = take(await f.entry('respond', {
    selected: [p1Ref],
    deliveries: [{ ref: p1Ref, to: P3, channel: 'saw', fragment: '推开了门', recognized: true }],
  }), 'respond');
  assert.deepEqual(second.retainable, [p1Ref]);
  const secondCalls = actors.calls.slice(3, 6);
  const secondPacket = actor => secondCalls.find(call => call.actor === actor).packet;
  assert.deepEqual(secondPacket(P1).perceived, []);
  assert.deepEqual(secondPacket(P1).ownOutward.items, [{ kind: 'did', text: '推开了门' }]);
  assert.deepEqual(secondPacket(P2).perceived, []);
  assert.equal(secondPacket(P2).ownOutward, undefined);
  assert.deepEqual(secondPacket(P3).perceived, [{ channel: 'saw', fragment: '推开了门', recognizedFrom: P1 }]);
  assert.equal(JSON.stringify(secondPacket(P3)).includes('我看见了。'), false, '未选候选不进第二拍包');

  const chapterText = '第二章 · 推门\n\n门“吱呀”一声，推开了门。\n';
  const frozen = await offerDraft(f, { title: '推门', text: chapterText, retain: [p1Ref] });
  assert.equal(frozen.revision, sha(chapterText));
  const chosen = await pickDraft(f, '推门');
  assert.equal(chosen.order, 2);
  assert.equal(take(await f.progress('resume'), 'resume').text, chapterText);

  const next = await rehearseNext(f, actors, oralBrief({
    at: '第三章开场前一刻', place: '货栈门口', reach: PARTIAL_REACH,
  }));
  const nextP1 = next.packetOf(P1);
  const nextP2 = next.packetOf(P2);
  const nextP3 = next.packetOf(P3);
  assert.deepEqual(nextP1.priorActions, { did: [{ text: '推开了门' }], saw: [] });
  assert.equal(nextP1.priorScene, undefined, 'act 不得冒充本人说过的话');
  assert.deepEqual(nextP3.priorActions, { did: [], saw: [{ fragment: '推开了门', recognizedFrom: P1 }] });
  assert.equal(nextP3.priorScene, undefined, '看到动作不等于听到话');
  assert.equal(nextP2.priorScene, undefined);
  assert.equal(nextP2.priorActions, undefined);
  assert.equal(JSON.stringify(nextP2).includes('推开了门'), false, '没看见的人不能带入所见');
  assert.equal(JSON.stringify(nextP3).includes('我看见了。'), false);
  assert.equal(JSON.stringify(nextP1).includes('我看见了。'), false);
  assert.equal(actors.calls.length, 9);
  take(await f.entry('discard'), 'discard');
});

// ---------------------------------------------------------------------------
// 4. propose/act/saw 分开：越权或错渠道的转送在派发前被拒
// ---------------------------------------------------------------------------
test('转送分离：propose 不算外显，act 不能当 heard，半听不得补全或认源，越权转送在派发前被拒', async t => {
  const base = {
    [P1]: [{ outcome: 'speak', text: '把灯点上。' }, { silent: true }],
    [P2]: [{ outcome: 'act', text: '把门闩上' }, { silent: true }],
    [P3]: [{ outcome: 'propose', text: '不如先问船老大' }, { silent: true }],
  };
  const cases = [
    ['propose 不能当作外显转送', ref => ({
      selected: [ref(P3)],
      deliveries: [{ ref: ref(P3), to: P2, channel: 'saw', fragment: '不如先问船老大' }],
    })],
    ['act 不能当 heard 转送', ref => ({
      selected: [ref(P2)],
      deliveries: [{ ref: ref(P2), to: P3, channel: 'heard', fragment: '把门闩上' }],
    })],
    ['partial 方向不能 heard 整句', ref => ({
      selected: [ref(P1)],
      deliveries: [{ ref: ref(P1), to: P3, channel: 'heard', fragment: '把灯点上。', recognized: true }],
    })],
    ['半听不能认源', ref => ({
      selected: [ref(P1)],
      deliveries: [{ ref: ref(P1), to: P3, channel: 'half_heard', fragment: '把灯', recognized: true }],
    })],
    ['半听不能补全整句', ref => ({
      selected: [ref(P1)],
      deliveries: [{ ref: ref(P1), to: P3, channel: 'half_heard', fragment: '把灯点上。' }],
    })],
  ];
  for (const [name, build] of cases) {
    const first = await playFirst(t, base, { reach: PARTIAL_REACH });
    assert.equal(first.actors.calls.length, 3, `${name}：首拍应已完成`);
    entryFailed(await first.f.entry('respond', build(first.ref)), name);
    assert.equal(first.actors.calls.length, 3, `${name}：被拒的转送不得再派第二拍`);
    assert.equal(take(await first.f.progress('resume'), `${name} resume`).text, FIRST, `${name}：被拒转送不得成为事实`);
    take(await first.f.entry('discard'), `${name} discard`);
  }
});

// ---------------------------------------------------------------------------
// 5. 失败/超时不是沉默，也不算实收，不成为 carry
// ---------------------------------------------------------------------------
test('第二拍失败/超时：row 区分 failed 与 timeout（不是 silent），不算实收，不成为 carry', async t => {
  const f = await entryBook(t, { actorStage: { timeoutMs: 300 } });
  await startBook(f);
  const actors = installActors(f, scripted({
    [P1]: [{ outcome: 'speak', text: '把灯点上。' }, { outcome: 'speak', text: '灯亮了。' }, { silent: true }],
    [P2]: [{ outcome: 'act', text: '把门闩上' }, { fail: true }, { silent: true }],
    [P3]: [{ silent: true }, { hang: true }, { silent: true }],
  }));
  f.fx.answer(ENTRY_BRIEF_ID, CONFIRM_BRIEF);
  take(await f.entry('propose', oralBrief()), 'propose');
  f.fx.answer(ENTRY_ACTORS_ID, CONFIRM_ACTORS);
  const first = take(await f.entry('rehearse'), 'rehearse');
  const p1Ref = refOf(first.rows, P1);

  // 老周失败、阿芦超时：两人都实际收到了转送请求，但都没有被核实的回包。
  const second = take(await f.entry('respond', {
    selected: [p1Ref],
    deliveries: [
      { ref: p1Ref, to: P2, channel: 'heard', fragment: '把灯点上。', recognized: true },
      { ref: p1Ref, to: P3, channel: 'heard', fragment: '把灯点上。', recognized: true },
    ],
  }), 'respond');
  assert.equal(rowOf(second.rows, P1).state, 'candidate');
  assert.equal(rowOf(second.rows, P2).state, 'failed');
  assert.equal(rowOf(second.rows, P3).state, 'timeout');
  assert.equal(second.rows.some(row => row.state === 'silent'), false, '失败/超时不是沉默');
  assert.deepEqual(second.retainable, [p1Ref]);
  assert.equal(actors.calls.length, 6, '失败/超时后不得重抽，每个第二拍人只调用一次');

  const chapterText = '第二章 · 灯\n\n阿澄说：“把灯点上。”\n';
  await offerDraft(f, { title: '灯', text: chapterText, retain: [p1Ref] });
  const chosen = await pickDraft(f, '灯');
  assert.equal(chosen.order, 2);
  assert.equal(take(await f.progress('resume'), 'resume').text, chapterText);

  const next = await rehearseNext(f, actors, oralBrief({ at: '第三章开场前一刻', reach: PARTIAL_REACH }));
  const nextP1 = next.packetOf(P1);
  const nextP2 = next.packetOf(P2);
  const nextP3 = next.packetOf(P3);
  assert.deepEqual(nextP1.priorScene, { said: [{ text: '把灯点上。', times: 1 }], heard: [] });
  assert.equal(nextP1.priorActions, undefined);
  for (const [actor, packet] of [[P2, nextP2], [P3, nextP3]]) {
    assert.equal(packet.priorScene, undefined, `${actor} 没有被核实的回包，不算实收，不得成为 carry`);
    assert.equal(packet.priorActions, undefined);
    assert.equal(JSON.stringify(packet).includes('把灯点上。'), false, `${actor} 不得凭空多出听闻`);
    assert.equal(JSON.stringify(packet).includes('灯亮了。'), false);
  }
  assert.equal(actors.calls.length, 9, '失败/超时者不重抽；只有下一场首拍 3 次新调用');
  take(await f.entry('discard'), 'discard');
});

test('第一拍失败/超时：行状态分开、没有 ref 可明选，空回包不是沉默', async t => {
  const f = await entryBook(t, { actorStage: { timeoutMs: 300 } });
  await startBook(f);
  const actors = installActors(f, scripted({
    [P1]: [{ outcome: 'speak', text: '甲句。' }, { silent: true }],
    [P2]: [{ fail: true }, { silent: true }],
    [P3]: [{ hang: true }, { silent: true }],
  }));
  f.fx.answer(ENTRY_BRIEF_ID, CONFIRM_BRIEF);
  take(await f.entry('propose', oralBrief()), 'propose');
  f.fx.answer(ENTRY_ACTORS_ID, CONFIRM_ACTORS);
  const first = take(await f.entry('rehearse'), 'rehearse');
  assert.equal(rowOf(first.rows, P1).state, 'candidate');
  assert.equal(rowOf(first.rows, P2).state, 'failed');
  assert.equal(rowOf(first.rows, P3).state, 'timeout');
  assert.equal(Object.hasOwn(rowOf(first.rows, P2), 'ref'), false);
  assert.equal(Object.hasOwn(rowOf(first.rows, P3), 'ref'), false);
  assert.equal(first.rows.some(row => row.state === 'silent'), false, '失败/超时不是沉默');
  assert.deepEqual(first.retainable, []);
  assert.equal(actors.calls.length, 3);
  entryFailed(await f.entry('respond', { selected: ['not-a-real-ref'], deliveries: [] }), 'respond 不实 ref');
  assert.equal(actors.calls.length, 3, '明选不存在/失败/超时的 ref 不得派第二拍');
  assert.equal(take(await f.progress('resume'), 'resume').text, FIRST);
  take(await f.entry('discard'), 'discard');
});

// ---------------------------------------------------------------------------
// 6. 取消第二拍：不产 retainable、不成为 carry
// ---------------------------------------------------------------------------
test('取消第二拍：不产 retainable、不成为 carry；之后无 retain 的 freeze/choose 照常', async t => {
  const f = await entryBook(t);
  await startBook(f);
  let phase = 'first';
  let releaseSecond;
  const secondStarted = new Promise(resolve => { releaseSecond = resolve; });
  const actors = installActors(f, record => {
    if (phase === 'first') return record.actor === P1 ? { outcome: 'speak', text: '把灯点上。' } : { silent: true };
    if (phase === 'second') { releaseSecond(); return { hang: true }; }
    return { silent: true };
  });
  f.fx.answer(ENTRY_BRIEF_ID, CONFIRM_BRIEF);
  take(await f.entry('propose', oralBrief()), 'propose');
  f.fx.answer(ENTRY_ACTORS_ID, CONFIRM_ACTORS);
  const first = take(await f.entry('rehearse'), 'rehearse');
  const p1Ref = refOf(first.rows, P1);
  assert.equal(actors.calls.length, 3);

  phase = 'second';
  const controller = new AbortController();
  const definition = f.fx.host.registered.get(ENTRY);
  const pending = definition.execute({
    action: 'respond',
    selected: [p1Ref],
    deliveries: [{ ref: p1Ref, to: P2, channel: 'heard', fragment: '把灯点上。', recognized: true }],
  }, { callId: 'cancel-respond-c', agent: f.agent, signal: controller.signal });
  await secondStarted;
  controller.abort();
  const cancelled = entryFailed(await pending, '取消第二拍');
  assert.equal(cancelled.code, 'entry_scene_declined');
  phase = 'next';
  assert.equal(take(await f.progress('resume'), 'resume after cancel').text, FIRST, '取消候选不得成为事实');

  // 取消后原 entry 状态已失效：再拿旧 ref retain 只能回落旧 stale，且不能写 carry。
  const retainAfterCancel = trialFailed(await f.chapter('freeze', {
    chapterTitle: '灯', text: '第二章\n\n把灯点上。\n', retain: [p1Ref],
  }), '取消后 retain');
  assert.equal(retainAfterCancel.code, 'trial_progress_stale');

  // 不 retain 的普通稿照旧可走完 freeze → read → review → preview → choose。
  const text = '第二章 · 新稿\n\n这一段与那场试演无关。\n';
  const frozen = await offerDraft(f, { title: '新稿', text });
  assert.equal(frozen.revision, sha(text));
  const chosen = await pickDraft(f, '新稿');
  assert.equal(chosen.order, 2);
  assert.equal(take(await f.progress('resume'), 'resume after choose').text, text);

  // 取消的那场候选不成为下一场的 prior。
  const next = await rehearseNext(f, actors, oralBrief({ at: '第三章开场前一刻', reach: PARTIAL_REACH }));
  for (const actor of [P1, P2, P3]) {
    const packet = next.packetOf(actor);
    assert.equal(packet.priorScene, undefined, `${actor} 不得带入已取消那场的听闻`);
    assert.equal(packet.priorActions, undefined);
    const raw = JSON.stringify(packet);
    assert.equal(raw.includes('把灯点上。'), false);
    assert.equal(raw.includes('灯亮了。'), false);
  }
  assert.deepEqual(await readdir(f.root), []);
  take(await f.entry('discard'), 'discard');
});

// ---------------------------------------------------------------------------
// 7. 同一 beat 多次冻结不重派；改稿重冻仍用同一 refs
// ---------------------------------------------------------------------------
test('同一 beat 多次 freeze(retain) 不重派演员：改稿重冻仍用同一 refs，choose 取最后一版', async t => {
  const f = await entryBook(t);
  await startBook(f);
  const actors = installActors(f, scripted({
    [P1]: [
      { outcome: 'speak', text: '把灯点上。', actionText: '抬手去点灯' },
      { outcome: 'speak', text: '好。' },
      { silent: true },
    ],
    [P2]: [{ silent: true }, { outcome: 'speak', text: '嗯。' }, { silent: true }],
    [P3]: [{ outcome: 'speak', text: '我也在。' }, { silent: true }, { silent: true }],
  }));
  f.fx.answer(ENTRY_BRIEF_ID, CONFIRM_BRIEF);
  take(await f.entry('propose', oralBrief({ reach: PARTIAL_REACH })), 'propose');
  f.fx.answer(ENTRY_ACTORS_ID, CONFIRM_ACTORS);
  const first = take(await f.entry('rehearse'), 'rehearse');
  const p1Ref = refOf(first.rows, P1);
  const second = take(await f.entry('respond', {
    selected: [p1Ref],
    deliveries: [
      { ref: p1Ref, to: P2, channel: 'heard', fragment: '把灯点上。', recognized: true },
      { ref: p1Ref, to: P3, channel: 'half_heard', fragment: '把灯' },
    ],
  }), 'respond');
  assert.deepEqual(second.retainable, [p1Ref]);
  assert.equal(actors.calls.length, 6);

  // 第一版草稿与改后的第二版都要能按同一 retain refs 冻结，且不产生任何新调用。
  const roughText = '第二章 · 初\n\n阿澄说：“把灯点上。”\n\n阿澄抬手去点灯。\n';
  const rough = take(await f.chapter('freeze', { chapterTitle: '初稿', text: roughText, retain: [p1Ref] }), '第一次 freeze');
  assert.equal(rough.revision, sha(roughText));
  assert.equal(actors.calls.length, 6, '第一次 freeze(retain) 不重派');
  const finalText = '第二章 · 定\n\n阿澄低声说：“把灯点上。”说完便抬手去点灯。\n';
  const final = take(await f.chapter('freeze', { chapterTitle: '定稿', text: finalText, retain: [p1Ref] }), '第二次 freeze');
  assert.equal(final.revision, sha(finalText));
  assert.notEqual(rough.draftId, final.draftId);
  assert.equal(actors.calls.length, 6, '同一 beat 再次 freeze(retain) 不重派');
  take(await f.chapter('read', { draftId: final.draftId }), 'read final');
  take(await f.chapter('review', { draftId: final.draftId, ...REVIEW }), 'review final');
  take(await f.chapter('preview', { draftId: final.draftId }), 'preview final');
  const chosen = await pickDraft(f, '定稿');
  assert.equal(chosen.order, 2);
  assert.equal(chosen.revision, final.revision);
  assert.equal(take(await f.progress('resume'), 'resume').text, finalText);
  assert.equal(actors.calls.length, 6, 'frozen 两版后 choose 仍不重派');

  const next = await rehearseNext(f, actors, oralBrief({ at: '第三章开场前一刻', reach: PARTIAL_REACH }));
  assert.deepEqual(next.packetOf(P1).priorScene, { said: [{ text: '把灯点上。', times: 1 }], heard: [] });
  assert.deepEqual(next.packetOf(P1).priorActions, { did: [{ text: '抬手去点灯' }], saw: [] });
  assert.deepEqual(next.packetOf(P2).priorScene, {
    said: [], heard: [{ channel: 'heard', fragment: '把灯点上。', recognizedFrom: P1, times: 1 }],
  });
  assert.deepEqual(next.packetOf(P3).priorScene, {
    said: [], heard: [{ channel: 'half_heard', fragment: '把灯', times: 1 }],
  });
  assert.equal(next.packetOf(P3).priorActions, undefined);
  assert.equal(actors.calls.length, 9);
  take(await f.entry('discard'), 'discard');
});

// ---------------------------------------------------------------------------
// 8. 舍弃一路不自动带依赖后果；无 retain 的 freeze/choose 照常
// ---------------------------------------------------------------------------
test('discard 一路不自动带后果：retain 被拒；无 retain 的 freeze/choose 照常且下一场无 prior', async t => {
  const f = await entryBook(t);
  await startBook(f);
  const actors = installActors(f, scripted({
    [P1]: [{ outcome: 'speak', text: '把灯点上。' }, { silent: true }, { silent: true }],
    [P2]: [{ silent: true }, { silent: true }, { silent: true }],
    [P3]: [{ silent: true }, { silent: true }, { silent: true }],
  }));
  f.fx.answer(ENTRY_BRIEF_ID, CONFIRM_BRIEF);
  take(await f.entry('propose', oralBrief()), 'propose');
  f.fx.answer(ENTRY_ACTORS_ID, CONFIRM_ACTORS);
  const first = take(await f.entry('rehearse'), 'rehearse');
  const p1Ref = refOf(first.rows, P1);
  const second = take(await f.entry('respond', {
    selected: [p1Ref],
    deliveries: [{ ref: p1Ref, to: P2, channel: 'heard', fragment: '把灯点上。', recognized: true }],
  }), 'respond');
  assert.deepEqual(second.retainable, [p1Ref]);
  assert.equal(actors.calls.length, 6);

  // 作者/主笔舍弃本场：临时状态关闭；再拿它的 ref 已不能保留。
  const discarded = take(await f.entry('discard'), 'discard');
  assert.equal(discarded.action, 'discard');
  assert.equal(discarded.discarded, true);
  const again = await f.entry('discard');
  assert.equal(again.ok === true || again.ok === false, true, '重复 discard 可以是幂等成功或安全缺失');
  if (again.ok === false) failed(again, '重复 discard');

  const late = trialFailed(await f.chapter('freeze', { chapterTitle: '灯', text: '第二章\n\n把灯点上。\n', retain: [p1Ref] }), 'discard 后 retain');
  assert.equal(late.code, 'trial_progress_stale');
  assert.equal(actors.calls.length, 6, 'discard 后再 retain 被拒，也不重派');

  // 无 retain 的 freeze/read/review/preview/choose 照常；正文里恰好出现候选原句也不算保留。
  const text = '第二章 · 独写\n\n阿澄说：“把灯点上。”\n';
  const frozen = await offerDraft(f, { title: '独写', text });
  assert.equal(frozen.revision, sha(text));
  const chosen = await pickDraft(f, '独写');
  assert.equal(chosen.order, 2);
  assert.equal(take(await f.progress('resume'), 'resume').text, text);

  const next = await rehearseNext(f, actors, oralBrief({ at: '第三章开场前一刻', reach: PARTIAL_REACH }));
  for (const actor of [P1, P2, P3]) {
    const packet = next.packetOf(actor);
    assert.equal(packet.priorScene, undefined, `${actor} 不得因为正文出现原句就自动被 retain`);
    assert.equal(packet.priorActions, undefined);
    assert.equal(JSON.stringify(packet).includes('把灯点上。'), false);
  }
  assert.equal(actors.calls.length, 9, '无 retain 路径不重派已舍弃那场');
  take(await f.entry('discard'), 'final discard');
});

// ---------------------------------------------------------------------------
// 9. 旧路径照旧：无资料续章；旧 attach + 旧 beat 的 retain/carry
// ---------------------------------------------------------------------------
test('旧无资料续章路径照旧：不碰 entryScene 也能 freeze/read/review/preview/choose', async t => {
  const f = await entryBook(t);
  const started = await startBook(f);
  assert.equal(started.material, null);
  const text = '第二章 · 旧路\n\n照旧独写。\n';
  const frozen = await offerDraft(f, { title: '旧路', text });
  assert.equal(frozen.revision, sha(text));
  const chosen = await pickDraft(f, '旧路');
  assert.equal(chosen.order, 2);
  assert.equal(take(await f.progress('resume'), 'resume').text, text);
  assert.deepEqual(await readdir(f.root), []);
});

test('旧 attach 路线与旧 beat retain 照旧（entryScene 开着也不走 externalCarry 桥）', async t => {
  const f = await entryBook(t);
  await startBook(f);
  const O1 = 'P01';
  const O2 = 'P02';
  const O3 = 'P03';
  const actors = installActors(f, record => {
    if (record.actor === O1 && record.beat === 1) return { outcome: 'speak', text: '旧路一句。' };
    return { silent: true };
  });
  await writeFile(join(f.root, '试读场景.json'), JSON.stringify(SAMPLE_SCENE));
  f.fx.answer(QUESTIONS.source, ANSWERS.bind);
  take(await f.chapter('attach'), 'attach');
  take(await f.chapter('start'), 'start after attach');
  f.fx.answer(QUESTIONS.actors, ANSWERS.allowActors);
  const first = take(await f.chapter('rehearse'), '旧路 rehearse');
  const o1Ref = refOf(first.rows, O1);
  assert.equal(first.rows.find(row => row.actor === O2).state, 'silent');
  const second = take(await f.chapter('respond', {
    selected: [o1Ref],
    deliveries: [
      { ref: o1Ref, to: O2, channel: 'heard', fragment: '旧路一句。', recognized: true },
      { ref: o1Ref, to: O3, channel: 'half_heard', fragment: '旧路' },
    ],
  }), '旧路 respond');
  assert.deepEqual(second.retainable, [o1Ref], '旧 beat 的 retainable 行为不变');
  assert.equal(actors.calls.length, 6);

  const text = '第二章\n\n他说：“旧路一句。”\n';
  const frozen = await offerDraft(f, { title: '回声', text, retain: [o1Ref] });
  assert.equal(frozen.revision, sha(text));
  const chosen = await pickDraft(f, '回声');
  assert.equal(chosen.order, 2);
  assert.equal(take(await f.progress('resume'), 'resume').text, text);
  assert.equal(actors.calls.length, 6);

  // 旧路线下一章仍从 book.carry 按人继承（与新入口无关）。
  take(await f.chapter('start'), '旧路下一章 start');
  f.fx.answer(QUESTIONS.actors, ANSWERS.allowActors);
  take(await f.chapter('rehearse'), '旧路下一章 rehearse');
  const nextCalls = actors.calls.slice(6);
  assert.equal(nextCalls.length, 3);
  const packetOf = actor => nextCalls.find(call => call.actor === actor).packet;
  assert.deepEqual(packetOf(O1).priorScene, { said: [{ text: '旧路一句。', times: 1 }], heard: [] });
  assert.deepEqual(packetOf(O2).priorScene, {
    said: [],
    heard: [{ channel: 'heard', fragment: '旧路一句。', recognizedFrom: O1, times: 1 }],
  });
  assert.deepEqual(packetOf(O3).priorScene, {
    said: [],
    heard: [{ channel: 'half_heard', fragment: '旧路', times: 1 }],
  });
  assert.equal(Object.hasOwn(packetOf(O3).priorScene.heard[0], 'recognizedFrom'), false);
  const askedIds = f.fx.host.asks.map(request => request.questions[0].id);
  assert.equal(askedIds.some(id => String(id).startsWith('entry-scene-')), false, '旧 attach 路线不得弹出示意新入口的确认');
});

// ---------------------------------------------------------------------------
// 10. C 桥契约（直接 createContinuityTool + 假 books）：旧 stale / 空 retain / Result / slice / 错误
// ---------------------------------------------------------------------------
function bridgeBookInitial() {
  const text = '首章正文。\n';
  const revision = sha(text);
  const edition = { workspace: 'w-1', book: 'b-1', line: 'l-1', version: 'v-1', world: 'w-1', anchors: 'a-1' };
  return {
    selected: {
      generation: 1,
      chapter: {
        edition, order: 1, parent: null, title: '首章', text, revision,
        draft: 'draft-1', review: 'review-1', card: 'card-1',
      },
    },
    pin: null,
    carry: [],
  };
}

/** 不经过 plugin.apply 的桥单测宿主：真 a1a host + 真 createContinuityTool + 可控假 books。 */
async function bridgeBook(t, options = {}) {
  const root = await mkdtemp(join(tmpdir(), 'writer-03-bridge-'));
  const host = createA1aHost({ root, backend: createA1aBackend() });
  t.after(() => host.dispose());
  const agent = host.agent('bridge-1', root);
  let book = bridgeBookInitial();
  const commits = [];
  const books = {
    async current() { return { ok: true, value: structuredClone(book) }; },
    async fromFormal() { return { ok: true, value: structuredClone(book) }; },
    async commit(_exec, _dir, expected, change, stillValid) {
      commits.push({ expected: structuredClone(expected), change: structuredClone(change) });
      if (typeof stillValid === 'function' && !(await stillValid())) return { ok: false, code: 'stale' };
      if (change.kind === 'advance') {
        const child = structuredClone(change.child);
        book = {
          selected: { generation: book.selected.generation + 1, chapter: child },
          pin: book.pin,
          carry: change.carry.map(item => ({ ...item })),
        };
      }
      return { ok: true, value: structuredClone(book) };
    },
  };
  const runtime = createContinuityTool(host.ctx, {
    books,
    ...(options.externalCarry === undefined ? {} : { externalCarry: options.externalCarry }),
  });
  host.ctx.tools.register(runtime.tool);
  t.after(() => runtime.dispose());
  return {
    host,
    agent,
    initial: bridgeBookInitial(),
    commits,
    book: () => structuredClone(book),
    call: (action, args = {}) => host.call(CHAPTER, { action, ...args }, agent),
  };
}

test('续章 carry 桥：无 externalCarry / 返回 undefined 沿用旧 stale；retain 空不调用 externalCarry', async t => {
  const plain = await bridgeBook(t);
  take(await plain.call('start'), 'plain start');
  const plainStale = trialFailed(await plain.call('freeze', {
    chapterTitle: '旧', text: '正文。\n', retain: ['ref-1'],
  }), '无桥 retain');
  assert.equal(plainStale.code, 'trial_progress_stale');
  assert.equal(plainStale.message, OLD_STALE_MESSAGE);
  assert.equal(plain.commits.length, 0);
  take(await plain.call('freeze', { chapterTitle: '旧', text: '正文。\n' }), '无桥无 retain');

  const seen = [];
  const ext = await bridgeBook(t, {
    externalCarry: async (exec, projectDir, book, text, refs) => {
      seen.push({ exec, projectDir, book, text, refs: [...refs] });
      return undefined;
    },
  });
  take(await ext.call('start'), 'ext start');
  const extStale = trialFailed(await ext.call('freeze', {
    chapterTitle: '旧', text: '第一行\r\n第二行\r\n', retain: ['ref-1', 'ref-2'],
  }), 'externalCarry undefined');
  assert.equal(extStale.code, 'trial_progress_stale');
  assert.equal(extStale.message, OLD_STALE_MESSAGE);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].projectDir, '.');
  assert.equal(seen[0].text, '第一行\n第二行\n', '调用 externalCarry 前先 normalizeDraftText');
  assert.deepEqual(seen[0].refs, ['ref-1', 'ref-2']);
  assert.deepEqual(seen[0].book, ext.initial, '传入的 book 是当前书位快照');
  assert.equal(typeof seen[0].exec.callId, 'string');
  assert.equal(seen[0].exec.callId.length > 0, true);

  // retain 为空或未给：完全不调用 externalCarry，freeze 照常成功。
  take(await ext.call('freeze', { chapterTitle: '无保留', text: '无保留正文。\n' }), 'freeze 无 retain');
  take(await ext.call('freeze', { chapterTitle: '空保留', text: '空保留正文。\n', retain: [] }), 'freeze retain []');
  assert.equal(seen.length, 1, 'retain 为空不调用 externalCarry');
  assert.equal(ext.commits.length, 0);
});

test('续章 carry 桥：externalCarry 的 Result 采用并进入 choose 的 carry；坏片段/错误码/抛错都被拒', async t => {
  const draftText = '第二章\n\n灯亮了。\n';
  const at = draftText.indexOf('灯亮了。');
  assert.ok(at > 0);
  const goodCarry = [
    { holder: P1, kind: 'said', fragment: '灯亮了。', offset: at },
    { holder: P2, kind: 'heard', fragment: '灯亮了。', offset: at, recognizedFrom: P1 },
  ];
  const seen = [];
  const good = await bridgeBook(t, {
    externalCarry: async (exec, projectDir, book, text, refs) => {
      seen.push({ projectDir, text, refs: [...refs] });
      return { ok: true, value: goodCarry.map(item => ({ ...item })) };
    },
  });
  take(await good.call('start'), 'good start');
  const frozen = take(await good.call('freeze', {
    chapterTitle: '灯', text: draftText, retain: ['ref-1'],
  }), '桥 Result freeze');
  assert.equal(frozen.text, draftText);
  assert.equal(frozen.revision, sha(draftText));
  assert.equal(seen.length, 1);
  assert.equal(seen[0].text, draftText);
  assert.deepEqual(seen[0].refs, ['ref-1']);
  take(await good.call('read', { draftId: frozen.draftId }), 'good read');
  take(await good.call('review', { draftId: frozen.draftId, ...REVIEW }), 'good review');
  take(await good.call('preview', { draftId: frozen.draftId }), 'good preview');
  good.host.answer(request => ({ selected: [request.questions[0].options[0].label] }));
  const chosen = take(await good.call('choose'), 'good choose');
  assert.equal(chosen.order, 2);
  assert.equal(good.commits.length, 1);
  const advance = good.commits[0].change;
  assert.equal(advance.kind, 'advance');
  assert.equal(advance.child.text, draftText);
  assert.deepEqual(advance.carry, goodCarry, 'externalCarry 的结果按原样进入 choose 的 carry');
  assert.deepEqual(good.book().carry, goodCarry);

  // 逐片段 slice 核对：offset 对不上就拒绝，不冻结、不提交。
  const badOffset = await bridgeBook(t, {
    externalCarry: async () => ({ ok: true, value: [{ holder: P1, kind: 'said', fragment: '灯亮了。', offset: 0 }] }),
  });
  take(await badOffset.call('start'), 'badOffset start');
  const offsetFailed = trialFailed(await badOffset.call('freeze', {
    chapterTitle: '灯', text: draftText, retain: ['ref-1'],
  }), '坏 offset');
  assert.equal(offsetFailed.code, 'trial_progress_stale');
  assert.equal(offsetFailed.message, SLICE_STALE_MESSAGE);
  assert.equal(badOffset.commits.length, 0);

  const badText = await bridgeBook(t, {
    externalCarry: async () => ({ ok: true, value: [{ holder: P1, kind: 'said', fragment: '不存在的片段', offset: 0 }] }),
  });
  take(await badText.call('start'), 'badText start');
  const textFailed = trialFailed(await badText.call('freeze', {
    chapterTitle: '灯', text: draftText, retain: ['ref-1'],
  }), '坏片段');
  assert.equal(textFailed.code, 'trial_progress_stale');
  assert.equal(textFailed.message, SLICE_STALE_MESSAGE);
  assert.equal(badText.commits.length, 0);

  // Result 失败按 lineFailure('freeze', code) 映射；抛错按 unavailable 且不泄漏细节。
  const blocked = await bridgeBook(t, {
    externalCarry: async () => ({ ok: false, code: 'blocked' }),
  });
  take(await blocked.call('start'), 'blocked start');
  const blockedFailed = trialFailed(await blocked.call('freeze', {
    chapterTitle: '灯', text: draftText, retain: ['ref-1'],
  }), 'externalCarry blocked');
  assert.equal(blockedFailed.code, 'trial_progress_stale');
  assert.equal(blocked.commits.length, 0);

  const invalid = await bridgeBook(t, {
    externalCarry: async () => ({ ok: false, code: 'invalid' }),
  });
  take(await invalid.call('start'), 'invalid start');
  const invalidFailed = trialFailed(await invalid.call('freeze', {
    chapterTitle: '灯', text: draftText, retain: ['ref-1'],
  }), 'externalCarry invalid');
  assert.equal(invalidFailed.code, 'trial_progress_invalid');
  assert.equal(invalid.commits.length, 0);

  const thrown = await bridgeBook(t, {
    externalCarry: async () => { throw new Error('secret-path-/tmp/private'); },
  });
  take(await thrown.call('start'), 'thrown start');
  const thrownFailed = trialFailed(await thrown.call('freeze', {
    chapterTitle: '灯', text: draftText, retain: ['ref-1'],
  }), 'externalCarry throw');
  assert.equal(thrownFailed.code, 'trial_progress_unavailable');
  assert.equal(thrownFailed.message, '无法核对本场可保留片段；未冻结候选');
  assert.equal(thrownFailed.message.includes('secret-path'), false);
  assert.equal(thrown.commits.length, 0);

  // 失败后旧路径仍可正常无 retain 冻结；桥错误不会卡住书位。
  take(await thrown.call('freeze', { chapterTitle: '无保留', text: '无保留。\n' }), '失败后无 retain 冻结');
});
