/**
 * 全线 04B · D 线：已选稿的选择与后果（宿主当前已选章 → 本场可用的有效变更/打算/判断与主张）。
 *
 * 公开导出（主控锁定）：
 *   - deriveFull04bConsequences(input, hash): 校验宿主当前已选章快照、逐条后果与主张，产出本场备料。
 *   - validateFull04bClaimSet(claims): 纯主张集合比较（同称同时点冲突、较早归 olderClaims）。
 *
 * 边界（来自接口约定）：
 *   - 后果的 quote 必须在宿主当前 selected 原文（source 缺省/selected）或 materialText（source=material）
 *     逐字命中；未选候选稿、演员回包、读者解读不在 selected.text → 自然进不来。
 *   - 机器只验：来源、holder 身份、明示类别（status↔kind）、版本（revision === sha256(text)）、
 *     逐字引文、重复与上限。引文出现不证明据此概括/关系/结论成立。
 *   - 输出 `changes`=effective、`plans`=plan、`judgments`=judgment；judgment 绝不进 changes，plan 不写成已做。
 *   - 输出 `life` 与 B 线同形，只带 entry-scene 认可字段，由主控原样并入 B 线台账：
 *       · 普通 fact：`{holder, at: day, kind, text, basis:'fixed', quote}`
 *       · saying：另带 heard/origin/sourceKnown/meaningKnown（belief 可选）
 *       · obligation：另带 debtKind/role/counterparty，且 `status` 映射为 obligationStatus（open/done/claimed）
 *       · unknown：`{holder, at: day, kind:'unknown', text, basis:'unknown'}`（entry-scene 要求 unknown 无 quote）
 *   - `claims`/`olderClaims` 只回 `{key,value,at,origin}`（quote 只供核对，不外露）。
 *   - 不改入参；失败只回机器码与不含原文/引文/人名的中文短说明。
 */
import type { ReadPort } from '../domain/series-contract.js';
import type {
  Full04bConsequenceStatus,
  Full04bConsequenceView,
  Full04bLifeEntryInput,
  Full04bLifeKind,
  Full04bResult,
  Full04bSelectedSnapshot,
} from '../domain/full04b-core-contract.js';
import {
  FULL04B_D_LIMITS,
  Full04bDReject,
  full04bDFailure,
  isFull04bDRecord,
  rejectUnknownFull04bDKeys,
  takeFull04bDLabel,
  takeFull04bDName,
  takeFull04bDSafeInt,
  takeFull04bDText,
} from '../domain/full04b-d-common.js';
import {
  analyzeFull04bClaimSet,
  full04bClaimSetPublic,
  validateFull04bClaimSet,
  type Full04bClaimAnalysis,
  type Full04bClaimSetView,
  type Full04bClaimView,
} from '../domain/full04b-d-claims.js';

export { FULL04B_D_LIMITS, validateFull04bClaimSet };
export type { Full04bClaimSetView, Full04bClaimView };

/* -------------------------------------------------------------------------- */
/* 常量与类型                                                                  */
/* -------------------------------------------------------------------------- */

export const FULL04B_D_REVISION_PATTERN = /^sha256:[0-9a-f]{64}$/u;

const DERIVE_INPUT_KEYS: ReadonlySet<string> = new Set([
  'selected', 'materialText', 'consequences', 'claims', 'day', 'people', 'bookProtagonist',
]);
const SELECTED_KEYS: ReadonlySet<string> = new Set(['order', 'title', 'text', 'revision', 'generation']);

const LIFE_KINDS = ['history', 'feeling', 'plan', 'doing', 'saying', 'obligation', 'unknown'] as const;
const LIFE_KIND_SET: ReadonlySet<string> = new Set(LIFE_KINDS);

const CONSEQUENCE_STATUSES = ['effective', 'plan', 'judgment'] as const;
const CONSEQUENCE_STATUS_SET: ReadonlySet<string> = new Set(CONSEQUENCE_STATUSES);

