/**
 * 全线 04B B 线：全书主角与场内名单分离，本人生活按持有人身份与截止日投影。
 *
 * 纯应用层：不读文件、不联网、不感知宿主，也不调用任何模型或演员。
 *
 * `buildFull04bCast` 的取舍（与主控锁定的接口约定一致）：
 * - 只按 `holder` 身份归并，绝不按 `text` 字面相同归并：同一句落在两个人名下，仍是各自独立的条目；
 * - 只纳入 `at <= throughDay` 的条目；更晚的条目只计入 `withheld` 的条数，不带任何内容；
 * - 主角可以在本场 `people` 内，也可以不在（新准备路径）。主角的线索只进 `threads[bookProtagonist]`，
 *   绝不混入任何在场人的 `life`；主角缺席时不会为它造一个名单成员或“替身”；
 * - 只为本场 `people` 逐人生成 `people[].life`（顺序同输入 people），每条去掉 `holder` 与 `at` 两键，
 *   其余字段原样保留，可直接交给 `validateEntryBrief` 做严格校验（本模块先按同一入口把本场可见条目
 *   完整校验一遍，含缺席主角的 thread 条目）；
 * - 未选入的条目绝不补写：不替人补动机，不要求每次重复旧愿，不评成长、不贴标签、不下“变了/没变”的结论；
 * - 返回全新对象，不修改入参（深层冻结的输入也能安全通过）。
 *
 * 补充决定（契约未细定，写在这里供主控与复验者核对）：
 * - 顶层未知键忽略（便于主控直接传入口片段），不进入任何输出；
 * - 同一持有人 `people[].life` 内保留输入顺序（稳定分组）；`threads` 按 `at` 升序、同 `at` 保输入顺序；
 * - `threads` 只给本场有可见记录（至少一条 `at <= throughDay`）的持有人建键；
 *   在场人按 people 顺序，主角若不在场则排在最后；
 * - `withheld` 只列条数大于 0 的持有人，顺序与 `threads` 的持有人顺序一致（只有 holder/count 两键）；
 * - 上限：名单 1..8（沿用 ENTRY_LIMITS.people），姓名 ≤80，text/quote ≤4000（沿用入口上限），
 *   每位持有人在本场的可见条目 ≤64（沿用 ENTRY_LIMITS.lifePerPerson），整份 life 输入 ≤2048 条；
 *   截止日之后的条目不计入每人的 64 条上限，但计入整份 2048 条上限；
 * - 所有 life 条目先做基本形状预检（holder/at/kind/text/basis/quote 及与入口一致的互斥口径）；
 *   纳入本场的条目再经 `validateEntryBrief` 完整严格校验（含 saying / obligation 载荷、跨类夹带等）。
 *   截止日之后被挡住的条目只做基本预检，不进入本场视图。
 *
 * `summarizeFull04bThread` 只把该持有人已有的线索按 `at` 升序中性排成 `{at, kind, text}`：
 * 不添加依据之外的推断，不输出成长/标签/结论，也不改入参；未知持有人或坏形状回空数组。
 */

import {
  ENTRY_BASES,
  ENTRY_LIFE_KINDS,
  ENTRY_LIMITS,
  validateEntryBrief,
} from '../domain/entry-scene.js';
import type { EntryBasis } from '../domain/entry-scene.js';
import type {
  Full04bCastPlan,
  Full04bCode,
  Full04bLifeKind,
  Full04bResult,
} from '../domain/full04b-core-contract.js';

/** B 线使用的有限上限；除 lifeTotal 外均沿用既有入场入口的上限。 */
export const FULL04B_CAST_LIMITS = {
  name: ENTRY_LIMITS.name,
  people: ENTRY_LIMITS.people,
  text: ENTRY_LIMITS.text,
  quote: ENTRY_LIMITS.quote,
  lifePerHolder: ENTRY_LIMITS.lifePerPerson,
  /** 整份 life 输入数组的硬上限（含截止日之后被挡住的条目）。 */
  lifeTotal: 2048,
} as const;

type Failure = { readonly ok: false; readonly code: Full04bCode; readonly message: string };
type Checked<T> = { readonly ok: true; readonly value: T } | Failure;

