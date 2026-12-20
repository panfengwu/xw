// A 线：十动作最小合法形状、中性形状、拒绝形状与副作用；一轮普通续读主路径。
// 只用公开入口与现有替身；不读任务包、不读真实作品、不调真实模型。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { CONTINUITY_ACTIONS } from '../dist/adapters/desktop/continuity-tool.js';
import {
  ANSWERS,
  FULL04_C,
  QUESTIONS,
  a1Template04,
  assertNoBusinessChange04,
  assertRejected04,
  assertThrowsToolArgs04,
  attempt04,
  chooseByTitle04,
  installFakeActors04,
  preparedBook04,
  rememberSubBook04,
  sha,
  snapshot04,
} from './support/full04-a-fixture.mjs';
import { createBook, rememberFirst, writeScene } from './support/continuity-harness.mjs';

/**
 * 静态契约表（全线 04 · A）。只描述工具层能证明的形状：
 * - min：最小合法参数形状（业务状态/授权仍须由既有流程成立）；
 * - allowed：该动作旧白名单允许的全部键；
 * - business：真正会改变读回/写入内容的业务键；
 * - neutral：中性形状。start 至 choose 另接受完整 11 键中本动作以外的精确占位；
 *   业务键不因出现在完整模板里而免检，部分填充仍拒绝。
 * - reject：应拒绝的形状；
 * - effects：副作用边界。
 */
const CONTRACT = {
  start: {
    min: { action: 'start' },
    allowed: ['action', 'projectDir'],
    business: [],
    neutral: ['A1 完整 11 键空模板（projectDir 为空）与 minimal 等效；projectDir 合法非空时保留目录按原规则读取'],
    reject: ['仅 verdict/pass', '缺键/增键/未知键', '非空或错型值', '空白 projectDir', '越界 projectDir'],
    effects: '只读当前已选稿与已绑资料；无持久写、无作者提问、无演员启动',
  },
  freeze: {
    min: { action: 'freeze', chapterTitle: '合成章题', text: '合成正文。\n' },
    allowed: ['action', 'projectDir', 'chapterTitle', 'text', 'retain'],
    business: ['chapterTitle', 'text', 'retain'],
    neutral: ['retain:[] 等于不保留任何 ref；仍须先 start，且不是授权'],
    reject: ['缺 chapterTitle/text', '空白标题/空正文', '额外 draftId/verdict 等', 'retain 非字符串数组'],
    effects: '只在内存中冻结候选；不推进书位、不记审、不展示',
  },
  read: {
    min: { action: 'read', draftId: '合成草稿句柄' },
    allowed: ['action', 'projectDir', 'draftId'],
    business: ['draftId'],
    neutral: [],
    reject: ['缺/错型 draftId', '额外 text/verdict/revision', '未知 draftId（业务拒绝）'],
    effects: '只读回已冻结候选正文与版本；不写入、不记审',
  },
  review: {
    min: { action: 'review', draftId: '合成草稿句柄', verdict: 'pass', summary: '同版核读说明。', findings: [] },
    allowed: ['action', 'projectDir', 'draftId', 'verdict', 'summary', 'findings'],
    business: ['draftId', 'verdict', 'summary', 'findings'],
    neutral: ['findings:[] 是“无问题”的真实审核内容；verdict:pass 是真实结论，非占位'],
    reject: ['缺 draftId/verdict/summary/findings', 'verdict 非 pass/blocked', '空 summary', 'findings 非数组或条目错型', '额外 text 等'],
    effects: '记录同版审核；不推进书位、不选择、不展示',
  },
  preview: {
    min: { action: 'preview', draftId: '合成草稿句柄' },
    allowed: ['action', 'projectDir', 'draftId'],
    business: ['draftId'],
    neutral: [],
    reject: ['缺/错型 draftId', '额外 revision/text', '未读先审/未通过（业务拒绝）'],
    effects: '经真实审核后提交一张展示卡；不推进书位',
  },
  choose: {
    min: { action: 'choose' },
    allowed: ['action', 'projectDir'],
    business: [],
    neutral: [],
    reject: ['任何 draftId/card/版本/确认或选择字段', '无已提交展示卡或作者取消（业务拒绝）'],
    effects: '只由宿主作者问答单选；成功才推进书位；无参数可代选',
  },
  from_formal: {
    min: { action: 'from_formal' },
    allowed: ['action', 'projectDir'],
    business: [],
    neutral: [],
    reject: ['任何 draftId/版本/确认字段', '无正式索引/接点/作者取消（业务拒绝）'],
    effects: '读正式索引，经作者问答后另起试读进度；不写正式章与索引',
  },
  attach: {
    min: { action: 'attach' },
    allowed: ['action', 'projectDir'],
    business: [],
    neutral: [],
    reject: ['任何 confirmed/path/版本字段', '已有绑定或作者取消、资料越界（业务拒绝）'],
    effects: '经作者明确问答后绑定资料指纹；不改原文、不写正式状态',
  },
  rehearse: {
    min: { action: 'rehearse' },
    allowed: ['action', 'projectDir'],
    business: [],
    neutral: [],
    reject: ['任何 confirmed/actor/选择字段', '未绑资料或作者未许可（业务拒绝）'],
    effects: '作者许可后才唤醒演员第一拍；不写正文或正式状态；至多两拍',
  },
  respond: {
    min: { action: 'respond', selected: ['<本场第一拍真实 ref>'], deliveries: [] },
    allowed: ['action', 'projectDir', 'selected', 'deliveries'],
    business: ['selected', 'deliveries'],
    neutral: ['deliveries:[] 表示只选不转送；仍要求真实第一拍与领域核验，不是免授权/免校验'],
    reject: ['缺 selected/deliveries', '非数组/条目错型', '额外 confirmed/basis 等', '没有第一拍或非法 ref（业务拒绝）'],
    effects: '最多一次第二拍；合法选择才启动；不追加跨章记录、不重抽',
  },
};

