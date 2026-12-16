import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { apply } from '../dist/adapters/desktop/plugin.js';
import { createOpeningTrialProjection } from '../dist/adapters/desktop/opening-trial.js';
import { createHash } from 'node:crypto';
import { createFakeDshHost } from './support/fake-dsh-host.mjs';

const openingHash = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
const OPEN = 'writing_opening_trial';
const MATERIAL = 'writing_write_file';
const META = '设定资料.md';
const ASK_SAVE = '保存首章并登记';
const first = '她打开窑门。\r\n\r\n  灰落下来。\n';
const second = '她先拂掉门环上的灰，才拉门。\n';
const third = '木尺磕在牌坊底座上。\n\n周岚拿手压住尺头。  ';
const init = { title: '隔离测试', branches: [{ id: 'main', title: '主线', dir: '正文' }] };
const ref = ({ draftId, revision }) => ({ draftId, revision });

async function fixture(t, { panel = true } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-opening-trial-'));
  const host = createFakeDshHost({ root });
  t.after(() => host.dispose());
  const projections = new Map();
  if (panel) host.services.set('sessionProjections', { register(p) { projections.set(p.key, p); return () => projections.delete(p.key); } });
  await writeFile(join(root, META), '约定：周岚自己上山。\n', 'utf8');
  apply(host.ctx, { openingTrial: true, segmentedWriting: true });
  const exec = host.exec();
  const projection = projections.get('writingOpeningTrial');
  const session = exec.agent.session.id;
  const sessions = new Map();
  const traceOf = id => {
    if (!sessions.has(id)) sessions.set(id, { turn: 1, step: 0, events: [], state: projection?.init({ id }) });
    return sessions.get(id);
  };
  function emit(trace, type, data) {
    const event = { type, seq: trace.events.length, data };
    trace.events.push(event);
    if (projection) trace.state = projection.apply(trace.state, event);
  }
  const call = async (name, args, context = exec) => {
    const definition = host.registered.get(name);
    const trace = traceOf(context.agent.session.id);
    const turn = trace.turn; const step = ++trace.step;
    const callId = `call-${trace.events.length}`;
    emit(trace, 'tool/call', { turn, step, callId, name, arguments: JSON.stringify(args) });
    let result;
    try { result = await definition.execute(args, { ...context, callId }); }
    catch (error) {
      emit(trace, 'tool/result', { turn, step, message: { toolCallId: callId, isError: true } });
      throw error;
    }
    emit(trace, 'tool/result', {
      turn, step, message: { toolCallId: callId, isError: false, content: definition.output.render(args, result) },
      ...(definition.output.presentationMeta ? { meta: definition.output.presentationMeta(args, result) } : {}),
    });
    return result;
  };
  const run = (action, args = {}, context = exec) => call(OPEN, { ...args, action }, context);
  const newTurn = () => {
    const trace = traceOf(session);
    emit(trace, 'turn/end', { turn: trace.turn });
    ++trace.turn; trace.step = 0;
    emit(trace, 'turn/start', { turn: trace.turn });
  };
  const view = (id = session) => projection.wire.view(traceOf(id).state);
  const rows = (turn = traceOf(session).turn, id = session) => view(id).byTurn[String(turn)] ?? [];
  return { root, host, exec, run, call, view, rows, newTurn, events: () => traceOf(session).events };
}

const prepare = (f, text) => f.run('prepare', { chapterTitle: '回窑', text });
const review = (f, draft, args = {}) => f.run('review', { ...ref(draft), verdict: 'pass', summary: '已与这一版的完整原文核对。', findings: [], ...args });
const preview = (f, draft) => f.run('preview', ref(draft));
const save = (f, draft) => f.run('save', { ...ref(draft), projectTitle: '隔离测试' });
const fileAsText = (f, path) => readFile(join(f.root, path), 'utf8');

async function assertUntouched(f) {
  assert.deepEqual(await readdir(f.root), [META]);
  assert.equal(await fileAsText(f, META), '约定：周岚自己上山。\n');
}

