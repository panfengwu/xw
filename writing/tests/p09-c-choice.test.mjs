/**
 * 并行 09 C｜作者选择与本人唯一经历（黑盒，真实临时项目/真实服务/真实绑定）。
 *
 * 全部材料是临时目录、合成编号与短串：真实 WritingService（stageTrialOnly）、真实
 * prepareBoundRehearsal、真实 writing_trial_bind、真实 Node 哈希端口与真实 openStageScene；
 * 作者问答用确定性脚本口，不调用真实模型/宿主作者/真实作品。只改临时项目，不读任务书当答案。
 *
 * 覆盖：真实绑定与正式 knowledge、原 prepare 与读取次数、读盘前后不变、本人一条与同伴无项、
 * 同文两条按实际点选、选项上限、memory 跳过不补齐、同号多行/错人/支线错、初筛条件、
 * 查询视图与场景/绑定漂移、作者取消与异常回答结构、回答时换记录号/内容、调用中止、非根目录。
 */

import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { WritingService } from '../dist/application/writing-service.js';
import { openStageScene } from '../dist/domain/actor-stage.js';
import { TRIAL_PREVIEW_CANCEL_LABEL } from '../dist/domain/continuation.js';
import { parseProjectIndex } from '../dist/domain/project.js';
import { applyKnowledgeChanges } from '../dist/index.js';
import { chooseTrialWitness } from '../dist/adapters/desktop/trial-witness-choice.js';
import { createFixture, writeChapters } from './support/fixtures.mjs';
import {
  P01,
  P02,
  bindTrial,
  callerFor,
  createActorHost,
  createPreview,
  entriesA,
  installSpeech,
  snapshot,
  changedKeys,
} from './support/bound-beat-fixture.mjs';

/* ------------------------------------------------------------------ */
/* 合成材料与通用夹具                                                  */
/* ------------------------------------------------------------------ */

const H1_TEXT = [
  '旧事一：P01看见Q71落在井边。',
  '旧事二：P01听见Q72敲了三下。',
  '旧事三：P01看见Q73翻过木牌。',
  '旧事四：P01听见Q74落在石阶。',
  '',
].join('\n');
const H2_TEXT = [
  '前章一：P01看见Q75停在门口。',
  '前章二：P01听见Q76喊了一声。',
  '前章三：P01看见Q77亮着灯。',
  '前章四：P01听见Q78关上木门。',
  '',
].join('\n');
const SIDE_TEXT = '旁支一：P01看见Q79倒在地上。\n';
const ALT_REV = `sha256:${'e'.repeat(64)}`;

const OLD = {
  k1: { quote: '旧事一：P01看见Q71落在井边。', perceived: 'Q71落在井边' },
  k2: { quote: '旧事二：P01听见Q72敲了三下。', perceived: 'Q72敲了三下' },
  k3: { quote: '旧事三：P01看见Q73翻过木牌。', perceived: 'Q73翻过木牌' },
  k4: { quote: '旧事四：P01听见Q74落在石阶。', perceived: 'Q74落在石阶' },
  k5: { quote: '前章一：P01看见Q75停在门口。', perceived: 'Q75停在门口' },
  k6: { quote: '前章二：P01听见Q76喊了一声。', perceived: 'Q76喊了一声' },
  k7: { quote: '前章三：P01看见Q77亮着灯。', perceived: 'Q77亮着灯' },
  side: { quote: '旁支一：P01看见Q79倒在地上。', perceived: 'Q79倒在地上' },
};

function stageService(fixture) {
  return new WritingService(
    {
      author: fixture.author,
      clock: fixture.backend.clock,
      ids: fixture.backend.ids,
      hasher: fixture.backend.hasher,
    },
    { stageTrialOnly: true },
  );
}

/** 计数包装：只转发原服务的三个读口，并记录每次实际调用。 */
function countedService(real) {
  const counts = { read: 0, query: 0, recheck: 0, queries: [] };
  return {
    counts,
    service: {
      readStageTrialSceneSnapshot: (...args) => {
        counts.read += 1;
        return real.readStageTrialSceneSnapshot(...args);
      },
      recheckStageTrialSceneSnapshot: (...args) => {
        counts.recheck += 1;
        return real.recheckStageTrialSceneSnapshot(...args);
      },
      queryActorKnowledge: (ctx, input) => {
        counts.query += 1;
        counts.queries.push({
          holder: input?.holder,
          continuationId: input?.continuationId,
          projectDir: input?.projectDir,
        });
        return real.queryActorKnowledge(ctx, input);
      },
    },
  };
}

/** 在计数包装外再变换查询结果（只改测试里看到的视图，不伪造 prepare 判据）。 */
function queryTransform(base, transform) {
  return {
    readStageTrialSceneSnapshot: (...args) => base.readStageTrialSceneSnapshot(...args),
    recheckStageTrialSceneSnapshot: (...args) => base.recheckStageTrialSceneSnapshot(...args),
    queryActorKnowledge: async (ctx, input) => transform(
      await base.queryActorKnowledge(ctx, input),
      ctx,
      input,
    ),
  };
}

/** 作者问答口：记录每个请求；handler 返回任意结构（可抛错）。 */
function questionPort(handler) {
  const asks = [];
  return {
    asks,
    async ask(request) {
      asks.push(request);
      return handler(request, asks.length);
    },
  };
}

/** 按当前选项下标选一项（-1 表示最后一项「取消本次开场」）。 */
function selectOption(index) {
  return request => {
    const question = request.questions[0];
    const option = question.options[index < 0 ? question.options.length + index : index];
    assert.ok(option, `没有下标 ${String(index)} 的选项`);
    return { answers: [{ id: question.id, selected: [option.label] }] };
  };
}

function witnessHarness(fixture, service, { respond, controller = new AbortController() } = {}) {
  const ctx = { sessionId: 'p09-c-session', workspace: fixture.backend.workspace };
  const agent = {
    id: 'p09-c-agent',
    session: { id: ctx.sessionId, header: { cwd: fixture.root } },
  };
  const questions = questionPort(respond ?? selectOption(0));
  return {
    ctx,
    agent,
    questions,
    controller,
    signal: controller.signal,
    deps: {
      service,
      hasher: fixture.backend.hasher,
      questions,
      agent,
      signal: controller.signal,
    },
  };
}

/** 用真实 openStageScene 生成绑定首拍；可替换身份项以构造漂移/坏参数。 */
function probeIdentity(binding, ctx, overrides = {}) {
  const source = binding.source;
  const base = {
    kind: 'stage-trial-bind',
    sceneId: 'p09-c-probe',
    sessionId: ctx.sessionId,
    workspaceKey: ctx.workspace.rootDisplay,
    registered: false,
    opening: false,
    projectId: source.projectId,
    branchId: source.branchId,
    predecessor: { ...source.predecessor },
    trialBinding: {
      trialTaskId: binding.trialTaskId,
      projectDir: source.projectDir,
      sourceContinuationId: source.sourceContinuationId,
      versionId: source.versionId,
      previewId: source.previewId,
      draftId: source.draftId,
      reviewId: source.reviewId,
      textSha256: binding.textSha256,
    },
  };
  return {
    ...base,
    ...overrides,
    predecessor: { ...base.predecessor, ...(overrides.predecessor ?? {}) },
    trialBinding: { ...base.trialBinding, ...(overrides.trialBinding ?? {}) },
  };
}

function makeScene(binding, ctx, {
  participants = [{ holder: P01, feedback: 'now' }, { holder: P02, feedback: 'now' }],
  identityOverrides = {},
  sceneInput = {},
} = {}) {
  const opened = openStageScene(
    probeIdentity(binding, ctx, identityOverrides),
    { location: '井边', participants, ...sceneInput },
    '2026-01-01T00:00:00.000Z',
  );
  assert.equal(opened.ok, true, `预验绑定首拍失败：${JSON.stringify(opened)}`);
  return opened.scene;
}

/** 两章主线 + 一条旁支的真实临时项目，经真实工具冻结预览并绑定到主线前章。 */
async function setupBound(t, { h1Text = H1_TEXT, h2Text = H2_TEXT, sideText = SIDE_TEXT } = {}) {
  const fixture = await createFixture({
    title: '并行09-C作者选择',
    branches: [
      {
        id: 'main',
        title: '主线',
        dir: '正文',
        chapters: { '第001章-旧事.md': h1Text, '第002章-前章.md': h2Text },
      },
      {
        id: 'side',
        title: '旁支',
        dir: '旁支',
        chapters: { '第001章-旁支.md': sideText },
      },
    ],
  });
  t.after(() => fixture.cleanup());
  const actorHost = createActorHost(t, fixture.root, { mode: 'stage' });
  const c = callerFor(actorHost.host, fixture.root);
  // 多支线时 writing_begin 只由作者选接点；这里由确定性作者选主线。
  actorHost.host.answerQueue.push(request => {
    const question = request.questions[0];
    assert.equal(question.id, 'predecessor');
    const option = question.options.find(item => item.label.startsWith('主线'));
    assert.ok(option, `没有主线接点：${JSON.stringify(question.options)}`);
    return { selected: [option.label] };
  });
  const version = await createPreview(c.call, '试读正文：只读；不采用。\n', { previews: 1 });
  // 真实绑定快照要求选定版的说听记录完整；用既有合法方式装一份，不涉及本线材料。
  await installSpeech(version.workPath, entriesA(), { recordPreviewId: version.previewIds[0] });
  const binding = await bindTrial(c.call, actorHost.host, { callId: 'p09-c-bind' });
  assert.equal(binding.ok, true, `绑定失败：${JSON.stringify(binding)}`);
  return { fixture, host: actorHost.host, c, version, binding };
}