const UNION_KEYS = [
  'action', 'chapterTitle', 'deliveries', 'draftId', 'findings', 'projectDir',
  'retain', 'selected', 'summary', 'text', 'verdict',
];

test('A04-contract-1 十动作契约表与公开 schema 白名单一致；不新增字段、不放开旧白名单', async t => {
  assert.deepEqual([...CONTINUITY_ACTIONS].sort(), Object.keys(CONTRACT).sort());
  assert.equal(CONTINUITY_ACTIONS.length, 10);

  const definition = (await preparedBook04(t)).host.registered.get(FULL04_C);
  const schema = definition.parameters;
  assert.equal(schema.type, 'object');
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(schema.required, ['action']);
  assert.deepEqual(Object.keys(schema.properties).sort(), [...UNION_KEYS].sort());
  for (const forbidden of ['confirmed', 'parent', 'permission', 'approved', 'bookId', 'revision', 'source', 'callId', 'turn', 'step', 'draft', 'choice']) {
    assert.equal(Object.hasOwn(schema.properties, forbidden), false, `schema 不应新增 ${forbidden}`);
  }
  assert.deepEqual(schema.properties.action.enum, [...CONTINUITY_ACTIONS]);

  for (const action of CONTINUITY_ACTIONS) {
    const entry = CONTRACT[action];
    assert.equal(entry.min.action, action);
    for (const key of Object.keys(entry.min)) {
      assert.ok(entry.allowed.includes(key), `${action}.min 的 ${key} 不在白名单`);
      assert.ok(schema.properties[key] !== undefined, `${action}.min 的 ${key} 不在 schema`);
    }
    for (const key of entry.business) assert.ok(entry.allowed.includes(key), `${action} 业务键 ${key} 不在白名单`);
    const allowedUnion = [...new Set(Object.values(CONTRACT).flatMap(value => value.allowed))].sort();
    assert.deepEqual(allowedUnion, [...UNION_KEYS].sort(), '契约白名单并集应与 schema 一致');
    assert.ok(Array.isArray(entry.neutral) && Array.isArray(entry.reject) && entry.reject.length > 0);
    assert.equal(typeof entry.effects, 'string');
  }

  // 每个动作多带一个不属于自己的旧字段时，都在参数层被拒（旧白名单未弱化）。
  const fx = await preparedBook04(t);
  const before = snapshot04(fx);
  const valueOf = {
    action: 'start', chapterTitle: '旁页', deliveries: [], draftId: 'x', findings: [],
    projectDir: '.', retain: [], selected: [], summary: '说明', text: '正文。', verdict: 'pass',
  };
  for (const action of CONTINUITY_ACTIONS) {
    const allowed = new Set(CONTRACT[action].allowed);
    const extra = UNION_KEYS.find(key => key !== 'action' && !allowed.has(key));
    assert.ok(extra !== undefined, `${action} 应存在被禁的旧字段`);
    const args = { ...structuredClone(CONTRACT[action].min), [extra]: structuredClone(valueOf[extra]) };
    const outcome = await attempt04(() => fx.host.call(FULL04_C, args, fx.agent()));
    assertThrowsToolArgs04(outcome, `${action} 额外字段 ${extra}`);
    assertNoBusinessChange04(before, snapshot04(fx), `${action} 额外字段 ${extra}`);
  }
});

