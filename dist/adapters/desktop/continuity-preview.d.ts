import type { DshHostContext, DshJsonValue } from './dsh-types.js';
/** 独立续章试读投影；不复用首章、stage 或正式采用卡。 */
export declare const CHAPTER_TRIAL_PROJECTION = "writingChapterTrial";
export declare const CHAPTER_TRIAL_META = "writing-chapter-trial-preview-v1";
export declare const CHAPTER_TRIAL_TOOL = "writing_trial_chapter";
export interface ChapterTrialRow {
    readonly callId: string;
    readonly draftId: string;
    readonly chapterTitle: string;
    readonly order: number;
    readonly text: string;
    readonly revision: string;
}
interface ChapterTrialView {
    readonly byTurn: Readonly<Record<string, readonly ChapterTrialRow[]>>;
}
interface PendingPreview {
    readonly turn: number;
    readonly step: number;
    readonly draftId: string;
}
interface ChapterTrialState {
    readonly pending: Readonly<Record<string, PendingPreview>>;
    readonly view: ChapterTrialView;
}
/**
 * A committed preview result is the only source for this read-only card.
 * The native event fold adds the actual tool call id; the result meta carries
 * the exact text and all identity fields needed to display one card.
 */
export declare function chapterPreviewMeta(value: DshJsonValue): DshJsonValue;
declare function parseView(value: unknown): ChapterTrialView;
declare function parseState(value: unknown): ChapterTrialState;
declare function fold(state: ChapterTrialState, event: {
    readonly type?: string;
    readonly data?: unknown;
}): ChapterTrialState;
/** Pure history over committed native tool results; never reads the preview store. */
export declare function createChapterTrialProjection(): {
    key: string;
    stateSchema: {
        parse: typeof parseState;
    };
    init: () => ChapterTrialState;
    apply: typeof fold;
    wire: {
        viewSchema: {
            parse: typeof parseView;
        };
        view: (state: ChapterTrialState) => ChapterTrialView;
        summary: boolean;
    };
    stateVersion: number;
};
export declare function installChapterTrialProjection(ctx: DshHostContext): boolean;
export {};
