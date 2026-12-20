/**
 * F02 C｜人物接戏：两拍独立应对、合法转送与可核继承。
 *
 * 纯应用层：不读文件、不联网、不构造宿主，只经注入的 ActorRuntimePort 与既有
 * dispatchBeat/nextRequests 派发。一场最多两拍：first 独立起拍，next 只把本拍
 * 已选本人外显按 Forward 合法转给实际接收者，再派第二拍；carryFor 从本场真实、
 * 已核的来路中，在当前冻结正文里逐人、唯一定位可保留片段。
 *
 * 公开给主笔的只有 VisibleRow 的公开字段与 retainable refs；privateNote、basis、
 * 完整 packet、prompt、life 原文与内部编号都不随结果回传。
 */

import { actorPrompt } from '../domain/actor-context.js';
import type { ActorCandidate, StageDelivery, StageReach } from '../domain/actor-stage.js';
import type {
  BeatPort,
  BeatRow,
  Code,
  Edition,
  Exchange,
  Life,
  Result,
  Selected,
} from '../domain/series-contract.js';
import type { ActorRuntimePort } from './actor-runtime.js';
import type {
  BeatAccess,
  BeatBook,
  BeatDispatchFacts,
  BeatSession,
  BoundScene,
  Carry,
  CurrentBook,
  EntryAftermath,
  EntryChangeInput,
  EntryOpeningBook,
  Forward,
  MutableBeatDispatchFacts,
  OpenBeat,
  Rehearsal,
  VisibleRow,
} from './continuity-contract.js';
import type { EntryActorLife } from '../domain/entry-scene.js';
import { entryReservedTextConflict, normalizeForReserved } from '../domain/entry-scene.js';
import type { Full04bSpaceSnapshot } from '../domain/full04b-core-contract.js';
import { full04bCanMove, full04bReachFromSpace } from '../domain/full04b-c-space.js';
import { dispatchBeat, validateEntryProjection } from './series-beat.js';

/** 与旧 nextRequests 同一组保护上限；人员有限、最多两拍。 */
const MAX_PEOPLE = 8;
const MAX_REACH = MAX_PEOPLE * (MAX_PEOPLE - 1);
const MAX_SELECTED = 64;
const MAX_DELIVERIES = 128;
const MAX_REF = 200;
const MAX_PERSON = 80;
const MAX_PLACE = 200;
const MAX_EDITION = 500;
const MAX_FRAGMENT = 600;
const MAX_BASIS = 400;
const MAX_CARRY = 1024;
const MAX_CARRY_TEXT = 4000;
/** 与下一章资料读取侧（B）的上一章 carry 上限对齐：C 先拒绝，避免冻结出下一章读不动的保留。 */
const MAX_CARRY_ITEMS = 64;
const MAX_TIMEOUT_MS = 600_000;
/** changes.doing 的输入上限（与入口工具 parseChanges 同口径；actor-context 再 clamp 到 600）。 */
const MAX_CHANGE_DOING = 4000;

const CARRY_KINDS: readonly Carry['kind'][] = ['said', 'did', 'heard', 'half_heard', 'saw'];
const FORWARD_KEYS = ['ref', 'to', 'channel', 'fragment', 'recognized'] as const;

type Failure = { readonly ok: false; readonly code: Code };

function fail<T>(code: Code): Result<T> {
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

/** 自由文本：trim 后非空、有界；只禁不可见控制字符，允许换行/制表（与旧口径一致）。 */
function isFree(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max
    && value.trim().length > 0 && !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u2028\u2029]/u.test(value);
}

function isSafeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function directionKey(from: string, to: string): string {
  return `${from}\u0000${to}`;
}

function readEdition(value: unknown): Edition | undefined {
  if (!isRecord(value)) return undefined;
  const workspace = value['workspace'];
  const book = value['book'];
  const line = value['line'];
  const version = value['version'];
  const world = value['world'];
  const anchors = value['anchors'];
  if (!isKey(workspace, MAX_EDITION) || !isKey(book, MAX_EDITION) || !isKey(line, MAX_EDITION)
    || !isKey(version, MAX_EDITION) || !isKey(world, MAX_EDITION) || !isKey(anchors, MAX_EDITION)) {
    return undefined;
  }
  return { workspace, book, line, version, world, anchors };
}

function sameEdition(left: Edition, right: Edition): boolean {
  return left.workspace === right.workspace && left.book === right.book && left.line === right.line
    && left.version === right.version && left.world === right.world && left.anchors === right.anchors;
}

function editionSignature(edition: Edition): string {
  return [edition.workspace, edition.book, edition.line, edition.version, edition.world, edition.anchors].join('\u0000');
}

/** 读并校验 Selected（generation + 选定章完整身份）；只接受形状齐全的对象。 */
function readSelected(raw: unknown): Selected | undefined {
  if (!isRecord(raw)) return undefined;
  const generation = raw['generation'];
  if (!isSafeInt(generation)) return undefined;
  const chapter = raw['chapter'];
  if (!isRecord(chapter)) return undefined;
  const edition = readEdition(chapter['edition']);
  if (edition === undefined) return undefined;
  const order = chapter['order'];
  if (!isSafeInt(order)) return undefined;
  const parent = chapter['parent'];
  if (!(parent === null || typeof parent === 'string')) return undefined;
  const title = chapter['title'];
  const text = chapter['text'];
  const revision = chapter['revision'];
  const draft = chapter['draft'];
  const review = chapter['review'];
  const card = chapter['card'];
  if (typeof title !== 'string' || typeof text !== 'string' || typeof revision !== 'string'
    || typeof draft !== 'string' || typeof review !== 'string' || typeof card !== 'string') {
    return undefined;
  }
  return {
    generation,
    chapter: { edition, order, parent, title, text, revision, draft, review, card },
  };
}

/**
 * 拍前复核用的 Selected 签名：generation 与选定章全部身份（含正文）都算。
 * 只比对字段，不信任调用方传回的引用是否同一个对象。
 */
function selectedSignature(raw: unknown): string | undefined {
  const selected = readSelected(raw);
  if (selected === undefined) return undefined;
  const c = selected.chapter;
  return [
    String(selected.generation), editionSignature(c.edition), String(c.order), c.parent ?? '\u0001',
    c.title, c.text, c.revision, c.draft, c.review, c.card,
  ].join('\u0002');
}

function readReach(raw: unknown, people: readonly string[]): Result<readonly StageReach[]> {
  if (!Array.isArray(raw)) return fail('invalid');
  if (raw.length > MAX_REACH) return fail('limit');
  const personSet = new Set(people);
  const seen = new Set<string>();
  const rows: StageReach[] = [];
  for (const item of raw as unknown[]) {
    if (!isRecord(item)) return fail('invalid');
    const keys = Object.keys(item);
    if (keys.length !== 4 || !keys.includes('from') || !keys.includes('to')
      || !keys.includes('sight') || !keys.includes('hearing')) return fail('invalid');
    const from = item['from'];
    const to = item['to'];
    const sight = item['sight'];
    const hearing = item['hearing'];
    if (!isKey(from, MAX_PERSON) || !isKey(to, MAX_PERSON)) return fail('invalid');
    if (!personSet.has(from) || !personSet.has(to)) return fail('scope');
    if (from === to) return fail('invalid');
    if (typeof sight !== 'boolean') return fail('invalid');
    if (hearing !== 'none' && hearing !== 'partial' && hearing !== 'clear') return fail('invalid');
    const key = directionKey(from, to);
    if (seen.has(key)) return fail('invalid');
    seen.add(key);
    rows.push({ from, to, sight, hearing });
  }
  return { ok: true, value: rows };
}

/** 递归按键排序的稳定 JSON（数组顺序保留）；只用于把 entry 投影的每一个值都纳入签名。 */
function canonicalEntryJson(value: unknown): string {
  const seen = new WeakSet<object>();
  const walk = (input: unknown): unknown => {
    if (Array.isArray(input)) return input.map(walk);
    if (typeof input === 'object' && input !== null) {
      if (seen.has(input)) return '[circular]';
      seen.add(input);
      const record = input as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(record).sort()) out[key] = walk(record[key]);
      return out;
    }
    return input;
  };
  return JSON.stringify(walk(value)) ?? '';
}