interface KeptEntry {
  readonly holder: string;
  readonly at: number;
  readonly kind: Full04bLifeKind;
  readonly text: string;
  readonly basis: EntryBasis;
  /** 去掉 holder/at 的浅拷贝；其余字段原样保留，供 validateEntryBrief 严格校验。 */
  readonly payload: Record<string, unknown>;
}

interface ThreadItem {
  readonly at: number;
  readonly kind: Full04bLifeKind;
  readonly text: string;
  readonly basis: string;
}

const NAME_CONTROL_CHARS = /[\p{Cc}\u2028\u2029]/u;
const LIFE_KIND_SET: ReadonlySet<string> = new Set<string>(ENTRY_LIFE_KINDS);
const BASIS_SET: ReadonlySet<string> = new Set<string>(ENTRY_BASES);
const FACT_KINDS: ReadonlySet<string> = new Set<string>(['history', 'feeling', 'plan', 'doing']);

function fail(code: Full04bCode, message: string): Failure {
  return { ok: false, code, message };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 姓名与入场入口同口径：非空、无首尾空白、无控制字符/行分隔符、≤80，保留原值。 */
function readName(value: unknown, what: string): Checked<string> {
  if (typeof value !== 'string') return fail('invalid', `${what}必须是字符串`);
  if (value.trim().length === 0) return fail('invalid', `${what}不能为空`);
  if (value.trim() !== value) return fail('invalid', `${what}不能有首尾空白`);
  if (NAME_CONTROL_CHARS.test(value)) return fail('invalid', `${what}不能包含控制字符`);
  if (value.length > FULL04B_CAST_LIMITS.name) {
    return fail('limit', `${what}超过长度上限（${String(FULL04B_CAST_LIMITS.name)}）`);
  }
  return { ok: true, value };
}

/** 日数只能是非负安全整数（同一历法下的第 N 日）。 */
function readDay(value: unknown, what: string): Checked<number> {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    return fail('invalid', `${what}必须是非负安全整数`);
  }
  return { ok: true, value };
}

/** text/quote：trim 后非空、有界、保留原值（与 entry-scene 的 requireText 同口径）。 */
function readText(value: unknown, what: string, max: number): Checked<string> {
  if (typeof value !== 'string') return fail('invalid', `${what}必须是字符串`);
  if (value.trim().length === 0) return fail('invalid', `${what}不能为空`);
  if (value.length > max) return fail('limit', `${what}超过长度上限（${String(max)}）`);
  return { ok: true, value };
}

