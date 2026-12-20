/**
 * 全线 04B A 线（作者原意、长篇方向与可变构思）的纯领域规则。
 *
 * 这里只回答一件事：把一组“构思更新”并进上一版构思快照，得到一版新的、纯新的快照。
 * 不读写文件、不派发演员、不触达宿主、不保存任何持久画像；会话内的存放与展示由调用方
 * （writing_scene_prep.conceive）负责。`previous === null` 表示本会话还没有构思。
 *
 * 五类作者/主笔分层（同一段内容不得同时落在两类）：
 *  - fixed       作者已定条件（主笔不得改）
 *  - delegated   作者委托主笔补足的空处（主笔可填）
 *  - reserved    作者保留未定（主笔不得替作者写定）
 *  - unrevealed  作者已定但暂不揭（仍属作者已定，不进演员材料）
 *  - tentative   主笔暂想（可改可撤，不是情节结论）
 *
 * direction 是主笔暂想或作者方向，同样不是必经情节或结论；origin 记来路（缺省 writer）。
 * 已定身份只有 protagonist 受硬保护：作者定下的主角（basis:'author'）不能被后来的
 * 方向/委托顶替，除非作者明确改定（authorChanged:true 且 basis:'author'）。
 *
 * 归一比较口径（判重 / reserved 包含判定）：NFKC → 小写 → 去掉全部空白、Unicode 标点与符号。
 * 条目在各字段内做显式 trim 与换行归一（CRLF→LF），不做其他改写；这属于本模块的明确规范，
 * 不是静默裁剪。标签里的长度均按 Unicode 码点计。
 */

import type {
  Full04bBasisClass,
  Full04bCode,
  Full04bConceptionState,
  Full04bDirectionView,
  Full04bIntent,
  Full04bResult,
} from './full04b-core-contract.js';

/** 五类内容层的固定顺序（错误信息与遍历用）。 */
export const FULL04B_CONCEPTION_CLASSES: readonly Full04bBasisClass[] = [
  'fixed',
  'delegated',
  'reserved',
  'unrevealed',
  'tentative',
];

export type Full04bConceptionClass = Full04bBasisClass;

/** 构思各字段的硬上限（码点/条数）。调用方展示与测试共用同一份数字。 */
export const FULL04B_CONCEPTION_LIMITS = {
  premise: 4000,
  directionText: 2000,
  directionAside: 400,
  focus: 200,
  categoryItems: 64,
  categoryItem: 400,
  protagonistName: 80,
} as const;

/** 顶层更新允许的键；其余一律 invalid（不回显键名，免得把敏感正文带进 message）。 */
export const FULL04B_CONCEPTION_UPDATE_KEYS = [
  'intent',
  'premise',
  'fixed',
  'delegated',
  'reserved',
  'unrevealed',
  'tentative',
  'direction',
  'focus',
  'protagonist',
  'authorChanged',
] as const;

const UPDATE_KEY_SET: ReadonlySet<string> = new Set<string>(FULL04B_CONCEPTION_UPDATE_KEYS);

/* -------------------------------------------------------------------------- */
/* 错误与结果                                                                  */
/* -------------------------------------------------------------------------- */

class ConceptionProblem extends Error {
  readonly code: Full04bCode;

  constructor(code: Full04bCode, message: string) {
    super(message);
    this.name = 'ConceptionProblem';
    this.code = code;
  }
}

function reject(code: Full04bCode, message: string): never {
  throw new ConceptionProblem(code, message);
}

/* -------------------------------------------------------------------------- */
/* 文本归一与安全读取                                                          */
/* -------------------------------------------------------------------------- */

function normalizeLineBreaks(value: string): string {
  return value.replace(/\r\n?/g, '\n');
}

/** 长度按 Unicode 码点计；先看 UTF-16 长度做快速放行，超长再逐码点早停。 */
function exceedsCodePoints(value: string, max: number): boolean {
  if (value.length <= max) return false;
  let count = 0;
  for (const _ch of value) {
    count += 1;
    if (count > max) return true;
  }
  return false;
}

