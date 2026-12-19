/**
 * A1a 公共契约：普通写作「未登记首章」试读进度 writing_trial_progress。
 *
 * 本文件只允许常量、类型与签名；不 import 任何外层模块或未落盘的队友模块。
 * 由 A 独立编译并锁定哈希后派发；B、C、T 与 A-集成只依赖这里，漂移即停报。
 *
 * 锁的归属：
 * - B 拥有选版状态与动作身份：候选刷新、选版语义、同一动作身份并发重入共享首个结果；
 * - C 拥有宿主单句柄与串行变更：唯一打开、首建排队、代次比较、有序关闭；
 * - A 拥有编排：参数层拒绝、流程时点复核（问前/答后/写前）、严格回包与渲染。
 */

/* ------------------------------------------------------------------ */
/* 一、可见入口                                                         */
/* ------------------------------------------------------------------ */

/** 普通写作额外注册的唯一试读进度工具名；仅未登记首章，仅记住/恢复/清除。 */
export const TRIAL_PROGRESS_TOOL = 'writing_trial_progress';

/** 工具动作。schema 与执行层都只许这三个动作与可选 projectDir。 */
export const TRIAL_PROGRESS_ACTIONS = ['remember', 'resume', 'forget'] as const;
export type TrialProgressAction = (typeof TRIAL_PROGRESS_ACTIONS)[number];

/** 工具入参只允许 action 与 projectDir 两个键。 */
export interface TrialProgressArguments {
  readonly action: TrialProgressAction;
  readonly projectDir?: string;
}

/* ------------------------------------------------------------------ */
/* 二、作者问答                                                         */
/* ------------------------------------------------------------------ */

export const TRIAL_QUESTION_CONSENT = 'trial-progress-consent';
export const TRIAL_QUESTION_PICK = 'trial-progress-pick';
export const TRIAL_QUESTION_FORGET = 'trial-progress-forget';

export const TRIAL_CONSENT_REMEMBER = '记住这本书';
export const TRIAL_CONSENT_TRIAL_ONLY = '仅本次试读';
export const TRIAL_FORGET_CONFIRM = '清除本书进度';
export const TRIAL_FORGET_CANCEL = '取消';

/** 一道阻塞单选题；options 为非空互异标签，无默认选项。 */
export interface TrialQuestionSpec {
  readonly id: string;
  readonly question: string;
  readonly detail?: string;
  readonly options: readonly string[];
}

export interface TrialAnswer {
  readonly id: string;
  readonly selected: readonly string[];
  readonly custom?: string;
}

/** 每次回答只认恰好一个对应题号、唯一提供的标签；其余一律不落记录。 */
export type TrialAskOutcome =
  | { readonly kind: 'answered'; readonly answers: readonly TrialAnswer[] }
  | { readonly kind: 'declined'; readonly reason: 'cancelled' | 'rejected' | 'empty' | 'malformed' }
  | { readonly kind: 'unavailable'; readonly code: string; readonly message: string };

/* ------------------------------------------------------------------ */
/* 三、错误码与结果封套                                                  */
/* ------------------------------------------------------------------ */

export const TRIAL_ERROR_MISSING = 'trial_progress_missing';
export const TRIAL_ERROR_DECLINED = 'trial_progress_declined';
export const TRIAL_ERROR_UNAVAILABLE = 'trial_progress_unavailable';
export const TRIAL_ERROR_INVALID = 'trial_progress_invalid';
export const TRIAL_ERROR_STALE = 'trial_progress_stale';
export const TRIAL_ERROR_CONFLICT = 'trial_progress_conflict';
export const TRIAL_ERROR_NO_CANDIDATES = 'trial_progress_no_candidates';

export type TrialErrorCode =
  | typeof TRIAL_ERROR_MISSING
  | typeof TRIAL_ERROR_DECLINED
  | typeof TRIAL_ERROR_UNAVAILABLE
  | typeof TRIAL_ERROR_INVALID
  | typeof TRIAL_ERROR_STALE
  | typeof TRIAL_ERROR_CONFLICT
  | typeof TRIAL_ERROR_NO_CANDIDATES;

/** 失败只用固定业务文案；不透传技术异常、作者回答、内部标识或任何候选原文。 */
export interface TrialProgressFailure {
  readonly ok: false;
  readonly code: TrialErrorCode;
  readonly message: string;
}

export interface TrialRememberSuccess {
  readonly ok: true;
  readonly action: 'remember';
  readonly remembered: true;
  readonly formalStateWritten: false;
}

export interface TrialResumeSuccess {
  readonly ok: true;
  readonly action: 'resume';
  readonly chapterTitle: string;
  readonly text: string;
  readonly revision: string;
  readonly formalStateWritten: false;
}

export interface TrialForgetSuccess {
  readonly ok: true;
  readonly action: 'forget';
  readonly forgotten: true;
  readonly formalStateWritten: false;
}

export type TrialProgressResult =
  | TrialRememberSuccess
  | TrialResumeSuccess
  | TrialForgetSuccess
  | TrialProgressFailure;

