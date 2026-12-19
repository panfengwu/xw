/**
 * A1a「普通写作试读进度」宿主接入（C）｜宿主问答与存储。
 *
 * 只依赖已锁公共契约（src/application/trial-progress-contract.ts）的类型与常量，
 * 全部能力经 createTrialProgressHost 的端口传入；不 import DSH/Zod/新包/B 源码，
 * 不读写任何宿主物理路径，不代注册工作区，不扫会话。
 *
 * 契约锁的归属（C）：宿主单句柄与串行变更——唯一打开、首建排队后再读当前、
 * 代次比较、确认清除不误删后来改选、有序关闭；dispose 后不再多问、多写、复建。
 *
 * 失败信号约定：TrialBooksTable.create/replace/remove 失败一律 reject 携带契约
 * 业务 code 的 Error（Object.assign(new Error(...), { code })）；
 * A 集成层按 code 映射固定业务文案，无 code 的异常一律按不可用收窄。
 */

import {
  TRIAL_ERROR_CONFLICT,
  TRIAL_ERROR_STALE,
  TRIAL_ERROR_UNAVAILABLE,
  TRIAL_LINE,
  TRIAL_RECORD_VERSION,
  TRIAL_REVISION_PATTERN,
  TRIAL_STORAGE_LAYOUT,
  TRIAL_STORAGE_NAME,
  TRIAL_STORAGE_TABLE,
  TRIAL_STORAGE_VERSION,
} from '../../application/trial-progress-contract.js';
import type {
  CreateTrialProgressHost,
  TrialAskOutcome,
  TrialBookRecord,
  TrialBooksTable,
  TrialErrorCode,
  TrialQuestionSpec,
  TrialWorkspaceInfo,
} from '../../application/trial-progress-contract.js';
import { CONTINUITY_RECORD_VERSION, parseContinuityRecord } from './continuity-book.js';
import type { ContinuityBookRecord } from './continuity-book.js';

/* ------------------------------------------------------------------ */
/* 局部结构声明                                                          */
/* ------------------------------------------------------------------ */

/** 宿主存储句柄的局部形状；只按契约需要的成员使用。 */
interface OpenedDomain {
  readonly table: (name: string) => unknown;
  readonly close: () => Promise<void>;
}

/** books 表的原始宿主形状（同步只读 + 异步写）；由 table('books') 提供。 */
interface RawBooksTable {
  readonly get: (key: string) => unknown;
  readonly entries: () => ReadonlyArray<readonly [string, unknown]>;
  readonly put: (key: string, value: unknown) => Promise<void>;
  readonly update: (key: string, updater: (old: unknown) => unknown) => Promise<void>;
  readonly delete: (key: string) => Promise<void>;
}

/** 业务错误：Object.assign(new Error(...), { code })；code 只取契约错误常量。 */
function trialError(code: TrialErrorCode, message: string): Error {
  return Object.assign(new Error(message), { name: 'TrialStorageError', code });
}

/** 已携带契约业务 code 的错误原样保留；其余由调用方按不可用收窄。 */
function isTrialError(error: unknown): boolean {
  if (error === null || error === undefined) return false;
  const code = (error as { code?: unknown }).code;
  return code === TRIAL_ERROR_CONFLICT || code === TRIAL_ERROR_STALE || code === TRIAL_ERROR_UNAVAILABLE;
}

