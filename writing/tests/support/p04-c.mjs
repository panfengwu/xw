/**
 * 并行 04 · C 线（收件人）：两场实际运行端请求里，某位人物各自收到了什么材料。
 *
 * 只用于测试，不是产品 API；不读盘、不留缓存、不访问别组状态、不签 `verified`。
 * 只比较“实际发给本人的材料”：
 * - 每侧只认实际调用 actor===holder 且 packetOf(call).actor 同人的唯一一份；
 *   无请求、错人、重复、包损坏 → 该侧 null，不是全零；有效包的空桶才为 0。
 * - 只计 perceived.channel === 'saw' / 'heard' 的条数；half_heard/told/inferred 不并入。
 * - ownOutward.items.kind === 'did' 单列，不混进 saw/heard。
 * - priorScene.said / priorScene.heard 按各项 times 加总，旧事不填回本场。
 * - 不比较文字相等，不把候选人/回执/本人 did/本人答复当成别人实收。
 *
 * 输入 first/later 只应传指定拍的实际运行端调用数组（带 actor、prompt）；
 * 同一人物在同一数组里出现多次即视为重复（例如把多拍混在一起），该侧 null。
 */
import { packetOf } from './fake-actor-runtime.mjs';

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const perceptChannels = new Set(['saw', 'heard', 'half_heard', 'told', 'inferred']);

function hasText(value, limit = 600) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= limit;
}

function validCount(item, subtotal) {
  return isPlainObject(item) && Number.isSafeInteger(item.times) && item.times > 0
    && Number.isSafeInteger(subtotal + item.times);
}

/**
 * 从一份已由真实 packetOf 解析出的材料包读取计数。
 * 只读白名单字段；缺关键字段或行结构损坏 → null（该侧 null）。
 */
function readPacket(packet, holder) {
  if (!isPlainObject(packet)) return null;
  if (packet.actor !== holder) return null;
  const perceived = packet.perceived;
  if (!Array.isArray(perceived)) return null;

  let saw = 0;
  let heard = 0;
  for (const row of perceived) {
    if (!isPlainObject(row)) return null;
    const { channel } = row;
    if (!perceptChannels.has(channel) || !hasText(row.fragment)) return null;
    if (row.recognizedFrom !== undefined && !hasText(row.recognizedFrom, 80)) return null;
    if (channel === 'saw') saw += 1;
    else if (channel === 'heard') heard += 1;
  }

  let did = 0;
  if (Object.hasOwn(packet, 'ownOutward')) {
    const outward = packet.ownOutward;
    if (!isPlainObject(outward) || !Array.isArray(outward.items)) return null;
    for (const item of outward.items) {
      if (!isPlainObject(item)) return null;
      if (!['did', 'said'].includes(item.kind) || !hasText(item.text)) return null;
      if (item.kind === 'did') did += 1;
    }
  }

  let priorSaid = 0;
  let priorHeard = 0;
  if (Object.hasOwn(packet, 'priorScene')) {
    const prior = packet.priorScene;
    if (!isPlainObject(prior) || !Array.isArray(prior.said) || !Array.isArray(prior.heard)) return null;
    for (const item of prior.said) {
      if (!validCount(item, priorSaid) || !hasText(item.text)) return null;
      priorSaid += item.times;
    }
    for (const item of prior.heard) {
      if (!validCount(item, priorHeard) || !hasText(item.fragment)) return null;
      if (!['heard', 'half_heard'].includes(item.channel)) return null;
      if (item.recognizedFrom !== undefined
          && (item.channel !== 'heard' || !hasText(item.recognizedFrom, 80))) return null;
      priorHeard += item.times;
    }
  }

  return { saw, heard, did, priorSaid, priorHeard };
}

/**
 * 在一场实际运行端调用数组里核对 holder 的唯一一份材料包。
 * 只解析 actor===holder 的调用；别人调用即使带同名片段也不算本人收件。
 */
function sideSnapshot(calls, holder) {
  if (!Array.isArray(calls)) return null;
  if (!hasText(holder, 80)) return null;

  let snapshot = null;
  let matches = 0;
  for (const call of calls) {
    if (!isPlainObject(call)) return null;
    let actor;
    try {
      actor = call.actor;
    } catch {
      return null;
    }
    if (actor !== holder) continue;
    matches += 1;
    if (matches > 1) return null;
    let packet;
    try {
      packet = packetOf(call);
    } catch {
      return null;
    }
    const parsed = readPacket(packet, holder);
    if (parsed === null) return null;
    snapshot = parsed;
  }
  return snapshot;
}

/**
 * 核对两场实际运行端调用里 holder 各自收到的材料。
 * @param {{first?: unknown, later?: unknown, holder?: unknown}} input
 *   first/later 为两场各自指定拍的实际运行端调用数组（有 actor、prompt）；holder 为精确编号。
 * @returns {{first: {saw:number,heard:number,did:number,priorSaid:number,priorHeard:number}|null,
 *            later: {saw:number,heard:number,did:number,priorSaid:number,priorHeard:number}|null}}
 *   只含编号计数的普通 JSON；任一侧无请求/错人/重复/包损坏即 null，不抛异常。
 */
export function traceReceiver(input) {
  try {
    if (!isPlainObject(input)) return { first: null, later: null };
    const holder = input.holder;
    // 坏包或读取异常只影响本侧，不抹掉另一场的实际证据。
    const read = key => {
      try { return sideSnapshot(input[key], holder); } catch { return null; }
    };
    return { first: read('first'), later: read('later') };
  } catch {
    return { first: null, later: null };
  }
}
