/**
 * 0.2.45｜写手侧动作交接短段（E 线，纯渲染）。
 *
 * 只接收本次 `writing_actor_stage` 成功回包的完整响应对象（不是 args），把组合层核过的
 * `actionReceipt` 渲染成固定短段；不 import 任何项目模块，不读文件、DOM、缓存、环境、
 * 时间或随机数，不修改入参，无副作用。
 *
 * 只做渲染，不重建上一拍选择：不回读 rows/scene/evidence 等旧字段，也不从下一拍候选倒推。
 * 旧回包、缺键、额外夹带字段、类型/数值/枚举/越界/重复/顺序异常一律只返回 `undefined`
 * （省略新增部分），不改旧显示、绝不抛异常。输出只有固定文案、已校验的安全整数与 # 序号，
 * 不回显人物名、动作原文、私念、未决内容、原始字段值、账户、路径或候选 ID。
 */
const SCOPE = 'stage_next_only';
const MAX_ITEMS = 6;
const MAX_SELECTED_INDEX = 5;
const MAX_VIEW_INDEX = 7;
const MAX_SAW_TOTAL = 8;
const RECEIPT_KEYS = new Set(['scope', 'fromBeat', 'toBeat', 'unresolvedCount', 'items']);
const ITEM_KEYS = new Set(['selectedIndex', 'form', 'origin', 'saw']);
const SAW_KEYS = new Set(['viewIndex', 'receipt']);
const TITLE = '动作交接';
const EMPTY_TRANSFER = '本次无可见转送';
const BOUNDARY_LINE = '只核对试演收件，不证明动作完成或人物感受。';
/** 仅接受普通对象（`{}` 或 null 原型）；数组、类实例、Date/Map 等不算。 */
function isPlainRecord(value) {
    if (typeof value !== 'object' || value === null || Array.isArray(value))
        return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
}
/** 键集合必须与契约完全一致：缺键、多键、夹带字段（含不可枚举键与符号键）、键名不匹配都不通过。 */
function hasExactKeys(record, expected) {
    const keys = Reflect.ownKeys(record);
    if (keys.length !== expected.size)
        return false;
    return keys.every(key => typeof key === 'string' && expected.has(key));
}
/** 只认安全整数；字符串、浮点、NaN、Infinity、越界整数一律不算。 */
function isSafeInteger(value) {
    return typeof value === 'number' && Number.isSafeInteger(value);
}
function formText(value) {
    if (value === 'act')
        return '单动作';
    if (value === 'with_speech')
        return '同刻动作';
    return undefined;
}
function originText(value) {
    if (value === 'verified')
        return '来源已核';
    if (value === 'unknown')
        return '来源未核';
    return undefined;
}
function receiptText(value) {
    if (value === 'verified')
        return '已核实收';
    if (value === 'unknown')
        return '实收未核';
    return undefined;
}
function renderReceipt(value) {
    if (!isPlainRecord(value))
        return undefined;
    // 只在成功 next 的完整回包上渲染；失败、其它动作、非候选或已写状态都省略新增部分。
    if (value.ok !== true || value.action !== 'next' || value.candidatesOnly !== true || value.stateWritten !== false)
        return undefined;
    const receipt = value.actionReceipt;
    if (!isPlainRecord(receipt) || !hasExactKeys(receipt, RECEIPT_KEYS))
        return undefined;
    if (receipt.scope !== SCOPE)
        return undefined;
    const fromBeat = receipt.fromBeat;
    const toBeat = receipt.toBeat;
    const unresolvedCount = receipt.unresolvedCount;
    if (!isSafeInteger(fromBeat) || !isSafeInteger(toBeat) || !isSafeInteger(unresolvedCount))
        return undefined;
    if (fromBeat < 1 || toBeat !== fromBeat + 1 || unresolvedCount < 0)
        return undefined;
    // 回包拍次必须是本次推进后的 toBeat；同拍次、跳拍、回包借号都不渲染。
    const beat = value.beat;
    if (!isSafeInteger(beat) || beat !== toBeat)
        return undefined;
    // 未决数必须与本次回包 unresolved 数组长度一致；只读长度，不读条目内容。
    const unresolved = value.unresolved;
    if (!Array.isArray(unresolved) || unresolved.length !== unresolvedCount)
        return undefined;
    const itemsRaw = receipt.items;
    if (!Array.isArray(itemsRaw) || itemsRaw.length < 1 || itemsRaw.length > MAX_ITEMS)
        return undefined;
    const itemLines = [];
    let lastSelectedIndex = -1;
    const usedViewIndexes = new Set();
    let viewTotal = 0;
    for (const itemRaw of itemsRaw) {
        if (!isPlainRecord(itemRaw) || !hasExactKeys(itemRaw, ITEM_KEYS))
            return undefined;
        const selectedIndex = itemRaw.selectedIndex;
        if (!isSafeInteger(selectedIndex) || selectedIndex < 0 || selectedIndex > MAX_SELECTED_INDEX)
            return undefined;
        // 各行 selectedIndex 必须严格升序（0..5），不能重复或倒序。
        if (selectedIndex <= lastSelectedIndex)
            return undefined;
        lastSelectedIndex = selectedIndex;
        const form = formText(itemRaw.form);
        const origin = originText(itemRaw.origin);
        if (form === undefined || origin === undefined)
            return undefined;
        const sawRaw = itemRaw.saw;
        if (!Array.isArray(sawRaw))
            return undefined;
        const sawParts = [];
        let lastViewIndex = -1;
        for (const sawItemRaw of sawRaw) {
            if (!isPlainRecord(sawItemRaw) || !hasExactKeys(sawItemRaw, SAW_KEYS))
                return undefined;
            const viewIndex = sawItemRaw.viewIndex;
            if (!isSafeInteger(viewIndex) || viewIndex < 0 || viewIndex > MAX_VIEW_INDEX)
                return undefined;
            // 每个 saw 数组内严格升序；不同动作行之间不能重复引用同一个视图。
            if (viewIndex <= lastViewIndex)
                return undefined;
            lastViewIndex = viewIndex;
            if (usedViewIndexes.has(viewIndex))
                return undefined;
            usedViewIndexes.add(viewIndex);
            viewTotal += 1;
            if (viewTotal > MAX_SAW_TOTAL)
                return undefined;
            const receiptLabel = receiptText(sawItemRaw.receipt);
            if (receiptLabel === undefined)
                return undefined;
            sawParts.push(`视图#${String(viewIndex + 1)} ${receiptLabel}`);
        }
        const sawText = sawParts.length === 0 ? EMPTY_TRANSFER : sawParts.join('、');
        itemLines.push(`- 选用#${String(selectedIndex + 1)} · ${form} · ${origin} · ${sawText}`);
    }
    return [
        TITLE,
        `第${String(fromBeat)}拍→第${String(toBeat)}拍 · 未决备注 ${String(unresolvedCount)} 项`,
        ...itemLines,
        BOUNDARY_LINE,
    ].join('\n');
}
/**
 * 把本次 `writing_actor_stage` 成功回包里的动作交接回执渲染成固定短段。
 *
 * 固定文案（行间 `\n`，无尾换行）：标题、拍次与未决数、每个动作一行 `选用#N`、末行边界。
 * 所有 # 取原数组下标 + 1；拍号与未决数取原值。只核对试演收件，不证明动作完成或人物感受。
 *
 * @param value 本次工具调用的完整响应对象（不是 args，不是 actionReceipt 本身）。
 * @returns 渲染后的固定短段；任何不满足契约或异常的情况返回 `undefined`，绝不抛异常。
 */
export function renderActionReceipt(value) {
    try {
        return renderReceipt(value);
    }
    catch {
        // 恶意 Proxy/getter 等底层异常也只省略新增部分，不打断旧显示。
        return undefined;
    }
}
