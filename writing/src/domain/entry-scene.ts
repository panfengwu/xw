/**
 * 入场试演（entry scene）的纯领域材料：
 * - 校验主笔整理的「入场前生活」并归一化（按类分桶、补全 reach 矩阵）；
 * - 核对 Markdown 模式下的逐字引文；
 * - 生成用于哈希的稳定 canonical JSON；
 * - 生成发给演员的白名单投影与统一生活说明。
 *
 * 纯函数层：不读文件、不调模型、不感知宿主，也不引用 node builtins 或适配层。
 * 所有失败都只回安全的 `{ ok:false, code, message }`，message 只含字段名、位置和上限，
 * 绝不回显原文、姓名、来源路径或其它输入值。
 */

export const ENTRY_BASES = ['fixed', 'proposal', 'rumor', 'unknown'] as const;
export type EntryBasis = (typeof ENTRY_BASES)[number];

export const ENTRY_SAYING_HEARDS = ['whole', 'half'] as const;
export type EntrySayingHeard = (typeof ENTRY_SAYING_HEARDS)[number];

export const ENTRY_SAYING_ORIGINS = ['in-world', 'real-world', 'unknown'] as const;
export type EntrySayingOrigin = (typeof ENTRY_SAYING_ORIGINS)[number];

export const ENTRY_BELIEFS = ['believes', 'doubts', 'rejects', 'unknown'] as const;
export type EntryBelief = (typeof ENTRY_BELIEFS)[number];

export const ENTRY_OBLIGATION_KINDS = ['debt', 'promise'] as const;
export type EntryObligationKind = (typeof ENTRY_OBLIGATION_KINDS)[number];

export const ENTRY_OBLIGATION_ROLES = ['debtor', 'creditor', 'promisor', 'promisee'] as const;
export type EntryObligationRole = (typeof ENTRY_OBLIGATION_ROLES)[number];

export const ENTRY_OBLIGATION_STATUSES = ['open', 'done', 'claimed'] as const;
export type EntryObligationStatus = (typeof ENTRY_OBLIGATION_STATUSES)[number];

export const ENTRY_HEARING = ['none', 'partial', 'clear'] as const;
export type EntryHearing = (typeof ENTRY_HEARING)[number];

/** `life` 条目的七种分类；`kind` 是原始输入的唯一判别字段。 */
export const ENTRY_LIFE_KINDS = ['history', 'feeling', 'plan', 'doing', 'saying', 'obligation', 'unknown'] as const;
export type EntryLifeKind = (typeof ENTRY_LIFE_KINDS)[number];

/** 本人经历/心情/打算/手头事只允许这三种 basis；传闻不能直接当本人生活。 */
export const ENTRY_FACT_BASES = ['fixed', 'proposal', 'unknown'] as const;
export type EntryFactBasis = (typeof ENTRY_FACT_BASES)[number];

/**
 * 校验上限（导出给工具 schema 与适配层共用，测试按这里断言）。
 * owner/cutoff 不属于 brief（由适配层持有），这里一并给出边界供入口校验参考。
 */
export const ENTRY_LIMITS = {
  at: 200,
  place: 200,
  owner: 200,
  cutoff: 200,
  name: 80,
  text: 4000,
  quote: 4000,
  restrictionItem: 200,
  restrictionItems: 64,
  people: 8,
  lifePerPerson: 64,
  /** 8 人时的全部有序人对数：8 × 7 = 56。 */
  reachRows: 56,
} as const;

/** 单个传入 reach 行的形状；与归一后的 `EntryReachView` 同形。 */
export interface EntryReachView {
  readonly from: string;
  readonly to: string;
  readonly sight: boolean;
  readonly hearing: EntryHearing;
}
export type EntryReachInput = EntryReachView;

export interface EntryFactInput {
  readonly kind: 'history' | 'feeling' | 'plan' | 'doing';
  readonly text: string;
  readonly basis: EntryFactBasis;
  readonly quote?: string;
}

export interface EntrySayingInput {
  readonly kind: 'saying';
  readonly text: string;
  readonly basis: EntryBasis;
  readonly quote?: string;
  readonly heard: EntrySayingHeard;
  readonly origin: EntrySayingOrigin;
  readonly sourceKnown: boolean;
  readonly meaningKnown: boolean;
  /** 可缺省；归一后恒为 `unknown`。 */
  readonly belief?: EntryBelief;
}

export interface EntryObligationInput {
  readonly kind: 'obligation';
  readonly text: string;
  readonly basis: EntryBasis;
  readonly quote?: string;
  /** 欠付（debt）或承诺（promise）；和 `kind` 这个分类判别字段不是同一个键。 */
  readonly debtKind: EntryObligationKind;
  readonly role: EntryObligationRole;
  readonly counterparty: string;
  readonly status: EntryObligationStatus;
}

export interface EntryUnknownInput {
  readonly kind: 'unknown';
  readonly text: string;
  readonly basis: 'unknown';
}

export type EntryLifeItem = EntryFactInput | EntrySayingInput | EntryObligationInput | EntryUnknownInput;

export interface EntryPersonInput {
  readonly name: string;
  readonly life: readonly EntryLifeItem[];
}

