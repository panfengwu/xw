/**
 * 并行 09 C｜一次作者选择，只给这个人（只读、单问、无落盘）。
 *
 * 本模块只做一件窄事：在 A 用原 `openStageScene` 预验出的绑定首拍上，让宿主作者从
 * 「本人最近 3 条可核对经历」中单选一条，把展示时那份 `prepareBoundRehearsal` 准备件
 * 原样交回 A。它不注册工具、不建场、不派发、不写任何文件、不调用模型；问题与选项也
 * 不是模型参数。
 *
 * 调用形状：
 * - `deps = BoundRehearsalDeps & { questions, agent, signal }`；`service` 始终用调用方
 *   给的同一份对象（A1 可扩展它），不包装、不复制、不丢 per-call 上下文；`hasher` 同原接口；
 *   `questions` 是宿主作者渠道；`agent` 与 `signal` 原样转交，不改写。
 * - `ctx` 是主控的 `CallContext`；`input` 严格只含 `{ scene, actor }`。`scene` 是完整绑定
 *   首拍 `StageScene`；`actor` 必须在场且 `feedback:'now'`。所有入参在第一处 await 前校验并
 *   复制，问答过程不跟随调用方对原场景的修改。
 *
 * 正常路径：
 * 1. 先无 pick 调一次原 `prepareBoundRehearsal` 核清绑定/前章/名单，并用它的
 *    `materials.load` 核清展示场就是该绑定首拍；随后只从**已核绑定**的
 *    `trialBinding.sourceContinuationId` 用原 `queryActorKnowledge` 单查本人。
 * 2. 只对角色视图里按原序从后往前的最近 3 个初筛合格条目逐条用带 `pick` 的
 *    `prepareBoundRehearsal` 真实核验；`memory` 不合格跳过且不补位，`binding` 不符整批停。
 *    再用该准备件的 `materials.load` 核候选只属本人、最终 text/belief 与查询原值一致。
 * 3. 无可选项不问；否则只用一次 `questions.ask` 单选，末项精确「取消本次开场」。
 *    回答严格为单答；取消、错题、空答、多选、非字符串、非空自定义、回调异常或中止均停。
 * 4. 回答后只用**展示时那份**准备件 `await verifyScene(scene)`；成功且 signal 未中止才返回
 *    `{ok:true,prepared}`。不重抽、不替选、不落盘、不把选择索引/原文/知识编号回传。
 *
 * 失败投影（只有 `{ok:false,code}`）：
 * - `invalid`：入参/依赖/场景身份/当前会话与工作区根不成立，或原 prepare 判参数坏；
 * - `none`：绑定与场核清、但本人没有可选经历；
 * - `declined`：作者取消、回答结构不严格、问答回调异常，或调用中止；
 * - `stale`：绑定/前章/窗口依据漂移、候选最终内容与查询不一致，或回答后复核不成立；
 * - `read`：知识查询失败/结构坏、准备件材料端口异常等其它依赖失败。
 *
 * 不自带全局状态，不缓存，不修改输入。全部材料为只读；本模块不声明跨文件原子性。
 */

import { prepareBoundRehearsal } from '../../application/bound-rehearsal.js';
import type {
  BoundRehearsalDeps,
  BoundRehearsalResult,
  BoundRehearsalSuccess,
} from '../../application/bound-rehearsal.js';
import type { CallContext } from '../../application/ports.js';
import type { ActorPerception } from '../../domain/actor-context.js';
import { validateSceneIdentity } from '../../domain/actor-stage.js';
import type {
  StageParticipant,
  StageReach,
  StageScene,
  StageSceneIdentity,
  StageTrialBindingIdentity,
} from '../../domain/actor-stage.js';
import type { KnowledgeBelief } from '../../domain/knowledge.js';
import { isRevisionId } from '../../domain/project.js';
import { STAGE_TRIAL_BIND_ID_PATTERN } from '../../domain/stage-trial-bind.js';
import type { DshAgent, DshUserQuestion, DshUserQuestions } from './dsh-types.js';

/** C 的依赖：原 08 准备接口 + 宿主作者渠道 + 原 agent/中止信号。 */
export type TrialWitnessDeps = BoundRehearsalDeps & {
  readonly questions: DshUserQuestions;
  readonly agent: DshAgent;
  readonly signal: AbortSignal;
};

type FailureCode = 'invalid' | 'none' | 'declined' | 'stale' | 'read';

interface TrialWitnessSuccess {
  readonly ok: true;
  /** 展示时那份 08 准备件，原引用返回；不重新准备、不替换内容。 */
  readonly prepared: BoundRehearsalSuccess;
}

interface TrialWitnessFailure {
  readonly ok: false;
  readonly code: FailureCode;
}

/** 对外结果：成功精确 `{ok:true,prepared}`；失败精确 `{ok:false,code}`。 */
export type TrialWitnessResult = TrialWitnessSuccess | TrialWitnessFailure;

/* ------------------------------------------------------------------ */
/* 常量与基础判定                                                      */
/* ------------------------------------------------------------------ */

type PlainRecord = Record<string, unknown>;

const QUESTION_ID = 'trial-witness';
const CANCEL_LABEL = '取消本次开场';
const MAX_ACTORS = 8;
const ACTOR_NAME_MAX = 80;
const MAX_CANDIDATES = 3;
const CONTROL_CHARS = /[\p{Cc}\u2028\u2029]/u;
const FREE_TEXT_FORBIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u2028\u2029]/u;
const CANONICAL_ARRAY_INDEX = /^(?:0|[1-9][0-9]*)$/u;
const BELIEFS: readonly KnowledgeBelief[] = ['believes', 'doubts', 'rejects', 'unknown'];

