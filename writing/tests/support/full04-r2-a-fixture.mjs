/**
 * 全线 04 R2 · A 线（task-15）启动证据反例的独立夹具。
 *
 * 只用本文件自造的合成书/材料/人物与现有离线替身（真实公开 apply + a1a 宿主 +
 * fake subagents）；不导入 C 的夹具、不读任务包、不读真实作品、不联网、不调真实模型。
 *
 * 人物可一/二/三人；第二拍只走真实公开 `writing_entry_scene` 的 propose → rehearse →
 * respond，且来源为合成 Markdown（这样运行中改来源会真实触发 stateLive 失效）。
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
export const ENTRY_READ_ID = 'entry-scene-read';
export const ENTRY_BRIEF_ID = 'entry-scene-brief';
export const ENTRY_ACTORS_ID = 'entry-scene-actors';
export const CONFIRM_READ = '允许只读这份资料';
export const CONFIRM_BRIEF = '使用本场开场提案';
export const CONFIRM_ACTORS = '允许本场试演';
export const R2_CONFIG = { ...NORMAL, entryScene: true };
export const REVIEW = { verdict: 'pass', summary: '已与这一版原文逐字核对。', findings: [] };

export const FIRST = '首章原文。\n\n风从旧码头吹过。\n';
export const R2_MD_PATH = '资料/合成.md';
export const R2_PEOPLE = {
  one: ['甲'],
  two: ['甲', '乙'],
  three: ['甲', '乙', '丙'],
};
export const R2_QUOTE = {
  '甲': '甲正在理麻线。',
  '乙': '乙正在看灶火。',
  '丙': '丙正在擦桌面。',
};
export const R2_SPEAK = {
  '甲': '先把麻线收好。',
  '乙': '门我来关上。',
  '丙': '水还温着。',
};

export function mdTextFor(people) {
  return ['# 合成资料', '', ...people.map(name => R2_QUOTE[name]), ''].join('\n');
}

export function mdChangedFor(people) {
  return `${mdTextFor(people)}后补一句：门外起风了。\n`;
}

export async function r2Book(t, options = {}) {
  const config = {
    ...R2_CONFIG,
    ...(options.actorStage === undefined ? {} : { actorStage: options.actorStage }),
  };
  const fx = await createBook(t, { config });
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

/** 真实走完首章 prepare → review → preview → remember → start（续章模式）。 */
export async function startBook(f) {
  const prepared = await f.opening('prepare', { chapterTitle: '首章', text: FIRST });
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  const ref = { draftId: prepared.draftId, revision: prepared.revision };
  const reviewed = await f.opening('review', { ...ref, ...REVIEW });
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  const shown = await f.opening('preview', ref);
  assert.equal(shown.ok, true, JSON.stringify(shown));
  f.fx.answer(QUESTIONS.consent, ANSWERS.remember);
  const remembered = await f.progress('remember');
  assert.equal(remembered.ok, true, JSON.stringify(remembered));
  const started = await f.chapter('start');
  assert.equal(started.ok, true, JSON.stringify(started));
  assert.equal(started.text, FIRST);
  assert.equal(started.order, 1);
  return started;
}

/**
 * 离线 fake subagents：逐人记录 starts（startActivation 被调用）/prompts（实际完整 prompt）/
 * replies（回包落定）/handles（startActivation 已返回句柄 = 已确认宿主启动）。
 * 测试可在 beforeActivation / resultGate 上用 Promise gate 精确停在指定阶段（不 sleep）。
 */