test('起草、修、重写：同版交付逐轮固定，旧回读不放行，完全不写盘', async t => {
  const f = await fixture(t);
  assert.deepEqual(f.view().byTurn, {});
  const completed = [];
  for (const text of [first, second, third]) {
    const draft = await prepare(f, text);
    assert.equal(draft.ok, true, JSON.stringify(draft));
    assert.equal(draft.text, text);
    assert.equal(draft.revision, openingHash(text));
    assert.equal((await f.run('read')).text, text);
    assert.deepEqual(f.rows(), []);
    assert.equal((await preview(f, draft)).code, 'opening_review_required');
    assert.equal((await save(f, draft)).code, 'opening_preview_required');
    const last = completed.at(-1);
    if (last) {
      assert.equal((await preview(f, last)).code, 'opening_version_mismatch');
      assert.equal((await review(f, last)).code, 'opening_version_mismatch');
      assert.equal((await save(f, last)).code, 'opening_version_mismatch');
      assert.equal(f.rows(completed.length)[0].text, last.text);
    }
    assert.equal((await review(f, draft, { findings: [{ severity: 'advisory', quote: '别稿原句', note: '不存在' }] })).code, 'opening_review_quote_missing');
    assert.equal((await review(f, draft)).ok, true);
    assert.deepEqual(f.rows(), []);
    const result = await preview(f, draft);
    assert.equal(result.ok, true);
    const { callId, ...visible } = f.rows()[0];
    assert.ok(callId);
    assert.deepEqual(visible, { ...ref(draft), chapterTitle: '回窑', text });
    assert.deepEqual(f.view('unrelated-session').byTurn, {});
    const tool = f.host.registered.get(OPEN);
    assert.ok(!tool.output.render({ action: 'preview' }, result)[0].text.includes(text), '有桌面投影时，不把正文再送给模型抄');
    assert.equal((await f.run('preview', { ...ref(draft), revision: 'sha256:bad' })).code, 'opening_version_mismatch');
    await assertUntouched(f);
    completed.push(draft);
    f.newTurn();
  }
  assert.deepEqual([1, 2, 3].map(turn => f.rows(turn)[0].text), [first, second, third]);
  const before = f.view();
  f.host.answerQueue.push({ selected: ['取消'] });
  assert.equal((await save(f, completed.at(-1))).code, 'unregistered_write_declined');
  assert.strictEqual(f.view(), before);
  assert.deepEqual(f.rows(4), []);
  await assertUntouched(f);
  assert.equal(f.host.asks.length, 1);

  // Replay using a fresh projection and serialized native events, independently of the draft store.
  const projection = createOpeningTrialProjection();
  const events = JSON.parse(JSON.stringify(f.events()));
  const fold = log => log.reduce(projection.apply, projection.init());
  const cold = fold(events);
  assert.deepEqual(projection.wire.view(cold), before);
  const cut = events.findIndex(event => event.type === 'turn/start');
  const checkpoint = projection.stateSchema.parse(JSON.parse(JSON.stringify(fold(events.slice(0, cut)))));
  assert.deepEqual(projection.wire.view(events.slice(cut).reduce(projection.apply, checkpoint)), before);
});

test('没有投影服务时工具原样返回正文，不伪称能由卡片展示；阻断版不交稿', async t => {
  const f = await fixture(t, { panel: false });
  const draft = await prepare(f, first);
  const issue = { severity: 'blocking', quote: '灰落下来。', note: '问题未处理' };
  assert.equal((await review(f, draft, { findings: [issue] })).code, 'opening_review_conflict');
  assert.equal((await review(f, draft, { verdict: 'blocked', findings: [issue] })).ok, true);
  assert.equal((await preview(f, draft)).code, 'opening_review_required');
  const newer = await prepare(f, second);
  await review(f, newer);
  const result = await preview(f, newer);
  assert.equal(result.text, second);
  assert.ok(f.host.registered.get(OPEN).output.render({}, result)[0].text.endsWith(second));
  await assertUntouched(f);
});

test('未进入试稿前的素材写入、改、删、登记均由 Host 拒绝未经作者确认的动作', async t => {
  const f = await fixture(t);
  f.host.answerQueue.push({ selected: ['取消'] });
  assert.equal((await f.call(MATERIAL, { path: '素材/首章重写工作稿.md', text: first })).code, 'unregistered_write_declined');
  f.host.answerQueue.push({ custom: '确认修改文件' });
  assert.equal((await f.call(MATERIAL, { path: '素材/首章重写工作稿.md', text: first, confirmed: true })).code, 'unregistered_write_declined');
  f.host.answerQueue.push({ selected: ['取消'] });
  assert.equal((await f.call('writing_edit_file', { path: META, oldString: '上山', newString: '下山' })).code, 'unregistered_write_declined');
  f.host.answerQueue.push({ selected: ['取消'] });
  assert.equal((await f.call('writing_delete_file', { path: META })).code, 'unregistered_write_declined');
  await assertUntouched(f);
  await mkdir(join(f.root, '正文'));
  f.host.answerQueue.push({ selected: ['取消'] });
  assert.equal((await f.call('writing_project_init', init)).code, 'unregistered_write_declined');
  assert.deepEqual((await readdir(f.root)).sort(), [META, '正文'].sort());
  f.host.services.delete('userQuestions');
  assert.equal((await f.call(MATERIAL, { path: '另一个名字.md', text: first })).code, 'unregistered_write_unavailable');
  assert.equal((await f.call('writing_project_init', init)).code, 'unregistered_write_unavailable');
  assert.deepEqual(await readdir(join(f.root, '正文')), []);
});

