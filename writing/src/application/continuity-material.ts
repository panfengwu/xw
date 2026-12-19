/**
 * 全线 02｜B：一处有来路的资料，不把全史发给所有人。
 *
 * 这里只接「可选的已准备作品资料」：原文是 UTF-8 JSON 对象（形状见任务附件 编号场景.json），
 * 由 D 给定的 MaterialPort 读入；本模块不读盘、不读目录、不问用户、不写盘、不调模型。
 *
 * - 形状与预算：顶层只许 format:1、atlas{places,roads}、past{through,initial,rules,facts,notices}、
 *   cast、author{protagonist,locked,delegated,reserved}、exchange{through,place,people,reach}；
 *   任何子条目都只含原类型字段，不接受 edition、正文、选角票、模型权限、旧候选、投递记录
 *   或未确认选择（包括嵌套伪候选）。原文字节数必须 ≤1 MiB（UTF-8），超预算直接拒绝，
 *   绝不截断后再解析。所有标识/地名/键都须为无首尾空白、无控制或行分隔字符、无孤立代理项
 *   的字符串；数量与语义再经真实 evolveHistory / recallLife / nextRequests 校验。
 * - pin：inspectSource 对原始完整字符串取 port.hash(raw) 为 pin.world；作者四项按固定键序
 *   JSON.stringify({protagonist,locked,delegated,reserved}) 再取 hash 为 pin.anchors。
 *   作者三栏各自唯一、互不重叠；主角必须在 cast 中存在且身份唯一。
 * - loadScene：pin=null 是受支持的无资料状态，立即返回 {ok:true,value:null}，不调用 read。
 *   已绑定时每次都从 port 真实重读；hash(raw) 必须等于 pin.world，按同一份原文重算的
 *   作者锚点 hash 必须等于 pin.anchors，当前已核书位的 edition.world/anchors 必须与 pin
 *   完全相等。不存在、内容漂移、书位漂移、形状或规则无效一律拒绝，不自动重绑。
 *   文件里没有 edition：本次交给 composeScene 的 edition 只来自已核书位。
 * - 真实组合：调用真实 composeScene（它内部用 findRoute / evolveHistory / recallLife /
 *   nextRequests）；另按场内人顺序用真实 evolveHistory + recallLife 逐人算独立 lives。
 *   writer 只留冻结字段：主角、作者三栏与「最近至多 8 条、本地、截止前」事实，按时间正序，
 *   每条 ≤240 字符；完整本地材料超过 8 条或原文超长被截时 partial:true，不把没取到当没有。
 *   不带 id/地点/readerAt、完整历史、读者披露（SceneOutput.reader 不返回）、个人材料、提示或内部编号。
 * - carry：只读 current.carry 里有锚的上一章片段，逐条重核 holder、kind、片段及当前选定
 *   原文的 UTF-16 offset（text.slice(offset, offset+fragment.length) 必须逐字相等）。
 *   把有据片段用 Life.entries 的适当类型并入本人 lives：heard/half_heard → told，
 *   said → private，did/saw → witness；不写成 feeling/plan（不改历史动机），不写进公共事实，
 *   不冒充本场 perceived，不补全半听、不添未认来源、不把动作当结果。不在场的人不投。
 *   无来路的旧资料不猜：任何读不懂、对不上选定原文的 carry 都拒绝整份材料。
 * - verify：每个等待边界前后核活（抛错或非 true 一律当失效），实际交付前再次重读来源、
 *   比对原始字符串与 hash；任何一次失效都不交付。
 */

import type { StageReach } from '../domain/actor-stage.js';
import type {
  Atlas,
  Code,
  Cycle,
  Detail,
  Edition,
  Exchange,
  History,
  Life,
  Notice,
  PastInput,
  Person,
  PublicFact,
  ReadPort,
  Result,
  Road,
  SceneOutput,
  SceneRequest,
  Selected,
  Stay,
} from '../domain/series-contract.js';
import type {
  BoundScene,
  Carry,
  CurrentBook,
  InspectSource,
  LoadScene,
  MaterialPort,
} from './continuity-contract.js';
import { composeScene } from './series-compose.js';
import { nextRequests } from './series-beat.js';
import { readSelected } from './series-chapter.js';
import { evolveHistory } from '../domain/series-history.js';
import { recallLife } from '../domain/series-life.js';
import { findRoute } from '../domain/series-map.js';

/** 资料原文预算：1 MiB（按 UTF-8 字节计，超了不解析、不截断）。 */
const MAX_SOURCE_BYTES = 1024 * 1024;
/** 各层数量上限：与真实校验函数对齐，超出按 limit 拒绝。 */
const MAX_PLACES = 1024;
const MAX_ROADS = 4096;
const MAX_INITIAL_KEYS = 1024;
const MAX_RULES = 1000;
const MAX_FACTS = 10000;
const MAX_NOTICES = 5000;
const MAX_CAST = 200;
const MAX_STAYS = 2000;
const MAX_DETAILS = 2000;
const MAX_TAGS = 64;
const MAX_TAG_LENGTH = 200;
const MAX_LABEL = 200;
const MAX_INITIAL_KEY = 512;
const MAX_PEOPLE = 8;
const MAX_REACH = MAX_PEOPLE * (MAX_PEOPLE - 1);
/** carry 的上限：只防无界循环；合法上一章保留片段远小于此。 */
const MAX_CARRY = 64;
const MAX_CARRY_FRAGMENT = 2000;
/** writer 本地事实投影：最近至多 8 条、每条至多 240 个 UTF-16 单元。 */
const WRITER_LOCAL_MAX = 8;
const WRITER_LOCAL_TEXT_MAX = 240;

