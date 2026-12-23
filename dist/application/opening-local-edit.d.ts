/** Local replacements on the exact bytes of a blocked independent opening draft. */
export declare const OPENING_LOCAL_EDIT_LIMIT = 4;
export declare const OPENING_TEXT_MAX_BYTES = 128000;
export type OpeningLocalEditResult = {
    readonly ok: true;
    readonly text: string;
} | {
    readonly ok: false;
    readonly message: string;
};
/** Locate all edits on the same original before constructing anything. No fuzzy match or normalization. */
export declare function applyOpeningLocalEdits(original: string, input: unknown): OpeningLocalEditResult;
