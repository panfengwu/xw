/**
 * 0.2.46｜E 线：主笔按版取舍动作的固定接口（仅 stage 试读同稿审核）。
 *
 * 三个导出：
 * - `ACTION_RETENTIONS_SCHEMA`：`writing_review` 在 stage 试读下的可选数组属性 schema；
 *   只作模型提示，执行层与服务层仍须各自独立核对（不能靠 schema）。
 * - `parseActionRetentions`：只解析 `actionRetentions` 字段值（缺字段由 A 判断），严格只认
 *   `{ actionRef, sawRefs }`；不 trim 修复、不做成员身份授权（由 D 核对引用归属）。
 *   合法 `[]` 返回 `[]`，其余非法一律 `undefined`。
 * - `renderActionChoices`：只接收本次完整成功的 stage next 回包，只返回新增的“本版可选动作”
 *   段；旧 045 回执仍由原 `renderActionReceipt` 照常展示（A 保留原调用）。没有合法新部分
 *   （旧回执、`actionChoices` 缺失/错配、失败或非 next）一律返回 `undefined`。
 *
 * 纯函数：不读文件、DOM、环境、时钟、随机数或本地状态，不修改入参，无副作用。
 * 坏输入只省略或返回 `undefined`，绝不抛异常。
 */
/** 主笔提交的一项取舍：一个动作引用，加要保留的已核视图引用（空数组只留本人）。 */
export interface ActionRetention {
    actionRef: string;
    sawRefs: string[];
}
/**
 * `writing_review` 在 stage 试读下的可选数组属性：主笔要保留的动作引用。
 *
 * - 整个字段省略 = 本版不保留动作；`[]` 在 stage 也按旧路径不写正记录。
 * - 每项只认 `{ actionRef, sawRefs }` 两键；`sawRefs: []` 只留本人动作。
 * - 总动作 0..8；单动作所见 0..8；合计所见 0..8；整批引用不得重复。
 * - 这是 schema 提示，执行层与服务层仍用独立解析严格核对。
 */
export declare const ACTION_RETENTIONS_SCHEMA: {
    readonly type: "array";
    readonly description: "仅 stage 试读同稿审核可选（writing_review.actionRetentions）：本版要保留的动作引用，只从同一会话、同一任务仍有效的 writing_actor_stage 成功回包的“本版可选动作”段复制。每项只认 {actionRef, sawRefs}；act-/saw- 引用原样复制。省略整个字段表示未记录本版动作取舍；不选不会自动记录，也不会自动全留。总动作 0..8，单动作所见 0..8，合计所见 0..8，整批引用不得重复。";
    readonly maxItems: 8;
    readonly items: {
        readonly type: "object";
        readonly additionalProperties: false;
        readonly properties: {
            readonly actionRef: {
                readonly type: "string";
                readonly pattern: "^act-[0-9a-f]{32}$";
                readonly description: "选用项动作短引用：act- 加 32 位小写十六进制；原样复制，不要自填、改写、补位或加空白。";
            };
            readonly sawRefs: {
                readonly type: "array";
                readonly description: "本项要保留的所见短引用（sawRefs）：saw- 加 32 位小写十六进制，按回包所列视图引用填写；空数组只留本人动作，未列出的视图不可选。";
                readonly maxItems: 8;
                readonly uniqueItems: true;
                readonly items: {
                    readonly type: "string";
                    readonly pattern: "^saw-[0-9a-f]{32}$";
                };
            };
        };
        readonly required: readonly ["actionRef", "sawRefs"];
    };
};
/**
 * 解析主笔提交的 `actionRetentions` 字段值。
 *
 * `raw` 是字段值本身（不是整份工具参数）；缺字段由 A 在调用前判断。
 * 仅接受数组：元素为普通对象且恰好 `{ actionRef, sawRefs }` 两键；actionRef 为
 * `act-` + 32 位小写十六进制，sawRefs 为该格式 `saw-` 引用的数组。
 * 限额：动作 0..8、单动作所见 0..8、合计所见 0..8；整批所有引用（动作与所见）不得重复，
 * 提交顺序原样保留。只做格式与结构核对，不判断引用是否存在、属于谁（由 D 负责）。
 * 返回深拷贝（新对象/新数组），入参与其互不影响。
 *
 * @returns 合法时返回新的 `ActionRetention[]`（`[]` 合法）；任何非法输入返回 `undefined`。
 */
export declare function parseActionRetentions(raw: unknown): ActionRetention[] | undefined;
/**
 * 从本次完整成功的 stage next 工具值渲染新增的“本版可选动作”段（只返回新段）。
 *
 * 口径：
 * - 只有完整成功的 next（`ok:true`、`action:'next'`、`candidatesOnly:true`、`stateWritten:false`，
 *   且 `actionReceipt` 合法）才可能渲染；先复用原 `renderActionReceipt` 严格核对完整回包与
 *   回执，回执不合法直接返回 `undefined`（旧“动作交接”段由 A 保留的原调用展示）。
 * - 旧 045 回执（缺 `actionChoices`）：返回 `undefined`（不显示新段，旧段照常展示）。
 * - `actionChoices` 出现且与回执可选集合严格一致、且确有可选动作：只返回“本版可选动作”段。
 * - `actionChoices` 出现但任一错配（引用格式、夹带字段、错序错组、跨项重号、少/多一项、
 *   来源或实收 unknown）：返回 `undefined`（安全降级，A 只展示旧段）。
 * - 失败、非 next、回执本身非法或异常输入：返回 `undefined`，绝不抛异常。
 *
 * 新段只含固定文案、`选用#N`、`视图#M`（下标 +1）与真实短引用；不显示姓名、原文、私念、
 * 路径、内部 0 起下标或未决备注，也不声称动作完成、入稿或人物记住。不修改入参。
 *
 * @param value 本次工具调用的完整响应对象（不是 args，也不是 actionReceipt 本身）。
 * @returns 新“本版可选动作”段（行间 `\n`、无尾换行）；无合法新部分时返回 `undefined`。
 */
export declare function renderActionChoices(value: unknown): string | undefined;
