/**
 * 全线 04B 主控 · 普通写作的长篇构思与本场备料（会话内，不写盘、不派发、不选版）。
 *
 * 本模块只放：公开入口常量、主笔可见视图类型、作者确认文案、渲染与纯小工具。
 * 真正的校验/分线能力分别在 A（构思）、B（本人生活）、C（世界/空间）、D（后果）模块，
 * 由适配层 `full04b-core-scene-prep-tool.ts` 统一调用并装进原 `writing_entry_scene` 状态机。
 */
import type {
  Full04bConceptionState,
  Full04bConsequenceView,
  Full04bDirectionView,
  Full04bReachRow,
  Full04bSpaceSnapshot,
  Full04bWorldView,
} from '../domain/full04b-core-contract.js';
import type { EntryBriefView, EntryReachView } from '../domain/entry-scene.js';
import { renderEntryProposalDetail } from '../domain/entry-scene-confirm.js';

export const SCENE_PREP_TOOL = 'writing_scene_prep';
export const SCENE_PREP_ACTIONS = ['conceive', 'prepare', 'view', 'forget'] as const;
export type ScenePrepAction = (typeof SCENE_PREP_ACTIONS)[number];

export const SCENE_PREP_QUESTION_READ = 'scene-prep-read';
export const SCENE_PREP_QUESTION_BRIEF = 'scene-prep-brief';
export const SCENE_PREP_CONFIRM_READ = '允许只读这份资料';
export const SCENE_PREP_CONFIRM_BRIEF = '使用本场备料';
export const SCENE_PREP_CANCEL = '取消';

export const SCENE_PREP_LIMITS = {
  sourceBytes: 512 * 1024,
  requestBytes: 1024 * 1024,
  detail: 80_000,
  people: 8,
  reachRows: 56,
  lifePerPerson: 64,
  consequences: 64,
  claims: 64,
  spots: 16,
  views: 256,
  directionText: 2000,
  whyNow: 400,
  premise: 4000,
  categoryItems: 64,
  categoryItem: 400,
} as const;

export interface ScenePrepWriterView {
  readonly premise: string | null;
  readonly intent: Full04bConceptionState['intent'];
  readonly fixed: readonly string[];
  readonly delegated: readonly string[];
  readonly reserved: readonly string[];
  readonly unrevealed: readonly string[];
  readonly tentative: readonly string[];
  readonly direction: Full04bDirectionView | null;
  readonly focus: string | null;
  readonly protagonist: string | null;
  readonly protagonistBasis: 'author' | 'delegated' | null;
  readonly protagonistThread: readonly { readonly at: number; readonly kind: string; readonly text: string; readonly basis: string }[];
  readonly localFacts: readonly { readonly id: string; readonly at: number; readonly text: string }[];
  readonly received: readonly {
    readonly holder: string; readonly id: string; readonly fact: string; readonly fragment: string; readonly received: number;
  }[];
  readonly balances: Readonly<Record<string, number>>;
  readonly changes: Full04bConsequenceView['changes'];
  readonly plans: Full04bConsequenceView['plans'];
  readonly judgments: Full04bConsequenceView['judgments'];
  readonly claims: Full04bConsequenceView['claims'];
  readonly olderClaims: Full04bConsequenceView['olderClaims'];
  readonly withheld: readonly { readonly holder: string; readonly count: number }[];
  readonly notes: readonly string[];
}

export interface ScenePrepSelection {
  readonly order: number;
  readonly title: string;
  readonly revision: string;
  readonly generation: number;
}

export interface ScenePrepStored {
  readonly briefId: string;
  readonly mode: 'opening' | 'continuation';
  readonly bookStamp: string;
  readonly conceptionRevision: number;
  readonly selection: ScenePrepSelection | null;
  readonly source: { readonly kind: 'markdown' | 'oral'; readonly path?: string; readonly revision: string };
  readonly writer: ScenePrepWriterView;
  readonly scene: {
    readonly at: string;
    readonly place: string;
    readonly day: number;
    readonly people: readonly string[];
    readonly protagonist: string;
    readonly protagonistInScene: boolean;
    readonly space?: Full04bSpaceSnapshot;
    readonly reach: readonly EntryReachView[];
  };
  /** 只列本场名单，不带任何逐人生活原文（逐人材料只随本人演员请求）。 */
  readonly cast: readonly { readonly name: string }[];
  readonly counts: { readonly fixed: number; readonly proposal: number; readonly rumor: number; readonly unknown: number };
}

