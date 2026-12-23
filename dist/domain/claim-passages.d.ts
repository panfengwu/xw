/**
 * E｜审阅疑点回读（0.2.47 并行 07）：跨章找支持和反向线索，保留分歧。
 *
 * 纯函数层：只回答“这条线索在所给章节里字面出现在哪里”，不裁定含义或真假。
 * - 不判断引文语义、证据方向、声称真假或强弱，不计分、不改单，也不报告是否已听、是否已完成；
 * - 不读盘、不联网、不改输入、不缓存、不注册工具；不返回引文、整章、章节 ID、修订号、路径或异常；
 * - 未给 basisAt 时按传入章节顺序逐章调用 locatePreviewBasis 后再合计，不跨章拼字；
 *   给了 basisAt 只核该版该章，章缺失 unavailable、修订不符 stale，不按同文转到别的章或修订；
 * - 每条线索全域最多保留前 3 个点；只有确实出现第 4 个（同章 more 或后章又有）才 more:true。
 */
/** 每条线索的方向：支持或反向。程序只回传方向，不比较两侧条数或强弱。 */
export type ClaimCueSide = 'support' | 'counter';
/** 线索定位类别；unavailable/stale 只在给了 basisAt 时出现。 */
export type ClaimPassageMatch = 'unique' | 'multiple' | 'missing' | 'unavailable' | 'stale';
/** 一个命中点：chapterIndex 为 chapters 原始下标；offset/line 只按该章正文计算。 */
export interface ClaimPassagePoint {
    chapterIndex: number;
    offset: number;
    line: number;
}
/** 一条线索的结果；index 为该线索在自己所属声称的 cues 里的下标。 */
export interface ClaimPassageCueResult {
    index: number;
    side: ClaimCueSide;
    match: ClaimPassageMatch;
    points: ClaimPassagePoint[];
    more: boolean;
}
/** 一条声称的结果；index 为该声称在 claims 里的下标。 */
export interface ClaimPassageRow {
    index: number;
    cues: ClaimPassageCueResult[];
}
/** 成功结果只含 ok/rows；失败结果只含 ok/code（version 或 invalid）。 */
export type LocateClaimPassagesResult = {
    ok: true;
    rows: ClaimPassageRow[];
} | {
    ok: false;
    code: 'version' | 'invalid';
};
/**
 * 在调用方给出的只读章节切片里，为每条声称的每条线索定位字面命中。
 *
 * - 输入根须为普通对象，含逐字相等的 `versionId`/`expectedVersionId`；版本不同返回 `version`，
 *   缺键、空白、非字符串或结构/范围错误返回 `invalid`；不抛原生异常、不改输入、不缓存；
 * - `chapters` 至多 256 章（可空），`chapterId` 唯一且为合法编号，`revisionId` 为 sha256 身份，
 *   `text` 为字符串（可空）；`claims` 至多 16 项（可空），每项 `cues` 1–8 条，`id` 唯一；
 *   `side` 只认 support/counter，`quote` 为非空白字符串，`basisAt` 若给须为 {chapterId,revisionId}；
 * - 未给 `basisAt`：按章节顺序逐章定位后合计 `unique|multiple|missing`，全部章最多留前 3 点，
 *   出现第 4 个才 `more:true`；给了 `basisAt`：只核该章该修订，缺失 `unavailable`、异版 `stale`；
 * - 结果只有下标、方向、定位类别、前 3 个起点与 more；不返回引文、正文、ID、修订号或任何真假判断。
 *
 * @param input 未知形状的只读输入（不会被改写）。
 * @returns 成功 `{ok:true,rows}`；失败仅 `{ok:false,code:'version'|'invalid'}`。
 */
export declare function locateClaimPassages(input: unknown): LocateClaimPassagesResult;
