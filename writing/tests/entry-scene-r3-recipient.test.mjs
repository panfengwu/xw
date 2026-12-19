/**
 * 全线 03｜R3-2（recipient）：保留地点按收件人核对独立依据。
 *
 * 边界（lead 决定；只沿用 R2 的直接文本冲突口径，不做中文语义/NLP）：
 * - 三人场：reserved 含未公开地点 X；丙只把 X 说给甲（乙对丙不可见不可闻）；
 *   甲第一拍已选动作“提灯走出里间”不含 X；乙看全并认出甲；主笔把乙列入 noticedBy，
 *   并把甲的新 location 设为 X。甲凭投给他的 delivery 通过 R2 保留检查，
 *   修前 R2 会把 noticedChanges.to=X 连带给没有独立依据的乙。
 * - 修后：显式 location 命中 reserved 时，被列 noticedBy 的每位收件人也要有各自明确独立依据：
 *   只取该收件人本拍已选外显 text/actionText，与本次明确投给该收件人的 delivery.fragment；
 *   仅被列入 noticedBy 不算，变更者本人的依据不外借。缺依据 → 本次 next 返回 conflict：
 *   零第二拍预检/启动/prompt、无候选、不能重抽、失败结果不回显 X。
 * - 保留正例：乙也明确收到含 X 的 delivery → 允许，乙整份 packet + 完整 prompt 可见 X；
 *   乙自己的已选外显含 X → 允许；乙未列 noticedBy → 允许，乙整份请求无 X、不补 present/noticedChanges；
 *   普通 location / doing / 手头事照常；多观察者逐个判断（一个有依据一个无依据拒绝，都有依据允许）。
 *
 * 除最后一个普通注册入口（writing_entry_scene，经 R2 只读 harness）用例外，只用 openBeat
 * 与确定性替身。每次都核完整 packet 与完整 prompt（不只 perceived），并核 prompt === actorPrompt(packet)。
 * 合成材料，不联网、不调用真实模型、不读真实作品。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actorPrompt } from '../dist/domain/actor-context.js';
import { openBeat } from '../dist/application/continuity-actors.js';
import { ENTRY_LIFE_NOTE } from '../dist/domain/entry-scene.js';
import { makeStage } from './support/entry-scene-r2-harness.mjs';

/* ------------------------------------------------------------------ */
/* 合成夹具                                                            */
/* ------------------------------------------------------------------ */

const EDITION = Object.freeze({
  workspace: 'WS-R3R', book: 'BOOK-R3R', line: 'LINE-R3R', version: 'VER-R3R', world: 'WORLD-R3R', anchors: 'ANCHORS-R3R',
});
const THROUGH = 71;
const PLACE = '内堂';
const OUT = '外廊';
/** 作者保留事项：未公开地点 X（4 码点，满足 R2 的包含门槛）。 */
const X = '后园废窑';
const AS_OF = '第四日傍晚';
const NOTE = ENTRY_LIFE_NOTE;
const PEOPLE = ['顾川', '苏棠', '叶迟'];
const [GU, SU, YE] = PEOPLE;
const PROVIDER = 'fake-actor-r3r';
const PROMPT_MARKER = '仅使用下面的本角色材料：\n';
/** 甲第一拍已选动作：不含 X。 */
const GU_ACTION = '顾川_提灯走出里间。';
/** 丙第一拍已选发言：含 X；只投给甲（正常 reach 下乙对丙不可见不可闻）。 */
const YE_SPEECH = '那东西藏在后园废窑。';
const GU_DOING = '顾川_在里间灯下理着灯芯。';
const SU_DOING = '苏棠_在窗边收拾针线。';
const YE_DOING = '叶迟_在廊下看着夜色。';

const FIRST_BEAT_FACTS = Object.freeze({
  runtimeEntered: 3, hostStartAttempts: 3, hostStarted: 3, hostStartUnknown: 0,
  hostSend: 'unknown', billed: 'unknown',
});

function silent() {
  return { outcome: 'silent', text: '' };
}

/** 默认第一拍：甲 act 提灯走出里间；乙 silent；丙 speak 含 X。 */
function defaultResponses(over = {}) {
  return {
    [GU]: [{ outcome: 'act', text: GU_ACTION }, silent()],
    [SU]: [silent(), silent()],
    [YE]: [{ outcome: 'speak', text: YE_SPEECH }, silent()],
    ...over,
  };
}

/**
 * 全员默认全见全清；仅丙↔乙双向不可见、不可闻（乙对丙不可见不可闻）。
 * overrides 可按 "from>to" 覆盖个别方向（例如正例里让乙听清丙）。
 */
function baseReach(overrides = {}) {
  const rows = [];
  for (const from of PEOPLE) {
    for (const to of PEOPLE) {
      if (from === to) continue;
      const hidden = (from === YE && to === SU) || (from === SU && to === YE);
      const base = { sight: !hidden, hearing: hidden ? 'none' : 'clear' };
      const row = overrides[`${from}>${to}`] ?? base;
      rows.push({ from, to, sight: row.sight, hearing: row.hearing });
    }
  }
  return rows;
}

function entryLife(over = {}) {
  return {
    asOf: AS_OF, history: [], feelings: [], plans: [], doing: [], sayings: [], obligations: [], unknowns: [],
    note: NOTE, ...over,
  };
}

