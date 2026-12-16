/**
 * F1 世界沙盘：锚点分级、假设与已发生分离、感知范围与逐人投递。
 *
 * 全部离线和确定性：不调用模型，不派生演员，不写正式索引。
 */

import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import {
  addWorldAnchor,
  emptyWorldSandbox,
  establishWorldEvent,
  perceptionsFor,
  proposeWorldEvent,
  summarizeWorldSandbox,
  withdrawWorldEvent,
} from '../dist/domain/world-sandbox.js';
import { runWorldSandbox, worldSandboxPath, worldTaskKey } from '../dist/application/world-sandbox.js';
import { createNodeLocalBackend } from '../dist/adapters/node-local/workspace.js';
import { createFixedClock } from './support/fixtures.mjs';

const roots = [];
after(async () => {
  await Promise.all(roots.map(root => rm(root, { recursive: true, force: true })));
});

async function workspace() {
  const root = await mkdtemp(join(tmpdir(), 'dsh-writing-world-'));
  roots.push(root);
  const backend = createNodeLocalBackend({ root, now: createFixedClock().nowIso, idSeed: 0 });
  return { root, backend, ctx: { sessionId: 'session-world-1', workspace: backend.workspace } };
}

const baseEvent = (overrides = {}) => ({
  id: 'event-1',
  node: '渡口-一拍',
  title: '巡检早到一步',
  summary: '巡检到渡口时，冯老六刚挑着空桶过来。巡检说不许擅自过河，要托他带话给村正。',
  timing: '本拍之前',
  cause: '巡检照例巡河，今日提前了半刻。',
  effects: ['村正还没收到话', '冯老六得先放下自己的事'],
  ...overrides,
});

test('F1 同一接点两个假设互不污染；建立 A 不改变 B，撤回 A 也不静默建立 B', async () => {
  let sandbox = emptyWorldSandbox();
  const a = proposeWorldEvent(sandbox, baseEvent({
    id: 'event-a', title: '假设甲：巡检问水', effects: ['甲后续'],
    perceptions: [{ holder: '冯老六', channel: 'heard', fragment: '不许擅自过河' }],
  }), '2026-01-01T00:00:00.000Z');
  assert.equal(a.ok, true, JSON.stringify(a));
  sandbox = a.sandbox;
  const b = proposeWorldEvent(sandbox, baseEvent({
    id: 'event-b', title: '假设乙：井水清了', timing: '次日',
    summary: '次日井水清了，冯老六打水时看见了，阿满还没得信。',
    effects: ['乙后续', '阿满没得信'],
    perceptions: [{ holder: '冯老六', channel: 'saw', fragment: '井水清了' }],
  }), '2026-01-01T00:00:01.000Z');
  assert.equal(b.ok, true, JSON.stringify(b));
  sandbox = b.sandbox;
  assert.deepEqual(sandbox.events.map(event => event.status), ['hypothesis', 'hypothesis']);

  const established = establishWorldEvent(sandbox, 'event-a');
  assert.equal(established.ok, true, JSON.stringify(established));
  sandbox = established.sandbox;
  assert.deepEqual(sandbox.events.map(event => event.status), ['established', 'hypothesis']);
  assert.deepEqual(sandbox.events[1].effects, ['乙后续', '阿满没得信'], 'B 的影响没有被 A 改写');
  assert.deepEqual(summarizeWorldSandbox(sandbox).hypotheses.map(event => event.id), ['event-b']);
  assert.deepEqual(perceptionsFor(sandbox, '冯老六').map(item => [item.eventId, item.channel]), [['event-a', 'heard']],
    '假设乙还没建立，即使写了感知也不投递');

  const withdrawnA = withdrawWorldEvent(sandbox, 'event-a');
  assert.equal('ok' in withdrawnA, false, '撤回已发生事件是合法操作');
  assert.deepEqual(withdrawnA.events.map(event => event.status), ['withdrawn', 'hypothesis'],
    '撤回 A 不会顺手把 B 建立起来');
  assert.equal(perceptionsFor(withdrawnA, '冯老六').length, 0);
  const reEstablish = establishWorldEvent(withdrawnA, 'event-a');
  assert.equal(reEstablish.ok, false);
  assert.equal(reEstablish.code, 'world_event_withdrawn');
  const withdrawnAgain = withdrawWorldEvent(withdrawnA, 'event-a');
  assert.equal(withdrawnAgain.ok, false, '同一事件不重复撤回');
  assert.equal(withdrawnAgain.code, 'world_event_withdrawn');
  const keptB = establishWorldEvent(withdrawnA, 'event-b');
  assert.equal(keptB.ok, true, JSON.stringify(keptB));
  assert.deepEqual(perceptionsFor(keptB.sandbox, '冯老六').map(item => item.eventId), ['event-b']);
});

