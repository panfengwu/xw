/**
 * 0.2.37：指定试读版本的只读选源/预检。
 * 用真实 writing_trial_source 工具入口 + 宿主 userQuestions 问答；
 * 不调用模型、不读真实作品；从持久化 work 跨新实例读回原文。
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { createFakeDshHost } from './support/fake-dsh-host.mjs';

const load = file => import(pathToFileURL(resolve('dist', `${file}.js`)).href);
const { createNodeLocalBackend } = await load('adapters/node-local/workspace');
const { WritingService } = await load('application/writing-service');
const { apply } = await load('adapters/desktop/plugin');
const { TRIAL_PREVIEW_CANCEL_LABEL } = await load('domain/continuation');

const digest = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
const json = value => `${JSON.stringify(value, null, 2)}\n`;
const chapterText = '第001章原文。\n';
const chapter = {
  id: 'ch-main-001', order: 1, branchId: 'main', title: '第001章', file: '正文/第001章.md',
  revisionId: digest(chapterText), origin: 'existing', adoptedAt: '2026-01-01T00:00:01.000Z',
};

async function projectOf(t, { title = '同名当铺', projectId = 'trial-source-project' } = {}) {
  const temp = await realpath(tmpdir());
  const root = await mkdtemp(join(temp, 'dsh-trial-source-'));
  assert.ok((await realpath(root)).startsWith(`${temp}${sep}`));
  t.after(() => rm(root, { recursive: true, force: true }));
  const index = {
    version: 4, projectId, title, branches: [{ id: 'main', title: '主线', dir: '正文' }],
    chapters: [chapter], knowledgeRecords: [], storyRecords: [], relationshipRecords: [], storyState: [],
  };
  await mkdir(join(root, '正文'));
  await mkdir(join(root, '.writing', 'work'), { recursive: true });
  await writeFile(join(root, chapter.file), chapterText, { encoding: 'utf8', flag: 'wx' });
  await writeFile(join(root, '.writing', 'project.json'), json(index), 'utf8');
  const backend = createNodeLocalBackend({ root });
  const ctx = { workspace: backend.workspace, sessionId: 'source-session' };
  const author = {
    async choosePredecessor() { throw new Error('来源夹具不代选'); },
    async confirmAdoption() { throw new Error('来源夹具不采用'); },
  };
  const service = new WritingService({ author, clock: backend.clock, ids: backend.ids, hasher: backend.hasher }, { stageTrialOnly: true });
  return { root, index, backend, ctx, service };
}

function registerTrialPanel(host) {
  host.services.set('sessionProjections', { register() { return () => undefined; } });
}

function makeHost(t, root, { forPreview = false } = {}) {
  const host = createFakeDshHost({ root });
  t.after(() => host.dispose());
  if (forPreview) registerTrialPanel(host);
  apply(host.ctx, { stageTrialOnly: true });
  return host;
}

function toolCaller(host, root, sessionId = 'caller-session') {
  const exec = host.exec({ id: sessionId, session: { id: sessionId, header: { cwd: root } } });
  return (name, args = {}) => {
    const definition = host.registered.get(name);
    assert.ok(definition, `缺少工具 ${name}`);
    return definition.execute(args, exec);
  };
}

async function createPreviewTask(project, call, text, previewCount = 1) {
  const begun = await call('writing_begin', {});
  assert.equal(begun.ok, true, JSON.stringify(begun));
  const draft = await call('writing_draft', { continuationId: begun.continuationId, text });
  assert.equal(draft.ok, true, JSON.stringify(draft));
  const reviewed = await call('writing_review', {
    continuationId: begun.continuationId, draftId: draft.draftId, verdict: 'pass', summary: '同版通过。', findings: [],
  });
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  const previewIds = [];
  for (let i = 0; i < previewCount; i += 1) {
    const shown = await call('writing_preview', { continuationId: begun.continuationId, draftId: draft.draftId });
    assert.equal(shown.ok, true, JSON.stringify(shown));
    previewIds.push(shown.previewId);
  }
  const work = JSON.parse(await readFile(join(project.root, '.writing', 'work', `${begun.continuationId}.json`), 'utf8'));
  return { continuationId: begun.continuationId, draftId: draft.draftId, reviewId: reviewed.reviewId, previewIds, work };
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

function excerptOf(text) {
  const normalized = text.replace(/\s+/gu, ' ').trim();
  const chars = [...normalized];
  return chars.length > 48 ? `${chars.slice(0, 48).join('')}…` : normalized;
}

function labelOf(project, work, preview, draftText) {
  return `《${project.index.title}》· ${work.continuation.branchTitle} · 接《${work.continuation.predecessor.title}》第${String(work.continuation.predecessor.order)}章 · ${preview.deliveredAt} · “${excerptOf(draftText)}”`;
}

function chooseTargetLabel(options, work, preview, draftText, project) {
  const base = labelOf(project, work, preview, draftText);
  const exact = options.find(option => option.label === base);
  if (exact !== undefined) return exact.label;
  const distinguished = options.find(option => option.label.startsWith(base) && option.label.includes(preview.previewId));
  assert.ok(distinguished, JSON.stringify(options));
  return distinguished.label;
}

function selectAnswer(host, project, work, preview, draftText, { after } = {}) {
  host.answerQueue.push(async request => {
    assert.equal(request.questions.length, 1);
    assert.equal(request.questions[0].id, 'trial-preview-source');
    const options = request.questions[0].options;
    const label = chooseTargetLabel(options, work, preview, draftText, project);
    if (after !== undefined) await after();
    return { selected: [label] };
  });
}

async function callSource(host, root, sessionId, args = {}) {
  const call = toolCaller(host, root, sessionId);
  return call('writing_trial_source', args);
}

function textOf(renderResult) {
  return renderResult.map(block => block.text ?? '').join('\n');
}

test('0.2.37 同文同名 draft/重复预览与 B 不同来路：冷启动选源保留原卡与版本身份', async t => {
  const project = await projectOf(t);
  const sourceHost = makeHost(t, project.root, { forPreview: true });
  const sourceCall = toolCaller(sourceHost, project.root, 'source-session');
  const sameText = '同文续章：周安扶着门板。\n';
  const A = await createPreviewTask(project, sourceCall, sameText, 2);
  const B = await createPreviewTask(project, sourceCall, sameText, 1);
  assert.equal(sourceHost.asks.length, 0, '没有主动请求选版时不能弹窗');

  const A1 = A.work.previews.find(item => item.previewId === A.previewIds[0]);
  const A2 = A.work.previews.find(item => item.previewId === A.previewIds[1]);
  const B1 = B.work.previews.find(item => item.previewId === B.previewIds[0]);
  assert.ok(A1.trialSource && A2.trialSource && B1.trialSource);
  assert.equal(A1.trialSource.previewId, A.previewIds[0]);
  assert.equal(A2.trialSource.previewId, A.previewIds[1]);
  assert.equal(A1.trialSource.versionId, A2.trialSource.versionId, '重复预览同一稿同一审核不能产生第二个版本身份');
  assert.notEqual(A1.trialSource.versionId, B1.trialSource.versionId, '不同任务即使同文同名 draft 也不能合并');
  assert.equal(A1.trialSource.draftId, B1.trialSource.draftId);
  assert.equal(A1.trialSource.draftTextSha256, B1.trialSource.draftTextSha256);
  assert.equal(A1.trialSource.versionId.includes(A1.trialSource.draftTextSha256), true);
  assert.notEqual(A1.trialSource.versionId, A1.trialSource.draftTextSha256);
  assert.equal(A1.trialSource.sourceContinuationId, A.continuationId);
  assert.equal(B1.trialSource.sourceContinuationId, B.continuationId);
  assert.equal(A1.trialSource.reviewId, A2.trialSource.reviewId);
  assert.equal(A1.trialSource.versionId, A2.trialSource.versionId);

  const before = await snapshot(project.root);
  const coldHost = makeHost(t, project.root);
  assert.equal(coldHost.registered.has('writing_trial_source'), true);
  const selected = async (previewId, orderId) => {
    const work = orderId === 'A' ? A.work : B.work;
    const preview = work.previews.find(item => item.previewId === previewId);
    selectAnswer(coldHost, project, work, preview, sameText);
    const result = await callSource(coldHost, project.root, 'cold-session');
    assert.equal(result.ok, true, JSON.stringify(result));
    return result;
  };
  const a1 = await selected(A.previewIds[0], 'A');
  const a2 = await selected(A.previewIds[1], 'A');
  const b1 = await selected(B.previewIds[0], 'B');
  assert.equal(a1.text, sameText);
  assert.equal(a2.text, sameText);
  assert.equal(b1.text, sameText);
  assert.equal(a1.textSha256, digest(sameText));
  assert.equal(a2.textSha256, digest(sameText));
  assert.equal(b1.textSha256, digest(sameText));
  assert.equal(a1.source.versionId, a2.source.versionId);
  assert.notEqual(a1.source.versionId, b1.source.versionId);
  assert.equal(a1.source.previewId, A.previewIds[0]);
  assert.equal(a2.source.previewId, A.previewIds[1]);
  assert.equal(b1.source.previewId, B.previewIds[0]);
  for (const result of [a1, a2, b1]) {
    assert.equal(result.readOnly, true);
    assert.equal(result.textReadable, true);
    assert.equal(result.experiencesReady, false);
    assert.equal(result.experiencesStatus, 'not_implemented');
    assert.equal(result.newContinuationCreated, false);
    assert.equal(result.newPreviewCreated, false);
    assert.equal(result.formalStateWritten, false);
    assert.ok(textOf(coldHost.registered.get('writing_trial_source').output.render({}, result)).includes(result.text));
    assert.ok(textOf(coldHost.registered.get('writing_trial_source').output.render({}, result)).includes('逐人经历已具备：否'));
  }
  assert.deepEqual(await snapshot(project.root), before, '选源预检不得修改正文、索引、work 或其它文件');
  assert.equal(coldHost.asks.length, 3);
});

test('0.2.37 无选择、取消、缺宿主、多选冲突与模型代选参数都明确停止', async t => {
  const project = await projectOf(t);
  const sourceHost = makeHost(t, project.root, { forPreview: true });
  const sourceCall = toolCaller(sourceHost, project.root);
  const source = await createPreviewTask(project, sourceCall, '预检拒绝对照。\n', 2);
  const preview = source.work.previews.find(item => item.previewId === source.previewIds[0]);
  const host = makeHost(t, project.root);
  const tool = host.registered.get('writing_trial_source');
  assert.ok(tool);

  host.answerQueue.push({ selected: [] });
  let result = await callSource(host, project.root, 'none-session');
  assert.equal(result.ok, false);
  assert.equal(result.code, 'stage_trial_source_declined');

  const cancelLabel = host.asks.at(-1).questions[0].options.find(option => option.label === TRIAL_PREVIEW_CANCEL_LABEL)?.label;
  assert.ok(cancelLabel);
  host.answerQueue.push({ selected: [cancelLabel] });
  result = await callSource(host, project.root, 'cancel-session');
  assert.equal(result.ok, false);
  assert.equal(result.code, 'stage_trial_source_declined');

  const labels = host.asks.at(-1).questions[0].options.map(option => option.label).filter(label => label !== TRIAL_PREVIEW_CANCEL_LABEL);
  host.answerQueue.push({ selected: labels.slice(0, 2) });
  result = await callSource(host, project.root, 'multiple-session');
  assert.equal(result.ok, false);
  assert.equal(result.code, 'stage_trial_source_declined');

  await assert.rejects(() => tool.execute({ previewId: preview.previewId }, host.exec({
    id: 'model-choice-session', session: { id: 'model-choice-session', header: { cwd: project.root } },
  })), /不能指定|作者问/u);

  const asksBefore = host.asks.length;
  host.services.delete('userQuestions');
  result = await callSource(host, project.root, 'no-host-session');
  assert.equal(result.ok, false);
  assert.equal(result.code, 'stage_trial_source_host_unavailable');
  assert.equal(host.asks.length, asksBefore, '缺宿主渠道不能产生替代选项');
});

test('0.2.37 问答返回后源稿变化：预检拒绝，不按旧候选交出正文', async t => {
  const project = await projectOf(t);
  const sourceHost = makeHost(t, project.root, { forPreview: true });
  const sourceCall = toolCaller(sourceHost, project.root);
  const text = '选后换稿前的正文。\n';
  const source = await createPreviewTask(project, sourceCall, text, 1);
  const preview = source.work.previews.find(item => item.previewId === source.previewIds[0]);
  const host = makeHost(t, project.root);
  const workPath = join(project.root, '.writing', 'work', `${source.continuationId}.json`);
  selectAnswer(host, project, source.work, preview, text, {
    async after() {
      const raw = JSON.parse(await readFile(workPath, 'utf8'));
      raw.drafts[0].text = '选后已经换掉的正文。\n';
      await writeFile(workPath, json(raw), 'utf8');
    },
  });
  const result = await callSource(host, project.root, 'changed-session');
  assert.equal(result.ok, false);
  assert.equal(result.code, 'stage_trial_source_stale');
  assert.equal(JSON.stringify(result).includes('选后已经换掉的正文'), false);
});

test('0.2.37 旧无标识、普通只读、正式计划卡、阻断复核、失效接点均不成为新试读来源', async t => {
  const project = await projectOf(t);
  const sourceHost = makeHost(t, project.root, { forPreview: true });
  const sourceCall = toolCaller(sourceHost, project.root);
  const normalAuthor = {
    async choosePredecessor() { throw new Error('不代选'); },
    async confirmAdoption() { throw new Error('不采用'); },
  };
  const normal = new WritingService({
    author: normalAuthor, clock: project.backend.clock, ids: project.backend.ids, hasher: project.backend.hasher,
  }, {});
  const createNormalPreview = async (text, plan) => {
    const begun = await normal.begin(project.ctx, {});
    assert.equal(begun.ok, true, JSON.stringify(begun));
    const draft = await normal.freezeDraft(project.ctx, { continuationId: begun.continuationId, text });
    assert.equal(draft.ok, true, JSON.stringify(draft));
    const reviewed = await normal.reviewDraft(project.ctx, {
      continuationId: begun.continuationId, draftId: draft.draftId, verdict: 'pass', summary: '通过。', findings: [],
    });
    assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
    const preview = await normal.previewDraft(project.ctx, {
      continuationId: begun.continuationId, draftId: draft.draftId,
      ...(plan ? { chapterTitle: '新章' } : {}),
    });
    assert.equal(preview.ok, true, JSON.stringify(preview));
    return preview;
  };
  await createNormalPreview('普通无 plan 试读。\n', false);
  await createNormalPreview('正式计划试读。\n', true);
  const host = makeHost(t, project.root);
  const normalResult = await callSource(host, project.root, 'old-session');
  assert.equal(normalResult.ok, false);
  assert.equal(normalResult.code, 'stage_trial_source_none');

  const source = await createPreviewTask(project, sourceCall, '只有这张有标识。\n', 1);
  const sourceWork = JSON.parse(await readFile(join(project.root, '.writing', 'work', `${source.continuationId}.json`), 'utf8'));
  const sourcePreview = sourceWork.previews.find(item => item.previewId === source.previewIds[0]);
  assert.ok(sourcePreview.trialSource);
  // 同版阻断复核后，旧 pass 卡不能再被选。
  const blockedReview = await project.service.reviewDraft(project.ctx, {
    continuationId: source.continuationId, draftId: source.draftId, verdict: 'blocked', summary: '后续阻断。',
    findings: [{ severity: 'blocking', quote: '只有这张有标识。', note: '阻断。' }],
  });
  assert.equal(blockedReview.ok, true, JSON.stringify(blockedReview));
  const blockedResult = await callSource(host, project.root, 'blocked-session');
  assert.equal(blockedResult.ok, false);
  assert.equal(blockedResult.code, 'stage_trial_source_none');
  // 复核恢复为同版通过后，前章正文变化也必须拒绝。
  const passAgain = await project.service.reviewDraft(project.ctx, {
    continuationId: source.continuationId, draftId: source.draftId, verdict: 'pass', summary: '重新通过。', findings: [],
  });
  assert.equal(passAgain.ok, true, JSON.stringify(passAgain));
  await writeFile(join(project.root, chapter.file), '第001章已被改动。\n', 'utf8');
  const staleResult = await callSource(host, project.root, 'stale-session');
  assert.equal(staleResult.ok, false);
  assert.equal(staleResult.code, 'stage_trial_source_none');
});

test('0.2.37 同一任务重复 previewId：无法唯一定位时明确停止而不是猜', async t => {
  const project = await projectOf(t);
  const sourceHost = makeHost(t, project.root, { forPreview: true });
  const sourceCall = toolCaller(sourceHost, project.root);
  const source = await createPreviewTask(project, sourceCall, '重复卡夹具。\n', 1);
  const workPath = join(project.root, '.writing', 'work', `${source.continuationId}.json`);
  const raw = JSON.parse(await readFile(workPath, 'utf8'));
  raw.previews.push({ ...raw.previews[0] });
  await writeFile(workPath, json(raw), 'utf8');
  const host = makeHost(t, project.root);
  const result = await callSource(host, project.root, 'duplicate-session');
  assert.equal(result.ok, false);
  assert.equal(result.code, 'stage_trial_source_choice_conflict');
  assert.equal(host.asks.length, 0);
});

test('0.2.37 A、B 正文不同且 B 更新时，仍能明确选较旧的 A', async t => {
  const project = await projectOf(t);
  const sourceHost = makeHost(t, project.root, { forPreview: true });
  const sourceCall = toolCaller(sourceHost, project.root);
  const A = await createPreviewTask(project, sourceCall, 'A 的正文。\n', 1);
  const B = await createPreviewTask(project, sourceCall, 'B 的正文。\n', 1);
  const aPreview = A.work.previews[0];
  const bPreview = B.work.previews[0];
  assert.notEqual(aPreview.trialSource.versionId, bPreview.trialSource.versionId);
  assert.ok(aPreview.deliveredAt < bPreview.deliveredAt, '夹具中 B 应比 A 晚');
  const cold = makeHost(t, project.root);
  selectAnswer(cold, project, A.work, aPreview, 'A 的正文。\n');
  const result = await callSource(cold, project.root, 'older-session');
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.text, 'A 的正文。\n');
  assert.equal(result.source.previewId, aPreview.previewId);
  assert.equal(result.source.versionId, aPreview.trialSource.versionId);
});

test('0.2.38 取消选源不得误报任务暂停；真实暂停提示仍在', async t => {
  const project = await projectOf(t);
  const host = makeHost(t, project.root, { forPreview: true });
  const call = toolCaller(host, project.root, 'cancel-render-session');
  const task = await createPreviewTask(project, call, '取消渲染对照正文。\n', 1);
  host.answerQueue.push({ selected: [TRIAL_PREVIEW_CANCEL_LABEL] });
  const result = await callSource(host, project.root, 'cancel-render-session');
  assert.equal(result.ok, false);
  assert.equal(result.code, 'stage_trial_source_declined');
  const tool = host.registered.get('writing_trial_source');
  const rendered = textOf(tool.output.render({}, result));
  assert.equal(rendered.includes('任务状态：已暂停'), false, JSON.stringify(rendered));
  assert.match(rendered, /stage_trial_source_declined/u);
  assert.match(rendered, /未选择试读版本|取消/u);
  assert.equal(rendered.includes('取消渲染对照正文'), false, '失败回包不夹带正文');
  const work = JSON.parse(await readFile(join(project.root, '.writing', 'work', `${task.continuationId}.json`), 'utf8'));
  assert.equal(work.continuation.status, 'open');
  const { renderFailure } = await import(pathToFileURL(resolve('dist', 'adapters/desktop/tools.js')).href);
  const paused = renderFailure({
    ok: false, code: 'predecessor_invalidated', message: '前章已变化，请作者重新确认接点。', continuationStatus: 'suspended',
  });
  assert.match(textOf(paused), /任务状态：已暂停/u);
});

test('0.2.37 同名跨项目只选当前作品来源；第二项目不串入', async t => {
  const left = await projectOf(t, { title: '同名当铺', projectId: 'left-project' });
  const right = await projectOf(t, { title: '同名当铺', projectId: 'right-project' });
  const leftHost = makeHost(t, left.root, { forPreview: true });
  const rightHost = makeHost(t, right.root, { forPreview: true });
  const leftTask = await createPreviewTask(left, toolCaller(leftHost, left.root), '左项目正文。\n', 1);
  const rightTask = await createPreviewTask(right, toolCaller(rightHost, right.root), '右项目正文。\n', 1);
  const leftPreview = leftTask.work.previews[0];
  const rightPreview = rightTask.work.previews[0];
  assert.notEqual(leftPreview.trialSource.versionId, rightPreview.trialSource.versionId);
  assert.notEqual(leftPreview.trialSource.projectId, rightPreview.trialSource.projectId);
  selectAnswer(leftHost, left, leftTask.work, leftPreview, '左项目正文。\n');
  const leftResult = await callSource(leftHost, left.root, 'left-cold');
  assert.equal(leftResult.ok, true, JSON.stringify(leftResult));
  assert.equal(leftResult.text, '左项目正文。\n');
  assert.equal(leftResult.source.projectId, 'left-project');
  assert.ok(leftHost.asks.at(-1).questions[0].options.some(option => option.description.includes(leftTask.continuationId)));
  assert.equal(leftHost.asks.at(-1).questions[0].options.some(option => option.description.includes(rightTask.continuationId)), false);
  selectAnswer(rightHost, right, rightTask.work, rightPreview, '右项目正文。\n');
  const rightResult = await callSource(rightHost, right.root, 'right-cold');
  assert.equal(rightResult.ok, true, JSON.stringify(rightResult));
  assert.equal(rightResult.text, '右项目正文。\n');
  assert.equal(rightResult.source.projectId, 'right-project');
});
