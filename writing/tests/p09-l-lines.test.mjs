/**
 * 并行 09｜L 跨章影响：readDeskLines 的独立行为测试。
 *
 * 直接导入 ../dist/application/trial-desk-lines.js（离线分线自编译的真实实现），
 * 用真实 parseProjectIndex / parseStageTrialPreviewSource / parsePlotlineLedger 造合成项目与
 * 真实形状的 scope。chapter/ledger 按 A 主控锁定的运行时契约构造：chapter 对索引外/别支/
 * 晚于截止的章不读并返回 null，范围内文件缺失或摘要不符抛 .code='stale'，I/O 异常抛
 * .code='read'；ledger 缺失返回 null，超长/JSON 坏/读失败抛 .code='limit'|'invalid'|'read'。
 * 正文、标题、进度、待办、编号均为本文件自造合成材料，不读取真实作品、其他工作树或任务附件。
 *
 * 覆盖：编号示例与最小正例、多步 checks 规则、无台账/无显式线/末项未标三态、同标题异线、
 * 末项失效不回退、早期缺证但末项可用、pending 四态、乱序、未来与别支不出、同文异版、
 * 旧文改变整份 stale、位置不符（含更早同支依据章仍读取）、16 线/64 checks/256 章上限、
 * 至少 257 章项目只读目标章、非法输入零读与参数先复制、绑定 scope 失败、坏台账整份 invalid、
 * 端口异常映射、拒绝回显与白名单。
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { readDeskLines } from '../dist/application/trial-desk-lines.js';
import * as linesModule from '../dist/application/trial-desk-lines.js';
import { parseProjectIndex } from '../dist/domain/project.js';
import { parsePlotlineLedger } from '../dist/domain/plotline-ledger.js';
import { parseStageTrialPreviewSource, stageTrialPreviewVersionId } from '../dist/domain/continuation.js';

/* ------------------------------------------------------------------ */
/* 合成夹具与确定性工具                                                */
/* ------------------------------------------------------------------ */

const sha = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
const lf = text => text.replace(/\r\n?/gu, '\n');

const CHECK_VALUES = ['unique', 'multiple', 'missing', 'unavailable', 'stale'];
const PENDING_VALUES = ['unknown', 'none', 'open', 'unverified'];
const FAILURE_CODES = ['invalid', 'scope', 'stale', 'read', 'limit', 'no_ledger'];

function codedError(code) {
  const error = new Error('synthetic');
  error.code = code;
  return error;
}

/** 一条合成的已登记章：revisionId 是正文 LF 后的真实 SHA-256。 */
function spec(id, order, text, extra = {}) {
  return { id, order, text, revisionId: sha(text), ...extra };
}

function basisOf(chapterId, revisionId, quote) {
  return { chapterId, revisionId, quote };
}

function cp({ branchId = 'M1', order, basis, pending = null, progress = '进展' }) {
  return { branchId, chapterOrder: order, basis, progress, pending };
}

function lineOf(id, title, checkpoints) {
  return { id, title, checkpoints };
}

function ledgerOf(lines, projectId = 'P09') {
  return { version: 1, projectId, lines };
}

/**
 * 真实形状的 source：经 parseStageTrialPreviewSource 校验，versionId 由原
 * stageTrialPreviewVersionId 计算；projectDir 等身份字段一并带上。
 */
function makeSource({ projectId = 'P09', projectDir = 'proj-l', branchId = 'M1', predecessor }) {
  const identity = {
    projectId,
    projectDir,
    branchId,
    predecessor: {
      chapterId: predecessor.chapterId,
      revisionId: predecessor.revisionId,
      order: predecessor.order,
    },
    sourceContinuationId: 'cont-l',
    draftId: 'draft-v1',
    draftTextSha256: sha('冻结试读正文'),
    reviewId: 'review-l',
  };
  const versionId = stageTrialPreviewVersionId(identity);
  const source = { kind: 'stage-trial-preview', version: 1, versionId, ...identity, previewId: 'preview-l' };
  const checked = parseStageTrialPreviewSource(source);
  assert.notEqual(checked, undefined, '夹具 source 必须通过 parseStageTrialPreviewSource 的真实形状校验');
  return checked;
}

function makeIndex({ projectId = 'P09', specs, branches }) {
  const raw = {
    version: 4,
    projectId,
    title: '合成作品',
    branches: branches ?? [
      { id: 'M1', title: '主线', dir: 'main' },
      { id: 'M2', title: '副线', dir: 'side' },
    ],
    chapters: specs.map(item => ({
      id: item.id,
      branchId: item.branchId ?? 'M1',
      order: item.order,
      title: `第${item.order}章`,
      file: `chapters/${item.id}.md`,
      revisionId: item.revisionId,
      origin: 'existing',
      adoptedAt: '2026-01-01T00:00:00.000Z',
    })),
  };
  const parsed = parseProjectIndex(raw);
  assert.equal(parsed.ok, true, `夹具索引必须通过 parseProjectIndex：${parsed.ok ? '' : parsed.errors.join('；')}`);
  return parsed.index;
}

function predecessorOf(index, chapterId) {
  const chapter = index.chapters.find(item => item.id === chapterId);
  assert.notEqual(chapter, undefined, `夹具索引应包含前章 ${chapterId}`);
  return { chapterId: chapter.id, revisionId: chapter.revisionId, order: chapter.order };
}

/**
 * 构造 scope：chapter/ledger 按 A 锁定契约实现并记录调用次数；hasher 为真实 SHA-256。
 * overrides[id]：{error} 抛出受信 .code；{raw} 直接返回（可为函数）；{text} 提供替换正文；
 * {missing} 文件缺失抛 stale；{ignoreDrift} 模拟“未拦截漂移、原样返回索引身份”的端口。
 */
function makeScope({ source, index, texts, overrides = {}, ledger, ledgerError, onLedger, hash }) {
  const calls = { chapter: [], hashes: [], ledger: 0, readDraft: 0 };
  const byId = new Map(index.chapters.map(chapter => [chapter.id, chapter]));
  const chapter = async chapterId => {
    calls.chapter.push(chapterId);
    const chapterRecord = byId.get(chapterId);
    // A 的 scope.chapter：索引无章、别支、晚于截止 → 不读文件，返回 null。
    if (chapterRecord === undefined || chapterRecord.branchId !== source.branchId
      || chapterRecord.order > source.predecessor.order) return null;
    const override = Object.hasOwn(overrides, chapterId) ? overrides[chapterId] : undefined;
    if (override !== undefined && override.error !== undefined) throw codedError(override.error);
    if (override !== undefined && Object.hasOwn(override, 'raw')) {
      return typeof override.raw === 'function' ? override.raw(chapterRecord) : override.raw;
    }
    if (override !== undefined && override.missing === true) throw codedError('stale');
    const text = override !== undefined && override.text !== undefined ? override.text : texts[chapterId];
    if (text === undefined) throw codedError('stale');
    const actual = sha(lf(text));
    if (actual !== chapterRecord.revisionId) {
      // 真实 A 端口会抛 .code='stale'；ignoreDrift 只用于验证 L 自己的摘要复核。
      if (override !== undefined && override.ignoreDrift === true) {
        return { chapterId: chapterRecord.id, revisionId: chapterRecord.revisionId, text };
      }
      throw codedError('stale');
    }
    return { chapterId: chapterRecord.id, revisionId: chapterRecord.revisionId, text: lf(text) };
  };
  const hasher = {
    async sha256(text) {
      calls.hashes.push(text);
      if (hash !== undefined) return hash(text);
      return sha(text);
    },
  };
  const ledgerFn = async () => {
    calls.ledger += 1;
    if (onLedger !== undefined) onLedger();
    if (ledgerError !== undefined) throw codedError(ledgerError);
    return ledger;
  };
  const scope = {
    source,
    index,
    ctx: { sessionId: 'session-l', workspace: { rootDisplay: 'synthetic-root' } },
    hasher,
    service: {
      readDraft: async () => {
        calls.readDraft += 1;
        throw new Error('L 不应调用 readDraft');
      },
    },
    chapter,
    ledger: ledgerFn,
  };
  return { scope, calls };
}

/** 无记录的极简 scope：只用于应在读取章节前就失败的结构/绑定用例。 */
function bareScope({ source, index, ledger = null, ledgerError }) {
  const calls = { chapter: 0, ledger: 0, readDraft: 0 };
  const scope = {
    source,
    index,
    ctx: { sessionId: 'session-bare', workspace: {} },
    hasher: { async sha256(text) { return sha(text); } },
    service: { async readDraft() { calls.readDraft += 1; throw new Error('L 不应调用 readDraft'); } },
    chapter: async () => {
      calls.chapter += 1;
      return null;
    },
    ledger: async () => {
      calls.ledger += 1;
      if (ledgerError !== undefined) throw codedError(ledgerError);
      return ledger;
    },
  };
  return { scope, calls };
}

/**
 * 建一套真实形状的合成项目 + scope。返回的 read 默认传 {fromOrder}。
 * sourceOverride 用于刻意构造绑定不符的 source。
 */
function setup({
  specs,
  predecessorId,
  fromOrder,
  projectId = 'P09',
  branchId = 'M1',
  projectDir = 'proj-l',
  source: sourceOverride,
  branches,
  scope = {},
}) {
  const index = makeIndex({ specs, projectId, ...(branches === undefined ? {} : { branches }) });
  const predecessor = predecessorOf(index, predecessorId);
  const source = sourceOverride ?? makeSource({ projectId, branchId, projectDir, predecessor });
  const texts = Object.fromEntries(specs.map(item => [item.id, item.text]));
  const { scope: scopeObject, calls } = makeScope({ source, index, texts, ...scope });
  return {
    index,
    source,
    texts,
    scope: scopeObject,
    calls,
    read: (input = { fromOrder }) => readDeskLines(scopeObject, input),
  };
}

function deepFreeze(value) {
  if (value === null || (typeof value !== 'object' && typeof value !== 'function')) return value;
  if (Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const key of Reflect.ownKeys(value)) deepFreeze(value[key]);
  return value;
}

function assertFailure(result, code, label = '') {
  assert.notEqual(result, null, `${label}：失败结果不能是 null`);
  assert.equal(typeof result, 'object', `${label}：失败结果须为对象`);
  assert.deepEqual(Object.keys(result).sort(), ['code', 'ok'], `${label}：失败结果只能有 ok/code`);
  assert.equal(result.ok, false, `${label}：ok 须为 false`);
  assert.equal(FAILURE_CODES.includes(result.code), true, `${label}：失败码不在白名单`);
  assert.equal(result.code, code, `${label}：失败码应为 ${code}`);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result, `${label}：失败结果须为普通 JSON 数据`);
}

function assertNoEcho(result, tokens, label = '') {
  const serialized = JSON.stringify(result);
  for (const token of tokens) {
    assert.equal(serialized.includes(token), false, `${label}：结果不应回显 ${JSON.stringify(token)}`);
  }
}

