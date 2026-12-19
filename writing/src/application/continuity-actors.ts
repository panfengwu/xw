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
  BeatSession,
  BoundScene,
  Carry,
  CurrentBook,
  Forward,
  OpenBeat,
  Rehearsal,
  VisibleRow,
} from './continuity-contract.js';
import { dispatchBeat } from './series-beat.js';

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

/**
 * 场景签名：版线、截止、地点、人序、可达上限、逐人 Life 与其余材料。
 * 只为发现「同一次授权内输入被换」；字段规范化后比较，reach/lives 与顺序无关。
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
  return [
    editionSignature(exchange.edition), String(exchange.through), exchange.place, exchange.people.join('\u0008'),
    reach, lives, String(exchange.candidates.length), String(exchange.chosen.length),
    String(exchange.deliveries.length), rest,
  ].join('\u0009');
}

function bookSignature(book: CurrentBook): string {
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
  readonly book: CurrentBook;
  readonly scene: BoundScene;
  readonly selected: Selected;
  readonly edition: Edition;
  readonly through: number;
  readonly place: string;
  readonly people: readonly string[];
  readonly reach: readonly StageReach[];
  readonly reachByDirection: ReadonlyMap<string, StageReach>;
  readonly exchange0: Exchange;
  readonly lives: readonly Life[];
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

  const selected = readSelected(bookRaw['selected']);
  if (selected === undefined) return fail('invalid');
  const edition = selected.chapter.edition;

  const rawPin = bookRaw['pin'];
  let pin: CurrentBook['pin'];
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
  const carry: Carry[] = [];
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
  const book: CurrentBook = { selected, pin, carry };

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
  for (const other of [atlasEdition, pastEdition, authorEdition, exchangeEdition]) {
    if (!sameEdition(other, edition)) return fail('scope');
  }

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
      edition,
      through: pastThrough,
      place,
      people,
      reach,
      reachByDirection,
      exchange0,
      lives,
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
        if (bookSignature(liveBook as unknown as CurrentBook) !== p.bookSig) return false;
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
    const buildSecondExchange = (plan: Plan): Exchange => {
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
        reach: p.reach.map(row => ({ ...row })),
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
        const dispatched = await dispatchBeat(
          p.exchange0,
          p.lives,
          recordingRuntime(record),
          portOf(),
          p.book.carry,
        );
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
    ): Promise<Result<Rehearsal>> => {
      try {
        if (closed) return fail('stale');
        if (nextUsed) return fail('blocked');
        if (!firstSucceeded || firstBeat === null) return fail('blocked');
        nextUsed = true;
        const planned = planNext(selected, deliveries, firstBeat.candidates, p.people, p.reachByDirection);
        if (!planned.ok) return fail(planned.code);
        const plan = planned.value;

        const pre = await precheck();
        if (pre === 'cancelled') return { ok: true, value: { rows: cancelledRows(), retainable: [] } };
        if (pre === 'unavailable') return fail('unavailable');
        if (pre !== 'ok') return fail('stale');
        if (closed) return fail('stale');

        const record: RecordedRequest[] = [];
        const dispatched = await dispatchBeat(
          buildSecondExchange(plan),
          p.lives,
          recordingRuntime(record),
          portOf(),
          p.book.carry,
        );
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

    const session: BeatSession = { first, next, carryFor, close };
    return { ok: true, value: Object.freeze(session) };
  } catch {
    return fail('invalid');
  }
};
