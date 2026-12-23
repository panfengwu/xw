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
import { renderActionReceipt } from './action-receipt-hint.js';
/* ------------------------------------------------------------------ */
/* 固定契约常量                                                        */
/* ------------------------------------------------------------------ */
const MAX_ACTIONS = 8;
const MAX_SAW_PER_ACTION = 8;
const MAX_SAW_TOTAL = 8;
/** 前缀 4 位 + 32 位小写十六进制。 */
const REF_LENGTH = 36;
const ACTION_REF_PATTERN = /^act-[0-9a-f]{32}$/;
const SAW_REF_PATTERN = /^saw-[0-9a-f]{32}$/;
const PICK_KEYS = new Set(['actionRef', 'sawRefs']);
const CHOICE_KEYS = new Set(['selectedIndex', 'actionRef', 'saw']);
const CHOICE_SAW_KEYS = new Set(['viewIndex', 'sawRef']);
// 回执只作与 045 同口径的复核；渲染旧段仍由原 renderActionReceipt 负责。
const RECEIPT_KEYS = new Set(['scope', 'fromBeat', 'toBeat', 'unresolvedCount', 'items']);
const RECEIPT_ITEM_KEYS = new Set(['selectedIndex', 'form', 'origin', 'saw']);
const RECEIPT_SAW_KEYS = new Set(['viewIndex', 'receipt']);
const RECEIPT_SCOPE = 'stage_next_only';
const MAX_RECEIPT_ITEMS = 6;
const MAX_SELECTED_INDEX = 5;
const MAX_VIEW_INDEX = 7;
const CHOICES_TITLE = '本版可选动作（只供同稿审核取舍，不等于写进正文）';
const CHOICES_GUIDE = '在 writing_review.actionRetentions 里逐项填 {actionRef, sawRefs}：sawRefs:[] 只留本人动作；要留所见就填对应视图的引用，未列出的视图不可选。省略字段或空数组即不选；不选不自动记录，也不会自动全留。引用只是备选；同一会话的同一任务中，撤场前可再次明确选择，重审不自动继承；不证明动作完成或人物记得。';
/* ------------------------------------------------------------------ */
/* 严格结构工具                                                        */
/* ------------------------------------------------------------------ */
/** 仅接受普通对象（`{}` 或 null 原型）；数组、类实例、Date/Map 等不算。 */
function isPlainRecord(value) {
    if (typeof value !== 'object' || value === null || Array.isArray(value))
        return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
}
/** 键集合必须与契约完全一致：缺键、多键、夹带字段（含不可枚举键与符号键）都不通过。 */
function hasExactKeys(record, expected) {
    const keys = Reflect.ownKeys(record);
    if (keys.length !== expected.size)
        return false;
    return keys.every(key => typeof key === 'string' && expected.has(key));
}
/**
 * 只接受真正的数组，且不能带下标/length 以外的自有键（含符号键与不可枚举键）。
 * 空洞留给逐项读取时按 `undefined` 拒绝；冻结数组、普通 JSON 数组照常通过。
 */
function isStrictArray(value) {
    if (!Array.isArray(value))
        return false;
    for (const key of Reflect.ownKeys(value)) {
        if (key === 'length')
            continue;
        if (typeof key !== 'string')
            return false;
        const index = Number(key);
        if (!Number.isInteger(index) || index < 0 || index >= value.length || String(index) !== key)
            return false;
    }
    return true;
}
/** 引用只收原格式字符串：前缀正确、恰好 32 位小写十六进制；不 trim、不补位、不改造。 */
function isRef(value, pattern) {
    return typeof value === 'string' && value.length === REF_LENGTH && pattern.test(value);
}
/* ------------------------------------------------------------------ */
/* ACTION_RETENTIONS_SCHEMA                                            */
/* ------------------------------------------------------------------ */
/**
 * `writing_review` 在 stage 试读下的可选数组属性：主笔要保留的动作引用。
 *
 * - 整个字段省略 = 本版不保留动作；`[]` 在 stage 也按旧路径不写正记录。
 * - 每项只认 `{ actionRef, sawRefs }` 两键；`sawRefs: []` 只留本人动作。
 * - 总动作 0..8；单动作所见 0..8；合计所见 0..8；整批引用不得重复。
 * - 这是 schema 提示，执行层与服务层仍用独立解析严格核对。
 */