function codePointCount(value: string): number {
  let count = 0;
  for (const _ch of value) count += 1;
  return count;
}

const COMPARE_STRIP = /[\s\p{P}\p{S}]+/gu;

/**
 * “同一段内容”的比较键：NFKC 归一 → 小写 → 去掉全部空白、Unicode 标点与符号。
 * 例：“她，最后留不留在镇上？”与“她最后留不留在镇上”得到同一个键。
 */
export function full04bConceptionCompareKey(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(COMPARE_STRIP, '');
}

interface SafeRecord {
  readonly keys: readonly string[];
  readonly values: ReadonlyMap<string, unknown>;
}

/**
 * 只接受普通对象（Object.prototype 或 null 原型）：拒绝数组、类实例/自定义原型、
 * 符号键与取值器（getter/setter）。字段值只从属性描述符的 value 读取，绝不触发访问器。
 * 返回自己的字段名与值；任何异形都返回 null，由调用方转成 invalid。
 */
function readPlainObject(value: unknown): SafeRecord | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return null;
  const keys: string[] = [];
  const values = new Map<string, unknown>();
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string') return null;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || !('value' in descriptor)) return null;
    keys.push(key);
    values.set(key, descriptor.value);
  }
  return { keys, values };
}

/* -------------------------------------------------------------------------- */
/* 字段解析                                                                    */
/* -------------------------------------------------------------------------- */

function parseIntent(raw: unknown): Full04bIntent {
  if (raw === 'discuss' || raw === 'prose' || raw === 'scene') return raw;
  return reject('invalid', 'intent 只能是 discuss、prose 或 scene');
}

/** premise：字符串或 null；空白视同清空（null）；显式 trim 后保留原文（仅换行归一）。 */
function parsePremiseField(raw: unknown): string | null {
  if (raw === null) return null;
  if (typeof raw !== 'string') return reject('invalid', 'premise 必须是字符串或 null');
  const text = normalizeLineBreaks(raw).trim();
  if (text.length === 0) return null;
  if (exceedsCodePoints(text, FULL04B_CONCEPTION_LIMITS.premise)) {
    return reject('limit', `premise 最多 ${FULL04B_CONCEPTION_LIMITS.premise} 字`);
  }
  return text;
}

/** focus：字符串或 null；空白视同清空（null）。 */
function parseFocusField(raw: unknown): string | null {
  if (raw === null) return null;
  if (typeof raw !== 'string') return reject('invalid', 'focus 必须是字符串或 null');
  const text = normalizeLineBreaks(raw).trim();
  if (text.length === 0) return null;
  if (exceedsCodePoints(text, FULL04B_CONCEPTION_LIMITS.focus)) {
    return reject('limit', `focus 最多 ${FULL04B_CONCEPTION_LIMITS.focus} 字`);
  }
  return text;
}

function readRequiredText(raw: unknown, field: string, max: number): string {
  if (typeof raw !== 'string') return reject('invalid', `${field} 必须是字符串`);
  const text = normalizeLineBreaks(raw).trim();
  if (text.length === 0) return reject('invalid', `${field} 不能为空`);
  if (exceedsCodePoints(text, max)) return reject('limit', `${field} 最多 ${max} 字`);
  return text;
}

/** direction 的可选短注：缺省 / null / 空白视同未提供；有内容则 trim 并限长。 */
function readOptionalText(raw: unknown, field: string, max: number): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'string') return reject('invalid', `${field} 必须是字符串`);
  const text = normalizeLineBreaks(raw).trim();
  if (text.length === 0) return undefined;
  if (exceedsCodePoints(text, max)) return reject('limit', `${field} 最多 ${max} 字`);
  return text;
}