/**
 * 场景签名：版线、截止、地点、人序、可达上限、逐人 Life 与其余材料。
 * 只为发现「同一次授权内输入被换」；字段规范化后比较，reach/lives 与顺序无关。
 * 新入场路线的 scene.entry（按人入场前生活、同一 asOf、reach）整体纳入，任何一处漂移都判 stale。
 */
function sceneSignature(scene: BoundScene): string {
  const exchange = scene.request.exchange;
  const reach = exchange.reach.map(row => [row.from, row.to, row.sight ? '1' : '0', row.hearing].join('\u0001'))
    .sort().join('\u0002');
  const lives = scene.lives.map(life => [
    life.holder, String(life.through), editionSignature(life.edition), life.place ?? '\u0003',
    life.entries.map(entry => [String(entry.at), entry.id, entry.kind, entry.text].join('\u0004')).join('\u0005'),
  ].join('\u0006')).sort().join('\u0007');
  let rest = '';
  try {
    rest = JSON.stringify([
      scene.request.atlas, scene.request.past, scene.request.author, scene.request.cast, scene.writer,
    ]);
  } catch {
    rest = '';
  }
  let entrySig = '';
  try {
    entrySig = scene.entry === undefined ? '\u0000none' : canonicalEntryJson(scene.entry);
  } catch {
    entrySig = '\u0000unserializable';
  }
  return [
    editionSignature(exchange.edition), String(exchange.through), exchange.place, exchange.people.join('\u0008'),
    reach, lives, String(exchange.candidates.length), String(exchange.chosen.length),
    String(exchange.deliveries.length), rest, entrySig,
  ].join('\u0009');
}

/**
 * 真正的无前章 book：恰好两个键、opening 标记准确、carry 为空数组。
 * 任何多键/少键/非空 carry/伪标记都不算，交给普通 CurrentBook 旧校验去拒绝。
 */
function isOpeningBook(raw: unknown): raw is EntryOpeningBook {
  if (!isRecord(raw)) return false;
  const keys = Object.keys(raw);
  if (keys.length !== 2 || !keys.includes('opening') || !keys.includes('carry')) return false;
  if (raw['opening'] !== 'entry-no-chapter') return false;
  const carry = raw['carry'];
  return Array.isArray(carry) && carry.length === 0;
}

/** 首章无前章 book 的专属签名；不调 selectedSignature，也不与任何 CurrentBook 签名同形。 */
const OPENING_BOOK_SIGNATURE = '\u0000entry-no-chapter\u0000';

function bookSignature(raw: unknown): string {
  if (isOpeningBook(raw)) return OPENING_BOOK_SIGNATURE;
  const book = raw as CurrentBook;
  if (!isRecord(book)) throw new Error('bad book');
  const selected = selectedSignature(book.selected);
  if (selected === undefined) throw new Error('bad selected');
  const pin = book.pin === null ? '\u0001' : `${book.pin.world}\u0002${book.pin.anchors}`;
  const carry = book.carry.map(item => [
    item.holder, item.kind, item.fragment, String(item.offset), item.recognizedFrom ?? '\u0003',
  ].join('\u0004')).join('\u0005');
  return [selected, pin, carry].join('\u0006');
}

/** 第一拍真实候选（只留可公开字段的映射所需内容；绝不保留 privateNote）。 */
interface BeatCandidate {
  readonly ref: string;
  readonly actor: string;
  readonly outcome: 'speak' | 'act' | 'propose';
  readonly text: string;
  readonly actionText?: string;
}

/** 已通过 Forward 校验、待交给 nextRequests 的一条转送。basis 只在此内部生成。 */
interface PlannedDelivery {
  readonly ref: string;
  readonly from: string;
  readonly to: string;
  readonly channel: 'heard' | 'half_heard' | 'saw';
  readonly fragment: string;
  readonly recognized: boolean;
  readonly recognizedFrom?: string;
  readonly basis: string;
}

/** 第二拍真实派发后，为每条转送记下接收者是否被核实实收。 */
interface DeliveryStanding extends PlannedDelivery {
  readonly received: boolean;
}

interface RecordedRequest {
  readonly actor: string;
  readonly prompt: string;
  readonly promptMatches: boolean;
  readonly perceived: readonly {
    readonly channel: string;
    readonly fragment: string;
    readonly recognizedFrom?: string;
  }[];
}

interface Prepared {
  readonly access: BeatAccess;
  readonly book: BeatBook;
  readonly scene: BoundScene;
  /** 仅普通 CurrentBook：选定章；opening（无前章）时为 undefined。 */
  readonly selected: Selected | undefined;
  readonly opening: boolean;
  readonly edition: Edition;
  readonly through: number;
  readonly place: string;
  readonly people: readonly string[];
  readonly reach: readonly StageReach[];
  readonly reachByDirection: ReadonlyMap<string, StageReach>;
  readonly exchange0: Exchange;
  readonly lives: readonly Life[];
  readonly entryLives: ReadonlyMap<string, EntryActorLife> | undefined;
  readonly timeoutMs: number;
  readonly bookSig: string;
  readonly sceneSig: string;
}

/**
 * 校验并冻结本次 BeatAccess 的数据面（不调用任何端口函数）。
 * 只信本函数核过的副本：之后所有派发/比较都用这份副本，调用方改原对象不会偷换。
 */