/** 按宿主错误的名字/消息/code 做小写标记匹配；不读取内容级细节。 */
function matchMarker(error: unknown, markers: readonly string[]): boolean {
  if (error === null || error === undefined) return false;
  const candidate = error as { name?: unknown; message?: unknown; code?: unknown };
  const text = `${String(candidate.name ?? '')} ${String(candidate.message ?? '')} ${String(candidate.code ?? '')}`.toLowerCase();
  return markers.some((marker) => text.includes(marker));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isRevision(value: unknown): value is string {
  return typeof value === 'string' && TRIAL_REVISION_PATTERN.test(value);
}

/** 记录顶层键与选中来源键的固定集合；多余或缺失一律视为损坏。 */
const BOOK_RECORD_KEYS = new Set<string>([
  'recordVersion',
  'bookId',
  'workspaceId',
  'canonicalDirDigest',
  'trialLine',
  'consentVersion',
  'grantedAtIso',
  'selected',
  'textSha256',
  'revisionCount',
  'checksum',
]);

const BOOK_SELECTED_KEYS = new Set<string>([
  'sessionId',
  'draftId',
  'revision',
  'chapterTitle',
  'text',
  'reviewCallId',
  'previewCallId',
  'previewedAt',
]);

/* ------------------------------------------------------------------ */
/* 打开时逐条严格校验；异常即抛错视为损坏（错误文本不含任何记录内容）    */
/* ------------------------------------------------------------------ */

type StoredBookRecord = TrialBookRecord | ContinuityBookRecord;

function parseBookRecord(value: unknown): StoredBookRecord {
  const corrupt = (): Error => trialError(TRIAL_ERROR_UNAVAILABLE, '记录损坏');
  if (!isPlainObject(value)) throw corrupt();
  // F02：同一书位可以承载带连续信息的 v2 记录；旧 v1 记录仍按原严格结构只读解析。
  // 旧包不认识 v2，会在打开存储域时按损坏拒绝（不回退成首章、不降级清除）。
  if (value.recordVersion === CONTINUITY_RECORD_VERSION) {
    try {
      return parseContinuityRecord(value);
    } catch {
      throw corrupt();
    }
  }
  const recordKeys = Object.keys(value).sort();
  if (recordKeys.length !== BOOK_RECORD_KEYS.size || !recordKeys.every((key) => BOOK_RECORD_KEYS.has(key))) {
    throw corrupt();
  }
  if (value.recordVersion !== TRIAL_RECORD_VERSION) throw corrupt();
  if (!isNonEmptyString(value.bookId)) throw corrupt();
  if (!isNonEmptyString(value.workspaceId)) throw corrupt();
  if (!isNonEmptyString(value.canonicalDirDigest)) throw corrupt();
  if (value.trialLine !== TRIAL_LINE) throw corrupt();
  if (typeof value.consentVersion !== 'number' || !Number.isInteger(value.consentVersion) || value.consentVersion < 1) {
    throw corrupt();
  }
  if (!isNonEmptyString(value.grantedAtIso)) throw corrupt();
  if (!isPlainObject(value.selected)) throw corrupt();
  const selected = value.selected;
  const selectedKeys = Object.keys(selected).sort();
  if (selectedKeys.length !== BOOK_SELECTED_KEYS.size || !selectedKeys.every((key) => BOOK_SELECTED_KEYS.has(key))) {
    throw corrupt();
  }
  if (!isNonEmptyString(selected.sessionId)) throw corrupt();
  if (!isNonEmptyString(selected.draftId)) throw corrupt();
  if (!isRevision(selected.revision)) throw corrupt();
  if (typeof selected.chapterTitle !== 'string') throw corrupt();
  if (typeof selected.text !== 'string') throw corrupt();
  if (!isNonEmptyString(selected.reviewCallId)) throw corrupt();
  if (!isNonEmptyString(selected.previewCallId)) throw corrupt();
  if (typeof selected.previewedAt !== 'number' || !Number.isFinite(selected.previewedAt)) throw corrupt();
  if (!isRevision(value.textSha256)) throw corrupt();
  if (typeof value.revisionCount !== 'number' || !Number.isInteger(value.revisionCount) || value.revisionCount < 0) {
    throw corrupt();
  }
  if (!isNonEmptyString(value.checksum)) throw corrupt();
  return {
    recordVersion: TRIAL_RECORD_VERSION,
    bookId: value.bookId,
    workspaceId: value.workspaceId,
    canonicalDirDigest: value.canonicalDirDigest,
    trialLine: TRIAL_LINE,
    consentVersion: value.consentVersion,
    grantedAtIso: value.grantedAtIso,
    selected: {
      sessionId: selected.sessionId,
      draftId: selected.draftId,
      revision: selected.revision,
      chapterTitle: selected.chapterTitle,
      text: selected.text,
      reviewCallId: selected.reviewCallId,
      previewCallId: selected.previewCallId,
      previewedAt: selected.previewedAt,
    },
    textSha256: value.textSha256,
    revisionCount: value.revisionCount,
    checksum: value.checksum,
  };
}

/** 问通道取消/拒绝的标记；其余异常按不可用收窄。 */
const DECLINE_CANCEL_MARKERS = ['cancel', 'abort', 'dismiss', 'close'];
const DECLINE_REJECT_MARKERS = ['reject', 'refuse', 'deny', 'decline', 'busy'];

/* ------------------------------------------------------------------ */
/* 宿主工厂                                                             */
/* ------------------------------------------------------------------ */

export const createTrialProgressHost: CreateTrialProgressHost = (ports) => {
  let handle: OpenedDomain | null = null;
  let books: TrialBooksTable | null = null;
  let disposed = false;
  let inRun = false;
  let queue: Promise<unknown> = Promise.resolve();
  let openPromise: Promise<TrialBooksTable> | null = null;
  let disposePromise: Promise<void> | null = null;

  /** 单队列串行：任务顺序执行，前一任务失败不阻断后续任务；结果各自送达调用方。 */
  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const result = queue.then(() => task(), () => task());
    queue = result.then(() => undefined, () => undefined);
    return result;
  };

  /** dispose 之后只有当前执行中的串行任务（inRun）允许收尾，其余一律拒绝。 */
  const assertLive = (): void => {
    if (disposed && !inRun) throw trialError(TRIAL_ERROR_UNAVAILABLE, '宿主已关闭');
  };

  const ensureOpen = (): Promise<TrialBooksTable> => {
    if (books) return Promise.resolve(books);
    if (!openPromise) {
      const opening = (async (): Promise<TrialBooksTable> => {
        if (disposed && !inRun) throw trialError(TRIAL_ERROR_UNAVAILABLE, '宿主已关闭');
        const domain = ports.storageDomain;
        if (!domain || typeof domain.open !== 'function') {
          throw trialError(TRIAL_ERROR_UNAVAILABLE, '存储服务不可用');
        }
        let opened: OpenedDomain;
        try {
          opened = (await domain.open({
            name: TRIAL_STORAGE_NAME,
            version: TRIAL_STORAGE_VERSION,
            layout: TRIAL_STORAGE_LAYOUT,
            tables: { books: { valueSchema: { parse: parseBookRecord } } },
          })) as OpenedDomain;
        } catch (error) {
          if (isTrialError(error)) throw error;
          throw trialError(TRIAL_ERROR_UNAVAILABLE, '存储不可用');
        }
        if (!opened || typeof opened.table !== 'function' || typeof opened.close !== 'function') {
          if (opened && typeof opened.close === 'function') void opened.close().catch(() => undefined);
          throw trialError(TRIAL_ERROR_UNAVAILABLE, '存储句柄不可用');
        }
        const raw = opened.table(TRIAL_STORAGE_TABLE) as RawBooksTable | null | undefined;
        if (
          !raw
          || typeof raw.get !== 'function'
          || typeof raw.entries !== 'function'
          || typeof raw.put !== 'function'
          || typeof raw.update !== 'function'
          || typeof raw.delete !== 'function'
        ) {
          void opened.close().catch(() => undefined);
          throw trialError(TRIAL_ERROR_UNAVAILABLE, '存储表不可用');
        }
        handle = opened;
        books = makeBooks(raw);
        return books;
      })();
      openPromise = opening;
      void opening.finally(() => {
        openPromise = null;
      }).catch(() => undefined);
    }
    return openPromise;
  };

  /** 写入前用同一套严格 parse 校验并复制，防止把坏记录或调用方可变对象写进领域。 */
  const writeValidated = (row: TrialBookRecord): StoredBookRecord => {
    try {
      return parseBookRecord(row);
    } catch (error) {
      if (isTrialError(error)) throw error;
      throw trialError(TRIAL_ERROR_UNAVAILABLE, '记录校验失败');
    }
  };

  const validCount = (count: number): void => {
    if (!Number.isInteger(count) || count < 0) throw trialError(TRIAL_ERROR_UNAVAILABLE, '代次参数无效');
  };

  const makeBooks = (table: RawBooksTable): TrialBooksTable => {
    /** 串行任务内直接执行（避免自锁），任务外走单队列（迟到的保留句柄也不许插队）。 */
    const inlineOrEnqueue = <T>(task: () => Promise<T>): Promise<T> => (inRun ? task() : enqueue(task));

    const get = (key: string): TrialBookRecord | undefined => {
      assertLive();
      try {
        const value = table.get(key);
        return value === undefined ? undefined : (value as TrialBookRecord);
      } catch (error) {
        if (isTrialError(error)) throw error;
        throw trialError(TRIAL_ERROR_UNAVAILABLE, '存储读取失败');
      }
    };

    const entries = (): ReadonlyArray<readonly [string, TrialBookRecord]> => {
      assertLive();
      try {
        return Array.from(table.entries()) as ReadonlyArray<readonly [string, TrialBookRecord]>;
      } catch (error) {
        if (isTrialError(error)) throw error;
        throw trialError(TRIAL_ERROR_UNAVAILABLE, '存储读取失败');
      }
    };

    /** 仅在键不存在时创建；已存在 → conflict，绝不无条件覆盖。 */
    const create = async (key: string, row: TrialBookRecord): Promise<void> => {
      assertLive();
      if (!isNonEmptyString(key)) throw trialError(TRIAL_ERROR_UNAVAILABLE, '键参数无效');
      const valid = writeValidated(row);
      return inlineOrEnqueue(async () => {
        if (table.get(key) !== undefined) throw trialError(TRIAL_ERROR_CONFLICT, '键已存在');
        try {
          await table.put(key, valid);
        } catch (error) {
          if (isTrialError(error)) throw error;
          throw trialError(TRIAL_ERROR_UNAVAILABLE, '存储写入失败');
        }
      });
    };

    /** 在宿主 update 回调内比较旧代次；不符 → conflict，缺键 → stale，绝不静默覆盖。 */
    const replace = async (key: string, next: TrialBookRecord, expectedRevisionCount: number): Promise<void> => {
      assertLive();
      if (!isNonEmptyString(key)) throw trialError(TRIAL_ERROR_UNAVAILABLE, '键参数无效');
      validCount(expectedRevisionCount);
      const valid = writeValidated(next);
      return inlineOrEnqueue(async () => {
        try {
          await table.update(key, (old: unknown): unknown => {
            if (!isPlainObject(old)) throw trialError(TRIAL_ERROR_STALE, '记录已不存在');
            if (old.revisionCount !== expectedRevisionCount) throw trialError(TRIAL_ERROR_CONFLICT, '代次不符');
            return valid;
          });
        } catch (error) {
          if (isTrialError(error)) throw error;
          if (matchMarker(error, ['missing-key'])) throw trialError(TRIAL_ERROR_STALE, '记录已不存在');
          throw trialError(TRIAL_ERROR_UNAVAILABLE, '存储写入失败');
        }
      });
    };

    /** 队列内先读当前、代次一致才删除；缺键 → stale，代次不符 → conflict；绝不自行 put。 */
    const remove = async (key: string, expectedRevisionCount: number): Promise<void> => {
      assertLive();
      if (!isNonEmptyString(key)) throw trialError(TRIAL_ERROR_UNAVAILABLE, '键参数无效');
      validCount(expectedRevisionCount);
      return inlineOrEnqueue(async () => {
        let current: unknown;
        try {
          current = table.get(key);
        } catch (error) {
          if (isTrialError(error)) throw error;
          throw trialError(TRIAL_ERROR_UNAVAILABLE, '存储读取失败');
        }
        if (current === undefined) throw trialError(TRIAL_ERROR_STALE, '记录已不存在');
        if (!isPlainObject(current)) throw trialError(TRIAL_ERROR_STALE, '记录已不存在');
        if (current.revisionCount !== expectedRevisionCount) throw trialError(TRIAL_ERROR_CONFLICT, '代次不符');
        try {
          await table.delete(key);
        } catch (error) {
          if (isTrialError(error)) throw error;
          if (matchMarker(error, ['missing-key'])) throw trialError(TRIAL_ERROR_STALE, '记录已不存在');
          throw trialError(TRIAL_ERROR_UNAVAILABLE, '存储删除失败');
        }
      });
    };

    return { get, entries, create, replace, remove };
  };

  /** 解析真实工作区；未解析/结构不符 → undefined；不 create/attach、不读目录列表。 */
  const resolveWorkspace = async (cwd: string): Promise<TrialWorkspaceInfo | undefined> => {
    const registry = ports.workspaceRegistry;
    if (!registry || typeof registry.resolveByPath !== 'function') return undefined;
    try {
      const info: unknown = await registry.resolveByPath(cwd);
      if (!isPlainObject(info)) return undefined;
      if (!isNonEmptyString(info.workspaceId)) return undefined;
      if (!isNonEmptyString(info.canonicalPath)) return undefined;
      if (info.status !== 'ok' && info.status !== 'missing-dir') return undefined;
      return { workspaceId: info.workspaceId, canonicalPath: info.canonicalPath, status: info.status };
    } catch {
      return undefined;
    }
  };

  /** 真实根会话阻塞单选；严格校验回答结构，拒绝/取消/空答/结构不符 → declined。 */
  const askBlocking = async (spec: TrialQuestionSpec, agent: unknown, signal?: AbortSignal): Promise<TrialAskOutcome> => {
    if (disposed) {
      return { kind: 'unavailable', code: TRIAL_ERROR_UNAVAILABLE, message: '宿主已关闭' };
    }
    const channel = ports.userQuestions;
    if (!channel || typeof channel.ask !== 'function') {
      return { kind: 'unavailable', code: TRIAL_ERROR_UNAVAILABLE, message: '问答通道不可用' };
    }
    if (signal !== undefined && signal.aborted) return { kind: 'declined', reason: 'cancelled' };
    const request = signal === undefined ? { questions: [spec], agent } : { questions: [spec], agent, signal };
    try {
      const result: unknown = await channel.ask(request);
      if (disposed || signal?.aborted) return { kind: 'declined', reason: 'cancelled' };
      if (!isPlainObject(result) || !Array.isArray(result.answers)) return { kind: 'declined', reason: 'malformed' };
      const answers = result.answers;
      if (answers.length === 0) return { kind: 'declined', reason: 'empty' };
      if (answers.length !== 1) return { kind: 'declined', reason: 'malformed' };
      const answer = answers[0];
      if (!isPlainObject(answer)) return { kind: 'declined', reason: 'malformed' };
      if (answer.id !== spec.id) return { kind: 'declined', reason: 'malformed' };
      if (!Array.isArray(answer.selected) || answer.selected.length !== 1) return { kind: 'declined', reason: 'malformed' };
      const label = answer.selected[0];
      if (typeof label !== 'string' || !spec.options.includes(label)) return { kind: 'declined', reason: 'malformed' };
      const custom = answer.custom;
      if (custom !== undefined && custom !== null && custom !== '') return { kind: 'declined', reason: 'malformed' };
      return { kind: 'answered', answers: [{ id: spec.id, selected: [label] }] };
    } catch (error) {
      if (signal !== undefined && signal.aborted) return { kind: 'declined', reason: 'cancelled' };
      if (matchMarker(error, DECLINE_CANCEL_MARKERS)) return { kind: 'declined', reason: 'cancelled' };
      if (matchMarker(error, DECLINE_REJECT_MARKERS)) return { kind: 'declined', reason: 'rejected' };
      return { kind: 'unavailable', code: TRIAL_ERROR_UNAVAILABLE, message: '问答通道不可用' };
    }
  };

  const runBooks = async <T>(run: (current: TrialBooksTable) => Promise<T>): Promise<T> => {
    const current = await ensureOpen();
    return run(current);
  };

  // Every outer caller queues. Only the table methods inside the current callback
  // can run inline: another root reaching withBooks while we await is not reentry.
  const withBooks = <T>(run: (current: TrialBooksTable) => Promise<T>): Promise<T> => {
    if (disposed) return Promise.reject(trialError(TRIAL_ERROR_UNAVAILABLE, '宿主已关闭'));
    return enqueue(async () => {
      if (disposed) throw trialError(TRIAL_ERROR_UNAVAILABLE, '宿主已关闭');
      inRun = true;
      try {
        return await runBooks(run);
      } finally {
        inRun = false;
      }
    });
  };

  /** 幂等有序关闭：拒绝一切新动作，已排队工作完成后关闭句柄；不重试、不复建。 */
  const dispose = (): Promise<void> => {
    if (disposePromise) return disposePromise;
    disposed = true;
    disposePromise = enqueue(async () => {
      const opened = handle;
      handle = null;
      books = null;
      if (opened) {
        try {
          await opened.close();
        } catch {
          /* 关闭失败不再重试；句柄状态已在本宿主内放弃。 */
        }
      }
    });
    return disposePromise;
  };

  return { resolveWorkspace, askBlocking, withBooks, dispose };
};
