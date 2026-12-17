/**
 * 并行 04｜B 动作归属：只核对“上一拍最后选用里的动作”与“本次已核转送回执”。
 *
 * 仅测试辅助，不是产品 API；不读盘、不联网、不留缓存、不修改 045 产品。
 * 输入是工具值：最后一次成功 select 的回包、本次成功 next 的回包、调用时原序 views。
 * 输出只含编号与有限枚举，不回显正文、人物、候选 ID、私念或路径。
 *
 * 口径（与 0.2.45 的 B 层 selectActionSources / actionReceipt 对齐，但只读工具值）：
 * - 只接成功的 select/next；同 sceneId、拍次相邻；回执 scope 为 stage_next_only 且拍次相符。
 * - 动作项只来自 select.selected 原序里的 act（非空 text）或带非空 actionText 的 speak；
 *   纯说、沉默、propose 跳过，但 selectedIndex 保持过滤前的原序；选用 ID 必须唯一。
 * - 每个动作的“可见转送”只按 views 原序里 fromCandidateId 精确匹配且渠道为 saw 的项；
 *   单动作（act）未写 channel（缺省/空串/纯空白/null）按原规则补 saw；
 *   同刻说做（with_speech）的转发必须显式 heard/half_heard/saw，缺 channel 或 told/inferred 不是
 *   045 能成功发出的转送，按不自洽返回 null；话由 heard/half_heard 等渠道转出时不算动作可见。
 * - origin 与每条视图的 receipt 都只照录 next.actionReceipt 的原值，二者独立；
 *   本函数不重核实际请求（那是 C 证据），也不把缺凭据补成 verified。
 * - next.rows / evidence / privateNotes / 正文与片段文字都不参与归属；不从新拍候选猜旧拍身份，不按同字合并。
 *   接收者、片段和依据须非空，归属只按 fromCandidateId、channel 与原序，不以片段内容或认源猜测；
 *   实际请求收件与否由 C 证据核对（本函数只照录回执里的 receipt）。
 * - 无动作、无适用回执、回执结构/拍次/原序/一一对应/视图映射有任何不符，一律返回 null；畸形输入不抛错。
 * - 边界：只能发现工具值/回执之间的结构矛盾；不能证明“自洽同号”的回执本身为真，也不证明动作完成、
 *   人物感受、稿面采用或世界后果。回执里的 verified/unknown 只照录，不由本函数重签或升级。
 */

