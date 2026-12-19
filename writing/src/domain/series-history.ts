/**
 * D2｜历史先行，前因不能借用后来结果。
 *
 * `evolveHistory` 只依据当前版本的 `initial`、`rules`、`facts` 与 `notices` 推进到
 * `through`（含当日）：
 *  - 规则从 `first` 起每 `every` 天触发，含 `last`，只算到 `through`；
 *  - 同一日以「日初」余额一次性判断所有 `when`，再合计当日全部 `delta` 得到日末；
 *  - 有效触发各产出一条 `id = 规则id@发生日` 的公共事实，与显式事实一起按
 *    `(at, id)`（UTF-16）排序，绝不按输入顺序覆盖；
 *  - 只对已发生事实、且 `depart <= through` 的消息调用注入的 `route`；
 *  - `arrival` 是路线最早抵达日（截止内），`received` 是本人确收日：抵达不等于签收；
 *  - 将来披露、截止后确收、未发送消息及未发生事实的日期不进入输出。
 *
 * 这是同步纯函数层：不读文件、不访问宿主、不改输入，输出均为新对象/新数组。
 * 失败只返回 `{ ok: false, code }`，不带说明、路径或异常文本。
 *
 * 失败码约定：
 *  - invalid：形状/类型/范围坏、空文本、未知键、非法地点、非安全整数、非法端口参数；
 *  - scope：atlas 与 input 的 edition 六项不完全一致；
 *  - conflict：身份重复或撞号、披露早于发生、消息早于事实、片段不是原文子串、
 *    计数溢出、确收早于抵达/发送、无路径却声称截止内收到、引用不存在或未发生事实；
 *  - limit：超过下方明确上限；
 *  - unavailable：注入路线抛错、返回形状不符，或返回了无法识别的失败码；
 *  - 其余路线失败码（合法 Code）原样传播。
 */

import type {
  Code,
  Day,
  Edition,
  Evolve,
  FindRoute,
  History,
  Notice,
  PublicFact,
  Result,
  Road,
} from './series-contract.js';

/** 显式保护上限。至少支持 300 年例、500+ 事实、100 地点、200 有向路。 */
const MAX_LABEL = 512;
const MAX_PLACES = 1024;
const MAX_ROADS = 4096;
const MAX_INITIAL_KEYS = 1024;
const MAX_RULES = 1000;
const MAX_EXPLICIT_FACTS = 10000;
const MAX_NOTICES = 5000;
const MAX_FACTS = 10000;
const MAX_TRIGGERS = 10000;

const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
const MIN_SAFE_BIGINT = BigInt(Number.MIN_SAFE_INTEGER);

const EDITION_KEYS: readonly string[] = ['workspace', 'book', 'line', 'version', 'world', 'anchors'];
const ATLAS_KEYS: readonly string[] = ['edition', 'places', 'roads'];
const PAST_KEYS: readonly string[] = ['edition', 'through', 'initial', 'rules', 'facts', 'notices'];
const RULE_KEYS: readonly string[] = ['id', 'first', 'last', 'every', 'key', 'delta', 'place', 'text'];
const WHEN_KEYS: readonly string[] = ['key', 'min'];
const FACT_KEYS: readonly string[] = ['id', 'at', 'place', 'text', 'readerAt'];
const NOTICE_KEYS: readonly string[] = ['id', 'fact', 'holder', 'to', 'depart', 'received', 'fragment'];
const ROAD_KEYS: readonly string[] = ['id', 'from', 'to', 'days', 'open', 'close'];
const CODES: ReadonlySet<string> = new Set([
  'invalid', 'scope', 'stale', 'conflict', 'missing', 'blocked', 'declined', 'unavailable', 'limit',
]);

type Failure = { readonly ok: false; readonly code: Code };
type PlainRecord = Record<string, unknown>;

function fail(code: Code): Failure {
  return { ok: false, code };
}

function success<T>(value: T): Result<T> {
  return { ok: true, value };
}

