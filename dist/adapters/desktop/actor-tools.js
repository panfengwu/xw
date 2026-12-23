/**
 * F3–F8 演员工具（默认不注册）：开一场、按需唤醒、选用候选、下一拍、撤换与证据。
 *
 * 工具只做参数校验、会话/工作区绑定、材料装配与结果渲染。身份核验、材料裁切、
 * 调度与投递规则在应用层与领域层；正式正文、审核、采用与正式索引都不在这里改。
 */
import { createHash } from 'node:crypto';
import { ActorStage } from '../../application/actor-stage.js';
import { STAGE_ACTOR_BOUNDARY } from '../../domain/actor-context.js';
import { stageHandoffUnseenParts } from '../../domain/stage-handoff.js';
import { openStageScene } from '../../domain/actor-stage.js';
import { TRIAL_INFLIGHT_MAX_LENGTH } from '../../domain/continuation.js';
import { sameStageTrialSceneSnapshot } from '../../application/trial-scene-snapshot.js';
import { normalizeProjectDir } from '../../domain/project.js';
import { STAGE_TRIAL_BIND_ID_PATTERN } from '../../domain/stage-trial-bind.js';
import { checkContinuation } from './continuation-check.js';
import { renderActionReceipt } from './action-receipt-hint.js';
import { renderActionChoices } from './action-retention.js';
import { createNativeActorRuntime, STAGE_ACTOR_OUTPUT_SCHEMA } from './actor-runtime.js';
import { mapSelectedActorKnowledge, selectActorKnowledge } from './actor-knowledge-selection.js';
import { chooseTrialWitness } from './trial-witness-choice.js';
import { argsRecord, callContext, createService, genericCard, optionalArray, optionalString, optionalStringArray, renderFailure, renderLines, requireRuntime, requiredString, toJson, ToolArgsError, } from './tools.js';
const ACTIONS = ['open', 'dispatch', 'select', 'next', 'withdraw', 'evidence'];
/** 仅用于 openStageScene 预验、绝不注册进 ActorStage 的内部临时场景号。 */
const WITNESS_PROBE_SCENE_ID = 'trial-witness-probe';
const WITNESS_CONTROL_CHARS = /[\p{Cc}\u2028\u2029]/u;
const TRIAL_WITNESS_MESSAGES = {
    invalid: '这次作者选择请求不成立；未建场、未请求演员',
    none: '这位人物没有可由作者选择的本人可核经历；未建场、未请求演员',
    declined: '作者没有选定本次可用经历；未建场、未请求演员',
    stale: '试演依据或所选经历已变化；未建场、未请求演员',
    read: '作者选择或依据读取失败；未建场、未请求演员',
    busy: '同一会话已有一次作者选择进行中；未重复询问、未建场、未请求演员',
};
function trialWitnessFailure(reason) {
    return { action: 'open', ok: false, code: `trial_witness_${reason}`, message: TRIAL_WITNESS_MESSAGES[reason] };
}
function isCleanActorName(value) {
    return typeof value === 'string'
        && value.length > 0
        && value.length <= 80
        && value.trim() === value
        && !WITNESS_CONTROL_CHARS.test(value);
}
function desktopHasher() {
    return {
        async sha256(text) {
            return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
        },
    };
}
/** 作者选择得到的准备件身份必须与实际要开的绑定首拍逐项一致；不一致不建场。 */
function sameWitnessIdentity(prepared, expected) {
    try {
        if (typeof prepared !== 'object' || prepared === null || Array.isArray(prepared))
            return false;
        const value = prepared;
        if (value.kind !== expected.kind || value.sessionId !== expected.sessionId
            || value.workspaceKey !== expected.workspaceKey || value.registered !== expected.registered
            || value.opening !== expected.opening || value.projectId !== expected.projectId
            || value.branchId !== expected.branchId || value.continuationId !== undefined)
            return false;
        const predecessor = value.predecessor;
        const expectedPredecessor = expected.predecessor;
        if (typeof predecessor !== 'object' || predecessor === null || Array.isArray(predecessor)
            || expectedPredecessor === undefined)
            return false;
        const pred = predecessor;
        if (pred.chapterId !== expectedPredecessor.chapterId
            || pred.revisionId !== expectedPredecessor.revisionId
            || pred.order !== expectedPredecessor.order)
            return false;
        const binding = value.trialBinding;
        const expectedBinding = expected.trialBinding;
        if (typeof binding !== 'object' || binding === null || Array.isArray(binding)
            || expectedBinding === undefined)
            return false;
        const bound = binding;
        for (const key of ['trialTaskId', 'projectDir', 'sourceContinuationId', 'versionId',
            'previewId', 'draftId', 'reviewId', 'textSha256']) {
            if (bound[key] !== expectedBinding[key])
                return false;
        }
        return true;
    }
    catch {
        return false;
    }
}
function mapKnowledge(result) {
    if (result.ok !== true)
        return [];
    return result.knowledge.map(item => ({
        ...(item.content === undefined ? {} : { text: item.content }),
        ...(item.acquisition === undefined ? {} : { acquisition: item.acquisition }),
        ...(item.belief === undefined ? {} : { belief: item.belief }),
        ...(item.memory === undefined ? {} : { memory: item.memory }),
        ...(item.withheld === undefined ? {} : { withheld: item.withheld }),
    }));
}
function mapRelationships(result) {
    if (result.ok !== true)
        return [];
    return result.relationships.map(raw => {
        const row = raw;
        if (row.direction === 'incoming') {
            return {
                direction: 'incoming',
                ...(typeof row.holder === 'string' && row.holder.length > 0 ? { person: row.holder } : {}),
                ...(typeof row.perception === 'string' && row.perception.length > 0 ? { perception: row.perception } : {}),
            };
        }
        return {
            direction: 'self',
            ...(typeof row.target === 'string' && row.target.length > 0 ? { person: row.target } : {}),
            ...(typeof row.change === 'string' && row.change.length > 0 ? { change: row.change } : {}),
            ...(typeof row.cause === 'string' && row.cause.length > 0 ? { cause: row.cause } : {}),
        };
    });
}
const trialInflightBoundaryNote = '阅读边界：这是上一版主笔留下的在途原文，不是世界确证，也不等同于本场进度；不投演员、不自动改变现场。若发现本场会跳过这一刻，可在派发前用原绑定 withdraw 后重新 open，无需读者重选；不要替人物做选择、断定动作已完成、把沉默当回应或替主笔认定已经解决。';
/** 只认结构完整的 {quote, offset}；异常结构按未知处理，不把 undefined 或对象拼进主笔提示。 */
function trialInflightMarkOf(value) {
    if (typeof value !== 'object' || value === null || Array.isArray(value))
        return undefined;
    const record = value;
    if (Object.keys(record).length !== 2 || !Object.hasOwn(record, 'quote') || !Object.hasOwn(record, 'offset'))
        return undefined;
    const quote = record.quote;
    const offset = record.offset;
    if (typeof quote !== 'string' || quote.trim().length === 0 || quote.length > TRIAL_INFLIGHT_MAX_LENGTH)
        return undefined;
    if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0)
        return undefined;
    return { quote, offset };
}
function renderActorStage(value, stageTrialOnly) {
    const result = value;
    if (result.ok === false) {
        const blocks = renderFailure(result);
        if (typeof result.requestsSent !== 'boolean')
            return blocks;
        const first = blocks[0]?.text ?? '';
        const note = result.requestsSent === true
            ? '本次演员请求已经发出；回包已丢弃，不冒称请求从未发出。'
            : '本次未发出演员请求。';
        return [{ type: 'text', text: `${first}\n${note}` }];
    }
    const action = String(result.action ?? '');
    const lines = [];
    const scene = result.scene;
    const trialScene = scene !== undefined && (scene.kind === 'stage-trial-bind' || scene.trialBinding !== undefined);
    if (scene !== undefined) {
        const predecessor = scene.predecessor;
        if (trialScene) {
            const trialTaskId = typeof scene.trialTaskId === 'string' && scene.trialTaskId.length > 0
                ? scene.trialTaskId
                : '(未报)';
            lines.push('绑定试读首拍（候选只给主写手，不写正式记录）', `场景：${String(scene.sceneId)} · 第 ${String(scene.beat)} 拍`, `接点：绑定试读 ${trialTaskId} · 作品 ${String(scene.projectId ?? '(未报)')} · 支线 ${String(scene.branchId ?? '(未报)')} · 前章第 ${String(predecessor?.order ?? '(未报)')} 章（${String(predecessor?.revisionId ?? '(未报)')}）`, `地点：${String(scene.location)}`, '边界：只依据该绑定选中版的逐人说听；本场仅候选、仅一拍，只给候选，不是整套经历，也不声称整套人物经历已就绪。');
        }
        else {
            lines.push('演员场次（候选只给主写手，不写正式记录）', `场景：${String(scene.sceneId)} · 第 ${String(scene.beat)} 拍`, scene.registered === true
                ? `接点：作品 ${String(scene.projectId)} · 支线 ${String(scene.branchId)} · 任务 ${String(scene.continuationId)} · 前章第 ${String(predecessor?.order)} 章（${String(predecessor?.revisionId)}）`
                : '接点：未登记首章的临时身份（不伪造已登记前章）', `地点：${String(scene.location)}`);
        }
        if (scene.withdrawn === true)
            lines.push('状态：已撤换；旧候选与旧后续都无效。');
        const unresolved = Array.isArray(scene.unresolved) ? scene.unresolved.map(String) : [];
        if (unresolved.length > 0) {
            lines.push('', '仍待决定（只给主写手，不发演员）：');
            for (const item of unresolved)
                lines.push(`- ${item}`);
        }
    }
    if (action === 'open') {
        // 仅成功的绑定试读 open 给主笔看在途原文与阅读边界；其他动作和普通场不回显标注或引文元数据。
        if (trialScene) {
            const mark = trialInflightMarkOf(result.trialInflight);
            lines.push('', mark === undefined
                ? '主笔在途原文：未标注（未知）'
                : `主笔在途原文（非世界确证，不投演员）：「${mark.quote}」`, mark === undefined ? '未标注不代表没有正在发生的事，请以所选版原文为准。' : trialInflightBoundaryNote);
        }
        if (typeof result.priorHeardNote === 'string' && result.priorHeardNote.length > 0 && !trialScene) {
            lines.push(result.priorHeardNote);
        }
        const wake = Array.isArray(result.wake) ? result.wake.map(String) : [];
        const limits = result.limits;
        lines.push('', `本场上限：每拍最多唤醒 ${String(limits?.maxConcurrent ?? '(未报)')} 人，最多 ${String(limits?.maxBeats ?? '(未报)')} 拍。超过上限会明确拒绝，不会悄悄删人。`);
        lines.push(`本拍会唤醒：${wake.length === 0 ? '无' : wake.join('、')}`);
        if (trialScene) {
            lines.push('下一步：仅一次 writing_actor_stage dispatch(sceneId) 收候选；不要自己替人物说话。');
            lines.push('本场仅一拍、仅候选，不选用、不续场，也不产生说听引用；绑定版旧说听由程序按人投递，不在本回显。');
        }
        else {
            lines.push('下一步：writing_actor_stage dispatch(sceneId) 收候选；不要自己替人物说话。');
            lines.push('跨会话续写提醒：接上一刻时，前文已写明的本人刚说/做过什么，可在现有 position 中按实交代；别把已经答过的旧话当成新问题，也不要从前章自动猜事实或把全文塞给角色。');
        }
    }
    const rows = Array.isArray(result.rows) ? result.rows : [];
    if (typeof result.spokenCutsNote === 'string' && result.spokenCutsNote.length > 0) {
        lines.push('', result.spokenCutsNote);
    }
    if (rows.length > 0) {
        lines.push('', '人物候选与调用状态（失败、超时、取消都不是沉默）：');
        for (const row of rows) {
            const candidate = row.candidate;
            const status = String(row.status);
            if (status === 'candidate' && candidate !== undefined) {
                lines.push(`- ${String(row.actor)} · 候选 ${String(candidate.candidateId)} · ${String(candidate.outcome)}`);
                lines.push(`  「${String(candidate.text)}」`);
                if (typeof candidate.actionText === 'string' && candidate.actionText.length > 0)
                    lines.push(`  同刻动作：「${candidate.actionText}」`);
                if (typeof candidate.privateNote === 'string')
                    lines.push(`  私下顾虑（只给写手）：${candidate.privateNote}`);
                continue;
            }
            if (status === 'silent') {
                lines.push(`- ${String(row.actor)} · 主动沉默（不是失败）`);
                const note = candidate?.privateNote;
                if (typeof note === 'string')
                    lines.push(`  私下顾虑（只给写手）：${note}`);
                continue;
            }
            if (status === 'unverified') {
                lines.push(`- ${String(row.actor)} · 回包未核验（不是沉默，不交候选）${row.code === undefined ? '' : ` · ${String(row.code)}`}${row.message === undefined ? '' : `：${String(row.message)}`}`);
                continue;
            }
            lines.push(`- ${String(row.actor)} · ${status}${row.code === undefined ? '' : ` · ${String(row.code)}`}${row.message === undefined ? '' : `：${String(row.message)}`}`);
        }
    }
    if ((action === 'select' || action === 'next') && typeof result.speechRef === 'string' && result.speechRef.length > 0) {
        lines.push('', action === 'select'
            ? `本拍选用说听短引用：${result.speechRef}（只代表本拍选用；新拍另选会另给引用）`
            : `上一拍已更新说听短引用：${result.speechRef}（只代表上一拍转交；新拍尚未选用时不要当成本拍引用）`, '主写手后续确认本版取舍时，在 writing_draft 的 speechRetentions 里引用；不能自填说者、听者、台词或裁切。');
        const speechItems = Array.isArray(result.speechItems) ? result.speechItems : [];
        if (speechItems.length > 0) {
            lines.push(`逐人说听项引用（只给主写手）：${speechItems.map(item => `${String(item.speaker)}→${String(item.utteranceRef)}`).join('；')}`);
        }
    }
    const inactive = Array.isArray(result.inactive) ? result.inactive : [];
    if (inactive.length > 0) {
        lines.push('', `未唤醒：${inactive.map(item => `${String(item.actor)}（${String(item.feedback)}）`).join('、')}`);
    }
    const selected = Array.isArray(result.selected) ? result.selected : [];
    if (selected.length > 0) {
        lines.push('', '已选用（仍只是候选，不是已发生；写进正文由主写手决定）：');
        for (const item of selected) {
            lines.push(`- ${String(item.actor)} · ${String(item.outcome)}：「${String(item.text)}」`);
            if (typeof item.actionText === 'string' && item.actionText.length > 0)
                lines.push(`  同刻动作：「${item.actionText}」`);
        }
    }
    const privateNotes = Array.isArray(result.privateNotes) ? result.privateNotes : [];
    for (const note of privateNotes)
        lines.push(`- ${String(note.actor)} 的私下顾虑（不传给别的演员）：${String(note.note)}`);
    const evidence = Array.isArray(result.evidence) ? result.evidence : [];
    if (evidence.length > 0 && action !== 'evidence') {
        lines.push('', '实际调用证据（摘要）：');
        for (const item of evidence) {
            const model = item.model;
            lines.push(`- ${String(item.actor)} · ${item.requestVerified === true ? '请求已核对' : '请求未核对'} · 工具面 ${Array.isArray(item.toolNames) ? item.toolNames.map(String).join('、') : '(空)'} · 模型 ${String(model?.provider)}/${String(model?.model)} · 子会话 ${String(item.childSessionId ?? '(无)')} · 去除环境消息 ${String(item.strippedContexts ?? 0)} · 最终材料 ${String(item.finalMaterialSha256 ?? '(未核)')}${item.rejectionReason === undefined ? '' : ` · 拒绝原因 ${String(item.rejectionReason)}`}`);
        }
    }
    if (action === 'evidence') {
        lines.push('', '每位演员实际收到的最终消息（逐字；不是摘要）：');
        for (const item of evidence) {
            const model = item.model;
            lines.push(`--- ${String(item.actor)} ---`, `子会话：${String(item.childSessionId ?? '(无)')} · 模型：${String(model?.provider)}/${String(model?.model)} · 隔离：${String(item.isolation)} · 请求已核对：${item.requestVerified === true ? '是' : '否'}`, `工具面：${Array.isArray(item.toolNames) ? item.toolNames.map(String).join('、') : '(空)'} · 提示词哈希：${String(item.promptSha256)} · 去除环境消息：${String(item.strippedContexts ?? 0)} · 最终材料哈希：${String(item.finalMaterialSha256 ?? '(未核)')} · 状态：${String(item.status)}`, ...(item.rejectionReason === undefined ? [] : [`拒绝原因：${String(item.rejectionReason)}`]), '===== 最终消息开始 =====', String(item.finalMessage), '===== 最终消息结束 =====');
        }
        if (evidence.length === 0)
            lines.push('本场还没有实际发出过请求。');
        lines.push('读者只看正文；这些是后台证据，不写进试读稿。');
    }
    if (action === 'withdraw')
        lines.push('撤换完成：候选、选用与在途回执全部作废。');
    if (typeof result.requestsSent === 'boolean') {
        lines.push('', result.requestsSent === true ? '本次演员请求：已发出。' : '本次演员请求：未发出。');
    }
    // 仅试读模式追加动作交接短段；旧回包、失败、非 next 或结构异常只省略新增部分，不动旧显示。
    if (stageTrialOnly) {
        let hint;
        try {
            hint = renderActionReceipt(result);
        }
        catch {
            hint = undefined;
        }
        if (hint !== undefined && hint.length > 0)
            lines.push('', hint);
        // 0.2.46：只有本次 next 带合格 actionChoices 才追加“本版可选动作”；旧段逐字保留。
        let choicesHint;
        try {
            choicesHint = renderActionChoices(result);
        }
        catch {
            choicesHint = undefined;
        }
        if (choicesHint !== undefined && choicesHint.length > 0)
            lines.push('', choicesHint);
    }
    return renderLines(lines);
}
function containsStandaloneTerm(text, fragment) {
    let index = text.indexOf(fragment);
    while (index >= 0) {
        const before = index > 0 ? (text[index - 1] ?? '') : '';
        const after = text[index + fragment.length] ?? '';
        const glued = (char) => char.length > 0 && /[\p{L}\p{N}_]/u.test(char);
        if (!glued(before) && !glued(after))
            return true;
        index = text.indexOf(fragment, index + 1);
    }
    return false;
}
/** 一字半句容易与无关动作中文字偶然重合；有两个以上文字/数字的半句按原文整段匹配。 */
function hasLongHalfFragment(fragment) {
    let count = 0;
    for (const char of fragment) {
        if (/[\p{L}\p{N}]/u.test(char))
            count += 1;
        if (count >= 2)
            return true;
    }
    return false;
}
const priorSceneOverlapMessage = '开场材料与本绑定旧版说听重叠，且没有本场新来路：旧闻不能冒充当前感知。position 不要重贴旧片段；本场确实又听见时，请用现有 heard 给出符合现场校验的 recognizedFrom，或对该条 perception 显式 reheard=true 标为本场重听。请修正后重试 open；重听标记只表示本场声明的来路，不证明事情确实发生。';
function trialActorMaterialOf(snapshot, actor) {
    if (!Object.hasOwn(snapshot.actors, actor))
        return undefined;
    return snapshot.actors[actor];
}
/** 旧 heard 片段是否在本人 position 中被明显重贴：长片段按连续包含，短字只在独立成词时命中。 */
function priorScenePositionOverlap(position, oldFragment) {
    if (oldFragment.length === 0)
        return false;
    if (hasLongHalfFragment(oldFragment))
        return position.includes(oldFragment);
    return containsStandaloneTerm(position, oldFragment);
}
/** 当前感知与旧 heard 是否围绕同一片段重叠；短字嵌在较长词里不误伤。 */
function priorScenePerceptionOverlap(claim, oldFragment) {
    if (oldFragment.length === 0)
        return false;
    if (hasLongHalfFragment(oldFragment)) {
        if (claim.includes(oldFragment))
            return true;
        return hasLongHalfFragment(claim) && oldFragment.includes(claim);
    }
    return claim === oldFragment || containsStandaloneTerm(claim, oldFragment);
}
/** 与 openStageScene 的现场认源校验同义：只有 saw/heard、非本人、在场且未被 visibleTo 遮住才算有效新来路。 */
function trialRecognizedFromUsable(participants, holder, channel, recognizedFrom) {
    if (recognizedFrom === undefined || (channel !== 'heard' && channel !== 'saw'))
        return false;
    if (recognizedFrom === holder)
        return false;
    const source = participants.find(participant => participant.holder === recognizedFrom);
    if (source === undefined)
        return false;
    if (source.visibleTo !== undefined && !source.visibleTo.includes(holder))
        return false;
    return true;
}
/**
 * 绑定首拍的开场重放核对：旧 heard 只能作为 priorScene 旧闻，不能无新来路地冒充当前 position/perception。
 * 只有当前 channel=heard 且带有效 recognizedFrom 或 reheard=true，才算“本场又听见一遍”；
 * 无新来路的整句/片段/半句重放、position 重贴，以及用 saw 等其它渠道给旧听闻补新说法一律拒绝。
 * 非法标记仍交给 openStageScene 的既有现场校验报精确参数错误，不在这里抢错。
 */
