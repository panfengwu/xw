/**
 * 作品索引：作者可见的正式状态（章节登记、旧版故事状态投影、跨章故事记录）的结构、
 * 校验与提交计划。
 *
 * 本模块是纯函数层：不读文件、不调模型、不感知宿主。所有路径都是相对工作区的
 * POSIX 路径；工作区根与项目目录的解析由适配器完成。
 */
import type { StoryChangeProposal, StoryRecord, StoryStateEntry } from './story-records.js';
import type { KnowledgeChangeProposal, KnowledgeEvent } from './knowledge.js';
import type { RelationshipChangeProposal, RelationshipEvent } from './relationships.js';
export type { StoryBasis, StoryChangeProposal, StoryRecord, StoryStateEntry } from './story-records.js';
export type { KnowledgeChangeProposal, KnowledgeEvent } from './knowledge.js';
export type { RelationshipChangeProposal, RelationshipEvent } from './relationships.js';
/** 索引固定位置；索引只随正式采用或项目初始化写入。 */
export declare const PROJECT_INDEX_PATH = ".writing/project.json";
/** 插件工作记录目录；草稿、审核、试稿回执和采用记录都在这里，不是正式状态。 */
export declare const WORK_DIR = ".writing/work";
/** 当前索引格式版本；版本 1/2/3 的旧索引会在读取时迁移，不以旧格式写回。 */
export declare const PROJECT_INDEX_VERSION = 4;
/** 一条支线；`dir` 是工作区相对目录，未登记章节时也可存在。 */
export interface BranchRecord {
    readonly id: string;
    readonly title: string;
    readonly dir: string;
}
/** 已登记的一章；`revisionId` 必须与正文文件内容哈希一致。 */
export interface ChapterRecord {
    readonly id: string;
    readonly branchId: string;
    readonly order: number;
    readonly title: string;
    readonly file: string;
    readonly revisionId: string;
    /** `existing`：初始化登记的作者原稿；`writing-tool`：本插件正式采用的新章。 */
    readonly origin: 'existing' | 'writing-tool';
    /** 正式采用时由 Host 冻结的稳定提交身份；恢复只认这个身份。 */
    readonly submissionId?: string;
    /** ISO 时间；初始化登记时为登记时间，正式采用时为采用时间。 */
    readonly adoptedAt: string;
}
/** 作品索引（正式状态）。 */
export interface ProjectIndex {
    readonly version: typeof PROJECT_INDEX_VERSION;
    readonly projectId: string;
    readonly title: string;
    readonly branches: readonly BranchRecord[];
    readonly chapters: readonly ChapterRecord[];
    /** 追加式故事记录：holding 与 promise 事件都留在这里。 */
    readonly storyRecords: readonly StoryRecord[];
    /** 追加式人物所知：谁知道什么、怎么知道、信不信、记不记得。 */
    readonly knowledgeRecords: readonly KnowledgeEvent[];
    /** 追加式关系变化：单方向、原因、目标是否知道这一次变化。 */
    readonly relationshipRecords: readonly RelationshipEvent[];
    /** 由 storyRecords 的 holding 投影得到的旧版只读视图，便于旧查询与作者查看。 */
    readonly storyState: readonly StoryStateEntry[];
}
/** 校验失败的编码结果，`errors` 每项都带字段路径。 */
export type ParseProjectIndexResult = {
    readonly ok: true;
    readonly index: ProjectIndex;
} | {
    readonly ok: false;
    readonly errors: readonly string[];
};
/** 路径规范化结果；拒绝绝对路径、盘符、反斜杠与 `..`，统一用 `/`。 */
export type NormalizedRelativePath = {
    readonly ok: true;
    readonly path: string;
} | {
    readonly ok: false;
    readonly reason: string;
};
/**
 * 校验并规范化一条工作区相对路径。
 * @param input 作者或模型给出的相对路径。
 * @returns 以 `/` 分隔的规范相对路径，或拒绝原因。
 */
export declare function normalizeRelativePath(input: string): NormalizedRelativePath;
/**
 * 规范化项目目录；空串与 `.` 都表示工作区根。
 * @param input 项目目录（工作区相对）。
 * @returns 规范目录（工作区根为 `.`），或拒绝原因。
 */
export declare function normalizeProjectDir(input: string | undefined): NormalizedRelativePath;
/**
 * 把项目目录与项目内相对路径拼成工作区相对路径。
 * @param projectDir 已规范化的项目目录（`.` 表示工作区根）。
 * @param relPath 已规范化的项目内路径。
 * @returns 工作区相对路径。
 */
export declare function joinPath(projectDir: string, relPath: string): string;
/** 章节正文文件的路径（项目内相对）。 */
export declare function indexPath(): string;
/**
 * 工作记录文件路径（项目内相对）。
 * @param continuationId 续写任务 id。
 * @returns 工作区相对路径。
 */
export declare function workPath(continuationId: string): string;
/** 把 `revisionId` 格式化为 `sha256:<hex>`；调用方保证 `hex` 已是小写十六进制。 */
export declare function revisionId(hex: string): string;
/**
 * 判断字符串是否是合法的正文版本号。
 * @param value 待检查的值。
 * @returns 是否形如 `sha256:<64 位小写十六进制>`。
 */
