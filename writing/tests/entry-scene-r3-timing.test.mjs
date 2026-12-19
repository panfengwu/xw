/**
 * 全线 03｜R3-1 授权时序：读源与进度提交交叠（普通注册入口，Markdown，单演员，两个根会话）。
 *
 * 只经生产 dist 的普通 apply（openingTrial/trialProgress/trialChapter/formalCard/entryScene:true）
 * 注册出的 writing_entry_scene 入口，以及同一普通入口的 writing_opening_trial /
 * writing_trial_progress；不 import 生产内部模块，不预写许可、进度、候选。
 *
 * 关键时序全部由 Promise gate 与事件循环 barrier 控制，不用 sleep：
 *   1) 甲（s1）提出 Markdown 资料场，作者确认读许可与开场提案、确认演员授权；
 *   2) 甲调用的原生演员运行端完成 llm.resolveCallConfig；
 *   3) 拦截随后第一次来源 Markdown 的 workspace/fs readText，确认已进入并真正挂起；
 *   4) 乙（s2）用另一个根会话在这个读挂起期间经普通入口提交 remember（或 remember→forget），
 *      两次提交都确认成功；
 *   5) 放行读，看未派出的演员是否被旧授权误启动、最终回执与旧场/旧 ref 如何。
 *
 * 反例（修前 R2 dist 应红：实际 startActivation 1 次，最终 stale/无候选）：
 *   ① 读中乙 remember 成功；
 *   ② 读中乙 remember→forget 两次提交均成功。
 * 修后：零新增 startActivation、零 prompt、entry_scene_stale、无候选/无旧回包、旧场与旧 ref
 * 不可再用（重试零新增），乙进度按真实提交保留或清除。
 *
 * 正例：读中无进度变化仍正常启动一次并成功；仅另一 projectDir / 另一本书（独立工作区根）
 * 的进度变化仍正常启动一次；已经 startActivation 确认后才失效时如实 dispatched=1、stale，
 * 丢弃迟到回包且不补发。配置等待、只读许可、派发事实计数与 R2 语义均保留。
 *
 * 全部材料、人名、回包为测试内合成数据；不联网、不调用真实模型、不读作品。
 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import {
  ENTRY,
  confirmLabel,
  forgetOpeningAs,
  makeStage,
  rememberOpeningAs,
  tick,
} from './support/entry-scene-r2-harness.mjs';

/* -------------------------------------------------------------------------- */
/* 合成 Markdown 资料场与常量                                                  */
/* -------------------------------------------------------------------------- */

const READ = 'entry-scene-read';
const BRIEF = 'entry-scene-brief';
const ACTORS = 'entry-scene-actors';
const CONSENT = 'trial-progress-consent';
const FORGET = 'trial-progress-forget';
const MD = '资料/开场.md';
const SOURCE_TEXT = [
  '# 开场资料｜梧渡口',
  '',
  '岑安在梧渡口替人看船，已经看了七年。',
  '',
  '岑安此刻正把缆绳绕上木桩。',
  '',
].join('\n');
const OLD_REPLY = '旧回包不应采用·r3-timing';
const NEW_REPLY = '缆绳先系在这根桩上，等潮退了再说。';
const OLD_REF = 'ref-old-r3-timing';

function markdownBrief() {
  return {
    sourcePath: MD,
    owner: '作者选定的河埠资料',
    cutoff: '开场资料·第一页',
    at: '霜降夜·二更',
    place: '梧渡口',
    protagonist: '岑安',
    locked: ['主角只能是岑安'],
    reserved: ['岑安为何留在渡口，留到后文再定'],
    people: [
      {
        name: '岑安',
        life: [
          {
            kind: 'history', basis: 'fixed',
            quote: '岑安在梧渡口替人看船，已经看了七年。',
            text: '岑安在梧渡口替人看船，已经看了七年。',
          },
          {
            kind: 'doing', basis: 'fixed',
            quote: '岑安此刻正把缆绳绕上木桩。',
            text: '岑安此刻正把缆绳绕上木桩。',
          },
        ],
      },
    ],
  };
}

/* -------------------------------------------------------------------------- */
/* 事件序、实际读源暂停与宿主启动观察                                          */
/* -------------------------------------------------------------------------- */

function makeTrace() {
  const events = [];
  return {
    events,
    mark(event, detail = {}) {
      const row = { n: events.length + 1, event, ...detail };
      events.push(row);
      return row.n;
    },
    index(event) {
      for (let i = 0; i < events.length; i += 1) {
        if (events[i].event === event) return i;
      }
      return -1;
    },
    dump() {
      return JSON.stringify(events);
    },
  };
}

/**
 * 在宿主 fs.readText 外只观察/拦截本次 Markdown 来源的读取。
 * arm 之后第一次命中该来源的读取会记录“已进入”并真正 await 放行 gate，
 * 不会删除来源、不会跳过原读取，也不改动生产代码。
 */
