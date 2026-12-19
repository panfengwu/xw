/**
 * 全线 03｜R2-3（actor）：人物视听、noticedBy 分离、第二拍保留冲突，以及 openBeat 的派发事实会话接口。
 *
 * 覆盖：
 * 1. audible 只是物理可达；名字只给有根据认识的人（变化前 sight / after present / 显式 noticed /
 *    本次已核 recognizedFrom 来源）。未识别者即使 hearing=partial 也不得冒名或暗示存在；
 *    perceived 片段/认源、门外仍可听见的已知者保留；验证完整最终请求 packet + prompt，不只 perceived。
 * 2. noticedBy 省略 = 无人（仅 actor 自己记自己的变化）；显式 noticedBy 才是完整 noticedChanges + present 更新。
 *    显式名单仍只认同次该 ref 的 saw 接收者，且必须看全（fragment=完整动作）并认出（recognizedFrom=actor）。
 * 3. 第二拍 changes 的显式 doing / location 与作者 reserved 直接冲突（复用的 R1 归一/相等/≥4 码点包含规则）
 *    且无合法依据时，整条 next 以 conflict 拒绝、零新增、不回显 secret；合法依据仅取该 actor 第一拍已选外显
 *    与本次投给他的已核 fragment；普通 doing/疑问/传闻照常。
 * 4. openBeat：dispatchBeat 第 8 参累计跨两拍的派发事实；dispatched()=hostStarted；
 *    dispatchFacts() 不可枚举、每次返回独立冻结快照（含 hostSend/billed 派生）。
 *
 * 全部使用合成材料与确定性替身；不联网、不调用真实模型、不读真实作品。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actorPrompt } from '../dist/domain/actor-context.js';
import { openBeat } from '../dist/application/continuity-actors.js';
import { ENTRY_LIFE_NOTE, entryReservedTextConflict, normalizeForReserved } from '../dist/domain/entry-scene.js';

/* ------------------------------------------------------------------ */
/* 合成夹具                                                            */
/* ------------------------------------------------------------------ */

const EDITION = Object.freeze({
  workspace: 'WS-R2A', book: 'BOOK-R2A', line: 'LINE-R2A', version: 'VER-R2A', world: 'WORLD-R2A', anchors: 'ANCHORS-R2A',
});
const THROUGH = 61;
const PLACE = '内堂';
const OUT = '外廊';
const AS_OF = '第三日午后';
const NOTE = ENTRY_LIFE_NOTE;
const PEOPLE = ['顾川', '苏棠', '叶迟'];
const [GU, SU, YE] = PEOPLE;
const PROVIDER = 'fake-actor-r2a';
const PROMPT_MARKER = '仅使用下面的本角色材料：\n';

function reachRow(from, to, sight, hearing) {
  return { from, to, sight, hearing };
}

/** 全体有序人对的完整 reach 矩阵；未列方向默认不可见、不可闻。 */
function reachMatrix(people, overrides = {}) {
  const rows = [];
  for (const from of people) {
    for (const to of people) {
      if (from === to) continue;
      const row = overrides[`${from}>${to}`] ?? { sight: false, hearing: 'none' };
      rows.push(reachRow(from, to, row.sight, row.hearing));
    }
  }
  return rows;
}

function allReach(people, sight = true, hearing = 'clear') {
  return people.flatMap(from => people.filter(to => to !== from)
    .map(to => reachRow(from, to, sight, hearing)));
}

function fact(text, basis = 'fixed') {
  return { text, basis };
}

function saying(text, over = {}) {
  return {
    text,
    basis: 'rumor',
    heard: 'whole',
    origin: 'in-world',
    sourceKnown: false,
    meaningKnown: false,
    belief: 'unknown',
    ...over,
  };
}

/** 本人入场前生活：七桶齐全，note 用 A 的 ENTRY_LIFE_NOTE。 */
function entryLife(over = {}) {
  return {
    asOf: AS_OF,
    history: [],
    feelings: [],
    plans: [],
    doing: [],
    sayings: [],
    obligations: [],
    unknowns: [],
    note: NOTE,
    ...over,
  };
}

function lifeOf(holder, over = {}) {
  return { edition: { ...EDITION }, through: THROUGH, holder, place: PLACE, entries: [], ...over };
}

function exchangeOf({ people = PEOPLE, reach = allReach(people), edition = EDITION } = {}) {
  return {
    edition: { ...edition },
    through: THROUGH,
    place: PLACE,
    people: [...people],
    reach: reach.map(row => ({ ...row })),
    candidates: [],
    chosen: [],
    deliveries: [],
  };
}

/** 到场投影：每人一条非 unknown 的普通 doing，可按人追加 unknowns/sayings 等。 */
function entryOf(people = PEOPLE, reach = allReach(people), doing = {}, extra = {}) {
  return {
    asOf: AS_OF,
    place: PLACE,
    people: people.map(name => ({
      name,
      life: entryLife({
        doing: [fact(doing[name] ?? `${name}_正在手头忙活`)],
        ...(extra[name] ?? {}),
      }),
    })),
    reach: reach.map(row => ({ ...row })),
  };
}

function evidenceOf(request, over = {}) {
  return {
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
    ...over,
  };
}

function reply(request, structured, over = {}) {
  return { status: 'candidate', structured, evidence: evidenceOf(request, over) };
}

/**
 * 确定性运行端替身：可控制宿主启动事件、回包队列与 run 时钩子。
 * startMode：started（attempted+started）、attempted（只 attempted）、not-started、legacy（完全不发事件）。
 */
function makeRuntime(responses = {}, { modes = {}, defaultMode = 'started', onRun } = {}) {
  const calls = { preflight: [], run: [] };
  const queues = new Map();
  for (const [actor, value] of Object.entries(responses)) {
    queues.set(actor, Array.isArray(value) ? [...value] : value);
  }
  const runtime = {
    async preflight(input) {
      calls.preflight.push(input);
      return { ok: true, provider: PROVIDER, isolation: 'declared-fresh' };
    },
    run(request) {
      calls.run.push(request);
      const rawMode = modes[request.actor] ?? defaultMode;
      const mode = typeof rawMode === 'function' ? rawMode(request, calls) : rawMode;
      if (mode === 'started') {
        request.onHostStart?.('start-attempted');
        request.onHostStart?.('started');
      } else if (mode === 'attempted') {
        request.onHostStart?.('start-attempted');
      } else if (mode === 'not-started') {
        request.onHostStart?.('not-started');
      }
      if (onRun !== undefined) onRun(request, calls);
      if (mode === 'not-started') {
        return Promise.resolve({
          status: 'failed', code: 'fixture_not_started', message: 'fixture: host not started',
        });
      }
      let value = queues.get(request.actor);
      if (Array.isArray(value)) value = value.shift();
      let produced;
      try {
        if (value === undefined) produced = reply(request, { outcome: 'silent', text: '' });
        else if (typeof value === 'function') produced = value(request, calls.run.length);
        else if (value !== null && typeof value === 'object' && 'status' in value) produced = value;
        else produced = reply(request, value);
      } catch (error) {
        return Promise.reject(error);
      }
      return Promise.resolve(produced);
    },
  };
  return { runtime, calls };
}