function isPlainRecord(value: unknown): value is PlainRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function asArray(value: unknown): readonly unknown[] | undefined {
  return Array.isArray(value) ? (value as readonly unknown[]) : undefined;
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

const CONTROL = /[\p{Cc}\u2028\u2029]/u;

/** 稳定编号/键/持有人：非空、≤512 单元、无首尾空白、无控制字符、无孤立代理项。 */
function isLabel(value: unknown): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= MAX_LABEL
    && value.trim() === value
    && !CONTROL.test(value)
    && !hasLoneSurrogate(value);
}

/** 事实/规则原文：非空字符串，且不是纯空白；保留原文，不裁剪。 */
function isContentText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.trim().length > 0;
}

function isSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

/** 非负安全整数日。 */
function isDay(value: unknown): value is number {
  return isSafeInteger(value) && value >= 0;
}

function isCode(value: unknown): value is Code {
  return typeof value === 'string' && CODES.has(value);
}

/**
 * 只读对象自身的可枚举数据属性：不触发 getter；未知键、符号键、缺少的必需键、
 * 访问器属性或不可枚举属性一律视为形状不符。
 */
function readRecord(
  value: unknown,
  required: readonly string[],
  optional: readonly string[] = [],
): Map<string, unknown> | undefined {
  if (!isPlainRecord(value)) return undefined;
  const own = Reflect.ownKeys(value);
  for (const key of own) {
    if (typeof key !== 'string') return undefined;
    if (!required.includes(key) && !optional.includes(key)) return undefined;
  }
  const fields = new Map<string, unknown>();
  for (const key of required) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || descriptor.enumerable !== true || !('value' in descriptor)) return undefined;
    fields.set(key, descriptor.value);
  }
  for (const key of optional) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined) continue;
    if (descriptor.enumerable !== true || !('value' in descriptor)) return undefined;
    fields.set(key, descriptor.value);
  }
  return fields;
}

function readEdition(value: unknown): Edition | undefined {
  const fields = readRecord(value, EDITION_KEYS);
  if (fields === undefined) return undefined;
  const workspace = fields.get('workspace');
  const book = fields.get('book');
  const line = fields.get('line');
  const version = fields.get('version');
  const world = fields.get('world');
  const anchors = fields.get('anchors');
  if (!isLabel(workspace) || !isLabel(book) || !isLabel(line)
    || !isLabel(version) || !isLabel(world) || !isLabel(anchors)) return undefined;
  return { workspace, book, line, version, world, anchors };
}

function sameEdition(left: Edition, right: Edition): boolean {
  return left.workspace === right.workspace
    && left.book === right.book
    && left.line === right.line
    && left.version === right.version
    && left.world === right.world
    && left.anchors === right.anchors;
}

interface AtlasSnapshot {
  readonly edition: Edition;
  readonly places: readonly string[];
  readonly roads: readonly Road[];
}

function readAtlas(value: unknown): Result<AtlasSnapshot> {
  const fields = readRecord(value, ATLAS_KEYS);
  if (fields === undefined) return fail('invalid');
  const edition = readEdition(fields.get('edition'));
  if (edition === undefined) return fail('invalid');

  const rawPlaces = asArray(fields.get('places'));
  if (rawPlaces === undefined) return fail('invalid');
  if (rawPlaces.length > MAX_PLACES) return fail('limit');
  const places: string[] = [];
  const placeSet = new Set<string>();
  for (let index = 0; index < rawPlaces.length; index += 1) {
    const place: unknown = rawPlaces[index];
    if (!isLabel(place)) return fail('invalid');
    if (placeSet.has(place)) return fail('conflict');
    placeSet.add(place);
    places.push(place);
  }

  const rawRoads = asArray(fields.get('roads'));
  if (rawRoads === undefined) return fail('invalid');
  if (rawRoads.length > MAX_ROADS) return fail('limit');
  const roads: Road[] = [];
  const roadIds = new Set<string>();
  for (let index = 0; index < rawRoads.length; index += 1) {
    const roadFields = readRecord(rawRoads[index], ROAD_KEYS);
    if (roadFields === undefined) return fail('invalid');
    const id = roadFields.get('id');
    const from = roadFields.get('from');
    const to = roadFields.get('to');
    const days = roadFields.get('days');
    const open = roadFields.get('open');
    const close = roadFields.get('close');
    if (!isLabel(id) || !isLabel(from) || !isLabel(to)) return fail('invalid');
    if (!placeSet.has(from) || !placeSet.has(to)) return fail('invalid');
    if (!isSafeInteger(days) || days < 1) return fail('invalid');
    if (!isDay(open) || !isDay(close)) return fail('invalid');
    if (roadIds.has(id)) return fail('conflict');
    roadIds.add(id);
    roads.push({ id, from, to, days, open, close });
  }

  return success({ edition, places, roads });
}