function prepare(access: BeatAccess): Result<Prepared> {
  const raw: unknown = access;
  if (!isRecord(raw)) return fail('invalid');
  if (typeof raw['verify'] !== 'function' || typeof raw['issue'] !== 'function') return fail('invalid');
  const runtime = raw['runtime'];
  if (!isRecord(runtime) || typeof runtime['preflight'] !== 'function' || typeof runtime['run'] !== 'function') {
    return fail('invalid');
  }
  const signal = raw['signal'];
  if (!isRecord(signal) || typeof signal['aborted'] !== 'boolean'
    || typeof signal['addEventListener'] !== 'function' || typeof signal['removeEventListener'] !== 'function') {
    return fail('invalid');
  }
  const timeoutRaw = raw['timeoutMs'];
  if (typeof timeoutRaw !== 'number' || !Number.isSafeInteger(timeoutRaw) || timeoutRaw <= 0) return fail('invalid');
  if (timeoutRaw > MAX_TIMEOUT_MS) return fail('limit');

  let bookRaw: unknown;
  let sceneRaw: unknown;
  try {
    bookRaw = structuredClone(raw['book']);
    sceneRaw = structuredClone(raw['scene']);
  } catch {
    return fail('invalid');
  }
  if (!isRecord(bookRaw) || !isRecord(sceneRaw)) return fail('invalid');

  // R1-5：首章入场试演可以真正无前章 —— book 只有 { opening:'entry-no-chapter', carry:[] }。
  // 普通 CurrentBook 的旧校验（selected/pin/carry）一字不放宽；opening 的 edition 从 exchange 取。
  const openingBook = Object.hasOwn(bookRaw, 'opening');
  let selected: Selected | undefined;
  let edition: Edition | undefined;
  let pin: CurrentBook['pin'] = null;
  const carry: Carry[] = [];
  if (openingBook) {
    if (!isOpeningBook(bookRaw)) return fail('invalid');
  } else {
    selected = readSelected(bookRaw['selected']);
    if (selected === undefined) return fail('invalid');
    edition = selected.chapter.edition;

    const rawPin = bookRaw['pin'];
    if (rawPin === null) {
      pin = null;
    } else if (isRecord(rawPin) && isKey(rawPin['world'], MAX_EDITION) && isKey(rawPin['anchors'], MAX_EDITION)) {
      pin = { world: rawPin['world'], anchors: rawPin['anchors'] };
    } else {
      return fail('invalid');
    }

    const rawCarry = bookRaw['carry'];
    if (!Array.isArray(rawCarry)) return fail('invalid');
    if (rawCarry.length > MAX_CARRY) return fail('limit');
    for (const item of rawCarry as unknown[]) {
      if (!isRecord(item)) return fail('invalid');
      const holder = item['holder'];
      const kind = item['kind'];
      const fragment = item['fragment'];
      const offset = item['offset'];
      const recognizedFrom = item['recognizedFrom'];
      if (!isKey(holder, MAX_PERSON)) return fail('invalid');
      if (typeof kind !== 'string' || !CARRY_KINDS.includes(kind as Carry['kind'])) return fail('invalid');
      if (!isFree(fragment, MAX_CARRY_TEXT)) return fail('invalid');
      if (!isSafeInt(offset)) return fail('invalid');
      if (recognizedFrom !== undefined && (typeof recognizedFrom !== 'string' || !isKey(recognizedFrom, MAX_PERSON))) {
        return fail('invalid');
      }
      if (recognizedFrom !== undefined && (recognizedFrom === holder || (kind !== 'heard' && kind !== 'saw'))) {
        return fail('invalid');
      }
      if (fragment.length > MAX_FRAGMENT) return fail('limit');
      // 有锚的上一章片段必须真的在本次选定正文的 offset 上；否则是版/稿漂移。
      if (offset + fragment.length > selected.chapter.text.length) return fail('scope');
      if (selected.chapter.text.slice(offset, offset + fragment.length) !== fragment) return fail('scope');
      carry.push({
        holder, kind: kind as Carry['kind'], fragment, offset,
        ...(recognizedFrom === undefined ? {} : { recognizedFrom }),
      });
    }
  }

  const request = sceneRaw['request'];
  if (!isRecord(request)) return fail('invalid');
  const atlas = request['atlas'];
  const past = request['past'];
  const author = request['author'];
  const exchange = request['exchange'];
  if (!isRecord(atlas) || !isRecord(past) || !isRecord(author) || !isRecord(exchange)) return fail('invalid');
  if (!Array.isArray(request['cast'])) return fail('invalid');
  if (!isRecord(sceneRaw['writer'])) return fail('invalid');
  if (!Array.isArray(sceneRaw['lives'])) return fail('invalid');

  const atlasEdition = readEdition(atlas['edition']);
  const pastEdition = readEdition(past['edition']);
  const authorEdition = readEdition(author['edition']);
  const exchangeEdition = readEdition(exchange['edition']);
  if (atlasEdition === undefined || pastEdition === undefined || authorEdition === undefined
    || exchangeEdition === undefined) return fail('invalid');
  // opening 没有 selected 可依：edition 取 exchange.edition，但仍要求四份 edition 完全相同。
  if (openingBook) edition = exchangeEdition;
  if (edition === undefined) return fail('invalid');
  for (const other of [atlasEdition, pastEdition, authorEdition, exchangeEdition]) {
    if (!sameEdition(other, edition)) return fail('scope');
  }
  const book: BeatBook = openingBook
    ? { opening: 'entry-no-chapter', carry: [] }
    : { selected: selected as Selected, pin, carry };

  const pastThrough = past['through'];
  const exchangeThrough = exchange['through'];
  if (!isSafeInt(pastThrough) || !isSafeInt(exchangeThrough)) return fail('invalid');
  if (pastThrough !== exchangeThrough) return fail('conflict');

  const rawPeople = exchange['people'];
  if (!Array.isArray(rawPeople) || rawPeople.length === 0) return fail('invalid');
  if (rawPeople.length > MAX_PEOPLE) return fail('limit');
  const people: string[] = [];
  const personSet = new Set<string>();
  for (const item of rawPeople as unknown[]) {
    if (!isKey(item, MAX_PERSON)) return fail('invalid');
    if (personSet.has(item)) return fail('invalid');
    personSet.add(item);
    people.push(item);
  }

  const place = exchange['place'];
  if (!isKey(place, MAX_PLACE)) return fail('invalid');

  const reachRead = readReach(exchange['reach'], people);
  if (!reachRead.ok) return reachRead;
  const reach = reachRead.value;
  const reachByDirection = new Map<string, StageReach>();
  for (const row of reach) reachByDirection.set(directionKey(row.from, row.to), row);

  // 新入场路线：scene.entry 可选；有则做最小形状/一致性校验，其内容同时进入 sceneSignature 防漂移。
  // 旧无 entry 的场景保持原路径，一个字段也不多要。
  const rawEntry: unknown = sceneRaw['entry'];
  let entryLives: ReadonlyMap<string, EntryActorLife> | undefined;
  if (rawEntry !== undefined) {
    entryLives = validateEntryProjection(rawEntry, people, reachByDirection);
    if (entryLives === undefined) return fail('invalid');
  }

  // 第一拍必须从干净场景起：旧候选/选择/投递不能冒充本拍事实。
  if (!Array.isArray(exchange['candidates']) || !Array.isArray(exchange['chosen'])
    || !Array.isArray(exchange['deliveries'])) return fail('invalid');
  if (exchange['candidates'].length !== 0 || exchange['chosen'].length !== 0
    || exchange['deliveries'].length !== 0) return fail('blocked');

  const rawLives = sceneRaw['lives'];
  if (rawLives.length !== people.length) return fail('scope');
  const seenHolders = new Set<string>();
  for (const rawLife of rawLives as unknown[]) {
    if (!isRecord(rawLife)) return fail('invalid');
    const holder = rawLife['holder'];
    if (!isKey(holder, MAX_PERSON)) return fail('invalid');
    if (!personSet.has(holder)) return fail('scope');
    if (seenHolders.has(holder)) return fail('scope');
    seenHolders.add(holder);
    const lifeEdition = readEdition(rawLife['edition']);
    if (lifeEdition === undefined) return fail('invalid');
    if (!sameEdition(lifeEdition, edition)) return fail('scope');
    const lifeThrough = rawLife['through'];
    if (!isSafeInt(lifeThrough)) return fail('invalid');
    if (lifeThrough !== pastThrough) return fail('scope');
    const lifePlace = rawLife['place'];
    if (lifePlace !== null && typeof lifePlace !== 'string') return fail('invalid');
    if (lifePlace !== place) return fail('scope');
    if (!Array.isArray(rawLife['entries'])) return fail('invalid');
  }
  if (seenHolders.size !== people.length) return fail('scope');
  for (const person of people) if (!seenHolders.has(person)) return fail('scope');

  const scene = sceneRaw as unknown as BoundScene;
  const exchange0: Exchange = {
    edition: { ...edition },
    through: pastThrough,
    place,
    people: [...people],
    reach: reach.map(row => ({ ...row })),
    candidates: [],
    chosen: [],
    deliveries: [],
  };
  const lives = scene.lives;

  let sceneSig: string;
  try {
    sceneSig = sceneSignature(scene);
  } catch {
    return fail('invalid');
  }
  const bookSig = bookSignature(book);

  return {
    ok: true,
    value: {
      access,
      book,
      scene,
      selected,
      opening: openingBook,
      edition,
      through: pastThrough,
      place,
      people,
      reach,
      reachByDirection,
      exchange0,
      lives,
      entryLives,
      timeoutMs: timeoutRaw,
      bookSig,
      sceneSig,
    },
  };
}

/** 把 BeatRow 折成主笔可见行：只有契约白名单字段，privateNote/evidence/内部依据全部丢弃。 */
function visibleRow(row: BeatRow): VisibleRow {
  const candidate = row.candidate;
  if (row.state === 'candidate' && candidate !== undefined && candidate.outcome !== 'silent') {
    return {
      actor: row.holder,
      state: 'candidate',
      ref: candidate.candidateId,
      outcome: candidate.outcome,
      text: candidate.text,
      ...(candidate.actionText === undefined ? {} : { actionText: candidate.actionText }),
    };
  }
  if (row.state === 'candidate' && candidate?.outcome === 'silent') return { actor: row.holder, state: 'silent' };
  return { actor: row.holder, state: row.state === 'candidate' ? 'failed' : row.state };
}

/** 从真实候选行折出本场内部记录（不保留 privateNote）。 */
function beatCandidate(row: BeatRow): BeatCandidate | undefined {
  if (row.state !== 'candidate') return undefined;
  const candidate = row.candidate;
  if (candidate === undefined || candidate.outcome === 'silent') return undefined;
  if (candidate.actor !== row.holder) return undefined;
  return {
    ref: candidate.candidateId,
    actor: candidate.actor,
    outcome: candidate.outcome,
    text: candidate.text,
    ...(candidate.actionText === undefined ? {} : { actionText: candidate.actionText }),
  };
}

