/**
 * 0.2.44 预览依据 C 线：听闻片段与依据原句的字面关系。
 *
 * 范围与边界（全部为合成编号 P01/P02/P03、Q71/X86 的离线测试；不含真实作品、
 * 任务附件或机器路径，不写正式工程，不调用正式采用或真实角色/模型）：
 * - 产品入口只有 dist/domain/preview-hearing.js 的命名导出 classifyHeardFragment；
 *   本文件另用既有测试辅助 ./support/c-hearing-basis.mjs 的 probeHearing 观察产品现状。
 * - classifyHeardFragment 只比较本条提案的 basisQuote 与 perceivedText，只 trim 首尾；
 *   不从 content 补片段，不看立场/情绪/说者名，不判断谁听见、听全或听半。
 * - 现有查询（probeHearing → planAdoption / applyKnowledgeChanges / queryKnowledge）能得到：
 *   计划是否接受及真实业务码（planOk/code）、目标人查询是否拿到非空且无扣留的正内容
 *   （returned）、依据句是否在当章原文且版本一致（sourceStatus）、扣留原因（withheld）、
 *   其他人物是否读到（otherCount）。它不能得到：说话人当时是否真的开口、收件人是否在场、
 *   目标人是否真的听见、片段是否听全、前后文是否自相矛盾；这些只能回看正文，由主笔/读者判断。
 * - 反例（想说未说、收件人不在场）若现状仍被产品接受，只如实记录观察与不变量，不写成未来
 *   必须继续放行的契约；若未来补语义拒绝，测试保留拒绝码与下游未跑断言。
 * - 整句相等不表示听全，片段较短也不表示半听；枚举只描述字面关系。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classifyHeardFragment } from '../dist/domain/preview-hearing.js';
import * as previewHearing from '../dist/domain/preview-hearing.js';
import { probeHearing } from './support/c-hearing-basis.mjs';

const PROBE_KEYS = Object.freeze(['code', 'otherCount', 'planOk', 'returned', 'sourceStatus', 'withheld']);

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

/** 冻结输入并前后比对：分类器不得增删字段、改写内容，同一输入应返回同一枚举。 */
function classifyFrozen(change) {
  const keysBefore = Object.keys(change).sort();
  const before = JSON.stringify(change);
  const frozen = deepFreeze(change);
  const first = classifyHeardFragment(frozen);
  const second = classifyHeardFragment(frozen);
  assert.equal(first, second, '分类器应对同一输入返回同一结果');
  assert.deepEqual(Object.keys(frozen).sort(), keysBefore, '分类器不得增删输入字段');
  assert.equal(JSON.stringify(frozen), before, '分类器不得改写输入内容');
  return first;
}

function assertRelation(change, expected, message) {
  assert.equal(classifyFrozen(change), expected, message);
}

function assertProbeShape(result, id) {
  assert.ok(result !== null && typeof result === 'object', `${id}: probeHearing 必须返回对象`);
  assert.deepEqual(Object.keys(result).sort(), [...PROBE_KEYS], `${id}: 输出只含契约列出的六个字段`);
  assert.equal(typeof result.planOk, 'boolean', `${id}: planOk 必须是布尔值`);
  assert.ok(result.code === null || typeof result.code === 'string', `${id}: code 只能是 null 或产品业务码`);
  assert.ok(result.returned === null || typeof result.returned === 'boolean', `${id}: returned 只能是 null 或布尔值`);
  assert.ok(result.sourceStatus === null || typeof result.sourceStatus === 'string', `${id}: sourceStatus 只能是 null 或字符串`);
  assert.ok(result.withheld === null || typeof result.withheld === 'string', `${id}: withheld 只能是 null 或字符串`);
  assert.ok(result.otherCount === null || Number.isSafeInteger(result.otherCount), `${id}: otherCount 只能是 null 或整数`);
}