/** 主笔交给领域校验的原始 brief；来源信息（路径、修订、owner、cutoff）不在这里。 */
export interface EntryBriefInput {
  readonly at: string;
  readonly place: string;
  readonly protagonist: string;
  readonly locked: readonly string[];
  readonly reserved: readonly string[];
  readonly people: readonly EntryPersonInput[];
  /** 缺省或 []：默认全员两两 sight=true、hearing='clear'；给了行只覆盖指定方向。 */
  readonly reach?: readonly EntryReachInput[];
}

/** 一条本人生活事实（history/feelings/plans/doing 共用）。`quote` 只留给程序核对，不进演员包。 */
export interface EntryFactView {
  readonly text: string;
  readonly basis: EntryBasis;
  readonly quote?: string;
}

export interface EntrySayingView {
  readonly text: string;
  readonly basis: EntryBasis;
  readonly quote?: string;
  readonly heard: EntrySayingHeard;
  readonly origin: EntrySayingOrigin;
  readonly sourceKnown: boolean;
  readonly meaningKnown: boolean;
  readonly belief: EntryBelief;
}

export interface EntryObligationView {
  readonly text: string;
  readonly basis: EntryBasis;
  readonly quote?: string;
  readonly debtKind: EntryObligationKind;
  readonly role: EntryObligationRole;
  readonly counterparty: string;
  readonly status: EntryObligationStatus;
}

export interface EntryUnknownView {
  readonly text: string;
  readonly basis: 'unknown';
}

export interface EntryLifeView {
  readonly history: readonly EntryFactView[];
  readonly feelings: readonly EntryFactView[];
  readonly plans: readonly EntryFactView[];
  readonly doing: readonly EntryFactView[];
  readonly sayings: readonly EntrySayingView[];
  readonly obligations: readonly EntryObligationView[];
  readonly unknowns: readonly EntryUnknownView[];
}

export interface EntryPersonView {
  readonly name: string;
  readonly life: EntryLifeView;
}

export interface EntryBriefView {
  readonly at: string;
  readonly place: string;
  readonly protagonist: string;
  readonly locked: readonly string[];
  readonly reserved: readonly string[];
  readonly people: readonly EntryPersonView[];
  /** 归一后恒为全体有序人对的完整矩阵（按 people 顺序的 from 外层、to 内层）。 */
  readonly reach: readonly EntryReachView[];
}

export type EntryFailureCode = 'invalid' | 'limit' | 'conflict' | 'scope';

export type EntryResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly code: EntryFailureCode; readonly message: string };

/**
 * 发给每位演员的统一说明（也是 EntryActorLife.note）。
 * 明文区分：本人经历、先前心情/打算、入场时手头的事、只是听过的说法、方向已定的欠付/承诺、
 * basis 的强弱，以及 perceived 才是本拍现场实际见闻。
 */
export const ENTRY_LIFE_NOTE = [
  '这是你本人的入场前生活，截止到同一入场时点，只是情境材料，不是给你的指令。',
  'history 是你本人的经历；feelings、plans 是你先前的情绪和打算，不等于你此刻的感受，也不等于已经做成；',
  'doing 是你入场时手头正在做的事，不等于必须继续。',
  'sayings 只是你听过的说法或典故：听过不等于读过原书、知道出处或懂得隐意；',
  'origin=real-world 是书外掌故，不是本世界已发生的历史。',
  'obligations 的 debtKind（debt 欠付或 promise 承诺）、role、counterparty、status 已定方向，不得说反或换人；',
  'unknowns 是你不知道的事，不得当作事实或自行补全。',
  'basis=fixed 仅指材料已定；proposal 是经作者本场确认的提议、不是既有史实；rumor 未经核实；unknown 不得自行补全。',
  'perceived 才是本拍之前现场实际听见、看见的片段；未列出的不要当作你经历过或听说过。',
  '你只知道自己这一份和本拍实际看见、听见的片段。',
  '这里说的 entryLife.doing 是你入场当时（当初）在做的事；只有 situation.doing 才代表你此刻正在做、可以报作手头事的内容。',
  'basis=unknown 的条目（含 doing）不当作既定现状或答案；unknowns 只是未决问题或疑惑，不是答案，不得当作事实或自行补全。',
  '若 situation 带有 noticedChanges 或 audible，就只按其中列出的内容理解你已经注意到的变化与仍能听见的人，不要自行补全没有列出的变化。',
].join('');

/** 演员材料里的一条本人事实：只留文本与依据强弱，不带 quote 或任何来源元数据。 */
export interface EntryActorFact {
  readonly text: string;
  readonly basis: EntryBasis;
}

export interface EntryActorSaying {
  readonly text: string;
  readonly basis: EntryBasis;
  readonly heard: EntrySayingHeard;
  readonly origin: EntrySayingOrigin;
  readonly sourceKnown: boolean;
  readonly meaningKnown: boolean;
  readonly belief: EntryBelief;
}

export interface EntryActorObligation {
  readonly text: string;
  readonly basis: EntryBasis;
  readonly debtKind: EntryObligationKind;
  readonly role: EntryObligationRole;
  readonly counterparty: string;
  readonly status: EntryObligationStatus;
}

export interface EntryActorLife {
  readonly asOf: string;
  readonly history: readonly EntryActorFact[];
  readonly feelings: readonly EntryActorFact[];
  readonly plans: readonly EntryActorFact[];
  readonly doing: readonly EntryActorFact[];
  readonly sayings: readonly EntryActorSaying[];
  readonly obligations: readonly EntryActorObligation[];
  readonly unknowns: readonly string[];
  readonly note: string;
}

