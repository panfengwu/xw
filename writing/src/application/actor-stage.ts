/**
 * F3–F8 演员调度（应用层）：按需唤醒、逐人材料、选用、下一拍、撤换与证据。
 *
 * 边界：
 * - 场景身份由适配器核验后传入；这里不再自报作品或前章；
 * - 每人一份材料包与请求；不继承主写手会话；
 * - 只把主写手选用的内容传给实际可感知的人；
 * - 失败、超时、取消、缺材料与主动沉默分别记录；
 * - 这里不写正文、不写正式索引，也不调用采用/审核入口。
 */

import { actorPrompt, buildActorPacket } from '../domain/actor-context.js';
import type { ActorKnowledgeInput, ActorPacket, ActorPerception, ActorPriorHeard, ActorPriorSceneInput, ActorPriorSaid, ActorRelationshipInput } from '../domain/actor-context.js';
import {
  acceptsStageReceipt,
  advanceStageScene,
  isStageTrialBindScene,
  openStageScene,
  outwardForDeliveries,
  recordStageBeat,
  selectStageCandidates,
  stageSceneSight,
  validateActorOutput,
  validateDeliveries,
  wakeList,
  withdrawStageScene,
} from '../domain/actor-stage.js';
import type {
  ActorBeat,
  ActorCandidate,
  ActorDispatchRow,
  ActorDispatchStatus,
  StageDelivery,
  StageScene,
  StageSpokenCutInput,
  StageSceneIdentity,
  StageSceneInput,
  StageSceneKind,
  StageTrialBindingIdentity,
} from '../domain/actor-stage.js';
import type { ActorRuntimeEvidence, ActorRuntimeOutcome, ActorRuntimePort } from './actor-runtime.js';
import { collectActionOffers } from './action-offers.js';
import { buildStageActionReceipt } from './stage-action-receipt.js';
import type { StageActionReceipt } from './stage-action-receipt.js';
import type { StageActionEvidence } from './stage-action-evidence.js';
import type { TrialActionsProjection } from '../domain/trial-actions.js';
import type { StageSpeechEvidence, StageSpeechRequestFact, StageSpeechScope, StageSpeechSelectionItem } from './stage-speech.js';

/** 0.2.46 动作取舍的作用域：沿用说听作用域，再补本场已核的正规项目目录。 */
export interface StageActionScope extends StageSpeechScope {
  readonly projectDir: string;
}

/** 给一位人物取本人可用的材料；失败表示缺材料，不再发请求。 */
export interface ActorMaterialPort {
  load(input: { readonly scene: StageScene; readonly actor: string }): Promise<
    | {
      readonly ok: true;
      readonly knowledge: readonly ActorKnowledgeInput[];
      readonly relationships: readonly ActorRelationshipInput[];
      readonly atCut?: readonly string[];
      readonly priorHeard?: readonly ActorPriorHeard[];
      readonly priorSaid?: readonly ActorPriorSaid[];
      /** 仅绑定试读首拍：本人那一版的旧说听肯定项；普通/首章省略。 */
      readonly priorScene?: ActorPriorSceneInput;
      /** 仅绑定试读首拍：本人那一版主笔明确保留的动作与所见投影；普通/首章省略。 */
      readonly priorActions?: TrialActionsProjection;
    }
    | { readonly ok: false; readonly code: string; readonly message: string }>;
}

/** 调度依赖。 */
export interface ActorStageDeps {
  readonly runtime: ActorRuntimePort;
  readonly materials: ActorMaterialPort;
  readonly now: () => string;
  /** 同时运行的演员上限，默认 3。 */
  readonly maxConcurrent?: number;
  /** 单个演员的时限（毫秒），默认 90000。 */
  readonly timeoutMs?: number;
  /** 一场最多几拍，默认 2。 */
  readonly maxBeats?: number;
  /** 开新场景的稳定 ID；默认使用递增编号。 */
  readonly nextSceneId?: () => string;
  /**
   * 绑定首拍公开场号的生成器；默认用独立随机短号，保证跨会话/工作区/实例不碰号。
   * 普通场仍走 nextSceneId/stage-N，不受此项影响。
   */
  readonly nextTrialSceneId?: () => string;
  /** 每次操作前复核接点/前章/工作区；返回失败就整场作废。 */
  readonly verifyScene?: (scene: StageScene) => Promise<{ readonly ok: true } | { readonly ok: false; readonly code: string; readonly message: string }>;
  /** 是否允许 stage 演员在 speak 上带同刻动作 actionText；普通入口默认禁用。 */
  readonly allowActionText?: boolean;
  /** 仅 stage 试读：本场内实说/实听的临时证据；不写工作记录。 */
  readonly speechEvidence?: StageSpeechEvidence;
  /** 仅 stage 试读的内部可选开关：成功 next 且有已选动作时附动作交接回执；旧构造默认关。 */
  readonly stageActionReceipt?: boolean;
  /** 仅 stage 试读：与主笔同稿审核共用的内存动作引用登记器；旧构造默认不注入。 */
  readonly actionEvidence?: StageActionEvidence;
  /** 仅 stage 试读：按本场身份取动作作用域（含每场缓存的正规目录）；缺省不生成引用。 */
  readonly actionScopeOf?: (scene: StageScene) => StageActionScope | undefined;
}

/** 调度失败。 */
export interface ActorStageFailure {
  readonly ok: false;
  readonly code: string;
  readonly message: string;
  /** 仅绑定场 dispatch 失败：本次调用是否已把请求交给运行时（发前 false、发后/迟到 true）。 */
  readonly requestsSent?: boolean;
  readonly [key: string]: unknown;
}

/** 一条可在同稿审核中取舍的动作引用；不含动作原文或人物姓名。 */
export interface StageActionChoice {
  readonly selectedIndex: number;
  readonly actionRef: string;
  readonly saw: readonly { readonly viewIndex: number; readonly sawRef: string }[];
}

/** 一次唤起的结果。 */
export interface ActorStageDispatchResult {
  readonly ok: true;
  readonly action: 'dispatch' | 'next';
  readonly sceneId: string;
  readonly beat: number;
  readonly epoch: number;
  readonly rows: readonly ActorDispatchRow[];
  readonly inactive: readonly { readonly actor: string; readonly feedback: 'later' | 'none' }[];
  /** 普通场始终返回；绑定场不保存、也不返回完整请求证据，整字段省略。 */
  readonly evidence?: readonly ActorRuntimeEvidence[];
  /** 绑定场 dispatch 的安全摘要：本次调用是否已把请求交给运行时（全部缺料/发前拒绝为 false）。 */
  readonly requestsSent?: boolean;
  /** 主写手仍待决定的事；只给写手。 */
  readonly unresolved: readonly string[];
  readonly candidatesOnly: true;
  readonly stateWritten: false;
  /** 仅 stage next 使用了 spokenCuts 时出现：这是试演中的截断可能。 */
  readonly spokenCutsNote?: string;
  /** 仅 stage next 成功更新上一拍时出现：可在 writing_draft 的 speechRetentions 中引用。 */
  readonly speechRef?: string;
  /** 上一拍说听组内的稳定逐项引用；只给主写手选择关系，不进演员请求。 */
  readonly speechItems?: readonly StageSpeechSelectionItem[];
  /** 仅 stage 试读成功 next 且有已选动作时出现：只核对试演收件，不证明动作完成或人物感受。 */
  readonly actionReceipt?: StageActionReceipt;
  /** 仅 stage 试读成功 next 且登记器给出合格引用时出现；没有合格项省略。 */
  readonly actionChoices?: readonly StageActionChoice[];
  /** 当拍有已核的本人自收时，仅列其视图原下标；仍核实收，但不能作为旁观所见。 */
  readonly actionSelfViewIndexes?: readonly number[];
}