interface DirectionShape {
  text: string;
  origin: 'author' | 'writer';
  whyNow?: string;
  uncertain?: string;
}

/** direction 对象整体替换上一版；origin 缺省 writer。 */
function parseDirectionField(raw: unknown): Full04bDirectionView {
  const record = readPlainObject(raw);
  if (record === null) return reject('invalid', 'direction 必须是对象或 null');
  for (const key of record.keys) {
    if (key !== 'text' && key !== 'whyNow' && key !== 'uncertain' && key !== 'origin') {
      return reject('invalid', 'direction 含未知字段');
    }
  }
  const text = readRequiredText(
    record.values.get('text'),
    'direction.text',
    FULL04B_CONCEPTION_LIMITS.directionText,
  );
  const whyNow = readOptionalText(
    record.values.get('whyNow'),
    'direction.whyNow',
    FULL04B_CONCEPTION_LIMITS.directionAside,
  );
  const uncertain = readOptionalText(
    record.values.get('uncertain'),
    'direction.uncertain',
    FULL04B_CONCEPTION_LIMITS.directionAside,
  );
  const originRaw = record.values.get('origin');
  let origin: 'author' | 'writer' = 'writer';
  if (originRaw !== undefined && originRaw !== null) {
    if (originRaw !== 'author' && originRaw !== 'writer') {
      return reject('invalid', 'direction.origin 只能是 author 或 writer');
    }
    origin = originRaw;
  }
  const view: DirectionShape = { text, origin };
  if (whyNow !== undefined) view.whyNow = whyNow;
  if (uncertain !== undefined) view.uncertain = uncertain;
  return view;
}

interface ProtagonistPatch {
  readonly name: string;
  readonly basis: 'author' | 'delegated';
}

/** protagonist 更新项：{name, basis}；name 单行、trim、≤80 码点。 */
function parseProtagonistPatch(raw: unknown): ProtagonistPatch {
  const record = readPlainObject(raw);
  if (record === null) return reject('invalid', 'protagonist 必须是 {name, basis} 对象或 null');
  for (const key of record.keys) {
    if (key !== 'name' && key !== 'basis') return reject('invalid', 'protagonist 含未知字段');
  }
  const nameRaw = record.values.get('name');
  const basisRaw = record.values.get('basis');
  if (typeof nameRaw !== 'string') return reject('invalid', 'protagonist.name 必须是字符串');
  const name = nameRaw.trim();
  if (name.length === 0) return reject('invalid', 'protagonist.name 不能为空');
  if (exceedsCodePoints(name, FULL04B_CONCEPTION_LIMITS.protagonistName)) {
    return reject('limit', `protagonist.name 最多 ${FULL04B_CONCEPTION_LIMITS.protagonistName} 字`);
  }
  if (/[\u0000-\u001f\u007f]/.test(name)) {
    return reject('invalid', 'protagonist.name 只能是单行文本');
  }
  if (basisRaw !== 'author' && basisRaw !== 'delegated') {
    return reject('invalid', 'protagonist.basis 只能是 author 或 delegated');
  }
  return { name, basis: basisRaw };
}

function readAuthorChanged(raw: unknown): boolean {
  if (raw === undefined || raw === null) return false;
  if (typeof raw !== 'boolean') return reject('invalid', 'authorChanged 必须是布尔值');
  return raw;
}

/**
 * 读一组分类条目：必须是普通、无空位的字符串数组（不接受稀疏数组、额外属性或访问器），
 * 条数 ≤64、每项 trim 后非空且 ≤400 码点、且不能只有空白/标点（否则比较键为空）。
 */
