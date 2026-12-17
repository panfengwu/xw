/**
 * 并行 05 · D 线（范围与失效）：仅内存的动作/所见短引用登记器。
 *
 * 只用合成编号与合成姓名；不写真实作品，不调用模型、演员、外部服务或真实会话。
 * 被测模块只从真实 `../dist/application/stage-action-evidence.js` 导入；不 import 其它
 * 分线模块，也不读盘、不写盘。所有 scope、owner、编号与行数据都是本测试现场构造的合成值。
 *
 * 覆盖：九维范围替换、不同实例同场号、跨动作偷接 sawRef、同字独立动作、重复及碰撞、
 * 过期与关闭、取回后篡改、同一合法引用再次审核、整批失败不消费、超量与输出形状。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { StageActionEvidence } from '../dist/application/stage-action-evidence.js';

const ACT_REF = /^act-[0-9a-f]{32}$/u;
const SAW_REF = /^saw-[0-9a-f]{32}$/u;

const A_TEXT = '把木牌挂回门边';
const B_TEXT = '推开木门';

const BASE_SCOPE = Object.freeze({
  workspaceKey: 'ws-p05-d-synthetic',
  projectDir: '.',
  sessionId: 'session-p05-d-1',
  projectId: 'project-p05-d-1',
  branchId: 'branch-p05-d-1',
  continuationId: 'continuation-p05-d-1',
  predecessor: Object.freeze({ chapterId: 'chapter-p05-d-1', revisionId: 'revision-p05-d-1', order: 1 }),
});

/** 固定的 32 位小写十六进制合成号；不冒充真实随机数。 */
function token(n) {
  return n.toString(16).padStart(32, '0');
}

function scopeWith(change = {}) {
  const { predecessor, ...rest } = change;
  return {
    ...BASE_SCOPE,
    ...rest,
    predecessor: { ...BASE_SCOPE.predecessor, ...(predecessor ?? {}) },
  };
}

/** 连续发号器；记录实际调用值，便于核对有界与发号失败无半套。 */
function sequence(start = 1) {
  let next = start;
  const calls = [];
  return {
    calls,
    nextId: () => {
      const value = token(next);
      next += 1;
      calls.push(value);
      return value;
    },
  };
}

/** 按脚本发号；脚本用完后返回 undefined（非法），用来模拟持续碰撞与发号失败。 */
function scripted(values) {
  let index = 0;
  const calls = [];
  return {
    calls,
    nextId: () => {
      const value = index < values.length ? values[index] : undefined;
      index += 1;
      calls.push(value);
      return value;
    },
  };
}

function rowWithoutSaw(selectedIndex = 0, actor = '甲', text = A_TEXT) {
  return { selectedIndex, actor, text, saw: [] };
}

function singleSawRow(selectedIndex = 0, actor = '甲', text = A_TEXT, holder = '丁', fragment = '木牌') {
  return { selectedIndex, actor, text, saw: [{ viewIndex: 0, holder, fragment }] };
}

function sawRow(selectedIndex, actor, holders, text = A_TEXT, fragment = '木牌') {
  return {
    selectedIndex,
    actor,
    text,
    saw: holders.map((holder, index) => ({ viewIndex: index, holder, fragment })),
  };
}

/** 两项同字动作：同一拍内同字、不同人；第一项有匿名与认源两个所见。 */
function baseRows() {
  return [
    {
      selectedIndex: 0,
      actor: '甲',
      text: A_TEXT,
      saw: [
        { viewIndex: 0, holder: '丁', fragment: '木牌挂回门边' },
        { viewIndex: 1, holder: '丙', fragment: '把木牌挂回', recognizedFrom: '甲' },
      ],
    },
    {
      selectedIndex: 1,
      actor: '乙',
      text: A_TEXT,
      saw: [
        { viewIndex: 2, holder: '丁', fragment: '木牌', recognizedFrom: '乙' },
      ],
    },
  ];
}

/** 与连续发号器从 1 起配合的 baseRows Choice 预期值。 */
function baseChoices() {
  return [
    {
      selectedIndex: 0,
      actionRef: `act-${token(1)}`,
      saw: [
        { viewIndex: 0, sawRef: `saw-${token(2)}` },
        { viewIndex: 1, sawRef: `saw-${token(3)}` },
      ],
    },
    {
      selectedIndex: 1,
      actionRef: `act-${token(4)}`,
      saw: [
        { viewIndex: 2, sawRef: `saw-${token(5)}` },
      ],
    },
  ];
}

/**
 * 生成合法 Pick：显式给出 Choice.saw 下标时只取这些所见；不传下标时取该动作全部所见。
 * 只留本人的空 sawRefs 由调用方直接写 `{ actionRef, sawRefs: [] }`，避免默认值歧义。
 */
function pick(choice, ...sawIndexes) {
  const indexes = sawIndexes.length === 0 ? choice.saw.map((_, index) => index) : sawIndexes;
  return {
    actionRef: choice.actionRef,
    sawRefs: indexes.map(index => {
      const item = choice.saw[index];
      assert.ok(item, `Choice 缺少第 ${index} 个可见项`);
      return item.sawRef;
    }),
  };
}