/** 仅用于 inspectSource 的语义校验：不来自任何书位，只用于让原函数比较内部 edition。 */
const INSPECTION_EDITION: Edition = {
  workspace: 'inspect', book: 'inspect', line: 'inspect',
  version: 'inspect', world: 'inspect', anchors: 'inspect',
};

const FORBIDDEN_IN_LABEL = /[\p{Cc}\u2028\u2029]/u;
const TOP_KEYS = ['format', 'atlas', 'past', 'cast', 'author', 'exchange'] as const;
const ROAD_KEYS = ['id', 'from', 'to', 'days', 'open', 'close'] as const;
const PAST_KEYS = ['through', 'initial', 'rules', 'facts', 'notices'] as const;
const RULE_KEYS = ['id', 'key', 'delta', 'first', 'last', 'every', 'place', 'text'] as const;
const FACT_KEYS = ['id', 'at', 'place', 'text', 'readerAt'] as const;
const NOTICE_KEYS = ['id', 'fact', 'holder', 'to', 'depart', 'received', 'fragment'] as const;
const CAST_KEYS = ['id', 'born', 'stays', 'details'] as const;
const STAY_KEYS = ['place', 'start', 'end'] as const;
const DETAIL_KEYS = ['id', 'at', 'kind', 'text'] as const;
const AUTHOR_KEYS = ['protagonist', 'locked', 'delegated', 'reserved'] as const;
const EXCHANGE_KEYS = ['through', 'place', 'people', 'reach'] as const;
const REACH_KEYS = ['from', 'to', 'sight', 'hearing'] as const;
const CARRY_KEYS = ['holder', 'kind', 'fragment', 'offset'] as const;
const DETAIL_KINDS: readonly Detail['kind'][] = ['feeling', 'plan', 'belief', 'private', 'witness'];
const HEARINGS: readonly StageReach['hearing'][] = ['none', 'partial', 'clear'];
const CARRY_KINDS: readonly Carry['kind'][] = ['said', 'did', 'heard', 'half_heard', 'saw'];

type Plain = Record<string, unknown>;

interface PreparedAtlas {
  readonly places: readonly string[];
  readonly roads: readonly Road[];
}
interface PreparedPast {
  readonly through: number;
  readonly initial: Readonly<Record<string, number>>;
  readonly rules: readonly Cycle[];
  readonly facts: readonly PublicFact[];
  readonly notices: readonly Notice[];
}
interface PreparedAuthor {
  readonly protagonist: string;
  readonly locked: readonly string[];
  readonly delegated: readonly string[];
  readonly reserved: readonly string[];
}
interface PreparedExchange {
  readonly through: number;
  readonly place: string;
  readonly people: readonly string[];
  readonly reach: readonly StageReach[];
}
interface PreparedSource {
  readonly atlas: PreparedAtlas;
  readonly past: PreparedPast;
  readonly cast: readonly Person[];
  readonly author: PreparedAuthor;
  readonly exchange: PreparedExchange;
}

interface Evaluation {
  readonly request: SceneRequest;
  readonly history: History;
  readonly lives: readonly Life[];
}

interface CarryRow {
  readonly holder: string;
  readonly kind: Carry['kind'];
  readonly fragment: string;
}

function fail<T>(code: Code): Result<T> {
  return { ok: false, code };
}

function isPlainRecord(value: unknown): value is Plain {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function hasLoneSurrogate(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = text.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      index += 1;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      return true;
    }
  }
  return false;
}

/** 编号/地名：非空、有上限、无首尾空白、无控制或行分隔符、无孤立代理项。 */
function isLabel(value: unknown, max: number = MAX_LABEL): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= max
    && value.trim() === value
    && !FORBIDDEN_IN_LABEL.test(value)
    && !hasLoneSurrogate(value);
}

/** 正文/片段：非空字符串且不是纯空白；保留原样，不裁剪、不改写。 */
function isContentText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.trim().length > 0;
}

function isDay(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

function compareLabels(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * 只接受恰好含 required 与可选 optional 的普通对象；缺键、额外键（含符号键）、
 * 继承字段、访问器或不可枚举字段一律拒绝。JSON.parse 产物也走这一关，防止夹带字段。
 */
function onlyKeys(
  value: unknown,
  required: readonly string[],
  optional: readonly string[] = [],
): Plain | undefined {
  if (!isPlainRecord(value)) return undefined;
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string') return undefined;
    if (!required.includes(key) && !optional.includes(key)) return undefined;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || descriptor.enumerable !== true || !('value' in descriptor)) return undefined;
  }
  for (const key of required) {
    if (!Object.hasOwn(value, key)) return undefined;
  }
  return value;
}

