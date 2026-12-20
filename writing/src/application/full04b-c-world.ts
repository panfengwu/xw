/**
 * 全线 04B｜C 线：已有世界历史、地图、消息与局部空间的普通备料入口。
 *
 * `buildFull04bWorld({through, place, people, bookProtagonist?, world?, space?})` 只做三件事：
 *  1. 校验并把 `world` 的每项（可带只供主控核源的 `quote`）剥成既有 `Atlas` / `PastInput`，
 *     真实调用 `evolveHistory`（注入真实 `findRoute`），绝不复制历史/路线逻辑、不按日穷举；
 *  2. 按同一 `through` 输出 `localFacts`（已发生、本场 place、at<=through，按 history 顺序）、
 *     `allFacts`（审计）、`balances`、`notices`（arrival/received 原样来自 history）；
 *     收到确收的收件片段才进 `receivedBy[holder]`；给了 `stays` 时逐条核对确收人当日
 *     确实在 `to` 地（未覆盖/人在别处 → conflict），不给 `stays` 则只按 history 的抵达与确收；
 *  3. 可选 `space`：经 `full04bReachFromSpace` 得到完整有向人→人见闻矩阵与 positions；
 *     无 space → 两者 null，无 world → 空事实/空消息/空余额（仍合法，不猜资料）。
 *
 * 输入边界：顶层键只允许 through、place、people、bookProtagonist（主控调用时随带，C 只接收不参与）、
 * world、space；world 对象只允许 places、roads、initial、rules、facts、notices、stays、quote；
 * 各数组元素只允许其既有字段 + 可选 quote；未知额外键一律 invalid。
 * 上限沿用 series-history / entry-scene：places≤1024、roads≤4096、initial 键≤1024、rules≤1000、
 * facts≤10000、notices≤5000、stays≤2000、people≤8；space 上限见 full04b-c-space。
 * 纯同步、不改入参、不写盘、不联网；失败只给机器码与中文短说明，不回显正文。
 */
import type {
  Full04bCode,
  Full04bReachRow,
  Full04bResult,
  Full04bWorldNoticeView,
  Full04bWorldView,
} from '../domain/full04b-core-contract.js';
import type {
  Atlas,
  Cycle,
  Edition,
  Notice,
  PastInput,
  PublicFact,
  Road,
} from '../domain/series-contract.js';
import { evolveHistory } from '../domain/series-history.js';
import { findRoute } from '../domain/series-map.js';
import {
  FULL04B_C_BASE_LIMITS,
  defineCOwn,
  full04bCFailure,
  isDay,
  readCFields,
  readCOpenRecord,
  readCPeople,
  readCQuote,
  rejectFull04bC,
  requireCleanName,
  requireFreeLabel,
} from '../domain/full04b-c-shared.js';
import { FULL04B_C_SPACE_LIMITS, full04bProjectSpace } from '../domain/full04b-c-space.js';

export {
  FULL04B_C_SPACE_LIMITS,
  full04bCanMove,
  full04bProjectSpace,
  full04bReachFromSpace,
} from '../domain/full04b-c-space.js';

/** 本线对外上限（测试与主控可直接引用）。 */
export const FULL04B_C_LIMITS = {
  ...FULL04B_C_BASE_LIMITS,
  ...FULL04B_C_SPACE_LIMITS,
  label: 512,
  text: 4000,
  places: 1024,
  roads: 4096,
  initialKeys: 1024,
  rules: 1000,
  facts: 10000,
  notices: 5000,
  stays: 2000,
} as const;

/** evolveHistory 只比较 atlas 与 past 的 edition 是否一致；版线身份由主控持有，这里用局部常量。 */
const EDITION: Edition = {
  workspace: 'full04b-c-world',
  book: 'full04b-c-world',
  line: 'full04b-c-world',
  version: 'full04b-c-world',
  world: 'full04b-c-world',
  anchors: 'full04b-c-world',
};

const HISTORY_FAILURE_MESSAGES: Readonly<Record<Full04bCode, string>> = {
  invalid: '世界历史资料不合形状或取值范围',
  limit: '世界历史资料超过上限',
  conflict: '世界历史资料存在编号、时序或原文冲突',
  scope: '世界历史资料的版本范围不一致',
  missing: '世界历史资料缺项',
  stale: '世界历史资料已过期',
  blocked: '世界历史推进被阻止',
  declined: '世界历史推进被拒绝',
  unavailable: '路线查询不可用',
};

