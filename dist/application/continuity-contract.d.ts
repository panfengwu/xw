/** F02: internal contract only. No caller-provided authority, chapter identity or file path. */
import type { ActorRuntimePort } from './actor-runtime.js';
import type { StageSpokenCutInput } from '../domain/actor-stage.js';
import type { Chapter, Exchange, Life, Result, SceneRequest, Selected } from '../domain/series-contract.js';
import type { EntryReachView, EntrySceneProjection } from '../domain/entry-scene.js';
import type { DialogueEvent, DialogueHeard, DialogueVersion } from '../domain/full-cast-dialogue.js';
/** One selected edition. No dossier is a supported state, not a missing file. */
export interface SourcePin {
    readonly world: string;
    readonly anchors: string;
}
export interface Carry {
    readonly holder: string;
    readonly kind: 'said' | 'did' | 'heard' | 'half_heard' | 'saw';
    readonly fragment: string;
    readonly offset: number;
    readonly recognizedFrom?: string;
}
export interface CurrentBook {
    readonly selected: Selected;
    readonly pin: SourcePin | null;
    readonly carry: readonly Carry[];
    /**
     * 05A：随所选章节版本保存的最小说听。缺席等旧契约；存在时不要求片段出现在正文，
     * 不能与逐字 carry 混为一谈。
     */
    readonly speech?: DialogueVersion;
}
/** 首章入场试演：真正无前章。没有 selected/chapter/draft/review/card，只有空 carry。 */
export interface EntryOpeningBook {
    readonly opening: 'entry-no-chapter';
    readonly carry: readonly [];
}
export type BeatBook = CurrentBook | EntryOpeningBook;
export interface BookAccess<Exec> {
    /** No mutation. Missing, ambiguous, registered-anchor drift and invalid are distinct. */
    readonly current: (exec: Exec, projectDir?: string) => Promise<Result<CurrentBook>>;
    /** Explicit author choice for a registered book's formal starting point. */
    readonly fromFormal: (exec: Exec, projectDir?: string) => Promise<Result<CurrentBook>>;
    /** Compare full identity and generation while holding the same book slot. Never ask under the lock. */
    readonly commit: (exec: Exec, projectDir: string | undefined, expected: CurrentBook, change: BookChange, stillValid: () => Promise<boolean>) => Promise<Result<CurrentBook>>;
    /**
     * 同一项目书位的写入代次：remember、forget、fromFormal 与每次 commit 都递增。
     * 只读、按 projectIdentity 隔离；用于发现“写入后又删回 missing”与跨会话旧授权复活。
     */
    readonly epoch?: (projectIdentity: string) => number;
}
export type BookChange = {
    readonly kind: 'attach';
    readonly pin: SourcePin;
} | {
    readonly kind: 'advance';
    readonly child: Chapter;
    readonly carry: readonly Carry[];
    readonly speech?: DialogueVersion;
};
/** Source reader supplied by the DSH workspace adapter, fixed path, no model arguments. */
export interface MaterialPort {
    readonly read: () => Promise<string | undefined>;
    readonly hash: (text: string) => string;
}
export interface BoundScene {
    readonly request: SceneRequest;
    readonly lives: readonly Life[];
    /** 仅新入场路线：按人入场前生活投影；旧路径不带该键。 */
    readonly entry?: EntrySceneProjection;
    readonly writer: {
        readonly protagonist: string;
        readonly locked: readonly string[];
        readonly delegated: readonly string[];
        readonly reserved: readonly string[];
        readonly local: readonly {
            readonly at: number;
            readonly text: string;
        }[];
        readonly partial: boolean;
    };
}
export type InspectSource = (port: MaterialPort) => Promise<Result<{
    readonly pin: SourcePin;
    readonly protagonist: string;
    readonly locked: readonly string[];
}>>;
export type LoadScene = (port: MaterialPort, book: CurrentBook, verify: () => Promise<boolean>) => Promise<Result<BoundScene | null>>;
/** No raw packets, prompts, evidence, actor private notes or host IDs in these outward rows. */
export interface VisibleRow {
    readonly actor: string;
    readonly state: 'candidate' | 'silent' | 'failed' | 'timeout' | 'cancelled' | 'unverified';
    readonly ref?: string;
    readonly outcome?: 'speak' | 'act' | 'propose';
    readonly text?: string;
    readonly actionText?: string;
}
export interface Forward {
    readonly ref: string;
    readonly to: string;
    readonly channel: 'heard' | 'half_heard' | 'saw';
    readonly fragment: string;
    readonly recognized?: boolean;
}
/**
 * respond 的 changes 输入（仅入场试演路线）：明确一项已经成立的场面变化。
 * 只接已选且外显可见的第一拍候选；省略的字段沿用变化前状态，不靠文本推断。
 */