/** 内部 basis 由本次候选的 actor 与 reach 上限生成；Forward 不接受调用方 basis。 */
function makeBasis(channel: PlannedDelivery['channel'], from: string, to: string, reach: StageReach): string {
  return `本拍上限：${from}→${to} ${channel}（sight=${reach.sight ? 'true' : 'false'}，hearing=${reach.hearing}）`;
}

interface Plan {
  readonly selected: readonly string[];
  readonly deliveries: readonly PlannedDelivery[];
}

/**
 * 校验第二拍的 selected 与 Forward。
 * - selected 只接受第一拍真实候选的 ref，去重、有界；
 * - Forward 逐条核：ref 已选且是本人 speak/act 外显、to 在场、方向可达、片段连续、
 *   recognized 仅直接 heard/saw 且来源就是候选本人；half_heard 不得补全/认源；
 * - 同一候选对同一接收者的 speech/action 各最多一条；额外键（如 basis）一律拒绝。
 */
function planNext(
  selectedRaw: readonly string[],
  deliveriesRaw: readonly Forward[],
  first: ReadonlyMap<string, BeatCandidate>,
  people: readonly string[],
  reachByDirection: ReadonlyMap<string, StageReach>,
): Result<Plan> {
  const selectedUnknown: unknown = selectedRaw;
  if (!Array.isArray(selectedUnknown)) return fail('invalid');
  if (selectedUnknown.length > MAX_SELECTED) return fail('limit');
  const selected: string[] = [];
  const selectedSet = new Set<string>();
  for (const item of selectedUnknown as unknown[]) {
    if (typeof item !== 'string' || !isKey(item, MAX_REF)) return fail('invalid');
    if (selectedSet.has(item)) return fail('invalid');
    if (!first.has(item)) return fail('blocked');
    selectedSet.add(item);
    selected.push(item);
  }

  const rawDeliveries: unknown = deliveriesRaw;
  if (!Array.isArray(rawDeliveries)) return fail('invalid');
  if (rawDeliveries.length > MAX_DELIVERIES) return fail('limit');
  const personSet = new Set(people);
  const planned: PlannedDelivery[] = [];
  const routes = new Set<string>();
  for (const item of rawDeliveries as unknown[]) {
    if (!isRecord(item)) return fail('invalid');
    for (const key of Object.keys(item)) {
      if (!(FORWARD_KEYS as readonly string[]).includes(key)) return fail('invalid');
    }
    const ref = item['ref'];
    const to = item['to'];
    const channel = item['channel'];
    const fragment = item['fragment'];
    const recognizedRaw = item['recognized'];
    if (typeof ref !== 'string' || !isKey(ref, MAX_REF)) return fail('invalid');
    if (typeof to !== 'string' || !isKey(to, MAX_PERSON)) return fail('invalid');
    if (recognizedRaw !== undefined && typeof recognizedRaw !== 'boolean') return fail('invalid');
    if (channel !== 'heard' && channel !== 'half_heard' && channel !== 'saw') return fail('blocked');
    if (!isFree(fragment, MAX_FRAGMENT)) return fail('invalid');
    const source = first.get(ref);
    if (source === undefined) return fail('blocked');
    if (!selectedSet.has(ref)) return fail('blocked');
    if (!personSet.has(to)) return fail('scope');
    if (source.outcome !== 'speak' && source.outcome !== 'act') return fail('blocked');
    const reach = reachByDirection.get(directionKey(source.actor, to));
    if (reach === undefined) return fail('blocked');
    const recognized = recognizedRaw === true;
    let recognizedFrom: string | undefined;
    if (channel === 'heard') {
      if (source.outcome !== 'speak') return fail('blocked');
      if (reach.hearing !== 'clear') return fail('blocked');
      if (fragment !== source.text) return fail('invalid');
      if (recognized) recognizedFrom = source.actor;
    } else if (channel === 'half_heard') {
      if (source.outcome !== 'speak') return fail('blocked');
      if (reach.hearing !== 'partial' && reach.hearing !== 'clear') return fail('blocked');
      // 半听只能是非空、真连续、且确实少于一整句的片段；匿名不补来源。
      if (fragment.length >= source.text.length || !source.text.includes(fragment)) return fail('invalid');
      if (recognized) return fail('blocked');
    } else {
      const action = source.outcome === 'act' ? source.text : source.actionText;
      if (action === undefined) return fail('blocked');
      if (reach.sight !== true) return fail('blocked');
      if (!action.includes(fragment)) return fail('invalid');
      if (recognized) recognizedFrom = source.actor;
    }
    const route = channel === 'saw' ? 'action' : 'speech';
    const routeKey = `${ref}\u0000${to}\u0000${route}`;
    if (routes.has(routeKey)) return fail('invalid');
    routes.add(routeKey);
    const basis = makeBasis(channel, source.actor, to, reach);
    if (!isFree(basis, MAX_BASIS)) return fail('invalid');
    planned.push({
      ref,
      from: source.actor,
      to,
      channel,
      fragment,
      recognized,
      ...(recognizedFrom === undefined ? {} : { recognizedFrom }),
      basis,
    });
  }
  return { ok: true, value: { selected, deliveries: planned } };
}

/* ------------------------------------------------------------------ */
/* R1-3 明确场面变化：校验 changes 并构造第二拍 EntryAftermath           */
/* ------------------------------------------------------------------ */

type DoingChange =
  | { readonly explicit: false }
  | { readonly explicit: true; readonly text: string | null };

interface NormalizedChange {
  readonly ref: string;
  readonly actor: string;
  readonly location: string;
  /** 本次 changes 是否显式给出 location（显式给同地也要做保留冲突检查）。 */
  readonly locationGiven: boolean;
  readonly doing: DoingChange;
  readonly noticedBy: readonly string[];
  readonly reach?: readonly StageReach[];
}

/**
 * 校验 next 的 changes（仅 entry 路线）：返回归一后的变化或安全错误码（invalid/blocked/conflict）。
 * - ref 必须已选且是第一拍真实候选；actor 必须与该候选一致；候选必须是 act 或带非空 actionText 的 speak；
 * - 同一 actor 至多一条；location 合法（同 place 口径）；doing 为 string|null（trim 空白按 null）；
 * - noticedBy 省略 = 无人（仅 actor 自己知道自己的变化）；给了就必须人人都在同次 deliveries 里
 *   saw 过该 ref，并且收到的是完整动作（act=text；带动作 speak=actionText）且已认源（recognizedFrom=actor）；
 *   R2：漏认源/只看见片段/只听见的都不算“注意到”，fail-closed 拒绝；
 * - reach 复用 readReach 的严格行校验；覆盖语义在 buildEntryAftermath 里应用。
 */