/** 一次 openBeat 的完整 BeatAccess 替身：opening book（无前章）+ 可选 reserved。 */
function makeAccess({
  people = PEOPLE,
  reach = allReach(people),
  entry,
  responses = {},
  reserved = [],
  modes,
  defaultMode = 'started',
  onRun,
  timeoutMs = 1000,
} = {}) {
  const scene = {
    request: {
      atlas: { edition: { ...EDITION }, places: [PLACE], roads: [] },
      past: { edition: { ...EDITION }, through: THROUGH, initial: {}, rules: [], facts: [], notices: [] },
      cast: people.map(id => ({ id, born: 1, stays: [{ place: PLACE, start: 1, end: THROUGH + 50 }], details: [] })),
      author: { edition: { ...EDITION }, protagonist: people[0], locked: [], delegated: [], reserved: [...reserved] },
      exchange: exchangeOf({ people, reach }),
    },
    lives: people.map(person => lifeOf(person, { edition: { ...EDITION } })),
    writer: {
      protagonist: people[0], locked: [], delegated: [], reserved: [...reserved],
      local: [], partial: false,
    },
  };
  if (entry !== undefined) scene.entry = entry;
  const state = { alive: true, verifyCalls: 0, issueCount: 0 };
  const { runtime, calls } = makeRuntime(responses, {
    modes,
    defaultMode,
    onRun: onRun === undefined ? undefined : (request, runCalls) => onRun(request, runCalls, state),
  });
  const controller = new AbortController();
  const bookValue = { opening: 'entry-no-chapter', carry: [] };
  const access = {
    book: bookValue,
    scene,
    runtime,
    issue: () => `R2A-${++state.issueCount}`,
    verify: async () => {
      state.verifyCalls += 1;
      return state.alive;
    },
    signal: controller.signal,
    timeoutMs,
  };
  return { access, runtime, calls, state, scene, book: bookValue, responses, controller };
}

function ok(result, label = '') {
  assert.equal(result?.ok, true, `${label} ${JSON.stringify(result)}`);
  return result.value;
}

function failed(result, code, label = '') {
  assert.equal(result?.ok, false, `${label} 应失败：${JSON.stringify(result)}`);
  assert.deepEqual(Object.keys(result).sort(), ['code', 'ok'], label);
  if (code !== undefined) assert.equal(result.code, code, label);
  return result;
}

function refOf(rows, actor) {
  const row = rows.find(item => (item.actor ?? item.holder) === actor);
  assert.ok(row, `缺少 ${actor} 的行`);
  assert.equal(row.state, 'candidate', `${actor} 应为候选`);
  const ref = row.ref ?? row.candidate?.candidateId;
  assert.equal(typeof ref, 'string');
  return ref;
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
    assert.equal(call.prompt, actorPrompt(call.packet));
    const index = call.prompt.indexOf(PROMPT_MARKER);
    assert.ok(index >= 0);
    assert.deepEqual(JSON.parse(call.prompt.slice(index + PROMPT_MARKER.length)), call.packet);
  }
}

function assertTokenAbsent(packet, prompt, token, label) {
  assert.equal(JSON.stringify(packet).includes(token), false, `${label}：packet 不得出现 ${token}`);
  assert.equal(prompt.includes(token), false, `${label}：prompt 不得出现 ${token}`);
}

/* ================================================================== */
/* 1. R2-1 audible：物理可达不等于认识姓名                              */
/* ================================================================== */

test('R2-1 audible：未识的门外 partial 声不入名；已知门外者与 saw 认源保留；验完整 packet+prompt', async () => {
  // 变化前：顾川见过苏棠；苏棠见过顾川、叶迟；叶迟只见苏棠。叶迟从没看见过顾川。
  const reach = reachMatrix(PEOPLE, {
    [`${GU}>${SU}`]: { sight: true, hearing: 'clear' },
    [`${GU}>${YE}`]: { sight: false, hearing: 'none' },
    [`${SU}>${GU}`]: { sight: true, hearing: 'clear' },
    [`${SU}>${YE}`]: { sight: true, hearing: 'none' },
    [`${YE}>${GU}`]: { sight: false, hearing: 'none' },
    [`${YE}>${SU}`]: { sight: true, hearing: 'none' },
  });
  const entry = entryOf(PEOPLE, reach);
  const action = '顾川_从内堂出去，把外廊的门带上。';
  const responses = {
    [GU]: [{ outcome: 'act', text: action }, { outcome: 'silent', text: '' }],
    [SU]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
    [YE]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
  };
  const built = makeAccess({ reach, entry, responses });
  const beat = ok(openBeat(built.access), 'openBeat');
  const first = ok(await beat.first(), '首拍');
  assert.equal(built.calls.run.length, 3);
  const guRef = refOf(first.rows, GU);
  ok(await beat.next([guRef], [
    { ref: guRef, to: SU, channel: 'saw', fragment: action, recognized: true },
  ], [{
    ref: guRef, actor: GU, location: OUT, doing: '顾川_此刻站在外廊',
    noticedBy: [SU],
    reach: [
      { from: GU, to: SU, sight: false, hearing: 'clear' },
      { from: GU, to: YE, sight: false, hearing: 'partial' },
    ],
  }]), '第二拍');
  assert.equal(built.calls.run.length, 6);
  assert.equal(beat.dispatched(), 6, '六个宿主启动都确认');
  assertPromptMatches(built.calls.run.slice(3));
  const second = byActor(built.calls.run.slice(3));
  const gu = second.get(GU).packet;
  const su = second.get(SU).packet;
  const ye = second.get(YE).packet;

  // 门外仍可听见的已知者保留：苏棠变化前见过顾川，仍听得见外廊的顾川；顾川也仍听得见苏棠。
  assert.deepEqual(su.situation.audible, [GU], '苏棠认得顾川：门外 clear 声保留');
  assert.deepEqual(gu.situation.audible, [SU], '顾川认得苏棠：仍听得见');
  // 叶迟没看见过顾川、未被通知、也没认源：即使 hearing=partial 也不得出现名字/存在。
  assert.deepEqual(ye.situation.audible, [], '未识者不得因 partial 进入 audible');
  assert.deepEqual(ye.situation.present, [SU]);
  assert.equal(Object.hasOwn(ye.situation, 'noticedChanges'), false);
  assert.deepEqual(ye.perceived, []);

  // 完整最终请求：packet 与 prompt（不只是 perceived）都不能出现顾川的姓名或离开信息。
  const yeCall = second.get(YE);
  assertTokenAbsent(ye, yeCall.prompt, GU, '叶迟');
  for (const marker of [action, '顾川_此刻站在外廊', OUT, '把外廊的门带上']) {
    assertTokenAbsent(ye, yeCall.prompt, marker, '叶迟');
  }

  // 苏棠、顾川仍拿到全部合法信息。
  assert.deepEqual(su.perceived, [{ channel: 'saw', fragment: action, recognizedFrom: GU }]);
  assert.deepEqual(su.situation.noticedChanges, [{ actor: GU, from: PLACE, to: OUT }]);
  assert.deepEqual(su.situation.present, [YE]);
  assert.deepEqual(gu.situation.noticedChanges, [{ actor: GU, from: PLACE, to: OUT }]);
  assert.equal(gu.situation.location, OUT);
  assert.equal(gu.situation.doing, '顾川_此刻站在外廊');
});

