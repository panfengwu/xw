/**
 * C｜人物本人旧经历：selectWitnessMemory 的独立单测（并行 08）。
 *
 * 黑盒测试：只从隔离副本真实编译产物 `../dist/domain/witness-memory.js` 调入口，并把成功结果
 * 实际送入 `../dist/domain/actor-context.js` 的 buildActorPacket → actorPrompt 核对最终消息。
 * 全部为离线、自造的合成编号（P1/P2/H1/K1/Q7…）与合成短正文；不读任务附件、源码、日志或
 * 真实作品，不访问网络、模型、演员或正式工程，不写任何文件。
 *
 * 覆盖口径（对齐 C-本人旧经历.md 与共用契约.md）：
 * - 版本双键先核形状再比相等；坏键 invalid，合法不同 version（即使余下也坏）。
 * - chapters 与 records 结构先验；全部记录先经 047 解析器核基本结构、再核未修剪原始编号；
 *   坏记录/重复 recordId/稀疏/超限一律 invalid，不含部分结果。
 * - 显式 branchId + knowledgeId 唯一初始记录、holder 精确等于 actor、witnessed + remembers、
 *   无 @cut: / speech 关联 / withheld、原始 perceivedText 合法（≤600 JS 单元），再经 07
 *   auditPersonalBasis 定位唯一同版同句；否则 ineligible。belief 原值保留。
 * - 成功严格白名单 `{ok:true,knowledge:[{text,acquisition,belief,memory}]}`，失败只有
 *   `{ok:false,code}`；不回显作者说明、来源句其它部分、他人私念、编号或异常信息。
 * - 不改输入、冻结安全、无缓存、不共享引用、异常不越界；保留标识只作普通字符串。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as witnessMemoryModule from '../dist/domain/witness-memory.js';
import { selectWitnessMemory } from '../dist/domain/witness-memory.js';
import { actorPrompt, buildActorPacket } from '../dist/domain/actor-context.js';

/* ------------------------------------------------------------------ */
/* 合成夹具与独立期望                                                   */
/* ------------------------------------------------------------------ */

const V = 'V-P08-C-01';
const LONG_V = `V-P08-C-${'0123456789abcdef'.repeat(20)}`;
const REV_A = `sha256:${'a'.repeat(64)}`;
const REV_B = `sha256:${'b'.repeat(64)}`;
const REV_EXAMPLE = 'sha256:df5079624847c8056807f8d937bf729dd925014ca196a127714b54c4ab2f4608';

// X1\nQ7 S5\nX2：Q7 在 offset 3、第 2 行；完整引句 Q7 S5 同起点且唯一。
const H1_TEXT = 'X1\nQ7 S5\nX2';

const RESULT_KEYS = ['knowledge', 'ok'];
const ITEM_KEYS = ['acquisition', 'belief', 'memory', 'text'];
const BELIEFS = ['believes', 'doubts', 'rejects', 'unknown'];
const DEFAULT_EXPECTED = Object.freeze({
  text: 'Q7',
  acquisition: 'witnessed',
  belief: 'doubts',
  memory: 'remembers',
});

function chapter(chapterId = 'H1', revisionId = REV_A, text = H1_TEXT) {
  return { chapterId, revisionId, text };
}

function basis(quote = 'Q7 S5', chapterId = 'H1', revisionId = REV_A) {
  return { chapterId, revisionId, quote };
}

/** 一条默认合格的目标正式记录（P1 在 M1 亲历 K1，Q7 位于 Q7 S5 内）。 */
function makeRecord(overrides = {}) {
  return {
    recordId: 'R1',
    knowledgeId: 'K1',
    kind: 'knowledge',
    holder: 'P1',
    content: 'Z4',
    branchId: 'M1',
    acquisition: 'witnessed',
    memory: 'remembers',
    belief: 'doubts',
    perceivedText: 'Q7',
    topics: [],
    basis: basis(),
    ...overrides,
  };
}

function makeInput(overrides = {}) {
  return {
    expectedVersionId: V,
    versionId: V,
    branchId: 'M1',
    actor: 'P1',
    knowledgeId: 'K1',
    chapters: [chapter()],
    records: [makeRecord()],
    ...overrides,
  };
}

/** 返回删掉指定键的浅拷贝（用于“缺键”与“显式 undefined”区分）。 */
function without(object, ...keys) {
  const copy = structuredClone(object);
  for (const key of keys) delete copy[key];
  return copy;
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Reflect.ownKeys(value)) deepFreeze(value[key]);
  }
  return value;
}

/* ------------------------------------------------------------------ */
/* 断言辅助                                                            */
/* ------------------------------------------------------------------ */

function assertFailure(result, code, label) {
  assert.equal(result !== null && typeof result === 'object' && !Array.isArray(result), true, `${label}: 失败必须是普通对象`);
  assert.equal(Object.getPrototypeOf(result), Object.prototype, `${label}: 失败应是普通对象`);
  assert.deepEqual(Object.keys(result).sort(), ['code', 'ok'], `${label}: 失败只能有 ok/code 两键`);
  assert.equal(result.ok, false, `${label}: ok 必须为 false`);
  assert.equal(result.code, code, `${label}: 失败码应为 ${code}，实际 ${String(result.code)}`);
  return result;
}

function assertInvalid(result, label) {
  return assertFailure(result, 'invalid', label);
}

function assertIneligible(result, label) {
  return assertFailure(result, 'ineligible', label);
}

function assertSuccess(result, expected = DEFAULT_EXPECTED, label = '') {
  assert.equal(result !== null && typeof result === 'object' && !Array.isArray(result), true, `${label}: 结果必须是普通对象`);
  assert.equal(Object.getPrototypeOf(result), Object.prototype, `${label}: 结果应是普通对象`);
  assert.deepEqual(Object.keys(result).sort(), RESULT_KEYS, `${label}: 成功结果只能有 ok/knowledge`);
  assert.equal(result.ok, true, `${label}: 应成功：${JSON.stringify(result)}`);
  assert.equal(Array.isArray(result.knowledge), true, `${label}: knowledge 必须是数组`);
  assert.equal(Object.getPrototypeOf(result.knowledge), Array.prototype, `${label}: knowledge 应是普通数组`);
  assert.equal(result.knowledge.length, 1, `${label}: 成功只能给一条本人旧经历`);
  const [item] = result.knowledge;
  assert.equal(item !== null && typeof item === 'object' && !Array.isArray(item), true, `${label}: 条目必须是普通对象`);
  assert.equal(Object.getPrototypeOf(item), Object.prototype, `${label}: 条目应是普通对象`);
  assert.deepEqual(Object.keys(item).sort(), ITEM_KEYS, `${label}: 条目只能有 text/acquisition/belief/memory`);
  assert.equal(item.acquisition, 'witnessed', `${label}: acquisition 必须为 witnessed`);
  assert.equal(item.memory, 'remembers', `${label}: memory 必须为 remembers`);
  assert.deepEqual({ ...item }, expected, label);
  return result;
}

function selectOk(input, expected = DEFAULT_EXPECTED, label = '') {
  return assertSuccess(selectWitnessMemory(input), expected, label);
}

/* ------------------------------------------------------------------ */
/* C01 编号示例正例                                                     */
/* ------------------------------------------------------------------ */

test('C01 编号示例正例：只输出原始本人感知片段与约定四键，身份与正文一概不回显', () => {
  // 运行时只导出 selectWitnessMemory；类型导出在编译后不存在。
  assert.deepEqual(Object.keys(witnessMemoryModule).sort(), ['selectWitnessMemory'], '运行时只导出 selectWitnessMemory');

  // 编号示例.json 的 C 正例（合成短正文与身份散列，仅代表身份）。
  const exampleInput = {
    expectedVersionId: 'V8',
    versionId: 'V8',
    chapters: [{ chapterId: 'H1', revisionId: REV_EXAMPLE, text: 'X1\nQ7 S5\nX2' }],
    branchId: 'M1',
    actor: 'P1',
    knowledgeId: 'K1',
    records: [{
      recordId: 'K1',
      knowledgeId: 'K1',
      kind: 'knowledge',
      holder: 'P1',
      content: 'Z4',
      branchId: 'M1',
      acquisition: 'witnessed',
      memory: 'remembers',
      belief: 'doubts',
      perceivedText: 'Q7',
      topics: [],
      basis: { chapterId: 'H1', revisionId: REV_EXAMPLE, quote: 'Q7 S5' },
    }],
  };
  const result = selectOk(exampleInput, {
    text: 'Q7',
    acquisition: 'witnessed',
    belief: 'doubts',
    memory: 'remembers',
  }, 'C01');

  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes('"text":"Q7"'), true, '只保留原始片段 Q7');
  // 成功结果不得回显版本、支线、人名、编号、正文、完整引句、依据或任何记录字段。
  for (const marker of [
    'V8', 'M1', 'P1', 'K1', 'H1', 'Z4', 'Q7 S5', 'X1', 'X2', 'df507962', 'sha256',
    'basis', 'quote', 'branch', 'holder', 'content', 'perceived', 'topics', 'recordId',
  ]) {
    assert.equal(serialized.includes(marker), false, `结果不应回显 ${JSON.stringify(marker)}`);
  }
  assert.deepEqual(JSON.parse(serialized), result, '结果应是可 JSON 往返的纯数据');
  assert.equal(result.knowledge[0].text, 'Q7', 'text 仅为原始 perceivedText，不含整句 Q7 S5');
  assert.equal(exampleInput.records[0].content, 'Z4', '输入不被改写');
});

