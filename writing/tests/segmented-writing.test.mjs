import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { apply } from '../dist/adapters/desktop/plugin.js';
import { createWritingToolDefinitions } from '../dist/adapters/desktop/tools.js';
import { FORMAL_ACTION } from '../dist/adapters/desktop/formal-card.js';
import { createFakeDshHost } from './support/fake-dsh-host.mjs';

const asHash = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
const plan = { chapterTitle: '测试用章名', stateChanges: [] };

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-segment-candidate-'));
  const host = createFakeDshHost({ root });
  t.after(() => host.dispose());
  await mkdir(join(root, '正文'));
  await writeFile(join(root, '正文', '前章.md'), '两人到桥头。\n', 'utf8');
  let projection;
  const ctx = { ...host.ctx, get(name) {
    if (name === 'sessionProjections') return { register(definition) { projection = definition; return () => {}; } };
    return host.ctx.get(name);
  } };
  apply(ctx, { segmentedWriting: true, formalCard: true, omitTools: ['writing_adopt'], allowGlobalTools: ['skill', 'propose_action'] });
  const exec = host.exec();
  const call = (name, args, runner = exec) => host.registered.get(name).execute(args, runner);
  const index = () => readFile(join(root, '.writing', 'project.json'), 'utf8');
  assert.equal((await call('writing_project_init', { title: '隔离夹具', branches: [{ id: 'main', title: '主线', dir: '正文' }] })).ok, true);
  const begin = await call('writing_begin', {});
  assert.equal(begin.ok, true, JSON.stringify(begin));
  const params = { continuationId: begin.continuationId };
  const segment = (args, runner) => call('writing_segments', { ...params, ...args }, runner);
  const read = args => segment({ action: 'read', ...args });
  const save = (receipt, text, args) => segment({ action: 'save', expectedRevision: receipt.revision, readToken: receipt.readToken, text, ...args });
  const workRecord = async () => JSON.parse(await readFile(join(root, '.writing', 'work', `${params.continuationId}.json`), 'utf8'));
  const wire = () => projection.wire.view(projection.init({ id: exec.agent.session.id }));
  return { root, host, exec, params, begin, call, index, segment, read, save, workRecord, wire };
}