function trialPriorSceneReplayOverlap(snapshot, participants, perceptions) {
    for (const participant of participants) {
        if (participant.position === undefined)
            continue;
        const material = trialActorMaterialOf(snapshot, participant.holder);
        if (material === undefined)
            continue;
        for (const heard of material.heard) {
            if (priorScenePositionOverlap(participant.position, heard.fragment))
                return true;
        }
    }
    for (const perception of perceptions) {
        const material = trialActorMaterialOf(snapshot, perception.holder);
        if (material === undefined)
            continue;
        for (const heard of material.heard) {
            if (!priorScenePerceptionOverlap(perception.fragment, heard.fragment))
                continue;
            // 本场重新听见：当前必须是 heard，并带有效 recognizedFrom 或显式 reheard=true。
            if (perception.channel === 'heard' && (perception.recognizedFrom !== undefined || perception.reheard === true))
                continue;
            // 非 heard 渠道即使带了看似有效的 recognizedFrom（例如 saw），也不能把旧听闻说成新来路。
            if (perception.channel !== 'heard'
                && trialRecognizedFromUsable(participants, perception.holder, perception.channel, perception.recognizedFrom)) {
                return true;
            }
            // 其余非法标记（如 half_heard 带来源、reheard 用在非 heard）交给既有现场校验拒绝。
            if (perception.recognizedFrom !== undefined || perception.reheard === true)
                continue;
            return true;
        }
    }
    return false;
}
/**
 * 创建演员工具与清理句柄。只有 characterStage 显式开启时才安装。
 * @param options 上下文、演员预设与限额。
 */