function installSourceReadGate(stage, trace, sourceRel = MD) {
  const fsService = stage.host.services.get('fs');
  assert.equal(typeof fsService?.readText, 'function', '宿主 fs.readText 应存在');
  const originalReadText = fsService.readText.bind(fsService);
  const sourceAbs = resolve(stage.root, sourceRel).toLowerCase();
  const reads = [];
  let armed = null;

  fsService.readText = async (target, signal) => {
    const absolute = resolve(String(target?.targetKey ?? ''));
    if (absolute.toLowerCase() !== sourceAbs) return originalReadText(target, signal);
    const read = { n: reads.length + 1 };
    reads.push(read);
    trace.mark('sourceReadEntered', { read: read.n });
    if (armed !== null && !armed.used) {
      armed.used = true;
      armed.readNo = read.n;
      trace.mark('sourceReadPaused', { read: read.n });
      armed.entered.resolve(read.n);
      await armed.release.promise;
      trace.mark('sourceReadReleased', { read: read.n });
    }
    return originalReadText(target, signal);
  };

  return {
    reads,
    get pausedRead() { return armed?.used === true ? armed.readNo : undefined; },
    arm(entered, release) { armed = { entered, release, used: false, readNo: undefined }; },
  };
}

/** resolveCallConfig 进入后暂停；等测试放行后才完成并返回配置。 */
function installResolvePause(stage, trace) {
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  let armed = true;
  stage.resolveBehavior = async config => {
    const call = stage.resolveCalls.length;
    trace.mark('resolveCallConfigEntered', { call });
    if (armed) {
      armed = false;
      entered.resolve(call);
      await release.promise;
    }
    trace.mark('resolveCallConfigReturned', { call });
    return { ...config };
  };
  return { entered: entered.promise, release: () => release.resolve() };
}

/** 观察宿主 startActivation 的 Promise 真正返回（确认激活调用已 resolve），不改其行为。 */
function observeActivationReturn(stage, trace) {
  const service = stage.host.services.get('subagents');
  const originalStart = service.startActivation.bind(service);
  const returned = Promise.withResolvers();
  let n = 0;
  service.startActivation = async spec => {
    const call = ++n;
    trace.mark('startActivationInvoked', { call });
    const handle = await originalStart(spec);
    trace.mark('startActivationReturned', { call });
    returned.resolve(call);
    return handle;
  };
  return { returned: returned.promise };
}

/* -------------------------------------------------------------------------- */
/* 夹具与断言小工具                                                            */
/* -------------------------------------------------------------------------- */

async function timingFixture(t) {
  const stage = await makeStage(t);
  const s1 = stage.agent('s1');
  const s2 = stage.agent('s2');
  const trace = makeTrace();
  const stats = { actorCalls: 0 };
  await mkdir(join(stage.root, '资料'), { recursive: true });
  await writeFile(join(stage.root, MD), SOURCE_TEXT, 'utf8');
  const readGate = installSourceReadGate(stage, trace, MD);
  stage.actorReply = async () => {
    stats.actorCalls += 1;
    trace.mark('actorReplyEntered', { call: stats.actorCalls });
    return { outcome: 'speak', text: OLD_REPLY };
  };
  return { stage, s1, s2, trace, stats, readGate };
}

/** 经普通入口 propose：先读许可（entry-scene-read），再提案确认（entry-scene-brief）。 */
async function proposeMarkdown(stage, agent, trace) {
  assert.equal(stage.host.registered.has(ENTRY), true, '普通 apply 应注册 writing_entry_scene');
  stage.queue(READ, question => {
    trace.mark('readPermissionConfirmed');
    return confirmLabel(question);
  });
  stage.queueConfirm(BRIEF);
  const proposed = await stage.entry('propose', markdownBrief(), agent);
  trace.mark('proposeReturned', { ok: proposed.ok === true });
  assert.equal(proposed.ok, true, `propose 应成功：${JSON.stringify(proposed)}`);
  assert.equal(proposed.source.kind, 'markdown', '本场必须走真实 Markdown 来源');
  assert.equal(proposed.source.path, MD);
  assert.match(proposed.source.revision, /^sha256:[0-9a-f]{64}$/u, '应记录实际读到的来源 revision');
  assert.deepEqual(stage.asksIds().slice(0, 2), [READ, BRIEF], '应先问只读许可，再问提案确认');
  const confirmed = trace.index('readPermissionConfirmed');
  const firstSourceRead = trace.events.findIndex(row => row.event === 'sourceReadEntered');
  assert.ok(confirmed >= 0 && confirmed < firstSourceRead, '未取得只读许可前不得读取来源正文');
  return proposed;
}

/**
 * 确认演员授权后开始 rehearse，控制 resolveCallConfig 完成，再让随后第一次来源 readText
 * 停在 gate 上。返回的 pending 在 readRelease 放行前不得结束。
 */
