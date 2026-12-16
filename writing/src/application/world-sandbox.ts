/**
 * F1 世界沙盘的应用层：把锚点、假设、已发生事件落在本次任务的暂存文件里。
 *
 * 边界：
 * - 只写 `.writing/work/` 下的任务暂存，不写正式索引、作者素材或章节正文；
 * - 没有沙盘文件时照常开书：`status` / `dispatch` 只读，不建文件；
 * - 第一次真正写入才创建文件，且只建一次（不使用覆盖写入建新文件）。
 */

import { joinPath, WORK_DIR } from '../domain/project.js';
import {
  addWorldAnchor,
  emptyWorldSandbox,
  establishWorldEvent,
  parseWorldSandbox,
  perceptionsFor,
  proposeWorldEvent,
  summarizeWorldSandbox,
  withdrawWorldEvent,
  worldEventView,
} from '../domain/world-sandbox.js';
import type {
  WorldAnchor,
  WorldEvent,
  WorldEventInput,
  WorldEventView,
  WorldPerceived,
  WorldSandbox,
  WorldSandboxSummary,
} from '../domain/world-sandbox.js';
import type { CallContext, WorkspacePort } from './ports.js';

/** 一次世界沙盘操作。 */
export type WorldSandboxInput = {
  /** 续写任务；登记作品用它给沙盘定位。 */
  readonly continuationId?: string;
  /** 作品目录；用于核对续写任务与作品、支线、前章一致。 */
  readonly projectDir?: string;
  /** 未登记首章或作者临时开的沙盘：给一个稳定短标签；仍按会话再分。 */
  readonly taskId?: string;
  readonly action: 'status' | 'anchor' | 'propose' | 'establish' | 'withdraw' | 'dispatch';
  readonly kind?: string;
  readonly text?: string;
  readonly basis?: string;
  readonly revealedTo?: readonly string[];
  readonly title?: string;
  readonly node?: string;
  readonly summary?: string;
  readonly timing?: string;
  readonly cause?: string;
  readonly effects?: readonly string[];
  readonly scope?: { readonly places?: readonly string[]; readonly holders?: readonly string[]; readonly window?: string };
  readonly perceptions?: WorldEventInput['perceptions'];
  readonly conflictsWith?: readonly string[];
  readonly resolvesAnchorIds?: readonly string[];
  readonly revealsSecretIds?: readonly string[];
  readonly authorDecision?: string;
  readonly eventId?: string;
  readonly holders?: readonly string[];
};

/** 世界沙盘操作的返回。 */
export type WorldSandboxResult = {
  readonly ok: true;
  readonly action: WorldSandboxInput['action'];
  readonly taskKey: string;
  readonly path: string;
  readonly sandbox: WorldSandboxSummary;
  readonly event?: WorldEventView;
  readonly anchor?: WorldAnchor;
  readonly notes?: readonly { readonly kind: string; readonly message: string; readonly ids: readonly string[] }[];
  /** dispatch：每个被查询的人实际拿到的感知；不会带隐藏条数。 */
  readonly dispatch?: readonly { readonly holder: string; readonly perceived: readonly WorldPerceived[] }[];
  readonly writable: boolean;
} | {
  readonly ok: false;
  readonly code: string;
  readonly message: string;
  readonly [key: string]: unknown;
};

const MAX_KEY = 80;

