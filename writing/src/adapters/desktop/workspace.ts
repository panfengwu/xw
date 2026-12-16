/**
 * 电脑版工作区适配：把会话工作目录与 DSH `ctx.fs` 映射成应用层的 `WorkspacePort`。
 *
 * 所有写入都走 `ctx.fs` 的写入意图（新建/版本守卫）并带当前会话的沙箱策略，
 * 因此会话处于只读模式时正式采用会被宿主拒绝，而不是绕过权限。
 */

import type {
  DirEntryInfo,
  DirList,
  FileRead,
  FileStat,
  FileWrite,
  WorkspacePort,
} from '../../application/ports.js';
import type {
  DshAgent,
  DshFileSystem,
  DshFsTarget,
  DshSandboxPolicy,
  DshSandboxPolicyService,
} from './dsh-types.js';

interface FsFailure {
  readonly code?: string;
  readonly message?: string;
}

function fsCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const code = (error as FsFailure).code;
  return typeof code === 'string' ? code : undefined;
}

function fsMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

const SANDBOX_CODES = new Set(['FS_SANDBOX_DENIED']);

/** 绑定到一个会话工作目录的文件端口。 */
export class DshFsWorkspace implements WorkspacePort {
  readonly rootDisplay: string;

  constructor(
    private readonly fs: DshFileSystem,
    private readonly rootPath: string,
    private readonly rootTarget: DshFsTarget,
    private readonly sandboxPolicy: DshSandboxPolicy | undefined,
    private readonly signal: AbortSignal | undefined,
  ) {
    this.rootDisplay = rootPath;
  }

  private async targetOf(relPath: string): Promise<DshFsTarget> {
    const target = await this.fs.resolve(relPath, {
      cwd: this.rootPath,
      ...this.signal === undefined ? {} : { signal: this.signal },
    });
    if (!this.fs.contains(this.rootTarget, target)) {
      throw new Error(`路径不在当前工作区内：${relPath}`);
    }
    return target;
  }

  async identityOf(relPath: string): Promise<
    | { readonly ok: true; readonly identity: string; readonly canonicalPath: string }
    | { readonly ok: false; readonly code: 'io'; readonly message: string }
  > {
    try {
      const target = await this.targetOf(relPath);
      const canonicalPath = this.fs.processPath(target).replace(/\\/gu, '/');
      const identity = process.platform === 'win32' ? canonicalPath.toLowerCase() : canonicalPath;
      return { ok: true, identity, canonicalPath };
    } catch (error) {
      return { ok: false, code: 'io', message: fsMessage(error) };
    }
  }

  async readText(relPath: string): Promise<FileRead> {
    try {
      const target = await this.targetOf(relPath);
      const info = await this.fs.stat(target, this.signal);
      if (info === undefined) return { ok: false, code: 'not_found', message: `${relPath} 不存在` };
      if (info.type !== 'file') return { ok: false, code: 'not_a_file', message: `${relPath} 不是普通文件` };
      const text = await this.fs.readText(target, this.signal);
      return { ok: true, text, version: info.version };
    } catch (error) {
      const code = fsCode(error);
      if (code === 'FS_NOT_FOUND') return { ok: false, code: 'not_found', message: `${relPath} 不存在` };
      if (code === 'FS_NOT_TEXT' || code === 'FS_NOT_REGULAR_FILE') {
        return { ok: false, code: 'not_a_file', message: `${relPath} 不是普通文本文件` };
      }
      return { ok: false, code: 'io', message: fsMessage(error) };
    }
  }

  async stat(relPath: string): Promise<FileStat> {
    try {
      const target = await this.targetOf(relPath);
      const info = await this.fs.stat(target, this.signal);
      if (info === undefined) return { ok: true, exists: false };
      return { ok: true, exists: true, kind: info.type, version: info.version };
    } catch (error) {
      return { ok: false, code: 'io', message: fsMessage(error) };
    }
  }

  async list(relDir: string): Promise<DirList> {
    try {
      const target = await this.targetOf(relDir);
      const info = await this.fs.stat(target, this.signal);
      if (info === undefined) return { ok: false, code: 'not_found', message: `${relDir} 不存在` };
      if (info.type !== 'directory') return { ok: false, code: 'not_a_directory', message: `${relDir} 不是目录` };
      const entries = await this.fs.listDir(target, this.signal);
      // 空串与 `.` 都表示工作区根：根目录条目就是 `name`，不能再拼成 `/name`。
      const atRoot = relDir === '.' || relDir === '';
      const mapped: DirEntryInfo[] = entries.map(entry => ({
        name: entry.name,
        relPath: atRoot ? entry.name : `${relDir}/${entry.name}`,
        kind: entry.type,
        ...entry.size === undefined ? {} : { size: entry.size },
      }));
      return { ok: true, entries: mapped };
    } catch (error) {
      const code = fsCode(error);
      if (code === 'FS_NOT_FOUND') return { ok: false, code: 'not_found', message: `${relDir} 不存在` };
      if (code === 'FS_NOT_DIRECTORY') return { ok: false, code: 'not_a_directory', message: `${relDir} 不是目录` };
      return { ok: false, code: 'io', message: fsMessage(error) };
    }
  }