export interface EntryChangeInput {
    readonly ref: string;
    readonly actor: string;
    readonly location?: string;
    readonly doing?: string | null;
    readonly noticedBy?: readonly string[];
    readonly reach?: readonly EntryReachView[];
}
/** 一条“谁注意到了某位人物从哪到哪”的记录；只留 actor/from/to，不带依据。 */
export interface EntryAftermathNotice {
    readonly actor: string;
    readonly from: string;
    readonly to: string;
}
/**
 * 第二拍（变化后）的处境：由 continuity-actors 在 changes 校验通过后构造，
 * 交 dispatchBeat/buildRequests 使用。第一拍转送/entry 投影的合法性仍以 baseReach 为准。
 */
export interface EntryAftermath {
    readonly locations: Readonly<Record<string, string>>;
    readonly present: Readonly<Record<string, readonly string[]>>;
    /** 仅被 change 的 actor：null=此刻没有可报 doing；字符串=此刻 doing。 */
    readonly currentDoing: Readonly<Record<string, string | null>>;
    readonly noticed: Readonly<Record<string, readonly EntryAftermathNotice[]>>;
    readonly audible: Readonly<Record<string, readonly string[]>>;
    readonly baseReach: readonly EntryReachView[];
    readonly reach: readonly EntryReachView[];
}
/**
 * 本场派发事实的可写累计器（仅在 openBeat/dispatchBeat 内部传递）。
 * - runtimeEntered：进入本地演员运行端的次数（不是宿主已启动/已发送数）；
 * - hostStartAttempts：已向宿主发出启动调用的次数；
 * - hostStarted：宿主启动已确认的次数；
 * - hostStartUnknown：进入运行端后，本地无法证明宿主是否启动的次数。
 */
export interface MutableBeatDispatchFacts {
    runtimeEntered: number;
    hostStartAttempts: number;
    hostStarted: number;
    hostStartUnknown: number;
}
/** 呈现与核对用只读事实；发送与计费不在本层证明范围时不得冒充实数。 */
export interface BeatDispatchFacts extends Readonly<MutableBeatDispatchFacts> {
    readonly hostSend: 'unknown' | 'not-sent';
    readonly billed: 'unknown';
}
export interface Rehearsal {
    readonly rows: readonly VisibleRow[];
    readonly retainable: readonly string[];
    /** 只在明确选择按需接戏的普通入场里返回。reach 仅供主笔转送提示，不投演员。 */
    readonly relay?: {
        readonly beat: number;
        readonly remaining: number;
        readonly inactive: readonly string[];
        readonly reach: readonly EntryReachView[];
    };
}
/** 一次已选发言的公开事件形状；只来自真实候选与实际收件。 */
export interface SelectedSpeechEvent extends DialogueEvent {
    readonly ref: string;
}
/** 不唤醒收场的回执：只选当前拍真实候选，不调用演员运行端。 */
export interface BeatSettlement {
    readonly selected: readonly string[];
    readonly rows: readonly VisibleRow[];
    readonly added: readonly SelectedSpeechEvent[];
}
export type DialogueHeardRecord = DialogueHeard;
export interface EntryTurn {
    readonly wake: readonly string[];
    readonly spokenCuts: readonly StageSpokenCutInput[];
}
export interface BeatSession {
    readonly first: () => Promise<Result<Rehearsal>>;
    readonly next: (selected: readonly string[], deliveries: readonly Forward[], changes?: readonly EntryChangeInput[], turn?: EntryTurn) => Promise<Result<Rehearsal>>;
    readonly carryFor: (text: string, refs: readonly string[]) => Result<readonly Carry[]>;
    /**
     * 05A 全人物对白：列出本场已经明确选中并核过实收的发言事件（含裁切后的实说）。
     * 旧会话不提供；非全人物路径不调用。
     */
    readonly selectedSpeech?: () => readonly SelectedSpeechEvent[];
    /**
     * 05A：只选本场当前拍真实候选并收场，不再派发下一拍。允许 selected=[]。
     * 末拍不产生新的实际听闻，只保留说者本人实说。
     */
    readonly settle?: (selected: readonly string[]) => Promise<Result<BeatSettlement>>;
    /** 本场累计已确认启动的宿主演员次数（不是本地 run 次数；含后来作废/取消；close 不清零）。 */
    readonly dispatched: () => number;
    /** 本场派发事实；与 dispatched 同源，额外区分本地进入、宿主启动尝试/未知、发送与计费。 */
    readonly dispatchFacts: () => BeatDispatchFacts;
    readonly close: () => void;
}
export interface BeatAccess {
    /** 仅 entry。非空首拍名单表示已获按需、至多三拍的单独授权；省略仍是原双拍。 */
    readonly entryWake?: readonly string[];
    readonly book: BeatBook;
    readonly scene: BoundScene;
    readonly runtime: ActorRuntimePort;
    readonly issue: () => string;
    readonly verify: () => Promise<boolean>;
    readonly signal: AbortSignal;
    readonly timeoutMs: number;
}
export type OpenBeat = (access: BeatAccess) => Result<BeatSession>;
export type ExactExchange = Pick<Exchange, 'through' | 'place' | 'people' | 'reach'>;
