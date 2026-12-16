/**
 * 电脑版宿主适配契约测试：不安装、不重启，用按 DSH 接口形状实现的宿主替身验证
 * 工具注册、会话工作区绑定、作者问答真实通道、渲染内容与“无授权不写入”。
 *
 * 这不等于真机验证：真实 DSH 的槽位、界面与问答卡片仍要安装后在宿主里核实。
 */

import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { apply, inject, name } from '../dist/adapters/desktop/plugin.js';
import { ALLOWED_GLOBAL_TOOLS, WRITING_TOOL_NAMES } from '../dist/adapters/desktop/tools.js';
import { createFakeDshHost } from './support/fake-dsh-host.mjs';

const hosts = [];
after(async () => {
  await Promise.all(hosts.map(host => host.dispose()));
});

async function hostWithChapters(chapters) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-writing-host-'));
  const host = createFakeDshHost({ root });
  hosts.push(host);
  const { mkdir } = await import('node:fs/promises');
  await mkdir(join(root, '正文'), { recursive: true });
  for (const [fileName, text] of Object.entries(chapters)) {
    await writeFile(join(root, '正文', fileName), text, 'utf8');
  }
  apply(host.ctx);
  return { host, root };
}

function tool(host, toolName) {
  const definition = host.registered.get(toolName);
  assert.ok(definition, `工具 ${toolName} 没有注册`);
  return definition;
}

async function call(host, toolName, args) {
  return tool(host, toolName).execute(args, host.exec());
}

