/**
 * 并行 10 · A｜一次绑定、两个独立首拍、两份后写稿的主控联验。
 *
 * 只读调用方显式传入的结构化证据：先锁本机核对输入的精确形状与归属，再把材料交给
 * B/C/E/S 四件真实导出，最后只按契约重建结果。本模块不复制四线的算法，也不替作者
 * 做文学判断；`ok:true` 只表示核对完成，`comparable:true` 只表示本轮所列证据足以对照。
 *
 * 纯函数：不读文件/会话/环境，不打印、不缓存、不改输入；失败只有 {ok:false,code}。
 */

import { STAGE_TRIAL_BIND_ID_PATTERN } from '../dist/domain/stage-trial-bind.js';
import { checkBeatText } from './trial-audit-beat.mjs';
import { compareActorInputs } from './trial-audit-inputs.mjs';
import { checkWriterText } from './trial-audit-text.mjs';
import { checkSkillDelivery } from './trial-audit-skill.mjs';

const SCENE_ID_PATTERN = /^stage-trial-[0-9a-f]{16}$/u;
const SHA256_PATTERN = /^sha256:[0-9a-f]{64}$/u;
const CONTROL = /[\p{Cc}\u2028\u2029]/u;
const FREE_FORBIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u2028\u2029]/u;
const BELIEFS = ['believes', 'doubts', 'rejects', 'unknown'];
const SKILL_STATES = ['not_requested', 'late', 'requested', 'failed', 'different', 'not_in_prompt', 'delivered'];
const MAX_ID = 200;
const MAX_WORKSPACE_KEY = 2048;
const MAX_VERSION_ID = 8192;
const MAX_GRANT_TEXT = 600;

const PLAN_KEYS = [
  'trialTaskId', 'versionId', 'previewId', 'workspaceKey', 'actors', 'grant',
  'skillSha256', 'control', 'variant',
];
const EXPECT_KEYS = ['sessionId', 'sceneId', 'turnId', 'textSha256'];
const SCENE_REQUIRED = [
  'kind', 'sceneId', 'sessionId', 'workspaceKey', 'registered', 'opening', 'projectId', 'branchId',
  'predecessor', 'trialTaskId', 'trialBinding', 'location', 'participants', 'unresolved', 'beat',
  'epoch', 'withdrawn',
];
const SCENE_OPTIONAL = ['viewpoint'];
const PREDECESSOR_KEYS = ['chapterId', 'revisionId', 'order'];
const BINDING_KEYS = [
  'trialTaskId', 'sourceContinuationId', 'versionId', 'previewId', 'draftId', 'reviewId', 'textSha256',
];
const ARM_KEYS = ['scene', 'withdrawn', 'dispatch', 'calls', 'authorization', 'events', 'receipt', 'text'];
const CALLS_KEYS = ['sessionId', 'sceneId', 'items'];
const AUTH_KEYS = ['sessionId', 'sceneId', 'grant'];
const GRANT_KEYS = ['actor', 'text', 'belief'];

const failure = code => ({ ok: false, code });
const invalid = () => failure('invalid');
const scope = () => failure('scope');
const grantFailure = () => failure('grant');
const CANONICAL_INDEX = /^(?:0|[1-9][0-9]*)$/u;

function isPlainObject(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * 精确白名单读取：只接受普通对象或空原型对象上的自有、可枚举数据属性。
 * 不读继承字段，不调用访问器；symbol、不可枚举键、额外键、缺必填键一律拒绝。
 */
function readRecord(value, required, optional = []) {
  if (!isPlainObject(value)) return undefined;
  const allowed = new Set([...required, ...optional]);
  const result = Object.create(null);
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string' || !allowed.has(key)) return undefined;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || !('value' in descriptor) || descriptor.enumerable !== true) return undefined;
    result[key] = descriptor.value;
  }
  for (const key of required) {
    if (!Object.hasOwn(result, key)) return undefined;
  }
  return result;
}

