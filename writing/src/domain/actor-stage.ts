/**
 * F5 同场接戏：一拍内的人物候选、主写手选用、下一拍按实际感知传递，以及撤换。
 *
 * 纯函数层：不读文件、不调模型、不感知宿主。
 *
 * 规则：
 * - 每个被唤醒的人物只交一项候选：发言、可见动作、主动提出的另一种走法，或沉默；
 * - 主写手选用之后才算进入这一版；未选反应、私下顾虑和沉默内容都不往下传；
 * - 下一拍只传「被选用」「确实可感知」的连续片段；传话不等于送达，想做不等于办成；
 * - 撤换或前进后，上一拍的候选与迟到回执一律无效；失败、超时、取消不当作沉默。
 */

import type { ActorOwnOutward, ActorPerception } from './actor-context.js';
import { STAGE_TRIAL_BIND_ID_PATTERN } from './stage-trial-bind.js';

/** 这一拍是否要唤醒此人。 */
export type ActorFeedback = 'now' | 'later' | 'none';

/** 一个人物能交回的候选种类。 */
export type ActorOutcome = 'speak' | 'act' | 'propose' | 'silent';

/** 一拍里每位人物的处理状态；失败与沉默严格分开；未核回包单独成行。 */
export type ActorDispatchStatus = 'candidate' | 'silent' | 'timeout' | 'cancelled' | 'failed' | 'unavailable' | 'missing_material' | 'unverified';

/** 现场一位人物。 */
export interface StageParticipant {
  readonly holder: string;
  readonly feedback: ActorFeedback;
  /** 此人自己知道的当下位置或正在做的事。 */
  readonly position?: string;
  /**
   * 谁看得见此人；省略表示在场者都看得见。名单里没有的人不会拿到这个姓名。
   * 用于暗处旁听、屏后、蒙面等「在场但不被某人察觉」的情形。
   */
  readonly visibleTo?: readonly string[];
}

/** 一个方向上的物理可见/可闻上限。 */
export type StageReachHearing = 'none' | 'partial' | 'clear';

export interface StageReach {
  readonly from: string;
  readonly to: string;
  readonly sight: boolean;
  readonly hearing: StageReachHearing;
}

/** 开一场时由主写手给出的材料。 */
export interface StageSceneInput {
  readonly location: string;
  readonly viewpoint?: string;
  readonly participants: readonly StageParticipant[];
  /** 本拍之前已经发生、本人可能感知到的片段。 */
  readonly perceptions?: readonly ActorPerception[];
  /** 仅 stage：这一场从发出者到接收者的有向物理上限；缺省/[] 沿用旧协议。 */
  readonly reach?: readonly StageReach[];
  /** 主写手仍待决定的事；只留在写手一侧，不发演员。 */
  readonly unresolved?: readonly string[];
}

/** 场景身份的三种来源：普通续写、未登记首章、经过服务核验的试读绑定首拍。 */
export type StageSceneKind = 'continuation' | 'opening' | 'stage-trial-bind';

/**
 * 试读绑定首拍的身份材料：由应用层从已核验的绑定文件、来源与选卡给出，写手不能自填。
 * 只用于在缓存键、场景视图与复核中区分「绑定试读」与正式续写/首章。
 */
export interface StageTrialBindingIdentity {
  readonly trialTaskId: string;
  readonly projectDir: string;
  readonly sourceContinuationId: string;
  readonly versionId: string;
  readonly previewId: string;
  readonly draftId: string;
  readonly reviewId: string;
  readonly textSha256: string;
}

/** 程序里的场景身份；由应用层在核验 continuation 后绑定。 */
export interface StageSceneIdentity {
  readonly sceneId: string;
  readonly sessionId: string;
  readonly workspaceKey: string;
  readonly registered: boolean;
  readonly opening: boolean;
  /** 可选：缺省等同旧身份；绑定试读必须是 'stage-trial-bind'。 */
  readonly kind?: StageSceneKind;
  /** 仅第三种身份：试读绑定与版本材料；普通/首章不得夹带。 */
  readonly trialBinding?: StageTrialBindingIdentity;
  readonly projectId?: string;
  readonly branchId?: string;
  readonly continuationId?: string;
  readonly predecessor?: {
    readonly chapterId: string;
    readonly revisionId: string;
    readonly order: number;
  };
}

/** 一场戏的当前状态。 */
export interface StageScene extends StageSceneIdentity {
  readonly location: string;
  readonly viewpoint?: string;
  readonly participants: readonly StageParticipant[];
  readonly perceptions: readonly ActorPerception[];
  /** 仅 stage 有向物理上限；缺省/[] 是旧协议。 */
  readonly reach?: readonly StageReach[];
  /** 本人此前已用于转送的外显言行，按拍次顺序；只给本人材料用。 */
  readonly ownOutward?: readonly ActorOwnOutward[];
  readonly unresolved: readonly string[];
  /** 当前拍次；从 1 开始。 */
  readonly beat: number;
  /** 每次前进或撤换都递增；旧拍的回执凭它失效。 */
  readonly epoch: number;
  readonly withdrawn: boolean;
  readonly createdAt: string;
}

/** 一个已经被主写手选用的候选。 */
export interface ActorCandidate {
  readonly candidateId: string;
  readonly actor: string;
  readonly outcome: ActorOutcome;
  readonly text: string;
  /** 仅 stage speak：同刻本人外显动作；只有一个候选 ID，随整项选用/转送。 */
  readonly actionText?: string;
  /** 只给主写手的私下顾虑；不进下一拍，不进正文。 */
  readonly privateNote?: string;
}

/** 一位演员在一次调用后的结果。 */
export interface ActorDispatchRow {
  readonly actor: string;
  readonly status: ActorDispatchStatus;
  readonly candidate?: ActorCandidate;
  /** 失败、超时、取消、未核或缺料的原因；不当作沉默。 */
  readonly code?: string;
  readonly message?: string;
  /** 仅缺料行：材料端口给出的具体原因码（如绑定场说听冲突）；只作安全摘要保留。 */
  readonly materialCode?: string;
}

/** 一拍的记录。 */
export interface ActorBeat {
  readonly sceneId: string;
  readonly beat: number;
  readonly epoch: number;
  readonly createdAt: string;
  readonly rows: readonly ActorDispatchRow[];
  /** 已被主写手选用的候选 ID；下一拍只认这些。 */
  readonly selected: readonly string[];
  readonly withdrawn: boolean;
}