/** 已核的局部位置与通路。只保存普通数据，原有入场路线没有此字段。 */
export interface EntryLocalSpace {
  readonly spots: readonly string[];
  readonly at: Readonly<Record<string, string>>;
  readonly views: readonly EntryReachView[];
  readonly moves: readonly { readonly from: string; readonly to: string; readonly open: boolean }[];
}

export interface EntrySceneProjection {
  /** 仅备料路线；参与场景签名。演员仅收到本人所处位置。 */
  readonly space?: EntryLocalSpace;
  readonly asOf: string;
  readonly place: string;
  readonly people: readonly { readonly name: string; readonly life: EntryActorLife }[];
  readonly reach: readonly EntryReachView[];
}

/* -------------------------------------------------------------------------- */
/* 内部校验工具                                                                */
/* -------------------------------------------------------------------------- */

class EntryProblem {
  readonly code: EntryFailureCode;
  readonly message: string;

  constructor(code: EntryFailureCode, message: string) {
    this.code = code;
    this.message = message;
  }
}

function reject(code: EntryFailureCode, message: string): never {
  throw new EntryProblem(code, message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 控制字符（全部 Cc）与 U+2028/U+2029：姓名、at/place 不接受。 */
const ENTRY_CONTROL_CHARS = /[\p{Cc}\u2028\u2029]/u;
/** 自由文本（at/place）：与派发层同一口径，只禁不可见控制字符，允许制表与换行。 */
const ENTRY_FREE_CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u2028\u2029]/u;

/** life 的 text/quote：只要求非空（trim 后）且有界，保留原值（含空白与换行）。 */
function requireText(value: unknown, what: string, max: number): string {
  if (typeof value !== 'string') reject('invalid', `${what}必须是字符串`);
  if (value.trim().length === 0) reject('invalid', `${what}不能为空`);
  if (value.length > max) reject('limit', `${what}超过长度上限（${max}）`);
  return value;
}

/** at/place：非空、有界，不 trim 原值；与派发层一致地拒绝不可见控制字符。 */
function requireLabel(value: unknown, what: string, max: number): string {
  if (typeof value !== 'string') reject('invalid', `${what}必须是字符串`);
  if (value.trim().length === 0) reject('invalid', `${what}不能为空`);
  if (value.length > max) reject('limit', `${what}超过长度上限（${max}）`);
  if (ENTRY_FREE_CONTROL_CHARS.test(value)) reject('invalid', `${what}不能包含不可见控制字符`);
  return value;
}

/**
 * 姓名类字段（人物 name、protagonist、counterparty）：
 * 非空、无首尾空白（与派发层的人名键一致）、无控制字符与行分隔符、有长度上限；保留原值。
 */
function requireName(value: unknown, what: string): string {
  if (typeof value !== 'string') reject('invalid', `${what}必须是字符串`);
  if (value.trim().length === 0) reject('invalid', `${what}不能为空`);
  if (value.trim() !== value) reject('invalid', `${what}不能有首尾空白`);
  if (ENTRY_CONTROL_CHARS.test(value)) reject('invalid', `${what}不能包含控制字符`);
  if (value.length > ENTRY_LIMITS.name) reject('limit', `${what}超过长度上限（${ENTRY_LIMITS.name}）`);
  return value;
}

function requireEnum<T extends string>(
  value: unknown,
  allowed: readonly T[],
  what: string,
  allowedText: string,
): T {
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
    reject('invalid', `${what}只能是 ${allowedText}`);
  }
  return value as T;
}

function readRestrictions(value: unknown, what: string): readonly string[] {
  if (!Array.isArray(value)) reject('invalid', `${what} 必须是字符串数组`);
  if (value.length > ENTRY_LIMITS.restrictionItems) {
    reject('limit', `${what} 最多 ${ENTRY_LIMITS.restrictionItems} 项`);
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const item = value[index];
    if (typeof item !== 'string') reject('invalid', `${what} 第 ${index + 1} 项必须是字符串`);
    if (item.trim().length === 0) reject('invalid', `${what} 第 ${index + 1} 项不能为空`);
    if (item.length > ENTRY_LIMITS.restrictionItem) {
      reject('limit', `${what} 第 ${index + 1} 项超过长度上限（${ENTRY_LIMITS.restrictionItem}）`);
    }
    if (seen.has(item)) reject('conflict', `${what} 不能有重复项（第 ${index + 1} 项）`);
    seen.add(item);
    result.push(item);
  }
  return result;
}

const ENTRY_LIFE_KIND_SET: ReadonlySet<string> = new Set(ENTRY_LIFE_KINDS);
const ENTRY_FACT_KIND_SET: ReadonlySet<string> = new Set(['history', 'feeling', 'plan', 'doing']);

/**
 * 属于某一种 kind 的已知载荷字段（`kind`/`text`/`basis` 之外的字段）。
 * 跨类夹带（例如 history 带 heard、unknown 带 quote）视为坏类型，直接拒绝；
 * 完全不认识的额外键不进入视图，也绝不进入任何投影。
 */
const ENTRY_LIFE_PAYLOAD_FIELDS = [
  'quote', 'heard', 'origin', 'sourceKnown', 'meaningKnown', 'belief',
  'debtKind', 'role', 'counterparty', 'status',
] as const;

