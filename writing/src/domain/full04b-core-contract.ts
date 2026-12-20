/**
 * 全线 04B 主控共享契约：只放跨线共享的纯数据类型（无运行逻辑、无 IO）。
 *
 * 写者约定（2026-12-20 开工板）：
 *  - A 写 full04b-a-*.ts；B 写 full04b-b-*.ts；C 写 full04b-c-*.ts；D 写 full04b-d-*.ts。
 *  - 本文件由主控维护；其他线只读，不修改。各线自己的补充类型放各自模块并从本文件导入公共形状。
 */

import type { EntryLocalSpace as Full04bSpaceSnapshot } from './entry-scene.js';
export type { Full04bSpaceSnapshot };

export type Full04bCode =
  | 'invalid' | 'limit' | 'conflict' | 'scope' | 'missing'
  | 'stale' | 'blocked' | 'declined' | 'unavailable';

/** 统一结果：失败只带机器码和可公开的中文短说明，不回显正文/路径/隐私。 */
export type Full04bResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly code: Full04bCode; readonly message?: string };

/* -------------------------------------------------------------------------- */
/* A 线：作者原意、全书构思与方向（会话内可修订，不是永久画像）                  */
/* -------------------------------------------------------------------------- */

export type Full04bIntent = 'discuss' | 'prose' | 'scene';
export type Full04bBasisClass = 'fixed' | 'delegated' | 'reserved' | 'unrevealed' | 'tentative';

export interface Full04bDirectionView {
  readonly text: string;
  readonly whyNow?: string;
  readonly uncertain?: string;
  readonly origin: 'author' | 'writer';
}

/** A 线对外状态。revision 每次成功更新 +1；未提供的类别沿用旧值。 */
export interface Full04bConceptionState {
  readonly revision: number;
  readonly intent: Full04bIntent;
  readonly premise: string | null;
  readonly fixed: readonly string[];
  readonly delegated: readonly string[];
  readonly reserved: readonly string[];
  readonly unrevealed: readonly string[];
  readonly tentative: readonly string[];
  readonly direction: Full04bDirectionView | null;
  readonly focus: string | null;
  readonly protagonist: string | null;
  readonly protagonistBasis: 'author' | 'delegated' | null;
}

/* -------------------------------------------------------------------------- */
/* B 线：主角与场内名单分开、本人生活按持有人/时点投影                           */
/* -------------------------------------------------------------------------- */

export type Full04bLifeKind =
  | 'history' | 'feeling' | 'plan' | 'doing' | 'saying' | 'obligation' | 'unknown';

export interface Full04bLifeEntryInput {
  readonly holder: string;
  /** 这条生活属于哪一天（同一历法下的非负安全整数日）。at > 本场截止的条目不进本场材料。 */
  readonly at: number;
  readonly kind: Full04bLifeKind;
  readonly text: string;
  /** 与既有 entry-scene 的四种 basis 相同。 */
  readonly basis: 'fixed' | 'proposal' | 'rumor' | 'unknown';
  readonly quote?: string;
  /** 各 kind 的附加字段（heard/origin/sourceKnown/meaningKnown/belief/debtKind/role/counterparty/status）。 */
  readonly [field: string]: unknown;
}

export interface Full04bCastPlan {
  readonly bookProtagonist: string;
  readonly protagonistInScene: boolean;
  readonly inScene: readonly string[];
  /** 只含本场 people，顺序同输入；life 已按 holder 本人分组、按 at<=throughDay 过滤，并去掉 holder/at 两个传输键。 */
  readonly people: readonly { readonly name: string; readonly life: readonly Record<string, unknown>[] }[];
  /** 每位有记录的人（含不在场的主角）按 at 升序的本人线索；主笔用，不进演员包。 */
  readonly threads: Readonly<Record<string, readonly {
    readonly at: number; readonly kind: Full04bLifeKind; readonly text: string; readonly basis: string;
  }[]>>;
  /** 截止日之后被挡住的条目计数（只有数量，不带内容）。 */
  readonly withheld: readonly { readonly holder: string; readonly count: number }[];
}

/* -------------------------------------------------------------------------- */
/* C 线：世界历史/地图/消息/局部空间                                            */
/* -------------------------------------------------------------------------- */

export interface Full04bReachRow {
  readonly from: string;
  readonly to: string;
  readonly sight: boolean;
  readonly hearing: 'none' | 'partial' | 'clear';
}

export interface Full04bWorldNoticeView {
  readonly id: string;
  readonly fact: string;
  readonly holder: string;
  readonly to: string;
  readonly depart: number;
  readonly arrival: number | null;
  readonly received: number | null;
  readonly fragment: string;
}

export interface Full04bWorldView {
  readonly through: number;
  readonly localFacts: readonly { readonly id: string; readonly at: number; readonly place: string; readonly text: string }[];
  readonly allFacts: readonly { readonly id: string; readonly at: number; readonly place: string; readonly text: string }[];
  readonly balances: Readonly<Record<string, number>>;
  readonly notices: readonly Full04bWorldNoticeView[];
  /** 只含确收（received 非空且 <= through）的收件片段；按收件人分组。未到/未收不出现。 */
  readonly receivedBy: Readonly<Record<string, readonly {
    readonly id: string; readonly fact: string; readonly fragment: string; readonly received: number;
  }[]>>;
  /** 有 space 输入时是完整有向矩阵；无 space 时为 null（由主控决定缺省 reach）。 */
  readonly reach: readonly Full04bReachRow[] | null;
  readonly positions: Readonly<Record<string, string>> | null;
  readonly space?: Full04bSpaceSnapshot;
}

/* -------------------------------------------------------------------------- */
/* D 线：已选稿的选择与后果                                                     */
/* -------------------------------------------------------------------------- */

export interface Full04bSelectedSnapshot {
  readonly order: number;
  readonly title: string;
  readonly text: string;
  readonly revision: string;
  readonly generation: number;
}

export type Full04bConsequenceStatus = 'effective' | 'plan' | 'judgment';

export interface Full04bConsequenceView {
  readonly selected: {
    readonly order: number; readonly title: string; readonly revision: string; readonly generation: number;
  } | null;
  /** 可并回 B 线 life 台账的后果条目（holder/at/day/kind/text/basis/quote），at 由调用方给定 day。 */
  readonly life: readonly Full04bLifeEntryInput[];
  readonly changes: readonly {
    readonly id: string; readonly holder: string; readonly kind: string; readonly text: string; readonly quote: string;
  }[];
  readonly plans: readonly { readonly id: string; readonly holder: string; readonly text: string; readonly quote: string }[];
  readonly judgments: readonly { readonly id: string; readonly holder: string; readonly text: string; readonly quote: string }[];
  readonly claims: readonly {
    readonly key: string; readonly value: string; readonly at: string; readonly origin: string;
  }[];
  readonly olderClaims: readonly {
    readonly key: string; readonly value: string; readonly at: string; readonly origin: string;
  }[];
}