/* ------------------------------------------------------------------ */
/* 四、存储领域                                                         */
/* ------------------------------------------------------------------ */

export const TRIAL_STORAGE_NAME = 'writing_trial_progress';
export const TRIAL_STORAGE_VERSION = 1;
export const TRIAL_STORAGE_LAYOUT = 'per-record';
export const TRIAL_STORAGE_TABLE = 'books';
export const TRIAL_RECORD_VERSION = 1;
export const TRIAL_CONSENT_VERSION = 1;
export const TRIAL_LINE = 'opening';
export const TRIAL_MAX_TEXT_BYTES = 128_000;
export const TRIAL_REVISION_PATTERN = /^sha256:[0-9a-f]{64}$/;

/* ------------------------------------------------------------------ */
/* 五、作用域、动作身份与来源凭据（A 观察器 → B）                        */
/* ------------------------------------------------------------------ */

/** openingScope 的作用域身份；key 含 sessionId，不能直接作跨会话键。 */
export interface TrialScopeIdentity {
  readonly key: string;
  readonly projectDir: string;
  readonly projectIdentity: string;
}

/** 宿主工作区绑定：真实 workspace ID 与规范路径；同路径重建换 ID 即失效。 */
export interface TrialWorkspaceInfo {
  readonly workspaceId: string;
  readonly canonicalPath: string;
  readonly status: 'ok' | 'missing-dir';
}

/** 动作身份：真实工具调用（callId），不是模型自报请求号。 */
export interface TrialActionIdentity {
  readonly sessionId: string;
  readonly callId: string;
  readonly scope: TrialScopeIdentity;
  readonly draftId: string;
  readonly revision: string;
}

/** 真实成功且 verdict=pass 的审核动作；blocked/失败/未提交绝不产生凭据。 */
export interface TrialReviewPassEvent extends TrialActionIdentity {
  readonly kind: 'review';
  readonly verdict: 'pass';
}

/** 真实成功的交付（preview）动作；正文以本次交付原文为准。 */
export interface TrialPreviewEvent extends TrialActionIdentity {
  readonly kind: 'preview';
  readonly chapterTitle: string;
  readonly text: string;
}

export type TrialSourceEvent = TrialReviewPassEvent | TrialPreviewEvent;

/**
 * tools.ts 的可选内部观察器：只在旧入口真实执行成功后调用。
 * 刷新时点：
 * - 同一 scope+draftId 重新审核通过 → 该稿旧审核凭据失效，新审通过还须重新展示；
 * - 同一 scope+draftId 再次 preview → 追加一张新卡，不抹掉该稿已有展示；
 * - 新 prepare（新 draftId/revision）不抹掉此前其他稿的合格展示；
 * - 跨工作区、无审核、仅失败展示、同稿被阻断都不算。
 */
export interface TrialProgressObserver {
  readonly noteReviewPass: (event: TrialReviewPassEvent) => void;
  readonly notePreview: (event: TrialPreviewEvent) => void;
}

/* ------------------------------------------------------------------ */
/* 六、候选与选版（B 的业务入口）                                        */
/* ------------------------------------------------------------------ */

export interface TrialCandidate {
  /** 内部键，按来源身份（scope/draftId/revision/previewCallId）唯一；不能按全文或哈希合并。 */
  readonly candidateKey: string;
  readonly sessionId: string;
  readonly scope: TrialScopeIdentity;
  readonly draftId: string;
  readonly revision: string;
  readonly chapterTitle: string;
  readonly text: string;
  readonly reviewCallId: string;
  readonly previewCallId: string;
  readonly reviewedAt: number;
  readonly previewedAt: number;
  /** 展示短摘：首个差异附近原文短摘，合成例须能按编号（如 乙_B02）辨认；不交全文。 */
  readonly excerpt: string;
  /** 单选标签；同一批候选中必须唯一（同文用标题、展示顺序、内部短尾区分）。 */
  readonly label: string;
}

export interface TrialSelectionPorts {
  readonly now: () => number;
  readonly nextId: (prefix: string) => string;
  readonly sha256: (text: string) => string;
}

export interface TrialRecordBinding {
  readonly workspaceId: string;
  readonly canonicalDirDigest: string;
  readonly trialLine: typeof TRIAL_LINE;
  readonly consentVersion: number;
}

export interface TrialResumePayload {
  readonly chapterTitle: string;
  readonly text: string;
  readonly revision: string;
}