/** 数组：必须是数组且不超过上限；返回成功值或 limit/invalid。 */
function readList(value: unknown, max: number): Result<readonly unknown[]> {
  if (!Array.isArray(value)) return fail('invalid');
  if (value.length > max) return fail('limit');
  return { ok: true, value: value as readonly unknown[] };
}

function readAtlas(value: unknown): Result<PreparedAtlas> {
  const record = onlyKeys(value, ['places', 'roads']);
  if (record === undefined) return fail('invalid');

  const rawPlaces = readList(record['places'], MAX_PLACES);
  if (!rawPlaces.ok) return rawPlaces;
  const places: string[] = [];
  const placeSet = new Set<string>();
  for (const item of rawPlaces.value) {
    if (!isLabel(item)) return fail('invalid');
    if (placeSet.has(item)) return fail('conflict');
    placeSet.add(item);
    places.push(item);
  }

  const rawRoads = readList(record['roads'], MAX_ROADS);
  if (!rawRoads.ok) return rawRoads;
  const roads: Road[] = [];
  const roadIds = new Set<string>();
  for (const item of rawRoads.value) {
    const row = onlyKeys(item, ROAD_KEYS);
    if (row === undefined) return fail('invalid');
    const id = row['id'];
    const from = row['from'];
    const to = row['to'];
    const days = row['days'];
    const open = row['open'];
    const close = row['close'];
    if (!isLabel(id) || !isLabel(from) || !isLabel(to)) return fail('invalid');
    if (!placeSet.has(from) || !placeSet.has(to)) return fail('invalid');
    if (!isInteger(days) || days < 1) return fail('invalid');
    if (!isDay(open) || !isDay(close) || open > close) return fail('invalid');
    if (roadIds.has(id)) return fail('conflict');
    roadIds.add(id);
    roads.push({ id, from, to, days, open, close });
  }
  return { ok: true, value: { places, roads } };
}

function readInitial(value: unknown): Result<Readonly<Record<string, number>>> {
  if (!isPlainRecord(value)) return fail('invalid');
  const keys = Object.keys(value);
  if (keys.length > MAX_INITIAL_KEYS) return fail('limit');
  const initial: Record<string, number> = {};
  for (const key of keys) {
    if (!isLabel(key, MAX_INITIAL_KEY)) return fail('invalid');
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || descriptor.enumerable !== true || !('value' in descriptor)) return fail('invalid');
    const amount: unknown = descriptor.value;
    if (!isInteger(amount)) return fail('invalid');
    Object.defineProperty(initial, key, { value: amount, enumerable: true, writable: true, configurable: true });
  }
  return { ok: true, value: initial };
}

function readRules(value: unknown): Result<readonly Cycle[]> {
  const raw = readList(value, MAX_RULES);
  if (!raw.ok) return raw;
  const rules: Cycle[] = [];
  const ids = new Set<string>();
  for (const item of raw.value) {
    const row = onlyKeys(item, RULE_KEYS, ['when']);
    if (row === undefined) return fail('invalid');
    const id = row['id'];
    const key = row['key'];
    const delta = row['delta'];
    const first = row['first'];
    const last = row['last'];
    const every = row['every'];
    const place = row['place'];
    const text = row['text'];
    if (!isLabel(id) || !isLabel(key) || !isLabel(place)) return fail('invalid');
    if (!isInteger(delta)) return fail('invalid');
    if (!isDay(first) || !isDay(last) || first > last) return fail('invalid');
    if (!isInteger(every) || every < 1) return fail('invalid');
    if (!isContentText(text)) return fail('invalid');

    let when: { readonly key: string; readonly min: number } | undefined;
    const rawWhen = row['when'];
    if (rawWhen !== undefined) {
      const whenRecord = onlyKeys(rawWhen, ['key', 'min']);
      if (whenRecord === undefined) return fail('invalid');
      const whenKey = whenRecord['key'];
      const min = whenRecord['min'];
      if (!isLabel(whenKey) || !isInteger(min)) return fail('invalid');
      when = { key: whenKey, min };
    }
    if (ids.has(id)) return fail('conflict');
    ids.add(id);
    rules.push({
      id, first, last, every, key, delta, place, text,
      ...(when === undefined ? {} : { when }),
    });
  }
  return { ok: true, value: rules };
}

function readFacts(value: unknown): Result<readonly PublicFact[]> {
  const raw = readList(value, MAX_FACTS);
  if (!raw.ok) return raw;
  const facts: PublicFact[] = [];
  const ids = new Set<string>();
  for (const item of raw.value) {
    const row = onlyKeys(item, FACT_KEYS);
    if (row === undefined) return fail('invalid');
    const id = row['id'];
    const at = row['at'];
    const place = row['place'];
    const text = row['text'];
    const rawReaderAt = row['readerAt'];
    if (!isLabel(id) || !isLabel(place)) return fail('invalid');
    if (!isDay(at)) return fail('invalid');
    if (!isContentText(text)) return fail('invalid');
    if (rawReaderAt !== null && !isDay(rawReaderAt)) return fail('invalid');
    if (ids.has(id)) return fail('conflict');
    ids.add(id);
    facts.push({ id, at, place, text, readerAt: rawReaderAt });
  }
  return { ok: true, value: facts };
}