/** 冻结探针输入并前后比对：probeHearing 不得增删字段或改写调用方对象。 */
async function runProbe(input, id) {
  const keysBefore = Object.keys(input).sort();
  const before = JSON.stringify(input);
  const frozen = deepFreeze(structuredClone(input));
  const result = await probeHearing(frozen);
  assertProbeShape(result, id);
  assert.deepEqual(Object.keys(frozen).sort(), keysBefore, `${id}: probeHearing 不得增删输入字段`);
  assert.equal(JSON.stringify(frozen), before, `${id}: probeHearing 不得改写输入内容`);
  return result;
}

function observe(result) {
  return {
    planOk: result.planOk,
    code: result.code,
    returned: result.returned,
    sourceStatus: result.sourceStatus,
    withheld: result.withheld,
    otherCount: result.otherCount,
  };
}

function logObs(id, payload, options = {}) {
  console.log('OBS', JSON.stringify({
    id,
    ...payload,
    humanOnly: options.humanOnly,
    note: options.note,
  }));
}

/**
 * 反例/现状观察：若产品仍放行，只核对不变量，不把放行写成必须继续的契约；
 * 若未来补语义拒绝，保留产品业务码且下游未跑。
 */
function assertPermissiveHeardObservation(result, id) {
  if (result.planOk) {
    assert.equal(result.code, null, `${id}: 计划接受时不应带错误码`);
    assert.equal(typeof result.returned, 'boolean', `${id}: 计划已接受，目标查询已跑，returned 不能为 null`);
    assert.equal(result.otherCount, 0, `${id}: P03 不得读出目标人的记录`);
    if (result.returned) {
      assert.equal(result.withheld, null, `${id}: 返回正内容时不能同时带 withheld`);
      assert.equal(result.sourceStatus, 'verified', `${id}: 仅来源已核时角色视图才给正内容`);
    } else {
      assert.ok(
        result.withheld === null || typeof result.withheld === 'string',
        `${id}: 未返回正内容时，应说明扣留原因或不带扣留标记`,
      );
    }
    return;
  }
  assert.equal(typeof result.code, 'string', `${id}: 拒绝必须保留产品业务码`);
  assert.ok(result.code.length > 0, `${id}: 拒绝码不能为空`);
  assert.equal(result.returned, null, `${id}: 计划拒绝后下游未跑`);
  assert.equal(result.sourceStatus, null, `${id}: 计划拒绝后下游未跑`);
  assert.equal(result.withheld, null, `${id}: 计划拒绝后下游未跑`);
  assert.equal(result.otherCount, null, `${id}: 计划拒绝后下游未跑`);
}

/** 正例：明写听清且片段在依据中，计划与目标人查询可承载；不等于程序核实听见。 */
function assertPositiveHearing(result, id) {
  assert.equal(result.planOk, true, `${id}: 明写听清且片段在依据中，计划应承载候选`);
  assert.equal(result.code, null, `${id}: 计划与查询成功时 code 为 null`);
  assert.equal(result.returned, true, `${id}: 目标人查询应返回无扣留正内容`);
  assert.equal(result.sourceStatus, 'verified', `${id}: 依据句在当章原文且版本匹配`);
  assert.equal(result.withheld, null, `${id}: 有片段且来源已核，不应扣留`);
  assert.equal(result.otherCount, 0, `${id}: P03 不得读出`);
}

/** 既有预览拒绝：保留真实业务码，下游未跑；分类器不参与、不改写。 */
function assertRejected(result, code, id) {
  assert.equal(result.planOk, false, `${id}: 预览应拒绝`);
  assert.equal(result.code, code, `${id}: 保留产品业务码`);
  assert.equal(result.returned, null, `${id}: 计划拒绝后下游未跑`);
  assert.equal(result.sourceStatus, null, `${id}: 计划拒绝后下游未跑`);
  assert.equal(result.withheld, null, `${id}: 计划拒绝后下游未跑`);
  assert.equal(result.otherCount, null, `${id}: 计划拒绝后下游未跑`);
}