/** 成功结果严格白名单与结构不变量（不检查具体值）。 */
function assertSuccess(result, { label = '', fromOrder, throughOrder } = {}) {
  assert.notEqual(result, null, `${label}：成功结果不能是 null`);
  assert.equal(typeof result, 'object', `${label}：成功结果须为对象`);
  assert.deepEqual(Object.keys(result).sort(), ['action', 'lines', 'ok'], `${label}：成功结果只能有 ok/action/lines`);
  assert.equal(result.ok, true, `${label}：ok 须为 true`);
  assert.equal(result.action, 'lines', `${label}：action 须为 lines`);
  assert.equal(Array.isArray(result.lines), true, `${label}：lines 须为数组`);
  assert.equal(result.lines.length <= 16, true, `${label}：匹配线最多 16 条`);
  let total = 0;
  for (const line of result.lines) {
    assert.deepEqual(Object.keys(line).sort(), ['checks', 'latestOrder', 'needsCheck', 'pending'], `${label}：line 键白名单`);
    assert.equal(Number.isSafeInteger(line.latestOrder) && line.latestOrder >= 1, true, `${label}：latestOrder 须为正整数`);
    if (fromOrder !== undefined) assert.equal(line.latestOrder >= fromOrder, true, `${label}：latestOrder 不早于 fromOrder`);
    if (throughOrder !== undefined) assert.equal(line.latestOrder <= throughOrder, true, `${label}：latestOrder 不超过截止`);
    assert.equal(PENDING_VALUES.includes(line.pending), true, `${label}：pending 非法`);
    assert.equal(typeof line.needsCheck, 'boolean', `${label}：needsCheck 须为布尔`);
    assert.equal(Array.isArray(line.checks), true, `${label}：checks 须为数组`);
    assert.equal(line.checks.length > 0, true, `${label}：每条匹配线至少含当前最后一步`);
    let previousOrder = 0;
    for (const check of line.checks) {
      assert.deepEqual(Object.keys(check).sort(), ['check', 'line', 'order'], `${label}：check 键白名单`);
      assert.equal(Number.isSafeInteger(check.order) && check.order >= 1, true, `${label}：check.order 须为正整数`);
      if (fromOrder !== undefined) assert.equal(check.order >= fromOrder, true, `${label}：check.order 不早于 fromOrder`);
      if (throughOrder !== undefined) assert.equal(check.order <= throughOrder, true, `${label}：check.order 不超过截止`);
      assert.equal(check.order > previousOrder, true, `${label}：checks 须按章序严格升序且不重复`);
      previousOrder = check.order;
      assert.equal(CHECK_VALUES.includes(check.check), true, `${label}：check 非法`);
      if (check.check === 'unique') {
        assert.equal(Number.isSafeInteger(check.line) && check.line >= 1, true, `${label}：unique 须给 1 起行号`);
      } else {
        assert.equal(check.line, null, `${label}：非 unique 的 line 须为 null`);
      }
    }
    assert.equal(line.checks[line.checks.length - 1].order, line.latestOrder, `${label}：最后一项应为截止时最后显式接点`);
    assert.equal(
      line.needsCheck,
      line.checks.some(check => check.check !== 'unique'),
      `${label}：needsCheck 须等价于存在非 unique 步骤`,
    );
    total += line.checks.length;
  }
  assert.equal(total <= 64, true, `${label}：合计输出 checks 最多 64`);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result, `${label}：结果须为普通 JSON 数据`);
}

/* ------------------------------------------------------------------ */
/* 公共合成素材                                                        */
/* ------------------------------------------------------------------ */

const H = {
  H3: 'C3-a\nC3-b',
  H4: 'C4-a\nC4-a\nC4-b',
  H5: 'C5-a\nC5-b',
};

function midSpecs() {
  return [spec('H3', 3, H.H3), spec('H4', 4, H.H4), spec('H5', 5, H.H5)];
}

/** 支线 M1 上 order 3..5 的一条线（checkpoint 依据均同支同序）。 */
function midLine(id, { pending3 = null, pending4 = null, pending5 = ['p'] } = {}) {
  return lineOf(id, '线', [
    cp({ order: 3, basis: basisOf('H3', sha(H.H3), 'C3-b'), pending: pending3 }),
    cp({ order: 4, basis: basisOf('H4', sha(H.H4), 'C4-b'), pending: pending4 }),
    cp({ order: 5, basis: basisOf('H5', sha(H.H5), 'C5-b'), pending: pending5 }),
  ]);
}

/* ------------------------------------------------------------------ */
/* L01 编号示例与最小正例                                              */
/* ------------------------------------------------------------------ */

test('L01 编号示例与最小正例：唯一接点给 1 起行号，未标 pending 为 unknown，只导出 readDeskLines', async () => {
  assert.deepEqual(Object.keys(linesModule), ['readDeskLines'], '只允许一个运行时导出');

  const specs = [spec('H3', 3, 'A1\nB2\nC3')];
  const ledger = ledgerOf([lineOf('SECRETLINE', 'SECRET-TITLE', [cp({
    order: 3,
    basis: basisOf('H3', sha('A1\nB2\nC3'), 'C3'),
    pending: null,
    progress: 'SECRET-PROGRESS',
  })])]);
  const fixture = setup({ specs, predecessorId: 'H3', fromOrder: 3, scope: { ledger } });

  // 冻结业务输入、依赖与台账，核对只读且不修改输入。
  const before = structuredClone({ ledger, source: fixture.source, index: fixture.index });
  deepFreeze(fixture.source);
  deepFreeze(fixture.index);
  deepFreeze(ledger);
  deepFreeze(fixture.scope);
  const input = { fromOrder: 3 };
  deepFreeze(input);

  const result = await fixture.read(input);
  assertSuccess(result, { label: 'L01', fromOrder: 3, throughOrder: 3 });
  assert.deepEqual(result, {
    ok: true,
    action: 'lines',
    lines: [{
      latestOrder: 3,
      pending: 'unknown',
      needsCheck: false,
      checks: [{ order: 3, check: 'unique', line: 3 }],
    }],
  });
  assert.equal(fixture.calls.ledger, 1, 'ledger 只调用一次');
  assert.deepEqual(fixture.calls.chapter, ['H3'], '只读被改旧章');
  assert.equal(fixture.calls.hashes.length, 1, '对读取的章重算真实摘要');
  assert.equal(fixture.calls.readDraft, 0, '不调用 readDraft');
  assert.deepEqual({ ledger, source: fixture.source, index: fixture.index }, before, '不得修改输入、来源、索引或台账');
  assert.equal(input.fromOrder, 3, '不得修改业务输入');
  assertNoEcho(result, ['SECRETLINE', 'SECRET-TITLE', 'SECRET-PROGRESS', 'C3', 'A1', 'B2'], 'L01');
});

/* ------------------------------------------------------------------ */
/* L02 多步 checks：只留非 unique + 当前最后一步                        */
/* ------------------------------------------------------------------ */

test('L02 多步与 checks 规则：保留所有非 unique 步骤并另含当前最后一步，按章序升序且不重复', async () => {
  const ledger = ledgerOf([
    lineOf('LA', '甲', [
      cp({ order: 3, basis: basisOf('H3', sha(H.H3), 'C3-b'), pending: null }),
      cp({ order: 4, basis: basisOf('H4', sha(H.H4), 'C4-a'), pending: null }), // multiple
      cp({ order: 5, basis: basisOf('H5', sha(H.H5), 'C5-b'), pending: ['a'] }),
    ]),
    lineOf('LB', '乙', [
      cp({ order: 3, basis: basisOf('H3', sha(H.H3), 'C3-b'), pending: ['x'] }),
      cp({ order: 4, basis: basisOf('H4', sha(H.H4), 'C4-b'), pending: [] }),
    ]),
    lineOf('LC', '丙', [
      cp({ order: 3, basis: basisOf('H3', sha(H.H3), 'C3-b'), pending: ['x'] }),
      cp({ order: 5, basis: basisOf('H5', sha(H.H5), 'C5-a'), pending: null }),
    ]),
  ]);
  const fixture = setup({ specs: midSpecs(), predecessorId: 'H5', fromOrder: 3, scope: { ledger } });

  const result = await fixture.read({ fromOrder: 3 });
  assertSuccess(result, { label: 'L02', fromOrder: 3, throughOrder: 5 });
  assert.deepEqual(result, {
    ok: true,
    action: 'lines',
    lines: [
      {
        latestOrder: 5,
        pending: 'open',
        needsCheck: true,
        checks: [
          { order: 4, check: 'multiple', line: null },
          { order: 5, check: 'unique', line: 2 },
        ],
      },
      {
        latestOrder: 4,
        pending: 'none',
        needsCheck: false,
        checks: [{ order: 4, check: 'unique', line: 3 }],
      },
      {
        latestOrder: 5,
        pending: 'unknown',
        needsCheck: false,
        checks: [{ order: 5, check: 'unique', line: 1 }],
      },
    ],
  });
  assert.deepEqual(fixture.calls.chapter, ['H3', 'H4', 'H5'], '所需章去重后按章序读取');
  assert.equal(fixture.calls.ledger, 1);
  assert.equal(fixture.calls.readDraft, 0);
});

/* ------------------------------------------------------------------ */
/* L03 三态：无台账 / 无显式线 / 末项未标                               */
/* ------------------------------------------------------------------ */

test('L03 三态区分：无台账 no_ledger、台账无这一章显式线为空 lines、末项未标为 unknown', async () => {
  // A. ledger() 返回 null → no_ledger，零章读。
  const noLedger = setup({ specs: midSpecs(), predecessorId: 'H5', fromOrder: 3, scope: { ledger: null } });
  const noLedgerResult = await noLedger.read({ fromOrder: 3 });
  assertFailure(noLedgerResult, 'no_ledger', 'L03-无台账');
  assert.equal(noLedger.calls.ledger, 1);
  assert.deepEqual(noLedger.calls.chapter, [], '无台账不读章');

  // B. 空台账：成功空 lines，只读被改旧章（含 edited）。
  const emptyLedger = setup({ specs: midSpecs(), predecessorId: 'H5', fromOrder: 3, scope: { ledger: ledgerOf([]) } });
  const emptyResult = await emptyLedger.read({ fromOrder: 3 });
  assertSuccess(emptyResult, { label: 'L03-空台账', fromOrder: 3, throughOrder: 5 });
  assert.deepEqual(emptyResult, { ok: true, action: 'lines', lines: [] });
  assert.equal(emptyLedger.calls.ledger, 1);
  assert.deepEqual(emptyLedger.calls.chapter, ['H3'], '空匹配仍读取被改旧章以核对漂移');
  assert.equal(emptyLedger.calls.readDraft, 0);

  // C. 台账有线，但没有在本支线 fromOrder=3 处的接点 → 正常空 lines，不读无关章。
  const specs = [spec('H2', 2, 'Q2'), spec('H3', 3, 'Q3'), spec('H4', 4, 'Q4')];
  const otherLines = ledgerOf([
    lineOf('X1', 'x', [cp({ branchId: 'M2', order: 3, basis: basisOf('H3', sha('Q3'), 'Q3'), pending: [] })]), // 别支同序
    lineOf('X2', 'x', [cp({ order: 2, basis: basisOf('H2', sha('Q2'), 'Q2'), pending: [] })]), // 更早
    lineOf('X3', 'x', [cp({ order: 4, basis: basisOf('H4', sha('Q4'), 'Q4'), pending: [] })]), // 更晚
  ]);
  const noExplicit = setup({ specs, predecessorId: 'H4', fromOrder: 3, scope: { ledger: otherLines } });
  const noExplicitResult = await noExplicit.read({ fromOrder: 3 });
  assertSuccess(noExplicitResult, { label: 'L03-无显式线', fromOrder: 3, throughOrder: 4 });
  assert.deepEqual(noExplicitResult, { ok: true, action: 'lines', lines: [] });
  assert.deepEqual(noExplicit.calls.chapter, ['H3'], '不读无关的 H2/H4');
  assert.notEqual(noExplicitResult.code, 'no_ledger', '无显式线不是 no_ledger');

  // D. 同一位置显式接点：pending null → unknown，[] → none；三态互不混淆。
  const pendingLedger = ledgerOf([
    lineOf('P1', 'p', [cp({ order: 3, basis: basisOf('H3', sha('Q3'), 'Q3'), pending: null })]),
    lineOf('P2', 'p', [cp({ order: 3, basis: basisOf('H3', sha('Q3'), 'Q3'), pending: [] })]),
  ]);
  const pendingFixture = setup({ specs: [spec('H3', 3, 'Q3')], predecessorId: 'H3', fromOrder: 3, scope: { ledger: pendingLedger } });
  const pendingResult = await pendingFixture.read({ fromOrder: 3 });
  assertSuccess(pendingResult, { label: 'L03-末项未标', fromOrder: 3, throughOrder: 3 });
  assert.deepEqual(pendingResult.lines.map(line => line.pending), ['unknown', 'none']);
  assert.equal(pendingResult.ok, true);
  assert.notEqual(noLedgerResult.ok, pendingResult.ok, '无台账与有台账必须可区分');
});