interface InitialSnapshot {
  readonly keys: readonly string[];
  readonly values: ReadonlyMap<string, number>;
}

function readInitial(value: unknown): Result<InitialSnapshot> {
  if (!isPlainRecord(value)) return fail('invalid');
  const own = Reflect.ownKeys(value);
  if (own.length > MAX_INITIAL_KEYS) return fail('limit');
  const keys: string[] = [];
  const values = new Map<string, number>();
  for (const key of own) {
    if (typeof key !== 'string' || !isLabel(key)) return fail('invalid');
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || descriptor.enumerable !== true || !('value' in descriptor)) return fail('invalid');
    const raw: unknown = descriptor.value;
    if (!isSafeInteger(raw)) return fail('invalid');
    keys.push(key);
    values.set(key, raw);
  }
  return success({ keys, values });
}

interface WhenSnapshot {
  readonly key: string;
  readonly min: number;
}

interface RuleSnapshot {
  readonly id: string;
  readonly first: Day;
  readonly last: Day;
  readonly every: number;
  readonly key: string;
  readonly delta: number;
  readonly place: string;
  readonly text: string;
  readonly when: WhenSnapshot | null;
}

function readRules(
  value: unknown,
  initial: InitialSnapshot,
  placeSet: ReadonlySet<string>,
): Result<readonly RuleSnapshot[]> {
  const rawRules = asArray(value);
  if (rawRules === undefined) return fail('invalid');
  if (rawRules.length > MAX_RULES) return fail('limit');
  const rules: RuleSnapshot[] = [];
  const ids = new Set<string>();
  for (let index = 0; index < rawRules.length; index += 1) {
    const fields = readRecord(rawRules[index], RULE_KEYS, ['when']);
    if (fields === undefined) return fail('invalid');
    const id = fields.get('id');
    const first = fields.get('first');
    const last = fields.get('last');
    const every = fields.get('every');
    const key = fields.get('key');
    const delta = fields.get('delta');
    const place = fields.get('place');
    const text = fields.get('text');
    if (!isLabel(id)) return fail('invalid');
    if (!isDay(first) || !isDay(last) || first > last) return fail('invalid');
    if (!isSafeInteger(every) || every < 1) return fail('invalid');
    if (!isLabel(key) || !initial.values.has(key)) return fail('invalid');
    if (!isSafeInteger(delta)) return fail('invalid');
    if (!isLabel(place) || !placeSet.has(place)) return fail('invalid');
    if (!isContentText(text)) return fail('invalid');

    let when: WhenSnapshot | null = null;
    const rawWhen = fields.get('when');
    if (rawWhen !== undefined) {
      const whenFields = readRecord(rawWhen, WHEN_KEYS);
      if (whenFields === undefined) return fail('invalid');
      const whenKey = whenFields.get('key');
      const min = whenFields.get('min');
      if (!isLabel(whenKey) || !initial.values.has(whenKey)) return fail('invalid');
      if (!isSafeInteger(min)) return fail('invalid');
      when = { key: whenKey, min };
    }

    if (ids.has(id)) return fail('conflict');
    ids.add(id);
    rules.push({ id, first, last, every, key, delta, place, text, when });
  }
  return success(rules);
}

interface FactSnapshot {
  readonly id: string;
  readonly at: Day;
  readonly place: string;
  readonly text: string;
  readonly readerAt: Day | null;
}

interface ExplicitFactsSnapshot {
  /** 输入中全部显式事实的 ID（含截止后事实），用于全局身份检查。 */
  readonly allIds: ReadonlySet<string>;
  /** 本版已发生（at <= through）的显式事实，readerAt 已按截止规范化。 */
  readonly included: readonly FactSnapshot[];
}