async function beginPausedRehearse(stage, agent, trace, readGate) {
  stage.queueConfirm(ACTORS);
  const resolveGate = installResolvePause(stage, trace);
  const pending = stage.entry('rehearse', {}, agent);
  let settled = false;
  pending.then(() => { settled = true; }, () => { settled = true; });

  await resolveGate.entered;
  assert.equal(stage.resolveCalls.length, 1, '进入一次 resolveCallConfig');
  assert.equal(stage.starts.length, 0, '配置解析未放行前不得 startActivation');

  const readEntered = Promise.withResolvers();
  const readRelease = Promise.withResolvers();
  readGate.arm(readEntered, readRelease);
  resolveGate.release();
  const readNo = await readEntered.promise;
  trace.mark('pausedSourceReadObserved', { read: readNo });
  await tick();
  await tick();

  const returned = trace.index('resolveCallConfigReturned');
  const paused = trace.index('sourceReadPaused');
  assert.ok(returned >= 0 && paused > returned, '必须是 resolveCallConfig 返回之后第一次来源 readText 被暂停');
  assert.equal(readGate.pausedRead, readNo, '被暂停的读取必须命中所选 Markdown 来源');
  assert.equal(stage.starts.length, 0, '来源 readText 暂停期间不得 startActivation');
  assert.equal(stage.prompts.length, 0, '来源 readText 暂停期间不得有新 prompt');
  assert.equal(settled, false, '来源 readText 暂停期间 rehearse 不得结束（证明确实读中挂起）');
  return { pending, readRelease, readNo, settled: () => settled };
}

function assertProgressCommits(stage, expectedActions) {
  const commits = stage.ledger
    .filter(entry => entry.kind === 'progressCommit' && entry.ok === true)
    .map(entry => entry.action);
  assert.deepEqual(commits, expectedActions, '进度 remember/forget 必须真实提交成功');
}

function assertMessageSaysNotStarted(result, label = '') {
  assert.ok(result.message.includes('进入本地运行端 1 次'), `${label} 应写本地运行端进入 1 次：${result.message}`);
  assert.ok(result.message.includes('宿主演员启动 0 次（未发送）'), `${label} 应写宿主未启动未发送：${result.message}`);
  assert.ok(result.message.includes('实际计费未知'), `${label} 应写计费未知：${result.message}`);
  assert.equal(result.message.includes('已发出'), false, `${label} 不得把本地进入写成已发出`);
  assert.equal(result.message.includes('1 次调用'), false, `${label} 不得把本地进入写成调用次数`);
}

function assertNormalSingleBeat(stage, result, trace, label = '') {
  assert.equal(result.ok, true, `${label} 应正常成功：${JSON.stringify(result)}`);
  assert.equal(result.action, 'rehearse');
  assert.equal(result.formalStateWritten, false);
  assert.equal(stage.starts.length, 1, `${label} 应恰好 startActivation 1 次`);
  assert.equal(stage.prompts.length, 1, `${label} 应恰好 prompt 1 次`);
  assert.equal(stage.replies.length, 1, `${label} 应恰好收到 1 个回包`);
  assert.equal(stage.resolveCalls.length, 1, `${label} 应恰好进入 1 次配置解析`);
  assert.equal(result.dispatched, 1, `${label} dispatched 应等于已确认的宿主启动数 1`);
  assert.deepEqual(result.dispatch, {
    runtimeEntered: 1, hostStartAttempts: 1, hostStarted: 1, hostStartUnknown: 0,
    hostSend: 'unknown', billed: 'unknown',
  }, `${label} 六键派发事实应按 hostStarted 如实计数`);
  assert.ok(Array.isArray(result.rows), `${label} 成功应有公开 rows`);
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].actor, '岑安');
  assert.equal(result.rows[0].state, 'candidate');
  assert.equal(result.rows[0].outcome, 'speak');
  assert.equal(result.rows[0].text, NEW_REPLY);
  const rendered = stage.renderEntry({ action: 'rehearse' }, result);
  assert.ok(
    rendered.includes('调用事实：进入本地运行端 1 次；宿主演员启动 1 次；宿主实际发送回执与计费未知'),
    `${label} 成功 render 应保留调用事实：${rendered}`,
  );
  assert.equal(JSON.stringify(result).includes(OLD_REPLY), false, `${label} 不得出现旧回包`);
  assert.equal(rendered.includes(OLD_REPLY), false, `${label} render 不得出现旧回包`);
  // 事件顺序：暂停的来源读确实在 resolve 之后，并被放行后才启动。
  const returned = trace.index('resolveCallConfigReturned');
  const paused = trace.index('sourceReadPaused');
  const released = trace.index('sourceReadReleased');
  assert.ok(returned >= 0 && paused > returned && released > paused, `${label} 事件序应为 resolve 返回→读源挂起→放行`);
}

