/**
 * 0.2.26：stage 只试读的长篇本人经历选材。
 *
 * 全部经实际桌面工具定义入口 `writing_actor_stage`；演员运行时与模型回包是确定性替身，
 * 不代表真实模型实跑。夹具只用编号临时目录，不接触真实会话/作品。
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { apply } from '../dist/adapters/desktop/plugin.js';
import { createActorTool } from '../dist/adapters/desktop/actor-tools.js';
import { selectActorKnowledge } from '../dist/adapters/desktop/actor-knowledge-selection.js';
import { createFakeActorRuntime, packetOf } from './support/fake-actor-runtime.mjs';
import { createFakeDshHost } from './support/fake-dsh-host.mjs';
import { createFixture } from './support/fixtures.mjs';
import { adoptNext, openNext } from './support/story-fixtures.mjs';

const TARGET_ARMAN = '阿满把信折好';
const TARGET_YI = '阿乙把门关上';
const FORGOTTEN = '阿满留下的旧伞';
const HIDDEN = '影卫站在暗处';
const CONTENT_ONLY = '只看见一个背影';
const YI_SECRET = '自己的私事';
const NEAR = n => `近事${String(n).padStart(3, '0')}`;

const sha = async (root, rel) => createHash('sha256').update(await readFile(join(root, ...rel.split('/')))).digest('hex');

function actorFor(host, runtime, stageTrialOnly) {
  return createActorTool({
    ctx: host.ctx,
    actorPreset: 'writing-character-actor',
    ensurePreset: async () => ({ ok: true }),
    maxConcurrent: 3,
    timeoutMs: 1000,
    maxBeats: 2,
    createRuntime: () => runtime,
    ...(stageTrialOnly === true ? { stageTrialOnly: true } : {}),
  });
}

function execFor(host, fixture) {
  return host.exec({ id: fixture.ctx.sessionId, session: { id: fixture.ctx.sessionId, header: { cwd: fixture.root } } });
}

async function openAndDispatch(actor, host, fixture, continuationId, participants, opening = false, sceneExtra = {}) {
  const exec = execFor(host, fixture);
  const opened = await actor.tool.execute({
    action: 'open',
    ...(opening ? { opening: true } : { continuationId }),
    scene: { location: '渡口', participants, ...sceneExtra },
  }, exec);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await actor.tool.execute({ action: 'dispatch', sceneId: opened.scene.sceneId }, exec);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  return { opened, dispatched, exec };
}

function packetFor(runtime, actor) {
  const call = runtime.calls.filter(item => item.actor === actor).at(-1);
  assert.ok(call, `没有 ${actor} 的演员请求`);
  return packetOf(call);
}

async function longProject(t) {
  const fixture = await createFixture({
    title: '长篇本人经历选材夹具',
    branches: [{ id: 'main', title: '正文', dir: '正文', chapters: { '第001章-起点.md': '起点。\n' } }],
  });
  t.after(fixture.cleanup);

  const ch1 = [
    '甲在渡口看见阿满把信折好。',
    '甲在渡口看见阿乙把门关上。',
    '甲看见阿满留下的旧伞。',
    '甲看见影卫站在暗处。',
    '甲看见阿满走过，只看见一个背影。',
    '阿乙把门关上后想着自己的私事。',
  ].join('\n\n');
  await adoptNext(fixture, {
    title: '旧事',
    text: ch1,
    knowledgeChanges: [
      {
        holder: '甲', content: '阿满把信折好', acquisition: 'witnessed', belief: 'believes', memory: 'remembers',
        perceivedText: TARGET_ARMAN, topics: ['旧事'], basisQuote: '甲在渡口看见阿满把信折好。',
      },
      {
        holder: '甲', content: '阿乙把门关上', acquisition: 'witnessed', belief: 'believes', memory: 'remembers',
        perceivedText: TARGET_YI, topics: ['旧事'], basisQuote: '甲在渡口看见阿乙把门关上。',
      },
      {
        holder: '甲', content: '阿满留下的旧伞', acquisition: 'witnessed', belief: 'believes', memory: 'forgot',
        perceivedText: FORGOTTEN, topics: ['旧事'], basisQuote: '甲看见阿满留下的旧伞。',
      },
      {
        holder: '甲', content: '影卫站在暗处', acquisition: 'witnessed', belief: 'believes', memory: 'remembers',
        perceivedText: HIDDEN, topics: ['旧事'], basisQuote: '甲看见影卫站在暗处。',
      },
      {
        holder: '甲', content: '写手摘要里出现阿满', acquisition: 'witnessed', belief: 'believes', memory: 'remembers',
        perceivedText: CONTENT_ONLY, source: '阿满', topics: ['阿满'], basisQuote: '甲看见阿满走过，只看见一个背影。',
      },
      {
        holder: '阿乙', content: '阿乙的私事', acquisition: 'witnessed', belief: 'believes', memory: 'remembers',
        perceivedText: YI_SECRET, topics: ['阿乙'], basisQuote: '阿乙把门关上后想着自己的私事。',
      },
    ],
  });

  const nearText = Array.from({ length: 105 }, (_, index) => `甲记得${NEAR(index + 1)}。`);
  await adoptNext(fixture, {
    title: '近事',
    text: nearText.join('\n\n'),
    knowledgeChanges: nearText.map((basisQuote, index) => {
      const number = index + 1;
      return {
        holder: '甲',
        content: number === 50 ? '写手摘要里出现阿满' : `近事${String(number).padStart(3, '0')}摘要`,
        acquisition: number === 105 ? 'guessed' : 'witnessed',
        belief: number === 105 ? 'doubts' : 'believes',
        memory: number === 100 ? 'forgot' : number === 105 ? 'unknown' : 'remembers',
        perceivedText: NEAR(number),
        ...(number === 50 ? { source: '阿满', topics: ['阿满'] } : { topics: ['近事'] }),
        basisQuote,
      };
    }),
  });
  const begun = await openNext(fixture);
  const index = JSON.parse(await fixture.readText('.writing/project.json'));
  const oldChapter = index.chapters.find(chapter => chapter.title === '旧事');
  assert.ok(oldChapter, '旧事章应已登记');
  const profile = {
    version: 1,
    projectId: index.projectId,
    characters: [{
      id: 'jia', name: '甲', aliases: [],
      notes: [{
        id: 'old-letter', topics: ['旧事'], observation: '旧事里甲看见阿满。',
        basis: { chapterId: oldChapter.id, revisionId: oldChapter.revisionId, quote: '甲在渡口看见阿满把信折好。' },
      }],
    }],
  };
  await writeFile(join(fixture.root, '.writing', 'character-profiles.json'), JSON.stringify(profile, null, 2) + '\n', 'utf8');
  return { fixture, continuationId: begun.continuationId, index, oldChapter };
}

async function hashes(fixture, index) {
  const files = ['.writing/project.json', '.writing/character-profiles.json', ...index.chapters.map(chapter => chapter.file)];
  return Object.fromEntries(await Promise.all(files.map(async file => [file, await sha(fixture.root, file)])));
}

test('stage 只试读长篇选材：超过100条，最近优先、旧对象留席、同章有序、猜疑保留原渠道', async t => {
  const { fixture, continuationId, index } = await longProject(t);
  const host = createFakeDshHost({ root: fixture.root });
  t.after(() => host.dispose());
  const mounted = await hashes(fixture, index);
  const runtime = createFakeActorRuntime({ responses: { 甲: { outcome: 'silent', text: '' } } });
  const actor = actorFor(host, runtime, true);
  t.after(() => actor.dispose());
  assert.equal(Object.hasOwn(actor.tool.parameters.properties, 'stageTrialOnly'), false, '不新增模型可传参数');

  const normalBefore = await fixture.service.queryKnowledge(fixture.ctx, {
    continuationId, view: 'character', holder: '甲', limit: 30,
  });
  assert.equal(normalBefore.ok, true);
  assert.equal(normalBefore.knowledge.length, 30, '普通角色查询仍只返回最早30条');
  assert.equal(normalBefore.truncated, true);
  const normalJson = JSON.stringify(normalBefore);
  assert.equal(normalBefore.knowledge.some(item => item.content === NEAR(105)), false);

  const queryHost = createFakeDshHost({ root: fixture.root });
  t.after(() => queryHost.dispose());
  apply(queryHost.ctx, { formalCard: false, openingTrial: false, segmentedWriting: true, allowGlobalTools: [], omitTools: [] });
  const queryTool = queryHost.registered.get('writing_knowledge_query');
  const queryToolResult = await queryTool.execute({ continuationId, view: 'character', holder: '甲', limit: 30 }, execFor(queryHost, fixture));
  assert.deepEqual(queryToolResult, normalBefore, '桌面角色查询工具输出逐字保持普通查询');

  await openAndDispatch(actor, host, fixture, continuationId, [
    { holder: '甲', feedback: 'now' },
    { holder: '阿满', feedback: 'none' },
  ]);
  const packet = packetFor(runtime, '甲');
  const memories = packet.memories;
  assert.equal(memories.length, 30);
  assert.ok(memories.reduce((sum, item) => sum + item.text.length, 0) <= 4000);
  assert.equal(memories[0].text, TARGET_ARMAN, '较早的当场对象相关经历要留席并按时间正序');
  assert.equal(memories.some(item => item.text === FORGOTTEN), false, '已忘内容不投送');
  assert.equal(memories.some(item => item.text === HIDDEN), false, '不在场的隐藏姓名不触发匹配');
  assert.equal(memories.some(item => item.text === CONTENT_ONLY), false, '作者摘要/content 不触发匹配');
  assert.equal(memories.some(item => item.text === TARGET_YI), false, '未在场的对象不触发匹配');
  assert.equal(memories.some(item => item.text === NEAR(1)), false, '不是最早30条');
  assert.equal(memories.some(item => item.text === NEAR(100)), false, '近事里已忘的条目也不占名额');
  assert.equal(memories.some(item => item.text === NEAR(105)), true, '最新经历优先');
  const guessed = memories.find(item => item.text === NEAR(105));
  assert.deepEqual({ channel: guessed.channel, belief: guessed.belief, memory: guessed.memory }, { channel: 'guessed', belief: 'doubts', memory: 'unknown' }, '猜测不能升格，四字段原样保留');
  for (const item of memories) assert.deepEqual(Object.keys(item).sort(), ['belief', 'channel', 'memory', 'text']);
  const nearNumbers = memories.filter(item => /^近事\d{3}$/u.test(item.text)).map(item => Number(item.text.slice(2)));
  assert.deepEqual(nearNumbers, [...nearNumbers].sort((left, right) => left - right), '同章顺序确定且选完按时间正序');
  assert.equal(JSON.stringify(packet).includes(FORGOTTEN), false);
  assert.equal(JSON.stringify(packet).includes('近事100'), false);

  const normalAfter = await fixture.service.queryKnowledge(fixture.ctx, {
    continuationId, view: 'character', holder: '甲', limit: 30,
  });
  assert.equal(JSON.stringify(normalAfter), normalJson, '演员选材不改普通角色查询');
  const after = await hashes(fixture, index);
  assert.deepEqual(after, mounted, '原文/索引/画像在演员选材后未改');
});

test('stage 只试读换对象、隐藏在场、两人隔离与空资料', async t => {
  const { fixture, continuationId } = await longProject(t);
  const host = createFakeDshHost({ root: fixture.root });
  t.after(() => host.dispose());

  const runtimeYi = createFakeActorRuntime({ responses: { 甲: { outcome: 'silent', text: '' } } });
  const actorYi = actorFor(host, runtimeYi, true);
  t.after(() => actorYi.dispose());
  await openAndDispatch(actorYi, host, fixture, continuationId, [
    { holder: '甲', feedback: 'now' },
    { holder: '阿乙', feedback: 'none' },
  ]);
  const yiPacket = packetFor(runtimeYi, '甲');
  assert.equal(yiPacket.memories[0].text, TARGET_YI);
  assert.equal(yiPacket.memories.some(item => item.text === TARGET_ARMAN), false, '换对象后只留新对象经验');

  const runtimeHidden = createFakeActorRuntime({ responses: { 甲: { outcome: 'silent', text: '' } } });
  const hiddenActor = actorFor(host, runtimeHidden, true);
  t.after(() => hiddenActor.dispose());
  await openAndDispatch(hiddenActor, host, fixture, continuationId, [
    // 甲自己的 visibleTo 指向阿满，但阿满的 visibleTo 不包含甲：甲仍看不见阿满。
    { holder: '甲', feedback: 'now', visibleTo: ['阿满'] },
    { holder: '阿满', feedback: 'none', visibleTo: ['阿乙'] },
    { holder: '阿乙', feedback: 'none', visibleTo: [] },
    { holder: '影卫', feedback: 'none', visibleTo: [] },
  ]);
  const hiddenPacket = packetFor(runtimeHidden, '甲');
  assert.equal(hiddenPacket.memories.length, 30);
  assert.equal(hiddenPacket.memories.some(item => item.text === TARGET_ARMAN), false);
  assert.equal(hiddenPacket.memories.some(item => item.text === TARGET_YI), false);
  assert.equal(hiddenPacket.memories.some(item => item.text === HIDDEN), false);
  assert.equal(hiddenPacket.memories.some(item => item.text.startsWith('近事')), true);
  assert.equal(JSON.stringify(hiddenPacket).includes('阿满'), false, '未察觉对象的姓名不泄漏');
  assert.equal(JSON.stringify(hiddenPacket).includes('影卫'), false);

  const runtimeBoth = createFakeActorRuntime({
    responses: { 甲: { outcome: 'silent', text: '' }, 阿乙: { outcome: 'silent', text: '' } },
  });
  const bothActor = actorFor(host, runtimeBoth, true);
  t.after(() => bothActor.dispose());
  await openAndDispatch(bothActor, host, fixture, continuationId, [
    { holder: '甲', feedback: 'now' },
    { holder: '阿乙', feedback: 'now' },
  ]);
  const jiaPacket = packetFor(runtimeBoth, '甲');
  const yiPacket2 = packetFor(runtimeBoth, '阿乙');
  assert.equal(jiaPacket.memories.some(item => item.text === YI_SECRET), false, '甲不能收到阿乙的记忆');
  assert.equal(yiPacket2.memories.some(item => item.text === YI_SECRET), true, '阿乙保留自己的记忆');
  assert.equal(yiPacket2.memories.some(item => /^近事\d{3}$/u.test(item.text)), false, '阿乙不能收到甲的长篇经历');
  assert.equal(yiPacket2.memories.some(item => item.text === TARGET_ARMAN), false);

  const runtimeEmpty = createFakeActorRuntime({ responses: { 丙: { outcome: 'silent', text: '' } } });
  const emptyActor = actorFor(host, runtimeEmpty, true);
  t.after(() => emptyActor.dispose());
  await openAndDispatch(emptyActor, host, fixture, continuationId, [
    { holder: '丙', feedback: 'now' },
  ]);
  const emptyPacket = packetFor(runtimeEmpty, '丙');
  assert.deepEqual(emptyPacket.memories, [], '无关/空资料不补造');
});

test('stage 只试读来源变化不复用旧选材；旧模式仍走普通30条；首章无数据不补造', async t => {
  const { fixture, continuationId, index } = await longProject(t);
  const host = createFakeDshHost({ root: fixture.root });
  t.after(() => host.dispose());

  const runtimeStage = createFakeActorRuntime({ responses: { 甲: { outcome: 'silent', text: '' } } });
  const stageActor = actorFor(host, runtimeStage, true);
  t.after(() => stageActor.dispose());
  await openAndDispatch(stageActor, host, fixture, continuationId, [
    { holder: '甲', feedback: 'now' },
    { holder: '阿满', feedback: 'none' },
  ]);
  const beforeSource = packetFor(runtimeStage, '甲');
  assert.equal(beforeSource.memories.some(item => item.text === TARGET_ARMAN), true);

  // 旧模式：同一夹具不传 stageTrialOnly，仍走普通 queryKnowledge 的最早30条。
  const runtimeOld = createFakeActorRuntime({ responses: { 甲: { outcome: 'silent', text: '' } } });
  const oldActor = actorFor(host, runtimeOld, false);
  t.after(() => oldActor.dispose());
  await openAndDispatch(oldActor, host, fixture, continuationId, [
    { holder: '甲', feedback: 'now' },
    { holder: '阿满', feedback: 'none' },
  ]);
  const oldPacket = packetFor(runtimeOld, '甲');
  assert.equal(oldPacket.memories.some(item => item.text === NEAR(1)), true, '旧模式保留最早30条');
  assert.equal(oldPacket.memories.some(item => item.text === NEAR(105)), false);
  assert.equal(oldPacket.memories.some(item => item.text === TARGET_ARMAN), true);

  // 来源章被改：不能沿用上一场已选出的旧对象经历，也不能复活已忘内容。
  const oldChapterFile = index.chapters.find(chapter => chapter.title === '旧事').file;
  await writeFile(join(fixture.root, ...oldChapterFile.split('/')), '旧事来源已改，不再含原句。\n', 'utf8');
  await openAndDispatch(stageActor, host, fixture, continuationId, [
    { holder: '甲', feedback: 'now' },
    { holder: '阿满', feedback: 'none' },
  ]);
  const afterSource = packetFor(runtimeStage, '甲');
  assert.equal(afterSource.memories.some(item => item.text === TARGET_ARMAN), false, '来源失效后旧对象经历不能复用');
  assert.equal(afterSource.memories.some(item => item.text === FORGOTTEN), false);
  assert.equal(afterSource.memories.length, 30);

  // 首章临时身份没有登记知识数据：不补造旧资料。
  const root = await mkdtemp(join(tmpdir(), 'dsh-actor-opening-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const openingHost = createFakeDshHost({ root });
  t.after(() => openingHost.dispose());
  const openingRuntime = createFakeActorRuntime({ responses: { 丁: { outcome: 'silent', text: '' } } });
  const openingActor = actorFor(openingHost, openingRuntime, true);
  t.after(() => openingActor.dispose());
  const exec = openingHost.exec({ id: 'opening-session', session: { id: 'opening-session', header: { cwd: root } } });
  const opened = await openingActor.tool.execute({
    action: 'open', opening: true,
    scene: { location: '渡口', participants: [{ holder: '丁', feedback: 'now' }] },
  }, exec);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await openingActor.tool.execute({ action: 'dispatch', sceneId: opened.scene.sceneId }, exec);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  assert.deepEqual(packetOf(openingRuntime.calls.at(-1)).memories, [], '首章无数据不补造');
});

test('stage 选材预算边界：超过4000字符时整句保留、最近优先、旧对象留席', () => {
  const longText = prefix => `${prefix}${'很长'.repeat(98)}`;
  const items = Array.from({ length: 40 }, (_, index) => ({
    knowledgeId: `k-${index}`,
    holder: '甲',
    content: `摘要${index}`,
    perceivedText: index === 0 ? `阿满${'旧'.repeat(18)}` : longText(`近事${String(index).padStart(3, '0')}`),
    acquisition: 'witnessed',
    belief: 'believes',
    memory: 'remembers',
    acquiredAt: { chapterId: 'c', revisionId: 'r', quote: '', revisionMatches: true, sourceStatus: 'verified', stale: false },
  }));
  const scene = { participants: [{ holder: '甲', feedback: 'now' }, { holder: '阿满', feedback: 'none' }] };
  const selected = selectActorKnowledge(items, scene, '甲');
  assert.ok(selected.length <= 30);
  assert.ok(selected.reduce((sum, item) => sum + item.perceivedText.length, 0) <= 4000);
  assert.equal(selected[0].perceivedText, items[0].perceivedText, '旧的当场对象相关经历保留席位');
  assert.equal(selected.some(item => item.perceivedText === items[39].perceivedText), true, '最近经历优先');
  for (const item of selected) assert.equal(items.some(original => original.perceivedText === item.perceivedText), true, '不能截半句或改写');
  assert.equal(JSON.stringify(selected).includes('很长很长'), true);
});
test('stage 选材回归：32条无命中只取最近30条、命中1条、同章多个、预算整句边界', () => {
  const item = (text, index = 0) => ({
    knowledgeId: `k-${index}`, holder: 'AA', content: '摘要', perceivedText: text,
    acquisition: 'witnessed', belief: 'believes', memory: 'remembers',
    acquiredAt: { chapterId: 'c', revisionId: 'r', quote: '', revisionMatches: true, sourceStatus: 'verified', stale: false },
  });
  const scene = { participants: [{ holder: 'AA', feedback: 'now' }] };

  // 复现：32 条有效的 100 字符片段，无任何在场者姓名；最近30条应为 002..031，不能因重复计 used 变成 005..031。
  const noMatchItems = Array.from({ length: 32 }, (_, index) => item(`${String(index).padStart(3, '0')}${'字'.repeat(97)}`, index));
  const noMatch = selectActorKnowledge(noMatchItems, scene, 'AA');
  assert.equal(noMatch.length, 30);
  assert.deepEqual(noMatch.map(row => row.perceivedText.slice(0, 3)), Array.from({ length: 30 }, (_, index) => String(index + 2).padStart(3, '0')));
  assert.ok(noMatch.reduce((sum, row) => sum + row.perceivedText.length, 0) <= 4000);

  // 命中 1 条旧的可见对象经历：旧记录占一席，其余由近期补齐。
  const oneTargetItems = [
    item(`阿满${'旧'.repeat(98)}`, 0),
    ...Array.from({ length: 31 }, (_, index) => item(`${String(index + 1).padStart(3, '0')}${'字'.repeat(97)}`, index + 1)),
  ];
  const oneTarget = selectActorKnowledge(oneTargetItems, { participants: [{ holder: 'AA', feedback: 'now' }, { holder: '阿满', feedback: 'none' }] }, 'AA');
  assert.equal(oneTarget.length, 30);
  assert.equal(oneTarget.some(row => row.perceivedText.startsWith('阿满')), true);
  assert.equal(oneTarget.some(row => row.perceivedText.startsWith('031')), true);

  // 多个同章对象记录：最多留较早的 3 席，选最新 3 条，再按时间正序。
  const multiItems = [
    ...Array.from({ length: 10 }, (_, index) => item(`阿满旧事${index}`, index)),
    ...Array.from({ length: 30 }, (_, index) => item(`近事${index}`, index + 10)),
  ];
  const multi = selectActorKnowledge(multiItems, { participants: [{ holder: 'AA', feedback: 'now' }, { holder: '阿满', feedback: 'none' }] }, 'AA');
  assert.equal(multi.length, 30);
  assert.deepEqual(multi.map(row => row.perceivedText).filter(text => text.startsWith('阿满旧事')), ['阿满旧事7', '阿满旧事8', '阿满旧事9']);
  assert.equal(multi[0].perceivedText, '阿满旧事7');
  assert.equal(multi[3].perceivedText, '近事3');

  // 预算正好 4000 全保留；多一字就整条跳过，不截半句。
  const lengths = [...Array(28).fill(133), 138, 138];
  const exactTexts = lengths.map((length, index) => `${String(index).padStart(2, '0')}${'文'.repeat(length - 2)}`);
  assert.equal(exactTexts.reduce((sum, text) => sum + text.length, 0), 4000);
  const exactItems = exactTexts.map((text, index) => item(text, index));
  const exact = selectActorKnowledge(exactItems, scene, 'AA');
  assert.equal(exact.length, 30);
  assert.equal(exact.reduce((sum, row) => sum + row.perceivedText.length, 0), 4000);
  assert.deepEqual(exact.map(row => row.perceivedText), exactTexts);

  const overTexts = exactTexts.slice();
  overTexts[0] = `${overTexts[0]}字`;
  const over = selectActorKnowledge(overTexts.map((text, index) => item(text, index)), scene, 'AA');
  assert.equal(over.length, 29);
  assert.ok(over.reduce((sum, row) => sum + row.perceivedText.length, 0) <= 4000);
  assert.equal(over.every(row => exactTexts.includes(row.perceivedText)), true, '不能截半句或引入新文本');
  assert.equal(over.some(row => row.perceivedText === overTexts[0]), false, '超一字的整条被跳过');
});

test('stage 只试读：跨holder的同一认知不能错投；失效任务接点拒绝内部角色投影', async t => {
  const { fixture, continuationId, index } = await longProject(t);
  const indexFile = '.writing/project.json';
  const raw = JSON.parse(await readFile(join(fixture.root, ...indexFile.split('/')), 'utf8'));
  const original = raw.knowledgeRecords.find(record => record.holder === '甲' && record.perceivedText === TARGET_ARMAN);
  assert.ok(original);
  raw.knowledgeRecords.push({
    ...original,
    recordId: `${original.recordId}:wrong-holder`,
    previousRecordId: original.recordId,
    holder: '阿乙',
  });
  await writeFile(join(fixture.root, ...indexFile.split('/')), JSON.stringify(raw, null, 2) + '\n', 'utf8');

  const wrong = await fixture.service.queryActorKnowledge(fixture.ctx, { continuationId, holder: '阿乙' });
  assert.equal(wrong.ok, true);
  assert.equal(wrong.knowledge.some(item => item.perceivedText === TARGET_ARMAN), false, '最初取得人和后续更新人不一致，不能把最初感知投给后来的人');
  const originalHolder = await fixture.service.queryActorKnowledge(fixture.ctx, { continuationId, holder: '甲' });
  assert.equal(originalHolder.ok, true);
  assert.equal(originalHolder.knowledge.some(item => item.perceivedText === TARGET_ARMAN), false, '不一致状态整体不接受，不向任何一方错投');

  const host = createFakeDshHost({ root: fixture.root });
  t.after(() => host.dispose());
  const runtime = createFakeActorRuntime({ responses: { 阿乙: { outcome: 'silent', text: '' } } });
  const actor = actorFor(host, runtime, true);
  t.after(() => actor.dispose());
  await openAndDispatch(actor, host, fixture, continuationId, [
    { holder: '阿乙', feedback: 'now' },
    { holder: '阿满', feedback: 'none' },
  ]);
  const wrongHolderPacket = packetFor(runtime, '阿乙');
  assert.equal(wrongHolderPacket.memories.some(item => item.text === TARGET_ARMAN), false, '演员材料也不能错投最初感知');

  const predecessor = index.chapters.find(chapter => chapter.title === '近事');
  await writeFile(join(fixture.root, ...predecessor.file.split('/')), '近事来源已改，接点失效。\n', 'utf8');
  const invalid = await fixture.service.queryActorKnowledge(fixture.ctx, { continuationId, holder: '甲' });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.code, 'predecessor_invalidated');
});
test('0.2.33b stage 选材：reach 有向可见性、visibleTo 更严与无表旧行为', () => {
  const item = (text, index) => ({
    knowledgeId: `reach-k-${index}`, holder: '甲', content: '摘要', perceivedText: text,
    acquisition: 'witnessed', belief: 'believes', memory: 'remembers',
    acquiredAt: { chapterId: 'c', revisionId: 'r', quote: '', revisionMatches: true, sourceStatus: 'verified', stale: false },
  });
  const items = Array.from({ length: 34 }, (_, index) => item(index === 0 ? '门外阿乙' : `编号${String(index).padStart(2, '0')}`, index));
  const jia = { holder: '甲', feedback: 'now' };
  const yi = { holder: '阿乙', feedback: 'none' };
  const bing = { holder: '阿丙', feedback: 'none' };
  const hiddenReach = [
    { from: '甲', to: '阿乙', sight: true, hearing: 'none' },
    { from: '阿乙', to: '甲', sight: false, hearing: 'none' },
    { from: '甲', to: '阿丙', sight: true, hearing: 'clear' },
    { from: '阿丙', to: '甲', sight: true, hearing: 'clear' },
  ];
  const removedReach = [
    { from: '甲', to: '阿丙', sight: true, hearing: 'clear' },
    { from: '阿丙', to: '甲', sight: true, hearing: 'clear' },
  ];
  const visibleReach = [
    { from: '甲', to: '阿乙', sight: true, hearing: 'none' },
    { from: '阿乙', to: '甲', sight: true, hearing: 'none' },
    { from: '甲', to: '阿丙', sight: true, hearing: 'clear' },
    { from: '阿丙', to: '甲', sight: true, hearing: 'clear' },
  ];
  const texts = selected => selected.map(row => row.perceivedText);
  const hidden = texts(selectActorKnowledge(items, { participants: [jia, yi, bing], reach: hiddenReach }, '甲'));
  const removed = texts(selectActorKnowledge(items, { participants: [jia, bing], reach: removedReach }, '甲'));
  const visible = texts(selectActorKnowledge(items, { participants: [jia, yi, bing], reach: visibleReach }, '甲'));
  const noTable = texts(selectActorKnowledge(items, { participants: [jia, yi, bing] }, '甲'));
  const visibleToStricter = texts(selectActorKnowledge(items, {
    participants: [jia, { ...yi, visibleTo: [] }, bing], reach: visibleReach,
  }, '甲'));

  assert.deepEqual(hidden, removed, '乙在场但看不见与移走乙的选材完全一致');
  assert.equal(hidden.includes('门外阿乙'), false, '有向 reach 下甲看不见乙，门外乙姓名不能触发旧经历');
  assert.equal(hidden.length, 30);
  assert.deepEqual(noTable, visible, '无 reach 表保持旧 visibleTo 行为');
  assert.equal(noTable.includes('门外阿乙'), true, '无表时默认可见的乙仍触发旧经历');
  assert.equal(visible.includes('门外阿乙'), true, '乙现身且可见时才选回');
  assert.equal(visible.length, 30);
  assert.equal(hidden.includes('编号04'), true);
  assert.equal(visible.includes('编号04'), false, '可见乙时相关旧经历占席');
  assert.deepEqual(visibleToStricter, hidden, 'reach sight 为真也不能越过原 visibleTo 更严限制');
});

test('0.2.33b stage 选材实发：乙在场不可见与移走乙的请求全文一致，可见才选回', async t => {
  const fixture = await createFixture({
    title: 'reach选材实发夹具',
    branches: [{ id: 'main', title: '正文', dir: '正文', chapters: { '第001章-起点.md': '起点。\n' } }],
  });
  t.after(fixture.cleanup);
  const lines = Array.from({ length: 34 }, (_, index) => index === 0
    ? '甲看见门外阿乙站着。'
    : `甲记得编号${String(index).padStart(2, '0')}。`);
  await adoptNext(fixture, {
    title: '旧事',
    text: lines.join('\n\n'),
    knowledgeChanges: lines.map((line, index) => {
      const text = index === 0 ? '门外阿乙' : `编号${String(index).padStart(2, '0')}`;
      return {
        holder: '甲', content: text, acquisition: 'witnessed', belief: 'believes', memory: 'remembers',
        perceivedText: text, topics: ['旧事'], basisQuote: line,
      };
    }),
  });
  const begun = await openNext(fixture);
  const continuationId = begun.continuationId;
  const jia = { holder: '甲', feedback: 'now' };
  const yi = { holder: '阿乙', feedback: 'none' };
  const bing = { holder: '阿丙', feedback: 'none' };
  const hiddenReach = [
    { from: '甲', to: '阿乙', sight: true, hearing: 'none' },
    { from: '阿乙', to: '甲', sight: false, hearing: 'none' },
    { from: '甲', to: '阿丙', sight: true, hearing: 'clear' },
    { from: '阿丙', to: '甲', sight: true, hearing: 'clear' },
  ];
  const removedReach = [
    { from: '甲', to: '阿丙', sight: true, hearing: 'clear' },
    { from: '阿丙', to: '甲', sight: true, hearing: 'clear' },
  ];
  const visibleReach = [
    { from: '甲', to: '阿乙', sight: true, hearing: 'none' },
    { from: '阿乙', to: '甲', sight: true, hearing: 'none' },
    { from: '甲', to: '阿丙', sight: true, hearing: 'clear' },
    { from: '阿丙', to: '甲', sight: true, hearing: 'clear' },
  ];

  async function capture(participants, reach) {
    const host = createFakeDshHost({ root: fixture.root });
    t.after(() => host.dispose());
    const runtime = createFakeActorRuntime({ responses: { 甲: { outcome: 'silent', text: '' } } });
    const actor = actorFor(host, runtime, true);
    t.after(() => actor.dispose());
    await openAndDispatch(actor, host, fixture, continuationId, participants, false, { reach });
    const call = runtime.calls.find(item => item.actor === '甲');
    assert.ok(call);
    return { prompt: call.prompt, packet: packetOf(call) };
  }

  const hidden = await capture([jia, yi, bing], hiddenReach);
  const removed = await capture([jia, bing], removedReach);
  const visible = await capture([jia, yi, bing], visibleReach);

  assert.deepEqual(hidden.packet.situation.present, ['阿丙'], '甲看不见乙，present 不含乙');
  assert.deepEqual(removed.packet.situation.present, ['阿丙']);
  assert.deepEqual(visible.packet.situation.present, ['阿乙', '阿丙'], '乙可见时 present 才出现');
  assert.equal(hidden.prompt, removed.prompt, '乙在场不可见与移走乙的实发全文逐字一致');
  assert.deepEqual(hidden.packet.memories, removed.packet.memories);
  assert.equal(hidden.packet.memories.some(item => item.text === '门外阿乙'), false);
  assert.equal(hidden.packet.memories[0].text, '编号04');
  assert.equal(visible.packet.memories[0].text, '门外阿乙', '乙现身可见时才选回');
  assert.equal(visible.packet.memories.some(item => item.text === '编号04'), false);
});