const SCENE_KEYS = new Set([
  'sceneId', 'sessionId', 'workspaceKey', 'registered', 'opening', 'kind',
  'trialBinding', 'projectId', 'branchId', 'predecessor',
  'location', 'viewpoint', 'participants', 'perceptions', 'reach', 'unresolved',
  'beat', 'epoch', 'withdrawn', 'createdAt',
  // 仅容忍 openStageScene 展开身份时带入的显式 undefined；非 undefined 一律拒绝。
  'continuationId',
]);
const REQUIRED_SCENE_KEYS = [
  'sceneId', 'sessionId', 'workspaceKey', 'registered', 'opening', 'kind',
  'trialBinding', 'projectId', 'branchId', 'predecessor',
  'location', 'participants', 'perceptions', 'unresolved',
  'beat', 'epoch', 'withdrawn', 'createdAt',
] as const;
const TRIAL_BINDING_FIELDS = [
  'trialTaskId', 'projectDir', 'sourceContinuationId', 'versionId',
  'previewId', 'draftId', 'reviewId', 'textSha256',
] as const;
const PREDECESSOR_FIELDS = ['chapterId', 'revisionId', 'order'] as const;
const PARTICIPANT_FIELDS = ['holder', 'feedback', 'position', 'visibleTo'] as const;
const PERCEPTION_FIELDS = ['holder', 'channel', 'fragment', 'basis', 'recognizedFrom'] as const;
const REACH_FIELDS = ['from', 'to', 'sight', 'hearing'] as const;

function failure(code: FailureCode): TrialWitnessFailure {
  return { ok: false, code };
}

function own(record: PlainRecord, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

/** 普通对象：只接受 Object.prototype 或 null 原型；数组、类实例、日期、映射等都不算。 */
function isPlainRecord(value: unknown): value is PlainRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** 编号/人名：非空、首尾无空白、无控制字符或行分隔符；不裁边、不折叠内部空白。 */
function isCleanName(value: unknown): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.trim() === value
    && !CONTROL_CHARS.test(value);
}

/** 与 openStageScene 的 label 同口径：可读标识，长度受限。 */
function isLabel(value: unknown, max: number): value is string {
  return isCleanName(value) && value.length <= max;
}

/** 与 openStageScene 的 freeText 同口径：非空、限长、拒绝大部分控制字符与行分隔符。 */
function isFreeText(value: unknown, max: number): value is string {
  return typeof value === 'string'
    && value.trim().length > 0
    && value.length <= max
    && !FREE_TEXT_FORBIDDEN.test(value);
}

function isBelief(value: unknown): value is KnowledgeBelief {
  return typeof value === 'string' && (BELIEFS as readonly string[]).includes(value);
}

/** 只接受标准数组：稠密、长度在范围内、自身键只有下标与 length。 */
function isDenseArray(value: unknown, min: number, max: number): value is readonly unknown[] {
  if (!Array.isArray(value)) return false;
  const array = value as readonly unknown[];
  const length = array.length;
  if (!Number.isSafeInteger(length) || length < min || length > max) return false;
  let keys: readonly PropertyKey[];
  try {
    keys = Reflect.ownKeys(array);
  } catch {
    return false;
  }
  if (keys.length !== length + 1) return false;
  for (let index = 0; index < length; index += 1) {
    if (!Object.hasOwn(array, index)) return false;
  }
  for (const key of keys) {
    if (key === 'length') continue;
    if (typeof key !== 'string' || !CANONICAL_ARRAY_INDEX.test(key)) return false;
    const index = Number(key);
    if (!Number.isSafeInteger(index) || index >= length) return false;
  }
  return true;
}

/** 读取并复制一个只含白名单字段的普通对象；每个字段只读一次，未知字段一律拒绝。 */
function copyFields(
  value: unknown,
  allowed: readonly string[],
  required: readonly string[],
): PlainRecord | undefined {
  if (!isPlainRecord(value)) return undefined;
  let keys: readonly PropertyKey[];
  try {
    keys = Reflect.ownKeys(value);
  } catch {
    return undefined;
  }
  for (const key of keys) {
    if (typeof key !== 'string' || !allowed.includes(key)) return undefined;
  }
  for (const key of required) {
    if (!Object.hasOwn(value, key)) return undefined;
  }
  const copied: PlainRecord = {};
  try {
    for (const key of allowed) {
      if (Object.hasOwn(value, key)) copied[key] = value[key];
    }
  } catch {
    return undefined;
  }
  return copied;
}

/** 读取并复制一个稠密数组；每个下标只读一次。 */
function copyArray(value: unknown, min: number, max: number): readonly unknown[] | undefined {
  if (!isDenseArray(value, min, max)) return undefined;
  const length = value.length;
  try {
    const items: unknown[] = [];
    for (let index = 0; index < length; index += 1) items.push(value[index]);
    return items;
  } catch {
    return undefined;
  }
}

/* ------------------------------------------------------------------ */
/* 入参捕获：input、scene 与依赖                                        */
/* ------------------------------------------------------------------ */

interface CapturedScene {
  /** 已核声明的独立副本，之后只把它交给 materials.load / verifyScene。 */
  readonly scene: StageScene;
  readonly actors: readonly string[];
  readonly trialBinding: StageTrialBindingIdentity;
  readonly predecessor: { readonly chapterId: string; readonly revisionId: string; readonly order: number };
  readonly projectId: string;
  readonly branchId: string;
  readonly sessionId: string;
  readonly workspaceKey: string;
}

interface CapturedRequest {
  readonly scene: CapturedScene;
  readonly actor: string;
}

/**
 * 校验并复制绑定首拍场景。只接受原 `openStageScene` 生成的已声明字段：
 * 绑定身份、当前会话/根、绑定号/前章形状、未撤、首拍第一代，以及现场字段本身。
 * 任何未知字段、缺失必需字段、坏形状或坏枚举均按参数无效处理；此时尚未触碰依赖。
 */