async function initProject(host) {
  const result = await call(host, 'writing_project_init', {
    title: '宿主测试作品',
    branches: [{ id: 'main', title: '主线', dir: '正文' }],
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  return result;
}

test('插件入口声明与注册：导出 apply/inject/name，注册写作工具，并收窄全局工具面', async () => {
  const { host } = await hostWithChapters({
    '第001章-起点.md': '天刚亮，渡口还没有人。\n他把包袱放在石阶上。',
  });
  assert.equal(name, 'writing-core');
  assert.deepEqual(inject, ['tools']);
  assert.deepEqual([...host.registered.keys()], [...WRITING_TOOL_NAMES]);
  assert.ok(host.registered.has('writing_delete_file'));
  assert.equal(host.restrictions.length, 1);
  const deny = host.restrictions[0].deny;
  assert.ok(Array.isArray(deny));
  for (const globalName of ['read', 'write', 'edit', 'bash', 'ask_user_question']) {
    assert.ok(deny.includes(globalName), `全局工具 ${globalName} 应被挡在写作预设外（基础 read/write/edit 由预设自己挂载，不受这条限制影响）`);
  }
  assert.deepEqual(ALLOWED_GLOBAL_TOOLS, []);
  // 每个工具都有参数 schema、输出 schema 与渲染函数
  for (const [toolName, definition] of host.registered) {
    assert.equal(typeof definition.description, 'string', `${toolName} 缺少说明`);
    assert.equal(definition.parameters.type, 'object');
    assert.equal(definition.output.schema.type, 'object');
    assert.equal(typeof definition.output.render, 'function');
  }
});

test('基础文件删除工具：只删普通文件，拒绝目录、越界路径与 .writing 状态目录', async () => {
  const { host, root } = await hostWithChapters({
    '第001章-起点.md': '天刚亮，渡口还没有人。',
  });
  await writeFile(join(root, '设定资料.md'), '一份设定。', 'utf8');
  const deleted = await call(host, 'writing_delete_file', { path: '设定资料.md' });
  assert.equal(deleted.ok, true, JSON.stringify(deleted));
  await assert.rejects(readFile(join(root, '设定资料.md'), 'utf8'));

  const traversal = await call(host, 'writing_delete_file', { path: '../外面.md' });
  assert.equal(traversal.ok, false);
  assert.equal(traversal.code, 'invalid_path');
  const directory = await call(host, 'writing_delete_file', { path: '正文' });
  assert.equal(directory.ok, false);
  assert.equal(directory.code, 'not_a_file');
  const missing = await call(host, 'writing_delete_file', { path: '不存在.md' });
  assert.equal(missing.ok, false);
  assert.equal(missing.code, 'not_found');
  const stateDir = await call(host, 'writing_delete_file', { path: '.writing/project.json' });
  assert.equal(stateDir.ok, false);
  assert.equal(stateDir.code, 'formal_path_protected');
  const emptyPath = call(host, 'writing_delete_file', { path: '' });
  await assert.rejects(emptyPath, /path/);
});

test('受限文件工具：已登记正文与 .writing 状态不可直接写/删，作者材料可写', async () => {
  const { host, root } = await hostWithChapters({
    '第001章-起点.md': '天刚亮，渡口还没有人。',
  });
  await initProject(host);
  // 已登记正文：写、改、删都被程序拒绝
  const writeChapter = await call(host, 'writing_write_file', {
    path: '正文/第001章-起点.md',
    text: '被直接覆盖的正文。',
  });
  assert.equal(writeChapter.ok, false);
  assert.equal(writeChapter.code, 'formal_path_protected');
  const editChapter = await call(host, 'writing_edit_file', {
    path: '正文/第001章-起点.md',
    oldString: '天刚亮',
    newString: '天已亮',
  });
  assert.equal(editChapter.ok, false);
  assert.equal(editChapter.code, 'formal_path_protected');
  const deleteChapter = await call(host, 'writing_delete_file', { path: '正文/第001章-起点.md' });
  assert.equal(deleteChapter.ok, false);
  assert.equal(deleteChapter.code, 'formal_path_protected');
  // .writing 状态不可写
  const writeIndex = await call(host, 'writing_write_file', { path: '.writing/project.json', text: '{}' });
  assert.equal(writeIndex.ok, false);
  assert.equal(writeIndex.code, 'formal_path_protected');
  // 作者材料可以写、改、删
  const created = await call(host, 'writing_write_file', { path: '资料/人物.md', text: '许不平，混世大魔王。' });
  assert.equal(created.ok, true, JSON.stringify(created));
  assert.equal(created.operation, 'create');
  assert.equal(await readFile(join(root, '资料', '人物.md'), 'utf8'), '许不平，混世大魔王。');
  const edited = await call(host, 'writing_edit_file', {
    path: '资料/人物.md',
    oldString: '混世大魔王',
    newString: '渡厄大魔王',
  });
  assert.equal(edited.ok, true, JSON.stringify(edited));
  assert.equal(await readFile(join(root, '资料', '人物.md'), 'utf8'), '许不平，渡厄大魔王。');
  const removed = await call(host, 'writing_delete_file', { path: '资料/人物.md' });
  assert.equal(removed.ok, true, JSON.stringify(removed));
  await assert.rejects(readFile(join(root, '资料', '人物.md'), 'utf8'));
});

test('真实链路（宿主替身）：初始化 → 前章原文返回 → 冻结 → 审核 → 试稿 → 作者确认采用', async () => {
  const { host, root } = await hostWithChapters({
    '第001章-起点.md': '天刚亮，渡口还没有人。\n他把包袱放在石阶上。',
    '第002章-渡船.md': '船工说今天只走一趟。\n他点了点头，没有还价。',
  });
  await initProject(host);

  const begun = await call(host, 'writing_begin', {});
  assert.equal(begun.ok, true, JSON.stringify(begun));
  assert.equal(begun.predecessor.text, '船工说今天只走一趟。\n他点了点头，没有还价。');
  const beginRender = tool(host, 'writing_begin').output.render({}, begun)
    .map(block => block.text).join('\n');
  assert.ok(beginRender.includes('船工说今天只走一趟。'), 'begin 必须把前章原文交给模型');
  assert.ok(beginRender.includes('前章真实原文'));

  const draftText = '渡船靠岸时，天已经大亮。\n他把包袱递给船工，自己先跳上码头。';
  const frozen = await call(host, 'writing_draft', {
    continuationId: begun.continuationId,
    text: draftText,
  });
  assert.equal(frozen.ok, true, JSON.stringify(frozen));

  const reviewed = await call(host, 'writing_review', {
    continuationId: begun.continuationId,
    draftId: frozen.draftId,
    verdict: 'pass',
    summary: '同版通读一遍，动作衔接成立。',
    findings: [],
  });
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));

  const indexBefore = await readFile(join(root, '.writing', 'project.json'), 'utf8');
  const previewed = await call(host, 'writing_preview', {
    continuationId: begun.continuationId,
    draftId: frozen.draftId,
  });
  assert.equal(previewed.ok, true, JSON.stringify(previewed));
  const previewRender = tool(host, 'writing_preview').output.render({}, previewed)
    .map(block => block.text).join('\n');
  assert.ok(previewRender.includes(draftText), '试稿必须完整展示正文');
  assert.ok(previewRender.includes('没有写入正式定稿'));
  assert.ok(previewRender.includes('原样写进你的回复'), '试稿交付必须要求 agent 把正文写进对话回复');
  assert.equal(previewed.text, draftText, '普通写作的试稿原始返回值仍带正文');
  assert.equal(await readFile(join(root, '.writing', 'project.json'), 'utf8'), indexBefore);

  // 作者在真实问答渠道里选择“采用该版”
  host.answerQueue.push({ selected: ['采用该版'] });
  const adopted = await call(host, 'writing_adopt', {
    continuationId: begun.continuationId,
    draftId: frozen.draftId,
    chapterTitle: '码头',
  });
  assert.equal(adopted.ok, true, JSON.stringify(adopted));
  assert.equal(adopted.chapter.file, '正文/第003章-码头.md');
  const written = await readFile(join(root, '正文', '第003章-码头.md'), 'utf8');
  assert.equal(written, `${draftText}\n`);
  // 采用后的新章必须能立刻被下一次续写接上（章节版本与文件哈希一致）
  const begunAgain = await call(host, 'writing_begin', {});
  assert.equal(begunAgain.ok, true, JSON.stringify(begunAgain));
  assert.equal(begunAgain.predecessor.chapterId, adopted.chapter.chapterId);

  // 采用的确认问题必须点名这一版，而不是泛泛“是否采用”
  const adoptionAsk = host.asks.at(-1);
  const question = adoptionAsk.questions[0];
  assert.equal(question.id, 'adoption');
  assert.equal(adoptionAsk.agent.id, 'session-host-1');
  assert.ok(question.detail.includes(frozen.draftId));
  assert.ok(question.detail.includes(frozen.textSha256));
  assert.ok(question.detail.includes('本会话生成过这一版的试稿'));
  assert.ok(question.question.includes('码头'));
});