/** 子目录作品（projectDir 非根）的真实绑定夹具。 */
async function setupSubdirBound(t) {
  const fixture = await createFixture({
    title: '并行09-C根项目',
    branches: [{ id: 'main', title: '主线', dir: '正文', chapters: { '第001章-根.md': '根章原文。\n' } }],
  });
  t.after(() => fixture.cleanup());
  await writeChapters(fixture.root, '作品/正文', {
    '第001章-旧事.md': H1_TEXT,
    '第002章-前章.md': H2_TEXT,
  });
  const init = await fixture.service.initProject(fixture.ctx, {
    projectDir: '作品',
    title: '并行09-C子目录',
    branches: [{ id: 'main', title: '主线', dir: '正文' }],
  });
  assert.equal(init.ok, true, `子目录初始化失败：${JSON.stringify(init)}`);
  const actorHost = createActorHost(t, fixture.root, { mode: 'stage' });
  const c = callerFor(actorHost.host, fixture.root);
  const begun = await c.call('writing_begin', { projectDir: '作品' });
  assert.equal(begun.ok, true, JSON.stringify(begun));
  const draft = await c.call('writing_draft', {
    projectDir: '作品', continuationId: begun.continuationId, text: '子目录试读正文：只读；不采用。\n',
  });
  assert.equal(draft.ok, true, JSON.stringify(draft));
  const review = await c.call('writing_review', {
    projectDir: '作品', continuationId: begun.continuationId, draftId: draft.draftId,
    verdict: 'pass', summary: '同版通过。', findings: [],
  });
  assert.equal(review.ok, true, JSON.stringify(review));
  const preview = await c.call('writing_preview', {
    projectDir: '作品', continuationId: begun.continuationId, draftId: draft.draftId,
  });
  assert.equal(preview.ok, true, JSON.stringify(preview));
  await installSpeech(
    join(fixture.root, '作品', '.writing', 'work', `${begun.continuationId}.json`),
    entriesA(),
    { recordPreviewId: preview.previewId },
  );
  actorHost.host.answerQueue.push(request => {
    const question = request.questions[0];
    assert.equal(question.id, 'trial-preview-bind');
    const option = question.options.find(item => item.label !== TRIAL_PREVIEW_CANCEL_LABEL);
    assert.ok(option, `没有绑定选项：${JSON.stringify(question.options)}`);
    return { selected: [option.label] };
  });
  const binding = await c.call('writing_trial_bind', { projectDir: '作品' }, { callId: 'p09-c-sub-bind' });
  assert.equal(binding.ok, true, `子目录绑定失败：${JSON.stringify(binding)}`);
  return { fixture, c, binding };
}

/* ------------------------------------------------------------------ */
/* 项目索引与正式 knowledge 播种/改写                                  */
/* ------------------------------------------------------------------ */

function projectIndexPath(root, projectDir = '.') {
  return join(root, ...(projectDir === '.' ? [] : [projectDir]), '.writing', 'project.json');
}

async function readProjectRaw(root, projectDir = '.') {
  return JSON.parse(await readFile(projectIndexPath(root, projectDir), 'utf8'));
}

async function writeProjectRaw(root, raw, projectDir = '.') {
  await writeFile(projectIndexPath(root, projectDir), `${JSON.stringify(raw, null, 2)}\n`, 'utf8');
}

async function projectIndex(root, projectDir = '.') {
  const raw = await readProjectRaw(root, projectDir);
  const parsed = parseProjectIndex(raw);
  assert.equal(parsed.ok, true, `索引应合法：${JSON.stringify(parsed.ok ? [] : parsed.errors)}`);
  return parsed.index;
}

function chapterAt(index, branchId, order) {
  const chapter = index.chapters.find(item => item.branchId === branchId && item.order === order);
  assert.ok(chapter, `缺少 ${branchId} 第 ${String(order)} 章`);
  return chapter;
}

async function seedKnowledge(root, {
  projectDir = '.',
  actor = P01,
  knowledgeId,
  branchId = 'main',
  chapterOrder,
  quote,
  perceivedText,
  belief = 'doubts',
  acquisition = 'witnessed',
  memory = 'remembers',
}) {
  const index = await projectIndex(root, projectDir);
  const chapter = chapterAt(index, branchId, chapterOrder);
  const raw = await readProjectRaw(root, projectDir);
  const applied = applyKnowledgeChanges(
    raw.knowledgeRecords,
    [{
      holder: actor,
      content: perceivedText ?? quote,
      acquisition,
      belief,
      memory,
      ...(perceivedText === undefined ? {} : { perceivedText }),
      basisQuote: quote,
    }],
    { chapterId: chapter.id, revisionId: chapter.revisionId, quote },
    branchId,
    () => knowledgeId,
  );
  assert.equal(applied.ok, true, `播种 ${knowledgeId} 失败：${JSON.stringify(applied)}`);
  raw.knowledgeRecords = applied.records;
  await writeProjectRaw(root, raw, projectDir);
  return applied.records[applied.records.length - 1];
}

/** 给一条已有认知追加更新记录；查询会带 updatedAt，C 初筛应排除。 */
async function updateKnowledge(root, {
  projectDir = '.',
  actor = P01,
  knowledgeId,
  branchId = 'main',
  chapterOrder,
  quote,
  belief = 'believes',
}) {
  const index = await projectIndex(root, projectDir);
  const chapter = chapterAt(index, branchId, chapterOrder);
  const raw = await readProjectRaw(root, projectDir);
  const applied = applyKnowledgeChanges(
    raw.knowledgeRecords,
    [{ holder: actor, knowledgeId, belief, memory: 'remembers', basisQuote: quote }],
    { chapterId: chapter.id, revisionId: chapter.revisionId, quote },
    branchId,
    () => `R-${knowledgeId}-upd`,
  );
  assert.equal(applied.ok, true, `更新 ${knowledgeId} 失败：${JSON.stringify(applied)}`);
  raw.knowledgeRecords = applied.records;
  await writeProjectRaw(root, raw, projectDir);
}

/** 直接追加一条原始认知记录（如跨支同号），不走 apply 的新建编号约束。 */
async function appendRawKnowledge(root, record, projectDir = '.') {
  const raw = await readProjectRaw(root, projectDir);
  raw.knowledgeRecords.push(record);
  const parsed = parseProjectIndex(raw);
  assert.equal(parsed.ok, true, `追加后索引应合法：${JSON.stringify(parsed.ok ? [] : parsed.errors)}`);
  await writeProjectRaw(root, raw, projectDir);
}

function assertNoMarkers(value, markers, label = '') {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  for (const marker of markers) {
    assert.equal(text.includes(marker), false, `${label} 不得包含 ${marker}`);
  }
}

function assertStaysStable(before, after, label = '') {
  assert.deepEqual(changedKeys(before, after), [], `${label} 不应写盘`);
}

/* ------------------------------------------------------------------ */
/* C01 真实绑定正例                                                    */
/* ------------------------------------------------------------------ */

test('C01 真实绑定正例：只问一次、只呈现本人一条，返回展示时那份准备件且读盘前后不变', async t => {
  const s = await setupBound(t);
  const { fixture, binding } = s;
  const k = OLD.k1;
  await seedKnowledge(fixture.root, {
    knowledgeId: 'K1', chapterOrder: 1, quote: k.quote, perceivedText: k.perceived, belief: 'doubts',
  });
  const real = stageService(fixture);
  const counted = countedService(real);
  const h = witnessHarness(fixture, counted.service);
  const scene = makeScene(binding, h.ctx);
  const before = await snapshot(fixture.root);

  const result = await chooseTrialWitness(h.deps, h.ctx, { scene, actor: P01 });

  // 成功精确两键，只交回原准备件；不回传选择索引/原文列表/knowledgeId。
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(Object.keys(result).sort(), ['ok', 'prepared']);
  const prepared = result.prepared;
  assert.equal(prepared.ok, true);
  assert.deepEqual(Object.keys(prepared).sort(), ['identity', 'materials', 'ok', 'verifyScene']);
  assert.equal(prepared.identity.kind, 'stage-trial-bind');
  assert.equal(prepared.identity.sessionId, h.ctx.sessionId);
  assert.equal(prepared.identity.workspaceKey, h.ctx.workspace.rootDisplay);
  assert.equal(prepared.identity.projectId, binding.source.projectId);
  assert.equal(prepared.identity.branchId, binding.source.branchId);
  assert.deepEqual(prepared.identity.predecessor, binding.source.predecessor);
  assert.deepEqual(prepared.identity.trialBinding, {
    trialTaskId: binding.trialTaskId,
    projectDir: binding.source.projectDir,
    sourceContinuationId: binding.source.sourceContinuationId,
    versionId: binding.source.versionId,
    previewId: binding.source.previewId,
    draftId: binding.source.draftId,
    reviewId: binding.source.reviewId,
    textSha256: binding.textSha256,
  });
  assertNoMarkers(result, ['K1', k.perceived, 'selected', 'knowledgeId', 'index'], '成功返回');

  // 唯一一次问答：原 agent/signal，单题、单选、末项精确取消，description 完整感知片段。
  assert.equal(h.questions.asks.length, 1);
  const request = h.questions.asks[0];
  assert.equal(request.agent, h.agent);
  assert.equal(request.signal, h.signal);
  assert.equal(request.questions.length, 1);
  const question = request.questions[0];
  assert.equal(question.id, 'trial-witness');
  assert.equal(question.multiSelect, false);
  assert.match(question.question, /试演/u);
  assert.match(question.question, /不改正式记录/u);
  assert.equal(question.options.length, 2);
  assert.equal(question.options[0].label, '选项 1｜来源第 1 章');
  assert.equal(question.options[0].description, k.perceived);
  assert.equal(question.options[1].label, '取消本次开场');
  assert.equal(new Set(question.options.map(option => option.label)).size, question.options.length);
  assertNoMarkers(question, ['K1', k.quote, '旧事一', '.writing', fixture.root, 'trialbind-'], '题面与选项');

  // 准备件只给本人这一条；同伴没有。
  const p01Load = await prepared.materials.load({ scene, actor: P01 });
  assert.equal(p01Load.ok, true, JSON.stringify(p01Load));
  assert.deepEqual(p01Load.knowledge, [{
    text: k.perceived, acquisition: 'witnessed', belief: 'doubts', memory: 'remembers',
  }]);
  const p02Load = await prepared.materials.load({ scene, actor: P02 });
  assert.equal(p02Load.ok, true, JSON.stringify(p02Load));
  assert.deepEqual(p02Load.knowledge, []);

  // 真实读取次数：基础准备 1 + 候选准备 1（读快照）；单查本人 1 + 候选内 1 + 复核内 1；
  // 回答后只复核一次；问答恰一次。
  assert.equal(counted.counts.read, 2, '基础准备 + 候选准备各读一次快照');
  assert.equal(counted.counts.query, 3, '初始单查 + 候选 prepare 内查 + verifyScene 内查');
  assert.equal(counted.counts.recheck, 1, '回答后恰好复核一次');
  for (const query of counted.counts.queries) {
    assert.equal(query.holder, P01, '只查本人');
    assert.equal(query.continuationId, binding.source.sourceContinuationId, '只用已核绑定的来源任务号');
    assert.equal(query.projectDir, binding.source.projectDir);
  }

  // 读盘前后不变；不落盘任何选择或问答结果。
  assertStaysStable(before, await snapshot(fixture.root), '成功选择');
});