export const ACTION_RETENTIONS_SCHEMA = {
    type: 'array',
    description: '仅 stage 试读同稿审核可选（writing_review.actionRetentions）：本版要保留的动作引用，只从同一会话、同一任务仍有效的 writing_actor_stage 成功回包的“本版可选动作”段复制。每项只认 {actionRef, sawRefs}；act-/saw- 引用原样复制。省略整个字段表示未记录本版动作取舍；不选不会自动记录，也不会自动全留。总动作 0..8，单动作所见 0..8，合计所见 0..8，整批引用不得重复。',
    maxItems: MAX_ACTIONS,
    items: {
        type: 'object',
        additionalProperties: false,
        properties: {
            actionRef: {
                type: 'string',
                pattern: '^act-[0-9a-f]{32}$',
                description: '选用项动作短引用：act- 加 32 位小写十六进制；原样复制，不要自填、改写、补位或加空白。',
            },
            sawRefs: {
                type: 'array',
                description: '本项要保留的所见短引用（sawRefs）：saw- 加 32 位小写十六进制，按回包所列视图引用填写；空数组只留本人动作，未列出的视图不可选。',
                maxItems: MAX_SAW_PER_ACTION,
                uniqueItems: true,
                items: {
                    type: 'string',
                    pattern: '^saw-[0-9a-f]{32}$',
                },
            },
        },
        required: ['actionRef', 'sawRefs'],
    },
};
/* ------------------------------------------------------------------ */
/* parseActionRetentions                                               */
/* ------------------------------------------------------------------ */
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
export function parseActionRetentions(raw) {
    try {
        if (!isStrictArray(raw) || raw.length > MAX_ACTIONS)
            return undefined;
        const picks = [];
        const usedRefs = new Set();
        let sawTotal = 0;
        for (let index = 0; index < raw.length; index += 1) {
            const itemRaw = raw[index];
            if (!isPlainRecord(itemRaw) || !hasExactKeys(itemRaw, PICK_KEYS))
                return undefined;
            const actionRef = itemRaw.actionRef;
            if (!isRef(actionRef, ACTION_REF_PATTERN))
                return undefined;
            // 整批去重：同一动作引用不能重复提交（即使所见不同）。
            if (usedRefs.has(actionRef))
                return undefined;
            usedRefs.add(actionRef);
            const sawRaw = itemRaw.sawRefs;
            if (!isStrictArray(sawRaw) || sawRaw.length > MAX_SAW_PER_ACTION)
                return undefined;
            const sawRefs = [];
            for (let sawIndex = 0; sawIndex < sawRaw.length; sawIndex += 1) {
                const sawRawItem = sawRaw[sawIndex];
                if (!isRef(sawRawItem, SAW_REF_PATTERN))
                    return undefined;
                // 整批去重：同一所见引用不能在批内或跨动作重复。
                if (usedRefs.has(sawRawItem))
                    return undefined;
                usedRefs.add(sawRawItem);
                sawRefs.push(sawRawItem);
            }
            sawTotal += sawRefs.length;
            if (sawTotal > MAX_SAW_TOTAL)
                return undefined;
            picks.push({ actionRef, sawRefs });
        }
        return picks;
    }
    catch {
        // 恶意 Proxy/getter 等异常一律按非法处理，不把异常抛给工具层。
        return undefined;
    }
}
/* ------------------------------------------------------------------ */
/* renderActionChoices：与回执严格对齐                                 */
/* ------------------------------------------------------------------ */
/**
 * 从已由 `renderActionReceipt` 核过的回执中提取“可选集合”：
 * - 选用项仅 `origin === 'verified'`；`origin === 'unknown'` 整项不可选；
 * - 每项只收 `receipt === 'verified'` 的旁观视图，未核和本人自收不可选；
 * - 保持回执原序（selectedIndex 升序、各动作内 viewIndex 升序）。
 * 回执本身不合法或读值异常时返回 `undefined`。
 */