test('故事记录工具链路：带依据记录物件与承诺，下一章按人/物只读查回章节、版本和原句', async () => {
  const { host } = await hostWithChapters({
    '第001章-起点.md': '天刚亮，渡口还没有人。\n他把包袱放在石阶上。',
    '第002章-渡船.md': '船工说今天只走一趟。\n他点了点头，没有还价。',
  });
  await initProject(host);
  const begun = await call(host, 'writing_begin', {});
  assert.equal(begun.ok, true, JSON.stringify(begun));
  const text = '阿禾把石仓钥匙收进布包。\n她对顾遥说：“三日内，我把药送到渡口。”';
  const frozen = await call(host, 'writing_draft', { continuationId: begun.continuationId, text });
  assert.equal(frozen.ok, true, JSON.stringify(frozen));
  const reviewed = await call(host, 'writing_review', {
    continuationId: begun.continuationId,
    draftId: frozen.draftId,
    verdict: 'pass',
    summary: '同版通读一遍，动作和承诺都接得上。',
    findings: [],
  });
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));

  const stateChanges = [
    {
      kind: 'holding',
      subject: '石仓钥匙',
      subjectKind: 'item',
      owner: '林家',
      holder: '阿禾',
      usable: 'conditional',
      condition: '开仓须族长点头',
      state: '阿禾把钥匙收进布包',
      basisQuote: '阿禾把石仓钥匙收进布包。',
    },
    {
      kind: 'promise',
      promiseKind: 'promise',
      promisor: '阿禾',
      promisee: '顾遥',
      content: '三日内把药送到渡口',
      terms: '三日内',
      basisQuote: '三日内，我把药送到渡口。',
    },
  ];
  const previewed = await call(host, 'writing_preview', {
    continuationId: begun.continuationId,
    draftId: frozen.draftId,
    chapterTitle: '托付',
    stateChanges,
  });
  assert.equal(previewed.ok, true, JSON.stringify(previewed));
  assert.equal(previewed.plan.stateChanges.length, 2);
  host.answerQueue.push({ selected: ['采用该版'] });
  const adopted = await call(host, 'writing_adopt', {
    continuationId: begun.continuationId,
    draftId: frozen.draftId,
    chapterTitle: '托付',
    stateChanges,
  });
  assert.equal(adopted.ok, true, JSON.stringify(adopted));
  assert.equal(adopted.storyStateKeys.includes('石仓钥匙'), true);
  assert.equal(adopted.storyRecordIds.length, 2);

  const next = await call(host, 'writing_begin', {});
  assert.equal(next.ok, true, JSON.stringify(next));
  assert.equal(next.storyRecords.holdingCount, 1);
  assert.equal(next.storyRecords.openPromiseCount, 1);
  const query = await call(host, 'writing_story_query', {
    continuationId: next.continuationId,
    scope: 'scene',
    people: ['阿禾'],
    things: ['石仓钥匙'],
    includeHistory: true,
  });
  assert.equal(query.ok, true, JSON.stringify(query));
  assert.equal(query.holdings.length, 1);
  assert.equal(query.holdings[0].owner.value, '林家');
  assert.equal(query.holdings[0].holder.value, '阿禾');
  assert.equal(query.holdings[0].usable.value, 'conditional');
  assert.equal(query.promises.length, 1);
  assert.equal(query.promises[0].status, 'open');
  assert.match(query.promises[0].since.quote, /三日内/u);
  const render = tool(host, 'writing_story_query').output.render({}, query)
    .map(block => block.text).join('\n');
  assert.ok(render.includes('石仓钥匙'));
  assert.ok(render.includes('归谁') || render.includes('归属'));
  assert.ok(render.includes('未了结'));
  assert.ok(render.includes('三日内把药送到渡口'));
  assert.ok(render.includes('第 3 章'), '查询必须能回查章节');
  assert.ok(render.includes('sha256:'), '查询必须能回查正文版本');
  assert.ok(render.includes('变化 1'), 'includeHistory 必须把变化经过送到模型');
  assert.ok(render.includes('事件 1'), 'includeHistory 必须把承诺事件送到模型');
});

test('故事记录查询来源被改动：工具结果与渲染都标待核，不把旧内容送成确定事实', async () => {
  const { host, root } = await hostWithChapters({
    '第001章-起点.md': '天刚亮，渡口还没有人。',
    '第002章-渡船.md': '船工说今天只走一趟。',
  });
  await initProject(host);
  const begun = await call(host, 'writing_begin', {});
  assert.equal(begun.ok, true, JSON.stringify(begun));
  const text = '阿禾把玉牌收进袖中。';
  const frozen = await call(host, 'writing_draft', { continuationId: begun.continuationId, text });
  assert.equal(frozen.ok, true, JSON.stringify(frozen));
  await call(host, 'writing_review', {
    continuationId: begun.continuationId,
    draftId: frozen.draftId,
    verdict: 'pass',
    summary: '可以请作者确认。',
    findings: [],
  });
  const stateChanges = [{
    kind: 'holding',
    subject: '玉牌',
    subjectKind: 'item',
    holder: '阿禾',
    state: '阿禾把玉牌收进袖中',
    basisQuote: '阿禾把玉牌收进袖中。',
  }];
  await call(host, 'writing_preview', {
    continuationId: begun.continuationId,
    draftId: frozen.draftId,
    chapterTitle: '玉牌',
    stateChanges,
  });
  host.answerQueue.push({ selected: ['采用该版'] });
  const adopted = await call(host, 'writing_adopt', {
    continuationId: begun.continuationId,
    draftId: frozen.draftId,
    chapterTitle: '玉牌',
    stateChanges,
  });
  assert.equal(adopted.ok, true, JSON.stringify(adopted));

  // 外部改动已登记正文：查询命中该来源时必须标待核。
  await writeFile(join(root, ...adopted.chapter.file.split('/')), '阿禾把玉牌挂在墙上。\n', 'utf8');
  const query = await call(host, 'writing_story_query', { things: ['玉牌'] });
  assert.equal(query.ok, true, JSON.stringify(query));
  assert.equal(query.holdings.length, 1);
  assert.equal(query.holdings[0].stale, true);
  assert.equal(query.holdings[0].state.basis.sourceStatus, 'file_changed');
  const render = tool(host, 'writing_story_query').output.render({}, query)
    .map(block => block.text).join('\n');
  assert.ok(render.includes('[待核]'));
  assert.ok(render.includes('来源正文或版本已变'));
});