function lifeOf(holder) {
  return { edition: { ...EDITION }, through: THROUGH, holder, place: PLACE, entries: [] };
}

function exchangeOf(reach) {
  return {
    edition: { ...EDITION }, through: THROUGH, place: PLACE, people: [...PEOPLE],
    reach: reach.map(row => ({ ...row })), candidates: [], chosen: [], deliveries: [],
  };
}

function entryOf(reach) {
  const doing = { [GU]: GU_DOING, [SU]: SU_DOING, [YE]: YE_DOING };
  return {
    asOf: AS_OF, place: PLACE,
    people: PEOPLE.map(name => ({ name, life: entryLife({ doing: [{ text: doing[name], basis: 'fixed' }] }) })),
    reach: reach.map(row => ({ ...row })),
  };
}

/** 确定性 runtime 替身：每次 run 都发 attempted+started，按队列回候选。 */
function makeRuntime(responses) {
  const calls = { preflight: [], run: [] };
  const queues = new Map(Object.entries(responses).map(([actor, value]) => [actor, [...value]]));
  const runtime = {
    async preflight(input) {
      calls.preflight.push(input);
      return { ok: true, provider: PROVIDER, isolation: 'declared-fresh' };
    },
    run(request) {
      calls.run.push(request);
      request.onHostStart?.('start-attempted');
      request.onHostStart?.('started');
      const structured = queues.get(request.actor)?.shift() ?? silent();
      return Promise.resolve({
        status: 'candidate',
        structured,
        evidence: {
          actor: request.actor,
          provider: PROVIDER,
          model: { provider: 'fake-llm', model: 'fake-model' },
          isolation: 'declared-fresh',
          requestVerified: true,
          toolNames: ['structured_output'],
          finalMessage: request.prompt,
          promptSha256: 'sha256:test-fixture',
          startedAt: 'T0',
          endedAt: 'T1',
        },
      });
    },
  };
  return { runtime, calls };
}

/** 一次 openBeat 的完整 BeatAccess 替身（无前章 opening book）。 */
function makeAccess({ reserved = [X], responses = defaultResponses(), reach = baseReach(), entry = entryOf(reach) } = {}) {
  const scene = {
    request: {
      atlas: { edition: { ...EDITION }, places: [PLACE], roads: [] },
      past: { edition: { ...EDITION }, through: THROUGH, initial: {}, rules: [], facts: [], notices: [] },
      cast: PEOPLE.map(id => ({ id, born: 1, stays: [{ place: PLACE, start: 1, end: THROUGH + 50 }], details: [] })),
      author: { edition: { ...EDITION }, protagonist: GU, locked: [], delegated: [], reserved: [...reserved] },
      exchange: exchangeOf(reach),
    },
    lives: PEOPLE.map(person => lifeOf(person)),
    writer: { protagonist: GU, locked: [], delegated: [], reserved: [...reserved], local: [], partial: false },
    entry,
  };
  const state = { alive: true, verifyCalls: 0, issueCount: 0 };
  const { runtime, calls } = makeRuntime(responses);
  const controller = new AbortController();
  const bookValue = { opening: 'entry-no-chapter', carry: [] };
  const access = {
    book: bookValue,
    scene,
    runtime,
    issue: () => `R3R-${++state.issueCount}`,
    verify: async () => {
      state.verifyCalls += 1;
      return state.alive;
    },
    signal: controller.signal,
    timeoutMs: 2000,
  };
  return { access, calls, state, scene, book: bookValue, controller };
}

function ok(result, label = '') {
  assert.equal(result?.ok, true, `${label} 应成功：${JSON.stringify(result)}`);
  return result.value;
}

function failed(result, code, label = '') {
  assert.equal(result?.ok, false, `${label} 应失败：${JSON.stringify(result)}`);
  assert.deepEqual(Object.keys(result).sort(), ['code', 'ok'], label);
  if (code !== undefined) assert.equal(result.code, code, label);
  return result;
}

function refOf(rows, actor) {
  const row = rows.find(item => item.actor === actor);
  assert.ok(row !== undefined && row.state === 'candidate' && typeof row.ref === 'string',
    `${actor} 应有第一拍候选：${JSON.stringify(row)}`);
  return row.ref;
}

function byActor(calls) {
  const map = new Map();
  for (const call of calls) {
    assert.equal(map.has(call.actor), false, `同一拍同一人只应有一个请求：${call.actor}`);
    map.set(call.actor, call);
  }
  return map;
}

/** 每个实际请求的 prompt 必须正好是 actorPrompt(packet)，且 prompt 内材料包与 request.packet 一致。 */
function assertPromptMatches(calls) {
  for (const call of calls) {
    assert.equal(call.prompt, actorPrompt(call.packet), `${call.actor} 的 prompt 必须等于 actorPrompt(packet)`);
    const index = call.prompt.indexOf(PROMPT_MARKER);
    assert.ok(index >= 0, `${call.actor} 的 prompt 应有材料包标记`);
    assert.deepEqual(JSON.parse(call.prompt.slice(index + PROMPT_MARKER.length)), call.packet,
      `${call.actor} 的完整 prompt 内材料包应与 request.packet 一致`);
  }
}