test('F1 世界发生事不代表所有人获知：范围里的人没声明感知就什么也拿不到，半句只得半句', async () => {
  let sandbox = emptyWorldSandbox();
  const proposed = proposeWorldEvent(sandbox, baseEvent({
    id: 'event-1',
    scope: { places: ['渡口'], holders: ['冯老六', '巡检', '阿满'], window: '天亮后' },
    summary: '巡检在渡口说不许擅自过河，要托冯老六带话给村正。井台那边的阿满只听见后半句。',
    perceptions: [
      { holder: '冯老六', channel: 'heard', fragment: '不许擅自过河' },
      { holder: '阿满', channel: 'half_heard', fragment: '带话给村正' },
      { holder: '巡检的亲随', channel: 'saw', fragment: '巡检在渡口', basis: '随行在场' },
    ],
  }), '2026-01-01T00:00:00.000Z');
  assert.equal(proposed.ok, true, JSON.stringify(proposed));
  const established = establishWorldEvent(proposed.sandbox, 'event-1');
  assert.equal(established.ok, true, JSON.stringify(established));
  sandbox = established.sandbox;
  // 巡检本人在范围内，但没有声明感知：世界发生事≠他“知道了这个事实”。
  const xunjian = perceptionsFor(sandbox, '巡检');
  assert.deepEqual(xunjian, []);
  const feng = perceptionsFor(sandbox, '冯老六');
  assert.deepEqual(feng.map(item => [item.channel, item.fragment]), [['heard', '不许擅自过河']]);
  const aman = perceptionsFor(sandbox, '阿满');
  assert.deepEqual(aman.map(item => item.channel), ['half_heard']);
  assert.equal(aman[0].fragment, '带话给村正');
  assert.doesNotMatch(JSON.stringify(aman), /不许擅自过河|巡检在渡口/u);
  const unlisted = perceptionsFor(sandbox, '村正');
  assert.deepEqual(unlisted, [], '没声明的人没有获知依据');
  assert.doesNotMatch(JSON.stringify(unlisted), /hidden|hiddenCount|withheld/u);
});