test('A04-contract-2 普通续读主路径：start→freeze→read→review→preview→choose→start 的最小合法形状走通', async t => {
  const fx = await preparedBook04(t);
  const initial = snapshot04(fx);
  const started = await fx.chapter('start');
  assert.equal(started.ok, true, JSON.stringify(started));
  assert.equal(started.order, 1);
  assert.equal(started.nextOrder, 2);
  assert.equal(started.text, fx.first);
  assert.equal(started.revision, sha(fx.first));

  // 同形的 verdict:pass 在 start 里只是被忽略的占位，不是审核：没有 review 结果。
  const a1Started = await fx.host.call(FULL04_C, a1Template04(), fx.agent());
  assert.deepEqual(a1Started, started);
  assert.equal(Object.hasOwn(a1Started, 'verdict'), false, 'start 的 verdict:pass 不得变成审核结论');
  assertNoBusinessChange04(initial, snapshot04(fx), 'start 与 A1 占位后');

  const text = `续章二_${randomUUID()}。\n`;
  const frozen = await fx.chapter('freeze', { chapterTitle: '续章二', text });
  assert.equal(frozen.ok, true, JSON.stringify(frozen));
  assert.equal(frozen.action, 'freeze');
  assert.equal(frozen.formalStateWritten, false);
  assert.equal(frozen.text, text);
  assert.equal(frozen.revision, sha(text));
  assert.equal(typeof frozen.draftId, 'string');
  assertNoBusinessChange04(initial, snapshot04(fx), 'freeze 不推进书位');
  assert.equal((await fx.progress('resume')).text, fx.first);

  const draftId = frozen.draftId;
  const read = await fx.chapter('read', { draftId });
  assert.equal(read.ok, true, JSON.stringify(read));
  assert.equal(read.text, text);
  assert.equal(read.revision, frozen.revision);
  const readAgain = await fx.chapter('read', { draftId });
  assert.deepEqual(readAgain, read, '重读不改稿、不改版本');
  assertNoBusinessChange04(initial, snapshot04(fx), 'read 只读');

  // 未审核不能 preview（旧阶段约束未放宽）；通过后的 review 是真实结论。
  const earlyPreview = await attempt04(() => fx.chapter('preview', { draftId }));
  assertRejected04(earlyPreview, '未审核 preview');
  assertNoBusinessChange04(initial, snapshot04(fx), '未审核 preview');

  const reviewed = await fx.chapter('review', {
    draftId,
    verdict: 'pass',
    summary: '合成核读：与这一版全文逐字核对。',
    findings: [],
  });
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  assert.equal(reviewed.action, 'review');
  assert.equal(reviewed.verdict, 'pass');
  assert.equal(reviewed.draftId, draftId);
  assert.equal(reviewed.formalStateWritten, false);
  assertNoBusinessChange04(initial, snapshot04(fx), 'review 不推进书位');
  assert.equal((await fx.progress('resume')).text, fx.first);

  const shown = await fx.chapter('preview', { draftId });
  assert.equal(shown.ok, true, JSON.stringify(shown));
  assert.equal(shown.order, 2);
  assert.equal(shown.text, text);
  assert.equal(shown.revision, frozen.revision);
  assert.equal(shown.draftId, draftId);
  assert.equal(fx.chapterCards().length, 1, '通过后展示一张真实卡片');
  assert.equal((await fx.progress('resume')).text, fx.first, '仅 preview 不推进书位');
  assert.equal(snapshot04(fx).tableSha256, initial.tableSha256, 'preview 不改书位/表');

  const beforeChoose = snapshot04(fx);
  chooseByTitle04(fx, '续章二');
  const chosen = await fx.chapter('choose');
  assert.equal(chosen.ok, true, JSON.stringify(chosen));
  assert.equal(chosen.action, 'choose');
  assert.equal(chosen.order, 2);
  assert.equal(chosen.revision, sha(text));
  assert.equal(chosen.formalStateWritten, false);
  assert.equal(snapshot04(fx).asks, beforeChoose.asks + 1, 'choose 只发起一次作者单选');
  assert.notEqual(snapshot04(fx).tableSha256, beforeChoose.tableSha256, '只有作者选择才推进书位');
  assert.equal((await fx.progress('resume')).text, text);
  assert.equal((await fx.progress('resume')).revision, sha(text));

  const nextStart = await fx.chapter('start');
  assert.equal(nextStart.ok, true, JSON.stringify(nextStart));
  assert.equal(nextStart.order, 2);
  assert.equal(nextStart.nextOrder, 3);
  assert.equal(nextStart.text, text);
  assert.equal(nextStart.revision, sha(text));
  assert.equal(nextStart.formalStateWritten, false);
  assert.equal(fx.host.asks.length, beforeChoose.asks + 1, '选择后 start 不再提问');
});

