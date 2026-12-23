/* ------------------------------------------------------------------ */
/* 一、可见入口                                                         */
/* ------------------------------------------------------------------ */
/** 普通写作额外注册的唯一试读进度工具名；仅未登记首章，仅记住/恢复/清除。 */
export const TRIAL_PROGRESS_TOOL = 'writing_trial_progress';
/** 工具动作。schema 与执行层都只许这三个动作与可选 projectDir。 */
export const TRIAL_PROGRESS_ACTIONS = ['remember', 'resume', 'forget'];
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