function assertRequestNoToken(call, token, label) {
  assert.equal(JSON.stringify(call.packet).includes(token), false, `${label}：${call.actor} 整份 packet 不得含「${token}」`);
  assert.equal(call.prompt.includes(token), false, `${label}：${call.actor} 完整 prompt 不得含「${token}」`);
}

async function openFirst(options = {}) {
  const built = makeAccess(options);
  const beat = ok(openBeat(built.access), 'openBeat');
  const first = await beat.first();
  assert.equal(first.ok, true, `首拍应成功：${JSON.stringify(first)}`);
  assert.equal(built.calls.run.length, 3, '首拍三人各一次 run');
  assertPromptMatches(built.calls.run);
  assert.equal(built.calls.run.every(call => call.prompt.includes(X) === false), true,
    '首拍三人的完整 prompt 均不应含 X（合成前提）');
  return { built, beat, rows: first.value.rows };
}

/**
 * 修前诊断：若这一次真的派出了第二拍（R2 dist 的旧行为），先用“乙整份 packet + 完整 prompt”
 * 断言乙不得含该保留地点；红时在此留下完整泄漏证据，而不是只凭 perceived/返回值判断。
 * 修后 conflict 分支不会进入这里。
 */
function assertDispatchedObserverClean(built, label, token, expectedTo) {
  if (built.calls.run.length <= 3) return;
  const suCall = built.calls.run.slice(3).find(call => call.actor === SU);
  assert.ok(suCall !== undefined, `${label}：若派了第二拍，应有乙的请求`);
  const packetHas = JSON.stringify(suCall.packet).includes(token);
  const promptHas = suCall.prompt.includes(token);
  const promptMatches = suCall.prompt === actorPrompt(suCall.packet);
  const noticed = suCall.packet.situation.noticedChanges;
  const hits = (noticed ?? []).filter(row => row.to === expectedTo);
  assert.equal(packetHas, false,
    `${label} 修前泄漏：乙整份 packet JSON 含「${token}」=${packetHas}；`
    + `situation.noticedChanges=${JSON.stringify(noticed)}；to 命中=${JSON.stringify(hits)}；`
    + `完整 prompt（${suCall.prompt.length} 字符，等于 actorPrompt(packet)=${promptMatches}）含「${token}」=${promptHas}`
    + '；这不是只看 perceived');
  assert.equal(promptHas, false, `${label} 修前泄漏：乙完整 prompt 含「${token}」（packetHas=${packetHas}）`);
}

function assertConflictResult(result, label, tokens = [X, '后园', '废窑']) {
  failed(result, 'conflict', label);
  assert.equal(Object.hasOwn(result, 'rows'), false, `${label}：conflict 不得返回候选行`);
  const json = JSON.stringify(result);
  for (const token of tokens) {
    assert.equal(json.includes(token), false, `${label}：失败结果不得回显「${token}」`);
  }
}

/** 第二拍在预检/派发前已停：零新 run、零新 preflight、零新 verify、hostStarted 与 facts 停在首拍。 */
function assertConflictStopsNext({ built, beat }, label, verifyBefore) {
  assert.equal(built.calls.run.length, 3, `${label}：conflict 不得发出第二拍请求`);
  assert.equal(built.calls.preflight.length, 3, `${label}：conflict 不得预检第二拍`);
  assert.equal(built.state.verifyCalls, verifyBefore, `${label}：conflict 不得调用第二拍 verify`);
  assert.equal(beat.dispatched(), 3, `${label}：hostStarted 仍为第一拍 3 次`);
  assert.deepEqual(beat.dispatchFacts(), FIRST_BEAT_FACTS, `${label}：派发事实零新增`);
}

async function assertCannotRetry({ built, beat }, ref, label) {
  const retry = await beat.next([ref], [], [{ ref, actor: GU, doing: '顾川_把门带上。' }]);
  failed(retry, 'blocked', `${label}：conflict 已消耗本场第二拍，不得换合法参数重抽`);
  assert.equal(built.calls.run.length, 3, `${label}：重抽不得发请求`);
  assert.equal(built.calls.preflight.length, 3, `${label}：重抽不得预检`);
}

/** 乙看全甲的动作并认出甲（noticedBy 资格）；甲的动作不含 X。 */
function sawGuBySu(guRef) {
  return { ref: guRef, to: SU, channel: 'saw', fragment: GU_ACTION, recognized: true };
}

/** 丙把含 X 的整句说给甲（甲因此有本人 delivery 依据）。 */
function heardYeByGu(yeRef, speech = YE_SPEECH) {
  return { ref: yeRef, to: GU, channel: 'heard', fragment: speech, recognized: true };
}

/* ================================================================== */
/* 1. 修前反例（核心）：甲有依据，乙只有 noticedBy，不得连带给乙          */
/* ================================================================== */