/** 另一个 projectDir（同一工作区）里由乙提交 remember；普通入口，可带 projectDir。 */
async function rememberInProject(stage, agent, text, projectDir) {
  const extra = { projectDir };
  const prepared = await stage.opening('prepare', { chapterTitle: '另一本的试读首章', text, ...extra }, agent);
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  const ref = { draftId: prepared.draftId, revision: prepared.revision };
  const reviewed = await stage.opening('review', {
    ...ref, verdict: 'pass', summary: '已通读这一版。', findings: [], ...extra,
  }, agent);
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  const previewed = await stage.opening('preview', { ...ref, ...extra }, agent);
  assert.equal(previewed.ok, true, JSON.stringify(previewed));
  stage.queue(CONSENT, '记住这本书');
  const remembered = await stage.progress('remember', extra, agent);
  assert.equal(remembered.ok, true, JSON.stringify(remembered));
  return remembered;
}

async function forgetInProject(stage, agent, projectDir) {
  stage.queue(FORGET);
  const forgotten = await stage.progress('forget', { projectDir }, agent);
  assert.equal(forgotten.ok, true, JSON.stringify(forgotten));
  return forgotten;
}

/* -------------------------------------------------------------------------- */
/* 反例①：读源中乙 remember 提交成功 → 修前 R2 会启动未派出的演员一次           */
/* -------------------------------------------------------------------------- */

test('R3-1 反例① 读源中乙 remember 提交成功：零新 startActivation/prompt、stale、无候选/旧回包、旧场不可再用、乙进度保留', async t => {
  const { stage, s1, s2, trace, stats, readGate } = await timingFixture(t);
  await proposeMarkdown(stage, s1, trace);

  const paused = await beginPausedRehearse(stage, s1, trace, readGate);
  assert.equal(stage.bookRows(), 0, '读源暂停时本场还没有任何进度');

  // 读仍挂起：乙根会话走普通入口 remember 并确认提交成功。
  await rememberOpeningAs(stage, s2, '乙在读源挂起时写定的首章：雾还没有散。\n');
  trace.mark('rememberCommittedWhileReadPaused', { rows: stage.bookRows() });
  assert.equal(stage.bookRows(), 1, '乙 remember 提交成功');
  assert.equal(paused.settled(), false, '乙提交后来源 readText 仍应处于暂停中');
  assert.equal(stage.starts.length, 0, '乙提交后、放行读前仍不得 startActivation');
  assert.equal(stage.prompts.length, 0, '乙提交后、放行读前仍不得有新 prompt');

  paused.readRelease.resolve();
  const result = await paused.pending;

  const core = {
    ok: result.ok,
    code: result.code,
    keys: Object.keys(result).sort(),
    hasRows: Object.hasOwn(result, 'rows'),
    hasDispatch: Object.hasOwn(result, 'dispatch'),
    dispatched: Object.hasOwn(result, 'dispatched') ? result.dispatched : null,
    starts: stage.starts.length,
    prompts: stage.prompts.length,
    replies: stage.replies.length,
    resolveCalls: stage.resolveCalls.length,
    actorCalls: stats.actorCalls,
    oldReplyInJson: JSON.stringify(result).includes(OLD_REPLY),
    oldReplyInRender: stage.renderEntry({ action: 'rehearse' }, result).includes(OLD_REPLY),
  };

  // 旧场与新 ref 均不可再用：先试 rehearse（旧许可），再试 respond（旧 ref 形状），不得新增。
  const beforeRetry = {
    starts: stage.starts.length, prompts: stage.prompts.length,
    resolves: stage.resolveCalls.length, replies: stage.replies.length,
    asks: stage.host.asks.length,
  };
  const retryRehearse = await stage.entry('rehearse', {}, s1);
  const retryRespond = await stage.entry('respond', { selected: [OLD_REF], deliveries: [] }, s1);
  const afterRetry = {
    starts: stage.starts.length, prompts: stage.prompts.length,
    resolves: stage.resolveCalls.length, replies: stage.replies.length,
    asks: stage.host.asks.length,
  };
  const retry = {
    rehearseOk: retryRehearse.ok,
    rehearseCode: retryRehearse.code,
    rehearseHasDispatched: Object.hasOwn(retryRehearse, 'dispatched'),
    rehearseHasRows: Object.hasOwn(retryRehearse, 'rows'),
    respondOk: retryRespond.ok,
    respondCode: retryRespond.code,
    respondHasDispatched: Object.hasOwn(retryRespond, 'dispatched'),
    respondHasRows: Object.hasOwn(retryRespond, 'rows'),
    newStarts: afterRetry.starts - beforeRetry.starts,
    newPrompts: afterRetry.prompts - beforeRetry.prompts,
    newResolveCalls: afterRetry.resolves - beforeRetry.resolves,
    newReplies: afterRetry.replies - beforeRetry.replies,
    newAsks: afterRetry.asks - beforeRetry.asks,
  };

  // 一次汇总断言：修前 R2 红日志会同时显示 starts=1/prompts=1/actorCalls=1/dispatched=1 等实际计数。
  assert.deepEqual({ core, retry }, {
    core: {
      ok: false,
      code: 'entry_scene_stale',
      keys: ['code', 'message', 'ok'],
      hasRows: false,
      hasDispatch: false,
      dispatched: null,
      starts: 0,
      prompts: 0,
      replies: 0,
      resolveCalls: 1,
      actorCalls: 0,
      oldReplyInJson: false,
      oldReplyInRender: false,
    },
    retry: {
      rehearseOk: false,
      rehearseCode: 'entry_scene_stale',
      rehearseHasDispatched: false,
      rehearseHasRows: false,
      respondOk: false,
      respondCode: 'entry_scene_stale',
      respondHasDispatched: false,
      respondHasRows: false,
      newStarts: 0,
      newPrompts: 0,
      newResolveCalls: 0,
      newReplies: 0,
      newAsks: 0,
    },
  }, `反例①应在未启动演员时 stale 且零新增；事件序=${trace.dump()}`);

  // 修后语义：未启动时调用事实准确（本地进入 1 次、宿主启动 0 次未发送、计费未知）。
  assertMessageSaysNotStarted(result, '反例①');
  const rendered = stage.renderEntry({ action: 'rehearse' }, result);
  assert.ok(rendered.includes('宿主演员启动 0 次（未发送）'), `render 也应写宿主未启动：${rendered}`);

  // 乙的 remember 进度保留可用；旧场确实失效。
  assertProgressCommits(stage, ['remember']);
  assert.equal(stage.bookRows(), 1, '乙的进度仍在');
  const resumed = await stage.progress('resume', {}, s2);
  assert.equal(resumed.ok, true, JSON.stringify(resumed));
  assert.equal(resumed.text, '乙在读源挂起时写定的首章：雾还没有散。\n');
  assert.equal(stage.starts.length, 0, '最终仍零 startActivation');
  assert.equal(stage.prompts.length, 0, '最终仍零 prompt');
  assert.equal(stage.resolveCalls.length, 1, '不得重试配置解析');
});

