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
import type { ActorKnowledgeInput, ActorPacket, ActorPerception, ActorPriorHeard, ActorPriorSaid, ActorRelationshipInput } from '../domain/actor-context.js';
import {
  acceptsStageReceipt,
  advanceStageScene,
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
} from '../domain/actor-stage.js';
import type { ActorRuntimeEvidence, ActorRuntimeOutcome, ActorRuntimePort } from './actor-runtime.js';
import type { StageSpeechEvidence, StageSpeechRequestFact, StageSpeechSelectionItem } from './stage-speech.js';

/** 给一位人物取本人可用的材料；失败表示缺材料，不再发请求。 */
export interface ActorMaterialPort {
  load(input: { readonly scene: StageScene; readonly actor: string }): Promise<
    | { readonly ok: true; readonly knowledge: readonly ActorKnowledgeInput[]; readonly relationships: readonly ActorRelationshipInput[]; readonly atCut?: readonly string[]; readonly priorHeard?: readonly ActorPriorHeard[]; readonly priorSaid?: readonly ActorPriorSaid[] }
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
  /** 每次操作前复核接点/前章/工作区；返回失败就整场作废。 */
  readonly verifyScene?: (scene: StageScene) => Promise<{ readonly ok: true } | { readonly ok: false; readonly code: string; readonly message: string }>;
  /** 是否允许 stage 演员在 speak 上带同刻动作 actionText；普通入口默认禁用。 */
  readonly allowActionText?: boolean;
  /** 仅 stage 试读：本场内实说/实听的临时证据；不写工作记录。 */
  readonly speechEvidence?: StageSpeechEvidence;
}

