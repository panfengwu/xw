// 全线 04 · B 线｜保留引用未命中 / 多处命中 / 真实过期：分因拒绝与恢复路径。
//
// 只用生产 dist 的公开 apply（普通写作四开关 + entryScene）、a1a 宿主替身与 fake subagents；
// 合成材料、人物、回包与正文均为本文件自造，不读任务包或真实作品。覆盖两条真实入口：
//   · 入场路径：entry propose → rehearse → respond 取 retainable → chapter freeze(retain)
//   · 旧绑定 beat 路径：attach → start → rehearse → respond → chapter freeze(retain)
// B1 两句话各在稿中出现一次（逐字唯一）可保留；B2 全改写（找不到原句）；B3 同句多处；
// B4 一项找到、另一项找不到。拒绝必须分清“本稿找不到原句 / 同句多处 / 真实过期 /
// 无权或无来源”，只有前两种有确证的引用可以提示“去掉该 retain 后重新提交同一正文”；
// 拒绝期间不自动减 retain、不重派、不重抽、不推进书位、不泄漏演员材料与私念。
//
// R1 返修：首交把原因挂在非枚举 Symbol 上，真实 DSH 宿主会判 “invalid output: value is not
// lossless JSON”。现在 raw `{ok:false, code, message}` 直接精确分因：三键普通可枚举字符串数据、
// 旧安全码、无 Symbol/访问器/异常原型/toJSON/循环或共享引用；render 逐字为 `[code] message`。
// 同一结果的独立 JSON 副本深冻结后，真实 output.render 必须与原件逐字一致。自定义 externalCarry
// 只给 conflict 而无 reason 时只是一般歧义冲突，不得冒充“同句多处”；旧 no-source 与 slice 文案保留。
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createContinuityTool } from '../dist/adapters/desktop/continuity-tool.js';
import { markActorObserved } from '../dist/adapters/desktop/actor-binding.js';
import { createA1aBackend, createA1aHost } from './support/a1a-host.mjs';
import { actorPresetDocument } from './support/fake-native-host.mjs';
import {
  ANSWERS, NORMAL, QUESTIONS, createBook, sha,
} from './support/continuity-harness.mjs';

const ENTRY = 'writing_entry_scene';
const CHAPTER = 'writing_trial_chapter';
const OPENING = 'writing_opening_trial';
const PROGRESS = 'writing_trial_progress';
const ENTRY_BRIEF_ID = 'entry-scene-brief';
const ENTRY_ACTORS_ID = 'entry-scene-actors';
const CONFIRM_BRIEF = '使用本场开场提案';
const CONFIRM_ACTORS = '允许本场试演';
const CONFIG = { ...NORMAL, entryScene: true };
const REVIEW = { verdict: 'pass', summary: '已与这一版原文逐字核对。', findings: [] };

const A = '夏同';
const B = '方五';
const LINES = ['青布明日再裁。', '我给你留着。'];
const TEXTS = {
  B1: '夏同说：“青布明日再裁。”方五应道：“我给你留着。”',
  B2: '夏同和方五说好，明日再动那块青布。',
  B3: '夏同说：“青布明日再裁。”方五反问：“青布明日再裁。”跟着才说：“我给你留着。”',
  B4: '夏同说：“青布明日再裁。”方五点点头。',
};
const FIRST = '首章原文。\n\n风从旧码头吹过。\n';
const ACTION = '抬手去裁布';
const PRIVATE_A = '夏同不给人看的私念';
const PRIVATE_B = '方五不给人看的私念';
const MATERIAL_LINES = ['夏同正在量青布。', '方五正在收拾案板。'];

// R1 精确分因 raw message（就是文案本体，无 `[code]` 前缀；render 逐字为 `[code] message`）。
const MISSING_MESSAGE = '本稿找不到要保留的原句、同刻动作或已核实的实收片段（retain 引用的片段至少有一项未命中）；未冻结候选。若主笔决定不再保留该项，可把对应 ref 从 retain 去掉后，用同一正文重新 freeze，不必改回原句；系统不会自动删改 retain 或正文。';
const MULTIPLE_MESSAGE = '同句或同刻动作在本稿出现多处，无法唯一确定位置；未冻结候选。若主笔决定不再保留该项，可把对应 ref 从 retain 去掉后，用同一正文重新 freeze，或先让该片段在本稿只出现一次；系统不会自动挑任一处，也不会删改 retain。';
const STALE_MESSAGE = '本场保留依据已真实过期：当前稿、书位或资料已变化；未冻结候选。请重新 start 读取当前稿，再决定是否保留；不要沿用旧 ref。';
const UNAVAILABLE_MESSAGE = '无权或无来源：retain 引用了当前不能保留的 ref（未选、非本场、旧场或伪造编号，或本场第二拍尚未完成）；未冻结候选。请只引用本场 respond 回执 retainable 中的 ref。';
// 自定义 externalCarry 只回 conflict 而无 reason：一般歧义冲突，不能冒充“同句多处”。
const AMBIGUOUS_CONFLICT_MESSAGE = '本场存在多个或歧义的试演保留来源，无法唯一核对；未冻结候选。请重新 start 并只按当前一场 respond 后的 retainable 引用。';

// R1 保留的旧逐字文案（无桥/未 respond/入场 discard/无场景的 no-source 与 slice）。
const OLD_STALE_MESSAGE = 'retain 只能引用本场第二拍可保留的真实 ref；请先完成本场试演';
const SLICE_MESSAGE = '可保留片段不在本稿唯一位置；未冻结候选';
const MATERIAL_CHANGED_MESSAGE = '当前书位、工作区或资料已变化，请重新 start 读取当前稿';
// 首交旧通用文案：R1 后不得再用于缺句/多处/真实过期/无权（同 callId 换参等请求身份冲突仍可旧用）。
const GENERIC_STALE = '当前稿、书位或资料已变化，请重新读取当前稿';
const GENERIC_CONFLICT = '当前试读进度已变化，未写入；请重新读取当前稿';

// 模型可见 render 的语义子串判定（不钉整句；lead 的具体措辞可改，分因必须满足）。
const REMOVE_RETAIN_HINT = /(去掉|移除|删去|去除)[^。；\n]{0,30}retain|不再保留[^。；\n]{0,24}(retain|该编号|该项|这一项|该条)|(重新提交|重提|再提交)[^。；\n]{0,16}(同一正文|同文|原正文)|(同一正文|同文)[^。；\n]{0,10}(重新提交|重提|再提交)/u;
const MISSING_RE = /(找不到|未找到|没有找到|未命中|未出现|没有出现|缺失|不含|不包含|不在本稿|未在本稿|未在稿中|没有)[^。；\n]{0,24}(原句|片段|动作|文字|内容)|(原句|片段|动作|文字|内容)[^。；\n]{0,24}(找不到|未找到|未出现|缺失|未命中|不在本稿|未在本稿|不含|没有)/u;
const MULTI_RE = /(多处|不止一处|不止一次|多次出现|重复出现|出现两次|两次出现|两处)/u;
const STALE_RE = /(书位|场景|资料|保留依据|本场快照|依据)[^。；\n]{0,20}(已变化|已过期|过期|失效|漂移)|(已变化|已过期|过期|失效|漂移)[^。；\n]{0,20}(书位|场景|资料)|(本场|保留)(的)?(依据|场景|快照)[^。；\n]{0,10}(已|已经)?(过期|失效)/u;
const UNAUTH_RE = /(不能保留|不可保留|无权|未选|不是本场|非本场|尚未|未完成|未收回|没有.{0,8}来源|没有.{0,8}可保留|无来源|未保留|不在保留范围|不是.{0,6}可保留)/u;

// B1 逐字唯一、双向 heard 后的原版 carry（顺序与 continuity-actors 逐片输出一致）。
const B1_CARRY = [
  { holder: A, kind: 'said', fragment: LINES[0], offset: 5 },
  { holder: B, kind: 'heard', fragment: LINES[0], offset: 5, recognizedFrom: A },
  { holder: B, kind: 'said', fragment: LINES[1], offset: 19 },
  { holder: A, kind: 'heard', fragment: LINES[1], offset: 19, recognizedFrom: B },
];
// B4 只保留 rA（夏同说的话 + 方五听见）时的 carry：不含 LINES[1]、不含失效 rB 的片段。
const B4_CARRY = [
  { holder: A, kind: 'said', fragment: LINES[0], offset: 5 },
  { holder: B, kind: 'heard', fragment: LINES[0], offset: 5, recognizedFrom: A },
];

function take(result, label = '结果') {
  assert.equal(result?.ok, true, `${label} 应成功：${JSON.stringify(result)}`);
  return result;
}

function reject(result, label = '结果') {
  assert.equal(result?.ok, false, `${label} 应失败：${JSON.stringify(result)}`);
  assert.equal(typeof result, 'object');
  assert.equal(Array.isArray(result), false, `${label} 失败应是普通对象`);
  const symbols = Object.getOwnPropertySymbols(result);
  assert.equal(symbols.length, 0, `${label} 失败不得含 Symbol 键：${symbols.map(String).join(',')}`);
  const ownKeys = Reflect.ownKeys(result);
  assert.equal(ownKeys.every(key => typeof key === 'string'), true, `${label} 失败自有键必须全是字符串`);
  assert.deepEqual([...ownKeys].sort(), ['code', 'message', 'ok'], `${label} 失败只能是普通三键`);
  assert.deepEqual(Object.keys(result).sort(), ['code', 'message', 'ok'], `${label} 失败只应有 ok/code/message`);
  assert.equal(Object.getPrototypeOf(result), Object.prototype, `${label} 原型必须是 Object.prototype`);
  assert.equal(typeof result.toJSON, 'undefined', `${label} 不得有 toJSON`);
  assert.equal(typeof result.code, 'string');
  assert.match(result.code, /^trial_progress_(stale|conflict|invalid|unavailable|declined|missing)$/u, `${label} 安全码`);
  assert.equal(typeof result.message, 'string');
  assert.ok(result.message.length > 0, `${label} 应说明原因`);
  assertLosslessJson(result, `${label} 失败回包`);
  return result;
}

