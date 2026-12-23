/** Internal only. One selected edition, scoped history and separated viewpoints. */
import type { ActorPacket } from './actor-context.js';
import type { ActorCandidate, StageDelivery, StageReach } from './actor-stage.js';
import type { ReviewRequest } from './continuation.js';
export type Key = string;
export type Day = number;
export type Code = 'invalid' | 'scope' | 'stale' | 'conflict' | 'missing' | 'blocked' | 'declined' | 'unavailable' | 'limit';
export type Result<T> = {
    readonly ok: true;
    readonly value: T;
} | {
    readonly ok: false;
    readonly code: Code;
};
export interface Edition {
    readonly workspace: Key;
    readonly book: Key;
    readonly line: Key;
    readonly version: Key;
    readonly world: Key;
    readonly anchors: Key;
}
export interface Road {
    readonly id: Key;
    readonly from: Key;
    readonly to: Key;
    readonly days: number;
    readonly open: Day;
    readonly close: Day;
}
export interface Atlas {
    readonly edition: Edition;
    readonly places: readonly Key[];
    readonly roads: readonly Road[];
}
export interface Journey {
    readonly edition: Edition;
    readonly from: Key;
    readonly to: Key;
    readonly depart: Day;
    readonly through: Day;
}
export interface Route {
    readonly arrival: Day | null;
    readonly legs: readonly {
        readonly road: Key;
        readonly leave: Day;
        readonly arrive: Day;
    }[];
}
export type FindRoute = (atlas: Atlas, query: Journey) => Result<Route>;
export interface PublicFact {
    readonly id: Key;
    readonly at: Day;
    readonly place: Key;
    readonly text: string;
    readonly readerAt: Day | null;
}
export interface Cycle {
    readonly id: Key;
    readonly first: Day;
    readonly last: Day;
    readonly every: number;
    readonly key: Key;
    readonly delta: number;
    readonly place: Key;
    readonly text: string;
    readonly when?: {
        readonly key: Key;
        readonly min: number;
    };
}
export interface Notice {
    readonly id: Key;
    readonly fact: Key;
    readonly holder: Key;
    readonly to: Key;
    readonly depart: Day;
    readonly received: Day | null;
    readonly fragment: string;
}
export interface PastInput {
    readonly edition: Edition;
    readonly through: Day;
    readonly initial: Readonly<Record<string, number>>;
    readonly rules: readonly Cycle[];
    readonly facts: readonly PublicFact[];
    readonly notices: readonly Notice[];
}
export interface History {
    readonly edition: Edition;
    readonly through: Day;
    readonly balances: Readonly<Record<string, number>>;
    readonly facts: readonly PublicFact[];
    readonly notices: readonly (Notice & {
        readonly arrival: Day | null;
    })[];
}
export type Evolve = (atlas: Atlas, input: PastInput, route: FindRoute) => Result<History>;
export interface Stay {
    readonly place: Key;
    readonly start: Day;
    readonly end: Day;
}
export interface Detail {
    readonly id: Key;
    readonly at: Day;
    readonly kind: 'feeling' | 'plan' | 'belief' | 'private' | 'witness';
    readonly text: string;
    readonly fact?: Key;
}
export interface Person {
    readonly id: Key;
    readonly born: Day;
    readonly stays: readonly Stay[];
    readonly details: readonly Detail[];
}
export interface Life {
    readonly edition: Edition;
    readonly through: Day;
    readonly holder: Key;
    readonly place: Key | null;
    readonly entries: readonly {
        readonly id: Key;
        readonly at: Day;
        readonly kind: Detail['kind'] | 'told';
        readonly text: string;
    }[];
}
export type Recall = (atlas: Atlas, past: History, person: Person, route: FindRoute) => Result<Life>;
/** A receipt of selected outward material, not proof of an action's success. */
export interface Exchange {
    readonly edition: Edition;
    readonly through: Day;
    readonly place: Key;
    readonly people: readonly Key[];
    readonly reach: readonly StageReach[];
    readonly candidates: readonly ActorCandidate[];
    readonly chosen: readonly Key[];
    readonly deliveries: readonly StageDelivery[];
}
export interface IndividualRequest {
    readonly actor: Key;
    readonly packet: ActorPacket;
    readonly prompt: string;
}
export type NextRequests = (scene: Exchange, lives: readonly Life[]) => Result<readonly IndividualRequest[]>;
export interface Chapter {
    readonly edition: Edition;
    readonly order: number;
    readonly parent: Key | null;
    readonly title: string;
    readonly text: string;
    readonly revision: string;
    readonly draft: Key;
    readonly review: Key;
    readonly card: Key;
}
export interface Selected {
    readonly generation: number;
    readonly chapter: Chapter;
}
export interface ReadPort {
    readonly current: () => Promise<Selected | undefined>;
    readonly hash: (text: string) => string;
}
export interface ChapterPort extends ReadPort {
    readonly issue: () => Key;
    readonly select: (options: readonly {
        readonly card: Key;
        readonly title: string;
        readonly excerpt: string;
    }[]) => Promise<Key | null>;
    readonly replaceIfCurrent: (expected: Selected, child: Chapter) => Promise<boolean>;
}
export interface ChildDraft {
    readonly draft: Key;
    readonly title: string;
    readonly text: string;
    readonly revision: string;
}
export interface ChapterLine {
    readonly start: () => Promise<Result<Selected>>;
    readonly freeze: (title: string, text: string) => Promise<Result<ChildDraft>>;
    readonly read: (draft: Key) => Promise<Result<ChildDraft>>;
    readonly review: (input: ReviewRequest) => Promise<Result<Key>>;
    readonly preview: (draft: Key) => Promise<Result<Chapter>>;
    readonly choose: () => Promise<Result<Selected>>;
}
export type CreateLine = (port: ChapterPort) => ChapterLine;
export interface AnchorSet {
    readonly edition: Edition;
    readonly protagonist: Key;
    readonly locked: readonly string[];
    readonly delegated: readonly string[];
    readonly reserved: readonly string[];
}
export interface SceneRequest {
    readonly atlas: Atlas;
    readonly past: PastInput;
    readonly cast: readonly Person[];
    readonly author: AnchorSet;
    readonly exchange: Exchange;
}
export interface SceneOutput {
    readonly writer: {
        readonly previous: string;
        readonly nextOrder: number;
        readonly protagonist: Key;
        readonly locked: readonly string[];
        readonly delegated: readonly string[];
        readonly reserved: readonly string[];
        readonly local: readonly PublicFact[];
    };
    readonly reader: readonly string[];
    readonly requests: readonly IndividualRequest[];
}
export type Compose = (port: ReadPort, input: SceneRequest) => Promise<Result<SceneOutput>>;
/** Service-side continuation only; observations remain candidates until a later decision. */
export interface BeatRow {
    readonly holder: Key;
    readonly state: 'candidate' | 'silent' | 'failed' | 'timeout' | 'cancelled' | 'unverified';
    readonly candidate?: ActorCandidate;
}
export interface BeatPort {
    readonly verify: () => Promise<boolean>;
    readonly issue: () => Key;
    readonly signal: AbortSignal;
    readonly timeoutMs: number;
}