test('R2-1 audible：未声明 changes 时整字段不出现；partial 但未识不入名；已识但不可闻也不入名', async () => {
  // 苏棠见过顾川；叶迟→苏棠 hearing=partial，但苏棠从未见过叶迟。
  const reach = reachMatrix(PEOPLE, {
    [`${GU}>${SU}`]: { sight: true, hearing: 'clear' },
    [`${SU}>${GU}`]: { sight: true, hearing: 'clear' },
    [`${YE}>${SU}`]: { sight: false, hearing: 'partial' },
    [`${SU}>${YE}`]: { sight: false, hearing: 'none' },
    [`${GU}>${YE}`]: { sight: false, hearing: 'none' },
    [`${YE}>${GU}`]: { sight: false, hearing: 'none' },
  });
  const entry = entryOf(PEOPLE, reach);
  const action = '顾川_把算盘拨响。';
  const responses = {
    [GU]: [{ outcome: 'act', text: action }, { outcome: 'silent', text: '' }],
    [SU]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
    [YE]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
  };
  const play = async changeOf => {
    const built = makeAccess({ reach, entry, responses });
    const beat = ok(openBeat(built.access), 'openBeat');
    const first = ok(await beat.first(), '首拍');
    assert.equal(built.calls.run.length, 3);
    const ref = refOf(first.rows, GU);
    const deliveries = [{ ref, to: SU, channel: 'saw', fragment: action, recognized: true }];
    const change = changeOf(ref);
    const second = change === undefined
      ? await beat.next([ref], deliveries)
      : await beat.next([ref], deliveries, change);
    return { built, beat, ref, second };
  };

  // (a) 无 changes：旧路线不构造 aftermath，audible/noticedChanges 整个字段都不出现；叶迟不出现。
  {
    const { built, second } = await play(() => undefined);
    ok(second, '无 changes');
    assert.equal(built.calls.run.length, 6);
    const suCall = byActor(built.calls.run.slice(3)).get(SU);
    const su = suCall.packet;
    assert.equal(Object.hasOwn(su.situation, 'audible'), false, '未声明 changes 不得出现 audible');
    assert.equal(Object.hasOwn(su.situation, 'noticedChanges'), false);
    assert.deepEqual(su.situation.present, [GU]);
    assertTokenAbsent(su, suCall.prompt, YE, '无 changes 的苏棠');
    assert.equal(JSON.stringify(su.situation).includes('audible'), false);
  }

  // (b) 有 changes（甲停手 doing），叶迟→苏棠 hearing=partial 未变，但苏棠未识叶迟：叶迟不得入名。
  {
    const { built, second } = await play(ref => [{ ref, actor: GU, doing: '顾川_放下算盘。' }]);
    ok(second, 'changes 普通 doing');
    assert.equal(built.calls.run.length, 6);
    const suCall = byActor(built.calls.run.slice(3)).get(SU);
    const su = suCall.packet;
    assert.deepEqual(su.situation.audible, [GU], '只给有根据认识的顾川；partial 的叶迟不得冒名');
    assert.deepEqual(su.situation.present, [GU], '未注意者 present 保持原值');
    assert.equal(Object.hasOwn(su.situation, 'noticedChanges'), false);
    assertTokenAbsent(su, suCall.prompt, YE, 'partial 未识的叶迟');
    assert.equal(JSON.stringify(su.situation).includes(YE), false, 'situation 也不得出现叶迟');
  }

  // (c) changes 把 GU→SU 改成 hearing=none：认识顾川但已不可闻 → 也不入名；叶迟仍不可入名。
  {
    const { built, second } = await play(ref => [{
      ref, actor: GU, doing: '顾川_放下算盘。',
      reach: [{ from: GU, to: SU, sight: true, hearing: 'none' }],
    }]);
    ok(second, '不可闻');
    const suCall = byActor(built.calls.run.slice(3)).get(SU);
    const su = suCall.packet;
    assert.deepEqual(su.situation.audible, [], '已识但不可闻也不得入名');
    assert.deepEqual(su.situation.present, [GU], 'present 仍按变化前 sight 的可见');
    assert.equal(JSON.stringify(su.situation).includes(YE), false);
    assertTokenAbsent(su, suCall.prompt, YE, '不可闻的苏棠');
  }
});

test('R2-1 audible：只有本次已核 recognizedFrom 的来源可凭认源入名；未认源或已不可闻则不入名', async () => {
  // 顾川→苏棠 sight=false, hearing=clear：苏棠只闻其声、从未见其人。叶迟对苏棠不可闻。
  const reach = reachMatrix(PEOPLE, {
    [`${GU}>${SU}`]: { sight: false, hearing: 'clear' },
    [`${SU}>${GU}`]: { sight: true, hearing: 'clear' },
    [`${GU}>${YE}`]: { sight: false, hearing: 'none' },
    [`${YE}>${GU}`]: { sight: false, hearing: 'none' },
    [`${SU}>${YE}`]: { sight: true, hearing: 'none' },
    [`${YE}>${SU}`]: { sight: false, hearing: 'none' },
  });
  const entry = entryOf(PEOPLE, reach);
  const speech = '账册第三页对不上。';
  const responses = {
    [GU]: [{ outcome: 'speak', text: speech, actionText: '顾川_起身往门口走。' }, { outcome: 'silent', text: '' }],
    [SU]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
    [YE]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
  };
  const play = async ({ recognized, reachAfter }) => {
    const built = makeAccess({ reach, entry, responses });
    const beat = ok(openBeat(built.access), 'openBeat');
    const first = ok(await beat.first(), '首拍');
    assert.equal(built.calls.run.length, 3);
    const ref = refOf(first.rows, GU);
    const delivery = { ref, to: SU, channel: 'heard', fragment: speech };
    if (recognized !== undefined) delivery.recognized = recognized;
    const change = { ref, actor: GU, location: OUT, doing: '顾川_在门外压低声音。' };
    if (reachAfter !== undefined) change.reach = reachAfter;
    const second = await beat.next([ref], [delivery], [change]);
    return { built, beat, ref, second };
  };

  // (a) 听清并认源 recognized:true → 苏棠虽没见过顾川，也知道来源姓名，audible 可含顾川。
  {
    const { built, second } = await play({ recognized: true });
    ok(second, 'heard recognized');
    const su = byActor(built.calls.run.slice(3)).get(SU).packet;
    assert.deepEqual(su.perceived, [{ channel: 'heard', fragment: speech, recognizedFrom: GU }]);
    assert.deepEqual(su.situation.audible, [GU], '已核 recognizedFrom 的来源可入名');
    assert.deepEqual(su.situation.present, [], '未通知（省略 noticedBy）：present 不被补全');
    assert.equal(Object.hasOwn(su.situation, 'noticedChanges'), false);
  }

  // (b) 听了同一句但未认源 → 苏棠不知道是谁，audible 不得出现顾川；整份请求也不得出现其姓名。
  {
    const { built, second } = await play({ recognized: false });
    ok(second, 'heard 未认源');
    const suCall = byActor(built.calls.run.slice(3)).get(SU);
    const su = suCall.packet;
    assert.deepEqual(su.perceived, [{ channel: 'heard', fragment: speech }]);
    assert.deepEqual(su.situation.audible, [], '未认源的声不得带出姓名');
    assertTokenAbsent(su, suCall.prompt, GU, '未认源的苏棠');
  }

  // (c) 认了源但变化后 GU→SU hearing=none：不可闻 → 不入名；perceived 的认源仍原样保留。
  {
    const { built, second } = await play({
      recognized: true,
      reachAfter: [{ from: GU, to: SU, sight: false, hearing: 'none' }],
    });
    ok(second, '认源但不可闻');
    const su = byActor(built.calls.run.slice(3)).get(SU).packet;
    assert.deepEqual(su.perceived, [{ channel: 'heard', fragment: speech, recognizedFrom: GU }],
      '已核 perceived 与认源不得因不可闻被删除');
    assert.deepEqual(su.situation.audible, [], '不可闻时不入名');
  }
});

