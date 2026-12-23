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
const ID_MAX = 200;
const HOLDER_MAX = 80;
const MAX_TOUCHES = 128;
const MAX_LATER_ORDERS = 64;
const SCOPE_KEYS = ['index', 'ledger', 'branchId', 'chapterId', 'throughOrder'];
const FORBIDDEN_IN_LABEL = /[\p{Cc}\u2028\u2029]/u;
/** 普通对象：只接受 Object.prototype 或 null 原型；数组、类实例等不算。 */
function isPlainRecord(value) {
    if (typeof value !== 'object' || value === null || Array.isArray(value))
        return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
}
/** 编号/人名：非空、首尾无空白、无控制字符或行/段分隔符；不裁边、不折叠内部空白。 */
function isCleanLabel(value, max) {
    return typeof value === 'string'
        && value.length > 0
        && value.length <= max
        && value.trim() === value
        && !FORBIDDEN_IN_LABEL.test(value);
}
function isPositiveOrder(value) {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}
/** 读自身数据属性；缺失返回 present:false，访问器返回 undefined（不接受）。 */
function ownData(record, key) {
    const descriptor = Object.getOwnPropertyDescriptor(record, key);
    if (descriptor === undefined)
        return { present: false, value: undefined };
    if (!('value' in descriptor))
        return undefined;
    return { present: true, value: descriptor.value };
}
/** 必填编号/人名：缺失、访问器、类型或形状不符都返回 undefined。 */
function requiredLabel(record, key, max) {
    const field = ownData(record, key);
    if (field === undefined || !field.present || !isCleanLabel(field.value, max))
        return undefined;
    return field.value;
}
/** 可选支线编号：缺失视为未声明；访问器或非法形状拒绝。 */
function optionalBranchId(record) {
    const field = ownData(record, 'branchId');
    if (field === undefined)
        return { ok: false };
    if (!field.present || field.value === undefined)
        return { ok: true, value: undefined };
    if (!isCleanLabel(field.value, ID_MAX))
        return { ok: false };
    return { ok: true, value: field.value };
}
/**
 * 只接受稠密数组：0..length-1 每个下标都是自身元素；空槽与非数组拒绝。
 * 逐个读出元素并复制；数组自身的额外属性不解读、不复制。
 */
