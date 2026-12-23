/**
 * 应用层端口：写作用例只通过这些接口读写作品、工作记录、时间/哈希与作者决定。
 * 领域层与具体宿主（DSH 电脑版、鸿蒙、离线夹具）在这里解耦。
 */
import type { PredecessorCandidate } from '../domain/continuation.js';
import type { AdoptionAuthorization, DraftRecord, FrozenPredecessor } from '../domain/continuation.js';
/** 文件读取结果。 */
export type FileRead = {
    readonly ok: true;
    readonly text: string;
    readonly version?: string;
} | {
    readonly ok: false;
    readonly code: 'not_found' | 'not_a_file' | 'io';
    readonly message: string;
};
/** 目录项。 */
export interface DirEntryInfo {
    readonly name: string;
    readonly relPath: string;
    readonly kind: 'file' | 'directory' | 'other';
    readonly size?: number;
}
/** 目录列举结果。 */
export type DirList = {
    readonly ok: true;
    readonly entries: readonly DirEntryInfo[];
} | {
    readonly ok: false;
    readonly code: 'not_found' | 'not_a_directory' | 'io';
    readonly message: string;
};
/** 文件存在性/元数据结果。 */
export type FileStat = {
    readonly ok: true;
    readonly exists: boolean;
    readonly kind?: 'file' | 'directory' | 'other';
    readonly version?: string;
} | {
    readonly ok: false;
    readonly code: 'io';
    readonly message: string;
};
/** 写入结果。 */
export type FileWrite = {
    readonly ok: true;
    readonly version?: string;
} | {
    readonly ok: false;
    readonly code: 'already_exists' | 'stale' | 'sandbox_denied' | 'io';
    readonly message: string;
};
/**
 * 一个绑定到当前会话工作区根的文件端口。所有路径都是工作区相对 POSIX 路径，
 * 适配器负责解析根目录、包含关系检查与沙箱权限；应用层只做业务拼路径。
 */
export interface WorkspacePort {
    /** 供诊断展示的工作区标识（绝对路径或等价 URI）。 */
    readonly rootDisplay: string;
    /**
     * 解析一条工作区相对路径的文件系统身份，用于锁键与写入保护比较。
     * 必须是规范化后的真实目标（符号链接已解析、Windows 下大小写折叠），而不是原始路径字符串。
     */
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
    /** 仅在目标不存在时创建；已存在时返回 `already_exists`，绝不覆盖。 */
    createFile(relPath: string, text: string): Promise<FileWrite>;
    /** 带版本守卫的整文件替换；`expectedVersion` 缺失表示索引版本未知。 */
    replaceFile(relPath: string, text: string, expectedVersion: string | undefined): Promise<FileWrite>;
    deleteFile(relPath: string, expectedVersion?: string): Promise<{
        readonly ok: true;
    } | {
        readonly ok: false;
        readonly code: string;
        readonly message: string;
    }>;
}
/** 作者选择接点的请求。 */
export interface BranchChoiceRequest {
    readonly projectTitle: string;
    readonly candidates: readonly PredecessorCandidate[];
}
/** 作者选择接点的结果。作者没回答或回答无法对应候选时，应用层必须停在“需要作者选择”。 */
export type BranchChoiceOutcome = {
    readonly kind: 'chosen';
    readonly chapterId: string;
} | {
    readonly kind: 'declined';
    readonly reason: string;
} | {
    readonly kind: 'unavailable';
    readonly code: string;
    readonly message: string;
};
/** 采用确认请求：问句内容由真实稿件信息构成，作者看到的就是要采用的这一版。 */
export interface AdoptionConfirmationRequest {
    readonly projectTitle: string;
    readonly branchTitle: string;
    readonly chapterTitle: string;
    readonly draft: DraftRecord;
    readonly reviewId: string;
    readonly predecessor: FrozenPredecessor;
    /** 这一版是否已经完整展示给作者看过；确认问题要如实说明。 */
    readonly previewed: boolean;
}
/** 作者从多张有效试读卡中指定来源；候选由插件提供，回答必须来自真实作者渠道。 */
export interface TrialPreviewChoiceCandidate {
    readonly candidateKey: string;
    readonly label: string;
    readonly description: string;
}
export interface TrialPreviewChoiceRequest {
    readonly projectTitle: string;
    readonly candidates: readonly TrialPreviewChoiceCandidate[];
}
export type TrialPreviewChoiceOutcome = {
    readonly kind: 'chosen';
    readonly candidateKey: string;
} | {
    readonly kind: 'declined';
    readonly reason: string;
} | {
    readonly kind: 'unavailable';
    readonly code: string;
    readonly message: string;
};
/**
 * 独立的试读绑定选择：读者这次选的是“新建独立试读记录的底稿”，
 * 不是只读预检。用途与 chooseTrialPreview 不同，题号也独立。
 */
export interface TrialPreviewBindChoiceRequest {
    readonly projectTitle: string;
    readonly candidates: readonly TrialPreviewChoiceCandidate[];
}
export type TrialPreviewBindChoiceOutcome = {
    readonly kind: 'chosen';
    readonly candidateKey: string;
} | {
    readonly kind: 'declined';
    readonly reason: string;
} | {
    readonly kind: 'unavailable';
    readonly code: string;
    readonly message: string;
};
/**
 * 作者决定端口。实现必须把决定绑定到真实作者操作（DSH 里是作者问答渠道），
 * 不能把模型工具参数当成授权。
 */
export interface AuthorAuthorityPort {
    choosePredecessor(request: BranchChoiceRequest, signal?: AbortSignal): Promise<BranchChoiceOutcome>;
    confirmAdoption(request: AdoptionConfirmationRequest, signal?: AbortSignal): Promise<AdoptionAuthorization>;
    /** 只读选试读来源；旧宿主/夹具未实现时视为没有选择通道，不代选。 */
    chooseTrialPreview?(request: TrialPreviewChoiceRequest): Promise<TrialPreviewChoiceOutcome>;
    /** 独立创建绑定前的读者选择；旧宿主/夹具未实现时视为没有选择通道，不代选。 */
    chooseTrialPreviewBind?(request: TrialPreviewBindChoiceRequest, signal?: AbortSignal): Promise<TrialPreviewBindChoiceOutcome>;
}
/** 时钟端口，返回 ISO 时间。 */
export interface ClockPort {
    nowIso(): string;
}
/** 标识生成端口；测试注入确定性计数器。 */
export interface IdPort {
    next(prefix: string): string;
}
/** 哈希端口；返回值必须形如 `sha256:<64 位小写十六进制>`。 */
export interface HasherPort {
    sha256(text: string): Promise<string>;
}
/** Opt-in Host-only authorization for writes to a project that is not yet registered. */
export interface UnregisteredWriteRequest {
    readonly kind: 'material_write' | 'material_edit' | 'material_delete' | 'register' | 'save_opening';
    readonly path: string;
    readonly projectDir: string;
    readonly summary: string;
    readonly detail?: string;
}
export type UnregisteredWriteDecision = 'confirmed' | 'declined' | 'unavailable';
/** 一次工具调用的会话上下文。 */
export interface CallContext {
    readonly sessionId: string;
    readonly workspace: WorkspacePort;
    readonly confirmUnregisteredWrite?: (request: UnregisteredWriteRequest) => Promise<UnregisteredWriteDecision>;
}
/** 应用服务依赖。 */
export interface WritingServicePorts {
    readonly author: AuthorAuthorityPort;
    readonly clock: ClockPort;
    readonly ids: IdPort;
    readonly hasher: HasherPort;
}