/* -------------------------------------------------------------------------- */
/* 反例②：读源中乙 remember→forget 两次提交均成功 → 旧场不得复活                */
/* -------------------------------------------------------------------------- */

test('R3-1 反例② 读源中乙 remember→forget 均提交成功：零新 startActivation/prompt、stale、无候选、旧场不可再用、进度已清除', async t => {
  const { stage, s1, s2, trace, stats, readGate } = await timingFixture(t);
  await proposeMarkdown(stage, s1, trace);

  const paused = await beginPausedRehearse(stage, s1, trace, readGate);
  assert.equal(stage.bookRows(), 0, '读源暂停时本场还没有任何进度');

  // 两次提交都必须发生在来源 readText 仍挂起期间，且都确认成功。
  await rememberOpeningAs(stage, s2, '乙在读源挂起时写定的首章：霜还没有落。\n');
  trace.mark('rememberCommittedWhileReadPaused', { rows: stage.bookRows() });
  assert.equal(stage.bookRows(), 1, '乙 remember 提交成功');
  await forgetOpeningAs(stage, s2);
  trace.mark('forgetCommittedWhileReadPaused', { rows: stage.bookRows() });
  assert.equal(stage.bookRows(), 0, '乙 forget 提交成功（书位回到 missing）');
  assert.equal(paused.settled(), false, '两次提交后来源 readText 仍应处于暂停中');
  assert.equal(stage.starts.length, 0, '两次提交后、放行读前仍不得 startActivation');
  assert.equal(stage.prompts.length, 0, '两次提交后、放行读前仍不得有新 prompt');

  paused.readRelease.resolve();
  const result = await paused.pending;

  const core = {
    ok: result.ok,
    code: result.code,
    keys: Object.keys(result).sort(),
    hasRows: Object.hasOwn(result, 'rows'),
    hasDispatch: Object.hasOwn(result, 'dispatch'),
    dispatched: Object.hasOwn(result, 'dispatched') ? result.dispatched : null,
    starts: stage.starts.length,
    prompts: stage.prompts.length,
    replies: stage.replies.length,
    resolveCalls: stage.resolveCalls.length,
    actorCalls: stats.actorCalls,
    oldReplyInJson: JSON.stringify(result).includes(OLD_REPLY),
    oldReplyInRender: stage.renderEntry({ action: 'rehearse' }, result).includes(OLD_REPLY),
  };

  const beforeRetry = {
    starts: stage.starts.length, prompts: stage.prompts.length,
    resolves: stage.resolveCalls.length, replies: stage.replies.length,
    asks: stage.host.asks.length,
  };
  const retryRehearse = await stage.entry('rehearse', {}, s1);
  const retryRespond = await stage.entry('respond', { selected: [OLD_REF], deliveries: [] }, s1);
  const afterRetry = {
    starts: stage.starts.length, prompts: stage.prompts.length,
    resolves: stage.resolveCalls.length, replies: stage.replies.length,
    asks: stage.host.asks.length,
  };
  const retry = {
    rehearseOk: retryRehearse.ok,
    rehearseCode: retryRehearse.code,
    rehearseHasDispatched: Object.hasOwn(retryRehearse, 'dispatched'),
    rehearseHasRows: Object.hasOwn(retryRehearse, 'rows'),
    respondOk: retryRespond.ok,
    respondCode: retryRespond.code,
    respondHasDispatched: Object.hasOwn(retryRespond, 'dispatched'),
    respondHasRows: Object.hasOwn(retryRespond, 'rows'),
    newStarts: afterRetry.starts - beforeRetry.starts,
    newPrompts: afterRetry.prompts - beforeRetry.prompts,
    newResolveCalls: afterRetry.resolves - beforeRetry.resolves,
    newReplies: afterRetry.replies - beforeRetry.replies,
    newAsks: afterRetry.asks - beforeRetry.asks,
  };

  assert.deepEqual({ core, retry }, {
    core: {
      ok: false,
      code: 'entry_scene_stale',
      keys: ['code', 'message', 'ok'],
      hasRows: false,
      hasDispatch: false,
      dispatched: null,
      starts: 0,
      prompts: 0,
      replies: 0,
      resolveCalls: 1,
      actorCalls: 0,
      oldReplyInJson: false,
      oldReplyInRender: false,
    },
    retry: {
      rehearseOk: false,
      rehearseCode: 'entry_scene_stale',
      rehearseHasDispatched: false,
      rehearseHasRows: false,
      respondOk: false,
      respondCode: 'entry_scene_stale',
      respondHasDispatched: false,
      respondHasRows: false,
      newStarts: 0,
      newPrompts: 0,
      newResolveCalls: 0,
      newReplies: 0,
      newAsks: 0,
    },
  }, `反例②应在未启动演员时 stale 且零新增；事件序=${trace.dump()}`);

  assertMessageSaysNotStarted(result, '反例②');
  const rendered = stage.renderEntry({ action: 'rehearse' }, result);
  assert.ok(rendered.includes('宿主演员启动 0 次（未发送）'), `render 也应写宿主未启动：${rendered}`);

  // 两次提交均成功且真实生效：进度已清除，不能因回到 missing 就复活旧场。
  assertProgressCommits(stage, ['remember', 'forget']);
  assert.equal(stage.bookRows(), 0, 'forget 后书位仍为空');
  const resumed = await stage.progress('resume', {}, s2);
  assert.equal(resumed.ok, false, 'forget 后进度确实缺失');
  assert.equal(stage.starts.length, 0, '最终仍零 startActivation');
  assert.equal(stage.prompts.length, 0, '最终仍零 prompt');
  assert.equal(stage.resolveCalls.length, 1, '不得重试配置解析');
});

