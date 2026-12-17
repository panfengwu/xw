/**
 * B｜决定归属：候选 → 选用 → 收件（测试辅助）。
 *
 * 只导出 probeBeat；真实调用已编译 dist 的 ActorStage.open/dispatch/select/next。
 * 每次调用新开一个合成普通注册场，使用既有确定性演员替身，不调用真实模型或演员。
 * 不读写磁盘、不使用全局缓存、不依赖 C/D/E 的实现，也不改动传入对象。
 *
 * 返回的 received 只按 P02 实际后续请求材料包中的当前感知 perceived 判断：
 * 不扫描整个 prompt 找词，也不按 relay 输入拼出结果；无后续请求时一律为 false。
 * 若未来产品拒绝某一步（例如 select 或 next），这里按实际观察返回布尔量/调用数，
 * 不伪造产品返回码；真实拒绝码由测试里的直接入口观察保留。
 */

import { ActorStage } from '../../dist/index.js';
import { createFakeActorRuntime, createFakeMaterials, packetOf } from './fake-actor-runtime.mjs';

const P01 = 'P01';
const P02 = 'P02';
const RELAYS = Object.freeze(['none', 'selected', 'heard', 'half_heard']);
const P01_NOTE = 'P91私下并不想改';
const P02_FIRST_NOTE = 'P92还没想好接不接';
const P02_SECOND_TEXT = 'Q72记下了';
const P02_SECOND_NOTE = 'P93另有盘算';
const BASIS_HEARD = 'Q91同处一室当场听见';
const BASIS_HALF = 'Q92隔着门只听见一小段';

/** 普通已登记续写场的合成身份；不含试读绑定字段。 */
function ordinaryIdentity() {
  return {
    sessionId: 'session-b',
    workspaceKey: 'book-b',
    registered: true,
    opening: false,
    projectId: 'project-b',
    branchId: 'main',
    continuationId: 'cont-b',
    predecessor: { chapterId: 'ch-b1', revisionId: `sha256:${'b'.repeat(64)}`, order: 1 },
  };
}

/** 两人均在首拍被唤醒（feedback=now）。 */
function ordinaryScene() {
  return {
    location: 'ROOM-B',
    participants: [
      { holder: P01, feedback: 'now' },
      { holder: P02, feedback: 'now' },
    ],
  };
}

/** 空知识材料，避免任何无关文本进入材料包；每次新建，避免跨调用共享。 */
function emptyMaterials() {
  return createFakeMaterials({
    [P01]: { knowledge: [] },
    [P02]: { knowledge: [] },
  });
}

function rejected(stageName, result) {
  const code = typeof result?.code === 'string' ? result.code : 'unknown';
  const error = new Error(`probeBeat: ${stageName} 被产品拒绝（${code}）`);
  if (typeof result?.code === 'string') error.code = result.code;
  return error;
}

/**
 * 核对一拍的候选、选用与收件归属。
 *
 * @param {object} input 仅收一个对象。
 * @param {string} input.line 合成短句；P01 在本拍交出这句发言候选。
 * @param {'none'|'selected'|'heard'|'half_heard'} input.relay
 *   none：只派发首拍；selected：再真实选用 P01 候选；heard：选用后按真实候选 ID 用 next 转送全句；
 *   half_heard：选用后按真实候选 ID 用 next 只投 fragment。
 * @param {string} [input.fragment] half_heard 时投出的连续短片段；其它 relay 不使用。
 * @returns {Promise<{firstStatus: string, selected: boolean, received: boolean, receivedFragment: string|null, calls: number}>}
 */
export async function probeBeat(input) {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new TypeError('probeBeat 只收一个对象');
  }
  const { line, relay } = input;
  const fragment = input.fragment;
  if (typeof line !== 'string' || line.length === 0) {
    throw new TypeError('probeBeat: line 必须是非空字符串');
  }
  if (!RELAYS.includes(relay)) {
    throw new TypeError('probeBeat: relay 只能是 none/selected/heard/half_heard');
  }
  if (relay === 'half_heard' && (typeof fragment !== 'string' || fragment.length === 0)) {
    throw new TypeError('probeBeat: half_heard 必须给出非空 fragment');
  }

  // 本地拷贝出本次夹具；不写回 input，也不跨调用复用任何运行时/场景/材料对象。
  const runtime = createFakeActorRuntime({
    responses: {
      [P01]: { outcome: 'speak', text: line, privateNote: P01_NOTE },
      [P02]: [
        { outcome: 'silent', text: '', privateNote: P02_FIRST_NOTE },
        { outcome: 'speak', text: P02_SECOND_TEXT, privateNote: P02_SECOND_NOTE },
      ],
    },
  });
  let sceneCount = 0;
  const stage = new ActorStage({
    runtime,
    materials: emptyMaterials(),
    now: () => '2026-01-01T00:00:00.000Z',
    nextSceneId: () => `stage-b-${String(++sceneCount)}`,
    timeoutMs: 500,
  });
  const identity = ordinaryIdentity();
  const opened = stage.open(identity, ordinaryScene());
  if (opened.ok !== true) throw rejected('open', opened);
  const sceneId = opened.scene.sceneId;

  const dispatched = await stage.dispatch(identity.sessionId, sceneId);
  if (dispatched.ok !== true) throw rejected('dispatch', dispatched);
  const p02Row = dispatched.rows.find(row => row.actor === P02);
  if (p02Row === undefined) throw new Error('probeBeat: 首拍结果缺少 P02 行');
  const firstStatus = p02Row.status;

  // selected 只来自真实 select 成功回包的候选 ID，不来自候选文本或 relay 输入。
  const p01Row = dispatched.rows.find(row => row.actor === P01);
  const candidateId = p01Row?.status === 'candidate' ? p01Row.candidate?.candidateId : undefined;
  let selected = false;
  if (relay !== 'none' && typeof candidateId === 'string') {
    const selection = await stage.select(identity.sessionId, sceneId, [candidateId]);
    selected = selection.ok === true
      && Array.isArray(selection.selected)
      && selection.selected.some(item => item?.candidateId === candidateId);
  }

  // received 只按 next 实际发出的后续请求里 P02 的当前感知判断；无 next 或 next 未发请求即为 false。
  let received = false;
  let receivedFragment = null;
  if (relay === 'heard' || relay === 'half_heard') {
    const expectedChannel = relay;
    const expectedFragment = relay === 'heard' ? line : fragment;
    if (selected && typeof candidateId === 'string') {
      const callsBeforeNext = runtime.calls.length;
      await stage.next(identity.sessionId, sceneId, [{
        fromCandidateId: candidateId,
        toHolder: P02,
        fragment: expectedFragment,
        basis: relay === 'heard' ? BASIS_HEARD : BASIS_HALF,
        channel: relay,
      }]);
      const nextCalls = runtime.calls.slice(callsBeforeNext);
      const p02Next = nextCalls.find(call => call.actor === P02);
      if (p02Next !== undefined) {
        const packet = packetOf(p02Next);
        const perceived = Array.isArray(packet.perceived) ? packet.perceived : [];
        const matches = perceived.filter(item => item.channel === expectedChannel
          && item.fragment === expectedFragment);
        received = matches.length > 0;
        const observed = matches[0] ?? perceived[0];
        receivedFragment = typeof observed?.fragment === 'string' ? observed.fragment : null;
      }
    }
  }

  return { firstStatus, selected, received, receivedFragment, calls: runtime.calls.length };
}