test('P02-C01 模块仅命名导出；缺片段但摘要有字为 absent，不从 content 补', () => {
  assert.equal(Object.hasOwn(previewHearing, 'default'), false, 'preview-hearing 不应有默认导出');
  assert.deepEqual(Object.keys(previewHearing).sort(), ['classifyHeardFragment'], '只应命名导出 classifyHeardFragment');
  assert.equal(typeof classifyHeardFragment, 'function');

  const basisQuote = 'P01说：“Q71改放七号格。”';
  const noFragment = {
    holder: 'P02',
    source: 'P01',
    acquisition: 'heard',
    content: 'Q71改放七号格',
    basisQuote,
  };
  assert.equal(Object.hasOwn(noFragment, 'perceivedText'), false, '夹具必须不带 perceivedText');
  assertRelation(noFragment, 'absent', '缺 perceivedText 时即使 content 与依据都有字，也只能 absent');

  // content 与依据同字、或写成别的摘要，都不得被当作片段；未给片段时也不从 content 回退。
  assertRelation({ ...noFragment, content: 'Q71改放七号格' }, 'absent', '不得从 content 回退');
  assertRelation({ ...noFragment, content: 'K7' }, 'absent', '摘要不同也不影响 absent');
  assertRelation({ ...noFragment, perceivedText: undefined }, 'absent', '显式 undefined 同样视为未给');
});

test('P02-C02 空白/非字符串片段为 absent；依据缺失、空白或非字符串且片段非空为 unmatched', () => {
  const basisQuote = 'P01说：“Q71改放七号格。”';
  for (const perceivedText of ['', ' ', '\t', '\n', '\r\n', '\u3000', undefined, null, 42, true, ['Q71'], { text: 'Q71' }]) {
    const change = perceivedText === undefined ? { basisQuote } : { basisQuote, perceivedText };
    assertRelation(change, 'absent', `片段 ${JSON.stringify(perceivedText)} 应视为未给/空白 => absent`);
  }

  const fragment = 'Q71改放七号格';
  assertRelation({ perceivedText: fragment }, 'unmatched', '依据缺失且片段非空 => unmatched');
  for (const basis of ['', '   ', '\n\t', null, 42, ['P01'], { text: 'P01' }]) {
    assertRelation(
      { basisQuote: basis, perceivedText: fragment },
      'unmatched',
      `依据 ${JSON.stringify(basis)} 无效且片段非空 => unmatched`,
    );
  }

  // 片段优先级高于依据：片段空白时，依据同样缺失/空白仍为 absent。
  assertRelation({ perceivedText: '   ' }, 'absent', '片段空白优先 absent（依据缺失）');
  assertRelation({ basisQuote: '  ', perceivedText: '' }, 'absent', '片段空白优先 absent（依据空白）');
});

test('P02-C03 非空片段等同 trim 后整条依据为 whole_basis（只 trim 首尾）', () => {
  const basis = 'P01说：“Q71改放七号格。”';
  assertRelation({ basisQuote: basis, perceivedText: basis }, 'whole_basis', '完全相等 => whole_basis');
  assertRelation(
    { basisQuote: `  \n${basis}\t `, perceivedText: `\t${basis}\n  ` },
    'whole_basis',
    '两端空白 trim 后相等 => whole_basis',
  );
  assertRelation({ basisQuote: `${basis}\n`, perceivedText: basis }, 'whole_basis', '依据末尾换行只按首尾空白 trim');
  assertRelation({ basisQuote: '甲 乙 丙', perceivedText: '甲 乙 丙' }, 'whole_basis', '内部空格原样比较，相同则 whole_basis');
  assertRelation(
    { basisQuote: 'P01说：“Q71😀改放七号格。”', perceivedText: 'P01说：“Q71😀改放七号格。”' },
    'whole_basis',
    '表情与标点原样相同 => whole_basis',
  );
  // 整句相等只是字面关系，不等于听全；此处只验证枚举，不做语义断言。
});