function eligibleChoicesOf(receipt, result) {
    // 不借“少一个引用”猜是哪一个被排除。必须有单独、严格递增的本人视图编号，
    // 且每项至多一个、只可指向该拍已核来源下的已核实收，不能排除未知项。
    const self = new Set();
    if (Object.hasOwn(result, 'actionSelfViewIndexes')) {
        const indexes = result.actionSelfViewIndexes;
        if (!isStrictArray(indexes) || indexes.length === 0 || indexes.length > MAX_RECEIPT_ITEMS)
            return undefined;
        let previous = -1;
        for (const index of indexes) {
            if (typeof index !== 'number' || !Number.isSafeInteger(index) || index <= previous || index > MAX_VIEW_INDEX)
                return undefined;
            self.add(index);
            previous = index;
        }
    }
    if (!isPlainRecord(receipt) || !hasExactKeys(receipt, RECEIPT_KEYS))
        return undefined;
    if (receipt.scope !== RECEIPT_SCOPE)
        return undefined;
    const itemsRaw = receipt.items;
    if (!isStrictArray(itemsRaw) || itemsRaw.length < 1 || itemsRaw.length > MAX_RECEIPT_ITEMS)
        return undefined;
    const eligible = [];
    const usedViews = new Set();
    let lastSelectedIndex = -1;
    let viewTotal = 0;
    for (let itemIndex = 0; itemIndex < itemsRaw.length; itemIndex += 1) {
        const itemRaw = itemsRaw[itemIndex];
        if (!isPlainRecord(itemRaw) || !hasExactKeys(itemRaw, RECEIPT_ITEM_KEYS))
            return undefined;
        const selectedIndex = itemRaw.selectedIndex;
        if (typeof selectedIndex !== 'number' || !Number.isSafeInteger(selectedIndex))
            return undefined;
        if (selectedIndex < 0 || selectedIndex > MAX_SELECTED_INDEX || selectedIndex <= lastSelectedIndex)
            return undefined;
        lastSelectedIndex = selectedIndex;
        const form = itemRaw.form;
        if (form !== 'act' && form !== 'with_speech')
            return undefined;
        const origin = itemRaw.origin;
        if (origin !== 'verified' && origin !== 'unknown')
            return undefined;
        const sawRaw = itemRaw.saw;
        if (!isStrictArray(sawRaw))
            return undefined;
        const views = [];
        let excludedSelf = false;
        let lastViewIndex = -1;
        for (let sawIndex = 0; sawIndex < sawRaw.length; sawIndex += 1) {
            const sawRawItem = sawRaw[sawIndex];
            if (!isPlainRecord(sawRawItem) || !hasExactKeys(sawRawItem, RECEIPT_SAW_KEYS))
                return undefined;
            const viewIndex = sawRawItem.viewIndex;
            if (typeof viewIndex !== 'number' || !Number.isSafeInteger(viewIndex))
                return undefined;
            if (viewIndex < 0 || viewIndex > MAX_VIEW_INDEX || viewIndex <= lastViewIndex)
                return undefined;
            lastViewIndex = viewIndex;
            if (usedViews.has(viewIndex))
                return undefined;
            usedViews.add(viewIndex);
            viewTotal += 1;
            if (viewTotal > MAX_SAW_TOTAL)
                return undefined;
            const receiptStatus = sawRawItem.receipt;
            if (receiptStatus !== 'verified' && receiptStatus !== 'unknown')
                return undefined;
            // 来源未核的整项不可选；实收未核的视图也不列作可选。
            if (self.delete(viewIndex)) {
                if (excludedSelf || origin !== 'verified' || receiptStatus !== 'verified')
                    return undefined;
                excludedSelf = true;
            }
            else if (origin === 'verified' && receiptStatus === 'verified') {
                views.push({ viewIndex });
            }
        }
        if (origin === 'verified')
            eligible.push({ selectedIndex, views });
    }
    return self.size === 0 ? eligible : undefined;
}
/**
 * 严格核对 `actionChoices` 与回执可选集合：
 * - 动作项数量、顺序、selectedIndex 必须与回执可选集合逐一对应（少/多一项都不通过）；
 * - 每项的 saw 数量、顺序、viewIndex 必须同该动作已核实收的视图逐一对应（错序、错组都拒绝）；
 * - 引用格式必须为 act-/saw- + 32 位小写十六进制；跨项重号、项内重号、动作与所见重号都拒绝；
 * - 额外键、缺键、非普通对象、非严格数组一律拒绝。
 * 返回新的只读视图；任一处不成立返回 `undefined`。
 */
