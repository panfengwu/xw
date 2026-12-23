/**
 * 0.2.46｜动作按版留证（C）：持久化形状、规范校验串与逐人冷读投影。
 *
 * 纯函数层：不读文件、环境、时间、随机数或随机 ID，不 import 上层模块，也不保留模块级可变状态。
 * 这里只还原主笔在某一版显式保留的动作与所见：did/saw 不是动作已完成、现实发生、
 * 人物情绪、记忆、关系或世界后果的证明；程序不凭同字、包含关系或后台来源猜主笔意图，
 * 也不给匿名接收者补来源、不把未见的后半段补进本人材料。
 *
 * 格式 1（无额外字段）：
 * - 顶层只有 version=1 与 entries；entries 1..8 项，每项只有 actor/text/saw。
 * - 每条 saw 只有 holder/fragment，可带 recognizedFrom；同一动作内 holder 唯一且不能是 actor。
 * - actor/holder 是合法精确姓名：非空、最长 80 个 JS 单元、首尾无空白、无控制字符或行分隔符。
 * - 动作与片段非空（不能只有空白）、最长 600 个 JS 单元；片段必须是原动作内的连续子串。
 * - recognizedFrom 若存在必须严格等于该动作的 actor；匿名必须缺少该字段。
 * - 全部条目合计 0..8 条所见；独立条目（即使同人同字）不去重，重复发生原样保留。
 * 空槽、损坏、错字段、额外元数据或重复 holder 一律整份拒绝，不返回部分有效条目。
 */
/** 一条实际看见的动作片段；holder 是看见的人，recognizedFrom 只在认出来源时出现。 */
export interface Seen {
    holder: string;
    fragment: string;
    recognizedFrom?: string;
}
/** 一条主笔保留的动作：actor 做 text，saw 列出该动作被谁看见。 */
export interface Entry {
    actor: string;
    text: string;
    saw: Seen[];
}
/** 格式 1：本版保留的动作与所见；只有非空正选才生成这样的记录。 */
export interface RecordV1 {
    version: 1;
    entries: Entry[];
}
/**
 * 只读记录视图：调用方持有的 readonly 记录（包括旧持久对象的只读类型）可直接传入
 * trialActionsSha256Payload / projectTrialActions，无需先复制成可变值。
 */
export interface RecordView {
    readonly version: 1;
    readonly entries: readonly {
        readonly actor: string;
        readonly text: string;
        readonly saw: readonly {
            readonly holder: string;
            readonly fragment: string;
            readonly recognizedFrom?: string | undefined;
        }[];
    }[];
}
/** 某人在本版能读到的材料：本人保留的动作全文，以及本人实际看见的片段。 */
export interface TrialActionsProjection {
    did: {
        text: string;
    }[];
    saw: {
        fragment: string;
        recognizedFrom?: string;
    }[];
}
/**
 * 严格解析并深复制一份格式 1 的动作/所见记录。
 * - 任何坏结构、额外字段、空槽、超限、坏姓名、非连续片段、非法认源、自收或重复 holder
 *   都整份返回 undefined；不会丢掉坏行后返回“半真半假”的记录。
 * - 独立条目即使内容相同也原样保留，不去重、不按同字合并；条目与所见顺序按输入数组。
 * - 返回值全部是普通对象/数组，不与输入共享引用；输入可被深度冻结。
 * - 不抛异常；异常读取（坏 getter、代理等）也按整份无效处理。
 */
export declare function parseTrialActions(raw: unknown): RecordV1 | undefined;
/**
 * 构造校验串（应用层再对 UTF-8 串做既有哈希；本函数不计算哈希、不读时钟或展示卡号）：
 * JSON.stringify(['stage-trial-actions-v1', versionId, entries.map(e => [e.actor, e.text, e.saw.map(v => [v.holder, v.fragment, v.recognizedFrom ?? null])])])。
 * 前置条件：record 是已经 parseTrialActions 验证过的格式 1 值（或同形只读值）；这里只编码、不再校验，
 * 也不使用对象键序。条目与所见数组顺序原样进入校验串；匿名所见的 recognizedFrom 以 null 占位。
 * 同一 record 换 versionId 即得不同校验串；版本与内容任一变化都不共用旧摘要。
 */
export declare function trialActionsSha256Payload(versionId: string, record: RecordView): string;
/**
 * 按本人精确姓名展开本版材料：本人做的动作全文进入 did，本人实际看见的片段进入 saw。
 * - 只做精确相等匹配：不 trim、不忽略大小写、不做前缀/同字匹配；未出现或非字符串的 actor 得空投影。
 * - 匿名所见原样保持匿名（缺 recognizedFrom），绝不从后台补上动作的 actor；
 *   所见只给记录里的片段，不把动作全文或未见的后半段补进来。
 * - 记录不满足格式 1 时整份不采信，返回空投影，不跳过坏行后返回部分结果；
 *   冷读层必须先经 parseTrialActions 区分“坏记录”与“真实无项”，不可只凭这里的空投影判空。
 * - 输入只读；每次都返回全新对象与数组，修改结果不会回写记录或影响下一次调用。
 */
export declare function projectTrialActions(record: RecordView, actor: string): TrialActionsProjection;