function captureScene(raw: unknown): CapturedScene | undefined {
  if (!isPlainRecord(raw)) return undefined;

  // 一次读取全部顶层自身字段到独立快照；拒绝未知键、符号键与重复读取。
  const snap: PlainRecord = {};
  let ownKeys: readonly PropertyKey[];
  try {
    ownKeys = Reflect.ownKeys(raw);
  } catch {
    return undefined;
  }
  try {
    for (const key of ownKeys) {
      if (typeof key !== 'string' || !SCENE_KEYS.has(key)) return undefined;
      snap[key] = raw[key];
    }
  } catch {
    return undefined;
  }
  for (const key of REQUIRED_SCENE_KEYS) {
    if (!Object.hasOwn(snap, key)) return undefined;
  }
  if (Object.hasOwn(snap, 'continuationId') && snap.continuationId !== undefined) return undefined;

  const sceneId = snap.sceneId;
  if (!isLabel(sceneId, 120)) return undefined;
  const sessionId = snap.sessionId;
  const workspaceKey = snap.workspaceKey;
  if (!isCleanName(sessionId) || !isCleanName(workspaceKey)) return undefined;
  if (snap.kind !== 'stage-trial-bind'
    || snap.registered !== false
    || snap.opening !== false
    || snap.withdrawn !== false) return undefined;
  if (snap.beat !== 1 || snap.epoch !== 1) return undefined;

  const projectId = snap.projectId;
  const branchId = snap.branchId;
  if (!isLabel(projectId, 120) || !isLabel(branchId, 80)) return undefined;

  // 前章：严格三项，形状与 openStageScene 的绑定身份一致。
  const rawPredecessor = copyFields(snap.predecessor, PREDECESSOR_FIELDS, PREDECESSOR_FIELDS);
  if (rawPredecessor === undefined) return undefined;
  const predChapterId = rawPredecessor.chapterId;
  const predRevisionId = rawPredecessor.revisionId;
  const predOrder = rawPredecessor.order;
  if (!isLabel(predChapterId, 120) || !isLabel(predRevisionId, 120)
    || typeof predOrder !== 'number' || !Number.isSafeInteger(predOrder) || predOrder < 1) return undefined;
  const predecessor = { chapterId: predChapterId, revisionId: predRevisionId, order: predOrder };

  // 绑定八项：先逐项核形状，再交给 validateSceneIdentity 复核整体身份。
  const rawBinding = copyFields(snap.trialBinding, TRIAL_BINDING_FIELDS, TRIAL_BINDING_FIELDS);
  if (rawBinding === undefined) return undefined;
  const trialTaskId = rawBinding.trialTaskId;
  const bindingProjectDir = rawBinding.projectDir;
  const sourceContinuationId = rawBinding.sourceContinuationId;
  const versionId = rawBinding.versionId;
  const previewId = rawBinding.previewId;
  const draftId = rawBinding.draftId;
  const reviewId = rawBinding.reviewId;
  const textSha256 = rawBinding.textSha256;
  if (typeof trialTaskId !== 'string' || !STAGE_TRIAL_BIND_ID_PATTERN.test(trialTaskId)
    || !isLabel(bindingProjectDir, 2048)
    || !isLabel(sourceContinuationId, 120)
    || !isLabel(versionId, 8192)
    || !isLabel(previewId, 200)
    || !isLabel(draftId, 200)
    || !isLabel(reviewId, 200)
    || !isRevisionId(textSha256)) return undefined;
  const trialBinding: StageTrialBindingIdentity = {
    trialTaskId,
    projectDir: bindingProjectDir,
    sourceContinuationId,
    versionId,
    previewId,
    draftId,
    reviewId,
    textSha256,
  };

  // 原身份校验（唯一权威）：绑定首拍、真实作品/支线/前章、不能混标续写或首章。
  const identityForCheck: StageSceneIdentity = {
    sceneId,
    sessionId,
    workspaceKey,
    registered: false,
    opening: false,
    kind: 'stage-trial-bind',
    trialBinding,
    projectId,
    branchId,
    predecessor,
  };
  let identityCheck: ReturnType<typeof validateSceneIdentity>;
  try {
    identityCheck = validateSceneIdentity(identityForCheck);
  } catch {
    return undefined;
  }
  if (identityCheck.ok !== true) return undefined;

  const location = snap.location;
  if (!isFreeText(location, 200)) return undefined;
  let viewpoint: string | undefined;
  if (Object.hasOwn(snap, 'viewpoint') && snap.viewpoint !== undefined) {
    if (!isFreeText(snap.viewpoint, 200)) return undefined;
    viewpoint = snap.viewpoint;
  }
  const createdAt = snap.createdAt;
  if (!isCleanName(createdAt)) return undefined;

  // 在场名单：1–8 人、精确不重复、feedback 合法；visibleTo 只能是名单内姓名。
  const rawParticipants = copyArray(snap.participants, 1, MAX_ACTORS);
  if (rawParticipants === undefined) return undefined;
  const participants: StageParticipant[] = [];
  const holderSet = new Set<string>();
  for (const rawParticipant of rawParticipants) {
    const fields = copyFields(rawParticipant, PARTICIPANT_FIELDS, ['holder', 'feedback']);
    if (fields === undefined) return undefined;
    const holder = fields.holder;
    if (!isLabel(holder, ACTOR_NAME_MAX) || holderSet.has(holder)) return undefined;
    const feedback = fields.feedback;
    if (feedback !== 'now' && feedback !== 'later' && feedback !== 'none') return undefined;
    let position: string | undefined;
    if (Object.hasOwn(fields, 'position') && fields.position !== undefined) {
      if (!isFreeText(fields.position, 200)) return undefined;
      position = fields.position;
    }
    let visibleTo: string[] | undefined;
    if (Object.hasOwn(fields, 'visibleTo') && fields.visibleTo !== undefined) {
      const rawVisibleTo = copyArray(fields.visibleTo, 0, MAX_ACTORS);
      if (rawVisibleTo === undefined) return undefined;
      visibleTo = [];
      for (const name of rawVisibleTo) {
        if (!isLabel(name, ACTOR_NAME_MAX) || visibleTo.includes(name)) return undefined;
        visibleTo.push(name);
      }
    }
    holderSet.add(holder);
    participants.push({
      holder,
      feedback,
      ...(position === undefined ? {} : { position }),
      ...(visibleTo === undefined ? {} : { visibleTo }),
    });
  }
  for (const participant of participants) {
    if (participant.visibleTo === undefined) continue;
    if (participant.visibleTo.some(name => !holderSet.has(name))) return undefined;
  }

  // 现场感知：openStageScene 已把 reheard/sourceId 从输出剥掉，这里只接受输出字段。
  const rawPerceptions = copyArray(snap.perceptions, 0, Number.MAX_SAFE_INTEGER);
  if (rawPerceptions === undefined) return undefined;
  const perceptions: ActorPerception[] = [];
  for (const rawPerception of rawPerceptions) {
    const fields = copyFields(rawPerception, PERCEPTION_FIELDS, ['holder', 'channel', 'fragment', 'basis']);
    if (fields === undefined) return undefined;
    const holder = fields.holder;
    if (typeof holder !== 'string' || !holderSet.has(holder)) return undefined;
    const channel = fields.channel;
    if (channel !== 'saw' && channel !== 'heard' && channel !== 'half_heard' && channel !== 'told' && channel !== 'inferred') {
      return undefined;
    }
    const fragment = fields.fragment;
    const basis = fields.basis;
    if (!isFreeText(fragment, 600) || !isFreeText(basis, 400)) return undefined;
    let recognizedFrom: string | undefined;
    if (Object.hasOwn(fields, 'recognizedFrom') && fields.recognizedFrom !== undefined) {
      const name = fields.recognizedFrom;
      if (!isLabel(name, ACTOR_NAME_MAX) || name === holder || !holderSet.has(name)) return undefined;
      if (channel !== 'saw' && channel !== 'heard') return undefined;
      const source = participants.find(participant => participant.holder === name);
      if (source === undefined) return undefined;
      if (source.visibleTo !== undefined && !source.visibleTo.includes(holder)) return undefined;
      recognizedFrom = name;
    }
    perceptions.push({
      holder,
      channel,
      fragment,
      basis,
      ...(recognizedFrom === undefined ? {} : { recognizedFrom }),
    });
  }

  // 有向物理上限：最多 56 条、严格四字段、方向唯一；空表按 openStageScene 输出省略。
  let reach: StageReach[] | undefined;
  if (Object.hasOwn(snap, 'reach') && snap.reach !== undefined) {
    const rawReach = copyArray(snap.reach, 0, 56);
    if (rawReach === undefined) return undefined;
    const directions = new Set<string>();
    const built: StageReach[] = [];
    for (const rawRow of rawReach) {
      const fields = copyFields(rawRow, REACH_FIELDS, REACH_FIELDS);
      if (fields === undefined) return undefined;
      const from = fields.from;
      const to = fields.to;
      const sight = fields.sight;
      const hearing = fields.hearing;
      if (!isLabel(from, ACTOR_NAME_MAX) || !isLabel(to, ACTOR_NAME_MAX)
        || !holderSet.has(from) || !holderSet.has(to) || from === to) return undefined;
      if (typeof sight !== 'boolean') return undefined;
      if (hearing !== 'none' && hearing !== 'partial' && hearing !== 'clear') return undefined;
      const direction = `${from}\u0000${to}`;
      if (directions.has(direction)) return undefined;
      directions.add(direction);
      built.push({ from, to, sight, hearing });
    }
    if (built.length > 0) reach = built;
  }
  // 与 openStageScene 同口径：绑定场有向 reach 非空时，具名认源必须落在该方向上。
  if (reach !== undefined) {
    for (const perception of perceptions) {
      if (perception.recognizedFrom === undefined) continue;
      if (perception.channel !== 'heard' && perception.channel !== 'saw') continue;
      const row = reach.find(item => item.from === perception.recognizedFrom && item.to === perception.holder);
      if (perception.channel === 'heard' && row?.hearing !== 'clear') return undefined;
      if (perception.channel === 'saw' && row?.sight !== true) return undefined;
    }
  }

  const rawUnresolved = copyArray(snap.unresolved, 0, 20);
  if (rawUnresolved === undefined) return undefined;
  const unresolved: string[] = [];
  for (const item of rawUnresolved) {
    if (!isFreeText(item, 300)) return undefined;
    unresolved.push(item);
  }

  const scene: StageScene = {
    sceneId,
    sessionId,
    workspaceKey,
    registered: false,
    opening: false,
    kind: 'stage-trial-bind',
    trialBinding,
    projectId,
    branchId,
    predecessor,
    location,
    ...(viewpoint === undefined ? {} : { viewpoint }),
    participants,
    perceptions,
    ...(reach === undefined ? {} : { reach }),
    unresolved,
    beat: 1,
    epoch: 1,
    withdrawn: false,
    createdAt,
  };
  return {
    scene,
    actors: participants.map(participant => participant.holder),
    trialBinding,
    predecessor,
    projectId,
    branchId,
    sessionId,
    workspaceKey,
  };
}