/** 稳定的短哈希（FNV-1a 32 位）；只用于给会话沙盘起文件名，不是安全哈希。 */
function shortHash(text: string): string {
  let hash = 0x811c9dc5;
  for (const char of text) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/**
 * 沙盘任务键：优先续写任务，其次作者给的短标签，最后按会话散列。
 * @param input 输入里的定位字段。
 * @param sessionId 当前会话。
 */
export function worldTaskKey(input: Pick<WorldSandboxInput, 'continuationId' | 'taskId'>, sessionId: string): string {
  const continuationId = input.continuationId?.trim();
  if (continuationId !== undefined && continuationId.length > 0) {
    if (continuationId.length > MAX_KEY || !/^[A-Za-z0-9_-]+$/u.test(continuationId)) return `invalid-${shortHash(continuationId)}`;
    return `cont-${continuationId}`;
  }
  const taskId = input.taskId?.trim();
  // 未登记首章没有正式接点：同一工作区里不同会话不能共用一个未采用的沙盘。
  if (taskId !== undefined && taskId.length > 0 && taskId.length <= MAX_KEY && /^[\p{L}\p{N}_-]+$/u.test(taskId)) {
    return `task-${taskId}-${shortHash(sessionId)}`;
  }
  return `session-${shortHash(sessionId)}`;
}

/** 核对续写任务是否真实存在且可继续；桌面入口必须传，否则不读写续写沙盘。 */
export type WorldTaskVerifier = (input: { readonly continuationId: string; readonly projectDir?: string }) => Promise<
  { readonly ok: true } | { readonly ok: false; readonly code: string; readonly message: string }>;

/** 沙盘暂存文件的工作区相对路径。 */
export function worldSandboxPath(taskKey: string): string {
  return joinPath(WORK_DIR, `world-${taskKey}.json`);
}

function failure(code: string, message: string): WorldSandboxResult {
  return { ok: false, code, message };
}

/** 领域操作与加载结果都用 `ok:false` 表示失败；用它做显式收窄。 */
function isWorldFailure(value: unknown): value is { readonly ok: false; readonly code: string; readonly message: string; readonly [key: string]: unknown } {
  return typeof value === 'object' && value !== null && (value as { ok?: unknown }).ok === false;
}

interface LoadedSandbox {
  readonly ok: true;
  readonly sandbox: WorldSandbox;
  readonly version: string | undefined;
  readonly exists: boolean;
}

type LoadSandboxResult = LoadedSandbox | { readonly ok: false; readonly code: string; readonly message: string };

async function loadSandbox(workspace: WorkspacePort, path: string): Promise<LoadSandboxResult> {
  const read = await workspace.readText(path);
  if (!read.ok) {
    if (read.code === 'not_found') return { ok: true, sandbox: emptyWorldSandbox(), version: undefined, exists: false };
    return { ok: false, code: 'world_unreadable', message: `世界沙盘读不到：${read.message}` };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(read.text.replace(/^\uFEFF/u, '')) as unknown;
  } catch {
    return { ok: false, code: 'world_invalid', message: '世界沙盘文件不是有效 JSON；不半读、不覆盖' };
  }
  const parsed = parseWorldSandbox(raw);
  if (!parsed.ok) return parsed;
  return { ok: true, sandbox: parsed.sandbox, version: read.version, exists: true };
}

async function saveSandbox(
  workspace: WorkspacePort,
  path: string,
  loaded: LoadedSandbox,
  sandbox: WorldSandbox,
): Promise<WorldSandboxResult | null> {
  const text = `${JSON.stringify(sandbox, null, 2)}\n`;
  if (!loaded.exists) {
    const created = await workspace.createFile(path, text);
    if (!created.ok) return failure('world_write_failed', `世界沙盘写入失败：${created.message}`);
    return null;
  }
  const replaced = await workspace.replaceFile(path, text, loaded.version);
  if (!replaced.ok) return failure('world_write_failed', `世界沙盘写入失败：${replaced.message}`);
  return null;
}

/**
 * 执行一次世界沙盘操作。
 * @param ctx 会话与工作区绑定。
 * @param input 操作与参数。
 * @param now 当前 ISO 时间（由适配器注入）。
 * @returns 操作结果；失败带可读原因，不静默降级。
 */
export async function runWorldSandbox(
  ctx: CallContext,
  input: WorldSandboxInput,
  now: string,
  verifyTask?: WorldTaskVerifier,
): Promise<WorldSandboxResult> {
  const continuationId = input.continuationId?.trim();
  // 续写沙盘必须先核对真实作品、支线、会话工作区与有效前章；失败时连文件都不建。
  if (continuationId !== undefined && continuationId.length > 0) {
    if (continuationId.length > MAX_KEY || !/^[A-Za-z0-9_-]+$/u.test(continuationId)) {
      return failure('world_task_id_invalid', '续写任务 ID 只能用字母、数字、下划线或连字符，且不超过 80 字');
    }
    if (verifyTask === undefined) {
      return failure('world_task_unverified', '续写沙盘需要先核对真实作品、支线和有效接点；当前入口没有核对器，未读写任何文件');
    }
    const verified = await verifyTask({
      continuationId,
      ...(input.projectDir === undefined ? {} : { projectDir: input.projectDir }),
    });
    if (!verified.ok) return failure(verified.code, verified.message);
  }
  const taskKey = worldTaskKey(input, ctx.sessionId);
  if (taskKey.startsWith('invalid-')) return failure('world_task_id_invalid', 'taskId 只能用字母、数字、下划线或连字符，且不超过 80 字');
  const path = worldSandboxPath(taskKey);
  if (input.action === 'status' || input.action === 'dispatch') {
    const loaded = await loadSandbox(ctx.workspace, path);
    if (!loaded.ok) return loaded;
    if (input.action === 'dispatch') {
      const holders = (input.holders ?? []).map(item => item.trim()).filter(item => item.length > 0);
      if (holders.length === 0 || holders.length > 12 || new Set(holders).size !== holders.length) {
        return failure('world_dispatch_invalid', 'dispatch 需要 1–12 个不重复的人物');
      }
      const dispatch = holders.map(holder => ({ holder, perceived: perceptionsFor(loaded.sandbox, holder) }));
      return { ok: true, action: 'dispatch', taskKey, path, sandbox: summarizeWorldSandbox(loaded.sandbox), dispatch, writable: false };
    }
    return { ok: true, action: 'status', taskKey, path, sandbox: summarizeWorldSandbox(loaded.sandbox), writable: false };
  }

  const loaded = await loadSandbox(ctx.workspace, path);
  if (!loaded.ok) return loaded;
  let sandbox: WorldSandbox = loaded.sandbox;
  let event: WorldEvent | undefined;
  let anchor: WorldAnchor | undefined;
  let notes: { readonly kind: string; readonly message: string; readonly ids: readonly string[] }[] | undefined;

  if (input.action === 'anchor') {
    const id = `anchor-${String(sandbox.anchors.length + 1)}`;
    const added = addWorldAnchor(sandbox, {
      id,
      kind: input.kind ?? '',
      text: input.text ?? '',
      basis: input.basis ?? '',
      ...(input.revealedTo === undefined ? {} : { revealedTo: input.revealedTo }),
    });
    if (isWorldFailure(added)) return added;
    sandbox = added;
    anchor = sandbox.anchors.at(-1);
  } else if (input.action === 'propose') {
    const id = `event-${String(sandbox.events.length + 1)}`;
    const proposed = proposeWorldEvent(sandbox, {
      id,
      node: input.node ?? '',
      title: input.title ?? '',
      summary: input.summary ?? '',
      timing: input.timing ?? '',
      cause: input.cause ?? '',
      ...(input.effects === undefined ? {} : { effects: input.effects }),
      ...(input.scope === undefined ? {} : { scope: input.scope }),
      ...(input.perceptions === undefined ? {} : { perceptions: input.perceptions }),
      ...(input.conflictsWith === undefined ? {} : { conflictsWith: input.conflictsWith }),
      ...(input.resolvesAnchorIds === undefined ? {} : { resolvesAnchorIds: input.resolvesAnchorIds }),
      ...(input.revealsSecretIds === undefined ? {} : { revealsSecretIds: input.revealsSecretIds }),
      ...(input.authorDecision === undefined ? {} : { authorDecision: input.authorDecision }),
    }, now);
    if (isWorldFailure(proposed)) return proposed;
    sandbox = proposed.sandbox;
    event = proposed.event;
    notes = [...proposed.notes];
  } else if (input.action === 'establish') {
    const established = establishWorldEvent(sandbox, input.eventId ?? '');
    if (isWorldFailure(established)) return established;
    sandbox = established.sandbox;
    event = established.event;
  } else if (input.action === 'withdraw') {
    const withdrawn = withdrawWorldEvent(sandbox, input.eventId ?? '');
    if (isWorldFailure(withdrawn)) return withdrawn;
    sandbox = withdrawn;
    event = sandbox.events.find(item => item.id === input.eventId);
  } else {
    return failure('world_action_invalid', 'action 必须是 status/anchor/propose/establish/withdraw/dispatch');
  }

  const writeFailure = await saveSandbox(ctx.workspace, path, loaded, sandbox);
  if (writeFailure !== null) return writeFailure;
  return {
    ok: true, action: input.action, taskKey, path, sandbox: summarizeWorldSandbox(sandbox),
    ...(event === undefined ? {} : { event: worldEventView(event) }),
    ...(anchor === undefined ? {} : { anchor }),
    ...(notes === undefined ? {} : { notes }),
    writable: true,
  };
}