test('R3-2 核心反例：乙只见甲离开并认出、被列 noticedBy；甲的 delivery 依据不借给乙 → conflict、零第二拍、不能重抽', async () => {
  // 只沿用 R2 的归一/相等/≥4 码点包含边界；三种命中的 location 都要求乙另有独立明确依据。
  const variants = [
    { label: 'location 与 reserved 相等', reserved: [X], location: X, speech: YE_SPEECH },
    { label: 'location 含 reserved（≥4 码点包含）', reserved: [X], location: '后园废窑偏房', speech: '那东西藏在后园废窑偏房。' },
    { label: '归一空白后相等', reserved: ['后园  废窑'], location: '后园 废窑', speech: '那东西藏在后园 废窑。' },
  ];
  assert.equal(GU_ACTION.includes(X), false, '合成前提：甲已选动作“提灯走出里间”不含 X');
  assert.equal(YE_SPEECH.includes(X), true, '合成前提：丙对甲说的是含 X 的整句');
  for (const variant of variants) {
    const responses = defaultResponses({ [YE]: [{ outcome: 'speak', text: variant.speech }, silent()] });
    const { built, beat, rows } = await openFirst({ reserved: variant.reserved, responses });
    const guRef = refOf(rows, GU);
    const yeRef = refOf(rows, YE);
    assert.equal(YE_SPEECH.includes(X), true);
    assert.equal(variant.speech.includes(variant.location), true, '合成前提：甲收到的 delivery 含完整 location 文本，甲本人有依据');

    const verifyBefore = built.state.verifyCalls;
    const result = await beat.next(
      [guRef, yeRef],
      [heardYeByGu(yeRef, variant.speech), sawGuBySu(guRef)],
      [{ ref: guRef, actor: GU, location: variant.location, noticedBy: [SU] }],
    );

    // 修前（R2 dist）这里会成功派第二拍：乙整份 packet / 完整 prompt 均含保留地点。
    assertDispatchedObserverClean(built, variant.label, variant.location, variant.location);

    assertConflictResult(result, variant.label);
    assertConflictStopsNext({ built, beat }, variant.label, verifyBefore);
    await assertCannotRetry({ built, beat }, guRef, variant.label);
    assert.equal(built.state.verifyCalls, verifyBefore, `${variant.label}：重试也不得预检`);
  }
});

/* ================================================================== */
/* 2. 正例：乙有独立明确依据（delivery）→ 允许，乙整份请求可见 X         */
/* ================================================================== */

test('R3-2 正例：乙也明确收到含 X 的 delivery → 允许；乙整份 packet 与完整 prompt 可见 X', async () => {
  // 正例里让乙听清丙：丙→乙 heard（saw 仍不可见），乙对丙的“不可见不可闻”在核心反例中成立。
  const reach = baseReach({ [`${YE}>${SU}`]: { sight: false, hearing: 'clear' } });
  const { built, beat, rows } = await openFirst({ reach });
  const guRef = refOf(rows, GU);
  const yeRef = refOf(rows, YE);
  const verifyBefore = built.state.verifyCalls;

  const result = await beat.next(
    [guRef, yeRef],
    [heardYeByGu(yeRef), { ref: yeRef, to: SU, channel: 'heard', fragment: YE_SPEECH, recognized: true }, sawGuBySu(guRef)],
    [{ ref: guRef, actor: GU, location: X, noticedBy: [SU] }],
  );
  ok(result, '乙也明确收到含 X 的 delivery 时应允许');
  assert.equal(built.state.verifyCalls > verifyBefore, true, '允许时正常进入第二拍预检');
  assert.equal(built.calls.run.length, 6, '第二拍三人各一次');
  assert.equal(built.calls.preflight.length, 6);
  assert.equal(beat.dispatched(), 6);
  assert.deepEqual(beat.dispatchFacts(), {
    runtimeEntered: 6, hostStartAttempts: 6, hostStarted: 6, hostStartUnknown: 0,
    hostSend: 'unknown', billed: 'unknown',
  });
  assertPromptMatches(built.calls.run);

  const second = byActor(built.calls.run.slice(3));
  const su = second.get(SU);
  assert.equal(JSON.stringify(su.packet).includes(X), true, '乙整份 packet 应含 X（不只 perceived）');
  assert.equal(su.prompt.includes(X), true, '乙完整 prompt 应含 X');
  assert.equal(su.packet.situation.location, PLACE, '乙自己的位置没有被改');
  assert.deepEqual(su.packet.situation.noticedChanges, [{ actor: GU, from: PLACE, to: X }], '乙作为 noticedBy 收到去向');
  assert.equal(su.packet.perceived.some(item => item.channel === 'heard' && item.fragment === YE_SPEECH), true,
    '乙确实有明确投给本人的 heard 片段');
  assert.equal(su.packet.perceived.some(item => item.channel === 'saw' && item.fragment === GU_ACTION), true,
    '乙也确实看全甲的动作');

  const gu = second.get(GU);
  assert.equal(gu.packet.situation.location, X, '甲凭本人的 delivery 依据可改到 X');
  assert.deepEqual(gu.packet.situation.noticedChanges, [{ actor: GU, from: PLACE, to: X }]);
  assert.equal(JSON.stringify(gu.packet).includes(X), true);
});

/* ================================================================== */
/* 3. 正例：乙未列 noticedBy → 允许，乙整份请求无 X，不补 present/变化链   */
/* ================================================================== */