/** 捕获 `{scene,actor}`；actor 必须精确在名单中且 feedback:'now'。 */
function captureRequest(input: unknown): CapturedRequest | undefined {
  try {
    if (!isPlainRecord(input)) return undefined;
    const keys = Reflect.ownKeys(input);
    if (keys.length !== 2) return undefined;
    for (const key of keys) {
      if (key !== 'scene' && key !== 'actor') return undefined;
    }
    if (!Object.hasOwn(input, 'scene') || !Object.hasOwn(input, 'actor')) return undefined;
    const actor = input.actor;
    if (!isLabel(actor, ACTOR_NAME_MAX)) return undefined;
    const scene = captureScene(input.scene);
    if (scene === undefined) return undefined;
    const participant = scene.scene.participants.find(item => item.holder === actor);
    if (participant === undefined || participant.feedback !== 'now') return undefined;
    return { scene, actor };
  } catch {
    return undefined;
  }
}

interface Runtime {
  /** 原 deps 引用：prepareBoundRehearsal 必须收到同一份，不能换成裁剪后的对象。 */
  readonly deps: TrialWitnessDeps;
  readonly service: BoundRehearsalDeps['service'];
  readonly questions: DshUserQuestions;
  readonly agent: DshAgent;
  readonly signal: AbortSignal;
  /** 原 ctx 引用：A1 的扩展实现可按调用读取它。 */
  readonly ctx: CallContext;
  readonly sessionId: string;
  readonly workspaceKey: string;
}

