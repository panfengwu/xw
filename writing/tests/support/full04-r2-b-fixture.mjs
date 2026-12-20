/**
 * 全线 04 R2 B 线｜失败重提/重放独立反例夹具（独立合成场，不照抄 C 的 cast/台词）。
 *
 * 只用生产 dist 的普通写作 apply（entryScene:true）与只读黑盒宿主替身 makeStage；
 * 三位人物「秦舟 / 闻溪 / 白榆」与资料 `资料/R2B合成.md` 均为离线自造短句，不是作品。
 * 不 sleep 猜时序：一人启动用 agentPresets.resolve 的可控 Promise gate（第 5/6 次调用）；
 * 三人启动用 actorReply gate 等第 3 个第二拍回包。
 */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { makeStage } from './entry-scene-r2-harness.mjs';

export const ENTRY = 'writing_entry_scene';
export const PEOPLE = Object.freeze(['秦舟', '闻溪', '白榆']);
export const LINES = Object.freeze({
  秦舟: '先把门闩好。',
  闻溪: '灯还亮着呢。',
  白榆: '我去看看炉子。',
});
export const PRIVATE_NOTE = '合成私念-秦舟没打算说出口';
export const MD_PATH = '资料/R2B合成.md';
export const MD_TEXT = '# R2B 合成资料\n\n这是离线合成短句，不是作品。\n';
/** 第一拍 3 人、第二拍 1 人或 3 人启动后：进入本地运行端均为 6；累计宿主启动为 4 或 6。 */
export const FIRST_HOST_STARTED = 3;

export function brief() {
  return {
    owner: '合成作者',
    cutoff: '入场前·R2B',
    at: '同一入场时点·R2B',
    place: '合成门房',
    protagonist: PEOPLE[0],
    locked: ['合成约束：仅测试短句'],
    reserved: ['合成保留：不在本场揭开'],
    people: PEOPLE.map(name => ({
      name,
      life: [{ kind: 'history', basis: 'proposal', text: `${name}的合成入场前经历。` }],
    })),
  };
}

/** 三人首拍 speak 后的合法第二拍参数：全选三人；四人次 heard。 */
export function respondArgs(first) {
  const refs = Object.fromEntries(PEOPLE.map(name => {
    const row = first.rows.find(item => item.actor === name);
    assert.ok(row, `首拍 rows 应有 ${name}`);
    assert.equal(row.state, 'candidate', `${name} 首拍应为 candidate`);
    assert.equal(typeof row.ref, 'string');
    return [name, row.ref];
  }));
  return {
    selected: PEOPLE.map(name => refs[name]),
    deliveries: [
      { ref: refs[PEOPLE[0]], to: PEOPLE[1], channel: 'heard', fragment: LINES[PEOPLE[0]], recognized: true },
      { ref: refs[PEOPLE[0]], to: PEOPLE[2], channel: 'heard', fragment: LINES[PEOPLE[0]], recognized: true },
      { ref: refs[PEOPLE[1]], to: PEOPLE[0], channel: 'heard', fragment: LINES[PEOPLE[1]], recognized: true },
      { ref: refs[PEOPLE[2]], to: PEOPLE[0], channel: 'heard', fragment: LINES[PEOPLE[2]], recognized: true },
    ],
  };
}

/**
 * 真实公开入口：带 Markdown 来源 propose → 作者确认 brief → rehearse（三人首拍全 speak）→ 得到第一拍。
 * 首拍每人只第一次回包，并带一个不得外泄的 privateNote。
 */
export async function openFirstBeat(t) {
  const stage = await makeStage(t);
  await mkdir(join(stage.root, '资料'), { recursive: true });
  await writeFile(join(stage.root, MD_PATH), MD_TEXT, 'utf8');
  const seen = new Map();
  stage.actorReply = async packet => {
    const n = (seen.get(packet.actor) ?? 0) + 1;
    seen.set(packet.actor, n);
    if (n === 1) {
      return {
        outcome: 'speak',
        text: LINES[packet.actor],
        ...(packet.actor === PEOPLE[0] ? { privateNote: PRIVATE_NOTE } : {}),
      };
    }
    return { outcome: 'silent', text: '' };
  };
  stage.queueReadConfirm();
  stage.queueConfirm('entry-scene-brief');
  const proposed = await stage.entry('propose', { ...brief(), sourcePath: MD_PATH });
  assert.equal(proposed.ok, true, `propose 应成功：${JSON.stringify(proposed).slice(0, 600)}`);
  stage.queueConfirm('entry-scene-actors');
  const first = await stage.entry('rehearse');
  assert.equal(first.ok, true, `首拍 rehearse 应成功：${JSON.stringify(first).slice(0, 900)}`);
  assert.equal(first.dispatched, FIRST_HOST_STARTED, '首拍三人真实启动');
  return { stage, first, args: respondArgs(first) };
}