/** 书位快照的稳定标签：无前章 vs 具体已选章 + 代次 + 修订。 */
export function scenePrepBookStamp(mode: 'opening' | 'continuation', selection: ScenePrepSelection | null): string {
  if (mode === 'opening' || selection === null) return 'opening';
  return `${String(selection.order)}:${String(selection.generation)}:${selection.revision}`;
}

export function scenePrepSelectionOf(book: {
  readonly selected?: { readonly generation: number; readonly chapter: {
    readonly order: number; readonly title: string; readonly revision: string;
  } };
} | undefined): ScenePrepSelection | null {
  if (book === undefined || book.selected === undefined) return null;
  const chapter = book.selected.chapter;
  return { order: chapter.order, title: chapter.title, revision: chapter.revision, generation: book.selected.generation };
}

export function scenePrepCounts(brief: EntryBriefView): ScenePrepStored['counts'] {
  const counts = { fixed: 0, proposal: 0, rumor: 0, unknown: 0 };
  for (const person of brief.people) {
    const life = person.life;
    for (const item of [...life.history, ...life.feelings, ...life.plans, ...life.doing,
      ...life.sayings, ...life.obligations, ...life.unknowns]) {
      counts[item.basis] += 1;
    }
  }
  return counts;
}

function reachLine(rows: readonly EntryReachView[]): string {
  if (rows.length === 0) return '（本场只有一人；无方向对）';
  const lines = rows.map(row =>
    `  - ${row.from} → ${row.to}：可见=${row.sight ? '是' : '否'}；可听=${row.hearing}`);
  return lines.join('\n');
}

function noticeStatus(notice: Full04bWorldView['notices'][number]): string {
  if (notice.received !== null) return `已确收（第 ${String(notice.received)} 日）`;
  if (notice.arrival !== null) return `已到未收（第 ${String(notice.arrival)} 日抵达；不构成亲闻）`;
  return '未到（截止内无抵达；不构成亲闻）';
}

export interface ScenePrepDetailInput {
  readonly brief: EntryBriefView;
  readonly source: {
    readonly kind: 'markdown' | 'oral';
    readonly path?: string;
    readonly revision: string;
    readonly owner: string;
    readonly cutoff: string;
  };
  readonly counts: ScenePrepStored['counts'];
  readonly conception: Full04bConceptionState;
  readonly world: Full04bWorldView | null;
  readonly worldSupplied: boolean;
  readonly spaceSupplied: boolean;
  readonly consequences: Full04bConsequenceView | null;
  readonly selection: ScenePrepSelection | null;
  readonly protagonistInScene: boolean;
  readonly withheld: readonly { readonly holder: string; readonly count: number }[];
}

/**
 * 作者确认（逐人逐条）文案：复用已有逐人条目展示，另加作者锚点、世界/消息、空间与后果。
 * 不含整份来源原文；只列本场实际会用到的材料。
 */
function describeSpace(space: Full04bSpaceSnapshot): string[] {
  const positions = Object.entries(space.at).map(([name, spot]) => `${name}在${spot}`).join('；');
  const ways = space.moves.map(row => `${row.from}→${row.to}（${row.open ? '通' : '不通'}）`);
  return [`所在位置：${positions}`, `可移动的方向以直达通路为准，未列不通：${ways.join('；') || '无'}`];
}