export function installR2Actors(f, options = {}) {
  const log = { starts: [], prompts: [], replies: [], handles: [] };
  const control = {
    beforeActivation: options.beforeActivation,
    resultGate: options.resultGate,
    onHandle: options.onHandle,
  };
  const counts = new Map();
  const reply = options.reply ?? (() => ({ silent: true }));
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
      log.starts.push(record);
      log.prompts.push(prompt);
      markActorObserved(spec.childId, ['structured_output']);
      if (control.beforeActivation !== undefined) await control.beforeActivation(record);
      const result = (async () => {
        if (control.resultGate !== undefined) await control.resultGate(record);
        const choice = (await reply(record)) ?? { silent: true };
        log.replies.push({ actor: record.actor, beat, choice });
        const structured = choice.silent === true
          ? { outcome: 'silent', text: '' }
          : {
            outcome: choice.outcome,
            text: choice.text ?? '',
            ...(choice.actionText === undefined ? {} : { actionText: choice.actionText }),
            ...(choice.privateNote === undefined ? {} : { privateNote: choice.privateNote }),
          };
        return { stopReason: 'completed', structured };
      })();
      const handle = {
        childId: spec.childId,
        name: 'actor-child',
        messageId: `M${log.starts.length}`,
        result,
        async dispose() {},
      };
      log.handles.push(record);
      if (control.onHandle !== undefined) control.onHandle(record);
      return handle;
    },
  };
  f.fx.host.services.set('agentPresets', {
    resolve: async id => ({ id }),
    readDocument: async id => ({ agentPreset: id, content: actorPresetDocument() }),
    register: async () => async () => {},
  });
  f.fx.host.services.set('llm', { resolveCallConfig: async config => ({ ...config }) });
  f.fx.host.services.set('subagents', fakes);
  log.control = control;
  return log;
}

/**
 * 在“已经 runtimeEntered、尚未到启动前复核”的关口挂一个可控 Promise gate：
 * 只在 native actor runtime 的 run() 内部 preflight 读预设（调用栈含 Object.run + runActor）
 * 时暂停；不在 dispatchBeat 的派发前 preflight、也不是 resolveCallConfig（第二拍复用配置，
 * 不会调用）上等。不读源码序号、不数 fs 读源次数、不 sleep。
 */
export function gateRuntimeRunPreflight(f, expect) {
  const presets = f.fx.host.services.get('agentPresets');
  assert.ok(presets !== undefined, '应有 agentPresets 服务');
  const original = presets.readDocument.bind(presets);
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  let count = 0;
  presets.readDocument = async function readDocumentGated(...args) {
    const stack = new Error().stack ?? '';
    if (stack.includes('Object.run') && stack.includes('runActor')) {
      count += 1;
      if (count === expect) entered.resolve(count);
      await release.promise;
    }
    return original(...args);
  };
  return {
    entered: entered.promise,
    release,
    count: () => count,
    restore() { presets.readDocument = original; },
  };
}

export function refOf(rows, actor) {
  const row = rows.find(item => item.actor === actor);
  assert.ok(row, `应有 ${actor} 的公开行`);
  assert.equal(row.state, 'candidate', `${actor} 应是候选`);
  assert.equal(typeof row.ref, 'string');
  assert.ok(row.ref.length > 0);
  return row.ref;
}

/** 真实 propose（Markdown 来源，需读许可 + 提案确认）→ rehearse（需演员许可）→ 第一拍候选。 */
export async function firstBeatMarkdown(t, options = {}) {
  const people = options.people ?? R2_PEOPLE.two;
  const f = await r2Book(t, options);
  await startBook(f);
  const sourceFile = join(f.root, R2_MD_PATH);
  await mkdir(dirname(sourceFile), { recursive: true });
  await writeFile(sourceFile, mdTextFor(people), 'utf8');
  const actors = installR2Actors(f, { ...options, reply: options.reply ?? speakFirst });
  f.fx.answer(ENTRY_READ_ID, CONFIRM_READ);
  f.fx.answer(ENTRY_BRIEF_ID, CONFIRM_BRIEF);
  const brief = {
    sourcePath: R2_MD_PATH,
    owner: '合成作者',
    cutoff: '首章之后、第二场开始之前',
    at: '第二场开场前一刻',
    place: '合成屋',
    protagonist: people[0],
    locked: ['合成屋只有一盏灯'],
    reserved: ['后屋的钥匙'],
    people: people.map(name => ({
      name,
      life: [{ kind: 'doing', text: R2_QUOTE[name], basis: 'fixed', quote: R2_QUOTE[name] }],
    })),
    ...(people.length > 1 ? {
      reach: people.flatMap(from => people.filter(to => to !== from).map(to => ({
        from, to, sight: true, hearing: 'clear',
      }))),
    } : {}),
  };
  const proposed = await f.entry('propose', brief);
  assert.equal(proposed.ok, true, `propose 应成功：${JSON.stringify(proposed).slice(0, 600)}`);
  f.fx.answer(ENTRY_ACTORS_ID, CONFIRM_ACTORS);
  const first = await f.entry('rehearse');
  assert.equal(first.ok, true, `first beat 应成功：${JSON.stringify(first).slice(0, 600)}`);
  const refs = Object.fromEntries(people.map(name => [name, refOf(first.rows, name)]));
  const texts = Object.fromEntries(people.map(name => [name, R2_SPEAK[name]]));
  return { f, actors, first, people, refs, texts, sourceFile };
}