/* ------------------------------------------------------------------ */
/* L04 同标题不同线                                                    */
/* ------------------------------------------------------------------ */

test('L04 同标题不同线：同标题不合并、只按原台账匹配线相对顺序输出，不输出标题/线 id', async () => {
  const h4Text = 'Q4-1\nQ4-2';
  const specs = [spec('H3', 3, 'Q3'), spec('H4', 4, h4Text)];
  const ledger = ledgerOf([
    lineOf('AA', '同名', [
      cp({ order: 3, basis: basisOf('H3', sha('Q3'), 'Q3'), pending: ['a'] }),
      cp({ order: 4, basis: basisOf('H4', sha(h4Text), 'Q4-1'), pending: [] }),
    ]),
    lineOf('BB', '同名', [
      cp({ order: 4, basis: basisOf('H4', sha(h4Text), 'Q4-2'), pending: ['b'] }), // 无 fromOrder 处接点 → 不选
    ]),
    lineOf('CC', '同名', [
      cp({ order: 3, basis: basisOf('H3', sha('Q3'), 'Q3'), pending: null }),
      cp({ order: 4, basis: basisOf('H4', sha(h4Text), 'Q4-2'), pending: ['b'] }),
    ]),
    lineOf('DD', '异题', [
      cp({ order: 3, basis: basisOf('H3', sha('Q3'), 'Q3'), pending: [] }),
      cp({ order: 4, basis: basisOf('H4', sha(h4Text), 'Q4-1'), pending: ['c'] }),
    ]),
  ]);
  const fixture = setup({ specs, predecessorId: 'H4', fromOrder: 3, scope: { ledger } });

  const result = await fixture.read({ fromOrder: 3 });
  assertSuccess(result, { label: 'L04', fromOrder: 3, throughOrder: 4 });
  assert.deepEqual(result, {
    ok: true,
    action: 'lines',
    lines: [
      { latestOrder: 4, pending: 'none', needsCheck: false, checks: [{ order: 4, check: 'unique', line: 1 }] },
      { latestOrder: 4, pending: 'open', needsCheck: false, checks: [{ order: 4, check: 'unique', line: 2 }] },
      { latestOrder: 4, pending: 'open', needsCheck: false, checks: [{ order: 4, check: 'unique', line: 1 }] },
    ],
  });
  assert.deepEqual(fixture.calls.chapter, ['H3', 'H4']);
  assertNoEcho(result, ['同名', '异题', 'AA', 'BB', 'CC', 'DD'], 'L04');
});

/* ------------------------------------------------------------------ */
/* L05 末项失效不回退                                                  */
/* ------------------------------------------------------------------ */

test('L05 末项失效不回退：末项 stale/missing/multiple/unavailable 一律 unverified，不借早期待办或位置', async () => {
  const h5Text = 'Q5\nQ5';
  const specs = [spec('H3', 3, 'Q3'), spec('H5', 5, h5Text)];
  const oldRev = sha('旧修订');
  const ledger = ledgerOf([
    lineOf('L1', 'T', [
      cp({ order: 3, basis: basisOf('H3', sha('Q3'), 'Q3'), pending: ['early'] }),
      cp({ order: 5, basis: basisOf('H5', oldRev, 'Q5'), pending: ['later'] }), // 异修订 → stale
    ]),
    lineOf('L2', 'T', [
      cp({ order: 3, basis: basisOf('H3', sha('Q3'), 'Q3'), pending: ['early'] }),
      cp({ order: 5, basis: basisOf('H5', sha(h5Text), 'ZZZ'), pending: [] }), // 缺引句 → missing
    ]),
    lineOf('L3', 'T', [
      cp({ order: 3, basis: basisOf('H3', sha('Q3'), 'Q3'), pending: [] }),
      cp({ order: 5, basis: basisOf('H5', sha(h5Text), 'Q5'), pending: null }), // 重复 → multiple
    ]),
    lineOf('L4', 'T', [
      cp({ order: 3, basis: basisOf('H3', sha('Q3'), 'Q3'), pending: ['early'] }),
      cp({ order: 5, basis: basisOf('H9', sha('Q9'), 'Q9'), pending: ['later'] }), // 缺章 → unavailable
    ]),
  ]);
  const fixture = setup({ specs, predecessorId: 'H5', fromOrder: 3, scope: { ledger } });

  const result = await fixture.read({ fromOrder: 3 });
  assertSuccess(result, { label: 'L05', fromOrder: 3, throughOrder: 5 });
  assert.deepEqual(result, {
    ok: true,
    action: 'lines',
    lines: [
      { latestOrder: 5, pending: 'unverified', needsCheck: true, checks: [{ order: 5, check: 'stale', line: null }] },
      { latestOrder: 5, pending: 'unverified', needsCheck: true, checks: [{ order: 5, check: 'missing', line: null }] },
      { latestOrder: 5, pending: 'unverified', needsCheck: true, checks: [{ order: 5, check: 'multiple', line: null }] },
      { latestOrder: 5, pending: 'unverified', needsCheck: true, checks: [{ order: 5, check: 'unavailable', line: null }] },
    ],
  });
  assert.deepEqual(fixture.calls.chapter, ['H3', 'H5'], '缺失依据章不读、不借位');
  assert.equal(fixture.calls.ledger, 1);
});

/* ------------------------------------------------------------------ */
/* L06 早期缺证但末项可用                                              */
/* ------------------------------------------------------------------ */

test('L06 早期缺证但末项可用：保留早期非 unique 步骤，pending/needsCheck 仍按末项与整体判断', async () => {
  const h4Text = 'Q4\nQ4';
  const specs = [spec('H3', 3, 'Q3'), spec('H4', 4, h4Text), spec('H5', 5, 'Q5')];
  const ledger = ledgerOf([
    lineOf('L1', 'T', [
      cp({ order: 3, basis: basisOf('H9', sha('Q9'), 'Q9'), pending: ['early'] }), // 缺章
      cp({ order: 4, basis: basisOf('H4', sha(h4Text), 'Q4'), pending: ['mid'] }), // 重复
      cp({ order: 5, basis: basisOf('H5', sha('Q5'), 'Q5'), pending: ['p1'] }), // 唯一可用
    ]),
  ]);
  const fixture = setup({ specs, predecessorId: 'H5', fromOrder: 3, scope: { ledger } });

  const result = await fixture.read({ fromOrder: 3 });
  assertSuccess(result, { label: 'L06', fromOrder: 3, throughOrder: 5 });
  assert.deepEqual(result, {
    ok: true,
    action: 'lines',
    lines: [{
      latestOrder: 5,
      pending: 'open',
      needsCheck: true,
      checks: [
        { order: 3, check: 'unavailable', line: null },
        { order: 4, check: 'multiple', line: null },
        { order: 5, check: 'unique', line: 1 },
      ],
    }],
  });
  assert.deepEqual(fixture.calls.chapter, ['H3', 'H4', 'H5'], '缺章 H9 不读、不借同序章');
  assert.equal(fixture.calls.ledger, 1);
  assertNoEcho(result, ['early', 'mid', 'p1', 'H9', 'Q9'], 'L06');
});

/* ------------------------------------------------------------------ */
/* L07 pending 四态                                                    */
/* ------------------------------------------------------------------ */

test('L07 pending 四态：null→unknown、[]→none、有项→open、末项失效→unverified', async () => {
  const specs = [spec('H1', 1, 'Q1'), spec('H2', 2, 'Q2')];
  const oldRev = sha('旧修订');
  const base = pending => [
    cp({ order: 1, basis: basisOf('H1', sha('Q1'), 'Q1'), pending: ['SECRET-EARLY'] }),
    cp({ order: 2, basis: basisOf('H2', sha('Q2'), 'Q2'), pending }),
  ];
  const ledger = ledgerOf([
    lineOf('L1', 'T', base(null)),
    lineOf('L2', 'T', base([])),
    lineOf('L3', 'T', base(['SECRET-A', 'SECRET-B'])),
    lineOf('L4', 'T', [
      cp({ order: 1, basis: basisOf('H1', sha('Q1'), 'Q1'), pending: ['SECRET-EARLY'] }),
      cp({ order: 2, basis: basisOf('H2', oldRev, 'Q2'), pending: ['SECRET-X'] }), // 末项 stale → unverified
    ]),
  ]);
  const fixture = setup({ specs, predecessorId: 'H2', fromOrder: 1, scope: { ledger } });

  const result = await fixture.read({ fromOrder: 1 });
  assertSuccess(result, { label: 'L07', fromOrder: 1, throughOrder: 2 });
  assert.deepEqual(result, {
    ok: true,
    action: 'lines',
    lines: [
      { latestOrder: 2, pending: 'unknown', needsCheck: false, checks: [{ order: 2, check: 'unique', line: 1 }] },
      { latestOrder: 2, pending: 'none', needsCheck: false, checks: [{ order: 2, check: 'unique', line: 1 }] },
      { latestOrder: 2, pending: 'open', needsCheck: false, checks: [{ order: 2, check: 'unique', line: 1 }] },
      { latestOrder: 2, pending: 'unverified', needsCheck: true, checks: [{ order: 2, check: 'stale', line: null }] },
    ],
  });
  assert.deepEqual(result.lines.map(line => line.pending), ['unknown', 'none', 'open', 'unverified']);
  assert.deepEqual(fixture.calls.chapter, ['H1', 'H2']);
  assertNoEcho(result, ['SECRET-EARLY', 'SECRET-X', 'SECRET-A', 'SECRET-B'], 'L07');
});