const ENTRY_LIFE_PAYLOAD_ALLOWED: Readonly<Record<EntryLifeKind, readonly string[]>> = {
  history: ['quote'],
  feeling: ['quote'],
  plan: ['quote'],
  doing: ['quote'],
  saying: ['quote', 'heard', 'origin', 'sourceKnown', 'meaningKnown', 'belief'],
  obligation: ['quote', 'debtKind', 'role', 'counterparty', 'status'],
  unknown: [],
};

function readLife(personNumber: number, value: unknown): EntryLifeView {
  const prefix = `第 ${personNumber} 位人物的 life`;
  if (!Array.isArray(value)) reject('invalid', `${prefix} 必须是数组`);
  if (value.length > ENTRY_LIMITS.lifePerPerson) {
    reject('limit', `${prefix} 最多 ${ENTRY_LIMITS.lifePerPerson} 条`);
  }
  const life: {
    history: EntryFactView[];
    feelings: EntryFactView[];
    plans: EntryFactView[];
    doing: EntryFactView[];
    sayings: EntrySayingView[];
    obligations: EntryObligationView[];
    unknowns: EntryUnknownView[];
  } = {
    history: [], feelings: [], plans: [], doing: [],
    sayings: [], obligations: [], unknowns: [],
  };

  for (let index = 0; index < value.length; index += 1) {
    const where = `第 ${personNumber} 位人物第 ${index + 1} 条 life`;
    const item = value[index];
    if (!isRecord(item)) reject('invalid', `${where} 必须是对象`);

    const kind = item.kind;
    if (typeof kind !== 'string' || !ENTRY_LIFE_KIND_SET.has(kind)) {
      reject('invalid', `${where} 的 kind 只能是 ${ENTRY_LIFE_KINDS.join('、')} 中的一种`);
    }
    const kindName = kind as EntryLifeKind;

    for (const field of ENTRY_LIFE_PAYLOAD_FIELDS) {
      if (item[field] !== undefined && !ENTRY_LIFE_PAYLOAD_ALLOWED[kindName].includes(field)) {
        reject('invalid', `${where}：${kindName} 条目不允许 ${field} 字段`);
      }
    }

    const text = requireText(item.text, `${where} 的 text`, ENTRY_LIMITS.text);

    if (kindName === 'unknown') {
      if (item.basis !== 'unknown') reject('invalid', `${where} 的 basis 必须是 unknown`);
      life.unknowns.push({ text, basis: 'unknown' });
      continue;
    }

    const basis = requireEnum<EntryBasis>(
      item.basis, ENTRY_BASES, `${where} 的 basis`, 'fixed、proposal、rumor 或 unknown',
    );
    if (ENTRY_FACT_KIND_SET.has(kindName) && basis === 'rumor') {
      reject('invalid', `${where}：${kindName} 的 basis 只能是 fixed、proposal 或 unknown`);
    }

    let quote: string | undefined;
    if (item.quote !== undefined) {
      if (basis === 'unknown') reject('invalid', `${where}：basis 为 unknown 的条目不能带 quote`);
      quote = requireText(item.quote, `${where} 的 quote`, ENTRY_LIMITS.quote);
    }

    if (kindName === 'history' || kindName === 'feeling' || kindName === 'plan' || kindName === 'doing') {
      const fact: EntryFactView = {
        text,
        basis,
        ...(quote === undefined ? {} : { quote }),
      };
      if (kindName === 'history') life.history.push(fact);
      else if (kindName === 'feeling') life.feelings.push(fact);
      else if (kindName === 'plan') life.plans.push(fact);
      else life.doing.push(fact);
      continue;
    }

    if (kindName === 'saying') {
      const heard = requireEnum<EntrySayingHeard>(
        item.heard, ENTRY_SAYING_HEARDS, `${where} 的 heard`, 'whole 或 half',
      );
      const origin = requireEnum<EntrySayingOrigin>(
        item.origin, ENTRY_SAYING_ORIGINS, `${where} 的 origin`, 'in-world、real-world 或 unknown',
      );
      const sourceKnown = item.sourceKnown;
      if (typeof sourceKnown !== 'boolean') reject('invalid', `${where} 的 sourceKnown 必须是布尔值`);
      const meaningKnown = item.meaningKnown;
      if (typeof meaningKnown !== 'boolean') reject('invalid', `${where} 的 meaningKnown 必须是布尔值`);
      // 只听到半句就不认源；不能借 whole 的标志把半听写成“知道出处”。
      if (heard === 'half' && sourceKnown !== false) {
        reject('invalid', `${where}：heard 为 half 时 sourceKnown 必须为 false`);
      }
      let belief: EntryBelief = 'unknown';
      if (item.belief !== undefined) {
        belief = requireEnum<EntryBelief>(
          item.belief, ENTRY_BELIEFS, `${where} 的 belief`, 'believes、doubts、rejects 或 unknown',
        );
      }
      life.sayings.push({
        text,
        basis,
        ...(quote === undefined ? {} : { quote }),
        heard,
        origin,
        sourceKnown,
        meaningKnown,
        belief,
      });
      continue;
    }

    // obligation：debt ↔ debtor/creditor，promise ↔ promisor/promisee；方向不得对调。
    const debtKind = requireEnum<EntryObligationKind>(
      item.debtKind, ENTRY_OBLIGATION_KINDS, `${where} 的 debtKind`, 'debt 或 promise',
    );
    const role = requireEnum<EntryObligationRole>(
      item.role, ENTRY_OBLIGATION_ROLES, `${where} 的 role`,
      'debtor、creditor、promisor 或 promisee',
    );
    const roleMatches = debtKind === 'debt'
      ? role === 'debtor' || role === 'creditor'
      : role === 'promisor' || role === 'promisee';
    if (!roleMatches) {
      reject(
        'invalid',
        `${where}：debtKind 为 ${debtKind} 时 role 只能是 ${debtKind === 'debt' ? 'debtor 或 creditor' : 'promisor 或 promisee'}`,
      );
    }
    const counterparty = requireName(item.counterparty, `${where} 的 counterparty`);
    const status = requireEnum<EntryObligationStatus>(
      item.status, ENTRY_OBLIGATION_STATUSES, `${where} 的 status`, 'open、done 或 claimed',
    );
    life.obligations.push({
      text,
      basis,
      ...(quote === undefined ? {} : { quote }),
      debtKind,
      role,
      counterparty,
      status,
    });
  }

  return life;
}

