import type { CallContext } from './ports.js';
import type { ReviewFinding } from '../domain/continuation.js';
import type { DialogueVersion } from '../domain/full-cast-dialogue.js';
export type OpeningFailure = {
    readonly ok: false;
    readonly code: string;
    readonly message: string;
};
export declare const openingFailure: (code: string, message: string) => OpeningFailure;
export interface OpeningTrialPorts {
    readonly hash: (text: string) => string;
    readonly nextId: (prefix: string) => string;
    readonly now: () => number;
    readonly normalizePathCase: (path: string) => string;
}
export interface OpeningScope {
    readonly key: string;
    readonly projectDir: string;
    readonly projectIdentity: string;
}
/** An absent index is the only admission; an unreadable or malformed index is not an unregistered work. */
export declare function openingScope(ctx: CallContext, dir: string | undefined): Promise<OpeningScope | OpeningFailure>;
interface OpeningReview {
    readonly verdict: 'pass' | 'blocked';
    readonly summary: string;
    readonly findings: readonly ReviewFinding[];
}
export interface OpeningDraftView {
    readonly draftId: string;
    readonly revision: string;
    readonly chapterTitle: string;
    readonly text: string;
    /** 05A：仅全人物对白版本出现；展示/保存回执不改写它。 */
    readonly speech?: DialogueVersion;
}
/** Separate from continuation/adoption: one volatile draft per session and canonical project. */
export declare class OpeningTrials {
    private readonly ports;
    private readonly entries;
    constructor(ports: OpeningTrialPorts);
    private expire;
    private view;
    prepare(scope: OpeningScope, chapterTitle: string, text: string, expectedRevision?: string, speech?: DialogueVersion): OpeningDraftView | OpeningFailure;
    read(scope: OpeningScope): OpeningDraftView | OpeningFailure;
    private repairBlocker;
    canRepair(scope: OpeningScope): boolean;
    repair(scope: OpeningScope, draftId: string, revision: string, edits: unknown): Omit<OpeningDraftView, 'text'> | OpeningFailure;
    /** 只读判断：本会话当前是否已有暂存首章；不暴露正文，也不改稿。 */
    hasDraft(scope: OpeningScope): boolean;
    private current;
    review(scope: OpeningScope, draftId: string, revision: string, review: OpeningReview, expectedText?: string): Omit<OpeningDraftView, 'text'> | OpeningFailure;
    preview(scope: OpeningScope, draftId: string, revision: string, expectedText?: string): OpeningDraftView | OpeningFailure;
    save<T>(scope: OpeningScope, draftId: string, revision: string, write: (draft: OpeningDraftView) => Promise<T>, expectedText?: string): Promise<T | OpeningFailure>;
    saveAndRegister(ctx: CallContext, scope: OpeningScope, draftId: string, revision: string, projectTitle: string, expectedText?: string): Promise<OpeningFailure | {
        readonly ok: true;
        readonly projectId: string;
        readonly path: string;
        readonly indexPath: string;
        readonly revision: string;
    }>;
}
export {};