test('R3-2 正例：乙未列 noticedBy（省略/显式 []）→ 允许；乙整份请求无 X、不补 present/noticedChanges', async () => {
  for (const shape of ['omitted', 'empty']) {
    const { built, beat, rows } = await openFirst();
    const guRef = refOf(rows, GU);
    const yeRef = refOf(rows, YE);
    const firstSu = byActor(built.calls.run.slice(0, 3)).get(SU);
    const change = shape === 'omitted'
      ? { ref: guRef, actor: GU, location: X }
      : { ref: guRef, actor: GU, location: X, noticedBy: [] };
    const result = await beat.next([guRef, yeRef], [heardYeByGu(yeRef), sawGuBySu(guRef)], [change]);
    ok(result, `noticedBy ${shape} 时应允许（当事人有依据、无人被通知）`);
    assert.equal(built.calls.run.length, 6);
    assertPromptMatches(built.calls.run);
    const second = byActor(built.calls.run.slice(3));
    const su = second.get(SU);

    // 乙的实际整份最终请求（packet + prompt），不只 perceived。
    assertRequestNoToken(su, X, `noticedBy ${shape}`);
    assertRequestNoToken(su, '后园', `noticedBy ${shape}`);
    assertRequestNoToken(su, '废窑', `noticedBy ${shape}`);
    assert.equal(Object.hasOwn(su.packet.situation, 'noticedChanges'), false, '未列 noticedBy 不补 noticedChanges');
    assert.deepEqual(su.packet.situation.present, firstSu.packet.situation.present,
      '未列 noticedBy 时乙的 present 保持第一拍原样，不补入也不删除甲');
    assert.equal(su.packet.situation.location, PLACE, '乙自己的位置不变');
    assert.equal(su.packet.situation.doing, SU_DOING, '乙自己的手头事照旧');
    assert.equal(JSON.stringify(su.packet).includes('顾川'), true, '乙仍保有第一拍真实见闻（甲的原动作片段）');

    // 当事人甲凭投给自己的 delivery 有依据：自己的变化照常生效，仅有甲本人（与丙自己的发言）含 X。
    const gu = second.get(GU);
    assert.equal(gu.packet.situation.location, X);
    assert.deepEqual(gu.packet.situation.noticedChanges, [{ actor: GU, from: PLACE, to: X }]);
    assert.equal(gu.prompt.includes(X), true);
  }
});

/* ================================================================== */
/* 4. 正例：普通非保留地点 + noticedBy 照常；短包含不误杀（R2 边界）       */
/* ================================================================== */

test('R3-2 普通非保留地点 + noticedBy 照常；短于 4 码点包含不误杀（只守 R2 边界）', async () => {
  // (a) 普通地点 OUT：不命中 reserved → 乙可被通知，且整份请求不含 X。
  {
    const { built, beat, rows } = await openFirst();
    const guRef = refOf(rows, GU);
    const yeRef = refOf(rows, YE);
    const result = await beat.next([guRef, yeRef], [heardYeByGu(yeRef), sawGuBySu(guRef)],
      [{ ref: guRef, actor: GU, location: OUT, noticedBy: [SU] }]);
    ok(result, '普通非保留地点 + noticedBy 应照常');
    assert.equal(built.calls.run.length, 6);
    assertPromptMatches(built.calls.run);
    const second = byActor(built.calls.run.slice(3));
    const su = second.get(SU);
    assert.deepEqual(su.packet.situation.noticedChanges, [{ actor: GU, from: PLACE, to: OUT }]);
    assert.equal(su.prompt.includes(OUT), true, '完整 prompt 应含普通新地点');
    assertRequestNoToken(su, X, '普通地点');
    assert.equal(second.get(GU).packet.situation.location, OUT);
  }

  // (b) reserved='门口'（2 码点）、location='走到门口'：较短一方 <4 码点的包含不算冲突（沿用 R2 口径）；
  // 乙仍无独立依据也不因此拒绝，不得把 R3-2 扩成中文语义/关键词检查。
  {
    const { built, beat, rows } = await openFirst({ reserved: ['门口'] });
    const guRef = refOf(rows, GU);
    const yeRef = refOf(rows, YE);
    const result = await beat.next([guRef, yeRef], [heardYeByGu(yeRef), sawGuBySu(guRef)],
      [{ ref: guRef, actor: GU, location: '走到门口', noticedBy: [SU] }]);
    ok(result, '短于 4 码点的包含不按保留冲突处理');
    assert.equal(built.calls.run.length, 6);
    assert.deepEqual(byActor(built.calls.run.slice(3)).get(SU).packet.situation.noticedChanges,
      [{ actor: GU, from: PLACE, to: '走到门口' }]);
  }
});

/* ================================================================== */
/* 5. 观察者自己的已选外显也可作依据；未选候选不算                       */
/* ================================================================== */