export function renderScenePrepDetail(input: ScenePrepDetailInput): string {
  const { brief, source, counts, conception, world, consequences, selection } = input;
  const parts: string[] = [];
  parts.push(renderEntryProposalDetail({ brief, source, counts }));
  parts.push('', '【04B 本场备料补充 · 作者锚点】');
  parts.push(`构思修订：第 ${String(conception.revision)} 次`);
  parts.push(`作者原话：${conception.premise ?? '（未记录）'}`);
  parts.push(`作者已定（fixed）：${conception.fixed.length > 0 ? conception.fixed.join('、') : '（无）'}`);
  parts.push(`委托主笔（delegated）：${conception.delegated.length > 0 ? conception.delegated.join('、') : '（无）'}`);
  parts.push(`保留未定（reserved）：${conception.reserved.length > 0 ? conception.reserved.join('、') : '（无）'}`);
  parts.push(`已定未揭（unrevealed，仅主笔知情，不投演员）：${conception.unrevealed.length > 0 ? conception.unrevealed.join('、') : '（无）'}`);
  parts.push(`写手暂想（tentative，可换可撤，不是结论）：${conception.tentative.length > 0 ? conception.tentative.join('、') : '（无）'}`);
  parts.push(`当前全书方向（${conception.direction?.origin === 'author' ? '作者指定' : '主笔暂想'}）：${conception.direction === null ? '（未定）' : conception.direction.text}`);
  if (conception.direction?.whyNow !== undefined) parts.push(`为什么是现在：${conception.direction.whyNow}`);
  if (conception.direction?.uncertain !== undefined) parts.push(`什么还说不准：${conception.direction.uncertain}`);
  parts.push(`切入处（focus）：${conception.focus ?? '（未另指）'}`);
  parts.push(`全书主角：${brief.protagonist}（${input.protagonistInScene ? '本场在场' : '本场不在场；不派发、不冒名'}）`);
  parts.push(`本场在场名单（${brief.people.length} 位）：${brief.people.map(person => person.name).join('、')}`);
  parts.push('本场可达（有向；看不到/听不到的默认没有见闻；可达也不等于亲收或听懂）：');
  parts.push(reachLine(brief.reach));
  if (input.withheld.length > 0) {
    parts.push(`截止日之后未纳入本场的条目：${input.withheld.map(row => `${row.holder} ${String(row.count)} 条`).join('；')}（只有数量，不带内容）`);
  }
  if (input.worldSupplied && world !== null) {
    parts.push('', `【世界与历史 · 第 ${String(world.through)} 日截止】`);
    parts.push(`本场地点：${brief.place}`);
    parts.push(`余额：${JSON.stringify(world.balances)}`);
    parts.push(`本场可见公共事实（${String(world.localFacts.length)} 条）：`);
    for (const fact of world.localFacts) parts.push(`  - 第 ${String(fact.at)} 日：${fact.text}`);
    parts.push(`消息（${String(world.notices.length)} 条；到≠收）：`);
    for (const notice of world.notices) {
      parts.push(`  - ${notice.holder} ← 「${notice.fragment}」（发出 ${String(notice.depart)} 日；${noticeStatus(notice)}）`);
    }
    if (world.notices.length === 0) parts.push('  （无）');
  } else {
    parts.push('', '【世界与历史】本场没有提供资料；不猜整部编年史，照常独写。');
  }
  if (input.spaceSupplied && world?.space !== undefined) {
    parts.push('', '【局部空间】已按本场位置与有向可见/可听关系换算上表可达；局部方向、注意到、亲收与听懂分开，不从“同场”自动共享见闻。');
    parts.push(...describeSpace(world.space));
  }
  if (selection !== null) {
    parts.push('', `【本版已选稿】第 ${String(selection.order)} 章《${selection.title}》 · ${selection.revision}`);
  }
  if (consequences !== null && consequences.selected !== null) {
    parts.push('【从已选稿带来的后果 · 只按当前宿主已选原文逐字核对，不读未选稿】');
    parts.push(`有效变更（effective，${String(consequences.changes.length)} 条）：`);
    for (const item of consequences.changes) parts.push(`  - ${item.holder}｜${item.kind}：${item.text}  〔引文：「${item.quote}」〕`);
    parts.push(`只是打算（plan，${String(consequences.plans.length)} 条；不等于已做成）：`);
    for (const item of consequences.plans) parts.push(`  - ${item.holder}：${item.text}  〔引文：「${item.quote}」〕`);
    parts.push(`旁人判断/未证实（judgment，${String(consequences.judgments.length)} 条；不写成已发生事实）：`);
    for (const item of consequences.judgments) parts.push(`  - ${item.holder}：${item.text}  〔引文：「${item.quote}」〕`);
    parts.push(`新时点主张：${consequences.claims.length > 0 ? consequences.claims.map(item => `${item.key}=${item.value}@${item.at}(${item.origin})`).join('；') : '（无）'}`);
    parts.push(`较早时点主张（旧资料，不当现状）：${consequences.olderClaims.length > 0 ? consequences.olderClaims.map(item => `${item.key}=${item.value}@${item.at}(${item.origin})`).join('；') : '（无）'}`);
  }
  parts.push(
    '',
    '【口径与边界】',
    '引文逐字出现只证明“引字在原文/已选稿里出现”，不证明据此概括、关系或结论成立；机器只核来源、身份、明示类别、授权与版本，解释分歧属主笔/作者判断。',
    '确认只表示本场采用这份备料；不等于允许演员调用、选版、保存或采用。演员仍会另问；取消则不保留本场备料、不派发演员。',
  );
  return parts.join('\n');
}

