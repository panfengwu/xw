/**
 * R1 宿主边界反例（A 线，task-10）支撑。
 *
 * 只复用现有公开 apply（普通写作四开关 + entryScene）、a1a 宿主替身与 fake subagents；
 * 不读任务包、不读真实作品、不联网、不调用真实模型。所有合成书、材料、回包与作者回答
 * 都在测试现场临时生成；不预写版本、不预选卡、不伪造回执。
 */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { markActorObserved } from '../../dist/adapters/desktop/actor-binding.js';
import { actorPresetDocument } from './fake-native-host.mjs';
import { ANSWERS, NORMAL, QUESTIONS, createBook, sha } from './continuity-harness.mjs';

export const ENTRY = 'writing_entry_scene';
export const CHAPTER = 'writing_trial_chapter';
export const OPENING = 'writing_opening_trial';
export const PROGRESS = 'writing_trial_progress';
export const ENTRY_BRIEF_ID = 'entry-scene-brief';
export const ENTRY_READ_ID = 'entry-scene-read';
export const ENTRY_ACTORS_ID = 'entry-scene-actors';
export const CONFIRM_BRIEF = '使用本场开场提案';
export const CONFIRM_READ = '允许只读这份资料';
export const CONFIRM_ACTORS = '允许本场试演';
export const CONFIG = { ...NORMAL, entryScene: true };
export const REVIEW = { verdict: 'pass', summary: '已与这一版原文逐字核对。', findings: [] };

export const A = '夏同';
export const B = '方五';
export const LINES = ['青布明日再裁。', '我给你留着。'];
export const TEXTS = {
  B1: '夏同说：“青布明日再裁。”方五应道：“我给你留着。”',
  B2: '夏同和方五说好，明日再动那块青布。',
  B3: '夏同说：“青布明日再裁。”方五反问：“青布明日再裁。”跟着才说：“我给你留着。”',
  B4: '夏同说：“青布明日再裁。”方五点点头。',
};
export const FIRST = '首章原文。\n\n风从旧码头吹过。\n';
export const ACTION = '抬手去裁布';
export const PRIVATE_A = '夏同不给人看的私念';
export const PRIVATE_B = '方五不给人看的私念';
export const MATERIAL_LINES = ['夏同正在量青布。', '方五正在收拾案板。'];

export const MD_PATH = '合成资料/裁布铺.md';
export const MD_TEXT = [
  '# 合成裁布铺',
  '',
  '夏同在裁布。',
  '',
  '方五在理账。',
  '',
].join('\n');
export const MD_TEXT_CHANGED = `${MD_TEXT}后补一句：门外起风了。\n`;

export const OLD_STALE_MESSAGE = 'retain 只能引用本场第二拍可保留的真实 ref；请先完成本场试演';
export const OLD_FAKE_MESSAGE = 'retain 含有不是本场可保留的 ref；未冻结候选';
export const GENERIC_STALE = '当前稿、书位或资料已变化，请重新读取当前稿';
export const GENERIC_CONFLICT = '当前试读进度已变化，未写入；请重新读取当前稿';
export const MATERIAL_CHANGED_MESSAGE = '当前书位、工作区或资料已变化；请重新 start 读取当前稿';

export const LEAK_TOKENS = [
  LINES[0], LINES[1], ACTION, PRIVATE_A, PRIVATE_B, ...MATERIAL_LINES,
  '夏同在裁布。', '方五在理账。', '后补一句', '合成资料',
  '试读场景', '.json', '.md', '.writing', 'C:\\', '/tmp/', '/Users/',
];

/* -------------------------------------------------------------------------- */
/* 合成入口与两拍                                                              */
/* -------------------------------------------------------------------------- */

export function take(result, label = '结果') {
  assert.equal(result?.ok, true, `${label} 应成功：${JSON.stringify(result)}`);
  return result;
}

export function refOf(rows, actor) {
  const row = rows.find(item => item.actor === actor);
  assert.ok(row, `应有 ${actor} 的公开行`);
  assert.equal(row.state, 'candidate', `${actor} 应是候选`);
  assert.equal(typeof row.ref, 'string');
  assert.ok(row.ref.length > 0);
  return row.ref;
}

