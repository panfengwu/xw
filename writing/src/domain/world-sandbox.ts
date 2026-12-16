/**
 * F1 世界沙盘：作者锚点、世界事件与感知边界。
 *
 * 纯函数层：不读文件、不调模型、不感知宿主。
 *
 * 设计边界（对应设计总纲 03/04/07）：
 * - 锚点是缰绳，不是轨道：`hard` 不可动，`direction` 只是当前方向，
 *   `authorized_blank` 由写手自行补足，`reserved` 是作者保留的决定，
 *   `secret` 是已有答案但未揭，`bendable_rule` 是会被人违反的世间规矩。
 * - 世界发生事不等于所有人获知：事件必须逐人声明感知；没有感知条目的人什么也拿不到。
 * - 假设与已发生分开：只有 `established` 的事件能进入人物投递；`hypothesis`
 *   可以同接点并存，建立其中一个不改变另一个。
 * - 程序只核对结构与作者授权标记，不判断文学取舍，也不替写手产生剧情。
 */

/** 作者锚点的类别。 */
export type WorldAnchorKind = 'hard' | 'direction' | 'authorized_blank' | 'reserved' | 'secret' | 'bendable_rule';

/** 投递渠道：看见、听清、只听半句、被告知、自己推断、没有察觉。 */
export type WorldPerceptionChannel = 'saw' | 'heard' | 'half_heard' | 'told' | 'inferred' | 'missed';

/** 事件状态：假设、已发生、已撤回。 */
export type WorldEventStatus = 'hypothesis' | 'established' | 'withdrawn';

/** 一条作者锚点。 */
export interface WorldAnchor {
  readonly id: string;
  readonly kind: WorldAnchorKind;
  /** 作者原话或作者材料的原句；不是写手概括。 */
  readonly text: string;
  /** 这句话从哪来（作者消息、作品资料路径等）；空来源的锚点不算作者锚点。 */
  readonly basis: string;
  /** `secret` 专用：作者已允许谁知道这个答案；省略表示没有对任何人物揭晓。 */
  readonly revealedTo?: readonly string[];
}

/** 事件的适用范围：地点、涉及的人、时间窗。 */
export interface WorldEventScope {
  readonly places?: readonly string[];
  readonly holders?: readonly string[];
  readonly window?: string;
}

/** 一条感知记录；`fragment` 是本人实际接触到的连续片段。 */
export interface WorldPerception {
  readonly holder: string;
  readonly channel: WorldPerceptionChannel;
  /** `missed` 传空串；其余是本人在场实际接触到的片段。 */
  readonly fragment: string;
  readonly basis?: string;
}

/** 旧任务里的显式本人发言记录；文本只含确认已经说出口的部分。 */
export interface WorldSpeech {
  readonly id: string;
  readonly speaker: string;
  readonly text: string;
}

/** 一个世界事件（可能是假设，也可能已发生）。 */
export interface WorldEvent {
  readonly id: string;
  /** 同一个接点/场次的身份；同接点的不同假设共享它，但彼此独立。 */
  readonly node: string;
  readonly title: string;
  /** 实际发生了什么（或假设会发生什么）。 */
  readonly summary: string;
  /** 调度时机：相对本场的位置。 */
  readonly timing: string;
  /** 由来：为什么在这个世界、这些人身上会发生。 */
  readonly cause: string;
  /** 影响：发生了什么后果；可以留空数组表示暂未展开。 */
  readonly effects: readonly string[];
  readonly scope: WorldEventScope;
  readonly status: WorldEventStatus;
  /** 与哪些硬约束/保留决定冲突；写手必须自己标注，程序不猜。 */
  readonly conflictsWith: readonly string[];
  /** 会解答哪些作者保留决定；没有作者授权时不许建立。 */
  readonly resolvesAnchorIds: readonly string[];
  /** 会揭开哪些秘密；投递时按 `revealedTo` 裁切。 */
  readonly revealsSecretIds: readonly string[];
  /** 作者对本次冲突/解答的授权原话；只有写手声称有授权时才填。 */
  readonly authorDecision?: string;
  readonly perceptions: readonly WorldPerception[];
  /** 旧任务显式本人发言；只交给说话者，不进入普通世界摘要或感知投递。 */
  readonly speech?: readonly WorldSpeech[];
  readonly createdAt: string;
}