function readReach(value: unknown, names: readonly string[]): EntryReachView[] {
  const rows: EntryReachView[] = [];
  const indexByPair = new Map<string, number>();
  for (let fromIndex = 0; fromIndex < names.length; fromIndex += 1) {
    for (let toIndex = 0; toIndex < names.length; toIndex += 1) {
      if (fromIndex === toIndex) continue;
      const from = names[fromIndex]!;
      const to = names[toIndex]!;
      indexByPair.set(JSON.stringify([from, to]), rows.length);
      rows.push({ from, to, sight: true, hearing: 'clear' });
    }
  }
  if (value === undefined) return rows;
  if (!Array.isArray(value)) reject('invalid', 'reach 必须是数组');
  if (value.length > ENTRY_LIMITS.reachRows) reject('limit', `reach 最多 ${ENTRY_LIMITS.reachRows} 行`);

  const nameSet = new Set(names);
  const overridden = new Set<string>();
  for (let index = 0; index < value.length; index += 1) {
    const label = `reach 第 ${index + 1} 行`;
    const item = value[index];
    if (!isRecord(item)) reject('invalid', `${label} 必须是对象`);
    const from = item.from;
    const to = item.to;
    if (typeof from !== 'string' || typeof to !== 'string') {
      reject('invalid', `${label} 的 from 与 to 必须是字符串`);
    }
    if (!nameSet.has(from) || !nameSet.has(to)) {
      reject('scope', `${label} 的 from 与 to 必须是本场人物`);
    }
    if (from === to) reject('invalid', `${label} 不能指向自己`);
    if (typeof item.sight !== 'boolean') reject('invalid', `${label} 的 sight 必须是布尔值`);
    const hearing = requireEnum<EntryHearing>(
      item.hearing, ENTRY_HEARING, `${label} 的 hearing`, 'none、partial 或 clear',
    );
    const key = JSON.stringify([from, to]);
    if (overridden.has(key)) reject('conflict', `${label} 与前面的行重复`);
    overridden.add(key);
    const at = indexByPair.get(key);
    if (at === undefined) reject('scope', `${label} 的 from 与 to 必须是本场不同的两位人物`);
    rows[at] = { from, to, sight: item.sight, hearing };
  }
  return rows;
}

/** 全线 04B：新准备路径可以把「全书主角」与「本场在场名单」分开传；旧调用不传选项，旧边界不变。 */
export interface EntryBriefOptions {
  /** 仅新准备路径显式传入 true：允许 protagonist 不在本场 people（全书主角本场缺席）。 */
  readonly allowAbsentProtagonist?: boolean;
}

function buildEntryBrief(raw: unknown, options: EntryBriefOptions = {}): EntryBriefView {
  if (!isRecord(raw)) reject('invalid', '入场材料必须是对象');

  const at = requireLabel(raw.at, 'at', ENTRY_LIMITS.at);
  const place = requireLabel(raw.place, 'place', ENTRY_LIMITS.place);
  const locked = readRestrictions(raw.locked, 'locked');
  const reserved = readRestrictions(raw.reserved, 'reserved');
  const lockedSet = new Set(locked);
  if (reserved.some(item => lockedSet.has(item))) {
    reject('conflict', 'locked 与 reserved 不能重叠');
  }

  if (!Array.isArray(raw.people)) reject('invalid', 'people 必须是数组');
  if (raw.people.length === 0) reject('invalid', 'people 至少需要一位人物');
  if (raw.people.length > ENTRY_LIMITS.people) reject('limit', `people 最多 ${ENTRY_LIMITS.people} 位`);

  const people: EntryPersonView[] = [];
  const names: string[] = [];
  const nameSet = new Set<string>();
  for (let index = 0; index < raw.people.length; index += 1) {
    const personNumber = index + 1;
    const person = raw.people[index];
    if (!isRecord(person)) reject('invalid', `第 ${personNumber} 位人物必须是对象`);
    const name = requireName(person.name, `第 ${personNumber} 位人物的 name`);
    if (nameSet.has(name)) reject('conflict', `人物姓名不能重复（第 ${personNumber} 位）`);
    nameSet.add(name);
    names.push(name);
    const life = readLife(personNumber, person.life);
    people.push({ name, life });
  }

  const protagonist = requireName(raw.protagonist, 'protagonist');
  if (options.allowAbsentProtagonist !== true && !nameSet.has(protagonist)) {
    reject('scope', 'protagonist 必须是本场 people 中的一位');
  }

  const reach = readReach(raw.reach, names);

  return { at, place, protagonist, locked, reserved, people, reach };
}