function readChanges(
  raw: unknown,
  selected: readonly string[],
  first: ReadonlyMap<string, BeatCandidate>,
  deliveries: readonly PlannedDelivery[],
  people: readonly string[],
  place: string,
  space?: Full04bSpaceSnapshot,
): Result<readonly NormalizedChange[]> {
  if (!Array.isArray(raw)) return fail('invalid');
  if (raw.length > MAX_PEOPLE) return fail('invalid');
  const selectedSet = new Set(selected);
  const personSet = new Set(people);
  const allowed = ['ref', 'actor', 'location', 'doing', 'noticedBy', 'reach'];
  const seenActors = new Set<string>();
  const changes: NormalizedChange[] = [];
  for (const itemRaw of raw as unknown[]) {
    if (!isRecord(itemRaw)) return fail('invalid');
    for (const key of Object.keys(itemRaw)) if (!allowed.includes(key)) return fail('invalid');

    const ref = itemRaw['ref'];
    const actor = itemRaw['actor'];
    if (typeof ref !== 'string' || !isKey(ref, MAX_REF)) return fail('invalid');
    if (typeof actor !== 'string' || !isKey(actor, MAX_PERSON)) return fail('invalid');
    if (!personSet.has(actor)) return fail('invalid');
    if (!selectedSet.has(ref)) return fail('blocked');
    const candidate = first.get(ref);
    if (candidate === undefined) return fail('blocked');
    if (candidate.actor !== actor) return fail('blocked');
    if (seenActors.has(actor)) return fail('conflict');
    // 只有明确的动作候选（act），或同刻带非空外显动作的 speak 才能改变处境；propose/silent/纯说不行。
    const action = candidate.outcome === 'act'
      ? candidate.text
      : (candidate.outcome === 'speak' ? candidate.actionText : undefined);
    if (action === undefined || action.length === 0) return fail('blocked');

    const start = space?.at[actor] ?? place;
    let location = start;
    let locationGiven = false;
    if (itemRaw['location'] !== undefined) {
      if (!isKey(itemRaw['location'], MAX_PLACE)) return fail('invalid');
      location = itemRaw['location'];
      if (space && !full04bCanMove(space, start, location)) return fail('blocked');
      locationGiven = true;
    }

    let doing: DoingChange = { explicit: false };
    if (Object.hasOwn(itemRaw, 'doing') && itemRaw['doing'] !== undefined) {
      const value = itemRaw['doing'];
      if (value === null) {
        doing = { explicit: true, text: null };
      } else if (typeof value === 'string') {
        if (value.length > MAX_CHANGE_DOING) return fail('invalid');
        if (value.trim().length === 0) doing = { explicit: true, text: null };
        else if (!isFree(value, MAX_CHANGE_DOING)) return fail('invalid');
        else doing = { explicit: true, text: value };
      } else {
        return fail('invalid');
      }
    }

    // 该 ref 本次实际收到 saw 转送的接收者（按 deliveries 输入顺序、去重）。
    const sawRecipients: string[] = [];
    // R2：只有“看全 + 认出”的 saw 接收者，才可能被显式 noticedBy 通知。
    const noticedEligible = new Set<string>();
    for (const delivery of deliveries) {
      if (delivery.ref !== ref || delivery.channel !== 'saw') continue;
      if (!sawRecipients.includes(delivery.to)) sawRecipients.push(delivery.to);
      if (delivery.fragment === action && delivery.recognizedFrom === actor) noticedEligible.add(delivery.to);
    }
    let noticedBy: readonly string[];
    if (itemRaw['noticedBy'] === undefined) {
      // R2-1：省略 noticedBy 不再自动通知任何 saw 接收者；仅 actor 自己记自己的变化。
      noticedBy = [];
    } else {
      const rawNoticed = itemRaw['noticedBy'];
      if (!Array.isArray(rawNoticed) || rawNoticed.length > people.length) return fail('invalid');
      const picked: string[] = [];
      const seen = new Set<string>();
      for (const name of rawNoticed as unknown[]) {
        if (typeof name !== 'string' || !isKey(name, MAX_PERSON)) return fail('invalid');
        if (!personSet.has(name) || name === actor) return fail('invalid');
        if (seen.has(name)) return fail('invalid');
        seen.add(name);
        picked.push(name);
      }
      for (const name of picked) if (!sawRecipients.includes(name)) return fail('blocked');
      for (const name of picked) if (!noticedEligible.has(name)) return fail('blocked');
      noticedBy = picked;
    }

    let reach: readonly StageReach[] | undefined;
    if (itemRaw['reach'] !== undefined) {
      const reachRead = readReach(itemRaw['reach'], people);
      if (!reachRead.ok) return fail('invalid');
      reach = reachRead.value;
    }

    seenActors.add(actor);
    changes.push({ ref, actor, location, locationGiven, doing, noticedBy, ...(reach === undefined ? {} : { reach }) });
  }
  return { ok: true, value: changes };
}

/** 某位收件人在本拍可用的保留文本依据（已归一）：本人已选外显 text/actionText + 投给本人的 delivery 片段。 */
function reservedBasisFor(
  person: string,
  first: ReadonlyMap<string, BeatCandidate>,
  selected: readonly string[],
  deliveries: readonly PlannedDelivery[],
): string[] {
  const basis: string[] = [];
  for (const ref of selected) {
    const candidate = first.get(ref);
    if (candidate === undefined || candidate.actor !== person) continue;
    if (candidate.outcome !== 'speak' && candidate.outcome !== 'act') continue;
    basis.push(candidate.text);
    if (candidate.actionText !== undefined) basis.push(candidate.actionText);
  }
  for (const delivery of deliveries) {
    if (delivery.to === person) basis.push(delivery.fragment);
  }
  return basis.map(item => normalizeForReserved(item));
}

/**
 * R2-3 / R3-2：第二拍 changes 的显式 doing/location 与作者 reserved 直接冲突时拒绝整条 next。
 * - 口径完全复用首拍 `entryReservedConflict` 的归一/相等/≥4 码点包含规则；
 * - doing 省略或 null/空白 不检查；location 仅显式给出时检查（含与 place 同文）；
 * - 变更者本人的合法依据只取自己在第一拍已选候选的 text/actionText，以及本次 deliveries
 *   实际投给本人的已核 fragment；冲突文本已被依据文本涵盖则不算新增泄露；
 * - R3-2：显式 location 命中 reserved 且列了 noticedBy 时，被列的每位收件人也要各自有独立明确依据
 *   （同一口径，按收件人本人算：本人本拍已选外显 text/actionText + 本次明确投给本人的 delivery.fragment）。
 *   变更者本人的依据不自动借给观察者，仅被列入 noticedBy 不算依据；任一无依据者即拒绝整条 next；
 * - 不用中文关键词，也不拿别人的外显/未转送内容当依据；location 被拒也连 from/to 一起阻断。
 */
function reservedChangeConflict(
  changes: readonly NormalizedChange[],
  first: ReadonlyMap<string, BeatCandidate>,
  selected: readonly string[],
  deliveries: readonly PlannedDelivery[],
  reserved: readonly string[],
): boolean {
  if (!Array.isArray(reserved) || reserved.length === 0) return false;
  const usable = reserved.filter((item): item is string => typeof item === 'string');
  if (usable.length === 0) return false;
  for (const change of changes) {
    const probes: string[] = [];
    if (change.locationGiven) probes.push(change.location);
    if (change.doing.explicit && change.doing.text !== null) probes.push(change.doing.text);
    if (probes.length === 0) continue;

    // R2 规则原样：变更者本人的已选外显与投给本人的 delivery 片段可涵盖冲突文本。
    const ownBasis = reservedBasisFor(change.actor, first, selected, deliveries);

    for (const probe of probes) {
      if (!entryReservedTextConflict(probe, usable)) continue;
      const normalizedProbe = normalizeForReserved(probe);
      if (normalizedProbe.length === 0) continue;
      if (ownBasis.some(item => item.includes(normalizedProbe))) continue;
      return true;
    }

    // R3-2：显式 location 命中 reserved 且通知了 noticedBy 时，逐收件人核各自的独立明确依据。
    // 只看该收件人本人已选外显（text/actionText）与本次明确投给本人的 delivery.fragment；
    // 变更者本人的依据不外借，仅被列入 noticedBy 不构成依据。任一人缺依据即拒绝整条 next。
    if (!change.locationGiven || change.noticedBy.length === 0) continue;
    if (!entryReservedTextConflict(change.location, usable)) continue;
    const normalizedLocation = normalizeForReserved(change.location);
    if (normalizedLocation.length === 0) continue;
    for (const observer of change.noticedBy) {
      if (observer === change.actor) continue;
      const observerBasis = reservedBasisFor(observer, first, selected, deliveries);
      if (!observerBasis.some(item => item.includes(normalizedLocation))) return true;
    }
  }
  return false;
}