export declare function isRevisionId(value: unknown): value is string;
/**
 * 把工作区相对路径换算成项目内相对路径。
 * @param projectDir 已规范化的项目目录（`.` 表示工作区根）。
 * @param workspaceRelPath 工作区相对路径。
 * @returns 项目内相对路径。
 */
export declare function projectRelativePath(projectDir: string, workspaceRelPath: string): string;
/** 自然序比较：数字段按数值比较，便于 `第2章` 排在 `第10章` 之前。 */
export declare function naturalCompare(left: string, right: string): number;
/**
 * 生成新章正文文件名（项目内相对，调用方再拼上支线目录）。
 * @param order 章序号（从 1 开始）。
 * @param title 作者给出的章节标题。
 * @returns 文件名，或拒绝原因。
 */
export declare function chapterFileName(order: number, title: string): {
    ok: true;
    name: string;
} | {
    ok: false;
    reason: string;
};
/**
 * 取某支线当前接点（order 最大的一章）。
 * @param index 作品索引。
 * @param branchId 支线 id。
 * @returns 接点章节，或 `undefined`。
 */
export declare function tipOfBranch(index: ProjectIndex, branchId: string): ChapterRecord | undefined;
/**
 * 列出某支线的章节，按 order 升序。
 * @param index 作品索引。
 * @param branchId 支线 id。
 * @returns 章节数组。
 */
export declare function chaptersOfBranch(index: ProjectIndex, branchId: string): readonly ChapterRecord[];
/** 一条待提交的故事记录候选（作者授权前由模型提出）。 */
export type StateChangeProposal = StoryChangeProposal;
/** 正式采用提交计划：先写章节文件，再替换索引；索引是正式状态的唯一权威。 */
export interface AdoptionPlan {
    readonly nextIndex: ProjectIndex;
    readonly chapter: ChapterRecord;
    readonly chapterFile: {
        readonly path: string;
        readonly text: string;
    };
    readonly storyStateKeys: readonly string[];
    readonly storyRecordIds: readonly string[];
    readonly knowledgeRecordIds: readonly string[];
    readonly relationshipRecordIds: readonly string[];
}
/** 提交计划失败编码。 */
export type AdoptionPlanFailure = {
    readonly ok: false;
    readonly code: 'branch_not_found';
    readonly message: string;
} | {
    readonly ok: false;
    readonly code: 'predecessor_not_tip';
    readonly message: string;
} | {
    readonly ok: false;
    readonly code: 'chapter_id_conflict';
    readonly message: string;
} | {
    readonly ok: false;
    readonly code: 'chapter_file_conflict';
    readonly message: string;
} | {
    readonly ok: false;
    readonly code: 'invalid_chapter_title';
    readonly message: string;
} | {
    readonly ok: false;
    readonly code: 'state_basis_missing';
    readonly message: string;
} | {
    readonly ok: false;
    readonly code: 'invalid_state_change' | 'story_record_not_found' | 'story_record_ambiguous' | 'story_record_identity_mismatch' | 'invalid_knowledge_change' | 'knowledge_record_not_found' | 'knowledge_identity_mismatch' | 'invalid_relationship_change' | 'relationship_record_not_found' | 'relationship_identity_mismatch';
    readonly message: string;
};
/** 提交计划结果。 */
export type AdoptionPlanResult = ({
    readonly ok: true;
} & AdoptionPlan) | AdoptionPlanFailure;
/** 保证正文以单个换行结尾，避免文件末尾的空白差异反复产生新版本。 */
export declare function finalizeChapterText(text: string): string;
/**
 * 规划一次正式采用：校验前章仍是支线接点、标题可用、文件不冲突、故事记录有原文依据，
 * 并返回写盘后的完整索引与新正文。
 * @param index 当前作品索引。
 * @param input 采用输入（已通过审核与授权检查）。
 * @returns 提交计划，或失败原因。
 */
export declare function planAdoption(index: ProjectIndex, input: {
    readonly branchId: string;
    readonly predecessorChapterId: string;
    readonly chapterId: string;
    readonly chapterTitle: string;
    readonly draftText: string;
    /** 实际写入正文文件的规范化文本哈希（含结尾换行），作为章节版本号。 */
    readonly chapterRevisionId: string;
    readonly nowIso: string;
    readonly stateChanges: readonly StateChangeProposal[];
    /** 本章带来的“谁知道什么”；只在正式采用时写入人物所知。 */
    readonly knowledgeChanges?: readonly KnowledgeChangeProposal[];
    /** 本章带来的单方向关系变化；只在正式采用时写入。 */
    readonly relationshipChanges?: readonly RelationshipChangeProposal[];
    /** 正式提交身份；写入索引，恢复时只认它，不靠标题/路径/正文推断。 */
    readonly submissionId?: string;
}): AdoptionPlanResult;
/**
 * 校验并规范化作品索引。字段缺失、类型不符、id 重复、order 不递增、路径越界都会报错。
 * @param raw 从 `project.json` 解析出的值。
 * @returns 规范化索引或全部错误。
 */
export declare function parseProjectIndex(raw: unknown): ParseProjectIndexResult;