interface CStayRow {
  readonly person: string;
  readonly place: string;
  readonly start: number;
  readonly end: number;
}

interface CWorldData {
  readonly places: readonly string[];
  readonly roads: readonly Road[];
  readonly initial: Readonly<Record<string, number>>;
  readonly rules: readonly Cycle[];
  readonly facts: readonly PublicFact[];
  readonly notices: readonly Notice[];
  /** null = 未给 stays（不核行止）；数组（含空数组）= 已给，逐条确收都须被覆盖。 */
  readonly stays: readonly CStayRow[] | null;
}

interface CReceiptRow {
  readonly id: string;
  readonly fact: string;
  readonly fragment: string;
  readonly received: number;
}

function emptyWorld(): CWorldData {
  return { places: [], roads: [], initial: {}, rules: [], facts: [], notices: [], stays: null };
}

function readPlaces(value: unknown): readonly string[] {
  if (!Array.isArray(value)) rejectFull04bC('invalid', 'world.places 必须是地点名数组');
  const raw: readonly unknown[] = value;
  if (raw.length > FULL04B_C_LIMITS.places) {
    rejectFull04bC('limit', `world.places 最多 ${FULL04B_C_LIMITS.places} 个地点`);
  }
  const places: string[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < raw.length; index += 1) {
    const place = requireCleanName(raw[index], `world.places 第 ${index + 1} 项`, FULL04B_C_LIMITS.label);
    if (seen.has(place)) rejectFull04bC('conflict', `world.places 第 ${index + 1} 项与前面重复`);
    seen.add(place);
    places.push(place);
  }
  return places;
}

function readRoads(value: unknown, placeSet: ReadonlySet<string>): readonly Road[] {
  if (!Array.isArray(value)) rejectFull04bC('invalid', 'world.roads 必须是数组');
  const raw: readonly unknown[] = value;
  if (raw.length > FULL04B_C_LIMITS.roads) {
    rejectFull04bC('limit', `world.roads 最多 ${FULL04B_C_LIMITS.roads} 条`);
  }
  const roads: Road[] = [];
  const ids = new Set<string>();
  for (let index = 0; index < raw.length; index += 1) {
    const what = `world.roads 第 ${index + 1} 项`;
    const fields = readCFields(raw[index], ['id', 'from', 'to', 'days', 'open', 'close'], ['quote']);
    if (fields === undefined) {
      rejectFull04bC('invalid', `${what}必须只含 id、from、to、days、open、close（可带 quote）`);
    }
    readCQuote(fields, what);
    const id = requireCleanName(fields.get('id'), `${what}的 id`, FULL04B_C_LIMITS.label);
    const from = requireCleanName(fields.get('from'), `${what}的 from`, FULL04B_C_LIMITS.label);
    const to = requireCleanName(fields.get('to'), `${what}的 to`, FULL04B_C_LIMITS.label);
    if (!placeSet.has(from) || !placeSet.has(to)) {
      rejectFull04bC('invalid', `${what}的 from 与 to 必须都在 world.places 中`);
    }
    const days = fields.get('days');
    if (typeof days !== 'number' || !Number.isSafeInteger(days) || days < 1) {
      rejectFull04bC('invalid', `${what}的 days 必须是正整数`);
    }
    const open = fields.get('open');
    const close = fields.get('close');
    if (!isDay(open) || !isDay(close)) {
      rejectFull04bC('invalid', `${what}的 open 与 close 必须是非负整数日`);
    }
    if (open > close) rejectFull04bC('invalid', `${what}的通行窗 open 不能晚于 close`);
    if (ids.has(id)) rejectFull04bC('conflict', `${what}的 id 与前面重复`);
    ids.add(id);
    roads.push({ id, from, to, days, open, close });
  }
  return roads;
}

function readInitial(value: unknown): Readonly<Record<string, number>> {
  if (value === undefined) return {};
  const entries = readCOpenRecord(value, FULL04B_C_LIMITS.initialKeys, 'world.initial');
  const out: Record<string, number> = {};
  let index = 0;
  for (const [key, raw] of entries) {
    index += 1;
    const name = requireCleanName(key, `world.initial 第 ${index} 个键`, FULL04B_C_LIMITS.label);
    if (typeof raw !== 'number' || !Number.isSafeInteger(raw)) {
      rejectFull04bC('invalid', `world.initial 第 ${index} 项的值必须是安全整数`);
    }
    defineCOwn(out, name, raw);
  }
  return out;
}