/* ------------------------------------------------------------------ */
/* L08 乱序接点与范围过滤                                              */
/* ------------------------------------------------------------------ */

test('L08 乱序：接点乱序存储仍按章序给 checks 与 latestOrder；范围外接点的依据章不读', async () => {
  const h4Text = 'Q4\nQ4';
  const specs = [spec('H2', 2, 'Q2'), spec('H3', 3, 'Q3'), spec('H4', 4, h4Text), spec('H5', 5, 'Q5')];
  const ledger = ledgerOf([
    lineOf('L1', 'T', [
      cp({ order: 5, basis: basisOf('H5', sha('Q5'), 'Q5'), pending: ['SECRET-P'] }), // 存储在最前
      cp({ order: 2, basis: basisOf('H2', sha('Q2'), 'Q2'), pending: ['SECRET-OLD'] }), // 早于 fromOrder，不参与
      cp({ order: 4, basis: basisOf('H4', sha(h4Text), 'Q4'), pending: null }), // 重复
      cp({ order: 3, basis: basisOf('H3', sha('Q3'), 'Q3'), pending: null }),
    ]),
  ]);
  const fixture = setup({ specs, predecessorId: 'H5', fromOrder: 3, scope: { ledger } });

  const result = await fixture.read({ fromOrder: 3 });
  assertSuccess(result, { label: 'L08', fromOrder: 3, throughOrder: 5 });
  assert.deepEqual(result, {
    ok: true,
    action: 'lines',
    lines: [{
      latestOrder: 5,
      pending: 'open',
      needsCheck: true,
      checks: [
        { order: 4, check: 'multiple', line: null },
        { order: 5, check: 'unique', line: 1 },
      ],
    }],
  });
  assert.deepEqual(fixture.calls.chapter, ['H3', 'H4', 'H5'], '不读范围外接点的 H2');
  assertNoEcho(result, ['SECRET-OLD', 'SECRET-P', 'H2', 'Q2'], 'L08');
});

/* ------------------------------------------------------------------ */
/* L09 未来与别支不出，依据不借                                        */
/* ------------------------------------------------------------------ */

test('L09 未来与别支不出：未来/别支接点不进 steps/latest；未来、别支、缺失依据章不读不借，列缺章', async () => {
  const specs = [
    spec('H3', 3, 'Q3'),
    spec('H4', 4, 'Q4'),
    spec('H5', 5, 'Q5'), // 晚于截止 4
    spec('H6', 6, 'Q6'), // 未来
    spec('H3B', 3, 'S3', { branchId: 'M2' }),
    spec('H4B', 4, 'S4', { branchId: 'M2' }),
  ];
  const ledger = ledgerOf([
    // A：本支 fromOrder=3、4 有接点；未来接点与别支同序接点都不得影响输出。
    lineOf('A', '甲', [
      cp({ order: 3, basis: basisOf('H3', sha('Q3'), 'Q3'), pending: [] }),
      cp({ order: 4, basis: basisOf('H4', sha('Q4'), 'Q4'), pending: ['p1'] }),
      cp({ order: 6, basis: basisOf('H6', sha('Q6'), 'Q6'), pending: ['future'] }),
      cp({ branchId: 'M2', order: 3, basis: basisOf('H3B', sha('S3'), 'S3'), pending: ['other'] }),
    ]),
    // B：fromOrder 处依据指向未来章 H6 → 不读、列 unavailable；末项 4 可用。
    lineOf('B', '乙', [
      cp({ order: 3, basis: basisOf('H6', sha('Q6'), 'Q6'), pending: [] }),
      cp({ order: 4, basis: basisOf('H4', sha('Q4'), 'Q4'), pending: ['x'] }),
    ]),
    // C：fromOrder 处依据指向别支章 H3B → 不读、列 unavailable；末项 4 可用。
    lineOf('C', '丙', [
      cp({ order: 3, basis: basisOf('H3B', sha('S3'), 'S3'), pending: [] }),
      cp({ order: 4, basis: basisOf('H4', sha('Q4'), 'Q4'), pending: [] }),
    ]),
    // D：只有别支同序接点 → 不选。
    lineOf('D', '丁', [
      cp({ branchId: 'M2', order: 3, basis: basisOf('H3B', sha('S3'), 'S3'), pending: ['other'] }),
    ]),
    // E：只有未来接点 → 不选。
    lineOf('E', '戊', [
      cp({ order: 5, basis: basisOf('H5', sha('Q5'), 'Q5'), pending: ['future'] }),
    ]),
  ]);
  const fixture = setup({ specs, predecessorId: 'H4', fromOrder: 3, scope: { ledger } });

  const result = await fixture.read({ fromOrder: 3 });
  assertSuccess(result, { label: 'L09', fromOrder: 3, throughOrder: 4 });
  assert.deepEqual(result, {
    ok: true,
    action: 'lines',
    lines: [
      { latestOrder: 4, pending: 'open', needsCheck: false, checks: [{ order: 4, check: 'unique', line: 1 }] },
      {
        latestOrder: 4,
        pending: 'open',
        needsCheck: true,
        checks: [
          { order: 3, check: 'unavailable', line: null },
          { order: 4, check: 'unique', line: 1 },
        ],
      },
      {
        latestOrder: 4,
        pending: 'none',
        needsCheck: true,
        checks: [
          { order: 3, check: 'unavailable', line: null },
          { order: 4, check: 'unique', line: 1 },
        ],
      },
    ],
  });
  assert.deepEqual(fixture.calls.chapter, ['H3', 'H4'], '未来 H5/H6 与别支 H3B/H4B 一律不读');
  assertNoEcho(result, ['future', 'other', 'Q5', 'Q6', 'S3', 'S4', 'H3B', 'H4B', 'H5', 'H6'], 'L09');
});

/* ------------------------------------------------------------------ */
/* L10 同文异版                                                        */
/* ------------------------------------------------------------------ */

test('L10 同文异版：依据修订与当前章不同判步级 stale，不是整份 stale；同文同修订才 unique', async () => {
  const specs = [spec('H1', 1, 'Q1'), spec('H2', 2, 'Q2')];
  const oldRevision = sha('内容相同但旧修订不同');
  const ledger = ledgerOf([
    lineOf('L1', 'T', [
      cp({ order: 1, basis: basisOf('H1', oldRevision, 'Q1'), pending: ['SECRET-P'] }),
      cp({ order: 2, basis: basisOf('H2', sha('Q2'), 'Q2'), pending: [] }),
    ]),
    lineOf('L2', 'T', [
      cp({ order: 1, basis: basisOf('H1', sha('Q1'), 'Q1'), pending: ['SECRET-P'] }),
      cp({ order: 2, basis: basisOf('H2', sha('Q2'), 'Q2'), pending: [] }),
    ]),
  ]);
  const fixture = setup({ specs, predecessorId: 'H2', fromOrder: 1, scope: { ledger } });

  const result = await fixture.read({ fromOrder: 1 });
  assert.equal(result.ok, true, '同文异版是步级 stale，不得整份 stale');
  assertSuccess(result, { label: 'L10', fromOrder: 1, throughOrder: 2 });
  assert.deepEqual(result, {
    ok: true,
    action: 'lines',
    lines: [
      {
        latestOrder: 2,
        pending: 'none',
        needsCheck: true,
        checks: [
          { order: 1, check: 'stale', line: null },
          { order: 2, check: 'unique', line: 1 },
        ],
      },
      {
        latestOrder: 2,
        pending: 'none',
        needsCheck: false,
        checks: [{ order: 2, check: 'unique', line: 1 }],
      },
    ],
  });
  assert.deepEqual(fixture.calls.chapter, ['H1', 'H2'], '两章实际摘要都与索引一致，不整份 stale');
  assertNoEcho(result, ['旧修订', 'SECRET-P'], 'L10');
});

/* ------------------------------------------------------------------ */
/* L11 旧文改变 → 整份 stale                                           */
/* ------------------------------------------------------------------ */

test('L11 旧文改变：实际读取章漂移/身份不符/摘要不符整份 stale，保留不了部分结果，也不当缺章', async () => {
  const ledger = ledgerOf([midLine('L1', { pending3: [], pending4: [], pending5: [] })]);

  const cases = [
    {
      label: 'A 端口抛出 .code=stale（被改旧章漂移）',
      overrides: { H3: { text: 'C3-a\nC3-ALTERED' } },
      expectedChapterCalls: ['H3'],
    },
    {
      label: '端口未拦截漂移，L 自己重算摘要发现不符',
      overrides: { H4: { text: 'C4-a\nC4-a\nC4-ALTERED', ignoreDrift: true } },
      expectedChapterCalls: ['H3', 'H4'],
    },
    {
      label: '返回 chapterId 与请求不符',
      overrides: { H4: { raw: { chapterId: 'H4X', revisionId: sha(H.H4), text: H.H4 } } },
      expectedChapterCalls: ['H3', 'H4'],
    },
    {
      label: '返回 revisionId 与索引不符',
      overrides: { H4: { raw: { chapterId: 'H4', revisionId: sha('other'), text: H.H4 } } },
      expectedChapterCalls: ['H3', 'H4'],
    },
    {
      label: '同支范围内端口返回 null（索引有章不得当缺章）',
      overrides: { H4: { raw: null } },
      expectedChapterCalls: ['H3', 'H4'],
    },
  ];

  for (const entry of cases) {
    const fixture = setup({ specs: midSpecs(), predecessorId: 'H5', fromOrder: 3, scope: { ledger, overrides: entry.overrides } });
    const result = await fixture.read({ fromOrder: 3 });
    assertFailure(result, 'stale', `L11-${entry.label}`);
    assert.deepEqual(fixture.calls.chapter, entry.expectedChapterCalls, `L11-${entry.label}：读取到漂移即停，不读后续章`);
    assert.equal(fixture.calls.ledger, 1);
    assert.equal(fixture.calls.readDraft, 0);
    assertNoEcho(result, ['ALTERED', 'C3-a', 'C4-a', 'C5-a', 'H4X', 'other'], `L11-${entry.label}`);
  }
});

/* ------------------------------------------------------------------ */
/* L12 位置不符：更早同支依据章仍读取                                  */
/* ------------------------------------------------------------------ */

test('L12 位置不符：同支更早/错序依据章仍读取并按 08 列 stale；不因更早而在范围外跳过', async () => {
  const specs = [spec('H2', 2, 'Q2'), spec('H3', 3, 'Q3'), spec('H4', 4, 'Q4')];
  const ledger = ledgerOf([
    lineOf('L1', 'T', [
      cp({ order: 3, basis: basisOf('H2', sha('Q2'), 'Q2'), pending: ['SECRET-P'] }), // H2 是第 2 章 → 位置不符
      cp({ order: 4, basis: basisOf('H3', sha('Q3'), 'Q3'), pending: [] }), // H3 是第 3 章 → 位置不符
    ]),
  ]);
  const fixture = setup({ specs, predecessorId: 'H4', fromOrder: 3, scope: { ledger } });

  const result = await fixture.read({ fromOrder: 3 });
  assert.equal(result.ok, true, '依据章身份/摘要本身没漂移，不整份 stale');
  assertSuccess(result, { label: 'L12', fromOrder: 3, throughOrder: 4 });
  assert.deepEqual(result, {
    ok: true,
    action: 'lines',
    lines: [{
      latestOrder: 4,
      pending: 'unverified',
      needsCheck: true,
      checks: [
        { order: 3, check: 'stale', line: null },
        { order: 4, check: 'stale', line: null },
      ],
    }],
  });
  assert.deepEqual(fixture.calls.chapter, ['H2', 'H3'], '同支且不晚于截止的更早依据章 H2 仍读取；H4 未被需要');
  assertNoEcho(result, ['SECRET-P', 'Q2', 'Q3'], 'L12');
});