function renderableChoicesOf(raw, eligible) {
    if (!isStrictArray(raw) || raw.length !== eligible.length)
        return undefined;
    const usedRefs = new Set();
    const rendered = [];
    for (let index = 0; index < eligible.length; index += 1) {
        const expected = eligible[index];
        if (expected === undefined)
            return undefined;
        const choiceRaw = raw[index];
        if (!isPlainRecord(choiceRaw) || !hasExactKeys(choiceRaw, CHOICE_KEYS))
            return undefined;
        const selectedIndex = choiceRaw.selectedIndex;
        if (typeof selectedIndex !== 'number' || !Number.isSafeInteger(selectedIndex))
            return undefined;
        if (selectedIndex !== expected.selectedIndex)
            return undefined;
        const actionRef = choiceRaw.actionRef;
        if (!isRef(actionRef, ACTION_REF_PATTERN))
            return undefined;
        if (usedRefs.has(actionRef))
            return undefined;
        usedRefs.add(actionRef);
        const sawRaw = choiceRaw.saw;
        if (!isStrictArray(sawRaw) || sawRaw.length !== expected.views.length)
            return undefined;
        const saw = [];
        for (let sawIndex = 0; sawIndex < expected.views.length; sawIndex += 1) {
            const expectedView = expected.views[sawIndex];
            if (expectedView === undefined)
                return undefined;
            const sawRawItem = sawRaw[sawIndex];
            if (!isPlainRecord(sawRawItem) || !hasExactKeys(sawRawItem, CHOICE_SAW_KEYS))
                return undefined;
            const viewIndex = sawRawItem.viewIndex;
            if (typeof viewIndex !== 'number' || !Number.isSafeInteger(viewIndex))
                return undefined;
            if (viewIndex !== expectedView.viewIndex)
                return undefined;
            const sawRef = sawRawItem.sawRef;
            if (!isRef(sawRef, SAW_REF_PATTERN))
                return undefined;
            if (usedRefs.has(sawRef))
                return undefined;
            usedRefs.add(sawRef);
            saw.push({ viewIndex, sawRef });
        }
        rendered.push({ selectedIndex, actionRef, saw });
    }
    return rendered;
}
/** 渲染“本版可选动作”段；只有 选用#、视图# 与可复制短引用是动态内容。 */
function renderChoicesSection(choices) {
    if (choices.length === 0)
        return undefined;
    const lines = [CHOICES_TITLE];
    for (const choice of choices) {
        const parts = [`选用#${String(choice.selectedIndex + 1)}：${choice.actionRef}`];
        if (choice.saw.length === 0) {
            parts.push('无可选视图');
        }
        else {
            for (const view of choice.saw)
                parts.push(`视图#${String(view.viewIndex + 1)}：${view.sawRef}`);
        }
        lines.push(`- ${parts.join('；')}`);
    }
    lines.push(CHOICES_GUIDE);
    return lines.join('\n');
}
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
export function renderActionChoices(value) {
    try {
        // 先由原 0.2.45 渲染器严格核对完整 next 与回执；不合法时新段也不显示。
        const legacy = renderActionReceipt(value);
        if (legacy === undefined)
            return undefined;
        if (!isPlainRecord(value) || !Object.hasOwn(value, 'actionChoices'))
            return undefined;
        const eligible = eligibleChoicesOf(value.actionReceipt, value);
        if (eligible === undefined)
            return undefined;
        const choices = renderableChoicesOf(value.actionChoices, eligible);
        if (choices === undefined)
            return undefined;
        // 没有可选动作时不产生空段；若回执确无合格项，actionChoices 只能是空数组。
        if (choices.length === 0)
            return undefined;
        return renderChoicesSection(choices);
    }
    catch {
        // 恶意 Proxy/getter 等底层异常只省略新段，不打断工具原有显示路径。
        return undefined;
    }
}