/* ------------------------------------------------------------------ */
/* C02 真实 buildActorPacket + actorPrompt                             */
/* ------------------------------------------------------------------ */

test('C02 真实 buildActorPacket + actorPrompt：只多一条原片段记忆，belief 原样，剥掉后与无旧经历基线逐字相同', () => {
  const selected = selectOk(makeInput(), DEFAULT_EXPECTED, 'C02-select');
  const ORDINARY_MEMORY = { text: '他记得码头那边有人来过。', acquisition: 'heard', belief: 'believes', memory: 'remembers' };
  const RELATION = { direction: 'self', person: 'P2', change: '他更信阿二当面说的话', cause: '阿二当面改了口' };
  const baselineInput = {
    actor: 'P1',
    location: '渡口',
    doing: '守着灯',
    present: ['P2'],
    knowledge: [ORDINARY_MEMORY],
    relationships: [RELATION],
  };
  const baseline = buildActorPacket(baselineInput);
  const baselinePrompt = actorPrompt(baseline.packet);
  const withOld = buildActorPacket({ ...baselineInput, knowledge: [...baselineInput.knowledge, ...selected.knowledge] });
  const expectedMemory = { text: 'Q7', channel: 'witnessed', belief: 'doubts', memory: 'remembers' };

  // 材料包只新增这一条：文本只有原始感知片段，频道 witnessed，belief 原样。
  assert.deepEqual(withOld.packet.memories, [...baseline.packet.memories, expectedMemory], '只新增一条本人旧经历记忆');
  assert.deepEqual(withOld.drops, baseline.drops, '不产生新的裁剪');
  assert.equal(withOld.packet.memories.at(-1).text, 'Q7', '记忆文本仅为原始感知片段');
  assert.equal(withOld.packet.memories.at(-1).channel, 'witnessed');
  assert.equal(withOld.packet.memories.at(-1).belief, 'doubts', '保持原 belief，不改写成 believes');
  assert.equal(withOld.packet.memories.at(-1).memory, 'remembers');

  // 最终消息只含材料包；新增片段出现，记录内容/完整引句/身份/字段名不出现。
  const prompt = actorPrompt(withOld.packet);
  assert.notEqual(prompt, baselinePrompt, '新增旧经历应改变最终消息');
  assert.equal(prompt.includes('Q7'), true, '最终消息应含原始感知片段');
  for (const marker of ['Z4', 'Q7 S5', 'S5', 'K1', 'R1', 'M1', 'H1', 'sha256', 'basis', 'quote', 'content']) {
    assert.equal(prompt.includes(marker), false, `最终消息不应含 ${JSON.stringify(marker)}`);
  }
  const payload = JSON.parse(prompt.slice(prompt.indexOf('：\n') + 2));
  assert.deepEqual(payload, withOld.packet, '最终消息的后半段就是材料包 JSON');

  // 剥掉新增这一条后，其余材料与未给旧经历的基线逐项、逐字相同。
  const strippedPacket = JSON.parse(JSON.stringify(withOld.packet));
  const strippedMemory = strippedPacket.memories.pop();
  assert.deepEqual(strippedMemory, expectedMemory, '被剥掉的正是新增旧经历');
  assert.deepEqual(strippedPacket, baseline.packet, '剥掉新增记忆后材料包与无旧经历基线一致');
  assert.equal(actorPrompt(strippedPacket), baselinePrompt, '剥掉新增记忆后最终消息与基线逐字相同');
  assert.equal(JSON.stringify(withOld.packet).includes('Z4'), false, '材料包不含记录 content');
});

/* ------------------------------------------------------------------ */
/* C03 belief 原值保留                                                  */
/* ------------------------------------------------------------------ */

test('C03 belief 按原值保留：believes/doubts/rejects/unknown 均不改写，也不影响选中', () => {
  for (const belief of BELIEFS) {
    const result = selectOk(
      makeInput({ records: [makeRecord({ belief })] }),
      { text: 'Q7', acquisition: 'witnessed', belief, memory: 'remembers' },
      `C03-${belief}`,
    );
    const { packet } = buildActorPacket({ actor: 'P1', location: '渡口', present: [], knowledge: result.knowledge });
    assert.deepEqual(
      packet.memories,
      [{ text: 'Q7', channel: 'witnessed', belief, memory: 'remembers' }],
      `${belief}: 材料包保持原 belief`,
    );
  }
});

/* ------------------------------------------------------------------ */
/* C04 同支同 knowledgeId 唯一初始记录                                  */
/* ------------------------------------------------------------------ */

test('C04 同支同 knowledgeId 仅一条初始记录：缺、重复初始、多人错挂、显式更新、孤立 previousRecordId 均 ineligible', () => {
  // 没有：空记录、只有别支同号、只有未给 branchId 的合法旧行。
  assertIneligible(selectWitnessMemory(makeInput({ records: [] })), 'C04-empty');
  assertIneligible(selectWitnessMemory(makeInput({ records: [makeRecord({ branchId: 'M2' })] })), 'C04-other-branch-only');
  assertIneligible(selectWitnessMemory(makeInput({ records: [without(makeRecord(), 'branchId')] })), 'C04-legacy-only');

  // 同支两条初始记录（同人同文也不能挑第一或最后）。
  const dupInitial = [makeRecord({ recordId: 'R1' }), makeRecord({ recordId: 'R2' })];
  assertIneligible(selectWitnessMemory(makeInput({ records: dupInitial })), 'C04-two-initial');
  assertIneligible(selectWitnessMemory(makeInput({ records: [...dupInitial].reverse() })), 'C04-two-initial-reversed');

  // 多人错挂：同支同号各挂一人。
  const misattached = [makeRecord({ recordId: 'R1', holder: 'P1' }), makeRecord({ recordId: 'R2', holder: 'P2' })];
  assertIneligible(selectWitnessMemory(makeInput({ records: misattached })), 'C04-multi-holder');

  // 显式更新：初始 + 更新（最后一行也 witnessed/remembers）仍 ineligible；倒序同样不挑。
  const updated = [
    makeRecord({ recordId: 'R1', belief: 'doubts' }),
    makeRecord({ recordId: 'R2', previousRecordId: 'R1', belief: 'believes', memory: 'remembers', perceivedText: 'Q7' }),
  ];
  assertIneligible(selectWitnessMemory(makeInput({ records: updated })), 'C04-explicit-update');
  assertIneligible(selectWitnessMemory(makeInput({ records: [...updated].reverse() })), 'C04-update-reversed');
  const thrice = [
    makeRecord({ recordId: 'R1' }),
    makeRecord({ recordId: 'R2', previousRecordId: 'R1' }),
    makeRecord({ recordId: 'R3', previousRecordId: 'R2' }),
  ];
  assertIneligible(selectWitnessMemory(makeInput({ records: thrice })), 'C04-three-updates');

  // 孤立 previousRecordId：唯一目标行带 previousRecordId，前序不在输入里。
  assertIneligible(selectWitnessMemory(makeInput({ records: [makeRecord({ recordId: 'R2', previousRecordId: 'R0' })] })), 'C04-orphan-prev');
  // 前序在别支存在：目标行仍不是本支初始记录。
  const crossPrev = [
    makeRecord({ recordId: 'R0', branchId: 'M2' }),
    makeRecord({ recordId: 'R1', previousRecordId: 'R0' }),
  ];
  assertIneligible(selectWitnessMemory(makeInput({ records: crossPrev })), 'C04-prev-other-branch');
  // 自主更新（自己指向自己）也不是初始记录。
  assertIneligible(selectWitnessMemory(makeInput({ records: [makeRecord({ recordId: 'R1', previousRecordId: 'R1' })] })), 'C04-self-prev');

  // 对照：唯一初始记录 + 无关的其它认知行（各自独立）可成功。
  const unrelated = [
    makeRecord({ recordId: 'R1' }),
    makeRecord({ recordId: 'R9', knowledgeId: 'K9', holder: 'P2', acquisition: 'heard' }),
  ];
  selectOk(makeInput({ records: unrelated }), DEFAULT_EXPECTED, 'C04-unrelated-ok');
});

/* ------------------------------------------------------------------ */
/* C05 别支同号与本人另一行同文                                        */
/* ------------------------------------------------------------------ */

test('C05 别支同号与本人另一行同文：不同支线不计入目标，同支不同 knowledgeId 互不顶替', () => {
  // 别支同号：M2 行不进入 M1 目标，M1 初始记录独自成功。
  const twoBranches = [
    makeRecord({ recordId: 'R1', branchId: 'M1', belief: 'doubts', perceivedText: 'Q7', content: 'Z4' }),
    makeRecord({ recordId: 'R2', branchId: 'M2', belief: 'believes', perceivedText: 'Q7 S5', content: 'Z9' }),
  ];
  selectOk(makeInput({ records: twoBranches }), DEFAULT_EXPECTED, 'C05-M1');
  // 同一批按 M2 查：取 M2 那行，belief 与片段都来自 M2。
  selectOk(
    makeInput({ branchId: 'M2', records: twoBranches }),
    { text: 'Q7 S5', acquisition: 'witnessed', belief: 'believes', memory: 'remembers' },
    'C05-M2',
  );

  // 无支线旧行 + 本支目标行：旧行不作为本支依据，也不干扰目标。
  const legacyPlusTarget = [
    without(makeRecord({ recordId: 'R0', belief: 'rejects', perceivedText: 'Q7 S5' }), 'branchId'),
    makeRecord({ recordId: 'R1' }),
  ];
  selectOk(makeInput({ records: legacyPlusTarget }), DEFAULT_EXPECTED, 'C05-legacy-plus-target');

  // 本人另一行同文：同支线、同一人、相同片段与依据，但 knowledgeId 不同——只取显式目标行。
  const otherKnowledge = makeRecord({
    recordId: 'R8', knowledgeId: 'K8', belief: 'rejects', content: 'Z8', perceivedText: 'Q7', basis: basis('Q7 S5'),
  });
  selectOk(makeInput({ records: [makeRecord(), otherKnowledge] }), DEFAULT_EXPECTED, 'C05-same-text-other-knowledge');
  // 反过来目标 K8：取 K8 的 belief/rejects，K1 行不顶替。
  selectOk(
    makeInput({ knowledgeId: 'K8', records: [makeRecord(), otherKnowledge] }),
    { text: 'Q7', acquisition: 'witnessed', belief: 'rejects', memory: 'remembers' },
    'C05-target-K8',
  );
});