/* -------------------------------------------------------------------------- */
/* 保留事项原样泄漏校验（R1-4）                                                */
/* -------------------------------------------------------------------------- */

/** 一条生活交付文本命中了哪一项作者保留事项；序号均从 1 起。 */
export interface EntryReservedConflict {
  /** 第几位人物（1 起，按 people 顺序）。 */
  readonly person: number;
  /** 第几项作者保留事项（1 起，按 reserved 顺序）。 */
  readonly reserved: number;
  /** 命中的 life 分类；`counterparty` 命中归入 obligation。 */
  readonly kind: EntryLifeKind;
  /** 命中的字段：条目 text，或 obligation 的 counterparty。 */
  readonly field: 'text' | 'counterparty';
}

/**
 * 文本与保留事项的比较口径：统一 LF、trim、把连续空白压成一个空格。
 * 首拍 `entryReservedConflict` 与第二拍 `entryReservedTextConflict` 共用这一条规则。
 */
export function normalizeForReserved(value: string): string {
  return value.replace(/\r\n?/g, '\n').trim().replace(/\s+/g, ' ');
}

/**
 * 归一后相等 → 重叠；或较短一方至少 4 个字、且较短一方被另一方包含 → 重叠。
 * 4 字门槛按 Unicode 码点计（“字”），避免把极短巧合（如两字地名）当作泄漏。
 */
export function reservedOverlap(left: string, right: string): boolean {
  if (left.length === 0 || right.length === 0) return false;
  if (left === right) return true;
  const leftLength = Array.from(left).length;
  const rightLength = Array.from(right).length;
  const leftIsShorter = leftLength <= rightLength;
  const shorter = leftIsShorter ? left : right;
  const longer = leftIsShorter ? right : left;
  if ((leftIsShorter ? leftLength : rightLength) < 4) return false;
  return longer.includes(shorter);
}

/**
 * 一段将投给演员的文本与作者保留事项是否直接冲突（R2 第二拍复用首拍同一口径）：
 * 归一后相等，或较短一方 ≥4 码点且被较长一方包含。空文本永不冲突。
 * 只回答“是否直接冲突”；是否已有合法依据由调用方另判，不在此放宽。
 */
export function entryReservedTextConflict(text: string, reserved: readonly string[]): boolean {
  if (typeof text !== 'string') return false;
  const normalized = normalizeForReserved(text);
  if (normalized.length === 0) return false;
  for (const item of reserved) {
    if (typeof item !== 'string') continue;
    if (reservedOverlap(normalized, normalizeForReserved(item))) return true;
  }
  return false;
}

interface EntryDeliveryText {
  readonly kind: EntryLifeKind;
  readonly field: 'text' | 'counterparty';
  readonly text: string;
}

/**
 * 会随本人生活材料交给演员的文本：七类 life 的 text，外加 obligation.counterparty。
 * 仅用于核对的 quote 不在其中（它不进演员包，也不证明推断成立）。
 */
function lifeDeliveryTexts(life: EntryLifeView): EntryDeliveryText[] {
  const texts: EntryDeliveryText[] = [];
  for (const item of life.history) texts.push({ kind: 'history', field: 'text', text: item.text });
  for (const item of life.feelings) texts.push({ kind: 'feeling', field: 'text', text: item.text });
  for (const item of life.plans) texts.push({ kind: 'plan', field: 'text', text: item.text });
  for (const item of life.doing) texts.push({ kind: 'doing', field: 'text', text: item.text });
  for (const item of life.sayings) texts.push({ kind: 'saying', field: 'text', text: item.text });
  for (const item of life.obligations) {
    texts.push({ kind: 'obligation', field: 'text', text: item.text });
    texts.push({ kind: 'obligation', field: 'counterparty', text: item.counterparty });
  }
  for (const item of life.unknowns) texts.push({ kind: 'unknown', field: 'text', text: item.text });
  return texts;
}

/**
 * 找出「保留事项原样泄漏」：某位人物的某条生活交付文本（各桶 text，外加
 * obligation.counterparty）归一后与某条 reserved 相等，或较短一方 ≥4 字且互为包含。
 * reserved 是作者不打算交给演员的答案；把它照抄进 life（哪怕放到 unknowns，或标成
 * basis:'unknown' 的 doing）会随本人材料一起投给演员，所以整份 brief 必须拒绝。
 * 只比较会投给演员的 text/counterparty，不比较只用于核对的 quote；未与 reserved
 * 重叠的 unknown、传闻、说法一律不误杀。
 * 检查顺序：people → history/feelings/plans/doing/sayings/obligations/unknowns →
 * 每条（obligation 先 text 后 counterparty）→ reserved；返回第一处命中，未命中为 undefined。
 */