/** 调度失败。 */
export interface ActorStageFailure {
  readonly ok: false;
  readonly code: string;
  readonly message: string;
  readonly [key: string]: unknown;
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
  readonly evidence: readonly ActorRuntimeEvidence[];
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
  readonly sceneId: string;
  readonly sessionId: string;
  readonly workspaceKey: string;
  readonly registered: boolean;
  readonly opening: boolean;
  readonly projectId?: string;
  readonly branchId?: string;
  readonly continuationId?: string;
  readonly predecessor?: { readonly chapterId: string; readonly revisionId: string; readonly order: number };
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

function sceneView(scene: StageScene): ActorStageSceneView {
  return {
    sceneId: scene.sceneId,
    sessionId: scene.sessionId,
    workspaceKey: scene.workspaceKey,
    registered: scene.registered,
    opening: scene.opening,
    ...(scene.projectId === undefined ? {} : { projectId: scene.projectId }),
    ...(scene.branchId === undefined ? {} : { branchId: scene.branchId }),
    ...(scene.continuationId === undefined ? {} : { continuationId: scene.continuationId }),
    ...(scene.predecessor === undefined ? {} : { predecessor: scene.predecessor }),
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
   * 开一场戏：身份由调用方核验，这里只冻结现场。
   * @param identity 去掉 sceneId 之外由调用方提供的身份。
   * @param input 现场材料。
   */
  open(
    identity: Omit<StageSceneIdentity, 'sceneId'>,
    input: StageSceneInput,
  ): { readonly ok: true; readonly action: 'open'; readonly scene: ActorStageSceneView; readonly wake: readonly string[]; readonly limits: { readonly maxConcurrent: number; readonly maxBeats: number } } | ActorStageFailure {
    this.counter += 1;
    const sceneId = this.deps.nextSceneId?.() ?? `stage-${String(this.counter)}`;
    const opened = openStageScene({ ...identity, sceneId }, input, this.deps.now());
    if ('code' in opened) return opened;
    if (this.scenes.has(sceneId)) return failure('stage_scene_exists', '场景 ID 重复；不要复用旧场景');
    this.scenes.set(sceneId, {
      scene: opened.scene, beat: undefined, transition: 0, busy: false, evidence: [],
      verifiedCandidateIds: new Set(), lastRequestFacts: [], speechRef: undefined, abort: new AbortController(),
    });
    return { ok: true, action: 'open', scene: sceneView(opened.scene), wake: wakeList(opened.scene), limits: this.limits() };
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
      const verified = await this.deps.verifyScene(state.scene);
      if (!verified.ok) {
        state.scene = { ...state.scene, withdrawn: true, epoch: state.scene.epoch + 1 };
        state.speechRef = undefined;
        this.deps.speechEvidence?.invalidateScene(state.scene);
        state.abort.abort();
        return failure(verified.code, verified.message);
      }
    }
    return state;
  }

  private async buildPacket(state: SceneState, actor: string): Promise<{ readonly packet: ActorPacket; readonly sourceIds: readonly (string | undefined)[] } | ActorStageFailure> {
    const participant = state.scene.participants.find(item => item.holder === actor);
    if (participant === undefined) return failure('stage_unknown_actor', `这一场没有 ${actor}`);
    const materials = await this.deps.materials.load({ scene: state.scene, actor });
    if (!materials.ok) return failure('stage_material_missing', `缺少 ${actor} 的材料，未发请求：${materials.message}`, { materialCode: materials.code });
    const actorPerceptions = state.scene.perceptions.filter(item => item.holder === actor);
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
      ...(materials.priorHeard === undefined || materials.priorHeard.length === 0 ? {} : { priorHeard: materials.priorHeard }),
      ...(materials.priorSaid === undefined || materials.priorSaid.length === 0 ? {} : { priorSaid: materials.priorSaid }),
      perceptions: actorPerceptions,
      ownOutward: state.scene.ownOutward ?? [],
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
  ): Promise<{ readonly row: ActorDispatchRow; readonly evidence?: ActorRuntimeEvidence }> {
    const prompt = actorPrompt(packet);
    const controller = new AbortController();
    const onSceneAbort = (): void => { controller.abort(state.abort.signal.reason); };
    if (state.abort.signal.aborted) onSceneAbort();
    else state.abort.signal.addEventListener('abort', onSceneAbort, { once: true });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(new Error('actor timeout')); }, this.timeoutMs);
    try {
      const raced = await Promise.race([
        this.deps.runtime.run({ actor, packet, prompt, signal: controller.signal, timeoutMs: this.timeoutMs }),
        new Promise<ActorRuntimeOutcome>(resolve => {
          controller.signal.addEventListener('abort', () => resolve({
            status: state.abort.signal.aborted ? 'cancelled' : 'timeout',
            code: state.abort.signal.aborted ? 'actor_cancelled' : 'actor_timeout',
            message: state.abort.signal.aborted ? '场景已撤换或关闭' : '演员没有在时限内交回候选',
          }), { once: true });
        }),
      ]);
      return this.toRow(actor, raced);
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

  private async runBeat(
    state: SceneState,
    action: 'dispatch' | 'next',
    wake: readonly string[] | undefined,
    progress?: { sent?: boolean },
  ): Promise<ActorStageDispatchResult | ActorStageFailure> {
    if (state.busy) {
      return failure('stage_dispatch_busy', '这一拍已经在派发或等待回包；等它收尾再试，不能并发唤醒同一拍');
    }
    if (state.beat !== undefined && !state.beat.withdrawn) {
      return failure('stage_beat_open', '当前拍还没选用或撤换；先把这一拍处理完');
    }
    if (state.scene.beat > this.maxBeats) {
      return failure('stage_beat_limit', `这一场已经到第 ${String(state.scene.beat)} 拍，超过上限 ${String(this.maxBeats)}；需要就另开一场`);
    }
    // 同一拍里同一个人只唤醒一次；两段内容按场景感知顺序进同一份材料。
    const targets = [...new Set(wake ?? wakeList(state.scene))];
    if (targets.length === 0) return failure('stage_no_wake', '这一拍没有要唤醒的人；可以先让写手自己写，或把某人的 feedback 设为 now');
    if (targets.length > this.maxConcurrent) {
      return failure('stage_concurrency_limit', `同一拍要唤醒 ${String(targets.length)} 人，超过并发上限 ${String(this.maxConcurrent)}；请分组按序进行`);
    }
    if (this.inFlight + targets.length > this.maxConcurrent) {
      return failure('stage_concurrency_limit', '已有演员在运行；不要同时超过并发上限');
    }
    // 派发前先占位：并发调用在第一个 await 之前就能看到 busy 和 inFlight。
    state.busy = true;
    this.inFlight += targets.length;
    try {
      const preflight = await this.deps.runtime.preflight({ actor: targets[0] as string });
      if (!preflight.ok) return failure(preflight.code, preflight.message);

      const beatNo = state.scene.beat;
      const epoch = state.scene.epoch;
      const rows: ActorDispatchRow[] = [];
      const evidence: ActorRuntimeEvidence[] = [];
      const runnable: { readonly actor: string; readonly packet: ActorPacket; readonly sourceIds: readonly (string | undefined)[] }[] = [];
      for (const actor of targets) {
        const packet = await this.buildPacket(state, actor);
        if ('code' in packet) {
          rows.push({ actor, status: 'missing_material', code: packet.code, message: packet.message });
          continue;
        }
        runnable.push({ actor, packet: packet.packet, sourceIds: packet.sourceIds });
      }
      // 备料期间也可能变接点；发出前再核一次，避免白派子会话。
      const beforeSpawn = await this.revalidate(state);
      if (beforeSpawn !== undefined) return beforeSpawn;
      if (runnable.length > 0 && progress !== undefined) progress.sent = true;
      const results = await Promise.all(runnable.map(async item => {
        const result = await this.runOne(state, item.actor, item.packet);
        return result;
      }));
      for (const result of results) {
        rows.push(result.row);
        if (result.evidence !== undefined) evidence.push(result.evidence);
      }
      const requestFacts: StageSpeechRequestFact[] = runnable.map((item, index) => {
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
      const used = new Set(targets);
      return {
        ok: true, action, sceneId: state.scene.sceneId, beat: state.scene.beat, epoch: state.scene.epoch,
        rows: recorded.beat.rows,
        inactive: state.scene.participants
          .filter(participant => !used.has(participant.holder) && participant.feedback !== 'now')
          .map(participant => ({ actor: participant.holder, feedback: participant.feedback as 'later' | 'none' })),
        evidence,
        unresolved: state.scene.unresolved,
        candidatesOnly: true,
        stateWritten: false,
      };
    } catch (error) {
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
    const verified = await this.deps.verifyScene(state.scene);
    if (verified.ok) return undefined;
    state.scene = { ...state.scene, withdrawn: true, epoch: state.scene.epoch + 1 };
    state.speechRef = undefined;
    this.deps.speechEvidence?.invalidateScene(state.scene);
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
    if ('code' in state) return state;
    const result = await this.runBeat(state, 'dispatch', wake);
    if (!('code' in result)) state.transition += 1;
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
    if (state.busy) return failure('stage_dispatch_busy', '这一拍已经在派发或等待回包；等它收尾再试，不能并发开下一拍');
    if (state.beat === undefined) return failure('stage_no_beat', '还没有本拍候选；不能直接开下一拍');
    if (state.scene.beat + 1 > this.maxBeats) {
      return failure('stage_beat_limit', `再开一拍会超过本场上限 ${String(this.maxBeats)}`);
    }
    const beat = state.beat;
    const previousSpeechRef = state.speechRef;
    const originalScene = state.scene;
    const originalBeat = state.beat;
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
        ? result
        : { ...result, speechRef: updatedSpeech.ref, speechItems: updatedSpeech.items };
      if (validatedCuts.length === 0) return retained;
      return {
        ...retained,
        spokenCutsNote: 'spokenCuts 只是试演中当前选取的发言截断可能；实际是否真的停在这里，由主写手最终所取版本决定。不能把完整候选当成已经说完。',
      };
    } catch (error) {
      if (progress.sent === true) {
        this.deps.speechEvidence?.invalidateScene(state.scene);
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
      state.abort.abort(new Error('stage disposed'));
    }
    this.scenes.clear();
  }
}