/** 稠密数组：拒绝空洞、额外键（含 symbol/不可枚举）、访问器与非数组。 */
function readArray(value, min, max) {
  if (!Array.isArray(value)) return undefined;
  if (Object.getPrototypeOf(value) !== Array.prototype) return undefined;
  const length = value.length;
  if (!Number.isSafeInteger(length) || length < min || length > max) return undefined;
  if (Reflect.ownKeys(value).length !== length + 1) return undefined;
  const items = [];
  for (let index = 0; index < length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, index);
    if (descriptor === undefined || !('value' in descriptor) || descriptor.enumerable !== true) return undefined;
    items.push(descriptor.value);
  }
  return items;
}

function isId(value, max = MAX_ID) {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= max
    && value.trim() === value
    && !CONTROL.test(value);
}

function isDigest(value) {
  return typeof value === 'string' && SHA256_PATTERN.test(value);
}

/** 人名：在 ID 口径上另不接受孤立代理项，与四线既有姓名口径一致。 */
function isName(value) {
  return isId(value, 80) && !hasLoneSurrogate(value);
}

function hasLoneSurrogate(value) {
  for (let index = 0; index < value.length; index += 1) {
    const unit = value.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      index += 1;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      return true;
    }
  }
  return false;
}

/** 现场短文本：非空、不裁边、限长，拒绝行/段分隔符与大部分控制字符。 */
function isFreeText(value, max) {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= max
    && value.trim().length > 0
    && !FREE_FORBIDDEN.test(value)
    && !hasLoneSurrogate(value);
}

function readGrant(raw) {
  const record = readRecord(raw, GRANT_KEYS);
  if (record === undefined) return undefined;
  if (!isName(record.actor)) return undefined;
  if (typeof record.text !== 'string'
    || record.text.length < 1
    || record.text.length > MAX_GRANT_TEXT
    || record.text.trim().length === 0
    || hasLoneSurrogate(record.text)) return undefined;
  if (!BELIEFS.includes(record.belief)) return undefined;
  return { actor: record.actor, text: record.text, belief: record.belief };
}

function readExpectation(raw) {
  const record = readRecord(raw, EXPECT_KEYS);
  if (record === undefined) return undefined;
  if (!isId(record.sessionId) || !isId(record.turnId)) return undefined;
  if (typeof record.sceneId !== 'string' || !SCENE_ID_PATTERN.test(record.sceneId)) return undefined;
  if (!isDigest(record.textSha256)) return undefined;
  return {
    sessionId: record.sessionId,
    sceneId: record.sceneId,
    turnId: record.turnId,
    textSha256: record.textSha256,
  };
}

/** 计划：两臂的独立期望、唯一获准差异与事前封存的技能摘要。 */
function readPlan(raw) {
  const record = readRecord(raw, PLAN_KEYS);
  if (record === undefined) return undefined;
  if (typeof record.trialTaskId !== 'string' || !STAGE_TRIAL_BIND_ID_PATTERN.test(record.trialTaskId)) return undefined;
  if (!isId(record.versionId, MAX_VERSION_ID)) return undefined;
  if (!isId(record.previewId)) return undefined;
  if (!isId(record.workspaceKey, MAX_WORKSPACE_KEY)) return undefined;
  if (!isDigest(record.skillSha256)) return undefined;
  const actors = readArray(record.actors, 1, 8);
  if (actors === undefined) return undefined;
  const actorSet = new Set();
  for (const actor of actors) {
    if (!isName(actor) || actorSet.has(actor)) return undefined;
    actorSet.add(actor);
  }
  let grant = null;
  if (record.grant !== null) {
    grant = readGrant(record.grant);
    if (grant === undefined) return undefined;
    if (!actorSet.has(grant.actor)) return undefined;
  }
  const control = readExpectation(record.control);
  const variant = readExpectation(record.variant);
  if (control === undefined || variant === undefined) return undefined;
  if (control.sessionId === variant.sessionId || control.sceneId === variant.sceneId) return undefined;
  return {
    trialTaskId: record.trialTaskId,
    versionId: record.versionId,
    previewId: record.previewId,
    workspaceKey: record.workspaceKey,
    actors,
    grant,
    skillSha256: record.skillSha256,
    control,
    variant,
  };
}