function readExplicitFacts(
  value: unknown,
  placeSet: ReadonlySet<string>,
  through: Day,
): Result<ExplicitFactsSnapshot> {
  const rawFacts = asArray(value);
  if (rawFacts === undefined) return fail('invalid');
  if (rawFacts.length > MAX_EXPLICIT_FACTS) return fail('limit');
  const allIds = new Set<string>();
  const included: FactSnapshot[] = [];
  for (let index = 0; index < rawFacts.length; index += 1) {
    const fields = readRecord(rawFacts[index], FACT_KEYS);
    if (fields === undefined) return fail('invalid');
    const id = fields.get('id');
    const at = fields.get('at');
    const place = fields.get('place');
    const text = fields.get('text');
    const rawReaderAt = fields.get('readerAt');
    if (!isLabel(id)) return fail('invalid');
    if (!isDay(at)) return fail('invalid');
    if (!isLabel(place) || !placeSet.has(place)) return fail('invalid');
    if (!isContentText(text)) return fail('invalid');

    let readerAt: Day | null;
    if (rawReaderAt === null) {
      readerAt = null;
    } else {
      if (!isDay(rawReaderAt)) return fail('invalid');
      if (rawReaderAt < at) return fail('conflict');
      readerAt = rawReaderAt;
    }

    if (allIds.has(id)) return fail('conflict');
    allIds.add(id);
    if (at <= through) {
      included.push({
        id,
        at,
        place,
        text,
        readerAt: readerAt !== null && readerAt > through ? null : readerAt,
      });
    }
  }
  return success({ allIds, included });
}

interface TriggerRecord {
  readonly at: Day;
  readonly rule: RuleSnapshot;
}

function compareFacts(left: FactSnapshot, right: FactSnapshot): number {
  if (left.at !== right.at) return left.at - right.at;
  if (left.id < right.id) return -1;
  if (left.id > right.id) return 1;
  return 0;
}

interface NoticeSnapshot {
  readonly id: string;
  readonly fact: string;
  readonly holder: string;
  readonly to: string;
  readonly depart: Day;
  readonly received: Day | null;
  readonly fragment: string;
}

interface ActiveNotice {
  readonly notice: NoticeSnapshot;
  readonly from: string;
  readonly factAt: Day;
}

/**
 * 校验全部消息；只有 `depart <= through` 的消息进入活动列表。
 * 未发送消息不输出、不查询路线；已发送消息在此完成不依赖路线的因果与原文校验。
 */
function readNotices(
  value: unknown,
  placeSet: ReadonlySet<string>,
  factById: ReadonlyMap<string, FactSnapshot>,
  through: Day,
): Result<readonly ActiveNotice[]> {
  const rawNotices = asArray(value);
  if (rawNotices === undefined) return fail('invalid');
  if (rawNotices.length > MAX_NOTICES) return fail('limit');
  const ids = new Set<string>();
  const active: ActiveNotice[] = [];
  for (let index = 0; index < rawNotices.length; index += 1) {
    const fields = readRecord(rawNotices[index], NOTICE_KEYS);
    if (fields === undefined) return fail('invalid');
    const id = fields.get('id');
    const factId = fields.get('fact');
    const holder = fields.get('holder');
    const to = fields.get('to');
    const depart = fields.get('depart');
    const rawReceived = fields.get('received');
    const fragment = fields.get('fragment');
    if (!isLabel(id) || !isLabel(factId) || !isLabel(holder) || !isLabel(to)) return fail('invalid');
    if (!placeSet.has(to)) return fail('invalid');
    if (!isDay(depart)) return fail('invalid');
    if (!isContentText(fragment)) return fail('invalid');
    let received: Day | null;
    if (rawReceived === null) {
      received = null;
    } else {
      if (!isDay(rawReceived)) return fail('invalid');
      received = rawReceived;
    }

    if (ids.has(id)) return fail('conflict');
    ids.add(id);

    if (depart > through) continue;
    const fact = factById.get(factId);
    if (fact === undefined) return fail('conflict');
    if (depart < fact.at) return fail('conflict');
    if (!fact.text.includes(fragment)) return fail('conflict');
    // 截止内声称确收者，至少不能早于发送；是否早于抵达要等路线结果。
    if (received !== null && received <= through && received < depart) return fail('conflict');

    active.push({ notice: { id, fact: factId, holder, to, depart, received, fragment }, from: fact.place, factAt: fact.at });
  }
  return success(active);
}