test('R3-2 观察者独立依据：自己本拍已选外显的 text/actionText 可放行；未选候选里的 X 不算', async () => {
  // (a) 乙已选带 actionText 的 speak，其 actionText 含 X → 乙有独立依据，允许。
  {
    const suSpeak = '苏棠_我去里间看看。';
    const suActionText = '苏棠_把后园废窑的钥匙推到桌边。';
    assert.equal(suActionText.includes(X), true);
    const responses = defaultResponses({
      [SU]: [{ outcome: 'speak', text: suSpeak, actionText: suActionText }, silent()],
    });
    const { built, beat, rows } = await openFirst({ responses });
    const guRef = refOf(rows, GU);
    const yeRef = refOf(rows, YE);
    const suRef = refOf(rows, SU);
    const result = await beat.next([guRef, yeRef, suRef], [heardYeByGu(yeRef), sawGuBySu(guRef)],
      [{ ref: guRef, actor: GU, location: X, noticedBy: [SU] }]);
    ok(result, '乙已选 actionText 含 X，可作独立依据');
    assert.equal(built.calls.run.length, 6);
    assertPromptMatches(built.calls.run);
    const su = byActor(built.calls.run.slice(3)).get(SU);
    assert.equal(JSON.stringify(su.packet).includes(X), true, '乙整份 packet 可见 X');
    assert.equal(su.prompt.includes(X), true, '乙完整 prompt 可见 X');
    assert.equal(su.packet.ownOutward.items.some(item => item.kind === 'did' && item.text === suActionText), true,
      'X 来自乙自己已选外显的 actionText');
    assert.deepEqual(su.packet.situation.noticedChanges, [{ actor: GU, from: PLACE, to: X }]);
  }

  // (b) 乙已选 act 的 text 含 X → 同样可作独立依据，允许。
  {
    const suText = '苏棠_我猜到后园废窑去了。';
    const responses = defaultResponses({ [SU]: [{ outcome: 'act', text: suText }, silent()] });
    const { built, beat, rows } = await openFirst({ responses });
    const guRef = refOf(rows, GU);
    const yeRef = refOf(rows, YE);
    const suRef = refOf(rows, SU);
    const result = await beat.next([guRef, yeRef, suRef], [heardYeByGu(yeRef), sawGuBySu(guRef)],
      [{ ref: guRef, actor: GU, location: X, noticedBy: [SU] }]);
    ok(result, '乙已选 text 含 X，可作独立依据');
    const su = byActor(built.calls.run.slice(3)).get(SU);
    assert.equal(JSON.stringify(su.packet).includes(X), true);
    assert.equal(su.prompt.includes(X), true);
    assert.equal(su.packet.ownOutward.items.some(item => item.kind === 'did' && item.text === suText), true);
    assert.deepEqual(su.packet.situation.noticedChanges, [{ actor: GU, from: PLACE, to: X }]);
  }

  // (c) 乙第一拍候选的 text 虽含 X，但主笔没有选它 → 不是“本拍已选外显”，不能作依据 → conflict。
  {
    const suUnselected = '苏棠_我也听过后园废窑。';
    assert.equal(suUnselected.includes(X), true);
    const responses = defaultResponses({ [SU]: [{ outcome: 'speak', text: suUnselected }, silent()] });
    const { built, beat, rows } = await openFirst({ responses });
    const guRef = refOf(rows, GU);
    const yeRef = refOf(rows, YE);
    const suRow = rows.find(row => row.actor === SU);
    assert.equal(suRow.state, 'candidate', '乙确实提交过含 X 的候选');
    assert.equal(suRow.text.includes(X), true);
    assert.equal([guRef, yeRef].includes(suRow.ref), false, '主笔没有选乙这个含 X 的候选');

    const verifyBefore = built.state.verifyCalls;
    const result = await beat.next([guRef, yeRef], [heardYeByGu(yeRef), sawGuBySu(guRef)],
      [{ ref: guRef, actor: GU, location: X, noticedBy: [SU] }]);
    assertDispatchedObserverClean(built, '乙未选候选的 X 不算依据', X, X);
    assertConflictResult(result, '乙未选候选的 X 不算依据');
    assertConflictStopsNext({ built, beat }, '乙未选候选的 X 不算依据', verifyBefore);
    await assertCannotRetry({ built, beat }, guRef, '乙未选候选的 X 不算依据');
  }
});

/* ================================================================== */
/* 6. 多观察者逐人判断：一个有依据一个无依据拒绝；都有依据允许           */
/* ================================================================== */

