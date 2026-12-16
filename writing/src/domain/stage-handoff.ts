/**
 * 指定旧任务的幕后场记只读交接。
 *
 * 只认作者手放的 `.writing/work/stage-handoff.json`；插件不创建、不改写它。
 * 交接只选旧沙盘里已经发生、确实听见、对本人可见的原文片段；主笔只拿上场事实，
 * 演员只拿自己听见过的 `priorHeard`。这里不读作品正文、工作记录或其它旧稿。
 */

import { WORK_DIR } from './project.js';
import { perceptionsFor } from './world-sandbox.js';
import type { WorldSandbox } from './world-sandbox.js';

export const STAGE_HANDOFF_PATH = `${WORK_DIR}/stage-handoff.json`;
export const STAGE_HANDOFF_NOTE = '作者指定的旧任务只读交接：以下只是上场事实、时间和谁听过什么，只作上场依据；不是本场刚发生或刚听见的事。人物旧闻会由程序自动投给本人，position 只需交代眼下，不要在 position/perceptions 重投。不要把它们硬写成线索，也不要再塞成本场听闻。';
const MAX_ENTRIES = 200;

/** v1 的完整听闻保持原格式；v2 显式区分有来源整句与未辨声源的片段。 */
type HearingSource =
  | { readonly from: string; readonly channel?: never }
  | { readonly channel: 'half_heard'; readonly from?: never };

export type StageHandoffEntry = { readonly eventId: string; readonly holder: string } & (
  | { readonly channel?: 'heard'; readonly from: string }
  | { readonly channel: 'half_heard'; readonly from?: never }
);

/** v3 只按旧事件和发言 ID 选择本人原话，不能携带说者、正文或限制开关。 */
export interface StageHandoffSaidSelector {
  readonly eventId: string;
  readonly speechId: string;
}

export interface StageHandoffFile {
  readonly version: 1 | 2 | 3;
  readonly projectId: string;
  readonly branchId: string;
  readonly chapterId: string;
  readonly revisionId: string;
  readonly sourceContinuationId: string;
  readonly worldSha256: string;
  readonly entries: readonly StageHandoffEntry[];
  readonly said?: readonly StageHandoffSaidSelector[];
}

/** 当前任务工作记录里只存选择绑定；不存旧内容，也不改交接文件。 */
export interface StageHandoffStamp {
  readonly handoffSha256: string;
  readonly sourceContinuationId: string;
  readonly worldSha256: string;
}

export type StageHandoffHeard = HearingSource & {
  readonly timing: string;
  readonly fragment: string;
};

/** 仅进程内给开场的重叠检查提供未闻片段；不进入 actor packet，也不改变交接文件或可见返回字段。 */
const unseenPartsByPrior = new WeakMap<StageHandoffHeard, readonly string[]>();

export function stageHandoffUnseenParts(heard: StageHandoffHeard): readonly string[] {
  return heard.channel === 'half_heard' ? unseenPartsByPrior.get(heard) ?? [] : [];
}

export type StageHandoffFactHeard = HearingSource & {
  readonly holder: string;
  readonly fragment: string;
};

export interface StageHandoffFact {
  readonly title: string;
  readonly summary: string;
  readonly timing: string;
  readonly heard: readonly StageHandoffFactHeard[];
}

/** 解析出的旧任务发言选择；只在程序内用于限制核对，不直接整对象交给演员。 */
export interface StageHandoffSaidFact {
  readonly eventId: string;
  readonly speechId: string;
  readonly speaker: string;
  readonly timing: string;
  readonly text: string;
}

export interface StageHandoffResolved {
  readonly facts: readonly StageHandoffFact[];
  readonly priorHeard: ReadonlyMap<string, readonly StageHandoffHeard[]>;
  readonly said?: readonly StageHandoffSaidFact[];
}

export interface StageHandoffFailure {
  readonly ok: false;
  readonly code: string;
  readonly message: string;
  readonly [key: string]: unknown;
}

export interface StageHandoffTarget {
  readonly projectId: string;
  readonly branchId: string;
  readonly chapterId: string;
  readonly revisionId: string;
  readonly continuationId?: string;
}