function readCategory(raw: unknown, category: Full04bConceptionClass): string[] {
  if (!Array.isArray(raw)) return reject('invalid', `${category} 必须是字符串数组`);
  const length = raw.length;
  if (length > FULL04B_CONCEPTION_LIMITS.categoryItems) {
    return reject('limit', `${category} 最多 ${FULL04B_CONCEPTION_LIMITS.categoryItems} 条`);
  }
  if (Reflect.ownKeys(raw).length !== length + 1) {
    return reject('invalid', `${category} 必须是普通字符串数组`);
  }
  const items: string[] = [];
  for (let index = 0; index < length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(raw, String(index));
    if (descriptor === undefined || !('value' in descriptor)) {
      return reject('invalid', `${category} 必须是普通字符串数组`);
    }
    const rawItem = descriptor.value;
    if (typeof rawItem !== 'string') {
      return reject('invalid', `${category} 第 ${index + 1} 项必须是字符串`);
    }
    const item = normalizeLineBreaks(rawItem).trim();
    if (item.length === 0) return reject('invalid', `${category} 第 ${index + 1} 项不能为空`);
    if (exceedsCodePoints(item, FULL04B_CONCEPTION_LIMITS.categoryItem)) {
      return reject('limit', `${category} 第 ${index + 1} 项最多 ${FULL04B_CONCEPTION_LIMITS.categoryItem} 字`);
    }
    if (full04bConceptionCompareKey(item).length === 0) {
      return reject('invalid', `${category} 第 ${index + 1} 项不能只有空白或标点`);
    }
    items.push(item);
  }
  return items;
}

/* -------------------------------------------------------------------------- */
/* 上一版状态读取                                                              */
/* -------------------------------------------------------------------------- */

function parseStoredName(raw: unknown): string {
  if (typeof raw !== 'string') return reject('invalid', '既有构思状态无效');
  const name = raw.trim();
  if (
    name.length === 0
    || exceedsCodePoints(name, FULL04B_CONCEPTION_LIMITS.protagonistName)
    || /[\u0000-\u001f\u007f]/.test(name)
  ) {
    return reject('invalid', '既有构思状态无效');
  }
  return name;
}

function emptyConceptionState(): Full04bConceptionState {
  return {
    revision: 0,
    intent: 'discuss',
    premise: null,
    fixed: [],
    delegated: [],
    reserved: [],
    unrevealed: [],
    tentative: [],
    direction: null,
    focus: null,
    protagonist: null,
    protagonistBasis: null,
  };
}

/**
 * 防御性读取上一版状态：只认已知字段（忽略调用方另挂的标注字段），逐项校验类型与上限。
 * 上一版应是本模块此前的成功输出；若被篡改成不自洽的形状，一律 invalid。
 */
function readPreviousState(value: unknown): Full04bConceptionState {
  const record = readPlainObject(value);
  if (record === null) return reject('invalid', '既有构思状态无效');

  const revisionRaw = record.values.get('revision');
  if (typeof revisionRaw !== 'number' || !Number.isSafeInteger(revisionRaw) || revisionRaw < 0) {
    return reject('invalid', '既有构思状态无效');
  }
  const intentRaw = record.values.get('intent');
  if (intentRaw !== 'discuss' && intentRaw !== 'prose' && intentRaw !== 'scene') {
    return reject('invalid', '既有构思状态无效');
  }

  const premiseRaw = record.values.get('premise');
  const premise = premiseRaw === undefined || premiseRaw === null ? null : parsePremiseField(premiseRaw);

  const readStoredCategory = (name: Full04bConceptionClass): string[] => {
    const raw = record.values.get(name);
    if (raw === undefined || raw === null) return [];
    return readCategory(raw, name);
  };

  const directionRaw = record.values.get('direction');
  let direction: Full04bDirectionView | null = null;
  if (directionRaw !== undefined && directionRaw !== null) direction = parseDirectionField(directionRaw);

  const focusRaw = record.values.get('focus');
  const focus = focusRaw === undefined || focusRaw === null ? null : parseFocusField(focusRaw);

  const protagonistRaw = record.values.get('protagonist');
  let protagonist: string | null = null;
  if (protagonistRaw !== undefined && protagonistRaw !== null) protagonist = parseStoredName(protagonistRaw);

  const basisRaw = record.values.get('protagonistBasis');
  let protagonistBasis: 'author' | 'delegated' | null = null;
  if (basisRaw === 'author' || basisRaw === 'delegated') protagonistBasis = basisRaw;
  else if (basisRaw !== undefined && basisRaw !== null) return reject('invalid', '既有构思状态无效');

  if (protagonist === null && protagonistBasis !== null) return reject('invalid', '既有构思状态无效');
  if (protagonist !== null && protagonistBasis === null) return reject('invalid', '既有构思状态无效');

  return {
    revision: revisionRaw,
    intent: intentRaw,
    premise,
    fixed: readStoredCategory('fixed'),
    delegated: readStoredCategory('delegated'),
    reserved: readStoredCategory('reserved'),
    unrevealed: readStoredCategory('unrevealed'),
    tentative: readStoredCategory('tentative'),
    direction,
    focus,
    protagonist,
    protagonistBasis,
  };
}

