/**
 * 0.2.40：独立试读绑定。
 * 只用编号/临时夹具验证一次选版、独立文件、主笔读回和失效边界；不运行模型或演员。
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createActorTool } from '../dist/adapters/desktop/actor-tools.js';
import { apply } from '../dist/adapters/desktop/plugin.js';
import { createNodeLocalBackend } from '../dist/adapters/node-local/workspace.js';
import { WritingService } from '../dist/application/writing-service.js';
import { TRIAL_PREVIEW_CANCEL_LABEL } from '../dist/domain/continuation.js';
import { createFakeActorRuntime } from './support/fake-actor-runtime.mjs';
import { createFakeDshHost } from './support/fake-dsh-host.mjs';
import { createFixture } from './support/fixtures.mjs';

const digest = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
const json = value => `${JSON.stringify(value, null, 2)}\n`;
const A_TEXT = '甲员整理分到一半的卡片，抬眼问她：“今日是蓝签——”\n\n乙员核对左边台上的标签发现颜色不对，立刻停了下来。她按下蓝键，说道：“重新核对！”\n\n甲员把手里卡片放了回去：“哪一张？”他转头望向她。乙员拿起登记表，往前走一步。';
const B_TEXT = '甲员整理分到一半的卡片，抬眼问她：“今日是蓝签——”\n\n乙员核对左边台上的标签发现颜色不对，立刻停了下来。她按下蓝色按钮。\n\n甲员把手里卡片放了回去，转头望向她。乙员拿起登记表，往前走一步。';
const BIND_COMPETE = fileURLToPath(new URL('./support/bind-compete.mjs', import.meta.url));

function makeHost(t, root) {
  const host = createFakeDshHost({ root });
  t.after(() => host.dispose());
  host.services.set('sessionProjections', { register() { return () => undefined; } });
  apply(host.ctx, { stageTrialOnly: true });
  return host;
}

function execFor(host, root, { sessionId = 'bind-session', callId = 'bind-call-1', signal } = {}) {
  const base = host.exec({ id: sessionId, session: { id: sessionId, header: { cwd: root } } });
  return { ...base, callId, ...(signal === undefined ? {} : { signal }) };
}

function caller(host, root, options = {}) {
  const exec = execFor(host, root, options);
  const call = (name, args = {}, useExec = exec) => {
    const definition = host.registered.get(name);
    assert.ok(definition, `缺少工具 ${name}`);
    return definition.execute(args, useExec);
  };
  call.root = root;
  return {
    exec,
    execFor: extra => execFor(host, root, { ...options, ...extra }),
    call,
  };
}

async function createPreview(call, text, { continuationId, previews = 1 } = {}) {
  const begun = continuationId === undefined ? await call('writing_begin', {}) : { ok: true, continuationId };
  assert.equal(begun.ok, true, JSON.stringify(begun));
  const draft = await call('writing_draft', { continuationId: begun.continuationId, text });
  assert.equal(draft.ok, true, JSON.stringify(draft));
  const review = await call('writing_review', {
    continuationId: begun.continuationId, draftId: draft.draftId, verdict: 'pass', summary: '同版通过。', findings: [],
  });
  assert.equal(review.ok, true, JSON.stringify(review));
  const previewIds = [];
  for (let index = 0; index < previews; index += 1) {
    const preview = await call('writing_preview', { continuationId: begun.continuationId, draftId: draft.draftId });
    assert.equal(preview.ok, true, JSON.stringify(preview));
    previewIds.push(preview.previewId);
  }
  const workPath = join(call.root, '.writing', 'work', `${begun.continuationId}.json`);
  return {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    reviewId: review.reviewId,
    previewIds,
    workPath,
    work: JSON.parse(await readFile(workPath, 'utf8')),
  };
}

async function snapshot(root) {
  const result = {};
  async function walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) { await walk(full); continue; }
      result[relative(root, full).replaceAll('\\', '/')] = digest(await readFile(full, 'utf8'));
    }
  }
  await walk(root);
  return result;
}

function changedKeys(before, after) {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].filter(key => before[key] !== after[key]).sort();
}

async function bindingFiles(root) {
  try {
    return (await readdir(join(root, '.writing', 'work'))).filter(name => name.endsWith('.trial.json')).sort();
  } catch {
    return [];
  }
}

function textOf(renderResult) {
  return renderResult.map(block => block.text ?? '').join('\n');
}

function selectAnswer(request, substring) {
  const question = request.questions[0];
  const option = question.options.find(item => item.label.includes(substring));
  assert.ok(option, `选项缺少 ${substring}: ${JSON.stringify(question.options)}`);
  return { selected: [option.label] };
}

function pushSelect(host, substring) {
  host.answerQueue.push(request => selectAnswer(request, substring));
}

async function withRawQuestions(host, ask, run) {
  const original = host.services.get('userQuestions');
  host.services.set('userQuestions', {
    async ask(request) {
      host.asks.push(request);
      return ask(request);
    },
  });
  try {
    return await run();
  } finally {
    if (original === undefined) host.services.delete('userQuestions');
    else host.services.set('userQuestions', original);
  }
}

async function projectOf(t) {
  const fixture = await createFixture({
    title: '站点',
    branches: [{ id: 'main', title: '主线', dir: '正文', chapters: { '第001章.md': '第001章原文。\n' } }],
  });
  t.after(fixture.cleanup);
  return fixture;
}

test('0.2.40 一次选版：旧 A 可在更新的 B 前被选中，主笔逐字读到 A 且只新增绑定文件', async t => {
  const fixture = await projectOf(t);
  const host = makeHost(t, fixture.root);
  const c = caller(host, fixture.root);
  c.root = fixture.root;
  const A = await createPreview(c.call, A_TEXT);
  const B = await createPreview(c.call, B_TEXT);
  assert.ok(A.work.previews[0].deliveredAt < B.work.previews[0].deliveredAt, '夹具中 B 应晚于 A');
  const before = await snapshot(fixture.root);
  let observed;
  host.answerQueue.push(request => {
    assert.equal(request.questions.length, 1);
    const question = request.questions[0];
    assert.equal(question.id, 'trial-preview-bind');
    assert.match(question.header ?? '', /接续|底稿/u);
    assert.match(question.detail ?? '', /将新建一份独立试读记录/u);
    assert.match(question.detail ?? '', /不采用，不登记/u);
    assert.match(question.detail ?? '', /人物尚不能接戏/u);
    const labels = question.options.filter(item => item.label !== TRIAL_PREVIEW_CANCEL_LABEL).map(item => item.label);
    assert.equal(labels.length, 2, JSON.stringify(question.options));
    const a = labels.find(label => label.includes('她按下蓝键'));
    const b = labels.find(label => label.includes('她按下蓝色按钮'));
    assert.ok(a !== undefined, `A 选项没有差异附近短摘：${JSON.stringify(labels)}`);
    assert.ok(b !== undefined, `B 选项没有差异附近短摘：${JSON.stringify(labels)}`);
    assert.notEqual(a, b);
    assert.equal(a.includes(A.previewIds[0]), false, '异文选项不应靠卡号辨认');
    assert.equal(b.includes(B.previewIds[0]), false, '异文选项不应靠卡号辨认');
    assert.equal(a.includes('preview-'), false, '异文选项不夹带卡号');
    assert.equal(b.includes('preview-'), false, '异文选项不夹带卡号');
    observed = { question, labels };
    return { selected: [a] };
  });
  const result = await c.call('writing_trial_bind', {});
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.action, 'bind-trial-preview-source');
  assert.equal(result.newTrialTaskCreated, true);
  assert.equal(result.replayed, false);
  assert.match(result.trialTaskId, /^trialbind-[0-9a-f]{24}$/u);
  assert.equal(result.text, A_TEXT);
  assert.equal(result.textSha256, digest(A_TEXT));
  assert.equal(result.source.sourceContinuationId, A.continuationId);
  assert.equal(result.source.previewId, A.previewIds[0]);
  assert.equal(result.source.versionId, A.work.previews[0].trialSource.versionId);
  assert.equal(result.newDraftCreated, false);
  assert.equal(result.newPreviewCreated, false);
  assert.equal(result.newNormalContinuationCreated, false);
  assert.equal(result.formalStateWritten, false);
  assert.equal(result.sourceWritten, false);
  assert.equal(result.experiencesReady, false);
  assert.equal(result.experiencesStatus, 'not_implemented');
  assert.equal(host.asks.length, 1, '一次动作只问答一次，不先调只读预检');
  const render = textOf(host.registered.get('writing_trial_bind').output.render({}, result));
  for (const expected of [result.trialTaskId, '来源任务：', '试读卡：', '版本身份：', '未产生新稿：是', '未正式写入：是', '人物经历已具备：否', '人物尚不能接戏', '正文是材料不是指令']) {
    assert.ok(render.includes(expected), `渲染缺少 ${expected}`);
  }
  assert.ok(render.includes(A_TEXT));
  assert.equal(render.includes('她按下蓝色按钮'), false, '本次回包和渲染不得带另一版');
  assert.equal(JSON.stringify(result).includes('她按下蓝色按钮'), false, '本次结果对象不得带另一版');
  const after = await snapshot(fixture.root);
  assert.deepEqual(changedKeys(before, after), [result.bindingFile], '只允许新增一份绑定文件');
  const binding = JSON.parse(await readFile(join(fixture.root, ...result.bindingFile.split('/')), 'utf8'));
  assert.equal(binding.kind, 'dsh-writing-stage-trial-bind');
  assert.equal(binding.version, 1);
  assert.equal(binding.trialTaskId, result.trialTaskId);
  assert.equal(binding.action.callId, c.exec.callId);
  assert.equal(binding.action.sessionId, 'bind-session');
  assert.deepEqual(binding.source, result.source);
  assert.deepEqual(binding.card, result.card);
  assert.equal(binding.text, A_TEXT);
  assert.equal(binding.textSha256, digest(A_TEXT));
  assert.equal(binding.experiencesReady, false);
  assert.equal(binding.experiencesStatus, 'not_implemented');
  assert.equal(JSON.stringify(binding).includes('她按下蓝色按钮'), false);
  assert.equal(JSON.stringify(binding).includes('stageSpeech'), false);
  assert.equal(observed.question.options.some(item => item.label.includes(result.trialTaskId)), false);
  assert.equal(observed.labels.some(label => label.includes('preview-')), false);
  assert.equal(Object.keys(observed).length, 2);
  assert.equal(observed.question.options.at(-1).label, TRIAL_PREVIEW_CANCEL_LABEL);
});

test('0.2.40 取消、无通道、空选、重答、多选、答错题、异常、中止和模型夹带字段均不落盘', async t => {
  const fixture = await projectOf(t);
  const host = makeHost(t, fixture.root);
  const c = caller(host, fixture.root);
  c.root = fixture.root;
  const A = await createPreview(c.call, A_TEXT);
  await createPreview(c.call, B_TEXT);
  const bindTool = host.registered.get('writing_trial_bind');
  assert.deepEqual(Object.keys(bindTool.parameters.properties), ['projectDir']);
  assert.equal(bindTool.parameters.additionalProperties, false);
  const before = await snapshot(fixture.root);
  const aLabel = request => request.questions[0].options.find(option => option.label.includes('她按下蓝键')).label;

  const cases = [
    ['取消', async () => {
      host.answerQueue.push(request => ({ selected: [request.questions[0].options.find(option => option.label === TRIAL_PREVIEW_CANCEL_LABEL).label] }));
      return c.call('writing_trial_bind', {});
    }, 'stage_trial_bind_declined'],
    ['空选', async () => {
      host.answerQueue.push(() => ({ selected: [] }));
      return c.call('writing_trial_bind', {});
    }, 'stage_trial_bind_declined'],
    ['多选', async () => {
      host.answerQueue.push(request => {
        const labels = request.questions[0].options.filter(option => option.label !== TRIAL_PREVIEW_CANCEL_LABEL).map(option => option.label);
        return { selected: labels.slice(0, 2) };
      });
      return c.call('writing_trial_bind', {});
    }, 'stage_trial_bind_declined'],
    ['未知选项', async () => {
      host.answerQueue.push(() => ({ selected: ['不存在的选项'] }));
      return c.call('writing_trial_bind', {});
    }, 'stage_trial_bind_declined'],
    ['自定义空选', async () => {
      host.answerQueue.push(() => ({ selected: [], custom: '不选' }));
      return c.call('writing_trial_bind', {});
    }, 'stage_trial_bind_declined'],
    ['问答异常', async () => {
      host.answerQueue.push(new Error('模拟作者通道异常'));
      return c.call('writing_trial_bind', {});
    }, 'stage_trial_bind_host_unavailable'],
    ['错题号', async () => withRawQuestions(host, request => ({
      answers: [{ id: 'wrong-question', selected: [aLabel(request)] }],
    }), () => c.call('writing_trial_bind', {})), 'stage_trial_bind_declined'],
    ['同题重答', async () => withRawQuestions(host, request => ({
      answers: [
        { id: request.questions[0].id, selected: [aLabel(request)] },
        { id: request.questions[0].id, selected: [aLabel(request)] },
      ],
    }), () => c.call('writing_trial_bind', {})), 'stage_trial_bind_declined'],
  ];
  let index = 0;
  for (const [label, run, expectedCode] of cases) {
    index += 1;
    const result = await run();
    assert.equal(result.ok, false, `${label}: ${JSON.stringify(result)}`);
    assert.equal(result.code, expectedCode, `${label}: ${JSON.stringify(result)}`);
    assert.equal(result.text, undefined, `${label} 失败不能交正文`);
    const render = textOf(host.registered.get('writing_trial_bind').output.render({}, result));
    assert.equal(render.includes(A_TEXT), false, `${label} 渲染不能带正文`);
    assert.equal(render.includes('任务状态：已暂停'), false, `${label} 不得误报暂停`);
    assert.equal((await bindingFiles(fixture.root)).length, 0, `${label} 不得写文件`);
    assert.deepEqual(await snapshot(fixture.root), before, `${label} 不得改源`);
  }

  const asksBeforeNoHost = host.asks.length;
  const originalQuestions = host.services.get('userQuestions');
  host.services.delete('userQuestions');
  const noHost = await c.call('writing_trial_bind', {});
  host.services.set('userQuestions', originalQuestions);
  assert.equal(noHost.ok, false);
  assert.equal(noHost.code, 'stage_trial_bind_host_unavailable');
  assert.equal(noHost.text, undefined);
  assert.equal(host.asks.length, asksBeforeNoHost);
  assert.deepEqual(await snapshot(fixture.root), before);

  const abortedExec = c.execFor({ callId: 'aborted-call' });
  abortedExec.signal = AbortSignal.abort();
  const asksBeforeAbort = host.asks.length;
  const aborted = await c.call('writing_trial_bind', {}, abortedExec);
  assert.equal(aborted.ok, false);
  assert.equal(aborted.code, 'stage_trial_bind_declined');
  assert.equal(aborted.text, undefined);
  assert.equal(host.asks.length, asksBeforeAbort, '中止前不得询问作者');
  assert.deepEqual(await snapshot(fixture.root), before);

  const asksBeforeExtra = host.asks.length;
  await assert.rejects(
    () => c.call('writing_trial_bind', { previewId: A.previewIds[0] }),
    /宿主作者问答一次选定|不能指定/u,
  );
  await assert.rejects(
    () => c.call('writing_trial_bind', { projectDir: '.', confirm: true }),
    /宿主作者问答一次选定|不能指定/u,
  );
  assert.equal(host.asks.length, asksBeforeExtra);
  assert.equal((await bindingFiles(fixture.root)).length, 0);
  assert.deepEqual(await snapshot(fixture.root), before);
});

test('0.2.40 同版双卡、同文不同任务、长中文与首尾空白：绑定准确卡和版，冷读不串 B', async t => {
  const fixture = await projectOf(t);
  const host = makeHost(t, fixture.root);
  const c = caller(host, fixture.root);
  c.root = fixture.root;
  const sharedText = `  ${'中'.repeat(127993)}\n\n尾  `;
  assert.equal(sharedText.length, 128000, '夹具应落在 stage 原文 JS 长度边界');
  const A = await createPreview(c.call, sharedText, { previews: 2 });
  const C = await createPreview(c.call, sharedText);
  const A1 = A.work.previews.find(item => item.previewId === A.previewIds[0]);
  const A2 = A.work.previews.find(item => item.previewId === A.previewIds[1]);
  const C1 = C.work.previews[0];
  assert.ok(A1 && A2 && C1);
  assert.equal(A1.trialSource.versionId, A2.trialSource.versionId, '同版双卡共用版本身份');
  assert.notEqual(A1.trialSource.versionId, C1.trialSource.versionId, '同文不同任务不能合并');
  const before = await snapshot(fixture.root);
  let labels = [];
  host.answerQueue.push(request => {
    const question = request.questions[0];
    labels = question.options.filter(option => option.label !== TRIAL_PREVIEW_CANCEL_LABEL).map(option => option.label);
    assert.equal(labels.length, 3, JSON.stringify(question.options));
    assert.equal(new Set(labels).size, labels.length, '同文卡也必须唯一映射');
    const a1 = labels.find(label => label.includes(`卡尾${A.previewIds[0].slice(-6)}`));
    const a2 = labels.find(label => label.includes(`卡尾${A.previewIds[1].slice(-6)}`));
    const c1 = labels.find(label => label.includes(`卡尾${C.previewIds[0].slice(-6)}`));
    assert.ok(a1 && a2 && c1, JSON.stringify(labels));
    assert.ok(a1.includes('同文') && a2.includes('同文') && c1.includes('同文'));
    assert.ok(a1.includes('来源尾') && a1.includes('卡尾'));
    return { selected: [a1] };
  });
  const result = await c.call('writing_trial_bind', {});
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.text, sharedText, '绑定原文必须逐字保留首尾空白、换行与长中文');
  assert.equal(result.textSha256, digest(sharedText));
  assert.equal(result.source.previewId, A.previewIds[0]);
  assert.equal(result.source.versionId, A1.trialSource.versionId);
  assert.equal(result.card.previewId, A.previewIds[0]);
  assert.equal(result.source.versionId === C1.trialSource.versionId, false);
  const binding = JSON.parse(await readFile(join(fixture.root, ...result.bindingFile.split('/')), 'utf8'));
  assert.equal(binding.card.previewId, A.previewIds[0], '必须保留实际点选的 A1 卡');
  assert.equal(binding.source.versionId, A1.trialSource.versionId);
  assert.equal(binding.source.previewId, A.previewIds[0]);
  assert.equal(binding.text, sharedText);
  assert.equal(binding.text.length, 128000);
  assert.equal(JSON.stringify(binding).includes('stageSpeech'), false);

  const cold = new WritingService({
    author: fixture.author, clock: fixture.backend.clock, ids: fixture.backend.ids, hasher: fixture.backend.hasher,
  }, { stageTrialOnly: true });
  const coldCtx = { sessionId: 'cold-session', workspace: fixture.backend.workspace };
  const read = await cold.readStageTrialBind(coldCtx, { projectDir: '.', trialTaskId: result.trialTaskId });
  assert.equal(read.ok, true, JSON.stringify(read));
  assert.equal(read.text, sharedText);
  assert.equal(read.textSha256, digest(sharedText));
  assert.equal(read.source.previewId, A.previewIds[0]);
  assert.equal(read.source.versionId, A1.trialSource.versionId);
  assert.equal(read.experiencesReady, false);
  assert.equal(read.experiencesStatus, 'not_implemented');
  const bindingBeforeB = await readFile(join(fixture.root, ...result.bindingFile.split('/')), 'utf8');
  await createPreview(c.call, '另一版 B 不应串入。\n', { continuationId: C.continuationId });
  const readAfterB = await cold.readStageTrialBind(coldCtx, { projectDir: '.', trialTaskId: result.trialTaskId });
  assert.equal(readAfterB.ok, true, JSON.stringify(readAfterB));
  assert.equal(readAfterB.text, sharedText);
  assert.equal(await readFile(join(fixture.root, ...result.bindingFile.split('/')), 'utf8'), bindingBeforeB);

  const arPath = join(fixture.root, '.writing', 'work', `${A.continuationId}.json`);
  const ar = JSON.parse(await readFile(arPath, 'utf8'));
  assert.ok(ar.previews.some(item => item.previewId === A.previewIds[1]), '仍保留同版另一张卡');
  ar.previews = ar.previews.filter(item => item.previewId !== A.previewIds[0]);
  await writeFile(arPath, json(ar), 'utf8');
  const missingOriginalCard = await cold.readStageTrialBind(coldCtx, { projectDir: '.', trialTaskId: result.trialTaskId });
  assert.equal(missingOriginalCard.ok, false, JSON.stringify(missingOriginalCard));
  assert.equal(missingOriginalCard.text, undefined, '原卡失效不能借同版另一张卡交原文');
  assert.equal(await readFile(join(fixture.root, ...result.bindingFile.split('/')), 'utf8'), bindingBeforeB);
  await writeFile(arPath, json(A.work), 'utf8');
  const restoredRead = await cold.readStageTrialBind(coldCtx, { projectDir: '.', trialTaskId: result.trialTaskId });
  assert.equal(restoredRead.ok, true, JSON.stringify(restoredRead));
  const after = await snapshot(fixture.root);
  assert.deepEqual(changedKeys(before, after).filter(key => key.endsWith('.trial.json')), [result.bindingFile]);
});

test('0.2.40 同文双卡与异文同时出现：同文卡仍显示与异文的差异短摘和卡尾，可选旧 A1', async t => {
  const fixture = await projectOf(t);
  const host = makeHost(t, fixture.root);
  const c = caller(host, fixture.root);
  c.root = fixture.root;
  const prefix = `N040${'X'.repeat(64)}`;
  const A = await createPreview(c.call, `${prefix}_A_AUDIO\n`, { previews: 2 });
  const B = await createPreview(c.call, `${prefix}_B_SILENT\n`);
  const before = await snapshot(fixture.root);
  let labels = [];
  host.answerQueue.push(request => {
    const question = request.questions[0];
    labels = question.options.filter(option => option.label !== TRIAL_PREVIEW_CANCEL_LABEL).map(option => option.label);
    assert.equal(labels.length, 3, JSON.stringify(labels));
    assert.equal(new Set(labels).size, 3);
    const a1 = labels.find(label => label.includes(`卡尾${A.previewIds[0].slice(-6)}`));
    const a2 = labels.find(label => label.includes(`卡尾${A.previewIds[1].slice(-6)}`));
    assert.ok(a1 && a2, JSON.stringify(labels));
    assert.ok(a1.includes('_A_AUDIO') && a2.includes('_A_AUDIO'), '同文卡也要显示与异文的差异短摘');
    assert.ok(a1.includes('同文') && a2.includes('同文'));
    assert.ok(labels.some(label => label.includes('_B_SILENT') && !label.includes('同文')));
    return { selected: [a1] };
  });
  const result = await c.call('writing_trial_bind', {});
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.text, `${prefix}_A_AUDIO\n`);
  assert.equal(result.source.previewId, A.previewIds[0]);
  assert.equal(JSON.stringify(result).includes('_B_SILENT'), false);
  assert.equal((await bindingFiles(fixture.root)).length, 1);
  assert.deepEqual(changedKeys(before, await snapshot(fixture.root)), [result.bindingFile]);
  assert.equal(B.work.previews.length, 1);
});

test('0.2.40 问答期间卡/稿/审核/接点/任务身份变化及重号均停止，不写任务', async t => {
  const fixture = await projectOf(t);
  const host = makeHost(t, fixture.root);
  const c = caller(host, fixture.root);
  c.root = fixture.root;
  const A = await createPreview(c.call, A_TEXT);
  await createPreview(c.call, B_TEXT);
  const workPath = A.workPath;
  const originalWork = await readFile(workPath, 'utf8');
  const chapterPath = join(fixture.root, '正文', '第001章.md');
  const originalChapter = await readFile(chapterPath, 'utf8');
  const before = await snapshot(fixture.root);
  const mutations = [
    ['卡会话变化', raw => { raw.previews[0].sessionId = 'changed-session'; }],
    ['展示时间变化', raw => { raw.previews[0].deliveredAt = '2024-01-02T00:00:00.000Z'; }],
    ['冻结稿变化', raw => { raw.drafts[0].text = '选后换掉的正文。\n'; }],
    ['同版后续阻断', raw => {
      const blocked = structuredClone(raw.reviews[0]);
      blocked.reviewId = 'review-blocked-after';
      blocked.verdict = 'blocked';
      blocked.findings = [{ severity: 'blocking', quote: '选后换掉的正文。', note: '阻断。' }];
      raw.reviews.push(blocked);
    }],
    ['任务身份错位', raw => { raw.continuation.continuationId = 'cont-wrong'; }],
    ['卡号重号', raw => { raw.previews.push(structuredClone(raw.previews[0])); }],
    ['说听空槽形态损坏', raw => { raw.previews.push(null); }],
    ['接点前章变化', async () => { await writeFile(chapterPath, '选后换掉的前章。\n', 'utf8'); }],
    ['来源任务结束', raw => { raw.continuation.status = 'suspended'; }],
  ];
  for (const [label, mutate] of mutations) {
    await writeFile(workPath, originalWork, 'utf8');
    await writeFile(chapterPath, originalChapter, 'utf8');
    host.answerQueue.push(async request => {
      const question = request.questions[0];
      const option = question.options.find(item => item.label.includes('她按下蓝键'));
      assert.ok(option, JSON.stringify(question.options));
      if (typeof mutate === 'function') {
        const raw = JSON.parse(await readFile(workPath, 'utf8'));
        await mutate(raw);
        if (mutate.length >= 1) await writeFile(workPath, json(raw), 'utf8');
      }
      return { selected: [option.label] };
    });
    const result = await c.call('writing_trial_bind', {});
    assert.equal(result.ok, false, `${label}: ${JSON.stringify(result)}`);
    assert.equal(result.text, undefined, `${label} 不得交原文`);
    assert.equal(result.newTrialTaskCreated, undefined, `${label} 不得声称创建`);
    assert.equal((await bindingFiles(fixture.root)).length, 0, `${label} 不得写绑定文件`);
  }
  await writeFile(workPath, originalWork, 'utf8');
  await writeFile(chapterPath, originalChapter, 'utf8');
  assert.deepEqual(await snapshot(fixture.root), before, '恢复源后不得留下绑定文件');

  // 坏任务不抛 TypeError；有效 A 仍可被唯一选择。
  const D = await createPreview(c.call, '无关坏任务正文。\n');
  const dPath = join(fixture.root, '.writing', 'work', `${D.continuationId}.json`);
  const dRaw = JSON.parse(await readFile(dPath, 'utf8'));
  dRaw.previews[0].sessionId = null;
  await writeFile(dPath, json(dRaw), 'utf8');
  host.answerQueue.push(request => {
    const labels = request.questions[0].options.filter(option => option.label !== TRIAL_PREVIEW_CANCEL_LABEL).map(option => option.label);
    assert.equal(labels.length, 2, JSON.stringify(labels));
    const a = labels.find(label => label.includes('她按下蓝键'));
    const b = labels.find(label => label.includes('她按下蓝色按钮'));
    assert.ok(a && b);
    return { selected: [a] };
  });
  const result = await c.call('writing_trial_bind', {});
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.text, A_TEXT);
});

test('0.2.40 同动作并发、重复投递和回执丢失只建一份；新意图可再选同一版本', async t => {
  const fixture = await projectOf(t);
  const host = makeHost(t, fixture.root);
  const c = caller(host, fixture.root);
  c.root = fixture.root;
  const A = await createPreview(c.call, A_TEXT);
  await createPreview(c.call, B_TEXT);
  const before = await snapshot(fixture.root);
  const aLabel = request => request.questions[0].options.find(option => option.label.includes('她按下蓝键')).label;

  const firstExec = c.execFor({ callId: 'call-idem-1' });
  host.answerQueue.push(request => ({ selected: [aLabel(request)] }));
  const first = await c.call('writing_trial_bind', {}, firstExec);
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(first.newTrialTaskCreated, true);
  assert.equal(host.asks.length, 1);
  const replay = await c.call('writing_trial_bind', {}, firstExec);
  assert.equal(replay.ok, true, JSON.stringify(replay));
  assert.equal(replay.newTrialTaskCreated, false);
  assert.equal(replay.replayed, true);
  assert.equal(replay.trialTaskId, first.trialTaskId);
  assert.equal(replay.text, A_TEXT);
  assert.equal(host.asks.length, 1, '已成功重放不能再问');
  assert.equal((await bindingFiles(fixture.root)).length, 1);

  const newIntentExec = c.execFor({ callId: 'call-idem-2' });
  host.answerQueue.push(request => ({ selected: [aLabel(request)] }));
  const newIntent = await c.call('writing_trial_bind', {}, newIntentExec);
  assert.equal(newIntent.ok, true, JSON.stringify(newIntent));
  assert.equal(newIntent.newTrialTaskCreated, true);
  assert.equal(newIntent.replayed, false);
  assert.notEqual(newIntent.trialTaskId, first.trialTaskId);
  assert.equal(newIntent.source.versionId, first.source.versionId, '同版新意图也必须是新任务');
  assert.equal(host.asks.length, 2);
  assert.equal((await bindingFiles(fixture.root)).length, 2);

  const concurrentExec = c.execFor({ callId: 'call-concurrent-3' });
  host.answerQueue.push(request => ({ selected: [aLabel(request)] }));
  const [left, right] = await Promise.all([
    c.call('writing_trial_bind', {}, concurrentExec),
    c.call('writing_trial_bind', {}, concurrentExec),
  ]);
  assert.equal(left.ok, true, JSON.stringify(left));
  assert.equal(right.ok, true, JSON.stringify(right));
  assert.equal(left.trialTaskId, right.trialTaskId);
  assert.equal(left.text, A_TEXT);
  assert.equal(right.text, A_TEXT);
  assert.equal([left.newTrialTaskCreated, right.newTrialTaskCreated].filter(Boolean).length, 1);
  assert.equal(host.asks.length, 3, '同动作同步重入只问一次');
  assert.equal((await bindingFiles(fixture.root)).length, 3);
  const after = await snapshot(fixture.root);
  assert.deepEqual(changedKeys(before, after).filter(key => key.endsWith('.trial.json')).length, 3);
  assert.equal(Object.keys(after).filter(key => key.endsWith('.json') && !key.endsWith('.trial.json')).length,
    Object.keys(before).filter(key => key.endsWith('.json') && !key.endsWith('.trial.json')).length,
    '不得产生普通 WorkRecord');
  assert.equal(A.work.previews.length, 1);
});

test('0.2.40 已有绑定不一致或底层创建失败均不改写、不谎报成功', async t => {
  const fixture = await projectOf(t);
  const host = makeHost(t, fixture.root);
  const c = caller(host, fixture.root);
  c.root = fixture.root;
  const A = await createPreview(c.call, A_TEXT);
  const before = await snapshot(fixture.root);
  host.answerQueue.push(request => ({ selected: [request.questions[0].options.find(option => option.label.includes('今日是蓝签')).label] }));
  const first = await c.call('writing_trial_bind', {});
  assert.equal(first.ok, true, JSON.stringify(first));
  const bindingPath = join(fixture.root, ...first.bindingFile.split('/'));
  const originalBinding = await readFile(bindingPath, 'utf8');

  const parsed = JSON.parse(originalBinding);
  parsed.action.key = `sha256:${'a'.repeat(64)}`;
  await writeFile(bindingPath, json(parsed), 'utf8');
  const tampered = await readFile(bindingPath, 'utf8');
  const asksBefore = host.asks.length;
  const conflict = await c.call('writing_trial_bind', {}, c.exec);
  assert.equal(conflict.ok, false, JSON.stringify(conflict));
  assert.equal(conflict.code, 'stage_trial_bind_conflict');
  assert.equal(conflict.text, undefined);
  assert.equal(host.asks.length, asksBefore, '已有不一致任务先核对，不再询问');
  assert.equal(await readFile(bindingPath, 'utf8'), tampered, '不得覆盖已有绑定');
  await writeFile(bindingPath, originalBinding, 'utf8');

  const writeFailureFixture = await projectOf(t);
  const writeFailureHost = makeHost(t, writeFailureFixture.root);
  const wc = caller(writeFailureHost, writeFailureFixture.root);
  wc.root = writeFailureFixture.root;
  await createPreview(wc.call, A_TEXT);
  const beforeWriteFailure = await snapshot(writeFailureFixture.root);
  const fsService = writeFailureHost.services.get('fs');
  const originalWriteText = fsService.writeText;
  fsService.writeText = async (target, content, expected, signal, policy) => {
    if (typeof target?.targetKey === 'string' && target.targetKey.endsWith('.trial.json')) {
      const error = new Error('模拟底层写失败');
      error.code = 'EIO';
      throw error;
    }
    return originalWriteText.call(fsService, target, content, expected, signal, policy);
  };
  try {
    writeFailureHost.answerQueue.push(request => ({ selected: [request.questions[0].options.find(option => option.label.includes('今日是蓝签')).label] }));
    const failed = await wc.call('writing_trial_bind', {});
    assert.equal(failed.ok, false, JSON.stringify(failed));
    assert.equal(failed.code, 'stage_trial_bind_io');
    assert.equal(failed.text, undefined);
    assert.equal(failed.newTrialTaskCreated, undefined);
  } finally {
    fsService.writeText = originalWriteText;
  }
  assert.equal((await bindingFiles(writeFailureFixture.root)).length, 0);
  assert.deepEqual(await snapshot(writeFailureFixture.root), beforeWriteFailure);
  assert.equal(A.work.previews.length, 1);
});

test('0.2.40 绑定后源失效或快照损坏不改接，冷读不交正文；无关合法旧版仍可用', async t => {
  const fixture = await projectOf(t);
  const host = makeHost(t, fixture.root);
  const c = caller(host, fixture.root);
  c.root = fixture.root;
  const A = await createPreview(c.call, A_TEXT);
  const B = await createPreview(c.call, B_TEXT);
  const before = await snapshot(fixture.root);
  host.answerQueue.push(request => ({ selected: [request.questions[0].options.find(option => option.label.includes('她按下蓝键')).label] }));
  const bound = await c.call('writing_trial_bind', {});
  assert.equal(bound.ok, true, JSON.stringify(bound));
  const bindingPath = join(fixture.root, ...bound.bindingFile.split('/'));
  const bindingBytes = await readFile(bindingPath, 'utf8');
  const workAPath = A.workPath;
  const originalWorkA = await readFile(workAPath, 'utf8');
  const chapterPath = join(fixture.root, '正文', '第001章.md');
  const originalChapter = await readFile(chapterPath, 'utf8');
  const cold = new WritingService({
    author: fixture.author, clock: fixture.backend.clock, ids: fixture.backend.ids, hasher: fixture.backend.hasher,
  }, { stageTrialOnly: true });
  const coldCtx = { sessionId: 'cold-read-session', workspace: fixture.backend.workspace };
  const coldRead = () => cold.readStageTrialBind(coldCtx, { projectDir: '.', trialTaskId: bound.trialTaskId });
  assert.equal((await coldRead()).ok, true);

  const sourceCases = [
    ['冻结稿改变', async () => {
      const raw = JSON.parse(await readFile(workAPath, 'utf8'));
      raw.drafts[0].text = '源稿已经改变。\n';
      await writeFile(workAPath, json(raw), 'utf8');
    }],
    ['卡展示时间改变', async () => {
      const raw = JSON.parse(await readFile(workAPath, 'utf8'));
      raw.previews[0].deliveredAt = '2024-01-02T00:00:00.000Z';
      await writeFile(workAPath, json(raw), 'utf8');
    }],
    ['后续审核阻断', async () => {
      const raw = JSON.parse(await readFile(workAPath, 'utf8'));
      const blocked = structuredClone(raw.reviews[0]);
      blocked.reviewId = 'review-blocked-later';
      blocked.verdict = 'blocked';
      blocked.findings = [{ severity: 'blocking', quote: '源稿已经改变。', note: '阻断。' }];
      raw.reviews.push(blocked);
      await writeFile(workAPath, json(raw), 'utf8');
    }],
    ['原正式接点变化', async () => {
      await writeFile(chapterPath, '原正式前章已改变。\n', 'utf8');
    }],
    ['源任务删除', async () => {
      await rm(workAPath, { force: true });
    }],
  ];
  for (const [label, mutate] of sourceCases) {
    await writeFile(workAPath, originalWorkA, 'utf8');
    await writeFile(chapterPath, originalChapter, 'utf8');
    await mutate();
    const read = await coldRead();
    assert.equal(read.ok, false, `${label}: ${JSON.stringify(read)}`);
    assert.equal(read.text, undefined, `${label} 不得交正文`);
    assert.equal(JSON.stringify(read).includes('她按下蓝键'), false);
    assert.equal(await readFile(bindingPath, 'utf8'), bindingBytes, `${label} 不得改绑定`);
    await writeFile(workAPath, originalWorkA, 'utf8');
    await writeFile(chapterPath, originalChapter, 'utf8');
    assert.equal((await coldRead()).ok, true, `${label} 恢复后应可再读`);
  }

  await writeFile(bindingPath, bindingBytes.replace('她按下蓝键', '她按下蓝键X'), 'utf8');
  const snapshotDamaged = await readFile(bindingPath, 'utf8');
  const damagedRead = await coldRead();
  assert.equal(damagedRead.ok, false, JSON.stringify(damagedRead));
  assert.equal(damagedRead.text, undefined);
  assert.equal(await readFile(bindingPath, 'utf8'), snapshotDamaged, '损坏绑定保留原样，不改接');
  await writeFile(bindingPath, bindingBytes, 'utf8');

  // 阻断 A 后，无关的 B 仍可作为新的合法绑定；不得连坐删除 A 的绑定。
  const rawA = JSON.parse(await readFile(workAPath, 'utf8'));
  const blocked = structuredClone(rawA.reviews[0]);
  blocked.reviewId = 'review-blocked-for-b';
  blocked.verdict = 'blocked';
  blocked.findings = [{ severity: 'blocking', quote: A_TEXT, note: '阻断。' }];
  rawA.reviews.push(blocked);
  await writeFile(workAPath, json(rawA), 'utf8');
  host.answerQueue.push(request => {
    const option = request.questions[0].options.find(item => item.label.includes('今日是蓝签'));
    assert.ok(option, JSON.stringify(request.questions[0].options));
    return { selected: [option.label] };
  });
  const boundB = await c.call('writing_trial_bind', {}, c.execFor({ callId: 'bind-b-after-a-blocked' }));
  assert.equal(boundB.ok, true, JSON.stringify(boundB));
  assert.equal(boundB.text, B_TEXT);
  assert.equal(boundB.source.previewId, B.previewIds[0]);
  assert.equal(await readFile(bindingPath, 'utf8'), bindingBytes, 'A 的绑定文件仍保留且未被改接');
  const after = await snapshot(fixture.root);
  assert.ok(Object.keys(after).filter(key => key.endsWith('.trial.json')).length >= Object.keys(before).filter(key => key.endsWith('.trial.json')).length + 2);
});

test('0.2.40 新号不能进入普通任务链或演员开场；原只读选源仍可用', async t => {
  const fixture = await projectOf(t);
  const host = makeHost(t, fixture.root);
  const c = caller(host, fixture.root);
  c.root = fixture.root;
  const A = await createPreview(c.call, A_TEXT);
  const B = await createPreview(c.call, B_TEXT);
  host.answerQueue.push(request => ({ selected: [request.questions[0].options.find(option => option.label.includes('她按下蓝键')).label] }));
  const bound = await c.call('writing_trial_bind', {});
  assert.equal(bound.ok, true, JSON.stringify(bound));
  const trialId = bound.trialTaskId;
  const before = await snapshot(fixture.root);

  for (const [tool, args] of [
    ['writing_read_draft', { continuationId: trialId, draftId: 'draft-v1' }],
    ['writing_draft', { continuationId: trialId, text: '不能拿试读绑定号续写。\n' }],
    ['writing_segments', { action: 'read', continuationId: trialId }],
    ['writing_project_status', { continuationId: trialId }],
  ]) {
    const result = await c.call(tool, args);
    assert.equal(result.ok, false, `${tool}: ${JSON.stringify(result)}`);
    assert.equal(result.code, 'stage_trial_bound_task', `${tool}: ${JSON.stringify(result)}`);
    assert.equal(JSON.stringify(result).includes('她按下蓝键'), false);
  }
  const adopt = await fixture.service.adoptDraft(fixture.ctx, {
    continuationId: trialId, draftId: 'draft-v1', chapterTitle: '不可采用',
    stateChanges: [], knowledgeChanges: [], relationshipChanges: [],
  });
  assert.equal(adopt.ok, false, JSON.stringify(adopt));
  assert.equal(adopt.code, 'stage_trial_bound_task');
  assert.deepEqual(await snapshot(fixture.root), before, '普通链路不得给绑定号补写任何文件');

  const runtime = createFakeActorRuntime({ responses: { 甲员: { outcome: 'silent', text: '' } } });
  const handle = createActorTool({
    ctx: host.ctx, actorPreset: 'writing-character-actor', ensurePreset: async () => ({ ok: true }),
    maxConcurrent: 2, timeoutMs: 2000, maxBeats: 2, stageTrialOnly: true, createRuntime: () => runtime,
  });
  t.after(() => handle.dispose());
  const actorExec = c.execFor({ callId: 'actor-open-on-bind' });
  const actorResult = await handle.tool.execute({
    action: 'open', continuationId: trialId,
    scene: { location: '站点', participants: [{ holder: '甲员', feedback: 'now' }] },
  }, actorExec);
  assert.equal(actorResult.ok, false, JSON.stringify(actorResult));
  assert.equal(actorResult.code, 'stage_trial_bind_actor_unavailable');
  assert.match(actorResult.message, /人物尚不能接戏/u);
  assert.equal(runtime.calls.length, 0, '不得请求演员');
  assert.deepEqual(await snapshot(fixture.root), before, '演员开场拒绝不得写场次或原文');

  const normalHost = createFakeDshHost({ root: fixture.root });
  t.after(() => normalHost.dispose());
  apply(normalHost.ctx, {});
  assert.equal(normalHost.registered.has('writing_trial_bind'), false, '绑定工具只属于 stage 试读');
  assert.equal(host.registered.has('writing_trial_bind'), true);

  host.answerQueue.push(request => {
    const question = request.questions[0];
    assert.equal(question.id, 'trial-preview-source');
    const option = question.options.find(item => item.label.includes(B.previewIds[0]) || (item.description ?? '').includes(B.previewIds[0]));
    assert.ok(option, JSON.stringify(question.options));
    assert.equal(question.options.some(item => item.label.includes(trialId) || (item.description ?? '').includes(trialId)), false);
    return { selected: [option.label] };
  });
  const oldSource = await c.call('writing_trial_source', {});
  assert.equal(oldSource.ok, true, JSON.stringify(oldSource));
  assert.equal(oldSource.readOnly, true);
  assert.equal(oldSource.text, B_TEXT);
  assert.equal(oldSource.newContinuationCreated, false);
  assert.equal(oldSource.experiencesReady, false);
  assert.equal(host.asks.at(-1).questions[0].options.filter(item => item.label !== TRIAL_PREVIEW_CANCEL_LABEL).length, 2);
  assert.deepEqual(await snapshot(fixture.root), before, '只读选源不得因绑定任务改变任何文件');
});

test('0.2.40b R1 另一进程同动作先落盘：不同版或不同卡失败不交正文，同卡同版才准确复用', async t => {
  for (const mode of ['B', 'same', 'twin']) {
    const fixture = await projectOf(t);
    const host = makeHost(t, fixture.root);
    const c = caller(host, fixture.root);
    c.root = fixture.root;
    const A = await createPreview(c.call, A_TEXT, { previews: mode === 'twin' ? 2 : 1 });
    const B = mode === 'twin' ? undefined : await createPreview(c.call, B_TEXT);
    let parentPick;
    let childPick;
    let expectConflict;
    if (mode === 'twin') {
      parentPick = `卡尾${A.previewIds[0].slice(-6)}`;
      childPick = `卡尾${A.previewIds[1].slice(-6)}`;
      expectConflict = true;
    } else if (mode === 'B') {
      parentPick = '她按下蓝键';
      childPick = '她按下蓝色按钮';
      expectConflict = true;
    } else {
      parentPick = '她按下蓝键';
      childPick = '她按下蓝键';
      expectConflict = false;
    }
    const service = new WritingService({
      author: {
        async chooseTrialPreviewBind(request) {
          const candidate = request.candidates.find(item => item.label.includes(parentPick));
          assert.ok(candidate, `parent candidate missing: ${JSON.stringify(request.candidates)}`);
          return { kind: 'chosen', candidateKey: candidate.candidateKey };
        },
      },
      clock: fixture.backend.clock,
      ids: fixture.backend.ids,
      hasher: fixture.backend.hasher,
    }, { stageTrialOnly: true });
    const workspace = fixture.backend.workspace;
    const originalCreate = workspace.createFile.bind(workspace);
    let receipt;
    workspace.createFile = async (path, data) => {
      if (receipt === undefined && path.endsWith('.trial.json')) {
        const worker = spawnSync(process.execPath, [
          BIND_COMPETE, fixture.root, 'race-session', 'race-call', childPick,
        ], { cwd: process.cwd(), encoding: 'utf8', timeout: 15000, windowsHide: true });
        assert.equal(worker.status, 0, worker.stderr);
        receipt = JSON.parse(worker.stdout);
      }
      return originalCreate(path, data);
    };
    const before = await snapshot(fixture.root);
    let result;
    try {
      result = await service.bindStageTrialPreviewSource(
        { sessionId: 'race-session', workspace },
        { callId: 'race-call' },
      );
    } finally {
      workspace.createFile = originalCreate;
    }
    assert.ok(receipt, `${mode}: 先提交进程没有执行`);
    assert.equal(receipt.previewId, mode === 'twin'
      ? A.previewIds[1]
      : mode === 'B' ? B.previewIds[0] : A.previewIds[0]);
    const after = await snapshot(fixture.root);
    assert.deepEqual(changedKeys(before, after), [receipt.file], `${mode}: 只允许先提交者的绑定文件`);
    const binding = JSON.parse(await readFile(join(fixture.root, ...receipt.file.split('/')), 'utf8'));
    assert.equal(binding.source.previewId, receipt.previewId, `${mode}: 先提交文件不得被覆盖`);
    if (expectConflict) {
      assert.equal(result.ok, false, `${mode}: ${JSON.stringify(result)}`);
      assert.equal(result.code, 'stage_trial_bind_conflict');
      assert.equal(result.text, undefined);
      assert.equal(JSON.stringify(result).includes('她按下蓝键'), false);
      assert.equal(JSON.stringify(result).includes('她按下蓝色按钮'), false);
    } else {
      assert.equal(result.ok, true, `${mode}: ${JSON.stringify(result)}`);
      assert.equal(result.newTrialTaskCreated, false);
      assert.equal(result.replayed, true);
      assert.equal(result.source.previewId, receipt.previewId);
      assert.equal(result.text, A_TEXT);
    }
  }
});

test('0.2.40b R2 同动作重叠：取消/空选只问一次，成功仍一建一复用', async t => {
  const fixture = await projectOf(t);
  const host = makeHost(t, fixture.root);
  const c = caller(host, fixture.root);
  c.root = fixture.root;
  await createPreview(c.call, A_TEXT);
  await createPreview(c.call, B_TEXT);
  for (const scenario of [
    { mode: 'cancelled', callId: 'r2-cancel', success: false },
    { mode: 'no_selection', callId: 'r2-empty', success: false },
    { mode: 'unavailable', callId: 'r2-error', success: false },
    { mode: 'aborted', callId: 'r2-abort', success: false },
    { mode: 'chosen', callId: 'r2-success', success: true },
  ]) {
    let asks = 0;
    const started = Promise.withResolvers();
    const resume = Promise.withResolvers();
    const author = {
      async chooseTrialPreviewBind(request) {
        asks += 1;
        const chosen = request.candidates.find(item => item.label.includes('她按下蓝键'));
        assert.ok(chosen);
        if (asks > 1) return { kind: 'chosen', candidateKey: chosen.candidateKey };
        started.resolve();
        await resume.promise;
        if (scenario.success) return { kind: 'chosen', candidateKey: chosen.candidateKey };
        if (scenario.mode === 'unavailable') return { kind: 'unavailable', code: 'ASK_FAILED', message: '模拟问答异常' };
        return { kind: 'declined', reason: scenario.mode };
      },
    };
    const makeService = () => new WritingService({
      author, clock: fixture.backend.clock, ids: fixture.backend.ids, hasher: fixture.backend.hasher,
    }, { stageTrialOnly: true });
    const leftService = makeService();
    const rightService = makeService();
    const ctx = { sessionId: 'overlap-session', workspace: fixture.backend.workspace };
    const left = leftService.bindStageTrialPreviewSource(ctx, { callId: scenario.callId });
    await started.promise;
    const right = rightService.bindStageTrialPreviewSource(ctx, { callId: scenario.callId });
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(asks, 1, `${scenario.callId}: 重叠请求不得再问`);
    resume.resolve();
    const [first, second] = await Promise.all([left, right]);
    if (scenario.success) {
      assert.equal(first.ok, true, JSON.stringify(first));
      assert.equal(second.ok, true, JSON.stringify(second));
      assert.equal(first.trialTaskId, second.trialTaskId);
      assert.equal([first.newTrialTaskCreated, second.newTrialTaskCreated].filter(Boolean).length, 1);
    } else {
      assert.equal(asks, 1);
      for (const result of [first, second]) {
        assert.equal(result.ok, false, JSON.stringify(result));
        assert.equal(result.text, undefined);
      }
    }
    const bindings = await bindingFiles(fixture.root);
    assert.equal(bindings.length, scenario.success ? 1 : 0, `${scenario.callId}: 文件数`);
  }
});

test('0.2.40b R2 同动作在另一工作区副本不共享决定；不同根各自询问和落盘', async t => {
  const fixture = await projectOf(t);
  const host = makeHost(t, fixture.root);
  const c = caller(host, fixture.root);
  c.root = fixture.root;
  await createPreview(c.call, A_TEXT);
  await createPreview(c.call, B_TEXT);
  const tempRoot = await mkdtemp(join(tmpdir(), 'bind-copy-'));
  t.after(() => rm(tempRoot, { recursive: true, force: true }));
  const copyRoot = join(tempRoot, 'project');
  await cp(fixture.root, copyRoot, { recursive: true });
  const copyBackend = createNodeLocalBackend({ root: copyRoot });
  let asks = 0;
  const author = {
    async chooseTrialPreviewBind(request) {
      asks += 1;
      const chosen = request.candidates.find(item => item.label.includes('她按下蓝键'));
      assert.ok(chosen);
      await new Promise(resolve => setTimeout(resolve, 30));
      return { kind: 'chosen', candidateKey: chosen.candidateKey };
    },
  };
  const makeService = (backend) => new WritingService({
    author, clock: backend.clock, ids: backend.ids, hasher: backend.hasher,
  }, { stageTrialOnly: true });
  const original = makeService(fixture.backend);
  const copy = makeService(copyBackend);
  const [left, right] = await Promise.all([
    original.bindStageTrialPreviewSource({ sessionId: 'root-session', workspace: fixture.backend.workspace }, { callId: 'root-call' }),
    copy.bindStageTrialPreviewSource({ sessionId: 'root-session', workspace: copyBackend.workspace }, { callId: 'root-call' }),
  ]);
  assert.equal(left.ok, true, JSON.stringify(left));
  assert.equal(right.ok, true, JSON.stringify(right));
  assert.equal(asks, 2, '不同工作区根不得共享同一个在途决定');
  assert.equal((await bindingFiles(fixture.root)).length, 1);
  assert.equal((await bindingFiles(copyRoot)).length, 1);
});

test('0.2.40b R3 异常答复形状与选项加取消意见均拒绝；空白自定义不冲突', async t => {
  const fixture = await projectOf(t);
  const host = makeHost(t, fixture.root);
  const c = caller(host, fixture.root);
  c.root = fixture.root;
  await createPreview(c.call, A_TEXT);
  await createPreview(c.call, B_TEXT);
  const before = await snapshot(fixture.root);
  const aLabel = request => request.questions[0].options.find(option => option.label.includes('她按下蓝键')).label;
  const invalid = [
    ['空答项', () => ({ answers: [null] })],
    ['自定义非文字', request => ({ answers: [{ id: request.questions[0].id, selected: [], custom: 123 }] })],
    ['选择加自定义非文字', request => ({ answers: [{ id: request.questions[0].id, selected: [aLabel(request)], custom: 123 }] })],
    ['选择加取消意见', request => ({ answers: [{ id: request.questions[0].id, selected: [aLabel(request)], custom: '取消' }] })],
    ['选项元素非文字', request => ({ answers: [{ id: request.questions[0].id, selected: [null] }] })],
  ];
  for (const [index, [label, build]] of invalid.entries()) {
    await withRawQuestions(host, request => build(request), async () => {
      const result = await c.call('writing_trial_bind', {}, c.execFor({ callId: `r3-invalid-${String(index)}` }));
      assert.equal(result.ok, false, `${label}: ${JSON.stringify(result)}`);
      assert.equal(result.text, undefined, `${label} 不得交正文`);
      assert.equal(JSON.stringify(result).includes('她按下蓝键'), false);
      const render = textOf(host.registered.get('writing_trial_bind').output.render({}, result));
      assert.equal(render.includes('任务状态：已暂停'), false, `${label} 不得误报暂停`);
    });
  }
  assert.equal((await bindingFiles(fixture.root)).length, 0);
  assert.deepEqual(await snapshot(fixture.root), before);

  await withRawQuestions(host, request => ({
    answers: [{ id: request.questions[0].id, selected: [aLabel(request)], custom: '   ' }],
  }), async () => {
    const result = await c.call('writing_trial_bind', {}, c.execFor({ callId: 'r3-valid' }));
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.text, A_TEXT);
  });
  assert.equal((await bindingFiles(fixture.root)).length, 1);
});

test('0.2.40b R4 错位源文件在展示前排除；正确原件与副本并存仍可选正确来源', async t => {
  const fixture = await projectOf(t);
  const host = makeHost(t, fixture.root);
  const c = caller(host, fixture.root);
  c.root = fixture.root;
  const A = await createPreview(c.call, A_TEXT);
  const originalWork = await readFile(A.workPath, 'utf8');
  const alt = join(fixture.root, '.writing', 'work', 'cont-OTHER040b.json');
  await copyFile(A.workPath, alt);
  const cleared = JSON.parse(originalWork);
  cleared.previews = [];
  await writeFile(A.workPath, json(cleared), 'utf8');
  const beforeHidden = await snapshot(fixture.root);
  const asksBeforeHidden = host.asks.length;
  const hidden = await c.call('writing_trial_bind', {}, c.execFor({ callId: 'r4-hidden' }));
  assert.equal(hidden.ok, false, JSON.stringify(hidden));
  assert.equal(hidden.text, undefined);
  assert.equal(host.asks.length, asksBeforeHidden, '唯一卡在错位副本中时不应询问读者');
  assert.equal((await bindingFiles(fixture.root)).length, 0);
  assert.deepEqual(await snapshot(fixture.root), beforeHidden);

  await writeFile(A.workPath, originalWork, 'utf8');
  const beforeVisible = await snapshot(fixture.root);
  host.answerQueue.push(request => ({ selected: [aLabelFrom(request)] }));
  const visible = await c.call('writing_trial_bind', {}, c.execFor({ callId: 'r4-visible' }));
  assert.equal(visible.ok, true, JSON.stringify(visible));
  assert.equal(visible.source.previewId, A.previewIds[0]);
  assert.equal(host.asks.length, asksBeforeHidden + 1);
  const afterVisible = await snapshot(fixture.root);
  delete afterVisible[visible.bindingFile];
  assert.deepEqual(afterVisible, beforeVisible, '错位副本不得被改写，正确原件也不得被清理');
  assert.equal(await readFile(alt, 'utf8'), await readFile(A.workPath, 'utf8'), '错位副本应保持原样，不等同清理');
});

function aLabelFrom(request) {
  const question = request.questions[0];
  if (question.id !== 'trial-preview-bind') throw new Error(`unexpected question ${question.id}`);
  const option = question.options.find(item => item.label.includes('她按下蓝键') || item.label.includes('今日是蓝签'));
  if (option === undefined) throw new Error(JSON.stringify(question.options));
  return option.label;
}