export async function entryBook(t) {
  const fx = await createBook(t, { config: CONFIG });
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

/** 真实走完首章 prepare → review → preview → remember → start。 */
export async function startBook(f) {
  const prepared = take(await f.opening('prepare', { chapterTitle: '首章', text: FIRST }), '首章 prepare');
  const ref = { draftId: prepared.draftId, revision: prepared.revision };
  take(await f.opening('review', { ...ref, ...REVIEW }), '首章 review');
  take(await f.opening('preview', ref), '首章 preview');
  f.fx.answer(QUESTIONS.consent, ANSWERS.remember);
  take(await f.progress('remember'), 'remember');
  const started = take(await f.chapter('start'), 'start');
  assert.equal(started.text, FIRST);
  assert.equal(started.order, 1);
  return started;
}

/** fake subagents：独立子会话替身 + 结构化回包；不读父上下文、不联网、不调真实模型。 */
export function installActors(f, reply = speakPair) {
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
      const structured = choice.silent === true
        ? { outcome: 'silent', text: '' }
        : {
          outcome: choice.outcome,
          text: choice.text ?? '',
          ...(choice.actionText === undefined ? {} : { actionText: choice.actionText }),
          ...(choice.privateNote === undefined ? {} : { privateNote: choice.privateNote }),
        };
      return {
        childId: spec.childId,
        name: 'actor-child',
        messageId: `M${calls.length}`,
        result: Promise.resolve({ stopReason: 'completed', structured }),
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

/** 第一拍：夏同说 LINES[0]，方五说 LINES[1]，都带私念（不得外泄）；第二拍起一律沉默。 */
export function speakPair(record) {
  if (record.beat === 1 && record.actor === A) {
    return { outcome: 'speak', text: LINES[0], privateNote: PRIVATE_A };
  }
  if (record.beat === 1 && record.actor === B) {
    return { outcome: 'speak', text: LINES[1], privateNote: PRIVATE_B };
  }
  return { silent: true };
}

export function bothHeard(rA, rB) {
  return [
    { ref: rA, to: B, channel: 'heard', fragment: LINES[0], recognized: true },
    { ref: rB, to: A, channel: 'heard', fragment: LINES[1], recognized: true },
  ];
}

export function oralBrief(overrides = {}) {
  return {
    owner: '合成作者',
    cutoff: '首章之后、第二章之前',
    at: '第二章开场前一刻',
    place: '裁布铺',
    protagonist: A,
    locked: ['镇上只有一家裁布铺'],
    reserved: ['青布的来历'],
    people: [
      { name: A, life: [{ kind: 'doing', text: MATERIAL_LINES[0], basis: 'proposal' }] },
      { name: B, life: [{ kind: 'doing', text: MATERIAL_LINES[1], basis: 'proposal' }] },
    ],
    reach: [
      { from: A, to: B, sight: true, hearing: 'clear' },
      { from: B, to: A, sight: true, hearing: 'clear' },
    ],
    ...overrides,
  };
}

export function markdownBrief() {
  return {
    sourcePath: MD_PATH,
    owner: '合成作者',
    cutoff: '首章之后、第二章之前',
    at: '第二章开场前一刻',
    place: '裁布铺',
    protagonist: A,
    locked: ['镇上只有一家裁布铺'],
    reserved: ['青布的来历'],
    people: [
      { name: A, life: [{ kind: 'doing', text: '夏同在裁布。', basis: 'fixed', quote: '夏同在裁布。' }] },
      { name: B, life: [{ kind: 'doing', text: '方五在理账。', basis: 'fixed', quote: '方五在理账。' }] },
    ],
    reach: [
      { from: A, to: B, sight: true, hearing: 'clear' },
      { from: B, to: A, sight: true, hearing: 'clear' },
    ],
  };
}

export function oldScene() {
  return {
    format: 1,
    atlas: { places: ['裁布铺'], roads: [] },
    past: { through: 7, initial: {}, rules: [], facts: [], notices: [] },
    author: { protagonist: A, locked: ['镇上只有一家裁布铺'], delegated: [], reserved: [] },
    cast: [A, B].map(id => ({ id, born: 0, stays: [{ place: '裁布铺', start: 0, end: 9 }], details: [] })),
    exchange: {
      place: '裁布铺', through: 7, people: [A, B],
      reach: [
        { from: A, to: B, sight: true, hearing: 'clear' },
        { from: B, to: A, sight: true, hearing: 'clear' },
      ],
    },
  };
}

function selectedOrValue(value, rA, rB) {
  return typeof value === 'function' ? value(rA, rB) : value;
}

/** 入场路径两拍：propose → rehearse → respond；返回真实公开回包与 retainable refs。 */
export async function entryTwoBeat(t, options = {}) {
  const f = await entryBook(t);
  await startBook(f);
  const actors = installActors(f, options.reply ?? speakPair);
  f.fx.answer(ENTRY_BRIEF_ID, CONFIRM_BRIEF);
  take(await f.entry('propose', oralBrief(options.brief)), 'entry propose');
  f.fx.answer(ENTRY_ACTORS_ID, CONFIRM_ACTORS);
  const first = take(await f.entry('rehearse'), 'entry rehearse');
  const rA = refOf(first.rows, A);
  const rB = refOf(first.rows, B);
  if (options.respond === false) return { f, actors, first, rA, rB };
  const selected = selectedOrValue(options.selected ?? [rA, rB], rA, rB);
  const deliveries = selectedOrValue(options.deliveries ?? bothHeard(rA, rB), rA, rB);
  const second = take(await f.entry('respond', { selected, deliveries }), 'entry respond');
  return { f, actors, first, second, rA, rB, selected, deliveries };
}

/** 入场路径（Markdown 来源）两拍：读许可 + 提案确认 + 演员许可后走两拍。 */
export async function entryMarkdownTwoBeat(t, options = {}) {
  const f = await entryBook(t);
  await startBook(f);
  const sourceFile = join(f.root, MD_PATH);
  await mkdir(dirname(sourceFile), { recursive: true });
  await writeFile(sourceFile, options.text ?? MD_TEXT, 'utf8');
  const actors = installActors(f, options.reply ?? speakPair);
  f.fx.answer(ENTRY_READ_ID, CONFIRM_READ);
  f.fx.answer(ENTRY_BRIEF_ID, CONFIRM_BRIEF);
  take(await f.entry('propose', markdownBrief()), 'md propose');
  f.fx.answer(ENTRY_ACTORS_ID, CONFIRM_ACTORS);
  const first = take(await f.entry('rehearse'), 'md rehearse');
  const rA = refOf(first.rows, A);
  const rB = refOf(first.rows, B);
  const selected = selectedOrValue(options.selected ?? [rA, rB], rA, rB);
  const deliveries = selectedOrValue(options.deliveries ?? bothHeard(rA, rB), rA, rB);
  const second = take(await f.entry('respond', { selected, deliveries }), 'md respond');
  return { f, actors, first, second, rA, rB, sourceFile };
}

/** 旧绑定 beat 路径两拍：attach → start → rehearse → respond。 */
export async function oldTwoBeat(t, options = {}) {
  const f = await entryBook(t);
  await startBook(f);
  await writeFile(join(f.root, '试读场景.json'), JSON.stringify(oldScene()));
  f.fx.answer(QUESTIONS.source, ANSWERS.bind);
  take(await f.chapter('attach'), 'attach');
  take(await f.chapter('start'), 'attach start');
  const actors = installActors(f, options.reply ?? speakPair);
  f.fx.answer(QUESTIONS.actors, ANSWERS.allowActors);
  const first = take(await f.chapter('rehearse'), 'old rehearse');
  const rA = refOf(first.rows, A);
  const rB = refOf(first.rows, B);
  if (options.respond === false) return { f, actors, first, rA, rB };
  const selected = selectedOrValue(options.selected ?? [rA, rB], rA, rB);
  const deliveries = selectedOrValue(options.deliveries ?? bothHeard(rA, rB), rA, rB);
  const second = take(await f.chapter('respond', { selected, deliveries }), 'old respond');
  return { f, actors, first, second, rA, rB, selected, deliveries };
}

/** read → review pass → preview → 作者单选 → choose。 */
export async function chooseDraft(f, frozen, title) {
  const read = take(await f.chapter('read', { draftId: frozen.draftId }), 'read');
  assert.equal(read.text, frozen.text);
  assert.equal(read.revision, frozen.revision);
  take(await f.chapter('review', { draftId: frozen.draftId, ...REVIEW }), 'review');
  const shown = take(await f.chapter('preview', { draftId: frozen.draftId }), 'preview');
  assert.equal(shown.revision, frozen.revision);
  f.fx.answer(QUESTIONS.pick, label => label.includes(title));
  return take(await f.chapter('choose'), `choose ${title}`);
}

/** 当前书位、已选正文与持久记录快照（与 B 线同形的只读观察）。 */
export async function stateOf(f) {
  const resumed = take(await f.progress('resume'), 'resume');
  const started = take(await f.chapter('start'), 'start');
  return {
    text: resumed.text,
    revision: resumed.revision,
    order: started.order,
    startText: started.text,
    startRevision: started.revision,
    records: JSON.stringify([...f.fx.backend.rowsOf(PROGRESS).values()]),
  };
}

export function assertBookHeld(before, after, label) {
  assert.equal(after.text, before.text, `${label}：已选正文不应变化`);
  assert.equal(after.revision, before.revision, `${label}：已选版本不应变化`);
  assert.equal(after.order, before.order, `${label}：书位不应推进`);
  assert.equal(after.startText, before.startText, `${label}：start 读回正文不应变化`);
  assert.equal(after.startRevision, before.startRevision, `${label}：start 读回版本不应变化`);
  assert.equal(after.records, before.records, `${label}：持久书位记录不应变化`);
}

/* -------------------------------------------------------------------------- */
/* 宿主边界：严格无损 JSON、深冻结分离副本与公开 render                          */
/* -------------------------------------------------------------------------- */

/**
 * 真实宿主（非同一 JS 引用）能拿到的结果必须能被无损 JSON 承载：
 * - 递归 Reflect.ownKeys 全为字符串（无 Symbol）；
 * - 普通对象/数组原型，无访问器、无 toJSON、无不可枚举自有键（数组 length 除外）；
 * - 数组只允许数字索引 + length，且不稀疏；无函数/undefined/NaN/Infinity/-0；
 * - 无循环、无共享引用（同一对象只可出现一次）；
 * - JSON.parse(JSON.stringify(result)) 与原件 deepStrictEqual。
 */
export function assertLosslessHost04(root, label = '结果') {
  const seen = new Set();
  const visit = (value, path) => {
    if (value === null) return;
    const kind = typeof value;
    if (kind === 'string' || kind === 'boolean') return;
    if (kind === 'number') {
      assert.equal(Number.isFinite(value), true, `${label} ${path}: 不得有 NaN/Infinity`);
      assert.equal(Object.is(value, -0), false, `${label} ${path}: -0 经 JSON 往返会丢失`);
      return;
    }
    assert.equal(kind, 'object', `${label} ${path}: 不得有 ${kind} 值`);
    assert.equal(seen.has(value), false, `${label} ${path}: 不得循环或共享引用（同一对象出现两次）`);
    seen.add(value);

    const isArray = Array.isArray(value);
    if (isArray) {
      assert.equal(Object.getPrototypeOf(value), Array.prototype, `${label} ${path}: 必须是普通数组原型`);
      for (let index = 0; index < value.length; index += 1) {
        assert.equal(Object.hasOwn(value, index), true, `${label} ${path}: 数组不得稀疏（缺索引 ${index}）`);
      }
    } else {
      assert.equal(Object.getPrototypeOf(value), Object.prototype, `${label} ${path}: 必须是普通对象原型`);
      assert.equal(typeof value.toJSON, 'undefined', `${label} ${path}: 不得有 toJSON`);
    }

    for (const key of Reflect.ownKeys(value)) {
      assert.equal(typeof key, 'string', `${label} ${path}: 不得有 Symbol 自有键 ${String(key)}`);
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      assert.ok(descriptor !== undefined, `${label} ${path}.${key}: 应有属性描述符`);
      assert.equal('get' in descriptor || 'set' in descriptor, false, `${label} ${path}.${key}: 不得是访问器`);
      assert.ok('value' in descriptor, `${label} ${path}.${key}: 必须是数据属性`);
      if (isArray) {
        if (key === 'length') {
          assert.equal(descriptor.enumerable, false, `${label} ${path}.length: 数组 length 应不可枚举`);
          assert.equal(descriptor.writable, true, `${label} ${path}.length: 数组 length 应可写`);
          continue;
        }
        assert.equal(descriptor.enumerable, true, `${label} ${path}[${key}]: 数组索引必须可枚举`);
        assert.match(key, /^(?:0|[1-9]\d*)$/u, `${label} ${path}: 数组只允许数字索引 + length，不得有 ${JSON.stringify(key)}`);
        const index = Number(key);
        assert.ok(Number.isSafeInteger(index) && index >= 0 && index < value.length,
          `${label} ${path}: 数组索引 ${key} 越界`);
        visit(descriptor.value, `${path}[${key}]`);
      } else {
        assert.equal(descriptor.enumerable, true, `${label} ${path}.${key}: 普通对象自有键必须可枚举`);
        assert.notEqual(key, 'toJSON', `${label} ${path}: 不得有 toJSON 键`);
        visit(descriptor.value, `${path}.${key}`);
      }
    }
  };

  visit(root, '$');
  const json = JSON.stringify(root);
  assert.equal(typeof json, 'string', `${label}: 必须可 JSON.stringify`);
  const parsed = JSON.parse(json);
  assert.deepStrictEqual(parsed, root, `${label}: JSON 往返必须与原件 deepStrictEqual（不得有丢失/改写）`);
  return parsed;
}

/** 深冻结一棵普通 JSON 树；用于模拟真实宿主拿到 JSON 快照后的只读值。 */
export function deepFreeze04(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const key of Object.keys(value)) deepFreeze04(value[key]);
    Object.freeze(value);
  }
  return value;
}

/** 真实宿主独立副本：先 JSON 往返丢掉非数据细节，再深冻结。 */
export function detachedFrozen04(result) {
  return deepFreeze04(JSON.parse(JSON.stringify(result)));
}

/** 公开工具定义的真实 output.render（不是自写 renderer）；返回 joins 后的模型可见文本。 */
export function renderPublic04(f, name, args, value) {
  const definition = f.fx.host.registered.get(name);
  assert.ok(definition !== undefined, `工具应已注册：${name}`);
  assert.equal(typeof definition.output?.render, 'function', `${name} 应有 output.render`);
  const blocks = definition.output.render(args, value);
  assert.ok(Array.isArray(blocks), `${name} output.render 应返回块数组`);
  return blocks
    .map(block => block !== null && typeof block === 'object' && typeof block.text === 'string' ? block.text : '')
    .join('');
}

/** 最后一次该工具调用的 host trace content（a1a 替身按公开 output.render 记录的模型可见文本）。 */
export function lastTraceContent04(f, name, action) {
  const rows = f.fx.trace().filter(row => row.name === name && row.args?.action === action);
  assert.ok(rows.length > 0, `应有 ${name} ${action} 的 host trace`);
  const row = rows.at(-1);
  assert.equal(row.isError, false, `${name} ${action} 应为可渲染的业务结果，不是抛错`);
  return (row.content ?? []).map(block => block !== null && typeof block === 'object' && typeof block.text === 'string' ? block.text : '').join('');
}

export function assertNoLeak04(value, label = '') {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  for (const token of LEAK_TOKENS) {
    assert.equal(text.includes(token), false, `${label}: 不应泄漏 ${JSON.stringify(token)}：${text}`);
  }
}

/* 模型可见分因语义（允许 lead 调整措辞；必须分清四类且恢复提示只给确证引用）。 */
export const REMOVE_RETAIN_HINT04 =
  /(去掉|移除|删去|去除)[^。；\n]{0,30}retain|不再保留[^。；\n]{0,24}(retain|该编号|该项|这一项|该条)|(重新提交|重提|再提交)[^。；\n]{0,16}(同一正文|同文|原正文)|(同一正文|同文)[^。；\n]{0,10}(重新提交|重提|再提交)/u;
export const MISSING_RE04 =
  /(找不到|未找到|没有找到|未命中|未出现|没有出现|缺失|不含|不包含|不在本稿|未在本稿|未在稿中|没有)[^。；\n]{0,24}(原句|片段|动作|文字|内容)|(原句|片段|动作|文字|内容)[^。；\n]{0,24}(找不到|未找到|未出现|缺失|未命中|不在本稿|未在本稿|不含|没有)/u;
export const MULTI_RE04 = /(多处|不止一处|不止一次|多次出现|重复出现|出现两次|两次出现|两处)/u;
export const STALE_RE04 =
  /(书位|场景|资料|保留依据|本场快照|依据)[^。；\n]{0,20}(已变化|已过期|过期|失效|漂移)|(已变化|已过期|过期|失效|漂移)[^。；\n]{0,20}(书位|场景|资料)|(本场|保留)(的)?(依据|场景|快照)[^。；\n]{0,10}(已|已经)?(过期|失效)/u;
export const UNAUTH_RE04 =
  /(不能保留|不可保留|无权|未选|不是本场|非本场|尚未|未完成|未收回|没有.{0,8}来源|没有.{0,8}可保留|无来源|未保留|不在保留范围|不是.{0,6}可保留)/u;

export const GENERIC_STALE_MESSAGE = GENERIC_STALE;
export const GENERIC_CONFLICT_MESSAGE = GENERIC_CONFLICT;

/** 依据任务书 B 的语义判据校验模型可见文案。 */
export function assertCause04(rendered, cause, label) {
  assert.equal(typeof rendered, 'string', `${label}: render 应为文本`);
  assert.ok(rendered.length > 0, `${label}: render 不应为空`);
  if (cause === 'missing') {
    assert.equal(MISSING_RE04.test(rendered), true, `${label}: 应说明本稿找不到原句/片段：${rendered}`);
    assert.equal(MULTI_RE04.test(rendered), false, `${label}: 不应混同多处命中：${rendered}`);
    assert.equal(STALE_RE04.test(rendered), false, `${label}: 不应说成书位/资料已变化：${rendered}`);
    assert.equal(rendered.includes(GENERIC_STALE), false, `${label}: 不得沿用旧通用 stale 文案`);
    assert.equal(rendered.includes(GENERIC_CONFLICT), false, `${label}: 不得沿用旧通用 conflict 文案`);
    assert.equal(REMOVE_RETAIN_HINT04.test(rendered), true, `${label}: 缺句应给去掉该 retain 后重提同文的恢复提示`);
  } else if (cause === 'multiple') {
    assert.equal(MULTI_RE04.test(rendered), true, `${label}: 应说明同句/动作多处命中：${rendered}`);
    assert.equal(MISSING_RE04.test(rendered), false, `${label}: 不应混同找不到原句：${rendered}`);
    assert.equal(STALE_RE04.test(rendered), false, `${label}: 不应说成书位/资料已变化：${rendered}`);
    assert.equal(rendered.includes(GENERIC_STALE), false, `${label}: 不得沿用旧通用 stale 文案`);
    assert.equal(rendered.includes(GENERIC_CONFLICT), false, `${label}: 不得沿用旧通用 conflict 文案`);
    assert.equal(REMOVE_RETAIN_HINT04.test(rendered), true, `${label}: 多处应给去掉该 retain 后重提同文的恢复提示`);
  } else if (cause === 'unauthorized') {
    assert.equal(UNAUTH_RE04.test(rendered), true, `${label}: 应说明无权/无来源/不能保留：${rendered}`);
    assert.equal(STALE_RE04.test(rendered), false, `${label}: 不应说成书位/资料已变化：${rendered}`);
    assert.equal(MULTI_RE04.test(rendered), false, `${label}: 不应说成多处命中：${rendered}`);
    assert.equal(REMOVE_RETAIN_HINT04.test(rendered), false, `${label}: 无权/无来源不得建议去掉 retain 重提`);
    assert.equal(MISSING_RE04.test(rendered), false, `${label}: 不应说成本稿找不到原句：${rendered}`);
  } else if (cause === 'stale') {
    assert.equal(STALE_RE04.test(rendered), true, `${label}: 应说明书位/场景/资料已变化或依据已过期：${rendered}`);
    assert.equal(MULTI_RE04.test(rendered), false, `${label}: 不应混同多处命中：${rendered}`);
    assert.equal(REMOVE_RETAIN_HINT04.test(rendered), false, `${label}: 真实过期不得建议去掉 retain 重提`);
  } else {
    assert.fail(`未知 cause: ${String(cause)}`);
  }
  return rendered;
}