/* -------------------------------------------------------------------------- */
/* 不变量：分类不重叠、保留未定不被抢答                                        */
/* -------------------------------------------------------------------------- */

/**
 * 归一后相等 → 重叠；或较短一方 ≥4 码点且被另一方包含 → 重叠（双向）。
 * 4 码点门槛沿用现有 reservedOverlap 的思路，避免两三个字的巧合（如地名）误杀；
 * 相等不受门槛限制（哪怕只有一个字，重复就是重复）。
 */
function reservedOverlapKey(candidateKey: string, reservedKey: string): boolean {
  if (candidateKey.length === 0 || reservedKey.length === 0) return false;
  if (candidateKey === reservedKey) return true;
  const candidateIsShorter = candidateKey.length <= reservedKey.length;
  const shorter = candidateIsShorter ? candidateKey : reservedKey;
  const longer = candidateIsShorter ? reservedKey : candidateKey;
  if (codePointCount(shorter) < 4) return false;
  return longer.includes(shorter);
}

function assertConceptionInvariants(state: Full04bConceptionState): void {
  if (state.protagonist === null) {
    if (state.protagonistBasis !== null) return reject('invalid', '构思状态的主角依据不一致');
  } else if (state.protagonistBasis !== 'author' && state.protagonistBasis !== 'delegated') {
    return reject('invalid', '构思状态的主角依据不一致');
  }

  // 1) 五类之间同一内容只能出现一次；同类重复同样拒绝。
  const seen = new Map<string, { readonly category: Full04bConceptionClass; readonly index: number }>();
  for (const category of FULL04B_CONCEPTION_CLASSES) {
    const items = state[category];
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      if (item === undefined) continue;
      const key = full04bConceptionCompareKey(item);
      const prior = seen.get(key);
      if (prior !== undefined) {
        if (prior.category === category) {
          return reject('conflict', `${category} 中第 ${prior.index + 1} 项与第 ${index + 1} 项内容重复`);
        }
        return reject('conflict', `同一内容不能同时出现在 ${prior.category} 与 ${category} 两类`);
      }
      seen.set(key, { category, index });
    }
  }

  // 2) 保留未定（reserved）不得被主笔暂想或方向抢先写定。
  if (state.reserved.length === 0) return;
  const reservedKeys: string[] = [];
  for (const item of state.reserved) {
    const key = full04bConceptionCompareKey(item);
    if (key.length > 0) reservedKeys.push(key);
  }
  if (reservedKeys.length === 0) return;

  const hitsReserved = (value: string): boolean => {
    const key = full04bConceptionCompareKey(value);
    if (key.length === 0) return false;
    for (const reservedKey of reservedKeys) {
      if (reservedOverlapKey(key, reservedKey)) return true;
    }
    return false;
  };

  for (let index = 0; index < state.tentative.length; index += 1) {
    const item = state.tentative[index];
    if (item === undefined) continue;
    if (hitsReserved(item)) {
      return reject('conflict', `tentative 第 ${index + 1} 项与作者保留事项重叠；保留未定不能被暂想抢先写定`);
    }
  }

  const direction = state.direction;
  if (direction !== null) {
    const fields: readonly (readonly [string, string | undefined])[] = [
      ['direction.text', direction.text],
      ['direction.whyNow', direction.whyNow],
      ['direction.uncertain', direction.uncertain],
    ];
    for (const [field, value] of fields) {
      if (value === undefined) continue;
      if (hitsReserved(value)) {
        return reject('conflict', `${field} 与作者保留事项重叠；保留未定不能被方向抢先写定`);
      }
    }
  }
}