function readNotices(value: unknown): Result<readonly Notice[]> {
  const raw = readList(value, MAX_NOTICES);
  if (!raw.ok) return raw;
  const notices: Notice[] = [];
  const ids = new Set<string>();
  for (const item of raw.value) {
    const row = onlyKeys(item, NOTICE_KEYS);
    if (row === undefined) return fail('invalid');
    const id = row['id'];
    const fact = row['fact'];
    const holder = row['holder'];
    const to = row['to'];
    const depart = row['depart'];
    const rawReceived = row['received'];
    const fragment = row['fragment'];
    if (!isLabel(id) || !isLabel(fact) || !isLabel(holder) || !isLabel(to)) return fail('invalid');
    if (!isDay(depart)) return fail('invalid');
    if (rawReceived !== null && !isDay(rawReceived)) return fail('invalid');
    if (!isContentText(fragment)) return fail('invalid');
    if (ids.has(id)) return fail('conflict');
    ids.add(id);
    notices.push({ id, fact, holder, to, depart, received: rawReceived, fragment });
  }
  return { ok: true, value: notices };
}

function readPast(value: unknown): Result<PreparedPast> {
  const record = onlyKeys(value, PAST_KEYS);
  if (record === undefined) return fail('invalid');
  const through = record['through'];
  if (!isDay(through)) return fail('invalid');
  const initial = readInitial(record['initial']);
  if (!initial.ok) return initial;
  const rules = readRules(record['rules']);
  if (!rules.ok) return rules;
  const facts = readFacts(record['facts']);
  if (!facts.ok) return facts;
  const notices = readNotices(record['notices']);
  if (!notices.ok) return notices;
  return { ok: true, value: { through, initial: initial.value, rules: rules.value, facts: facts.value, notices: notices.value } };
}

function readCast(value: unknown): Result<readonly Person[]> {
  const raw = readList(value, MAX_CAST);
  if (!raw.ok) return raw;
  if (raw.value.length === 0) return fail('invalid');
  const cast: Person[] = [];
  const castIds = new Set<string>();
  for (const item of raw.value) {
    const row = onlyKeys(item, CAST_KEYS);
    if (row === undefined) return fail('invalid');
    const id = row['id'];
    const born = row['born'];
    if (!isLabel(id)) return fail('invalid');
    if (!isDay(born)) return fail('invalid');
    if (castIds.has(id)) return fail('conflict');

    const rawStays = readList(row['stays'], MAX_STAYS);
    if (!rawStays.ok) return rawStays;
    const stays: Stay[] = [];
    for (const stayItem of rawStays.value) {
      const stayRow = onlyKeys(stayItem, STAY_KEYS);
      if (stayRow === undefined) return fail('invalid');
      const place = stayRow['place'];
      const start = stayRow['start'];
      const end = stayRow['end'];
      if (!isLabel(place) || !isDay(start) || !isDay(end)) return fail('invalid');
      stays.push({ place, start, end });
    }

    const rawDetails = readList(row['details'], MAX_DETAILS);
    if (!rawDetails.ok) return rawDetails;
    const details: Detail[] = [];
    const detailIds = new Set<string>();
    for (const detailItem of rawDetails.value) {
      const detailRow = onlyKeys(detailItem, DETAIL_KEYS, ['fact']);
      if (detailRow === undefined) return fail('invalid');
      const detailId = detailRow['id'];
      const at = detailRow['at'];
      const kind = detailRow['kind'];
      const text = detailRow['text'];
      if (!isLabel(detailId) || !isDay(at)) return fail('invalid');
      if (typeof kind !== 'string' || !DETAIL_KINDS.includes(kind as Detail['kind'])) return fail('invalid');
      if (!isContentText(text)) return fail('invalid');
      if (detailIds.has(detailId)) return fail('conflict');
      detailIds.add(detailId);
      if (kind === 'witness') {
        if (!Object.hasOwn(detailRow, 'fact')) return fail('invalid');
        const fact = detailRow['fact'];
        if (!isLabel(fact)) return fail('invalid');
        details.push({ id: detailId, at, kind: 'witness', text, fact });
      } else {
        // 非 witness 只能是本人私下材料，带 fact 冒充亲历一律错形。
        if (Object.hasOwn(detailRow, 'fact')) return fail('invalid');
        details.push({ id: detailId, at, kind: kind as Exclude<Detail['kind'], 'witness'>, text });
      }
    }

    castIds.add(id);
    cast.push({ id, born, stays, details });
  }
  return { ok: true, value: cast };
}