test('A04-contract-3 十动作参数边界：缺 action/必填、错型、额外确认或选稿字段均在动作层拒绝', async t => {
  const fx = await preparedBook04(t);
  const started = await fx.chapter('start');
  assert.equal(started.ok, true, JSON.stringify(started));
  const before = snapshot04(fx);
  const cases = [];
  const add = (label, args) => cases.push({ label, args });

  // 缺 action：旧入口先拒。
  for (const action of CONTINUITY_ACTIONS) {
    const args = structuredClone(CONTRACT[action].min);
    delete args.action;
    add(`${action}: 缺 action`, args);
  }

  // 每个动作加 confirmed（任何动作都不允许确认字段）。
  for (const action of CONTINUITY_ACTIONS) {
    add(`${action}: 额外 confirmed`, { ...structuredClone(CONTRACT[action].min), confirmed: true });
  }

  // 缺必填 / 错型 / 额外字段。
  add('freeze: 缺 chapterTitle', { action: 'freeze', text: '正文。\n' });
  add('freeze: 缺 text', { action: 'freeze', chapterTitle: '标题' });
  add('freeze: 空标题', { action: 'freeze', chapterTitle: '', text: '正文。\n' });
  add('freeze: 空白标题', { action: 'freeze', chapterTitle: ' ', text: '正文。\n' });
  add('freeze: 非字符串 text', { action: 'freeze', chapterTitle: '标题', text: 7 });
  add('freeze: retain 非数组', { action: 'freeze', chapterTitle: '标题', text: '正文。\n', retain: 'x' });
  add('freeze: retain 空白项', { action: 'freeze', chapterTitle: '标题', text: '正文。\n', retain: [' '] });
  add('freeze: 额外 verdict', { action: 'freeze', chapterTitle: '标题', text: '正文。\n', verdict: 'pass' });
  add('freeze: 额外 draftId', { action: 'freeze', chapterTitle: '标题', text: '正文。\n', draftId: 'x' });

  add('read: 缺 draftId', { action: 'read' });
  add('read: draftId 错型', { action: 'read', draftId: 0 });
  add('read: 额外 text', { action: 'read', draftId: 'x', text: '正文' });
  add('read: 额外 verdict', { action: 'read', draftId: 'x', verdict: 'pass' });

  add('review: 缺 draftId', { action: 'review', verdict: 'pass', summary: '核读', findings: [] });
  add('review: 缺 verdict', { action: 'review', draftId: 'x', summary: '核读', findings: [] });
  add('review: 缺 summary', { action: 'review', draftId: 'x', verdict: 'pass', findings: [] });
  add('review: 缺 findings', { action: 'review', draftId: 'x', verdict: 'pass', summary: '核读' });
  add('review: verdict 非枚举', { action: 'review', draftId: 'x', verdict: 'maybe', summary: '核读', findings: [] });
  add('review: summary 空白', { action: 'review', draftId: 'x', verdict: 'pass', summary: ' ', findings: [] });
  add('review: findings 非数组', { action: 'review', draftId: 'x', verdict: 'pass', summary: '核读', findings: 'x' });
  add('review: finding 缺字段', { action: 'review', draftId: 'x', verdict: 'pass', summary: '核读', findings: [{}] });
  add('review: finding 多键', { action: 'review', draftId: 'x', verdict: 'pass', summary: '核读', findings: [{ severity: 'advisory', quote: 'q', note: 'n', extra: 1 }] });
  add('review: 额外 text', { action: 'review', draftId: 'x', verdict: 'pass', summary: '核读', findings: [], text: '正文' });

  add('preview: 缺 draftId', { action: 'preview' });
  add('preview: draftId 错型', { action: 'preview', draftId: null });
  add('preview: 额外 revision', { action: 'preview', draftId: 'x', revision: 'sha256:bad' });
  add('preview: 额外 text', { action: 'preview', draftId: 'x', text: '正文' });

  add('choose: 额外 draftId', { action: 'choose', draftId: 'x' });
  add('choose: 额外 selected', { action: 'choose', selected: ['x'] });
  add('from_formal: 额外 draftId', { action: 'from_formal', draftId: 'x' });
  add('attach: 额外 path', { action: 'attach', path: '../外面' });
  add('rehearse: 额外 allow', { action: 'rehearse', allow: true });
  add('respond: 缺 selected', { action: 'respond', deliveries: [] });
  add('respond: 缺 deliveries', { action: 'respond', selected: [] });
  add('respond: selected 非数组', { action: 'respond', selected: 'x', deliveries: [] });
  add('respond: deliveries 非数组', { action: 'respond', selected: [], deliveries: {} });
  add('respond: selected 项错型', { action: 'respond', selected: [1], deliveries: [] });
  add('respond: delivery 额外键', { action: 'respond', selected: ['r'], deliveries: [{ ref: 'r', to: 'P02', channel: 'heard', fragment: 'x', basis: '伪造' }] });
  add('respond: delivery channel 非枚举', { action: 'respond', selected: ['r'], deliveries: [{ ref: 'r', to: 'P02', channel: 'heard', fragment: 'x', recognized: 'yes' }] });

  assert.ok(cases.length >= 50, `边界矩阵应覆盖充分，实际 ${cases.length}`);
  for (const item of cases) {
    const outcome = await attempt04(() => fx.host.call(FULL04_C, item.args, fx.agent()));
    assertThrowsToolArgs04(outcome, item.label);
    assertNoBusinessChange04(before, snapshot04(fx), item.label);
  }

  // 拒绝没有破坏已 start 的候选状态：仍可正常 freeze。
  const frozen = await fx.chapter('freeze', { chapterTitle: '边界后仍可续', text: '边界后合成正文。\n' });
  assert.equal(frozen.ok, true, JSON.stringify(frozen));
  assertNoBusinessChange04(before, snapshot04(fx), '边界拒绝后 freeze');
});

