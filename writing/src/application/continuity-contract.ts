/** F02: internal contract only. No caller-provided authority, chapter identity or file path. */
import type { ActorRuntimePort } from './actor-runtime.js';
import type { Chapter, Exchange, Life, Result, SceneRequest, Selected } from '../domain/series-contract.js';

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
}
export interface BookAccess<Exec> {
  /** No mutation. Missing, ambiguous, registered-anchor drift and invalid are distinct. */
  readonly current: (exec: Exec, projectDir?: string) => Promise<Result<CurrentBook>>;
  /** Explicit author choice for a registered book's formal starting point. */
  readonly fromFormal: (exec: Exec, projectDir?: string) => Promise<Result<CurrentBook>>;
  /** Compare full identity and generation while holding the same book slot. Never ask under the lock. */
  readonly commit: (exec: Exec, projectDir: string | undefined, expected: CurrentBook,
    change: BookChange, stillValid: () => Promise<boolean>) => Promise<Result<CurrentBook>>;
}
export type BookChange =
  | { readonly kind: 'attach'; readonly pin: SourcePin }
  | { readonly kind: 'advance'; readonly child: Chapter; readonly carry: readonly Carry[] };

/** Source reader supplied by the DSH workspace adapter, fixed path, no model arguments. */
export interface MaterialPort {
  readonly read: () => Promise<string | undefined>;
  readonly hash: (text: string) => string;
}
export interface BoundScene {
  readonly request: SceneRequest;
  readonly lives: readonly Life[];
  readonly writer: {
    readonly protagonist: string;
    readonly locked: readonly string[];
    readonly delegated: readonly string[];
    readonly reserved: readonly string[];
    readonly local: readonly { readonly at: number; readonly text: string }[];
    readonly partial: boolean;
  };
}
export type InspectSource = (port: MaterialPort) => Promise<Result<{
  readonly pin: SourcePin; readonly protagonist: string; readonly locked: readonly string[];
}>>;
export type LoadScene = (port: MaterialPort, book: CurrentBook,
  verify: () => Promise<boolean>) => Promise<Result<BoundScene | null>>;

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
  readonly ref: string; readonly to: string; readonly channel: 'heard' | 'half_heard' | 'saw';
  readonly fragment: string; readonly recognized?: boolean;
}
export interface Rehearsal {
  readonly rows: readonly VisibleRow[];
  readonly retainable: readonly string[];
}
export interface BeatSession {
  readonly first: () => Promise<Result<Rehearsal>>;
  readonly next: (selected: readonly string[], deliveries: readonly Forward[]) => Promise<Result<Rehearsal>>;
  readonly carryFor: (text: string, refs: readonly string[]) => Result<readonly Carry[]>;
  readonly close: () => void;
}
export interface BeatAccess {
  readonly book: CurrentBook;
  readonly scene: BoundScene;
  readonly runtime: ActorRuntimePort;
  readonly issue: () => string;
  readonly verify: () => Promise<boolean>;
  readonly signal: AbortSignal;
  readonly timeoutMs: number;
}
export type OpenBeat = (access: BeatAccess) => Result<BeatSession>;
export type ExactExchange = Pick<Exchange, 'through' | 'place' | 'people' | 'reach'>;
