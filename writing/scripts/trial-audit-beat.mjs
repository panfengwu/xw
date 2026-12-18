/**
 * 并行 10 · B｜本拍外显候选在新稿的原字痕迹。
 *
 * 核对一份 048b 绑定首拍成功回执与本臂后写的新稿：先按共用契约收紧回执、名单、行与候选，
 * 再把按 actors 重排后的行原样交给既有 traceBeatDraft（不自写定位器），返回 07 的行结果。
 *
 * 边界：
 * - 只读调用方显式传入的六个字段；不扫描本机、不读文件/会话/环境、不打印、不缓存、不改输入；
 * - 成功精确 {ok:true,rows}；失败只有 {ok:false,code}（invalid|scope|version）；
 * - 版本两键分别用传来的 textSha256 与从新稿原样 UTF-8 求出的真实摘要，错摘要由 07 判 version；
 * - 只接受绑定首拍整拍派发成功回执：ok/action/beat=1/epoch=1/requestsSent=true/candidatesOnly=true/
 *   stateWritten=false、inactive=[]、unresolved 为字符串数组；撤场或场/拍/代次不符为 scope；
 * - 每人恰一行并按 actors 重排；名单外、重复、缺行、多行与额外字段为 invalid；
 * - 真实候选 ID 必须是本场同人的原始编号 `${sceneId}:b1:${actor}`，错号为 scope；沉默占位只认
 *   07 的两种形态；失败/超时/取消/缺料/未核行不得带候选，也不能伪装成沉默；
 * - 说做分列、propose 不查原句、重叠起点、第 4 处 more、私念不检索与 LF 定位口径全部沿用 07。
 */

import { createHash } from 'node:crypto';
import { types } from 'node:util';
import { traceBeatDraft } from '../dist/domain/beat-draft-trace.js';

/** 与 07 的 label 口径一致：控制字符与行/段分隔符都拒绝。 */
const CONTROL = /[\p{Cc}\u2028\u2029]/u;
/** 摘要格式：sha256: + 64 个小写十六进制。 */
const SHA256 = /^sha256:[0-9a-f]{64}$/u;
/** 新稿最长 1,000,000 个 JS 单元（共用契约）。 */
const MAX_TEXT = 1_000_000;
/** 047 的 ActorDispatchStatus 枚举。 */
const STATUSES = new Set([
  'candidate', 'silent', 'timeout', 'cancelled', 'failed', 'unavailable', 'missing_material', 'unverified',
]);
const ROOT_KEYS = ['sceneId', 'actors', 'withdrawn', 'dispatch', 'textSha256', 'text'];
const RECEIPT_KEYS = [
  'ok', 'action', 'sceneId', 'beat', 'epoch', 'rows', 'inactive', 'unresolved',
  'requestsSent', 'candidatesOnly', 'stateWritten',
];
const ROW_REQUIRED = ['actor', 'status'];
const ROW_OPTIONAL = ['candidate', 'code', 'message', 'materialCode'];
const CANDIDATE_REQUIRED = ['candidateId', 'actor', 'outcome', 'text'];
const CANDIDATE_OPTIONAL = ['actionText', 'privateNote'];
const ROW_TEXT_KEYS = ['code', 'message', 'materialCode'];

const failure = code => ({ ok: false, code });
const invalid = () => failure('invalid');
const scope = () => failure('scope');