/* -------------------------------------------------------------------------- */
/* 正例①：读源暂停期间无进度变化 → 正常启动一次并成功                           */
/* -------------------------------------------------------------------------- */

test('R3-1 正例① 读源暂停期间无进度变化：正常 startActivation 一次并返回候选，dispatch 事实如实', async t => {
  const { stage, s1, trace, stats, readGate } = await timingFixture(t);
  stage.actorReply = async () => {
    stats.actorCalls += 1;
    trace.mark('actorReplyEntered', { call: stats.actorCalls });
    return { outcome: 'speak', text: NEW_REPLY };
  };
  await proposeMarkdown(stage, s1, trace);
  const paused = await beginPausedRehearse(stage, s1, trace, readGate);

  // 读中只有事件循环 barrier：没有进度提交、没有书位。
  await tick();
  await tick();
  trace.mark('noProgressChangeBarrier', { rows: stage.bookRows() });
  assert.equal(stage.bookRows(), 0, '读源暂停期间无任何进度');
  assert.equal(paused.settled(), false, '来源 readText 仍应处于暂停中');
  assert.equal(stage.starts.length, 0, '放行读前不得启动');

  paused.readRelease.resolve();
  const result = await paused.pending;

  assertNormalSingleBeat(stage, result, trace, '正例①');
  assert.equal(stage.bookRows(), 0, '试演本身仍不建书位');
  assert.equal(stats.actorCalls, 1, '演员恰被启动调用一次');
  assertProgressCommits(stage, []);
  assert.deepEqual(stage.asksIds(), [READ, BRIEF, ACTORS], '只问读许可、提案、演员授权，不额外重问');
});

/* -------------------------------------------------------------------------- */
/* 正例②a：仅另一 projectDir（同一工作区）进度 remember→forget → 本场仍正常     */
/* -------------------------------------------------------------------------- */