test('结清依据失效：工具返回“结清待核”，状态仍是索引里的已兑现，不从待办里消失', async () => {
  const { host, root } = await hostWithChapters({
    '第001章-起点.md': '天刚亮，渡口还没有人。',
    '第002章-渡船.md': '船工说今天只走一趟。',
  });
  await initProject(host);

  const first = await call(host, 'writing_begin', {});
  assert.equal(first.ok, true, JSON.stringify(first));
  const promiseText = '阿禾对顾遥说：“三日内，我把药送到渡口。”';
  const promiseDraft = await call(host, 'writing_draft', { continuationId: first.continuationId, text: promiseText });
  await call(host, 'writing_review', {
    continuationId: first.continuationId,
    draftId: promiseDraft.draftId,
    verdict: 'pass',
    summary: '可以请作者确认。',
    findings: [],
  });
  const promiseChanges = [{
    kind: 'promise',
    promiseKind: 'promise',
    promisor: '阿禾',
    promisee: '顾遥',
    content: '三日内把药送到渡口',
    terms: '三日内',
    basisQuote: '三日内，我把药送到渡口。',
  }];
  await call(host, 'writing_preview', {
    continuationId: first.continuationId,
    draftId: promiseDraft.draftId,
    chapterTitle: '许诺',
    stateChanges: promiseChanges,
  });
  host.answerQueue.push({ selected: ['采用该版'] });
  const promiseAdopted = await call(host, 'writing_adopt', {
    continuationId: first.continuationId,
    draftId: promiseDraft.draftId,
    chapterTitle: '许诺',
    stateChanges: promiseChanges,
  });
  assert.equal(promiseAdopted.ok, true, JSON.stringify(promiseAdopted));
  const promiseId = promiseAdopted.storyRecordIds[0];

  const second = await call(host, 'writing_begin', {});
  assert.equal(second.ok, true, JSON.stringify(second));
  const doneText = '顾遥把药送到渡口。';
  const doneDraft = await call(host, 'writing_draft', { continuationId: second.continuationId, text: doneText });
  await call(host, 'writing_review', {
    continuationId: second.continuationId,
    draftId: doneDraft.draftId,
    verdict: 'pass',
    summary: '可以请作者确认。',
    findings: [],
  });
  const doneChanges = [{
    kind: 'promise',
    recordId: promiseId,
    status: 'fulfilled',
    doneBy: '顾遥',
    note: '药已经送到渡口',
    basisQuote: '顾遥把药送到渡口。',
  }];
  await call(host, 'writing_preview', {
    continuationId: second.continuationId,
    draftId: doneDraft.draftId,
    chapterTitle: '兑现',
    stateChanges: doneChanges,
  });
  host.answerQueue.push({ selected: ['采用该版'] });
  const doneAdopted = await call(host, 'writing_adopt', {
    continuationId: second.continuationId,
    draftId: doneDraft.draftId,
    chapterTitle: '兑现',
    stateChanges: doneChanges,
  });
  assert.equal(doneAdopted.ok, true, JSON.stringify(doneAdopted));

  await writeFile(join(root, ...doneAdopted.chapter.file.split('/')), '药还没有送到。\n', 'utf8');
  const query = await call(host, 'writing_story_query', { scope: 'pending', people: ['阿禾'] });
  assert.equal(query.ok, true, JSON.stringify(query));
  assert.equal(query.promises.length, 1);
  assert.equal(query.promises[0].status, 'fulfilled');
  assert.equal(query.promises[0].statusReview, 'needs_review');
  assert.equal(query.promises[0].statusSince.sourceStatus, 'file_changed');
  const render = tool(host, 'writing_story_query').output.render({}, query)
    .map(block => block.text).join('\n');
  assert.ok(render.includes('结清待核'));
  assert.ok(render.includes('索引状态：已兑现'));
  assert.ok(render.includes('结清依据待核'));
});

test('人物所知工具链路：主写手看到完整原句，角色视图只给本人半句，不泄露别人的私念', async () => {
  const { host } = await hostWithChapters({
    '第001章-起点.md': '天刚亮，渡口还没有人。',
    '第002章-渡船.md': '船工说今天只走一趟。',
  });
  await initProject(host);
  const begun = await call(host, 'writing_begin', {});
  assert.equal(begun.ok, true, JSON.stringify(begun));
  const text = '乙站在门外，没有听见屋里的对话。\n丙从门边走过，只听见甲说：“这件事我替他担着。”';
  const frozen = await call(host, 'writing_draft', { continuationId: begun.continuationId, text });
  assert.equal(frozen.ok, true, JSON.stringify(frozen));
  await call(host, 'writing_review', {
    continuationId: begun.continuationId,
    draftId: frozen.draftId,
    verdict: 'pass',
    summary: '可以请作者确认。',
    findings: [],
  });
  const knowledgeChanges = [{
    holder: '丙',
    content: '甲说“这件事我替他担着”',
    acquisition: 'heard',
    belief: 'unknown',
    memory: 'unknown',
    perceivedText: '这件事我替他担着',
    source: '甲',
    topics: ['担责'],
    basisQuote: text,
  }];
  const previewed = await call(host, 'writing_preview', {
    continuationId: begun.continuationId,
    draftId: frozen.draftId,
    chapterTitle: '半句',
    knowledgeChanges,
  });
  assert.equal(previewed.ok, true, JSON.stringify(previewed));
  assert.equal(previewed.plan.knowledgeChanges.length, 1);
  host.answerQueue.push({ selected: ['采用该版'] });
  const adopted = await call(host, 'writing_adopt', {
    continuationId: begun.continuationId,
    draftId: frozen.draftId,
    chapterTitle: '半句',
    knowledgeChanges,
  });
  assert.equal(adopted.ok, true, JSON.stringify(adopted));
  assert.equal(adopted.knowledgeRecordIds.length, 1);

  const next = await call(host, 'writing_begin', {});
  assert.equal(next.ok, true, JSON.stringify(next));
  const writer = await call(host, 'writing_knowledge_query', {
    continuationId: next.continuationId,
    view: 'writer',
    includeHistory: true,
  });
  assert.equal(writer.ok, true, JSON.stringify(writer));
  assert.equal(writer.knowledge.length, 1);
  assert.equal(writer.knowledge[0].holder, '丙');
  assert.match(String(writer.knowledge[0].basisQuote), /乙/u);
  assert.match(String(writer.knowledge[0].basisQuote), /没有听见/u);
  const writerRender = tool(host, 'writing_knowledge_query').output.render({}, writer)
    .map(block => block.text).join('\n');
  assert.ok(writerRender.includes('依据原句'));
  assert.ok(writerRender.includes('乙'));

  const characterC = await call(host, 'writing_knowledge_query', {
    continuationId: next.continuationId,
    view: 'character',
    holder: '丙',
  });
  assert.equal(characterC.ok, true, JSON.stringify(characterC));
  assert.equal(characterC.knowledge.length, 1);
  assert.equal(characterC.knowledge[0].basisQuote, undefined);
  const cRender = tool(host, 'writing_knowledge_query').output.render({}, characterC)
    .map(block => block.text).join('\n');
  assert.ok(cRender.includes('亲耳听见'));
  assert.ok(cRender.includes('这件事我替他担着'));
  assert.ok(!cRender.includes('乙'));
  assert.ok(!cRender.includes('没有听见'));
  assert.ok(!cRender.includes('依据原句'));

  const characterB = await call(host, 'writing_knowledge_query', {
    continuationId: next.continuationId,
    view: 'character',
    holder: '乙',
  });
  assert.equal(characterB.ok, true, JSON.stringify(characterB));
  assert.equal(characterB.knowledge.length, 0);
  const bRender = tool(host, 'writing_knowledge_query').output.render({}, characterB)
    .map(block => block.text).join('\n');
  assert.ok(bRender.includes('不代表人物一定不知道'));

  const withheldRender = tool(host, 'writing_knowledge_query').output.render({}, {
    ok: true,
    kind: 'character-knowledge',
    view: 'character',
    holder: '丙',
    knowledge: [{
      knowledgeId: 'knowledge-1',
      holder: '丙',
      acquiredAt: { chapterId: 'chapter-1', chapterTitle: '半句', chapterOrder: 3, revisionId: 'sha256:abc', revisionMatches: true, sourceStatus: 'verified', stale: false },
      withheld: 'missing_perceived_text',
      note: '没有记录角色实际感知的片段；不能用写手摘要代替。',
    }],
    counts: { visibleRecords: 1, knowledge: 1, holders: 1, withheld: 1 },
    truncated: false,
    note: '查不到只代表没找到依据。',
  }).map(block => block.text).join('\n');
  assert.ok(withheldRender.includes('缺少角色感知片段'));
  assert.ok(!withheldRender.includes('甲替乙担了药钱'));
  assert.ok(!withheldRender.includes('依据原句'));
});