test('已回读且已展示才可请作者保存；拒绝无写入，确认写原字节并登记 v4，续章能接', async t => {
  const f = await fixture(t);
  const draft = await prepare(f, first);
  await review(f, draft);
  assert.equal((await save(f, draft)).code, 'opening_preview_required');
  assert.equal(f.host.asks.length, 0);
  await preview(f, draft);
  f.newTurn();
  f.host.answerQueue.push(request => {
    assert.match(request.questions[0].detail, /刚才展示的首章版本/u);
    assert.ok(request.questions[0].detail.includes(draft.revision));
    return { selected: ['取消'] };
  });
  assert.equal((await save(f, draft)).code, 'unregistered_write_declined');
  await assertUntouched(f);
  f.host.answerQueue.push(async () => {
    // A concurrent rewrite cannot replace the confirmed version during the author question.
    assert.equal((await prepare(f, second)).code, 'opening_busy');
    await assertUntouched(f);
    return { selected: [ASK_SAVE] };
  });
  f.newTurn();
  const saved = await save(f, draft);
  assert.deepEqual(f.rows(2), []);
  assert.deepEqual(f.rows(3), []);
  assert.equal(f.rows(1)[0].text, first);
  assert.equal(saved.ok, true, JSON.stringify(saved));
  assert.equal(await fileAsText(f, saved.path), first);
  const index = JSON.parse(await fileAsText(f, saved.indexPath));
  assert.equal(index.version, 4);
  assert.deepEqual(index.chapters.map(({ title, order, revisionId, origin }) => ({ title, order, revisionId, origin })),
    [{ title: '回窑', order: 1, revisionId: openingHash(first.replace(/\r\n/gu, '\n')), origin: 'existing' }]);
  assert.deepEqual(index.storyRecords, []);
  assert.deepEqual(index.knowledgeRecords, []);
  assert.deepEqual(index.relationshipRecords, []);
  assert.deepEqual(await readdir(join(f.root, '.writing')), ['project.json']);
  assert.equal((await save(f, draft)).code, 'opening_already_registered');
  const next = await f.call('writing_begin', {});
  assert.equal(next.ok, true, JSON.stringify(next));
  assert.equal(next.predecessor.title, '回窑');
  assert.equal((await f.call(MATERIAL, { path: saved.path, text: '覆盖' })).code, 'formal_path_protected');
  assert.equal(f.host.asks.length, 2);
});

test('作者可单独确认保存设定或登记已有原稿；同次问答不能授权其他版本', async t => {
  const f = await fixture(t);
  f.host.answerQueue.push({ selected: ['确认修改文件'] });
  assert.equal((await f.call(MATERIAL, { path: '人物.md', text: '一份资料。' })).ok, true);
  assert.equal(await fileAsText(f, '人物.md'), '一份资料。');
  await mkdir(join(f.root, '正文'));
  const file = join(f.root, '正文', '已有原稿.md');
  await writeFile(file, '原版。');
  f.host.answerQueue.push(async () => { await writeFile(file, '新版本。'); return { selected: ['确认登记'] }; });
  assert.equal((await f.call('writing_project_init', init)).code, 'file_conflict');
  await assert.rejects(fileAsText(f, '.writing/project.json'), { code: 'ENOENT' });
  f.host.answerQueue.push({ selected: ['确认登记'] });
  assert.equal((await f.call('writing_project_init', init)).ok, true);
  assert.equal(await readFile(file, 'utf8'), '新版本。');
});

test('确认窗口里出现同名正文时拒绝，不覆盖文件也不登记', async t => {
  const f = await fixture(t);
  const draft = await prepare(f, first);
  await review(f, draft);
  await preview(f, draft);
  f.host.answerQueue.push(async () => {
    await mkdir(join(f.root, '正文'));
    await writeFile(join(f.root, '正文', '第001章-回窑.md'), '外部新增。');
    return { selected: [ASK_SAVE] };
  });
  assert.equal((await save(f, draft)).code, 'chapter_file_conflict');
  assert.equal(await fileAsText(f, '正文/第001章-回窑.md'), '外部新增。');
  await assert.rejects(fileAsText(f, '.writing/project.json'), { code: 'ENOENT' });
});