/* -------------------------------------------------------------------------- */
/* 一次成功的更新                                                              */
/* -------------------------------------------------------------------------- */

interface DirectionShapeView {
  text: string;
  origin: 'author' | 'writer';
  whyNow?: string;
  uncertain?: string;
}

function cloneDirection(direction: Full04bDirectionView | null): Full04bDirectionView | null {
  if (direction === null) return null;
  const copy: DirectionShapeView = { text: direction.text, origin: direction.origin };
  if (direction.whyNow !== undefined) copy.whyNow = direction.whyNow;
  if (direction.uncertain !== undefined) copy.uncertain = direction.uncertain;
  return copy;
}

/**
 * 计算下一版状态（此时只做字段已解析后的纯合并；不变量在返回前统一校验）：
 * - 未提供的字段沿用上一版（值为 undefined 视同未提供）；null 才清空 direction/focus/protagonist/premise；
 * - fixed/delegated/reserved/unrevealed/tentative 以整表替换（[] 清空）；
 * - 作者已定主角（protagonistBasis:'author'）不可被顶替或清空，除非 authorChanged===true
 *   且本次对象 basis==='author'；同名更新一律保留 author 依据。
 */
function advance(previous: Full04bConceptionState, patch: SafeRecord): Full04bConceptionState {
  if (previous.revision >= Number.MAX_SAFE_INTEGER) {
    return reject('limit', '构思修订号已达上限');
  }
  const provided = (key: string): boolean => {
    if (!patch.values.has(key)) return false;
    return patch.values.get(key) !== undefined;
  };
  const value = (key: string): unknown => patch.values.get(key);

  const intent = provided('intent') ? parseIntent(value('intent')) : previous.intent;
  const premise = provided('premise') ? parsePremiseField(value('premise')) : previous.premise;
  const fixed = provided('fixed') ? readCategory(value('fixed'), 'fixed') : [...previous.fixed];
  const delegated = provided('delegated')
    ? readCategory(value('delegated'), 'delegated')
    : [...previous.delegated];
  const reserved = provided('reserved') ? readCategory(value('reserved'), 'reserved') : [...previous.reserved];
  const unrevealed = provided('unrevealed')
    ? readCategory(value('unrevealed'), 'unrevealed')
    : [...previous.unrevealed];
  const tentative = provided('tentative')
    ? readCategory(value('tentative'), 'tentative')
    : [...previous.tentative];

  let direction: Full04bDirectionView | null;
  if (provided('direction')) {
    const raw = value('direction');
    direction = raw === null ? null : parseDirectionField(raw);
  } else {
    direction = cloneDirection(previous.direction);
  }

  const focus = provided('focus') ? parseFocusField(value('focus')) : previous.focus;
  const authorChanged = provided('authorChanged') ? readAuthorChanged(value('authorChanged')) : false;

  let protagonist: string | null = previous.protagonist;
  let protagonistBasis: 'author' | 'delegated' | null = previous.protagonistBasis;
  if (provided('protagonist')) {
    const raw = value('protagonist');
    if (raw === null) {
      if (previous.protagonistBasis === 'author' && !authorChanged) {
        return reject('conflict', '作者已定主角不能由主笔清空；只有作者明确改定才能更换或清空');
      }
      protagonist = null;
      protagonistBasis = null;
    } else {
      const incoming = parseProtagonistPatch(raw);
      if (previous.protagonistBasis === 'author' && previous.protagonist !== null) {
        if (incoming.name === previous.protagonist) {
          // 同类同名：保留 author 依据，主笔不能把作者已定的主角降格为委托。
          protagonist = previous.protagonist;
          protagonistBasis = 'author';
        } else if (authorChanged && incoming.basis === 'author') {
          // 只有作者本人明确改定（两个标记同时成立）才允许换人。
          protagonist = incoming.name;
          protagonistBasis = 'author';
        } else {
          return reject('conflict', '作者已定主角不可被后一次构思覆盖；只有作者明确改定才能更换');
        }
      } else if (incoming.basis === 'author') {
        // 原先没有，或只是委托主笔起的名字：作者现在定下这个名字。
        protagonist = incoming.name;
        protagonistBasis = 'author';
      } else {
        // 委托主笔补足的名字可被主笔再调整，但依据仍是 delegated。
        protagonist = incoming.name;
        protagonistBasis = 'delegated';
      }
    }
  }

  return {
    revision: previous.revision + 1,
    intent,
    premise,
    fixed,
    delegated,
    reserved,
    unrevealed,
    tentative,
    direction,
    focus,
    protagonist,
    protagonistBasis,
  };
}