test('P02-C04 短片段在依据内为 part；首尾空白 trim 后仍 part，内部换行原样匹配', () => {
  const basis = 'P01说：“Q71改放七号格。”';
  assertRelation({ basisQuote: basis, perceivedText: 'Q71改放七号格' }, 'part', '去掉引号的短片段 => part');
  assertRelation({ basisQuote: basis, perceivedText: '  Q71改放七号格 \n' }, 'part', '首尾空白 trim 后仍 part');
  assertRelation(
    { basisQuote: ` \n${basis}  `, perceivedText: '\tQ71改放七号格  ' },
    'part',
    '依据与片段两端空白都 trim 后仍 part',
  );
  assertRelation({ basisQuote: basis, perceivedText: 'P01说' }, 'part', '开头短片段 => part');
  assertRelation({ basisQuote: basis, perceivedText: '。”' }, 'part', '仅标点短片段 => part');
  assertRelation({ basisQuote: basis, perceivedText: 'Q' }, 'part', '单字符也按字面包含 => part');

  const spaced = '甲 乙 丙';
  assertRelation({ basisQuote: spaced, perceivedText: ' 乙 ' }, 'part', '只 trim 两端，片段在含内部空格的依据内 => part');
  assertRelation({ basisQuote: spaced, perceivedText: '甲 乙' }, 'part', '含内部空格的片段原样命中 => part');

  const multiline = 'P01说：“Q71改放七号格。”\nP02听清了。';
  assertRelation({ basisQuote: multiline, perceivedText: '七号格。”\nP02' }, 'part', '跨内部 LF 的片段原样命中 => part');
  assertRelation({ basisQuote: multiline, perceivedText: 'P02听清了。' }, 'part', '内部 LF 之后的短片段 => part');
  // part 不是“听半”；只是片段较短。是否听见仍回看正文。
});

test('P02-C05 缺字、标点、空格、大小写、简繁不同为 unmatched（含精确子串反例对照）', () => {
  const basis = 'P01说：“Q71改放七号格。”';
  // 反例对照：同一位置的精确短片段为 part；缺一个字或标点不同就 unmatched，不做模糊匹配。
  assertRelation({ basisQuote: basis, perceivedText: 'Q71改放七号格' }, 'part', '对照：完整短片段 => part');
  assertRelation({ basisQuote: basis, perceivedText: 'Q71改七号格' }, 'unmatched', '缺“放”字 => unmatched');
  assertRelation({ basisQuote: basis, perceivedText: 'Q1改放七号格' }, 'unmatched', '缺数字 7 => unmatched');
  assertRelation({ basisQuote: basis, perceivedText: 'Q71改放七号格.' }, 'unmatched', '句号改成半角点 => unmatched');
  assertRelation({ basisQuote: basis, perceivedText: '“Q71改放七号格”' }, 'unmatched', '少句号 => unmatched');
  assertRelation({ basisQuote: basis, perceivedText: 'P01说:"Q71改放七号格。"' }, 'unmatched', '全角冒号/引号改成半角 => unmatched');
  assertRelation({ basisQuote: basis, perceivedText: 'Q71改放七号格。！' }, 'unmatched', '片段多标点/更长 => unmatched');
  assertRelation({ basisQuote: 'Q71改放七号格', perceivedText: 'Q71改放七号格。' }, 'unmatched', '片段长于整条依据 => unmatched');

  // 大小写不改。
  assertRelation({ basisQuote: 'P01说：“q71改放七号格。”', perceivedText: 'Q71改放七号格' }, 'unmatched', '大小写不同 => unmatched');
  assertRelation({ basisQuote: 'P01说：“q71改放七号格。”', perceivedText: 'q71改放七号格' }, 'part', '对照：大小写相同 => part');

  // 简繁不改。
  assertRelation({ basisQuote: 'P01說：“Q71改放七號格。”', perceivedText: 'Q71改放七号格' }, 'unmatched', '简繁不同 => unmatched');
  assertRelation({ basisQuote: 'P01說：“Q71改放七號格。”', perceivedText: 'Q71改放七號格' }, 'part', '对照：繁体片段命中繁体依据 => part');

  // 内部空格不改。
  assertRelation(
    { basisQuote: 'P01 说：“Q71 改放七号格。”', perceivedText: 'Q71改放七号格' },
    'unmatched',
    '依据内多空格而片段无空格 => unmatched',
  );
  assertRelation(
    { basisQuote: 'P01 说：“Q71 改放七号格。”', perceivedText: 'Q71 改放七号格' },
    'part',
    '对照：片段保留同样内部空格 => part',
  );
  // 空格只 trim 两端，不清理内部。
  assertRelation(
    { basisQuote: 'Q71 改放七号格', perceivedText: '  Q71改放七号格  ' },
    'unmatched',
    'trim 不补片段内部空格 => unmatched',
  );
});

