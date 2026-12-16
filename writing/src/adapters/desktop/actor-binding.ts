/**
 * 演员子会话的进程内身份绑定与请求核对。
 *
 * 写手侧的运行时适配器在发出前登记（childId、父会话、确切提示词）；
 * 演员预设里的 `actor-scope` 插件在每次模型请求前核对：
 * 会话身份对得上、系统提示只有演员边界、用户消息正是那份材料、工具面只有
 * `structured_output`。任一项不符就拒绝发送，绝不拿父上下文补救。
 *
 * 宿主会在正常 user 材料之后追加 `source.kind = 'runtime-context'` 的运行环境消息。
 * 这里只对已绑定的演员会话生成一份“去掉这些非人物消息”的请求副本；原 options
 * 数组与消息对象不改写，过滤后的最终请求会在重入核对通过后才标记为已核对。
 *
 * 这是原生隔离子会话的“发前核对”，不是模型回包；它失败时请求不会发出。
 */

import { createHash } from 'node:crypto';
import { ACTOR_BOUNDARY } from '../../domain/actor-context.js';

/** 演员请求只允许的结构化提交工具。 */
export const ACTOR_STRUCTURED_TOOL = 'structured_output';

/** 演员系统提示的精确文本；与预设 persona 共用同一条领域常量，避免两处漂移。 */
export const ACTOR_SYSTEM_PROMPT = ACTOR_BOUNDARY;

/** 一条待核对/已核对的演员绑定。 */
export interface ActorBinding {
  readonly childId: string;
  readonly parentId: string;
  readonly actor: string;
  readonly prompt: string;
  readonly promptSha256: string;
  /** 该绑定要求的精确系统提示；普通模式与 stage 模式可各自保持一致。 */
  readonly systemPrompt: string;
  readonly createdAt: number;
  observed: boolean;
  toolNames: readonly string[];
  /** 是否已经为重放“去掉运行环境正文”的请求占位；防止重入死循环/双重派发。 */
  reissued: boolean;
  /** 实际从请求中移除的宿主运行环境消息数量（脱敏，只记数量）。 */
  strippedContexts: number;
  /** 最终交付给模型的材料哈希；不含环境正文。 */
  finalMaterialSha256?: string;
  failure?: string;
}

/** 可交给写手侧证据的脱敏摘要；不含任何消息正文或环境内容。 */
export interface ActorBindingSummary {
  readonly observed: boolean;
  readonly toolNames: readonly string[];
  readonly reissued: boolean;
  readonly strippedContexts: number;
  readonly finalMaterialSha256?: string;
  readonly failure?: string;
}

/** 绑定句柄；写手侧在收到结果后关闭它，避免句柄滞留。 */
export interface ActorBindingHandle {
  readonly childId: string;
  /** 模型请求已按材料包核对通过，工具面与脱敏统计为只读快照。 */
  observe(toolNames: readonly string[], detail?: { readonly strippedContexts?: number }): void;
  fail(reason: string): void;
  observed(): boolean;
  observedToolNames(): readonly string[];
  summary(): ActorBindingSummary;
  close(): void;
}

/** 未过期绑定的保留上限；超过即淘汰最早的，避免长期会话里无限增长。 */
const MAX_BINDINGS = 64;
/** 一条绑定最多保留多久；超时未使用的绑定不再接受请求。 */
const BINDING_TTL_MS = 10 * 60 * 1000;

const bindings = new Map<string, ActorBinding>();

function prune(now: number): void {
  for (const [key, binding] of bindings) {
    if (now - binding.createdAt > BINDING_TTL_MS) bindings.delete(key);
  }
  while (bindings.size > MAX_BINDINGS) {
    const oldest = bindings.keys().next().value;
    if (oldest === undefined) break;
    bindings.delete(oldest);
  }
}

function sha256(text: string): string {
  return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}

function snapshot(binding: ActorBinding): ActorBindingSummary {
  return {
    observed: binding.observed,
    toolNames: [...binding.toolNames],
    reissued: binding.reissued,
    strippedContexts: binding.strippedContexts,
    ...(binding.finalMaterialSha256 === undefined ? {} : { finalMaterialSha256: binding.finalMaterialSha256 }),
    ...(binding.failure === undefined ? {} : { failure: binding.failure }),
  };
}

/**
 * 在发出请求之前登记一条演员绑定。
 * @param input 子会话、父会话、人物与确切提示词。
 * @returns 绑定句柄；同一子会话不能重复登记。
 */