/* ------------------------------------------------------------------ */
/* L13 上限：匹配线 16 / 17                                            */
/* ------------------------------------------------------------------ */

test('L13 上限·匹配线：16 条匹配线正常，17 条整份 limit 且不读章', async () => {
  const specs = [spec('H1', 1, 'Q1')];
  const base = { order: 1, basis: basisOf('H1', sha('Q1'), 'Q1'), pending: [] };

  const sixteen = ledgerOf(Array.from({ length: 16 }, (_, index) => lineOf(`L${index + 1}`, '线', [cp(base)])));
  const sixteenFixture = setup({ specs, predecessorId: 'H1', fromOrder: 1, scope: { ledger: sixteen } });
  const sixteenResult = await sixteenFixture.read({ fromOrder: 1 });
  assertSuccess(sixteenResult, { label: 'L13-16', fromOrder: 1, throughOrder: 1 });
  assert.equal(sixteenResult.lines.length, 16);
  assert.deepEqual(
    sixteenResult.lines.map(line => line.checks[0]),
    Array.from({ length: 16 }, () => ({ order: 1, check: 'unique', line: 1 })),
  );
  assert.deepEqual(sixteenFixture.calls.chapter, ['H1']);
  assert.equal(sixteenFixture.calls.ledger, 1);

  const seventeen = ledgerOf(Array.from({ length: 17 }, (_, index) => lineOf(`L${index + 1}`, '线', [cp(base)])));
  const seventeenFixture = setup({ specs, predecessorId: 'H1', fromOrder: 1, scope: { ledger: seventeen } });
  const seventeenResult = await seventeenFixture.read({ fromOrder: 1 });
  assertFailure(seventeenResult, 'limit', 'L13-17');
  assert.equal(seventeenFixture.calls.ledger, 1);
  assert.deepEqual(seventeenFixture.calls.chapter, [], '超限在读取章节前整份拒绝，不悄悄截断');
  assert.equal(JSON.stringify(seventeenResult).includes('lines'), false, '失败不得带部分 lines');
});

/* ------------------------------------------------------------------ */
/* L14 上限：输出 checks 64 / 65                                       */
/* ------------------------------------------------------------------ */

test('L14 上限·输出 checks：64 个待核步骤正常，65 个整份 limit；末项章序不等于截止章序', async () => {
  const specs = [spec('H1', 1, 'Q1'), spec('H65', 65, 'Q65')];
  const missingCheckpoint = order => cp({
    order,
    basis: basisOf(`M${order}`, sha(`q${order}`), `q${order}`), // 索引中不存在 → unavailable
    pending: [],
  });

  // 64 个接点（order 1..64），截止 65 但最后显式接点是 64 → latestOrder 64。
  const sixtyFour = ledgerOf([
    lineOf('L1', 'T', Array.from({ length: 64 }, (_, index) => missingCheckpoint(index + 1))),
  ]);
  const sixtyFourFixture = setup({ specs, predecessorId: 'H65', fromOrder: 1, scope: { ledger: sixtyFour } });
  const sixtyFourResult = await sixtyFourFixture.read({ fromOrder: 1 });
  assertSuccess(sixtyFourResult, { label: 'L14-64', fromOrder: 1, throughOrder: 65 });
  assert.equal(sixtyFourResult.lines.length, 1);
  assert.equal(sixtyFourResult.lines[0].latestOrder, 64, 'latestOrder 取截止时最后显式接点章序，不硬填截止值');
  assert.equal(sixtyFourResult.lines[0].pending, 'unverified');
  assert.equal(sixtyFourResult.lines[0].needsCheck, true);
  assert.equal(sixtyFourResult.lines[0].checks.length, 64);
  assert.deepEqual(sixtyFourResult.lines[0].checks, Array.from({ length: 64 }, (_, index) => ({
    order: index + 1,
    check: 'unavailable',
    line: null,
  })));
  assert.deepEqual(sixtyFourFixture.calls.chapter, ['H1'], '缺失依据章不读，只读被改旧章');
  assert.equal(sixtyFourFixture.calls.ledger, 1);

  // 65 个接点（order 1..65）→ 65 个输出 checks，超过 64 → 整份 limit。
  const sixtyFive = ledgerOf([
    lineOf('L1', 'T', Array.from({ length: 65 }, (_, index) => missingCheckpoint(index + 1))),
  ]);
  const sixtyFiveFixture = setup({ specs, predecessorId: 'H65', fromOrder: 1, scope: { ledger: sixtyFive } });
  const sixtyFiveResult = await sixtyFiveFixture.read({ fromOrder: 1 });
  assertFailure(sixtyFiveResult, 'limit', 'L14-65');
  assert.equal(sixtyFiveFixture.calls.ledger, 1);
  assert.deepEqual(sixtyFiveFixture.calls.chapter, ['H1'], '65 checks 需读取后才知道，但超限整份拒绝');
  assert.equal(JSON.stringify(sixtyFiveResult).includes('lines'), false, '失败不得带部分 lines');
});

/* ------------------------------------------------------------------ */
/* L15 上限：所需章 256 / 257，不受全书章数限制                        */
/* ------------------------------------------------------------------ */

test('L15 上限·所需章：全书 260 章而所需 256 章正常；所需 257 章整份 limit 且不读章', async () => {
  // 全书 260 章：H1..H260；前 256/257 章为所需，其余为截止后的未来章。
  const allSpecs = Array.from({ length: 260 }, (_, index) => spec(`H${index + 1}`, index + 1, `q${index + 1}`));
  const quoteOf = order => `q${order}`;

  // 256 个所需章（含 edited H1）：全部可读、全部唯一，checks 只留末步。
  const cps256 = Array.from({ length: 256 }, (_, index) => cp({
    order: index + 1,
    basis: basisOf(`H${index + 1}`, sha(quoteOf(index + 1)), quoteOf(index + 1)),
    pending: index === 255 ? ['p'] : [],
  }));
  const fixture256 = setup({
    specs: allSpecs,
    predecessorId: 'H256',
    fromOrder: 1,
    scope: { ledger: ledgerOf([lineOf('L1', 'T', cps256)]) },
  });
  const result256 = await fixture256.read({ fromOrder: 1 });
  assertSuccess(result256, { label: 'L15-256', fromOrder: 1, throughOrder: 256 });
  assert.deepEqual(result256, {
    ok: true,
    action: 'lines',
    lines: [{
      latestOrder: 256,
      pending: 'open',
      needsCheck: false,
      checks: [{ order: 256, check: 'unique', line: 1 }],
    }],
  });
  assert.equal(fixture256.calls.chapter.length, 256, '恰好读所需的 256 章');
  assert.equal(fixture256.calls.chapter[0], 'H1');
  assert.equal(fixture256.calls.chapter[255], 'H256');
  assert.equal(fixture256.calls.chapter.includes('H257'), false, '截止后的 H257..H260 不读');
  assert.equal(fixture256.calls.ledger, 1);

  // 257 个所需章：H1..H257 → 超 256 → 整份 limit，零章读；全书 260 章不是限制依据。
  const cps257 = Array.from({ length: 257 }, (_, index) => cp({
    order: index + 1,
    basis: basisOf(`H${index + 1}`, sha(quoteOf(index + 1)), quoteOf(index + 1)),
    pending: [],
  }));
  const fixture257 = setup({
    specs: allSpecs,
    predecessorId: 'H257',
    fromOrder: 1,
    scope: { ledger: ledgerOf([lineOf('L1', 'T', cps257)]) },
  });
  const result257 = await fixture257.read({ fromOrder: 1 });
  assertFailure(result257, 'limit', 'L15-257');
  assert.equal(fixture257.calls.ledger, 1);
  assert.deepEqual(fixture257.calls.chapter, [], '超 256 所需章在读取前整份拒绝');
  assert.equal(JSON.stringify(result257).includes('lines'), false, '失败不得带部分 lines');
});

/* ------------------------------------------------------------------ */
/* L16 至少 257 章合成项目：只读目标章                                 */
/* ------------------------------------------------------------------ */

test('L16 至少 257 章合成项目只读目标章：260 章项目只读被改旧章与两个目标依据章，不读未来/无关章', async () => {
  const allSpecs = Array.from({ length: 260 }, (_, index) => spec(`H${index + 1}`, index + 1, `K${index + 1}-a\nK${index + 1}-b`));
  const ledger = ledgerOf([
    lineOf('L1', 'T', [
      cp({ order: 3, basis: basisOf('H3', sha('K3-a\nK3-b'), 'K3-b'), pending: ['SECRET-P'] }), // 被改旧章上的接点
      cp({ order: 5, basis: basisOf('H5', sha('K5-a\nK5-b'), 'K5-a'), pending: null }),
      cp({ order: 6, basis: basisOf('H6', sha('K6-a\nK6-b'), 'K6-a'), pending: ['SECRET-FUTURE'] }), // 截止 5 之后的未来接点
    ]),
  ]);
  const fixture = setup({ specs: allSpecs, predecessorId: 'H5', fromOrder: 3, scope: { ledger } });

  const result = await fixture.read({ fromOrder: 3 });
  assertSuccess(result, { label: 'L16', fromOrder: 3, throughOrder: 5 });
  assert.deepEqual(result, {
    ok: true,
    action: 'lines',
    lines: [{
      latestOrder: 5,
      pending: 'unknown',
      needsCheck: false,
      checks: [{ order: 5, check: 'unique', line: 1 }],
    }],
  });
  assert.deepEqual(fixture.calls.chapter, ['H3', 'H5'], '260 章项目只读目标章 H3、H5；H4/H6 及 H1..H2、H7..H260 不读');
  assert.equal(fixture.calls.chapter.includes('H4'), false);
  assert.equal(fixture.calls.chapter.includes('H6'), false);
  assert.equal(fixture.calls.ledger, 1);
  assert.equal(fixture.calls.readDraft, 0);
  assertNoEcho(result, ['SECRET-FUTURE', 'SECRET-P', 'K3', 'K5', 'K6', 'H4', 'H6', 'H260'], 'L16');
});

/* ------------------------------------------------------------------ */
/* L17 非法输入零读、参数先复制、空原型                                */
/* ------------------------------------------------------------------ */