/** 下一拍要投递的一条感知。 */
export interface StageDelivery {
  /** 已被选用的候选，从它转送。 */
  readonly fromCandidateId: string;
  /** 谁实际感知到。 */
  readonly toHolder: string;
  /** 本人在那一条里实际接触到的连续片段。 */
  readonly fragment: string;
  /** 为什么能感知到；在场不等于听清。 */
  readonly basis: string;
  /** 看见还是听见；省略时按候选种类推断：动作=看见，话语=听见。 */
  readonly channel?: 'saw' | 'heard' | 'half_heard' | 'told' | 'inferred';
  /** 本人明确认出的现场来源；只有直接听到/看见且明确认出时才有。 */
  readonly recognizedFrom?: string;
}

/** 下一拍的可选发言裁切：只限已选用且实际转送的发言。 */
export interface StageSpokenCutInput {
  readonly fromCandidateId: string;
  readonly spoken: string;
}

/** 场景校验失败。 */
export interface StageFailure {
  readonly ok: false;
  readonly code: string;
  readonly message: string;
  readonly [key: string]: unknown;
}

function label(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max && value.trim() === value
    && !/[\p{Cc}\u2028\u2029]/u.test(value);
}

function freeText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max
    && !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u2028\u2029]/u.test(value);
}

/** 候选输出结构校验：不合格就是失败，不能当成沉默。 */
export type ActorOutputValidation =
  | { readonly ok: true; readonly outcome: ActorOutcome; readonly text: string; readonly actionText?: string; readonly privateNote?: string }
  | StageFailure;

/**
 * 校验演员交回的 structured output。
 * @param value 演员返回的结构化值。
 * @param allowActionText 是否允许 stage speak 携带同刻动作；普通入口由调度器传 false。
 */
export function validateActorOutput(value: unknown, allowActionText = true): ActorOutputValidation {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { ok: false, code: 'actor_output_invalid', message: '人物没有交回结构化候选' };
  }
  const record = value as Record<string, unknown>;
  const outcome = record.outcome;
  if (outcome !== 'speak' && outcome !== 'act' && outcome !== 'propose' && outcome !== 'silent') {
    return { ok: false, code: 'actor_output_invalid', message: '人物候选必须是 speak/act/propose/silent' };
  }
  const text = record.text;
  const rawAction = record.actionText;
  if (rawAction !== undefined && rawAction !== '' && typeof rawAction !== 'string') {
    return { ok: false, code: 'actor_output_invalid', message: 'actionText 必须是字符串；同刻动作用它，不要塞进 text 或其它类型' };
  }
  const actionText = rawAction === undefined || rawAction === '' ? undefined : rawAction;
  if (outcome === 'silent') {
    if (text !== '' && text !== undefined) {
      return { ok: false, code: 'actor_output_invalid', message: '沉默不带台词；不要把想说的话塞进沉默' };
    }
    if (actionText !== undefined) {
      return { ok: false, code: 'actor_output_invalid', message: '沉默不带动作；想动就交 act' };
    }
    const note = record.privateNote;
    // 精确空串等同未提供；纯空白、超长、控制字符或非字符串仍按原 freeText(400) 拒绝。
    if (note !== undefined && note !== '' && (typeof note !== 'string' || !freeText(note, 400))) {
      return { ok: false, code: 'actor_output_invalid', message: '私下顾虑只能是短句' };
    }
    return {
      ok: true,
      outcome,
      text: '',
      ...(typeof note === 'string' && note !== '' ? { privateNote: note } : {}),
    };
  }
  if (!freeText(text, 600)) {
    return { ok: false, code: 'actor_output_invalid', message: '发言、动作或另一种走法都要有实际内容' };
  }
  if (actionText !== undefined) {
    if (!allowActionText) {
      return { ok: false, code: 'actor_output_invalid', message: '当前模式不支持同刻动作 actionText' };
    }
    if (outcome !== 'speak') {
      return { ok: false, code: 'actor_output_invalid', message: '只有 speak 可以用 actionText 另交同刻动作；act 请用 text' };
    }
    if (!freeText(actionText, 600)) {
      return { ok: false, code: 'actor_output_invalid', message: '同刻动作 actionText 只能是 600 字内的实际外显动作' };
    }
  }
  const note = record.privateNote;
  if (note !== undefined && (!(typeof note === 'string') || note.length > 400)) {
    return { ok: false, code: 'actor_output_invalid', message: '私下顾虑只能是短句' };
  }
  return {
    ok: true,
    outcome,
    text,
    ...(actionText === undefined ? {} : { actionText }),
    ...(note === undefined || note === '' ? {} : { privateNote: note }),
  };
}

/**
 * 场景身份自检：登记作品必须带真实接点；未登记首章不能冒充已登记前章。
 * @param identity 由应用层核验后给的身份。
 */
function validateRecognizedFrom(
  participants: readonly StageParticipant[],
  recipient: string,
  channel: string,
  raw: unknown,
): { readonly ok: true; readonly value?: string } | { readonly ok: false; readonly message: string } {
  if (raw === undefined || raw === '') return { ok: true };
  if (typeof raw !== 'string') return { ok: false, message: 'recognizedFrom 必须是字符串' };
  if (channel !== 'saw' && channel !== 'heard') {
    return { ok: false, message: '只有直接听到或看见（saw/heard）才能填写 recognizedFrom' };
  }
  if (raw === recipient) return { ok: false, message: 'recognizedFrom 不能是接收者本人' };
  const source = participants.find(participant => participant.holder === raw);
  if (source === undefined) return { ok: false, message: `recognizedFrom 必须是场内另一人的精确姓名：${raw}` };
  if (source.visibleTo !== undefined && !source.visibleTo.includes(recipient)) {
    return { ok: false, message: `${recipient} 按 visibleTo 看不见 ${raw}，不能写成认出来源` };
  }
  return { ok: true, value: raw };
}

/**
 * 绑定场开场认源的物理上限：按 recognizedFrom → holder 的有向 reach 校验。
 * heard 必须该向行存在且 hearing='clear'；saw 必须该向行存在且 sight=true（visibleTo 仍由 validateRecognizedFrom 把关）。
 * 仅在绑定身份且 reach 非空时调用；缺省/空 reach、匿名/无来源重听与非绑定身份保持旧行为。
 */