export function renderScenePrepReadDetail(input: {
  readonly path: string;
  readonly owner: string;
  readonly cutoff: string;
  readonly at: string;
  readonly protagonist: string;
  readonly people: readonly string[];
}): string {
  return [
    '【只读权限 · 尚未读取这份 Markdown】',
    `所选资料（工作区相对路径）：${input.path}`,
    `所属人：${input.owner}`,
    `截止点：${input.cutoff}`,
    `本场统一时点：${input.at}`,
    `全书主角：${input.protagonist}`,
    `本场在场人物（${String(input.people.length)} 位）：${input.people.join('、')}`,
    '',
    '当前尚未读取正文，也没有核对引文；同意后才会读取所选这一份文件并核对引文。只问是否允许只读这份资料。',
    '只读范围：仅限上面这一份 Markdown；不搜全库、不读其他文件、不改资料。',
    '选读 ≠ 采用本场备料 ≠ 演员试演 ≠ 保存/采用。读后还会另问是否采用本场备料；演员费用另问。',
    '取消：不读取这份文件、不采用备料、不派发演员、不写盘。',
  ].join('\n');
}

export function scenePrepWriterBrief(value: ScenePrepWriterView): string[] {
  const lines: string[] = [];
  lines.push('【主笔可用构思】');
  lines.push(`作者原话：${value.premise ?? '（未记录）'}`);
  lines.push(`已定（不可改）：${value.fixed.length > 0 ? value.fixed.join('；') : '（无）'}`);
  lines.push(`委托主笔：${value.delegated.length > 0 ? value.delegated.join('；') : '（无）'}`);
  lines.push(`保留未定（不要替作者定）：${value.reserved.length > 0 ? value.reserved.join('；') : '（无）'}`);
  lines.push(`已定未揭（写时别揭）：${value.unrevealed.length > 0 ? value.unrevealed.join('；') : '（无）'}`);
  lines.push(`写手暂想（可换可撤）：${value.tentative.length > 0 ? value.tentative.join('；') : '（无）'}`);
  lines.push(`当前方向：${value.direction === null ? '（未定）' : value.direction.text}`);
  if (value.direction?.whyNow !== undefined) lines.push(`为什么是现在：${value.direction.whyNow}`);
  if (value.direction?.uncertain !== undefined) lines.push(`还说不准：${value.direction.uncertain}`);
  lines.push(`主角：${value.protagonist ?? '（未定）'}`);
  return lines;
}

