/**
 * 并行 09 A1｜双开关试读案头：只读的 `writing_trial_desk`。
 *
 * 双开关（stageTrialOnly === true && trialDesk === true）时才注册；工具只读当前绑定选中版、
 * 项目索引、台账与所需章节，把三件事分别交 D/E/L 真实模块处理，再复核绑定与读过的依据。
 * 不返回正文、卡面内容、路径、哈希或内部诊断；失败只 `{ok:false,code}`；不写任何文件。
 */

import { createHash } from 'node:crypto';
import type { CallContext, HasherPort } from '../../application/ports.js';
import { readDeskLines } from '../../application/trial-desk-lines.js';
import { readDeskReview } from '../../application/trial-desk-review.js';
import { readDeskWorld } from '../../application/trial-desk-world.js';
import type { WritingService } from '../../application/writing-service.js';
import { parseStageTrialPreviewSource } from '../../domain/continuation.js';
import type { StageTrialPreviewSource } from '../../domain/continuation.js';
import { MAX_PLOTLINE_LEDGER_CHARS, PLOTLINE_LEDGER_PATH } from '../../domain/plotline-ledger.js';
import { indexPath, joinPath, normalizeProjectDir, parseProjectIndex } from '../../domain/project.js';
import type { ProjectIndex } from '../../domain/project.js';
import { STAGE_TRIAL_BIND_ID_PATTERN } from '../../domain/stage-trial-bind.js';
import type { DshContentBlock, DshHostContext, DshToolDefinition, DshToolRunContext } from './dsh-types.js';
import { callContext, createService, renderLines, requireRuntime, toJson } from './tools.js';
import type { ToolRuntime } from './tools.js';

const TOOL_NAME = 'writing_trial_desk';
const DESK_ACTIONS = ['world', 'review', 'lines'] as const;
type DeskAction = (typeof DESK_ACTIONS)[number];

const INPUT_KEYS = new Set<string>([
  'action', 'trialTaskId', 'projectDir', 'holdingId', 'promiseRecordId',
  'support', 'counter', 'fromOrder',
]);
const CONTROL_CHARS = /[\p{Cc}\u2028\u2029]/u;
const MAX_LABEL = 200;
const MAX_QUOTE = 160;

/** 统一失败码：只由主控/各线白名单产生；成功与失败都不带详情。 */
type FailureCode = 'invalid' | 'scope' | 'stale' | 'read' | 'limit' | 'chain' | 'no_ledger';

const FAILURE_CODES: Readonly<Record<DeskAction, ReadonlySet<string>>> = {
  world: new Set(['invalid', 'scope', 'stale', 'read', 'limit', 'chain']),
  review: new Set(['invalid', 'scope', 'stale', 'read']),
  lines: new Set(['invalid', 'scope', 'stale', 'read', 'limit', 'no_ledger']),
};

const DESK_FAILURE_TEXT = new Map<string, string>([
  ['invalid', '请求参数或依据格式不合法；本次没有给出位置。'],
  ['scope', '当前绑定或作品范围无法确认；本次没有给出位置。'],
  ['stale', '依据已变化或无法复核；本次没有给出位置。'],
  ['read', '读取失败；本次没有给出位置。'],
  ['limit', '所需范围超过读取上限；本次没有给出不完整结果。'],
  ['chain', '记录链不完整或记录号重复；本次没有给出部分结果。'],
  ['no_ledger', '本作品未配置作者情节线台账；这不代表没有情节线。'],
]);

type PlainRecord = Record<string, unknown>;

interface ParsedArgsBase {
  readonly trialTaskId: string;
  readonly projectDir: string;
}

type ParsedArgs =
  | (ParsedArgsBase & { readonly action: 'world'; readonly holdingId: string; readonly promiseRecordId: string })
  | (ParsedArgsBase & { readonly action: 'review'; readonly support: string; readonly counter?: string })
  | (ParsedArgsBase & { readonly action: 'lines'; readonly fromOrder: number });

interface DeskChapter {
  readonly chapterId: string;
  readonly revisionId: string;
  readonly text: string;
}

interface DeskService extends Pick<WritingService, 'readDraft'> {}

interface DeskScope {
  readonly source: StageTrialPreviewSource;
  readonly index: ProjectIndex;
  readonly ctx: CallContext;
  readonly hasher: HasherPort;
  readonly service: DeskService;
  chapter(chapterId: string): Promise<DeskChapter | null>;
  ledger(): Promise<unknown | null>;
}

interface ChapterSnapshot {
  readonly file: string;
  readonly revisionId: string;
  readonly text: string;
}

interface ScopeState {
  readonly scope: DeskScope;
  readonly indexText: string;
  readonly chapters: Map<string, ChapterSnapshot>;
  readonly ledgerUsed: () => boolean;
  readonly ledgerRaw: () => string | null;
}

