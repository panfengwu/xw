import type { OpeningDraftView } from '../../application/opening-trial.js';
import type { DshHostContext, DshJsonValue } from './dsh-types.js';
export declare const OPENING_TRIAL_TOOL = "writing_opening_trial";
interface PreviewCall {
    readonly turn: number;
    readonly step: number;
    readonly draftId: string;
    readonly revision: string;
}
interface DeliveredPreview extends OpeningDraftView {
    readonly callId: string;
}
interface OpeningTrialView {
    readonly byTurn: Readonly<Record<string, readonly DeliveredPreview[]>>;
}
interface OpeningTrialState {
    readonly pending: Readonly<Record<string, PreviewCall>>;
    readonly view: OpeningTrialView;
}
/** DSH saves this alongside the native tool result, not in the model's reply or a work file. */
export declare function openingPreviewMeta(value: DshJsonValue): DshJsonValue;
declare function parseView(value: unknown): OpeningTrialView;
declare function parseState(value: unknown): OpeningTrialState;
declare function fold(state: OpeningTrialState, event: {
    readonly type?: string;
    readonly data?: unknown;
}): OpeningTrialState;
/** Pure history over committed native tool results. The current draft store is not consulted. */
export declare function createOpeningTrialProjection(): {
    key: string;
    stateSchema: {
        parse: typeof parseState;
    };
    init: () => OpeningTrialState;
    apply: typeof fold;
    wire: {
        viewSchema: {
            parse: typeof parseView;
        };
        view: (state: OpeningTrialState) => OpeningTrialView;
        summary: boolean;
    };
    stateVersion: number;
};
export declare function installOpeningTrialProjection(ctx: DshHostContext): boolean;
export {};