/** 第一拍默认回复：每人一句 speak（由 firstBeatMarkdown 的 options.reply 可改）。 */
export function speakFirst(record) {
  if (record.beat === 1) {
    const text = R2_SPEAK[record.actor];
    return text === undefined ? { silent: true } : { outcome: 'speak', text };
  }
  return { silent: true };
}

/** 第二拍合法转送参数：一人只选不转送；二人/三人选所有发言并互相 heard。 */
export function respondArgsFor(setup) {
  const { people, refs, texts } = setup;
  if (people.length === 1) {
    return { selected: [refs[people[0]]], deliveries: [] };
  }
  const deliveries = [];
  for (const from of people) {
    for (const to of people) {
      if (from === to) continue;
      deliveries.push({ ref: refs[from], to, channel: 'heard', fragment: texts[from], recognized: true });
    }
  }
  return { selected: people.map(name => refs[name]), deliveries };
}

export async function changeSource(f, people, extra = '') {
  await writeFile(join(f.root, R2_MD_PATH), `${mdTextFor(people)}${extra}`, 'utf8');
}

/** 立刻让出事件循环（不 sleep 猜时序；只用于已由 Promise gate 确认的阶段之后）。 */
export function tick() {
  return new Promise(resolve => setImmediate(resolve));
}

/* -------------------------------------------------------------------------- */
/* 文案语义判据（允许 lead 调整措辞；只钉必须成立/必须不成立的语义）              */
/* -------------------------------------------------------------------------- */

export const OLD_WRONG_CLAIM = [
  '有启动尝试或已确认启动为证',
  '转送可能已被本地替身读到',
  '本地替身',
];

/** 生产文案不得出现“本地替身”；也不得在无宿主启动证据时套用旧“启动尝试/已确认”话术。 */
export function assertNoLocalDouble(message, label) {
  for (const token of OLD_WRONG_CLAIM) {
    assert.equal(message.includes(token), false, `${label}: 不得出现旧错误主张「${token}」：${message}`);
  }
}

/** 只进本地（runtimeEntered>0 且宿主计数全 0）时，不得称可能已被演员/本地替身读到。 */
export function assertNotClaimedReadByActor(message, label) {
  assert.equal(/可能(?:已经)?被.{0,12}(?:演员|人物|本地替身|本地运行端).{0,4}读到/.test(message), false,
    `${label}: 只进本地不得称可能已被演员读到：${message}`);
  assert.equal(/转送可能已被读到/.test(message), false, `${label}: 只进本地不得称转送可能已被读到：${message}`);
}

export function assertNoDeliveredClaim(message, label) {
  // 不得把“已启动/尝试启动”写成必然送达、角色知情、结果可用或已扣费。
  for (const pattern of [
    /已(经)?送达/,
    /角色(已经|已)?知情/,
    /结果(已经|已)?可用/,
    /已(经)?扣费/,
    /已(经)?计费/,
  ]) {
    if (pattern.test(message)) {
      // 否定句（不得/不能/不是/未/无法/未知…）允许出现；只在没有否定语境时判失败。
      for (const match of message.matchAll(new RegExp(pattern.source, 'gu'))) {
        const at = match.index ?? 0;
        const around = message.slice(Math.max(0, at - 30), at + match[0].length + 16);
        if (!/(不得|不能|不是|并非|不等同|不等于|未确认|未知|未发送|无法|不冒|不把)/.test(around)) {
          assert.fail(`${label}: 不得声称送达/知情/可用/扣费：「${around}」：${message}`);
        }
      }
    }
  }
}

export { ANSWERS, QUESTIONS, sha };