test('L17 非法输入零读：非正安全整数、额外键、类实例、异常 getter/Proxy 一律 invalid 且不读依赖', async () => {
  const specs = [spec('H3', 3, 'Q3')];
  const ledger = ledgerOf([lineOf('L1', 'T', [cp({ order: 3, basis: basisOf('H3', sha('Q3'), 'Q3'), pending: null })])]);
  const fixture = setup({ specs, predecessorId: 'H3', fromOrder: 3, scope: { ledger } });

  class InputClass {
    constructor() {
      this.fromOrder = 3;
    }
  }
  const throwingGetter = {};
  Object.defineProperty(throwingGetter, 'fromOrder', {
    enumerable: true,
    get() {
      throw new Error('SECRET-GETTER');
    },
  });
  const throwingProxy = new Proxy({ fromOrder: 3 }, {
    ownKeys() {
      throw new Error('SECRET-PROXY');
    },
  });
  const badInputs = [
    ['undefined', undefined],
    ['null', null],
    ['空对象', {}],
    ['0', { fromOrder: 0 }],
    ['负数', { fromOrder: -1 }],
    ['小数', { fromOrder: 1.5 }],
    ['字符串', { fromOrder: '3' }],
    ['NaN', { fromOrder: NaN }],
    ['Infinity', { fromOrder: Infinity }],
    ['超安全整数', { fromOrder: Number.MAX_SAFE_INTEGER + 1 }],
    ['null 值', { fromOrder: null }],
    ['布尔', { fromOrder: true }],
    ['BigInt', { fromOrder: 1n }],
    ['额外键', { fromOrder: 3, extra: 1 }],
    ['符号键', { fromOrder: 3, [Symbol('extra')]: 1 }],
    ['数组', []],
    ['字符串根', 'x'],
    ['Date', new Date()],
    ['类实例', new InputClass()],
    ['抛错 getter', throwingGetter],
    ['抛错 Proxy', throwingProxy],
    ['空原型 0', Object.assign(Object.create(null), { fromOrder: 0 })],
  ];
  for (const [label, input] of badInputs) {
    const result = await readDeskLines(fixture.scope, input);
    assertFailure(result, 'invalid', `L17-${label}`);
    assert.equal(fixture.calls.ledger, 0, `L17-${label}：非法输入不得读台账`);
    assert.deepEqual(fixture.calls.chapter, [], `L17-${label}：非法输入不得读章`);
    assert.equal(fixture.calls.readDraft, 0);
    assertNoEcho(result, ['SECRET-GETTER', 'SECRET-PROXY'], `L17-${label}`);
  }

  // 空原型业务输入是合法的（普通对象或空原型），正常成功。
  const nullProtoInput = Object.assign(Object.create(null), { fromOrder: 3 });
  const nullProtoResult = await readDeskLines(fixture.scope, nullProtoInput);
  assertSuccess(nullProtoResult, { label: 'L17-空原型', fromOrder: 3, throughOrder: 3 });
  assert.deepEqual(nullProtoResult.lines[0].checks, [{ order: 3, check: 'unique', line: 1 }]);
  assert.equal(fixture.calls.ledger, 1, '只读一次台账');

  // 第一处 await 前复制业务参数：等待台账时修改 input，结果仍按原 fromOrder 判断。
  const mutatingInput = { fromOrder: 3 };
  const midLedger = ledgerOf([midLine('L1', { pending3: null, pending4: null, pending5: ['p'] })]);
  const mutating = setup({
    specs: midSpecs(),
    predecessorId: 'H5',
    fromOrder: 3,
    scope: {
      ledger: midLedger,
      onLedger: () => {
        mutatingInput.fromOrder = 99;
      },
    },
  });
  const mutatingResult = await readDeskLines(mutating.scope, mutatingInput);
  assert.equal(mutatingInput.fromOrder, 99, 'hook 确实在 await 期间修改了输入');
  assertSuccess(mutatingResult, { label: 'L17-先复制', fromOrder: 3, throughOrder: 5 });
  assert.deepEqual(mutatingResult, {
    ok: true,
    action: 'lines',
    lines: [{
      latestOrder: 5,
      pending: 'open',
      needsCheck: false,
      checks: [{ order: 5, check: 'unique', line: 2 }],
    }],
  });
  assert.equal(mutating.calls.ledger, 1);
});

/* ------------------------------------------------------------------ */
/* L18 拒绝回显与白名单                                                */
/* ------------------------------------------------------------------ */

test('L18 拒绝回显：成功/失败均不泄漏正文、标题、进度、待办、线 id、路径、摘要或错误详情', async () => {
  const body = 'SECRETBODY\nSECRETQUOTE';
  const ledger = ledgerOf([
    lineOf('SECRETLINE', 'SECRETTITLE', [
      cp({
        order: 3,
        basis: basisOf('H3', sha(body), 'SECRETQUOTE'),
        pending: ['SECRETPENDING'],
        progress: 'SECRETPROGRESS',
      }),
    ]),
  ], 'SECRETPROJ');
  const fixture = setup({
    specs: [spec('H3', 3, body)],
    predecessorId: 'H3',
    fromOrder: 3,
    projectId: 'SECRETPROJ',
    projectDir: 'SECRET/DIR',
    scope: { ledger },
  });

  const result = await fixture.read({ fromOrder: 3 });
  assert.equal(result.ok, true);
  assertSuccess(result, { label: 'L18', fromOrder: 3, throughOrder: 3 });
  assert.deepEqual(result, {
    ok: true,
    action: 'lines',
    lines: [{
      latestOrder: 3,
      pending: 'open',
      needsCheck: false,
      checks: [{ order: 3, check: 'unique', line: 2 }],
    }],
  });
  const serialized = JSON.stringify(result);
  assertNoEcho(result, [
    'SECRETBODY', 'SECRETQUOTE', 'SECRETTITLE', 'SECRETPENDING', 'SECRETPROGRESS',
    'SECRETLINE', 'SECRETPROJ', 'SECRET/DIR', 'sha256:', 'synthetic-root', 'session-l',
  ], 'L18-成功');
  for (const key of ['"index"', '"latestIndex"', '"steps"', '"point"', '"offset"', '"id"', '"title"', '"progress"']) {
    assert.equal(serialized.includes(key), false, `L18：成功结果不得含后台字段 ${key}`);
  }
  assert.equal(serialized.includes('SECRET'), false, 'L18：成功结果不应出现任何敏感标记');

  // 失败也只回 ok/code，不回显错误详情或路径。
  const failing = setup({
    specs: [spec('H3', 3, body)],
    predecessorId: 'H3',
    fromOrder: 3,
    projectId: 'SECRETPROJ',
    projectDir: 'SECRET/DIR',
    scope: { ledger },
  });
  failing.scope.ledger = async () => {
    throw new Error('SECRET-ERROR-MESSAGE');
  };
  const failed = await failing.read({ fromOrder: 3 });
  assertFailure(failed, 'read', 'L18-失败');
  assertNoEcho(failed, ['SECRET-ERROR-MESSAGE', 'SECRETPROJ', 'SECRET/DIR', 'SECRETBODY', 'sha256:'], 'L18-失败');
});

/* ------------------------------------------------------------------ */
/* L19 绑定 scope 失败与索引结构坏                                     */
/* ------------------------------------------------------------------ */

