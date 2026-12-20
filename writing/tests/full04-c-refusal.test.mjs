/**
 * 全线 04 C 线｜第二拍误送的拒绝、一次性守卫与真实 stale 区分（合成场景，离线）。
 *
 * 全部经普通公开入口：普通 apply 注册的 writing_entry_scene（propose → rehearse → respond），
 * 复用只读旧夹具的宿主替身；不走内部捷径、不改旧测试或演员预设、不联网、不写真实书稿。
 *
 * 覆盖：
 *  - 单独把 C2（propose）两条当 heard 转给另两人；以及 C1/C3 合规 heard + C2 两条的混合六条；
 *  - 整拍拒绝、第二拍新增启动 0、无第二拍请求/回包；失败只保留安全三键 + 累计 dispatched；
 *  - 第一拍累计与本次第二拍新增分开报，计费只报未知；不自动删项补送、不把 propose 改 speak；
 *  - 被拒后再次 respond 是“已尝试/不能重抽”的 conflict（非 stale、非主动不用），仍无新启动；
 *  - 真正来源失效仍走 entry_scene_stale，与候选类型错误区分；
 *  - 其余 blocked/scope 类错误只给安全概括（不指称版本过期、不泄露原文/私念/路径）。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  FIRST,
  firstBeat,
  refOf,
  countsOf,
  sameCounts,
  assertFailureShape,
} from './support/full04-c-fixture.mjs';

const C1 = '吉顺';
const C2 = '冬儿';
const C3 = '陆婶';
const C1_TEXT = FIRST[C1].text;
const C2_TEXT = FIRST[C2].text;
const C3_TEXT = FIRST[C3].text;
const C2_PRIVATE = FIRST[C2].privateNote;
const ALL_TEXTS = [C1_TEXT, C2_TEXT, C3_TEXT];

function heardArgs(selected, pairs) {
  return {
    selected,
    deliveries: pairs.map(([ref, to, fragment]) => ({ ref, to, channel: 'heard', fragment })),
  };
}

/** C1、C3 各 heard 给另两人（合法子集），不含 C2 提议。 */
function legalSubsetArgs(first) {
  const c1 = refOf(first, C1);
  const c3 = refOf(first, C3);
  return heardArgs([c1, c3], [
    [c1, C2, C1_TEXT],
    [c1, C3, C1_TEXT],
    [c3, C1, C3_TEXT],
    [c3, C2, C3_TEXT],
  ]);
}

test('04C-R1 单独把 C2 的 propose 两条当 heard：整拍拒绝 entry_scene_invalid，第二拍新增 0，不计主动不用', async t => {
  const { stage, first } = await firstBeat(t);
  const c2 = refOf(first, C2);
  const before = countsOf(stage);
  const filesBefore = await stage.files();
  const args = heardArgs([c2], [[c2, C1, C2_TEXT], [c2, C3, C2_TEXT]]);
  const result = await stage.entry('respond', args);

  assertFailureShape(result, '仅 C2 propose 当 heard');
  assert.equal(result.code, 'entry_scene_invalid', `候选类型不可转送不应落成 stale：${JSON.stringify(result).slice(0, 400)}`);
  assert.notEqual(result.code, 'entry_scene_stale');
  assert.equal(result.dispatched, 3, 'dispatched 只报第一拍累计已确认启动的宿主演员 3 次');

  const message = result.message;
  for (const token of [
    '候选类型不可转送', `候选“${C2}”`, 'propose', '只是提议', '不是已说出口',
    '不能按 heard 当已说转送', '不能按 half_heard 或 saw 转送', '不能改写成 speak',
    '整拍拒绝', '未保留任何候选或实收', '不重抽',
    '第一拍累计', '进入本地运行端 3 次', '宿主演员启动 3 次',
    '本次第二拍新增 0 次', '未发送第二拍请求', '实际计费未知',
    '这不是“主动不用第二拍”', '不恢复', '不自动删掉错误项后补送其余项', '把提议改写成发言',
  ]) {
    assert.ok(message.includes(token), `误送说明应含「${token}」：${message}`);
  }
  assert.equal(message.includes('已发出'), false, '不得把本地进入或启动说成已发出');
  assert.equal(message.includes('资料、书位或工作区已变化'), false, '候选类型错误不得说成版本/书位变化');

  const rendered = stage.renderEntry(args, result);
  assert.ok(rendered.includes('候选类型不可转送'), `render 应说明候选类型：${rendered}`);
  assert.ok(rendered.includes('本次第二拍新增 0 次'), 'render 应区分第二拍新增 0');
  for (const surface of [JSON.stringify(result), rendered]) {
    for (const text of ALL_TEXTS) assert.equal(surface.includes(text), false, `拒绝回执不得回显候选原句：${text}`);
    assert.equal(surface.includes(C2_PRIVATE), false, '拒绝回执不得泄露私念');
  }

  sameCounts(countsOf(stage), before, '仅 C2 误送被拒前后');
  assert.equal(stage.starts.length, 3, '第二拍新增宿主启动必须为 0');
  assert.equal(stage.prompts.length, 3, '第二拍未发出任何 prompt');
  assert.equal(stage.replies.length, 3, '第二拍没有演员回包');
  assert.equal(stage.host.asks.length, 2, '拒绝不新增作者问答');
  assert.equal(stage.bookRows(), 0, '不建书位/不写进度');
  assert.deepEqual(await stage.files(), filesBefore, '被拒不写盘、不改来源');
  assert.equal(stage.ledger.filter(row => row.kind === 'startActivation').length, 3, '真实 startActivation 仅第一拍三次');
});

