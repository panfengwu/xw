/**
 * L｜长篇支线影响：改旧章时，哪几条显式情节线值得回看（并行 08，047 基线）。
 *
 * 只读、同步、纯函数层：给定显式作品版本支线、拟修改的原章与一个截止章序，
 * 从作者自管的情节线台账（047 `PlotlineLedger` 原形）里列出需要复核的线和接点。
 * 本模块只给作者/主笔一个待复核范围，不从同名词、同名标题或搜索命中推断因果，
 * 不替作者改后文，也不判定改稿是否已经把后文“写坏”。
 *
 * 边界：
 * - 复用 047 `parsePlotlineLedger` 校验并规范化台账（保留 40 条线、1200 个接点、
 *   各字段长度与 pending 的 null/[] 语义）；调用前先自检普通对象、自身键、数组稠密与上限，
 *   避免原解析器静默放过稀疏 pending 或继承字段。任何结构问题整份 `invalid`，不返回半份结果。
 * - 只选同 `branchId` 且在 `chapterOrder === edited.order` 有接点的线；接点章号或修订与当前章
 *   不符仍保留该线，只在对应步骤报 `stale`，不静默漏掉待核。故事线 id 不等于作品版本支线。
 * - `steps` 只列同支线、`edited.order..throughOrder`（含两端）的接点，按 `chapterOrder` 升序，
 *   每项带台账原下标；章缺失 `unavailable`、章序或修订不符 `stale`，否则原样转述
 *   `locatePreviewBasis` 的 `unique | multiple | missing`，仅 `unique` 给唯一 `{offset, line}`。
 *   未来章、别支接点不参与判断，也不返回任何正文或原句。
 * - `latestIndex` 先取 `latestPlotlineCheckpoint` 在截止时点的最后接点原下标，再判依据：
 *   末项非 `unique` 时 `pending: 'unverified'`；末项 `unique` 才按末项 pending 原值给出
 *   `null → 'unknown'`、`[] → 'none'`、有项 `→ 'open'`，不借早期状态。
 *   `needsCheck` 只要所列任何一步非 `unique` 就为真，即使末项 pending 已知。
 * - 输入根须为普通对象；版本双键先做编号形状检查，坏键 `invalid`、两个合法键不同 `version`。
 *   先完成全部结构校验，再判 `stale`（作品不符、edited 不在范围或章号/序/修订不一致）。
 *   结果严格白名单，只含下标、检查类别、唯一位置、pending 分类与布尔；失败只含 `{ok:false, code}`。
 *   不读盘、不联网、不读会话、不自验文件哈希、不缓存、不改输入、不抛原生异常。
 */
/** 单步依据核对结果：章缺失、同章异序/异修订，或原定位器的三种结果。 */
export type LineImpactCheck = 'unavailable' | 'stale' | 'unique' | 'multiple' | 'missing';
/** 末项 pending 分类；`unverified` 表示末项依据未唯一命中，不借更早的待办状态。 */
export type LineImpactPending = 'unverified' | 'unknown' | 'none' | 'open';
/** 失败码：版本不符、结构/范围无效，或请求依据已过期（作品、edited 或截止范围不符）。 */
export type LineImpactFailureCode = 'version' | 'invalid' | 'stale';
/** 唯一命中的起点；offset 按规范化 LF 正文的 UTF-16 单元计（0 起），line 按 LF 计（1 起）。 */
export interface LineImpactPoint {
    readonly offset: number;
    readonly line: number;
}
/** 一个复核步骤；index 为该接点在所属故事线 checkpoints 中的原下标。 */
export interface LineImpactStep {
    readonly index: number;
    readonly check: LineImpactCheck;
    /** 仅 `check === 'unique'` 时是唯一 `{offset, line}`；其余一律 null。 */
    readonly point: LineImpactPoint | null;
}
/** 一条需要复核的故事线；index 为该线在 ledger.lines 中的原下标。 */
export interface LineImpactLine {
    readonly index: number;
    /** 同支线、edited.order..throughOrder（含两端）的接点，按 chapterOrder 升序。 */
    readonly steps: readonly LineImpactStep[];
    /** 截止时点该支线最后接点的原下标（先取最后，再判依据）。 */
    readonly latestIndex: number;
    readonly pending: LineImpactPending;
    /** 所列任何一步非 unique 即为 true。 */
    readonly needsCheck: boolean;
}
/** 成功结果严格白名单：只含 ok 与待复核线列表。 */
export interface LineImpactSuccess {
    readonly ok: true;
    readonly lines: readonly LineImpactLine[];
}
/** 失败结果只有 ok 与 code 两个键，不带原因、路径、编号或异常信息。 */
export interface LineImpactFailure {
    readonly ok: false;
    readonly code: LineImpactFailureCode;
}
export type LineImpactResult = LineImpactSuccess | LineImpactFailure;
/**
 * 列出改旧章时值得回看的显式情节线接点（只读、纯同步、不缓存、不改输入）。
 *
 * 输入为普通对象，含 expectedVersionId/versionId、projectId、branchId、throughOrder、
 * edited{chapterId,order,revisionId}、chapters 与 047 原形 ledger。成功只返回
 * `{ok:true, lines}`；失败只返回 `{ok:false, code}`（version/invalid/stale）。
 * 不返回标题、progress、正文、原句、待办正文或幕后消息，也不证明后文已被写坏。
 *
 * @param input 未知形状的只读输入（不会被改写）。
 * @returns 成功 `{ok:true, lines:[{index, steps, latestIndex, pending, needsCheck}]}`；
 *   失败 `{ok:false, code:'version'|'invalid'|'stale'}`。
 */
export declare function traceLineImpact(input: unknown): LineImpactResult;