/* ------------------------------------------------------------------ */
/* C02 同伴无项                                                        */
/* ------------------------------------------------------------------ */

test('C02 本人一条、同伴无项：同伴不借用、不询问，返回 none', async t => {
  const s = await setupBound(t);
  const { fixture, binding } = s;
  await seedKnowledge(fixture.root, {
    knowledgeId: 'K1', chapterOrder: 1, quote: OLD.k1.quote, perceivedText: OLD.k1.perceived,
  });
  const real = stageService(fixture);
  const counted = countedService(real);
  const scene = makeScene(binding, witnessHarness(fixture, counted.service).ctx);

  const p01 = witnessHarness(fixture, counted.service);
  const first = await chooseTrialWitness(p01.deps, p01.ctx, { scene, actor: P01 });
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(p01.questions.asks.length, 1);
  const before = await snapshot(fixture.root);

  const p02 = witnessHarness(fixture, counted.service);
  const second = await chooseTrialWitness(p02.deps, p02.ctx, { scene, actor: P02 });
  assert.deepEqual(second, { ok: false, code: 'none' });
  assert.equal(p02.questions.asks.length, 0, '无候选不得询问');
  assert.equal(counted.counts.recheck, 1, 'none 分支不复核');
  assertNoMarkers(second, [OLD.k1.perceived, 'K1'], 'none 返回');
  assertStaysStable(before, await snapshot(fixture.root), '同伴无项');
});

/* ------------------------------------------------------------------ */
/* C03 空列表                                                          */
/* ------------------------------------------------------------------ */

test('C03 空列表：没有任何合格经历时不问、不回退', async t => {
  const s = await setupBound(t);
  const { fixture, binding } = s;
  const real = stageService(fixture);
  const counted = countedService(real);
  const h = witnessHarness(fixture, counted.service);
  const scene = makeScene(binding, h.ctx);
  const before = await snapshot(fixture.root);

  const result = await chooseTrialWitness(h.deps, h.ctx, { scene, actor: P01 });

  assert.deepEqual(result, { ok: false, code: 'none' });
  assert.equal(h.questions.asks.length, 0);
  assert.equal(counted.counts.read, 1, '只做一次基础绑定核验，无候选 prepare');
  assert.equal(counted.counts.query, 1, '只单查本人一次');
  assert.equal(counted.counts.recheck, 0, '空列表不复核');
  assertStaysStable(before, await snapshot(fixture.root), '空列表');
});

/* ------------------------------------------------------------------ */
/* C04 同文两条按实际点选                                              */
/* ------------------------------------------------------------------ */

test('C04 同文两条不合并、按实际 label 点选：点哪条就返回哪条的准备件', async t => {
  const s = await setupBound(t);
  const { fixture, binding } = s;
  // 同一感知片段、同一出处，两条独立正式记录；belief 不同以便观察实际点选。
  await seedKnowledge(fixture.root, {
    knowledgeId: 'K1', chapterOrder: 1, quote: OLD.k1.quote, perceivedText: OLD.k1.perceived, belief: 'believes',
  });
  await seedKnowledge(fixture.root, {
    knowledgeId: 'K2', chapterOrder: 1, quote: OLD.k1.quote, perceivedText: OLD.k1.perceived, belief: 'doubts',
  });
  const real = stageService(fixture);
  const counted = countedService(real);
  const before = await snapshot(fixture.root);

  // 查询原序 K1,K2；从后往前只核最近 3 条并按候选顺序列出 → 选项 1=K2(doubts)，选项 2=K1(believes)。
  const older = witnessHarness(fixture, counted.service, { respond: selectOption(1) });
  const scene = makeScene(binding, older.ctx);
  const olderResult = await chooseTrialWitness(older.deps, older.ctx, { scene, actor: P01 });
  assert.equal(olderResult.ok, true, JSON.stringify(olderResult));
  const olderQuestion = older.questions.asks[0].questions[0];
  assert.equal(olderQuestion.options.length, 3, '同文两条不合并，两个候选 + 取消');
  assert.deepEqual(olderQuestion.options.slice(0, 2).map(option => option.description), [
    OLD.k1.perceived, OLD.k1.perceived,
  ]);
  assert.deepEqual(olderQuestion.options.slice(0, 2).map(option => option.label), [
    '选项 1｜来源第 1 章', '选项 2｜来源第 1 章',
  ]);
  assert.equal(olderQuestion.options[2].label, '取消本次开场');
  const olderLoad = await olderResult.prepared.materials.load({ scene, actor: P01 });
  assert.equal(olderLoad.ok, true);
  assert.deepEqual(olderLoad.knowledge, [{
    text: OLD.k1.perceived, acquisition: 'witnessed', belief: 'believes', memory: 'remembers',
  }], '点选旧项应返回 K1');

  // 换选选项 1（较新的 K2）应返回 K2。
  const newer = witnessHarness(fixture, counted.service, { respond: selectOption(0) });
  const newerResult = await chooseTrialWitness(newer.deps, newer.ctx, { scene, actor: P01 });
  assert.equal(newerResult.ok, true, JSON.stringify(newerResult));
  const newerLoad = await newerResult.prepared.materials.load({ scene, actor: P01 });
  assert.equal(newerLoad.ok, true);
  assert.deepEqual(newerLoad.knowledge, [{
    text: OLD.k1.perceived, acquisition: 'witnessed', belief: 'doubts', memory: 'remembers',
  }], '点选新项应返回 K2');

  assert.equal(older.questions.asks.length, 1);
  assert.equal(newer.questions.asks.length, 1);
  assertStaysStable(before, await snapshot(fixture.root), '同文点选');
});

/* ------------------------------------------------------------------ */
/* C05 选项上限与最近 3 条                                             */
/* ------------------------------------------------------------------ */

test('C05 选项上限：4 条合格经历只核最近 3 条，按来源章序与序号列出，最旧项不核不出现', async t => {
  const s = await setupBound(t);
  const { fixture, binding } = s;
  await seedKnowledge(fixture.root, { knowledgeId: 'K1', chapterOrder: 1, quote: OLD.k1.quote, perceivedText: OLD.k1.perceived });
  await seedKnowledge(fixture.root, { knowledgeId: 'K2', chapterOrder: 1, quote: OLD.k2.quote, perceivedText: OLD.k2.perceived });
  await seedKnowledge(fixture.root, { knowledgeId: 'K3', chapterOrder: 2, quote: OLD.k5.quote, perceivedText: OLD.k5.perceived });
  await seedKnowledge(fixture.root, { knowledgeId: 'K4', chapterOrder: 2, quote: OLD.k6.quote, perceivedText: OLD.k6.perceived });

  const real = stageService(fixture);
  const counted = countedService(real);
  let atAsk = undefined;
  const h = witnessHarness(fixture, counted.service, {
    respond: request => {
      atAsk = {
        read: counted.counts.read,
        query: counted.counts.query,
        recheck: counted.counts.recheck,
      };
      return selectOption(0)(request);
    },
  });
  const scene = makeScene(binding, h.ctx);

  const result = await chooseTrialWitness(h.deps, h.ctx, { scene, actor: P01 });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(atAsk, { read: 4, query: 4, recheck: 0 }, '询问前：基础 1 + 最近 3 条候选各 1 次');

  const question = h.questions.asks[0].questions[0];
  assert.equal(question.options.length, 4, '3 个候选 + 取消');
  assert.deepEqual(question.options.slice(0, 3).map(option => option.label), [
    '选项 1｜来源第 2 章',
    '选项 2｜来源第 2 章',
    '选项 3｜来源第 1 章',
  ]);
  assert.deepEqual(question.options.slice(0, 3).map(option => option.description), [
    OLD.k6.perceived, OLD.k5.perceived, OLD.k2.perceived,
  ]);
  assert.equal(question.options[3].label, '取消本次开场');
  // 最旧的 K1 既未被 prepare 核验（否则询问前读取会多于 4 次），也不出现在选项中。
  assert.equal(JSON.stringify(question.options).includes(OLD.k1.perceived), false, '最旧项不出现');
  const load = await result.prepared.materials.load({ scene, actor: P01 });
  assert.equal(load.ok, true);
  assert.equal(load.knowledge[0].text, OLD.k6.perceived);
  assert.equal(counted.counts.read, 4, '回答后复核不读快照');
  assert.equal(counted.counts.query, 5, '复核内只再查一次');
  assert.equal(counted.counts.recheck, 1);
  assert.equal(h.questions.asks.length, 1);
});