/** 绑定首拍场景投影的结构读取；值是否仍属本轮预期由后面的归属核对判定。 */
function readScene(raw) {
  const record = readRecord(raw, SCENE_REQUIRED, SCENE_OPTIONAL);
  if (record === undefined) return undefined;
  if (typeof record.kind !== 'string') return undefined;
  if (typeof record.sceneId !== 'string' || !SCENE_ID_PATTERN.test(record.sceneId)) return undefined;
  if (!isId(record.sessionId)) return undefined;
  if (!isId(record.workspaceKey, MAX_WORKSPACE_KEY)) return undefined;
  if (typeof record.registered !== 'boolean' || typeof record.opening !== 'boolean' || typeof record.withdrawn !== 'boolean') {
    return undefined;
  }
  if (!isId(record.projectId) || !isId(record.branchId)) return undefined;

  const predecessor = readRecord(record.predecessor, PREDECESSOR_KEYS);
  if (predecessor === undefined) return undefined;
  if (!isId(predecessor.chapterId)) return undefined;
  if (!isDigest(predecessor.revisionId)) return undefined;
  if (typeof predecessor.order !== 'number' || !Number.isSafeInteger(predecessor.order) || predecessor.order < 1) {
    return undefined;
  }

  if (typeof record.trialTaskId !== 'string' || !STAGE_TRIAL_BIND_ID_PATTERN.test(record.trialTaskId)) return undefined;
  const binding = readRecord(record.trialBinding, BINDING_KEYS);
  if (binding === undefined) return undefined;
  if (typeof binding.trialTaskId !== 'string' || !STAGE_TRIAL_BIND_ID_PATTERN.test(binding.trialTaskId)) return undefined;
  if (!isId(binding.sourceContinuationId) || !isId(binding.versionId, MAX_VERSION_ID)) return undefined;
  if (!isId(binding.previewId) || !isId(binding.draftId) || !isId(binding.reviewId)) return undefined;
  if (!isDigest(binding.textSha256)) return undefined;

  if (!isFreeText(record.location, 200)) return undefined;
  let viewpoint;
  if (Object.hasOwn(record, 'viewpoint')) {
    if (!isFreeText(record.viewpoint, 200)) return undefined;
    viewpoint = record.viewpoint;
  }

  const rawParticipants = readArray(record.participants, 1, 8);
  if (rawParticipants === undefined) return undefined;
  const participants = [];
  const participantHolders = new Set();
  for (const rawParticipant of rawParticipants) {
    const participant = readRecord(rawParticipant, ['holder', 'feedback'], ['visibleTo']);
    if (participant === undefined) return undefined;
    if (!isName(participant.holder) || participantHolders.has(participant.holder)) return undefined;
    participantHolders.add(participant.holder);
    if (participant.feedback !== 'now' && participant.feedback !== 'later' && participant.feedback !== 'none') return undefined;
    let visibleTo;
    if (Object.hasOwn(participant, 'visibleTo')) {
      const rawVisibleTo = readArray(participant.visibleTo, 0, 8);
      if (rawVisibleTo === undefined) return undefined;
      const seen = new Set();
      for (const name of rawVisibleTo) {
        if (!isName(name) || seen.has(name)) return undefined;
        seen.add(name);
      }
      visibleTo = [...rawVisibleTo];
    }
    participants.push({
      holder: participant.holder,
      feedback: participant.feedback,
      ...(visibleTo === undefined ? {} : { visibleTo }),
    });
  }

  const rawUnresolved = readArray(record.unresolved, 0, 20);
  if (rawUnresolved === undefined) return undefined;
  const unresolved = [];
  for (const item of rawUnresolved) {
    if (!isFreeText(item, 300)) return undefined;
    unresolved.push(item);
  }

  if (typeof record.beat !== 'number' || !Number.isSafeInteger(record.beat) || record.beat < 1) return undefined;
  if (typeof record.epoch !== 'number' || !Number.isSafeInteger(record.epoch) || record.epoch < 0) return undefined;

  return {
    kind: record.kind,
    sceneId: record.sceneId,
    sessionId: record.sessionId,
    workspaceKey: record.workspaceKey,
    registered: record.registered,
    opening: record.opening,
    projectId: record.projectId,
    branchId: record.branchId,
    predecessor: {
      chapterId: predecessor.chapterId,
      revisionId: predecessor.revisionId,
      order: predecessor.order,
    },
    trialTaskId: record.trialTaskId,
    trialBinding: {
      trialTaskId: binding.trialTaskId,
      sourceContinuationId: binding.sourceContinuationId,
      versionId: binding.versionId,
      previewId: binding.previewId,
      draftId: binding.draftId,
      reviewId: binding.reviewId,
      textSha256: binding.textSha256,
    },
    location: record.location,
    ...(viewpoint === undefined ? {} : { viewpoint }),
    participants,
    unresolved,
    beat: record.beat,
    epoch: record.epoch,
    withdrawn: record.withdrawn,
  };
}

