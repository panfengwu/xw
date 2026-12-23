/**
 * 剧情线回查的最小只读层：不做新索引、不保存“线”的身份。
 *
 * 一次查询用作者给的事情/物件/人名作为范围，在**已采用章节正文**里找原文段落，
 * 按章节顺序返回步骤和最后一条依据。查询词只负责把相关段落取回来，不负责证明
 * 人物知道、事情已经完成或下一步该发生什么。
 */
export interface PlotlineParagraph {
    readonly quote: string;
    readonly matchedTerms: readonly string[];
    /** 本章内的段落序号，用于稳定排序。 */
    readonly index: number;
}
/** 去重、去空，保持作者给的顺序。 */
export declare function normalizePlotlineTerms(values: readonly (string | undefined)[]): readonly string[];
/** 按空行拆段；没有空行时按单行拆。原句不裁剪内部空白。 */
export declare function splitPlotlineParagraphs(text: string): readonly string[];
/** 一段是否命中任一词；返回实际命中的词。 */
export declare function matchPlotlineParagraph(quote: string, terms: readonly string[]): readonly string[];
export declare function findPlotlineParagraphs(text: string, terms: readonly string[]): readonly PlotlineParagraph[];