function object(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function label(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max
    && value.trim() === value && !/[\p{Cc}\u2028\u2029]/u.test(value);
}

function stripBoundaryPunctuation(value: string): string {
  return value.replace(/^[\s\p{P}]+/u, '').replace(/[\s\p{P}]+$/u, '');
}

/** 半句之外、由同事件完整 heard 可对照出的未见片段；只去掉边界标点/空白后保留至少两个字。 */
function unseenPartsOf(full: string, half: string): readonly string[] {
  const at = full.indexOf(half);
  if (at < 0 || full === half) return [];
  const before = at > 0 ? full.slice(0, at) : '';
  const after = full.slice(at + half.length);
  return [before, after]
    .map(stripBoundaryPunctuation)
    .filter(part => [...part].length >= 2);
}

function meaningfulSpeechText(text: string): string | undefined {
  const normalized = stripBoundaryPunctuation(text);
  return [...normalized].length >= 2 ? normalized : undefined;
}

/** 用于时点核对：保留整句与按句/分句边界切出的有意义片段，避免只查整段全文。 */
function speechTimingParts(text: string): readonly string[] {
  const whole = meaningfulSpeechText(text);
  if (whole === undefined) return [];
  const segments = whole.split(/[。！？!?；;，,、：:\r\n]+/u)
    .map(stripBoundaryPunctuation)
    .filter(part => [...part].length >= 2);
  return [...new Set([whole, ...segments])];
}

interface TimingSpeechAuthorization {
  readonly fragments: readonly string[];
  readonly fullSpeechIds: ReadonlySet<string>;
}

/**
 * 针对一个实际接收者，核对时点是否夹带其未听/未选的显式发言内容。
 * 不能只看事件是否另有听全者；同一句的未听尾句对所有只听到前段的接收者都不可见。
 */
function speechTimingContentLeaks(
  event: WorldSandbox['events'][number],
  auth: TimingSpeechAuthorization,
): boolean {
  for (const speech of event.speech ?? []) {
    if (auth.fullSpeechIds.has(speech.id)) continue;
    if (auth.fragments.some(fragment => fragment.includes(speech.text))) continue;
    const related = auth.fragments.filter(fragment => speech.text.includes(fragment));
    const hidden = related.length > 0
      ? related.flatMap(fragment => unseenPartsOf(speech.text, fragment))
      : [speech.text];
    for (const part of hidden) {
      if (speechTimingParts(part).some(segment => event.timing.includes(segment))) return true;
    }
  }
  return false;
}

/** 最终演员材料复核：按实际可交付的本人发言 ID 与 heard 片段检查时点。 */
export function stageSpeechTimingContentLeaks(
  event: WorldSandbox['events'][number],
  authorizedSpeechIds: ReadonlySet<string>,
  authorizedFragments: readonly string[],
): boolean {
  return speechTimingContentLeaks(event, {
    fullSpeechIds: authorizedSpeechIds,
    fragments: authorizedFragments,
  });
}

/** 旧事件有显式发言时，听闻片段的来源不能改写成另一个说者。 */
function heardSpeechSourceConflicts(
  event: WorldSandbox['events'][number],
  from: string,
  fragment: string,
): boolean {
  const matching = (event.speech ?? []).filter(speech => speech.text.includes(fragment));
  return matching.length > 0 && !matching.some(speech => speech.speaker === from);
}

/** 发言时点只作时间说明，不能夹带其他在场者姓名或旧事件里的说话原文。 */
function speechTimingLeaks(
  event: WorldSandbox['events'][number],
  speaker: string,
): boolean {
  const holders = Array.isArray(event.scope.holders) ? event.scope.holders : [];
  if (holders.some(name => !label(name, 80) || (name !== speaker && event.timing.includes(name)))) return true;
  if ((event.speech ?? []).some(speech => {
    const whole = meaningfulSpeechText(speech.text);
    return whole !== undefined && event.timing.includes(whole);
  })) return true;
  return false;
}

function hash(value: unknown): value is string {
  return typeof value === 'string' && /^sha256:[0-9a-f]{64}$/u.test(value);
}

function continuationId(value: unknown): value is string {
  return label(value, 80) && /^[A-Za-z0-9_-]+$/u.test(value);
}

function failure(code: string, message: string): StageHandoffFailure {
  return { ok: false, code, message };
}

/**
 * 严格解析交接文件。多字段、少字段、错类型、重复事件/人物、坏哈希都不猜。
 */
export function parseStageHandoff(raw: unknown): { readonly ok: true; readonly handoff: StageHandoffFile } | StageHandoffFailure {
  const data = object(raw);
  if (data === undefined) return failure('stage_handoff_invalid', '交接文件必须是 JSON 对象');
  if (data.version !== 1 && data.version !== 2 && data.version !== 3) return failure('stage_handoff_invalid', '交接文件需要 version=1、2 或 3');
  const keys = data.version === 3
    ? ['version', 'projectId', 'branchId', 'chapterId', 'revisionId', 'sourceContinuationId', 'worldSha256', 'entries', 'said'] as const
    : ['version', 'projectId', 'branchId', 'chapterId', 'revisionId', 'sourceContinuationId', 'worldSha256', 'entries'] as const;
  if (!exactKeys(data, keys)) return failure('stage_handoff_invalid', `交接文件字段必须严格为 ${keys.join('/')}`);
  if (!label(data.projectId, 160) || !label(data.branchId, 160) || !label(data.chapterId, 160)) {
    return failure('stage_handoff_invalid', '交接文件的作品、支线、章节标识缺失或不合法');
  }
  if (!hash(data.revisionId)) return failure('stage_handoff_invalid', 'revisionId 必须是 sha256: 加 64 位小写十六进制');
  if (!continuationId(data.sourceContinuationId)) return failure('stage_handoff_invalid', 'sourceContinuationId 不合法');
  if (!hash(data.worldSha256)) return failure('stage_handoff_invalid', 'worldSha256 必须是 sha256: 加 64 位小写十六进制');
  if (!Array.isArray(data.entries) || data.entries.length > MAX_ENTRIES) {
    return failure('stage_handoff_invalid', `entries 必须是最多 ${String(MAX_ENTRIES)} 条的数组`);
  }
  const entries: StageHandoffEntry[] = [];
  const seen = new Set<string>();
  const versionedHeard = data.version === 2 || data.version === 3;
  for (const item of data.entries) {
    const row = object(item);
    if (row === undefined || !label(row.eventId, 64) || !label(row.holder, 80)) {
      return failure('stage_handoff_invalid', '交接条目需要有效的 eventId 与 holder');
    }
    const pair = { eventId: row.eventId, holder: row.holder };
    if (versionedHeard && row.channel === 'half_heard') {
      if (!exactKeys(row, ['eventId', 'holder', 'channel'])) {
        return failure('stage_handoff_invalid', '匿名半句只选事件和接收者，不允许另填来源或片段');
      }
      entries.push({ ...pair, channel: 'half_heard' });
    } else {
      const fields = data.version === 1 ? ['eventId', 'holder', 'from'] : ['eventId', 'holder', 'channel', 'from'];
      if (!exactKeys(row, fields) || !label(row.from, 80) || (versionedHeard && row.channel !== 'heard')) {
        return failure('stage_handoff_invalid', '完整听闻需要符合相应版本的来源和渠道');
      }
      entries.push({ ...pair, from: row.from, ...(versionedHeard ? { channel: 'heard' as const } : {}) });
    }
    const key = `${row.eventId}\u0000${row.holder}`;
    if (seen.has(key)) return failure('stage_handoff_invalid', '同一事件同一人物在交接条目里只能出现一次');
    seen.add(key);
  }
  let said: StageHandoffSaidSelector[] | undefined;
  if (data.version === 3) {
    if (!Array.isArray(data.said) || data.said.length > MAX_ENTRIES) {
      return failure('stage_handoff_invalid', `said 必须是最多 ${String(MAX_ENTRIES)} 条的数组`);
    }
    const seenSaid = new Set<string>();
    said = [];
    for (const item of data.said) {
      const row = object(item);
      if (row === undefined || !exactKeys(row, ['eventId', 'speechId'])
        || !label(row.eventId, 64) || !label(row.speechId, 64)) {
        return failure('stage_handoff_invalid', 'said 只选 eventId 和 speechId，不允许另填说者、正文、时点或限制开关');
      }
      const key = `${row.eventId}\u0000${row.speechId}`;
      if (seenSaid.has(key)) return failure('stage_handoff_invalid', '同一事件同一发言在交接里只能出现一次');
      seenSaid.add(key);
      said.push({ eventId: row.eventId, speechId: row.speechId });
    }
  }
  return {
    ok: true,
    handoff: {
      version: data.version,
      projectId: data.projectId,
      branchId: data.branchId,
      chapterId: data.chapterId,
      revisionId: data.revisionId,
      sourceContinuationId: data.sourceContinuationId,
      worldSha256: data.worldSha256,
      entries,
      ...(said === undefined ? {} : { said }),
    },
  };
}

/** 严格解析工作记录里的选择绑定；没有交接的任务不应有它。 */
export function parseStageHandoffStamp(raw: unknown): { readonly ok: true; readonly stamp: StageHandoffStamp } | StageHandoffFailure {
  const data = object(raw);
  if (data === undefined || !exactKeys(data, ['handoffSha256', 'sourceContinuationId', 'worldSha256'])) {
    return failure('stage_handoff_stamp_invalid', '工作记录里的交接绑定不合法；请重新开始并重新确认来源版本');
  }
  if (!hash(data.handoffSha256) || !hash(data.worldSha256) || !continuationId(data.sourceContinuationId)) {
    return failure('stage_handoff_stamp_invalid', '工作记录里的交接绑定不合法；请重新开始并重新确认来源版本');
  }
  return {
    ok: true,
    stamp: {
      handoffSha256: data.handoffSha256,
      sourceContinuationId: data.sourceContinuationId,
      worldSha256: data.worldSha256,
    },
  };
}

/** 同作品、同支线、同章、同版本；来源不能是当前任务自己。 */
export function validateStageHandoffTarget(
  handoff: StageHandoffFile,
  target: StageHandoffTarget,
): { readonly ok: true } | StageHandoffFailure {
  if (handoff.projectId !== target.projectId || handoff.branchId !== target.branchId
    || handoff.chapterId !== target.chapterId || handoff.revisionId !== target.revisionId) {
    return failure('stage_handoff_target_mismatch', '交接文件指定的作品、支线、前章或版本与当前任务不一致；请重新确认来源版本');
  }
  if (target.continuationId !== undefined && handoff.sourceContinuationId === target.continuationId) {
    return failure('stage_handoff_target_mismatch', '交接来源必须是旧任务，不能指向当前任务自己；请重新确认来源版本');
  }
  return { ok: true };
}

/**
 * 把交接条目裁成逐人旧闻和主笔极简上场事实。
 * @param handoff 已解析的交接选择。
 * @param sandbox 已校验哈希的旧沙盘。
 */
export function resolveStageHandoff(
  handoff: StageHandoffFile,
  sandbox: WorldSandbox,
): { readonly ok: true; readonly resolved: StageHandoffResolved } | StageHandoffFailure {
  const events = new Map(sandbox.events.map(event => [event.id, event]));
  const anchors = new Map(sandbox.anchors.map(anchor => [anchor.id, anchor]));
  const facts = new Map<string, { title: string; summary: string; timing: string; heard: StageHandoffFactHeard[] }>();
  const prior = new Map<string, StageHandoffHeard[]>();
  const priorSeen = new Map<string, Set<string>>();
  const selectedSaid: StageHandoffSaidFact[] = [];

  for (const entry of handoff.entries) {
    const event = events.get(entry.eventId);
    if (event === undefined) {
      return failure('stage_handoff_entry_invalid', `交接条目引用了旧沙盘里不存在的事件：${entry.eventId}；请重新确认来源版本`);
    }
    if (event.status !== 'established') {
      return failure('stage_handoff_entry_invalid', `事件 ${entry.eventId} 还没有发生或已经撤回；请重新确认来源版本`);
    }
    const holders = event.perceptions.map(item => item.holder);
    if (holders.length !== new Set(holders).size) {
      return failure('stage_handoff_entry_invalid', `事件 ${entry.eventId} 里同一人物有多条感知，原文归属有歧义；整份交接请重新确认来源版本`);
    }
    const perception = event.perceptions.find(item => item.holder === entry.holder);
    const channel = entry.channel ?? 'heard';
    if (perception === undefined || perception.channel !== channel) {
      return failure('stage_handoff_entry_invalid', `${entry.holder} 在事件 ${entry.eventId} 中没有明确听见的原文片段；请重新确认来源版本`);
    }
    if (!event.summary.includes(perception.fragment) && !event.effects.some(effect => effect.includes(perception.fragment))) {
      return failure('stage_handoff_entry_invalid', `事件 ${entry.eventId} 的听闻片段不是事件摘要或影响里的原文连续片段，不能当作旧闻；请重新确认来源版本`);
    }
    let source: HearingSource;
    let halfUnseen: readonly string[] = [];
    if (entry.channel === 'half_heard') {
      // 匿名是独立的证据形态，不从摘要、同场人或整句持有人猜来源。
      const holders = event.scope.holders;
      if ((handoff.version !== 2 && handoff.version !== 3) || !Array.isArray(holders) || !holders.includes(entry.holder)
        || !event.summary.includes(entry.holder)) {
        return failure('stage_handoff_entry_invalid', '半句旧闻缺少本人在原事件中的归属依据');
      }
      // timing 会直接交给演员。拒绝明显混入其他人姓名或完整话语的时点，不改写原文。
      const unseen = new Set<string>();
      for (const item of event.perceptions) {
        if (item.channel !== 'heard') continue;
        for (const part of unseenPartsOf(item.fragment, perception.fragment)) unseen.add(part);
      }
      halfUnseen = [...unseen];
      if (holders.some(name => !label(name, 80) || (name !== entry.holder && event.timing.includes(name)))
        || event.perceptions.some(item => {
          if (item.channel !== 'heard') return false;
          const whole = meaningfulSpeechText(item.fragment);
          return whole !== undefined && event.timing.includes(whole);
        })
        || halfUnseen.some(part => event.timing.includes(part))) {
        return failure('stage_handoff_entry_invalid', '半句旧闻的时点夹带人物或话语，请重新核实');
      }
      source = { channel: 'half_heard' };
    } else {
      if (entry.from === entry.holder) {
        return failure('stage_handoff_entry_invalid', `${entry.holder} 不能把自己写成旧闻的来源；请重新确认来源版本`);
      }
      if (!Array.isArray(event.scope.holders) || !event.scope.holders.includes(entry.from)) {
        return failure('stage_handoff_entry_invalid', `事件 ${entry.eventId} 的 scope.holders 不包含来源 ${entry.from}；请重新确认来源版本`);
      }
      if (!event.summary.includes(entry.holder) || !event.summary.includes(entry.from)) {
        return failure('stage_handoff_entry_invalid', `事件 ${entry.eventId} 的摘要没有同时写明 ${entry.holder} 和来源 ${entry.from}；请重新确认来源版本`);
      }
      if (heardSpeechSourceConflicts(event, entry.from, perception.fragment)) {
        return failure('stage_handoff_entry_invalid', `事件 ${entry.eventId} 的听闻来源与显式发言记录不一致；不能改写说者；请重新确认来源版本`);
      }
      source = { from: entry.from };
    }
    for (const secretId of event.revealsSecretIds) {
      if (!anchors.has(secretId)) {
        return failure('stage_handoff_entry_invalid', `事件 ${entry.eventId} 引用了不存在的秘密锚点；请重新确认来源版本`);
      }
    }
    const visible = perceptionsFor(sandbox, entry.holder).some(item =>
      item.eventId === entry.eventId && item.channel === channel && item.fragment === perception.fragment);
    if (!visible) {
      return failure('stage_handoff_entry_invalid', `事件 ${entry.eventId} 未向 ${entry.holder} 揭晓或本人不可见；不能注入旧闻；请重新确认来源版本`);
    }

    let fact = facts.get(event.id);
    if (fact === undefined) {
      fact = { title: event.title, summary: event.summary, timing: event.timing, heard: [] };
      facts.set(event.id, fact);
    }
    fact.heard.push({ holder: entry.holder, ...source, fragment: perception.fragment });

    const seen = priorSeen.get(entry.holder) ?? new Set<string>();
    const key = JSON.stringify([channel, source.from, event.timing, perception.fragment]);
    if (!seen.has(key)) {
      seen.add(key);
      priorSeen.set(entry.holder, seen);
      const list = prior.get(entry.holder) ?? [];
      const priorItem: StageHandoffHeard = { ...source, timing: event.timing, fragment: perception.fragment };
      if (entry.channel === 'half_heard') unseenPartsByPrior.set(priorItem, halfUnseen);
      list.push(priorItem);
      prior.set(entry.holder, list);
    }
  }

  for (const selected of handoff.said ?? []) {
    const event = events.get(selected.eventId);
    if (event === undefined) {
      return failure('stage_handoff_entry_invalid', `发言选择引用了旧沙盘里不存在的事件：${selected.eventId}；请重新确认来源版本`);
    }
    if (event.status !== 'established') {
      return failure('stage_handoff_entry_invalid', `发言选择引用的事件 ${selected.eventId} 还没有发生或已经撤回；请重新确认来源版本`);
    }
    const speech = (event.speech ?? []).find(item => item.id === selected.speechId);
    if (speech === undefined) {
      return failure('stage_handoff_entry_invalid', `事件 ${selected.eventId} 没有这条显式发言记录；请重新确认来源版本`);
    }
    if (!Array.isArray(event.scope.holders) || !event.scope.holders.includes(speech.speaker)) {
      return failure('stage_handoff_entry_invalid', `发言记录 ${selected.speechId} 的说者不在事件范围内；请重新确认来源版本`);
    }
    for (const secretId of event.revealsSecretIds) {
      if (!anchors.has(secretId)) {
        return failure('stage_handoff_entry_invalid', `事件 ${selected.eventId} 引用了不存在的秘密锚点；请重新确认来源版本`);
      }
    }
    const hiddenBySecret = event.revealsSecretIds.some(id => {
      const secret = anchors.get(id);
      return secret !== undefined && secret.revealedTo?.includes(speech.speaker) !== true;
    });
    if (hiddenBySecret) {
      return failure('stage_handoff_entry_invalid', `发言记录 ${selected.speechId} 未向说者揭晓；不能交还旧话；请重新确认来源版本`);
    }
    if (speechTimingLeaks(event, speech.speaker)) {
      return failure('stage_handoff_entry_invalid', '发言旧话的时点夹带隐藏信息，请重新核实来源版本');
    }
    selectedSaid.push({
      eventId: event.id,
      speechId: speech.id,
      speaker: speech.speaker,
      timing: event.timing,
      text: speech.text,
    });
  }

  // 时点会随每个实际材料条目交给对应演员；按收件人核对未听尾句、未选他人话语。
  const timingAuth = new Map<string, Map<string, { fragments: string[]; fullSpeechIds: Set<string> }>>();
  const authFor = (eventId: string, holder: string) => {
    const byHolder = timingAuth.get(eventId) ?? new Map<string, { fragments: string[]; fullSpeechIds: Set<string> }>();
    timingAuth.set(eventId, byHolder);
    const existing = byHolder.get(holder) ?? { fragments: [], fullSpeechIds: new Set<string>() };
    byHolder.set(holder, existing);
    return existing;
  };
  for (const entry of handoff.entries) {
    const event = events.get(entry.eventId);
    if (event === undefined) continue;
    const perception = event.perceptions.find(item => item.holder === entry.holder);
    if (perception === undefined) continue;
    authFor(event.id, entry.holder).fragments.push(perception.fragment);
  }
  for (const selected of handoff.said ?? []) {
    const event = events.get(selected.eventId);
    if (event === undefined) continue;
    const speech = (event.speech ?? []).find(item => item.id === selected.speechId);
    if (speech === undefined) continue;
    authFor(event.id, speech.speaker).fullSpeechIds.add(speech.id);
  }
  for (const [eventId, byHolder] of timingAuth) {
    const event = events.get(eventId);
    if (event === undefined) continue;
    for (const auth of byHolder.values()) {
      if (speechTimingContentLeaks(event, auth)) {
        return failure('stage_handoff_entry_invalid', '旧任务发言的时点夹带未听或未选内容，请重新核实来源版本');
      }
    }
  }

  return {
    ok: true,
    resolved: {
      facts: [...facts.values()],
      priorHeard: prior,
      ...(selectedSaid.length === 0 ? {} : { said: selectedSaid }),
    },
  };
}
