/**
 * 旧章改写影响预检｜人物所知线。
 *
 * 只读 `index.knowledgeRecords`：目标章每条显式登记一条所知记录，就列一项
 * `{kind, at, laterOrders}`；`kind` 只表示登记阶段（无 previousRecordId 为
 * `acquired`，有则为 `knowledge_update`），不判断真假，也不按忘记、半听、
 * 未知或误信过滤。
 *
 * 后续章位只按同支线、同 knowledgeId 找：严格晚于目标章序、不晚于截止章序
 * 的其他登记章位，去重升序。同号却在范围内换了 holder、或同号事件无法定位
 * 到本支依据章时，整条线 `stale`；无关身份缺章不影响。不同 knowledgeId
 * 即使同人同文也分列。旧修订号不参与筛选，由上层另行核对。
 *
 * 本模块是纯函数层：不读文件、不访问宿主、不修改输入；内部成功与失败都只
 * 返回固定形状，异常也只投影为固定错误码。
 */
import type { ProjectIndex } from './project.js';
import type { PlotlineLedger } from './plotline-ledger.js';
/** 人物所知命中项的登记阶段标签；不是真假判断。 */
export type KnowledgeTouchKind = 'acquired' | 'knowledge_update';
/** 内部成功结果中的一项；`at` 是原知识表 0 起下标，`laterOrders` 去重升序。 */
export interface KnowledgeTouch {
    readonly kind: KnowledgeTouchKind;
    readonly at: number;
    readonly laterOrders: readonly number[];
}
/** 本线固定失败码。 */
export type KnowledgeTouchesFailureCode = 'invalid' | 'scope' | 'stale' | 'limit';
/** 本线返回值：成功只给三项 Touch，失败只给固定码。 */
export type KnowledgeTouchesResult = {
    readonly ok: true;
    readonly items: readonly KnowledgeTouch[];
} | {
    readonly ok: false;
    readonly code: KnowledgeTouchesFailureCode;
};
/** A 内部构造的只读预检范围（C 只使用 index 与三个范围字段）。 */
export interface KnowledgePreviewScope {
    readonly index: ProjectIndex;
    readonly ledger: PlotlineLedger | null;
    readonly branchId: string;
    readonly chapterId: string;
    readonly throughOrder: number;
}
/**
 * 列出旧章改写会影响到的知识登记。
 * @param scope A 构造的只读预检范围。
 * @returns 成功按原知识表顺序给 Touch；结构非法 invalid、范围不符 scope、
 *          同号身份冲突/后续依据缺失 stale、超限 limit。
 */
export declare function collectKnowledgeTouches(scope: KnowledgePreviewScope): KnowledgeTouchesResult;