interface ParsedBinding {
  readonly source: StageTrialPreviewSource;
  readonly card: { readonly previewId: string; readonly sessionId: string; readonly deliveredAt: string };
  readonly trialTaskId: string;
  readonly projectDir: string;
  readonly bindingFile: string;
  readonly textSha256: string;
  readonly charCount: number;
  readonly predecessorOrder: number;
}

type FailureObject = { readonly ok: false; readonly code: FailureCode };

function failure(code: FailureCode): FailureObject {
  return { ok: false, code };
}

function isPlainRecord(value: unknown): value is PlainRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function own(record: PlainRecord, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

/** 编号：非空、无首尾空白、无控制/行分隔符，最长 200 JS 单元；不裁边。 */
function isCleanLabel(value: unknown, max: number): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= max
    && value.trim() === value
    && !CONTROL_CHARS.test(value);
}

/** 短引文：1–160 JS 单元、首尾无空白、内部只允许 LF（出现 CR 即拒绝）。 */
function isQuote(value: unknown): value is string {
  return typeof value === 'string'
    && value.length >= 1
    && value.length <= MAX_QUOTE
    && value.trim() === value
    && !value.includes('\r');
}

function unusedString(raw: PlainRecord, key: string): boolean {
  return !Object.hasOwn(raw, key) || own(raw, key) === '';
}

function unusedZero(raw: PlainRecord, key: string): boolean {
  return !Object.hasOwn(raw, key) || own(raw, key) === 0;
}

/** 第一处 await 前复制业务参数并一次校验完；坏输入零读。 */
function parseDeskArgs(input: unknown): ParsedArgs | undefined {
  if (!isPlainRecord(input)) return undefined;
  const keys = Reflect.ownKeys(input);
  for (const key of keys) {
    if (typeof key !== 'string' || !INPUT_KEYS.has(key)) return undefined;
  }
  const raw: PlainRecord = Object.create(null) as PlainRecord;
  for (const key of keys) raw[key as string] = (input as PlainRecord)[key as string];

  if (!Object.hasOwn(raw, 'action') || !Object.hasOwn(raw, 'trialTaskId')) return undefined;
  const action = own(raw, 'action');
  if (action !== 'world' && action !== 'review' && action !== 'lines') return undefined;
  const trialTaskId = own(raw, 'trialTaskId');
  if (typeof trialTaskId !== 'string' || !STAGE_TRIAL_BIND_ID_PATTERN.test(trialTaskId) || trialTaskId.length > MAX_LABEL) {
    return undefined;
  }
  let rawProjectDir: unknown;
  if (Object.hasOwn(raw, 'projectDir')) {
    rawProjectDir = own(raw, 'projectDir');
    if (typeof rawProjectDir !== 'string') return undefined;
  }
  const normalizedDir = normalizeProjectDir(typeof rawProjectDir === 'string' ? rawProjectDir : undefined);
  if (!normalizedDir.ok) return undefined;
  const projectDir = normalizedDir.path;
  const base: ParsedArgsBase = { trialTaskId, projectDir };

  if (action === 'world') {
    if (!unusedString(raw, 'support') || !unusedString(raw, 'counter') || !unusedZero(raw, 'fromOrder')) return undefined;
    const holdingId = own(raw, 'holdingId');
    const promiseRecordId = own(raw, 'promiseRecordId');
    if (!isCleanLabel(holdingId, MAX_LABEL) || !isCleanLabel(promiseRecordId, MAX_LABEL)) return undefined;
    return { ...base, action: 'world', holdingId, promiseRecordId };
  }
  if (action === 'review') {
    if (!unusedString(raw, 'holdingId') || !unusedString(raw, 'promiseRecordId') || !unusedZero(raw, 'fromOrder')) {
      return undefined;
    }
    const support = own(raw, 'support');
    if (!isQuote(support)) return undefined;
    let counter: string | undefined;
    if (Object.hasOwn(raw, 'counter')) {
      const rawCounter = own(raw, 'counter');
      if (rawCounter !== '') {
        if (!isQuote(rawCounter)) return undefined;
        counter = rawCounter;
      }
    }
    return { ...base, action: 'review', support, ...(counter === undefined ? {} : { counter }) };
  }
  if (!unusedString(raw, 'holdingId') || !unusedString(raw, 'promiseRecordId')
    || !unusedString(raw, 'support') || !unusedString(raw, 'counter')) return undefined;
  const fromOrder = own(raw, 'fromOrder');
  if (typeof fromOrder !== 'number' || !Number.isSafeInteger(fromOrder) || fromOrder < 1) return undefined;
  return { ...base, action: 'lines', fromOrder };
}

function desktopHasher(): HasherPort {
  return {
    async sha256(text: string): Promise<string> {
      return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
    },
  };
}

type ScopeErrorCode = 'stale' | 'read' | 'limit' | 'invalid';

interface CodedError extends Error {
  code: ScopeErrorCode;
}

function scopeError(code: ScopeErrorCode): CodedError {
  const error = new Error(code) as CodedError;
  error.code = code;
  return error;
}