function refOf(rows, actor) {
  const row = rows.find(item => item.actor === actor);
  assert.ok(row, `应有 ${actor} 的公开行`);
  assert.equal(row.state, 'candidate', `${actor} 应是候选`);
  assert.equal(typeof row.ref, 'string');
  assert.ok(row.ref.length > 0);
  return row.ref;
}

function hasRemoveRetainHint(message) {
  return REMOVE_RETAIN_HINT.test(message);
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const key of Reflect.ownKeys(value)) deepFreeze(value[key]);
  return value;
}

/**
 * R1 宿主无损 JSON：递归自有键全是可枚举字符串数据键；无 Symbol、访问器、toJSON、异常原型、
 * 循环或共享引用；JSON 往返后 deepStrictEqual（不是只看同一个对象能不能 render）。
 */
function assertLosslessJson(value, label = '结果') {
  const seen = new Set();
  const visit = (node, path) => {
    if (node === null) return;
    const kind = typeof node;
    if (kind === 'string' || kind === 'boolean') return;
    if (kind === 'number') {
      assert.equal(Number.isFinite(node), true, `${label} ${path}: 必须是有限数`);
      return;
    }
    assert.equal(kind, 'object', `${label} ${path}: 只能是 JSON 值，实际 ${kind}`);
    assert.equal(seen.has(node), false, `${label} ${path}: 不得循环引用或共享对象引用`);
    seen.add(node);
    if (Array.isArray(node)) {
      assert.equal(Object.getPrototypeOf(node), Array.prototype, `${label} ${path}: 数组原型应为 Array.prototype`);
      assert.equal(typeof node.toJSON, 'undefined', `${label} ${path}: 不得有 toJSON`);
      for (const key of Reflect.ownKeys(node)) {
        assert.equal(typeof key, 'string', `${label} ${path}: 不得含 Symbol 键`);
        if (key === 'length') {
          const desc = Object.getOwnPropertyDescriptor(node, key);
          assert.equal(typeof desc.value, 'number', `${label} ${path}.length: 应为数字数据键`);
          continue;
        }
        assert.match(key, /^(0|[1-9]\d*)$/u, `${label} ${path}: 数组只可有索引键（实际 ${key}）`);
        const desc = Object.getOwnPropertyDescriptor(node, key);
        assert.equal(desc.enumerable, true, `${label} ${path}[${key}]: 数组元素必须可枚举`);
        assert.equal(Object.hasOwn(desc, 'get') || Object.hasOwn(desc, 'set'), false, `${label} ${path}[${key}]: 不得是访问器`);
        visit(desc.value, `${path}[${key}]`);
      }
      for (let index = 0; index < node.length; index += 1) {
        assert.equal(Object.hasOwn(node, index), true, `${label} ${path}: 数组不得空洞`);
      }
      return;
    }
    assert.equal(Object.getPrototypeOf(node), Object.prototype, `${label} ${path}: 原型应为 Object.prototype`);
    assert.equal(typeof node.toJSON, 'undefined', `${label} ${path}: 不得有 toJSON`);
    for (const key of Reflect.ownKeys(node)) {
      assert.equal(typeof key, 'string', `${label} ${path}: 不得含 Symbol 键 ${String(key)}`);
      const desc = Object.getOwnPropertyDescriptor(node, key);
      assert.ok(desc, `${label} ${path}.${key}: 应有属性描述符`);
      assert.equal(desc.enumerable, true, `${label} ${path}.${key}: 必须可枚举`);
      assert.equal(Object.hasOwn(desc, 'get') || Object.hasOwn(desc, 'set'), false, `${label} ${path}.${key}: 不得是访问器`);
      assert.equal(Object.hasOwn(desc, 'value'), true, `${label} ${path}.${key}: 必须是数据键`);
      visit(desc.value, `${path}.${key}`);
    }
  };
  visit(value, '$');
  const round = JSON.parse(JSON.stringify(value));
  assert.deepStrictEqual(round, value, `${label}: JSON 往返必须 deepStrictEqual`);
  return round;
}

/** R1 raw 精确分因：普通无损三键失败 + 旧安全码 + 逐字精确文案。 */
function assertExactFailure(result, expectedCode, expectedMessage, label) {
  reject(result, label);
  assert.equal(result.code, expectedCode, `${label} 旧安全码`);
  assert.equal(result.message, expectedMessage, `${label} raw 精确分因文案`);
  return result;
}

/**
 * 工具真实渲染（output.render 的模型可见文本）；分因与非泄漏都以它为准。
 * R1 后 raw 与 render 同文：render 必须逐字为 `[code] message`；独立 JSON 副本深冻结后也必须一致。
 */
function renderFreeze(f, result, label = '渲染') {
  const rendered = f.fx.render(CHAPTER, { action: 'freeze' }, result);
  assert.equal(typeof rendered, 'string', `${label} 应返回文本`);
  assert.ok(rendered.length > 0, `${label} 不应为空`);
  assert.equal(rendered, `[${result.code}] ${result.message}`, `${label} 应为 [code] message（raw 与 render 同文）`);
  const detached = deepFreeze(JSON.parse(JSON.stringify(result)));
  const detachedRender = f.fx.render(CHAPTER, { action: 'freeze' }, detached);
  assert.equal(detachedRender, rendered, `${label}: 独立 JSON 深冻结副本 render 必须与原件一致`);
  return rendered;
}

const LEAK_TOKENS = [
  LINES[0], LINES[1], ACTION, PRIVATE_A, PRIVATE_B, ...MATERIAL_LINES,
  '试读场景', '.json', '.md', '.writing', 'C:\\', '/tmp/', '/Users/',
];

function assertNoLeak(value, label) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  for (const token of LEAK_TOKENS) {
    assert.equal(text.includes(token), false, `${label} 不应泄漏 ${JSON.stringify(token)}：${text}`);
  }
}

/** 模型可见文案只能是缺句类：说清“本稿找不到原句/片段”，允许去掉 retain 重提；不得说成书位/资料变化。 */
function assertMissingCause(rendered, label) {
  assert.equal(MISSING_RE.test(rendered), true, `${label} 应说明本稿找不到要保留的原句/片段：${rendered}`);
  assert.equal(MULTI_RE.test(rendered), false, `${label} 不应混同为“多处命中”：${rendered}`);
  assert.equal(STALE_RE.test(rendered), false, `${label} 不应把缺句说成书位/资料已变化：${rendered}`);
  assert.equal(rendered.includes(GENERIC_STALE), false, `${label} 不得沿用旧通用 stale 文案：${rendered}`);
  assert.equal(rendered.includes(GENERIC_CONFLICT), false, `${label} 不得沿用旧 conflict 文案：${rendered}`);
  assert.equal(hasRemoveRetainHint(rendered), true, `${label} 对确证引用应给“去掉该 retain 后重新提交同一正文”的提示：${rendered}`);
}

/** 模型可见文案只能是多处命中类：说清同一原句出现多处，允许去掉 retain 重提；不得说成书位/资料变化。 */
function assertMultipleCause(rendered, label) {
  assert.equal(MULTI_RE.test(rendered), true, `${label} 应说明同一原句多处命中：${rendered}`);
  assert.equal(MISSING_RE.test(rendered), false, `${label} 不应混同为“本稿找不到原句”：${rendered}`);
  assert.equal(STALE_RE.test(rendered), false, `${label} 不应把多处命中说成书位/资料已变化：${rendered}`);
  assert.equal(rendered.includes(GENERIC_STALE), false, `${label} 不得沿用旧通用 stale 文案：${rendered}`);
  assert.equal(rendered.includes(GENERIC_CONFLICT), false, `${label} 不得沿用旧 conflict 文案：${rendered}`);
  assert.equal(hasRemoveRetainHint(rendered), true, `${label} 对确证引用应给“去掉该 retain 后重新提交同一正文”的提示：${rendered}`);
}

/** 模型可见文案是真实过期：书位/场景/资料已变化；不得给“去掉 retain 再重提”的提示。 */
function assertRealStaleCause(rendered, label) {
  assert.equal(STALE_RE.test(rendered), true, `${label} 应说明书位/场景/资料已变化或保留依据已过期：${rendered}`);
  assert.equal(MULTI_RE.test(rendered), false, `${label} 不应混同为“多处命中”：${rendered}`);
  assert.equal(hasRemoveRetainHint(rendered), false, `${label} 真实过期不得建议去掉 retain 重提：${rendered}`);
}

/** 模型可见文案是无权或无来源：不得说成缺句/多处/真实书位变化，不得给去掉 retain 的提示。 */
function assertUnauthorizedCause(rendered, label) {
  assert.equal(UNAUTH_RE.test(rendered), true, `${label} 应说明该 ref 当前不能保留/无本场试演来源：${rendered}`);
  assert.equal(STALE_RE.test(rendered), false, `${label} 不应说成书位/资料已变化：${rendered}`);
  assert.equal(MULTI_RE.test(rendered), false, `${label} 不应说成多处命中：${rendered}`);
  assert.equal(hasRemoveRetainHint(rendered), false, `${label} 不得建议去掉 retain 重提：${rendered}`);
  assert.equal(MISSING_RE.test(rendered), false, `${label} 不应说成本稿找不到原句：${rendered}`);
}

