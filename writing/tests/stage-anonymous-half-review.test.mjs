/**
 * 0.2.35 独立复核：匿名半句不能被无关动作/短字误挡，时点不能带未闻尾句，
 * 后续听清整句不能改写原匿名旧闻。只使用编号夹具与离线替身。
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { test } from 'node:test';
import { parseStageHandoff, resolveStageHandoff } from '../dist/domain/stage-handoff.js';
import { buildActorPacket } from '../dist/domain/actor-context.js';
import { apply } from '../dist/adapters/desktop/plugin.js';
import { createActorTool } from '../dist/adapters/desktop/actor-tools.js';
import { createFixture } from './support/fixtures.mjs';
import { createFakeDshHost } from './support/fake-dsh-host.mjs';
import { createFakeActorRuntime, packetOf } from './support/fake-actor-runtime.mjs';

const X = 'P01', Y = 'P02', Z = 'P03';
const digest = text => 'sha256:' + createHash('sha256').update(text).digest('hex');
const bytes = value => JSON.stringify(value, null, 2) + '\n';

function world({ piece = '手', complete = '手B22', timing = 'T01' } = {}) {
  return {
    version: 1,
    anchors: [],
    events: [{
      id: 'E01', node: 'N01', title: 'TITLE98',
      summary: `${Z} ${X} ${Y} ${complete} SECRET77`, timing, cause: 'CAUSE97', effects: ['EFFECT93'],
      scope: { holders: [X, Y, Z] }, status: 'established', conflictsWith: [], resolvesAnchorIds: [], revealsSecretIds: [],
      perceptions: [
        { holder: X, channel: 'heard', fragment: complete },
        { holder: Y, channel: 'half_heard', fragment: piece, basis: 'BASIS95' },
      ],
      createdAt: '2026-01-01T00:00:00.000Z',
    }],
  };
}

function choice(entries, worldValue) {
  const worldText = bytes(worldValue);
  return {
    version: 2, projectId: 'P', branchId: 'B', chapterId: 'C', revisionId: digest('C'),
    sourceContinuationId: 'T', worldSha256: digest(worldText), entries,
  };
}

const halfEntry = { eventId: 'E01', holder: Y, channel: 'half_heard' };
const parse = value => {
  const result = parseStageHandoff(value);
  assert.equal(result.ok, true, JSON.stringify(result));
  return result.handoff;
};
const settle = value => resolveStageHandoff(parse(value.handoff), value.world);

test('0.2.35 复核：匿名半句的旧时点不能夹带未闻尾句，普通时点与未闻片段仍可保留', () => {
  const legitimate = { handoff: choice([halfEntry], world()), world: world() };
  const ok = settle(legitimate);
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.deepEqual(ok.resolved.priorHeard.get(Y), [{ channel: 'half_heard', timing: 'T01', fragment: '手' }]);

  const tailWorld = world({ piece: 'A11', complete: 'A11B22', timing: 'T01 B22' });
  const tail = settle({ handoff: choice([halfEntry], tailWorld), world: tailWorld });
  assert.equal(tail.ok, false, '时点只带未闻尾句也必须拒绝');
  assert.equal(tail.code, 'stage_handoff_entry_invalid');
});

function setupHost(t, worldValue) {
  return (async () => {
    const book = await createFixture({ title: 'T01', branches: [{ id: 'main', title: 'B01', dir: '正文', chapters: { '第001章.md': 'CH01' } }] });
    t.after(book.cleanup);
    const source = await book.service.begin(book.ctx, {});
    const work = join(book.root, '.writing', 'work');
    const worldText = bytes(worldValue);
    const sourceFile = join(work, `world-cont-${source.continuationId}.json`);
    const handoffFile = join(work, 'stage-handoff.json');
    const handoff = {
      version: 2, projectId: source.project.projectId, branchId: source.branch.id,
      chapterId: source.predecessor.chapterId, revisionId: source.predecessor.revisionId,
      sourceContinuationId: source.continuationId, worldSha256: digest(worldText), entries: [halfEntry],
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
    assert.equal(current.ok, true, JSON.stringify(current));
    const runtime = createFakeActorRuntime({
      responses: { [X]: { outcome: 'speak', text: '手B22', privateNote: '' }, [Y]: { outcome: 'silent', text: '' } },
    });
    const handle = createActorTool({
      ctx: host.ctx, actorPreset: 'writing-character-actor', ensurePreset: async () => ({ ok: true }),
      maxConcurrent: 2, timeoutMs: 2000, maxBeats: 2, stageTrialOnly: true, createRuntime: () => runtime,
    });
    t.after(() => handle.dispose());
    const call = (action, args) => handle.tool.execute({ action, ...args }, exec);
    const open = (position, perceptions = []) => call('open', {
      continuationId: current.continuationId,
      scene: {
        location: 'L01',
        participants: [
          { holder: Y, feedback: 'now', ...(position === undefined ? {} : { position }) },
          { holder: X, feedback: 'now' },
        ],
        ...(perceptions.length === 0 ? {} : { perceptions }),
      },
    });
    return { book, host, current, runtime, call, open, sourceFile, handoffFile };
  })();
}

test('0.2.35 复核：极短旧半句不能被无关动作/在场位置偶然同字误挡，真实重投仍拦截', async t => {
  const x = await setupHost(t, world());
  const position = await x.open('抬手');
  assert.equal(position.ok, true, JSON.stringify(position));
  const saw = await x.open(undefined, [{ holder: Y, channel: 'saw', fragment: '抬手', basis: '看见动作' }]);
  assert.equal(saw.ok, true, JSON.stringify(saw));
  const sawExact = await x.open(undefined, [{ holder: Y, channel: 'saw', fragment: '手', basis: '看见动作' }]);
  assert.equal(sawExact.ok, true, JSON.stringify(sawExact));
  const token = await x.open('B 手 R');
  assert.equal(token.ok, false, JSON.stringify(token));
  assert.equal(token.code, 'stage_prior_heard_overlap');
});

test('0.2.35 复核：后续听清整句时匿名半句原样保留，并收到当场来源', async t => {
  const x = await setupHost(t, world());
  const opened = await x.open();
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const executed = await x.call('dispatch', { sceneId: opened.scene.sceneId });
  assert.equal(executed.ok, true, JSON.stringify(executed));
  const candidate = executed.rows.find(row => row.actor === X)?.candidate;
  assert.ok(candidate);
  await x.call('select', { sceneId: opened.scene.sceneId, candidateIds: [candidate.candidateId] });
  const next = await x.call('next', {
    sceneId: opened.scene.sceneId,
    views: [{ fromCandidateId: candidate.candidateId, toHolder: Y, fragment: '手B22', basis: 'Y 听见', channel: 'heard', recognizedFrom: X }],
    wake: [Y],
  });
  assert.equal(next.ok, true, JSON.stringify(next));
  const packet = packetOf(x.runtime.calls.filter(call => call.actor === Y).at(-1));
  assert.deepEqual(packet.priorHeard, [{ channel: 'half_heard', timing: 'T01', fragment: '手' }]);
  assert.deepEqual(packet.perceived, [{ channel: 'heard', fragment: '手B22', recognizedFrom: X }]);
});

test('0.2.35 复核：匿名半句的 actor packet 不带来源，完整旧闻才带来源', () => {
  const half = { channel: 'half_heard', timing: 'T01', fragment: '手' };
  const full = { from: Z, timing: 'T01', fragment: '手B22' };
  const packet = buildActorPacket({
    actor: Y, location: 'L01', present: [X], knowledge: [], relationships: [],
    priorHeard: [half, full],
  }).packet;
  assert.deepEqual(packet.priorHeard, [half, full]);
  assert.equal(Object.hasOwn(packet.priorHeard[0], 'from'), false);
  assert.equal(packet.priorHeard[1].from, Z);
});
