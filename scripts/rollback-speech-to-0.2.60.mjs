#!/usr/bin/env node
/**
 * 0.2.61-05A → 0.2.60 的离线试读书位兼容副本工具（只做副本，不改宿主存储）。
 *
 * 输入是一份离线导出的 writing_trial_progress 记录快照：
 *   { format: "dsh-writing-trial-progress-records-export-v1", records: [{ key, record }] }
 * 输出的目录与输入完全分离；输入文件只读，原记录不会被覆盖、清空或降级。
 *
 * 对带 speech 的 v1/v2 记录，兼容副本只删除顶层 speech 并按 0.2.60 的旧校验和口径重算 checksum；
 * 其余字段（selected/正文/章/carry/代次/身份）原样保留。旧 0.2.60 因此能读回同一合法选版与正文，
 * 但副本不再包含新版最小说听，不能当成含说听的无损续写。v1 与 v2 的旧校验和都按 0.2.60 的
 * payload 计算；测试会用封存 0.2.60 包里的实际 parse/verify 函数再验一次。
 *
 * 用法：
 *   node scripts/rollback-speech-to-0.2.60.mjs <records-export.json> <兼容副本目录>
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseDialogueVersion } from '../dist/domain/full-cast-dialogue.js';
import {
  continuityChecksum, parseContinuityRecord, verifyContinuityBookRecord,
} from '../dist/adapters/desktop/continuity-book.js';
import { createTrialSelection } from '../dist/application/trial-progress.js';
import {
  TRIAL_CONSENT_VERSION, TRIAL_LINE, TRIAL_RECORD_VERSION,
} from '../dist/application/trial-progress-contract.js';

export const LEGACY_BOOKS_EXPORT_FORMAT = 'dsh-writing-trial-progress-records-export-v1';
export const LEGACY_BOOKS_COMPAT_FORMAT = 'dsh-writing-trial-progress-compat-0.2.60-v1';

const CONTINUITY_RECORD_VERSION = 2;
const V1_RECORD_KEYS = [
  'recordVersion', 'bookId', 'workspaceId', 'canonicalDirDigest', 'trialLine', 'consentVersion',
  'grantedAtIso', 'selected', 'textSha256', 'revisionCount', 'checksum',
];
const V1_SELECTED_KEYS = [
  'sessionId', 'draftId', 'revision', 'chapterTitle', 'text',
  'reviewCallId', 'previewCallId', 'previewedAt',
];
const V1_PAYLOAD_VERSION = 'writing-trial-progress-record-v1';

function sha256(text) {
  return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}
function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function hasExactKeys(value, required, optional = []) {
  const keys = Object.keys(value);
  return required.every(key => Object.hasOwn(value, key))
    && keys.every(key => required.includes(key) || optional.includes(key));
}
function recordVersionOf(record) {
  return record?.recordVersion;
}

/**
 * 0.2.60 的 v1 checksumPayload：与旧 application/trial-progress.js 逐字段同序。
 * 不含 speech；这就是删除 speech 后的旧版可读校验和。
 */
export function legacyV1Checksum(record) {
  const selected = record.selected;
  return sha256(JSON.stringify({
    v: V1_PAYLOAD_VERSION,
    workspaceId: record.workspaceId,
    canonicalDirDigest: record.canonicalDirDigest,
    sessionId: selected.sessionId,
    draftId: selected.draftId,
    revision: selected.revision,
    reviewCallId: selected.reviewCallId,
    previewCallId: selected.previewCallId,
    textSha256: record.textSha256,
    chapterTitle: selected.chapterTitle,
    bookId: record.bookId,
    trialLine: record.trialLine,
    consentVersion: record.consentVersion,
    grantedAtIso: record.grantedAtIso,
    previewedAt: selected.previewedAt,
    revisionCount: record.revisionCount,
  }));
}

/** 0.2.60 的 v2 checksumPayload 与当前实现唯一差别是当前可选的 speech 字段；删 speech 后同形。 */
export function legacyV2Checksum(record) {
  const { checksum: _checksum, speech: _speech, ...base } = record;
  return continuityChecksum(base);
}

function validationFailure(message) {
  return { ok: false, error: message };
}

