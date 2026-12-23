/**
 * 全线 03｜普通写作的可选人物入场试演。
 *
 * 这一层只做临时编排：资料/口头提案确认、按人材料投递、演员派发、状态失效与回收。
 * 它不写盘、不登记、不建书位、不采用、不造章节；完整首章仍走 writing_opening_trial，
 * 续章草稿仍走 writing_trial_chapter。旧 `试读场景.json` 的 attach/rehearse 路径不动。
 */
import { createHash, randomUUID } from 'node:crypto';
import { stat as statPath } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { ENTRY_RELAY_BEATS, entryCallLimit, openBeat } from '../../application/continuity-actors.js';
import { openingScope } from '../../application/opening-trial.js';
import { canonicalEntryBrief, entryQuoteProblem, entrySceneProjection, validateEntryBrief, } from '../../domain/entry-scene.js';
import { ENTRY_CONFIRM_DETAIL_MAX, renderEntryProposalDetail, renderEntryReadPermissionDetail, } from '../../domain/entry-scene-confirm.js';
import { compileDialogueVersion, dialogueFailureMessage, } from '../../domain/full-cast-dialogue.js';
import { normalizeProjectDir, normalizeRelativePath } from '../../domain/project.js';
import { createActorPresetManager, DEFAULT_ACTOR_PRESET } from './actor-preset.js';
import { createNativeActorRuntime } from './actor-runtime.js';
import { PROJECT_DIR_PROPERTY, ToolArgsError, argsRecord, callContext, genericCard, optionalString, renderFailure, renderLines, requiredString, requireRuntime, textBlock, toJson, } from './tools.js';
export const ENTRY_SCENE_TOOL = 'writing_entry_scene';
export const ENTRY_SCENE_ACTIONS = ['propose', 'rehearse', 'respond', 'discard'];
/** 05A 全人物对白明确开启时，才多出“只选不唤醒”的收场动作。 */
export const FULL_CAST_ACTIONS = ['propose', 'rehearse', 'respond', 'conclude', 'discard'];
export const DIALOGUE_MODES = ['inherit', 'full-cast'];
export const ENTRY_SCENE_QUESTION_BRIEF = 'entry-scene-brief';
export const ENTRY_SCENE_QUESTION_READ = 'entry-scene-read';
export const ENTRY_SCENE_QUESTION_ACTORS = 'entry-scene-actors';
export const ENTRY_SCENE_CONFIRM_BRIEF = '使用本场开场提案';
export const ENTRY_SCENE_CONFIRM_READ = '允许只读这份资料';
export const ENTRY_SCENE_CONFIRM_ACTORS = '允许本场试演';
export const ENTRY_SCENE_CANCEL = '取消';
const MAX_BEATS = 2;
const MAX_CHANGES = 8;
const MAX_ACTIVE_STATES = 8;
const MAX_ACTION_RECORDS = 256;
const MAX_SOURCE_BYTES = 512 * 1024;
const MAX_OWNER = 200;
const MAX_CUTOFF = 200;
const HASH_PATTERN = /^sha256:[0-9a-f]{64}$/u;
const CONTROL_PATTERN = /[\p{Cc}\u2028\u2029]/u;
const ACTION_KEYS = {
    propose: new Set([
        'action', 'projectDir', 'sourcePath', 'owner', 'cutoff', 'at', 'place', 'protagonist',
        'locked', 'reserved', 'people', 'reach',
    ]),
    rehearse: new Set(['action', 'projectDir', 'wake']),
    respond: new Set(['action', 'projectDir', 'selected', 'deliveries', 'changes', 'wake', 'spokenCuts']),
    discard: new Set(['action', 'projectDir']),
};
const FULL_CAST_ACTION_KEYS = {
    propose: new Set([...ACTION_KEYS.propose, 'dialogueMode']),
    rehearse: ACTION_KEYS.rehearse,
    respond: ACTION_KEYS.respond,
    conclude: new Set(['action', 'projectDir', 'selected']),
    discard: ACTION_KEYS.discard,
};
/**
 * 普通注册声明把四个动作的字段都放在同一份 parameters 里；严格调用方/模型可能给
 * 未使用字段补空串或空数组。兼容只接受可证明为空模板的跨动作字段：字符串必须精确
 * 为 ''，数组必须精确为 []；全人物对白模式下，后续动作的 `dialogueMode: 'inherit'`
 * 是精确中性占位，等价于省略并剔除。它不能改本场模式；full-cast、错类型或未知值仍
 * 原样拒绝。未知键和真实非空错动作数据一律拒绝，不能静默忽略。
 */
const ENTRY_ARGUMENT_KEYS = new Set([
    'action', 'projectDir', 'sourcePath', 'owner', 'cutoff', 'at', 'place', 'protagonist',
    'locked', 'reserved', 'people', 'reach', 'selected', 'deliveries', 'changes',
]);
const FULL_CAST_ARGUMENT_KEYS = new Set([...ENTRY_ARGUMENT_KEYS, 'dialogueMode']);
const EMPTY_PLACEHOLDER_ARGUMENT_TYPES = {
    sourcePath: 'string', owner: 'string', cutoff: 'string', at: 'string', place: 'string', protagonist: 'string',
    locked: 'array', reserved: 'array', people: 'array', reach: 'array',
    selected: 'array', deliveries: 'array', changes: 'array', wake: 'array', spokenCuts: 'array',
    dialogueMode: 'string',
};
/**
 * life 的七类共用一个对象声明。仅当某一类不适用的整组字段都是已证的中性默认值时，
 * 才把它们视为“全字段形状”的空模板并剥掉；部分跨类字段、非默认/含实义跨类值仍交
 * 领域校验拒绝。空的可选 quote 单独视为缺省，basis=fixed 的实引文要求不变。
 *
 * 跨类欠付占位必须“完整一致且无对象”：debtKind/role 只能成对取 promise/promisor
 * （旧形状）或 debt/debtor（本轮真实复试第二种形状），且 counterparty 必须为空、
 * status 必须为 open，其余中性字段也必须齐全。只改 debtKind 或只改 role 的错配、
 * 含真实对象、非 open 状态或局部跨类块都不算空模板，仍交领域校验拒绝；不得把它们
 * 改写成真实债务/承诺，也不凭空补造任何人物事实。
 */
const ENTRY_LIFE_DECLARED_FIELDS = [
    'kind', 'text', 'basis', 'quote', 'heard', 'origin', 'sourceKnown', 'meaningKnown',
    'belief', 'debtKind', 'role', 'counterparty', 'status',
];
const ENTRY_LIFE_DECLARED_FIELD_SET = new Set(ENTRY_LIFE_DECLARED_FIELDS);
const ENTRY_LIFE_NEUTRAL_CROSS_FIELDS = {
    heard: 'whole',
    origin: 'unknown',
    sourceKnown: false,
    meaningKnown: false,
    belief: 'unknown',
    counterparty: '',
    status: 'open',
};
/**
 * 非 obligation 类目里无对象的欠付占位方向：旧形状 promise/promisor，第二种真实复试
 * 形状 debt/debtor。两项必须完整成对；单改一项、creditor/promisee 方向或非空对象
 * 仍按原拒绝处理，不能当作中性占位。
 */
const ENTRY_LIFE_NEUTRAL_OBLIGATION_PAIRS = [
    { debtKind: 'promise', role: 'promisor' },
    { debtKind: 'debt', role: 'debtor' },
];
function isNeutralLifeCrossField(item, field) {
    if (field === 'debtKind' || field === 'role') {
        return Object.hasOwn(item, 'debtKind') && Object.hasOwn(item, 'role')
            && ENTRY_LIFE_NEUTRAL_OBLIGATION_PAIRS.some(pair => item.debtKind === pair.debtKind && item.role === pair.role);
    }
    return Object.hasOwn(item, field) && Object.is(item[field], ENTRY_LIFE_NEUTRAL_CROSS_FIELDS[field]);
}
const ENTRY_LIFE_COMPAT = {
    history: {
        allowed: ['kind', 'text', 'basis', 'quote'],
        neutralCross: ['heard', 'origin', 'sourceKnown', 'meaningKnown', 'belief', 'debtKind', 'role', 'counterparty', 'status'],
    },
    feeling: {
        allowed: ['kind', 'text', 'basis', 'quote'],
        neutralCross: ['heard', 'origin', 'sourceKnown', 'meaningKnown', 'belief', 'debtKind', 'role', 'counterparty', 'status'],
    },
    plan: {
        allowed: ['kind', 'text', 'basis', 'quote'],
        neutralCross: ['heard', 'origin', 'sourceKnown', 'meaningKnown', 'belief', 'debtKind', 'role', 'counterparty', 'status'],
    },
    doing: {
        allowed: ['kind', 'text', 'basis', 'quote'],
        neutralCross: ['heard', 'origin', 'sourceKnown', 'meaningKnown', 'belief', 'debtKind', 'role', 'counterparty', 'status'],
    },
    saying: {
        allowed: ['kind', 'text', 'basis', 'quote', 'heard', 'origin', 'sourceKnown', 'meaningKnown', 'belief'],
        neutralCross: ['debtKind', 'role', 'counterparty', 'status'],
    },
    obligation: {
        allowed: ['kind', 'text', 'basis', 'quote', 'debtKind', 'role', 'counterparty', 'status'],
        neutralCross: ['heard', 'origin', 'sourceKnown', 'meaningKnown', 'belief'],
    },
    unknown: {
        allowed: ['kind', 'text', 'basis'],
        neutralCross: ['heard', 'origin', 'sourceKnown', 'meaningKnown', 'belief', 'debtKind', 'role', 'counterparty', 'status'],
    },
};
const ENTRY_PERSON_DECLARED_FIELDS = new Set(['name', 'life']);
const ENTRY_REACH_DECLARED_FIELDS = new Set(['from', 'to', 'sight', 'hearing']);
function asRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? value
        : undefined;
}
function isEmptyPlaceholderArgument(field, value) {
    switch (EMPTY_PLACEHOLDER_ARGUMENT_TYPES[field]) {
        case 'string':
            return value === '';
        case 'array':
            return Array.isArray(value) && value.length === 0;
        default:
            return false;
    }
}
/**
 * 逐动作执行原边界：未知键仍按参数错拒绝；已声明但属于其他动作的字段，只放行
 * 精确空串/空数组的占位，并在进入该动作前剔除；任何非空、错型或歧义值直接拒绝。
 */
function normalizeEntryActionArguments(action, input, relayEnabled, fullCastEnabled) {
    const allowed = fullCastEnabled
        ? FULL_CAST_ACTION_KEYS[action]
        : ACTION_KEYS[action];
    const argumentKeys = fullCastEnabled ? FULL_CAST_ARGUMENT_KEYS : ENTRY_ARGUMENT_KEYS;
    const unknown = Object.keys(input).filter(key => !argumentKeys.has(key)
        && !(relayEnabled && (key === 'wake' || key === 'spokenCuts')));
    if (unknown.length > 0) {
        throw new ToolArgsError(`${action} 不接受额外参数；资料、人物、授权、版本与选择由本工具流程或作者问答决定`);
    }
    const normalized = {};
    for (const [key, value] of Object.entries(input)) {
        if (allowed.has(key)) {
            normalized[key] = value;
            continue;
        }
        // 模式只在 propose / scene_prep.prepare 决定；后续动作收到精确 inherit 占位时，
        // 仅作为无副作用空模板剔除，既不切换模式也不进入本动作参数。
        const neutralDialogueMode = fullCastEnabled && key === 'dialogueMode' && value === 'inherit';
        if (!neutralDialogueMode && !isEmptyPlaceholderArgument(key, value)) {
            const peopleHint = key === 'people'
                ? '；名单只由 propose 确认，后续动作不能带人改名单，未用时请省略或传精确 []'
                : '';
            throw new ToolArgsError(`${action} 不接受非空的 ${key} 参数；该字段只属于其他动作，不能静默忽略${peopleHint}`);
        }
    }
    return normalized;
}
function normalizeEntryLifeItem(value, personNumber, itemNumber) {
    const item = asRecord(value);
    if (item === undefined)
        return value;
    if (Object.keys(item).some(key => !ENTRY_LIFE_DECLARED_FIELD_SET.has(key))) {
        throw new ToolArgsError(`第 ${String(personNumber)} 位人物第 ${String(itemNumber)} 条 life 含有未声明的额外字段；未确认、未派发`);
    }
    const kind = item.kind;
    const compat = typeof kind === 'string' && Object.hasOwn(ENTRY_LIFE_COMPAT, kind)
        ? ENTRY_LIFE_COMPAT[kind]
        : undefined;
    if (compat !== undefined) {
        const neutralScaffold = compat.neutralCross.every(field => isNeutralLifeCrossField(item, field));
        const quotePlaceholderOk = compat.allowed.includes('quote')
            || item.quote === undefined || item.quote === '';
        if (neutralScaffold && quotePlaceholderOk) {
            const normalized = {};
            for (const field of compat.allowed) {
                if (!Object.hasOwn(item, field))
                    continue;
                if (field === 'quote' && item[field] === '')
                    continue;
                normalized[field] = item[field];
            }
            return normalized;
        }
    }
    // 不完全匹配中性全字段模板时，只把精确空的可选 quote 当缺省；其余跨类字段仍走
    // 原有严格领域校验，不能借兼容吞掉单个跨类字段或含实义值。
    if (item.quote === '') {
        const { quote: _emptyQuote, ...rest } = item;
        return rest;
    }
    return item;
}
function normalizeEntryBriefArguments(raw) {
    if (!Array.isArray(raw.people))
        return raw;
    const people = raw.people.map((person, personIndex) => {
        const record = asRecord(person);
        if (record === undefined)
            return person;
        if (Object.keys(record).some(key => !ENTRY_PERSON_DECLARED_FIELDS.has(key))) {
            throw new ToolArgsError(`第 ${String(personIndex + 1)} 位人物含有未声明的额外字段；未确认、未派发`);
        }
        if (!Array.isArray(record.life))
            return { ...record };
        return {
            ...record,
            life: record.life.map((item, itemIndex) => normalizeEntryLifeItem(item, personIndex + 1, itemIndex + 1)),
        };
    });
    const normalized = { ...raw, people };
    if (Array.isArray(raw.reach)) {
        normalized.reach = raw.reach.map((row, index) => {
            const record = asRecord(row);
            if (record === undefined)
                return row;
            if (Object.keys(record).some(key => !ENTRY_REACH_DECLARED_FIELDS.has(key))) {
                throw new ToolArgsError(`reach 第 ${String(index + 1)} 行含有未声明的额外字段；未确认、未派发`);
            }
            return { ...record };
        });
    }
    return normalized;
}
function sha256(text) {
    return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}
function sha256Hex(text) {
    return createHash('sha256').update(text, 'utf8').digest('hex');
}
function safeId(prefix) {
    return `${prefix}-${randomUUID().replace(/-/gu, '').slice(0, 16)}`;
}
function failure(code, message, dispatched) {
    return {
        ok: false, code, message,
        ...(dispatched !== undefined && dispatched > 0 ? { dispatched } : {}),
    };
}
/** 把已确认启动的宿主演员数附在失败上；0 次不添加字段，保持旧三键失败形状。 */
function withDispatched(value, dispatched) {
    if (dispatched <= 0 || value.dispatched !== undefined)
        return value;
    return { ...value, dispatched };
}
function optionalLabel(value) {
    if (typeof value !== 'string')
        return undefined;
    const trimmed = value.trim();
    if (trimmed.length === 0 || trimmed.length > 200 || CONTROL_PATTERN.test(trimmed))
        return undefined;
    return trimmed;
}
function mapCode(code) {
    switch (code) {
        case 'invalid':
        case 'limit':
            return 'entry_scene_invalid';
        case 'conflict':
            return 'entry_scene_conflict';
        case 'declined':
            return 'entry_scene_declined';
        case 'unavailable':
            return 'entry_scene_unavailable';
        default:
            return 'entry_scene_stale';
    }
}
function mapCodeFailure(code, message) {
    return failure(mapCode(code), message);
}
function mapBookFailure(code) {
    switch (code) {
        case 'declined':
            return failure('entry_scene_declined', '作者未确认或操作已取消；未派发演员，未改任何进度');
        case 'unavailable':
            return failure('entry_scene_unavailable', '当前书位暂不可读；未建立本场试演，请稍后再试');
        case 'invalid':
        case 'limit':
        case 'scope':
            return failure('entry_scene_invalid', '当前项目或书位不满足入场试演条件；未派发演员');
        case 'conflict':
        case 'blocked':
            return failure('entry_scene_conflict', '当前书位尚有冲突或待决定事项；请先处理完再进行入场试演');
        default:
            return failure('entry_scene_stale', '当前书位已变化；请重新读取当前稿后再开本场');
    }
}
function domainFailure(code, message) {
    const mapped = code === 'conflict'
        ? 'entry_scene_conflict'
        : code === 'scope'
            ? 'entry_scene_invalid'
            : 'entry_scene_invalid';
    return failure(mapped, message);
}
async function pathFingerprint(canonicalPath) {
    if (canonicalPath === undefined || canonicalPath.length === 0)
        return undefined;
    try {
        const info = await statPath(canonicalPath);
        return [
            String(info.dev), String(info.ino), String(Math.trunc(info.birthtimeMs)),
            String(Math.trunc(info.ctimeMs)), String(Math.trunc(info.mtimeMs)), String(info.size),
        ].join(':');
    }
    catch {
        return undefined;
    }
}
async function captureScopeStamp(workspace, rootIdentity, projectDir) {
    const root = await workspace.identityOf('.');
    const target = await workspace.identityOf(projectDir);
    return {
        root: await pathFingerprint(root.ok ? root.canonicalPath : rootIdentity),
        project: await pathFingerprint(target.ok ? target.canonicalPath : projectDir),
    };
}
function cleanText(text, max, fallback) {
    if (text.trim().length === 0 || text.length > max || CONTROL_PATTERN.test(text))
        return undefined;
    return text;
}
function countBasis(brief) {
    const counts = { fixed: 0, proposal: 0, rumor: 0, unknown: 0 };
    for (const person of brief.people) {
        const life = person.life;
        for (const item of [...life.history, ...life.feelings, ...life.plans, ...life.doing,
            ...life.sayings, ...life.obligations, ...life.unknowns]) {
            counts[item.basis] += 1;
        }
    }
    return counts;
}
function doingOf(brief, name) {
    const person = brief.people.find(item => item.name === name);
    if (person === undefined || person.life.doing.length === 0)
        return undefined;
    return person.life.doing.map(item => item.text).join('；').slice(0, 600);
}
/** 工具完成不代表有人交回候选；主动沉默是有效反应，不能冒充失败。 */
function beatHeading(beat, rows) {
    const states = Array.isArray(rows) ? rows.map(row => asRecord(row)?.state) : [];
    const title = `本场人物试演${beat}`;
    if (states.includes('candidate'))
        return `${title}已返回候选`;
    if (states.includes('silent'))
        return `${title}已返回候选反应（含主动沉默，无可选言行）`;
    if (states.length > 0 && states.every(state => state === 'failed'))
        return `${title}全部失败，未返回候选`;
    if (states.length > 0 && states.every(state => state === 'unverified'))
        return `${title}未通过演员预检，未返回候选`;
    return `${title}未返回候选`;
}
function renderRows(rows, retainable) {
    const lines = [];
    for (const raw of Array.isArray(rows) ? rows : []) {
        const row = asRecord(raw);
        if (row === undefined)
            continue;
        const actor = String(row.actor ?? '');
        const state = String(row.state ?? '');
        if (state === 'candidate') {
            const parts = [`${actor}：候选（${String(row.outcome ?? '')}，ref=${String(row.ref ?? '')}）`];
            if (typeof row.text === 'string' && row.text.length > 0)
                parts.push(`  ${row.text}`);
            if (typeof row.actionText === 'string' && row.actionText.length > 0)
                parts.push(`  [同刻动作] ${row.actionText}`);
            lines.push(parts.join('\n'));
            continue;
        }
        const label = state === 'silent' ? '沉默（不是失败）' : state;
        lines.push(`${actor}：${label}`);
    }
    const refs = Array.isArray(retainable) ? retainable.filter(item => typeof item === 'string') : [];
    if (refs.length > 0)
        lines.push(`本场可保留 ref：${refs.join('、')}`);
    return lines;
}
const ZERO_DISPATCH_COUNTS = Object.freeze({
    runtimeEntered: 0, hostStartAttempts: 0, hostStarted: 0, hostStartUnknown: 0,
});
function dispatchCountsOf(facts) {
    return {
        runtimeEntered: facts.runtimeEntered,
        hostStartAttempts: facts.hostStartAttempts,
        hostStarted: facts.hostStarted,
        hostStartUnknown: facts.hostStartUnknown,
    };
}
function dispatchFactsOfCounts(counts) {
    return {
        ...counts,
        hostSend: counts.hostStartAttempts === 0 && counts.hostStartUnknown === 0 ? 'not-sent' : 'unknown',
        billed: 'unknown',
    };
}
/**
 * 作者可见的调用事实。绝不把本地运行端进入次数写成“已发出”或费用；
 * 宿主启动/发送/计费无法在本层证明时明确写未知；已知未启动时明确写未发送与 0 次。
 */