test('P02-C06 只按两字段字面比较：说者、立场、内容、情绪等其余字段不改变结果；冻结输入无改写', () => {
  const basisQuote = 'P01说：“Q71改放七号格。”';
  const fragment = 'Q71改放七号格';
  const base = {
    holder: 'P02',
    source: 'P01',
    acquisition: 'heard',
    content: 'Q71改放七号格',
    belief: 'believes',
    memory: 'remembers',
    perceivedText: fragment,
    basisQuote,
  };
  const frozen = deepFreeze(structuredClone(base));
  const before = JSON.stringify(frozen);
  const keysBefore = Object.keys(frozen).sort();
  assert.equal(classifyHeardFragment(frozen), 'part');
  assert.equal(classifyHeardFragment(frozen), 'part', '同一冻结输入重复调用结果一致');
  assert.deepEqual(Object.keys(frozen).sort(), keysBefore, '不得增删字段');
  assert.equal(JSON.stringify(frozen), before, '不得改写字段值');

  // 说者、立场、记忆、获知方式、摘要、持有者、更新 ID 等不同，分类仍只看两字段。
  const variants = [
    { ...base, holder: 'P03' },
    { ...base, source: 'P99' },
    { ...base, acquisition: 'witnessed' },
    { ...base, acquisition: 'guessed' },
    { ...base, content: 'K7' },
    { ...base, content: '完全不同的摘要' },
    { ...base, belief: 'rejects', memory: 'forgot' },
    { ...base, recordId: 'P02:rec', knowledgeId: 'P02:know', topics: ['K7'] },
    { ...base, mood: 'angry', speakerName: 'P99' },
  ];
  for (const variant of variants) {
    assertRelation(variant, 'part', '除 basisQuote/perceivedText 外的字段不应影响分类');
  }

  // 依据句本身的叙述情绪或说者不同，只要片段原样在依据内，仍按字面 part。
  assertRelation({ basisQuote: 'P01冷冷地说：“Q71改放七号格。”', perceivedText: fragment }, 'part', '叙述情绪不影响字面包含');
  assertRelation({ basisQuote: 'P03温和地说：“Q71改放七号格。”', perceivedText: fragment }, 'part', '说者换成 P03 也不影响字面包含');
  // 分类不预测谁听见；holder 是谁都不改变枚举。
  assertRelation({ holder: 'P99', basisQuote, perceivedText: 'Q71改放八号格' }, 'unmatched', '不同 holder 且片段不匹配 => 仍 unmatched');
});