function validateV1Record(record, key) {
  if (!hasExactKeys(record, V1_RECORD_KEYS, ['speech'])) {
    return validationFailure('v1 试读书位字段形状不受支持（缺字段、未知字段或 speech 形状错误）');
  }
  if (record.recordVersion !== TRIAL_RECORD_VERSION) return validationFailure('recordVersion 不是已知的 v1');
  if (!isPlainObject(record.selected) || !hasExactKeys(record.selected, V1_SELECTED_KEYS)
    || Object.keys(record.selected).length !== V1_SELECTED_KEYS.length) {
    return validationFailure('v1 selected 字段形状不受支持');
  }
  if (record.bookId !== key) return validationFailure('记录 bookId 与快照键不一致');
  if (record.trialLine !== TRIAL_LINE || record.consentVersion !== TRIAL_CONSENT_VERSION) {
    return validationFailure('v1 试读身份/许可版本不受支持');
  }
  let speech;
  if (Object.hasOwn(record, 'speech')) {
    speech = parseDialogueVersion(record.speech);
    if (speech === undefined) return validationFailure('v1 speech 字段损坏或形状不受支持');
  }
  const selection = createTrialSelection({ now: () => 0, nextId: prefix => `${prefix}-probe`, sha256 });
  const verified = selection.verifyRecord(record, {
    workspaceId: record.workspaceId,
    canonicalDirDigest: record.canonicalDirDigest,
    trialLine: record.trialLine,
    consentVersion: record.consentVersion,
  });
  if ('ok' in verified) return validationFailure(`v1 原记录校验和、正文或来源不一致：${verified.message}`);
  if (verified.revision !== record.selected.revision || verified.text !== record.selected.text) {
    return validationFailure('v1 原记录读回的正文/版本与 selected 不一致');
  }
  return { ok: true, speechPresent: speech !== undefined, speech };
}

function validateV2Record(record, key) {
  let parsed;
  try {
    parsed = parseContinuityRecord(record);
  } catch {
    return validationFailure('v2 试读书位字段形状不受支持或 speech 损坏');
  }
  if (parsed.recordVersion !== CONTINUITY_RECORD_VERSION) return validationFailure('recordVersion 不是已知的 v2');
  if (parsed.bookId !== key) return validationFailure('记录 bookId 与快照键不一致');
  const verified = verifyContinuityBookRecord(parsed, {
    workspaceId: parsed.workspaceId,
    canonicalDirDigest: parsed.canonicalDirDigest,
    trialLine: parsed.trialLine,
    consentVersion: parsed.consentVersion,
  }, key);
  if (!verified.ok) return validationFailure(`v2 原记录校验和、身份或来源不一致（${verified.code}）`);
  return { ok: true, speechPresent: parsed.speech !== undefined, speech: parsed.speech };
}

function buildCompatRecord(record, key) {
  const version = recordVersionOf(record);
  const validation = version === TRIAL_RECORD_VERSION
    ? validateV1Record(record, key)
    : version === CONTINUITY_RECORD_VERSION ? validateV2Record(record, key) : validationFailure('recordVersion 不是受支持的 v1/v2');
  if (!validation.ok) return validation;
  if (validation.speechPresent !== true) {
    return validationFailure('该 v1/v2 记录没有 speech 字段；本工具只处理带 speech 的新版试读书位');
  }
  const { speech: _speech, checksum: _checksum, ...base } = record;
  const compat = {
    ...base,
    checksum: version === TRIAL_RECORD_VERSION ? legacyV1Checksum(record) : legacyV2Checksum(record),
  };
  // 用当前读端再核副本：删说听后它也必须仍是结构、身份、校验和、正文都一致的可读记录。
  if (version === TRIAL_RECORD_VERSION) {
    const selection = createTrialSelection({ now: () => 0, nextId: prefix => `${prefix}-probe`, sha256 });
    const verified = selection.verifyRecord(compat, {
      workspaceId: compat.workspaceId,
      canonicalDirDigest: compat.canonicalDirDigest,
      trialLine: compat.trialLine,
      consentVersion: compat.consentVersion,
    });
    if ('ok' in verified) return validationFailure('兼容副本未通过当前 v1 读端复核，未写出');
  } else {
    const verified = verifyContinuityBookRecord(compat, {
      workspaceId: compat.workspaceId,
      canonicalDirDigest: compat.canonicalDirDigest,
      trialLine: compat.trialLine,
      consentVersion: compat.consentVersion,
    }, compat.bookId);
    if (!verified.ok) return validationFailure('兼容副本未通过当前 v2 读端复核，未写出');
  }
  if (Object.hasOwn(compat, 'speech')) return validationFailure('兼容副本仍含 speech，未写出');
  return {
    ok: true,
    compat,
    recordVersion: version,
    sourceChecksum: record.checksum,
    compatChecksum: compat.checksum,
    speechSha256: sha256(JSON.stringify(record.speech)),
  };
}

