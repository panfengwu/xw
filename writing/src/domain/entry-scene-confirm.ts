/**
 * 全线 03｜作者确认前的可辨内容（R1-2）。
 *
 * 纯函数层：只读传入的 brief 视图与来源元数据，不读文件、不联网、不调模型。
 * - 读权限 detail 只能使用 path/owner/cutoff/at/protagonist/people，
 *   绝不出现正文、引文或 revision；
 * - 提案 detail 逐人逐条列出实际会投给演员的生活文本、basis、quote 与方向/属性，
 *   只列 brief 中已列入的条目与 quote，不展开整份 Markdown 原文；
 * - 口头提案与 Markdown 提案都在同一份逐条 detail 里说明来路；
 *   口头提案必须写明“不是既有史实”“仅限本场”。
 */

import type {
  EntryBasis,
  EntryBelief,
  EntryBriefView,
  EntryFactView,
  EntryObligationKind,
  EntryObligationRole,
  EntryObligationStatus,
  EntryObligationView,
  EntryPersonView,
  EntrySayingHeard,
  EntrySayingOrigin,
  EntrySayingView,
  EntryUnknownView,
} from './entry-scene.js';

/**
 * 单份作者确认 detail 的长度上限（按 JavaScript 字符串长度计）。
 * 由调用方在发问前判定；helper 本身不截断（截断会藏掉作者要核对的内容）。
 */
export const ENTRY_CONFIRM_DETAIL_MAX = 80000;

/** 来源元数据：提案 detail 只使用这五个字段，不读取来源的正文等其他字段。 */
export interface EntryConfirmSource {
  readonly kind: 'markdown' | 'oral';
  readonly path?: string;
  readonly revision: string;
  readonly owner: string;
  readonly cutoff: string;
}

export interface EntryReadPermissionDetailInput {
  readonly path: string;
  readonly owner: string;
  readonly cutoff: string;
  readonly at: string;
  readonly protagonist: string;
  readonly people: readonly string[];
}

export interface EntryProposalDetailInput {
  readonly brief: EntryBriefView;
  readonly source: EntryConfirmSource;
  readonly counts: Readonly<Record<EntryBasis, number>>;
}

/** 提案 detail 是否在上限之内（等于上限算在内）。 */
export function entryProposalDetailFits(detail: string): boolean {
  return detail.length <= ENTRY_CONFIRM_DETAIL_MAX;
}

const BASIS_LABEL: Readonly<Record<EntryBasis, string>> = {
  fixed: '已定（fixed）',
  proposal: '主笔提议（proposal）',
  rumor: '传闻（rumor）',
  unknown: '未知（unknown）',
};

const DEBT_KIND_LABEL: Readonly<Record<EntryObligationKind, string>> = {
  debt: 'debt（欠付）',
  promise: 'promise（承诺）',
};

const ROLE_LABEL: Readonly<Record<EntryObligationRole, string>> = {
  debtor: 'debtor（欠款人 debtor）',
  creditor: 'creditor（债权人 creditor）',
  promisor: 'promisor（承诺人 promisor）',
  promisee: 'promisee（受诺人 promisee）',
};

const STATUS_LABEL: Readonly<Record<EntryObligationStatus, string>> = {
  open: 'open（未结）',
  done: 'done（已了结）',
  claimed: 'claimed（已提出）',
};

const HEARD_LABEL: Readonly<Record<EntrySayingHeard, string>> = {
  whole: 'whole（整句听见）',
  half: 'half（只听见半句）',
};

const ORIGIN_LABEL: Readonly<Record<EntrySayingOrigin, string>> = {
  'in-world': 'in-world（本世界说法）',
  'real-world': 'real-world（书外掌故，不是本世界已发生的历史）',
  unknown: 'unknown（出处不明）',
};

const BELIEF_LABEL: Readonly<Record<EntryBelief, string>> = {
  believes: 'believes（相信）',
  doubts: 'doubts（存疑）',
  rejects: 'rejects（不信）',
  unknown: 'unknown（信否不明）',
};

/* -------------------------------------------------------------------------- */
/* 一、读权限（Markdown 专用；只问一次，读在同意之后）                         */
/* -------------------------------------------------------------------------- */

/**
 * Markdown 读权限一问的 detail。
 * 只用 path/owner/cutoff/at/protagonist/people，不接收也不输出正文、引文、revision。
 * 说清：尚未读取；同意后才会读取所选这一份文件并核对引文；只读这一份、不搜全库；
 * 选读 ≠ 采用提案 ≠ 演员试演 ≠ 保存；取消 = 不读、不采用、不派发。
 */