function validateBoundOpeningReach(
  reach: readonly StageReach[],
  recipient: string,
  channel: 'heard' | 'saw',
  source: string,
): { readonly ok: true } | { readonly ok: false; readonly message: string } {
  const row = reach.find(item => item.from === source && item.to === recipient);
  if (channel === 'heard' && row?.hearing !== 'clear') {
    return { ok: false, message: '本场 reach 下，该来源到接收者的方向不能完整听见，不能按 heard 填写 recognizedFrom' };
  }
  if (channel === 'saw' && row?.sight !== true) {
    return { ok: false, message: '本场 reach 下，该来源到接收者的方向不能直接看见，不能按 saw 填写 recognizedFrom' };
  }
  return { ok: true };
}

/**
 * 某人是否能看见另一人：原 visibleTo 仍限制姓名，再用本场 reach 的 sight 方向裁剪。
 * 无 reach 表时保持旧 present 语义（只看 visibleTo）。
 */
export function stageSceneSight(scene: StageScene, from: string, to: string): boolean {
  const source = scene.participants.find(participant => participant.holder === from);
  if (source === undefined) return false;
  if (source.visibleTo !== undefined && !source.visibleTo.includes(to)) return false;
  if (scene.reach === undefined || scene.reach.length === 0) return true;
  return scene.reach.some(row => row.from === from && row.to === to && row.sight);
}
const STAGE_TRIAL_BINDING_KEYS = [
  'trialTaskId', 'projectDir', 'sourceContinuationId', 'versionId', 'previewId', 'draftId', 'reviewId', 'textSha256',
] as const;
const STAGE_TRIAL_BIND_TEXT_SHA256 = /^sha256:[0-9a-f]{64}$/u;
const STAGE_TRIAL_BIND_KIND = 'stage-trial-bind';

/** 试读绑定材料必须八项齐全、无多余字段；绑定号/哈希按既有格式，版本号可长但不得含控制字符。 */
function stageTrialBindingValid(value: unknown): value is StageTrialBindingIdentity {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  if (Object.keys(record).length !== STAGE_TRIAL_BINDING_KEYS.length
    || !STAGE_TRIAL_BINDING_KEYS.every(key => Object.hasOwn(record, key))) return false;
  return typeof record.trialTaskId === 'string' && STAGE_TRIAL_BIND_ID_PATTERN.test(record.trialTaskId)
    && label(record.projectDir, 2048)
    && label(record.sourceContinuationId, 120)
    && label(record.versionId, 8192)
    && label(record.previewId, 200)
    && label(record.draftId, 200)
    && label(record.reviewId, 200)
    && typeof record.textSha256 === 'string' && STAGE_TRIAL_BIND_TEXT_SHA256.test(record.textSha256);
}

/** 是否试读绑定首拍的第三种身份；普通续写、未登记首章与旧身份（无 kind）都返回 false。 */
export function isStageTrialBindScene(identity: Pick<StageSceneIdentity, 'kind'>): boolean {
  return identity.kind === STAGE_TRIAL_BIND_KIND;
}

export function validateSceneIdentity(identity: StageSceneIdentity): StageFailure | { readonly ok: true } {
  const kind = identity.kind;
  if (kind !== undefined && kind !== 'continuation' && kind !== 'opening' && kind !== STAGE_TRIAL_BIND_KIND) {
    return { ok: false, code: 'stage_identity_invalid', message: '场景身份种类只能是 continuation/opening/stage-trial-bind' };
  }
  const binding = identity.trialBinding;
  if (kind === STAGE_TRIAL_BIND_KIND) {
    // 第三种身份：既不是正式续写，也不是未登记首章；不能借用自己的或源续写任务号。
    if (identity.registered !== false || identity.opening !== false) {
      return { ok: false, code: 'stage_identity_conflict', message: '试读绑定首拍既不是已登记作品，也不是首章临时身份；不能混标' };
    }
    if (identity.continuationId !== undefined) {
      return { ok: false, code: 'stage_identity_conflict', message: '试读绑定身份不能自带或借用任务号；源任务号只能放在 trialBinding 里' };
    }
    if (!stageTrialBindingValid(binding)) {
      return { ok: false, code: 'stage_identity_invalid', message: '试读绑定身份缺少完整合法的绑定、版本与选卡材料' };
    }
    const predecessor: unknown = identity.predecessor;
    if (identity.projectId === undefined || identity.branchId === undefined || predecessor === undefined) {
      return { ok: false, code: 'stage_identity_invalid', message: '试读绑定身份必须有真实作品、支线和已核前章；不能只报一个绑定号' };
    }
    if (typeof predecessor !== 'object' || predecessor === null) {
      return { ok: false, code: 'stage_identity_invalid', message: '试读绑定身份的前章不完整' };
    }
    const pred = predecessor as { readonly chapterId?: unknown; readonly revisionId?: unknown; readonly order?: unknown };
    const order = pred.order;
    if (!label(identity.projectId, 120) || !label(identity.branchId, 80)
      || !label(pred.chapterId, 120) || !label(pred.revisionId, 120)
      || typeof order !== 'number' || !Number.isSafeInteger(order) || order < 1) {
      return { ok: false, code: 'stage_identity_invalid', message: '试读绑定身份的作品、支线或前章不完整' };
    }
    return { ok: true };
  }
  if (binding !== undefined) {
    return { ok: false, code: 'stage_identity_conflict', message: '普通身份或首章身份不能夹带试读绑定材料；试读绑定必须明确标为 stage-trial-bind' };
  }
  if (kind === 'continuation' && (!identity.registered || identity.opening)) {
    return { ok: false, code: 'stage_identity_conflict', message: 'continuation 身份必须是已登记续写，不能标成未登记或首章' };
  }
  if (kind === 'opening' && (identity.registered || !identity.opening)) {
    return { ok: false, code: 'stage_identity_conflict', message: 'opening 身份必须是未登记首章，不能标成已登记续写' };
  }
  if (identity.registered) {
    if (identity.opening) return { ok: false, code: 'stage_identity_conflict', message: '已登记作品不能同时标成未登记首章' };
    if (identity.projectId === undefined || identity.branchId === undefined || identity.continuationId === undefined
      || identity.predecessor === undefined) {
      return { ok: false, code: 'stage_identity_unregistered_claim', message: '登记作品必须绑定真实作品、支线、续写任务和已核前章；不能只报一个 ID' };
    }
    if (!label(identity.projectId, 120) || !label(identity.branchId, 80) || !label(identity.continuationId, 80)
      || !label(identity.predecessor.chapterId, 120) || !label(identity.predecessor.revisionId, 120)
      || !Number.isSafeInteger(identity.predecessor.order) || identity.predecessor.order < 1) {
      return { ok: false, code: 'stage_identity_invalid', message: '登记作品的接点身份不完整' };
    }
    return { ok: true };
  }
  if (!identity.opening) return { ok: false, code: 'stage_identity_invalid', message: '未登记场景必须是首章临时身份' };
  if (identity.projectId !== undefined || identity.continuationId !== undefined || identity.predecessor !== undefined) {
    return { ok: false, code: 'stage_identity_unregistered_claim', message: '未登记首章不能带作品 ID、续写任务或前章；不能伪造已登记前章' };
  }
  return { ok: true };
}