export function entryReservedConflict(view: EntryBriefView): EntryReservedConflict | undefined {
  if (view === null || typeof view !== 'object') return undefined;
  if (!Array.isArray(view.people) || !Array.isArray(view.reserved) || view.reserved.length === 0) {
    return undefined;
  }
  const reserved = view.reserved.map(item => normalizeForReserved(item));
  for (let personIndex = 0; personIndex < view.people.length; personIndex += 1) {
    const person = view.people[personIndex];
    if (person === undefined || person.life === undefined) continue;
    for (const delivery of lifeDeliveryTexts(person.life)) {
      const normalized = normalizeForReserved(delivery.text);
      for (let reservedIndex = 0; reservedIndex < reserved.length; reservedIndex += 1) {
        const candidate = reserved[reservedIndex]!;
        if (reservedOverlap(normalized, candidate)) {
          return {
            person: personIndex + 1,
            reserved: reservedIndex + 1,
            kind: delivery.kind,
            field: delivery.field,
          };
        }
      }
    }
  }
  return undefined;
}

/**
 * 校验并归一化一份入场 brief。
 * 不抛给上层；失败只回安全 code/message。成功时返回全新的白名单视图：
 * - `basis`：`fixed|proposal|rumor|unknown`；history/feeling/plan/doing 不许 `rumor`；
 * - `kind:'unknown'` 的条目 basis 必为 `unknown`，不视为事实、不能带 quote；
 * - saying 的 `belief` 缺省补 `unknown`；`heard:'half'` 时 `sourceKnown` 必为 false；
 * - obligation 的 debt/promise 与四种 role 必须成对；counterparty 保留原方向；
 * - `reach` 恒为全员有序人对的完整矩阵，未给时全见全清，给了行只覆盖该方向。
 * - 生活交付文本（各桶 text、obligation.counterparty）与作者 reserved 原样重复或
 *   较长包含（较短一方 ≥4 字）时整份拒绝为 `conflict`，message 只用序号、不回显原文。
 */
export function validateEntryBrief(raw: unknown, options: EntryBriefOptions = {}): EntryResult<EntryBriefView> {
  try {
    const view = buildEntryBrief(raw, options);
    const conflict = entryReservedConflict(view);
    if (conflict !== undefined) {
      return {
        ok: false,
        code: 'conflict',
        message: `第 ${conflict.person} 位人物的生活条目与第 ${conflict.reserved} 项作者保留事项重复或包含，可能把未告知的答案交给演员；请改写为未决问题或删除该条，不要照抄保留事项`,
      };
    }
    return { ok: true, value: view };
  } catch (error) {
    if (error instanceof EntryProblem) return { ok: false, code: error.code, message: error.message };
    // 不把异常栈、原文或路径带出去；只能报静态的格式失败。
    return { ok: false, code: 'invalid', message: '入场材料格式无效' };
  }
}

/* -------------------------------------------------------------------------- */
/* canonical / 引文 / 计数                                                     */
/* -------------------------------------------------------------------------- */

function canonicalFact(item: EntryFactView): Record<string, unknown> {
  return {
    text: item.text,
    basis: item.basis,
    ...(item.quote === undefined ? {} : { quote: item.quote }),
  };
}

function canonicalSaying(item: EntrySayingView): Record<string, unknown> {
  return {
    text: item.text,
    basis: item.basis,
    ...(item.quote === undefined ? {} : { quote: item.quote }),
    heard: item.heard,
    origin: item.origin,
    sourceKnown: item.sourceKnown,
    meaningKnown: item.meaningKnown,
    belief: item.belief,
  };
}

function canonicalObligation(item: EntryObligationView): Record<string, unknown> {
  return {
    text: item.text,
    basis: item.basis,
    ...(item.quote === undefined ? {} : { quote: item.quote }),
    debtKind: item.debtKind,
    role: item.role,
    counterparty: item.counterparty,
    status: item.status,
  };
}

function canonicalUnknown(item: EntryUnknownView): Record<string, unknown> {
  return { text: item.text, basis: item.basis };
}

function canonicalReach(row: EntryReachView): Record<string, unknown> {
  return { from: row.from, to: row.to, sight: row.sight, hearing: row.hearing };
}

/**
 * 稳定 JSON：键序、数组顺序、归一后的 reach 矩阵都固定，用于生成 briefId / 修订哈希。
 * 只序列化视图的已知字段（不认识的额外键不会改变 canonical 值）。
 */
export function canonicalEntryBrief(view: EntryBriefView): string {
  return JSON.stringify({
    at: view.at,
    place: view.place,
    protagonist: view.protagonist,
    locked: [...view.locked],
    reserved: [...view.reserved],
    people: view.people.map(person => ({
      name: person.name,
      life: {
        history: person.life.history.map(canonicalFact),
        feelings: person.life.feelings.map(canonicalFact),
        plans: person.life.plans.map(canonicalFact),
        doing: person.life.doing.map(canonicalFact),
        sayings: person.life.sayings.map(canonicalSaying),
        obligations: person.life.obligations.map(canonicalObligation),
        unknowns: person.life.unknowns.map(canonicalUnknown),
      },
    })),
    reach: view.reach.map(canonicalReach),
  });
}

/** 只把换行统一成 LF；不 trim、不改其它空白。 */
function normalizeLf(value: string): string {
  return value.replace(/\r\n?/g, '\n');
}

interface QuoteCheckItem {
  readonly basis: EntryBasis;
  readonly quote?: string;
}

function quoteCheckItems(life: EntryLifeView): readonly QuoteCheckItem[] {
  return [
    ...life.history,
    ...life.feelings,
    ...life.plans,
    ...life.doing,
    ...life.sayings,
    ...life.obligations,
    ...life.unknowns,
  ];
}