/** 选用结果。 */
export interface ActorStageSelectionResult {
  readonly ok: true;
  readonly action: 'select';
  readonly sceneId: string;
  readonly beat: number;
  readonly selected: readonly ActorCandidate[];
  /** 私下顾虑只给主写手；不进下一拍、不进正文。 */
  readonly privateNotes: readonly { readonly actor: string; readonly note: string }[];
  readonly unresolved: readonly string[];
  readonly candidatesOnly: true;
  readonly stateWritten: false;
  /** 仅 stage select 有已核验 speak 时出现：本拍说听短引用，供 writing_draft 选取关系。 */
  readonly speechRef?: string;
  /** 本拍说听组内的稳定逐项引用；只给主写手选择关系，不进演员请求。 */
  readonly speechItems?: readonly StageSpeechSelectionItem[];
}

/** 场景摘要（不含材料包内容）。 */
export interface ActorStageSceneView {
  /** 仅绑定试读场出现：第三种身份标记；普通/首章保持旧形状，不出现此字段。 */
  readonly kind?: StageSceneKind;
  readonly sceneId: string;
  readonly sessionId: string;
  readonly workspaceKey: string;
  readonly registered: boolean;
  readonly opening: boolean;
  readonly projectId?: string;
  readonly branchId?: string;
  readonly continuationId?: string;
  readonly predecessor?: { readonly chapterId: string; readonly revisionId: string; readonly order: number };
  /** 仅绑定试读场：绑定试读任务号；普通/首章不出现。 */
  readonly trialTaskId?: string;
  /** 仅绑定试读场：选中的绑定与版本/选卡材料（不含 projectDir）；普通/首章不出现。 */
  readonly trialBinding?: Omit<StageTrialBindingIdentity, 'projectDir'>;
  readonly location: string;
  readonly viewpoint?: string;
  readonly participants: readonly {
    readonly holder: string;
    readonly feedback: 'now' | 'later' | 'none';
    /** 规范化后的可察觉名单；省略=在场者默认可见，[]=无人可见。 */
    readonly visibleTo?: readonly string[];
  }[];
  readonly unresolved: readonly string[];
  readonly beat: number;
  readonly epoch: number;
  readonly withdrawn: boolean;
}

/** 证据结果：给开发者逐条核对实际请求，不代替正文。 */
export interface ActorStageEvidenceResult {
  readonly ok: true;
  readonly action: 'evidence';
  readonly scene: ActorStageSceneView;
  readonly beat?: {
    readonly beat: number;
    readonly epoch: number;
    readonly selected: readonly string[];
    readonly withdrawn: boolean;
    readonly rows: readonly ActorDispatchRow[];
  };
  readonly evidence: readonly (ActorRuntimeEvidence & { readonly status: ActorDispatchStatus })[];
  readonly candidatesOnly: true;
  readonly stateWritten: false;
}

interface SceneState {
  scene: StageScene;
  beat: ActorBeat | undefined;
  /** 场景/拍次状态变更序号；并发推进时防止旧失败覆盖别人的成功。 */
  transition: number;
  /** 本拍是否已占位：同一场景同一拍不能并发派发。 */
  busy: boolean;
  /** 绑定首拍是否已有实际运行端请求开始；一经进入运行端即锁定，异常/超时也不得重开。 */
  trialLaunched: boolean;
  evidence: (ActorRuntimeEvidence & { status: ActorDispatchStatus })[];
  /** 本拍成功回包中请求已核验的候选；只有这些 speak 可进入待核说听。 */
  verifiedCandidateIds: ReadonlySet<string>;
  /** 本拍实际运行端收到的请求（仅内存），供一次成功的 next 核对听者。 */
  lastRequestFacts: readonly StageSpeechRequestFact[];
  /** 本拍选用的待核引用；next 成功更新后交给写手，重选时以最终选择更新。 */
  speechRef: string | undefined;
  /** 每场景一个取消源；撤换与关场景都靠它清理在途请求。 */
  readonly abort: AbortController;
}

function failure(code: string, message: string, extra?: Record<string, unknown>): ActorStageFailure {
  return { ok: false, code, message, ...extra };
}

/**
 * 绑定场失败码的安全投影：只保留已知安全的运行/预检码与固定安全消息；
 * 未知 code（含运行时异常、子会话停止原因、路径信息）一律投影为 actor_failed。
 */
const BOUND_SAFE_FAILURES: Readonly<Record<string, string>> = {
  actor_subagents_unavailable: '当前宿主没有可用的子会话能力；未发出请求',
  actor_isolation_unavailable: '宿主的独立子会话后端不可用；未发出请求',
  actor_isolation_unverified: '无法确认子会话隔离；未发出请求',
  actor_model_unselected: '没有可用的本次模型选择；未发出请求',
  actor_llm_unavailable: '宿主没有模型服务；未发出请求',
  actor_output_missing: '人物没有交回结构化候选',
};

function boundSafeFailure(code: unknown): { readonly code: string; readonly message: string } {
  if (typeof code === 'string' && Object.hasOwn(BOUND_SAFE_FAILURES, code)) {
    const message = BOUND_SAFE_FAILURES[code];
    if (message !== undefined) return { code, message };
  }
  return { code: 'actor_failed', message: '演员请求失败；没有交回可用候选' };
}

let trialSceneFallbackCounter = 0;

/**
 * 绑定首拍公开场号的默认来源：独立随机短号，不携带路径、版本、绑定号或业务含义。
 * 不依赖 ActorStage 实例的局部队列；跨会话、跨工作区、跨 dispose/重建都不共享编号。
 */
