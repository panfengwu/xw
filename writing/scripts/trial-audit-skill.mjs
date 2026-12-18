/**
 * 并行 10 S：落笔习性是否真正进入主笔写稿输入。
 *
 * 同步纯函数，只读调用方显式传入的结构化证据；不读文件、会话、环境或时间，
 * 不打印、不缓存、不修改输入。成功只返回 {ok:true,state}，失败只返回 {ok:false,code}。
 */

import { createHash } from 'node:crypto';

const SKILL_NAME = 'writing-author-draft';
const ID_MAX = 200;
const BODY_MAX = 1_000_000;
const SHA256_PATTERN = /^sha256:[0-9a-f]{64}$/u;
const ID_FORBIDDEN = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u;
const INDEX_KEY = /^(?:0|[1-9][0-9]*)$/u;

const invalid = () => ({ ok: false, code: 'invalid' });
const scope = () => ({ ok: false, code: 'scope' });
const state = (value) => ({ ok: true, state: value });

function isPlainObject(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** 只接受普通对象或空原型对象上的自有、可枚举数据属性；键集合必须与白名单完全一致。 */
function ownDataRecord(value, keys) {
  if (!isPlainObject(value)) return null;
  if (Reflect.ownKeys(value).length !== keys.length) return null;
  const result = Object.create(null);
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || !('value' in descriptor) || descriptor.enumerable !== true) return null;
    result[key] = descriptor.value;
  }
  return result;
}

function ownKind(value) {
  if (!isPlainObject(value)) return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(value, 'kind');
  if (descriptor === undefined || !('value' in descriptor) || descriptor.enumerable !== true) return undefined;
  return descriptor.value;
}

/** 只接受稠密数组：下标必须从 0 连续，不允许空洞、额外键、访问器或非枚举下标。 */
function denseArray(value, min, max) {
  if (!Array.isArray(value)) return null;
  const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length');
  if (lengthDescriptor === undefined || !('value' in lengthDescriptor)) return null;
  const length = lengthDescriptor.value;
  if (!Number.isInteger(length) || length < min || length > max) return null;
  const ownKeys = Reflect.ownKeys(value);
  if (ownKeys.length !== length + 1) return null;
  const items = new Array(length);
  const seen = new Array(length).fill(false);
  let sawLength = false;
  for (const key of ownKeys) {
    if (key === 'length') {
      if (sawLength) return null;
      sawLength = true;
      continue;
    }
    if (typeof key !== 'string' || !INDEX_KEY.test(key)) return null;
    if (String(Number(key)) !== key) return null;
    const index = Number(key);
    if (index < 0 || index >= length || seen[index]) return null;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || !('value' in descriptor) || descriptor.enumerable !== true) return null;
    items[index] = descriptor.value;
    seen[index] = true;
  }
  if (!sawLength || seen.some((flag) => !flag)) return null;
  return items;
}

function isId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= ID_MAX
    && value.trim() === value && !ID_FORBIDDEN.test(value);
}

function hasLoneSurrogate(value) {
  for (let index = 0; index < value.length; index += 1) {
    const unit = value.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = index + 1 < value.length ? value.charCodeAt(index + 1) : 0;
      if (next < 0xdc00 || next > 0xdfff) return true;
      index += 1;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      return true;
    }
  }
  return false;
}

function isContent(value) {
  return typeof value === 'string' && value.length <= BODY_MAX && !hasLoneSurrogate(value);
}

function isSha256(value) {
  return typeof value === 'string' && value.length === 71 && SHA256_PATTERN.test(value);
}

function digestOf(text) {
  return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}

export function checkSkillDelivery(input) {
  try {
    const top = ownDataRecord(input, ['sessionId', 'turnId', 'skillSha256', 'events']);
    if (top === null || !isId(top.sessionId) || !isId(top.turnId) || !isSha256(top.skillSha256)) return invalid();
    const rawEvents = denseArray(top.events, 1, 3);
    if (rawEvents === null) return invalid();

    const events = [];
    let requestCount = 0;
    let resultCount = 0;
    let composeCount = 0;
    for (const rawEvent of rawEvents) {
      const kind = ownKind(rawEvent);
      if (kind === 'request') {
        const event = ownDataRecord(rawEvent, ['kind', 'sessionId', 'callId', 'name']);
        if (event === null || event.kind !== kind || !isId(event.sessionId) || !isId(event.callId)
          || event.name !== SKILL_NAME) return invalid();
        requestCount += 1;
        if (requestCount > 1) return invalid();
        events.push({ kind, sessionId: event.sessionId, callId: event.callId });
      } else if (kind === 'result') {
        const event = ownDataRecord(rawEvent, ['kind', 'sessionId', 'callId', 'ok', 'body']);
        if (event === null || event.kind !== kind || !isId(event.sessionId) || !isId(event.callId)
          || typeof event.ok !== 'boolean' || !isContent(event.body)) return invalid();
        resultCount += 1;
        if (resultCount > 1) return invalid();
        events.push({ kind, sessionId: event.sessionId, callId: event.callId, ok: event.ok, body: event.body });
      } else if (kind === 'compose') {
        const event = ownDataRecord(rawEvent, ['kind', 'sessionId', 'turnId', 'inputs']);
        if (event === null || event.kind !== kind || !isId(event.sessionId) || !isId(event.turnId)) return invalid();
        const rawInputs = denseArray(event.inputs, 0, 1);
        if (rawInputs === null) return invalid();
        const inputs = [];
        for (const rawInput of rawInputs) {
          const item = ownDataRecord(rawInput, ['callId', 'body']);
          if (item === null || !isId(item.callId) || !isContent(item.body)) return invalid();
          inputs.push({ callId: item.callId, body: item.body });
        }
        composeCount += 1;
        if (composeCount > 1) return invalid();
        events.push({ kind, sessionId: event.sessionId, turnId: event.turnId, inputs });
      } else {
        return invalid();
      }
    }
    if (composeCount !== 1) return invalid();

    const requestIndex = events.findIndex((event) => event.kind === 'request');
    const resultIndex = events.findIndex((event) => event.kind === 'result');
    const composeIndex = events.findIndex((event) => event.kind === 'compose');
    const request = requestIndex >= 0 ? events[requestIndex] : null;
    const result = resultIndex >= 0 ? events[resultIndex] : null;
    const compose = events[composeIndex];

    for (const event of events) {
      if (event.sessionId !== top.sessionId) return scope();
    }
    if (compose.turnId !== top.turnId) return scope();

    if (result !== null) {
      if (requestIndex < 0 || requestIndex > resultIndex) return invalid();
      if (result.callId !== request.callId) return scope();
    }
    if (compose.inputs.length === 1) {
      if (result === null || resultIndex > composeIndex || result.ok !== true) return invalid();
      if (compose.inputs[0].callId !== result.callId) return scope();
    }

    if (request === null) return state('not_requested');
    if (requestIndex > composeIndex || (result !== null && resultIndex > composeIndex)) return state('late');
    if (result === null) return state('requested');
    if (result.ok !== true) return state('failed');
    if (digestOf(result.body) !== top.skillSha256) return state('different');
    if (compose.inputs.length === 0) return state('not_in_prompt');
    return state(compose.inputs[0].body === result.body ? 'delivered' : 'different');
  } catch {
    return invalid();
  }
}