/**
 * 由已校验的 changes 构造第二拍处境（纯函数）：
 * - locations：初始全员 place，按 changes 更新；
 * - present：默认=变化前 reach 的 sight 结果；变化 actor 按新位置 + 变化后 reach 重算本人所见；
 *   noticedBy 者按 actor 新位置与变化后 sight 增删 actor；未注意者保持原 present（不补全）；
 * - currentDoing：仅被 change 的 actor（显式 doing 优先；省略且位置变→null；省略且位置未变→沿用非 unknown doing）；
 * - noticed：actor 自己 + noticedBy 者各记 {actor, from: 原位置, to: 新位置}；未注意者空；
 * - audible：变化后 reach 下该人**有根据认识其名**且能听见的人（people 顺序）。
 *   R2-1：物理 hearing 只是候选；名字只给变化前 sight 看见过、变化后 present、
 *   显式 noticed，或本次已核 recognizedFrom 来源的人。未识别者不因 partial 听声冒名；
 *   已认的门外之人照旧保留；
 * - baseReach=变化前 reach；reach=overlay 后的变化后 reach（未列方向沿用原值，新方向追加，people 顺序）。
 */
function buildEntryAftermath(
  changes: readonly NormalizedChange[],
  people: readonly string[],
  place: string,
  baseReach: readonly StageReach[],
  baseReachByDirection: ReadonlyMap<string, StageReach>,
  entryLives: ReadonlyMap<string, EntryActorLife>,
  deliveries: readonly PlannedDelivery[],
  space?: Full04bSpaceSnapshot,
): Result<EntryAftermath> {
  const locations: Record<string, string> = Object.create(null);
  for (const person of people) locations[person] = space?.at[person] ?? place;
  for (const change of changes) locations[change.actor] = change.location;

  // 变化后 reach：baseReach 逐行被 changes.reach 里同方向的合法行覆盖；新方向追加。
  const afterByDirection = new Map<string, StageReach>();
  let nextReach = baseReach;
  if (space) {
    // 消息转送只按变化前的可达。此处只重算下一拍，没注意到的人仍保留原来所见。
    const revised = full04bReachFromSpace({ ...space, at: locations }, people);
    if (!revised.ok) return fail('invalid');
    nextReach = revised.value;
  }
  for (const row of nextReach) afterByDirection.set(directionKey(row.from, row.to), { ...row });
  for (const change of changes) {
    for (const row of change.reach ?? []) {
      afterByDirection.set(directionKey(row.from, row.to), { ...row });
    }
  }
  const reach: StageReach[] = [];
  for (const from of people) {
    for (const to of people) {
      if (from === to) continue;
      const row = afterByDirection.get(directionKey(from, to));
      if (row !== undefined) reach.push({ ...row });
    }
  }

  const present: Record<string, string[]> = {};
  const noticed: Record<string, { actor: string; from: string; to: string }[]> = {};
  for (const person of people) {
    noticed[person] = [];
    present[person] = people.filter(other => other !== person
      && baseReachByDirection.get(directionKey(other, person))?.sight === true);
  }

  for (const change of changes) {
    const row = { actor: change.actor, from: space?.at[change.actor] ?? place, to: change.location };
    // actor 自己：知道自己的变化；所见按新位置 + 变化后 reach 重算。
    noticed[change.actor] = [...(noticed[change.actor] ?? []), row];
    present[change.actor] = people.filter(other => other !== change.actor
      && (space !== undefined || locations[other] === change.location)
      && afterByDirection.get(directionKey(other, change.actor))?.sight === true);
    // noticedBy 者：按 actor 新位置与变化后 sight 增删 actor；未注意者不动。
    for (const observer of change.noticedBy) {
      if (observer === change.actor) continue;
      noticed[observer] = [...(noticed[observer] ?? []), row];
      const visible = (space !== undefined || locations[observer] === change.location)
        && afterByDirection.get(directionKey(change.actor, observer))?.sight === true;
      const others = (present[observer] ?? []).filter(name => name !== change.actor);
      present[observer] = visible ? [...others, change.actor] : others;
    }
  }
  // present 统一按 people 顺序（并去重）。
  for (const person of people) {
    const keep = new Set(present[person] ?? []);
    present[person] = people.filter(name => keep.has(name));
  }

  const currentDoing: Record<string, string | null> = {};
  for (const change of changes) {
    if (change.doing.explicit) {
      currentDoing[change.actor] = change.doing.text;
    } else if (change.location !== (space?.at[change.actor] ?? place)) {
      currentDoing[change.actor] = null;
    } else {
      // 位置未改、显式 doing 省略：沿用该人 entryLife 的当前 doing（只取 basis !== 'unknown'）。
      const life = entryLives.get(change.actor);
      const active = life === undefined
        ? []
        : life.doing.filter(item => item.basis !== 'unknown' && item.text.length > 0);
      currentDoing[change.actor] = active.length === 0 ? null : active.map(item => item.text).join('；');
    }
  }

  // 本次已核认源的转送：接收者由此知道来源的姓名（heard 认源 / saw 认出）。
  // 只在“给本人的已核转送”里取：d.to=接收者，recognizedFrom=来源本人。
  const recognizedSources = new Set<string>();
  for (const delivery of deliveries) {
    if (delivery.recognizedFrom === undefined) continue;
    recognizedSources.add(directionKey(delivery.to, delivery.recognizedFrom));
  }

  const audible: Record<string, string[]> = {};
  for (const person of people) {
    const known = (other: string): boolean =>
      // 变化前已看见（baseReach 的 other→person sight）
      baseReachByDirection.get(directionKey(other, person))?.sight === true
      // 变化后现在就在本人眼前（present 已按变化后处境算过）
      || (present[person] ?? []).includes(other)
      // 显式注意到其变化（只有注意到的人才会有该行）
      || (noticed[person] ?? []).some(row => row.actor === other)
      // 本次已核 recognizedFrom 的来源
      || recognizedSources.has(directionKey(person, other));
    audible[person] = people.filter(other => other !== person
      && (afterByDirection.get(directionKey(other, person))?.hearing ?? 'none') !== 'none'
      && known(other));
  }

  return { ok: true, value: {
    locations, present, currentDoing, noticed, audible,
    baseReach: baseReach.map(row => ({ ...row })), reach,
  } };
}

function samePerception(
  item: { readonly channel: string; readonly fragment: string; readonly recognizedFrom?: string },
  delivery: PlannedDelivery,
): boolean {
  if (item.channel !== delivery.channel || item.fragment !== delivery.fragment) return false;
  return (item.recognizedFrom ?? undefined) === (delivery.recognizedFrom ?? undefined);
}

/**
 * 核实「实收」：只认第二拍里该接收者已核的 candidate/silent 行，且其真实请求的
 * prompt 与 packet.perceived 都确含这一条片段与认源状态（不含半听补名）。
 * 未核、失败、超时、取消与未真正调用都不算实收。
 */
function receivedBy(
  delivery: PlannedDelivery,
  rows: readonly BeatRow[],
  record: readonly RecordedRequest[],
): boolean {
  const row = rows.find(item => item.holder === delivery.to);
  if (row === undefined) return false;
  if (row.state !== 'candidate' && row.state !== 'silent') return false;
  const request = record.find(item => item.actor === delivery.to);
  if (request === undefined || !request.promptMatches) return false;
  if (!request.perceived.some(item => samePerception(item, delivery))) return false;
  let escaped: string;
  try {
    escaped = JSON.stringify(delivery.fragment).slice(1, -1);
  } catch {
    return false;
  }
  return request.prompt.includes(escaped);
}