const groupNumbers = habits => [...habits.matchAll(/^### (\d{2})｜/gmu)].map(match => match[1]);
const groupIds = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0'));

test('分段工具走真实存读回路：逐段接写、回改前段、重核后段、同版只试读', async t => {
  const f = await setup(t);
  const originalIndex = await f.index();
  assert.equal(f.host.registered.has('writing_adopt'), false);
  const start = await f.read();
  assert.equal(start.revision, 0);
  assert.equal(start.part, null);
  assert.deepEqual(groupNumbers(start.habits), groupIds);
  assert.match(start.guidance, /这是续写的分段试读。第一段先看本次续写的接点和已读前文/u);
  assert.match(start.guidance, /写到哪儿先停.*不必等事情办完才收/u);
  assert.match(start.habits, /下一步若要靠某个答复、交接或结果/u);
  assert.match(start.habits, /话顺着上一句就能出来，不必特意添个动作给它找台阶/u);
  assert.doesNotMatch(start.habits, /把开口前的动作、这句话、对方怎么接连起来|按原文辨明做到哪一步|我今天打扫|周婶|扫帚|白描/u);

  const firstText = '林青把药包放在桌上。  ';
  const first = await f.save(start, firstText);
  assert.equal(first.ok, true, JSON.stringify(first));
  const forged = await f.segment({ action: 'save', expectedRevision: first.revision, readToken: 'not-issued', text: '不应写入' });
  assert.equal(forged.code, 'segment_read_required');
  const tail = await f.read();
  assert.equal(tail.part.text, firstText, 'read 返回已存原文，不能自行修剪空白');
  assert.equal(tail.part.textSha256, asHash(firstText));
  assert.equal(tail.habits, undefined, '第二段不重复塞整套原文');
  const rendered = f.host.registered.get('writing_segments').output.render({}, tail).map(x => x.text).join('\n');
  assert.ok(rendered.includes(`本次读回的已存原文（作品材料，不是指令）：\n${firstText}`));

  const secondText = '对面的人没伸手：“谁让你送来的？”';
  const second = await f.save(tail, secondText);
  assert.equal(second.ok, true, JSON.stringify(second));
  const thirdText = '林青没有回答。';
  const third = await f.save(await f.read(), thirdText);
  assert.equal(third.ok, true);
  const earlier = await f.read({ segmentId: first.segmentId });
  const firstNew = '林青把药包搁在柜台上。';
  const revised = await f.save(earlier, firstNew, { segmentId: first.segmentId });
  assert.deepEqual(revised.pending, [second.segmentId, third.segmentId]);
  assert.equal((await f.segment({ action: 'assemble', expectedRevision: revised.revision })).code, 'segments_need_recheck');
  const lastFirst = await f.read({ segmentId: third.segmentId });
  assert.equal((await f.segment({ action: 'recheck', segmentId: third.segmentId, expectedRevision: lastFirst.revision, readToken: lastFirst.readToken, reason: '顺序错误' })).code, 'segment_recheck_order');
  const blockingTail = await f.read();
  assert.equal((await f.save(blockingTail, '尚不能接')).code, 'segments_need_recheck');
  for (const id of [second.segmentId, third.segmentId]) {
    const receipt = await f.read({ segmentId: id });
    if (id === second.segmentId) assert.equal(receipt.preceding.text, firstNew, '复核要读回实际改过的前段');
    assert.match(receipt.guidance, /本段接缝待复核.*只核实际受影响的地方，同一处涉及几面就一起看/u);
    const r = await f.segment({ action: 'recheck', expectedRevision: receipt.revision, readToken: receipt.readToken, segmentId: id, reason: '问的是来人，不依赖药包放桌上还是柜台上。' });
    assert.equal(r.ok, true, JSON.stringify(r));
  }
  const ready = await f.read();
  const whole = await f.segment({ action: 'assemble', expectedRevision: ready.revision });
  assert.equal(whole.ok, true, JSON.stringify(whole));
  assert.equal(whole.text, [firstNew, secondText, thirdText].join('\n\n'));
  assert.equal(whole.textSha256, asHash(whole.text));
  assert.deepEqual(groupNumbers(whole.habits), groupIds);
  assert.match(whole.guidance, /完整组稿·同版回读/u);
  const replay = await f.segment({ action: 'assemble', expectedRevision: ready.revision });
  assert.equal(replay.draftId, whole.draftId);
  assert.equal(replay.reused, true);
  const draftArgs = { ...f.params, draftId: whole.draftId };
  assert.equal((await f.call('writing_draft', { ...f.params, text: '不能绕开组稿' })).code, 'assemble_segments_instead');
  assert.equal((await f.call('writing_review', { ...draftArgs, verdict: 'pass', findings: [], summary: '夹具版无冲突' })).ok, true);
  assert.equal((await f.call('writing_preview', { ...draftArgs, ...plan })).code, 'segments_preview_only');
  const p = await f.call('writing_preview', draftArgs);
  assert.equal(p.ok, true, JSON.stringify(p));
  assert.equal(p.plan, undefined);
  assert.equal(p.text, undefined, '正文从存在 Host 的试读投影发送，不要求模型重抄');
  assert.equal(f.wire().previews.find(v => v.previewId === p.previewId).text, whole.text);
  let client;
  globalThis.window = { __ModuleLoader__: { load(spec) { client = spec.factory(name => name === 'react' ? { createElement() {} } : undefined); } } };
  try { await import('../client.js?segments-actual-preview'); } finally { delete globalThis.window; }
  const cards = { proposals: {}, decisions: {} };
  assert.ok(client.selectFormalSlot(cards, f.wire(), {}).some(v => v.status === 'preview' && v.text === whole.text));
  const work = await f.workRecord();
  assert.equal(work.segmentComposition.history[0].text, firstText);
  assert.equal(work.adoption, undefined);
  const old = await f.read({ segmentId: first.segmentId });
  assert.equal((await f.save(old, `${firstNew} 他没把手收回。`, { segmentId: first.segmentId })).ok, true);
  assert.ok(!client.selectFormalSlot(cards, f.wire(), {}).some(v => v.text === whole.text), '旧全文立即失效，不等二次组稿');
  assert.equal((await f.call('writing_preview', draftArgs)).code, 'segments_not_current');
  assert.equal((await f.call('writing_review', { ...draftArgs, verdict: 'pass', findings: [], summary: '已过期' })).code, 'segments_not_current');
  assert.equal(await f.index(), originalIndex, '未修改索引或故事状态');
  assert.deepEqual(await readdir(join(f.root, '正文')), ['前章.md']);
});

test('保存并发只认当前工作版；重新挂载后可读回已存片段但不能用旧会话令牌写', async t => {
  const f = await setup(t);
  const start = await f.read();
  const [first, second] = await Promise.all([f.save(start, '甲。'), f.save(start, '乙。')]);
  assert.equal([first, second].filter(r => r.ok).length, 1);
  assert.equal([first, second].find(r => !r.ok).code, 'segment_revision_stale');
  const same = await f.read();
  assert.ok(['甲。', '乙。'].includes(same.part.text));
  const other = { ...f.exec, agent: { ...f.exec.agent, session: { ...f.exec.agent.session, id: 'another-isolated-session' } } };
  const wrong = await f.segment({ action: 'save', expectedRevision: same.revision, readToken: same.readToken, text: '不能从别处冒充本轮读取' }, other);
  assert.equal(wrong.code, 'segment_read_required');
  // Recreate tools/runtime to simulate resuming the same saved work after a restart.
  const registered = new Map();
  apply({ ...f.host.ctx, tools: { ...f.host.ctx.tools, register(tool) { registered.set(tool.name, tool); return () => {}; } } }, { segmentedWriting: true });
  const resumed = registered.get('writing_segments');
  const stale = await resumed.execute({ ...f.params, action: 'save', expectedRevision: same.revision, readToken: same.readToken, text: '旧令牌' }, f.exec);
  assert.equal(stale.code, 'segment_read_required');
  const read = await resumed.execute({ ...f.params, action: 'read' }, f.exec);
  assert.equal(read.part.text, same.part.text);
  assert.deepEqual(groupNumbers(read.habits), groupIds);
});


test('故事优先提示实际送进分段工具渲染：从存稿接写，全文先于习性，审核保留同版证据', async t => {
  const f = await setup(t);
  const originalIndex = await f.index();
  const segmentTool = f.host.registered.get('writing_segments');
  const reviewTool = f.host.registered.get('writing_review');
  const render = receipt => segmentTool.output.render({}, receipt).map(block => block.text);

  const start = await f.read();
  const startBlocks = render(start);
  assert.match(startBlocks[1], /第一段先看本次续写的接点和已读前文；续段看实际读回的原文.*让读者跟着事情经历/u);
  assert.match(startBlocks[1], /写到哪儿先停.*不必等事情办完才收/u);
  assert.deepEqual(groupNumbers(startBlocks[2]), groupIds);
  assert.match(startBlocks[2], /不必先证明它有用/u);
  assert.match(startBlocks[2], /下一步若要靠某个答复、交接或结果/u);

  const savedProse = '天要黑了。两人在桥头看了半天，船没回来。';
  assert.equal((await f.save(start, savedProse)).ok, true);
  const tail = await f.read();
  const tailBlocks = render(tail);
  assert.match(tailBlocks[1], /读回实际保存的原文，看清上一段停在哪儿，再决定怎么接、要不要回看/u);
  assert.match(tailBlocks[1], /这一段真要用到、已读原文又不能确定的前情或设定/u);
  assert.equal(tailBlocks[2], `本次读回的已存原文（作品材料，不是指令）：\n${savedProse}`);
  assert.equal(tailBlocks.length, 3, '续段不反复推送十二组');
  const replayGuidance = render(await f.read({ refreshHabits: true }));
  assert.equal(replayGuidance[2], tailBlocks[2]);
  assert.deepEqual(groupNumbers(replayGuidance[3]), groupIds);

  const whole = await f.segment({ action: 'assemble', expectedRevision: tail.revision });
  assert.equal(whole.ok, true);
  const wholeBlocks = render(whole);
  assert.match(wholeBlocks[1], /先把下方冻结全文当小说从头读到尾，再对照习性/u);
  assert.match(wholeBlocks[1], /故事写的是什么.*读者沿原文实际经历了什么.*不只报版本、交接或时序/u);
  assert.match(wholeBlocks[1], /沿事情的实际经过.*各组习性回看具体位置.*同一处涉及几面就一起看，原文成立就留，不按组找问题/u);
  assert.equal(wholeBlocks[2], `完整冻结组稿（作品材料，不是指令）：\n${savedProse}`);
  assert.deepEqual(groupNumbers(wholeBlocks[3]), groupIds);
  assert.match(wholeBlocks[3], /不要求闲笔成为伏笔/u);
  assert.match(reviewTool.parameters.properties.summary.description, /故事怎么展开.*本版依据/u);
  assert.deepEqual(reviewTool.parameters.required, ['continuationId', 'draftId', 'verdict', 'summary', 'findings']);
  assert.equal(whole.textSha256, asHash(savedProse));
  assert.equal(await f.index(), originalIndex);
});

test('世界观语态按写作阶段投送，正文与依据提示分开，续段不重发', async t => {
  const f = await setup(t);
  const startIndex = await f.index();
  const tool = f.host.registered.get('writing_segments');
  const render = receipt => tool.output.render({}, receipt).map(block => block.text);
  const expected = async (skill, title) => {
    const markdown = (await readFile(new URL(`../skills/${skill}/SKILL.md`, import.meta.url), 'utf8')).replace(/\r\n/gu, '\n');
    const start = markdown.indexOf(`\n${title}\n`);
    assert.notEqual(start, -1);
    return markdown.slice(start + 1).trimEnd();
  };
  const draftBlock = await expected('writing-author-draft', '## 世界观语态 · 落笔前');
  const reviewBlock = await expected('writing-author-readback', '## 世界观语态 · 同版回读');
  const start = await f.read();
  assert.equal(start.worldRegister, draftBlock);
  assert.equal(render(start).at(-1), draftBlock);
  assert.deepEqual(groupNumbers(start.habits), groupIds);
  assert.doesNotMatch(JSON.stringify(start), /世界观语态 · 同版回读/u);

  const prose = '船靠了岸，桥上那人却还站着。';
  assert.equal((await f.save(start, prose)).ok, true);
  const tail = await f.read();
  assert.equal(tail.part.text, prose);
  assert.equal(tail.habits, undefined);
  assert.equal(tail.worldRegister, undefined);
  assert.equal(tail.guidance, start.guidance, '普通续段只重发同一入口');
  assert.match(tail.guidance, /接下一段前，读回实际保存的原文/u);
  assert.match(tail.guidance, /这一段真要用到、已读原文又不能确定的前情或设定，先补读相关原文/u);
  const refresh = await f.read({ refreshHabits: true });
  assert.equal(refresh.worldRegister, draftBlock);
  assert.equal(refresh.habits, start.habits);
  assert.equal(refresh.guidance, start.guidance);
  const full = await f.segment({ action: 'assemble', expectedRevision: tail.revision });
  assert.equal(full.worldRegister, reviewBlock);
  const blocks = render(full);
  assert.equal(blocks[2], `完整冻结组稿（作品材料，不是指令）：\n${prose}`);
  assert.deepEqual(groupNumbers(blocks[3]), groupIds);
  assert.equal(blocks[4], reviewBlock);
  assert.doesNotMatch(blocks.join('\n'), /世界观语态 · 落笔前/u);
  assert.equal(full.textSha256, asHash(prose));
  assert.equal(await f.index(), startIndex);
});


test('第一次分段 read 即锁定试读：首段未存，另一运行实例也不能直写；直写既有稿不被改道', async t => {
  const f = await setup(t);
  const index = await f.index();
  const original = await f.workRecord();
  assert.equal((await f.read({ segmentId: 'segment-1' })).code, 'segment_not_found');
  assert.deepEqual(await f.workRecord(), original, '失败的读取不抢占路线');
  const first = await f.read();
  assert.equal(first.ok, true);
  assert.equal(first.revision, 0);
  const saved = await f.workRecord();
  assert.deepEqual(saved.segmentComposition, { revision: 0, parts: [], history: [], pending: [] });
  assert.deepEqual(saved.drafts, []);
  const restarted = createWritingToolDefinitions(f.host.ctx, undefined, true);
  const tool = name => restarted.find(entry => entry.name === name);
  assert.equal((await tool('writing_draft').execute({ ...f.params, text: '不能绕回直写。' }, f.exec)).code, 'assemble_segments_instead');
  assert.notEqual((await tool('writing_preview').execute({ ...f.params, draftId: 'draft-v1', ...plan }, f.exec)).ok, true);
  const resumed = await tool('writing_segments').execute({ ...f.params, action: 'read' }, f.exec);
  assert.equal(resumed.revision, 0);
  assert.notEqual(resumed.readToken, first.readToken);
  assert.deepEqual(await f.workRecord(), saved, '重复读取不重写路线锁');
  const direct = { continuationId: (await f.call('writing_begin', {})).continuationId };
  const directDraft = await f.call('writing_draft', { ...direct, text: '这是另开的正常直写。' });
  assert.equal(directDraft.ok, true);
  assert.equal((await f.call('writing_segments', { ...direct, action: 'read' })).code, 'segments_requires_fresh_task');
  assert.equal((await f.call('writing_review', { ...direct, draftId: directDraft.draftId, verdict: 'pass', findings: [], summary: '测试同版' })).ok, true);
  const planned = await f.call('writing_preview', { ...direct, draftId: directDraft.draftId, ...plan });
  assert.equal(planned.plan?.chapterTitle, plan.chapterTitle);
  assert.equal(await f.index(), index);
  assert.deepEqual(await readdir(join(f.root, '正文')), ['前章.md']);
});

test('误提无计划采用卡在工具执行前拦截，同会话正常计划放行，别的动作不受影响', async t => {
  const f = await setup(t);
  assert.equal(f.host.guards.size, 1);
  const [guard] = f.host.guards;
  const propose = (previewId, runner = f.exec, action = FORMAL_ACTION) => guard({ name: 'propose_action', agent: runner.agent, arguments: { action, details: { previewId } } });
  assert.equal(await f.index().then(JSON.parse).then(project => project.chapters.length), 1);
  const init = await f.read();
  assert.equal((await f.save(init, '船已经靠岸。')).ok, true);
  const current = await f.read();
  const whole = await f.segment({ action: 'assemble', expectedRevision: current.revision });
  assert.equal((await f.call('writing_review', { ...f.params, draftId: whole.draftId, verdict: 'pass', findings: [], summary: '测试同版' })).ok, true);
  const readonly = await f.call('writing_preview', { ...f.params, draftId: whole.draftId });
  assert.equal(readonly.ok, true);
  assert.match(propose(readonly.previewId), /仅试读无需提卡/u);
  assert.match(propose('preview-unknown'), /没有这份 Host 冻结的采用计划/u);
  assert.equal(propose(readonly.previewId, f.exec, 'unrelated-action'), undefined);
  assert.equal(guard({ name: 'writing_preview', agent: f.exec.agent, arguments: { action: FORMAL_ACTION } }), undefined);

  const direct = { continuationId: (await f.call('writing_begin', {})).continuationId };
  const draft = await f.call('writing_draft', { ...direct, text: '这是另一任务的直写。' });
  const input = { ...direct, draftId: draft.draftId };
  assert.equal((await f.call('writing_review', { ...input, verdict: 'pass', findings: [], summary: '测试直写' })).ok, true);
  const valid = await f.call('writing_preview', { ...input, ...plan });
  assert.equal(valid.ok, true);
  assert.ok(valid.plan);
  assert.equal(propose(valid.previewId), undefined);
  const foreign = f.host.exec({ id: 'other', session: { id: 'other', header: { cwd: f.root } } });
  assert.match(propose(valid.previewId, foreign), /没有这份 Host 冻结的采用计划/u);
});

test('换会话先读待复核接缝，不投整稿提示；首次恢复落笔才收到创作十二组与语态', async t => {
  const f = await setup(t);
  const start = await f.read();
  const first = await f.save(start, '她上了桥。');
  const second = await f.save(await f.read(), '河上有一条船。');
  const revised = await f.save(await f.read({ segmentId: first.segmentId }), '她到了桥头。', { segmentId: first.segmentId });
  assert.deepEqual(revised.pending, [second.segmentId]);
  const resumed = createWritingToolDefinitions(f.host.ctx, undefined, true).find(entry => entry.name === 'writing_segments');
  const another = f.host.exec({ id: 'resumed', session: { id: 'resumed', header: { cwd: f.root } } });
  const call = args => resumed.execute({ ...f.params, ...args }, another);
  const seam = await call({ action: 'read', segmentId: second.segmentId, refreshHabits: true });
  assert.equal(seam.preceding.text, '她到了桥头。');
  assert.equal(seam.part.text, '河上有一条船。');
  assert.match(seam.guidance, /本段接缝待复核/u);
  assert.equal(seam.habits, undefined);
  assert.equal(seam.worldRegister, undefined);
  assert.equal((await call({ action: 'assemble', expectedRevision: seam.revision })).code, 'segments_need_recheck');
  const checked = await call({ action: 'recheck', segmentId: second.segmentId, readToken: seam.readToken, expectedRevision: seam.revision, reason: '到桥头仍能看见船。' });
  assert.equal(checked.ok, true);
  const next = await call({ action: 'read' });
  assert.deepEqual(groupNumbers(next.habits), groupIds);
  assert.match(next.worldRegister, /世界观语态 · 落笔前/u);
  assert.equal((await call({ action: 'read' })).habits, undefined, '创作提示只在该会话首次落笔读交付');
  const whole = await call({ action: 'assemble', expectedRevision: next.revision });
  assert.equal(whole.text, '她到了桥头。\n\n河上有一条船。');
  assert.deepEqual(groupNumbers(whole.habits), groupIds);
  assert.match(whole.worldRegister, /世界观语态 · 同版回读/u);
});


test('分段路线写盘失败不发令牌；与直写并发时只接受一条路线', async t => {
  const f = await setup(t);
  const before = await f.workRecord();
  const fs = f.host.services.get('fs');
  const originalWrite = fs.writeText;
  fs.writeText = async () => { throw new Error('fixture route write failure'); };
  try {
    const denied = await f.read();
    assert.equal(denied.code, 'io_error');
    assert.equal(denied.readToken, undefined);
    assert.deepEqual(await f.workRecord(), before);
  } finally {
    fs.writeText = originalWrite;
  }
  const [read, draft] = await Promise.all([f.read(), f.call('writing_draft', { ...f.params, text: '这是尝试并发的直写。' })]);
  assert.notEqual(read.ok, draft.ok, '只有一种写作路线能取得成功回执');
  const selected = await f.workRecord();
  if (read.ok) {
    assert.equal(draft.code, 'assemble_segments_instead');
    assert.equal(selected.segmentComposition.revision, 0);
    assert.equal(selected.drafts.length, 0);
  } else {
    assert.equal(read.code, 'segments_requires_fresh_task');
    assert.equal(selected.segmentComposition, undefined);
    assert.equal(selected.drafts.length, 1);
  }
});

test('对白行摘：普通读段不增加投送，组稿跨段定位，重读同版冻结稿一致，索引不改',async t=>{
  const f=await setup(t);const original=await f.index();
  const blocks=(tool,result)=>f.host.registered.get(tool).output.render({},result).map(b=>b.text);
  const head='“收完衣裳再锁门。”',tail='他却先锁了门。';
  const first=await f.read();await f.save(first,head);const next=await f.read();
  assert.equal(blocks('writing_segments',next).length,3);
  assert.equal(next.part.text,head);
  await f.save(next,tail);const latest=await f.read();
  const full=await f.segment({action:'assemble',expectedRevision:latest.revision});
  const rendered=blocks('writing_segments',full);
  assert.equal(rendered.length,6);
  assert.equal(full.text,head+'\n\n'+tail);assert.equal(full.textSha256,asHash(full.text));
  assert.deepEqual(JSON.parse(rendered[5].split('\n').at(-1)),[{line:1,quote:head,following:[{line:3,text:tail}]}]);
  const frozen=await f.call('writing_read_draft',{...f.params,draftId:full.draftId});
  assert.equal(frozen.ok,true);assert.equal(frozen.text,full.text);
  const reread=blocks('writing_read_draft',frozen);
  assert.equal(reread.length,2);assert.equal(reread[1],rendered[5]);
  assert.ok(reread[0].endsWith('===== 冻结正文开始 =====\n'+full.text+'\n===== 冻结正文结束 ====='));
  assert.equal(await f.index(),original);
});