test('R3-2 多观察者逐人判断：丙有自己已选外显依据而乙没有 → 拒绝；乙也收到 X delivery 后都有依据 → 允许', async () => {
  // (a) 观察者=[苏棠,叶迟] 与 [叶迟,苏棠] 两种顺序：丙自己的已选发言含 X（有依据），乙没有 →
  // 不能因为名单里有人有依据就放行；逐个收件人核独立依据。
  for (const noticedBy of [[SU, YE], [YE, SU]]) {
    const { built, beat, rows } = await openFirst();
    const guRef = refOf(rows, GU);
    const yeRef = refOf(rows, YE);
    const deliveries = [
      heardYeByGu(yeRef),
      sawGuBySu(guRef),
      { ref: guRef, to: YE, channel: 'saw', fragment: GU_ACTION, recognized: true },
    ];
    const verifyBefore = built.state.verifyCalls;
    const result = await beat.next([guRef, yeRef], deliveries,
      [{ ref: guRef, actor: GU, location: X, noticedBy }]);
    assertDispatchedObserverClean(built, `多观察者 ${noticedBy.join('/')}`, X, X);
    assertConflictResult(result, `多观察者 ${noticedBy.join('/')}`);
    assertConflictStopsNext({ built, beat }, `多观察者 ${noticedBy.join('/')}`, verifyBefore);
    await assertCannotRetry({ built, beat }, guRef, `多观察者 ${noticedBy.join('/')}`);
  }

  // (b) 乙也听清丙的 X（明确投给乙的 delivery）：乙（delivery 依据）与丙（本人已选外显依据）
  // 都有独立依据 → 允许；两人都按 noticedBy 收到变化，整份请求可含 X。
  {
    const reach = baseReach({ [`${YE}>${SU}`]: { sight: false, hearing: 'clear' } });
    const { built, beat, rows } = await openFirst({ reach });
    const guRef = refOf(rows, GU);
    const yeRef = refOf(rows, YE);
    const deliveries = [
      heardYeByGu(yeRef),
      { ref: yeRef, to: SU, channel: 'heard', fragment: YE_SPEECH, recognized: true },
      sawGuBySu(guRef),
      { ref: guRef, to: YE, channel: 'saw', fragment: GU_ACTION, recognized: true },
    ];
    const result = await beat.next([guRef, yeRef], deliveries,
      [{ ref: guRef, actor: GU, location: X, noticedBy: [SU, YE] }]);
    ok(result, '两位观察者都有独立依据时应允许');
    assert.equal(built.calls.run.length, 6);
    assertPromptMatches(built.calls.run);
    const second = byActor(built.calls.run.slice(3));
    for (const observer of [SU, YE]) {
      const call = second.get(observer);
      assert.deepEqual(call.packet.situation.noticedChanges, [{ actor: GU, from: PLACE, to: X }],
        `${observer} 作为有依据的 noticedBy 应收到变化链`);
      assert.equal(JSON.stringify(call.packet).includes(X), true, `${observer} 整份 packet 可含 X`);
      assert.equal(call.prompt.includes(X), true, `${observer} 完整 prompt 可含 X`);
    }
  }
});

/* ================================================================== */
/* 7. 正常 doing / 手头事不回退                                         */
/* ================================================================== */

test('R3-2 正常 doing/手头事不回退：普通 doing + noticedBy 照常，entryLife.doing 与对方手头事保留', async () => {
  const newDoing = '顾川_提着灯在门内站定。';
  const { built, beat, rows } = await openFirst();
  const guRef = refOf(rows, GU);
  const yeRef = refOf(rows, YE);
  const firstSu = byActor(built.calls.run.slice(0, 3)).get(SU);
  const result = await beat.next([guRef, yeRef], [heardYeByGu(yeRef), sawGuBySu(guRef)],
    [{ ref: guRef, actor: GU, doing: newDoing, noticedBy: [SU] }]);
  ok(result, '普通 doing + noticedBy 应照常');
  assert.equal(built.calls.run.length, 6);
  assertPromptMatches(built.calls.run);

  const second = byActor(built.calls.run.slice(3));
  const gu = second.get(GU);
  assert.equal(gu.packet.situation.doing, newDoing, '甲此刻手头事更新为 changes.doing');
  assert.deepEqual(gu.packet.entryLife.doing, [{ text: GU_DOING, basis: 'fixed' }],
    '入场当初的 doing 仍保留在 entryLife.doing，不被覆盖/清空');
  assert.equal(gu.packet.situation.location, PLACE, '未给 location 时不改位置');
  assert.deepEqual(gu.packet.situation.noticedChanges, [{ actor: GU, from: PLACE, to: PLACE }]);

  const su = second.get(SU);
  assert.deepEqual(su.packet.situation.noticedChanges, [{ actor: GU, from: PLACE, to: PLACE }],
    'noticedBy 照常收到变化链（即便位置未变）');
  assert.equal(su.packet.situation.doing, SU_DOING, '乙自己的手头事照旧，不被甲的新 doing 串入或清掉');
  assert.deepEqual(su.packet.entryLife.doing, firstSu.packet.entryLife.doing, '乙的入场 doing 原样保留');
  assertRequestNoToken(su, X, '普通 doing');
  assert.equal(su.prompt.includes(newDoing), false, '甲的新 doing 不串给乙');
});

/* ================================================================== */
/* 8. 普通注册入口回执/渲染：不泄露、零第二拍、不能重抽                 */
/* ================================================================== */

function r3Brief() {
  return {
    owner: '作者口述·R3-2 收件人核对', cutoff: '第四日傍晚前', at: '第四日傍晚', place: PLACE,
    protagonist: GU, locked: ['主角只能是顾川'], reserved: [X],
    reach: [
      { from: YE, to: SU, sight: false, hearing: 'none' },
      { from: SU, to: YE, sight: false, hearing: 'none' },
    ],
    people: [
      {
        name: GU,
        life: [
          { kind: 'history', basis: 'fixed', text: '顾川在里间修灯。' },
          { kind: 'doing', basis: 'fixed', text: GU_DOING },
        ],
      },
      {
        name: SU,
        life: [
          { kind: 'history', basis: 'fixed', text: '苏棠在窗边做针线。' },
          { kind: 'doing', basis: 'fixed', text: SU_DOING },
        ],
      },
      {
        name: YE,
        life: [
          { kind: 'history', basis: 'fixed', text: '叶迟在廊下守夜。' },
          { kind: 'doing', basis: 'fixed', text: YE_DOING },
        ],
      },
    ],
  };
}