test('04C-R2 混合六条（C1/C3 合规 heard + C2 两条提议）：整拍拒绝不删项偷送；被拒后重提是 conflict 且已耗事实仍在', async t => {
  const { stage, first } = await firstBeat(t);
  const c1 = refOf(first, C1);
  const c2 = refOf(first, C2);
  const c3 = refOf(first, C3);
  const before = countsOf(stage);
  const filesBefore = await stage.files();

  // 前四条是合法 heard（C1/C3 各给另两人），后两条才是 C2 提议的误送。
  const mixed = heardArgs([c1, c2, c3], [
    [c1, C2, C1_TEXT],
    [c1, C3, C1_TEXT],
    [c3, C1, C3_TEXT],
    [c3, C2, C3_TEXT],
    [c2, C1, C2_TEXT],
    [c2, C3, C2_TEXT],
  ]);
  const rejected = await stage.entry('respond', mixed);
  assertFailureShape(rejected, '混合六条');
  assert.equal(rejected.code, 'entry_scene_invalid');
  assert.equal(rejected.dispatched, 3);
  assert.ok(rejected.message.includes('候选类型不可转送'), rejected.message);
  assert.ok(rejected.message.includes('候选“冬儿”'), rejected.message);
  assert.ok(rejected.message.includes('不自动删掉错误项后补送其余项'), '必须说明不会删错项后偷送其余');
  assert.ok(rejected.message.includes('本次第二拍新增 0 次'), rejected.message);
  assert.ok(rejected.message.includes('第一拍累计'), rejected.message);
  for (const surface of [JSON.stringify(rejected), stage.renderEntry(mixed, rejected)]) {
    for (const text of ALL_TEXTS) assert.equal(surface.includes(text), false, `拒绝回执不得回显候选原句：${text}`);
    assert.equal(surface.includes(C2_PRIVATE), false, '拒绝回执不得泄露私念');
  }
  sameCounts(countsOf(stage), before, '混合误送被拒前后');
  assert.equal(stage.starts.length, 3, '前四条合法项不得被偷偷送出：第二拍新增启动 0');
  assert.equal(stage.prompts.length, 3);
  assert.equal(stage.replies.length, 3);
  assert.deepEqual(await stage.files(), filesBefore, '混合误送被拒零写盘');

  // 已耗机会：换成完全合法的子集再提，仍是“已尝试/不能重抽”的 conflict，不是 stale，也不是主动不用。
  const retryArgs = legalSubsetArgs(first);
  const retry = await stage.entry('respond', retryArgs);
  assertFailureShape(retry, '被拒后合法重提');
  assert.equal(retry.code, 'entry_scene_conflict', `被拒后再 respond 应为 conflict：${JSON.stringify(retry).slice(0, 500)}`);
  assert.equal(retry.code === 'entry_scene_stale', false);
  for (const token of [
    '已经尝试', '不能重抽', '被拒也消耗机会', '主动不用第二拍',
    '已耗事实', '第一拍累计', '进入本地运行端 3 次', '宿主演员启动 3 次',
    '本次第二拍新增 0 次', '实际计费未知',
  ]) {
    assert.ok(retry.message.includes(token), `重提拒绝应含「${token}」：${retry.message}`);
  }
  assert.equal(Object.hasOwn(retry, 'dispatched'), false, '旧行为：被拒后 beat 已清空，重提不回写累计 dispatched');
  assert.equal(Object.hasOwn(retry, 'rows'), false);
  sameCounts(countsOf(stage), before, '被拒后合法重提前后');
  assert.equal(stage.starts.length, 3, '被拒后重提仍无新增启动');
  assert.equal(stage.prompts.length, 3);
  assert.equal(stage.replies.length, 3);

  // 也不得换 rehearse 重开本场；仍是 conflict、零新增。
  const retryRehearse = await stage.entry('rehearse');
  assert.equal(retryRehearse.ok, false);
  assert.equal(retryRehearse.code, 'entry_scene_conflict');
  assert.ok(retryRehearse.message.includes('不能重抽'), retryRehearse.message);
  sameCounts(countsOf(stage), before, '被拒后重开第一拍前后');
  assert.equal(stage.starts.length, 3);

  // 只有 discard 之后旧场才明确失效为 stale；仍不可能补送、重抽或新增启动。
  const discarded = await stage.entry('discard');
  assert.equal(discarded.ok, true);
  const afterDiscard = await stage.entry('respond', retryArgs);
  assertFailureShape(afterDiscard, 'discard 后 respond');
  assert.equal(afterDiscard.code, 'entry_scene_stale');
  assert.ok(afterDiscard.message.includes('本次第二拍新增 0 次'), afterDiscard.message);
  sameCounts(countsOf(stage), before, 'discard 后 respond 前后');
  assert.equal(stage.starts.length, 3, '全程真实 startActivation 始终只有第一拍 3 次');
  assert.equal(stage.bookRows(), 0, '被拒与重提均不创建跨章记录/书位');
  assert.deepEqual(await stage.files(), filesBefore, '全程除测试自身外零写盘');
});