function buildCast(input: unknown): Full04bResult<Full04bCastPlan> {
  if (!isRecord(input)) return fail('invalid', '本场名单与生活材料必须是对象');

  const protagonist = readName(input.bookProtagonist, 'bookProtagonist');
  if (!protagonist.ok) return protagonist;

  const rawPeople = input.people;
  if (!Array.isArray(rawPeople)) return fail('invalid', 'people 必须是数组');
  if (rawPeople.length === 0) return fail('invalid', 'people 至少需要一位本场人物');
  if (rawPeople.length > FULL04B_CAST_LIMITS.people) {
    return fail('limit', `people 最多 ${String(FULL04B_CAST_LIMITS.people)} 位`);
  }

  const people: string[] = [];
  const personSet = new Set<string>();
  for (let index = 0; index < rawPeople.length; index += 1) {
    const name = readName(rawPeople[index], `第 ${String(index + 1)} 位人物的 name`);
    if (!name.ok) return name;
    if (personSet.has(name.value)) {
      return fail('conflict', `人物姓名不能重复（第 ${String(index + 1)} 位）`);
    }
    personSet.add(name.value);
    people.push(name.value);
  }
  const protagonistInScene = personSet.has(protagonist.value);

  const through = readDay(input.throughDay, 'throughDay');
  if (!through.ok) return through;

  const rawLife = input.life;
  if (!Array.isArray(rawLife)) return fail('invalid', 'life 必须是数组');
  if (rawLife.length > FULL04B_CAST_LIMITS.lifeTotal) {
    return fail('limit', `life 最多 ${String(FULL04B_CAST_LIMITS.lifeTotal)} 条`);
  }

  /** 持有人顺序：在场人按 people 顺序；主角不在场时排最后。 */
  const holderOrder: string[] = protagonistInScene ? [...people] : [...people, protagonist.value];
  const holderSet = new Set<string>(holderOrder);

  const kept = new Map<string, KeptEntry[]>();
  const withheldCount = new Map<string, number>();

  for (let index = 0; index < rawLife.length; index += 1) {
    const where = `第 ${String(index + 1)} 条 life`;
    const item: unknown = rawLife[index];
    if (!isRecord(item)) return fail('invalid', `${where} 必须是对象`);

    const holder = item.holder;
    if (typeof holder !== 'string') return fail('invalid', `${where} 的 holder 必须是字符串`);
    if (!holderSet.has(holder)) {
      return fail('scope', `${where} 的 holder 既不在本场人物中，也不是全书主角`);
    }

    const at = readDay(item.at, `${where} 的 at`);
    if (!at.ok) return at;

    const kindRaw = item.kind;
    if (typeof kindRaw !== 'string' || !LIFE_KIND_SET.has(kindRaw)) {
      return fail('invalid', `${where} 的 kind 只能是 ${ENTRY_LIFE_KINDS.join('、')} 中的一种`);
    }
    const kind = kindRaw as Full04bLifeKind;

    const text = readText(item.text, `${where} 的 text`, FULL04B_CAST_LIMITS.text);
    if (!text.ok) return text;

    const basisRaw = item.basis;
    if (typeof basisRaw !== 'string' || !BASIS_SET.has(basisRaw)) {
      return fail('invalid', `${where} 的 basis 只能是 fixed、proposal、rumor 或 unknown`);
    }
    const basis = basisRaw as EntryBasis;

    if (item.quote !== undefined) {
      const quote = readText(item.quote, `${where} 的 quote`, FULL04B_CAST_LIMITS.quote);
      if (!quote.ok) return quote;
    }

    // 与 validateEntryBrief 同一口径的快速互斥检查：坏形状的条目（含截止日之后的）先挡住。
    if (kind === 'unknown' && basis !== 'unknown') {
      return fail('invalid', `${where}：unknown 的 basis 必须是 unknown`);
    }
    if (FACT_KINDS.has(kind) && basis === 'rumor') {
      return fail('invalid', `${where}：${kind} 的 basis 只能是 fixed、proposal 或 unknown`);
    }
    if (basis === 'unknown' && item.quote !== undefined) {
      return fail('invalid', `${where}：basis 为 unknown 的条目不能带 quote`);
    }

    if (at.value > through.value) {
      // 截止日之后：只计数量，不读入任何内容，也不进入本场 life/threads。
      withheldCount.set(holder, (withheldCount.get(holder) ?? 0) + 1);
      continue;
    }

    // 去掉 holder/at 两键；其余字段原样浅拷贝（含 quote 与各 kind 的附加字段）。
    const payloadPairs: [string, unknown][] = [];
    for (const key of Object.keys(item)) {
      if (key === 'holder' || key === 'at') continue;
      const value = item[key];
      if (value === undefined) continue;
      payloadPairs.push([key, value]);
    }
    const payload = Object.fromEntries(payloadPairs) as Record<string, unknown>;
    const keptEntry: KeptEntry = {
      holder,
      at: at.value,
      kind,
      text: text.value,
      basis,
      payload,
    };
    const bucket = kept.get(holder);
    if (bucket === undefined) kept.set(holder, [keptEntry]);
    else bucket.push(keptEntry);
  }

  // 每位持有人在本场的可见条目沿用入场入口的 64 条上限（截止日之后的条目不占此处名额）。
  for (const holder of holderOrder) {
    const bucket = kept.get(holder);
    if (bucket !== undefined && bucket.length > FULL04B_CAST_LIMITS.lifePerHolder) {
      return fail('limit', `同一人的本场生活条目最多 ${String(FULL04B_CAST_LIMITS.lifePerHolder)} 条`);
    }
  }

  // 完整严格校验：把本场可见条目按原样交回入场入口的 validateEntryBrief。
  // 入场入口的 people 上限是 8，所以不能把缺席主角塞进本场 brief 凑数：
  // 新路径允许主角缺席，不用别人的姓名充当书中主角。缺席主角的线索另核，绝不进本场包。
  const sceneBrief = {
    at: '本场备料',
    place: '本场备料',
    protagonist: protagonist.value,
    locked: [],
    reserved: [],
    people: people.map(name => ({
      name,
      life: (kept.get(name) ?? []).map(entry => entry.payload),
    })),
  };
  const sceneChecked = validateEntryBrief(sceneBrief, { allowAbsentProtagonist: true });
  if (!sceneChecked.ok) return fail(sceneChecked.code, sceneChecked.message);

  if (!protagonistInScene) {
    const protagonistEntries = kept.get(protagonist.value) ?? [];
    if (protagonistEntries.length > 0) {
      const threadChecked = validateEntryBrief({
        at: '本场备料',
        place: '本场备料',
        protagonist: protagonist.value,
        locked: [],
        reserved: [],
        people: [{ name: protagonist.value, life: protagonistEntries.map(entry => entry.payload) }],
      });
      if (!threadChecked.ok) return fail(threadChecked.code, `主角本人的线索：${threadChecked.message}`);
    }
  }

  const outPeople = people.map(name => ({
    name,
    // 可见条目的输入顺序原样保留（稳定分组）；payload 是独立新对象，不与入参或 threads 共享引用。
    life: (kept.get(name) ?? []).map(entry => ({ ...entry.payload })),
  }));

  const threadPairs: [string, readonly ThreadItem[]][] = [];
  const withheld: { readonly holder: string; readonly count: number }[] = [];
  for (const holder of holderOrder) {
    const bucket = kept.get(holder);
    if (bucket !== undefined && bucket.length > 0) {
      const ordered = bucket
        .map((entry, order) => ({ entry, order }))
        .sort((left, right) => left.entry.at - right.entry.at || left.order - right.order);
      threadPairs.push([
        holder,
        ordered.map(({ entry }): ThreadItem => ({
          at: entry.at,
          kind: entry.kind,
          text: entry.text,
          basis: entry.basis,
        })),
      ]);
    }
    const count = withheldCount.get(holder) ?? 0;
    if (count > 0) withheld.push({ holder, count });
  }

  return {
    ok: true,
    value: {
      bookProtagonist: protagonist.value,
      protagonistInScene,
      inScene: [...people],
      people: outPeople,
      threads: Object.fromEntries(threadPairs),
      withheld,
    },
  };
}