export async function changeMaterial(stage, extra = '\n- 第二拍期间改动的资料。\n') {
  await writeFile(join(stage.root, MD_PATH), `${MD_TEXT}${extra}`, 'utf8');
}

/**
 * 一人启动闸：包住 agentPresets.resolve。实测第二拍前 4 次 resolve 放行后第一人可启动；
 * 第 5/6 次 resolve 等 gate，待资料改动后放行 → 后面两人的 canStart 复核失败，不再 host 启动。
 */
export function gateAfterFirstHostStart(stage) {
  const presets = stage.host.services.get('agentPresets');
  assert.ok(presets !== undefined && typeof presets.resolve === 'function');
  const original = presets.resolve.bind(presets);
  const release = Promise.withResolvers();
  let n = 0;
  presets.resolve = async id => {
    n += 1;
    if (n >= 5) await release.promise;
    return original(id);
  };
  return release;
}

/** 三人启动闸：三个第二拍 actorReply 都到达后 entered 放行；release 前都挂在回包。 */
export function gateSecondBeatReplies(stage) {
  let count = 0;
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  stage.actorReply = async () => {
    count += 1;
    if (count === 3) entered.resolve();
    await release.promise;
    return { outcome: 'silent', text: '' };
  };
  return { entered, release };
}

/** 只读计数快照。 */
export function snap(stage) {
  return {
    starts: stage.starts.length,
    prompts: stage.prompts.length,
    replies: stage.replies.length,
    resolveCalls: stage.resolveCalls.length,
    asks: stage.host.asks.length,
    bookRows: stage.bookRows(),
  };
}

const LEAK_TOKENS = [...Object.values(LINES), PRIVATE_NOTE, MD_PATH, 'R2B合成', '.md', '资料/', 'C:\\', '/tmp/'];

export function assertNoLeak(text, label = '文案') {
  for (const token of LEAK_TOKENS) {
    assert.equal(text.includes(token), false, `${label} 不应泄漏 ${JSON.stringify(token)}：${text}`);
  }
}

/** 失败回执：安全三键（可另带累计 dispatched）、无 rows/retainable、无 Symbol、普通数据。 */
export function assertEntryFailureEnvelope(result, label = '失败回执') {
  assert.equal(result?.ok, false, `${label} 应为 ok:false：${JSON.stringify(result)}`);
  const ownKeys = Reflect.ownKeys(result);
  assert.equal(ownKeys.every(key => typeof key === 'string'), true, `${label} 不得含 Symbol 键`);
  assert.deepEqual(
    [...ownKeys].sort().filter(key => key !== 'dispatched'),
    ['code', 'message', 'ok'],
    `${label} 只能是安全三键（可另带累计 dispatched）`,
  );
  assert.deepEqual(
    Object.keys(result).sort().filter(key => key !== 'dispatched'),
    ['code', 'message', 'ok'],
    `${label} 三键应可枚举`,
  );
  assert.equal(Object.getOwnPropertySymbols(result).length, 0, `${label} 不得有 Symbol`);
  assert.equal(Object.getPrototypeOf(result), Object.prototype, `${label} 应为普通对象`);
  assert.equal(typeof result.toJSON, 'undefined', `${label} 不得有 toJSON`);
  assert.equal(typeof result.code, 'string');
  assert.match(result.code, /^entry_scene_(stale|conflict|declined|invalid|unavailable)$/u, `${label} 应使用 entry_scene_* 安全码`);
  assert.equal(typeof result.message, 'string');
  assert.ok(result.message.length > 0, `${label} message 不得为空`);
  assert.equal(Object.hasOwn(result, 'rows'), false, `${label} 作废不得带候选行`);
  assert.equal(Object.hasOwn(result, 'retainable'), false, `${label} 作废不得带 retainable`);
  if (Object.hasOwn(result, 'dispatched')) {
    assert.ok(Number.isSafeInteger(result.dispatched) && result.dispatched > 0,
      `${label} dispatched 只允许为正整数累计宿主启动`);
  }
  return result;
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const key of Reflect.ownKeys(value)) deepFreeze(value[key]);
  return value;
}