/* ------------------------------------------------------------------ */
/* C06 memory 跳过、不补齐、跨支同号                                   */
/* ------------------------------------------------------------------ */

test('C06 memory 不合格跳过且不补齐：跨支同号的最近项被跳过，更早的第 4 条不翻出来', async t => {
  const s = await setupBound(t);
  const { fixture, binding } = s;
  await seedKnowledge(fixture.root, { knowledgeId: 'K1', chapterOrder: 1, quote: OLD.k1.quote, perceivedText: OLD.k1.perceived });
  await seedKnowledge(fixture.root, { knowledgeId: 'K2', chapterOrder: 1, quote: OLD.k2.quote, perceivedText: OLD.k2.perceived });
  await seedKnowledge(fixture.root, { knowledgeId: 'K3', chapterOrder: 2, quote: OLD.k5.quote, perceivedText: OLD.k5.perceived });
  await seedKnowledge(fixture.root, { knowledgeId: 'K4', chapterOrder: 2, quote: OLD.k6.quote, perceivedText: OLD.k6.perceived });
  // 旁支里还有一条同号 K4：查询主线看不到它，但 08 原始索引检查会判 memory 不合格。
  const index = await projectIndex(fixture.root);
  const side = chapterAt(index, 'side', 1);
  await appendRawKnowledge(fixture.root, {
    recordId: 'K4-side',
    kind: 'knowledge',
    knowledgeId: 'K4',
    branchId: 'side',
    holder: P01,
    content: OLD.side.perceived,
    acquisition: 'witnessed',
    belief: 'doubts',
    memory: 'remembers',
    perceivedText: OLD.side.perceived,
    topics: [],
    basis: { chapterId: side.id, revisionId: side.revisionId, quote: OLD.side.quote },
  });

  const real = stageService(fixture);
  const counted = countedService(real);
  let atAsk = undefined;
  const h = witnessHarness(fixture, counted.service, {
    respond: request => {
      atAsk = {
        read: counted.counts.read,
        query: counted.counts.query,
        recheck: counted.counts.recheck,
      };
      return selectOption(0)(request);
    },
  });
  const scene = makeScene(binding, h.ctx);
  const before = await snapshot(fixture.root);

  const result = await chooseTrialWitness(h.deps, h.ctx, { scene, actor: P01 });
  assert.equal(result.ok, true, JSON.stringify(result));
  // 最近 3 条 = K4(跳过)、K3、K2；K1 不在最近 3 条内，不补位。
  assert.deepEqual(atAsk, { read: 4, query: 3, recheck: 0 }, 'K4 在查询前即 memory 失败；第 4 条 K1 未被 prepare');
  const question = h.questions.asks[0].questions[0];
  assert.equal(question.options.length, 3, '2 个合格候选 + 取消');
  assert.deepEqual(question.options.slice(0, 2).map(option => option.description), [
    OLD.k5.perceived, OLD.k2.perceived,
  ]);
  assert.equal(question.options[2].label, '取消本次开场');
  assertNoMarkers(question, [OLD.k6.perceived, OLD.k1.perceived, 'K4'], 'memory 跳过');
  const load = await result.prepared.materials.load({ scene, actor: P01 });
  assert.equal(load.ok, true);
  assert.equal(load.knowledge[0].text, OLD.k5.perceived);
  assert.equal(h.questions.asks.length, 1);
  assert.equal(counted.counts.recheck, 1);
  assertStaysStable(before, await snapshot(fixture.root), 'memory 跳过');
});

/* ------------------------------------------------------------------ */
/* C07 同号多行不进                                                    */
/* ------------------------------------------------------------------ */

test('C07 同号多行不进、也不占名额：查询重复 knowledgeId 的行不成为候选', async t => {
  const s = await setupBound(t);
  const { fixture, binding } = s;
  await seedKnowledge(fixture.root, { knowledgeId: 'K0', chapterOrder: 1, quote: OLD.k1.quote, perceivedText: OLD.k1.perceived });
  await seedKnowledge(fixture.root, { knowledgeId: 'K1', chapterOrder: 1, quote: OLD.k2.quote, perceivedText: OLD.k2.perceived });
  await seedKnowledge(fixture.root, { knowledgeId: 'K2', chapterOrder: 1, quote: OLD.k3.quote, perceivedText: OLD.k3.perceived });

  const real = stageService(fixture);
  const counted = countedService(real);
  // 查询原序变成 K0, K1, K1(重复), K2：K1 整组不进初筛；K0、K2 仍是最多最近 3 条。
  const service = queryTransform(counted.service, result => {
    if (result?.ok !== true || !Array.isArray(result.knowledge)) return result;
    const rows = [...result.knowledge];
    const at = rows.findIndex(row => row.knowledgeId === 'K1');
    if (at >= 0) rows.splice(at + 1, 0, { ...rows[at] });
    return { ...result, knowledge: rows };
  });
  let atAsk = undefined;
  const h = witnessHarness(fixture, service, {
    respond: request => {
      atAsk = { read: counted.counts.read, query: counted.counts.query, recheck: counted.counts.recheck };
      return selectOption(0)(request);
    },
  });
  const scene = makeScene(binding, h.ctx);
  const before = await snapshot(fixture.root);

  const result = await chooseTrialWitness(h.deps, h.ctx, { scene, actor: P01 });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(atAsk, { read: 3, query: 3, recheck: 0 }, 'K2、K0 两条候选各一次；K1 不核');
  const question = h.questions.asks[0].questions[0];
  assert.equal(question.options.length, 3);
  assert.deepEqual(question.options.slice(0, 2).map(option => option.description), [
    OLD.k3.perceived, OLD.k1.perceived,
  ]);
  assertNoMarkers(question, [OLD.k2.perceived, 'K1'], '同号多行');
  const load = await result.prepared.materials.load({ scene, actor: P01 });
  assert.equal(load.ok, true);
  assert.equal(load.knowledge[0].text, OLD.k3.perceived);
  assert.equal(h.questions.asks.length, 1);
  assertStaysStable(before, await snapshot(fixture.root), '同号多行');
});

/* ------------------------------------------------------------------ */
/* C08 初筛条件                                                        */
/* ------------------------------------------------------------------ */