function thrownCode(error: unknown): string | undefined {
  try {
    if (typeof error !== 'object' || error === null) return undefined;
    const code = (error as { readonly code?: unknown }).code;
    return typeof code === 'string' ? code : undefined;
  } catch {
    return undefined;
  }
}

function failureCodeOf(action: DeskAction, value: unknown): FailureCode {
  if (typeof value === 'string' && FAILURE_CODES[action].has(value)) return value as FailureCode;
  return 'read';
}

function normalizeChapterText(text: string): string {
  return text.replace(/\r\n?/gu, '\n');
}

/**
 * 构造单次工具调用的只读 scope；缓存只在该次调用内有效，不跨调用复用。
 * chapter 对范围外/索引无章返回 null；范围内索引章读不到/哈希不符抛 stale，I/O 异常抛 read。
 * ledger 缺失返回 null；超长 limit、JSON 坏 invalid、I/O 异常 read 抛安全错误码。
 */
function createScopeState(input: {
  readonly source: StageTrialPreviewSource;
  readonly index: ProjectIndex;
  readonly ctx: CallContext;
  readonly hasher: HasherPort;
  readonly service: WritingService;
  readonly projectDir: string;
  readonly indexText: string;
}): ScopeState {
  const { source, index, ctx, hasher, service, projectDir, indexText } = input;
  const chapters = new Map<string, ChapterSnapshot>();
  const chapterCache = new Map<string, Promise<DeskChapter | null>>();
  let ledgerPromise: Promise<unknown | null> | undefined;
  let ledgerUsed = false;
  let ledgerRaw: string | null = null;

  const scope: DeskScope = {
    source,
    index,
    ctx,
    hasher,
    service: { readDraft: (innerCtx, draftInput) => service.readDraft(innerCtx, draftInput) },
    chapter(chapterId: string): Promise<DeskChapter | null> {
      const cached = chapterCache.get(chapterId);
      if (cached !== undefined) return cached;
      const pending = (async (): Promise<DeskChapter | null> => {
        if (typeof chapterId !== 'string' || chapterId.length === 0) return null;
        const record = index.chapters.find(chapter => chapter.id === chapterId);
        if (record === undefined) return null;
        if (record.branchId !== source.branchId || record.order > source.predecessor.order) return null;
        let read: Awaited<ReturnType<CallContext['workspace']['readText']>>;
        try {
          read = await ctx.workspace.readText(joinPath(projectDir, record.file));
        } catch {
          throw scopeError('read');
        }
        if (!read.ok) throw scopeError(read.code === 'io' ? 'read' : 'stale');
        if (typeof read.text !== 'string') throw scopeError('stale');
        const text = normalizeChapterText(read.text);
        let hash: string;
        try {
          hash = await hasher.sha256(text);
        } catch {
          throw scopeError('read');
        }
        if (hash !== record.revisionId) throw scopeError('stale');
        chapters.set(record.id, { file: record.file, revisionId: record.revisionId, text });
        return { chapterId: record.id, revisionId: record.revisionId, text };
      })();
      chapterCache.set(chapterId, pending);
      return pending;
    },
    ledger(): Promise<unknown | null> {
      if (ledgerPromise !== undefined) return ledgerPromise;
      ledgerUsed = true;
      ledgerPromise = (async (): Promise<unknown | null> => {
        let read: Awaited<ReturnType<CallContext['workspace']['readText']>>;
        try {
          read = await ctx.workspace.readText(joinPath(projectDir, PLOTLINE_LEDGER_PATH));
        } catch {
          throw scopeError('read');
        }
        if (!read.ok) {
          if (read.code === 'not_found') {
            ledgerRaw = null;
            return null;
          }
          throw scopeError('read');
        }
        if (read.text.length > MAX_PLOTLINE_LEDGER_CHARS) throw scopeError('limit');
        let raw: unknown;
        try {
          raw = JSON.parse(read.text.replace(/^\uFEFF/u, '')) as unknown;
        } catch {
          throw scopeError('invalid');
        }
        // 只有文件不存在才用 null。文件内容为 JSON null 是损坏，不是未配置。
        if (raw === null) throw scopeError('invalid');
        ledgerRaw = read.text;
        return raw;
      })();
      return ledgerPromise;
    },
  };

  return {
    scope,
    indexText,
    chapters,
    ledgerUsed: () => ledgerUsed,
    ledgerRaw: () => ledgerRaw,
  };
}

