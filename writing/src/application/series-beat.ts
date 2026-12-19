/**
 * 全线 01｜B1 独立人物应对与分人转送。
 *
 * 纯应用层：不读文件、不联网、不感知宿主。
 * - nextRequests：把一场已选言行与转送裁成每位人物各自的一份最终请求；
 *   材料包只走既有 buildActorPacket 白名单，提示只走 actorPrompt，不另造演员格式。
 * - dispatchBeat：同一拍先造完全部请求，再逐人预检隔离、核活、限流调用注入的运行端；
 *   超时/取消/异常/未核/主动沉默各记各的状态，终止前不重抽，输出只是候选。
 */

import { actorPrompt, buildActorPacket } from '../domain/actor-context.js';
import type { Carry } from './continuity-contract.js';
import type {
  ActorKnowledgeInput,
  ActorOwnOutward,
  ActorPacketInput,
  ActorPerception,
} from '../domain/actor-context.js';
import { validateActorOutput } from '../domain/actor-stage.js';
import type { ActorCandidate, StageReach } from '../domain/actor-stage.js';
import type { ActorRuntimeOutcome, ActorRuntimePort, ActorRuntimePreflight } from './actor-runtime.js';
import type {
  BeatPort,
  BeatRow,
  Code,
  Edition,
  Exchange,
  IndividualRequest,
  Life,
  NextRequests,
  Result,
} from '../domain/series-contract.js';

/** 输入保护上限：至少支持一次 3 人，其余只防无界运行。 */
const MAX_PEOPLE = 8;
const MAX_REACH = MAX_PEOPLE * (MAX_PEOPLE - 1);
const MAX_CANDIDATES = 64;
const MAX_CHOSEN = 64;
const MAX_DELIVERIES = 128;
const MAX_ENTRIES = 2048;
const MAX_IN_FLIGHT = 3;
const MAX_TIMEOUT_MS = 600_000;
const MAX_CANDIDATE_ID = 200;
const MAX_PERSON_KEY = 80;
const MAX_PLACE_KEY = 200;
const MAX_EDITION_KEY = 500;
const MAX_ENTRY_ID = 200;
const MAX_CANDIDATE_TEXT = 600;
const MAX_FRAGMENT = 600;
const MAX_BASIS = 400;
const MAX_NOTE = 400;
const MAX_ENTRY_TEXT = 2000;
const MAX_BASIC_LABEL = 200;
const AT_CUT_KEEP = 3;
const AT_CUT_MAX = 160;

type Failure = { readonly ok: false; readonly code: Code };

function fail(code: Code): Failure {
  return { ok: false, code };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 稳定标识：非空、无首尾空白、无控制字符与行分隔符。 */
function isKey(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max
    && value.trim() === value && !/[\p{Cc}\u2028\u2029]/u.test(value);
}

/** 自由文本：trim 后非空、有界；只禁不可见控制字符，允许换行/制表（与既有 freeText 同口径）。 */
function isFree(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max
    && value.trim().length > 0 && !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u2028\u2029]/u.test(value);
}