function isPlainObject(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value) || types.isProxy(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * 严格读取普通对象或空原型对象的自有数据属性：
 * 额外键（含 symbol 与不可枚举）、访问器、缺必填键都拒绝；不触发 getter。
 */
function readShape(value, required, optional) {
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

/** 有序稠密数组：拒绝空洞、额外键（含 symbol/不可枚举）、访问器、非数组与越限。 */
function readDenseArray(value, max) {
  if (!Array.isArray(value) || types.isProxy(value)) return undefined;
  if (Object.getPrototypeOf(value) !== Array.prototype) return undefined;
  const length = value.length;
  if (!Number.isSafeInteger(length) || length < 0 || (max !== undefined && length > max)) return undefined;
  if (Reflect.ownKeys(value).length !== length + 1) return undefined;
  const items = [];
  for (let index = 0; index < length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, index);
    if (descriptor === undefined || !('value' in descriptor) || descriptor.enumerable !== true) return undefined;
    items.push(descriptor.value);
  }
  return items;
}

/** ID/姓名：非空、首尾无空白、无控制符或 U+2028/U+2029，且不超过给定上限。 */
function isId(value, max) {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= max
    && value.trim() === value
    && !CONTROL.test(value);
}

/** 成稿不接受孤立代理项（配对代理项是正常字符）。 */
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

function traceCheck(input) {
  const root = readShape(input, ROOT_KEYS, []);
  if (root === undefined) return invalid();
  const { sceneId, withdrawn, textSha256, text } = root;

  // 根字段类型、范围与文本格式先收紧；结构/类型/越限统一 invalid。
  if (!isId(sceneId, 200)) return invalid();
  const actors = readDenseArray(root.actors, 8);
  if (actors === undefined || actors.length === 0) return invalid();
  const actorSet = new Set();
  for (const actor of actors) {
    if (!isId(actor, 80) || actorSet.has(actor)) return invalid();
    actorSet.add(actor);
  }
  if (typeof withdrawn !== 'boolean') return invalid();
  if (typeof textSha256 !== 'string' || !SHA256.test(textSha256)) return invalid();
  if (typeof text !== 'string'
    || text.length === 0
    || text.length > MAX_TEXT
    || text.trim().length === 0
    || hasLoneSurrogate(text)) return invalid();

  // 已撤场：即使回执本身齐整，也不再产生任何行。
  if (withdrawn) return scope();

  // 回执精确白名单：失败回执、未实际发送、伪造 selected/evidence 或任何额外字段都 invalid。
  const receipt = readShape(root.dispatch, RECEIPT_KEYS, []);
  if (receipt === undefined) return invalid();
  if (receipt.ok !== true
    || receipt.action !== 'dispatch'
    || receipt.requestsSent !== true
    || receipt.candidatesOnly !== true
    || receipt.stateWritten !== false) return invalid();

  // 场号/拍/代次：先判类型与范围，再判是否仍是本次绑定的首拍。
  if (!isId(receipt.sceneId, 200)) return invalid();
  if (receipt.sceneId !== sceneId) return scope();
  if (typeof receipt.beat !== 'number' || !Number.isSafeInteger(receipt.beat) || receipt.beat < 1) return invalid();
  if (typeof receipt.epoch !== 'number' || !Number.isSafeInteger(receipt.epoch) || receipt.epoch < 0) return invalid();
  if (receipt.beat !== 1 || receipt.epoch !== 1) return scope();

  // 整拍派发、全部在场人均在 actors 且 feedback=now：048b 此时 inactive 必为空。
  const inactive = readDenseArray(receipt.inactive);
  if (inactive === undefined || inactive.length !== 0) return invalid();
  const unresolved = readDenseArray(receipt.unresolved);
  if (unresolved === undefined || unresolved.some(item => typeof item !== 'string')) return invalid();

  // 每人恰一行；rows 可乱序，稍后按 actors 重排。
  const rawRows = readDenseArray(receipt.rows);
  if (rawRows === undefined || rawRows.length !== actors.length) return invalid();

  const entries = new Map();
  for (const rawRow of rawRows) {
    const row = readShape(rawRow, ROW_REQUIRED, ROW_OPTIONAL);
    if (row === undefined) return invalid();
    if (!isId(row.actor, 80) || !actorSet.has(row.actor) || entries.has(row.actor)) return invalid();
    if (typeof row.status !== 'string' || !STATUSES.has(row.status)) return invalid();
    // 048b 的 toBoundRow 只在异常行带诊断；混有失败证据时不能反认成主动沉默或有效候选。
    for (const key of ROW_TEXT_KEYS) {
      if (!Object.hasOwn(row, key)) continue;
      if (typeof row[key] !== 'string' || row.status === 'candidate' || row.status === 'silent') return invalid();
    }
    let candidate;
    const hasCandidate = Object.hasOwn(row, 'candidate');
    if (hasCandidate) {
      candidate = readShape(row.candidate, CANDIDATE_REQUIRED, CANDIDATE_OPTIONAL);
      if (candidate === undefined) return invalid();
      if (!isId(candidate.candidateId, 200)) return invalid();
      // 选填键一旦出现必须是字符串（显式 undefined 也不算省略）。
      if (Object.hasOwn(candidate, 'actionText') && typeof candidate.actionText !== 'string') return invalid();
      if (Object.hasOwn(candidate, 'privateNote') && typeof candidate.privateNote !== 'string') return invalid();
    }
    if (row.status === 'candidate') {
      if (!hasCandidate) return invalid();
    } else if (row.status !== 'silent' && hasCandidate) {
      // 失败/超时/取消/缺料/未核行不得带候选，更不能拿沉默占位伪装成主动沉默。
      return invalid();
    }
    entries.set(row.actor, { row, hasCandidate, candidate });
  }
  if (entries.size !== actors.length || actors.some(actor => !entries.has(actor))) return invalid();

  // 按 actors 重排成 07 的 ActorDispatchRow；只保留 048b 协议明确键，不传 selected。
  const traceRows = actors.map(actor => {
    const entry = entries.get(actor);
    const row = { actor: entry.row.actor, status: entry.row.status };
    if (entry.hasCandidate) {
      const candidate = entry.candidate;
      row.candidate = {
        candidateId: candidate.candidateId,
        actor: candidate.actor,
        outcome: candidate.outcome,
        text: candidate.text,
        ...(Object.hasOwn(candidate, 'actionText') ? { actionText: candidate.actionText } : {}),
        ...(Object.hasOwn(candidate, 'privateNote') ? { privateNote: candidate.privateNote } : {}),
      };
    }
    for (const key of ROW_TEXT_KEYS) {
      if (Object.hasOwn(entry.row, key)) row[key] = entry.row[key];
    }
    return row;
  });

  // 版本两键：传入的期望摘要 vs 从新稿原样 UTF-8 求出的真实摘要；错误摘要由 07 固定 version。
  const actualSha256 = `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
  const traced = traceBeatDraft({
    expectedVersionId: textSha256,
    versionId: actualSha256,
    text,
    expected: { sceneId, beat: 1, epoch: 1 },
    beat: { sceneId, beat: 1, epoch: 1, withdrawn: false, rows: traceRows },
  });
  if (traced === null || typeof traced !== 'object' || traced.ok !== true) {
    if (traced !== null && typeof traced === 'object' && traced.ok === false) {
      if (traced.code === 'stale') return scope();
      if (traced.code === 'version') return failure('version');
    }
    return invalid();
  }
  if (!Array.isArray(traced.rows) || traced.rows.length !== actors.length) return invalid();

  // 07 不校验候选 ID 的场/拍/人归属；有效候选的原始编号必须正是本场同人。
  for (const actor of actors) {
    const entry = entries.get(actor);
    if (entry.row.status === 'candidate' && entry.candidate.candidateId !== `${sceneId}:b1:${actor}`) {
      return scope();
    }
  }
  return { ok: true, rows: traced.rows };
}

/**
 * 核对一拍绑定首拍回执的外显候选在后写新稿里的原字痕迹。
 *
 * @param input 未知输入；只读契约字段，不修改、不保留引用、不缓存。
 * @returns 成功 `{ok:true,rows}`（rows 即 07 结果，index 按 actors 顺序）；
 *   失败只有 `{ok:false,code}`，不抛原生异常、不回显原文/人名/编号/路径/异常。
 */
export function checkBeatText(input) {
  try {
    return traceCheck(input);
  } catch {
    // 异常 getter/代理等未预期原生异常一律按结构无效处理，不泄漏异常文本、路径或堆栈。
    return invalid();
  }
}
