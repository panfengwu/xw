/**
 * 并行 10 C｜同一场景两批请求，只有获准的本人多一条（0.2.48 基线）。
 *
 * 只回答一件事：两臂运行端实际记录的最终 actorPrompt 字符串，按 actor 归位后，
 * 是不是“control 每人 memories 为空；variant 只在获准的那一人多出恰好一条
 * {text:grant.text, channel:'witnessed', belief:grant.belief, memory:'remembers'}，
 * 其余逐字不变”。不寻找会话、不读作品、不打开文件、不读环境或时间，不打印、
 * 不联网、不缓存、不追踪；被导入时零执行副作用，不修改输入；失败只返回
 * {ok:false,code}，成功只返回 {ok:true,changedIndex}，不回显姓名、正文或提示。
 *
 * 只用 048b 已有的 actorPrompt 重建提示；不自己重写提示文本或缩进。
 * 判定顺序（多处同时坏时只保证失败，不承诺优先级）：
 * 1. 结构/类型/白名单/越限/孤立代理项、提示不是真实 actorPrompt(packet) 形式、
 *    材料包不是绑定首拍形状 → invalid；
 * 2. 请求名单缺人、重人、名单外、grant 指向名单外、提示内 actor 与外层不一致 → scope；
 * 3. 控制臂某人 memories 非空、目标人多/少/错一条、非目标或其它字段有变 → delta。
 *
 * 判定口径：
 * - 三种数组（memories/relationships/perceived）与 present 必须是数组；绑定首拍
 *   relationships 必须为空数组，situation 不得带 atCut，包上不得带 priorHeard、
 *   priorSaid、ownOutward；只另许 priorScene、priorActions。
 * - present 只能是 actors 名单内、不含本人、不重复的姓名；location 不能为空。
 * - 现场感知与可选旧说听、动作内部由 048b 生成：只核到“受信 JSON 原样比较”为止，
 *   不重判渠道、认源、计数、条目字段是否合法；但整个提示输入不接受孤立代理项。
 * - 目标人：先核 variant 的 memories 精确为那一条（恰为四键、值相符、无来源字段），
 *   再把目标 packet 按原键序只把 memories 还原为 []，用原 actorPrompt 重建后与
 *   control 逐字比较；非目标直接逐字比较两臂提示。不对整篇做字符串替换或截取。
 * - control 与 variant 的请求项顺序可以不同；按 actors 归位，changedIndex 取 actors 下标。
 */

import { actorPrompt } from '../dist/domain/actor-context.js';

/** 048b actorPrompt 的固定首行（不含换行）。 */
const PROMPT_HEAD = '只反应眼前这一拍。仅使用下面的本角色材料：';
/** 共用契约：prompt 输入最长 1,000,000 个 JS 单元。 */
const PROMPT_MAX = 1_000_000;
/** 共用契约：姓名最长 80 个 JS 单元。 */
const NAME_MAX = 80;
/** 共用契约：actors 是 1–8 个互异姓名的有序稠密数组。 */
const ACTORS_MIN = 1;
const ACTORS_MAX = 8;
/** 共用契约：grant.text 为 1–600 个 JS 单元。 */
const GRANT_TEXT_MAX = 600;
/** 共用契约：grant.belief 白名单。 */
const BELIEFS = ['believes', 'doubts', 'rejects', 'unknown'];
/** 与 048b 既有 label 口径一致：编号/人名不得含控制字符或行/段分隔符。 */
const FORBIDDEN_IN_NAME = /[\p{Cc}\u2028\u2029]/u;
/** 数组自身键只许规范十进制下标与 length。 */
const CANONICAL_INDEX = /^(?:0|[1-9][0-9]*)$/u;
/** 目标记忆条目只许这四个字段（值由 grant 精确决定）。 */
const MEMORY_KEYS = ['text', 'channel', 'belief', 'memory'];
/** 绑定首拍材料包：必含与只另许的顶层键。 */
const PACKET_REQUIRED = ['version', 'actor', 'situation', 'memories', 'relationships', 'perceived'];
const PACKET_OPTIONAL = ['priorScene', 'priorActions'];
/** situation 的必含与可省略键；atCut 属旧路径，绑定首拍不得出现。 */
const SITUATION_REQUIRED = ['location', 'present'];
const SITUATION_OPTIONAL = ['doing'];
/** 不设数组长度上限的占位；真正的上限来自 actors 一一对应与绑定首拍字段。 */
const NO_LIMIT = Number.MAX_SAFE_INTEGER;

function failure(code) {
  return { ok: false, code };
}