/* ------------------------------------------------------------------ */
/* C06 holder 精确等于 actor                                            */
/* ------------------------------------------------------------------ */

test('C06 holder 精确等于 actor：大小写、内部空格逐字有别，近似名与旁人行不借用', () => {
  // 精确同名（含内部普通空格）成功。
  selectOk(makeInput({ actor: 'P 1', records: [makeRecord({ holder: 'P 1' })] }), DEFAULT_EXPECTED, 'C06-space');
  // 大小写、前缀、内部空格不同均 ineligible；不 trim、不忽略大小写、不按前缀匹配。
  for (const [label, actor, holder] of [
    ['case', 'p1', 'P1'], ['upper', 'P1', 'p1'], ['prefix', 'P10', 'P1'], ['suffix', 'P1', 'P10'],
    ['one-space', 'P 1', 'P1'], ['two-spaces', 'P  1', 'P 1'], ['extra-inner', 'P1', 'P 1'],
  ]) {
    assertIneligible(selectWitnessMemory(makeInput({ actor, records: [makeRecord({ holder })] })), `C06-${label}`);
  }
  // 本人与旁人各挂同号：多人错挂 ineligible，不能挑本人的那条。
  const mixed = [makeRecord({ recordId: 'R1', holder: 'P1' }), makeRecord({ recordId: 'R2', holder: 'P2' })];
  assertIneligible(selectWitnessMemory(makeInput({ records: mixed })), 'C06-mixed');
  // 目标行 holder 是旁人，即便本人另有同号别支行也不借。
  const otherBranchMine = makeRecord({ recordId: 'R0', branchId: 'M2', holder: 'P1' });
  assertIneligible(
    selectWitnessMemory(makeInput({ records: [makeRecord({ holder: 'P2' }), otherBranchMine] })),
    'C06-other-holder',
  );
});

/* ------------------------------------------------------------------ */
/* C07 acquisition / memory 限制                                        */
/* ------------------------------------------------------------------ */

test('C07 只收 witnessed + remembers：其它获知方式、记忆状态或组合一律 ineligible，坏枚举 invalid', () => {
  for (const acquisition of ['heard', 'told', 'guessed', 'misbelieved', 'unknown']) {
    assertIneligible(selectWitnessMemory(makeInput({ records: [makeRecord({ acquisition })] })), `C07-${acquisition}`);
  }
  for (const memory of ['forgot', 'uncertain', 'unknown']) {
    assertIneligible(selectWitnessMemory(makeInput({ records: [makeRecord({ memory })] })), `C07-${memory}`);
  }
  assertIneligible(
    selectWitnessMemory(makeInput({ records: [makeRecord({ acquisition: 'heard', memory: 'forgot' })] })),
    'C07-heard-forgot',
  );
  // 非法枚举由基础解析器拒绝 -> invalid。
  assertInvalid(selectWitnessMemory(makeInput({ records: [makeRecord({ acquisition: 'witness' })] })), 'C07-bad-acq');
  assertInvalid(selectWitnessMemory(makeInput({ records: [makeRecord({ memory: 'remembered' })] })), 'C07-bad-mem');
  assertInvalid(selectWitnessMemory(makeInput({ records: [makeRecord({ belief: 'trust' })] })), 'C07-bad-belief');
  // 对照：witnessed + remembers 成功。
  selectOk(makeInput(), DEFAULT_EXPECTED, 'C07-ok');
});

/* ------------------------------------------------------------------ */
/* C08 内部标记、旧任务话语限制与 withheld                              */
/* ------------------------------------------------------------------ */

test('C08 内部标记与话语限制：@cut:、speech 三字段任一、withheld 有值均 ineligible；非目标行不受牵连', () => {
  // 任一 @cut: 前缀话题都不收（含未知类型与结束标记）。
  for (const topics of [['@cut:body'], ['@cut:end:mood'], ['普通', '@cut:concern'], ['@cut:'], ['@cut:任意']]) {
    assertIneligible(selectWitnessMemory(makeInput({ records: [makeRecord({ topics })] })), `C08-cut-${topics.join('|')}`);
  }
  // 非保留前缀的普通话题不拦；缺少 topics 也按空集合处理。
  selectOk(
    makeInput({ records: [makeRecord({ topics: ['码头', 'cut:body', '@CUT:body', '@cut', 'cut'] })] }),
    DEFAULT_EXPECTED,
    'C08-normal-topics',
  );
  selectOk(makeInput({ records: [without(makeRecord(), 'topics')] }), DEFAULT_EXPECTED, 'C08-no-topics');
  // 带首尾空白的 @cut: 由解析器 trim 后仍是保留标记。
  assertIneligible(selectWitnessMemory(makeInput({ records: [makeRecord({ topics: [' @cut:body '] })] })), 'C08-cut-padded');

  // 旧任务话语关联：任一字段单独出现都不收；三项齐全也不收。
  for (const [label, extra] of [
    ['speechId', { speechId: 'S1' }],
    ['speechEventId', { speechEventId: 'E1' }],
    ['speechContinuationId', { speechContinuationId: 'cont-1' }],
    ['all', { speechId: 'S1', speechEventId: 'E1', speechContinuationId: 'cont-1' }],
  ]) {
    assertIneligible(selectWitnessMemory(makeInput({ records: [makeRecord(extra)] })), `C08-speech-${label}`);
  }
  // 关联字段形状坏由解析器拒绝 -> invalid。
  assertInvalid(selectWitnessMemory(makeInput({ records: [makeRecord({ speechId: 'S 1' })] })), 'C08-speechId-bad');
  assertInvalid(selectWitnessMemory(makeInput({ records: [makeRecord({ speechContinuationId: 'bad id' })] })), 'C08-cont-bad');
  assertInvalid(selectWitnessMemory(makeInput({ records: [makeRecord({ speechId: '' })] })), 'C08-speechId-empty');

  // withheld 有值：任何非 undefined 值都不收（空串与 null 也和既有上游判断一致）。
  for (const value of ['source_unverified', 'forgotten', 'anything', '', null, 0, false]) {
    assertIneligible(
      selectWitnessMemory(makeInput({ records: [makeRecord({ withheld: value })] })),
      `C08-withheld-${String(value)}`,
    );
  }
  // 显式 undefined 视为未给。
  selectOk(makeInput({ records: [makeRecord({ withheld: undefined })] }), DEFAULT_EXPECTED, 'C08-withheld-undefined');

  // 非目标行带 @cut:、speech 关联或 withheld：不是本人旧经历，但也不牵连目标行。
  const otherCutAndSpeech = makeRecord({
    recordId: 'R2', knowledgeId: 'K2', holder: 'P2', topics: ['@cut:body'], withheld: 'x',
    speechId: 'S1', speechEventId: 'E1', speechContinuationId: 'cont-1',
  });
  selectOk(makeInput({ records: [makeRecord(), otherCutAndSpeech] }), DEFAULT_EXPECTED, 'C08-other-row-ignored');
});

/* ------------------------------------------------------------------ */
/* C09 原始 perceivedText 与 600/601 边界                               */
/* ------------------------------------------------------------------ */