/** 只复制服务返回的绑定视图中的受信字段；不读取绑定原文或卡面内容。 */
function parseBindingView(raw: unknown, expectedTaskId: string, expectedProjectDir: string): ParsedBinding | undefined {
  try {
    if (!isPlainRecord(raw) || raw.ok !== true) return undefined;
    if (raw.trialTaskId !== expectedTaskId || raw.projectDir !== expectedProjectDir) return undefined;
    const bindingFile = raw.bindingFile;
    if (typeof bindingFile !== 'string' || bindingFile.length === 0) return undefined;
    const source = parseStageTrialPreviewSource(raw.source);
    if (source === undefined || source.projectDir !== expectedProjectDir) return undefined;
    if (raw.textSha256 !== source.draftTextSha256) return undefined;
    if (raw.predecessorOrder !== source.predecessor.order) return undefined;
    const card = raw.card;
    if (!isPlainRecord(card)) return undefined;
    const previewId = card.previewId;
    const sessionId = card.sessionId;
    const deliveredAt = card.deliveredAt;
    if (typeof previewId !== 'string' || previewId !== source.previewId) return undefined;
    if (typeof sessionId !== 'string' || sessionId.length === 0) return undefined;
    if (typeof deliveredAt !== 'string' || deliveredAt.length === 0) return undefined;
    const charCount = raw.charCount;
    if (typeof charCount !== 'number' || !Number.isSafeInteger(charCount) || charCount < 0) return undefined;
    return {
      source,
      card: { previewId, sessionId, deliveredAt },
      trialTaskId: expectedTaskId,
      projectDir: expectedProjectDir,
      bindingFile,
      textSha256: source.draftTextSha256,
      charCount,
      predecessorOrder: source.predecessor.order,
    };
  } catch {
    return undefined;
  }
}

function sameBinding(left: ParsedBinding, right: ParsedBinding): boolean {
  if (left.trialTaskId !== right.trialTaskId || left.projectDir !== right.projectDir
    || left.bindingFile !== right.bindingFile || left.textSha256 !== right.textSha256
    || left.charCount !== right.charCount || left.predecessorOrder !== right.predecessorOrder) return false;
  const ls = left.source;
  const rs = right.source;
  if (ls.kind !== rs.kind || ls.version !== rs.version || ls.versionId !== rs.versionId
    || ls.projectId !== rs.projectId || ls.projectDir !== rs.projectDir || ls.branchId !== rs.branchId
    || ls.sourceContinuationId !== rs.sourceContinuationId || ls.previewId !== rs.previewId
    || ls.draftId !== rs.draftId || ls.draftTextSha256 !== rs.draftTextSha256
    || ls.reviewId !== rs.reviewId) return false;
  if (ls.predecessor.chapterId !== rs.predecessor.chapterId
    || ls.predecessor.revisionId !== rs.predecessor.revisionId
    || ls.predecessor.order !== rs.predecessor.order) return false;
  return left.card.previewId === right.card.previewId
    && left.card.sessionId === right.card.sessionId
    && left.card.deliveredAt === right.card.deliveredAt;
}

type StageTrialBindResult = Awaited<ReturnType<WritingService['readStageTrialBind']>>;

interface PostCheckInput {
  readonly aborted: () => boolean;
  readonly runtime: ToolRuntime;
  readonly ctx: CallContext;
  readonly service: WritingService;
  readonly hasher: HasherPort;
  readonly parsed: ParsedArgs;
  readonly firstBinding: ParsedBinding;
  readonly state: ScopeState;
}

/** 成功交付前：重查绑定、索引、本轮台账与读过的章；任何变化整份 stale。 */
async function recheckDesk(input: PostCheckInput): Promise<FailureCode | undefined> {
  const { runtime, ctx, service, hasher, parsed, firstBinding, state } = input;
  const { aborted } = input;
  if (aborted()) return 'stale';
  let afterCtx: CallContext;
  try {
    afterCtx = await callContext(runtime);
  } catch {
    return aborted() ? 'stale' : 'read';
  }
  if (afterCtx.sessionId !== ctx.sessionId || afterCtx.workspace.rootDisplay !== ctx.workspace.rootDisplay) return 'stale';
  if (aborted()) return 'stale';

  let second: StageTrialBindResult;
  try {
    second = await service.readStageTrialBind(afterCtx, {
      projectDir: parsed.projectDir,
      trialTaskId: parsed.trialTaskId,
    });
  } catch {
    return aborted() ? 'stale' : 'read';
  }
  if (aborted()) return 'stale';
  const secondBinding = parseBindingView(second, parsed.trialTaskId, parsed.projectDir);
  if (secondBinding === undefined || !sameBinding(firstBinding, secondBinding)) return 'stale';

  // 保守核整份索引：原文逐字相同才算前后相符；不扫未读正文。
  let indexRead: Awaited<ReturnType<CallContext['workspace']['readText']>>;
  try {
    indexRead = await afterCtx.workspace.readText(joinPath(parsed.projectDir, indexPath()));
  } catch {
    return aborted() ? 'stale' : 'read';
  }
  if (!indexRead.ok) return indexRead.code === 'io' ? 'read' : 'stale';
  if (indexRead.text !== state.indexText) return 'stale';
  if (aborted()) return 'stale';

  if (state.ledgerUsed()) {
    let ledgerRead: Awaited<ReturnType<CallContext['workspace']['readText']>>;
    try {
      ledgerRead = await afterCtx.workspace.readText(joinPath(parsed.projectDir, PLOTLINE_LEDGER_PATH));
    } catch {
      return aborted() ? 'stale' : 'read';
    }
    const firstRaw = state.ledgerRaw();
    if (firstRaw === null) {
      if (ledgerRead.ok) return 'stale';
      if (ledgerRead.code === 'io') return 'read';
      if (ledgerRead.code !== 'not_found') return 'stale';
    } else {
      if (!ledgerRead.ok) return ledgerRead.code === 'io' ? 'read' : 'stale';
      if (ledgerRead.text !== firstRaw) return 'stale';
    }
    if (aborted()) return 'stale';
  }

  for (const [chapterId, snapshot] of state.chapters) {
    let chapterRead: Awaited<ReturnType<CallContext['workspace']['readText']>>;
    try {
      chapterRead = await afterCtx.workspace.readText(joinPath(parsed.projectDir, snapshot.file));
    } catch {
      return aborted() ? 'stale' : 'read';
    }
    if (!chapterRead.ok) return chapterRead.code === 'io' ? 'read' : 'stale';
    const text = normalizeChapterText(chapterRead.text);
    if (text !== snapshot.text) return 'stale';
    let hash: string;
    try {
      hash = await hasher.sha256(text);
    } catch {
      return 'read';
    }
    if (hash !== snapshot.revisionId) return 'stale';
    if (aborted()) return 'stale';
    void chapterId;
  }
  return undefined;
}