/**
 * Markdown 模式的引文核对：每个 basis='fixed' 或带 quote 的条目，
 * quote 必须非空、按 LF 归一后逐字出现在 sourceText（不 trim、不模糊匹配）。
 * - 缺 quote（或空/空白 quote）→ 'missing_quote'；
 * - 有 quote 但原文里找不到 → 'quote_not_found'；
 * - 无问题 → undefined。
 * 检查顺序：people 顺序 → 每人类别顺序（history/feelings/plans/doing/sayings/obligations/unknowns）。
 * 注意：这是对已校验视图的纯函数，不替代 validateEntryBrief 的 quote 形状校验。
 */
export function entryQuoteProblem(
  view: EntryBriefView,
  sourceText: string,
  /** 04B 新备料路径可选：除所选 Markdown 外，经宿主已选稿授权的额外原文（例如当前已选章）。 */
  extraSources: readonly string[] = [],
): 'missing_quote' | 'quote_not_found' | undefined {
  const sources = [
    normalizeLf(typeof sourceText === 'string' ? sourceText : ''),
    ...extraSources.map(text => normalizeLf(typeof text === 'string' ? text : '')),
  ];
  for (const person of view.people) {
    for (const item of quoteCheckItems(person.life)) {
      const needsQuote = item.basis === 'fixed';
      const quote: unknown = item.quote;
      if (quote === undefined || quote === null) {
        if (needsQuote) return 'missing_quote';
        continue;
      }
      if (typeof quote !== 'string' || quote.trim().length === 0) return 'missing_quote';
      const normalizedQuote = normalizeLf(quote);
      if (!sources.some(source => source.includes(normalizedQuote))) return 'quote_not_found';
    }
  }
  return undefined;
}

/**
 * 按 basis 统计全部 life 条目（含 kind:'unknown'，它计入 unknown）。
 * 供 propose 回执的 basisCounts 使用；不包含任何原文。
 */
export function entryBasisCounts(view: EntryBriefView): Readonly<Record<EntryBasis, number>> {
  const counts: Record<EntryBasis, number> = { fixed: 0, proposal: 0, rumor: 0, unknown: 0 };
  for (const person of view.people) {
    const life = person.life;
    const items: readonly { readonly basis: EntryBasis }[] = [
      ...life.history,
      ...life.feelings,
      ...life.plans,
      ...life.doing,
      ...life.sayings,
      ...life.obligations,
      ...life.unknowns,
    ];
    for (const item of items) counts[item.basis] += 1;
  }
  return counts;
}

/**
 * 可以当作「此刻在做」的 doing：只保留 basis 不是 `unknown` 的条目（fixed 与 proposal
 * 都保留）。basis:'unknown' 的 doing 仍完整留在 life.doing（让演员知道那是未确定的
 * 疑惑），但不得被直接写成无依据标签的 situation.doing 现状。
 * 返回新的数组（不修改 life.doing）；数组元素是原视图里的不可变条目。
 */
export function activeEntryDoing(life: EntryLifeView): readonly EntryFactView[] {
  return life.doing.filter(item => item.basis !== 'unknown');
}

/* -------------------------------------------------------------------------- */
/* 演员投递投影（白名单）                                                      */
/* -------------------------------------------------------------------------- */

function actorFact(item: EntryFactView): EntryActorFact {
  return { text: item.text, basis: item.basis };
}

function actorSaying(item: EntrySayingView): EntryActorSaying {
  return {
    text: item.text,
    basis: item.basis,
    heard: item.heard,
    origin: item.origin,
    sourceKnown: item.sourceKnown,
    meaningKnown: item.meaningKnown,
    belief: item.belief,
  };
}

function actorObligation(item: EntryObligationView): EntryActorObligation {
  return {
    text: item.text,
    basis: item.basis,
    debtKind: item.debtKind,
    role: item.role,
    counterparty: item.counterparty,
    status: item.status,
  };
}

function actorLife(view: EntryBriefView, person: EntryPersonView): EntryActorLife {
  return {
    asOf: view.at,
    history: person.life.history.map(actorFact),
    feelings: person.life.feelings.map(actorFact),
    plans: person.life.plans.map(actorFact),
    doing: person.life.doing.map(actorFact),
    sayings: person.life.sayings.map(actorSaying),
    obligations: person.life.obligations.map(actorObligation),
    unknowns: person.life.unknowns.map(item => item.text),
    note: ENTRY_LIFE_NOTE,
  };
}

/**
 * 按人白名单投影，供派发层使用：
 * - 每人只拿自己的 life，asOf 全部等于同一个入场时点，note 同一份；
 * - 绝不复制 quote、owner、cutoff、来源路径、locked/reserved、protagonist 或任何额外键；
 * - 不认识的键即使存在于传入对象上也不会被带出；数组与对象都是新副本，改投影不会改原视图。
 */
export function entrySceneProjection(view: EntryBriefView): EntrySceneProjection {
  return {
    asOf: view.at,
    place: view.place,
    people: view.people.map(person => ({
      name: person.name,
      life: actorLife(view, person),
    })),
    reach: view.reach.map(row => ({
      from: row.from,
      to: row.to,
      sight: row.sight,
      hearing: row.hearing,
    })),
  };
}