export function bindActor(input: {
  readonly childId: string;
  readonly parentId: string;
  readonly actor: string;
  readonly prompt: string;
  readonly systemPrompt?: string;
}): ActorBindingHandle {
  if (input.childId.length === 0 || input.parentId.length === 0) throw new Error('演员绑定缺少会话身份');
  if (bindings.has(input.childId)) throw new Error('演员子会话身份重复登记');
  const binding: ActorBinding = {
    childId: input.childId,
    parentId: input.parentId,
    actor: input.actor,
    prompt: input.prompt,
    promptSha256: sha256(input.prompt),
    systemPrompt: input.systemPrompt ?? ACTOR_SYSTEM_PROMPT,
    createdAt: Date.now(),
    observed: false,
    toolNames: [],
    reissued: false,
    strippedContexts: 0,
    finalMaterialSha256: sha256(input.prompt),
  };
  bindings.set(input.childId, binding);
  prune(binding.createdAt);
  return {
    childId: binding.childId,
    observe(toolNames, detail) {
      binding.observed = true;
      binding.toolNames = [...toolNames];
      if (detail?.strippedContexts !== undefined) binding.strippedContexts = detail.strippedContexts;
      binding.finalMaterialSha256 = sha256(binding.prompt);
      delete binding.failure;
    },
    fail(reason) {
      binding.failure = reason;
    },
    observed: () => binding.observed,
    observedToolNames: () => [...binding.toolNames],
    summary: () => snapshot(binding),
    close() {
      bindings.delete(binding.childId);
    },
  };
}

/**
 * 只读查看绑定；不消费。子会话创建时可以据此核对父会话与来源。
 * @param childId 子会话 ID。
 */
export function peekActorBinding(childId: string): ActorBinding | undefined {
  const binding = bindings.get(childId);
  if (binding === undefined) return undefined;
  if (Date.now() - binding.createdAt > BINDING_TTL_MS) {
    bindings.delete(childId);
    return undefined;
  }
  return binding;
}

/** 测试用：清空进程内绑定。 */
export function resetActorBindingsForTests(): void {
  bindings.clear();
}

/**
 * 记录子会话守卫已核对并通过一次请求。
 * @param childId 子会话 ID。
 * @param toolNames 实际请求的工具面。
 * @param detail 脱敏统计；不接收消息正文。
 */
export function markActorObserved(
  childId: string,
  toolNames: readonly string[],
  detail?: { readonly strippedContexts?: number },
): boolean {
  const binding = bindings.get(childId);
  if (binding === undefined || binding.observed) return false;
  binding.observed = true;
  binding.toolNames = [...toolNames];
  if (detail?.strippedContexts !== undefined) binding.strippedContexts = detail.strippedContexts;
  binding.finalMaterialSha256 = sha256(binding.prompt);
  delete binding.failure;
  return true;
}

/**
 * 为重放过滤后的请求占位。第二次进入时返回 false，调用方必须拒绝而不是继续重放。
 * @param childId 子会话 ID。
 * @param strippedContexts 本次移除的宿主环境消息数量。
 */
export function beginActorReissue(childId: string, strippedContexts: number): boolean {
  const binding = bindings.get(childId);
  if (binding === undefined || binding.observed || binding.reissued) return false;
  binding.reissued = true;
  binding.strippedContexts = strippedContexts;
  return true;
}

/**
 * 记录子会话守卫拒绝一次请求；这是失败，不是沉默。
 * @param childId 子会话 ID。
 * @param reason 拒绝原因（不含环境正文）。
 */
export function markActorFailure(childId: string, reason: string): void {
  const binding = bindings.get(childId);
  if (binding !== undefined) binding.failure = reason;
}

/** 读取脱敏摘要；未绑定返回 undefined。 */
export function snapshotActorBinding(childId: string): ActorBindingSummary | undefined {
  const binding = bindings.get(childId);
  return binding === undefined ? undefined : snapshot(binding);
}

/** 一个模型请求里本插件读取的字段形状。 */
export interface ActorRequestMessageView {
  readonly role?: string;
  readonly content?: unknown;
  readonly source?: { readonly kind?: string };
}

/** 一个模型请求里本插件读取的字段形状。 */
export interface ActorRequestOptionsView {
  readonly sessionId?: string;
  readonly system?: string;
  readonly messages?: readonly ActorRequestMessageView[];
  readonly tools?: readonly { readonly name?: string; readonly function?: { readonly name?: string } }[];
}

type Blocks = readonly { readonly type?: string; readonly text?: string }[];

function blocksOf(content: unknown): Blocks | undefined {
  if (typeof content === 'string') return [{ type: 'text', text: content }];
  if (!Array.isArray(content)) return undefined;
  return content as Blocks;
}

function userText(blocks: Blocks): string | undefined {
  if (blocks.length !== 1) return undefined;
  const block = blocks[0];
  if (block === undefined || block.type !== 'text' || typeof block.text !== 'string') return undefined;
  return block.text;
}