test('C09 原始 perceivedText 与 600/601 边界：缺失/首尾空白 ineligible，空串/非字符串 invalid，长度按 JS 单元计', () => {
  // 缺键 / 显式 undefined -> ineligible；不能从 content、source、topics 补文。
  assertIneligible(selectWitnessMemory(makeInput({ records: [without(makeRecord(), 'perceivedText')] })), 'C09-missing');
  assertIneligible(selectWitnessMemory(makeInput({ records: [makeRecord({ perceivedText: undefined })] })), 'C09-undefined');

  // 首尾空白 -> ineligible（解析器会 trim 掉，但不能拿 trim 后的值当原始片段）。
  for (const value of [' Q7', 'Q7 ', '\tQ7', 'Q7\n', '\u3000Q7', 'Q7\u3000']) {
    assertIneligible(
      selectWitnessMemory(makeInput({ records: [makeRecord({ perceivedText: value })] })),
      `C09-padded-${JSON.stringify(value)}`,
    );
  }

  // 空/纯空/非字符串：已由基础解析器拒绝 -> invalid。
  for (const value of ['', '   ', '\t\n', 7, null, true, {}, []]) {
    assertInvalid(
      selectWitnessMemory(makeInput({ records: [makeRecord({ perceivedText: value })] })),
      `C09-bad-${JSON.stringify(value)}`,
    );
  }

  // 600 边界（纯 ASCII）-> 成功；601 -> ineligible。
  const f600 = 'q'.repeat(600);
  const f601 = 'q'.repeat(601);
  const longText = `头${f600}尾`;
  selectOk(
    makeInput({ chapters: [chapter('H1', REV_A, longText)], records: [makeRecord({ perceivedText: f600, basis: basis(longText) })] }),
    { text: f600, acquisition: 'witnessed', belief: 'doubts', memory: 'remembers' },
    'C09-600',
  );
  const longText601 = `头${f601}尾`;
  assertIneligible(
    selectWitnessMemory(makeInput({
      chapters: [chapter('H1', REV_A, longText601)],
      records: [makeRecord({ perceivedText: f601, basis: basis(longText601) })],
    })),
    'C09-601',
  );

  // 长度按 JS UTF-16 单元而非码点：598 ASCII + 1 个表情 = 600 单元（599 码点）通过；
  // 599 ASCII + 1 个表情 = 601 单元（只有 600 码点）仍 ineligible。
  const emoji = '😀';
  assert.equal(emoji.length, 2);
  const f598e = 'q'.repeat(598) + emoji;
  assert.equal(f598e.length, 600);
  assert.equal([...f598e].length, 599);
  selectOk(
    makeInput({ chapters: [chapter('H1', REV_A, f598e)], records: [makeRecord({ perceivedText: f598e, basis: basis(f598e) })] }),
    { text: f598e, acquisition: 'witnessed', belief: 'doubts', memory: 'remembers' },
    'C09-emoji-600-units',
  );
  const f599e = 'q'.repeat(599) + emoji;
  assert.equal(f599e.length, 601);
  assert.equal([...f599e].length, 600);
  assertIneligible(
    selectWitnessMemory(makeInput({
      chapters: [chapter('H1', REV_A, f599e)],
      records: [makeRecord({ perceivedText: f599e, basis: basis(f599e) })],
    })),
    'C09-emoji-601-units',
  );
});

/* ------------------------------------------------------------------ */
/* C10 07 auditPersonalBasis 定位接入                                   */
/* ------------------------------------------------------------------ */

test('C10 07 核对接入：同版同句唯一才成功；重复、无章、异版、缺引句、片段拼接均 ineligible', () => {
  selectOk(makeInput(), DEFAULT_EXPECTED, 'C10-base');

  // 完整引句重复（相邻/分行/重叠）-> multiple。
  assertIneligible(selectWitnessMemory(makeInput({ chapters: [chapter('H1', REV_A, 'Q7 S5\nQ7 S5')] })), 'C10-multiple');
  assertIneligible(selectWitnessMemory(makeInput({ chapters: [chapter('H1', REV_A, 'Q7 S5 Q7 S5')] })), 'C10-multiple-adjacent');
  assertIneligible(selectWitnessMemory(makeInput({ chapters: [chapter('H1', REV_A, 'Q7 S5 S5\nQ7 S5')] })), 'C10-multiple-overlap');

  // 完整引句不在该章：即便片段 Q7 在正文别处出现，也不借位。
  assertIneligible(
    selectWitnessMemory(makeInput({ chapters: [chapter('H1', REV_A, 'Q7 单独出现。\n别句。')] })),
    'C10-fragment-not-in-quote',
  );
  assertIneligible(selectWitnessMemory(makeInput({ chapters: [chapter('H1', REV_A, 'Q7 S6\n其他。')] })), 'C10-quote-missing');

  // 无章 -> unavailable；引句只在别章 -> missing。
  assertIneligible(selectWitnessMemory(makeInput({ chapters: [] })), 'C10-unavailable');
  assertIneligible(selectWitnessMemory(makeInput({ chapters: [chapter('H2', REV_A, H1_TEXT)] })), 'C10-wrong-chapter');
  assertIneligible(
    selectWitnessMemory(makeInput({
      chapters: [chapter('H1', REV_A, '空章。'), chapter('H2', REV_A, H1_TEXT)],
      records: [makeRecord({ basis: basis('Q7 S5', 'H1') })],
    })),
    'C10-quote-only-other-chapter',
  );

  // 同章异版 -> stale。
  assertIneligible(
    selectWitnessMemory(makeInput({ records: [makeRecord({ basis: basis('Q7 S5', 'H1', REV_B) })] })),
    'C10-stale',
  );

  // 片段拼接/非连续/比引句长 -> held：仅当片段在完整引句内逐字连续才通过。
  assertIneligible(
    selectWitnessMemory(makeInput({ records: [makeRecord({ perceivedText: 'Q7S5', basis: basis('Q7 S5') })] })),
    'C10-concat',
  );
  assertIneligible(
    selectWitnessMemory(makeInput({ records: [makeRecord({ perceivedText: 'Q7 S5\nX2', basis: basis('Q7 S5') })] })),
    'C10-longer-than-quote',
  );

  // 旧口径：引文只 trim 首尾后定位；原始 perceivedText 无空白仍可定位，点报引句起点不影响输出。
  selectOk(
    makeInput({ records: [makeRecord({ basis: { chapterId: 'H1', revisionId: REV_A, quote: '   Q7 S5   ' } })] }),
    DEFAULT_EXPECTED,
    'C10-quote-trimmed',
  );
  // 完整引句更长时，片段只需在其内连续（X1\nQ7 S5 在 H1 第 1 行唯一）。
  selectOk(
    makeInput({
      chapters: [chapter('H1', REV_A, 'X1\nQ7 S5\nX2')],
      records: [makeRecord({ basis: basis('X1\nQ7 S5') })],
    }),
    DEFAULT_EXPECTED,
    'C10-longer-quote',
  );
  // CRLF/CR 归一为 LF 后定位：引文用 LF 也能命中 CRLF 正文。
  selectOk(
    makeInput({
      chapters: [chapter('H1', REV_A, 'X1\r\nQ7 S5\r\nX2')],
      records: [makeRecord({ basis: basis('X1\nQ7 S5') })],
    }),
    DEFAULT_EXPECTED,
    'C10-crlf',
  );
  // 空正文合法但引句找不到 -> missing/ineligible（不是 invalid）。
  assertIneligible(selectWitnessMemory(makeInput({ chapters: [chapter('H1', REV_A, '')] })), 'C10-empty-text');
});

/* ------------------------------------------------------------------ */
/* C11 没有真凭据不借位                                                 */
/* ------------------------------------------------------------------ */

test('C11 没有真凭据不借位：同文他人、别支同号、正文别处出现都不替代本人该行依据', () => {
  // 目标行依据缺章，即使别支同号有合格依据，也不成功。
  const badTarget = makeRecord({ recordId: 'R1', basis: basis('Q7 S5', 'H9') });
  const goodOtherBranch = makeRecord({ recordId: 'R0', branchId: 'M2', basis: basis('Q7 S5') });
  assertIneligible(
    selectWitnessMemory(makeInput({ records: [badTarget, goodOtherBranch] })),
    'C11-other-branch-valid-does-not-lend',
  );

  // 目标行是他人：即便本人别支有合格同文行，也不借。
  const targetIsOther = makeRecord({ recordId: 'R1', holder: 'P2', basis: basis('Q7 S5') });
  const mineOtherBranch = makeRecord({ recordId: 'R0', branchId: 'M2', holder: 'P1', basis: basis('Q7 S5') });
  assertIneligible(
    selectWitnessMemory(makeInput({ records: [targetIsOther, mineOtherBranch] })),
    'C11-other-holder-does-not-lend',
  );

  // 目标行引句不在其指定章，虽然别章有同句且本人另一支行合资格；不借别章。
  const wrongChapter = makeRecord({ recordId: 'R1', basis: basis('Q7 S5', 'H1') });
  const rightOtherBranch = makeRecord({ recordId: 'R0', branchId: 'M2', basis: basis('Q7 S5', 'H2') });
  assertIneligible(
    selectWitnessMemory(makeInput({
      chapters: [chapter('H1', REV_A, '此处没有那句。'), chapter('H2', REV_A, H1_TEXT)],
      records: [wrongChapter, rightOtherBranch],
    })),
    'C11-wrong-chapter-does-not-borrow',
  );

  // 目标行 content/source/topics 含片段文字，但原始 perceivedText 缺失 -> 不从这些字段补文。
  const noPerceived = without(makeRecord({ content: 'Q7', source: 'Q7', topics: ['Q7'] }), 'perceivedText');
  assertIneligible(selectWitnessMemory(makeInput({ records: [noPerceived] })), 'C11-no-fill-from-content');

  // 目标行 content 写整句 Q7 S5，但原始 perceivedText 是引句外的 X1 -> 片段不在引句内，不成功。
  assertIneligible(
    selectWitnessMemory(makeInput({ records: [makeRecord({ content: 'Q7 S5', perceivedText: 'X1' })] })),
    'C11-fragment-outside-quote',
  );

  // 对照：目标行自身依据完整才成功。
  selectOk(makeInput(), DEFAULT_EXPECTED, 'C11-own-evidence-ok');
});

/* ------------------------------------------------------------------ */
/* C12 冷读与投毒备注                                                   */
/* ------------------------------------------------------------------ */

