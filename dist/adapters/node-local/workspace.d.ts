/**
 * Node 本地文件工作区适配器：离线夹具、离线端到端测试与将来无宿主运行的实现。
 *
 * DSH 电脑版插件不使用这一实现（它必须走 ctx.fs 的沙箱与包含关系）；两者实现同一个
 * `WorkspacePort`，业务规则完全在上面的应用层。
 */
import type { DirList, FileRead, FileStat, FileWrite, WorkspacePort } from '../../application/ports.js';
/** 本地工作区根目录内的一个工作区。 */
export declare class NodeFsWorkspace implements WorkspacePort {
    readonly rootDisplay: string;
    private readonly root;
    constructor(root: string);
    private toAbsolute;
    private versionOf;
    /** 规范化文件身份：真实路径（符号链接已解析），Windows 下大小写折叠。 */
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
    deleteFile(relPath: string): Promise<{
        ok: true;
    } | {
        ok: false;
        code: string;
        message: string;
    }>;
}
/** Node 本地端口的组合：工作区、哈希、时钟与确定性 id（便于夹具复现）。 */
export interface NodeLocalBackendOptions {
    /** 工作区根目录（绝对路径或相对当前目录）。 */
    readonly root: string;
    /** 覆盖时钟，返回 ISO 时间；默认取真实时间。 */
    readonly now?: () => string;
    /** id 起始序号，默认 0；夹具可固定以复现记录。 */
    readonly idSeed?: number;
}
/** 本地后端组合。 */
export interface NodeLocalBackend {
    readonly workspace: WorkspacePort;
    readonly hasher: {
        sha256(text: string): Promise<string>;
    };
    readonly clock: {
        nowIso(): string;
    };
    readonly ids: {
        next(prefix: string): string;
    };
}
/**
 * 创建 Node 本地端口组合。
 * @param options 工作区根与可选的时钟/id 覆盖。
 * @returns 可直接交给 `WritingService` 的端口。
 */
export declare function createNodeLocalBackend(options: NodeLocalBackendOptions): NodeLocalBackend;
/** 工作区内的绝对路径（测试与诊断用）。 */
export declare function absoluteIn(root: string, relPath: string): string;