/** baseChoices() 全选（动作 0 两个所见、动作 1 一个所见）的预期记录。 */
function baseRecord() {
  return {
    version: 1,
    entries: [
      {
        actor: '甲',
        text: A_TEXT,
        saw: [
          { holder: '丁', fragment: '木牌挂回门边' },
          { holder: '丙', fragment: '把木牌挂回', recognizedFrom: '甲' },
        ],
      },
      {
        actor: '乙',
        text: A_TEXT,
        saw: [
          { holder: '丁', fragment: '木牌', recognizedFrom: '乙' },
        ],
      },
    ],
  };
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

function offerChoices(engine, scope, owner, rows) {
  const choices = engine.offer(scope, owner, rows);
  assert.equal(Array.isArray(choices), true, 'offer 应返回数组');
  return choices;
}

function assertChoiceShape(choice, label = 'Choice') {
  assert.deepEqual(Object.keys(choice).sort(), ['actionRef', 'saw', 'selectedIndex'], `${label}: 顶层只应有 selectedIndex/actionRef/saw`);
  assert.equal(Number.isSafeInteger(choice.selectedIndex), true, `${label}: selectedIndex 应为安全整数`);
  assert.match(choice.actionRef, ACT_REF, `${label}: actionRef 应为 act- + 32 位小写 hex`);
  assert.equal(Array.isArray(choice.saw), true, `${label}: saw 应为数组`);
  for (const item of choice.saw) {
    assert.deepEqual(Object.keys(item).sort(), ['sawRef', 'viewIndex'], `${label}: 可见项只应有 viewIndex/sawRef`);
    assert.equal(Number.isSafeInteger(item.viewIndex), true, `${label}: viewIndex 应为安全整数`);
    assert.match(item.sawRef, SAW_REF, `${label}: sawRef 应为 saw- + 32 位小写 hex`);
  }
  const serialized = JSON.stringify(choice);
  for (const marker of [
    '甲', '乙', '丙', '丁', '戊', '木牌', '木门', 'ws-p05-d', 'session-p05-d',
    'project-p05-d', 'branch-p05-d', 'continuation-p05-d', 'projectDir', 'owner', 'recognizedFrom',
  ]) {
    assert.equal(serialized.includes(marker), false, `${label}: Choice 不得泄漏 ${marker}`);
  }
}

function assertRecordShape(record, label = 'RecordV1') {
  assert.equal(Object.getPrototypeOf(record), Object.prototype, `${label}: 顶层应为普通对象`);
  assert.deepEqual(Object.keys(record).sort(), ['entries', 'version'], `${label}: 顶层只应有 version/entries`);
  assert.equal(record.version, 1, `${label}: version 固定为 1`);
  assert.equal(Array.isArray(record.entries), true, `${label}: entries 应为数组`);
  for (const entry of record.entries) {
    assert.equal(Object.getPrototypeOf(entry), Object.prototype, `${label}: entry 应为普通对象`);
    assert.deepEqual(Object.keys(entry).sort(), ['actor', 'saw', 'text'], `${label}: entry 只应有 actor/text/saw`);
    assert.equal(typeof entry.actor, 'string', `${label}: actor 应为字符串`);
    assert.equal(entry.actor.length > 0 && entry.actor.trim() === entry.actor, true, `${label}: actor 应为精确非空姓名`);
    assert.equal(typeof entry.text, 'string', `${label}: text 应为字符串`);
    assert.equal(entry.text.length > 0, true, `${label}: text 应非空`);
    assert.equal(Array.isArray(entry.saw), true, `${label}: saw 应为数组`);
    for (const seen of entry.saw) {
      assert.equal(Object.getPrototypeOf(seen), Object.prototype, `${label}: seen 应为普通对象`);
      const keys = Object.keys(seen).sort();
      assert.ok(keys.length === 2 || keys.length === 3, `${label}: seen 只应有 holder/fragment[/recognizedFrom]`);
      assert.equal(seen.holder.length > 0 && seen.holder.trim() === seen.holder, true, `${label}: holder 应为精确非空姓名`);
      assert.equal(typeof seen.fragment, 'string', `${label}: fragment 应为字符串`);
      assert.equal(seen.fragment.length > 0, true, `${label}: fragment 应非空`);
      assert.notEqual(seen.holder, entry.actor, `${label}: holder 不得是本人`);
      assert.equal(Object.hasOwn(seen, 'recognizedFrom') && (typeof seen.recognizedFrom !== 'string' || seen.recognizedFrom !== entry.actor), false,
        `${label}: 认源若存在必须严格等于 actor`);
    }
  }
  assert.deepEqual(JSON.parse(JSON.stringify(record)), record, `${label}: 应为普通 JSON 值`);
  const serialized = JSON.stringify(record);
  for (const marker of [
    'act-', 'saw-', 'selectedIndex', 'viewIndex', 'scope', 'workspaceKey', 'projectDir', 'sessionId',
    'projectId', 'branchId', 'continuationId', 'predecessor', 'owner',
  ]) {
    assert.equal(serialized.includes(marker), false, `${label}: 不得泄漏 ${marker}`);
  }
}

/* ------------------------------------------------------------------ */
/* 1. 九维范围精确核对                                                 */
/* ------------------------------------------------------------------ */

test('D1 范围九维精确核对：任一维替换、类型不符或结构缺失都整批无值', () => {
  const ids = sequence(1);
  const engine = new StageActionEvidence({ nextId: ids.nextId });
  const owner = {};
  const choices = offerChoices(engine, BASE_SCOPE, owner, baseRows());
  assert.deepEqual(choices, baseChoices(), '首次登记应返回连续合成号构成的 Choice');
  const picks = [pick(choices[0], 0), pick(choices[1], 0)];
  const expected = {
    version: 1,
    entries: [
      { actor: '甲', text: A_TEXT, saw: [{ holder: '丁', fragment: '木牌挂回门边' }] },
      { actor: '乙', text: A_TEXT, saw: [{ holder: '丁', fragment: '木牌', recognizedFrom: '乙' }] },
    ],
  };
  assert.deepEqual(engine.resolve(BASE_SCOPE, picks), expected, '原范围应解析成功');

  const variants = [
    ['workspaceKey', { workspaceKey: 'ws-p05-d-other' }],
    ['projectDir', { projectDir: 'other-project-dir' }],
    ['sessionId', { sessionId: 'session-p05-d-other' }],
    ['projectId', { projectId: 'project-p05-d-other' }],
    ['branchId', { branchId: 'branch-p05-d-other' }],
    ['continuationId', { continuationId: 'continuation-p05-d-other' }],
    ['predecessor.chapterId', { predecessor: { chapterId: 'chapter-p05-d-other' } }],
    ['predecessor.revisionId', { predecessor: { revisionId: 'revision-p05-d-other' } }],
    ['predecessor.order', { predecessor: { order: 2 } }],
  ];
  for (const [label, change] of variants) {
    assert.equal(engine.resolve(scopeWith(change), picks), undefined, `仅替换 ${label} 不应命中本场登记`);
  }
  assert.equal(engine.resolve(scopeWith({
    workspaceKey: 'ws-all-other',
    projectDir: 'all-other',
    sessionId: 'sess-all-other',
    projectId: 'proj-all-other',
    branchId: 'branch-all-other',
    continuationId: 'cont-all-other',
    predecessor: { chapterId: 'chap-all-other', revisionId: 'rev-all-other', order: 9 },
  }), picks), undefined, '九维全部不同也不得命中');

  // 类型必须严格：数字 1 不等于字符串 '1'，小数/NaN/Infinity 都不是 order。
  const badScopes = [
    ['null', null],
    ['undefined', undefined],
    ['字符串', 'scope'],
    ['数字', 1],
    ['数组', []],
    ['空对象', {}],
    ['缺 projectDir', (() => { const { projectDir: _omit, ...rest } = BASE_SCOPE; return rest; })()],
    ['projectDir 非字符串', scopeWith({ projectDir: 1 })],
    ['workspaceKey undefined', scopeWith({ workspaceKey: undefined })],
    ['sessionId null', scopeWith({ sessionId: null })],
    ['projectId 对象', scopeWith({ projectId: {} })],
    ['branchId 缺省', scopeWith({ branchId: undefined })],
    ['continuationId 数字', scopeWith({ continuationId: 0 })],
    ['predecessor 缺省', { ...BASE_SCOPE, predecessor: undefined }],
    ['predecessor 数组', { ...BASE_SCOPE, predecessor: [] }],
    ['chapterId 非字符串', scopeWith({ predecessor: { chapterId: 1 } })],
    ['revisionId undefined', scopeWith({ predecessor: { revisionId: undefined } })],
    ['order 字符串', scopeWith({ predecessor: { order: '1' } })],
    ['order 小数', scopeWith({ predecessor: { order: 1.5 } })],
    ['order NaN', scopeWith({ predecessor: { order: Number.NaN } })],
    ['order Infinity', scopeWith({ predecessor: { order: Number.POSITIVE_INFINITY } })],
  ];
  for (const [label, bad] of badScopes) {
    assert.equal(engine.resolve(bad, picks), undefined, `畸形 scope（${label}）不应解析`);
  }

  // 跨范围混批：另一范围登记的引用不能塞进本范围批次，反向同理。
  const otherScope = scopeWith({ sessionId: 'session-p05-d-other' });
  const otherChoices = offerChoices(engine, otherScope, {}, [
    { selectedIndex: 0, actor: '丙', text: B_TEXT, saw: [{ viewIndex: 0, holder: '甲', fragment: '木门' }] },
  ]);
  assert.deepEqual(otherChoices, [{
    selectedIndex: 0,
    actionRef: `act-${token(6)}`,
    saw: [{ viewIndex: 0, sawRef: `saw-${token(7)}` }],
  }], '另一范围应独立发号');
  const otherRecord = {
    version: 1,
    entries: [{ actor: '丙', text: B_TEXT, saw: [{ holder: '甲', fragment: '木门' }] }],
  };
  assert.equal(engine.resolve(BASE_SCOPE, [pick(choices[0], 0), pick(otherChoices[0])]), undefined,
    '另一范围的引用混入本范围应整批拒绝');
  assert.equal(engine.resolve(otherScope, [pick(choices[0], 0), pick(otherChoices[0])]), undefined,
    '本范围引用混入另一范围应整批拒绝');
  assert.deepEqual(engine.resolve(otherScope, [pick(otherChoices[0])]), otherRecord, '另一范围单独应解析成功');

  assert.deepEqual(engine.resolve(BASE_SCOPE, picks), expected, '多次失败尝试不得消费原引用');
});

/* ------------------------------------------------------------------ */
/* 2. 不同实例同场号                                                   */
/* ------------------------------------------------------------------ */

test('D2 不同实例同场号：登记、失效与关闭互不影响，也不共享引用表', () => {
  const owner = {};
  const rowsA = [singleSawRow(0, '甲', A_TEXT, '丁', '木牌')];
  const rowsB = [singleSawRow(0, '乙', A_TEXT, '丙', '木牌')];
  const rowsC = [singleSawRow(0, '丙', A_TEXT, '丁', '木牌')];
  const engineA = new StageActionEvidence({ nextId: sequence(1).nextId });
  const engineB = new StageActionEvidence({ nextId: sequence(1).nextId });
  const choicesA = offerChoices(engineA, BASE_SCOPE, owner, rowsA);
  const choicesB = offerChoices(engineB, BASE_SCOPE, owner, rowsB);
  const expectedChoice = [{
    selectedIndex: 0,
    actionRef: `act-${token(1)}`,
    saw: [{ viewIndex: 0, sawRef: `saw-${token(2)}` }],
  }];
  assert.deepEqual(choicesA, expectedChoice);
  assert.deepEqual(choicesB, expectedChoice, '两实例可用相同合成号与同一场范围');
  const recordA = { version: 1, entries: [{ actor: '甲', text: A_TEXT, saw: [{ holder: '丁', fragment: '木牌' }] }] };
  const recordB = { version: 1, entries: [{ actor: '乙', text: A_TEXT, saw: [{ holder: '丙', fragment: '木牌' }] }] };
  assert.deepEqual(engineA.resolve(BASE_SCOPE, [pick(choicesA[0])]), recordA);
  assert.deepEqual(engineB.resolve(BASE_SCOPE, [pick(choicesB[0])]), recordB,
    '相同引用字符串在另一实例只指向本实例登记的记录');

  // 同一 owner 对象在两个实例中各自持有：B 作废或关闭不能影响 A。
  engineB.invalidate(owner);
  assert.equal(engineB.resolve(BASE_SCOPE, [pick(choicesB[0])]), undefined, 'B 自己的 owner 已失效');
  assert.deepEqual(engineA.resolve(BASE_SCOPE, [pick(choicesA[0])]), recordA, 'B 作废同一 owner 不影响 A');
  engineB.dispose();
  assert.deepEqual(engineA.resolve(BASE_SCOPE, [pick(choicesA[0])]), recordA, 'B 关闭不影响 A');

  // 第三个实例未登记：不能解析 A 的引用；它自己登记后也不覆盖 A。
  const engineC = new StageActionEvidence({ nextId: sequence(1).nextId });
  assert.equal(engineC.resolve(BASE_SCOPE, [pick(choicesA[0])]), undefined, '未登记的实例不解析其它实例的引用');
  const choicesC = offerChoices(engineC, BASE_SCOPE, owner, rowsC);
  assert.deepEqual(choicesC, expectedChoice);
  assert.deepEqual(engineC.resolve(BASE_SCOPE, [pick(choicesC[0])]), {
    version: 1,
    entries: [{ actor: '丙', text: A_TEXT, saw: [{ holder: '丁', fragment: '木牌' }] }],
  });
  assert.deepEqual(engineA.resolve(BASE_SCOPE, [pick(choicesA[0])]), recordA, 'C 的登记不得覆盖 A');
  assert.ok(engineA.resolve(BASE_SCOPE, [pick(choicesA[0])]) !== undefined);
});

/* ------------------------------------------------------------------ */
/* 3. 跨动作偷接 sawRef                                               */
/* ------------------------------------------------------------------ */

test('D3 跨动作偷接 sawRef：只收本动作名下的所见，冒名整批无值且不消费', () => {
  const engine = new StageActionEvidence({ nextId: sequence(1).nextId });
  const owner = {};
  const choices = offerChoices(engine, BASE_SCOPE, owner, baseRows());
  const [c0, c1] = choices;
  const [s0, s1] = c0.saw.map(item => item.sawRef);
  const s2 = c1.saw[0].sawRef;
  const expected = baseRecord();
  assert.deepEqual(engine.resolve(BASE_SCOPE, [pick(c0, 0, 1), pick(c1, 0)]), expected, '各自取本动作所见应合法');

  // 第三个动作的所见，既不属于 c0 也不属于 c1。
  const thirdChoices = offerChoices(engine, BASE_SCOPE, {}, [singleSawRow(0, '丙', B_TEXT, '甲', '木门')]);
  const s3 = thirdChoices[0].saw[0].sawRef;

  const stolen = [
    ['c1 偷接 c0 的匿名所见', [{ actionRef: c1.actionRef, sawRefs: [s0] }]],
    ['c0 偷接 c1 的所见', [{ actionRef: c0.actionRef, sawRefs: [s2] }]],
    ['c0 偷接第三动作的所见', [{ actionRef: c0.actionRef, sawRefs: [s3] }]],
    ['合法 c0 后给 c1 偷接 c0 的认源所见', [pick(c0, 0), { actionRef: c1.actionRef, sawRefs: [s1] }]],
    ['合法 c0 后给 c1 偷接混合所见', [pick(c0, 0), { actionRef: c1.actionRef, sawRefs: [s2, s0] }]],
    ['两动作同批仍不得互换所见', [{ actionRef: c0.actionRef, sawRefs: [s2] }, pick(c1, 0)]],
    ['把 c0 的所见当作 c1 唯一所见', [{ actionRef: c1.actionRef, sawRefs: [s0, s1] }]],
  ];
  for (const [label, picks] of stolen) {
    assert.equal(engine.resolve(BASE_SCOPE, picks), undefined, `${label}：整批应无值`);
  }

  // 失败的整批不消费任何合法引用，动作之间也不互相作废。
  assert.deepEqual(engine.resolve(BASE_SCOPE, [pick(c0, 0, 1), pick(c1, 0)]), expected, '失败后合法整批仍可解析');
  assert.deepEqual(engine.resolve(BASE_SCOPE, [pick(c0, 1)]), {
    version: 1,
    entries: [{ actor: '甲', text: A_TEXT, saw: [{ holder: '丙', fragment: '把木牌挂回', recognizedFrom: '甲' }] }],
  });
  assert.deepEqual(engine.resolve(BASE_SCOPE, [pick(c1, 0)]), {
    version: 1,
    entries: [{ actor: '乙', text: A_TEXT, saw: [{ holder: '丁', fragment: '木牌', recognizedFrom: '乙' }] }],
  });
});

/* ------------------------------------------------------------------ */
/* 4. 同字独立动作                                                     */
/* ------------------------------------------------------------------ */

test('D4 同字独立动作：重复行与跨拍同字各发独立号，不合并、不覆盖、不按同字串接', () => {
  const engine = new StageActionEvidence({ nextId: sequence(1).nextId });
  const owner = {};
  const first = offerChoices(engine, BASE_SCOPE, owner, baseRows());
  assert.deepEqual(first, baseChoices());
  const repeatRow = singleSawRow(0, '甲', A_TEXT, '丁', '木牌');
  const second = offerChoices(engine, BASE_SCOPE, owner, [repeatRow]);
  const third = offerChoices(engine, BASE_SCOPE, owner, [repeatRow]);
  assert.deepEqual(second, [{
    selectedIndex: 0,
    actionRef: `act-${token(6)}`,
    saw: [{ viewIndex: 0, sawRef: `saw-${token(7)}` }],
  }], '同字新拍应另发新号，不覆盖旧号');
  assert.deepEqual(third, [{
    selectedIndex: 0,
    actionRef: `act-${token(8)}`,
    saw: [{ viewIndex: 0, sawRef: `saw-${token(9)}` }],
  }], '完全相同的重复行仍各自独立发号');

  const allRefs = [
    ...first.flatMap(choice => [choice.actionRef, ...choice.saw.map(item => item.sawRef)]),
    ...second.flatMap(choice => [choice.actionRef, ...choice.saw.map(item => item.sawRef)]),
    ...third.flatMap(choice => [choice.actionRef, ...choice.saw.map(item => item.sawRef)]),
  ];
  assert.equal(new Set(allRefs).size, allRefs.length, '所有动作/所见引用必须全局唯一');
  assert.equal(new Set(allRefs).size, 9);

  const oldAgentRecord = {
    version: 1,
    entries: [{
      actor: '甲',
      text: A_TEXT,
      saw: [
        { holder: '丁', fragment: '木牌挂回门边' },
        { holder: '丙', fragment: '把木牌挂回', recognizedFrom: '甲' },
      ],
    }],
  };
  const repeatRecord = { version: 1, entries: [{ actor: '甲', text: A_TEXT, saw: [{ holder: '丁', fragment: '木牌' }] }] };
  const [c0, c1] = first;
  const [c2] = second;
  const [c3] = third;
  assert.deepEqual(engine.resolve(BASE_SCOPE, [pick(c0, 0, 1)]), oldAgentRecord, '旧号仍指向旧动作');
  assert.deepEqual(engine.resolve(BASE_SCOPE, [pick(c2)]), repeatRecord, '同字新动作只解析本号');
  assert.deepEqual(engine.resolve(BASE_SCOPE, [pick(c3)]), repeatRecord);

  // 同字动作可同时明确选：条目按提交顺序保留重复发生，所见各归其号。
  assert.deepEqual(engine.resolve(BASE_SCOPE, [pick(c0, 0), pick(c2)]), {
    version: 1,
    entries: [
      { actor: '甲', text: A_TEXT, saw: [{ holder: '丁', fragment: '木牌挂回门边' }] },
      { actor: '甲', text: A_TEXT, saw: [{ holder: '丁', fragment: '木牌' }] },
    ],
  });
  assert.deepEqual(engine.resolve(BASE_SCOPE, [pick(c2), pick(c0, 0)]), {
    version: 1,
    entries: [
      { actor: '甲', text: A_TEXT, saw: [{ holder: '丁', fragment: '木牌' }] },
      { actor: '甲', text: A_TEXT, saw: [{ holder: '丁', fragment: '木牌挂回门边' }] },
    ],
  }, '条目顺序按主笔提交的引用列表，不按序号或故事时间重排');

  // 同字不同人也独立：c0（甲）与 c1（乙）同文同拍。
  assert.deepEqual(engine.resolve(BASE_SCOPE, [pick(c1), pick(c0, 1)]), {
    version: 1,
    entries: [
      { actor: '乙', text: A_TEXT, saw: [{ holder: '丁', fragment: '木牌', recognizedFrom: '乙' }] },
      { actor: '甲', text: A_TEXT, saw: [{ holder: '丙', fragment: '把木牌挂回', recognizedFrom: '甲' }] },
    ],
  });

  // 同字之间不能互相串接所见。
  assert.equal(engine.resolve(BASE_SCOPE, [{ actionRef: c0.actionRef, sawRefs: [c2.saw[0].sawRef] }]), undefined,
    '旧同字动作不得偷接新同字动作的所见');
  assert.equal(engine.resolve(BASE_SCOPE, [{ actionRef: c2.actionRef, sawRefs: [c0.saw[0].sawRef] }]), undefined,
    '新同字动作不得偷接旧同字动作的所见');
  assert.deepEqual(engine.resolve(BASE_SCOPE, [pick(c0, 0, 1)]), oldAgentRecord, '失败后旧号仍可用');
  assert.deepEqual(engine.resolve(BASE_SCOPE, [pick(c2)]), repeatRecord, '失败后新号仍可用');
});

/* ------------------------------------------------------------------ */
/* 5. 重复及碰撞                                                       */
/* ------------------------------------------------------------------ */

test('D5 重复及碰撞：非法号重试、旧号碰撞换新、有界失败无半套、重复取舍整批拒绝', () => {
  const T1 = token(1);
  const T2 = token(2);
  const T3 = token(3);
  const T4 = token(4);
  const T5 = token(5);

  // 5.1 生成器先给畸形/重复号，再给合格新号：应重试并只用干净号。
  {
    const ids = scripted([null, 'deadbeef', 'A'.repeat(32), T1, T1, T2]);
    const engine = new StageActionEvidence({ nextId: ids.nextId });
    const choices = offerChoices(engine, BASE_SCOPE, {}, [singleSawRow(0, '甲', A_TEXT, '丁', '木牌')]);
    assert.deepEqual(choices, [{
      selectedIndex: 0,
      actionRef: `act-${T1}`,
      saw: [{ viewIndex: 0, sawRef: `saw-${T2}` }],
    }], '应跳过 null/短串/大写和重复号，最终只用合法新号');
    assert.equal(ids.calls.length, 6, '四次取号得到动作号，再碰撞一次、重试一次得到所见号');
    assert.match(choices[0].actionRef, ACT_REF);
    assert.match(choices[0].saw[0].sawRef, SAW_REF);
  }

  // 5.2 已发放的号再次出现时不得覆盖旧号：换新号。
  {
    const ids = scripted([T1, T2, T1, T2, T3, T4]);
    const engine = new StageActionEvidence({ nextId: ids.nextId });
    const firstChoices = offerChoices(engine, BASE_SCOPE, {}, [singleSawRow(0, '甲', A_TEXT, '丁', '木牌')]);
    assert.deepEqual(firstChoices, [{
      selectedIndex: 0,
      actionRef: `act-${T1}`,
      saw: [{ viewIndex: 0, sawRef: `saw-${T2}` }],
    }]);
    const secondChoices = offerChoices(engine, BASE_SCOPE, {}, [singleSawRow(0, '乙', B_TEXT, '甲', '木门')]);
    assert.deepEqual(secondChoices, [{
      selectedIndex: 0,
      actionRef: `act-${T3}`,
      saw: [{ viewIndex: 0, sawRef: `saw-${T4}` }],
    }], '旧号碰撞后应换新号，不能覆盖旧号');
    assert.equal(ids.calls.length, 6);
    assert.deepEqual(engine.resolve(BASE_SCOPE, [{ actionRef: `act-${T1}`, sawRefs: [`saw-${T2}`] }]), {
      version: 1,
      entries: [{ actor: '甲', text: A_TEXT, saw: [{ holder: '丁', fragment: '木牌' }] }],
    }, '旧号仍指向旧动作，未被改接');
    assert.deepEqual(engine.resolve(BASE_SCOPE, [{ actionRef: `act-${T3}`, sawRefs: [`saw-${T4}`] }]), {
      version: 1,
      entries: [{ actor: '乙', text: B_TEXT, saw: [{ holder: '甲', fragment: '木门' }] }],
    });
    assert.equal(engine.resolve(BASE_SCOPE, [{ actionRef: `act-${T1}`, sawRefs: [`saw-${T4}`] }]), undefined);
  }

  // 5.3 一批中途发号失败：整批不登记，先发到的暂存号也不产生半套引用。
  {
    const ids = scripted([T1, T2, T3, T4, T5, T5]);
    const engine = new StageActionEvidence({ nextId: ids.nextId });
    const oldChoices = offerChoices(engine, BASE_SCOPE, {}, [singleSawRow(0, '甲', A_TEXT, '丁', '木牌')]);
    assert.deepEqual(oldChoices, [{
      selectedIndex: 0,
      actionRef: `act-${T1}`,
      saw: [{ viewIndex: 0, sawRef: `saw-${T2}` }],
    }]);
    const failed = engine.offer(BASE_SCOPE, {}, [
      singleSawRow(0, '乙', B_TEXT, '甲', '木门'),
      singleSawRow(1, '丙', A_TEXT, '丁', '木牌'),
    ]);
    assert.deepEqual(failed, [], '第二个动作的所见号持续撞号时应整批失败');
    assert.equal(ids.calls.length, 13, '前四项成功，第五项被暂存，第六项起碰撞/空脚本共 8 次有界尝试');
    assert.equal(engine.resolve(BASE_SCOPE, [
      { actionRef: `act-${T3}`, sawRefs: [`saw-${T4}`] },
    ]), undefined, '失败批中先发出的 act-T3/saw-T4 不能半套可解析');
    assert.equal(engine.resolve(BASE_SCOPE, [{ actionRef: `act-${T5}`, sawRefs: [`saw-${T5}`] }]), undefined);
    assert.deepEqual(engine.resolve(BASE_SCOPE, [{ actionRef: `act-${T1}`, sawRefs: [`saw-${T2}`] }]), {
      version: 1,
      entries: [{ actor: '甲', text: A_TEXT, saw: [{ holder: '丁', fragment: '木牌' }] }],
    }, '失败批不影响旧登记');
  }

  // 5.4 nextId 抛异常：有界尝试后整批失败，不向上抛，不留半套。
  {
    let throws = 0;
    const engine = new StageActionEvidence({ nextId: () => { throws += 1; throw new Error('合成发号失败'); } });
    assert.deepEqual(engine.offer(BASE_SCOPE, {}, [singleSawRow(0, '甲', A_TEXT, '丁', '木牌')]), []);
    assert.equal(throws, 8, 'nextId 异常应计入有界尝试，达到上限即失败');
    assert.equal(engine.resolve(BASE_SCOPE, [{ actionRef: `act-${T1}`, sawRefs: [] }]), undefined);
  }

  // 5.5 有界尝试边界：前 7 次非法仍可成功；第 8 次才遇到非法则失败（上限 8 次）。
  {
    const invalid = ['', 'a'.repeat(31), 'a'.repeat(33), 'A'.repeat(32), 'g'.repeat(32), `act-${'a'.repeat(32)}`, 123];
    const okIds = scripted([...invalid, token(42)]);
    const okEngine = new StageActionEvidence({ nextId: okIds.nextId });
    const okChoices = offerChoices(okEngine, BASE_SCOPE, {}, [rowWithoutSaw(0, '甲', A_TEXT)]);
    assert.deepEqual(okChoices, [{
      selectedIndex: 0,
      actionRef: `act-${token(42)}`,
      saw: [],
    }], '第 8 次尝试拿到合法号时应成功');
    assert.equal(okIds.calls.length, 8);

    const badIds = scripted([...invalid, null, token(43)]);
    const badEngine = new StageActionEvidence({ nextId: badIds.nextId });
    assert.deepEqual(badEngine.offer(BASE_SCOPE, {}, [rowWithoutSaw(0, '甲', A_TEXT)]), []);
    assert.equal(badIds.calls.length, 8, '8 次尝试都未拿到合法号时应停止，不去取第 9 个号');
    assert.equal(badEngine.resolve(BASE_SCOPE, [{ actionRef: `act-${token(43)}`, sawRefs: [] }]), undefined);

    // 32 位 hex 后多一个 \n 也绝不是合法新号：必须整批拒收该候选并继续重试。
    const newlineCandidate = `${token(7)}\n`;
    assert.equal(newlineCandidate.length, 33, '夹具前提：该候选比合法号多一个换行');
    const newlineIds = scripted([...invalid.slice(0, 6), newlineCandidate, token(42)]);
    const newlineEngine = new StageActionEvidence({ nextId: newlineIds.nextId });
    const newlineChoices = offerChoices(newlineEngine, BASE_SCOPE, {}, [rowWithoutSaw(0, '甲', A_TEXT)]);
    assert.deepEqual(newlineChoices, [{
      selectedIndex: 0,
      actionRef: `act-${token(42)}`,
      saw: [],
    }], '带末尾换行的 32 位 hex 必须当作非法号重试，不能用于 act-/saw- 引用');
    assert.equal(newlineIds.calls.length, 8, '跳过 7 个非法号后，第 8 次才取到合法号');
    assert.equal(newlineChoices[0].actionRef.includes('\n'), false);
  }

  // 5.6 重复取舍：重复动作引用、重复所见引用都整批无值，且不消费。
  {
    const engine = new StageActionEvidence({ nextId: sequence(1).nextId });
    const choices = offerChoices(engine, BASE_SCOPE, {}, baseRows());
    const [c0, c1] = choices;
    const s0 = c0.saw[0].sawRef;
    const s1 = c0.saw[1].sawRef;
    const s2 = c1.saw[0].sawRef;
    const bad = [
      ['重复 actionRef', [pick(c0, 0), pick(c0, 1)]],
      ['重复 actionRef 完全同项', [{ actionRef: c0.actionRef, sawRefs: [s0] }, { actionRef: c0.actionRef, sawRefs: [s0] }]],
      ['同一项内重复 sawRef', [{ actionRef: c0.actionRef, sawRefs: [s0, s0] }]],
      ['同一项内重复且混入别的所见', [{ actionRef: c0.actionRef, sawRefs: [s0, s1, s0] }]],
      ['跨动作重复所见', [{ actionRef: c0.actionRef, sawRefs: [s0] }, { actionRef: c1.actionRef, sawRefs: [s0] }]],
      ['重复动作夹在中间', [pick(c1, 0), pick(c0, 0), pick(c1, 0)]],
    ];
    for (const [label, picks] of bad) {
      assert.equal(engine.resolve(BASE_SCOPE, picks), undefined, `${label}：整批应无值`);
    }
    assert.deepEqual(engine.resolve(BASE_SCOPE, [pick(c0, 0, 1), pick(c1, 0)]), baseRecord(), '重复失败不得消费合法引用');
    assert.equal(engine.resolve(BASE_SCOPE, [{ actionRef: c0.actionRef, sawRefs: [s2] }]), undefined);
  }
});

/* ------------------------------------------------------------------ */
/* 6. 过期与关闭                                                       */
/* ------------------------------------------------------------------ */

test('D6 过期与关闭：按 owner 对象身份失效、多场同任务可合并、旧号不复用、dispose 关闭实例', () => {
  const engine = new StageActionEvidence({ nextId: sequence(1).nextId });
  const ownerA = { label: '场A' };
  const ownerB = { label: '场B' };
  const choicesA = offerChoices(engine, BASE_SCOPE, ownerA, baseRows());
  const choicesB = offerChoices(engine, BASE_SCOPE, ownerB, [singleSawRow(0, '丙', B_TEXT, '甲', '木门')]);
  assert.deepEqual(choicesA, baseChoices());
  assert.deepEqual(choicesB, [{
    selectedIndex: 0,
    actionRef: `act-${token(6)}`,
    saw: [{ viewIndex: 0, sawRef: `saw-${token(7)}` }],
  }]);
  const [cA0] = choicesA;
  const [cB0] = choicesB;

  // 同任务不同场（不同 owner、同一 9 维范围）可在一张记录里明确合选。
  assert.deepEqual(engine.resolve(BASE_SCOPE, [pick(cA0, 0), pick(cB0)]), {
    version: 1,
    entries: [
      { actor: '甲', text: A_TEXT, saw: [{ holder: '丁', fragment: '木牌挂回门边' }] },
      { actor: '丙', text: B_TEXT, saw: [{ holder: '甲', fragment: '木门' }] },
    ],
  }, '同任务不同场的有效引用可合并');
  const committed = engine.resolve(BASE_SCOPE, [pick(cA0, 1), pick(cB0)]);
  const snapshot = JSON.stringify(committed);
  assert.deepEqual(committed, {
    version: 1,
    entries: [
      { actor: '甲', text: A_TEXT, saw: [{ holder: '丙', fragment: '把木牌挂回', recognizedFrom: '甲' }] },
      { actor: '丙', text: B_TEXT, saw: [{ holder: '甲', fragment: '木门' }] },
    ],
  });

  // 只按对象身份：结构相同的另一个 owner 对象不能作废 B。
  engine.invalidate({ label: '场B' });
  assert.deepEqual(engine.resolve(BASE_SCOPE, [pick(cB0)]), {
    version: 1,
    entries: [{ actor: '丙', text: B_TEXT, saw: [{ holder: '甲', fragment: '木门' }] }],
  }, '结构相同的别的对象不得按内容误作废');

  engine.invalidate(ownerA);
  assert.equal(engine.resolve(BASE_SCOPE, [pick(cA0, 0)]), undefined, 'A 场全部引用应失效');
  assert.equal(engine.resolve(BASE_SCOPE, [pick(cA0, 0), pick(cB0)]), undefined, '失效引用混入整批应拒绝');
  assert.deepEqual(engine.resolve(BASE_SCOPE, [pick(cB0)]), {
    version: 1,
    entries: [{ actor: '丙', text: B_TEXT, saw: [{ holder: '甲', fragment: '木门' }] }],
  }, 'A 场失效不得影响 B 场');
  assert.equal(JSON.stringify(committed), snapshot, '失效只清未持久引用，不改写已取回记录');
  assert.deepEqual(committed, JSON.parse(snapshot));

  // 重复失效、未知 owner、非对象参数都是安全空操作。
  engine.invalidate(ownerA);
  engine.invalidate({});
  engine.invalidate(null);
  engine.invalidate('ownerA');
  assert.deepEqual(engine.resolve(BASE_SCOPE, [pick(cB0)]), {
    version: 1,
    entries: [{ actor: '丙', text: B_TEXT, saw: [{ holder: '甲', fragment: '木门' }] }],
  }, '重复/空失效不得影响其它 owner');

  // invalidate 只清已有引用：同一 owner 可再登记，但必须另发新号；旧引用不恢复、不改接。
  const reOffer = offerChoices(engine, BASE_SCOPE, ownerA, [singleSawRow(0, '丁', B_TEXT, '乙', '木门')]);
  assert.deepEqual(reOffer, [{
    selectedIndex: 0,
    actionRef: `act-${token(8)}`,
    saw: [{ viewIndex: 0, sawRef: `saw-${token(9)}` }],
  }], '失效后再登记应另发新号，不得复用旧号');
  assert.equal(engine.resolve(BASE_SCOPE, [pick(cA0, 0)]), undefined, '重新登记后旧引用仍失效');
  assert.equal(engine.resolve(BASE_SCOPE, [{ actionRef: cA0.actionRef, sawRefs: [] }]), undefined, '旧动作号不得复接');
  assert.equal(engine.resolve(BASE_SCOPE, [{ actionRef: reOffer[0].actionRef, sawRefs: [cA0.saw[0].sawRef] }]), undefined,
    '旧所见号不得改接到新动作');
  assert.deepEqual(engine.resolve(BASE_SCOPE, [pick(reOffer[0])]), {
    version: 1,
    entries: [{ actor: '丁', text: B_TEXT, saw: [{ holder: '乙', fragment: '木门' }] }],
  }, '新登记另发新号后可正常解析');
  engine.invalidate(ownerA);
  assert.equal(engine.resolve(BASE_SCOPE, [pick(reOffer[0])]), undefined, '再次失效清掉新引用');
  assert.deepEqual(engine.resolve(BASE_SCOPE, [pick(cB0)]), {
    version: 1,
    entries: [{ actor: '丙', text: B_TEXT, saw: [{ holder: '甲', fragment: '木门' }] }],
  }, '再次失效仍不影响 B');

  // 旧号不复用、不改接：新 offer 的生成器先吐出旧号，必须换新号；旧引用仍不可解析。
  {
    const tOldAct = token(21);
    const tOldSaw = token(22);
    const tNewAct = token(23);
    const tNewSaw = token(24);
    const ids = scripted([tOldAct, tOldSaw, tOldAct, tOldAct, tNewAct, tNewSaw]);
    const e2 = new StageActionEvidence({ nextId: ids.nextId });
    const oldOwner = {};
    const oldChoices = offerChoices(e2, BASE_SCOPE, oldOwner, [singleSawRow(0, '甲', A_TEXT, '丁', '木牌')]);
    assert.deepEqual(oldChoices, [{
      selectedIndex: 0,
      actionRef: `act-${tOldAct}`,
      saw: [{ viewIndex: 0, sawRef: `saw-${tOldSaw}` }],
    }]);
    e2.invalidate(oldOwner);
    assert.equal(e2.resolve(BASE_SCOPE, [{ actionRef: `act-${tOldAct}`, sawRefs: [`saw-${tOldSaw}`] }]), undefined);
    const newChoices = offerChoices(e2, BASE_SCOPE, oldOwner, [singleSawRow(0, '乙', B_TEXT, '甲', '木门')]);
    assert.deepEqual(newChoices, [{
      selectedIndex: 0,
      actionRef: `act-${tNewAct}`,
      saw: [{ viewIndex: 0, sawRef: `saw-${tNewSaw}` }],
    }], '生成器吐出的旧号应视为碰撞并换新号，不得改接旧号');
    assert.equal(ids.calls.length, 6);
    assert.equal(e2.resolve(BASE_SCOPE, [{ actionRef: `act-${tOldAct}`, sawRefs: [] }]), undefined, '旧动作号不得改接新动作');
    assert.equal(e2.resolve(BASE_SCOPE, [{ actionRef: `act-${tNewAct}`, sawRefs: [`saw-${tOldSaw}`] }]), undefined, '旧所见号不得改接新动作');
    assert.deepEqual(e2.resolve(BASE_SCOPE, [{ actionRef: `act-${tNewAct}`, sawRefs: [`saw-${tNewSaw}`] }]), {
      version: 1,
      entries: [{ actor: '乙', text: B_TEXT, saw: [{ holder: '甲', fragment: '木门' }] }],
    });

    // dispose 关闭本实例：之后一律无值、不再登记；已取回记录不受影响。
    const beforeDispose = e2.resolve(BASE_SCOPE, [{ actionRef: `act-${tNewAct}`, sawRefs: [`saw-${tNewSaw}`] }]);
    const beforeDisposeJson = JSON.stringify(beforeDispose);
    e2.dispose();
    assert.equal(e2.resolve(BASE_SCOPE, [{ actionRef: `act-${tNewAct}`, sawRefs: [] }]), undefined, '关闭后不再解析');
    assert.deepEqual(offerChoices(e2, BASE_SCOPE, { fresh: true }, [singleSawRow(0, '丁', B_TEXT, '乙', '木门')]), [], '关闭后不再登记');
    e2.dispose();
    e2.invalidate(oldOwner);
    assert.equal(JSON.stringify(beforeDispose), beforeDisposeJson, 'dispose 不改写已取回记录');
  }

  engine.dispose();
  assert.equal(engine.resolve(BASE_SCOPE, [pick(cB0)]), undefined, '关闭后 B 场引用也不再解析');
  assert.deepEqual(offerChoices(engine, BASE_SCOPE, { another: true }, [singleSawRow(0, '丁', B_TEXT, '乙', '木门')]), []);
});

/* ------------------------------------------------------------------ */
/* 7. 取回后篡改                                                       */
/* ------------------------------------------------------------------ */

test('D7 取回后篡改：输入、scope、Choice、picks 与返回记录互不污染', () => {
  const engine = new StageActionEvidence({ nextId: sequence(1).nextId });
  const owner = {};
  const scope = scopeWith({});
  const rows = baseRows();
  const choices = offerChoices(engine, scope, owner, rows);
  const refs = {
    a: choices[0].actionRef,
    s0: choices[0].saw[0].sawRef,
    s1: choices[0].saw[1].sawRef,
    b: choices[1].actionRef,
    s2: choices[1].saw[0].sawRef,
  };

  // offer 之后篡改 scope、行与所见对象；不得影响已登记值。
  scope.workspaceKey = 'ws-tampered';
  scope.predecessor.order = 99;
  scope.extra = 'should-not-leak';
  rows[0].actor = '篡改者';
  rows[0].text = '篡改动作';
  rows[0].saw[0].holder = '篡改者';
  rows[0].saw[0].fragment = '篡改片段';
  rows[0].saw[0].recognizedFrom = '甲';
  rows[0].saw[1].recognizedFrom = '篡改者';
  delete rows[1].saw[0].recognizedFrom;
  rows[1].saw.push({ viewIndex: 7, holder: '戊', fragment: '木牌' });
  rows.push({ selectedIndex: 9, actor: '戊', text: '篡改动作', saw: [] });

  // offer 之后篡改返回值，也不能改变引擎里已保存的引用。
  choices[0].selectedIndex = 99;
  choices[0].actionRef = 'act-tampered';
  choices[0].saw[0].sawRef = 'saw-tampered';
  choices[0].saw.push({ viewIndex: 9, sawRef: 'saw-tampered-2' });

  const originalPicks = [
    { actionRef: refs.a, sawRefs: [refs.s0, refs.s1] },
    { actionRef: refs.b, sawRefs: [refs.s2] },
  ];
  const expected = baseRecord();
  const record1 = engine.resolve(BASE_SCOPE, originalPicks);
  assert.deepEqual(record1, expected, 'offer 后篡改输入、scope 或 Choice 不得影响已登记值');
  assert.equal(Object.hasOwn(record1.entries[0].saw[0], 'recognizedFrom'), false,
    '匿名所见在 offer 后被补 recognizedFrom，也不得出现在记录中');
  assert.equal(record1.entries[1].saw[0].recognizedFrom, '乙', '删掉输入上的认源不得影响已保存的认源');
  assert.equal(engine.resolve(scope, originalPicks), undefined, '被篡改的 scope 不再匹配');
  assert.equal(engine.resolve(BASE_SCOPE, [{ actionRef: 'act-tampered', sawRefs: ['saw-tampered'] }]), undefined,
    '被篡改的 Choice 引用不能解析');

  // 两次解析互不共享对象；篡改第一次的记录不影响第二次或后续解析。
  const record2 = engine.resolve(BASE_SCOPE, originalPicks);
  assert.deepEqual(record2, expected);
  assert.notEqual(record1, record2);
  assert.notEqual(record1.entries, record2.entries);
  assert.notEqual(record1.entries[0], record2.entries[0]);
  assert.notEqual(record1.entries[0].saw, record2.entries[0].saw);
  assert.notEqual(record1.entries[0].saw[0], record2.entries[0].saw[0]);
  record1.version = 2;
  record1.entries[0].actor = '篡改';
  record1.entries[0].text = '篡改';
  record1.entries[0].saw[0].fragment = '篡改';
  record1.entries[0].saw.push({ holder: '戊', fragment: '木牌' });
  record1.entries.push({ actor: '戊', text: '篡改', saw: [] });
  assert.deepEqual(record2, expected, '第一次取回记录的篡改不得影响第二次结果');
  assert.deepEqual(engine.resolve(BASE_SCOPE, originalPicks), expected, '篡改返回记录不得影响引擎或后续解析');

  // 篡改 picks 本身：已取回的记录不受影响；下一次用坏 picks 整批无值，用新 picks 仍可解析。
  const mutablePicks = [{ actionRef: refs.a, sawRefs: [refs.s0] }];
  assert.deepEqual(engine.resolve(BASE_SCOPE, mutablePicks), {
    version: 1,
    entries: [{ actor: '甲', text: A_TEXT, saw: [{ holder: '丁', fragment: '木牌挂回门边' }] }],
  });
  mutablePicks[0].sawRefs[0] = 'saw-tampered';
  mutablePicks[0].actionRef = 'act-tampered';
  mutablePicks.push({ actionRef: refs.b, sawRefs: [refs.s2] });
  assert.equal(engine.resolve(BASE_SCOPE, mutablePicks), undefined);
  assert.deepEqual(engine.resolve(BASE_SCOPE, originalPicks), expected, '篡改 picks 后旧引用仍可用');

  // 冻结输入也应可读、可解析，不要求调用方给可变对象。
  const frozenScope = deepFreeze(scopeWith({ sessionId: 'session-p05-d-frozen' }));
  const frozenRows = deepFreeze([singleSawRow(0, '丙', B_TEXT, '甲', '木门')]);
  const frozenChoices = offerChoices(engine, frozenScope, {}, frozenRows);
  assert.deepEqual(frozenChoices, [{
    selectedIndex: 0,
    actionRef: `act-${token(6)}`,
    saw: [{ viewIndex: 0, sawRef: `saw-${token(7)}` }],
  }]);
  const frozenPicks = deepFreeze([{ actionRef: frozenChoices[0].actionRef, sawRefs: [frozenChoices[0].saw[0].sawRef] }]);
  assert.deepEqual(engine.resolve(frozenScope, frozenPicks), {
    version: 1,
    entries: [{ actor: '丙', text: B_TEXT, saw: [{ holder: '甲', fragment: '木门' }] }],
  }, '冻结的 scope 与 picks 应正常解析');
  assert.deepEqual(engine.resolve(BASE_SCOPE, originalPicks), expected, '冻结操作不影响旧引用');
});

/* ------------------------------------------------------------------ */
/* 8. 同一合法引用再次审核                                             */
/* ------------------------------------------------------------------ */

test('D8 同一合法引用再次审核：不消费、可反复解析、多稿只认显式取舍不自动继承', () => {
  const engine = new StageActionEvidence({ nextId: sequence(1).nextId });
  const owner = {};
  const choices = offerChoices(engine, BASE_SCOPE, owner, baseRows());
  const [c0, c1] = choices;
  const picksA = [pick(c0, 1)];
  const picksB = [pick(c1, 0)];
  const expectedA = {
    version: 1,
    entries: [{ actor: '甲', text: A_TEXT, saw: [{ holder: '丙', fragment: '把木牌挂回', recognizedFrom: '甲' }] }],
  };
  const expectedB = {
    version: 1,
    entries: [{ actor: '乙', text: A_TEXT, saw: [{ holder: '丁', fragment: '木牌', recognizedFrom: '乙' }] }],
  };

  // 同一合法引用连续多次送审都应有效；每次返回新对象。
  for (let round = 1; round <= 3; round += 1) {
    const result = engine.resolve(BASE_SCOPE, picksA);
    assert.deepEqual(result, expectedA, `同一引用第 ${round} 次审核仍有效`);
    assert.notEqual(result, expectedA);
  }
  assert.deepEqual(engine.resolve(BASE_SCOPE, picksB), expectedB, '切换到另一合法引用仍有效');
  assert.deepEqual(engine.resolve(BASE_SCOPE, picksA), expectedA, '回头再审 A 仍有效，未消费');

  // 显式全选后，单独再审任一项都只含该项，不自动继承另一项。
  assert.deepEqual(engine.resolve(BASE_SCOPE, [...picksB, ...picksA]), {
    version: 1,
    entries: [expectedB.entries[0], expectedA.entries[0]],
  }, '同时选择时按提交顺序均保留');
  assert.deepEqual(engine.resolve(BASE_SCOPE, picksA), expectedA, '只选 A 时不得自动继承 B');
  assert.deepEqual(engine.resolve(BASE_SCOPE, picksB), expectedB, '只选 B 时不得自动继承 A');

  // 两次审核之间改变所见子集，也各自独立。
  assert.deepEqual(engine.resolve(BASE_SCOPE, [pick(c0, 0, 1)]), {
    version: 1,
    entries: [{
      actor: '甲',
      text: A_TEXT,
      saw: [
        { holder: '丁', fragment: '木牌挂回门边' },
        { holder: '丙', fragment: '把木牌挂回', recognizedFrom: '甲' },
      ],
    }],
  }, '同一动作取全两个所见应合法');
  assert.deepEqual(engine.resolve(BASE_SCOPE, [pick(c0, 0)]), {
    version: 1,
    entries: [{ actor: '甲', text: A_TEXT, saw: [{ holder: '丁', fragment: '木牌挂回门边' }] }],
  }, '同一动作改选所见子集后仍按本次提交解析');
  assert.deepEqual(engine.resolve(BASE_SCOPE, [pick(c0, 0, 1)]), {
    version: 1,
    entries: [{
      actor: '甲',
      text: A_TEXT,
      saw: [
        { holder: '丁', fragment: '木牌挂回门边' },
        { holder: '丙', fragment: '把木牌挂回', recognizedFrom: '甲' },
      ],
    }],
  }, '先前取回过的记录不因后一次子集选择而改变');

  // 取回记录与后续失效互不牵连；失效后新旧审核都拒绝。
  const held = engine.resolve(BASE_SCOPE, picksA);
  const heldJson = JSON.stringify(held);
  engine.invalidate(owner);
  assert.equal(engine.resolve(BASE_SCOPE, picksA), undefined);
  assert.equal(engine.resolve(BASE_SCOPE, picksB), undefined);
  assert.equal(JSON.stringify(held), heldJson, '失效不改写已取回记录');
});

/* ------------------------------------------------------------------ */
/* 9. 整批失败不消费与无效引用同形                                     */
/* ------------------------------------------------------------------ */

test('D9 整批失败不消费：坏结构、坏类型、错组、过期与未知引用同形返回 undefined', () => {
  const engine = new StageActionEvidence({ nextId: sequence(1).nextId });
  const choices = offerChoices(engine, BASE_SCOPE, {}, baseRows());
  const [c0, c1] = choices;
  const s0 = c0.saw[0].sawRef;
  const s1 = c0.saw[1].sawRef;
  const s2 = c1.saw[0].sawRef;

  const badPicks = [
    ['空数组', []],
    ['null', null],
    ['undefined', undefined],
    ['字符串', 'picks'],
    ['对象', {}],
    ['picks 稀疏数组', (() => { const a = [pick(c0, 0)]; a.length = 2; return a; })()],
    ['picks 数组夹带属性', (() => { const a = [pick(c0, 0)]; a.extra = true; return a; })()],
    ['pick 为 null', [null]],
    ['pick 为数组', [[]]],
    ['pick 为字符串', ['pick']],
    ['pick 为数字', [1]],
    ['缺 actionRef', [{ sawRefs: [] }]],
    ['缺 sawRefs', [{ actionRef: c0.actionRef }]],
    ['多一个 text 字段', [{ actionRef: c0.actionRef, sawRefs: [], text: A_TEXT }]],
    ['夹带身份字段', [{ actionRef: c0.actionRef, sawRefs: [], actor: '甲' }]],
    ['夹带序号字段', [{ actionRef: c0.actionRef, sawRefs: [], selectedIndex: 0 }]],
    ['夹带确认/哈希字段', [{ actionRef: c0.actionRef, sawRefs: [], confirm: true, hash: 'x' }]],
    ['actionRef 非字符串', [{ actionRef: 0, sawRefs: [] }]],
    ['actionRef 为 null', [{ actionRef: null, sawRefs: [] }]],
    ['sawRefs 非数组', [{ actionRef: c0.actionRef, sawRefs: 'saw' }]],
    ['sawRefs 为对象', [{ actionRef: c0.actionRef, sawRefs: {} }]],
    ['sawRefs 稀疏数组', [{ actionRef: c0.actionRef, sawRefs: (() => { const a = [s0]; a.length = 2; return a; })() }]],
    ['sawRefs 数组夹带属性', [{ actionRef: c0.actionRef, sawRefs: Object.assign([s0], { extra: 1 }) }]],
    ['sawRefs 元素非字符串', [{ actionRef: c0.actionRef, sawRefs: [1] }]],
    ['sawRefs 元素 null', [{ actionRef: c0.actionRef, sawRefs: [null] }]],
    ['未知 actionRef', [{ actionRef: `act-${token(999)}`, sawRefs: [] }]],
    ['篡改 actionRef', [{ actionRef: `${c0.actionRef}0`, sawRefs: [] }]],
    ['把 sawRef 当 actionRef', [{ actionRef: s0, sawRefs: [] }]],
    ['未知 sawRef', [{ actionRef: c0.actionRef, sawRefs: [`saw-${token(998)}`] }]],
    ['把 actionRef 当 sawRef', [{ actionRef: c0.actionRef, sawRefs: [c0.actionRef] }]],
    ['错组：c0 偷 c1 所见', [{ actionRef: c0.actionRef, sawRefs: [s2] }]],
    ['错组：c1 偷 c0 所见', [{ actionRef: c1.actionRef, sawRefs: [s0] }]],
    ['合法前项后接坏所见', [pick(c0, 0), { actionRef: c1.actionRef, sawRefs: [s0] }]],
    ['坏前项后接合法项', [{ actionRef: c1.actionRef, sawRefs: [s0] }, pick(c0, 0)]],
    ['合法项后接未知动作', [pick(c0, 0), { actionRef: `act-${token(997)}`, sawRefs: [] }]],
    ['sawRefs 含 null', [{ actionRef: c0.actionRef, sawRefs: [s0, null] }]],
    ['sawRefs 含对象', [{ actionRef: c0.actionRef, sawRefs: [{}] }]],
  ];
  for (const [label, picks] of badPicks) {
    assert.strictEqual(engine.resolve(BASE_SCOPE, picks), undefined, `${label}：应返回 undefined`);
  }

  // 过期引用与未知/错组引用对外完全同形：都是 undefined，不透露存在或失效原因。
  const expiredEngine = new StageActionEvidence({ nextId: sequence(1).nextId });
  const expiredOwner = {};
  const expiredChoices = offerChoices(expiredEngine, BASE_SCOPE, expiredOwner, [singleSawRow(0, '甲', A_TEXT, '丁', '木牌')]);
  expiredEngine.invalidate(expiredOwner);
  const expiredResult = expiredEngine.resolve(BASE_SCOPE, [pick(expiredChoices[0])]);
  const unknownResult = engine.resolve(BASE_SCOPE, [{ actionRef: `act-${token(996)}`, sawRefs: [] }]);
  const wrongGroupResult = engine.resolve(BASE_SCOPE, [{ actionRef: c0.actionRef, sawRefs: [s2] }]);
  assert.strictEqual(expiredResult, undefined);
  assert.strictEqual(unknownResult, undefined);
  assert.strictEqual(wrongGroupResult, undefined);
  assert.equal(expiredResult === unknownResult && unknownResult === wrongGroupResult, true, '无效引用不得以返回值区分谁存在或谁已失效');

  // 范围不符与畸形 scope 同样整批无值。
  assert.strictEqual(engine.resolve(scopeWith({ branchId: 'branch-p05-d-other' }), [pick(c0, 0)]), undefined);
  assert.strictEqual(engine.resolve(null, [pick(c0, 0)]), undefined);
  assert.strictEqual(engine.resolve(scopeWith({ predecessor: { order: 2 } }), [pick(c0, 0)]), undefined);

  // 所有失败尝试之后，合法引用仍完整可用；失败整批不消费、不作废任何一侧。
  assert.deepEqual(engine.resolve(BASE_SCOPE, [pick(c0, 0, 1), pick(c1, 0)]), baseRecord(), '失败尝试不得消费合法引用');
  assert.deepEqual(engine.resolve(BASE_SCOPE, [pick(c0, 0)]), {
    version: 1,
    entries: [{ actor: '甲', text: A_TEXT, saw: [{ holder: '丁', fragment: '木牌挂回门边' }] }],
  });
  assert.deepEqual(engine.resolve(BASE_SCOPE, [pick(c1, 0)]), {
    version: 1,
    entries: [{ actor: '乙', text: A_TEXT, saw: [{ holder: '丁', fragment: '木牌', recognizedFrom: '乙' }] }],
  });
  assert.equal(s1.length > 0, true);
  assert.equal(s2.length > 0, true);
});

/* ------------------------------------------------------------------ */
/* 10. 超量与边界                                                      */
/* ------------------------------------------------------------------ */

test('D10 超量与边界：动作 0..8、单动作与合计所见 0..8、同批 8 项合法且超 1 即拒', () => {
  // 10.1 动作数量：8 项合法，第 9 项拒绝；累积多个批次可超过 8 个动作，但单批最多 8。
  {
    const ids = sequence(1);
    const engine = new StageActionEvidence({ nextId: ids.nextId });
    const eightRows = Array.from({ length: 8 }, (_, index) => rowWithoutSaw(index, '甲', A_TEXT));
    const eight = offerChoices(engine, BASE_SCOPE, {}, eightRows);
    assert.equal(eight.length, 8);
    assert.deepEqual(eight.map(choice => choice.actionRef), Array.from({ length: 8 }, (_, index) => `act-${token(index + 1)}`));
    for (const choice of eight) assertChoiceShape(choice);
    const eightRecord = engine.resolve(BASE_SCOPE, eight.map(choice => pick(choice)));
    assert.equal(eightRecord?.entries.length, 8, '一次选满 8 个动作应合法');
    assertRecordShape(eightRecord);

    const moreEngine = new StageActionEvidence({ nextId: sequence(1).nextId });
    const more = offerChoices(moreEngine, BASE_SCOPE, {}, eightRows);
    const ninth = offerChoices(moreEngine, BASE_SCOPE, {}, [rowWithoutSaw(0, '乙', A_TEXT)]);
    assert.equal(ninth.length, 1);
    const ninePicks = [...more.map(choice => pick(choice)), pick(ninth[0])];
    assert.equal(ninePicks.length, 9);
    assert.equal(moreEngine.resolve(BASE_SCOPE, ninePicks), undefined, '一批 9 个动作超限应整批无值');
    assert.equal(moreEngine.resolve(BASE_SCOPE, [...more.map(choice => pick(choice)), pick(ninth[0]), { actionRef: `act-${token(99)}`, sawRefs: [] }]), undefined);

    const nineRows = Array.from({ length: 9 }, (_, index) => rowWithoutSaw(index, '乙', A_TEXT));
    const before = ids.calls.length;
    assert.deepEqual(engine.offer(BASE_SCOPE, {}, nineRows), [], 'offer 收到 9 行应整批失败');
    assert.equal(ids.calls.length, before, '超限行不应发号');
    assert.deepEqual(engine.offer(BASE_SCOPE, {}, []), [], '空行批返回空且不发号');
    assert.equal(ids.calls.length, before);
  }

  // 10.2 单动作所见与合计所见：8 个合法，9 个拒绝；合计 10 个拒绝，单个动作 5 个可单独解析。
  {
    const ids = sequence(1);
    const engine = new StageActionEvidence({ nextId: ids.nextId });
    const eightHolders = ['乙', '丙', '丁', '戊', '己', '庚', '辛', '壬'];
    const eightSawChoices = offerChoices(engine, BASE_SCOPE, {}, [sawRow(0, '甲', eightHolders)]);
    assert.equal(eightSawChoices.length, 1);
    assertChoiceShape(eightSawChoices[0]);
    assert.equal(eightSawChoices[0].saw.length, 8, '单动作至多 8 个所见');
    const allEightRefs = eightSawChoices[0].saw.map(item => item.sawRef);
    assert.deepEqual(engine.resolve(BASE_SCOPE, [{ actionRef: eightSawChoices[0].actionRef, sawRefs: allEightRefs }]), {
      version: 1,
      entries: [{
        actor: '甲',
        text: A_TEXT,
        saw: eightHolders.map(holder => ({ holder, fragment: '木牌' })),
      }],
    }, '恰好 8 个所见应合法');
    assert.equal(ids.calls.length, 9, '8 个所见共发 9 个号（1 个动作 + 8 个所见）');

    // 单动作 9 个所见：offer 拒绝且不发号（其余字段均合法，只有数量超限）。
    const nineHolders = [...eightHolders, '癸'];
    assert.deepEqual(engine.offer(BASE_SCOPE, {}, [sawRow(0, '甲', nineHolders)]), [], '单动作 9 个所见应拒绝');
    assert.equal(ids.calls.length, 9);
    // 两行动作各 5 个所见合计 10：offer 拒绝且不发号。
    const tenRows = [
      sawRow(0, '甲', ['乙', '丙', '丁', '戊', '己']),
      sawRow(1, '乙', ['甲', '丙', '丁', '戊', '己']),
    ];
    assert.deepEqual(engine.offer(BASE_SCOPE, {}, tenRows), [], '合计 10 个所见应拒绝');
    assert.equal(ids.calls.length, 9);

    // 两个合法批各 5 个所见：单取一方可解析，合计 10 个整批拒绝。
    const group1 = offerChoices(engine, BASE_SCOPE, {}, [sawRow(0, '甲', ['乙', '丙', '丁', '戊', '己'])]);
    const group2 = offerChoices(engine, BASE_SCOPE, {}, [sawRow(0, '乙', ['甲', '丙', '丁', '戊', '己'])]);
    assert.deepEqual(group1.map(choice => choice.actionRef), [`act-${token(10)}`]);
    assert.deepEqual(group2.map(choice => choice.actionRef), [`act-${token(16)}`]);
    assert.deepEqual(engine.resolve(BASE_SCOPE, [pick(group1[0])]), {
      version: 1,
      entries: [{
        actor: '甲',
        text: A_TEXT,
        saw: ['乙', '丙', '丁', '戊', '己'].map(holder => ({ holder, fragment: '木牌' })),
      }],
    }, '单动作 5 个所见应合法');
    assert.equal(engine.resolve(BASE_SCOPE, [pick(group1[0]), pick(group2[0])]), undefined, '合计 10 个所见应整批拒绝');
    assert.deepEqual(engine.resolve(BASE_SCOPE, [pick(group2[0])]), {
      version: 1,
      entries: [{
        actor: '乙',
        text: A_TEXT,
        saw: ['甲', '丙', '丁', '戊', '己'].map(holder => ({ holder, fragment: '木牌' })),
      }],
    }, '另一动作 5 个所见应合法');

    // 单 pick 的 sawRefs 长度 9 直接超限（即使前 8 个都合法）。
    assert.equal(engine.resolve(BASE_SCOPE, [{
      actionRef: eightSawChoices[0].actionRef,
      sawRefs: [...allEightRefs, `saw-${token(900)}`],
    }]), undefined, '单动作 9 个所见引用应拒绝');
  }
});

/* ------------------------------------------------------------------ */
/* 11. 输出形状与不泄漏                                                */
/* ------------------------------------------------------------------ */

test('D11 输出形状与不泄漏：Choice/RecordV1 只含契约字段，值副本、顺序与匿名缺省', () => {
  const engine = new StageActionEvidence({ nextId: sequence(1).nextId });
  // 输入故意多带字段：不得进入 Choice 或记录，也不得改变解析。
  const scopeWithExtras = {
    ...BASE_SCOPE,
    sceneId: 'stage-internal-1',
    trialTaskId: 'task-internal-1',
  };
  const rowsWithExtras = baseRows().map(row => ({
    ...row,
    note: '不应外传',
    saw: row.saw.map(seen => ({ ...seen, sourceId: 'cand-x', basis: '内部依据' })),
  }));
  const choices = offerChoices(engine, scopeWithExtras, { note: 'owner-extra' }, rowsWithExtras);
  assert.deepEqual(choices, baseChoices(), 'Choice 应只由连续合成号与原序号/视图下标构成');
  for (const choice of choices) {
    assertChoiceShape(choice);
    const serialized = JSON.stringify(choice);
    for (const marker of ['stage-internal-1', 'task-internal-1', 'cand-x', '内部依据', '不应外传', 'sourceId', 'basis', 'note']) {
      assert.equal(serialized.includes(marker), false, `Choice 不得泄漏输入附加字段 ${marker}`);
    }
  }
  const [c0, c1] = choices;

  // 匿名所见：记录中必须缺 recognizedFrom 字段，而不是 undefined/null。
  const anonymousRecord = engine.resolve(BASE_SCOPE, [{ actionRef: c0.actionRef, sawRefs: [c0.saw[0].sawRef] }]);
  assert.deepEqual(anonymousRecord, {
    version: 1,
    entries: [{ actor: '甲', text: A_TEXT, saw: [{ holder: '丁', fragment: '木牌挂回门边' }] }],
  });
  assertRecordShape(anonymousRecord);
  assert.equal(Object.hasOwn(anonymousRecord.entries[0].saw[0], 'recognizedFrom'), false, '匿名所见不得带 recognizedFrom 键');
  assert.equal(Object.keys(anonymousRecord.entries[0].saw[0]).sort().join(','), 'fragment,holder');

  // 认源所见：recognizedFrom 保留；saw 顺序按主笔提交的 sawRefs 顺序（此处故意倒序）。
  const orderedRecord = engine.resolve(BASE_SCOPE, [{ actionRef: c0.actionRef, sawRefs: [c0.saw[1].sawRef, c0.saw[0].sawRef] }]);
  assert.deepEqual(orderedRecord, {
    version: 1,
    entries: [{
      actor: '甲',
      text: A_TEXT,
      saw: [
        { holder: '丙', fragment: '把木牌挂回', recognizedFrom: '甲' },
        { holder: '丁', fragment: '木牌挂回门边' },
      ],
    }],
  }, '所见顺序按提交的 sawRefs 列表保留，不按 viewIndex 重排');
  assertRecordShape(orderedRecord);
  assert.deepEqual(engine.resolve(BASE_SCOPE, [{ actionRef: c0.actionRef, sawRefs: [c0.saw[0].sawRef, c0.saw[1].sawRef] }]), {
    version: 1,
    entries: [{
      actor: '甲',
      text: A_TEXT,
      saw: [
        { holder: '丁', fragment: '木牌挂回门边' },
        { holder: '丙', fragment: '把木牌挂回', recognizedFrom: '甲' },
      ],
    }],
  }, '正序提交则按正序输出');

  // sawRefs: [] 只留本人；条目与空 saw 数组都在。
  const ownOnlyRecord = engine.resolve(BASE_SCOPE, [{ actionRef: c1.actionRef, sawRefs: [] }]);
  assert.deepEqual(ownOnlyRecord, {
    version: 1,
    entries: [{ actor: '乙', text: A_TEXT, saw: [] }],
  }, 'sawRefs 为空只留本人动作，不补任何所见');
  assertRecordShape(ownOnlyRecord);
  assert.equal(Array.isArray(ownOnlyRecord.entries[0].saw), true);
  assert.equal(ownOnlyRecord.entries[0].saw.length, 0);

  // 条目顺序按 picks 顺序；反序提交即反序输出。
  const reversedEntries = engine.resolve(BASE_SCOPE, [pick(c1), pick(c0, 1)]);
  assert.deepEqual(reversedEntries, {
    version: 1,
    entries: [
      { actor: '乙', text: A_TEXT, saw: [{ holder: '丁', fragment: '木牌', recognizedFrom: '乙' }] },
      { actor: '甲', text: A_TEXT, saw: [{ holder: '丙', fragment: '把木牌挂回', recognizedFrom: '甲' }] },
    ],
  }, '条目顺序按提交的 picks 列表保留');
  assertRecordShape(reversedEntries);

  // 记录不得出现引用、序号、scope、owner 或输入附加字段。
  for (const record of [anonymousRecord, orderedRecord, ownOnlyRecord, reversedEntries]) {
    const serialized = JSON.stringify(record);
    for (const marker of [
      'stage-internal-1', 'task-internal-1', 'cand-x', '内部依据', '不应外传', 'sourceId', 'basis', 'note',
      'owner-extra', 'ws-p05-d', 'session-p05-d', 'project-p05-d', 'branch-p05-d', 'continuation-p05-d',
    ]) {
      assert.equal(serialized.includes(marker), false, `RecordV1 不得泄漏 ${marker}`);
    }
  }
  // 带附加字段的 scope 与只含九维的 scope 等价；前者不要求、也不保存附加字段。
  assert.deepEqual(engine.resolve(scopeWithExtras, [pick(c0, 0, 1), pick(c1, 0)]), baseRecord());
  assert.deepEqual(engine.resolve(BASE_SCOPE, [pick(c0, 0, 1), pick(c1, 0)]), baseRecord());
});

/* ------------------------------------------------------------------ */
/* 12. offer 坏输入                                                    */
/* ------------------------------------------------------------------ */

test('D12 offer 坏输入：坏 scope/owner/行整批返回空且不发号，之后合法登记仍正常', () => {
  const ids = sequence(1);
  const engine = new StageActionEvidence({ nextId: ids.nextId });
  const validRows = baseRows();

  // 12.1 坏 scope：offer 返回空，不发号。
  const noProjectDir = (() => { const { projectDir: _omit, ...rest } = BASE_SCOPE; return rest; })();
  const badScopes = [
    ['null', null], ['undefined', undefined], ['字符串', 'scope'], ['数组', []], ['空对象', {}],
    ['projectDir 非字符串', { ...BASE_SCOPE, projectDir: 1 }],
    ['projectDir 缺省', noProjectDir],
    ['workspaceKey 非字符串', { ...BASE_SCOPE, workspaceKey: null }],
    ['sessionId 非字符串', { ...BASE_SCOPE, sessionId: 0 }],
    ['predecessor 非对象', { ...BASE_SCOPE, predecessor: null }],
    ['order 字符串', { ...BASE_SCOPE, predecessor: { ...BASE_SCOPE.predecessor, order: '1' } }],
    ['order 小数', { ...BASE_SCOPE, predecessor: { ...BASE_SCOPE.predecessor, order: 1.5 } }],
  ];
  for (const [label, bad] of badScopes) {
    assert.deepEqual(engine.offer(bad, {}, validRows), [], `坏 scope（${label}）应整批失败`);
  }
  assert.equal(ids.calls.length, 0, '坏 scope 不得发号');

  // 12.2 坏 owner：null/undefined/原始值都失败且不发号；未知 owner 失效是安全空操作。
  for (const [label, badOwner] of [['null', null], ['undefined', undefined], ['字符串', 'owner'], ['数字', 1], ['布尔', true]]) {
    assert.deepEqual(engine.offer(BASE_SCOPE, badOwner, validRows), [], `坏 owner（${label}）应整批失败`);
  }
  engine.invalidate({});
  assert.equal(ids.calls.length, 0);

  // 12.3 坏行：任一行/项不自洽都整批失败；全部在发号前核对，因此不发号。
  const mutateFirst = mutate => {
    const rows = baseRows();
    mutate(rows[0]);
    return rows;
  };
  const nineSaws = {
    selectedIndex: 0,
    actor: '甲',
    text: A_TEXT,
    saw: ['乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸'].map((holder, index) => ({
      viewIndex: index, holder, fragment: '木牌',
    })),
  };
  const badRows = [
    ['undefined', undefined],
    ['null', null],
    ['字符串', 'rows'],
    ['对象', { selectedIndex: 0 }],
    ['九行', Array.from({ length: 9 }, (_, index) => rowWithoutSaw(index, '甲', A_TEXT))],
    ['rows 稀疏数组', (() => { const a = [rowWithoutSaw(0, '甲', A_TEXT)]; a.length = 2; return a; })()],
    ['rows 数组夹带属性', (() => { const a = [rowWithoutSaw(0, '甲', A_TEXT)]; a.extra = true; return a; })()],
    ['行非对象 null', [null]],
    ['行非对象数字', [1]],
    ['空行', [{}]],
    ['缺 selectedIndex', mutateFirst(row => { delete row.selectedIndex; })],
    ['selectedIndex 负数', mutateFirst(row => { row.selectedIndex = -1; })],
    ['selectedIndex 小数', mutateFirst(row => { row.selectedIndex = 0.5; })],
    ['selectedIndex 字符串', mutateFirst(row => { row.selectedIndex = '0'; })],
    ['selectedIndex NaN', mutateFirst(row => { row.selectedIndex = Number.NaN; })],
    ['缺 actor', mutateFirst(row => { delete row.actor; })],
    ['actor 空', mutateFirst(row => { row.actor = ''; })],
    ['actor 纯空白', mutateFirst(row => { row.actor = ' '; })],
    ['actor 首尾空白', mutateFirst(row => { row.actor = ' 甲'; })],
    ['actor 非字符串', mutateFirst(row => { row.actor = 1; })],
    ['actor 超长', mutateFirst(row => { row.actor = '甲'.repeat(81); })],
    ['actor 含控制字符', mutateFirst(row => { row.actor = '甲\u0007乙'; })],
    ['actor 含换行', mutateFirst(row => { row.actor = '甲\n乙'; })],
    ['actor 含行分隔符', mutateFirst(row => { row.actor = '甲\u2028乙'; })],
    ['缺 text', mutateFirst(row => { delete row.text; })],
    ['text 空', mutateFirst(row => { row.text = ''; })],
    ['text 纯空白', mutateFirst(row => { row.text = ' '; row.saw = []; })],
    ['text 非字符串', mutateFirst(row => { row.text = 1; })],
    ['text 超长', mutateFirst(row => { row.text = A_TEXT + '木'.repeat(601 - A_TEXT.length); })],
    ['saw 非数组', mutateFirst(row => { row.saw = {}; })],
    ['saw 缺省', mutateFirst(row => { delete row.saw; })],
    ['saw 稀疏数组', mutateFirst(row => { row.saw = [row.saw[0]]; row.saw.length = 2; })],
    ['saw 数组夹带属性', mutateFirst(row => { row.saw = Object.assign([row.saw[0]], { extra: 1 }); })],
    ['saw 项非对象', mutateFirst(row => { row.saw[0] = 'saw'; })],
    ['缺 viewIndex', mutateFirst(row => { delete row.saw[0].viewIndex; })],
    ['viewIndex 负数', mutateFirst(row => { row.saw[0].viewIndex = -1; })],
    ['viewIndex 小数', mutateFirst(row => { row.saw[0].viewIndex = 0.5; })],
    ['viewIndex 字符串', mutateFirst(row => { row.saw[0].viewIndex = '0'; })],
    ['viewIndex 重复', mutateFirst(row => { row.saw[1].viewIndex = 0; })],
    ['holder 空', mutateFirst(row => { row.saw[0].holder = ''; })],
    ['holder 首尾空白', mutateFirst(row => { row.saw[0].holder = ' 丁'; })],
    ['holder 非字符串', mutateFirst(row => { row.saw[0].holder = 1; })],
    ['holder 超长', mutateFirst(row => { row.saw[0].holder = '丁'.repeat(81); })],
    ['holder 含控制字符', mutateFirst(row => { row.saw[0].holder = '丁\u0007戊'; })],
    ['holder 含换行', mutateFirst(row => { row.saw[0].holder = '丁\n戊'; })],
    ['holder 含行分隔符', mutateFirst(row => { row.saw[0].holder = '丁\u2028戊'; })],
    ['holder 是本人', mutateFirst(row => { row.saw[0].holder = '甲'; })],
    ['holder 重复', mutateFirst(row => { row.saw[1].holder = '丁'; })],
    ['fragment 空', mutateFirst(row => { row.saw[0].fragment = ''; })],
    ['fragment 纯空白', mutateFirst(row => { row.saw[0].fragment = ' '; })],
    ['fragment 非子串', mutateFirst(row => { row.saw[0].fragment = '不存在片段'; })],
    ['fragment 非字符串', mutateFirst(row => { row.saw[0].fragment = 1; })],
    ['fragment 超长', mutateFirst(row => { row.saw[0].fragment = '木'.repeat(601); })],
    ['recognizedFrom 显式 undefined', mutateFirst(row => { row.saw[0].recognizedFrom = undefined; })],
    ['recognizedFrom null', mutateFirst(row => { row.saw[0].recognizedFrom = null; })],
    ['recognizedFrom 数字', mutateFirst(row => { row.saw[0].recognizedFrom = 1; })],
    ['recognizedFrom 空串', mutateFirst(row => { row.saw[0].recognizedFrom = ''; })],
    ['recognizedFrom 错人', mutateFirst(row => { row.saw[0].recognizedFrom = '乙'; })],
    ['单动作九所见', [nineSaws]],
    ['合计十所见', [
      sawRow(0, '甲', ['乙', '丙', '丁', '戊', '己']),
      sawRow(1, '乙', ['甲', '丙', '丁', '戊', '己']),
    ]],
    ['好行夹坏行', [baseRows()[0], { selectedIndex: 1, actor: '', text: A_TEXT, saw: [] }]],
  ];
  for (const [label, rows] of badRows) {
    assert.deepEqual(engine.offer(BASE_SCOPE, {}, rows), [], `坏行（${label}）应整批失败`);
  }
  assert.equal(ids.calls.length, 0, '坏行不得发号，也不得留下半套登记');

  // 12.4 空批和缺 nextId 的构造也不得抛异常或发号。
  assert.deepEqual(engine.offer(BASE_SCOPE, {}, []), [], '空批返回空');
  assert.equal(ids.calls.length, 0);
  const noNext = new StageActionEvidence({});
  assert.deepEqual(noNext.offer(BASE_SCOPE, {}, validRows), [], '缺 nextId 时登记失败而不抛异常');
  const badNext = new StageActionEvidence({ nextId: 'not-a-function' });
  assert.deepEqual(badNext.offer(BASE_SCOPE, {}, validRows), []);
  const nullOptions = new StageActionEvidence(null);
  assert.deepEqual(nullOptions.offer(BASE_SCOPE, {}, validRows), []);

  // 12.5 关闭后的实例不登记、不发号。
  const closed = new StageActionEvidence({ nextId: sequence(1).nextId });
  closed.dispose();
  assert.deepEqual(closed.offer(BASE_SCOPE, {}, validRows), []);
  assert.equal(closed.resolve(BASE_SCOPE, [{ actionRef: `act-${token(1)}`, sawRefs: [] }]), undefined);

  // 12.6 坏输入没有污染状态：随后合法登记与解析完全正常。
  const choices = offerChoices(engine, BASE_SCOPE, {}, validRows);
  assert.deepEqual(choices, baseChoices(), '坏输入不得消耗发号器或占用登记');
  assert.deepEqual(engine.resolve(BASE_SCOPE, [pick(choices[0], 0, 1), pick(choices[1], 0)]), baseRecord());
  assert.equal(ids.calls.length, 5, '只有合法 offer 真正发出 5 个号');
});