/** 严格无损：自有键全字符串可枚举数据、无 Symbol/访问器/toJSON/异常原型/循环，JSON 往返 deepStrictEqual。 */
export function assertLosslessJson(value, label = '回执') {
  const seen = new Set();
  const visit = (node, path) => {
    if (node === null) return;
    const kind = typeof node;
    if (kind === 'string' || kind === 'boolean') return;
    if (kind === 'number') {
      assert.equal(Number.isFinite(node), true, `${label} ${path}: 有限数`);
      return;
    }
    assert.equal(kind, 'object', `${label} ${path}: 只能是 JSON 值`);
    assert.equal(seen.has(node), false, `${label} ${path}: 不得循环或共享引用`);
    seen.add(node);
    assert.equal(Array.isArray(node), false, `${label} ${path}: 失败回包不应有数组`);
    assert.equal(Object.getPrototypeOf(node), Object.prototype, `${label} ${path}: 应为 Object.prototype`);
    assert.equal(typeof node.toJSON, 'undefined', `${label} ${path}: 不得有 toJSON`);
    for (const key of Reflect.ownKeys(node)) {
      assert.equal(typeof key, 'string', `${label} ${path}: 不得含 Symbol 键`);
      const desc = Object.getOwnPropertyDescriptor(node, key);
      assert.ok(desc, `${label} ${path}.${key}: 应有描述符`);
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

/** 失败回包无损 + 分离深冻结 JSON 副本 render 与原件逐字一致（真实 output.render）。 */
export function assertFailureRender(stage, args, result, label = '失败回包') {
  assertLosslessJson(result, label);
  const original = stage.renderEntry(args, result);
  assert.equal(original, `[${result.code}] ${result.message}`, `${label}: 渲染应为 [code] message（raw 与 render 同文）`);
  const detached = deepFreeze(JSON.parse(JSON.stringify(result)));
  const detachedRender = stage.renderEntry(args, detached);
  assert.equal(detachedRender, original, `${label}: JSON 深冻结副本 render 应与原件一致`);
  assertNoLeak(original, `${label} 渲染`);
  return original;
}

/** 首个失败回执：保留当次真实增量（1 或 3）、首拍 3、累计 4/6，且不与“本次未新增”混写。 */
export function assertFirstIncrement(message, increment, label = '首失败回执') {
  assert.equal(increment === 1 || increment === 3, true);
  assert.ok(message.includes('本场第一拍累计：进入本地运行端 3 次；宿主演员启动 3 次'),
    `${label} 应写第一拍 3：${message}`);
  assert.ok(message.includes(`本次第二拍新增：进入本地运行端 3 次；宿主演员启动 ${increment} 次`),
    `${label} 应写本次第二拍真实增量 ${increment}：${message}`);
  assert.ok(message.includes(`本场累计：进入本地运行端 6 次；宿主演员启动 ${3 + increment} 次`),
    `${label} 应写累计宿主启动 ${3 + increment}：${message}`);
  // R2 C1 生产措辞：按真实快照承认“已进入本地运行端 + 已确认启动”，不写测试替身字样。
  assert.ok(message.includes('第二拍已进入本地运行端 3 次'), `${label} 应承认已进入运行端：${message}`);
  assert.ok(message.includes(`记录到的宿主启动尝试 ${increment} 次`), `${label} 应写宿主启动尝试 ${increment}：${message}`);
  assert.ok(message.includes(`已确认启动 ${increment} 次`), `${label} 应写已确认启动 ${increment}：${message}`);
  assert.ok(message.includes('已有确认启动为证'), `${label} 应承认确认启动为证：${message}`);
  assert.equal(message.includes('本地替身'), false, `${label} 生产文案不得写“本地替身”：${message}`);
  assert.equal(message.includes('本次未新增'), false, `${label} 首失败不是重提，不得说本次未新增`);
  assert.equal(message.includes('本次第二拍新增 0 次'), false, `${label} 首失败增量非 0`);
  // 不按人数乘拍数：1 人启动时累计宿主启动=4，绝不是 3×2=6；3 人启动=6，不是 9。
  assert.equal(message.includes('宿主演员启动 6 次'), increment === 3, `${label} 不得按人数乘拍数算累计`);
  assert.equal(message.includes('宿主演员启动 9 次'), false);
}

/**
 * 重提后的历史分列：第一拍 3 / 此前第二拍 second（0/1/3）/ 累计 3+second / 此次新增 0。
 * 第二拍已进入本地运行端的人次默认等于 second（1 或 3 时为 3；派发前拒绝 0 时也是 0），
 * 可用 runtimeSecond 覆盖（一人启动时 runtimeEntered 仍为 3）。
 */
export function assertHistorySplit(message, { second, runtimeSecond = second === 0 ? 0 : 3, label = '重提历史分列' } = {}) {
  assert.equal([0, 1, 3].includes(second), true, `${label}: second 只应 0/1/3`);
  const totalHost = 3 + second;
  const totalRuntime = 3 + runtimeSecond;
  assert.ok(message.includes(`本场累计：进入本地运行端 ${totalRuntime} 次；宿主演员启动 ${totalHost} 次`),
    `${label} 应写累计 ${totalHost}：${message}`);
  assert.ok(message.includes('第一拍：进入本地运行端 3 次；宿主演员启动 3 次'),
    `${label} 应分列第一拍 3：${message}`);
  assert.ok(message.includes(`此前第二拍：进入本地运行端 ${runtimeSecond} 次；宿主演员启动 ${second} 次`),
    `${label} 应分列此前第二拍 ${second}：${message}`);
  assert.ok(message.includes('本次新增 0 次'), `${label} 应写此次新增 0：${message}`);
  assertNoPositiveThisRound(message, label);
  if (second === 1) assert.equal(message.includes('宿主演员启动 6 次'), false, `${label} 累计不得按 3×2=6 算`);
  assert.equal(message.includes('宿主演员启动 9 次'), false, `${label} 不得按 3×2=9 算`);
}

/** 本轮不得把上一轮增量写成“本次第二拍新增 1/3”，也不能一边本次未新增一边本次有增量。 */
export function assertNoPositiveThisRound(message, label = '此次新增') {
  assert.equal(message.includes('本次第二拍新增：'), false, `${label} 不得把上一轮的“本次第二拍新增”原样复述：${message}`);
  assert.equal(/本次(?:第二拍)?新增[：:][^；]*宿主演员启动 [1-9]/u.test(message), false,
    `${label} 不得出现正向的本次新增启动：${message}`);
  if (message.includes('本次未新增派发')) {
    assert.ok(message.includes('本次新增 0 次') || message.includes('本次新增 0'),
      `${label} 既然说本次未新增，就不得同时出现正向本次增量：${message}`);
  }
}

/**
 * 派发前拒绝（第二拍 delta 全 0、state 未丢）重提时的旧零增量口径：
 * 仅第一拍 3，本次第二拍新增 0，此前第二拍 0；不得拆成“第一拍 3 / 此前第二拍 3”这类假历史。
 */
export function assertZeroDeltaHistory(message, label = '零增量历史') {
  assert.ok(message.includes('本场第一拍累计：进入本地运行端 3 次；宿主演员启动 3 次'),
    `${label} 应写第一拍 3：${message}`);
  assert.ok(message.includes('本次第二拍新增 0 次'), `${label} 应写本次第二拍新增 0：${message}`);
  assert.ok(message.includes('本场累计：进入本地运行端 3 次；宿主演员启动 3 次'),
    `${label} 应写本场累计 3（不是 4/6）：${message}`);
  assert.ok(message.includes('此前第二拍：进入本地运行端 0 次；宿主演员启动 0 次'),
    `${label} 应写此前第二拍 0：${message}`);
  assert.equal(/本次(?:第二拍)?新增[：:]/u.test(message), false, `${label} 不得出现正向本次新增：${message}`);
  assert.equal(/宿主演员启动 [46] 次/u.test(message), false, `${label} 不得假报 4/6：${message}`);
  assertNoPositiveThisRound(message, label);
}

/** 证据丢失时只能标未知，不得反推 3/4/6 等历史数。 */
export function assertUnknownHistory(message, label = '未知历史') {
  assert.ok(message.includes('本场累计：未知'), `${label} 应标本场累计未知：${message}`);
  assert.ok(message.includes('第一拍：未知') || message.includes('第一拍：未知'), `${label} 应标第一拍未知：${message}`);
  assert.ok(message.includes('此前第二拍：未知'), `${label} 应标此前第二拍未知：${message}`);
  assert.equal(/宿主演员启动 [1-9]/u.test(message), false, `${label} 不得假报已启动数：${message}`);
  assertNoPositiveThisRound(message, label);
}