function readTags(value: unknown): Result<readonly string[]> {
  const raw = readList(value, MAX_TAGS);
  if (!raw.ok) return raw;
  const tags: string[] = [];
  const seen = new Set<string>();
  for (const item of raw.value) {
    if (!isLabel(item, MAX_TAG_LENGTH)) return fail('invalid');
    // 同栏重复按错形（与原 composeScene 的 readTags 一致）。
    if (seen.has(item)) return fail('invalid');
    seen.add(item);
    tags.push(item);
  }
  return { ok: true, value: tags };
}

function readAuthor(value: unknown, castIds: ReadonlySet<string>): Result<PreparedAuthor> {
  const record = onlyKeys(value, AUTHOR_KEYS);
  if (record === undefined) return fail('invalid');
  const protagonist = record['protagonist'];
  if (!isLabel(protagonist)) return fail('invalid');
  const locked = readTags(record['locked']);
  if (!locked.ok) return locked;
  const delegated = readTags(record['delegated']);
  if (!delegated.ok) return delegated;
  const reserved = readTags(record['reserved']);
  if (!reserved.ok) return reserved;
  if (!castIds.has(protagonist)) return fail('missing');
  const seen = new Set<string>();
  for (const tag of [...locked.value, ...delegated.value, ...reserved.value]) {
    if (seen.has(tag)) return fail('conflict');
    seen.add(tag);
  }
  return {
    ok: true,
    value: { protagonist, locked: locked.value, delegated: delegated.value, reserved: reserved.value },
  };
}

function readExchange(value: unknown, castIds: ReadonlySet<string>): Result<PreparedExchange> {
  const record = onlyKeys(value, EXCHANGE_KEYS);
  if (record === undefined) return fail('invalid');
  const through = record['through'];
  const place = record['place'];
  if (!isDay(through) || !isLabel(place)) return fail('invalid');

  const rawPeople = readList(record['people'], MAX_PEOPLE);
  if (!rawPeople.ok) return rawPeople;
  if (rawPeople.value.length === 0) return fail('invalid');
  const people: string[] = [];
  const peopleSet = new Set<string>();
  for (const item of rawPeople.value) {
    if (!isLabel(item)) return fail('invalid');
    if (peopleSet.has(item)) return fail('conflict');
    peopleSet.add(item);
    people.push(item);
  }
  for (const person of people) {
    if (!castIds.has(person)) return fail('missing');
  }

  const rawReach = readList(record['reach'], MAX_REACH);
  if (!rawReach.ok) return rawReach;
  const reach: StageReach[] = [];
  const directions = new Set<string>();
  for (const item of rawReach.value) {
    const row = onlyKeys(item, REACH_KEYS);
    if (row === undefined) return fail('invalid');
    const from = row['from'];
    const to = row['to'];
    const sight = row['sight'];
    const hearing = row['hearing'];
    if (!isLabel(from) || !isLabel(to)) return fail('invalid');
    if (typeof sight !== 'boolean') return fail('invalid');
    if (typeof hearing !== 'string' || !HEARINGS.includes(hearing as StageReach['hearing'])) return fail('invalid');
    if (from === to) return fail('invalid');
    if (!peopleSet.has(from) || !peopleSet.has(to)) return fail('scope');
    const key = `${from}\u0000${to}`;
    if (directions.has(key)) return fail('invalid');
    directions.add(key);
    reach.push({ from, to, sight, hearing: hearing as StageReach['hearing'] });
  }
  return { ok: true, value: { through, place, people, reach } };
}

/** 严格读入资料原文；不信任任何文件内书号（文件里根本不允许 edition）。 */
function parseSource(raw: string): Result<PreparedSource> {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return fail('invalid');
  }
  const record = onlyKeys(value, TOP_KEYS);
  if (record === undefined) return fail('invalid');
  if (record['format'] !== 1) return fail('invalid');
  const atlas = readAtlas(record['atlas']);
  if (!atlas.ok) return atlas;
  const past = readPast(record['past']);
  if (!past.ok) return past;
  const cast = readCast(record['cast']);
  if (!cast.ok) return cast;
  const castIds = new Set(cast.value.map(person => person.id));
  const author = readAuthor(record['author'], castIds);
  if (!author.ok) return author;
  const exchange = readExchange(record['exchange'], castIds);
  if (!exchange.ok) return exchange;
  if (past.value.through !== exchange.value.through) return fail('conflict');
  return {
    ok: true,
    value: {
      atlas: atlas.value, past: past.value, cast: cast.value, author: author.value, exchange: exchange.value,
    },
  };
}

function copyEdition(edition: Edition): Edition {
  return {
    workspace: edition.workspace, book: edition.book, line: edition.line,
    version: edition.version, world: edition.world, anchors: edition.anchors,
  };
}

function copyInitial(value: Readonly<Record<string, number>>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const key of Object.keys(value)) {
    Object.defineProperty(out, key, {
      value: value[key], enumerable: true, writable: true, configurable: true,
    });
  }
  return out;
}