test('关系变化工具链路：主写手看到方向与隐藏原因，目标角色完全看不到，也不显示隐藏计数', async () => {
  const { host } = await hostWithChapters({
    '第001章-起点.md': '天刚亮，渡口还没有人。',
    '第002章-渡船.md': '船工说今天只走一趟。',
  });
  await initProject(host);
  const begun = await call(host, 'writing_begin', {});
  assert.equal(begun.ok, true, JSON.stringify(begun));
  const text = '乙知道甲替自己担了药钱后，开始信任甲。';
  const frozen = await call(host, 'writing_draft', { continuationId: begun.continuationId, text });
  assert.equal(frozen.ok, true, JSON.stringify(frozen));
  await call(host, 'writing_review', {
    continuationId: begun.continuationId,
    draftId: frozen.draftId,
    verdict: 'pass',
    summary: '可以请作者确认。',
    findings: [],
  });
  const relationshipChanges = [{
    holder: '乙',
    target: '甲',
    aspect: 'trust',
    change: '开始信任甲',
    cause: '甲替自己担了药钱',
    knownByTarget: 'no',
    basisQuote: text,
  }];
  const previewed = await call(host, 'writing_preview', {
    continuationId: begun.continuationId,
    draftId: frozen.draftId,
    chapterTitle: '信任',
    relationshipChanges,
  });
  assert.equal(previewed.ok, true, JSON.stringify(previewed));
  assert.equal(previewed.plan.relationshipChanges.length, 1);
  host.answerQueue.push({ selected: ['采用该版'] });
  const adopted = await call(host, 'writing_adopt', {
    continuationId: begun.continuationId,
    draftId: frozen.draftId,
    chapterTitle: '信任',
    relationshipChanges,
  });
  assert.equal(adopted.ok, true, JSON.stringify(adopted));
  assert.equal(adopted.relationshipRecordIds.length, 1);

  const next = await call(host, 'writing_begin', {});
  assert.equal(next.ok, true, JSON.stringify(next));
  const writer = await call(host, 'writing_relationship_query', {
    continuationId: next.continuationId,
    view: 'writer',
    includeHistory: true,
  });
  assert.equal(writer.ok, true, JSON.stringify(writer));
  assert.equal(writer.relationships.length, 1);
  assert.equal(writer.relationships[0].holder, '乙');
  assert.equal(writer.relationships[0].target, '甲');
  assert.equal(writer.relationships[0].targetView, 'hidden');
  assert.equal(writer.counts.hiddenFromTarget, 1);
  const writerRender = tool(host, 'writing_relationship_query').output.render({}, writer)
    .map(block => block.text).join('\n');
  assert.ok(writerRender.includes('目标角色看不到'));
  assert.ok(writerRender.includes('目标明确不知道'));

  const character = await call(host, 'writing_relationship_query', {
    continuationId: next.continuationId,
    view: 'character',
    holder: '甲',
  });
  assert.equal(character.ok, true, JSON.stringify(character));
  assert.equal(character.relationships.length, 0);
  assert.equal(character.counts.hiddenFromTarget, undefined);
  const render = tool(host, 'writing_relationship_query').output.render({}, character)
    .map(block => block.text).join('\n');
  assert.ok(!render.includes('乙'));
  assert.ok(!render.includes('目标角色看不到'));
  assert.ok(!render.includes('隐藏'));

  const holder = await call(host, 'writing_relationship_query', {
    continuationId: next.continuationId,
    view: 'character',
    holder: '乙',
  });
  assert.equal(holder.ok, true, JSON.stringify(holder));
  assert.equal(holder.relationships.length, 1);
  assert.equal(holder.relationships[0].direction, 'self');
});