function readRules(
  value: unknown,
  initialKeys: ReadonlySet<string>,
  placeSet: ReadonlySet<string>,
): readonly Cycle[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) rejectFull04bC('invalid', 'world.rules 必须是数组');
  const raw: readonly unknown[] = value;
  if (raw.length > FULL04B_C_LIMITS.rules) {
    rejectFull04bC('limit', `world.rules 最多 ${FULL04B_C_LIMITS.rules} 条`);
  }
  const rules: Cycle[] = [];
  const ids = new Set<string>();
  for (let index = 0; index < raw.length; index += 1) {
    const what = `world.rules 第 ${index + 1} 项`;
    const fields = readCFields(
      raw[index],
      ['id', 'first', 'last', 'every', 'key', 'delta', 'place', 'text'],
      ['when', 'quote'],
    );
    if (fields === undefined) {
      rejectFull04bC('invalid', `${what}必须只含 id、first、last、every、key、delta、place、text（可带 when、quote）`);
    }
    readCQuote(fields, what);
    const id = requireCleanName(fields.get('id'), `${what}的 id`, FULL04B_C_LIMITS.label);
    const first = fields.get('first');
    const last = fields.get('last');
    if (!isDay(first) || !isDay(last)) rejectFull04bC('invalid', `${what}的 first 与 last 必须是非负整数日`);
    if (first > last) rejectFull04bC('invalid', `${what}的 first 不能晚于 last`);
    const every = fields.get('every');
    if (typeof every !== 'number' || !Number.isSafeInteger(every) || every < 1) {
      rejectFull04bC('invalid', `${what}的 every 必须是正整数`);
    }
    const key = requireCleanName(fields.get('key'), `${what}的 key`, FULL04B_C_LIMITS.label);
    if (!initialKeys.has(key)) rejectFull04bC('invalid', `${what}的 key 必须出现在 world.initial 中`);
    const delta = fields.get('delta');
    if (typeof delta !== 'number' || !Number.isSafeInteger(delta)) {
      rejectFull04bC('invalid', `${what}的 delta 必须是安全整数`);
    }
    const place = requireCleanName(fields.get('place'), `${what}的 place`, FULL04B_C_LIMITS.label);
    if (!placeSet.has(place)) rejectFull04bC('invalid', `${what}的 place 必须在 world.places 中`);
    const text = fields.get('text');
    if (typeof text === 'string' && text.length > FULL04B_C_LIMITS.text) rejectFull04bC('limit', `${what}的 text 过长`);
    if (typeof text !== 'string' || text.length === 0 || text.trim().length === 0) {
      rejectFull04bC('invalid', `${what}的 text 必须是非空文本`);
    }
    if (ids.has(id)) rejectFull04bC('conflict', `${what}的 id 与前面重复`);
    ids.add(id);
    const base = { id, first, last, every, key, delta, place, text };
    let rule: Cycle = base;
    const rawWhen = fields.get('when');
    if (rawWhen !== undefined) {
      const whenWhat = `${what}的 when`;
      const whenFields = readCFields(rawWhen, ['key', 'min']);
      if (whenFields === undefined) rejectFull04bC('invalid', `${whenWhat}必须只含 key、min`);
      const whenKey = requireCleanName(whenFields.get('key'), `${whenWhat}的 key`, FULL04B_C_LIMITS.label);
      if (!initialKeys.has(whenKey)) rejectFull04bC('invalid', `${whenWhat}的 key 必须出现在 world.initial 中`);
      const min = whenFields.get('min');
      if (typeof min !== 'number' || !Number.isSafeInteger(min)) {
        rejectFull04bC('invalid', `${whenWhat}的 min 必须是安全整数`);
      }
      rule = { ...base, when: { key: whenKey, min } };
    }
    rules.push(rule);
  }
  return rules;
}

