/** Selected working fragments are not final chapters or long-term story state. */
export interface SegmentPart {
    readonly segmentId: string;
    readonly version: number;
    readonly text: string;
    readonly textSha256: string;
}
export interface SegmentComposition {
    readonly revision: number;
    readonly parts: readonly SegmentPart[];
    readonly history: readonly SegmentPart[];
    readonly pending: readonly string[];
    readonly assembled?: {
        readonly revision: number;
        readonly draftId: string;
    };
}
export declare const EMPTY_SEGMENTS: SegmentComposition;
export declare const MAX_SEGMENTS = 80;
export declare const MAX_SEGMENT_LENGTH = 100000;
export declare const MAX_SEGMENT_HISTORY_CHARS = 1600000;
export declare const SEGMENT_SEPARATOR = "\n\n";
export declare function assembleSegments(composition: SegmentComposition): string;
/** Parse persisted fragment state; a corrupt record must not become an empty composition. */
export declare function parseSegmentComposition(value: unknown): SegmentComposition | undefined;