async function runDesk(ctx: DshHostContext, exec: DshToolRunContext, parsed: ParsedArgs, closed: () => boolean): Promise<unknown> {
  let runtime: ToolRuntime;
  try {
    runtime = requireRuntime(ctx, exec);
  } catch {
    return failure('read');
  }
  // 首次 await 之前固定宿主边界，文件复核结束时也要核当前会话，不能只核旧 workspace 对象。
  const sessionId = runtime.agent.session.id;
  const root = runtime.workingDirectory.get(runtime.agent.session);
  const aborted = (): boolean => {
    try {
      return closed() || runtime.exec.signal.aborted || runtime.agent.session.id !== sessionId
        || runtime.workingDirectory.get(runtime.agent.session) !== root;
    } catch {
      return true;
    }
  };
  if (aborted()) return failure('stale');
  let callCtx: CallContext;
  try {
    callCtx = await callContext(runtime);
  } catch {
    return failure(aborted() ? 'stale' : 'read');
  }
  if (aborted() || callCtx.sessionId !== sessionId || callCtx.workspace.rootDisplay !== root) return failure('stale');
  const service = createService(runtime, true);
  const hasher = desktopHasher();

  let first: StageTrialBindResult;
  try {
    first = await service.readStageTrialBind(callCtx, {
      projectDir: parsed.projectDir,
      trialTaskId: parsed.trialTaskId,
    });
  } catch {
    return failure(aborted() ? 'stale' : 'read');
  }
  if (aborted()) return failure('stale');
  // 首次找不到有效绑定 → scope；异常已在上方按 read/stale 分离。
  const firstBinding = parseBindingView(first, parsed.trialTaskId, parsed.projectDir);
  if (firstBinding === undefined) return failure('scope');
  const source = firstBinding.source;

  let indexText: string;
  try {
    const read = await callCtx.workspace.readText(joinPath(parsed.projectDir, indexPath()));
    if (!read.ok) return failure(read.code === 'io' ? 'read' : 'stale');
    indexText = read.text;
  } catch {
    return failure(aborted() ? 'stale' : 'read');
  }
  if (aborted()) return failure('stale');
  let rawIndex: unknown;
  try {
    rawIndex = JSON.parse(indexText) as unknown;
  } catch {
    return failure('stale');
  }
  const parsedIndex = parseProjectIndex(rawIndex);
  if (!parsedIndex.ok) return failure('stale');
  const index = parsedIndex.index;
  if (index.projectId !== source.projectId) return failure('scope');
  if (!index.branches.some(branch => branch.id === source.branchId)) return failure('scope');
  const predecessor = index.chapters.find(chapter => chapter.id === source.predecessor.chapterId);
  if (predecessor === undefined || predecessor.branchId !== source.branchId
    || predecessor.order !== source.predecessor.order
    || predecessor.revisionId !== source.predecessor.revisionId) return failure('scope');

  const state = createScopeState({
    source,
    index,
    ctx: callCtx,
    hasher,
    service,
    projectDir: parsed.projectDir,
    indexText,
  });
  const scope = state.scope;

  let result: unknown;
  try {
    if (parsed.action === 'world') {
      result = await readDeskWorld(scope, {
        holdingId: parsed.holdingId,
        promiseRecordId: parsed.promiseRecordId,
      });
    } else if (parsed.action === 'review') {
      result = await readDeskReview(scope, {
        support: parsed.support,
        ...(parsed.counter === undefined ? {} : { counter: parsed.counter }),
      });
    } else {
      result = await readDeskLines(scope, { fromOrder: parsed.fromOrder });
    }
  } catch (error) {
    if (aborted()) return failure('stale');
    return failure(failureCodeOf(parsed.action, thrownCode(error)));
  }
  if (aborted()) return failure('stale');
  if (!isPlainRecord(result)) return failure('read');
  if (result.ok === false) return failure(failureCodeOf(parsed.action, result.code));
  if (result.ok !== true || result.action !== parsed.action) return failure('read');

  let post: FailureCode | undefined;
  try {
    post = await recheckDesk({
      aborted,
      runtime,
      ctx: callCtx,
      service,
      hasher,
      parsed,
      firstBinding,
      state,
    });
  } catch {
    post = aborted() ? 'stale' : 'read';
  }
  if (aborted()) return failure('stale');
  if (post !== undefined) return failure(post);
  return result;
}

