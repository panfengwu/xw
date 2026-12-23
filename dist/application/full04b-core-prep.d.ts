/**
 * 全线 04B 主控 · 普通写作的长篇构思与本场备料（会话内，不写盘、不派发、不选版）。
 *
 * 本模块只放：公开入口常量、主笔可见视图类型、作者确认文案、渲染与纯小工具。
 * 真正的校验/分线能力分别在 A（构思）、B（本人生活）、C（世界/空间）、D（后果）模块，
 * 由适配层 `full04b-core-scene-prep-tool.ts` 统一调用并装进原 `writing_entry_scene` 状态机。
 */
import type { Full04bConceptionState, Full04bConsequenceView, Full04bDirectionView, Full04bReachRow, Full04bSpaceSnapshot, Full04bWorldView } from '../domain/full04b-core-contract.js';
import type { EntryBriefView, EntryReachView } from '../domain/entry-scene.js';
export declare const SCENE_PREP_TOOL = "writing_scene_prep";
export declare const SCENE_PREP_ACTIONS: readonly ["conceive", "prepare", "view", "forget"];
export type ScenePrepAction = (typeof SCENE_PREP_ACTIONS)[number];
export declare const SCENE_PREP_QUESTION_READ = "scene-prep-read";
export declare const SCENE_PREP_QUESTION_BRIEF = "scene-prep-brief";
export declare const SCENE_PREP_CONFIRM_READ = "\u5141\u8BB8\u53EA\u8BFB\u8FD9\u4EFD\u8D44\u6599";
export declare const SCENE_PREP_CONFIRM_BRIEF = "\u4F7F\u7528\u672C\u573A\u5907\u6599";
export declare const SCENE_PREP_CANCEL = "\u53D6\u6D88";
export declare const SCENE_PREP_LIMITS: {
    readonly sourceBytes: number;
    readonly requestBytes: number;
    readonly detail: 80000;
    readonly people: 8;
    readonly reachRows: 56;
    readonly lifePerPerson: 64;
    readonly consequences: 64;
    readonly claims: 64;
    readonly spots: 16;
    readonly views: 256;
    readonly directionText: 2000;
    readonly whyNow: 400;
    readonly premise: 4000;
    readonly categoryItems: 64;
    readonly categoryItem: 400;
};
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
    readonly protagonistThread: readonly {
        readonly at: number;
        readonly kind: string;
        readonly text: string;
        readonly basis: string;
    }[];
    readonly localFacts: readonly {
        readonly id: string;
        readonly at: number;
        readonly text: string;
    }[];
    readonly received: readonly {
        readonly holder: string;
        readonly id: string;
        readonly fact: string;
        readonly fragment: string;
        readonly received: number;
    }[];
    readonly balances: Readonly<Record<string, number>>;
    readonly changes: Full04bConsequenceView['changes'];
    readonly plans: Full04bConsequenceView['plans'];
    readonly judgments: Full04bConsequenceView['judgments'];
    readonly claims: Full04bConsequenceView['claims'];
    readonly olderClaims: Full04bConsequenceView['olderClaims'];
    readonly withheld: readonly {
        readonly holder: string;
        readonly count: number;
    }[];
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
    readonly source: {
        readonly kind: 'markdown' | 'oral';
        readonly path?: string;
        readonly revision: string;
    };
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
    readonly cast: readonly {
        readonly name: string;
    }[];
    readonly counts: {
        readonly fixed: number;
        readonly proposal: number;
        readonly rumor: number;
        readonly unknown: number;
    };
}
/** 书位快照的稳定标签：无前章 vs 具体已选章 + 代次 + 修订。 */
export declare function scenePrepBookStamp(mode: 'opening' | 'continuation', selection: ScenePrepSelection | null): string;
export declare function scenePrepSelectionOf(book: {
    readonly selected?: {
        readonly generation: number;
        readonly chapter: {
            readonly order: number;
            readonly title: string;
            readonly revision: string;
        };
    };
} | undefined): ScenePrepSelection | null;
export declare function scenePrepCounts(brief: EntryBriefView): ScenePrepStored['counts'];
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
    readonly withheld: readonly {
        readonly holder: string;
        readonly count: number;
    }[];
}
export declare function renderScenePrepDetail(input: ScenePrepDetailInput): string;
export declare function renderScenePrepReadDetail(input: {
    readonly path: string;
    readonly owner: string;
    readonly cutoff: string;
    readonly at: string;
    readonly protagonist: string;
    readonly people: readonly string[];
}): string;
export declare function scenePrepWriterBrief(value: ScenePrepWriterView): string[];
export declare function renderScenePrepResult(value: Record<string, unknown>): string[];
export declare function full04bDirectionOrNull(value: unknown): Full04bDirectionView | null;
export declare function reachRowsOf(value: unknown): readonly Full04bReachRow[] | null;