test('P02-C07 probeHearing 三类场景：同一短依据、不同后文；分类同为 part，产品观察如实记录', async () => {
  const sharedBasis = '“Q71改放七号格。”';
  const sharedFragment = 'Q71改放七号格';
  const scenes = {
    unspoken: {
      text: `P01心里想着${sharedBasis}，但终究没有开口。P02在窗边整理标签。`,
      basisQuote: sharedBasis,
      content: sharedFragment,
      perceivedText: sharedFragment,
    },
    recipientAbsent: {
      text: `P01说：${sharedBasis}P02已在另一栋楼里。`,
      basisQuote: sharedBasis,
      content: sharedFragment,
      perceivedText: sharedFragment,
    },
    explicitlyHeard: {
      text: `P01说：${sharedBasis}P02当面听清了。`,
      basisQuote: sharedBasis,
      content: sharedFragment,
      perceivedText: sharedFragment,
    },
  };
  for (const [name, scene] of Object.entries(scenes)) {
    assert.equal(scene.basisQuote, sharedBasis, `${name}: 三类场景必须共用同一条短依据`);
    assert.ok(scene.text.includes(sharedBasis), `${name}: 正文必须包含该短依据`);
    assert.equal(
      classifyFrozen({ basisQuote: scene.basisQuote, perceivedText: scene.perceivedText }),
      'part',
      `${name}: 同一短依据与同一片段，字面分类同为 part`,
    );
  }
  const suffixOf = scene => scene.text.slice(scene.text.indexOf(sharedBasis) + sharedBasis.length);
  const suffixes = Object.values(scenes).map(suffixOf);
  assert.equal(new Set(suffixes).size, 3, '三类场景的后文必须各不相同');
  assert.equal(new Set(Object.values(scenes).map(scene => scene.text)).size, 3, '三类正文必须各不相同');

  const unspoken = await runProbe(scenes.unspoken, 'C07-unspoken');
  const recipientAbsent = await runProbe(scenes.recipientAbsent, 'C07-absent');
  const explicitlyHeard = await runProbe(scenes.explicitlyHeard, 'C07-heard');
  assertPermissiveHeardObservation(unspoken, 'C07-unspoken');
  assertPermissiveHeardObservation(recipientAbsent, 'C07-absent');
  assertPositiveHearing(explicitlyHeard, 'C07-heard');

  const observed = {
    unspoken: observe(unspoken),
    recipientAbsent: observe(recipientAbsent),
    explicitlyHeard: observe(explicitlyHeard),
  };
  const programObservationEqual = JSON.stringify(observed.unspoken) === JSON.stringify(observed.recipientAbsent)
    && JSON.stringify(observed.recipientAbsent) === JSON.stringify(observed.explicitlyHeard);
  logObs('P02-C07', {
    sameBasisQuote: true,
    contextsDiffer: true,
    observed,
    programObservationEqual,
  }, {
    humanOnly: true,
    note: '同一短依据、不同后文，classifyHeardFragment 都只给 part。现有查询只核对依据句/版本并返回目标人正内容，不判断 P01 是否真开口、P02 是否在场或真听见；这些及听全/听半只能回看正文由主笔/读者判断。反例若仍被接受仅记录现状，不是未来必须放行的契约；若未来补语义拒绝，本测试保留拒绝码与下游未跑断言。',
  });
});