/**
 * 对一条已发消息调用路线。路线只能看到全新副本：atlas 的 edition/places/roads
 * 均为新对象；它改写收到的参数不会影响输入、其它消息或输出。
 * 路线抛错或返回形状不符 → unavailable；返回合法失败码 → 原样传播；
 * 路线报出的抵达晚于 through 时，本版只把它当作「截止内未到」。
 */
function queryArrival(
  route: FindRoute,
  atlas: AtlasSnapshot,
  from: string,
  to: string,
  depart: Day,
  through: Day,
): Result<Day | null> {
  const routeAtlas = {
    edition: { ...atlas.edition },
    places: atlas.places.slice(),
    roads: atlas.roads.map((road) => ({ ...road })),
  };
  const query = { edition: { ...atlas.edition }, from, to, depart, through };
  let raw: unknown;
  try {
    raw = route(routeAtlas, query);
  } catch {
    return fail('unavailable');
  }
  try {
    if (!isPlainRecord(raw)) return fail('unavailable');
    const okValue: unknown = raw.ok;
    if (okValue === false) {
      const code: unknown = raw.code;
      return fail(isCode(code) ? code : 'unavailable');
    }
    if (okValue !== true) return fail('unavailable');
    const value: unknown = raw.value;
    if (!isPlainRecord(value)) return fail('unavailable');
    const rawArrival: unknown = value.arrival;
    if (rawArrival === null) return success(null);
    if (!isDay(rawArrival)) return fail('unavailable');
    if (rawArrival < depart) return fail('unavailable');
    return success(rawArrival > through ? null : rawArrival);
  } catch {
    return fail('unavailable');
  }
}