export function renderEntryReadPermissionDetail(input: EntryReadPermissionDetailInput): string {
  const people = input.people.length === 0 ? '（无）' : input.people.join('、');
  return [
    '【只读权限 · 尚未读取这份 Markdown】',
    `所选资料（工作区相对路径）：${input.path}`,
    `所属人：${input.owner}`,
    `截止点：${input.cutoff}`,
    `同一入场时点：${input.at}`,
    `主角：${input.protagonist}`,
    `本场人物（${input.people.length} 位）：${people}`,
    '',
    '当前尚未读取正文，也没有核对引文；同意后才会读取所选这一份文件并核对引文。这次只问你是否允许只读这份资料。',
    '只读范围：仅限上面这一份 Markdown 文件；不搜索全库，不读其他文件，不改动资料。',
    '选读 ≠ 采用提案 ≠ 演员试演 ≠ 保存。同意只读不等于采用开场提案、不等于允许额外演员调用、不等于保存首章；读取和核对完成后，还会另问你是否采用本场开场提案，演员试演与保存也各自另行确认。',
    '取消：不读取这份文件、不采用提案、不派发演员、不写盘。',
  ].join('\n');
}

/* -------------------------------------------------------------------------- */
/* 二、提案确认（口头 / Markdown 共用；逐人逐条）                              */
/* -------------------------------------------------------------------------- */

function quoteLines(quote: string | undefined, kind: EntryConfirmSource['kind']): string[] {
  if (quote === undefined) return ['     引文：（无）'];
  const note = kind === 'markdown'
    ? '引文已在所选 Markdown 逐字找到（只证明引字在原文出现，不证明据此概括/关系/结论成立）。'
    : '口头提案的引文没有所选 Markdown 原文可核，只是主笔转述（不证明据此概括/关系/结论成立）。';
  return [`     引文：「${quote}」`, `     ${note}`];
}

function renderFactBucket(
  title: string,
  items: readonly EntryFactView[],
  kind: EntryConfirmSource['kind'],
): string[] {
  const lines = [`【${title}】共 ${items.length} 条`];
  items.forEach((item, index) => {
    lines.push(`  ${index + 1}. 文本：${item.text}`);
    lines.push(`     basis：${BASIS_LABEL[item.basis]}`);
    lines.push(...quoteLines(item.quote, kind));
  });
  if (items.length === 0) lines.push('  （无）');
  return lines;
}

function renderSayingBucket(items: readonly EntrySayingView[], kind: EntryConfirmSource['kind']): string[] {
  const lines = [`【sayings｜听过的说法或典故（saying）】共 ${items.length} 条`];
  items.forEach((item, index) => {
    lines.push(`  ${index + 1}. 文本：${item.text}`);
    lines.push(`     basis：${BASIS_LABEL[item.basis]}`);
    lines.push(...quoteLines(item.quote, kind));
    lines.push(
      `     说法属性：heard=${HEARD_LABEL[item.heard]}；origin=${ORIGIN_LABEL[item.origin]}；`
      + `sourceKnown=${item.sourceKnown ? 'true（知道出处）' : 'false（不知道出处）'}；`
      + `meaningKnown=${item.meaningKnown ? 'true（懂得含义）' : 'false（不懂含义）'}；`
      + `belief=${BELIEF_LABEL[item.belief]}`,
    );
    lines.push('     只是听过的说法，不等于读过原书、知道真相或已有定论。');
  });
  if (items.length === 0) lines.push('  （无）');
  return lines;
}

function renderObligationBucket(items: readonly EntryObligationView[], kind: EntryConfirmSource['kind']): string[] {
  const lines = [`【obligations｜欠付或承诺（obligation）】共 ${items.length} 条`];
  items.forEach((item, index) => {
    lines.push(`  ${index + 1}. 文本：${item.text}`);
    lines.push(`     basis：${BASIS_LABEL[item.basis]}`);
    lines.push(...quoteLines(item.quote, kind));
    lines.push(
      `     方向与状态：debtKind=${DEBT_KIND_LABEL[item.debtKind]}；role=${ROLE_LABEL[item.role]}；`
      + `counterparty=${item.counterparty}；status=${STATUS_LABEL[item.status]}`,
    );
    lines.push('     方向字段已定，不得说反或换人；请核对 role 与 counterparty 是否与原文相符。');
  });
  if (items.length === 0) lines.push('  （无）');
  return lines;
}