test('P02-C08 与真实预览规则对齐：unmatched 不改拒绝码；whole_basis 也不能让缺失依据变成功；absent 不冒充听见', async () => {
  const quote = 'P01说：“Q71改放七号格。”';
  const fragment = 'Q71改放七号格';
  const sceneText = `${quote}P02当面听清了。`;

  // 对照：精确短片段 => part，计划接受且目标人可查询。
  const control = await runProbe({ text: sceneText, basisQuote: quote, content: fragment, perceivedText: fragment }, 'C08-control');
  assertPositiveHearing(control, 'C08-control');

  // 反例：片段不在依据里 => 分类 unmatched；预览按既有校验拒绝，代码不被分类改写。
  const wrongFragment = { text: sceneText, basisQuote: quote, content: fragment, perceivedText: 'Q71改放八号格' };
  assert.equal(classifyFrozen(structuredClone(wrongFragment)), 'unmatched');
  assertRejected(await runProbe(wrongFragment, 'C08-wrong'), 'invalid_knowledge_change', 'C08-wrong');

  const missingChar = { text: sceneText, basisQuote: quote, content: fragment, perceivedText: 'Q71改七号格' };
  assert.equal(classifyFrozen(structuredClone(missingChar)), 'unmatched');
  assertRejected(await runProbe(missingChar, 'C08-missing-char'), 'invalid_knowledge_change', 'C08-missing-char');

  const differentPunctuation = { text: sceneText, basisQuote: quote, content: fragment, perceivedText: 'Q71改放七号格.' };
  assert.equal(classifyFrozen(structuredClone(differentPunctuation)), 'unmatched');
  assertRejected(
    await runProbe(differentPunctuation, 'C08-punctuation'),
    'invalid_knowledge_change',
    'C08-punctuation',
  );

  // whole_basis 只说明片段等于依据原句；依据句不在正文时预览仍须拒绝，分类不能让它变成功。
  const missingBasis = {
    text: 'P01把旧样卡放在门边。P02从走廊经过。',
    basisQuote: quote,
    content: fragment,
    perceivedText: quote,
  };
  assert.equal(classifyFrozen(structuredClone(missingBasis)), 'whole_basis');
  assertRejected(await runProbe(missingBasis, 'C08-missing-basis'), 'state_basis_missing', 'C08-missing-basis');

  // absent：片段未给，分类 absent，不把 content 当片段。若计划接受，查询也必须扣留，不能冒充听见。
  const noFragment = { text: sceneText, basisQuote: quote, content: fragment };
  assert.equal(classifyFrozen(structuredClone(noFragment)), 'absent');
  const absentResult = await runProbe(noFragment, 'C08-absent');
  if (absentResult.planOk) {
    assert.equal(absentResult.code, null, '计划接受时不应带错误码');
    assert.equal(absentResult.returned, false, '缺片段时不得用 content 充当角色正内容');
    assert.equal(absentResult.sourceStatus, 'verified', '依据句仍可核到，但不等于角色拿到正内容');
    assert.equal(absentResult.withheld, 'missing_perceived_text', '缺片段应记录该扣留原因');
    assert.equal(absentResult.otherCount, 0, 'P03 不得读出');
  } else {
    assert.equal(typeof absentResult.code, 'string');
    assert.ok(absentResult.code.length > 0);
    assert.equal(absentResult.returned, null);
    assert.equal(absentResult.sourceStatus, null);
    assert.equal(absentResult.withheld, null);
    assert.equal(absentResult.otherCount, null);
  }
  logObs('P02-C08', { case: 'preview-alignment', absent: observe(absentResult) }, {
    humanOnly: false,
    note: '分类只比较片段与依据原句，不参与预览接受/拒绝；真实拒绝码仍由既有预览校验给出。absent 只表示未附片段，不等于听见或兑现。',
  });
});

test('P02-C09 内部换行与 CRLF/LF 原样比较，只 trim 首尾；不合并空白也不改写换行', () => {
  const lfBasis = 'P01说：“Q71改放七号格。”\nP02听清了。';
  const lfFragment = 'Q71改放七号格。”\nP02';
  const crlfBasis = lfBasis.replace('\n', '\r\n');
  const crlfFragment = lfFragment.replace('\n', '\r\n');

  assertRelation({ basisQuote: lfBasis, perceivedText: lfBasis }, 'whole_basis', 'LF 依据与同句 => whole_basis');
  assertRelation({ basisQuote: lfBasis, perceivedText: lfFragment }, 'part', '跨内部 LF 的片段原样命中 => part');
  assertRelation({ basisQuote: lfBasis, perceivedText: crlfFragment }, 'unmatched', 'LF 依据不接受 CRLF 片段（不转换）');
  assertRelation({ basisQuote: lfBasis, perceivedText: lfFragment.replace('\n', ' ') }, 'unmatched', '内部 LF 换成空格 => unmatched');
  assertRelation({ basisQuote: crlfBasis, perceivedText: crlfBasis }, 'whole_basis', 'CRLF 依据与同句 => whole_basis');
  assertRelation({ basisQuote: crlfBasis, perceivedText: lfFragment }, 'unmatched', 'CRLF 依据不接受 LF 片段（不转换）');
  assertRelation({ basisQuote: crlfBasis, perceivedText: 'Q71改放七号格' }, 'part', '不含换行的短片段仍按包含判断');

  // 两端多出的空格/制表/换行只按首尾空白 trim；内部换行原样保留。
  assertRelation(
    { basisQuote: `  \n${lfBasis}\t `, perceivedText: `\t${lfBasis}\n  ` },
    'whole_basis',
    '两端空白 trim 后相等，内部 LF 保留',
  );
  assertRelation(
    { basisQuote: ` ${crlfBasis}\n`, perceivedText: `\n${crlfBasis} ` },
    'whole_basis',
    '两端空白 trim 后相等，内部 CRLF 保留',
  );
});

