/**
 * 同版回读的行摘，不是语义判定器。只处理本次工具已经返回给写手的全文，
 * 不碰索引或作者资料，不替人物断定承诺、违约、动机，不修改任何审核状态。
 */
export interface OrderExcerpt {
    readonly line: number;
    readonly quote: string;
    readonly following: readonly {
        readonly line: number;
        readonly text: string;
    }[];
}
/** Return literal slices. A same-line action starts just after the closing quote. */
export declare function dialogueOrderExcerpts(text: string): OrderExcerpt[];
/** Separate model-facing material only; do not include it in the draft, projection or hash. */
export declare function dialogueOrderNote(text: string): string | undefined;