test('R3-1 正例②a 读源暂停期间仅另一 projectDir 进度 remember→forget：本场仍正常启动一次并成功', async t => {
  const { stage, s1, s2, trace, stats, readGate } = await timingFixture(t);
  await mkdir(join(stage.root, 'other-project'), { recursive: true });
  stage.actorReply = async () => {
    stats.actorCalls += 1;
    trace.mark('actorReplyEntered', { call: stats.actorCalls });
    return { outcome: 'speak', text: NEW_REPLY };
  };
  await proposeMarkdown(stage, s1, trace);
  const paused = await beginPausedRehearse(stage, s1, trace, readGate);

  // 读中只有另一个 projectDir 的进度先 remember 再 forget，当前项目书位/epoch 不变。
  const otherText = '另一项目里的首章：檐下的冰。\n';
  await rememberInProject(stage, s2, otherText, 'other-project');
  assert.equal(stage.bookRows(), 1, '另一 projectDir 的 remember 已提交');
  await forgetInProject(stage, s2, 'other-project');
  assert.equal(stage.bookRows(), 0, '另一 projectDir 的 forget 已提交');
  trace.mark('otherProjectDirProgressCommitted', { rows: stage.bookRows() });
  assert.equal(paused.settled(), false, '来源 readText 仍应处于暂停中');
  assert.equal(stage.starts.length, 0, '放行读前不得启动');

  paused.readRelease.resolve();
  const result = await paused.pending;

  assertNormalSingleBeat(stage, result, trace, '正例②a');
  assertProgressCommits(stage, ['remember', 'forget']);
  assert.equal(stage.bookRows(), 0, '另一 projectDir 的进度已清除');
  const currentResume = await stage.progress('resume', {}, s1);
  assert.equal(currentResume.ok, false, '当前项目仍无进度（另一 projectDir 的变化未串入）');
  assert.equal(stage.starts.length, 1, '仍只启动一次');
  assert.equal(stats.actorCalls, 1);
});

/* -------------------------------------------------------------------------- */
/* 正例②b：仅另一本书（独立工作区根）进度 remember → 本场仍正常启动一次         */
/* -------------------------------------------------------------------------- */

test('R3-1 正例②b 读源暂停期间仅另一本书（独立工作区根）remember：本场仍正常启动一次并成功', async t => {
  const { stage, s1, trace, stats, readGate } = await timingFixture(t);
  const otherRoot = await mkdtemp(join(tmpdir(), 'entry-scene-r3-timing-book-'));
  t.after(async () => { try { await rm(otherRoot, { recursive: true, force: true }); } catch { /* 清理不掩盖断言 */ } });
  const otherAgent = stage.host.agent('s-other-book', otherRoot);
  otherAgent.session.requestHeader = () => ({ config: { provider: 'test', model: 'stub' } });
  otherAgent.options = { provider: 'test', model: 'stub' };

  stage.actorReply = async () => {
    stats.actorCalls += 1;
    trace.mark('actorReplyEntered', { call: stats.actorCalls });
    return { outcome: 'speak', text: NEW_REPLY };
  };
  await proposeMarkdown(stage, s1, trace);
  const paused = await beginPausedRehearse(stage, s1, trace, readGate);

  // 读中给另一本书（另一个根工作区/书位）提交 remember；当前书位与 epoch 不应受影响。
  const otherText = '另一本书的首章：渡口的灯还亮着。\n';
  await rememberOpeningAs(stage, otherAgent, otherText);
  trace.mark('otherBookProgressCommitted', { rows: stage.bookRows() });
  assert.equal(stage.bookRows(), 1, '另一本书的 remember 已提交');
  assert.equal(paused.settled(), false, '来源 readText 仍应处于暂停中');
  assert.equal(stage.starts.length, 0, '放行读前不得启动');

  paused.readRelease.resolve();
  const result = await paused.pending;

  assertNormalSingleBeat(stage, result, trace, '正例②b');
  assertProgressCommits(stage, ['remember']);
  assert.equal(stage.bookRows(), 1, '另一本书的进度仍在');
  const currentResume = await stage.progress('resume', {}, s1);
  assert.equal(currentResume.ok, false, '当前书位仍无进度（另一本书的变化未串入）');
  const otherResume = await stage.progress('resume', {}, otherAgent);
  assert.equal(otherResume.ok, true, JSON.stringify(otherResume));
  assert.equal(otherResume.text, otherText, '另一本书的进度完整保留');
  assert.equal(stage.starts.length, 1, '仍只启动一次');
  assert.equal(stats.actorCalls, 1);
});

/* -------------------------------------------------------------------------- */
/* 正例③：已 startActivation 确认后才失效 → 如实 dispatched=1、迟到结果作废不补发 */
/* -------------------------------------------------------------------------- */