/** 臂的精确结构：scene/calls 在这里收紧，dispatch/events/receipt/text 原文交给四线核验。 */
function readArm(raw) {
  const record = readRecord(raw, ARM_KEYS);
  if (record === undefined) return undefined;
  if (typeof record.withdrawn !== 'boolean') return undefined;
  const scene = readScene(record.scene);
  if (scene === undefined) return undefined;
  const calls = readRecord(record.calls, CALLS_KEYS);
  if (calls === undefined) return undefined;
  if (!isId(calls.sessionId)) return undefined;
  if (typeof calls.sceneId !== 'string' || !SCENE_ID_PATTERN.test(calls.sceneId)) return undefined;
  const items = readArray(calls.items, 0, Number.MAX_SAFE_INTEGER);
  if (items === undefined) return undefined;
  return {
    scene,
    withdrawn: record.withdrawn,
    dispatch: record.dispatch,
    calls: { sessionId: calls.sessionId, sceneId: calls.sceneId, items },
    authorization: record.authorization,
    events: record.events,
    receipt: record.receipt,
    text: record.text,
  };
}

/** 一臂场景是否仍是本轮绑定首拍，且与 plan 的归属、两处任务号、版本与卡一致。 */
function sceneMatches(scene, plan, expected) {
  if (scene.kind !== 'stage-trial-bind') return false;
  if (scene.registered !== false || scene.opening !== false || scene.withdrawn !== false) return false;
  if (scene.beat !== 1 || scene.epoch !== 1) return false;
  if (scene.sceneId !== expected.sceneId || scene.sessionId !== expected.sessionId) return false;
  if (scene.workspaceKey !== plan.workspaceKey) return false;
  if (scene.trialTaskId !== plan.trialTaskId) return false;
  if (scene.trialBinding.trialTaskId !== plan.trialTaskId) return false;
  if (scene.trialBinding.versionId !== plan.versionId) return false;
  if (scene.trialBinding.previewId !== plan.previewId) return false;
  if (scene.participants.length !== plan.actors.length) return false;
  for (let index = 0; index < plan.actors.length; index += 1) {
    const participant = scene.participants[index];
    if (participant.holder !== plan.actors[index]) return false;
    if (participant.feedback !== 'now') return false;
    if (participant.visibleTo !== undefined && participant.visibleTo.some(name => !plan.actors.includes(name))) {
      return false;
    }
  }
  return true;
}

/** 两场去掉会话号与场号后其余 JSON 结构和值必须完全相同；对象键序无关，数组有序。 */
function sameJson(left, right) {
  if (left === right) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    for (let index = 0; index < left.length; index += 1) {
      if (!sameJson(left[index], right[index])) return false;
    }
    return true;
  }
  if (isPlainObject(left) || isPlainObject(right)) {
    if (!isPlainObject(left) || !isPlainObject(right)) return false;
    const leftKeys = Object.keys(left);
    const rightKeys = Object.keys(right);
    if (leftKeys.length !== rightKeys.length) return false;
    for (const key of leftKeys) {
      if (!Object.hasOwn(right, key) || !sameJson(left[key], right[key])) return false;
    }
    return true;
  }
  return false;
}

function sameSceneIgnoringIdentity(left, right) {
  const { sessionId: _leftSession, sceneId: _leftScene, ...leftRest } = left;
  const { sessionId: _rightSession, sceneId: _rightScene, ...rightRest } = right;
  return sameJson(leftRest, rightRest);
}

