/**
 * 全线 03｜普通写作的可选人物入场试演。
 *
 * 这一层只做临时编排：资料/口头提案确认、按人材料投递、演员派发、状态失效与回收。
 * 它不写盘、不登记、不建书位、不采用、不造章节；完整首章仍走 writing_opening_trial，
 * 续章草稿仍走 writing_trial_chapter。旧 `试读场景.json` 的 attach/rehearse 路径不动。
 */
import type { ActorRuntimePort } from '../../application/actor-runtime.js';
import type { BeatBook, BookAccess, BoundScene, Carry, CurrentBook } from '../../application/continuity-contract.js';
import type { OpeningScope } from '../../application/opening-trial.js';
import type { EntryBriefView, EntrySceneProjection } from '../../domain/entry-scene.js';
import type { DialogueVersion } from '../../domain/full-cast-dialogue.js';
import type { Code } from '../../domain/series-contract.js';
import type { DshAgent, DshHostContext, DshToolDefinition, DshToolRunContext } from './dsh-types.js';
export declare const ENTRY_SCENE_TOOL = "writing_entry_scene";
export declare const ENTRY_SCENE_ACTIONS: readonly ["propose", "rehearse", "respond", "discard"];
export type EntrySceneAction = (typeof ENTRY_SCENE_ACTIONS)[number];
/** 05A 全人物对白明确开启时，才多出“只选不唤醒”的收场动作。 */
export declare const FULL_CAST_ACTIONS: readonly ["propose", "rehearse", "respond", "conclude", "discard"];
export type FullCastAction = (typeof FULL_CAST_ACTIONS)[number];
export declare const DIALOGUE_MODES: readonly ["inherit", "full-cast"];
export type DialogueMode = (typeof DIALOGUE_MODES)[number];
export declare const ENTRY_SCENE_QUESTION_BRIEF = "entry-scene-brief";
export declare const ENTRY_SCENE_QUESTION_READ = "entry-scene-read";
export declare const ENTRY_SCENE_QUESTION_ACTORS = "entry-scene-actors";
export declare const ENTRY_SCENE_CONFIRM_BRIEF = "\u4F7F\u7528\u672C\u573A\u5F00\u573A\u63D0\u6848";
export declare const ENTRY_SCENE_CONFIRM_READ = "\u5141\u8BB8\u53EA\u8BFB\u8FD9\u4EFD\u8D44\u6599";
export declare const ENTRY_SCENE_CONFIRM_ACTORS = "\u5141\u8BB8\u672C\u573A\u8BD5\u6F14";
export declare const ENTRY_SCENE_CANCEL = "\u53D6\u6D88";
type EntryFailureCode = 'entry_scene_invalid' | 'entry_scene_stale' | 'entry_scene_declined' | 'entry_scene_conflict' | 'entry_scene_unavailable';
export interface EntrySceneFailure {
    readonly ok: false;
    readonly code: EntryFailureCode;
    readonly message: string;
    /** 已确认启动的宿主演员次数（旧字段名保留）；仅当 >0 时出现，不拿本地 run 次数冒充。 */
    readonly dispatched?: number;
}
interface ScopeStamp {
    readonly root: string | undefined;
    readonly project: string | undefined;
}
export interface EntrySceneToolOptions {
    readonly entryRelay?: boolean;
    /** 05A：显式开启全人物对白模式；关闭时动作与 schema 保持旧样。 */
    readonly fullCastDialogue?: boolean;
    /** Same single BookAccess instance owned by createTrialProgressTool(ctx). */
    readonly books: BookAccess<DshToolRunContext>;
    /** Internal test seam, same as continuity-tool's actorRuntimeFactory. Production uses native isolation. */
    readonly actorRuntimeFactory?: (agent: DshAgent) => ActorRuntimePort | Promise<ActorRuntimePort>;
    readonly actorPreset?: string;
    readonly actorTimeoutMs?: number;
    /** Read-only check used to stop actors after an opening draft already exists. */
    readonly openingHasDraft?: (scope: OpeningScope) => boolean;
}
/** freeze bridge 内部可用的失败分因（普通数据）；不得进入最终 freeze 工具结果。 */
export type EntryCarryFailureReason = 'quote_missing' | 'quote_multiple' | 'ref_unavailable' | 'no_source' | 'stale' | 'ambiguous_state' | 'slice_mismatch';
export type EntryCarryResult = {
    readonly ok: true;
    readonly value: readonly Carry[];
} | {
    readonly ok: false;
    readonly code: Code;
    readonly reason?: EntryCarryFailureReason;
};
export interface EntrySceneToolRuntime {
    readonly tool: DshToolDefinition;
    /**
     * C 线 writing_trial_chapter.freeze(retain) 的桥。只有当前 session/project 存在本工具
     * 已成功 respond 且未失效的入场状态时才返回 Result；旧路线返回 undefined。
     */
    readonly externalCarry: (exec: DshToolRunContext, projectDir: string | undefined, book: CurrentBook, text: string, refs: readonly string[]) => Promise<EntryCarryResult | undefined>;
    readonly dispose: () => void;
    /** 05A：把已收场全人物对白与正文映射核对成版本记录；无相关状态返回 undefined。 */
    readonly resolveDialogue: ResolveDialogue;
    /** 现有入场材料不走独写小修；只核对首章会话和作品键，不读取或派发演员。 */
    readonly hasOpeningScene: (scope: OpeningScope) => boolean;
    /**
     * 全线 04B：新备料路径（writing_scene_prep）经作者确认后，把已确认的本场备料装进
     * 本工具同一份状态机，后续 rehearse/respond/freeze(retain) 仍走原有授权执行边界。
     * 只安装状态，不派发、不写盘；旧 propose 路径完全不受影响。
     */
    readonly prepared: EntryPreparedBridge;
}
/** 新备料路径已核过的来源事实（与旧 SourceFacts 同形，供 stateLive 复核）。 */
export interface EntryPreparedSource {
    readonly kind: 'markdown' | 'oral';
    readonly path?: string;
    readonly revision: string;
    readonly owner: string;
    readonly cutoff: string;
    readonly text?: string;
    readonly identity?: string;
    readonly canonicalPath?: string;
    readonly fingerprint?: string;
    readonly statVersion?: string;
}
/** 新备料路径装入同一状态机时提交的已确认备料（全部由主控 prep 入口校验/构造）。 */
export interface EntryPreparedInstall {
    readonly expected: EntryPreparedScopeInfo;
    readonly source: EntryPreparedSource;
    readonly brief: EntryBriefView;
    readonly projection: EntrySceneProjection;
    readonly book: BeatBook;
    readonly scene: BoundScene;
    readonly briefId: string;
    /** 05A：scene_prep 显式选择全人物对白时随备料装入。 */
    readonly dialogueMode?: DialogueMode;
}
export type DialogueResolveCode = 'speech_required' | 'speech_invalid' | 'speech_stale' | 'speech_unverified';
export type DialogueResolveResult = {
    readonly ok: true;
    readonly value: DialogueVersion;
} | {
    readonly ok: false;
    readonly code: DialogueResolveCode;
    readonly message: string;
};
export type ResolveDialogue = (exec: DshToolRunContext, projectDir: string | undefined, book: BeatBook | undefined, mapping: unknown, text: string) => Promise<DialogueResolveResult | undefined>;
export interface EntryPreparedScopeInfo {
    readonly stamp: ScopeStamp;
    readonly key: string;
    readonly sessionId: string;
    readonly cwd: string;
    readonly projectDir: string;
    readonly projectIdentity: string;
    readonly workspaceId: string;
    readonly bookEpoch: number;
    readonly mode: 'opening' | 'continuation';
    readonly hasOpeningDraft: boolean;
    readonly book?: CurrentBook;
}
export interface EntryPreparedBridge {
    readonly inspect: (exec: DshToolRunContext, projectDir: string | undefined) => Promise<{
        readonly ok: true;
        readonly value: EntryPreparedScopeInfo;
    } | EntrySceneFailure>;
    readonly install: (exec: DshToolRunContext, projectDir: string | undefined, input: EntryPreparedInstall) => Promise<{
        readonly ok: true;
        readonly briefId: string;
        readonly mode: 'opening' | 'continuation';
    } | EntrySceneFailure>;
    readonly live: (exec: DshToolRunContext, key: string, briefId: string) => Promise<boolean>;
    readonly drop: (key: string, briefId: string) => void;
}
export declare function createEntrySceneTool(ctx: DshHostContext, options: EntrySceneToolOptions): EntrySceneToolRuntime;
export {};