/* ------------------------------------------------------------------ */
/* 主笔可读输出：只按白名单位置与枚举重建，坏值固定短句，不回显原词  */
/* ------------------------------------------------------------------ */

const WORLD_TITLE = '案头·物件与履约联查（只读；只列依据位置，不宣判完成）';
const REVIEW_TITLE = '案头·前章与本稿回读（只读；只给位置，不判断写法好坏）';
const LINES_TITLE = '案头·支线影响（只读；不推断因果，不自动修改后文）';
const BAD_RESULT = '结果结构无法确认（未显示）。';

function asRecord(value: unknown): PlainRecord | undefined {
  try {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? value as PlainRecord
      : undefined;
  } catch {
    return undefined;
  }
}

function readPositiveInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 ? value : undefined;
}

function readNonNegativeInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function formatAt(value: unknown): string | undefined {
  const at = asRecord(value);
  if (at === undefined) return undefined;
  const order = readPositiveInt(at.order);
  const line = readPositiveInt(at.line);
  if (order === undefined || line === undefined) return undefined;
  return `第 ${order} 章第 ${line} 行`;
}

function failureText(code: unknown): string {
  if (typeof code === 'string') {
    const text = DESK_FAILURE_TEXT.get(code);
    if (text !== undefined) return text;
  }
  return '案头读取未完成（原因未明）。';
}

function holdingText(state: unknown, atValue: unknown): string {
  if (state === 'located') {
    const at = formatAt(atValue);
    return at === undefined
      ? '物件：记录可读，但截至接点没有明确的持有人依据。'
      : `物件：最后明确持有依据：${at}。`;
  }
  if (state === 'pending') return '物件：后续仍有依据待核（未唯一命中），不给出位置。';
  if (state === 'unknown') return '物件：截至接点没有可用记录。';
  return '物件：状态无法确认（未显示）。';
}

function promiseStatusText(status: unknown): string | undefined {
  if (status === 'open') return '未结清';
  if (status === 'fulfilled') return '记录为已履行';
  if (status === 'broken') return '记录为已破约';
  if (status === 'waived') return '记录为已豁免';
  return undefined;
}

function promiseText(state: unknown, status: unknown, atValue: unknown): string {
  if (state === 'located') {
    const statusText = promiseStatusText(status);
    if (statusText === undefined) return '承诺：末条记录状态无法确认（未显示）。';
    const at = formatAt(atValue);
    return at === undefined
      ? `承诺：末条${statusText}，但依据位置无法确认（未显示）。`
      : `承诺：末条${statusText}；依据：${at}。`;
  }
  if (state === 'pending') return '承诺：后续仍有依据待核（未唯一命中），不给出状态或位置。';
  if (state === 'unknown') return '承诺：截至接点没有可用记录。';
  return '承诺：状态无法确认（未显示）。';
}

function comparisonText(holdingState: unknown, promiseState: unknown, comparison: unknown): string {
  if (holdingState !== 'located' || promiseState !== 'located') {
    return '两处关系：至少一侧依据未定位，无法并排比较；不据此判断是否完成。';
  }
  if (comparison === 'same_passage') {
    return '两处关系：最后明确持有与承诺末条落在同一处原文（同章同版同位置）；这不等于交接或履约已完成。';
  }
  if (comparison === 'different_passages') {
    return '两处关系：两处依据不在同一处原文；不能据此判断交接、因果或完成。';
  }
  if (comparison === 'not_comparable') {
    return '两处关系：当前无法并排比较；不据此判断是否完成。';
  }
  return '两处关系无法确认（未显示）。';
}

function renderWorld(value: PlainRecord): DshContentBlock[] {
  const holding = asRecord(value.holding);
  const promise = asRecord(value.promise);
  if (holding === undefined || promise === undefined) return renderLines([WORLD_TITLE, BAD_RESULT]);
  return renderLines([
    WORLD_TITLE,
    holdingText(holding.state, holding.at),
    promiseText(promise.state, promise.status, promise.at),
    comparisonText(holding.state, promise.state, value.comparison),
  ]);
}