test('R2-1 audible：变化后 present 看见的人（after sight）也可入名', async () => {
  // 变化前叶迟看不见顾川（sight=false, hearing=partial）：顾川只觉有声音、不识其人。
  const reach = reachMatrix(PEOPLE, {
    [`${GU}>${SU}`]: { sight: true, hearing: 'clear' },
    [`${SU}>${GU}`]: { sight: true, hearing: 'clear' },
    [`${YE}>${GU}`]: { sight: false, hearing: 'partial' },
    [`${GU}>${YE}`]: { sight: false, hearing: 'none' },
    [`${SU}>${YE}`]: { sight: true, hearing: 'none' },
    [`${YE}>${SU}`]: { sight: true, hearing: 'none' },
  });
  const entry = entryOf(PEOPLE, reach);
  const action = '顾川_把灯芯挑亮。';
  const responses = {
    [GU]: [{ outcome: 'act', text: action }, { outcome: 'silent', text: '' }],
    [SU]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
    [YE]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
  };
  const built = makeAccess({ reach, entry, responses });
  const beat = ok(openBeat(built.access), 'openBeat');
  const first = ok(await beat.first(), '首拍');
  const firstGu = byActor(built.calls.run).get(GU).packet;
  assert.deepEqual(firstGu.situation.present, [SU], '变化前顾川只见苏棠，没看见叶迟');
  const ref = refOf(first.rows, GU);
  ok(await beat.next([ref], [], [{
    ref, actor: GU, doing: '顾川_看清了门边的人',
    reach: [{ from: YE, to: GU, sight: true, hearing: 'partial' }],
  }]), '变化后看清叶迟');
  const gu = byActor(built.calls.run.slice(3)).get(GU).packet;
  assert.deepEqual(gu.situation.present, [SU, YE], '变化后顾川真的看见叶迟');
  assert.deepEqual(gu.situation.audible, [SU, YE], 'present 中已识且可闻的人可入名');
});

/* ================================================================== */
/* 2. R2-2 noticedBy：省略=无人；显式且看全+认出才通知                  */
/* ================================================================== */

test('R2-2 noticedBy 省略=无人：仅 actor 自己记自己的变化；显式 noticedBy 才给完整 noticedChanges + present 更新', async () => {
  const reach = allReach(PEOPLE);
  const entry = entryOf(PEOPLE, reach);
  const action = '顾川_推门走到外廊。';
  const responses = {
    [GU]: [{ outcome: 'act', text: action }, { outcome: 'silent', text: '' }],
    [SU]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
    [YE]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
  };
  const run = async changeOf => {
    const built = makeAccess({ reach, entry, responses });
    const beat = ok(openBeat(built.access), 'openBeat');
    const first = ok(await beat.first(), '首拍');
    assert.equal(built.calls.run.length, 3);
    const ref = refOf(first.rows, GU);
    const deliveries = [
      { ref, to: SU, channel: 'saw', fragment: action, recognized: true },
      { ref, to: YE, channel: 'saw', fragment: action, recognized: true },
    ];
    const second = await beat.next([ref], deliveries, [changeOf(ref)]);
    return { built, beat, ref, second };
  };
  const notice = { actor: GU, from: PLACE, to: OUT };

  // (1) 省略 noticedBy = 无人：乙/丙虽都看全、认出并收到 saw，也不得被通知，不得更新 present。
  {
    const { built, second } = await run(ref => ({ ref, actor: GU, location: OUT, doing: '顾川_站在外廊' }));
    ok(second, '省略 noticedBy');
    assert.equal(built.calls.run.length, 6);
    assertPromptMatches(built.calls.run.slice(3));
    const by = byActor(built.calls.run.slice(3));
    const gu = by.get(GU).packet;
    assert.deepEqual(gu.situation.noticedChanges, [notice], 'actor 自己总记自己的变化');
    assert.deepEqual(gu.situation.present, []);
    for (const watcher of [SU, YE]) {
      const packet = by.get(watcher).packet;
      assert.equal(Object.hasOwn(packet.situation, 'noticedChanges'), false, `${watcher} 不得被自动通知`);
      assert.equal(JSON.stringify(packet.situation).includes('noticedChanges'), false);
      assert.equal(packet.perceived.length, 1, '已核 saw 仍保留在 perceived');
    }
    assert.deepEqual(by.get(SU).packet.situation.present, [GU, YE], '未注意者 present 保持变化前原值');
    assert.deepEqual(by.get(YE).packet.situation.present, [GU, SU]);
  }

  // (2) 显式 [] 与省略相同：无人被通知。
  {
    const { built, second } = await run(ref => ({
      ref, actor: GU, location: OUT, doing: '顾川_站在外廊', noticedBy: [],
    }));
    ok(second, 'noticedBy=[]');
    const by = byActor(built.calls.run.slice(3));
    assert.deepEqual(by.get(GU).packet.situation.noticedChanges, [notice]);
    for (const watcher of [SU, YE]) {
      assert.equal(Object.hasOwn(by.get(watcher).packet.situation, 'noticedChanges'), false);
    }
    assert.deepEqual(by.get(SU).packet.situation.present, [GU, YE]);
    assert.deepEqual(by.get(YE).packet.situation.present, [GU, SU]);
  }

  // (3) 显式只列苏棠（她看全+认出）：苏棠拿到完整 {actor,from,to} 并更新 present；
  //     叶迟也看全认出但未被列出 → 仍不被通知、present 不更新。
  {
    const { built, second } = await run(ref => ({
      ref, actor: GU, location: OUT, doing: '顾川_站在外廊', noticedBy: [SU],
    }));
    ok(second, '显式 noticedBy');
    assert.equal(built.calls.run.length, 6);
    assertPromptMatches(built.calls.run.slice(3));
    const by = byActor(built.calls.run.slice(3));
    const suCall = by.get(SU);
    const su = suCall.packet;
    assert.deepEqual(su.situation.noticedChanges, [notice], '看全+认出+显式注意 → 完整整条');
    assert.deepEqual(Object.keys(su.situation.noticedChanges[0]).sort(), ['actor', 'from', 'to']);
    assert.deepEqual(su.situation.present, [YE], '苏棠注意到顾川离开：present 移除顾川');
    assert.deepEqual(su.perceived, [{ channel: 'saw', fragment: action, recognizedFrom: GU }]);
    assert.ok(suCall.prompt.includes('"noticedChanges"'), '最终 prompt 确实带整条');
    const ye = by.get(YE).packet;
    assert.equal(Object.hasOwn(ye.situation, 'noticedChanges'), false, '未被列出的叶迟不被通知');
    assert.deepEqual(ye.situation.present, [GU, SU], '叶迟 present 保持变化前原值');
    assert.deepEqual(by.get(GU).packet.situation.noticedChanges, [notice]);
  }
});