test('剧情线回查工具链路：两件事分开，最后命中是原句问路，可分批往前查', async () => {
  const { host } = await hostWithChapters({
    '第001章-药钱.md': '甲把乙欠药铺的药钱记到自己名下。',
    '第002章-结清.md': '掌柜说药钱已经有人结清。',
    '第003章-托包.md': '乙把一只油纸包交给甲，请他留到天黑。',
    '第004章-挪船.md': '天擦黑，有人催甲挪船。甲把船撑到上湾，系好缆。',
    '第005章-回来.md': '乙回到渡口，船不在了。她问收网的船工：“这船几时走的？往哪边？”',
  });
  await initProject(host);
  const begun = await call(host, 'writing_begin', {});
  assert.equal(begun.ok, true, JSON.stringify(begun));

  const line = await call(host, 'writing_plotline_query', {
    continuationId: begun.continuationId,
    matters: ['油纸包', '上湾', '这船'],
  });
  assert.equal(line.ok, true, JSON.stringify(line));
  assert.deepEqual(line.hits.map(step => step.chapterOrder), [3, 4, 5]);
  assert.equal(line.lastHit.chapterOrder, 5);
  assert.match(line.lastHit.quote, /这船几时走的/u);
  const render = tool(host, 'writing_plotline_query').output.render({}, line)
    .map(block => block.text).join('\n');
  assert.ok(render.includes('本次检索范围内最后命中的段落'));
  assert.ok(render.includes('这船几时走的'));
  assert.ok(!render.includes('找到了甲'));

  const money = await call(host, 'writing_plotline_query', {
    continuationId: begun.continuationId,
    matters: ['药钱'],
  });
  assert.equal(money.ok, true, JSON.stringify(money));
  assert.deepEqual(money.hits.map(step => step.chapterOrder), [1, 2]);
  assert.ok(!JSON.stringify(money.hits).includes('油纸包'));

  const earlier = await call(host, 'writing_plotline_query', {
    continuationId: begun.continuationId,
    branchId: 'main',
    matters: ['油纸包'],
    scanLimit: 2,
    beforeOrder: 5,
  });
  assert.equal(earlier.ok, true, JSON.stringify(earlier));
  assert.equal(earlier.hits[0].chapterOrder, 3);
  assert.equal(earlier.scan.chaptersInScope, 5);
  assert.equal(earlier.scan.chaptersScanned, 2);

  const draft = await call(host, 'writing_draft', {
    continuationId: begun.continuationId,
    text: '乙找到了甲。',
  });
  assert.equal(draft.ok, true, JSON.stringify(draft));
  await call(host, 'writing_review', {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    verdict: 'pass',
    summary: '可以请作者确认。',
    findings: [],
  });
  await call(host, 'writing_preview', {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    chapterTitle: '找到',
  });
  const notYet = await call(host, 'writing_plotline_query', {
    continuationId: begun.continuationId,
    matters: ['找到了甲'],
  });
  assert.equal(notYet.ok, true, JSON.stringify(notYet));
  assert.equal(notYet.hits.length, 0);
  assert.equal(notYet.lastHit, undefined);
});

test('旧章补录工具链路：预览不写，作者拒绝不写，确认后只追加两条', async () => {
  const { host, root } = await hostWithChapters({
    '第001章-钥匙.md': '阿禾拿着石仓钥匙，能自行开仓。',
    '第002章-雨门.md': '阿禾到石仓门口，见门上落了雨，便先回去了。',
    '第003章-粮册.md': '顾遥在账房核了一下午的粮册。',
    '第004章-交钥匙.md': '阿禾把同一把石仓钥匙交给顾遥。此后开仓须顾遥在场。',
    '第005章-磨坊.md': '阿禾去磨坊帮工，天黑才回。',
    '第006章-麻袋.md': '顾遥清点仓外送来的麻袋。',
    '第007章-补鞋.md': '阿禾在院里补鞋。',
    '第008章-带话.md': '顾遥托人带话，说明日要去城外。',
  });
  await initProject(host);
  const begun = await call(host, 'writing_begin', {});
  assert.equal(begun.ok, true, JSON.stringify(begun));
  const events = [
    {
      chapterOrder: 1,
      change: { kind: 'holding', subject: '石仓钥匙', subjectKind: 'item', holder: '阿禾', usable: 'yes', state: '阿禾拿着石仓钥匙，能自行开仓', basisQuote: '阿禾拿着石仓钥匙，能自行开仓。' },
    },
    {
      chapterOrder: 4,
      change: { kind: 'holding', subject: '石仓钥匙', subjectKind: 'item', holder: '顾遥', usable: 'conditional', condition: '开仓须顾遥在场', state: '阿禾把同一把石仓钥匙交给顾遥；此后开仓须顾遥在场', basisQuote: '阿禾把同一把石仓钥匙交给顾遥。此后开仓须顾遥在场。' },
    },
  ];
  const preview = await call(host, 'writing_backfill_preview', { continuationId: begun.continuationId, events });
  assert.equal(preview.ok, true, JSON.stringify(preview));
  assert.equal(preview.candidates.length, 2);
  let index = JSON.parse(await readFile(join(root, '.writing', 'project.json'), 'utf8'));
  assert.equal(index.storyRecords.length, 0);

  host.answerQueue.push({ selected: ['取消'] });
  const declined = await call(host, 'writing_backfill_apply', { backfillId: preview.plan.backfillId });
  assert.equal(declined.ok, false);
  assert.equal(declined.code, 'backfill_declined');
  index = JSON.parse(await readFile(join(root, '.writing', 'project.json'), 'utf8'));
  assert.equal(index.storyRecords.length, 0);

  // 重新生成候选；同一批候选不会因为拒绝而变。
  const preview2 = await call(host, 'writing_backfill_preview', { continuationId: begun.continuationId, events });
  assert.equal(preview2.ok, true, JSON.stringify(preview2));
  host.answerQueue.push({ selected: ['确认补录'] });
  const applied = await call(host, 'writing_backfill_apply', { backfillId: preview2.plan.backfillId });
  assert.equal(applied.ok, true, JSON.stringify(applied));
  assert.equal(applied.recordIds.length, 2);
  index = JSON.parse(await readFile(join(root, '.writing', 'project.json'), 'utf8'));
  assert.equal(index.storyRecords.length, 2);
  assert.equal(index.storyRecords[0].subject, '石仓钥匙');
  assert.equal(index.storyRecords[1].subject, '石仓钥匙');
  assert.equal(index.storyRecords[1].changes.holder, '顾遥');
});