export interface TrialSelection {
  readonly noteReviewPass: (event: TrialReviewPassEvent) => void;
  readonly notePreview: (event: TrialPreviewEvent) => void;
  /** 当前作用域的合格候选；只认真实审核+交付动作身份，旧历史/冷读不产生候选。 */
  readonly candidates: (scope: TrialScopeIdentity) => readonly TrialCandidate[];
  /** 选版语义：恰好一个对应题号、唯一已知标签、无夹带非空自定义；否则返回 declined。 */
  readonly pickChoice: (candidates: readonly TrialCandidate[], answer: TrialAnswer) => TrialCandidate | TrialProgressFailure;
  /** 规范目录绑定摘要（不含原文与内部标识）。 */
  readonly dirDigest: (workspaceId: string, projectIdentity: string) => string;
  /** 只把选中一份组装成不可变记录；记录校验覆盖范围、来源、正文、标题和选择。 */
  readonly buildRecord: (candidate: TrialCandidate, binding: TrialRecordBinding, bookId: string, grantedAtIso: string, revisionCount: number) => TrialBookRecord;
  /** resume 前验证记录完整性与范围；不符/损坏/同路径新身份 → stale，缺记录由调用方判 missing。 */
  readonly verifyRecord: (record: TrialBookRecord, binding: TrialRecordBinding) => TrialResumePayload | TrialProgressFailure;
  /** 同一动作身份并发重入共享首个结果（成功或失败），不重复执行、不重复问。 */
  readonly guardShared: <T>(identity: TrialActionIdentity, run: () => Promise<T>) => Promise<T>;
  /** 撤销/释放：dispose 或范围失效后不再出新候选，也不从历史复建。 */
  readonly release: (sessionId?: string) => void;
}

/** B 独立可运行测试签名。 */
export type CreateTrialSelection = (ports: TrialSelectionPorts) => TrialSelection;

/* ------------------------------------------------------------------ */
/* 七、试读进度记录                                                     */
/* ------------------------------------------------------------------ */

export interface TrialSelectedSource {
  readonly sessionId: string;
  readonly draftId: string;
  readonly revision: string;
  readonly chapterTitle: string;
  readonly text: string;
  readonly reviewCallId: string;
  readonly previewCallId: string;
  readonly previewedAt: number;
}

export interface TrialBookRecord {
  readonly recordVersion: typeof TRIAL_RECORD_VERSION;
  readonly bookId: string;
  readonly workspaceId: string;
  readonly canonicalDirDigest: string;
  readonly trialLine: typeof TRIAL_LINE;
  readonly consentVersion: number;
  readonly grantedAtIso: string;
  readonly selected: TrialSelectedSource;
  readonly textSha256: string;
  readonly revisionCount: number;
  readonly checksum: string;
}

/* ------------------------------------------------------------------ */
/* 八、宿主端口与存储句柄（C）                                           */
/* ------------------------------------------------------------------ */

export interface TrialBooksTable {
  readonly get: (key: string) => TrialBookRecord | undefined;
  readonly entries: () => readonly (readonly [string, TrialBookRecord])[];
  /** 仅在键不存在时创建；已存在 → conflict，绝不无条件覆盖。 */
  readonly create: (key: string, row: TrialBookRecord) => Promise<void>;
  /** 在宿主 update 回调内比较预期代次；不符 → conflict，不静默覆盖。 */
  readonly replace: (key: string, next: TrialBookRecord, expectedRevisionCount: number) => Promise<void>;
  /** 确认清除不得删掉后来改选的版本；代次不符 → conflict；缺键 → stale，禁止自行 put。 */
  readonly remove: (key: string, expectedRevisionCount: number) => Promise<void>;
}

export interface TrialStoragePort {
  readonly open: (request: {
    readonly name: string;
    readonly version: number;
    readonly layout: 'per-record';
    readonly tables: {
      readonly books: { readonly valueSchema: { readonly parse: (value: unknown) => unknown } };
    };
  }) => Promise<{
    readonly table: (name: string) => unknown;
    readonly close: () => Promise<void>;
  }>;
}

export interface TrialQuestionsPort {
  readonly ask: (request: {
    readonly questions: readonly TrialQuestionSpec[];
    readonly agent: unknown;
    readonly signal?: AbortSignal;
  }) => Promise<{ readonly answers: readonly TrialAnswer[] }>;
}

export interface TrialWorkspaceRegistryPort {
  readonly resolveByPath: (path: string) => Promise<TrialWorkspaceInfo | undefined>;
}

export interface TrialProgressHostPorts {
  readonly workspaceRegistry: TrialWorkspaceRegistryPort;
  readonly userQuestions: TrialQuestionsPort;
  readonly storageDomain: TrialStoragePort;
}

export interface TrialProgressHost {
  /** 解析真实工作区；不 create/attach、不读目录列表；未解析 → undefined。 */
  readonly resolveWorkspace: (cwd: string) => Promise<TrialWorkspaceInfo | undefined>;
  /** 真实根会话阻塞单选；严格校验回答结构；拒绝/取消/空答/结构不符 → declined。 */
  readonly askBlocking: (spec: TrialQuestionSpec, agent: unknown, signal?: AbortSignal) => Promise<TrialAskOutcome>;
  /** 单宿主唯一句柄 + 串行变更队列；首建排队后再读当前；关闭后可重开；同域二开不重进。 */
  readonly withBooks: <T>(run: (books: TrialBooksTable) => Promise<T>) => Promise<T>;
  /** 有序关闭；dispose 后不再多问、多写、复建；幂等。 */
  readonly dispose: () => Promise<void>;
}

/** C 独立可运行测试签名。 */
export type CreateTrialProgressHost = (ports: TrialProgressHostPorts) => TrialProgressHost;