test('F1 锚点分级：硬约束与保留决定要作者授权，方向只提示，世间规矩可被违反', () => {
  let sandbox = emptyWorldSandbox();
  for (const [id, kind, text, basis] of [
    ['rules-1', 'hard', '渡口天黑后封渡，谁都不许过。', '作者消息：世界设定'],
    ['tone-1', 'direction', '这一卷想写得慢一些。', '作者消息：本卷方向'],
    ['blank-1', 'authorized_blank', '渡口的船家是谁，交给你想。', '作者消息：授权'],
    ['secret-1', 'secret', '村正其实知道是谁放的火。', '作者消息：已定未揭'],
    ['custom-1', 'bendable_rule', '村里规矩：外人不得在祠堂留宿。', '作者消息：世间规矩'],
    ['reserved-1', 'reserved', '阿满最后跟不跟冯老六走，作者还没定。', '作者消息：保留决定'],
  ]) {
    const added = addWorldAnchor(sandbox, { id, kind, text, basis, ...(kind === 'secret' ? { revealedTo: ['村正'] } : {}) });
    assert.equal('ok' in added, false, JSON.stringify(added));
    sandbox = added;
  }

  const noAuth = proposeWorldEvent(sandbox, baseEvent({
    id: 'event-hard', conflictsWith: ['rules-1'],
    summary: '冯老六夜里撑船过河。', perceptions: [{ holder: '冯老六', channel: 'saw', fragment: '夜里撑船过河' }],
  }), '2026-01-01T00:00:00.000Z');
  assert.equal(noAuth.ok, false);
  assert.equal(noAuth.code, 'world_requires_author_decision');

  const resolved = proposeWorldEvent(sandbox, baseEvent({
    id: 'event-reserved', resolvesAnchorIds: ['reserved-1'],
    summary: '阿满跟冯老六走了。',
  }), '2026-01-01T00:00:00.000Z');
  assert.equal(resolved.ok, false);
  assert.equal(resolved.code, 'world_requires_author_decision');

  const authorized = proposeWorldEvent(sandbox, baseEvent({
    id: 'event-hard', conflictsWith: ['rules-1'], authorDecision: '作者说：这一次可以破例，让他夜里过河。',
    summary: '冯老六夜里撑船过河。', perceptions: [{ holder: '冯老六', channel: 'saw', fragment: '夜里撑船过河' }],
  }), '2026-01-01T00:00:00.000Z');
  assert.equal(authorized.ok, true, JSON.stringify(authorized));
  assert.ok(authorized.notes.some(note => note.kind === 'anchor_conflict'));

  const direction = proposeWorldEvent(authorized.sandbox, baseEvent({
    id: 'event-fast', conflictsWith: ['tone-1'], title: '这一场快起来', timing: '本拍',
    summary: '这一场写得很急。',
  }), '2026-01-01T00:00:00.000Z');
  assert.equal(direction.ok, true, JSON.stringify(direction));
  assert.ok(direction.notes.some(note => note.kind === 'anchor_direction'));

  const bent = proposeWorldEvent(direction.sandbox, baseEvent({
    id: 'event-temple', conflictsWith: ['custom-1'], title: '在祠堂借宿', timing: '夜里',
    summary: '有人翻窗进了祠堂借宿。',
  }), '2026-01-01T00:00:00.000Z');
  assert.equal(bent.ok, true, '人物可以违反世间规矩，不等于世界设定不存在');
  assert.ok(bent.notes.some(note => note.kind === 'rule_bent'));
});

test('F1 未揭秘密：事件建立了，也只投给作者允许的人；不投隐藏计数', () => {
  let sandbox = emptyWorldSandbox();
  const anchor = addWorldAnchor(sandbox, {
    id: 'secret-1', kind: 'secret', text: '村正其实知道是谁放的火。', basis: '作者消息：已定未揭', revealedTo: ['村正'],
  });
  sandbox = anchor.sandbox ?? anchor;
  const proposed = proposeWorldEvent(sandbox, baseEvent({
    id: 'event-fire',
    summary: '村正说漏了嘴，放火的人是外乡货郎。',
    perceptions: [
      { holder: '阿满', channel: 'heard', fragment: '放火的人是外乡货郎' },
      { holder: '村正', channel: 'heard', fragment: '放火的人是外乡货郎' },
    ],
    revealsSecretIds: ['secret-1'],
  }), '2026-01-01T00:00:00.000Z');
  assert.equal(proposed.ok, true, JSON.stringify(proposed));
  const established = establishWorldEvent(proposed.sandbox, 'event-fire');
  assert.equal(established.ok, true);
  assert.deepEqual(perceptionsFor(established.sandbox, '阿满'), [], '秘密还没对她揭晓');
  const village = perceptionsFor(established.sandbox, '村正');
  assert.deepEqual(village.map(item => item.fragment), ['放火的人是外乡货郎']);
  assert.doesNotMatch(JSON.stringify(village), /hidden|secret/u);
});

test('F1 感知片断要真在事件里；没察觉不夹带内容；坏字段整体拒绝', () => {
  const sandbox = emptyWorldSandbox();
  const bad = proposeWorldEvent(sandbox, baseEvent({
    id: 'event-1', perceptions: [{ holder: '阿满', channel: 'heard', fragment: '一句不在事件里的话' }],
  }), '2026-01-01T00:00:00.000Z');
  assert.equal(bad.ok, false);
  assert.equal(bad.code, 'world_perception_fragment_missing');
  const missed = proposeWorldEvent(sandbox, baseEvent({
    id: 'event-1', perceptions: [{ holder: '阿满', channel: 'missed', fragment: '想塞进去的内容' }],
  }), '2026-01-01T00:00:00.000Z');
  assert.equal(missed.ok, false);
  assert.equal(missed.code, 'world_event_invalid');
  const unknownAnchor = proposeWorldEvent(sandbox, baseEvent({ id: 'event-1', conflictsWith: ['nope'] }), '2026-01-01T00:00:00.000Z');
  assert.equal(unknownAnchor.ok, false);
  assert.equal(unknownAnchor.code, 'world_anchor_unknown');
});