/** 普通对象：只接受 Object.prototype 或 null 原型；数组、类实例、日期等都不算。 */
function isPlainObject(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** 拒绝孤立的高/低代理项；合法代理对（非 BMP 字符）照常允许。 */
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

/** 已解析的提示输入（含受信 JSON 内部）任一字符串/键含孤立代理项即 invalid。 */
function hasLoneSurrogateDeep(value, seen = new Set()) {
  if (typeof value === 'string') return hasLoneSurrogate(value);
  if (typeof value !== 'object' || value === null) return false;
  if (seen.has(value)) return false;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) {
      if (hasLoneSurrogateDeep(item, seen)) return true;
    }
    return false;
  }
  for (const key of Object.keys(value)) {
    if (hasLoneSurrogate(key)) return true;
    if (hasLoneSurrogateDeep(value[key], seen)) return true;
  }
  return false;
}

/**
 * 读取普通对象上的精确白名单：键集合必须恰为 required 加 optional，且全部是
 * 自有、可枚举、数据属性；不读继承字段、不调用访问器、不读取 symbol 或不可枚举键。
 * 只从描述符取值一次，返回空原型副本；任何不符返回 undefined。
 */
function readRecord(value, required, optional = []) {
  if (!isPlainObject(value)) return undefined;
  const keys = Reflect.ownKeys(value);
  if (keys.length < required.length || keys.length > required.length + optional.length) return undefined;
  const result = Object.create(null);
  let count = 0;
  for (const key of keys) {
    if (typeof key !== 'string') return undefined;
    if (!required.includes(key) && !optional.includes(key)) return undefined;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || !Object.hasOwn(descriptor, 'value')) return undefined;
    if (Object.hasOwn(descriptor, 'get') || Object.hasOwn(descriptor, 'set')) return undefined;
    if (descriptor.enumerable !== true) return undefined;
    result[key] = descriptor.value;
    count += 1;
  }
  if (count !== keys.length) return undefined;
  for (const key of required) {
    if (!Object.hasOwn(result, key)) return undefined;
  }
  return result;
}

/**
 * 只接受稠密数组：0..length-1 全部为自身、可枚举数据属性，自身键只许这些下标与 length；
 * 空洞、访问器、额外键（含 symbol 与不可枚举）、非规范下标或越限一律拒绝。
 */
function denseArray(value, min, max) {
  if (!Array.isArray(value)) return undefined;
  const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length');
  if (lengthDescriptor === undefined || !Object.hasOwn(lengthDescriptor, 'value')) return undefined;
  const length = lengthDescriptor.value;
  if (!Number.isSafeInteger(length) || length < min || length > max) return undefined;
  const keys = Reflect.ownKeys(value);
  if (keys.length !== length + 1) return undefined;
  const items = new Array(length);
  const seen = new Array(length).fill(false);
  let sawLength = false;
  for (const key of keys) {
    if (key === 'length') {
      if (sawLength) return undefined;
      sawLength = true;
      continue;
    }
    if (typeof key !== 'string' || !CANONICAL_INDEX.test(key)) return undefined;
    const index = Number(key);
    if (!Number.isSafeInteger(index) || index < 0 || index >= length || seen[index]) return undefined;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || !Object.hasOwn(descriptor, 'value')) return undefined;
    if (Object.hasOwn(descriptor, 'get') || Object.hasOwn(descriptor, 'set')) return undefined;
    if (descriptor.enumerable !== true) return undefined;
    items[index] = descriptor.value;
    seen[index] = true;
  }
  if (!sawLength || seen.some((flag) => !flag)) return undefined;
  return items;
}

/** 姓名：非空、首尾无空白、无控制符或 U+2028/U+2029、无孤立代理项，最长 80 JS 单元。 */
function isName(value) {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= NAME_MAX
    && value.trim() === value
    && !FORBIDDEN_IN_NAME.test(value)
    && !hasLoneSurrogate(value);
}

/** prompt 输入字符串：合法字符串、不超过 1,000,000 JS 单元、不含孤立代理项。 */
function isPromptString(value) {
  return typeof value === 'string' && value.length <= PROMPT_MAX && !hasLoneSurrogate(value);
}

/**
 * grant.text：1–600 JS 单元、含至少一个非空白字符、无孤立代理项；按原样保留，
 * 不裁边、不折叠、不做 Unicode 归一，也不接受孤儿代理项。
 */
function isGrantText(value) {
  return typeof value === 'string'
    && value.length >= 1
    && value.length <= GRANT_TEXT_MAX
    && value.trim().length > 0
    && !hasLoneSurrogate(value);
}