/**
 * 校验收束并生成 `Full04bCastPlan`。失败只回安全的中文短句，不回显正文、姓名或路径。
 * 不修改入参；成功返回全新对象/数组。
 */
export function buildFull04bCast(input: unknown): Full04bResult<Full04bCastPlan> {
  try {
    return buildCast(input);
  } catch {
    // 恶意输入（会抛的 getter 等）不把异常文本带出去。
    return fail('invalid', '本场名单与生活材料格式无效');
  }
}

/**
 * 中性列出某位持有人已有的线索：只按 `at` 升序（同 `at` 保原顺序）给 `{at, kind, text}`，
 * 不评成长、不贴标签、不给“变化/没变”的结论，也不补写任何没有提供的条目。
 * 未知持有人或坏形状回空数组；返回新数组/新对象，改它不会动到传入的 plan。
 */
export function summarizeFull04bThread(
  state: Full04bCastPlan,
  holder: string,
): readonly { readonly at: number; readonly kind: string; readonly text: string }[] {
  try {
    if (typeof state !== 'object' || state === null) return [];
    const threads: unknown = state.threads;
    if (!isRecord(threads)) return [];
    if (typeof holder !== 'string' || !Object.hasOwn(threads, holder)) return [];
    const raw: unknown = threads[holder];
    if (!Array.isArray(raw)) return [];

    const rows: { readonly at: number; readonly kind: string; readonly text: string; readonly order: number }[] = [];
    for (let index = 0; index < raw.length; index += 1) {
      const item: unknown = raw[index];
      if (!isRecord(item)) continue;
      const at = item.at;
      const kind = item.kind;
      const text = item.text;
      if (typeof at !== 'number' || !Number.isSafeInteger(at)) continue;
      if (typeof kind !== 'string' || typeof text !== 'string') continue;
      rows.push({ at, kind, text, order: index });
    }
    rows.sort((left, right) => left.at - right.at || left.order - right.order);
    return rows.map(row => ({ at: row.at, kind: row.kind, text: row.text }));
  } catch {
    return [];
  }
}