test('R3-2 普通注册入口：保留地点误转给无依据的乙 → entry_scene_conflict；零新增 startActivation/prompt；回执与 render 不回显 X；不能重抽', async t => {
  const stage = await makeStage(t);
  stage.actorReply = async packet => {
    if (packet.actor === GU) return { outcome: 'act', text: GU_ACTION };
    if (packet.actor === YE) return { outcome: 'speak', text: YE_SPEECH };
    return { outcome: 'silent', text: '' };
  };
  stage.queueConfirm('entry-scene-brief');
  const proposed = await stage.entry('propose', r3Brief());
  assert.equal(proposed.ok, true, `propose 应成功：${JSON.stringify(proposed).slice(0, 500)}`);
  stage.queueConfirm('entry-scene-actors');
  const first = await stage.entry('rehearse');
  assert.equal(first.ok, true, `rehearse 应成功：${JSON.stringify(first).slice(0, 500)}`);
  assert.equal(stage.starts.length, 3, '第一拍三人各一次 startActivation');
  assert.equal(stage.prompts.length, 3, '第一拍三人各一条完整 prompt');
  assert.equal(stage.prompts.some(prompt => prompt.includes(X)), false, '第一拍完整 prompt 不含 X');
  const rowGu = first.rows.find(row => row.actor === GU);
  const rowYe = first.rows.find(row => row.actor === YE);
  assert.ok(rowGu !== undefined && typeof rowGu.ref === 'string', '顾川应有第一拍候选 ref');
  assert.ok(rowYe !== undefined && typeof rowYe.ref === 'string', '叶迟应有第一拍候选 ref');

  const args = {
    selected: [rowGu.ref, rowYe.ref],
    deliveries: [
      { ref: rowYe.ref, to: GU, channel: 'heard', fragment: YE_SPEECH, recognized: true },
      { ref: rowGu.ref, to: SU, channel: 'saw', fragment: GU_ACTION, recognized: true },
    ],
    changes: [{ ref: rowGu.ref, actor: GU, location: X, noticedBy: [SU] }],
  };
  const startsBefore = stage.starts.length;
  const promptsBefore = stage.prompts.length;
  const resolveBefore = stage.resolveCalls.length;
  const result = await stage.entry('respond', args);

  // 修前（R2 dist）：普通入口 respond 成功并派第二拍，乙整份 packet + 完整 prompt 含 X。
  if (stage.starts.length > startsBefore) {
    const suCall = stage.starts.slice(startsBefore).find(call => call.actor === SU);
    assert.ok(suCall !== undefined, '修前第二拍应有乙的 startActivation');
    const packetHas = JSON.stringify(suCall.packet).includes(X);
    const promptHas = suCall.prompt.includes(X);
    const noticed = suCall.packet.situation?.noticedChanges;
    assert.equal(packetHas, false,
      `修前泄漏：普通入口第二拍乙整份 packet JSON 含 X=${packetHas}；`
      + `situation.noticedChanges=${JSON.stringify(noticed)}；完整 prompt 含 X=${promptHas}；不是只看 perceived`);
    assert.equal(promptHas, false, `修前泄漏：普通入口第二拍乙完整 prompt 含 X（packetHas=${packetHas}）`);
  }

  assert.equal(result.ok, false, `保留地点转给无依据观察者应被拒：${JSON.stringify(result).slice(0, 500)}`);
  assert.equal(result.code, 'entry_scene_conflict');
  assert.equal(stage.starts.length, 3, '拒绝后不得新增 startActivation（第二拍零派发）');
  assert.equal(stage.prompts.length, 3, '拒绝后不得新增 prompt');
  assert.equal(stage.resolveCalls.length, resolveBefore, '拒绝发生在配置解析之前，不新增 resolveCallConfig');
  assert.equal(Object.hasOwn(result, 'rows'), false, 'conflict 不得返回第二拍候选');
  for (const token of [X, '后园', '废窑']) {
    assert.equal(JSON.stringify(result).includes(token), false, `回执 JSON 不得回显「${token}」`);
    assert.equal(String(result.message ?? '').includes(token), false, `失败 message 不得回显「${token}」`);
  }
  const rendered = stage.renderEntry(args, result);
  for (const token of [X, '后园', '废窑']) {
    assert.equal(rendered.includes(token), false, `output.render 不得回显「${token}」`);
  }
  assert.equal(stage.prompts.some(prompt => prompt.includes(X)), false, '所有已发 prompt 均不得含 X');
  for (const prompt of stage.prompts) {
    assert.equal(prompt.includes('后园'), false, '所有已发 prompt 均不得含「后园」');
  }

  // 不能重抽：再次 respond 不会新增派发，也不会得到候选。
  const retry = await stage.entry('respond', args);
  assert.equal(retry.ok, false, '拒绝后不能重抽');
  assert.ok(['entry_scene_conflict', 'entry_scene_stale', 'entry_scene_declined'].includes(retry.code),
    `重抽应被拒绝：${JSON.stringify(retry).slice(0, 300)}`);
  assert.equal(stage.starts.length, 3, '重抽不新增 startActivation');
  assert.equal(stage.prompts.length, 3, '重抽不新增 prompt');
  assert.equal(stage.renderEntry(args, retry).includes(X), false, '重抽失败 render 也不回显 X');
});