function dispatchSummary(counts) {
    const parts = [`进入本地运行端 ${String(counts.runtimeEntered)} 次`];
    if (counts.hostStartUnknown > 0) {
        parts.push(`宿主演员启动已确认 ${String(counts.hostStarted)} 次，另有 ${String(counts.hostStartUnknown)} 次无法确认`);
        parts.push('实际发送与计费未知');
    }
    else if (counts.hostStartAttempts === 0) {
        parts.push('宿主演员启动 0 次（未发送）');
        parts.push('实际计费未知');
    }
    else {
        parts.push(`宿主演员启动 ${String(counts.hostStarted)} 次`);
        const pending = Math.max(0, counts.hostStartAttempts - counts.hostStarted);
        if (pending > 0)
            parts.push(`另有 ${String(pending)} 次启动尝试尚无回执`);
        parts.push('宿主实际发送回执与计费未知');
    }
    return parts.join('；');
}
function dispatchSummaryFromValue(value) {
    const result = asRecord(value);
    const raw = asRecord(result?.dispatch);
    if (raw === undefined)
        return undefined;
    const keys = ['runtimeEntered', 'hostStartAttempts', 'hostStarted', 'hostStartUnknown'];
    const counts = { runtimeEntered: 0, hostStartAttempts: 0, hostStarted: 0, hostStartUnknown: 0 };
    for (const key of keys) {
        const n = raw[key];
        if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0)
            return undefined;
        counts[key] = n;
    }
    return dispatchSummary(counts);
}
function renderEntryScene(value) {
    const result = asRecord(value);
    if (result === undefined)
        return [textBlock('入场试演结果无法读取。')];
    if (result.ok === false)
        return renderFailure(result);
    const action = String(result.action ?? '');
    if (action === 'propose') {
        const source = asRecord(result.source) ?? {};
        const counts = asRecord(result.basisCounts) ?? {};
        const kind = source.kind === 'markdown' ? `Markdown：${String(source.path ?? '')}` : '口头约束整理的开场提案（无文件）';
        const cast = Array.isArray(result.cast) ? result.cast : [];
        const names = cast.map(item => asRecord(item)?.name).filter(item => typeof item === 'string');
        return renderLines([
            '本场入场提案已由作者确认：只在本会话临时使用，不写盘、不登记、不选版、不采用、不跨章继承。',
            `来源：${kind}；修订：${String(source.revision ?? '')}；所属人：${String(source.owner ?? '')}；截止点：${String(source.cutoff ?? '')}`,
            `同一入场时点：${String(result.at ?? '')}；主角：${String(result.protagonist ?? '')}`,
            `已定条件：${Array.isArray(result.locked) && result.locked.length > 0 ? result.locked.join('、') : '（无）'}`,
            `作者保留事项：${Array.isArray(result.reserved) && result.reserved.length > 0 ? result.reserved.join('、') : '（无）'}`,
            `本场人物：${names.length > 0 ? names.join('、') : '（无）'}；材料计数：已定 ${String(counts.fixed ?? 0)} / 提议 ${String(counts.proposal ?? 0)} / 传闻 ${String(counts.rumor ?? 0)} / 未知 ${String(counts.unknown ?? 0)}`,
            ...(result.dialogueMode === 'full-cast' ? ['本场已显式开启全人物对白：讲完最后一句时用 conclude 明选并收场，再把 speechId 与版本引语映射交给首章 prepare / 续章 freeze。'] : []),
            `下一步才可 rehearse；宿主会在实际派发前单独确认：本场 ${String(result.peopleCount ?? 0)} 人，${result.relayAvailable ? '默认两拍，rehearse 指定 wake 时按需接戏最多三拍' : `最多 ${String(result.maxBeats ?? MAX_BEATS)} 拍`}，额外模型调用上限 ${String(result.maxCalls ?? 0)} 次。`,
            '作者同意资料不等于同意演员调用，也不等于同意保存。未试演也可照旧独写。',
        ]);
    }
    if ((action === 'rehearse' || action === 'respond') && typeof result.beat === 'number') {
        const label = result.beat === 1 ? '第一拍' : result.beat === 2 ? '第二拍' : '第三拍';
        const inactive = Array.isArray(result.inactive) ? result.inactive : [];
        const canContinue = result.canContinue === true;
        return renderLines([
            `${beatHeading(label, result.rows)}（按需接戏，最多三拍；只是候选，不是已发生或已入稿）。`,
            ...renderRows(result.rows, result.retainable),
            ...(inactive.length ? [`本拍未唤醒：${inactive.join('、')}。未唤醒不是沉默，失败也不是。`] : []),
            `本场上限 ${String(result.maxCalls)} 次；累计：${dispatchSummaryFromValue(result)}。`,
            ...(canContinue ? [
                `还可安排 ${String(result.remaining)} 人次。需要下一拍才 respond，只选刚返回的 ref；默认只唤醒实际收件人。`,
                '本人没说完才用 spokenCuts，旁人没听全只用 half_heard。每条转送以当时的视听范围为限。',
                ...renderForwardingGuide(result.forwarding, true),
            ] : ['本场不再派发演员。']),
            '可以就此停下。主笔自行取舍，只有实际写入的原话或动作才能按 retainable 保留；未用的走法不带入后续。',
        ]);
    }
    if (action === 'rehearse') {
        const rows = renderRows(result.rows, result.retainable);
        const dispatch = dispatchSummaryFromValue(result);
        const hasCandidate = Array.isArray(result.rows) && result.rows.some(row => asRecord(row)?.state === 'candidate');
        return renderLines([
            `${beatHeading('第一拍', result.rows)}（候选不是已发生，不写入正文、正式状态或账本）。`,
            ...(rows.length > 0 ? rows : ['（本拍没有可公开行）']),
            ...renderForwardingGuide(result.forwarding),
            `本场 ${String(result.peopleCount ?? 0)} 人，最多 ${String(result.maxBeats ?? MAX_BEATS)} 拍，额外模型调用上限 ${String(result.maxCalls ?? 0)} 次；本场不能重抽，失败、超时、取消都不是人物沉默。`,
            ...(dispatch === undefined ? [] : [`调用事实：${dispatch}。`]),
            hasCandidate
                ? '主笔若要第二拍，只用 respond 明选第一拍候选，并只把本人实际可见/可听的部分转给实际接收者；未选候选不进入后续。由主笔取舍，不能逐句照抄当交稿。'
                : '本拍没有可选用或转送的言行；请勿代答或重抽。',
        ]);
    }
    if (action === 'respond') {
        const rows = renderRows(result.rows, result.retainable);
        const dispatch = dispatchSummaryFromValue(result);
        return renderLines([
            `${beatHeading('第二拍', result.rows)}；每场至多两拍，本场不再派发演员。`,
            ...(rows.length > 0 ? rows : ['（本拍没有可公开行）']),
            `本场 ${String(result.peopleCount ?? 0)} 人，最多 ${String(result.maxBeats ?? MAX_BEATS)} 拍，额外模型调用上限 ${String(result.maxCalls ?? 0)} 次。候选不是已发生，也不自动写入正文。`,
            ...(dispatch === undefined ? [] : [`调用事实：${dispatch}。`]),
            '主笔自行取舍并写完整章节；只有实际写进正文的原句才可在续章 freeze 时按本场 retainable 的 ref 保留。未选候选与依赖它们的后果不得自动带入。',
        ]);
    }
    if (action === 'discard')
        return [textBlock('已丢弃本场临时入场提案与试演状态；未改动正文、书位或任何文件。')];
    if (action === 'conclude') {
        const events = Array.isArray(result.events) ? result.events : [];
        const rows = renderRows(result.rows, result.retainable);
        const dispatch = dispatchSummaryFromValue(result);
        return renderLines([
            `本场已收场：明确选用 ${String(Array.isArray(result.selected) ? result.selected.length : 0)} 条本拍候选，收场本身不唤醒下一拍、不新增派发。`,
            ...(rows.length > 0 ? rows : ['（本拍没有可公开行）']),
            `对白来源 speechId：${String(result.speechId ?? '')}。`,
            `已选发言事件：${events.length > 0 ? events.map(item => {
                const row = asRecord(item) ?? {};
                const heard = Array.isArray(row.heard) ? row.heard.length : 0;
                return `${String(row.eventId ?? '')}=${String(row.speaker ?? '')}${heard > 0 ? `（实听 ${String(heard)} 人）` : '（只记本人实说）'}`;
            }).join('；') : '（无）'}。`,
            ...(dispatch === undefined ? [] : [`调用事实：${dispatch}。`]),
            '下一步把 speechId、逐条事件保留/取消/未定与正文引语映射交给 prepare / freeze；未选的旧候选不会再被恢复。',
        ]);
    }
    return [textBlock('已完成入场试演动作。')];
}
function parseWake(value) {
    if (value === undefined)
        return [];
    if (!Array.isArray(value) || value.length > 8 || new Set(value).size !== value.length
        || [...value].some(name => typeof name !== 'string' || !name.trim() || name.trim() !== name || name.length > 80)) {
        throw new ToolArgsError('wake 只能列不重复的本场人物姓名，最多 8 人');
    }
    return [...value];
}
function parseSpokenCuts(value) {
    if (value === undefined)
        return [];
    if (!Array.isArray(value) || value.length > 8)
        throw new ToolArgsError('spokenCuts 必须是最多 8 条的数组');
    return [...value].map(item => {
        const row = asRecord(item);
        if (!row || Object.keys(row).length !== 2 || typeof row.ref !== 'string' || typeof row.spoken !== 'string') {
            throw new ToolArgsError('每条 spokenCuts 只接受 ref 和 spoken');
        }
        return { fromCandidateId: row.ref, spoken: row.spoken };
    });
}
function parseSelectedRefs(value) {
    if (!Array.isArray(value))
        throw new ToolArgsError('respond 的 selected 必须是字符串数组');
    for (const [index, item] of value.entries()) {
        if (typeof item !== 'string' || item.length === 0 || item.length > 200) {
            throw new ToolArgsError(`selected[${String(index)}] 必须是本拍候选 ref`);
        }
    }
    return [...value];
}
function parseDeliveries(value) {
    if (!Array.isArray(value))
        throw new ToolArgsError('respond 的 deliveries 必须是数组');
    const allowed = new Set(['ref', 'to', 'channel', 'fragment', 'recognized']);
    return value.map((item, index) => {
        const raw = asRecord(item);
        if (raw === undefined)
            throw new ToolArgsError(`deliveries[${String(index)}] 必须是对象`);
        if (Object.keys(raw).some(key => !allowed.has(key))) {
            throw new ToolArgsError(`deliveries[${String(index)}] 只接受 ref、to、channel、fragment、recognized`);
        }
        const ref = requiredString(raw, 'ref');
        const to = requiredString(raw, 'to');
        const channel = requiredString(raw, 'channel');
        if (channel !== 'heard' && channel !== 'half_heard' && channel !== 'saw') {
            throw new ToolArgsError(`deliveries[${String(index)}].channel 只能是 heard、half_heard 或 saw`);
        }
        const fragment = requiredString(raw, 'fragment');
        if (raw.recognized !== undefined && typeof raw.recognized !== 'boolean') {
            throw new ToolArgsError(`deliveries[${String(index)}].recognized 必须是布尔值`);
        }
        return {
            ref,
            to,
            channel,
            fragment,
            ...(raw.recognized === undefined ? {} : { recognized: raw.recognized }),
        };
    });
}
/**
 * respond 的明确场面变化（仅入场试演）。这里只做字段形状；语义（ref 已选且可见、
 * noticedBy 必须亲见、reach 合法等）由 openBeat 的 next() 以真实第一拍候选校验。
 */