/** 授权记录：控件臂必须 null；变体臂按计划是否登记唯一差异逐项核对。 */
function checkAuthorization(plan, control, variant) {
  if (control.authorization !== null) return grantFailure();
  if (plan.grant === null) {
    return variant.authorization === null ? null : grantFailure();
  }
  if (variant.authorization === null) return grantFailure();
  const authorization = readRecord(variant.authorization, AUTH_KEYS);
  if (authorization === undefined) return invalid();
  if (!isId(authorization.sessionId) || !isId(authorization.sceneId)) return invalid();
  const recorded = readRecord(authorization.grant, GRANT_KEYS);
  if (recorded === undefined) return invalid();
  if (!isName(recorded.actor)) return invalid();
  if (typeof recorded.text !== 'string'
    || recorded.text.length < 1
    || recorded.text.length > MAX_GRANT_TEXT
    || recorded.text.trim().length === 0
    || hasLoneSurrogate(recorded.text)) return invalid();
  if (!BELIEFS.includes(recorded.belief)) return invalid();
  if (authorization.sessionId !== plan.variant.sessionId
    || authorization.sceneId !== plan.variant.sceneId) return grantFailure();
  if (recorded.actor !== plan.grant.actor
    || recorded.text !== plan.grant.text
    || recorded.belief !== plan.grant.belief) return grantFailure();
  return null;
}

/** 下游承诺不抛；这里仍兜底，异常按该线错误码处理，绝不把异常文本交给调用方。 */
function invoke(fn, args, code) {
  try {
    return fn(args);
  } catch {
    return { ok: false, code };
  }
}

function rowsOnlyCandidateOrSilent(rows, actorCount) {
  return Array.isArray(rows)
    && rows.length === actorCount
    && rows.every(row => row !== null && typeof row === 'object'
      && (row.status === 'candidate' || row.status === 'silent'));
}

function validateOuter(input) {
  const root = readRecord(input, ['plan', 'control', 'variant']);
  if (root === undefined) return invalid();
  const plan = readPlan(root.plan);
  if (plan === undefined) return invalid();
  const control = readArm(root.control);
  const variant = readArm(root.variant);
  if (control === undefined || variant === undefined) return invalid();
  if (control.withdrawn !== false || variant.withdrawn !== false) return scope();
  if (!sceneMatches(control.scene, plan, plan.control)) return scope();
  if (!sceneMatches(variant.scene, plan, plan.variant)) return scope();
  if (control.calls.sessionId !== plan.control.sessionId
    || control.calls.sceneId !== plan.control.sceneId) return scope();
  if (variant.calls.sessionId !== plan.variant.sessionId
    || variant.calls.sceneId !== plan.variant.sceneId) return scope();
  if (!sameSceneIgnoringIdentity(control.scene, variant.scene)) return scope();
  const authorizationError = checkAuthorization(plan, control, variant);
  if (authorizationError !== null) return authorizationError;
  return { ok: true, plan, control, variant };
}

/**
 * C 核过完整 prompt 及两臂的唯一差异。还要与各自开场核对，防止两臂碰巧串到同一个别场。
 * visibleTo 是被看者指定的上限。开场视图没有 reach，不能反过来要求所有允许看见的人都出现。
 */
function materialsMatchScene({ scene, calls }) {
  for (const item of calls.items) {
    const { actor, prompt } = item;
    const { situation } = JSON.parse(prompt.slice(prompt.indexOf('\n') + 1));
    if (situation.location !== scene.location) return false;
    for (const name of situation.present) {
      const source = scene.participants.find(person => person.holder === name);
      if (!source || (source.visibleTo !== undefined && !source.visibleTo.includes(actor))) return false;
    }
  }
  return true;
}