/** 把校验后的资料与本次已核 edition 合成一份全新 SceneRequest（无旧候选、选票、投递）。 */
function buildRequest(source: PreparedSource, edition: Edition): SceneRequest {
  const atlas: Atlas = {
    edition: copyEdition(edition),
    places: [...source.atlas.places],
    roads: source.atlas.roads.map(road => ({ ...road })),
  };
  const past: PastInput = {
    edition: copyEdition(edition),
    through: source.past.through,
    initial: copyInitial(source.past.initial),
    rules: source.past.rules.map(rule => ({
      ...rule,
      ...(rule.when === undefined ? {} : { when: { ...rule.when } }),
    })),
    facts: source.past.facts.map(fact => ({ ...fact })),
    notices: source.past.notices.map(notice => ({ ...notice })),
  };
  const cast: Person[] = source.cast.map(person => ({
    id: person.id,
    born: person.born,
    stays: person.stays.map(stay => ({ ...stay })),
    details: person.details.map(detail => ({
      ...detail,
      ...(detail.fact === undefined ? {} : { fact: detail.fact }),
    })),
  }));
  const author = {
    edition: copyEdition(edition),
    protagonist: source.author.protagonist,
    locked: [...source.author.locked],
    delegated: [...source.author.delegated],
    reserved: [...source.author.reserved],
  };
  const exchange: Exchange = {
    edition: copyEdition(edition),
    through: source.exchange.through,
    place: source.exchange.place,
    people: [...source.exchange.people],
    reach: source.exchange.reach.map(row => ({ ...row })),
    candidates: [],
    chosen: [],
    deliveries: [],
  };
  return { atlas, past, cast, author, exchange };
}

/**
 * 用真实原函数做完整语义校验，并按场内人顺序算出各自独立的 lives。
 * 所有 cast 的人生规则都过 recallLife；场内人的 lives 还必须能过 nextRequests。
 */
function evaluate(source: PreparedSource, edition: Edition): Result<Evaluation> {
  const request = buildRequest(source, edition);
  const historyResult = evolveHistory(request.atlas, request.past, findRoute);
  if (!historyResult.ok) return fail(historyResult.code);
  const history = historyResult.value;

  const byHolder = new Map<string, Life>();
  for (const person of request.cast) {
    const lifeResult = recallLife(request.atlas, history, person, findRoute);
    if (!lifeResult.ok) return fail(lifeResult.code);
    byHolder.set(person.id, lifeResult.value);
  }

  const lives: Life[] = [];
  for (const holder of request.exchange.people) {
    const life = byHolder.get(holder);
    if (life === undefined) return fail('missing');
    lives.push(life);
  }
  const requests = nextRequests(request.exchange, lives);
  if (!requests.ok) return fail(requests.code);
  return { ok: true, value: { request, history, lives } };
}

/** 按固定键序序列化作者四项：只用于 pin.anchors 与重核。 */
function anchorText(author: PreparedAuthor): string {
  return JSON.stringify({
    protagonist: author.protagonist,
    locked: author.locked,
    delegated: author.delegated,
    reserved: author.reserved,
  });
}

/** 截到 ≤240 个 UTF-16 单元（不劈开代理对），超长时留一个省略号明示截断。 */
function clampWriterText(text: string): string {
  if (text.length <= WRITER_LOCAL_TEXT_MAX) return text;
  let end = WRITER_LOCAL_TEXT_MAX - 1;
  const last = text.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return `${text.slice(0, end)}…`;
}

/**
 * writer 只留冻结字段：主角、作者三栏与最近至多 8 条本地截止前事实（按时间正序）。
 * 超过 8 条或任一原文超 240 被截 → partial:true；不把未取到当没有。
 * 不带 id、地点、readerAt、读者披露（SceneOutput.reader 不返回）、个人材料、提示或内部编号。
 */
function projectWriter(input: SceneOutput['writer']): BoundScene['writer'] {
  const ordered = input.local.slice().sort((left, right) => left.at - right.at);
  let partial = ordered.length > WRITER_LOCAL_MAX;
  const chosen = ordered.slice(Math.max(0, ordered.length - WRITER_LOCAL_MAX));
  const local: { readonly at: number; readonly text: string }[] = [];
  for (const fact of chosen) {
    if (fact.text.length > WRITER_LOCAL_TEXT_MAX) {
      partial = true;
      local.push({ at: fact.at, text: clampWriterText(fact.text) });
    } else {
      local.push({ at: fact.at, text: fact.text });
    }
  }
  return {
    protagonist: input.protagonist,
    locked: [...input.locked],
    delegated: [...input.delegated],
    reserved: [...input.reserved],
    local,
    partial,
  };
}

function carryLifeKind(kind: Carry['kind']): 'told' | 'private' | 'witness' {
  switch (kind) {
    case 'heard':
    case 'half_heard':
      return 'told';
    case 'said':
      return 'private';
    case 'did':
    case 'saw':
      return 'witness';
  }
}

/**
 * 逐条重核 current.carry：holder 必须在 cast 中；kind 只能是五种有据来源；
 * 片段非空、offset 为安全非负整数且在当前选定原文中按 UTF-16 逐字命中。
 * 认源必须指向 cast 内另一位人物，且只许出现在 heard/saw（半听与自说自做不认源）。
 * 校验所有行，但只为在场人保留；不在场的人不投。
 */
