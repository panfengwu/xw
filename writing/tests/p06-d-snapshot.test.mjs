/**
 * 0.2.47 D 线：绑定首拍快照的 actionDigest / priorActions 预期解析与逐项比较。
 *
 * 只测 trial-scene-snapshot 模块与 046b 既有动作投影；合成编号、内存合成数据，
 * 不读真实项目、不联网、不写共享 dist、不依赖 B/C/A 尚未集成的接口。
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import {
  parseStageTrialSceneSnapshotExpected,
  sameStageTrialSceneSnapshot,
  trialSceneActorMap,
} from '../dist/application/trial-scene-snapshot.js';
import { projectTrialActions, trialActionsSha256Payload } from '../dist/domain/trial-actions.js';

const DIGEST_A = `sha256:${'a'.repeat(64)}`;
const DIGEST_B = `sha256:${'b'.repeat(64)}`;

/** 046b 动作摘要口径：对 trialActionsSha256Payload 的 UTF-8 串取 sha256。 */
function actionsDigest(versionId, record) {
  return `sha256:${createHash('sha256').update(trialActionsSha256Payload(versionId, record)).digest('hex')}`;
}

/** 无 0.2.47 新字段的旧版快照（每调一次都是全新对象，避免测试间共享引用）。 */
function legacySnapshot() {
  return {
    trialTaskId: 'trialbind-d-001',
    projectDir: 'demo-d-project',
    projectId: 'proj-d-001',
    branchId: 'branch-d-001',
    predecessor: { chapterId: 'ch-d-001', revisionId: 'rev-d-001', order: 4 },
    sourceContinuationId: 'cont-d-001',
    versionId: 'ver-d-001',
    previewId: 'preview-d-001',
    draftId: 'draft-d-001',
    reviewId: 'review-d-001',
    textSha256: `sha256:${'c'.repeat(64)}`,
    trialInflight: { quote: 'D-OLD-QUOTE', offset: 2 },
    trialInflightSha256: `sha256:${'d'.repeat(64)}`,
    bindingDigest: `sha256:${'e'.repeat(64)}`,
    speechDigest: `sha256:${'f'.repeat(64)}`,
    speechStatus: 'recorded',
    speechPartial: false,
    actors: {
      P01: { actor: 'P01', said: [{ text: 'S31' }], heard: [], duplicateHolder: false },
      P02: {
        actor: 'P02',
        said: [],
        heard: [{ channel: 'heard', fragment: 'S31', recognizedFrom: 'P01' }],
        duplicateHolder: false,
      },
      P03: {
        actor: 'P03',
        said: [],
        heard: [{ channel: 'half_heard', fragment: 'S3' }],
        duplicateHolder: false,
      },
    },
  };
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function withActionDigest(raw, digest = DIGEST_A) {
  raw.actionDigest = digest;
  return raw;
}

function parsed(raw, label = '快照') {
  const result = parseStageTrialSceneSnapshotExpected(raw);
  assert.ok(result !== undefined, `${label} 应解析有效，不得返回 undefined`);
  return result;
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

test('D01｜无标旧例：旧快照无损解析、不新增动作字段且按旧口径相等', () => {
  const raw = legacySnapshot();
  const result = parsed(raw);
  assert.deepEqual(result, raw, '无新字段旧快照应逐字段无损');
  assert.equal(Object.hasOwn(result, 'actionDigest'), false, '旧例不得凭空补 actionDigest');
  for (const actor of ['P01', 'P02', 'P03']) {
    assert.equal(Object.hasOwn(result.actors[actor], 'priorActions'), false, `旧例 ${actor} 不得凭空补 priorActions`);
  }
  assert.equal(Object.hasOwn(result.actors.P03.heard[0] ?? {}, 'recognizedFrom'), false, '旧匿名半听不得补认源');
  assert.equal(result.actors.P02.heard[0]?.recognizedFrom, 'P01', '旧具名听闻原样保留');

  // 深复制：旧字段也不与输入共享引用
  assert.notEqual(result, raw);
  assert.notEqual(result.actors, raw.actors);
  assert.notEqual(result.actors.P01, raw.actors.P01);
  assert.notEqual(result.actors.P01.said, raw.actors.P01.said);
  assert.notEqual(result.actors.P02.heard, raw.actors.P02.heard);
  assert.notEqual(result.actors.P02.heard[0], raw.actors.P02.heard[0]);

  // 旧例相等；调用方传进来的额外未审定字段不参与比较
  const expected = clone(raw);
  const actual = clone(raw);
  actual.unrelatedCard = 'card-other';
  actual.otherReview = { reviewId: 'review-other' };
  actual.reviewedAt = '2099-01-01T00:00:00.000Z';
  actual.actors.P01.candidateId = 'candidate-other';
  assert.equal(sameStageTrialSceneSnapshot(expected, actual), true, '额外未审定字段不得混入比较');
});

test('D02｜旧说听/在途/场次校验与比较保持无损', () => {
  const raw = legacySnapshot();
  raw.speechReason = 'not_recorded';
  raw.speechPartial = true;
  raw.actors.P03.duplicateHolder = true;
  raw.actors.P01.heard = [
    { channel: 'heard', fragment: 'OLD-H', recognizedFrom: 'P02' },
    { channel: 'half_heard', fragment: 'OLD-' },
  ];
  const result = parsed(raw);
  assert.deepEqual(result, raw);
  assert.equal(Object.hasOwn(result, 'actionDigest'), false);
  assert.equal(Object.hasOwn(result, 'priorActions'), false);

  const cases = [
    ['speechDigest', { speechDigest: DIGEST_A }],
    ['speechStatus', { speechStatus: 'cancelled' }],
    ['speechPartial', { speechPartial: false }],
    ['speechReason', { speechReason: 'invalid_metadata' }],
    ['trialInflight', { trialInflight: { quote: 'D-OTHER', offset: 2 } }],
    ['trialInflightSha256', { trialInflightSha256: DIGEST_A }],
    ['bindingDigest', { bindingDigest: DIGEST_A }],
    ['versionId', { versionId: 'ver-d-002' }],
    ['previewId', { previewId: 'preview-d-002' }],
    ['draftId', { draftId: 'draft-d-002' }],
    ['reviewId', { reviewId: 'review-d-002' }],
    ['textSha256', { textSha256: DIGEST_A }],
    ['predecessor.chapterId', { predecessor: { chapterId: 'ch-d-002', revisionId: 'rev-d-001', order: 4 } }],
    ['predecessor.revisionId', { predecessor: { chapterId: 'ch-d-001', revisionId: 'rev-d-002', order: 4 } }],
    ['predecessor.order', { predecessor: { chapterId: 'ch-d-001', revisionId: 'rev-d-001', order: 5 } }],
  ];
  for (const [label, patch] of cases) {
    const changed = clone(raw);
    Object.assign(changed, patch);
    assert.equal(sameStageTrialSceneSnapshot(result, parsed(changed)), false, `${label} 变化必须导致不相等`);
  }

  let changed = clone(raw);
  changed.actors.P03.duplicateHolder = false;
  assert.equal(sameStageTrialSceneSnapshot(parsed(raw), parsed(changed)), false, 'duplicateHolder 变化必须导致不相等');
  changed = clone(raw);
  changed.actors.P01.said[0].text = 'S32';
  assert.equal(sameStageTrialSceneSnapshot(parsed(raw), parsed(changed)), false, '旧 said 原文变化必须导致不相等');
  changed = clone(raw);
  changed.actors.P01.heard[0].recognizedFrom = 'P03';
  assert.equal(sameStageTrialSceneSnapshot(parsed(raw), parsed(changed)), false, '旧 heard 认源变化必须导致不相等');
  changed = clone(raw);
  changed.actors.P03.heard[0].channel = 'heard';
  assert.equal(sameStageTrialSceneSnapshot(parsed(raw), parsed(changed)), false, '旧 heard 频道变化必须导致不相等');

  // 旧校验语义仍拒绝坏值
  const bads = [
    ['空在途引文', (() => { const v = legacySnapshot(); v.trialInflight = { quote: '   ', offset: 0 }; return v; })()],
    ['负在途偏移', (() => { const v = legacySnapshot(); v.trialInflight = { quote: 'X', offset: -1 }; return v; })()],
    ['非整数在途偏移', (() => { const v = legacySnapshot(); v.trialInflight = { quote: 'X', offset: 1.5 }; return v; })()],
    ['在途多字段', (() => { const v = legacySnapshot(); v.trialInflight = { quote: 'X', offset: 0, extra: 1 }; return v; })()],
    ['坏在途校验值', (() => { const v = legacySnapshot(); v.trialInflightSha256 = 'sha256:ABC'; return v; })()],
    ['坏 speechReason 类型', (() => { const v = legacySnapshot(); v.speechReason = 7; return v; })()],
    ['空人物表', (() => { const v = legacySnapshot(); v.actors = {}; return v; })()],
    ['缺 heard', (() => { const v = legacySnapshot(); delete v.actors.P01.heard; return v; })()],
    ['坏 said 文本', (() => { const v = legacySnapshot(); v.actors.P01.said = [{ text: 1 }]; return v; })()],
    ['坏场次 order', (() => { const v = legacySnapshot(); v.predecessor.order = '4'; return v; })()],
  ];
  for (const [label, rawBad] of bads) {
    assert.equal(parseStageTrialSceneSnapshotExpected(rawBad), undefined, `${label} 仍必须拒绝`);
  }
});

test('D03｜整版动作摘要：变化、缺省与有值、其它人动作变化都必须发现', () => {
  const baseRaw = withActionDigest(legacySnapshot(), DIGEST_A);
  baseRaw.actors.P01.priorActions = { did: [{ text: 'A32-A33' }], saw: [] };
  const base = parsed(clone(baseRaw));

  // 当前逐人投影完全不变，仅整版摘要变化：即使变化来自未投影的其它人物，也必须发现
  const otherRaw = clone(baseRaw);
  otherRaw.actionDigest = DIGEST_B;
  const other = parsed(otherRaw);
  assert.equal(sameStageTrialSceneSnapshot(base, other), false, '当前投影不变时摘要变化仍必须发现');
  assert.equal(sameStageTrialSceneSnapshot(other, base), false);

  // 摘要与投影均相同 → 相等
  assert.equal(sameStageTrialSceneSnapshot(base, parsed(clone(baseRaw))), true);

  // 缺省与有值不可相等
  const old = parsed(legacySnapshot());
  assert.equal(sameStageTrialSceneSnapshot(old, base), false, '缺省摘要与有摘要不可相等');
  assert.equal(sameStageTrialSceneSnapshot(base, old), false, '有摘要与缺省摘要不可相等');

  // 摘要相同、原文变化 → 不相等
  const textChangedRaw = clone(baseRaw);
  textChangedRaw.actors.P01.priorActions.did[0].text = 'A32-A34';
  assert.equal(sameStageTrialSceneSnapshot(base, parsed(textChangedRaw)), false, '投影原文变化必须发现');
});

test('D04｜摘要可存在且到场者全无投影（动作只属于非在场人）', () => {
  // 合成一份只属于非在场人 P09 的整版动作记录；到场三人 P01..P03 的投影全部为空。
  const record = {
    version: 1,
    entries: [{ actor: 'P09', text: 'A90-A91', saw: [{ holder: 'P10', fragment: 'A90' }] }],
  };
  const digest = actionsDigest('ver-d-001', record);
  const raw = legacySnapshot();
  raw.actionDigest = digest;
  for (const actor of ['P01', 'P02', 'P03']) {
    const projection = projectTrialActions(record, actor);
    assert.deepEqual(projection, { did: [], saw: [] }, `${actor} 应无本人动作与所见`);
    assert.equal(projection.did.length === 0 && projection.saw.length === 0, true);
  }
  const result = parsed(raw);
  assert.equal(result.actionDigest, digest);
  assert.equal(Object.hasOwn(result, 'actionDigest'), true);
  for (const actor of ['P01', 'P02', 'P03']) {
    assert.equal(Object.hasOwn(result.actors[actor], 'priorActions'), false, `${actor} 无项时不得出现 priorActions`);
  }

  // 没有任何到场投影，也不能按在场人数推断“无记录”：摘要变化仍要发现
  const otherRaw = clone(raw);
  otherRaw.actionDigest = DIGEST_B;
  assert.equal(sameStageTrialSceneSnapshot(result, parsed(otherRaw)), false, '仅非在场人有动作时摘要变化仍必须发现');
  assert.equal(sameStageTrialSceneSnapshot(result, parsed(clone(raw))), true);
  assert.equal(sameStageTrialSceneSnapshot(result, parsed(legacySnapshot())), false, '有摘要与完全无摘要不可相等');
});

test('D05｜错人：actor 与键不符、认源为本人、投影互换都拒绝或判不等', () => {
  // 旧材料 actor 与键不符：即使没有新字段也整份拒绝
  let raw = legacySnapshot();
  raw.actors.P01.actor = 'P02';
  assert.equal(parseStageTrialSceneSnapshotExpected(raw), undefined, 'actor 与键不符必须拒绝');

  // 有投影时同样拒绝
  raw = withActionDigest(legacySnapshot(), DIGEST_A);
  raw.actors.P01.priorActions = { did: [{ text: 'A32-A33' }], saw: [] };
  raw.actors.P01.actor = 'P02';
  assert.equal(parseStageTrialSceneSnapshotExpected(raw), undefined, '有投影时 actor 与键不符必须拒绝');

  // saw 认源不能是本人：046b 记录中 holder 永远不是动作本人
  raw = withActionDigest(legacySnapshot(), DIGEST_A);
  raw.actors.P01.priorActions = { did: [], saw: [{ fragment: 'A32', recognizedFrom: 'P01' }] };
  assert.equal(parseStageTrialSceneSnapshotExpected(raw), undefined, '认源为本人必须拒绝');

  // 同一摘要下把投影挪给另一个人：比较必须发现
  const leftRaw = withActionDigest(legacySnapshot(), DIGEST_A);
  leftRaw.actors.P01.priorActions = { did: [{ text: 'A32-A33' }], saw: [] };
  leftRaw.actors.P02.priorActions = { did: [], saw: [{ fragment: 'A32' }] };
  const rightRaw = clone(leftRaw);
  rightRaw.actors.P01.priorActions = { did: [], saw: [{ fragment: 'A32' }] };
  rightRaw.actors.P02.priorActions = { did: [{ text: 'A32-A33' }], saw: [] };
  assert.equal(
    sameStageTrialSceneSnapshot(parsed(leftRaw), parsed(rightRaw)),
    false,
    '同摘要下投影错人必须判不相等',
  );
});

test('D06｜同文重复保留两行，倒序与跨桶互换都不相等', () => {
  const raw = withActionDigest(legacySnapshot(), DIGEST_A);
  raw.actors.P01.priorActions = {
    did: [{ text: 'SAME-1' }, { text: 'SAME-1' }],
    saw: [
      { fragment: 'SAME-2' },
      { fragment: 'SAME-2', recognizedFrom: 'P02' },
    ],
  };
  const result = parsed(raw);
  assert.equal(result.actors.P01.priorActions.did.length, 2, '同文两项必须保留两行，不按字去重');
  assert.deepEqual(result.actors.P01.priorActions.did, [{ text: 'SAME-1' }, { text: 'SAME-1' }]);
  assert.equal(result.actors.P01.priorActions.saw.length, 2);
  assert.equal(Object.hasOwn(result.actors.P01.priorActions.saw[0], 'recognizedFrom'), false);
  assert.equal(result.actors.P01.priorActions.saw[1].recognizedFrom, 'P02');

  // 条数变化（两行变一行、两行变一行所见）→ 不相等
  const onceRaw = clone(raw);
  onceRaw.actors.P01.priorActions.did = [{ text: 'SAME-1' }];
  onceRaw.actors.P01.priorActions.saw = [{ fragment: 'SAME-2' }];
  assert.equal(sameStageTrialSceneSnapshot(result, parsed(onceRaw)), false, '同文条数变化必须不相等');

  // 倒序 → 不相等
  const orderedRaw = withActionDigest(legacySnapshot(), DIGEST_A);
  orderedRaw.actors.P01.priorActions = {
    did: [{ text: 'ONE-1' }, { text: 'TWO-2' }],
    saw: [{ fragment: 'F1' }, { fragment: 'F2' }],
  };
  const ordered = parsed(orderedRaw);
  const reversedDid = clone(orderedRaw);
  reversedDid.actors.P01.priorActions.did = [{ text: 'TWO-2' }, { text: 'ONE-1' }];
  assert.equal(sameStageTrialSceneSnapshot(ordered, parsed(reversedDid)), false, 'did 倒序必须不相等');
  const reversedSaw = clone(orderedRaw);
  reversedSaw.actors.P01.priorActions.saw = [{ fragment: 'F2' }, { fragment: 'F1' }];
  assert.equal(sameStageTrialSceneSnapshot(ordered, parsed(reversedSaw)), false, 'saw 倒序必须不相等');

  // 跨桶互换（同字放在 did 或 saw 不是同一种材料）→ 不相等
  const bucketA = withActionDigest(legacySnapshot(), DIGEST_A);
  bucketA.actors.P01.priorActions = { did: [{ text: 'X-1' }], saw: [] };
  const bucketB = withActionDigest(legacySnapshot(), DIGEST_A);
  bucketB.actors.P01.priorActions = { did: [], saw: [{ fragment: 'X-1' }] };
  assert.equal(sameStageTrialSceneSnapshot(parsed(bucketA), parsed(bucketB)), false, '两桶位置不同必须不相等');
});

test('D07｜匿名与具名：匿名缺键、具名不补、认源人不在新场仍能比较', () => {
  const anonRaw = withActionDigest(legacySnapshot(), DIGEST_A);
  anonRaw.actors.P03.priorActions = { did: [], saw: [{ fragment: 'A32' }] };
  const namedRaw = withActionDigest(legacySnapshot(), DIGEST_A);
  namedRaw.actors.P03.priorActions = { did: [], saw: [{ fragment: 'A32', recognizedFrom: 'P01' }] };
  const anon = parsed(anonRaw);
  const named = parsed(namedRaw);
  assert.equal(Object.hasOwn(anon.actors.P03.priorActions.saw[0], 'recognizedFrom'), false, '匿名不得补认源键');
  assert.equal(anon.actors.P03.priorActions.saw[0].recognizedFrom, undefined);
  assert.equal(Object.hasOwn(named.actors.P03.priorActions.saw[0], 'recognizedFrom'), true);
  assert.equal(named.actors.P03.priorActions.saw[0].recognizedFrom, 'P01');
  assert.equal(sameStageTrialSceneSnapshot(anon, named), false, '匿名变具名必须不相等');
  assert.equal(sameStageTrialSceneSnapshot(named, anon), false, '具名变匿名必须不相等');

  // 认源人不在新场（P99 不在 actors）仍是合法具名，不补、不改
  const distantRaw = withActionDigest(legacySnapshot(), DIGEST_A);
  distantRaw.actors.P03.priorActions = { did: [], saw: [{ fragment: 'A32', recognizedFrom: 'P99' }] };
  const distant = parsed(distantRaw);
  assert.equal(distant.actors.P03.priorActions.saw[0].recognizedFrom, 'P99');
  assert.equal(sameStageTrialSceneSnapshot(named, distant), false, '认源不同必须不相等');

  // 相同匿名快照仍相等
  assert.equal(sameStageTrialSceneSnapshot(anon, parsed(clone(anonRaw))), true);
});

test('D08｜无摘要却有投影、两桶缺失/空、占位符都整份拒绝', () => {
  const validRaw = withActionDigest(legacySnapshot(), DIGEST_A);
  validRaw.actors.P01.priorActions = { did: [{ text: 'A32-A33' }], saw: [] };
  assert.ok(parsed(validRaw, '基线有摘要快照'));

  // 删除摘要但保留投影：无摘要却有投影，整份拒绝
  let raw = clone(validRaw);
  delete raw.actionDigest;
  assert.equal(parseStageTrialSceneSnapshotExpected(raw), undefined, '无摘要却有投影必须拒绝');

  // 摘要显式 undefined / null：前者等同缺省，仍因有投影被拒；后者不是标准哈希，被拒
  raw = clone(validRaw);
  raw.actionDigest = undefined;
  assert.equal(parseStageTrialSceneSnapshotExpected(raw), undefined, '摘要占位 undefined 且有投影必须拒绝');
  raw = clone(validRaw);
  raw.actionDigest = null;
  assert.equal(parseStageTrialSceneSnapshotExpected(raw), undefined, '摘要 null 必须拒绝');

  // 投影缺桶
  raw = clone(validRaw);
  delete raw.actors.P01.priorActions.saw;
  assert.equal(parseStageTrialSceneSnapshotExpected(raw), undefined, '缺 saw 桶必须拒绝');
  raw = clone(validRaw);
  delete raw.actors.P01.priorActions.did;
  assert.equal(parseStageTrialSceneSnapshotExpected(raw), undefined, '缺 did 桶必须拒绝');

  // 空对象、空双桶、附加键、占位符
  const badActions = [
    ['空对象', {}],
    ['空双桶', { did: [], saw: [] }],
    ['附加键', { did: [{ text: 'A32-A33' }], saw: [], extra: 1 }],
    ['null', null],
    ['数组', []],
    ['字符串', 'did'],
    ['数字', 42],
  ];
  for (const [label, bad] of badActions) {
    const v = clone(validRaw);
    v.actors.P01.priorActions = bad;
    assert.equal(parseStageTrialSceneSnapshotExpected(v), undefined, `priorActions ${label} 必须拒绝`);
  }

  // 删除整份投影但保留摘要：合法（到场者全无动作），且不得补出空 priorActions
  raw = clone(validRaw);
  delete raw.actors.P01.priorActions;
  const digestOnly = parsed(raw);
  assert.equal(digestOnly.actionDigest, DIGEST_A);
  assert.equal(Object.hasOwn(digestOnly.actors.P01, 'priorActions'), false);
});

test('D09｜非标准摘要一律拒绝，标准哈希边界通过', () => {
  const baseRaw = withActionDigest(legacySnapshot(), DIGEST_A);
  baseRaw.actors.P01.priorActions = { did: [{ text: 'A32-A33' }], saw: [] };
  const badDigests = [
    ['无前缀', 'a'.repeat(64)],
    ['短一位', `sha256:${'a'.repeat(63)}`],
    ['长一位', `sha256:${'a'.repeat(65)}`],
    ['大写十六进制', `sha256:${'A'.repeat(64)}`],
    ['大写前缀', `SHA256:${'a'.repeat(64)}`],
    ['非十六进制', `sha256:${'g'.repeat(64)}`],
    ['尾随空白', `sha256:${'a'.repeat(64)} `],
    ['前导空白', ` ${DIGEST_A}`],
    ['空串', ''],
    ['只有前缀', 'sha256:'],
    ['null', null],
    ['数字', 0],
    ['布尔', true],
    ['对象', {}],
    ['数组', []],
  ];
  for (const [label, digest] of badDigests) {
    const v = clone(baseRaw);
    v.actionDigest = digest;
    assert.equal(parseStageTrialSceneSnapshotExpected(v), undefined, `非标准摘要（${label}）必须拒绝`);
  }

  // 标准边界：sha256: + 恰好 64 位小写十六进制
  const boundaryDigest = `sha256:${'0123456789abcdef'.repeat(4)}`;
  const boundaryRaw = withActionDigest(legacySnapshot(), boundaryDigest);
  boundaryRaw.actors.P01.priorActions = { did: [{ text: 'A32-A33' }], saw: [] };
  assert.equal(parsed(boundaryRaw).actionDigest, boundaryDigest);
});

test('D10｜错字段、稀疏数组、非标准数组与超量一律拒绝', () => {
  const base = () => {
    const raw = withActionDigest(legacySnapshot(), DIGEST_A);
    raw.actors.P01.priorActions = { did: [{ text: 'A32-A33' }], saw: [] };
    return raw;
  };
  const bads = [];
  let v = base();
  v.actors.P01.priorActions = { did: [{ text: 'A32-A33', holder: 'P01' }], saw: [] };
  bads.push(['did 多字段', v]);
  v = base();
  v.actors.P01.priorActions = { did: [{ actor: 'P01' }], saw: [] };
  bads.push(['did 错字段', v]);
  v = base();
  v.actors.P01.priorActions = { did: [{ text: 'A32-A33' }], saw: [{ fragment: 'A32', channel: 'heard' }] };
  bads.push(['saw 多字段', v]);
  v = base();
  v.actors.P01.priorActions = { did: [{ text: 'A32-A33' }], saw: [{ text: 'A32' }] };
  bads.push(['saw 错字段', v]);
  v = base();
  v.actors.P01.priorActions = { did: [{ text: 'A32-A33' }], saw: [], holder: 'P01' };
  bads.push(['priorActions 多字段', v]);
  v = base();
  v.actors.P01.priorActions = { did: [{ text: 'A32-A33' }], saw: [], actor: 'P01' };
  bads.push(['priorActions 错键', v]);
  v = base();
  v.actors.P01.priorActions = { did: [{ text: 'A32-A33' }], saw: [{ fragment: 'A32', recognizedFrom: 'P01', text: 'A32' }] };
  bads.push(['saw 认源多带原文', v]);

  // 稀疏数组 / 额外数组属性 / 非规范下标
  v = base();
  {
    const sparse = [{ text: 'A32-A33' }];
    sparse.length = 2;
    v.actors.P01.priorActions = { did: sparse, saw: [] };
  }
  bads.push(['did 稀疏数组', v]);
  v = base();
  {
    const sparse = new Array(1);
    v.actors.P01.priorActions = { did: [], saw: sparse };
  }
  bads.push(['saw 空槽数组', v]);
  v = base();
  {
    const arr = [{ fragment: 'A32' }];
    arr.extra = true;
    v.actors.P01.priorActions = { did: [], saw: arr };
  }
  bads.push(['saw 额外数组属性', v]);
  v = base();
  {
    const arr = [{ text: 'A32-A33' }];
    arr['01'] = { text: 'X' };
    v.actors.P01.priorActions = { did: arr, saw: [] };
  }
  bads.push(['did 非规范下标', v]);
  v = base();
  {
    const did = [{ text: 'A32-A33' }];
    did.extra = 1;
    v.actors.P01.priorActions = { did, saw: [] };
  }
  bads.push(['did 额外数组属性', v]);

  // 超量：每桶上限 8
  v = base();
  v.actors.P01.priorActions = { did: Array.from({ length: 9 }, () => ({ text: 'A32-A33' })), saw: [] };
  bads.push(['did 9 项', v]);
  v = base();
  v.actors.P01.priorActions = { did: [], saw: Array.from({ length: 9 }, () => ({ fragment: 'A32' })) };
  bads.push(['saw 9 项', v]);

  // 非标准数组
  v = base();
  v.actors.P01.priorActions = { did: { 0: { text: 'A32-A33' }, length: 1 }, saw: [] };
  bads.push(['did 不是数组', v]);

  for (const [label, raw] of bads) {
    assert.equal(parseStageTrialSceneSnapshotExpected(raw), undefined, `${label} 必须拒绝`);
  }

  // 恰好 8 项合法（两桶各 8）
  v = base();
  v.actors.P01.priorActions = {
    did: Array.from({ length: 8 }, (_item, index) => ({ text: `D-${index}` })),
    saw: Array.from({ length: 8 }, (_item, index) => ({ fragment: `F-${index}` })),
  };
  const full = parsed(v);
  assert.equal(full.actors.P01.priorActions.did.length, 8);
  assert.equal(full.actors.P01.priorActions.saw.length, 8);
});

test('D11｜空内容、越界文本/姓名与非法姓名一律拒绝', () => {
  const base = () => {
    const raw = withActionDigest(legacySnapshot(), DIGEST_A);
    raw.actors.P01.priorActions = { did: [{ text: 'A32-A33' }], saw: [] };
    return raw;
  };
  const bads = [];
  let v;
  for (const text of ['', '   ', '\t\n', 0, null, {}, ['A']]) {
    v = base();
    v.actors.P01.priorActions = { did: [{ text }], saw: [] };
    bads.push([`did 空/坏文本 ${JSON.stringify(text)}`, v]);
  }
  for (const fragment of ['', '  ', '\n', 1, null]) {
    v = base();
    v.actors.P01.priorActions = { did: [], saw: [{ fragment }] };
    bads.push([`saw 空/坏片段 ${JSON.stringify(fragment)}`, v]);
  }

  // 文本/片段上限 600 JS 单元：600 合法，601 拒绝
  v = base();
  v.actors.P01.priorActions = { did: [{ text: 'x'.repeat(600) }], saw: [] };
  assert.equal(parsed(v).actors.P01.priorActions.did[0].text.length, 600);
  v = base();
  v.actors.P01.priorActions = { did: [{ text: 'x'.repeat(601) }], saw: [] };
  bads.push(['did 601 单元', v]);
  v = base();
  v.actors.P01.priorActions = { did: [], saw: [{ fragment: 'y'.repeat(601) }] };
  bads.push(['saw 601 单元', v]);

  // 非法认源姓名：空、首尾空白、控制字符/行分隔符、超长、非字符串、本人
  for (const source of ['', ' P01', 'P01 ', 'P0\n1', 'P0\t1', 123, null, {}, 'x'.repeat(81)]) {
    v = base();
    v.actors.P01.priorActions = { did: [], saw: [{ fragment: 'A32', recognizedFrom: source }] };
    bads.push([`非法认源 ${JSON.stringify(source)}`, v]);
  }
  v = base();
  v.actors.P01.priorActions = { did: [], saw: [{ fragment: 'A32', recognizedFrom: 'P01' }] };
  bads.push(['认源为本人', v]);

  // 合法姓名边界：80 单元、特殊保留名
  v = base();
  v.actors.P01.priorActions = { did: [], saw: [{ fragment: 'A32', recognizedFrom: 'x'.repeat(80) }] };
  assert.equal(parsed(v).actors.P01.priorActions.saw[0].recognizedFrom.length, 80);
  v = base();
  v.actors.P01.priorActions = { did: [], saw: [{ fragment: 'A32', recognizedFrom: '__proto__' }] };
  assert.equal(parsed(v).actors.P01.priorActions.saw[0].recognizedFrom, '__proto__');

  // 有投影的个人姓名必须合法；旧材料无投影时保持旧口径不收紧
  v = base();
  v.actors[' P01'] = {
    actor: ' P01',
    said: [],
    heard: [],
    duplicateHolder: false,
    priorActions: { did: [{ text: 'A32-A33' }], saw: [] },
  };
  delete v.actors.P01;
  bads.push(['有投影的非法个人姓名', v]);

  const oldSpaceName = legacySnapshot();
  oldSpaceName.actors = {
    ' P01': { actor: ' P01', said: [{ text: 'S31' }], heard: [], duplicateHolder: false },
  };
  assert.equal(parsed(oldSpaceName).actors[' P01'].actor, ' P01', '旧材料姓名口径不得收紧');

  for (const [label, raw] of bads) {
    assert.equal(parseStageTrialSceneSnapshotExpected(raw), undefined, `${label} 必须拒绝`);
  }
});

test('D12｜异常输入安全返回无效，不抛出也不泄漏', () => {
  for (const raw of [undefined, null, 0, 'x', true, [], () => {}, Symbol('d')]) {
    assert.equal(parseStageTrialSceneSnapshotExpected(raw), undefined);
  }

  // 顶层 getter 抛错
  const throwing = legacySnapshot();
  Object.defineProperty(throwing, 'actors', {
    enumerable: true,
    get() { throw new Error('P06_D_BOOM'); },
  });
  assert.equal(parseStageTrialSceneSnapshotExpected(throwing), undefined, '顶层 getter 异常必须安全返回无效');

  // 投影内部 getter 抛错
  const nested = withActionDigest(legacySnapshot(), DIGEST_A);
  const actions = { did: [{ text: 'A32-A33' }], saw: [] };
  Object.defineProperty(actions, 'did', {
    enumerable: true,
    get() { throw new Error('P06_D_BOOM'); },
  });
  nested.actors.P01.priorActions = actions;
  assert.equal(parseStageTrialSceneSnapshotExpected(nested), undefined, '投影 getter 异常必须安全返回无效');

  // 代理 ownKeys 抛错
  const proxied = withActionDigest(legacySnapshot(), DIGEST_A);
  proxied.actors.P01.priorActions = new Proxy(
    { did: [], saw: [] },
    { ownKeys() { throw new Error('P06_D_BOOM'); } },
  );
  assert.equal(parseStageTrialSceneSnapshotExpected(proxied), undefined, '代理 ownKeys 异常必须安全返回无效');

  // 已撤销代理
  const revoked = withActionDigest(legacySnapshot(), DIGEST_A);
  const revocable = Proxy.revocable({ did: [{ text: 'A32-A33' }], saw: [] }, {});
  revocable.revoke();
  revoked.actors.P01.priorActions = revocable.proxy;
  assert.equal(parseStageTrialSceneSnapshotExpected(revoked), undefined, '已撤销代理必须安全返回无效');

  // 顶层代理 get 抛错
  const rootProxy = new Proxy(legacySnapshot(), {
    get(target, prop, receiver) {
      if (prop === 'actors') throw new Error('P06_D_BOOM');
      return Reflect.get(target, prop, receiver);
    },
  });
  assert.equal(parseStageTrialSceneSnapshotExpected(rootProxy), undefined, '顶层代理异常必须安全返回无效');

  // 坏输入之后仍能正常解析合法快照（无残留状态、无异常泄漏）
  const okRaw = withActionDigest(legacySnapshot(), DIGEST_A);
  okRaw.actors.P01.priorActions = { did: [{ text: 'A32-A33' }], saw: [] };
  assert.equal(parsed(okRaw).actors.P01.priorActions.did[0].text, 'A32-A33');
});

test('D13｜冻结对象、特殊角色名、深复制与原型安全', () => {
  const raw = withActionDigest(legacySnapshot(), DIGEST_A);
  const actors = {};
  const materialOf = (actor, priorActions) => ({
    actor,
    said: [{ text: `S-${actor}` }],
    heard: [],
    duplicateHolder: false,
    ...(priorActions === undefined ? {} : { priorActions }),
  });
  // 以 defineProperty 构造真正的自有 __proto__ 键；constructor/toString 也作为普通角色名
  Object.defineProperty(actors, '__proto__', {
    value: materialOf('__proto__', { did: [], saw: [{ fragment: 'A32', recognizedFrom: 'P01' }] }),
    enumerable: true,
    writable: true,
    configurable: true,
  });
  actors.constructor = materialOf('constructor', { did: [{ text: 'A32-A33' }], saw: [] });
  actors.toString = materialOf('toString', { did: [], saw: [{ fragment: 'A33' }] });
  actors.P01 = materialOf('P01', { did: [{ text: 'A32-A33' }], saw: [] });
  raw.actors = actors;

  const before = JSON.stringify(raw);
  deepFreeze(raw);
  assert.equal(Object.isFrozen(raw), true);
  assert.equal(Object.isFrozen(raw.actors['__proto__'].priorActions.saw[0]), true);

  const result = parsed(raw, '冻结特殊键快照');
  assert.equal(Object.getPrototypeOf(result.actors), Object.prototype, '输出不得被 __proto__ 污染原型');
  assert.equal(Object.getPrototypeOf(result.actors['__proto__']), Object.prototype);
  assert.equal(Object.hasOwn(result.actors, '__proto__'), true);
  assert.equal(Object.hasOwn(result.actors, 'constructor'), true);
  assert.equal(Object.hasOwn(result.actors, 'toString'), true);
  assert.deepEqual(Object.keys(result.actors).sort(), ['P01', '__proto__', 'constructor', 'toString'].sort());
  assert.equal(result.actors['__proto__'].actor, '__proto__');
  assert.equal(result.actors.constructor.actor, 'constructor');
  assert.deepEqual(result.actors['__proto__'].priorActions, {
    did: [],
    saw: [{ fragment: 'A32', recognizedFrom: 'P01' }],
  });
  assert.equal(Object.hasOwn(result.actors['__proto__'].priorActions.saw[0], 'recognizedFrom'), true);
  assert.deepEqual(result.actors.toString.priorActions, { did: [], saw: [{ fragment: 'A33' }] });
  assert.equal(Object.hasOwn(result.actors.toString.priorActions.saw[0], 'recognizedFrom'), false);
  assert.equal(Object.hasOwn(result.actors, 'polluted'), false);
  assert.equal(Object.hasOwn(Object.prototype, 'actor'), false, '不得污染 Object.prototype');

  // 深复制：所有新节点与输入不共享引用；改输出不回写冻结输入
  const original = raw.actors['__proto__'].priorActions;
  assert.notEqual(result.actors['__proto__'], raw.actors['__proto__']);
  assert.notEqual(result.actors['__proto__'].priorActions, original);
  assert.notEqual(result.actors['__proto__'].priorActions.did, original.did);
  assert.notEqual(result.actors['__proto__'].priorActions.saw, original.saw);
  assert.notEqual(result.actors['__proto__'].priorActions.saw[0], original.saw[0]);
  result.actors['__proto__'].priorActions.saw[0].fragment = 'CHANGED';
  result.actors['__proto__'].priorActions.did.push({ text: 'PUSHED' });
  assert.equal(original.saw[0].fragment, 'A32', '改输出不得回写输入');
  assert.equal(original.did.length, 0);
  assert.equal(JSON.stringify(raw), before, '冻结输入整体保持原样');

  // 特殊键也参与比较：摘要或 __proto__ 角色投影变化都判不等
  const originalRaw = JSON.parse(before);
  const parsedRaw = parsed(originalRaw);
  assert.equal(sameStageTrialSceneSnapshot(parsedRaw, parsed(JSON.parse(before))), true);
  assert.equal(sameStageTrialSceneSnapshot(result, parsedRaw), false, '刚改过输出，应与原快照不等');
  const changedSpecial = JSON.parse(before);
  changedSpecial.actors.__proto__.priorActions.saw[0].recognizedFrom = 'P02';
  assert.equal(
    sameStageTrialSceneSnapshot(parsedRaw, parsed(changedSpecial)),
    false,
    '特殊键角色的投影变化必须被发现',
  );
  const changedDigest = JSON.parse(before);
  changedDigest.actionDigest = DIGEST_B;
  assert.equal(sameStageTrialSceneSnapshot(parsedRaw, parsed(changedDigest)), false, '摘要变化必须被发现');
});

test('D14｜046b 投影组合：合法匿名/具名、两桶、次序与摘要一并保真', () => {
  const versionId = 'ver-d-001';
  const record = {
    version: 1,
    entries: [
      {
        actor: 'P01',
        text: 'A32-A33',
        saw: [
          { holder: 'P03', fragment: 'A32' },
          { holder: 'P04', fragment: 'A33', recognizedFrom: 'P01' },
        ],
      },
      {
        actor: 'P02',
        text: 'S31',
        saw: [{ holder: 'P01', fragment: 'S31', recognizedFrom: 'P02' }],
      },
    ],
  };
  const digest = actionsDigest(versionId, record);
  const expected = {
    P01: { did: [{ text: 'A32-A33' }], saw: [{ fragment: 'S31', recognizedFrom: 'P02' }] },
    P02: { did: [{ text: 'S31' }], saw: [] },
    P03: { did: [], saw: [{ fragment: 'A32' }] },
    P04: { did: [], saw: [{ fragment: 'A33', recognizedFrom: 'P01' }] },
  };
  const raw = legacySnapshot();
  raw.actionDigest = digest;
  raw.actors.P04 = { actor: 'P04', said: [], heard: [], duplicateHolder: false };
  for (const actor of Object.keys(expected)) {
    const projection = projectTrialActions(record, actor);
    assert.deepEqual(projection, expected[actor], `${actor} 的 046b 投影应等于自造期望`);
    raw.actors[actor].priorActions = projection;
  }

  const result = parsed(raw);
  assert.equal(result.actionDigest, digest);
  assert.equal(result.actionDigest, actionsDigest(versionId, record));
  for (const actor of Object.keys(expected)) {
    assert.deepEqual(result.actors[actor].priorActions, expected[actor], `${actor} 投影须逐项保真`);
  }
  assert.equal(Object.hasOwn(result.actors.P03.priorActions.saw[0], 'recognizedFrom'), false);
  assert.equal(result.actors.P04.priorActions.saw[0].recognizedFrom, 'P01');
  assert.notEqual(result.actors.P01.priorActions, raw.actors.P01.priorActions, '投影须去除引用');

  // 同版重读相等；同文多一行、匿名变具名、另版摘要任一变化都不相等
  assert.equal(sameStageTrialSceneSnapshot(result, parsed(clone(raw))), true);
  const extraRow = clone(raw);
  extraRow.actors.P01.priorActions.did = [{ text: 'A32-A33' }, { text: 'A32-A33' }];
  assert.equal(sameStageTrialSceneSnapshot(result, parsed(extraRow)), false, '同文多一行必须不相等');
  const named = clone(raw);
  named.actors.P03.priorActions.saw = [{ fragment: 'A32', recognizedFrom: 'P01' }];
  assert.equal(sameStageTrialSceneSnapshot(result, parsed(named)), false, '匿名变具名必须不相等');
  const digestChanged = clone(raw);
  digestChanged.actionDigest = actionsDigest(versionId, {
    version: 1,
    entries: [{ actor: 'P09', text: 'A90', saw: [] }],
  });
  assert.equal(sameStageTrialSceneSnapshot(result, parsed(digestChanged)), false, '另版摘要必须不相等');
});

test('D15｜trialSceneActorMap 对特殊角色名保留自有键且不污染原型', () => {
  const materials = [
    { actor: '__proto__', said: [], heard: [], duplicateHolder: false },
    { actor: 'constructor', said: [], heard: [], duplicateHolder: false },
    { actor: 'hasOwnProperty', said: [], heard: [], duplicateHolder: false },
  ];
  const map = trialSceneActorMap(materials);
  assert.equal(Object.getPrototypeOf(map), Object.prototype);
  for (const material of materials) {
    assert.equal(Object.hasOwn(map, material.actor), true, `${material.actor} 必须是自有键`);
    assert.equal(map[material.actor], material);
  }
  assert.equal(Object.hasOwn(map, 'polluted'), false);
  assert.equal(Object.hasOwn(Object.prototype, 'actor'), false);
});