const EFFECTIVE_KINDS: readonly Full04bLifeKind[] = ['history', 'doing', 'obligation'];
const PLAN_KINDS: readonly Full04bLifeKind[] = ['plan'];
const JUDGMENT_KINDS: readonly Full04bLifeKind[] = ['feeling', 'saying', 'unknown'];
const EFFECTIVE_KIND_SET: ReadonlySet<string> = new Set(EFFECTIVE_KINDS);
const PLAN_KIND_SET: ReadonlySet<string> = new Set(PLAN_KINDS);
const JUDGMENT_KIND_SET: ReadonlySet<string> = new Set(JUDGMENT_KINDS);

const SAYING_FIELDS = ['heard', 'origin', 'sourceKnown', 'meaningKnown', 'belief'] as const;
const OBLIGATION_FIELDS = ['debtKind', 'role', 'counterparty', 'obligationStatus'] as const;
const CONSEQUENCE_KEYS: ReadonlySet<string> = new Set([
  'id', 'holder', 'kind', 'text', 'quote', 'status', 'source',
  ...SAYING_FIELDS,
  ...OBLIGATION_FIELDS,
]);

const SAYING_HEARDS = ['whole', 'half'] as const;
type SayingHeard = (typeof SAYING_HEARDS)[number];
const SAYING_ORIGINS = ['in-world', 'real-world', 'unknown'] as const;
type SayingOrigin = (typeof SAYING_ORIGINS)[number];
const SAYING_BELIEFS = ['believes', 'doubts', 'rejects', 'unknown'] as const;
type SayingBelief = (typeof SAYING_BELIEFS)[number];

const OBLIGATION_KINDS = ['debt', 'promise'] as const;
type ObligationKind = (typeof OBLIGATION_KINDS)[number];
const OBLIGATION_ROLES = ['debtor', 'creditor', 'promisor', 'promisee'] as const;
type ObligationRole = (typeof OBLIGATION_ROLES)[number];
const OBLIGATION_STATUSES = ['open', 'done', 'claimed'] as const;
type ObligationStatus = (typeof OBLIGATION_STATUSES)[number];

interface SayingPayload {
  readonly heard: SayingHeard;
  readonly origin: SayingOrigin;
  readonly sourceKnown: boolean;
  readonly meaningKnown: boolean;
  readonly belief?: SayingBelief;
}

interface ObligationPayload {
  readonly debtKind: ObligationKind;
  readonly role: ObligationRole;
  readonly counterparty: string;
  readonly status: ObligationStatus;
}

interface NormalizedConsequence {
  readonly id: string;
  readonly holder: string;
  readonly kind: Full04bLifeKind;
  readonly text: string;
  readonly quote: string;
  readonly status: Full04bConsequenceStatus;
  readonly source: 'selected' | 'material';
  readonly saying?: SayingPayload;
  readonly obligation?: ObligationPayload;
}

interface ConsequenceContext {
  readonly holders: ReadonlySet<string>;
  readonly selected: Full04bSelectedSnapshot | null;
  readonly materialText: string | undefined;
}

/* -------------------------------------------------------------------------- */
/* 通用小校验                                                                  */
/* -------------------------------------------------------------------------- */

function takeEnum<T extends string>(
  value: unknown,
  allowed: readonly T[],
  what: string,
  allowedText: string,
): T {
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
    throw new Full04bDReject('invalid', `${what}只能是 ${allowedText}`);
  }
  return value as T;
}

/* -------------------------------------------------------------------------- */
/* 输入段：selected / materialText / day / people / bookProtagonist            */
/* -------------------------------------------------------------------------- */

function readSelected(value: unknown, hash: ReadPort['hash']): Full04bSelectedSnapshot | null {
  if (value === undefined || value === null) return null;
  if (!isFull04bDRecord(value)) {
    throw new Full04bDReject('invalid', 'selected 必须是对象或 null（精确 order/title/text/revision/generation）');
  }
  rejectUnknownFull04bDKeys(value, SELECTED_KEYS, 'selected ');

  const order = takeFull04bDSafeInt(value.order, 'selected.order');
  const generation = takeFull04bDSafeInt(value.generation, 'selected.generation');
  const title = takeFull04bDLabel(value.title, 'selected.title', FULL04B_D_LIMITS.chapterTitle);
  const text = takeFull04bDText(value.text, 'selected.text', FULL04B_D_LIMITS.chapterText);

  const revision = value.revision;
  if (typeof revision !== 'string' || !FULL04B_D_REVISION_PATTERN.test(revision)) {
    throw new Full04bDReject('invalid', 'selected.revision 必须是 sha256:<64 位小写十六进制>（宿主当前已选章的 revision）');
  }
  if (hash(text) !== revision) {
    throw new Full04bDReject('stale', 'selected.revision 与 selected.text 的 sha256 不一致；请重新读取宿主当前已选章');
  }
  return { order, title, text, revision, generation };
}

