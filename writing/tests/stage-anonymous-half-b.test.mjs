/**
 * 0.2.35b 独立复核：长匿名半句在 position/非 heard 渠道紧贴汉字或夹尾巴仍要拦，
 * 去掉边界标点的未闻尾句时点必须拒绝；短片段与 heard 新来源保持不误挡。
 * 只用编号临时夹具与离线替身，不改既有 445 项测试。
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { test } from 'node:test';
import { apply } from '../dist/adapters/desktop/plugin.js';
import { createActorTool } from '../dist/adapters/desktop/actor-tools.js';
import { createFixture } from './support/fixtures.mjs';
import { createFakeDshHost } from './support/fake-dsh-host.mjs';
import { createFakeActorRuntime } from './support/fake-actor-runtime.mjs';

const P01 = 'P01', P02 = 'P02', P03 = 'P03';
const COMPLETE = '甲乙，丙丁，戊己庚辛。';
const HALF = '甲乙，丙丁';
const TAIL = '戊己庚辛';
const digest = text => 'sha256:' + createHash('sha256').update(text).digest('hex');
const bytes = value => JSON.stringify(value, null, 2) + '\n';

function world(timing = 'T01') {
  return {
    version: 1,
    anchors: [],
    events: [{
      id: 'E01', node: 'N01', title: 'TITLE98',
      summary: `${P03} ${P01} ${P02} ${COMPLETE} SECRET77`, timing, cause: 'CAUSE97', effects: ['EFFECT93'],
      scope: { holders: [P01, P02, P03] }, status: 'established', conflictsWith: [], resolvesAnchorIds: [], revealsSecretIds: [],
      perceptions: [
        { holder: P01, channel: 'heard', fragment: COMPLETE },
        { holder: P02, channel: 'half_heard', fragment: HALF, basis: 'BASIS95' },
      ],
      createdAt: '2026-01-01T00:00:00.000Z',
    }],
  };
}

async function setup(t, timing = 'T01') {
  const book = await createFixture({ title: 'T01', branches: [{ id: 'main', title: 'B01', dir: '正文', chapters: { '第001章.md': 'CH01' } }] });
  t.after(book.cleanup);
  const source = await book.service.begin(book.ctx, {});
  const work = join(book.root, '.writing', 'work');
  const worldValue = world(timing);
  const worldText = bytes(worldValue);
  const sourceFile = join(work, `world-cont-${source.continuationId}.json`);
  const handoffFile = join(work, 'stage-handoff.json');
  const handoff = {
    version: 2, projectId: source.project.projectId, branchId: source.branch.id,
    chapterId: source.predecessor.chapterId, revisionId: source.predecessor.revisionId,
    sourceContinuationId: source.continuationId, worldSha256: digest(worldText),
    entries: [{ eventId: 'E01', holder: P02, channel: 'half_heard' }],
  };
  await writeFile(sourceFile, worldText, { flag: 'wx' });
  await writeFile(handoffFile, bytes(handoff), { flag: 'wx' });
  const host = createFakeDshHost({ root: book.root });
  t.after(() => host.dispose());
  apply(host.ctx, { stageTrialOnly: true });
  const id = 'S02';
  const exec = host.exec({ id, session: { id, header: { cwd: book.root } } });
  const begin = host.registered.get('writing_begin');
  const current = await begin.execute({}, exec);
  const runtime = createFakeActorRuntime({
    responses: { [P02]: { outcome: 'silent', text: '' }, [P01]: { outcome: 'silent', text: '' } },
  });
  const handle = createActorTool({
    ctx: host.ctx, actorPreset: 'writing-character-actor', ensurePreset: async () => ({ ok: true }),
    maxConcurrent: 2, timeoutMs: 2000, maxBeats: 2, stageTrialOnly: true, createRuntime: () => runtime,
  });
  t.after(() => handle.dispose());
  const call = (action, args) => handle.tool.execute({ action, ...args }, exec);
  const open = (position, perceptions = []) => {
    assert.equal(current.ok, true, JSON.stringify(current));
    return call('open', {
      continuationId: current.continuationId,
      scene: {
        location: 'L01',
        participants: [
          { holder: P02, feedback: 'now', ...(position === undefined ? {} : { position }) },
          { holder: P01, feedback: 'now' },
        ],
        ...(perceptions.length === 0 ? {} : { perceptions }),
      },
    });
  };
  return { current, open };
}

test('0.2.35b：去掉未闻尾句首尾标点后，时点仍被 begin 拒绝；普通时点保留', async t => {
  const bad = await setup(t, `T01${TAIL}`);
  assert.equal(bad.current.ok, false, JSON.stringify(bad.current));
  assert.equal(bad.current.code, 'stage_handoff_entry_invalid');
  const good = await setup(t, 'T01');
  assert.equal(good.current.ok, true, JSON.stringify(good.current));
});

test('0.2.35b：长匿名半句在 position 中紧贴汉字也必须拦截', async t => {
  const { open } = await setup(t);
  const one = await open(`刚才听到${HALF}。`);
  assert.equal(one.ok, false, JSON.stringify(one));
  assert.equal(one.code, 'stage_prior_heard_overlap');
  const two = await open(`刚才听到${HALF}，${TAIL}。`);
  assert.equal(two.ok, false, JSON.stringify(two));
  assert.equal(two.code, 'stage_prior_heard_overlap');
});

test('0.2.35b：saw/told/inferred 不能夹入长半句或未闻尾句，heard 新来源保留', async t => {
  const { open } = await setup(t);
  const cases = [
    [{ holder: P02, channel: 'saw', fragment: HALF, basis: '看见' }],
    [{ holder: P02, channel: 'told', fragment: `${TAIL}。`, basis: '听说' }],
    [{ holder: P02, channel: 'inferred', fragment: TAIL, basis: '推断' }],
    [{ holder: P02, channel: 'saw', fragment: `${TAIL}。`, basis: '看见' }],
  ];
  for (const perceptions of cases) {
    const reply = await open(undefined, perceptions);
    assert.equal(reply.ok, false, JSON.stringify(perceptions));
    assert.equal(reply.code, 'stage_prior_heard_overlap', JSON.stringify(perceptions));
  }
  const heard = await open(undefined, [
    { holder: P02, channel: 'heard', fragment: COMPLETE, basis: '当场听清', recognizedFrom: P01 },
  ]);
  assert.equal(heard.ok, true, JSON.stringify(heard));
});