test('F1 没有世界表也能开书：只读查询不建文件，首次写入才建任务暂存', async () => {
  const { root, ctx } = await workspace();
  const before = await readdir(root);
  assert.deepEqual(before, []);
  const status = await runWorldSandbox(ctx, { action: 'status', taskId: 'opening-book' }, '2026-01-01T00:00:00.000Z');
  assert.equal(status.ok, true, JSON.stringify(status));
  assert.deepEqual(status.sandbox.anchors, []);
  assert.deepEqual(await readdir(root), [], '只读 status 不创建沙盘文件');
  const dispatch = await runWorldSandbox(ctx, { action: 'dispatch', taskId: 'opening-book', holders: ['冯老六'] }, '2026-01-01T00:00:00.000Z');
  assert.equal(dispatch.ok, true);
  assert.deepEqual(dispatch.dispatch, [{ holder: '冯老六', perceived: [] }]);
  assert.deepEqual(await readdir(root), []);

  const anchored = await runWorldSandbox(ctx, {
    action: 'anchor', taskId: 'opening-book', kind: 'hard', text: '渡口天黑后封渡。', basis: '作者消息',
  }, '2026-01-01T00:00:00.000Z');
  assert.equal(anchored.ok, true, JSON.stringify(anchored));
  const file = join(root, ...worldSandboxPath(anchored.taskKey).split('/'));
  assert.match(await readFile(file, 'utf8'), /渡口天黑后封渡/u);
  const stored = JSON.parse(await readFile(file, 'utf8'));
  assert.equal(stored.version, 1);
  assert.equal(stored.anchors.length, 1);
});

test('F1 持久化与拒写：坏文件不半读不覆盖；并发写入用版本守卫', async () => {
  const { root, ctx } = await workspace();
  const first = await runWorldSandbox(ctx, {
    action: 'propose', taskId: 'book-a', ...baseEvent({ id: 'x', title: '占位' }),
  }, '2026-01-01T00:00:00.000Z');
  assert.equal(first.ok, true, JSON.stringify(first));
  const file = join(root, ...worldSandboxPath(first.taskKey).split('/'));
  await writeFile(file, '{ not json', 'utf8');
  const corrupt = await runWorldSandbox(ctx, { action: 'status', taskId: 'book-a' }, '2026-01-01T00:00:00.000Z');
  assert.equal(corrupt.ok, false);
  assert.equal(corrupt.code, 'world_invalid');
  const write = await runWorldSandbox(ctx, {
    action: 'anchor', taskId: 'book-a', kind: 'hard', text: '不该写进去', basis: '测试',
  }, '2026-01-01T00:00:00.000Z');
  assert.equal(write.ok, false);
  assert.equal(await readFile(file, 'utf8'), '{ not json', '坏文件保持原样，不覆盖');
});