/** 校验并固定本次调用依赖；坏形状在第一处 await 前按参数无效拒绝。 */
function captureRuntime(rawDeps: unknown, rawCtx: unknown): Runtime | undefined {
  try {
    if (rawDeps === null || typeof rawDeps !== 'object' || Array.isArray(rawDeps)) return undefined;
    const deps = rawDeps as TrialWitnessDeps;
    const service = (deps as { readonly service?: unknown }).service;
    if (service === null || (typeof service !== 'object' && typeof service !== 'function')) return undefined;
    const svc = service as Record<string, unknown>;
    if (typeof svc.readStageTrialSceneSnapshot !== 'function'
      || typeof svc.recheckStageTrialSceneSnapshot !== 'function'
      || typeof svc.queryActorKnowledge !== 'function') return undefined;
    const hasher = (deps as { readonly hasher?: unknown }).hasher;
    if (hasher === null || (typeof hasher !== 'object' && typeof hasher !== 'function')) return undefined;
    if (typeof (hasher as { readonly sha256?: unknown }).sha256 !== 'function') return undefined;
    const questions = (deps as { readonly questions?: unknown }).questions;
    if (questions === null || (typeof questions !== 'object' && typeof questions !== 'function')) return undefined;
    if (typeof (questions as { readonly ask?: unknown }).ask !== 'function') return undefined;
    const agent = (deps as { readonly agent?: unknown }).agent;
    if (agent === null || typeof agent !== 'object' || Array.isArray(agent)) return undefined;
    const agentRecord = agent as { readonly id?: unknown; readonly session?: unknown };
    if (typeof agentRecord.id !== 'string' || agentRecord.id.length === 0) return undefined;
    const agentSession = agentRecord.session;
    if (agentSession === null || typeof agentSession !== 'object' || Array.isArray(agentSession)) return undefined;
    const agentSessionId = (agentSession as { readonly id?: unknown }).id;
    if (typeof agentSessionId !== 'string' || agentSessionId.length === 0) return undefined;
    const signal = (deps as { readonly signal?: unknown }).signal;
    if (signal === null || typeof signal !== 'object') return undefined;
    const signalRecord = signal as { readonly aborted?: unknown; readonly addEventListener?: unknown };
    if (typeof signalRecord.aborted !== 'boolean' || typeof signalRecord.addEventListener !== 'function') return undefined;
    if (rawCtx === null || typeof rawCtx !== 'object' || Array.isArray(rawCtx)) return undefined;
    const ctx = rawCtx as CallContext;
    const ctxSessionId = ctx.sessionId;
    if (typeof ctxSessionId !== 'string' || ctxSessionId !== agentSessionId) return undefined;
    const workspace = ctx.workspace;
    if (workspace === null || (typeof workspace !== 'object' && typeof workspace !== 'function')) return undefined;
    if (typeof (workspace as { readonly readText?: unknown }).readText !== 'function') return undefined;
    const workspaceKey = (workspace as { readonly rootDisplay?: unknown }).rootDisplay;
    if (typeof workspaceKey !== 'string' || workspaceKey.length === 0) return undefined;
    return {
      deps,
      service: service as BoundRehearsalDeps['service'],
      questions: questions as DshUserQuestions,
      agent: agent as DshAgent,
      signal: signal as AbortSignal,
      ctx,
      sessionId: ctxSessionId,
      workspaceKey,
    };
  } catch {
    return undefined;
  }
}

/* ------------------------------------------------------------------ */
/* 原 08 准备件、知识查询与材料端口的受检包装                          */
/* ------------------------------------------------------------------ */

interface PreparedSuccess {
  readonly kind: 'success';
  readonly value: BoundRehearsalSuccess;
}

type PreparedOutcome =
  | PreparedSuccess
  | { readonly kind: 'failure'; readonly code: 'invalid' | 'binding' | 'memory' }
  | { readonly kind: 'throw' };

/** 用同一份原 deps/ctx 调原 `prepareBoundRehearsal`；绝不复制判据，也不吞掉异常形状。 */
async function prepareOnce(runtime: Runtime, input: unknown): Promise<PreparedOutcome> {
  let result: BoundRehearsalResult;
  try {
    result = await prepareBoundRehearsal(runtime.deps, runtime.ctx, input);
  } catch {
    return { kind: 'throw' };
  }
  if (result.ok === true) return { kind: 'success', value: result };
  return { kind: 'failure', code: result.code };
}

type QueryOutcome = { readonly kind: 'value'; readonly value: unknown } | { readonly kind: 'throw' };

/** 原服务单查本人：只传已核绑定目录、来源任务号与本人，不查别人，也不传 content/来源名。 */
async function querySelfKnowledge(runtime: Runtime, input: {
  readonly projectDir: string;
  readonly continuationId: string;
  readonly holder: string;
}): Promise<QueryOutcome> {
  try {
    const value: unknown = await runtime.service.queryActorKnowledge(runtime.ctx, input);
    return { kind: 'value', value };
  } catch {
    return { kind: 'throw' };
  }
}

type MaterialOutcome =
  | { readonly kind: 'ok'; readonly value: PlainRecord }
  | { readonly kind: 'stale' }
  | { readonly kind: 'read' };

/** 调准备件的 materials.load；端口说依据不成立一律 stale，抛错/坏形状按依赖失败 read。 */
async function loadMaterial(
  prepared: BoundRehearsalSuccess,
  scene: StageScene,
  actor: string,
): Promise<MaterialOutcome> {
  let value: unknown;
  try {
    value = await prepared.materials.load({ scene, actor });
  } catch {
    return { kind: 'read' };
  }
  if (!isPlainRecord(value)) return { kind: 'read' };
  if (value.ok === false) return { kind: 'stale' };
  if (value.ok !== true) return { kind: 'read' };
  return { kind: 'ok', value };
}

/** 宿主可能在异步读取过程中切换或释放会话，不能让失效接收端拿到选项。 */
function sameRecipient(runtime: Runtime): boolean {
  try {
    return runtime.agent.session.id === runtime.sessionId;
  } catch {
    return false;
  }
}

type AskOutcome = { readonly kind: 'value'; readonly value: unknown } | { readonly kind: 'throw' };

