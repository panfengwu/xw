/**
 * 0.2.53 第二轮返修｜独立演员 relay 转发格式反例的合成宿主与信封构造。
 *
 * 本轮只修「宿主把根父会话的初始任务转成 relay user 消息」这一处。真实宿主公开代码
 * （`.tmp-053-relay-work/host-ref`，只读参考，不 import 宿主安装包）给出：
 *   - dsh-subagent/manager.ts `startLocalNamed` 用 `createAgentMessage(parent, agentAddress(...), spec.prompt)`
 *     生成初始任务；根父会话的 agentAddress 为 `lead`（names.ts ROOT_AGENT_NAME）。
 *   - dsh-subagent/continuation-messages.ts `createAgentMessage` 产出 user 消息：
 *     `source = { kind: 'agent-message', form: 'relay', senderSessionId: parent.id }`，
 *     `content = [{ type: 'text', text: 'Agent lead sent a message: ' }, ...taskBlocks]`。
 *     delivery='caller' 时任务块就是登记的 prompt 本身（不追加 withResultDeliveryGuidance）。
 *   - dsh-llm/message.ts：user 消息由 createUserMessage 冻结，带稳定 `id` 和 `source`；
 *     runtime-context 是另一条独立的 user 消息，来源 kind='runtime-context'。
 *
 * 宿主作用域/工具根/守卫/重放/离线交付的忠实模拟复用上一轮已经独立复验的离线宿主
 * （actor-053-denial-host.mjs，只读 import，不修改其任何字节）；本文件只补上上述真实
 * relay 信封的构造器与常量，供本轮反例测试使用。所有材料为测试自造短句，全部离线：
 * 不调用真实模型/桌面/cua/网络。
 */

import { ACTOR_SYSTEM_PROMPT } from '../../dist/adapters/desktop/actor-binding.js';
import {
  ACTOR_PRESET,
  CUA_TOOL,
  OTHER_PRESET,
  STRUCTURED_TOOL,
  UNKNOWN_TOOL,
  WRITE_TOOL,
  WRITER_PRESET,
  createActor053Host,
} from './actor-053-denial-host.mjs';

export {
  ACTOR_PRESET,
  CUA_TOOL,
  OTHER_PRESET,
  STRUCTURED_TOOL,
  UNKNOWN_TOOL,
  WRITE_TOOL,
  WRITER_PRESET,
  createActor053Host,
};

/** 宿主 `createAgentMessage` 的固定标头：`Agent ${senderName} sent a message: `；末尾一个 ASCII 空格。 */
export const RELAY_HEADER = 'Agent lead sent a message: ';
/** 根父会话的模型面名字（dsh-subagent/names.ts ROOT_AGENT_NAME）。 */
export const RELAY_SENDER_NAME = 'lead';
/** 合成宿主里根主写手的会话 id（与 actor-053-denial-host 的默认 writer 一致）。 */
export const RELAY_PARENT = 'writer-root-1';
/** 合成宿主里默认演员子会话的 id。 */
export const RELAY_CHILD = 'actor-relay-child-1';
/** 真实宿主 createUserMessage 会带稳定消息 id；转写时若保留必须仍是原 id。 */
export const RELAY_MESSAGE_ID = 'relay-msg-053';

export const PROMPT_A = '只反应眼前这一拍。仅使用下面的本角色材料：\n{"version":1,"actor":"合成演员甲","material":"M-RELAY-A"}';
export const PROMPT_B = '只反应眼前这一拍。仅使用下面的本角色材料：\n{"version":1,"actor":"合成演员乙","material":"M-RELAY-B"}';
export const OTHER_CANARY = '他人资料-RELAY-CANARY-053-不得投递';
export const ENV_CANARY = 'HOST-RUNTIME-CONTEXT-RELAY-CANARY-053';

/** 演员边界系统提示；与 ACTOR_SYSTEM_PROMPT 逐字一致的那一条（可覆盖成污染反例）。 */
export function systemMessage(text = ACTOR_SYSTEM_PROMPT) {
  return { role: 'system', content: [{ type: 'text', text }] };
}

/** 真实 relay 的两块正文：首块固定标头，次块登记材料。 */
export function relayContent(prompt = PROMPT_A, header = RELAY_HEADER) {
  return [{ type: 'text', text: header }, { type: 'text', text: prompt }];
}

/** 真实 relay 来源：恰好三项，sender 是绑定父会话。 */
export function relaySource(parent = RELAY_PARENT) {
  return { kind: 'agent-message', form: 'relay', senderSessionId: parent };
}

/**
 * 真实宿主形状的 relay user 消息（可覆盖任意字段做反例）。
 * @param {object} [options]
 * @param {string} [options.prompt] 第二块材料；默认 PROMPT_A。
 * @param {string} [options.header] 第一块标头；默认 `Agent lead sent a message: `。
 * @param {string} [options.parent] senderSessionId；默认绑定父会话。
 * @param {string} [options.id] 消息 id；默认 RELAY_MESSAGE_ID。
 * @param {unknown} [options.content] 覆盖 content（缺省为 header + prompt 两块）。
 * @param {unknown} [options.source] 覆盖 source（缺省为 relaySource(parent)）。
 */
export function relayMessage(options = {}) {
  const {
    prompt = PROMPT_A,
    header = RELAY_HEADER,
    parent = RELAY_PARENT,
    id = RELAY_MESSAGE_ID,
    content = relayContent(prompt, header),
    source = relaySource(parent),
  } = options;
  return { id, role: 'user', content, source };
}

/** 原直投的单块 user 消息；source 默认 { kind: 'user' }，传 undefined 可测无 source 的直投。 */
export function directUserMessage(prompt = PROMPT_A, source = { kind: 'user' }) {
  return {
    role: 'user',
    content: [{ type: 'text', text: prompt }],
    ...(source === undefined ? {} : { source }),
  };
}

/** 独立的宿主运行环境消息（真实来源 kind='runtime-context'，带 form/sections）。 */
export function runtimeContextMessage(text = ENV_CANARY) {
  return {
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind: 'runtime-context', form: 'snapshot', sections: [] },
  };
}

/**
 * 一个演员请求（默认：system 边界 + 合法 relay，tools 只有 structured_output）。
 * @param {object} [options]
 * @param {string} [options.sessionId] 子会话 id。
 * @param {string} [options.prompt] 材料；默认 PROMPT_A。
 * @param {boolean} [options.env] 是否追加独立 runtime-context 消息。
 * @param {readonly (string|{name?: string})[]} [options.tools] 工具面；默认仅 structured_output。
 * @param {unknown} [options.messages] 覆盖整个消息数组（用于格式/来源/系统污染反例）。
 */
export function relayRequest({
  sessionId = RELAY_CHILD,
  prompt = PROMPT_A,
  env = false,
  tools = [STRUCTURED_TOOL],
  messages,
  ...extra
} = {}) {
  const baseMessages = messages ?? [
    systemMessage(),
    relayMessage({ prompt }),
    ...(env ? [runtimeContextMessage()] : []),
  ];
  return {
    sessionId,
    messages: baseMessages,
    tools: tools.map(tool => (typeof tool === 'string' ? { name: tool } : tool)),
    ...extra,
  };
}

/** 本轮宿主替身：与上一轮同一份离线宿主（只读复用），默认演员 own 层含 structured_output + cua_run_code。 */
export function createRelayHost(options = {}) {
  return createActor053Host(options);
}