function prepareCarry(
  value: unknown,
  source: PreparedSource,
  selectedText: string,
): Result<ReadonlyMap<string, readonly CarryRow[]>> {
  if (!Array.isArray(value)) return fail('invalid');
  if (value.length > MAX_CARRY) return fail('limit');
  const castIds = new Set(source.cast.map(person => person.id));
  const people = new Set(source.exchange.people);
  const byHolder = new Map<string, CarryRow[]>();

  for (let index = 0; index < value.length; index += 1) {
    const raw: unknown = value[index];
    const row = onlyKeys(raw, CARRY_KEYS, ['recognizedFrom']);
    if (row === undefined) return fail('invalid');
    const holder = row['holder'];
    const kind = row['kind'];
    const fragment = row['fragment'];
    const offset = row['offset'];
    if (!isLabel(holder)) return fail('invalid');
    if (!castIds.has(holder)) return fail('scope');
    if (typeof kind !== 'string' || !CARRY_KINDS.includes(kind as Carry['kind'])) return fail('invalid');
    if (!isContentText(fragment)) return fail('invalid');
    if (fragment.length > MAX_CARRY_FRAGMENT) return fail('limit');
    if (!isDay(offset)) return fail('invalid');
    if (offset + fragment.length > selectedText.length) return fail('stale');
    if (selectedText.slice(offset, offset + fragment.length) !== fragment) return fail('stale');

    if (Object.hasOwn(row, 'recognizedFrom')) {
      const recognizedFrom = row['recognizedFrom'];
      if (!isLabel(recognizedFrom)) return fail('invalid');
      if (recognizedFrom === holder) return fail('conflict');
      if (!castIds.has(recognizedFrom)) return fail('scope');
      if (kind !== 'heard' && kind !== 'saw') return fail('invalid');
    }
    if (!people.has(holder)) continue;
    let rows = byHolder.get(holder);
    if (rows === undefined) {
      rows = [];
      byHolder.set(holder, rows);
    }
    rows.push({ holder, kind: kind as Carry['kind'], fragment });
  }
  return { ok: true, value: byHolder };
}

/**
 * 把有锚的上一章片段并入本人 lives：只加在 holder 自己的 entries，用适当既有类型保留
 * 「此前本人听到 / 仅听到片段 / 本人说过 / 外显动作或所见」。不写公共事实、不改 feeling/plan。
 */
function applyCarry(
  lives: readonly Life[],
  byHolder: ReadonlyMap<string, readonly CarryRow[]>,
  through: number,
): Result<readonly Life[]> {
  const out: Life[] = [];
  for (const life of lives) {
    const rows = byHolder.get(life.holder);
    if (rows === undefined || rows.length === 0) {
      out.push(life);
      continue;
    }
    const used = new Set(life.entries.map(entry => entry.id));
    const extra: { id: string; at: number; kind: Life['entries'][number]['kind']; text: string }[] = [];
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index];
      if (row === undefined) continue;
      let serial = index;
      let id = `carry-${String(serial).padStart(4, '0')}`;
      while (used.has(id)) {
        serial += 1;
        id = `carry-${String(serial).padStart(4, '0')}`;
      }
      used.add(id);
      extra.push({ id, at: through, kind: carryLifeKind(row.kind), text: row.fragment });
    }
    const entries = [...life.entries, ...extra]
      .sort((left, right) => left.at - right.at || compareLabels(left.id, right.id));
    out.push({
      edition: life.edition,
      through: life.through,
      holder: life.holder,
      place: life.place,
      entries,
    });
  }
  return { ok: true, value: out };
}

function isPort(value: unknown): value is MaterialPort {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as { readonly read?: unknown; readonly hash?: unknown };
  return typeof record.read === 'function' && typeof record.hash === 'function';
}

/** 读原文：未提供（undefined）与真正的读取失败分开；异常不外传。 */
async function readMaterial(port: MaterialPort): Promise<Result<string | undefined>> {
  let raw: unknown;
  try {
    raw = await port.read();
  } catch {
    return fail('unavailable');
  }
  if (raw === undefined) return { ok: true, value: undefined };
  if (typeof raw !== 'string') return fail('invalid');
  return { ok: true, value: raw };
}

async function hashText(port: MaterialPort, text: string): Promise<Result<string>> {
  let digest: unknown;
  try {
    digest = await port.hash(text);
  } catch {
    return fail('unavailable');
  }
  if (typeof digest !== 'string') return fail('unavailable');
  return { ok: true, value: digest };
}

function isMaterialTooLarge(raw: string): boolean {
  return Buffer.byteLength(raw, 'utf8') > MAX_SOURCE_BYTES;
}

