/**
 * 并行 08 A1｜在真实绑定试演上接通一条可复核的本人旧经历路径（内部测试应用服务）。
 *
 * 本模块只在四线交回后由主控使用：先调用原 `readStageTrialSceneSnapshot` 一次，按原核对后的
 * 身份、版本与名单构造绑定首拍的身份与逐人材料端口；无 `pick` 时不额外查所知或章节，保持
 * 与原绑定试读相同的逐人最终请求。显式给出 `pick` 时，才按原服务、索引与正文核对一位
 * 人物的旧经历，再交给 C 的窄投影；只有核验通过才让本人多出一条本人旧经历。
 *
 * 只读边界：
 * - 不注册工具、不改 ActorStage、绑定规则、默认材料、提示、入口或持久化，不写任何文件；
 * - 只在准备/复核时读索引、正文与原服务，不在每名演员的 `materials.load` 中读盘或查询；
 * - 结果只含 `{ok:true,identity,materials,verifyScene}` 或 `{ok:false,code}`；
 * - 端口失败只给旧接口的固定 `{ok:false,code:'rehearsal_stale',message:'试演依据待核'}`，
 *   不回显路径、记录、正文、上游动态消息或异常；不声明跨文件原子性。
 */

import type { ActorMaterialPort } from './actor-stage.js';
import type { CallContext, HasherPort } from './ports.js';
import type { WritingService } from './writing-service.js';
import { validateSceneIdentity } from '../domain/actor-stage.js';
import type { StageScene, StageSceneIdentity, StageTrialBindingIdentity } from '../domain/actor-stage.js';
import { STAGE_TRIAL_BIND_ID_PATTERN } from '../domain/stage-trial-bind.js';
import {
  indexPath,
  isRevisionId,
  joinPath,
  normalizeProjectDir,
  normalizeRelativePath,
  parseProjectIndex,
} from '../domain/project.js';
import type { KnowledgeBelief } from '../domain/knowledge.js';
import type { ActorKnowledgeInput } from '../domain/actor-context.js';
import type { TrialActionsProjection } from '../domain/trial-actions.js';
import { selectWitnessMemory } from '../domain/witness-memory.js';
import type { WitnessMemoryItem } from '../domain/witness-memory.js';
import { parseStageTrialSceneSnapshotExpected } from './trial-scene-snapshot.js';
import type { StageTrialSceneActorMaterial, StageTrialSceneSnapshot } from './trial-scene-snapshot.js';

/** A1 依赖：只借用原服务的三个只读读口与真实哈希端口。 */
export interface BoundRehearsalDeps {
  readonly service: Pick<
    WritingService,
    'readStageTrialSceneSnapshot' | 'recheckStageTrialSceneSnapshot' | 'queryActorKnowledge'
  >;
  readonly hasher: HasherPort;
}

/**
 * 端口失败沿用 ActorStage 的旧失败形状；这里固定为可核的“待核”，不带上游动态值。
 * 可选第二参数是当前工具调用的 CallContext；旧调用只传 scene 时行为不变。
 */
export type BoundRehearsalVerifyScene = (
  scene: StageScene,
  currentCtx?: CallContext,
) => Promise<{ readonly ok: true } | { readonly ok: false; readonly code: string; readonly message: string }>;

/** 成功结果严格白名单：内部试演身份、逐人材料端口与复核端口。 */
export interface BoundRehearsalSuccess {
  readonly ok: true;
  readonly identity: Omit<StageSceneIdentity, 'sceneId'>;
  readonly materials: ActorMaterialPort;
  readonly verifyScene: BoundRehearsalVerifyScene;
}

/** 顶层失败码：invalid=参数坏；binding=原绑定/快照不成立；memory=选中旧经历不可用。 */
export type BoundRehearsalFailureCode = 'invalid' | 'binding' | 'memory';

/** 顶层失败只有 ok 与 code 两键。 */
export interface BoundRehearsalFailure {
  readonly ok: false;
  readonly code: BoundRehearsalFailureCode;
}

export type BoundRehearsalResult = BoundRehearsalSuccess | BoundRehearsalFailure;

const MAX_ACTORS = 8;
const ACTOR_NAME_MAX = 80;
const MAX_PERCEIVED_TEXT = 600;
const CONTROL_CHARS = /[\p{Cc}\u2028\u2029]/u;
const CANONICAL_ARRAY_INDEX = /^(?:0|[1-9][0-9]*)$/u;
const BELIEFS: readonly KnowledgeBelief[] = ['believes', 'doubts', 'rejects', 'unknown'];
const INPUT_KEYS = new Set(['trialTaskId', 'actors', 'projectDir', 'pick']);
const STALE_CODE = 'rehearsal_stale';
const STALE_MESSAGE = '试演依据待核';

type PlainRecord = Record<string, unknown>;