async function exists(path) {
  try { await stat(path); return true; } catch (error) {
    if (error && error.code === 'ENOENT') return false;
    throw error;
  }
}
async function ensureEmptyDirectory(path) {
  if (await exists(path)) {
    if ((await readdir(path)).length > 0) throw new Error(`兼容副本目录已存在且非空：${path}`);
    return;
  }
  await mkdir(path, { recursive: true });
}

function readmeText({ sourceRecordsSha256, records, now }) {
  return [
    '# 0.2.60 试读书位兼容副本（不是正式降级）',
    '',
    `生成时间：${now}`,
    `源记录快照 SHA-256：${sourceRecordsSha256}`,
    '',
    '这是从当前 0.2.60+05A 试读书位快照另存的 0.2.60 兼容副本，不是宿主存储迁移。',
    '原记录/原快照没有被修改、覆盖、清空或降级；不要在 DSH 运行中把它替换回原存储。',
    '',
    '## 副本包含什么',
    '',
    '- v1/v2 记录除顶层 `speech` 外字段原样保留：selected/正文/版本/章/逐人 carry/授权与代次都不变。',
    '- `checksum` 用 0.2.60 的旧 payload 重算（v1 是 writing-trial-progress-record-v1，v2 是 continuity-book 的 v2 payload）；不跳过校验。',
    '- 副本没有新版 `speech`（说听）；它只能读回原来合法的选版和正文，不能当成“含说听的无损续写”。',
    '',
    '## 何时可以用',
    '',
    '- 仅用于 0.2.60 旧读端的离线回退演练、核对或保底只读；旧端能读回同一合法选版、标题与正文。',
    '- 不要在新版里用这份副本继续写下一章，也不要用它当有说听的原书位。需要新版继续时，必须回到原记录。',
    '- 若在旧版副本里写了新章节或记住新进度：那是副本里的旧版数据，不是原书位的新版本，不能把副本记录搬回原书位。',
    '  回到新版时打开/保留原记录；把旧副本里新写的正文当素材，走新版正常草稿/采用流程。',
    '',
    '## 如何保留并回到原记录',
    '',
    '- 原记录（带 speech 的新版 v1/v2）与源快照必须原样保留；本工具只读源快照并写入本目录。',
    '- 核对 manifest.json 的 sourceRecordSha256 / sourceChecksum / compatChecksum / speechSha256。',
    '- 验证结束后删除或保留本副本均可；继续使用新版时只认原记录和它原来的 speech/校验和。',
    '- 对坏记录、未知版本或不支持的形状，本工具拒绝生成副本并保持原记录不动；不要伪造“可无损降级”。',
    '',
    `本副本记录数：${records.length}`,
    '',
  ].join('\n');
}

/**
 * 生成兼容副本；返回摘要。源快照只读，输出目录必须为空/不存在。
 */
