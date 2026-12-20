/**
 * 全线 04 · A 线：续章 `start` 的完整空模板兼容。
 *
 * 真实续读中，模型会把整套参数声明一次性填满后再调用 `start`：
 * `{ action: 'start', chapterTitle: '', deliveries: [], draftId: '', findings: [],
 *   projectDir: '', retain: [], selected: [], summary: '', text: '', verdict: 'pass' }`
 * 其中只有 action 是业务输入；空串、空数组和 `verdict: 'pass'` 在这个动作里不构成
 * 审核结论、选择或授权。旧入口按 `ACTION_KEYS.start` 先拒绝多出来的九个键，于是同一
 * 书位上的 `start` 与极小的 `{ action: 'start' }` 不等效。
 *
 * 本模块只负责这一个已证实的形状，不推广到其它动作或其它填充方式：
 * - 只有 11 个键齐全、且九个非 action 字段全部为空/中性时，才可与极小请求等效读回；
 * - `projectDir` 非空但合法时不是“空模板”：保留目录，仍由既有 normalize/scope 规则校验；
 * - 缺键、增键、未知键、非空值、错型、数组/对象错型、空白串、越界目录一律拒绝；
 * - 不修改或静默丢弃有意义的字段，不回显输入片段，也不做任何自动重试。
 *
 * 接入约定（由 `continuity-tool.ts` 的 execute 调用）：
 * 1. 保留 normalize 之前的原始参数，用它计算 callId 指纹（保证同 ID 换参仍是 conflict）；
 * 2. 校验 action 属于十动作后、旧 `ACTION_KEYS` 检查前调用本函数；
 * 3. `ok: false` 时抛 `ToolArgsError(message)`；`ok: true` 时把 `args` 交给后续既有
 *    白名单、projectDir 规范化与 dispatch。其它九个动作原样返回，旧行为不变。
 */

import { normalizeProjectDir } from '../../domain/project.js';

/** 已观测的完整空模板（A1）恰好拥有的 11 个键；顺序不参与判定。 */
export const START_TEMPLATE_KEYS_04 = [
  'action',
  'chapterTitle',
  'deliveries',
  'draftId',
  'findings',
  'projectDir',
  'retain',
  'selected',
  'summary',
  'text',
  'verdict',
] as const;

export type StartTemplateKey04 = (typeof START_TEMPLATE_KEYS_04)[number];

export interface NormalizedStartArgs04 {
  readonly ok: true;
  /** 交给后续白名单与 dispatch 的参数；完整的空模板已收敛为极小请求或带目录的极小请求。 */
  readonly args: Record<string, unknown>;
  /** 是否走的是完整 11 键空模板兼容路径（projectDir 为空时即与 minimal 等效）。 */
  readonly template: boolean;
}

export interface RejectedStartArgs04 {
  readonly ok: false;
  /** 安全、可行动的最小纠正提示；不含输入字段值或路径片段。 */
  readonly message: string;
}

export type NormalizeStartArgs04Result = NormalizedStartArgs04 | RejectedStartArgs04;

const START_ARG_HINT_04 =
  'start 只接受 action 与可选的 projectDir。请改传 {action:"start"}（可带工作区内有效 projectDir）；'
  + '若确为完整空模板，须恰好 11 键齐全，且 chapterTitle、draftId、summary、text 为空字符串，'
  + 'deliveries、findings、retain、selected 为空数组，projectDir 为空字符串或有效相对目录，verdict 为 pass。'
  + '未读取任何进度。';

const START_DIR_HINT_04 =
  'start 的 projectDir 不是有效的相对目录；只接受空字符串（默认工作区根）或工作区内有效的相对目录。'
  + '请改传 {action:"start"}，或给出有效 projectDir。未读取任何进度。';

const TEMPLATE_KEYS: ReadonlySet<string> = new Set(START_TEMPLATE_KEYS_04);

function isNeutralTemplate(parsed: Record<string, unknown>): boolean {
  return parsed.chapterTitle === ''
    && parsed.draftId === ''
    && parsed.summary === ''
    && parsed.text === ''
    && parsed.verdict === 'pass'
    && Array.isArray(parsed.deliveries) && parsed.deliveries.length === 0
    && Array.isArray(parsed.findings) && parsed.findings.length === 0
    && Array.isArray(parsed.retain) && parsed.retain.length === 0
    && Array.isArray(parsed.selected) && parsed.selected.length === 0;
}

function hasExactTemplateKeys(parsed: Record<string, unknown>): boolean {
  const keys = Object.keys(parsed);
  return keys.length === TEMPLATE_KEYS.size && keys.every(key => TEMPLATE_KEYS.has(key));
}

/**
 * 归一 `start` 的完整空模板；其它九个动作或本来就极小的 start 参数原样返回。
 *
 * 只有 `{ action:'start', chapterTitle:'', deliveries:[], draftId:'', findings:[],
 * projectDir:'', retain:[], selected:[], summary:'', text:'', verdict:'pass' }`
 * 的完整 11 键形状会被收拢为 `{ action:'start' }`；`projectDir` 为合法非空相对目录时
 * 保留规范化后的目录，交给既有 scope 校验（不等同于 minimal，也不会被静默丢掉）。
 */
export function normalizeContinuityStartArgs04(parsed: Record<string, unknown>): NormalizeStartArgs04Result {
  if (parsed.action !== 'start') return { ok: true, args: parsed, template: false };

  // 极小请求及其原有可选字段：完全不碰，旧 optionalString/normalizeProjectDir 行为原样保留。
  if (Object.keys(parsed).every(key => key === 'action' || key === 'projectDir')) {
    return { ok: true, args: parsed, template: false };
  }

  // 任何不完整/增键/未知键/部分模板都不得当占位，也不得静默删键后放行。
  if (!hasExactTemplateKeys(parsed)) return { ok: false, message: START_ARG_HINT_04 };
  if (!isNeutralTemplate(parsed)) return { ok: false, message: START_ARG_HINT_04 };

  const projectDir = parsed.projectDir;
  if (typeof projectDir !== 'string') return { ok: false, message: START_ARG_HINT_04 };
  if (projectDir === '') return { ok: true, args: { action: 'start' }, template: true };

  // 显式给出的真实目录是有义输入：不能删空，按既有规则解析并由 scope 校验。
  if (projectDir.trim().length === 0) return { ok: false, message: START_DIR_HINT_04 };
  const normalized = normalizeProjectDir(projectDir);
  if (!normalized.ok) return { ok: false, message: START_DIR_HINT_04 };
  return { ok: true, args: { action: 'start', projectDir: normalized.path }, template: true };
}