/** 唯一一次作者问答：原 agent 与 signal 原样转交，问题与选项全由插件生成。 */
async function askAuthor(runtime: Runtime, question: DshUserQuestion): Promise<AskOutcome> {
  try {
    const value: unknown = await runtime.questions.ask({
      questions: [question],
      agent: runtime.agent,
      signal: runtime.signal,
    });
    return { kind: 'value', value };
  } catch {
    return { kind: 'throw' };
  }
}

/* ------------------------------------------------------------------ */
/* 查询视图与初筛                                                      */
/* ------------------------------------------------------------------ */

interface QueryExpected {
  readonly projectDir: string;
  readonly continuationId: string;
  readonly branchId: string;
  readonly predecessor: { readonly chapterId: string; readonly revisionId: string; readonly order: number };
  readonly actor: string;
}

type QueryViewOutcome =
  | { readonly ok: true; readonly rows: readonly unknown[] }
  | { readonly ok: false; readonly code: 'read' | 'stale' };

/**
 * 角色视图门槛：只有同目录、同任务、角色视图、未截断、本人、有效同支前章才可用。
 * 视图/本人/截断/目录不符是依赖给错东西（read）；任务、支线或前章对不上是绑定漂移（stale）。
 */
function readQueryView(raw: unknown, expected: QueryExpected): QueryViewOutcome {
  if (!isPlainRecord(raw)) return { ok: false, code: 'read' };
  if (raw.ok !== true) return { ok: false, code: 'read' };
  if (raw.kind !== 'character-knowledge') return { ok: false, code: 'read' };
  if (raw.view !== 'character') return { ok: false, code: 'read' };
  if (raw.projectDir !== expected.projectDir) return { ok: false, code: 'read' };
  if (raw.holder !== expected.actor) return { ok: false, code: 'read' };
  if (raw.truncated !== false) return { ok: false, code: 'read' };
  const continuation = raw.continuation;
  if (!isPlainRecord(continuation)) return { ok: false, code: 'stale' };
  if (continuation.continuationId !== expected.continuationId
    || continuation.branchId !== expected.branchId
    || continuation.predecessorStatus !== 'valid') return { ok: false, code: 'stale' };
  const predecessor = continuation.predecessor;
  if (!isPlainRecord(predecessor)
    || predecessor.chapterId !== expected.predecessor.chapterId
    || predecessor.revisionId !== expected.predecessor.revisionId
    || predecessor.order !== expected.predecessor.order) return { ok: false, code: 'stale' };
  const knowledge = raw.knowledge;
  if (!Array.isArray(knowledge)) return { ok: false, code: 'read' };
  return { ok: true, rows: knowledge };
}

/** 单条查询行的「acquiredAt 已核且对应可用章」判定；只读查询视图，不重读全书。 */
function acquiredChapterOrder(acquiredAt: unknown, predecessorOrder: number): number | undefined {
  if (!isPlainRecord(acquiredAt)) return undefined;
  const chapterId = acquiredAt.chapterId;
  const revisionId = acquiredAt.revisionId;
  const chapterOrder = acquiredAt.chapterOrder;
  const revisionMatches = acquiredAt.revisionMatches;
  const sourceStatus = acquiredAt.sourceStatus;
  const stale = acquiredAt.stale;
  if (!isCleanName(chapterId) || chapterId === '@draft') return undefined;
  if (!isRevisionId(revisionId)) return undefined;
  if (typeof chapterOrder !== 'number' || !Number.isSafeInteger(chapterOrder)
    || chapterOrder < 1 || chapterOrder > predecessorOrder) return undefined;
  if (revisionMatches !== true || sourceStatus !== 'verified' || stale !== false) return undefined;
  return chapterOrder;
}

/** 初筛合格行：本人、亲历、记得、无 withheld/updatedAt、acquiredAt 已核且章可用、同号唯一。 */
interface ScreenedRow {
  readonly knowledgeId: string;
  readonly perceivedText: unknown;
  readonly belief: unknown;
  readonly chapterOrder: number;
}

type ScreenOutcome =
  | { readonly ok: true; readonly rows: readonly ScreenedRow[] }
  | { readonly ok: false; readonly code: 'read' };

/**
 * 按查询原序初筛：同号多行（哪怕其中一行本可合格）整组不进；每条字段只读一次。
 * 这里不替 08 做内容/依据核验；那些由带 pick 的 prepareBoundRehearsal 与 materials.load 完成。
 */
function screenRows(rows: readonly unknown[], actor: string, predecessorOrder: number): ScreenOutcome {
  try {
    interface RowSnapshot {
      readonly knowledgeId: unknown;
      readonly holder: unknown;
      readonly acquisition: unknown;
      readonly memory: unknown;
      readonly hasWithheld: boolean;
      readonly hasUpdatedAt: boolean;
      readonly acquiredOrder: number | undefined;
      readonly perceivedText: unknown;
      readonly belief: unknown;
    }
    const snapshots: RowSnapshot[] = [];
    const counts = new Map<string, number>();
    for (const rawRow of rows) {
      if (!isPlainRecord(rawRow)) return { ok: false, code: 'read' };
      const knowledgeId = rawRow.knowledgeId;
      const holder = rawRow.holder;
      const acquisition = rawRow.acquisition;
      const memory = rawRow.memory;
      // 与 08 A 的原始记录检查同口径：显式出现 withheld/updatedAt 即不当作可用经历。
      const hasWithheld = Object.hasOwn(rawRow, 'withheld');
      const hasUpdatedAt = Object.hasOwn(rawRow, 'updatedAt');
      const acquiredOrder = acquiredChapterOrder(rawRow.acquiredAt, predecessorOrder);
      const perceivedText = rawRow.perceivedText;
      const belief = rawRow.belief;
      if (typeof knowledgeId === 'string') {
        counts.set(knowledgeId, (counts.get(knowledgeId) ?? 0) + 1);
      }
      snapshots.push({
        knowledgeId,
        holder,
        acquisition,
        memory,
        hasWithheld,
        hasUpdatedAt,
        acquiredOrder,
        perceivedText,
        belief,
      });
    }
    const screened: ScreenedRow[] = [];
    for (const snap of snapshots) {
      const knowledgeId = snap.knowledgeId;
      if (!isLabel(knowledgeId, 200)) continue;
      if (snap.holder !== actor) continue;
      if (snap.acquisition !== 'witnessed' || snap.memory !== 'remembers') continue;
      if (snap.hasWithheld || snap.hasUpdatedAt) continue;
      if (snap.acquiredOrder === undefined) continue;
      if ((counts.get(knowledgeId) ?? 0) !== 1) continue;
      screened.push({
        knowledgeId,
        perceivedText: snap.perceivedText,
        belief: snap.belief,
        chapterOrder: snap.acquiredOrder,
      });
    }
    return { ok: true, rows: screened };
  } catch {
    return { ok: false, code: 'read' };
  }
}

