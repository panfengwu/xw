/**
 * 电脑版工作区适配：把会话工作目录与 DSH `ctx.fs` 映射成应用层的 `WorkspacePort`。
 *
 * 所有写入都走 `ctx.fs` 的写入意图（新建/版本守卫）并带当前会话的沙箱策略，
 * 因此会话处于只读模式时正式采用会被宿主拒绝，而不是绕过权限。
 */
import type { DirList, FileRead, FileStat, FileWrite, WorkspacePort } from '../../application/ports.js';
import type { DshAgent, DshFileSystem, DshFsTarget, DshSandboxPolicy, DshSandboxPolicyService } from './dsh-types.js';
/** 绑定到一个会话工作目录的文件端口。 */
export declare class DshFsWorkspace implements WorkspacePort {
    private readonly fs;
    private readonly rootPath;
    private readonly rootTarget;
    private readonly sandboxPolicy;
    private readonly signal;
    readonly rootDisplay: string;
    constructor(fs: DshFileSystem, rootPath: string, rootTarget: DshFsTarget, sandboxPolicy: DshSandboxPolicy | undefined, signal: AbortSignal | undefined);
    private targetOf;
    identityOf(relPath: string): Promise<{
        readonly ok: true;
        readonly identity: string;
        readonly canonicalPath: string;
    } | {
        readonly ok: false;
        readonly code: 'io';
        readonly message: string;
    }>;
    readText(relPath: string): Promise<FileRead>;
    stat(relPath: string): Promise<FileStat>;
    list(relDir: string): Promise<DirList>;
    createFile(relPath: string, text: string): Promise<FileWrite>;
    replaceFile(relPath: string, text: string, expectedVersion: string | undefined): Promise<FileWrite>;
    deleteFile(relPath: string, expectedVersion?: string): Promise<{
        ok: true;
    } | {
        ok: false;
        code: string;
        message: string;
    }>;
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
export declare function createDshWorkspace(fs: DshFileSystem, agent: DshAgent, workingDirectory: {
    get(session: DshAgent['session']): string;
}, sandboxPolicyService: DshSandboxPolicyService | undefined, signal: AbortSignal | undefined): Promise<DshWorkspaceBinding>;
