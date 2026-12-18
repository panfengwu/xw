/**
 * E｜主笔交稿与交付文本身份（并行 10，0.2.48 基线）。
 *
 * 只回答一件事：同一位主笔某一次交稿的回执，与验收端收到的正文，
 * 是否就是事前独立封存的那一份。不寻找会话、不打开作品、不要求正文已注册，
 * 也不以“像不像小说”作任何判断。
 *
 * 纯函数：不读盘、不读会话、不读环境、不打印、不联网、不缓存、不改输入。
 * 只用 Node 内建：摘要按原样 UTF-8 求 Node SHA-256，字节数按同一 UTF-8 口径。
 * 失败只返回 {ok:false,code}；成功只返回 {ok:true,units,bytes}，不回显正文、摘要或编号。
 *
 * 判定顺序：
 * 1. 结构与类型（普通对象/空原型、精确白名单、自有可枚举数据属性、字段类型与越限）→ invalid；
 * 2. 身份（receipt.sessionId/turnId 与给定期望逐字相同）→ scope；
 * 3. 状态 stopped/failed → incomplete（即使有成段文字或停止说明，空串仍须是合法字符串）；
 * 4. completed 两端都必须含非空白字符 → invalid；
 * 5. 回执正文与验收正文逐字相同 → version；原样 UTF-8 的 SHA-256 与事前封存的 textSha256 相同 → version；
 * 6. 成功返回 JS 长度 units 与 UTF-8 字节数 bytes。
 *
 * 不裁边、不折叠空白、不剥 BOM、不做换行或 Unicode 归一、不模糊匹配。
 */

import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';

const ROOT_KEYS = ['sessionId', 'turnId', 'textSha256', 'receipt', 'text'];
const RECEIPT_KEYS = ['sessionId', 'turnId', 'status', 'text'];
const STATUSES = ['completed', 'stopped', 'failed'];

/** 共用契约：编号默认最长 200 个 JS 单元。 */
const MAX_ID = 200;
/** 共用契约：成稿字符串最长 1,000,000 个 JS 单元。 */
const MAX_TEXT = 1_000_000;
/** 共用契约：sha256: 加 64 个小写十六进制。 */
const SHA256_PATTERN = /^sha256:[0-9a-f]{64}$/u;
/** 编号禁止控制字符与行/段分隔符；与 048b 既有 label 口径一致。 */
const CONTROL = /[\p{Cc}\u2028\u2029]/u;

function failure(code) {
  return { ok: false, code };
}

/**
 * 精确白名单读取：只接受普通对象或空原型对象，所有键必须自有无符号、
 * 可枚举、是数据属性（不读继承字段，不调用访问器），不得缺键或多键。
 * 返回原对象供调用处读取，失败返回 undefined。
 */
function exactRecord(value, keys) {
  if (typeof value !== 'object' || value === null) return undefined;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return undefined;
  const names = Object.getOwnPropertyNames(value);
  if (names.length !== keys.length) return undefined;
  if (Object.getOwnPropertySymbols(value).length !== 0) return undefined;
  for (const key of keys) {
    if (!Object.hasOwn(value, key)) return undefined;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined) return undefined;
    if (descriptor.get !== undefined || descriptor.set !== undefined) return undefined;
    if (Object.hasOwn(descriptor, 'get') || Object.hasOwn(descriptor, 'set')) return undefined;
    if (!Object.hasOwn(descriptor, 'value')) return undefined;
    if (descriptor.enumerable !== true) return undefined;
  }
  for (const name of names) {
    if (!keys.includes(name)) return undefined;
  }
  return value;
}

/** 编号：非空字符串、无首尾空白、无控制符或 U+2028/U+2029，最长 200 JS 单元。 */
function isId(value) {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= MAX_ID
    && value.trim() === value
    && !CONTROL.test(value);
}

/** 摘要：sha256: 加 64 个小写十六进制。 */
function isDigest(value) {
  return typeof value === 'string' && SHA256_PATTERN.test(value);
}

function isStatus(value) {
  return typeof value === 'string' && STATUSES.includes(value);
}

/** 拒绝孤立的高/低代理项；合法的代理对（非 BMP 字符）照常允许。 */
function hasLoneSurrogate(value) {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      index += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

/** 文本：合法字符串、不超长、不含孤立代理项；空白检查由状态分支决定。 */
function isText(value) {
  return typeof value === 'string'
    && value.length <= MAX_TEXT
    && !hasLoneSurrogate(value);
}

/** 至少一个非空白字符；不改变原字符串。 */
function hasNonWhitespace(value) {
  return value.trim().length > 0;
}

/** 同步核验主笔交稿与验收文本；不抛原生异常，不修改输入。 */
export function checkWriterText(input) {
  try {
    const root = exactRecord(input, ROOT_KEYS);
    if (root === undefined) return failure('invalid');
    const { sessionId, turnId, textSha256, receipt, text } = root;
    if (!isId(sessionId) || !isId(turnId)) return failure('invalid');
    if (!isDigest(textSha256)) return failure('invalid');

    const delivered = exactRecord(receipt, RECEIPT_KEYS);
    if (delivered === undefined) return failure('invalid');
    const {
      sessionId: receiptSessionId,
      turnId: receiptTurnId,
      status,
      text: receiptText,
    } = delivered;
    if (!isId(receiptSessionId) || !isId(receiptTurnId)) return failure('invalid');
    if (!isStatus(status)) return failure('invalid');
    if (!isText(text) || !isText(receiptText)) return failure('invalid');

    // 身份先于正文、状态与摘要：错会话或错轮次，即使同文同摘要也一律 scope。
    if (receiptSessionId !== sessionId || receiptTurnId !== turnId) return failure('scope');

    // 停止或失败不是成稿；有成段文字、停止说明或空串都不改变这一点。
    if (status !== 'completed') return failure('incomplete');

    // completed 两端都必须含非空白字符；先验有效性，避免“空稿同文同摘要”被当成成功。
    if (!hasNonWhitespace(text) || !hasNonWhitespace(receiptText)) return failure('invalid');

    // 逐字一致先于摘要：正文有任何增删改（含首尾换行、BOM、组合音标差异）都不裁边、不归一。
    if (receiptText !== text) return failure('version');

    // 摘要只认事前独立封存值，按原样 UTF-8 求 Node SHA-256；不默认加换行。
    const actual = `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
    if (actual !== textSha256) return failure('version');

    return { ok: true, units: text.length, bytes: Buffer.byteLength(text, 'utf8') };
  } catch {
    return failure('invalid');
  }
}