/* ------------------------------------------------------------------ */
/* 候选、选项与严格单答                                                */
/* ------------------------------------------------------------------ */

interface Candidate {
  readonly knowledgeId: string;
  readonly perceivedText: string;
  readonly belief: KnowledgeBelief;
  readonly chapterOrder: number;
  readonly prepared: BoundRehearsalSuccess;
}

type CandidateCheck =
  | { readonly kind: 'ok'; readonly candidate: Candidate }
  | { readonly kind: 'stale' }
  | { readonly kind: 'read' };

/**
 * 用准备件的 materials.load 结果核候选：只属本人（knowledge 恰一条）、最终 text/belief
 * 与初筛时查到的原值一致；不向其他人取料。材料结构坏是依赖失败，内容不一致或缺失是漂移。
 */
function checkCandidate(row: ScreenedRow, prepared: BoundRehearsalSuccess, material: PlainRecord): CandidateCheck {
  const knowledge = own(material, 'knowledge');
  if (!Array.isArray(knowledge)) return { kind: 'read' };
  if (knowledge.length !== 1) return { kind: 'stale' };
  if (!Object.hasOwn(knowledge, 0)) return { kind: 'stale' };
  const item = knowledge[0];
  if (!isPlainRecord(item)) return { kind: 'read' };
  const text = row.perceivedText;
  const belief = row.belief;
  if (typeof text !== 'string' || text.length === 0 || !isBelief(belief)) return { kind: 'stale' };
  if (own(item, 'text') !== text
    || own(item, 'belief') !== belief
    || own(item, 'acquisition') !== 'witnessed'
    || own(item, 'memory') !== 'remembers') return { kind: 'stale' };
  return {
    kind: 'ok',
    candidate: {
      knowledgeId: row.knowledgeId,
      perceivedText: text,
      belief,
      chapterOrder: row.chapterOrder,
      prepared,
    },
  };
}

type AnswerOutcome =
  | { readonly kind: 'chosen'; readonly label: string }
  | { readonly kind: 'cancel' }
  | { readonly kind: 'invalid' };

/**
 * 严格单答：answers 恰一、同题、selected 恰一项且为已有 label；custom 只能缺省或纯空白。
 * 取消是合法回答但结果停；错题、空答、多选、非字符串、未知项、非空自定义都算无效。
 */
function readAnswer(raw: unknown, labels: ReadonlySet<string>, cancelLabel: string): AnswerOutcome {
  try {
    if (!isPlainRecord(raw)) return { kind: 'invalid' };
    const answers = raw.answers;
    if (!isDenseArray(answers, 1, 1)) return { kind: 'invalid' };
    const answer = answers[0];
    if (!isPlainRecord(answer)) return { kind: 'invalid' };
    if (answer.id !== QUESTION_ID) return { kind: 'invalid' };
    const selected = answer.selected;
    if (!isDenseArray(selected, 1, 1)) return { kind: 'invalid' };
    const choice = selected[0];
    if (typeof choice !== 'string' || !labels.has(choice)) return { kind: 'invalid' };
    if (Object.hasOwn(answer, 'custom')) {
      const custom = answer.custom;
      // 缺省或空白等价于没有自定义输入；null/数字/对象或任何非空白文本都拒绝。
      if (custom !== undefined && (typeof custom !== 'string' || custom.trim().length > 0)) {
        return { kind: 'invalid' };
      }
    }
    return choice === cancelLabel ? { kind: 'cancel' } : { kind: 'chosen', label: choice };
  } catch {
    return { kind: 'invalid' };
  }
}

/** 08 顶层失败码到 C 失败码：绑定不符是漂移；基础准备无 pick 时的 memory 也按漂移。 */
function mapPrepareFailure(code: 'invalid' | 'binding' | 'memory'): FailureCode {
  if (code === 'binding' || code === 'memory') return 'stale';
  return 'invalid';
}

/* ------------------------------------------------------------------ */
/* 主入口                                                              */
/* ------------------------------------------------------------------ */

/**
 * 一次作者选择：只把展示时那份绑定准备件交回 A，成功或固定失败码，绝不落盘。
 *
 * @param deps 原 08 准备依赖 + 宿主作者问答 + 原 agent/signal；原引用使用，不复制/包装。
 * @param ctx 原 CallContext；会话与工作区根必须与场景一致。
 * @param input 仅 `{scene, actor}`；scene 为绑定首拍完整 StageScene。
 * @returns 成功 `{ok:true,prepared}`；失败仅 `{ok:false,code}`。
 */