test('R3-1 正例③ 已 startActivation 确认后才失效：dispatched=1、stale、丢弃迟到回包、无候选、不补发', async t => {
  const { stage, s1, s2, trace, stats } = await timingFixture(t);
  const replyGate = Promise.withResolvers();
  const actorEntered = Promise.withResolvers();
  stage.actorReply = async () => {
    stats.actorCalls += 1;
    trace.mark('actorReplyEntered', { call: stats.actorCalls });
    actorEntered.resolve();
    await replyGate.promise;
    trace.mark('actorReplyReleased', { call: stats.actorCalls });
    return { outcome: 'speak', text: OLD_REPLY };
  };
  const activation = observeActivationReturn(stage, trace);

  await proposeMarkdown(stage, s1, trace);
  stage.queueConfirm(ACTORS);
  const pending = stage.entry('rehearse', {}, s1);

  // 等到宿主 startActivation 的 Promise 真正返回，并让事件循环 barrier 落下 started。
  await stage.waitForStarts(1);
  const startedCall = await activation.returned;
  await actorEntered.promise;
  await tick();
  await tick();
  trace.mark('hostStartConfirmed', { call: startedCall });
  assert.equal(stage.starts.length, 1, '已 startActivation 一次');
  assert.equal(stage.prompts.length, 1, '已发送一个 prompt');
  assert.equal(stage.bookRows(), 0, '此时尚无进度变化');
  assert.equal(stats.actorCalls, 1, '演员已进入，回包仍被 gate 挂起');

  // 已确认启动之后才由乙 remember 提交：这次已真正启动必须如实计数，但结果作废。
  await rememberOpeningAs(stage, s2, '乙在迟到回包前写定的首章：霜重了。\n');
  trace.mark('rememberCommittedAfterStart', { rows: stage.bookRows() });
  assert.equal(stage.bookRows(), 1, '乙 remember 提交成功');
  const returnedIndex = trace.index('startActivationReturned');
  const rememberIndex = trace.index('rememberCommittedAfterStart');
  assert.ok(returnedIndex >= 0 && rememberIndex > returnedIndex, '必须先确认 startActivation 返回，再提交失效');

  replyGate.resolve();
  const result = await pending;

  assert.equal(result.ok, false, `应 stale：${JSON.stringify(result)}`);
  assert.equal(result.code, 'entry_scene_stale');
  assert.equal(result.dispatched, 1, '已确认启动一次必须如实计数 dispatched=1');
  assert.deepEqual(Object.keys(result).sort(), ['code', 'dispatched', 'message', 'ok'], '失败回执只保留三键+dispatched');
  assert.equal(Object.hasOwn(result, 'rows'), false, '迟到回包不得作为候选返回');
  assert.equal(Object.hasOwn(result, 'dispatch'), false, '失败回执不新增成功六键形状');
  assert.equal(JSON.stringify(result).includes(OLD_REPLY), false, '迟到回包内容不得随回执回显');
  const rendered = stage.renderEntry({ action: 'rehearse' }, result);
  assert.equal(rendered.includes(OLD_REPLY), false, '迟到回包内容不得进入 render');
  assert.equal(stage.starts.length, 1, '已启动一次，不得补发/再启动');
  assert.equal(stage.prompts.length, 1, '不得新增 prompt');
  assert.equal(stage.resolveCalls.length, 1, '不得重新解析配置');
  assert.equal(stats.actorCalls, 1, '不得重抽演员');
  assert.equal(stage.replies.length, 1, '迟到回包确实回来过，但未被采用');
  assert.ok(trace.index('actorReplyReleased') > trace.index('rememberCommittedAfterStart'),
    '迟到回包应在失效提交后才回来');
  assert.ok(result.message.includes('进入本地运行端 1 次'), `message 应写本地进入：${result.message}`);
  assert.ok(result.message.includes('宿主演员启动 1 次'), `message 应写已确认宿主启动：${result.message}`);
  assert.ok(result.message.includes('宿主实际发送回执与计费未知'), `message 应写发送回执与计费未知：${result.message}`);
  assert.equal(result.message.includes('已发出'), false, '不得把本地进入写成已发出');
  assert.equal(result.message.includes('1 次调用'), false, '不得把本地进入/启动写成调用次数');

  // 旧候选/旧授权/重试一律零新增、不补发；乙进度保留。
  const retryRehearse = await stage.entry('rehearse', {}, s1);
  const retryRespond = await stage.entry('respond', { selected: [OLD_REF], deliveries: [] }, s1);
  assert.equal(retryRehearse.ok, false, JSON.stringify(retryRehearse));
  assert.ok(['entry_scene_stale', 'entry_scene_conflict'].includes(retryRehearse.code), String(retryRehearse.code));
  assert.equal(retryRespond.ok, false, JSON.stringify(retryRespond));
  assert.ok(['entry_scene_stale', 'entry_scene_conflict', 'entry_scene_declined'].includes(retryRespond.code),
    String(retryRespond.code));
  for (const retry of [retryRehearse, retryRespond]) {
    assert.equal(Object.hasOwn(retry, 'dispatched'), false, `后续重试不得带 dispatched：${JSON.stringify(retry)}`);
    assert.equal(Object.hasOwn(retry, 'rows'), false, '后续重试不得返回候选');
  }
  assert.equal(stage.starts.length, 1, '重试后仍只启动过 1 次，不补发');
  assert.equal(stage.prompts.length, 1, '重试后仍只有 1 个 prompt');
  assert.equal(stage.resolveCalls.length, 1, '重试不得再次解析配置');
  assert.equal(stats.actorCalls, 1, '重试不得再调用演员');
  assertProgressCommits(stage, ['remember']);
  assert.equal(stage.bookRows(), 1, '乙进度仍在');
  const resumed = await stage.progress('resume', {}, s2);
  assert.equal(resumed.ok, true, JSON.stringify(resumed));
  assert.equal(resumed.text, '乙在迟到回包前写定的首章：霜重了。\n');
});