test('C08 初筛：withheld/updatedAt/非亲历/非记得/acquiredAt 待核或越界/错人 都不进入候选', async t => {
  const s = await setupBound(t);
  const { fixture, binding } = s;
  const index = await projectIndex(fixture.root);
  const h1 = chapterAt(index, 'main', 1);
  const h2 = chapterAt(index, 'main', 2);
  // 真实记录：K1 合格；K2 非亲历；K3 非记得；K4 缺感知片段（角色视图 withheld）；K5 有更新（updatedAt）；同伴另有一条。
  await seedKnowledge(fixture.root, { knowledgeId: 'K1', chapterOrder: 1, quote: OLD.k1.quote, perceivedText: OLD.k1.perceived });
  await seedKnowledge(fixture.root, {
    knowledgeId: 'K2', chapterOrder: 1, quote: OLD.k2.quote, perceivedText: OLD.k2.perceived, acquisition: 'heard',
  });
  await seedKnowledge(fixture.root, {
    knowledgeId: 'K3', chapterOrder: 1, quote: OLD.k3.quote, perceivedText: OLD.k3.perceived, memory: 'uncertain',
  });
  await seedKnowledge(fixture.root, {
    knowledgeId: 'K4', chapterOrder: 1, quote: OLD.k4.quote, perceivedText: undefined,
  });
  await seedKnowledge(fixture.root, { knowledgeId: 'K5', chapterOrder: 2, quote: OLD.k5.quote, perceivedText: OLD.k5.perceived });
  await updateKnowledge(fixture.root, {
    knowledgeId: 'K5', chapterOrder: 2, quote: OLD.k5.quote, belief: 'believes',
  });
  await seedKnowledge(fixture.root, {
    knowledgeId: 'K6', actor: P02, chapterOrder: 1, quote: OLD.k2.quote, perceivedText: OLD.k2.perceived,
  });

  const validAcquired = (chapter, order) => ({
    chapterId: chapter.id,
    revisionId: chapter.revisionId,
    chapterOrder: order,
    revisionMatches: true,
    sourceStatus: 'verified',
    stale: false,
  });
  // 仅追加在角色视图尾部的人造视图行：若初筛漏掉任一条件就会挤进最近 3 条。
  const forged = [
    { knowledgeId: 'X1', holder: P01, acquisition: 'witnessed', memory: 'remembers', perceivedText: '伪造一', belief: 'doubts', acquiredAt: validAcquired(h1, 99) },
    { knowledgeId: 'X2', holder: P01, acquisition: 'witnessed', memory: 'remembers', perceivedText: '伪造二', belief: 'doubts', acquiredAt: { ...validAcquired(h1, 1), sourceStatus: 'file_changed', stale: true, revisionMatches: false } },
    { knowledgeId: 'X3', holder: P01, acquisition: 'witnessed', memory: 'remembers', perceivedText: '伪造三', belief: 'doubts', acquiredAt: { ...validAcquired(h1, 1), revisionMatches: false } },
    { knowledgeId: 'X4', holder: P01, acquisition: 'witnessed', memory: 'remembers', perceivedText: '伪造四', belief: 'doubts', acquiredAt: { ...validAcquired(h1, 1), stale: true } },
    { knowledgeId: 'X5', holder: P02, acquisition: 'witnessed', memory: 'remembers', perceivedText: '伪造五', belief: 'doubts', acquiredAt: validAcquired(h1, 1) },
    { knowledgeId: 'X6', holder: P01, acquisition: 'witnessed', memory: 'remembers', perceivedText: '伪造六', belief: 'doubts', acquiredAt: { chapterId: h1.id, revisionId: h1.revisionId, revisionMatches: true, sourceStatus: 'verified', stale: false } },
    { knowledgeId: 'X7', holder: P01, acquisition: 'witnessed', memory: 'remembers', perceivedText: '伪造七', belief: 'doubts', acquiredAt: { ...validAcquired(h1, 1), chapterId: '@draft' } },
    { knowledgeId: 'X8', holder: P01, acquisition: 'witnessed', memory: 'remembers', perceivedText: '伪造八', belief: 'doubts', acquiredAt: validAcquired(h1, 1), withheld: 'forgotten' },
    { knowledgeId: 'X9', holder: P01, acquisition: 'witnessed', memory: 'remembers', perceivedText: '伪造九', belief: 'doubts', acquiredAt: validAcquired(h1, 1), updatedAt: validAcquired(h2, 2) },
    { knowledgeId: 'X10', holder: P01, acquisition: 'heard', memory: 'remembers', perceivedText: '伪造十', belief: 'doubts', acquiredAt: validAcquired(h1, 1) },
    { knowledgeId: 'X11', holder: P01, acquisition: 'witnessed', memory: 'unknown', perceivedText: '伪造十一', belief: 'doubts', acquiredAt: validAcquired(h1, 1) },
    { knowledgeId: 'X12 ', holder: P01, acquisition: 'witnessed', memory: 'remembers', perceivedText: '伪造十二', belief: 'doubts', acquiredAt: validAcquired(h1, 1) },
  ];

  const real = stageService(fixture);
  const counted = countedService(real);
  const service = queryTransform(counted.service, result => {
    if (result?.ok !== true || !Array.isArray(result.knowledge)) return result;
    return { ...result, knowledge: [...result.knowledge, ...forged] };
  });
  let atAsk = undefined;
  const h = witnessHarness(fixture, service, {
    respond: request => {
      atAsk = { read: counted.counts.read, query: counted.counts.query, recheck: counted.counts.recheck };
      return selectOption(0)(request);
    },
  });
  const scene = makeScene(binding, h.ctx);
  const before = await snapshot(fixture.root);

  const result = await chooseTrialWitness(h.deps, h.ctx, { scene, actor: P01 });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(atAsk, { read: 2, query: 2, recheck: 0 }, '只对 K1 做了一次候选 prepare');
  const question = h.questions.asks[0].questions[0];
  assert.equal(question.options.length, 2, '只剩 K1 + 取消');
  assert.equal(question.options[0].description, OLD.k1.perceived);
  assert.equal(question.options[1].label, '取消本次开场');
  assertNoMarkers(question, [
    '伪造', OLD.k2.perceived, OLD.k3.perceived, OLD.k4.perceived, OLD.k5.perceived, 'X1', 'X12',
  ], '初筛');
  const load = await result.prepared.materials.load({ scene, actor: P01 });
  assert.equal(load.ok, true);
  assert.equal(load.knowledge[0].text, OLD.k1.perceived);
  assert.equal(h.questions.asks.length, 1);
  assert.equal(counted.counts.read, 2);
  assert.equal(counted.counts.query, 3);
  assert.equal(counted.counts.recheck, 1);
  assertStaysStable(before, await snapshot(fixture.root), '初筛');
});

/* ------------------------------------------------------------------ */
/* C09 查询视图门槛                                                    */
/* ------------------------------------------------------------------ */

test('C09 查询视图门槛：截断/错视图/错本人/错目录 → read；错支线/错任务/错前章 → stale；不问', async t => {
  const s = await setupBound(t);
  const { fixture, binding } = s;
  await seedKnowledge(fixture.root, {
    knowledgeId: 'K1', chapterOrder: 1, quote: OLD.k1.quote, perceivedText: OLD.k1.perceived,
  });
  const real = stageService(fixture);
  const baseHarness = witnessHarness(fixture, countedService(real).service);
  const actorsScene = makeScene(binding, baseHarness.ctx);
  const before = await snapshot(fixture.root);

  const cases = [
    ['截断视图', result => ({ ...result, truncated: true }), 'read'],
    ['writer 视图', result => ({ ...result, view: 'writer' }), 'read'],
    ['错 kind', result => ({ ...result, kind: 'writer-knowledge' }), 'read'],
    ['错 holder', result => ({ ...result, holder: P02 }), 'read'],
    ['错目录', result => ({ ...result, projectDir: 'other-dir' }), 'read'],
    ['错支线', result => ({ ...result, continuation: { ...result.continuation, branchId: 'side' } }), 'stale'],
    ['错任务号', result => ({ ...result, continuation: { ...result.continuation, continuationId: 'cont-other' } }), 'stale'],
    ['前章失效', result => ({ ...result, continuation: { ...result.continuation, predecessorStatus: 'invalidated' } }), 'stale'],
    ['错前章章号', result => ({
      ...result,
      continuation: { ...result.continuation, predecessor: { ...result.continuation.predecessor, chapterId: 'other-chapter' } },
    }), 'stale'],
    ['错前章修订', result => ({
      ...result,
      continuation: { ...result.continuation, predecessor: { ...result.continuation.predecessor, revisionId: ALT_REV } },
    }), 'stale'],
    ['错前章序', result => ({
      ...result,
      continuation: { ...result.continuation, predecessor: { ...result.continuation.predecessor, order: 99 } },
    }), 'stale'],
  ];

  for (const [label, transform, expected] of cases) {
    const counted = countedService(real);
    const service = queryTransform(counted.service, result => transform(result));
    const h = witnessHarness(fixture, service);
    const scene = makeScene(binding, h.ctx);
    const result = await chooseTrialWitness(h.deps, h.ctx, { scene, actor: P01 });
    assert.deepEqual(result, { ok: false, code: expected }, label);
    assert.equal(h.questions.asks.length, 0, `${label}：不询问`);
    assert.equal(counted.counts.read, 1, `${label}：只做基础绑定核验`);
    assert.equal(counted.counts.query, 1, `${label}：只发一次初始查询`);
    assert.equal(counted.counts.recheck, 0, `${label}：不复核`);
    assert.equal(JSON.stringify(result).includes('other'), false, `${label}：不回显视图值`);
  }
  assertStaysStable(before, await snapshot(fixture.root), '查询门槛');
});

/* ------------------------------------------------------------------ */
/* C10 参数与场景无效                                                  */
/* ------------------------------------------------------------------ */