test('C12 冷读与投毒：作者说明、来源句其它部分、他人私念不进最终消息，也不进失败回包', () => {
  const TEXT = 'MARK-HEAD\nQ7 S5-MARK-REST\nMARK-TAIL';
  const chapters = [
    { chapterId: 'CH-MARK-1', revisionId: REV_A, text: TEXT, title: 'MARK-TITLE', note: 'MARK-CH-NOTE', order: 1 },
  ];
  const target = {
    recordId: 'RID-MARK-1',
    knowledgeId: 'KID-MARK-1',
    kind: 'knowledge',
    holder: '甲',
    content: 'MARK-CONTENT-作者概括',
    branchId: 'BR-MARK-1',
    acquisition: 'witnessed',
    memory: 'remembers',
    belief: 'doubts',
    perceivedText: 'Q7',
    source: 'MARK-SOURCE-来源名',
    authorNote: 'MARK-AUTHOR-NOTE-作者说明',
    privateNote: 'MARK-PRIVATE-NOTE-私念',
    note: 'MARK-RECORD-NOTE',
    topics: ['Q7', 'MARK-TOPIC'],
    basis: { chapterId: 'CH-MARK-1', revisionId: REV_A, quote: 'Q7 S5-MARK-REST', quoteNote: 'MARK-QUOTE-NOTE' },
  };
  // 他人的私念/作者说明，带不同编号（他人、不同 knowledgeId、不同 recordId；另有一条别支线）。
  const other = {
    recordId: 'RID-MARK-2', knowledgeId: 'KID-MARK-2', kind: 'knowledge', holder: '乙',
    content: 'MARK-OTHER-PRIVATE-他人私念', branchId: 'BR-MARK-1', acquisition: 'heard', memory: 'remembers',
    belief: 'believes', perceivedText: 'Q7', source: 'MARK-OTHER-SOURCE', topics: ['MARK-OTHER-TOPIC'],
    basis: { chapterId: 'CH-MARK-1', revisionId: REV_A, quote: 'Q7 S5-MARK-REST' },
  };
  const farOther = {
    recordId: 'RID-MARK-5', knowledgeId: 'KID-MARK-5', kind: 'knowledge', holder: '丙',
    content: 'MARK-FAR-AUTHOR-NOTE', branchId: 'BR-MARK-2', acquisition: 'heard', memory: 'remembers',
    belief: 'believes', perceivedText: 'Q7', topics: ['MARK-FAR-TOPIC'],
    basis: { chapterId: 'CH-MARK-1', revisionId: REV_A, quote: 'Q7 S5-MARK-REST' },
  };
  const input = {
    expectedVersionId: 'V-MARK', versionId: 'V-MARK',
    branchId: 'BR-MARK-1', actor: '甲', knowledgeId: 'KID-MARK-1',
    chapters, records: [target, other, farOther],
    projectId: 'MARK-PROJECT', note: 'MARK-ROOT-NOTE', authorNote: 'MARK-ROOT-AUTHOR', approved: true,
  };

  // 成功回包只有原始片段；不含任何投毒标记。
  const result = selectOk(input, { text: 'Q7', acquisition: 'witnessed', belief: 'doubts', memory: 'remembers' }, 'C12-select');
  assert.equal(JSON.stringify(result).includes('MARK'), false, '成功回包不得回显作者说明、来源、私念或身份标记');
  assert.equal(Object.keys(result).sort().join(','), 'knowledge,ok');

  // 实际送入 buildActorPacket / actorPrompt：最终消息只保留原始片段 Q7。
  const built = buildActorPacket({ actor: '甲', location: '渡口', present: ['乙'], knowledge: result.knowledge });
  assert.deepEqual(built.packet.memories, [{ text: 'Q7', channel: 'witnessed', belief: 'doubts', memory: 'remembers' }]);
  assert.deepEqual(built.drops, []);
  const prompt = actorPrompt(built.packet);
  assert.equal(prompt.includes('Q7'), true, '最终消息应含原始片段 Q7');
  for (const marker of [
    'MARK', 'S5', 'Z4', 'KID-MARK', 'RID-MARK', 'BR-MARK', 'CH-MARK', 'Q7 S5',
    'authorNote', 'privateNote', 'author',
  ]) {
    assert.equal(prompt.includes(marker), false, `最终消息不应含 ${JSON.stringify(marker)}`);
  }
  // 来源句其它部分（S5-MARK-REST 等）与完整引句不在材料包。
  assert.equal(JSON.stringify(built.packet).includes('MARK'), false, '材料包不得含任何投毒备注');
  assert.equal(JSON.stringify(built.packet).includes('S5'), false, '材料包不得含来源句其它部分');

  // 失败回包（显式更新 -> ineligible）：投毒备注仍随输入传入，但只回固定码。
  const failed = selectWitnessMemory({
    ...input,
    records: [
      target,
      { ...target, recordId: 'RID-MARK-3', previousRecordId: 'RID-MARK-1', authorNote: 'MARK-UPDATE-AUTHOR' },
      other,
      farOther,
    ],
  });
  assertIneligible(failed, 'C12-ineligible');
  assert.deepEqual(Object.keys(failed).sort(), ['code', 'ok']);
  assert.equal(JSON.stringify(failed).includes('MARK'), false, '失败回包不得回显任何投毒备注');

  // 结构坏（content 为空）-> invalid，同样不回显任何备注、路径或消息。
  const badRecord = { ...target, recordId: 'RID-MARK-4', content: '', authorNote: 'MARK-BAD-AUTHOR', note: 'MARK-BAD-NOTE' };
  const invalidResult = selectWitnessMemory({ ...input, records: [badRecord, other, farOther] });
  assertInvalid(invalidResult, 'C12-invalid');
  assert.equal(JSON.stringify(invalidResult).includes('MARK'), false, 'invalid 回包不得回显任何内容');

  // withheld 有值 -> ineligible，仍不回显备注。
  const withheldResult = selectWitnessMemory({ ...input, records: [{ ...target, withheld: 'MARK-WITHHELD' }, other, farOther] });
  assertIneligible(withheldResult, 'C12-withheld');
  assert.equal(JSON.stringify(withheldResult).includes('MARK'), false, 'withheld 失败回包不得回显任何内容');
});

/* ------------------------------------------------------------------ */
/* C13 版本门禁                                                         */
/* ------------------------------------------------------------------ */

test('C13 版本门禁：双键合法且逐字相同才继续；合法但不同 version；坏键 invalid', () => {
  // 长键可用（不设长度上限、不解析内容）。
  assert.equal(LONG_V.length > 300, true);
  selectOk(makeInput({ expectedVersionId: LONG_V, versionId: LONG_V }), DEFAULT_EXPECTED, 'C13-long');

  // 合法但逐字不同 -> version，即使余下字段缺或坏；只有 ok/code 两键。
  assertFailure(selectWitnessMemory({ expectedVersionId: V, versionId: 'V-P08-C-02' }), 'version', 'C13-minimal');
  assertFailure(
    selectWitnessMemory({ expectedVersionId: V, versionId: 'V-P08-C-02', actor: 7, chapters: 'bad', records: 'bad' }),
    'version',
    'C13-rest-bad',
  );
  assertFailure(selectWitnessMemory({ ...makeInput(), versionId: `${V}x` }), 'version', 'C13-suffix');
  assertFailure(selectWitnessMemory({ ...makeInput(), expectedVersionId: V.toLowerCase() }), 'version', 'C13-case');
  assertFailure(selectWitnessMemory({ ...makeInput(), expectedVersionId: LONG_V, versionId: `${LONG_V}y` }), 'version', 'C13-long-diff');

  // 坏键（缺、非字符串、空、空白、首尾空白、控制字符、行分隔符）-> invalid，不能当 version。
  const base = makeInput();
  const bads = [
    ['missing-expected', { ...base, expectedVersionId: undefined }],
    ['missing-version', { ...base, versionId: undefined }],
    ['number', { ...base, expectedVersionId: 1 }],
    ['null', { ...base, versionId: null }],
    ['empty', { ...base, expectedVersionId: '' }],
    ['blank', { ...base, expectedVersionId: ' ' }],
    ['lead', { ...base, expectedVersionId: ` ${V}` }],
    ['trail', { ...base, versionId: `${V} ` }],
    ['newline', { ...base, versionId: `${V}\n` }],
    ['control', { ...base, versionId: `${V}\u0001` }],
    ['ls', { ...base, versionId: `${V}\u2028` }],
    ['ps', { ...base, expectedVersionId: `${V}\u2029` }],
    ['differ-but-padded', { ...base, expectedVersionId: V, versionId: ` ${V}` }],
  ];
  for (const [label, input] of bads) assertInvalid(selectWitnessMemory(input), `C13-${label}`);
  // 连键都缺：invalid，不能当 version。
  const noExpected = structuredClone(base);
  delete noExpected.expectedVersionId;
  assertInvalid(selectWitnessMemory(noExpected), 'C13-no-expected');
  const noVersion = structuredClone(base);
  delete noVersion.versionId;
  assertInvalid(selectWitnessMemory(noVersion), 'C13-no-version');
});

/* ------------------------------------------------------------------ */
/* C14 结构校验                                                         */
/* ------------------------------------------------------------------ */