/* -------------------------------------------------------------------------- */
/* 公开入口                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 把一条构思更新并进上一版构思快照（会话内可修订，不是永久画像）。
 *
 * update 只允许 FULL04B_CONCEPTION_UPDATE_KEYS 里的顶层键；不认识的键、错型、超限、
 * 五类重叠、保留未定被抢答、作者已定主角被覆盖 → 相应 invalid / limit / conflict，
 * message 只含字段名、序号与上限，不回显任何正文。成功必得纯新对象与纯新数组，
 * revision = previous.revision + 1（previous=null 时从 1 起）；不改入参。
 */
export function applyFull04bConception(
  previous: Full04bConceptionState | null,
  update: unknown,
): Full04bResult<Full04bConceptionState> {
  try {
    const previousRaw: unknown = previous;
    const prior = previousRaw === null || previousRaw === undefined
      ? emptyConceptionState()
      : readPreviousState(previousRaw);

    const record = readPlainObject(update);
    if (record === null) return reject('invalid', '构思更新必须是普通对象');
    for (const key of record.keys) {
      if (!UPDATE_KEY_SET.has(key)) return reject('invalid', '构思更新含未知字段');
    }

    const next = advance(prior, record);
    assertConceptionInvariants(next);
    return { ok: true, value: next };
  } catch (error) {
    if (error instanceof ConceptionProblem) {
      return { ok: false, code: error.code, message: error.message };
    }
    // 不把异常栈、原文或路径带出去；只能报静态的格式失败。
    return { ok: false, code: 'invalid', message: '构思更新无效' };
  }
}

/**
 * 当前构思离“可以进入本场备料/正文”还缺什么（只给主笔看的提醒，不是拦截）：
 * - intent === 'discuss'（只聊方向）不要求主角，也不要求本场名单；
 * - intent 为 'prose' 或 'scene' 时，protagonist 缺失 → ['protagonist']。
 * 本场 people / 地点 / 截止点不在这份构思状态里，由 prepare 另收，不在本函数范围。
 * 传入 null/undefined（尚未构思）按默认 discuss 处理，返回 []。
 */
export function full04bConceptionMissing(
  state: Full04bConceptionState | null | undefined,
): string[] {
  if (state === null || state === undefined) return [];
  const intent: unknown = state.intent;
  if (intent !== 'prose' && intent !== 'scene') return [];
  const protagonist: unknown = state.protagonist;
  if (typeof protagonist !== 'string' || protagonist.trim().length === 0) return ['protagonist'];
  return [];
}