function readMaterialText(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw new Full04bDReject('invalid', 'materialText 必须是字符串');
  if (value.length > FULL04B_D_LIMITS.materialText) {
    throw new Full04bDReject('limit', `materialText 超过长度上限（${FULL04B_D_LIMITS.materialText}）`);
  }
  return value.trim().length === 0 ? undefined : value;
}

function readPeople(value: unknown): string[] {
  if (!Array.isArray(value)) throw new Full04bDReject('invalid', 'people 必须是数组');
  if (value.length === 0) throw new Full04bDReject('invalid', 'people 至少需要一位本场人物');
  if (value.length > FULL04B_D_LIMITS.people) {
    throw new Full04bDReject('limit', `people 最多 ${FULL04B_D_LIMITS.people} 位`);
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const name = takeFull04bDName(value[index], `people 第 ${index + 1} 位`);
    if (seen.has(name)) throw new Full04bDReject('conflict', `people 不能有重复人物（第 ${index + 1} 位）`);
    seen.add(name);
    out.push(name);
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* 后果条目                                                                    */
/* -------------------------------------------------------------------------- */

function readSayingPayload(raw: Record<string, unknown>, where: string): SayingPayload {
  if (raw.heard === undefined || raw.origin === undefined
    || raw.sourceKnown === undefined || raw.meaningKnown === undefined) {
    throw new Full04bDReject(
      'invalid',
      `${where}的 kind 为 saying，须给 heard、origin、sourceKnown、meaningKnown（不代填听到多少/是否知源）`,
    );
  }
  const heard = takeEnum(raw.heard, SAYING_HEARDS, `${where}的 heard`, 'whole 或 half');
  const origin = takeEnum(raw.origin, SAYING_ORIGINS, `${where}的 origin`, 'in-world、real-world 或 unknown');
  const sourceKnown = raw.sourceKnown;
  if (typeof sourceKnown !== 'boolean') {
    throw new Full04bDReject('invalid', `${where}的 sourceKnown 必须是布尔值`);
  }
  const meaningKnown = raw.meaningKnown;
  if (typeof meaningKnown !== 'boolean') {
    throw new Full04bDReject('invalid', `${where}的 meaningKnown 必须是布尔值`);
  }
  if (heard === 'half' && sourceKnown !== false) {
    throw new Full04bDReject('invalid', `${where}：heard 为 half 时 sourceKnown 必须为 false（只听半句不能认源）`);
  }
  let belief: SayingBelief | undefined;
  if (raw.belief !== undefined) {
    belief = takeEnum(raw.belief, SAYING_BELIEFS, `${where}的 belief`, 'believes、doubts、rejects 或 unknown');
  }
  return {
    heard,
    origin,
    sourceKnown,
    meaningKnown,
    ...(belief === undefined ? {} : { belief }),
  };
}

function readObligationPayload(raw: Record<string, unknown>, where: string): ObligationPayload {
  if (raw.debtKind === undefined || raw.role === undefined
    || raw.counterparty === undefined || raw.obligationStatus === undefined) {
    throw new Full04bDReject(
      'invalid',
      `${where}的 kind 为 obligation，须给 debtKind、role、counterparty、obligationStatus`
      + '（life 的 status 由 obligationStatus 映射；不代填）',
    );
  }
  const debtKind = takeEnum(raw.debtKind, OBLIGATION_KINDS, `${where}的 debtKind`, 'debt 或 promise');
  const role = takeEnum(
    raw.role, OBLIGATION_ROLES, `${where}的 role`, 'debtor、creditor、promisor 或 promisee',
  );
  const roleMatches = debtKind === 'debt'
    ? role === 'debtor' || role === 'creditor'
    : role === 'promisor' || role === 'promisee';
  if (!roleMatches) {
    throw new Full04bDReject(
      'invalid',
      `${where}：debtKind 为 ${debtKind} 时 role 只能是 ${debtKind === 'debt' ? 'debtor 或 creditor' : 'promisor 或 promisee'}`,
    );
  }
  const counterparty = takeFull04bDName(raw.counterparty, `${where}的 counterparty`);
  const status = takeEnum(
    raw.obligationStatus, OBLIGATION_STATUSES, `${where}的 obligationStatus`, 'open、done 或 claimed',
  );
  return { debtKind, role, counterparty, status };
}

function verifyQuoteSource(
  where: string,
  quote: string,
  source: 'selected' | 'material',
  ctx: ConsequenceContext,
): void {
  if (source === 'selected') {
    if (ctx.selected === null) {
      throw new Full04bDReject(
        'invalid',
        `${where}的 source 为 selected，但当前没有已选章（无前章首稿不得引用已选稿）；未采用`,
      );
    }
    if (!ctx.selected.text.includes(quote)) {
      throw new Full04bDReject(
        'invalid',
        `${where}的 quote 未能在当前已选章原文中逐字找到（未选稿、演员回包、读者解读不能成为历史）；未采用`,
      );
    }
    return;
  }
  if (ctx.materialText === undefined) {
    throw new Full04bDReject(
      'invalid',
      `${where}的 source 为 material，但未提供可核对的 materialText；未采用`,
    );
  }
  if (!ctx.materialText.includes(quote)) {
    throw new Full04bDReject('invalid', `${where}的 quote 未能在 materialText 中逐字找到；未采用`);
  }
}

function readConsequence(raw: unknown, index: number, ctx: ConsequenceContext): NormalizedConsequence {
  const where = `第 ${index + 1} 条后果`;
  if (!isFull04bDRecord(raw)) throw new Full04bDReject('invalid', `${where}必须是对象`);
  rejectUnknownFull04bDKeys(raw, CONSEQUENCE_KEYS, where);

  const id = takeFull04bDLabel(raw.id, `${where}的 id`, FULL04B_D_LIMITS.id);

  const holder = raw.holder;
  if (typeof holder !== 'string') throw new Full04bDReject('invalid', `${where}的 holder 必须是字符串`);
  if (!ctx.holders.has(holder)) {
    throw new Full04bDReject('scope', `${where}的 holder 不在本场 people 或全书主角中`);
  }

  const kind = takeEnum(
    raw.kind, LIFE_KINDS, `${where}的 kind`,
    'history、feeling、plan、doing、saying、obligation 或 unknown',
  );
  const status = takeEnum(
    raw.status, CONSEQUENCE_STATUSES, `${where}的 status`, 'effective、plan 或 judgment',
  );

  const text = takeFull04bDText(raw.text, `${where}的 text`, FULL04B_D_LIMITS.text);
  const quote = takeFull04bDText(raw.quote, `${where}的 quote`, FULL04B_D_LIMITS.quote);

  let source: 'selected' | 'material';
  if (raw.source === undefined) source = 'selected';
  else if (raw.source === 'selected' || raw.source === 'material') source = raw.source;
  else throw new Full04bDReject('invalid', `${where}的 source 只能是 selected 或 material`);

  // 明示类别一致性（机器只验明示类别，不判语义）：
  //   effective → history/doing/obligation；plan → plan；judgment → feeling/saying/unknown。
  const allowedKinds: readonly Full04bLifeKind[] = status === 'effective'
    ? EFFECTIVE_KINDS
    : status === 'plan' ? PLAN_KINDS : JUDGMENT_KINDS;
  const allowedSet: ReadonlySet<string> = status === 'effective'
    ? EFFECTIVE_KIND_SET
    : status === 'plan' ? PLAN_KIND_SET : JUDGMENT_KIND_SET;
  if (!allowedSet.has(kind)) {
    throw new Full04bDReject(
      'invalid',
      `${where}的 status 为 ${status} 时 kind 只能是 ${allowedKinds.join('、')}（明示类别不匹配，未采用）`,
    );
  }

  // 跨类载荷字段直接拒绝（与 entry-scene 同一口径）。
  if (kind !== 'saying' && SAYING_FIELDS.some(field => raw[field] !== undefined)) {
    throw new Full04bDReject(
      'invalid',
      `${where}的 kind 为 ${kind} 时不允许 heard/origin/sourceKnown/meaningKnown/belief 字段`,
    );
  }
  if (kind !== 'obligation' && OBLIGATION_FIELDS.some(field => raw[field] !== undefined)) {
    throw new Full04bDReject(
      'invalid',
      `${where}的 kind 为 ${kind} 时不允许 debtKind/role/counterparty/obligationStatus 字段`,
    );
  }

  let saying: SayingPayload | undefined;
  let obligation: ObligationPayload | undefined;
  if (kind === 'saying') saying = readSayingPayload(raw, where);
  if (kind === 'obligation') obligation = readObligationPayload(raw, where);

  verifyQuoteSource(where, quote, source, ctx);

  return {
    id,
    holder,
    kind,
    text,
    quote,
    status,
    source,
    ...(saying === undefined ? {} : { saying }),
    ...(obligation === undefined ? {} : { obligation }),
  };
}

/** 后果 → B 线 life 条目：只带 entry-scene 认可的字段（不含 consequence 的 status）。 */
function lifeEntryOf(consequence: NormalizedConsequence, day: number): Full04bLifeEntryInput {
  if (consequence.kind === 'unknown') {
    // entry-scene：unknown 的 basis 必须是 unknown，且不允许 quote（引文仍已在本函数外核对过）。
    return {
      holder: consequence.holder,
      at: day,
      kind: 'unknown',
      text: consequence.text,
      basis: 'unknown',
    };
  }
  if (consequence.saying !== undefined) {
    const { heard, origin, sourceKnown, meaningKnown, belief } = consequence.saying;
    return {
      holder: consequence.holder,
      at: day,
      kind: 'saying',
      text: consequence.text,
      basis: 'fixed',
      quote: consequence.quote,
      heard,
      origin,
      sourceKnown,
      meaningKnown,
      ...(belief === undefined ? {} : { belief }),
    };
  }
  if (consequence.obligation !== undefined) {
    const { debtKind, role, counterparty, status } = consequence.obligation;
    return {
      holder: consequence.holder,
      at: day,
      kind: 'obligation',
      text: consequence.text,
      basis: 'fixed',
      quote: consequence.quote,
      debtKind,
      role,
      counterparty,
      status,
    };
  }
  return {
    holder: consequence.holder,
    at: day,
    kind: consequence.kind,
    text: consequence.text,
    basis: 'fixed',
    quote: consequence.quote,
  };
}

/* -------------------------------------------------------------------------- */
/* claims 的引文核对（集合比较由 domain/full04b-d-claims 负责）                 */
/* -------------------------------------------------------------------------- */

function verifyClaimQuotes(
  analysis: Full04bClaimAnalysis,
  selected: Full04bSelectedSnapshot | null,
  materialText: string | undefined,
): void {
  for (const claim of [...analysis.claims, ...analysis.olderClaims]) {
    const where = `第 ${claim.index + 1} 条主张`;
    if (claim.origin === 'selected') {
      if (selected === null) {
        throw new Full04bDReject('invalid', `${where}的 origin 为 selected，但当前没有已选章；未采用`);
      }
      if (claim.quote !== undefined && !selected.text.includes(claim.quote)) {
        throw new Full04bDReject('invalid', `${where}的 quote 未能在当前已选章原文中逐字找到；未采用`);
      }
      continue;
    }
    if (claim.quote === undefined) continue;
    if (claim.origin === 'material') {
      if (materialText === undefined || !materialText.includes(claim.quote)) {
        throw new Full04bDReject('invalid', `${where}的 quote 未能在 materialText 中逐字找到；未采用`);
      }
      continue;
    }
    // origin === 'consequence'：引文可来自已选章原文或本场资料原文。
    const inSelected = selected !== null && selected.text.includes(claim.quote);
    const inMaterial = materialText !== undefined && materialText.includes(claim.quote);
    if (!inSelected && !inMaterial) {
      throw new Full04bDReject('invalid', `${where}的 quote 未能在已选章原文或 materialText 中逐字找到；未采用`);
    }
  }
}

/* -------------------------------------------------------------------------- */
/* 主函数                                                                      */
/* -------------------------------------------------------------------------- */

function derive(input: unknown, hash: ReadPort['hash']): Full04bConsequenceView {
  if (!isFull04bDRecord(input)) throw new Full04bDReject('invalid', '后果输入必须是对象');
  rejectUnknownFull04bDKeys(input, DERIVE_INPUT_KEYS, '后果输入');

  const selected = readSelected(input.selected, hash);
  const materialText = readMaterialText(input.materialText);
  const day = takeFull04bDSafeInt(input.day, 'day');
  const people = readPeople(input.people);
  const bookProtagonist = takeFull04bDName(input.bookProtagonist, 'bookProtagonist');

  const holders = new Set<string>(people);
  holders.add(bookProtagonist);

  let rawConsequences: readonly unknown[];
  if (input.consequences === undefined) rawConsequences = [];
  else if (Array.isArray(input.consequences)) rawConsequences = input.consequences;
  else throw new Full04bDReject('invalid', 'consequences 必须是数组');
  if (rawConsequences.length > FULL04B_D_LIMITS.consequences) {
    throw new Full04bDReject('limit', `consequences 最多 ${FULL04B_D_LIMITS.consequences} 条`);
  }

  const ctx: ConsequenceContext = { holders, selected, materialText };
  const consequences: NormalizedConsequence[] = [];
  const idSeen = new Set<string>();
  const tupleSeen = new Set<string>();
  for (let index = 0; index < rawConsequences.length; index += 1) {
    const consequence = readConsequence(rawConsequences[index], index, ctx);
    if (idSeen.has(consequence.id)) {
      throw new Full04bDReject('conflict', `第 ${index + 1} 条后果的 id 与前面的后果重复；未采用`);
    }
    idSeen.add(consequence.id);
    const tuple = JSON.stringify([consequence.holder, consequence.kind, consequence.text]);
    if (tupleSeen.has(tuple)) {
      throw new Full04bDReject('conflict', `第 ${index + 1} 条后果与前面的后果 holder、kind、text 相同；同一后果不能重复入账`);
    }
    tupleSeen.add(tuple);
    consequences.push(consequence);
  }

  const claimAnalysis = analyzeFull04bClaimSet(input.claims);
  verifyClaimQuotes(claimAnalysis, selected, materialText);
  const claimSet = full04bClaimSetPublic(claimAnalysis);

  const changes: { readonly id: string; readonly holder: string; readonly kind: string; readonly text: string; readonly quote: string }[] = [];
  const plans: { readonly id: string; readonly holder: string; readonly text: string; readonly quote: string }[] = [];
  const judgments: { readonly id: string; readonly holder: string; readonly text: string; readonly quote: string }[] = [];
  const life: Full04bLifeEntryInput[] = [];
  for (const consequence of consequences) {
    if (consequence.status === 'effective') {
      changes.push({
        id: consequence.id,
        holder: consequence.holder,
        kind: consequence.kind,
        text: consequence.text,
        quote: consequence.quote,
      });
    } else if (consequence.status === 'plan') {
      plans.push({
        id: consequence.id,
        holder: consequence.holder,
        text: consequence.text,
        quote: consequence.quote,
      });
    } else {
      judgments.push({
        id: consequence.id,
        holder: consequence.holder,
        text: consequence.text,
        quote: consequence.quote,
      });
    }
    life.push(lifeEntryOf(consequence, day));
  }

  return {
    selected: selected === null
      ? null
      : {
        order: selected.order,
        title: selected.title,
        revision: selected.revision,
        generation: selected.generation,
      },
    life,
    changes,
    plans,
    judgments,
    claims: claimSet.claims,
    olderClaims: claimSet.olderClaims,
  };
}

/**
 * 已选稿 → 本场后果。输入必须是对象：
 * `{selected: 精确5键|null, materialText?: string, consequences: 数组, claims: 数组, day: 非负安全整数,
 *   people: string[], bookProtagonist: string}`。
 * 返回纯新对象；不改入参。失败只回机器码与安全短说明（不回显 quote/text/人名）。
 */
export function deriveFull04bConsequences(input: unknown, hash: ReadPort['hash']): Full04bResult<Full04bConsequenceView> {
  try {
    return { ok: true, value: derive(input, hash) };
  } catch (error) {
    if (error instanceof Full04bDReject) return full04bDFailure<Full04bConsequenceView>(error.code, error.message);
    return full04bDFailure<Full04bConsequenceView>('unavailable', '后果无法核对；未采用任何后果或主张');
  }
}