test('可选参数传空串按未提供处理：不把空续写任务编号当成真实任务', async () => {
  const { host } = await hostWithChapters({
    '第001章-起点.md': '天刚亮，渡口还没有人。',
  });
  await initProject(host);
  // 模型/严格函数调用常把可选参数填成空串，这必须等价于省略
  const status = await call(host, 'writing_project_status', { continuationId: '', projectDir: '' });
  assert.equal(status.ok, true, JSON.stringify(status));
  assert.equal(status.kind, 'project');
  assert.equal(status.title, '宿主测试作品');
  const statusSpaces = await call(host, 'writing_project_status', { continuationId: '  ', projectDir: ' ' });
  assert.equal(statusSpaces.ok, true, JSON.stringify(statusSpaces));
  const begun = await call(host, 'writing_begin', { branchId: '', chapterId: '', projectDir: '' });
  assert.equal(begun.ok, true, JSON.stringify(begun));
  assert.equal(begun.branch.id, 'main');
  // 真正的非法 id 仍然拒绝
  const traversal = await call(host, 'writing_project_status', { continuationId: '../project' });
  assert.equal(traversal.ok, false);
  assert.equal(traversal.code, 'invalid_continuation_id');
});

test('没有作者回答者时采用被拒绝，且不写任何正式内容', async () => {
  const { host, root } = await hostWithChapters({
    '第001章-起点.md': '天刚亮，渡口还没有人。',
  });
  await initProject(host);
  const begun = await call(host, 'writing_begin', {});
  const frozen = await call(host, 'writing_draft', {
    continuationId: begun.continuationId,
    text: '渡口的雾散了。',
  });
  await call(host, 'writing_review', {
    continuationId: begun.continuationId,
    draftId: frozen.draftId,
    verdict: 'pass',
    summary: '无阻断。',
    findings: [],
  });
  const indexBefore = await readFile(join(root, '.writing', 'project.json'), 'utf8');
  // 队列为空 → 宿主回答者返回 NO_PROVIDER
  const adopted = await call(host, 'writing_adopt', {
    continuationId: begun.continuationId,
    draftId: frozen.draftId,
    chapterTitle: '雾散',
  });
  assert.equal(adopted.ok, false);
  assert.equal(adopted.code, 'authorization_unavailable');
  assert.equal(adopted.message.includes('NO_PROVIDER'), false);
  assert.equal(await readFile(join(root, '.writing', 'project.json'), 'utf8'), indexBefore);
  await assert.rejects(readFile(join(root, '正文', '第002章-雾散.md'), 'utf8'));
  // 工具渲染把失败原因说清楚
  const render = tool(host, 'writing_adopt').output.render({}, adopted).map(block => block.text).join('\n');
  assert.ok(render.includes('authorization_unavailable'));

  // 作者只留自定义文字：原样带回给模型，并提示不要重复弹同一确认
  host.answerQueue.push({ selected: [], custom: '把结尾改冷一点，不要这么暖' });
  const customDeclined = await call(host, 'writing_adopt', {
    continuationId: begun.continuationId,
    draftId: frozen.draftId,
    chapterTitle: '雾散',
  });
  assert.equal(customDeclined.code, 'authorization_declined');
  assert.ok(customDeclined.message.includes('把结尾改冷一点'));
  assert.ok(customDeclined.message.includes('不会锁死'));
  assert.ok(customDeclined.message.includes('再次调用 writing_adopt'));
  await assert.rejects(readFile(join(root, '正文', '第002章-雾散.md'), 'utf8'));
});

test('多支线时由插件直接问作者，作者选择后接在作者指定的支线', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-writing-host-'));
  const host = createFakeDshHost({ root });
  hosts.push(host);
  const { mkdir } = await import('node:fs/promises');
  await mkdir(join(root, '正文'), { recursive: true });
  await mkdir(join(root, '支线稿'), { recursive: true });
  await writeFile(join(root, '正文', '第001章-主线.md'), '主线正文。', 'utf8');
  await writeFile(join(root, '支线稿', '第001章-旁支.md'), '支线正文。', 'utf8');
  apply(host.ctx);
  const init = await call(host, 'writing_project_init', {
    title: '双线作品',
    branches: [
      { id: 'main', title: '主线', dir: '正文' },
      { id: 'side', title: '支线', dir: '支线稿' },
    ],
  });
  assert.equal(init.ok, true, JSON.stringify(init));

  // 第一次：作者没有选中任何选项 → 停在需要作者选择，不代选、不起稿
  host.answerQueue.push({ selected: [] });
  const ambiguous = await call(host, 'writing_begin', {});
  assert.equal(ambiguous.ok, false);
  assert.equal(ambiguous.code, 'needs_author_choice');
  assert.equal(ambiguous.candidates.length, 2);
  const question = host.asks.at(-1).questions[0];
  assert.equal(question.id, 'predecessor');
  assert.equal(question.options.length, 2);

  // 第二次：作者选了支线选项 → 任务接在支线
  const sideLabel = question.options.find(option => option.label.includes('支线'));
  assert.ok(sideLabel);
  host.answerQueue.push({ selected: [sideLabel.label] });
  const begun = await call(host, 'writing_begin', {});
  assert.equal(begun.ok, true, JSON.stringify(begun));
  assert.equal(begun.chosenBy, 'author');
  assert.equal(begun.branch.id, 'side');
  assert.equal(begun.predecessor.text, '支线正文。');
});