const FORMS = new Set(['act', 'with_speech']);
const CHECKS = new Set(['verified', 'unknown']);
const OUTCOMES = new Set(['speak', 'act', 'propose', 'silent']);
const CHANNELS = new Set(['saw', 'heard', 'half_heard', 'told', 'inferred']);
const SCOPES = new Set(['stage_next_only']);

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isText(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function isPositiveSafeInteger(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

function isNonNegativeSafeInteger(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** 缺省/空串/纯空白/null 按“未写 channel”处理（与 045 工具层 optionalString 同口径）。 */
function readChannel(raw) {
  if (raw === undefined || raw === null) return { omitted: true };
  if (typeof raw !== 'string') return null;
  if (raw.trim().length === 0) return { omitted: true };
  if (!CHANNELS.has(raw)) return null;
  return { omitted: false, value: raw };
}

/**
 * 从 select.selected 原序解析动作项。
 * 返回 null 表示工具值结构不自洽（整拍无回执）；无动作时 actions 为空。
 */
function readActions(selected) {
  if (!Array.isArray(selected) || selected.length < 1 || selected.length > 6) return null;
  const selectedIds = new Set();
  const infoById = new Map();
  const actions = [];
  for (let index = 0; index < selected.length; index += 1) {
    const candidate = selected[index];
    if (!isRecord(candidate)) return null;
    const candidateId = candidate.candidateId;
    if (!isText(candidateId) || selectedIds.has(candidateId)) return null;
    selectedIds.add(candidateId);
    if (!isText(candidate.actor)) return null;
    const outcome = candidate.outcome;
    if (!OUTCOMES.has(outcome)) return null;
    if (typeof candidate.text !== 'string') return null;
    const actionText = candidate.actionText;
    if (actionText !== undefined && typeof actionText !== 'string') return null;

    if (outcome === 'act') {
      // act 没有实际内容在 045 里属整拍不自洽（不能当纯说跳过）。
      if (!isText(candidate.text)) return null;
      actions.push({ selectedIndex: index, form: 'act', candidateId, outcome });
      infoById.set(candidateId, { outcome, form: 'act' });
      continue;
    }
    if (outcome === 'speak') {
      // 空串/纯空白 actionText 等同未写：是纯说，不列动作项（与 045 的 hasText 同口径）。
      if (actionText !== undefined && isText(actionText)) {
        actions.push({ selectedIndex: index, form: 'with_speech', candidateId, outcome });
        infoById.set(candidateId, { outcome, form: 'with_speech' });
      } else {
        infoById.set(candidateId, { outcome, form: null });
      }
      continue;
    }
    // propose / silent 都不是动作；不把它们的文字或 actionText 当动作。
    infoById.set(candidateId, { outcome, form: null });
  }
  return { selectedIds, infoById, actions };
}

/**
 * 只读最后一次成功 select、本次成功 next 与调用时原序 views，核对动作归属与可见转送。
 * @param {{select?: unknown, next?: unknown, views?: unknown}} input
 * @returns {{items: {selectedIndex: number, form: 'act'|'with_speech', origin: 'verified'|'unknown',
 *   views: {viewIndex: number, receipt: 'verified'|'unknown'}[]}[]} | null}
 */
export function traceSelection(input) {
  try {
    if (!isRecord(input)) return null;
    const select = input.select;
    const next = input.next;
    const rawViews = input.views;
    if (!isRecord(select) || !isRecord(next)) return null;

    // 1) 只接成功的 select / next；同场、相邻拍。
    if (select.ok !== true || select.action !== 'select') return null;
    if (next.ok !== true || next.action !== 'next') return null;
    // 仅检查快照中显式矛盾的标志，不从候选回包代签收件。
    for (const result of [select, next]) {
      if (Object.hasOwn(result, 'stateWritten') && result.stateWritten !== false) return null;
      if (Object.hasOwn(result, 'candidatesOnly') && result.candidatesOnly !== true) return null;
    }
    const sceneId = select.sceneId;
    if (!isText(sceneId) || next.sceneId !== sceneId) return null;
    const fromBeat = select.beat;
    const toBeat = next.beat;
    if (!isPositiveSafeInteger(fromBeat) || !isPositiveSafeInteger(toBeat)) return null;
    if (!Number.isSafeInteger(fromBeat + 1) || toBeat !== fromBeat + 1) return null;

    // 2) 启动时原序 views：成功 next 至少一条、至多八条（validateDeliveries 的 1–8）。
    if (!Array.isArray(rawViews) || rawViews.length < 1 || rawViews.length > 8) return null;

    // 3) 最后一次成功 select 的 selected：唯一 ID、过滤前原序、动作判定。
    const parsed = readActions(select.selected);
    if (parsed === null) return null;
    const { selectedIds, infoById, actions } = parsed;

    // 4) 按 views 的 fromCandidateId、渠道与原序核对可见转送。
    //    成功 next 的每条视图只能来自已选用候选；非同刻动作的视图不参与动作归属。
    const viewInfos = [];
    for (let index = 0; index < rawViews.length; index += 1) {
      const view = rawViews[index];
      if (!isRecord(view) || !isText(view.toHolder) || !isText(view.fragment) || !isText(view.basis)) return null;
      const fromCandidateId = view.fromCandidateId;
      if (!isText(fromCandidateId) || !selectedIds.has(fromCandidateId)) return null;
      const channel = readChannel(view.channel);
      if (channel === null) return null;
      const info = infoById.get(fromCandidateId);
      let visible = false;
      if (info.form === 'act') {
        // 单动作未写 channel：按原规则补 saw；显式 heard/half_heard/told/inferred 不是看见。
        visible = channel.omitted ? true : channel.value === 'saw';
      } else if (info.form === 'with_speech') {
        // 同刻说做必须显式 heard/half_heard/saw；缺 channel 或 told/inferred 无法成功发出。
        if (channel.omitted || channel.value === 'told' || channel.value === 'inferred') return null;
        visible = channel.value === 'saw';
      }
      viewInfos.push({ fromCandidateId, visible });
    }

    // 5) 回执范围/拍次：只认本次 next 的 stage_next_only 回执，且拍次与工具值一致。
    const receipt = next.actionReceipt;
    if (!isRecord(receipt)) return null;
    if (!SCOPES.has(receipt.scope)) return null;
    const receiptFrom = receipt.fromBeat;
    const receiptTo = receipt.toBeat;
    if (!isPositiveSafeInteger(receiptFrom) || !isPositiveSafeInteger(receiptTo)) return null;
    if (receiptFrom !== fromBeat || receiptTo !== toBeat || receiptTo !== receiptFrom + 1) return null;
    const unresolvedCount = receipt.unresolvedCount;
    if (!isNonNegativeSafeInteger(unresolvedCount)) return null;
    // select/next 工具值带 unresolved 时，条数必须与回执一致（不去重、不推断解决）；缺省不猜。
    const selectUnresolved = select.unresolved;
    if (selectUnresolved !== undefined
      && (!Array.isArray(selectUnresolved) || selectUnresolved.length !== unresolvedCount)) return null;
    const nextUnresolved = next.unresolved;
    if (nextUnresolved !== undefined
      && (!Array.isArray(nextUnresolved) || nextUnresolved.length !== unresolvedCount)) return null;

    // 6) 无动作即无适用回执；items 必须与动作项一一对应、同序。
    if (actions.length === 0) return null;
    const rawItems = receipt.items;
    if (!Array.isArray(rawItems) || rawItems.length !== actions.length || rawItems.length > 6) return null;

    const seenViewIndexes = new Set();
    let totalViews = 0;
    const items = [];
    for (let index = 0; index < actions.length; index += 1) {
      const action = actions[index];
      const item = rawItems[index];
      if (!isRecord(item)) return null;
      if (!FORMS.has(item.form) || item.selectedIndex !== action.selectedIndex || item.form !== action.form) return null;
      if (!CHECKS.has(item.origin)) return null;

      // 本项的期望可见转送：views 原序中来源精确等于该动作、且可见渠道为 saw 的下标。
      const expectedViewIndexes = [];
      for (let viewIndex = 0; viewIndex < viewInfos.length; viewIndex += 1) {
        const viewInfo = viewInfos[viewIndex];
        if (viewInfo.fromCandidateId === action.candidateId && viewInfo.visible) expectedViewIndexes.push(viewIndex);
      }

      const rawSaw = item.saw;
      if (!Array.isArray(rawSaw) || rawSaw.length > 8 || rawSaw.length !== expectedViewIndexes.length) return null;
      const itemViews = [];
      let previousViewIndex = -1;
      for (let sawIndex = 0; sawIndex < rawSaw.length; sawIndex += 1) {
        const entry = rawSaw[sawIndex];
        if (!isRecord(entry)) return null;
        const viewIndex = entry.viewIndex;
        if (!isNonNegativeSafeInteger(viewIndex) || viewIndex >= rawViews.length) return null;
        if (viewIndex <= previousViewIndex || seenViewIndexes.has(viewIndex)) return null;
        if (expectedViewIndexes[sawIndex] !== viewIndex) return null;
        const receiptCheck = entry.receipt;
        if (!CHECKS.has(receiptCheck)) return null;
        previousViewIndex = viewIndex;
        seenViewIndexes.add(viewIndex);
        totalViews += 1;
        itemViews.push({ viewIndex, receipt: receiptCheck });
      }
      if (totalViews > 8) return null;
      items.push({ selectedIndex: action.selectedIndex, form: action.form, origin: item.origin, views: itemViews });
    }
    return { items };
  } catch {
    // 明显畸形、坏 getter/代理、不可信对象：不抛给调用方，按无适用回执处理。
    return null;
  }
}