function readFacts(value: unknown, placeSet: ReadonlySet<string>): readonly PublicFact[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) rejectFull04bC('invalid', 'world.facts 必须是数组');
  const raw: readonly unknown[] = value;
  if (raw.length > FULL04B_C_LIMITS.facts) {
    rejectFull04bC('limit', `world.facts 最多 ${FULL04B_C_LIMITS.facts} 条`);
  }
  const facts: PublicFact[] = [];
  const ids = new Set<string>();
  for (let index = 0; index < raw.length; index += 1) {
    const what = `world.facts 第 ${index + 1} 项`;
    const fields = readCFields(raw[index], ['id', 'at', 'place', 'text', 'readerAt'], ['quote']);
    if (fields === undefined) {
      rejectFull04bC('invalid', `${what}必须只含 id、at、place、text、readerAt（可带 quote）`);
    }
    readCQuote(fields, what);
    const id = requireCleanName(fields.get('id'), `${what}的 id`, FULL04B_C_LIMITS.label);
    const at = fields.get('at');
    if (!isDay(at)) rejectFull04bC('invalid', `${what}的 at 必须是非负整数日`);
    const place = requireCleanName(fields.get('place'), `${what}的 place`, FULL04B_C_LIMITS.label);
    if (!placeSet.has(place)) rejectFull04bC('invalid', `${what}的 place 必须在 world.places 中`);
    const text = fields.get('text');
    if (typeof text === 'string' && text.length > FULL04B_C_LIMITS.text) rejectFull04bC('limit', `${what}的 text 过长`);
    if (typeof text !== 'string' || text.length === 0 || text.trim().length === 0) {
      rejectFull04bC('invalid', `${what}的 text 必须是非空文本`);
    }
    const rawReaderAt = fields.get('readerAt');
    let readerAt: number | null;
    if (rawReaderAt === null) {
      readerAt = null;
    } else {
      if (!isDay(rawReaderAt)) rejectFull04bC('invalid', `${what}的 readerAt 必须是 null 或非负整数日`);
      if (rawReaderAt < at) rejectFull04bC('conflict', `${what}的 readerAt 不能早于 at`);
      readerAt = rawReaderAt;
    }
    if (ids.has(id)) rejectFull04bC('conflict', `${what}的 id 与前面重复`);
    ids.add(id);
    facts.push({ id, at, place, text, readerAt });
  }
  return facts;
}

function readNotices(value: unknown, placeSet: ReadonlySet<string>): readonly Notice[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) rejectFull04bC('invalid', 'world.notices 必须是数组');
  const raw: readonly unknown[] = value;
  if (raw.length > FULL04B_C_LIMITS.notices) {
    rejectFull04bC('limit', `world.notices 最多 ${FULL04B_C_LIMITS.notices} 条`);
  }
  const notices: Notice[] = [];
  const ids = new Set<string>();
  for (let index = 0; index < raw.length; index += 1) {
    const what = `world.notices 第 ${index + 1} 项`;
    const fields = readCFields(
      raw[index],
      ['id', 'fact', 'holder', 'to', 'depart', 'received', 'fragment'],
      ['quote'],
    );
    if (fields === undefined) {
      rejectFull04bC('invalid', `${what}必须只含 id、fact、holder、to、depart、received、fragment（可带 quote）`);
    }
    readCQuote(fields, what);
    const id = requireCleanName(fields.get('id'), `${what}的 id`, FULL04B_C_LIMITS.label);
    const fact = requireCleanName(fields.get('fact'), `${what}的 fact`, FULL04B_C_LIMITS.label);
    const holder = requireCleanName(fields.get('holder'), `${what}的 holder`, FULL04B_C_LIMITS.label);
    const to = requireCleanName(fields.get('to'), `${what}的 to`, FULL04B_C_LIMITS.label);
    if (!placeSet.has(to)) rejectFull04bC('invalid', `${what}的 to 必须在 world.places 中`);
    const depart = fields.get('depart');
    if (!isDay(depart)) rejectFull04bC('invalid', `${what}的 depart 必须是非负整数日`);
    const rawReceived = fields.get('received');
    let received: number | null;
    if (rawReceived === null) {
      received = null;
    } else {
      if (!isDay(rawReceived)) rejectFull04bC('invalid', `${what}的 received 必须是 null 或非负整数日`);
      received = rawReceived;
    }
    const fragment = fields.get('fragment');
    if (typeof fragment === 'string' && fragment.length > FULL04B_C_LIMITS.text) rejectFull04bC('limit', `${what}的 fragment 过长`);
    if (typeof fragment !== 'string' || fragment.length === 0 || fragment.trim().length === 0) {
      rejectFull04bC('invalid', `${what}的 fragment 必须是非空文本`);
    }
    if (ids.has(id)) rejectFull04bC('conflict', `${what}的 id 与前面重复`);
    ids.add(id);
    notices.push({ id, fact, holder, to, depart, received, fragment });
  }
  return notices;
}

