import type { DshHostContext, DshToolDefinition, DshToolRunContext } from './dsh-types.js';
import type { BookAccess } from '../../application/continuity-contract.js';
import { type OpeningProgressObserver } from '../../application/trial-progress.js';
export interface TrialProgressToolRuntime {
    readonly tool: DshToolDefinition;
    readonly observer: OpeningProgressObserver;
    /** F02：同一书位（books 表 / 同键 / 同许可）上的连续书位访问。 */
    readonly books: BookAccess<DshToolRunContext>;
    readonly dispose: () => void;
}
export declare function createTrialProgressTool(ctx: DshHostContext): TrialProgressToolRuntime;