test('C14 结构校验：根、编号、章节、记录与原始编号先核；坏结构/未修剪编号/重复身份/稀疏统一 invalid', () => {
  let checked = 0;
  const expectInvalid = (label, value) => {
    assertInvalid(selectWitnessMemory(value), label);
    checked += 1;
  };

  // 根必须为普通对象（排除数组、日期、映射、类实例、自定义原型等）。
  const weirdRoots = [
    null, undefined, 0, 1, NaN, Infinity, '', 'P1', true, false, Symbol('s'), 1n,
    [], [null], new Date(0), new Map(), new Set(), /x/u, () => {}, Object.create({}),
    new (class Sample { constructor() { Object.assign(this, makeInput()); } })(),
  ];
  for (const [index, value] of weirdRoots.entries()) expectInvalid(`C14-root-${index}`, value);

  const base = () => makeInput();
  const mutate = (label, change) => {
    const input = base();
    change(input);
    expectInvalid(`C14-${label}`, input);
  };

  // 根字段 actor/branchId/knowledgeId：缺、空、纯空白、首尾空白、控制字符、行分隔符、非字符串。
  mutate('actor-missing', input => { delete input.actor; });
  mutate('actor-empty', input => { input.actor = ''; });
  mutate('actor-blank', input => { input.actor = '   '; });
  mutate('actor-lead', input => { input.actor = ' P1'; });
  mutate('actor-trail', input => { input.actor = 'P1 '; });
  mutate('actor-tab', input => { input.actor = 'P\t1'; });
  mutate('actor-newline', input => { input.actor = 'P1\n'; });
  mutate('actor-ls', input => { input.actor = 'P1\u2028'; });
  mutate('actor-number', input => { input.actor = 1; });
  mutate('actor-null', input => { input.actor = null; });
  mutate('branch-missing', input => { delete input.branchId; });
  mutate('branch-empty', input => { input.branchId = ''; });
  mutate('branch-blank', input => { input.branchId = '   '; });
  mutate('branch-trail', input => { input.branchId = 'M1 '; });
  mutate('branch-control', input => { input.branchId = 'M\u00011'; });
  mutate('branch-number', input => { input.branchId = 7; });
  mutate('knowledge-missing', input => { delete input.knowledgeId; });
  mutate('knowledge-empty', input => { input.knowledgeId = ''; });
  mutate('knowledge-lead', input => { input.knowledgeId = ' K1'; });
  mutate('knowledge-number', input => { input.knowledgeId = null; });

  // chapters：必填、普通数组、稠密、每章唯一、字段类型与形状正确；无目标时坏章节同样 invalid。
  mutate('chapters-missing', input => { delete input.chapters; });
  mutate('chapters-null', input => { input.chapters = null; });
  mutate('chapters-object', input => { input.chapters = {}; });
  mutate('chapters-string', input => { input.chapters = 'H1'; });
  mutate('chapters-arraylike', input => { input.chapters = { 0: chapter(), length: 1 }; });
  mutate('chapters-entry-null', input => { input.chapters = [null]; });
  mutate('chapters-entry-array', input => { input.chapters = [[]]; });
  mutate('chapters-entry-string', input => { input.chapters = ['H1']; });
  mutate('chapters-entry-class', input => { input.chapters = [new (class C { constructor() { Object.assign(this, chapter()); } })()]; });
  mutate('chapter-id-empty', input => { input.chapters = [chapter('', REV_A, H1_TEXT)]; });
  mutate('chapter-id-lead', input => { input.chapters = [chapter(' H1', REV_A, H1_TEXT)]; });
  mutate('chapter-id-trail', input => { input.chapters = [chapter('H1 ', REV_A, H1_TEXT)]; });
  mutate('chapter-id-control', input => { input.chapters = [chapter('H1\n', REV_A, H1_TEXT)]; });
  mutate('chapter-id-number', input => { input.chapters = [chapter(7, REV_A, H1_TEXT)]; });
  mutate('chapter-rev-prefix', input => { input.chapters = [chapter('H1', 'a'.repeat(64), H1_TEXT)]; });
  mutate('chapter-rev-upper', input => { input.chapters = [chapter('H1', `sha256:${'A'.repeat(64)}`, H1_TEXT)]; });
  mutate('chapter-rev-short', input => { input.chapters = [chapter('H1', `sha256:${'a'.repeat(63)}`, H1_TEXT)]; });
  mutate('chapter-rev-long', input => { input.chapters = [chapter('H1', `sha256:${'a'.repeat(65)}`, H1_TEXT)]; });
  mutate('chapter-rev-nonhex', input => { input.chapters = [chapter('H1', `sha256:${'g'.repeat(64)}`, H1_TEXT)]; });
  mutate('chapter-rev-number', input => { input.chapters = [chapter('H1', 7, H1_TEXT)]; });
  mutate('chapter-text-null', input => { input.chapters = [chapter('H1', REV_A, null)]; });
  mutate('chapter-text-number', input => { input.chapters = [chapter('H1', REV_A, 7)]; });
  mutate('chapters-dup', input => { input.chapters = [chapter('H1'), chapter('H1')]; });
  mutate('chapters-dup-diff', input => { input.chapters = [chapter('H1', REV_A, H1_TEXT), chapter('H1', REV_B, '异文。')]; });
  mutate('chapters-sparse-hole', input => { const list = [chapter()]; list.length = 2; input.chapters = list; });
  mutate('chapters-sparse-delete', input => { const list = [chapter()]; delete list[0]; input.chapters = list; });
  mutate('chapters-extra-prop', input => { const list = [chapter()]; list.note = 'extra'; input.chapters = list; });
  mutate('chapters-bad-no-target', input => { input.records = []; input.chapters = [chapter('H1', 'bad', H1_TEXT)]; });

  // records：必填、普通数组、稠密、每项普通对象；超限与稀疏 invalid。
  mutate('records-missing', input => { delete input.records; });
  mutate('records-null', input => { input.records = null; });
  mutate('records-object', input => { input.records = {}; });
  mutate('records-string', input => { input.records = 'R1'; });
  mutate('records-arraylike', input => { input.records = { 0: makeRecord(), length: 1 }; });
  mutate('records-entry-null', input => { input.records = [null]; });
  mutate('records-entry-array', input => { input.records = [[]]; });
  mutate('records-entry-string', input => { input.records = ['R1']; });
  mutate('records-entry-class', input => { input.records = [new (class R { constructor() { Object.assign(this, makeRecord()); } })()]; });
  mutate('records-sparse-hole', input => { const list = [makeRecord()]; list.length = 2; input.records = list; });
  mutate('records-sparse-delete', input => { const list = [makeRecord()]; delete list[0]; input.records = list; });
  mutate('records-extra-prop', input => { const list = [makeRecord()]; list.note = 'extra'; input.records = list; });

  // 记录字段：kind/recordId/knowledgeId/holder/content/acquisition/belief/memory/basis/previousRecordId/topics/speech/source。
  const recordMutate = (label, change) => {
    const input = base();
    change(input.records[0], input);
    expectInvalid(`C14-${label}`, input);
  };
  recordMutate('kind-missing', r => { delete r.kind; });
  recordMutate('kind-wrong', r => { r.kind = 'knowledge-update'; });
  recordMutate('kind-other', r => { r.kind = 'promise'; });
  recordMutate('recordId-missing', r => { delete r.recordId; });
  recordMutate('recordId-empty', r => { r.recordId = ''; });
  recordMutate('recordId-number', r => { r.recordId = 7; });
  recordMutate('recordId-lead', r => { r.recordId = ' R1'; });
  recordMutate('recordId-trail', r => { r.recordId = 'R1 '; });
  recordMutate('recordId-tab', r => { r.recordId = 'R\t1'; });
  recordMutate('speechId-too-long', r => { r.speechId = 'x'.repeat(81); });
  recordMutate('knowledgeId-missing', r => { delete r.knowledgeId; });
  recordMutate('knowledgeId-empty', r => { r.knowledgeId = ''; });
  recordMutate('knowledgeId-lead', r => { r.knowledgeId = ' K1'; });
  recordMutate('knowledgeId-control', r => { r.knowledgeId = 'K\u00011'; });
  recordMutate('holder-missing', r => { delete r.holder; });
  recordMutate('holder-empty', r => { r.holder = ''; });
  recordMutate('holder-lead', r => { r.holder = ' P1'; });
  recordMutate('holder-trail', r => { r.holder = 'P1 '; });
  recordMutate('holder-control', r => { r.holder = 'P\u00011'; });
  recordMutate('holder-number', r => { r.holder = 7; });
  recordMutate('content-missing', r => { delete r.content; });
  recordMutate('content-empty', r => { r.content = ''; });
  recordMutate('content-blank', r => { r.content = '   '; });
  recordMutate('content-number', r => { r.content = 7; });
  recordMutate('acq-missing', r => { delete r.acquisition; });
  recordMutate('acq-invalid', r => { r.acquisition = 'witness'; });
  recordMutate('belief-missing', r => { delete r.belief; });
  recordMutate('belief-invalid', r => { r.belief = 'trust'; });
  recordMutate('memory-missing', r => { delete r.memory; });
  recordMutate('memory-invalid', r => { r.memory = 'remembered'; });
  recordMutate('basis-missing', r => { delete r.basis; });
  recordMutate('basis-null', r => { r.basis = null; });
  recordMutate('basis-array', r => { r.basis = []; });
  recordMutate('basis-class', r => { r.basis = new (class B { constructor() { Object.assign(this, basis()); } })(); });
  recordMutate('basis-chapter-empty', r => { r.basis = basis('Q7 S5', '', REV_A); });
  recordMutate('basis-chapter-lead', r => { r.basis = basis('Q7 S5', ' H1', REV_A); });
  recordMutate('basis-chapter-number', r => { r.basis = basis('Q7 S5', 7, REV_A); });
  recordMutate('basis-rev-bad', r => { r.basis.revisionId = 'sha256:abc'; });
  recordMutate('basis-rev-upper', r => { r.basis.revisionId = `sha256:${'A'.repeat(64)}`; });
  recordMutate('basis-quote-missing', r => { delete r.basis.quote; });
  recordMutate('basis-quote-empty', r => { r.basis.quote = ''; });
  recordMutate('basis-quote-blank', r => { r.basis.quote = ' \t\n'; });
  recordMutate('basis-quote-number', r => { r.basis.quote = 7; });
  recordMutate('previousRecordId-empty', r => { r.previousRecordId = ''; });
  recordMutate('previousRecordId-blank', r => { r.previousRecordId = '   '; });
  recordMutate('previousRecordId-lead', r => { r.previousRecordId = ' R0'; });
  recordMutate('previousRecordId-number', r => { r.previousRecordId = 7; });
  recordMutate('branchId-empty', r => { r.branchId = ''; });
  recordMutate('branchId-padded', r => { r.branchId = ' M1 '; });
  recordMutate('branchId-number', r => { r.branchId = 7; });
  recordMutate('branchId-undefined', r => { r.branchId = undefined; });
  recordMutate('topics-null', r => { r.topics = null; });
  recordMutate('topics-string', r => { r.topics = '码头'; });
  recordMutate('topics-object', r => { r.topics = { 0: '码头', length: 1 }; });
  recordMutate('topics-entry-number', r => { r.topics = [7]; });
  recordMutate('topics-entry-empty', r => { r.topics = ['']; });
  recordMutate('topics-entry-blank', r => { r.topics = ['   ']; });
  recordMutate('topics-sparse-hole', r => { const list = ['码头']; list.length = 2; r.topics = list; });
  recordMutate('topics-sparse-delete', r => { const list = ['码头']; delete list[0]; r.topics = list; });
  recordMutate('topics-extra-prop', r => { const list = ['码头']; list.note = 'extra'; r.topics = list; });
  recordMutate('speechId-invalid', r => { r.speechId = 'S 1'; });
  recordMutate('speechEventId-invalid', r => { r.speechEventId = 'E\t1'; });
  recordMutate('speechContinuationId-invalid', r => { r.speechContinuationId = 'bad id'; });
  recordMutate('source-empty', r => { r.source = ''; });
  recordMutate('source-number', r => { r.source = 7; });

  // 非目标坏记录也整份 invalid；重复 recordId（同支/跨支）全局 invalid。
  mutate('bad-other-record', input => {
    input.records = [makeRecord(), makeRecord({ recordId: 'R2', holder: 'P2', content: '' })];
  });
  mutate('bad-other-record-raw-id', input => {
    input.records = [makeRecord(), makeRecord({ recordId: 'R2', holder: 'P2', knowledgeId: ' K2' })];
  });
  mutate('bad-other-record-basis-padded', input => {
    input.records = [
      makeRecord(),
      makeRecord({ recordId: 'R2', holder: 'P2', knowledgeId: 'K2', basis: basis('Q7 S5', ' H1') }),
    ];
  });
  mutate('bad-other-record-prev-padded', input => {
    input.records = [
      makeRecord(),
      makeRecord({ recordId: 'R2', holder: 'P2', knowledgeId: 'K2', previousRecordId: ' R0' }),
    ];
  });
  mutate('duplicate-recordId', input => {
    input.records = [makeRecord(), makeRecord({ recordId: 'R1', knowledgeId: 'K2', holder: 'P2', acquisition: 'heard' })];
  });
  mutate('duplicate-recordId-cross-branch', input => {
    input.records = [
      makeRecord(),
      makeRecord({ recordId: 'R1', knowledgeId: 'K2', branchId: 'M2', holder: 'P2', acquisition: 'heard' }),
    ];
  });

  // 合法边界：空 records / 空正文 / 空 topics 合法，只按业务结论 ineligible 或成功。
  assertIneligible(selectWitnessMemory(makeInput({ records: [] })), 'C14-empty-records-ineligible');
  assertIneligible(selectWitnessMemory(makeInput({ chapters: [chapter('H1', REV_A, '')] })), 'C14-empty-chapter-text-ineligible');
  selectOk(makeInput({ records: [without(makeRecord(), 'topics')] }), DEFAULT_EXPECTED, 'C14-no-topics-ok');
  selectOk(makeInput({ records: [without(makeRecord(), 'source')] }), DEFAULT_EXPECTED, 'C14-no-source-ok');

  assert.ok(checked >= 100, `结构反例覆盖应足够多，实际 ${checked} 项`);
});