test('R2-2 noticedBy 不从中文猜：动作/doing 里写“看见/注意到/知道”也不替代显式 noticedBy', async () => {
  const reach = allReach(PEOPLE);
  const entry = entryOf(PEOPLE, reach);
  const action = '顾川_看见外廊有人影，注意到灯灭了，推门出去看看。';
  const doing = '顾川_注意到门外有动静，站在外廊左右张望。';
  const responses = {
    [GU]: [{ outcome: 'act', text: action }, { outcome: 'silent', text: '' }],
    [SU]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
    [YE]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
  };
  const built = makeAccess({ reach, entry, responses });
  const beat = ok(openBeat(built.access), 'openBeat');
  const first = ok(await beat.first(), '首拍');
  const ref = refOf(first.rows, GU);
  ok(await beat.next([ref], [
    { ref, to: SU, channel: 'saw', fragment: action, recognized: true },
    { ref, to: YE, channel: 'saw', fragment: action, recognized: true },
  ], [{ ref, actor: GU, location: OUT, doing }]), '未声明 noticedBy 的第二拍');
  const by = byActor(built.calls.run.slice(3));
  for (const watcher of [SU, YE]) {
    const call = by.get(watcher);
    const packet = call.packet;
    assert.equal(Object.hasOwn(packet.situation, 'noticedChanges'), false, `${watcher}：中文词不触发通知`);
    assert.equal(JSON.stringify(packet.situation).includes(doing), false, `${watcher}：situation 不出现 doing`);
    assert.equal(JSON.stringify(packet.situation).includes(OUT), false, `${watcher}：situation 不补全去处`);
    assert.deepEqual(packet.situation.present, watcher === SU ? [GU, YE] : [GU, SU], 'present 不因字眼更新');
  }
  assert.deepEqual(by.get(GU).packet.situation.noticedChanges, [{ actor: GU, from: PLACE, to: OUT }]);
});

test('R2-2 noticedBy 校验：只认同次该 ref 的 saw 接收者且必须看全+认出；不满足 fail-closed 零第二拍、不能重抽', async () => {
  const reach = allReach(PEOPLE);
  const entry = entryOf(PEOPLE, reach);
  const action = '顾川_推门走到外廊。';
  const partial = '顾川_推门'; // 严格前缀：saw 合法但不完整
  assert.ok(action.includes(partial) && partial.length < action.length);
  const responses = {
    [GU]: [{ outcome: 'act', text: action }, { outcome: 'silent', text: '' }],
    [SU]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
    [YE]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
  };
  const setup = async () => {
    const built = makeAccess({ reach, entry, responses });
    const beat = ok(openBeat(built.access), 'openBeat');
    const first = ok(await beat.first(), '首拍');
    assert.equal(built.calls.run.length, 3);
    return { built, beat, first, ref: refOf(first.rows, GU) };
  };
  const saw = (ref, to, fragment, recognized) => ({
    ref, to, channel: 'saw', fragment,
    ...(recognized === undefined ? {} : { recognized }),
  });
  const full = (ref, to) => saw(ref, to, action, true);
  const change = (ref, noticedBy) => ({ ref, actor: GU, location: OUT, noticedBy });

  const expectRejected = async (label, code, spec) => {
    const s = await setup();
    const result = await s.beat.next([s.ref], spec.deliveries(s.ref), spec.changes(s.ref));
    failed(result, code, label);
    assert.equal(s.built.calls.run.length, 3, `${label}：不得派第二拍（零新增）`);
    assert.equal(s.beat.dispatched(), 3, `${label}：只计首拍已确认启动的 3 次`);
    assert.equal(JSON.stringify(result).includes(GU), false, `${label}：失败结果不回显姓名/正文`);
    // 已尝试 → 即使换成合法参数也不能重抽。
    const retry = await s.beat.next([s.ref], [full(s.ref, SU)], [change(s.ref, [SU])]);
    failed(retry, 'blocked', `${label}：非法 noticedBy 后本场不能重抽`);
    assert.equal(s.built.calls.run.length, 3, `${label}：重抽也不得派发`);
  };

  await expectRejected('只收到片段+认出，显式 noticedBy', 'blocked', {
    deliveries: r => [saw(r, SU, partial, true)],
    changes: r => [change(r, [SU])],
  });
  await expectRejected('看全但未认源（recognized 缺省），显式 noticedBy', 'blocked', {
    deliveries: r => [{ ref: r, to: SU, channel: 'saw', fragment: action }],
    changes: r => [change(r, [SU])],
  });
  await expectRejected('看全但 recognized:false，显式 noticedBy', 'blocked', {
    deliveries: r => [saw(r, SU, action, false)],
    changes: r => [change(r, [SU])],
  });
  await expectRejected('显式点了没收到 saw 的人', 'blocked', {
    deliveries: r => [full(r, SU)],
    changes: r => [change(r, [YE])],
  });
  await expectRejected('noticedBy 含本人', 'invalid', {
    deliveries: r => [full(r, SU)],
    changes: r => [change(r, [GU])],
  });
  await expectRejected('noticedBy 重复', 'invalid', {
    deliveries: r => [full(r, SU), full(r, YE)],
    changes: r => [change(r, [SU, SU])],
  });
  await expectRejected('noticedBy 不在场', 'invalid', {
    deliveries: r => [full(r, SU)],
    changes: r => [change(r, ['无名'])],
  });
  await expectRejected('noticedBy 非数组', 'invalid', {
    deliveries: r => [full(r, SU)],
    changes: r => [change(r, SU)],
  });

  // 正例：看全 + 认出 + 显式 noticedBy 才给整条。
  {
    const s = await setup();
    const second = await s.beat.next([s.ref], [full(s.ref, SU)], [change(s.ref, [SU])]);
    ok(second, '看全+认出+显式 noticedBy 正例');
    assert.equal(s.built.calls.run.length, 6);
    const by = byActor(s.built.calls.run.slice(3));
    assert.deepEqual(by.get(SU).packet.situation.noticedChanges, [{ actor: GU, from: PLACE, to: OUT }]);
    assert.deepEqual(by.get(SU).packet.situation.present, [YE]);
  }

  // 只收到 heard（非 saw）的人即使被显式点名，也不得被通知：换一位带动作的 speak 说话人，
  // 让 heard 转送本身合法，但 noticedBy 只认同次该 ref 的 saw 接收者。
  {
    const speech = '苏棠_我先说一句。';
    const actText = '苏棠_把手按在门框上。';
    const responses2 = {
      [GU]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
      [SU]: [{ outcome: 'speak', text: speech, actionText: actText }, { outcome: 'silent', text: '' }],
      [YE]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
    };
    const built2 = makeAccess({ reach, entry, responses: responses2 });
    const beat2 = ok(openBeat(built2.access), 'openBeat');
    const first2 = ok(await beat2.first(), '首拍');
    const suRef = refOf(first2.rows, SU);
    failed(await beat2.next([suRef], [
      { ref: suRef, to: YE, channel: 'heard', fragment: speech, recognized: true },
    ], [{ ref: suRef, actor: SU, location: OUT, noticedBy: [YE] }]), 'blocked', '只收到 heard 的人不算注意到');
    assert.equal(built2.calls.run.length, 3, '只收到 heard 的 noticedBy：不得派第二拍');
  }
});