interface Params {
  readonly trialTaskId: string;
  readonly actors: readonly string[];
  readonly projectDir: string;
  readonly pick: { readonly actor: string; readonly knowledgeId: string } | undefined;
}

interface Runtime {
  readonly service: BoundRehearsalDeps['service'];
  readonly hasher: HasherPort;
  readonly workspace: CallContext['workspace'];
  readonly ctx: CallContext;
  readonly sessionId: string;
  readonly workspaceKey: string;
}

interface ExpectedScene {
  readonly sessionId: string;
  readonly workspaceKey: string;
  readonly projectId: string;
  readonly branchId: string;
  readonly predecessor: { readonly chapterId: string; readonly revisionId: string; readonly order: number };
  readonly binding: StageTrialBindingIdentity;
  readonly actors: readonly string[];
  readonly actorSet: ReadonlySet<string>;
}

interface SelectedLoad {
  readonly fingerprint: string;
  readonly knowledge: WitnessMemoryItem;
}

function failure(code: BoundRehearsalFailureCode): BoundRehearsalFailure {
  return { ok: false, code };
}

function stale(): { readonly ok: false; readonly code: 'rehearsal_stale'; readonly message: '试演依据待核' } {
  return { ok: false, code: STALE_CODE, message: STALE_MESSAGE };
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

function isActorName(value: unknown): value is string {
  return isCleanName(value) && value.length <= ACTOR_NAME_MAX;
}

function isBelief(value: unknown): value is KnowledgeBelief {
  return typeof value === 'string' && (BELIEFS as readonly string[]).includes(value);
}

function own(record: PlainRecord, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

/** 只接受标准数组：稠密、长度在范围内、自身键只有下标与 length，避免空槽与额外属性。 */
function readDenseArray(value: unknown, min: number, max: number): readonly unknown[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const array = value as readonly unknown[];
  const length = array.length;
  if (!Number.isSafeInteger(length) || length < min || length > max) return undefined;
  const keys = Reflect.ownKeys(array);
  if (keys.length !== length + 1) return undefined;
  const items: unknown[] = [];
  for (let index = 0; index < length; index += 1) {
    if (!Object.hasOwn(array, index)) return undefined;
    items.push(array[index]);
  }
  for (const key of keys) {
    if (key === 'length') continue;
    if (typeof key !== 'string' || !CANONICAL_ARRAY_INDEX.test(key)) return undefined;
    const index = Number(key);
    if (!Number.isSafeInteger(index) || index >= length) return undefined;
  }
  return items;
}

/** 读取并复制全部入参；失败返回 undefined，调用方统一投影为 invalid，且此时尚未触碰依赖。 */
function readParams(input: unknown): Params | undefined {
  if (!isPlainRecord(input)) return undefined;
  for (const key of Reflect.ownKeys(input)) {
    if (typeof key !== 'string' || !INPUT_KEYS.has(key)) return undefined;
  }
  if (!Object.hasOwn(input, 'trialTaskId') || !Object.hasOwn(input, 'actors')) return undefined;

  const trialTaskId = own(input, 'trialTaskId');
  if (!isCleanName(trialTaskId) || !STAGE_TRIAL_BIND_ID_PATTERN.test(trialTaskId)) return undefined;

  const rawActors = readDenseArray(own(input, 'actors'), 1, MAX_ACTORS);
  if (rawActors === undefined) return undefined;
  const actors: string[] = [];
  const seenActors = new Set<string>();
  for (const rawActor of rawActors) {
    if (!isActorName(rawActor) || seenActors.has(rawActor)) return undefined;
    seenActors.add(rawActor);
    actors.push(rawActor);
  }

  const rawProjectDir = own(input, 'projectDir');
  if (rawProjectDir !== undefined && typeof rawProjectDir !== 'string') return undefined;
  const normalizedDir = normalizeProjectDir(rawProjectDir);
  if (!normalizedDir.ok) return undefined;

  let pick: Params['pick'] = undefined;
  const rawPick = own(input, 'pick');
  if (rawPick !== undefined) {
    if (!isPlainRecord(rawPick)) return undefined;
    const pickKeys = Reflect.ownKeys(rawPick);
    if (pickKeys.length !== 2 || !pickKeys.every(key => key === 'actor' || key === 'knowledgeId')) return undefined;
    if (!Object.hasOwn(rawPick, 'actor') || !Object.hasOwn(rawPick, 'knowledgeId')) return undefined;
    const actor = own(rawPick, 'actor');
    const knowledgeId = own(rawPick, 'knowledgeId');
    if (!isActorName(actor) || !seenActors.has(actor) || !isCleanName(knowledgeId)) return undefined;
    pick = { actor, knowledgeId };
  }

  return { trialTaskId, actors, projectDir: normalizedDir.path, pick };
}

/** 在首个 await 前校验并固定依赖与 ctx；缺方法/缺工作区/形状不可用一律按参数坏处理。 */
function captureRuntime(deps: unknown, ctx: unknown): Runtime | undefined {
  try {
    if (deps === null || typeof deps !== 'object') return undefined;
    const service = (deps as { readonly service?: unknown }).service;
    const hasher = (deps as { readonly hasher?: unknown }).hasher;
    if (service === null || (typeof service !== 'object' && typeof service !== 'function')) return undefined;
    if (typeof (service as { readonly readStageTrialSceneSnapshot?: unknown }).readStageTrialSceneSnapshot !== 'function'
      || typeof (service as { readonly recheckStageTrialSceneSnapshot?: unknown }).recheckStageTrialSceneSnapshot !== 'function'
      || typeof (service as { readonly queryActorKnowledge?: unknown }).queryActorKnowledge !== 'function') return undefined;
    if (hasher === null || (typeof hasher !== 'object' && typeof hasher !== 'function')) return undefined;
    if (typeof (hasher as { readonly sha256?: unknown }).sha256 !== 'function') return undefined;
    if (ctx === null || typeof ctx !== 'object') return undefined;
    const rawCtx = ctx as CallContext & PlainRecord;
    const sessionId = (ctx as { readonly sessionId?: unknown }).sessionId;
    const workspace = (ctx as { readonly workspace?: unknown }).workspace;
    if (typeof sessionId !== 'string' || sessionId.length === 0) return undefined;
    if (workspace === null || (typeof workspace !== 'object' && typeof workspace !== 'function')) return undefined;
    if (typeof (workspace as { readonly readText?: unknown }).readText !== 'function') return undefined;
    const workspaceKey = (workspace as { readonly rootDisplay?: unknown }).rootDisplay;
    if (typeof workspaceKey !== 'string' || workspaceKey.length === 0) return undefined;
    // 复制原 ctx 的额外字段，同时固定本次使用的会话语义与工作区对象；后续等待不再读取可变的 ctx 根。
    const stableCtx = { ...rawCtx, sessionId, workspace } as unknown as CallContext;
    return {
      service: service as Runtime['service'],
      hasher: hasher as HasherPort,
      workspace: workspace as CallContext['workspace'],
      ctx: stableCtx,
      sessionId,
      workspaceKey,
    };
  } catch {
    return undefined;
  }
}

/** 深度冻结内部快照，避免端口/材料共享可被外部改写的引用。 */
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    const record = value as Record<PropertyKey, unknown>;
    for (const key of Reflect.ownKeys(value)) {
      const child = record[key];
      if (child !== null && typeof child === 'object') deepFreeze(child);
    }
    Object.freeze(value);
  }
  return value;
}