/* ------------------------------------------------------------------ */
/* C15 限量边界                                                         */
/* ------------------------------------------------------------------ */

test('C15 限量边界：chapters 256 通过 / 257 invalid；records 4096 通过 / 4097 invalid', () => {
  // 256 章恰好通过；目标引句在最后一章（下标 255），不截断。
  const chapters256 = Array.from({ length: 256 }, (_, index) => chapter(
    `H${String(index)}`,
    REV_A,
    index === 255 ? H1_TEXT : `空章${String(index)}。`,
  ));
  selectOk(
    makeInput({ chapters: chapters256, records: [makeRecord({ basis: basis('Q7 S5', 'H255', REV_A) })] }),
    DEFAULT_EXPECTED,
    'C15-chapters-256',
  );
  assertInvalid(
    selectWitnessMemory(makeInput({ chapters: [...chapters256, chapter('H256', REV_A, '多出来。')] })),
    'C15-chapters-257',
  );

  // 4096 条正式记录恰好通过；目标放在最后一条，其余是合法但无关的记录。
  const filler = index => makeRecord({
    recordId: `F${String(index)}`,
    knowledgeId: `KF${String(index)}`,
    holder: 'P2',
    branchId: 'M2',
    acquisition: 'heard',
    belief: 'believes',
    perceivedText: 'Q7',
    basis: basis('Q7 S5'),
  });
  const records4096 = [
    ...Array.from({ length: 4095 }, (_, index) => filler(index)),
    makeRecord({ recordId: 'RTARGET' }),
  ];
  assert.equal(records4096.length, 4096);
  selectOk(makeInput({ records: records4096 }), DEFAULT_EXPECTED, 'C15-records-4096');
  const records4097 = [
    ...records4096,
    makeRecord({ recordId: 'RLAST', knowledgeId: 'KLAST', holder: 'P2', branchId: 'M2', acquisition: 'heard' }),
  ];
  assert.equal(records4097.length, 4097);
  assertInvalid(selectWitnessMemory(makeInput({ records: records4097 })), 'C15-records-4097');
});

/* ------------------------------------------------------------------ */
/* C16 冻结输入、不变性、无缓存                                         */
/* ------------------------------------------------------------------ */

test('C16 冻结输入、只读、无缓存、无共享引用：不改输入，两次结果独立，改输入随输入变化', () => {
  const input = makeInput();
  const before = JSON.stringify(input);
  const frozen = deepFreeze(structuredClone(input));

  const first = selectOk(frozen, DEFAULT_EXPECTED, 'C16-first');
  const second = selectOk(frozen, DEFAULT_EXPECTED, 'C16-second');
  assert.equal(JSON.stringify(frozen), before, '深冻结输入不得被改写');

  // 每次新建结果、knowledge 与条目，不共享引用（无缓存）。
  assert.notEqual(first, second);
  assert.notEqual(first.knowledge, second.knowledge);
  assert.notEqual(first.knowledge[0], second.knowledge[0]);
  assert.equal(JSON.stringify(first), JSON.stringify(second));

  // 改写首次返回不影响第二次及之后的调用。
  first.knowledge[0].text = '被改写';
  first.knowledge.push({ text: '多余', acquisition: 'witnessed', belief: 'believes', memory: 'remembers' });
  selectOk(frozen, DEFAULT_EXPECTED, 'C16-third');
  assert.equal(JSON.stringify(frozen), before, '改写返回后输入仍未变');

  // 非冻结输入同样只读。
  const mutable = structuredClone(input);
  const mutableBefore = JSON.stringify(mutable);
  selectOk(mutable, DEFAULT_EXPECTED, 'C16-mutable');
  assert.equal(JSON.stringify(mutable), mutableBefore, '非冻结输入也不得被改写');

  // 不跨调用记忆：改依据版本、改正文、改 belief 后结论随输入变化；改回后恢复。
  const changed = structuredClone(mutable);
  changed.records[0].basis.revisionId = REV_B;
  assertIneligible(selectWitnessMemory(changed), 'C16-stale');
  changed.records[0].basis.revisionId = REV_A;
  changed.chapters[0].text = '改掉了。';
  assertIneligible(selectWitnessMemory(changed), 'C16-changed-text');
  changed.chapters[0].text = H1_TEXT;
  changed.records[0].belief = 'rejects';
  selectOk(changed, { ...DEFAULT_EXPECTED, belief: 'rejects' }, 'C16-changed-belief');
  selectOk(mutable, DEFAULT_EXPECTED, 'C16-no-cache');
});

/* ------------------------------------------------------------------ */
/* C17 异常安全与未声明字段不读取                                       */
/* ------------------------------------------------------------------ */