export async function createLegacySpeechRollbackCopy({
  recordsPath, outDir, now = new Date().toISOString(),
}) {
  if (typeof recordsPath !== 'string' || recordsPath.length === 0) throw new Error('缺少记录快照路径');
  if (typeof outDir !== 'string' || outDir.length === 0) throw new Error('缺少兼容副本目录');
  const sourcePath = resolve(recordsPath);
  const target = resolve(outDir);
  if (sourcePath === target) throw new Error('记录快照与兼容副本目录不能相同');
  const sourceText = await readFile(sourcePath, 'utf8');
  const sourceRecordsSha256 = sha256(sourceText);
  let snapshot;
  try { snapshot = JSON.parse(sourceText); } catch (error) {
    throw new Error(`记录快照不是合法 JSON：${String(error)}`);
  }
  if (!isPlainObject(snapshot) || snapshot.format !== LEGACY_BOOKS_EXPORT_FORMAT || !Array.isArray(snapshot.records)) {
    throw new Error('不是受支持的记录快照格式（需要 dsh-writing-trial-progress-records-export-v1）');
  }
  const seen = new Set();
  const records = [];
  for (let index = 0; index < snapshot.records.length; index += 1) {
    const entry = snapshot.records[index];
    if (!isPlainObject(entry) || !hasExactKeys(entry, ['key', 'record'])) {
      throw new Error(`第 ${String(index + 1)} 条快照记录形状不受支持`);
    }
    if (typeof entry.key !== 'string' || entry.key.length === 0 || !isPlainObject(entry.record)) {
      throw new Error(`第 ${String(index + 1)} 条快照记录键或内容不受支持`);
    }
    if (seen.has(entry.key)) throw new Error(`快照记录键重复：${entry.key}`);
    seen.add(entry.key);
    const built = buildCompatRecord(entry.record, entry.key);
    if (!built.ok) throw new Error(`${entry.key}：${built.error}`);
    records.push({ entry, built });
  }
  await ensureEmptyDirectory(target);
  const compatRecords = [];
  const manifestRecords = [];
  for (const { entry, built } of records) {
    compatRecords.push({ key: entry.key, record: built.compat });
    manifestRecords.push({
      key: entry.key,
      recordVersion: built.recordVersion,
      sourceRecordSha256: sha256(JSON.stringify(entry.record)),
      compatRecordSha256: sha256(JSON.stringify(built.compat)),
      sourceChecksum: built.sourceChecksum,
      compatChecksum: built.compatChecksum,
      speechSha256: built.speechSha256,
      speechRemoved: true,
    });
  }
  const compatRecordsPath = resolve(target, 'trial-progress.compat-0.2.60.json');
  const manifestPath = resolve(target, 'manifest.json');
  const readmePath = resolve(target, 'ROLLBACK-README.md');
  const compatDocument = {
    format: LEGACY_BOOKS_COMPAT_FORMAT,
    generatedAt: now,
    sourceRecordsSha256,
    records: compatRecords,
  };
  const manifest = {
    format: 'dsh-writing-trial-progress-compat-manifest-v1',
    generatedAt: now,
    tool: 'scripts/rollback-speech-to-0.2.60.mjs',
    sourceRecordsSha256,
    sourceRecordCount: records.length,
    records: manifestRecords,
  };
  await writeFile(compatRecordsPath, `${JSON.stringify(compatDocument, null, 2)}\n`, 'utf8');
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  await writeFile(readmePath, readmeText({
    sourceRecordsSha256,
    records: manifestRecords,
    now,
  }), 'utf8');
  const afterText = await readFile(sourcePath, 'utf8');
  if (sha256(afterText) !== sourceRecordsSha256) throw new Error('源记录快照在生成期间发生变化；兼容副本可能已写出，请核对');
  return {
    sourceRecordsPath: sourcePath,
    outDir: target,
    compatRecordsPath,
    manifestPath,
    readmePath,
    sourceRecordsSha256,
    recordCount: manifestRecords.length,
    records: manifestRecords,
  };
}

const invokedDirectly = process.argv[1] !== undefined
  && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (invokedDirectly) {
  const [recordsPath, outDir] = process.argv.slice(2);
  if (!recordsPath || !outDir) {
    console.error('用法：node scripts/rollback-speech-to-0.2.60.mjs <records-export.json> <兼容副本目录>');
    process.exitCode = 2;
  } else {
    createLegacySpeechRollbackCopy({ recordsPath, outDir })
      .then(result => console.log(JSON.stringify(result, null, 2)))
      .catch(error => {
        console.error(String(error?.message ?? error));
        process.exitCode = 1;
      });
  }
}