function readDenseArray(value) {
    if (!Array.isArray(value))
        return undefined;
    const length = value.length;
    if (typeof length !== 'number' || !Number.isSafeInteger(length) || length < 0)
        return undefined;
    const items = [];
    for (let index = 0; index < length; index += 1) {
        if (!Object.hasOwn(value, index))
            return undefined;
        items.push(value[index]);
    }
    return items;
}
/** 校验 scope 的精确五键与范围三字段；不读取 ledger 内部。 */
function readScope(value) {
    if (!isPlainRecord(value))
        return undefined;
    const keys = Reflect.ownKeys(value);
    if (keys.length !== SCOPE_KEYS.length)
        return undefined;
    for (const key of keys) {
        if (typeof key !== 'string' || !SCOPE_KEYS.includes(key))
            return undefined;
    }
    const indexField = ownData(value, 'index');
    const ledgerField = ownData(value, 'ledger');
    const branchField = ownData(value, 'branchId');
    const chapterField = ownData(value, 'chapterId');
    const throughField = ownData(value, 'throughOrder');
    if (indexField === undefined || !indexField.present || !isPlainRecord(indexField.value))
        return undefined;
    if (ledgerField === undefined || !ledgerField.present)
        return undefined;
    if (ledgerField.value !== null && !isPlainRecord(ledgerField.value))
        return undefined;
    if (branchField === undefined || !branchField.present || !isCleanLabel(branchField.value, ID_MAX))
        return undefined;
    if (chapterField === undefined || !chapterField.present || !isCleanLabel(chapterField.value, ID_MAX))
        return undefined;
    if (throughField === undefined || !throughField.present || !isPositiveOrder(throughField.value))
        return undefined;
    return {
        index: indexField.value,
        branchId: branchField.value,
        chapterId: chapterField.value,
        throughOrder: throughField.value,
    };
}
/** 校验索引里本线用到的支线、章与知识记录外壳；不读其它记录表。 */
function readIndex(index) {
    const branchesField = ownData(index, 'branches');
    if (branchesField === undefined || !branchesField.present)
        return undefined;
    const rawBranches = readDenseArray(branchesField.value);
    if (rawBranches === undefined)
        return undefined;
    const branchIds = new Set();
    for (const rawBranch of rawBranches) {
        if (!isPlainRecord(rawBranch))
            return undefined;
        const id = requiredLabel(rawBranch, 'id', ID_MAX);
        if (id === undefined)
            return undefined;
        branchIds.add(id);
    }
    const chaptersField = ownData(index, 'chapters');
    if (chaptersField === undefined || !chaptersField.present)
        return undefined;
    const rawChapters = readDenseArray(chaptersField.value);
    if (rawChapters === undefined)
        return undefined;
    const chapters = [];
    for (const rawChapter of rawChapters) {
        if (!isPlainRecord(rawChapter))
            return undefined;
        const id = requiredLabel(rawChapter, 'id', ID_MAX);
        const branchId = requiredLabel(rawChapter, 'branchId', ID_MAX);
        const orderField = ownData(rawChapter, 'order');
        const order = orderField !== undefined && orderField.present ? orderField.value : undefined;
        if (id === undefined || branchId === undefined || !isPositiveOrder(order))
            return undefined;
        chapters.push({ id, branchId, order });
    }
    const recordsField = ownData(index, 'knowledgeRecords');
    if (recordsField === undefined || !recordsField.present)
        return undefined;
    const rawRecords = readDenseArray(recordsField.value);
    if (rawRecords === undefined)
        return undefined;
    const recordEntries = [];
    for (let at = 0; at < rawRecords.length; at += 1) {
        const rawRecord = rawRecords[at];
        if (!isPlainRecord(rawRecord))
            return undefined;
        const branchId = optionalBranchId(rawRecord);
        if (!branchId.ok)
            return undefined;
        recordEntries.push({ at, record: rawRecord, branchId: branchId.value });
    }
    return { branchIds, chapters, recordEntries };
}
function fail(code) {
    return { ok: false, code };
}
/**
 * 列出旧章改写会影响到的知识登记。
 * @param scope A 构造的只读预检范围。
 * @returns 成功按原知识表顺序给 Touch；结构非法 invalid、范围不符 scope、
 *          同号身份冲突/后续依据缺失 stale、超限 limit。
 */