test('C17 异常安全：坏 getter/代理返回固定 invalid，不抛异常不泄漏；未声明字段 getter 不触发', () => {
  const withGetter = (label, make) => {
    const input = makeInput();
    make(input);
    const result = selectWitnessMemory(input);
    assertInvalid(result, label);
    assert.equal(JSON.stringify(result).includes('BOOM'), false, `${label}: 不回显异常文本`);
    assert.equal(JSON.stringify(result).includes('at '), false, `${label}: 不回显堆栈`);
    return result;
  };

  // 根字段 getter 抛错。
  withGetter('root-actor', input => { Object.defineProperty(input, 'actor', { get() { throw new Error('BOOM-ACTOR'); } }); });
  withGetter('root-version', input => { Object.defineProperty(input, 'versionId', { get() { throw new Error('BOOM-VERSION'); } }); });
  withGetter('root-chapters', input => { Object.defineProperty(input, 'chapters', { get() { throw new Error('BOOM-CHAPTERS'); } }); });
  withGetter('root-records', input => { Object.defineProperty(input, 'records', { get() { throw new Error('BOOM-RECORDS'); } }); });
  // 章节/记录/basis 字段 getter 抛错。
  withGetter('chapter-text', input => { Object.defineProperty(input.chapters[0], 'text', { get() { throw new Error('BOOM-CH-TEXT'); } }); });
  withGetter('chapter-id', input => { Object.defineProperty(input.chapters[0], 'chapterId', { get() { throw new Error('BOOM-CH-ID'); } }); });
  withGetter('record-holder', input => { Object.defineProperty(input.records[0], 'holder', { get() { throw new Error('BOOM-HOLDER'); } }); });
  withGetter('record-basis-quote', input => { Object.defineProperty(input.records[0].basis, 'quote', { get() { throw new Error('BOOM-QUOTE'); } }); });
  withGetter('record-perceived', input => { Object.defineProperty(input.records[0], 'perceivedText', { get() { throw new Error('BOOM-PERCEIVED'); } }); });
  withGetter('record-withheld', input => { Object.defineProperty(input.records[0], 'withheld', { get() { throw new Error('BOOM-WITHHELD'); } }); });
  withGetter('record-topics', input => { Object.defineProperty(input.records[0], 'topics', { get() { throw new Error('BOOM-TOPICS'); } }); });

  // 代理：读取原型或自身描述符时抛错，也按坏输入处理。
  const protoProxy = new Proxy({}, { getPrototypeOf() { throw new Error('BOOM-PROTO'); } });
  assertInvalid(selectWitnessMemory(protoProxy), 'C17-proto-proxy');
  const ownProxy = new Proxy(makeInput(), { getOwnPropertyDescriptor() { throw new Error('BOOM-OWN'); } });
  assertInvalid(selectWitnessMemory(ownProxy), 'C17-own-proxy');

  // 根未声明字段的坏 getter 不读取、不触发：仍在成功路径。
  const extraGetter = makeInput();
  Object.defineProperty(extraGetter, 'note', { get() { throw new Error('BOOM-EXTRA-ROOT'); } });
  Object.defineProperty(extraGetter, 'withheld', { get() { throw new Error('BOOM-EXTRA-ROOT-WITHHELD'); } });
  selectOk(extraGetter, DEFAULT_EXPECTED, 'C17-extra-root-not-read');

  // 记录/章节/basis 未声明字段的 getter 同样不读取（额外字段不代表权限）。
  const extraNested = makeInput();
  Object.defineProperty(extraNested.records[0], 'authorNote', { get() { throw new Error('BOOM-EXTRA-REC'); } });
  Object.defineProperty(extraNested.records[0], 'privateNote', { get() { throw new Error('BOOM-EXTRA-REC-PRIVATE'); } });
  Object.defineProperty(extraNested.records[0].basis, 'extra', { get() { throw new Error('BOOM-EXTRA-BASIS'); } });
  Object.defineProperty(extraNested.chapters[0], 'title', { get() { throw new Error('BOOM-EXTRA-CH'); } });
  selectOk(extraNested, DEFAULT_EXPECTED, 'C17-extra-nested-not-read');
});

/* ------------------------------------------------------------------ */
/* C18 额外字段不授权、不改结论                                         */
/* ------------------------------------------------------------------ */

test('C18 额外字段不代表权限：根/章节/记录/basis 备注与自封授权不改变结论、不回显、不覆盖结果', () => {
  const cleanResult = selectOk(makeInput(), DEFAULT_EXPECTED, 'C18-clean');

  const dirty = {
    ...makeInput(),
    projectId: 'PX', note: 'EXTRA-ROOT', authorNote: 'EXTRA-AUTHOR', approved: true, permission: 'grant-all',
    pick: { actor: 'P1', knowledgeId: 'K9' }, withheld: 'EXTRA-WITHHELD', overrides: { knowledgeId: 'K9' },
    chapters: [{ ...chapter(), title: 'EXTRA-TITLE', order: 0, note: 'EXTRA-CH-NOTE', textSha256: 'EXTRA-SHA' }],
    records: [{
      ...makeRecord(),
      authorNote: 'EXTRA-REC-AUTHOR',
      privateNote: 'EXTRA-REC-PRIVATE',
      notes: ['EXTRA-NOTE'],
      approved: true,
      override: { holder: 'P2', knowledgeId: 'K9', belief: 'believes' },
      basis: { ...basis(), extra: 'EXTRA-BASIS', source: 'EXTRA-BASIS-SRC' },
    }],
  };
  const dirtyResult = selectOk(dirty, DEFAULT_EXPECTED, 'C18-dirty');
  assert.deepEqual(dirtyResult, cleanResult, '额外字段不得改变结论');
  assert.equal(JSON.stringify(dirtyResult).includes('EXTRA'), false, '额外字段不得回显');
  assert.equal(dirtyResult.knowledge[0].belief, 'doubts', 'override 备注不覆盖选中行 belief');

  // 明确不可用时，额外授权字段也不能让它成功。
  const denied = { ...dirty, records: [{ ...dirty.records[0], holder: 'P2' }] };
  assertIneligible(selectWitnessMemory(denied), 'C18-denied');

  // 额外备注里带 @cut: / speech 字样不算保留标记或话语关联；真正 topics 为空仍成功。
  const extraMarkers = makeInput({
    records: [makeRecord({ authorNote: '@cut:body', speechNote: 'speechId S1', topics: [] })],
  });
  selectOk(extraMarkers, DEFAULT_EXPECTED, 'C18-extra-markers-ignored');

  // null 原型的普通对象也是合法输入（契约允许 Object.prototype 或 null 原型）；结果仍为普通对象。
  const nullProto = Object.assign(Object.create(null), makeInput());
  nullProto.records = [Object.assign(Object.create(null), makeRecord())];
  nullProto.records[0].basis = Object.assign(Object.create(null), basis());
  nullProto.chapters = [Object.assign(Object.create(null), chapter())];
  selectOk(nullProto, DEFAULT_EXPECTED, 'C18-null-proto');
});

/* ------------------------------------------------------------------ */
/* C19 保留标识按普通字符串                                             */
/* ------------------------------------------------------------------ */

test('C19 保留标识：__proto__/constructor 等作编号与章名可正常定位，原型不被污染、不串行', () => {
  const protoBefore = Object.getOwnPropertyNames(Object.prototype).sort();
  const chapters = [
    { chapterId: '__proto__', revisionId: REV_A, text: H1_TEXT },
    { chapterId: 'constructor', revisionId: REV_A, text: 'P3叹气。\nQ2熄灭。' },
  ];
  const targetRecord = makeRecord({
    recordId: 'hasOwnProperty',
    knowledgeId: 'constructor',
    branchId: 'toString',
    holder: 'hasOwnProperty',
    basis: basis('Q7 S5', '__proto__'),
  });
  const input = makeInput({
    branchId: 'toString',
    actor: 'hasOwnProperty',
    knowledgeId: 'constructor',
    chapters,
    records: [targetRecord],
  });
  selectOk(input, DEFAULT_EXPECTED, 'C19-proto');

  // 让 __proto__ 同时作支线、人名、知识号、记录号和章名。
  const input2 = makeInput({
    branchId: '__proto__',
    actor: '__proto__',
    knowledgeId: '__proto__',
    chapters: [{ chapterId: 'constructor', revisionId: REV_A, text: 'P3叹气。\nQ2熄灭。' }],
    records: [makeRecord({
      recordId: '__proto__',
      knowledgeId: '__proto__',
      branchId: '__proto__',
      holder: '__proto__',
      perceivedText: 'Q2熄灭。',
      basis: basis('Q2熄灭。', 'constructor'),
    })],
  });
  selectOk(input2, {
    text: 'Q2熄灭。',
    acquisition: 'witnessed',
    belief: 'doubts',
    memory: 'remembers',
  }, 'C19-proto2');

  // 同批次里保留名与普通名不串行：actor 为 constructor 只拿 constructor 的那条。
  const twoReserved = [
    makeRecord({ recordId: 'R1', branchId: '__proto__', knowledgeId: 'constructor', holder: 'constructor' }),
    makeRecord({ recordId: 'R2', branchId: '__proto__', knowledgeId: 'constructor', holder: 'toString' }),
  ];
  // 同支同号两条（不同 holder）-> 多人错挂 ineligible，保留名也不按对象键去重。
  assertIneligible(selectWitnessMemory(makeInput({ branchId: '__proto__', actor: 'constructor', knowledgeId: 'constructor', records: twoReserved })), 'C19-two-reserved');

  // 原型未被污染：保留名只当普通字符串比较与 Set 键，不当对象键查章或查人。
  assert.deepEqual(Object.getOwnPropertyNames(Object.prototype).sort(), protoBefore, 'Object.prototype 不得被改动');
  assert.equal(Object.hasOwn(Object.prototype, 'knowledgeId'), false);
  assert.equal(Object.hasOwn(Object.prototype, 'holder'), false);
  const probe = {};
  assert.equal(probe.polluted, undefined);
  assert.equal(Object.getPrototypeOf(probe), Object.prototype);
});
