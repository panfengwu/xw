/**
 * F02｜普通“写作”的续章试读入口。
 *
 * This adapter is deliberately a thin composition layer: persistence and
 * permission live in A's `BookAccess`, world/material selection lives in B,
 * and actor dispatch lives in C.  The model can supply only the text of a
 * candidate and a short draft handle; the current book position, selected
 * parent, review/card and all author decisions come from the host.
 */
import type { ActorRuntimePort } from '../../application/actor-runtime.js';
import type { ResolveDialogue } from './entry-scene-tool.js';
import type { BookAccess, Carry, CurrentBook } from '../../application/continuity-contract.js';
import type { Result } from '../../domain/series-contract.js';
import { CHAPTER_TRIAL_TOOL } from './continuity-preview.js';
import type { DshAgent, DshHostContext, DshToolDefinition, DshToolRunContext } from './dsh-types.js';
export { CHAPTER_TRIAL_TOOL };
export declare const CONTINUITY_ACTIONS: readonly ["start", "freeze", "read", "review", "preview", "choose", "from_formal", "attach", "rehearse", "respond"];
export type ContinuityAction = (typeof CONTINUITY_ACTIONS)[number];
export declare const CHAPTER_QUESTION_PICK = "trial-chapter-pick";
export declare const CHAPTER_QUESTION_FORMAL = "trial-chapter-formal";
export declare const CHAPTER_QUESTION_SOURCE = "trial-chapter-source";
export declare const CHAPTER_QUESTION_ACTORS = "trial-chapter-actors";
export interface ContinuityToolOptions {
    /** The same BookAccess instance owned by createTrialProgressTool(ctx). */
    readonly books: BookAccess<DshToolRunContext>;
    /** Internal test seam only; production uses the native isolated actor runtime. */
    readonly actorRuntimeFactory?: (agent: DshAgent) => ActorRuntimePort | Promise<ActorRuntimePort>;
    readonly actorPreset?: string;
    readonly actorTimeoutMs?: number;
    /**
     * F03 entry-scene bridge: consulted only for `freeze(retain)` when there is no
     * F02 beat on this candidate group. `undefined` means "no live entry-scene
     * rehearsal" and falls back to the old stale answer; a `Result` is adopted
     * (and every fragment is still slice-checked against the normalized draft).
     */
    readonly externalCarry?: (exec: DshToolRunContext, projectDir: string | undefined, book: CurrentBook, text: string, refs: readonly string[]) => Promise<Result<readonly Carry[]> | undefined>;
    /** 05A：显式开启全人物对白时，把已收场来源与正文映射核对成版本记录。 */
    readonly resolveDialogue?: ResolveDialogue;
}
export interface ContinuityToolRuntime {
    readonly tool: DshToolDefinition;
    readonly dispose: () => void;
}
export declare function createContinuityTool(ctx: DshHostContext, options: ContinuityToolOptions): ContinuityToolRuntime;