function defaultTrialSceneId(): string {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi !== undefined && typeof cryptoApi.randomUUID === 'function') {
    const uuid = cryptoApi.randomUUID().replace(/-/gu, '');
    if (uuid.length >= 12) return `stage-trial-${uuid.slice(0, 16)}`;
  }
  trialSceneFallbackCounter += 1;
  return `stage-trial-${Date.now().toString(36)}-${trialSceneFallbackCounter.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function sceneView(scene: StageScene): ActorStageSceneView {
  const bound = isStageTrialBindScene(scene);
  const binding = bound ? scene.trialBinding : undefined;
  const trialBinding: Omit<StageTrialBindingIdentity, 'projectDir'> | undefined = binding === undefined ? undefined : {
    trialTaskId: binding.trialTaskId,
    sourceContinuationId: binding.sourceContinuationId,
    versionId: binding.versionId,
    previewId: binding.previewId,
    draftId: binding.draftId,
    reviewId: binding.reviewId,
    textSha256: binding.textSha256,
  };
  return {
    // 仅绑定试读场带 kind；普通/首章保持旧形状，不出 kind/trialTaskId/trialBinding/undefined。
    ...(bound ? { kind: 'stage-trial-bind' as const } : {}),
    sceneId: scene.sceneId,
    sessionId: scene.sessionId,
    workspaceKey: scene.workspaceKey,
    registered: scene.registered,
    opening: scene.opening,
    ...(scene.projectId === undefined ? {} : { projectId: scene.projectId }),
    ...(scene.branchId === undefined ? {} : { branchId: scene.branchId }),
    // 绑定场不得显示 continuationId（身份核验已禁止；这里再兜底不输出）。
    ...(bound || scene.continuationId === undefined ? {} : { continuationId: scene.continuationId }),
    ...(scene.predecessor === undefined ? {} : { predecessor: scene.predecessor }),
    ...(bound && binding !== undefined && trialBinding !== undefined
      ? { trialTaskId: binding.trialTaskId, trialBinding }
      : {}),
    location: scene.location,
    ...(scene.viewpoint === undefined ? {} : { viewpoint: scene.viewpoint }),
    participants: scene.participants.map(participant => ({
      holder: participant.holder,
      feedback: participant.feedback,
      ...(participant.visibleTo === undefined ? {} : { visibleTo: [...participant.visibleTo] }),
    })),
    unresolved: scene.unresolved,
    beat: scene.beat,
    epoch: scene.epoch,
    withdrawn: scene.withdrawn,
  };
}

/**
 * 演员调度器。实例状态只活在当前进程：重开会话后旧 sceneId 一律不可用。
 */
export class ActorStage {
  private readonly scenes = new Map<string, SceneState>();
  private inFlight = 0;
  private counter = 0;
  private readonly maxConcurrent: number;
  private readonly timeoutMs: number;
  private readonly maxBeats: number;

  constructor(private readonly deps: ActorStageDeps) {
    this.maxConcurrent = Math.max(1, Math.min(8, deps.maxConcurrent ?? 3));
    // 下限只防止误配置成 0；原生适配器另有自己的最短时限。
    this.timeoutMs = Math.max(50, Math.min(600_000, deps.timeoutMs ?? 90_000));
    this.maxBeats = Math.max(1, Math.min(6, deps.maxBeats ?? 2));
  }

  /** 本场实际生效的上限；给写手看，不改变配置。 */
  limits(): { readonly maxConcurrent: number; readonly maxBeats: number } {
    return { maxConcurrent: this.maxConcurrent, maxBeats: this.maxBeats };
  }

  /**
   * 绑定场发前异步边界后的活场核验：仍须是同一场状态、同拍、同代次、未撤回、未关闭且尚未启动。
   * 撤场、dispose、复核失败或别的状态推进之后，调用端不得再进入 runtime.run。
   */
  private trialBeatLive(state: SceneState, beat: number, epoch: number, transition: number): boolean {
    return this.scenes.get(state.scene.sceneId) === state
      && !state.scene.withdrawn
      && state.scene.beat === beat
      && state.scene.epoch === epoch
      && state.transition === transition
      && state.abort.signal.aborted === false
      && state.trialLaunched === false;
  }

  /**
   * 开一场戏：身份由调用方核验，这里只冻结现场。
   * @param identity 去掉 sceneId 之外由调用方提供的身份。
   * @param input 现场材料。
   */
  open(
    identity: Omit<StageSceneIdentity, 'sceneId'>,
    input: StageSceneInput,
  ): { readonly ok: true; readonly action: 'open'; readonly scene: ActorStageSceneView; readonly wake: readonly string[]; readonly limits: { readonly maxConcurrent: number; readonly maxBeats: number } } | ActorStageFailure {
    this.counter += 1;
    const trial = isStageTrialBindScene(identity);
    let sceneId: string;
    if (trial) {
      const nextTrialId = (): string => {
        const custom = this.deps.nextTrialSceneId?.();
        return typeof custom === 'string' && custom.length > 0 ? custom : defaultTrialSceneId();
      };
      sceneId = nextTrialId();
      // 随机号碰撞概率极低；测试注入若重复，换号重试，最终仍重复才明确拒绝。
      for (let attempt = 0; this.scenes.has(sceneId) && attempt < 4; attempt += 1) sceneId = nextTrialId();
    } else {
      sceneId = this.deps.nextSceneId?.() ?? `stage-${String(this.counter)}`;
    }
    const opened = openStageScene({ ...identity, sceneId }, input, this.deps.now());
    if ('code' in opened) return opened;
    if (this.scenes.has(sceneId)) return failure('stage_scene_exists', '场景 ID 重复；不要复用旧场景');
    this.scenes.set(sceneId, {
      scene: opened.scene, beat: undefined, transition: 0, busy: false, trialLaunched: false, evidence: [],
      verifiedCandidateIds: new Set(), lastRequestFacts: [], speechRef: undefined, abort: new AbortController(),
    });
    return {
      ok: true, action: 'open', scene: sceneView(opened.scene), wake: wakeList(opened.scene),
      // 绑定试读只有一拍：上限对外固定 1，不随实例配置放大。
      limits: isStageTrialBindScene(opened.scene) ? { maxConcurrent: this.maxConcurrent, maxBeats: 1 } : this.limits(),
    };
  }

  private async requireScene(sessionId: string, sceneId: string): Promise<SceneState | ActorStageFailure> {
    const state = this.scenes.get(sceneId);
    if (state === undefined) {
      return failure('stage_scene_unknown', '这一场不在当前会话的调度记录里（重开会话或换了工作区后不会自动接上）；请重新开一场');
    }
    if (state.scene.sessionId !== sessionId) {
      return failure('stage_scene_foreign', '这一场属于另一个写手会话；不能跨会话接戏');
    }
    if (state.scene.withdrawn) return failure('stage_scene_withdrawn', '这一场已经撤换；旧候选和旧后续都无效');
    if (this.deps.verifyScene !== undefined) {
      const bound = isStageTrialBindScene(state.scene);
      let verified: { readonly ok: true } | { readonly ok: false; readonly code: string; readonly message: string };
      try {
        verified = await this.deps.verifyScene(state.scene);
      } catch (error) {
        // 普通路径保持旧行为；绑定场复核异常一律安全投影，不把异常路径交给写手。
        if (!bound) throw error;
        verified = { ok: false, code: 'actor_failed', message: '绑定复核失败；没有继续发送请求' };
      }
      if (!verified.ok) {
        state.scene = { ...state.scene, withdrawn: true, epoch: state.scene.epoch + 1 };
        state.speechRef = undefined;
        this.deps.speechEvidence?.invalidateScene(state.scene);
        this.deps.actionEvidence?.invalidate(state.abort.signal);
        state.abort.abort();
        return failure(verified.code, verified.message);
      }
    }
    return state;
  }

  private async buildPacket(state: SceneState, actor: string, bound: boolean): Promise<{ readonly packet: ActorPacket; readonly sourceIds: readonly (string | undefined)[] } | ActorStageFailure> {
    const participant = state.scene.participants.find(item => item.holder === actor);
    if (participant === undefined) return failure('stage_unknown_actor', `这一场没有 ${actor}`);
    const materials = await this.deps.materials.load({ scene: state.scene, actor });
    if (!materials.ok) return failure('stage_material_missing', `缺少 ${actor} 的材料，未发请求：${materials.message}`, { materialCode: materials.code });
    const actorPerceptions = state.scene.perceptions.filter(item => item.holder === actor);
    // 仅绑定首拍能把本人已核动作/所见交给材料包；普通续写、首章和普通模式即使材料端口误带也不投。
    const priorActions = bound && materials.priorActions !== undefined
      && (materials.priorActions.did.length > 0 || materials.priorActions.saw.length > 0)
      ? {
        did: materials.priorActions.did.map(item => ({ text: item.text })),
        saw: materials.priorActions.saw.map(item => ({
          fragment: item.fragment,
          ...(item.recognizedFrom === undefined ? {} : { recognizedFrom: item.recognizedFrom }),
        })),
      }
      : undefined;
    const built = buildActorPacket({
      actor,
      location: state.scene.location,
      ...(participant.position === undefined ? {} : { doing: participant.position }),
      // 只报本人确实察觉到的在场者；没被此人看见的旁听者连姓名都不给。
      present: state.scene.participants
        .filter(item => item.holder !== actor && stageSceneSight(state.scene, item.holder, actor))
        .map(item => item.holder),
      knowledge: materials.knowledge,
      relationships: materials.relationships,
      ...(materials.atCut === undefined ? {} : { atCut: materials.atCut }),
      // 绑定场只走新路径：本人 priorScene + 当前 perceived；旧说听与 ownOutward 一律不投。
      ...(bound || materials.priorHeard === undefined || materials.priorHeard.length === 0 ? {} : { priorHeard: materials.priorHeard }),
      ...(bound || materials.priorSaid === undefined || materials.priorSaid.length === 0 ? {} : { priorSaid: materials.priorSaid }),
      ...(bound && materials.priorScene !== undefined ? { priorScene: materials.priorScene } : {}),
      ...(priorActions === undefined ? {} : { priorActions }),
      perceptions: actorPerceptions,
      ...(bound ? {} : { ownOutward: state.scene.ownOutward ?? [] }),
    });
    // 只在程序内保留来源候选；actor packet 仍只有原片段。不能按同字把多个来源混给演员。
    const normalizedRecognized = (value: string | undefined): string | undefined => {
      if (typeof value !== 'string') return undefined;
      const trimmed = value.trim();
      return trimmed.length > 0 && trimmed.length <= 80 ? trimmed : undefined;
    };
    const sourceIds = actorPerceptions.length === built.packet.perceived.length
      && actorPerceptions.every((item, index) => {
        const sent = built.packet.perceived[index];
        return sent !== undefined
          && sent.channel === item.channel
          && sent.fragment === item.fragment.trim()
          && (sent.recognizedFrom ?? undefined) === normalizedRecognized(item.recognizedFrom);
      })
      ? actorPerceptions.map(item => item.sourceId)
      : [];
    return { packet: built.packet, sourceIds };
  }

  /** 给一次演员调用加时限；超时用取消信号清理请求，不当作沉默。 */
  private async runOne(
    state: SceneState,
    actor: string,
    packet: ActorPacket,
    bound: boolean,
  ): Promise<{ readonly row: ActorDispatchRow; readonly evidence?: ActorRuntimeEvidence }> {
    const interrupted = (): ActorRuntimeOutcome => state.abort.signal.aborted
      ? { status: 'cancelled', code: 'actor_cancelled', message: '场景已撤换或关闭' }
      : { status: 'timeout', code: 'actor_timeout', message: '演员没有在时限内交回候选' };
    // 同批前一人的 run 可能同步撤场；已启动的算已发，未启动的不再进入运行端。
    if (bound && state.abort.signal.aborted) return { row: this.toBoundRow(actor, interrupted()) };
    const prompt = actorPrompt(packet);
    const controller = new AbortController();
    const onSceneAbort = (): void => { controller.abort(state.abort.signal.reason); };
    if (state.abort.signal.aborted) onSceneAbort();
    else state.abort.signal.addEventListener('abort', onSceneAbort, { once: true });
    const timer = setTimeout(() => controller.abort(new Error('actor timeout')), this.timeoutMs);
    try {
      const raced = await Promise.race([
        this.deps.runtime.run({ actor, packet, prompt, signal: controller.signal, timeoutMs: this.timeoutMs }),
        new Promise<ActorRuntimeOutcome>(resolve => {
          // run 返回 Promise 前若已同步撤场，abort 不会再触发，不能等迟到回包释放名额。
          if (bound && controller.signal.aborted) resolve(interrupted());
          else controller.signal.addEventListener('abort', () => resolve(interrupted()), { once: true });
        }),
      ]);
      // 绑定场只回安全行，不把证据对象带出本次调用（也不交给 state 保存）。
      return bound ? { row: this.toBoundRow(actor, raced) } : this.toRow(actor, raced);
    } finally {
      clearTimeout(timer);
      state.abort.signal.removeEventListener('abort', onSceneAbort);
    }
  }

  private toRow(actor: string, outcome: ActorRuntimeOutcome): { readonly row: ActorDispatchRow; readonly evidence?: ActorRuntimeEvidence } {
    if (outcome.status !== 'candidate') {
      return {
        row: { actor, status: outcome.status, code: outcome.code, message: outcome.message },
        ...(outcome.evidence === undefined ? {} : { evidence: outcome.evidence }),
      };
    }
    let input = outcome.structured;
    if (this.deps.allowActionText === true
      && typeof input === 'object' && input !== null && !Array.isArray(input)) {
      const record = input as Record<string, unknown>;
      // 显式试读兼容纯动作回包把同一动作同时填进 text/actionText：只在校验副本上清空 actionText。
      if (record.outcome === 'act'
        && typeof record.text === 'string' && record.text.length > 0
        && typeof record.actionText === 'string' && record.actionText === record.text) {
        input = { ...record, actionText: '' };
      }
    }
    const validated = validateActorOutput(input, this.deps.allowActionText !== false);
    if ('code' in validated) {
      return {
        row: { actor, status: 'failed', code: validated.code, message: validated.message },
        ...(outcome.evidence === undefined ? {} : { evidence: outcome.evidence }),
      };
    }
    if (validated.outcome === 'silent') {
      return {
        row: { actor, status: 'silent', ...(validated.privateNote === undefined ? {} : {
          candidate: {
            candidateId: 'silent', actor, outcome: 'silent', text: '',
            privateNote: validated.privateNote,
          },
        }) },
        ...(outcome.evidence === undefined ? {} : { evidence: outcome.evidence }),
      };
    }
    return {
      row: {
        actor,
        status: 'candidate',
        candidate: {
          candidateId: 'pending', actor, outcome: validated.outcome, text: validated.text,
          ...(validated.actionText === undefined ? {} : { actionText: validated.actionText }),
          ...(validated.privateNote === undefined ? {} : { privateNote: validated.privateNote }),
        },
      },
      ...(outcome.evidence === undefined ? {} : { evidence: outcome.evidence }),
    };
  }

  /**
   * 绑定场回包：先核 evidence（缺失/错人/未核都不交候选或沉默），再安全投影失败。
   * 完整 evidence（finalMessage、prompt 等）在这里丢弃，不保存、不返回；
   * 未核行不给候选、不给私下顾虑；失败/超时/取消分列，不把未核当沉默或失败。
   */
  private toBoundRow(actor: string, outcome: ActorRuntimeOutcome): ActorDispatchRow {
    if (outcome.status === 'candidate') {
      const rawEvidence = (outcome as { readonly evidence?: unknown }).evidence;
      const evidence = typeof rawEvidence === 'object' && rawEvidence !== null && !Array.isArray(rawEvidence)
        ? rawEvidence as { readonly actor?: unknown; readonly requestVerified?: unknown }
        : undefined;
      if (evidence === undefined || typeof evidence.actor !== 'string' || evidence.actor.length === 0) {
        return { actor, status: 'unverified', code: 'actor_request_unverified', message: '演员回包缺少可核对的身份证据；不交出候选或沉默' };
      }
      if (evidence.actor !== actor) {
        return { actor, status: 'unverified', code: 'actor_request_identity_mismatch', message: '演员回包身份与本次请求人物不符；不采用该回包' };
      }
      if (evidence.requestVerified !== true) {
        return { actor, status: 'unverified', code: 'actor_request_unverified', message: '演员请求未通过核对；不交出候选或沉默' };
      }
      let input = outcome.structured;
      if (this.deps.allowActionText === true
        && typeof input === 'object' && input !== null && !Array.isArray(input)) {
        const record = input as Record<string, unknown>;
        // 与普通路径相同：仅在试读兼容副本上清空重复的 actionText。
        if (record.outcome === 'act'
          && typeof record.text === 'string' && record.text.length > 0
          && typeof record.actionText === 'string' && record.actionText === record.text) {
          input = { ...record, actionText: '' };
        }
      }
      const validated = validateActorOutput(input, this.deps.allowActionText !== false);
      if ('code' in validated) {
        // 结构化输出校验失败是我们自己的安全码与固定短句，不是运行时原始异常。
        return { actor, status: 'failed', code: validated.code, message: validated.message };
      }
      if (validated.outcome === 'silent') {
        return {
          actor, status: 'silent', ...(validated.privateNote === undefined ? {} : {
            candidate: { candidateId: 'silent', actor, outcome: 'silent', text: '', privateNote: validated.privateNote },
          }),
        };
      }
      return {
        actor,
        status: 'candidate',
        candidate: {
          candidateId: 'pending', actor, outcome: validated.outcome, text: validated.text,
          ...(validated.actionText === undefined ? {} : { actionText: validated.actionText }),
          ...(validated.privateNote === undefined ? {} : { privateNote: validated.privateNote }),
        },
      };
    }
    if (outcome.status === 'timeout') {
      return { actor, status: 'timeout', code: 'actor_timeout', message: '演员没有在时限内交回候选' };
    }
    if (outcome.status === 'cancelled') {
      return { actor, status: 'cancelled', code: 'actor_cancelled', message: '场景已撤换或关闭' };
    }
    const safe = boundSafeFailure(outcome.code);
    return { actor, status: 'failed', code: safe.code, message: safe.message };
  }

  private async runBeat(
    state: SceneState,
    action: 'dispatch' | 'next',
    wake: readonly string[] | undefined,
    progress?: { sent?: boolean },
  ): Promise<ActorStageDispatchResult | ActorStageFailure> {
    const bound = isStageTrialBindScene(state.scene);
    if (state.busy) {
      return failure('stage_dispatch_busy', '这一拍已经在派发或等待回包；等它收尾再试，不能并发唤醒同一拍');
    }
    if (state.beat !== undefined && !state.beat.withdrawn) {
      return failure('stage_beat_open', bound
        ? '绑定试读只有一拍；本拍已经派发过，不能再次派发'
        : '当前拍还没选用或撤换；先把这一拍处理完');
    }
    if (bound && state.trialLaunched) {
      // 首个实际运行请求一旦开始就锁定本拍；运行端异常/超时/回包作废都不重开。
      return failure('stage_beat_open', '绑定试读只有一拍；本场已经进入过演员运行，不能再次派发');
    }
    // 绑定试读只有一拍：即使实例配置了更多拍，也不放行第二拍。
    const beatLimit = bound ? 1 : this.maxBeats;
    if (state.scene.beat > beatLimit) {
      return failure('stage_beat_limit', `这一场已经到第 ${String(state.scene.beat)} 拍，超过上限 ${String(beatLimit)}；需要就另开一场`);
    }
    // 同一拍里同一个人只唤醒一次；两段内容按场景感知顺序进同一份材料。
    const targets = [...new Set(wake ?? wakeList(state.scene))];
    if (targets.length === 0) return failure('stage_no_wake', '这一拍没有要唤醒的人；可以先让写手自己写，或把某人的 feedback 设为 now');
    if (bound) {
      // 绑定首拍默认只唤醒 now；显式名单也只能取本场 now 的人，非 now 或场外者零请求拒绝。
      const known = new Map(state.scene.participants.map(participant => [participant.holder, participant] as const));
      for (const holder of targets) {
        const participant = known.get(holder);
        if (participant === undefined) return failure('stage_unknown_actor', `被唤醒的人不在本场：${holder}`);
        if (participant.feedback !== 'now') {
          return failure('stage_wake_not_now', `绑定试读首拍只唤醒本场 feedback=now 的人：${holder} 不是 now，未发出任何请求`);
        }
      }
    }
    if (targets.length > this.maxConcurrent) {
      return failure('stage_concurrency_limit', `同一拍要唤醒 ${String(targets.length)} 人，超过并发上限 ${String(this.maxConcurrent)}；请分组按序进行`);
    }
    if (this.inFlight + targets.length > this.maxConcurrent) {
      return failure('stage_concurrency_limit', '已有演员在运行；不要同时超过并发上限');
    }
    // 派发前先占位：并发调用在第一个 await 之前就能看到 busy 和 inFlight。
    state.busy = true;
    this.inFlight += targets.length;
    const beatNo = state.scene.beat;
    const epoch = state.scene.epoch;
    const transitionSeq = state.transition;
    const lostBeforeRun = (): ActorStageFailure => failure(
      'stage_scene_withdrawn',
      '场景在发前复核或准备期间已撤换或关闭；未发出演员请求',
    );
    try {
      if (bound && !this.trialBeatLive(state, beatNo, epoch, transitionSeq)) return lostBeforeRun();
      const preflight = await this.deps.runtime.preflight({ actor: targets[0] as string });
      // 预检是异步边界：撤场/dispose 后即使预检成功，也不得继续备料或进入运行端。
      if (bound && !this.trialBeatLive(state, beatNo, epoch, transitionSeq)) return lostBeforeRun();
      if (!preflight.ok) {
        if (bound) {
          // 预检失败在发出前：零请求，码与消息只留安全投影。
          const safe = boundSafeFailure(preflight.code);
          return failure(safe.code, safe.message);
        }
        return failure(preflight.code, preflight.message);
      }

      const rows: ActorDispatchRow[] = [];
      const evidence: ActorRuntimeEvidence[] = [];
      const runnable: { readonly actor: string; readonly packet: ActorPacket; readonly sourceIds: readonly (string | undefined)[] }[] = [];
      for (const actor of targets) {
        const packet = await this.buildPacket(state, actor, bound);
        // 备料也是异步边界：此间撤场/dispose 时不得继续备料或进入运行端。
        if (bound && !this.trialBeatLive(state, beatNo, epoch, transitionSeq)) return lostBeforeRun();
        if ('code' in packet) {
          const materialCode = typeof packet.materialCode === 'string' && packet.materialCode.length > 0 && packet.materialCode.length <= 120
            ? packet.materialCode
            : undefined;
          if (bound) {
            // 绑定场缺料行只留安全摘要：缺料原因码原样保留，不透传材料端口原始消息。
            rows.push({
              actor, status: 'missing_material', code: packet.code,
              message: `缺少 ${actor} 的材料，未发请求${materialCode === undefined ? '' : `（${materialCode}）`}`,
              ...(materialCode === undefined ? {} : { materialCode }),
            });
          } else {
            rows.push({ actor, status: 'missing_material', code: packet.code, message: packet.message });
          }
          continue;
        }
        runnable.push({ actor, packet: packet.packet, sourceIds: packet.sourceIds });
      }
      if (bound && !this.trialBeatLive(state, beatNo, epoch, transitionSeq)) return lostBeforeRun();
      // 备料期间也可能变接点；发出前再核一次，避免白派子会话。
      const beforeSpawn = await this.revalidate(state);
      if (beforeSpawn !== undefined) return beforeSpawn;
      // 最后复核是异步边界：读取源期间撤场/dispose/换拍/换代后，不得再进入 runtime.run。
      if (bound && !this.trialBeatLive(state, beatNo, epoch, transitionSeq)) return lostBeforeRun();
      if (runnable.length > 0) {
        if (bound) state.trialLaunched = true;
        if (progress !== undefined) progress.sent = true;
      }
      const results: { readonly row: ActorDispatchRow; readonly evidence?: ActorRuntimeEvidence }[] = await Promise.all(runnable.map(async item => {
        try {
          return await this.runOne(state, item.actor, item.packet, bound);
        } catch (error) {
          // 普通场保持旧语义；绑定场运行端同步抛出/异步拒绝按人安全失败，等待同伴在途项收尾。
          if (!bound) throw error;
          return {
            row: {
              actor: item.actor,
              status: 'failed',
              code: 'actor_failed',
              message: '演员请求失败；没有交回可用候选',
            },
          };
        }
      }));
      for (const result of results) {
        rows.push(result.row);
        // 绑定场不保存完整 evidence（也不进入返回值）；只在本次调用内核对。
        if (!bound && result.evidence !== undefined) evidence.push(result.evidence);
      }
      // 绑定场没有 select/next，不需要为待核说听保留逐人请求事实。
      const requestFacts: StageSpeechRequestFact[] = bound ? [] : runnable.map((item, index) => {
        const result = results[index];
        const evidence = result?.evidence;
        return {
          actor: item.actor,
          status: result?.row.status ?? 'failed',
          requestVerified: evidence !== undefined && evidence.actor === item.actor && evidence.requestVerified === true,
          perceived: item.packet.perceived.map((perceived, index) => {
            const sourceId = item.sourceIds[index];
            return {
              channel: perceived.channel,
              fragment: perceived.fragment,
              ...(perceived.recognizedFrom === undefined ? {} : { recognizedFrom: perceived.recognizedFrom }),
              ...(sourceId === undefined ? {} : { sourceId }),
            };
          }),
        };
      });
      if (!acceptsStageReceipt(state.scene, beatNo, epoch)) {
        return failure('stage_late_receipt', '这一拍在回调前已被撤换或前进；迟到回执不采用，也不当作沉默');
      }
      // 等待期间接点可能变化：落回包前重新核一遍，失效/撤销就不把旧候选交给写手。
      const revalidated = await this.revalidate(state);
      if (revalidated !== undefined) return revalidated;
      if (!acceptsStageReceipt(state.scene, beatNo, epoch)) {
        return failure('stage_late_receipt', '这一拍在复核期间已被撤换或前进；旧候选不采用');
      }
      const recorded = recordStageBeat(state.scene, rows, this.deps.now());
      if ('code' in recorded) return recorded;
      // recordStageBeat 会把候选 ID 定成 场景:拍次:人物；把每个候选的 ID 同步进行。
      state.beat = recorded.beat;
      if (bound) {
        // 绑定场不选用、不续场：不保存完整证据，也不留待核说听所需的逐人请求事实。
        state.verifiedCandidateIds = new Set();
        state.lastRequestFacts = [];
      } else {
        const verifiedActors = new Set(evidence
          .filter(item => item.requestVerified === true)
          .map(item => item.actor));
        state.verifiedCandidateIds = new Set(recorded.beat.rows.flatMap(row =>
          row.status === 'candidate' && row.candidate !== undefined && verifiedActors.has(row.actor) ? [row.candidate.candidateId] : []));
        const candidateIdsByActor = new Map(recorded.beat.rows.flatMap(row =>
          row.status === 'candidate' && row.candidate !== undefined ? [[row.actor, row.candidate.candidateId] as const] : []));
        state.lastRequestFacts = requestFacts.map(fact => {
          const candidateId = candidateIdsByActor.get(fact.actor);
          return candidateId === undefined ? fact : { ...fact, candidateId };
        });
        state.evidence.push(...evidence.map(item => ({
          ...item,
          status: (rows.find(row => row.actor === item.actor)?.status ?? 'failed') as ActorDispatchStatus,
        })));
      }
      const used = new Set(targets);
      return {
        ok: true, action, sceneId: state.scene.sceneId, beat: state.scene.beat, epoch: state.scene.epoch,
        rows: recorded.beat.rows,
        inactive: state.scene.participants
          .filter(participant => !used.has(participant.holder) && participant.feedback !== 'now')
          .map(participant => ({ actor: participant.holder, feedback: participant.feedback as 'later' | 'none' })),
        // 绑定场省略 evidence 整字段，只回候选/安全状态/摘要；普通场保持原样。
        ...(bound ? { requestsSent: progress?.sent === true } : { evidence }),
        unresolved: state.scene.unresolved,
        candidatesOnly: true,
        stateWritten: false,
      };
    } catch (error) {
      if (bound) {
        // 尚未真正进入运行端且场景已被撤场/关闭：按发前失效拒绝；已进入运行端后仍由 requestsSent 标明已发。
        if (!state.trialLaunched && !this.trialBeatLive(state, beatNo, epoch, transitionSeq)) return lostBeforeRun();
        // 绑定场不把底层异常/路径交给写手；发前/发后由 dispatch 的 requestsSent 区分。
        return failure('actor_failed', '演员调度失败；没有交回可用候选');
      }
      return failure('stage_dispatch_failed', error instanceof Error ? error.message : String(error));
    } finally {
      this.inFlight -= targets.length;
      state.busy = false;
    }
  }

  /**
   * 落回包前重新核对接点/工作区；失效就整场作废，不返回任何旧候选。
   * @param state 当前场景。
   */
  private async revalidate(state: SceneState): Promise<ActorStageFailure | undefined> {
    if (this.deps.verifyScene === undefined) return undefined;
    const bound = isStageTrialBindScene(state.scene);
    let verified: { readonly ok: true } | { readonly ok: false; readonly code: string; readonly message: string };
    try {
      verified = await this.deps.verifyScene(state.scene);
    } catch (error) {
      // 绑定场复核异常一律安全投影；普通路径保持旧行为交给上层处理。
      if (!bound) throw error;
      verified = { ok: false, code: 'actor_failed', message: '绑定复核失败；旧候选不采用' };
    }
    if (verified.ok) return undefined;
    state.scene = { ...state.scene, withdrawn: true, epoch: state.scene.epoch + 1 };
    state.speechRef = undefined;
    this.deps.speechEvidence?.invalidateScene(state.scene);
    this.deps.actionEvidence?.invalidate(state.abort.signal);
    state.abort.abort(new Error(verified.message));
    return failure(verified.code, verified.message);
  }

  /**
   * 唤醒本拍人物并收集候选。
   * @param sessionId 主写手会话。
   * @param sceneId 场景。
   * @param wake 可选：只唤醒这些人。
   */
  async dispatch(sessionId: string, sceneId: string, wake?: readonly string[]): Promise<ActorStageDispatchResult | ActorStageFailure> {
    const state = await this.requireScene(sessionId, sceneId);
    if ('code' in state) {
      // 绑定场（含撤场后/跨会话/复核失败）的失败结果也带 requestsSent；本次未发出任何请求。
      const raw = this.scenes.get(sceneId);
      return raw !== undefined && isStageTrialBindScene(raw.scene) ? { ...state, requestsSent: false } : state;
    }
    const bound = isStageTrialBindScene(state.scene);
    const progress: { sent?: boolean } = {};
    const result = await this.runBeat(state, 'dispatch', wake, progress);
    if (!bound) {
      if (!('code' in result)) state.transition += 1;
      return result;
    }
    // 绑定场失败必须区分发前零请求（false）与已发后丢回包/迟到（true）；成功也保留同一安全摘要。
    if ('code' in result) return { ...result, requestsSent: progress.sent === true };
    state.transition += 1;
    return result;
  }

  /**
   * 选用候选；此后才允许开下一拍。
   * @param sessionId 主写手会话。
   * @param sceneId 场景。
   * @param candidateIds 本拍候选 ID。
   */
  async select(sessionId: string, sceneId: string, candidateIds: readonly string[]): Promise<ActorStageSelectionResult | ActorStageFailure> {
    const state = await this.requireScene(sessionId, sceneId);
    if ('code' in state) return state;
    if (isStageTrialBindScene(state.scene)) {
      // 绑定试读首拍只出候选：不选用、不登记待核说听、不产生 speechRef，也不改拍。
      return failure('stage_trial_selection_unavailable', '绑定试读首拍只出候选，不选用，也不产生可说听引用；本场只有候选');
    }
    if (state.beat === undefined) return failure('stage_no_beat', '这一拍还没有人物候选；先 dispatch');
    const selected = selectStageCandidates(state.beat, candidateIds);
    if ('code' in selected) return selected;
    state.beat = selected.beat;
    state.transition += 1;
    const privateNotes = selected.selected.flatMap(candidate => candidate.privateNote === undefined
      ? []
      : [{ actor: candidate.actor, note: candidate.privateNote }]);
    const speech = this.deps.speechEvidence?.select({
      ...(state.speechRef === undefined ? {} : { ref: state.speechRef }),
      scene: state.scene,
      beat: state.beat.beat,
      epoch: state.beat.epoch,
      selected: selected.selected,
      verifiedCandidateIds: state.verifiedCandidateIds,
    });
    state.speechRef = speech?.ref;
    return {
      ok: true, action: 'select', sceneId, beat: state.scene.beat,
      selected: selected.selected.map(candidate => ({ ...candidate })),
      privateNotes, unresolved: state.scene.unresolved, candidatesOnly: true, stateWritten: false,
      ...(speech === undefined ? {} : { speechRef: speech.ref, speechItems: speech.items }),
    };
  }

  /**
   * 开下一拍：只投递已选用、确实可感知的片段，然后按需唤醒。
   * @param sessionId 主写手会话。
   * @param sceneId 场景。
   * @param deliveries 主写手给出的转送。
   * @param wake 可选：下一拍唤醒谁；省略时只唤醒收到转送的人。
   */
  async next(
    sessionId: string,
    sceneId: string,
    deliveries: readonly StageDelivery[],
    wake?: readonly string[],
    spokenCuts?: readonly StageSpokenCutInput[],
  ): Promise<ActorStageDispatchResult | ActorStageFailure> {
    const state = await this.requireScene(sessionId, sceneId);
    if ('code' in state) return state;
    if (isStageTrialBindScene(state.scene)) {
      // 绑定试读只有一拍：不投递、不续场、不改拍，也不产生说听引用。
      return failure('stage_trial_next_unavailable', '绑定试读只有一拍，不续场；不会继续投递，也不会产生说听引用');
    }
    if (state.busy) return failure('stage_dispatch_busy', '这一拍已经在派发或等待回包；等它收尾再试，不能并发开下一拍');
    if (state.beat === undefined) return failure('stage_no_beat', '还没有本拍候选；不能直接开下一拍');
    if (state.scene.beat + 1 > this.maxBeats) {
      return failure('stage_beat_limit', `再开一拍会超过本场上限 ${String(this.maxBeats)}`);
    }
    const beat = state.beat;
    const previousSpeechRef = state.speechRef;
    const originalScene = state.scene;
    const originalBeat = state.beat;
    // 在 runBeat 覆盖 state.lastRequestFacts 前保留上一拍实际请求事实；来源取证只用这份本次作用域快照。
    const priorRequestFacts = state.lastRequestFacts;
    const validated = validateDeliveries(state.scene, beat, deliveries, spokenCuts);
    if ('code' in validated) return validated;
    const validatedCuts = validated.spokenCuts ?? [];
    const ownOutward = outwardForDeliveries(beat, deliveries, validatedCuts);
    const transition = ++state.transition;
    const advanced = advanceStageScene(state.scene, validated.perceptions, wake, this.deps.now(), this.maxConcurrent, ownOutward);
    if ('code' in advanced) return advanced;
    const advancedScene = advanced.scene;
    state.scene = advancedScene;
    state.beat = undefined;
    // 有效转送一开始就封住上一拍旧快照，防止并发 freeze 抓到裁切前全句。
    const speechNextMarked = previousSpeechRef !== undefined
      && this.deps.speechEvidence?.beginNext(previousSpeechRef) === true;
    const progress: { sent?: boolean } = {};
    const stillOurs = (): boolean => state.transition === transition
      && state.scene === advancedScene && state.beat === undefined;
    const restoreOriginal = (): boolean => {
      if (!stillOurs()) return false;
      state.scene = originalScene;
      state.beat = originalBeat;
      return true;
    };
    const invalidateAdvanced = (): boolean => {
      if (!stillOurs()) return false;
      state.abort.abort(new Error('next failed after dispatch'));
      state.scene = withdrawStageScene(advancedScene);
      state.beat = undefined;
      state.speechRef = undefined;
      this.deps.speechEvidence?.invalidateScene(state.scene);
      this.deps.actionEvidence?.invalidate(state.abort.signal);
      return true;
    };
    // 同一旁听者收到两段也只唤醒一次；两段按投递顺序进同一份材料。
    const recipients = [...new Set(validated.perceptions.map(item => item.holder))];
    try {
      const result = await this.runBeat(state, 'next', wake === undefined ? recipients : wake, progress);
      if ('code' in result) {
        if (progress.sent === true) {
          // 失败转送只留在内存，不能连同上一拍选用被冻结进新稿。
          this.deps.speechEvidence?.invalidateScene(state.scene);
          this.deps.actionEvidence?.invalidate(state.abort.signal);
          state.speechRef = undefined;
          const invalidated = invalidateAdvanced();
          if (invalidated || (state.transition === transition && state.scene.withdrawn)) {
            return { ...result, message: `${result.message}；失败拍已作废，旧感知不采用` };
          }
        } else {
          restoreOriginal();
          if (speechNextMarked) this.deps.speechEvidence?.abortNext(previousSpeechRef as string);
        }
      }
      if ('code' in result) return result;
      // 新一拍已成功落拍：组合动作交接回执。先确认仍是这次 transition 的结果、场景未换/未撤换/未关闭，
      // 再用上一拍事实快照、本次已核 views 原序与本次请求事实快照；组合异常只省略新增字段。
      let actionReceipt: StageActionReceipt | undefined;
      let actionChoices: readonly StageActionChoice[] | undefined;
      let actionSelfViewIndexes: number[] | undefined;
      if (this.deps.stageActionReceipt === true) {
        try {
          const currentRequestFacts = state.lastRequestFacts;
          // runBeat 成功后才写回 state.beat；此处显式取联合类型，避免被前面的占位赋值收窄成 never。
          const recordedBeat = state.beat as ActorBeat | undefined;
          const stillThisBeat = this.scenes.get(sceneId) === state
            && state.transition === transition
            && state.scene === advancedScene
            && !state.scene.withdrawn
            && recordedBeat !== undefined
            && !recordedBeat.withdrawn
            && recordedBeat.beat === advancedScene.beat
            && recordedBeat.epoch === advancedScene.epoch;
          if (stillThisBeat) {
            const actionInput = {
              before: originalScene,
              beat: originalBeat,
              after: advancedScene,
              prior: priorRequestFacts,
              views: validated.perceptions,
              current: currentRequestFacts,
            };
            actionReceipt = buildStageActionReceipt(actionInput);
            // 同一批原始材料先出 045 回执，再由 B 建候选、D 登记引用；任何异常只省略新增字段。
            if (actionReceipt !== undefined && this.deps.actionEvidence !== undefined && this.deps.actionScopeOf !== undefined) {
              try {
                const scope = this.deps.actionScopeOf(originalScene);
                if (scope !== undefined) {
                  const offers = collectActionOffers(actionInput, actionReceipt);
                  if (offers.length > 0) {
                    const choices = this.deps.actionEvidence.offer(scope, state.abort.signal, offers);
                    if (choices.length > 0) {
                      // 045 的回执只记是否收到。本人收到自己的动作也可已核，但 B 不会给它旁观引用。
                      // 只从本次已核场景识别这一个例外，不以 choices 缺项反推“自收”。
                      const self = actionReceipt.items.flatMap(item => {
                        const offer = offers.find(row => row.selectedIndex === item.selectedIndex);
                        if (offer === undefined) return [];
                        return item.saw.filter(view => view.receipt === 'verified'
                          && validated.perceptions[view.viewIndex]?.holder === offer.actor)
                          .map(view => view.viewIndex);
                      });
                      if (self.length > 0) actionSelfViewIndexes = self.sort((a, b) => a - b);
                      actionChoices = choices;
                    }
                  }
                }
              } catch {
                actionChoices = undefined;
              }
            }
          }
        } catch {
          actionReceipt = undefined;
          actionChoices = undefined;
        }
      }
      const receipted = {
        ...result,
        ...(actionReceipt === undefined ? {} : { actionReceipt }),
        ...(actionChoices === undefined ? {} : {
          actionChoices,
          ...(actionSelfViewIndexes === undefined ? {} : { actionSelfViewIndexes }),
        }),
      };
      let updatedSpeech: ReturnType<StageSpeechEvidence['next']> | undefined;
      if (previousSpeechRef !== undefined && this.deps.speechEvidence !== undefined) {
        updatedSpeech = this.deps.speechEvidence.next({
          ref: previousSpeechRef,
          spokenCuts: validatedCuts,
          perceptions: validated.perceptions,
          requests: state.lastRequestFacts,
          next: { sceneId: state.scene.sceneId, beat: state.scene.beat, epoch: state.scene.epoch },
        });
      }
      state.speechRef = undefined;
      const retained = updatedSpeech === undefined
        ? receipted
        : { ...receipted, speechRef: updatedSpeech.ref, speechItems: updatedSpeech.items };
      if (validatedCuts.length === 0) return retained;
      return {
        ...retained,
        spokenCutsNote: 'spokenCuts 只是试演中当前选取的发言截断可能；实际是否真的停在这里，由主写手最终所取版本决定。不能把完整候选当成已经说完。',
      };
    } catch (error) {
      if (progress.sent === true) {
        this.deps.speechEvidence?.invalidateScene(state.scene);
        this.deps.actionEvidence?.invalidate(state.abort.signal);
        state.speechRef = undefined;
        invalidateAdvanced();
      } else {
        restoreOriginal();
        if (speechNextMarked) this.deps.speechEvidence?.abortNext(previousSpeechRef as string);
      }
      throw error;
    }
  }

  /**
   * 撤换当前整场：候选、选用与在途请求全部作废。
   * @param sessionId 主写手会话。
   * @param sceneId 场景。
   */
  async withdraw(sessionId: string, sceneId: string): Promise<{
    readonly ok: true;
    readonly action: 'withdraw';
    readonly scene: ActorStageSceneView;
    readonly stateWritten: false;
  } | ActorStageFailure> {
    const state = this.scenes.get(sceneId);
    if (state === undefined) return failure('stage_scene_unknown', '这一场不在当前会话的调度记录里；没有可撤换的内容');
    if (state.scene.sessionId !== sessionId) return failure('stage_scene_foreign', '这一场属于另一个写手会话');
    state.transition += 1;
    state.abort.abort(new Error('scene withdrawn'));
    state.scene = withdrawStageScene({ ...state.scene, participants: state.scene.participants });
    state.beat = undefined;
    state.speechRef = undefined;
    this.deps.speechEvidence?.invalidateScene(state.scene);
    this.deps.actionEvidence?.invalidate(state.abort.signal);
    return { ok: true, action: 'withdraw', scene: sceneView(state.scene), stateWritten: false };
  }

  /**
   * 读取本场证据：实际发给每位演员的最终消息、工具面、模型与状态。
   * 只读；撤换后仍可复查，便于开发者看当时究竟发了什么。
   * @param sessionId 主写手会话。
   * @param sceneId 场景。
   */
  async evidence(sessionId: string, sceneId: string): Promise<ActorStageEvidenceResult | ActorStageFailure> {
    const state = this.scenes.get(sceneId);
    if (state === undefined) return failure('stage_scene_unknown', '这一场不在当前会话的调度记录里；没有可复查的证据');
    if (state.scene.sessionId !== sessionId) return failure('stage_scene_foreign', '这一场属于另一个写手会话');
    if (isStageTrialBindScene(state.scene)) {
      // 绑定场不保存、不返回完整证据（含撤场后）；只保留候选与安全状态摘要，固定拒绝。
      return failure('stage_trial_evidence_unavailable', '绑定试读场不保存、也不返回完整请求证据；只保留候选与安全状态摘要');
    }
    return {
      ok: true, action: 'evidence', scene: sceneView(state.scene),
      ...(state.beat === undefined ? {} : {
        beat: {
          beat: state.beat.beat, epoch: state.beat.epoch, selected: state.beat.selected, withdrawn: state.beat.withdrawn,
          rows: state.beat.rows.map(row => ({ ...row })),
        },
      }),
      evidence: state.evidence.map(item => ({ ...item })),
      candidatesOnly: true, stateWritten: false,
    };
  }

  /** 撤掉全部在途请求；插件卸载或测试收尾时调用。旧场景与回执随之作废。 */
  dispose(): void {
    for (const state of this.scenes.values()) {
      if (!state.scene.withdrawn) state.scene = withdrawStageScene(state.scene);
      state.speechRef = undefined;
      this.deps.speechEvidence?.invalidateScene(state.scene);
      this.deps.actionEvidence?.invalidate(state.abort.signal);
      state.abort.abort(new Error('stage disposed'));
    }
    this.scenes.clear();
  }
}