test('R2-2 noticedBy 正例：带 actionText 的 speak 看全 actionText 并认出，显式 noticedBy 可通知', async () => {
  const reach = allReach(PEOPLE);
  const entry = entryOf(PEOPLE, reach);
  const speech = '顾川_我出去一下。';
  const actionText = '顾川_转身推门走到外廊。';
  const responses = {
    [GU]: [{ outcome: 'speak', text: speech, actionText }, { outcome: 'silent', text: '' }],
    [SU]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
    [YE]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
  };
  const built = makeAccess({ reach, entry, responses });
  const beat = ok(openBeat(built.access), 'openBeat');
  const first = ok(await beat.first(), '首拍');
  const ref = refOf(first.rows, GU);
  ok(await beat.next([ref], [
    { ref, to: SU, channel: 'saw', fragment: actionText, recognized: true },
  ], [{ ref, actor: GU, location: OUT, noticedBy: [SU] }]), 'actionText 完整动作 + 认出 + 显式注意');
  assert.equal(built.calls.run.length, 6);
  const su = byActor(built.calls.run.slice(3)).get(SU).packet;
  assert.deepEqual(su.perceived, [{ channel: 'saw', fragment: actionText, recognizedFrom: GU }]);
  assert.deepEqual(su.situation.noticedChanges, [{ actor: GU, from: PLACE, to: OUT }]);
  assert.deepEqual(su.situation.present, [YE]);
});

/* ================================================================== */
/* 3. R2-3 第二拍 changes 的保留冲突                                    */
/* ================================================================== */

test('R2-3 规则复用：normalize/相等/≥4 码点包含与 R1 首拍 entryReservedConflict 同一口径', () => {
  assert.equal(normalizeForReserved('  当票  藏在\r\n夹墙里  '), '当票 藏在 夹墙里');
  // 归一后相等（含短于 4 字）即冲突。
  assert.equal(entryReservedTextConflict('当票藏在夹墙里', ['当票藏在夹墙里']), true);
  assert.equal(entryReservedTextConflict('当票 藏在夹墙里', ['当票  藏在夹墙里']), true);
  assert.equal(entryReservedTextConflict('门口', ['门口']), true, '相等不设 4 字门槛');
  // 较短一方 ≥4 码点且被包含 → 冲突（任一方更短都算）。
  assert.equal(entryReservedTextConflict('我猜当票藏在夹墙里的暗格', ['当票藏在夹墙里']), true);
  assert.equal(entryReservedTextConflict('当票藏在夹墙里', ['我猜当票藏在夹墙里的暗格']), true);
  assert.equal(entryReservedTextConflict('当票藏在夹墙里', ['当票藏在']), true, '4 码点边界算冲突');
  // 短于 4 码点的包含不算；空文本/空 reserved 永不冲突。
  assert.equal(entryReservedTextConflict('走到门口', ['门口']), false);
  assert.equal(entryReservedTextConflict('当票藏在夹墙里', ['当票藏']), false);
  assert.equal(entryReservedTextConflict('', ['当票藏在夹墙里']), false);
  assert.equal(entryReservedTextConflict('当票藏在夹墙里', []), false);
});

const SECRET = '当票藏在夹墙里·未告知37';
const HARMLESS_ACTION = '顾川_把灯芯挑亮。';

function conflictAccess({ reserved, action = HARMLESS_ACTION, entry, responses } = {}) {
  const reach = allReach(PEOPLE);
  const defaultResponses = {
    [GU]: [{ outcome: 'act', text: action }, { outcome: 'silent', text: '' }],
    [SU]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
    [YE]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
  };
  return makeAccess({
    reach,
    entry: entry ?? entryOf(PEOPLE, reach),
    reserved,
    responses: responses ?? defaultResponses,
  });
}

test('R2-3 保留泄漏：changes.doing/location 命中 reserved 且无合法依据 → conflict、零新增、不回显 secret', async () => {
  const cases = [
    ['doing 与 reserved 原文相等', { reserved: [SECRET], change: r => ({ ref: r, actor: GU, doing: SECRET }) }],
    ['doing 包含 reserved', { reserved: [SECRET], change: r => ({ ref: r, actor: GU, doing: `顾川_压低声音说：${SECRET}` }) }],
    ['doing 是 reserved 的 ≥4 字片段', { reserved: [SECRET], change: r => ({ ref: r, actor: GU, doing: '当票藏在夹墙里' }) }],
    ['doing 归一空白后与 reserved 相等', {
      reserved: ['当票  藏在夹墙里'], change: r => ({ ref: r, actor: GU, doing: '当票 藏在夹墙里' }),
    }],
    ['显式 location 与 reserved 相等', {
      reserved: ['夹墙里的暗格'], change: r => ({ ref: r, actor: GU, location: '夹墙里的暗格' }),
    }],
    ['显式 location 包含 reserved', {
      reserved: ['夹墙里的暗格'], change: r => ({ ref: r, actor: GU, location: '夹墙里的暗格里' }),
    }],
    ['doing 普通但 location 命中', {
      reserved: ['夹墙里的暗格'], change: r => ({ ref: r, actor: GU, location: '夹墙里的暗格里', doing: '顾川_弯腰去找。' }),
    }],
  ];
  for (const [label, spec] of cases) {
    const built = conflictAccess({ reserved: spec.reserved });
    const beat = ok(openBeat(built.access), label);
    const first = ok(await beat.first(), `${label} 首拍`);
    assert.equal(built.calls.run.length, 3, `${label}：首拍 3 次`);
    const ref = refOf(first.rows, GU);
    const result = await beat.next([ref], [], [spec.change(ref)]);
    failed(result, 'conflict', label);
    assert.equal(JSON.stringify(result).includes(SECRET), false, `${label}：result 不得回显 secret`);
    assert.equal(JSON.stringify(result).includes('当票'), false, `${label}：result 不得回显片段`);
    assert.equal(JSON.stringify(result).includes('夹墙'), false, `${label}：result 不得回显片段`);
    // 零新增：没有第二拍预检/调用，派发事实停在首拍。
    assert.equal(built.calls.run.length, 3, `${label}：零第二拍`);
    assert.equal(built.calls.preflight.length, 3, `${label}：未预检第二拍`);
    assert.equal(beat.dispatched(), 3, `${label}：hostStarted 不变`);
    assert.deepEqual(beat.dispatchFacts(), {
      runtimeEntered: 3, hostStartAttempts: 3, hostStarted: 3, hostStartUnknown: 0,
      hostSend: 'unknown', billed: 'unknown',
    }, `${label}：派发事实零新增`);
    for (const call of built.calls.run) {
      assert.equal(call.prompt.includes(SECRET), false, `${label}：既有请求不得含 secret`);
    }
    // 已拒绝 → 不能借合法参数重抽。
    failed(await beat.next([ref], [], [{ ref, actor: GU, doing: '顾川_轻轻咳嗽。' }]), 'blocked', `${label}：不能重抽`);
    assert.equal(built.calls.run.length, 3);
  }
});