function audit(input) {
  const outer = validateOuter(input);
  if (outer.ok !== true) return outer;
  const { plan, control, variant } = outer;

  // 四线都真实调用；B/C/E/S 任一失败按线路统一成固定码，不交出任何一臂的部分结果。
  const beatControl = invoke(checkBeatText, {
    sceneId: plan.control.sceneId,
    actors: plan.actors,
    withdrawn: control.withdrawn,
    dispatch: control.dispatch,
    textSha256: plan.control.textSha256,
    text: control.text,
  }, 'beat');
  const beatVariant = invoke(checkBeatText, {
    sceneId: plan.variant.sceneId,
    actors: plan.actors,
    withdrawn: variant.withdrawn,
    dispatch: variant.dispatch,
    textSha256: plan.variant.textSha256,
    text: variant.text,
  }, 'beat');
  const materials = invoke(compareActorInputs, {
    actors: plan.actors,
    grant: plan.grant,
    control: control.calls.items,
    variant: variant.calls.items,
  }, 'materials');
  const textControl = invoke(checkWriterText, {
    sessionId: plan.control.sessionId,
    turnId: plan.control.turnId,
    textSha256: plan.control.textSha256,
    receipt: control.receipt,
    text: control.text,
  }, 'text');
  const textVariant = invoke(checkWriterText, {
    sessionId: plan.variant.sessionId,
    turnId: plan.variant.turnId,
    textSha256: plan.variant.textSha256,
    receipt: variant.receipt,
    text: variant.text,
  }, 'text');
  const skillControl = invoke(checkSkillDelivery, {
    sessionId: plan.control.sessionId,
    turnId: plan.control.turnId,
    skillSha256: plan.skillSha256,
    events: control.events,
  }, 'skill');
  const skillVariant = invoke(checkSkillDelivery, {
    sessionId: plan.variant.sessionId,
    turnId: plan.variant.turnId,
    skillSha256: plan.skillSha256,
    events: variant.events,
  }, 'skill');

  if (beatControl.ok !== true || !Array.isArray(beatControl.rows)) return failure('beat');
  if (beatVariant.ok !== true || !Array.isArray(beatVariant.rows)) return failure('beat');
  // B 已核实该首拍是成功回执，绑定场不会续拍，回执中的写手未决项应当原样来自本场。
  for (const arm of [control, variant]) {
    if (!sameJson(arm.scene.unresolved, arm.dispatch.unresolved)) return failure('beat');
  }
  if (materials.ok !== true) return failure('materials');
  if (!materialsMatchScene(control) || !materialsMatchScene(variant)) return failure('materials');
  if (!(materials.changedIndex === null
    || (Number.isSafeInteger(materials.changedIndex)
      && materials.changedIndex >= 0
      && materials.changedIndex < plan.actors.length))) return failure('materials');
  if (textControl.ok !== true || !Number.isSafeInteger(textControl.units) || !Number.isSafeInteger(textControl.bytes)) {
    return failure('text');
  }
  if (textVariant.ok !== true || !Number.isSafeInteger(textVariant.units) || !Number.isSafeInteger(textVariant.bytes)) {
    return failure('text');
  }
  if (skillControl.ok !== true || !SKILL_STATES.includes(skillControl.state)) return failure('skill');
  if (skillVariant.ok !== true || !SKILL_STATES.includes(skillVariant.state)) return failure('skill');

  const comparable = skillControl.state === 'delivered'
    && skillVariant.state === 'delivered'
    && rowsOnlyCandidateOrSilent(beatControl.rows, plan.actors.length)
    && rowsOnlyCandidateOrSilent(beatVariant.rows, plan.actors.length);

  return {
    ok: true,
    comparable,
    changedIndex: materials.changedIndex,
    control: {
      rows: beatControl.rows,
      skill: skillControl.state,
      units: textControl.units,
      bytes: textControl.bytes,
    },
    variant: {
      rows: beatVariant.rows,
      skill: skillVariant.state,
      units: textVariant.units,
      bytes: textVariant.bytes,
    },
  };
}

/**
 * 联验一对绑定首拍：先验外层与归属，再调用 B/C/E/S，最后只返回固定形状。
 *
 * @param input 未知输入；只读取契约字段，不修改、不保留引用、不缓存。
 * @returns 成功精确 `{ok:true,comparable,changedIndex,control,variant}`；
 *   失败只有 `{ok:false,code}`，不抛原生异常，不回显人名、编号、原文、提示、私念或路径。
 */
export function auditTrialPair(input) {
  try {
    return audit(input);
  } catch {
    return invalid();
  }
}