/** 从已解析 JSON 安全复制一份纯数据；只在已校验的原始记录上调用。 */
function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** 稳定序列化：对象键按字典序，数组保持顺序；用于选中项与投影的稳定比较。 */
function stableStringify(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') return Number.isFinite(value) ? JSON.stringify(value) : 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (Array.isArray(value)) {
    return `[${value.map(item => stableStringify(item)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).filter(key => record[key] !== undefined).sort();
    return `{${keys.map(key => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(',')}}`;
  }
  return 'null';
}

function makeIdentity(snapshot: StageTrialSceneSnapshot, sessionId: string, workspaceKey: string): BoundIdentity {
  const trialBinding: StageTrialBindingIdentity = {
    trialTaskId: snapshot.trialTaskId,
    projectDir: snapshot.projectDir,
    sourceContinuationId: snapshot.sourceContinuationId,
    versionId: snapshot.versionId,
    previewId: snapshot.previewId,
    draftId: snapshot.draftId,
    reviewId: snapshot.reviewId,
    textSha256: snapshot.textSha256,
  };
  return {
    kind: 'stage-trial-bind',
    sessionId,
    workspaceKey,
    registered: false,
    opening: false,
    projectId: snapshot.projectId,
    branchId: snapshot.branchId,
    predecessor: {
      chapterId: snapshot.predecessor.chapterId,
      revisionId: snapshot.predecessor.revisionId,
      order: snapshot.predecessor.order,
    },
    trialBinding,
  };
}

interface BoundIdentity extends Omit<StageSceneIdentity, 'sceneId'> {
  readonly kind: 'stage-trial-bind';
  readonly projectId: string;
  readonly branchId: string;
  readonly predecessor: { readonly chapterId: string; readonly revisionId: string; readonly order: number };
  readonly trialBinding: StageTrialBindingIdentity;
}

interface LoadedBinding {
  readonly snapshot: StageTrialSceneSnapshot;
  readonly identity: BoundIdentity;
}

/**
 * 调用原 readStageTrialSceneSnapshot 一次并核清快照形状；任何原服务失败、异常、缺键或
 * 名单/目录/版本材料不一致都返回 undefined，由顶层投影为 binding。
 */
async function loadBinding(runtime: Runtime, params: Params): Promise<LoadedBinding | undefined> {
  try {
    const read: unknown = await runtime.service.readStageTrialSceneSnapshot(runtime.ctx, {
      projectDir: params.projectDir,
      trialTaskId: params.trialTaskId,
      actors: [...params.actors],
    });
    if (!isPlainRecord(read) || read.ok !== true || !Object.hasOwn(read, 'snapshot')) return undefined;
    const snapshot = parseStageTrialSceneSnapshotExpected(read.snapshot);
    if (snapshot === undefined) return undefined;

    const normalizedSnapshotDir = normalizeProjectDir(snapshot.projectDir);
    if (!normalizedSnapshotDir.ok || normalizedSnapshotDir.path !== snapshot.projectDir
      || snapshot.projectDir !== params.projectDir) return undefined;
    if (snapshot.trialTaskId !== params.trialTaskId) return undefined;
    if (snapshot.predecessor.order < 1) return undefined;
    if (!isRevisionId(snapshot.textSha256) || !isRevisionId(snapshot.bindingDigest)
      || !isRevisionId(snapshot.speechDigest)) return undefined;
    if (snapshot.speechStatus !== 'recorded' && snapshot.speechStatus !== 'cancelled') return undefined;

    // 快照只覆盖本次请求的名单：不多不少，且每个键与本人材料一致。
    if (Object.keys(snapshot.actors).length !== params.actors.length) return undefined;
    for (const actor of params.actors) {
      if (!Object.hasOwn(snapshot.actors, actor)) return undefined;
      const material = snapshot.actors[actor];
      if (material === undefined || material.actor !== actor) return undefined;
    }

    const identity = makeIdentity(snapshot, runtime.sessionId, runtime.workspaceKey);
    const check = validateSceneIdentity({ ...identity, sceneId: 'bound-rehearsal-probe' });
    if (check.ok !== true) return undefined;

    return {
      snapshot: deepFreeze(snapshot),
      identity: deepFreeze(identity),
    };
  } catch {
    return undefined;
  }
}

/** 逐人材料模板的冻结副本；只含本人一侧的旧说听/动作，不含任何外部引用。 */
function copyMaterial(material: StageTrialSceneActorMaterial, actor: string): StageTrialSceneActorMaterial {
  const said = material.said.map(item => ({ text: item.text }));
  const heard = material.heard.map(item => ({
    channel: item.channel,
    fragment: item.fragment,
    ...(item.recognizedFrom === undefined ? {} : { recognizedFrom: item.recognizedFrom }),
  }));
  let priorActions: TrialActionsProjection | undefined;
  if (material.priorActions !== undefined) {
    priorActions = {
      did: material.priorActions.did.map(item => ({ text: item.text })),
      saw: material.priorActions.saw.map(item => ({
        fragment: item.fragment,
        ...(item.recognizedFrom === undefined ? {} : { recognizedFrom: item.recognizedFrom }),
      })),
    };
  }
  return deepFreeze({
    actor,
    said,
    heard,
    duplicateHolder: material.duplicateHolder,
    ...(priorActions === undefined ? {} : { priorActions }),
  });
}

/**
 * 读取并核对选中人物的旧经历：显式项目/支线/前章、原索引唯一原始记录、真实章节摘要、
 * queryActorKnowledge 角色视图与 C 的窄投影。任何一处不成立返回 undefined，绝不退回空材料。
 * 只在准备与复核时调用，materials.load 不调用本函数。
 */
async function loadSelected(
  runtime: Runtime,
  snapshot: StageTrialSceneSnapshot,
  pick: { readonly actor: string; readonly knowledgeId: string },
): Promise<SelectedLoad | undefined> {
  try {
    const projectDir = snapshot.projectDir;

    // 1) 读原索引（只用原路径函数与 ctx.workspace.readText）。
    const indexRead = await runtime.workspace.readText(joinPath(projectDir, indexPath()));
    if (!indexRead.ok || typeof indexRead.text !== 'string') return undefined;
    let rawIndex: unknown;
    try {
      rawIndex = JSON.parse(indexRead.text) as unknown;
    } catch {
      return undefined;
    }
    if (!isPlainRecord(rawIndex)) return undefined;
    const parsedIndex = parseProjectIndex(rawIndex);
    if (!parsedIndex.ok) return undefined;
    const index = parsedIndex.index;

    // 2) 核准项目、显式支线、前章三项。
    if (index.projectId !== snapshot.projectId) return undefined;
    if (!index.branches.some(branch => branch.id === snapshot.branchId)) return undefined;
    const predecessor = index.chapters.find(chapter => chapter.id === snapshot.predecessor.chapterId);
    if (predecessor === undefined
      || predecessor.branchId !== snapshot.branchId
      || predecessor.order !== snapshot.predecessor.order
      || predecessor.revisionId !== snapshot.predecessor.revisionId) return undefined;

    // 3) 索引全表按 knowledgeId 只允许一条原始记录；跨支同号也不取（A 比 C 更保守）。
    const rawRecords = rawIndex.knowledgeRecords;
    if (!Array.isArray(rawRecords)) return undefined;
    if (index.knowledgeRecords.length !== rawRecords.length) return undefined;
    let targetIndex = -1;
    for (let index = 0; index < rawRecords.length; index += 1) {
      if (!Object.hasOwn(rawRecords, index)) return undefined;
      const rawRecord: unknown = rawRecords[index];
      if (!isPlainRecord(rawRecord)) return undefined;
      const rawKnowledgeId = rawRecord.knowledgeId;
      if (typeof rawKnowledgeId !== 'string') return undefined;
      // 任何 trim 后才等于目标号的原始值都按修复/冲突拒绝；精确重复同样拒绝。
      if (rawKnowledgeId.trim() === pick.knowledgeId) {
        if (rawKnowledgeId !== pick.knowledgeId || targetIndex !== -1) return undefined;
        targetIndex = index;
      }
    }
    if (targetIndex < 0) return undefined;
    const rawRecord = rawRecords[targetIndex];
    const parsedRecord = index.knowledgeRecords[targetIndex];
    if (!isPlainRecord(rawRecord) || parsedRecord === undefined) return undefined;

    // 4) 原始编号、holder、branch 与解析后相合；不借解析器裁边换人/换号。
    if (!isCleanName(rawRecord.recordId) || rawRecord.recordId !== parsedRecord.recordId) return undefined;
    if (!isCleanName(rawRecord.knowledgeId)
      || rawRecord.knowledgeId !== pick.knowledgeId
      || rawRecord.knowledgeId !== parsedRecord.knowledgeId) return undefined;
    if (!isCleanName(rawRecord.holder)
      || rawRecord.holder !== pick.actor
      || rawRecord.holder !== parsedRecord.holder) return undefined;
    if (!isCleanName(rawRecord.branchId)
      || rawRecord.branchId !== snapshot.branchId
      || rawRecord.branchId !== parsedRecord.branchId) return undefined;
    if (rawRecord.acquisition !== parsedRecord.acquisition
      || rawRecord.belief !== parsedRecord.belief
      || rawRecord.memory !== parsedRecord.memory) return undefined;

    // 5) 原样本人的感知片段与依据；原始字段不得靠 trim 修复。
    if (!Object.hasOwn(rawRecord, 'perceivedText')) return undefined;
    const rawPerceived = rawRecord.perceivedText;
    if (typeof rawPerceived !== 'string'
      || rawPerceived.length === 0
      || rawPerceived.trim() !== rawPerceived
      || rawPerceived.length > MAX_PERCEIVED_TEXT
      || rawPerceived !== parsedRecord.perceivedText) return undefined;
    if (!Object.hasOwn(rawRecord, 'basis')) return undefined;
    const rawBasis = rawRecord.basis;
    if (!isPlainRecord(rawBasis)) return undefined;
    if (!isCleanName(rawBasis.chapterId)
      || !isRevisionId(rawBasis.revisionId)
      || typeof rawBasis.quote !== 'string'
      || rawBasis.quote.length === 0
      || rawBasis.quote.trim() !== rawBasis.quote) return undefined;
    if (rawBasis.chapterId !== parsedRecord.basis.chapterId
      || rawBasis.revisionId !== parsedRecord.basis.revisionId
      || rawBasis.quote !== parsedRecord.basis.quote) return undefined;
    if (rawBasis.chapterId === '@draft' || !rawBasis.quote.includes(rawPerceived)) return undefined;

    // 初始记录不允许带 previousRecordId；更新/孤链在 C 也会 ineligible，A 这里先按原始形状拒绝。
    if (Object.hasOwn(rawRecord, 'previousRecordId') && rawRecord.previousRecordId !== undefined) return undefined;

    // 6) 只复核这一条亲历的依据章。C 的 256 章上限针对传入的切片，不是作品总章数。
    // 前章仍由绑定与角色视图各自校验；另一章没有参与这次选材，不能据它决定本次是否可用。
    const chapter = index.chapters.find(item => item.id === rawBasis.chapterId);
    if (chapter === undefined || chapter.branchId !== snapshot.branchId
      || chapter.order > snapshot.predecessor.order || chapter.revisionId !== rawBasis.revisionId) return undefined;
    const normalizedFile = normalizeRelativePath(chapter.file);
    if (!normalizedFile.ok || normalizedFile.path !== chapter.file) return undefined;
    const chapterRead = await runtime.workspace.readText(joinPath(projectDir, normalizedFile.path));
    if (!chapterRead.ok || typeof chapterRead.text !== 'string') return undefined;
    const lfText = chapterRead.text.replace(/\r\n?/gu, '\n');
    const actualSha256 = await runtime.hasher.sha256(lfText);
    if (!isRevisionId(actualSha256) || actualSha256 !== chapter.revisionId) return undefined;

    // 7) 原 queryActorKnowledge 单查本人；只传快照支线任务号、已核目录与 holder。
    const queryRaw: unknown = await runtime.service.queryActorKnowledge(runtime.ctx, {
      projectDir,
      continuationId: snapshot.sourceContinuationId,
      holder: pick.actor,
    });
    if (!isPlainRecord(queryRaw) || queryRaw.ok !== true) return undefined;
    if (queryRaw.kind !== 'character-knowledge' || queryRaw.view !== 'character') return undefined;
    if (queryRaw.projectDir !== projectDir || queryRaw.holder !== pick.actor) return undefined;
    if (queryRaw.truncated !== false) return undefined;

    const continuation = queryRaw.continuation;
    if (!isPlainRecord(continuation)
      || continuation.continuationId !== snapshot.sourceContinuationId
      || continuation.branchId !== snapshot.branchId
      || continuation.predecessorStatus !== 'valid') return undefined;
    const queryPredecessor = continuation.predecessor;
    if (!isPlainRecord(queryPredecessor)
      || queryPredecessor.chapterId !== snapshot.predecessor.chapterId
      || queryPredecessor.revisionId !== snapshot.predecessor.revisionId
      || queryPredecessor.order !== snapshot.predecessor.order) return undefined;

    const queryKnowledge = queryRaw.knowledge;
    if (!Array.isArray(queryKnowledge)) return undefined;
    let targetRow: PlainRecord | undefined;
    for (const row of queryKnowledge) {
      if (!isPlainRecord(row)) return undefined;
      if (row.knowledgeId !== pick.knowledgeId) continue;
      if (row.holder !== pick.actor || targetRow !== undefined) return undefined;
      targetRow = row;
    }
    if (targetRow === undefined) return undefined;

    // 8) 目标行必须未截断可用：无 withheld、无 updatedAt、同人唯一行、acquiredAt 已核实。
    if (Object.hasOwn(targetRow, 'withheld') || Object.hasOwn(targetRow, 'updatedAt')) return undefined;
    if (targetRow.acquisition !== 'witnessed' || targetRow.memory !== 'remembers') return undefined;
    const rawBelief = targetRow.belief;
    if (!isBelief(rawBelief) || targetRow.perceivedText !== rawPerceived) return undefined;
    const acquiredAt = targetRow.acquiredAt;
    if (!isPlainRecord(acquiredAt)) return undefined;
    if (acquiredAt.chapterId !== chapter.id
      || acquiredAt.chapterId !== rawBasis.chapterId
      || acquiredAt.chapterOrder !== chapter.order
      || acquiredAt.revisionId !== chapter.revisionId
      || acquiredAt.revisionMatches !== true
      || acquiredAt.sourceStatus !== 'verified'
      || acquiredAt.stale !== false) return undefined;
    const belief: KnowledgeBelief = rawBelief;

    // 9) 只给 C 已定位的原始记录与所需章；不传整个角色视图、content、索引、topic 或原文。
    let cResult: unknown;
    try {
      cResult = selectWitnessMemory({
        expectedVersionId: snapshot.versionId,
        versionId: snapshot.versionId,
        branchId: snapshot.branchId,
        actor: pick.actor,
        knowledgeId: pick.knowledgeId,
        chapters: [{ chapterId: chapter.id, revisionId: chapter.revisionId, text: lfText }],
        records: [cloneJson(rawRecord)],
      });
    } catch {
      return undefined;
    }
    if (!isPlainRecord(cResult) || cResult.ok !== true) return undefined;
    const selectedItems = cResult.knowledge;
    if (!Array.isArray(selectedItems) || selectedItems.length !== 1) return undefined;
    const selectedItem = selectedItems[0];
    if (!isPlainRecord(selectedItem)
      || selectedItem.text !== rawPerceived
      || selectedItem.acquisition !== 'witnessed'
      || selectedItem.memory !== 'remembers'
      || selectedItem.belief !== belief) return undefined;
    if (selectedItem.acquisition !== targetRow.acquisition || selectedItem.memory !== targetRow.memory) return undefined;

    const knowledge: WitnessMemoryItem = {
      text: rawPerceived,
      acquisition: 'witnessed',
      belief,
      memory: 'remembers',
    };

    // 10) 稳定指纹只覆盖本次选择的身份、章、依据、实体记录与投影；无关记录变化不进入比较。
    const fingerprint = stableStringify({
      v: 1,
      snapshot: {
        trialTaskId: snapshot.trialTaskId,
        projectDir: snapshot.projectDir,
        projectId: snapshot.projectId,
        branchId: snapshot.branchId,
        predecessor: {
          chapterId: snapshot.predecessor.chapterId,
          revisionId: snapshot.predecessor.revisionId,
          order: snapshot.predecessor.order,
        },
        sourceContinuationId: snapshot.sourceContinuationId,
        versionId: snapshot.versionId,
        previewId: snapshot.previewId,
        draftId: snapshot.draftId,
        reviewId: snapshot.reviewId,
        textSha256: snapshot.textSha256,
      },
      pick: { actor: pick.actor, knowledgeId: pick.knowledgeId },
      rawRecord: cloneJson(rawRecord),
      targetChapter: {
        chapterId: chapter.id,
        order: chapter.order,
        revisionId: chapter.revisionId,
        file: normalizedFile.path,
        actualSha256,
      },
      basis: {
        chapterId: rawBasis.chapterId,
        revisionId: rawBasis.revisionId,
        quote: rawBasis.quote,
      },
      queryProjection: {
        holder: targetRow.holder,
        knowledgeId: targetRow.knowledgeId,
        perceivedText: targetRow.perceivedText,
        acquisition: targetRow.acquisition,
        belief: targetRow.belief,
        memory: targetRow.memory,
        acquiredAt: {
          chapterId: acquiredAt.chapterId,
          chapterOrder: acquiredAt.chapterOrder,
          revisionId: acquiredAt.revisionId,
        },
      },
      selection: {
        text: knowledge.text,
        acquisition: knowledge.acquisition,
        belief: knowledge.belief,
        memory: knowledge.memory,
      },
    });

    return { fingerprint, knowledge };
  } catch {
    return undefined;
  }
}

/** 两个端口共用的场景身份与名单核对；任何字段缺失/不同/撤回/非绑定都拒绝。 */
function sceneMatches(scene: unknown, expected: ExpectedScene): scene is StageScene {
  try {
    if (!isPlainRecord(scene)) return false;
    if (scene.kind !== 'stage-trial-bind' || scene.registered !== false || scene.opening !== false) return false;
    // 绑定身份只允许活跃的首拍，不能拿错代次或缺场号的记录复用材料。
    if (!isCleanName(scene.sceneId) || scene.beat !== 1 || scene.epoch !== 1) return false;
    if (scene.withdrawn !== false || scene.continuationId !== undefined) return false;
    if (scene.sessionId !== expected.sessionId || scene.workspaceKey !== expected.workspaceKey) return false;
    if (scene.projectId !== expected.projectId || scene.branchId !== expected.branchId) return false;
    const predecessor = scene.predecessor;
    if (!isPlainRecord(predecessor)
      || predecessor.chapterId !== expected.predecessor.chapterId
      || predecessor.revisionId !== expected.predecessor.revisionId
      || predecessor.order !== expected.predecessor.order) return false;

    const binding = scene.trialBinding;
    if (!isPlainRecord(binding)) return false;
    const bindingKeys = Reflect.ownKeys(binding);
    if (bindingKeys.length !== 8) return false;
    for (const key of ['trialTaskId', 'projectDir', 'sourceContinuationId', 'versionId',
      'previewId', 'draftId', 'reviewId', 'textSha256'] as const) {
      if (!Object.hasOwn(binding, key) || binding[key] !== expected.binding[key]) return false;
    }

    const participants = scene.participants;
    if (!Array.isArray(participants) || participants.length !== expected.actors.length) return false;
    const seen = new Set<string>();
    for (const participant of participants) {
      if (!isPlainRecord(participant)) return false;
      const holder = participant.holder;
      if (typeof holder !== 'string' || !expected.actorSet.has(holder) || seen.has(holder)) return false;
      seen.add(holder);
    }
    return seen.size === expected.actorSet.size;
  } catch {
    return false;
  }
}

/**
 * 在真实绑定首拍上准备一次可复核试演。
 *
 * 无 pick：只读原绑定快照一次，构造与 047 绑定场相同的身份、旧说听/动作与空知识/关系材料；
 * 有 pick：额外按原服务、索引、真实哈希与 C 的窄投影核对本人一条有据旧经历，成功后只让本人
 * 多出这一条记忆。复核端口每次先走原 recheck，再重核选中旧经历并按稳定指纹比较。
 *
 * @param deps 只读依赖：原 WritingService 三个读口与真实 HasherPort。
 * @param ctx 原 CallContext；会话 ID 与工作区标识取自此，传给原服务的目录/任务/稿号均已校验。
 * @param input 未知形状入参；只接受 trialTaskId、actors、可选 projectDir 与可选 pick。
 * @returns 成功 `{ok:true,identity,materials,verifyScene}`；失败仅 `{ok:false,code}`。
 */
export async function prepareBoundRehearsal(
  deps: BoundRehearsalDeps,
  ctx: CallContext,
  input: unknown,
): Promise<BoundRehearsalResult> {
  // 1) 入参、依赖与 ctx 全部同步校验复制；坏输入不触碰服务/文件。
  let params: Params | undefined;
  try {
    params = readParams(input);
  } catch {
    return failure('invalid');
  }
  if (params === undefined) return failure('invalid');
  const runtime = captureRuntime(deps, ctx);
  if (runtime === undefined) return failure('invalid');

  // 2) 原 readStageTrialSceneSnapshot 只调一次；任一绑定/快照门槛失败均为 binding。
  const loaded = await loadBinding(runtime, params);
  if (loaded === undefined) return failure('binding');
  const { snapshot } = loaded;

  // 3) 只在显式 pick 时进入新路径；未选择时不查所知、不读章节。
  let selectedFingerprint: string | undefined;
  let selectedKnowledge: WitnessMemoryItem | undefined;
  if (params.pick !== undefined) {
    const selected = await loadSelected(runtime, snapshot, params.pick);
    if (selected === undefined) return failure('memory');
    selectedFingerprint = selected.fingerprint;
    selectedKnowledge = selected.knowledge;
  }
  const pick = params.pick;

  // 4) 逐人材料模板只从已核快照复制；各自独立、冻结，绝不透传快照对象。
  const materialsByActor = new Map<string, StageTrialSceneActorMaterial>();
  for (const actor of params.actors) {
    const material = snapshot.actors[actor];
    if (material === undefined) return failure('binding');
    materialsByActor.set(actor, copyMaterial(material, actor));
  }

  const pickInternal = pick === undefined ? undefined : deepFreeze({ ...pick });
  const expected: ExpectedScene = {
    sessionId: runtime.sessionId,
    workspaceKey: runtime.workspaceKey,
    projectId: snapshot.projectId,
    branchId: snapshot.branchId,
    predecessor: {
      chapterId: snapshot.predecessor.chapterId,
      revisionId: snapshot.predecessor.revisionId,
      order: snapshot.predecessor.order,
    },
    binding: deepFreeze({ ...loaded.identity.trialBinding }),
    actors: [...params.actors],
    actorSet: new Set(params.actors),
  };

  const materials: ActorMaterialPort = {
    async load(input) {
      try {
        if (!isPlainRecord(input)) return stale();
        if (!sceneMatches(input.scene, expected)) return stale();
        const actor = input.actor;
        if (typeof actor !== 'string' || !expected.actorSet.has(actor)) return stale();
        const material = materialsByActor.get(actor);
        if (material === undefined || material.duplicateHolder) return stale();
        if (pickInternal !== undefined && pickInternal.actor === actor && selectedKnowledge === undefined) return stale();

        const knowledge: ActorKnowledgeInput[] = pickInternal !== undefined
          && pickInternal.actor === actor
          && selectedKnowledge !== undefined
          ? [{
            text: selectedKnowledge.text,
            acquisition: selectedKnowledge.acquisition,
            belief: selectedKnowledge.belief,
            memory: selectedKnowledge.memory,
          }]
          : [];
        let priorActions: TrialActionsProjection | undefined;
        if (material.priorActions !== undefined) {
          priorActions = {
            did: material.priorActions.did.map(item => ({ text: item.text })),
            saw: material.priorActions.saw.map(item => ({
              fragment: item.fragment,
              ...(item.recognizedFrom === undefined ? {} : { recognizedFrom: item.recognizedFrom }),
            })),
          };
        }
        return {
          ok: true,
          knowledge,
          relationships: [],
          priorScene: {
            said: material.said.map(item => ({ text: item.text })),
            heard: material.heard.map(item => ({
              channel: item.channel,
              fragment: item.fragment,
              ...(item.recognizedFrom === undefined ? {} : { recognizedFrom: item.recognizedFrom }),
            })),
          },
          ...(priorActions === undefined ? {} : { priorActions }),
        };
      } catch {
        return stale();
      }
    },
  };

  const verifyScene: BoundRehearsalVerifyScene = async (scene, currentCtx) => {
    try {
      if (!sceneMatches(scene, expected)) return stale();
      let checkRuntime = runtime;
      if (currentCtx !== undefined) {
        // 新选择/新调度只按当次调用重新固定 ctx；会话或工作区根不符即整份待核。
        const captured = captureRuntime({ service: runtime.service, hasher: runtime.hasher }, currentCtx);
        if (captured === undefined
          || captured.sessionId !== runtime.sessionId
          || captured.workspaceKey !== runtime.workspaceKey) return stale();
        checkRuntime = captured;
      }
      const rechecked: unknown = await checkRuntime.service.recheckStageTrialSceneSnapshot(checkRuntime.ctx, {
        projectDir: snapshot.projectDir,
        expected: snapshot,
      });
      if (!isPlainRecord(rechecked) || rechecked.ok !== true) return stale();
      if (pickInternal !== undefined) {
        const again = await loadSelected(checkRuntime, snapshot, pickInternal);
        if (again === undefined || selectedFingerprint === undefined || again.fingerprint !== selectedFingerprint) {
          return stale();
        }
      }
      return { ok: true };
    } catch {
      return stale();
    }
  };

  // 返回一份全新身份对象；内部 expected 与快照保持独立，外部改动不会改变端口核验依据。
  return {
    ok: true,
    identity: makeIdentity(snapshot, runtime.sessionId, runtime.workspaceKey),
    materials,
    verifyScene,
  };
}