/** 请求核对结果。 */
export type ActorRequestCheck =
  | { readonly ok: true; readonly toolNames: readonly string[] }
  | { readonly ok: false; readonly reason: string };

/**
 * 核对一次演员请求是否恰好是登记的那一份材料包。
 * @param options 模型请求参数（`llm/stream` 的 options）。
 * @param binding 发出前登记的绑定。
 * @returns 通过时给出实际工具面；不通过时给出可读原因，请求必须不发出。
 */
export function validateActorRequest(options: ActorRequestOptionsView, binding: ActorBinding): ActorRequestCheck {
  if (options.sessionId === undefined || options.sessionId !== binding.childId) {
    return { ok: false, reason: '演员请求的会话身份与登记不符；未发送' };
  }
  const tools = options.tools ?? [];
  const toolName = tools.length === 1 ? (tools[0]?.name ?? tools[0]?.function?.name) : undefined;
  if (toolName !== ACTOR_STRUCTURED_TOOL) {
    return { ok: false, reason: `演员请求的工具面不是单一 structured_output（实际 ${String(tools.length)} 个）；未发送` };
  }
  const messages = options.messages ?? [];
  let systemText = options.system;
  let systemCount = 0;
  let prompts = 0;
  for (const message of messages) {
    const sourceKind = message.source?.kind;
    if (sourceKind === 'runtime-context') {
      // 过滤后仍出现：说明不是可移除的 user 环境消息，拒发。
      return { ok: false, reason: '演员请求仍含宿主运行环境正文；未发送' };
    }
    const blocks = blocksOf(message.content);
    if (blocks === undefined) return { ok: false, reason: '演员请求含无法核对的内容块；未发送' };
    if (message.role === 'system') {
      if (sourceKind !== undefined && sourceKind !== 'system-prompt') {
        return { ok: false, reason: '演员请求的系统消息来源不明；未发送' };
      }
      if (systemText !== undefined) return { ok: false, reason: '演员请求有多个系统提示；未发送' };
      systemCount += 1;
      if (systemCount > 1) return { ok: false, reason: '演员请求有多个系统提示；未发送' };
      const text = userText(blocks);
      if (text === undefined) return { ok: false, reason: '演员请求的系统提示含额外内容；未发送' };
      systemText = text;
      continue;
    }
    if (message.role !== 'user') {
      return { ok: false, reason: '演员请求带有旧对话历史；未发送' };
    }
    if (sourceKind !== undefined && sourceKind !== 'user') {
      return { ok: false, reason: '演员请求的用户消息来源不明；未发送' };
    }
    const text = userText(blocks);
    if (text === undefined) return { ok: false, reason: '演员请求的用户消息含额外内容；未发送' };
    if (text !== binding.prompt) return { ok: false, reason: '演员请求的用户消息不是登记的那份材料包；未发送' };
    prompts += 1;
  }
  if (systemText !== binding.systemPrompt) {
    return { ok: false, reason: '演员系统提示不是隔离的人物边界提示；未发送' };
  }
  if (prompts !== 1) {
    return { ok: false, reason: `演员请求应恰好带一份材料包（实际 ${String(prompts)} 份）；未发送` };
  }
  return { ok: true, toolNames: [ACTOR_STRUCTURED_TOOL] };
}

/** 请求过滤/核对计划；只描述待发送的副本，不修改原 options。 */
export type ActorRequestPlan =
  | {
    readonly ok: true;
    /** 过滤后的请求参数；stripped=0 时就是原对象。 */
    readonly options: ActorRequestOptionsView;
    readonly stripped: number;
    readonly toolNames: readonly string[];
  }
  | { readonly ok: false; readonly reason: string };

/**
 * 只对已绑定演员会话生成请求计划：移除 user + `runtime-context` 消息后重新核对。
 * 原消息对象与数组不改动；最终是否标记已核对由调用方在重入核对后决定。
 * @param options 模型请求参数。
 * @param binding 该子会话的绑定。
 */
export function planActorRequest(options: ActorRequestOptionsView, binding: ActorBinding): ActorRequestPlan {
  const messages = options.messages ?? [];
  const filtered: ActorRequestMessageView[] = [];
  let stripped = 0;
  for (const message of messages) {
    if (message.role === 'user' && message.source?.kind === 'runtime-context') {
      stripped += 1;
      continue;
    }
    filtered.push(message);
  }
  const nextOptions = stripped === 0 ? options : { ...options, messages: filtered };
  const checked = validateActorRequest(nextOptions, binding);
  if (!checked.ok) return checked;
  return { ok: true, options: nextOptions, stripped, toolNames: checked.toolNames };
}