test('首章试稿只在自己的会话和作品目录可用', async t => {
  const f = await fixture(t);
  const draft = await prepare(f, first);
  await mkdir(join(f.root, '另一个项目'));
  const otherSession = f.host.exec({ id: 'other', session: { id: 'other', header: { cwd: f.root } } });
  assert.equal((await f.run('review', { ...ref(draft), verdict: 'pass', summary: '别的会话' }, otherSession)).code, 'opening_version_mismatch');
  assert.equal((await f.run('preview', { ...ref(draft), projectDir: '另一个项目' })).code, 'opening_version_mismatch');
  assert.equal((await f.run('prepare', { projectDir: '../外面', text: first, chapterTitle: '回窑' })).code, 'invalid_project_dir');
  assert.deepEqual(await readdir(join(f.root, '另一个项目')), []);
});

test('旧会话误走分段被拒，随后尝试把首章落到素材仍不得写盘', async t => {
  const f = await fixture(t);
  await assert.rejects(f.call('writing_segments', { action: 'read', continuationId: '' }), /continuationId/u);
  f.host.answerQueue.push({ selected: ['取消'] });
  assert.equal((await f.call(MATERIAL, { path: '素材/首章重写工作稿.md', text: third })).code, 'unregistered_write_declined');
  const draft = await prepare(f, third);
  await review(f, draft);
  assert.equal((await preview(f, draft)).ok, true);
  assert.equal(f.rows()[0].text, third);
  await assertUntouched(f);
});

test('首章已写而索引写入失败：只撤回本工具创建的文件，不报告已登记', async t => {
  const f = await fixture(t);
  const draft = await prepare(f, first);
  await review(f, draft);
  await preview(f, draft);
  const workspaceFs = f.host.services.get('fs');
  const writeOriginal = workspaceFs.writeText.bind(workspaceFs);
  workspaceFs.writeText = async (target, ...args) => {
    if (target.targetKey.endsWith(join('.writing', 'project.json'))) throw new Error('模拟索引写入失败');
    return writeOriginal(target, ...args);
  };
  f.host.answerQueue.push({ selected: [ASK_SAVE] });
  assert.equal((await save(f, draft)).code, 'opening_registration_failed');
  assert.deepEqual(await readdir(join(f.root, '正文')), []);
  await assert.rejects(fileAsText(f, '.writing/project.json'), { code: 'ENOENT' });
  assert.equal(await fileAsText(f, META), '约定：周岚自己上山。\n');
  assert.equal(f.rows()[0].text, first);
});

test('预览投影只接相同调用的真实成功回执；重放不会重复展示', () => {
  const p = createOpeningTrialProjection();
  const draft = { draftId: 'opening-evidence', revision: openingHash(first), chapterTitle: '回窑', text: first };
  const meta = { kind: 'writing-opening-preview-v1', ...draft };
  const call = (action, callId = 'native-call') => ({ type: 'tool/call', data: {
    name: OPEN, callId, turn: 3, step: 5, arguments: JSON.stringify({ action, ...ref(draft), text: '不能从请求拿正文' }),
  } });
  const result = (extra = {}, message = {}) => ({ type: 'tool/result', data: {
    turn: 3, step: 5, meta, message: { toolCallId: 'native-call', isError: false, ...message }, ...extra,
  } });
  const empty = p.init();
  for (const [before, after] of [
    [null, result()],
    [call('save'), result()],
    [call('prepare'), result()],
    [call('preview'), result({}, { isError: true })],
    [call('preview'), result({}, { toolCallId: 'different' })],
    [call('preview'), result({ turn: 4 })],
    [call('preview'), result({ step: 6 })],
    [call('preview'), result({ meta: null })],
    [call('preview'), result({ meta: { ...meta, draftId: 'another-draft' } })],
    [call('preview'), result({ meta: { ...meta, text: second } })],
  ]) {
    const state = [before, after].filter(Boolean).reduce(p.apply, empty);
    assert.strictEqual(p.wire.view(state), p.wire.view(empty));
  }
  const uncommitted = p.apply(empty, call('preview'));
  assert.strictEqual(p.wire.view(uncommitted), p.wire.view(empty));
  assert.strictEqual(p.wire.view(p.apply(p.apply(uncommitted, { type: 'turn/end' }), result())), p.wire.view(empty));
  const published = p.apply(uncommitted, result());
  assert.deepEqual(p.wire.view(published).byTurn[3], [{ callId: 'native-call', ...draft }]);
  assert.strictEqual(p.apply(published, result()), published);
  const retry = p.apply(p.apply(published, call('preview', 'retry')), result({}, { toolCallId: 'retry' }));
  assert.strictEqual(p.wire.view(retry), p.wire.view(published));
});