test('04C-R3 真正的来源资料变化仍是 entry_scene_stale：不与候选类型错误混淆，且说明第二拍新增 0', async t => {
  const md = '# 合成资料\n\n只是离线测试短句，不是作品。\n';
  const { stage, first } = await firstBeat(t, { markdown: md, sourcePath: '资料/合成.md' });
  const c1 = refOf(first, C1);
  const c3 = refOf(first, C3);
  const before = countsOf(stage);
  assert.equal(stage.starts.length, 3);
  assert.ok(first.rows.some(row => row.actor === C2), '第一拍应已正常返回三人候选');

  // 作者确认之后来源 Markdown 被外部改动：旧授权/旧候选必须整体失效。
  await writeFile(join(stage.root, '资料', '合成.md'), `${md}\n- 确认之后追加的一行。\n`, 'utf8');
  const args = heardArgs([c1, c3], [[c1, C2, C1_TEXT], [c3, C2, C3_TEXT]]);
  const result = await stage.entry('respond', args);
  assertFailureShape(result, '来源变化后 respond');
  assert.equal(result.code, 'entry_scene_stale', `真正的资料失效仍应是 stale：${JSON.stringify(result).slice(0, 500)}`);
  assert.equal(result.message.includes('候选类型不可转送'), false, '真正过期不得混成候选类型不可转送');
  for (const token of [
    '资料、书位或工作区已变化', '旧授权与旧候选失效', '本次未新增派发',
    '第一拍累计', '进入本地运行端 3 次', '宿主演员启动 3 次',
    '本次第二拍新增 0 次', '实际计费未知', '本次未新增派发',
  ]) {
    assert.ok(result.message.includes(token), `真实 stale 说明应含「${token}」：${result.message}`);
  }
  assert.equal(result.dispatched, 3);
  sameCounts(countsOf(stage), before, '来源变化后 respond 前后');
  assert.equal(stage.starts.length, 3, '来源失效后不得新增第二拍启动');
  for (const text of ALL_TEXTS) assert.equal(JSON.stringify(result).includes(text), false, 'stale 回执不得回显候选原句');

  // 旧场不可复活：重试 rehearse / respond 均零新增。
  const retryRehearse = await stage.entry('rehearse');
  assert.equal(retryRehearse.ok, false);
  assert.ok(['entry_scene_stale', 'entry_scene_conflict'].includes(retryRehearse.code));
  const retryRespond = await stage.entry('respond', args);
  assert.equal(retryRespond.ok, false);
  assert.ok(['entry_scene_stale', 'entry_scene_conflict', 'entry_scene_declined'].includes(retryRespond.code));
  assert.equal(stage.starts.length, 3);
  assert.equal(stage.prompts.length, 3);
  assert.equal(stage.bookRows(), 0);
});