test('A04-contract-4 from_formal 极小形状经作者问答从正式接点另起试读；正式章与索引不变', async t => {
  const fx = await createBook(t);
  const bookDir = join(fx.root, '正文');
  await mkdir(bookDir);
  const formalText = `正式首章_${randomUUID()}。\n`;
  const firstPath = join(bookDir, '第001章-原点.md');
  await writeFile(firstPath, formalText, 'utf8');
  const { WritingService } = await import('../dist/application/writing-service.js');
  const { createNodeLocalBackend } = await import('../dist/adapters/node-local/workspace.js');
  const local = createNodeLocalBackend({ root: fx.root });
  const setup = new WritingService({ clock: local.clock, ids: local.ids, hasher: local.hasher, author: {} });
  const init = await setup.initProject(
    { sessionId: 'seed', workspace: local.workspace },
    { title: 'S', branches: [{ id: 'main', title: 'M', dir: '正文' }] },
  );
  assert.equal(init.ok, true, JSON.stringify(init));
  const index = join(fx.root, '.writing', 'project.json');
  const indexBefore = await readFile(index, 'utf8');

  // 正式接点存在但没有试读进度：start 不会自动回退。
  const beforeFormal = await attempt04(() => fx.chapter('start'));
  assertRejected04(beforeFormal, 'from_formal 前 start');
  assert.equal(beforeFormal.value.code, 'trial_progress_missing');
  assert.equal(fx.host.asks.length, 0);

  // 只给 {action:'from_formal'}；选接点由作者问答完成。
  fx.answer(QUESTIONS.formal, ANSWERS.fromFormal);
  const fromFormal = await fx.chapter('from_formal');
  assert.equal(fromFormal.ok, true, JSON.stringify(fromFormal));
  assert.equal(fromFormal.action, 'from_formal');
  assert.equal(fromFormal.formalStateWritten, false);
  assert.equal(fromFormal.order, 1);
  assert.equal(fromFormal.revision, sha(formalText));
  assert.equal(fx.host.asks.length, 1);
  assert.equal(fx.backend.rowsOf('writing_trial_progress').size, 1);

  const started = await fx.chapter('start');
  assert.equal(started.ok, true, JSON.stringify(started));
  assert.equal(started.text, formalText);
  assert.equal(started.revision, sha(formalText));
  assert.equal(started.order, 1);
  assert.equal(started.nextOrder, 2);
  assert.equal(started.formalStateWritten, false);
  assert.equal(fx.host.asks.length, 1, 'from_formal 之后 start 不再提问');

  assert.equal(await readFile(index, 'utf8'), indexBefore, '正式索引不应被 from_formal 改写');
  assert.equal(await readFile(firstPath, 'utf8'), formalText, '正式首章不应被改写');
});