function readStays(value: unknown, placeSet: ReadonlySet<string>): readonly CStayRow[] | null {
  if (value === undefined) return null;
  if (!Array.isArray(value)) rejectFull04bC('invalid', 'world.stays 必须是数组');
  const raw: readonly unknown[] = value;
  if (raw.length > FULL04B_C_LIMITS.stays) {
    rejectFull04bC('limit', `world.stays 最多 ${FULL04B_C_LIMITS.stays} 段`);
  }
  const rows: CStayRow[] = [];
  for (let index = 0; index < raw.length; index += 1) {
    const what = `world.stays 第 ${index + 1} 项`;
    const fields = readCFields(raw[index], ['person', 'place', 'start', 'end'], ['quote']);
    if (fields === undefined) rejectFull04bC('invalid', `${what}必须只含 person、place、start、end（可带 quote）`);
    readCQuote(fields, what);
    const person = requireCleanName(fields.get('person'), `${what}的 person`, FULL04B_C_BASE_LIMITS.name);
    const place = requireCleanName(fields.get('place'), `${what}的 place`, FULL04B_C_LIMITS.label);
    if (!placeSet.has(place)) rejectFull04bC('invalid', `${what}的 place 必须在 world.places 中`);
    const start = fields.get('start');
    const end = fields.get('end');
    if (!isDay(start) || !isDay(end)) rejectFull04bC('invalid', `${what}的 start 与 end 必须是非负整数日`);
    if (start > end) rejectFull04bC('conflict', `${what}的 start 不能晚于 end`);
    rows.push({ person, place, start, end });
  }
  // 行止一致性：同一人同一天不能同时出现在两个不同地点（含首末日）。
  const byPerson = new Map<string, CStayRow[]>();
  for (const row of rows) {
    const list = byPerson.get(row.person);
    if (list === undefined) byPerson.set(row.person, [row]);
    else list.push(row);
  }
  for (const list of byPerson.values()) {
    const sorted = [...list].sort((left, right) => (
      left.start - right.start || left.end - right.end || (left.place < right.place ? -1 : left.place > right.place ? 1 : 0)
    ));
    const furthest = new Map<string, number>();
    for (const stay of sorted) {
      for (const [place, end] of furthest) {
        if (place !== stay.place && end >= stay.start) {
          rejectFull04bC('conflict', 'world.stays 同一人同日的行止地点互相冲突');
        }
      }
      const previous = furthest.get(stay.place);
      if (previous === undefined || stay.end > previous) furthest.set(stay.place, stay.end);
    }
  }
  return rows;
}

function readWorld(value: unknown): CWorldData {
  if (value === undefined) return emptyWorld();
  const fields = readCFields(
    value,
    ['places', 'roads'],
    ['initial', 'rules', 'facts', 'notices', 'stays', 'quote'],
  );
  if (fields === undefined) {
    rejectFull04bC('invalid', 'world 必须只含 places、roads、initial、rules、facts、notices、stays（可带 quote）');
  }
  readCQuote(fields, 'world');
  const places = readPlaces(fields.get('places'));
  const placeSet = new Set(places);
  const roads = readRoads(fields.get('roads'), placeSet);
  const initial = readInitial(fields.get('initial'));
  const initialKeys = new Set<string>(Object.keys(initial));
  const rules = readRules(fields.get('rules'), initialKeys, placeSet);
  const facts = readFacts(fields.get('facts'), placeSet);
  const notices = readNotices(fields.get('notices'), placeSet);
  const stays = readStays(fields.get('stays'), placeSet);
  return { places, roads, initial, rules, facts, notices, stays };
}

function checkReceiptStays(stays: readonly CStayRow[], notices: readonly { readonly holder: string; readonly to: string; readonly received: number | null }[]): void {
  for (const notice of notices) {
    const received = notice.received;
    if (received === null) continue;
    let covered = false;
    for (const stay of stays) {
      if (stay.person === notice.holder && stay.place === notice.to && stay.start <= received && received <= stay.end) {
        covered = true;
        break;
      }
    }
    if (!covered) {
      rejectFull04bC('conflict', '消息确收与行止不符：无法证明收件人当日在收件地点亲收');
    }
  }
}