test('C10 坏输入/坏场景/坏依赖一律 invalid，且零读盘、零问答', async t => {
  const s = await setupBound(t);
  const { fixture, binding } = s;
  await seedKnowledge(fixture.root, {
    knowledgeId: 'K1', chapterOrder: 1, quote: OLD.k1.quote, perceivedText: OLD.k1.perceived,
  });
  const real = stageService(fixture);
  const before = await snapshot(fixture.root);

  const expectInvalid = async (label, build) => {
    const counted = countedService(real);
    const controller = new AbortController();
    const h = witnessHarness(fixture, counted.service, { controller });
    const validScene = makeScene(binding, h.ctx);
    const validInput = { scene: validScene, actor: P01 };
    const make = overrides => makeScene(binding, h.ctx, overrides);
    const built = build({ validScene, validInput, h, controller, makeScene: make }) ?? {};
    const result = await chooseTrialWitness(
      built.deps ?? h.deps,
      built.ctx ?? h.ctx,
      Object.hasOwn(built, 'input') ? built.input : validInput,
    );
    assert.deepEqual(result, { ok: false, code: 'invalid' }, label);
    assert.equal(counted.counts.read + counted.counts.query + counted.counts.recheck, 0, `${label}：无效输入不得触碰服务`);
    assert.equal(h.questions.asks.length, 0, `${label}：无效输入不得询问`);
  };

  await expectInvalid('null 输入', () => ({ input: null }));
  await expectInvalid('数组输入', () => ({ input: [] }));
  await expectInvalid('类实例输入', ({ validInput }) => ({
    input: new (class {
      constructor() {
        this.scene = validInput.scene;
        this.actor = P01;
      }
    })(),
  }));
  await expectInvalid('顶层多键', ({ validInput }) => ({ input: { ...validInput, extra: 1 } }));
  await expectInvalid('缺 actor', ({ validScene }) => ({ input: { scene: validScene } }));
  await expectInvalid('actor 非字符串', ({ validScene }) => ({ input: { scene: validScene, actor: 1 } }));
  await expectInvalid('actor 带空白', ({ validScene }) => ({ input: { scene: validScene, actor: ` ${P01}` } }));
  await expectInvalid('actor 超 80', ({ validScene }) => ({ input: { scene: validScene, actor: 'P'.repeat(81) } }));
  await expectInvalid('actor 不在场', ({ validScene }) => ({ input: { scene: validScene, actor: 'P03' } }));
  await expectInvalid('actor later', ({ makeScene: make }) => ({
    input: { scene: make({ participants: [{ holder: P01, feedback: 'later' }, { holder: P02, feedback: 'now' }] }), actor: P01 },
  }));
  await expectInvalid('actor none', ({ makeScene: make }) => ({
    input: { scene: make({ participants: [{ holder: P01, feedback: 'none' }, { holder: P02, feedback: 'now' }] }), actor: P01 },
  }));
  await expectInvalid('scene 非对象', ({ validScene }) => ({ input: { scene: validScene.location, actor: P01 } }));

  const sceneMutations = [
    ['kind 非绑定', scene => { scene.kind = 'continuation'; }],
    ['registered true', scene => { scene.registered = true; }],
    ['opening true', scene => { scene.opening = true; }],
    ['withdrawn true', scene => { scene.withdrawn = true; }],
    ['beat 2', scene => { scene.beat = 2; }],
    ['epoch 2', scene => { scene.epoch = 2; }],
    ['continuationId', scene => { scene.continuationId = 'cont-x'; }],
    ['错会话', scene => { scene.sessionId = 'foreign-session'; }],
    ['错工作区根', scene => { scene.workspaceKey = 'foreign-workspace'; }],
    ['重复在场', scene => { scene.participants.push({ ...scene.participants[0] }); }],
    ['九人在场', scene => {
      scene.participants = ['P01', 'P02', 'P03', 'P04', 'P05', 'P06', 'P07', 'P08', 'P09']
        .map(holder => ({ holder, feedback: 'now' }));
    }],
    ['绑定多键', scene => { scene.trialBinding = { ...scene.trialBinding, extra: 'x' }; }],
    ['绑定号坏', scene => { scene.trialBinding = { ...scene.trialBinding, trialTaskId: 'bad' }; }],
    ['前章序 0', scene => { scene.predecessor = { ...scene.predecessor, order: 0 }; }],
    ['缺前章', scene => { delete scene.predecessor; }],
    ['地点空', scene => { scene.location = ''; }],
    ['感知渠道坏', scene => {
      scene.perceptions = [{ holder: P01, channel: 'bad', fragment: 'F', basis: 'B' }];
    }],
    ['reach 自环', scene => {
      scene.reach = [{ from: P01, to: P01, sight: true, hearing: 'clear' }];
    }],
    ['visibleTo 场外', scene => { scene.participants[0].visibleTo = ['P03']; }],
    ['createdAt 非串', scene => { scene.createdAt = 123; }],
  ];
  for (const [label, mutate] of sceneMutations) {
    await expectInvalid(label, ({ validScene }) => {
      mutate(validScene);
      return { input: { scene: validScene, actor: P01 } };
    });
  }

  await expectInvalid('service 缺方法', ({ h }) => ({ deps: { ...h.deps, service: {} } }));
  await expectInvalid('questions 坏', ({ h }) => ({ deps: { ...h.deps, questions: {} } }));
  await expectInvalid('agent 坏', ({ h }) => ({ deps: { ...h.deps, agent: { id: 'a' } } }));
  await expectInvalid('signal 坏', ({ h }) => ({ deps: { ...h.deps, signal: { aborted: false } } }));
  await expectInvalid('ctx 坏', ({ h }) => ({
    ctx: { sessionId: 'p09-c-session', workspace: { rootDisplay: '', readText: h.ctx.workspace.readText } },
  }));

  assertStaysStable(before, await snapshot(fixture.root), '坏输入');
});

/* ------------------------------------------------------------------ */
/* C11 取消                                                            */
/* ------------------------------------------------------------------ */

test('C11 作者取消：末项精确「取消本次开场」→ declined，不复核、不落盘、只问一次', async t => {
  const s = await setupBound(t);
  const { fixture, binding } = s;
  await seedKnowledge(fixture.root, {
    knowledgeId: 'K1', chapterOrder: 1, quote: OLD.k1.quote, perceivedText: OLD.k1.perceived,
  });
  const real = stageService(fixture);
  const counted = countedService(real);
  const h = witnessHarness(fixture, counted.service, { respond: selectOption(-1) });
  const scene = makeScene(binding, h.ctx);
  const before = await snapshot(fixture.root);

  const result = await chooseTrialWitness(h.deps, h.ctx, { scene, actor: P01 });

  assert.deepEqual(result, { ok: false, code: 'declined' });
  assert.equal(h.questions.asks.length, 1);
  const question = h.questions.asks[0].questions[0];
  assert.equal(question.options.at(-1).label, '取消本次开场');
  assert.equal(counted.counts.read, 2, '问答前只做完基础与候选准备');
  assert.equal(counted.counts.query, 2);
  assert.equal(counted.counts.recheck, 0, '取消后不复核');
  assertStaysStable(before, await snapshot(fixture.root), '取消');
});

/* ------------------------------------------------------------------ */
/* C12 异常回答结构                                                    */
/* ------------------------------------------------------------------ */

test('C12 严格单答：错题/空答/多选/非字符串/未知项/非空自定义/回调异常 → declined；空白自定义可接受', async t => {
  const s = await setupBound(t);
  const { fixture, binding } = s;
  await seedKnowledge(fixture.root, {
    knowledgeId: 'K1', chapterOrder: 1, quote: OLD.k1.quote, perceivedText: OLD.k1.perceived,
  });
  const real = stageService(fixture);
  const before = await snapshot(fixture.root);

  const labelOf = (request, index) => request.questions[0].options[index].label;
  const malformed = [
    ['answers 空', () => ({ answers: [] })],
    ['错题 id', request => ({ answers: [{ id: 'other-question', selected: [labelOf(request, 0)] }] })],
    ['selected 空', request => ({ answers: [{ id: request.questions[0].id, selected: [] }] })],
    ['多选', request => ({
      answers: [{ id: request.questions[0].id, selected: [labelOf(request, 0), labelOf(request, 1)] }],
    })],
    ['selected 非字符串', request => ({ answers: [{ id: request.questions[0].id, selected: [1] }] })],
    ['未知选项', request => ({ answers: [{ id: request.questions[0].id, selected: ['不存在的选项'] }] })],
    ['非空自定义', request => ({
      answers: [{ id: request.questions[0].id, selected: [labelOf(request, 0)], custom: '我自己写' }],
    })],
    ['非字符串自定义', request => ({
      answers: [{ id: request.questions[0].id, selected: [labelOf(request, 0)], custom: 5 }],
    })],
    ['null 自定义', request => ({
      answers: [{ id: request.questions[0].id, selected: [labelOf(request, 0)], custom: null }],
    })],
    ['两个答案', request => ({
      answers: [
        { id: request.questions[0].id, selected: [labelOf(request, 0)] },
        { id: request.questions[0].id, selected: [labelOf(request, 0)] },
      ],
    })],
    ['answers 非数组', () => ({ answers: 'x' })],
    ['结果 null', () => null],
    ['答案非对象', () => ({ answers: ['x'] })],
    ['回调异常', () => { throw new Error('问答回调失败'); }],
  ];

  for (const [label, respond] of malformed) {
    const counted = countedService(real);
    const h = witnessHarness(fixture, counted.service, { respond });
    const scene = makeScene(binding, h.ctx);
    const result = await chooseTrialWitness(h.deps, h.ctx, { scene, actor: P01 });
    assert.deepEqual(result, { ok: false, code: 'declined' }, label);
    assert.equal(h.questions.asks.length, 1, `${label}：只问一次、不重问`);
    assert.equal(counted.counts.recheck, 0, `${label}：无效回答不复核`);
    assert.equal(counted.counts.read, 2, `${label}：问答前只做完基础与候选准备`);
    assert.equal(counted.counts.query, 2);
    assert.equal(JSON.stringify(result).includes('回调失败'), false, `${label}：不回显异常`);
  }

  // 空白自定义等同于未填：合法单答，可以继续。
  const counted = countedService(real);
  const h = witnessHarness(fixture, counted.service, {
    respond: request => ({
      answers: [{ id: request.questions[0].id, selected: [labelOf(request, 0)], custom: '   ' }],
    }),
  });
  const scene = makeScene(binding, h.ctx);
  const ok = await chooseTrialWitness(h.deps, h.ctx, { scene, actor: P01 });
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.equal(h.questions.asks.length, 1);
  assert.equal(counted.counts.recheck, 1);
  assertStaysStable(before, await snapshot(fixture.root), '异常回答结构');
});

/* ------------------------------------------------------------------ */
/* C13 回答时漂移：换同文记录号/内容                                   */
/* ------------------------------------------------------------------ */