test('P02-C10 CRLF 正文冻结后的 LF 依据可核；原始 CRLF 引文仍拒绝；真实漂移扣留且可重放', async () => {
  const firstLine = 'P01说：“X86。”';
  const crlfText = `${firstLine}\r\nP02听清了。`;
  const lfBasis = `${firstLine}\nP02听清了。`;
  const crlfBasis = `${firstLine}\r\nP02听清了。`;
  const content = 'X86';
  const perceivedText = 'X86';

  // 同一候选：片段都不含换行，字面分类同为 part；预览是否接受取决于冻结/定位规则，分类不改变它。
  assert.equal(classifyFrozen({ basisQuote: lfBasis, perceivedText }), 'part');
  assert.equal(classifyFrozen({ basisQuote: crlfBasis, perceivedText }), 'part');

  // 正文是 CRLF，冻结后按 LF 核对；LF 依据原样命中 => 计划接受，目标人拿到正内容。
  const healthy = await runProbe({ text: crlfText, basisQuote: lfBasis, content, perceivedText }, 'C10-frozen');
  assertPositiveHearing(healthy, 'C10-frozen');

  // 原文引文仍是 CRLF，不与冻结后的 LF 正文匹配 => 产品拒绝 state_basis_missing（不去改写引文）。
  const raw = await runProbe({ text: crlfText, basisQuote: crlfBasis, content, perceivedText }, 'C10-raw');
  assertRejected(raw, 'state_basis_missing', 'C10-raw');

  // 真实漂移：查询端副本在章末多一个换行，索引版本未改；来源不再已核，正内容扣留。
  const drifted = await runProbe({ text: crlfText, basisQuote: lfBasis, content, perceivedText, drift: true }, 'C10-drift');
  assert.equal(drifted.planOk, true, '计划阶段仍以同一成功结果为准');
  assert.equal(drifted.code, null, '计划成功且查询已跑时 code 为 null');
  assert.equal(drifted.returned, false, '章文副本变化后不能继续发旧正内容');
  assert.equal(drifted.sourceStatus, 'file_changed', '索引版本未改而查询端正文变了 => file_changed');
  assert.equal(drifted.withheld, 'source_unverified', '来源待核时应扣留');
  assert.equal(drifted.otherCount, 0, '漂移后 P03 仍不得读出');

  // 重跑同一正常输入必须回到 verified：漂移不写回、不残留缓存。
  const replayed = await runProbe({ text: crlfText, basisQuote: lfBasis, content, perceivedText }, 'C10-replay');
  assert.deepEqual(replayed, healthy, '每次调用新建内存工作区；漂移不写回、不残留缓存');

  logObs('P02-C10', {
    case: 'crlf-freeze-and-drift',
    lfBasisAccepted: observe(healthy),
    rawCrlfBasisRejected: observe(raw),
    drifted: observe(drifted),
    replayed: observe(replayed),
  }, {
    humanOnly: false,
    note: '正文 CRLF 冻结为 LF 后，LF 依据可核；原始 CRLF 引文不匹配而拒绝；drift 只在查询端副本章末多一个换行，索引版本未改，故 sourceStatus=file_changed 并扣留。字面分类只看片段与依据，二者都不含换行时同为 part，不参与预览接受/拒绝。',
  });
});
