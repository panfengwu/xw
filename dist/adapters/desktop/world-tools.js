/**
 * F1 世界沙盘工具（默认不注册）：主写手提出世界事件、调度时机、标明适用范围、
 * 由来与影响，并把假设和已发生分开。世界发生事不等于所有人获知；
 * 每个被唤醒的人物只能拿到本人在感知条目里声明过的片断。
 *
 * 只写本次任务的 `.writing/work/world-*.json` 暂存，不写正式索引、作者素材或正文。
 */
import { runWorldSandbox } from '../../application/world-sandbox.js';
import { WORLD_ANCHOR_KINDS, WORLD_PERCEPTION_CHANNELS } from '../../domain/world-sandbox.js';
import { argsRecord, callContext, createService, genericCard, optionalArray, optionalString, optionalStringArray, renderFailure, requireRuntime, requiredString, textBlock, toJson, ToolArgsError, } from './tools.js';
import { checkContinuation } from './continuation-check.js';
const ACTIONS = ['status', 'anchor', 'propose', 'establish', 'withdraw', 'dispatch'];
function stringField(args, key, max) {
    const value = args[key];
    if (value === undefined)
        return undefined;
    if (typeof value !== 'string' || value.trim().length === 0 || value.length > max) {
        throw new ToolArgsError(`参数 ${key} 必须是 1–${String(max)} 字的字符串`);
    }
    return value;
}
function renderWorldSandbox(value) {
    const result = value;
    if (result.ok === false)
        return renderFailure(result);
    const summary = result.sandbox;
    const anchors = Array.isArray(summary?.anchors) ? summary.anchors : [];
    const hypotheses = Array.isArray(summary?.hypotheses) ? summary.hypotheses : [];
    const established = Array.isArray(summary?.established) ? summary.established : [];
    const withdrawn = Array.isArray(summary?.withdrawn) ? summary.withdrawn : [];
    const lines = [
        String(result.action === 'status' ? '世界沙盘（只给主写手的任务暂存，不是正式记录）' : '世界沙盘已更新（任务暂存，不是正式记录）'),
        `沙盘：${String(result.path)} · 只写工作记录，不写正式索引或作者素材`,
    ];
    if (result.action === 'anchor' && result.anchor !== undefined) {
        const anchor = result.anchor;
        lines.push('', `新锚点：${String(anchor.kind)} · ${String(anchor.text)}（来源：${String(anchor.basis)}）`);
    }
    if (result.event !== undefined) {
        const event = result.event;
        lines.push('', `事件：${String(event.id)} · ${String(event.title)} · ${String(event.status === 'established' ? '已发生' : event.status === 'withdrawn' ? '已撤回' : '假设')}`, `  时机：${String(event.timing)}`, `  由来：${String(event.cause)}`, `  影响：${Array.isArray(event.effects) && event.effects.length > 0 ? event.effects.map(String).join('；') : '暂未展开'}`);
    }
    if (Array.isArray(result.notes) && result.notes.length > 0) {
        lines.push('', '程序提示（不替写手作判断）：');
        for (const raw of result.notes)
            lines.push(`- ${String(raw.message)}`);
    }
    lines.push('', '作者锚点：');
    if (anchors.length === 0)
        lines.push('- 尚无锚点。没有世界表也可以开书；需要时再记作者原话。');
    for (const anchor of anchors) {
        lines.push(`- [${String(anchor.kind)}] ${String(anchor.text)}（来源：${String(anchor.basis)}）`);
    }
    lines.push('', '假设（不进入人物投递）：');
    if (hypotheses.length === 0)
        lines.push('- 无。');
    for (const event of hypotheses) {
        lines.push(`- ${String(event.id)} · 接点 ${String(event.node)} · ${String(event.title)}（${String(event.timing)}）`);
    }
    lines.push('', '已发生（只有这里的事件能投给人物）：');
    if (established.length === 0)
        lines.push('- 无。');
    for (const event of established) {
        lines.push(`- ${String(event.id)} · ${String(event.title)}（${String(event.timing)}）`, `  感知：${Array.isArray(event.perceptions) && event.perceptions.length > 0
            ? event.perceptions.map(raw => {
                const perception = raw;
                return `${String(perception.holder)}=${String(perception.channel)}${perception.fragment === '' ? '' : `「${String(perception.fragment)}」`}`;
            }).join('；')
            : '无人获知（世界出事不等于人物知道）'}`);
    }
    if (withdrawn.length > 0) {
        lines.push('', '已撤回（不再投递，旧后续无效）：');
        for (const event of withdrawn)
            lines.push(`- ${String(event.id)} · ${String(event.title)}`);
    }
    const dispatch = result.dispatch;
    if (Array.isArray(dispatch)) {
        lines.push('', '按人裁切后的实际投递：');
        for (const raw of dispatch) {
            const perceived = Array.isArray(raw.perceived) ? raw.perceived : [];
            lines.push(`- ${String(raw.holder)}：${perceived.length === 0 ? '没有任何已发生、且本人可感知的片断' : ''}`);
            for (const item of perceived) {
                lines.push(`  · ${String(item.channel)}：${item.fragment === '' ? '' : `「${String(item.fragment)}」`}`);
            }
        }
    }
    const blocks = [textBlock(lines.filter((line) => line !== undefined).join('\n'))];
    return blocks;
}
/**
 * 创建世界沙盘工具定义。调用方只在 worldSandbox 开启时注册它。
 * @param ctx 预设作用域宿主上下文。
 */