test('C13 回答时换同文记录号/内容：选中项被换 → stale；只换未选中的同文项 → 仍用原准备件成功', async t => {
  const s = await setupBound(t);
  const { fixture, binding } = s;
  const index = await projectIndex(fixture.root);
  const h1 = chapterAt(index, 'main', 1);
  await seedKnowledge(fixture.root, {
    knowledgeId: 'K1', chapterOrder: 1, quote: OLD.k1.quote, perceivedText: OLD.k1.perceived, belief: 'believes',
  });
  await seedKnowledge(fixture.root, {
    knowledgeId: 'K2', chapterOrder: 1, quote: OLD.k1.quote, perceivedText: OLD.k1.perceived, belief: 'doubts',
  });
  const real = stageService(fixture);

  // 用例 A：问答期间把选中的 K2 换成另一条同 knowledgeId、不同 recordId/内容/依据的有效记录。
  const beforeA = await snapshot(fixture.root);
  const countedA = countedService(real);
  const hA = witnessHarness(fixture, countedA.service, {
    respond: async request => {
      const raw = await readProjectRaw(fixture.root);
      const at = raw.knowledgeRecords.findIndex(record => record.knowledgeId === 'K2');
      assert.ok(at >= 0);
      raw.knowledgeRecords[at] = {
        ...raw.knowledgeRecords[at],
        recordId: 'K2-replaced',
        content: OLD.k2.perceived,
        perceivedText: OLD.k2.perceived,
        belief: 'believes',
        basis: { chapterId: h1.id, revisionId: h1.revisionId, quote: OLD.k2.quote },
      };
      await writeProjectRaw(fixture.root, raw);
      // 展示的是选项 1（原 K2），回答也选它。
      return { answers: [{ id: request.questions[0].id, selected: [request.questions[0].options[0].label] }] };
    },
  });
  const sceneA = makeScene(binding, hA.ctx);
  const resultA = await chooseTrialWitness(hA.deps, hA.ctx, { scene: sceneA, actor: P01 });
  assert.deepEqual(resultA, { ok: false, code: 'stale' }, '选中依据被换后必须 stale，不能按同 knowledgeId 重抽');
  assert.equal(hA.questions.asks.length, 1);
  assert.equal(countedA.counts.recheck, 1, '回答后确实复核');
  assert.equal(countedA.counts.query, 4, '初始 + 两条候选 prepare + 复核内重查');
  assert.equal(countedA.counts.read, 3, '基础准备 + 两条候选准备各读一次快照');
  assert.deepEqual(changedKeys(beforeA, await snapshot(fixture.root)), ['.writing/project.json']);

  // 用例 B：问答期间只改未选中的同文 K1；选中 K2 仍未变，应沿用原准备件成功。
  const countedB = countedService(real);
  const hB = witnessHarness(fixture, countedB.service, {
    respond: async request => {
      const raw = await readProjectRaw(fixture.root);
      const at = raw.knowledgeRecords.findIndex(record => record.knowledgeId === 'K1');
      assert.ok(at >= 0);
      raw.knowledgeRecords[at] = {
        ...raw.knowledgeRecords[at],
        recordId: 'K1-altered',
        content: OLD.k3.perceived,
        perceivedText: OLD.k3.perceived,
        belief: 'rejects',
        basis: { chapterId: h1.id, revisionId: h1.revisionId, quote: OLD.k3.quote },
      };
      await writeProjectRaw(fixture.root, raw);
      return { answers: [{ id: request.questions[0].id, selected: [request.questions[0].options[0].label] }] };
    },
  });
  const sceneB = makeScene(binding, hB.ctx);
  // 注意：上一用例已把 K2 改成 Q72；此处仍选选项 1（当前是替换后的 K2），未选中的 K1 改动不影响它。
  const resultB = await chooseTrialWitness(hB.deps, hB.ctx, { scene: sceneB, actor: P01 });
  assert.equal(resultB.ok, true, JSON.stringify(resultB));
  const loadB = await resultB.prepared.materials.load({ scene: sceneB, actor: P01 });
  assert.equal(loadB.ok, true);
  assert.deepEqual(loadB.knowledge, [{
    text: OLD.k2.perceived, acquisition: 'witnessed', belief: 'believes', memory: 'remembers',
  }], '只删/改未选中的同文项不应改变已选 K2 的原准备件');
  assert.equal(hB.questions.asks.length, 1);
  assert.equal(countedB.counts.recheck, 1);
});

/* ------------------------------------------------------------------ */
/* C14 调用中止                                                        */
/* ------------------------------------------------------------------ */

test('C14 调用中止：开始前已中止不读不问；回答时/复核时/查询时中止一律 declined 且不复用', async t => {
  const s = await setupBound(t);
  const { fixture, binding } = s;
  await seedKnowledge(fixture.root, {
    knowledgeId: 'K1', chapterOrder: 1, quote: OLD.k1.quote, perceivedText: OLD.k1.perceived,
  });
  const real = stageService(fixture);
  const before = await snapshot(fixture.root);
  const baseHarness = witnessHarness(fixture, countedService(real).service);
  const baseScene = makeScene(binding, baseHarness.ctx);

  // A) 开始前已中止：不触依赖、不询问。
  {
    const counted = countedService(real);
    const controller = new AbortController();
    controller.abort();
    const h = witnessHarness(fixture, counted.service, { controller });
    const result = await chooseTrialWitness(h.deps, h.ctx, { scene: baseScene, actor: P01 });
    assert.deepEqual(result, { ok: false, code: 'declined' });
    assert.equal(counted.counts.read + counted.counts.query + counted.counts.recheck, 0);
    assert.equal(h.questions.asks.length, 0);
  }

  // B) 回答时中止：问答返回后再查 signal → declined，不复核。
  {
    const counted = countedService(real);
    const controller = new AbortController();
    const h = witnessHarness(fixture, counted.service, {
      controller,
      respond: request => {
        controller.abort();
        return selectOption(0)(request);
      },
    });
    const result = await chooseTrialWitness(h.deps, h.ctx, { scene: baseScene, actor: P01 });
    assert.deepEqual(result, { ok: false, code: 'declined' });
    assert.equal(h.questions.asks.length, 1);
    assert.equal(counted.counts.recheck, 0);
    assert.equal(counted.counts.read, 2);
    assert.equal(counted.counts.query, 2);
  }

  // C) 复核时中止：recheck 内触发 abort；即使复核回 ok，也因 signal 已中止而 declined。
  {
    const counted = { read: 0, query: 0, recheck: 0 };
    const controller = new AbortController();
    const service = {
      readStageTrialSceneSnapshot: (...args) => {
        counted.read += 1;
        return real.readStageTrialSceneSnapshot(...args);
      },
      recheckStageTrialSceneSnapshot: (...args) => {
        counted.recheck += 1;
        controller.abort();
        return real.recheckStageTrialSceneSnapshot(...args);
      },
      queryActorKnowledge: (...args) => {
        counted.query += 1;
        return real.queryActorKnowledge(...args);
      },
    };
    const h = witnessHarness(fixture, service, { controller });
    const result = await chooseTrialWitness(h.deps, h.ctx, { scene: baseScene, actor: P01 });
    assert.deepEqual(result, { ok: false, code: 'declined' });
    assert.equal(h.questions.asks.length, 1);
    assert.equal(counted.recheck, 1, '回答后复核过一次');
    assert.equal(counted.read, 2);
    assert.equal(counted.query, 3);
  }

  // D) 初始查询时中止：查询返回后立即 declined，不准备候选、不询问。
  {
    const counted = { read: 0, query: 0, recheck: 0 };
    const controller = new AbortController();
    const service = {
      readStageTrialSceneSnapshot: (...args) => {
        counted.read += 1;
        return real.readStageTrialSceneSnapshot(...args);
      },
      recheckStageTrialSceneSnapshot: (...args) => {
        counted.recheck += 1;
        return real.recheckStageTrialSceneSnapshot(...args);
      },
      queryActorKnowledge: (...args) => {
        counted.query += 1;
        controller.abort();
        return real.queryActorKnowledge(...args);
      },
    };
    const h = witnessHarness(fixture, service, { controller });
    const result = await chooseTrialWitness(h.deps, h.ctx, { scene: baseScene, actor: P01 });
    assert.deepEqual(result, { ok: false, code: 'declined' });
    assert.equal(h.questions.asks.length, 0);
    assert.equal(counted.read, 1);
    assert.equal(counted.query, 1);
    assert.equal(counted.recheck, 0);
  }

  assertStaysStable(before, await snapshot(fixture.root), '中止');
});

/* ------------------------------------------------------------------ */
/* C15 依赖失败                                                        */
/* ------------------------------------------------------------------ */

test('C15 知识查询抛错/失败/结构坏 → read，不询问、不回显依赖错误', async t => {
  const s = await setupBound(t);
  const { fixture, binding } = s;
  await seedKnowledge(fixture.root, {
    knowledgeId: 'K1', chapterOrder: 1, quote: OLD.k1.quote, perceivedText: OLD.k1.perceived,
  });
  const real = stageService(fixture);
  const before = await snapshot(fixture.root);
  const cases = [
    ['查询抛错', () => { throw new Error('secret-query-error'); }],
    ['查询失败', () => ({ ok: false, code: 'predecessor_invalidated', message: 'secret-message' })],
    ['knowledge 非数组', result => ({ ...result, knowledge: 'x' })],
    ['knowledge 含非对象行', result => ({ ...result, knowledge: [null, ...result.knowledge] })],
  ];

  for (const [label, transform] of cases) {
    const counted = countedService(real);
    const service = queryTransform(counted.service, result => transform(result));
    const h = witnessHarness(fixture, service);
    const scene = makeScene(binding, h.ctx);
    const result = await chooseTrialWitness(h.deps, h.ctx, { scene, actor: P01 });
    assert.deepEqual(result, { ok: false, code: 'read' }, label);
    assert.equal(h.questions.asks.length, 0, `${label}：不询问`);
    assert.equal(counted.counts.read, 1, `${label}：只做基础绑定核验`);
    assert.equal(counted.counts.query, 1, `${label}：只发一次初始查询`);
    assert.equal(counted.counts.recheck, 0, `${label}：不复核`);
    assertNoMarkers(result, ['secret', 'predecessor_invalidated'], label);
  }
  assertStaysStable(before, await snapshot(fixture.root), '依赖失败');
});

