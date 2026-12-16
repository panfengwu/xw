/**
 * 作者自管的薄台账：稳定的故事线 ID、显式接点、证据。
 *
 * 从 0.2.11 只读原型迁入：不写入作品索引，也不根据搜索命中生成记录。
 * 本模块是纯函数层，不读文件、不写文件、不调模型。
 */

import { isRevisionId } from './project.js';
import type { StoryBasis } from './story-records.js';

/** 作者台账位置（工作区相对路径）。 */
export const PLOTLINE_LEDGER_PATH = '.writing/plotline-ledger.json';
/** 单份台账上限。 */
export const MAX_PLOTLINE_LEDGER_CHARS = 400_000;
const MAX_LINES = 40;
const MAX_CHECKPOINTS = 1200;

/** 一条故事线在一个版本、一个章位上的作者标注。 */
export interface PlotlineCheckpoint {
  /** 作品索引的版本支线，不是故事中的情节线。 */
  readonly branchId: string;
  /** 与 chapterId 一起核对；没有文件时也只在声明的范围内显示待核。 */
  readonly chapterOrder: number;
  readonly basis: StoryBasis;
  readonly progress: string;
  /** null 是没标；空数组是作者明确标注没有未了项。 */
  readonly pending: readonly string[] | null;
}

/** 一条故事线。 */
export interface PlotlineLedgerLine {
  readonly id: string;
  readonly title: string;
  readonly checkpoints: readonly PlotlineCheckpoint[];
}

/** 一份台账。 */
export interface PlotlineLedger {
  readonly version: 1;
  readonly projectId: string;
  readonly lines: readonly PlotlineLedgerLine[];
}

/** 解析结果。 */
export type ParsePlotlineLedgerResult = { readonly ok: true; readonly ledger: PlotlineLedger }
  | { readonly ok: false; readonly reason: string };

/** 情节线 ID 的形状。 */
export function isPlotlineLedgerId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/u.test(value) && value.trim() === value;
}

function object(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function shortLine(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max && value.trim() === value && !/[\r\n\u0000-\u001F]/u.test(value);
}

function parseBasis(value: unknown): StoryBasis | undefined {
  const basis = object(value);
  if (basis === undefined || !shortLine(basis.chapterId, 120) || !isRevisionId(basis.revisionId)
    || typeof basis.quote !== 'string' || basis.quote.trim().length === 0 || basis.quote.length > 1200) return undefined;
  return { chapterId: basis.chapterId, revisionId: basis.revisionId, quote: basis.quote.replace(/\r\n?/gu, '\n') };
}

/**
 * 校验并规范化一份情节线台账。
 * @param raw 已解析的 JSON 值。
 * @returns 规范化结果或第一条错误的可读原因。
 */
export function parsePlotlineLedger(raw: unknown): ParsePlotlineLedgerResult {
  const bad = (reason: string): ParsePlotlineLedgerResult => ({ ok: false, reason });
  const data = object(raw);
  if (data === undefined || data.version !== 1 || !shortLine(data.projectId, 120)) return bad('需要 version=1 和作品索引里的 projectId');
  if (!Array.isArray(data.lines) || data.lines.length > MAX_LINES) return bad(`lines 必须是最多 ${MAX_LINES} 条情节线的数组`);
  const lines: PlotlineLedgerLine[] = [];
  const seenIds = new Set<string>();
  let total = 0;
  for (const [i, item] of data.lines.entries()) {
    const line = object(item);
    if (line === undefined || !isPlotlineLedgerId(line.id) || !shortLine(line.title, 100) || !Array.isArray(line.checkpoints) || line.checkpoints.length === 0) {
      return bad(`lines[${i}] 需要稳定的 id、标题和至少一个已标注接点`);
    }
    if (seenIds.has(line.id)) return bad(`lines[${i}] 的 id 重复`);
    seenIds.add(line.id);
    total += line.checkpoints.length;
    if (total > MAX_CHECKPOINTS) return bad(`台账接点总数超过 ${MAX_CHECKPOINTS}`);
    const usedPositions = new Set<string>();
    const checkpoints: PlotlineCheckpoint[] = [];
    for (const [j, row] of line.checkpoints.entries()) {
      const cp = object(row);
      const basis = parseBasis(cp?.basis);
      const pending = cp?.pending;
      if (cp === undefined || !shortLine(cp.branchId, 120) || typeof cp.chapterOrder !== 'number' || !Number.isSafeInteger(cp.chapterOrder) || cp.chapterOrder < 1
        || basis === undefined || !shortLine(cp.progress, 280) || (pending !== null && (!Array.isArray(pending) || pending.length > 6 || !pending.every(x => shortLine(x, 180))))) {
        return bad(`lines[${i}].checkpoints[${j}] 的版本支线、章序、依据、进度或待办不合法；pending 未标时填 null`);
      }
      const position = JSON.stringify([cp.branchId, cp.chapterOrder]);
      if (usedPositions.has(position)) return bad(`lines[${i}] 在同一版本、同一章只能标一个接点`);
      usedPositions.add(position);
      checkpoints.push({ branchId: cp.branchId, chapterOrder: cp.chapterOrder, basis, progress: cp.progress, pending });
    }
    lines.push({ id: line.id, title: line.title, checkpoints });
  }
  return { ok: true, ledger: { version: 1, projectId: data.projectId, lines } };
}

/** 只按作者显式接点取最后一步。先选再核证；不能因末项待核而静默退回更旧一步。 */
export function latestPlotlineCheckpoint(line: PlotlineLedgerLine, branchId: string, throughOrder: number): PlotlineCheckpoint | undefined {
  let current: PlotlineCheckpoint | undefined;
  for (const checkpoint of line.checkpoints) {
    if (checkpoint.branchId === branchId && checkpoint.chapterOrder <= throughOrder
      && (current === undefined || checkpoint.chapterOrder > current.chapterOrder)) current = checkpoint;
  }
  return current;
}