/** 目标人的 memories 必须精确为唯一一条四键记忆，不接受多来源字段、少字段或第二条。 */
function isExpectedMemory(memories, grant) {
  if (memories.length !== 1) return false;
  const memory = memories[0];
  if (!isPlainObject(memory)) return false;
  const keys = Reflect.ownKeys(memory);
  if (keys.length !== MEMORY_KEYS.length) return false;
  for (const key of keys) {
    if (typeof key !== 'string' || !MEMORY_KEYS.includes(key)) return false;
  }
  return memory.text === grant.text
    && memory.channel === 'witnessed'
    && memory.belief === grant.belief
    && memory.memory === 'remembers';
}

/**
 * 解析并核一件最终请求：只按现有首行分隔，JSON 必须可解析，用原 actorPrompt
 * 重建后逐字一致（前后附文、截断、改缩进、第二段、重键都会在这里失败）。
 * 再核绑定首拍材料包结构；通过返回原 packet（保留解析后的键序），否则 undefined。
 */
function parsePrompt(prompt, actors) {
  if (!isPromptString(prompt)) return undefined;
  const newline = prompt.indexOf('\n');
  if (newline < 0 || prompt.slice(0, newline) !== PROMPT_HEAD) return undefined;
  let packet;
  try {
    packet = JSON.parse(prompt.slice(newline + 1));
  } catch {
    return undefined;
  }
  // 整个提示输入不接受孤立代理项（含 JSON 转义解出的内容）；合法代理对不受影响。
  if (hasLoneSurrogateDeep(packet)) return undefined;
  const record = readRecord(packet, PACKET_REQUIRED, PACKET_OPTIONAL);
  if (record === undefined) return undefined;
  if (record.version !== 1) return undefined;
  if (typeof record.actor !== 'string') return undefined;

  const situation = readRecord(record.situation, SITUATION_REQUIRED, SITUATION_OPTIONAL);
  if (situation === undefined) return undefined;
  if (typeof situation.location !== 'string' || situation.location.length === 0
    || situation.location.trim().length === 0) return undefined;
  if (Object.hasOwn(situation, 'doing') && typeof situation.doing !== 'string') return undefined;

  const present = denseArray(situation.present, 0, NO_LIMIT);
  if (present === undefined) return undefined;
  const seenPresent = new Set();
  for (const name of present) {
    if (typeof name !== 'string' || !actors.includes(name) || name === record.actor || seenPresent.has(name)) {
      return undefined;
    }
    seenPresent.add(name);
  }

  // 三种数组必须为数组；绑定首拍 relationships 必须为空数组。
  const memories = denseArray(record.memories, 0, NO_LIMIT);
  if (memories === undefined) return undefined;
  const relationships = denseArray(record.relationships, 0, NO_LIMIT);
  if (relationships === undefined || relationships.length !== 0) return undefined;
  const perceived = denseArray(record.perceived, 0, NO_LIMIT);
  if (perceived === undefined) return undefined;

  // 仅另许的旧说听/动作桶：只核到受信 JSON 的对象与数组形状，条目内部不重判。
  if (Object.hasOwn(record, 'priorScene')) {
    const priorScene = readRecord(record.priorScene, ['said', 'heard']);
    if (priorScene === undefined) return undefined;
    if (denseArray(priorScene.said, 0, NO_LIMIT) === undefined) return undefined;
    if (denseArray(priorScene.heard, 0, NO_LIMIT) === undefined) return undefined;
  }
  if (Object.hasOwn(record, 'priorActions')) {
    const priorActions = readRecord(record.priorActions, ['did', 'saw']);
    if (priorActions === undefined) return undefined;
    if (denseArray(priorActions.did, 0, NO_LIMIT) === undefined) return undefined;
    if (denseArray(priorActions.saw, 0, NO_LIMIT) === undefined) return undefined;
  }

  // 必须正好是原 actorPrompt(packet) 的逐字输出。
  if (actorPrompt(packet) !== prompt) return undefined;
  return packet;
}

/**
 * 读一臂请求数组：稠密数组、每项精确 {actor,prompt}；缺人/重人/名单外 → scope。
 * 返回按 actors 顺序归位后的项；prompt 只先核字符串类型与长度，稍后再解析。
 */