function spotText(value: unknown): string {
  const spot = asRecord(value);
  if (spot === undefined) return '定位结果异常（未显示）。';
  const match = spot.match;
  const points = spot.points;
  const more = spot.more;
  if (!Array.isArray(points) || typeof more !== 'boolean') return '定位结果异常（未显示）。';
  if (match === 'missing') {
    if (points.length !== 0 || more) return '定位结果异常（未显示）。';
    return '未命中（本次检索范围内）';
  }
  if (match !== 'unique' && match !== 'multiple') return '定位结果异常（未显示）。';
  if (match === 'unique' && (points.length !== 1 || more)) return '定位结果异常（未显示）。';
  if (match === 'multiple' && (points.length < 1 || points.length > 3)) return '定位结果异常（未显示）。';
  const lines: number[] = [];
  for (const rawPoint of points) {
    const point = asRecord(rawPoint);
    if (point === undefined) return '定位结果异常（未显示）。';
    const offset = readNonNegativeInt(point.offset);
    const line = readPositiveInt(point.line);
    if (offset === undefined || line === undefined) return '定位结果异常（未显示）。';
    lines.push(line);
  }
  if (match === 'unique') return `唯一命中：第 ${lines[0] ?? 0} 行`;
  const suffix = more ? '（另有第 4 处及以后，未列出）' : '';
  return `多处命中：第 ${lines.join('、')} 行${suffix}`;
}

function renderReview(value: PlainRecord): DshContentBlock[] {
  const rows = value.rows;
  if (!Array.isArray(rows)) return renderLines([REVIEW_TITLE, BAD_RESULT]);
  const lines: string[] = [REVIEW_TITLE];
  if (rows.length === 0) lines.push('本次没有可呈现的回读位置。');
  for (const rawRow of rows) {
    const row = asRecord(rawRow);
    if (row === undefined) {
      lines.push('- 一条方向结果异常（未显示）。');
      continue;
    }
    const side = row.side === 'support' ? '支持线索' : row.side === 'counter' ? '反向线索' : '方向未明（未显示）';
    lines.push(`${side}：`);
    lines.push(`  - 前章：${spotText(row.previous)}`);
    lines.push(`  - 本稿：${spotText(row.draft)}`);
  }
  lines.push('说明：只列本次检索到的位置；未命中只表示在本次前章/本稿范围内未检索到，不代表没有反例或支持。');
  return renderLines(lines);
}

function pendingText(value: unknown): string | undefined {
  if (value === 'unverified') return '末项待办：依据待核（未唯一命中）';
  if (value === 'unknown') return '末项待办：未标';
  if (value === 'none') return '末项待办：明确没有待办';
  if (value === 'open') return '末项待办：仍有待办';
  return undefined;
}

function checkText(raw: unknown): string {
  const check = asRecord(raw);
  if (check === undefined) return '步骤结果异常（未显示）。';
  const order = readPositiveInt(check.order);
  if (order === undefined) return '步骤：章序异常（未显示）。';
  const kind = check.check;
  if (kind === 'unique') {
    const line = readPositiveInt(check.line);
    return line === undefined
      ? `第 ${order} 章：唯一命中，但行号无法确认（未显示）。`
      : `第 ${order} 章：唯一命中，第 ${line} 行。`;
  }
  if (kind === 'multiple' || kind === 'missing' || kind === 'unavailable' || kind === 'stale') {
    if (check.line !== null) return `第 ${order} 章：步骤结果异常（未显示）。`;
    if (kind === 'multiple') return `第 ${order} 章：多处命中（未唯一，待核）。`;
    if (kind === 'missing') return `第 ${order} 章：未命中（待核）。`;
    if (kind === 'unavailable') return `第 ${order} 章：依据章不可用（待核）。`;
    return `第 ${order} 章：依据修订或位置不符（待核）。`;
  }
  return `第 ${order} 章：步骤结果异常（未显示）。`;
}

function renderLinesResult(value: PlainRecord): DshContentBlock[] {
  const rows = value.lines;
  if (!Array.isArray(rows)) return renderLines([LINES_TITLE, BAD_RESULT]);
  const out: string[] = [LINES_TITLE];
  if (rows.length === 0) out.push('本次没有需要回看的匹配线（没有显式接点的线不列出）。');
  for (let index = 0; index < rows.length; index += 1) {
    const sequence = index + 1;
    const row = asRecord(rows[index]);
    if (row === undefined) {
      out.push(`- 本次第 ${sequence} 条：结果结构无法确认（未显示）。`);
      continue;
    }
    const latestOrder = readPositiveInt(row.latestOrder);
    const pending = pendingText(row.pending);
    const needsCheck = typeof row.needsCheck === 'boolean' ? row.needsCheck : undefined;
    const checks = row.checks;
    if (latestOrder === undefined || pending === undefined || needsCheck === undefined || !Array.isArray(checks)) {
      out.push(`- 本次第 ${sequence} 条：结果结构无法确认（未显示）。`);
      continue;
    }
    out.push(`- 本次第 ${sequence} 条：末项章序：第 ${latestOrder} 章；${pending}；需复核：${needsCheck ? '是' : '否'}。`);
    if (checks.length === 0) out.push('  - 步骤：未列出（未显示）。');
    for (const rawCheck of checks) out.push(`  - ${checkText(rawCheck)}`);
  }
  out.push('说明：只列本次命中的线与截至接点的步骤；未命中、不可用或待核不等同于没有影响；不推断因果。');
  return renderLines(out);
}