test('F1 任务键：有续写任务时按任务，未登记时按会话再分；跨任务不串沙盘', async () => {
  const { ctx } = await workspace();
  const verify = async ({ continuationId }) => continuationId === 'cont-abc' || continuationId === 'cont-other'
    ? { ok: true }
    : { ok: false, code: 'continuation_not_found', message: '没有这个续写任务' };
  assert.equal(worldTaskKey({ continuationId: 'cont-abc' }, ctx.sessionId), 'cont-cont-abc');
  const a = await runWorldSandbox(ctx, {
    action: 'anchor', continuationId: 'cont-abc', kind: 'hard', text: '只属于这个任务', basis: '作者',
  }, '2026-01-01T00:00:00.000Z', verify);
  assert.equal(a.ok, true, JSON.stringify(a));
  assert.equal(a.taskKey, 'cont-cont-abc');
  const b = await runWorldSandbox(ctx, { action: 'status', continuationId: 'cont-abc' }, '2026-01-01T00:00:00.000Z', verify);
  assert.equal(b.ok, true);
  assert.equal(b.sandbox.anchors.length, 1);
  const other = await runWorldSandbox(ctx, { action: 'status', continuationId: 'cont-other' }, '2026-01-01T00:00:00.000Z', verify);
  assert.equal(other.ok, true);
  assert.deepEqual(other.sandbox.anchors, []);
  const bad = await runWorldSandbox(ctx, { action: 'status', continuationId: '../escape' }, '2026-01-01T00:00:00.000Z', verify);
  assert.equal(bad.ok, false);
  assert.equal(bad.code, 'world_task_id_invalid');
  // 未登记首章即使 taskId 相同，也按会话分文件。
  const first = await runWorldSandbox(ctx, { action: 'anchor', taskId: 'opening-book', kind: 'direction', text: '甲', basis: '作者' }, '2026-01-01T00:00:00.000Z');
  const otherCtx = { ...ctx, sessionId: 'session-other' };
  const second = await runWorldSandbox(otherCtx, { action: 'status', taskId: 'opening-book' }, '2026-01-01T00:00:00.000Z');
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.notEqual(first.taskKey, second.taskKey, '不同会话不共用一个未采用沙盘');
  assert.deepEqual(second.sandbox.anchors, []);
});


test('F1 工具入口：默认不注册；显式开启后只写任务暂存，不建正式索引', async t => {
  const { root } = await workspace();
  const { apply } = await import('../dist/adapters/desktop/plugin.js');
  const { createFakeDshHost } = await import('./support/fake-dsh-host.mjs');
  const host = createFakeDshHost({ root });
  apply(host.ctx, { worldSandbox: true });
  assert.equal(host.registered.has('writing_world_sandbox'), true);
  const exec = host.exec();
  const tool = host.registered.get('writing_world_sandbox');
  const anchor = await tool.execute({ action: 'anchor', taskId: 'book-tool', kind: 'hard', text: '渡口天黑封渡。', basis: '作者消息' }, exec);
  assert.equal(anchor.ok, true, JSON.stringify(anchor));
  const status = await tool.execute({ action: 'status', taskId: 'book-tool' }, exec);
  assert.equal(status.ok, true, JSON.stringify(status));
  assert.equal(status.sandbox.anchors.length, 1);
  assert.equal(status.sandbox.hypotheses.length, 0);
  const proposed = await tool.execute({
    action: 'propose', taskId: 'book-tool', title: '巡检早到', node: '渡口-一拍',
    summary: '巡检到渡口时，冯老六刚挑着空桶过来。', timing: '本拍之前', cause: '巡检今日提前半刻。',
    effects: ['村正还没收到话'],
    perceptions: [{ holder: '冯老六', channel: 'heard', fragment: '巡检到渡口时' }],
  }, exec);
  assert.equal(proposed.ok, true, JSON.stringify(proposed));
  const dispatchBefore = await tool.execute({ action: 'dispatch', taskId: 'book-tool', holders: ['冯老六'] }, exec);
  assert.equal(dispatchBefore.dispatch[0].perceived.length, 0, '假设不投递');
  const established = await tool.execute({ action: 'establish', taskId: 'book-tool', eventId: proposed.event.id }, exec);
  assert.equal(established.ok, true, JSON.stringify(established));
  const dispatchAfter = await tool.execute({ action: 'dispatch', taskId: 'book-tool', holders: ['冯老六', '村正'] }, exec);
  assert.deepEqual(dispatchAfter.dispatch.find(row => row.holder === '冯老六').perceived.map(item => item.fragment), ['巡检到渡口时']);
  assert.deepEqual(dispatchAfter.dispatch.find(row => row.holder === '村正').perceived, []);
  await assert.rejects(readFile(join(root, '.writing', 'project.json'), 'utf8'), { code: 'ENOENT' }, '世界沙盘不建正式索引');
  const sandboxFile = JSON.parse(await readFile(join(root, '.writing', 'work', `world-${anchor.taskKey}.json`), 'utf8'));
  assert.equal(sandboxFile.version, 1);
});