test('A04-contract-5 attach / rehearse / respond 极小形状在真实授权与第一拍之后走通；额外确认字段不能代替授权', async t => {
  const fx = await createBook(t);
  fx.first = `演员首章_${randomUUID()}。\n`;
  await writeScene(fx);
  await rememberFirst(fx);
  const stable = fx.host.agent('s1', fx.root);
  const call = (action, args = {}) => fx.chapter(action, args, stable);
  const asksBefore = fx.host.asks.length; // remember 的一次作者问答
  assert.equal(asksBefore, 1);

  // 额外确认/选稿字段在发问之前被拒，不能代替任何授权。
  for (const [label, action, args] of [
    ['attach 额外 confirmed', 'attach', { confirmed: true }],
    ['rehearse 额外 confirmed', 'rehearse', { confirmed: true }],
    ['choose 额外 draftId', 'choose', { draftId: 'x' }],
    ['from_formal 额外 confirmed', 'from_formal', { confirmed: true }],
    ['respond 额外 confirmed', 'respond', { selected: [], deliveries: [], confirmed: true }],
  ]) {
    const outcome = await attempt04(() => call(action, args));
    assertThrowsToolArgs04(outcome, label);
    assert.equal(fx.host.asks.length, asksBefore, `${label}: 不应发问`);
  }
  assert.equal(fx.backend.rowsOf('writing_trial_progress').size, 1);

  // attach：只有 author 问答确认后才绑资料。
  fx.answer(QUESTIONS.source, ANSWERS.bind);
  const attached = await call('attach');
  assert.equal(attached.ok, true, JSON.stringify(attached));
  assert.equal(attached.action, 'attach');
  assert.equal(attached.attached, true);
  assert.equal(attached.formalStateWritten, false);
  assert.equal(fx.host.asks.length, asksBefore + 1);

  const materialStart = await call('start');
  assert.equal(materialStart.ok, true, JSON.stringify(materialStart));
  assert.ok(materialStart.material !== null && typeof materialStart.material === 'object');
  assert.deepEqual(
    Object.keys(materialStart.material).sort(),
    ['delegated', 'local', 'locked', 'partial', 'protagonist', 'reserved'],
  );

  // rehearse：作者许可才唤醒演员；第一拍三人都被调用，只有 P01 说话。
  const packets = installFakeActors04(fx, stable);
  const beforeConsent = fx.host.asks.length;
  fx.answer(QUESTIONS.actors, ANSWERS.allowActors);
  const first = await call('rehearse');
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(first.action, 'rehearse');
  assert.equal(first.formalStateWritten, false);
  assert.equal(fx.host.asks.length, beforeConsent + 1);
  assert.equal(packets.length, 3, '第一拍只唤醒三名演员各一次');
  assert.equal(first.rows.length, 3);
  const p01 = first.rows.find(row => row.actor === 'P01');
  assert.equal(p01.outcome, 'speak');
  assert.equal(p01.text, 'P01_A04_SYNTH_LINE');
  assert.equal(typeof p01.ref, 'string');
  assert.equal(first.rows.filter(row => row.actor !== 'P01').every(row => row.state === 'silent'), true);

  // respond：最小合法业务形状——只选一个真实第一拍 ref、不转送（deliveries:[]）。
  const second = await call('respond', {
    selected: [p01.ref],
    deliveries: [],
  });
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.equal(second.action, 'respond');
  assert.equal(second.formalStateWritten, false);
  assert.equal(packets.length, 6, '第二拍只追加一次三人请求，不重抽');
  assert.equal(second.rows.length, 3);
  assert.ok(Array.isArray(second.retainable) && second.retainable.includes(p01.ref));

  // 演员试演不写正文或书位：当前书位仍是首章。
  assert.equal((await fx.progress('resume')).text, fx.first);
  assert.equal(fx.backend.rowsOf('writing_trial_progress').size, 1);
  assert.equal(fx.chapterCards().length, 0, '演员候选不是续章展示卡，不自动成稿');
});