  async createFile(relPath: string, text: string): Promise<FileWrite> {
    try {
      const target = await this.targetOf(relPath);
      const outcome = await this.fs.writeText(
        target,
        text,
        { kind: 'createIfAbsent' },
        this.signal,
        this.sandboxPolicy,
      );
      return { ok: true, version: outcome.version };
    } catch (error) {
      const code = fsCode(error);
      if (code === 'FS_NOT_OBSERVED' || code === 'FS_ALREADY_EXISTS') {
        return { ok: false, code: 'already_exists', message: `${relPath} 已存在` };
      }
      if (code !== undefined && SANDBOX_CODES.has(code)) {
        return {
          ok: false,
          code: 'sandbox_denied',
          message: `当前会话权限不允许写入 ${relPath}；请让作者调整权限后再采用`,
        };
      }
      return { ok: false, code: 'io', message: fsMessage(error) };
    }
  }

  async replaceFile(relPath: string, text: string, expectedVersion: string | undefined): Promise<FileWrite> {
    try {
      const target = await this.targetOf(relPath);
      const outcome = await this.fs.writeText(
        target,
        text,
        expectedVersion === undefined ? undefined : { kind: 'replaceIfVersion', version: expectedVersion },
        this.signal,
        this.sandboxPolicy,
      );
      return { ok: true, version: outcome.version };
    } catch (error) {
      const code = fsCode(error);
      if (code === 'FS_STALE_VERSION') return { ok: false, code: 'stale', message: `${relPath} 已被其他写入改动` };
      if (code !== undefined && SANDBOX_CODES.has(code)) {
        return { ok: false, code: 'sandbox_denied', message: `当前会话权限不允许写入 ${relPath}` };
      }
      return { ok: false, code: 'io', message: fsMessage(error) };
    }
  }

  async deleteFile(relPath: string, expectedVersion?: string): Promise<{ ok: true } | { ok: false; code: string; message: string }> {
    try {
      const target = await this.targetOf(relPath);
      const info = await this.fs.stat(target, this.signal);
      if (info === undefined) return { ok: true };
      if (expectedVersion !== undefined && info.version !== expectedVersion) {
        return { ok: false, code: 'stale', message: '目标版本已变化，未删除' };
      }
      await this.fs.deleteFile(target, { version: expectedVersion ?? info.version }, this.signal, this.sandboxPolicy);
      return { ok: true };
    } catch (error) {
      const code = fsCode(error);
      return { ok: false, code: code ?? 'io', message: fsMessage(error) };
    }
  }
}

/** 工作区绑定结果：端口 + 会话根路径。 */
export interface DshWorkspaceBinding {
  readonly workspace: WorkspacePort;
  readonly rootPath: string;
  readonly rootTarget: DshFsTarget;
}

/**
 * 为一次工具调用创建会话工作区端口。
 * @param fs 宿主文件服务。
 * @param agent 当前 Agent（提供会话与工作目录）。
 * @param workingDirectory 会话工作目录服务。
 * @param sandboxPolicyService 沙箱策略服务（可缺省）。
 * @param signal 工具调用取消信号。
 * @returns 绑定好的工作区。
 */
export async function createDshWorkspace(
  fs: DshFileSystem,
  agent: DshAgent,
  workingDirectory: { get(session: DshAgent['session']): string },
  sandboxPolicyService: DshSandboxPolicyService | undefined,
  signal: AbortSignal | undefined,
): Promise<DshWorkspaceBinding> {
  let rootPath: string;
  try {
    rootPath = workingDirectory.get(agent.session);
  } catch (error) {
    rootPath = agent.session.header?.cwd ?? '';
    if (rootPath.length === 0) {
      throw new Error(`无法确定当前会话的工作区目录：${fsMessage(error)}`);
    }
  }
  const rootTarget = await fs.resolve(rootPath, {
    ...signal === undefined ? {} : { signal },
  });
  const sandboxPolicy = sandboxPolicyService?.resolve({ session: agent.session });
  return {
    workspace: new DshFsWorkspace(fs, rootPath, rootTarget, sandboxPolicy, signal),
    rootPath,
    rootTarget,
  };
}