test('R2-3 合法依据：只认该 actor 已选外显 text/actionText 与本次投给他的已核 fragment；跨人未转送不算', async () => {
  // (a) 已选 act 外显 text 本身含冲突文本 → 同文 doing 的重复不算新增泄露。
  {
    const action = '顾川_把当票藏在夹墙里。';
    const built = conflictAccess({ reserved: ['当票藏在夹墙里'], action });
    const beat = ok(openBeat(built.access), 'openBeat');
    const first = ok(await beat.first(), '首拍');
    const ref = refOf(first.rows, GU);
    ok(await beat.next([ref], [], [{ ref, actor: GU, doing: action }]), '已选外显同文 doing 放行');
    assert.equal(built.calls.run.length, 6);
    assert.equal(byActor(built.calls.run.slice(3)).get(GU).packet.situation.doing, action);
  }

  // (b) 显式 location 的冲突文本被已选外显涵盖 → 放行（location 会作为 noticed 的 to）。
  {
    const action = '顾川_推门走到外廊。';
    const built = conflictAccess({ reserved: ['外廊'], action });
    const beat = ok(openBeat(built.access), 'openBeat');
    const first = ok(await beat.first(), '首拍');
    const ref = refOf(first.rows, GU);
    ok(await beat.next([ref], [], [{ ref, actor: GU, location: OUT }]), '已选外显涵盖 location 放行');
    assert.equal(built.calls.run.length, 6);
    const gu = byActor(built.calls.run.slice(3)).get(GU).packet;
    assert.equal(gu.situation.location, OUT);
    assert.deepEqual(gu.situation.noticedChanges, [{ actor: GU, from: PLACE, to: OUT }]);
  }

  // (c) 带 actionText 的 speak：冲突文本在该候选 actionText 里 → doing 放行。
  {
    const actionText = '顾川_把当票藏在夹墙里。';
    const responses = {
      [GU]: [{ outcome: 'speak', text: '顾川_我出去一趟。', actionText }, { outcome: 'silent', text: '' }],
      [SU]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
      [YE]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
    };
    const built = conflictAccess({ reserved: ['当票藏在夹墙里'], responses });
    const beat = ok(openBeat(built.access), 'openBeat');
    const first = ok(await beat.first(), '首拍');
    const ref = refOf(first.rows, GU);
    ok(await beat.next([ref], [], [{ ref, actor: GU, doing: actionText }]), 'actionText 依据放行');
    assert.equal(built.calls.run.length, 6);
  }

  // (d) 本次 deliveries 投给该 actor 的已核 fragment 里已出现 → 可作依据。
  {
    const guAction = '顾川_把灯芯挑亮。';
    const secretSpeech = '当票藏在夹墙里。';
    const reach = allReach(PEOPLE);
    const responses = {
      [GU]: [{ outcome: 'act', text: guAction }, { outcome: 'silent', text: '' }],
      [SU]: [{ outcome: 'speak', text: secretSpeech }, { outcome: 'silent', text: '' }],
      [YE]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
    };
    const built = makeAccess({ reach, entry: entryOf(PEOPLE, reach), reserved: ['当票藏在夹墙里'], responses });
    const beat = ok(openBeat(built.access), 'openBeat');
    const first = ok(await beat.first(), '首拍');
    const guRef = refOf(first.rows, GU);
    const suRef = refOf(first.rows, SU);
    ok(await beat.next([guRef, suRef], [
      { ref: suRef, to: GU, channel: 'heard', fragment: secretSpeech },
    ], [{ ref: guRef, actor: GU, doing: secretSpeech }]), '投给该 actor 的已核 fragment 作依据');
    assert.equal(built.calls.run.length, 6);
    const gu = byActor(built.calls.run.slice(3)).get(GU).packet;
    assert.equal(gu.situation.doing, secretSpeech);
    assert.deepEqual(gu.perceived, [{ channel: 'heard', fragment: secretSpeech }]);
  }

  // (e) 同一句只在别人的已选外显里、没转送给该 actor → 不能当依据，仍 conflict、零第二拍。
  {
    const guAction = '顾川_把灯芯挑亮。';
    const secretSpeech = '当票藏在夹墙里。';
    const reach = allReach(PEOPLE);
    const responses = {
      [GU]: [{ outcome: 'act', text: guAction }, { outcome: 'silent', text: '' }],
      [SU]: [{ outcome: 'speak', text: secretSpeech }, { outcome: 'silent', text: '' }],
      [YE]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
    };
    const built = makeAccess({ reach, entry: entryOf(PEOPLE, reach), reserved: ['当票藏在夹墙里'], responses });
    const beat = ok(openBeat(built.access), 'openBeat');
    const first = ok(await beat.first(), '首拍');
    const guRef = refOf(first.rows, GU);
    const suRef = refOf(first.rows, SU);
    const crossed = await beat.next([guRef, suRef], [
      { ref: suRef, to: YE, channel: 'heard', fragment: secretSpeech, recognized: true },
    ], [{ ref: guRef, actor: GU, doing: secretSpeech }]);
    failed(crossed, 'conflict', '跨人未转送内容不作依据');
    assert.equal(built.calls.run.length, 3, '跨人未转送依据不足：不得派第二拍');
    assert.equal(JSON.stringify(crossed).includes(SECRET), false, '失败结果不回显 secret');
  }
});

test('R2-3 非冲突照常：普通 doing/null/短于4字包含放行；unknown 疑问与传闻不删', async () => {
  const reach = allReach(PEOPLE);
  const entry = entryOf(PEOPLE, reach, {
    [GU]: '顾川_在擦柜台。',
  }, {
    [GU]: {
      unknowns: ['顾川_不知道门外谁经过。'],
      sayings: [saying('听人说账册缺了一页。')],
      history: [fact('顾川_在柜上做了十年账。')],
    },
  });

  // (1) 普通 doing + location，不碰 reserved：第二拍照常；本人 entryLife 的疑问/传闻原样保留。
  {
    const built = conflictAccess({ reserved: [SECRET], entry });
    const beat = ok(openBeat(built.access), 'openBeat');
    const first = ok(await beat.first(), '首拍');
    const ref = refOf(first.rows, GU);
    ok(await beat.next([ref], [], [{ ref, actor: GU, location: OUT, doing: '顾川_把门带上。' }]), '普通 doing 放行');
    assert.equal(built.calls.run.length, 6);
    const gu = byActor(built.calls.run.slice(3)).get(GU).packet;
    assert.equal(gu.situation.doing, '顾川_把门带上。');
    assert.equal(gu.situation.location, OUT);
    assert.deepEqual(gu.entryLife.unknowns, ['顾川_不知道门外谁经过。'], '本人疑问不删');
    assert.deepEqual(gu.entryLife.sayings, [{
      text: '听人说账册缺了一页。', basis: 'rumor', heard: 'whole', origin: 'in-world',
      sourceKnown: false, meaningKnown: false, belief: 'unknown',
    }], '家里话/听闻不删');
    assert.equal(gu.entryLife.history.length, 1);
    assert.equal(JSON.stringify(gu).includes(SECRET), false);
  }

  // (2) doing=null：不检查（也不因 null 误报）；location 普通则照常放行。
  {
    const built = conflictAccess({ reserved: [SECRET] });
    const beat = ok(openBeat(built.access), 'openBeat');
    const first = ok(await beat.first(), '首拍');
    const ref = refOf(first.rows, GU);
    ok(await beat.next([ref], [], [{ ref, actor: GU, doing: null, location: OUT }]), 'doing=null 不检查');
    assert.equal(built.calls.run.length, 6);
    assert.equal(Object.hasOwn(byActor(built.calls.run.slice(3)).get(GU).packet.situation, 'doing'), false);
  }

  // (3) 短于 4 码点的包含不算冲突（与 R1 同口径）：reserved='门口' 不拦 '顾川_走到门口'。
  {
    const built = conflictAccess({ reserved: ['门口'] });
    const beat = ok(openBeat(built.access), 'openBeat');
    const first = ok(await beat.first(), '首拍');
    const ref = refOf(first.rows, GU);
    ok(await beat.next([ref], [], [{ ref, actor: GU, doing: '顾川_走到门口。' }]), '短包含误杀不应发生');
    assert.equal(built.calls.run.length, 6);
    assert.equal(byActor(built.calls.run.slice(3)).get(GU).packet.situation.doing, '顾川_走到门口。');
  }
});