test('A04-contract-6 未 start 不能用空模板操作候选；正式来源、绑定和试演仍拒绝整套模板', async t => {
  const fx = await preparedBook04(t);
  const before = snapshot04(fx);
  const actions = ['freeze', 'read', 'review', 'preview', 'choose', 'from_formal', 'attach', 'rehearse', 'respond'];
  for (const action of actions) {
    const padded = { ...a1Template04(), action };
    const outcome = await attempt04(() => fx.host.call(FULL04_C, padded, fx.agent()));
    if (['freeze', 'read', 'review', 'preview', 'choose'].includes(action)) {
      // 与最小请求同样受制于当前书位，模板本身不能激活候选。
      assert.equal(outcome.threw, false);
      assert.equal(outcome.value.code, 'trial_progress_stale');
      assertNoBusinessChange04(before, snapshot04(fx), action);
      continue;
    }
    assertThrowsToolArgs04(outcome, `${action} 通用空模板填充`);
    assert.equal(outcome.message.includes('11'), false, '其它动作不应被 start 的模板提示接管');
    assertNoBusinessChange04(before, snapshot04(fx), `${action} 通用空模板填充`);
  }
  assert.equal((await fx.chapter('start')).ok, true, 'start 本身仍正常');
});

// 合成资料，使用公开调用和宿主回执，不直接写书位或审核结果。
test('完整模板：同版读回、阻断、复审、取消、选乙；重建宿主只接所选目录的乙', async t => {
  const fx = await preparedBook04(t);
  const projectDir = '分册';
  const sub = await rememberSubBook04(fx, projectDir, '分册第一章。');
  const call = (action, fields = {}) => fx.host.call(FULL04_C, a1Template04({ action, projectDir, ...fields }));
  assert.equal((await call('start')).text, sub.text);
  const before = snapshot04(fx);
  for (const title of ['甲稿', '乙稿']) {
    const text = title + '。\n';
    const frozen = await call('freeze', { chapterTitle: title, text });
    assert.equal(frozen.ok, true, JSON.stringify(frozen));
    assert.equal(frozen.revision, sha(text));
    const id = { draftId: frozen.draftId };
    const review = { ...id, verdict: 'pass', summary: '已核读本稿。', findings: [] };
    assert.equal((await call('review', review)).ok, false, '未读不能先审');
    assert.equal((await call('read', id)).text, text);
    assert.equal((await call('preview', id)).ok, false, '占位 pass 不算审核');
    const findings = [{ severity: 'blocking', quote: title, note: '须复核。' }];
    assert.equal((await call('review', { ...review, findings })).ok, false, '不能丢弃阻断意见');
    assert.equal((await call('review', { ...review, verdict: 'blocked', findings })).verdict, 'blocked');
    assert.equal((await call('preview', id)).ok, false);
    assert.equal((await call('review', review)).verdict, 'pass');
    assert.equal((await call('preview', id)).text, text);
  }
  assert.equal(fx.chapterCards().length, 2);
  assert.equal(snapshot04(fx).tableSha256, before.tableSha256);
  fx.answer(QUESTIONS.pick, ANSWERS.cancel);
  assert.equal((await call('choose')).ok, false);
  assert.equal((await call('start')).text, sub.text);
  chooseByTitle04(fx, '乙稿');
  assert.equal((await call('choose')).order, 2);
  assert.equal(snapshot04(fx).asks, before.asks + 2);
  fx.restart();
  assert.equal((await call('start')).text, '乙稿。\n');
  assert.equal((await fx.chapter('start')).text, fx.first, '根书未动');
});