function evolve(atlasValue: unknown, inputValue: unknown, routeValue: unknown): Result<History> {
  if (typeof routeValue !== 'function') return fail('invalid');
  const route = routeValue as FindRoute;

  const atlasResult = readAtlas(atlasValue);
  if (!atlasResult.ok) return atlasResult;
  const atlas = atlasResult.value;

  const inputFields = readRecord(inputValue, PAST_KEYS);
  if (inputFields === undefined) return fail('invalid');
  const inputEdition = readEdition(inputFields.get('edition'));
  if (inputEdition === undefined) return fail('invalid');
  if (!sameEdition(atlas.edition, inputEdition)) return fail('scope');

  const rawThrough = inputFields.get('through');
  if (!isDay(rawThrough)) return fail('invalid');
  const through: Day = rawThrough;

  const initialResult = readInitial(inputFields.get('initial'));
  if (!initialResult.ok) return initialResult;
  const initial = initialResult.value;

  const placeSet = new Set(atlas.places);
  const rulesResult = readRules(inputFields.get('rules'), initial, placeSet);
  if (!rulesResult.ok) return rulesResult;
  const rules = rulesResult.value;

  // 触发总数上限：在展开之前按算术级数计数，不按日空跑。
  let triggerTotal = 0;
  for (const rule of rules) {
    const cap = rule.last < through ? rule.last : through;
    if (cap < rule.first) continue;
    const steps = Math.floor((cap - rule.first) / rule.every);
    if (steps >= MAX_TRIGGERS - triggerTotal) return fail('limit');
    triggerTotal += steps + 1;
  }

  const explicitResult = readExplicitFacts(inputFields.get('facts'), placeSet, through);
  if (!explicitResult.ok) return explicitResult;
  const explicit = explicitResult.value;

  // 已发生显式事实 + 全部有效触发 = 输出事实数；先检查上限，避免生成到一半才失败。
  if (explicit.included.length > MAX_FACTS - triggerTotal) return fail('limit');

  const factById = new Map<string, FactSnapshot>();
  for (const fact of explicit.included) factById.set(fact.id, fact);

  // 按触发日推进（只枚举触发点）：收集全部规则的触发日，再按日分组。
  const triggers: TriggerRecord[] = [];
  for (const rule of rules) {
    const cap = rule.last < through ? rule.last : through;
    if (cap < rule.first) continue;
    const steps = Math.floor((cap - rule.first) / rule.every);
    for (let step = 0; step <= steps; step += 1) {
      triggers.push({ at: rule.first + step * rule.every, rule });
    }
  }
  triggers.sort((left, right) => left.at - right.at);

  const balances = new Map<string, number>(initial.values);
  const generated: FactSnapshot[] = [];
  let cursor = 0;
  while (cursor < triggers.length) {
    const head = triggers[cursor];
    if (head === undefined) break;
    const day = head.at;
    let end = cursor + 1;
    while (end < triggers.length) {
      const next = triggers[end];
      if (next === undefined || next.at !== day) break;
      end += 1;
    }

    // 一、用同一份日初余额判断当日所有 when；此时尚未应用任何当日 delta。
    // 二、通过者合计当日 delta（BigInt 精确求和，避免中间舍入/顺序依赖）。
    const pending = new Map<string, bigint>();
    for (let index = cursor; index < end; index += 1) {
      const trigger = triggers[index];
      if (trigger === undefined) continue;
      const rule = trigger.rule;
      if (rule.when !== null) {
        const current = balances.get(rule.when.key);
        if (current === undefined || current < rule.when.min) continue;
      }
      const id = `${rule.id}@${day}`;
      if (factById.has(id) || explicit.allIds.has(id)) return fail('conflict');
      const fact: FactSnapshot = { id, at: day, place: rule.place, text: rule.text, readerAt: null };
      factById.set(id, fact);
      generated.push(fact);
      pending.set(rule.key, (pending.get(rule.key) ?? 0n) + BigInt(rule.delta));
    }

    // 三、日末统一落账；任何键的日末值超出安全整数即拒绝，不悄悄截断或舍入。
    for (const [key, sum] of pending) {
      const current = balances.get(key);
      if (current === undefined) return fail('invalid');
      const next = BigInt(current) + sum;
      if (next > MAX_SAFE_BIGINT || next < MIN_SAFE_BIGINT) return fail('conflict');
      balances.set(key, Number(next));
    }
    cursor = end;
  }

  const facts = [...explicit.included, ...generated].sort(compareFacts);

  const noticesResult = readNotices(inputFields.get('notices'), placeSet, factById, through);
  if (!noticesResult.ok) return noticesResult;
  const active = noticesResult.value;

  const outNotices: (Notice & { readonly arrival: Day | null })[] = [];
  for (const item of active) {
    const notice = item.notice;
    const arrivalResult = queryArrival(route, atlas, item.from, notice.to, notice.depart, through);
    if (!arrivalResult.ok) return arrivalResult;
    const arrival = arrivalResult.value;

    let received: Day | null;
    if (notice.received === null || notice.received > through) {
      // 未确收，或截止后确收（不得预告未来日期）。
      received = null;
    } else {
      // 截止内声称确收：必须确有截止内抵达，且不早于抵达/发送/发生。
      if (arrival === null || notice.received < arrival || notice.received < notice.depart || notice.received < item.factAt) {
        return fail('conflict');
      }
      received = notice.received;
    }
    outNotices.push({
      id: notice.id,
      fact: notice.fact,
      holder: notice.holder,
      to: notice.to,
      depart: notice.depart,
      received,
      fragment: notice.fragment,
      arrival,
    });
  }

  const outBalances: Record<string, number> = {};
  for (const key of initial.keys) {
    const value = balances.get(key);
    if (value === undefined) return fail('invalid');
    // defineProperty 让 "__proto__" 等键也只成为普通自有数据属性。
    Object.defineProperty(outBalances, key, { value, enumerable: true, writable: true, configurable: true });
  }
  const outFacts: PublicFact[] = facts.map((fact) => ({
    id: fact.id,
    at: fact.at,
    place: fact.place,
    text: fact.text,
    readerAt: fact.readerAt,
  }));

  const history: History = {
    edition: { ...atlas.edition },
    through,
    balances: outBalances,
    facts: outFacts,
    notices: outNotices,
  };
  return success(history);
}

/**
 * 演化当前版本内的公共历史并核实消息的抵达与实收。
 * 纯同步函数；任何未预期异常也只投影为固定错误码，不泄露异常文本。
 */
export const evolveHistory: Evolve = (atlas, input, route) => {
  try {
    return evolve(atlas, input, route);
  } catch {
    return fail('invalid');
  }
};