test('L19 绑定 scope 失败返回 scope；索引/source 结构坏返回 invalid；均先于台账/章节读取', async () => {
  const baseSpecs = midSpecs();
  const baseIndex = makeIndex({ specs: baseSpecs });
  const baseSource = makeSource({ predecessor: predecessorOf(baseIndex, 'H5') });
  const validLedger = ledgerOf([midLine('L1')]);
  const input = { fromOrder: 3 };

  // ---- 绑定范围不符：一律 scope，且不读台账（除异项目台账必须读一次才能判） ----
  const scopeCases = [];
  {
    // 异项目（source vs index）。
    const source = makeSource({ projectId: 'P1', predecessor: predecessorOf(baseIndex, 'H5') });
    const built = bareScope({ source, index: baseIndex });
    scopeCases.push(['source/index 异项目', built.scope, built.calls, 'scope', 0]);
  }
  {
    // 异项目台账（结构合法但 projectId 不同）→ 读一次台账后 scope。
    const ledger = ledgerOf([midLine('L1')], 'P1');
    const built = bareScope({ source: baseSource, index: baseIndex, ledger });
    scopeCases.push(['台账异项目', built.scope, built.calls, 'scope', 1]);
  }
  {
    // 源支线不存在。
    const source = makeSource({ branchId: 'M9', predecessor: predecessorOf(baseIndex, 'H5') });
    const built = bareScope({ source, index: baseIndex });
    scopeCases.push(['源支线不存在', built.scope, built.calls, 'scope', 0]);
  }
  {
    // 前章不在索引。
    const source = makeSource({ predecessor: { chapterId: 'H9', revisionId: sha('Q9'), order: 5 } });
    const built = bareScope({ source, index: baseIndex });
    scopeCases.push(['前章不在索引', built.scope, built.calls, 'scope', 0]);
  }
  {
    // 前章在别支。
    const index = makeIndex({ specs: [...baseSpecs, spec('H3B', 3, 'S3', { branchId: 'M2' })] });
    const source = makeSource({ predecessor: predecessorOf(index, 'H3B') });
    const built = bareScope({ source, index });
    scopeCases.push(['前章在别支', built.scope, built.calls, 'scope', 0]);
  }
  {
    // 前章章序不符。
    const source = makeSource({ predecessor: { chapterId: 'H5', revisionId: sha(H.H5), order: 4 } });
    const built = bareScope({ source, index: baseIndex });
    scopeCases.push(['前章章序不符', built.scope, built.calls, 'scope', 0]);
  }
  {
    // 前章修订不符。
    const source = makeSource({ predecessor: { chapterId: 'H5', revisionId: sha('旧前章'), order: 5 } });
    const built = bareScope({ source, index: baseIndex });
    scopeCases.push(['前章修订不符', built.scope, built.calls, 'scope', 0]);
  }
  {
    // 超截止：fromOrder=6 > predecessor.order=5。
    const index = makeIndex({ specs: [...baseSpecs, spec('H6', 6, 'Q6')] });
    const source = makeSource({ predecessor: predecessorOf(index, 'H5') });
    const built = bareScope({ source, index });
    scopeCases.push(['超截止', built.scope, built.calls, 'scope', 0, { fromOrder: 6 }]);
  }
  {
    // 没有同支同序的起点章（M1 缺 order 2）。
    const index = makeIndex({ specs: [spec('H1', 1, 'Q1'), spec('H3', 3, 'Q3'), spec('H4', 4, 'Q4'), spec('H5', 5, 'Q5')] });
    const source = makeSource({ predecessor: predecessorOf(index, 'H5') });
    const built = bareScope({ source, index });
    scopeCases.push(['无同支同序起点章', built.scope, built.calls, 'scope', 0, { fromOrder: 2 }]);
  }
  {
    // 起点章只在别支（M2 有 order 2，M1 没有）。
    const index = makeIndex({ specs: [spec('H3', 3, 'Q3'), spec('H4', 4, 'Q4'), spec('H2B', 2, 'S2', { branchId: 'M2' })] });
    const source = makeSource({ predecessor: predecessorOf(index, 'H4') });
    const built = bareScope({ source, index });
    scopeCases.push(['起点章只在别支', built.scope, built.calls, 'scope', 0, { fromOrder: 2 }]);
  }
  {
    // scope 本身缺失 / source、index 缺失：缺合法绑定范围 → scope。
    const built = bareScope({ source: baseSource, index: baseIndex });
    scopeCases.push(['scope 为 null', null, built.calls, 'scope', 0]);
    const noSource = bareScope({ source: null, index: baseIndex });
    scopeCases.push(['source 缺失', noSource.scope, noSource.calls, 'scope', 0]);
    const noIndex = bareScope({ source: baseSource, index: null });
    scopeCases.push(['index 缺失', noIndex.scope, noIndex.calls, 'scope', 0]);
  }
  for (const [label, scope, calls, code, ledgerCalls, overrides = {}] of scopeCases) {
    const result = await readDeskLines(scope, { ...input, ...overrides });
    assertFailure(result, code, `L19-${label}`);
    assert.equal(calls.ledger, ledgerCalls, `L19-${label}：台账读取次数`);
    assert.equal(calls.chapter, 0, `L19-${label}：不得读章`);
    assert.equal(calls.readDraft, 0);
  }
  // 输入非法先于 scope 缺失：仍是 invalid。
  assertFailure(await readDeskLines(null, { fromOrder: 0 }), 'invalid', 'L19-输入先于 scope');

  // ---- 结构坏：invalid，先于绑定/台账 ----
  const rawIndexBase = () => ({
    projectId: 'P09',
    branches: [{ id: 'M1', title: '主线', dir: 'main' }],
    chapters: [
      { id: 'H1', branchId: 'M1', order: 1, revisionId: sha('Q1') },
      { id: 'H2', branchId: 'M1', order: 2, revisionId: sha('Q2') },
    ],
  });
  const rawSource = () => makeSource({ predecessor: { chapterId: 'H1', revisionId: sha('Q1'), order: 1 } });
  const sourceOk = rawSource();
  const indexOk = rawIndexBase();
  const structural = [];
  const pushIndex = (label, index) => structural.push([label, sourceOk, index]);
  const pushSource = (label, source) => structural.push([label, source, indexOk]);

  const sparse = (items, length) => {
    const copy = items.slice();
    copy.length = length;
    return copy;
  };
  pushIndex('索引 projectId U+2028', { ...rawIndexBase(), projectId: 'P\u202809' });
  pushIndex('索引 projectId 控制字符', { ...rawIndexBase(), projectId: 'P\t09' });
  pushIndex('索引 branches 非数组', { ...rawIndexBase(), branches: {} });
  pushIndex('索引 branches 稀疏', { ...rawIndexBase(), branches: sparse([{ id: 'M1' }], 2) });
  pushIndex('索引 branch id 空', { ...rawIndexBase(), branches: [{ id: '' }] });
  pushIndex('索引 branch id 重复', { ...rawIndexBase(), branches: [{ id: 'M1' }, { id: 'M1' }] });
  pushIndex('索引 chapters 非数组', { ...rawIndexBase(), chapters: {} });
  pushIndex('索引 chapters 稀疏', { ...rawIndexBase(), chapters: sparse(rawIndexBase().chapters, 3) });
  pushIndex('索引 chapter id U+2028', {
    ...rawIndexBase(),
    chapters: [{ id: 'H\u20281', branchId: 'M1', order: 1, revisionId: sha('Q1') }],
  });
  pushIndex('索引 chapter id 控制字符', {
    ...rawIndexBase(),
    chapters: [{ id: 'H\t1', branchId: 'M1', order: 1, revisionId: sha('Q1') }],
  });
  pushIndex('索引 chapter branchId 控制字符', {
    ...rawIndexBase(),
    chapters: [{ id: 'H1', branchId: 'M\t1', order: 1, revisionId: sha('Q1') }],
  });
  pushIndex('索引 chapter order 0', {
    ...rawIndexBase(),
    chapters: [{ id: 'H1', branchId: 'M1', order: 0, revisionId: sha('Q1') }],
  });
  pushIndex('索引 chapter revision 坏', {
    ...rawIndexBase(),
    chapters: [{ id: 'H1', branchId: 'M1', order: 1, revisionId: 'sha256:bad' }],
  });
  pushIndex('索引 chapter 支线不存在', {
    ...rawIndexBase(),
    chapters: [{ id: 'H1', branchId: 'M9', order: 1, revisionId: sha('Q1') }],
  });
  pushIndex('索引 chapter id 重复', {
    ...rawIndexBase(),
    chapters: [
      { id: 'H1', branchId: 'M1', order: 1, revisionId: sha('Q1') },
      { id: 'H1', branchId: 'M1', order: 2, revisionId: sha('Q2') },
    ],
  });
  pushIndex('索引同支同序重复', {
    ...rawIndexBase(),
    chapters: [
      { id: 'H1', branchId: 'M1', order: 1, revisionId: sha('Q1') },
      { id: 'H2', branchId: 'M1', order: 1, revisionId: sha('Q2') },
    ],
  });
  pushIndex('索引非普通对象', Object.assign(Object.create({ projectId: 'P09' }), rawIndexBase()));
  pushIndex('索引为数组', []);

  pushSource('source projectId 控制字符', makeSource({ projectId: 'P\t09', predecessor: { chapterId: 'H1', revisionId: sha('Q1'), order: 1 } }));
  pushSource('source projectId U+2028', makeSource({ projectId: 'P\u202809', predecessor: { chapterId: 'H1', revisionId: sha('Q1'), order: 1 } }));
  pushSource('source branchId 控制字符', makeSource({ branchId: 'M\t1', predecessor: { chapterId: 'H1', revisionId: sha('Q1'), order: 1 } }));
  pushSource('source predecessor.chapterId U+2028', makeSource({ predecessor: { chapterId: 'H\u20281', revisionId: sha('Q1'), order: 1 } }));
  pushSource('source versionId 控制字符', { ...sourceOk, versionId: 'V\n1' });
  pushSource('source 缺 projectId', { ...sourceOk, projectId: undefined });
  pushSource('source predecessor.order 0', { ...sourceOk, predecessor: { ...sourceOk.predecessor, order: 0 } });
  pushSource('source predecessor 缺失', { ...sourceOk, predecessor: null });

  for (const [label, source, index] of structural) {
    const built = bareScope({ source, index, ledger: validLedger });
    const result = await readDeskLines(built.scope, input);
    assertFailure(result, 'invalid', `L19-${label}`);
    assert.equal(built.calls.ledger, 0, `L19-${label}：结构坏不得读台账`);
    assert.equal(built.calls.chapter, 0, `L19-${label}：结构坏不得读章`);
    assert.equal(built.calls.readDraft, 0);
  }
});

/* ------------------------------------------------------------------ */
/* L20 坏台账整份 invalid                                              */
/* ------------------------------------------------------------------ */