/**
 * 场景绑定键：作品/支线/会话/接点/场次共同限定，不能跨接点复用。
 * 旧身份（无 kind、无 trialBinding）返回原键；试读绑定身份另按完整绑定/版本材料隔离，
 * 不与普通续写、未登记首章或别的绑定/版本/选卡/场次串用。
 */
export function sceneBindingKey(identity: StageSceneIdentity): string {
  if (identity.kind === STAGE_TRIAL_BIND_KIND || identity.trialBinding !== undefined) {
    const binding: Partial<StageTrialBindingIdentity> = identity.trialBinding ?? {};
    return JSON.stringify([
      STAGE_TRIAL_BIND_KIND,
      identity.workspaceKey,
      identity.sessionId,
      identity.projectId ?? '',
      identity.branchId ?? '',
      identity.predecessor?.chapterId ?? '',
      identity.predecessor?.revisionId ?? '',
      identity.predecessor?.order ?? null,
      binding.trialTaskId ?? '',
      binding.projectDir ?? '',
      binding.sourceContinuationId ?? '',
      binding.versionId ?? '',
      binding.previewId ?? '',
      binding.draftId ?? '',
      binding.reviewId ?? '',
      binding.textSha256 ?? '',
      identity.sceneId,
    ]);
  }
  return JSON.stringify([
    identity.workspaceKey, identity.sessionId, identity.projectId ?? '', identity.branchId ?? '',
    identity.continuationId ?? '', identity.predecessor?.chapterId ?? '', identity.predecessor?.revisionId ?? '',
    identity.sceneId,
  ]);
}

/**
 * 校验并冻结一场的原始输入；场景身份由应用层给，写手不能自报作品或前章。
 * @param identity 已核验的场景身份。
 * @param input 主写手给出的现场材料。
 * @param now ISO 时间。
 */
