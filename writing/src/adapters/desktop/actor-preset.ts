/**
 * 演员预设管理：只在显式开启演员阶段时，才建立/复用一个人物演员预设。
 *
 * 关闭时不注册任何预设，普通写作的工具、提示与权限不变。预设本身不面向作者选择：
 * 它只装载演员人格与隔离守卫，工具面由守卫收窄到结构化提交。
 */

import { ACTOR_BOUNDARY } from '../../domain/actor-context.js';
import type { DshAgentPresetsService, DshHostContext } from './dsh-types.js';

/** 默认演员预设 ID。 */
export const DEFAULT_ACTOR_PRESET = 'writing-character-actor';

/** 本进程当前写作插件使用的演员预设 ID；供演员守卫区分本预设与普通主写手。 */
let activeActorPresetId = DEFAULT_ACTOR_PRESET;

export function setActiveActorPresetId(id: string): void { activeActorPresetId = id; }
export function currentActorPresetId(): string { return activeActorPresetId; }
/** 演员预设里的隔离守卫包名。 */
const ACTOR_SCOPE_PLUGIN = '@local/dsh-writing/actor-scope';
/** 演员预设里的人格包名。 */
const ACTOR_PERSONA_PLUGIN = '@deepseek-ai/dsh-persona';

/** 预设准备结果。 */
export type ActorPresetEnsureResult =
  | { readonly ok: true; readonly mode: 'existing' | 'registered'; readonly presetId: string }
  | { readonly ok: false; readonly code: string; readonly message: string };

/** 组合核对结果。 */
export type ActorPresetCompositionCheck =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: string; readonly message: string };

function presetsService(ctx: DshHostContext): DshAgentPresetsService | undefined {
  const candidate = ctx.get('agentPresets');
  if (typeof candidate !== 'object' || candidate === null) return undefined;
  const service = candidate as Partial<DshAgentPresetsService>;
  if (typeof service.resolve !== 'function' || typeof service.readDocument !== 'function' || typeof service.register !== 'function') return undefined;
  return service as DshAgentPresetsService;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 从预设声明文档里取出全部子插件名；用于确认没有混入别的工具。
 * @param content 预设子插件列表 YAML。
 */
export function pluginNamesOf(content: string): readonly string[] {
  const names: string[] = [];
  for (const line of content.split(/\r?\n/u)) {
    const match = /^\s*name:\s*['"]?([^'"\s#]+)['"]?\s*$/u.exec(line);
    if (match?.[1] !== undefined) names.push(match[1]);
  }
  return names;
}

/**
 * 核对演员预设的实际组合：必须同时有隔离守卫与演员人格，且没有别的插件行。
 * 无法读到声明或声明不符时拒绝，不靠“应该没事”放出请求。
 * @param ctx 宿主上下文。
 * @param presetId 演员预设 ID。
 */
export async function verifyActorPresetComposition(
  ctx: DshHostContext,
  presetId: string,
): Promise<ActorPresetCompositionCheck> {
  const presets = presetsService(ctx);
  if (presets === undefined) return { ok: false, code: 'actor_preset_unavailable', message: '宿主没有可用的预设注册表，无法核对演员预设' };
  try {
    const info = await presets.resolve(presetId);
    if (info.broken !== undefined) return { ok: false, code: 'actor_preset_broken', message: `演员预设不可用：${info.broken}` };
    const document = await presets.readDocument(presetId);
    if (typeof document.content !== 'string') return { ok: false, code: 'actor_preset_unreadable', message: '读不到演员预设的子插件声明' };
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
    if (!document.content.includes('你只试演程序给你的一个人物的一拍')) {
      return { ok: false, code: 'actor_persona_mismatch', message: '演员预设的人格提示不是本插件的人物边界；未发出请求' };
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, code: 'actor_preset_unresolvable', message: `演员预设查不到：${errorMessage(error)}` };
  }
}

/** 演员预设管理器。 */
export interface ActorPresetManager {
  /** 首次调用时解析或注册预设；结果缓存。 */
  ensure(): Promise<ActorPresetEnsureResult>;
  /** 插件卸载时释放自己注册的预设。 */
  dispose(): Promise<void>;
}

/**
 * 创建演员预设管理器。
 * @param ctx 宿主上下文。
 * @param presetId 要使用/注册的预设 ID。
 */
export function createActorPresetManager(ctx: DshHostContext, presetId = DEFAULT_ACTOR_PRESET, boundary = ACTOR_BOUNDARY): ActorPresetManager {
  setActiveActorPresetId(presetId);
  let pending: Promise<ActorPresetEnsureResult> | undefined;
  let unregister: (() => Promise<void>) | undefined;

  const resolve = async (): Promise<ActorPresetEnsureResult | undefined> => {
    const presets = presetsService(ctx);
    if (presets === undefined) return undefined;
    try {
      const existing = await presets.resolve(presetId);
      if (existing.broken !== undefined) return { ok: false, code: 'actor_preset_broken', message: `演员预设不可用：${existing.broken}` };
      return { ok: true, mode: 'existing', presetId };
    } catch {
      return undefined;
    }
  };

  const register = async (): Promise<ActorPresetEnsureResult> => {
    const presets = presetsService(ctx);
    if (presets === undefined) return { ok: false, code: 'actor_preset_unavailable', message: '宿主没有可用的预设注册表，无法建立演员预设' };
    try {
      unregister = await presets.register({
        id: presetId,
        name: '写作·人物演员',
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
        ctx.effect(() => () => { void unregister?.(); }, 'writing-core: actor preset');
      }
      return { ok: true, mode: 'registered', presetId };
    } catch (error) {
      // 可能是另一个插件实例已经注册了同一 ID；此时仍以现有预设为准。
      const raced = await resolve();
      if (raced !== undefined) return raced;
      return { ok: false, code: 'actor_preset_unavailable', message: `演员预设注册失败：${errorMessage(error)}` };
    }
  };

  return {
    ensure() {
      pending ??= (async () => (await resolve()) ?? register())();
      return pending;
    },
    async dispose() {
      const pendingRegister = pending;
      if (pendingRegister !== undefined) await pendingRegister.catch(() => undefined);
      const disposer = unregister;
      unregister = undefined;
      if (disposer !== undefined) await disposer().catch(() => undefined);
    },
  };
}