test('L20 坏台账整份 invalid：稀疏/上限/控制字符/类实例/getter 都拒绝且不读章；坏台账+异项目仍 invalid', async () => {
  const goodCp = () => cp({ order: 3, basis: basisOf('H3', sha(H.H3), 'C3-b'), pending: null });
  const goodLine = () => lineOf('L1', '线', [goodCp()]);
  const goodLedger = () => ledgerOf([goodLine()]);
  const sparse = (items, length) => {
    const copy = items.slice();
    copy.length = length;
    return copy;
  };
  const longPending = Array.from({ length: 7 }, (_, index) => `p${index}`);
  const holePending = ['a'];
  delete holePending[0];
  const sparsePending = [];
  sparsePending[1] = 'x';

  class LedgerClass {
    constructor() {
      Object.assign(this, goodLedger());
    }
  }
  class LineClass {
    constructor() {
      Object.assign(this, goodLine());
    }
  }
  class CheckpointClass {
    constructor() {
      Object.assign(this, goodCp());
    }
  }

  const cases = [
    ['ledger 为 undefined', undefined],
    ['ledger 为字符串', 'x'],
    ['ledger 为数组', []],
    ['ledger 为数字', 42],
    ['ledger 为布尔', true],
    ['ledger 为类实例', new LedgerClass()],
    ['ledger 原型带字段', Object.assign(Object.create({ version: 1, projectId: 'P09', lines: [] }), {})],
    ['缺 version', { projectId: 'P09', lines: [goodLine()] }],
    ['version 2', { version: 2, projectId: 'P09', lines: [goodLine()] }],
    ['version 字符串', { version: '1', projectId: 'P09', lines: [goodLine()] }],
    ['缺 projectId', { version: 1, lines: [goodLine()] }],
    ['projectId 空', { version: 1, projectId: '', lines: [goodLine()] }],
    ['projectId 前空白', { version: 1, projectId: ' P09', lines: [goodLine()] }],
    ['projectId 控制字符', { version: 1, projectId: 'P\t09', lines: [goodLine()] }],
    ['projectId U+2028', { version: 1, projectId: 'P\u202809', lines: [goodLine()] }],
    ['缺 lines', { version: 1, projectId: 'P09' }],
    ['lines 非数组', { version: 1, projectId: 'P09', lines: {} }],
    ['41 条线', ledgerOf(Array.from({ length: 41 }, (_, index) => lineOf(`L${index + 1}`, '线', [goodCp()])))],
    ['稀疏 lines', { version: 1, projectId: 'P09', lines: sparse([goodLine()], 2) }],
    ['lines 元素 undefined', { version: 1, projectId: 'P09', lines: [undefined] }],
    ['line 为类实例', ledgerOf([new LineClass()])],
    ['line 缺 checkpoints', { version: 1, projectId: 'P09', lines: [{ id: 'L1', title: '线' }] }],
    ['line id 非法', ledgerOf([lineOf('bad id', '线', [goodCp()])])],
    ['line id 重复', ledgerOf([goodLine(), goodLine()])],
    ['line title 空', ledgerOf([lineOf('L1', '', [goodCp()])])],
    ['line checkpoints 空', ledgerOf([lineOf('L1', '线', [])])],
    ['checkpoints 稀疏', ledgerOf([lineOf('L1', '线', sparse([goodCp()], 2))])],
    ['checkpoint 为类实例', ledgerOf([lineOf('L1', '线', [new CheckpointClass()])])],
    ['checkpoint 缺 branchId', ledgerOf([lineOf('L1', '线', [{ chapterOrder: 3, basis: goodCp().basis, progress: '进展', pending: null }])])],
    ['checkpoint branchId 空', ledgerOf([lineOf('L1', '线', [{ ...goodCp(), branchId: '' }])])],
    ['checkpoint branchId 前空白', ledgerOf([lineOf('L1', '线', [{ ...goodCp(), branchId: ' M1' }])])],
    ['checkpoint branchId 控制字符', ledgerOf([lineOf('L1', '线', [{ ...goodCp(), branchId: 'M\t1' }])])],
    ['checkpoint branchId U+2028', ledgerOf([lineOf('L1', '线', [{ ...goodCp(), branchId: 'M\u20281' }])])],
    ['checkpoint 缺 chapterOrder', ledgerOf([lineOf('L1', '线', [{ branchId: 'M1', basis: goodCp().basis, progress: '进展', pending: null }])])],
    ['checkpoint chapterOrder 0', ledgerOf([lineOf('L1', '线', [{ ...goodCp(), chapterOrder: 0 }])])],
    ['checkpoint chapterOrder 小数', ledgerOf([lineOf('L1', '线', [{ ...goodCp(), chapterOrder: 1.5 }])])],
    ['checkpoint chapterOrder 字符串', ledgerOf([lineOf('L1', '线', [{ ...goodCp(), chapterOrder: '3' }])])],
    ['checkpoint 缺 basis', ledgerOf([lineOf('L1', '线', [{ branchId: 'M1', chapterOrder: 3, progress: '进展', pending: null }])])],
    ['basis 缺 chapterId', ledgerOf([lineOf('L1', '线', [{ ...goodCp(), basis: { revisionId: sha(H.H3), quote: 'C3-b' } }])])],
    ['basis chapterId 空', ledgerOf([lineOf('L1', '线', [{ ...goodCp(), basis: { ...goodCp().basis, chapterId: '' } }])])],
    ['basis chapterId 前空白', ledgerOf([lineOf('L1', '线', [{ ...goodCp(), basis: { ...goodCp().basis, chapterId: ' H3' } }])])],
    ['basis chapterId 控制字符', ledgerOf([lineOf('L1', '线', [{ ...goodCp(), basis: { ...goodCp().basis, chapterId: 'H\t3' } }])])],
    ['basis chapterId U+2028', ledgerOf([lineOf('L1', '线', [{ ...goodCp(), basis: { ...goodCp().basis, chapterId: 'H\u20283' } }])])],
    ['basis revisionId 坏', ledgerOf([lineOf('L1', '线', [{ ...goodCp(), basis: { ...goodCp().basis, revisionId: 'sha256:bad' } }])])],
    ['basis quote 空白', ledgerOf([lineOf('L1', '线', [{ ...goodCp(), basis: { ...goodCp().basis, quote: '   ' } }])])],
    ['basis 缺 quote', ledgerOf([lineOf('L1', '线', [{ ...goodCp(), basis: { chapterId: 'H3', revisionId: sha(H.H3) } }])])],
    ['checkpoint 缺 progress', ledgerOf([lineOf('L1', '线', [{ branchId: 'M1', chapterOrder: 3, basis: goodCp().basis, pending: null }])])],
    ['progress 空', ledgerOf([lineOf('L1', '线', [{ ...goodCp(), progress: '' }])])],
    ['progress 前空白', ledgerOf([lineOf('L1', '线', [{ ...goodCp(), progress: ' 进展' }])])],
    ['checkpoint 缺 pending', ledgerOf([lineOf('L1', '线', [{ branchId: 'M1', chapterOrder: 3, basis: goodCp().basis, progress: '进展' }])])],
    ['pending 字符串', ledgerOf([lineOf('L1', '线', [{ ...goodCp(), pending: 'x' }])])],
    ['pending 元素非字符串', ledgerOf([lineOf('L1', '线', [{ ...goodCp(), pending: [1] }])])],
    ['pending 元素空串', ledgerOf([lineOf('L1', '线', [{ ...goodCp(), pending: [''] }])])],
    ['pending 7 项', ledgerOf([lineOf('L1', '线', [{ ...goodCp(), pending: longPending }])])],
    ['pending 稀疏', ledgerOf([lineOf('L1', '线', [{ ...goodCp(), pending: sparsePending }])])],
    ['pending 空槽', ledgerOf([lineOf('L1', '线', [{ ...goodCp(), pending: holePending }])])],
    ['pending 元素超长', ledgerOf([lineOf('L1', '线', [{ ...goodCp(), pending: ['x'.repeat(181)] }])])],
    ['1201 个接点', ledgerOf(Array.from({ length: 40 }, (_, lineIndex) => lineOf(
      `L${lineIndex + 1}`,
      '线',
      Array.from({ length: 31 }, (_, cpIndex) => cp({
        order: cpIndex + 1,
        basis: basisOf('H3', sha(H.H3), 'C3-b'),
        pending: null,
      })),
    )))],
    ['非选中线坏结构', ledgerOf([
      goodLine(),
      lineOf('L2', '线', [cp({ branchId: 'M2', order: 3, basis: basisOf('H3', sha(H.H3), 'C3-b'), pending: longPending })]),
    ])],
    ['坏台账且异项目', { version: 2, projectId: 'P99', lines: [goodLine()] }],
    ['坏台账且异项目（结构坏）', ledgerOf([lineOf('L1', '线', [{ ...goodCp(), progress: '' }])], 'P99')],
    ['getter 抛错', {
      version: 1,
      projectId: 'P09',
      get lines() {
        throw new Error('SECRET-LEDGER-GETTER');
      },
    }],
  ];

  for (const [label, ledger] of cases) {
    const fixture = setup({ specs: midSpecs(), predecessorId: 'H5', fromOrder: 3, scope: { ledger } });
    const result = await fixture.read({ fromOrder: 3 });
    assertFailure(result, 'invalid', `L20-${label}`);
    assert.equal(fixture.calls.ledger, 1, `L20-${label}：台账只读一次`);
    assert.deepEqual(fixture.calls.chapter, [], `L20-${label}：坏台账不得读章`);
    assert.equal(fixture.calls.readDraft, 0);
    assertNoEcho(result, ['SECRET-LEDGER-GETTER'], `L20-${label}`);
  }

  // 合法台账额外字段忽略、空原型台账接受。
  const extraLine = {
    ...goodLine(),
    extra: '忽略',
    checkpoints: [{ ...goodCp(), extra: '忽略', basis: { ...goodCp().basis, extra: '忽略' } }],
  };
  const extraLedger = { ...goodLedger(), extra: '忽略', lines: [extraLine] };
  const extraFixture = setup({ specs: midSpecs(), predecessorId: 'H5', fromOrder: 3, scope: { ledger: extraLedger } });
  const extraResult = await extraFixture.read({ fromOrder: 3 });
  assertSuccess(extraResult, { label: 'L20-额外字段', fromOrder: 3, throughOrder: 5 });
  assert.deepEqual(extraResult.lines[0].checks, [{ order: 3, check: 'unique', line: 2 }]);
  assert.equal(extraFixture.calls.ledger, 1);

  const nullProtoLedger = Object.assign(Object.create(null), goodLedger());
  assert.equal(parsePlotlineLedger(nullProtoLedger).ok, true, '夹具空原型台账是合法真实形状');
  const nullProtoFixture = setup({ specs: midSpecs(), predecessorId: 'H5', fromOrder: 3, scope: { ledger: nullProtoLedger } });
  const nullProtoResult = await nullProtoFixture.read({ fromOrder: 3 });
  assertSuccess(nullProtoResult, { label: 'L20-空原型台账', fromOrder: 3, throughOrder: 5 });
  assert.deepEqual(nullProtoResult.lines[0].checks, [{ order: 3, check: 'unique', line: 2 }]);
});

/* ------------------------------------------------------------------ */
/* L21 端口异常映射 read / limit / invalid                             */
/* ------------------------------------------------------------------ */

test('L21 端口异常：ledger/chapter 的 .code 映射；未编码异常与坏 hasher 归 read；不回显错误详情', async () => {
  const ledger = ledgerOf([midLine('L1', { pending3: [], pending4: [], pending5: [] })]);

  // ledger 抛受信码：limit / invalid / read 按码映射；零章读。
  for (const [code, expected] of [['limit', 'limit'], ['invalid', 'invalid'], ['read', 'read']]) {
    const fixture = setup({ specs: midSpecs(), predecessorId: 'H5', fromOrder: 3, scope: { ledger, ledgerError: code } });
    const result = await fixture.read({ fromOrder: 3 });
    assertFailure(result, expected, `L21-ledger-${code}`);
    assert.equal(fixture.calls.ledger, 1);
    assert.deepEqual(fixture.calls.chapter, []);
    assertNoEcho(result, ['synthetic'], `L21-ledger-${code}`);
  }

  // ledger 抛未编码异常 → read，不回显 message。
  {
    const fixture = setup({ specs: midSpecs(), predecessorId: 'H5', fromOrder: 3, scope: { ledger } });
    fixture.scope.ledger = async () => {
      throw new Error('SECRET-LEDGER-FAIL');
    };
    const result = await fixture.read({ fromOrder: 3 });
    assertFailure(result, 'read', 'L21-ledger-未编码');
    assertNoEcho(result, ['SECRET-LEDGER-FAIL'], 'L21-ledger-未编码');
  }

  // chapter 抛受信 read（I/O）→ read；只读到该章即停。
  {
    const fixture = setup({ specs: midSpecs(), predecessorId: 'H5', fromOrder: 3, scope: { ledger, overrides: { H3: { error: 'read' } } } });
    const result = await fixture.read({ fromOrder: 3 });
    assertFailure(result, 'read', 'L21-chapter-read');
    assert.equal(fixture.calls.ledger, 1);
    assert.deepEqual(fixture.calls.chapter, ['H3']);
    assertNoEcho(result, ['synthetic'], 'L21-chapter-read');
  }

  // chapter 抛未编码异常 → read，不回显 message。
  {
    const fixture = setup({ specs: midSpecs(), predecessorId: 'H5', fromOrder: 3, scope: { ledger } });
    fixture.scope.chapter = async () => {
      throw new Error('SECRET-CHAPTER-FAIL');
    };
    const result = await fixture.read({ fromOrder: 3 });
    assertFailure(result, 'read', 'L21-chapter-未编码');
    assertNoEcho(result, ['SECRET-CHAPTER-FAIL'], 'L21-chapter-未编码');
  }

  // chapter 返回畸形形状 → read（不是 stale，也不继续）。
  for (const [label, raw] of [
    ['非对象', 'bad'],
    ['缺字段', {}],
    ['text 非字符串', { chapterId: 'H3', revisionId: sha(H.H3), text: 5 }],
  ]) {
    const fixture = setup({ specs: midSpecs(), predecessorId: 'H5', fromOrder: 3, scope: { ledger, overrides: { H3: { raw } } } });
    const result = await fixture.read({ fromOrder: 3 });
    assertFailure(result, 'read', `L21-chapter-${label}`);
    assert.deepEqual(fixture.calls.chapter, ['H3']);
    assert.equal(fixture.calls.ledger, 1);
  }

  // hasher 抛异常 / 返回坏摘要 → read。
  for (const [label, hash] of [
    ['抛异常', () => { throw new Error('SECRET-HASH-FAIL'); }],
    ['返回非 sha256', () => 'bad'],
    ['返回非字符串', () => 123],
    ['返回 null', () => null],
  ]) {
    const fixture = setup({ specs: midSpecs(), predecessorId: 'H5', fromOrder: 3, scope: { ledger, hash } });
    const result = await fixture.read({ fromOrder: 3 });
    assertFailure(result, 'read', `L21-hasher-${label}`);
    assert.equal(fixture.calls.ledger, 1);
    assert.deepEqual(fixture.calls.chapter, ['H3'], '摘要校验失败在首章即停');
    assert.equal(fixture.calls.hashes.length, 1);
    assertNoEcho(result, ['SECRET-HASH-FAIL', 'bad'], `L21-hasher-${label}`);
  }

  // 任何失败都只有 ok/code。
  const readFailure = await readDeskLines(setup({
    specs: midSpecs(),
    predecessorId: 'H5',
    fromOrder: 3,
    scope: { ledger, overrides: { H3: { error: 'read' } } },
  }).scope, { fromOrder: 3 });
  assert.deepEqual(Object.keys(readFailure).sort(), ['code', 'ok']);
});