export function createActorTool(options) {
    const entries = new Map();
    const trialDesk = options.stageTrialOnly === true && options.trialDesk === true;
    let disposed = false;
    // 读文件期间宿主可切换会话或目录。必须在交出选项、建场和每次派发复核返回时再查。
    function witnessLive(entry, runtime) {
        try {
            return !disposed && !runtime.exec.signal.aborted && runtime.agent.session.id === entry.sessionId
                && runtime.workingDirectory.get(runtime.agent.session) === entry.workspaceKey;
        }
        catch {
            return false;
        }
    }
    // recognizedFrom 仅 stageTrialOnly 支持；未传或空串字段完全省略。
    const recognizedFromArg = (row) => {
        if (options.stageTrialOnly !== true)
            return undefined;
        const value = row.recognizedFrom;
        if (value === undefined || value === '')
            return undefined;
        if (typeof value !== 'string')
            throw new ToolArgsError('recognizedFrom 必须是字符串');
        return value;
    };
    const trialTaskIdArg = (parsedArgs) => {
        if (!Object.hasOwn(parsedArgs, 'trialTaskId'))
            return undefined;
        const value = parsedArgs.trialTaskId;
        // 试读工具的所有动作共用一份 schema。未使用的绑定号可能是精确空串，不能当作真实身份。
        if (value === undefined || (options.stageTrialOnly === true && value === ''))
            return undefined;
        if (typeof value !== 'string' || value.trim().length === 0) {
            throw new ToolArgsError('trialTaskId 必须是非空字符串；不能用空白、首章或普通续写任务号替代绑定号');
        }
        return value;
    };
    const reheardArg = (row) => {
        if (options.stageTrialOnly !== true || !Object.hasOwn(row, 'reheard'))
            return undefined;
        const value = row.reheard;
        if (value === undefined)
            return undefined;
        if (typeof value !== 'boolean')
            throw new ToolArgsError('reheard 必须是布尔值');
        return value;
    };
    const reachArg = (row) => {
        if (options.stageTrialOnly !== true || !Object.hasOwn(row, 'reach'))
            return undefined;
        const value = row.reach;
        if (value === undefined)
            return undefined;
        if (!Array.isArray(value))
            throw new ToolArgsError('reach 必须是数组');
        return value;
    };
    const spokenCutsArg = (row) => {
        if (options.stageTrialOnly !== true || !Object.hasOwn(row, 'spokenCuts'))
            return undefined;
        const value = row.spokenCuts;
        if (value === undefined)
            return undefined;
        if (!Array.isArray(value))
            throw new ToolArgsError('spokenCuts 必须是数组');
        return value.map((item, index) => {
            if (typeof item !== 'object' || item === null || Array.isArray(item)) {
                throw new ToolArgsError(`spokenCuts[${String(index)}] 必须是对象`);
            }
            const cut = item;
            if (Object.keys(cut).length !== 2 || !Object.hasOwn(cut, 'fromCandidateId') || !Object.hasOwn(cut, 'spoken')) {
                throw new ToolArgsError(`spokenCuts[${String(index)}] 必须严格为 fromCandidateId/spoken`);
            }
            return {
                fromCandidateId: requiredString(cut, 'fromCandidateId'),
                spoken: requiredString(cut, 'spoken'),
            };
        });
    };
    const priorHeardNote = '本场有旧闻（priorHeard）会由程序自动投给对应演员；position 只需交代眼下，不要在 position/perceptions 重投。若本场确实又听见同一句，请给 heard 指定在场说话人，或用该条 perception 的 reheard=true 标为本场重听。';
    const priorHeardOverlap = '开场旧闻重叠（可重试歧义）：该人物的选版旧闻（priorHeard）会由程序自动投给本人；position 只需交代眼下，不要在 position/perceptions 重投。请修正后重试 open；若本场确实又听见同一句，请给 heard 指定在场说话人（recognizedFrom），或用该条 perception 的 reheard=true 明确标为本场重听（仍走原有来源校验）。';
    function materialsFor(entry) {
        return {
            async load({ scene, actor }) {
                // 作者单选出的准备件只对本场生效；材料完全来自该准备件，注入材料不能覆盖。
                const witness = entry.scenes.get(scene.sceneId)?.witness;
                if (witness !== undefined)
                    return witness.materials.load({ scene, actor });
                const trialBound = scene.kind === 'stage-trial-bind' || scene.trialBinding !== undefined;
                if (trialBound) {
                    const meta = entry.scenes.get(scene.sceneId);
                    const snapshot = meta?.trial?.snapshot;
                    if (snapshot === undefined) {
                        return { ok: false, code: 'stage_trial_material_unavailable', message: '绑定试读材料已失效或已清理；未读取来源，也未请求演员' };
                    }
                    const material = trialActorMaterialOf(snapshot, actor);
                    if (material === undefined) {
                        return { ok: false, code: 'stage_trial_actor_material_missing', message: '绑定试读没有该人物的材料视图；未请求演员' };
                    }
                    if (material.duplicateHolder) {
                        return { ok: false, code: 'stage_trial_actor_speech_conflict', message: '该人物在旧版同一发言中有重复听闻记录；只停该人本次请求，未交出旧材料' };
                    }
                    // 只读开场时冻结的同一份逐人视图；不按人重新读盘，也不查询正式知识、旧交接或当前写手材料。
                    // priorActions 只从这份已核逐人视图取；无个人项时整字段省略，不能由注入材料补写。
                    const priorActions = material.priorActions === undefined
                        ? undefined
                        : {
                            did: material.priorActions.did.map(item => ({ text: item.text })),
                            saw: material.priorActions.saw.map(item => ({
                                fragment: item.fragment,
                                ...(item.recognizedFrom === undefined ? {} : { recognizedFrom: item.recognizedFrom }),
                            })),
                        };
                    return {
                        ok: true,
                        knowledge: [],
                        relationships: [],
                        priorScene: { said: material.said, heard: material.heard },
                        ...(priorActions === undefined ? {} : { priorActions }),
                    };
                }
                if (!scene.registered)
                    return { ok: true, knowledge: [], relationships: [] };
                const runtime = entry.current;
                if (runtime === undefined)
                    return { ok: false, code: 'material_unavailable', message: '当前没有可用的工具调用上下文' };
                const meta = entry.scenes.get(scene.sceneId);
                const callCtx = await callContext(runtime);
                const service = createService(runtime, options.stageTrialOnly === true);
                const status = await service.status(callCtx, {
                    ...(meta?.projectDir === undefined ? {} : { projectDir: meta.projectDir }),
                    continuationId: scene.continuationId,
                });
                const checked = checkContinuation(status, scene);
                if (checked.ok !== true)
                    return { ok: false, code: checked.code, message: checked.message };
                if (status.ok !== true || status.kind !== 'continuation') {
                    return { ok: false, code: 'material_status_failed', message: '读不到续写任务状态' };
                }
                const projectDir = status.projectDir;
                const prior = options.stageTrialOnly === true
                    ? await service.queryStagePriorHeard(callCtx, { projectDir, continuationId: scene.continuationId, actor })
                    : { ok: true, priorHeard: [] };
                if (prior.ok !== true)
                    return { ok: false, code: prior.code, message: prior.message };
                const priorSaid = options.stageTrialOnly === true
                    ? await service.queryStagePriorSaid(callCtx, { projectDir, continuationId: scene.continuationId, actor })
                    : { ok: true, priorSaid: [] };
                if (priorSaid.ok !== true)
                    return { ok: false, code: priorSaid.code, message: priorSaid.message };
                const knowledge = options.stageTrialOnly === true
                    ? await service.queryActorKnowledge(callCtx, { projectDir, continuationId: scene.continuationId, holder: actor })
                    : await service.queryKnowledge(callCtx, {
                        projectDir, continuationId: scene.continuationId, view: 'character', holder: actor, limit: 30,
                    });
                if (knowledge.ok !== true)
                    return { ok: false, code: knowledge.code, message: knowledge.message };
                const atCut = options.stageTrialOnly === true ? knowledge.atCut : undefined;
                const relationships = options.stageTrialOnly === true
                    ? await service.queryActorRelationships(callCtx, { projectDir, scene, actor })
                    : await service.queryRelationships(callCtx, {
                        projectDir, continuationId: scene.continuationId, view: 'character', holder: actor, limit: 30,
                    });
                if (relationships.ok !== true)
                    return { ok: false, code: relationships.code, message: relationships.message };
                return {
                    ok: true,
                    knowledge: options.stageTrialOnly === true
                        ? mapSelectedActorKnowledge(selectActorKnowledge(knowledge.knowledge, scene, actor))
                        : mapKnowledge(knowledge),
                    relationships: mapRelationships(relationships),
                    ...(atCut === undefined || atCut.length === 0 ? {} : { atCut }),
                    ...(prior.priorHeard.length === 0 ? {} : { priorHeard: prior.priorHeard }),
                    ...(priorSaid.priorSaid.length === 0 ? {} : { priorSaid: priorSaid.priorSaid }),
                };
            },
        };
    }
    async function openBoundTrialScene(runtime, entry, input) {
        const sceneRaw = input.sceneRaw;
        if (typeof sceneRaw !== 'object' || sceneRaw === null || Array.isArray(sceneRaw))
            throw new ToolArgsError('scene 必须是对象');
        const scene = sceneRaw;
        const allowedScene = new Set(['location', 'viewpoint', 'participants', 'perceptions', 'reach', 'unresolved']);
        if (Object.keys(scene).some(key => !allowedScene.has(key))) {
            throw new ToolArgsError('绑定试读首拍只接受原有现场字段；不能自填 priorScene、旧说听、卡、版、哈希或上场来源');
        }
        const allowedParticipant = new Set(['holder', 'feedback', 'position', 'visibleTo']);
        const allowedPerception = new Set(['holder', 'channel', 'fragment', 'basis', 'recognizedFrom', 'reheard']);
        const participants = optionalArray(scene, 'participants').map((item, index) => {
            if (typeof item !== 'object' || item === null || Array.isArray(item))
                throw new ToolArgsError(`participants[${String(index)}] 必须是对象`);
            const row = item;
            if (Object.keys(row).some(key => !allowedParticipant.has(key))) {
                throw new ToolArgsError(`participants[${String(index)}] 只接受 holder/feedback/position/visibleTo；不能夹带旧材料或版本字段`);
            }
            const explicitVisibleTo = Object.hasOwn(row, 'visibleTo') ? row.visibleTo : undefined;
            if (explicitVisibleTo !== undefined) {
                if (!Array.isArray(explicitVisibleTo) || explicitVisibleTo.length > 8
                    || !explicitVisibleTo.every(name => typeof name === 'string' && name.trim().length > 0)) {
                    throw new ToolArgsError('participants[].visibleTo 必须是非空人物姓名数组；空数组表示谁都看不见');
                }
            }
            return {
                holder: requiredString(row, 'holder'),
                feedback: requiredString(row, 'feedback'),
                ...(optionalString(row, 'position') === undefined ? {} : { position: optionalString(row, 'position') }),
                ...(explicitVisibleTo === undefined ? {} : { visibleTo: [...explicitVisibleTo] }),
            };
        });
        if (participants.length === 0 || participants.length > 8) {
            return { action: 'open', ok: false, code: 'stage_scene_invalid', message: '这一拍要有 1–8 位在场人物' };
        }
        const perceptions = optionalArray(scene, 'perceptions').map((item, index) => {
            if (typeof item !== 'object' || item === null || Array.isArray(item))
                throw new ToolArgsError(`perceptions[${String(index)}] 必须是对象`);
            const row = item;
            if (Object.keys(row).some(key => !allowedPerception.has(key))) {
                throw new ToolArgsError(`perceptions[${String(index)}] 只接受 holder/channel/fragment/basis/recognizedFrom/reheard；不能夹带旧材料或版本字段`);
            }
            const recognizedFrom = recognizedFromArg(row);
            const reheard = reheardArg(row);
            return {
                holder: requiredString(row, 'holder'),
                channel: requiredString(row, 'channel'),
                fragment: requiredString(row, 'fragment'),
                basis: requiredString(row, 'basis'),
                ...(recognizedFrom === undefined ? {} : { recognizedFrom }),
                ...(reheard === undefined ? {} : { reheard }),
            };
        });
        const location = requiredString(scene, 'location');
        const viewpoint = optionalString(scene, 'viewpoint');
        const reach = reachArg(scene);
        const unresolved = optionalStringArray(scene, 'unresolved');
        const askMemoryFor = input.askMemoryFor;
        let busyHeld = false;
        try {
            // 新选择入口只允许本场 feedback=now 的明确本人；参数/身份坏不询问、不读盘。
            if (askMemoryFor !== undefined) {
                if (!isCleanActorName(askMemoryFor))
                    return trialWitnessFailure('invalid');
                const target = participants.find(participant => participant.holder === askMemoryFor);
                if (target === undefined || target.feedback !== 'now')
                    return trialWitnessFailure('invalid');
                if (entry.witnessChoiceBusy === true)
                    return trialWitnessFailure('busy');
                if (!witnessLive(entry, runtime))
                    return trialWitnessFailure('stale');
                entry.witnessChoiceBusy = true;
                busyHeld = true;
            }
            const service = createService(runtime, true);
            let callCtx;
            try {
                callCtx = await callContext(runtime);
            }
            catch (error) {
                if (askMemoryFor !== undefined)
                    return trialWitnessFailure(runtime.exec.signal.aborted ? 'stale' : 'read');
                throw error;
            }
            const actors = [...new Set(participants.map(participant => participant.holder))];
            let read;
            try {
                read = await service.readStageTrialSceneSnapshot(callCtx, {
                    ...(input.projectDir === undefined ? {} : { projectDir: input.projectDir }),
                    trialTaskId: input.trialTaskId,
                    actors,
                });
            }
            catch (error) {
                if (askMemoryFor !== undefined)
                    return trialWitnessFailure(runtime.exec.signal.aborted ? 'stale' : 'read');
                throw error;
            }
            if (read.ok !== true)
                return { action: 'open', ...read };
            const snapshot = read.snapshot;
            if (participants.some(participant => trialActorMaterialOf(snapshot, participant.holder) === undefined)) {
                return { action: 'open', ok: false, code: 'stage_trial_material_unavailable', message: '绑定试读没有生成完整的逐人材料视图；未建场、未请求演员' };
            }
            if (trialPriorSceneReplayOverlap(snapshot, participants, perceptions)) {
                return { action: 'open', ok: false, code: 'stage_prior_heard_overlap', message: priorSceneOverlapMessage };
            }
            const identity = {
                kind: 'stage-trial-bind',
                sessionId: runtime.agent.session.id,
                workspaceKey: callCtx.workspace.rootDisplay,
                registered: false,
                opening: false,
                projectId: snapshot.projectId,
                branchId: snapshot.branchId,
                predecessor: {
                    chapterId: snapshot.predecessor.chapterId,
                    revisionId: snapshot.predecessor.revisionId,
                    order: snapshot.predecessor.order,
                },
                trialBinding: {
                    trialTaskId: snapshot.trialTaskId,
                    projectDir: snapshot.projectDir,
                    sourceContinuationId: snapshot.sourceContinuationId,
                    versionId: snapshot.versionId,
                    previewId: snapshot.previewId,
                    draftId: snapshot.draftId,
                    reviewId: snapshot.reviewId,
                    textSha256: snapshot.textSha256,
                },
            };
            const sceneInput = {
                location,
                ...(viewpoint === undefined ? {} : { viewpoint }),
                participants,
                ...(reach === undefined ? {} : { reach }),
                ...(perceptions.length === 0 ? {} : { perceptions: perceptions }),
                ...(unresolved.length === 0 ? {} : { unresolved }),
            };
            if (askMemoryFor !== undefined) {
                if (!witnessLive(entry, runtime) || callCtx.sessionId !== entry.sessionId
                    || callCtx.workspace.rootDisplay !== entry.workspaceKey)
                    return trialWitnessFailure('stale');
                // 生产候选只能来自主控当前调用上下文；缺服务不建场、不问作者、不请求演员。
                const questions = options.ctx.get('userQuestions');
                if (questions === undefined || typeof questions.ask !== 'function')
                    return trialWitnessFailure('read');
                // 预验只用原 openStageScene 生成临时 probe 场景，不在 entry.stage 建场。
                const probeOpened = openStageScene({ ...identity, sceneId: WITNESS_PROBE_SCENE_ID }, sceneInput, new Date().toISOString());
                if (probeOpened.ok !== true)
                    return trialWitnessFailure('invalid');
                // C 在准备每个候选时还会读一次快照。只比场景身份不够：同卡的说听、动作或标注也会变。
                // 不替换 C 的准备件；把其可接受的所有读数都约束在本次首读快照上。
                const pinned = {
                    async readStageTrialSceneSnapshot(ctx, request) {
                        const next = await service.readStageTrialSceneSnapshot(ctx, request);
                        if (!next.ok || sameStageTrialSceneSnapshot(snapshot, next.snapshot))
                            return next;
                        return { ok: false, code: 'stage_trial_bind_stale', message: '本次开场的依据已变化' };
                    },
                    recheckStageTrialSceneSnapshot: service.recheckStageTrialSceneSnapshot.bind(service),
                    queryActorKnowledge: service.queryActorKnowledge.bind(service),
                };
                let choiceStale = false;
                const guardedQuestions = {
                    async ask(request) {
                        if (witnessLive(entry, runtime)) {
                            const current = await service.recheckStageTrialSceneSnapshot(callCtx, { expected: snapshot });
                            if (current.ok && witnessLive(entry, runtime))
                                return questions.ask(request);
                        }
                        choiceStale = true;
                        return { answers: [] };
                    },
                };
                let chosen;
                try {
                    chosen = await chooseTrialWitness({ service: pinned, hasher: desktopHasher(), questions: guardedQuestions, agent: runtime.agent, signal: runtime.exec.signal }, callCtx, { scene: probeOpened.scene, actor: askMemoryFor });
                }
                catch {
                    return trialWitnessFailure('read');
                }
                if (choiceStale)
                    return trialWitnessFailure('stale');
                if (typeof chosen !== 'object' || chosen === null || Array.isArray(chosen))
                    return trialWitnessFailure('read');
                const chosenRecord = chosen;
                if (chosenRecord.ok !== true) {
                    const code = chosenRecord.code;
                    return trialWitnessFailure(code === 'invalid' || code === 'none' || code === 'declined'
                        || code === 'stale' || code === 'read' ? code : 'read');
                }
                const preparedValue = chosenRecord.prepared;
                if (typeof preparedValue !== 'object' || preparedValue === null || Array.isArray(preparedValue)) {
                    return trialWitnessFailure('read');
                }
                const prepared = preparedValue;
                if (prepared.ok !== true || typeof prepared.materials?.load !== 'function'
                    || typeof prepared.verifyScene !== 'function' || !sameWitnessIdentity(prepared.identity, identity)) {
                    return trialWitnessFailure('stale');
                }
                if (runtime.exec.signal.aborted || disposed)
                    return trialWitnessFailure('stale');
                // 作者答后复核当前会话/工作区与首读快照/选中版；只按当次调用固定新 ctx。
                let afterCtx;
                try {
                    afterCtx = await callContext(runtime);
                }
                catch {
                    return trialWitnessFailure(runtime.exec.signal.aborted ? 'stale' : 'read');
                }
                if (afterCtx.sessionId !== callCtx.sessionId
                    || afterCtx.workspace.rootDisplay !== callCtx.workspace.rootDisplay) {
                    return trialWitnessFailure('stale');
                }
                if (runtime.exec.signal.aborted || disposed)
                    return trialWitnessFailure('stale');
                let verified;
                try {
                    verified = await prepared.verifyScene(probeOpened.scene, afterCtx);
                }
                catch {
                    verified = undefined;
                }
                if (typeof verified !== 'object' || verified === null || verified.ok !== true) {
                    return trialWitnessFailure('stale');
                }
                if (!witnessLive(entry, runtime))
                    return trialWitnessFailure('stale');
                const opened = entry.stage.open(identity, sceneInput);
                if (opened.ok === true) {
                    // 准备件只随实际 sceneId 存内存；后续材料/复核只对这个场生效。
                    entry.scenes.set(opened.scene.sceneId, {
                        projectDir: snapshot.projectDir,
                        trial: { snapshot, projectDir: snapshot.projectDir },
                        witness: prepared,
                    });
                    const mark = trialInflightMarkOf(snapshot.trialInflight);
                    if (mark !== undefined)
                        return { ...opened, trialInflight: mark };
                }
                return opened;
            }
            const opened = entry.stage.open(identity, sceneInput);
            if (opened.ok === true) {
                entry.scenes.set(opened.scene.sceneId, {
                    projectDir: snapshot.projectDir,
                    trial: { snapshot, projectDir: snapshot.projectDir },
                });
                // 仅成功建场后把选中审核的在途原文作为本次主笔返回的独立顶层字段；不写进 scene/trialBinding，失败不返回。
                const mark = trialInflightMarkOf(snapshot.trialInflight);
                if (mark !== undefined)
                    return { ...opened, trialInflight: mark };
            }
            return opened;
        }
        finally {
            // 同一会话/工作区只允许一个在途问答；无论成功、失败或抛错都释放。
            if (busyHeld)
                entry.witnessChoiceBusy = false;
        }
    }
    async function verifyOpeningTarget(service, callCtx, projectDir) {
        let status;
        try {
            status = await service.status(callCtx, projectDir === undefined ? {} : { projectDir });
        }
        catch (error) {
            return { ok: false, code: 'stage_opening_unverified', message: `无法核实这个目录是不是未登记新作：${error instanceof Error ? error.message : String(error)}` };
        }
        if (status.ok === true) {
            return {
                ok: false, code: 'stage_opening_project_registered',
                message: '这个目录已经登记作品；临时首章身份不能代替已有接点，请先用 writing_begin 取得真实续写任务',
            };
        }
        if (status.code !== 'project_not_initialized') {
            return { ok: false, code: 'stage_opening_unverified', message: `无法确认这个目录是未登记新作：${status.message}` };
        }
        const dir = projectDir ?? '.';
        let stat;
        try {
            stat = await callCtx.workspace.stat(dir);
        }
        catch (error) {
            return { ok: false, code: 'stage_opening_unverified', message: `无法核实目录：${error instanceof Error ? error.message : String(error)}` };
        }
        if (stat.ok !== true)
            return { ok: false, code: 'stage_opening_unverified', message: `无法核实目录：${stat.message}` };
        if (!stat.exists)
            return { ok: false, code: 'stage_opening_project_invalid', message: `目录不存在：${dir}` };
        if (stat.kind !== 'directory')
            return { ok: false, code: 'stage_opening_project_invalid', message: `不是目录：${dir}` };
        return { ok: true };
    }
    async function verifySceneFor(entry, scene) {
        const meta = entry.scenes.get(scene.sceneId);
        const runtime = meta?.witnessDispatch ?? entry.current;
        if (runtime === undefined)
            return { ok: false, code: 'stage_runtime_unavailable', message: '当前没有可用的工具调用上下文' };
        let callCtx;
        try {
            callCtx = await callContext(runtime);
        }
        catch (error) {
            if (meta?.witness === undefined)
                throw error;
            entry.scenes.delete(scene.sceneId);
            return { ok: false, code: 'trial_witness_stale', message: '当前试演上下文无法复核；本场失效' };
        }
        const trialBound = scene.kind === 'stage-trial-bind' || scene.trialBinding !== undefined;
        if (callCtx.workspace.rootDisplay !== scene.workspaceKey) {
            if (trialBound || meta?.witness !== undefined)
                entry.scenes.delete(scene.sceneId);
            return { ok: false, code: 'stage_workspace_changed', message: '会话已换到别的工作区；旧场景与候选不再有效' };
        }
        if (meta?.witness !== undefined) {
            // 作者选择场只走该场准备件的复核；用当次 dispatch 的 callCtx 固定新读取端口，不复用旧 open 信号。
            let verified;
            try {
                if (witnessLive(entry, runtime))
                    verified = await meta.witness.verifyScene(scene, callCtx);
            }
            catch {
                verified = undefined;
            }
            if (!witnessLive(entry, runtime) || entry.scenes.get(scene.sceneId) !== meta
                || typeof verified !== 'object' || verified === null || verified.ok !== true) {
                entry.scenes.delete(scene.sceneId);
                return { ok: false, code: 'trial_witness_stale', message: '作者选择或试演依据已变化；本场失效，未继续投递' };
            }
            return { ok: true };
        }
        const service = createService(runtime, options.stageTrialOnly === true);
        if (trialBound) {
            const trialMeta = meta?.trial;
            if (trialMeta === undefined) {
                return { ok: false, code: 'stage_trial_material_unavailable', message: '绑定试读场景材料已失效或已清理；旧场不继续，不退回普通路径' };
            }
            const rechecked = await service.recheckStageTrialSceneSnapshot(callCtx, {
                projectDir: trialMeta.projectDir,
                expected: trialMeta.snapshot,
            });
            if (rechecked.ok !== true) {
                // 失效即清掉本场逐人材料；旧候选、旧请求一律不再交出。
                entry.scenes.delete(scene.sceneId);
                return { ok: false, code: rechecked.code, message: rechecked.message };
            }
            return { ok: true };
        }
        if (!scene.registered)
            return verifyOpeningTarget(service, callCtx, meta?.projectDir);
        const status = await service.status(callCtx, {
            ...(meta?.projectDir === undefined ? {} : { projectDir: meta.projectDir }),
            continuationId: scene.continuationId,
        });
        const checked = checkContinuation(status, scene);
        if (checked.ok !== true)
            return checked;
        if (options.stageTrialOnly === true) {
            const handoff = await service.verifyStageHandoff(callCtx, {
                ...(meta?.projectDir === undefined ? {} : { projectDir: meta.projectDir }),
                continuationId: scene.continuationId,
            });
            if (handoff.ok !== true)
                return handoff;
        }
        return checked;
    }
    function workspaceRootFor(runtime) {
        return runtime.workingDirectory.get(runtime.agent.session) || runtime.agent.session.header?.cwd || '';
    }
    /**
     * 动作取舍作用域：只给已登记、非首章、非绑定试读的普通续写场；项目目录取本场开场时
     * 已核并缓存的正规路径，不用本次调用的可变 args 替代。
     */
    function actionScopeFor(entry, scene) {
        if (!scene.registered || scene.opening || scene.withdrawn)
            return undefined;
        if (scene.kind !== undefined || scene.trialBinding !== undefined)
            return undefined;
        const projectDir = entry.scenes.get(scene.sceneId)?.projectDir;
        if (projectDir === undefined)
            return undefined;
        if (scene.projectId === undefined || scene.branchId === undefined || scene.continuationId === undefined
            || scene.predecessor === undefined)
            return undefined;
        return {
            workspaceKey: scene.workspaceKey,
            sessionId: scene.sessionId,
            projectId: scene.projectId,
            branchId: scene.branchId,
            continuationId: scene.continuationId,
            predecessor: {
                chapterId: scene.predecessor.chapterId,
                revisionId: scene.predecessor.revisionId,
                order: scene.predecessor.order,
            },
            projectDir,
        };
    }
    function entryFor(runtime) {
        const sessionId = runtime.agent.session.id;
        const key = `${sessionId}\u0000${workspaceRootFor(runtime)}`;
        const existing = entries.get(key);
        if (existing !== undefined) {
            existing.current = runtime;
            return existing;
        }
        // 先建可变对象，再让它自己的端口与复核对“当前调用”取值；不能复制后再改副本。
        const entry = {
            sessionId,
            stage: undefined,
            workspaceKey: workspaceRootFor(runtime),
            current: runtime,
            scenes: new Map(),
        };
        const native = options.createRuntime === undefined
            ? createNativeActorRuntime({
                ctx: options.ctx,
                agent: runtime.agent,
                actorPreset: options.actorPreset,
                ensurePreset: options.ensurePreset,
                timeoutMs: options.timeoutMs,
                ...(options.stageTrialOnly === true ? { actorBoundary: STAGE_ACTOR_BOUNDARY, actorOutputSchema: STAGE_ACTOR_OUTPUT_SCHEMA } : {}),
            })
            : options.createRuntime({
                ctx: options.ctx,
                agent: runtime.agent,
                actorPreset: options.actorPreset,
                ensurePreset: options.ensurePreset,
                timeoutMs: options.timeoutMs,
                ...(options.stageTrialOnly === true ? { actorBoundary: STAGE_ACTOR_BOUNDARY, actorOutputSchema: STAGE_ACTOR_OUTPUT_SCHEMA } : {}),
            });
        const baseMaterials = materialsFor(entry);
        const injectedMaterials = options.materials;
        const materials = injectedMaterials === undefined ? baseMaterials : {
            async load(input) {
                const witness = entry.scenes.get(input.scene.sceneId)?.witness;
                // 作者单选场完全走该场准备件，注入材料不能补写、替换或伪装旧经历。
                if (witness !== undefined)
                    return witness.materials.load(input);
                const trialBound = input.scene.kind === 'stage-trial-bind' || input.scene.trialBinding !== undefined;
                // 普通场保留测试夹具的完整替换语义；绑定场旧说听只能来自开场快照，注入材料只补 knowledge/relationships/atCut。
                if (!trialBound)
                    return injectedMaterials.load(input);
                const base = await baseMaterials.load(input);
                if (!base.ok)
                    return base;
                const injected = await injectedMaterials.load(input);
                if (!injected.ok)
                    return injected;
                return {
                    ok: true,
                    knowledge: injected.knowledge,
                    relationships: injected.relationships,
                    ...(injected.atCut === undefined ? {} : { atCut: injected.atCut }),
                    ...(base.priorScene === undefined ? {} : { priorScene: base.priorScene }),
                    // 注入材料只能补 knowledge/relationships/atCut；仅绑定快照能提供 priorActions，不能被注入覆盖、伪装或删除。
                    ...(base.priorActions === undefined ? {} : { priorActions: base.priorActions }),
                };
            },
        };
        const deps = {
            runtime: native,
            materials,
            now: () => new Date().toISOString(),
            maxConcurrent: options.maxConcurrent,
            timeoutMs: options.timeoutMs,
            maxBeats: options.maxBeats,
            verifyScene: scene => verifySceneFor(entry, scene),
            allowActionText: options.stageTrialOnly === true,
            ...(options.stageTrialOnly === true ? { stageActionReceipt: true } : {}),
            ...(options.stageTrialOnly === true && options.speechEvidence !== undefined ? { speechEvidence: options.speechEvidence } : {}),
            ...(options.stageTrialOnly === true && options.actionEvidence !== undefined
                ? { actionEvidence: options.actionEvidence, actionScopeOf: (scene) => actionScopeFor(entry, scene) }
                : {}),
        };
        entry.stage = new ActorStage(deps);
        entries.set(key, entry);
        return entry;
    }
    const baseActorToolDescription = '按需唤醒独立人物演员（需预设显式开启；默认不可用）。open 冻结本拍地点、在场者与逐人可感知片段；visibleTo 表示哪些其他在场者能察觉此人（不是此人看见谁），省略=默认可察觉、显式空数组=没人能察觉；把本人写进来只去掉这条冗余自指，不会扩大别人的可见范围。每拍最多唤醒人数以 open 返回的 limits.maxConcurrent 为准，超过会明确拒绝，不会悄悄删人。dispatch 只唤醒 feedback=now 的人，每人单独一次隔离子会话，交回一项发言/动作/另一种走法/沉默；select 由主写手选用，privateNote 只给写手；next 只把已选用且本人确实可感知的连续片段投给下一拍；withdraw 撤换整场。候选不是已发生，不写正文、审核、采用或正式索引。失败、超时、取消与沉默分开记录。跨会话续写接上一刻时：前文已写明的本人刚说/做过什么，可在现有 position 中按实交代；不要把已经答过的旧话当新问题。不要从前章自动猜事实，也不要把全文塞给角色。';
    const stageActorToolDescription = options.stageTrialOnly === true
        ? baseActorToolDescription + ' 可以把有据、本人能感到的身体、心情、当下牵挂留在本人处境，发生变化后照眼下，不要编旁人心事或指定台词。同一拍可主动插话、先动手、旁听、继续手头事或不理；speak 可用可选 actionText 同刻做本人外显动作。next 的 spokenCuts 只是试演中的发言截断可能，实际是否停下由所取版本决定，不能把完整候选当成已经说完；open.scene.reach 是仅开场使用的有向物理上限，不发给演员、不按表广播。select/next 结果若带 speechRef，是主写手可用的本场说听短引用；只能在 writing_draft 的 speechRetentions 里选择本版关系，不能自填说者、听者、台词、裁切或哈希。next 结果若带 actionChoices，是主写手可在同稿 writing_review.actionRetentions 里按引用选择的动作与已核所见；引用只给主写手，不投给演员，不代表动作完成、入稿或人物记得。仅本模式的 open 另可传 trialTaskId 打开绑定试读首拍：只读取该绑定选中版按人投递的旧说听与主笔保留的本人动作/所见，与 opening、continuationId 互斥；本场只出一拍候选，select/next/evidence 明确拒绝，不产生 speechRef，也不回传旧材料或完整请求。'
        : baseActorToolDescription;
    const actorToolDescription = trialDesk
        ? stageActorToolDescription + ' 双开时绑定试读 open 另可传 askMemoryFor（本场 feedback:now 的精确一位人物）：由宿主作者从本人可核经历中单选一条，仅本次试演投给本人；不填或空串与原行为完全相同；不能自填知识编号、原文、选择索引或确认字段。'
        : stageActorToolDescription;
    const tool = {
        name: 'writing_actor_stage',
        description: actorToolDescription,
        parameters: {
            type: 'object',
            additionalProperties: false,
            required: ['action'],
            properties: {
                action: { type: 'string', enum: [...ACTIONS] },
                continuationId: { type: 'string', description: 'open：已登记作品用本次 writing_begin 的续写任务；不能填试读绑定任务号' },
                opening: { type: 'boolean', description: 'open：未登记首章传 true，使用独立临时身份；不能伪造已登记前章' },
                ...(options.stageTrialOnly === true ? {
                    trialTaskId: {
                        type: 'string',
                        description: '仅 open：已绑定试读底稿的任务号（trialbind-…）；只读取该绑定选中版按人投递的旧说听与主笔保留的本人动作/所见，与 opening、continuationId 互斥。不能自填 priorScene、priorActions、旧说听、卡、版、哈希或上场来源。',
                    },
                } : {}),
                ...(trialDesk ? {
                    askMemoryFor: {
                        type: 'string',
                        description: '仅双开的绑定试读 open：本场 feedback=now 的精确一位人物。由宿主作者从本人可核经历中单选一条，仅本次试演给本人；不填或空串保持原行为；不能填知识编号、原文、选择索引或确认字段。',
                    },
                } : {}),
                projectDir: { type: 'string', description: '可选：作品目录；默认会话工作区' },
                scene: {
                    type: 'object',
                    additionalProperties: false,
                    required: ['location', 'participants'],
                    properties: {
                        location: { type: 'string', description: '这一拍的地点' },
                        viewpoint: { type: 'string', description: '可选：叙述视角' },
                        participants: {
                            type: 'array',
                            items: {
                                type: 'object', additionalProperties: false, required: ['holder', 'feedback'],
                                properties: {
                                    holder: { type: 'string' },
                                    feedback: { type: 'string', enum: ['now', 'later', 'none'], description: 'now=这一拍要独立反应；later=在场且之后才反应；none=只在场' },
                                    position: { type: 'string', description: '本人当场的位置或正在做的事（可见事实，不是写手打算）' },
                                    visibleTo: { type: 'array', items: { type: 'string' }, description: '这个人的可察觉范围：哪些其他在场者能看见/听见此人（不是此人看见谁）。省略=在场者默认都能察觉；显式空数组=没人能察觉；把本人写进来会被当作冗余自指忽略（[本人] 等同 []），不会扩大别人的范围。名单外、重复或坏格式仍拒绝。' },
                                },
                            },
                        },
                        ...(options.stageTrialOnly === true ? {
                            reach: {
                                type: 'array', maxItems: 56,
                                description: '仅 open：本场有向物理上限白名单，每行明确发出者到接收者能否被看见/听见。缺省或 [] 沿用旧协议；有表时未列出的方向不能直接视听。表不发给演员，也不按表广播。',
                                items: {
                                    type: 'object', additionalProperties: false, required: ['from', 'to', 'sight', 'hearing'],
                                    properties: {
                                        from: { type: 'string', description: '发出者/被察觉者，必须在本场' },
                                        to: { type: 'string', description: '接收者，必须在本场且不同于 from' },
                                        sight: { type: 'boolean', description: '接收者能否直接看见发出者' },
                                        hearing: { type: 'string', enum: ['none', 'partial', 'clear'], description: '接收者能否听到发出者：none 不可闻；partial 只可闻非空真片段；clear 可闻整句' },
                                    },
                                },
                            },
                        } : {}),
                        perceptions: {
                            type: 'array',
                            items: {
                                type: 'object', additionalProperties: false, required: ['holder', 'channel', 'fragment', 'basis'],
                                properties: {
                                    holder: { type: 'string' },
                                    channel: { type: 'string', enum: ['saw', 'heard', 'half_heard', 'told', 'inferred'] },
                                    fragment: { type: 'string', description: '本人实际接触到的连续片段；只听见半句就只给半句' },
                                    basis: { type: 'string', description: '本人为什么能感知到' },
                                    ...(options.stageTrialOnly === true ? {
                                        recognizedFrom: { type: 'string', description: '明确当面认得谁在说/做时填本人认出的在场者；认不出就留空，basis 不传给演员。' },
                                        reheard: { type: 'boolean', description: '仅 open：本场确实又听见与本人旧闻相同的原话、来源不明时传 true，标为本场重听；默认不传/false。有在场说话人时按 heard 给 recognizedFrom，仍走原来源校验。' },
                                    } : {}),
                                },
                            },
                        },
                        unresolved: { type: 'array', items: { type: 'string' }, description: '主写手仍未决的事；只留写手一侧' },
                    },
                },
                sceneId: { type: 'string', description: 'open 返回的场景 ID' },
                wake: { type: 'array', items: { type: 'string' }, description: '可选：本拍只唤醒这些人；不能超过 open 返回的 limits.maxConcurrent，超过会拒绝，不会自动删人' },
                candidateIds: { type: 'array', items: { type: 'string' }, description: 'select：本拍候选 ID' },
                views: {
                    type: 'array',
                    description: 'next：只转送已选用、本人确实可感知的片段',
                    items: {
                        type: 'object', additionalProperties: false, required: ['fromCandidateId', 'toHolder', 'fragment', 'basis'],
                        properties: {
                            fromCandidateId: { type: 'string' },
                            toHolder: { type: 'string', description: '实际听到/看见的人' },
                            fragment: { type: 'string', description: '这条候选里的连续片段' },
                            basis: { type: 'string', description: '为什么本人能感知到' },
                            channel: { type: 'string', enum: ['saw', 'heard', 'half_heard', 'told', 'inferred'] },
                            ...(options.stageTrialOnly === true ? {
                                recognizedFrom: { type: 'string', description: '明确当面认得谁在说/做时填本人认出的在场者；认不出就留空，basis 不传给演员。' },
                            } : {}),
                        },
                    },
                },
                ...(options.stageTrialOnly === true ? {
                    spokenCuts: {
                        type: 'array', maxItems: 8,
                        description: '仅 next：本人真正没说完时的发言裁切；可选，空或缺省不裁。只限本拍已选用且实际转送的 speak 发言；spoken 必须是该发言的非空逐字严格前缀，不是视图片段。所有接收者与本人后续 ownOutward 都以该前缀为界。',
                        items: {
                            type: 'object', additionalProperties: false, required: ['fromCandidateId', 'spoken'],
                            properties: {
                                fromCandidateId: { type: 'string', description: '本拍已选用的候选' },
                                spoken: { type: 'string', description: '本人实际说出口的非空严格前缀；未说的尾巴不能透传' },
                            },
                        },
                    },
                } : {}),
            },
        },
        output: {
            schema: { type: 'object', additionalProperties: true },
            render: (_args, value) => renderActorStage(value, options.stageTrialOnly === true),
        },
        async execute(args, exec) {
            const parsed = argsRecord(args);
            const action = requiredString(parsed, 'action');
            if (!ACTIONS.includes(action))
                throw new ToolArgsError('action 必须是 open/dispatch/select/next/withdraw/evidence');
            const hasAskMemoryFor = Object.hasOwn(parsed, 'askMemoryFor');
            if (!trialDesk && hasAskMemoryFor) {
                // 关闭时 schema 无此字段；执行层出现（包括空串）也先明确拒绝，不落入旧模式。
                throw new ToolArgsError('askMemoryFor 只在本模式双开时可用；当前没有作者单选经历入口');
            }
            const trialTaskId = trialTaskIdArg(parsed);
            if (trialTaskId !== undefined && action !== 'open') {
                throw new ToolArgsError('trialTaskId 只能用于 open；其他动作不能带绑定试读参数');
            }
            if (trialTaskId !== undefined && options.stageTrialOnly !== true) {
                throw new ToolArgsError('只有 stage 试读的 open 支持 trialTaskId；普通模式没有绑定试读首拍入口');
            }
            let askMemoryFor;
            if (trialDesk && hasAskMemoryFor) {
                const rawAsk = parsed.askMemoryFor;
                if (rawAsk === '') {
                    // 双开下精确空串与原先完全相同：不读知识、不问作者、不新增消息字段。
                    askMemoryFor = undefined;
                }
                else if (typeof rawAsk !== 'string') {
                    throw new ToolArgsError('askMemoryFor 必须是本场 feedback=now 的一位人物名；不能填知识编号、原文、选择索引或确认字段');
                }
                else {
                    askMemoryFor = rawAsk;
                }
            }
            if (askMemoryFor !== undefined) {
                if (action !== 'open')
                    throw new ToolArgsError('askMemoryFor 只能用于绑定试读 open；其他动作不能带作者选择请求');
                if (trialTaskId === undefined)
                    throw new ToolArgsError('askMemoryFor 只能用于绑定试读 open；不能用于普通续写或首章');
                // 请求本人材料时不能把畸形身份参数折叠为根目录、空身份或未请求首章。
                const dir = parsed.projectDir;
                if (!STAGE_TRIAL_BIND_ID_PATTERN.test(trialTaskId)
                    || (Object.hasOwn(parsed, 'opening') && parsed.opening !== false)
                    || (Object.hasOwn(parsed, 'continuationId') && parsed.continuationId !== '')
                    || (Object.hasOwn(parsed, 'projectDir') && (typeof dir !== 'string' || !normalizeProjectDir(dir).ok))) {
                    return toJson(trialWitnessFailure('invalid'));
                }
            }
            const runtime = requireRuntime(options.ctx, exec);
            const entry = entryFor(runtime);
            if (action === 'open') {
                const continuationId = optionalString(parsed, 'continuationId');
                const projectDir = optionalString(parsed, 'projectDir');
                const opening = parsed.opening === true;
                if (trialTaskId !== undefined) {
                    if (opening || continuationId !== undefined) {
                        throw new ToolArgsError('trialTaskId 与 opening、continuationId 只能三选一；绑定试读首拍不能伪造首章或普通续写接点');
                    }
                    const allowedTop = new Set(['action', 'trialTaskId', 'projectDir', 'scene', 'opening', 'continuationId', 'askMemoryFor']);
                    // 完整形参调用会补齐其他动作的空槽。只认已声明字段的空值，不能泛化为忽略任意空字段。
                    const emptyLists = new Set(['wake', 'candidateIds', 'views', 'spokenCuts']);
                    if (Object.entries(parsed).some(([key, value]) => {
                        if (allowedTop.has(key))
                            return false;
                        if (key === 'sceneId')
                            return value !== '';
                        return !emptyLists.has(key) || !Array.isArray(value) || value.length !== 0;
                    })) {
                        throw new ToolArgsError('绑定试读首拍 open 只接受 trialTaskId、projectDir 与原有 scene；不能自填 priorScene、旧说听、卡、版、哈希或上场来源');
                    }
                    if (trialTaskId.length > 200)
                        throw new ToolArgsError('trialTaskId 过长');
                    try {
                        return toJson(await openBoundTrialScene(runtime, entry, {
                            trialTaskId,
                            ...(projectDir === undefined ? {} : { projectDir }),
                            sceneRaw: parsed.scene,
                            ...(askMemoryFor === undefined ? {} : { askMemoryFor }),
                        }));
                    }
                    catch (error) {
                        if (error instanceof ToolArgsError)
                            throw error;
                        // 读取绑定/来源或建场时的底层异常不外泄路径与堆栈；安全失败且不建场。
                        return toJson({
                            action: 'open', ok: false, code: 'stage_trial_bind_io',
                            message: '读取绑定试读场景失败；未建场、未请求演员',
                        });
                    }
                }
                if (continuationId === undefined && !opening) {
                    throw new ToolArgsError('已登记作品要传 continuationId；未登记首章传 opening:true');
                }
                if (continuationId !== undefined && opening)
                    throw new ToolArgsError('opening 与 continuationId 只能二选一');
                const service = createService(runtime, options.stageTrialOnly === true);
                const callCtx = await callContext(runtime);
                if (continuationId !== undefined) {
                    const bindGuard = await service.stageTrialBindActorGuard(callCtx, {
                        ...(projectDir === undefined ? {} : { projectDir }),
                        continuationId,
                    });
                    if (bindGuard !== null)
                        return toJson({ action: 'open', ...bindGuard });
                }
                let identity;
                let sceneProjectDir = projectDir;
                if (continuationId !== undefined) {
                    const status = await service.status(callCtx, {
                        ...(projectDir === undefined ? {} : { projectDir }), continuationId,
                    });
                    if (status.ok !== true)
                        throw new ToolArgsError(`读不到这个续写任务：${status.message}`);
                    const checked = checkContinuation(status, { continuationId });
                    if (checked.ok !== true)
                        throw new ToolArgsError(checked.message);
                    if (status.ok !== true || status.kind !== 'continuation')
                        throw new ToolArgsError('不是续写任务状态');
                    // 本场动作引用的作用域用本次已核的正规项目目录，之后不随当次 args 改变。
                    sceneProjectDir = status.projectDir;
                    if (options.stageTrialOnly === true) {
                        const handoff = await service.verifyStageHandoff(callCtx, {
                            ...(projectDir === undefined ? {} : { projectDir }),
                            continuationId,
                        });
                        if (handoff.ok !== true)
                            return toJson({ action: 'open', ...handoff });
                    }
                    identity = {
                        sessionId: runtime.agent.session.id,
                        workspaceKey: callCtx.workspace.rootDisplay,
                        registered: true,
                        opening: false,
                        projectId: status.continuation.projectId,
                        branchId: status.continuation.branchId,
                        continuationId,
                        predecessor: {
                            chapterId: status.continuation.predecessor.chapterId,
                            revisionId: status.continuation.predecessor.revisionId,
                            order: status.continuation.predecessor.order,
                        },
                    };
                }
                else {
                    const openingCheck = await verifyOpeningTarget(service, callCtx, projectDir);
                    if (!openingCheck.ok)
                        return toJson({ action: 'open', ...openingCheck });
                    identity = {
                        sessionId: runtime.agent.session.id,
                        workspaceKey: callCtx.workspace.rootDisplay,
                        registered: false,
                        opening: true,
                    };
                }
                const sceneRaw = parsed.scene;
                if (typeof sceneRaw !== 'object' || sceneRaw === null || Array.isArray(sceneRaw))
                    throw new ToolArgsError('scene 必须是对象');
                const scene = sceneRaw;
                const participants = optionalArray(scene, 'participants').map((item, index) => {
                    if (typeof item !== 'object' || item === null || Array.isArray(item))
                        throw new ToolArgsError(`participants[${String(index)}] 必须是对象`);
                    const row = item;
                    const explicitVisibleTo = Object.hasOwn(row, 'visibleTo') ? row.visibleTo : undefined;
                    if (explicitVisibleTo !== undefined) {
                        if (!Array.isArray(explicitVisibleTo) || explicitVisibleTo.length > 8
                            || !explicitVisibleTo.every(name => typeof name === 'string' && name.trim().length > 0)) {
                            throw new ToolArgsError('participants[].visibleTo 必须是非空人物姓名数组；空数组表示谁都看不见');
                        }
                    }
                    return {
                        holder: requiredString(row, 'holder'),
                        feedback: requiredString(row, 'feedback'),
                        ...(optionalString(row, 'position') === undefined ? {} : { position: optionalString(row, 'position') }),
                        ...(explicitVisibleTo === undefined ? {} : { visibleTo: [...explicitVisibleTo] }),
                    };
                });
                const perceptions = optionalArray(scene, 'perceptions').map((item, index) => {
                    if (typeof item !== 'object' || item === null || Array.isArray(item))
                        throw new ToolArgsError(`perceptions[${String(index)}] 必须是对象`);
                    const row = item;
                    const recognizedFrom = recognizedFromArg(row);
                    const reheard = reheardArg(row);
                    return {
                        holder: requiredString(row, 'holder'),
                        channel: requiredString(row, 'channel'),
                        fragment: requiredString(row, 'fragment'),
                        basis: requiredString(row, 'basis'),
                        ...(recognizedFrom === undefined ? {} : { recognizedFrom }),
                        ...(reheard === undefined ? {} : { reheard }),
                    };
                });
                const reach = reachArg(scene);
                const priorByHolder = new Map();
                if (options.stageTrialOnly === true && continuationId !== undefined) {
                    for (const participant of participants) {
                        const prior = await service.queryStagePriorHeard(callCtx, {
                            ...(projectDir === undefined ? {} : { projectDir }),
                            continuationId,
                            actor: participant.holder,
                        });
                        if (prior.ok !== true)
                            return toJson({ action: 'open', ...prior });
                        if (prior.priorHeard.some(item => item.channel === 'half_heard'
                            && participant.position !== undefined
                            && (hasLongHalfFragment(item.fragment)
                                ? participant.position.includes(item.fragment)
                                : containsStandaloneTerm(participant.position, item.fragment)))) {
                            return toJson({ action: 'open', ok: false, code: 'stage_prior_heard_overlap', message: priorHeardOverlap });
                        }
                        if (prior.priorHeard.length > 0)
                            priorByHolder.set(participant.holder, prior.priorHeard);
                    }
                    for (const perception of perceptions) {
                        const prior = priorByHolder.get(perception.holder);
                        if (prior === undefined)
                            continue;
                        // 原有完整旧闻沿用相等判定；半句按长度和渠道比对，尾巴只按同事件完整 heard 可核对的未见片段检查。
                        const overlaps = prior.some(item => {
                            if (item.channel !== 'half_heard') {
                                return perception.channel === 'heard' && perception.fragment === item.fragment;
                            }
                            const long = hasLongHalfFragment(item.fragment);
                            const halfHit = perception.channel === 'saw'
                                ? long && perception.fragment.includes(item.fragment)
                                : perception.channel === 'heard' || perception.channel === 'half_heard'
                                    ? perception.fragment.includes(item.fragment)
                                    : long
                                        ? perception.fragment.includes(item.fragment)
                                        : perception.fragment === item.fragment;
                            const tailHit = stageHandoffUnseenParts(item).some(part => perception.fragment.includes(part));
                            return halfHit || tailHit;
                        });
                        if (!overlaps)
                            continue;
                        // 本场真正重新听清：继续由 open 校验当场来源和重听标记，旧条目不动。
                        if (perception.channel === 'heard' && (perception.recognizedFrom !== undefined || perception.reheard === true))
                            continue;
                        return toJson({ action: 'open', ok: false, code: 'stage_prior_heard_overlap', message: priorHeardOverlap });
                    }
                }
                const opened = entry.stage.open(identity, {
                    location: requiredString(scene, 'location'),
                    ...(optionalString(scene, 'viewpoint') === undefined ? {} : { viewpoint: optionalString(scene, 'viewpoint') }),
                    participants,
                    ...(reach === undefined ? {} : { reach }),
                    ...(perceptions.length === 0 ? {} : { perceptions }),
                    ...(optionalStringArray(scene, 'unresolved').length === 0 ? {} : { unresolved: optionalStringArray(scene, 'unresolved') }),
                });
                if (opened.ok === true)
                    entry.scenes.set(opened.scene.sceneId, { projectDir: sceneProjectDir });
                if (opened.ok === true && priorByHolder.size > 0) {
                    return toJson({ ...opened, priorHeardNote });
                }
                return toJson(opened);
            }
            const sceneId = requiredString(parsed, 'sceneId');
            if (action === 'dispatch') {
                const wake = optionalStringArray(parsed, 'wake');
                const meta = entry.scenes.get(sceneId);
                if (meta?.witness === undefined) {
                    return toJson(await entry.stage.dispatch(runtime.agent.session.id, sceneId, wake.length === 0 ? undefined : wake));
                }
                if (meta.witnessDispatch !== undefined) {
                    return toJson({ ok: false, code: 'stage_dispatch_busy', message: '这一拍正在派发；不能并发唤醒同一拍', requestsSent: false });
                }
                meta.witnessDispatch = runtime;
                try {
                    return toJson(await entry.stage.dispatch(runtime.agent.session.id, sceneId, wake.length === 0 ? undefined : wake));
                }
                finally {
                    delete meta.witnessDispatch;
                }
            }
            if (action === 'select') {
                const ids = optionalStringArray(parsed, 'candidateIds');
                return toJson(await entry.stage.select(runtime.agent.session.id, sceneId, ids));
            }
            if (action === 'next') {
                const views = optionalArray(parsed, 'views').map((item, index) => {
                    if (typeof item !== 'object' || item === null || Array.isArray(item))
                        throw new ToolArgsError(`views[${String(index)}] 必须是对象`);
                    const row = item;
                    const recognizedFrom = recognizedFromArg(row);
                    return {
                        fromCandidateId: requiredString(row, 'fromCandidateId'),
                        toHolder: requiredString(row, 'toHolder'),
                        fragment: requiredString(row, 'fragment'),
                        basis: requiredString(row, 'basis'),
                        ...(optionalString(row, 'channel') === undefined ? {} : { channel: optionalString(row, 'channel') }),
                        ...(recognizedFrom === undefined ? {} : { recognizedFrom }),
                    };
                });
                const wake = optionalStringArray(parsed, 'wake');
                const spokenCuts = spokenCutsArg(parsed);
                return toJson(await entry.stage.next(runtime.agent.session.id, sceneId, views, wake.length === 0 ? undefined : wake, spokenCuts));
            }
            if (action === 'withdraw') {
                const withdrawn = await entry.stage.withdraw(runtime.agent.session.id, sceneId);
                if (withdrawn.ok === true) {
                    const meta = entry.scenes.get(sceneId);
                    if (meta?.trial !== undefined || meta?.witness !== undefined)
                        entry.scenes.delete(sceneId);
                }
                return toJson(withdrawn);
            }
            return toJson(await entry.stage.evidence(runtime.agent.session.id, sceneId));
        },
        presentCall: args => genericCard('独立人物演员（候选，不写正式记录）', args),
    };
    return {
        tool,
        dispose() {
            disposed = true;
            for (const entry of entries.values())
                entry.stage.dispose();
            entries.clear();
        },
    };
}