function readArm(value, actors) {
  const rawItems = denseArray(value, 0, NO_LIMIT);
  if (rawItems === undefined) return { code: 'invalid' };
  const items = [];
  for (const rawItem of rawItems) {
    const record = readRecord(rawItem, ['actor', 'prompt']);
    if (record === undefined) return { code: 'invalid' };
    if (!isName(record.actor) || !isPromptString(record.prompt)) return { code: 'invalid' };
    items.push({ actor: record.actor, prompt: record.prompt });
  }
  const byActor = new Map();
  for (const item of items) {
    if (!actors.includes(item.actor)) return { code: 'scope' };
    if (byActor.has(item.actor)) return { code: 'scope' };
    byActor.set(item.actor, item);
  }
  if (byActor.size !== actors.length) return { code: 'scope' };
  const ordered = [];
  for (const actor of actors) {
    const item = byActor.get(actor);
    if (item === undefined) return { code: 'scope' };
    ordered.push(item);
  }
  return { items: ordered };
}

/**
 * 同步核对两臂最终请求是否只差获准本人的一条本人记忆。
 *
 * @param input 普通对象 {actors, grant, control, variant}；control/variant 各为稠密
 *   {actor,prompt} 数组，按 actor 与 actors 一一对应；grant 为 null 或 {actor,text,belief}。
 * @returns 成功精确 {ok:true,changedIndex}（按 actors 下标；无变量为 null）；
 *   失败精确 {ok:false,code}（invalid/scope/delta）。不修改输入，不抛原生异常。
 */
export function compareActorInputs(input) {
  try {
    const root = readRecord(input, ['actors', 'grant', 'control', 'variant']);
    if (root === undefined) return failure('invalid');

    const rawActors = denseArray(root.actors, ACTORS_MIN, ACTORS_MAX);
    if (rawActors === undefined) return failure('invalid');
    const actors = [];
    const seenActors = new Set();
    for (const name of rawActors) {
      if (!isName(name) || seenActors.has(name)) return failure('invalid');
      seenActors.add(name);
      actors.push(name);
    }

    // grant 先核结构；合法的名单外指向属于身份不符 scope。
    let grant = null;
    if (root.grant !== null) {
      const record = readRecord(root.grant, ['actor', 'text', 'belief']);
      if (record === undefined) return failure('invalid');
      if (!isName(record.actor) || !isGrantText(record.text) || !BELIEFS.includes(record.belief)) {
        return failure('invalid');
      }
      grant = record;
    }
    let changedIndex = null;
    if (grant !== null) {
      changedIndex = actors.indexOf(grant.actor);
      if (changedIndex < 0) return failure('scope');
    }

    const control = readArm(root.control, actors);
    if (control.code !== undefined) return failure(control.code);
    const variant = readArm(root.variant, actors);
    if (variant.code !== undefined) return failure(variant.code);

    // 逐人解析提示，核“提示内 actor = 外层 actor”；两边提示都必须是真的 actorPrompt。
    const controlPackets = [];
    const variantPackets = [];
    for (let index = 0; index < actors.length; index += 1) {
      const controlItem = control.items[index];
      const controlPacket = parsePrompt(controlItem.prompt, actors);
      if (controlPacket === undefined) return failure('invalid');
      if (controlPacket.actor !== controlItem.actor) return failure('scope');
      controlPackets.push(controlPacket);
      const variantItem = variant.items[index];
      const variantPacket = parsePrompt(variantItem.prompt, actors);
      if (variantPacket === undefined) return failure('invalid');
      if (variantPacket.actor !== variantItem.actor) return failure('scope');
      variantPackets.push(variantPacket);
    }

    // 控制臂每人 memories 必须为空；否则不是“只多一条”的对照，按偏离唯一变量处理。
    for (let index = 0; index < actors.length; index += 1) {
      if (controlPackets[index].memories.length !== 0) return failure('delta');
    }

    if (grant === null) {
      // 无变量：两端所有人逐字一致，changedIndex 为 null。
      for (let index = 0; index < actors.length; index += 1) {
        if (control.items[index].prompt !== variant.items[index].prompt) return failure('delta');
      }
      return { ok: true, changedIndex: null };
    }

    for (let index = 0; index < actors.length; index += 1) {
      if (index === changedIndex) {
        // 目标人：variant 必须恰好是那一条记忆；按原键序只还原 memories 后与 control 逐字相等。
        if (!isExpectedMemory(variantPackets[index].memories, grant)) return failure('delta');
        const restored = { ...variantPackets[index], memories: [] };
        if (actorPrompt(restored) !== control.items[index].prompt) return failure('delta');
      } else if (control.items[index].prompt !== variant.items[index].prompt) {
        // 非目标人：逐字比较；换人夹带、现场或旧说听变化都在这里失败。
        return failure('delta');
      }
    }
    return { ok: true, changedIndex };
  } catch {
    // 坏 getter、代理或异常读取一律按坏输入处理，不向调用方抛出原生异常。
    return failure('invalid');
  }
}
