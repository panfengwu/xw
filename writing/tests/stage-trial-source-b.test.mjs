/**
 * 0.2.37b：试读选源返修回归。
 * R1 用真实预览工具验证 128000 JS 字符边界及历史超长来源；
 * R2 覆盖前置/问答期间卡、稿、审核冲突及会话/时间变化；
 * R3 覆盖重复作者回答；R4 覆盖其它任务坏记录不拖垮正常选择。
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { apply } from '../dist/adapters/desktop/plugin.js';
import { createStageTrialProjection } from '../dist/adapters/desktop/stage-trial.js';
import { stageTrialPreviewVersionId } from '../dist/domain/continuation.js';
import { createFakeDshHost } from './support/fake-dsh-host.mjs';
import { createFixture } from './support/fixtures.mjs';

const sha = value => `sha256:${createHash('sha256').update(value, 'utf8').digest('hex')}`;
const json = value => `${JSON.stringify(value, null, 2)}\n`;
const one = items => {
  assert.equal(items.length, 1, '须有唯一匹配项');
  return items[0];
};
const full = value => {
  assert.equal(value.ok, true, JSON.stringify(value));
  return value;
};
const open = '===== 试读原文（来自源冻结稿，逐字读回）开始 =====\n';
const end = '\n===== 试读原文结束 =====';
const A = 'CASE-A:001\n\n  LEFT\tRIGHT\nEND-A\n';
const B = 'CASE-B:002\nEND-B';

async function newProject(t) {
  const fixture = await createFixture({
    title: 'Q037B',
    branches: [{ id: 'main', title: '主线', dir: '正文', chapters: { '第001章.md': 'P01\n' } }],
  });
  t.after(fixture.cleanup);
  return fixture;
}

function client(fixture) {
  const host = createFakeDshHost({ root: fixture.root });
  host.services.set('sessionProjections', { register() { return () => undefined; } });
  const questions = [];
  let respond = async () => { throw new Error('不应在此时询问作者'); };
  host.services.set('userQuestions', {
    async ask(request) {
      assert.equal(request.questions.length, 1);
      const question = request.questions[0];
      assert.equal(question.id, 'trial-preview-source');
      questions.push(question);
      return { answers: await respond(question) };
    },
  });
  apply(host.ctx, { stageTrialOnly: true, formalCard: false, allowGlobalTools: ['skill'] });
  const exec = host.exec({ id: 'destination-cold', session: { id: 'destination-cold', header: { cwd: fixture.root } } });
  const def = name => {
    const definition = host.registered.get(name);
    assert.ok(definition, `未注册 ${name}`);
    return definition;
  };
  const call = (name, args = {}) => def(name).execute(args, exec);
  return {
    root: fixture.root,
    host,
    questions,
    def,
    call,
    setRespond(next) { respond = next; },
    exec,
  };
}

function projected(meta, ref) {
  const projection = createStageTrialProjection();
  let state = projection.init({ id: 'destination-cold' });
  state = projection.apply(state, {
    type: 'tool/call',
    data: { turn: 1, step: 1, callId: 'caller-1', name: 'writing_preview', arguments: JSON.stringify(ref) },
  });
  state = projection.apply(state, {
    type: 'tool/result',
    data: { turn: 1, step: 1, message: { toolCallId: 'caller-1', isError: false }, meta },
  });
  return projection.wire.view(state).byTurn['1'] ?? [];
}

function workPath(root, continuationId) {
  return join(root, '.writing', 'work', `${continuationId}.json`);
}

async function readWork(path) {
  return JSON.parse(await readFile(path, 'utf8'));
}

async function updateWork(path, edit) {
  const work = await readWork(path);
  edit(work);
  await writeFile(path, json(work), 'utf8');
}

async function prepare(c, text, continuationId) {
  const resolved = continuationId === undefined
    ? full(await c.call('writing_begin')).continuationId
    : continuationId;
  const frozen = full(await c.call('writing_draft', { continuationId: resolved, text }));
  const ref = { continuationId: resolved, draftId: frozen.draftId };
  assert.equal(full(await c.call('writing_read_draft', ref)).text, text);
  const review = full(await c.call('writing_review', {
    ...ref, verdict: 'pass', summary: '同版通过。', findings: [],
  }));
  return {
    continuationId: resolved,
    draftId: frozen.draftId,
    reviewId: review.reviewId,
    workPath: workPath(c.root, resolved),
  };
}

async function createCard(c, text, { continuationId, repeat = 1 } = {}) {
  const card = await prepare(c, text, continuationId);
  const previewIds = [];
  for (let index = 0; index < repeat; index += 1) {
    const preview = full(await c.call('writing_preview', {
      continuationId: card.continuationId, draftId: card.draftId,
    }));
    assert.equal(preview.text, undefined);
    previewIds.push(preview.previewId);
  }
  return { ...card, previewIds };
}

async function pair(c) {
  const left = await createCard(c, A, { repeat: 2 });
  const later = await createCard(c, B, { continuationId: left.continuationId });
  const right = await createCard(c, A);
  return { left, later, right };
}

function answerFor(question, previewId) {
  const option = question.options.find(item =>
    (item.description ?? '').includes(`试读卡 ${previewId} ·`) || item.label.includes(previewId));
  assert.ok(option, JSON.stringify(question.options));
  return { id: question.id, selected: [option.label] };
}

function cancelFor(question) {
  const option = one(question.options.filter(item => item.label === '取消'));
  return { id: question.id, selected: [option.label] };
}

function rendered(c, result) {
  return c.def('writing_trial_source').output.render({}, result).map(block => block.text ?? '').join('');
}

function assertStopped(c, result) {
  const render = rendered(c, result);
  assert.equal(result.ok, false, '应当停止，但交出了试读来源');
  assert.ok(result.code);
  assert.equal(result.text, undefined);
  assert.equal(result.source, undefined);
  assert.ok(!render.includes(open) && !render.includes(A) && !render.includes(B));
}

test('0.2.37b R1 JS 长度边界：128000 的新行/非 BMP 可展示，128001 明确拒绝且不写预览', async t => {
  const fixture = await newProject(t);
  const c = client(fixture);
  const valid = [
    ['ASCII', 'A'.repeat(128_000)],
    ['换行', `${'A'.repeat(127_999)}\n`],
    ['非 BMP', '😀'.repeat(64_000)],
  ];
  const cards = [];
  for (const [label, text] of valid) {
    const card = await prepare(c, text);
    const ref = { continuationId: card.continuationId, draftId: card.draftId };
    const preview = full(await c.call('writing_preview', ref));
    assert.equal(preview.text, undefined, `${label} 模型返回值不能带全文`);
    const meta = c.def('writing_preview').output.presentationMeta(ref, preview);
    assert.ok(meta, `${label} 缺少展示 meta`);
    assert.equal(meta.text, text);
    const projectedCards = projected(meta, ref);
    assert.equal(projectedCards.length, 1, `${label} 预览成功却没有投影卡`);
    assert.equal(projectedCards[0].text, text);
    cards.push({ ...card, text, previewId: preview.previewId });
  }
  // 至少用其中一张实际选源，确认新边界也进入了同一来源核验。
  c.setRespond(question => [answerFor(question, cards[1].previewId)]);
  const selected = full(await c.call('writing_trial_source'));
  assert.equal(selected.text, cards[1].text);
  assert.equal(selected.textSha256, sha(cards[1].text));

  const invalid = [
    ['ASCII 超一', 'A'.repeat(128_001)],
    ['换行超一', `${'A'.repeat(128_000)}\n`],
    ['非 BMP 超一', `${'😀'.repeat(64_000)}A`],
  ];
  for (const [label, text] of invalid) {
    const card = await prepare(c, text);
    const before = await readFile(card.workPath, 'utf8');
    const preview = await c.call('writing_preview', { continuationId: card.continuationId, draftId: card.draftId });
    assert.equal(preview.ok, false, `${label} 不应生成成功预览`);
    assert.equal(preview.code, 'stage_trial_preview_not_displayable');
    assert.equal(await readFile(card.workPath, 'utf8'), before, `${label} 拒绝不能留下卡片或改动工作记录`);
  }
});

test('0.2.37b R1 已有历史超长来源不再可选，也不会退回其它版本', async t => {
  const fixture = await newProject(t);
  const c = client(fixture);
  const card = await createCard(c, 'A'.repeat(128_000));
  await updateWork(card.workPath, work => {
    const longText = `${'A'.repeat(128_000)}X`;
    const longSha = sha(longText);
    work.drafts[0].text = longText;
    work.drafts[0].textSha256 = longSha;
    work.reviews[0].draftTextSha256 = longSha;
    work.previews[0].draftTextSha256 = longSha;
    const source = work.previews[0].trialSource;
    source.draftTextSha256 = longSha;
    source.versionId = stageTrialPreviewVersionId({
      projectId: source.projectId,
      projectDir: source.projectDir,
      branchId: source.branchId,
      predecessor: {
        chapterId: source.predecessor.chapterId,
        revisionId: source.predecessor.revisionId,
        order: source.predecessor.order,
      },
      sourceContinuationId: source.sourceContinuationId,
      draftId: source.draftId,
      draftTextSha256: longSha,
      reviewId: source.reviewId,
    });
  });
  const result = await c.call('writing_trial_source');
  assert.equal(result.ok, false);
  assert.equal(result.code, 'stage_trial_source_none');
  assert.equal(c.questions.length, 0);
});

test('0.2.37b R1 普通模式仍保留 128001 字长草稿的原预览能力', async t => {
  const fixture = await newProject(t);
  const begun = full(await fixture.service.begin(fixture.ctx, {}));
  const draft = full(await fixture.service.freezeDraft(fixture.ctx, {
    continuationId: begun.continuationId, text: 'N'.repeat(128_001),
  }));
  const review = full(await fixture.service.reviewDraft(fixture.ctx, {
    continuationId: begun.continuationId, draftId: draft.draftId, verdict: 'pass', summary: '同版通过。', findings: [],
  }));
  assert.equal(review.ok, true);
  const preview = full(await fixture.service.previewDraft(fixture.ctx, {
    continuationId: begun.continuationId, draftId: draft.draftId,
  }));
  assert.equal(preview.ok, true);
  assert.equal(preview.text.length, 128_001);
  const work = await readWork(workPath(fixture.root, begun.continuationId));
  assert.equal(work.previews[0].trialSource, undefined, '普通模式不能生成 stage 来源标识');
});

const preExistingConflicts = [
  ['R2 前置同 previewId', work => {
    const clone = structuredClone(work.previews.at(-1));
    clone.previewId = work.previews[0].previewId;
    clone.trialSource.previewId = clone.previewId;
    work.previews.push(clone);
  }],
  ['R2 前置同 draftId', work => {
    const clone = structuredClone(work.drafts.at(-1));
    clone.draftId = work.drafts[0].draftId;
    work.drafts.push(clone);
  }],
  ['R2 前置同 reviewId', work => {
    const clone = structuredClone(work.reviews.at(-1));
    clone.reviewId = work.reviews[0].reviewId;
    work.reviews.push(clone);
  }],
];
for (const [title, mutate] of preExistingConflicts) {
  test(`0.2.37b ${title}：问答前就拒绝，不猜卡`, async t => {
    const fixture = await newProject(t);
    const c = client(fixture);
    const { left } = await pair(c);
    await updateWork(left.workPath, mutate);
    const result = await c.call('writing_trial_source');
    assert.equal(result.ok, false);
    assert.equal(result.code, 'stage_trial_source_choice_conflict');
    assert.equal(c.questions.length, 0);
  });
}

const duringConflicts = [
  ['R2a 同 previewId', work => {
    const clone = structuredClone(work.previews.at(-1));
    clone.previewId = work.previews[0].previewId;
    clone.trialSource.previewId = clone.previewId;
    work.previews.push(clone);
  }],
  ['R2b 同 draftId', work => {
    const clone = structuredClone(work.drafts.at(-1));
    clone.draftId = work.drafts[0].draftId;
    work.drafts.push(clone);
  }],
  ['R2c 同 reviewId', work => {
    const clone = structuredClone(work.reviews.at(-1));
    clone.reviewId = work.reviews[0].reviewId;
    work.reviews.push(clone);
  }],
  ['R2d 会话改变', work => { work.previews[0].sessionId = 'different-origin'; }],
  ['R2e 展示时间改变', work => { work.previews[0].deliveredAt = '2024-01-02T00:00:00.000Z'; }],
];
for (const [title, mutate] of duringConflicts) {
  test(`0.2.37b ${title}：问答期间变化必须停止`, async t => {
    const fixture = await newProject(t);
    const c = client(fixture);
    const { left } = await pair(c);
    c.setRespond(async question => {
      const answer = answerFor(question, left.previewIds[0]);
      await updateWork(left.workPath, mutate);
      return [answer];
    });
    const result = await c.call('writing_trial_source');
    assertStopped(c, result);
    assert.ok(['stage_trial_source_choice_conflict', 'stage_trial_source_stale'].includes(result.code), result.code);
    assert.equal(c.questions.length, 1);
  });
}

test('0.2.37b R3 同题重复、冲突、无关题号都不取第一条', async t => {
  const fixture = await newProject(t);
  const c = client(fixture);
  const { left, right } = await pair(c);
  const selectLeft = question => answerFor(question, left.previewIds[0]);
  const selectRight = question => answerFor(question, right.previewIds[0]);
  const scenarios = [
    ['选择后取消', [selectLeft, cancelFor], false],
    ['取消后选择', [cancelFor, selectLeft], false],
    ['两个不同版本', [selectLeft, selectRight], false],
    ['同题重复同一项', [selectLeft, selectLeft], false],
    ['单条回答多选', question => [{ id: question.id, selected: [
      answerFor(question, left.previewIds[0]).selected[0],
      answerFor(question, right.previewIds[0]).selected[0],
    ] }], false],
    ['无关题号加正常回答', question => [
      { id: 'unrelated-question', selected: ['ignored'] }, selectLeft(question),
    ], true],
  ];
  for (const [label, build, ok] of scenarios) {
    c.setRespond(question => Array.isArray(build) ? build.map(item => item(question)) : build(question));
    const result = await c.call('writing_trial_source');
    if (ok) {
      assert.equal(result.ok, true, `${label}: ${JSON.stringify(result)}`);
      assert.equal(result.text, A);
    } else {
      assertStopped(c, result);
      assert.equal(result.code, 'stage_trial_source_declined', `${label}: ${JSON.stringify(result)}`);
    }
  }
});

const malformedTasks = [
  ['R4a 缺审核 findings', work => { delete work.reviews[0].findings; }],
  ['R4b 缺展示时间', work => { delete work.previews[0].deliveredAt; }],
];
for (const [title, damage] of malformedTasks) {
  test(`0.2.37b ${title}：坏任务不拖垮正常来源选择`, async t => {
    const fixture = await newProject(t);
    const c = client(fixture);
    const { left, right } = await pair(c);
    await updateWork(right.workPath, damage);
    c.setRespond(question => [answerFor(question, left.previewIds[0])]);
    const result = full(await c.call('writing_trial_source'));
    assert.equal(result.text, A);
    const options = one(c.questions).options;
    assert.ok(!options.some(option => option.label.includes('undefined')
      || (option.description ?? '').includes(right.previewIds[0])));
  });
}