export function collectKnowledgeTouches(scope) {
    try {
        const snapshot = readScope(scope);
        if (snapshot === undefined)
            return fail('invalid');
        const index = readIndex(snapshot.index);
        if (index === undefined)
            return fail('invalid');
        // 先核指定支线与目标章，再取真实章序；不能用数组位置或正文猜测。
        if (!index.branchIds.has(snapshot.branchId))
            return fail('scope');
        const targetMatches = index.chapters.filter(chapter => chapter.id === snapshot.chapterId);
        const target = targetMatches.length === 1 ? targetMatches[0] : undefined;
        if (target === undefined || target.branchId !== snapshot.branchId)
            return fail('scope');
        // 截止章序须在本支唯一对应一章；同支重号会让“截止及之前”失去确定边界。
        const cutoffs = index.chapters.filter(chapter => chapter.branchId === snapshot.branchId && chapter.order === snapshot.throughOrder);
        if (cutoffs.length !== 1 || snapshot.throughOrder < target.order)
            return fail('scope');
        const chaptersById = new Map();
        for (const chapter of index.chapters) {
            const existing = chaptersById.get(chapter.id);
            if (existing === undefined)
                chaptersById.set(chapter.id, [chapter]);
            else
                existing.push(chapter);
        }
        // 只取显式同支线的记录；缺支线与异支都不借。只用本线所需字段。
        const sameBranch = [];
        for (const entry of index.recordEntries) {
            if (entry.branchId !== snapshot.branchId)
                continue;
            const knowledgeId = requiredLabel(entry.record, 'knowledgeId', ID_MAX);
            if (knowledgeId === undefined)
                return fail('invalid');
            const holder = requiredLabel(entry.record, 'holder', HOLDER_MAX);
            if (holder === undefined)
                return fail('invalid');
            const basisField = ownData(entry.record, 'basis');
            if (basisField === undefined || !basisField.present || !isPlainRecord(basisField.value))
                return fail('invalid');
            const basisChapterId = requiredLabel(basisField.value, 'chapterId', ID_MAX);
            if (basisChapterId === undefined)
                return fail('invalid');
            const previousField = ownData(entry.record, 'previousRecordId');
            if (previousField === undefined)
                return fail('invalid');
            let hasPrevious = false;
            if (previousField.present && previousField.value !== undefined) {
                if (!isCleanLabel(previousField.value, ID_MAX))
                    return fail('invalid');
                hasPrevious = true;
            }
            sameBranch.push({ at: entry.at, knowledgeId, holder, basisChapterId, hasPrevious });
        }
        // 目标记录依据章就是改写章；旧 revisionId 不参与筛选。
        const targets = sameBranch.filter(record => record.basisChapterId === snapshot.chapterId);
        if (targets.length === 0)
            return { ok: true, items: [] };
        if (targets.length > MAX_TOUCHES)
            return fail('limit');
        // 按同支 knowledgeId 成线；不同 knowledgeId 不合并。
        const holdersByKnowledge = new Map();
        for (const record of targets) {
            const holders = holdersByKnowledge.get(record.knowledgeId);
            if (holders === undefined)
                holdersByKnowledge.set(record.knowledgeId, new Set([record.holder]));
            else
                holders.add(record.holder);
        }
        const laterByKnowledge = new Map();
        for (const [knowledgeId, holders] of holdersByKnowledge) {
            // 同号在范围内换了 holder：整条身份线不可信。
            if (holders.size !== 1)
                return fail('stale');
            let targetHolder;
            for (const holder of holders) {
                targetHolder = holder;
                break;
            }
            if (targetHolder === undefined)
                return fail('stale');
            const laterOrders = new Set();
            for (const record of sameBranch) {
                if (record.knowledgeId !== knowledgeId)
                    continue;
                // 同支同号事件必须能定位到本支依据章；找不到或指向别支就拒绝整线。
                const matches = chaptersById.get(record.basisChapterId);
                if (matches === undefined || matches.length !== 1)
                    return fail('stale');
                const basisChapter = matches[0];
                if (basisChapter === undefined || basisChapter.branchId !== snapshot.branchId)
                    return fail('stale');
                // 截止之后的事件不在范围内，不参与冲突判断，也不进入后续章位。
                if (basisChapter.order > snapshot.throughOrder)
                    continue;
                if (record.holder !== targetHolder)
                    return fail('stale');
                if (basisChapter.order > target.order)
                    laterOrders.add(basisChapter.order);
            }
            if (laterOrders.size > MAX_LATER_ORDERS)
                return fail('limit');
            laterByKnowledge.set(knowledgeId, [...laterOrders].sort((left, right) => left - right));
        }
        // 按原知识表顺序输出；不去重、不排序记录；每条给独立的 laterOrders 数组。
        const items = [];
        for (const record of targets) {
            const laterOrders = laterByKnowledge.get(record.knowledgeId);
            if (laterOrders === undefined)
                return fail('stale');
            items.push({
                kind: record.hasPrevious ? 'knowledge_update' : 'acquired',
                at: record.at,
                laterOrders: laterOrders.slice(),
            });
        }
        return { ok: true, items };
    }
    catch {
        return fail('invalid');
    }
}