test('对白行摘只随同版 prepare 和 read 的正文块之后投送，修正后不串稿，不改正文与展示',async t=>{
  const f=await fixture(t);
  const line='“先把船还了，再送他过去。”';
  const text=line+'\r\n\r\n  轮到渡船时，天黑了。\r\n';
  const tool=f.host.registered.get(OPEN);
  const d=await prepare(f,text);
  const read=await f.run('read');
  for(const result of [d,read]) {
    const blocks=tool.output.render({},result);
    assert.equal(blocks.length,2);
    assert.ok(blocks[0].text.endsWith('===== 首章试稿开始 =====\n'+text+'\n===== 首章试稿结束 ====='));
    assert.equal(JSON.parse(blocks[1].text.split('\n').at(-1))[0].quote,line);
    assert.equal(result.revision,openingHash(text));assert.equal(result.text,text);
    assert.ok(!JSON.stringify(result).includes('同版对白行摘'));
  }
  const reviewed=await review(f,d); const shown=await preview(f,d);
  for(const result of [reviewed,shown]) assert.ok(!JSON.stringify(tool.output.render({},result)).includes('同版对白行摘'));
  assert.equal(f.rows()[0].text,text);
  const next=await prepare(f,second);
  const again=await f.run('read');
  for(const result of [next,again]) {const blocks=tool.output.render({},result);assert.equal(blocks.length,1);assert.ok(!blocks[0].text.includes(line));}
  const stale=await preview(f,d);assert.equal(stale.ok,false);
  assert.ok(!JSON.stringify(tool.output.render({},stale)).includes('同版对白行摘'));
  await assertUntouched(f);
});

test('首章复审：预期版本不符不得替换；附错全文不得记录、展示或进入授权', async t=>{
  const f=await fixture(t);
  const original=await f.run('prepare',{text:first,chapterTitle:'回窑',revision:openingHash(first)});
  assert.equal(original.ok,true);
  const stale=await f.run('prepare',{text:second,chapterTitle:'回窑',revision:original.revision});
  assert.equal(stale.code,'opening_source_mismatch');assert.equal((await f.run('read')).text,first);
  for (const wrong of [first+' ',first.replaceAll('\r\n','\n'),second,' ']) {
    assert.equal((await review(f,original,{text:wrong})).code,'opening_delivery_mismatch');
  }
  assert.equal((await preview(f,original)).code,'opening_review_required');
  assert.equal((await review(f,original,{text:first})).ok,true);
  assert.equal((await f.run('preview',{...ref(original),text:second})).code,'opening_delivery_mismatch');
  assert.deepEqual(f.rows(),[]);
  assert.equal((await f.run('preview',{...ref(original),text:first})).text,first);
  assert.equal((await f.run('save',{...ref(original),projectTitle:'测试',text:second})).code,'opening_delivery_mismatch');
  assert.equal(f.host.asks.length,0);assert.equal(f.rows().length,1);assert.equal(f.rows()[0].text,first);await assertUntouched(f);
});

test('严格工具空占位仍兼容；合入即换稿、按新全文重审，不能借原句或旧审核结论',async t=>{
  const f=await fixture(t);const a=await f.run('prepare',{chapterTitle:'回窑',text:first,revision:''});
  assert.equal((await review(f,a,{text:''})).ok,true);assert.equal((await f.run('preview',{...ref(a),text:''})).text,first);
  f.newTurn();const b=await prepare(f,second);
  assert.equal((await preview(f,a)).code,'opening_version_mismatch');assert.equal((await preview(f,b)).code,'opening_review_required');
  assert.equal((await review(f,b,{findings:[{severity:'advisory',quote:first,note:'旧版引文'}]})).code,'opening_review_quote_missing');
  assert.equal((await review(f,b,{text:second})).ok,true);assert.equal((await preview(f,b)).text,second);
  assert.equal(f.rows(1)[0].text,first);assert.equal(f.rows(2)[0].text,second);await assertUntouched(f);
});
