import type { DshHostContext } from './dsh-types.js';
/** Use only the exact, fully visible file window from this call. No file lookup, secondary read or cross-call state. */
export declare function chapterNote(cwd: string, value: unknown, content: readonly unknown[]): string | undefined;
/** Preserve the host read card and all prior decisions. An eventless host keeps its normal read behavior. */
export declare function installChapterReadNotes(ctx: DshHostContext): void;