export function openStageScene(
  identity: StageSceneIdentity,
  input: StageSceneInput,
  now: string,
): { readonly ok: true; readonly scene: StageScene } | StageFailure {
  const identityCheck = validateSceneIdentity(identity);
  if ('code' in identityCheck) return identityCheck;
  if (!label(identity.sceneId, 120)) return { ok: false, code: 'stage_scene_invalid', message: '场景需要稳定 ID' };
  if (!freeText(input.location, 200)) return { ok: false, code: 'stage_scene_invalid', message: '先写清这一拍的地点' };
  if (input.viewpoint !== undefined && !freeText(input.viewpoint, 200)) {
    return { ok: false, code: 'stage_scene_invalid', message: '视角只能是简短说明' };
  }
  if (!Array.isArray(input.participants) || input.participants.length === 0 || input.participants.length > 8) {
    return { ok: false, code: 'stage_scene_invalid', message: '这一拍要有 1–8 位在场人物' };
  }
  const seen = new Set<string>();
  const participants: StageParticipant[] = [];
  for (const participant of input.participants) {
    if (!label(participant.holder, 80)) return { ok: false, code: 'stage_scene_invalid', message: '人物姓名不合法' };
    if (seen.has(participant.holder)) return { ok: false, code: 'stage_scene_invalid', message: `人物重复：${participant.holder}` };
    if (!['now', 'later', 'none'].includes(participant.feedback)) {
      return { ok: false, code: 'stage_scene_invalid', message: 'feedback 必须是 now/later/none' };
    }
    if (participant.position !== undefined && !freeText(participant.position, 200)) {
      return { ok: false, code: 'stage_scene_invalid', message: 'position 只能写本人当场的位置或正在做的事' };
    }
    if (participant.visibleTo !== undefined && (!Array.isArray(participant.visibleTo)
      || participant.visibleTo.length > 8
      || !participant.visibleTo.every((name: unknown) => label(name, 80))
      || new Set(participant.visibleTo).size !== participant.visibleTo.length)) {
      return { ok: false, code: 'stage_scene_invalid', message: 'visibleTo 必须是去重的人物姓名列表' };
    }
    seen.add(participant.holder);
    participants.push({
      holder: participant.holder,
      feedback: participant.feedback,
      ...(participant.position === undefined ? {} : { position: participant.position }),
      ...(participant.visibleTo === undefined ? {} : { visibleTo: [...participant.visibleTo] }),
    });
  }
  for (const participant of participants) {
    if (participant.visibleTo === undefined) continue;
    const unknown = participant.visibleTo.find(name => !seen.has(name));
    if (unknown !== undefined) {
      return { ok: false, code: 'stage_scene_invalid', message: `visibleTo 里有不在场的人：${unknown}` };
    }
  }
  // 只去掉本人这一项冗余自指；[本人] 归为显式空数组（没人能察觉），
  // 不把其他人的名字补进来，也不改写调用方传进来的数组。
  const normalizedParticipants = participants.map(participant => participant.visibleTo === undefined
    ? participant
    : { ...participant, visibleTo: participant.visibleTo.filter(name => name !== participant.holder) });
  const rawReach = (input as { readonly reach?: unknown }).reach;
  const reach: StageReach[] = [];
  if (rawReach !== undefined) {
    if (!Array.isArray(rawReach) || rawReach.length > 56) {
      return { ok: false, code: 'stage_scene_invalid', message: 'reach 必须是最多 56 条的有向物理上限' };
    }
    const directions = new Set<string>();
    for (const [index, item] of rawReach.entries()) {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) {
        return { ok: false, code: 'stage_scene_invalid', message: `reach[${String(index)}] 必须是对象` };
      }
      const row = item as Record<string, unknown>;
      if (Object.keys(row).length !== 4 || !Object.hasOwn(row, 'from') || !Object.hasOwn(row, 'to')
        || !Object.hasOwn(row, 'sight') || !Object.hasOwn(row, 'hearing')) {
        return { ok: false, code: 'stage_scene_invalid', message: `reach[${String(index)}] 必须严格为 from/to/sight/hearing` };
      }
      if (!label(row.from, 80) || !label(row.to, 80) || !seen.has(row.from) || !seen.has(row.to)) {
        return { ok: false, code: 'stage_scene_invalid', message: `reach[${String(index)}] 的 from/to 必须是本场在场者` };
      }
      if (row.from === row.to) {
        return { ok: false, code: 'stage_scene_invalid', message: `reach[${String(index)}] 的 from/to 不能是同一人` };
      }
      if (typeof row.sight !== 'boolean') {
        return { ok: false, code: 'stage_scene_invalid', message: `reach[${String(index)}].sight 必须是布尔值` };
      }
      if (row.hearing !== 'none' && row.hearing !== 'partial' && row.hearing !== 'clear') {
        return { ok: false, code: 'stage_scene_invalid', message: `reach[${String(index)}].hearing 必须是 none/partial/clear` };
      }
      const direction = `${row.from}\u0000${row.to}`;
      if (directions.has(direction)) {
        return { ok: false, code: 'stage_scene_invalid', message: `reach 的同一方向只能有一条：${row.from} → ${row.to}` };
      }
      directions.add(direction);
      reach.push({ from: row.from, to: row.to, sight: row.sight, hearing: row.hearing });
    }
  }
  // 只有绑定身份且 reach 非空才按开场当前 perception 的认源方向查表；普通场/旧 stage opening 不按眼下 reach 倒推前情。
  const boundOpeningReachEnabled = isStageTrialBindScene(identity) && reach.length > 0;
  const perceptions: ActorPerception[] = [];
  for (const perception of input.perceptions ?? []) {
    if (!seen.has(perception.holder)) {
      return { ok: false, code: 'stage_perception_unknown_holder', message: `感知条目的人物不在场：${perception.holder}` };
    }
    if (!['saw', 'heard', 'half_heard', 'told', 'inferred'].includes(perception.channel)) {
      return { ok: false, code: 'stage_perception_invalid', message: '感知渠道不合法' };
    }
    if (!freeText(perception.fragment, 600) || !freeText(perception.basis, 400)) {
      return { ok: false, code: 'stage_perception_invalid', message: `给 ${perception.holder} 的感知要有实际片段和依据` };
    }
    const reheard = (perception as { readonly reheard?: unknown }).reheard;
    if (reheard !== undefined && typeof reheard !== 'boolean') {
      return { ok: false, code: 'stage_perception_invalid', message: 'reheard 必须是布尔值' };
    }
    if (reheard === true && perception.channel !== 'heard') {
      return { ok: false, code: 'stage_perception_invalid', message: 'reheard=true 只能用于 channel=heard 的本场重听' };
    }
    const recognized = validateRecognizedFrom(
      normalizedParticipants, perception.holder, perception.channel,
      (perception as { readonly recognizedFrom?: unknown }).recognizedFrom,
    );
    if (!recognized.ok) return { ok: false, code: 'stage_perception_invalid', message: recognized.message };
    if (recognized.value !== undefined && boundOpeningReachEnabled
      && (perception.channel === 'heard' || perception.channel === 'saw')) {
      // 有明确来源的当前感知（含 reheard=true）都受有向 reach 约束；匿名/无来源不补名、不猜来源，保持旧路径。
      const reachCheck = validateBoundOpeningReach(reach, perception.holder, perception.channel, recognized.value);
      if (!reachCheck.ok) return { ok: false, code: 'stage_perception_invalid', message: reachCheck.message };
    }
    const { recognizedFrom: _recognizedFrom, reheard: _reheard, ...withoutRecognizedFrom } = perception;
    perceptions.push({
      ...withoutRecognizedFrom,
      ...(recognized.value === undefined ? {} : { recognizedFrom: recognized.value }),
    });
  }
  const unresolved = [...(input.unresolved ?? [])];
  if (unresolved.length > 20 || !unresolved.every(item => freeText(item, 300))) {
    return { ok: false, code: 'stage_scene_invalid', message: 'unresolved 只能是最多 20 条短句，且只留给主写手' };
  }
  return {
    ok: true,
    scene: {
      ...identity,
      // 绑定身份随场景保留（含 kind/trialBinding）；复制一份，避免调用方事后改动。
      ...(identity.trialBinding === undefined ? {} : { trialBinding: { ...identity.trialBinding } }),
      location: input.location,
      ...(input.viewpoint === undefined ? {} : { viewpoint: input.viewpoint }),
      participants: normalizedParticipants,
      perceptions,
      ...(reach.length === 0 ? {} : { reach }),
      unresolved,
      beat: 1,
      epoch: 1,
      withdrawn: false,
      createdAt: now,
    },
  };
}

/** 需要被唤醒的人物（feedback=now）。 */
export function wakeList(scene: StageScene): readonly string[] {
  return scene.participants.filter(participant => participant.feedback === 'now').map(participant => participant.holder);
}

/**
 * 把一次调度的结果收成一拍；候选 ID 由场景、拍次、人物共同决定，不能跨拍复用。
 * @param scene 当前场景。
 * @param rows 每人结果。
 * @param now ISO 时间。
 */
export function recordStageBeat(
  scene: StageScene,
  rows: readonly ActorDispatchRow[],
  now: string,
): { readonly ok: true; readonly beat: ActorBeat } | StageFailure {
  const known = new Set(scene.participants.map(participant => participant.holder));
  const normalized: ActorDispatchRow[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (!known.has(row.actor)) return { ok: false, code: 'stage_unknown_actor', message: `结果里出现了不在场的人物：${row.actor}` };
    if (seen.has(row.actor)) return { ok: false, code: 'stage_duplicate_actor', message: `同一拍里同一个人出现了两次结果：${row.actor}` };
    seen.add(row.actor);
    if (row.status === 'candidate' && row.candidate === undefined) {
      return { ok: false, code: 'stage_result_invalid', message: '有候选状态却没有候选内容' };
    }
    const rawMaterialCode = row.materialCode;
    const materialCode = typeof rawMaterialCode === 'string' && label(rawMaterialCode, 120) ? rawMaterialCode : undefined;
    normalized.push({
      actor: row.actor,
      status: row.status,
      ...(row.candidate === undefined ? {} : { candidate: { ...row.candidate,
        candidateId: `${scene.sceneId}:b${String(scene.beat)}:${row.actor}`,
        actor: row.actor } }),
      ...(row.code === undefined ? {} : { code: row.code }),
      ...(row.message === undefined ? {} : { message: row.message }),
      ...(materialCode === undefined ? {} : { materialCode }),
    });
  }
  return {
    ok: true,
    beat: { sceneId: scene.sceneId, beat: scene.beat, epoch: scene.epoch, createdAt: now, rows: normalized, selected: [], withdrawn: false },
  };
}