test('04C-R4 其余不可转送/不可达/错收件人/半听违规：只给安全概括 invalid，不说版本过期，零新增', async t => {
  const cases = [
    {
      name: 'act 被当作 heard',
      first: { [C1]: { outcome: 'speak', text: C1_TEXT }, [C2]: { outcome: 'act', text: '把门闩上。' }, [C3]: { outcome: 'speak', text: C3_TEXT } },
      build: (first, refs) => ({
        selected: [refs[C2]],
        deliveries: [{ ref: refs[C2], to: C1, channel: 'heard', fragment: '把门闩上。' }],
      }),
      forbidden: ['把门闩上。'],
    },
    {
      name: '不可见却 saw',
      first: { [C1]: { outcome: 'speak', text: C1_TEXT }, [C2]: { outcome: 'speak', text: C2_TEXT }, [C3]: { outcome: 'act', text: '把门闩上。' } },
      reach: [{ from: C3, to: C1, sight: false, hearing: 'none' }],
      build: (first, refs) => ({
        selected: [refs[C3]],
        deliveries: [{ ref: refs[C3], to: C1, channel: 'saw', fragment: '把门闩上。', recognized: true }],
      }),
      forbidden: ['把门闩上。'],
    },
    {
      name: '错收件人（场外）',
      build: (first, refs) => ({
        selected: [refs[C1]],
        deliveries: [{ ref: refs[C1], to: '场外合成人', channel: 'heard', fragment: C1_TEXT }],
      }),
      forbidden: ['场外合成人', C1_TEXT],
    },
    {
      name: '听不清却 heard 整句',
      reach: [{ from: C1, to: C2, sight: true, hearing: 'partial' }],
      build: (first, refs) => ({
        selected: [refs[C1]],
        deliveries: [{ ref: refs[C1], to: C2, channel: 'heard', fragment: C1_TEXT }],
      }),
      forbidden: [C1_TEXT],
    },
    {
      name: '半听给整句（补全）',
      reach: [{ from: C1, to: C2, sight: true, hearing: 'partial' }],
      build: (first, refs) => ({
        selected: [refs[C1]],
        deliveries: [{ ref: refs[C1], to: C2, channel: 'half_heard', fragment: C1_TEXT }],
      }),
      forbidden: [C1_TEXT],
    },
    {
      name: '半听却认源',
      reach: [{ from: C1, to: C2, sight: true, hearing: 'partial' }],
      build: (first, refs) => ({
        selected: [refs[C1]],
        deliveries: [{ ref: refs[C1], to: C2, channel: 'half_heard', fragment: '先把伞', recognized: true }],
      }),
      forbidden: ['先把伞'],
    },
  ];

  for (const entry of cases) {
    const { stage, first } = await firstBeat(t, {
      ...(entry.first === undefined ? {} : { first: entry.first }),
      ...(entry.reach === undefined ? {} : { reach: entry.reach }),
    });
    const refs = { [C1]: refOf(first, C1), [C2]: refOf(first, C2), [C3]: refOf(first, C3) };
    const args = entry.build(first, refs);
    const before = countsOf(stage);
    const filesBefore = await stage.files();
    const result = await stage.entry('respond', args);
    assertFailureShape(result, entry.name);
    assert.equal(result.code, 'entry_scene_invalid', `${entry.name}：应为安全 invalid，不能落成 stale/其他：${JSON.stringify(result).slice(0, 400)}`);
    assert.notEqual(result.code, 'entry_scene_stale', `${entry.name}：不得断言版本过期`);
    for (const token of ['候选、来源、可达或字段不满足本场转送校验', '整拍拒绝', '不重抽', '本次第二拍新增 0 次', '实际计费未知']) {
      assert.ok(result.message.includes(token), `${entry.name}：安全概括应含「${token}」：${result.message}`);
    }
    assert.equal(/资料、书位或工作区已变化|资料或书位过期|已验证过期/u.test(result.message), false,
      `${entry.name}：非 stale 错误不应说版本/书位过期：${result.message}`);
    sameCounts(countsOf(stage), before, `${entry.name} 被拒前后`);
    assert.equal(stage.starts.length, 3, `${entry.name}：第二拍新增启动 0`);
    assert.equal(stage.prompts.length, 3);
    assert.equal(stage.replies.length, 3);
    assert.deepEqual(await stage.files(), filesBefore, `${entry.name}：零写盘`);
    for (const surface of [JSON.stringify(result), stage.renderEntry(args, result)]) {
      for (const token of entry.forbidden) {
        assert.equal(surface.includes(token), false, `${entry.name}：失败回执/render 不得回显「${token}」`);
      }
    }
    // 被拒后不能重抽：重提仍零新增（多数会走 conflict，具体以现有一次性守卫为准）。
    const retry = await stage.entry('respond', args);
    assert.equal(retry.ok, false, `${entry.name}：被拒后不得重抽成功`);
    assert.ok(['entry_scene_conflict', 'entry_scene_stale'].includes(retry.code),
      `${entry.name}：被拒后重提应为已尝试/失效拒绝：${String(retry.code)}`);
    assert.equal(stage.starts.length, 3, `${entry.name}：重提仍零新增`);
  }
});