export function createWorldToolDefinition(ctx) {
    return {
        name: 'writing_world_sandbox',
        description: '世界沙盘（任务暂存）：记下作者锚点（硬约束/方向/授权空白/保留决定/未揭秘密/可被违反的世间规矩），提出世界事件并标明接点、时机、范围、由来、影响和逐人感知；先把事件记为假设，确定后才 establish。世界发生事不等于所有人获知；假设、撤回和未对本人揭晓的秘密都不投给人物。dispatch 只返回每个在场者实际可感的片断。传 continuationId 时先核对真实作品、支线、会话工作区与有效前章，失败不读写任何文件。不写正式索引、作者素材或正文。',
        parameters: {
            type: 'object',
            additionalProperties: false,
            required: ['action'],
            properties: {
                action: { type: 'string', enum: [...ACTIONS] },
                continuationId: { type: 'string', description: '已登记作品用本次 writing_begin 的续写任务；未登记首章可省略。给了就必须真实存在且前章有效' },
                projectDir: { type: 'string', description: '可选：作品目录；用于核对续写任务属于该作品' },
                taskId: { type: 'string', description: '未登记首章或临时沙盘的稳定短标签；同一标签共用一个沙盘。省略时按会话区分。' },
                kind: { type: 'string', enum: [...WORLD_ANCHOR_KINDS], description: 'anchor：硬约束 hard、方向 direction、授权空白 authorized_blank、保留决定 reserved、未揭秘密 secret、可被违反的世间规矩 bendable_rule' },
                text: { type: 'string', description: 'anchor：作者原话或作者材料的原句，不是写手概括' },
                basis: { type: 'string', description: 'anchor：来源（作者消息、资料路径等）' },
                revealedTo: { type: 'array', items: { type: 'string' }, description: 'anchor：仅 secret 使用，作者已允许知道的人' },
                title: { type: 'string', description: 'propose：事件短标题' },
                node: { type: 'string', description: 'propose：接点/场次身份；同一接点的不同假设共享它但彼此独立' },
                summary: { type: 'string', description: 'propose：实际发生了什么，或假设会发生什么' },
                timing: { type: 'string', description: 'propose：调度时机，相对本场的位置' },
                cause: { type: 'string', description: 'propose：由来，为什么在这世界、这些人身上会发生' },
                effects: { type: 'array', items: { type: 'string' }, description: 'propose：影响/后果，最多 12 条' },
                scope: {
                    type: 'object', additionalProperties: false,
                    properties: {
                        places: { type: 'array', items: { type: 'string' }, description: '适用范围：地点' },
                        holders: { type: 'array', items: { type: 'string' }, description: '适用范围：涉及的人（不代表他们都知道）' },
                        window: { type: 'string', description: '适用范围：时间窗' },
                    },
                    description: 'propose：适用范围。persons 在范围内不代表获知。',
                },
                perceptions: {
                    type: 'array', description: 'propose：逐人声明实际感知；没列的人拿不到任何内容',
                    items: {
                        type: 'object', additionalProperties: false, required: ['holder', 'channel'],
                        properties: {
                            holder: { type: 'string' },
                            channel: { type: 'string', enum: [...WORLD_PERCEPTION_CHANNELS], description: 'saw 看见、heard 听清、half_heard 只听半句、told 被告知、inferred 自己推断、missed 没有察觉（不传片段）' },
                            fragment: { type: 'string', description: '本人实际接触到的连续片段；看见/听清/半句必须出现在事件内容里；missed 传空串' },
                            basis: { type: 'string', description: '为何本人能感知到（在场、被告诉等）' },
                        },
                    },
                },
                conflictsWith: { type: 'array', items: { type: 'string' }, description: 'propose：本事件与哪些锚点冲突，写手自己标注；冲突作者保留项时须给 authorDecision' },
                resolvesAnchorIds: { type: 'array', items: { type: 'string' }, description: 'propose：本事件会解答哪些作者保留决定' },
                revealsSecretIds: { type: 'array', items: { type: 'string' }, description: 'propose：本事件会揭开哪些秘密锚点；只按 revealedTo 投递' },
                authorDecision: { type: 'string', description: 'propose：作者对本次冲突或解答的授权原话；没有就不要填' },
                eventId: { type: 'string', description: 'establish / withdraw：事件 ID' },
                holders: { type: 'array', items: { type: 'string' }, description: 'dispatch：要核对的在场者，最多 12 人' },
            },
        },
        output: {
            schema: { type: 'object', additionalProperties: true },
            render: (_args, value) => renderWorldSandbox(value),
        },
        async execute(args, exec) {
            const parsed = argsRecord(args);
            const action = requiredString(parsed, 'action');
            if (!ACTIONS.includes(action))
                throw new ToolArgsError('action 必须是 status/anchor/propose/establish/withdraw/dispatch');
            const runtime = requireRuntime(ctx, exec);
            const callCtx = await callContext(runtime);
            const base = {
                action: action,
                ...optionalString(parsed, 'continuationId') === undefined ? {} : { continuationId: optionalString(parsed, 'continuationId') },
                ...optionalString(parsed, 'projectDir') === undefined ? {} : { projectDir: optionalString(parsed, 'projectDir') },
                ...optionalString(parsed, 'taskId') === undefined ? {} : { taskId: optionalString(parsed, 'taskId') },
            };
            const input = (() => {
                if (action === 'anchor') {
                    return {
                        ...base,
                        kind: requiredString(parsed, 'kind'),
                        text: requiredString(parsed, 'text'),
                        basis: requiredString(parsed, 'basis'),
                        ...(optionalStringArray(parsed, 'revealedTo').length === 0 ? {} : { revealedTo: optionalStringArray(parsed, 'revealedTo') }),
                    };
                }
                if (action === 'propose') {
                    const effects = optionalStringArray(parsed, 'effects');
                    const conflictsWith = optionalStringArray(parsed, 'conflictsWith');
                    const resolvesAnchorIds = optionalStringArray(parsed, 'resolvesAnchorIds');
                    const revealsSecretIds = optionalStringArray(parsed, 'revealsSecretIds');
                    const scopeRaw = parsed.scope;
                    if (scopeRaw !== undefined && (typeof scopeRaw !== 'object' || scopeRaw === null || Array.isArray(scopeRaw))) {
                        throw new ToolArgsError('scope 必须是对象');
                    }
                    const scope = scopeRaw;
                    const perceptions = optionalArray(parsed, 'perceptions').map((item, index) => {
                        if (typeof item !== 'object' || item === null || Array.isArray(item))
                            throw new ToolArgsError(`perceptions[${String(index)}] 必须是对象`);
                        const row = item;
                        return {
                            holder: requiredString(row, 'holder'),
                            channel: requiredString(row, 'channel'),
                            ...(row.fragment === undefined ? {} : { fragment: String(row.fragment) }),
                            ...(row.basis === undefined ? {} : { basis: String(row.basis) }),
                        };
                    });
                    return {
                        ...base,
                        title: stringField(parsed, 'title', 120) ?? '',
                        node: stringField(parsed, 'node', 80) ?? '',
                        summary: stringField(parsed, 'summary', 2000) ?? '',
                        timing: stringField(parsed, 'timing', 300) ?? '',
                        cause: stringField(parsed, 'cause', 1200) ?? '',
                        ...(effects.length === 0 ? {} : { effects }),
                        ...(scope === undefined ? {} : {
                            scope: {
                                ...(optionalStringArray(scope, 'places').length === 0 ? {} : { places: optionalStringArray(scope, 'places') }),
                                ...(optionalStringArray(scope, 'holders').length === 0 ? {} : { holders: optionalStringArray(scope, 'holders') }),
                                ...(optionalString(scope, 'window') === undefined ? {} : { window: optionalString(scope, 'window') }),
                            },
                        }),
                        ...(perceptions.length === 0 ? {} : { perceptions }),
                        ...(conflictsWith.length === 0 ? {} : { conflictsWith }),
                        ...(resolvesAnchorIds.length === 0 ? {} : { resolvesAnchorIds }),
                        ...(revealsSecretIds.length === 0 ? {} : { revealsSecretIds }),
                        ...(optionalString(parsed, 'authorDecision') === undefined ? {} : { authorDecision: optionalString(parsed, 'authorDecision') }),
                    };
                }
                if (action === 'status')
                    return base;
                if (action === 'dispatch') {
                    return { ...base, holders: optionalStringArray(parsed, 'holders') };
                }
                return { ...base, eventId: requiredString(parsed, 'eventId') };
            })();
            const service = createService(runtime);
            const verifyTask = async (target) => {
                const status = await service.status(callCtx, {
                    ...(target.projectDir === undefined ? {} : { projectDir: target.projectDir }),
                    continuationId: target.continuationId,
                });
                const checked = checkContinuation(status, { continuationId: target.continuationId });
                if (checked.ok !== true)
                    return { ok: false, code: checked.code, message: checked.message };
                return { ok: true };
            };
            const result = await runWorldSandbox(callCtx, input, new Date().toISOString(), verifyTask);
            return toJson(result);
        },
        presentCall: args => genericCard('世界沙盘（任务暂存）', args),
    };
}