/** 一份任务级世界沙盘。 */
export interface WorldSandbox {
  readonly version: 1;
  readonly anchors: readonly WorldAnchor[];
  readonly events: readonly WorldEvent[];
}

/** 校验/操作失败。 */
export interface WorldSandboxFailure {
  readonly ok: false;
  readonly code: string;
  readonly message: string;
  readonly [key: string]: unknown;
}

/** 新增锚点的输入。 */
export interface WorldAnchorInput {
  readonly id: string;
  readonly kind: string;
  readonly text: string;
  readonly basis: string;
  readonly revealedTo?: readonly string[];
}

/** 提出事件的输入。 */
export interface WorldEventInput {
  readonly id: string;
  readonly node: string;
  readonly title: string;
  readonly summary: string;
  readonly timing: string;
  readonly cause: string;
  readonly effects?: readonly string[];
  readonly scope?: { readonly places?: readonly string[]; readonly holders?: readonly string[]; readonly window?: string };
  readonly perceptions?: readonly {
    readonly holder: string;
    readonly channel: string;
    readonly fragment?: string;
    readonly basis?: string;
  }[];
  readonly conflictsWith?: readonly string[];
  readonly resolvesAnchorIds?: readonly string[];
  readonly revealsSecretIds?: readonly string[];
  readonly authorDecision?: string;
  readonly speech?: readonly { readonly id: string; readonly speaker: string; readonly text: string }[];
}

/** 建立/撤回的结果提示。 */
export interface WorldChangeNote {
  readonly kind: 'anchor_conflict' | 'anchor_direction' | 'rule_bent' | 'secret_reveal' | 'hypothesis';
  readonly message: string;
  /** 相关锚点或事件；用于写手核对，不发给人物。 */
  readonly ids: readonly string[];
}