/** 当前书位、已选正文与持久记录都不能被一次被拒的 freeze 改动。 */
async function stateOf(f) {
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

function assertBookHeld(before, after, label) {
  assert.equal(after.text, before.text, `${label}：已选正文不应变化`);
  assert.equal(after.revision, before.revision, `${label}：已选版本不应变化`);
  assert.equal(after.order, before.order, `${label}：书位不应推进`);
  assert.equal(after.startText, before.startText, `${label}：start 读回正文不应变化`);
  assert.equal(after.startRevision, before.startRevision, `${label}：start 读回版本不应变化`);
  assert.equal(after.records, before.records, `${label}：持久书位记录不应变化`);
}

/* -------------------------------------------------------------------------- */
/* 宿主夹具：真实 apply 普通写作 + entryScene；fake subagents 只做结构化替身      */
/* -------------------------------------------------------------------------- */

async function entryBook(t) {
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
async function startBook(f) {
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

/** fake subagents：独立子会话替身 + 结构化回包；不读父上下文、不联网、不调用真实模型。 */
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
        // 在途永不完成：测试用 AbortController 取消第二拍（不 sleep 猜时序）。
        result = new Promise(() => {});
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

/** 第一拍：夏同说 LINES[0]，方五说 LINES[1]，都带私念（不得外泄）；第二拍起一律沉默。 */
function speakPair(record) {
  if (record.beat === 1 && record.actor === A) {
    return { outcome: 'speak', text: LINES[0], privateNote: PRIVATE_A };
  }
  if (record.beat === 1 && record.actor === B) {
    return { outcome: 'speak', text: LINES[1], privateNote: PRIVATE_B };
  }
  return { silent: true };
}

function bothHeard(rA, rB) {
  return [
    { ref: rA, to: B, channel: 'heard', fragment: LINES[0], recognized: true },
    { ref: rB, to: A, channel: 'heard', fragment: LINES[1], recognized: true },
  ];
}

function oralBrief(overrides = {}) {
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

function oldScene() {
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
async function entryTwoBeat(t, options = {}) {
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

/** 旧绑定 beat 路径两拍：attach → start → rehearse → respond。 */
async function oldTwoBeat(t, options = {}) {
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
async function chooseDraft(f, frozen, title) {
  const read = take(await f.chapter('read', { draftId: frozen.draftId }), 'read');
  assert.equal(read.text, frozen.text);
  assert.equal(read.revision, frozen.revision);
  take(await f.chapter('review', { draftId: frozen.draftId, ...REVIEW }), 'review');
  const shown = take(await f.chapter('preview', { draftId: frozen.draftId }), 'preview');
  assert.equal(shown.revision, frozen.revision);
  f.fx.answer(QUESTIONS.pick, label => label.includes(title));
  return take(await f.chapter('choose'), `choose ${title}`);
}

function carryOf(f) {
  const rows = [...f.fx.backend.rowsOf(PROGRESS).values()];
  assert.equal(rows.length, 1, '同一本书只有一条试读进度记录');
  return rows[0].carry;
}

/* -------------------------------------------------------------------------- */
/* 1. B1：逐字且唯一（入场路径）                                              */
/* -------------------------------------------------------------------------- */

test('B1 入场路径：逐字且唯一的两句原文可保留；未选不推进；choose 后按原版核对 carry 与下一场 prior', async t => {
  const { f, actors, first, second, rA, rB } = await entryTwoBeat(t);

  assert.deepEqual(first.rows.map(row => [row.actor, row.state, row.outcome, row.text]), [
    [A, 'candidate', 'speak', LINES[0]],
    [B, 'candidate', 'speak', LINES[1]],
  ]);
  assert.deepEqual(first.retainable, [], '第一拍不产 retainable');
  assert.deepEqual(second.retainable, [rA, rB], 'respond 后 retainable 是按 selected 顺序的已选 speak ref');
  assert.equal(actors.calls.length, 4, '第一拍 2 人 + 第二拍 2 人');
  // 公开 rows 本就应展示候选原话；私念与入场前生活材料不得出现在回包里。
  const publicTwoBeats = JSON.stringify([first, second]);
  for (const secret of [PRIVATE_A, PRIVATE_B, ...MATERIAL_LINES]) {
    assert.equal(publicTwoBeats.includes(secret), false, `公开回包不应含 ${JSON.stringify(secret)}`);
  }

  assert.equal(take(await f.progress('resume'), 'resume before freeze').text, FIRST);
  const frozen = take(await f.chapter('freeze', {
    chapterTitle: '保留B1', text: TEXTS.B1, retain: [rA, rB],
  }), 'freeze B1');
  assert.equal(frozen.text, TEXTS.B1);
  assert.equal(frozen.revision, sha(TEXTS.B1));
  assert.equal(actors.calls.length, 4, 'freeze(retain) 不重派演员');

  const beforeChoose = await stateOf(f);
  assert.equal(beforeChoose.text, FIRST, 'freeze 不推进已选书位');
  assert.equal(beforeChoose.order, 1);
  assert.equal(beforeChoose.startText, FIRST);

  const chosen = await chooseDraft(f, frozen, '保留B1');
  assert.equal(chosen.order, 2);
  assert.equal(actors.calls.length, 4, 'read/review/preview/choose 均不重派');
  assert.equal(take(await f.progress('resume'), 'resume after choose').text, TEXTS.B1);
  assert.deepEqual(carryOf(f), B1_CARRY, '按原版字段逐字进入 carry：两说 + 双向实收 heard');
  for (const carry of carryOf(f)) {
    assert.equal(TEXTS.B1.slice(carry.offset, carry.offset + carry.fragment.length), carry.fragment);
  }

  // 下一章首拍：原版按人继承 said/heard（不是靠正文猜）。
  take(await f.chapter('start'), 'chapter 2 start');
  const mark = actors.calls.length;
  f.fx.answer(ENTRY_BRIEF_ID, CONFIRM_BRIEF);
  take(await f.entry('propose', oralBrief({ at: '第三章开场前一刻' })), 'next propose');
  f.fx.answer(ENTRY_ACTORS_ID, CONFIRM_ACTORS);
  take(await f.entry('rehearse'), 'next rehearse');
  const nextCalls = actors.calls.slice(mark);
  assert.equal(nextCalls.length, 2);
  const packetOf = actor => nextCalls.find(call => call.actor === actor).packet;
  assert.deepEqual(packetOf(A).priorScene, {
    said: [{ text: LINES[0], times: 1 }],
    heard: [{ channel: 'heard', fragment: LINES[1], recognizedFrom: B, times: 1 }],
  });
  assert.deepEqual(packetOf(B).priorScene, {
    said: [{ text: LINES[1], times: 1 }],
    heard: [{ channel: 'heard', fragment: LINES[0], recognizedFrom: A, times: 1 }],
  });
  assert.equal(packetOf(A).priorActions, undefined);
  assert.equal(packetOf(B).priorActions, undefined);
});

/* -------------------------------------------------------------------------- */
/* 2. B1：逐字且唯一（旧绑定 beat 路径）                                      */
/* -------------------------------------------------------------------------- */

test('B1 旧绑定 beat 路径：逐字唯一保留成功；choose 后 carry 与下一场 prior 按原版继承', async t => {
  const { f, actors, first, second, rA, rB } = await oldTwoBeat(t);

  assert.deepEqual(first.rows.map(row => [row.actor, row.state, row.outcome, row.text]), [
    [A, 'candidate', 'speak', LINES[0]],
    [B, 'candidate', 'speak', LINES[1]],
  ]);
  assert.deepEqual(second.retainable, [rA, rB]);
  assert.equal(actors.calls.length, 4);
  const publicTwoBeats = JSON.stringify([first, second]);
  for (const secret of [PRIVATE_A, PRIVATE_B]) {
    assert.equal(publicTwoBeats.includes(secret), false, `旧绑定公开回包不应含 ${JSON.stringify(secret)}`);
  }

  const frozen = take(await f.chapter('freeze', {
    chapterTitle: '旧路保留B1', text: TEXTS.B1, retain: [rA, rB],
  }), 'old freeze B1');
  assert.equal(frozen.text, TEXTS.B1);
  assert.equal(frozen.revision, sha(TEXTS.B1));
  assert.equal(actors.calls.length, 4);

  const beforeChoose = await stateOf(f);
  assert.equal(beforeChoose.text, FIRST);
  assert.equal(beforeChoose.order, 1);

  const chosen = await chooseDraft(f, frozen, '旧路保留B1');
  assert.equal(chosen.order, 2);
  assert.equal(actors.calls.length, 4);
  assert.equal(take(await f.progress('resume'), 'resume after choose').text, TEXTS.B1);
  assert.deepEqual(carryOf(f), B1_CARRY, '旧绑定 beat 的 carry 与入场路径同源');

  take(await f.chapter('start'), 'old chapter 2 start');
  f.fx.answer(QUESTIONS.actors, ANSWERS.allowActors);
  const mark = actors.calls.length;
  take(await f.chapter('rehearse'), 'old next rehearse');
  const nextCalls = actors.calls.slice(mark);
  assert.equal(nextCalls.length, 2);
  const packetOf = actor => nextCalls.find(call => call.actor === actor).packet;
  assert.deepEqual(packetOf(A).priorScene, {
    said: [{ text: LINES[0], times: 1 }],
    heard: [{ channel: 'heard', fragment: LINES[1], recognizedFrom: B, times: 1 }],
  });
  assert.deepEqual(packetOf(B).priorScene, {
    said: [{ text: LINES[1], times: 1 }],
    heard: [{ channel: 'heard', fragment: LINES[0], recognizedFrom: A, times: 1 }],
  });
});

/* -------------------------------------------------------------------------- */
/* 3. B2/B3/B4：入场路径分因拒绝                                              */
/* -------------------------------------------------------------------------- */

test('B2/B3/B4 入场路径：raw 精确分因（旧安全码）、render 同文；不自动减 retain、不重派、不改书位、不泄漏', async t => {
  const { f, actors, rA, rB } = await entryTwoBeat(t);
  const before = await stateOf(f);
  assert.equal(before.text, FIRST);
  assert.equal(before.order, 1);
  assert.equal(actors.calls.length, 4);

  const cases = [
    { key: 'B2', text: TEXTS.B2, cause: 'missing', rawCode: 'trial_progress_stale', rawMessage: MISSING_MESSAGE },
    { key: 'B3', text: TEXTS.B3, cause: 'multiple', rawCode: 'trial_progress_conflict', rawMessage: MULTIPLE_MESSAGE },
    { key: 'B4', text: TEXTS.B4, cause: 'missing', rawCode: 'trial_progress_stale', rawMessage: MISSING_MESSAGE },
  ];
  const renders = {};
  for (const { key, text, cause, rawCode, rawMessage } of cases) {
    const result = assertExactFailure(await f.chapter('freeze', {
      chapterTitle: `入场-${key}`, text, retain: [rA, rB],
    }), rawCode, rawMessage, `入场 ${key}`);
    assertNoLeak(result.message, `入场 ${key} raw message`);
    assertNoLeak(JSON.stringify(result), `入场 ${key} raw 回包`);

    const rendered = renderFreeze(f, result, `入场 ${key}`);
    assertNoLeak(rendered, `入场 ${key} 渲染`);
    if (cause === 'missing') assertMissingCause(rendered, `入场 ${key}`);
    else assertMultipleCause(rendered, `入场 ${key}`);
    renders[key] = rendered;

    assert.equal(actors.calls.length, 4, `${key} 被拒不得重派演员`);
    assertBookHeld(before, await stateOf(f), `入场 ${key} 被拒后`);
  }
  assert.notEqual(renders.B3, renders.B2, '同句多处与找不到原句的模型可见文案必须可区分');
  assert.notEqual(renders.B3, renders.B4, '同句多处与一项缺失的模型可见文案必须可区分');

  // 真实 host trace 的 tool/result content 也走同一 render（不是只测函数返回值）。
  const trace = f.fx.trace().filter(item =>
    item.name === CHAPTER && item.isError === false && item.args?.action === 'freeze');
  const lastTrace = trace.at(-1);
  assert.ok(lastTrace, '应有 freeze 的 host trace');
  const lastContent = (lastTrace.content ?? []).map(block => block?.text ?? '').join('');
  assert.equal(lastContent, renders.B4, 'host trace 的 content 应等于工具真实 render');

  // 拒绝没有破坏同一 beat：随后拿逐字唯一的 B1 仍可正常保留，且不重派。
  const ok = take(await f.chapter('freeze', {
    chapterTitle: '拒绝后仍可保留', text: TEXTS.B1, retain: [rA, rB],
  }), '入场 拒绝后 B1');
  assert.equal(ok.revision, sha(TEXTS.B1));
  assert.equal(actors.calls.length, 4);
});

/* -------------------------------------------------------------------------- */
/* 4. B2/B3/B4：旧绑定 beat 路径分因拒绝                                      */
/* -------------------------------------------------------------------------- */

test('B2/B3/B4 旧绑定 beat 路径：raw 精确分因（旧安全码）、render 同文；不自动减 retain、不重派、不改书位、不泄漏', async t => {
  const { f, actors, rA, rB } = await oldTwoBeat(t);
  const before = await stateOf(f);
  assert.equal(before.text, FIRST);
  assert.equal(before.order, 1);
  assert.equal(actors.calls.length, 4);

  const cases = [
    { key: 'B2', text: TEXTS.B2, cause: 'missing', rawCode: 'trial_progress_stale', rawMessage: MISSING_MESSAGE },
    { key: 'B3', text: TEXTS.B3, cause: 'multiple', rawCode: 'trial_progress_conflict', rawMessage: MULTIPLE_MESSAGE },
    { key: 'B4', text: TEXTS.B4, cause: 'missing', rawCode: 'trial_progress_stale', rawMessage: MISSING_MESSAGE },
  ];
  const renders = {};
  for (const { key, text, cause, rawCode, rawMessage } of cases) {
    const result = assertExactFailure(await f.chapter('freeze', {
      chapterTitle: `旧绑定-${key}`, text, retain: [rA, rB],
    }), rawCode, rawMessage, `旧绑定 ${key}`);
    assertNoLeak(result.message, `旧绑定 ${key} raw message`);
    assertNoLeak(JSON.stringify(result), `旧绑定 ${key} raw 回包`);

    const rendered = renderFreeze(f, result, `旧绑定 ${key}`);
    assertNoLeak(rendered, `旧绑定 ${key} 渲染`);
    if (cause === 'missing') assertMissingCause(rendered, `旧绑定 ${key}`);
    else assertMultipleCause(rendered, `旧绑定 ${key}`);
    renders[key] = rendered;

    assert.equal(actors.calls.length, 4, `${key} 被拒不得重派演员`);
    assertBookHeld(before, await stateOf(f), `旧绑定 ${key} 被拒后`);
  }
  assert.notEqual(renders.B3, renders.B2, '同句多处与找不到原句的模型可见文案必须可区分');
  assert.notEqual(renders.B3, renders.B4, '同句多处与一项缺失的模型可见文案必须可区分');

  const ok = take(await f.chapter('freeze', {
    chapterTitle: '旧绑定拒绝后仍可保留', text: TEXTS.B1, retain: [rA, rB],
  }), '旧绑定 拒绝后 B1');
  assert.equal(ok.revision, sha(TEXTS.B1));
  assert.equal(actors.calls.length, 4);
});

/* -------------------------------------------------------------------------- */
/* 5. 去掉无效 retain 后重提同一正文（两路）                                   */
/* -------------------------------------------------------------------------- */

test('B2/B4 恢复（两路）：去掉无效 retain 后重提同一正文成功，不要求改回原话，carry 不留失效引用', async t => {
  for (const [label, setup] of [['入场路径', entryTwoBeat], ['旧绑定路径', oldTwoBeat]]) {
    // B2 全改写：第一次带 retain 被拒；主笔去掉 retain，同一正文重提成功，carry 为空。
    {
      const { f, actors, rA, rB } = await setup(t);
      const firstReject = assertExactFailure(await f.chapter('freeze', {
        chapterTitle: 'B2-先拒', text: TEXTS.B2, retain: [rA, rB],
      }), 'trial_progress_stale', MISSING_MESSAGE, `${label} B2 先拒`);
      assertMissingCause(renderFreeze(f, firstReject, `${label} B2 先拒`), `${label} B2 先拒`);
      assert.equal(actors.calls.length, 4);

      const frozen = take(await f.chapter('freeze', {
        chapterTitle: 'B2-无retain', text: TEXTS.B2,
      }), `${label} B2 去 retain 重提`);
      assert.equal(frozen.text, TEXTS.B2, '重提的是同一份改写正文，不要求改回原话');
      assert.equal(frozen.revision, sha(TEXTS.B2));
      assert.equal(actors.calls.length, 4, '重提不重派');
      const chosen = await chooseDraft(f, frozen, 'B2-无retain');
      assert.equal(chosen.order, 2);
      assert.deepEqual(carryOf(f), [], `${label}：去掉 retain 后 carry 为空，没有失效引用`);
      assert.equal(take(await f.progress('resume'), 'resume').text, TEXTS.B2);
      assert.equal(actors.calls.length, 4);
    }

    // B4 一项找得到、另一项找不到：只去掉缺失的 rB，保留 rA，同一正文重提成功。
    {
      const { f, actors, rA, rB } = await setup(t);
      const firstReject = assertExactFailure(await f.chapter('freeze', {
        chapterTitle: 'B4-先拒', text: TEXTS.B4, retain: [rA, rB],
      }), 'trial_progress_stale', MISSING_MESSAGE, `${label} B4 先拒`);
      assertMissingCause(renderFreeze(f, firstReject, `${label} B4 先拒`), `${label} B4 先拒`);
      assert.equal(actors.calls.length, 4);

      const frozen = take(await f.chapter('freeze', {
        chapterTitle: 'B4-只留rA', text: TEXTS.B4, retain: [rA],
      }), `${label} B4 只留 rA 重提`);
      assert.equal(frozen.text, TEXTS.B4, '重提的是同一份改写正文');
      assert.equal(frozen.revision, sha(TEXTS.B4));
      assert.equal(actors.calls.length, 4, '重提不重派');
      const chosen = await chooseDraft(f, frozen, 'B4-只留rA');
      assert.equal(chosen.order, 2);
      assert.deepEqual(carryOf(f), B4_CARRY, `${label}：只保留找得到的 rA，不含失效 rB 的片段`);
      assert.equal(JSON.stringify(carryOf(f)).includes(LINES[1]), false, '失效 rB 的原话不得进入 carry');
      assert.equal(take(await f.progress('resume'), 'resume').text, TEXTS.B4);
      assert.equal(actors.calls.length, 4);
    }
  }
});

/* -------------------------------------------------------------------------- */
/* 6. 真实过期：只改书位不改内容的漂移 + 资料变更                               */
/* -------------------------------------------------------------------------- */

test('真实书位漂移（同文只换 order）与资料变更：raw/render 说真实过期，不给去掉 retain 的提示', async t => {
  // 入场路径：先选择一份与首章一字不差同文的候选推进一章（order 1→2，正文/修订未变），
  // 再拿同一份 B1 正文 + 旧 refs 保留。如果只做文本检查会成功，必须因书位漂移拒绝。
  {
    const { f, actors, rA, rB } = await entryTwoBeat(t);
    const same = take(await f.chapter('freeze', { chapterTitle: '同文换位', text: FIRST }), 'freeze same-text');
    const chosen = await chooseDraft(f, same, '同文换位');
    assert.equal(chosen.order, 2);
    assert.equal(actors.calls.length, 4);
    const started = take(await f.chapter('start'), 'start chapter 2');
    assert.equal(started.order, 2);
    assert.equal(started.text, FIRST, '只改书位，已选正文一字未改');
    assert.equal(started.revision, sha(FIRST));

    const result = assertExactFailure(await f.chapter('freeze', {
      chapterTitle: '书位已变', text: TEXTS.B1, retain: [rA, rB],
    }), 'trial_progress_stale', STALE_MESSAGE, '入场真实过期');
    assertNoLeak(result.message, '入场真实过期 raw message');
    const rendered = renderFreeze(f, result, '入场真实过期');
    assertRealStaleCause(rendered, '入场真实过期');
    assertNoLeak(rendered, '入场真实过期 渲染');
    assert.equal(actors.calls.length, 4, '真实过期拒绝不重派');
    assert.equal(take(await f.progress('resume'), 'resume').text, FIRST);
    assert.equal(take(await f.chapter('start'), 'start still chapter 2').order, 2);
  }

  // 旧绑定 beat 路径：同文推进一章后旧 ref 已随 choose 丢弃；可以回“无本场试演来源”旧文案
  // 或真实过期文案，但不得说本稿缺句、不得建议去掉 retain。
  {
    const { f, actors, rA, rB } = await oldTwoBeat(t);
    const same = take(await f.chapter('freeze', { chapterTitle: '旧同文换位', text: FIRST }), 'old freeze same');
    await chooseDraft(f, same, '旧同文换位');
    take(await f.chapter('start'), 'old start chapter 2');

    const result = assertExactFailure(await f.chapter('freeze', {
      chapterTitle: '旧书位已变', text: TEXTS.B1, retain: [rA, rB],
    }), 'trial_progress_stale', OLD_STALE_MESSAGE, '旧绑定真实过期');
    const rendered = renderFreeze(f, result, '旧绑定真实过期');
    assert.equal(rendered, `[trial_progress_stale] ${OLD_STALE_MESSAGE}`, '无本场试演来源保持旧渲染');
    assert.equal(hasRemoveRetainHint(rendered), false, '不得建议去掉 retain 重提');
    assert.equal(MULTI_RE.test(rendered), false);
    assert.equal(MISSING_RE.test(rendered), false, '不得说成本稿找不到原句');
    assert.equal(actors.calls.length, 4);
  }

  // 旧绑定路径资料变更：respond 后改动 试读场景.json 的已定条件 → 真实过期，不是缺句。
  {
    const { f, actors, rA, rB } = await oldTwoBeat(t);
    const changed = oldScene();
    changed.author.locked = ['镇上改成了两家裁布铺'];
    await writeFile(join(f.root, '试读场景.json'), JSON.stringify(changed));

    const result = assertExactFailure(await f.chapter('freeze', {
      chapterTitle: '资料已变', text: TEXTS.B1, retain: [rA, rB],
    }), 'trial_progress_stale', MATERIAL_CHANGED_MESSAGE, '资料变更');
    assertNoLeak(result.message, '资料变更 raw message');
    const rendered = renderFreeze(f, result, '资料变更');
    assertRealStaleCause(rendered, '资料变更');
    assertNoLeak(rendered, '资料变更 渲染');
    assert.equal(actors.calls.length, 4, '资料变更拒绝不重派');
    assert.equal(take(await f.progress('resume'), 'resume').text, FIRST);
  }
});

/* -------------------------------------------------------------------------- */
/* 7. 入场路径：未选 / 伪造 ref / 旧场 / 未 respond / discard                  */
/* -------------------------------------------------------------------------- */

test('入场路径：未选、伪造 ref、旧场、未 respond、discard 均属无权或无来源，不诱导去掉 retain', async t => {
  // (1) 只选 rA，却带 [rA, rB]：rB 未选，不能保留，也不能悄悄只留 rA。
  {
    const { f, actors, rA, rB, second } = await entryTwoBeat(t, {
      selected: r => [r],
      deliveries: () => [],
    });
    assert.deepEqual(second.retainable, [rA], '未选的 rB 不在 retainable');
    const before = await stateOf(f);
    const result = assertExactFailure(await f.chapter('freeze', {
      chapterTitle: '未选B', text: TEXTS.B1, retain: [rA, rB],
    }), 'trial_progress_stale', UNAVAILABLE_MESSAGE, '入场未选 ref');
    const rendered = renderFreeze(f, result, '入场未选 ref');
    assertUnauthorizedCause(rendered, '入场未选 ref');
    assertNoLeak(result.message, '入场未选 ref raw');
    assertNoLeak(rendered, '入场未选 ref 渲染');
    assert.equal(actors.calls.length, 4);
    assertBookHeld(before, await stateOf(f), '入场未选 ref 被拒后');
  }

  // (2) 伪造 ref：既非保留范围，也无来源。
  {
    const { f, actors } = await entryTwoBeat(t);
    const before = await stateOf(f);
    const result = assertExactFailure(await f.chapter('freeze', {
      chapterTitle: '伪造ref', text: TEXTS.B1, retain: ['trial-retain-not-real'],
    }), 'trial_progress_stale', UNAVAILABLE_MESSAGE, '入场伪造 ref');
    const rendered = renderFreeze(f, result, '入场伪造 ref');
    assertUnauthorizedCause(rendered, '入场伪造 ref');
    assertNoLeak(result.message, '入场伪造 ref raw');
    assertNoLeak(rendered, '入场伪造 ref 渲染');
    assert.equal(actors.calls.length, 4);
    assertBookHeld(before, await stateOf(f), '入场伪造 ref 被拒后');
  }

  // (3) 只 rehearse、还没有 respond：还没有第二拍可保留项，不得说成缺句/书位变化。
  {
    const { f, actors, rA } = await entryTwoBeat(t, { respond: false });
    assert.equal(actors.calls.length, 2);
    const before = await stateOf(f);
    const result = assertExactFailure(await f.chapter('freeze', {
      chapterTitle: '未respond', text: TEXTS.B1, retain: [rA],
    }), 'trial_progress_stale', UNAVAILABLE_MESSAGE, '入场未 respond');
    const rendered = renderFreeze(f, result, '入场未 respond');
    assertUnauthorizedCause(rendered, '入场未 respond');
    assertNoLeak(rendered, '入场未 respond 渲染');
    assert.equal(actors.calls.length, 2, '未 respond 被拒不新增派发');
    assertBookHeld(before, await stateOf(f), '入场未 respond 被拒后');
  }

  // (4) 旧场：同一书位重新 propose 后，旧场 ref 已作废。
  {
    const { f, actors, rA, rB } = await entryTwoBeat(t);
    f.fx.answer(ENTRY_BRIEF_ID, CONFIRM_BRIEF);
    take(await f.entry('propose', oralBrief({ at: '另一场开场前' })), 'new propose same scope');
    const before = await stateOf(f);
    const result = assertExactFailure(await f.chapter('freeze', {
      chapterTitle: '旧场ref', text: TEXTS.B1, retain: [rA, rB],
    }), 'trial_progress_stale', UNAVAILABLE_MESSAGE, '入场旧场 ref');
    const rendered = renderFreeze(f, result, '入场旧场 ref');
    assertUnauthorizedCause(rendered, '入场旧场 ref');
    assertNoLeak(rendered, '入场旧场 ref 渲染');
    assert.equal(actors.calls.length, 4, '新 propose 不派演员，旧 ref 被拒也不重派');
    assertBookHeld(before, await stateOf(f), '入场旧场 ref 被拒后');
  }

  // (5) discard 后没有本场试演来源：保持旧的无来源文案，不得诱导去掉 retain。
  {
    const { f, actors, rA, rB } = await entryTwoBeat(t);
    take(await f.entry('discard'), 'discard');
    const before = await stateOf(f);
    const result = assertExactFailure(await f.chapter('freeze', {
      chapterTitle: '已discard', text: TEXTS.B1, retain: [rA, rB],
    }), 'trial_progress_stale', OLD_STALE_MESSAGE, '入场 discard 后');
    const rendered = renderFreeze(f, result, '入场 discard 后');
    assert.equal(rendered, `[trial_progress_stale] ${OLD_STALE_MESSAGE}`, '无本场试演来源保持旧渲染');
    assert.equal(hasRemoveRetainHint(rendered), false);
    assertNoLeak(rendered, '入场 discard 后');
    assert.equal(actors.calls.length, 4);
    assertBookHeld(before, await stateOf(f), '入场 discard 后');
  }
});

/* -------------------------------------------------------------------------- */
/* 8. 旧绑定 beat 路径：未选 / 伪造 ref / 未 respond / 无来源                   */
/* -------------------------------------------------------------------------- */

test('旧绑定路径：未选、伪造 ref、未 respond、无来源 raw 精确分因并保留旧安全码，都不诱导去掉 retain', async t => {
  // (1) 未选 rB，却带 [rA, rB]。
  {
    const { f, actors, rA, rB, second } = await oldTwoBeat(t, {
      selected: r => [r],
      deliveries: () => [],
    });
    assert.deepEqual(second.retainable, [rA]);
    const before = await stateOf(f);
    const result = assertExactFailure(await f.chapter('freeze', {
      chapterTitle: '旧未选B', text: TEXTS.B1, retain: [rA, rB],
    }), 'trial_progress_stale', UNAVAILABLE_MESSAGE, '旧绑定未选 ref');
    const rendered = renderFreeze(f, result, '旧绑定未选 ref');
    assertUnauthorizedCause(rendered, '旧绑定未选 ref');
    assertNoLeak(result.message, '旧绑定未选 ref raw');
    assertNoLeak(rendered, '旧绑定未选 ref 渲染');
    assert.equal(actors.calls.length, 4);
    assertBookHeld(before, await stateOf(f), '旧绑定未选 ref 被拒后');
  }

  // (2) 伪造 ref。
  {
    const { f, actors } = await oldTwoBeat(t);
    const before = await stateOf(f);
    const result = assertExactFailure(await f.chapter('freeze', {
      chapterTitle: '旧伪造ref', text: TEXTS.B1, retain: ['trial-retain-not-real'],
    }), 'trial_progress_stale', UNAVAILABLE_MESSAGE, '旧绑定伪造 ref');
    const rendered = renderFreeze(f, result, '旧绑定伪造 ref');
    assertUnauthorizedCause(rendered, '旧绑定伪造 ref');
    assertNoLeak(result.message, '旧绑定伪造 ref raw');
    assertNoLeak(rendered, '旧绑定伪造 ref 渲染');
    assert.equal(actors.calls.length, 4);
    assertBookHeld(before, await stateOf(f), '旧绑定伪造 ref 被拒后');
  }

  // (3) rehearse 后尚未 respond：旧文案如实说“请先完成本场试演”，无分因 hint。
  {
    const { f, actors, rA } = await oldTwoBeat(t, { respond: false });
    assert.equal(actors.calls.length, 2);
    const before = await stateOf(f);
    const result = assertExactFailure(await f.chapter('freeze', {
      chapterTitle: '旧未respond', text: TEXTS.B1, retain: [rA],
    }), 'trial_progress_stale', OLD_STALE_MESSAGE, '旧绑定未 respond');
    const rendered = renderFreeze(f, result, '旧绑定未 respond');
    assert.equal(rendered, `[trial_progress_stale] ${OLD_STALE_MESSAGE}`);
    assert.equal(hasRemoveRetainHint(rendered), false);
    assert.equal(MULTI_RE.test(rendered), false);
    assert.equal(MISSING_RE.test(rendered), false, '不得说成本稿找不到原句');
    assertNoLeak(rendered, '旧绑定未 respond');
    assert.equal(actors.calls.length, 2);
    assertBookHeld(before, await stateOf(f), '旧绑定未 respond 被拒后');
  }

  // (4) 无来源：没有 attach、没有试演，普通续章带 retain 冻结，逐字保留旧兼容文案。
  {
    const f = await entryBook(t);
    await startBook(f);
    const result = assertExactFailure(await f.chapter('freeze', {
      chapterTitle: '无来源', text: TEXTS.B1, retain: ['trial-retain-not-real'],
    }), 'trial_progress_stale', OLD_STALE_MESSAGE, '无来源');
    const rendered = renderFreeze(f, result, '无来源');
    assert.equal(rendered, `[trial_progress_stale] ${OLD_STALE_MESSAGE}`, '无试演来源保持逐字旧渲染');
    assert.equal(hasRemoveRetainHint(rendered), false);
    assertNoLeak(rendered, '无来源');
    assert.equal(take(await f.progress('resume'), 'resume').text, FIRST);
    assert.equal(take(await f.chapter('start'), 'start').order, 1);
  }
});

/* -------------------------------------------------------------------------- */
/* 9. 动作、可见部分与实际实收片段独立满足条件                               */
/* -------------------------------------------------------------------------- */

test('动作/实收片段独立校验：speak 动作缺失要拒；half_heard 同字多处要拒；补齐/唯一后成功', async t => {
  // (1) 夏同 speak 带 actionText，方五 heard 他的话并 saw 他的动作。
  const actionReply = record => {
    if (record.beat === 1 && record.actor === A) {
      return { outcome: 'speak', text: LINES[0], actionText: ACTION, privateNote: PRIVATE_A };
    }
    if (record.beat === 1 && record.actor === B) {
      return { outcome: 'speak', text: LINES[1], privateNote: PRIVATE_B };
    }
    return { silent: true };
  };
  {
    const { f, actors, rA, rB } = await entryTwoBeat(t, {
      reply: actionReply,
      deliveries: (a, b) => [
        { ref: a, to: B, channel: 'heard', fragment: LINES[0], recognized: true },
        { ref: a, to: B, channel: 'saw', fragment: ACTION, recognized: true },
        { ref: b, to: A, channel: 'heard', fragment: LINES[1], recognized: true },
      ],
    });
    const before = await stateOf(f);
    // 稿里两句原话都在，但说话时的动作不在：动作/可见片段独立失配，整次拒绝。
    const missingAction = assertExactFailure(await f.chapter('freeze', {
      chapterTitle: '动作缺失', text: TEXTS.B1, retain: [rA, rB],
    }), 'trial_progress_stale', MISSING_MESSAGE, '动作缺失');
    assertMissingCause(renderFreeze(f, missingAction, '动作缺失'), '动作缺失');
    assert.equal(actors.calls.length, 4);
    assertBookHeld(before, await stateOf(f), '动作缺失被拒后');

    // 补上动作片段后，原话/动作/实际 received(said/did/heard/saw) 全部唯一，才可保留。
    const fullText = `夏同说：“青布明日再裁。”她${ACTION}。方五应道：“我给你留着。”`;
    const atL0 = fullText.indexOf(LINES[0]);
    const atAction = fullText.indexOf(ACTION);
    const atL1 = fullText.indexOf(LINES[1]);
    assert.ok(atL0 > 0 && atAction > 0 && atL1 > 0);
    const frozen = take(await f.chapter('freeze', {
      chapterTitle: '动作齐全', text: fullText, retain: [rA, rB],
    }), '动作齐全');
    assert.equal(frozen.revision, sha(fullText));
    await chooseDraft(f, frozen, '动作齐全');
    assert.deepEqual(carryOf(f), [
      { holder: A, kind: 'said', fragment: LINES[0], offset: atL0 },
      { holder: A, kind: 'did', fragment: ACTION, offset: atAction },
      { holder: B, kind: 'heard', fragment: LINES[0], offset: atL0, recognizedFrom: A },
      { holder: B, kind: 'saw', fragment: ACTION, offset: atAction, recognizedFrom: A },
      { holder: B, kind: 'said', fragment: LINES[1], offset: atL1 },
      { holder: A, kind: 'heard', fragment: LINES[1], offset: atL1, recognizedFrom: B },
    ], '动作 did/saw 与实际 heard 都要按原版逐片段进入 carry');
    assert.equal(actors.calls.length, 4);
  }

  // (2) 夏同→方五是半听：实收片段是 '青布明日'（少于一整句、不补来源）。正文另一处再出现
  // 同样的半听片段时，即使完整原话唯一，实际 received 片段仍多处命中 → 整次拒绝。
  {
    const halfReach = [
      { from: A, to: B, sight: true, hearing: 'partial' },
      { from: B, to: A, sight: true, hearing: 'clear' },
    ];
    const { f, actors, rA, rB, second } = await entryTwoBeat(t, {
      brief: { reach: halfReach },
      deliveries: (a, b) => [
        { ref: a, to: B, channel: 'half_heard', fragment: '青布明日' },
        { ref: b, to: A, channel: 'heard', fragment: LINES[1], recognized: true },
      ],
    });
    assert.deepEqual(second.retainable, [rA, rB]);

    const unique = take(await f.chapter('freeze', {
      chapterTitle: '半听唯一', text: TEXTS.B1, retain: [rA, rB],
    }), '半听唯一');
    assert.equal(unique.revision, sha(TEXTS.B1));

    const before = await stateOf(f);
    const dupText = `青布明日，另有一说。${TEXTS.B1}`;
    const multiple = assertExactFailure(await f.chapter('freeze', {
      chapterTitle: '半听多处', text: dupText, retain: [rA, rB],
    }), 'trial_progress_conflict', MULTIPLE_MESSAGE, '半听多处');
    assertMultipleCause(renderFreeze(f, multiple, '半听多处'), '半听多处');
    assert.equal(actors.calls.length, 4);
    assertBookHeld(before, await stateOf(f), '半听多处被拒后');
  }
});

/* -------------------------------------------------------------------------- */
/* R1 桥夹具：真 createContinuityTool + 假 books + 自定义 externalCarry          */
/* -------------------------------------------------------------------------- */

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

/** 不经过 plugin.apply：真 a1a host + 真 createContinuityTool + 受控假 books，externalCarry 由用例提供。 */
async function bridgeBook(t, externalCarry) {
  const root = await mkdtemp(join(tmpdir(), 'full04-r1-b-bridge-'));
  const host = createA1aHost({ root, backend: createA1aBackend() });
  t.after(() => host.dispose());
  const agent = host.agent('r1-b-bridge', root);
  let book = bridgeBookInitial();
  const commits = [];
  const books = {
    async current() { return { ok: true, value: structuredClone(book) }; },
    async fromFormal() { return { ok: true, value: structuredClone(book) }; },
    async commit(_exec, _dir, expected, change) {
      commits.push({ expected: structuredClone(expected), change: structuredClone(change) });
      if (change?.kind === 'advance') {
        book = {
          selected: { generation: book.selected.generation + 1, chapter: structuredClone(change.child) },
          pin: book.pin,
          carry: change.carry.map(item => ({ ...item })),
        };
      }
      return { ok: true, value: structuredClone(book) };
    },
  };
  const runtime = createContinuityTool(host.ctx, {
    books,
    ...(externalCarry === undefined ? {} : { externalCarry }),
  });
  host.ctx.tools.register(runtime.tool);
  t.after(() => runtime.dispose());
  const definition = host.registered.get(CHAPTER);
  assert.ok(definition, '桥宿主应已注册续章工具');
  let seq = 0;
  const call = (action, args = {}) => host.call(CHAPTER, { action, ...args }, agent);
  take(await call('start'), 'bridge start');
  const runFreeze = (args, callId = `r1-b-bridge-freeze-${++seq}`) => definition.execute(
    { action: 'freeze', ...args },
    { agent, signal: new AbortController().signal, callId, log: { turn: 1, step: 1 } },
  );
  return {
    host, agent, definition, commits, call, runFreeze,
    fx: {
      render: (_name, action, value) =>
        definition.output.render({ action }, value).map(block => block?.text ?? '').join(''),
    },
  };
}

/* -------------------------------------------------------------------------- */
/* 10. R1 宿主无损 JSON 与分离深冻结副本 render                                */
/* -------------------------------------------------------------------------- */

test('R1 宿主无损 JSON：失败只有普通可枚举字符串三键，JSON 往返 deepStrictEqual；独立深冻结副本 render 同原件', async t => {
  const { f, actors, rA, rB } = await entryTwoBeat(t);
  const cases = [
    ['B2', TEXTS.B2, [rA, rB], 'trial_progress_stale', MISSING_MESSAGE],
    ['B3', TEXTS.B3, [rA, rB], 'trial_progress_conflict', MULTIPLE_MESSAGE],
    ['B4', TEXTS.B4, [rA, rB], 'trial_progress_stale', MISSING_MESSAGE],
    ['伪ref', TEXTS.B1, ['trial-retain-not-real'], 'trial_progress_stale', UNAVAILABLE_MESSAGE],
  ];
  for (const [key, text, retain, code, message] of cases) {
    const result = assertExactFailure(await f.chapter('freeze', {
      chapterTitle: `R1-无损-${key}`, text, retain,
    }), code, message, `R1 无损 ${key}`);

    // Reflect.ownKeys 全为字符串；无 Symbol / 不可枚举 / 访问器 / toJSON / 异常原型 / 循环 / 共享引用。
    const ownKeys = Reflect.ownKeys(result);
    assert.equal(ownKeys.every(ownKey => typeof ownKey === 'string'), true, `${key}: ownKeys 不得含 Symbol`);
    assert.equal(Object.getOwnPropertySymbols(result).length, 0, `${key}: 不得有 Symbol 属性`);
    assert.deepEqual([...ownKeys].sort(), ['code', 'message', 'ok'], `${key}: 只许三键`);
    assert.equal(Object.getPrototypeOf(result), Object.prototype, `${key}: 原型必须是 Object.prototype`);
    assert.equal(typeof result.toJSON, 'undefined', `${key}: 不得有 toJSON`);
    for (const ownKey of ownKeys) {
      const desc = Object.getOwnPropertyDescriptor(result, ownKey);
      assert.ok(desc, `${key}.${ownKey}: 应有描述符`);
      assert.equal(desc.enumerable, true, `${key}.${ownKey}: 必须可枚举`);
      assert.equal(Object.hasOwn(desc, 'get') || Object.hasOwn(desc, 'set'), false, `${key}.${ownKey}: 不得是访问器`);
      assert.equal(Object.hasOwn(desc, 'value'), true, `${key}.${ownKey}: 必须是数据键`);
    }
    assertLosslessJson(result, `R1 无损 ${key}`);

    // JSON 往返 deepStrictEqual；独立 JSON 副本深冻结后真实 output.render 与原件逐字一致，原因仍在。
    const round = JSON.parse(JSON.stringify(result));
    assert.deepStrictEqual(round, result, `${key}: JSON 往返必须 deepStrictEqual`);
    assert.deepEqual(Reflect.ownKeys(round), Reflect.ownKeys(result), `${key}: 往返后自有键应一致`);
    const detached = deepFreeze(JSON.parse(JSON.stringify(result)));
    assert.equal(Object.isFrozen(detached), true, `${key}: 独立副本应已深冻结`);
    const originalRender = f.fx.render(CHAPTER, { action: 'freeze' }, result);
    const detachedRender = f.fx.render(CHAPTER, { action: 'freeze' }, detached);
    assert.equal(originalRender, `[${result.code}] ${message}`, `${key}: 原件 render 应为 [code] 精确文案`);
    assert.equal(detachedRender, originalRender, `${key}: 深冻结 JSON 副本 render 必须与原件一致`);
    assertNoLeak(originalRender, `${key}: render 不应泄漏`);
    assertNoLeak(detachedRender, `${key}: 深冻结副本 render 不应泄漏`);
  }
  assert.equal(actors.calls.length, 4, '无损与副本检查不重派演员');
});

/* -------------------------------------------------------------------------- */
/* 11. R1 自定义 externalCarry：reason 映射与“conflict 不冒充同句多处”          */
/* -------------------------------------------------------------------------- */

test('R1 自定义 externalCarry：conflict 无 reason 不称同句多处；reason/code 精确映射；旧无桥与 slice 文案保留', async t => {
  const draft = '第二稿。\n';
  const cases = [
    // 无 reason：按旧 code 兜底；conflict 只能是一般歧义冲突（绝不能宣称同句/同刻多处）。
    ['无reason-conflict', { ok: false, code: 'conflict' }, 'trial_progress_conflict', AMBIGUOUS_CONFLICT_MESSAGE, 'ambiguous'],
    ['无reason-blocked', { ok: false, code: 'blocked' }, 'trial_progress_stale', UNAVAILABLE_MESSAGE, 'unauth'],
    ['无reason-stale', { ok: false, code: 'stale' }, 'trial_progress_stale', STALE_MESSAGE, 'stale'],
    ['无reason-missing', { ok: false, code: 'missing' }, 'trial_progress_stale', MISSING_MESSAGE, 'missing'],
    // 带 C 的普通数据 reason：reason 决定精确文案。
    ['ambiguous_state', { ok: false, code: 'conflict', reason: 'ambiguous_state' }, 'trial_progress_conflict', AMBIGUOUS_CONFLICT_MESSAGE, 'ambiguous'],
    ['quote_multiple', { ok: false, code: 'conflict', reason: 'quote_multiple' }, 'trial_progress_conflict', MULTIPLE_MESSAGE, 'multiple'],
    ['quote_missing', { ok: false, code: 'missing', reason: 'quote_missing' }, 'trial_progress_stale', MISSING_MESSAGE, 'missing'],
    ['ref_unavailable', { ok: false, code: 'blocked', reason: 'ref_unavailable' }, 'trial_progress_stale', UNAVAILABLE_MESSAGE, 'unauth'],
    ['no_source', { ok: false, code: 'blocked', reason: 'no_source' }, 'trial_progress_stale', UNAVAILABLE_MESSAGE, 'unauth'],
    ['stale-reason', { ok: false, code: 'stale', reason: 'stale' }, 'trial_progress_stale', STALE_MESSAGE, 'stale'],
    ['slice_mismatch', { ok: false, code: 'stale', reason: 'slice_mismatch' }, 'trial_progress_stale', SLICE_MESSAGE, 'slice'],
  ];
  for (const [name, ret, code, message, kind] of cases) {
    const bridge = await bridgeBook(t, async () => structuredClone(ret));
    const result = assertExactFailure(
      await bridge.runFreeze({ chapterTitle: `桥-${name}`, text: draft, retain: ['ref-1'] }),
      code, message, `externalCarry ${name}`,
    );
    const rendered = renderFreeze(bridge, result, `externalCarry ${name}`);
    assertNoLeak(result.message, `externalCarry ${name} raw`);
    assertNoLeak(rendered, `externalCarry ${name} 渲染`);
    if (kind === 'ambiguous') {
      assert.equal(result.message === MULTIPLE_MESSAGE, false, `${name}: 一般歧义冲突不得复用同句多处文案`);
      assert.equal(MULTI_RE.test(result.message), false, `${name}: 一般歧义冲突不得宣称同句/同刻多处`);
      assert.equal(MISSING_RE.test(result.message), false, `${name}: 一般歧义冲突不得说成本稿找不到原句`);
      assert.equal(hasRemoveRetainHint(result.message), false, `${name}: 一般歧义冲突不得建议去掉 retain`);
      assert.match(result.message, /(歧义|多个|无法唯一)/u, `${name}: 应是一般歧义冲突文案`);
      assert.equal(MULTI_RE.test(rendered), false, `${name}: render 也不得混入多处`);
    } else if (kind === 'multiple') {
      assertMultipleCause(result.message, name);
    } else if (kind === 'missing') {
      assertMissingCause(result.message, name);
    } else if (kind === 'unauth') {
      assertUnauthorizedCause(result.message, name);
    } else if (kind === 'stale') {
      assertRealStaleCause(result.message, name);
    } else if (kind === 'slice') {
      assert.equal(result.message, SLICE_MESSAGE, `${name}: slice 旧逐字文案`);
      assert.equal(MULTI_RE.test(result.message), false, `${name}: slice 不得说成多处`);
      assert.equal(hasRemoveRetainHint(result.message), false, `${name}: slice 不得建议去掉 retain`);
    }
    assert.equal(bridge.commits.length, 0, `${name}: 拒绝不得提交或推进书位`);
  }

  // 旧无桥（externalCarry === undefined）：旧 no-source 文案逐字保留，不改成新分因。
  {
    const bridge = await bridgeBook(t, undefined);
    const result = assertExactFailure(
      await bridge.runFreeze({ chapterTitle: '桥-无桥', text: draft, retain: ['ref-1'] }),
      'trial_progress_stale', OLD_STALE_MESSAGE, 'externalCarry 无桥',
    );
    assert.equal(renderFreeze(bridge, result, 'externalCarry 无桥'), `[trial_progress_stale] ${OLD_STALE_MESSAGE}`);
    assert.equal(hasRemoveRetainHint(result.message), false);
    assert.equal(bridge.commits.length, 0);
  }

  // 工具自身 post-carry slice 校验：旧逐字 slice 文案保留（不是“真实过期”，也不建议去掉 retain）。
  {
    const bridge = await bridgeBook(t, async () => ({
      ok: true, value: [{ holder: A, kind: 'said', fragment: '灯亮了。', offset: 0 }],
    }));
    const result = assertExactFailure(
      await bridge.runFreeze({ chapterTitle: '桥-坏offset', text: '第二稿。\n灯亮了。\n', retain: ['ref-1'] }),
      'trial_progress_stale', SLICE_MESSAGE, 'externalCarry 坏 offset',
    );
    assert.equal(renderFreeze(bridge, result, 'externalCarry 坏 offset'), `[trial_progress_stale] ${SLICE_MESSAGE}`);
    assert.equal(hasRemoveRetainHint(result.message), false);
    assert.equal(bridge.commits.length, 0);
  }

  // 正例：自定义 externalCarry 给合法 carry → freeze 成功，不影响旧桥正例。
  {
    const text = '第二稿。\n灯亮了。\n';
    const at = text.indexOf('灯亮了。');
    const bridge = await bridgeBook(t, async () => ({
      ok: true, value: [{ holder: A, kind: 'said', fragment: '灯亮了。', offset: at }],
    }));
    const frozen = take(await bridge.runFreeze({ chapterTitle: '桥-好carry', text, retain: ['ref-1'] }), 'externalCarry 好 carry');
    assert.equal(frozen.text, text);
    assert.equal(frozen.revision, sha(text));
    assert.equal(bridge.commits.length, 0);
  }
});

/* -------------------------------------------------------------------------- */
/* 12. R1 并发同 callId 失败、重放、换参与交错                                 */
/* -------------------------------------------------------------------------- */

test('R1 并发同 callId 失败、重放、换参与交错：结果普通三键无损且一致，不重派、不改书位', async t => {
  const { f, actors, rA, rB } = await entryTwoBeat(t);
  const before = await stateOf(f);
  assert.equal(actors.calls.length, 4);
  const definition = f.fx.host.registered.get(CHAPTER);
  assert.ok(definition, '续章工具应已注册');
  let seq = 0;
  const runFreeze = (callId, args) => definition.execute(
    { action: 'freeze', ...args },
    { agent: f.agent, signal: new AbortController().signal, callId, log: { turn: 1, step: 1 } },
  );
  const b2 = { chapterTitle: 'R1并发-B2', text: TEXTS.B2, retain: [rA, rB] };
  const b3 = { chapterTitle: 'R1并发-B3', text: TEXTS.B3, retain: [rA, rB] };

  // 同一 callId 同一参数并发：inFlight 共享，两个都拿到相同的普通三键失败。
  const sameId = `r1-b-same-${++seq}`;
  const [firstCopy, secondCopy] = await Promise.all([runFreeze(sameId, b2), runFreeze(sameId, b2)]);
  assertExactFailure(firstCopy, 'trial_progress_stale', MISSING_MESSAGE, '并发同 callId 第一份');
  assertExactFailure(secondCopy, 'trial_progress_stale', MISSING_MESSAGE, '并发同 callId 第二份');
  assert.deepStrictEqual(secondCopy, firstCopy, '并发同 callId 的两份失败结果应逐字段一致');
  assert.equal(JSON.stringify(secondCopy), JSON.stringify(firstCopy));
  assert.equal(actors.calls.length, 4);
  assertBookHeld(before, await stateOf(f), '并发同 callId 后');

  // 完成后重放同 callId + 同参 → previous.refusal 也必须普通三键、同文案。
  const replay = await runFreeze(sameId, b2);
  assertExactFailure(replay, 'trial_progress_stale', MISSING_MESSAGE, '重放同 callId');
  assert.deepStrictEqual(replay, firstCopy);
  assert.equal(JSON.stringify(replay), JSON.stringify(firstCopy));
  assert.equal(actors.calls.length, 4);
  assertBookHeld(before, await stateOf(f), '重放同 callId 后');

  // 同 callId 换参：仍走请求身份冲突（旧安全码 conflict），但不得拿“同句多处”冒充。
  const swapped = await runFreeze(sameId, b3);
  assert.equal(swapped?.ok, false, '同 callId 换参应失败');
  assert.equal(swapped.code, 'trial_progress_conflict', '同 callId 换参应是 conflict 安全码');
  reject(swapped, '同 callId 换参');
  assert.equal(MULTI_RE.test(swapped.message), false, '换参冲突不得声称同句多处');
  assert.equal(hasRemoveRetainHint(swapped.message), false, '换参冲突不得建议去掉 retain');
  assert.equal(actors.calls.length, 4);

  // 两个不同 callId 交错（并发）：各自按自己的正文分因，互不串。
  const interleaved = await Promise.all([
    runFreeze(`r1-b-int-a-${++seq}`, b2),
    runFreeze(`r1-b-int-b-${++seq}`, b3),
  ]);
  assertExactFailure(interleaved[0], 'trial_progress_stale', MISSING_MESSAGE, '交错 A（B2）');
  assertExactFailure(interleaved[1], 'trial_progress_conflict', MULTIPLE_MESSAGE, '交错 B（B3）');
  assert.equal(interleaved[0].message === interleaved[1].message, false);
  assert.equal(actors.calls.length, 4);
  assertBookHeld(before, await stateOf(f), '交错不同 callId 后');

  // 同一新 callId 并发换参：先进入者按 B2 失败，后来者直接旧 conflict 安全码（普通三键无损）。
  const raceId = `r1-b-race-${++seq}`;
  const [winner, loser] = await Promise.all([runFreeze(raceId, b2), runFreeze(raceId, b3)]);
  assertExactFailure(winner, 'trial_progress_stale', MISSING_MESSAGE, '并发换参先入者');
  assert.equal(loser?.ok, false, '并发换参后来者应失败');
  assert.equal(loser.code, 'trial_progress_conflict', '并发换参后来者应 conflict 安全码');
  reject(loser, '并发换参后来者');
  assert.equal(MULTI_RE.test(loser.message), false, '并发换参后来者不得声称同句多处');
  assert.equal(hasRemoveRetainHint(loser.message), false);
  assert.equal(actors.calls.length, 4);

  // 这一串失败/重放/交错之后，同一 beat 仍可正常按逐字唯一 B1 保留（未被污染、不重派）。
  const ok = take(await f.chapter('freeze', { chapterTitle: 'R1并发后B1', text: TEXTS.B1, retain: [rA, rB] }), '并发后 B1');
  assert.equal(ok.revision, sha(TEXTS.B1));
  assert.equal(actors.calls.length, 4);
  assert.equal(take(await f.progress('resume'), 'resume after concurrency').text, FIRST);
});

/* -------------------------------------------------------------------------- */
/* 13. R1 取消第二拍后旧 retain：旧 no-source 文案保留                         */
/* -------------------------------------------------------------------------- */

test('R1 取消第二拍后旧 retain：保持旧 no-source 逐字文案、普通三键无损、不重派', async t => {
  let releaseSecond;
  const secondStarted = new Promise(resolve => { releaseSecond = resolve; });
  let armed = false;
  const { f, actors, rA, rB } = await entryTwoBeat(t, {
    respond: false,
    reply: record => {
      if (record.beat === 1 && record.actor === A) return { outcome: 'speak', text: LINES[0] };
      if (record.beat === 1 && record.actor === B) return { outcome: 'speak', text: LINES[1] };
      if (!armed) { armed = true; releaseSecond(); }
      return { hang: true };
    },
  });
  assert.equal(actors.calls.length, 2, '取消前只有第一拍 2 人');
  const entryDefinition = f.fx.host.registered.get(ENTRY);
  assert.ok(entryDefinition, '入场工具应已注册');
  const controller = new AbortController();
  const pending = entryDefinition.execute({
    action: 'respond',
    selected: [rA, rB],
    deliveries: [
      { ref: rA, to: B, channel: 'heard', fragment: LINES[0], recognized: true },
      { ref: rB, to: A, channel: 'heard', fragment: LINES[1], recognized: true },
    ],
  }, { agent: f.agent, signal: controller.signal, callId: 'r1-b-cancel-respond', log: { turn: 1, step: 1 } });
  await secondStarted;
  controller.abort();
  const cancelled = await pending;
  assert.equal(cancelled?.ok, false, '取消第二拍应失败');
  assert.equal(cancelled.code, 'entry_scene_declined', '取消第二拍应是 entry_scene_declined');
  assert.equal(take(await f.progress('resume'), '取消后 resume').text, FIRST, '取消的候选不得成为事实');

  const callsAfterCancel = actors.calls.length;
  const before = await stateOf(f);
  const result = assertExactFailure(await f.chapter('freeze', {
    chapterTitle: '取消后旧ref', text: TEXTS.B1, retain: [rA, rB],
  }), 'trial_progress_stale', OLD_STALE_MESSAGE, '取消后旧 retain');
  assert.equal(renderFreeze(f, result, '取消后旧 retain'), `[trial_progress_stale] ${OLD_STALE_MESSAGE}`);
  assert.equal(hasRemoveRetainHint(result.message), false, '取消后旧 ref 不得被建议去掉 retain');
  assert.equal(actors.calls.length, callsAfterCancel, '取消后旧 retain 被拒不重派');
  assertBookHeld(before, await stateOf(f), '取消后旧 retain 被拒后');
});