function parseChanges(value) {
    if (value === undefined)
        return [];
    if (!Array.isArray(value))
        throw new ToolArgsError('respond 的 changes 必须是数组');
    if (value.length > MAX_CHANGES)
        throw new ToolArgsError(`respond 的 changes 最多 ${MAX_CHANGES} 条`);
    const allowed = new Set(['ref', 'actor', 'location', 'doing', 'noticedBy', 'reach']);
    return value.map((item, index) => {
        const raw = asRecord(item);
        if (raw === undefined)
            throw new ToolArgsError(`changes[${String(index)}] 必须是对象`);
        if (Object.keys(raw).some(key => !allowed.has(key))) {
            throw new ToolArgsError(`changes[${String(index)}] 只接受 ref、actor、location、doing、noticedBy、reach`);
        }
        const ref = requiredString(raw, 'ref');
        const actor = requiredString(raw, 'actor');
        let location;
        if (raw.location !== undefined) {
            if (typeof raw.location !== 'string' || raw.location.trim().length === 0
                || raw.location.length > 200 || CONTROL_PATTERN.test(raw.location)) {
                throw new ToolArgsError(`changes[${String(index)}].location 必须是 1–200 字的单行位置`);
            }
            location = raw.location;
        }
        let doing;
        if (Object.hasOwn(raw, 'doing')) {
            if (raw.doing === null)
                doing = null;
            else if (typeof raw.doing === 'string') {
                if (raw.doing.length > 4000)
                    throw new ToolArgsError(`changes[${String(index)}].doing 不得超过 4000 字`);
                doing = raw.doing.trim().length === 0 ? null : raw.doing;
            }
            else {
                throw new ToolArgsError(`changes[${String(index)}].doing 必须是字符串或 null`);
            }
        }
        let noticedBy;
        if (raw.noticedBy !== undefined) {
            if (!Array.isArray(raw.noticedBy))
                throw new ToolArgsError(`changes[${String(index)}].noticedBy 必须是字符串数组`);
            noticedBy = raw.noticedBy.map((name, at) => {
                if (typeof name !== 'string' || name.length === 0) {
                    throw new ToolArgsError(`changes[${String(index)}].noticedBy[${String(at)}] 必须是本场人名`);
                }
                return name;
            });
        }
        let reach;
        if (raw.reach !== undefined) {
            if (!Array.isArray(raw.reach))
                throw new ToolArgsError(`changes[${String(index)}].reach 必须是数组`);
            reach = raw.reach.map((row, at) => {
                const value = asRecord(row);
                if (value === undefined)
                    throw new ToolArgsError(`changes[${String(index)}].reach[${String(at)}] 必须是对象`);
                if (Object.keys(value).some(key => !ENTRY_REACH_DECLARED_FIELDS.has(key))) {
                    throw new ToolArgsError(`changes[${String(index)}].reach[${String(at)}] 只接受 from、to、sight、hearing`);
                }
                const from = value.from;
                const to = value.to;
                const sight = value.sight;
                const hearing = value.hearing;
                if (typeof from !== 'string' || typeof to !== 'string' || typeof sight !== 'boolean'
                    || (hearing !== 'none' && hearing !== 'partial' && hearing !== 'clear')) {
                    throw new ToolArgsError(`changes[${String(index)}].reach[${String(at)}] 需要 from、to、sight 与 hearing（none/partial/clear）`);
                }
                return { from, to, sight, hearing };
            });
        }
        return {
            ref, actor,
            ...(location === undefined ? {} : { location }),
            ...(doing === undefined ? {} : { doing }),
            ...(noticedBy === undefined ? {} : { noticedBy }),
            ...(reach === undefined ? {} : { reach }),
        };
    });
}
function publicRows(rows) {
    const out = [];
    for (const row of rows) {
        if (asRecord(row) === undefined || typeof row.actor !== 'string' || typeof row.state !== 'string')
            continue;
        out.push({
            actor: row.actor,
            state: row.state,
            ...(row.ref === undefined ? {} : { ref: row.ref }),
            ...(row.outcome === undefined ? {} : { outcome: row.outcome }),
            ...(row.text === undefined ? {} : { text: row.text }),
            ...(row.actionText === undefined ? {} : { actionText: row.actionText }),
        });
    }
    return out;
}
function cleanRetainable(value) {
    const seen = new Set();
    const out = [];
    for (const item of value) {
        if (typeof item !== 'string' || item.length === 0 || seen.has(item))
            continue;
        seen.add(item);
        out.push(item);
    }
    return out;
}
function forwardingTargets(names) {
    return names.length > 0 ? names.join('、') : '（无）';
}
function buildForwarding(rows, reach) {
    const out = [];
    for (const row of rows) {
        const state = row.state;
        const outcome = row.outcome;
        if (state === 'candidate' && typeof row.ref === 'string'
            && (outcome === 'speak' || outcome === 'act' || outcome === 'propose')) {
            const outbound = reach.filter(item => item.from === row.actor);
            if (outcome === 'speak') {
                const text = typeof row.text === 'string' ? row.text : '';
                // 半听必须是非空、连续且短于整句的片段：单字台词（text.length <= 1）没有任何合法半听片段。
                const heard = text.length > 0 ? outbound.filter(item => item.hearing === 'clear').map(item => item.to) : [];
                const halfHeard = text.length > 1
                    ? outbound.filter(item => item.hearing === 'partial' || item.hearing === 'clear').map(item => item.to)
                    : [];
                const hasAction = typeof row.actionText === 'string' && row.actionText.length > 0;
                const saw = hasAction ? outbound.filter(item => item.sight === true).map(item => item.to) : [];
                out.push({
                    actor: row.actor, state, outcome,
                    canSelect: true, canRetainAfterRespond: true,
                    channels: { heard, halfHeard, saw },
                    note: [
                        `发言：可 heard→${forwardingTargets(heard)}（须整句原文，可认源）`,
                        `可 half_heard→${forwardingTargets(halfHeard)}（须原句连续、非空且短于整句；单字台词没有合法半听片段；不可认源）`,
                        hasAction
                            ? `有同刻动作，可 saw→${forwardingTargets(saw)}（须动作原文的连续片段）`
                            : '没有同刻动作，不能按 saw 转送',
                    ].join('；') + '。以上只是可达上限，最终仍以领域校验为准。',
                });
                continue;
            }
            if (outcome === 'act') {
                const saw = outbound.filter(item => item.sight === true).map(item => item.to);
                out.push({
                    actor: row.actor, state, outcome,
                    canSelect: true, canRetainAfterRespond: true,
                    channels: { heard: [], halfHeard: [], saw },
                    note: `动作：仅可 saw→${forwardingTargets(saw)} 转送（须动作原文的连续片段，可认源）；动作不是发言，不能按 heard 或 half_heard 转送。以上只是可达上限，最终仍以领域校验为准。`,
                });
                continue;
            }
            out.push({
                actor: row.actor, state, outcome,
                canSelect: true, canRetainAfterRespond: false,
                channels: { heard: [], halfHeard: [], saw: [] },
                note: '仅提议，不是已说出口：可明选/可留作主笔思考，但 channels 全空，不能按 heard 当已说转送，也不能按 half_heard 或 saw 转送；可列入 selected，但不会进入可保留 ref（retainable）。',
            });
            continue;
        }
        let note;
        if (state === 'silent')
            note = '沉默（不是失败）；没有候选 ref，不可明选或转送。';
        else if (state === 'failed')
            note = '失败（不是沉默）；没有候选 ref，不可明选或转送。';
        else if (state === 'timeout')
            note = '超时（不是沉默）；没有候选 ref，不可明选或转送。';
        else if (state === 'cancelled')
            note = '已取消（不是沉默）；没有候选 ref，不可明选或转送。';
        else if (state === 'unverified')
            note = '未核实（不是沉默，也没有候选）；不可明选或转送。';
        else
            note = '没有可用的候选 ref，不可明选或转送。';
        out.push({
            actor: row.actor, state,
            ...(outcome === undefined ? {} : { outcome }),
            canSelect: false, canRetainAfterRespond: false,
            channels: { heard: [], halfHeard: [], saw: [] },
            note,
        });
    }
    return out;
}
function renderForwardingGuide(value, relay = false) {
    if (!Array.isArray(value) || value.length === 0)
        return [];
    const lines = [relay ? '下一拍转送参考（可达上限不是实际所见所闻）：'
            : '第二拍转送参考（按第一拍 outcome 与作者确认的可达；只是可达上限，不是授权，实际仍由领域校验并以第二拍实收回执为准）：'];
    for (const raw of value) {
        const item = asRecord(raw);
        if (item === undefined)
            continue;
        const actor = typeof item.actor === 'string' ? item.actor : '';
        const outcome = typeof item.outcome === 'string' ? item.outcome : '';
        const note = typeof item.note === 'string' ? item.note : '';
        if (actor.length === 0 || note.length === 0)
            continue;
        lines.push(`- ${actor}${outcome.length > 0 ? `（${outcome}）` : ''}：${note}`);
    }
    if (lines.length <= 1)
        return [];
    if (relay)
        return lines;
    lines.push('canSelect/canRetainAfterRespond 只是上限：明选且第二拍确有真实请求后才可能进入可保留 ref（retainable），仍以实际回执为准。同次 changes 只改变化后处境，不追认本拍转送；每个收件人只按实收获得材料。第二拍被拒会整拍作废并消耗本场机会，不重抽、不自动删项补送、不把提议改写成发言。');
    return lines;
}
/**
 * 只读扫描第一拍转送的校验顺序：仅在领域 next 已拒绝后用来辨别“明确把 propose 当已说”。
 * 不决定放行、不改变领域返回；除已确认的 propose 误送外，其余原因一律只给安全概括。
 */
function scanFirstTransferFailure(selected, deliveries, rows, brief) {
    const candidates = new Map();
    for (const row of rows) {
        if (row.state === 'candidate' && typeof row.ref === 'string')
            candidates.set(row.ref, row);
    }
    const people = new Set(brief.people.map(person => person.name));
    const selectedSet = new Set();
    for (const ref of selected) {
        if (typeof ref !== 'string' || ref.length === 0 || selectedSet.has(ref) || !candidates.has(ref)) {
            return { rejected: true, proposeActor: null };
        }
        selectedSet.add(ref);
    }
    const routes = new Set();
    for (const delivery of deliveries) {
        const source = candidates.get(delivery.ref);
        if (source === undefined || !selectedSet.has(delivery.ref))
            return { rejected: true, proposeActor: null };
        if (!people.has(delivery.to))
            return { rejected: true, proposeActor: null };
        const outcome = source.outcome;
        // 领域在 outcome 类型之前已核过明选/收件人；到这里才可确认是“propose 被当成外显”。
        if (outcome === 'propose')
            return { rejected: true, proposeActor: source.actor };
        if (outcome !== 'speak' && outcome !== 'act')
            return { rejected: true, proposeActor: null };
        const from = source.actor;
        if (from === delivery.to)
            return { rejected: true, proposeActor: null };
        const reach = brief.reach.find(item => item.from === from && item.to === delivery.to);
        if (reach === undefined)
            return { rejected: true, proposeActor: null };
        if (delivery.channel === 'heard') {
            if (outcome !== 'speak' || reach.hearing !== 'clear' || delivery.fragment !== source.text) {
                return { rejected: true, proposeActor: null };
            }
        }
        else if (delivery.channel === 'half_heard') {
            const text = source.text ?? '';
            if (outcome !== 'speak' || (reach.hearing !== 'partial' && reach.hearing !== 'clear')
                || delivery.fragment.length >= text.length || !text.includes(delivery.fragment)
                || delivery.recognized === true) {
                return { rejected: true, proposeActor: null };
            }
        }
        else if (delivery.channel === 'saw') {
            const action = outcome === 'act' ? source.text : source.actionText;
            if (typeof action !== 'string' || action.length === 0 || reach.sight !== true
                || !action.includes(delivery.fragment)) {
                return { rejected: true, proposeActor: null };
            }
        }
        else {
            return { rejected: true, proposeActor: null };
        }
        const routeKey = `${delivery.ref}\u0000${delivery.to}\u0000${delivery.channel === 'saw' ? 'action' : 'speech'}`;
        if (routes.has(routeKey))
            return { rejected: true, proposeActor: null };
        routes.add(routeKey);
    }
    return { rejected: false, proposeActor: null };
}
function diagnoseNextRejection(input) {
    const { domainCode, selected, deliveries, changes, rows, brief } = input;
    if (domainCode === 'stale') {
        return {
            code: 'entry_scene_stale',
            reason: '第二拍执行前复核发现资料、书位或工作区已变化；未进入第二拍，旧候选与旧授权失效。',
        };
    }
    if (domainCode === 'unavailable') {
        return {
            code: 'entry_scene_unavailable',
            reason: '第二拍执行前无法核实本场状态（运行端或书位暂不可用）；未进入第二拍，未保留任何候选或实收。',
        };
    }
    if (domainCode === 'conflict') {
        return {
            code: 'entry_scene_conflict',
            reason: '第二拍声明的现场变化与本场状态或作者保留事项冲突（例如同一人重复变化，或 noticedBy 缺少独立看全与认出的依据）；整拍拒绝。',
        };
    }
    const scan = scanFirstTransferFailure(selected, deliveries, rows, brief);
    if (scan.proposeActor !== null) {
        return {
            code: 'entry_scene_invalid',
            reason: `候选类型不可转送：候选“${scan.proposeActor}”只是提议（outcome=propose），不是已说出口；不能按 heard 当已说转送，也不能按 half_heard 或 saw 转送，不能改写成 speak。整批未发送。`,
        };
    }
    if (domainCode === 'limit') {
        return { code: 'entry_scene_invalid', reason: '第二拍的明选、转送或变化条目超过本场上限；整拍拒绝。' };
    }
    if (changes.length > 0 && !scan.rejected) {
        return {
            code: 'entry_scene_invalid',
            reason: '现场变化声明（changes）不满足本场校验（例如未明选的 ref、actor 不符、候选只是提议或没有同刻动作、noticedBy 没看全并认出、字段或可达形状不合法）；整拍拒绝。',
        };
    }
    return {
        code: 'entry_scene_invalid',
        reason: '候选、来源、可达或字段不满足本场转送校验（例如未明选、动作被当作 heard、听不清却用 heard 整句、半听补全或认源、saw 片段不在动作原文、收件人不在本场或同一路线重复）；整拍拒绝。',
    };
}
/**
 * 首次第二拍（或仅第一拍）沿用的调用事实：保留 `本场第一拍累计：…；本次第二拍新增…` 旧串，
 * 并把落定后的真实总数写作 `本场累计`（无快照时不得以 0 冒充总量）。
 */
function nextDispatchLedger(before, delta, total) {
    const zero = isZeroDispatchCounts(delta);
    const totalPart = total === undefined ? '' : `本场累计：${dispatchSummary(total)}；`;
    if (zero) {
        return `本场第一拍累计：${dispatchSummary(before)}；本次第二拍新增 0 次（进入本地运行端 0 次、宿主演员启动 0 次、未发送第二拍请求）；${totalPart}实际计费未知。`;
    }
    return `本场第一拍累计：${dispatchSummary(before)}；本次第二拍新增：${dispatchSummary(delta)}；${totalPart}`;
}
function isZeroDispatchCounts(counts) {
    return counts.runtimeEntered === 0 && counts.hostStartAttempts === 0
        && counts.hostStarted === 0 && counts.hostStartUnknown === 0;
}
const UNKNOWN_LEGACY_COUNTS_NOTE = '本场累计：未知（没有可用的派发快照）；第一拍：未知；此前第二拍：未知；本次第二拍新增 0 次（未进入本地运行端、未发送第二拍请求）；实际计费未知。';
/**
 * 两拍成功后再次 respond/rehearse 的分拍文案：本场累计≠第一拍累计。
 * 全部来自已记录快照（第一拍、此前第二拍、累计）；任何一项缺失或 state 已丢弃时只报未知。
 */
function splitZeroDeltaNote(snapshot) {
    if (snapshot === null || snapshot.first === null || snapshot.second === null || snapshot.total === null) {
        return '本场累计：未知（没有可用的派发快照）；第一拍：未知；此前第二拍：未知；本次新增 0 次（未进入本地运行端、未发送第二拍请求）；实际计费未知。';
    }
    return `本场累计：${dispatchSummary(snapshot.total)}；第一拍：${dispatchSummary(snapshot.first)}；此前第二拍：${dispatchSummary(snapshot.second)}；本次新增 0 次（未进入本地运行端、未发送第二拍请求）；实际计费未知。`;
}
/** 首拍/首次第二拍沿用的旧口径；总量另以“本场累计”给出，未尝试第二拍明说，不用 0 反推。 */
function legacyCountsNote(snapshot) {
    if (snapshot === null || snapshot.first === null || snapshot.total === null)
        return UNKNOWN_LEGACY_COUNTS_NOTE;
    const delta = snapshot.second ?? ZERO_DISPATCH_COUNTS;
    const base = nextDispatchLedger(snapshot.first, delta, snapshot.total);
    return snapshot.second === null ? `${base}此前第二拍：未尝试。` : `${base}此前第二拍：${dispatchSummary(snapshot.second)}。`;
}
/** 第二拍是否真的进入过运行端或产生过宿主启动事实；仅“尝试后零派发”不算。 */
function hasPriorSecondDispatch(snapshot) {
    return snapshot !== null && snapshot.second !== null && !isZeroDispatchCounts(snapshot.second);
}
/**
 * 已经发生过的第二拍（含失败后重提）：之前的增量只能归历史，本次新增必须是 0。
 * 只有从未有第二拍派发（spentNext.delta 全 0）时才沿用旧的“第一拍累计 + 本次0”口径。
 */
function retryCountsNote(snapshot) {
    if (snapshot?.relaySteps && snapshot.total) {
        const steps = snapshot.relaySteps.map((counts, i) => `第 ${i + 1} 拍：${dispatchSummary(counts)}`);
        return `本场累计：${dispatchSummary(snapshot.total)}；${steps.join('；')}；本次新增 0 次。`;
    }
    return hasPriorSecondDispatch(snapshot) ? splitZeroDeltaNote(snapshot) : legacyCountsNote(snapshot);
}
/**
 * 已进入运行端的失败限定：按真实快照区分只进本地、启动尝试未确认、已确认启动与未知。
 * 只进本地时绝不声称有启动证据或可能已被演员读到；有未知项也不反推为 0。
 * 只用生产口径“运行端/演员运行端”，不写测试环境话术。
 */