/* ================================================================== */
/* 4. R2-2 openBeat 派发事实 / dispatchFacts 会话接口                    */
/* ================================================================== */

test('R2-2 dispatchFacts：dispatched()=hostStarted（不是本地进入）；dispatchFacts 不可枚举、每次独立冻结快照', async () => {
  const reach = allReach(PEOPLE);
  const entry = entryOf(PEOPLE, reach);
  const action = '顾川_抬手示意。';
  const responses = {
    [GU]: [{ outcome: 'act', text: action }, { outcome: 'silent', text: '' }],
    [SU]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
    [YE]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
  };
  const built = makeAccess({ reach, entry, responses });
  const beat = ok(openBeat(built.access), 'openBeat');

  // 旧四方法可枚举键不变；会话仍冻结；新增方法不可枚举。
  assert.deepEqual(Object.keys(beat).sort(), ['carryFor', 'close', 'first', 'next'], '旧四键不变');
  assert.equal(Object.isFrozen(beat), true);
  for (const name of ['dispatched', 'dispatchFacts']) {
    const desc = Object.getOwnPropertyDescriptor(beat, name);
    assert.ok(desc !== undefined, `${name} 应存在`);
    assert.equal(desc.enumerable, false, `${name} 不可枚举`);
    assert.equal(typeof desc.value, 'function', `${name} 是函数`);
  }

  assert.equal(beat.dispatched(), 0);
  const zero = beat.dispatchFacts();
  assert.deepEqual(zero, {
    runtimeEntered: 0, hostStartAttempts: 0, hostStarted: 0, hostStartUnknown: 0,
    hostSend: 'not-sent', billed: 'unknown',
  });
  assert.equal(Object.isFrozen(zero), true);

  const first = ok(await beat.first(), '首拍');
  assert.equal(built.calls.run.length, 3);
  const f1 = beat.dispatchFacts();
  assert.deepEqual(f1, {
    runtimeEntered: 3, hostStartAttempts: 3, hostStarted: 3, hostStartUnknown: 0,
    hostSend: 'unknown', billed: 'unknown',
  });
  assert.equal(beat.dispatched(), f1.hostStarted, 'dispatched() 与 hostStarted 同源');
  assert.equal(Object.isFrozen(f1), true);

  const ref = refOf(first.rows, GU);
  ok(await beat.next([ref], []), '第二拍');
  const f2 = beat.dispatchFacts();
  assert.deepEqual(f2, {
    runtimeEntered: 6, hostStartAttempts: 6, hostStarted: 6, hostStartUnknown: 0,
    hostSend: 'unknown', billed: 'unknown',
  });
  assert.equal(beat.dispatched(), 6, '两拍累计 hostStarted = 6');
  assert.notEqual(f1, f2, '每次返回新对象');
  assert.deepEqual(f1, {
    runtimeEntered: 3, hostStartAttempts: 3, hostStarted: 3, hostStartUnknown: 0,
    hostSend: 'unknown', billed: 'unknown',
  }, '旧快照是冻结的旧值，不随后续派发改变');

  beat.close();
  assert.equal(beat.dispatched(), 6, 'close 不清零');
  assert.deepEqual(beat.dispatchFacts(), f2, 'close 后事实保留');
  assert.deepEqual(Object.keys(beat).sort(), ['carryFor', 'close', 'first', 'next']);
});

test('R2-2 dispatchFacts：not-started 不计启动；旧替身无事件记 unknown；混合计数跨两拍累计、hostSend 正确派生', async () => {
  const reach = allReach(PEOPLE);
  const entry = entryOf(PEOPLE, reach);
  const action = '顾川_抬手示意。';
  const responses = {
    [GU]: [{ outcome: 'act', text: action }, { outcome: 'silent', text: '' }],
    [SU]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
    [YE]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
  };

  // 混合：顾川 started；苏棠 not-started；叶迟是“旧替身”完全不发事件 → 记 unknown。
  {
    const built = makeAccess({
      reach, entry, responses,
      modes: { [GU]: 'started', [SU]: 'not-started', [YE]: 'legacy' },
    });
    const beat = ok(openBeat(built.access), 'openBeat');
    const first = ok(await beat.first(), '首拍');
    assert.equal(built.calls.run.length, 3, '三位都进了本地运行端');
    assert.deepEqual(beat.dispatchFacts(), {
      runtimeEntered: 3, hostStartAttempts: 1, hostStarted: 1, hostStartUnknown: 1,
      hostSend: 'unknown', billed: 'unknown',
    });
    assert.equal(beat.dispatched(), 1, 'dispatched 只数已确认启动的宿主演员');
    assert.equal(first.rows.find(row => row.actor === SU).state, 'failed');
    const ref = refOf(first.rows, GU);
    ok(await beat.next([ref], []), '第二拍');
    assert.deepEqual(beat.dispatchFacts(), {
      runtimeEntered: 6, hostStartAttempts: 2, hostStarted: 2, hostStartUnknown: 2,
      hostSend: 'unknown', billed: 'unknown',
    }, '两拍累计');
    assert.equal(beat.dispatched(), 2);
  }

  // 全部 not-started（配置解析失败一类）：进入本地 3 次但宿主启动 0；已知未启动 → hostSend=not-sent。
  {
    const built = makeAccess({ reach, entry, responses, defaultMode: 'not-started' });
    const beat = ok(openBeat(built.access), 'openBeat');
    const first = ok(await beat.first(), '首拍');
    assert.equal(first.rows.every(row => row.state === 'failed'), true);
    assert.deepEqual(beat.dispatchFacts(), {
      runtimeEntered: 3, hostStartAttempts: 0, hostStarted: 0, hostStartUnknown: 0,
      hostSend: 'not-sent', billed: 'unknown',
    });
    assert.equal(beat.dispatched(), 0, '不得拿本地进入当已启动');
  }

  // 旧替身完全不发事件：本地进入 3 次，但无法证明宿主启动 → 全部 unknown；dispatched=0 而非 3。
  {
    const built = makeAccess({ reach, entry, responses, defaultMode: 'legacy' });
    const beat = ok(openBeat(built.access), 'openBeat');
    const first = ok(await beat.first(), '首拍');
    assert.equal(built.calls.run.length, 3);
    assert.deepEqual(beat.dispatchFacts(), {
      runtimeEntered: 3, hostStartAttempts: 0, hostStarted: 0, hostStartUnknown: 3,
      hostSend: 'unknown', billed: 'unknown',
    });
    assert.equal(beat.dispatched(), 0, '旧替身无事件不得虚报已启动');
    const ref = refOf(first.rows, GU);
    ok(await beat.next([ref], []), '第二拍');
    assert.deepEqual(beat.dispatchFacts(), {
      runtimeEntered: 6, hostStartAttempts: 0, hostStarted: 0, hostStartUnknown: 6,
      hostSend: 'unknown', billed: 'unknown',
    }, '两拍累计仍全 unknown');
    assert.equal(beat.dispatched(), 0);
  }
});