/* ------------------------------------------------------------------ */
/* C16 绑定/场景漂移                                                   */
/* ------------------------------------------------------------------ */

test('C16 场景与绑定漂移：错绑定号/目录/来源/版本/卡/支线/前章 → stale，查询与问答都不发生', async t => {
  const s = await setupBound(t);
  const { fixture, binding } = s;
  await seedKnowledge(fixture.root, {
    knowledgeId: 'K1', chapterOrder: 1, quote: OLD.k1.quote, perceivedText: OLD.k1.perceived,
  });
  const real = stageService(fixture);
  const before = await snapshot(fixture.root);
  const cases = [
    ['错绑定号', { trialBinding: { trialTaskId: `trialbind-${'0'.repeat(24)}` } }],
    ['错项目目录', { trialBinding: { projectDir: 'other-dir' } }],
    ['错来源任务', { trialBinding: { sourceContinuationId: 'cont-other' } }],
    ['错版本', { trialBinding: { versionId: 'other-version' } }],
    ['错卡', { trialBinding: { previewId: 'other-preview' } }],
    ['错正文摘要', { trialBinding: { textSha256: ALT_REV } }],
    ['错支线', { branchId: 'side' }],
    ['错前章章号', { predecessor: { chapterId: 'other-chapter' } }],
    ['错前章修订', { predecessor: { revisionId: ALT_REV } }],
    ['错前章序', { predecessor: { order: 1 } }],
  ];

  for (const [label, overrides] of cases) {
    const counted = countedService(real);
    const h = witnessHarness(fixture, counted.service);
    const scene = makeScene(binding, h.ctx, { identityOverrides: overrides });
    const result = await chooseTrialWitness(h.deps, h.ctx, { scene, actor: P01 });
    assert.deepEqual(result, { ok: false, code: 'stale' }, label);
    assert.equal(h.questions.asks.length, 0, `${label}：不询问`);
    assert.equal(counted.counts.read, 1, `${label}：基础绑定核验一次`);
    assert.equal(counted.counts.query, 0, `${label}：绑定/场核清前不得查知识`);
    assert.equal(counted.counts.recheck, 0, `${label}：不复核`);
  }
  assertStaysStable(before, await snapshot(fixture.root), '绑定漂移');
});

/* ------------------------------------------------------------------ */
/* C17 非根 projectDir                                                 */
/* ------------------------------------------------------------------ */

test('C17 非根 projectDir：子目录作品的绑定、单查与选项都按 scene.trialBinding.projectDir 工作', async t => {
  const s = await setupSubdirBound(t);
  const { fixture, binding } = s;
  assert.equal(binding.source.projectDir, '作品');
  await seedKnowledge(fixture.root, {
    projectDir: '作品',
    knowledgeId: 'K1',
    chapterOrder: 1,
    quote: OLD.k1.quote,
    perceivedText: OLD.k1.perceived,
  });
  const real = stageService(fixture);
  const counted = countedService(real);
  const h = witnessHarness(fixture, counted.service);
  const scene = makeScene(binding, h.ctx);
  assert.equal(scene.trialBinding.projectDir, '作品');
  const before = await snapshot(fixture.root);

  const result = await chooseTrialWitness(h.deps, h.ctx, { scene, actor: P01 });

  assert.equal(result.ok, true, JSON.stringify(result));
  const question = h.questions.asks[0].questions[0];
  assert.equal(question.options.length, 2);
  assert.equal(question.options[0].label, '选项 1｜来源第 1 章');
  assert.equal(question.options[0].description, OLD.k1.perceived);
  assert.equal(question.options[1].label, '取消本次开场');
  const load = await result.prepared.materials.load({ scene, actor: P01 });
  assert.equal(load.ok, true);
  assert.equal(load.knowledge[0].text, OLD.k1.perceived);
  for (const query of counted.counts.queries) {
    assert.equal(query.projectDir, '作品', '单查必须指向子目录作品');
    assert.equal(query.continuationId, binding.source.sourceContinuationId);
    assert.equal(query.holder, P01);
  }
  assert.equal(counted.counts.read, 2);
  assert.equal(counted.counts.query, 3);
  assert.equal(counted.counts.recheck, 1);
  assert.equal(h.questions.asks.length, 1);
  assertStaysStable(before, await snapshot(fixture.root), '子目录');
});

/* ------------------------------------------------------------------ */
/* C18 错人/支线错                                                     */
/* ------------------------------------------------------------------ */

test('C18 错人/支线错：只取本人同支合格记录；同伴与旁支的合格记录都不进入本人选项', async t => {
  const s = await setupBound(t);
  const { fixture, binding } = s;
  await seedKnowledge(fixture.root, {
    knowledgeId: 'K1', actor: P01, chapterOrder: 1, quote: OLD.k1.quote, perceivedText: OLD.k1.perceived,
  });
  await seedKnowledge(fixture.root, {
    knowledgeId: 'K2', actor: P02, chapterOrder: 1, quote: OLD.k2.quote, perceivedText: OLD.k2.perceived,
  });
  await seedKnowledge(fixture.root, {
    knowledgeId: 'KS', actor: P01, branchId: 'side', chapterOrder: 1, quote: OLD.side.quote, perceivedText: OLD.side.perceived,
  });
  const real = stageService(fixture);
  const before = await snapshot(fixture.root);

  // 本人 P01：只有主线的 K1；同伴 K2 与旁支 KS 不出现。
  const p01 = witnessHarness(fixture, countedService(real).service);
  const scene = makeScene(binding, p01.ctx);
  const first = await chooseTrialWitness(p01.deps, p01.ctx, { scene, actor: P01 });
  assert.equal(first.ok, true, JSON.stringify(first));
  const q1 = p01.questions.asks[0].questions[0];
  assert.equal(q1.options.length, 2);
  assert.equal(q1.options[0].description, OLD.k1.perceived);
  assert.equal(q1.options[1].label, '取消本次开场');
  assertNoMarkers(q1, [OLD.k2.perceived, OLD.side.perceived, 'K2', 'KS'], '本人 P01');

  // 同伴 P02：只有主线的 K2；P01 与旁支 KS 不出现。
  const p02 = witnessHarness(fixture, countedService(real).service);
  const second = await chooseTrialWitness(p02.deps, p02.ctx, { scene, actor: P02 });
  assert.equal(second.ok, true, JSON.stringify(second));
  const q2 = p02.questions.asks[0].questions[0];
  assert.equal(q2.options.length, 2);
  assert.equal(q2.options[0].description, OLD.k2.perceived);
  assert.equal(q2.options[1].label, '取消本次开场');
  assertNoMarkers(q2, [OLD.k1.perceived, OLD.side.perceived, 'K1', 'KS'], '同伴 P02');

  // 错人视图：让 P01 的查询返回 P02 的行（顶层 holder 仍是 P01）→ 行不属本人，无候选、不问。
  const counted = countedService(real);
  const swapped = {
    readStageTrialSceneSnapshot: (...args) => counted.service.readStageTrialSceneSnapshot(...args),
    recheckStageTrialSceneSnapshot: (...args) => counted.service.recheckStageTrialSceneSnapshot(...args),
    queryActorKnowledge: async (ctx, input) => {
      const target = input.holder === P01 ? P02 : input.holder;
      const result = await counted.service.queryActorKnowledge(ctx, { ...input, holder: target });
      if (input.holder === P01 && result?.ok === true) return { ...result, holder: P01 };
      return result;
    },
  };
  const wrong = witnessHarness(fixture, swapped);
  const third = await chooseTrialWitness(wrong.deps, wrong.ctx, { scene, actor: P01 });
  assert.deepEqual(third, { ok: false, code: 'none' }, '别人的行不能当成本人经历');
  assert.equal(wrong.questions.asks.length, 0);
  assertNoMarkers(third, [OLD.k2.perceived, 'K2'], '错人');

  assertStaysStable(before, await snapshot(fixture.root), '错人/支线错');
});

test('C19 问答接收会话必须与场和读取上下文一致，不能拿别的 agent 代答', async t => {
  const { fixture, binding } = await setupBound(t);
  const h = witnessHarness(fixture, stageService(fixture));
  const scene = makeScene(binding, h.ctx);
  h.agent.session.id = 'other-session';
  const result = await chooseTrialWitness(h.deps, h.ctx, { scene, actor: P01 });
  assert.deepEqual(result, { ok: false, code: 'invalid' });
  assert.equal(h.questions.asks.length, 0);
});

test('C20 知识编号最长 200 单元，超长不送进作者问答', async t => {
  const { fixture, binding } = await setupBound(t);
  await seedKnowledge(fixture.root, {
    knowledgeId: 'K'.repeat(201), chapterOrder: 1, quote: OLD.k1.quote, perceivedText: OLD.k1.perceived,
  });
  const h = witnessHarness(fixture, stageService(fixture));
  const scene = makeScene(binding, h.ctx);
  const result = await chooseTrialWitness(h.deps, h.ctx, { scene, actor: P01 });
  assert.deepEqual(result, { ok: false, code: 'none' });
  assert.equal(h.questions.asks.length, 0);
});