/**
 * 主写手选用候选。只接受本拍真实存在、仍可用的候选；失败或沉默的不可选。
 * @param beat 当前拍。
 * @param candidateIds 选中的候选 ID。
 */
export function selectStageCandidates(
  beat: ActorBeat,
  candidateIds: readonly string[],
): { readonly ok: true; readonly beat: ActorBeat; readonly selected: readonly ActorCandidate[] } | StageFailure {
  if (beat.withdrawn) return { ok: false, code: 'stage_beat_withdrawn', message: '这一拍已经撤换，旧候选不能再选' };
  if (!Array.isArray(candidateIds) || candidateIds.length === 0 || candidateIds.length > 6) {
    return { ok: false, code: 'stage_selection_invalid', message: '一次选用 1–6 条本拍候选' };
  }
  if (new Set(candidateIds).size !== candidateIds.length) {
    return { ok: false, code: 'stage_selection_invalid', message: '同一候选不能重复选用' };
  }
  const selected: ActorCandidate[] = [];
  for (const id of candidateIds) {
    const row = beat.rows.find(item => item.candidate?.candidateId === id);
    if (row === undefined || row.candidate === undefined) {
      return { ok: false, code: 'stage_candidate_unknown', message: `没有这条本拍候选：${id}` };
    }
    if (row.status !== 'candidate') {
      return { ok: false, code: 'stage_candidate_unusable', message: `这一位本拍不是可用候选（${row.status}），不能拿来写` };
    }
    selected.push(row.candidate);
  }
  return { ok: true, beat: { ...beat, selected: candidateIds }, selected };
}

function candidateSpeechText(candidate: ActorCandidate): string | undefined {
  return candidate.outcome === 'speak' || candidate.outcome === 'propose' ? candidate.text : undefined;
}

function candidateActionText(candidate: ActorCandidate): string | undefined {
  if (candidate.outcome === 'act') return candidate.text;
  if (candidate.outcome === 'speak' && candidate.actionText !== undefined && candidate.actionText.length > 0) {
    return candidate.actionText;
  }
  return undefined;
}

function candidateIsCompound(candidate: ActorCandidate): boolean {
  return candidate.outcome === 'speak' && candidate.actionText !== undefined && candidate.actionText.length > 0;
}

function stageReachRow(scene: StageScene, from: string, to: string): StageReach | undefined {
  return scene.reach?.find(row => row.from === from && row.to === to);
}

/**
 * 校验下一拍的转送：只从已选用候选、只给本场实际可感知的人、只取真实片段。
 * @param scene 当前场景（提供在场者名单）。
 * @param beat 已选用的当前拍。
 * @param deliveries 主写手给出的转送。
 * @param spokenCuts 可选：本人真正没说完时，按前缀裁切本人发言。
 */
