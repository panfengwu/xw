import type { DshHostContext, DshToolDefinition } from './dsh-types.js';
import type { EntrySceneToolRuntime } from './entry-scene-tool.js';
import { SCENE_PREP_TOOL } from '../../application/full04b-core-prep.js';
export { SCENE_PREP_TOOL };
export interface ScenePrepToolRuntime {
    readonly tool: DshToolDefinition;
    readonly dispose: () => void;
}
export interface ScenePrepToolOptions {
    /** 已建好的入场试演 runtime：只借它的 prepared bridge 装入/查/清状态，不另起工具或持久化。 */
    readonly entry: EntrySceneToolRuntime;
    /** 05A：显式开启全人物对白时才允许在 prepare 传 dialogueMode；旧配置 schema 不变。 */
    readonly fullCastDialogue?: boolean;
}
export declare function createScenePrepTool(ctx: DshHostContext, options: ScenePrepToolOptions): ScenePrepToolRuntime;
