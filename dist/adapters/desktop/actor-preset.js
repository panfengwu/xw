/**
 * 演员预设管理：只在显式开启演员阶段时，才建立/复用一个人物演员预设。
 *
 * 关闭时不注册任何预设，普通写作的工具、提示与权限不变。预设本身不面向作者选择：
 * 它只装载演员人格与隔离守卫，工具面由守卫收窄到结构化提交。
 */
import { ACTOR_BOUNDARY, STAGE_ACTOR_BOUNDARY } from '../../domain/actor-context.js';
/** 普通入场和续章沿用原 ID；接戏允许同拍说做，不能复用普通人格。 */
export const DEFAULT_ACTOR_PRESET = 'writing-character-actor';
export const STAGE_ACTOR_PRESET = 'writing-character-actor-stage';
/** 旧宿主不传行配置时的后备值。正常派发以注册行和当次绑定的预设 ID 为准。 */
let activeActorPresetId = DEFAULT_ACTOR_PRESET;
export function setActiveActorPresetId(id) { activeActorPresetId = id; }
export function currentActorPresetId() { return activeActorPresetId; }
/** 演员预设里的隔离守卫包名。 */
const ACTOR_SCOPE_PLUGIN = '@local/dsh-writing/actor-scope';
/** 演员预设里的人格包名。 */
const ACTOR_PERSONA_PLUGIN = '@deepseek-ai/dsh-persona';
function presetsService(ctx) {
    const candidate = ctx.get('agentPresets');
    if (typeof candidate !== 'object' || candidate === null)
        return undefined;
    const service = candidate;
    if (typeof service.resolve !== 'function' || typeof service.readDocument !== 'function' || typeof service.register !== 'function')
        return undefined;
    return service;
}
function errorMessage(error) {
    return error instanceof Error ? error.message : String(error);
}
/**
 * 从预设声明文档里取出全部子插件名；用于确认没有混入别的工具。
 * @param content 预设子插件列表 YAML。
 */
export function pluginNamesOf(content) {
    const names = [];
    for (const line of content.split(/\r?\n/u)) {
        const match = /^\s*name:\s*['"]?([^'"\s#]+)['"]?\s*$/u.exec(line);
        if (match?.[1] !== undefined)
            names.push(match[1]);
    }
    return names;
}
/**
 * readDocument 返回宿主无折行序列化的 YAML。只认 persona.config 下的完整单行提示，
 * 兼容旧声明的 |- 块；不在整份文档内搜共有开头，也不把其他字段里的提示当成人格。
 * 不认识的配置形式拒绝派发，最终发送前仍由 actor-binding 逐字复核。
 */
function matchesPersona(content, expected) {
    const entries = content.replace(/\r\n/g, '\n').split(/(?=^- )/mu);
    if (entries.length !== 2)
        return false;
    const persona = entries.find(entry => pluginNamesOf(entry)[0] === ACTOR_PERSONA_PLUGIN);
    if (persona === undefined)
        return false;
    const lines = persona.replace(/\n+$/u, '').split('\n');
    // 旧版声明也可能把整个 config 写成一行 JSON；仅接受相同的三个字段和原始提示。
    const compact = `  config: ${JSON.stringify({ complete: true, includeRuntimeContext: false, prefix: expected })}`;
    if (lines.at(-1) === compact)
        return lines.filter(line => line.startsWith('  config:')).length === 1;
    const config = lines.indexOf('  config:');
    if (config < 0)
        return false;
    const fields = lines.slice(config + 1);
    if (!fields.includes('    complete: true') || !fields.includes('    includeRuntimeContext: false'))
        return false;
    const index = fields.findIndex(line => line.startsWith('    prefix: '));
    if (index < 0)
        return false;
    const value = fields[index]?.slice('    prefix: '.length);
    if (value === '|-')
        return fields.length === 4 && fields[index + 1] === `      ${expected}`;
    return fields.length === 3 && (value === expected || value === JSON.stringify(expected)
        || value === `'${expected.replaceAll("'", "''")}'`);
}
/**
 * 核对演员预设的实际组合：必须同时有隔离守卫与演员人格，且没有别的插件行。
 * 无法读到声明或声明不符时拒绝，不靠“应该没事”放出请求。
 * @param ctx 宿主上下文。
 * @param presetId 演员预设 ID。
 */