function build(input: unknown, use: 'history' | 'scene'): Full04bWorldView {
  // 主控调用时随带 bookProtagonist（本场之外的书中主角）；C 不据此增减消息或见闻。
  const top = readCFields(
    input,
    ['through', 'place', 'people'],
    ['world', 'space', 'bookProtagonist'],
  );
  if (top === undefined) {
    rejectFull04bC('invalid', '世界备料输入必须只含 through、place、people 与可选 bookProtagonist、world、space');
  }

  const through = top.get('through');
  if (!isDay(through)) rejectFull04bC('invalid', 'through 必须是非负安全整数日');
  const place = requireFreeLabel(top.get('place'), 'place', FULL04B_C_BASE_LIMITS.place);
  const people = readCPeople(top.get('people'));
  const bookProtagonist = top.get('bookProtagonist');
  if (bookProtagonist !== undefined && bookProtagonist !== null && typeof bookProtagonist !== 'string') {
    rejectFull04bC('invalid', 'bookProtagonist 必须是字符串或 null');
  }

  const world = readWorld(top.get('world'));

  let reach: readonly Full04bReachRow[] | null = null;
  let space: Full04bWorldView['space'];
  const rawSpace = top.get('space');
  if (rawSpace !== undefined) {
    const projected = full04bProjectSpace(rawSpace, people);
    if (!projected.ok) rejectFull04bC(projected.code, projected.message ?? '局部空间资料不合要求');
    reach = projected.value.reach;
    space = projected.value.space;
  }

  const atlas: Atlas = { edition: EDITION, places: world.places, roads: world.roads };
  const past: PastInput = {
    edition: EDITION,
    through,
    initial: world.initial,
    rules: world.rules,
    facts: world.facts,
    notices: world.notices,
  };
  // 真实调用既有历史与路线：arrival / received / 事实与余额全部来自 history，不在本模块自算。
  const historyResult = evolveHistory(atlas, past, findRoute);
  if (!historyResult.ok) {
    rejectFull04bC(historyResult.code, HISTORY_FAILURE_MESSAGES[historyResult.code] ?? '世界历史推进失败');
  }
  const history = historyResult.value;

  if (world.stays !== null) {
    checkReceiptStays(world.stays, history.notices);
    // 只有本场明确用地图节点作地点时，才可判定同日异地；不能把房名当成另一座城。
    if (use === 'scene' && world.places.includes(place) && world.stays.some(row => people.includes(row.person)
      && row.start <= through && through <= row.end && row.place !== place)) {
      rejectFull04bC('conflict', '入场地点与已知的同日行止不符');
    }
  }

  const allFacts = history.facts.map((fact) => ({
    id: fact.id,
    at: fact.at,
    place: fact.place,
    text: fact.text,
  }));
  const localFacts = history.facts
    .filter((fact) => fact.place === place && fact.at <= through)
    .map((fact) => ({ id: fact.id, at: fact.at, place: fact.place, text: fact.text }));
  const notices: Full04bWorldNoticeView[] = history.notices.map((notice) => ({
    id: notice.id,
    fact: notice.fact,
    holder: notice.holder,
    to: notice.to,
    depart: notice.depart,
    arrival: notice.arrival,
    received: notice.received,
    fragment: notice.fragment,
  }));

  // 只有 history 认定确收（received 非空且 <= through）的收件才进 receivedBy；按收件人分组、保留片段。
  const receiptGroups = new Map<string, CReceiptRow[]>();
  for (const notice of history.notices) {
    if (notice.received === null) continue;
    const row: CReceiptRow = {
      id: notice.id,
      fact: notice.fact,
      fragment: notice.fragment,
      received: notice.received,
    };
    const list = receiptGroups.get(notice.holder);
    if (list === undefined) receiptGroups.set(notice.holder, [row]);
    else list.push(row);
  }
  const receivedBy: Record<string, CReceiptRow[]> = {};
  for (const [holder, list] of receiptGroups) defineCOwn(receivedBy, holder, list);

  return {
    through,
    localFacts,
    allFacts,
    balances: history.balances,
    notices,
    receivedBy,
    reach,
    positions: space?.at ?? null,
    ...(space === undefined ? {} : { space }),
  };
}

/**
 * C 线唯一备料入口：同一截止下的世界历史/地图/消息/局部空间投影。
 * 失败只返回机器码与中文短说明，不回显正文、路径或隐私。
 */
export function buildFull04bWorld(
  input: unknown,
  // 单查历史时 people 是查询范围，不表示人在现场。普通入口装入场景时才要求人在场。
  use: 'history' | 'scene' = 'history',
): Full04bResult<Full04bWorldView> {
  try {
    return { ok: true, value: build(input, use) };
  } catch (error) {
    return full04bCFailure<Full04bWorldView>(error, '世界资料无法读取');
  }
}