export const openBeat: OpenBeat = (access) => {
  try {
    const prepared = prepare(access);
    if (!prepared.ok) return prepared;
    const p = prepared.value;

    let closed = false;
    let firstUsed = false;
    let nextUsed = false;
    let firstSucceeded = false;
    let nextSucceeded = false;
    let firstBeat: { readonly candidates: ReadonlyMap<string, BeatCandidate> } | null = null;
    let deliveriesForCarry: readonly DeliveryStanding[] = [];
    let retainableRefs: readonly string[] = [];
    /**
     * 本场派发事实累计器（跨两拍复用同一对象）：由 dispatchBeat 第 8 参逐 run 记账。
     * runtimeEntered 是本地进入运行端次数；hostStarted 才是已确认启动的宿主次数；
     * hostStartAttempts/hostStartUnknown 分别记启动尝试与未知；close 不清零。
     */
    const dispatchSink: MutableBeatDispatchFacts = {
      runtimeEntered: 0,
      hostStartAttempts: 0,
      hostStarted: 0,
      hostStartUnknown: 0,
    };
    /** 呈现用只读快照：派生成 hostSend（已知未启动=未发送，否则 unknown）与 billed=unknown。 */
    const dispatchFactsSnapshot = (): BeatDispatchFacts => {
      const view: BeatDispatchFacts = {
        runtimeEntered: dispatchSink.runtimeEntered,
        hostStartAttempts: dispatchSink.hostStartAttempts,
        hostStarted: dispatchSink.hostStarted,
        hostStartUnknown: dispatchSink.hostStartUnknown,
        hostSend: dispatchSink.hostStartAttempts === 0 && dispatchSink.hostStartUnknown === 0
          ? 'not-sent'
          : 'unknown',
        billed: 'unknown',
      };
      return Object.freeze(view);
    };

    const sessionAbort = new AbortController();
    const onAccessAbort = (): void => {
      try { sessionAbort.abort(); } catch { /* 只取消本场信号 */ }
    };
    if (p.access.signal.aborted) onAccessAbort();
    else p.access.signal.addEventListener('abort', onAccessAbort, { once: true });

    // 并行 verify 串行化，避免同一拍内 verify 重入；抛错按 false（未核）处理。
    let verifyTail: Promise<void> = Promise.resolve();
    const serialVerify = (): Promise<boolean> => {
      const next = verifyTail.then(async (): Promise<boolean> => {
        try { return (await p.access.verify()) === true; } catch { return false; }
      });
      verifyTail = next.then(() => undefined, () => undefined);
      return next;
    };

    const portOf = (): BeatPort => ({
      verify: serialVerify,
      issue: p.access.issue,
      signal: sessionAbort.signal,
      timeoutMs: p.timeoutMs,
    });

    /** 同步漂移复核：选定版（含正文）、pin、carry、scene 快照任何一处变了就 stale。 */
    const liveMatches = (): boolean => {
      try {
        const liveBook: unknown = p.access.book;
        if (!isRecord(liveBook)) return false;
        if (bookSignature(liveBook) !== p.bookSig) return false;
        const liveScene: unknown = p.access.scene;
        if (!isRecord(liveScene)) return false;
        if (sceneSignature(liveScene as unknown as BoundScene) !== p.sceneSig) return false;
        return true;
      } catch {
        return false;
      }
    };

    type Precheck = 'ok' | 'cancelled' | 'stale' | 'unavailable';
    /** 拍前/送达后复核：close、切版漂移、撤销与 verify 都在这里失效。 */
    const precheck = async (): Promise<Precheck> => {
      if (closed) return 'stale';
      if (sessionAbort.signal.aborted) return 'cancelled';
      if (!liveMatches()) return 'stale';
      let alive: boolean;
      try {
        alive = (await p.access.verify()) === true;
      } catch {
        return 'unavailable';
      }
      if (closed) return 'stale';
      if (sessionAbort.signal.aborted) return 'cancelled';
      if (!alive) return 'stale';
      if (!liveMatches()) return 'stale';
      return 'ok';
    };

    const cancelledRows = (): VisibleRow[] => p.people.map(actor => ({ actor, state: 'cancelled' as const }));

    const rowsMatchPeople = (rows: readonly BeatRow[]): boolean => {
      if (rows.length !== p.people.length) return false;
      for (let index = 0; index < rows.length; index += 1) {
        const row = rows[index];
        if (row === undefined || row.holder !== p.people[index]) return false;
      }
      return true;
    };

    /** 记录实际交给 runtime.run 的请求；绝不改写或复制给其它端口。 */
    const recordingRuntime = (record: RecordedRequest[]): ActorRuntimePort => ({
      preflight(input) {
        return p.access.runtime.preflight(input);
      },
      run(request) {
        let promptMatches = false;
        const perceived: { channel: string; fragment: string; recognizedFrom?: string }[] = [];
        try {
          promptMatches = request.prompt === actorPrompt(request.packet);
          for (const item of request.packet.perceived) {
            perceived.push({
              channel: item.channel,
              fragment: item.fragment,
              ...(item.recognizedFrom === undefined ? {} : { recognizedFrom: item.recognizedFrom }),
            });
          }
        } catch {
          promptMatches = false;
        }
        record.push({ actor: request.actor, prompt: request.prompt, promptMatches, perceived });
        return p.access.runtime.run(request);
      },
    });

    /** 把第二拍计划折成真实 Exchange：候选来自第一拍，chosen/deliveries 只走本拍已核。 */
    const buildSecondExchange = (plan: Plan, afterReach: readonly StageReach[]): Exchange => {
      const candidates: ActorCandidate[] = [];
      if (firstBeat !== null) {
        for (const candidate of firstBeat.candidates.values()) {
          candidates.push({
            candidateId: candidate.ref,
            actor: candidate.actor,
            outcome: candidate.outcome,
            text: candidate.text,
            ...(candidate.actionText === undefined ? {} : { actionText: candidate.actionText }),
          });
        }
      }
      const deliveries: StageDelivery[] = plan.deliveries.map(delivery => ({
        fromCandidateId: delivery.ref,
        toHolder: delivery.to,
        fragment: delivery.fragment,
        basis: delivery.basis,
        channel: delivery.channel,
        ...(delivery.recognizedFrom === undefined ? {} : { recognizedFrom: delivery.recognizedFrom }),
      }));
      return {
        edition: { ...p.edition },
        through: p.through,
        place: p.place,
        people: [...p.people],
        reach: afterReach.map(row => ({ ...row })),
        candidates,
        chosen: [...plan.selected],
        deliveries,
      };
    };

    /** 拍结束后的公共收尾：closed → stale；非取消时再核 verify/快照。 */
    const settleAfterDispatch = async (): Promise<'ok' | 'cancelled' | 'stale' | 'unavailable'> => {
      if (closed) return 'stale';
      if (sessionAbort.signal.aborted) return 'cancelled';
      const post = await precheck();
      return post;
    };

    const first = async (): Promise<Result<Rehearsal>> => {
      try {
        if (closed) return fail('stale');
        if (firstUsed) return fail('blocked');
        firstUsed = true;
        const pre = await precheck();
        if (pre === 'cancelled') return { ok: true, value: { rows: cancelledRows(), retainable: [] } };
        if (pre === 'unavailable') return fail('unavailable');
        if (pre !== 'ok') return fail('stale');
        if (closed) return fail('stale');

        const record: RecordedRequest[] = [];
        // 第 7 参是 aftermath（首拍没有）；第 8 参才是本场共享的派发事实累计器。
        const dispatched: Result<readonly BeatRow[]> | undefined = await dispatchBeat(
          p.exchange0,
          p.lives,
          recordingRuntime(record),
          portOf(),
          p.book.carry,
          p.scene.entry,
          undefined,
          dispatchSink,
        );
        if (dispatched === undefined) return fail('unavailable');
        if (closed) return fail('stale');
        if (!dispatched.ok) return fail(dispatched.code);
        const settle = await settleAfterDispatch();
        if (settle === 'stale' || settle === 'unavailable') return fail(settle);
        if (closed) return fail('stale');
        const rows = dispatched.value;
        if (!rowsMatchPeople(rows)) return fail('conflict');

        const candidates = new Map<string, BeatCandidate>();
        for (const row of rows) {
          const candidate = beatCandidate(row);
          if (candidate !== undefined) candidates.set(candidate.ref, candidate);
        }
        firstBeat = { candidates };
        firstSucceeded = true;
        return { ok: true, value: { rows: rows.map(visibleRow), retainable: [] } };
      } catch {
        return fail('unavailable');
      }
    };

    const next = async (
      selected: readonly string[],
      deliveries: readonly Forward[],
      changes?: readonly EntryChangeInput[],
    ): Promise<Result<Rehearsal>> => {
      try {
        if (closed) return fail('stale');
        if (nextUsed) return fail('blocked');
        if (!firstSucceeded || firstBeat === null) return fail('blocked');
        nextUsed = true;
        const planned = planNext(selected, deliveries, firstBeat.candidates, p.people, p.reachByDirection);
        if (!planned.ok) return fail(planned.code);
        const plan = planned.value;

        // R1-3：planNext 已用变化前 reach 校验第一拍转送；此处再校验 changes 并构造变化后处境。
        // 非法 changes 不派第二拍；nextUsed 已置位，本场不能重抽。
        let aftermath: EntryAftermath | undefined;
        let afterReach: readonly StageReach[] = p.reach;
        // changes 缺省或 [] = 没声明任何变化：走与旧路径逐字段一致的路线（不构造 aftermath）。
        if (changes !== undefined && (!Array.isArray(changes) || changes.length > 0)) {
          if (p.scene.entry === undefined || p.entryLives === undefined) return fail('blocked');
          const changed = readChanges(changes, plan.selected, firstBeat.candidates, plan.deliveries, p.people, p.place, p.scene.entry.space);
          if (!changed.ok) return fail(changed.code);
          // R2-3 / R3-2：显式 doing/location 与作者保留事项直接冲突且无合法依据，或 location 命中
          // reserved 却要转给缺独立明确依据的 noticedBy 收件人时，整条 next 拒绝；
          // 此刻尚未预检/派发，零新增；只回安全 code（conflict），不回显 reserved 原文。
          if (reservedChangeConflict(
            changed.value, firstBeat.candidates, plan.selected, plan.deliveries, p.scene.writer.reserved,
          )) {
            return fail('conflict');
          }
          const updated = buildEntryAftermath(
            changed.value, p.people, p.place, p.reach, p.reachByDirection, p.entryLives, plan.deliveries, p.scene.entry.space,
          );
          if (!updated.ok) return fail(updated.code);
          aftermath = updated.value;
          afterReach = aftermath.reach as readonly StageReach[];
        }

        const pre = await precheck();
        if (pre === 'cancelled') return { ok: true, value: { rows: cancelledRows(), retainable: [] } };
        if (pre === 'unavailable') return fail('unavailable');
        if (pre !== 'ok') return fail('stale');
        if (closed) return fail('stale');

        const record: RecordedRequest[] = [];
        const dispatched: Result<readonly BeatRow[]> | undefined = await dispatchBeat(
          buildSecondExchange(plan, afterReach),
          p.lives,
          recordingRuntime(record),
          portOf(),
          p.book.carry,
          p.scene.entry,
          aftermath,
          dispatchSink,
        );
        if (dispatched === undefined) return fail('unavailable');
        if (closed) return fail('stale');
        if (!dispatched.ok) return fail(dispatched.code);
        const settle = await settleAfterDispatch();
        if (settle === 'stale' || settle === 'unavailable') return fail(settle);
        if (closed) return fail('stale');
        const rows = dispatched.value;
        if (!rowsMatchPeople(rows)) return fail('conflict');

        const standing: DeliveryStanding[] = plan.deliveries.map(delivery => ({
          ...delivery,
          received: receivedBy(delivery, rows, record),
        }));
        // retainable 由第二拍生成：只限第一拍已选、真实且本人 speak/act 的 refs；
        // 第二拍没有真正发起过请求（全取消/全未预检）时不产任何 retainable。
        const retainable: string[] = [];
        if (record.length > 0) {
          const candidates = firstBeat.candidates;
          for (const ref of plan.selected) {
            const candidate = candidates.get(ref);
            if (candidate !== undefined && (candidate.outcome === 'speak' || candidate.outcome === 'act')) {
              retainable.push(ref);
            }
          }
        }
        deliveriesForCarry = standing;
        retainableRefs = retainable;
        nextSucceeded = true;
        return { ok: true, value: { rows: rows.map(visibleRow), retainable: [...retainable] } };
      } catch {
        return fail('unavailable');
      }
    };

    /**
     * 从本场已核来路生成逐人 Carry：只收 retainable 里明确点的 refs，逐片段在传入的
     * 冻结正文里做严格 JS slice 定位；0 次 missing、多次 conflict，绝不挑首处。
     * refs 为空即无保留请求，返回空数组。
     */
    const carryFor = (text: string, refs: readonly string[]): Result<readonly Carry[]> => {
      try {
        if (closed) return fail('stale');
        if (sessionAbort.signal.aborted) return fail('stale');
        if (!liveMatches()) return fail('stale');
        if (typeof text !== 'string') return fail('invalid');
        const refsUnknown: unknown = refs;
        if (!Array.isArray(refsUnknown)) return fail('invalid');
        if (refsUnknown.length > MAX_SELECTED) return fail('limit');
        const wanted: string[] = [];
        const seen = new Set<string>();
        for (const item of refsUnknown as unknown[]) {
          if (typeof item !== 'string' || !isKey(item, MAX_REF)) return fail('invalid');
          if (seen.has(item)) return fail('invalid');
          seen.add(item);
          wanted.push(item);
        }
        if (wanted.length === 0) return { ok: true, value: [] };
        if (!nextSucceeded || firstBeat === null) return fail('blocked');
        for (const ref of wanted) if (!retainableRefs.includes(ref)) return fail('blocked');

        const carries: Carry[] = [];
        for (const ref of wanted) {
          const candidate = firstBeat.candidates.get(ref);
          if (candidate === undefined) return fail('blocked');
          const pieces: { holder: string; kind: Carry['kind']; fragment: string; recognizedFrom?: string }[] = [];
          if (candidate.outcome === 'speak') {
            pieces.push({ holder: candidate.actor, kind: 'said', fragment: candidate.text });
            if (candidate.actionText !== undefined) {
              pieces.push({ holder: candidate.actor, kind: 'did', fragment: candidate.actionText });
            }
          } else if (candidate.outcome === 'act') {
            pieces.push({ holder: candidate.actor, kind: 'did', fragment: candidate.text });
          } else {
            return fail('blocked');
          }
          for (const delivery of deliveriesForCarry) {
            if (delivery.ref !== ref || !delivery.received) continue;
            pieces.push({
              holder: delivery.to,
              kind: delivery.channel,
              fragment: delivery.fragment,
              ...(delivery.recognizedFrom === undefined ? {} : { recognizedFrom: delivery.recognizedFrom }),
            });
          }
          for (const piece of pieces) {
            if (carries.length >= MAX_CARRY_ITEMS) return fail('limit');
            const at = text.indexOf(piece.fragment);
            if (at < 0) return fail('missing');
            if (text.indexOf(piece.fragment, at + 1) >= 0) return fail('conflict');
            if (text.slice(at, at + piece.fragment.length) !== piece.fragment) return fail('conflict');
            carries.push({
              holder: piece.holder,
              kind: piece.kind,
              fragment: piece.fragment,
              offset: at,
              ...(piece.recognizedFrom === undefined ? {} : { recognizedFrom: piece.recognizedFrom }),
            });
          }
        }
        return { ok: true, value: carries };
      } catch {
        return fail('unavailable');
      }
    };

    const close = (): void => {
      if (closed) return;
      closed = true;
      try { p.access.signal.removeEventListener('abort', onAccessAbort); } catch { /* 只移除本场监听 */ }
      try { sessionAbort.abort(); } catch { /* 仅本场取消信号 */ }
    };

    // dispatched/dispatchFacts 是新增方法但必须不可枚举：旧 2037 测严格断言 Object.keys(session)
    // 只有四个旧键，且会话对象仍须 Object.isFrozen === true。defineProperty 后再 freeze。
    // R2-2：dispatched() 只回已确认启动的宿主演员次数（hostStarted），不再回本地 runtime.run 次数；
    // dispatchFacts() 每次返回独立冻结快照，区分本地进入/启动尝试/已启动/未知、发送与计费。
    const session = { first, next, carryFor, close } as BeatSession;
    Object.defineProperty(session, 'dispatched', {
      value: () => dispatchSink.hostStarted,
      enumerable: false,
      writable: false,
      configurable: false,
    });
    Object.defineProperty(session, 'dispatchFacts', {
      value: () => dispatchFactsSnapshot(),
      enumerable: false,
      writable: false,
      configurable: false,
    });
    return { ok: true, value: Object.freeze(session) };
  } catch {
    return fail('invalid');
  }
};