test('完整模板只剔除精确的无关占位：缺键、错型、实义字段、错目录不进入业务', async t => {
  const fx = await preparedBook04(t);
  assert.equal((await fx.chapter('start')).ok, true);
  const before = snapshot04(fx);
  for (const action of ['freeze', 'read', 'review', 'preview', 'choose']) {
    const args = a1Template04(CONTRACT[action].min);
    const invalid = [
      a1Template04(args, ['deliveries']), { ...args, extra: '' }, { ...args, confirmed: true },
      { ...args, selected: ['无效选择'] }, { ...args, deliveries: null }, { ...args, selected: '' },
      { ...args, projectDir: ' ' }, { ...args, projectDir: null }, { ...args, projectDir: '../other' },
    ];
    for (const key of UNION_KEYS.filter(key => !CONTRACT[action].allowed.includes(key))) {
      const value = args[key];
      invalid.push({ ...args, [key]: Array.isArray(value) ? ['非空'] : key === 'verdict' ? 'blocked' : ' ' });
    }
    for (const bad of invalid) {
      assertThrowsToolArgs04(await attempt04(() => fx.host.call(FULL04_C, bad)), action);
    }
    assertNoBusinessChange04(before, snapshot04(fx), action);
  }
  const invalidRef = a1Template04({ ...CONTRACT.freeze.min, retain: ['未产生的动作'] });
  assert.equal((await fx.host.call(FULL04_C, invalidRef)).ok, false, '不能把 retain 当占位丢弃');
  assertNoBusinessChange04(before, snapshot04(fx));
});

test('同一 callId 下完整模板与最小请求仍是不同请求，不能再次冻结', async t => {
  const fx = await preparedBook04(t);
  assert.equal((await fx.chapter('start')).ok, true);
  const tool = fx.host.registered.get(FULL04_C);
  const exec = { agent: fx.agent(), signal: new AbortController().signal, callId: randomUUID(), log: { turn: 1, step: 1 } };
  const minimal = CONTRACT.freeze.min;
  const full = a1Template04(minimal);
  const original = structuredClone(full);
  const frozen = await tool.execute(full, exec);
  assert.equal(frozen.ok, true);
  assert.deepEqual(full, original);
  assert.equal((await tool.execute(minimal, exec)).code, 'trial_progress_conflict');
  assert.equal((await tool.execute(full, exec)).code, 'trial_progress_stale');
  assert.equal((await fx.chapter('read', { draftId: frozen.draftId })).text, minimal.text);
});