export async function chooseTrialWitness(
  deps: TrialWitnessDeps,
  ctx: CallContext,
  input: unknown,
): Promise<TrialWitnessResult> {
  // 0) 全部入参同步校验/复制。坏输入、坏依赖、坏身份或会话/根不符：invalid，且尚未触碰依赖。
  let request: CapturedRequest | undefined;
  try {
    request = captureRequest(input);
  } catch {
    request = undefined;
  }
  if (request === undefined) return failure('invalid');
  const runtime = captureRuntime(deps, ctx);
  if (runtime === undefined) return failure('invalid');
  const captured = request.scene;
  const scene = captured.scene;
  const actor = request.actor;
  if (captured.sessionId !== runtime.sessionId || captured.workspaceKey !== runtime.workspaceKey) {
    return failure('invalid');
  }
  const signal = runtime.signal;
  if (signal.aborted) return failure('declined');

  // 1) 先无 pick 调原 prepare，核清「该绑定」和前章/名单；再用它的 materials.load 核清
  //    展示场就是该绑定首拍。这样之后的知识查询只可能用已核绑定的 sourceContinuationId。
  const baseOutcome = await prepareOnce(runtime, {
    trialTaskId: captured.trialBinding.trialTaskId,
    actors: [...captured.actors],
    projectDir: captured.trialBinding.projectDir,
  });
  if (signal.aborted) return failure('declined');
  if (baseOutcome.kind === 'throw') return failure('read');
  if (baseOutcome.kind === 'failure') return failure(mapPrepareFailure(baseOutcome.code));
  const base = baseOutcome.value;
  const baseBinding = base.identity.trialBinding;
  if (baseBinding === undefined) return failure('stale');
  const baseMaterial = await loadMaterial(base, scene, actor);
  if (signal.aborted) return failure('declined');
  if (baseMaterial.kind !== 'ok') return failure(baseMaterial.kind);

  // 2) 只从已核绑定的 sourceContinuationId 单查本人。
  const queryOutcome = await querySelfKnowledge(runtime, {
    projectDir: baseBinding.projectDir,
    continuationId: baseBinding.sourceContinuationId,
    holder: actor,
  });
  if (signal.aborted) return failure('declined');
  if (queryOutcome.kind === 'throw') return failure('read');
  let view: QueryViewOutcome;
  try {
    view = readQueryView(queryOutcome.value, {
      projectDir: baseBinding.projectDir,
      continuationId: baseBinding.sourceContinuationId,
      branchId: captured.branchId,
      predecessor: captured.predecessor,
      actor,
    });
  } catch {
    return failure('read');
  }
  if (!view.ok) return failure(view.code);

  // 3) 按查询原序初筛；只核最近 3 个合格条目，从后往前逐条用真实 prepare 核验。
  const screened = screenRows(view.rows, actor, captured.predecessor.order);
  if (!screened.ok) return failure('read');
  const toCheck = screened.rows.slice(-MAX_CANDIDATES).reverse();
  const candidates: Candidate[] = [];
  for (const row of toCheck) {
    if (signal.aborted) return failure('declined');
    const candidateOutcome = await prepareOnce(runtime, {
      trialTaskId: baseBinding.trialTaskId,
      actors: [...captured.actors],
      projectDir: baseBinding.projectDir,
      pick: { actor, knowledgeId: row.knowledgeId },
    });
    if (signal.aborted) return failure('declined');
    if (candidateOutcome.kind === 'throw') return failure('read');
    if (candidateOutcome.kind === 'failure') {
      // memory 不合格：跳过该候选，不补位、不翻更早；binding 不符：整批停。
      if (candidateOutcome.code === 'memory') continue;
      return failure(candidateOutcome.code === 'binding' ? 'stale' : 'invalid');
    }
    const prepared = candidateOutcome.value;
    const materialOutcome = await loadMaterial(prepared, scene, actor);
    if (signal.aborted) return failure('declined');
    if (materialOutcome.kind !== 'ok') return failure(materialOutcome.kind);
    const checked = checkCandidate(row, prepared, materialOutcome.value);
    if (checked.kind !== 'ok') return failure(checked.kind);
    candidates.push(checked.candidate);
  }
  if (signal.aborted) return failure('declined');
  // 无可选项不问、不静默回退。
  if (candidates.length === 0) return failure('none');

  // 4) 选项按候选顺序；label 唯一含序号与来源章序，description 为完整 perceivedText；
  //    末项精确取消。不显示整句/依据/路径/知识编号，也不把同文项合并。
  const labelToCandidate = new Map<string, Candidate>();
  const labels = new Set<string>();
  const options: { readonly label: string; readonly description: string }[] = [];
  for (let index = 0; index < candidates.length; index += 1) {
    const candidate = candidates[index];
    if (candidate === undefined) return failure('stale');
    const label = `选项 ${String(index + 1)}｜来源第 ${String(candidate.chapterOrder)} 章`;
    if (label === CANCEL_LABEL || labels.has(label)) return failure('stale');
    labels.add(label);
    labelToCandidate.set(label, candidate);
    options.push({ label, description: candidate.perceivedText });
  }
  labels.add(CANCEL_LABEL);
  options.push({ label: CANCEL_LABEL, description: '不选择任何本人旧经历，停止本次开场' });
  const question: DshUserQuestion = {
    id: QUESTION_ID,
    header: '选择本人旧经历',
    question: `本次只把所选的这一条本人旧经历带入 ${actor} 的试演，不改正式记录。要带入哪一条？`,
    detail: '只显示本人实际感知的片段；同文的不同记录会分别列出，请按选项选择。取消则不开场。',
    options,
    multiSelect: false,
  };

  // 5) 唯一一次作者单选；取消、无效回答、回调异常或中止都停，不重问、不替选、不落盘。
  if (!sameRecipient(runtime)) return failure('stale');
  const askOutcome = await askAuthor(runtime, question);
  if (signal.aborted) return failure('declined');
  if (askOutcome.kind === 'throw') return failure('declined');
  const answer = readAnswer(askOutcome.value, labels, CANCEL_LABEL);
  if (answer.kind !== 'chosen') return failure('declined');
  const chosen = labelToCandidate.get(answer.label);
  if (chosen === undefined) return failure('declined');

  // 6) 必须用展示时那份准备件复核同一份场景副本；不得按同 knowledgeId 重新准备后当成原选项。
  if (signal.aborted) return failure('declined');
  let verifyValue: unknown;
  try {
    verifyValue = await chosen.prepared.verifyScene(scene);
  } catch {
    return signal.aborted ? failure('declined') : failure('read');
  }
  if (signal.aborted) return failure('declined');
  if (!isPlainRecord(verifyValue)) return failure('read');
  if (verifyValue.ok === false) return failure('stale');
  if (verifyValue.ok !== true) return failure('read');
  if (signal.aborted) return failure('declined');
  if (!sameRecipient(runtime)) return failure('stale');
  // 成功精确两键：只交回原准备件；不回传选择索引、原文、列表或知识编号。
  return { ok: true, prepared: chosen.prepared };
}