export async function verifyActorPresetComposition(ctx, presetId, expectedBoundary = presetId === STAGE_ACTOR_PRESET ? STAGE_ACTOR_BOUNDARY : ACTOR_BOUNDARY) {
    const presets = presetsService(ctx);
    if (presets === undefined)
        return { ok: false, code: 'actor_preset_unavailable', message: '宿主没有可用的预设注册表，无法核对演员预设' };
    try {
        const info = await presets.resolve(presetId);
        if (info.broken !== undefined)
            return { ok: false, code: 'actor_preset_broken', message: `演员预设不可用：${info.broken}` };
        const document = await presets.readDocument(presetId);
        if (typeof document.content !== 'string' || (document.agentPreset !== undefined && document.agentPreset !== presetId)) {
            return { ok: false, code: 'actor_preset_unreadable', message: '读不到指定演员预设的子插件声明' };
        }
        const names = pluginNamesOf(document.content);
        if (!names.includes(ACTOR_SCOPE_PLUGIN)) {
            return { ok: false, code: 'actor_scope_missing', message: `演员预设缺少隔离守卫 ${ACTOR_SCOPE_PLUGIN}；未发出请求` };
        }
        if (!names.includes(ACTOR_PERSONA_PLUGIN)) {
            return { ok: false, code: 'actor_persona_missing', message: `演员预设缺少人格 ${ACTOR_PERSONA_PLUGIN}；未发出请求` };
        }
        const unexpected = names.filter(name => name !== ACTOR_SCOPE_PLUGIN && name !== ACTOR_PERSONA_PLUGIN);
        if (unexpected.length > 0) {
            return { ok: false, code: 'actor_preset_impure', message: `演员预设有额外插件行（${unexpected.join('、')}）；可能让演员拿到工具，未发出请求` };
        }
        if (names.length !== 2 || !matchesPersona(document.content, expectedBoundary)) {
            return { ok: false, code: 'actor_persona_mismatch', message: '演员预设与本次模式的完整人物边界不符；未启动演员，请核对普通写作与人物接戏的预设' };
        }
        return { ok: true };
    }
    catch (error) {
        return { ok: false, code: 'actor_preset_unresolvable', message: `演员预设查不到：${errorMessage(error)}` };
    }
}
/**
 * 创建演员预设管理器。
 * @param ctx 宿主上下文。
 * @param configuredId 显式配置的预设 ID；未指定时按本次演员契约选择。
 */
export function createActorPresetManager(ctx, configuredId, boundary = ACTOR_BOUNDARY) {
    const stage = boundary === STAGE_ACTOR_BOUNDARY;
    // 显式填写旧默认 ID 的接戏配置也要分流；其他自定义 ID 不擅自改名或覆盖。
    const presetId = stage && (configuredId === undefined || configuredId === DEFAULT_ACTOR_PRESET)
        ? STAGE_ACTOR_PRESET : configuredId ?? DEFAULT_ACTOR_PRESET;
    setActiveActorPresetId(presetId);
    let pending;
    let unregister;
    const resolve = async () => {
        const presets = presetsService(ctx);
        if (presets === undefined)
            return undefined;
        try {
            const existing = await presets.resolve(presetId);
            if (existing.broken !== undefined)
                return { ok: false, code: 'actor_preset_broken', message: `演员预设不可用：${existing.broken}` };
            const check = await verifyActorPresetComposition(ctx, presetId, boundary);
            if (!check.ok)
                return check;
            return { ok: true, mode: 'existing', presetId };
        }
        catch {
            return undefined;
        }
    };
    const register = async () => {
        const presets = presetsService(ctx);
        if (presets === undefined)
            return { ok: false, code: 'actor_preset_unavailable', message: '宿主没有可用的预设注册表，无法建立演员预设' };
        try {
            unregister = await presets.register({
                id: presetId,
                name: stage ? '写作·接戏演员' : '写作·人物演员',
                description: '写作插件内部按需唤醒的隔离人物子会话；误选不会发出模型请求。',
                order: 9999,
                plugins: [
                    {
                        id: 'persona',
                        name: ACTOR_PERSONA_PLUGIN,
                        config: { complete: true, includeRuntimeContext: false, prefix: boundary },
                    },
                    { id: 'actor-scope', name: ACTOR_SCOPE_PLUGIN, config: { actorPresetId: presetId } },
                ],
            });
            if (typeof ctx.effect === 'function') {
                ctx.effect(() => () => { void dispose(); }, 'writing-core: actor preset');
            }
            return { ok: true, mode: 'registered', presetId };
        }
        catch (error) {
            // 可能是另一个插件实例已经注册了同一 ID；此时仍以现有预设为准。
            const raced = await resolve();
            if (raced !== undefined)
                return raced;
            return { ok: false, code: 'actor_preset_unavailable', message: `演员预设注册失败：${errorMessage(error)}` };
        }
    };
    async function dispose() {
        if (pending !== undefined)
            await pending.catch(() => undefined);
        const disposer = unregister;
        unregister = undefined;
        if (disposer !== undefined)
            await disposer().catch(() => undefined);
    }
    return {
        presetId,
        ensure() {
            pending ??= (async () => (await resolve()) ?? register())();
            return pending;
        },
        dispose,
    };
}