function renderUnknownBucket(items: readonly EntryUnknownView[]): string[] {
  const lines = [`【unknowns｜未决问题或疑惑（unknown）】共 ${items.length} 条`];
  items.forEach((item, index) => {
    lines.push(`  ${index + 1}. 文本：${item.text}`);
    lines.push('     basis：未知（unknown）');
    lines.push('     这是未决问题或疑惑，不是答案；不得当作事实或自行补全。');
  });
  if (items.length === 0) lines.push('  （无）');
  return lines;
}

function renderPerson(
  person: EntryPersonView,
  index: number,
  protagonist: string,
  kind: EntryConfirmSource['kind'],
): string[] {
  const life = person.life;
  return [
    '',
    `━━ 第 ${index + 1} 位人物：${person.name}${person.name === protagonist ? '（本场主角）' : ''} ━━`,
    ...renderFactBucket('history｜本人经历（history）', life.history, kind),
    ...renderFactBucket('feelings｜先前心情（feeling）', life.feelings, kind),
    ...renderFactBucket('plans｜先前打算（plan）', life.plans, kind),
    ...renderFactBucket('doing｜入场时手头正在做的事（doing）', life.doing, kind),
    ...renderSayingBucket(life.sayings, kind),
    ...renderObligationBucket(life.obligations, kind),
    ...renderUnknownBucket(life.unknowns),
  ];
}

function sourceHeaderLines(source: EntryConfirmSource): string[] {
  if (source.kind === 'markdown') {
    return [
      '来源：所选 Markdown 开场资料（只读这一份；不搜索全库，不读其他文件）。',
      `来源（工作区相对路径）：${source.path ?? '（未给）'}`,
      `修订：${source.revision}`,
    ];
  }
  return [
    '来源：没有文件；主笔根据作者口头约束整理成简短开场提案（口头提案）。',
    '口头说明：这是口头整理的开场提案，不是既有史实，仅限本场使用；未在 Markdown 原文中核实。',
    '这不是既有史实/未核实；作者确认的仅是这份提案。',
  ];
}

/**
 * 提案确认的 detail（口头与 Markdown 共用）。
 * 逐人逐条列出全部 life 文本、basis（中英）、quote 原文与核对提醒、obligation 的
 * debtKind/role（中英）/counterparty/status、saying 的 heard/origin/sourceKnown/
 * meaningKnown/belief、以及 unknown 文本；另给来源、owner、cutoff、at、place、主角、
 * locked、reserved、人数与「材料区分」计数。
 * 只读 brief 和来源的元数据：不读来源正文，也不展开 brief 之外的任何内容。
 */
export function renderEntryProposalDetail(input: EntryProposalDetailInput): string {
  const { brief, source, counts } = input;
  const names = brief.people.map(person => person.name).join('、');
  const lines: string[] = [
    '【本场开场提案 · 作者确认前请逐人逐条核对】',
    ...sourceHeaderLines(source),
    `所属人：${source.owner}`,
    `截止点：${source.cutoff}`,
    `同一入场时点：${brief.at}`,
    `地方：${brief.place}`,
    `主角：${brief.protagonist}`,
    `已定条件（locked）：${brief.locked.length > 0 ? brief.locked.join('、') : '（无）'}`,
    `作者保留事项（reserved）：${brief.reserved.length > 0 ? brief.reserved.join('、') : '（无）'}`,
    `本场人物（${brief.people.length} 位）：${names}`,
    `材料区分：已定 ${counts.fixed} / 主笔提议 ${counts.proposal} / 传闻 ${counts.rumor} / 未知 ${counts.unknown}`,
    '',
    '【核对口径】',
    '下面按人物、按 life 分类逐条列出实际会投给演员的文本，以及依据强弱、引文与方向/属性；不是摘要，也不只是计数。',
    'basis 四类：已定（fixed）表示材料已定；主笔提议（proposal）是本次主笔提出、经你本场确认的提议，不等于既有史实；传闻（rumor）未经核实；未知（unknown）是未决问题或疑惑，不是答案。',
    '引文存在≠推断成立：即使引文逐字存在，也只证明引字在原文出现，不证明据此概括、关系方向或结论成立。',
    '若你发现文本、关系方向或结论与原文不符，请取消，让主笔改正后重提；取消不采用提案、不派发演员。',
  ];
  brief.people.forEach((person, index) => {
    lines.push(...renderPerson(person, index, brief.protagonist, source.kind));
  });
  lines.push(
    '',
    '【再次提醒】',
    '以上只列本场 brief（开场提案）中已列入的条目与引文；不附整份来源原文，也不读取其他文件。',
    '确认只表示你认可本场采用这份开场提案；不等于同意额外演员调用、试演或保存首章。取消不采用、不派发演员。',
  );
  return lines.join('\n');
}