export function validateDeliveries(
  scene: StageScene,
  beat: ActorBeat,
  deliveries: readonly StageDelivery[],
  spokenCuts?: readonly StageSpokenCutInput[],
): { readonly ok: true; readonly perceptions: readonly ActorPerception[]; readonly spokenCuts?: readonly StageSpokenCutInput[] } | StageFailure {
  if (beat.withdrawn) return { ok: false, code: 'stage_beat_withdrawn', message: '这一拍已经撤换；不能再用它的内容开下一拍' };
  if (beat.selected.length === 0) return { ok: false, code: 'stage_not_selected', message: '先选用本拍候选，再开下一拍' };
  if (!Array.isArray(deliveries) || deliveries.length === 0 || deliveries.length > 8) {
    return { ok: false, code: 'stage_delivery_invalid', message: '下一拍要 1–8 条实际可感知的转送' };
  }
  const rawCuts = spokenCuts ?? [];
  if (!Array.isArray(rawCuts) || rawCuts.length > 8) {
    return { ok: false, code: 'stage_spoken_cut_invalid', message: 'spokenCuts 必须是 0–8 条发言裁切' };
  }
  const cutByCandidate = new Map<string, string>();
  for (const rawCut of rawCuts) {
    if (typeof rawCut !== 'object' || rawCut === null || Array.isArray(rawCut)) {
      return { ok: false, code: 'stage_spoken_cut_invalid', message: '每条发言裁切必须是对象' };
    }
    const cut = rawCut as Record<string, unknown>;
    if (Object.keys(cut).length !== 2 || !Object.hasOwn(cut, 'fromCandidateId') || !Object.hasOwn(cut, 'spoken')
      || !label(cut.fromCandidateId, 120) || !freeText(cut.spoken, 600)) {
      return { ok: false, code: 'stage_spoken_cut_invalid', message: '发言裁切必须严格为 fromCandidateId 和非空 spoken' };
    }
    if (cutByCandidate.has(cut.fromCandidateId)) {
      return { ok: false, code: 'stage_spoken_cut_invalid', message: '同一候选不能重复裁切' };
    }
    const row = beat.rows.find(item => item.candidate?.candidateId === cut.fromCandidateId);
    if (row === undefined || row.candidate === undefined) {
      return { ok: false, code: 'stage_spoken_cut_invalid', message: '没有这条本拍候选，不能裁切' };
    }
    if (!beat.selected.includes(cut.fromCandidateId)) {
      return { ok: false, code: 'stage_spoken_cut_unselected', message: '只能裁切主写手已经选用的候选发言' };
    }
    if (row.candidate.outcome !== 'speak') {
      return { ok: false, code: 'stage_spoken_cut_invalid', message: '只有 speak 候选的发言可以裁切' };
    }
    if (cut.spoken.length >= row.candidate.text.length || !row.candidate.text.startsWith(cut.spoken)) {
      return { ok: false, code: 'stage_spoken_cut_prefix_invalid', message: 'spoken 必须是本人发言的非空、逐字严格前缀；说全无需裁' };
    }
    cutByCandidate.set(cut.fromCandidateId, cut.spoken);
  }
  const recipients = new Set<string>();
  const perceptions: ActorPerception[] = [];
  const reachEnabled = scene.reach !== undefined && scene.reach.length > 0;
  const cutTransferred = new Set<string>();
  for (const delivery of deliveries) {
    const row = beat.rows.find(item => item.candidate?.candidateId === delivery.fromCandidateId);
    if (row === undefined || row.candidate === undefined) {
      return { ok: false, code: 'stage_candidate_unknown', message: `没有这条本拍候选：${delivery.fromCandidateId}` };
    }
    if (!beat.selected.includes(delivery.fromCandidateId)) {
      return { ok: false, code: 'stage_candidate_not_selected', message: '只能转送主写手已经选用的候选' };
    }
    if (row.candidate.outcome === 'silent') {
      return { ok: false, code: 'stage_silent_not_deliverable', message: '沉默不能当作传话内容；没出声仍可能在场，但这里没有可转送的片段' };
    }
    if (!freeText(delivery.fragment, 600)) {
      return { ok: false, code: 'stage_delivery_fragment_invalid', message: '转送片段必须是实际听到/看见的连续片段' };
    }
    if (!label(delivery.toHolder, 80)) return { ok: false, code: 'stage_delivery_invalid', message: '转送要写明实际听/看见的人' };
    if (!scene.participants.some(participant => participant.holder === delivery.toHolder)) {
      return { ok: false, code: 'stage_delivery_unrelated', message: `${delivery.toHolder} 不在本场；不能把片段投给场外人` };
    }
    if (!freeText(delivery.basis, 400)) return { ok: false, code: 'stage_delivery_invalid', message: '转送要写明本人为什么能感知到' };
    const candidate = row.candidate;
    const compound = candidateIsCompound(candidate);
    const explicitChannel = delivery.channel !== undefined;
    const channel = delivery.channel ?? (candidate.outcome === 'act' ? 'saw' : 'heard');
    if (!['saw', 'heard', 'half_heard', 'told', 'inferred'].includes(channel)) {
      return { ok: false, code: 'stage_delivery_invalid', message: '转送渠道不合法' };
    }
    if (compound && !explicitChannel) {
      return { ok: false, code: 'stage_delivery_channel_required', message: '同刻说话并动作的候选必须为每条转送明确 heard/half_heard/saw，不能自动猜' };
    }
    if (compound && channel !== 'heard' && channel !== 'half_heard' && channel !== 'saw') {
      return { ok: false, code: 'stage_delivery_channel_invalid', message: '同刻说话并动作的候选只支持 heard/half_heard（话）或 saw（动作）' };
    }
    if (reachEnabled && (channel === 'told' || channel === 'inferred')) {
      return { ok: false, code: 'stage_delivery_channel_invalid', message: '本场 reach 表启用时不能用 told/inferred 间接改投同一事件' };
    }
    const wantsAction = channel === 'saw';
    const speechChannel = channel === 'heard' || channel === 'half_heard' || channel === 'told' || channel === 'inferred';
    const cut = cutByCandidate.get(delivery.fromCandidateId);
    if (cut !== undefined && wantsAction && candidateActionText(candidate) === undefined) {
      return { ok: false, code: 'stage_delivery_route_invalid', message: '裁切候选这条没有可看的动作；不能让未说出口的发言经其它渠道漏出' };
    }
    let content: string | undefined;
    if (wantsAction && (compound || reachEnabled)) {
      content = candidateActionText(candidate);
      if (content === undefined) {
        return { ok: false, code: 'stage_delivery_invalid', message: '这条候选没有可转送的动作；saw 只能转送动作' };
      }
    } else if (speechChannel && (compound || reachEnabled || cut !== undefined)) {
      content = candidateSpeechText(candidate);
      if (content === undefined) {
        return { ok: false, code: 'stage_delivery_invalid', message: '这条候选没有可转送的发言；heard/half_heard 只能转送话' };
      }
      if (cut !== undefined) content = cut;
    } else {
      // 无 reach、非复合、未裁切的旧路径继续按原候选全文校验。
      content = candidate.text;
    }
    if (content === undefined || !content.includes(delivery.fragment)) {
      return { ok: false, code: 'stage_delivery_fragment_invalid', message: '转送片段必须是这条候选实际说/做的连续片段' };
    }
    if (reachEnabled) {
      const reach = stageReachRow(scene, candidate.actor, delivery.toHolder);
      if (wantsAction) {
        if (reach?.sight !== true || !stageSceneSight(scene, candidate.actor, delivery.toHolder)) {
          return { ok: false, code: 'stage_delivery_reach_invalid', message: '本场 reach 不允许该动作被看见，或不符合原 visibleTo' };
        }
      } else {
        if (reach === undefined) {
          return { ok: false, code: 'stage_delivery_reach_invalid', message: '本场 reach 没有这条发出者到接收者的方向，不能直接听' };
        }
        if (channel === 'heard' && reach.hearing !== 'clear') {
          return { ok: false, code: 'stage_delivery_reach_invalid', message: '本场 reach 下只有 clear 才能按 heard 收到整句' };
        }
        if (channel === 'half_heard' && reach.hearing !== 'clear' && reach.hearing !== 'partial') {
          return { ok: false, code: 'stage_delivery_reach_invalid', message: '本场 reach 下听到 none 不能转送发言' };
        }
        if (channel === 'half_heard' && reach.hearing === 'partial' && delivery.fragment.length >= content.length) {
          return { ok: false, code: 'stage_delivery_partial_invalid', message: 'partial reach 只能给 half_heard 的非空真片段，不能换标签把整段给出去' };
        }
        if (channel === 'heard' && reach.hearing !== 'clear') {
          return { ok: false, code: 'stage_delivery_reach_invalid', message: 'heard 需要 clear hearing' };
        }
      }
    }
    const recognized = validateRecognizedFrom(
      scene.participants, delivery.toHolder, channel,
      (delivery as { readonly recognizedFrom?: unknown }).recognizedFrom,
    );
    if (!recognized.ok) return { ok: false, code: 'stage_delivery_invalid', message: recognized.message };
    if (recognized.value !== undefined) {
      if (recognized.value !== candidate.actor) {
        return { ok: false, code: 'stage_delivery_invalid', message: `recognizedFrom 必须是这条候选的实际演员 ${candidate.actor}` };
      }
      if (channel === 'heard' && candidate.outcome !== 'speak') {
        return { ok: false, code: 'stage_delivery_invalid', message: 'recognizedFrom=heard 只对应 speak 候选' };
      }
      if (channel === 'saw') {
        const hasAction = candidate.outcome === 'act' || compound;
        if (!hasAction) return { ok: false, code: 'stage_delivery_invalid', message: 'recognizedFrom=saw 只对应 act 或带动作的 speak 候选' };
      }
      if (reachEnabled) {
        const sight = stageReachRow(scene, recognized.value, delivery.toHolder)?.sight === true;
        if (!sight) {
          return { ok: false, code: 'stage_delivery_reach_invalid', message: '本场 reach 下接收者看不见这个来源，不能写 recognizedFrom 姓名' };
        }
      }
    }
    const route = compound ? (wantsAction ? 'action' : 'speech') : 'single';
    const key = `${delivery.fromCandidateId}\u0000${delivery.toHolder}\u0000${route}`;
    if (recipients.has(key)) return { ok: false, code: 'stage_delivery_invalid', message: '同一条内容不要重复投给同一个人' };
    recipients.add(key);
    if (cut !== undefined && speechChannel) cutTransferred.add(delivery.fromCandidateId);
    perceptions.push({
      holder: delivery.toHolder,
      channel,
      fragment: delivery.fragment,
      basis: delivery.basis,
      sourceId: delivery.fromCandidateId,
      ...(recognized.value === undefined ? {} : { recognizedFrom: recognized.value }),
    });
  }
  for (const cutId of cutByCandidate.keys()) {
    if (!cutTransferred.has(cutId)) {
      return { ok: false, code: 'stage_spoken_cut_not_delivered', message: '发言裁切只限本拍已选用且实际转送的发言；未投的候选不能裁' };
    }
  }
  return {
    ok: true,
    perceptions,
    ...(cutByCandidate.size === 0 ? {} : {
      spokenCuts: [...cutByCandidate.entries()].map(([fromCandidateId, spoken]) => ({ fromCandidateId, spoken })),
    }),
  };
}