function inFlightNote(delta, third = false) {
    const { runtimeEntered, hostStartAttempts, hostStarted, hostStartUnknown } = delta;
    if (isZeroDispatchCounts(delta))
        return '';
    const head = `${third ? '第三拍' : '第二拍'}已进入本地运行端 ${String(runtimeEntered)} 次`;
    if (hostStarted > 0) {
        const unknownPart = hostStartUnknown > 0 ? `，另有 ${String(hostStartUnknown)} 次无法确认` : '';
        return `${head}（记录到的宿主启动尝试 ${String(hostStartAttempts)} 次、已确认启动 ${String(hostStarted)} 次${unknownPart}）；已有确认启动为证，转送内容可能已被演员运行端读到，但不得把已启动写成必然送达、角色知情、结果可用或已扣费。`;
    }
    if (hostStartAttempts > 0 || hostStartUnknown > 0) {
        const known = hostStartAttempts > 0
            ? `记录到的宿主启动尝试 ${String(hostStartAttempts)} 次、已确认启动 0 次`
            : '已确认启动 0 次';
        const unknownPart = hostStartUnknown > 0 ? `，另有 ${String(hostStartUnknown)} 次无法确认` : '';
        const noInfer = hostStartUnknown > 0 ? '不能把无法确认反推为未尝试或 0 次；' : '';
        return `${head}（${known}${unknownPart}）；尚无已确认启动；${noInfer}不能断言未发送，也不能断言已启动、已送达或任何演员已读到转送内容；不得写成必然送达、角色知情、结果可用或已扣费。`;
    }
    return `${head}（记录到的宿主启动尝试 0 次、已确认启动 0 次）；只有本地运行端进入，还没有任何宿主启动尝试，也没有已确认启动；尚未向宿主发出启动请求，不能认定已发送、已送达或任何演员已读到转送内容；整批作废，不保留候选或实收。`;
}
/** 只给与“保留依据”相关的旧安全码附 reason；invalid/limit/scope/unavailable 保持原 Result 形状。 */
function carryReasonForCode(code) {
    switch (code) {
        case 'missing': return 'quote_missing';
        case 'conflict': return 'quote_multiple';
        case 'blocked': return 'ref_unavailable';
        case 'stale': return 'stale';
        default: return undefined;
    }
}
export function createEntrySceneTool(ctx, options) {
    if (options?.books === undefined)
        throw new Error('入场试演缺少同一份书位入口');
    const books = options.books;
    const fullCastEnabled = options.fullCastDialogue === true;
    // 全人物对白沿用按需三拍；显式开启本模式时也允许用 wake 走原三拍预算。
    const relayEnabled = options.entryRelay === true || fullCastEnabled;
    const states = new Map();
    const actions = new Map();
    const inFlight = new Map();
    const pendingScopes = new Set();
    let presetManager;
    let disposed = false;
    let generationCounter = 0;
    const closeBeat = (beat) => {
        try {
            beat.detach();
        }
        catch { /* noop */ }
        try {
            beat.controller.abort();
        }
        catch { /* noop */ }
        try {
            beat.session.close();
        }
        catch { /* noop */ }
    };
    const closeState = (state) => {
        if (state.beat !== null) {
            closeBeat(state.beat);
            state.beat = null;
        }
    };
    /** 本场派发事实（本地进入、宿主启动尝试/确认/未知），只读快照。 */
    const countsOfBeat = (beat) => {
        if (beat === null || beat === undefined)
            return { ...ZERO_DISPATCH_COUNTS };
        try {
            return dispatchCountsOf(beat.session.dispatchFacts());
        }
        catch {
            return { ...ZERO_DISPATCH_COUNTS };
        }
    };
    /** 对外兼容字段 dispatched：只表示已确认启动的宿主演员次数（不是本地 run 数）。 */
    const dispatchedOf = (beat) => countsOfBeat(beat).hostStarted;
    const deltaCounts = (after, before) => ({
        runtimeEntered: Math.max(0, after.runtimeEntered - before.runtimeEntered),
        hostStartAttempts: Math.max(0, after.hostStartAttempts - before.hostStartAttempts),
        hostStarted: Math.max(0, after.hostStarted - before.hostStarted),
        hostStartUnknown: Math.max(0, after.hostStartUnknown - before.hostStartUnknown),
    });
    /**
     * 只读已记录快照：第二拍尝试过（成功或失败）用 spentNext 的第一拍/次拍/累计；
     * 仅第一拍完成时用当前 beat 的实际计数；其余（未尝试、首拍失败、state 已丢）为未知。
     */
    const countsSnapshotOf = (state) => {
        if (state.relay) {
            const steps = state.relay.steps;
            return { first: steps[0] ?? null, second: steps[1] ?? null, relaySteps: steps,
                total: state.spentNext?.total ?? countsOfBeat(state.beat) };
        }
        if (state.spentNext !== null) {
            return {
                first: state.spentNext.before,
                second: state.spentNext.delta,
                total: state.spentNext.total,
            };
        }
        if (state.beat !== null) {
            const first = countsOfBeat(state.beat);
            return { first, second: null, total: first };
        }
        return { first: null, second: null, total: null };
    };
    const dropState = (state) => {
        closeState(state);
        if (states.get(state.scope.key) === state)
            states.delete(state.scope.key);
    };
    /**
     * Any same-session action after the working directory (or project scope) moved
     * retires old theatrical state. Merely walking away and coming back must not
     * revive an old confirmation or candidate set.
     */
    const dropStatesOutside = (sessionId, cwd, keepScopeKey) => {
        for (const state of [...states.values()]) {
            if (state.scope.sessionId !== sessionId)
                continue;
            if (state.scope.cwd !== cwd || (keepScopeKey !== undefined && state.scope.key !== keepScopeKey)) {
                dropState(state);
            }
        }
    };
    const dispose = () => {
        if (disposed)
            return;
        disposed = true;
        for (const state of [...states.values()])
            closeState(state);
        states.clear();
        actions.clear();
        pendingScopes.clear();
        if (presetManager !== undefined) {
            const manager = presetManager;
            presetManager = undefined;
            void manager.dispose();
        }
    };
    const askConfirm = async (spec, agent, signal) => {
        if (disposed)
            return 'unavailable';
        if (signal.aborted)
            return 'declined';
        const service = asRecord(ctx.get('userQuestions'));
        const ask = service?.ask;
        if (typeof ask !== 'function')
            return 'unavailable';
        let raw;
        try {
            raw = await ask.call(service, {
                questions: [{
                        id: spec.id,
                        question: spec.question,
                        detail: spec.detail,
                        options: [{ label: spec.confirm }, { label: ENTRY_SCENE_CANCEL }],
                        multiSelect: false,
                    }],
                agent,
                signal,
            });
        }
        catch (error) {
            if (signal.aborted)
                return 'declined';
            const text = error instanceof Error ? `${error.name} ${error.message}`.toLowerCase() : '';
            if (/(cancel|abort|dismiss|close|reject|refuse|deny|decline|busy)/u.test(text))
                return 'declined';
            return 'unavailable';
        }
        if (disposed || signal.aborted)
            return 'declined';
        const answers = asRecord(raw)?.answers;
        if (!Array.isArray(answers) || answers.length !== 1)
            return 'declined';
        const answer = asRecord(answers[0]);
        if (answer === undefined || answer.id !== spec.id)
            return 'declined';
        const selected = answer.selected;
        if (!Array.isArray(selected) || selected.length !== 1 || typeof selected[0] !== 'string')
            return 'declined';
        if (answer.custom !== undefined && answer.custom !== '')
            return 'declined';
        return selected[0] === spec.confirm ? 'confirmed' : 'declined';
    };
    /**
     * 宿主工作区登记身份（与 trial-progress 同源）：同路径、同一物理目录但登记 ID 换了，
     * 旧确认也必须失效。没有登记服务或状态非 ok 时返回 undefined；调用方按 unavailable 处理，
     * 不拿物理路径指纹冒充宿主登记身份。
     */
    const readWorkspaceRegistration = async (cwd) => {
        const registry = asRecord(ctx.get('workspaceRegistry'));
        const resolveByPath = registry?.resolveByPath;
        if (typeof resolveByPath !== 'function')
            return undefined;
        try {
            const raw = await resolveByPath.call(registry, cwd);
            const info = asRecord(raw);
            if (info === undefined)
                return undefined;
            const id = info.id;
            const path = info.path;
            const status = info.status;
            if (typeof id !== 'string' || id.length === 0 || typeof path !== 'string' || path.length === 0)
                return undefined;
            if (typeof status !== 'function')
                return undefined;
            let resolved;
            try {
                resolved = await status.call(info);
            }
            catch {
                return undefined;
            }
            if (resolved !== 'ok')
                return undefined;
            return { id, path };
        }
        catch {
            return undefined;
        }
    };
    const inspectScope = async (runtime, exec, projectDirInput) => {
        const project = normalizeProjectDir(projectDirInput);
        if (!project.ok)
            return { ok: false, value: failure('entry_scene_invalid', '项目目录不合法') };
        let cwd;
        try {
            cwd = runtime.workingDirectory.get(runtime.agent.session);
        }
        catch {
            return { ok: false, value: failure('entry_scene_unavailable', '无法确认当前会话工作区；未读取或写入任何内容') };
        }
        let callCtx;
        try {
            callCtx = await callContext(runtime);
        }
        catch {
            return { ok: false, value: failure('entry_scene_unavailable', '无法读取当前工作区；未派发演员') };
        }
        const workspace = callCtx.workspace;
        let root;
        let target;
        try {
            root = await workspace.identityOf('.');
            target = await workspace.identityOf(project.path);
        }
        catch {
            return { ok: false, value: failure('entry_scene_unavailable', '无法确认工作区身份；未派发演员') };
        }
        if (!root.ok || !target.ok) {
            return { ok: false, value: failure('entry_scene_invalid', '无法定位当前工作区内的项目目录') };
        }
        const rootBase = root.identity.replace(/\/+$/u, '');
        if (target.identity !== root.identity && !target.identity.startsWith(`${rootBase}/`)) {
            return { ok: false, value: failure('entry_scene_invalid', '项目目录不在当前工作区内') };
        }
        if (target.identity.slice(rootBase.length).split('/').some(part => part.toLowerCase() === '.writing')) {
            return { ok: false, value: failure('entry_scene_invalid', '项目目录不能指向 .writing') };
        }
        let projectStat;
        try {
            projectStat = await workspace.stat(project.path);
        }
        catch {
            return { ok: false, value: failure('entry_scene_unavailable', '无法检查项目目录；未派发演员') };
        }
        if (!projectStat.ok || !projectStat.exists || projectStat.kind !== 'directory') {
            return { ok: false, value: failure('entry_scene_invalid', '项目目录必须是当前工作区内已存在的目录') };
        }
        const registration = await readWorkspaceRegistration(cwd);
        if (registration === undefined) {
            return { ok: false, value: failure('entry_scene_unavailable', '当前宿主缺少可核的工作区登记身份；未派发演员') };
        }
        let stamp;
        try {
            stamp = await captureScopeStamp(workspace, root.identity, project.path);
        }
        catch {
            return { ok: false, value: failure('entry_scene_unavailable', '无法记录工作区指纹；未派发演员') };
        }
        const openingKey = JSON.stringify([callCtx.sessionId, root.identity, target.identity]);
        const key = JSON.stringify([callCtx.sessionId, root.identity, target.identity, registration.id]);
        const epochAtStart = books.epoch?.(target.identity) ?? 0;
        let currentBook;
        try {
            currentBook = await books.current(exec, project.path);
        }
        catch {
            return { ok: false, value: failure('entry_scene_unavailable', '当前书位暂不可读；未派发演员') };
        }
        const bookEpoch = books.epoch?.(target.identity) ?? 0;
        if (bookEpoch !== epochAtStart) {
            return { ok: false, value: failure('entry_scene_stale', '检查书位时发生了写入；请重新开始本场，未派发演员') };
        }
        if (currentBook.ok) {
            if (currentBook.value.pin !== null) {
                return {
                    ok: false,
                    value: failure('entry_scene_conflict', '这本书已绑定旧的《试读场景.json》资料；本路线不混用，请继续旧 attach/rehearse，或由作者明确清除试读进度后再另起'),
                };
            }
            return {
                ok: true,
                value: {
                    key, openingKey, workspaceId: registration.id, workspaceRegPath: registration.path,
                    sessionId: callCtx.sessionId, cwd, projectDir: project.path,
                    rootIdentity: root.identity, projectIdentity: target.identity, bookEpoch, workspace,
                    mode: 'continuation', book: currentBook.value, hasOpeningDraft: false, stamp,
                },
            };
        }
        if (currentBook.code !== 'missing')
            return { ok: false, value: mapBookFailure(currentBook.code) };
        let opening;
        try {
            opening = await openingScope({ sessionId: callCtx.sessionId, workspace }, project.path);
        }
        catch {
            return { ok: false, value: failure('entry_scene_unavailable', '无法检查首章登记状态；未派发演员') };
        }
        if ('ok' in opening) {
            if (opening.code === 'opening_already_registered') {
                return {
                    ok: false,
                    value: failure('entry_scene_conflict', '作品已登记；请先用 writing_trial_chapter 的 from_formal 或 start 建立续章试读进度，再为下一章提入场提案'),
                };
            }
            if (opening.code === 'io_error')
                return { ok: false, value: failure('entry_scene_unavailable', opening.message) };
            return { ok: false, value: failure('entry_scene_invalid', opening.message) };
        }
        const hasOpeningDraft = options.openingHasDraft?.(opening) === true;
        return {
            ok: true,
            value: {
                key, openingKey, workspaceId: registration.id, workspaceRegPath: registration.path,
                sessionId: callCtx.sessionId, cwd, projectDir: project.path,
                rootIdentity: root.identity, projectIdentity: target.identity, bookEpoch, workspace,
                mode: 'opening', opening, hasOpeningDraft, stamp,
            },
        };
    };
    const checkScopeStable = async (scope, runtime, exec) => {
        try {
            if (disposed || exec.signal.aborted)
                return false;
            if (runtime.workingDirectory.get(runtime.agent.session) !== scope.cwd)
                return false;
            const registration = await readWorkspaceRegistration(scope.cwd);
            if (registration === undefined || registration.id !== scope.workspaceId
                || registration.path !== scope.workspaceRegPath)
                return false;
            // remember→forget 会回到 missing；只有写入代次能证明“旧许可已曾经失效”，旧候选不得复活。
            const epoch = books.epoch?.(scope.projectIdentity) ?? 0;
            if (epoch !== scope.bookEpoch)
                return false;
            const root = await scope.workspace.identityOf('.');
            const target = await scope.workspace.identityOf(scope.projectDir);
            if (!root.ok || !target.ok || root.identity !== scope.rootIdentity || target.identity !== scope.projectIdentity)
                return false;
            const rootFp = await pathFingerprint(root.canonicalPath);
            const projectFp = await pathFingerprint(target.canonicalPath);
            if (rootFp !== scope.stamp.root || projectFp !== scope.stamp.project)
                return false;
            if (scope.mode === 'opening') {
                const opening = await openingScope({ sessionId: scope.sessionId, workspace: scope.workspace }, scope.projectDir);
                if ('ok' in opening || opening.key !== scope.openingKey)
                    return false;
                // 首章授权只在「同项目仍无试读书位」时成立：别的根会话 remember、或在途建立进度，
                // 旧提案/旧授权都要立刻失效（不是只靠 mode 或 opening 草稿）。
                let currentBook;
                try {
                    currentBook = await books.current(exec, scope.projectDir);
                }
                catch {
                    return false;
                }
                if (currentBook.ok || currentBook.code !== 'missing')
                    return false;
                // R3：remember→forget 可能夹在 epoch 与书位读取之间，收尾再读一次 epoch，
                // 保证“写后又删回 missing”也不能骗过旧授权。
                return (books.epoch?.(scope.projectIdentity) ?? 0) === scope.bookEpoch;
            }
            const current = await books.current(exec, scope.projectDir);
            if (!(current.ok && isDeepStrictEqual(current.value, scope.book)))
                return false;
            return (books.epoch?.(scope.projectIdentity) ?? 0) === scope.bookEpoch;
        }
        catch {
            return false;
        }
    };
    const checkSourceStable = async (source, workspace) => {
        if (source.kind === 'oral')
            return true;
        if (source.path === undefined || source.identity === undefined || source.text === undefined)
            return false;
        try {
            const identity = await workspace.identityOf(source.path);
            if (!identity.ok || identity.identity !== source.identity)
                return false;
            const stat = await workspace.stat(source.path);
            if (!stat.ok || !stat.exists || stat.kind !== 'file')
                return false;
            if (source.statVersion !== undefined && stat.version !== source.statVersion)
                return false;
            const read = await workspace.readText(source.path);
            if (!read.ok || sha256(read.text) !== source.revision)
                return false;
            const fp = await pathFingerprint(identity.canonicalPath);
            if (fp !== source.fingerprint)
                return false;
            return true;
        }
        catch {
            return false;
        }
    };
    const stateLive = async (state, runtime, exec, checkOpeningDraft) => {
        if (disposed || states.get(state.scope.key) !== state || exec.signal.aborted)
            return false;
        if (!(await checkScopeStable(state.scope, runtime, exec)))
            return false;
        if (!(await checkSourceStable(state.source, state.scope.workspace)))
            return false;
        // R3：读源是外部异步操作。它挂起期间另一根会话可能 remember / forget 并完成提交；
        // 读前的 scope/epoch 结论此时已经过期，读完后必须重新核对 scope 与写代次，
        // 否则旧授权仍会放行一次尚未派出的宿主演员启动。已失效时不读源：上面的首查保留。
        if (!(await checkScopeStable(state.scope, runtime, exec)))
            return false;
        if (disposed || states.get(state.scope.key) !== state || exec.signal.aborted)
            return false;
        // 已有首章草稿只拦新的派发/提案；已收场的来源仍是本场冻结凭据：
        // view、同调用号回执重放与重复 conclude 不能仅因草稿存在就把它清掉。
        // 真正的书位、工作区、来源或回执状态变化仍由上面的检查判失效。
        const concludedSource = state.conclusion !== undefined;
        if (checkOpeningDraft && !concludedSource && state.scope.mode === 'opening'
            && state.scope.opening !== undefined && options.openingHasDraft?.(state.scope.opening) === true) {
            return false;
        }
        if ((books.epoch?.(state.scope.projectIdentity) ?? 0) !== state.scope.bookEpoch)
            return false;
        return true;
    };
    const createRuntimeForAgent = async (agent) => {
        if (options.actorRuntimeFactory !== undefined)
            return options.actorRuntimeFactory(agent);
        if (presetManager === undefined)
            presetManager = createActorPresetManager(ctx, options.actorPreset ?? DEFAULT_ACTOR_PRESET);
        const manager = presetManager;
        return createNativeActorRuntime({
            ctx,
            agent,
            actorPreset: options.actorPreset ?? DEFAULT_ACTOR_PRESET,
            ensurePreset: async () => {
                const ensured = await manager.ensure();
                return ensured.ok ? { ok: true } : { ok: false, code: ensured.code, message: ensured.message };
            },
            timeoutMs: options.actorTimeoutMs ?? 90_000,
        });
    };
    /**
     * 首章入场试演是真正无前章：不给它造 selected/chapter/order:0/draft/review/card。
     * 只是标记「这一场没有书位、没有前章、carry 为空」；续章仍传真实的 CurrentBook。
     */
    const buildOpeningBook = () => ({ opening: 'entry-no-chapter', carry: [] });
    /** 入场试演的临时版线标识（仅用于本场 SceneRequest/Exchange 的 edition 一致性，不是章节或书位凭据）。 */
    const buildEntryEdition = (scope, brief, briefId) => {
        const seed = sha256Hex(JSON.stringify([scope.key, briefId, brief.at, brief.protagonist]));
        return {
            workspace: `entry-ws-${seed.slice(0, 16)}`,
            book: `entry-book-${seed.slice(16, 32)}`,
            line: 'entry-opening',
            version: `entry-v-${seed.slice(32, 48)}`,
            world: `entry-w-${seed.slice(48, 64)}`,
            anchors: `entry-a-${seed.slice(0, 16)}`,
        };
    };
    const buildScene = (brief, projection, edition) => {
        const people = brief.people.map(person => person.name);
        const cast = brief.people.map(person => ({
            id: person.name,
            born: 0,
            stays: [{ place: brief.place, start: 0, end: 1 }],
            details: [],
        }));
        return {
            request: {
                atlas: { edition: { ...edition }, places: [brief.place], roads: [] },
                past: { edition: { ...edition }, through: 0, initial: {}, rules: [], facts: [], notices: [] },
                cast,
                author: {
                    edition: { ...edition }, protagonist: brief.protagonist,
                    locked: [...brief.locked], delegated: [], reserved: [...brief.reserved],
                },
                exchange: {
                    edition: { ...edition }, through: 0, place: brief.place, people: [...people],
                    reach: projection.reach.map(row => ({ ...row })),
                    candidates: [], chosen: [], deliveries: [],
                },
            },
            lives: people.map(person => ({
                edition: { ...edition }, through: 0, holder: person, place: brief.place, entries: [],
            })),
            writer: {
                protagonist: brief.protagonist, locked: [...brief.locked], delegated: [], reserved: [...brief.reserved],
                local: [], partial: false,
            },
            entry: projection,
        };
    };
    /**
     * 只校验来源路径与元数据（identity/stat），**绝不 readText**。
     * 用在读权限提问之前；作者同意后才调用 readMarkdownSource 取正文。
     */
    const inspectMarkdownTarget = async (scope, input) => {
        const normalized = normalizeRelativePath(input);
        if (!normalized.ok)
            return { ok: false, value: failure('entry_scene_invalid', '来源 Markdown 路径必须是工作区相对路径') };
        const path = normalized.path;
        if (path.split('/').some(part => part.toLowerCase() === '.writing')) {
            return { ok: false, value: failure('entry_scene_invalid', '来源 Markdown 不能位于 .writing 内部') };
        }
        if (!/\.md$/iu.test(path)) {
            return { ok: false, value: failure('entry_scene_invalid', '本场只接受工作区中一份 Markdown（.md）作为已定来源') };
        }
        try {
            const identity = await scope.workspace.identityOf(path);
            if (!identity.ok)
                return { ok: false, value: failure('entry_scene_invalid', '无法定位来源 Markdown') };
            const rootBase = scope.rootIdentity.replace(/\/+$/u, '');
            if (!identity.identity.startsWith(`${rootBase}/`)) {
                return { ok: false, value: failure('entry_scene_invalid', '来源 Markdown 必须在当前工作区内') };
            }
            const stat = await scope.workspace.stat(path);
            if (!stat.ok || !stat.exists || stat.kind !== 'file') {
                return { ok: false, value: failure('entry_scene_invalid', '来源 Markdown 不存在或不是普通文件') };
            }
            const after = await scope.workspace.identityOf(path);
            if (!after.ok || after.identity !== identity.identity) {
                return { ok: false, value: failure('entry_scene_stale', '检查来源时路径身份发生变化；未使用') };
            }
            const fingerprint = await pathFingerprint(after.canonicalPath);
            return {
                ok: true,
                value: {
                    path,
                    identity: after.identity,
                    canonicalPath: after.canonicalPath,
                    ...(fingerprint === undefined ? {} : { fingerprint }),
                    ...(stat.version === undefined ? {} : { statVersion: stat.version }),
                },
            };
        }
        catch {
            return { ok: false, value: failure('entry_scene_unavailable', '来源 Markdown 暂不可读；未使用') };
        }
    };
    const readMarkdownSource = async (scope, input) => {
        const normalized = normalizeRelativePath(input);
        if (!normalized.ok)
            return { ok: false, value: failure('entry_scene_invalid', '来源 Markdown 路径必须是工作区相对路径') };
        const path = normalized.path;
        if (path.split('/').some(part => part.toLowerCase() === '.writing')) {
            return { ok: false, value: failure('entry_scene_invalid', '来源 Markdown 不能位于 .writing 内部') };
        }
        if (!/\.md$/iu.test(path)) {
            return { ok: false, value: failure('entry_scene_invalid', '本场只接受工作区中一份 Markdown（.md）作为已定来源') };
        }
        try {
            const identity = await scope.workspace.identityOf(path);
            if (!identity.ok)
                return { ok: false, value: failure('entry_scene_invalid', '无法定位来源 Markdown') };
            const rootBase = scope.rootIdentity.replace(/\/+$/u, '');
            if (!identity.identity.startsWith(`${rootBase}/`)) {
                return { ok: false, value: failure('entry_scene_invalid', '来源 Markdown 必须在当前工作区内') };
            }
            const stat = await scope.workspace.stat(path);
            if (!stat.ok || !stat.exists || stat.kind !== 'file') {
                return { ok: false, value: failure('entry_scene_invalid', '来源 Markdown 不存在或不是普通文件') };
            }
            const read = await scope.workspace.readText(path);
            if (!read.ok)
                return { ok: false, value: failure('entry_scene_invalid', '来源 Markdown 无法作为文本读取') };
            if (Buffer.byteLength(read.text, 'utf8') > MAX_SOURCE_BYTES) {
                return { ok: false, value: failure('entry_scene_invalid', '来源 Markdown 超过 512 KiB 限制；请缩小材料后重试') };
            }
            const after = await scope.workspace.identityOf(path);
            if (!after.ok || after.identity !== identity.identity) {
                return { ok: false, value: failure('entry_scene_stale', '读取来源时路径身份发生变化；未使用') };
            }
            const fingerprint = await pathFingerprint(after.canonicalPath);
            return {
                ok: true,
                value: {
                    kind: 'markdown', path, revision: sha256(read.text), owner: '', cutoff: '', text: read.text,
                    identity: after.identity, canonicalPath: after.canonicalPath,
                    ...(fingerprint === undefined ? {} : { fingerprint }),
                    ...(stat.version === undefined ? {} : { statVersion: stat.version }),
                },
            };
        }
        catch {
            return { ok: false, value: failure('entry_scene_unavailable', '来源 Markdown 暂不可读；未使用') };
        }
    };
    /** 读权限一问（仅 Markdown）：detail 不含正文/引文/revision；同意后才允许 readText。 */
    const readPermissionQuestion = (target, brief, owner, cutoff) => ({
        id: ENTRY_SCENE_QUESTION_READ,
        question: '允许本场只读使用这份 Markdown 开场资料吗？',
        detail: renderEntryReadPermissionDetail({
            path: target.path,
            owner,
            cutoff,
            at: brief.at,
            protagonist: brief.protagonist,
            people: brief.people.map(person => person.name),
        }),
        confirm: ENTRY_SCENE_CONFIRM_READ,
    });
    /**
     * 提案确认一问：detail 逐人逐条展示实际要采用的关键内容、引文与方向字段。
     * 作者据此拒绝或让主笔改正；口头与 Markdown 都走这里（内容不同，detail 必须可辨）。
     */
    const confirmQuestion = (brief, source, counts) => ({
        id: ENTRY_SCENE_QUESTION_BRIEF,
        question: source.kind === 'markdown'
            ? '确认这份开场提案与所引原文，并作为本场试演资料使用吗？（尚未派发演员）'
            : '确认这份口头开场提案，并作为本场试演资料使用吗？（尚未派发演员）',
        detail: renderEntryProposalDetail({
            brief,
            source: {
                kind: source.kind,
                ...(source.path === undefined ? {} : { path: source.path }),
                revision: source.revision,
                owner: source.owner,
                cutoff: source.cutoff,
            },
            counts,
        }),
        confirm: ENTRY_SCENE_CONFIRM_BRIEF,
    });
    const proposeAction = async (parsed, exec, runtime, projectDir) => {
        const dialogueMode = parsed.dialogueMode;
        if (dialogueMode !== undefined && dialogueMode !== '' && dialogueMode !== 'inherit' && dialogueMode !== 'full-cast') {
            throw new ToolArgsError('dialogueMode 只能是 full-cast（显式开启全人物对白）或 inherit（沿用旧行为）');
        }
        const ownerRaw = requiredString(parsed, 'owner');
        const cutoffRaw = requiredString(parsed, 'cutoff');
        const owner = optionalLabel(ownerRaw);
        const cutoff = optionalLabel(cutoffRaw);
        if (owner === undefined || cutoff === undefined) {
            return failure('entry_scene_invalid', 'owner 与 cutoff 必须是 1–200 字以内的单行文本');
        }
        // `sourcePath: ''` 不是“没有文件”：想走口头提案必须省略该键。避免把误填的空路径
        // 静默当成口头材料而绕过了作者对来源的确认。
        let sourceInput;
        if (Object.hasOwn(parsed, 'sourcePath') && parsed.sourcePath !== undefined) {
            if (typeof parsed.sourcePath !== 'string' || parsed.sourcePath.trim().length === 0) {
                return failure('entry_scene_invalid', 'sourcePath 必须是非空的工作区相对 Markdown 路径；没有文件请省略 sourcePath');
            }
            sourceInput = parsed.sourcePath;
        }
        const briefRaw = {};
        for (const key of ['at', 'place', 'protagonist', 'locked', 'reserved', 'people']) {
            if (Object.hasOwn(parsed, key))
                briefRaw[key] = parsed[key];
        }
        if (Object.hasOwn(parsed, 'reach'))
            briefRaw.reach = parsed.reach;
        const validated = validateEntryBrief(normalizeEntryBriefArguments(briefRaw));
        if (!validated.ok)
            return domainFailure(validated.code, validated.message);
        const brief = validated.value;
        if (brief.people.length === 0 || brief.people.length > 8) {
            return failure('entry_scene_invalid', '本场人物必须为 1–8 人');
        }
        const inspected = await inspectScope(runtime, exec, projectDir);
        if (!inspected.ok)
            return inspected.value;
        const scope = inspected.value;
        dropStatesOutside(scope.sessionId, scope.cwd, scope.key);
        const previousSameScope = states.get(scope.key);
        if (previousSameScope !== undefined
            && (previousSameScope.scope.mode !== scope.mode
                || (scope.mode === 'continuation' && !isDeepStrictEqual(previousSameScope.book, scope.book)))) {
            dropState(previousSameScope);
        }
        if (scope.mode === 'opening' && scope.hasOpeningDraft) {
            return failure('entry_scene_conflict', '本会话已有首章试稿；不能再用演员照演已写稿件。请先完成当前试稿，或明确放弃后再从先试演开始');
        }
        let source;
        if (sourceInput !== undefined) {
            // 1) 先只核路径与元数据，绝不 readText；没有读取许可不先取正文。
            const target = await inspectMarkdownTarget(scope, sourceInput);
            if (!target.ok)
                return target.value;
            // 2) 先取得「只读这份文件」的独立授权。拒答 -> 从未读取正文，也不问提案确认。
            const readAnswer = await askConfirm(readPermissionQuestion(target.value, brief, owner, cutoff), runtime.agent, exec.signal);
            if (readAnswer === 'unavailable') {
                return failure('entry_scene_unavailable', '作者问答不可用；未读取正文、未确认本场提案，未派发演员');
            }
            if (readAnswer !== 'confirmed') {
                return failure('entry_scene_declined', '作者未允许只读这份 Markdown 开场资料；未读取正文、未确认本场提案，未派发演员');
            }
            if (disposed || exec.signal.aborted) {
                return failure('entry_scene_declined', '操作已取消；未读取正文、未确认本场提案');
            }
            // 3) 读许可等待期间若书位/工作区/草稿变了，旧许可失效；绝不拿旧许可去读新资料。
            const afterReadConsent = await inspectScope(runtime, exec, projectDir);
            if (!afterReadConsent.ok) {
                return failure('entry_scene_stale', '读取许可等待期间项目或书位已变化；旧许可失效，未读取正文、未派发演员');
            }
            const readScope = afterReadConsent.value;
            if (readScope.key !== scope.key || readScope.mode !== scope.mode
                || readScope.bookEpoch !== scope.bookEpoch
                || !isDeepStrictEqual(readScope.book, scope.book)) {
                return failure('entry_scene_stale', '读取许可等待期间书位或工作区已变化；旧许可失效，未读取正文、未派发演员');
            }
            if (readScope.mode === 'opening' && readScope.hasOpeningDraft) {
                return failure('entry_scene_stale', '读取许可等待期间出现了首章试稿；未读取正文、未派发演员');
            }
            // 4) 许可成立后、读正文前再核同一路径还是不是作者许可时的那份文件；
            //    等待期间被改/被替换/被删 → 旧许可失效，不读正文，更不拿新内容接着问 brief。
            const targetAfter = await inspectMarkdownTarget(readScope, sourceInput);
            if (!targetAfter.ok) {
                return failure('entry_scene_stale', '读取许可等待期间来源 Markdown 已变化或被替换；旧许可失效，未读取正文、未派发演员');
            }
            if (targetAfter.value.path !== target.value.path || targetAfter.value.identity !== target.value.identity
                || targetAfter.value.fingerprint !== target.value.fingerprint
                || targetAfter.value.statVersion !== target.value.statVersion) {
                return failure('entry_scene_stale', '读取许可等待期间来源 Markdown 已变化或被替换；旧许可失效，未读取正文、未派发演员');
            }
            const read = await readMarkdownSource(readScope, sourceInput);
            if (!read.ok)
                return read.value;
            if (read.value.fingerprint !== targetAfter.value.fingerprint
                || read.value.statVersion !== targetAfter.value.statVersion) {
                return failure('entry_scene_stale', '读取来源时文件又发生了变化；旧许可失效，未使用新内容');
            }
            // 5) quote 逐字核对针对这份实际读到的原文。
            source = { ...read.value, owner, cutoff };
            const quoteProblem = entryQuoteProblem(brief, source.text ?? '');
            if (quoteProblem !== undefined) {
                return failure('entry_scene_invalid', quoteProblem === 'missing_quote'
                    ? '有已定（fixed）材料缺少逐字来源引文；未确认、未派发。请补 quote，或改标为主笔提议/传闻/未知'
                    : '有来源引文未能在所选 Markdown 中逐字找到；未确认、未派发。请核对原文，不改标成已定');
            }
        }
        else {
            source = { kind: 'oral', revision: sha256(canonicalEntryBrief(brief)), owner, cutoff };
        }
        const counts = countBasis(brief);
        const question = confirmQuestion(brief, source, counts);
        if (question.detail.length > ENTRY_CONFIRM_DETAIL_MAX) {
            return failure('entry_scene_invalid', '本场提案全文超过作者确认一次可完整展示的上限；请压缩材料后重提，不要把截断或猜读留给作者');
        }
        const answer = await askConfirm(question, runtime.agent, exec.signal);
        if (answer === 'unavailable')
            return failure('entry_scene_unavailable', '作者问答不可用；未确认本场资料/提案，未派发演员');
        if (answer !== 'confirmed')
            return failure('entry_scene_declined', '作者未确认本场资料/提案；未记录、未派发演员');
        if (disposed || exec.signal.aborted)
            return failure('entry_scene_declined', '操作已取消；未确认本场资料/提案');
        const after = await inspectScope(runtime, exec, projectDir);
        if (!after.ok)
            return failure('entry_scene_stale', '确认期间项目或书位已变化；未保留本场提案、未派发演员');
        const nextScope = after.value;
        if (nextScope.key !== scope.key || nextScope.mode !== scope.mode
            || nextScope.bookEpoch !== scope.bookEpoch
            || !isDeepStrictEqual(nextScope.book, scope.book)) {
            return failure('entry_scene_stale', '确认期间书位或工作区已变化；未保留本场提案、未派发演员');
        }
        if (nextScope.mode === 'opening' && nextScope.hasOpeningDraft) {
            return failure('entry_scene_stale', '确认期间出现了首章试稿；未保留本场提案、未派发演员');
        }
        if (!(await checkSourceStable(source, nextScope.workspace))) {
            return failure('entry_scene_stale', '确认期间来源 Markdown 已变化或被替换；旧确认无效，未派发演员');
        }
        if (!(await checkScopeStable(scope, runtime, exec))) {
            return failure('entry_scene_stale', '确认期间工作区身份已变化；未保留本场提案、未派发演员');
        }
        const briefId = `entry-brief-${sha256Hex(JSON.stringify([canonicalEntryBrief(brief), source.revision, owner, cutoff])).slice(0, 24)}`;
        let book;
        let edition;
        if (nextScope.mode === 'continuation' && nextScope.book !== undefined) {
            book = structuredClone(nextScope.book);
            edition = book.selected.chapter.edition;
        }
        else {
            book = buildOpeningBook();
            edition = buildEntryEdition(nextScope, brief, briefId);
        }
        let projection;
        let scene;
        try {
            projection = entrySceneProjection(brief);
            scene = buildScene(brief, projection, edition);
        }
        catch {
            return failure('entry_scene_invalid', '无法整理本场入场材料；未确认、未派发');
        }
        const old = states.get(nextScope.key);
        if (old !== undefined)
            dropState(old);
        const state = {
            generation: ++generationCounter,
            scope: nextScope,
            source,
            brief,
            projection,
            briefId,
            book,
            scene,
            exec,
            phase: 'proposed',
            fullCast: fullCastEnabled && parsed.dialogueMode === 'full-cast',
            attemptedRehearse: false,
            attemptedRespond: false,
            spentNext: null,
            beat: null,
        };
        states.set(nextScope.key, state);
        while (states.size > MAX_ACTIVE_STATES) {
            const oldest = states.keys().next().value;
            if (oldest === undefined || oldest === nextScope.key)
                break;
            const victim = states.get(oldest);
            if (victim !== undefined)
                dropState(victim);
        }
        return {
            ok: true,
            action: 'propose',
            formalStateWritten: false,
            mode: nextScope.mode,
            ...(state.fullCast ? { dialogueMode: 'full-cast' } : {}),
            briefId,
            source: {
                kind: source.kind,
                ...(source.path === undefined ? {} : { path: source.path }),
                revision: source.revision,
                owner: source.owner,
                cutoff: source.cutoff,
            },
            at: brief.at,
            protagonist: brief.protagonist,
            locked: [...brief.locked],
            reserved: [...brief.reserved],
            cast: brief.people.map(person => {
                const doing = doingOf(brief, person.name);
                return { name: person.name, ...(doing === undefined ? {} : { doing }) };
            }),
            basisCounts: counts,
            peopleCount: brief.people.length,
            ...(relayEnabled && brief.people.length > 1 ? { relayAvailable: true } : {}),
            maxBeats: MAX_BEATS,
            maxCalls: brief.people.length * MAX_BEATS,
        };
    };
    const createBeat = async (state, exec, runtime, agent, wake) => {
        const actorRuntime = await createRuntimeForAgent(agent);
        const controller = new AbortController();
        const onAbort = () => { controller.abort(); };
        if (exec.signal.aborted)
            controller.abort();
        else
            exec.signal.addEventListener('abort', onAbort, { once: true });
        const detach = () => {
            try {
                exec.signal.removeEventListener('abort', onAbort);
            }
            catch { /* noop */ }
        };
        let opened;
        try {
            opened = openBeat({
                ...(wake.length ? { entryWake: wake } : {}),
                book: structuredClone(state.book),
                scene: structuredClone(state.scene),
                runtime: actorRuntime,
                issue: () => safeId('entry-beat'),
                verify: async () => stateLive(state, runtime, state.exec, true),
                signal: controller.signal,
                timeoutMs: options.actorTimeoutMs ?? 90_000,
            });
        }
        catch {
            detach();
            controller.abort();
            throw new Error('entry_beat_open_failed');
        }
        if (!opened.ok) {
            detach();
            controller.abort();
            throw new Error(`entry_beat_open_${opened.code}`);
        }
        return { session: opened.value, controller, detach, phase: 'first', rows: [], retainable: [] };
    };
    const relayResult = (state, beat, progress, before) => {
        const counts = countsOfBeat(beat);
        const { remaining, inactive, reach } = progress;
        const steps = [...(state.relay?.steps ?? []), before ? deltaCounts(counts, before) : counts];
        state.relay = { beat: progress.beat, remaining, steps };
        const canContinue = progress.beat < ENTRY_RELAY_BEATS && remaining > 0
            && beat.rows.some(row => row.state === 'candidate' && (row.outcome === 'act' || row.outcome === 'speak'));
        return {
            ok: true, action: progress.beat === 1 ? 'rehearse' : 'respond', formalStateWritten: false,
            briefId: state.briefId, beat: progress.beat, rows: beat.rows, inactive, retainable: beat.retainable,
            peopleCount: state.brief.people.length, maxBeats: ENTRY_RELAY_BEATS, maxCalls: entryCallLimit(state.brief.people.length),
            remaining, canContinue, ...(canContinue ? { forwarding: buildForwarding(beat.rows, reach) } : {}),
            dispatched: counts.hostStarted, dispatch: dispatchFactsOfCounts(counts),
        };
    };
    const rehearseAction = async (wake, exec, runtime, projectDir) => {
        const inspected = await inspectScope(runtime, exec, projectDir);
        if (!inspected.ok)
            return inspected.value;
        const scope = inspected.value;
        dropStatesOutside(scope.sessionId, scope.cwd, scope.key);
        const state = states.get(scope.key);
        if (state === undefined || state.scope.mode !== scope.mode) {
            if (state !== undefined) {
                const snapshot = countsSnapshotOf(state);
                const dispatched = dispatchedOf(state.beat);
                const note = retryCountsNote(snapshot);
                dropState(state);
                return failure('entry_scene_stale', `当前没有仍有效的本场入场提案；请先 propose，等作者确认后再 rehearse；${note}`, dispatched);
            }
            return failure('entry_scene_stale', '当前没有仍有效的本场入场提案；请先 propose，等作者确认后再 rehearse；本场累计：未知（旧场状态已丢弃，不能反推）；第一拍：未知；此前第二拍：未知；本次新增 0 次（未调用演员）；实际计费未知');
        }
        if (scope.mode === 'continuation' && !isDeepStrictEqual(state.book, scope.book)) {
            const snapshot = countsSnapshotOf(state);
            const dispatched = dispatchedOf(state.beat);
            const note = retryCountsNote(snapshot);
            dropState(state);
            return failure('entry_scene_stale', `当前书位已经变化；旧入场提案与旧授权失效，请重新向作者确认本场；${note}`, dispatched);
        }
        if (!(await stateLive(state, runtime, exec, true))) {
            const snapshot = countsSnapshotOf(state);
            const dispatched = dispatchedOf(state.beat);
            const note = retryCountsNote(snapshot);
            dropState(state);
            return failure('entry_scene_stale', `本场提案、资料、书位或工作区已变化；旧授权与旧候选失效，请重新向作者确认；${note}`, dispatched);
        }
        state.exec = exec;
        if (state.attemptedRehearse || state.beat !== null || state.phase !== 'proposed') {
            const snapshot = countsSnapshotOf(state);
            const note = `；已耗事实：${retryCountsNote(snapshot)}`;
            return withDispatched(failure('entry_scene_conflict', `本场演员第一拍已经派发或本场已结束；每场不能重抽或重复派发。要重来须重新 propose 并重新取得作者确认${note}`), dispatchedOf(state.beat));
        }
        const peopleCount = state.brief.people.length;
        const maxCalls = entryCallLimit(peopleCount);
        const relay = wake.length > 0;
        if (relay && (peopleCount < 2 || wake.some(name => !state.brief.people.some(person => person.name === name)))) {
            return failure('entry_scene_invalid', '按需接戏至少需要两人在场；wake 只能选已确认的本场人物，未派发');
        }
        const answer = await askConfirm({
            id: ENTRY_SCENE_QUESTION_ACTORS,
            question: '允许本场人物试演吗？',
            detail: [
                ...(relay ? [
                    `按需接戏：本场 ${peopleCount} 人；最多 ${ENTRY_RELAY_BEATS} 拍；额外模型调用上限 ${maxCalls} 次（每人每拍最多一次）。`,
                    `第一拍只唤醒：${wake.join('、')}。后续可停，或按实际见闻与行动唤醒本场人物；失败也占用安排的人次。`,
                    '每次唤醒都会产生额外模型调用和费用。只试演，不写入或采用正文，不改变进度。',
                ] : [
                    `本场 ${peopleCount} 人；最多 ${MAX_BEATS} 拍（第二拍可不发生）；额外模型调用上限 ${maxCalls} 次（每人每拍最多一次）。`,
                    '会为每个人物单独唤醒演员并产生额外模型调用和费用；只返回本场候选，不写入正文、正式状态、账本或试读进度；不因同意试演就同意保存、采用或跨章继承。',
                ]),
                '取消则不派发、不创建演员预设；本场不能为得到不同回答反复重抽。',
            ].join('\n'),
            confirm: ENTRY_SCENE_CONFIRM_ACTORS,
        }, runtime.agent, exec.signal);
        if (answer === 'unavailable')
            return failure('entry_scene_unavailable', '作者问答不可用；未调用演员');
        if (answer !== 'confirmed')
            return failure('entry_scene_declined', '作者未允许本场人物试演；未调用演员');
        if (disposed || exec.signal.aborted)
            return failure('entry_scene_declined', '操作已取消；未调用演员');
        if (!(await stateLive(state, runtime, exec, true))) {
            dropState(state);
            return failure('entry_scene_stale', '授权等待期间资料、书位或工作区已变化；旧授权失效，未调用演员');
        }
        state.attemptedRehearse = true;
        let beat;
        try {
            beat = await createBeat(state, exec, runtime, runtime.agent, wake);
        }
        catch {
            state.phase = 'failed';
            return failure('entry_scene_unavailable', '无法启动本场人物试演；未调用运行端。本场授权已用，要重来须重新 propose');
        }
        state.beat = beat;
        let rehearsal;
        try {
            rehearsal = await beat.session.first();
        }
        catch {
            state.phase = 'failed';
            const counts = countsOfBeat(beat);
            try {
                beat.detach();
            }
            catch { /* noop */ }
            try {
                closeBeat(beat);
            }
            catch { /* noop */ }
            state.beat = null;
            const info = counts.runtimeEntered > 0 ? `${dispatchSummary(counts)}；` : '';
            return failure('entry_scene_unavailable', `本场人物试演未得到可核结果；${info}结果不保留。不重抽、不冒充实收。要重来须重新 propose`, counts.hostStarted);
        }
        if (exec.signal.aborted || disposed || states.get(scope.key) !== state) {
            state.phase = 'failed';
            const counts = countsOfBeat(beat);
            dropState(state);
            const info = counts.runtimeEntered > 0 ? `${dispatchSummary(counts)}；` : '';
            return failure('entry_scene_declined', `操作已取消或状态已失效；${info}未保留本场候选`, counts.hostStarted);
        }
        if (!rehearsal.ok) {
            state.phase = 'failed';
            const counts = countsOfBeat(beat);
            try {
                closeBeat(beat);
            }
            catch { /* noop */ }
            state.beat = null;
            const info = counts.runtimeEntered > 0 ? `${dispatchSummary(counts)}；` : '';
            const detail = counts.runtimeEntered > 0
                ? '迟到或在途结果整批作废，未返回任何候选。'
                : '未写入任何候选。';
            return withDispatched(mapCodeFailure(rehearsal.code, `本场人物试演未能成立；${info}${detail}本场授权已用，不重抽`), counts.hostStarted);
        }
        beat.rows = publicRows(rehearsal.value.rows);
        beat.retainable = cleanRetainable(rehearsal.value.retainable);
        beat.phase = 'rehearsed';
        state.phase = 'rehearsed';
        if (!(await stateLive(state, runtime, exec, true))) {
            const counts = countsOfBeat(beat);
            dropState(state);
            const info = counts.runtimeEntered > 0 ? `${dispatchSummary(counts)}；` : '';
            return failure('entry_scene_stale', `第一拍期间资料、书位或工作区已变化；${info}本拍候选全部作废`, counts.hostStarted);
        }
        try {
            beat.detach();
        }
        catch { /* noop */ }
        if (rehearsal.value.relay)
            return relayResult(state, beat, rehearsal.value.relay);
        return {
            ok: true,
            action: 'rehearse',
            formalStateWritten: false,
            briefId: state.briefId,
            rows: beat.rows,
            retainable: beat.retainable,
            forwarding: buildForwarding(beat.rows, state.brief.reach),
            peopleCount,
            maxBeats: MAX_BEATS,
            maxCalls,
            dispatched: dispatchedOf(beat),
            dispatch: dispatchFactsOfCounts(countsOfBeat(beat)),
        };
    };
    const respondAction = async (parsed, exec, runtime, projectDir) => {
        const selected = parseSelectedRefs(parsed.selected);
        const deliveries = parseDeliveries(parsed.deliveries);
        const changes = parseChanges(parsed.changes);
        const wake = parseWake(parsed.wake);
        const spokenCuts = parseSpokenCuts(parsed.spokenCuts);
        const inspected = await inspectScope(runtime, exec, projectDir);
        if (!inspected.ok)
            return inspected.value;
        const scope = inspected.value;
        dropStatesOutside(scope.sessionId, scope.cwd, scope.key);
        const state = states.get(scope.key);
        if (state === undefined || state.scope.mode !== scope.mode) {
            if (state !== undefined) {
                const snapshot = countsSnapshotOf(state);
                const dispatched = dispatchedOf(state.beat);
                const note = retryCountsNote(snapshot);
                dropState(state);
                return failure('entry_scene_stale', `当前没有仍有效的本场人物试演；请先 propose → rehearse；${note}`, dispatched);
            }
            return failure('entry_scene_stale', `当前没有仍有效的本场人物试演；请先 propose → rehearse；${UNKNOWN_LEGACY_COUNTS_NOTE}`);
        }
        if (scope.mode === 'continuation' && !isDeepStrictEqual(state.book, scope.book)) {
            const snapshot = countsSnapshotOf(state);
            const dispatched = dispatchedOf(state.beat);
            const note = retryCountsNote(snapshot);
            dropState(state);
            return failure('entry_scene_stale', `当前书位已经变化；旧候选与旧授权失效，请重新向作者确认本场；${note}`, dispatched);
        }
        if (!(await stateLive(state, runtime, exec, true))) {
            const snapshot = countsSnapshotOf(state);
            const dispatched = dispatchedOf(state.beat);
            const note = retryCountsNote(snapshot);
            dropState(state);
            return failure('entry_scene_stale', `本场资料、书位或工作区已变化；旧授权与旧候选失效；本次未新增派发；${note}`, dispatched);
        }
        state.exec = exec;
        const beat = state.beat;
        const relay = state.relay;
        const third = relay?.beat === 2 && state.phase === 'responded' && beat?.phase === 'responded';
        if (relay && (!beat || state.phase === 'failed' || relay.beat >= ENTRY_RELAY_BEATS || !relay.remaining
            || !beat.rows.some(row => row.outcome === 'act' || row.outcome === 'speak'))) {
            const snapshot = countsSnapshotOf(state);
            return failure('entry_scene_conflict', `本场没有可接的下一拍，不能重抽；${retryCountsNote(snapshot)}`, snapshot.total?.hostStarted);
        }
        if (!relay && (wake.length || spokenCuts.length)) {
            return failure('entry_scene_conflict', '本场没有按需接戏授权。普通两拍不接受点人或裁切，未新增派发。', dispatchedOf(beat));
        }
        if (beat === null || (!third && state.phase !== 'rehearsed')) {
            if (state.attemptedRespond || state.phase === 'responded') {
                const snapshot = countsSnapshotOf(state);
                const spent = state.spentNext === null
                    ? ''
                    : `；已耗事实：${retryCountsNote(snapshot)}`;
                return withDispatched(failure('entry_scene_conflict', `本场第二拍已经尝试或完成（被拒也消耗机会）；每场至多两拍，不能重抽${spent}${spent === '' ? '；' : ''}这不是“主动不用第二拍”，本次未新增任何派发`), dispatchedOf(state.beat));
            }
            return failure('entry_scene_stale', `本场没有仍可继续的第一拍候选；请先 rehearse，不能凭空开启第二拍；${UNKNOWN_LEGACY_COUNTS_NOTE}`);
        }
        if (!third && (state.attemptedRespond || beat.phase !== 'rehearsed')) {
            const snapshot = countsSnapshotOf(state);
            const spent = state.spentNext === null
                ? ''
                : `；已耗事实：${retryCountsNote(snapshot)}`;
            return withDispatched(failure('entry_scene_conflict', `本场第二拍已经尝试或完成（被拒也消耗机会）；每场至多两拍，不能重抽${spent}${spent === '' ? '；' : ''}这不是“主动不用第二拍”`), dispatchedOf(beat));
        }
        state.attemptedRespond = true;
        const onAbort = () => { try {
            beat.controller.abort();
        }
        catch { /* noop */ } };
        if (exec.signal.aborted)
            onAbort();
        else
            exec.signal.addEventListener('abort', onAbort, { once: true });
        const beforeNext = countsOfBeat(beat);
        const ledger = (delta, total) => third
            ? `前两拍累计：${dispatchSummary(beforeNext)}；本次第三拍新增：${dispatchSummary(delta)}；本场累计：${dispatchSummary(total)}；`
            : nextDispatchLedger(beforeNext, delta, total);
        state.spentNext = { before: beforeNext, delta: { ...ZERO_DISPATCH_COUNTS }, total: beforeNext };
        let next;
        try {
            next = await beat.session.next(selected, deliveries, changes, relay ? { wake, spokenCuts } : undefined);
        }
        catch {
            next = { ok: false, code: 'unavailable' };
        }
        finally {
            try {
                exec.signal.removeEventListener('abort', onAbort);
            }
            catch { /* noop */ }
        }
        if (exec.signal.aborted || disposed || states.get(scope.key) !== state || state.beat !== beat) {
            state.phase = 'failed';
            const counts = countsOfBeat(beat);
            const thisCounts = deltaCounts(counts, beforeNext);
            state.spentNext = { before: beforeNext, delta: thisCounts, total: counts };
            dropState(state);
            return failure('entry_scene_declined', `操作已取消或状态已失效；${ledger(thisCounts, counts)}${inFlightNote(thisCounts, third)}未保留${third ? '第三拍' : '第二拍'}候选；不补发、不重抽`, counts.hostStarted);
        }
        if (!next.ok) {
            state.phase = 'failed';
            const counts = countsOfBeat(beat);
            const thisCounts = deltaCounts(counts, beforeNext);
            state.spentNext = { before: beforeNext, delta: thisCounts, total: counts };
            const rowsForDiagnosis = beat.rows;
            try {
                closeBeat(beat);
            }
            catch { /* noop */ }
            state.beat = null;
            if (relay) {
                relay.steps.push(thisCounts);
                const reason = next.code === 'limit' ? '超过本场剩余人次或材料上限'
                    : next.code === 'stale' ? '资料或书位已变化'
                        : next.code === 'unavailable' ? '无法核实运行结果'
                            : '请核对上一拍明选、实说前缀、当时视听范围、收件名单及已成立的变化';
                const code = next.code === 'blocked' || next.code === 'scope' ? 'entry_scene_invalid' : mapCode(next.code);
                return failure(code, `${third ? '第三拍' : '第二拍'}未成立：${reason}。${ledger(thisCounts, counts)}${inFlightNote(thisCounts, third)}本场作废，不补发、不重抽、不冒充实收。`, counts.hostStarted);
            }
            const attemptedThisBeat = thisCounts.runtimeEntered > 0 || thisCounts.hostStartAttempts > 0
                || thisCounts.hostStarted > 0 || thisCounts.hostStartUnknown > 0;
            let finding;
            if (attemptedThisBeat) {
                finding = {
                    code: mapCode(next.code),
                    reason: next.code === 'conflict'
                        ? '第二拍新增投递内容与本场状态或作者保留事项冲突；整拍拒绝。'
                        : next.code === 'unavailable'
                            ? '第二拍运行端或书位暂时不可用，未取得可核结果；不冒充实收。'
                            : next.code === 'stale'
                                ? '第二拍执行期间（在途或送达后复核）资料、书位或工作区已变化；整批在途结果作废，不冒充实收。'
                                : '第二拍派发未通过核验；整批在途结果作废，不冒充实收。',
                };
            }
            else {
                finding = diagnoseNextRejection({
                    domainCode: next.code, selected, deliveries, changes,
                    rows: rowsForDiagnosis, brief: state.brief,
                });
            }
            const message = [
                '第二拍没有被核实：整拍拒绝，未保留任何候选或实收，不重抽。',
                `原因：${finding.reason}`,
                nextDispatchLedger(beforeNext, thisCounts, counts),
                attemptedThisBeat
                    ? `这不是“主动不用第二拍”，也不是人物沉默或已实收；${inFlightNote(thisCounts)}不得写成已说出口、已被听见或已发生；整批作废、不补发、不重放、不重抽；不自动删掉错误项后补送其余项，也不把提议改写成发言。`
                    : '这不是“主动不用第二拍”，也不是人物沉默或已实收；没有转送任何一条，不得写成已说出口、已被听见或已发生；不自动删掉错误项后补送其余项，也不把提议改写成发言。',
                '本场第二拍机会已消耗且不恢复；不补发、不重放成功、不重抽；被拒后再次 respond 只会被拒（已尝试、不能重抽）。不要原样重试或重抽；若确需另开一场，必须重新 propose 并由作者重新确认（另计授权与调用，不是恢复本场）。',
            ].join('');
            return withDispatched(failure(finding.code, message), counts.hostStarted);
        }
        beat.rows = publicRows(next.value.rows);
        beat.retainable = cleanRetainable(next.value.retainable);
        beat.phase = 'responded';
        state.phase = 'responded';
        const completedCounts = countsOfBeat(beat);
        state.spentNext = {
            before: beforeNext,
            delta: deltaCounts(completedCounts, beforeNext),
            total: completedCounts,
        };
        if (!(await stateLive(state, runtime, exec, true))) {
            const counts = countsOfBeat(beat);
            const thisCounts = deltaCounts(counts, beforeNext);
            dropState(state);
            return failure('entry_scene_stale', `${third ? '第三拍' : '第二拍'}期间资料、书位或工作区已变化；${ledger(thisCounts, counts)}${inFlightNote(thisCounts, third)}本拍候选全部作废；不补发、不重抽`, counts.hostStarted);
        }
        try {
            beat.detach();
        }
        catch { /* noop */ }
        if (next.value.relay)
            return relayResult(state, beat, next.value.relay, beforeNext);
        return {
            ok: true,
            action: 'respond',
            formalStateWritten: false,
            briefId: state.briefId,
            rows: beat.rows,
            retainable: beat.retainable,
            peopleCount: state.brief.people.length,
            maxBeats: MAX_BEATS,
            maxCalls: state.brief.people.length * MAX_BEATS,
            dispatched: dispatchedOf(beat),
            dispatch: dispatchFactsOfCounts(countsOfBeat(beat)),
        };
    };
    /**
     * 05A：不唤醒收场。只选本场当前拍真实候选（可为空），不调用运行端、不新增派发。
     * 收场失败/取消/重复都让旧候选随之失效，不能靠再调一次恢复。
     */
    const concludeAction = async (parsed, exec, runtime, projectDir) => {
        const selectedRaw = parsed.selected;
        if (selectedRaw !== undefined && !Array.isArray(selectedRaw)) {
            throw new ToolArgsError('conclude 的 selected 必须是字符串数组；明确不选请传 []');
        }
        const selected = selectedRaw === undefined ? [] : parseSelectedRefs(selectedRaw);
        const inspected = await inspectScope(runtime, exec, projectDir);
        if (!inspected.ok)
            return inspected.value;
        const scope = inspected.value;
        dropStatesOutside(scope.sessionId, scope.cwd, scope.key);
        const state = states.get(scope.key);
        const staleCounts = state === undefined ? undefined : countsOfBeat(state.beat);
        const failWithCounts = (code, message) => withDispatched(failure(code, message), staleCounts?.hostStarted ?? 0);
        if (state === undefined || state.scope.mode !== scope.mode) {
            if (state !== undefined)
                dropState(state);
            return staleCounts !== undefined
                ? withDispatched(failure('entry_scene_stale', '当前没有仍有效的本场人物试演；不能收场或恢复旧候选'), staleCounts.hostStarted)
                : failure('entry_scene_stale', '当前没有仍有效的本场人物试演；不能收场或恢复旧候选');
        }
        if (!fullCastEnabled || !state.fullCast) {
            return failure('entry_scene_conflict', '本场未显式启用全人物对白模式；旧路径不能在收场时另造版本记录');
        }
        if (scope.mode === 'continuation' && !isDeepStrictEqual(state.book, scope.book)) {
            dropState(state);
            return failWithCounts('entry_scene_stale', '当前书位已经变化；旧收场来源失效，未保留旧候选');
        }
        if (!(await stateLive(state, runtime, exec, true))) {
            dropState(state);
            return failWithCounts('entry_scene_stale', '本场资料、书位或工作区已变化；旧收场来源失效，未保留旧候选');
        }
        state.exec = exec;
        if (state.phase === 'concluded' || state.conclusion !== undefined) {
            return failWithCounts('entry_scene_conflict', '本场已经收场；重复收场不新增派发，也不恢复旧候选');
        }
        const beat = state.beat;
        if (beat === null || (state.phase !== 'rehearsed' && state.phase !== 'responded')) {
            return failWithCounts('entry_scene_conflict', '本场尚未有可收场的真实候选；未新增派发');
        }
        if (beat.session.settle === undefined || beat.session.selectedSpeech === undefined) {
            return failWithCounts('entry_scene_unavailable', '当前运行端不支持不唤醒收场；未新增派发');
        }
        // 收场失败只作废本拍候选，不等于作者/主笔显式退出全人物对白模式：
        // 保留一个 phase=failed、beat=null 的“仍在本场全人物模式中”的占位，直到 discard 或重开新场。
        // 这样首章 prepare / 续章 freeze 仍会看到同一稿位并拒绝静默退回旧独写，旧候选也绝不能复活。
        const retainFailedState = () => {
            state.phase = 'failed';
            if (state.beat === beat)
                state.beat = null;
            try {
                closeBeat(beat);
            }
            catch { /* 清候选的清理失败不改变已确认的收场失败 */ }
        };
        const before = countsOfBeat(beat);
        let settled;
        try {
            settled = await beat.session.settle(selected);
        }
        catch {
            settled = { ok: false, code: 'unavailable' };
        }
        if (exec.signal.aborted || disposed || states.get(scope.key) !== state || state.beat !== beat) {
            state.phase = 'failed';
            if (disposed || states.get(scope.key) !== state || state.beat !== beat) {
                dropState(state);
            }
            else {
                retainFailedState();
            }
            return failure('entry_scene_declined', '操作已取消或状态已失效；未保留收场结果，未新增派发', countsOfBeat(beat).hostStarted);
        }
        if (!settled.ok) {
            const counts = countsOfBeat(beat);
            retainFailedState();
            const reason = settled.code === 'blocked' || settled.code === 'invalid'
                ? '所选的不是本场本代当前拍真实候选（或已重复收场/未成立）；收场失败'
                : settled.code === 'declined'
                    ? '收场已取消'
                    : settled.code === 'stale'
                        ? '收场时本场来源或书位已变化'
                        : '收场没有通过运行端核对';
            return withDispatched(failure(settled.code === 'declined' ? 'entry_scene_declined' : settled.code === 'unavailable' ? 'entry_scene_unavailable' : 'entry_scene_conflict', `${reason}；未新增派发，未保留旧候选；本稿位仍在全人物对白模式中，须显式 discard 退出或重开本场后才能改走旧独写`), counts.hostStarted);
        }
        const rawEvents = beat.session.selectedSpeech();
        const events = rawEvents.map(item => ({
            eventId: item.eventId,
            order: item.order,
            beat: item.beat,
            speaker: item.speaker,
            text: item.text,
            heard: item.heard.map(entry => ({ ...entry })),
        }));
        const speechId = `speech-${sha256Hex(JSON.stringify([
            state.scope.key, state.briefId, state.generation,
        ])).slice(0, 20)}`;
        beat.rows = publicRows(settled.value.rows);
        const selectedRetainable = beat.rows
            .filter(row => row.state === 'candidate' && row.ref !== undefined
            && settled.value.selected.includes(row.ref)
            && (row.outcome === 'speak' || row.outcome === 'act'))
            .map(row => row.ref);
        beat.retainable = [...new Set([...beat.retainable, ...selectedRetainable])];
        beat.phase = 'responded';
        state.phase = 'concluded';
        state.conclusion = {
            speechId,
            cast: [...state.brief.people.map(person => person.name), state.brief.protagonist],
            events,
        };
        const after = countsOfBeat(beat);
        try {
            beat.detach();
        }
        catch { /* noop */ }
        return {
            ok: true,
            action: 'conclude',
            formalStateWritten: false,
            briefId: state.briefId,
            dialogueMode: 'full-cast',
            speechId,
            selected: [...settled.value.selected],
            events: events.map(item => ({ ...item, heard: item.heard.map(entry => ({ ...entry })) })),
            rows: beat.rows,
            inactive: state.brief.people.map(person => person.name)
                .filter(name => !beat.rows.some(row => row.actor === name)),
            canContinue: false,
            retainable: [...beat.retainable],
            dispatched: after.hostStarted,
            dispatch: dispatchFactsOfCounts(after),
            dispatchDelta: dispatchFactsOfCounts(deltaCounts(after, before)),
        };
    };
    const discardAction = async (exec, runtime, projectDir) => {
        let cwd;
        try {
            cwd = runtime.workingDirectory.get(runtime.agent.session);
        }
        catch {
            return failure('entry_scene_unavailable', '无法确认当前会话工作区；未丢弃任何持久文件');
        }
        const sessionId = runtime.agent.session.id;
        const candidates = [...states.values()].filter(state => state.scope.sessionId === sessionId && state.scope.projectDir === projectDir && state.scope.cwd === cwd);
        for (const state of candidates)
            dropState(state);
        return { ok: true, action: 'discard', formalStateWritten: false, discarded: true };
    };
    const externalCarry = async (exec, projectDirInput, book, text, refs) => {
        try {
            if (disposed || exec.signal.aborted)
                return { ok: false, code: 'stale', reason: 'stale' };
            const normalized = normalizeProjectDir(projectDirInput);
            if (!normalized.ok)
                return undefined;
            const agent = exec.agent;
            if (agent === undefined)
                return undefined;
            const runtime = requireRuntime(ctx, exec);
            let cwd;
            try {
                cwd = runtime.workingDirectory.get(agent.session);
            }
            catch {
                return { ok: false, code: 'stale', reason: 'stale' };
            }
            dropStatesOutside(agent.session.id, cwd);
            const candidates = [...states.values()].filter(state => state.scope.sessionId === agent.session.id && state.scope.projectDir === normalized.path
                && state.scope.cwd === cwd && state.scope.mode === 'continuation');
            if (candidates.length === 0)
                return undefined;
            // 多个候选来源是歧义/多场并存，绝不能误报成“同句多处命中（quote_multiple）”。
            if (candidates.length > 1)
                return { ok: false, code: 'conflict', reason: 'ambiguous_state' };
            const state = candidates[0];
            if (state === undefined)
                return undefined;
            if (!(await stateLive(state, runtime, exec, false))) {
                dropState(state);
                return { ok: false, code: 'stale', reason: 'stale' };
            }
            if (!isDeepStrictEqual(state.book, book))
                return { ok: false, code: 'stale', reason: 'stale' };
            if ((state.phase !== 'responded' && state.phase !== 'concluded') || state.beat === null
                || (state.relay && pendingScopes.has(JSON.stringify([agent.session.id, cwd, normalized.path])))) {
                return { ok: false, code: 'blocked', reason: 'no_source' };
            }
            let result;
            try {
                result = state.beat.session.carryFor(text, refs);
            }
            catch {
                return { ok: false, code: 'unavailable' };
            }
            if (!result.ok) {
                const reason = carryReasonForCode(result.code);
                return reason === undefined ? result : { ok: false, code: result.code, reason };
            }
            for (const item of result.value) {
                if (item.offset < 0 || item.offset + item.fragment.length > text.length
                    || text.slice(item.offset, item.offset + item.fragment.length) !== item.fragment) {
                    return { ok: false, code: 'stale', reason: 'slice_mismatch' };
                }
            }
            return result;
        }
        catch {
            return { ok: false, code: 'unavailable' };
        }
    };
    const prepared = {
        async inspect(exec, projectDirInput) {
            try {
                if (disposed)
                    return failure('entry_scene_unavailable', '本场备料状态已释放；请重新开始');
                const runtime = requireRuntime(ctx, exec);
                const normalized = normalizeProjectDir(projectDirInput);
                if (!normalized.ok)
                    return failure('entry_scene_invalid', '项目目录不合法');
                const inspected = await inspectScope(runtime, exec, normalized.path);
                if (!inspected.ok)
                    return inspected.value;
                const scope = inspected.value;
                return {
                    ok: true,
                    value: {
                        key: scope.key, stamp: scope.stamp,
                        sessionId: scope.sessionId,
                        cwd: scope.cwd,
                        projectDir: scope.projectDir,
                        projectIdentity: scope.projectIdentity,
                        workspaceId: scope.workspaceId,
                        bookEpoch: scope.bookEpoch,
                        mode: scope.mode,
                        hasOpeningDraft: scope.hasOpeningDraft,
                        ...(scope.book === undefined ? {} : { book: structuredClone(scope.book) }),
                    },
                };
            }
            catch {
                return failure('entry_scene_unavailable', '无法确认当前工作区与书位；未使用任何材料');
            }
        },
        async install(exec, projectDirInput, input) {
            try {
                if (disposed)
                    return failure('entry_scene_unavailable', '本场备料状态已释放；未装入');
                const runtime = requireRuntime(ctx, exec);
                const normalized = normalizeProjectDir(projectDirInput);
                if (!normalized.ok)
                    return failure('entry_scene_invalid', '项目目录不合法');
                const inspected = await inspectScope(runtime, exec, normalized.path);
                if (!inspected.ok)
                    return inspected.value;
                const scope = inspected.value;
                const before = states.get(scope.key);
                const expected = input.expected;
                // 问答间隙必须仍是同一书位、工作区和已读版本；不能等到要付费派发才发现资料变了。
                if (scope.key !== expected.key || scope.mode !== expected.mode || scope.bookEpoch !== expected.bookEpoch
                    || !isDeepStrictEqual(scope.stamp, expected.stamp)
                    || !await checkSourceStable(input.source, scope.workspace)
                    || !await checkScopeStable(scope, runtime, exec) || disposed || exec.signal.aborted
                    || states.get(scope.key) !== before) {
                    return failure('entry_scene_stale', '确认期间资料、书位或工作区发生变化；未装入本场');
                }
                dropStatesOutside(scope.sessionId, scope.cwd, scope.key);
                if (scope.mode === 'opening' && scope.hasOpeningDraft) {
                    return failure('entry_scene_conflict', '本会话已有首章试稿；不能再用演员照演已写稿件。请先完成当前试稿，或明确放弃后再从先试演开始');
                }
                if (scope.mode === 'continuation') {
                    if (scope.book === undefined || !isDeepStrictEqual(input.book, scope.book)) {
                        return failure('entry_scene_stale', '准备期间书位已经变化；旧备料失效，请重新准备本场');
                    }
                }
                else if (!('opening' in input.book)) {
                    return failure('entry_scene_invalid', '首章入场备料缺少无前章标记；未装入');
                }
                // 只收已由主控 prep 入口核过的条目；这里再校一次人员名单与投影是否与 brief 一致。
                const briefNames = input.brief.people.map(person => person.name);
                const projectionNames = input.projection.people.map(person => person.name);
                if (briefNames.length !== input.scene.request.exchange.people.length
                    || briefNames.some((name, index) => name !== input.scene.request.exchange.people[index])
                    || briefNames.length !== projectionNames.length
                    || briefNames.some((name, index) => name !== projectionNames[index])) {
                    return failure('entry_scene_invalid', '本场备料的人员名单不一致；未装入');
                }
                const previous = states.get(scope.key);
                if (previous !== undefined)
                    dropState(previous);
                const state = {
                    generation: ++generationCounter,
                    scope,
                    source: input.source,
                    brief: input.brief,
                    projection: input.projection,
                    briefId: input.briefId,
                    book: input.book,
                    scene: input.scene,
                    exec,
                    phase: 'proposed',
                    fullCast: fullCastEnabled && input.dialogueMode === 'full-cast',
                    attemptedRehearse: false,
                    attemptedRespond: false,
                    spentNext: null,
                    beat: null,
                };
                states.set(scope.key, state);
                while (states.size > MAX_ACTIVE_STATES) {
                    const oldest = states.keys().next().value;
                    if (oldest === undefined || oldest === scope.key)
                        break;
                    const victim = states.get(oldest);
                    if (victim !== undefined)
                        dropState(victim);
                }
                return { ok: true, briefId: input.briefId, mode: scope.mode };
            }
            catch {
                return failure('entry_scene_unavailable', '无法装入本场备料；未派发演员');
            }
        },
        async live(exec, key, briefId) {
            const state = states.get(key);
            if (!state || state.briefId !== briefId)
                return false;
            return stateLive(state, requireRuntime(ctx, exec), exec, true);
        },
        drop(key, briefId) {
            // 不清另一场提案，也不在等待 I/O 后误删刚刚建立的新状态。
            const state = states.get(key);
            if (state?.briefId === briefId)
                dropState(state);
        },
    };
    /**
     * 05A：只把已收场且仍存活的来源交给首章 prepare / 续章 freeze 核对。
     * 没有已收场状态时返回 undefined，旧路径完全不受影响；已有收场但未给映射则拒绝静默降级。
     */
    const resolveDialogue = async (exec, projectDirInput, book, mapping, text) => {
        try {
            if (disposed || exec.signal.aborted) {
                return mapping === undefined ? undefined : { ok: false, code: 'speech_stale', message: '操作已取消或状态已释放；未核对正文' };
            }
            const agent = exec.agent;
            if (agent === undefined || agent.session.header?.origin === 'subagent') {
                return mapping === undefined ? undefined : {
                    ok: false, code: 'speech_stale', message: '当前调用没有可用的根会话身份；已提交的 speech 不能静默丢弃，未核对正文',
                };
            }
            const normalized = normalizeProjectDir(projectDirInput);
            if (!normalized.ok) {
                return mapping === undefined ? undefined : { ok: false, code: 'speech_invalid', message: '项目目录不合法；未核对正文' };
            }
            const runtime = requireRuntime(ctx, exec);
            let cwd;
            try {
                cwd = runtime.workingDirectory.get(agent.session);
            }
            catch {
                return mapping === undefined ? undefined : {
                    ok: false, code: 'speech_stale', message: '无法确认当前工作区；已提交的 speech 不能静默丢弃，未核对正文',
                };
            }
            dropStatesOutside(agent.session.id, cwd);
            if (typeof text !== 'string' || text.length === 0) {
                return mapping === undefined ? undefined : { ok: false, code: 'speech_invalid', message: '正文为空，不能核对引语；未冻结版本' };
            }
            const sameSlot = [...states.values()].filter(state => state.scope.sessionId === agent.session.id && state.scope.cwd === cwd
                && state.scope.projectDir === normalized.path && state.fullCast
                && (book === undefined
                    ? state.scope.mode === 'opening'
                    : state.scope.mode === 'continuation' && isDeepStrictEqual(state.book, book)));
            const matching = sameSlot.filter(state => state.conclusion !== undefined && state.phase === 'concluded');
            if (matching.length === 0) {
                if (sameSlot.length > 0) {
                    // 已在本稿位显式开启全人物对白但尚未收场（含收场失败）：不能因“还没收场”退成旧独写。
                    // 只有 conclude 收场后按 speech 核对，或作者/主笔显式 discard 退出，才可回到旧路径。
                    return {
                        ok: false,
                        code: 'speech_required',
                        message: '本场已显式开启全人物对白但尚未收场（或收场未成功）；请先用 writing_entry_scene.conclude 明选并收场，或显式 writing_entry_scene.discard 退出后再走旧独写；未收场不能当普通稿交付，也不会静默降级',
                    };
                }
                return mapping === undefined ? undefined : {
                    ok: false, code: 'speech_stale',
                    message: '当前没有与本次稿位对应的已收场全人物对白；旧映射失效，未核对正文',
                };
            }
            if (matching.length > 1) {
                return { ok: false, code: 'speech_stale', message: '当前项目存在多个收场来源，无法唯一核对；未冻结版本' };
            }
            const state = matching[0];
            if (!(await stateLive(state, runtime, exec, false))) {
                if (states.get(state.scope.key) === state)
                    dropState(state);
                return { ok: false, code: 'speech_stale', message: '收场后资料、书位或工作区已变化；旧来源失效，未核对正文' };
            }
            const conclusion = state.conclusion;
            if (conclusion === undefined) {
                return { ok: false, code: 'speech_stale', message: '收场来源已失效；未核对正文' };
            }
            if (mapping === undefined) {
                return {
                    ok: false, code: 'speech_required',
                    message: '本场已显式开启全人物对白并收场；prepare/freeze 须提交 speech（speechId、逐条事件保留/取消/未定及正文引语），不得静默降级。明确不用可传 events:[] 或先 discard',
                };
            }
            const compiled = compileDialogueVersion({
                speechId: conclusion.speechId,
                briefId: state.briefId,
                cast: conclusion.cast,
                events: conclusion.events,
            }, mapping, text);
            if (!compiled.ok) {
                return {
                    ok: false,
                    code: compiled.code === 'stale' ? 'speech_stale' : compiled.code === 'unverified' ? 'speech_unverified' : 'speech_invalid',
                    message: dialogueFailureMessage(compiled),
                };
            }
            return { ok: true, value: compiled.value };
        }
        catch {
            return mapping === undefined ? undefined : { ok: false, code: 'speech_stale', message: '无法核对本场对白来源；未冻结版本' };
        }
    };
    const tool = {
        name: ENTRY_SCENE_TOOL,
        description: (fullCastEnabled ? '全人物对白（显式启用、默认关闭）：propose 传 dialogueMode="full-cast" 开启，所有在场人物都可成为候选发言者，拍数与原调用预算不变。讲完最后一句时用 conclude 明选本场当前拍真实 ref（可传 [] 明确不选），不再唤醒下一拍、不新增调用；收场后把 speechId 和正文本版引语映射交给 writing_opening_trial.prepare 或 writing_trial_chapter.freeze，按“谁实说、谁实听”随作者选版接到下一章。abandon 用 discard。末拍不产生新实听，只记说者本人实说，不能按在场/可达补听。' : '')
            + (relayEnabled ? '需要人物听见追问后再接话时，rehearse 传非空 wake，按需接戏：独立授权最多三拍，总人次仍不超过在场人数两倍。只在 canContinue 且确有后续时 respond，默认只叫实际收件人；未唤醒不等于沉默。不传 wake 仍走普通两拍。' : '')
            + '普通写作的可选人物入场试演（首章起稿前或续章试读的下一章）。只有作者愿意另花一次试演费用时才用。propose：由主笔提交工作区一份作者选定 Markdown（sourcePath）或没有文件时的口头开场提案，分清已定/提议/传闻/未知，写清 owner、cutoff 与同一入场时点。Markdown 必须先取得作者对这份文件的只读许可（entry-scene-read），同意后才读取并逐字核对引文；随后作者另看一份逐人逐条展示原文/引文/关系方向的提案确认（entry-scene-brief），才能采用为本场资料。选读不等于采用、演员试演或保存。rehearse：作者已确认本场资料后，调用前宿主再次单独确认人数、拍数与额外调用上限；按人只投本人入场前生活，第一拍互不可见。respond：用上一拍明选 ref 与实际可见可听的片段进入下一拍；可用可选 changes 明确声明已成立的现场变化（谁改到哪里、此刻在做什么、谁真正注意到、变化后按人可达）：变化引用上一拍已选可见动作，不靠文本猜语义；未声明则沿用旧规则。默认至多两拍，不重抽。discard：丢弃本场临时提案/候选。全程不写盘、不登记、不采用；未登记首章走真正无前章路径，不造第零章、不伪造已选稿/稿件/审阅/卡片凭据、不建书位；主笔取舍后仍用原首章/续章试读交付。 四个动作共用一份参数声明：people 只属于 propose（必填 1–8 人）；rehearse、respond、discard 必须省略 people 或传精确 []，不得带人改名单；其余不适用字段也只能用精确空串/空数组占位。',
        parameters: {
            type: 'object',
            additionalProperties: false,
            required: ['action'],
            properties: {
                action: {
                    type: 'string',
                    enum: fullCastEnabled ? [...FULL_CAST_ACTIONS] : [...ENTRY_SCENE_ACTIONS],
                    description: 'propose=提交并请作者确认本场开场提案（people 必填 1–8 人）；rehearse=经作者确认后派发第一拍（people 省略或传精确 []）；respond=明选并转送后派发下一拍（people 省略或传精确 []）；'
                        + (fullCastEnabled ? 'conclude=只选本场当前拍真实候选并收场，不唤醒下一拍、不新增派发，selected 省略或 [] 表示明确不选；' : '')
                        + 'discard=丢弃本场临时状态（people 省略或传精确 []）；后三动作不得带人改名单。',
                },
                projectDir: PROJECT_DIR_PROPERTY,
                ...(fullCastEnabled ? {
                    dialogueMode: {
                        type: 'string', enum: [...DIALOGUE_MODES],
                        description: 'propose 可选：full-cast=显式开启全人物对白（本场发言可在选版后按人接回下一章）；inherit 或省略=旧两拍/旧三拍行为，不产生版本发言记录。',
                    },
                } : {}),
                sourcePath: {
                    type: 'string',
                    description: 'propose：作者选定的那一份工作区相对 Markdown 路径（.md，位于当前工作区内）。没有文件时省略，走口头约束提案。不得填绝对路径、反斜杠、..、.writing 或其他文件。',
                },
                owner: { type: 'string', description: 'propose：这份来源或口头约束的所属人（1–200 字，例如“作者”）。' },
                cutoff: { type: 'string', description: 'propose：材料截止点（1–200 字，例如“第一拍之前”或作者材料的截止范围）。' },
                at: { type: 'string', description: 'propose：首拍前统一固定的入场时点（1–200 字）；本场所有人共用。' },
                place: { type: 'string', description: 'propose：本场相遇地点（1–200 字）。' },
                protagonist: { type: 'string', description: 'propose：作者确定的主角，必须与 people 中某人的 name 完全一致。' },
                locked: { type: 'array', items: { type: 'string' }, description: 'propose：作者已定的不可改条件；不得由主笔或演员擅改。' },
                reserved: { type: 'array', items: { type: 'string' }, description: 'propose：作者保留给后面决定的事项；不投给演员。' },
                people: {
                    type: 'array', maxItems: 8,
                    description: 'propose 必填：本场人物（1–8 人），people 只属于 propose；每人只写自己的入场前生活，没有相关材料也可照旧独写，不强迫填表。rehearse、respond、discard 必须省略 people 或传精确 []，不得带人改名单；此时出现任何人物（含原名单同名、空名、空 life）都会被拒绝。',
                    items: {
                        type: 'object', additionalProperties: false, required: ['name', 'life'],
                        properties: {
                            name: { type: 'string', description: '本场人物名（唯一，≤80 字；建议直接用作者用的人名）。' },
                            life: {
                                type: 'array', maxItems: 64,
                                description: '该人物截至统一入场时点的本人生活。每条必须有 kind、text、basis。',
                                items: {
                                    type: 'object', additionalProperties: false, required: ['kind', 'text', 'basis'],
                                    properties: {
                                        kind: { type: 'string', enum: ['history', 'feeling', 'plan', 'doing', 'saying', 'obligation', 'unknown'], description: 'history=本人经历；feeling=原先心情；plan=原先打算；doing=入场时手头正在做的事；saying=听过的说法/典故/传闻；obligation=已定方向的欠付或承诺；unknown=未知，不得自行补全。' },
                                        text: { type: 'string', description: '该项内容（非空、≤4000 字），保留原话时可引用来源。' },
                                        basis: { type: 'string', enum: ['fixed', 'proposal', 'rumor', 'unknown'], description: 'fixed=已定（Markdown 来源时必须配逐字 quote）；proposal=主笔提议、经作者本场确认，不是既有史实；rumor=未证实说法；unknown=未知。' },
                                        quote: { type: 'string', description: '来源 Markdown 中逐字出现的一段原文（按 LF 归一比较）；markdown 模式下 basis=fixed 必填。' },
                                        heard: { type: 'string', enum: ['whole', 'half'], description: '仅 saying：听到整句/片段还是半句。' },
                                        origin: { type: 'string', enum: ['in-world', 'real-world', 'unknown'], description: '仅 saying：说法在书内世界/现实世界掌故/来历不明。real-world 不代表架空世界史。' },
                                        sourceKnown: { type: 'boolean', description: '仅 saying：本人是否知道这句说法的出处（听过不等于读过原书）。' },
                                        meaningKnown: { type: 'boolean', description: '仅 saying：本人是否知道它的隐意（听过不等于理解）。' },
                                        belief: { type: 'string', enum: ['believes', 'doubts', 'rejects', 'unknown'], description: '仅 saying（可省，默认 unknown）：听到不等于相信。' },
                                        debtKind: { type: 'string', enum: ['debt', 'promise'], description: '仅 obligation：借贷还是承诺。' },
                                        role: { type: 'string', enum: ['debtor', 'creditor', 'promisor', 'promisee'], description: '仅 obligation：本人在这笔欠付/承诺中的角色；debt 用 debtor/creditor，promise 用 promisor/promisee，不得说反。' },
                                        counterparty: { type: 'string', description: '仅 obligation：对方姓名。' },
                                        status: { type: 'string', enum: ['open', 'done', 'claimed'], description: '仅 obligation：未了/已了/只是声称已了。不能把提议或声称当成做成。' },
                                    },
                                },
                            },
                        },
                    },
                },
                reach: {
                    type: 'array',
                    description: 'propose 可选：现场视听的覆盖项。不写时默认全员互相看得见、听得清；写了则只覆盖指定的 from→to（每人有序对）。',
                    items: {
                        type: 'object', additionalProperties: false, required: ['from', 'to', 'sight', 'hearing'],
                        properties: {
                            from: { type: 'string' }, to: { type: 'string' },
                            sight: { type: 'boolean' }, hearing: { type: 'string', enum: ['none', 'partial', 'clear'] },
                        },
                    },
                },
                ...(relayEnabled ? {
                    wake: {
                        type: 'array', maxItems: 8, items: { type: 'string' },
                        description: 'rehearse 非空：至少两人在场，单独确认按需接戏，只唤醒所列人物；缺省或 [] 仍是原两拍。按需 respond 默认只唤醒实际收件人；若另点人，名单须含全部收件人，可加未演过或刚有已选外显的人。只用不重复的本场姓名。',
                    },
                    spokenCuts: {
                        type: 'array', maxItems: 8,
                        description: '仅按需 respond：本人确实没说完，且这次有转送话音时才用。本人后续、所有听者、留给续章的原话均以此为界。说完了但别人没听全，用 half_heard 而不裁说者。',
                        items: {
                            type: 'object', additionalProperties: false, required: ['ref', 'spoken'],
                            properties: { ref: { type: 'string', description: '上一拍已选的 speak 引用' },
                                spoken: { type: 'string', description: '实说的非空逐字严格前缀' } },
                        },
                    },
                } : {}),
                selected: {
                    type: 'array', items: { type: 'string' },
                    description: 'respond：主笔明选、确实要发生并进入后续的候选 ref，只能取自刚结束的上一拍；'
                        + (fullCastEnabled ? 'conclude：从本场当前拍真实候选中明选要收场的 ref，可省略或传 [] 明确不选；不唤醒下一拍。' : ''),
                },
                deliveries: {
                    type: 'array',
                    description: 'respond：只把已选候选的本人外显部分按实际可达转给实际接收者；不把候选当结果，不补全半听，不替听者认源。',
                    items: {
                        type: 'object', additionalProperties: false, required: ['ref', 'to', 'channel', 'fragment'],
                        properties: {
                            ref: { type: 'string' }, to: { type: 'string' },
                            channel: { type: 'string', enum: ['heard', 'half_heard', 'saw'] },
                            fragment: { type: 'string' },
                            recognized: { type: 'boolean' },
                        },
                    },
                },
                changes: {
                    type: 'array', maxItems: 8,
                    description: 'respond 可选：明确声明已经成立并要改变下一拍局面的现场变化（不是从台词或动作文本猜语义；不声明则沿用旧规则）。每条引用上一拍已选、本人实际外显的可见动作候选（act，或带非空 actionText 的 speak）。可声明变化后位置、此刻在做、谁真正注意到、变化后按人可达覆盖；未列 noticedBy 的人不被更新/补全。入场当初在做什么仍留在 entryLife.doing；变化后 situation.doing 才代表此刻。开门关门后门外仍可听见的范围须显式给 reach，不会自动失聪。',
                    items: {
                        type: 'object', additionalProperties: false, required: ['ref', 'actor'],
                        properties: {
                            ref: { type: 'string', description: '上一拍已选候选 ref；该候选必须是 act，或带非空 actionText 的 speak。' },
                            actor: { type: 'string', description: '该候选的 actor（必须一致）。' },
                            location: { type: 'string', description: '变化后此人所在位置（1–200 字单行）。省略=位置不变。位置变了且省略 doing 时，默认不再沿用入场时手头的事。' },
                            doing: { type: ['string', 'null'], description: '变化后此刻在做；null 或空串=当前没有可报的手头事。省略：位置改变→无当前 doing；位置未改→沿用 entryLife 当前 doing。' },
                            noticedBy: { type: 'array', items: { type: 'string' }, description: '真正注意到这次变化、可以被告知变化前后位置的人名（不含本人、不重复、须在本场 people 内）。省略或 [] 都表示无人注意到（仅变化者本人知道自己的变化），不会自动通知任何 saw 接收者；要通知他人必须显式列出完整名单。列名须同时满足：该人是同次 deliveries 中这个 ref 的 saw 接收者，收到的 fragment 是该候选的完整外显动作（act 的 text；带 actionText 的 speak 的完整 actionText），且已认源（recognizedFrom 为该 actor）；只见片段、未认源、只听或未收到者列名会使本次 respond 被拒绝（fail-closed：不派第二拍、不能重抽）。未列者不更新 present、不补全变化。若显式 location 命中作者 reserved，变化者本人和每个被列注意到的人都须有各自明确独立的依据（本人已选外显 text/actionText，或本次明确投给本人的 delivery 片段）；仅被列入 noticedBy 不构成知道他人独占保留地点的依据，缺依据会以 conflict 拒绝本次变化。' },
                            reach: {
                                type: 'array',
                                description: '变化后按人可达的覆盖行（from 的言行能否被 to 看到/听到）；只覆盖列出的方向，未列方向沿用 propose 的 reach。',
                                items: {
                                    type: 'object', additionalProperties: false, required: ['from', 'to', 'sight', 'hearing'],
                                    properties: {
                                        from: { type: 'string' }, to: { type: 'string' },
                                        sight: { type: 'boolean' }, hearing: { type: 'string', enum: ['none', 'partial', 'clear'] },
                                    },
                                },
                            },
                        },
                    },
                },
            },
        },
        output: {
            schema: { type: 'object', additionalProperties: true },
            render: (_args, value) => renderEntryScene(value),
        },
        async execute(args, exec) {
            const requestArgs = structuredClone(argsRecord(args));
            const actionRaw = requiredString(requestArgs, 'action');
            const actionList = fullCastEnabled ? FULL_CAST_ACTIONS : ENTRY_SCENE_ACTIONS;
            if (!actionList.includes(actionRaw)) {
                throw new ToolArgsError(fullCastEnabled
                    ? 'action 只能是 propose、rehearse、respond、conclude 或 discard'
                    : 'action 只能是 propose、rehearse、respond 或 discard');
            }
            const action = actionRaw;
            const parsed = normalizeEntryActionArguments(action, requestArgs, relayEnabled, fullCastEnabled);
            const projectInput = optionalString(parsed, 'projectDir');
            const normalized = normalizeProjectDir(projectInput);
            if (!normalized.ok)
                return toJson(failure('entry_scene_invalid', '项目目录不合法'));
            const projectDir = normalized.path;
            const runtime = requireRuntime(ctx, exec);
            const agent = runtime.agent;
            if (agent.session.header?.origin === 'subagent') {
                return toJson(failure('entry_scene_declined', '入场试演只在根会话操作；子会话不能读写书位、提问或唤醒演员'));
            }
            if (disposed || exec.signal.aborted)
                return toJson(failure('entry_scene_declined', '操作已取消；未执行'));
            if (typeof exec.callId !== 'string' || exec.callId.length === 0 || exec.callId.length > 512) {
                return toJson(failure('entry_scene_invalid', '缺少有效的工具调用身份'));
            }
            let cwd;
            try {
                cwd = runtime.workingDirectory.get(agent.session);
            }
            catch {
                return toJson(failure('entry_scene_unavailable', '无法确认当前会话工作区；未执行'));
            }
            dropStatesOutside(agent.session.id, cwd);
            const actionKey = JSON.stringify([agent.session.id, exec.callId]);
            const fingerprint = sha256(JSON.stringify([cwd, projectDir, requestArgs]));
            const pending = inFlight.get(actionKey);
            if (pending !== undefined) {
                if (pending.fingerprint !== fingerprint)
                    return toJson(failure('entry_scene_conflict', '同一调用号不能提交不同请求'));
                const result = await pending.result;
                return toJson(disposed || exec.signal.aborted ? failure('entry_scene_declined', '操作已取消') : result);
            }
            const previous = actions.get(actionKey);
            if (previous !== undefined) {
                if (previous.action !== action || previous.fingerprint !== fingerprint) {
                    return toJson(failure('entry_scene_conflict', '同一调用号不能提交不同请求'));
                }
                if (previous.refusal !== undefined)
                    return toJson(previous.refusal);
                if (action === 'discard')
                    return toJson(previous.result ?? { ok: true, action: 'discard', formalStateWritten: false, discarded: true });
                if (previous.result !== undefined && previous.stateGeneration !== undefined) {
                    const found = [...states.values()].find(state => state.generation === previous.stateGeneration
                        && state.scope.sessionId === agent.session.id && state.scope.cwd === cwd && state.scope.projectDir === projectDir);
                    if (found !== undefined && await stateLive(found, runtime, exec, true)) {
                        if (found.relay && previous.result.beat !== undefined
                            && (found.phase === 'failed' || found.relay.beat !== previous.result.beat)) {
                            return toJson(failure('entry_scene_stale', '本场已前进或失效；旧拍回执不可再用，未新增派发'));
                        }
                        return toJson(previous.result);
                    }
                    if (found !== undefined)
                        dropState(found);
                }
                return toJson(failure('entry_scene_stale', '这个动作已处理过；旧回执已失效，请重新读取当前状态'));
            }
            const scopePendingKey = JSON.stringify([agent.session.id, cwd, projectDir]);
            if (pendingScopes.has(scopePendingKey)) {
                return toJson(failure('entry_scene_conflict', '本会话当前项目正在处理另一项入场操作，请稍后再试'));
            }
            pendingScopes.add(scopePendingKey);
            const task = Promise.resolve().then(async () => {
                try {
                    if (action === 'propose')
                        return await proposeAction(parsed, exec, runtime, projectDir);
                    if (action === 'rehearse')
                        return await rehearseAction(parseWake(parsed.wake), exec, runtime, projectDir);
                    if (action === 'respond')
                        return await respondAction(parsed, exec, runtime, projectDir);
                    if (action === 'conclude')
                        return await concludeAction(parsed, exec, runtime, projectDir);
                    return await discardAction(exec, runtime, projectDir);
                }
                catch (error) {
                    if (error instanceof ToolArgsError)
                        throw error;
                    return failure('entry_scene_unavailable', '本场人物入场试演暂时不可用；未写入或采用任何正文');
                }
            });
            inFlight.set(actionKey, { fingerprint, result: task });
            try {
                const value = await task;
                if (!disposed) {
                    if (value.ok === false) {
                        actions.set(actionKey, { action, fingerprint, refusal: value });
                    }
                    else {
                        const current = [...states.values()].find(state => state.scope.sessionId === agent.session.id && state.scope.cwd === cwd && state.scope.projectDir === projectDir);
                        actions.set(actionKey, {
                            action, fingerprint, result: value,
                            ...(current === undefined ? {} : { stateGeneration: current.generation }),
                        });
                    }
                    while (actions.size > MAX_ACTION_RECORDS) {
                        const oldest = actions.keys().next().value;
                        if (oldest === undefined)
                            break;
                        actions.delete(oldest);
                    }
                }
                return toJson(value);
            }
            finally {
                inFlight.delete(actionKey);
                pendingScopes.delete(scopePendingKey);
            }
        },
        presentCall: args => genericCard('人物入场试演（未写盘、未登记）', args),
    };
    return {
        tool,
        externalCarry,
        dispose,
        prepared,
        resolveDialogue,
        hasOpeningScene: scope => [...states.values()].some(state => state.scope.mode === 'opening' && state.scope.openingKey === scope.key),
    };
}