export function renderScenePrepResult(value: Record<string, unknown>): string[] {
  if (value.ok !== true) return [];
  const lines: string[] = [];
  const writer = value.writer as ScenePrepWriterView | undefined;
  if (writer === undefined) return lines;
  lines.push(`【本场备料已确认 · ${String(value.briefId ?? '')}】`);
  lines.push(`本场：${String(value.scene && (value.scene as { place?: string }).place || '')} · ${String(value.scene && (value.scene as { at?: string }).at || '')} · 第 ${String(value.scene && ((value.scene as { day?: number }).day ?? ''))} 日`);
  const space = (value.scene as ScenePrepStored['scene'] | undefined)?.space;
  if (space !== undefined) lines.push(...describeSpace(space));
  lines.push(`作者已定：${writer.fixed.length > 0 ? writer.fixed.join('；') : '（无）'}`);
  lines.push(`保留未定：${writer.reserved.length > 0 ? writer.reserved.join('；') : '（无）'}`);
  lines.push(`已定未揭：${writer.unrevealed.length > 0 ? writer.unrevealed.join('；') : '（无）'}`);
  lines.push(`当前方向：${writer.direction === null ? '（未定）' : writer.direction.text}${writer.direction?.whyNow ? `（为什么是现在：${writer.direction.whyNow}）` : ''}${writer.direction?.uncertain ? `（还说不准：${writer.direction.uncertain}）` : ''}`);
  lines.push(`主角：${writer.protagonist ?? '（未定）'}`);
  if (writer.focus) lines.push(`本场切入处：${writer.focus}`);
  if (writer.protagonistThread.length > 0) {
    lines.push('主角本人线索（按时点，不是预定情节）：');
    for (const row of writer.protagonistThread) lines.push(`  - 第 ${row.at} 日 [${row.kind}/${row.basis}] ${row.text}`);
  }
  if (writer.localFacts.length > 0) {
    lines.push('本场可见公共事实：');
    for (const fact of writer.localFacts) lines.push(`  - 第 ${String(fact.at)} 日：${fact.text}`);
  }
  if (writer.received.length > 0) {
    lines.push('已确收的来信（只进收件人）：');
    for (const item of writer.received) lines.push(`  - ${item.holder} 收到「${item.fragment}」（第 ${String(item.received)} 日）`);
  }
  if (writer.changes.length + writer.plans.length + writer.judgments.length > 0) {
    lines.push(`已选稿后果：有效 ${String(writer.changes.length)} / 打算 ${String(writer.plans.length)} / 判断 ${String(writer.judgments.length)}`);
    for (const item of writer.changes) lines.push(`  - [已发生] ${item.holder}：${item.text}`);
    for (const item of writer.plans) lines.push(`  - [只是打算] ${item.holder}：${item.text}`);
    for (const item of writer.judgments) lines.push(`  - [旁人判断] ${item.holder}：${item.text}`);
  }
  lines.push('本场资料不代表已试演。若另获授权，每人只收到自己的材料。');
  return lines;
}

export function full04bDirectionOrNull(value: unknown): Full04bDirectionView | null {
  if (value === null || typeof value !== 'object') return null;
  const item = value as { text?: unknown; whyNow?: unknown; uncertain?: unknown; origin?: unknown };
  if (typeof item.text !== 'string') return null;
  return {
    text: item.text,
    ...(typeof item.whyNow === 'string' ? { whyNow: item.whyNow } : {}),
    ...(typeof item.uncertain === 'string' ? { uncertain: item.uncertain } : {}),
    origin: item.origin === 'author' ? 'author' : 'writer',
  };
}

export function reachRowsOf(value: unknown): readonly Full04bReachRow[] | null {
  if (!Array.isArray(value)) return null;
  const rows: Full04bReachRow[] = [];
  for (const item of value) {
    if (typeof item !== 'object' || item === null) return null;
    const row = item as { from?: unknown; to?: unknown; sight?: unknown; hearing?: unknown };
    if (typeof row.from !== 'string' || typeof row.to !== 'string' || typeof row.sight !== 'boolean') return null;
    if (row.hearing !== 'none' && row.hearing !== 'partial' && row.hearing !== 'clear') return null;
    rows.push({ from: row.from, to: row.to, sight: row.sight, hearing: row.hearing });
  }
  return rows;
}