/** 已选并实际用于转送的本人外显：话与动作分开，裁切只影响本人发言前缀。 */
export function outwardForDeliveries(
  beat: ActorBeat,
  deliveries: readonly StageDelivery[],
  spokenCuts: readonly StageSpokenCutInput[] = [],
): readonly ActorOwnOutward[] {
  const used = new Set(deliveries.map(delivery => delivery.fromCandidateId));
  const cuts = new Map(spokenCuts.map(cut => [cut.fromCandidateId, cut.spoken]));
  return beat.selected.flatMap(id => {
    if (!used.has(id)) return [];
    const candidate = beat.rows.find(row => row.candidate?.candidateId === id)?.candidate;
    if (candidate === undefined) return [];
    if (candidate.outcome === 'act') {
      return [{ holder: candidate.actor, kind: 'act' as const, text: candidate.text }];
    }
    if (candidate.outcome !== 'speak') return [];
    const said = cuts.get(id) ?? candidate.text;
    const outward: ActorOwnOutward[] = [{ holder: candidate.actor, kind: 'speak' as const, text: said }];
    if (candidate.actionText !== undefined && candidate.actionText.length > 0) {
      outward.push({ holder: candidate.actor, kind: 'act' as const, text: candidate.actionText });
    }
    return outward;
  });
}

/**
 * 开下一拍：只有转送过的人会带着新感知；其他人的反馈时机不变。
 * @param scene 当前场景。
 * @param perceptions 已校验的转送。
 * @param wake 下一拍要唤醒的人；省略时只唤醒收到转送的人。
 * @param now ISO 时间。
 * @param maxAwake 本场配置的每拍唤醒上限；默认 3，由调度器传入实际配置。
 */
export function advanceStageScene(
  scene: StageScene,
  perceptions: readonly ActorPerception[],
  wake: readonly string[] | undefined,
  now: string,
  maxAwake = 3,
  ownOutward: readonly ActorOwnOutward[] = [],
): { readonly ok: true; readonly scene: StageScene } | StageFailure {
  const recipients = new Set(perceptions.map(item => item.holder));
  // 同一人收到多段时只算一次唤醒，避免同一拍出现重复人物。
  const awake = [...new Set(wake ?? [...recipients])];
  if (awake.length > maxAwake) return { ok: false, code: 'stage_wake_limit', message: `下一拍最多唤醒 ${String(maxAwake)} 人` };
  const known = new Set(scene.participants.map(participant => participant.holder));
  for (const holder of awake) {
    if (!known.has(holder)) return { ok: false, code: 'stage_unknown_actor', message: `被唤醒的人不在本场：${holder}` };
  }
  const participants = scene.participants.map(participant => ({
    ...participant,
    feedback: awake.includes(participant.holder) ? 'now' as const : participant.feedback,
  }));
  const ownHistory = [...(scene.ownOutward ?? []), ...ownOutward.filter(item => known.has(item.holder))];
  void recipients;
  return {
    ok: true,
    scene: {
      ...scene,
      participants,
      perceptions: [...scene.perceptions, ...perceptions],
      ...(ownHistory.length === 0 ? {} : { ownOutward: ownHistory.map(item => ({ ...item })) }),
      beat: scene.beat + 1,
      epoch: scene.epoch + 1,
      createdAt: now,
    },
  };
}

/**
 * 撤换当前拍：候选、选用和迟到的回执都作废；场景本身不能悄悄前进。
 * @param scene 当前场景。
 */
export function withdrawStageScene(scene: StageScene): StageScene {
  return { ...scene, withdrawn: true, epoch: scene.epoch + 1 };
}

/**
 * 回执是否还属于当前拍。晚到时用它与 epoch 比对，不把失效结果当沉默。
 * @param scene 当前场景。
 * @param beat 请求时的拍次。
 * @param epoch 请求时的纪元。
 */
export function acceptsStageReceipt(scene: StageScene, beat: number, epoch: number): boolean {
  return !scene.withdrawn && scene.beat === beat && scene.epoch === epoch;
}