function object(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function label(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max && value.trim() === value
    && !/[\p{Cc}\u2028\u2029]/u.test(value);
}

function text(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max
    && !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u2028\u2029]/u.test(value);
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

/** 读取显式发言记录；结构或范围不明时整份拒绝，错误信息不回显原话。 */
function readSpeeches(raw: unknown, holders: readonly string[] | undefined): readonly WorldSpeech[] | string {
  if (!Array.isArray(raw) || raw.length > 50) return '发言记录必须是最多 50 条的数组';
  if (!Array.isArray(holders) || holders.length === 0) return '发言记录需要事件范围明确列出说者';
  const speeches: WorldSpeech[] = [];
  const ids = new Set<string>();
  for (const item of raw) {
    const row = object(item);
    if (row === undefined || !exactKeys(row, ['id', 'speaker', 'text'])
      || !label(row.id, 64) || !label(row.speaker, 80) || !text(row.text, 600)) {
      return '发言记录只接受 id、说者和实际说出的文本';
    }
    if (!holders.includes(row.speaker)) return '发言记录的说者必须在事件范围内';
    if (ids.has(row.id)) return `发言记录 ID 重复：${row.id}`;
    ids.add(row.id);
    speeches.push({ id: row.id, speaker: row.speaker, text: row.text });
  }
  return speeches;
}

function stringList(value: unknown, limit: number, width: number): value is string[] {
  return Array.isArray(value) && value.length <= limit && value.every(item => label(item, width))
    && new Set(value).size === value.length;
}

/** 锚点类别集合，供工具参数与校验共用。 */
export const WORLD_ANCHOR_KINDS: readonly WorldAnchorKind[] = ['hard', 'direction', 'authorized_blank', 'reserved', 'secret', 'bendable_rule'];
/** 感知渠道集合。 */
export const WORLD_PERCEPTION_CHANNELS: readonly WorldPerceptionChannel[] = ['saw', 'heard', 'half_heard', 'told', 'inferred', 'missed'];
/** 会随事件被解答、必须由作者保留的锚点类别。 */
const RESERVED_KINDS: readonly WorldAnchorKind[] = ['hard', 'reserved', 'secret'];

/**
 * 校验并规范化一份沙盘；坏文件整体拒绝，不半读。
 * @param raw 已解析的 JSON 值。
 */
export function parseWorldSandbox(raw: unknown): { readonly ok: true; readonly sandbox: WorldSandbox } | WorldSandboxFailure {
  const data = object(raw);
  if (data === undefined || data.version !== 1) return { ok: false, code: 'world_invalid', message: '世界沙盘需要 version=1' };
  if (!Array.isArray(data.anchors) || data.anchors.length > 200) return { ok: false, code: 'world_invalid', message: 'anchors 必须是最多 200 条的数组' };
  if (!Array.isArray(data.events) || data.events.length > 400) return { ok: false, code: 'world_invalid', message: 'events 必须是最多 400 条的数组' };
  const anchors: WorldAnchor[] = [];
  const anchorIds = new Set<string>();
  for (const item of data.anchors) {
    const anchor = object(item);
    if (anchor === undefined || !label(anchor.id, 64) || !WORLD_ANCHOR_KINDS.includes(anchor.kind as WorldAnchorKind)
      || !text(anchor.text, 1200) || !text(anchor.basis, 1000)
      || (anchor.revealedTo !== undefined && !stringList(anchor.revealedTo, 40, 80))) {
      return { ok: false, code: 'world_invalid', message: '锚点需要 id、类别、作者原话、来源；revealedTo 只能是人名列表' };
    }
    if (anchorIds.has(anchor.id)) return { ok: false, code: 'world_invalid', message: `锚点 ID 重复：${anchor.id}` };
    anchorIds.add(anchor.id);
    anchors.push({ id: anchor.id, kind: anchor.kind as WorldAnchorKind, text: anchor.text, basis: anchor.basis,
      ...(anchor.revealedTo === undefined ? {} : { revealedTo: anchor.revealedTo as string[] }) });
  }
  const events: WorldEvent[] = [];
  const eventIds = new Set<string>();
  for (const item of data.events) {
    const event = object(item);
    if (event === undefined || !label(event.id, 64) || !label(event.node, 80) || !text(event.title, 120)
      || !text(event.summary, 2000) || !text(event.timing, 300) || !text(event.cause, 1200)
      || !Array.isArray(event.effects) || !event.effects.every(effect => text(effect, 600))
      || !['hypothesis', 'established', 'withdrawn'].includes(String(event.status))
      || !Array.isArray(event.conflictsWith) || !event.conflictsWith.every(id => label(id, 64))
      || !Array.isArray(event.resolvesAnchorIds) || !event.resolvesAnchorIds.every(id => label(id, 64))
      || !Array.isArray(event.revealsSecretIds) || !event.revealsSecretIds.every(id => label(id, 64))
      || !Array.isArray(event.perceptions) || !text(event.createdAt, 40)) {
      return { ok: false, code: 'world_invalid', message: '事件字段不合法；假设与已发生必须显式分开' };
    }
    if (eventIds.has(event.id)) return { ok: false, code: 'world_invalid', message: `事件 ID 重复：${event.id}` };
    eventIds.add(event.id);
    const scope = object(event.scope) ?? {};
    const perceptions: WorldPerception[] = [];
    for (const rawPerception of event.perceptions) {
      const perception = object(rawPerception);
      if (perception === undefined || !label(perception.holder, 80)
        || !WORLD_PERCEPTION_CHANNELS.includes(perception.channel as WorldPerceptionChannel)
        || typeof perception.fragment !== 'string' || perception.fragment.length > 600
        || (perception.channel !== 'missed' && perception.fragment.trim().length === 0)
        || (perception.basis !== undefined && !text(perception.basis, 600))) {
        return { ok: false, code: 'world_invalid', message: '感知条目需要人物、渠道和实际片段' };
      }
      perceptions.push({ holder: perception.holder, channel: perception.channel as WorldPerceptionChannel,
        fragment: perception.fragment,
        ...(perception.basis === undefined ? {} : { basis: perception.basis as string }) });
    }
    let speech: readonly WorldSpeech[] | undefined;
    if (event.speech !== undefined) {
      const parsedSpeech = readSpeeches(event.speech, Array.isArray(scope.holders) ? scope.holders as string[] : undefined);
      if (typeof parsedSpeech === 'string') return { ok: false, code: 'world_invalid', message: parsedSpeech };
      speech = parsedSpeech;
    }
    events.push({
      id: event.id, node: event.node, title: event.title, summary: event.summary, timing: event.timing,
      cause: event.cause, effects: event.effects as string[],
      scope: {
        ...(scope.places === undefined ? {} : { places: scope.places as string[] }),
        ...(scope.holders === undefined ? {} : { holders: scope.holders as string[] }),
        ...(scope.window === undefined ? {} : { window: scope.window as string }),
      },
      status: event.status as WorldEventStatus,
      conflictsWith: event.conflictsWith as string[], resolvesAnchorIds: event.resolvesAnchorIds as string[],
      revealsSecretIds: event.revealsSecretIds as string[],
      ...(event.authorDecision === undefined ? {} : { authorDecision: String(event.authorDecision) }),
      perceptions,
      ...(speech === undefined ? {} : { speech }),
      createdAt: event.createdAt,
    });
  }
  return { ok: true, sandbox: { version: 1, anchors, events } };
}

/** 空沙盘。 */
export function emptyWorldSandbox(): WorldSandbox {
  return { version: 1, anchors: [], events: [] };
}

/**
 * 新增一条作者锚点。
 * @param sandbox 当前沙盘。
 * @param input 工具传入的锚点。
 */
export function addWorldAnchor(sandbox: WorldSandbox, input: WorldAnchorInput): WorldSandbox | WorldSandboxFailure {
  if (!label(input.id, 64)) return { ok: false, code: 'world_anchor_invalid', message: '锚点需要稳定 ID' };
  if (!WORLD_ANCHOR_KINDS.includes(input.kind as WorldAnchorKind)) {
    return { ok: false, code: 'world_anchor_invalid', message: '锚点类别必须是 hard/direction/authorized_blank/reserved/secret/bendable_rule' };
  }
  if (!text(input.text, 1200)) return { ok: false, code: 'world_anchor_invalid', message: '锚点要写作者原话或材料原句，不能是空概括' };
  if (!text(input.basis, 1000)) return { ok: false, code: 'world_anchor_invalid', message: '锚点要写明来源；没有来源的锚点不算作者锚点' };
  if (input.revealedTo !== undefined && !stringList(input.revealedTo, 40, 80)) {
    return { ok: false, code: 'world_anchor_invalid', message: 'revealedTo 只能是人名列表' };
  }
  if (sandbox.anchors.some(anchor => anchor.id === input.id)) {
    return { ok: false, code: 'world_anchor_exists', message: `锚点 ID 已存在：${input.id}` };
  }
  const anchor: WorldAnchor = {
    id: input.id, kind: input.kind as WorldAnchorKind, text: input.text, basis: input.basis,
    ...(input.revealedTo === undefined ? {} : { revealedTo: input.revealedTo }),
  };
  return { ...sandbox, anchors: [...sandbox.anchors, anchor] };
}

function normalizeScope(raw: WorldEventInput['scope']): WorldEventScope | WorldSandboxFailure {
  const scope = raw ?? {};
  const normalized: { places?: string[]; holders?: string[]; window?: string } = {};
  if (scope.places !== undefined) {
    if (!stringList(scope.places, 12, 120)) return { ok: false, code: 'world_event_invalid', message: 'scope.places 必须是去重的地名列表' };
    normalized.places = scope.places;
  }
  if (scope.holders !== undefined) {
    if (!stringList(scope.holders, 20, 80)) return { ok: false, code: 'world_event_invalid', message: 'scope.holders 必须是去重的人名列表' };
    normalized.holders = scope.holders;
  }
  if (scope.window !== undefined) {
    if (!text(scope.window, 200)) return { ok: false, code: 'world_event_invalid', message: 'scope.window 必须是简短时间窗' };
    normalized.window = scope.window;
  }
  return normalized;
}

/**
 * 提出一个世界事件。只能提出假设；建立要另走 `establishWorldEvent`。
 * @param sandbox 当前沙盘。
 * @param input 写手给出的事件。
 * @param now ISO 时间（由应用层注入，保持纯函数）。
 */
export function proposeWorldEvent(
  sandbox: WorldSandbox,
  input: WorldEventInput,
  now: string,
): { readonly ok: true; readonly sandbox: WorldSandbox; readonly event: WorldEvent; readonly notes: readonly WorldChangeNote[] }
  | WorldSandboxFailure {
  if (!label(input.id, 64)) return { ok: false, code: 'world_event_invalid', message: '事件需要稳定 ID' };
  if (sandbox.events.some(event => event.id === input.id)) {
    return { ok: false, code: 'world_event_exists', message: `事件 ID 已存在：${input.id}` };
  }
  for (const [key, value, max] of [['node', input.node, 80], ['title', input.title, 120], ['timing', input.timing, 300], ['cause', input.cause, 1200]] as const) {
    if (!text(value, max)) return { ok: false, code: 'world_event_invalid', message: `事件字段 ${key} 不能为空，也不能超过 ${max} 字` };
  }
  if (!text(input.summary, 2000)) return { ok: false, code: 'world_event_invalid', message: '事件要写清发生了什么或假设会发生什么' };
  const effects = input.effects ?? [];
  if (!Array.isArray(effects) || effects.length > 12 || !effects.every(effect => text(effect, 600))) {
    return { ok: false, code: 'world_event_invalid', message: 'effects 必须是最多 12 条非空短句' };
  }
  const scope = normalizeScope(input.scope);
  if ('ok' in scope) return scope;
  let speech: readonly WorldSpeech[] | undefined;
  if (input.speech !== undefined) {
    const parsedSpeech = readSpeeches(input.speech, scope.holders);
    if (typeof parsedSpeech === 'string') return { ok: false, code: 'world_event_invalid', message: parsedSpeech };
    speech = parsedSpeech;
  }

  const anchorById = new Map(sandbox.anchors.map(anchor => [anchor.id, anchor]));
  const conflictsWith = input.conflictsWith ?? [];
  const resolvesAnchorIds = input.resolvesAnchorIds ?? [];
  const revealsSecretIds = input.revealsSecretIds ?? [];
  for (const [key, ids] of [['conflictsWith', conflictsWith], ['resolvesAnchorIds', resolvesAnchorIds], ['revealsSecretIds', revealsSecretIds]] as const) {
    if (!stringList(ids, 20, 64)) return { ok: false, code: 'world_event_invalid', message: `${key} 必须是去重锚点 ID 列表` };
    const unknown = ids.find(id => !anchorById.has(id));
    if (unknown !== undefined) return { ok: false, code: 'world_anchor_unknown', message: `${key} 引用了不存在的锚点：${unknown}` };
  }
  const authorDecision = input.authorDecision === undefined ? undefined : input.authorDecision;
  if (authorDecision !== undefined && !text(authorDecision, 800)) {
    return { ok: false, code: 'world_event_invalid', message: 'authorDecision 只能是作者授权原话' };
  }

  const notes: WorldChangeNote[] = [];
  // 硬约束、保留决定与秘密都由作者保留；写手要动它们，必须明确引用作者授权原话。
  const isAnchor = (id: string): id is string => anchorById.has(id);
  const blocked = conflictsWith.filter(isAnchor).map(id => anchorById.get(id) as WorldAnchor)
    .filter(anchor => RESERVED_KINDS.includes(anchor.kind));
  const resolved = resolvesAnchorIds.filter(isAnchor).map(id => anchorById.get(id) as WorldAnchor)
    .filter(anchor => anchor.kind === 'reserved');
  if ((blocked.length > 0 || resolved.length > 0) && authorDecision === undefined) {
    return {
      ok: false, code: 'world_requires_author_decision',
      message: `这次事件会改动作者保留的设定（${[...blocked, ...resolved].map(anchor => anchor.id).join('、')}）；请先取得作者明确授权，并引用原话，不能自行改写`,
      anchors: [...blocked, ...resolved].map(anchor => anchor.kind),
    };
  }
  for (const anchor of blocked) {
    notes.push({ kind: 'anchor_conflict', message: `与作者锚点冲突，已按作者授权记录：${anchor.text}`, ids: [anchor.id] });
  }
  for (const anchor of resolved) {
    notes.push({ kind: 'anchor_conflict', message: `建立了作者保留决定：${anchor.text}`, ids: [anchor.id] });
  }
  for (const id of conflictsWith) {
    const anchor = anchorById.get(id);
    if (anchor?.kind === 'direction') {
      notes.push({ kind: 'anchor_direction', message: `偏离当前方向（作者可随时改）：${anchor.text}`, ids: [id] });
    }
    if (anchor?.kind === 'bendable_rule') {
      notes.push({ kind: 'rule_bent', message: `有人违反了世间规矩，不等于规矩不存在：${anchor.text}`, ids: [id] });
    }
  }
  for (const id of revealsSecretIds) {
    const anchor = anchorById.get(id);
    if (anchor?.kind === 'secret') {
      notes.push({ kind: 'secret_reveal', message: '这条会揭开作者保留的秘密；只按已允许的人投递', ids: [id] });
    }
  }

  const perceptions: WorldPerception[] = [];
  for (const raw of input.perceptions ?? []) {
    if (!label(raw.holder, 80)) return { ok: false, code: 'world_event_invalid', message: '感知条目缺少人物' };
    if (!WORLD_PERCEPTION_CHANNELS.includes(raw.channel as WorldPerceptionChannel)) {
      return { ok: false, code: 'world_event_invalid', message: '感知渠道必须是 saw/heard/half_heard/told/inferred/missed' };
    }
    const channel = raw.channel as WorldPerceptionChannel;
    const fragment = raw.fragment ?? '';
    if (channel !== 'missed' && !text(fragment, 600)) {
      return { ok: false, code: 'world_event_invalid', message: `给 ${raw.holder} 的感知要写本人实际接触到的片段` };
    }
    if (channel === 'missed' && fragment !== '') {
      return { ok: false, code: 'world_event_invalid', message: '没有察觉时不传片段，避免把内容塞给人物' };
    }
    if ((channel === 'saw' || channel === 'heard' || channel === 'half_heard') && !input.summary.includes(fragment) && !effects.some(effect => effect.includes(fragment))) {
      return { ok: false, code: 'world_perception_fragment_missing', message: `给 ${raw.holder} 的片段必须出现在事件实际可见闻的内容里：${fragment}` };
    }
    if (raw.basis !== undefined && !text(raw.basis, 600)) {
      return { ok: false, code: 'world_event_invalid', message: '感知依据只能是简短原句或说明' };
    }
    if (perceptions.some(item => item.holder === raw.holder)) {
      return { ok: false, code: 'world_event_invalid', message: `同一事件对 ${raw.holder} 只能声明一条感知` };
    }
    perceptions.push({ holder: raw.holder, channel, fragment,
      ...(raw.basis === undefined ? {} : { basis: raw.basis }) });
  }

  const event: WorldEvent = {
    id: input.id, node: input.node, title: input.title, summary: input.summary, timing: input.timing,
    cause: input.cause, effects, scope, status: 'hypothesis', conflictsWith, resolvesAnchorIds, revealsSecretIds,
    ...(authorDecision === undefined ? {} : { authorDecision }),
    perceptions,
    ...(speech === undefined ? {} : { speech }),
    createdAt: now,
  };
  notes.push({ kind: 'hypothesis', message: '已记为假设，不进入人物投递；要成为已发生另走 establish', ids: [event.id] });
  return { ok: true, sandbox: { ...sandbox, events: [...sandbox.events, event] }, event, notes };
}

/**
 * 把一个假设建立为已发生。只改这一条；同接点的其它假设保持原样。
 * @param sandbox 当前沙盘。
 * @param eventId 要建立的事件。
 */
export function establishWorldEvent(
  sandbox: WorldSandbox,
  eventId: string,
): { readonly ok: true; readonly sandbox: WorldSandbox; readonly event: WorldEvent } | WorldSandboxFailure {
  const target = sandbox.events.find(event => event.id === eventId);
  if (target === undefined) return { ok: false, code: 'world_event_unknown', message: `没有这个事件：${eventId}` };
  if (target.status === 'established') return { ok: false, code: 'world_event_already_established', message: '这件事此前已建立为发生' };
  if (target.status === 'withdrawn') return { ok: false, code: 'world_event_withdrawn', message: '这件事已撤回；要改走另一条假设，请重新提出' };
  const event: WorldEvent = { ...target, status: 'established' };
  return { ok: true, sandbox: { ...sandbox, events: sandbox.events.map(item => item.id === eventId ? event : item) }, event };
}

/**
 * 撤回一个事件；它和它投递过的片断都不再有效。
 * @param sandbox 当前沙盘。
 * @param eventId 要撤回的事件。
 */
export function withdrawWorldEvent(sandbox: WorldSandbox, eventId: string): WorldSandbox | WorldSandboxFailure {
  const target = sandbox.events.find(event => event.id === eventId);
  if (target === undefined) return { ok: false, code: 'world_event_unknown', message: `没有这个事件：${eventId}` };
  if (target.status === 'withdrawn') return { ok: false, code: 'world_event_withdrawn', message: '这件事已经撤回' };
  return { ...sandbox, events: sandbox.events.map(event => event.id === eventId ? { ...event, status: 'withdrawn' } : event) };
}

/** 一个角色实际能拿到的感知条目。 */
export interface WorldPerceived {
  readonly eventId: string;
  readonly title: string;
  readonly timing: string;
  readonly channel: WorldPerceptionChannel;
  /** 没有察觉时为空串；其余是本人实际接触到的片段。 */
  readonly fragment: string;
}

/**
 * 按人裁切已发生事件；假设、撤回、没察觉和未揭秘密都不投。
 * 不返回“藏了几条”之类的计数：隐藏条数本身也是泄漏。
 * @param sandbox 当前沙盘。
 * @param holder 人物姓名。
 */
export function perceptionsFor(sandbox: WorldSandbox, holder: string): readonly WorldPerceived[] {
  const result: WorldPerceived[] = [];
  for (const event of sandbox.events) {
    if (event.status !== 'established') continue;
    const perception = event.perceptions.find(item => item.holder === holder);
    if (perception === undefined || perception.channel === 'missed') continue;
    const hiddenBySecret = event.revealsSecretIds.some(id => {
      const secret = sandbox.anchors.find(anchor => anchor.id === id);
      return secret !== undefined && secret.revealedTo?.includes(holder) !== true;
    });
    if (hiddenBySecret) {
      // 秘密还没对本人揭晓：不给内容，也不用一条注记提示“这里有秘密”。
      continue;
    }
    result.push({ eventId: event.id, title: event.title, timing: event.timing, channel: perception.channel, fragment: perception.fragment });
  }
  return result;
}

/** 面向上层/工具的公开事件视图；显式本人发言不从这里新增透传。 */
export type WorldEventView = Omit<WorldEvent, 'speech'>;

/** 去掉仅用于试读交接核对的发言记录。 */
export function worldEventView(event: WorldEvent): WorldEventView {
  const { speech: _speech, ...view } = event;
  return view;
}

/** 沙盘状态摘要（给主写手看；不进人物上下文）。 */
export interface WorldSandboxSummary {
  readonly anchors: readonly WorldAnchor[];
  readonly hypotheses: readonly WorldEventView[];
  readonly established: readonly WorldEventView[];
  readonly withdrawn: readonly WorldEventView[];
}

/** 按状态分开列出，便于写手核对假设与已发生的边界。 */
export function summarizeWorldSandbox(sandbox: WorldSandbox): WorldSandboxSummary {
  const view = (status: WorldEventStatus): WorldEventView[] =>
    sandbox.events.filter(event => event.status === status).map(worldEventView);
  return {
    anchors: sandbox.anchors,
    hypotheses: view('hypothesis'),
    established: view('established'),
    withdrawn: view('withdrawn'),
  };
}