export const inspectSource: InspectSource = async (port: MaterialPort) => {
  try {
    if (!isPort(port)) return fail('invalid');
    const rawResult = await readMaterial(port);
    if (!rawResult.ok) return rawResult;
    const raw = rawResult.value;
    if (raw === undefined) return fail('missing');
    if (isMaterialTooLarge(raw)) return fail('limit');

    const worldResult = await hashText(port, raw);
    if (!worldResult.ok) return worldResult;
    const parsed = parseSource(raw);
    if (!parsed.ok) return parsed;
    const source = parsed.value;

    const anchorsResult = await hashText(port, anchorText(source.author));
    if (!anchorsResult.ok) return anchorsResult;
    const evaluated = evaluate(source, INSPECTION_EDITION);
    if (!evaluated.ok) return evaluated;

    return {
      ok: true,
      value: {
        pin: { world: worldResult.value, anchors: anchorsResult.value },
        protagonist: source.author.protagonist,
        locked: [...source.author.locked],
      },
    };
  } catch {
    return fail('unavailable');
  }
};

async function load(
  port: MaterialPort,
  book: CurrentBook,
  verify: () => Promise<boolean>,
  mode: 'flatten' | 'separate',
): Promise<Result<BoundScene | null>> {
  if (!isPort(port) || typeof verify !== 'function' || !isPlainRecord(book)) return fail('invalid');
  const rawPin: unknown = book.pin;
  // 无资料是受支持状态：不读资料、不核书位、不调 verify。
  if (rawPin === null) return { ok: true, value: null };
  if (!isPlainRecord(rawPin)) return fail('invalid');
  const worldPin = rawPin['world'];
  const anchorsPin = rawPin['anchors'];
  if (typeof worldPin !== 'string' || worldPin.length === 0 || typeof anchorsPin !== 'string' || anchorsPin.length === 0) {
    return fail('invalid');
  }

  const alive = async (): Promise<boolean> => {
    try {
      return (await verify()) === true;
    } catch {
      return false;
    }
  };

  // 先核本次书位（只走原 readSelected，不自己相信书号/修订）：得到规范 edition。
  const selectedResult = await readSelected({
    current: async () => book.selected,
    hash: (text: string) => port.hash(text),
  });
  if (!selectedResult.ok) return fail(selectedResult.code);
  const selected: Selected = selectedResult.value;
  const edition = selected.chapter.edition;
  if (edition.world !== worldPin || edition.anchors !== anchorsPin) return fail('stale');

  // composeScene 的 ReadPort：current 固定为本次已核的 Selected，hash 只用本次资料端口。
  const readPort: ReadPort = {
    current: async () => selected,
    hash: (text: string) => port.hash(text),
  };

  if (!(await alive())) return fail('stale');

  const rawResult = await readMaterial(port);
  if (!rawResult.ok) return rawResult;
  const raw = rawResult.value;
  if (raw === undefined) return fail('missing');
  if (isMaterialTooLarge(raw)) return fail('limit');
  const worldResult = await hashText(port, raw);
  if (!worldResult.ok) return worldResult;
  if (worldResult.value !== worldPin) return fail('stale');

  const parsed = parseSource(raw);
  if (!parsed.ok) return parsed;
  const source = parsed.value;
  const anchorsResult = await hashText(port, anchorText(source.author));
  if (!anchorsResult.ok) return anchorsResult;
  if (anchorsResult.value !== anchorsPin) return fail('stale');

  const evaluated = evaluate(source, edition);
  if (!evaluated.ok) return evaluated;
  const request = evaluated.value.request;

  const carryResult = prepareCarry(book.carry, source, selected.chapter.text);
  if (!carryResult.ok) return carryResult;

  if (!(await alive())) return fail('stale');

  // 真正组合主笔材料（原 composeScene 会再读所选版、进化历史、逐人 recallLife 并组 requests）。
  const composed = await composeScene(readPort, request);
  if (!composed.ok) return fail(composed.code);

  const carried = applyCarry(evaluated.value.lives, carryResult.value, source.past.through);
  if (!carried.ok) return carried;
  // 供 C 组包前，用真实 nextRequests 再核一次带 carry 的 lives 仍可装配（不交付 requests）。
  const packable = nextRequests(request.exchange, carried.value);
  if (!packable.ok) return fail(packable.code);

  if (!(await alive())) return fail('stale');

  // 实际交付前再次比对来源：重新读、原始字符串与 hash 都必须与开始时相同。
  const againResult = await readMaterial(port);
  if (!againResult.ok) return againResult;
  const again = againResult.value;
  if (again === undefined) return fail('missing');
  if (again !== raw) return fail('stale');
  const againHash = await hashText(port, again);
  if (!againHash.ok) return againHash;
  if (againHash.value !== worldPin) return fail('stale');

  if (!(await alive())) return fail('stale');

  const writer = projectWriter(composed.value.writer);
  // Existing internal callers can read a generic life timeline. For a live beat,
  // keep the checked prior chapter out of generic memories: openBeat passes it
  // exactly once, with the original channel, holder and recognition intact.
  const lives = mode === 'separate' ? evaluated.value.lives : carried.value;
  return { ok: true, value: { request, lives, writer } };
}

export const loadScene = async (
  ...[port, book, verify, mode = 'flatten']: [...Parameters<LoadScene>, ('flatten' | 'separate')?]
): ReturnType<LoadScene> => {
  try {
    return await load(port, book, verify, mode);
  } catch {
    return fail('unavailable');
  }
};