function renderDesk(value: unknown): DshContentBlock[] {
  const result = asRecord(value);
  if (result === undefined) return renderLines(['案头结果无法确认（未显示）。']);
  if (result.ok === false) return renderLines([failureText(result.code)]);
  if (result.ok !== true) return renderLines(['案头结果无法确认（未显示）。']);
  if (result.action === 'world') return renderWorld(result);
  if (result.action === 'review') return renderReview(result);
  if (result.action === 'lines') return renderLinesResult(result);
  return renderLines(['案头结果无法确认（未显示）。']);
}

/* ------------------------------------------------------------------ */
/* 工具定义                                                            */
/* ------------------------------------------------------------------ */

const DESK_DESCRIPTION = '试读主笔的只读案头（仅双开时的绑定试读可用）。action=world 查一件物与一次承诺在接点前的后续（必填 holdingId、promiseRecordId）；action=review 回读已选稿与直接前章的正反线索位置（必填 support，可选 counter）；action=lines 查改 fromOrder 旧章可能牵动的显式支线（必填 fromOrder）。只返回白名单位置/状态/行号，不返回正文、原句、物件名、人名、台账标题、路径或内部哈希；不写任何文件，不判断真假或写作好坏。未用到的已声明字段只能精确填空串，fromOrder 未用时只能填 0；不能传 trialDesk、版本号、知识编号、选择索引、确认或正文。';

/**
 * 创建一个只在双开关时注册的只读试读案头工具。
 * @param ctx 预设作用域的插件上下文；文件/会话均走 requireRuntime/callContext。
 */
export function createTrialDeskTool(ctx: DshHostContext): DshToolDefinition {
  let disposed = false;
  ctx.effect?.(() => () => { disposed = true; }, 'writing-core: trial desk lifetime');
  return {
    name: TOOL_NAME,
    description: DESK_DESCRIPTION,
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['trialTaskId', 'action'],
      properties: {
        trialTaskId: {
          type: 'string', minLength: 1, maxLength: 200,
          description: '已绑定试读任务号（trialbind-…）；只查这一个绑定，不按最新预览或演员快照替代。',
        },
        action: {
          type: 'string', enum: [...DESK_ACTIONS],
          description: 'world=物件与承诺后续；review=前章与本稿回读位置；lines=旧章牵动的支线影响。',
        },
        projectDir: {
          type: 'string',
          description: '可选：作品目录（工作区相对）；空串或省略表示工作区根。',
        },
        holdingId: {
          type: 'string', maxLength: MAX_LABEL,
          description: 'world 必填：原 writing_story_query 返回的物件稳定号；其他动作未用时只能填空串。',
        },
        promiseRecordId: {
          type: 'string', maxLength: MAX_LABEL,
          description: 'world 必填：原 writing_story_query 返回的承诺事件记录号（不是 promiseId）；其他动作未用时只能填空串。',
        },
        support: {
          type: 'string', maxLength: MAX_QUOTE,
          description: 'review 必填：支持线索短引文，1–160 JS 单元、首尾无空白、无 CR；world/lines 未用时只能填空串。',
        },
        counter: {
          type: 'string', maxLength: MAX_QUOTE,
          description: 'review 可选：反向线索短引文，规则同 support；空串等于未给；world/lines 未用时只能填空串。',
        },
        fromOrder: {
          type: 'integer', minimum: 0,
          description: 'lines 必填：被改旧章的正安全整数章序；其他动作未用时只能填 0。',
        },
      },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => {
        try {
          return renderDesk(value);
        } catch {
          return renderLines(['案头结果无法确认（未显示）。']);
        }
      },
    },
    async execute(args, exec: DshToolRunContext) {
      let parsed: ParsedArgs | undefined;
      try {
        parsed = parseDeskArgs(args);
      } catch {
        parsed = undefined;
      }
      if (parsed === undefined) return { ok: false, code: 'invalid' };
      try {
        return toJson(await runDesk(ctx, exec, parsed, () => disposed));
      } catch {
        return { ok: false, code: 'read' };
      }
    },
    presentCall: () => ({
      card: 'generic',
      title: '试读案头（只读位置与依据）',
      kind: 'read',
    }),
  };
}