function isSafeDay(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

const EDITION_FIELDS = ['workspace', 'book', 'line', 'version', 'world', 'anchors'] as const;

function readEdition(value: unknown): Edition | undefined {
  if (!isRecord(value)) return undefined;
  const { workspace, book, line, version, world, anchors } = value;
  if (!isKey(workspace, MAX_EDITION_KEY) || !isKey(book, MAX_EDITION_KEY)
    || !isKey(line, MAX_EDITION_KEY) || !isKey(version, MAX_EDITION_KEY)
    || !isKey(world, MAX_EDITION_KEY) || !isKey(anchors, MAX_EDITION_KEY)) return undefined;
  return { workspace, book, line, version, world, anchors };
}

function sameEdition(a: Edition, b: Edition): boolean {
  return EDITION_FIELDS.every(field => a[field] === b[field]);
}

function directionKey(from: string, to: string): string {
  return `${from}\u0000${to}`;
}

const ENTRY_KINDS: readonly Life['entries'][number]['kind'][] = [
  'feeling', 'plan', 'belief', 'private', 'witness', 'told',
];

interface NormalizedCandidate {
  readonly candidate: ActorCandidate;
  /** 规范化后的同刻外显动作；空串/缺省/非 speak 一律没有。 */
  readonly action?: string;
}

type DeliveryChannel = 'saw' | 'heard' | 'half_heard';

interface NormalizedDelivery {
  readonly fromCandidateId: string;
  readonly toHolder: string;
  readonly fragment: string;
  readonly basis: string;
  readonly channel: DeliveryChannel;
  readonly recognizedFrom?: string;
}

interface NormalizedEntry {
  readonly id: string;
  readonly at: number;
  readonly kind: Life['entries'][number]['kind'];
  readonly text: string;
}

interface NormalizedLife {
  readonly edition: Edition;
  readonly through: number;
  readonly holder: string;
  readonly place: string;
  readonly entries: readonly NormalizedEntry[];
}

interface ReadLives {
  readonly ok: true;
  readonly value: ReadonlyMap<string, NormalizedLife>;
}

/**
 * 读取并校验每位人物的 Life：同一版、同一截止、同一地点、一人一条。
 * 顺序无关（按 holder 建表）；缺一条、重一条、多条、版/时/地不符都拒绝。
 */
function readLives(
  rawLives: unknown,
  people: readonly string[],
  personSet: ReadonlySet<string>,
  edition: Edition,
  through: number,
  place: string,
): ReadLives | Failure {
  if (!Array.isArray(rawLives)) return fail('invalid');
  const lives = new Map<string, NormalizedLife>();
  for (const rawLife of rawLives) {
    if (!isRecord(rawLife)) return fail('invalid');
    const lifeEdition = readEdition(rawLife.edition);
    if (lifeEdition === undefined) return fail('invalid');
    const holder = rawLife.holder;
    if (!isKey(holder, MAX_PERSON_KEY)) return fail('invalid');
    if (!personSet.has(holder)) return fail('scope');
    if (lives.has(holder)) return fail('scope');
    const lifeThrough = rawLife.through;
    if (!isSafeDay(lifeThrough)) return fail('invalid');
    const lifePlace = rawLife.place;
    if (lifePlace !== null && typeof lifePlace !== 'string') return fail('invalid');
    const rawEntries = rawLife.entries;
    if (!Array.isArray(rawEntries)) return fail('invalid');
    if (rawEntries.length > MAX_ENTRIES) return fail('limit');
    if (!sameEdition(lifeEdition, edition)) return fail('scope');
    if (lifeThrough !== through) return fail('scope');
    if (lifePlace !== place) return fail('scope');
    const entries: NormalizedEntry[] = [];
    for (const rawEntry of rawEntries) {
      if (!isRecord(rawEntry)) return fail('invalid');
      const { id, at, kind, text } = rawEntry;
      if (!isKey(id, MAX_ENTRY_ID)) return fail('invalid');
      if (!isSafeDay(at)) return fail('invalid');
      // 未来条目不属于这一拍：不提前、不静默丢弃，直接判超出本拍范围。
      if (at > through) return fail('scope');
      if (typeof kind !== 'string' || !ENTRY_KINDS.includes(kind as NormalizedEntry['kind'])) return fail('invalid');
      if (!isFree(text, MAX_ENTRY_TEXT)) return fail('invalid');
      entries.push({ id, at, kind: kind as NormalizedEntry['kind'], text });
    }
    lives.set(holder, { edition: lifeEdition, through: lifeThrough, holder, place, entries });
  }
  if (lives.size !== people.length || rawLives.length !== people.length) return fail('scope');
  for (const person of people) if (!lives.has(person)) return fail('scope');
  return { ok: true, value: lives };
}

/** 知识渠道映射：witness→witnessed，told→told，belief→guessed，private→本人私下记忆（unknown）。 */
function acquisitionOf(kind: NormalizedEntry['kind']): ActorKnowledgeInput['acquisition'] {
  if (kind === 'witness') return 'witnessed';
  if (kind === 'told') return 'told';
  if (kind === 'belief') return 'guessed';
  return 'unknown';
}

/** 不拆代理对地截到 max 个 JS 单元，超出加省略号；只用于 atCut 适配既有 160 单元上限。 */
function clampText(text: string, max: number): string {
  if (text.length <= max) return text;
  let out = '';
  for (const ch of text) {
    if (out.length + ch.length > max - 1) break;
    out += ch;
  }
  return `${out}…`;
}

/** 早先近况只描述本人先前有据的心情/打算，不是今日心意，也不加指令、评分或公式。 */
function cutItem(kind: 'feeling' | 'plan', text: string): string {
  const prefix = kind === 'feeling' ? '早先心情：' : '早先打算：';
  const line = `${prefix}${text}`;
  if (line.length <= AT_CUT_MAX) return line;
  return clampText(text, AT_CUT_MAX);
}

/** Keep last chapter's receipt separate from present perceptions and beliefs. */
function priorFor(holder: string, carry: readonly Carry[]): Pick<ActorPacketInput, 'priorScene' | 'priorActions'> {
  const said: { text: string }[] = [];
  const heard: { channel: 'heard' | 'half_heard'; fragment: string; recognizedFrom?: string }[] = [];
  const did: { text: string }[] = [];
  const saw: { fragment: string; recognizedFrom?: string }[] = [];
  for (const row of carry) {
    if (row.holder !== holder) continue;
    const origin = row.recognizedFrom === undefined ? {} : { recognizedFrom: row.recognizedFrom };
    switch (row.kind) {
      case 'said': said.push({ text: row.fragment }); break;
      case 'did': did.push({ text: row.fragment }); break;
      case 'heard': heard.push({ channel: 'heard', fragment: row.fragment, ...origin }); break;
      case 'half_heard': heard.push({ channel: 'half_heard', fragment: row.fragment }); break;
      case 'saw': saw.push({ fragment: row.fragment, ...origin }); break;
    }
  }
  return {
    ...(said.length || heard.length ? { priorScene: { said, heard } } : {}),
    ...(did.length || saw.length ? { priorActions: { did, saw } } : {}),
  };
}

/**
 * 校验 Exchange 并为每位人物装配独立的下一拍请求（顺序按 people）。
 *
 * 错误码口径：形状/范围坏为 invalid；人物/版/时/地错位为 scope；越权投递为 blocked；
 * 明确超量为 limit。失败只返回 {ok:false, code}，不携带正文、路径、栈或候选。
 */
export const nextRequests: NextRequests = (scene, lives) => buildRequests(scene, lives, []);

function buildRequests(scene: Exchange, lives: readonly Life[], carry: readonly Carry[]): Result<readonly IndividualRequest[]> {
  const rawScene: unknown = scene;
  const rawLives: unknown = lives;
  if (!isRecord(rawScene)) return fail('invalid');
  const edition = readEdition(rawScene.edition);
  if (edition === undefined) return fail('invalid');
  const through = rawScene.through;
  if (!isSafeDay(through)) return fail('invalid');
  const place = rawScene.place;
  if (!isKey(place, MAX_PLACE_KEY)) return fail('invalid');

  // people：非空、唯一、最多 8 人；顺序就是输出顺序。
  const rawPeople = rawScene.people;
  if (!Array.isArray(rawPeople) || rawPeople.length === 0) return fail('invalid');
  if (rawPeople.length > MAX_PEOPLE) return fail('limit');
  const people: string[] = [];
  const personSet = new Set<string>();
  for (const person of rawPeople) {
    if (!isKey(person, MAX_PERSON_KEY)) return fail('invalid');
    if (personSet.has(person)) return fail('invalid');
    personSet.add(person);
    people.push(person);
  }

  // reach：有向物理上限；同一方向唯一；缺行默认不可见、不可传。
  const rawReach = rawScene.reach;
  if (!Array.isArray(rawReach)) return fail('invalid');
  if (rawReach.length > MAX_REACH) return fail('limit');
  const reachByDirection = new Map<string, StageReach>();
  for (const rawRow of rawReach) {
    if (!isRecord(rawRow)) return fail('invalid');
    const keys = Object.keys(rawRow);
    if (keys.length !== 4 || !keys.includes('from') || !keys.includes('to')
      || !keys.includes('sight') || !keys.includes('hearing')) return fail('invalid');
    const from = rawRow.from;
    const to = rawRow.to;
    const sight = rawRow.sight;
    const hearing = rawRow.hearing;
    if (!isKey(from, MAX_PERSON_KEY) || !isKey(to, MAX_PERSON_KEY)) return fail('invalid');
    if (!personSet.has(from) || !personSet.has(to)) return fail('scope');
    if (from === to) return fail('invalid');
    if (typeof sight !== 'boolean') return fail('invalid');
    if (hearing !== 'none' && hearing !== 'partial' && hearing !== 'clear') return fail('invalid');
    const key = directionKey(from, to);
    if (reachByDirection.has(key)) return fail('invalid');
    reachByDirection.set(key, { from, to, sight, hearing });
  }

  // candidates：本拍候选取材；candidateId 唯一，actor 必须在场。
  const rawCandidates = rawScene.candidates;
  if (!Array.isArray(rawCandidates)) return fail('invalid');
  if (rawCandidates.length > MAX_CANDIDATES) return fail('limit');
  const candidates = new Map<string, NormalizedCandidate>();
  for (const rawCandidate of rawCandidates) {
    if (!isRecord(rawCandidate)) return fail('invalid');
    for (const key of Object.keys(rawCandidate)) {
      if (!['candidateId', 'actor', 'outcome', 'text', 'actionText', 'privateNote'].includes(key)) {
        return fail('invalid');
      }
    }
    const candidateId = rawCandidate.candidateId;
    if (!isKey(candidateId, MAX_CANDIDATE_ID) || candidates.has(candidateId)) return fail('invalid');
    const actor = rawCandidate.actor;
    if (!isKey(actor, MAX_PERSON_KEY)) return fail('invalid');
    if (!personSet.has(actor)) return fail('scope');
    const outcome = rawCandidate.outcome;
    if (outcome !== 'speak' && outcome !== 'act' && outcome !== 'propose' && outcome !== 'silent') {
      return fail('invalid');
    }
    const text = rawCandidate.text;
    if (typeof text !== 'string') return fail('invalid');
    if (outcome === 'silent') {
      // 沉默不带台词；也不带动作。
      if (text !== '') return fail('invalid');
      if (rawCandidate.actionText !== undefined && rawCandidate.actionText !== '') return fail('invalid');
    } else if (!isFree(text, MAX_CANDIDATE_TEXT)) {
      return fail('invalid');
    }
    let actionText: string | undefined;
    if (rawCandidate.actionText !== undefined) {
      if (typeof rawCandidate.actionText !== 'string') return fail('invalid');
      if (rawCandidate.actionText !== '') {
        // 同刻外显动作只属于 speak，且是要有实际内容的短文本。
        if (outcome !== 'speak' || !isFree(rawCandidate.actionText, MAX_CANDIDATE_TEXT)) return fail('invalid');
        actionText = rawCandidate.actionText;
      }
    }
    let privateNote: string | undefined;
    if (rawCandidate.privateNote !== undefined) {
      const note = rawCandidate.privateNote;
      if (typeof note !== 'string' || note.length > MAX_NOTE) return fail('invalid');
      if (note !== '') {
        if (outcome === 'silent' && !isFree(note, MAX_NOTE)) return fail('invalid');
        privateNote = note;
      }
    }
    const candidate: ActorCandidate = {
      candidateId,
      actor,
      outcome,
      text,
      ...(actionText === undefined ? {} : { actionText }),
      ...(privateNote === undefined ? {} : { privateNote }),
    };
    candidates.set(candidateId, {
      candidate,
      ...(actionText === undefined ? {} : { action: actionText }),
    });
  }

  // chosen：候选 id 的唯一子集；可空（首拍）；silent/propose 可选但不可转送。
  const rawChosen = rawScene.chosen;
  if (!Array.isArray(rawChosen)) return fail('invalid');
  if (rawChosen.length > MAX_CHOSEN) return fail('limit');
  const chosen: string[] = [];
  const chosenSet = new Set<string>();
  for (const id of rawChosen) {
    if (typeof id !== 'string' || !candidates.has(id) || chosenSet.has(id)) return fail('invalid');
    chosenSet.add(id);
    chosen.push(id);
  }

  // deliveries：只从已选 speak/act 转送；逐条核来源、接收者、频道、reach、片段、认源。
  const rawDeliveries = rawScene.deliveries;
  if (!Array.isArray(rawDeliveries)) return fail('invalid');
  if (rawDeliveries.length > MAX_DELIVERIES) return fail('limit');
  const deliveries: NormalizedDelivery[] = [];
  const routeKeys = new Set<string>();
  for (const rawDelivery of rawDeliveries) {
    if (!isRecord(rawDelivery)) return fail('invalid');
    for (const key of Object.keys(rawDelivery)) {
      if (!['fromCandidateId', 'toHolder', 'fragment', 'basis', 'channel', 'recognizedFrom'].includes(key)) {
        return fail('invalid');
      }
    }
    const fromCandidateId = rawDelivery.fromCandidateId;
    const toHolder = rawDelivery.toHolder;
    const fragment = rawDelivery.fragment;
    const basis = rawDelivery.basis;
    if (typeof fromCandidateId !== 'string') return fail('invalid');
    const found = candidates.get(fromCandidateId);
    if (found === undefined) return fail('invalid');
    if (!isKey(toHolder, MAX_PERSON_KEY)) return fail('invalid');
    if (!personSet.has(toHolder)) return fail('scope');
    if (!isFree(fragment, MAX_FRAGMENT)) return fail('invalid');
    if (!isFree(basis, MAX_BASIS)) return fail('invalid');
    const candidate = found.candidate;
    if (!chosenSet.has(fromCandidateId)) return fail('blocked');
    if (candidate.outcome !== 'speak' && candidate.outcome !== 'act') return fail('blocked');
    const compound = candidate.outcome === 'speak' && found.action !== undefined;
    const rawChannel = rawDelivery.channel;
    if (rawChannel !== undefined && rawChannel !== 'saw' && rawChannel !== 'heard' && rawChannel !== 'half_heard') {
      // 本模块只认直接所见/所听；told/inferred 或未知频道一律拒绝。
      return fail('blocked');
    }
    if (compound && rawChannel === undefined) {
      // 同刻说与做：不许自动猜是哪一路。
      return fail('blocked');
    }
    const channel: DeliveryChannel = rawChannel === undefined
      ? (candidate.outcome === 'act' ? 'saw' : 'heard')
      : rawChannel;
    const reachRow = reachByDirection.get(directionKey(candidate.actor, toHolder));
    if (channel === 'heard') {
      if (candidate.outcome !== 'speak') return fail('blocked');
      if (reachRow?.hearing !== 'clear') return fail('blocked');
      if (fragment !== candidate.text) return fail('invalid');
    } else if (channel === 'half_heard') {
      if (candidate.outcome !== 'speak') return fail('blocked');
      if (reachRow?.hearing !== 'partial' && reachRow?.hearing !== 'clear') return fail('blocked');
      // 必须是非空真连续子串：不能用 half_heard 把整句发出去，也不能补全或改写。
      if (fragment.length >= candidate.text.length || !candidate.text.includes(fragment)) return fail('invalid');
    } else {
      // saw：只认本人对应的外显动作文本；无动作的 speak 没有可看的动作。
      const action = candidate.outcome === 'act'
        ? candidate.text
        : (compound ? found.action : undefined);
      if (action === undefined) return fail('blocked');
      if (reachRow?.sight !== true) return fail('blocked');
      if (!action.includes(fragment)) return fail('invalid');
    }
    let recognizedFrom: string | undefined;
    if (rawDelivery.recognizedFrom !== undefined) {
      const rawFrom = rawDelivery.recognizedFrom;
      if (!isKey(rawFrom, MAX_PERSON_KEY)) return fail('invalid');
      // 只有直接听清/看见才谈得上认源；半听匿名，不认源。
      if (channel !== 'heard' && channel !== 'saw') return fail('blocked');
      // 只有显式给出且与这条候选的实际来源一致，才允许带名；不能是接收者本人。
      if (rawFrom !== candidate.actor || rawFrom === toHolder) return fail('blocked');
      recognizedFrom = rawFrom;
    }
    const route = channel === 'saw' ? 'action' : 'speech';
    const routeKey = `${fromCandidateId}\u0000${toHolder}\u0000${route}`;
    if (routeKeys.has(routeKey)) return fail('invalid');
    routeKeys.add(routeKey);
    deliveries.push({
      fromCandidateId,
      toHolder,
      fragment,
      basis,
      channel,
      ...(recognizedFrom === undefined ? {} : { recognizedFrom }),
    });
  }

  const read = readLives(rawLives, people, personSet, edition, through, place);
  if (!read.ok) return read;

  const requests: IndividualRequest[] = [];
  for (const person of people) {
    const life = read.value.get(person);
    if (life === undefined) return fail('scope');

    // 在场：只取 from→本人 sight 为真者，按 people 顺序，不含本人。
    const present = people.filter(other => other !== person
      && reachByDirection.get(directionKey(other, person))?.sight === true);

    const knowledge: ActorKnowledgeInput[] = [];
    const recent: { readonly kind: 'feeling' | 'plan'; readonly text: string }[] = [];
    for (const entry of life.entries) {
      if (entry.kind === 'feeling' || entry.kind === 'plan') {
        recent.push({ kind: entry.kind, text: entry.text });
        continue;
      }
      const acquisition = acquisitionOf(entry.kind);
      knowledge.push({
        text: entry.text,
        ...(acquisition === undefined ? {} : { acquisition }),
      });
    }
    // 只带最近三项本人早先近况（按 entries 顺序取最后三项 feeling/plan），旧条目不抹掉原 Life。
    const atCut = recent.slice(-AT_CUT_KEEP).map(entry => cutItem(entry.kind, entry.text));

    // 本人已选外显：只取 chosen 中 actor===本人的 speak/act；未选/propose/silent 不进。
    const ownOutward: ActorOwnOutward[] = [];
    for (const id of chosen) {
      const found = candidates.get(id);
      if (found === undefined) continue;
      const candidate = found.candidate;
      if (candidate.actor !== person) continue;
      if (candidate.outcome === 'speak') {
        ownOutward.push({ holder: person, kind: 'speak', text: candidate.text });
        if (found.action !== undefined) ownOutward.push({ holder: person, kind: 'act', text: found.action });
      } else if (candidate.outcome === 'act') {
        ownOutward.push({ holder: person, kind: 'act', text: candidate.text });
      }
    }

    // 本人实际感知：只取投给本人的合法转送，按 deliveries 输入顺序；basis 只作后台依据。
    const perceptions: ActorPerception[] = [];
    for (const delivery of deliveries) {
      if (delivery.toHolder !== person) continue;
      perceptions.push({
        holder: person,
        channel: delivery.channel,
        fragment: delivery.fragment,
        basis: delivery.basis,
        ...(delivery.recognizedFrom === undefined ? {} : { recognizedFrom: delivery.recognizedFrom }),
        sourceId: delivery.fromCandidateId,
      });
    }

    const input: ActorPacketInput = {
      ...priorFor(person, carry),
      actor: person,
      location: place,
      present,
      ...(knowledge.length === 0 ? {} : { knowledge }),
      ...(atCut.length === 0 ? {} : { atCut }),
      ...(perceptions.length === 0 ? {} : { perceptions }),
      ...(ownOutward.length === 0 ? {} : { ownOutward }),
    };
    const built = buildActorPacket(input);
    if ((input.priorActions && !built.packet.priorActions) || (input.priorScene && !built.packet.priorScene)) {
      return fail('invalid');
    }
    requests.push({ actor: person, packet: built.packet, prompt: actorPrompt(built.packet) });
  }

  return { ok: true, value: requests };
}

// ---------------------------------------------------------------------------
// dispatchBeat：有界并发调用、预检隔离、核活、超时/取消与回包证据核对。
// ---------------------------------------------------------------------------

type GuardStop = 'timeout' | 'cancelled' | 'invalidated';

interface Guard {
  readonly signal: AbortSignal;
  readonly stopped: Promise<void>;
  stop: GuardStop | null;
  abort(reason: GuardStop): void;
  dispose(): void;
}

/** 一次本地调用的取消/超时守卫：组合 port.signal 与独立计时器。 */
function createGuard(outer: AbortSignal, timeoutMs: number): Guard {
  const controller = new AbortController();
  let resolveStopped!: () => void;
  const stopped = new Promise<void>(resolve => { resolveStopped = resolve; });
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let guard: Guard;
  const onOuter = (): void => { guard.abort('cancelled'); };
  guard = {
    signal: controller.signal,
    stopped,
    stop: null,
    abort(reason) {
      if (guard.stop !== null) return;
      guard.stop = reason;
      try { controller.abort(); } catch { /* 仅本地取消信号；不因 abort 再抛 */ }
      resolveStopped();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (timer !== undefined) clearTimeout(timer);
      outer.removeEventListener('abort', onOuter);
    },
  };
  if (outer.aborted) {
    guard.abort('cancelled');
  } else {
    outer.addEventListener('abort', onOuter, { once: true });
    timer = setTimeout(() => { guard.abort('timeout'); }, timeoutMs);
  }
  return guard;
}

type Guarded<T> =
  | { readonly kind: 'value'; readonly value: T }
  | { readonly kind: 'error' }
  | { readonly kind: 'stopped' };

/**
 * 让一次运行端调用与守卫赛跑：一旦本地超时/取消/整批失效，先返回 stopped，
 * 之后迟到的回包只被吸收，绝不当作候选；原 promise 的拒绝也已挂处理，不留未处理拒绝。
 */
async function guarded<T>(promise: Promise<T>, guard: Guard): Promise<Guarded<T>> {
  const settled: Promise<Guarded<T>> = promise.then(
    value => ({ kind: 'value', value } as const),
    () => ({ kind: 'error' } as const),
  );
  await Promise.race([settled, guard.stopped]);
  if (guard.stop !== null) return { kind: 'stopped' };
  return await settled;
}

/** 回包证据必须与本次请求一致：人、隔离级别、请求已核、实际最终消息、预检 provider。 */
function evidenceMatches(raw: unknown, actor: string, prompt: string, provider: string | undefined): boolean {
  if (!isRecord(raw)) return false;
  if (raw.actor !== actor) return false;
  if (raw.isolation !== 'declared-fresh') return false;
  if (raw.requestVerified !== true) return false;
  if (raw.finalMessage !== prompt) return false;
  if (provider === undefined || raw.provider !== provider) return false;
  return true;
}

/** 校验端口形状与 timeoutMs；不调用任何端口函数。 */
function portFailure(port: BeatPort): Failure | undefined {
  try {
    if (typeof port !== 'object' || port === null) return fail('invalid');
    if (typeof port.verify !== 'function' || typeof port.issue !== 'function') return fail('invalid');
    const signal: unknown = port.signal;
    if (!isRecord(signal) || typeof signal.aborted !== 'boolean'
      || typeof signal.addEventListener !== 'function'
      || typeof signal.removeEventListener !== 'function') return fail('invalid');
    const timeoutMs: unknown = port.timeoutMs;
    if (typeof timeoutMs !== 'number' || !Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) return fail('invalid');
    if (timeoutMs > MAX_TIMEOUT_MS) return fail('limit');
    return undefined;
  } catch {
    return fail('invalid');
  }
}

/** 把一位人物的回包归为一行：失败/超时/取消/未核/沉默/候选严格分开，错误文本一律不外传。 */
function interpretOutcome(
  request: IndividualRequest,
  rawOutcome: unknown,
  provider: string | undefined,
  issue: () => unknown,
  usedIds: Set<string>,
): BeatRow {
  const holder = request.actor;
  if (!isRecord(rawOutcome)) return { holder, state: 'failed' };
  const status = rawOutcome.status;
  if (status === 'timeout') return { holder, state: 'timeout' };
  if (status === 'cancelled') return { holder, state: 'cancelled' };
  if (status === 'failed') return { holder, state: 'failed' };
  if (status !== 'candidate') return { holder, state: 'failed' };
  if (!evidenceMatches(rawOutcome.evidence, holder, request.prompt, provider)) {
    return { holder, state: 'unverified' };
  }
  const validated = validateActorOutput(rawOutcome.structured);
  if ('code' in validated) return { holder, state: 'failed' };
  if (validated.outcome === 'silent') return { holder, state: 'silent' };
  let issued: unknown;
  try {
    issued = issue();
  } catch {
    return { holder, state: 'failed' };
  }
  if (!isKey(issued, MAX_CANDIDATE_ID) || usedIds.has(issued)) return { holder, state: 'failed' };
  usedIds.add(issued);
  const candidate: ActorCandidate = {
    candidateId: issued,
    actor: holder,
    outcome: validated.outcome,
    text: validated.text,
    ...(validated.actionText === undefined ? {} : { actionText: validated.actionText }),
    ...(validated.privateNote === undefined ? {} : { privateNote: validated.privateNote }),
  };
  return { holder, state: 'candidate', candidate };
}

/**
 * 派发一拍：先为 people 每人造好独立请求，再逐人预检隔离、核活、限流调用运行端。
 *
 * - 预检失败/隔离声明不足/抛错的人绝不调用 runtime.run，分别记 unverified/failed。
 * - 首次 verify 为假 → 整体 {ok:false, code:'unavailable'}，不预检不调用。
 * - 发前复核为假 → 不再发起后续调用并丢本批；发后复核为假 → 丢本批（'stale'）。
 * - port.signal 取消 → 未完成者记 'cancelled'，已完成的保留；取消后不再发起调用。
 * - 本地超时 → 记 'timeout' 并 abort 该调用 signal，迟到结果不采用、不重抽。
 * - 在途最多 3 个，人员多时按 people 顺序排队；返回行按 people 顺序。
 */
export async function dispatchBeat(
  scene: Exchange,
  lives: readonly Life[],
  runtime: ActorRuntimePort,
  port: BeatPort,
  carry: readonly Carry[] = [],
): Promise<Result<readonly BeatRow[]>> {
  const built = buildRequests(scene, lives, carry);
  if (!built.ok) return built;
  const requests = built.value;

  if ((typeof runtime !== 'object' && typeof runtime !== 'function') || runtime === null
    || typeof runtime.preflight !== 'function' || typeof runtime.run !== 'function') {
    return fail('invalid');
  }
  const badPort = portFailure(port);
  if (badPort !== undefined) return badPort;
  const timeoutMs = port.timeoutMs;
  const outer = port.signal;
  const total = requests.length;
  const rows: (BeatRow | undefined)[] = new Array<BeatRow | undefined>(total).fill(undefined);

  const allCancelled = (): Result<readonly BeatRow[]> => {
    const value: BeatRow[] = [];
    for (const request of requests) value.push({ holder: request.actor, state: 'cancelled' });
    return { ok: true, value };
  };
  const collect = (): Result<readonly BeatRow[]> => {
    const value: BeatRow[] = [];
    for (let index = 0; index < total; index += 1) {
      const row = rows[index];
      const request = requests[index];
      if (row !== undefined) value.push(row);
      else if (request !== undefined) value.push({ holder: request.actor, state: 'failed' });
    }
    return { ok: true, value };
  };

  // 核活：串行化，避免 verify 重入；抛错/非 true 一律按失效处理（不外传异常文本）。
  let verifyTail: Promise<void> = Promise.resolve();
  const checkAlive = (): Promise<boolean> => {
    const next = verifyTail.then(async (): Promise<boolean> => {
      try { return (await port.verify()) === true; } catch { return false; }
    });
    verifyTail = next.then(() => undefined, () => undefined);
    return next;
  };

  // 取消已发生：一个调用也不发起，未完成者都是 cancelled（不当作沉默）。
  if (outer.aborted) return allCancelled();

  const initiallyAlive = await checkAlive();
  if (outer.aborted) return allCancelled();
  if (!initiallyAlive) return fail('unavailable');

  // 预检隔离：全部在调用运行端之前做完；逐人顺序、独立时限与取消。
  const providers: (string | undefined)[] = new Array<string | undefined>(total).fill(undefined);
  let cancelled = false;
  for (let index = 0; index < total; index += 1) {
    const request = requests[index];
    if (request === undefined) continue;
    if (cancelled || outer.aborted) { cancelled = true; break; }
    const guard = createGuard(outer, timeoutMs);
    let result: Guarded<ActorRuntimePreflight>;
    try {
      // 端口按契约返回 Promise；这里同时接纳同步返回的替身实现，统一当作已决值。
      const pending = Promise.resolve(runtime.preflight({ actor: request.actor, signal: guard.signal }));
      result = await guarded(pending, guard);
    } catch {
      result = guard.stop !== null ? { kind: 'stopped' } : { kind: 'error' };
    } finally {
      guard.dispose();
    }
    if (guard.stop === 'cancelled') { cancelled = true; break; }
    if (guard.stop === 'timeout') { rows[index] = { holder: request.actor, state: 'timeout' }; continue; }
    if (result.kind === 'stopped') { cancelled = true; break; }
    if (result.kind === 'error') { rows[index] = { holder: request.actor, state: 'failed' }; continue; }
    const value: unknown = result.value;
    if (isRecord(value) && value.ok === true && value.isolation === 'declared-fresh'
      && typeof value.provider === 'string' && value.provider.length > 0
      && value.provider.length <= MAX_BASIC_LABEL) {
      providers[index] = value.provider;
    } else {
      rows[index] = { holder: request.actor, state: 'unverified' };
    }
  }
  if (cancelled || outer.aborted) {
    for (let index = 0; index < total; index += 1) {
      const request = requests[index];
      if (request !== undefined && rows[index] === undefined) {
        rows[index] = { holder: request.actor, state: 'cancelled' };
      }
    }
    return collect();
  }

  // 运行阶段：只调用预检通过的人；在途最多 3 个，按 people 顺序排队。
  const runnable: number[] = [];
  for (let index = 0; index < total; index += 1) if (rows[index] === undefined) runnable.push(index);
  const usedIds = new Set<string>();
  const activeGuards = new Set<Guard>();
  let nextIndex = 0;
  let active = 0;
  let launchedAny = false;
  let invalidated: Code | null = null;
  let resolvedAll = false;
  let resolveAll!: () => void;
  const allDone = new Promise<void>(resolve => { resolveAll = resolve; });

  const finishIfDone = (): void => {
    if (resolvedAll) return;
    if (active === 0 && (nextIndex >= runnable.length || invalidated !== null || outer.aborted)) {
      resolvedAll = true;
      resolveAll();
    }
  };
  const abortActive = (reason: GuardStop): void => {
    for (const guard of activeGuards) guard.abort(reason);
  };

  function pump(): void {
    if (invalidated === null && !outer.aborted) {
      while (active < MAX_IN_FLIGHT && nextIndex < runnable.length) {
        const index = runnable[nextIndex];
        nextIndex += 1;
        if (index === undefined) break;
        active += 1;
        void runActor(index).then(
          () => undefined,
          () => {
            const request = requests[index];
            if (request !== undefined && rows[index] === undefined) {
              rows[index] = { holder: request.actor, state: 'failed' };
            }
          },
        ).finally(() => {
          active -= 1;
          pump();
          finishIfDone();
        });
      }
    }
    finishIfDone();
  }

  async function runActor(index: number): Promise<void> {
    const request = requests[index];
    if (request === undefined) return;
    const holder = request.actor;
    if (invalidated !== null) return;
    if (outer.aborted) { rows[index] = { holder, state: 'cancelled' }; return; }

    // 发前复核：变为不活就不再发起（这一位及后续都不调用运行端）。
    let alive = false;
    try { alive = await checkAlive(); } catch { alive = false; }
    if (invalidated !== null) return;
    if (outer.aborted) { rows[index] = { holder, state: 'cancelled' }; return; }
    if (!alive) {
      if (invalidated === null) {
        invalidated = launchedAny ? 'stale' : 'unavailable';
        abortActive('invalidated');
        pump();
      }
      return;
    }

    const guard = createGuard(outer, timeoutMs);
    activeGuards.add(guard);
    launchedAny = true;
    let result: Guarded<ActorRuntimeOutcome>;
    try {
      const pending = Promise.resolve(runtime.run({
        actor: holder,
        packet: request.packet,
        prompt: request.prompt,
        signal: guard.signal,
        timeoutMs,
      }));
      result = await guarded(pending, guard);
    } catch {
      result = guard.stop !== null ? { kind: 'stopped' } : { kind: 'error' };
    } finally {
      activeGuards.delete(guard);
      guard.dispose();
    }
    if (guard.stop === 'invalidated') return;
    if (guard.stop === 'timeout') { rows[index] = { holder, state: 'timeout' }; return; }
    if (guard.stop === 'cancelled') { rows[index] = { holder, state: 'cancelled' }; return; }
    if (result.kind === 'error') { rows[index] = { holder, state: 'failed' }; return; }
    if (result.kind === 'stopped') { rows[index] = { holder, state: 'failed' }; return; }
    rows[index] = interpretOutcome(
      request,
      result.value,
      providers[index],
      () => port.issue(),
      usedIds,
    );
  }

  const onOuterAbort = (): void => {
    abortActive('cancelled');
    pump();
    finishIfDone();
  };
  outer.addEventListener('abort', onOuterAbort, { once: true });
  pump();
  try {
    await allDone;
  } finally {
    outer.removeEventListener('abort', onOuterAbort);
    for (const guard of activeGuards) guard.abort('cancelled');
  }

  // 整批已失效：一个候选也不交回（不是把部分行当成功）。
  if (invalidated !== null) return fail(invalidated);

  if (outer.aborted) {
    for (let index = 0; index < total; index += 1) {
      const request = requests[index];
      if (request !== undefined && rows[index] === undefined) {
        rows[index] = { holder: request.actor, state: 'cancelled' };
      }
    }
    return collect();
  }

  // 发后复核：活着才交回本批；变了就整批作废。
  const aliveAfter = await checkAlive();
  if (outer.aborted) {
    for (let index = 0; index < total; index += 1) {
      const request = requests[index];
      if (request !== undefined && rows[index] === undefined) {
        rows[index] = { holder: request.actor, state: 'cancelled' };
      }
    }
    return collect();
  }
  if (!aliveAfter) return fail(launchedAny ? 'stale' : 'unavailable');
  return collect();
}