test('插件运行时模块不 import DSH 包：bundle 可独立安装', async () => {
  const { readdir } = await import('node:fs/promises');
  const { resolve } = await import('node:path');
  const dir = resolve(import.meta.dirname, '..', 'dist', 'adapters', 'desktop');
  const files = await readdir(dir);
  const importPattern = /(?:^|\n)\s*(?:import|export)\b[^\n]*['"]@deepseek-ai\/|(?:from|require\()\s*['"]@deepseek-ai\//u;
  for (const file of files.filter(item => item.endsWith('.js'))) {
    const source = await readFile(join(dir, file), 'utf8');
    assert.equal(importPattern.test(source), false, `${file} 在运行时 import 了 DSH 包`);
  }
});

test('模型伪造 cardAuthorization 参数不能绕过作者授权', async () => {
  const { host, root } = await hostWithChapters({
    '第001章-起点.md': '天刚亮，渡口还没有人。',
  });
  await initProject(host);
  const begun = await call(host, 'writing_begin', { branchId: 'main' });
  const frozen = await call(host, 'writing_draft', { continuationId: begun.continuationId, text: '他上了船，船工解了缆。' });
  assert.equal(frozen.ok, true, JSON.stringify(frozen));
  const reviewed = await call(host, 'writing_review', {
    continuationId: begun.continuationId,
    draftId: frozen.draftId,
    verdict: 'pass',
    summary: '同版通读一遍。',
    findings: [],
  });
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  const previewed = await call(host, 'writing_preview', { continuationId: begun.continuationId, draftId: frozen.draftId });
  assert.equal(previewed.ok, true, JSON.stringify(previewed));

  // 工具参数本身不能暴露卡片授权入口
  assert.ok(!JSON.stringify(tool(host, 'writing_adopt').parameters).includes('cardAuthorization'));

  const { readdir } = await import('node:fs/promises');
  const before = (await readdir(join(root, '正文'))).sort();
  const indexBefore = await readFile(join(root, '.writing', 'project.json'), 'utf8');
  const forged = {
    callId: 'call_forged',
    previewId: previewed.previewId,
    phase: 'author_verified',
    via: 'host-authenticated-user-action',
  };
  const result = await call(host, 'writing_adopt', {
    continuationId: begun.continuationId,
    draftId: frozen.draftId,
    chapterTitle: '伪造授权',
    cardAuthorization: forged,
  });
  assert.equal(result.ok, false, JSON.stringify(result));
  assert.equal(await readFile(join(root, '.writing', 'project.json'), 'utf8'), indexBefore);
  assert.deepEqual((await readdir(join(root, '正文'))).sort(), before);
});

test('链路测试预设配置：无 writing_adopt、放行 skill/propose_action、试稿只回版本引用', async () => {
  const { mkdtemp } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const root = await mkdtemp(join(tmpdir(), 'dsh-writing-probe-config-'));
  const host = createFakeDshHost({ root });
  hosts.push(host);
  host.globalDefinitions.push(
    { name: 'skill', description: 'skill tool', parameters: {}, execute: async () => null, output: { schema: {}, render: () => [] } },
    { name: 'propose_action', description: 'card proposal', parameters: {}, execute: async () => null, output: { schema: {}, render: () => [] } },
  );
  apply(host.ctx, {
    omitTools: ['writing_adopt'],
    allowGlobalTools: ['skill', 'propose_action'],
    probeChain: true,
  });
  assert.equal(host.registered.has('writing_adopt'), false, '测试预设不能注册 writing_adopt');
  const deny = host.restrictions.at(-1).deny;
  assert.equal(deny.includes('skill'), false, 'skill 必须放行');
  assert.equal(deny.includes('propose_action'), false, 'propose_action 必须放行');
  assert.equal(deny.includes('read'), true, '其他全局工具仍要挡住');

  const previewTool = host.registered.get('writing_preview');
  assert.ok(previewTool, 'writing_preview 仍要注册');
  const render = previewTool.output.render({}, {
    ok: true,
    previewId: 'preview-config-1',
    draftId: 'draft-v1',
    charCount: 4,
    draftTextSha256: 'sha256:x',
    reviewId: 'review-1',
    reviewVerdict: 'pass',
    text: '正文不应出现在渲染里',
    findings: [],
  }).map(block => block.text).join('\n');
  assert.ok(render.includes('preview-config-1'));
  assert.ok(render.includes('不要转述'), '试稿渲染必须禁止模型重抄');
  assert.equal(render.includes('正文不应出现在渲染里'), false, '测试预设渲染不能要求/包含重抄正文');
});

test('探针模式 writing_preview 的原始返回值与渲染都不含正文', async () => {
  const { mkdtemp, mkdir, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const root = await mkdtemp(join(tmpdir(), 'dsh-writing-probe-preview-'));
  const host = createFakeDshHost({ root });
  hosts.push(host);
  await mkdir(join(root, '正文'), { recursive: true });
  await writeFile(join(root, '正文', '第001章-起点.md'), '天刚亮，渡口还没有人。', 'utf8');
  apply(host.ctx, {
    omitTools: ['writing_adopt'],
    allowGlobalTools: ['skill', 'propose_action'],
    probeChain: true,
  });
  await initProject(host);
  const begun = await call(host, 'writing_begin', { branchId: 'main' });
  const draftText = '他上了船，船工解了缆。';
  const frozen = await call(host, 'writing_draft', { continuationId: begun.continuationId, text: draftText });
  const reviewed = await call(host, 'writing_review', {
    continuationId: begun.continuationId,
    draftId: frozen.draftId,
    verdict: 'pass',
    summary: '同版通读一遍。',
    findings: [],
  });
  assert.equal(reviewed.ok, true);
  const previewed = await call(host, 'writing_preview', { continuationId: begun.continuationId, draftId: frozen.draftId });
  assert.equal(previewed.ok, true);
  assert.equal(Object.hasOwn(previewed, 'text'), false, '探针模式的原始返回值不能带正文');
  assert.equal(typeof previewed.previewId, 'string');
  assert.equal(typeof previewed.draftTextSha256, 'string');
  const render = tool(host, 'writing_preview').output.render({}, previewed).map(block => block.text).join('\n');
  assert.equal(render.includes(draftText), false, '渲染也不能包含正文');
  assert.ok(render.includes(previewed.previewId));
  assert.ok(render.includes('不要转述'));
});
